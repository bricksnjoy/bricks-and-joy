// The Audit Pack: a year's financial statements, set out the way an auditor
// expects them, with the schedules behind every figure.
//
// Everything comes from the same rules as Financial Reports (lib/statements.js
// and lib/balanceSheet.js), so the pack and the reports agree. What is new here
// is the date: the balance sheet those pages draw is for today, and a year-end
// pack needs it as it stood on 31 December. So every record is cut off at that
// day first:
//
//   - sales, costs, batch orders, supplier and loan payments, cash counts and
//     bank statements dated after it are left out;
//   - an order counted as a sale but paid after the year end was still owed on
//     the day, so it shows as a receivable, not as money in the bank;
//   - a batch received after the year end was still on its way;
//   - stock is worked back from today's count: what is on the shelf now, plus
//     what was taken off it since (orders sent out after the year end), less
//     what arrived since (batches received after it). Nothing records the
//     shelf on 31 December itself, so this is an estimate and is said to be.
//
// The owner's capital is the one figure nothing records, so — as on the
// Balance Sheet — it is what's left once profit and drawings are counted, and
// the Changes in Equity shows its movement as the balancing line.

import { incomeStatement, cashFlow, adLedgerOf, adPosition, moneyMovements, CASH_LINES, OPEX_LINES } from './statements'
import { buildBalanceSheet, dayOf, isPaid } from './balanceSheet'
import { netOf, isRevenue, costOfRow } from './money'
import { earlyRows } from './earlyMonths'

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const normName = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim()
const sum = (rows, f) => rows.reduce((s, x) => s + num(f(x)), 0)

export const yearEndOf = year => `${year}-12-31`
export const yearStartOf = year => `${year}-01-01`

/** The day a batch line reached the shelf, as best the records say. */
const receivedDayOf = r => dayOf(r.received_at) || dayOf(r.expected_date) || dayOf(r.order_date)
/** The day an order's goods left the shelf. */
const leftShelfOn = o => dayOf(o.delivery_date) || dayOf(o.order_date)
const tookStock = o => o.stock_deducted === true || (o.stock_deducted == null && o.status !== 'cancelled')

/**
 * Each toy's stock on `asAt`, worked back from today's count.
 * @returns rows { id, name, sku, category, now, soldAfter, receivedAfter, qty, short, cost, value }
 */
export function stockAt({ products = [], orders = [], purchaseOrders = [] }, asAt) {
  const byName = new Map(products.map(p => [normName(p.name), p.id]))
  const idOf = r => r.product_id || byName.get(normName(r.product_name)) || null
  const sold = new Map(), received = new Map()
  orders.forEach(o => {
    if (!tookStock(o)) return
    const d = leftShelfOn(o)
    if (!d || d <= asAt) return
    const id = idOf(o)
    if (id) sold.set(id, (sold.get(id) || 0) + num(o.qty))
  })
  purchaseOrders.forEach(r => {
    if (r.cost_type === 'extra' || r.status !== 'received') return
    if (r.stock_added === false) return
    const d = receivedDayOf(r)
    if (!d || d <= asAt) return
    const id = idOf(r)
    if (id) received.set(id, (received.get(id) || 0) + num(r.qty))
  })
  return products.map(p => {
    const created = dayOf(p.created_at)
    const now = num(p.stock_qty)
    const soldAfter = sold.get(p.id) || 0
    const receivedAfter = received.get(p.id) || 0
    const raw = created && created > asAt ? 0 : now + soldAfter - receivedAfter
    const qty = Math.max(0, raw)
    const cost = num(p.cost_price)
    return {
      id: p.id, name: p.name, sku: p.sku || '', category: p.category || '',
      now, soldAfter, receivedAfter, qty, short: raw < 0 ? -raw : 0, cost, value: qty * cost,
    }
  })
}

/**
 * Every record as it stood at the end of `asAt`. Products carry the estimated
 * stock for that day.
 */
export function dataAsAt(data, asAt) {
  const on = d => { const x = dayOf(d); return !x || x <= asAt }
  const month = asAt.slice(0, 7)
  const orders = (data.orders || []).filter(o => on(o.order_date)).map(o => {
    const paidDay = dayOf(o.paid_at)
    // Counted as a sale, but the money came after the year end: owed on the day
    if (isPaid(o) && paidDay && paidDay > asAt) {
      return { ...o, payment_status: 'unpaid', paid_at: null, status: isRevenue(o) && o.status !== 'cancelled' ? 'delivered' : o.status }
    }
    return o
  })
  const purchaseOrders = (data.purchaseOrders || []).filter(r => on(r.order_date)).map(r => {
    if (r.status === 'received' && receivedDayOf(r) > asAt) return { ...r, status: 'ordered' }
    return r
  })
  const stock = stockAt(data, asAt)
  const stockById = new Map(stock.map(s => [s.id, s.qty]))
  return {
    ...data,
    orders,
    purchaseOrders,
    products: (data.products || []).map(p => ({ ...p, stock_qty: stockById.get(p.id) ?? 0 })),
    expenses: (data.expenses || []).filter(e => on(e.expense_date)),
    supplierPayments: (data.supplierPayments || []).filter(p => on(p.payment_date)),
    // A loan settled after the year end was still running on the day
    loans: (data.loans || []).filter(l => on(l.received_date || l.taken_on))
      .map(l => (l.status === 'closed' && dayOf(l.settled_on) > asAt ? { ...l, status: 'active' } : l)),
    loanPays: (data.loanPays || []).filter(p => on(p.paid_on)),
    cashMoves: (data.cashMoves || []).filter(m => on(m.occurred_on)),
    // A use of dollars counts from the day of the cost it paid, which is filtered above
    usdMoves: (data.usdMoves || []).filter(m => m.kind === 'used' || on(m.occurred_on)),
    reconciliations: (data.reconciliations || []).filter(r => r.period_end && dayOf(r.period_end) <= asAt),
    campaignMonths: (data.campaignMonths || []).filter(m => !m.month || m.month <= month),
    early: (data.early || []).filter(e => e.month <= month),
    stock,
  }
}

/** The position (balance sheet) at the end of `asAt`, with the books it rests on. */
export function positionAt(data, asAt) {
  const d = dataAsAt(data, asAt)
  const ledger = adLedgerOf(d)
  const allTime = incomeStatement(d, 'all', ledger)
  const ad = adPosition(ledger)
  const sheet = buildBalanceSheet(d, {
    profit: allTime.netProfit, personal: allTime.personal, adHeld: ad.held, adUnmatched: ad.unmatched,
  }, new Date(asAt + 'T12:00:00'))
  return { asAt, data: d, ledger, allTime, sheet }
}

/** A year: its income statement, cash flow, and the position at its end. */
function buildYear(data, year, today) {
  const end = yearEndOf(year)
  const asAt = end < today ? end : today
  const pos = positionAt(data, asAt)
  const period = String(year)
  const income = incomeStatement(pos.data, period, pos.ledger)
  const movements = moneyMovements(data).filter(m => !m.date || m.date <= asAt)
  const cash = cashFlow(data, period, movements)
  const hasActivity = (data.orders || []).some(o => dayOf(o.order_date) <= asAt)
    || (data.expenses || []).some(e => dayOf(e.expense_date) <= asAt)
    || pos.data.early.length > 0
  return { year, asAt, complete: end < today, pos, income, cash, hasActivity }
}

// ── The statements, as lines ─────────────────────────────────────────────────
// Each statement is a list of lines: { kind, label, note, cur, prev }
//   kind: 'head' (a section heading), 'head2', 'line', 'bold' (a line in bold),
//         'sub' (a subtotal),
//         'grand' (the bottom line), 'gap' (a blank row), 'text' (a sentence)
const L = (kind, label, cur, prev, note) => ({ kind, label, cur, prev, note: note || '' })

function positionLines(c, p) {
  const a = y => y.pos.sheet.assets, li = y => y.pos.sheet.liabilities, eq = y => y.pos.sheet.equity
  const v = (f, y) => (y ? f(y) : null)
  const both = (label, f, note, kind = 'line') => L(kind, label, v(f, c), v(f, p), note)
  return [
    L('head', 'ASSETS'),
    L('head2', 'Non-current assets'),
    both('Property, plant and equipment', () => 0, '3'),
    both('Total non-current assets', () => 0, '', 'sub'),
    L('head2', 'Current assets'),
    both('Inventories', y => a(y).inventory, '4'),
    both('Trade receivables', y => a(y).receivable, '5'),
    both('Prepayments and advances', y => a(y).prepaid + a(y).adHeld, '6'),
    both('Cash and cash equivalents', y => a(y).bank + a(y).cash + a(y).dollars, '7'),
    both('Total current assets', y => a(y).current, '', 'sub'),
    both('TOTAL ASSETS', y => a(y).total, '', 'grand'),
    L('gap'),
    L('head', 'EQUITY AND LIABILITIES'),
    L('head2', 'Equity'),
    both("Owner's capital", y => eq(y).owner, '8'),
    both('Accumulated profit', y => eq(y).profit, '8'),
    both("Owner's drawings", y => -eq(y).personal, '8'),
    both('Total equity', y => eq(y).total, '', 'sub'),
    L('head2', 'Non-current liabilities'),
    both('Long-term borrowings', y => li(y).loansLong, '9'),
    both('Total non-current liabilities', y => li(y).loansLong, '', 'sub'),
    L('head2', 'Current liabilities'),
    both('Trade and other payables', y => li(y).payable + li(y).adUnmatched, '10'),
    both('Short-term borrowings', y => li(y).loansCurrent, '9'),
    both('Total current liabilities', y => li(y).current, '', 'sub'),
    both('Total liabilities', y => li(y).total, '', 'sub'),
    both('TOTAL EQUITY AND LIABILITIES', y => eq(y).total + li(y).total, '', 'grand'),
  ]
}

function incomeLines(c, p) {
  const v = (f, y) => (y ? f(y.income) : null)
  const both = (label, f, note, kind = 'line') => L(kind, label, v(f, c), v(f, p), note)
  const opex = OPEX_LINES
    .filter(([k]) => num(c.income.opex.find(l => l.key === k)?.amount) || (p && num(p.income.opex.find(l => l.key === k)?.amount)))
    .map(([k, label]) => both(label, i => -num(i.opex.find(l => l.key === k)?.amount)))
  return [
    both('Revenue', i => i.netSales, '11', 'bold'),
    both('Cost of sales', i => -i.costOfSales, '12'),
    both('Gross profit', i => i.grossProfit, '', 'sub'),
    L('gap'),
    L('head2', 'Operating expenses'),
    ...(opex.length ? opex : [both('Operating expenses', () => 0)]),
    both('Total operating expenses', i => -i.totalOpex, '13', 'sub'),
    both('Operating profit', i => i.operatingProfit, '', 'sub'),
    both('Finance costs', i => -i.finance, '9'),
    ...(num(c.income.cashDiff) || (p && num(p.income.cashDiff)) ? [both('Cash count differences', i => i.cashDiff, '7')] : []),
    both('Profit before tax', i => i.netProfit, '', 'sub'),
    both('Business profit tax', () => 0, '14'),
    both('PROFIT FOR THE YEAR', i => i.netProfit, '', 'grand'),
    both('Other comprehensive income', () => 0),
    both('TOTAL COMPREHENSIVE INCOME FOR THE YEAR', i => i.netProfit, '', 'grand'),
  ]
}

function cashLines(c, p) {
  const v = (f, y) => (y ? f(y) : null)
  const both = (label, f, note, kind = 'line') => L(kind, label, v(f, c), v(f, p), note)
  const lines = section => Object.entries(CASH_LINES).filter(([, d]) => d.section === section)
    .filter(([k]) => num(c.cash.lines[k]) || (p && num(p.cash.lines[k])))
    .map(([k, d]) => both(d.label, y => y.cash.lines[k]))
  const recorded = y => y.cash.close.total
  const sheetCash = y => y.pos.sheet.assets.bank + y.pos.sheet.assets.cash + y.pos.sheet.assets.dollars
  const diff = y => sheetCash(y) - recorded(y)
  const anyDiff = Math.abs(diff(c)) > 0.5 || (p && Math.abs(diff(p)) > 0.5)
  return [
    L('head', 'Cash flows from operating activities'),
    ...lines('operating'),
    both('Net cash from operating activities', y => y.cash.operating, '', 'sub'),
    L('gap'),
    L('head', 'Cash flows from investing activities'),
    both('Purchase of equipment (expensed when bought)', () => 0, '3'),
    both('Net cash used in investing activities', () => 0, '', 'sub'),
    L('gap'),
    L('head', 'Cash flows from financing activities'),
    ...lines('financing'),
    both('Net cash from financing activities', y => y.cash.financing, '', 'sub'),
    L('gap'),
    both('Net increase / (decrease) in cash', y => y.cash.net, '', 'sub'),
    both('Cash and cash equivalents at 1 January', y => y.cash.open.total),
    both(`Cash and cash equivalents at the end of the ${c.complete ? 'year' : 'period'}, per the records`, recorded, '', 'sub'),
    ...(anyDiff ? [
      both('Difference to the reconciled bank balance', diff, '7'),
      both('Cash and cash equivalents per the statement of financial position', sheetCash, '', 'grand'),
    ] : []),
  ]
}

/**
 * Changes in equity: owner's capital, accumulated profit and drawings, from the
 * start of the prior year to the end of this one.
 */
function equityRows(open, years) {
  const eq = pos => pos.sheet.equity
  const rows = []
  let at = { capital: eq(open).owner, profit: eq(open).profit, drawings: -eq(open).personal }
  const startLabel = y => `Balance at 1 January ${y}`
  years.forEach((y, i) => {
    if (i === 0) rows.push({ kind: 'sub', label: startLabel(y.year), ...at })
    const e = eq(y.pos)
    const close = { capital: e.owner, profit: e.profit, drawings: -e.personal }
    const profitYear = y.income.netProfit
    const drawYear = -y.income.personal
    rows.push({ kind: 'line', label: 'Profit for the year', capital: 0, profit: profitYear, drawings: 0 })
    rows.push({ kind: 'line', label: 'Drawings in the year', capital: 0, profit: 0, drawings: drawYear })
    const restate = close.profit - at.profit - profitYear
    const restateDraw = close.drawings - at.drawings - drawYear
    if (Math.abs(restate) > 0.5 || Math.abs(restateDraw) > 0.5) {
      rows.push({ kind: 'line', label: 'Prior-year records entered late', capital: 0, profit: restate, drawings: restateDraw })
    }
    rows.push({ kind: 'line', label: 'Capital introduced / (withdrawn), balancing', capital: close.capital - at.capital, profit: 0, drawings: 0 })
    rows.push({ kind: 'sub', label: `Balance at 31 December ${y.year}${y.complete ? '' : ` (to ${y.asAt})`}`, ...close })
    at = close
  })
  return rows.map(r => ({ ...r, total: r.capital + r.profit + r.drawings }))
}

// ── Checks before it goes to the auditor ─────────────────────────────────────
function readiness(c, data, lock) {
  const out = []
  // A check that isn't met says so in its title, not what it would say if it were
  const add = (ok, title, todo, detail, page) => out.push({ ok, title: ok ? title : todo, detail, page })
  const day = iso => { const m = String(iso).match(/^(\d{4})-(\d\d)-(\d\d)/); return m ? `${+m[3]} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m[2] - 1]} ${m[1]}` : iso }
  if (!c.complete) add(false, '', `${c.year} isn’t over yet`, `These figures run to ${day(c.asAt)}. Make the final pack after 31 December.`, null)
  const anchor = c.pos.sheet.detail.anchor
  add(!!anchor && anchor.date >= yearEndOf(c.year),
    'Bank reconciled to the year end', 'Bank not reconciled to the year end yet',
    anchor ? `Your last saved bank statement is ${day(anchor.date)}.${anchor.date >= yearEndOf(c.year) ? '' : ' Reconcile up to 31 December so the bank figure is the bank’s own.'}` : 'No bank statement saved yet: the bank figure is the records’ money in less money out.',
    'reconciliation')
  const lockedThrough = lock?.lockedThrough || lock?.locked_through || null
  add(!!lockedThrough && lockedThrough >= yearEndOf(c.year), 'The year is locked', 'The year is not locked yet',
    lockedThrough ? `Locked up to ${day(lockedThrough)}.${lockedThrough >= yearEndOf(c.year) ? '' : ' Close the rest of the year in Month closing once it is final.'}` : 'Close the year’s months in Month closing once they are final, so nothing dated in them can change after the pack is sent.',
    'month-closing')
  const recorded = c.cash.close.total
  const sheetCash = c.pos.sheet.assets.bank + c.pos.sheet.assets.cash + c.pos.sheet.assets.dollars
  add(Math.abs(sheetCash - recorded) <= 0.5, 'Cash flow matches the bank and cash balance', `Bank and cash are MVR ${Math.round(Math.abs(sheetCash - recorded)).toLocaleString()} ${sheetCash > recorded ? 'more' : 'less'} than the records explain`,
    Math.abs(sheetCash - recorded) <= 0.5 ? 'They agree.' : `You have ${Math.round(sheetCash).toLocaleString()}, but the money recorded in and out adds up to ${Math.round(recorded).toLocaleString()}. Often this is ${sheetCash > recorded ? 'money that was in the bank before you started recording, or money in that was never recorded' : 'money out that was never recorded'}. It has its own line on the cash flow statement.`,
    'reconciliation')
  const short = c.pos.data.stock.filter(s => s.short > 0)
  add(short.length === 0, 'Stock worked back to the year end', 'Some stock could not be worked back',
    short.length ? `${short.length} toy${short.length === 1 ? '' : 's'} came out below zero when worked back and were counted as nil — check their stock and batch orders.` : `Every toy worked back cleanly. Stock is ${Math.round(sum(c.pos.data.stock, s => s.value)).toLocaleString()} at cost.`,
    'inventory')
  const costById = {}; (data.products || []).forEach(p => { costById[p.id] = num(p.cost_price) })
  const noCost = new Set()
  c.pos.data.orders.filter(o => isRevenue(o) && String(o.order_date || '').startsWith(String(c.year)) && o.product_id && !(costOfRow(o, costById) > 0))
    .forEach(o => noCost.add(o.product_name || o.product_id))
  add(noCost.size === 0, 'Every toy sold has a cost', 'Some toys sold have no cost',
    noCost.size ? `${noCost.size} toy${noCost.size === 1 ? '' : 's'} sold this year with no cost price, so cost of sales is low: ${[...noCost].slice(0, 4).join(', ')}${noCost.size > 4 ? '…' : ''}.` : 'Yes.',
    'inventory')
  const other = num(c.income.opex.find(l => l.key === 'other')?.amount)
  add(other <= Math.max(1000, c.income.totalOpex * 0.05), 'Costs filed under a kind', 'Too much is filed under “Other”',
    other > 0 ? `${Math.round(other).toLocaleString()} of costs are under “Other”. An auditor will ask what they are.` : 'Yes.',
    'costs')
  return out
}

/**
 * The whole pack for a year.
 * @param data   the same data Financial Reports loads
 * @param year   e.g. 2026
 * @param today  'YYYY-MM-DD'
 * @param lock   the period lock ({ lockedThrough })
 */
export function buildAuditPack(data, year, today, lock = {}) {
  const c = buildYear(data, year, today)
  const pYear = buildYear(data, year - 1, today)
  const p = pYear.hasActivity ? pYear : null
  const open = positionAt(data, yearEndOf(year - (p ? 2 : 1)))
  return {
    year, asAt: c.asAt, complete: c.complete, cur: c, prev: p,
    position: positionLines(c, p),
    income: incomeLines(c, p),
    cash: cashLines(c, p),
    equity: equityRows(open, p ? [p, c] : [c]),
    checks: readiness(c, data, lock),
  }
}

// ── Schedules: the rows behind the figures ───────────────────────────────────
/** Sales in the year, one row per order line. */
export function salesSchedule(pack) {
  const y = String(pack.year)
  return [...earlyRows(pack.cur.income.early).orders, ...pack.cur.pos.data.orders]
    .filter(o => String(o.order_date || '').startsWith(y) && (isRevenue(o) || (o.status === 'cancelled' && num(o.refund_amount) > 0)))
    .sort((a, b) => String(a.order_date).localeCompare(String(b.order_date)))
}
/** Owed by customers at the year end. */
export function receivablesSchedule(pack) {
  return pack.cur.pos.data.orders.filter(o => o.status === 'delivered' && !isPaid(o) && netOf(o) > 0)
    .sort((a, b) => String(a.order_date).localeCompare(String(b.order_date)))
}
/** Owed to suppliers (or paid ahead) at the year end, per batch. */
export function suppliersSchedule(pack, suppliers = []) {
  const d = pack.cur.pos.data
  const supName = id => suppliers.find(s => s.id === id)?.name
  const groups = new Map()
  d.purchaseOrders.forEach(r => {
    const k = r.batch_id || r.id
    const g = groups.get(k) || { key: k, rows: [], paid: 0 }
    g.rows.push(r)
    groups.set(k, g)
  })
  const rowGroup = new Map()
  groups.forEach(g => g.rows.forEach(r => rowGroup.set(r.id, g)))
  d.supplierPayments.forEach(p => { const g = rowGroup.get(p.purchase_order_id); if (g) g.paid += num(p.amount) })
  return [...groups.values()].map(g => {
    const a = g.rows.find(r => r.cost_type !== 'extra') || g.rows[0]
    const value = sum(g.rows, r => (r.total_cost != null ? r.total_cost : num(r.qty) * num(r.unit_cost)))
    const received = a.status === 'received'
    const owed = received ? Math.max(0, value - g.paid) : 0
    const ahead = received ? Math.max(0, g.paid - value) : g.paid
    return { batch: g.key, supplier: supName(a.supplier_id) || a.supplier_name || 'Supplier', ordered: dayOf(a.order_date), status: received ? 'Received' : 'On its way', value, paid: g.paid, owed, ahead }
  }).filter(g => g.owed > 0.005 || g.ahead > 0.005)
    .sort((a, b) => String(a.ordered).localeCompare(String(b.ordered)))
}
/** Costs in the year. */
export function costsSchedule(pack) {
  const y = String(pack.year)
  return [...earlyRows(pack.cur.income.early).expenses, ...pack.cur.pos.data.expenses].filter(e => String(e.expense_date || '').startsWith(y))
    .sort((a, b) => String(a.expense_date).localeCompare(String(b.expense_date)))
}
/** Money in and out of the bank and the drawer in the year. */
export function movementsSchedule(pack, data) {
  const y = String(pack.year)
  return moneyMovements(data).filter(m => String(m.date || '').startsWith(y) && m.date <= pack.asAt)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
}
