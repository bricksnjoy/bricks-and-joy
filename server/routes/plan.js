// /api/plan — KPIs, the budget, money pots, requests and month closing.
//
// Everybody in the back office can read all of it. Every change is checked here
// against the role the login holds or covers (server/lib/plan.js), because the
// buttons on the page are only a courtesy.

const express = require('express')
const auth = require('../auth')
const db = require('../db')
const R = require('../lib/roleTasks')
const P = require('../lib/plan')

const router = express.Router()
const ok = (res, data) => res.json({ data, error: null })
const no = (res, status, message) => res.status(status).json({ data: null, error: { message } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

router.use(auth.requireStaff)
router.use(async (req, _res, next) => {
  req.holders = await R.holders()
  req.roles = P.rolesOf(req.holders, req.auth.userId)
  const u = await auth.findUserById(req.auth.userId)
  req.who = u?.short_name || u?.full_name || req.auth.email
  next()
})
const need = (...roles) => (req, res, next) => (roles.some(r => req.roles.includes(r)) ? next()
  : no(res, 403, `Only the ${roles.map(r => R.ROLES[r]).join(' or the ')}, or whoever is covering, can do that`))
const month = (req, res, next) => (P.MONTH.test(req.params.month || '') ? next() : no(res, 400, 'Which month?'))

const log = (req, action, entity, label, details = null) => db.query(
  'insert into audit_log (user_email, action, entity, entity_label, details) values ($1, $2, $3, $4, $5)',
  [req.auth.email, action, entity, String(label).slice(0, 200), details && JSON.stringify(details)])

// A sentence thrown by the checks goes back to the person; anything else is a fault
const route = fn => async (req, res) => {
  try { await fn(req, res) } catch (e) {
    if (!e.say) throw e
    no(res, 400, e.message)
  }
}
const lockedThrough = async (q = db) => (await q.query('select books_locked_through() as d')).rows[0].d

async function everything(req) {
  const now = R.today()
  const thisMonth = now.slice(0, 7)
  const months = Array.from({ length: 7 }, (_, i) => P.addMonths(thisMonth, i - 6))
  const [settings, budget, requests, steps, actions, records, stock, moves, members, tasks, locked] = await Promise.all([
    db.query('select key, value, updated_by, updated_at from plan_settings'),
    db.query('select * from budget_months order by month'),
    db.query(`select * from money_requests where status in ('waiting', 'approved') or created_at > now() - interval '12 months' order by created_at desc limit 500`),
    db.query('select * from closing_steps'),
    db.query('select * from kpi_actions'),
    db.query('select * from kpi_records'),
    db.query('select * from stock_months'),
    db.query('select * from pot_moves order by moved_on desc, created_at desc'),
    db.query(`select to_char(joined_at at time zone 'Indian/Maldives', 'YYYY-MM') as month, count(*)::int as n from loyalty_members group by 1`),
    R.doneShare(months),
    lockedThrough(),
  ])
  return {
    today: now,
    me: { id: req.auth.userId, name: req.who, roles: req.roles, admin: !!req.auth.admin },
    holders: req.holders,
    ...Object.fromEntries(['targets', 'pots', 'rules', 'batches'].map(k => [k, settings.rows.find(s => s.key === k)?.value || null])),
    budget: Object.fromEntries(budget.rows.map(({ set_by, ...b }) => [b.month, { ...b, canAnswer: b.status === 'waiting' && canApproveBudget(req, set_by) }])),
    requests: requests.rows.map(r => ({
      ...r, mine: r.asked_by === req.auth.userId, canAnswer: P.canAnswer(r, req.auth.userId, req.roles),
      paidKind: P.PAID_KINDS.includes(r.kind),
    })),
    steps: steps.rows, stepRoles: P.STEPS, actions: actions.rows, records: records.rows,
    stock: stock.rows, moves: moves.rows,
    members: Object.fromEntries(members.rows.map(r => [r.month, r.n])),
    tasksDone: tasks, lockedThrough: locked,
  }
}
const all = async (req, res) => ok(res, await everything(req))
router.get('/', all)

// ── targets, pots, limits and batches ───────────────────────────────────────
const saveSetting = (q, key, value, by) => q.query(
  `insert into plan_settings (key, value, updated_by) values ($1, $2, $3)
   on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
  [key, JSON.stringify(value), by])

router.post('/settings/:key', need('ceo', 'cfo'), route(async (req, res) => {
  const { key } = req.params
  if (!Object.hasOwn(P.SETTINGS, key)) return no(res, 404, 'That setting was not found')
  const value = P.SETTINGS[key](req.body?.value)
  await saveSetting(db, key, value, req.who)
  await log(req, 'update', 'plan', key, value)
  await all(req, res)
}))

// ── budget ──────────────────────────────────────────────────────────────────
// The CFO sets a month and the CEO approves it. When the CEO is the one who set
// it, the CFO approves: nobody approves their own.
const saveBudget = (q, req, m, lines) => q.query(
  `insert into budget_months (month, lines, set_by, set_by_name) values ($1, $2, $3, $4)
   on conflict (month) do update set lines = excluded.lines, status = 'waiting', set_by = excluded.set_by,
     set_by_name = excluded.set_by_name, set_at = now(), answered_by_name = null, answered_at = null, note = null`,
  [m, JSON.stringify(lines), req.auth.userId, req.who])
const canApproveBudget = (req, setBy) => setBy !== req.auth.userId && (req.roles.includes('ceo') || req.roles.includes('cfo'))

router.post('/budget/answer', need('ceo', 'cfo'), route(async (req, res) => {
  const { months, yes } = req.body || {}
  const note = P.words(req.body?.note, 500)
  if (!Array.isArray(months) || !months.length || !months.every(m => P.MONTH.test(m))) return no(res, 400, 'Which month?')
  if (!yes && !note) return no(res, 400, 'Say what should change')
  const { rows } = await db.query(
    `update budget_months set status = $2, note = $3, answered_by_name = $4, answered_at = now()
      where month = any($1) and status = 'waiting' and set_by is distinct from $5 returning month`,
    [months, yes ? 'approved' : 'sent_back', note || null, req.who, req.auth.userId])
  if (!rows.length) return no(res, 409, 'Somebody else has to approve a budget you set yourself')
  await log(req, yes ? 'approve' : 'send back', 'budget', rows.map(r => r.month).sort().join(', '), note ? { note } : null)
  await all(req, res)
}))

router.post('/budget/:month', need('ceo', 'cfo'), month, route(async (req, res) => {
  const lines = P.budgetLines(req.body?.lines)
  const locked = await lockedThrough()
  if (locked && P.monthEnd(req.params.month) <= locked) return no(res, 409, 'That month is closed')
  await saveBudget(db, req, req.params.month, lines)
  await log(req, 'update', 'budget', req.params.month, lines)
  await all(req, res)
}))

// The yearly plan from a file: only what is in the file is replaced
router.post('/import', need('ceo', 'cfo'), route(async (req, res) => {
  const file = req.body?.file || {}
  const settings = Object.keys(P.SETTINGS).filter(k => file[k]).map(k => [k, P.SETTINGS[k](file[k])])
  const budget = Object.entries(file.budget || {})
  if (!budget.every(([m]) => P.MONTH.test(m)) || budget.length > 36) return no(res, 400, 'The months in that file could not be read')
  if (!settings.length && !budget.length) return no(res, 400, 'There are no plan numbers in that file')
  const locked = await lockedThrough()
  const months = budget.filter(([m]) => !locked || P.monthEnd(m) > locked).map(([m, lines]) => [m, P.budgetLines(lines)])
  await db.withTransaction(async q => {
    for (const [k, v] of settings) await saveSetting(q, k, v, req.who)
    for (const [m, lines] of months) await saveBudget(q, req, m, lines)
  })
  await log(req, 'import', 'plan', 'Plan numbers from a file', { settings: settings.map(s => s[0]), months: months.map(m => m[0]) })
  await all(req, res)
}))

// ── requests ────────────────────────────────────────────────────────────────
router.post('/requests', route(async (req, res) => {
  const { kind } = req.body || {}
  if (!P.KINDS.includes(kind)) return no(res, 400, 'Choose what kind of request it is')
  const what = P.words(req.body.what, 300)
  if (!what) return no(res, 400, 'Say what it is for')
  const blank = req.body.amount == null || req.body.amount === ''
  const amount = blank ? null : P.number(req.body.amount, { min: 0.01 })
  if (!blank && amount == null) return no(res, 400, 'The amount must be more than zero')
  if (blank && kind !== 'price' && kind !== 'other') return no(res, 400, 'Type the amount in MVR')
  const receipt = P.words(req.body.receipt_url, 500)
  if (receipt && !/^(https:\/\/|\/)/.test(receipt)) return no(res, 400, 'The receipt did not upload. Try it again.')

  const rules = (await db.query(`select value from plan_settings where key = 'rules'`)).rows[0]?.value || null
  const { needs, given } = P.needsYes({ kind, amount }, req.roles, rules)
  const at = new Date().toISOString()
  const yes = given.map(role => ({ role, by: req.auth.userId, name: req.who, at, asking: true }))
  await db.query(
    `insert into money_requests (kind, what, amount, receipt_url, asked_by, asked_by_name, needs, yes, status, answered_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [kind, what, amount, receipt || null, req.auth.userId, req.who, needs, JSON.stringify(yes),
      needs.length ? 'waiting' : 'approved', needs.length ? null : at])
  await log(req, 'create', 'request', what, { kind, amount })
  await all(req, res)
}))

router.post('/requests/:id/:step', route(async (req, res) => {
  const { id, step } = req.params
  if (!UUID.test(id) || !['yes', 'back', 'paid', 'withdraw'].includes(step)) return no(res, 404, 'That request was not found')
  const note = P.words(req.body?.note, 500)
  // Locked while it is answered, so two answers at once cannot both count
  const why = await db.withTransaction(async q => {
    const r = (await q.query('select * from money_requests where id = $1 for update', [id])).rows[0]
    if (!r) return 'That request was not found'
    if (step === 'withdraw') {
      if (r.asked_by !== req.auth.userId || r.status !== 'waiting') return 'Only the person asking can take back a waiting request'
      await q.query(`update money_requests set status = 'withdrawn', answered_at = now() where id = $1`, [id])
      return null
    }
    if (step === 'paid') {
      if (!req.roles.includes('cfo')) return 'Only the CFO, or whoever is covering, can mark it paid'
      if (r.status !== 'approved' || !P.PAID_KINDS.includes(r.kind)) return 'It has to be approved first'
      await q.query(`update money_requests set status = 'paid', paid_by_name = $2, paid_at = now() where id = $1`, [id, req.who])
      return null
    }
    const role = P.canAnswer(r, req.auth.userId, req.roles)
    if (!role) {
      return r.status !== 'waiting' ? 'It has already been answered. Refresh the page.'
        : r.asked_by === req.auth.userId ? 'Somebody else has to approve what you ask for'
          : 'This one is not waiting for you'
    }
    if (step === 'back') {
      if (!note) return 'Say why it is going back'
      await q.query(`update money_requests set status = 'sent_back', note = $2, answered_by_name = $3, answered_at = now() where id = $1`, [id, note, req.who])
      return null
    }
    const yes = [...r.yes, { role, by: req.auth.userId, name: req.who, at: new Date().toISOString() }]
    const done = r.needs.every(n => yes.some(y => y.role === n))
    await q.query(
      `update money_requests set yes = $2, status = $3, answered_by_name = $4, answered_at = case when $5 then now() end where id = $1`,
      [id, JSON.stringify(yes), done ? 'approved' : 'waiting', done ? req.who : null, done])
    return null
  })
  if (why) return no(res, 403, why)
  await log(req, { yes: 'approve', back: 'send back', paid: 'payment', withdraw: 'cancel' }[step], 'request', id, note ? { note } : null)
  await all(req, res)
}))

// ── money pots ──────────────────────────────────────────────────────────────
router.post('/pots/move', need('cfo'), route(async (req, res) => {
  const { from, to } = req.body || {}
  const reason = P.words(req.body?.reason, 300)
  const amount = P.number(req.body?.amount, { min: 0.01 })
  if (![from, to].every(p => !p || P.POTS.includes(p)) || (!from && !to) || from === to) return no(res, 400, 'Choose the pots')
  if (amount == null) return no(res, 400, 'Type an amount above zero')
  if (!reason) return no(res, 400, 'Say why')
  await db.withTransaction(async q => {
    for (const [pot, sum] of [[from, -amount], [to, amount]]) if (pot) await q.query(
      'insert into pot_moves (pot, amount, reason, moved_on, by_name) values ($1, $2, $3, $4, $5)', [pot, sum, reason, R.today(), req.who])
  })
  await log(req, 'update', 'money pots', reason, { from, to, amount })
  await all(req, res)
}))

// ── KPIs ────────────────────────────────────────────────────────────────────
const anyRole = need('ceo', 'cfo', 'coo')
router.post('/kpi/:month/action', anyRole, month, route(async (req, res) => {
  const { kpi, due } = req.body || {}
  const action = P.words(req.body?.action, 300), owner = P.words(req.body?.owner, 80)
  if (!/^[a-z-]{2,30}$/.test(kpi || '')) return no(res, 400, 'Which KPI?')
  if (!action || !owner || !P.DAY.test(due || '')) return no(res, 400, 'A next step needs an action, a person and a date')
  await db.query(
    `insert into kpi_actions (month, kpi, action, owner, due_on, set_by_name) values ($1, $2, $3, $4, $5, $6)
     on conflict (month, kpi) do update set action = excluded.action, owner = excluded.owner, due_on = excluded.due_on,
       set_by_name = excluded.set_by_name, set_at = now()`, [req.params.month, kpi, action, owner, due, req.who])
  await all(req, res)
}))

router.post('/kpi/:month/records', anyRole, month, route(async (req, res) => {
  const values = Object.entries(req.body?.values || {}).filter(([k]) => P.RECORDS.includes(k))
    .map(([k, v]) => [k, v === '' || v == null ? null : P.number(v) ?? P.bad('Those numbers must be zero or more')])
  const get = k => values.find(v => v[0] === k)?.[1]
  if (get('matched') != null && get('matched') > (get('counted') ?? 0)) return no(res, 400, 'More items match than were counted')
  await db.withTransaction(async q => {
    for (const [k, v] of values) {
      if (v == null) await q.query('delete from kpi_records where month = $1 and key = $2', [req.params.month, k])
      else await q.query(
        `insert into kpi_records (month, key, value, set_by_name) values ($1, $2, $3, $4)
         on conflict (month, key) do update set value = excluded.value, set_by_name = excluded.set_by_name, set_at = now()`,
        [req.params.month, k, v, req.who])
    }
  })
  await all(req, res)
}))

// ── closing a month ─────────────────────────────────────────────────────────
router.post('/close/:month/step', month, route(async (req, res) => {
  const { step, done } = req.body || {}
  const role = Object.hasOwn(P.STEPS, step || '') && P.STEPS[step]
  if (!role) return no(res, 400, 'Which step?')
  if (!req.roles.includes(role)) return no(res, 403, `Only the ${R.ROLES[role]}, or whoever is covering, can tick this`)
  if (P.monthEnd(req.params.month) >= R.today()) return no(res, 409, 'That month is not over yet')
  const locked = await lockedThrough()
  if (locked && P.monthEnd(req.params.month) <= locked) return no(res, 409, 'That month is closed')
  if (done === false) await db.query('delete from closing_steps where month = $1 and step = $2', [req.params.month, step])
  else await db.query('insert into closing_steps (month, step, done_by_name) values ($1, $2, $3) on conflict do nothing', [req.params.month, step, req.who])
  await all(req, res)
}))

router.post('/close/:month', need('cfo'), month, route(async (req, res) => {
  const end = P.monthEnd(req.params.month)
  if (end >= R.today()) return no(res, 409, 'That month is not over yet')
  const why = await db.withTransaction(async q => {
    const locked = await lockedThrough(q)
    if (locked && end <= locked) return 'That month is closed already'
    const { rows } = await q.query('select step from closing_steps where month = $1', [req.params.month])
    const left = Object.keys(P.STEPS).length - rows.length
    if (left > 0) return `${left} ${left === 1 ? 'step is' : 'steps are'} not ticked yet`
    await q.query('insert into period_locks (locked_through, note, locked_by) values ($1, $2, $3)', [end, 'Month closed', req.auth.email])
    return null
  })
  if (why) return no(res, 409, why)
  await log(req, 'close', 'month', req.params.month)
  await all(req, res)
}))

// Reopening takes a second person: the CFO closes, the CEO (or Admin) reopens.
// Only the last closed month, so nothing before it comes open with it.
router.post('/reopen', route(async (req, res) => {
  if (!req.auth.admin && !req.roles.includes('ceo')) return no(res, 403, 'Only the CEO or the Admin login can reopen a month')
  const reason = P.words(req.body?.reason, 300)
  if (!reason) return no(res, 400, 'Say why it has to be reopened')
  const locked = await lockedThrough()
  if (!locked) return no(res, 409, 'No month is closed')
  const m = locked.slice(0, 7)
  const before = P.monthEnd(P.addMonths(m, -1))
  await db.withTransaction(async q => {
    await q.query('delete from period_locks where locked_through > $1', [before])
    await q.query('insert into period_locks (locked_through, note, locked_by) values ($1, $2, $3)', [before, `Reopened ${m}: ${reason}`, req.auth.email])
  })
  await log(req, 'reopen', 'month', m, { reason })
  await all(req, res)
}))

module.exports = router
