// Restock Planner — the monthly order routine, what to order, and what to promote.
//
// The routine is a list of steps on fixed days of the month (check stock on the
// 1st, settle the list on the 3rd, convert MVR to dollars on the 10th, pay and
// place the order on the 12th, …). Each step shows what it needs that day: the
// dollar step works out how many dollars to buy, the order step opens a batch
// order per supplier. The owner sets the days; ticking a step off is saved for
// everyone.
//
// What to order works out, toy by toy, how much has to be on the shelf until the
// order after this one arrives, with a buffer sized by how unevenly the toy sells
// and how important it is. Promote lists toys that have sat on the shelf for four
// months without a sale, each with what to do about it. All of the maths is in
// src/lib/restock.js; this page only lays it out.

import React, { useEffect, useMemo, useState } from 'react'
import * as XLSX from 'xlsx'
import DateField from '../components/DateField'
import {
  Download, Search, AlertTriangle, RefreshCw, Check, Settings2, ShoppingCart, DollarSign, Tag, Clock,
  Package, X, Plus, Trash2, Info, Undo2, BellOff, Truck, ChevronRight, Layers, Calculator, TrendingUp,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { PageHeader, Spinner, Modal, Button, useToast, Toasts } from '../components/UI'
import { getSettings } from '../lib/settings'
import { localToday, localDaysAgo } from '../lib/dates'
import { netOf } from '../lib/money'
import { useUsdRate, validRate } from '../lib/fx'
import { fmtDate, fmtDay, addDays, daysBetween } from '../lib/salesReport'
import { MON, monthlyHistory, learnSeason, finalSeason } from '../lib/forecast'
import {
  STEP_KINDS, DEFAULT_PLAN, cleanPlan, buildOrderList, orderTotals, promotionAlerts, overstocked, bufferWhy, reinvestPlan,
} from '../lib/restock'
import { startMarginCheck, openAnalysis } from '../lib/marginCheck'

const PLAN_KEY = 'restock_plan'
const SEASON_KEY = 'forecast_season_adjust'
const NAVY = '#0d1b2a'
const ORANGE = '#FFA500'

// Colour always comes with the word
const STATUS = {
  out: { label: 'Out of stock', color: '#C0392B', bg: '#FDECEC', hint: 'Nothing on the shelf' },
  urgent: { label: 'Order now', color: '#B45309', bg: '#FEF3E2', hint: 'Stock and what is coming will run out before a new order can arrive' },
  order: { label: 'Order', color: '#1D4ED8', bg: '#EAF1FE', hint: 'Lasts until this order arrives, but not until the next one' },
  ok: { label: 'Covered', color: '#15803D', bg: '#E8F6EE', hint: 'Stock and what is coming last until the next order arrives' },
}
const PROMO = {
  promote: { color: '#1D4ED8', bg: '#EAF1FE' },
  discount: { color: '#B45309', bg: '#FEF3E2' },
  clear: { color: '#C0392B', bg: '#FDECEC' },
  seasonal: { color: '#7C3AED', bg: '#F3ECFE' },
}
const CLASS_HINT = {
  A: 'Best seller — one of the toys that make 80% of sales',
  B: 'Middle seller — the next 15% of sales',
  C: 'Slower seller — the last 5% of sales',
}
const STEP_ICON = { check: Package, list: Layers, fx: DollarSign, order: ShoppingCart, plain: Clock, promo: Tag }
const LOOKBACK_OPTIONS = [1, 2, 3, 6, 12]

// ── Formatting ───────────────────────────────────────────────────────────────
const int = v => Math.round(Number(v) || 0).toLocaleString()
const dollars = v => {
  const n = Number(v) || 0
  return `$${n.toLocaleString(undefined, { minimumFractionDigits: n > 0 && n < 100 ? 2 : 0, maximumFractionDigits: n < 100 ? 2 : 0 })}`
}
const pace = v => { const n = Number(v) || 0; return n === 0 ? '0' : n < 10 ? n.toFixed(1) : Math.round(n).toLocaleString() }
const short = s => fmtDate(s).replace(/ \d{4}$/, '')
const monthName = ym => `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`
const ago = days => (days < 45 ? `${days} days ago` : days < 365 ? `${Math.round(days / 30.4)} months ago` : `${(days / 365).toFixed(1).replace(/\.0$/, '')} years ago`)
const go = page => window.dispatchEvent(new CustomEvent('bnj-navigate', { detail: page }))

/** Keep the last six cycles of ticks; older ones are history nobody reads. */
function pruneDone(done) {
  const keys = Object.keys(done || {}).sort().slice(-6)
  return Object.fromEntries(keys.map(k => [k, done[k]]))
}
/** What the Dashboard needs to raise the same alert without loading this page. */
function mirrorForDashboard(plan) {
  try {
    localStorage.setItem('bnj_restock_promo_days', String(plan.promoDays))
    localStorage.setItem('bnj_restock_snoozed', JSON.stringify(plan.snooze || {}))
  } catch { /* private browsing */ }
}

export default function RestockPlanner() {
  const today = useMemo(() => localToday(), [])
  const [orders, setOrders] = useState([])
  const [products, setProducts] = useState([])
  const [batches, setBatches] = useState([])
  const [suppliers, setSuppliers] = useState([])
  const [catalog, setCatalog] = useState([])
  const [adjust, setAdjust] = useState({})
  const [plan, setPlan] = useState(() => cleanPlan(DEFAULT_PLAN))
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [rate, setRate] = useUsdRate()
  const [rateDraft, setRateDraft] = useState(null)
  const [tab, setTab] = useState('order')
  const [show, setShow] = useState('need')
  const [supplierPick, setSupplierPick] = useState('')
  const [search, setSearch] = useState('')
  const [edits, setEdits] = useState({})
  const [detail, setDetail] = useState(null)
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const [showSnoozed, setShowSnoozed] = useState(false)
  const [analyses, setAnalyses] = useState([])      // Order Analysis drafts, to know which checks are started
  const [checking, setChecking] = useState(null)    // the supplier whose margin check is being made
  const toast = useToast()

  const currency = getSettings().currency || 'MVR'
  const money = n => `${currency} ${int(n)}`

  useEffect(() => { load() }, [])
  async function load() {
    setLoading(true); setLoadError('')
    const [o, p, b, s, c, pl, adj, oa] = await Promise.all([
      supabase.from('orders')
        .select('id, product_id, product_name, qty, unit_price, total_price, discount, status, order_date')
        .order('order_date'),
      supabase.from('products')
        .select('id, name, category, brand, sku, photo_url, stock_qty, cost_price, sell_price, discontinued, created_at, supplier_id')
        .order('name'),
      supabase.from('purchase_orders').select('*'),
      supabase.from('suppliers').select('id, name, currency, is_overseas'),
      supabase.from('supplier_products').select('product_id, supplier_id, supplier_name, cost_usd, moq, is_favorite'),
      supabase.from('app_settings').select('value').eq('key', PLAN_KEY).maybeSingle(),
      supabase.from('app_settings').select('value').eq('key', SEASON_KEY).maybeSingle(),
      supabase.from('order_analyses').select('id, name, status, batch_no, created_at'),
    ])
    const err = o.error || p.error
    if (err) setLoadError(err.message || 'Could not load sales and stock')
    setOrders(o.data || [])
    setProducts(p.data || [])
    setBatches(b.error ? [] : (b.data || []))
    setSuppliers(s.error ? [] : (s.data || []))
    setCatalog(c.error ? [] : (c.data || []))
    setAdjust(adj.error ? {} : (adj.data?.value || {}))
    setAnalyses(oa.error ? [] : (oa.data || []))
    const saved = cleanPlan(pl.error ? null : pl.data?.value)
    setPlan(saved)
    mirrorForDashboard(saved)
    setLoading(false)
  }

  async function persist(next, okMsg) {
    const clean = cleanPlan({ ...next, done: pruneDone(next.done) })
    const before = plan
    setPlan(clean)
    mirrorForDashboard(clean)
    const { error } = await supabase.from('app_settings').upsert({ key: PLAN_KEY, value: clean, updated_at: new Date().toISOString() })
    if (error) {
      setPlan(before); mirrorForDashboard(before)
      toast.error('Could not save: ' + (error.message || 'try again'))
      return false
    }
    if (okMsg) toast.success(okMsg)
    return true
  }

  // ── The numbers ────────────────────────────────────────────────────────────
  const season = useMemo(
    () => finalSeason(learnSeason(monthlyHistory(orders, products, today), today), adjust || {}),
    [orders, products, today, adjust]
  )
  const built = useMemo(
    () => buildOrderList({ orders, products, purchaseOrders: batches, suppliers, catalog, plan, season, today, rate }),
    [orders, products, batches, suppliers, catalog, plan, season, today, rate]
  )
  const { cycle } = built
  // The owner's own quantities laid over the suggestions
  const list = useMemo(() => built.list.map(r => {
    if (edits[r.id] == null) return r
    const qty = Math.max(0, Math.round(Number(edits[r.id]) || 0))
    return { ...r, suggested: r.qty, qty, cost: qty * r.unitCost, usd: qty * r.unitUsd, edited: true }
  }), [built.list, edits])
  const totals = useMemo(() => orderTotals(list, rate), [list, rate])
  // Lead time and supplier id per supplier, for the order buttons
  const supplierInfo = useMemo(() => {
    const m = new Map()
    list.forEach(r => { if (r.supplierKey && !m.has(r.supplierKey)) m.set(r.supplierKey, { id: r.supplierId, name: r.supplier, leadDays: r.leadDays, leadSource: r.leadSource, leadN: r.leadN }) })
    return m
  }, [list])

  const allPromos = useMemo(
    () => promotionAlerts({ orders, products, today, promoDays: plan.promoDays, fast: built.list }),
    [orders, products, today, plan.promoDays, built.list]
  )
  const isSnoozed = a => plan.snooze[a.id] && plan.snooze[a.id] >= today
  const promos = allPromos.filter(a => !isSnoozed(a))
  const snoozed = allPromos.filter(isSnoozed)
  const promoTied = promos.reduce((s, a) => s + a.tied, 0)
  const tooMuch = useMemo(() => overstocked(built.list), [built.list])

  const outCount = list.filter(r => r.status === 'out').length
  const urgentCount = list.filter(r => r.status === 'urgent').length
  const needRows = list.filter(r => r.qty > 0 || r.status === 'out' || r.status === 'urgent')

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (show === 'need' ? needRows : list).filter(r => {
      if (supplierPick && (r.supplierKey || 'none') !== supplierPick) return false
      if (q && !`${r.name} ${r.category} ${r.sku} ${r.supplier || ''}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [list, needRows, show, supplierPick, search])

  // ── Actions ────────────────────────────────────────────────────────────────
  function setQty(id, v) {
    setEdits(e => {
      const n = { ...e }
      const base = built.list.find(r => r.id === id)
      if (v === '' || v == null) n[id] = ''
      else if (base && Math.round(Number(v)) === base.qty) delete n[id]
      else n[id] = v
      return n
    })
  }
  function markDone(step, undo = false) {
    const done = { ...plan.done, [cycle.key]: { ...(plan.done[cycle.key] || {}) } }
    if (undo) delete done[cycle.key][step.id]
    else done[cycle.key][step.id] = today
    persist({ ...plan, done }, undo ? null : `“${step.title}” ticked off`)
  }
  function snooze(a, days = 30) {
    persist({ ...plan, snooze: { ...plan.snooze, [a.id]: addDays(today, days) } }, `${a.name} snoozed until ${short(addDays(today, days))}`)
  }
  function unsnooze(a) {
    const next = { ...plan.snooze }
    delete next[a.id]
    persist({ ...plan, snooze: next }, `${a.name} is back on the list`)
  }
  function createBatch(groupKey) {
    const rows = list.filter(r => r.qty > 0 && (r.supplierKey || 'none') === groupKey)
    if (!rows.length) { toast.info('Nothing to order from this supplier'); return }
    const info = supplierInfo.get(groupKey)
    const prefill = {
      supplier_id: info?.id || '',
      supplier_name: info?.id ? '' : (info?.name || ''),
      expected_date: info ? addDays(today, info.leadDays) : '',
      items: rows.map(r => ({ product_id: r.id, product_name: r.name, qty: r.qty, unit_cost: r.unitCost, current_stock: r.stock })),
    }
    try { localStorage.setItem('bnj_batch_prefill', JSON.stringify(prefill)) } catch { /* private browsing */ }
    toast.success('Opening Batch Orders to check and save…')
    setTimeout(() => go('purchase-orders'), 400)
  }
  // The margin check started for a supplier this cycle, if it is still there
  function checkOf(groupKey) {
    const id = plan.checks?.[cycle.key]?.[groupKey]
    return id ? analyses.find(a => a.id === id) || null : null
  }
  // Send one supplier's list to Order Analysis: add freight, customs and bank
  // charges there, see the profit on every toy, then make the batch order
  async function checkMargins(groupKey) {
    const started = checkOf(groupKey)
    if (started) { openAnalysis(started.id); return }
    const rows = list.filter(r => r.qty > 0 && (r.supplierKey || 'none') === groupKey)
    if (!rows.length) { toast.info('Nothing to order from this supplier'); return }
    const info = supplierInfo.get(groupKey)
    setChecking(groupKey)
    try {
      const made = await startMarginCheck({
        rows,
        supplier: { id: info?.id || null, name: info?.name || '' },
        rate, today, label: monthName(cycle.key),
        overseas: rows.some(r => r.usdSupplier),
      })
      setAnalyses(a => [...a, { id: made.id, name: made.name, status: 'draft', created_at: new Date().toISOString() }])
      const checks = { ...plan.checks, [cycle.key]: { ...(plan.checks?.[cycle.key] || {}), [groupKey]: made.id } }
      await persist({ ...plan, checks })
      toast.success(`Opening ${made.name} in Order Analysis…`)
      setTimeout(() => openAnalysis(made.id), 400)
    } catch (e) {
      toast.error('Could not start the margin check: ' + (e?.message || e))
    } finally {
      setChecking(null)
    }
  }
  const orderActions = { createBatch, checkMargins, checkOf, checking }
  function saveRate() {
    if (rateDraft == null) return
    const n = validRate(rateDraft)
    setRateDraft(null)
    if (n && n !== rate) { setRate(n); toast.success(`Dollar rate set to ${n} — saved for everyone`) }
  }
  function downloadExcel() {
    try {
      exportExcel({ list, totals, promos, tooMuch, plan, cycle, rate, currency, today, supplierInfo })
      toast.success('Excel file downloaded')
    } catch (e) {
      toast.error('Could not make the Excel file: ' + e.message)
    }
  }
  function openTab(t) {
    setTab(t)
    setTimeout(() => document.getElementById('rp-tabs')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  const subtitle = 'A routine for every month, how much of each toy to order, and which toys need a push.'
  if (loading) return <div><PageHeader title="Restock Planner" subtitle={subtitle} /><Spinner /></div>

  const next = cycle.steps.find(s => s.status !== 'done')
  const cycleName = plan.everyMonths === 1 ? monthName(cycle.key)
    : `${MON[+cycle.start.slice(5, 7) - 1]} – ${MON[+cycle.end.slice(5, 7) - 1]} ${cycle.end.slice(0, 4)}`
  const progress = cycle.steps.length ? cycle.doneCount / cycle.steps.length : 0
  const orderStep = cycle.steps.find(s => s.kind === 'order')
  const nextOrder = orderStep ? addDays(cycle.nextStart, orderStep.day - 1) : cycle.nextStart

  return (
    <div className="rp">
      <style>{CSS}</style>
      <Toasts toasts={toast.toasts} />

      <PageHeader
        title="Restock Planner"
        subtitle={subtitle}
        action={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="ghost" onClick={() => setDraft(JSON.parse(JSON.stringify(plan)))}><Settings2 size={14} /> Edit routine</Button>
            <Button variant="ghost" onClick={downloadExcel}><Download size={14} /> Excel</Button>
          </div>
        }
      />

      {loadError && (
        <div className="rp-alert" role="alert">
          <AlertTriangle size={16} />
          <div style={{ flex: 1 }}>Some sales or stock could not be loaded, so the plan may be off: {loadError}</div>
          <Button size="sm" variant="ghost" onClick={load}><RefreshCw size={13} /> Try again</Button>
        </div>
      )}

      {/* ── This cycle's routine ── */}
      <section className="rp-cycle" aria-label="This month's order routine">
        <div className="rp-cycle-head">
          <div style={{ minWidth: 0 }}>
            <div className="rp-eyebrow">Order routine · every {plan.everyMonths === 1 ? 'month' : `${plan.everyMonths} months`}</div>
            <h2 className="rp-cycle-title">{cycleName}</h2>
            <div className="rp-cycle-sub">
              {next
                ? <>Next: <b>{next.title}</b> — {fmtDay(next.date)}{next.status === 'late' ? <span className="rp-late-txt"> · {daysBetween(next.date, today)} day{daysBetween(next.date, today) === 1 ? '' : 's'} overdue</span> : next.status === 'today' ? ' · today' : ''}</>
                : <>Every step is done for this cycle. The next one starts {fmtDay(cycle.nextStart)}.</>}
            </div>
          </div>
          <div className="rp-progress" aria-label={`${cycle.doneCount} of ${cycle.steps.length} steps done`}>
            <div className="rp-progress-num"><b>{cycle.doneCount}</b> of {cycle.steps.length} done</div>
            <div className="rp-progress-bar"><span style={{ width: `${Math.round(progress * 100)}%` }} /></div>
            {cycle.lateCount > 0 && <div className="rp-progress-late"><AlertTriangle size={12} /> {cycle.lateCount} overdue</div>}
          </div>
        </div>

        <ol className="rp-steps">
          {cycle.steps.map(s => {
            const Icon = STEP_ICON[s.kind] || Clock
            return (
              <li key={s.id} className={`rp-step ${s.status}`}>
                <div className="rp-step-date" aria-hidden="true">
                  <div className="d">{+s.date.slice(8, 10)}</div>
                  <div className="m">{MON[+s.date.slice(5, 7) - 1]}</div>
                </div>
                <div className="rp-step-rail" aria-hidden="true"><span className="dot">{s.status === 'done' ? <Check size={12} /> : <Icon size={12} />}</span></div>
                <div className="rp-step-body">
                  <div className="rp-step-top">
                    <div className="rp-step-title">{s.title}</div>
                    <StepChip s={s} today={today} />
                    <div className="rp-step-act">
                      {s.status === 'done'
                        ? <button className="rp-link" onClick={() => markDone(s, true)}><Undo2 size={12} /> Undo</button>
                        : <Button size="sm" variant={s.status === 'upcoming' ? 'ghost' : 'primary'} onClick={() => markDone(s)}><Check size={13} /> Mark done</Button>}
                    </div>
                  </div>
                  {s.note && <div className="rp-step-note">{s.note}</div>}
                  <StepBody
                    s={s} totals={totals} rate={rate} money={money} rateDraft={rateDraft} setRateDraft={setRateDraft} saveRate={saveRate}
                    outCount={outCount} urgentCount={urgentCount} promos={promos} promoTied={promoTied}
                    supplierInfo={supplierInfo} actions={orderActions} openTab={openTab} today={today}
                  />
                </div>
              </li>
            )
          })}
        </ol>

        {orderStep && (
          <div className="rp-arrival">
            <Truck size={15} />
            <div>
              {orderStep.doneOn
                ? <>This cycle’s order went in on <b>{fmtDate(orderStep.doneOn)}</b>. The list below is already for the next one, on <b>{fmtDate(nextOrder)}</b>.</>
                : <>This cycle’s order goes in {cycle.orderOn === today ? <b>today</b> : <>on <b>{fmtDate(cycle.orderOn)}</b></>}; the next one about <b>{fmtDate(nextOrder)}</b>. The quantities cover the shelf until that next order arrives.</>}
              {' '}<span className="rp-dim">Each supplier’s arrival is worked out from how long its past batches took.</span>
            </div>
          </div>
        )}
      </section>

      {/* ── Headline numbers ── */}
      <section className="rp-tiles" aria-label="This order in numbers">
        <Tile label="To order" value={int(totals.items)} unit={totals.items === 1 ? 'toy' : 'toys'} sub={`${int(totals.units)} pieces`} onClick={() => { setShow('need'); openTab('order') }} />
        <Tile label="Order value" value={money(totals.mvr)} sub={`${totals.groups.length} supplier${totals.groups.length === 1 ? '' : 's'}, at cost`} />
        <Tile label="Dollars to buy" value={dollars(totals.usd)} sub={totals.usd > 0 ? `≈ ${money(Math.ceil(totals.usd) * rate)} at ${rate}` : 'No dollar suppliers on this order'} accent />
        <Tile label="Out of stock" value={int(outCount)} unit={urgentCount ? `+ ${urgentCount} running low` : ''} sub="Running low: will run out before an order can arrive" warn={outCount + urgentCount > 0} onClick={() => { setShow('need'); openTab('order') }} />
        <Tile label="Slow stock" value={int(promos.length)} unit={promos.length === 1 ? 'toy' : 'toys'} sub={`${money(promoTied)} not sold in ${Math.round(plan.promoDays / 30.4)} months`} warn={promos.length > 0} onClick={() => openTab('promote')} />
      </section>

      {/* ── Tabs ── */}
      <div className="rp-tabs" id="rp-tabs" role="tablist">
        {[
          { key: 'order', label: 'What to order', n: needRows.length },
          { key: 'promote', label: 'Promote', n: promos.length },
          { key: 'over', label: 'Too much stock', n: tooMuch.length },
          { key: 'reinvest', label: 'Reinvest profit' },
        ].map(t => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} className={tab === t.key ? 'on' : ''} onClick={() => setTab(t.key)}>
            {t.label} {t.n != null && <span className="rp-count">{t.n}</span>}
          </button>
        ))}
      </div>

      {tab === 'order' && (
        <section className="rp-card" aria-label="What to order">
          <div className="rp-toolbar">
            <div className="rp-seg" role="group" aria-label="Which toys">
              <button className={show === 'need' ? 'on' : ''} aria-pressed={show === 'need'} onClick={() => setShow('need')}>To order ({needRows.length})</button>
              <button className={show === 'all' ? 'on' : ''} aria-pressed={show === 'all'} onClick={() => setShow('all')}>Every toy that sells ({list.length})</button>
            </div>
            <select className="rp-select" value={supplierPick} onChange={e => setSupplierPick(e.target.value)} aria-label="Supplier">
              <option value="">All suppliers</option>
              {[...new Map(list.map(r => [r.supplierKey || 'none', r.supplier || 'No supplier on record'])).entries()]
                .sort((a, b) => a[1].localeCompare(b[1]))
                .map(([k, n]) => <option key={k} value={k}>{n}</option>)}
            </select>
            <label className="rp-search">
              <Search size={14} />
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search toys" aria-label="Search toys" />
              {search && <button onClick={() => setSearch('')} aria-label="Clear search"><X size={13} /></button>}
            </label>
            {Object.keys(edits).length > 0 && (
              <button className="rp-link" onClick={() => setEdits({})}><Undo2 size={12} /> Back to suggested quantities ({Object.keys(edits).length} changed)</button>
            )}
          </div>

          {totals.groups.length > 0 && (
            <SupplierOrders totals={totals} supplierInfo={supplierInfo} actions={orderActions} money={money} today={today} compact />
          )}

          {shown.length === 0 ? (
            <div className="rp-empty">
              {list.length === 0
                ? 'No sales yet to plan from. Once toys sell, each one shows here with how much to order.'
                : show === 'need' && !search && !supplierPick
                  ? 'Nothing needs ordering — stock and what is coming last until the next order arrives.'
                  : 'No toys match.'}
            </div>
          ) : (
            <div className="rp-table-wrap">
              <table className="rp-table">
                <thead>
                  <tr>
                    <th>Toy</th>
                    <th className="hide-narrow" title="A best seller, B middle, C slower">Class</th>
                    <th className="num hide-tab">Sells<br />a week</th>
                    <th className="num hide-phone">On hand<br />+ coming</th>
                    <th className="num hide-md" title="When stock and what is coming drop below this, a new order can't arrive in time">Reorder<br />at</th>
                    <th className="num hide-md" title="Extra kept for the busier weeks">Buffer</th>
                    <th className="num">Order</th>
                    <th className="num hide-narrow">Cost</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map(r => {
                    const st = STATUS[r.status]
                    return (
                      <tr key={r.id} onClick={() => setDetail(r)} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') setDetail(r) }}>
                        <td>
                          <div className="rp-toy">
                            {r.photo ? <img src={r.photo} alt="" loading="lazy" /> : <div className="rp-toy-ph"><Package size={14} /></div>}
                            <div style={{ minWidth: 0 }}>
                              <div className="rp-toy-name">{r.name}</div>
                              <div className="rp-toy-sub">{r.supplier || 'No supplier on record'}{r.category ? ` · ${r.category}` : ''}</div>
                              <div className="rp-toy-sm">Sells {pace(r.perWeek)}/wk · {int(r.stock)} on hand{r.coming ? ` + ${int(r.coming)} coming` : ''} · buffer {int(Math.ceil(r.buffer))}</div>
                            </div>
                          </div>
                        </td>
                        <td className="hide-narrow"><span className={`rp-cls ${r.cls}`} title={CLASS_HINT[r.cls]}>{r.cls}</span></td>
                        <td className="num hide-tab">
                          <div className="rp-mono">{pace(r.perWeek)}</div>
                          <div className={`rp-even ${r.evenness.replace(' ', '-')}`}>{r.evenness}</div>
                        </td>
                        <td className="num hide-phone">
                          <div className="rp-mono">{int(r.stock)}</div>
                          {r.coming > 0 && <div className="rp-tiny">+{int(r.coming)} coming</div>}
                        </td>
                        <td className="num hide-md rp-mono">{int(r.reorderPoint)}</td>
                        <td className="num hide-md rp-mono">{int(Math.ceil(r.buffer))}</td>
                        <td className="num" onClick={e => e.stopPropagation()}>
                          <input
                            className={`rp-qty${r.edited ? ' edited' : ''}`} type="number" min="0" step="1" inputMode="numeric"
                            value={edits[r.id] != null ? edits[r.id] : r.qty}
                            onChange={e => setQty(r.id, e.target.value)}
                            aria-label={`Quantity to order of ${r.name}`}
                          />
                          {r.edited ? <div className="rp-tiny">suggested {int(r.suggested)}</div>
                            : r.moqApplied ? <div className="rp-tiny">min. order {int(r.moq)}</div> : null}
                        </td>
                        <td className="num hide-narrow">
                          <div className="rp-mono">{r.qty > 0 ? int(r.cost) : '—'}</div>
                          {r.qty > 0 && r.usd > 0 && <div className="rp-tiny">{dollars(r.usd)}</div>}
                        </td>
                        <td><span className="rp-chip" style={{ color: st.color, background: st.bg }} title={st.hint}>{st.label}</span></td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={9}>
                      {shown.filter(r => r.qty > 0).length} toys · {int(shown.reduce((s, r) => s + r.qty, 0))} pieces · {money(shown.reduce((s, r) => s + r.cost, 0))}
                      {shown.some(r => r.usd > 0) ? ` · ${dollars(shown.reduce((s, r) => s + r.usd, 0))}` : ''}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          <div className="rp-note">
            <Info size={14} />
            <div>
              <b>How the quantity is worked out.</b> Each toy has to last from today until the order after this one arrives.
              The expected sales come from its pace over the last {plan.lookbackMonths} month{plan.lookbackMonths === 1 ? '' : 's'} (only the days it was in stock) with the season laid on top.
              The buffer is not a flat 20%: a toy that sells unevenly gets a bigger one, and best sellers (A) are covered {plan.service.A}% of the time, middle sellers (B) {plan.service.B}%, slower ones (C) {plan.service.C}%.
              Tap any toy for its working.
            </div>
          </div>
        </section>
      )}

      {tab === 'promote' && (
        <section className="rp-card" aria-label="Toys to promote">
          <div className="rp-head">
            <div>
              <h3 className="rp-h3">Not sold in {Math.round(plan.promoDays / 30.4)} months</h3>
              <div className="rp-sub">
                {promos.length
                  ? <>{promos.length} toy{promos.length === 1 ? '' : 's'} on the shelf with {money(promoTied)} tied up at cost. The longer a toy sits, the stronger the push: feature it at 4 months, 20% off at 6, clear it at 9 — never below cost.</>
                  : 'Every toy on the shelf has sold recently. Nothing to promote.'}
              </div>
            </div>
            {snoozed.length > 0 && (
              <button className="rp-link" onClick={() => setShowSnoozed(v => !v)}><BellOff size={12} /> {showSnoozed ? 'Hide' : 'Show'} snoozed ({snoozed.length})</button>
            )}
          </div>
          <div className="rp-promos">
            {promos.map(a => <PromoCard key={a.id} a={a} money={money} onSnooze={() => snooze(a)} />)}
          </div>
          {showSnoozed && snoozed.length > 0 && (
            <>
              <div className="rp-h4">Snoozed</div>
              <div className="rp-promos">
                {snoozed.map(a => <PromoCard key={a.id} a={a} money={money} snoozedUntil={plan.snooze[a.id]} onUnsnooze={() => unsnooze(a)} />)}
              </div>
            </>
          )}
        </section>
      )}

      {tab === 'over' && (
        <section className="rp-card" aria-label="Too much stock">
          <div className="rp-head">
            <div>
              <h3 className="rp-h3">More on the shelf than 9 months of sales</h3>
              <div className="rp-sub">These still sell, just not fast enough for what is on hand. Don’t reorder them for now; a feature or a bundle frees the money sooner.</div>
            </div>
          </div>
          {tooMuch.length === 0 ? <div className="rp-empty">No toy has more than 9 months of stock.</div> : (
            <div className="rp-table-wrap">
              <table className="rp-table">
                <thead>
                  <tr><th>Toy</th><th className="num">On hand</th><th className="num hide-phone">Sells<br />a week</th><th className="num">Lasts about</th><th className="num hide-phone">At cost</th></tr>
                </thead>
                <tbody>
                  {tooMuch.map(r => (
                    <tr key={r.id} onClick={() => setDetail(r)}>
                      <td>
                        <div className="rp-toy">
                          {r.photo ? <img src={r.photo} alt="" loading="lazy" /> : <div className="rp-toy-ph"><Package size={14} /></div>}
                          <div style={{ minWidth: 0 }}><div className="rp-toy-name">{r.name}</div><div className="rp-toy-sub">{r.category || '—'}</div></div>
                        </div>
                      </td>
                      <td className="num rp-mono">{int(r.stock)}</td>
                      <td className="num hide-phone rp-mono">{pace(r.perWeek)}</td>
                      <td className="num">{r.lastsDays > 730 ? '2+ years' : `${Math.round(r.lastsDays / 30.4)} months`}</td>
                      <td className="num hide-phone rp-mono">{int(r.stock * r.unitCost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'reinvest' && <Reinvest list={list} orders={orders} products={products} money={money} />}

      {detail && <DetailModal r={detail} plan={plan} money={money} today={today} onClose={() => setDetail(null)} />}
      {draft && (
        <RoutineModal
          draft={draft} setDraft={setDraft} saving={saving}
          onClose={() => setDraft(null)}
          onSave={async () => {
            setSaving(true)
            const ok = await persist({ ...draft, done: plan.done, snooze: plan.snooze }, 'Routine saved for everyone')
            setSaving(false)
            if (ok) setDraft(null)
          }}
        />
      )}
    </div>
  )
}

// ── Pieces ───────────────────────────────────────────────────────────────────
function Tile({ label, value, unit, sub, accent, warn, onClick }) {
  const El = onClick ? 'button' : 'div'
  return (
    <El className={`rp-tile${accent ? ' accent' : ''}${warn ? ' warn' : ''}${onClick ? ' click' : ''}`} onClick={onClick}>
      <div className="rp-tile-label">{label}</div>
      <div className="rp-tile-value">{value}{unit && <span className="rp-tile-unit">{unit}</span>}</div>
      {sub && <div className="rp-tile-sub">{sub}</div>}
    </El>
  )
}

/** How far the profit goes: the order list first, then new toys. */
function Reinvest({ list, orders, products, money }) {
  const [days, setDays] = useState(30)
  const [typed, setTyped] = useState('')

  const { profit, sold } = useMemo(() => {
    const since = localDaysAgo(days)
    const active = new Map(products.filter(p => !p.discontinued).map(p => [p.id, p]))
    const sold = {}
    let profit = 0
    orders.forEach(o => {
      const p = active.get(o.product_id)
      if (!p || o.status === 'cancelled' || !(o.order_date >= since)) return
      const qty = Number(o.qty || 0)
      sold[p.id] = (sold[p.id] || 0) + qty
      profit += netOf(o) - Number(p.cost_price || 0) * qty
    })
    return { profit, sold }
  }, [orders, products, days])
  const avgCost = useMemo(() => {
    const costs = products.filter(p => !p.discontinued && Number(p.cost_price) > 0).map(p => Number(p.cost_price))
    return costs.length ? costs.reduce((s, c) => s + c, 0) / costs.length : 0
  }, [products])

  const budget = typed === '' ? profit : Number(typed) || 0
  const r = useMemo(() => reinvestPlan(list, { budget, sold, avgCost }), [list, budget, sold, avgCost])
  const toys = n => `${int(n)} toy${n === 1 ? '' : 's'}`

  return (
    <section className="rp-card" aria-label="Reinvest profit">
      <div className="rp-head">
        <div>
          <h3 className="rp-h3">Reinvestment plan</h3>
          <div className="rp-sub">Put your profit back into stock: restock your best sellers first, then use the rest for new toys.</div>
        </div>
        <div className="rp-seg" role="group" aria-label="Profit from the last">
          {[30, 60, 90].map(d => <button key={d} className={days === d ? 'on' : ''} aria-pressed={days === d} onClick={() => setDays(d)}>{d} days</button>)}
        </div>
      </div>

      <div className="rp-budget">
        <label htmlFor="rp-budget">Budget to reinvest</label>
        <input id="rp-budget" type="number" min="0" inputMode="decimal" value={typed} onChange={e => setTyped(e.target.value)} placeholder={String(Math.round(profit))} />
        <span className="rp-dim">Left empty, it uses the profit on toys sold in the last {days} days ({money(profit)})</span>
      </div>

      <div className="rp-tiles four">
        <Tile label="To reinvest" value={money(budget)} />
        <Tile label="Restock" value={money(r.spent)} sub={`${r.funded.length} of ${toys(r.wanted)} to order`} />
        <Tile label="Left for new toys" value={money(r.forNew)} />
        <Tile label="New toys" value={`~${int(r.newToys)}`} sub={`at about ${money(avgCost)} each`} />
      </div>

      <div className="rp-note" style={{ marginTop: 0 }}>
        <TrendingUp size={14} />
        <div>
          With <b>{money(budget)}</b> you can restock <b>{toys(r.funded.length)}</b> for <b>{money(r.spent)}</b>
          {r.short > 0
            ? <>. That pays for part of the order list: <b>{money(r.short)}</b> more would cover all of it.</>
            : r.forNew > 0
              ? <>, leaving <b>{money(r.forNew)}</b> for about <b>{int(r.newToys)}</b> new toy{r.newToys === 1 ? '' : 's'}.</>
              : <>.</>}
          {' '}The quantities are the ones under What to order.
        </div>
      </div>
    </section>
  )
}

function StepChip({ s, today }) {
  if (s.status === 'done') return <span className="rp-chip" style={{ color: '#15803D', background: '#E8F6EE' }}><Check size={11} /> Done {short(s.doneOn)}</span>
  if (s.status === 'today') return <span className="rp-chip" style={{ color: '#8a4b00', background: '#FFE8BF' }}>Today</span>
  if (s.status === 'late') {
    const d = daysBetween(s.date, today)
    return <span className="rp-chip" style={{ color: '#C0392B', background: '#FDECEC' }}><AlertTriangle size={11} /> {d} day{d === 1 ? '' : 's'} overdue</span>
  }
  const d = daysBetween(today, s.date)
  return <span className="rp-chip" style={{ color: '#5b6b7c', background: '#F1F4F7' }}>In {d} day{d === 1 ? '' : 's'}</span>
}

function StepBody({ s, totals, rate, money, rateDraft, setRateDraft, saveRate, outCount, urgentCount, promos, promoTied, supplierInfo, actions, openTab, today }) {
  if (s.status === 'done' && s.kind !== 'fx') return null
  if (s.kind === 'check') {
    return (
      <div className="rp-step-box">
        <span><b>{outCount}</b> out of stock · <b>{urgentCount}</b> running low</span>
        <button className="rp-link" onClick={() => openTab('order')}>See them <ChevronRight size={12} /></button>
      </div>
    )
  }
  if (s.kind === 'list') {
    return (
      <div className="rp-step-box">
        <span><b>{totals.items}</b> toys · <b>{int(totals.units)}</b> pieces · <b>{money(totals.mvr)}</b> at cost</span>
        <button className="rp-link" onClick={() => openTab('order')}>Open the list <ChevronRight size={12} /></button>
      </div>
    )
  }
  if (s.kind === 'fx') {
    return (
      <div className="rp-fx">
        {totals.usdGroups.length === 0 ? (
          <div className="rp-dim">No supplier on this order charges in dollars, so there is nothing to convert.</div>
        ) : (
          <>
            <div className="rp-fx-big">
              <div>
                <div className="rp-fx-label">Buy</div>
                <div className="rp-fx-usd">{dollars(Math.ceil(totals.usd))}</div>
              </div>
              <div className="rp-fx-eq">≈</div>
              <div>
                <div className="rp-fx-label">Costs about</div>
                <div className="rp-fx-mvr">{money(Math.ceil(totals.usd) * rate)}</div>
              </div>
            </div>
            <div className="rp-fx-rows">
              {totals.usdGroups.map(g => (
                <div key={g.key} className="rp-fx-row"><span>{g.name}</span><span className="rp-mono">{dollars(g.usd)}</span></div>
              ))}
            </div>
          </>
        )}
        <label className="rp-rate">
          At <input
            type="number" step="0.01" min="0" inputMode="decimal"
            value={rateDraft ?? rate}
            onChange={e => setRateDraft(e.target.value)}
            onBlur={saveRate} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
            aria-label="MVR per US dollar"
          /> MVR per $1 <span className="rp-dim">— type today’s rate; it is shared with the reports</span>
        </label>
      </div>
    )
  }
  if (s.kind === 'order') {
    return totals.groups.length
      ? (
        <>
          <SupplierOrders totals={totals} supplierInfo={supplierInfo} actions={actions} money={money} today={today} />
          <div className="rp-how">
            <Info size={12} /> <span><b>Check margins</b> sends the supplier’s list to Order Analysis. Fill in freight, customs and bank charges there, look at the profit on each toy, then press <b>Create batch order</b>.</span>
          </div>
        </>
      )
      : <div className="rp-step-box"><span>Nothing needs ordering this cycle.</span></div>
  }
  if (s.kind === 'promo') {
    return (
      <div className="rp-step-box">
        <span><b>{promos.length}</b> toy{promos.length === 1 ? '' : 's'} not sold in 4+ months · <b>{money(promoTied)}</b> at cost</span>
        <button className="rp-link" onClick={() => openTab('promote')}>See what to do <ChevronRight size={12} /></button>
      </div>
    )
  }
  return null
}

function SupplierOrders({ totals, supplierInfo, actions, money, today, compact }) {
  const { createBatch, checkMargins, checkOf, checking } = actions
  return (
    <div className={`rp-sups${compact ? ' compact' : ''}`}>
      {totals.groups.map(g => {
        const info = supplierInfo.get(g.key)
        const check = checkOf(g.key)
        const busy = checking === g.key
        return (
          <div key={g.key} className="rp-sup">
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="rp-sup-name">{g.name}</div>
              <div className="rp-sup-sub">
                {g.items} toy{g.items === 1 ? '' : 's'} · {int(g.units)} pcs · {money(g.mvr)}{g.usd > 0 ? ` · ${dollars(g.usd)}` : ''}
              </div>
              {info && (
                <div className="rp-sup-sub">
                  Arrives about {short(addDays(today, info.leadDays))}
                  <span className="rp-dim"> · {info.leadDays} days{info.leadSource === 'received' ? `, learned from ${info.leadN} batch${info.leadN === 1 ? '' : 'es'}` : info.leadSource === 'expected' ? ', from expected dates' : ', your default'}</span>
                </div>
              )}
              {check && (
                <div className="rp-sup-check">
                  {check.status === 'converted'
                    ? <><Check size={11} /> Batch order {check.batch_no || 'made'} from the margin check</>
                    : <><Calculator size={11} /> Margin check started {short(String(check.created_at || today).slice(0, 10))} — change quantities there now</>}
                </div>
              )}
            </div>
            <div className="rp-sup-acts">
              <Button size="sm" onClick={() => checkMargins(g.key)} disabled={busy}
                title={check ? 'Open it in Order Analysis' : 'Send this list to Order Analysis to add freight and customs and check the profit'}>
                <Calculator size={13} /> {busy ? 'Starting…' : check ? 'Open margin check' : 'Check margins'}
              </Button>
              {!check && (
                <Button size="sm" variant="ghost" onClick={() => createBatch(g.key)}
                  title="Skip the margin check and open a batch order straight away">
                  <ShoppingCart size={13} /> Order directly
                </Button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function PromoCard({ a, money, onSnooze, snoozedUntil, onUnsnooze }) {
  const tone = PROMO[a.action] || PROMO.promote
  return (
    <div className="rp-promo">
      <div className="rp-promo-top">
        {a.photo ? <img src={a.photo} alt="" loading="lazy" /> : <div className="rp-toy-ph big"><Package size={18} /></div>}
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="rp-toy-name">{a.name}</div>
          <div className="rp-toy-sub">{a.category || '—'}{a.sku ? ` · ${a.sku}` : ''}</div>
          <div className="rp-promo-when">
            {a.neverSold ? <>Never sold · added {fmtDate(a.since)}</> : <>Last sold {fmtDate(a.lastSold)} · {ago(a.days)}</>}
          </div>
        </div>
        <span className="rp-chip" style={{ color: tone.color, background: tone.bg }}>{a.label}</span>
      </div>
      <div className="rp-promo-nums">
        <div><span className="rp-dim">On hand</span><b className="rp-mono">{int(a.stock)}</b></div>
        <div><span className="rp-dim">At cost</span><b className="rp-mono">{int(a.tied)}</b></div>
        <div><span className="rp-dim">At price</span><b className="rp-mono">{int(a.atPrice)}</b></div>
      </div>
      <div className="rp-promo-do">{a.hint}</div>
      {a.promoPrice != null && a.pct > 0 && (
        <div className="rp-promo-price">
          Try <b>{money(a.promoPrice)}</b> <s>{money(a.price)}</s> <span className="rp-chip" style={{ color: tone.color, background: tone.bg }}>−{a.pct}%</span>
          <span className="rp-dim"> · cost {money(a.cost)}</span>
        </div>
      )}
      {a.belowCost && <div className="rp-promo-price">The price is at or near cost ({money(a.cost)}), so there is no room to discount — bundle or feature it instead.</div>}
      {a.partner && <div className="rp-promo-bundle"><Tag size={12} /><span>Bundle it with <b>{a.partner.name}</b>, the best seller in {a.category || 'its category'}.</span></div>}
      {a.seasonal && <div className="rp-promo-bundle"><Clock size={12} /><span>Sold {a.seasonal.units} from {short(a.seasonal.from)} last year — feature it again from about {fmtDate(a.seasonal.backOn)}.</span></div>}
      <div className="rp-promo-foot">
        {snoozedUntil
          ? <><span className="rp-dim">Snoozed until {fmtDate(snoozedUntil)}</span><button className="rp-link" onClick={onUnsnooze}><Undo2 size={12} /> Bring back</button></>
          : <button className="rp-link" onClick={onSnooze}><BellOff size={12} /> Snooze 30 days</button>}
      </div>
    </div>
  )
}

function DetailModal({ r, plan, money, today, onClose }) {
  const st = STATUS[r.status]
  const weeks = (r.weeks || []).slice(-8)
  const top = Math.max(1, ...weeks)
  const span = r.longer ? 'the last year (it sold out before the last few months)' : `the last ${plan.lookbackMonths} month${plan.lookbackMonths === 1 ? '' : 's'}`
  return (
    <Modal title={r.name} subtitle={`${r.supplier || 'No supplier on record'}${r.category ? ` · ${r.category}` : ''}`} onClose={onClose} width={620}>
      <div className="rp-detail">
        <div className="rp-detail-chips">
          <span className="rp-chip" style={{ color: st.color, background: st.bg }}>{st.label}</span>
          <span className={`rp-cls ${r.cls}`}>{r.cls}</span><span className="rp-dim">{CLASS_HINT[r.cls]}</span>
        </div>

        <div className="rp-detail-grid">
          <div><span>Sells</span><b>{pace(r.perWeek)} a week</b></div>
          <div><span>On hand + coming</span><b>{int(r.stock)}{r.coming ? ` + ${int(r.coming)}` : ''}</b></div>
          <div><span>Reorder at</span><b>{int(r.reorderPoint)}</b></div>
          <div><span>Order</span><b>{int(r.qty)}{r.edited ? ` (suggested ${int(r.suggested)})` : ''}</b></div>
        </div>

        {weeks.length > 0 && (
          <div className="rp-weeks" aria-label={`Last ${weeks.length} weeks: ${weeks.join(', ')}`}>
            <div className="rp-h4" style={{ marginTop: 0 }}>Last {weeks.length} weeks</div>
            <div className="rp-weeks-row">
              {weeks.map((w, i) => (
                <div key={i} className="rp-week" title={`${w} sold`}>
                  <div className="rp-week-bar"><span style={{ height: `${Math.max(w > 0 ? 6 : 0, (w / top) * 100)}%` }} /></div>
                  <div className="rp-week-n">{w}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        <ol className="rp-working">
          <li>It sold <b>{int(r.sold)}</b> in the <b>{r.daysOnSale}</b> days it was in stock over {span} — about <b>{pace(r.perWeek)} a week</b>.</li>
          <li>{bufferWhy(r)}.</li>
          <li>
            Delivery from {r.supplier || 'the supplier'} takes about <b>{r.leadDays} days</b>
            {r.leadSource === 'received' ? ` (learned from ${r.leadN} received batch${r.leadN === 1 ? '' : 'es'})` : r.leadSource === 'expected' ? ' (from the expected dates on its batch orders)' : ' (your default — it is learned once a batch from this supplier is received)'}.
          </li>
          <li>
            The order going in on <b>{fmtDate(r.orderOn)}</b> has to last until the next one arrives, about <b>{fmtDate(r.coverTo)}</b> — {r.coverDays} days from today.
            Over those days it should sell about <b>{int(Math.ceil(r.demand))}</b>, plus a buffer of <b>{int(Math.ceil(r.buffer))}</b>.
          </li>
          <li>
            There are <b>{int(r.stock)}</b> on the shelf{r.coming ? <> and <b>{int(r.coming)}</b> on the way</> : ''}, so order{' '}
            <b>{int(r.edited ? r.suggested : r.qty)}</b>{r.moqApplied ? <> — rounded up to the supplier’s minimum of {int(r.moq)}</> : ''}.
          </li>
          <li>
            Reorder at <b>{int(r.reorderPoint)}</b>: that is what it sells in {r.leadDays} days plus a buffer. Below it, a new order can’t arrive before the shelf is empty.
          </li>
          {r.qty > 0 && <li>This order costs <b>{money(r.cost)}</b>{r.usd > 0 ? <> — <b>{dollars(r.usd)}</b> at {dollars(r.unitUsd)} each</> : ''}.</li>}
          {r.lastsDays !== Infinity && <li>At this pace, what is on hand and coming lasts about <b>{Math.round(r.lastsDays)} days</b>{r.lastsDays < 365 ? ` (to ${fmtDate(addDays(today, Math.round(r.lastsDays)))})` : ''}.</li>}
        </ol>
      </div>
    </Modal>
  )
}

function RoutineModal({ draft, setDraft, saving, onClose, onSave }) {
  const set = patch => setDraft(d => ({ ...d, ...patch }))
  const setStep = (i, patch) => setDraft(d => ({ ...d, steps: d.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) }))
  const removeStep = i => setDraft(d => ({ ...d, steps: d.steps.filter((_, j) => j !== i) }))
  const addStep = () => setDraft(d => ({ ...d, steps: [...d.steps, { id: `s${Date.now().toString(36)}`, day: 25, kind: 'plain', title: 'New step', note: '' }] }))
  const sorted = draft.steps.map((s, i) => ({ s, i })).sort((a, b) => Number(a.s.day) - Number(b.s.day))
  return (
    <Modal title="Edit the order routine" subtitle="Saved for everyone. Steps fall on the same days every cycle." onClose={onClose} width={760} noBackdropClose>
      <div className="rp-form">
        <div className="rp-form-row">
          <div className="rp-field">
            <span>Order every</span>
            <div className="rp-seg light" role="group" aria-label="Order every">
              {[1, 2, 3].map(n => (
                <button key={n} className={draft.everyMonths === n ? 'on' : ''} aria-pressed={draft.everyMonths === n} onClick={() => set({ everyMonths: n })}>
                  {n === 1 ? 'Month' : `${n} months`}
                </button>
              ))}
            </div>
          </div>
          {draft.everyMonths > 1 && (
            <label className="rp-field">
              <span>Starting with</span>
              <DateField type="month" value={draft.anchor} onChange={e => set({ anchor: e.target.value })} />
            </label>
          )}
        </div>

        <div className="rp-h4">Steps</div>
        <div className="rp-steps-edit">
          {sorted.map(({ s, i }) => (
            <div key={s.id} className="rp-step-edit">
              <label className="rp-field day">
                <span>Day</span>
                <input type="number" min="1" max="28" value={s.day} onChange={e => setStep(i, { day: e.target.value })} />
              </label>
              <label className="rp-field grow">
                <span>What</span>
                <input value={s.title} maxLength={80} onChange={e => setStep(i, { title: e.target.value })} />
              </label>
              <label className="rp-field kind">
                <span>Shows</span>
                <select value={s.kind} onChange={e => setStep(i, { kind: e.target.value })}>
                  {Object.entries(STEP_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <button className="rp-icon" onClick={() => removeStep(i)} aria-label={`Remove ${s.title}`} title="Remove"><Trash2 size={14} /></button>
              <label className="rp-field full">
                <span>Note</span>
                <input value={s.note} maxLength={300} onChange={e => setStep(i, { note: e.target.value })} placeholder="What to do, in a line" />
              </label>
            </div>
          ))}
          {draft.steps.length < 12 && <button className="rp-link" onClick={addStep}><Plus size={13} /> Add a step</button>}
        </div>

        <div className="rp-h4">Numbers</div>
        <div className="rp-form-grid">
          <label className="rp-field">
            <span>Delivery time, in days</span>
            <input type="number" min="1" max="365" value={draft.leadDays} onChange={e => set({ leadDays: e.target.value })} />
            <em>Used until a supplier’s batches show their real time</em>
          </label>
          <label className="rp-field">
            <span>Promotion alert after, in days</span>
            <input type="number" min="30" max="730" value={draft.promoDays} onChange={e => set({ promoDays: e.target.value })} />
            <em>120 days is about 4 months without a sale</em>
          </label>
          <label className="rp-field">
            <span>Measure pace over</span>
            <select value={draft.lookbackMonths} onChange={e => set({ lookbackMonths: Number(e.target.value) })}>
              {LOOKBACK_OPTIONS.map(n => <option key={n} value={n}>{n} month{n === 1 ? '' : 's'}</option>)}
            </select>
            <em>Only days a toy was in stock count</em>
          </label>
        </div>
        <div className="rp-form-grid">
          {['A', 'B', 'C'].map(c => (
            <label key={c} className="rp-field">
              <span>Cover {c} sellers, %</span>
              <input type="number" min="50" max="99" value={draft.service[c]} onChange={e => set({ service: { ...draft.service, [c]: e.target.value } })} />
              <em>{c === 'A' ? 'Best sellers: run out less often' : c === 'B' ? 'Middle sellers' : 'Slower sellers: less money tied up'}</em>
            </label>
          ))}
        </div>

        <div className="rp-form-foot">
          <button className="rp-link" onClick={() => setDraft(d => ({ ...JSON.parse(JSON.stringify(DEFAULT_PLAN)), done: d.done, snooze: d.snooze }))}>
            <Undo2 size={12} /> Back to the standard routine
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button onClick={onSave} disabled={saving}>{saving ? 'Saving…' : 'Save routine'}</Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}

// ── Excel ────────────────────────────────────────────────────────────────────
function exportExcel({ list, totals, promos, tooMuch, plan, cycle, rate, currency, today, supplierInfo }) {
  const wb = XLSX.utils.book_new()
  const r1 = n => Math.round((Number(n) || 0) * 10) / 10
  const r2 = n => Math.round((Number(n) || 0) * 100) / 100

  const orderRows = list.map(r => ({
    Toy: r.name, SKU: r.sku, Category: r.category, Supplier: r.supplier || '',
    Class: r.cls, 'Sells a week': r1(r.perWeek), 'How it sells': r.evenness,
    'On hand': r.stock, Coming: r.coming, 'Reorder at': r.reorderPoint, Buffer: Math.ceil(r.buffer),
    'Expected sales to cover': Math.ceil(r.demand), 'Cover until': r.coverTo,
    'Delivery days': r.leadDays, 'Delivery days from': r.leadSource,
    Order: r.qty, 'Suggested': r.edited ? r.suggested : r.qty, 'Min. order': r.moq || '',
    [`Unit cost (${currency})`]: r2(r.unitCost), [`Cost (${currency})`]: r2(r.cost),
    'Unit (USD)': r2(r.unitUsd), 'Cost (USD)': r2(r.usd), Status: STATUS[r.status].label,
  }))
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(orderRows.length ? orderRows : [{ Toy: 'No sales to plan from yet' }]), 'Order list')

  const supRows = totals.groups.map(g => {
    const info = supplierInfo.get(g.key)
    return {
      Supplier: g.name, Toys: g.items, Pieces: g.units, [`Cost (${currency})`]: r2(g.mvr), 'Cost (USD)': r2(g.usd),
      'Pays in dollars': g.usdSupplier ? 'Yes' : 'No',
      'Delivery days': info?.leadDays || '', 'Arrives about': info ? addDays(today, info.leadDays) : '',
    }
  })
  supRows.push({ Supplier: 'Total', Toys: totals.items, Pieces: totals.units, [`Cost (${currency})`]: r2(totals.mvr), 'Cost (USD)': r2(totals.usd) })
  supRows.push({ Supplier: `Dollars to buy at ${rate}`, 'Cost (USD)': r2(totals.usd), [`Cost (${currency})`]: r2(totals.usdInMvr) })
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(supRows), 'By supplier')

  const promoRows = promos.map(a => ({
    Toy: a.name, SKU: a.sku, Category: a.category, 'Last sold': a.lastSold || 'Never', 'Days without a sale': a.days,
    'On hand': a.stock, [`At cost (${currency})`]: r2(a.tied), [`Price (${currency})`]: r2(a.price),
    'Do this': a.label, Why: a.hint, [`Try price (${currency})`]: a.promoPrice ?? '', 'Off %': a.pct || '',
    'Bundle with': a.partner?.name || '', 'Season back on': a.seasonal?.backOn || '',
  }))
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(promoRows.length ? promoRows : [{ Toy: 'Nothing to promote' }]), 'Promote')

  const overRows = tooMuch.map(r => ({
    Toy: r.name, Category: r.category, 'On hand': r.stock, 'Sells a week': r1(r.perWeek),
    'Lasts (days)': Math.round(r.lastsDays), [`At cost (${currency})`]: r2(r.stock * r.unitCost),
  }))
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(overRows.length ? overRows : [{ Toy: 'No toy has more than 9 months of stock' }]), 'Too much stock')

  const routine = cycle.steps.map(s => ({ Date: s.date, Day: s.day, Step: s.title, Shows: STEP_KINDS[s.kind], Note: s.note, Status: s.status, 'Done on': s.doneOn || '' }))
  routine.push({}, { Step: `Order every ${plan.everyMonths} month(s)` }, { Step: `Default delivery time: ${plan.leadDays} days` },
    { Step: `Promotion alert after ${plan.promoDays} days` }, { Step: `Pace measured over ${plan.lookbackMonths} month(s)` },
    { Step: `Cover A ${plan.service.A}% · B ${plan.service.B}% · C ${plan.service.C}%` })
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(routine), 'Routine')

  XLSX.writeFile(wb, `restock-plan-${today}.xlsx`)
}

const MONO = `ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace`
const CSS = `
  .rp { --navy: ${NAVY}; }
  .rp-alert { display: flex; align-items: center; gap: 10px; background: #fdecec; border: 1px solid #f5b5b5; color: #8e1c1c; border-radius: 10px; padding: 10px 14px; font-size: 13px; margin-bottom: 14px; }
  .rp-dim { color: #8a96a3; }
  .rp-mono { font-family: ${MONO}; font-variant-numeric: tabular-nums; }
  .rp-link { border: none; background: none; color: #1D4ED8; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; padding: 4px 2px; white-space: nowrap; }
  .rp-link:hover { text-decoration: underline; }
  .rp-chip { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; font-weight: 700; border-radius: 99px; padding: 3px 9px; white-space: nowrap; font-family: 'Poppins', sans-serif; }

  /* The routine */
  .rp-cycle { background: #fff; border: 1px solid #eceff3; border-radius: 16px; overflow: hidden; margin-bottom: 16px; box-shadow: 0 1px 3px rgba(13,27,42,.04); }
  .rp-cycle-head { background: radial-gradient(120% 140% at 100% 0%, #16304a 0%, ${NAVY} 55%); color: #e8eef5; padding: 18px 22px; display: flex; gap: 16px; align-items: flex-end; justify-content: space-between; flex-wrap: wrap; position: relative; }
  .rp-cycle-head::before { content: ''; position: absolute; left: 0; right: 0; top: 0; height: 3px; background: repeating-linear-gradient(90deg, ${ORANGE} 0 18px, #fff 18px 36px); opacity: .9; }
  .rp-eyebrow { font-size: 10.5px; color: #8fa3b8; font-weight: 700; text-transform: uppercase; letter-spacing: .9px; }
  .rp-cycle-title { margin: 4px 0 0; font-size: 24px; font-weight: 700; color: #fff; letter-spacing: -.5px; }
  .rp-cycle-sub { font-size: 13px; color: #c9d5e1; margin-top: 4px; }
  .rp-cycle-sub b { color: #fff; }
  .rp-late-txt { color: #ffb1b1; font-weight: 600; }
  .rp-progress { min-width: 200px; }
  .rp-progress-num { font-size: 12.5px; color: #c9d5e1; text-align: right; }
  .rp-progress-num b { color: #fff; font-size: 15px; }
  .rp-progress-bar { height: 6px; background: rgba(255,255,255,.12); border-radius: 3px; margin-top: 6px; overflow: hidden; }
  .rp-progress-bar span { display: block; height: 100%; background: ${ORANGE}; border-radius: 3px; transition: width .3s; }
  .rp-progress-late { display: flex; align-items: center; justify-content: flex-end; gap: 4px; font-size: 11.5px; color: #ffb1b1; margin-top: 5px; font-weight: 600; }

  .rp-steps { list-style: none; margin: 0; padding: 8px 22px 6px; }
  .rp-step { display: grid; grid-template-columns: 44px 22px minmax(0, 1fr); gap: 0 12px; padding: 10px 0; border-bottom: 1px solid #f2f4f7; }
  .rp-step:last-child { border-bottom: none; }
  .rp-step-date { text-align: center; padding-top: 1px; }
  .rp-step-date .d { font-size: 20px; font-weight: 700; color: var(--navy); line-height: 1; }
  .rp-step-date .m { font-size: 10.5px; font-weight: 700; color: #8a96a3; text-transform: uppercase; letter-spacing: .6px; margin-top: 2px; }
  .rp-step-rail { display: flex; justify-content: center; padding-top: 2px; }
  .rp-step-rail .dot { width: 22px; height: 22px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: #F1F4F7; color: #5b6b7c; }
  .rp-step.done .dot { background: #E8F6EE; color: #15803D; }
  .rp-step.today .dot { background: ${ORANGE}; color: #fff; }
  .rp-step.late .dot { background: #FDECEC; color: #C0392B; }
  .rp-step.done .rp-step-title { color: #8a96a3; }
  .rp-step.done .rp-step-date .d { color: #a9b3bd; }
  .rp-step-top { display: flex; align-items: center; gap: 8px 10px; flex-wrap: wrap; }
  .rp-step-title { font-size: 14px; font-weight: 700; color: var(--navy); }
  .rp-step-act { margin-left: auto; }
  .rp-step-note { font-size: 12.5px; color: #6b7785; margin-top: 3px; max-width: 760px; }
  .rp-step-box { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; background: #F7F9FB; border: 1px solid #EDF1F5; border-radius: 10px; padding: 8px 12px; margin-top: 8px; font-size: 13px; color: #3b4a5c; }
  .rp-step-box b { color: var(--navy); }

  .rp-fx { background: #FFF8EB; border: 1px solid #FBE3B5; border-radius: 12px; padding: 12px 14px; margin-top: 8px; }
  .rp-fx-big { display: flex; align-items: flex-end; gap: 14px; flex-wrap: wrap; }
  .rp-fx-label { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .8px; color: #9a6a12; }
  .rp-fx-usd { font-size: 28px; font-weight: 700; color: var(--navy); letter-spacing: -1px; font-family: ${MONO}; line-height: 1.1; }
  .rp-fx-mvr { font-size: 18px; font-weight: 700; color: #3b4a5c; font-family: ${MONO}; line-height: 1.3; }
  .rp-fx-eq { font-size: 20px; color: #c29a4a; padding-bottom: 2px; }
  .rp-fx-rows { margin-top: 8px; display: flex; flex-direction: column; gap: 2px; max-width: 420px; }
  .rp-fx-row { display: flex; justify-content: space-between; gap: 10px; font-size: 12.5px; color: #3b4a5c; }
  .rp-rate { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; font-size: 12.5px; color: #3b4a5c; margin-top: 10px; }
  .rp-rate input { width: 80px; border: 1px solid #e3c98f; border-radius: 7px; padding: 5px 7px; font: inherit; font-family: ${MONO}; background: #fff; }
  .rp-rate input:focus { outline: 2px solid ${ORANGE}; outline-offset: 0; }

  .rp-sups { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
  .rp-sups.compact { margin: 0 0 12px; display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); }
  .rp-sup { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; background: #F7F9FB; border: 1px solid #EDF1F5; border-radius: 10px; padding: 9px 12px; }
  .rp-sup-name { font-size: 13.5px; font-weight: 700; color: var(--navy); }
  .rp-sup-sub { font-size: 12px; color: #5b6b7c; margin-top: 1px; }
  .rp-sup-check { display: inline-flex; align-items: center; gap: 5px; margin-top: 4px; font-size: 11.5px; font-weight: 600; color: #1D4ED8; background: #EAF1FE; border-radius: 99px; padding: 2px 9px; }
  .rp-sup-acts { display: flex; gap: 6px; flex-wrap: wrap; }
  .rp-how { display: flex; align-items: flex-start; gap: 6px; margin-top: 8px; font-size: 12px; color: #5b6b7c; line-height: 1.5; }
  .rp-how svg { flex-shrink: 0; margin-top: 3px; }

  .rp-arrival { display: flex; gap: 10px; align-items: flex-start; border-top: 1px solid #f2f4f7; padding: 12px 22px 14px; font-size: 12.5px; color: #3b4a5c; background: #FBFCFD; }
  .rp-arrival svg { flex-shrink: 0; margin-top: 2px; color: #5b6b7c; }
  .rp-arrival b { color: var(--navy); }

  /* Tiles */
  .rp-tiles { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 10px; margin-bottom: 16px; }
  .rp-tiles.four { grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); margin-bottom: 12px; }
  .rp-budget { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; font-size: 13px; margin-bottom: 14px; }
  .rp-budget label { font-weight: 600; color: var(--navy); }
  .rp-budget input { width: 150px; border: 1px solid #e0e5eb; border-radius: 9px; padding: 7px 10px; min-height: 36px; font: inherit; color: var(--navy); }
  .rp-budget input:focus { border-color: ${ORANGE}; outline: none; }
  .rp-tile { background: #fff; border: 1px solid #eceff3; border-radius: 14px; padding: 13px 15px; min-width: 0; text-align: left; font: inherit; color: inherit; }
  .rp-tile.click { cursor: pointer; transition: border-color .15s, transform .15s; }
  .rp-tile.click:hover { border-color: #cfd8e2; transform: translateY(-1px); }
  .rp-tile.accent { border-color: #FBD38D; background: #FFFAF0; }
  .rp-tile.warn { border-color: #F5C2C2; }
  .rp-tile-label { font-size: 10.5px; color: #8a96a3; font-weight: 700; text-transform: uppercase; letter-spacing: .8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .rp-tile-value { font-size: 22px; font-weight: 700; color: var(--navy); letter-spacing: -.6px; margin-top: 5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
  .rp-tile-unit { font-size: 12px; font-weight: 600; color: #8a96a3; margin-left: 6px; letter-spacing: 0; }
  .rp-tile-sub { font-size: 12px; color: #6b7785; margin-top: 3px; }

  /* Tabs and cards */
  .rp-tabs { display: flex; gap: 4px; box-shadow: inset 0 -1px 0 #e6eaef; margin-bottom: 12px; overflow-x: auto; overflow-y: hidden; scroll-margin-top: 80px; }
  .rp-tabs button { border: none; background: none; font: inherit; font-size: 13.5px; font-weight: 600; color: #6b7785; padding: 10px 14px; cursor: pointer; border-bottom: 2px solid transparent; white-space: nowrap; display: inline-flex; align-items: center; gap: 6px; }
  .rp-tabs button.on { color: var(--navy); border-bottom-color: ${ORANGE}; }
  .rp-count { font-size: 11px; font-weight: 700; background: #F1F4F7; color: #5b6b7c; border-radius: 99px; padding: 1px 7px; }
  .rp-tabs button.on .rp-count { background: #FFE8BF; color: #8a4b00; }
  .rp-card { background: #fff; border: 1px solid #eceff3; border-radius: 16px; padding: 16px 18px; margin-bottom: 16px; }
  .rp-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px 14px; flex-wrap: wrap; margin-bottom: 12px; }
  .rp-h3 { font-size: 15px; font-weight: 700; color: var(--navy); margin: 0; }
  .rp-h4 { font-size: 11.5px; font-weight: 700; color: #8a96a3; text-transform: uppercase; letter-spacing: .5px; margin: 18px 0 8px; }
  .rp-sub { font-size: 12.5px; color: #6b7785; margin-top: 3px; max-width: 760px; }
  .rp-empty { padding: 28px 0; text-align: center; color: #8a96a3; font-size: 13px; }
  .rp-note { display: flex; align-items: flex-start; gap: 8px; background: #F4F7FB; border: 1px solid #E3EAF3; color: #3b4a5c; border-radius: 10px; padding: 10px 12px; font-size: 12.5px; margin-top: 12px; }
  .rp-note svg { flex-shrink: 0; margin-top: 2px; }

  .rp-toolbar { display: flex; flex-wrap: wrap; gap: 8px 10px; align-items: center; margin-bottom: 12px; }
  .rp-seg { display: inline-flex; background: #F1F4F7; border-radius: 10px; padding: 3px; gap: 2px; }
  .rp-seg button { border: none; background: transparent; color: #5b6b7c; padding: 6px 11px; border-radius: 7px; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; white-space: nowrap; min-height: 30px; }
  .rp-seg button.on { background: #fff; color: var(--navy); box-shadow: 0 1px 3px rgba(13,27,42,.12); }
  .rp-select { border: 1px solid #e0e5eb; background: #fff; border-radius: 9px; padding: 7px 10px; font: inherit; font-size: 12.5px; min-height: 36px; color: var(--navy); max-width: 220px; }
  .rp-search { display: inline-flex; align-items: center; gap: 6px; border: 1px solid #e0e5eb; border-radius: 9px; padding: 0 10px; min-height: 36px; color: #8a96a3; flex: 1; min-width: 160px; max-width: 280px; }
  .rp-search input { border: none; outline: none; font: inherit; font-size: 13px; flex: 1; min-width: 0; color: var(--navy); background: transparent; }
  .rp-search button { border: none; background: none; color: #8a96a3; cursor: pointer; display: inline-flex; padding: 2px; }
  .rp-search:focus-within, .rp-select:focus { border-color: ${ORANGE}; outline: none; }

  .rp-table-wrap { overflow-x: auto; }
  .rp-table { width: 100%; border-collapse: collapse; font-size: 13px; }
  .rp-table th { text-align: left; font-size: 10.5px; font-weight: 700; color: #8a96a3; text-transform: uppercase; letter-spacing: .5px; padding: 8px 8px; border-bottom: 1px solid #eceff3; white-space: nowrap; line-height: 1.3; vertical-align: bottom; }
  .rp-table td { padding: 9px 8px; border-bottom: 1px solid #f2f4f7; vertical-align: middle; color: #2b3a4a; }
  .rp-table tbody tr { cursor: pointer; }
  .rp-table tbody tr:hover td { background: #FAFBFC; }
  .rp-table tbody tr:focus-visible { outline: 2px solid ${ORANGE}; outline-offset: -2px; }
  .rp-table .num { text-align: right; }
  .rp-table tfoot td { font-size: 12.5px; color: #5b6b7c; font-weight: 600; border-bottom: none; padding-top: 10px; }
  .rp-toy { display: flex; align-items: center; gap: 10px; min-width: 180px; }
  .rp-toy img, .rp-toy-ph { width: 36px; height: 36px; border-radius: 8px; object-fit: cover; flex-shrink: 0; background: #F1F4F7; }
  .rp-toy-ph { display: flex; align-items: center; justify-content: center; color: #a9b3bd; }
  .rp-toy-ph.big { width: 48px; height: 48px; }
  .rp-toy-name { font-weight: 600; color: var(--navy); font-size: 13px; line-height: 1.3; }
  .rp-toy-sub { font-size: 11.5px; color: #8a96a3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 280px; }
  .rp-toy-sm { display: none; font-size: 11.5px; color: #5b6b7c; margin-top: 2px; }
  .rp-tiny { font-size: 11px; color: #8a96a3; white-space: nowrap; }
  .rp-cls { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 22px; border-radius: 6px; font-size: 12px; font-weight: 700; }
  .rp-cls.A { background: ${NAVY}; color: #fff; }
  .rp-cls.B { background: #DCE3EA; color: var(--navy); }
  .rp-cls.C { background: #F1F4F7; color: #6b7785; }
  .rp-even { font-size: 11px; color: #8a96a3; white-space: nowrap; }
  .rp-even.very-uneven { color: #B45309; }
  .rp-qty { width: 72px; border: 1px solid #dfe5ec; border-radius: 8px; padding: 6px 8px; font-family: ${MONO}; font-size: 13.5px; font-weight: 700; text-align: right; color: var(--navy); background: #fff; }
  .rp-qty:focus { outline: 2px solid ${ORANGE}; outline-offset: 0; border-color: transparent; }
  .rp-qty.edited { background: #FFF8EB; border-color: #FBD38D; }

  /* Promote */
  .rp-promos { display: grid; grid-template-columns: repeat(auto-fill, minmax(330px, 1fr)); gap: 12px; }
  .rp-promo { border: 1px solid #eceff3; border-radius: 14px; padding: 13px 14px; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .rp-promo-top { display: flex; gap: 10px; align-items: flex-start; }
  .rp-promo-top img { width: 48px; height: 48px; border-radius: 10px; object-fit: cover; flex-shrink: 0; }
  .rp-promo-when { font-size: 12px; color: #5b6b7c; margin-top: 3px; }
  .rp-promo-nums { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; background: #F7F9FB; border-radius: 10px; padding: 8px 10px; }
  .rp-promo-nums div { display: flex; flex-direction: column; font-size: 11px; }
  .rp-promo-nums b { font-size: 14px; color: var(--navy); }
  .rp-promo-do { font-size: 12.5px; color: #3b4a5c; font-weight: 600; }
  .rp-promo-price { font-size: 13px; color: #3b4a5c; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .rp-promo-price b { color: var(--navy); font-size: 14px; }
  .rp-promo-price s { color: #a9b3bd; }
  .rp-promo-bundle { font-size: 12.5px; color: #3b4a5c; display: flex; gap: 6px; align-items: flex-start; }
  .rp-promo-bundle svg { flex-shrink: 0; margin-top: 3px; color: #8a96a3; }
  .rp-promo-foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-top: auto; padding-top: 4px; border-top: 1px solid #f2f4f7; font-size: 12px; }

  /* Detail */
  .rp-detail { padding: 18px 28px 24px; }
  .rp-detail-chips { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12.5px; }
  .rp-detail-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin: 14px 0; }
  .rp-detail-grid div { background: #F7F9FB; border-radius: 10px; padding: 9px 11px; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .rp-detail-grid span { font-size: 10.5px; font-weight: 700; color: #8a96a3; text-transform: uppercase; letter-spacing: .5px; }
  .rp-detail-grid b { font-size: 15px; color: var(--navy); }
  .rp-weeks { margin-bottom: 12px; }
  .rp-weeks-row { display: flex; gap: 6px; align-items: flex-end; height: 74px; }
  .rp-week { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 3px; height: 100%; max-width: 44px; }
  .rp-week-bar { flex: 1; width: 100%; max-width: 24px; display: flex; align-items: flex-end; }
  .rp-week-bar span { display: block; width: 100%; background: ${ORANGE}; border-radius: 4px 4px 0 0; }
  .rp-week-n { font-size: 11px; color: #5b6b7c; font-family: ${MONO}; }
  .rp-working { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 7px; font-size: 13px; color: #3b4a5c; line-height: 1.5; }
  .rp-working b { color: var(--navy); }

  /* Routine form */
  .rp-form { padding: 18px 28px 22px; }
  .rp-form-row { display: flex; gap: 14px; flex-wrap: wrap; align-items: flex-end; }
  .rp-form-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-bottom: 12px; }
  .rp-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
  .rp-field > span { font-size: 11px; font-weight: 700; color: #6b7785; text-transform: uppercase; letter-spacing: .4px; }
  .rp-field input, .rp-field select { border: 1px solid #dfe5ec; border-radius: 8px; padding: 8px 10px; font: inherit; font-size: 13px; color: var(--navy); background: #fff; min-width: 0; }
  .rp-field input:focus, .rp-field select:focus { outline: 2px solid ${ORANGE}; outline-offset: 0; border-color: transparent; }
  .rp-field em { font-style: normal; font-size: 11.5px; color: #8a96a3; }
  .rp-seg.light { background: #F1F4F7; }
  .rp-steps-edit { display: flex; flex-direction: column; gap: 10px; }
  .rp-step-edit { display: grid; grid-template-columns: 70px minmax(0, 1fr) 150px 34px; gap: 8px 10px; align-items: end; background: #F7F9FB; border: 1px solid #EDF1F5; border-radius: 10px; padding: 10px 12px; }
  .rp-step-edit .full { grid-column: 1 / -1; }
  .rp-icon { border: 1px solid #e0e5eb; background: #fff; color: #8a96a3; border-radius: 8px; height: 36px; width: 34px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
  .rp-icon:hover { color: #C0392B; border-color: #f5b5b5; }
  .rp-form-foot { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 16px; padding-top: 14px; border-top: 1px solid #f0f0f0; }

  @media (max-width: 1366px) {
    .rp-tile-value { font-size: 20px; }
  }
  @media (max-width: 1100px) {
    .rp-tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .rp .hide-md, .rp .hide-tab { display: none; }
    .rp-toy-sm { display: block; }
    .rp-toy { min-width: 150px; }
    .rp-toy-sub { max-width: 220px; }
  }
  @media (max-width: 900px) {
    .rp .hide-narrow, .rp .hide-phone { display: none; }
  }
  @media (max-width: 760px) {
    .rp-tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .rp-steps { padding: 6px 14px; }
    .rp-cycle-head { padding: 16px 16px; }
    .rp-arrival { padding: 12px 16px; }
    .rp-step { grid-template-columns: 34px minmax(0, 1fr); }
    .rp-step-rail { display: none; }
    .rp-step-act { margin-left: 0; width: 100%; }
    .rp-progress { min-width: 0; width: 100%; }
    .rp-progress-num, .rp-progress-late { text-align: left; justify-content: flex-start; }
    .rp-card { padding: 14px 12px; }
    .rp-sups.compact { grid-template-columns: 1fr; }
    .rp-promos { grid-template-columns: 1fr; }
    .rp-detail, .rp-form { padding: 16px 16px 20px; }
    .rp-detail-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .rp-form-grid { grid-template-columns: 1fr; }
    .rp-step-edit { grid-template-columns: 64px minmax(0, 1fr) 34px; }
    .rp-step-edit .kind { grid-column: 1 / 3; }
    .rp-search { max-width: none; }
  }
  @media (max-width: 640px) {
    .rp-toy { min-width: 0; }
    .rp-toy img, .rp-toy .rp-toy-ph { display: none; }
    .rp-toy-sub { max-width: none; white-space: normal; }
    .rp-table td, .rp-table th { padding-left: 5px; padding-right: 5px; }
    .rp-qty { width: 60px; }
  }
`
