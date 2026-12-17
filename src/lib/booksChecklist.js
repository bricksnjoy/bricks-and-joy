// The books checklist: gaps in the records that put the Accounting figures off.
//
// The statements only add up what's recorded, so each check here looks for one
// kind of missing or half-entered record, says what it does to the figures, and
// points to the page where it's fixed. Everything is worked out from data the
// Accounting page has already loaded — nothing is stored.
//
// level 'fix'  — the figures are wrong until it's done
// level 'tidy' — the figures are close, but an estimate or a loose end

import { netOf, isRevenue, costOfRow } from './money'
import { isTopup, topupInfo } from './adLedger'
import { sheetGroupOf } from './costCategories'
import { cashInHand, dayOf, isPaid } from './balanceSheet'

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const isoOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const monthOf = d => isoOf(d).slice(0, 7)
const addMonths = (m, n) => { const [y, mo] = m.split('-').map(Number); return monthOf(new Date(y, mo - 1 + n, 1)) }
const monthEnd = m => { const [y, mo] = m.split('-').map(Number); return isoOf(new Date(y, mo, 0)) }
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000)
const byDateDesc = (a, b) => String(b.date || '').localeCompare(String(a.date || ''))

// Order lines grouped into invoices, so one order shows once
function invoices(rows) {
  const m = new Map()
  rows.forEach(o => {
    const k = o.invoice_number || o.id
    const g = m.get(k) || { id: o.id, invoice: o.invoice_number || '', customer: o.customer_name || 'Walk-in', date: dayOf(o.order_date), amount: 0 }
    g.amount += netOf(o)
    m.set(k, g)
  })
  return [...m.values()].sort(byDateDesc)
}

/**
 * @param data   { orders, products, expenses, purchaseOrders, loans, loanPays,
 *                 cashMoves, reconciliations, campaigns, campaignMonths }
 * @param ledger the ad ledger (lib/adLedger buildLedger)
 * @param lock   { lockedThrough } from lib/periodLock
 * @param today  Date
 * @returns list of checks, each { id, level, ok, title, detail, page, pageLabel, rows, amount }
 */
export function buildChecklist(data, ledger, lock = {}, today = new Date()) {
  const {
    orders = [], products = [], expenses = [], purchaseOrders = [], loans = [], loanPays = [],
    cashMoves = [], reconciliations = [], campaigns = [], campaignMonths = [],
  } = data
  const todayIso = isoOf(today)
  const thisMonth = monthOf(today)
  const lastMonth = addMonths(thisMonth, -1)
  const fmtDay = iso => (iso ? new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—')
  const fmtMonth = m => new Date(m + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
  const checks = []
  const add = c => checks.push({ rows: [], amount: null, ...c })

  // ── Bank reconciled up to last month ──────────────────────────────────────
  const recs = reconciliations.filter(r => r.period_end && r.closing_balance != null && r.closing_balance !== '')
  const lastEnd = recs.map(r => dayOf(r.period_end)).sort().pop() || null
  const firstActivity = [...orders.map(o => dayOf(o.order_date)), ...expenses.map(e => dayOf(e.expense_date))].filter(Boolean).sort()[0]
  if (firstActivity && firstActivity <= monthEnd(lastMonth)) {
    const behind = []
    if (lastEnd) for (let m = addMonths(lastEnd.slice(0, 7), lastEnd >= monthEnd(lastEnd.slice(0, 7)) ? 1 : 0); m <= lastMonth; m = addMonths(m, 1)) behind.push(m)
    add({
      id: 'recon', level: 'fix', page: 'reconciliation', pageLabel: 'Reconciliation',
      ok: !!lastEnd && behind.length === 0,
      title: !lastEnd ? 'No bank reconciliation saved yet'
        : behind.length ? `Bank reconciled only up to ${fmtDay(lastEnd)}` : `Bank reconciled up to ${fmtDay(lastEnd)}`,
      detail: !lastEnd
        ? 'Without one, the Bank line is only money in minus money out from your records. Save a reconciliation with your statement\'s closing balance and Bank starts from the real figure.'
        : behind.length ? `Reconcile ${behind.map(fmtMonth).join(', ')} against your bank statement, so the Bank line starts from a recent real balance.`
          : 'The Bank line starts from your latest statement balance.',
    })
  }

  // ── Books closed up to the last reconciled month ──────────────────────────
  if (lastEnd) {
    const through = lock?.lockedThrough || null
    add({
      id: 'lock', level: 'tidy', page: 'reconciliation', pageLabel: 'Reconciliation',
      ok: !!through && through >= lastEnd,
      title: through && through >= lastEnd ? `Books closed up to ${fmtDay(through)}` : `Books not closed up to ${fmtDay(lastEnd)}`,
      detail: through && through >= lastEnd ? 'Nothing dated in a closed month can change by accident.'
        : `You've reconciled up to ${fmtDay(lastEnd)}${through ? ` but closed only up to ${fmtDay(through)}` : ''}. Use "Close up to this date" on the Reconciliation page so those months can't change by accident.`,
    })
  }

  // ── Cash drawer counted recently ──────────────────────────────────────────
  const usesCash = orders.some(o => /cash/i.test(o.payment_method || '') && isPaid(o))
    || expenses.some(e => (e.paid_from || 'bank') === 'cash') || cashMoves.length > 0
  if (usesCash) {
    const lastCount = cashMoves.filter(m => m.kind === 'count').map(m => dayOf(m.occurred_on)).sort().pop() || null
    const age = lastCount ? daysBetween(lastCount, todayIso) : null
    add({
      id: 'count', level: 'fix', page: 'cash', pageLabel: 'Cash in Hand',
      ok: age != null && age <= 35,
      title: !lastCount ? 'Cash drawer never counted' : age <= 35 ? `Cash drawer counted on ${fmtDay(lastCount)}` : `Cash drawer last counted ${age} days ago`,
      detail: age != null && age <= 35 ? 'Cash in hand is checked against a real count.'
        : 'Count the drawer and save it on the Cash in Hand page, so Cash in hand is what is really there. Count at least once a month.',
    })
    const drawer = cashInHand(data)
    if (drawer < -0.5) {
      add({
        id: 'drawer', level: 'fix', page: 'cash', pageLabel: 'Cash in Hand', ok: false, amount: drawer,
        title: 'The cash drawer shows less than nothing',
        detail: 'More cash went out than came in, which can\'t really happen. Usually a cash sale isn\'t marked paid in cash, cash you put in isn\'t recorded, or a bank cost is marked "Paid from cash".',
      })
    }
  }

  // ── Products with no cost price ───────────────────────────────────────────
  const costById = {}; products.forEach(p => { costById[p.id] = num(p.cost_price) })
  const sales = orders.filter(o => isRevenue(o) && o.product_id)
  const soldIds = new Set(sales.map(o => o.product_id))
  const noCost = products.filter(p => !p.discontinued && num(p.cost_price) <= 0 && (num(p.stock_qty) > 0 || soldIds.has(p.id)))
  const salesNoCost = sales.filter(o => costOfRow(o, costById) <= 0)
  add({
    id: 'cost', level: 'fix', page: 'inventory', pageLabel: 'Inventory',
    ok: noCost.length === 0 && salesNoCost.length === 0,
    title: noCost.length ? `${noCost.length} ${noCost.length === 1 ? 'product has' : 'products have'} no cost price`
      : salesNoCost.length ? `${salesNoCost.length} ${salesNoCost.length === 1 ? 'sale has' : 'sales have'} no cost` : 'Every product has a cost price',
    detail: noCost.length || salesNoCost.length
      ? `Stock value and cost of goods sold come from the cost price, so these count as free: profit on them looks like 100%.${salesNoCost.length ? ` ${salesNoCost.length} ${salesNoCost.length === 1 ? 'sale is' : 'sales are'} affected.` : ''} Add the cost price in Inventory.`
      : 'Stock value and cost of goods sold are complete.',
    rows: noCost.map(p => ({ label: p.name || 'Product', sub: `${num(p.stock_qty)} in stock${soldIds.has(p.id) ? ' · has sales' : ''}` })),
  })

  // ── Ad top-ups with no dollars recorded ───────────────────────────────────
  const tops = expenses.filter(isTopup)
  if (tops.length) {
    const noUsd = tops.filter(e => topupInfo(e).usd == null).map(e => ({ id: e.id, date: dayOf(e.expense_date), label: e.description || e.category, sub: `${e.category} · ${fmtDay(dayOf(e.expense_date))}`, amount: num(e.amount) })).sort(byDateDesc)
    add({
      id: 'topup', level: 'fix', page: 'ads', pageLabel: 'Ads & Campaigns',
      ok: noUsd.length === 0, amount: noUsd.length ? noUsd.reduce((s, r) => s + r.amount, 0) : null,
      title: noUsd.length ? `${noUsd.length} ad ${noUsd.length === 1 ? 'top-up has' : 'top-ups have'} no USD credited` : 'Every ad top-up has its dollars recorded',
      detail: noUsd.length
        ? 'Without the dollars the ad account received, a top-up can\'t be matched to the campaigns that spent it, so it counts as a cost the day it was paid. Edit each top-up in Ads & Campaigns and fill in USD credited.'
        : 'Top-ups are matched to campaigns, at the rate you actually paid.',
      rows: noUsd,
    })
  }

  // ── Campaign months with no spend entered ─────────────────────────────────
  const live = campaigns.filter(c => !['draft', 'planned'].includes(String(c.status || '').toLowerCase()) && c.start_date)
  if (live.length) {
    const entered = new Set(campaignMonths.filter(m => num(m.usd_spent) > 0).map(m => `${m.campaign_id}|${m.month}`))
    const missing = []
    live.forEach(c => {
      const from = dayOf(c.start_date).slice(0, 7)
      const endM = c.end_date ? dayOf(c.end_date).slice(0, 7) : lastMonth
      const to = endM < lastMonth ? endM : lastMonth      // the month in progress can wait
      const months = []
      for (let m = from; m && m <= to; m = addMonths(m, 1)) if (!entered.has(`${c.id}|${m}`)) months.push(m)
      if (months.length) missing.push({ id: c.id, date: from, label: c.name || 'Campaign', sub: `No spend for ${months.map(fmtMonth).join(', ')}`, n: months.length })
    })
    const n = missing.reduce((s, r) => s + r.n, 0)
    add({
      id: 'spend', level: 'fix', page: 'ads', pageLabel: 'Ads & Campaigns',
      ok: n === 0,
      title: n ? `${n} campaign ${n === 1 ? 'month has' : 'months have'} no spend entered` : 'Every campaign month has its spend entered',
      detail: n
        ? 'Advertising costs come from each campaign\'s USD spent per month. Until it\'s entered, that money sits under "Money in ad accounts" and never becomes a cost. Enter it in Ads & Campaigns (from Meta\'s billing or Ads Manager).'
        : 'Advertising counts in the month each campaign ran.',
      rows: missing.sort(byDateDesc),
    })
  }

  // ── Campaign spend no top-up paid for ─────────────────────────────────────
  const uncovered = (ledger?.pieces || []).filter(p => !p.topup_id)
  if (uncovered.length) {
    const name = Object.fromEntries(campaigns.map(c => [c.id, c.name]))
    const g = {}
    uncovered.forEach(p => {
      const k = `${p.campaign_id}|${p.month}`
      const r = g[k] || (g[k] = { date: p.month, label: name[p.campaign_id] || 'Campaign', usd: 0, amount: 0 })
      r.usd += p.usd; r.amount += p.mvr
    })
    const rows = Object.values(g).map(r => ({ ...r, sub: `${fmtMonth(r.date)} · $${r.usd.toFixed(2)} with no top-up` })).sort(byDateDesc)
    const usd = rows.reduce((s, r) => s + r.usd, 0)
    add({
      id: 'unmatched', level: 'fix', page: 'ads', pageLabel: 'Ads & Campaigns', ok: false,
      amount: rows.reduce((s, r) => s + r.amount, 0),
      title: `$${usd.toFixed(2)} of campaign spend has no top-up behind it`,
      detail: `Campaigns spent more than the top-ups recorded, so this is priced at your last top-up's rate (${num(ledger.fallbackRate).toFixed(2)} MVR per $) and shows on the Balance Sheet as owed. Add the missing top-up — with its USD credited — or check the ad account set on the campaign and top-up match.`,
      rows,
    })
  }

  // ── Costs filed under "Other" ─────────────────────────────────────────────
  const other = expenses.filter(e => sheetGroupOf(e.category) === 'other')
    .map(e => ({ id: e.id, expense: e, date: dayOf(e.expense_date), label: e.description || 'Cost', sub: `${e.category || 'No category'} · ${fmtDay(dayOf(e.expense_date))}`, amount: num(e.amount) }))
    .sort(byDateDesc)
  add({
    id: 'other', level: 'tidy', page: 'costs', pageLabel: 'Cost Management', refile: true,
    ok: other.length === 0, amount: other.length ? other.reduce((s, r) => s + r.amount, 0) : null,
    title: other.length ? `${other.length} ${other.length === 1 ? 'cost is' : 'costs are'} under "Other"` : 'No costs left under "Other"',
    detail: other.length ? 'Pick the right kind for each one below, so the Income Statement shows what the money went on.' : 'Every cost is filed under what it was for.',
    rows: other,
  })

  // ── Paid orders cancelled with no refund ──────────────────────────────────
  const cancelledPaid = invoices(orders.filter(o => o.status === 'cancelled' && isPaid(o) && !(num(o.refund_amount) > 0) && netOf(o) > 0))
  add({
    id: 'cancelled', level: 'fix', page: 'orders', pageLabel: 'Orders',
    ok: cancelledPaid.length === 0, amount: cancelledPaid.length ? cancelledPaid.reduce((s, r) => s + r.amount, 0) : null,
    title: cancelledPaid.length ? `${cancelledPaid.length} paid ${cancelledPaid.length === 1 ? 'order was' : 'orders were'} cancelled with no refund recorded` : 'No paid orders cancelled without a refund',
    detail: cancelledPaid.length
      ? 'The bank still counts the payment, but the sale isn\'t in your sales. If you gave the money back: set the order back to Delivered, then use Return with the refund amount. If you kept the money, the order shouldn\'t be cancelled.'
      : 'Every return is recorded with its refund.',
    rows: cancelledPaid.map(r => ({ ...r, label: r.invoice || 'Order', sub: `${r.customer} · ${fmtDay(r.date)}` })),
  })

  // ── Delivered long ago and still unpaid ───────────────────────────────────
  const owed = invoices(orders.filter(o => o.status === 'delivered' && !isPaid(o) && o.order_date && daysBetween(dayOf(o.order_date), todayIso) > 30))
  add({
    id: 'owed', level: 'fix', page: 'orders', pageLabel: 'Orders',
    ok: owed.length === 0, amount: owed.length ? owed.reduce((s, r) => s + r.amount, 0) : null,
    title: owed.length ? `${owed.length} ${owed.length === 1 ? 'order' : 'orders'} delivered over 30 days ago and still unpaid` : 'Nothing delivered over 30 days ago is still unpaid',
    detail: owed.length ? 'If the money came in, mark them paid (with the payment method) so Bank and Owed by customers are right. If not, it\'s time to chase them.' : 'Owed by customers is up to date.',
    rows: owed.map(r => ({ ...r, label: r.invoice || 'Order', sub: `${r.customer} · delivered order from ${fmtDay(r.date)}` })),
  })

  // ── Paid orders with no payment method ────────────────────────────────────
  const noMethod = invoices(orders.filter(o => isPaid(o) && o.status !== 'cancelled' && !String(o.payment_method || '').trim() && netOf(o) > 0))
  add({
    id: 'method', level: 'tidy', page: 'orders', pageLabel: 'Orders',
    ok: noMethod.length === 0, amount: noMethod.length ? noMethod.reduce((s, r) => s + r.amount, 0) : null,
    title: noMethod.length ? `${noMethod.length} paid ${noMethod.length === 1 ? 'order has' : 'orders have'} no payment method` : 'Every paid order says how it was paid',
    detail: noMethod.length ? 'These are counted as paid into the bank. If any were paid in cash, set the method to Cash so the drawer is right.' : 'Bank and cash in hand each get the right sales.',
    rows: noMethod.map(r => ({ ...r, label: r.invoice || 'Order', sub: `${r.customer} · ${fmtDay(r.date)}` })),
  })

  // ── Supplier orders not marked received ───────────────────────────────────
  const batches = new Map()
  purchaseOrders.forEach(po => {
    const k = po.batch_id || po.id
    if (!batches.has(k)) batches.set(k, [])
    batches.get(k).push(po)
  })
  const waiting = []
  batches.forEach(rows => {
    const a = rows.find(r => r.cost_type !== 'extra') || rows[0]
    const placed = dayOf(a.order_date)
    if (a.status === 'received' || a.status === 'cancelled' || !placed) return
    const age = daysBetween(placed, todayIso)
    if (age > 45) waiting.push({ id: a.id, date: placed, label: a.supplier_name || a.product_name || 'Supplier order', sub: `${rows.length} ${rows.length === 1 ? 'line' : 'lines'} · ordered ${fmtDay(placed)} (${age} days ago)`, amount: rows.reduce((s, r) => s + num(r.total_cost != null ? r.total_cost : num(r.qty) * num(r.unit_cost)), 0) })
  })
  add({
    id: 'received', level: 'tidy', page: 'purchase-orders', pageLabel: 'Batch Orders',
    ok: waiting.length === 0,
    title: waiting.length ? `${waiting.length} supplier ${waiting.length === 1 ? 'order' : 'orders'} placed over 45 days ago, not marked received` : 'No old supplier orders waiting to be received',
    detail: waiting.length ? 'If they\'ve arrived, mark them received in Batch Orders, so the stock counts and what you owe the supplier is right.' : 'Stock and supplier balances are up to date.',
    rows: waiting.sort(byDateDesc),
  })

  // ── Loans ─────────────────────────────────────────────────────────────────
  const owing = loans.filter(l => {
    const repaid = loanPays.filter(p => p.loan_id === l.id).reduce((s, p) => s + (p.principal != null && p.principal !== '' ? num(p.principal) : num(p.amount)), 0)
    return num(l.amount) - repaid > 0.5
  })
  if (owing.length) {
    const noPlan = owing.filter(l => !(num(l.monthly_payment) > 0) && !(num(l.tenure_months) > 0))
    add({
      id: 'loanplan', level: 'tidy', page: 'loans', pageLabel: 'Loans',
      ok: noPlan.length === 0,
      title: noPlan.length ? `${noPlan.length} ${noPlan.length === 1 ? 'loan has' : 'loans have'} no monthly payment set` : 'Every loan has its monthly payment',
      detail: noPlan.length ? 'Without it the whole loan counts as due within a year on the Balance Sheet. Add the monthly payment (and any grace months) in Loans.' : 'Loans are split into this year and later.',
      rows: noPlan.map(l => ({ id: l.id, label: l.lender || 'Loan', sub: l.reference || '', amount: num(l.amount) })),
    })
  }
  const noSplit = loanPays.filter(p => (p.principal == null || p.principal === '') && (p.profit == null || p.profit === ''))
  if (noSplit.length) {
    const lender = Object.fromEntries(loans.map(l => [l.id, l.lender]))
    add({
      id: 'loansplit', level: 'tidy', page: 'loans', pageLabel: 'Loans', ok: false,
      title: `${noSplit.length} loan ${noSplit.length === 1 ? 'repayment has' : 'repayments have'} no principal/profit split`,
      detail: 'The profit part is estimated from the loan\'s total. Add the split from the bank\'s schedule for the exact loan profit.',
      rows: noSplit.map(p => ({ id: p.id, date: dayOf(p.paid_on), label: lender[p.loan_id] || 'Loan', sub: fmtDay(dayOf(p.paid_on)), amount: num(p.amount) })).sort(byDateDesc),
    })
  }

  // ── Dollar costs with no bank rate ────────────────────────────────────────
  const noRate = expenses.filter(e => !isTopup(e) && e.currency === 'USD' && !(num(e.fx_rate) > 0))
  if (noRate.length) {
    add({
      id: 'fx', level: 'tidy', page: 'costs', pageLabel: 'Cost Management', ok: false,
      title: `${noRate.length} dollar ${noRate.length === 1 ? 'cost has' : 'costs have'} no bank rate`,
      detail: 'They\'re counted at your usual rate. Edit each one in Cost Management and enter the rate the bank charged, or the MVR that left the bank.',
      rows: noRate.map(e => ({ id: e.id, date: dayOf(e.expense_date), label: e.description || e.category, sub: `$${num(e.usd_amount).toFixed(2)} · ${fmtDay(dayOf(e.expense_date))}`, amount: num(e.amount) })).sort(byDateDesc),
    })
  }

  // To-do first (fixes before tidying), then what's done
  const rank = c => (c.ok ? 2 : c.level === 'fix' ? 0 : 1)
  return checks.sort((a, b) => rank(a) - rank(b))
}
