// The budget, the money pots and the KPIs, worked out from the shop's own records.
//
// Sales and costs come from the Income Statement (lib/statements.js), so these
// pages never disagree with Financial Reports. What was planned, the targets and
// the limits are stored on the server (server/routes/plan.js).

import { supabase } from './supabase'
import { buildStatements, incomeStatement, adLedgerOf, moneyMovements, isReturned } from './statements'
import { buildBalanceSheet, dayOf } from './balanceSheet'
import { sheetGroupOf } from './costCategories'
import { netOf, isRevenue } from './money'
import { loadEarly } from './earlyMonths'

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const sum = (rows, f) => rows.reduce((s, x) => s + num(f(x)), 0)

export const addMonths = (m, n) => {
  const [y, mo] = m.split('-').map(Number)
  const d = new Date(y, mo - 1 + n, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
export const monthEnd = m => { const [y, mo] = m.split('-').map(Number); return `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}` }
export const monthName = (m, opts = { month: 'long', year: 'numeric' }) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', opts)
export const dayName = d => new Date(`${dayOf(d)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
export const plain = v => `${num(v) < -0.5 ? '−' : ''}${Math.abs(Math.round(num(v))).toLocaleString('en-US')}`
export const mvr = v => plain(v).replace(/^(−?)/, '$1MVR ')

/** Every record the money pages need. A table that cannot be read stops the page: half the records would show wrong totals. */
export async function loadBooks() {
  const read = async (table, columns = '*') => {
    const { data, error } = await supabase.from(table).select(columns)
    if (error) throw new Error(error.message)
    return data || []
  }
  const [orders, products, expenses, purchaseOrders, supplierPayments, loans, loanPays, cashMoves, usdMoves, reconciliations, settled, campaigns, campaignMonths, early] = await Promise.all([
    read('orders'), read('products', 'id, name, cost_price, sell_price, stock_qty, discontinued'), read('expenses'), read('purchase_orders'),
    read('supplier_payments'), read('loans'), read('loan_payments'), read('cash_movements'), read('usd_movements'),
    read('reconciliations', 'id, account, period_end, closing_balance, cleared, created_at'), read('settled_entries', 'book_id'),
    read('ad_campaigns'), read('ad_campaign_months'), loadEarly(),
  ])
  const books = { early, orders, products, expenses, purchaseOrders, supplierPayments, loans, loanPays, cashMoves, usdMoves, reconciliations, settledIds: settled.map(s => s.book_id), campaigns, campaignMonths }
  return { ...books, ledger: adLedgerOf(books) }
}

// ── budget against what really happened ─────────────────────────────────────

// Budget lines a person types, in order
export const BUDGET_FIELDS = [
  ['sales', 'Sales, after discounts'], ['units', 'Items sold (number)'],
  ['products', 'Cost of the products sold'], ['freight', 'Freight, duty and clearing'], ['damaged', 'Damaged, lost or returned'],
  ['packaging', 'Packaging and delivery'], ['ads', 'Ads'], ['prizes', 'Giveaway prizes'], ['software', 'Hosting and software'],
  ['admin', 'Admin, bank fees and licences'], ['pay', 'Pay'], ['loan', 'Loan cost'], ['cash', 'Cash at the end of the month'],
]
// The same lines as the records can tell them apart. Freight is inside what a
// product cost once a batch is received, so the two are compared together.
export const COMPARE = [
  { key: 'sales', label: 'Sales, after discounts', of: ['sales'], good: 'up' },
  { key: 'goods', label: 'Products, freight and duty', of: ['products', 'freight'] },
  { key: 'damaged', label: 'Damaged, lost or returned', of: ['damaged'] },
  { key: 'packaging', label: 'Packaging and delivery', of: ['packaging'], running: true },
  { key: 'ads', label: 'Ads', of: ['ads'], running: true },
  { key: 'prizes', label: 'Giveaway prizes', of: ['prizes'], running: true },
  { key: 'admin', label: 'Software, admin and other costs', of: ['software', 'admin'], running: true },
  { key: 'pay', label: 'Pay', of: ['pay'], running: true },
  { key: 'loan', label: 'Loan cost', of: ['loan'] },
]
const COSTS = COMPARE.filter(c => c.key !== 'sales')

export const planned = lines => {
  if (!lines) return null
  const out = Object.fromEntries(COMPARE.map(c => [c.key, sum(c.of, k => lines[k])]))
  out.profit = out.sales - sum(COSTS, c => out[c.key])
  out.units = num(lines.units)
  return out
}

const isFreight = e => String(e.category || '').trim().toLowerCase() === 'shipping'

export function actual(books, month) {
  const inc = incomeStatement(books, month, books.ledger)
  const line = Object.fromEntries(inc.opex.map(l => [l.key, l.amount]))
  const freight = sum(books.expenses.filter(e => isFreight(e) && dayOf(e.expense_date).startsWith(month)), e => e.amount)
  const out = {
    sales: inc.sales,
    goods: inc.goods + freight,
    damaged: inc.returns,
    packaging: line.packaging + inc.delivery - freight,
    ads: line.ad,
    prizes: line.giveaways,
    admin: line.rent + line.transport + line.fees + line.admin + line.equipment + line.other - inc.cashDiff,
    pay: line.staff,
    loan: inc.finance,
    profit: inc.netProfit,
    units: sum(books.orders.filter(o => (isRevenue(o) || isReturned(o)) && o.product_id && dayOf(o.order_date).startsWith(month)), o => o.qty),
  }
  out.running = sum(COMPARE.filter(c => c.running), c => out[c.key])
  return out
}

/** Differences worth explaining when a month is closed: a tenth of the plan or more, biggest first. */
export function differences(plan, real) {
  if (!plan) return []
  return COMPARE.map(c => ({ ...c, diff: real[c.key] - plan[c.key] }))
    .filter(c => Math.abs(c.diff) >= Math.max(1, 0.1 * plan[c.key]))
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
}

// ── money in the bank ───────────────────────────────────────────────────────
/** Bank, drawer and dollar account at the end of a day. Works back from today's figure. */
export function cashOn(books, day) {
  const st = buildStatements(books, 'all')
  const now = buildBalanceSheet(books, { profit: st.allTime.netProfit, personal: st.allTime.personal, adHeld: st.ad.held, adUnmatched: st.ad.unmatched })
  const total = now.assets.bank + now.assets.cash + now.assets.dollars
  return { now, total: total - sum(moneyMovements(books).filter(m => m.date > day), m => m.amount) }
}

// ── money pots ──────────────────────────────────────────────────────────────
export const POTS = [
  ['stock', 'Stock', 'Products in each batch'],
  ['shipping', 'Shipping and customs', 'Shipping, customs and clearing'],
  ['running', 'Running costs', 'Ads, packaging, prizes, software, bank fees, licences'],
  ['reserve', 'Reserve', 'High customs bills and slow months'],
  ['profit', 'Profit', 'Growth, tax and what the owners take out'],
]

// A supplier payment covers a batch's products and its freight, so it is shared
// between the two pots the way the batch's bill is.
function freightShares(purchaseOrders) {
  const groups = {}
  const valueOf = r => num(r.total_cost != null ? r.total_cost : num(r.qty) * num(r.unit_cost))
  purchaseOrders.forEach(po => {
    const g = groups[po.batch_id || po.id] || (groups[po.batch_id || po.id] = { all: 0, freight: 0 })
    g.all += valueOf(po)
    if (po.cost_type === 'extra') g.freight += valueOf(po)
  })
  return Object.fromEntries(purchaseOrders.map(po => { const g = groups[po.batch_id || po.id]; return [po.id, g.all > 0 ? g.freight / g.all : 0] }))
}

/** What each pot holds at the end of a day, and how it got there. */
export function potBalances(books, plan, day) {
  if (!plan.pots) return null
  const { from, pots } = plan.pots
  const start = `${from}-01`
  const within = d => { const x = dayOf(d); return x >= start && x <= day }
  const sales = sum(books.orders.filter(o => (isRevenue(o) || isReturned(o)) && within(o.order_date)), netOf)
  const out = Object.fromEntries(POTS.map(([k]) => [k, 0]))
  let refunds = 0
  books.expenses.filter(e => within(e.expense_date)).forEach(e => {
    const group = sheetGroupOf(e.category)
    if (group === 'returns') refunds += num(e.amount)
    else if (isFreight(e)) out.shipping += num(e.amount)
    else if (group === 'personal') out.profit += num(e.amount)
    else out.running += num(e.amount)
  })
  const freight = freightShares(books.purchaseOrders)
  books.supplierPayments.filter(p => within(p.payment_date)).forEach(p => {
    const share = freight[p.purchase_order_id] || 0
    out.shipping += num(p.amount) * share
    out.stock += num(p.amount) * (1 - share)
  })
  out.running += sum(books.loanPays.filter(p => within(p.paid_on)), p => p.amount)
  const split = sales - refunds
  const rows = POTS.map(([key, label, pays]) => {
    const { share, start: began } = pots[key]
    const moved = sum(plan.moves.filter(m => m.pot === key && dayOf(m.moved_on) <= day), m => m.amount)
    return { key, label, pays, share, began, added: split * share / 100, spent: out[key], moved, left: began + split * share / 100 - out[key] + moved }
  })
  return { rows, sales: split, total: sum(rows, r => r.left) }
}

/** What to have in reserve: so many months of the budget's running costs. */
export function reserveGoal(plan) {
  const lines = Object.values(plan.budget).map(b => b.lines).filter(l => num(l.sales) > 0)
  if (!plan.pots?.reserveMonths || !lines.length) return null
  return sum(lines, l => sum(['packaging', 'ads', 'prizes', 'software', 'admin', 'pay'], k => l[k])) / lines.length * plan.pots.reserveMonths
}

/**
 * Can the stock pot pay for each coming batch? Takes what is in it now, adds its
 * share of the sales still planned before the order month, and takes off the
 * batches before it.
 */
export function moneyCheck(books, plan, pots) {
  if (!plan.batches?.length || !pots) return []
  const now = plan.today.slice(0, 7)
  const share = plan.pots.pots.stock.share / 100
  const soldNow = actual(books, now).sales
  let earlier = 0
  return plan.batches.filter(b => b.month >= now).map(b => {
    const paid = b.month === now && books.supplierPayments.some(p => dayOf(p.payment_date).startsWith(now))
    let coming = 0
    let missing = false
    for (let m = plan.pots.from > now ? plan.pots.from : now; m < b.month; m = addMonths(m, 1)) {
      const plan_ = plan.budget[m]?.lines?.sales
      if (plan_ == null) missing = true
      coming += m === now ? Math.max(0, num(plan_) - soldNow) : num(plan_)
    }
    const before = pots.rows[0].left + coming * share - earlier
    if (!paid) earlier += b.products
    return { ...b, paid, missing, before, left: before - b.products, go: before - b.products >= 0 }
  })
}

// ── KPIs ────────────────────────────────────────────────────────────────────
const pct = v => `${Math.round(v * 100)}%`
const one = v => (Math.round(v * 10) / 10).toLocaleString('en-US')
const whole = v => Math.round(v).toLocaleString('en-US')
const days = v => `${whole(v)} days`

// better: which way is good. sofar: a month's total, so a month that is still
// running gets no colour for being behind.
export const KPIS = [
  { key: 'sales-plan', role: 'ceo', label: 'Sales against plan', better: 'up', show: pct, sofar: true, how: 'Real sales / planned sales' },
  { key: 'ad-return', role: 'ceo', label: 'Sales for each MVR of ads', better: 'up', show: one, how: 'All sales / ads cost of the month' },
  { key: 'followers', role: 'ceo', label: 'New Instagram followers', better: 'up', show: whole, sofar: true, how: 'Followers at the end of the month, less the month before' },
  { key: 'members', role: 'ceo', label: 'New Joy Club members', better: 'up', show: whole, sofar: true, how: 'Members who joined in the month' },
  { key: 'tasks-ceo', role: 'ceo', label: 'CEO tasks done', better: 'up', show: pct, how: 'Done / all tasks whose time has passed' },
  { key: 'gross-margin', role: 'cfo', label: 'Gross margin', better: 'up', show: pct, how: 'What is left of sales after products, freight, duty and returns' },
  { key: 'profit-margin', role: 'cfo', label: 'Profit margin', better: 'up', show: pct, how: 'Profit / sales' },
  { key: 'cash-plan', role: 'cfo', label: 'Cash against plan', better: 'up', show: pct, how: 'Bank, drawer and dollars / planned cash at the end of the month' },
  { key: 'running-share', role: 'cfo', label: 'Running costs share of sales', better: 'down', show: pct, how: 'Ads, packaging, prizes, software, admin and pay / sales' },
  { key: 'unpaid', role: 'cfo', label: 'Invoices unpaid over 14 days', better: 'down', show: whole, how: 'Orders not paid 14 days after they were placed' },
  { key: 'tasks-cfo', role: 'cfo', label: 'CFO tasks done', better: 'up', show: pct, how: 'Done / all tasks whose time has passed' },
  { key: 'units-plan', role: 'coo', label: 'Items sold against plan', better: 'up', show: pct, sofar: true, how: 'Items sold / planned items' },
  { key: 'out-of-stock', role: 'coo', label: 'Products out of stock', better: 'down', show: whole, how: 'Products you still sell with none left' },
  { key: 'stock-months', role: 'coo', label: 'Months of stock on the shelf', better: 'down', show: one, how: 'Stock at selling price / average planned sales a month' },
  { key: 'on-time', role: 'coo', label: 'Orders delivered on time', better: 'up', show: pct, how: 'Delivered by the promised day / all deliveries with a day' },
  { key: 'count', role: 'coo', label: 'Stock count accuracy', better: 'up', show: pct, how: 'Items that match / items counted' },
  { key: 'lead-time', role: 'coo', label: 'Supplier lead time', better: 'down', show: days, how: 'Days from order to received, for the latest batch' },
  { key: 'returns', role: 'coo', label: 'Returns and damaged items', better: 'down', show: pct, how: 'Returned or damaged items / items sold' },
  { key: 'tasks-coo', role: 'coo', label: 'COO tasks done', better: 'up', show: pct, how: 'Done / all tasks whose time has passed' },
]

const daysBetween = (a, b) => Math.round((new Date(`${dayOf(b)}T00:00:00`) - new Date(`${dayOf(a)}T00:00:00`)) / 86400000)
const minusDays = (d, n) => { const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() - n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` }

/** Every KPI of one month: { key: number, or null when there is nothing to work it out from }. */
export function kpiValues(books, plan, month) {
  const now = plan.today.slice(0, 7)
  const day = month === now ? plan.today : monthEnd(month)
  const inMonth = d => dayOf(d).startsWith(month)
  const real = actual(books, month)
  const lines = plan.budget[month]?.lines
  const record = (key, m = month) => { const r = plan.records.find(x => x.month === m && x.key === key); return r ? num(r.value) : null }
  const per = (a, b) => (a != null && b > 0 ? a / b : null)

  const live = books.products.filter(p => !p.discontinued)
  const kept = plan.stock.find(s => s.month === month)
  const shelf = month === now
    ? { out: live.filter(p => num(p.stock_qty) <= 0).length, value: sum(live, p => Math.max(0, num(p.stock_qty)) * num(p.sell_price)) }
    : kept ? { out: kept.out_of_stock, value: num(kept.sell_value) } : null
  const year = Object.entries(plan.budget).filter(([m]) => m.slice(0, 4) === month.slice(0, 4)).map(([, b]) => num(b.lines.sales))

  const cutoff = minusDays(day, 14)
  const unpaid = new Set(books.orders.filter(o => !['cancelled', 'review'].includes(o.status) && dayOf(o.order_date) < cutoff && netOf(o) > 0
    && (o.payment_status !== 'paid' || (o.paid_at && dayOf(o.paid_at) > day))).map(o => o.invoice_number || o.id)).size

  const invoices = new Map()
  books.orders.filter(o => o.status === 'delivered' && o.delivered_on && inMonth(o.delivered_on) && o.delivery_date)
    .forEach(o => invoices.set(o.invoice_number || o.id, dayOf(o.delivered_on) <= dayOf(o.delivery_date)))

  const arrived = books.purchaseOrders.filter(p => p.received_at && p.order_date && p.cost_type !== 'extra' && dayOf(p.received_at) <= day)
    .sort((a, b) => dayOf(b.received_at).localeCompare(dayOf(a.received_at)))[0]
  const back = sum(books.orders.filter(o => isReturned(o) && inMonth(o.refunded_on || o.order_date)), o => o.qty) + num(record('damaged'))
  const followers = record('followers'), before = record('followers', addMonths(month, -1))

  return {
    'sales-plan': per(real.sales, num(lines?.sales)),
    'ad-return': per(real.sales, real.ads),
    followers: followers != null && before != null ? followers - before : null,
    // Nothing to say about the months before the club had anybody in it
    members: Object.keys(plan.members).some(m => m <= month) ? num(plan.members[month]) : null,
    'tasks-ceo': plan.tasksDone[month]?.ceo ?? null,
    'gross-margin': per(real.sales - real.goods - real.damaged, real.sales),
    'profit-margin': per(real.profit, real.sales),
    'cash-plan': num(lines?.cash) > 0 ? cashOn(books, day).total / num(lines.cash) : null,
    'running-share': per(real.running, real.sales),
    unpaid,
    'tasks-cfo': plan.tasksDone[month]?.cfo ?? null,
    'units-plan': per(real.units, num(lines?.units)),
    'out-of-stock': shelf && live.length ? shelf.out : null,
    'stock-months': shelf && year.length ? per(shelf.value, sum(year, v => v) / year.length) : null,
    'on-time': invoices.size ? [...invoices.values()].filter(Boolean).length / invoices.size : null,
    count: per(record('matched'), num(record('counted'))),
    'lead-time': arrived ? daysBetween(arrived.order_date, arrived.received_at) : null,
    returns: per(back, real.units),
    'tasks-coo': plan.tasksDone[month]?.coo ?? null,
  }
}

/** green, amber or red; null without a number or a target, or when it is too early to say. */
export function colourOf(kpi, value, target, running) {
  if (value == null || !target) return null
  const v = kpi.better === 'up' ? value : -value
  const goal = kpi.better === 'up' ? target.target : -target.target
  const limit = kpi.better === 'up' ? target.red : -target.red
  if (v >= goal) return 'green'
  if (running && kpi.sofar) return null
  return v >= limit ? 'amber' : 'red'
}
