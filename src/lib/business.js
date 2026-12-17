import * as XLSX from 'xlsx'
import { supabase } from './supabase'
import { localToday } from './dates'
import { netOf, isRevenue, costOfRow } from './money'
import { buildLedger, isTopup, topupInfo } from './adLedger'
import { SHEET_GROUPS, sheetGroupOf } from './costCategories'

export const AD_CATS = ['Meta Ads', 'Promotions', 'Sponsorship']
export const OPEN_KEY = 'bnj_opening_balance'
export const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n }
export const monthLabel = m => new Date(m + '-01T00:00:00').toLocaleDateString('en', { month: 'short', year: '2-digit' })
export const getOpening = () => { try { return parseFloat(localStorage.getItem(OPEN_KEY)) || 0 } catch { return 0 } }
export const setOpening = v => { try { localStorage.setItem(OPEN_KEY, String(v)) } catch {} }

// Load everything the business reports need, in one shot.
export async function loadBusinessData() {
  const [o, p, e, po, l, lp, ac, am] = await Promise.all([
    supabase.from('orders').select('*'),
    supabase.from('products').select('id, name, category, cost_price, sell_price, stock_qty, discontinued'),
    supabase.from('expenses').select('*'),
    supabase.from('purchase_orders').select('*'),
    supabase.from('loans').select('*').order('taken_on', { ascending: false }),
    supabase.from('loan_payments').select('*'),
    supabase.from('ad_campaigns').select('*'),
    supabase.from('ad_campaign_months').select('*'),
  ])
  return {
    orders: o.data || [], products: p.data || [], expenses: e.data || [], purchases: po.data || [], loans: l.data || [], loanPays: lp.data || [],
    campaigns: ac.data || [], campaignMonths: am.data || [],
  }
}

// Pure computation from the raw data.
export function computeBusiness(data) {
  const { orders, products, expenses, purchases, loans, loanPays } = data
  const costOf = {}; products.forEach(p => { costOf[p.id] = num(p.cost_price) })
  // Money earned, on the same rule the Income Statement uses. This counted every
  // order that had not been cancelled, so an order still sitting "under review"
  // — unpaid, possibly about to be cancelled — was already being reported as
  // revenue, and the two tabs of the Profit & Loss page never agreed.
  const liveOrders = orders.filter(isRevenue)

  // monthly
  const keys = new Set()
  liveOrders.forEach(o => o.order_date && keys.add(o.order_date.slice(0, 7)))
  expenses.forEach(e => e.expense_date && keys.add(e.expense_date.slice(0, 7)))
  loanPays.forEach(lp => lp.paid_on && keys.add(lp.paid_on.slice(0, 7)))
  const monthly = [...keys].sort().map(m => {
    const mo = liveOrders.filter(o => (o.order_date || '').startsWith(m))
    const invoices = new Set(mo.map(o => o.invoice_number || o.id))
    const revenue = mo.reduce((s, o) => s + netOf(o), 0)
    const cogs = mo.reduce((s, o) => s + costOfRow(o, costOf), 0)
    const exps = expenses.filter(e => (e.expense_date || '').startsWith(m))
    const ad = exps.filter(e => AD_CATS.includes(e.category)).reduce((s, e) => s + num(e.amount), 0)
    const other = exps.filter(e => !AD_CATS.includes(e.category)).reduce((s, e) => s + num(e.amount), 0)
    const loan = loanPays.filter(lp => (lp.paid_on || '').startsWith(m)).reduce((s, lp) => s + num(lp.amount), 0)
    const totalExp = cogs + ad + other + loan
    return { m, orders: invoices.size, revenue, cogs, ad, other, loan, totalExp, profit: revenue - totalExp }
  })
  const totals = monthly.reduce((t, r) => ({
    orders: t.orders + r.orders, revenue: t.revenue + r.revenue, cogs: t.cogs + r.cogs, ad: t.ad + r.ad,
    other: t.other + r.other, loan: t.loan + r.loan, totalExp: t.totalExp + r.totalExp, profit: t.profit + r.profit,
  }), { orders: 0, revenue: 0, cogs: 0, ad: 0, other: 0, loan: 0, totalExp: 0, profit: 0 })

  // inventory
  const closing = products.filter(p => !p.discontinued).reduce((s, p) => s + num(p.cost_price) * (parseInt(p.stock_qty) || 0), 0)
  const purchasesVal = purchases.reduce((s, po) => s + num(po.total_cost || (num(po.unit_cost) * (parseInt(po.qty) || 0))), 0)
  const openingInv = closing + totals.cogs - purchasesVal
  const avg = (openingInv + closing) / 2
  const turn = avg > 0 ? totals.cogs / avg : 0
  const inventory = { closing, purchasesVal, cogs: totals.cogs, openingInv, turn, days: turn > 0 ? 365 / turn : 0 }

  // advertising
  const adMap = {}
  expenses.filter(e => AD_CATS.includes(e.category)).forEach(e => { adMap[e.category] = (adMap[e.category] || 0) + num(e.amount) })
  const adBreakdown = Object.entries(adMap).sort((a, b) => b[1] - a[1])

  // product analysis
  const sold = {}
  liveOrders.forEach(o => {
    if (!o.product_id) return
    if (!sold[o.product_id]) sold[o.product_id] = { soldQty: 0, revenue: 0, cost: 0 }
    sold[o.product_id].soldQty += parseInt(o.qty) || 0
    sold[o.product_id].revenue += netOf(o)
    sold[o.product_id].cost += costOfRow(o, costOf)      // what those sales cost, on the day
  })
  const productAnalysis = products.map(p => {
    const s = sold[p.id] || { soldQty: 0, revenue: 0, cost: 0 }
    const unitCost = num(p.cost_price)
    const stock = parseInt(p.stock_qty) || 0
    // Stock still on the shelf is valued at what it would cost to replace;
    // stock already sold at what it actually cost when it went out.
    const spent = s.cost + unitCost * stock
    const cogs = s.cost
    const profit = s.revenue - cogs
    const covered = spent > 0 ? s.revenue >= spent : s.revenue > 0
    return { id: p.id, name: p.name, category: p.category || '—', soldQty: s.soldQty, stock, revenue: s.revenue, unitCost, spent, cogs, profit, covered }
  }).filter(r => r.soldQty > 0 || r.stock > 0).sort((a, b) => b.revenue - a.revenue)

  const catMap = {}
  productAnalysis.forEach(r => {
    if (!catMap[r.category]) catMap[r.category] = { category: r.category, spent: 0, revenue: 0, profit: 0, items: 0 }
    const c = catMap[r.category]; c.spent += r.spent; c.revenue += r.revenue; c.profit += r.profit; c.items += 1
  })
  const categorySummary = Object.values(catMap).map(c => ({ ...c, covered: c.revenue >= c.spent })).sort((a, b) => b.revenue - a.revenue)

  // loans — what is owed is the total payable (principal + profit), not just the
  // amount borrowed, so the remaining figure matches the repayment schedule
  const loanRows = loans.map(l => {
    const paid = loanPays.filter(lp => lp.loan_id === l.id).reduce((s, lp) => s + num(lp.amount), 0)
    const payable = num(l.total_payable) || num(l.amount)
    return { ...l, payable, profitCost: Math.max(0, payable - num(l.amount)), paid, remaining: Math.max(0, payable - paid) }
  })

  return { monthly, totals, inventory, adBreakdown, productAnalysis, categorySummary, loanRows }
}

// ── Excel export — one workbook with a sheet per section ──────────────────────────
export function exportBusinessExcel(data, opening = getOpening()) {
  const c = computeBusiness(data)
  const r2 = n => Math.round(num(n) * 100) / 100
  const wb = XLSX.utils.book_new()

  const perf = [['Month', 'Orders', 'Revenue', 'Cost of sales', 'Advertising', 'Other costs', 'Loan', 'Total exp', 'Profit']]
  c.monthly.forEach(r => perf.push([monthLabel(r.m), r.orders, r2(r.revenue), r2(r.cogs), r2(r.ad), r2(r.other), r2(r.loan), r2(r.totalExp), r2(r.profit)]))
  perf.push(['Total', c.totals.orders, r2(c.totals.revenue), r2(c.totals.cogs), r2(c.totals.ad), r2(c.totals.other), r2(c.totals.loan), r2(c.totals.totalExp), r2(c.totals.profit)])
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(perf), 'Monthly Performance')

  const closing = opening + c.totals.revenue - c.totals.totalExp
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Cashflow', 'MVR'], ['Opening balance at bank', r2(opening)], ['Total revenue (cash in)', r2(c.totals.revenue)],
    ['Total expenses (cash out)', r2(c.totals.totalExp)], ['Closing balance at bank', r2(closing)],
  ]), 'Cashflow')

  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Inventory', 'Value'], ['Opening inventory value', r2(c.inventory.openingInv)], ['Purchases during period', r2(c.inventory.purchasesVal)],
    ['Cost of goods sold', r2(c.inventory.cogs)], ['Closing inventory value', r2(c.inventory.closing)],
    ['Stock turn', r2(c.inventory.turn) + '×'], ['How long to sell (days)', Math.round(c.inventory.days)],
  ]), 'Inventory')

  const adv = [['Advertising platform / category', 'Spent']]
  c.adBreakdown.forEach(([cat, amt]) => adv.push([cat, r2(amt)]))
  adv.push(['Total', r2(c.totals.ad)])
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(adv), 'Advertising')

  const loanRows = [['Lender', 'Used for', 'Received', 'Tenure', 'Grace', 'Rate %', 'Amount', 'Payable', 'Profit cost', 'Monthly', 'Paid', 'Left']]
  c.loanRows.forEach(l => loanRows.push([
    l.lender || '', l.purpose || '', l.received_date || l.taken_on || '',
    l.tenure_months || '', l.grace_months || 0, num(l.profit_rate),
    r2(l.amount), r2(l.payable), r2(l.profitCost), r2(l.monthly_payment), r2(l.paid), r2(l.remaining),
  ]))
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(loanRows), 'Loans')

  const prod = [['Product', 'Category', 'Sold', 'In stock', 'Spent on stock', 'Revenue', 'Profit', 'Cost covered?']]
  c.productAnalysis.forEach(r => prod.push([r.name, r.category, r.soldQty, r.stock, r2(r.spent), r2(r.revenue), r2(r.profit), r.covered ? 'Yes' : 'Not yet']))
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(prod), 'Products')

  const cat = [['Category', 'Products', 'Spent on stock', 'Revenue', 'Profit', 'Cost covered?']]
  c.categorySummary.forEach(r => cat.push([r.category, r.items, r2(r.spent), r2(r.revenue), r2(r.profit), r.covered ? 'Yes' : 'Not yet']))
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(cat), 'Categories')

  const today = localToday()
  XLSX.writeFile(wb, `bricks-and-joy-business-sheet-${today}.xlsx`)
}

// ── One-page "Business Summary" laid out like the owner's spreadsheet ─────────────
// Columns of a month that hold money, in the order they show: Cost of sales +
// delivery, Advertise, then a column per kind of cost that has been used, Other,
// Loan and Personal use.
export const FIXED_BEFORE = [['cos', 'Cost of sales + delivery'], ['ad', 'Advertise']]
export const FIXED_AFTER = [['other', 'Other costs'], ['loan', 'Loan'], ['personal', 'Personal use']]
const EXP_KEYS = ['cos', 'ad', ...SHEET_GROUPS.map(g => g.key), 'other', 'loan', 'personal']
const zeroRow = () => Object.fromEntries(EXP_KEYS.map(k => [k, 0]))

// Pure computation behind both the on-screen Business Sheet and the Excel export, so
// the two can never drift apart.
//
// Advertising counts in the month a campaign spent it (Ads & Campaigns), at the
// rate of the top-up that paid for it. A top-up is only money moved into the ad
// account, changed to dollars: until a campaign uses it, it is not a cost. A
// top-up that doesn't say how many dollars it bought can't be matched to a
// campaign, so it counts in the month it was paid.
//
// @param rate the owner's dollar rate (MVR per USD), used for "paid above your rate"
export function computeSummary(data, opening = getOpening(), rate = 15.42) {
  const { orders, products, expenses, purchases, loanPays, campaigns = [], campaignMonths = [] } = data
  const costOf = {}; products.forEach(p => { costOf[p.id] = num(p.cost_price) })
  const liveOrders = orders.filter(o => o.status !== 'cancelled')

  const ledger = buildLedger({ expenses, campaigns, months: campaignMonths })
  const campName = Object.fromEntries(campaigns.map(c => [c.id, c.name]))
  const adByMonth = {}
  ledger.pieces.forEach(p => { adByMonth[p.month] = (adByMonth[p.month] || 0) + p.mvr })

  // Every cost, tagged with the column it adds into, so a figure can be opened up
  const entries = expenses.map(e => {
    let col = sheetGroupOf(e.category)
    if (col === 'topup') col = topupInfo(e).usd == null ? 'ad' : null   // known-dollar top-ups count through campaigns
    return { ...e, col, m: (e.expense_date || '').slice(0, 7) }
  })

  const keys = new Set()
  liveOrders.forEach(o => o.order_date && keys.add(o.order_date.slice(0, 7)))
  expenses.forEach(e => e.expense_date && keys.add(e.expense_date.slice(0, 7)))
  loanPays.forEach(lp => lp.paid_on && keys.add(lp.paid_on.slice(0, 7)))
  Object.keys(adByMonth).forEach(m => keys.add(m))
  const months = [...keys].sort().map(m => {
    const mo = liveOrders.filter(o => (o.order_date || '').startsWith(m))
    const orderCount = new Set(mo.map(o => o.invoice_number || o.id)).size
    const revenue = mo.reduce((s, o) => s + netOf(o), 0)
    const cogs = mo.reduce((s, o) => s + costOfRow(o, costOf), 0)
    const row = zeroRow()
    row.cos = cogs
    row.ad = adByMonth[m] || 0
    entries.forEach(e => { if (e.col && e.m === m) row[e.col] += num(e.amount) })
    row.loan = loanPays.filter(lp => (lp.paid_on || '').startsWith(m)).reduce((s, lp) => s + num(lp.amount), 0)
    const totalExp = EXP_KEYS.reduce((s, k) => s + row[k], 0)
    return { m, orderCount, revenue, ...row, totalExp, profit: revenue - totalExp }
  })
  const T = months.reduce((t, r) => {
    const out = { orderCount: t.orderCount + r.orderCount, revenue: t.revenue + r.revenue, totalExp: t.totalExp + r.totalExp, profit: t.profit + r.profit }
    EXP_KEYS.forEach(k => { out[k] = t[k] + r[k] })
    return out
  }, { orderCount: 0, revenue: 0, totalExp: 0, profit: 0, ...zeroRow() })
  // The kinds of cost that have anything in them get a column of their own
  const groups = SHEET_GROUPS.filter(g => months.some(r => Math.abs(r[g.key]) > 0.004)).map(g => [g.key, g.label])
  const columns = [...FIXED_BEFORE, ...groups, ...FIXED_AFTER]

  // Campaign spend per month, for opening up the Advertise figure
  const adPieces = ledger.pieces.map(p => ({ ...p, name: campName[p.campaign_id] || 'Campaign' }))

  // ── Money changed to dollars ──
  // What went into the ad accounts, what campaigns have used, what is still
  // there, and what the dollars cost above the owner's own rate. MVR that sits in
  // an ad account has left the bank but isn't a cost yet.
  const known = ledger.topups.filter(t => t.usd != null)
  const covered = ledger.pieces.filter(p => p.topup_id)
  const uncovered = ledger.pieces.filter(p => !p.topup_id)
  const usdCosts = expenses.filter(e => !isTopup(e) && e.currency === 'USD' && num(e.usd_amount) > 0)
  const sum = (a, f) => a.reduce((s, x) => s + num(f(x)), 0)
  const dollars = {
    rate,
    topupMvr: sum(known, t => t.mvrPaid), topupUsd: sum(known, t => t.usd), topupCount: known.length,
    usedUsd: sum(covered, p => p.usd), usedMvr: sum(covered, p => p.mvr),
    heldUsd: sum(known, t => t.usdLeft), heldMvr: sum(known, t => t.mvrLeft),
    uncoveredUsd: sum(uncovered, p => p.usd), uncoveredMvr: sum(uncovered, p => p.mvr), fallbackRate: ledger.fallbackRate,
    noUsdCount: ledger.topups.length - known.length, noUsdMvr: sum(ledger.topups.filter(t => t.usd == null), t => t.mvrPaid),
    costUsd: sum(usdCosts, e => e.usd_amount), costMvr: sum(usdCosts, e => e.amount), costCount: usdCosts.length,
  }
  dollars.extra = (dollars.topupMvr + dollars.costMvr) - (dollars.topupUsd + dollars.costUsd) * rate
  // Ad money paid out of the bank but not yet a cost (or, when negative,
  // campaign spend with no top-up recorded behind it)
  dollars.adTiming = dollars.topupMvr - sum(ledger.pieces, p => p.mvr)

  // Advertising, split by sales channel — orders and revenue come straight from the
  // orders; ad spend can't be attributed per channel, so it sits only in the total.
  const chan = {}
  liveOrders.forEach(o => {
    const name = (o.channel || 'Other').trim() || 'Other'
    if (!chan[name]) chan[name] = { channel: name, invoices: new Set(), revenue: 0 }
    chan[name].invoices.add(o.invoice_number || o.id)
    chan[name].revenue += netOf(o)
  })
  const channels = Object.values(chan)
    .map(c => ({ channel: c.channel, orders: c.invoices.size, revenue: c.revenue }))
    .sort((a, b) => b.revenue - a.revenue)

  // inventory
  const soldQty = liveOrders.reduce((s, o) => s + (parseInt(o.qty) || 0), 0)
  const cogsTotal = liveOrders.reduce((s, o) => s + costOfRow(o, costOf), 0)
  const closing = products.filter(p => !p.discontinued).reduce((s, p) => s + num(p.cost_price) * (parseInt(p.stock_qty) || 0), 0)
  const closingQty = products.filter(p => !p.discontinued).reduce((s, p) => s + (parseInt(p.stock_qty) || 0), 0)
  const purchasesVal = purchases.reduce((s, po) => s + num(po.total_cost || (num(po.unit_cost) * (parseInt(po.qty) || 0))), 0)
  const purchasedQty = purchases.reduce((s, po) => s + (parseInt(po.qty) || 0), 0)
  const openingInv = closing + cogsTotal - purchasesVal
  const avg = (openingInv + closing) / 2
  const turn = avg > 0 ? cogsTotal / avg : 0
  const days = turn > 0 ? 365 / turn : 0
  // Top-ups left the bank when paid, whatever month a campaign used them in
  const closingBank = opening + T.revenue - T.totalExp - dollars.adTiming

  return {
    months, T, columns, entries, adPieces, dollars, channels, opening, closingBank,
    inventory: { soldQty, cogsTotal, closing, closingQty, purchasesVal, purchasedQty, openingInv, turn, days },
  }
}

export async function exportBusinessSummary(data, opening = getOpening(), rate = 15.42) {
  if (!data) data = await loadBusinessData()
  const r2 = n => Math.round(num(n) * 100) / 100
  const s = computeSummary(data, opening, rate)
  const { months, T, channels, columns, dollars: d } = s
  const { soldQty, cogsTotal, closing, closingQty, purchasesVal, purchasedQty, openingInv, turn, days } = s.inventory
  const closingBank = s.closingBank

  const B = '' // blank cell
  const rows = []
  rows.push(['Last Year Performance'])
  rows.push(['Month', 'No. of Orders', 'Revenue', ...columns.map(([, l]) => l), 'Total Exp', 'Profit'])
  months.forEach(r => rows.push([monthLabel(r.m), r.orderCount, r2(r.revenue), ...columns.map(([k]) => r2(r[k])), r2(r.totalExp), r2(r.profit)]))
  rows.push(['Total', T.orderCount, r2(T.revenue), ...columns.map(([k]) => r2(T[k])), r2(T.totalExp), r2(T.profit)])
  rows.push(['Advertise is counted in the month a campaign ran, at the rate of the top-up that paid for it.'])
  rows.push([])
  rows.push(['Advertising platforms spent', 'order', 'spent for Adv', 'Revenue'])
  if (channels.length) channels.forEach(ch => rows.push([ch.channel, ch.orders, B, r2(ch.revenue)]))
  else { rows.push(['Instagram', B, B, B]); rows.push(['TikTok', B, B, B]); rows.push(['Facebook', B, B, B]) }
  rows.push(['Total', T.orderCount, r2(T.ad), r2(T.revenue)])
  rows.push([])
  rows.push(['Cashflow', 'MVR'])
  rows.push(['Opening Balance at Bank', r2(opening)])
  rows.push(['Total Revenue (Cash Received)', r2(T.revenue)])
  rows.push(['Total Expenses (Cash Out)', r2(T.totalExp)])
  if (Math.abs(d.adTiming) > 0.004) rows.push([d.adTiming > 0 ? 'Changed to USD, still in ad accounts' : 'Campaign spend with no top-up recorded', r2(-d.adTiming)])
  rows.push(['Closing Balance at Bank', r2(closingBank)])
  rows.push([])
  rows.push(['Money changed to dollars', 'USD', 'MVR'])
  rows.push(['Topped up into ad accounts', r2(d.topupUsd), r2(d.topupMvr)])
  rows.push(['Used by campaigns', r2(d.usedUsd), r2(d.usedMvr)])
  rows.push(['Still in ad accounts', r2(d.heldUsd), r2(d.heldMvr)])
  if (d.costCount) rows.push(['Other costs paid in dollars', r2(d.costUsd), r2(d.costMvr)])
  rows.push([`Paid ${d.extra >= 0 ? 'above' : 'below'} your rate (${rate} MVR/$)`, B, r2(Math.abs(d.extra))])
  rows.push([])
  rows.push(['Inventory', 'qty', 'Value'])
  rows.push(['Opening Inventory Value', B, r2(openingInv)])
  rows.push(['Purchases During year (Additions to stock)', purchasedQty, r2(purchasesVal)])
  rows.push(['Cost of goods sold (Sold Qty)', soldQty, r2(cogsTotal)])
  rows.push(['Closing Inventory Value', closingQty, r2(closing)])
  rows.push(['Check Stock Turn', r2(turn) + 'x', B])
  rows.push(['How long Inventory takes to sell? (days)', Math.round(days) + ' days', B])
  rows.push([])
  rows.push(['New Shipment Details', 'USD', 'MVR'])
  for (let i = 0; i < 6; i++) rows.push([B, B, B])
  rows.push(['Total', B, B])
  rows.push([])
  rows.push(['Sales Forecast Next 6 months (Payback)', B, 'MVR'])
  rows.push(['Revenue', B, B]); rows.push(['Cost', B, B]); rows.push(['Exp', B, B])
  rows.push(['Net Profit', B, B]); rows.push(['Payback Period (months)', B, B])

  const ws = XLSX.utils.aoa_to_sheet(rows)
  ws['!cols'] = [{ wch: 34 }, { wch: 13 }, { wch: 16 }, { wch: 20 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 13 }, { wch: 13 }]
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Business Summary')
  const today = localToday()
  XLSX.writeFile(wb, `bricks-and-joy-business-summary-${today}.xlsx`)
}
