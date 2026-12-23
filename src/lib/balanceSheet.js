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
//   Ad accounts    — dollars bought for ads that no campaign has spent yet
//   Profit kept    — the Income Statement, all time (lib/statements.js)
//   Personal use   — money taken out, which is not a cost of the shop
//
// Owner's money is the one figure nothing records, so it is what's left over —
// shown as its own line, said plainly, rather than hidden inside profit.
//
// Assets and liabilities are split into what turns into cash (or falls due)
// within a year and what doesn't. Equipment is counted as a cost when bought, so
// there are no long-term assets; a loan is split by its instalments.

import { dollarsHeld, paidInDollars } from './dollars'
import { netOf } from './money'

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const isoOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
// A plain date stays as it is; a timestamp becomes the local calendar day,
// the same way Reconciliation reads it.
export const dayOf = v => {
  if (!v) return ''
  const s = String(v)
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const d = new Date(s)
  return isNaN(d) ? '' : isoOf(d)
}
export const isPaid = o => o.payment_status === 'paid' || o.payment_status === 'partial'
export const isCashMethod = o => /cash/i.test(o.payment_method || '')
// A returned order still took the money in; its refund is a cost of its own
const tookMoney = o => o.status !== 'cancelled' || num(o.refund_amount) > 0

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

/**
 * How much of a loan's amount the next twelve instalments pay off. A loan with
 * no instalment or term set is all due within the year; months still in the
 * grace period pay nothing.
 */
function dueWithinYear(l, today) {
  const amount = num(l.amount)
  const payable = num(l.total_payable) || amount
  let perMonth = null
  if (num(l.monthly_payment) > 0) perMonth = num(l.monthly_payment) * (payable > 0 ? amount / payable : 1)
  else if (num(l.tenure_months) > 0) perMonth = amount / num(l.tenure_months)
  if (perMonth == null) return Infinity
  let months = 12
  const from = dayOf(l.received_date || l.taken_on)
  if (from && num(l.grace_months) > 0) {
    const d = new Date(from + 'T00:00:00')
    const graceEnd = new Date(d.getFullYear(), d.getMonth() + num(l.grace_months), d.getDate())
    const left = (graceEnd.getFullYear() - today.getFullYear()) * 12 + (graceEnd.getMonth() - today.getMonth())
    months = Math.max(0, Math.min(12, 12 - Math.max(0, left)))
  }
  return perMonth * months
}

/** The part of a repayment that pays the debt down. */
const principalOf = (p, loans) =>
  p.principal != null && p.principal !== '' ? num(p.principal) : Math.max(0, num(p.amount) - financeCostOf(p, loans))

/**
 * Every movement through the bank, as Reconciliation counts them: paid orders
 * not settled in cash, loans received and cash carried to the bank coming in;
 * costs not paid from the drawer, supplier payments and loan repayments going out.
 */
export function bankEntries(data) {
  const { orders = [], expenses = [], supplierPayments = [], loans = [], loanPays = [], cashMoves = [], usdMoves = [] } = data
  const inUsd = paidInDollars(data)   // paid from the dollar account, not this one
  return [
    ...orders.filter(o => isPaid(o) && netOf(o) > 0 && !isCashMethod(o))
      .map(o => ({ id: 'order:' + o.id, date: dayOf(o.paid_at || o.order_date), amount: netOf(o), kind: 'sale' })),
    ...loans.filter(l => num(l.amount) > 0)
      .map(l => ({ id: 'loan:' + l.id, date: dayOf(l.received_date || l.taken_on), amount: num(l.amount), kind: 'loan' })),
    ...cashMoves.filter(m => m.kind === 'banked' && num(m.amount) > 0)
      .map(m => ({ id: 'cash:' + m.id, date: dayOf(m.occurred_on), amount: num(m.amount), kind: 'banked' })),
    ...expenses.filter(e => (e.paid_from || 'bank') !== 'cash')
      .map(e => ({ id: 'expense:' + e.id, date: dayOf(e.expense_date), amount: -num(e.amount), kind: 'cost' })).filter(e => !inUsd.has(e.id)),
    ...supplierPayments
      .map(p => ({ id: 'spay:' + p.id, date: dayOf(p.payment_date), amount: -num(p.amount), kind: 'supplier' })).filter(e => !inUsd.has(e.id)),
    ...usdMoves.filter(m => m.kind === 'bought' && num(m.amount) > 0)
      .map(m => ({ id: 'usd:' + m.id, date: dayOf(m.occurred_on), amount: -num(m.amount), kind: 'dollars' })),
    ...loanPays
      .map(p => ({ id: 'lpay:' + p.id, date: dayOf(p.paid_on), amount: -num(p.amount), kind: 'repayment' })),
  ]
}

/** What the Cash page expects in the drawer. */
export function cashInHand({ orders = [], expenses = [], cashMoves = [] }) {
  const sales = orders.filter(o => isCashMethod(o) && isPaid(o) && tookMoney(o)).reduce((s, o) => s + netOf(o), 0)
  const costs = expenses.filter(e => (e.paid_from || 'bank') === 'cash').reduce((s, e) => s + num(e.amount), 0)
  const banked = cashMoves.filter(m => m.kind === 'banked').reduce((s, m) => s + num(m.amount), 0)
  const adjust = cashMoves.filter(m => m.kind === 'adjustment').reduce((s, m) => s + num(m.amount), 0)
  return sales - costs - banked + adjust
}

/**
 * @param data  { orders, products, expenses, purchaseOrders, supplierPayments,
 *                loans, loanPays, cashMoves, reconciliations, settledIds }
 *              settledIds: book ids settled in Reconciliation as never reaching
 *              this bank (paid personally, from another account, given away…)
 * @param books { profit, personal, adHeld, adUnmatched, pl } from the Income
 *              Statement and ad ledger (lib/statements.js)
 * @param today the day the sheet is drawn up for, for splitting loans
 */
export function buildBalanceSheet(data, books = {}, today = new Date()) {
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
  const held = dollarsHeld(data)
  const dollars = held.mvr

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
  // counts here. The part the next twelve instalments pay off is due within the
  // year; the rest is long-term.
  const loanRows = loans.map(l => {
    const repaid = loanPays.filter(p => p.loan_id === l.id).reduce((s, p) => s + principalOf(p, loans), 0)
    const owed = Math.max(0, num(l.amount) - repaid)
    return { lender: l.lender || 'Lender', owed, dueInYear: Math.min(owed, dueWithinYear(l, today)) }
  }).filter(l => l.owed > 0.005)
  const loansOwed = loanRows.reduce((s, l) => s + l.owed, 0)
  const loansCurrent = loanRows.reduce((s, l) => s + l.dueInYear, 0)
  const loansLong = loansOwed - loansCurrent

  // ── Ad accounts ──────────────────────────────────────────────────────────
  const adHeld = num(books.adHeld)
  const adUnmatched = num(books.adUnmatched)

  const currentAssets = bank + cash + dollars + receivable + adHeld + prepaid + inventory
  const totalAssets = currentAssets
  const currentLiabilities = payable + adUnmatched + loansCurrent
  const totalLiabilities = currentLiabilities + loansLong
  const netWorth = totalAssets - totalLiabilities
  const profit = num(books.profit)
  const personal = num(books.personal)
  // Owner's money + profit kept − taken out = what the shop is worth
  const ownerMoney = netWorth - profit + personal

  return {
    assets: { bank, cash, dollars, receivable, adHeld, prepaid, inventory, current: currentAssets, total: totalAssets },
    liabilities: { payable, adUnmatched, loansCurrent, loansLong, loans: loansOwed, current: currentLiabilities, total: totalLiabilities },
    equity: { owner: ownerMoney, profit, personal, total: netWorth },
    ratios: {
      workingCapital: currentAssets - currentLiabilities,
      current: currentLiabilities > 0.005 ? currentAssets / currentLiabilities : null,
      quick: currentLiabilities > 0.005 ? (currentAssets - inventory) / currentLiabilities : null,
    },
    detail: {
      anchor: anchor ? { account: anchor.account || 'Bank', date: dayOf(anchor.period_end), closing: num(anchor.closing_balance) } : null,
      moneyIn, moneyOut, dollars: held,
      owedCount: owedRows.length,
      stockedCount: stocked.length,
      payableCount, prepaidCount,
      loanRows,
      pl: books.pl || null,
    },
  }
}
