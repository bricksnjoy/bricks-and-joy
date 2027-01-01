// /api/report-key — a key that lets a helper read the shop's figures, and
// nothing else, for 7 days.
//
// It is for somebody writing a report who should not have a back office login.
// The key opens one address, which only reads, and only the columns written down
// in FEED below: no customer names, phone numbers, addresses, notes, slips or
// passwords. Only a scrambled copy of the key is kept, so it is shown once, to
// the person who made it after typing their own password again.

const express = require('express')
const crypto = require('crypto')
const rateLimit = require('express-rate-limit')
const auth = require('../auth')
const db = require('../db')
const traffic = require('../lib/traffic')

const router = express.Router()
const ok = (res, data) => res.json({ data, error: null })
const no = (res, status, message) => res.status(status).json({ data: null, error: { message } })
const hash = key => crypto.createHash('sha256').update(key).digest('hex')
const DAYS = 7

const FEED = {
  orders: 'id, customer_id, product_id, product_name, qty, unit_price, total_price, unit_cost, discount, channel, came_from, status, order_date, delivery_date, delivered_on, fulfilment, invoice_number, payment_status, payment_method, paid_at, paid_currency, paid_usd, usd_rate, delivery_fee, delivery_fee_covered, special_request_cost, special_request_covered, refund_amount, refunded_on, stock_deducted, stock_place, created_at',
  products: 'id, name, category, sku, cost_price, sell_price, sale_price, stock_qty, low_stock_threshold, discontinued, created_at',
  expenses: 'id, description, category, amount, currency, paid_from, expense_date, ad_platform, usd_credited, ad_rate, usd_amount, fx_rate, product_id, qty, subscription_id, subscription_period',
  purchase_orders: 'id, supplier_id, supplier_name, product_id, product_name, qty, unit_cost, total_cost, extra_share, status, order_date, expected_date, received_at, batch_id, batch_no, cost_type, stock_added',
  supplier_payments: 'id, purchase_order_id, supplier_id, supplier_name, amount, payment_date, payment_method, batch_no',
  cash_movements: 'id, kind, amount, occurred_on, expected, variance',
  usd_movements: 'id, kind, usd, amount, occurred_on, book_id',
  loans: 'id, amount, taken_on, received_date, tenure_months, grace_months, profit_rate, rate_type, total_payable, monthly_payment, payment_day, monthly_auto, status',
  loan_payments: 'id, loan_id, amount, principal, profit, method, due_date, paid_on',
  reconciliations: 'id, account, period_start, period_end, statement_in, statement_out, opening_balance, closing_balance, cleared, created_at',
  settled_entries: 'book_id',
  early_months: 'month, orders, revenue, cos, ad, other',
  ad_campaigns: 'id, name, platform, goal, status, start_date, end_date, usd_spent, rate_override, audience_split',
  ad_campaign_months: 'id, campaign_id, month, usd_spent, impressions, reach, clicks, profile_visits, messages, likes, new_followers, orders_count',
  events: 'id, name, status, platform, event_date, reach, likes, followers, cash_amount, product_cost',
  subscriptions: 'id, name, price, currency, months, start_date, expires_on, renews',
}
// Typed by hand, so a customer's name or number can end up in them
const TYPED = [['expenses', 'description'], ['orders', 'payment_method'], ['events', 'name'], ['ad_campaigns', 'name']]

// The website as the Website Traffic page counts it: real people only, without
// our own team, and only totals
const website = () => db.withTransaction(async c => {
  const { from } = await traffic.prepare(c, 365)
  const q = async sql => (await c.query(sql)).rows
  const real = 'person and not staff'
  const o = { from }
  o.totals = (await q(traffic.totalsSql(`day >= '${from}'`)))[0]
  o.months = await q(traffic.perSql('month', 'YYYY-MM', `day >= '${from}'`))
  o.days = await q(traffic.perSql('day', 'YYYY-MM-DD', `day >= '${from}'`))
  o.sources = await q(`select coalesce(source, 'Direct') as source, count(*)::int as visits, sum(orders)::int as orders from v where ${real} group by 1 order by 2 desc limit 12`)
  o.devices = await q(`select device, count(*)::int as visits, sum(orders)::int as orders from v where ${real} group by 1 order by 2 desc`)
  o.toys = await q(`select p.name, count(distinct ev.session) filter (where ev.type = 'product')::int as looked, count(distinct ev.session) filter (where ev.type = 'add')::int as added
      from ev join products p on p.id = ev.product_id group by p.id order by 2 desc limit 20`)
  o.load_ms = (await q(`select percentile_cont(0.5) within group (order by num)::int as half from ev where type = 'perf' and num > 0`))[0].half
  o.carts = (await q(`select count(*) filter (where not ordered)::int as left_behind, coalesce(sum(value) filter (where not ordered), 0)::float as left_value, count(*) filter (where ordered)::int as ordered
      from site_carts where not staff and coalesce(visitor, '') not in (select visitor from us)`))[0]
  return o
})

async function feed(salt) {
  const out = {}
  for (const [table, cols] of Object.entries(FEED)) out[table] = (await db.query(`select ${cols} from ${table}`)).rows

  // The same customer keeps the same made-up tag, so repeat buyers can be
  // counted without saying who they are
  const tag = id => id && crypto.createHmac('sha256', salt).update(String(id)).digest('hex').slice(0, 12)
  out.orders.forEach(o => { o.customer_id = tag(o.customer_id) })

  const { rows } = await db.query(
    `select name from customers where length(trim(name)) > 3 union select customer_name from orders where length(trim(customer_name)) > 3`)
  const names = rows.map(r => r.name.trim()).sort((a, b) => b.length - a.length).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const who = names.length ? new RegExp(`(?<![\\p{L}\\p{N}])(${names.join('|')})(?![\\p{L}\\p{N}])`, 'giu') : null
  for (const [table, col] of TYPED) for (const r of out[table]) if (r[col]) {
    if (who) r[col] = r[col].replace(who, '[customer]')
    r[col] = r[col].replace(/(?:\+?960[\s-]?)?\b[379]\d{2}[\s-]?\d{4}\b/g, '[phone]').replace(/\S+@\S+/g, '[email]')
  }
  out.counts = (await db.query(
    `select (select count(*) from customers)::int as customers, (select count(*) from loyalty_members where not closed)::int as joy_club`)).rows[0]
  out.website = await website()
  out.reviews = (await db.query('select count(*)::int as n, round(avg(rating), 2) as average from product_reviews where approved')).rows[0]
  out.joy_tiers = (await db.query('select tier, count(*)::int as members from loyalty_members where not closed group by tier')).rows
  out.stock_months = (await db.query('select month, out_of_stock, sell_value from stock_months order by month')).rows
  out.made_at = new Date().toISOString()
  return out
}

router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next() })

// Counted for every request with a wrong key, so one can't be guessed
const guesses = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
  skipSuccessfulRequests: true, handler: (_req, res) => no(res, 429, 'Too many wrong tries — wait 15 minutes') })

router.get('/feed', guesses, async (req, res) => {
  const key = String(req.get('x-report-key') || '').trim()
  const { rows } = key ? await db.query(
    `update report_keys set last_used_at = now(), uses = uses + 1 where key_hash = $1 and expires_at > now() returning id, made_by, uses`, [hash(key)]) : { rows: [] }
  if (!rows[0]) return no(res, 401, 'This report key is wrong, switched off or out of date')
  if (rows[0].uses === 1) await db.query(
    `insert into audit_log (user_email, action, entity, entity_label) values ($1, 'view', 'report_key', 'Report key used for the first time')`, [rows[0].made_by])
  ok(res, await feed(rows[0].id))
})

// ── making one and switching it off ─────────────────────────────────────────
router.use(auth.requireStaff)
const note = (req, action, label) => db.query(
  `insert into audit_log (user_email, action, entity, entity_label) values ($1, $2, 'report_key', $3)`, [req.auth.email, action, label])
const tries = rateLimit({
  windowMs: 15 * 60 * 1000, max: 5, standardHeaders: true, legacyHeaders: false,
  keyGenerator: req => req.auth.userId, skipSuccessfulRequests: true, requestWasSuccessful: req => !req.wrongPassword,
  handler: (_req, res) => no(res, 429, 'Too many wrong tries — wait 15 minutes'),
})

router.get('/', async (_req, res) => {
  const { rows } = await db.query('select made_by, made_at, expires_at, last_used_at from report_keys where expires_at > now() limit 1')
  ok(res, rows[0] || null)
})

router.post('/', tries, async (req, res) => {
  const me = await auth.findUserById(req.auth.userId)
  if (!(await auth.verifyPassword(me, req.body?.confirm))) { req.wrongPassword = true; return no(res, 400, 'That is not your back office password') }
  const key = 'bnj_' + crypto.randomBytes(32).toString('base64url')
  // One key at a time: a new one switches the old one off
  await db.query(
    `with gone as (delete from report_keys) insert into report_keys (key_hash, made_by, expires_at) values ($1, $2, now() + make_interval(days => $3))`,
    [hash(key), req.auth.email, DAYS])
  await note(req, 'create', `Report key made, works for ${DAYS} days`)
  ok(res, { key })
})

router.delete('/', async (req, res) => {
  const { rowCount } = await db.query('delete from report_keys')
  if (rowCount) await note(req, 'delete', 'Report key switched off')
  ok(res, true)
})

module.exports = router
