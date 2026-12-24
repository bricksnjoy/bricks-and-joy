// /api/staff — who can sign in to the back office, for the Admin login.
//
// Any staff member may ask who they are. Everything else needs the Admin login,
// and anything touching a password needs the Admin password typed again, so an
// unlocked laptop is not enough. Every change is written to the audit log.

const express = require('express')
const rateLimit = require('express-rate-limit')
const auth = require('../auth')
const db = require('../db')
const S = require('../lib/staffAccounts')
const { visitor } = require('../lib/flood')
const alerts = require('../lib/loginAlerts')
const boardCode = require('../lib/boardCode')

const router = express.Router()
const ok = (res, data) => res.json({ data, error: null })
const no = (res, status, message) => res.status(status).json({ data: null, error: { message } })
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, max) || null
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const note = (req, action, label) => db.query(
  `insert into audit_log (user_email, action, entity, entity_label) values ($1, $2, 'staff login', $3)`, [req.auth.email, action, label])

// Only a wrong Admin password counts, so ordinary use never runs into it
const tries = rateLimit({
  windowMs: 15 * 60 * 1000, max: 5, standardHeaders: true, legacyHeaders: false,
  keyGenerator: req => req.auth.userId, skipSuccessfulRequests: true, requestWasSuccessful: req => !req.wrongPassword,
  handler: async (req, res) => {
    await alerts.save(req.auth.email, visitor(req), 1)
    no(res, 429, 'Too many wrong tries — wait 15 minutes')
  },
})

router.use(auth.requireStaff)
const adminOnly = (req, res, next) => (req.auth.admin ? next() : no(res, 403, 'Only the Admin login can do that'))
const typedAgain = async (req, res, next) => {
  const me = await auth.findUserById(req.auth.userId)
  if (!(await auth.verifyPassword(me, req.body?.confirm))) { req.wrongPassword = true; return no(res, 400, 'That is not the Admin password') }
  next()
}
// The staff account named in the address
const target = async (req, res, next) => {
  const u = UUID.test(req.params.id) ? await auth.findUserById(req.params.id) : null
  if (!u || u.role !== 'staff') return no(res, 404, 'That login was not found')
  req.target = u
  next()
}

const adminWaiting = async () =>
  (await db.query(`select id, email from app_users where is_admin and role = 'staff' and password_hash is null order by created_at limit 1`)).rows[0] || null

router.get('/', async (req, res) => {
  const waiting = await adminWaiting()
  const { rows } = await db.query(
    `select u.id, u.email, u.full_name, u.short_name, u.title, u.is_admin, u.last_sign_in, u.password_hash is not null as has_password, p.user_id is not null as saved
       from app_users u left join staff_passwords p on p.user_id = u.id
      where u.role = 'staff' and ($1 or u.id = $2) order by u.is_admin desc, u.created_at, u.email`, [req.auth.admin, req.auth.userId])
  ok(res, { admin: req.auth.admin, me: req.auth.userId, waiting: waiting?.email || null, accounts: rows, code: (await boardCode.row())?.set_at || null })
})

// Once only: the first password of the Admin login, chosen by somebody already
// signed in to the back office. After that it is changed like anyone's.
router.post('/first-admin', tries, async (req, res) => {
  const waiting = await adminWaiting()
  if (!waiting) return no(res, 409, 'The Admin login already has a password')
  try { await auth.setPassword(waiting.id, req.body?.password) } catch (e) { return no(res, 400, e.message) }
  await note(req, 'create', `${waiting.email} — first password chosen`)
  ok(res, true)
})

// The secret code asked for after the password. A new one signs everybody else
// out, so from then on nobody is inside who does not know it.
router.post('/board-code', adminOnly, tries, typedAgain, async (req, res) => {
  const off = req.body?.off === true
  if (!off && boardCode.clean(req.body?.code) === req.body?.confirm) return no(res, 400, 'Use something different from the Admin password')
  if (off) await boardCode.off()
  else try { await boardCode.set(req.body?.code, req.auth.email) } catch (e) { return no(res, 400, e.message) }
  await note(req, off ? 'delete' : 'update', off ? 'Secret code turned off' : 'Secret code set')
  if (off) return ok(res, {})
  const { rows } = await db.query(`select id from app_users where role = 'staff'`)
  for (const u of rows) await auth.endAllSessions(u.id)
  const session = await auth.createSession(await auth.findUserById(req.auth.userId), req.get('user-agent'))
  ok(res, { session })
})

// A new login. The Admin chooses the password, or leaves it empty for one of ours.
router.post('/create', adminOnly, tries, typedAgain, async (req, res) => {
  const b = req.body || {}
  const email = String(b.email || '').trim().toLowerCase()
  if (email.length > 200 || !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(email)) return no(res, 400, 'That email address does not look right')
  const chosen = b.password === undefined || b.password === '' ? undefined : b.password
  if (chosen !== undefined) {
    if (typeof chosen !== 'string' || chosen.length < 10) return no(res, 400, 'Use at least 10 characters for the password')
    if (Buffer.byteLength(chosen) > 72) return no(res, 400, 'That password is too long')
    if (chosen === b.confirm) return no(res, 400, 'Give them a different password from the Admin one')
  }
  let user = await auth.findUserByEmail(email)
  if (user?.role === 'staff') return no(res, 409, 'That email already has a back office login')
  if (user && b.takeover !== true) {
    return res.status(409).json({ data: null, error: { code: 'SHOP_ACCOUNT', message: 'This email already has an account on the shop. It can become a back office login: their shop password stops working, and their past orders stay.' } })
  }
  const full = text(b.full_name, 120)
  if (user) await S.takeOver(user.id)
  else user = await S.makeStaff(email)
  await db.query('update app_users set full_name = $2, title = $3 where id = $1', [user.id, full, text(b.title, 120)])
  await db.query('update profiles set full_name = $2 where id = $1', [user.id, full])
  const password = await S.giveNewPassword(user.id, chosen)
  await note(req, 'create', `${email} — back office login made`)
  ok(res, { password })
})

router.post('/:id/show', adminOnly, tries, typedAgain, target, async (req, res) => {
  const { rows } = await db.query('select sealed from staff_passwords where user_id = $1', [req.target.id])
  const password = rows[0] && S.open(req.target.id, rows[0].sealed)
  if (!password) return no(res, 404, 'No saved password — they chose their own. Make a new one if they are stuck.')
  await note(req, 'view', `${req.target.email} — password looked up`)
  ok(res, { password })
})

router.post('/:id/new-password', adminOnly, tries, typedAgain, target, async (req, res) => {
  if (req.target.id === req.auth.userId) return no(res, 400, 'Change your own password under “Change my password”')
  const password = await S.giveNewPassword(req.target.id)
  await note(req, 'update', `${req.target.email} — new password made`)
  ok(res, { password })
})

router.post('/:id/remove', adminOnly, tries, typedAgain, target, async (req, res) => {
  if (req.target.is_admin) return no(res, 400, 'The Admin login can’t be removed')
  // Their history (orders they entered, notes) stays; only the way in goes.
  await db.query(`update app_users set role = 'customer' where id = $1`, [req.target.id])
  await db.query('delete from staff_passwords where user_id = $1', [req.target.id])
  await auth.endAllSessions(req.target.id)
  await note(req, 'delete', `${req.target.email} — back office access removed`)
  ok(res, true)
})

router.post('/:id', adminOnly, target, async (req, res) => {
  const full = text(req.body?.full_name, 120)
  await db.query('update app_users set full_name = $2, short_name = $3, title = $4 where id = $1',
    [req.target.id, full, text(req.body?.short_name, 40), text(req.body?.title, 120)])
  await db.query('update profiles set full_name = $2 where id = $1', [req.target.id, full])
  await note(req, 'update', `${req.target.email} — name or title changed`)
  ok(res, true)
})

module.exports = router
