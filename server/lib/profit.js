// A month's profit, for the emailed report.
//
// The Income Statement in the back office is worked out in the browser, by
// src/lib/statements.js, src/lib/adLedger.js and src/lib/money.js. The server
// can't load those, so this is the same sum again, cut down to what the email
// shows. When a rule changes there, change it here.

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const round2 = n => Math.round((num(n) + Number.EPSILON) * 100) / 100
const sum = (rows, f) => rows.reduce((s, x) => s + num(f(x)), 0)
const norm = s => String(s || '').trim().toLowerCase()
const has = v => v != null && v !== ''

// What the customer pays for a line, and whether it counts as sold
const netOf = o => Math.max(0, num(o.total_price) - num(o.discount))
const isRevenue = o => o.status !== 'cancelled' && (o.status === 'delivered' || o.payment_status === 'paid')
const isReturned = o => o.status === 'cancelled' && num(o.refund_amount) > 0
const isChargeLine = o => !o.product_id && o.unit_cost == null
const invoiceOf = o => o.invoice_number || o.id

const AD_CATS = ['Meta Ads', 'Promotions', 'Sponsorship']
const PERSONAL_CATS = ['personal use', 'personal', 'owner draw']
const RETURN_CATS = ['returns / refunds']

// The dollars an ad top-up bought: null when it doesn't say
function topupUsd(e) {
  if (num(e.usd_credited) > 0) return num(e.usd_credited)
  return num(e.ad_rate) > 0 ? num(e.amount) / num(e.ad_rate) : null
}

const sameAccount = (a, b) => !a || !b || norm(a) === norm(b)
const monthEnd = m => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10) }

// What campaigns cost, by month: each month's dollars come out of the oldest
// top-up that still has some, at the rate that top-up was bought at
function campaignCosts(expenses, campaigns, months) {
  const at = x => (x instanceof Date ? x.toISOString() : String(x || ''))
  const tops = expenses.filter(e => AD_CATS.includes(e.category))
    .map(e => ({ ...e, usd: topupUsd(e), usedUsd: 0, usedMvr: 0 })).filter(t => t.usd)
    .sort((a, b) => at(a.expense_date).localeCompare(at(b.expense_date)) || at(a.created_at).localeCompare(at(b.created_at)))
  const last = tops[tops.length - 1]
  const usual = last ? num(last.amount) / last.usd : 15.42
  const camp = new Map(campaigns.map(c => [c.id, c]))
  const start = m => at(camp.get(m.campaign_id).start_date)
  const out = {}
  const add = (m, v) => { out[m] = (out[m] || 0) + v }
  const rows = months.filter(m => camp.has(m.campaign_id) && num(m.usd_spent) > 0)
    .sort((a, b) => a.month.localeCompare(b.month) || start(a).localeCompare(start(b))
      || at(a.created_at).localeCompare(at(b.created_at)) || String(a.id).localeCompare(String(b.id)))
  for (const m of rows) {
    const c = camp.get(m.campaign_id), own = num(c.rate_override)
    let need = round2(m.usd_spent)
    for (const t of tops) {
      if (need <= 0.004) break
      if (at(t.expense_date) > monthEnd(m.month) || (t.ad_platform && c.platform && t.ad_platform !== c.platform) || !sameAccount(t.ad_account, c.ad_account)) continue
      const left = round2(t.usd - t.usedUsd)
      if (left <= 0.004) continue
      const take = Math.min(left, need), empties = take >= left - 0.004
      const mvr = empties ? num(t.amount) - t.usedMvr : take * (num(t.amount) / t.usd)
      t.usedUsd = empties ? round2(t.usd) : round2(t.usedUsd + take)
      t.usedMvr += mvr; need = round2(need - take)
      add(m.month, own > 0 ? take * own : mvr)
    }
    if (need > 0.004) add(m.month, need * (own > 0 ? own : usual))
  }
  return out
}

/** The part of a loan payment that is the lender's profit. */
function financeCost(p, loans) {
  if (has(p.profit)) return num(p.profit)
  const l = loans.find(x => x.id === p.loan_id)
  const payable = num(l?.total_payable) || num(l?.amount)
  return payable > 0 ? num(p.amount) * Math.max(0, payable - num(l?.amount)) / payable : 0
}

/** Borrowed money the lender let go when a loan was settled for less. */
function letGo(l, pays, loans) {
  const mine = pays.filter(p => p.loan_id === l.id)
  const back = sum(mine, p => (has(p.principal) ? num(p.principal) : num(p.amount) - financeCost(p, loans)))
  return Math.max(0, round2(num(l.amount) - back))
}

/**
 * @param d     every row of { orders, products, expenses, loans, loanPays, cashMoves, campaigns, campaignMonths }
 * @param month 'YYYY-MM'
 */
function monthProfit(d, month) {
  const inM = v => String(v || '').startsWith(month)
  const costById = Object.fromEntries(d.products.map(p => [p.id, num(p.cost_price)]))
  const sold = d.orders.filter(o => isRevenue(o) && inM(o.order_date))
  const returned = d.orders.filter(o => isReturned(o) && inM(o.order_date))
  const costs = d.expenses.filter(e => inM(e.expense_date) && !PERSONAL_CATS.includes(norm(e.category))
    && !(AD_CATS.includes(e.category) && topupUsd(e)))         // these count as campaigns spend them
  const refunds = sum(costs.filter(e => RETURN_CATS.includes(norm(e.category))), e => e.amount)

  const revenue = sum(sold, netOf) + sum(returned, netOf) - refunds
  const goods = sum(sold, o => (o.unit_cost == null ? num(costById[o.product_id]) : num(o.unit_cost)) * num(o.qty))
  const running = sum(costs, e => e.amount) - refunds + num(campaignCosts(d.expenses, d.campaigns, d.campaignMonths)[month])
  const finance = sum(d.loanPays.filter(p => inM(p.paid_on)), p => financeCost(p, d.loans))
    - sum(d.loans.filter(l => l.status === 'closed' && inM(l.settled_on)), l => letGo(l, d.loanPays, d.loans))
  const cashDiff = sum(d.cashMoves.filter(m => m.kind === 'adjustment' && inM(m.occurred_on)), m => m.amount)
  return { sold, revenue, goods, gross: revenue - goods, running, finance, cashDiff, net: revenue - goods - running - finance + cashDiff }
}

module.exports = { monthProfit, netOf, isRevenue, isChargeLine, invoiceOf }
