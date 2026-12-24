// /api/role-tasks — My tasks: each role's repeating jobs, and who holds the roles.

const express = require('express')
const auth = require('../auth')
const db = require('../db')
const R = require('../lib/roleTasks')

const router = express.Router()
const ok = (res, data) => res.json({ data, error: null })
const no = (res, status, message) => res.status(status).json({ data: null, error: { message } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

router.use(auth.requireStaff)
const adminOnly = (req, res, next) => (req.auth.admin ? next() : no(res, 403, 'Only the Admin login can do that'))

router.get('/', async (req, res) => ok(res, await R.listsFor(req.auth)))

// Which page to open after signing in
router.get('/mine', async (req, res) => ok(res, (await R.holders())
  .filter(h => [h.holder?.id, h.cover?.id].includes(req.auth.userId)).map(h => h.role)))

router.get('/calendar/:month', async (req, res) => {
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(req.params.month)) return no(res, 400, 'Which month?')
  ok(res, await R.calendarFor(req.auth, req.params.month))
})

router.post('/tick', async (req, res) => {
  const { key, due, done, waiting } = req.body || {}
  if (typeof key !== 'string' || typeof due !== 'string') return no(res, 400, 'Which task?')
  const why = await R.refuse(req.auth, key, due)
  if (why) return no(res, 403, why)
  await R.setHandled(key, done === false ? null : Array.isArray(waiting) ? waiting : [])
  // Two people ticking at once: the first one keeps the credit
  if (done === false) await db.query('delete from role_task_ticks where task_key = $1 and due_on = $2', [key, due])
  else await db.query(
    `insert into role_task_ticks (task_key, due_on, done_by, done_by_email) values ($1, $2, $3, $4) on conflict do nothing`,
    [key, due, req.auth.userId, req.auth.email])
  ok(res, await R.listsFor(req.auth))
})

router.get('/holders', adminOnly, async (_req, res) => ok(res, await R.holders()))

router.post('/holders/:role', adminOnly, async (req, res) => {
  const { role } = req.params
  if (!Object.hasOwn(R.ROLES, role)) return no(res, 404, 'That role was not found')
  const ids = []
  for (const v of [req.body?.holder, req.body?.cover]) {
    const u = !v ? null : UUID.test(v) ? await auth.findUserById(v) : undefined
    if (u === undefined || (v && u?.role !== 'staff')) return no(res, 400, 'That login was not found')
    ids.push(u)
  }
  const [holder, cover] = ids
  if (holder && holder.id === cover?.id) return no(res, 400, 'Someone else has to do the covering')
  await db.query(
    `insert into role_holders (role, holder_id, cover_id) values ($1, $2, $3)
     on conflict (role) do update set holder_id = excluded.holder_id, cover_id = excluded.cover_id, updated_at = now()`,
    [role, holder?.id || null, cover?.id || null])
  await db.query(
    `insert into audit_log (user_email, action, entity, entity_label) values ($1, 'update', 'role', $2)`,
    [req.auth.email, `${R.ROLES[role]}: ${holder?.email || 'nobody'}${cover ? `, covered by ${cover.email}` : ''}`])
  ok(res, await R.holders())
})

module.exports = router
