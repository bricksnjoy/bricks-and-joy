import React, { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { uploadImage, PHOTO } from '../lib/uploadImage'
import { localToday } from '../lib/dates'
import { logAudit } from '../lib/audit'
import { PageHeader, Card, Button, Input, Select, Modal, Spinner, FormRow, useToast, Toasts, MetricCard, SearchSelect } from '../components/UI'
import { adjustStock, announceStock } from '../lib/stock'
import { blockedByLock } from '../lib/periodLock'
import { giveawaysNotTaken, eventsToSort } from '../lib/giveawayCheck'
import {
  PartyPopper, Plus, Trash2, Edit2, Gift, Lightbulb, CalendarClock, CheckCircle2,
  Eye, Radio, Heart, MessageCircle, Share2, Bookmark, TrendingUp, Wallet, UserPlus,
  Calendar, Sparkles, ImagePlus, X, AlertTriangle
} from 'lucide-react'

// idea → planned → done
const STATUSES = [
  { value: 'idea',    label: 'Idea',    color: 'purple', icon: Lightbulb,     tint: '#f3e5f5', ink: '#6a1b9a' },
  { value: 'planned', label: 'Planned', color: 'amber',  icon: CalendarClock, tint: '#fff8e1', ink: '#b8740a' },
  { value: 'done',    label: 'Done',    color: 'green',  icon: CheckCircle2,  tint: '#e8f5e9', ink: '#2e7d32' },
]
const statusOf = v => STATUSES.find(s => s.value === v) || STATUSES[0]

const PLATFORMS = ['Instagram', 'TikTok', 'Facebook', 'WhatsApp', 'In-store', 'Other']
const CASH_CATEGORIES = ['Promotions', 'Meta Ads', 'Sponsorship', 'Giveaway', 'Sample Testing', 'Other']

// The result metrics we capture, with the icon shown on the card
const METRICS = [
  { key: 'impressions', label: 'Impressions', icon: Eye },
  { key: 'reach',       label: 'Reach',       icon: Radio },
  { key: 'likes',       label: 'Likes',       icon: Heart },
  { key: 'comments',    label: 'Comments',    icon: MessageCircle },
  { key: 'shares',      label: 'Shares',      icon: Share2 },
  { key: 'saves',       label: 'Saves',       icon: Bookmark },
  { key: 'followers',   label: 'Followers',   icon: UserPlus },
]

const EMPTY_GA_ROW = { id: null, product_id: '', qty: 1, unit_cost: '', expense_id: null }
const EMPTY_CASH_ROW = { label: '', amount: '', category: 'Promotions', expense_id: null }
const EMPTY_EVENT = {
  name: '', status: 'idea', platform: '', event_date: '', prep_date: '', description: '',
  impressions: '', reach: '', likes: '', comments: '', shares: '', saves: '', followers: '', results_notes: '',
}

const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n }
const int = v => { const n = parseInt(v); return isNaN(n) ? 0 : n }
const money = n => `MVR ${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`
const compact = n => Number(n || 0).toLocaleString('en-US')

// whole days between two YYYY-MM-DD dates (b − a)
function daysBetween(a, b) {
  if (!a || !b) return null
  const d = Math.round((new Date(b) - new Date(a)) / 86400000)
  return d
}
function fmtDate(d) {
  if (!d) return '—'
  return new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

export default function Events() {
  const [events, setEvents] = useState([])
  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [needsSetup, setNeedsSetup] = useState(false)
  const [filter, setFilter] = useState('all')

  const [modal, setModal] = useState(false)
  const [editItem, setEditItem] = useState(null)
  const [form, setForm] = useState(EMPTY_EVENT)
  const [gaRows, setGaRows] = useState([])
  const [gaOriginal, setGaOriginal] = useState([]) // committed giveaways as loaded, for reconciliation
  const [gaReady, setGaReady] = useState(true)    // an event opened for editing waits for its giveaways
  const [cashRows, setCashRows] = useState([])
  const [cashOriginal, setCashOriginal] = useState([]) // cash lines as loaded, for reconciliation
  const [images, setImages] = useState([])
  const [uploading, setUploading] = useState(false)
  const [lightbox, setLightbox] = useState(null)
  const fileRef = useRef(null)
  const [saving, setSaving] = useState(false)
  const [check, setCheck] = useState(null)        // giveaways, and the ones that never left stock
  const [sorting, setSorting] = useState('')      // the giveaway being settled now
  const toast = useToast()

  useEffect(() => { load(); loadProducts() }, [])

  async function load() {
    setLoading(true)
    const { data, error } = await supabase.from('events').select('*').order('event_date', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false })
    if (error) {
      // Table not created yet — show a friendly setup card instead of crashing
      if (/relation|does not exist|schema cache/i.test(error.message)) setNeedsSetup(true)
      setEvents([])
    } else {
      setNeedsSetup(false)
      setEvents(data || [])
      setCheck(await giveawaysNotTaken().catch(() => null))
    }
    setLoading(false)
  }

  async function loadProducts() {
    const { data } = await supabase.from('products').select('id, name, stock_qty, cost_price, low_stock_threshold').order('name')
    setProducts(data || [])
  }

  function openAdd() {
    setForm({ ...EMPTY_EVENT })
    setGaRows([]); setGaOriginal([])
    setCashRows([]); setCashOriginal([])
    setImages([])
    setGaReady(true)
    setEditItem(null)
    setModal(true)
  }

  async function openEdit(ev) {
    setForm({
      name: ev.name || '', status: ev.status || 'idea', platform: ev.platform || '',
      event_date: ev.event_date || '', prep_date: ev.prep_date || '', description: ev.description || '',
      impressions: ev.impressions || '', reach: ev.reach || '', likes: ev.likes || '',
      comments: ev.comments || '', shares: ev.shares || '', saves: ev.saves || '', followers: ev.followers || '',
      results_notes: ev.results_notes || '',
    })
    setImages(Array.isArray(ev.images) ? ev.images : [])
    // Cash lines: use the new cash_items list, or fold a legacy single cash amount into one row
    let cashLines = []
    if (Array.isArray(ev.cash_items) && ev.cash_items.length) {
      cashLines = ev.cash_items.map(c => ({ label: c.label || '', amount: c.amount ?? '', category: c.category || 'Promotions', expense_id: c.expense_id || null }))
    } else if (num(ev.cash_amount) > 0) {
      cashLines = [{ label: '', amount: ev.cash_amount, category: ev.cash_category || 'Promotions', expense_id: ev.cash_expense_id || null }]
    }
    setCashRows(cashLines)
    setCashOriginal(cashLines.map(r => ({ ...r })))
    setEditItem(ev)
    setModal(true)
    // Load this event's committed giveaways
    setGaRows([]); setGaOriginal([])
    setGaReady(false)
    let found
    try { found = await giveawaysNotTaken() } catch (error) { toast.error('Its giveaways could not be loaded: ' + error.message); setModal(false); return }
    const inStock = new Set(found.notTaken.map(g => g.id))
    // gone: the toy was deleted from Inventory since. It was still given away.
    const rows = found.rows.filter(r => r.event_id === ev.id).map(r => ({
      id: r.id, product_id: r.product_id || '', product_name: r.product_name, gone: !r.product_id,
      qty: r.qty, unit_cost: r.unit_cost ?? '', expense_id: r.expense_id, inStock: inStock.has(r.id),
    }))
    setGaRows(rows)
    setGaOriginal(rows.map(r => ({ ...r })))
    setGaReady(true)
  }

  const f = k => e => setForm(p => ({ ...p, [k]: e.target.value }))

  // ── images ───────────────────────────────────────────────────────────────────
  async function uploadImages(e) {
    const files = Array.from(e.target.files || [])
    if (!files.length) return
    setUploading(true)
    for (const file of files) {
      const { url } = await uploadImage(file, { prefix: 'event', preset: PHOTO })
      if (url) setImages(im => [...im, url])
    }
    setUploading(false)
    if (fileRef.current) fileRef.current.value = ''
  }
  function removeImage(idx) { setImages(im => im.filter((_, i) => i !== idx)) }

  // ── giveaway rows ────────────────────────────────────────────────────────────
  function setGaRow(idx, patch) { setGaRows(rows => rows.map((r, i) => i === idx ? { ...r, ...patch } : r)) }
  function pickGaProduct(idx, productId) {
    const prod = products.find(p => p.id === productId)
    setGaRow(idx, { product_id: productId, unit_cost: prod ? Number(prod.cost_price || 0) : '' })
  }
  function addGaRow() { setGaRows(rows => [...rows, { ...EMPTY_GA_ROW }]) }
  function removeGaRow(idx) { setGaRows(rows => rows.filter((_, i) => i !== idx)) }

  // ── cash cost lines ──────────────────────────────────────────────────────────
  function setCashRow(idx, patch) { setCashRows(rows => rows.map((r, i) => i === idx ? { ...r, ...patch } : r)) }
  function addCashRow() { setCashRows(rows => [...rows, { ...EMPTY_CASH_ROW }]) }
  function removeCashRow(idx) { setCashRows(rows => rows.filter((_, i) => i !== idx)) }

  const gaValid = gaRows.filter(r => (r.product_id || r.gone) && int(r.qty) > 0)
  const gaTotal = gaValid.reduce((s, r) => s + int(r.qty) * num(r.unit_cost), 0)
  const cashValid = cashRows.filter(r => num(r.amount) > 0)
  const cashTotal = cashValid.reduce((s, r) => s + num(r.amount), 0)
  const grandTotal = cashTotal + gaTotal

  // Move one product's stock by delta (positive = give back, negative = take out).
  // One that can't be made shows the red stock banner, like everywhere else.
  // giveaway: the one this takes out of stock, so the check knows it is done.
  async function moveStock(productId, delta, reason, giveaway) {
    if (!productId || !delta) return
    const fresh = await adjustStock(productId, delta)
    if (!fresh) return
    if (delta < 0) announceStock(fresh, delta, toast)
    await logAudit('stock', 'product', `${fresh.name} ${delta < 0 ? '−' : '+'}${Math.abs(delta)} (${reason})`, giveaway ? { delta, giveaway } : { delta })
  }

  // A toy the old fault left in stock: take it out now, or say it is right already
  async function settle(g, takeOut) {
    const what = `${g.qty} × ${g.product_name || 'this toy'}`
    if (!window.confirm(takeOut
      ? `Take ${what} out of stock now?\n\nChoose this if the number in Inventory still counts the toy you gave away.`
      : `Leave the stock of ${g.product_name || 'this toy'} as it is?\n\nChoose this if you already counted it and the number in Inventory is right.`)) return
    setSorting(g.id)
    try {
      const now = await giveawaysNotTaken()        // somebody else may have done it
      if (now.notTaken.some(x => x.id === g.id)) {
        if (takeOut) await moveStock(g.product_id, -int(g.qty), 'given away', g.id)
        else await logAudit('stock', 'product', `${g.product_name} stock was right already (given away)`, { delta: 0, giveaway: g.id })
      }
      setCheck(await giveawaysNotTaken())
      loadProducts()
    } catch (err) { toast.error('Not done: ' + (err.message || err)) }
    setSorting('')
  }

  // The answer of a write, or its error thrown, so nothing is called saved that isn't
  const must = res => { if (res.error) throw res.error; return res.data }

  // What the event costs and when, to tell whether an edit touches the books
  const costsOf = (cash, ga, date) => JSON.stringify([date || null,
    cash.filter(r => num(r.amount) > 0).map(r => [r.expense_id || null, num(r.amount), r.category || '']),
    ga.filter(r => (r.product_id || r.gone) && int(r.qty) > 0).map(r => [r.id || null, r.product_id, int(r.qty), num(r.unit_cost)])])

  async function saveEvent() {
    if (!form.name.trim()) { toast.error('Give the event a name'); return }
    const eventDate = form.event_date || null
    const oldCosts = gaOriginal.length || cashOriginal.length
    if ((gaValid.length || cashValid.length || oldCosts) && costsOf(cashOriginal, gaOriginal, editItem?.event_date) !== costsOf(cashValid, gaValid, eventDate)) {
      if (eventDate && await blockedByLock(eventDate, { action: 'save its costs' })) return
      if (oldCosts && editItem?.event_date && editItem.event_date !== eventDate && await blockedByLock(editItem.event_date, { action: 'change its costs' })) return
    }
    setSaving(true)
    // What is already saved. After a failure the form carries on from here, so
    // pressing Save again doesn't make the event and its costs a second time.
    let event = editItem
    let ga = gaRows, gaDone = gaOriginal, cash = cashRows, cashDone = cashOriginal
    try {
      const base = {
        name: form.name.trim(), status: form.status, platform: form.platform || null,
        event_date: eventDate, prep_date: form.prep_date || null,
        description: form.description || null,
        impressions: int(form.impressions), reach: int(form.reach), likes: int(form.likes),
        comments: int(form.comments), shares: int(form.shares), saves: int(form.saves),
        followers: int(form.followers),
        results_notes: form.results_notes || null,
        cash_amount: cashTotal, product_cost: gaTotal,
        images: images.length ? images : null,
      }

      // 1. Upsert the event so we have an id to hang costs off
      if (event) must(await supabase.from('events').update(base).eq('id', event.id))
      else event = { ...base, id: must(await supabase.from('events').insert(base).select('id').single()).id }
      const eventId = event.id

      const eventLabel = `Event: ${base.name}`
      // A cost follows the event's date. Without one it stays on the day it was
      // recorded: an edit must not move it to today.
      const dated = eventDate ? { expense_date: eventDate } : {}
      const newDate = { expense_date: eventDate || localToday() }

      // 2. Reconcile product giveaways (accounting + inventory) ------------------
      const kept = new Set(gaValid.map(r => r.id).filter(Boolean))
      // 2a. removed giveaways → delete their expense, give stock back
      for (const orig of gaOriginal.filter(o => !kept.has(o.id))) {
        if (orig.expense_id) must(await supabase.from('expenses').delete().eq('id', orig.expense_id))
        must(await supabase.from('event_giveaways').delete().eq('id', orig.id))
        gaDone = gaDone.filter(o => o.id !== orig.id)
        if (!orig.inStock) await moveStock(orig.product_id, int(orig.qty), 'giveaway removed')
      }
      // 2b. existing giveaways → update expense, adjust stock by the difference
      for (const row of gaValid.filter(r => r.id)) {
        const orig = gaOriginal.find(o => o.id === row.id)
        if (!orig) continue
        const prod = products.find(p => p.id === row.product_id)
        const qty = int(row.qty), unit = num(row.unit_cost), toy = prod?.name || row.product_name
        if (orig.expense_id) {
          must(await supabase.from('expenses').update({
            description: `${eventLabel} — ${toy || 'Product'} ×${qty}`, amount: +(qty * unit).toFixed(2), ...dated,
          }).eq('id', orig.expense_id))
        }
        must(await supabase.from('event_giveaways').update({
          product_id: row.product_id || null, product_name: toy || null, qty, unit_cost: unit,
        }).eq('id', row.id))
        const sameToy = orig.product_id === row.product_id
        const takeAll = orig.inStock && (!sameToy || int(orig.qty) !== qty)     // none of it has left stock yet
        const saved = { ...row, product_name: toy, expense_id: orig.expense_id, gone: !row.product_id, inStock: orig.inStock && !takeAll }
        ga = ga.map(r => (r === row ? saved : r))
        gaDone = gaDone.map(o => (o.id === row.id ? saved : o))
        if (takeAll) {
          await moveStock(row.product_id, -qty, 'given away', row.id)
        } else if (sameToy) {
          await moveStock(row.product_id, int(orig.qty) - qty, 'giveaway edited') // gave 5, now 3 → +2 back to stock
        } else {
          await moveStock(orig.product_id, int(orig.qty), 'giveaway product changed')
          await moveStock(row.product_id, -qty, 'giveaway product changed')
        }
      }
      // 2c. brand-new giveaways → create expense, insert link row, deduct stock
      for (const row of gaValid.filter(r => !r.id)) {
        const prod = products.find(p => p.id === row.product_id)
        const qty = int(row.qty), unit = num(row.unit_cost)
        const exp = must(await supabase.from('expenses').insert({
          description: `${eventLabel} — ${prod?.name || 'Product'} ×${qty}`,
          category: 'Giveaway', amount: +(qty * unit).toFixed(2), ...newDate,
        }).select('id').single())
        const link = await supabase.from('event_giveaways').insert({
          event_id: eventId, product_id: row.product_id, product_name: prod?.name || null,
          qty, unit_cost: unit, expense_id: exp.id,
        }).select('id').single()
        if (link.error) { await supabase.from('expenses').delete().eq('id', exp.id); throw link.error }
        const saved = { ...row, id: link.data.id, expense_id: exp.id }
        ga = ga.map(r => (r === row ? saved : r))
        gaDone = [...gaDone, saved]
        await moveStock(row.product_id, -qty, 'given away', saved.id)
      }

      // 3. Reconcile the cash cost lines (each = one expense row) ----------------
      const keptIds = new Set(cashValid.map(r => r.expense_id).filter(Boolean))
      // removed cash lines → delete their expense
      for (const orig of cashOriginal) {
        if (orig.expense_id && !keptIds.has(orig.expense_id)) {
          must(await supabase.from('expenses').delete().eq('id', orig.expense_id))
          cashDone = cashDone.filter(o => o !== orig)
        }
      }
      // add / update each current cash line, capturing its expense id
      const finalCashItems = []
      for (const row of cashValid) {
        const amt = +num(row.amount).toFixed(2)
        const payload = {
          description: `${eventLabel}${row.label ? ` — ${row.label}` : ' (cash)'}`,
          category: row.category || 'Promotions', amount: amt,
        }
        let expId = row.expense_id
        if (expId) must(await supabase.from('expenses').update({ ...payload, ...dated }).eq('id', expId))
        else {
          expId = must(await supabase.from('expenses').insert({ ...payload, ...newDate }).select('id').single()).id
          const saved = { ...row, expense_id: expId }
          cash = cash.map(r => (r === row ? saved : r))
          cashDone = [...cashDone, saved]
        }
        finalCashItems.push({ label: row.label || '', amount: amt, category: row.category || 'Promotions', expense_id: expId })
      }
      must(await supabase.from('events').update({ cash_items: finalCashItems.length ? finalCashItems : null, cash_expense_id: null }).eq('id', eventId))

      logAudit(editItem ? 'update' : 'create', 'event', base.name, { total: grandTotal, giveaways: gaValid.length })
      toast.success(editItem ? 'Event updated!' : 'Event saved!')
      setModal(false)
      load(); loadProducts()
    } catch (err) {
      setEditItem(event)
      setGaRows(ga); setGaOriginal(gaDone)
      setCashRows(cash); setCashOriginal(cashDone)
      toast.error(`${event && !editItem ? 'The event is saved, but not all of its costs' : 'Failed to save'}: ${err.message || err}`)
      if (event) load()
    } finally {
      setSaving(false)
    }
  }

  async function del(ev) {
    let found
    try { found = await giveawaysNotTaken() } catch (err) { toast.error('Not deleted: ' + (err.message || err)); return }
    const gas = found.rows.filter(g => g.event_id === ev.id)
    const inStock = new Set(found.notTaken.map(g => g.id))
    const back = gas.filter(g => !inStock.has(g.id)), stay = gas.filter(g => inStock.has(g.id))
    if (!window.confirm([`Delete "${ev.name}"?`, 'Its costs are removed from Cost Management too.',
      back.length && 'The products it gave away go back into stock.',
      stay.length && `${stay.map(g => `${g.qty} × ${g.product_name}`).join(', ')} never left stock, so ${stay.length > 1 ? 'those numbers stay' : 'that number stays'} as ${stay.length > 1 ? 'they are' : 'it is'}.`,
    ].filter(Boolean).join('\n\n'))) return
    const cashExpIds = [...(Array.isArray(ev.cash_items) ? ev.cash_items.map(c => c.expense_id) : []), ev.cash_expense_id].filter(Boolean)
    try {
      if (ev.event_date && (gas.length || cashExpIds.length) && await blockedByLock(ev.event_date, { action: 'delete its costs' })) return
      // The cost and the giveaway go before the stock comes back, so trying
      // again after a failure can't put the same toys back twice.
      for (const g of gas) {
        if (g.expense_id) must(await supabase.from('expenses').delete().eq('id', g.expense_id))
        must(await supabase.from('event_giveaways').delete().eq('id', g.id))
        if (!inStock.has(g.id)) await moveStock(g.product_id, int(g.qty), 'event deleted')
      }
      for (const id of cashExpIds) must(await supabase.from('expenses').delete().eq('id', id))
      must(await supabase.from('events').delete().eq('id', ev.id))
      logAudit('delete', 'event', ev.name)
      toast.success('Event deleted')
    } catch (err) {
      toast.error('Not deleted: ' + (err.message || err))
    }
    load(); loadProducts()
  }

  // ── derived ──────────────────────────────────────────────────────────────────
  const counts = useMemo(() => ({
    all: events.length,
    idea: events.filter(e => e.status === 'idea').length,
    planned: events.filter(e => e.status === 'planned').length,
    done: events.filter(e => e.status === 'done').length,
  }), [events])

  const totalSpent = useMemo(() => events.reduce((s, e) => s + num(e.cash_amount) + num(e.product_cost), 0), [events])
  const upcoming = useMemo(() => {
    const today = localToday()
    return events
      .filter(e => e.status !== 'done' && e.event_date && e.event_date >= today)
      .sort((a, b) => a.event_date.localeCompare(b.event_date))[0]
  }, [events])

  const toSort = useMemo(() => (check ? eventsToSort(events, check) : []), [events, check])

  const visible = filter === 'all' ? events : events.filter(e => e.status === filter)

  const productOptions = products.map(p => ({ value: p.id, label: p.name, hint: `${p.stock_qty ?? 0} in stock` }))

  // engagement helpers for a card
  const engagementOf = e => int(e.likes) + int(e.comments) + int(e.shares) + int(e.saves)
  const engRateOf = e => {
    const den = int(e.reach) || int(e.impressions)
    return den ? (engagementOf(e) / den * 100) : null
  }

  return (
    <div>
      <style>{`
        .ev-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(340px, 1fr)); gap:16px; }
        @media (max-width:600px){ .ev-grid { grid-template-columns:1fr; } }
        .ev-chip { padding:7px 14px; border-radius:99px; border:1px solid #e6e2da; background:#fff; font-size:12.5px; font-weight:600; cursor:pointer; font-family:inherit; color:#667; transition:all .15s; display:inline-flex; align-items:center; gap:6px; }
        .ev-chip.on { background:#0d1b2a; color:#fff; border-color:#0d1b2a; }
        .ev-sort { display:flex; flex-wrap:wrap; gap:10px 16px; align-items:flex-start; border-top:1px solid #f3e4c8; margin-top:14px; padding-top:14px; }
        .ev-link { background:none; border:none; padding:0; font:inherit; font-weight:600; color:#b86e00; text-decoration:underline; cursor:pointer; }
        .ev-link:disabled { color:#bbb; cursor:default; }
        .ev-metric { display:flex; align-items:center; gap:6px; font-size:12.5px; color:#556; }
        .ev-metric b { color:#0d1b2a; font-weight:700; }
        .gm-grid { display:grid; grid-template-columns:repeat(3, 1fr); gap:10px; }
        @media (max-width:520px){ .gm-grid { grid-template-columns:repeat(2,1fr); } }
      `}</style>

      <PageHeader title="Events" subtitle="Giveaways & campaigns — capture ideas, plan them, and track results & cost"
        action={<Button onClick={openAdd} disabled={needsSetup}><Plus size={15} /> New event</Button>} />

      {needsSetup ? (
        <Card>
          <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
            <div style={{ background: '#fff8e1', borderRadius: 12, padding: 12, flexShrink: 0 }}><PartyPopper size={22} color="#FFA500" /></div>
            <div>
              <h3 style={{ margin: '2px 0 6px', fontSize: 15, fontWeight: 700, color: '#0d1b2a' }}>One-time setup needed</h3>
              <p style={{ margin: '0 0 10px', fontSize: 13, color: '#667', lineHeight: 1.6 }}>
                The Events feature needs two new database tables. Open your Supabase project → SQL Editor and run the
                <b> events</b> and <b>event_giveaways</b> section from <code>supabase_schema.sql</code>, then refresh this page.
              </p>
              <Button variant="ghost" size="sm" onClick={() => { setNeedsSetup(false); load() }}>I've run it — refresh</Button>
            </div>
          </div>
        </Card>
      ) : (
        <>
          {/* Summary */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 14, marginBottom: 22 }}>
            <MetricCard label="Ideas" value={counts.idea} icon={Lightbulb} color="#6a1b9a" sub="Waiting to plan" />
            <MetricCard label="Planned" value={counts.planned} icon={CalendarClock} color="#b8740a"
              sub={upcoming ? `Next: ${fmtDate(upcoming.event_date)}` : 'None scheduled'} />
            <MetricCard label="Done" value={counts.done} icon={CheckCircle2} color="#1D9E75" sub="Executed events" />
            <MetricCard label="Total spent" value={money(totalSpent)} icon={Wallet} color="#E24B4A" sub="Cash + giveaways" />
          </div>

          {/* What the old giveaway fault left behind. Gone once each one is sorted. */}
          {toSort.length > 0 && (
            <Card style={{ marginBottom: 20, borderColor: '#f3e4c8', background: '#fffaf2' }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <AlertTriangle size={18} color="#d98a00" style={{ flexShrink: 0, marginTop: 1 }} />
                <div>
                  <div style={{ fontSize: 14.5, fontWeight: 700, color: '#0d1b2a' }}>{toSort.length} event{toSort.length > 1 ? 's' : ''} to check</div>
                  <div style={{ fontSize: 12.5, color: '#7a6a4a', marginTop: 3, lineHeight: 1.55 }}>
                    A fault between 14 September and 31 December stopped events with giveaways from saving fully. Delete the doubles first, then sort what is left. This box goes when all are done.
                  </div>
                </div>
              </div>
              {toSort.map(({ ev, stock, twice, missing, copy, copies }) => (
                <div key={ev.id} className="ev-sort">
                  <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 700, color: '#0d1b2a' }}>{ev.name}</div>
                    <div style={{ fontSize: 12, color: '#998a6c', marginTop: 2 }}>
                      {ev.event_date ? fmtDate(ev.event_date) : 'No date'} · {money(num(ev.cash_amount) + num(ev.product_cost))} · saved {new Date(ev.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })}
                    </div>
                    <ul style={{ margin: '7px 0 0', paddingLeft: 17, fontSize: 12.5, color: '#4a4435', lineHeight: 1.7 }}>
                      {copies > 0 && <li><b>In here {copies} times</b> (this is number {copy}). Keep one and delete the rest.</li>}
                      {twice.map(n => <li key={n}><b>{n} is on it twice.</b> Press Edit and remove one if you gave it once.</li>)}
                      {missing > 0 && <li><b>{money(missing)} of its cost is not in your books.</b> Press Edit, check the toys and cash costs, then save.</li>}
                      {stock.map(g => (
                        <li key={g.id}><b>{g.qty} × {g.product_name} never left stock.</b>{' '}
                          <button className="ev-link" disabled={!!sorting} onClick={() => settle(g, true)}>{sorting === g.id ? 'Working…' : 'Take out of stock'}</button>
                          {' or '}
                          <button className="ev-link" disabled={!!sorting} onClick={() => settle(g, false)}>stock is right already</button>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                    <Button variant="ghost" size="sm" onClick={() => openEdit(ev)}><Edit2 size={13} /> Edit</Button>
                    <Button variant="danger" size="sm" onClick={() => del(ev)}><Trash2 size={13} /> Delete</Button>
                  </div>
                </div>
              ))}
            </Card>
          )}

          {/* Filter chips */}
          <div style={{ display: 'flex', gap: 8, marginBottom: 18, flexWrap: 'wrap' }}>
            {[{ value: 'all', label: 'All' }, ...STATUSES].map(s => (
              <button key={s.value} className={`ev-chip ${filter === s.value ? 'on' : ''}`} onClick={() => setFilter(s.value)}>
                {s.icon && <s.icon size={13} />} {s.label}
                <span style={{ opacity: 0.6 }}>{counts[s.value] ?? 0}</span>
              </button>
            ))}
          </div>

          {loading ? <Spinner /> : visible.length === 0 ? (
            <Card>
              <div style={{ textAlign: 'center', padding: '40px 0', color: '#bbb' }}>
                <PartyPopper size={34} color="#e0d8c8" style={{ marginBottom: 12 }} />
                <div style={{ fontWeight: 600, fontSize: 14, color: '#999' }}>
                  {filter === 'all' ? 'No events yet — jot down your first idea.' : `No ${statusOf(filter).label.toLowerCase()} events.`}
                </div>
              </div>
            </Card>
          ) : (
            <div className="ev-grid">
              {visible.map(ev => {
                const st = statusOf(ev.status)
                const total = num(ev.cash_amount) + num(ev.product_cost)
                const prep = daysBetween(ev.prep_date, ev.event_date)
                const eng = engagementOf(ev)
                const rate = engRateOf(ev)
                const hasResults = METRICS.some(m => int(ev[m.key]) > 0)
                return (
                  <Card key={ev.id} style={{ padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                    {/* header strip */}
                    <div style={{ background: st.tint, padding: '12px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, fontWeight: 700, color: st.ink }}>
                        <st.icon size={14} /> {st.label}
                      </span>
                      {ev.platform && <span style={{ fontSize: 11.5, fontWeight: 600, color: st.ink, opacity: 0.85 }}>{ev.platform}</span>}
                    </div>

                    {Array.isArray(ev.images) && ev.images.length > 0 && (
                      <div style={{ display: 'flex', gap: 6, padding: '10px 12px 0', overflowX: 'auto' }}>
                        {ev.images.map((src, i) => (
                          <img key={i} src={src} alt="" onClick={() => setLightbox(src)}
                            style={{ width: 66, height: 66, objectFit: 'cover', borderRadius: 9, flexShrink: 0, cursor: 'zoom-in', border: '1px solid #eee' }} />
                        ))}
                      </div>
                    )}

                    <div style={{ padding: '14px 16px', flex: 1, display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <div>
                        <div style={{ fontSize: 15.5, fontWeight: 700, color: '#0d1b2a', lineHeight: 1.3 }}>{ev.name}</div>
                        {ev.description && <div style={{ fontSize: 12.5, color: '#889', marginTop: 3, lineHeight: 1.5, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{ev.description}</div>}
                      </div>

                      {/* dates */}
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', fontSize: 12, color: '#667' }}>
                        {ev.event_date && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Calendar size={12} color="#FFA500" /> {fmtDate(ev.event_date)}</span>}
                        {ev.prep_date && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><CalendarClock size={12} color="#bbb" /> Prep {fmtDate(ev.prep_date)}{prep != null && prep > 0 ? ` · ${prep}d before` : ''}</span>}
                      </div>

                      {/* results */}
                      {hasResults && (
                        <div style={{ borderTop: '1px solid #f2f2f2', paddingTop: 10, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '7px 12px' }}>
                          {METRICS.filter(m => int(ev[m.key]) > 0).map(m => (
                            <span key={m.key} className="ev-metric"><m.icon size={13} color="#FFA500" /> <b>{compact(ev[m.key])}</b> {m.label.toLowerCase()}</span>
                          ))}
                          {eng > 0 && (
                            <span className="ev-metric" style={{ gridColumn: '1 / -1', color: '#1D9E75' }}>
                              <TrendingUp size={13} color="#1D9E75" /> <b style={{ color: '#1D9E75' }}>{compact(eng)}</b> engagements{rate != null ? ` · ${rate.toFixed(1)}%` : ''}
                            </span>
                          )}
                        </div>
                      )}

                      {/* cost */}
                      {total > 0 && (
                        <div style={{ borderTop: '1px solid #f2f2f2', paddingTop: 10, display: 'flex', flexWrap: 'wrap', gap: '4px 12px', fontSize: 12, color: '#667' }}>
                          {num(ev.cash_amount) > 0 && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Wallet size={12} color="#E24B4A" /> {money(ev.cash_amount)} cash</span>}
                          {num(ev.product_cost) > 0 && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Gift size={12} color="#6a1b9a" /> {money(ev.product_cost)} in products</span>}
                          <span style={{ marginLeft: 'auto', fontWeight: 700, color: '#E24B4A' }}>{money(total)}</span>
                        </div>
                      )}

                      <div style={{ display: 'flex', gap: 6, marginTop: 'auto', paddingTop: 4 }}>
                        <Button variant="ghost" size="sm" onClick={() => openEdit(ev)} style={{ flex: 1, justifyContent: 'center' }}><Edit2 size={13} /> Edit</Button>
                        <Button variant="danger" size="sm" onClick={() => del(ev)}><Trash2 size={13} /></Button>
                      </div>
                    </div>
                  </Card>
                )
              })}
            </div>
          )}
        </>
      )}

      {/* ── Create / edit modal ──────────────────────────────────────────────── */}
      {modal && (
        <Modal title={editItem ? 'Edit event' : 'New event'} subtitle="Capture the idea, plan it, then record how it went & what it cost" onClose={() => setModal(false)} width={680}>
          <FormRow>
            <Input label="Event name *" value={form.name} onChange={f('name')} placeholder="e.g. Ramadan Instagram giveaway" style={{ gridColumn: 'span 2' }} />
          </FormRow>

          {/* Status */}
          <div style={{ marginBottom: 14 }}>
            <label style={{ fontSize: 11, color: '#888', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', display: 'block', marginBottom: 6 }}>Stage</label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {STATUSES.map(s => (
                <button key={s.value} onClick={() => setForm(p => ({ ...p, status: s.value }))}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 10, cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, fontWeight: 600,
                    border: `1px solid ${form.status === s.value ? s.ink : '#e0e0e0'}`, background: form.status === s.value ? s.tint : '#fff', color: form.status === s.value ? s.ink : '#667' }}>
                  <s.icon size={14} /> {s.label}
                </button>
              ))}
            </div>
          </div>

          {/* Platform */}
          <div style={{ marginBottom: 14 }}>
            <label style={{ fontSize: 11, color: '#888', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', display: 'block', marginBottom: 6 }}>Platform / place</label>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {PLATFORMS.map(p => (
                <button key={p} onClick={() => setForm(prev => ({ ...prev, platform: prev.platform === p ? '' : p }))}
                  style={{ padding: '5px 12px', borderRadius: 99, border: '1px solid #ddd', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit', background: form.platform === p ? '#FFA500' : '#fff', color: form.platform === p ? '#fff' : '#555', fontWeight: form.platform === p ? 600 : 500 }}>
                  {p}
                </button>
              ))}
            </div>
          </div>

          <FormRow>
            <Input label="Event date" type="date" value={form.event_date} onChange={f('event_date')} />
            <Input label="Start prep on" type="date" value={form.prep_date} onChange={f('prep_date')} />
          </FormRow>
          {form.prep_date && form.event_date && (
            <div style={{ fontSize: 12, color: daysBetween(form.prep_date, form.event_date) >= 0 ? '#1D9E75' : '#E24B4A', margin: '-4px 0 14px' }}>
              {(() => { const d = daysBetween(form.prep_date, form.event_date); return d >= 0 ? `⏳ Start preparing ${d} day${d === 1 ? '' : 's'} before the event` : '⚠️ Prep date is after the event date' })()}
            </div>
          )}

          <div style={{ marginBottom: 16 }}>
            <label style={{ fontSize: 11, color: '#888', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', display: 'block', marginBottom: 6 }}>
              {form.status === 'idea' ? 'The idea / notes' : 'Description / notes'}
            </label>
            <textarea value={form.description} onChange={f('description')} rows={2}
              placeholder={form.status === 'idea' ? 'What is the idea? What would make it work?' : 'What are you doing for this event?'}
              style={{ width: '100%', boxSizing: 'border-box', padding: '10px 13px', border: '1px solid #e0e0e0', borderRadius: 9, fontSize: 13, fontFamily: 'inherit', color: '#0d1b2a', outline: 'none', resize: 'vertical' }} />
          </div>

          {/* Results — most relevant once done, but always available */}
          <div style={{ background: '#faf9f6', borderRadius: 12, padding: '14px 16px', marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 12 }}>
              <Sparkles size={15} color="#FFA500" />
              <span style={{ fontSize: 13, fontWeight: 700, color: '#0d1b2a' }}>Results</span>
              <span style={{ fontSize: 11.5, color: '#aaa' }}>— fill in after the event ran</span>
            </div>
            <div className="gm-grid">
              {METRICS.map(m => (
                <Input key={m.key} label={m.label} type="number" min="0" value={form[m.key]} onChange={f(m.key)} placeholder="0" />
              ))}
            </div>
            {(int(form.likes) + int(form.comments) + int(form.shares) + int(form.saves)) > 0 && (
              <div style={{ marginTop: 10, fontSize: 12.5, color: '#1D9E75', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                <TrendingUp size={14} /> {compact(int(form.likes) + int(form.comments) + int(form.shares) + int(form.saves))} total engagements
                {(() => { const den = int(form.reach) || int(form.impressions); return den ? ` · ${((int(form.likes) + int(form.comments) + int(form.shares) + int(form.saves)) / den * 100).toFixed(1)}% engagement rate` : '' })()}
              </div>
            )}
            <div style={{ marginTop: 12 }}>
              <textarea value={form.results_notes} onChange={f('results_notes')} rows={2} placeholder="What worked, what to do differently next time…"
                style={{ width: '100%', boxSizing: 'border-box', padding: '10px 13px', border: '1px solid #e6e2da', borderRadius: 9, fontSize: 13, fontFamily: 'inherit', color: '#0d1b2a', outline: 'none', resize: 'vertical', background: '#fff' }} />
            </div>
          </div>

          {/* Photos — story screenshots, the giveaway post, etc. */}
          <div style={{ marginBottom: 16 }}>
            <label style={{ fontSize: 11, color: '#888', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', display: 'block', marginBottom: 8 }}>Photos</label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {images.map((src, i) => (
                <div key={i} style={{ position: 'relative', width: 78, height: 78 }}>
                  <img src={src} alt="" onClick={() => setLightbox(src)} style={{ width: 78, height: 78, objectFit: 'cover', borderRadius: 10, border: '1px solid #eee', cursor: 'zoom-in' }} />
                  <button onClick={() => removeImage(i)} title="Remove"
                    style={{ position: 'absolute', top: -7, right: -7, width: 20, height: 20, borderRadius: '50%', background: '#E24B4A', border: '2px solid #fff', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}>
                    <X size={11} />
                  </button>
                </div>
              ))}
              <button onClick={() => fileRef.current?.click()} disabled={uploading}
                style={{ width: 78, height: 78, borderRadius: 10, border: '1.5px dashed #d8cdbb', background: '#faf9f6', color: '#b8a888', cursor: uploading ? 'default' : 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, fontFamily: 'inherit', fontSize: 11, fontWeight: 600 }}>
                {uploading ? '…' : <><ImagePlus size={18} /> Add</>}
              </button>
              <input ref={fileRef} type="file" accept="image/*" multiple onChange={uploadImages} style={{ display: 'none' }} />
            </div>
          </div>

          {/* Cost: cash + product giveaways */}
          <div style={{ border: '1px solid #f0ece6', borderRadius: 12, padding: '14px 16px', marginBottom: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 12 }}>
              <Wallet size={15} color="#E24B4A" />
              <span style={{ fontSize: 13, fontWeight: 700, color: '#0d1b2a' }}>Cost of this event</span>
            </div>

            <div style={{ fontSize: 11, color: '#888', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.4px', margin: '2px 0 8px', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Wallet size={13} color="#E24B4A" /> Cash costs
            </div>
            {cashRows.length === 0 && <div style={{ fontSize: 12.5, color: '#aaa', marginBottom: 8 }}>No cash costs yet. Add one for each thing you paid for — e.g. winner prize, ad boost, printing.</div>}
            {cashRows.map((r, idx) => (
              <div key={idx} style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginBottom: 10 }}>
                <Input label={idx === 0 ? 'What for?' : undefined} value={r.label} onChange={e => setCashRow(idx, { label: e.target.value })} placeholder="e.g. Winner prize" style={{ flex: 1, minWidth: 0 }} />
                <Input label={idx === 0 ? 'Amount' : undefined} type="number" step="0.01" min="0" value={r.amount} onChange={e => setCashRow(idx, { amount: e.target.value })} placeholder="0.00" style={{ width: 96, flexShrink: 0 }} />
                <Select label={idx === 0 ? 'Category' : undefined} value={r.category} onChange={e => setCashRow(idx, { category: e.target.value })} options={CASH_CATEGORIES.map(c => ({ value: c, label: c }))} style={{ width: 128, flexShrink: 0 }} />
                <Button variant="ghost" onClick={() => removeCashRow(idx)} style={{ flexShrink: 0, padding: '10px 10px' }}><Trash2 size={14} color="#E24B4A" /></Button>
              </div>
            ))}
            <Button variant="ghost" size="sm" onClick={addCashRow} style={{ marginBottom: 14 }}><Plus size={13} /> Add cash cost</Button>

            <div style={{ fontSize: 11, color: '#888', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.4px', margin: '6px 0 8px', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Gift size={13} color="#6a1b9a" /> Products given away
            </div>
            {gaRows.length === 0 && <div style={{ fontSize: 12.5, color: '#aaa', marginBottom: 8 }}>No products added. Anything you add here is deducted from inventory and logged to Cost Management.</div>}
            {gaRows.map((r, idx) => {
              const prod = products.find(p => p.id === r.product_id)
              const qty = int(r.qty)
              const orig = r.id ? gaOriginal.find(o => o.id === r.id) : null
              const alreadyOut = orig ? int(orig.qty) : 0 // this row's stock already deducted previously
              const short = prod && (qty - alreadyOut) > (Number(prod.stock_qty) || 0)
              return (
                <div key={idx} style={{ marginBottom: 10 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                    <SearchSelect label={idx === 0 ? 'Product' : undefined} value={r.product_id} onChange={v => pickGaProduct(idx, v)}
                      options={productOptions} placeholder={r.gone ? `${r.product_name || 'A toy'} (deleted from Inventory)` : 'Select a product…'} style={{ flex: 1, minWidth: 0 }} />
                    <Input label={idx === 0 ? 'Qty' : undefined} type="number" min="1" value={r.qty} onChange={e => setGaRow(idx, { qty: e.target.value })} style={{ width: 66, flexShrink: 0 }} />
                    <Input label={idx === 0 ? 'Unit cost' : undefined} type="number" step="0.01" min="0" value={r.unit_cost} onChange={e => setGaRow(idx, { unit_cost: e.target.value })} style={{ width: 96, flexShrink: 0 }} />
                    <Button variant="ghost" onClick={() => removeGaRow(idx)} style={{ flexShrink: 0, padding: '10px 10px' }}><Trash2 size={14} color="#E24B4A" /></Button>
                  </div>
                  {short && <div style={{ fontSize: 11, color: '#E24B4A', marginTop: 4 }}>⚠️ Only {prod.stock_qty ?? 0} in stock — this will take it below zero</div>}
                </div>
              )
            })}
            <Button variant="ghost" size="sm" onClick={addGaRow}><Plus size={13} /> Add product</Button>

            {grandTotal > 0 && (
              <div style={{ background: '#faf9f6', borderRadius: 10, padding: '12px 14px', marginTop: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12.5, color: '#667' }}>
                  {gaValid.length > 0 ? `${gaValid.reduce((s, r) => s + int(r.qty), 0)} item(s) deducted from stock · ` : ''}logged to Cost Management
                </span>
                <span style={{ fontSize: 17, fontWeight: 800, color: '#E24B4A' }}>{money(grandTotal)}</span>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <Button variant="ghost" onClick={() => setModal(false)}>Cancel</Button>
            <Button onClick={saveEvent} disabled={saving || !gaReady || !form.name.trim()}>{saving ? 'Saving…' : editItem ? 'Save changes' : 'Save event'}</Button>
          </div>
        </Modal>
      )}

      {lightbox && (
        <div onClick={() => setLightbox(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(13,27,42,0.85)', zIndex: 3000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, cursor: 'zoom-out' }}>
          <img src={lightbox} alt="" style={{ maxWidth: '100%', maxHeight: '100%', borderRadius: 12, boxShadow: '0 20px 60px rgba(0,0,0,0.5)' }} />
          <button onClick={() => setLightbox(null)} style={{ position: 'absolute', top: 18, right: 18, background: 'rgba(255,255,255,0.15)', border: 'none', borderRadius: '50%', width: 40, height: 40, color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><X size={20} /></button>
        </div>
      )}

      <Toasts toasts={toast.toasts} />
    </div>
  )
}
