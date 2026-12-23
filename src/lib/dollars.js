// The dollar account.
//
// Dollars are bought with rufiyaa: money leaves the main bank account and is
// still the shop's, only in another currency, so a purchase is a transfer and
// never a cost. It becomes a cost when the dollars are spent. Each use therefore
// points at the cost or supplier payment it paid for (book_id, the same
// 'expense:…' / 'spay:…' ids Reconciliation uses), and that record is then paid
// from here instead of from the main account.
//
// usd_movements: kind 'bought' — usd received, amount = the MVR that paid for it
//                kind 'used'   — usd sent, book_id = what it paid for

const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n }
const cents = n => Math.round(n * 100) / 100

// The bank won't let the account go below this
export const USD_MINIMUM = 200

/** Every use of dollars whose cost is still in the books, with that cost's MVR. */
export function dollarUses({ expenses = [], supplierPayments = [], usdMoves = [] }) {
  const uses = usdMoves.filter(m => m.kind === 'used' && m.book_id)
  if (!uses.length) return []
  const book = new Map()
  expenses.forEach(e => book.set('expense:' + e.id, { amount: num(e.amount), date: String(e.expense_date || '').slice(0, 10) }))
  supplierPayments.forEach(p => book.set('spay:' + p.id, { amount: num(p.amount), date: String(p.payment_date || '').slice(0, 10) }))
  return uses.filter(m => book.has(m.book_id)).map(m => ({ ...m, ...book.get(m.book_id), id: m.id }))
}

/** Records paid in dollars, which will never be on the main account's statement. */
export const paidInDollars = data => new Set(dollarUses(data).map(u => u.book_id))

/** What is in the account, in dollars and at what they cost in MVR. */
export function dollarsHeld(data) {
  const bought = (data.usdMoves || []).filter(m => m.kind === 'bought')
  const uses = dollarUses(data)
  const usdIn = bought.reduce((s, m) => s + num(m.usd), 0)
  const mvrIn = bought.reduce((s, m) => s + num(m.amount), 0)
  const usdOut = uses.reduce((s, m) => s + num(m.usd), 0)
  // One payment made in two goes is one cost, counted once
  const seen = new Set()
  const mvrOut = uses.reduce((s, m) => (seen.has(m.book_id) ? s : (seen.add(m.book_id), s + m.amount)), 0)
  const usd = cents(usdIn - usdOut)
  return {
    usd, mvr: cents(mvrIn - mvrOut), usdIn: cents(usdIn), usdOut: cents(usdOut),
    free: Math.max(0, cents(usd - USD_MINIMUM)),
    rate: usdIn > 0 ? mvrIn / usdIn : 0,
  }
}
