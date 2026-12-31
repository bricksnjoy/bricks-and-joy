// Everything the shop works out about a loan, in one place. The Loans page, the
// Balance Sheet, the Audit Pack, the tax form and the downloads all ask here, so
// they can't disagree.
//
// The rules:
//   - A payment always goes to the oldest month still owing, whatever its date.
//     Paying a few days early or a few weeks late lands on the right month.
//   - What isn't paid stays owing on its own month. It isn't also added to the
//     months after it.
//   - Paying more than was asked lowers every month after it (or, when the
//     monthly amount was set by hand, the loan simply ends sooner).
//   - Every month plus every extra always adds up to what the loan costs, to the
//     laari. All sums are done in whole laari for that reason.
//
// A loan is paid back in one of three ways (`repay_plan`):
//   monthly  so much a month       received_date, grace_months, payment_day, tenure_months
//   once     all of it on one day  due_on
//   open     no date agreed        whenever it can be paid
// and costs (`rate_type`) nothing extra, a fixed extra_amount, or profit_rate % a
// year on the full amount (flat) or on what is still owed (reducing).

const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0 }
const c = v => Math.round(num(v) * 100)         // rufiyaa → laari
const mvr = v => Math.round(v) / 100            // laari → rufiyaa
const day10 = v => String(v || '').slice(0, 10)
const pad = n => String(n).padStart(2, '0')
const has = v => v != null && v !== ''

export const PAYMENT_DAY = 28

/** A payment this close to the amount asked settles it; people round. */
const NEAR = 100                                // laari

export const planOf = l => l.repay_plan || (parseInt(l.tenure_months, 10) > 0 ? 'monthly' : 'open')
export const receivedOn = l => day10(l.received_date || l.taken_on)
/** Money that came or went in cash belongs to the drawer, not the bank. */
export const loanInCash = l => l.received_in === 'cash'
export const payInCash = p => /^cash$/i.test(p.method || '')

const monthIndex = d => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1
/** That day of the month, or the month's last day if it is shorter. */
const dayIn = (index, day) => {
  const y = Math.floor(index / 12), m = index % 12
  return `${y}-${pad(m + 1)}-${pad(Math.min(day, new Date(y, m + 1, 0).getDate()))}`
}

/** The day the nth monthly payment is due. */
export function dueDateOf(l, n) {
  const from = receivedOn(l)
  if (!from) return ''
  const grace = parseInt(l.grace_months, 10) || 0
  return dayIn(monthIndex(from) + grace + n, Math.min(31, Math.max(1, parseInt(l.payment_day, 10) || PAYMENT_DAY)))
}
/** The usual first payment: the 28th of the month after the money came. */
export const usualFirst = received => (received ? dayIn(monthIndex(received) + 1, PAYMENT_DAY) : '')
/** A first payment date, as the grace months and payment day that are stored. */
export const fromFirst = (received, first) => ({
  grace_months: monthIndex(first) - monthIndex(received) - 1,
  payment_day: Number(first.slice(8, 10)),
})

/** Months between two days; odd days count as part of a 30-day month. */
export function monthsBetween(a, b) {
  if (!a || !b || b <= a) return 0
  let whole = monthIndex(b) - monthIndex(a)
  let left = Number(b.slice(8, 10)) - Number(a.slice(8, 10))
  // 31 December to 30 June is six months: both are the month's last day
  if (left < 0 && b === dayIn(monthIndex(b), 31)) left = 0
  if (left < 0) { whole -= 1; left += 30 }
  return Math.max(0, whole + left / 30)
}

const isReducing = l => planOf(l) === 'monthly' && l.rate_type === 'reducing' && num(l.profit_rate) > 0
const byDay = (a, b) => (day10(a.paid_on) || '9999').localeCompare(day10(b.paid_on) || '9999')
  || String(a.paid_time || '').localeCompare(String(b.paid_time || ''))
  || String(a.created_at || '9999').localeCompare(String(b.created_at || '9999'))

/** What the loan costs when paid exactly as agreed, in laari. */
function agreedTotal(l) {
  const principal = c(l.amount), rate = l.rate_type === 'none' ? 0 : num(l.profit_rate), plan = planOf(l)
  if (l.rate_type === 'fixed') return principal + Math.max(0, c(l.extra_amount))
  if (!(rate > 0) || plan === 'open') return principal
  if (isReducing(l)) return monthsFrom(l, 0, principal).reduce((s, r) => s + r.amount, 0)
  const months = plan === 'once' ? monthsBetween(receivedOn(l), day10(l.due_on)) : parseInt(l.tenure_months, 10) || 0
  return principal + Math.round(principal * (rate / 100) * (months / 12))
}

/**
 * The payments still to come from month `from` on, for a balance of `bal`: the
 * whole of what's left to pay, or for a reducing rate the borrowed part alone.
 */
function monthsFrom(l, from, bal) {
  const plan = planOf(l)
  if (plan === 'open' || bal <= 0) return []
  if (plan === 'once') return [{ n: 1, due: day10(l.due_on), amount: bal, interest: 0, after: 0 }]
  const months = parseInt(l.tenure_months, 10) || 0
  const byHand = l.monthly_auto === false && num(l.monthly_payment) > 0 ? c(l.monthly_payment) : 0
  const rate = isReducing(l) ? num(l.profit_rate) / 1200 : 0
  const out = []
  for (let i = from; i < months && bal > 0; i++) {
    const left = months - i
    const interest = Math.round(bal * rate)
    const even = rate > 0 ? Math.round((bal * rate) / (1 - Math.pow(1 + rate, -left))) : Math.round(bal / left)
    const amount = left === 1 ? bal + interest : Math.min(byHand || even, bal + interest)
    bal = bal + interest - amount
    out.push({ n: i + 1, due: dueDateOf(l, i + 1), amount, interest, after: bal })
  }
  return out
}

/**
 * Where a loan stands.
 *
 * @param l     the loan
 * @param pays  its payments (other loans' are ignored)
 * @param opts.today  the day to judge "overdue" by, YYYY-MM-DD
 * @param opts.keep   p => true for payments whose saved split must stand, because
 *                    their month is closed
 * @returns rows      each month: { n, due, amount, paid, extra, left, status, payments, interest }
 *          payments  each payment with its `principal` and `profit`, and the months it `covers`
 */
export function loanState(l, pays = [], { today = '', keep = () => false } = {}) {
  const mine = pays.filter(p => p.loan_id == null || p.loan_id === l.id).sort(byDay)
  const principal = c(l.amount)
  const plan = planOf(l), reducing = isReducing(l)
  const agreed = agreedTotal(l)
  const paidAll = mine.reduce((s, p) => s + c(p.amount), 0)

  let rows = monthsFrom(l, 0, reducing ? principal : agreed).map(r => ({ ...r, paid: 0, extra: 0, payments: [] }))
  const opening = reducing ? principal : agreed
  const openLoan = plan === 'open' || !rows.length
  let k = 0, over = 0, openPaid = 0
  const replan = bal => {
    if (k > 0) rows[k - 1].after = bal
    rows = [...rows.slice(0, k), ...monthsFrom(l, k, bal).map(r => ({ ...r, paid: 0, extra: 0, payments: [] }))]
  }

  const seen = mine.map(p => {
    let left = c(p.amount), interest = 0
    const covers = [], ym = day10(p.paid_on).slice(0, 7)
    if (openLoan) {
      const take = Math.min(left, Math.max(0, opening - openPaid))
      openPaid += take; left -= take
    } else {
      let lead = true    // the first month it reaches is the one it was meant for
      while (left > 0 && k < rows.length) {
        const r = rows[k]
        if (!lead && r.due.slice(0, 7) > ym) {
          // More than was asked: off what's left, which lowers the months to come
          const bal = rows[k - 1].after, x = Math.min(left, bal)
          rows[k - 1].extra += x; left -= x
          replan(bal - x)
          break
        }
        const take = Math.min(left, r.amount - r.paid)
        interest += Math.max(0, Math.min(take, r.interest - r.paid))
        r.paid += take; left -= take; r.payments.push(p); covers.push(r.n)
        const short = r.amount - r.paid
        if (short > 0 && short < NEAR && k < rows.length - 1) {
          // A few laari off: the month counts as paid and they move to the ones after
          r.amount = r.paid; k++
          replan(r.after + short)
        } else if (short <= 0) k++
        lead = false
      }
    }
    over += left
    return { p, covers, interest, over: left }
  })

  const rest = openLoan ? opening - openPaid : rows.reduce((s, r) => s + r.amount - r.paid, 0)
  const settled = l.status === 'closed'
  const closed = settled || (principal > 0 && paidAll > 0 && rest < NEAR)

  // ── What each payment was for: the money borrowed, or its cost ─────────────
  // Settled for less than agreed: what was paid is all it cost.
  const total = settled && rest > 0 ? paidAll : paidAll - over + rest
  const cost = Math.max(0, total - principal)
  let gave = 0, base = 0      // paid so far; of that, off the money borrowed
  const payments = seen.map(({ p, covers, interest, over: extra }, i) => {
    const amount = c(p.amount), real = amount - extra
    let back
    if (keep(p) && has(p.principal)) back = c(p.principal)
    else {
      const costLeft = Math.max(0, cost - (gave - base))
      if (reducing && !(settled && rest > 0)) back = real - interest
      else back = total - gave > 0 ? real - Math.round(real * Math.min(1, costLeft / (total - gave))) : real
      back = Math.max(0, Math.min(back, real, principal - base))
      // The payment that finishes the loan finishes the money borrowed too
      if (closed && i === seen.length - 1) back = Math.max(back, Math.min(amount, principal - base))
    }
    gave += real; base += back
    return { ...p, covers, principal: mvr(back), profit: mvr(amount - back) }
  })

  const nowMonth = today.slice(0, 7)
  let tail = rest
  rows.forEach(r => {
    const owing = r.amount - r.paid
    tail -= owing
    r.left = Math.max(0, tail)
    r.status = closed || owing <= 0 ? 'paid'
      : r.due && today && r.due < today ? 'overdue'
        : r.paid > 0 ? 'partial'
          : r.due && r.due.slice(0, 7) === nowMonth ? 'due' : 'upcoming'
  })
  const late = rows.filter(r => r.status === 'overdue')
  const next = closed ? null : rows.find(r => r.amount > r.paid) || null
  // To be done with it today: the months up to this one, and then only the money
  // still borrowed — a reducing rate charges nothing for the months to come
  let clear = closed ? 0 : rest
  if (next && reducing) {
    const reached = rows.filter((r, i) => i === rows.indexOf(next) || (i > rows.indexOf(next) && r.due.slice(0, 7) <= nowMonth))
    clear = reached.reduce((s, r) => s + r.amount - r.paid, reached[reached.length - 1].after)
  }

  const out = r => ({ ...r, amount: mvr(r.amount), paid: mvr(r.paid), extra: mvr(r.extra), left: mvr(r.left), interest: mvr(r.interest), after: mvr(r.after) })
  return {
    plan, closed, settled, payments,
    rows: rows.map(out),
    next: next && out(next),
    overdue: late.map(out),
    overdueAmount: mvr(late.reduce((s, r) => s + r.amount - r.paid, 0)),
    borrowed: mvr(principal),
    total: mvr(total),
    cost: mvr(cost),
    costPaid: mvr(payments.reduce((s, p) => s + c(p.profit), 0)),
    paid: mvr(paidAll),
    left: mvr(closed ? 0 : rest),
    over: mvr(over),
    letGo: mvr(settled && rest >= NEAR ? rest : 0),     // settled without being paid
    toClear: mvr(clear),
    lastDue: rows.length ? rows[rows.length - 1].due : '',
  }
}

/** What a saved payment took off the money borrowed; null when that wasn't saved. */
const savedPrincipal = p => (has(p.principal) ? c(p.principal) : has(p.profit) ? Math.max(0, c(p.amount) - c(p.profit)) : null)

const repaidOf = (l, mine, st) => {
  const worked = new Map(st.payments.map(p => [p.id, c(p.principal)]))
  return mine.reduce((s, p) => s + (savedPrincipal(p) ?? worked.get(p.id) ?? 0), 0)
}

/**
 * Borrowed money the lender let go when the loan was settled for less. The shop
 * keeps it, so it counts against loan costs on the day of the settlement.
 */
export function loanGain(l, pays) {
  if (l.status !== 'closed') return { amount: 0, date: '' }
  const mine = pays.filter(p => p.loan_id === l.id).sort(byDay)
  const amount = Math.max(0, c(l.amount) - repaidOf(l, mine, loanState(l, mine)))
  return { amount: mvr(amount), date: day10(l.settled_on) || day10(mine[mine.length - 1]?.paid_on) || receivedOn(l) }
}

/**
 * What is still owed of the money borrowed, on the day of a balance sheet, and
 * how much of it falls due in the twelve months after. Future profit isn't owed
 * until its month comes, so it isn't in here.
 */
export function loanOwed(l, pays, asOf) {
  const mine = pays.filter(p => p.loan_id === l.id && (!asOf || day10(p.paid_on) <= asOf))
  const st = loanState(l, mine, { today: asOf })
  if (st.closed) return { owed: 0, dueInYear: 0 }
  const owed = Math.max(0, c(l.amount) - repaidOf(l, mine, st))
  if (!st.rows.length || !asOf) return { owed: mvr(owed), dueInYear: mvr(owed) }
  const limit = `${Number(asOf.slice(0, 4)) + 1}${asOf.slice(4)}`
  const reducing = isReducing(l)
  const open = st.rows.filter(r => r.amount > r.paid)
  const part = r => (reducing ? Math.min(r.amount - r.paid, r.amount - r.interest) : r.amount - r.paid)
  const all = open.reduce((s, r) => s + part(r), 0)
  const soon = open.filter(r => !r.due || r.due <= limit).reduce((s, r) => s + part(r), 0)
  return { owed: mvr(owed), dueInYear: mvr(all > 0 ? owed * (soon / all) : owed) }
}
