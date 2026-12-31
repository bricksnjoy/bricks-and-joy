import React, { useEffect, useState } from 'react'
import { SlipNote, RescanButton, useSlipScan } from '../components/SlipScan'
import { supabase } from '../lib/supabase'
import { uploadImages, SLIP } from '../lib/uploadImage'
import { localToday, localMonth } from '../lib/dates'
import { logAudit } from '../lib/audit'
import { blockedByLock } from '../lib/periodLock'
import { PageHeader, Card, Button, Input, Select, Table, Modal, Spinner, FormRow, useToast, Toasts, Badge } from '../components/UI'
import { Plus, Trash2, Edit2, Gift, FlaskConical, Megaphone, Instagram, Users, Package, Truck, User, Store, Lightbulb, Undo2, FileText, ArrowLeftRight, Tag, PieChart, Filter, Paperclip, X, Laptop, ScrollText, Home, Zap, Briefcase, Car, Landmark, Wrench, ShoppingBag, Wallet, Link2 } from 'lucide-react'
import { FormStyles, Section, Segmented } from '../components/FormKit'
import { adjustStock, announceStock } from '../lib/stock'
import { cleanSplit } from '../lib/stockLocations'
import { AD_CATS, PLATFORMS, PAY_METHODS, topupInfo, rateText } from '../lib/adLedger'
import { useUsdRate, validRate } from '../lib/fx'
import { periodsOf, periodPaidOn } from '../lib/subscriptions'
import { openPage } from '../lib/openPage'
import { ConnectCost } from '../components/SubscriptionPayments'

// Open Ads & Campaigns on one top-up
function viewInAds(id) {
  try { sessionStorage.setItem('bnj.ads.focus', id) } catch {}
  window.dispatchEvent(new CustomEvent('bnj-navigate', { detail: 'ads' }))
}

const COST_CATEGORIES = [
  { value: 'Meta Ads', label: 'Meta Ads', icon: Megaphone },
  { value: 'Promotions', label: 'Promotions', icon: Tag },
  { value: 'Sponsorship', label: 'Sponsorship', icon: Users },
  { value: 'Giveaway', label: 'Giveaway', icon: Gift },
  { value: 'Sample Testing', label: 'Sample Testing', icon: FlaskConical },
  { value: 'Packaging', label: 'Packaging', icon: Package },
  { value: 'Supplies', label: 'Supplies', icon: ShoppingBag },
  { value: 'Shipping', label: 'Shipping', icon: Truck },
  { value: 'Delivery', label: 'Delivery', icon: User },
  { value: 'Returns / Refunds', label: 'Returns / Refunds', icon: Undo2 },
  { value: 'Rent', label: 'Rent', icon: Home },
  { value: 'Utilities', label: 'Utilities (power, water, phone, internet)', icon: Zap },
  { value: 'Salaries', label: 'Salaries & wages', icon: Briefcase },
  { value: 'Transport', label: 'Transport (fuel, taxi, ferry)', icon: Car },
  { value: 'Bank charges', label: 'Bank & card charges', icon: Landmark },
  { value: 'Currency exchange', label: 'Currency exchange', icon: ArrowLeftRight },
  { value: 'Equipment', label: 'Equipment & display', icon: Wrench },
  { value: 'Software', label: 'Software', icon: Laptop },
  { value: 'Document', label: 'Document', icon: ScrollText },
  { value: 'Personal use', label: 'Personal use', icon: Wallet },
  { value: 'Other', label: 'Other', icon: FileText },
]

// Inline category label with its Lucide icon
function CatLabel({ value, size = 13, color = 'currentColor' }) {
  const cat = COST_CATEGORIES.find(c => c.value === value)
  const Icon = cat?.icon || Tag
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <Icon size={size} color={color} style={{ flexShrink: 0 }} />
      {cat?.label || value}
    </span>
  )
}

const CAT_COLORS = {
  'Meta Ads': 'amber', 'Promotions': 'purple', 'Sponsorship': 'blue',
  'Giveaway': 'purple', 'Sample Testing': 'blue', 'Packaging': 'green',
  'Shipping': 'blue', 'Delivery': 'amber',
  'Returns / Refunds': 'red', 'Software': 'blue', 'Document': 'purple', 'Other': 'gray',
  'Supplies': 'green', 'Rent': 'amber', 'Utilities': 'blue', 'Salaries': 'purple', 'Transport': 'amber',
  'Bank charges': 'gray', 'Currency exchange': 'red', 'Equipment': 'green', 'Personal use': 'gray',
}

const isImageSlip = x => !!x?.url && !/pdf/i.test(x.type || '') && !/\.pdf(\?|$)/i.test(x.url) && ((x.type || '').startsWith('image/') || /^https?:|^data:image/.test(x.url))
const EMPTY = { description: '', category: 'Meta Ads', amount: '', currency: 'MVR', expense_date: '', reference: '', slips: [], paid_from: 'bank', ad_platform: 'Meta', ad_account: '', ad_payment_method: '', usd_credited: '', ad_rate: '', fx_rate: '', fx_mvr: '' }

// Categories that make sense for handing out physical products
const GIVEAWAY_CATEGORIES = ['Giveaway', 'Sample Testing', 'Sponsorship', 'Promotions']
const EMPTY_GA_ROW = { product_id: '', qty: 1, unit_cost: '', place: '' }

export default function CostManagement() {
  // Your dollar rate (set on Financial Reports): the starting rate for a cost paid in dollars
  const [MVR_RATE] = useUsdRate()
  const [costs, setCosts] = useState([])
  const [loading, setLoading] = useState(true)
  const [modal, setModal] = useState(false)
  const [editItem, setEditItem] = useState(null)
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [invoicesShown, setInvoicesShown] = useState(6)
  const [viewSlip, setViewSlip] = useState(null)
  const [filterCat, setFilterCat] = useState('all')
  const [filterMonth, setFilterMonth] = useState('all')
  const [sortBy, setSortBy] = useState('recent')
  const [products, setProducts] = useState([])
  const [linking, setLinking] = useState(null)   // the cost being connected to a subscription
  const [subs, setSubs] = useState([])   // Subscriptions, for the Software costs that paid for them
  const [gaModal, setGaModal] = useState(false)
  const [gaRows, setGaRows] = useState([{ ...EMPTY_GA_ROW }])
  const [gaForm, setGaForm] = useState({ category: 'Giveaway', description: '', expense_date: localToday() })
  const toast = useToast()
  const slip = useSlipScan()
  const [slipOver, setSlipOver] = useState(false)   // a file is being dragged over the slip box

  useEffect(() => {
    load(); loadProducts()
    supabase.from('subscriptions').select('*').order('name').then(({ data }) => setSubs(data || []))
  }, [])

  // Quiet: the list stays where it is while it refreshes
  async function load(quiet) {
    if (!quiet) setLoading(true)
    const { data } = await supabase.from('expenses').select('*').order('expense_date', { ascending: false })
    setCosts(data || [])
    setLoading(false)
  }

  async function loadProducts() {
    const { data } = await supabase.from('products').select('id, name, stock_qty, cost_price, low_stock_threshold, locations').order('name')
    setProducts(data || [])
  }

  function openAdd() { slip.clear(); setForm({ ...EMPTY, expense_date: localToday() }); setEditItem(null); setModal(true) }
  function openEdit(item) {
    slip.clear()
    const wasUsd = item.currency === 'USD' && Number(item.usd_amount) > 0
    setForm({ ...item, currency: wasUsd ? 'USD' : 'MVR', amount: wasUsd ? item.usd_amount : item.amount, fx_rate: wasUsd ? (item.fx_rate ?? '') : '', fx_mvr: '', reference: item.reference || '', slips: Array.isArray(item.slips) ? item.slips : [], paid_from: item.paid_from || 'bank',
      ad_platform: item.ad_platform || 'Meta', ad_account: item.ad_account || '', ad_payment_method: item.ad_payment_method || '', usd_credited: item.usd_credited ?? '', ad_rate: item.ad_rate ?? '' })
    setEditItem(item)
    setModal(true)
  }

  // ── Payment slip ────────────────────────────────────────────────────────────
  // Attaching the BML receipt fills the amount, date and reference off it — the
  // reference is what lets reconciliation tie this cost to the bank line.
  async function attachSlip(fileList) {
    const files = Array.from(fileList || [])
    if (!files.length) return
    setUploading(true)
    const out = await uploadImages(files, { prefix: 'cost', preset: SLIP })
      .then(rs => rs.filter(r => r.url).map(r => ({ name: r.name, type: r.type, url: r.url })))
    setUploading(false)
    if (!out.length) { toast.error('Could not read the file'); return }
    // Read every image slip on the cost — the ones attached before as well as
    // these — so a cost paid in two transfers gets the full amount.
    const earlier = (form.slips || []).filter(isImageSlip).map(x => x.url)
    setForm(p => ({ ...p, slips: [...(p.slips || []), ...out] }))
    const images = [...earlier, ...files.filter(x => (x.type || '').startsWith('image/'))]
    if (images.length) scanCostSlip(images)
  }

  function scanCostSlip(sources) {
    return slip.scanAll(sources, found => {
      let before
      setForm(p => {
        before = { amount: p.amount, expense_date: p.expense_date, reference: p.reference }
        return {
          ...p,
          amount: found.amount != null ? String(found.amount) : p.amount,
          currency: found.amount != null ? 'MVR' : p.currency,
          expense_date: found.date || p.expense_date,
          reference: found.reference || p.reference,
        }
      })
      return before
    })
  }

  async function save() {
    if (!form.description || !form.amount) return
    if (await blockedByLock(form.expense_date, { action: 'save this cost' })) return
    setSaving(true)
    // A cost paid in dollars is kept at the MVR the bank actually took: dollars × the rate charged
    const inUsd = form.currency === 'USD'
    const fx = inUsd ? (validRate(form.fx_rate) || MVR_RATE) : null
    const amountMVR = inUsd ? parseFloat(form.amount) * fx : parseFloat(form.amount)
    const payload = { description: form.description, category: form.category, amount: parseFloat(amountMVR.toFixed(2)), expense_date: form.expense_date, reference: form.reference || null, slips: form.slips || [], paid_from: form.paid_from || 'bank',
      currency: inUsd ? 'USD' : 'MVR', usd_amount: inUsd ? parseFloat(parseFloat(form.amount).toFixed(2)) : null, fx_rate: inUsd ? parseFloat(fx.toFixed(4)) : null }
    // An advertising cost is a top-up of the ad account: what it bought is kept on the same row
    const isAd = AD_CATS.includes(form.category)
    if (isAd && form.usd_credited !== '' && !(parseFloat(form.usd_credited) > 0)) { setSaving(false); toast.error('USD credited must be above zero, or empty'); return }
    Object.assign(payload, isAd ? {
      ad_platform: form.ad_platform || 'Meta', ad_account: (form.ad_account || '').trim() || null, ad_payment_method: form.ad_payment_method || null,
      usd_credited: form.usd_credited === '' ? null : parseFloat(parseFloat(form.usd_credited).toFixed(2)),
      ad_rate: form.usd_credited === '' && parseFloat(form.ad_rate) > 0 ? parseFloat(form.ad_rate) : null,
    } : (editItem && AD_CATS.includes(editItem.category) ? { ad_platform: null, ad_account: null, ad_payment_method: null, usd_credited: null, ad_rate: null } : {}))
    // Which subscription it paid for. One already in the right place keeps its period.
    const subId = form.subscription_id || null
    if (subId !== (editItem?.subscription_id || null)) {
      const s = subs.find(x => x.id === subId)
      Object.assign(payload, { subscription_id: subId, subscription_also: [], subscription_period: (s && periodPaidOn(periodsOf(s), form.expense_date)?.from) || null })
    }
    const run = pl => editItem
      ? supabase.from('expenses').update(pl).eq('id', editItem.id)
      : supabase.from('expenses').insert(pl)
    let { error } = await run(payload)
    // Older databases may not have the slip columns yet — save what they can hold
    while (error && /column .* does not exist|could not find/i.test(error.message || '')) {
      const col = (error.message.match(/'([a-z_]+)' column/i) || error.message.match(/column "?([a-z_]+)"?/i) || [])[1]
      if (!col || !(col in payload)) break
      delete payload[col]
      error = (await run(payload)).error
    }
    setSaving(false)
    if (error) { toast.error('Failed to save: ' + error.message); return }
    logAudit(editItem ? 'update' : 'create', 'expense', `${payload.category} · ${payload.description}`,
      { amount: payload.amount, expense_date: payload.expense_date, paid_from: payload.paid_from, reference: payload.reference,
        ...(inUsd ? { usd_amount: payload.usd_amount, fx_rate: payload.fx_rate } : {}),
        ...(isAd ? { ad_platform: payload.ad_platform, ad_account: payload.ad_account, ad_payment_method: payload.ad_payment_method, usd_credited: payload.usd_credited, ad_rate: payload.ad_rate } : {}) })
    toast.success(editItem ? 'Cost updated!' : 'Cost added!')
    setModal(false); load()
  }

  // Deleting a giveaway or sample: ask whether its toys go back on the shelf
  const [delAsk, setDelAsk] = useState(null)
  async function finishDelete(put) {
    const { id, row, back } = delAsk
    setDelAsk(null)
    const { data: gone, error } = await supabase.from('expenses').delete().eq('id', id).select('id')
    if (error) { toast.error('Could not delete: ' + error.message); return }
    // Already deleted by somebody else, who was asked about the toys then
    if (!gone?.length) { toast.info('This cost is already deleted'); load(); loadProducts(); return }
    logAudit('delete', 'expense', `${row?.category || 'Cost'} · ${row?.description || id}`, { amount: Number(row?.amount || 0), expense_date: row?.expense_date })
    if (put) {
      const moved = await adjustStock(back.id, back.qty, back.place)
      if (moved) {
        logAudit('stock', 'product', `${back.name} +${back.qty} back in stock (${row.category} entry deleted)`, { qty: back.qty, place: back.place || null })
        toast.success(`Deleted — ${back.qty} × ${back.name} back in stock`)
      }
    } else toast.success('Deleted — stock left as it is')
    load(); loadProducts()
  }

  async function del(id) {
    const row = costs.find(c => c.id === id)
    if (await blockedByLock(row?.expense_date, { action: 'delete this cost' })) return
    // A giveaway or sample took toys off the shelf: deleting it puts them back.
    // Entries from before this was remembered are matched by their wording
    // ("Giveaway: <product> ×2") and only when one product has exactly that name.
    let back = null
    if (GIVEAWAY_CATEGORIES.includes(row?.category)) {
      if (row.product_id && row.qty > 0) {
        back = { id: row.product_id, qty: row.qty, place: row.stock_place, name: products.find(p => p.id === row.product_id)?.name || 'the product' }
      } else {
        const m = String(row.description || '').match(/^[^:]+:\s*(.+?)\s*×(\d+)/)
        const hits = m ? products.filter(p => p.name.trim().toLowerCase() === m[1].trim().toLowerCase()) : []
        if (hits.length === 1) back = { id: hits[0].id, qty: parseInt(m[2]), place: null, name: hits[0].name }
      }
    }
    if (back) { setDelAsk({ id, row, back }); return }
    if (!window.confirm('Delete this cost?')) return
    const { error } = await supabase.from('expenses').delete().eq('id', id)
    if (error) { toast.error('Could not delete: ' + error.message); return }
    logAudit('delete', 'expense', `${row?.category || 'Cost'} · ${row?.description || id}`, { amount: Number(row?.amount || 0), expense_date: row?.expense_date })
    toast.success('Deleted'); load()
  }

  const f = k => e => setForm(p => ({ ...p, [k]: e.target.value }))

  // ── Give away products: log the cost AND deduct the stock ────────────────────
  function openGiveaway() {
    setGaRows([{ ...EMPTY_GA_ROW }])
    setGaForm({ category: 'Giveaway', description: '', expense_date: localToday() })
    setGaModal(true)
  }

  function setGaRow(idx, patch) {
    setGaRows(rows => rows.map((r, i) => i === idx ? { ...r, ...patch } : r))
  }

  function pickGaProduct(idx, productId) {
    const prod = products.find(p => p.id === productId)
    // default the unit cost to the product's cost price, still editable
    // and the shelf it comes off: the only one, or the one holding most
    const where = cleanSplit(prod?.locations).sort((a, b) => b.qty - a.qty)
    setGaRow(idx, { product_id: productId, unit_cost: prod ? Number(prod.cost_price || 0) : '', place: where[0]?.place || '' })
  }

  const gaValidRows = gaRows.filter(r => r.product_id && parseInt(r.qty) > 0)
  const gaTotal = gaValidRows.reduce((s, r) => s + parseInt(r.qty) * (parseFloat(r.unit_cost) || 0), 0)

  async function saveGiveaway() {
    if (!gaValidRows.length) { toast.error('Pick at least one product'); return }
    setSaving(true)
    const missed = []
    for (const r of gaValidRows) {
      const prod = products.find(p => p.id === r.product_id)
      const qty = parseInt(r.qty)
      const unitCost = parseFloat(r.unit_cost) || 0
      const desc = `${gaForm.category}: ${prod?.name || 'Product'} ×${qty}${gaForm.description ? ` — ${gaForm.description}` : ''}`
      // What left, and from which shelf, so deleting this entry can put it back
      const { data: saved, error } = await supabase.from('expenses').insert({
        description: desc, category: gaForm.category,
        amount: +(qty * unitCost).toFixed(2), expense_date: gaForm.expense_date,
        product_id: r.product_id, qty, stock_place: r.place || null,
      }).select().single()
      if (error) {
        // The ones above are saved: only what is left stays in the form
        setGaRows(gaValidRows.slice(gaValidRows.indexOf(r)))
        setSaving(false); toast.error(`${prod?.name || 'This product'} was not saved: ${error.message}`); load(); loadProducts(); return
      }
      // In one statement, so a giveaway and a dispatch at the same moment cannot
      // erase one another.
      const moved = await adjustStock(r.product_id, -qty, r.place)
      if (!moved) {
        missed.push(prod?.name || 'a product')
        // Nothing left the stock, so there is nothing for a delete to put back
        if (saved?.id) await supabase.from('expenses').update({ product_id: null, qty: null, stock_place: null }).eq('id', saved.id)
        continue
      }
      announceStock(moved, -1, toast)
      logAudit('stock', 'product', `${prod?.name || r.product_id} −${qty} given away (${gaForm.category})${r.place ? ` from ${r.place}` : ''}`, { qty, unit_cost: unitCost, place: r.place || null, reason: gaForm.description || null })
    }
    setSaving(false)
    if (missed.length) toast.error(`Cost logged, but the stock did NOT change for ${missed.join(', ')} — correct it in Inventory`)
    else toast.success('Giveaway logged — cost added & inventory updated!')
    setGaModal(false)
    load(); loadProducts()
  }

  const months = [...new Set(costs.map(c => c.expense_date?.slice(0, 7)).filter(Boolean))].sort().reverse()
  const filtered = costs.filter(c => {
    const catOk = filterCat === 'all' || c.category === filterCat
    const monthOk = filterMonth === 'all' || c.expense_date?.startsWith(filterMonth)
    return catOk && monthOk
  })
  // Most recent: latest date first, and among one day's costs the last one
  // entered on top. Recently added: in the order they were typed in.
  const byCreated = (a, b) => (b.created_at || '').localeCompare(a.created_at || '')
  filtered.sort({
    recent: (a, b) => (b.expense_date || '').localeCompare(a.expense_date || '') || byCreated(a, b),
    added: byCreated,
    oldest: (a, b) => (a.expense_date || '').localeCompare(b.expense_date || '') || -byCreated(a, b),
    amount: (a, b) => Number(b.amount || 0) - Number(a.amount || 0),
  }[sortBy])

  const total = filtered.reduce((s, c) => s + Number(c.amount || 0), 0)

  // Costs that came from an order, gathered under their invoice. An order's
  // delivery, wrapping and anything else are written here as they are added, so
  // this is what each one actually cost to fulfil.
  const byInvoice = (() => {
    const m = new Map()
    filtered.forEach(c => {
      const inv = (c.reference || '').trim()
      if (!inv || !/^INV|^[A-Z]{2,5}-\d/.test(inv)) return
      if (!m.has(inv)) m.set(inv, { inv, rows: [], total: 0 })
      const g = m.get(inv); g.rows.push(c); g.total += Number(c.amount || 0)
    })
    return [...m.values()].sort((a, b) => (b.rows[0]?.expense_date || '').localeCompare(a.rows[0]?.expense_date || ''))
  })()
  const thisMonth = localMonth()
  const thisMonthTotal = costs.filter(c => c.expense_date?.startsWith(thisMonth)).reduce((s, c) => s + Number(c.amount || 0), 0)

  // Of the month being looked at. Not of the chosen category: that is one bar.
  const inMonth = costs.filter(c => filterMonth === 'all' || c.expense_date?.startsWith(filterMonth))
  const monthTotal = inMonth.reduce((s, c) => s + Number(c.amount || 0), 0)
  const byCat = {}
  inMonth.forEach(c => { byCat[c.category] = (byCat[c.category] || 0) + Number(c.amount || 0) })
  const topCat = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0]

  const formRate = form.currency === 'USD' ? (validRate(form.fx_rate) || MVR_RATE) : MVR_RATE
  const previewMVR = form.currency === 'USD' ? (parseFloat(form.amount || 0) * formRate).toFixed(2) : parseFloat(form.amount || 0).toFixed(2)
  const previewUSD = form.currency === 'MVR' ? (parseFloat(form.amount || 0) / MVR_RATE).toFixed(2) : parseFloat(form.amount || 0).toFixed(2)

  const columns = [
    { key: 'expense_date', label: 'Date', render: r => <span style={{ color: '#888', fontSize: 12 }}>{r.expense_date}</span> },
    { key: 'description', label: 'Description', render: r => (
      <span style={{ fontWeight: 500 }}>
        {r.description}
        {(r.category === 'Software' || r.subscription_id) && (() => {
          const s = subs.find(x => x.id === r.subscription_id)
          const n = 1 + (r.subscription_also?.length || 0)
          return (
            <span style={{ display: 'block', marginTop: 5 }}>
              <button type="button" className={`cm-sub${s ? ' on' : ''}`} onClick={() => setLinking(r)} title={s ? 'Subscription it paid for. Press to change' : undefined}>
                <Link2 size={13} aria-hidden="true" style={{ flexShrink: 0 }} /> {s ? <>{s.name}{n > 1 && ` · ${n} ${s.months === 1 ? 'months' : s.months === 12 ? 'years' : 'periods'}`}</> : 'Connect subscription'}
              </button>
            </span>
          )
        })()}
        {AD_CATS.includes(r.category) && (
          <span style={{ display: 'block', marginTop: 3, fontSize: 11.5, fontWeight: 500 }}>
            <button onClick={() => viewInAds(r.id)} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: 11.5, fontWeight: 700, color: '#b8740a' }}>View in Ads & Campaigns →</button>
            {(() => { const t = topupInfo(r); return <span style={{ marginLeft: 8, color: t.rate ? '#a9a094' : '#e6940a' }}>{t.rate ? `${Number(r.usd_credited) > 0 ? `$${Number(r.usd_credited).toFixed(2)} · ` : ''}${rateText(t.rate)}` : 'Rate not set'}</span> })()}
          </span>
        )}
        {r.reference && /^INV|^[A-Z]{2,5}-\d/.test(r.reference) && (
          <span title="Came from this order" style={{ marginLeft: 7, fontSize: 10.5, fontWeight: 700, color: '#8a6a2a', background: '#fff5e2', border: '1px solid #f0e2c8', borderRadius: 6, padding: '1px 6px', whiteSpace: 'nowrap' }}>{r.reference}</span>
        )}
      </span>
    ) },
    { key: 'category', label: 'Category', render: r => <Badge color={CAT_COLORS[r.category] || 'gray'}><CatLabel value={r.category} size={11} /></Badge> },
    { key: 'amount', label: 'Amount (MVR)', render: r => (
      <span style={{ fontWeight: 600, color: '#E24B4A' }}>
        MVR {Number(r.amount).toFixed(2)}
        {r.currency === 'USD' && Number(r.usd_amount) > 0 && <span style={{ display: 'block', fontSize: 11, fontWeight: 500, color: '#a9a094' }}>${Number(r.usd_amount).toFixed(2)} at {Number(r.fx_rate || (r.amount / r.usd_amount)).toFixed(2)}</span>}
      </span>
    ) },
    { key: 'amount_usd', label: 'Approx USD', render: r => <span style={{ color: '#aaa', fontSize: 12 }}>≈ ${(Number(r.amount) / MVR_RATE).toFixed(2)}</span> },
    { key: 'actions', label: '', render: r => (
      <div style={{ display: 'flex', gap: 6 }}>
        <Button variant="ghost" size="sm" onClick={() => openEdit(r)}><Edit2 size={13} /></Button>
        <Button variant="danger" size="sm" onClick={() => del(r.id)}><Trash2 size={13} /></Button>
      </div>
    )},
  ]

  return (
    <div>
      <style>{`
        .cm-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-bottom: 24px; }
        .cm-split { display: grid; grid-template-columns: 2fr 1fr; gap: 20px; }
        @media (max-width: 768px) { .cm-grid { grid-template-columns: repeat(2, minmax(0,1fr))!important; } .cm-split { grid-template-columns: minmax(0,1fr)!important; } }
        .cm-sub { display:inline-flex; align-items:center; gap:6px; min-height:32px; padding:4px 11px; border:1px solid #ddd7cc; border-radius:10px; background:#fff; color:#0d1b2a; font-family:inherit; font-size:12px; font-weight:500; line-height:1.35; text-align:left; cursor:pointer; }
        .cm-sub:hover { background:#fff0d2; border-color:#FFA500; }
        .cm-sub.on { background:#E1F5EE; border-color:#bfe6d8; color:#0f5f46; }
        .cm-sub.on:hover { border-color:#1D9E75; }
        /* On a phone two figures side by side are unreadable — stack them */
        @media (max-width: 520px) { .cm-grid { grid-template-columns: minmax(0,1fr)!important; } }
      `}</style>

      <PageHeader title="Cost Management" subtitle="Track all business costs — giveaways, ads, samples, operations"
        action={
          <div style={{ display: 'flex', gap: 8 }}>
            <Button variant="ghost" onClick={openGiveaway} style={{ border: '1px solid #e0e0e0' }}><Gift size={15} /> Give away products</Button>
            <Button onClick={openAdd}><Plus size={15} /> Add cost</Button>
          </div>
        } />

      {/* Summary */}
      <div className="cm-grid">
        <div style={{ background: '#fff', borderRadius: 14, padding: '18px 20px', border: '1px solid #eee' }}>
          <div style={{ fontSize: 11, color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6 }}>Total costs</div>
          <div style={{ fontSize: 26, fontWeight: 700, color: '#E24B4A' }}>MVR {total.toFixed(2)}</div>
          <div style={{ fontSize: 11, color: '#aaa', marginTop: 3 }}>{filtered.length} entries · ≈ ${(total / MVR_RATE).toFixed(2)}</div>
        </div>
        <div style={{ background: '#fff', borderRadius: 14, padding: '18px 20px', border: '1px solid #eee' }}>
          <div style={{ fontSize: 11, color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6 }}>This month</div>
          <div style={{ fontSize: 26, fontWeight: 700, color: '#FFA500' }}>MVR {thisMonthTotal.toFixed(2)}</div>
          <div style={{ fontSize: 11, color: '#aaa', marginTop: 3 }}>{new Date().toLocaleDateString('en', { month: 'long', year: 'numeric' })}</div>
        </div>
        <div style={{ background: '#fff', borderRadius: 14, padding: '18px 20px', border: '1px solid #eee' }}>
          <div style={{ fontSize: 11, color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6 }}>Top category</div>
          <div style={{ fontSize: 18, fontWeight: 700, color: '#0d1b2a' }}>{topCat ? <CatLabel value={topCat[0]} size={16} color="#FFA500" /> : '—'}</div>
          <div style={{ fontSize: 11, color: '#aaa', marginTop: 3 }}>{topCat ? `MVR ${topCat[1].toFixed(2)}` : 'No data yet'}</div>
        </div>
      </div>

      <div className="cm-split">
        <Card>
          {/* Filters */}
          <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' }}>
            <Filter size={15} color="#bbb" style={{ flexShrink: 0 }} />
            <select value={filterCat} onChange={e => setFilterCat(e.target.value)}
              style={{ padding: '7px 12px', border: '1px solid #e0e0e0', borderRadius: 9, fontSize: 13, fontFamily: 'inherit', color: '#0d1b2a', background: '#fff', cursor: 'pointer', outline: 'none' }}>
              <option value="all">All categories</option>
              {COST_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
            <select value={filterMonth} onChange={e => setFilterMonth(e.target.value)}
              style={{ padding: '7px 12px', border: '1px solid #e0e0e0', borderRadius: 9, fontSize: 13, fontFamily: 'inherit', color: '#0d1b2a', background: '#fff', cursor: 'pointer', outline: 'none' }}>
              <option value="all">All months</option>
              {months.map(m => <option key={m} value={m}>{new Date(m + '-01').toLocaleDateString('en', { month: 'long', year: 'numeric' })}</option>)}
            </select>
            <select value={sortBy} onChange={e => setSortBy(e.target.value)} title="Sort"
              style={{ padding: '7px 12px', border: '1px solid #e0e0e0', borderRadius: 9, fontSize: 13, fontFamily: 'inherit', color: '#0d1b2a', background: '#fff', cursor: 'pointer', outline: 'none' }}>
              <option value="recent">Most recent</option>
              <option value="added">Recently added</option>
              <option value="oldest">Oldest first</option>
              <option value="amount">Highest amount</option>
            </select>
            {(filterCat !== 'all' || filterMonth !== 'all' || sortBy !== 'recent') && (
              <Button variant="ghost" size="sm" onClick={() => { setFilterCat('all'); setFilterMonth('all'); setSortBy('recent') }}>Clear</Button>
            )}
          </div>
          {/* What each order cost to fulfil — its delivery, wrapping and the rest,
              gathered under the invoice they were added to */}
          {byInvoice.length > 0 && (
            <div style={{ marginBottom: 16, border: '1px solid #f0ece4', borderRadius: 11, overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 13px', background: '#fffdf6', borderBottom: '1px solid #f4ead8' }}>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: '#0d1b2a' }}>Costs that came from orders</span>
                <span style={{ fontSize: 11.5, color: '#a9a094' }}>{byInvoice.length} order{byInvoice.length === 1 ? '' : 's'} · MVR {byInvoice.reduce((t, g) => t + g.total, 0).toFixed(2)}</span>
              </div>
              {byInvoice.slice(0, invoicesShown).map(g => (
                <div key={g.inv} style={{ padding: '9px 13px', borderTop: '1px solid #f7f4ee' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 700, color: '#8a6a2a' }}>{g.inv}</span>
                    <span style={{ fontSize: 13, fontWeight: 800, color: '#E24B4A' }}>MVR {g.total.toFixed(2)}</span>
                  </div>
                  <div style={{ fontSize: 11.5, color: '#aaa', marginTop: 3 }}>
                    {g.rows.map(r => `${r.description.split(' — ')[0]} ${Number(r.amount).toFixed(2)}`).join(' · ')}
                  </div>
                </div>
              ))}
              {byInvoice.length > invoicesShown && (
                <button onClick={() => setInvoicesShown(n => n + 10)}
                  style={{ width: '100%', padding: '9px 0', background: '#fff', border: 'none', borderTop: '1px solid #f7f4ee', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, fontWeight: 700, color: '#b8740a' }}>
                  Show {Math.min(10, byInvoice.length - invoicesShown)} more
                </button>
              )}
            </div>
          )}
          {loading ? <Spinner /> : <Table columns={columns} data={filtered} emptyMessage="No costs yet. Add your first cost above." />}
        </Card>

        {/* Category breakdown */}
        <Card>
          <h3 style={{ fontSize: 14, fontWeight: 600, color: '#0d1b2a', marginBottom: 16, display: 'flex', alignItems: 'center', gap: 7 }}><PieChart size={15} color="#FFA500" /> By category</h3>
          {Object.keys(byCat).length === 0 ? <p style={{ color: '#aaa', fontSize: 13 }}>No data yet.</p>
            : Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([cat, amt]) => {
              const pct = monthTotal > 0 ? (amt / monthTotal * 100).toFixed(0) : 0
              return (
                <div key={cat} style={{ marginBottom: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 5 }}>
                    <span style={{ fontWeight: 500, color: '#0d1b2a' }}><CatLabel value={cat} size={13} color="#888" /></span>
                    <span style={{ color: '#E24B4A', fontWeight: 600 }}>MVR {amt.toFixed(2)}</span>
                  </div>
                  <div style={{ height: 6, background: '#f0f0f0', borderRadius: 3, overflow: 'hidden' }}>
                    <div style={{ width: `${pct}%`, height: '100%', background: '#FFA500', borderRadius: 3, transition: 'width 0.4s ease' }} />
                  </div>
                  <div style={{ fontSize: 11, color: '#aaa', marginTop: 3 }}>{pct}% · ≈ ${(amt / MVR_RATE).toFixed(2)}</div>
                </div>
              )
            })}
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #eee', fontSize: 11, color: '#aaa', textAlign: 'center' }}>Rate: 1 USD = {MVR_RATE} MVR</div>
        </Card>
      </div>

      {modal && (
        <Modal title={editItem ? 'Edit cost' : 'Add cost'} subtitle={editItem ? 'Update this expense entry' : 'Log a new business expense'} onClose={() => setModal(false)} width={980} noBackdropClose stickyHead tint
          footer={
            <div className="fk-foot">
              <span className="info">{!form.description || !form.amount
                ? `Add ${[!form.description && 'a description', !form.amount && 'an amount'].filter(Boolean).join(' and ')} to save`
                : parseFloat(form.amount) > 0 ? <><b>MVR {previewMVR}</b> or <b>${previewUSD}</b></> : ''}</span>
              <button type="button" className="ghost" onClick={() => setModal(false)}>Cancel</button>
              <button type="button" onClick={save} disabled={saving || !form.description || !form.amount}>{saving ? 'Saving…' : editItem ? 'Save changes' : 'Add cost'}</button>
            </div>
          }>
          <div className="fk">
          <FormStyles />
          <SlipNote ocr={slip.ocr} onDismiss={slip.clear}
            onUndo={() => slip.undo(before => setForm(p => ({ ...p, ...before })))} />
          <div className="fk-cols side-left">
          {/* The slip comes first: it fills in the amount, date and reference */}
          <div className="fk-col fk-stick">
            <Section title="Payment slip">
              {(form.slips || []).length > 0 && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: 8, marginBottom: 8 }}>
                  {form.slips.map((sl, i) => (
                    <div key={i} className="fk-photo">
                      <button type="button" title={sl.name} aria-label={`View ${sl.name || 'slip'}`} onClick={() => setViewSlip(sl)}
                        style={{ width: '100%', height: '100%', padding: 0, border: 0, background: 'none', cursor: 'pointer' }}>
                        {(sl.type || '').startsWith('image/')
                          ? <img src={sl.url} alt="" style={{ objectFit: 'cover' }} />
                          : <span className="fk-note" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}><FileText size={24} />PDF</span>}
                      </button>
                      <button type="button" className="x" aria-label="Remove slip" onClick={() => setForm(p => ({ ...p, slips: p.slips.filter((_, j) => j !== i) }))}><X size={14} /></button>
                    </div>
                  ))}
                </div>
              )}
              <label className={`fk-drop${slipOver ? ' over' : ''}`} style={{ minHeight: (form.slips || []).length ? 84 : 180 }}
                onDragOver={e => { e.preventDefault(); setSlipOver(true) }} onDragLeave={() => setSlipOver(false)}
                onDrop={e => { e.preventDefault(); setSlipOver(false); attachSlip(Array.from(e.dataTransfer.files).filter(x => /^image\/|\/pdf$/.test(x.type))) }}>
                <Paperclip size={(form.slips || []).length ? 20 : 26} color="#8a5600" aria-hidden="true" />
                <span style={{ fontWeight: 600, color: '#0d1b2a' }}>{uploading ? 'Uploading…' : (form.slips || []).length ? 'Attach another slip' : 'Attach BML slip'}</span>
                {!(form.slips || []).length && <span className="fk-note">Drop it here or click to choose. Photo or PDF.</span>}
                <input type="file" accept="image/*,application/pdf" multiple onChange={e => { attachSlip(e.target.files); e.target.value = '' }} />
              </label>
              {(form.slips || []).some(isImageSlip) && (
                <div style={{ marginTop: 10 }}>
                  <RescanButton busy={slip.ocr?.busy} label={form.slips.filter(isImageSlip).length > 1 ? 'Read attached slips' : undefined} onClick={() => {
                    const urls = (form.slips || []).filter(isImageSlip).map(x => x.url)
                    if (urls.length) scanCostSlip(urls)
                  }} />
                </div>
              )}
              <div className="fk-note" style={{ marginTop: 10 }}>A photo of the slip fills in the amount, date and reference for you.</div>
            </Section>
          </div>

          <div className="fk-col">
            <Section title="What was it for?">
              <div className="fk-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))' }}>
                <div className="wide"><Input label="Description *" value={form.description} onChange={f('description')} placeholder="e.g. Instagram giveaway for June" /></div>
                <Select label="Category *" value={form.category} onChange={f('category')} options={COST_CATEGORIES.map(c => ({ value: c.value, label: c.label }))} />
                <Input label="Date" type="date" value={form.expense_date} onChange={f('expense_date')} />
              </div>
              {subs.length > 0 && (form.category === 'Software' || form.subscription_id) && (
                <Select label="Subscription it paid for" value={form.subscription_id || ''} onChange={f('subscription_id')} style={{ marginTop: 14 }}
                  options={[{ value: '', label: 'None' }, ...subs.map(s => ({ value: s.id, label: s.name }))]} />
              )}
              <div role="group" aria-label="Quick select a category" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
                {['Meta Ads', 'Promotions', 'Sponsorship', 'Delivery', 'Packaging', 'Shipping'].map(cat => (
                  <button key={cat} type="button" className={`fk-btn${form.category === cat ? ' on' : ''}`} aria-pressed={form.category === cat} onClick={() => setForm(p => ({ ...p, category: cat }))}>
                    <CatLabel value={cat} size={14} />
                  </button>
                ))}
              </div>
            </Section>

            <Section title="Payment">
              <label htmlFor="cost-amount" style={{ display: 'block', marginBottom: 5 }}>Amount *</label>
              <div className="fk-line">
                <Segmented label="Currency" value={form.currency} onChange={k => setForm(p => ({ ...p, currency: k }))} options={[['MVR', 'MVR'], ['USD', 'USD']]} />
                <input id="cost-amount" type="number" step="0.01" min="0" value={form.amount} placeholder="0.00" style={{ minWidth: 0 }}
                  onChange={e => { const v = e.target.value; setForm(p => {
                    const u = parseFloat(v), m = parseFloat(p.fx_mvr)
                    return { ...p, amount: v, ...(p.currency === 'USD' && m > 0 && u > 0 ? { fx_rate: String(+(m / u).toFixed(4)) } : {}) }
                  }) }} />
              </div>
              {form.currency === 'USD' && (() => {
                const usdAmt = parseFloat(form.amount) || 0
                return (
                  <div style={{ marginTop: 14, padding: 16, borderRadius: 14, background: '#f8f7f4' }}>
                    <div className="fk-grid" style={{ alignItems: 'end' }}>
                      <Input label="Rate the bank charged (MVR per $)" type="number" step="0.0001" min="0" value={form.fx_rate} placeholder={String(MVR_RATE)}
                        onChange={e => setForm(p => ({ ...p, fx_rate: e.target.value, fx_mvr: '' }))} />
                      <Input label="Or the MVR that left the bank" type="number" step="0.01" min="0" placeholder={(usdAmt * formRate).toFixed(2)}
                        value={form.fx_mvr ? form.fx_mvr : (form.fx_rate !== '' && usdAmt > 0 ? (usdAmt * (parseFloat(form.fx_rate) || 0)).toFixed(2) : '')}
                        onChange={e => { const t = e.target.value; const m = parseFloat(t); setForm(p => ({ ...p, fx_mvr: t, fx_rate: usdAmt > 0 && m > 0 ? String(+(m / usdAmt).toFixed(4)) : '' })) }} />
                    </div>
                    <div className="fk-note" style={{ marginTop: 8 }}>Use your statement, so the books show what really came out. Left empty, your rate of {MVR_RATE} is used.</div>
                  </div>
                )
              })()}
              {parseFloat(form.amount) > 0 && (
                <div className="fk-stats">
                  <div>In MVR<b>MVR {previewMVR}</b></div>
                  <div>In USD<b>${previewUSD}</b></div>
                </div>
              )}

              {/* Which pot it came out of — cash costs reduce the drawer, not the bank */}
              <div style={{ marginTop: 16 }}>
                <div style={{ fontSize: 13, fontWeight: 500, color: '#4a443b', marginBottom: 5 }}>Paid from</div>
                <Segmented fill label="Paid from" value={form.paid_from} onChange={k => setForm(p => ({ ...p, paid_from: k }))} options={[['bank', 'Bank', Landmark], ['cash', 'Cash in hand', Wallet]]} />
                {form.paid_from === 'cash' && (
                  <div className="fk-note" style={{ marginTop: 8 }}>Comes out of the drawer, so it never appears on your bank statement and won't need explaining when you reconcile.</div>
                )}
              </div>
              <Input label="Reference / transaction no." value={form.reference} onChange={f('reference')}
                placeholder="On the slip. Used to match the bank statement" style={{ marginTop: 16 }} />
            </Section>

            {/* An advertising cost is a top-up of the ad account */}
            {AD_CATS.includes(form.category) && (() => {
              const amt = form.currency === 'USD' ? parseFloat(form.amount || 0) * formRate : parseFloat(form.amount || 0)
              const t = topupInfo({ amount: amt, usd_credited: form.usd_credited, ad_rate: form.usd_credited === '' ? form.ad_rate : '' })
              return (
                <Section title="Ad top-up">
                  <div className="fk-note" style={{ marginBottom: 14 }}>Shown in Ads & Campaigns, where campaigns draw from it.</div>
                  <div className="fk-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))' }}>
                    <Select label="Platform" value={form.ad_platform} onChange={f('ad_platform')} options={PLATFORMS} />
                    <Input label="Ad account" value={form.ad_account} onChange={f('ad_account')} placeholder="e.g. Current account" />
                    <Select label="Payment method" value={form.ad_payment_method} onChange={f('ad_payment_method')} options={[{ value: '', label: 'Not set' }, ...PAY_METHODS]} />
                  </div>
                  <div className="fk-grid" style={{ marginTop: 14 }}>
                    <Input label="USD credited" type="number" step="0.01" min="0" value={form.usd_credited} onChange={f('usd_credited')} placeholder="What Meta added" />
                    {form.usd_credited !== ''
                      ? <Input label="Rate (MVR per $)" value={t.rate ? t.rate.toFixed(4) : ''} readOnly />
                      : <Input label="Rate (MVR per $), type it" type="number" step="0.0001" min="0" value={form.ad_rate} onChange={f('ad_rate')} placeholder="Rate not set" />}
                  </div>
                  <div className={t.rateSet ? 'fk-good' : 'fk-note'} style={{ marginTop: 10 }}>
                    {t.rateSet ? `MVR ${amt.toFixed(2)} ÷ $${parseFloat(form.usd_credited).toFixed(2)} = ${rateText(t.rate)}` : t.rate ? 'Rate typed by hand' : 'Rate not set. Fill in USD credited when you know it.'}
                  </div>
                </Section>
              )
            })()}
          </div>
          </div>
          </div>
        </Modal>
      )}
      {gaModal && (
        <Modal title="Give away products" subtitle="Logs the cost here and deducts the stock from Inventory" onClose={() => setGaModal(false)}>
          <FormRow>
            <Select label="Reason *" value={gaForm.category} onChange={e => setGaForm(p => ({ ...p, category: e.target.value }))}
              options={GIVEAWAY_CATEGORIES.map(c => ({ value: c, label: c }))} />
            <Input label="Date" type="date" value={gaForm.expense_date} onChange={e => setGaForm(p => ({ ...p, expense_date: e.target.value }))} />
          </FormRow>
          <FormRow>
            <Input label="Note / recipient" value={gaForm.description} onChange={e => setGaForm(p => ({ ...p, description: e.target.value }))}
              placeholder="e.g. Instagram June giveaway winner" style={{ gridColumn: 'span 2' }} />
          </FormRow>

          <div style={{ fontSize: 12, color: '#666', fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 8 }}>Products *</div>
          {gaRows.map((r, idx) => {
            const prod = products.find(p => p.id === r.product_id)
            const qty = parseInt(r.qty) || 0
            const short = prod && qty > (Number(prod.stock_qty) || 0)
            return (
              <div key={idx} style={{ marginBottom: 10 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                  <Select label={idx === 0 ? 'Product' : undefined} value={r.product_id} onChange={e => pickGaProduct(idx, e.target.value)}
                    options={[{ value: '', label: 'Select a product…' }, ...products.map(p => ({ value: p.id, label: `${p.name} (${p.stock_qty ?? 0} in stock)` }))]}
                    style={{ flex: 1, minWidth: 0 }} />
                  <Input label={idx === 0 ? 'Qty' : undefined} type="number" min="1" value={r.qty}
                    onChange={e => setGaRow(idx, { qty: e.target.value })} style={{ width: 70, flexShrink: 0 }} />
                  <Input label={idx === 0 ? 'Unit cost' : undefined} type="number" step="0.01" min="0" value={r.unit_cost}
                    onChange={e => setGaRow(idx, { unit_cost: e.target.value })} style={{ width: 100, flexShrink: 0 }} />
                  {gaRows.length > 1 && (
                    <Button variant="ghost" onClick={() => setGaRows(rows => rows.filter((_, i) => i !== idx))} style={{ flexShrink: 0, padding: '10px 10px' }}>
                      <Trash2 size={14} color="#E24B4A" />
                    </Button>
                  )}
                </div>
                {prod && cleanSplit(prod.locations).length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, fontSize: 12, color: '#666' }}>
                    Taken from
                    <select value={r.place} onChange={e => setGaRow(idx, { place: e.target.value })}
                      style={{ border: '1px solid #e0e0e0', borderRadius: 8, padding: '5px 8px', fontSize: 12, fontFamily: 'inherit' }}>
                      {cleanSplit(prod.locations).map(w => <option key={w.place} value={w.place}>{w.place} ({w.qty} there)</option>)}
                      <option value="">Not sure</option>
                    </select>
                  </div>
                )}
                {short && (
                  <div style={{ fontSize: 11, color: '#E24B4A', marginTop: 4 }}>
                    ⚠️ Only {prod.stock_qty ?? 0} in stock — this will take the stock below zero
                  </div>
                )}
              </div>
            )
          })}
          <Button variant="ghost" size="sm" onClick={() => setGaRows(rows => [...rows, { ...EMPTY_GA_ROW }])} style={{ marginBottom: 16 }}>
            <Plus size={13} /> Add another product
          </Button>

          {gaValidRows.length > 0 && (
            <div style={{ background: '#f8f7f4', borderRadius: 10, padding: '12px 16px', marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 13, color: '#666' }}>
                {gaValidRows.reduce((s, r) => s + parseInt(r.qty), 0)} item(s) will be deducted from inventory
              </span>
              <span style={{ fontSize: 17, fontWeight: 700, color: '#E24B4A' }}>MVR {gaTotal.toFixed(2)}</span>
            </div>
          )}

          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <Button variant="ghost" onClick={() => setGaModal(false)}>Cancel</Button>
            <Button onClick={saveGiveaway} disabled={saving || !gaValidRows.length}>
              {saving ? 'Saving…' : <><Gift size={14} /> Give away & log cost</>}
            </Button>
          </div>
        </Modal>
      )}
      {delAsk && (
        <Modal title="Delete this entry?" onClose={() => setDelAsk(null)}>
          <p style={{ fontSize: 14, color: '#333', margin: '0 0 6px' }}>{delAsk.row.description}</p>
          <p style={{ fontSize: 13, color: '#666', margin: '0 0 18px' }}>
            This took <b>{delAsk.back.qty} × {delAsk.back.name}</b> out of stock{delAsk.back.place ? <> (from <b>{delAsk.back.place}</b>)</> : ''}.
            If it was logged by mistake, put it back. If the toy really did leave, keep the stock as it is.
          </p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <Button variant="ghost" onClick={() => setDelAsk(null)}>Cancel</Button>
            <Button variant="ghost" onClick={() => finishDelete(false)} style={{ border: '1px solid #e0e0e0' }}>Delete, keep stock as is</Button>
            <Button onClick={() => finishDelete(true)}>Delete & put {delAsk.back.qty} back in stock</Button>
          </div>
        </Modal>
      )}
      {/* slip lightbox */}
      {linking && (
        <ConnectCost cost={linking} subs={subs} costs={costs} toast={toast} onClose={() => setLinking(null)} onChanged={() => load(true)} onOpenSubs={() => openPage('subscriptions')} />
      )}

      {viewSlip && (
        <div onClick={() => setViewSlip(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(13,27,42,0.82)', zIndex: 3000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          {(viewSlip.type || '').startsWith('image/')
            ? <img src={viewSlip.url} alt={viewSlip.name} style={{ maxWidth: '92%', maxHeight: '92%', borderRadius: 10 }} />
            : <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: 12, padding: 26, textAlign: 'center' }}>
                <FileText size={34} color="#bbb" style={{ marginBottom: 10 }} />
                <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 12 }}>{viewSlip.name}</div>
                <a href={viewSlip.url} target="_blank" rel="noreferrer" style={{ color: '#FFA500', fontWeight: 700, fontSize: 13 }}>Open document</a>
              </div>}
        </div>
      )}

      <Toasts toasts={toast.toasts} />
    </div>
  )
}
