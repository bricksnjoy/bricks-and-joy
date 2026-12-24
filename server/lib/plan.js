// The rules behind KPIs, the budget, money pots, requests and month closing:
// who may do what, and what counts as valid.
//
// This file is in a public repository. The shop's targets, limits and budget are
// stored in the database (plan_settings, budget_months), never written here.

const db = require('../db')
const R = require('./roleTasks')

const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/
const DAY = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
const POTS = ['stock', 'shipping', 'running', 'reserve', 'profit']
const BUDGET_LINES = ['sales', 'units', 'products', 'freight', 'damaged', 'packaging', 'ads', 'prizes', 'software', 'admin', 'pay', 'loan', 'cash']
const KINDS = ['expense', 'own-money', 'refund', 'discount', 'price', 'write-off', 'other']
const PAID_KINDS = ['expense', 'own-money', 'refund']   // the ones that end with money being sent
const RECORDS = ['followers', 'counted', 'matched', 'damaged']
// The nine steps before a month can be closed, and whose they are
const STEPS = {
  sales: 'cfo', bills: 'cfo', batches: 'cfo', stock: 'coo', owed: 'cfo',
  actuals: 'cfo', bank: 'cfo', pots: 'cfo', differences: 'cfo',
}

const number = (v, { min = 0, max = 1e8 } = {}) => {
  const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v)
  return v != null && Number.isFinite(n) && n >= min && n <= max ? n : null
}
const words = (v, max) => String(v ?? '').trim().slice(0, max)
const monthEnd = month => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }
const addMonths = (month, n) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7) }

// ── what can be typed into the settings ─────────────────────────────────────
// Each returns the cleaned value, or throws a sentence for the person.
const bad = message => { throw Object.assign(new Error(message), { say: true }) }

const SETTINGS = {
  // { kpi: { target, red } }
  targets(v) {
    const out = {}
    for (const [k, t] of Object.entries(v || {})) {
      if (!/^[a-z-]{2,30}$/.test(k)) bad('That KPI was not found')
      const target = number(t?.target), red = number(t?.red)
      if (target == null || red == null) bad('Every KPI needs a target and a red limit')
      out[k] = { target, red }
    }
    return out
  },
  // { from: 'YYYY-MM', reserveMonths, pots: { stock: { share, start } } }, shares in percent
  pots(v) {
    if (!MONTH.test(v?.from || '')) bad('Choose the month the pots start in')
    const pots = {}
    let total = 0
    for (const p of POTS) {
      const share = number(v.pots?.[p]?.share, { max: 100 }), start = number(v.pots?.[p]?.start ?? 0, { min: -1e8 })
      if (share == null || start == null) bad('Every pot needs a share')
      pots[p] = { share, start }
      total += share
    }
    if (Math.abs(total - 100) > 0.001) bad(`The shares add up to ${Math.round(total * 100) / 100}%. They must add up to 100%.`)
    return { from: v.from, reserveMonths: number(v.reserveMonths ?? 0, { max: 24 }) ?? 0, pots }
  },
  // { free: up to this needs no yes, both: over this needs the CEO and the CFO }
  rules(v) {
    const free = number(v?.free), both = number(v?.both)
    if (free == null || both == null) bad('Type both limits')
    if (both < free) bad('The second limit must be the bigger one')
    return { free, both }
  },
  // [{ month, products }]
  batches(v) {
    if (!Array.isArray(v) || v.length > 24) bad('The batches could not be read')
    return v.map(b => {
      const products = number(b?.products)
      if (!MONTH.test(b?.month || '') || products == null) bad('Every batch needs a month and an amount')
      return { month: b.month, products }
    }).sort((a, b) => a.month.localeCompare(b.month))
  },
}
function budgetLines(v) {
  const out = {}
  for (const k of BUDGET_LINES) {
    if (v?.[k] == null || v[k] === '') continue
    const n = number(v[k], { min: k === 'cash' ? -1e8 : 0 })
    if (n == null) bad('Budget numbers must be zero or more')
    out[k] = n
  }
  if (out.sales == null) bad('The budget needs planned sales')
  return out
}

// ── requests ────────────────────────────────────────────────────────────────
/**
 * Whose yes a request needs.
 *   up to the first limit   nobody's, for a normal expense
 *   up to the second        the CFO's, or the CEO's when the CFO is asking
 *   over the second         both; the one asking has given theirs by asking
 * Without limits set, nothing goes through without a yes.
 */
function needsYes({ kind, amount }, askerRoles, rules) {
  if (kind === 'expense' && rules && amount != null && amount <= rules.free) return { needs: [], given: [] }
  const big = rules ? amount != null && amount > rules.both : false
  const asking = askerRoles.includes('cfo') ? 'cfo' : askerRoles.includes('ceo') ? 'ceo' : null
  if (big) return { needs: ['ceo', 'cfo'], given: asking ? [asking] : [] }
  return { needs: [asking === 'cfo' ? 'ceo' : 'cfo'], given: [] }
}

/** The role this person can say yes for on this request, or null. Never their own request, and never twice. */
function canAnswer(request, userId, roles) {
  if (request.status !== 'waiting' || !userId || request.asked_by === userId) return null
  if (request.yes.some(y => y.by === userId)) return null
  return request.needs.find(role => roles.includes(role) && !request.yes.some(y => y.role === role)) || null
}

const rolesOf = (holders, userId) => holders.filter(h => R.does(h, userId)).map(h => h.role)

// ── the shelf, once a day ───────────────────────────────────────────────────
async function keepStock() {
  const { rows } = await db.query(`
    insert into stock_months (month, out_of_stock, sell_value)
      select to_char(now() at time zone 'Indian/Maldives', 'YYYY-MM'),
             count(*) filter (where coalesce(stock_qty, 0) <= 0),
             coalesce(sum(greatest(coalesce(stock_qty, 0), 0) * coalesce(sell_price, 0)), 0)
        from products where not coalesce(discontinued, false)
    on conflict (month) do update set out_of_stock = excluded.out_of_stock, sell_value = excluded.sell_value, updated_at = now()
    returning month, out_of_stock`)
  return rows[0]
}

module.exports = {
  MONTH, DAY, POTS, BUDGET_LINES, KINDS, PAID_KINDS, RECORDS, STEPS, SETTINGS,
  number, words, bad, budgetLines, monthEnd, addMonths, needsYes, canAnswer, rolesOf, keepStock,
}
