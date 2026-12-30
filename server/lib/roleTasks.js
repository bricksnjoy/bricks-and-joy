// The repeating tasks of each role, and which of them are due today.
//
// Nothing is created ahead of time: a task is a rule ("weekly, usually Sunday"),
// and its turn is worked out from today's date. Ticking saves one row for that
// turn (role_task_ticks), so the task is back by itself the next time round.
//
// This file is in a public repository: no names, amounts or limits in here.

const db = require('../db')

const ZONE = 'Indian/Maldives'
const ROLES = {
  ceo: 'CEO',
  cfo: 'CFO',
  coo: 'COO',
}
const SUN = 0, MON = 1, TUE = 2, WED = 3, THU = 4

// A batch is ordered every two months: budget, plan and money check in one
// month, ordered on the 1st of the next, and on the shelf 90 days after.
const BUDGET_MONTHS = [2, 4, 6, 8, 10]
const ORDER_MONTHS = [3, 5, 7, 9, 11]
const ARRIVAL_MONTHS = [4, 6, 8, 10, 12]

// day: 'day', { week: usual weekday } or { month: date or 'last', only: months }
// page and view: what its button opens (src/lib/openPage.js)
const t = (key, role, area, repeat, title, done, page, view) => ({ key, role, area, repeat, title, done, page, view })
const TASKS = [
  t('ceo-messages', 'ceo', 'Customers', 'day', 'Answer Instagram messages, twice a day', 'No message is left unanswered', 'messages'),
  t('ceo-urgent', 'ceo', 'Team', 'day', 'Clear anything urgent waiting for your yes', 'Each one is approved or sent back', 'money-requests'),
  t('ceo-summary', 'ceo', 'Reports', { week: SUN }, 'Read the numbers and act on the bad ones', 'Each bad number has a next step', 'kpis'),
  t('ceo-call', 'ceo', 'Team', { week: SUN }, 'Call with the CFO: three goals for the week', 'Three goals are agreed', 'tasks'),
  t('ceo-late', 'ceo', 'Team', { week: THU }, 'Clear late tasks', 'Each one is done, moved or dropped', 'tasks'),
  t('ceo-post', 'ceo', 'Marketing', { week: WED }, 'Make and schedule one Instagram post', 'The post is scheduled', 'planning'),
  t('ceo-ad', 'ceo', 'Marketing', { week: WED }, 'Check the ad, stop it if it brings no sales', 'The ad is earning, or stopped', 'ads'),
  t('ceo-order', 'ceo', 'Batches', { month: 1, only: ORDER_MONTHS }, 'Place the batch order', 'Ordered, with the date it should arrive', 'purchase-orders'),
  t('ceo-review', 'ceo', 'Reports', { month: 10 }, 'Review the monthly report, agree 3 actions', 'Three actions each have an owner', 'profit-loss'),
  t('ceo-posts', 'ceo', 'Marketing', { month: 20 }, 'Plan next month’s 4 posts', 'Four posts have a product and a date', 'planning'),
  t('ceo-campaign', 'ceo', 'Marketing', { month: 20 }, 'Choose products for the next campaign', 'The products and the offer are chosen', 'planning'),
  t('ceo-spending', 'ceo', 'Money', { month: 25 }, 'Approve next month’s spending', 'Approved or sent back', 'budget'),
  t('ceo-priorities', 'ceo', 'Team', { month: 25 }, 'Set three priorities for next month', 'Each one has an owner', 'tasks'),
  t('ceo-receipts', 'ceo', 'Money', { month: 'last' }, 'Send the ad receipts to the CFO', 'Every top-up has a receipt', 'ads'),

  t('cfo-payments', 'cfo', 'Money', 'day', 'Match payments to orders', 'No slip is left waiting', 'orders', 'review'),
  t('cfo-expenses', 'cfo', 'Money', 'day', 'Check receipts and approve expenses', 'Every cost has a receipt', 'costs'),
  t('cfo-cash', 'cfo', 'Money', { week: MON }, 'Check cash in the bank against the plan', 'Any gap is explained', 'reconciliation'),
  t('cfo-bills', 'cfo', 'Money', { week: THU }, 'Pay bills and chase unpaid invoices', 'Bills are paid and customers reminded', 'invoices', 'unpaid'),
  t('cfo-requests', 'cfo', 'Money', { week: THU }, 'Approve refunds, discounts and requests', 'Nothing is left waiting', 'money-requests'),
  t('cfo-call', 'cfo', 'Team', { week: SUN }, 'Call with the CEO: money and problems', 'Three goals are agreed', 'tasks'),
  t('cfo-split', 'cfo', 'Money', { month: 1 }, 'Draft the split of last month’s sales into the pots', 'The draft is written down', 'money-pots'),
  t('cfo-ads', 'cfo', 'Marketing', { month: 1 }, 'Send the ads money to the CEO', 'The transfer is recorded', 'money-pots'),
  t('cfo-close', 'cfo', 'Money', { month: 5 }, 'Reconcile, close the books, correct the split', 'The month is locked and matches the bank', 'month-closing'),
  t('cfo-budget', 'cfo', 'Batches', { month: 7, only: BUDGET_MONTHS }, 'Set the batch budget', 'The COO has the budget', 'money-pots'),
  t('cfo-report', 'cfo', 'Reports', { month: 8 }, 'Check the monthly report', 'It is ready for the CEO', 'profit-loss'),
  t('cfo-pension', 'cfo', 'Compliance', { month: 15 }, 'Pay bills, and pension if there is staff', 'The payment slip is saved', 'costs'),
  t('cfo-confirm', 'cfo', 'Batches', { month: 21, only: BUDGET_MONTHS }, 'Money check, then confirm the batch', 'Confirmed, or sent back to order less', 'money-pots'),
  t('cfo-spending', 'cfo', 'Money', { month: 25 }, 'Set next month’s spending budget', 'Sent to the CEO to approve', 'budget'),
  t('cfo-gst', 'cfo', 'Compliance', { month: 28 }, 'File GST, if registered', 'Filed, with the proof saved', 'profit-loss', 'gst'),

  t('coo-confirm', 'coo', 'Orders', 'day', 'Confirm new orders', 'No new order is left waiting', 'orders', 'review'),
  t('coo-pack', 'coo', 'Orders', 'day', 'Pack orders and hand them over for delivery', 'Everything for today has left', 'orders', 'created'),
  t('coo-late', 'coo', 'Orders', 'day', 'Check late deliveries', 'The customer knows the new date', 'deliveries', 'assigned'),
  t('coo-reorder', 'coo', 'Stock', { week: SUN }, 'Check the reorder list', 'Items for the next batch are chosen', 'restock-planner'),
  t('coo-count', 'coo', 'Stock', { week: WED }, 'Count 10 items', 'Differences have a reason', 'inventory'),
  t('coo-suppliers', 'coo', 'Batches', { week: TUE }, 'Message suppliers and update tracking', 'Every open batch has a fresh date', 'purchase-orders'),
  t('coo-returns', 'coo', 'Customers', { week: THU }, 'Clear returns, damaged items and complaints', 'Each one is replaced, refunded or answered', 'orders', 'all'),
  t('coo-delivery', 'coo', 'Team', { week: SUN }, 'Agree the week’s delivery days', 'Each delivery has a day and a person', 'deliveries', 'unassigned'),
  t('coo-receive', 'coo', 'Batches', { month: 1, only: ARRIVAL_MONTHS }, 'Receive the new stock, count and check', 'Counted and added to stock', 'purchase-orders'),
  t('coo-differences', 'coo', 'Stock', { month: 8 }, 'Fix differences between shelf and back office', 'Shelf and back office match', 'inventory'),
  t('coo-points', 'coo', 'Stock', { month: 12 }, 'Check sold per month and reorder points', 'Odd numbers are looked at', 'restock-planner'),
  t('coo-plan', 'coo', 'Batches', { month: 15, only: BUDGET_MONTHS }, 'Plan the batch order', 'It fits the budget and is with the CFO', 'restock-planner'),
  t('coo-prices', 'coo', 'Batches', { month: 18 }, 'Check supplier delays and price changes', 'The order plan is up to date', 'supplier-catalog'),
  t('coo-month', 'coo', 'Reports', { month: 'last' }, 'Record stock-outs, followers, members and cash', 'All four are saved for the month', 'kpis'),
]
const byKey = new Map(TASKS.map(x => [x.key, x]))

// ── daily tasks that come up only when something is waiting ─────────────────
// Each query gives the id of everything waiting now; an order with several lines
// counts once. A daily task without one (Instagram messages, which the back
// office cannot see) comes up every day.
const ORDER = `coalesce(nullif(invoice_number, ''), id::text)`
const OPEN = `coalesce(status, 'pending') not in ('delivered', 'cancelled')`
const requestsFor = (role, only = 'true') =>
  `select 'request ' || id as id from money_requests where status = 'waiting' and '${role}' = any(needs) and not yes @> '[{"role":"${role}"}]' and ${only}`
const WAITING = {
  'ceo-urgent': requestsFor('ceo'),
  // A slip that was sent back waits for the customer, not for us
  'cfo-payments': `select ${ORDER} as id from orders where coalesce(status, '') <> 'cancelled'
    and (slip_status = 'review' or (slip_status is null and payment_status = 'unpaid' and transfer_slip_url <> ''))`,
  // Every cost is looked at once, from the day the lists started
  'cfo-expenses': `select 'cost ' || id as id from expenses where (created_at at time zone '${ZONE}')::date >= $2::date
    union all ${requestsFor('cfo', `kind = 'expense'`)}`,
  'coo-confirm': `select ${ORDER} as id from orders where status = 'review' and slip_status is distinct from 'resend'`,
  'coo-pack': `select ${ORDER} as id from orders where coalesce(status, 'pending') in ('created', 'pending') and coalesce(delivery_date, $1::date) <= $1::date`,
  'coo-late': `select ${ORDER} as id from orders where ${OPEN} and status is distinct from 'review' and delivery_date < $1::date`,
}
const ONCE = ['cfo-expenses']      // ticked off for good; the others are back tomorrow if still waiting
const LAST_HOUR = 20               // what arrives in the evening is not held against that day

// ── dates, as plain YYYY-MM-DD ──────────────────────────────────────────────
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(new Date())
const hour = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hour: '2-digit', hourCycle: 'h23' }).format(new Date()))
const at = d => new Date(`${d}T00:00:00Z`)
const iso = d => d.toISOString().slice(0, 10)
const plus = (d, n) => { const x = at(d); x.setUTCDate(x.getUTCDate() + n); return iso(x) }
const weekday = d => at(d).getUTCDay()

// The day a monthly task falls on in one month, or null when it skips that month
function dueInMonth(rule, year, month) {
  const m = at(`${year}-01-01`)
  m.setUTCMonth(month)                       // rolls into the year before or after
  if (rule.only && !rule.only.includes(m.getUTCMonth() + 1)) return null
  if (rule.month === 'last') { m.setUTCMonth(m.getUTCMonth() + 1); m.setUTCDate(0) } else m.setUTCDate(rule.month)
  return iso(m)
}

/**
 * The turns of a task to show today: [{ due, state }], state being
 * late | today | week | month. Turns from before the lists started are left out,
 * so nobody begins with a list of things they are already late for.
 */
function turns(task, day, started) {
  const { repeat } = task
  if (repeat === 'day') return [{ due: day, state: 'today' }]

  // Weekly: due any day of the week, Sunday to Saturday; the usual day is a
  // hint. Kept under the week's first day. `before` is last week's turn: missing
  // that one makes this one late (see listsFor).
  if (repeat.week != null) {
    const sunday = plus(day, -weekday(day))
    const before = plus(sunday, -7)
    return [{ due: sunday, before: before >= started ? before : null, usual: plus(sunday, repeat.week), state: plus(sunday, repeat.week) === day ? 'today' : 'week' }]
  }

  const [y, m] = day.split('-').map(Number)
  const out = []
  // The newest turn that has come due. Older ones have been overtaken by it.
  for (let back = 0; back < 12; back++) {
    const due = dueInMonth(repeat, y, m - 1 - back)
    if (!due || due > day) continue
    if (due >= started) out.push({ due, state: due === day ? 'today' : 'late' })
    break
  }
  const next = dueInMonth(repeat, y, m - 1)
  if (next && next > day) out.push({ due: next, state: 'month' })
  return out
}

/**
 * Every turn of a task that falls in one month ('YYYY-MM'), for the calendar and
 * the tasks-done KPI: [{ due, day, over }]. `day` is where it sits on the
 * calendar, `over` that its time has passed. A weekly turn belongs to the month
 * its usual day is in.
 */
function turnsInMonth({ repeat }, month, now, started) {
  const [y, m] = month.split('-').map(Number)
  const first = `${month}-01`
  const last = dueInMonth({ month: 'last' }, y, m - 1)
  if (repeat.month) {
    const due = dueInMonth(repeat, y, m - 1)
    return due && due >= started ? [{ due, day: due, over: due < now }] : []
  }
  const out = []
  for (let d = first; d <= last; d = plus(d, 1)) {
    if (d < started) continue
    if (repeat === 'day') out.push({ due: d, day: d, over: d < now })
    else if (weekday(d) === repeat.week) {
      const sunday = plus(d, -repeat.week)
      out.push({ due: sunday, day: d, over: plus(sunday, 6) < now })
    }
  }
  return out
}

// ── who holds what ──────────────────────────────────────────────────────────
const STARTED = 'role_tasks_started'
let startedOn = null
async function started() {
  if (startedOn) return startedOn
  await db.query('insert into app_settings (key, value) values ($1, $2) on conflict (key) do nothing', [STARTED, JSON.stringify(today())])
  startedOn = (await db.query('select value from app_settings where key = $1', [STARTED])).rows[0].value
  return startedOn
}

// Once: the company logins get their own role, and the CEO covers the COO's work
// until the Admin login says otherwise.
async function setup() {
  await started()
  for (const role of Object.keys(ROLES)) {
    await db.query(
      `insert into role_holders (role, holder_id, cover_id) values ($1,
         (select id from app_users where email = $2 and role = 'staff'),
         (select id from app_users where email = $3 and role = 'staff'))
       on conflict (role) do nothing`,
      [role, `${role}@bricksandjoy.com`, role === 'coo' ? 'ceo@bricksandjoy.com' : null])
  }
}

const PERSON = `coalesce(nullif(u.short_name, ''), nullif(u.full_name, ''), u.email::text)`

// Somebody whose back office access was removed holds nothing any more
async function holders() {
  const { rows } = await db.query(`
    select r.role,
           (select json_build_object('id', u.id, 'name', ${PERSON}) from app_users u where u.id = r.holder_id and u.role = 'staff') as holder,
           (select json_build_object('id', u.id, 'name', ${PERSON}) from app_users u where u.id = r.cover_id and u.role = 'staff') as cover
      from role_holders r`)
  return Object.keys(ROLES).map(role => ({ role, label: ROLES[role], holder: null, cover: null, ...rows.find(r => r.role === role) }))
}
const does = (h, userId) => h.holder?.id === userId || h.cover?.id === userId

/**
 * What each of those daily tasks is waiting for right now: Map of key to ids.
 * Also keeps today's row in role_task_days, for the calendar and the tasks-done
 * KPI, so cron calls it through the day as well.
 */
async function lookForWork() {
  const day = today()
  const from = await started()
  const late = hour() >= LAST_HOUR
  return new Map(await Promise.all(Object.entries(WAITING).map(async ([key, sql]) => {
    // $1 is today and $2 the day the lists started; naming both keeps one shape for all
    const { rows } = await db.query(
      `with days as (select $1::date as today, $2::date as started), w as (${sql})
       select distinct w.id from w, days
        where not exists (select 1 from role_task_days d where d.task_key = $3 and w.id = any(d.handled) and (d.on_day = $1::date or $4))`,
      [day, from, key, ONCE.includes(key)])
    const ids = rows.map(r => r.id)
    if (late) await db.query(
      `update role_task_days set waiting = array(select unnest(waiting) intersect select unnest($3::text[])) where task_key = $1 and on_day = $2`, [key, day, ids])
    else await db.query(
      `insert into role_task_days (task_key, on_day, waiting) select $1, $2, $3::text[] where cardinality($3::text[]) > 0
         or exists (select 1 from role_task_days where task_key = $1 and on_day = $2)
       on conflict (task_key, on_day) do update set waiting = excluded.waiting`, [key, day, ids])
    return [key, ids]
  })))
}

// Map of 'key@day' to how many were left, for the days there was anything
async function workDays(from, to) {
  const { rows } = await db.query('select task_key, on_day, cardinality(waiting) as left from role_task_days where on_day between $1 and $2', [from, to])
  return new Map(rows.map(r => [`${r.task_key}@${r.on_day}`, r.left]))
}

/** Tick off what was waiting, or put it back. `seen` is what was on their screen. */
async function setHandled(key, seen) {
  if (!WAITING[key]) return
  const now = (await lookForWork()).get(key)
  await db.query(
    seen ? `insert into role_task_days (task_key, on_day, handled) values ($1, $2, $3)
              on conflict (task_key, on_day) do update set handled = role_task_days.handled || excluded.handled`
      : `update role_task_days set handled = '{}' where task_key = $1 and on_day = $2`,
    seen ? [key, today(), now.filter(id => seen.includes(id))] : [key, today()])
}

/** The lists this login may see: the roles they hold or cover. Admin looks at all three. */
async function listsFor({ userId, admin }) {
  const day = today()
  const from = await started()
  const mine = (await holders()).filter(h => admin || does(h, userId))
  const work = await lookForWork()
  const had = await workDays(day, day)
  const items = mine.flatMap(h => TASKS.filter(x => x.role === h.role).flatMap(task =>
    turns(task, day, from).map(turn => ({ ...task, ...turn, id: `${task.key}@${turn.due}` }))))

  const { rows } = items.length ? await db.query(
    `select k.task_key, k.due_on, k.done_at, coalesce(${PERSON}, k.done_by_email) as done_by
       from role_task_ticks k left join app_users u on u.id = k.done_by
      where k.task_key = any($1) and k.due_on = any($2)`,
    [[...new Set(items.map(i => i.key))], [...new Set(items.flatMap(i => [i.due, i.before]).filter(Boolean))]]) : { rows: [] }
  const ticks = new Map(rows.map(r => [`${r.task_key}@${r.due_on}`, { at: r.done_at, by: r.done_by }]))

  // Nothing waiting: done if there was something earlier today, else not on the list
  const tickOf = i => {
    const tick = ticks.get(i.id) || null
    if (!WAITING[i.key]) return tick
    return work.get(i.key).length ? null : tick || { at: null, by: null }
  }

  for (const i of items) if (i.before && !ticks.has(`${i.key}@${i.before}`)) i.state = 'late'

  return {
    today: day,
    admin: !!admin,
    lists: mine.map(h => ({
      ...h, mine: does(h, userId),
      tasks: items.filter(i => i.role === h.role && (!WAITING[i.key] || work.get(i.key).length || had.has(i.id))).map(({ role, repeat, before, ...i }) => ({
        ...i, waiting: work.get(i.key), repeats: WAITING[i.key] ? 'When there is one' : repeat === 'day' ? 'Every day' : repeat.week != null ? 'Every week' : repeat.only ? 'Batch months' : 'Every month',
        tick: tickOf(i),
      })),
    })),
  }
}

async function ticksFor(keys, from, to) {
  const { rows } = await db.query(
    `select k.task_key, k.due_on, k.done_at, coalesce(${PERSON}, k.done_by_email) as done_by
       from role_task_ticks k left join app_users u on u.id = k.done_by
      where k.task_key = any($1) and k.due_on between $2 and $3`, [keys, from, to])
  return new Map(rows.map(r => [`${r.task_key}@${r.due_on}`, { at: r.done_at, by: r.done_by }]))
}

/** One month of the lists this login may see: { today, month, lists: [{ role, turns }] } */
async function calendarFor({ userId, admin }, month) {
  const now = today()
  const from = await started()
  const lists = (await holders()).filter(h => admin || does(h, userId))
  if (month === now.slice(0, 7)) await lookForWork()
  const had = await workDays(`${month}-01`, `${month}-${dueInMonth({ month: 'last' }, ...ym(month)).slice(8)}`)
  // A week that began in the month before is kept under its Sunday
  const ticks = await ticksFor(TASKS.map(x => x.key), plus(`${month}-01`, -7), `${month}-${dueInMonth({ month: 'last' }, ...ym(month)).slice(8)}`)
  return {
    today: now, month,
    lists: lists.map(h => ({
      role: h.role, label: h.label,
      turns: TASKS.filter(x => x.role === h.role).flatMap(task => turnsInMonth(task, month, now, from).flatMap(({ due, day, over }) => {
        const id = `${task.key}@${due}`
        const tick = ticks.get(id) || null
        if (WAITING[task.key] && !had.has(id)) return []
        const done = WAITING[task.key] ? had.get(id) === 0 : !!tick
        return [{ id, title: task.title, area: task.area, daily: task.repeat === 'day', day, tick: done ? tick : null, state: done ? 'done' : over ? 'missed' : 'open' }]
      })),
    })),
  }
}
const ym = month => { const [y, m] = month.split('-').map(Number); return [y, m - 1] }

/** Tasks done out of those whose time has passed, by month and role: { 'YYYY-MM': { ceo: 0.9 } } */
async function doneShare(months) {
  const now = today()
  const from = await started()
  const ticks = await ticksFor(TASKS.map(x => x.key), plus(`${months[0]}-01`, -7), now)
  const had = await workDays(`${months[0]}-01`, now)
  return Object.fromEntries(months.map(month => [month, Object.fromEntries(Object.keys(ROLES).map(role => {
    let done = 0, all = 0
    for (const task of TASKS.filter(x => x.role === role)) for (const { due, over } of turnsInMonth(task, month, now, from)) {
      const id = `${task.key}@${due}`
      if (WAITING[task.key] && !had.has(id)) continue
      const ticked = WAITING[task.key] ? had.get(id) === 0 : ticks.has(id)
      if (ticked) done++
      if (ticked || over) all++
    }
    return [role, all ? done / all : null]
  }))]))
}

/** Whether this login may tick this turn of this task today. Returns why not, or null. */
async function refuse({ userId }, key, due) {
  const task = byKey.get(key)
  if (!task) return 'That task was not found'
  const h = (await holders()).find(x => x.role === task.role)
  if (!does(h, userId)) return `Only the ${h.label}, or whoever is covering, can tick this`
  if (!turns(task, today(), await started()).some(x => x.due === due)) return 'That task has moved on to its next turn. Refresh the page.'
  return null
}

module.exports = { ROLES, TASKS, turns, turnsInMonth, today, setup, holders, does, listsFor, calendarFor, doneShare, refuse, lookForWork, setHandled }
