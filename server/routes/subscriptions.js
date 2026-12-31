// /api/subscriptions — the passwords of the software the shop pays for.
//
// Everything else about a subscription is an ordinary back-office table. The
// passwords are not: they are kept encrypted in a table the general API cannot
// reach, never come with the list, and are shown one at a time to somebody who
// types their own back office password again. Every look is in the audit log.

const express = require('express')
const rateLimit = require('express-rate-limit')
const auth = require('../auth')
const db = require('../db')
const findLogos = require('../lib/findLogos')
const { seal, open } = require('../lib/sealed')('subscription-passwords')

const router = express.Router()
const ok = (res, data) => res.json({ data, error: null })
const no = (res, status, message) => res.status(status).json({ data: null, error: { message } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const note = (req, action, label) => db.query(
  `insert into audit_log (user_email, action, entity, entity_label) values ($1, $2, 'subscription', $3)`, [req.auth.email, action, label.slice(0, 200)])

// Only a wrong password counts, so ordinary use never runs into it
const tries = rateLimit({
  windowMs: 15 * 60 * 1000, max: 5, standardHeaders: true, legacyHeaders: false,
  keyGenerator: req => req.auth.userId, skipSuccessfulRequests: true, requestWasSuccessful: req => !req.wrongPassword,
  handler: (_req, res) => no(res, 429, 'Too many wrong tries — wait 15 minutes'),
})

router.use(auth.requireStaff)
router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next() })
const target = async (req, res, next) => {
  const { rows } = UUID.test(req.params.id) ? await db.query('select id, name from subscriptions where id = $1', [req.params.id]) : { rows: [] }
  if (!rows[0]) return no(res, 404, 'That subscription was not found')
  req.sub = rows[0]
  next()
}

// Which ones have a password saved, and since when. Not the passwords.
router.get('/', async (_req, res) => {
  ok(res, (await db.query('select subscription_id as id, set_at from subscription_passwords')).rows)
})

// Pictures to choose a logo from, looked up online by the software's name
const looks = rateLimit({ windowMs: 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false, keyGenerator: req => req.auth.userId,
  handler: (_req, res) => no(res, 429, 'That was a lot of searches. Wait a minute and try again.') })
router.get('/logos', looks, async (req, res) => {
  const name = String(req.query.name || '').trim().slice(0, 120)
  if (name.length < 2) return no(res, 400, 'Type the name first')
  try { ok(res, await findLogos(name)) } catch { no(res, 502, 'The logo search is not answering. Try again in a minute, or add your own picture.') }
})

router.post('/:id/password', target, async (req, res) => {
  const password = req.body?.password
  if (password === null) {
    const gone = await db.query('delete from subscription_passwords where subscription_id = $1', [req.sub.id])
    if (gone.rowCount) await note(req, 'delete', `${req.sub.name} — saved password removed`)
    return ok(res, true)
  }
  if (typeof password !== 'string' || !password) return no(res, 400, 'Type the password')
  if (password.length > 500) return no(res, 400, 'That password is too long')
  await db.query(
    `insert into subscription_passwords (subscription_id, sealed) values ($1, $2)
     on conflict (subscription_id) do update set sealed = excluded.sealed, set_at = now()`, [req.sub.id, seal(req.sub.id, password)])
  await note(req, 'update', `${req.sub.name} — password saved`)
  ok(res, true)
})

router.post('/:id/show', tries, target, async (req, res) => {
  const me = await auth.findUserById(req.auth.userId)
  if (!(await auth.verifyPassword(me, req.body?.confirm))) { req.wrongPassword = true; return no(res, 400, 'That is not your back office password') }
  const { rows } = await db.query('select sealed from subscription_passwords where subscription_id = $1', [req.sub.id])
  if (!rows[0]) return no(res, 404, 'No password is saved for this one')
  const password = open(req.sub.id, rows[0].sealed)
  if (password === null) return no(res, 409, 'This password can’t be opened any more. Edit the subscription and type it again.')
  await note(req, 'view', `${req.sub.name} — password looked at`)
  ok(res, { password })
})

module.exports = router
