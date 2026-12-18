// Sales Forecast — every toy's pace, and what the coming weeks should sell.
//
// Laid out like a race pit wall: the readouts up top, the season ahead as a
// row of sectors, and a timing tower ranking every toy by how fast it sells.
//
// Pace counts only the days a toy was actually on sale, so a toy added three
// weeks ago that sold 10 shows as selling about 30 per two months, not 10.
// Seasons are learned from the shop's own months (the owner can nudge any
// month), and every forecast comes with a likely range. All of the maths is
// in src/lib/forecast.js; this page only lays it out.

import React, { useEffect, useMemo, useState } from 'react'
import * as XLSX from 'xlsx'
import {
  ComposedChart, Area, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine, Cell,
} from 'recharts'
import {
  Download, Search, X, ArrowUp, ArrowDown, Info, AlertTriangle, RefreshCw, ShoppingCart, SlidersHorizontal, CalendarRange, Check,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { PageHeader, Card, Button, Spinner, Modal, useToast, Toasts } from '../components/UI'
import { getSettings } from '../lib/settings'
import { localToday } from '../lib/dates'
import { fmtDate, fmtRange, addDays, daysBetween, addMonths, startOfMonth, endOfMonth } from '../lib/salesReport'
import {
  MONTHS, MON, LOOKBACKS, HORIZONS, lookbackRange, horizonRange, monthlyHistory, learnSeason, finalSeason,
  forecastProducts, boardTotals, onOrderMap, seasonChart, demandBetween, recentWeeks, productKeyer, sumIndex, avgIndex,
} from '../lib/forecast'

const STORE_KEY = 'bnj_sales_forecast_v1'
const SEASON_KEY = 'forecast_season_adjust'
const ORANGE = '#FFA500'
const NAVY = '#0d1b2a'
const ROWS_STEP = 40

// The timing-tower labels. Colour always comes with the word.
const STATUS = {
  fastest: { label: 'Fastest', color: '#B07CFF', hint: 'One of the three quickest sellers' },
  gaining: { label: 'Gaining', color: '#2BD47D', hint: 'Its recent weeks sold at least 20% faster than the weeks before' },
  slowing: { label: 'Slowing', color: '#F5C518', hint: 'Its recent weeks sold at least 20% slower than the weeks before' },
  new: { label: 'New', color: '#4DA3FF', hint: 'Added in the last two weeks — too soon to be sure' },
  steady: { label: 'Steady', color: '#8FA3B8', hint: 'Selling at about the same pace' },
}
const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'short', label: 'Will run short' },
  { key: 'fastest', label: 'Fastest' },
  { key: 'gaining', label: 'Gaining' },
  { key: 'slowing', label: 'Slowing' },
  { key: 'new', label: 'New' },
  { key: 'out', label: 'Out of stock' },
]
const SORTS = [
  { key: 'pace', label: 'Fastest first' },
  { key: 'short', label: 'Short by most' },
  { key: 'runsOut', label: 'Runs out soonest' },
  { key: 'gaining', label: 'Gaining most' },
  { key: 'slowing', label: 'Slowing most' },
  { key: 'name', label: 'Name A–Z' },
]

function loadPrefs() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || 'null') || {} } catch { return {} }
}
function initialPrefs() {
  const p = loadPrefs()
  return {
    lookback: LOOKBACKS.some(l => l.key === p.lookback) ? p.lookback : '2m',
    horizon: HORIZONS.some(h => h.key === p.horizon) ? p.horizon : '2m',
    cover: p.cover === 'busy' ? 'busy' : 'expected',
  }
}

/** The owner's season nudges: whole percents, −90 to +300, months 1–12, zeros left out. */
function cleanAdjust(v) {
  const out = {}
  if (!v || typeof v !== 'object') return out
  for (let m = 1; m <= 12; m++) {
    const n = Math.round(Number(v[m]))
    if (Number.isFinite(n) && n !== 0) out[m] = Math.max(-90, Math.min(300, n))
  }
  return out
}

// ── Formatting ───────────────────────────────────────────────────────────────
const items = v => { const n = Number(v) || 0; return n > 0 && n < 1 ? '<1' : Math.round(n).toLocaleString() }
const pace = v => { const n = Number(v) || 0; return n === 0 ? '0' : n < 10 ? n.toFixed(1) : Math.round(n).toLocaleString() }
const fmtShort = (d, today) => {
  const s = fmtDate(d).replace(/ \d{4}$/, '')
  return today && d.slice(0, 4) !== today.slice(0, 4) ? `${s} ’${d.slice(2, 4)}` : s
}
const pctText = t => `${t > 0 ? '+' : ''}${Math.round(t * 100)}%`
const monthLabel = ym => `${MON[+ym.slice(5, 7) - 1]} ’${ym.slice(2, 4)}`

/** The season tag for a month: how busy it is against a normal month. */
function sectorOf(index) {
  if (index >= 1.25) return { tag: 'Peak', color: '#B07CFF' }
  if (index >= 1.08) return { tag: 'Busy', color: '#2BD47D' }
  if (index <= 0.92) return { tag: 'Quiet', color: '#F5C518' }
  return { tag: 'Normal', color: '#8FA3B8' }
}
/** Busy months warm, quiet months cool, a normal month plain grey. */
function seasonBg(index) {
  const d = index - 1
  if (Math.abs(d) < 0.04) return '#f2f3f5'
  if (d > 0) return `rgba(255,165,0,${Math.min(0.85, 0.15 + d * 0.7).toFixed(2)})`
  return `rgba(77,124,254,${Math.min(0.6, 0.12 + -d * 0.9).toFixed(2)})`
}

export default function SalesForecast() {
  const today = useMemo(() => localToday(), [])
  const [orders, setOrders] = useState([])
  const [products, setProducts] = useState([])
  const [batches, setBatches] = useState([])
  const [adjust, setAdjust] = useState({})
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [loadedAt, setLoadedAt] = useState(null)
  const [prefs, setPrefs] = useState(initialPrefs)
  const [category, setCategory] = useState('')
  const [filter, setFilter] = useState('all')
  const [sortBy, setSortBy] = useState('pace')
  const [search, setSearch] = useState('')
  const [showRows, setShowRows] = useState(ROWS_STEP)
  const [detail, setDetail] = useState(null)
  const [editSeason, setEditSeason] = useState(false)
  const [draft, setDraft] = useState({})
  const [saving, setSaving] = useState(false)
  const toast = useToast()

  const currency = getSettings().currency || 'MVR'
  const money = n => `${currency} ${Math.round(Number(n) || 0).toLocaleString()}`

  useEffect(() => { load() }, [])
  async function load() {
    setLoading(true); setLoadError('')
    const [o, p, b, s] = await Promise.all([
      supabase.from('orders')
        .select('id, product_id, product_name, qty, unit_price, total_price, discount, status, order_date')
        .order('order_date'),
      supabase.from('products')
        .select('id, name, category, brand, photo_url, stock_qty, cost_price, sell_price, discontinued, created_at')
        .order('name'),
      supabase.from('purchase_orders').select('product_id, product_name, qty, status, cost_type'),
      supabase.from('app_settings').select('value').eq('key', SEASON_KEY).maybeSingle(),
    ])
    const err = o.error || p.error
    if (err) setLoadError(err.message || 'Could not load sales')
    setOrders(o.data || [])
    setProducts(p.data || [])
    setBatches(b.error ? [] : (b.data || []))
    setAdjust(cleanAdjust(s.error ? null : s.data?.value))
    setLoadedAt(new Date())
    setLoading(false)
  }

  useEffect(() => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(prefs)) } catch { /* private browsing */ }
  }, [prefs])
  useEffect(() => { setShowRows(ROWS_STEP) }, [prefs.lookback, prefs.horizon, category, filter, sortBy, search])

  const lb = LOOKBACKS.find(l => l.key === prefs.lookback) || LOOKBACKS[1]
  const hz = HORIZONS.find(h => h.key === prefs.horizon) || HORIZONS[1]
  const [from, to] = lookbackRange(prefs.lookback, today)
  const [hFrom, hEnd] = horizonRange(prefs.horizon, today)
  // Toys typed by hand and not in the product list can't be ordered, so never count as short
  const needOf = r => (!r.id ? 0 : prefs.cover === 'busy' ? r.needSafe : r.need)

  const categories = useMemo(() => [...new Set(products.map(p => p.category).filter(Boolean))].sort(), [products])
  // One category: only its toys' orders, so the ranking and the chart are that category's
  const ordersIn = useMemo(() => {
    if (!category) return orders
    const keyOf = productKeyer(products)
    return orders.filter(o => { const k = keyOf(o); return k && k.p?.category === category })
  }, [orders, products, category])

  // Seasons come from the whole shop: steadier than one category's months
  const learned = useMemo(() => learnSeason(monthlyHistory(orders, products, today), today), [orders, products, today])
  const season = useMemo(() => finalSeason(learned, adjust), [learned, adjust])
  const draftSeason = useMemo(() => finalSeason(learned, draft), [learned, draft])
  const onOrder = useMemo(() => onOrderMap(batches, products), [batches, products])

  const rows = useMemo(
    () => forecastProducts({ orders: ordersIn, products, onOrder, from, to, horizonEnd: hEnd, season }),
    [ordersIn, products, onOrder, from, to, hEnd, season]
  )
  // Where each toy stood over the same length of time just before, for ▲▼ places
  const prevPos = useMemo(() => {
    const prevTo = addDays(from, -1)
    const prevFrom = addDays(addMonths(prevTo, -lb.months), 1)
    const prev = forecastProducts({ orders: ordersIn, products, from: prevFrom, to: prevTo, horizonEnd: addDays(prevTo, 28), season, soldOutRule: false })
    return new Map(prev.map(r => [r.key, r.position]))
  }, [ordersIn, products, from, lb.months, season])
  const recent = useMemo(() => recentWeeks(ordersIn, products, today, 8), [ordersIn, products, today])
  const chart = useMemo(() => seasonChart(monthlyHistory(ordersIn, products, today), rows, season, today, 6), [ordersIn, products, rows, season, today])

  const totals = useMemo(() => boardTotals(rows), [rows])
  const soldWindow = useMemo(() => demandBetween(ordersIn, products, from, to), [ordersIn, products, from, to])
  const last4 = useMemo(() => demandBetween(ordersIn, products, addDays(today, -27), today), [ordersIn, products, today])
  const prev4 = useMemo(() => demandBetween(ordersIn, products, addDays(today, -55), addDays(today, -28)), [ordersIn, products, today])

  // The months ahead, as sectors
  const sectors = useMemo(() => {
    const out = []
    for (let m = startOfMonth(hFrom); m <= hEnd; m = addMonths(m, 1)) {
      const last = endOfMonth(m)
      const a = m < hFrom ? hFrom : m
      const b = last > hEnd ? hEnd : last
      const c = +m.slice(5, 7) - 1
      out.push({ key: m, month: c, year: m.slice(0, 4), days: daysBetween(a, b) + 1, whole: a === m && b === last, index: season[c] })
    }
    return out
  }, [hFrom, hEnd, season])
  const peakIdx = Math.max(...sectors.map(s => s.index))

  const short = rows.filter(r => needOf(r) > 0)
  const shortUnits = short.reduce((s, r) => s + needOf(r), 0)
  const shortCost = short.reduce((s, r) => s + needOf(r) * r.costPrice, 0)

  const counts = {
    all: rows.length,
    short: rows.filter(r => needOf(r) > 0).length,
    fastest: rows.filter(r => r.fastest).length,
    gaining: rows.filter(r => r.trend != null && r.trend >= 0.2).length,
    slowing: rows.filter(r => r.trend != null && r.trend <= -0.2).length,
    new: rows.filter(r => r.isNew).length,
    out: rows.filter(r => r.runsOut === 'now').length,
  }

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    let list = rows.filter(r => {
      if (filter === 'short' && !(needOf(r) > 0)) return false
      if (filter === 'fastest' && !r.fastest) return false
      if (filter === 'gaining' && !(r.trend != null && r.trend >= 0.2)) return false
      if (filter === 'slowing' && !(r.trend != null && r.trend <= -0.2)) return false
      if (filter === 'new' && !r.isNew) return false
      if (filter === 'out' && r.runsOut !== 'now') return false
      if (q && !`${r.name} ${r.category} ${r.brand}`.toLowerCase().includes(q)) return false
      return true
    })
    const runKey = r => (r.runsOut === 'now' ? '0000' : r.runsOut || '9999')
    const trendKey = (r, dir) => (r.trend == null ? -Infinity : dir * r.trend)
    const by = {
      pace: (a, b) => a.position - b.position,
      short: (a, b) => (needOf(b) - needOf(a)) || (a.position - b.position),
      runsOut: (a, b) => runKey(a).localeCompare(runKey(b)) || (a.position - b.position),
      gaining: (a, b) => (trendKey(b, 1) - trendKey(a, 1)) || (a.position - b.position),
      slowing: (a, b) => (trendKey(b, -1) - trendKey(a, -1)) || (a.position - b.position),
      name: (a, b) => a.name.localeCompare(b.name),
    }[sortBy]
    return list.slice().sort(by)
  }, [rows, filter, search, sortBy, prefs.cover])

  // ── Actions ────────────────────────────────────────────────────────────────
  function orderShort(list) {
    const pick = (list || short).filter(r => r.id && needOf(r) > 0)
    if (!pick.length) { toast.info('Nothing is short — stock and what is coming cover the forecast'); return }
    const prefill = pick.map(r => ({
      product_id: r.id, product_name: r.name, qty: needOf(r), unit_cost: r.costPrice, current_stock: r.stock,
    }))
    try { localStorage.setItem('bnj_batch_prefill', JSON.stringify(prefill)) } catch { /* private browsing */ }
    toast.success('Opening Batch Orders to review…')
    setTimeout(() => window.dispatchEvent(new CustomEvent('bnj-navigate', { detail: 'purchase-orders' })), 400)
  }
  function downloadExcel() {
    try {
      exportExcel({ rows, learned, season, adjust, chart, from, to, hFrom, hEnd, lb, hz, currency, category, prevPos, cover: prefs.cover })
      toast.success('Excel file downloaded')
    } catch (e) {
      toast.error('Could not make the Excel file: ' + e.message)
    }
  }
  function startEdit() { setDraft({ ...adjust }); setEditSeason(true) }
  async function saveSeason() {
    const clean = cleanAdjust(draft)
    setSaving(true)
    const { error } = await supabase.from('app_settings').upsert({ key: SEASON_KEY, value: clean, updated_at: new Date().toISOString() })
    setSaving(false)
    if (error) { toast.error('Could not save the season: ' + (error.message || 'try again')); return }
    setAdjust(clean); setEditSeason(false)
    toast.success('Season saved — the forecast now uses it')
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  const subtitle = 'Every toy’s pace, and what the coming weeks should sell — season by season.'
  if (loading) return <div><PageHeader title="Sales Forecast" subtitle={subtitle} /><Spinner /></div>

  const windowDays = daysBetween(from, to) + 1
  const paceNow = last4 / 4
  const paceChange = prev4 > 0 ? last4 / prev4 - 1 : null
  const horizonIdx = avgIndex(hFrom, hEnd, season)
  const visible = shown.slice(0, showRows)

  return (
    <div className="fc">
      <style>{CSS}</style>
      <Toasts toasts={toast.toasts} />

      <PageHeader
        title="Sales Forecast"
        subtitle={subtitle}
        action={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="ghost" onClick={downloadExcel}><Download size={14} /> Excel</Button>
            <Button onClick={() => orderShort()} disabled={!short.length}>
              <ShoppingCart size={14} /> Order what’s short{short.length ? ` (${short.length})` : ''}
            </Button>
          </div>
        }
      />

      {loadError && (
        <div className="fc-alert" role="alert">
          <AlertTriangle size={16} />
          <div style={{ flex: 1 }}>Some sales could not be loaded, so the forecast may be low: {loadError}</div>
          <Button size="sm" variant="ghost" onClick={load}><RefreshCw size={13} /> Try again</Button>
        </div>
      )}

      {/* ── Pit wall ── */}
      <section className="fc-wall" aria-label="Forecast settings and headline numbers">
        <div className="fc-wall-controls">
          <div className="fc-ctl">
            <span className="fc-ctl-label" id="fc-lb">Look back</span>
            <div className="fc-seg" role="group" aria-labelledby="fc-lb">
              {LOOKBACKS.map(l => (
                <button key={l.key} className={prefs.lookback === l.key ? 'on' : ''} aria-pressed={prefs.lookback === l.key}
                  onClick={() => setPrefs(p => ({ ...p, lookback: l.key }))}>{l.label}</button>
              ))}
            </div>
          </div>
          <div className="fc-ctl">
            <span className="fc-ctl-label" id="fc-hz">Forecast ahead</span>
            <div className="fc-seg" role="group" aria-labelledby="fc-hz">
              {HORIZONS.map(h => (
                <button key={h.key} className={prefs.horizon === h.key ? 'on' : ''} aria-pressed={prefs.horizon === h.key}
                  onClick={() => setPrefs(p => ({ ...p, horizon: h.key }))}>{h.label}</button>
              ))}
            </div>
          </div>
          <div className="fc-ctl">
            <span className="fc-ctl-label" id="fc-cv">Plan for</span>
            <div className="fc-seg" role="group" aria-labelledby="fc-cv">
              <button className={prefs.cover === 'expected' ? 'on' : ''} aria-pressed={prefs.cover === 'expected'}
                title="Order enough for the forecast itself"
                onClick={() => setPrefs(p => ({ ...p, cover: 'expected' }))}>Expected</button>
              <button className={prefs.cover === 'busy' ? 'on' : ''} aria-pressed={prefs.cover === 'busy'}
                title="Order enough for the top of the likely range, so a busy spell doesn't empty the shelf"
                onClick={() => setPrefs(p => ({ ...p, cover: 'busy' }))}>Busy case</button>
            </div>
          </div>
          <div className="fc-ctl">
            <label className="fc-ctl-label" htmlFor="fc-cat">Category</label>
            <select id="fc-cat" className="fc-select" value={category} onChange={e => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {categories.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        </div>

        <div className="fc-wall-line">
          <CalendarRange size={14} color={ORANGE} />
          <span>Measured <b>{fmtRange(from, to)}</b> · {windowDays} days</span>
          <span className="fc-dim">→ forecasting <b>{fmtRange(hFrom, hEnd)}</b></span>
          {loadedAt && (
            <span className="fc-asof">
              <span className="fc-live" aria-hidden="true" />As of {loadedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              <button className="fc-iconbtn" onClick={load} title="Load the latest sales" aria-label="Load the latest sales"><RefreshCw size={12} /></button>
            </span>
          )}
        </div>

        <div className="fc-readouts">
          <Readout label={`Sold · last ${lb.label}`} value={items(soldWindow)} unit="items"
            sub={`${rows.length} toy${rows.length === 1 ? '' : 's'} sold at least one`} />
          <Readout label={`Forecast · next ${hz.label}`} value={items(totals.units)} unit="items" accent
            sub={totals.units > 0 ? `likely ${items(totals.low)} – ${items(totals.high)}` : 'nothing to go on yet'}
            sub2={totals.revenue > 0 ? `≈ ${money(totals.revenue)} in sales` : null} />
          <Readout label="Selling now" value={pace(paceNow)} unit="a week"
            sub="the last 4 weeks"
            delta={paceChange} deltaText={paceChange == null ? null : `${pctText(paceChange)} on the 4 weeks before`} />
          <Readout label="Will run short" value={short.length} unit={short.length === 1 ? 'toy' : 'toys'} warn={short.length > 0}
            sub={short.length ? `need ${shortUnits.toLocaleString()} more${prefs.cover === 'busy' ? ' (busy case)' : ''}` : 'stock + what’s coming covers it'}
            sub2={short.length && shortCost > 0 ? `≈ ${money(shortCost)} at cost` : (counts.out ? `${counts.out} out of stock now` : null)} />
        </div>

        <div className="fc-sectors" aria-label="The months ahead">
          <div className="fc-sectors-head">
            <span className="fc-ctl-label">The season ahead</span>
            <span className="fc-dim">
              {learned.learned ? `averages ×${horizonIdx.toFixed(2)} a normal month` : 'not learned yet — every month counts as normal'}
            </span>
          </div>
          <div className="fc-sector-row">
            {sectors.map(s => {
              const t = sectorOf(s.index)
              const isPeak = s.index === peakIdx && s.index >= 1.25
              return (
                <div key={s.key} className="fc-sector" style={{ flexGrow: s.days }}
                  title={`${MONTHS[s.month]} ${s.year}: ×${s.index.toFixed(2)} a normal month${s.whole ? '' : ` (${s.days} days of it)`}`}>
                  <div className="fc-sector-bar" style={{ background: t.color, opacity: isPeak ? 1 : 0.85 }} />
                  <div className="fc-sector-name">{MON[s.month]}{s.whole ? '' : <span className="fc-dim"> · {s.days}d</span>}</div>
                  <div className="fc-sector-val">×{s.index.toFixed(2)} <span className="fc-sector-tag">{t.tag}</span></div>
                </div>
              )
            })}
          </div>
        </div>
      </section>

      {/* ── Season ── */}
      <Card style={{ marginBottom: 16 }}>
        <div className="fc-head">
          <div>
            <h3 className="fc-h3">Season · month by month</h3>
            <div className="fc-sub">Items sold each month{category ? ` in ${category}` : ''}, and what the next six should sell.</div>
          </div>
          <div className="fc-legend" aria-hidden="true">
            <span><i className="ln solid" />Sold</span>
            <span><i className="ln dash" />Forecast</span>
            <span><i className="band" />Likely range</span>
          </div>
        </div>
        <SeasonChart chart={chart} today={today} />

        <div className="fc-strip-head">
          <div>
            <h4 className="fc-h4">How busy each month usually is</h4>
            <div className="fc-sub">
              {learned.learned
                ? <>Learned from {learned.monthsUsed} full months of the shop’s sales, with growth taken out. ×1.50 sells half as much again as a normal month.</>
                : <>Needs 9 full months of sales to learn the seasons ({learned.monthsUsed} so far). Until then every month counts as normal — you can still mark busy months yourself.</>}
            </div>
          </div>
          {!editSeason
            ? <Button size="sm" variant="ghost" onClick={startEdit}><SlidersHorizontal size={13} /> Adjust months</Button>
            : (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <Button size="sm" variant="ghost" onClick={() => setDraft({})}>Clear all</Button>
                <Button size="sm" variant="ghost" onClick={() => setEditSeason(false)}>Cancel</Button>
                <Button size="sm" onClick={saveSeason} disabled={saving}><Check size={13} /> {saving ? 'Saving…' : 'Save'}</Button>
              </div>
            )}
        </div>
        <div className="fc-strip">
          {MON.map((m, i) => {
            const v = editSeason ? draftSeason[i] : season[i]
            const adj = editSeason ? Math.round(Number(draft[i + 1]) || 0) : (adjust[i + 1] || 0)
            const isNow = i === +today.slice(5, 7) - 1
            return (
              <div key={m} className={`fc-month${isNow ? ' now' : ''}`} style={{ background: seasonBg(v) }}
                title={`${MONTHS[i]}: ×${v.toFixed(2)} a normal month${learned.learned ? ` (learned ×${learned.index[i].toFixed(2)} from ${learned.samples[i]} year${learned.samples[i] === 1 ? '' : 's'})` : ''}${adj ? `, your change ${adj > 0 ? '+' : ''}${adj}%` : ''}`}>
                <div className="m">{m}{isNow && <span className="fc-now-dot" aria-label="this month" />}</div>
                <div className="v">×{v.toFixed(2)}</div>
                <div className={`a${adj ? ' yours' : ''}`}>
                  {adj ? `${adj > 0 ? '+' : ''}${adj}% yours` : learned.learned ? `${learned.samples[i]} yr` : 'normal'}
                </div>
                {editSeason && (
                  <label className="fc-adj">
                    <span className="fc-sr-only">{MONTHS[i]} change in percent</span>
                    <input type="number" inputMode="numeric" step="5" min="-90" max="300" placeholder="0"
                      value={draft[i + 1] ?? ''}
                      onChange={e => setDraft(d => ({ ...d, [i + 1]: e.target.value }))} />
                    <span aria-hidden="true">%</span>
                  </label>
                )}
              </div>
            )
          })}
        </div>
        {editSeason && (
          <div className="fc-note">
            <Info size={14} />
            <span>Add or take away a percentage for months you know are different — Eid, school holidays, a big sale. +30 makes a month sell 30% more than learned. It is saved for everyone.</span>
          </div>
        )}
      </Card>

      {/* ── Timing tower ── */}
      <section className="fc-tower" aria-label="Every toy ranked by pace">
        <div className="fc-head dark">
          <div>
            <h3 className="fc-h3 dark">Timing tower</h3>
            <div className="fc-sub dark">
              Every toy that sold in the last {lb.label}, fastest first. Pace counts only the days a toy was on sale — a toy added three weeks ago is judged on three weeks.
            </div>
          </div>
        </div>
        <div className="fc-tower-tools">
          <div className="fc-filters" role="group" aria-label="Show">
            {FILTERS.map(f => (
              <button key={f.key} className={`fc-fchip${filter === f.key ? ' on' : ''}`} aria-pressed={filter === f.key}
                onClick={() => setFilter(f.key)} disabled={f.key !== 'all' && !counts[f.key]}>
                {STATUS[f.key] && <i style={{ background: STATUS[f.key].color }} />}
                {f.label} <b>{counts[f.key]}</b>
              </button>
            ))}
          </div>
          <div className="fc-tools-right">
            <div className="fc-search">
              <Search size={13} />
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Find a toy" aria-label="Find a toy" />
              {search && <button onClick={() => setSearch('')} aria-label="Clear search"><X size={12} /></button>}
            </div>
            <select className="fc-select" value={sortBy} onChange={e => setSortBy(e.target.value)} aria-label="Sort by">
              {SORTS.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </div>
        </div>

        {!rows.length ? (
          <div className="fc-empty">Nothing sold in the last {lb.label}{category ? ` in ${category}` : ''} — try looking further back.</div>
        ) : !shown.length ? (
          <div className="fc-empty">No toys match.</div>
        ) : (
          <div className="fc-scroll">
            <table className="fc-table">
              <thead>
                <tr>
                  <th className="pos" title="Position, and places gained or lost against the same length of time before">P</th>
                  <th>Toy</th>
                  <th className="n hide-tab" title={`Items sold in the last ${lb.label}`}>Sold</th>
                  <th className="hide-tab" title="Days it was on sale out of the days looked at">Days<br />on sale</th>
                  <th className="n hide-tab" title={`What it would have sold had it been on sale the whole ${lb.label}`}>Full<br />{lb.label}</th>
                  <th className="n hide-md">Per<br />week</th>
                  <th className="hide-md" title="Items sold each of the last 8 weeks; this week in orange">Last<br />8 weeks</th>
                  <th className="hide-tab">Status</th>
                  <th className="n" title={`Forecast for the next ${hz.label}, with the likely range`}>Next<br />{hz.label}</th>
                  <th className="n hide-narrow">Stock</th>
                  <th className="hide-sm">Runs<br />out</th>
                  <th className="n" title={prefs.cover === 'busy' ? 'Items to order to cover the top of the likely range' : 'Items to order to cover the forecast'}>Short<br />by</th>
                </tr>
              </thead>
              <tbody>
                {visible.map(r => {
                  const pc = prevPos.has(r.key) ? prevPos.get(r.key) - r.position : null
                  const need = needOf(r)
                  const partOfWindow = r.daysOnSale < r.windowDays
                  return (
                    <tr key={r.key} className="click" onClick={() => setDetail(r)} tabIndex={0}
                      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDetail(r) } }}>
                      <td className="pos">
                        <div className={`fc-p${r.position <= 3 ? ' top' : ''}`}>{r.position}</div>
                        {pc != null && pc !== 0 && (
                          <div className={`fc-pc ${pc > 0 ? 'up' : 'down'}`} title={`${Math.abs(pc)} place${Math.abs(pc) === 1 ? '' : 's'} ${pc > 0 ? 'up' : 'down'} on the ${lb.label} before`}>
                            {pc > 0 ? <ArrowUp size={10} /> : <ArrowDown size={10} />}{Math.abs(pc)}
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="fc-toy">
                          {r.photo ? <img src={r.photo} alt="" width={30} height={30} loading="lazy" /> : <div className="fc-toy-ph">{(r.name || '?').slice(0, 1).toUpperCase()}</div>}
                          <div style={{ minWidth: 0 }}>
                            <div className="fc-toy-name" title={r.name}>{r.name}</div>
                            <div className="fc-toy-sub hide-sm">
                              {r.category || 'No category'}
                              {r.soldOut ? ` · sold out ${fmtShort(r.onSaleTo)}` : r.onSaleFrom > from ? ` · added ${fmtShort(r.onSaleFrom)}` : ''}
                            </div>
                            <div className="fc-toy-sm">
                              <span>{r.sold} in {r.daysOnSale}d{partOfWindow ? ` ≈ ${items(r.fullWindow)}/${lb.label.replace(' months', 'mo').replace(' month', 'mo')}` : ''}</span>
                              <StatusPill status={r.status} small />
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="n hide-tab b">{r.sold.toLocaleString()}</td>
                      <td className="hide-tab">
                        <div className="fc-days" title={`On sale ${r.daysOnSale} of ${r.windowDays} days (${fmtRange(r.onSaleFrom, r.onSaleTo)})`}>
                          <div className="fc-days-bar"><div style={{ width: `${Math.min(100, r.daysOnSale / r.windowDays * 100)}%` }} /></div>
                          <span>{r.daysOnSale}<span className="fc-dim">/{r.windowDays}d</span></span>
                        </div>
                      </td>
                      <td className="n hide-tab">
                        {partOfWindow ? <b className="fc-full">≈{items(r.fullWindow)}</b> : <span className="fc-dim">{r.sold.toLocaleString()}</span>}
                      </td>
                      <td className="n hide-md">
                        {pace(r.perWeek)}
                        {r.trend != null && Math.abs(r.trend) >= 0.05 && (
                          <span className={`fc-trend ${r.trend > 0 ? 'up' : 'down'}`}>{r.trend > 0 ? '▲' : '▼'}{Math.abs(Math.round(r.trend * 100))}%</span>
                        )}
                      </td>
                      <td className="hide-md"><Spark data={recent.get(r.key)} /></td>
                      <td className="hide-tab"><StatusPill status={r.status} /></td>
                      <td className="n">
                        <div className="fc-fc">{items(r.forecast)}</div>
                        <div className="fc-range">{items(r.low)}–{items(r.high)}</div>
                      </td>
                      <td className="n hide-narrow">
                        <span className={r.stock <= 0 ? 'fc-out' : ''}>{r.stock <= 0 ? 'Out' : r.stock.toLocaleString()}</span>
                        {r.coming > 0 && <div className="fc-coming">+{r.coming} coming</div>}
                      </td>
                      <td className="hide-sm"><RunsOut r={r} today={today} hEnd={hEnd} /></td>
                      <td className="n">
                        {!r.id ? <span className="fc-dim" title="Not in the product list">—</span>
                          : need > 0 ? <b className="fc-need">{need.toLocaleString()}</b>
                          : <span className="fc-ok" title="Stock and what is coming cover the forecast"><Check size={13} /><span className="fc-sr-only">Covered</span></span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              {filter === 'all' && !search && (
                <tfoot>
                  <tr>
                    <td className="pos" />
                    <td>All {rows.length} toys</td>
                    <td className="n hide-tab">{rows.reduce((s, r) => s + r.sold, 0).toLocaleString()}</td>
                    <td className="hide-tab" />
                    <td className="n hide-tab" />
                    <td className="n hide-md">{pace(rows.reduce((s, r) => s + r.perWeek, 0))}</td>
                    <td className="hide-md" />
                    <td className="hide-tab" />
                    <td className="n"><div className="fc-fc">{items(totals.units)}</div><div className="fc-range">{items(totals.low)}–{items(totals.high)}</div></td>
                    <td className="n hide-narrow">{rows.reduce((s, r) => s + Math.max(0, r.stock), 0).toLocaleString()}</td>
                    <td className="hide-sm" />
                    <td className="n">{shortUnits ? <b className="fc-need">{shortUnits.toLocaleString()}</b> : '—'}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
        {shown.length > showRows && (
          <button className="fc-more" onClick={() => setShowRows(n => n + ROWS_STEP)}>Show {Math.min(ROWS_STEP, shown.length - showRows)} more of {shown.length - showRows}</button>
        )}
        <div className="fc-key" aria-label="What the labels mean">
          {Object.entries(STATUS).map(([k, s]) => (
            <span key={k}><i style={{ background: s.color }} /><b>{s.label}</b> {s.hint.toLowerCase()}</span>
          ))}
        </div>
      </section>

      <div className="fc-foot">
        <Info size={14} />
        <div>
          <b>How the forecast works.</b> Each toy’s pace is what it sold divided by the days it was on sale: from the day it was added (or the start of the look-back), to today — or to its last sale if the shelf is empty now. At least a week is always counted. The second half of those days counts 60%, the first 40%. Then the season is laid on top: a ×1.5 month sells half as much again. The likely range is where 8 in 10 outcomes should land. Every order that was not cancelled counts as a sale wanted, paid or not; delivery and other charges, and discontinued toys, are left out.
        </div>
      </div>

      {detail && (
        <Telemetry r={detail} today={today} from={from} hEnd={hEnd} season={season} lb={lb} hz={hz}
          cover={prefs.cover} money={money} prevPos={prevPos}
          onOrder={() => { setDetail(null); orderShort([detail]) }}
          onClose={() => setDetail(null)} />
      )}
    </div>
  )
}

// ── Pieces ───────────────────────────────────────────────────────────────────
function Readout({ label, value, unit, sub, sub2, accent, warn, delta, deltaText }) {
  return (
    <div className={`fc-readout${accent ? ' accent' : ''}${warn ? ' warn' : ''}`}>
      <div className="fc-readout-label">{label}</div>
      <div className="fc-readout-value"><span className="fc-mono">{value}</span><span className="fc-readout-unit">{unit}</span></div>
      {sub && <div className="fc-readout-sub">{sub}</div>}
      {deltaText && (
        <div className={`fc-readout-delta ${delta > 0.02 ? 'up' : delta < -0.02 ? 'down' : 'flat'}`}>
          {delta > 0.02 ? <ArrowUp size={11} /> : delta < -0.02 ? <ArrowDown size={11} /> : null}{deltaText}
        </div>
      )}
      {sub2 && <div className="fc-readout-sub">{sub2}</div>}
    </div>
  )
}

function StatusPill({ status, small, light }) {
  const s = STATUS[status] || STATUS.steady
  return (
    <span className={`fc-pill${small ? ' small' : ''}${light ? ' light' : ''}`} title={s.hint}
      style={{ borderColor: s.color, background: light ? `${s.color}22` : `${s.color}1f` }}>
      <i style={{ background: s.color }} />{s.label}
    </span>
  )
}

function RunsOut({ r, today, hEnd }) {
  if (r.runsOut === 'now') return <span className="fc-runs now">{r.coming > 0 ? 'Out · more coming' : 'Out now'}</span>
  if (!r.runsOut) return <span className="fc-dim" title="Lasts beyond two years at this pace">Not soon</span>
  const days = daysBetween(today, r.runsOut)
  const soon = r.runsOut <= hEnd
  return (
    <span className={`fc-runs${soon ? ' soon' : ''}`} title={fmtDate(r.runsOut)}>
      {fmtShort(r.runsOut, today)}<span className="fc-runs-in">in {days} day{days === 1 ? '' : 's'}</span>
    </span>
  )
}

function Spark({ data }) {
  if (!data) return <span className="fc-dim">—</span>
  const max = Math.max(1, ...data)
  const w = 7, gap = 2, h = 22
  return (
    <svg width={data.length * (w + gap)} height={h} role="img" aria-label={`Last ${data.length} weeks: ${data.join(', ')}`} style={{ display: 'block' }}>
      <title>{`Last ${data.length} weeks, oldest first: ${data.join(', ')}`}</title>
      {data.map((v, i) => {
        const bh = v ? Math.max(3, Math.round(v / max * (h - 2))) : 1.5
        return <rect key={i} x={i * (w + gap)} y={h - bh} width={w} height={bh} rx={1.5}
          fill={!v ? '#2a4058' : i === data.length - 1 ? ORANGE : '#9fb3c8'} />
      })}
    </svg>
  )
}

function SeasonChart({ chart, today }) {
  const thisMonth = today.slice(0, 7)
  const data = chart.map((c, i) => {
    const next = chart[i + 1]
    const row = { label: monthLabel(c.month), month: c.month, partial: !!c.partial }
    if (c.partial) {
      row.soFar = c.actual; row.forecast = c.forecast; row.range = [c.low, c.high]
    } else if (c.forecast != null) {
      row.forecast = c.forecast; row.range = [c.low, c.high]
    } else {
      row.actual = c.actual
      // The dashed line starts where the solid one ends
      if (next && next.partial) { row.forecast = c.actual; row.range = [c.actual, c.actual] }
    }
    return row
  })
  if (!data.length) return <div className="fc-empty light">No sales yet.</div>
  const nowLabel = monthLabel(thisMonth)
  return (
    <div style={{ width: '100%', height: 260 }}>
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 16, right: 12, bottom: 0, left: -12 }}>
          <CartesianGrid stroke="#f0f0f0" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#888' }} tickLine={false} axisLine={{ stroke: '#e6e6e6' }} interval="preserveStartEnd" minTickGap={8} />
          <YAxis tick={{ fontSize: 11, fill: '#888' }} tickLine={false} axisLine={false} allowDecimals={false} width={48} />
          <Tooltip content={<SeasonTip />} cursor={{ stroke: '#d8d8d8', strokeWidth: 1 }} />
          <ReferenceLine x={nowLabel} stroke="#b9bec6" strokeDasharray="4 4" strokeWidth={1.5}
            label={{ value: 'Now', position: 'top', fontSize: 10.5, fill: '#888' }} />
          <Area dataKey="range" stroke="none" fill={ORANGE} fillOpacity={0.16} isAnimationActive={false} connectNulls={false} activeDot={false} />
          <Line dataKey="actual" stroke={NAVY} strokeWidth={2} dot={{ r: 3, fill: NAVY, strokeWidth: 0 }} activeDot={{ r: 5 }} isAnimationActive={false} connectNulls={false} />
          <Line dataKey="forecast" stroke={ORANGE} strokeWidth={2} strokeDasharray="6 4" dot={{ r: 3, fill: '#fff', stroke: ORANGE, strokeWidth: 1.5 }} activeDot={{ r: 5 }} isAnimationActive={false} connectNulls={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

function SeasonTip({ active, payload }) {
  if (!active || !payload || !payload.length) return null
  const d = payload[0].payload
  const [y, m] = d.month.split('-')
  const isForecastOnly = d.actual == null
  return (
    <div className="fc-tip">
      <div className="fc-tip-title">{MONTHS[+m - 1]} {y}{d.partial ? ' · this month' : ''}</div>
      {d.actual != null && <div><i className="ln solid" />Sold <b>{items(d.actual)}</b></div>}
      {d.partial && <div><i className="ln solid" />Sold so far <b>{items(d.soFar)}</b></div>}
      {isForecastOnly && d.forecast != null && (
        <>
          <div><i className="ln dash" />{d.partial ? 'Whole month' : 'Forecast'} <b>{items(d.forecast)}</b></div>
          <div className="fc-tip-dim">likely {items(d.range[0])} – {items(d.range[1])}</div>
        </>
      )}
    </div>
  )
}

/** One toy in full: its weeks, what comes next, and the working in plain words. */
function Telemetry({ r, today, from, hEnd, season, lb, hz, cover, money, prevPos, onOrder, onClose }) {
  const weeks = useMemo(() => {
    const hist = []
    for (let end = today; end >= r.onSaleFrom && hist.length < 52; end = addDays(end, -7)) {
      const start = addDays(end, -6)
      let n = 0
      for (let d = start; d <= end; d = addDays(d, 1)) n += r.daily[d] || 0
      hist.unshift({ start: start < r.onSaleFrom ? r.onSaleFrom : start, end, sold: n, part: start < r.onSaleFrom })
    }
    const ahead = []
    for (let start = addDays(today, 1); start <= hEnd; start = addDays(start, 7)) {
      const end = addDays(start, 6) > hEnd ? hEnd : addDays(start, 6)
      ahead.push({ start, end, forecast: r.base * sumIndex(start, end, season), part: daysBetween(start, end) < 6 })
    }
    return [...hist, ...ahead].map(w => ({ ...w, label: fmtShort(w.start) }))
  }, [r, today, hEnd, season])
  const lastHist = [...weeks].reverse().find(w => w.sold != null)
  const need = !r.id ? 0 : cover === 'busy' ? r.needSafe : r.need
  const measuredIdx = avgIndex(r.onSaleFrom, r.onSaleTo, season)
  const aheadIdx = avgIndex(addDays(today, 1), hEnd, season)
  const pc = prevPos.has(r.key) ? prevPos.get(r.key) - r.position : null
  const added = r.onSaleFrom > from && !r.soldOut
  const stats = [
    { l: `Sold · last ${lb.label}`, v: r.sold.toLocaleString() },
    { l: 'Days on sale', v: `${r.daysOnSale} of ${r.windowDays}` },
    { l: 'Per week', v: pace(r.perWeek) },
    { l: `Over a full ${lb.label}`, v: `≈ ${items(r.fullWindow)}` },
    { l: `Next ${hz.label}`, v: items(r.forecast), s: `likely ${items(r.low)} – ${items(r.high)}` },
    { l: 'In stock', v: r.stock <= 0 ? 'Out' : r.stock.toLocaleString(), s: r.coming ? `+${r.coming} on a batch order` : null },
    { l: 'Runs out', v: r.runsOut === 'now' ? 'Now' : r.runsOut ? fmtShort(r.runsOut, today) : 'Not soon' },
    { l: cover === 'busy' ? 'Short by (busy case)' : 'Short by', v: need > 0 ? need.toLocaleString() : 'Covered', warn: need > 0 },
  ]
  return (
    <Modal title={r.name} subtitle={`${r.category || 'No category'} · P${r.position}${pc ? ` (${pc > 0 ? '▲' : '▼'}${Math.abs(pc)})` : ''}`} onClose={onClose} width={780}>
      <div className="fc-tel-top">
        {r.photo ? <img src={r.photo} alt="" width={64} height={64} /> : <div className="fc-toy-ph big">{(r.name || '?').slice(0, 1).toUpperCase()}</div>}
        <div style={{ flex: 1, minWidth: 0 }}>
          <StatusPill status={r.status} light />
          <span className={`fc-conf ${r.confidence}`}>
            {r.confidence === 'good' ? 'Plenty to go on' : r.confidence === 'fair' ? 'Fair amount to go on' : 'Little to go on — treat as a rough guide'}
          </span>
        </div>
        {r.id && need > 0 && <Button onClick={onOrder}><ShoppingCart size={14} /> Order {need}</Button>}
      </div>

      <div className="fc-tel-stats">
        {stats.map(s => (
          <div key={s.l} className={s.warn ? 'warn' : ''}>
            <div className="l">{s.l}</div>
            <div className="v">{s.v}</div>
            {s.s && <div className="s">{s.s}</div>}
          </div>
        ))}
      </div>

      <div className="fc-tel-chart-head">
        <h4 className="fc-h4" style={{ margin: 0 }}>Week by week</h4>
        <div className="fc-legend" aria-hidden="true">
          <span><i className="sq" style={{ background: NAVY }} />Sold</span>
          <span><i className="sq" style={{ background: ORANGE }} />Forecast</span>
        </div>
      </div>
      <div style={{ width: '100%', height: 200 }}>
        <ResponsiveContainer>
          <BarChart data={weeks} margin={{ top: 14, right: 6, bottom: 0, left: -18 }} barCategoryGap="18%">
            <CartesianGrid stroke="#f0f0f0" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 10.5, fill: '#888' }} tickLine={false} axisLine={{ stroke: '#e6e6e6' }} interval="preserveStartEnd" minTickGap={14} />
            <YAxis tick={{ fontSize: 10.5, fill: '#888' }} tickLine={false} axisLine={false} allowDecimals={false} width={44} />
            <Tooltip cursor={{ fill: 'rgba(13,27,42,.05)' }} content={<WeekTip />} />
            {lastHist && <ReferenceLine x={lastHist.label} stroke="#b9bec6" strokeDasharray="4 4" strokeWidth={1.5} label={{ value: 'This week', position: 'top', fontSize: 10, fill: '#888' }} />}
            <Bar dataKey="sold" stackId="w" maxBarSize={20} radius={[4, 4, 0, 0]} isAnimationActive={false}>
              {weeks.map((w, i) => <Cell key={i} fill={NAVY} />)}
            </Bar>
            <Bar dataKey="forecast" stackId="w" maxBarSize={20} radius={[4, 4, 0, 0]} isAnimationActive={false}>
              {weeks.map((w, i) => <Cell key={i} fill={ORANGE} fillOpacity={w.part ? 0.55 : 0.85} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <h4 className="fc-h4">How this was worked out</h4>
      <ol className="fc-working">
        <li>
          Sold <b>{r.sold}</b> in the <b>{r.daysOnSale} day{r.daysOnSale === 1 ? '' : 's'}</b> it was on sale
          ({fmtRange(r.onSaleFrom, r.onSaleTo)}){r.daysOnSale < r.windowDays && <>
            {' '}— not the whole {r.windowDays}: {r.soldOut ? `the shelf has been empty since its last sale on ${fmtDate(r.onSaleTo)}` : added ? `it was added on ${fmtDate(r.onSaleFrom)}` : `its first sale was ${fmtDate(r.onSaleFrom)}`}
          </>}.
          {r.daysOnSale < 7 && <> A week is counted at the least, so one good day does not read as a pace.</>}
        </li>
        <li>That is <b>{pace(r.perWeek)} a week</b> — about <b>{items(r.fullWindow)}</b> had it been on sale the whole {lb.label}.</li>
        {r.trend != null && (
          <li>
            Its later days sold {Math.abs(r.trend) < 0.05 ? 'at about the same pace as' : <><b>{pctText(r.trend)}</b> {r.trend > 0 ? 'faster than' : 'slower than'}</>} its earlier ones, so the recent half counts 60% and the earlier half 40%.
          </li>
        )}
        <li>
          {Math.abs(aheadIdx - measuredIdx) < 0.03
            ? <>The season ahead is about as busy as when it was measured.</>
            : <>The season ahead runs at <b>×{aheadIdx.toFixed(2)}</b> a normal month against <b>×{measuredIdx.toFixed(2)}</b> when it was measured, so the forecast is {aheadIdx > measuredIdx ? 'raised' : 'lowered'} to match.</>}
          {' '}Next {hz.label}: <b>{items(r.forecast)}</b>, likely between {items(r.low)} and {items(r.high)}{r.avgPrice > 0 ? <> (≈ {money(r.forecast * r.avgPrice)} in sales)</> : null}.
        </li>
        <li>
          {r.stock > 0 ? <>There {r.stock === 1 ? 'is' : 'are'} <b>{r.stock}</b> on the shelf</> : <>The shelf is empty</>}
          {r.coming > 0 ? <> and <b>{r.coming}</b> on a batch order</> : null}.{' '}
          {need > 0
            ? <>Order <b>{need}</b> to cover {cover === 'busy' ? 'the busy case' : 'the forecast'}{cover === 'busy' ? '' : r.needSafe > r.need ? ` (${r.needSafe} for the busy case)` : ''}.</>
            : <>That covers {cover === 'busy' ? 'the busy case' : 'the forecast'}.</>}
        </li>
      </ol>
    </Modal>
  )
}

function WeekTip({ active, payload }) {
  if (!active || !payload || !payload.length) return null
  const w = payload[0].payload
  return (
    <div className="fc-tip">
      <div className="fc-tip-title">{fmtRange(w.start, w.end, { year: false })}</div>
      {w.sold != null
        ? <div><i className="sq" style={{ background: NAVY }} />Sold <b>{w.sold}</b>{w.part ? <span className="fc-tip-dim"> (part week)</span> : null}</div>
        : <div><i className="sq" style={{ background: ORANGE }} />Forecast <b>{pace(w.forecast)}</b></div>}
    </div>
  )
}

// ── Excel ────────────────────────────────────────────────────────────────────
function exportExcel({ rows, learned, season, adjust, chart, from, to, hFrom, hEnd, lb, hz, currency, category, prevPos, cover }) {
  const wb = XLSX.utils.book_new()
  const add = (aoa, name, cols) => {
    const ws = XLSX.utils.aoa_to_sheet(aoa)
    if (cols) ws['!cols'] = cols.map(w => ({ wch: w }))
    XLSX.utils.book_append_sheet(wb, ws, name)
  }
  const r1 = v => Math.round(v * 10) / 10
  const head = [
    ['Bricks & Joy — Sales Forecast'],
    [`Measured ${fmtRange(from, to)} (last ${lb.label}) · forecast ${fmtRange(hFrom, hEnd)} (next ${hz.label})${category ? ` · ${category}` : ''}`],
    [`Short by is for the ${cover === 'busy' ? 'busy case (top of the likely range)' : 'forecast'}. Likely range = where 8 in 10 outcomes should land.`],
    [],
  ]
  add([
    ...head,
    ['Position', 'Places ▲▼', 'Product', 'Category', 'Status', `Sold (last ${lb.label})`, 'On sale from', 'On sale to', 'Days on sale', 'Days looked at',
      'Per week', `Over a full ${lb.label}`, 'Trend', `Forecast (next ${hz.label})`, 'Likely low', 'Likely high', `Forecast sales (${currency})`,
      'In stock', 'Coming', 'Runs out', 'Short by', 'Short by (busy case)', `Unit cost (${currency})`, `Cost to cover (${currency})`],
    ...rows.map(r => {
      const pc = prevPos.has(r.key) ? prevPos.get(r.key) - r.position : ''
      const need = cover === 'busy' ? r.needSafe : r.need
      return [
        r.position, pc, r.name, r.category, STATUS[r.status]?.label || '', r.sold, r.onSaleFrom, r.onSaleTo, r.daysOnSale, r.windowDays,
        r1(r.perWeek), r1(r.fullWindow), r.trend == null ? '' : Math.round(r.trend * 100) / 100, r1(r.forecast), r1(r.low), r1(r.high), Math.round(r.forecastRevenue),
        r.stock, r.coming, r.runsOut === 'now' ? 'Out now' : r.runsOut || 'Not soon', r.need, r.needSafe, r.costPrice, Math.round(need * r.costPrice),
      ]
    }),
  ], 'Forecast', [8, 9, 34, 16, 10, 10, 12, 12, 10, 10, 9, 12, 8, 12, 10, 10, 14, 9, 8, 12, 9, 12, 12, 14])
  add([
    ['Month', 'Learned (× a normal month)', 'Years of history', 'Your change (%)', 'Used'],
    ...MONTHS.map((m, i) => [m, Math.round(learned.index[i] * 100) / 100, learned.samples[i], adjust[i + 1] || 0, Math.round(season[i] * 100) / 100]),
    [],
    [learned.learned ? `Learned from ${learned.monthsUsed} full months of sales.` : `Not learned yet: needs 9 full months (${learned.monthsUsed} so far).`],
  ], 'Seasons', [12, 24, 16, 16, 8])
  add([
    ['Month', 'Sold', 'Forecast', 'Likely low', 'Likely high'],
    ...chart.map(c => [c.month, c.actual ?? '', c.forecast != null ? r1(c.forecast) : '', c.low != null ? r1(c.low) : '', c.high != null ? r1(c.high) : '']),
  ], 'Months', [10, 8, 10, 10, 10])
  XLSX.writeFile(wb, `bricks-and-joy-forecast-${to}.xlsx`)
}

// ── Styles ───────────────────────────────────────────────────────────────────
const MONO = `ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace`
const CSS = `
  .fc { --navy: ${NAVY}; --ink: #e8eef5; --dim: #8fa3b8; --line: #1d3349; }
  .fc-sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  .fc-alert { display: flex; align-items: center; gap: 10px; background: #fdecec; border: 1px solid #f5b5b5; color: #8e1c1c; border-radius: 10px; padding: 10px 14px; font-size: 13px; margin-bottom: 14px; }
  .fc-dim { color: var(--dim); }

  /* Pit wall */
  .fc-wall { background: radial-gradient(120% 140% at 100% 0%, #16304a 0%, ${NAVY} 55%); color: var(--ink); border-radius: 16px; padding: 18px 22px 20px; margin-bottom: 16px; border: 1px solid #1b3048; box-shadow: 0 6px 24px rgba(13,27,42,.18); position: relative; overflow: hidden; }
  .fc-wall::before { content: ''; position: absolute; left: 0; right: 0; top: 0; height: 3px; background: repeating-linear-gradient(90deg, ${ORANGE} 0 18px, #fff 18px 36px); opacity: .9; }
  .fc-wall-controls { display: flex; flex-wrap: wrap; gap: 12px 18px; align-items: flex-end; }
  .fc-ctl { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .fc-ctl-label { font-size: 10px; color: var(--dim); font-weight: 700; text-transform: uppercase; letter-spacing: .9px; }
  .fc-seg { display: inline-flex; background: rgba(255,255,255,.06); border: 1px solid var(--line); border-radius: 10px; padding: 3px; gap: 2px; }
  .fc-seg button { border: none; background: transparent; color: #b8c7d6; padding: 6px 11px; border-radius: 7px; font-size: 12.5px; font-weight: 600; font-family: inherit; cursor: pointer; white-space: nowrap; min-height: 30px; }
  .fc-seg button:hover { color: #fff; }
  .fc-seg button.on { background: ${ORANGE}; color: ${NAVY}; }
  .fc-select { border: 1px solid var(--line); background: rgba(255,255,255,.06); color: var(--ink); border-radius: 9px; padding: 7px 10px; font-size: 12.5px; font-family: inherit; min-height: 36px; outline: none; }
  .fc-select option { color: ${NAVY}; background: #fff; }
  .fc-select:focus, .fc-search:focus-within { border-color: ${ORANGE}; }
  .fc-wall-line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin-top: 14px; font-size: 12.5px; color: #c9d5e1; }
  .fc-wall-line b { color: #fff; }
  .fc-asof { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--dim); }
  .fc-live { width: 7px; height: 7px; border-radius: 50%; background: #2BD47D; box-shadow: 0 0 0 3px rgba(43,212,125,.18); }
  .fc-iconbtn { border: 1px solid var(--line); background: transparent; color: var(--dim); border-radius: 6px; padding: 3px; cursor: pointer; display: inline-flex; }
  .fc-iconbtn:hover { color: #fff; border-color: #2c4864; }

  .fc-readouts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-top: 14px; }
  .fc-readout { background: rgba(255,255,255,.04); border: 1px solid var(--line); border-radius: 12px; padding: 12px 14px; min-width: 0; }
  .fc-readout.accent { border-color: rgba(255,165,0,.55); background: rgba(255,165,0,.07); }
  .fc-readout.warn { border-color: rgba(255,107,107,.5); }
  .fc-readout-label { font-size: 10px; color: var(--dim); font-weight: 700; text-transform: uppercase; letter-spacing: .9px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .fc-mono { font-family: ${MONO}; letter-spacing: -1px; }
  .fc-readout-value { font-size: 28px; font-weight: 700; color: #fff; letter-spacing: -1px; margin-top: 6px; line-height: 1.05; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .fc-readout-unit { font-size: 12px; font-weight: 600; color: var(--dim); margin-left: 6px; letter-spacing: 0; }
  .fc-readout-sub { font-size: 12px; color: #b8c7d6; margin-top: 4px; }
  .fc-readout-delta { display: inline-flex; align-items: center; gap: 3px; font-size: 11.5px; font-weight: 700; margin-top: 5px; border-radius: 99px; padding: 2px 8px; }
  .fc-readout-delta.up { background: rgba(43,212,125,.14); color: #7ff0b4; }
  .fc-readout-delta.down { background: rgba(255,107,107,.14); color: #ffb1b1; }
  .fc-readout-delta.flat { background: rgba(255,255,255,.06); color: #b8c7d6; }

  .fc-sectors { margin-top: 14px; }
  .fc-sectors-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; margin-bottom: 7px; font-size: 12px; }
  .fc-sector-row { display: flex; gap: 4px; }
  .fc-sector { flex-basis: 0; min-width: 62px; }
  .fc-sector-bar { height: 6px; border-radius: 3px; }
  .fc-sector-name { font-size: 12px; font-weight: 700; color: #fff; margin-top: 6px; white-space: nowrap; }
  .fc-sector-val { font-family: ${MONO}; font-size: 11.5px; color: #c9d5e1; white-space: nowrap; }
  .fc-sector-tag { font-family: 'Poppins', sans-serif; font-size: 10px; text-transform: uppercase; letter-spacing: .6px; color: var(--dim); margin-left: 2px; }

  /* Cards */
  .fc-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px 14px; flex-wrap: wrap; margin-bottom: 10px; }
  .fc-h3 { font-size: 15px; font-weight: 700; color: var(--navy); margin: 0; letter-spacing: -.2px; }
  .fc-h3.dark { color: #fff; }
  .fc-h4 { font-size: 12px; font-weight: 700; color: #888; text-transform: uppercase; letter-spacing: .4px; margin: 18px 0 6px; }
  .fc-sub { font-size: 12.5px; color: #888; margin-top: 3px; max-width: 720px; }
  .fc-sub.dark { color: var(--dim); }
  .fc-legend { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 12px; color: #555; }
  .fc-legend span, .fc-tip div { display: inline-flex; align-items: center; gap: 6px; }
  i.ln { display: inline-block; width: 18px; height: 0; border-top: 2px solid ${NAVY}; }
  i.ln.dash { border-top: 2px dashed ${ORANGE}; }
  i.band { display: inline-block; width: 14px; height: 10px; border-radius: 3px; background: rgba(255,165,0,.22); }
  i.sq { display: inline-block; width: 10px; height: 10px; border-radius: 3px; }
  .fc-tip { background: #fff; border: 1px solid #eee; border-radius: 10px; padding: 9px 12px; box-shadow: 0 6px 20px rgba(0,0,0,.1); font-size: 12.5px; color: #333; display: flex; flex-direction: column; gap: 3px; }
  .fc-tip-title { font-weight: 700; color: var(--navy); margin-bottom: 2px; }
  .fc-tip-dim { color: #999; font-size: 11.5px; }
  .fc-empty { padding: 26px 0; text-align: center; color: var(--dim); font-size: 13px; }
  .fc-empty.light { color: #aaa; }
  .fc-note { display: flex; align-items: flex-start; gap: 8px; background: #F4F7FB; border: 1px solid #E3EAF3; color: #3b4a5c; border-radius: 10px; padding: 9px 12px; font-size: 12.5px; margin-top: 10px; }
  .fc-note svg { flex-shrink: 0; margin-top: 2px; }

  .fc-strip-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-top: 6px; }
  .fc-strip { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 2px; margin-top: 10px; border-radius: 10px; overflow: hidden; }
  .fc-month { padding: 9px 4px 8px; text-align: center; color: var(--navy); min-width: 0; position: relative; }
  .fc-month.now { box-shadow: inset 0 0 0 2px ${NAVY}; }
  .fc-month .m { font-size: 11.5px; font-weight: 700; display: flex; align-items: center; justify-content: center; gap: 4px; }
  .fc-month .v { font-family: ${MONO}; font-size: 13px; font-weight: 700; margin-top: 3px; font-variant-numeric: tabular-nums; }
  .fc-month .a { font-size: 10px; color: rgba(13,27,42,.55); margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .fc-month .a.yours { color: var(--navy); font-weight: 700; }
  .fc-now-dot { width: 5px; height: 5px; border-radius: 50%; background: ${NAVY}; }
  .fc-adj { display: flex; align-items: center; justify-content: center; gap: 2px; margin-top: 6px; font-size: 11px; }
  .fc-adj input { width: 100%; max-width: 54px; min-width: 0; border: 1px solid rgba(13,27,42,.25); border-radius: 6px; padding: 4px 4px; font-size: 12px; font-family: inherit; text-align: right; background: rgba(255,255,255,.85); color: var(--navy); }
  .fc-adj input:focus { outline: none; border-color: ${NAVY}; }

  /* Timing tower */
  .fc-tower { background: linear-gradient(180deg, ${NAVY} 0%, #0f2236 100%); color: var(--ink); border-radius: 16px; padding: 18px 20px 16px; border: 1px solid #1b3048; margin-bottom: 14px; box-shadow: 0 6px 24px rgba(13,27,42,.18); }
  .fc-tower-tools { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; }
  .fc-filters { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; padding-bottom: 2px; }
  .fc-filters::-webkit-scrollbar { display: none; }
  .fc-fchip { flex-shrink: 0; display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--line); background: rgba(255,255,255,.04); color: #c9d5e1; border-radius: 99px; padding: 6px 11px; font-size: 12px; font-weight: 600; font-family: inherit; cursor: pointer; }
  .fc-fchip b { font-family: ${MONO}; font-weight: 700; color: #fff; }
  .fc-fchip i { width: 7px; height: 7px; border-radius: 50%; }
  .fc-fchip.on { background: ${ORANGE}; border-color: ${ORANGE}; color: ${NAVY}; }
  .fc-fchip.on b { color: ${NAVY}; }
  .fc-fchip:disabled { opacity: .4; cursor: default; }
  .fc-tools-right { display: flex; gap: 8px; flex-wrap: wrap; }
  .fc-search { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--line); background: rgba(255,255,255,.06); border-radius: 9px; padding: 0 9px; color: var(--dim); min-height: 36px; }
  .fc-search input { border: none; background: transparent; color: var(--ink); font-size: 12.5px; font-family: inherit; outline: none; width: 150px; min-width: 0; }
  .fc-search input::placeholder { color: #6d8399; }
  .fc-search button { border: none; background: none; color: var(--dim); cursor: pointer; display: inline-flex; padding: 2px; }

  .fc-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; }
  table.fc-table { width: 100%; border-collapse: collapse; font-size: 13px; }
  .fc-table th { text-align: left; font-size: 10px; font-weight: 700; color: #7f95ab; text-transform: uppercase; letter-spacing: .7px; padding: 8px 8px; border-bottom: 1px solid #22394f; white-space: nowrap; line-height: 1.3; vertical-align: bottom; }
  .fc-table td { padding: 8px 8px; border-bottom: 1px solid #172c42; vertical-align: middle; color: var(--ink); }
  .fc-table .n { text-align: right; white-space: nowrap; font-family: ${MONO}; font-variant-numeric: tabular-nums; }
  .fc-table th.n { font-family: inherit; }
  .fc-table .b { font-weight: 700; color: #fff; }
  .fc-table tr.click { cursor: pointer; }
  .fc-table tbody tr:hover td, .fc-table tbody tr:focus td { background: rgba(255,255,255,.04); }
  .fc-table tbody tr:focus { outline: none; }
  .fc-table tbody tr:focus-visible td:first-child { box-shadow: inset 3px 0 0 ${ORANGE}; }
  .fc-table tfoot td { border-top: 1px solid #22394f; border-bottom: none; font-weight: 700; color: #fff; padding-top: 10px; }
  .fc-table .pos { width: 34px; text-align: center; padding-left: 4px; padding-right: 4px; }
  .fc-p { font-family: ${MONO}; font-size: 15px; font-weight: 700; color: #c9d5e1; }
  .fc-p.top { color: ${ORANGE}; }
  .fc-pc { display: inline-flex; align-items: center; font-size: 10px; font-weight: 700; font-family: ${MONO}; }
  .fc-pc.up { color: #7ff0b4; }
  .fc-pc.down { color: #ffb1b1; }
  .fc-toy { display: flex; align-items: center; gap: 9px; min-width: 0; }
  .fc-toy img { border-radius: 7px; object-fit: cover; background: #1a2f45; flex-shrink: 0; }
  .fc-toy-ph { width: 30px; height: 30px; border-radius: 7px; background: #1d3650; color: ${ORANGE}; font-weight: 800; display: flex; align-items: center; justify-content: center; flex-shrink: 0; font-size: 13px; }
  .fc-toy-ph.big { width: 64px; height: 64px; font-size: 24px; background: #FFF4DE; color: #c77700; border-radius: 12px; }
  .fc-toy-name { font-weight: 700; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 210px; }
  .fc-toy-sub { font-size: 11.5px; color: var(--dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 210px; margin-top: 1px; }
  .fc-toy-sm { display: none; }
  .fc-days { display: flex; align-items: center; gap: 7px; font-family: ${MONO}; font-size: 12px; white-space: nowrap; }
  .fc-days-bar { width: 40px; height: 5px; background: #1d3349; border-radius: 3px; overflow: hidden; flex-shrink: 0; }
  .fc-days-bar div { height: 100%; background: #9fb3c8; border-radius: 3px; }
  .fc-full { color: #fff; }
  .fc-trend { display: block; font-size: 10.5px; font-weight: 700; }
  .fc-trend.up { color: #7ff0b4; }
  .fc-trend.down { color: #ffb1b1; }
  .fc-pill { font-family: 'Poppins', sans-serif; display: inline-flex; align-items: center; gap: 5px; border: 1px solid; border-radius: 99px; padding: 2px 8px 2px 6px; font-size: 11px; font-weight: 700; color: var(--ink); white-space: nowrap; }
  .fc-pill i { width: 7px; height: 7px; border-radius: 50%; }
  .fc-pill.small { font-size: 10px; padding: 1px 6px 1px 5px; }
  .fc-pill.light { color: var(--navy); }
  .fc-fc { font-weight: 700; color: #fff; font-size: 14px; }
  .fc-range { font-size: 10.5px; color: var(--dim); }
  .fc-out { color: #ffb1b1; font-weight: 700; font-family: 'Poppins', sans-serif; }
  .fc-coming { font-size: 10.5px; color: #8fd3ff; }
  .fc-runs { display: inline-flex; flex-direction: column; font-size: 12.5px; white-space: nowrap; color: var(--ink); }
  .fc-runs.soon { color: #ffcf73; font-weight: 700; }
  .fc-runs.now { display: inline-block; color: #ffb1b1; font-weight: 700; }
  .fc-runs-in { font-size: 10.5px; color: var(--dim); font-weight: 400; }
  .fc-need { color: ${ORANGE}; font-size: 14px; }
  .fc-ok { color: #2BD47D; display: inline-flex; }
  .fc-more { display: block; width: 100%; margin-top: 10px; border: 1px dashed #2a4560; background: transparent; color: #b8c7d6; border-radius: 9px; padding: 9px; font-size: 12.5px; font-weight: 600; font-family: inherit; cursor: pointer; }
  .fc-more:hover { border-color: ${ORANGE}; color: #fff; }
  .fc-key { display: flex; flex-wrap: wrap; gap: 6px 16px; margin-top: 12px; padding-top: 10px; border-top: 1px solid #172c42; font-size: 11.5px; color: var(--dim); }
  .fc-key span { display: inline-flex; align-items: center; gap: 5px; }
  .fc-key b { color: #c9d5e1; }
  .fc-key i { width: 7px; height: 7px; border-radius: 50%; }

  .fc-foot { display: flex; gap: 8px; align-items: flex-start; font-size: 12px; color: #777; line-height: 1.55; padding: 4px 4px 10px; }
  .fc-foot svg { flex-shrink: 0; margin-top: 3px; color: #aaa; }
  .fc-foot b { color: #555; }

  /* Toy telemetry */
  .fc-tel-top { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin-bottom: 14px; }
  .fc-tel-top img { border-radius: 12px; object-fit: cover; background: #f6f6f6; }
  .fc-conf { display: block; font-size: 12px; color: #888; margin-top: 6px; }
  .fc-conf.low { color: #b26b00; }
  .fc-tel-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-bottom: 16px; }
  .fc-tel-stats > div { background: #f8f9fb; border: 1px solid #eef0f3; border-radius: 10px; padding: 9px 11px; min-width: 0; }
  .fc-tel-stats > div.warn { background: #FFF6E5; border-color: #FBE1AE; }
  .fc-tel-stats .l { font-size: 10.5px; color: #888; font-weight: 700; text-transform: uppercase; letter-spacing: .4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .fc-tel-stats .v { font-family: ${MONO}; font-size: 18px; font-weight: 700; color: var(--navy); margin-top: 3px; white-space: nowrap; }
  .fc-tel-stats .s { font-size: 11px; color: #888; margin-top: 1px; }
  .fc-tel-chart-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 4px; }
  .fc-working { margin: 0; padding-left: 20px; font-size: 13px; color: #444; line-height: 1.6; }
  .fc-working li { margin-bottom: 5px; }
  .fc-working b { color: var(--navy); }

  @media (max-width: 1366px) { .fc-table .hide-md { display: none; } }
  @media (max-width: 1100px) { .fc-readouts { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 1024px) {
    .fc-table .hide-tab { display: none; }
    .fc-toy-sm { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; font-size: 11px; color: var(--dim); margin-top: 3px; font-family: ${MONO}; }
  }
  @media (max-width: 900px) {
    .fc-table .hide-narrow { display: none; }
    .fc-toy img, .fc-toy .fc-toy-ph { display: none; }
    .fc-toy-name { max-width: 190px; white-space: normal; line-height: 1.25; }
  }
  @media (max-width: 640px) {
    .fc-wall { padding: 16px 14px 16px; border-radius: 14px; }
    .fc-wall-controls { display: grid; grid-template-columns: 1fr; gap: 10px; }
    .fc-seg { display: flex; } .fc-seg button { flex: 1; padding: 6px 4px; font-size: 12px; }
    .fc-select { width: 100%; }
    .fc-asof { margin-left: 0; }
    .fc-readouts { gap: 8px; }
    .fc-readout { padding: 10px 11px; }
    .fc-readout-value { font-size: 22px; }
    .fc-readout-label { white-space: normal; line-height: 1.35; }
    .fc-readout-sub { font-size: 11.5px; }
    .fc-sector { min-width: 0; }
    .fc-sector-tag { display: none; }
    .fc-strip { grid-template-columns: repeat(6, minmax(0, 1fr)); }
    .fc-tower { padding: 14px 10px 12px; border-radius: 14px; }
    .fc-tower .fc-head { padding: 0 4px; }
    .fc-tools-right { width: 100%; }
    .fc-search { flex: 1; } .fc-search input { width: 100%; }
    .fc-table .hide-sm { display: none; }
    .fc-table th, .fc-table td { padding-left: 5px; padding-right: 5px; }
    .fc-toy-name { max-width: 170px; }
    .fc-tel-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .fc-tel-stats .v { font-size: 16px; }
  }
`
