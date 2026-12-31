// The documents in Financial Reports, each worked out once as a plain
// description of its table. The preview, the PDF, the Excel file and the CSV are
// all made from that same description, so they can't show different figures.
//
// A report: { id, title, period, columns, rows, … }. A column is
// { label, type, total, … }: type is text, date, int, money, pct or link, and
// total is true to add it up. pct is a fraction (0.25 is 25%).
//
// A statement (Income Statement, Balance Sheet, Cash Flow) has lines instead of
// rows: { kind, key, label, note, vals, sum }. Costs are negative, so every
// subtotal is the sum of the lines it names, and Excel can add them up itself.

import { netOf, discountOf, isRevenue, costOfRow } from '../money'
import { isReturned, CASH_LINES } from '../statements'
import { loanState, loanInCash, planOf } from '../loans'
import { webLink } from '../webLink'

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const r2 = v => { const n = Math.round((num(v) + Number.EPSILON) * 100) / 100; return n === 0 ? 0 : n }
const int = v => parseInt(v) || 0
const day = v => String(v || '').slice(0, 10)
const sum = (rows, f) => rows.reduce((s, x) => s + num(f(x)), 0)
const some = v => Math.abs(num(v)) > 0.004
const cap = s => { const t = String(s || '').replace(/_/g, ' '); return t ? t[0].toUpperCase() + t.slice(1) : '' }
const newest = key => (a, b) => String(b[key] || '').localeCompare(String(a[key] || ''))
export const count = (n, one, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
export const money = v => { const n = num(v); return `${n < -0.004 ? '-' : ''}MVR ${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` }

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const longDay = iso => (iso ? `${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}` : '')
export const shortDay = iso => (iso ? `${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1].slice(0, 3)} ${iso.slice(0, 4)}` : '')

/** 'all' → All time, '2026' → 2026, '2026-12' → December 2026 */
export const periodName = p => (!p || p === 'all' ? 'All time' : p.length === 4 ? p : `${MONTHS[+p.slice(5, 7) - 1]} ${p.slice(0, 4)}`)
/** The same, short enough for a column: Dec 2026 */
export const periodShort = p => (!p ? '' : p === 'all' ? 'All time' : p.length === 4 ? p : `${MONTHS[+p.slice(5, 7) - 1].slice(0, 3)} ${p.slice(0, 4)}`)
/** The first and last day of 'YYYY' or 'YYYY-MM' */
export function periodDays(p) {
  if (p.length === 4) return { from: `${p}-01-01`, to: `${p}-12-31` }
  return { from: `${p}-01`, to: `${p}-${String(new Date(+p.slice(0, 4), +p.slice(5, 7), 0).getDate()).padStart(2, '0')}` }
}

// ── The journal, also shown on the Journal tab ───────────────────────────────

/** Every sale, cost and purchase as a double entry, newest first. */
export function journalOf({ orders = [], products = [], expenses = [], purchaseOrders = [], supplierName = () => '' }) {
  const costOf = {}; products.forEach(p => { costOf[p.id] = num(p.cost_price) })
  const out = []
  orders.filter(o => isRevenue(o) || isReturned(o)).forEach(o => {
    // Sold and later returned: the sale stays, as on the Income Statement, and
    // the refund is a cost of its own. The goods went back on the shelf.
    const back = isReturned(o)
    const amt = r2(netOf(o)), cost = back ? 0 : r2(costOfRow(o, costOf))
    out.push({
      date: day(o.order_date), ref: o.invoice_number || `SALE-${String(o.id).slice(0, 6)}`,
      desc: `Sale: ${o.product_name} ×${o.qty} to ${o.customer_name || 'Walk-in'}${back ? ' (returned later)' : ''}`,
      entries: [
        { account: 'Cash / Accounts Receivable', debit: amt, credit: 0 },
        { account: 'Sales Revenue', debit: 0, credit: amt },
        ...(cost > 0 ? [{ account: 'Cost of Goods Sold', debit: cost, credit: 0 }, { account: 'Inventory', debit: 0, credit: cost }] : []),
      ],
    })
  })
  expenses.forEach(e => out.push({
    date: day(e.expense_date), ref: `EXP-${String(e.id).slice(0, 6)}`, desc: e.description || e.category || 'Cost',
    entries: [
      { account: `${e.category || 'Other'} Expense`, debit: r2(e.amount), credit: 0 },
      { account: 'Cash', debit: 0, credit: r2(e.amount) },
    ],
  }))
  purchaseOrders.filter(po => po.status === 'received').forEach(po => {
    const amt = r2(po.total_cost), extra = po.cost_type === 'extra'
    out.push({
      date: day(po.order_date), ref: `PO-${String(po.id).slice(0, 6)}`,
      desc: extra ? `Import cost: ${po.product_name} (${supplierName(po)})` : `Purchase: ${po.product_name} ×${po.qty} from ${supplierName(po)}`,
      entries: [
        { account: extra ? 'Import & Handling Costs' : 'Inventory', debit: amt, credit: 0 },
        { account: 'Cash / Accounts Payable', debit: 0, credit: amt },
      ],
    })
  })
  return out.sort(newest('date'))
}

/** Costs by category and month, for the months given. */
export function monthlyCosts(expenses, months) {
  const by = {}
  expenses.forEach(e => {
    const m = day(e.expense_date).slice(0, 7)
    if (!months.includes(m)) return
    const c = e.category || 'Other'
    by[c] = by[c] || {}
    by[c][m] = (by[c][m] || 0) + num(e.amount)
  })
  return Object.entries(by).map(([category, m]) => ({ category, by: m, total: sum(Object.values(m), v => v) }))
    .sort((a, b) => b.total - a.total)
}

/** The months a report by month covers: the year's own, the six up to a month, or the last twelve. */
export function reportMonths(period, today) {
  const now = today.slice(0, 7)
  const back = (from, n) => Array.from({ length: n }, (_, i) => {
    const d = new Date(+from.slice(0, 4), +from.slice(5, 7) - 1 - (n - 1 - i), 1)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })
  if (period === 'all') return back(now, 12)
  if (period.length === 7) return back(period, 6)
  return back(`${period}-12`, 12).filter(m => m <= now || period > now.slice(0, 4))
}

// ── The three statements ─────────────────────────────────────────────────────

// Amounts in the currency picked, with the other one beside it in Excel and CSV
function currencyOf({ currency = 'MVR', rate = 1 }) {
  const usd = v => (rate > 0 ? num(v) / rate : 0)
  const main = currency === 'USD' ? usd : num
  const other = currency === 'USD' ? 'MVR' : 'USD'
  return { currency, other, main, alt: currency === 'USD' ? num : usd, rateNote: `Dollar figures use your rate of MVR ${rate} for 1 USD.` }
}

/** @param rows the Income Statement's lines, as the screen lists them */
function incomeReport(ctx) {
  const { income: { rows, inc, prev }, period, prior } = ctx
  const c = currencyOf(ctx)
  const sign = x => (x.cost ? -1 : 1)
  // What each subtotal adds up. A line that isn't there is left out.
  const adds = {
    netSales: ['sales', 'returns'], costOfSales: ['goods', 'delivery'], grossProfit: ['netSales', 'costOfSales'],
    totalOpex: inc.opex.map(l => l.key), operatingProfit: ['grossProfit', 'totalOpex'], netProfit: ['operatingProfit', 'finance', 'cashDiff'],
  }
  const present = new Set(rows.map(x => x.key).filter(Boolean))
  const lines = rows.map(x => {
    if (x.cur == null) return { kind: x.kind, label: x.label }
    const a = sign(x) * c.main(x.cur), b = sign(x) * c.main(x.prev || 0)
    const change = a - b
    const pct = some(b) && Math.sign(a) !== -Math.sign(b) ? change / Math.abs(b) : null
    const parts = (adds[x.key] || []).filter(k => present.has(k))
    return {
      kind: x.kind, key: x.key, label: x.label + (x.kind === 'memo' ? ' (not a cost)' : ''), note: x.kind === 'grand' ? '' : x.note,
      sum: parts.length ? parts : undefined,
      vals: prev
        ? [a, b, change, pct != null ? pct : some(a) && !some(b) ? 'new' : some(change) ? 'n/m' : 0, sign(x) * c.alt(x.cur)]
        : [a, x.kind === 'memo' || !(inc.netSales > 0) ? '' : Math.abs(x.cur) / inc.netSales * Math.sign(a || 1), sign(x) * c.alt(x.cur)],
    }
  })
  const pc = v => (v == null || !Number.isFinite(v) ? '' : { v: v / 100, type: 'pct' })
  const margin = (label, a, b) => ({
    kind: 'line', label, plain: true,
    vals: prev ? [pc(a), pc(b), a != null && b != null ? { v: a - b, type: 'pts' } : '', '', ''] : [pc(a), '', ''],
  })
  lines.push({ kind: 'head', label: 'Key figures' },
    margin('Gross margin', inc.margins.gross, prev?.margins.gross),
    margin('Operating margin', inc.margins.operating, prev?.margins.operating),
    margin('Net margin', inc.margins.net, prev?.margins.net),
    margin('Running costs as a share of sales', inc.margins.opex, prev?.margins.opex))
  const cur = c.currency
  return {
    id: 'income', title: 'Income Statement', statement: true, when: 'period',
    subtitle: prev ? `Compared with ${periodName(prior)}` : '',
    columns: prev
      ? [{ label: `${periodShort(period)} (${cur})`, type: 'money' }, { label: `${periodShort(prior)} (${cur})`, type: 'money', soft: true }, { label: `Change (${cur})`, type: 'money', diff: [0, 1] }, { label: 'Change %', type: 'pct' }, { label: `${periodShort(period)} (${c.other})`, type: 'money', filesOnly: true }]
      : [{ label: `Amount (${cur})`, type: 'money' }, { label: '% of net sales', type: 'pct', soft: true }, { label: `Amount (${c.other})`, type: 'money', filesOnly: true }],
    lines,
    kpis: [['Net sales', c.main(inc.netSales)], ['Gross profit', c.main(inc.grossProfit)], ['Running costs', c.main(inc.totalOpex)], ['Net profit', c.main(inc.netProfit)]].map(([label, v]) => ({ label, v, type: 'money', cur })),
    brief: `Net profit ${money(inc.netProfit)}`,
    empty: !some(inc.sales) && !some(inc.totalOpex) && !some(inc.goods),
    notes: [
      'A sale counts once it is paid or delivered. Advertising counts in the month a campaign ran. Figures in brackets are costs or a loss.',
      ...(prev ? ['A change in brackets is worse for profit. "n/m" means a percentage would say nothing, as when a loss turns into a profit.'] : []),
      ...(cur === 'USD' ? [c.rateNote] : []),
    ],
  }
}

function balanceReport(ctx) {
  const { balance, today } = ctx
  const { assets: a, liabilities: l, equity: e, ratios, detail } = balance
  const c = currencyOf(ctx)
  const v = x => [c.main(x), c.alt(x)]
  const lines = []
  const line = (key, label, x, note, always) => { if (always || some(x)) lines.push({ kind: 'line', key, label, note, vals: v(x) }) }
  const head = (label, kind = 'head') => lines.push({ kind, label })
  const total = (kind, key, label, x, parts) => { const have = new Set(lines.map(y => y.key)); lines.push({ kind, key, label, vals: v(x), sum: parts.filter(p => have.has(p)) }) }

  head('Assets')
  head('Current assets', 'head2')
  line('bank', 'Bank', a.bank, detail.anchor ? `From the ${detail.anchor.account} statement of ${shortDay(day(detail.anchor.date))}, and the records since` : 'From the records of money in and out', true)
  line('cash', 'Cash in hand', a.cash, '', true)
  line('dollars', 'Dollar account', a.dollars, 'At what was paid for the dollars')
  line('receivable', 'Owed by customers', a.receivable, 'Delivered and not paid yet', true)
  line('adHeld', 'Money in ad accounts, not spent yet', a.adHeld)
  line('prepaid', 'Paid to suppliers, goods not in yet', a.prepaid)
  line('inventory', 'Stock, at cost', a.inventory, '', true)
  total('total', 'assets', 'Total assets', a.total, ['bank', 'cash', 'dollars', 'receivable', 'adHeld', 'prepaid', 'inventory'])
  head('Liabilities')
  head('Due within a year', 'head2')
  line('payable', 'Owed to suppliers', l.payable, '', true)
  line('loansCurrent', 'Loans due in the next 12 months', l.loansCurrent, 'Without the profit on them that is not due yet')
  line('adUnmatched', 'Ad spend not matched to a top-up', l.adUnmatched)
  if (some(l.loansLong)) head('Due after a year', 'head2')
  line('loansLong', 'Loans due after 12 months', l.loansLong)
  total('total', 'liabilities', 'Total liabilities', l.total, ['payable', 'loansCurrent', 'adUnmatched', 'loansLong'])
  head('Equity')
  line('owner', 'Owner’s money and earlier trading', e.owner, 'Not recorded anywhere, so it is the figure that makes the sheet balance', true)
  line('profit', 'Profit kept', e.profit, 'Net profit to date', true)
  line('personal', 'Taken out for personal use', -e.personal)
  total('total', 'equity', 'Total equity', e.total, ['owner', 'profit', 'personal'])
  total('grand', 'both', 'Total liabilities and equity', l.total + e.total, ['liabilities', 'equity'])
  const ratio = x => (x == null || !Number.isFinite(x) ? '-' : `${x.toFixed(2)} : 1`)
  return {
    id: 'balance', title: 'Balance Sheet', statement: true, when: 'today', dated: `As at ${longDay(today)}`,
    columns: [{ label: `Amount (${c.currency})`, type: 'money' }, { label: `Amount (${c.other})`, type: 'money', filesOnly: true }],
    lines,
    kpis: [{ label: 'Total assets', v: c.main(a.total), type: 'money', cur: c.currency }, { label: 'Total liabilities', v: c.main(l.total), type: 'money', cur: c.currency }, { label: 'Total equity', v: c.main(e.total), type: 'money', cur: c.currency }, { label: 'Current ratio', v: ratio(ratios.current), type: 'text' }],
    brief: `Total equity ${money(e.total)}`,
    notes: ['A balance sheet is one day’s position, so it is always today’s. Equipment is counted as a cost when it is bought, so it is not listed as an asset.', ...(c.currency === 'USD' ? [c.rateNote] : [])],
  }
}

function cashFlowReport(ctx) {
  const { cash: cf, period } = ctx
  const c = currencyOf(ctx)
  const v = x => [c.main(x), c.alt(x)]
  const lines = []
  const section = (name, title, always) => {
    lines.push({ kind: 'head', label: title })
    const keys = Object.keys(CASH_LINES).filter(k => CASH_LINES[k].section === name && (always.includes(k) || some(cf.lines[k])))
    keys.forEach(k => lines.push({ kind: 'line', key: k, label: CASH_LINES[k].label, vals: v(cf.lines[k]) }))
    if (!keys.length) lines.push({ kind: 'empty', label: 'None in this period' })
    return keys
  }
  const op = section('operating', 'Trading (operating)', ['customers', 'suppliers', 'running'])
  lines.push({ kind: 'sub', key: 'operating', label: 'Net cash from trading', vals: v(cf.operating), sum: op })
  const fin = section('financing', 'Financing', [])
  lines.push({ kind: 'sub', key: 'financing', label: 'Net cash from financing', vals: v(cf.financing), sum: fin })
  lines.push({ kind: 'total', key: 'net', label: 'Net change in cash', vals: v(cf.net), sum: ['operating', 'financing'] })
  lines.push({ kind: 'line', key: 'open', label: 'Bank and cash at the start', vals: v(cf.open.total) })
  lines.push({ kind: 'grand', key: 'close', label: 'Bank and cash at the end', vals: v(cf.close.total), sum: ['net', 'open'] })
  lines.push({ kind: 'head', label: 'Made up of' },
    ...[['Bank', cf.close.bank], ['Cash drawer', cf.close.cash], ...(some(cf.close.usd) ? [['Dollar account', cf.close.usd]] : [])].map(([label, x]) => ({ kind: 'line', label, vals: v(x) })))
  const cur = c.currency
  return {
    id: 'cashflow', title: 'Cash Flow Statement', statement: true, when: 'period',
    columns: [{ label: `${period === 'all' ? 'Amount' : periodShort(period)} (${cur})`, type: 'money' }, { label: `Amount (${c.other})`, type: 'money', filesOnly: true }],
    lines,
    kpis: [['From trading', cf.operating], ['From financing', cf.financing], ['Net change', cf.net], ['Cash at the end', cf.close.total]].map(([label, x]) => ({ label, v: c.main(x), type: 'money', cur })),
    brief: `Net change ${money(cf.net)}`,
    empty: !Object.values(cf.lines).some(some),
    notes: ['Money that really moved, on the day it moved, through the bank, the cash drawer and the dollar account. Figures in brackets went out. Equipment is counted with running costs, so there is no investing section.',
      'Bank and cash here come only from the records. The Balance Sheet starts from the last saved bank statement, so the two can differ by money the records do not show.', ...(cur === 'USD' ? [c.rateNote] : [])],
  }
}

// ── The lists ────────────────────────────────────────────────────────────────

const T = (label, o) => ({ label, type: 'text', ...o })
const D = (label, o) => ({ label, type: 'date', ...o })
const N = (label, o) => ({ label, type: 'int', ...o })
const M = (label, o) => ({ label, type: 'money', ...o })
const MARGIN = { label: 'Margin', type: 'pct', ratio: ['Profit (MVR)', 'Revenue (MVR)'] }

const unpaidLike = o => o.status !== 'cancelled' && o.payment_status !== 'paid'
const moneyKpi = (label, v) => ({ label, v: r2(v), type: 'money', cur: 'MVR' })
const intKpi = (label, v) => ({ label, v, type: 'int' })

const LISTS = {
  orders({ orders, inPeriod }) {
    const list = orders.filter(o => inPeriod(o.order_date)).sort(newest('order_date'))
    const live = list.filter(o => o.status !== 'cancelled')
    const cancelled = list.length - live.length
    return {
      title: 'Orders Report', when: 'period',
      columns: [D('Date'), T('Invoice'), T('Customer'), T('Product', { grow: 2 }), N('Qty'), M('Unit price (MVR)'), M('Discount (MVR)'), M('Total (MVR)', { total: true }), T('Channel'), T('Status'), T('Payment')],
      rows: list.map(o => [day(o.order_date), o.invoice_number || '', o.customer_name || 'Walk-in', o.product_name || '', int(o.qty), r2(o.unit_price), r2(discountOf(o)),
        o.status === 'cancelled' ? null : r2(netOf(o)), cap(o.channel), cap(o.status), cap(o.payment_status || 'unpaid')]),
      kpis: [intKpi('Orders', new Set(live.map(o => o.invoice_number || o.id)).size), intKpi('Items sold', sum(live, o => int(o.qty))), moneyKpi('Total', sum(live, o => r2(netOf(o)))), moneyKpi('Not paid yet', sum(live.filter(unpaidLike), o => r2(netOf(o))))],
      brief: `${count(new Set(live.map(o => o.invoice_number || o.id)).size, 'order')}, ${money(sum(live, o => r2(netOf(o))))}`,
      notes: ['Each line is one product in an order. Total is the price times the quantity, less the discount.', ...(cancelled ? [`${count(cancelled, 'cancelled line')} ${cancelled === 1 ? 'is' : 'are'} listed without a total, so ${cancelled === 1 ? 'it is' : 'they are'} not in the sum.`] : [])],
    }
  },

  salesByProduct({ orders, products, inPeriod }) {
    const byId = Object.fromEntries(products.map(p => [p.id, p]))
    const cost = Object.fromEntries(products.map(p => [p.id, num(p.cost_price)]))
    const agg = {}
    orders.filter(o => o.status !== 'cancelled' && inPeriod(o.order_date) && o.product_id).forEach(o => {
      const a = agg[o.product_id] || (agg[o.product_id] = { name: o.product_name, category: byId[o.product_id]?.category || '', units: 0, revenue: 0, cost: 0 })
      a.units += int(o.qty); a.revenue += netOf(o); a.cost += costOfRow(o, cost)
    })
    return sales('Sales by Product', [T('Product', { grow: 2 }), T('Category')], Object.values(agg).map(a => [[a.name, a.category], a]), 'product')
  },

  salesByCategory({ orders, products, inPeriod }) {
    const cat = Object.fromEntries(products.map(p => [p.id, p.category || 'Uncategorised']))
    const cost = Object.fromEntries(products.map(p => [p.id, num(p.cost_price)]))
    const agg = {}
    orders.filter(o => o.status !== 'cancelled' && inPeriod(o.order_date)).forEach(o => {
      const k = cat[o.product_id] || 'Uncategorised'
      const a = agg[k] || (agg[k] = { units: 0, revenue: 0, cost: 0 })
      a.units += int(o.qty); a.revenue += netOf(o); a.cost += costOfRow(o, cost)
    })
    return sales('Sales by Category', [T('Category', { grow: 2 })], Object.entries(agg).map(([k, a]) => [[k], a]), 'category', 'categories')
  },

  salesByCustomer({ orders, inPeriod }) {
    const agg = {}
    orders.filter(o => o.status !== 'cancelled' && inPeriod(o.order_date)).forEach(o => {
      const k = o.customer_id || o.customer_name || 'Walk-in'
      const a = agg[k] || (agg[k] = { name: o.customer_name || 'Walk-in', inv: new Set(), spent: 0, unpaid: 0, last: '' })
      a.inv.add(o.invoice_number || o.id); a.spent += netOf(o)
      if (o.payment_status === 'unpaid') a.unpaid += netOf(o)
      if (day(o.order_date) > a.last) a.last = day(o.order_date)
    })
    const rows = Object.values(agg).map(a => [a.name, a.inv.size, a.last, r2(a.spent), r2(a.unpaid)]).sort((x, y) => y[3] - x[3])
    return {
      title: 'Sales by Customer', when: 'period',
      columns: [T('Customer', { grow: 2 }), N('Orders', { total: true }), D('Last order'), M('Total spent (MVR)', { total: true }), M('Unpaid (MVR)', { total: true })],
      rows,
      kpis: [intKpi('Customers', rows.length), intKpi('Orders', sum(rows, r => r[1])), moneyKpi('Total spent', sum(rows, r => r[3])), moneyKpi('Unpaid', sum(rows, r => r[4]))],
      brief: `${count(rows.length, 'customer')}, ${money(sum(rows, r => r[3]))}`,
      notes: ['Counts every order that is not cancelled, after discounts, paid or not.'],
    }
  },

  unpaid({ orders, customers, today }) {
    const phone = Object.fromEntries(customers.map(c => [c.id, c.phone || '']))
    const inv = {}
    orders.filter(unpaidLike).forEach(o => {
      const k = o.invoice_number || o.id
      const a = inv[k] || (inv[k] = { inv: o.invoice_number || '', name: o.customer_name || 'Walk-in', phone: phone[o.customer_id] || '', date: day(o.order_date), status: o.payment_status || 'unpaid', delivered: true, total: 0 })
      a.total += netOf(o); if (o.status !== 'delivered') a.delivered = false
    })
    const days = d => Math.max(0, Math.round((Date.parse(today) - Date.parse(d)) / 864e5)) || 0
    const rows = Object.values(inv).map(a => [a.inv, a.name, a.phone, a.date, days(a.date), a.delivered ? 'Yes' : 'Not yet', cap(a.status), r2(a.total)]).sort((x, y) => y[4] - x[4])
    const owed = f => sum(rows.filter(f), r => r[7])
    return {
      title: 'Unpaid Invoices', when: 'today',
      columns: [T('Invoice'), T('Customer', { grow: 2 }), T('Phone'), D('Order date'), N('Days waiting'), T('Delivered'), T('Payment'), M('Amount due (MVR)', { total: true })],
      rows,
      kpis: [moneyKpi('Total due', owed(() => true)), moneyKpi('Up to 30 days', owed(r => r[4] <= 30)), moneyKpi('31 to 60 days', owed(r => r[4] > 30 && r[4] <= 60)), moneyKpi('Over 60 days', owed(r => r[4] > 60))],
      brief: rows.length ? `${count(rows.length, 'invoice')}, ${money(owed(() => true))} due` : 'Nothing is unpaid',
      notes: ['The oldest are first. Includes orders that are not delivered yet, so the total can be more than "Owed by customers" on the Balance Sheet.'],
    }
  },

  customers({ customers }) {
    const rows = [...customers].sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''))).map(c => [c.name || '', c.email || '', c.phone || '', c.address || ''])
    return {
      title: 'Customer List', when: 'today',
      columns: [T('Name', { grow: 1 }), T('Username / Instagram'), T('Phone'), T('Address', { grow: 2 })],
      rows, kpis: [intKpi('Customers', rows.length), intKpi('With a phone number', rows.filter(r => r[2]).length), intKpi('With an address', rows.filter(r => r[3]).length)],
      brief: count(rows.length, 'customer'),
      notes: ['Private customer details. Share this list only with people who need it.'],
    }
  },

  costs({ expenses, inPeriod, rate }) {
    const list = expenses.filter(e => inPeriod(e.expense_date)).sort(newest('expense_date'))
    const by = {}; list.forEach(e => { by[e.category || 'Other'] = (by[e.category || 'Other'] || 0) + num(e.amount) })
    const top = Object.entries(by).sort((a, b) => b[1] - a[1])[0]
    const total = sum(list, e => r2(e.amount))
    return {
      title: 'Cost Detail Report', when: 'period',
      columns: [D('Date'), T('Category'), T('Description', { grow: 2 }), T('Paid from'), M('Amount (MVR)', { total: true }), M('Amount (USD)', { total: true })],
      rows: list.map(e => [day(e.expense_date), e.category || 'Other', e.description || '', cap(e.paid_from || 'bank'), r2(e.amount), r2(rate > 0 ? num(e.amount) / rate : 0)]),
      kpis: [moneyKpi('Total costs', total), intKpi('Costs', list.length), { label: 'Biggest category', v: top ? top[0] : '-', type: 'text' }, moneyKpi('Spent on it', top ? top[1] : 0)],
      brief: `${count(list.length, 'cost')}, ${money(total)}`,
      notes: [`Dollar amounts use your rate of MVR ${rate} for 1 USD.`],
    }
  },

  monthlyCosts({ expenses, period, today }) {
    const months = reportMonths(period, today)
    const list = monthlyCosts(expenses, months)
    const total = sum(list, r => r.total)
    const last = months[months.length - 1]
    return {
      title: 'Monthly Cost Report', when: 'months', period: `${periodName(months[0])} to ${periodName(last)}`,
      columns: [T('Category', { grow: 1 }), ...months.map(m => M(periodShort(m), { total: true })), M('Total (MVR)', { total: true, strong: true })],
      rows: list.map(r => { const v = months.map(m => r2(r.by[m])); return [r.category, ...v, r2(sum(v, x => x))] }),
      kpis: [moneyKpi('Total costs', total), moneyKpi('Average a month', months.length ? total / months.length : 0), moneyKpi(periodName(last), sum(list, r => r.by[last])), { label: 'Biggest category', v: list[0]?.category || '-', type: 'text' }],
      brief: `${count(months.length, 'month')}, ${money(total)}`,
      notes: ['All amounts in MVR.'],
    }
  },

  journal({ journal, inPeriod }) {
    const list = journal.filter(j => inPeriod(j.date))
    const rows = [], groups = []
    list.forEach((j, i) => j.entries.forEach(e => { rows.push([j.date, j.ref, j.desc, e.account, e.debit > 0 ? e.debit : null, e.credit > 0 ? e.credit : null]); groups.push(i) }))
    const debit = sum(rows, r => r[4]), credit = sum(rows, r => r[5])
    return {
      title: 'General Journal', when: 'period', groups, repeats: [0, 1, 2],
      columns: [D('Date'), T('Reference'), T('Description', { grow: 2 }), T('Account', { grow: 1 }), M('Debit (MVR)', { total: true }), M('Credit (MVR)', { total: true })],
      rows,
      kpis: [intKpi('Entries', list.length), moneyKpi('Total debit', debit), moneyKpi('Total credit', credit), { label: 'Balanced', v: Math.abs(debit - credit) < 0.01 ? 'Yes' : `No, by ${money(debit - credit)}`, type: 'text' }],
      brief: count(list.length, 'entry', 'entries'),
      notes: ['Made from the sales, costs and received stock in the records. Loans, supplier payments and cash carried to the bank are not part of this journal; the Cash Flow Statement and the loan documents show them.'],
    }
  },

  stock({ products }) {
    const rows = products.filter(p => !p.discontinued).map(p => {
      const q = int(p.stock_qty)
      return [p.name || '', p.category || '', p.sku || '', q, r2(p.cost_price), r2(p.sell_price), r2(q * num(p.cost_price)), r2(q * num(p.sell_price))]
    }).sort((a, b) => b[6] - a[6])
    const cost = sum(rows, r => r[6]), retail = sum(rows, r => r[7])
    return {
      title: 'Inventory Valuation', when: 'today',
      columns: [T('Product', { grow: 2 }), T('Category'), T('SKU'), N('In stock', { total: true }), M('Cost price (MVR)'), M('Sell price (MVR)'), M('Value at cost (MVR)', { total: true }), M('Value at sell price (MVR)', { total: true })],
      rows,
      kpis: [intKpi('Products', rows.length), intKpi('Units in stock', sum(rows, r => r[3])), moneyKpi('Value at cost', cost), moneyKpi('Value at sell price', retail)],
      brief: `${count(rows.length, 'product')}, ${money(cost)} at cost`,
      notes: ['Stock on the shelf today at today’s cost price. Products no longer sold are left out.'],
    }
  },

  lowStock({ products }) {
    const rows = products.filter(p => !p.discontinued).map(p => ({ p, q: int(p.stock_qty), th: p.low_stock_threshold ?? 10 })).filter(r => r.q <= r.th).sort((a, b) => a.q - b.q)
      .map(r => [r.p.name || '', r.p.category || '', r.p.sku || '', r.q <= 0 ? 'Out of stock' : 'Low', r.q, num(r.th), r2(r.p.cost_price)])
    const out = rows.filter(r => r[3] === 'Out of stock').length
    return {
      title: 'Low Stock and Reorder', when: 'today',
      columns: [T('Product', { grow: 2 }), T('Category'), T('SKU'), T('Status'), N('In stock'), N('Alert at'), M('Cost price (MVR)')],
      rows, kpis: [intKpi('To look at', rows.length), intKpi('Out of stock', out), intKpi('Running low', rows.length - out)],
      brief: rows.length ? `${count(out, 'product')} out, ${rows.length - out} low` : 'Nothing is low',
      notes: ['Products at or below their own low stock alert. The alert is set on each product in Inventory.'],
    }
  },

  purchases({ purchaseOrders, supplierName, inPeriod }) {
    const list = purchaseOrders.filter(po => inPeriod(po.order_date)).sort(newest('order_date'))
    const cost = po => r2(po.total_cost || num(po.unit_cost) * int(po.qty))
    return {
      title: 'Supplier Purchases', when: 'period',
      columns: [D('Date'), T('Supplier'), T('Product', { grow: 2 }), N('Qty'), M('Unit cost (MVR)'), M('Total cost (MVR)', { total: true }), T('Status')],
      rows: list.map(po => [day(po.order_date), supplierName(po), po.product_name || '', int(po.qty), r2(po.unit_cost), cost(po), cap(po.status)]),
      kpis: [intKpi('Lines', list.length), moneyKpi('Total cost', sum(list, cost)), moneyKpi('Received', sum(list.filter(p => p.status === 'received'), cost)), moneyKpi('Still to come', sum(list.filter(p => p.status !== 'received' && p.status !== 'cancelled'), cost))],
      brief: `${count(list.length, 'line')}, ${money(sum(list, cost))}`,
      notes: ['Every line of the batch orders, freight and fees included.'],
    }
  },

  prices({ products }) {
    const rows = products.filter(p => !p.discontinued && int(p.stock_qty) > 0)
      .sort((a, b) => String(a.category || '~').localeCompare(String(b.category || '~')) || String(a.name || '').localeCompare(String(b.name || '')))
      .map(p => [p.name || '', p.category || '', p.sku || '', int(p.stock_qty), r2(p.sell_price)])
    return {
      title: 'Price List', when: 'today',
      columns: [T('Product', { grow: 2 }), T('Category'), T('SKU'), N('In stock'), M('Price (MVR)')],
      rows, kpis: [intKpi('Products in stock', rows.length), intKpi('Categories', new Set(rows.map(r => r[1])).size)],
      brief: `${count(rows.length, 'product')} in stock`, notes: ['Prices in Maldivian Rufiyaa. Prices and stock can change.'],
    }
  },

  loans({ loans, loanPays }) {
    const list = loans.map(l => [l, loanState(l, loanPays.filter(p => p.loan_id === l.id))])
    const plan = { monthly: 'Every month', once: 'All at once', open: 'When possible' }
    const detail = l => (Array.isArray(l.lenders) ? l.lenders.map(x => [x.name, x.type, num(x.amount) ? money(x.amount) : '', x.phone].filter(Boolean).join(' ')).join('; ') : '')
    return {
      title: 'Loan Statement', when: 'today',
      columns: [T('Loan no.'), T('Lender', { grow: 1 }), T('Lender detail', { filesOnly: true }), T('Used for'), D('Received'), T('Into', { filesOnly: true }), T('Paid back', { filesOnly: true }), N('Months'), N('Grace (months)', { filesOnly: true }),
        { label: 'Rate a year', type: 'pct' }, T('Rate type', { filesOnly: true }), M('Borrowed (MVR)', { total: true }), M('Cost of loan (MVR)', { total: true }), M('To pay back (MVR)', { total: true }), M('Monthly (MVR)', { filesOnly: true }), M('Paid (MVR)', { total: true }), M('Left (MVR)', { total: true }), T('Status')],
      rows: list.map(([l, s]) => [l.reference || '', l.lender || '', detail(l), l.purpose || '', day(l.received_date || l.taken_on), loanInCash(l) ? 'Cash' : 'Bank', plan[planOf(l)] || '', planOf(l) === 'monthly' ? s.rows.length : null, int(l.grace_months),
        num(l.profit_rate) ? num(l.profit_rate) / 100 : null, cap(l.rate_type === 'none' ? '' : l.rate_type), r2(l.amount), r2(s.cost), r2(s.total), planOf(l) === 'monthly' ? r2(l.monthly_payment) : null, r2(s.paid), r2(s.left), s.settled ? 'Settled' : s.closed ? 'Paid back' : s.overdueAmount > 0 ? 'Overdue' : 'Active']),
      kpis: [moneyKpi('Borrowed', sum(list, ([l]) => l.amount)), moneyKpi('Paid back', sum(list, ([, s]) => s.paid)), moneyKpi('Still to pay', sum(list, ([, s]) => s.left)), moneyKpi('Overdue', sum(list, ([, s]) => s.overdueAmount))],
      brief: list.length ? `${count(list.length, 'loan')}, ${money(sum(list, ([, s]) => s.left))} left` : 'No loans',
      notes: ['The Excel and CSV files have more columns: each lender, how it is paid back, and the monthly amount.'],
    }
  },

  loanPayments({ loans, loanPays, inPeriod }) {
    const byId = Object.fromEntries(loans.map(l => [l.id, l]))
    const list = loanPays.filter(p => inPeriod(p.paid_on)).sort(newest('paid_on'))
    const slips = p => (Array.isArray(p.slips) ? p.slips.map(s => webLink(s?.url)).filter(Boolean) : [])
    const most = Math.max(0, ...list.map(p => slips(p).length))
    return {
      title: 'Loan Payments', when: 'period',
      columns: [D('Paid on'), T('Loan no.'), T('Lender', { grow: 1 }), D('For month'), T('Reference'), T('Paid by'), T('From account', { filesOnly: true }), M('Off the loan (MVR)', { total: true }), M('Loan cost (MVR)', { total: true }), M('Amount (MVR)', { total: true }), T('Note', { filesOnly: true }),
        ...Array.from({ length: most }, (_, i) => ({ label: most > 1 ? `Slip ${i + 1}` : 'Slip', type: 'link', filesOnly: true }))],
      rows: list.map(p => { const l = byId[p.loan_id], s = slips(p); return [day(p.paid_on), l?.reference || '', l?.lender || '', day(p.due_date), p.reference || '', p.method || '', p.account || '', r2(p.principal), r2(p.profit), r2(p.amount), p.notes || '', ...Array.from({ length: most }, (_, i) => s[i] || '')] }),
      kpis: [intKpi('Payments', list.length), moneyKpi('Paid', sum(list, p => p.amount)), moneyKpi('Off the loans', sum(list, p => p.principal)), moneyKpi('Loan cost', sum(list, p => p.profit))],
      brief: list.length ? `${count(list.length, 'payment')}, ${money(sum(list, p => p.amount))}` : 'No payments',
      notes: ['The Excel and CSV files also have the account, the note and a link to each slip.'],
    }
  },
}

// Sales by product and by category are the same table with other headings
function sales(title, first, list, one, many) {
  const rows = list.map(([names, a]) => { const rev = r2(a.revenue), cost = r2(a.cost); return [...names, a.units, rev, cost, r2(rev - cost), rev > 0 ? (rev - cost) / rev : null] })
  const at = first.length
  rows.sort((x, y) => y[at + 1] - x[at + 1])
  const rev = sum(rows, r => r[at + 1]), profit = sum(rows, r => r[at + 3])
  return {
    title, when: 'period',
    columns: [...first, N('Units sold', { total: true }), M('Revenue (MVR)', { total: true }), M('Cost (MVR)', { total: true }), M('Profit (MVR)', { total: true }), MARGIN],
    rows,
    kpis: [intKpi('Units sold', sum(rows, r => r[at])), moneyKpi('Revenue', rev), moneyKpi('Profit', profit), { label: 'Margin', v: rev > 0 ? profit / rev : 0, type: 'pct' }],
    brief: `${count(rows.length, one, many)}, ${money(rev)}`,
    notes: ['Counts every order that is not cancelled, after discounts, paid or not. The Income Statement counts a sale only once it is paid or delivered, so its sales can be lower. Profit here is before running costs.'],
  }
}

/**
 * Make one document.
 * @param id  income, balance, cashflow, or a list above
 * @param ctx the records and the period: { orders, products, expenses, purchaseOrders,
 *            customers, loans, loanPays, journal, supplierName, period, today, first,
 *            currency, rate, income, cash, balance, prior }
 */
export function buildReport(id, ctx) {
  const inPeriod = d => ctx.period === 'all' || day(d).startsWith(ctx.period)
  const make = { income: incomeReport, balance: balanceReport, cashflow: cashFlowReport }[id]
  const r = make ? make(ctx) : { id, ...LISTS[id]({ ...ctx, inPeriod }) }
  if (r.empty == null) r.empty = !r.statement && !r.rows.length
  // The totals row, added up from what the table shows
  if (r.columns.some(c => c.total) && r.rows) {
    r.totals = r.columns.map((c, i) => (c.total ? r2(sum(r.rows, row => row[i])) : null))
    r.columns.forEach((c, i) => {
      if (!c.ratio) return
      const [a, b] = c.ratio.map(l => r.totals[r.columns.findIndex(x => x.label === l)])
      r.totals[i] = b > 0 ? a / b : null
    })
  }
  r.dated = r.dated || (r.when === 'today' ? `As of ${longDay(ctx.today)}`
    : r.period || (ctx.period !== 'all' ? periodName(ctx.period) : ctx.first ? `${longDay(ctx.first)} to ${longDay(ctx.today)}` : 'All time'))
  r.stamp = r.when === 'today' ? ctx.today : ctx.period === 'all' ? `to-${ctx.today}` : ctx.period
  return r
}

/** Bricks-and-Joy_General-Journal_2026-12 */
export const fileName = (business, title, stamp) => [business, title, stamp].map(s => String(s || '').normalize('NFKD').replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^\w-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')).filter(Boolean).join('_')
