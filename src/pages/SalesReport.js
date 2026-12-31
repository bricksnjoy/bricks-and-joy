// Sales Report — what sold between any two dates, by day, week or month.
//
// Built for the end of a week or a month: pick the dates (or a ready-made range
// like "Last month"), and see how much went out, what it made, how each toy did
// period by period, which period was best, and what sat on the shelf unsold.
// Every figure comes from src/lib/salesReport.js, which counts sales the way
// Financial Reports does, so the two pages agree.
//
// The orders are read once; changing the dates, the grouping or a filter is
// worked out in the browser, so moving between weeks is instant.

import DateField from '../components/DateField'
import React, { useEffect, useMemo, useState } from 'react'
import * as XLSX from 'xlsx'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine, Cell } from 'recharts'
import {
  CalendarRange, Download, Printer, Search, X, ArrowUpRight, ArrowDownRight, Minus, Info,
  Package, ShoppingBag, Coins, Receipt, RotateCcw, Gauge, Trophy, ChevronRight, AlertTriangle, RefreshCw,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { startMarginCheck, openAnalysis } from '../lib/marginCheck'
import { PageHeader, Card, Button, Spinner, Modal, useToast, Toasts } from '../components/UI'
import { getSettings } from '../lib/settings'
import { localToday } from '../lib/dates'
import { netOf } from '../lib/money'
import { escapeHtml } from '../lib/escapeHtml'
import { printHtml } from '../lib/printWindow'
import {
  PRESETS, presetRange, buildSalesReport, fmtRange, fmtDate, fmtDay, pctChange, isISODate,
} from '../lib/salesReport'

const STORE_KEY = 'bnj_sales_report_v1'
const ORANGE = '#FFA500'
const NAVY = '#0d1b2a'
const GREEN = '#1D9E75'
const RED = '#E24B4A'
const MUTED = '#8a8f98'

const GRAINS = [
  { key: 'day', label: 'Day', title: 'Day by day', one: 'day' },
  { key: 'week', label: 'Week', title: 'Week by week', one: 'week' },
  { key: 'month', label: 'Month', title: 'Month by month', one: 'month' },
]
const METRICS = [
  { key: 'units', label: 'Items sold' },
  { key: 'revenue', label: 'Sales' },
  { key: 'profit', label: 'Profit' },
]
const SORTS = [
  { key: 'units', label: 'Most sold' },
  { key: 'revenue', label: 'Highest sales' },
  { key: 'profit', label: 'Most profit' },
  { key: 'stock', label: 'Lowest stock' },
  { key: 'name', label: 'Name A–Z' },
]
const STATUS_LABEL = { delivered: 'Delivered', transit: 'Dispatched', created: 'Order created', review: 'Under review', pending: 'Pending', cancelled: 'Cancelled' }
const ROWS_STEP = 60

function loadPrefs() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || 'null') || {} } catch { return {} }
}

/** Where to start: the last choice, with a ready-made range moved up to today. */
function initialState() {
  const p = loadPrefs()
  const today = localToday()
  const weekStart = p.weekStart === 1 ? 1 : 0
  const grain = GRAINS.some(g => g.key === p.grain) ? p.grain : 'week'
  const preset = p.preset === 'custom' || PRESETS.some(x => x.key === p.preset) ? p.preset : 'thisMonth'
  if (preset === 'custom' && isISODate(p.from) && isISODate(p.to) && p.from <= p.to) {
    return { preset, from: p.from, to: p.to, grain, weekStart, includeOpen: !!p.includeOpen }
  }
  const key = preset === 'custom' ? 'thisMonth' : preset
  const [from, to] = presetRange(key, today, weekStart)
  return { preset: key, from, to, grain, weekStart, includeOpen: !!p.includeOpen }
}

export default function SalesReport() {
  const [orders, setOrders] = useState([])
  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [st, setSt] = useState(initialState)
  const [category, setCategory] = useState('')
  const [channel, setChannel] = useState('')
  const [metric, setMetric] = useState('units')
  const [selected, setSelected] = useState(null)        // index of one period to look at alone
  const [tab, setTab] = useState('sold')                 // 'sold' | 'notsold'
  const [view, setView] = useState('totals')             // 'totals' | 'grid'
  const [sortBy, setSortBy] = useState('units')
  const [search, setSearch] = useState('')
  const [showRows, setShowRows] = useState(ROWS_STEP)
  const [showAllPeriods, setShowAllPeriods] = useState(false)
  const [reordering, setReordering] = useState(false)
  const [detail, setDetail] = useState(null)             // product row opened in full
  const toast = useToast()

  const currency = getSettings().currency || 'MVR'
  const money = (n, dp = 0) => `${currency} ${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp })}`
  const count = n => Number(n || 0).toLocaleString()

  useEffect(() => { load() }, [])
  async function load() {
    setLoading(true); setLoadError('')
    const [o, p] = await Promise.all([
      supabase.from('orders')
        .select('id, product_id, product_name, qty, unit_price, total_price, discount, status, payment_status, order_date, channel, invoice_number, customer_id, customer_name, unit_cost, refund_amount')
        .order('order_date'),
      supabase.from('products')
        .select('id, name, category, brand, sku, photo_url, stock_qty, cost_price, sell_price, discontinued, created_at')
        .order('name'),
    ])
    if (o.error || p.error) setLoadError((o.error || p.error).message || 'Could not load sales')
    setOrders(o.data || [])
    setProducts(p.data || [])
    setLoading(false)
  }

  // Remember the choice for next time
  useEffect(() => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(st)) } catch { /* private browsing */ }
  }, [st])

  // A new range or grouping starts from the top
  useEffect(() => { setSelected(null); setShowRows(ROWS_STEP); setShowAllPeriods(false) }, [st.from, st.to, st.grain, st.weekStart, category, channel])

  function pickPreset(key) {
    const def = PRESETS.find(p => p.key === key)
    const [from, to] = presetRange(key, localToday(), st.weekStart)
    setSt(s => ({ ...s, preset: key, from, to, grain: def?.grain || s.grain }))
  }
  function setFrom(v) {
    if (!isISODate(v)) return
    setSt(s => ({ ...s, preset: 'custom', from: v, to: v > s.to ? v : s.to }))
  }
  function setTo(v) {
    if (!isISODate(v)) return
    setSt(s => ({ ...s, preset: 'custom', to: v, from: v < s.from ? v : s.from }))
  }
  function setWeekStart(v) {
    setSt(s => {
      if (s.preset === 'thisWeek' || s.preset === 'lastWeek') {
        const [from, to] = presetRange(s.preset, localToday(), v)
        return { ...s, weekStart: v, from, to }
      }
      return { ...s, weekStart: v }
    })
  }

  const categories = useMemo(() => [...new Set(products.map(p => p.category).filter(Boolean))].sort(), [products])
  const channels = useMemo(() => [...new Set(orders.map(o => o.channel || 'Not set'))].sort(), [orders])

  const report = useMemo(() => buildSalesReport({
    orders, products, from: st.from, to: st.to, grain: st.grain, weekStart: st.weekStart,
    includeOpen: st.includeOpen, category, channel,
  }), [orders, products, st, category, channel])

  const grain = GRAINS.find(g => g.key === st.grain) || GRAINS[1]
  const sel = selected != null && report.periods[selected] ? selected : null
  const selPeriod = sel != null ? report.periods[sel] : null
  const { totals, previous } = report

  // The product list: the whole range, or the one period picked on the chart
  const productRows = useMemo(() => {
    const q = search.trim().toLowerCase()
    let rows = report.products.map(r => {
      if (sel == null) return r
      const b = r.byBucket[sel]
      return { ...r, units: b.units, revenue: b.revenue, cost: b.cost, profit: b.profit, margin: b.revenue > 0 && !r.costMissing ? b.profit / b.revenue * 100 : null }
    }).filter(r => r.units > 0 || r.revenue > 0)
    const base = rows.reduce((s, r) => s + r.revenue, 0)
    rows = rows.map(r => ({ ...r, share: base > 0 ? r.revenue / base * 100 : 0 }))
    if (q) rows = rows.filter(r => [r.name, r.category, r.brand, r.sku].some(v => String(v || '').toLowerCase().includes(q)))
    const by = {
      units: (a, b) => (b.units - a.units) || (b.revenue - a.revenue),
      revenue: (a, b) => (b.revenue - a.revenue) || (b.units - a.units),
      profit: (a, b) => (b.profit - a.profit) || (b.units - a.units),
      stock: (a, b) => ((a.stock ?? Infinity) - (b.stock ?? Infinity)) || (b.units - a.units),
      name: (a, b) => a.name.localeCompare(b.name),
    }[sortBy]
    return rows.sort((a, b) => by(a, b) || a.name.localeCompare(b.name))
  }, [report, sel, search, sortBy])

  const notSoldRows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? report.notSold.filter(r => [r.name, r.category, r.brand].some(v => String(v || '').toLowerCase().includes(q))) : report.notSold
  }, [report, search])

  // The whole-range row for a product, whatever period is being looked at
  const fullByKey = useMemo(() => new Map(report.products.map(r => [r.key, r])), [report])
  const openDetail = r => setDetail(fullByKey.get(r.key) || r)

  const compareLabel = `vs ${fmtRange(previous.from, previous.to)}`
  const days = totals.days

  // Everything that sold in these dates goes to Order Analysis as a draft, one
  // line per toy at the quantity sold; more toys can be added there
  const reorderRows = useMemo(() => productRows.filter(r => r.id && r.units > 0), [productRows])
  async function reorder() {
    if (!reorderRows.length) { toast.info('Nothing sold in these dates to reorder'); return }
    setReordering(true)
    try {
      const range = fmtRange(st.from, st.to)
      const made = await startMarginCheck({
        rows: reorderRows.map(r => ({ id: r.id, name: r.name, qty: Math.round(r.units), stock: r.stock })),
        supplier: { id: null, name: '', any: true },
        rate: getSettings().usdRate, today: localToday(), label: range,
        name: `Reorder · sold ${range}`,
        notes: `Made from the Sales Report: every toy that sold ${range}, at the quantity sold. Change the quantities, add more toys, fill in freight, customs and bank charges, then create the batch order.`,
      })
      toast.success(`${reorderRows.length} toys sent to Order Analysis`)
      setTimeout(() => openAnalysis(made.id), 400)
    } catch (e) {
      toast.error('Could not start the reorder: ' + (e?.message || e))
    } finally {
      setReordering(false)
    }
  }

  // ── Exports ────────────────────────────────────────────────────────────────
  function downloadExcel() {
    try {
      exportExcel(report, { grain, currency, category, channel, includeOpen: st.includeOpen })
      toast.success('Excel file downloaded')
    } catch (e) {
      toast.error('Could not make the Excel file: ' + e.message)
    }
  }
  function print() {
    const w = printHtml(printableReport(report, { grain, money, count, category, channel, includeOpen: st.includeOpen }), { closeAfter: false })
    if (!w) toast.error('Allow pop-ups for this site to print the report')
  }

  // ── Render ────────────────────────────────────────────────────────────────
  if (loading) return <div><PageHeader title="Sales Report" subtitle="What sold, day by day, week by week or month by month — for any dates you choose." /><Spinner /></div>

  const maxPivot = Math.max(1, ...productRows.map(r => Math.max(0, ...r.byBucket.map(b => b.units))))
  const maxShare = Math.max(1, ...productRows.map(r => r.share))
  // Inside one year the year is said once, at the top, not on every row
  const oneYear = st.from.slice(0, 4) === st.to.slice(0, 4)
  const periodName = p => !oneYear || st.grain === 'month' ? p.label
    : st.grain === 'week' ? fmtRange(p.start, p.end, { year: false }) : fmtDay(p.start)
  const periodsShown = showAllPeriods ? report.periods : report.periods.slice(0, 16)

  return (
    <div className="slr">
      <style>{CSS}</style>

      <PageHeader
        title="Sales Report"
        subtitle="What sold, day by day, week by week or month by month — for any dates you choose."
        action={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button onClick={reorder} disabled={reordering || !reorderRows.length}><RefreshCw size={14} /> {reordering ? 'Starting…' : `Reorder${reorderRows.length ? ` (${reorderRows.length})` : ''}`}</Button>
            <Button variant="ghost" onClick={print}><Printer size={14} /> Print / PDF</Button>
            <Button onClick={downloadExcel}><Download size={14} /> Excel</Button>
          </div>
        }
      />

      {loadError && (
        <div className="slr-alert" role="alert">
          <AlertTriangle size={16} />
          <div style={{ flex: 1 }}>Some sales could not be loaded, so these figures may be short: {loadError}</div>
          <Button size="sm" variant="ghost" onClick={load}><RefreshCw size={13} /> Try again</Button>
        </div>
      )}

      {/* ── Choosing the dates ── */}
      <Card style={{ marginBottom: 16 }}>
        <div className="slr-presets" role="group" aria-label="Ready-made date ranges">
          {PRESETS.map(p => (
            <button key={p.key} className={`slr-chip${st.preset === p.key ? ' on' : ''}`} aria-pressed={st.preset === p.key} onClick={() => pickPreset(p.key)}>{p.label}</button>
          ))}
          <span className={`slr-chip ghost${st.preset === 'custom' ? ' on' : ''}`} aria-hidden="true">Custom</span>
        </div>

        <div className="slr-controls">
          <div className="slr-field">
            <label htmlFor="slr-from">From</label>
            <DateField id="slr-from" type="date" required value={st.from} max={st.to} onChange={e => setFrom(e.target.value)} />
          </div>
          <div className="slr-field">
            <label htmlFor="slr-to">To</label>
            <DateField id="slr-to" type="date" required value={st.to} min={st.from} onChange={e => setTo(e.target.value)} />
          </div>
          <div className="slr-field">
            <label>Show by</label>
            <div className="slr-seg" role="group" aria-label="Group sales by">
              {GRAINS.map(g => (
                <button key={g.key} className={st.grain === g.key ? 'on' : ''} aria-pressed={st.grain === g.key} onClick={() => setSt(s => ({ ...s, grain: g.key }))}>{g.label}</button>
              ))}
            </div>
          </div>
          <div className="slr-field">
            <label htmlFor="slr-cat">Category</label>
            <select id="slr-cat" value={category} onChange={e => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {categories.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="slr-field">
            <label htmlFor="slr-ch">Sold through</label>
            <select id="slr-ch" value={channel} onChange={e => setChannel(e.target.value)}>
              <option value="">All channels</option>
              {channels.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          {(st.grain === 'week' || st.preset === 'thisWeek' || st.preset === 'lastWeek') && (
            <div className="slr-field">
              <label htmlFor="slr-ws">Weeks start</label>
              <select id="slr-ws" value={st.weekStart} onChange={e => setWeekStart(Number(e.target.value))}>
                <option value={0}>Sunday</option>
                <option value={1}>Monday</option>
              </select>
            </div>
          )}
        </div>

        <div className="slr-range-line">
          <CalendarRange size={14} color={ORANGE} />
          <span><b>{fmtRange(st.from, st.to)}</b> · {days} day{days === 1 ? '' : 's'}{category ? ` · ${category}` : ''}{channel ? ` · ${channel}` : ''}</span>
          <span className="slr-muted">compared with {fmtRange(previous.from, previous.to)}</span>
        </div>
      </Card>

      {/* ── The headline numbers ── */}
      <div className="slr-kpis">
        <Kpi icon={Package} label="Items sold" value={count(totals.units)} now={totals.units} before={previous.units} compare={compareLabel}
          sub={`${count(totals.productsSold)} different product${totals.productsSold === 1 ? '' : 's'}`} />
        <Kpi icon={Coins} label="Sales" value={money(totals.sales)} now={totals.sales} before={previous.sales} compare={compareLabel}
          sub={totals.extras > 0 ? `incl. ${money(totals.extras)} delivery & extras` : 'after discounts'} />
        <Kpi icon={ShoppingBag} label="Gross profit" value={money(totals.profit)} now={totals.profit} before={previous.profit} compare={compareLabel}
          sub={totals.margin != null ? `${Math.round(totals.margin)}% margin on goods` : 'no goods sold'} />
        <Kpi icon={Receipt} label="Orders" value={count(totals.invoices)} now={totals.invoices} before={previous.invoices} compare={compareLabel}
          sub={totals.invoices ? `average ${money(totals.avgOrder)} each` : '—'} />
        <Kpi icon={Gauge} label="Per day" value={(totals.units / days).toFixed(totals.units / days >= 10 ? 0 : 1) + ' items'}
          sub={`${money(totals.sales / days)} a day`} />
        <Kpi icon={RotateCcw} label="Returned" value={count(report.returns.units) + ' item' + (report.returns.units === 1 ? '' : 's')}
          sub={report.returns.refunded > 0 ? `${money(report.returns.refunded)} refunded` : 'no refunds'} />
      </div>

      {(report.open.units > 0 || st.includeOpen || report.costMissing > 0) && (
        <div className="slr-notes">
          {st.includeOpen ? (
            <div className="slr-note">
              <Info size={14} />
              <span>Counting orders that are <b>not yet paid or delivered</b> as sold.</span>
              <button className="slr-link" onClick={() => setSt(s => ({ ...s, includeOpen: false }))}>Count paid &amp; delivered only</button>
            </div>
          ) : report.open.units > 0 && (
            <div className="slr-note">
              <Info size={14} />
              <span><b>{count(report.open.units)} item{report.open.units === 1 ? '' : 's'}</b> ({money(report.open.value)}) on {report.open.invoices} order{report.open.invoices === 1 ? '' : 's'} not yet paid or delivered {report.open.units === 1 ? "isn't" : "aren't"} counted.</span>
              <button className="slr-link" onClick={() => setSt(s => ({ ...s, includeOpen: true }))}>Count them too</button>
            </div>
          )}
          {report.costMissing > 0 && (
            <div className="slr-note warn">
              <AlertTriangle size={14} />
              <span>{report.costMissing} product{report.costMissing === 1 ? '' : 's'} sold with no cost price, so {report.costMissing === 1 ? 'its' : 'their'} profit is overstated. Set the cost in Inventory.</span>
            </div>
          )}
        </div>
      )}

      {/* ── Period by period ── */}
      <Card style={{ marginBottom: 16 }}>
        <div className="slr-head">
          <div>
            <h3 className="slr-h3">{grain.title}</h3>
            <div className="slr-muted" style={{ fontSize: 12 }}>Tap a bar or a row to see what sold in that {grain.one} alone.</div>
          </div>
          <div className="slr-seg" role="group" aria-label="What the chart shows">
            {METRICS.map(m => (
              <button key={m.key} className={metric === m.key ? 'on' : ''} aria-pressed={metric === m.key} onClick={() => setMetric(m.key)}>{m.label}</button>
            ))}
          </div>
        </div>

        {totals.units === 0 && totals.extras === 0 ? (
          <div className="slr-empty">No sales between {fmtRange(st.from, st.to)}{category || channel ? ' with these filters' : ''}.</div>
        ) : (
          <TrendChart periods={report.periods} metric={metric} selected={sel} onSelect={i => setSelected(s => (s === i ? null : i))} money={money} count={count} />
        )}

        <div className="slr-scroll" style={{ marginTop: 14 }}>
          <table className="slr-table">
            <thead>
              <tr>
                <th>{grain.label}</th>
                <th className="n hide-sm">Orders</th>
                <th className="n">Items</th>
                <th className="n">Sales</th>
                <th className="n">Profit</th>
                <th className="n hide-sm">Margin</th>
                <th className="hide-sm">Top seller</th>
              </tr>
            </thead>
            <tbody>
              {periodsShown.map((p, i) => (
                <tr key={p.key} className={`click${sel === i ? ' sel' : ''}`} onClick={() => setSelected(s => (s === i ? null : i))}>
                  <td>
                    <div style={{ fontWeight: 600, color: NAVY, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', whiteSpace: 'nowrap' }}>
                      {periodName(p)}
                      {i === report.bestPeriod && report.periods.length > 1 && <span className="slr-pill gold"><Trophy size={10} /> Best</span>}
                    </div>
                    {p.partial && st.grain !== 'day' && <div className="slr-muted" style={{ fontSize: 11 }}>{p.days} day{p.days === 1 ? '' : 's'} in range</div>}
                  </td>
                  <td className="n hide-sm">{p.invoices || <span className="slr-zero">0</span>}</td>
                  <td className="n b">{p.units || <span className="slr-zero">0</span>}</td>
                  <td className="n">{p.revenue + p.extras > 0 ? money(p.revenue + p.extras) : <span className="slr-zero">—</span>}</td>
                  <td className="n" style={{ color: p.profit < 0 ? RED : undefined }}>{p.revenue > 0 ? money(p.profit) : <span className="slr-zero">—</span>}</td>
                  <td className="n hide-sm">{p.margin != null ? Math.round(p.margin) + '%' : <span className="slr-zero">—</span>}</td>
                  <td className="hide-sm">{p.best ? <span>{p.best.name} <span className="slr-muted">×{p.best.units}</span></span> : <span className="slr-zero">—</span>}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="n hide-sm">{count(totals.invoices)}</td>
                <td className="n">{count(totals.units)}</td>
                <td className="n">{money(totals.sales)}</td>
                <td className="n">{money(totals.profit)}</td>
                <td className="n hide-sm">{totals.margin != null ? Math.round(totals.margin) + '%' : '—'}</td>
                <td className="hide-sm" />
              </tr>
            </tfoot>
          </table>
        </div>
        {report.periods.length > 16 && (
          <button className="slr-more" onClick={() => setShowAllPeriods(v => !v)}>
            {showAllPeriods ? 'Show fewer' : `Show all ${report.periods.length} ${grain.one}s`}
          </button>
        )}
      </Card>

      {/* ── Product by product ── */}
      <Card style={{ marginBottom: 16 }}>
        <div className="slr-head">
          <div className="slr-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'sold'} className={tab === 'sold' ? 'on' : ''} onClick={() => setTab('sold')}>
              What sold <span className="slr-count">{report.products.filter(r => r.units > 0).length}</span>
            </button>
            <button role="tab" aria-selected={tab === 'notsold'} className={tab === 'notsold' ? 'on' : ''} onClick={() => setTab('notsold')}>
              Didn't sell <span className="slr-count">{report.notSold.length}</span>
            </button>
          </div>
          <div className="slr-tools">
            <div className="slr-search">
              <Search size={14} color="#aaa" />
              <input value={search} onChange={e => { setSearch(e.target.value); setShowRows(ROWS_STEP) }} placeholder="Find a product…" aria-label="Find a product" />
              {search && <button onClick={() => setSearch('')} aria-label="Clear search"><X size={13} /></button>}
            </div>
            {tab === 'sold' && (
              <>
                <select value={sortBy} onChange={e => setSortBy(e.target.value)} aria-label="Sort products">
                  {SORTS.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
                <div className="slr-seg" role="group" aria-label="Product view">
                  <button className={view === 'totals' ? 'on' : ''} aria-pressed={view === 'totals'} onClick={() => setView('totals')}>Totals</button>
                  <button className={view === 'grid' ? 'on' : ''} aria-pressed={view === 'grid'} onClick={() => setView('grid')}>By {grain.one}</button>
                </div>
              </>
            )}
          </div>
        </div>

        {selPeriod && tab === 'sold' && (
          <div className="slr-selbar">
            <span>Showing <b>{selPeriod.label}</b> only — {count(selPeriod.units)} items, {money(selPeriod.revenue + selPeriod.extras)}</span>
            <button className="slr-link" onClick={() => setSelected(null)}><X size={12} /> Show the whole range</button>
          </div>
        )}

        {tab === 'sold' ? (
          productRows.length === 0 ? (
            <div className="slr-empty">{search ? `Nothing sold matches “${search}”.` : 'Nothing sold in this range.'}</div>
          ) : view === 'totals' ? (
            <div className="slr-scroll">
              <table className="slr-table products">
                <thead>
                  <tr>
                    <th className="n hide-sm" style={{ width: 34 }}>#</th>
                    <th>Product</th>
                    <th className="n">Sold</th>
                    <th className="n hide-sm">Sales</th>
                    <th className="n hide-sm">Profit</th>
                    <th className="n hide-sm">Margin</th>
                    <th className="hide-sm" style={{ width: 130 }}>Share of sales</th>
                    <th className="n">In stock</th>
                    <th className="hide-sm" style={{ width: 20 }} />
                  </tr>
                </thead>
                <tbody>
                  {productRows.slice(0, showRows).map((r, i) => (
                    <tr key={r.key} className="click" onClick={() => openDetail(r)}>
                      <td className="n slr-muted hide-sm">{i + 1}</td>
                      <td><ProductCell r={r} extra={`${money(r.revenue)} · ${money(r.profit)} profit${r.costMissing ? ' (no cost set)' : ''}`} /></td>
                      <td className="n b">{count(r.units)}</td>
                      <td className="n hide-sm">{money(r.revenue)}</td>
                      <td className="n hide-sm" style={{ color: r.profit < 0 ? RED : undefined }}>{money(r.profit)}{r.costMissing && <span className="slr-flag" title="No cost price set — profit is overstated">no cost</span>}</td>
                      <td className="n hide-sm">{r.margin != null ? Math.round(r.margin) + '%' : '—'}</td>
                      <td className="hide-sm"><ShareBar pct={r.share} max={maxShare} /></td>
                      <td className="n"><StockCell stock={r.stock} /></td>
                      <td className="hide-sm"><ChevronRight size={14} color="#ccc" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="slr-scroll pivot">
              <table className="slr-table pivot">
                <thead>
                  <tr>
                    <th className="stick">Product</th>
                    <th className="n tot">Total</th>
                    {report.periods.map((p, i) => (
                      <th key={p.key} className={`n${sel === i ? ' selcol' : ''}`} title={p.label}>{st.grain === 'week' ? fmtRange(p.start, p.end, { year: false }) : p.short}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {productRows.slice(0, showRows).map(r => {
                    const full = fullByKey.get(r.key) || r
                    return (
                      <tr key={r.key} className="click" onClick={() => openDetail(r)}>
                        <td className="stick"><ProductCell r={r} small /></td>
                        <td className="n b tot">{count(full.units)}</td>
                        {full.byBucket.map((b, i) => (
                          <td key={i} className={`n heat${sel === i ? ' selcol' : ''}`} title={`${r.name} — ${report.periods[i].label}: ${b.units} sold, ${money(b.revenue)}`}
                            style={b.units > 0 ? { background: `rgba(255,165,0,${(0.12 + 0.55 * b.units / maxPivot).toFixed(3)})` } : undefined}>
                            {b.units > 0 ? b.units : <span className="slr-zero">·</span>}
                          </td>
                        ))}
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td className="stick">All products</td>
                    <td className="n tot">{count(totals.units)}</td>
                    {report.periods.map((p, i) => <td key={p.key} className={`n${sel === i ? ' selcol' : ''}`}>{p.units}</td>)}
                  </tr>
                </tfoot>
              </table>
            </div>
          )
        ) : (
          <>
            {report.notSold.length > 0 && (
              <div className="slr-note" style={{ margin: '0 0 12px' }}>
                <Info size={14} />
                <span><b>{report.notSold.length}</b> product{report.notSold.length === 1 ? '' : 's'} in stock didn't sell once between {fmtRange(st.from, st.to)} — <b>{money(report.notSoldValue)}</b> sitting on the shelf at cost.</span>
              </div>
            )}
            {notSoldRows.length === 0 ? (
              <div className="slr-empty">{search ? `Nothing matches “${search}”.` : 'Everything in stock sold at least once in this range. 🎉'}</div>
            ) : (
              <div className="slr-scroll">
                <table className="slr-table products">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th className="n">In stock</th>
                      <th className="n">Value at cost</th>
                      <th className="n hide-sm">Sell price</th>
                      <th>Last sold</th>
                    </tr>
                  </thead>
                  <tbody>
                    {notSoldRows.slice(0, showRows).map(r => (
                      <tr key={r.key}>
                        <td><ProductCell r={r} /></td>
                        <td className="n b">{count(r.stock)}</td>
                        <td className="n">{r.stockValue > 0 ? money(r.stockValue) : <span className="slr-zero">no cost</span>}</td>
                        <td className="n hide-sm">{r.sellPrice > 0 ? money(r.sellPrice) : '—'}</td>
                        <td>
                          {r.lastSold
                            ? <><div>{fmtDate(r.lastSold)}</div><div className="slr-muted" style={{ fontSize: 11 }}>{r.daysSinceSold} days before {fmtDate(st.to)}</div></>
                            : <span className="slr-muted">Never{r.addedOn ? ` · added ${fmtDate(r.addedOn)}` : ''}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {(tab === 'sold' ? productRows.length : notSoldRows.length) > showRows && (
          <button className="slr-more" onClick={() => setShowRows(n => n + ROWS_STEP * 4)}>
            Show more ({(tab === 'sold' ? productRows.length : notSoldRows.length) - showRows} left)
          </button>
        )}
      </Card>

      {/* ── Where it sold ── */}
      {totals.units > 0 && (
        <div className="slr-trio">
          <Card>
            <h3 className="slr-h3" style={{ marginBottom: 12 }}>By category</h3>
            <BarList rows={report.categories.map(c => ({ key: c.name, name: c.name, value: c.units, sub: money(c.revenue), pct: c.share }))} unit="sold"
              onPick={category ? null : name => { if (name !== 'Uncategorised') setCategory(name) }} />
          </Card>
          <Card>
            <h3 className="slr-h3" style={{ marginBottom: 12 }}>Sold through</h3>
            <BarList rows={report.channels.map(c => ({ key: c.name, name: c.name, value: c.units, sub: money(c.revenue), pct: c.share }))} unit="sold"
              onPick={channel ? null : name => setChannel(name)} />
          </Card>
          <Card>
            <h3 className="slr-h3" style={{ marginBottom: 4 }}>Busiest days</h3>
            <div className="slr-muted" style={{ fontSize: 11.5, marginBottom: 10 }}>Items sold on each day of the week, over the whole range</div>
            <BarList rows={rotateWeek(report.weekdays, st.weekStart).map(w => ({ key: w.name, name: w.name, value: w.units, sub: money(w.revenue) }))} unit="sold" keepOrder />
          </Card>
        </div>
      )}

      {detail && (
        <ProductDetail r={detail} report={report} grain={grain} money={money} count={count} onClose={() => setDetail(null)} />
      )}

      <Toasts toasts={toast.toasts} />
    </div>
  )
}

// ── Pieces ───────────────────────────────────────────────────────────────────

function Kpi({ icon: Icon, label, value, sub, now, before, compare }) {
  const ch = now == null ? undefined : pctChange(now, before)
  let delta = null
  if (now != null) {
    if (ch == null) delta = now > 0 ? <span className="slr-delta up" title={compare}><ArrowUpRight size={12} /> new</span> : <span className="slr-delta flat" title={compare}><Minus size={12} /> —</span>
    else if (Math.abs(ch) < 0.5) delta = <span className="slr-delta flat" title={compare}><Minus size={12} /> same</span>
    else delta = (
      <span className={`slr-delta ${ch > 0 ? 'up' : 'down'}`} title={compare}>
        {ch > 0 ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}{Math.abs(ch) >= 1000 ? '999+' : Math.round(Math.abs(ch))}%
      </span>
    )
  }
  return (
    <div className="slr-kpi">
      <div className="slr-kpi-top">
        <span className="slr-kpi-label"><Icon size={13} color={ORANGE} /> {label}</span>
        {delta}
      </div>
      <div className="slr-kpi-value">{value}</div>
      <div className="slr-kpi-sub">{sub}</div>
      {now != null && <div className="slr-kpi-cmp">{compare}</div>}
    </div>
  )
}

function ProductCell({ r, small, extra }) {
  const size = small ? 28 : 34
  return (
    <div className="slr-prod">
      {r.photo
        ? <img src={r.photo} alt="" loading="lazy" width={size} height={size} style={{ width: size, height: size }} />
        : <div className="slr-prod-ph" style={{ width: size, height: size }}>{(r.name || '?').charAt(0).toUpperCase()}</div>}
      <div style={{ minWidth: 0 }}>
        <div className="slr-prod-name" title={r.name}>{r.name}</div>
        {!small && (r.category || r.brand) && <div className={`slr-prod-sub${extra ? ' has-extra' : ''}`}>{[r.category, r.brand].filter(Boolean).join(' · ')}</div>}
        {extra && <div className="slr-prod-extra">{extra}</div>}
      </div>
    </div>
  )
}

function StockCell({ stock }) {
  if (stock == null) return <span className="slr-zero" title="Not in inventory">—</span>
  if (stock <= 0) return <span className="slr-pill red">Out</span>
  return <span style={{ fontWeight: 600 }}>{stock.toLocaleString()}</span>
}

// The bar is drawn against the best seller, so the leader fills it and the rest
// read off against it; the number beside it is the true share of all sales.
function ShareBar({ pct, max = 100 }) {
  return (
    <div className="slr-share" title={`${pct.toFixed(1)}% of sales`}>
      <div className="track"><div className="fill" style={{ width: `${Math.max(2, Math.min(100, pct / max * 100))}%` }} /></div>
      <span>{pct >= 10 ? Math.round(pct) : pct.toFixed(1)}%</span>
    </div>
  )
}

function BarList({ rows, unit, onPick, keepOrder }) {
  const list = keepOrder ? rows : rows.slice(0, 8)
  const max = Math.max(1, ...list.map(r => r.value))
  const rest = keepOrder ? [] : rows.slice(8)
  return (
    <div className="slr-barlist">
      {list.map(r => (
        <button key={r.key} className="slr-barrow" disabled={!onPick} onClick={() => onPick && onPick(r.name)} title={onPick ? `Show only ${r.name}` : undefined}>
          <div className="top">
            <span className="name">{r.name}</span>
            <span className="val">{r.value.toLocaleString()} <span className="slr-muted">{unit}</span></span>
          </div>
          <div className="track"><div className="fill" style={{ width: `${r.value > 0 ? Math.max(2, r.value / max * 100) : 0}%` }} /></div>
          <div className="sub">{r.sub}{r.pct != null ? ` · ${Math.round(r.pct)}% of sales` : ''}</div>
        </button>
      ))}
      {rest.length > 0 && <div className="slr-muted" style={{ fontSize: 11.5 }}>+ {rest.length} more, {rest.reduce((s, r) => s + r.value, 0).toLocaleString()} {unit}</div>}
    </div>
  )
}

// The week in the shop's own order: Sunday first, or Monday first
const rotateWeek = (days, start) => [...days.slice(start), ...days.slice(0, start)]

function compact(n) {
  const a = Math.abs(n)
  if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M'
  if (a >= 1e4) return Math.round(n / 1e3) + 'K'
  return Math.round(n).toLocaleString()
}

function TrendChart({ periods, metric, selected, onSelect, money, count }) {
  const value = p => metric === 'units' ? p.units : metric === 'revenue' ? p.revenue + p.extras : p.profit
  const data = periods.map((p, i) => ({ i, name: p.short, v: value(p), p }))
  // The average over every period in the range, quiet ones included
  const avg = data.length ? data.reduce((s, d) => s + d.v, 0) / data.length : 0
  const fmt = v => metric === 'units' ? count(v) : money(v)
  const many = data.length > 16
  return (
    <div style={{ width: '100%', height: 240 }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 18, right: 8, bottom: 0, left: 0 }} barCategoryGap={many ? '12%' : '28%'}>
          <CartesianGrid vertical={false} stroke="#f0f0f0" />
          <XAxis dataKey="name" tick={{ fontSize: 11, fill: MUTED }} axisLine={{ stroke: '#e6e6e6' }} tickLine={false} interval="preserveStartEnd" minTickGap={14} />
          <YAxis tick={{ fontSize: 11, fill: MUTED }} axisLine={false} tickLine={false} width={48} tickFormatter={compact} allowDecimals={false} />
          <Tooltip cursor={{ fill: 'rgba(13,27,42,0.04)' }} content={<ChartTip money={money} count={count} />} />
          {avg > 0 && data.length > 1 && (
            <ReferenceLine y={avg} stroke={MUTED} strokeDasharray="6 4" strokeWidth={1.5} ifOverflow="extendDomain"
              label={{ value: `Avg ${metric === 'units' ? (avg >= 10 ? Math.round(avg) : avg.toFixed(1)) : compact(avg)}`, position: 'insideTopRight', fill: MUTED, fontSize: 11 }} />
          )}
          <Bar dataKey="v" radius={[4, 4, 0, 0]} maxBarSize={24} onClick={(_, index) => onSelect(index)} style={{ cursor: 'pointer' }} isAnimationActive={false}>
            {data.map(d => (
              <Cell key={d.i} fill={d.v < 0 ? RED : ORANGE} fillOpacity={selected == null || selected === d.i ? 1 : 0.3} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <span className="slr-sr-only">{data.map(d => `${d.p.label}: ${fmt(d.v)}`).join('; ')}</span>
    </div>
  )
}

function ChartTip({ active, payload, money, count }) {
  if (!active || !payload?.length) return null
  const p = payload[0].payload.p
  return (
    <div className="slr-tip">
      <div className="t">{p.label}</div>
      <div className="r"><span>Items sold</span><b>{count(p.units)}</b></div>
      <div className="r"><span>Sales</span><b>{money(p.revenue + p.extras)}</b></div>
      <div className="r"><span>Profit</span><b>{money(p.profit)}</b></div>
      <div className="r"><span>Orders</span><b>{count(p.invoices)}</b></div>
      {p.best && <div className="best">Top: {p.best.name} ×{p.best.units}</div>}
    </div>
  )
}

function ProductDetail({ r, report, grain, money, count, onClose }) {
  const lines = r.lines || []
  return (
    <Modal title={r.name} subtitle={[r.category, r.brand, r.sku && `SKU ${r.sku}`].filter(Boolean).join(' · ') || ' '} onClose={onClose} width={760}>
      <div className="slr-detail">
        <div className="slr-detail-top">
          {r.photo ? <img src={r.photo} alt="" /> : <div className="slr-prod-ph" style={{ width: 72, height: 72, fontSize: 26 }}>{r.name.charAt(0).toUpperCase()}</div>}
          <div className="slr-detail-stats">
            <div><span>Sold</span><b>{count(r.units)}</b></div>
            <div><span>Sales</span><b>{money(r.revenue)}</b></div>
            <div><span>Profit</span><b style={{ color: r.profit < 0 ? RED : GREEN }}>{money(r.profit)}</b></div>
            <div><span>Margin</span><b>{r.margin != null ? Math.round(r.margin) + '%' : '—'}</b></div>
            <div><span>Orders</span><b>{count(r.orders)}</b></div>
            <div><span>Avg price</span><b>{money(r.avgPrice)}</b></div>
            <div><span>In stock</span><b>{r.stock == null ? '—' : count(r.stock)}</b></div>
          </div>
        </div>
        {r.costMissing && <div className="slr-note warn" style={{ margin: '0 0 12px' }}><AlertTriangle size={14} /><span>No cost price is set for this product, so profit shows the full sale price.</span></div>}

        <h4 className="slr-h4">{grain.title}</h4>
        <div className="slr-mini">
          {report.periods.map((p, i) => {
            const b = r.byBucket[i]
            return (
              <div key={p.key} className={b.units > 0 ? '' : 'none'} title={`${p.label}: ${b.units} sold, ${money(b.revenue)}`}>
                <span className="l">{grain.key === 'week' ? fmtRange(p.start, p.end, { year: false }) : p.short}</span>
                <span className="v">{b.units}</span>
              </div>
            )
          })}
        </div>

        <h4 className="slr-h4">Every sale ({lines.length})</h4>
        <div className="slr-scroll" style={{ maxHeight: 340 }}>
          <table className="slr-table compact">
            <thead>
              <tr><th>Date</th><th>Customer</th><th className="n">Qty</th><th className="n">Price</th><th className="n">Paid</th><th className="hide-sm">Status</th></tr>
            </thead>
            <tbody>
              {lines.map(o => (
                <tr key={o.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtDay(o.order_date)}<div className="slr-muted" style={{ fontSize: 11 }}>{o.invoice_number || ''}</div></td>
                  <td>{o.customer_name || <span className="slr-muted">Walk-in</span>}<div className="slr-muted" style={{ fontSize: 11 }}>{o.channel || ''}</div></td>
                  <td className="n b">{o.qty}</td>
                  <td className="n">{money(o.unit_price, 2)}</td>
                  <td className="n">{money(netOf(o), 2)}{Number(o.discount) > 0 && <div className="slr-muted" style={{ fontSize: 11 }}>−{money(o.discount, 2)} off</div>}</td>
                  <td className="hide-sm">{STATUS_LABEL[o.status] || o.status}{o.payment_status === 'paid' ? ' · paid' : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  )
}

// ── Excel ────────────────────────────────────────────────────────────────────
function exportExcel(report, { grain, currency, category, channel, includeOpen }) {
  const r2 = n => Math.round(Number(n || 0) * 100) / 100
  const pct = n => (n == null ? '' : Math.round(n * 10) / 10)
  const { totals: t, previous: p } = report
  const wb = XLSX.utils.book_new()
  const add = (rows, name) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name)

  add([
    ['Sales report', fmtRange(report.from, report.to)],
    ['Compared with', fmtRange(p.from, p.to)],
    ['Category', category || 'All'],
    ['Sold through', channel || 'All'],
    ['Counted as sold', includeOpen ? 'Every order not cancelled' : 'Paid or delivered orders'],
    [],
    ['', 'This period', 'Previous period', 'Change %'],
    ['Items sold', t.units, p.units, pct(pctChange(t.units, p.units))],
    [`Sales (${currency})`, r2(t.sales), r2(p.sales), pct(pctChange(t.sales, p.sales))],
    [`  of which delivery & extras (${currency})`, r2(t.extras), r2(p.extras), ''],
    [`Cost of goods (${currency})`, r2(t.cost), r2(p.cost), ''],
    [`Gross profit (${currency})`, r2(t.profit), r2(p.profit), pct(pctChange(t.profit, p.profit))],
    ['Margin on goods %', pct(t.margin), pct(p.margin), ''],
    ['Orders', t.invoices, p.invoices, pct(pctChange(t.invoices, p.invoices))],
    [`Average order (${currency})`, r2(t.avgOrder), r2(p.avgOrder), ''],
    ['Different products sold', t.productsSold, p.productsSold, ''],
    [],
    ['Items returned', report.returns.units],
    [`Refunded (${currency})`, r2(report.returns.refunded)],
    ['Items on orders not yet paid or delivered (not counted)', report.open.units],
  ], 'Summary')

  const per = [[grain.label, 'From', 'To', 'Orders', 'Items sold', `Sales (${currency})`, `Cost (${currency})`, `Profit (${currency})`, 'Margin %', 'Top seller', 'Top seller items']]
  report.periods.forEach(x => per.push([x.label, x.start, x.end, x.invoices, x.units, r2(x.revenue + x.extras), r2(x.cost), r2(x.profit), pct(x.margin), x.best?.name || '', x.best?.units || '']))
  per.push(['Total', report.from, report.to, t.invoices, t.units, r2(t.sales), r2(t.cost), r2(t.profit), pct(t.margin), '', ''])
  add(per, grain.title.slice(0, 31))

  const prod = [['Rank', 'Product', 'Category', 'Brand', 'SKU', 'Items sold', 'Orders', `Sales (${currency})`, `Cost (${currency})`, `Profit (${currency})`, 'Margin %', 'Share of sales %', `Average price (${currency})`, 'In stock now', 'First sold', 'Last sold']]
  report.products.forEach((x, i) => prod.push([i + 1, x.name, x.category, x.brand, x.sku, x.units, x.orders, r2(x.revenue), r2(x.cost), r2(x.profit), pct(x.margin), pct(x.share), r2(x.avgPrice), x.stock ?? '', x.firstSold || '', x.lastSold || '']))
  add(prod, 'Products')

  const grid = [['Product', ...report.periods.map(x => x.label), 'Total']]
  report.products.forEach(x => grid.push([x.name, ...x.byBucket.map(b => b.units), x.units]))
  grid.push(['All products', ...report.periods.map(x => x.units), t.units])
  add(grid, `Products by ${grain.one}`)

  const ns = [['Product', 'Category', 'In stock', `Cost price (${currency})`, `Value at cost (${currency})`, `Sell price (${currency})`, 'Last sold', 'Days since last sale']]
  report.notSold.forEach(x => ns.push([x.name, x.category, x.stock, r2(x.costPrice), r2(x.stockValue), r2(x.sellPrice), x.lastSold || 'Never', x.daysSinceSold ?? '']))
  add(ns, "Didn't sell")

  const cats = [['Category', 'Items sold', `Sales (${currency})`, `Profit (${currency})`, 'Share of sales %']]
  report.categories.forEach(x => cats.push([x.name, x.units, r2(x.revenue), r2(x.profit), pct(x.share)]))
  cats.push([])
  cats.push(['Sold through', 'Items sold', `Sales (${currency})`, 'Orders', 'Share of sales %'])
  report.channels.forEach(x => cats.push([x.name, x.units, r2(x.revenue), x.invoices, pct(x.share)]))
  add(cats, 'Categories & channels')

  const lines = [['Date', 'Invoice', 'Customer', 'Product', 'Qty', `Unit price (${currency})`, `Discount (${currency})`, `Paid (${currency})`, 'Status', 'Payment', 'Channel']]
  report.products.flatMap(x => x.lines.map(o => ({ o, name: x.name })))
    .sort((a, b) => String(a.o.order_date).localeCompare(String(b.o.order_date)))
    .forEach(({ o, name }) => lines.push([o.order_date, o.invoice_number || '', o.customer_name || '', name, Number(o.qty) || 0, r2(o.unit_price), r2(o.discount), r2(netOf(o)), STATUS_LABEL[o.status] || o.status || '', o.payment_status || '', o.channel || '']))
  add(lines, 'Sales lines')

  XLSX.writeFile(wb, `bricks-and-joy-sales-${report.from}-to-${report.to}.xlsx`)
}

// ── Print ────────────────────────────────────────────────────────────────────
function printableReport(report, { grain, money, count, category, channel, includeOpen }) {
  const e = escapeHtml
  const { totals: t, previous: p } = report
  const delta = (a, b) => { const c = pctChange(a, b); return c == null ? '' : `<span class="${c >= 0 ? 'up' : 'down'}">${c >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(c))}%</span>` }
  const filters = [category && `Category: ${category}`, channel && `Sold through: ${channel}`, includeOpen && 'Includes orders not yet paid or delivered'].filter(Boolean)
  const gridFits = report.periods.length <= 14
  const head = gridFits ? report.periods.map(x => `<th class="n">${e(grain.key === 'week' ? fmtRange(x.start, x.end, { year: false }) : x.short)}</th>`).join('') : ''
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Sales report ${e(fmtRange(report.from, report.to))}</title>
<style>
  @page { size: A4; margin: 14mm; }
  body { font-family: -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; color: #0d1b2a; font-size: 11px; margin: 0; }
  h1 { font-size: 20px; margin: 0; } h2 { font-size: 13px; margin: 18px 0 6px; border-bottom: 2px solid #FFA500; padding-bottom: 3px; }
  .sub { color: #666; margin: 3px 0 0; }
  .kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 12px; }
  .kpi { border: 1px solid #e5e5e5; border-radius: 6px; padding: 7px 9px; }
  .kpi .l { color: #777; font-size: 10px; text-transform: uppercase; letter-spacing: .3px; } .kpi .v { font-size: 16px; font-weight: 800; margin-top: 2px; }
  .kpi .c { color: #777; font-size: 10px; margin-top: 2px; }
  .up { color: #1D9E75; font-weight: 700; } .down { color: #E24B4A; font-weight: 700; }
  table { width: 100%; border-collapse: collapse; } th { text-align: left; font-size: 9.5px; text-transform: uppercase; color: #777; border-bottom: 1.5px solid #ddd; padding: 4px 5px; }
  td { padding: 4px 5px; border-bottom: 1px solid #f0f0f0; vertical-align: top; } .n { text-align: right; } tfoot td { font-weight: 700; border-top: 1.5px solid #ddd; }
  tr { page-break-inside: avoid; } .muted { color: #888; }
</style></head><body>
<h1>Bricks &amp; Joy — Sales report</h1>
<p class="sub"><b>${e(fmtRange(report.from, report.to))}</b> (${t.days} days) · compared with ${e(fmtRange(p.from, p.to))} · printed ${e(fmtDate(localToday()))}</p>
${filters.length ? `<p class="sub">${filters.map(e).join(' · ')}</p>` : ''}
<div class="kpis">
  <div class="kpi"><div class="l">Items sold</div><div class="v">${count(t.units)}</div><div class="c">${delta(t.units, p.units)} was ${count(p.units)}</div></div>
  <div class="kpi"><div class="l">Sales</div><div class="v">${e(money(t.sales))}</div><div class="c">${delta(t.sales, p.sales)} was ${e(money(p.sales))}</div></div>
  <div class="kpi"><div class="l">Gross profit</div><div class="v">${e(money(t.profit))}</div><div class="c">${t.margin != null ? Math.round(t.margin) + '% margin · ' : ''}${delta(t.profit, p.profit)}</div></div>
  <div class="kpi"><div class="l">Orders</div><div class="v">${count(t.invoices)}</div><div class="c">average ${e(money(t.avgOrder))}</div></div>
  <div class="kpi"><div class="l">Different products</div><div class="v">${count(t.productsSold)}</div><div class="c">${count(report.notSold.length)} in stock didn't sell</div></div>
  <div class="kpi"><div class="l">Returned</div><div class="v">${count(report.returns.units)}</div><div class="c">${e(money(report.returns.refunded))} refunded</div></div>
</div>

<h2>${e(grain.title)}</h2>
<table><thead><tr><th>${e(grain.label)}</th><th class="n">Orders</th><th class="n">Items</th><th class="n">Sales</th><th class="n">Profit</th><th>Top seller</th></tr></thead><tbody>
${report.periods.map((x, i) => `<tr><td>${e(x.label)}${i === report.bestPeriod && report.periods.length > 1 ? ' ★' : ''}</td><td class="n">${x.invoices}</td><td class="n">${x.units}</td><td class="n">${e(money(x.revenue + x.extras))}</td><td class="n">${e(money(x.profit))}</td><td>${x.best ? `${e(x.best.name)} <span class="muted">×${x.best.units}</span>` : ''}</td></tr>`).join('')}
</tbody><tfoot><tr><td>Total</td><td class="n">${t.invoices}</td><td class="n">${t.units}</td><td class="n">${e(money(t.sales))}</td><td class="n">${e(money(t.profit))}</td><td></td></tr></tfoot></table>

<h2>What sold</h2>
<table><thead><tr><th class="n">#</th><th>Product</th><th class="n">Sold</th><th class="n">Sales</th><th class="n">Profit</th><th class="n">Share</th><th class="n">In stock</th></tr></thead><tbody>
${report.products.map((x, i) => `<tr><td class="n muted">${i + 1}</td><td>${e(x.name)}${x.category ? ` <span class="muted">· ${e(x.category)}</span>` : ''}</td><td class="n"><b>${x.units}</b></td><td class="n">${e(money(x.revenue))}</td><td class="n">${e(money(x.profit))}</td><td class="n">${x.share.toFixed(1)}%</td><td class="n">${x.stock == null ? '—' : x.stock <= 0 ? 'Out' : x.stock}</td></tr>`).join('')}
</tbody></table>

${gridFits && report.periods.length > 1 ? `<h2>Items sold, ${e(grain.title.toLowerCase())}</h2>
<table><thead><tr><th>Product</th>${head}<th class="n">Total</th></tr></thead><tbody>
${report.products.map(x => `<tr><td>${e(x.name)}</td>${x.byBucket.map(b => `<td class="n">${b.units || '<span class="muted">·</span>'}</td>`).join('')}<td class="n"><b>${x.units}</b></td></tr>`).join('')}
</tbody></table>` : ''}

${report.notSold.length ? `<h2>In stock but didn't sell (${report.notSold.length}) — ${e(money(report.notSoldValue))} at cost</h2>
<table><thead><tr><th>Product</th><th class="n">In stock</th><th class="n">Value at cost</th><th>Last sold</th></tr></thead><tbody>
${report.notSold.map(x => `<tr><td>${e(x.name)}</td><td class="n">${x.stock}</td><td class="n">${e(money(x.stockValue))}</td><td>${x.lastSold ? e(fmtDate(x.lastSold)) : 'Never'}</td></tr>`).join('')}
</tbody></table>` : ''}
</body></html>`
}

const CSS = `
  .slr { --navy: ${NAVY}; }
  .slr-muted { color: #999; }
  .slr-zero { color: #ccc; }
  .slr-sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  .slr-alert { display: flex; align-items: center; gap: 10px; background: #fdecec; border: 1px solid #f5b5b5; color: #8e1c1c; border-radius: 10px; padding: 10px 14px; font-size: 13px; margin-bottom: 14px; }

  .slr-presets { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; margin-bottom: 14px; -webkit-overflow-scrolling: touch; scrollbar-width: none; }
  .slr-presets::-webkit-scrollbar { display: none; }
  .slr-chip { flex-shrink: 0; border: 1px solid #e6e6e6; background: #fff; color: #555; border-radius: 99px; padding: 7px 14px; font-size: 12.5px; font-weight: 600; font-family: inherit; cursor: pointer; transition: all .15s; }
  .slr-chip:hover { border-color: #FFA500; color: var(--navy); }
  .slr-chip.on { background: #FFA500; border-color: #FFA500; color: #fff; }
  .slr-chip.ghost { cursor: default; border-style: dashed; color: #bbb; }
  .slr-chip.ghost.on { background: #FFF4DE; border: 1px solid #FFA500; color: #b8740a; }

  .slr-controls { display: flex; flex-wrap: wrap; gap: 12px 16px; align-items: flex-end; }
  .slr-field { display: flex; flex-direction: column; gap: 5px; }
  .slr-field label { font-size: 10.5px; color: #999; font-weight: 700; text-transform: uppercase; letter-spacing: .4px; }
  .slr-field input, .slr-field select, .slr-tools select {
    border: 1px solid #e0e0e0; border-radius: 9px; padding: 8px 11px; font-size: 13px; font-family: inherit; color: var(--navy); background: #fff; outline: none; min-height: 38px; box-sizing: border-box; }
  .slr-field input:focus, .slr-field select:focus, .slr-tools select:focus { border-color: #FFA500; box-shadow: 0 0 0 3px rgba(255,165,0,.15); }
  .slr-seg { display: inline-flex; background: #f3f3f3; border-radius: 10px; padding: 3px; gap: 2px; }
  .slr-seg button { border: none; background: transparent; color: #777; padding: 6px 12px; border-radius: 8px; font-size: 12.5px; font-weight: 600; font-family: inherit; cursor: pointer; white-space: nowrap; min-height: 32px; }
  .slr-seg button.on { background: #fff; color: var(--navy); box-shadow: 0 1px 3px rgba(0,0,0,.1); }
  .slr-range-line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin-top: 14px; padding-top: 12px; border-top: 1px solid #f3f3f3; font-size: 12.5px; color: #555; }

  .slr-kpis { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 12px; margin-bottom: 12px; }
  .slr-kpi { background: #fff; border: 1px solid #eee; border-radius: 14px; padding: 14px 16px; box-shadow: 0 1px 4px rgba(0,0,0,.04); min-width: 0; }
  .slr-kpi-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-height: 22px; }
  .slr-kpi-label { display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; font-weight: 600; color: #888; white-space: nowrap; }
  .slr-kpi-value { font-size: 22px; font-weight: 800; color: var(--navy); letter-spacing: -.5px; margin-top: 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .slr-kpi-sub { font-size: 12px; color: #888; margin-top: 3px; }
  .slr-kpi-cmp { font-size: 10.5px; color: #bbb; margin-top: 2px; }
  .slr-delta { display: inline-flex; align-items: center; gap: 1px; font-size: 11px; font-weight: 700; border-radius: 99px; padding: 2px 7px; white-space: nowrap; }
  .slr-delta.up { color: #11785a; background: #E6F5EF; }
  .slr-delta.down { color: #b3261e; background: #FDECEC; }
  .slr-delta.flat { color: #888; background: #f3f3f3; }

  .slr-notes { display: flex; flex-direction: column; gap: 6px; margin-bottom: 16px; }
  .slr-note { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; background: #F4F7FB; border: 1px solid #E3EAF3; color: #3b4a5c; border-radius: 10px; padding: 9px 12px; font-size: 12.5px; }
  .slr-note svg { flex-shrink: 0; }
  .slr-note.warn { background: #FFF8E6; border-color: #FBE7B5; color: #7a5300; }
  .slr-link { border: none; background: none; color: #c77700; font-weight: 700; font-size: 12.5px; cursor: pointer; padding: 0; font-family: inherit; display: inline-flex; align-items: center; gap: 3px; }
  .slr-link:hover { text-decoration: underline; }

  .slr-head { display: flex; align-items: center; justify-content: space-between; gap: 10px 14px; flex-wrap: wrap; margin-bottom: 14px; }
  .slr-h3 { font-size: 15px; font-weight: 700; color: var(--navy); margin: 0; letter-spacing: -.2px; }
  .slr-h4 { font-size: 12px; font-weight: 700; color: #888; text-transform: uppercase; letter-spacing: .4px; margin: 18px 0 8px; }
  .slr-empty { padding: 26px 0; text-align: center; color: #aaa; font-size: 13px; }
  .slr-more { display: block; width: 100%; margin-top: 10px; border: 1px dashed #e2e2e2; background: #fcfcfc; color: #777; border-radius: 9px; padding: 9px; font-size: 12.5px; font-weight: 600; font-family: inherit; cursor: pointer; }
  .slr-more:hover { border-color: #FFA500; color: var(--navy); }

  .slr-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; }
  table.slr-table { width: 100%; border-collapse: collapse; font-size: 13px; }
  .slr-table th { text-align: left; font-size: 10.5px; font-weight: 700; color: #999; text-transform: uppercase; letter-spacing: .4px; padding: 8px 10px; border-bottom: 2px solid #f0f0f0; white-space: nowrap; background: #fff; }
  .slr-table td { padding: 9px 10px; border-bottom: 1px solid #f5f5f5; color: #333; vertical-align: middle; }
  .slr-table .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .slr-table .b { font-weight: 700; color: var(--navy); }
  .slr-table tr.click { cursor: pointer; }
  .slr-table tr.click:hover td { background: #FFFBF3; }
  .slr-table tr.sel td { background: #FFF4DE; }
  .slr-table tfoot td { font-weight: 700; color: var(--navy); border-top: 2px solid #f0f0f0; border-bottom: none; background: #fafafa; }
  .slr-table.compact td { padding: 7px 8px; font-size: 12.5px; }
  .slr-table.products { min-width: 620px; }

  .slr-scroll.pivot { max-height: 70vh; overflow: auto; border: 1px solid #f0f0f0; border-radius: 10px; }
  .slr-table.pivot { font-size: 12.5px; }
  .slr-table.pivot th, .slr-table.pivot td { padding: 7px 9px; }
  .slr-table.pivot thead th { position: sticky; top: 0; z-index: 2; }
  .slr-table.pivot .stick { position: sticky; left: 0; z-index: 1; background: #fff; min-width: 190px; max-width: 240px; box-shadow: 1px 0 0 #f0f0f0; }
  .slr-table.pivot thead .stick { z-index: 3; }
  .slr-table.pivot tfoot td { position: sticky; bottom: 0; }
  .slr-table.pivot tfoot .stick { background: #fafafa; z-index: 2; }
  .slr-table td.heat { font-weight: 700; color: var(--navy); min-width: 44px; box-shadow: inset 0 0 0 2px #fff; }
  .slr-table .selcol, .slr-table td.heat.selcol { box-shadow: inset 0 0 0 2px rgba(255,165,0,.6); }
  .slr-table.pivot .tot { background: #fafafa; border-right: 2px solid #f0f0f0; }
  .slr-prod-extra { display: none; font-size: 11.5px; color: #666; white-space: nowrap; margin-top: 1px; }

  .slr-prod { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .slr-prod img { border-radius: 8px; object-fit: cover; background: #f6f6f6; flex-shrink: 0; }
  .slr-prod-ph { border-radius: 8px; background: #FFF4DE; color: #c77700; font-weight: 800; display: flex; align-items: center; justify-content: center; flex-shrink: 0; font-size: 13px; }
  .slr-prod-name { font-weight: 600; color: var(--navy); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 280px; }
  .slr-prod-sub { font-size: 11px; color: #aaa; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 280px; }
  .slr-pill { display: inline-flex; align-items: center; gap: 3px; font-size: 10px; font-weight: 800; border-radius: 99px; padding: 2px 7px; letter-spacing: .2px; }
  .slr-pill.gold { background: #FFF4DE; color: #b8740a; }
  .slr-pill.red { background: #FDECEC; color: #c62828; }
  .slr-flag { display: block; font-size: 9.5px; color: #b8740a; font-weight: 700; }
  .slr-count { display: inline-block; min-width: 18px; padding: 1px 6px; margin-left: 4px; border-radius: 99px; background: #f0f0f0; color: #777; font-size: 11px; font-weight: 700; }
  .slr-share { display: flex; align-items: center; gap: 8px; }
  .slr-share .track { flex: 1; height: 6px; background: #f2f2f2; border-radius: 99px; overflow: hidden; }
  .slr-share .fill { height: 100%; background: #FFA500; border-radius: 99px; }
  .slr-share span { font-size: 11.5px; color: #777; width: 38px; text-align: right; font-variant-numeric: tabular-nums; }

  .slr-tabs { display: inline-flex; gap: 4px; background: #f3f3f3; border-radius: 10px; padding: 3px; }
  .slr-tabs button { border: none; background: transparent; padding: 7px 13px; border-radius: 8px; font-size: 13px; font-weight: 600; color: #777; cursor: pointer; font-family: inherit; white-space: nowrap; }
  .slr-tabs button.on { background: #fff; color: var(--navy); box-shadow: 0 1px 3px rgba(0,0,0,.1); }
  .slr-tabs button.on .slr-count { background: #FFF4DE; color: #b8740a; }
  .slr-tools { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .slr-search { display: flex; align-items: center; gap: 6px; border: 1px solid #e0e0e0; border-radius: 9px; padding: 0 10px; background: #fff; min-height: 38px; }
  .slr-search input { border: none; outline: none; font-size: 13px; font-family: inherit; width: 160px; background: transparent; color: var(--navy); }
  .slr-search button { border: none; background: none; color: #aaa; cursor: pointer; padding: 2px; display: flex; }
  .slr-selbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 12px; background: #FFF4DE; border: 1px solid #FFE2A8; border-radius: 10px; padding: 8px 12px; font-size: 12.5px; color: #6b4a00; margin-bottom: 12px; }

  .slr-trio { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin-bottom: 16px; }
  .slr-barlist { display: flex; flex-direction: column; gap: 10px; }
  .slr-barrow { border: none; background: none; padding: 0; text-align: left; font-family: inherit; cursor: pointer; width: 100%; }
  .slr-barrow:disabled { cursor: default; }
  .slr-barrow:not(:disabled):hover .name { color: #c77700; }
  .slr-barrow .top { display: flex; justify-content: space-between; gap: 8px; font-size: 12.5px; }
  .slr-barrow .name { font-weight: 600; color: var(--navy); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .slr-barrow .val { font-weight: 700; color: var(--navy); white-space: nowrap; font-variant-numeric: tabular-nums; }
  .slr-barrow .track { height: 8px; background: #f2f2f2; border-radius: 99px; overflow: hidden; margin: 5px 0 3px; }
  .slr-barrow .fill { height: 100%; background: #FFA500; border-radius: 99px; }
  .slr-barrow .sub { font-size: 11px; color: #999; }

  .slr-tip { background: #fff; border: 1px solid #eee; border-radius: 10px; box-shadow: 0 8px 24px rgba(0,0,0,.12); padding: 10px 12px; font-size: 12px; min-width: 170px; }
  .slr-tip .t { font-weight: 700; color: var(--navy); margin-bottom: 6px; }
  .slr-tip .r { display: flex; justify-content: space-between; gap: 14px; color: #666; padding: 1px 0; }
  .slr-tip .r b { color: var(--navy); font-variant-numeric: tabular-nums; }
  .slr-tip .best { margin-top: 6px; padding-top: 6px; border-top: 1px solid #f2f2f2; color: #888; font-size: 11.5px; }

  .slr-detail-top { display: flex; gap: 16px; align-items: flex-start; margin-bottom: 14px; }
  .slr-detail-top img { width: 72px; height: 72px; border-radius: 12px; object-fit: cover; background: #f6f6f6; flex-shrink: 0; }
  .slr-detail-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px 14px; flex: 1; }
  .slr-detail-stats div { display: flex; flex-direction: column; }
  .slr-detail-stats span { font-size: 10.5px; color: #999; text-transform: uppercase; letter-spacing: .4px; font-weight: 700; }
  .slr-detail-stats b { font-size: 16px; color: var(--navy); margin-top: 2px; white-space: nowrap; }
  .slr-mini { display: flex; flex-wrap: wrap; gap: 6px; }
  .slr-mini div { display: flex; flex-direction: column; align-items: center; min-width: 56px; padding: 6px 8px; border-radius: 9px; background: #FFF4DE; }
  .slr-mini div.none { background: #f6f6f6; }
  .slr-mini .l { font-size: 10.5px; color: #888; white-space: nowrap; }
  .slr-mini .v { font-size: 15px; font-weight: 800; color: var(--navy); }
  .slr-mini div.none .v { color: #ccc; }

  @media (max-width: 1200px) { .slr-kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
  @media (max-width: 900px) { .slr-trio { grid-template-columns: 1fr; } }
  @media (max-width: 640px) {
    .slr-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .slr-kpi { padding: 12px 13px; }
    .slr-kpi-value { font-size: 19px; }
    .slr-kpi-label { font-size: 11px; }
    .slr-controls { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .slr-controls .slr-field:nth-child(3) { grid-column: 1 / -1; }
    .slr-controls .slr-seg { display: flex; } .slr-controls .slr-seg button { flex: 1; }
    .slr-field input, .slr-field select { width: 100%; }
    .slr-table .hide-sm { display: none; }
    .slr-table th, .slr-table td { padding-left: 7px; padding-right: 7px; }
    .slr-prod-extra { display: block; white-space: normal; }
    .slr-prod-sub.has-extra { display: none; }
    .slr-table.products { min-width: 0; }
    .slr-prod-name, .slr-prod-sub { max-width: 150px; }
    .slr-tools { width: 100%; }
    .slr-search { flex: 1 1 100%; }
    .slr-search input { width: 100%; }
    .slr-tools select { flex: 1; }
    .slr-detail-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .slr-detail-top img, .slr-detail-top .slr-prod-ph { width: 56px !important; height: 56px !important; }
    .slr-table.pivot .stick { min-width: 140px; max-width: 160px; }
  }
`
