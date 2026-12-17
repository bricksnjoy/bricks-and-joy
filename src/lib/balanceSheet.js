// The balance sheet: where the shop stands today.
//
// It used to add up every delivered sale and call that "Cash", with nothing ever
// taken off for stock, delivery, costs or loan repayments, then forced equity to
// whatever made the two sides agree and labelled it as profit — so the figures
// neither matched the bank nor added up.
//
// Each line now comes from the same rules the page that owns it uses:
//   Bank           — Reconciliation's money in and out, starting from the last
//                    saved bank statement when there is one
//   Cash in hand   — the Cash page's own figure
//   Receivables    — delivered and still unpaid
//   Stock          — what's on the shelf, at cost
//   Suppliers      — each order's value against what's been paid on it
//   Loans          — the amount borrowed still to repay
//   Profit kept    — the Income Statement, all time
//
// Owner's money is the one figure nothing records, so it is what's left over —
// shown as its own line, said plainly, rather than hidden inside profit.

import { netOf, isRevenue, costOfRow } from './money'

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const isoOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
// A plain date stays as it is; a timestamp becomes the local calendar day,
// the same way Reconciliation reads it.
const dayOf = v => {
  if (!v) return ''
  const s = String(v)
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const d = new Date(s)
  return isNaN(d) ? '' : isoOf(d)
}
const isPaid = o => o.payment_status === 'paid' || o.payment_status === 'partial'
const isCashMethod = o => /cash/i.test(o.payment_method || '')

/**
 * The profit (interest) part of one loan repayment. Payments recorded before
 * the split existed fall back to the loan's own profit-to-total ratio.
 */
export function financeCostOf(p, loans = []) {
  if (p.profit != null && p.profit !== '') return num(p.profit)
  const l = loans.find(x => x.id === p.loan_id)
  const payable = num(l?.total_payable) || num(l?.amount)
  const share = payable > 0 ? Math.max(0, payable - num(l?.amount)) / payable : 0
  return num(p.amount) * share
}

/** The part of a repayment that pays the debt down. */
const principalOf = (p, loans) =>
  p.principal != null && p.principal !== '' ? num(p.principal) : Math.max(0, num(p.amount) - financeCostOf(p, loans))

/**
 * Every movement through the bank, as Reconciliation counts them: paid orders
 * not settled in cash, loans received and cash carried to the bank coming in;
 * costs not paid from the drawer, supplier payments and loan repayments going out.
 */
export function bankEntries({ orders = [], expenses = [], supplierPayments = [], loans = [], loanPays = [], cashMoves = [] }) {
  return [
    ...orders.filter(o => isPaid(o) && netOf(o) > 0 && !isCashMethod(o))
      .map(o => ({ id: 'order:' + o.id, date: dayOf(o.paid_at || o.order_date), amount: netOf(o), kind: 'sale' })),
    ...loans.filter(l => num(l.amount) > 0)
      .map(l => ({ id: 'loan:' + l.id, date: dayOf(l.received_date || l.taken_on), amount: num(l.amount), kind: 'loan' })),
    ...cashMoves.filter(m => m.kind === 'banked' && num(m.amount) > 0)
      .map(m => ({ id: 'cash:' + m.id, date: dayOf(m.occurred_on), amount: num(m.amount), kind: 'banked' })),
    ...expenses.filter(e => (e.paid_from || 'bank') !== 'cash')
      .map(e => ({ id: 'expense:' + e.id, date: dayOf(e.expense_date), amount: -num(e.amount), kind: 'cost' })),
    ...supplierPayments
      .map(p => ({ id: 'spay:' + p.id, date: dayOf(p.payment_date), amount: -num(p.amount), kind: 'supplier' })),
    ...loanPays
      .map(p => ({ id: 'lpay:' + p.id, date: dayOf(p.paid_on), amount: -num(p.amount), kind: 'repayment' })),
  ]
}

/** What the Cash page expects in the drawer. */
export function cashInHand({ orders = [], expenses = [], cashMoves = [] }) {
  const sales = orders.filter(o => isCashMethod(o) && isPaid(o) && o.status !== 'cancelled').reduce((s, o) => s + netOf(o), 0)
  const costs = expenses.filter(e => (e.paid_from || 'bank') === 'cash').reduce((s, e) => s + num(e.amount), 0)
  const banked = cashMoves.filter(m => m.kind === 'banked').reduce((s, m) => s + num(m.amount), 0)
  const adjust = cashMoves.filter(m => m.kind === 'adjustment').reduce((s, m) => s + num(m.amount), 0)
  return sales - costs - banked + adjust
}

/** Profit to date, the way the Income Statement works it out over all time. */
export function profitToDate({ orders = [], products = [], expenses = [], loans = [], loanPays = [] }) {
  const costById = {}
  products.forEach(p => { costById[p.id] = num(p.cost_price) })
  const revenue = orders.filter(isRevenue).reduce((s, o) => s + netOf(o), 0)
  const cogs = orders.filter(o => o.status === 'delivered').reduce((s, o) => s + costOfRow(o, costById), 0)
  const costs = expenses.reduce((s, e) => s + num(e.amount), 0)
  const finance = loanPays.reduce((s, p) => s + financeCostOf(p, loans), 0)
  return { revenue, cogs, costs, finance, profit: revenue - cogs - costs - finance }
}

/**
 * @param data  { orders, products, expenses, purchaseOrders, supplierPayments,
 *                loans, loanPays, cashMoves, reconciliations, settledIds }
 *              settledIds: book ids settled in Reconciliation as never reaching
 *              this bank (paid personally, from another account, given away…)
 */
export function buildBalanceSheet(data) {
  const {
    orders = [], products = [], purchaseOrders = [], supplierPayments = [],
    loans = [], loanPays = [], reconciliations = [], settledIds = [],
  } = data

  // ── Bank ──────────────────────────────────────────────────────────────────
  // With a saved reconciliation, start from that statement's closing balance —
  // the bank's own figure — and add what's been recorded since. Without one, the
  // records are all there is, so it's money in less money out.
  const settled = new Set(settledIds)
  const cleared = new Set()
  reconciliations.forEach(r => (Array.isArray(r.cleared) ? r.cleared : []).forEach(id => cleared.add(id)))
  const anchor = reconciliations
    .filter(r => r.period_end && r.closing_balance != null && r.closing_balance !== '')
    .sort((a, b) => String(b.period_end).localeCompare(String(a.period_end))
      || String(b.created_at || '').localeCompare(String(a.created_at || '')))[0] || null
  const entries = bankEntries(data).filter(e => !settled.has(e.id))
  const since = anchor
    ? entries.filter(e => !cleared.has(e.id) && e.date && e.date > dayOf(anchor.period_end))
    : entries
  const moneyIn = since.filter(e => e.amount > 0).reduce((s, e) => s + e.amount, 0)
  const moneyOut = since.filter(e => e.amount < 0).reduce((s, e) => s - e.amount, 0)
  const bank = (anchor ? num(anchor.closing_balance) : 0) + moneyIn - moneyOut

  const cash = cashInHand(data)

  // ── Owed to us: delivered, not yet paid ──────────────────────────────────
  const owedRows = orders.filter(o => o.status === 'delivered' && !isPaid(o))
  const receivable = owedRows.reduce((s, o) => s + netOf(o), 0)

  // ── Stock on the shelf, at cost ──────────────────────────────────────────
  const stocked = products.filter(p => num(p.stock_qty) > 0)
  const inventory = stocked.reduce((s, p) => s + num(p.stock_qty) * num(p.cost_price), 0)

  // ── Suppliers ─────────────────────────────────────────────────────────────
  // A batch order is its lines plus its freight and fees, and payments land on
  // whichever line of the batch they were recorded against. Once it has arrived,
  // anything unpaid is owed; before then, whatever's been paid is money out the
  // door for goods not on the shelf yet, and nothing is owed until they come.
  const groups = new Map()
  const groupOfRow = new Map()
  purchaseOrders.forEach(po => {
    const key = po.batch_id || po.id
    if (!groups.has(key)) groups.set(key, { rows: [], paid: 0 })
    groups.get(key).rows.push(po)
    groupOfRow.set(po.id, key)
  })
  let unlinkedPaid = 0
  supplierPayments.forEach(p => {
    const key = groupOfRow.get(p.purchase_order_id)
    if (key) groups.get(key).paid += num(p.amount)
    else unlinkedPaid += num(p.amount)
  })
  let payable = 0, payableCount = 0, prepaid = unlinkedPaid, prepaidCount = unlinkedPaid > 0 ? 1 : 0
  groups.forEach(g => {
    const anchorRow = g.rows.find(r => r.cost_type !== 'extra') || g.rows[0]
    const value = g.rows.reduce((s, r) => s + num(r.total_cost != null ? r.total_cost : num(r.qty) * num(r.unit_cost)), 0)
    if (anchorRow.status === 'received') {
      if (value - g.paid > 0.005) { payable += value - g.paid; payableCount++ }
      else if (g.paid - value > 0.005) { prepaid += g.paid - value; prepaidCount++ }
    } else if (g.paid > 0.005) {
      prepaid += g.paid; prepaidCount++
    }
  })

  // ── Loans: what was borrowed and not yet paid back ───────────────────────
  // Future profit on a loan isn't owed until its instalment falls due, and it
  // reaches the books as a cost when it's paid — so only the amount borrowed
  // counts here.
  const loanRows = loans.map(l => {
    const repaid = loanPays.filter(p => p.loan_id === l.id).reduce((s, p) => s + principalOf(p, loans), 0)
    return { lender: l.lender || 'Lender', owed: Math.max(0, num(l.amount) - repaid) }
  }).filter(l => l.owed > 0.005)
  const loansOwed = loanRows.reduce((s, l) => s + l.owed, 0)

  const totalAssets = bank + cash + receivable + prepaid + inventory
  const totalLiabilities = payable + loansOwed
  const netWorth = totalAssets - totalLiabilities
  const pl = profitToDate(data)
  const ownerMoney = netWorth - pl.profit

  return {
    assets: { bank, cash, receivable, prepaid, inventory, total: totalAssets },
    liabilities: { payable, loans: loansOwed, total: totalLiabilities },
    equity: { profit: pl.profit, owner: ownerMoney, total: netWorth },
    detail: {
      anchor: anchor ? { account: anchor.account || 'Bank', date: dayOf(anchor.period_end), closing: num(anchor.closing_balance) } : null,
      moneyIn, moneyOut,
      owedCount: owedRows.length,
      stockedCount: stocked.length,
      payableCount, prepaidCount,
      loanRows,
      pl,
    },
  }
}
