// The Income Statement, Cash Flow and Balance Sheet, worked out from one set of
// rules so the three agree with each other and with the Business Sheet.
//
// Income Statement — what the shop earned in a month (or all time):
//   Sales            orders counted as sales (paid, or delivered), plus orders
//                    later returned, so the return shows as its own line
//   Returns          refunds given (the Returns / Refunds costs)
//   Cost of sales    what the goods sold cost, plus delivery and shipping
//   Running costs    by kind, with advertising counted in the month a campaign
//                    ran, at the rate of the top-up that paid for it
//   Loan profit      the profit part of loan repayments
//   Personal use     not a cost of the shop: money taken out, shown under equity
//
// Cash Flow — real money in and out of the bank and the cash drawer, sorted into
// day-to-day trading and financing (loans, money taken out).
//
// Balance Sheet — see lib/balanceSheet.js; its profit and ad money come from here.

import { netOf, isRevenue, isReturned, costOfRow } from './money'
import { buildLedger, isTopup, topupInfo } from './adLedger'
import { SHEET_GROUPS, sheetGroupOf, MARKETING_CATS } from './costCategories'
import { dollarUses } from './dollars'
import { bankEntries, financeCostOf, dayOf, isCashMethod, isPaid } from './balanceSheet'
import { loanGain, loanInCash, payInCash } from './loans'

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const sum = (rows, f) => rows.reduce((s, x) => s + num(f(x)), 0)
const groupLabel = Object.fromEntries(SHEET_GROUPS.map(g => [g.key, g.label]))

export { isReturned }

/** Does a date (or a 'YYYY-MM' month) fall in the period ('all', 'YYYY' or 'YYYY-MM')? */
export const inPeriodOf = (period, date) => period === 'all' || String(date || '').startsWith(period)

/** The month before 'YYYY-MM'. */
export function priorMonth(m) {
  const [y, mo] = m.split('-').map(Number)
  const d = new Date(y, mo - 2, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** The month before a month, or the year before a year. null for all time. */
export const priorPeriod = p => (p === 'all' ? null : p.length === 4 ? String(Number(p) - 1) : priorMonth(p))

// Running costs, in the order the statement lists them
export const OPEX_LINES = [
  ['ad', 'Advertising'],
  ['giveaways', groupLabel.giveaways],
  ['packaging', groupLabel.packaging],
  ['rent', groupLabel.rent],
  ['staff', groupLabel.staff],
  ['transport', groupLabel.transport],
  ['fees', groupLabel.fees],
  ['admin', groupLabel.admin],
  ['equipment', groupLabel.equipment],
  ['other', 'Other costs'],
]

/** Where one cost lands on the Income Statement. null: counted another way. */
export function incomeLineOf(e) {
  const g = sheetGroupOf(e.category)
  if (g === 'topup') return topupInfo(e).usd == null ? 'ad' : null   // dollar top-ups count as campaigns spend them
  if (g === 'cos') return 'delivery'
  if (g === 'returns') return 'returns'
  if (g === 'personal') return 'personal'
  return OPEX_LINES.some(([k]) => k === g) ? g : 'other'
}

/** The ad ledger, built once and shared. */
export const adLedgerOf = data =>
  buildLedger({ expenses: data.expenses || [], campaigns: data.campaigns || [], months: data.campaignMonths || [] })

/**
 * What the owner's sheet has for the months before the back office (data.early)
 * that the records don't, line by line, so nothing counts twice. Once a month's
 * sales are all recorded, only a cost with nothing recorded at all is filled in.
 */
export function earlyGaps(data, ledger = adLedgerOf(data)) {
  const books = { ...data, early: [] }
  const more = (a, b, done) => (done && num(b) > 0 ? 0 : Math.max(0, Math.round((num(a) - num(b)) * 100) / 100))
  return (data.early || []).map(e => {
    const s = incomeStatement(books, e.month, ledger)
    const ad = s.opex.find(l => l.key === 'ad').amount
    const done = num(e.revenue) > 0 && s.sales >= num(e.revenue) - 1
    return {
      month: e.month, orders: more(e.orders, s.invoices, done), revenue: more(e.revenue, s.sales, done),
      cos: more(e.cos, s.costOfSales, done), ad: more(e.ad, ad, done), other: more(e.other, s.totalOpex - ad, done),
    }
  }).filter(g => (g.revenue || g.cos || g.ad || g.other))
}

/**
 * The Income Statement for one period.
 * @param data   { orders, products, expenses, loans, loanPays, cashMoves, campaigns, campaignMonths, early }
 * @param period 'all', 'YYYY' or 'YYYY-MM'
 * @param ledger the ad ledger (adLedgerOf(data)), passed in so it's built once
 */
export function incomeStatement(data, period = 'all', ledger = adLedgerOf(data)) {
  const { orders = [], products = [], expenses = [], loans = [], loanPays = [], cashMoves = [], campaigns = [] } = data
  const inP = d => inPeriodOf(period, d)
  const costById = {}; products.forEach(p => { costById[p.id] = num(p.cost_price) })

  // ── Sales ──
  const soldRows = orders.filter(o => isRevenue(o) && inP(o.order_date))
  const returnedRows = orders.filter(o => isReturned(o) && inP(o.order_date))
  const wanted = (data.early || []).filter(e => inP(e.month))
  const early = wanted.length ? earlyGaps({ ...data, early: wanted }, ledger) : []
  const sales = sum(soldRows, netOf) + sum(returnedRows, netOf) + sum(early, g => g.revenue)
  const invoices = new Set([...soldRows, ...returnedRows].map(o => o.invoice_number || o.id)).size + sum(early, g => g.orders)

  // ── Costs, by the line they land on ──
  const lines = { delivery: 0, returns: 0, personal: 0 }
  OPEX_LINES.forEach(([k]) => { lines[k] = 0 })
  const cats = {}          // line → { category: amount }, to say what a line holds
  expenses.filter(e => inP(e.expense_date)).forEach(e => {
    const line = incomeLineOf(e)
    if (!line) return
    lines[line] += num(e.amount)
    const c = cats[line] || (cats[line] = {})
    c[e.category || 'Other'] = (c[e.category || 'Other'] || 0) + num(e.amount)
  })

  // Advertising: campaigns in the month they ran, plus the top-ups and
  // marketing costs above that have no campaign behind them
  const pieces = ledger.pieces.filter(p => inP(p.month))
  const campaignMvr = sum(pieces, p => p.mvr)
  const campaignUsd = sum(pieces, p => p.usd)
  const unmatchedMvr = sum(pieces.filter(p => !p.topup_id), p => p.mvr)
  lines.ad += campaignMvr
  // The sheet's own advertising and other costs, for the months it stands in for
  ;['ad', 'other'].forEach(k => {
    const name = 'from your own sheet', v = sum(early, g => g[k])
    if (!v) return
    lines[k] += v
    const c = cats[k] || (cats[k] = {}); c[name] = (c[name] || 0) + v
  })
  const campName = Object.fromEntries(campaigns.map(c => [c.id, c.name]))
  const byCampaign = {}
  pieces.forEach(p => {
    const k = byCampaign[p.campaign_id] || (byCampaign[p.campaign_id] = { name: campName[p.campaign_id] || 'Campaign', usd: 0, mvr: 0 })
    k.usd += p.usd; k.mvr += p.mvr
  })

  // What the goods sold cost us. Returned goods went back on the shelf.
  const goods = sum(soldRows, o => costOfRow(o, costById)) + sum(early, g => g.cos)
  const costOfSales = goods + lines.delivery
  const netSales = sales - lines.returns
  const grossProfit = netSales - costOfSales
  const opex = OPEX_LINES.map(([key, label]) => ({ key, label, amount: lines[key], cats: cats[key] || {} }))
  const totalOpex = sum(opex, l => l.amount)
  const operatingProfit = grossProfit - totalOpex

  const finance = sum(loanPays.filter(p => inP(p.paid_on)), p => financeCostOf(p, loans))
    - sum(loans.map(l => loanGain(l, loanPays)).filter(g => inP(g.date)), g => g.amount)
  // Cash counts that found more (or less) in the drawer than the records said
  const cashDiff = sum(cashMoves.filter(m => m.kind === 'adjustment' && inP(m.occurred_on)), m => m.amount)
  const netProfit = operatingProfit - finance + cashDiff
  const pct = v => (netSales > 0 ? (v / netSales) * 100 : null)

  return {
    period, early, sales, returns: lines.returns, netSales, invoices,
    returnedCount: returnedRows.length,
    goods, delivery: lines.delivery, costOfSales, grossProfit,
    opex, totalOpex, operatingProfit, finance, cashDiff, netProfit,
    personal: lines.personal,
    margins: { gross: pct(grossProfit), operating: pct(operatingProfit), net: pct(netProfit), opex: pct(totalOpex) },
    ad: { campaignMvr, campaignUsd, unmatchedMvr, byCampaign: Object.values(byCampaign).sort((a, b) => b.mvr - a.mvr), marketing: cats.ad || {} },
    avgOrder: invoices > 0 ? sales / invoices : 0,
  }
}

// Lines that are good when they go up; every other line is a cost
const GOOD_UP = new Set(['sales', 'netSales', 'grossProfit', 'operatingProfit', 'netProfit', 'cashDiff'])

/**
 * This period against the one before: each line's change, the margins, and the
 * changes big enough to look into (at least MVR 1,000 and 15%, or new).
 */
export function compareIncome(cur, prev) {
  const rows = [
    ['sales', 'Sales', cur.sales, prev.sales],
    ['returns', 'Returns & refunds', cur.returns, prev.returns],
    ['netSales', 'Net sales', cur.netSales, prev.netSales],
    ['goods', 'Cost of goods sold', cur.goods, prev.goods],
    ['delivery', 'Delivery & shipping', cur.delivery, prev.delivery],
    ['grossProfit', 'Gross profit', cur.grossProfit, prev.grossProfit],
    ...cur.opex.map((l, i) => [l.key, l.label, l.amount, prev.opex[i].amount]),
    ['operatingProfit', 'Operating profit', cur.operatingProfit, prev.operatingProfit],
    ['finance', 'Loan profit', cur.finance, prev.finance],
    ['netProfit', 'Net profit', cur.netProfit, prev.netProfit],
  ].map(([key, label, a, b]) => {
    const change = a - b
    // No percentage from nothing, or across a swing from profit to loss
    const pctChange = Math.abs(b) > 0.005 && Math.sign(a) !== -Math.sign(b) ? (change / Math.abs(b)) * 100 : null
    const good = GOOD_UP.has(key) ? change >= 0 : change <= 0
    return { key, label, cur: a, prev: b, change, pct: pctChange, good }
  })
  const byKey = Object.fromEntries(rows.map(r => [r.key, r]))

  // Sales split into more (or fewer) orders and a bigger (or smaller) average order
  const salesWhy = prev.invoices > 0 && cur.invoices > 0 ? {
    volume: (cur.invoices - prev.invoices) * prev.avgOrder,
    price: (cur.avgOrder - prev.avgOrder) * cur.invoices,
  } : null

  const material = rows
    .filter(r => !['netSales', 'grossProfit', 'operatingProfit', 'netProfit'].includes(r.key))
    .filter(r => Math.abs(r.change) >= 1000 && (r.pct == null || Math.abs(r.pct) >= 15))
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
    .slice(0, 6)

  const pp = (a, b) => (a == null || b == null ? null : a - b)
  const metrics = [
    { label: 'Sales growth', cur: byKey.netSales.pct, prev: null, change: null, unit: '%' },
    { label: 'Gross margin', cur: cur.margins.gross, prev: prev.margins.gross, change: pp(cur.margins.gross, prev.margins.gross) },
    { label: 'Operating margin', cur: cur.margins.operating, prev: prev.margins.operating, change: pp(cur.margins.operating, prev.margins.operating) },
    { label: 'Net margin', cur: cur.margins.net, prev: prev.margins.net, change: pp(cur.margins.net, prev.margins.net) },
    { label: 'Running costs as % of sales', cur: cur.margins.opex, prev: prev.margins.opex, change: pp(cur.margins.opex, prev.margins.opex), lowerIsBetter: true },
  ]
  return { rows, byKey, material, metrics, salesWhy }
}

/**
 * Ad money that has left the bank but isn't a cost yet (held), and campaign
 * spend that no recorded top-up paid for (unmatched).
 */
export function adPosition(ledger) {
  const known = ledger.topups.filter(t => t.usd != null)
  const paid = sum(known, t => t.mvrPaid)
  const held = sum(known, t => t.mvrLeft)
  const spent = sum(ledger.pieces, p => p.mvr)
  // What campaigns cost beyond what came out of the top-ups
  const unmatched = spent - (paid - held)
  return {
    held: held + Math.max(0, -unmatched),
    unmatched: Math.max(0, unmatched),
    heldUsd: sum(known, t => t.usdLeft),
  }
}

// ── Cash Flow ───────────────────────────────────────────────────────────────

export const CASH_LINES = {
  customers: { section: 'operating', label: 'Received from customers' },
  refunds: { section: 'operating', label: 'Refunds to customers' },
  suppliers: { section: 'operating', label: 'Paid to suppliers for stock' },
  delivery: { section: 'operating', label: 'Delivery & shipping' },
  ads: { section: 'operating', label: 'Paid into ad accounts & marketing' },
  running: { section: 'operating', label: 'Running costs' },
  interest: { section: 'operating', label: 'Loan profit paid' },
  cashdiff: { section: 'operating', label: 'Cash count differences' },
  loansIn: { section: 'financing', label: 'Loans received' },
  principal: { section: 'financing', label: 'Loans repaid' },
  personal: { section: 'financing', label: 'Taken out for personal use' },
}

/** Which Cash Flow line a cost's payment belongs on. */
function cashLineOf(e) {
  if (isTopup(e) || MARKETING_CATS.includes(e.category)) return 'ads'
  const line = incomeLineOf(e)
  if (line === 'returns') return 'refunds'
  if (line === 'delivery') return 'delivery'
  if (line === 'personal') return 'personal'
  return 'running'
}

/**
 * Every movement of real money through the bank and the drawer, each on its
 * Cash Flow line. The bank side is the Reconciliation's own list (less entries
 * settled as never reaching the bank); the drawer is the Cash page's.
 * Cash carried to the bank shows on both sides and cancels out.
 */
export function moneyMovements(data) {
  const { orders = [], expenses = [], loans = [], cashMoves = [], settledIds = [] } = data
  const settled = new Set(settledIds)
  const out = []
  const byId = (rows, prefix) => Object.fromEntries(rows.map(r => [prefix + r.id, r]))
  const expById = byId(expenses, 'expense:')
  const payById = byId(data.loanPays || [], 'lpay:')

  bankEntries(data).filter(e => !settled.has(e.id)).forEach(e => {
    const base = { date: e.date, where: 'bank', id: e.id }
    if (e.kind === 'sale') out.push({ ...base, line: 'customers', amount: e.amount })
    else if (e.kind === 'loan') out.push({ ...base, line: 'loansIn', amount: e.amount })
    else if (e.kind === 'banked') out.push({ ...base, line: 'transfer', amount: e.amount })
    else if (e.kind === 'dollars') out.push({ ...base, line: 'transfer', amount: e.amount }, { ...base, where: 'usd', id: e.id + ':in', line: 'transfer', amount: -e.amount })
    else if (e.kind === 'supplier') out.push({ ...base, line: 'suppliers', amount: e.amount })
    else if (e.kind === 'cost') out.push({ ...base, line: cashLineOf(expById[e.id] || {}), amount: e.amount })
    else if (e.kind === 'repayment') {
      const p = payById[e.id] || {}
      const interest = Math.min(-e.amount, financeCostOf(p, loans))
      out.push({ ...base, line: 'interest', amount: -interest })
      out.push({ ...base, id: e.id + ':principal', line: 'principal', amount: e.amount + interest })
    }
  })

  // Paid in dollars: one record may have been sent in several transfers
  const paid = new Map(dollarUses(data).map(u => [u.book_id, u]))
  paid.forEach((u, id) => out.push({
    date: u.date, where: 'usd', id, amount: -u.amount,
    line: id.startsWith('spay:') ? 'suppliers' : cashLineOf(expById[id] || {}),
  }))

  // The cash drawer
  orders.filter(o => isCashMethod(o) && isPaid(o) && (o.status !== 'cancelled' || isReturned(o)) && netOf(o) > 0)
    .forEach(o => out.push({ date: dayOf(o.paid_at || o.order_date), where: 'cash', id: 'cashsale:' + o.id, line: 'customers', amount: netOf(o) }))
  expenses.filter(e => (e.paid_from || 'bank') === 'cash')
    .forEach(e => out.push({ date: dayOf(e.expense_date), where: 'cash', id: 'cashcost:' + e.id, line: cashLineOf(e), amount: -num(e.amount) }))
  loans.filter(l => loanInCash(l) && num(l.amount) > 0)
    .forEach(l => out.push({ date: dayOf(l.received_date || l.taken_on), where: 'cash', id: 'cashloan:' + l.id, line: 'loansIn', amount: num(l.amount) }))
  ;(data.loanPays || []).filter(payInCash).forEach(p => {
    const interest = Math.min(num(p.amount), financeCostOf(p, loans)), base = { date: dayOf(p.paid_on), where: 'cash' }
    out.push({ ...base, id: 'cashlpay:' + p.id, line: 'interest', amount: -interest })
    out.push({ ...base, id: 'cashlpay:' + p.id + ':principal', line: 'principal', amount: interest - num(p.amount) })
  })
  cashMoves.forEach(m => {
    if (m.kind === 'banked') out.push({ date: dayOf(m.occurred_on), where: 'cash', id: 'cashout:' + m.id, line: 'transfer', amount: -num(m.amount) })
    if (m.kind === 'adjustment') out.push({ date: dayOf(m.occurred_on), where: 'cash', id: 'cashadj:' + m.id, line: 'cashdiff', amount: num(m.amount) })
  })
  return out
}

/**
 * The Cash Flow for one period, from the money that actually moved.
 * @returns lines by key, section totals, cash at the start and end (bank and
 *          drawer), and a month-by-month list
 */
export function cashFlow(data, period = 'all', movements = moneyMovements(data)) {
  const start = period === 'all' ? null : period.length === 4 ? `${period}-01-01` : `${period}-01`
  const before = m => start != null && (m.date || '') < start
  const inside = m => inPeriodOf(period, m.date)

  const lines = Object.fromEntries(Object.keys(CASH_LINES).map(k => [k, 0]))
  let openBank = 0, openCash = 0, openUsd = 0, moveBank = 0, moveCash = 0, moveUsd = 0
  movements.forEach(m => {
    if (before(m)) { if (m.where === 'bank') openBank += m.amount; else if (m.where === 'usd') openUsd += m.amount; else openCash += m.amount; return }
    if (!inside(m)) return
    if (m.where === 'bank') moveBank += m.amount; else if (m.where === 'usd') moveUsd += m.amount; else moveCash += m.amount
    if (m.line !== 'transfer') lines[m.line] += m.amount
  })
  const total = section => Object.entries(CASH_LINES).filter(([, d]) => d.section === section).reduce((s, [k]) => s + lines[k], 0)
  const operating = total('operating')
  const financing = total('financing')

  const monthly = {}
  movements.filter(m => m.line !== 'transfer' && m.date).forEach(m => {
    const k = m.date.slice(0, 7)
    const r = monthly[k] || (monthly[k] = { in: 0, out: 0 })
    if (m.amount >= 0) r.in += m.amount; else r.out -= m.amount
  })

  return {
    lines, operating, investing: 0, financing, net: operating + financing,
    open: { bank: openBank, cash: openCash, usd: openUsd, total: openBank + openCash + openUsd },
    close: { bank: openBank + moveBank, cash: openCash + moveCash, usd: openUsd + moveUsd, total: openBank + moveBank + openCash + moveCash + openUsd + moveUsd },
    monthly: Object.entries(monthly).sort((a, b) => b[0].localeCompare(a[0])),
  }
}

/**
 * All three statements at once, for one period ('all', 'YYYY' or 'YYYY-MM').
 * prior is the month before when a month is picked, or the year before when a
 * year is, unless that year has no records: a column of nothing says nothing.
 */
export function buildStatements(data, period = 'all') {
  const ledger = adLedgerOf(data)
  const income = incomeStatement(data, period, ledger)
  let prior = period === 'all' ? null : incomeStatement(data, priorPeriod(period), ledger)
  if (period.length === 4 && prior && !prior.sales && !prior.totalOpex && !prior.goods) prior = null
  const allTime = period === 'all' ? income : incomeStatement(data, 'all', ledger)
  return {
    ledger, income, prior,
    compare: prior ? compareIncome(income, prior) : null,
    allTime,
    ad: adPosition(ledger),
    cash: cashFlow(data, period),
  }
}
