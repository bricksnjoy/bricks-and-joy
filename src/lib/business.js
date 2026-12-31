import { supabase } from './supabase'
import { localToday } from './dates'
import { netOf, isRevenue, isReturned, costOfRow } from './money'
import { buildLedger, isTopup, topupInfo } from './adLedger'
import { SHEET_GROUPS, sheetGroupOf } from './costCategories'
import { loanState } from './loans'
import { earlyGaps } from './statements'
import { loadEarly } from './earlyMonths'
import { saveWorkbook, business } from './docs/make'
import { sectionSheet } from './docs/sections'
import { colName } from './docs/workbook'
import { fileName, shortDay } from './docs/reports'

export const AD_CATS = ['Meta Ads', 'Promotions', 'Sponsorship']
export const OPEN_KEY = 'bnj_opening_balance'
export const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n }
export const monthLabel = m => new Date(m + '-01T00:00:00').toLocaleDateString('en', { month: 'short', year: '2-digit' })
export const getOpening = () => { try { return parseFloat(localStorage.getItem(OPEN_KEY)) || 0 } catch { return 0 } }
export const setOpening = v => { try { localStorage.setItem(OPEN_KEY, String(v)) } catch {} }

// Load everything the business reports need, in one shot.
export async function loadBusinessData() {
  const [o, p, e, po, l, lp, ac, am, early] = await Promise.all([
    supabase.from('orders').select('*'),
    supabase.from('products').select('id, name, category, cost_price, sell_price, stock_qty, discontinued'),
    supabase.from('expenses').select('*'),
    supabase.from('purchase_orders').select('*'),
    supabase.from('loans').select('*').order('taken_on', { ascending: false }),
    supabase.from('loan_payments').select('*'),
    supabase.from('ad_campaigns').select('*'),
    supabase.from('ad_campaign_months').select('*'),
    loadEarly(),
  ])
  return {
    early, orders: o.data || [], products: p.data || [], expenses: e.data || [], purchases: po.data || [], loans: l.data || [], loanPays: lp.data || [],
    campaigns: ac.data || [], campaignMonths: am.data || [],
  }
}

// The months before the back office, by month
const NO_EARLY = { orders: 0, revenue: 0, cos: 0, ad: 0, other: 0 }
const earlyOf = data => Object.fromEntries(earlyGaps(data).map(g => [g.month, g]))

// Pure computation from the raw data.
export function computeBusiness(data) {
  const { orders, products, expenses, purchases, loans, loanPays } = data
  const costOf = {}; products.forEach(p => { costOf[p.id] = num(p.cost_price) })
  // Money earned, on the same rule the Income Statement uses. This counted every
  // order that had not been cancelled, so an order still sitting "under review"
  // — unpaid, possibly about to be cancelled — was already being reported as
  // revenue, and the two tabs of the Profit & Loss page never agreed.
  const liveOrders = orders.filter(isRevenue)
  // With what was sold and brought back: its refund is among the costs below
  const soldOrders = orders.filter(o => isRevenue(o) || isReturned(o))

  // monthly
  const keys = new Set()
  soldOrders.forEach(o => o.order_date && keys.add(o.order_date.slice(0, 7)))
  expenses.forEach(e => e.expense_date && keys.add(e.expense_date.slice(0, 7)))
  loanPays.forEach(lp => lp.paid_on && keys.add(lp.paid_on.slice(0, 7)))
  const early = earlyOf(data)      // months the owner's sheet covers
  Object.keys(early).forEach(m => keys.add(m))
  const monthly = [...keys].sort().map(m => {
    const add = early[m] || NO_EARLY
    const mo = liveOrders.filter(o => (o.order_date || '').startsWith(m))
    const sold = soldOrders.filter(o => (o.order_date || '').startsWith(m))
    const invoices = new Set(sold.map(o => o.invoice_number || o.id))
    const revenue = sold.reduce((s, o) => s + netOf(o), 0) + add.revenue
    const cogs = mo.reduce((s, o) => s + costOfRow(o, costOf), 0) + add.cos
    const exps = expenses.filter(e => (e.expense_date || '').startsWith(m))
    const ad = exps.filter(e => AD_CATS.includes(e.category)).reduce((s, e) => s + num(e.amount), 0) + add.ad
    const other = exps.filter(e => !AD_CATS.includes(e.category)).reduce((s, e) => s + num(e.amount), 0) + add.other
    const loan = loanPays.filter(lp => (lp.paid_on || '').startsWith(m)).reduce((s, lp) => s + num(lp.amount), 0)
    const totalExp = cogs + ad + other + loan
    return { m, orders: invoices.size + add.orders, revenue, cogs, ad, other, loan, totalExp, profit: revenue - totalExp }
  })
  const totals = monthly.reduce((t, r) => ({
    orders: t.orders + r.orders, revenue: t.revenue + r.revenue, cogs: t.cogs + r.cogs, ad: t.ad + r.ad,
    other: t.other + r.other, loan: t.loan + r.loan, totalExp: t.totalExp + r.totalExp, profit: t.profit + r.profit,
  }), { orders: 0, revenue: 0, cogs: 0, ad: 0, other: 0, loan: 0, totalExp: 0, profit: 0 })

  // inventory
  const closing = products.filter(p => !p.discontinued).reduce((s, p) => s + num(p.cost_price) * (parseInt(p.stock_qty) || 0), 0)
  const purchasesVal = purchases.reduce((s, po) => s + num(po.total_cost || (num(po.unit_cost) * (parseInt(po.qty) || 0))), 0)
  // Only goods the records know: the early months say nothing about stock
  const soldCost = totals.cogs - Object.values(early).reduce((s, g) => s + g.cos, 0)
  const openingInv = closing + soldCost - purchasesVal
  const avg = (openingInv + closing) / 2
  const turn = avg > 0 ? soldCost / avg : 0
  const inventory = { closing, purchasesVal, cogs: soldCost, openingInv, turn, days: turn > 0 ? 365 / turn : 0 }

  // advertising
  const adMap = {}
  expenses.filter(e => AD_CATS.includes(e.category)).forEach(e => { adMap[e.category] = (adMap[e.category] || 0) + num(e.amount) })
  const earlyAd = Object.values(early).reduce((s, g) => s + g.ad, 0)
  if (earlyAd > 0) adMap['Before the back office'] = earlyAd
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

  // loans — total and remaining include their profit, as the Loans page shows them
  const loanRows = loans.map(l => {
    const st = loanState(l, loanPays.filter(lp => lp.loan_id === l.id))
    return { ...l, payable: st.total, profitCost: st.cost, paid: st.paid, remaining: st.left }
  })

  return { monthly, totals, inventory, adBreakdown, productAnalysis, categorySummary, loanRows }
}

// ── Excel export — one workbook with a sheet per section ──────────────────────────
const MONEY = label => ({ label, type: 'money' })
const COUNT = label => ({ label, type: 'int' })
const TEXT = label => ({ label, type: 'text' })

export function exportBusinessExcel(data, opening = getOpening()) {
  const c = computeBusiness(data)
  const closing = opening + c.totals.revenue - c.totals.totalExp
  const sheet = (name, title, widths, section) => ({ name, title, period: 'All time', widths, sections: [section] })
  const sheets = [
    sheet('Monthly Performance', 'Monthly Performance', [16, 11, 16, 16, 15, 15, 14, 16, 16], {
      columns: [TEXT('Month'), COUNT('Orders'), MONEY('Revenue'), MONEY('Cost of sales'), MONEY('Advertising'), MONEY('Other costs'), MONEY('Loan'), MONEY('Total expenses'), MONEY('Profit')],
      rows: c.monthly.map(r => [monthLabel(r.m), r.orders, r.revenue, r.cogs, r.ad, r.other, r.loan, { v: r.totalExp, f: a => `SUM(D${a.row}:G${a.row})` }, { v: r.profit, f: a => `C${a.row}-H${a.row}` }]),
      total: ['Total', 'sum', 'sum', 'sum', 'sum', 'sum', 'sum', 'sum', 'sum'],
    }),
    sheet('Cashflow', 'Cashflow', [44, 20], {
      columns: [TEXT('Cashflow'), MONEY('MVR')],
      rows: [['Opening balance at bank', opening], ['Total revenue (cash in)', c.totals.revenue], ['Total expenses (cash out)', c.totals.totalExp]],
      total: ['Closing balance at bank', { v: closing, f: a => `B${a.first}+B${a.first + 1}-B${a.first + 2}` }],
    }),
    sheet('Inventory', 'Inventory', [44, 20], {
      columns: [TEXT('Inventory'), MONEY('Value')],
      rows: [['Opening inventory value', c.inventory.openingInv], ['Purchases during period', c.inventory.purchasesVal], ['Cost of goods sold', c.inventory.cogs], ['Closing inventory value', c.inventory.closing],
        ['Stock turn', { v: c.inventory.turn, type: 'times' }], ['How long to sell', { v: Math.round(c.inventory.days), type: 'days' }]],
    }),
    sheet('Advertising', 'Advertising', [44, 20], {
      columns: [TEXT('Advertising platform / category'), MONEY('Spent')], rows: c.adBreakdown, total: ['Total', { v: c.totals.ad, f: a => (c.adBreakdown.length ? `SUM(B${a.first}:B${a.last})` : '0') }],
    }),
    sheet('Loans', 'Loans', [24, 22, 14, 10, 10, 10, 15, 15, 14, 14, 15, 15], {
      columns: [TEXT('Lender'), TEXT('Used for'), TEXT('Received'), COUNT('Months'), COUNT('Grace'), { label: 'Rate', type: 'pct' }, MONEY('Amount'), MONEY('To pay back'), MONEY('Cost'), MONEY('Monthly'), MONEY('Paid'), MONEY('Left')],
      rows: c.loanRows.map(l => [l.lender || '', l.purpose || '', shortDay(l.received_date || l.taken_on || ''), num(l.tenure_months), num(l.grace_months), num(l.profit_rate) / 100, num(l.amount), l.payable, l.profitCost, num(l.monthly_payment), l.paid, l.remaining]),
      total: c.loanRows.length ? ['Total', '', '', '', '', '', 'sum', 'sum', 'sum', '', 'sum', 'sum'] : undefined,
      note: c.loanRows.length ? '' : 'No loans.',
    }),
    sheet('Products', 'Products', [44, 20, 10, 11, 16, 16, 16, 15], {
      columns: [TEXT('Product'), TEXT('Category'), COUNT('Sold'), COUNT('In stock'), MONEY('Spent on stock'), MONEY('Revenue'), MONEY('Profit'), TEXT('Cost covered?')],
      rows: c.productAnalysis.map(r => [r.name, r.category, r.soldQty, r.stock, r.spent, r.revenue, r.profit, r.covered ? 'Yes' : 'Not yet']),
      total: c.productAnalysis.length ? ['Total', '', 'sum', 'sum', 'sum', 'sum', 'sum', ''] : undefined,
    }),
    sheet('Categories', 'Categories', [34, 11, 18, 18, 18, 15], {
      columns: [TEXT('Category'), COUNT('Products'), MONEY('Spent on stock'), MONEY('Revenue'), MONEY('Profit'), TEXT('Cost covered?')],
      rows: c.categorySummary.map(r => [r.category, r.items, r.spent, r.revenue, r.profit, r.covered ? 'Yes' : 'Not yet']),
      total: c.categorySummary.length ? ['Total', 'sum', 'sum', 'sum', 'sum', ''] : undefined,
    }),
  ]
  return saveWorkbook(ctx => sheets.map(s => sectionSheet(s, ctx)), `${fileName(business().name, 'Business Sheet', localToday())}.xlsx`, 'Business Sheet')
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
  // With what was sold and brought back: its refund is in the Returns column
  const soldOrders = orders.filter(o => o.status !== 'cancelled' || isReturned(o))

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
  soldOrders.forEach(o => o.order_date && keys.add(o.order_date.slice(0, 7)))
  expenses.forEach(e => e.expense_date && keys.add(e.expense_date.slice(0, 7)))
  loanPays.forEach(lp => lp.paid_on && keys.add(lp.paid_on.slice(0, 7)))
  Object.keys(adByMonth).forEach(m => keys.add(m))
  const early = earlyOf(data)      // months the owner's sheet covers
  Object.keys(early).forEach(m => keys.add(m))
  const months = [...keys].sort().map(m => {
    const add = early[m] || NO_EARLY
    const mo = liveOrders.filter(o => (o.order_date || '').startsWith(m))
    const sold = soldOrders.filter(o => (o.order_date || '').startsWith(m))
    const orderCount = new Set(sold.map(o => o.invoice_number || o.id)).size + add.orders
    const revenue = sold.reduce((s, o) => s + netOf(o), 0) + add.revenue
    const cogs = mo.reduce((s, o) => s + costOfRow(o, costOf), 0) + add.cos
    const row = zeroRow()
    row.cos = cogs
    row.ad = (adByMonth[m] || 0) + add.ad
    row.other = add.other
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
  soldOrders.forEach(o => {
    const name = (o.channel || 'Other').trim() || 'Other'
    if (!chan[name]) chan[name] = { channel: name, invoices: new Set(), revenue: 0 }
    chan[name].invoices.add(o.invoice_number || o.id)
    chan[name].revenue += netOf(o)
  })
  const before = Object.values(early).reduce((t, g) => ({ orders: t.orders + g.orders, revenue: t.revenue + g.revenue }), { orders: 0, revenue: 0 })
  const channels = Object.values(chan)
    .map(c => ({ channel: c.channel, orders: c.invoices.size, revenue: c.revenue }))
    .concat(before.revenue > 0 ? [{ channel: 'Before the back office', ...before }] : [])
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
    months, T, columns, entries, adPieces, early, dollars, channels, opening, closingBank,
    inventory: { soldQty, cogsTotal, closing, closingQty, purchasesVal, purchasedQty, openingInv, turn, days },
  }
}

export async function exportBusinessSummary(data, opening = getOpening(), rate = 15.42) {
  if (!data) data = await loadBusinessData()
  const s = computeSummary(data, opening, rate)
  const { months, T, channels, columns, dollars: d } = s
  const { soldQty, cogsTotal, closing, closingQty, purchasesVal, purchasedQty, openingInv, turn, days } = s.inventory
  const n = columns.length
  const L = i => colName(i)                       // the letter of a column
  const exp = 3 + n                               // Total expenses, after the cost columns
  const blank = { v: '', input: true }
  const timing = Math.abs(d.adTiming) > 0.004

  const sections = [
    {
      title: 'Performance, month by month',
      columns: [TEXT('Month'), COUNT('Orders'), MONEY('Revenue'), ...columns.map(([, l]) => MONEY(l)), MONEY('Total expenses'), MONEY('Profit')],
      rows: months.map(r => [monthLabel(r.m), r.orderCount, r.revenue, ...columns.map(([k]) => r[k]),
        { v: r.totalExp, f: a => `SUM(${L(3)}${a.row}:${L(exp - 1)}${a.row})` }, { v: r.profit, f: a => `C${a.row}-${L(exp)}${a.row}` }]),
      total: ['Total', ...Array(n + 4).fill('sum')],
      note: 'Advertise is counted in the month a campaign ran, at the rate of the top-up that paid for it.',
    },
    {
      title: 'Advertising platforms',
      columns: [TEXT('Platform'), COUNT('Orders'), MONEY('Spent on ads'), MONEY('Revenue')],
      rows: channels.length ? channels.map(ch => [ch.channel, ch.orders, blank, ch.revenue]) : ['Instagram', 'TikTok', 'Facebook'].map(x => [x, blank, blank, blank]),
      total: ['Total', T.orderCount, T.ad, T.revenue],
      note: 'What was spent is known for all platforms together, not for each one, so fill those in if you have them.',
    },
    {
      title: 'Cashflow',
      columns: [TEXT('Cashflow'), MONEY('MVR')],
      rows: [['Opening balance at bank', opening], ['Total revenue (cash received)', T.revenue], ['Total expenses (cash out)', -T.totalExp],
        ...(timing ? [[d.adTiming > 0 ? 'Changed to USD, still in ad accounts' : 'Campaign spend with no top-up recorded', -d.adTiming]] : [])],
      total: ['Closing balance at bank', 'sum'],
    },
    {
      title: 'Money changed to dollars',
      columns: [TEXT('Dollars'), MONEY('USD'), MONEY('MVR')],
      rows: [['Topped up into ad accounts', d.topupUsd, d.topupMvr], ['Used by campaigns', d.usedUsd, d.usedMvr], ['Still in ad accounts', d.heldUsd, d.heldMvr],
        ...(d.costCount ? [['Other costs paid in dollars', d.costUsd, d.costMvr]] : []),
        [`Paid ${d.extra >= 0 ? 'above' : 'below'} your rate (MVR ${rate} for 1 USD)`, '', Math.abs(d.extra)]],
    },
    {
      title: 'Inventory',
      columns: [TEXT('Inventory'), COUNT('Qty'), MONEY('Value')],
      rows: [['Opening inventory value', '', openingInv], ['Purchases during the year (additions to stock)', purchasedQty, purchasesVal], ['Cost of goods sold (sold qty)', soldQty, cogsTotal],
        Object.assign(['Closing inventory value', closingQty, closing], { strong: true }),
        ['Stock turn', { v: turn, type: 'times' }, ''], ['How long inventory takes to sell', { v: Math.round(days), type: 'days' }, '']],
    },
    {
      title: 'New shipment details',
      columns: [TEXT('Shipment'), MONEY('USD'), MONEY('MVR')],
      rows: Array.from({ length: 6 }, () => [blank, blank, blank]),
      total: ['Total', { v: 0, f: a => `SUM(B${a.first}:B${a.last})` }, { v: 0, f: a => `SUM(C${a.first}:C${a.last})` }],
    },
    {
      title: 'Sales forecast, next 6 months (payback)',
      columns: [TEXT('Forecast'), MONEY('MVR')],
      rows: [['Revenue', blank], ['Cost', blank], ['Expenses', blank],
        Object.assign(['Net profit', { v: 0, f: a => `B${a.first}-B${a.first + 1}-B${a.first + 2}` }], { strong: true }),
        ['Payback period (months)', { ...blank, type: 'int' }]],
    },
  ]
  const sheet = {
    name: 'Business Summary', title: 'Business Summary', period: months.length ? `${monthLabel(months[0].m)} to ${monthLabel(months[months.length - 1].m)}` : '',
    widths: [44, 14, 17, ...columns.map(([, l]) => Math.max(14, Math.min(18, Math.ceil(l.length * 0.75)))), 17, 17], sections,
    notes: ['Yellow cells are for you to fill in: the shipment, the forecast and what was spent on each platform. The totals add up by themselves.'],
  }
  return saveWorkbook(ctx => [sectionSheet(sheet, ctx)], `${fileName(business().name, 'Business Summary', localToday())}.xlsx`, 'Business Summary')
}
