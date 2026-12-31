import React, { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { startView } from '../lib/openPage'
import { printHtml } from '../lib/printWindow'
import { PageHeader, Card, Spinner } from '../components/UI'
import AuditPack from './AuditPack'
import { FinancialBusiness } from '../components/BusinessSections'
import { exportBusinessSummary } from '../lib/business'
import { downloadMiraSchedule2, getMiraTin } from '../lib/miraSchedule2'
import { FileText, BookOpen, Calendar, Download, TrendingUp, Receipt, CheckCircle, AlertTriangle, Info, Table2, ListChecks, ClipboardCheck, ArrowRight, ChevronDown } from 'lucide-react'
import { toLocalISO } from '../lib/dates'
import { netOf, discountOf, isRevenue, costOfRow } from '../lib/money'
import { buildStatements, priorMonth, CASH_LINES } from '../lib/statements'
import { buildBalanceSheet } from '../lib/balanceSheet'
import { readLocalSettled } from '../lib/reconStore'
import { useUsdRate, validRate } from '../lib/fx'
import { buildChecklist } from '../lib/booksChecklist'
import { getLock, blockedByLock } from '../lib/periodLock'
import { logAudit } from '../lib/audit'
import { COST_CATEGORY_NAMES } from '../lib/costCategories'

const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n }

export default function Accounting() {
  // The dollar rate typed next to the MVR/USD switch, shared by every report
  const [MVR_RATE, setUsdRate] = useUsdRate()
  const [rateText, setRateText] = useState('')
  const [orders, setOrders] = useState([])
  const [products, setProducts] = useState([])
  const [expenses, setExpenses] = useState([])
  const [purchaseOrders, setPurchaseOrders] = useState([])
  const [customers, setCustomers] = useState([])
  const [suppliers, setSuppliers] = useState([])
  const [loans, setLoans] = useState([])
  const [loanPays, setLoanPays] = useState([])
  // For the balance sheet: what was actually paid to suppliers, the cash drawer,
  // the last bank statement, and entries settled as never reaching the bank
  const [supplierPayments, setSupplierPayments] = useState([])
  const [cashMoves, setCashMoves] = useState([])
  const [usdMoves, setUsdMoves] = useState([])
  const [recons, setRecons] = useState([])
  const [settledIds, setSettledIds] = useState([])
  // Ad campaigns, so advertising counts in the month a campaign ran
  const [campaigns, setCampaigns] = useState([])
  const [campaignMonths, setCampaignMonths] = useState([])
  // Closed-books date, for the checklist
  const [lockInfo, setLockInfo] = useState({})
  const [openChecks, setOpenChecks] = useState({})
  const [refileErr, setRefileErr] = useState('')
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState(() => startView('profit-loss', 'income'))
  const [gstSettings, setGstSettings] = useState(() => {
    try { return JSON.parse(localStorage.getItem('bj_gst_settings') || '{}') } catch { return {} }
  })
  const [gstPeriod, setGstPeriod] = useState('12m')
  const [periodFilter, setPeriodFilter] = useState('all')
  const [currency, setCurrency] = useState('MVR')

  useEffect(() => { load() }, [])

  async function load() {
    setLoading(true)
    const [o, p, e, po, c, s, l, lp, sp, cm, rc, st, ac, am, um] = await Promise.all([
      supabase.from('orders').select('*').order('order_date'),
      supabase.from('products').select('id, name, category, sku, cost_price, sell_price, stock_qty, low_stock_threshold, discontinued'),
      supabase.from('expenses').select('*').order('expense_date', { ascending: false }),
      supabase.from('purchase_orders').select('*'),
      supabase.from('customers').select('*'),
      supabase.from('suppliers').select('id, name, contact_name'),
      supabase.from('loans').select('*'),
      supabase.from('loan_payments').select('*'),
      supabase.from('supplier_payments').select('*'),
      supabase.from('cash_movements').select('*'),
      // Not the statement lines — only what's needed to start from the last balance
      supabase.from('reconciliations').select('id, account, period_end, closing_balance, cleared, created_at'),
      supabase.from('settled_entries').select('book_id'),
      supabase.from('ad_campaigns').select('*'),
      supabase.from('ad_campaign_months').select('*'),
      supabase.from('usd_movements').select('*'),
    ])
    setOrders(o.data || [])
    setProducts(p.data || [])
    setExpenses(e.data || [])
    setPurchaseOrders(po.data || [])
    setCustomers(c.data || [])
    setSuppliers(s.data || [])
    setLoans(l.data || [])
    setLoanPays(lp.data || [])
    setSupplierPayments(sp.data || [])
    setCashMoves(cm.data || [])
    setUsdMoves(um.data || [])
    setRecons(rc.data || [])
    setCampaigns(ac.data || [])
    setCampaignMonths(am.data || [])
    getLock({ force: true }).then(l => setLockInfo(l || {})).catch(() => {})
    // Settled entries live in Supabase, with a device copy from before they synced
    setSettledIds([...new Set([...(st.data || []).map(r => r.book_id), ...Object.keys(readLocalSettled())])])
    setLoading(false)
  }

  const money2 = n => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const fmt = v => currency === 'MVR' ? `MVR ${money2(v)}` : `USD ${money2(Number(v) / MVR_RATE)}`
  const supName = po => { const s = suppliers.find(x => x.id === po.supplier_id); return s?.contact_name || s?.name || po.supplier_name || 'Supplier' }

  const allMonths = [...new Set([
    ...orders.map(o => o.order_date?.slice(0, 7)),
    ...expenses.map(e => e.expense_date?.slice(0, 7)),
    ...campaignMonths.filter(m => num(m.usd_spent) > 0).map(m => m.month),
  ].filter(Boolean))].sort().reverse()

  const inPeriod = date => periodFilter === 'all' || (date && date.startsWith(periodFilter))

  // ── The three statements ──────────────────────────────────────────────────
  // Income Statement, Cash Flow and Balance Sheet come from one set of rules in
  // lib/statements.js, so they agree with each other and with the Business Sheet.
  const st = useMemo(() => buildStatements({
    orders, products, expenses, purchaseOrders, supplierPayments, loans, loanPays,
    cashMoves, usdMoves, reconciliations: recons, settledIds, campaigns, campaignMonths,
  }, periodFilter), [orders, products, expenses, purchaseOrders, supplierPayments, loans, loanPays, cashMoves, usdMoves, recons, settledIds, campaigns, campaignMonths, periodFilter])
  const inc = st.income
  const prev = st.prior

  // ── Books checklist: gaps in the records that put the figures off ──
  const checks = useMemo(() => buildChecklist({
    orders, products, expenses, purchaseOrders, loans, loanPays, cashMoves,
    reconciliations: recons, campaigns, campaignMonths,
  }, st.ledger, lockInfo), [orders, products, expenses, purchaseOrders, loans, loanPays, cashMoves, recons, campaigns, campaignMonths, st.ledger, lockInfo])
  const openChecksCount = checks.filter(c => !c.ok).length
  const fixCount = checks.filter(c => !c.ok && c.level === 'fix').length
  const goTo = page => window.dispatchEvent(new CustomEvent('bnj-navigate', { detail: page }))

  // File a cost under the right kind, straight from the checklist
  async function refile(e, category) {
    if (!category || category === e.category) return
    if (await blockedByLock(e.expense_date, { action: 'move this cost' })) return
    setRefileErr('')
    const { error } = await supabase.from('expenses').update({ category }).eq('id', e.id)
    if (error) { setRefileErr(error.message); return }
    logAudit('update', 'expense', `${category} · ${e.description}`, { category_from: e.category, category_to: category, amount: e.amount, expense_date: e.expense_date })
    setExpenses(list => list.map(x => (x.id === e.id ? { ...x, category } : x)))
  }
  const periodExp = expenses.filter(e => inPeriod(e.expense_date))
  const pctText = v => (v == null || !isFinite(v) ? '—' : `${v.toFixed(1)}%`)

  // A cost shows in brackets, as statements do
  const amt = (v, cost) => { const x = cost ? -v : v; return x < -0.004 ? `(${fmt(-x)})` : fmt(x) }
  const minus = v => (v < -0.004 ? `−${fmt(-v)}` : fmt(v))
  const signed = v => (Math.abs(v) < 0.005 ? '—' : `${v > 0 ? '+' : '−'}${fmt(Math.abs(v))}`)
  // A change from nothing is 'new'; across a swing from profit to loss a
  // percentage means nothing, so it says so ('n/m')
  const changePct = r => (r.pct != null ? `${r.pct > 0 ? '+' : ''}${r.pct.toFixed(1)}%`
    : Math.abs(r.prev || 0) < 0.005 ? (Math.abs(r.cur) > 0.005 ? 'new' : '—') : 'n/m')

  // What a running-cost line is made of, in a few words
  const opexNote = l => {
    const parts = []
    if (l.key === 'ad' && inc.ad.campaignMvr > 0) {
      parts.push(`Campaigns as they ran: $${money2(inc.ad.campaignUsd)}`)
      if (inc.ad.unmatchedMvr > 0.005) parts.push(`${fmt(inc.ad.unmatchedMvr)} with no top-up recorded`)
    }
    const cats = Object.keys(l.cats)
    if (cats.length) parts.push((l.key === 'ad' ? 'plus ' : '') + cats.join(', '))
    return parts.join(' · ')
  }

  // The statement, one row at a time — the screen, the PDF and the CSV all read it
  const incomeRows = (() => {
    const r = []
    const has = (a, b) => Math.abs(a || 0) > 0.004 || Math.abs(b || 0) > 0.004
    const row = (kind, key, label, cur, before, opts = {}) => r.push({ kind, key, label, cur, prev: before, ...opts })
    r.push({ kind: 'head', label: 'Revenue' })
    row('line', 'sales', 'Sales', inc.sales, prev?.sales, { note: `${inc.invoices} ${inc.invoices === 1 ? 'order' : 'orders'}${inc.invoices ? ` · average ${fmt(inc.avgOrder)}` : ''} · after discounts` })
    if (has(inc.returns, prev?.returns)) row('line', 'returns', 'Less returns & refunds', inc.returns, prev?.returns, { cost: true, note: inc.returnedCount ? `${inc.returnedCount} returned ${inc.returnedCount === 1 ? 'item' : 'items'} sold this period, and refunds given` : 'Refunds given' })
    row('sub', 'netSales', 'Net sales', inc.netSales, prev?.netSales)
    r.push({ kind: 'head', label: 'Cost of sales' })
    row('line', 'goods', 'Cost of goods sold', inc.goods, prev?.goods, { cost: true, note: 'What the items sold cost you' })
    if (has(inc.delivery, prev?.delivery)) row('line', 'delivery', 'Delivery & shipping', inc.delivery, prev?.delivery, { cost: true })
    row('sub', 'costOfSales', 'Total cost of sales', inc.costOfSales, prev?.costOfSales, { cost: true })
    row('total', 'grossProfit', 'Gross profit', inc.grossProfit, prev?.grossProfit, { margin: inc.margins.gross })
    r.push({ kind: 'head', label: 'Running costs' })
    inc.opex.forEach((l, i) => { if (has(l.amount, prev?.opex[i].amount)) row('line', l.key, l.label, l.amount, prev?.opex[i].amount, { cost: true, note: opexNote(l) }) })
    if (!inc.opex.some((l, i) => has(l.amount, prev?.opex[i].amount))) r.push({ kind: 'empty', label: 'No running costs recorded' })
    row('sub', 'totalOpex', 'Total running costs', inc.totalOpex, prev?.totalOpex, { cost: true })
    row('total', 'operatingProfit', 'Operating profit', inc.operatingProfit, prev?.operatingProfit, { margin: inc.margins.operating })
    if (has(inc.finance, prev?.finance) || has(inc.cashDiff, prev?.cashDiff)) {
      r.push({ kind: 'head', label: 'Other' })
      if (has(inc.finance, prev?.finance)) row('line', 'finance', 'Loan profit paid', inc.finance, prev?.finance, { cost: true, note: 'The profit part of loan repayments; the rest pays the loan down' })
      if (has(inc.cashDiff, prev?.cashDiff)) row('line', 'cashDiff', 'Cash count differences', inc.cashDiff, prev?.cashDiff, { note: 'More (or less) in the drawer than the records said' })
    }
    row('grand', 'netProfit', 'Net profit', inc.netProfit, prev?.netProfit, { margin: inc.margins.net })
    if (has(inc.personal, prev?.personal)) row('memo', 'personal', 'Taken out for personal use', inc.personal, prev?.personal, { note: 'Not a cost of the shop, so not in profit — it shows on the Balance Sheet' })
    return r.map(x => {
      if (x.cur == null) return x
      const before = x.prev || 0
      const change = x.cur - before
      const pct = Math.abs(before) > 0.005 && Math.sign(x.cur) !== -Math.sign(before) ? (change / Math.abs(before)) * 100 : null
      const good = x.kind === 'memo' ? null : x.cost ? change <= 0 : change >= 0
      return { ...x, change, pct, good }
    })
  })()

  // Monthly data
  const last6 = allMonths.slice(0, 6).reverse()
  const monthlyMatrix = {}
  expenses.forEach(e => {
    const m = e.expense_date?.slice(0, 7)
    if (!m) return
    if (!monthlyMatrix[e.category]) monthlyMatrix[e.category] = {}
    monthlyMatrix[e.category][m] = (monthlyMatrix[e.category][m] || 0) + Number(e.amount)
  })
  const monthlyRevenue = {}
  orders.filter(isRevenue).forEach(o => {
    const m = o.order_date?.slice(0, 7)
    if (m) monthlyRevenue[m] = (monthlyRevenue[m] || 0) + netOf(o)
  })

  // Journal
  const journal = []
  orders.filter(isRevenue).forEach(o => {
    const amt = netOf(o)
    const p = products.find(p => p.id === o.product_id)
    const cost = p ? o.qty * Number(p.cost_price) : 0
    journal.push({
      date: o.order_date, ref: `SALE-${o.id?.slice(0, 6)}`,
      desc: `Sale: ${o.product_name} ×${o.qty} to ${o.customer_name || 'Walk-in'}`,
      entries: [
        { account: 'Cash / Accounts Receivable', debit: amt, credit: 0 },
        { account: 'Sales Revenue', debit: 0, credit: amt },
        ...(cost > 0 ? [
          { account: 'Cost of Goods Sold', debit: cost, credit: 0 },
          { account: 'Inventory', debit: 0, credit: cost },
        ] : [])
      ]
    })
  })
  expenses.forEach(e => {
    journal.push({
      date: e.expense_date, ref: `EXP-${e.id?.slice(0, 6)}`,
      desc: e.description,
      entries: [
        { account: `${e.category} Expense`, debit: Number(e.amount), credit: 0 },
        { account: 'Cash', debit: 0, credit: Number(e.amount) },
      ]
    })
  })
  purchaseOrders.filter(po => po.status === 'received').forEach(po => {
    const amt = Number(po.total_cost || 0)
    const isCost = po.cost_type === 'extra'
    journal.push({
      date: po.order_date, ref: `PO-${po.id?.slice(0, 6)}`,
      desc: isCost
        ? `Import cost: ${po.product_name} (${supName(po)})`
        : `Purchase: ${po.product_name} ×${po.qty} from ${supName(po)}`,
      entries: [
        { account: isCost ? 'Import & Handling Costs' : 'Inventory', debit: amt, credit: 0 },
        { account: 'Cash / Accounts Payable', debit: 0, credit: amt },
      ]
    })
  })
  journal.sort((a, b) => new Date(b.date) - new Date(a.date))
  const journalFiltered = journal.filter(j => inPeriod(j.date))

  const mLabel = m => new Date(m + '-01').toLocaleDateString('en', { month: 'short', year: '2-digit' })
  const periodLabel = periodFilter === 'all' ? 'All time' : new Date(periodFilter + '-01').toLocaleDateString('en', { month: 'long', year: 'numeric' })
  // The month compared against, when a month is picked
  const priorOf = periodFilter === 'all' ? null : priorMonth(periodFilter)
  const priorLabel = priorOf ? new Date(priorOf + '-01').toLocaleDateString('en', { month: 'long', year: 'numeric' }) : ''
  const shortPeriod = m => (m ? new Date(m + '-01').toLocaleDateString('en', { month: 'short', year: 'numeric' }) : '')
  const companyName = "Brick's & Joy"

  // ── DOWNLOAD HELPERS ──────────────────────────────────────────────────────
  function downloadCSV(filename, headers, rows) {
    const csv = [headers.join(','), ...rows.map(r => r.map(c => `"${c}"`).join(','))].join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click()
  }

  function downloadIncomeStatementCSV() {
    // Costs are negative, so each column adds up down the page
    const val = (x, v) => (v == null ? '' : (x.cost ? -v : v).toFixed(2))
    const usd = (x, v) => (v == null ? '' : ((x.cost ? -v : v) / MVR_RATE).toFixed(2))
    const lines = incomeRows.filter(x => x.cur != null)
    const marginRows = [['Gross margin', inc.margins.gross, prev?.margins.gross], ['Operating margin', inc.margins.operating, prev?.margins.operating], ['Net margin', inc.margins.net, prev?.margins.net]]
    if (prev) {
      downloadCSV(`income-statement-${periodFilter}.csv`,
        ['Item', `${periodLabel} (MVR)`, `${priorLabel} (MVR)`, 'Change (MVR)', 'Change %', `${periodLabel} (USD)`],
        [
          ...lines.map(x => [x.label + (x.kind === 'memo' ? ' (not a cost)' : ''), val(x, x.cur), val(x, x.prev), (x.cost ? -x.change : x.change).toFixed(2), x.pct == null ? '' : x.pct.toFixed(1) + '%', usd(x, x.cur)]),
          ...marginRows.map(([l, a, b]) => [l, pctText(a), pctText(b), a != null && b != null ? `${(a - b).toFixed(1)} pts` : '', '', '']),
        ])
    } else {
      downloadCSV(`income-statement-${periodFilter}.csv`,
        ['Item', 'Amount (MVR)', 'Amount (USD)', '% of net sales'],
        [
          ...lines.map(x => [x.label + (x.kind === 'memo' ? ' (not a cost)' : ''), val(x, x.cur), usd(x, x.cur), inc.netSales > 0 ? (x.cur / inc.netSales * 100).toFixed(1) + '%' : '']),
          ...marginRows.map(([l, a]) => [l, pctText(a), '', '']),
        ])
    }
  }

  function downloadJournalCSV() {
    const rows = []
    journalFiltered.forEach(j => {
      j.entries.forEach(e => {
        rows.push([j.date, j.ref, j.desc, e.account, e.debit > 0 ? e.debit.toFixed(2) : '', e.credit > 0 ? e.credit.toFixed(2) : ''])
      })
    })
    downloadCSV(`journal-${periodFilter}.csv`, ['Date', 'Reference', 'Description', 'Account', 'Debit (MVR)', 'Credit (MVR)'], rows)
  }

  function downloadMonthlyCostsCSV() {
    const cats = Object.keys(monthlyMatrix)
    const months = last6
    const rows = cats.map(cat => [
      cat,
      ...months.map(m => (monthlyMatrix[cat]?.[m] || 0).toFixed(2)),
      Object.values(monthlyMatrix[cat] || {}).reduce((s, v) => s + v, 0).toFixed(2)
    ])
    downloadCSV('monthly-costs.csv', ['Category', ...months.map(mLabel), 'Total'], rows)
  }

  function downloadOrdersCSV() {
    downloadCSV(`orders-${periodFilter}.csv`,
      // Discount has its own column: Total is what was charged, and without it
      // Qty x Unit Price would not add up to the Total in the spreadsheet.
      ['Date', 'Customer', 'Product', 'Qty', 'Unit Price (MVR)', 'Discount (MVR)', 'Total (MVR)', 'Channel', 'Status'],
      orders.filter(o => inPeriod(o.order_date)).map(o => [
        o.order_date, o.customer_name || 'Walk-in', o.product_name,
        o.qty, Number(o.unit_price).toFixed(2), discountOf(o).toFixed(2), netOf(o).toFixed(2),
        o.channel, o.status
      ])
    )
  }

  function downloadCostsCSV() {
    downloadCSV(`costs-${periodFilter}.csv`,
      ['Date', 'Description', 'Category', 'Amount (MVR)', 'Amount (USD)'],
      periodExp.map(e => [
        e.expense_date, e.description, e.category,
        Number(e.amount).toFixed(2), (Number(e.amount) / MVR_RATE).toFixed(2)
      ])
    )
  }

  function downloadCustomersCSV() {
    downloadCSV('customers.csv',
      ['Name', 'Username/Instagram', 'Phone', 'Address'],
      customers.map(c => [c.name, c.email || '', c.phone || '', c.address || ''])
    )
  }

  // ── extra reports ──────────────────────────────────────────────────────────────
  const activeProducts = products.filter(p => !p.discontinued)
  const periodOrders = orders.filter(o => o.status !== 'cancelled' && inPeriod(o.order_date))

  function downloadInventoryValuationCSV() {
    downloadCSV('inventory-valuation.csv',
      ['Product', 'Category', 'SKU', 'In stock', 'Cost price', 'Sell price', 'Stock value (cost)', 'Stock value (retail)'],
      activeProducts.map(p => {
        const q = parseInt(p.stock_qty) || 0
        return [p.name, p.category || '', p.sku || '', q, num(p.cost_price).toFixed(2), num(p.sell_price).toFixed(2), (q * num(p.cost_price)).toFixed(2), (q * num(p.sell_price)).toFixed(2)]
      })
    )
  }

  function downloadSalesByProductCSV() {
    const costOf = {}; products.forEach(p => { costOf[p.id] = num(p.cost_price); })
    const agg = {}
    periodOrders.forEach(o => {
      if (!o.product_id) return
      const a = agg[o.product_id] || (agg[o.product_id] = { name: o.product_name, units: 0, revenue: 0, cost: 0 })
      a.units += parseInt(o.qty) || 0; a.revenue += netOf(o); a.cost += costOfRow(o, costOf)
    })
    const catOf = {}; products.forEach(p => { catOf[p.id] = p.category || ''; })
    const rows = Object.entries(agg).map(([id, a]) => {
      const cost = a.cost; const profit = a.revenue - cost
      return [a.name, catOf[id], a.units, a.revenue.toFixed(2), cost.toFixed(2), profit.toFixed(2), a.revenue > 0 ? Math.round(profit / a.revenue * 100) + '%' : '0%']
    }).sort((x, y) => num(y[3]) - num(x[3]))
    downloadCSV(`sales-by-product-${periodFilter}.csv`, ['Product', 'Category', 'Units sold', 'Revenue', 'Cost', 'Profit', 'Margin'], rows)
  }

  function downloadSalesByCategoryCSV() {
    const catOf = {}; products.forEach(p => { catOf[p.id] = p.category || 'Uncategorised'; })
    const costOf = {}; products.forEach(p => { costOf[p.id] = num(p.cost_price); })
    const agg = {}
    periodOrders.forEach(o => {
      const cat = catOf[o.product_id] || 'Uncategorised'
      const a = agg[cat] || (agg[cat] = { units: 0, revenue: 0, cost: 0 })
      a.units += parseInt(o.qty) || 0; a.revenue += netOf(o); a.cost += costOfRow(o, costOf)
    })
    const rows = Object.entries(agg).map(([cat, a]) => [cat, a.units, a.revenue.toFixed(2), a.cost.toFixed(2), (a.revenue - a.cost).toFixed(2)]).sort((x, y) => num(y[2]) - num(x[2]))
    downloadCSV(`sales-by-category-${periodFilter}.csv`, ['Category', 'Units sold', 'Revenue', 'Cost', 'Profit'], rows)
  }

  function downloadSalesByCustomerCSV() {
    const agg = {}
    orders.filter(o => o.status !== 'cancelled' && inPeriod(o.order_date)).forEach(o => {
      const key = o.customer_id || o.customer_name || 'Walk-in'
      const a = agg[key] || (agg[key] = { name: o.customer_name || 'Walk-in', invoices: new Set(), spent: 0, unpaid: 0 })
      a.invoices.add(o.invoice_number || o.id); a.spent += netOf(o)
      if (o.payment_status === 'unpaid') a.unpaid += netOf(o)
    })
    const rows = Object.values(agg).map(a => [a.name, a.invoices.size, a.spent.toFixed(2), a.unpaid.toFixed(2)]).sort((x, y) => num(y[2]) - num(x[2]))
    downloadCSV(`sales-by-customer-${periodFilter}.csv`, ['Customer', 'Orders', 'Total spent (MVR)', 'Unpaid (MVR)'], rows)
  }

  function downloadReceivablesCSV() {
    const inv = {}
    orders.filter(o => o.status !== 'cancelled' && o.payment_status !== 'paid').forEach(o => {
      const k = o.invoice_number || o.id
      const a = inv[k] || (inv[k] = { inv: o.invoice_number || '', customer: o.customer_name || 'Walk-in', date: o.order_date, status: o.payment_status || 'unpaid', total: 0 })
      a.total += netOf(o)
    })
    const rows = Object.values(inv).map(a => [a.inv, a.customer, a.date, a.status, a.total.toFixed(2)]).sort((x, y) => (x[2] < y[2] ? 1 : -1))
    downloadCSV('unpaid-invoices.csv', ['Invoice #', 'Customer', 'Date', 'Payment status', 'Amount due (MVR)'], rows)
  }

  function downloadLowStockCSV() {
    const rows = activeProducts.map(p => {
      const q = parseInt(p.stock_qty) || 0; const th = p.low_stock_threshold ?? 10
      return { p, q, th, need: q <= th }
    }).filter(r => r.need).sort((a, b) => a.q - b.q)
      .map(r => [r.p.name, r.p.category || '', r.q, r.th, r.q <= 0 ? 'OUT OF STOCK' : 'Low', num(r.p.cost_price).toFixed(2)])
    downloadCSV('low-stock.csv', ['Product', 'Category', 'In stock', 'Low-stock alert at', 'Status', 'Cost price'], rows)
  }

  function downloadPurchasesCSV() {
    const supOf = {}; suppliers.forEach(s => { supOf[s.id] = s.contact_name || s.name; })
    downloadCSV('supplier-purchases.csv',
      ['Date', 'Supplier', 'Product', 'Qty', 'Unit cost', 'Total cost', 'Status'],
      purchaseOrders.map(po => [po.order_date || '', po.supplier_name || supOf[po.supplier_id] || '', po.product_name || '', po.qty || 0, num(po.unit_cost).toFixed(2), num(po.total_cost || num(po.unit_cost) * (parseInt(po.qty) || 0)).toFixed(2), po.status || ''])
    )
  }

  function downloadPriceListCSV() {
    downloadCSV('price-list.csv',
      ['Product', 'Category', 'SKU', 'Price (MVR)', 'In stock'],
      activeProducts.filter(p => (parseInt(p.stock_qty) || 0) > 0).map(p => [p.name, p.category || '', p.sku || '', num(p.sell_price).toFixed(2), parseInt(p.stock_qty) || 0])
    )
  }

  function downloadLoansCSV() {
    downloadCSV('loans-statement.csv',
      ['Loan no.', 'Lender(s)', 'Lender detail', 'Used for', 'Received', 'Tenure (months)', 'Grace (months)', 'Rate %', 'Rate type', 'Amount', 'Total payable', 'Profit cost', 'Monthly', 'Paid', 'Remaining', 'Status'],
      loans.map(l => {
        const paid = loanPays.filter(p => p.loan_id === l.id).reduce((s, p) => s + num(p.amount), 0)
        const payable = num(l.total_payable) || num(l.amount)
        const detail = Array.isArray(l.lenders)
          ? l.lenders.map(x => [x.name, x.type, num(x.amount) ? `MVR ${num(x.amount)}` : '', x.phone].filter(Boolean).join(' ')).join(' | ')
          : ''
        return [
          l.reference || '', l.lender || '', detail, l.purpose || '',
          l.received_date || l.taken_on || '', l.tenure_months || '', l.grace_months || 0,
          num(l.profit_rate), l.rate_type || '', num(l.amount).toFixed(2), payable.toFixed(2),
          Math.max(0, payable - num(l.amount)).toFixed(2), num(l.monthly_payment).toFixed(2),
          paid.toFixed(2), Math.max(0, payable - paid).toFixed(2), l.status || 'active',
        ]
      })
    )
  }

  // Every loan repayment with its slip link — one row per payment
  function downloadLoanPaymentsCSV() {
    downloadCSV('loan-payments.csv',
      ['Paid on', 'Lender', 'For instalment', 'Reference', 'Amount', 'Principal', 'Profit', 'Method', 'From account', 'Note', 'Slips'],
      [...loanPays].sort((a, b) => (b.paid_on || '').localeCompare(a.paid_on || '')).map(p => {
        const l = loans.find(x => x.id === p.loan_id)
        const slips = Array.isArray(p.slips) ? p.slips.map(s => s.url).join(' | ') : ''
        return [p.paid_on || '', l?.lender || '', p.due_date || '', p.reference || '', num(p.amount).toFixed(2),
          num(p.principal).toFixed(2), num(p.profit).toFixed(2), p.method || '', p.account || '', p.notes || '', slips]
      })
    )
  }

  // The accounting period the tax form should cover: the selected month, else the
  // full span of the records. The owner can still change the dates on the form.
  function formPeriod() {
    if (periodFilter !== 'all') {
      const [y, m] = periodFilter.split('-').map(Number)
      return { from: `${periodFilter}-01`, to: toLocalISO(new Date(y, m, 0)) }
    }
    const dates = [...orders.map(o => o.order_date), ...expenses.map(e => e.expense_date)].filter(Boolean).sort()
    return { from: dates[0] || toLocalISO(new Date()), to: toLocalISO(new Date()) }
  }

  // MIRA Schedule 2 — Statement of Financial Position, filled from the records.
  // The TIN comes silently from Settings → Financial; if it isn't set the form
  // field is simply left blank to fill in. No blocking prompt — that froze the
  // page for as long as the dialog stayed open.
  async function downloadFinancialPosition() {
    const bundle = { orders, products, expenses, purchases: purchaseOrders, loans, loanPays }
    try {
      await downloadMiraSchedule2(bundle, { ...formPeriod(), tin: getMiraTin() })
    } catch (e) {
      window.alert('Could not build the form: ' + (e?.message || e))
    }
  }

  function printIncomeStatement() {
    const logoUrl = window.location.origin + '/logo-full.png?v=2'
    const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const cols = prev ? 4 : 2
    const body = incomeRows.map(x => {
      if (x.kind === 'head') return `<tr class="head"><td colspan="${cols + 1}">${esc(x.label)}</td></tr>`
      if (x.kind === 'empty') return `<tr class="line"><td colspan="${cols + 1}" style="color:#bbb">${esc(x.label)}</td></tr>`
      const cls = { line: 'line', memo: 'line memo', sub: 'sub', total: 'total', grand: 'grand' }[x.kind]
      const label = esc(x.label) + (x.margin != null ? ` <span class="m">${pctText(x.margin)} margin</span>` : '')
        + (x.note && x.kind !== 'grand' ? `<div class="note">${esc(x.note)}</div>` : '')
      const tone = x.good == null || Math.abs(x.change) < 0.005 ? '' : x.good ? 'green' : 'red'
      return `<tr class="${cls}"><td>${label}</td><td>${amt(x.cur, x.cost)}</td>`
        + (prev ? `<td class="muted">${amt(x.prev || 0, x.cost)}</td><td class="${tone}">${signed(x.change)}</td><td class="${tone}">${changePct(x)}</td>` : `<td class="muted">${inc.netSales > 0 && x.kind !== 'memo' ? pctText(x.cur / inc.netSales * 100) : ''}</td>`)
        + '</tr>'
    }).join('')
    const metrics = st.compare ? st.compare.metrics.map(m => `<tr><td>${esc(m.label)}</td><td>${pctText(m.cur)}</td><td class="muted">${m.prev == null ? '' : pctText(m.prev)}</td><td>${m.change == null ? '' : `${m.change > 0 ? '+' : ''}${m.change.toFixed(1)} pts`}</td></tr>`).join('') : ''
    printHtml(`
      <html><head><title>Income Statement — ${companyName}</title>
      <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;600;700;800&display=swap" rel="stylesheet">
      <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: 'Poppins', Arial, sans-serif; color: #0d1b2a; padding: 40px; max-width: 820px; margin: 0 auto; }
        .doc-header { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 20px; border-bottom: 3px solid #FFA500; margin-bottom: 24px; }
        .brand { display: flex; align-items: center; gap: 12px; }
        .brand img { height: 56px; width: auto; max-width: 220px; object-fit: contain; }
        .brand-name { font-size: 20px; font-weight: 800; color: #0d1b2a; letter-spacing: -0.3px; }
        .brand-tag { font-size: 10px; color: #aaa; text-transform: uppercase; letter-spacing: 1.2px; margin-top: 2px; }
        .doc-meta { text-align: right; }
        .doc-type { font-size: 11px; font-weight: 700; color: #FFA500; text-transform: uppercase; letter-spacing: 1.5px; }
        .doc-title { font-size: 18px; font-weight: 900; color: #0d1b2a; margin-top: 4px; }
        .doc-period { font-size: 11px; color: #aaa; margin-top: 3px; }
        table { width: 100%; border-collapse: collapse; }
        th { font-size: 10px; color: #999; text-transform: uppercase; letter-spacing: 0.6px; text-align: right; padding: 6px 6px; border-bottom: 2px solid #0d1b2a; font-weight: 700; }
        th:first-child { text-align: left; }
        td { padding: 7px 6px; font-size: 12.5px; text-align: right; white-space: nowrap; vertical-align: top; }
        td:first-child { text-align: left; white-space: normal; }
        tr.head td { font-size: 10px; font-weight: 800; color: #FFA500; text-transform: uppercase; letter-spacing: 1.4px; padding-top: 18px; border-bottom: 1px solid #f0f0f0; }
        tr.line td:first-child { padding-left: 16px; }
        tr.line td { border-bottom: 1px solid #f7f7f7; }
        tr.memo td { color: #888; font-style: italic; }
        tr.sub td { font-weight: 700; border-top: 1px solid #ddd; }
        tr.total td { font-weight: 800; border-top: 2px solid #0d1b2a; padding-top: 9px; }
        tr.grand td { font-weight: 900; font-size: 14px; border-top: 3px double #0d1b2a; padding-top: 11px; }
        .note { font-size: 10px; color: #aaa; font-weight: 400; margin-top: 1px; font-style: normal; }
        .m { font-size: 10px; color: #aaa; font-weight: 400; }
        .muted { color: #999; }
        .red { color: #E24B4A; } .green { color: #1D9E75; }
        h3 { font-size: 10px; font-weight: 800; color: #FFA500; text-transform: uppercase; letter-spacing: 1.4px; margin: 26px 0 8px; }
        .doc-footer { margin-top: 30px; padding-top: 14px; border-top: 1px solid #f0f0f0; display: flex; justify-content: space-between; font-size: 10px; color: #bbb; }
        .footer-brand { font-weight: 700; color: #0d1b2a; }
        @media print { body { padding: 24px; } }
      </style></head>
      <body>
        <div class="doc-header">
          <div class="brand">
            <img src="${logoUrl}" alt="Brick's & Joy" />
            <div>
              <div id="plBrandFallback" class="brand-name" style="display:none">Brick's &amp; Joy</div>
              <div class="brand-tag">Toy Company · Maldives</div>
            </div>
          </div>
          <div class="doc-meta">
            <div class="doc-type">Financial Document</div>
            <div class="doc-title">Income Statement</div>
            <div class="doc-period">${esc(periodLabel)}${prev ? ` · compared with ${esc(priorLabel)}` : ''} · Generated ${new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}</div>
          </div>
        </div>
        <table>
          <thead><tr><th></th><th>${prev ? esc(shortPeriod(periodFilter)) : 'Amount'}</th>${prev ? `<th>${esc(shortPeriod(priorOf))}</th><th>Change</th><th>%</th>` : '<th>% of sales</th>'}</tr></thead>
          <tbody>${body}</tbody>
        </table>
        ${metrics ? `<h3>Key figures</h3><table><thead><tr><th></th><th>${esc(shortPeriod(periodFilter))}</th><th>${esc(shortPeriod(priorOf))}</th><th>Change</th></tr></thead><tbody>${metrics}</tbody></table>` : ''}
        <div class="doc-footer">
          <div class="footer-brand">Brick's &amp; Joy</div>
          <div>${currency === 'USD' ? `1 USD = ${MVR_RATE} MVR · ` : ''}Sales counted when paid or delivered · advertising in the month a campaign ran</div>
        </div>
      </body></html>`, { closeAfter: false })   // stays open, as it did before
  }

  if (loading) return <Spinner />

  return (
    <div>
      <style>{`
        .acc-tabs { display: flex; gap: 0; background: #f0f0f0; border-radius: 10px; padding: 4px; margin-bottom: 20px; width: fit-content; flex-wrap: wrap; }
        .acc-tab { padding: 8px 18px; border-radius: 7px; border: none; cursor: pointer; font-size: 13px; font-weight: 500; font-family: inherit; transition: all 0.15s; display: flex; align-items: center; gap: 6px; }
        .dl-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
        .dl-card { background: #fff; border: 1px solid #eee; border-radius: 12px; padding: 18px 20px; display: flex; flex-direction: column; gap: 8px; cursor: pointer; transition: all 0.15s; }
        .dl-card:hover { border-color: #FFA500; box-shadow: 0 2px 12px rgba(255,165,0,0.12); }
        .is-table { width: 100%; border-collapse: collapse; font-size: 13px; }
        .is-table td { padding: 9px 12px; }
        .is-compare td { padding: 9px 8px; }
        .matrix-table { width: 100%; border-collapse: collapse; font-size: 12px; }
        .matrix-table th { padding: 8px 10px; text-align: right; font-size: 11px; color: #999; border-bottom: 2px solid #eee; font-weight: 600; white-space: nowrap; }
        .matrix-table th:first-child { text-align: left; }
        .matrix-table td { padding: 8px 10px; text-align: right; border-bottom: 1px solid #f5f5f5; white-space: nowrap; }
        .matrix-table td:first-child { text-align: left; font-weight: 500; }
        .currency-toggle { display: flex; background: #f0f0f0; border-radius: 8px; padding: 3px; }
        .currency-btn { padding: 6px 14px; border-radius: 6px; border: none; cursor: pointer; font-size: 12px; font-weight: 600; transition: all 0.15s; font-family: inherit; }
        @media (max-width: 768px) { .acc-tabs { width: 100%; } .matrix-wrap { overflow-x: auto; } }
      `}</style>

      <PageHeader
        title="Accounting"
        subtitle="Income statement, journal, monthly reports & downloadable documents"
        action={activeTab !== 'audit' &&   /* the pack has its own year, and is always in rufiyaa */
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <select value={periodFilter} onChange={e => setPeriodFilter(e.target.value)}
              style={{ padding: '7px 12px', border: '1px solid #ddd', borderRadius: 8, fontSize: 13, fontFamily: 'inherit', background: '#fff', cursor: 'pointer' }}>
              <option value="all">All time</option>
              {allMonths.map(m => <option key={m} value={m}>{new Date(m + '-01').toLocaleDateString('en', { month: 'long', year: 'numeric' })}</option>)}
            </select>
            <div className="currency-toggle">
              <button className="currency-btn" onClick={() => setCurrency('MVR')} style={{ background: currency === 'MVR' ? '#fff' : 'transparent', color: currency === 'MVR' ? '#0d1b2a' : '#888', boxShadow: currency === 'MVR' ? '0 1px 4px rgba(0,0,0,0.1)' : 'none' }}>MVR</button>
              <button className="currency-btn" onClick={() => setCurrency('USD')} style={{ background: currency === 'USD' ? '#fff' : 'transparent', color: currency === 'USD' ? '#0d1b2a' : '#888', boxShadow: currency === 'USD' ? '0 1px 4px rgba(0,0,0,0.1)' : 'none' }}>USD</button>
            </div>
            <label title="Your dollar rate: MVR for 1 USD. Used for the USD figures and for what dollars cost you above it." style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: '#888', whiteSpace: 'nowrap' }}>
              1 USD =
              <input type="number" min="0" step="0.01" inputMode="decimal"
                value={rateText !== '' ? rateText : String(MVR_RATE)}
                onChange={e => { setRateText(e.target.value); if (validRate(e.target.value)) setUsdRate(e.target.value) }}
                onBlur={() => setRateText('')}
                style={{ width: 74, padding: '7px 8px', border: '1px solid #ddd', borderRadius: 8, fontSize: 13, fontFamily: 'inherit', textAlign: 'right' }} />
              MVR
            </label>
          </div>
        }
      />

      {fixCount > 0 && activeTab !== 'checks' && (
        <button onClick={() => setActiveTab('checks')} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', marginBottom: 14, background: '#FFF8E1', border: '1px solid #FFE082', borderRadius: 10, color: '#7a5a00', fontSize: 12.5, fontFamily: 'inherit', cursor: 'pointer', textAlign: 'left' }}>
          <AlertTriangle size={15} style={{ flexShrink: 0 }} />
          <span style={{ flex: 1 }}><b>{fixCount} {fixCount === 1 ? 'gap' : 'gaps'} in your records</b> {fixCount === 1 ? 'puts' : 'put'} these figures off. See what's missing in the Books checklist.</span>
          <ArrowRight size={15} style={{ flexShrink: 0 }} />
        </button>
      )}

      {/* Tabs */}
      <div className="acc-tabs">
        {[['income', 'Income Statement', FileText], ['gst', 'GST / Tax', Receipt], ['balance', 'Balance Sheet', BookOpen], ['cashflow', 'Cash Flow', TrendingUp], ['sheet', 'Business Sheet', Table2], ['transactions', 'Transactions', Calendar], ['monthly', 'Monthly Reports', Calendar], ['journal', 'Journal', BookOpen], ['download', 'Download Documents', Download], ['checks', 'Books checklist', ListChecks], ['audit', 'Audit Pack', ClipboardCheck]].map(([id, label, Icon]) => (
          <button key={id} className="acc-tab" onClick={() => setActiveTab(id)}
            style={{ background: activeTab === id ? '#fff' : 'transparent', color: activeTab === id ? '#0d1b2a' : '#888', boxShadow: activeTab === id ? '0 1px 4px rgba(0,0,0,0.1)' : 'none', fontWeight: activeTab === id ? 700 : 500 }}>
            <Icon size={14} /> {label}
            {id === 'checks' && openChecksCount > 0 && (
              <span style={{ minWidth: 18, height: 18, padding: '0 5px', borderRadius: 9, background: fixCount ? '#E24B4A' : '#FFA500', color: '#fff', fontSize: 11, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{openChecksCount}</span>
            )}
          </button>
        ))}
      </div>

      {/* ── AUDIT PACK ── */}
      {activeTab === 'audit' && <AuditPack onChecklist={() => setActiveTab('checks')} />}

      {/* ── GST / TAX ── */}
      {activeTab === 'gst' && (() => {
        const GST_RATE = 0.08
        const GST_THRESHOLD = 1000000
        const now = new Date()

        // Period revenue
        const sinceDate = gstPeriod === '1m' ? new Date(now.getFullYear(), now.getMonth(), 1)
          : gstPeriod === '3m' ? new Date(now.getFullYear(), now.getMonth() - 3, 1)
          : new Date(now.getFullYear(), now.getMonth() - 12, 1)
        const sinceDateStr = toLocalISO(sinceDate)
        const periodDelivered = orders.filter(o => isRevenue(o) && o.order_date >= sinceDateStr)
        const periodRevenue = periodDelivered.reduce((s, o) => s + netOf(o), 0)

        // Last 12m revenue (for threshold check)
        const last12Start = toLocalISO(new Date(now.getFullYear(), now.getMonth() - 12, 1))
        const last12Revenue = orders.filter(o => isRevenue(o) && o.order_date >= last12Start)
          .reduce((s, o) => s + netOf(o), 0)

        const thresholdPct = Math.min(100, (last12Revenue / GST_THRESHOLD) * 100)
        const exceedsThreshold = last12Revenue >= GST_THRESHOLD

        const gstApplies = gstSettings.tourism || gstSettings.imports || gstSettings.voluntary || exceedsThreshold
        const gstExclusive = periodRevenue / (1 + GST_RATE) // if prices are GST-inclusive
        const gstToRemit = periodRevenue * GST_RATE // if prices are GST-exclusive (standard retail)

        function saveGstSettings(key, val) {
          const next = { ...gstSettings, [key]: val }
          setGstSettings(next)
          localStorage.setItem('bj_gst_settings', JSON.stringify(next))
        }

        const periodLabels = { '1m': 'This Month', '3m': 'Last 3 Months', '12m': 'Last 12 Months' }

        return (
          <div>
            {/* Eligibility */}
            <div className="grid-collapse" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 20 }}>
              <Card>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
                  <div style={{ background: '#f8f7f4', borderRadius: 8, padding: 7 }}><Receipt size={15} color="#FFA500" /></div>
                  <span style={{ fontSize: 14, fontWeight: 700, color: '#0d1b2a' }}>GST Eligibility</span>
                </div>
                {[
                  { key: 'tourism', label: 'We provide tourism goods / services' },
                  { key: 'imports', label: 'We import goods into the Maldives' },
                  { key: 'voluntary', label: 'Voluntarily GST-registered' },
                ].map(({ key, label }) => (
                  <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', borderBottom: '1px solid #f5f5f5', cursor: 'pointer', fontSize: 13 }}>
                    <div onClick={() => saveGstSettings(key, !gstSettings[key])} style={{
                      width: 38, height: 22, borderRadius: 99, background: gstSettings[key] ? '#FFA500' : '#e0e0e0',
                      position: 'relative', transition: 'background 0.2s', flexShrink: 0, cursor: 'pointer'
                    }}>
                      <div style={{ position: 'absolute', top: 3, left: gstSettings[key] ? 18 : 3, width: 16, height: 16, borderRadius: '50%', background: '#fff', transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.2)' }} />
                    </div>
                    <span style={{ color: '#333' }}>{label}</span>
                  </label>
                ))}
                <div style={{ marginTop: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <span style={{ fontSize: 12, color: '#888' }}>Sales threshold (last 12 months)</span>
                    <span style={{ fontSize: 12, fontWeight: 600, color: exceedsThreshold ? '#E24B4A' : '#1D9E75' }}>
                      MVR {last12Revenue.toLocaleString('en', { minimumFractionDigits: 0 })} / 1,000,000
                    </span>
                  </div>
                  <div style={{ height: 8, background: '#f0f0f0', borderRadius: 99, overflow: 'hidden' }}>
                    <div style={{ height: '100%', width: `${thresholdPct}%`, background: thresholdPct >= 100 ? '#E24B4A' : thresholdPct >= 70 ? '#f57f17' : '#1D9E75', borderRadius: 99, transition: 'width 0.6s ease' }} />
                  </div>
                  {exceedsThreshold && <p style={{ fontSize: 11, color: '#E24B4A', marginTop: 6, fontWeight: 500 }}>Threshold exceeded — GST registration mandatory</p>}
                </div>
              </Card>

              <Card>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
                  {gstApplies
                    ? <><div style={{ background: '#fef2f2', borderRadius: 8, padding: 7 }}><AlertTriangle size={15} color="#E24B4A" /></div><span style={{ fontSize: 14, fontWeight: 700, color: '#E24B4A' }}>GST Applies</span></>
                    : <><div style={{ background: '#E1F5EE', borderRadius: 8, padding: 7 }}><CheckCircle size={15} color="#1D9E75" /></div><span style={{ fontSize: 14, fontWeight: 700, color: '#1D9E75' }}>GST Not Required</span></>
                  }
                </div>
                {!gstApplies ? (
                  <p style={{ fontSize: 13, color: '#aaa', lineHeight: 1.6 }}>
                    Based on your settings, you are below the MVR 1M threshold and don't provide tourism goods, import goods, or hold voluntary registration. No GST obligation currently.
                  </p>
                ) : (
                  <p style={{ fontSize: 13, color: '#555', lineHeight: 1.6 }}>
                    GST at <strong>8%</strong> applies to your sales. You must file returns with <strong>MIRA</strong> and remit the GST collected.
                  </p>
                )}
                <div style={{ background: '#f8f7f4', borderRadius: 8, padding: '10px 14px', marginTop: 12, fontSize: 12, color: '#888', display: 'flex', gap: 8 }}>
                  <Info size={13} color="#aaa" style={{ flexShrink: 0, marginTop: 1 }} />
                  GST rate: <strong style={{ color: '#0d1b2a' }}>8%</strong> · Maldives GST Act (Tourism Goods & Services Tax) · Threshold: <strong style={{ color: '#0d1b2a' }}>MVR 1,000,000</strong>
                </div>
              </Card>
            </div>

            {/* GST Calculation */}
            {gstApplies && (
              <>
                <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
                  {Object.entries(periodLabels).map(([v, l]) => (
                    <button key={v} onClick={() => setGstPeriod(v)}
                      style={{ padding: '6px 14px', borderRadius: 99, border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, fontWeight: 600, transition: 'all 0.15s',
                        background: gstPeriod === v ? '#0d1b2a' : '#f0f0f0', color: gstPeriod === v ? '#fff' : '#666' }}>
                      {l}
                    </button>
                  ))}
                </div>

                <div className="grid-collapse" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 14, marginBottom: 16 }}>
                  {[
                    { label: 'Taxable Revenue', value: `MVR ${periodRevenue.toFixed(2)}`, color: '#378ADD', note: periodLabels[gstPeriod] },
                    { label: 'GST Collected (8%)', value: `MVR ${gstToRemit.toFixed(2)}`, color: '#E24B4A', note: 'On GST-exclusive prices' },
                    { label: 'GST Inclusive (8/108)', value: `MVR ${(periodRevenue - gstExclusive).toFixed(2)}`, color: '#f57f17', note: 'If prices include GST' },
                  ].map((s, i) => (
                    <Card key={i} style={{ borderLeft: `4px solid ${s.color}` }}>
                      <div style={{ fontSize: 10, color: '#bbb', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600, marginBottom: 6 }}>{s.label}</div>
                      <div style={{ fontSize: 20, fontWeight: 700, color: s.color }}>{s.value}</div>
                      <div style={{ fontSize: 11, color: '#bbb', marginTop: 3 }}>{s.note}</div>
                    </Card>
                  ))}
                </div>

                {/* GST Remittance card */}
                <div style={{ background: 'linear-gradient(135deg, #0d1b2a 0%, #162538 100%)', borderRadius: 16, padding: '24px 28px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', textTransform: 'uppercase', letterSpacing: '1px', fontWeight: 600, marginBottom: 6 }}>GST to Remit to MIRA — {periodLabels[gstPeriod]}</div>
                    <div style={{ fontSize: 32, fontWeight: 700, color: '#FFA500', letterSpacing: '-1px' }}>MVR {gstToRemit.toFixed(2)}</div>
                    <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.35)', marginTop: 6 }}>Based on {periodLabels[gstPeriod].toLowerCase()} revenue of MVR {periodRevenue.toFixed(2)} × 8%</div>
                  </div>
                  <div style={{ background: 'rgba(255,165,0,0.12)', borderRadius: 14, padding: '14px 18px', textAlign: 'center' }}>
                    <Receipt size={28} color="#FFA500" />
                    <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.35)', marginTop: 6, textTransform: 'uppercase', letterSpacing: '0.5px' }}>File with MIRA</div>
                  </div>
                </div>
              </>
            )}
          </div>
        )
      })()}

      {/* ── INCOME STATEMENT ── */}
      {activeTab === 'income' && (() => {
        const red = '#c62828', green = '#1D9E75'
        const cmp = st.compare
        const tone = x => (x.good == null || Math.abs(x.change) < 0.005 ? '#bbb' : x.good ? green : red)
        const numCell = { textAlign: 'right', whiteSpace: 'nowrap', verticalAlign: 'top' }
        const rowStyle = {
          line: {}, memo: { color: '#888', fontStyle: 'italic' },
          sub: { borderTop: '1px solid #ddd', fontWeight: 700 },
          total: { borderTop: '2px solid #0d1b2a', fontWeight: 800 },
          grand: { borderTop: '3px double #0d1b2a', fontWeight: 800, fontSize: 15 },
        }
        // Why a figure moved, in a few words
        const why = r => {
          if ((r.key === 'sales') && cmp?.salesWhy) {
            const { volume, price } = cmp.salesWhy
            const d = inc.invoices - (prev?.invoices || 0)
            return `${d === 0 ? 'Same number of orders' : `${Math.abs(d)} ${d > 0 ? 'more' : 'fewer'} ${Math.abs(d) === 1 ? 'order' : 'orders'}`} (${signed(volume)}), average order ${fmt(prev?.avgOrder || 0)} → ${fmt(inc.avgOrder)} (${signed(price)})`
          }
          if (r.key === 'goods') return `Cost was ${pctText(inc.netSales > 0 ? inc.goods / inc.netSales * 100 : null)} of sales, against ${pctText(prev?.netSales > 0 ? prev.goods / prev.netSales * 100 : null)}`
          const l = inc.opex.find(o => o.key === r.key)
          if (l) return opexNote(l) || null
          return null
        }
        return (
          <div className="grid-collapse" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2.1fr) minmax(0, 1fr)', gap: 20, alignItems: 'start' }}>
            <Card style={{ maxWidth: '100%' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16, paddingBottom: 16, borderBottom: '2px solid #0d1b2a', gap: 12 }}>
                <div>
                  <div style={{ fontSize: 17, fontWeight: 800, color: '#0d1b2a' }}>{companyName}</div>
                  <div style={{ fontSize: 13, color: '#555', marginTop: 2 }}>Income Statement</div>
                  <div style={{ fontSize: 11, color: '#999', marginTop: 2 }}>{periodLabel}{prev ? ` · compared with ${priorLabel}` : ' · pick a month above to compare it with the one before'}</div>
                </div>
                <button onClick={printIncomeStatement} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 14px', background: '#0d1b2a', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', fontSize: 12, fontFamily: 'inherit', fontWeight: 600, flexShrink: 0 }}>
                  <Download size={13} /> Print / PDF
                </button>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table className="is-table is-compare" style={{ minWidth: prev ? 600 : 0 }}>
                  <thead>
                    <tr style={{ fontSize: 10.5, color: '#999', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                      <th style={{ minWidth: 170 }}></th>
                      <th style={{ ...numCell, padding: '0 12px 8px', fontWeight: 700 }}>{prev ? shortPeriod(periodFilter) : 'Amount'}</th>
                      {prev ? (<>
                        <th style={{ ...numCell, padding: '0 12px 8px', fontWeight: 600 }}>{shortPeriod(priorOf)}</th>
                        <th style={{ ...numCell, padding: '0 12px 8px', fontWeight: 600 }}>Change</th>
                        <th style={{ ...numCell, padding: '0 12px 8px', fontWeight: 600 }}>%</th>
                      </>) : <th style={{ ...numCell, padding: '0 12px 8px', fontWeight: 600 }}>% of sales</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {incomeRows.map((x, i) => {
                      if (x.kind === 'head') return <tr key={i}><td colSpan={prev ? 5 : 3} style={{ fontWeight: 700, color: '#0d1b2a', paddingTop: i ? 18 : 4, fontSize: 12, letterSpacing: '0.6px', textTransform: 'uppercase' }}>{x.label}</td></tr>
                      if (x.kind === 'empty') return <tr key={i}><td colSpan={prev ? 5 : 3} style={{ paddingLeft: 24, color: '#aaa' }}>{x.label}</td></tr>
                      const isLine = x.kind === 'line' || x.kind === 'memo'
                      const color = x.kind === 'grand' || x.kind === 'total' ? (x.cur >= 0 ? green : red) : x.cost && isLine && Math.abs(x.cur) > 0.004 ? red : undefined
                      return (
                        <tr key={i} style={rowStyle[x.kind]}>
                          <td style={{ paddingLeft: isLine ? 24 : 12, paddingTop: x.kind === 'grand' ? 14 : undefined }}>
                            {x.label}
                            {x.margin != null && <span style={{ fontWeight: 400, fontSize: 11, color: '#999' }}> ({pctText(x.margin)})</span>}
                            {x.note && <div style={{ fontSize: 11, color: '#999', fontWeight: 400, fontStyle: 'normal', marginTop: 2, lineHeight: 1.4 }}>{x.note}</div>}
                          </td>
                          <td style={{ ...numCell, color, paddingTop: x.kind === 'grand' ? 14 : undefined }}>{amt(x.cur, x.cost)}</td>
                          {prev ? (<>
                            <td style={{ ...numCell, color: '#999', fontWeight: 400, paddingTop: x.kind === 'grand' ? 14 : undefined }}>{amt(x.prev || 0, x.cost)}</td>
                            <td style={{ ...numCell, color: tone(x), fontWeight: 500, paddingTop: x.kind === 'grand' ? 14 : undefined }}>{signed(x.change)}</td>
                            <td style={{ ...numCell, color: tone(x), fontWeight: 500, paddingTop: x.kind === 'grand' ? 14 : undefined }}>{changePct(x)}</td>
                          </>) : (
                            <td style={{ ...numCell, color: '#999', fontWeight: 400, paddingTop: x.kind === 'grand' ? 14 : undefined }}>{inc.netSales > 0 && x.kind !== 'memo' ? pctText(x.cur / inc.netSales * 100) : ''}</td>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div style={{ marginTop: 16, padding: '8px 12px', background: '#f8f7f4', borderRadius: 8, fontSize: 11, color: '#999', textAlign: 'center', lineHeight: 1.5 }}>
                Sales count when paid or delivered · advertising counts in the month a campaign ran, at the rate of the top-up that paid for it{currency === 'USD' ? ` · 1 USD = ${MVR_RATE} MVR` : ''}
              </div>
            </Card>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {/* Key figures */}
              <div style={{ background: '#fff', borderRadius: 12, padding: '16px 20px', border: '1px solid #eee' }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#0d1b2a', marginBottom: 10 }}>Key figures</div>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                  {cmp && (
                    <thead><tr style={{ fontSize: 10.5, color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                      <th></th><th style={{ textAlign: 'right', fontWeight: 600, padding: '0 0 6px 10px' }}>{shortPeriod(periodFilter)}</th><th style={{ textAlign: 'right', fontWeight: 600, padding: '0 0 6px 10px' }}>{shortPeriod(priorOf)}</th><th style={{ textAlign: 'right', fontWeight: 600, padding: '0 0 6px 10px' }}>Change</th>
                    </tr></thead>
                  )}
                  <tbody>
                    {(cmp ? cmp.metrics : [
                      { label: 'Gross margin', cur: inc.margins.gross },
                      { label: 'Operating margin', cur: inc.margins.operating },
                      { label: 'Net margin', cur: inc.margins.net },
                      { label: 'Running costs as % of sales', cur: inc.margins.opex },
                    ]).map(m => {
                      const better = m.change == null ? null : m.lowerIsBetter ? m.change <= 0 : m.change >= 0
                      const growth = m.label === 'Sales growth' && m.cur != null
                      return (
                        <tr key={m.label} style={{ borderTop: '1px solid #f3f3f3' }}>
                          <td style={{ padding: '7px 0', color: '#555' }}>{m.label}</td>
                          <td style={{ padding: '7px 0 7px 10px', textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 700, color: growth ? (m.cur >= 0 ? green : red) : '#0d1b2a' }}>{growth && m.cur > 0 ? '+' : ''}{pctText(m.cur)}</td>
                          {cmp && <td style={{ padding: '7px 0 7px 10px', textAlign: 'right', whiteSpace: 'nowrap', color: '#999' }}>{m.prev == null ? '' : pctText(m.prev)}</td>}
                          {cmp && <td style={{ padding: '7px 0 7px 10px', textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 600, color: better == null ? '#bbb' : better ? green : red }}>{m.change == null ? '' : `${m.change > 0 ? '+' : ''}${m.change.toFixed(1)} pts`}</td>}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {/* What moved */}
              {cmp && (
                <div style={{ background: '#fff', borderRadius: 12, padding: '16px 20px', border: '1px solid #eee' }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#0d1b2a', marginBottom: 4 }}>Changes worth a look</div>
                  <div style={{ fontSize: 11, color: '#aaa', marginBottom: 10 }}>Lines that moved by at least {fmt(1000)} and 15% since {priorLabel}</div>
                  {cmp.material.length === 0 && <div style={{ fontSize: 12.5, color: '#888' }}>Nothing moved that much — this month looks like the last one.</div>}
                  {cmp.material.map(r => {
                    const note = why(r)
                    return (
                      <div key={r.key} style={{ padding: '9px 0', borderTop: '1px solid #f3f3f3' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13 }}>
                          <span style={{ fontWeight: 600 }}>{r.label}</span>
                          <span style={{ fontWeight: 700, color: r.good ? green : red, whiteSpace: 'nowrap' }}>{signed(r.change)} <span style={{ fontWeight: 500 }}>({changePct(r)})</span></span>
                        </div>
                        <div style={{ fontSize: 11.5, color: '#888', marginTop: 3, lineHeight: 1.45 }}>
                          {r.good ? 'Better' : 'Worse'} for profit{note ? ` · ${note}` : ''}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              {/* Ads by campaign */}
              {inc.ad.byCampaign.length > 0 && (
                <div style={{ background: '#fff', borderRadius: 12, padding: '16px 20px', border: '1px solid #eee' }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#0d1b2a', marginBottom: 8 }}>Advertising by campaign</div>
                  {inc.ad.byCampaign.slice(0, 6).map((c, i) => (
                    <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 12.5, padding: '6px 0', borderTop: '1px solid #f3f3f3' }}>
                      <span style={{ color: '#555', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
                      <span style={{ whiteSpace: 'nowrap' }}><span style={{ color: '#aaa' }}>${money2(c.usd)} · </span><b>{fmt(c.mvr)}</b></span>
                    </div>
                  ))}
                  {inc.ad.byCampaign.length > 6 && <div style={{ fontSize: 11, color: '#aaa', marginTop: 4 }}>and {inc.ad.byCampaign.length - 6} more — see the Business Sheet</div>}
                </div>
              )}
            </div>
          </div>
        )
      })()}

      {/* ── BALANCE SHEET ── */}
      {/* Where the shop stands today. A balance sheet is one day's position, so
          the month picker above doesn't apply — see lib/balanceSheet.js for where
          each line comes from. */}
      {activeTab === 'balance' && (() => {
        const all = st.allTime
        const bs = buildBalanceSheet({
          orders, products, expenses, purchaseOrders, supplierPayments,
          loans, loanPays, cashMoves, usdMoves, reconciliations: recons, settledIds,
        }, { profit: all.netProfit, personal: all.personal, adHeld: st.ad.held, adUnmatched: st.ad.unmatched, pl: all })
        const { assets, liabilities, equity, ratios, detail } = bs
        const longDate = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
        const shortDate = iso => new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
        const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
        const bankSub = detail.anchor
          ? `${detail.anchor.account} statement on ${shortDate(detail.anchor.date)}: ${fmt(detail.anchor.closing)} · since then +${fmt(detail.moneyIn)} in, −${fmt(detail.moneyOut)} out`
          : `From your records: ${fmt(detail.moneyIn)} in − ${fmt(detail.moneyOut)} out`
        const red = '#c62828', green = '#1D9E75'
        const Line = ({ label, sub, val, color }) => (
          <tr>
            <td style={{ paddingLeft: 24 }}>
              {label}
              {sub && <div style={{ fontSize: 11, color: '#999', marginTop: 2, lineHeight: 1.4 }}>{sub}</div>}
            </td>
            <td style={{ textAlign: 'right', fontWeight: 500, verticalAlign: 'top', whiteSpace: 'nowrap', color: color || (val < 0 ? red : undefined) }}>{val < 0 ? `(${fmt(-val)})` : fmt(val)}</td>
          </tr>
        )
        const Heading = ({ children, first }) => <tr><td style={{ fontWeight: 700, color: '#0d1b2a', paddingTop: first ? 0 : 20 }}>{children}</td><td></td></tr>
        const SubHeading = ({ children }) => <tr><td style={{ fontWeight: 600, color: '#888', fontSize: 11.5, paddingLeft: 12, paddingTop: 10, textTransform: 'uppercase', letterSpacing: '0.4px' }}>{children}</td><td></td></tr>
        const Subtotal = ({ label, val }) => (
          <tr style={{ borderTop: '1px solid #ddd' }}>
            <td style={{ fontWeight: 700, paddingLeft: 12 }}>{label}</td>
            <td style={{ textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{fmt(val)}</td>
          </tr>
        )
        const Total = ({ label, val, color, last }) => (
          <tr style={{ borderTop: last ? '3px double #0d1b2a' : '2px solid #0d1b2a' }}>
            <td style={{ fontWeight: 800, fontSize: last ? 15 : 14, paddingTop: last ? 14 : 10 }}>{label}</td>
            <td style={{ textAlign: 'right', fontWeight: 800, fontSize: last ? 16 : 14, paddingTop: last ? 14 : 10, whiteSpace: 'nowrap', color }}>{val < 0 ? `(${fmt(-val)})` : fmt(val)}</td>
          </tr>
        )
        const ratio = v => (v == null ? '—' : `${v.toFixed(2)} : 1`)
        return (
          <div className="grid-collapse" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, alignItems: 'start' }}>
            <Card>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20, paddingBottom: 16, borderBottom: '2px solid #0d1b2a' }}>
                <div>
                  <div style={{ fontSize: 17, fontWeight: 800, color: '#0d1b2a' }}>{companyName}</div>
                  <div style={{ fontSize: 13, color: '#555', marginTop: 2 }}>Balance Sheet</div>
                  <div style={{ fontSize: 11, color: '#999', marginTop: 2 }}>As at {longDate(new Date())}</div>
                </div>
              </div>
              <table className="is-table"><tbody>
                <Heading first>ASSETS</Heading>
                <SubHeading>Current assets</SubHeading>
                <Line label="Bank" sub={bankSub} val={assets.bank} />
                <Line label="Cash in hand" sub="What the Cash page expects in the drawer" val={assets.cash} />
                {Math.abs(assets.dollars) > 0.005 && <Line label="Dollar account" sub={`$${money2(detail.dollars.usd)}, at what you paid for them`} val={assets.dollars} />}
                <Line label="Owed by customers" sub={assets.receivable > 0 ? `${plural(detail.owedCount, 'delivered order line', 'delivered order lines')} not paid yet` : 'Every delivered order is paid'} val={assets.receivable} />
                {assets.adHeld > 0.005 && <Line label="Money in ad accounts, not spent yet" sub={`Top-ups no campaign has used yet${st.ad.heldUsd > 0.005 ? ` ($${money2(st.ad.heldUsd)})` : ''} — it becomes a cost as campaigns run`} val={assets.adHeld} />}
                {assets.prepaid > 0.005 && <Line label="Paid to suppliers, goods not in yet" sub={`${plural(detail.prepaidCount, 'order', 'orders')} paid for that ${detail.prepaidCount === 1 ? "hasn't" : "haven't"} arrived, or paid over the bill`} val={assets.prepaid} />}
                <Line label="Stock (at cost)" sub={`${plural(detail.stockedCount, 'product', 'products')} in stock × cost price`} val={assets.inventory} />
                <Subtotal label="Total current assets" val={assets.current} />
                <SubHeading>Long-term assets</SubHeading>
                <tr><td style={{ paddingLeft: 24, color: '#aaa', fontSize: 12 }}>None — equipment is counted as a cost when it's bought</td><td style={{ textAlign: 'right', color: '#aaa' }}>—</td></tr>
                <Total label="TOTAL ASSETS" val={assets.total} color={green} />

                <Heading>LIABILITIES</Heading>
                <SubHeading>Due within a year</SubHeading>
                <Line label="Owed to suppliers" sub={liabilities.payable > 0.005 ? `${plural(detail.payableCount, 'received order', 'received orders')} not fully paid` : 'Every received order is paid'} val={liabilities.payable} color={liabilities.payable > 0.005 ? red : undefined} />
                {liabilities.loans > 0.005 && <Line label="Loans — next 12 months" sub={`${detail.loanRows.map(l => l.lender).join(', ')} · what the next twelve instalments pay off, without their profit`} val={liabilities.loansCurrent} color={red} />}
                {liabilities.adUnmatched > 0.005 && <Line label="Ad spend not matched to a top-up" sub="Campaigns spent more than the top-ups recorded — add the missing top-up in Ads & Campaigns" val={liabilities.adUnmatched} color={red} />}
                <Subtotal label="Total due within a year" val={liabilities.current} />
                <SubHeading>Long-term</SubHeading>
                {liabilities.loansLong > 0.005
                  ? <Line label="Loans — after 12 months" sub="The rest of the amount borrowed, not future profit" val={liabilities.loansLong} color={red} />
                  : <tr><td style={{ paddingLeft: 24, color: '#aaa', fontSize: 12 }}>{liabilities.loans > 0.005 ? 'None — the loans are paid off within the year' : 'No loans owing'}</td><td style={{ textAlign: 'right', color: '#aaa' }}>—</td></tr>}
                <Total label="TOTAL LIABILITIES" val={liabilities.total} color={red} />

                <Heading>EQUITY</Heading>
                <Line label="Owner's money & earlier trading" sub="Not recorded anywhere, so it's what's left: money you put in and trading from before the system" val={equity.owner} />
                <Line label="Profit kept" sub="Net profit to date, from the Income Statement (All time)" val={equity.profit} />
                {equity.personal > 0.005 && <Line label="Less taken out for personal use" sub="Personal use costs, all time" val={-equity.personal} />}
                <Total label="TOTAL EQUITY" val={equity.total} color={equity.total >= 0 ? green : red} last />
              </tbody></table>
              <div style={{ marginTop: 16, padding: '8px 12px', background: '#f8f7f4', borderRadius: 8, fontSize: 11, color: '#999', textAlign: 'center' }}>
                Assets {amt(assets.total)} − Liabilities {amt(liabilities.total)} = Equity {amt(equity.total)}
              </div>
            </Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="grid-collapse" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                {[
                  { label: 'Total Assets', val: minus(assets.total), color: green },
                  { label: 'Total Liabilities', val: minus(liabilities.total), color: red },
                  { label: 'Net Worth', val: minus(equity.total), color: equity.total >= 0 ? green : red },
                  { label: 'Working capital', val: minus(ratios.workingCapital), color: ratios.workingCapital >= 0 ? green : red, sub: 'Current assets − what\'s due within a year' },
                  { label: 'Current ratio', val: ratio(ratios.current), color: ratios.current == null || ratios.current >= 1 ? '#0d1b2a' : red, sub: 'Above 1 : 1 means you can cover the year\'s bills' },
                  { label: 'Quick ratio', val: ratio(ratios.quick), color: ratios.quick == null || ratios.quick >= 1 ? '#0d1b2a' : '#b26a00', sub: 'The same without stock — money you can reach fast' },
                ].map((m, i) => (
                  <div key={i} style={{ background: '#fff', borderRadius: 12, padding: '14px 18px', border: '1px solid #eee' }}>
                    <div style={{ fontSize: 11, color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>{m.label}</div>
                    <div style={{ fontSize: 19, fontWeight: 800, color: m.color, whiteSpace: 'nowrap' }}>{m.val}</div>
                    {m.sub && <div style={{ fontSize: 11, color: '#aaa', marginTop: 3, lineHeight: 1.4 }}>{m.sub}</div>}
                  </div>
                ))}
              </div>
              {assets.bank < 0 && (
                <div style={{ background: '#FFF8E1', borderRadius: 12, padding: '14px 18px', border: '1px solid #FFE082', fontSize: 12, color: '#7a5a00', lineHeight: 1.5, display: 'flex', gap: 10 }}>
                  <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                  <div>Your records show more paid out of the bank than came in. That's usually money you put in yourself, which isn't recorded anywhere. Save a bank reconciliation and the Bank line will start from your real statement balance.</div>
                </div>
              )}
              <div style={{ background: '#fff', borderRadius: 12, padding: '16px 20px', border: '1px solid #eee', fontSize: 12, color: '#555', lineHeight: 1.55 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#0d1b2a', marginBottom: 8 }}><Info size={14} /> How it's worked out</div>
                <div style={{ marginBottom: 6 }}><b>Bank</b> — {detail.anchor ? 'the closing balance of your last saved bank reconciliation, then everything since that isn\'t ticked off yet: paid orders, loans and cash banked in; costs, supplier payments and loan repayments out.' : 'paid orders, loans and cash banked in; costs, supplier payments and loan repayments out.'} Counted the same way as on the Reconciliation page.</div>
                <div style={{ marginBottom: 6 }}><b>Ad accounts</b> — dollars bought with a top-up sit in the ad account until a campaign spends them, so they're still yours until then.</div>
                <div style={{ marginBottom: 6 }}><b>Suppliers</b> — each batch order (with its freight and fees) against what you've paid on it. Unpaid orders still on their way aren't owed yet.</div>
                <div style={{ marginBottom: 6 }}><b>Loans</b> — split by the monthly instalment: what the next twelve pay off is due within a year, the rest is long-term.</div>
                <div style={{ marginBottom: 6 }}><b>Profit kept</b> — net sales less what they cost, running costs and loan profit, since the start ({fmt(all.netSales)} − {fmt(all.costOfSales)} − {fmt(all.totalOpex)} − {fmt(all.finance)}{Math.abs(all.cashDiff) > 0.005 ? ` ${all.cashDiff >= 0 ? '+' : '−'} ${fmt(Math.abs(all.cashDiff))} cash counts` : ''}).</div>
                <div><b>Owner's money</b> — the one figure nothing records, so it's whatever makes the sheet balance. If it looks wrong, something above is missing from the records.</div>
                {periodFilter !== 'all' && <div style={{ marginTop: 10, color: '#999' }}>A balance sheet shows one day, so this is today's position whichever month is picked above.</div>}
              </div>
            </div>
          </div>
        )
      })()}

      {/* ── CASH FLOW ── */}
      {activeTab === 'cashflow' && (() => {
        const cf = st.cash
        const red = '#c62828', green = '#1D9E75'
        const startLabel = periodFilter === 'all' ? 'the start' : `1 ${new Date(periodFilter + '-01').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}`
        const notes = {
          customers: 'Paid orders, into the bank or the drawer, on the day they were paid',
          suppliers: 'Payments on supplier orders — buying stock is part of trading',
          ads: 'Top-ups into ad accounts when paid, whatever month a campaign spends them',
          running: 'Every other cost, equipment included',
          interest: 'The profit part of loan repayments',
          principal: 'The part of repayments that pays the loan down',
        }
        const Line = ({ k }) => {
          const v = cf.lines[k]
          if (Math.abs(v) < 0.005 && !['customers', 'suppliers', 'running'].includes(k)) return null
          return (
            <tr>
              <td style={{ paddingLeft: 24 }}>
                {CASH_LINES[k].label}
                {notes[k] && <div style={{ fontSize: 11, color: '#999', marginTop: 2, lineHeight: 1.4 }}>{notes[k]}</div>}
              </td>
              <td style={{ textAlign: 'right', verticalAlign: 'top', whiteSpace: 'nowrap', fontWeight: 500, color: v > 0.004 ? green : v < -0.004 ? red : '#999' }}>{v < -0.004 ? `(${fmt(-v)})` : fmt(v)}</td>
            </tr>
          )
        }
        const Sub = ({ label, v }) => (
          <tr style={{ borderTop: '1px solid #eee' }}>
            <td style={{ fontWeight: 700 }}>{label}</td>
            <td style={{ textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap', color: v >= 0 ? green : red }}>{v < 0 ? `(${fmt(-v)})` : fmt(v)}</td>
          </tr>
        )
        const Head = ({ children }) => <tr><td style={{ fontWeight: 700, color: '#0d1b2a', paddingTop: 20 }}>{children}</td><td></td></tr>
        const opKeys = Object.keys(CASH_LINES).filter(k => CASH_LINES[k].section === 'operating')
        const finKeys = Object.keys(CASH_LINES).filter(k => CASH_LINES[k].section === 'financing')
        // Today's bank and cash on the Balance Sheet, to tie the two together
        const showsToday = periodFilter === 'all' || periodFilter >= toLocalISO(new Date()).slice(0, 7)
        let tie = null
        if (showsToday) {
          const bs = buildBalanceSheet({ orders, products, expenses, purchaseOrders, supplierPayments, loans, loanPays, cashMoves, usdMoves, reconciliations: recons, settledIds })
          const onSheet = bs.assets.bank + bs.assets.cash + bs.assets.dollars
          tie = { onSheet, gap: onSheet - cf.close.total }
        }
        return (
          <div className="grid-collapse" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, alignItems: 'start' }}>
            <Card>
              <div style={{ marginBottom: 12, paddingBottom: 16, borderBottom: '2px solid #0d1b2a' }}>
                <div style={{ fontSize: 17, fontWeight: 800, color: '#0d1b2a' }}>{companyName}</div>
                <div style={{ fontSize: 13, color: '#555', marginTop: 2 }}>Cash Flow Statement</div>
                <div style={{ fontSize: 11, color: '#999', marginTop: 2 }}>{periodLabel} · money that actually moved, in the bank and the drawer</div>
              </div>
              <table className="is-table"><tbody>
                <tr><td style={{ fontWeight: 700, color: '#0d1b2a' }}>TRADING (OPERATING)</td><td></td></tr>
                {opKeys.map(k => <Line key={k} k={k} />)}
                <Sub label="Net cash from trading" v={cf.operating} />
                <Head>INVESTING</Head>
                <tr><td style={{ paddingLeft: 24, color: '#aaa', fontSize: 12 }}>None — equipment is counted as a running cost</td><td style={{ textAlign: 'right', color: '#aaa' }}>—</td></tr>
                <Head>FINANCING</Head>
                {finKeys.map(k => <Line key={k} k={k} />)}
                {finKeys.every(k => Math.abs(cf.lines[k]) < 0.005) && <tr><td style={{ paddingLeft: 24, color: '#aaa', fontSize: 12 }}>No loans or money taken out</td><td style={{ textAlign: 'right', color: '#aaa' }}>—</td></tr>}
                <Sub label="Net cash from financing" v={cf.financing} />
                <tr style={{ borderTop: '3px double #0d1b2a' }}>
                  <td style={{ fontWeight: 800, fontSize: 15, paddingTop: 14 }}>NET CHANGE IN CASH</td>
                  <td style={{ textAlign: 'right', fontWeight: 800, fontSize: 16, paddingTop: 14, whiteSpace: 'nowrap', color: cf.net >= 0 ? green : red }}>{cf.net < 0 ? `(${fmt(-cf.net)})` : fmt(cf.net)}</td>
                </tr>
                <tr><td style={{ paddingLeft: 12, color: '#555' }}>Bank + cash at {startLabel}</td><td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: '#555' }}>{amt(cf.open.total)}</td></tr>
                <tr style={{ borderTop: '1px solid #ddd' }}>
                  <td style={{ fontWeight: 700, paddingLeft: 12 }}>
                    Bank + cash at the end
                    <div style={{ fontSize: 11, color: '#999', fontWeight: 400, marginTop: 2 }}>Bank {amt(cf.close.bank)} · drawer {amt(cf.close.cash)}{Math.abs(cf.close.usd) > 0.005 ? <> · dollars {amt(cf.close.usd)}</> : null}</div>
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap', verticalAlign: 'top', color: cf.close.total < 0 ? red : undefined }}>{amt(cf.close.total)}</td>
                </tr>
              </tbody></table>
              {tie && Math.abs(tie.gap) > 0.5 && (
                <div style={{ marginTop: 14, padding: '10px 12px', background: '#f8f7f4', borderRadius: 8, fontSize: 11.5, color: '#777', lineHeight: 1.5 }}>
                  The Balance Sheet shows {amt(tie.onSheet)} in the bank and drawer today, {fmt(Math.abs(tie.gap))} {tie.gap > 0 ? 'more' : 'less'} than your records add up to. It starts from your last saved bank statement, so the gap is money the records don't show — usually money you put in yourself or trading from before the system.
                </div>
              )}
            </Card>
            <div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
                {[
                  { label: 'From trading', v: cf.operating },
                  { label: 'Net change', v: cf.net },
                ].map(m => (
                  <div key={m.label} style={{ background: '#fff', borderRadius: 12, padding: '14px 18px', border: '1px solid #eee' }}>
                    <div style={{ fontSize: 11, color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>{m.label}</div>
                    <div style={{ fontSize: 19, fontWeight: 800, color: m.v >= 0 ? green : red, whiteSpace: 'nowrap' }}>{m.v < 0 ? '−' : ''}{fmt(Math.abs(m.v))}</div>
                  </div>
                ))}
              </div>
              {inc.netProfit !== 0 && (
                <div style={{ background: '#fff', borderRadius: 12, padding: '14px 18px', border: '1px solid #eee', fontSize: 12, color: '#555', lineHeight: 1.55, marginBottom: 16 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#0d1b2a', marginBottom: 6 }}><Info size={14} /> Profit isn't cash</div>
                  Net profit for {periodFilter === 'all' ? 'all time' : periodLabel} is <b style={{ color: inc.netProfit >= 0 ? green : red }}>{amt(inc.netProfit)}</b>; trading {cf.operating >= 0 ? 'brought in' : 'used'} <b style={{ color: cf.operating >= 0 ? green : red }}>{fmt(Math.abs(cf.operating))}</b>.
                  The gap is timing: stock bought before it sells, orders paid before or after delivery, and ad money paid in before campaigns spend it.
                </div>
              )}
              <h3 style={{ fontSize: 14, fontWeight: 700, color: '#0d1b2a', marginBottom: 14 }}>Monthly cash flow</h3>
              {cf.monthly.slice(0, 6).map(([m, flow]) => {
                const net = flow.in - flow.out
                return (
                  <div key={m} style={{ background: '#fff', borderRadius: 10, border: '1px solid #eee', padding: '12px 16px', marginBottom: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                      <span style={{ fontWeight: 600, fontSize: 13 }}>{new Date(m + '-01').toLocaleDateString('en', { month: 'long', year: 'numeric' })}</span>
                      <span style={{ fontWeight: 700, color: net >= 0 ? green : red }}>{net >= 0 ? '+' : '−'}{fmt(Math.abs(net))}</span>
                    </div>
                    <div style={{ display: 'flex', gap: 16, fontSize: 12 }}>
                      <span style={{ color: green }}>▲ {fmt(flow.in)}</span>
                      <span style={{ color: red }}>▼ {fmt(flow.out)}</span>
                    </div>
                  </div>
                )
              })}
              {cf.monthly.length === 0 && <p style={{ color: '#aaa', fontSize: 13 }}>No cash flow data yet.</p>}
            </div>
          </div>
        )
      })()}

      {/* ── TRANSACTIONS ── */}
      {activeTab === 'transactions' && (() => {
        const allTxn = [
          ...orders.filter(o => inPeriod(o.order_date)).map(o => ({
            date: o.order_date, type: 'sale', ref: o.invoice_number || `ORD-${o.id?.slice(0,6)}`,
            description: `Sale: ${o.product_name} ×${o.qty} — ${o.customer_name || 'Walk-in'}`,
            amount: netOf(o), direction: 'in',
            status: o.status, payment: o.payment_status || 'unpaid', channel: o.channel
          })),
          ...expenses.filter(e => inPeriod(e.expense_date)).map(e => ({
            date: e.expense_date, type: 'expense', ref: `EXP-${e.id?.slice(0,6)}`,
            description: `${e.category}: ${e.description}`,
            amount: Number(e.amount || 0), direction: 'out', status: 'done', payment: 'paid'
          })),
          ...purchaseOrders.filter(po => inPeriod(po.order_date)).map(po => ({
            date: po.order_date, type: po.cost_type === 'extra' ? 'cost' : 'purchase', ref: `PO-${po.id?.slice(0,6)}`,
            description: po.cost_type === 'extra'
              ? `Import cost: ${po.product_name} — ${supName(po)}`
              : `Purchase: ${po.product_name} ×${po.qty} from ${supName(po)}`,
            amount: Number(po.total_cost || 0), direction: 'out', status: po.status, payment: po.status === 'received' ? 'paid' : 'pending'
          })),
          ...loans.filter(l => inPeriod(l.received_date || l.taken_on)).map(l => ({
            date: l.received_date || l.taken_on, type: 'loan', ref: l.reference || `LOAN-${l.id?.slice(0,6)}`,
            description: `Loan received from ${l.lender || 'lender'}${l.purpose ? ` — ${l.purpose}` : ''}`,
            amount: num(l.amount), direction: 'in', status: 'received', payment: 'paid'
          })),
          ...loanPays.filter(p => inPeriod(p.paid_on)).map(p => {
            const l = loans.find(x => x.id === p.loan_id)
            return {
              date: p.paid_on, type: 'repayment', ref: p.reference || `LP-${p.id?.slice(0,6)}`,
              description: `Loan repayment to ${l?.lender || 'lender'}`
                + (p.account ? ` from ${p.account}` : '')
                + (num(p.profit) > 0 ? ` (${fmt(num(p.principal))} principal + ${fmt(num(p.profit))} profit)` : ''),
              amount: num(p.amount), direction: 'out', status: 'done', payment: 'paid'
            }
          }),
        ].sort((a,b) => new Date(b.date) - new Date(a.date))

        const totalIn = allTxn.filter(t=>t.direction==='in').reduce((s,t)=>s+t.amount,0)
        const totalOut = allTxn.filter(t=>t.direction==='out').reduce((s,t)=>s+t.amount,0)

        return (
          <div>
            <div className="grid-collapse" style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 14, marginBottom: 20 }}>
              {[
                { label: 'Total in', val: totalIn, color: '#1D9E75' },
                { label: 'Total out', val: totalOut, color: '#c62828' },
                { label: 'Net', val: totalIn - totalOut, color: (totalIn-totalOut) >= 0 ? '#1D9E75' : '#c62828' },
              ].map((m,i) => (
                <div key={i} style={{ background: '#fff', borderRadius: 12, padding: '16px 20px', border: '1px solid #eee' }}>
                  <div style={{ fontSize: 11, color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>{m.label}</div>
                  <div style={{ fontSize: 22, fontWeight: 800, color: m.color }}>{fmt(m.val)}</div>
                </div>
              ))}
            </div>
            <Card>
              <h3 style={{ fontSize: 14, fontWeight: 700, color: '#0d1b2a', marginBottom: 16 }}>All transactions</h3>
              {allTxn.length === 0 ? <p style={{ color: '#aaa', fontSize: 13, textAlign: 'center', padding: '30px 0' }}>No transactions in this period.</p> : (
                <div style={{ border: '1px solid #eee', borderRadius: 10, overflow: 'hidden' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead><tr style={{ background: '#fafafa' }}>
                      {['Date','Ref','Description','Type','Amount',''].map(h => (
                        <th key={h} style={{ padding: '8px 12px', textAlign: 'left', fontSize: 11, color: '#999', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.4px', borderBottom: '1px solid #eee' }}>{h}</th>
                      ))}
                    </tr></thead>
                    <tbody>
                      {allTxn.map((t, i) => (
                        <tr key={i} style={{ borderBottom: i < allTxn.length-1 ? '1px solid #f5f5f5' : 'none' }}>
                          <td style={{ padding: '9px 12px', color: '#888', fontSize: 12, whiteSpace: 'nowrap' }}>{t.date}</td>
                          <td style={{ padding: '9px 12px', fontSize: 11, fontFamily: 'monospace', color: '#aaa' }}>{t.ref}</td>
                          <td style={{ padding: '9px 12px', fontWeight: 500, maxWidth: 260 }}>{t.description}</td>
                          <td style={{ padding: '9px 12px' }}>
                            <span style={{ padding: '2px 8px', borderRadius: 99, fontSize: 11, fontWeight: 600,
                              background: t.type==='sale' ? '#E1F5EE' : t.type==='expense' ? '#FCEBEB' : t.type==='cost' ? '#FFF3D6' : '#EEF4FF',
                              color: t.type==='sale' ? '#1D9E75' : t.type==='expense' ? '#c62828' : t.type==='cost' ? '#b8740a' : '#378ADD' }}>
                              {t.type}
                            </span>
                          </td>
                          <td style={{ padding: '9px 12px', fontWeight: 700, color: t.direction==='in' ? '#1D9E75' : '#c62828', whiteSpace: 'nowrap' }}>
                            {t.direction==='in' ? '+' : '-'}{fmt(t.amount)}
                          </td>
                          <td style={{ padding: '9px 12px' }}>
                            <span style={{ fontSize: 11, color: t.payment==='paid' ? '#1D9E75' : '#f57f17', fontWeight: 600 }}>{t.payment}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        )
      })()}

      {/* ── MONTHLY REPORTS ── */}
      {activeTab === 'monthly' && (
        <>
          <Card style={{ marginBottom: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div>
                <h3 style={{ fontSize: 14, fontWeight: 700, margin: 0, color: '#0d1b2a' }}>Monthly costs by category</h3>
                <p style={{ fontSize: 12, color: '#999', margin: '4px 0 0' }}>Last 6 months — in {currency}</p>
              </div>
              <button onClick={downloadMonthlyCostsCSV} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 14px', background: '#f0f0f0', color: '#333', border: 'none', borderRadius: 8, cursor: 'pointer', fontSize: 12, fontFamily: 'inherit', fontWeight: 600 }}>
                <Download size={13} /> Download CSV
              </button>
            </div>
            <div className="matrix-wrap" style={{ overflowX: 'auto' }}>
              <table className="matrix-table">
                <thead>
                  <tr>
                    <th>Category</th>
                    {last6.map(m => <th key={m}>{mLabel(m)}</th>)}
                    <th style={{ borderLeft: '2px solid #eee' }}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.keys(monthlyMatrix).filter(c => Object.values(monthlyMatrix[c] || {}).some(v => v > 0)).map(cat => {
                    const rowTotal = Object.values(monthlyMatrix[cat] || {}).reduce((s, v) => s + v, 0)
                    return (
                      <tr key={cat}>
                        <td>{cat}</td>
                        {last6.map(m => { const v = monthlyMatrix[cat]?.[m] || 0; return <td key={m} style={{ color: v > 0 ? '#c62828' : '#ccc' }}>{v > 0 ? fmt(v) : '—'}</td> })}
                        <td style={{ fontWeight: 700, color: '#c62828', borderLeft: '2px solid #eee' }}>{fmt(rowTotal)}</td>
                      </tr>
                    )
                  })}
                  <tr style={{ borderTop: '2px solid #0d1b2a' }}>
                    <td style={{ fontWeight: 800 }}>TOTAL</td>
                    {last6.map(m => { const t = Object.values(monthlyMatrix).reduce((s, row) => s + (row[m] || 0), 0); return <td key={m} style={{ fontWeight: 700, color: '#c62828' }}>{t > 0 ? fmt(t) : '—'}</td> })}
                    <td style={{ fontWeight: 800, color: '#c62828', borderLeft: '2px solid #eee' }}>{fmt(Object.values(monthlyMatrix).reduce((s, r) => s + Object.values(r).reduce((a, b) => a + b, 0), 0))}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {expenses.length === 0 && <p style={{ color: '#aaa', fontSize: 13, textAlign: 'center', padding: '20px 0' }}>No cost data yet.</p>}
          </Card>
          <Card>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <h3 style={{ fontSize: 14, fontWeight: 700, margin: 0, color: '#0d1b2a' }}>Monthly summary</h3>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="matrix-table">
                <thead><tr><th>Month</th><th>Revenue</th><th>Costs</th><th>Profit</th></tr></thead>
                <tbody>
                  {last6.slice().reverse().map(m => {
                    const rev = monthlyRevenue[m] || 0
                    const cost = Object.values(monthlyMatrix).reduce((s, row) => s + (row[m] || 0), 0)
                    const profit = rev - cost
                    return (
                      <tr key={m}>
                        <td>{new Date(m + '-01').toLocaleDateString('en', { month: 'long', year: 'numeric' })}</td>
                        <td style={{ color: '#1D9E75', fontWeight: 600 }}>{fmt(rev)}</td>
                        <td style={{ color: '#c62828', fontWeight: 600 }}>({fmt(cost)})</td>
                        <td style={{ fontWeight: 700, color: profit >= 0 ? '#1D9E75' : '#c62828' }}>{fmt(profit)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      {/* ── JOURNAL ── */}
      {activeTab === 'journal' && (
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
            <div>
              <h3 style={{ fontSize: 14, fontWeight: 700, margin: 0, color: '#0d1b2a' }}>General Journal (Double-Entry)</h3>
              <p style={{ fontSize: 12, color: '#999', margin: '4px 0 0' }}>Auto-generated from sales, costs and purchases</p>
            </div>
            <button onClick={downloadJournalCSV} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 14px', background: '#f0f0f0', color: '#333', border: 'none', borderRadius: 8, cursor: 'pointer', fontSize: 12, fontFamily: 'inherit', fontWeight: 600 }}>
              <Download size={13} /> Download CSV
            </button>
          </div>
          {journalFiltered.length === 0 ? <p style={{ color: '#aaa', fontSize: 13, textAlign: 'center', padding: '30px 0' }}>No transactions in this period.</p>
            : journalFiltered.map((j, i) => (
              <div key={i} style={{ marginBottom: 14, border: '1px solid #f0f0f0', borderRadius: 10, overflow: 'hidden' }}>
                <div style={{ background: '#fafafa', padding: '8px 14px', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                  <div style={{ fontSize: 12 }}>
                    <span style={{ fontWeight: 700, color: '#0d1b2a' }}>{j.date}</span>
                    <span style={{ color: '#aaa', marginLeft: 10 }}>{j.ref}</span>
                  </div>
                  <div style={{ fontSize: 12, color: '#666' }}>{j.desc}</div>
                </div>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                  <thead><tr style={{ borderBottom: '1px solid #f0f0f0' }}>
                    <th style={{ textAlign: 'left', padding: '6px 14px', fontWeight: 500, color: '#999', fontSize: 11 }}>ACCOUNT</th>
                    <th style={{ textAlign: 'right', padding: '6px 14px', fontWeight: 500, color: '#999', fontSize: 11 }}>DEBIT</th>
                    <th style={{ textAlign: 'right', padding: '6px 14px', fontWeight: 500, color: '#999', fontSize: 11 }}>CREDIT</th>
                  </tr></thead>
                  <tbody>
                    {j.entries.map((e, k) => (
                      <tr key={k} style={{ borderBottom: k < j.entries.length - 1 ? '1px solid #fafafa' : 'none' }}>
                        <td style={{ padding: '7px 14px', paddingLeft: e.credit > 0 ? 34 : 14 }}>{e.account}</td>
                        <td style={{ padding: '7px 14px', textAlign: 'right', fontWeight: 600, color: '#1565c0' }}>{e.debit > 0 ? fmt(e.debit) : ''}</td>
                        <td style={{ padding: '7px 14px', textAlign: 'right', fontWeight: 600, color: '#2e7d32' }}>{e.credit > 0 ? fmt(e.credit) : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
        </Card>
      )}

      {/* ── DOWNLOAD DOCUMENTS ── */}
      {activeTab === 'download' && (
        <>
          <div style={{ marginBottom: 20, padding: '14px 18px', background: '#f8f7f4', borderRadius: 12, fontSize: 13, color: '#666' }}>
            💡 All downloads are based on the period selected in the filter above. CSV files open in Excel or Google Sheets.
          </div>
          <div className="dl-grid">
            {[
              { title: 'Business Summary', desc: 'One-page sheet: performance, cashflow, inventory, shipment & forecast', icon: '📊', action: () => exportBusinessSummary(undefined, undefined, MVR_RATE), label: 'Download Excel' },
              { title: 'MIRA Schedule 2 — Financial Position', desc: 'The official MIRA balance-sheet form, auto-filled with your inventory, cash, receivables, payables, loans & equity. Review & add your TIN before filing.', icon: '🏛️', action: downloadFinancialPosition, label: 'Download PDF' },
              { title: 'Income Statement', desc: 'Sales, cost of sales, running costs & profit — a month is compared with the one before', icon: '📄', action: downloadIncomeStatementCSV, label: 'Download CSV', secondary: printIncomeStatement, secondaryLabel: 'Print / PDF' },
              { title: 'Monthly Cost Report', desc: 'Costs broken down by category per month', icon: '📅', action: downloadMonthlyCostsCSV, label: 'Download CSV' },
              { title: 'General Journal', desc: 'All double-entry accounting records', icon: '📖', action: downloadJournalCSV, label: 'Download CSV' },
              { title: 'Orders Report', desc: 'All sales orders with details', icon: '🛒', action: downloadOrdersCSV, label: 'Download CSV' },
              { title: 'Cost Detail Report', desc: 'All expenses with categories', icon: '💰', action: downloadCostsCSV, label: 'Download CSV' },
              { title: 'Customer List', desc: 'All customer contact information', icon: '👥', action: downloadCustomersCSV, label: 'Download CSV' },
              { title: 'Inventory Valuation', desc: 'Every product with stock value at cost & retail', icon: '📦', action: downloadInventoryValuationCSV, label: 'Download CSV' },
              { title: 'Sales by Product', desc: 'Units, revenue, cost, profit & margin per product', icon: '🏷️', action: downloadSalesByProductCSV, label: 'Download CSV' },
              { title: 'Sales by Category', desc: 'Revenue & profit grouped by category', icon: '🧩', action: downloadSalesByCategoryCSV, label: 'Download CSV' },
              { title: 'Sales by Customer', desc: 'Orders, total spent & unpaid per customer', icon: '🧑‍🤝‍🧑', action: downloadSalesByCustomerCSV, label: 'Download CSV' },
              { title: 'Unpaid Invoices', desc: 'Money owed to you — receivables to chase', icon: '⏳', action: downloadReceivablesCSV, label: 'Download CSV' },
              { title: 'Low Stock / Reorder', desc: 'Products at or below their low-stock alert', icon: '⚠️', action: downloadLowStockCSV, label: 'Download CSV' },
              { title: 'Supplier Purchases', desc: 'All batch orders bought from suppliers', icon: '🚚', action: downloadPurchasesCSV, label: 'Download CSV' },
              { title: 'Price List', desc: 'In-stock products & prices — shareable', icon: '📋', action: downloadPriceListCSV, label: 'Download CSV' },
              { title: 'Loan Statement', desc: 'Tenure, grace, rate, payable, paid & remaining', icon: '🏦', action: downloadLoansCSV, label: 'Download CSV' },
              { title: 'Loan Payments', desc: 'Every repayment with its principal/profit split & slip', icon: '🧾', action: downloadLoanPaymentsCSV, label: 'Download CSV' },
            ].map((doc, i) => (
              <div key={i} className="dl-card">
                <div style={{ fontSize: 28 }}>{doc.icon}</div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14, color: '#0d1b2a', marginBottom: 4 }}>{doc.title}</div>
                  <div style={{ fontSize: 12, color: '#999' }}>{doc.desc}</div>
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
                  <button onClick={doc.action} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 14px', background: '#FFA500', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', fontSize: 12, fontFamily: 'inherit', fontWeight: 600 }}>
                    <Download size={13} /> {doc.label}
                  </button>
                  {doc.secondary && (
                    <button onClick={doc.secondary} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 14px', background: '#0d1b2a', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', fontSize: 12, fontFamily: 'inherit', fontWeight: 600 }}>
                      <Download size={13} /> {doc.secondaryLabel}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {activeTab === 'sheet' && <FinancialBusiness currency={currency} rate={MVR_RATE} />}

      {/* ── BOOKS CHECKLIST ── */}
      {activeTab === 'checks' && (() => {
        const todo = checks.filter(c => !c.ok)
        const done = checks.filter(c => c.ok)
        const green = '#1D9E75', red = '#E24B4A', amber = '#E08A00'
        const toggle = id => setOpenChecks(o => ({ ...o, [id]: !o[id] }))
        const Row = ({ r, c }) => (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 0', borderTop: '1px solid #f3f3f3', fontSize: 12.5 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, color: '#0d1b2a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</div>
              {r.sub && <div style={{ fontSize: 11.5, color: '#999', marginTop: 1 }}>{r.sub}</div>}
            </div>
            {r.amount != null && <div style={{ whiteSpace: 'nowrap', fontWeight: 600, color: '#555' }}>{fmt(r.amount)}</div>}
            {c.refile && r.expense && (
              <select aria-label={`Kind of cost for ${r.label}`} value="" onChange={ev => refile(r.expense, ev.target.value)}
                style={{ padding: '6px 8px', border: '1px solid #ddd', borderRadius: 7, fontSize: 12, fontFamily: 'inherit', background: '#fff', maxWidth: 170 }}>
                <option value="">Move to…</option>
                {COST_CATEGORY_NAMES.filter(n => n !== 'Other').map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            )}
          </div>
        )
        const Item = ({ c }) => {
          const open = !!openChecks[c.id]
          const shown = open ? c.rows : c.rows.slice(0, c.refile ? 6 : 3)
          const color = c.ok ? green : c.level === 'fix' ? red : amber
          return (
            <div style={{ background: '#fff', borderRadius: 12, border: '1px solid #eee', borderLeft: `4px solid ${color}`, padding: '14px 18px' }}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                {c.ok ? <CheckCircle size={18} color={green} style={{ flexShrink: 0, marginTop: 1 }} /> : <AlertTriangle size={18} color={color} style={{ flexShrink: 0, marginTop: 1 }} />}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                    <div style={{ fontWeight: 700, fontSize: 14, color: '#0d1b2a' }}>
                      {c.title}
                      {!c.ok && <span style={{ marginLeft: 8, fontSize: 10.5, fontWeight: 700, color, textTransform: 'uppercase', letterSpacing: '0.5px' }}>{c.level === 'fix' ? 'Figures off' : 'Tidy up'}</span>}
                    </div>
                    {!c.ok && c.amount != null && Math.abs(c.amount) > 0.005 && <div style={{ fontWeight: 700, fontSize: 13, color: '#555', whiteSpace: 'nowrap' }}>{c.amount < 0 ? `−${fmt(-c.amount)}` : fmt(c.amount)}</div>}
                  </div>
                  <div style={{ fontSize: 12.5, color: '#666', marginTop: 4, lineHeight: 1.5 }}>{c.detail}</div>
                  {!c.ok && c.rows.length > 0 && (
                    <div style={{ marginTop: 8 }}>
                      {shown.map((r, i) => <Row key={r.id || i} r={r} c={c} />)}
                      {c.rows.length > shown.length || open ? (
                        <button onClick={() => toggle(c.id)} style={{ marginTop: 6, background: 'none', border: 'none', padding: 0, color: '#0d1b2a', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <ChevronDown size={13} style={{ transform: open ? 'rotate(180deg)' : 'none' }} /> {open ? 'Show fewer' : `Show all ${c.rows.length}`}
                        </button>
                      ) : null}
                    </div>
                  )}
                  {!c.ok && (
                    <button onClick={() => goTo(c.page)} style={{ marginTop: 10, display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', background: '#0d1b2a', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', fontSize: 12, fontFamily: 'inherit', fontWeight: 600 }}>
                      Go to {c.pageLabel} <ArrowRight size={13} />
                    </button>
                  )}
                </div>
              </div>
            </div>
          )
        }
        return (
          <div style={{ maxWidth: 860 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16, padding: '14px 18px', background: todo.length ? '#fff' : '#E8F5EF', border: '1px solid #eee', borderRadius: 12 }}>
              <ListChecks size={22} color={todo.length ? '#0d1b2a' : green} style={{ flexShrink: 0 }} />
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 800, fontSize: 15, color: '#0d1b2a' }}>
                  {todo.length ? `${todo.length} ${todo.length === 1 ? 'thing' : 'things'} to sort out` : 'Your records are complete'}
                  <span style={{ fontWeight: 500, fontSize: 12.5, color: '#999', marginLeft: 8 }}>{done.length} of {checks.length} checks passed</span>
                </div>
                <div style={{ fontSize: 12.5, color: '#777', marginTop: 3, lineHeight: 1.5 }}>
                  The reports only add up what's recorded. Each check below looks for one kind of missing record, says what it does to the figures, and where to fix it. It updates as you fix things.
                </div>
              </div>
            </div>
            {refileErr && <div style={{ marginBottom: 12, padding: '10px 14px', background: '#FDECEA', borderRadius: 8, color: '#c62828', fontSize: 12.5 }}>Couldn't move that cost: {refileErr}</div>}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {todo.map(c => <Item key={c.id} c={c} />)}
            </div>
            {done.length > 0 && (
              <>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#999', textTransform: 'uppercase', letterSpacing: '0.6px', margin: '22px 0 10px' }}>Done</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {done.map(c => <Item key={c.id} c={c} />)}
                </div>
              </>
            )}
          </div>
        )
      })()}
    </div>
  )
}
