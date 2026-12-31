import React, { useEffect, useState, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { uploadImage, uploadImages, SLIP, savingLabel } from '../lib/uploadImage'
import { localToday, toLocalISO } from '../lib/dates'
import { logAudit } from '../lib/audit'
import { blockedByLock } from '../lib/periodLock'
import { PageHeader, Card, Button, Input, Select, Modal, Spinner, FormRow, useToast, Toasts, Badge } from '../components/UI'
import { Plus, Trash2, Package, Truck, X, Info, AlertTriangle, CreditCard, Wallet, Paperclip, Eye, Pencil, LayoutGrid, List, ChevronDown, Calculator, Printer, ArrowLeft } from 'lucide-react'
import { restockPredictions } from '../lib/insights'
import { SlipNote, RescanButton, useSlipScan } from '../components/SlipScan'
import { adjustStock } from '../lib/stock'
import { reserveBatchNumbers } from '../lib/batchNo'
import { buildLabels, printLabelSheet } from '../lib/labelSheet'
import { syncAnalysisForBatch, deleteOrderLines, batchIdsOf } from '../lib/orderSync'

const AVATAR_COLORS = ['#7F77DD', '#1D9E75', '#FFA500', '#378ADD', '#E24B4A', '#0F6E56']
function avatarColor(name = '') {
  let h = 0
  for (let i = 0; i < name.length; i++) h = name.charCodeAt(i) + ((h << 5) - h)
  return AVATAR_COLORS[Math.abs(h) % AVATAR_COLORS.length]
}
function Avatar({ name, size = 30 }) {
  const color = avatarColor(name)
  return (
    <div style={{
      width: size, height: size, borderRadius: size > 24 ? 8 : 6, background: color + '18', color,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: size > 24 ? 13 : 11, fontWeight: 600, flexShrink: 0,
    }}>{(name || '?').charAt(0).toUpperCase()}</div>
  )
}

const COST_TYPES = ['Transaction charge', 'Local delivery', 'Shipping / Freight', 'Customs / Duty', 'Other']

const STATUSES = [
  { value: 'pending', label: 'Pending' },
  { value: 'ordered', label: 'Ordered' },
  { value: 'received', label: 'Received' },
  { value: 'cancelled', label: 'Cancelled' }
]

export default function PurchaseOrders() {
  const [pos, setPOs] = useState([])
  const [suppliers, setSuppliers] = useState([])
  const [products, setProducts] = useState([])
  const [orders, setOrders] = useState([])  // for sales-velocity restock suggestions
  const [payments, setPayments] = useState([]) // supplier_payments
  const [loading, setLoading] = useState(true)
  const [batchModal, setBatchModal] = useState(false)
  const [supplierModal, setSupplierModal] = useState(false)
  const [payModal, setPayModal] = useState(null) // PO object being paid
  const [payForm, setPayForm] = useState({ amount: '', payment_date: localToday(), payment_method: 'Bank Transfer', references: [''], notes: '', slips: [] })
  const [paymentsTab, setPaymentsTab] = useState(false)
  const [viewSlips, setViewSlips] = useState(null) // { slips: [...], title } for fullscreen viewer
  const [viewTab, setViewTab] = useState('ongoing') // 'ongoing' | 'history'
  const [listView, setListView] = useState(() => localStorage.getItem('po_list_view') === 'table' ? 'table' : 'detailed') // 'detailed' (Card) | 'table' (List)
  const [supplierFilter, setSupplierFilter] = useState(null) // supplier id to filter by, or null
  const [expandedPay, setExpandedPay] = useState(() => new Set()) // payment-history batch keys expanded to show individual payments
  const [search, setSearch] = useState('')
  const [productsModal, setProductsModal] = useState(null) // group whose products are shown in full
  const [openKey, setOpenKey] = useState(null) // batch shown on its own page
  const [editPayModal, setEditPayModal] = useState(null) // payment being edited
  const [editPayForm, setEditPayForm] = useState({ amount: '', payment_date: '', payment_method: 'Bank Transfer', reference: '', notes: '', slips: [], newCosts: [] })
  const [batchForm, setBatchForm] = useState({ supplier_id: '', supplier_name: '', order_date: localToday(), expected_date: '', items: [], extraCosts: [] })
  const [supplierForm, setSupplierForm] = useState({ name: '', contact_name: '', email: '', phone: '', address: '' })
  const [saving, setSaving] = useState(false)
  // Restock banner stays closed once shut, remembered across visits.
  const [restockOpen, setRestockOpen] = useState(() => localStorage.getItem('po_restock_open') === '1')
  const closeRestock = () => { setRestockOpen(false); localStorage.setItem('po_restock_open', '0') }
  const openRestock = () => { setRestockOpen(true); localStorage.setItem('po_restock_open', '1') }
  const [supplierCatalog, setSupplierCatalog] = useState([])
  const [itemSearch, setItemSearch] = useState({})
  const [focusedRow, setFocusedRow] = useState(null)
  const [slipModal, setSlipModal] = useState(null) // PO object
  const [slipUploading, setSlipUploading] = useState(false)
  const toast = useToast()
  const slip = useSlipScan()

  useEffect(() => { load() }, [])

  // If the Restock Planner sent over a reorder list, open the create-batch modal
  // pre-filled with it so it can be reviewed/edited before saving.
  useEffect(() => {
    try {
      const raw = localStorage.getItem('bnj_batch_prefill')
      if (!raw) return
      localStorage.removeItem('bnj_batch_prefill')
      // A list of lines, or { supplier_id, supplier_name, expected_date, items } from the Restock Planner
      const parsed = JSON.parse(raw)
      const items = Array.isArray(parsed) ? parsed : parsed?.items
      if (Array.isArray(items) && items.length) {
        setBatchForm({
          supplier_id: (!Array.isArray(parsed) && parsed.supplier_id) || '',
          supplier_name: (!Array.isArray(parsed) && parsed.supplier_name) || '',
          order_date: localToday(),
          expected_date: (!Array.isArray(parsed) && parsed.expected_date) || '',
          items, extraCosts: [],
        })
        setBatchModal(true)
      }
    } catch { /* ignore */ }
  }, [])

  // Which order analysis each batch came from, so a card can say so and open it.
  const [analysisByBatch, setAnalysisByBatch] = useState({})
  function openAnalysis(id) {
    try { localStorage.setItem('bnj_open_analysis', id) } catch {}
    window.dispatchEvent(new CustomEvent('bnj-navigate', { detail: 'order-analysis' }))
  }

  async function load() {
    setLoading(true)
    supabase.from('order_analyses').select('id, name, batch_id, status').eq('status', 'converted').then(({ data }) => {
      const m = {}
      ;(data || []).forEach(a => batchIdsOf(a).forEach(b => { m[b] = a }))
      setAnalysisByBatch(m)
    }, () => {})
    const [p, s, pr, pay, sp, ord] = await Promise.all([
      supabase.from('purchase_orders').select('*').order('created_at', { ascending: false }),
      supabase.from('suppliers').select('*').order('name'),
      supabase.from('products').select('*').order('name'),
      supabase.from('supplier_payments').select('*').order('payment_date', { ascending: false }),
      supabase.from('supplier_products').select('*').order('product_name'),
      supabase.from('orders').select('product_id, qty, status, order_date'),
    ])
    setPOs(p.data || [])
    setSuppliers(s.data || [])
    setProducts(pr.data || [])
    setPayments(pay.data || [])
    setSupplierCatalog(sp.data || [])
    setOrders(ord.data || [])
    setLoading(false)
  }

  // Insert rows, automatically stripping columns the table doesn't have yet
  // (e.g. batch_no / slips before the migration is run) and retrying.
  async function insertStrip(table, rows) {
    let payload = Array.isArray(rows) ? rows.map(r => ({ ...r })) : { ...rows }
    let res = await supabase.from(table).insert(payload)
    while (res.error && /column .* does not exist|could not find/i.test(res.error.message || '')) {
      const col = (res.error.message.match(/column "?([a-z_]+)"?/i) || [])[1]
      if (!col) break
      const arr = Array.isArray(payload) ? payload : [payload]
      let removed = false
      arr.forEach(p => { if (col in p) { delete p[col]; removed = true } })
      if (!removed) break
      res = await supabase.from(table).insert(payload)
    }
    return res
  }

  // One-time backfill: stamp batch numbers onto older orders/payments that
  // predate the feature, so they show up and can be searched.
  const backfilledRef = useRef(false)
  useEffect(() => {
    if (loading || backfilledRef.current || pos.length === 0) return
    const needsOrder = pos.some(p => !p.batch_no)
    const needsPay = payments.some(p => !p.batch_no && pos.find(o => o.id === p.purchase_order_id))
    if (!needsOrder && !needsPay) { backfilledRef.current = true; return }
    backfilledRef.current = true
    ;(async () => {
      let max = 1000
      pos.forEach(p => { const m = /(\d+)/.exec(p.batch_no || ''); if (m) max = Math.max(max, parseInt(m[1], 10)) })
      const assigned = {} // batch key -> batch_no
      // Oldest batches first so they get the lowest numbers
      const asc = [...pos].reverse()
      const seen = {}
      for (const p of asc) {
        const key = p.batch_id || p.id
        if (seen[key]) continue
        seen[key] = true
        if (p.batch_no) { assigned[key] = p.batch_no; continue }
        max += 1
        const no = `PO-${max}`
        const ids = pos.filter(x => (x.batch_id || x.id) === key).map(x => x.id)
        const { error } = await supabase.from('purchase_orders').update({ batch_no: no }).in('id', ids)
        if (error) { return } // column not present yet — skip silently
        assigned[key] = no
      }
      // Stamp payments with their order's batch number
      for (const pay of payments) {
        if (pay.batch_no) continue
        const po = pos.find(o => o.id === pay.purchase_order_id)
        const key = po ? (po.batch_id || po.id) : null
        const no = key ? assigned[key] : null
        if (no) await supabase.from('supplier_payments').update({ batch_no: no }).eq('id', pay.id)
      }
      load()
    })()
  }, [loading, pos, payments])

  function openBatchAdd() {
    // Pre-fill every product that needs restocking, with smart quantities.
    // Reorder qty comes from sales velocity (cover ~30 days); if a product has
    // no recent sales but is low/out of stock, fall back to a sensible top-up.
    const reorderById = {}
    restockPredictions(products, orders, { windowDays: 60, coverDays: 30 })
      .forEach(r => { reorderById[r.id] = r.suggestedReorder })

    const suggestedItems = products
      .filter(p => !p.discontinued)
      .map(p => {
        const threshold = p.low_stock_threshold ?? 10
        const stock = Number(p.stock_qty || 0)
        const velocityQty = reorderById[p.id] || 0
        const lowStock = stock <= threshold
        let qty = velocityQty
        if (qty <= 0 && lowStock) qty = Math.max(threshold * 2 - stock, threshold) // top-up to ~2× threshold
        return { product: p, qty, needs: velocityQty > 0 || lowStock || stock <= 0 }
      })
      .filter(x => x.needs && x.qty > 0)
      .sort((a, b) => a.product.stock_qty - b.product.stock_qty)
      .map(x => ({
        product_id: x.product.id,
        product_name: x.product.name,
        qty: x.qty,
        unit_cost: Number(x.product.cost_price) || 0,
        current_stock: x.product.stock_qty,
      }))

    setBatchForm({
      supplier_id: '', supplier_name: '',
      order_date: localToday(),
      expected_date: '',
      items: suggestedItems.length > 0 ? suggestedItems : [{ product_id: '', product_name: '', qty: 1, unit_cost: 0, current_stock: 0 }],
      extraCosts: []
    })
    setBatchModal(true)
  }

  function handleSupplierChange(e) {
    const s = suppliers.find(s => s.id === e.target.value)
    setBatchForm(prev => ({ ...prev, supplier_id: e.target.value, supplier_name: s?.name || '' }))
  }

  function updateItem(idx, key, value) {
    const newItems = [...batchForm.items]
    if (key === 'product_id') {
      if (value.startsWith('cat:')) {
        // From supplier catalog
        const catId = value.replace('cat:', '')
        const cp = supplierCatalog.find(p => p.id === catId)
        newItems[idx] = { ...newItems[idx], product_id: value, product_name: cp?.product_name || '', unit_cost: cp?.cost_price || 0, current_stock: '—', image_url: cp?.image_url || '' }
      } else {
        const p = products.find(p => p.id === value)
        newItems[idx] = { ...newItems[idx], product_id: value, product_name: p?.name || '', unit_cost: p?.cost_price || 0, current_stock: p?.stock_qty || 0, image_url: p?.photo_url || '' }
      }
    } else {
      newItems[idx] = { ...newItems[idx], [key]: value }
    }
    setBatchForm(prev => ({ ...prev, items: newItems }))
  }

  function addItem() {
    setBatchForm(prev => ({ ...prev, items: [...prev.items, { product_id: '', product_name: '', qty: 1, unit_cost: 0, current_stock: 0 }] }))
  }

  function removeItem(idx) {
    setBatchForm(prev => ({ ...prev, items: prev.items.filter((_, i) => i !== idx) }))
  }

  function addCost() {
    setBatchForm(prev => ({ ...prev, extraCosts: [...(prev.extraCosts || []), { type: 'Transaction charge', label: '', amount: '' }] }))
  }

  function updateCost(idx, key, value) {
    setBatchForm(prev => {
      const next = [...(prev.extraCosts || [])]
      next[idx] = { ...next[idx], [key]: value }
      return { ...prev, extraCosts: next }
    })
  }

  function removeCost(idx) {
    setBatchForm(prev => ({ ...prev, extraCosts: (prev.extraCosts || []).filter((_, i) => i !== idx) }))
  }

  async function saveBatch() {
    const validItems = batchForm.items.filter(i => i.product_id && i.qty > 0)
    if (validItems.length === 0) { toast.error('Add at least one product'); return }
    setSaving(true)

    const batchId = (window.crypto?.randomUUID?.() || `b${Date.now()}${Math.random().toString(36).slice(2, 8)}`)
    // Never a number a deleted order once had — see lib/batchNo.
    let batchNo
    try { [batchNo] = await reserveBatchNumbers(1) } catch (e) { toast.error('Could not get a batch number: ' + (e?.message || e)); setSaving(false); return }

    const records = validItems.map(item => ({
      supplier_id: batchForm.supplier_id || null,
      supplier_name: batchForm.supplier_name,
      product_id: item.product_id?.startsWith('cat:') ? null : (item.product_id || null),
      product_name: item.product_name,
      qty: parseInt(item.qty),
      unit_cost: parseFloat(item.unit_cost),
      status: 'pending',
      order_date: batchForm.order_date,
      expected_date: batchForm.expected_date || null,
      image_url: item.image_url || null,
      batch_id: batchId,
      batch_no: batchNo,
    }))

    // Extra costs become their own line items (freight, fees, etc.)
    const costRecords = (batchForm.extraCosts || [])
      .filter(c => Number(c.amount) > 0)
      .map(c => ({
        supplier_id: batchForm.supplier_id || null,
        supplier_name: batchForm.supplier_name,
        product_id: null,
        product_name: c.type === 'Other' ? (c.label || 'Other cost') : c.type,
        qty: 1,
        unit_cost: parseFloat(c.amount),
        status: 'pending',
        order_date: batchForm.order_date,
        expected_date: batchForm.expected_date || null,
        cost_type: 'extra',
        batch_id: batchId,
        batch_no: batchNo,
      }))

    const { error } = await insertStrip('purchase_orders', [...records, ...costRecords])
    setSaving(false)
    if (error) { toast.error('Failed to save: ' + error.message); return }
    toast.success(`Batch order created! ${validItems.length} item${validItems.length > 1 ? 's' : ''}${costRecords.length ? ` + ${costRecords.length} cost${costRecords.length > 1 ? 's' : ''}` : ''}`)
    setBatchModal(false)
    load()
  }

  // Idempotent: adds each product line to inventory once, marking stock_added=true.
  // Returns number of lines synced.
  async function syncGroupToStock(group) {
    const ids = group.rows.map(r => r.id)
    const { data: currentRows, error: fetchErr } = await supabase
      .from('purchase_orders')
      .select('id, product_id, product_name, qty, unit_cost, total_cost, image_url, sell_price, cost_type, stock_added')
      .in('id', ids)
    if (fetchErr) { toast.error('Failed to load order lines'); return 0 }

    const productRows = (currentRows || []).filter(r => r.cost_type !== 'extra' && !r.stock_added)
    if (productRows.length === 0) { toast.error('Already added to stock'); return 0 }

    let synced = 0
    for (const row of productRows) {
      // Marked first, and only by whoever finds it still unmarked: a second press,
      // or a second person, can't add the same toys twice. Taken back if it fails.
      const claim = supabase.from('purchase_orders').update({ stock_added: true }).eq('id', row.id)
      const { data: mine, error: claimErr } = await (row.stock_added == null ? claim.is('stock_added', null) : claim.eq('stock_added', false)).select('id')
      if (claimErr) { toast.error(`${row.product_name}: not added to stock. ${claimErr.message}`); continue }
      if (!mine?.length) continue
      if (await addLineToStock(row)) synced++
      else await supabase.from('purchase_orders').update({ stock_added: false }).eq('id', row.id)
    }
    return synced
  }

  // One received line into inventory: onto the product it names, else a new product
  async function addLineToStock(row) {
    // Unit cost, falling back to total ÷ qty if unit_cost wasn't stored
    const unitCost = Number(row.unit_cost) > 0
      ? Number(row.unit_cost)
      : (Number(row.qty) > 0 ? Number(row.total_cost || 0) / Number(row.qty) : 0)
    const COLS = 'id, name, cost_price'
    let existing = null, readErr = null
    if (row.product_id) {
      const r = await supabase.from('products').select(COLS).eq('id', row.product_id).maybeSingle()
      existing = r.data; readErr = r.error
    }
    if (!existing && !readErr && row.product_name) {
      const r = await supabase.from('products').select(COLS).ilike('name', row.product_name).limit(1)
      existing = r.data?.[0] || null; readErr = r.error
    }
    // Not knowing whether we have it is no reason to make it a second time
    if (readErr) { toast.error(`${row.product_name}: not added to stock. ${readErr.message}`); return false }
    if (existing) {
      // One statement in the database. Receiving a shipment while somebody
      // dispatches an order is the same race as two dispatches at once.
      const moved = await adjustStock(existing.id, Number(row.qty))
      if (!moved) return false
      // Record cost from this purchase if not already set. Stock moved above,
      // in its own statement; this is only the price, and only when there is
      // one to write — an empty update is a round trip that changes nothing.
      if (!(Number(existing.cost_price) > 0) && unitCost > 0) {
        const { error } = await supabase.from('products').update({ cost_price: unitCost }).eq('id', existing.id)
        if (error) toast.error(`${existing.name}: its cost price was not saved. ${error.message}`)
      }
      toast.success(`${existing.name}: +${row.qty} added to stock`)
      return true
    }
    if (!row.product_name) return false
    // Pull extra details from matching catalog item if we have it
    const cat = supplierCatalog.find(c => c.product_name?.toLowerCase() === row.product_name?.toLowerCase())
    const cost = unitCost || Number(cat?.cost_price) || 0
    const insertPayload = {
      name: row.product_name,
      category: cat?.category || 'Building & Blocks',
      age_range: cat?.age_range || 'All ages',
      brand: cat?.brand || null,
      pieces: cat?.pieces ?? null,
      sizes: cat?.sizes || null,
      weight: cat?.weight || null,
      dimensions: cat?.dimensions || null,
      description: cat?.description || null,
      tags: cat?.tags || null,
      stock_qty: Number(row.qty),
      low_stock_threshold: 1,
      cost_price: cost,
      sell_price: Number(row.sell_price) > 0 ? Number(row.sell_price) : (cat?.sell_price || parseFloat((cost * 1.3).toFixed(2))),
      sku: cat?.sku || null,
      barcode: cat?.barcode || null,
      photo_url: row.image_url || cat?.image_url || null,
      // Every photo the catalog has for it, main one first.
      images: (() => {
        const main = row.image_url || cat?.image_url
        const all = [main, ...(Array.isArray(cat?.images) ? cat.images : [])].filter(Boolean)
        return all.length ? [...new Set(all)] : null
      })(),
    }
    let { error: insErr } = await supabase.from('products').insert(insertPayload)
    // Drop columns the products table may not have yet, then retry
    while (insErr && /column .* does not exist|could not find/i.test(insErr.message || '')) {
      const col = (insErr.message.match(/column "?([a-z_]+)"?/i) || [])[1]
      if (!col || !(col in insertPayload)) break
      delete insertPayload[col]
      const retry = await supabase.from('products').insert(insertPayload); insErr = retry.error
    }
    if (insErr) { toast.error(`Could not add ${row.product_name}: ${insErr.message}`); return false }
    toast.success(`${row.product_name}: created in inventory`)
    return true
  }

  async function updateBatchStatus(group, newStatus) {
    const ids = group.rows.map(r => r.id)
    // The day a batch arrives, so the Restock Planner can learn each supplier's lead time
    const patch = newStatus === 'received' ? { status: newStatus, received_at: new Date().toISOString() } : { status: newStatus, received_at: null }
    const { error: statusErr } = await supabase.from('purchase_orders').update(patch).in('id', ids)
    if (statusErr) { toast.error('The status was not changed: ' + statusErr.message); return false }

    if (newStatus === 'received') {
      await syncGroupToStock(group)
      const paid = paidForGroup(group)
      if (paid < group.total) openGroupPayModal(group)
    }
    logAudit(newStatus === 'received' ? 'stock' : 'update', 'purchase_order', `${group.batchLabel || group.rows[0]?.supplier_name || ''} (${group.rows.length} items)`, { status: newStatus, total: group.total })
    load()
    return true
  }

  async function manualSyncStock(group) {
    await syncGroupToStock(group)
    load()
  }

  async function delGroup(group) {
    const ids = group.rows.map(r => r.id)
    const paid = payments.filter(p => ids.includes(p.purchase_order_id))
    const inStock = group.rows.filter(r => r.stock_added && r.cost_type !== 'extra').reduce((s, r) => s + (parseInt(r.qty) || 0), 0)
    if (!window.confirm(['Delete this order? This will delete all line items including fees.',
      paid.length && `Its ${paid.length === 1 ? 'payment' : `${paid.length} payments`} of MVR ${paidForGroup(group).toFixed(2)} will be deleted from your books too.`,
      inStock && `The ${inStock} item${inStock === 1 ? '' : 's'} it added to stock stay in Inventory. Change them there if they never came.`,
    ].filter(Boolean).join('\n\n'))) return
    const { error } = await supabase.from('purchase_orders').delete().in('id', ids)
    if (error) { toast.error('Not deleted: ' + error.message); return }
    logAudit('delete', 'purchase_order', `${group.batchLabel || group.rows[0]?.supplier_name || ''} (${group.rows.length} items)`, { total: group.total })
    toast.success('Order deleted')
    load()
  }

  function paidForGroup(group) {
    const ids = new Set(group.rows.map(r => r.id))
    return payments.filter(p => ids.has(p.purchase_order_id)).reduce((s, p) => s + Number(p.amount), 0)
  }

  function openGroupPayModal(group) {
    slip.clear()          // never carry the last slip's reading into a new payment
    const anchor = group.rows.find(r => r.cost_type !== 'extra') || group.rows[0]
    const paid = paidForGroup(group)
    const outstanding = Math.max(0, group.total - paid)
    setPayForm({ amount: outstanding > 0 ? outstanding.toFixed(2) : '', payment_date: localToday(), payment_method: 'Bank Transfer', references: [''], notes: '', slips: [] })
    setPayModal({ ...anchor, total_cost: group.total, _groupTotal: group.total, _groupPaid: paid, _groupIds: group.rows.map(r => r.id) })
  }

  async function markAllReceived() {
    if (!window.confirm('Mark all pending orders as received? This will update stock.')) return
    for (const g of poGroups.filter(g => g.rows[0]?.status === 'pending' || g.rows[0]?.status === 'ordered')) {
      if (!await updateBatchStatus(g, 'received')) return
    }
    toast.success('All orders marked as received')
  }

  async function saveSupplier() {
    if (!supplierForm.name) return
    setSaving(true)
    const { error } = await supabase.from('suppliers').insert(supplierForm)
    setSaving(false)
    if (error) { toast.error('Failed to save supplier: ' + error.message); return }
    toast.success('Supplier added!')
    setSupplierModal(false)
    setSupplierForm({ name: '', contact_name: '', email: '', phone: '', address: '' })
    load()
  }

  const sf = k => e => setSupplierForm(prev => ({ ...prev, [k]: e.target.value }))

  // Read selected payslip files into base64 data URLs and append to the form
  async function addSlipFiles(fileList) {
    const files = Array.from(fileList || [])
    if (!files.length) return
    // Shrunk and put in storage rather than pasted into the row as base64,
    // which is what used to happen — a slip is a picture, not a database value.
    const slips = (await uploadImages(files, { prefix: 'po-slip', preset: SLIP }))
      .filter(r => r.url).map(r => ({ name: r.name, type: r.type, url: r.url }))
    setPayForm(p => ({ ...p, slips: [...(p.slips || []), ...slips] }))
    // Read EVERY receipt image, so several transfers each contribute their own
    // reference (and the amount/date fill in from the first when still blank).
    files.filter(f => (f.type || '').startsWith('image/')).forEach(img => scanPaySlip(img))
  }

  // Adds a reference to a list without duplicates or blanks.
  const mergeRef = (list, ref) => {
    const r = (ref || '').trim()
    const clean = (list || []).filter(x => (x || '').trim())
    if (r && !clean.some(x => x.trim() === r)) clean.push(r)
    return clean.length ? clean : ['']
  }

  // Fills the payment form from a transfer slip, remembering what it replaced
  // so a misread can be undone whole. Each slip's reference is added to the list;
  // amount and date only fill when still blank, so extra slips never overwrite them.
  function scanPaySlip(source) {
    return slip.scan(source, found => {
      let before
      setPayForm(p => {
        before = { amount: p.amount, payment_date: p.payment_date, references: p.references }
        const amountBlank = p.amount === '' || p.amount == null
        return {
          ...p,
          amount: amountBlank && found.amount != null ? String(found.amount) : p.amount,
          payment_date: found.date || p.payment_date,
          references: mergeRef(p.references, found.reference),
        }
      })
      return before
    })
  }

  async function recordPayment() {
    if (saving) return
    if (!payForm.amount || Number(payForm.amount) <= 0) { toast.error('Enter a valid amount'); return }
    if (await blockedByLock(payForm.payment_date, { action: 'record this payment' })) return
    const refList = (payForm.references || []).map(s => (s || '').trim()).filter(Boolean)
    const row = {
      purchase_order_id: payModal.id,
      supplier_id: payModal.supplier_id || null,
      supplier_name: payModal.supplier_name || '',
      amount: parseFloat(payForm.amount),
      payment_date: payForm.payment_date,
      payment_method: payForm.payment_method,
      // Joined text keeps existing search / reconciliation matching working;
      // the array preserves each reference on its own for editing and display.
      reference: refList.join(', ') || null,
      payment_references: refList.length ? refList : null,
      notes: payForm.notes || null,
      batch_no: payModal.batch_no || null,
      ...(payForm.slips && payForm.slips.length ? { slips: payForm.slips } : {}),
    }
    // insertStrip drops any columns the table doesn't have yet (slips / batch_no)
    setSaving(true)
    const { error } = await insertStrip('supplier_payments', row)
    setSaving(false)
    if (error) { toast.error('Failed to record payment: ' + error.message); return }
    const recorded = parseFloat(payForm.amount)
    logAudit('payment', 'supplier_payment', `MVR ${recorded.toFixed(2)} to ${payModal.supplier_name || 'supplier'}`,
      { amount: recorded, payment_date: payForm.payment_date, reference: refList.join(', ') || null })
    toast.success(`Payment of MVR ${recorded.toFixed(2)} recorded`)
    // Reload data then update the modal's paid/outstanding values so user can add another
    const [p, pay] = await Promise.all([
      supabase.from('purchase_orders').select('*').order('created_at', { ascending: false }),
      supabase.from('supplier_payments').select('*').order('payment_date', { ascending: false }),
    ])
    const freshPOs = p.data || []
    const freshPay = pay.data || []
    setPOs(freshPOs)
    setPayments(freshPay)
    // Recalculate paid for this group
    const newGroupPaid = freshPay.filter(x => payModal._groupIds?.includes(x.purchase_order_id) || x.purchase_order_id === payModal.id).reduce((s, x) => s + Number(x.amount), 0)
    const newOutstanding = Math.max(0, payModal._groupTotal - newGroupPaid)
    setPayModal(prev => ({ ...prev, _groupPaid: newGroupPaid }))
    setPayForm({ amount: newOutstanding > 0 ? newOutstanding.toFixed(2) : '', payment_date: localToday(), payment_method: payForm.payment_method, references: [''], notes: '', slips: [] })
  }

  function switchView(v) { setListView(v); localStorage.setItem('po_list_view', v) }

  function openEditPayment(payment) {
    slip.clear()
    // Prefer the stored array; fall back to splitting the joined text of older rows.
    const refs = Array.isArray(payment.payment_references) && payment.payment_references.length
      ? payment.payment_references
      : (payment.reference ? String(payment.reference).split(',').map(s => s.trim()).filter(Boolean) : [])
    setEditPayForm({
      amount: String(payment.amount ?? ''),
      payment_date: payment.payment_date || localToday(),
      payment_method: payment.payment_method || 'Bank Transfer',
      references: refs.length ? refs : [''],
      notes: payment.notes || '',
      slips: Array.isArray(payment.slips) ? payment.slips : [],
      newCosts: [],
    })
    setEditPayModal(payment)
  }

  // Append payslip files to the edit-payment form
  async function addEditSlipFiles(fileList) {
    const files = Array.from(fileList || [])
    if (!files.length) return
    // Shrunk and put in storage rather than pasted into the row as base64,
    // which is what used to happen — a slip is a picture, not a database value.
    const slips = (await uploadImages(files, { prefix: 'po-slip', preset: SLIP }))
      .filter(r => r.url).map(r => ({ name: r.name, type: r.type, url: r.url }))
    setEditPayForm(p => ({ ...p, slips: [...(p.slips || []), ...slips] }))
    files.filter(f => (f.type || '').startsWith('image/')).forEach(img => scanEditSlip(img))
  }

  // Same read, applied to the edit form — also used to read a slip that was
  // attached long before this could read anything. Each slip's reference is added.
  function scanEditSlip(source) {
    return slip.scan(source, found => {
      let before
      setEditPayForm(p => {
        before = { amount: p.amount, payment_date: p.payment_date, references: p.references }
        const amountBlank = p.amount === '' || p.amount == null
        return {
          ...p,
          amount: amountBlank && found.amount != null ? String(found.amount) : p.amount,
          payment_date: found.date || p.payment_date,
          references: mergeRef(p.references, found.reference),
        }
      })
      return before
    })
  }

  async function saveEditPayment() {
    if (!editPayModal) return
    if (!editPayForm.amount || Number(editPayForm.amount) <= 0) { toast.error('Enter a valid amount'); return }
    const was = editPayModal
    if (Number(was.amount) !== Number(editPayForm.amount) || String(was.payment_date || '').slice(0, 10) !== editPayForm.payment_date) {
      if (await blockedByLock(was.payment_date, { action: 'change this payment' })) return
      if (await blockedByLock(editPayForm.payment_date, { action: 'move this payment there' })) return
    }
    setSaving(true)

    // Extra cost lines for this order's batch, added once the payment is saved
    const validCosts = (editPayForm.newCosts || []).filter(c => Number(c.amount) > 0)
    const addCosts = () => {
      const po = pos.find(o => o.id === editPayModal.purchase_order_id)
      const batchId = po?.batch_id || po?.id || editPayModal.purchase_order_id
      const costRecords = validCosts.map(c => ({
        supplier_id: editPayModal.supplier_id || po?.supplier_id || null,
        supplier_name: editPayModal.supplier_name || po?.supplier_name || '',
        product_id: null,
        product_name: c.type === 'Other' ? (c.label || 'Other cost') : c.type,
        qty: 1,
        unit_cost: parseFloat(c.amount),
        status: po?.status || 'received',
        order_date: po?.order_date || localToday(),
        expected_date: po?.expected_date || null,
        cost_type: 'extra',
        batch_id: batchId,
        batch_no: po?.batch_no || editPayModal.batch_no || null,
      }))
      return insertStrip('purchase_orders', costRecords)
    }

    // Update the payment record itself
    const editRefList = (editPayForm.references || []).map(s => (s || '').trim()).filter(Boolean)
    const base = {
      amount: parseFloat(editPayForm.amount),
      payment_date: editPayForm.payment_date,
      payment_method: editPayForm.payment_method,
      reference: editRefList.join(', ') || null,
      payment_references: editRefList.length ? editRefList : null,
      notes: editPayForm.notes || null,
    }
    // Only send slips when they actually changed — re-sending large base64
    // payloads on every save is wasteful and can make the request fail.
    const slipsChanged = JSON.stringify(editPayForm.slips || []) !== JSON.stringify(editPayModal.slips || [])
    const payload = slipsChanged ? { ...base, slips: editPayForm.slips || [] } : base

    let res = await supabase.from('supplier_payments').update(payload).eq('id', editPayModal.id)
    // The slips / references columns may not exist yet — drop whichever is missing
    // and retry so the rest of the payment still saves.
    while (res.error && /column .* does not exist|could not find/i.test(res.error.message || '')) {
      const m = (res.error.message || '').match(/column ["']?(\w+)/i) || (res.error.message || '').match(/'(\w+)' column/i)
      const col = m && m[1]
      if (!col || !(col in payload)) break
      delete payload[col]
      res = await supabase.from('supplier_payments').update(payload).eq('id', editPayModal.id)
    }
    if (res.error) { setSaving(false); toast.error('Failed to update payment: ' + res.error.message); return }
    logAudit('update', 'supplier_payment', `MVR ${base.amount.toFixed(2)} to ${was.supplier_name || 'supplier'}`,
      { amount: { from: Number(was.amount), to: base.amount }, payment_date: { from: was.payment_date, to: base.payment_date } })
    const costs = validCosts.length ? await addCosts() : {}
    setSaving(false)
    if (costs.error) { toast.error('The payment is saved, but the extra costs are not: ' + costs.error.message); return }
    toast.success('Payment updated')
    setEditPayModal(null)
    load()
  }

  async function deletePaymentRecord(payment) {
    if (!window.confirm('Delete this payment? The order will become payable again.')) return
    if (await blockedByLock(payment.payment_date, { action: 'delete this payment' })) return
    const { error } = await supabase.from('supplier_payments').delete().eq('id', payment.id)
    if (error) { toast.error('Failed to delete payment: ' + error.message); return }
    logAudit('delete', 'supplier_payment', `MVR ${Number(payment.amount).toFixed(2)} to ${payment.supplier_name || 'supplier'}`, { amount: Number(payment.amount), payment_date: payment.payment_date })
    toast.success('Payment deleted — order is payable again')
    setEditPayModal(null)
    load()
    return true
  }

  // Delete the whole batch's payment transaction (all underlying payment records)
  async function deletePaymentGroup(group) {
    const ids = group.payments.map(p => p.id)
    if (!window.confirm(`Delete this payment of MVR ${group.totalPaid.toFixed(2)}${ids.length > 1 ? ` (${ids.length} records)` : ''}? The order will become payable again.`)) return
    if (await blockedByLock(group.payments.map(p => p.payment_date).filter(Boolean).sort()[0], { action: 'delete this payment' })) return
    const { error } = await supabase.from('supplier_payments').delete().in('id', ids)
    if (error) { toast.error('Failed to delete payment: ' + error.message); return }
    logAudit('delete', 'supplier_payment', `MVR ${group.totalPaid.toFixed(2)} to ${group.payments[0]?.supplier_name || 'supplier'}`, { amount: group.totalPaid, records: ids.length })
    toast.success('Payment deleted — order is payable again')
    load()
  }

  const [editGroupModal, setEditGroupModal] = useState(null) // group being edited

  // Resolve contact name (primary) and company name (sub) from a supplier_id or supplier_name
  function supplierDisplay(supplierId, fallbackName) {
    const s = suppliers.find(x => x.id === supplierId)
    const company = s?.name || fallbackName || ''
    const contact = s?.contact_name || ''
    return { main: contact || company, sub: contact ? company : '' }
  }

  // Resolve rich attributes (age, pieces, brand, category) for a PO line item by
  // connecting it to the inventory product or supplier catalog entry.
  function productMeta(row) {
    let src = row.product_id ? products.find(p => p.id === row.product_id) : null
    if (!src) src = products.find(p => (p.name || '').toLowerCase() === (row.product_name || '').toLowerCase())
    if (!src) src = supplierCatalog.find(c => (c.product_name || '').toLowerCase() === (row.product_name || '').toLowerCase())
    if (!src) return {}
    return {
      age_range: src.age_range || '',
      pieces: src.pieces || '',
      brand: src.brand || '',
      category: src.category || '',
      sizes: src.sizes || '',
    }
  }

  function openEditGroup(group) {
    const anchor = group.anchor
    const productRows = group.rows.filter(r => r.cost_type !== 'extra')
    const feeRows = group.rows.filter(r => r.cost_type === 'extra')
    setEditGroupModal({
      group,
      batchId: anchor.batch_id || anchor.id,
      batchNo: anchor.batch_no || null,
      supplier_id: anchor.supplier_id || '',
      supplier_name: anchor.supplier_name || '',
      order_date: anchor.order_date || localToday(),
      expected_date: anchor.expected_date || '',
      // Editable copies of existing product rows
      existingItems: productRows.map(r => ({ id: r.id, product_id: r.product_id, product_name: r.product_name, qty: r.qty, unit_cost: r.unit_cost, image_url: r.image_url, _origQty: r.qty, _stockAdded: r.stock_added })),
      removedIds: [],
      newItems: [], // new products to add
      extraCosts: feeRows.map(r => {
        const isPreset = COST_TYPES.includes(r.product_name)
        return { _id: r.id, type: isPreset ? r.product_name : 'Other', label: isPreset ? '' : (r.product_name || ''), amount: String(r.unit_cost || '') }
      }),
      removedCostIds: [],
    })
  }

  // Adjust an inventory product's stock by delta (used when editing an
  // already-received batch order so corrections flow back into inventory).
  async function applyStockDelta(productId, productName, delta) {
    if (!delta) return false
    let prod = null
    if (productId) { const { data } = await supabase.from('products').select('id, stock_qty').eq('id', productId).maybeSingle(); prod = data }
    if (!prod && productName) { const { data } = await supabase.from('products').select('id, stock_qty').ilike('name', productName.trim()).limit(1); prod = (data && data[0]) || null }
    if (!prod) return false
    await adjustStock(prod.id, delta)
    return true
  }

  async function saveEditGroup() {
    if (!editGroupModal) return
    setSaving(true)
    const { batchId, batchNo, supplier_id, supplier_name, order_date, expected_date, newItems, group } = editGroupModal
    const status = group.anchor.status || 'pending'
    let stockApplied = 0, stockNet = 0, stockMissed = 0
    const moveStock = async (it, delta) => {
      if (!delta) return
      if (await applyStockDelta(it.product_id, it.product_name, delta)) { stockApplied++; stockNet += delta } else stockMissed++
    }
    // The form as it stands after what has been saved so far. If something is
    // refused it carries on from here, so pressing Save again adds nothing twice.
    const left = { ...editGroupModal, existingItems: [...editGroupModal.existingItems], extraCosts: [...(editGroupModal.extraCosts || [])] }
    const stop = message => { toast.error(message); setEditGroupModal(left); setSaving(false); load() }
    // Lines deleted so far in this save, so a payment is never moved onto one.
    const removeLines = async ids => {
      const res = await deleteOrderLines(ids, left.group.rows)
      if (!res.error) left.group = { ...left.group, rows: left.group.rows.filter(r => !ids.includes(r.id)) }
      return res
    }

    // Insert new product rows
    const newRecords = newItems.filter(i => i.product_id && i.qty > 0).map(item => ({
      supplier_id: supplier_id || null,
      supplier_name,
      product_id: item.product_id?.startsWith('cat:') ? null : (item.product_id || null),
      product_name: item.product_name,
      qty: parseInt(item.qty),
      unit_cost: parseFloat(item.unit_cost) || 0,
      status,
      order_date,
      expected_date: expected_date || null,
      image_url: item.image_url || null,
      batch_id: batchId,
      batch_no: batchNo,
    }))
    if (newRecords.length > 0) {
      const { error } = await insertStrip('purchase_orders', newRecords)
      if (error) return stop('Failed to add items: ' + error.message)
      left.newItems = []
    }

    // Update quantity and unit cost on existing rows. total_cost is worked out
    // by the database from the two, so it is never written.
    for (const [i, it] of left.existingItems.entries()) {
      const qty = Math.max(1, parseInt(it.qty) || 1)
      const unitCost = Math.round(Number(it.unit_cost || 0) * 100) / 100
      const { error: updErr } = await supabase
        .from('purchase_orders')
        .update({ qty, unit_cost: unitCost })
        .eq('id', it.id)
      if (updErr) return stop(`Could not update ${it.product_name}: ${updErr.message}`)
      left.existingItems[i] = { ...it, qty, _origQty: qty }
      // If this line's stock is in inventory, push the qty correction to stock.
      // One not added yet goes in whole, with its new quantity.
      if (it._stockAdded) await moveStock(it, qty - (parseInt(it._origQty) || 0))
    }

    // Remove deleted line items (pull their stock back out if it was in inventory)
    const removedRows = left.group.rows.filter(r => left.removedIds.includes(r.id))
    if (removedRows.length > 0) {
      // A payment hangs off one line of the order; deleting that line would take
      // the payment with it, so it moves to a line that stays first.
      const { error } = await removeLines(removedRows.map(r => r.id))
      if (error) return stop('Not removed: ' + error.message)
      left.removedIds = []
      for (const r of removedRows) if (r.cost_type !== 'extra' && r.stock_added) await moveStock(r, -(parseInt(r.qty) || 0))
    }

    // Extra costs: update existing fee rows, insert new ones, delete removed/zeroed
    const goneCosts = [...(left.removedCostIds || [])]
    for (const [i, c] of left.extraCosts.entries()) {
      const amount = parseFloat(c.amount || 0)
      const name = c.type === 'Other' ? (c.label || 'Other cost') : c.type
      if (c._id) {
        if (!(amount > 0)) { goneCosts.push(c._id); continue }
        const { error } = await supabase.from('purchase_orders').update({ product_name: name, qty: 1, unit_cost: amount }).eq('id', c._id)
        if (error) return stop(`Could not update ${name}: ${error.message}`)
      } else if (amount > 0) {
        const { data, error } = await insertStrip('purchase_orders', {
          supplier_id: supplier_id || null,
          supplier_name,
          product_id: null,
          product_name: name,
          qty: 1,
          unit_cost: amount,
          status,
          order_date,
          expected_date: expected_date || null,
          cost_type: 'extra',
          batch_id: batchId,
          batch_no: batchNo,
        }, true)
        if (error) return stop(`Could not add ${name}: ${error.message}`)
        left.extraCosts[i] = { ...c, _id: data?.[0]?.id }
      }
    }
    if (goneCosts.length > 0) {
      const { error } = await removeLines(goneCosts)
      if (error) return stop('Cost not removed: ' + error.message)
      left.removedCostIds = []
    }

    // Update expected_date on all remaining group rows
    const remainingIds = left.group.rows.map(r => r.id)
    if (remainingIds.length > 0) {
      const { error } = await supabase.from('purchase_orders').update({ expected_date: expected_date || null }).in('id', remainingIds)
      if (error) return stop('The expected date was not saved: ' + error.message)
    }

    // The order analysis this came from, if any, takes in the change.
    await syncAnalysisForBatch(batchId).catch(() => null)

    setSaving(false)
    let msg = 'Order updated'
    if (stockApplied) msg += ` · inventory ${stockNet >= 0 ? '+' : ''}${stockNet}`
    if (stockMissed) msg += ` · ${stockMissed} item(s) not matched to inventory`
    if (stockMissed) toast.error(msg); else toast.success(msg)
    if (newRecords.length && status === 'received') toast.info('Press Add to stock on this order to put the new items in inventory')
    setEditGroupModal(null)
    load()
  }

  async function uploadSlip(file) {
    if (!file || !slipModal) return
    setSlipUploading(true)
    const { url, before, after } = await uploadImage(file, { prefix: 'po-slip', preset: SLIP })
    if (!url) { setSlipUploading(false); toast.error('Could not read the file'); return }
    // Store slip on the anchor row ID
    const { error } = await supabase.from('purchase_orders').update({ slip_url: url }).eq('id', slipModal._anchorId || slipModal.id)
    setSlipUploading(false)
    if (error) { toast.error('Failed to save slip: ' + error.message); return }
    const saved = savingLabel(before, after)
    toast.success(saved ? `Payment slip saved · ${saved}` : 'Payment slip saved')
    setSlipModal(prev => ({ ...prev, slip_url: url }))
    load()
  }

  function payStatusBadgeForGroup(group) {
    const total = group.total
    const paid = paidForGroup(group)
    const outstanding = Math.max(0, total - paid)
    const base = { fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 99, border: 'none', cursor: 'pointer', fontFamily: 'inherit' }
    if (paid <= 0) return (
      <button onClick={() => openGroupPayModal(group)} title={`Record payment — MVR ${outstanding.toFixed(2)} due`}
        style={{ ...base, color: '#E24B4A', background: '#fef2f2' }}>Unpaid</button>
    )
    if (paid >= total - 0.01) return (
      <button onClick={() => openGroupPayModal(group)} title="View / edit payments"
        style={{ ...base, color: '#1D9E75', background: '#E1F5EE', cursor: 'pointer' }}>Paid</button>
    )
    return (
      <button onClick={() => openGroupPayModal(group)} title={`Mark paid — MVR ${outstanding.toFixed(2)} still due`}
        style={{ ...base, color: '#f57f17', background: '#FFF8E1' }}>Partial · MVR {outstanding.toFixed(2)} due</button>
    )
  }

  const totalSpend = pos.filter(p => p.status === 'received').reduce((s, p) => s + Number(p.total_cost || 0), 0)
  const pendingValue = pos.filter(p => p.status === 'pending' || p.status === 'ordered').reduce((s, p) => s + Number(p.total_cost || 0), 0)
  const batchItemsTotal = batchForm.items.reduce((s, i) => s + (parseFloat(i.qty || 0) * parseFloat(i.unit_cost || 0)), 0)
  const batchCostsTotal = (batchForm.extraCosts || []).reduce((s, c) => s + parseFloat(c.amount || 0), 0)
  const batchTotal = batchItemsTotal + batchCostsTotal
  // Products already on an open batch order (pending/ordered) are on their way,
  // so they drop out of the restock alert until that order is received/cancelled.
  const onOrder = (() => {
    const ids = new Set(), names = new Set()
    pos.forEach(p => {
      if (p.cost_type === 'extra') return
      if (p.status !== 'pending' && p.status !== 'ordered') return
      if (p.product_id) ids.add(p.product_id)
      if (p.product_name) names.add((p.product_name || '').toLowerCase().trim())
    })
    return { ids, names }
  })()
  const lowStockProducts = products.filter(p =>
    p.stock_qty <= (p.low_stock_threshold ?? 10)
    && !onOrder.ids.has(p.id)
    && !onOrder.names.has((p.name || '').toLowerCase().trim())
  )

  // Group line items that belong to the same batch order
  const poGroups = (() => {
    const map = {}
    const order = []
    pos.forEach(po => {
      const key = po.batch_id || po.id
      if (!map[key]) { map[key] = []; order.push(key) }
      map[key].push(po)
    })
    return order.map(key => {
      const rows = map[key]
      rows.sort((a, b) => (a.cost_type === 'extra' ? 1 : 0) - (b.cost_type === 'extra' ? 1 : 0))
      const anchor = rows.find(r => r.cost_type !== 'extra') || rows[0]
      return { key, rows, anchor, total: rows.reduce((s, r) => s + Number(r.total_cost || 0), 0) }
    })
  })()

  // Ongoing = still being processed; History = received or cancelled
  // Search by batch number, supplier, or product name
  const q = search.trim().toLowerCase()
  function matchesSearch(g) {
    if (!q) return true
    const sd = supplierDisplay(g.anchor.supplier_id, g.anchor.supplier_name)
    if ((g.anchor.batch_no || '').toLowerCase().includes(q)) return true
    if (`${sd.main} ${sd.sub}`.toLowerCase().includes(q)) return true
    return g.rows.some(r => (r.product_name || '').toLowerCase().includes(q))
  }
  const matchesSupplier = g => !supplierFilter || g.anchor.supplier_id === supplierFilter
  const ongoingGroups = poGroups.filter(g => (g.anchor.status === 'pending' || g.anchor.status === 'ordered') && matchesSearch(g) && matchesSupplier(g))
  const historyGroups = poGroups.filter(g => (g.anchor.status === 'received' || g.anchor.status === 'cancelled') && matchesSearch(g) && matchesSupplier(g))
  const displayGroups = viewTab === 'history' ? historyGroups : ongoingGroups

  // Payments filtered by the same search (batch no / supplier)
  const filteredPayments = payments.filter(p => {
    if (supplierFilter && p.supplier_id !== supplierFilter) return false
    if (!q) return true
    const sd = supplierDisplay(p.supplier_id, p.supplier_name)
    return (p.batch_no || '').toLowerCase().includes(q) || `${sd.main} ${sd.sub}`.toLowerCase().includes(q) || (p.reference || '').toLowerCase().includes(q)
  })

  // Group payment history by batch so all payments for one order (products + extra
  // costs like the Alibaba charge) show as a single bill/row instead of separate
  // transactions. The batch link still opens the full product + cost breakdown.
  const paymentGroups = (() => {
    const map = {}
    const order = []
    filteredPayments.forEach(p => {
      const po = pos.find(o => o.id === p.purchase_order_id)
      const batchNo = p.batch_no || po?.batch_no
      const key = batchNo || `po:${p.purchase_order_id}`
      if (!map[key]) { map[key] = { key, batchNo, payments: [] }; order.push(key) }
      map[key].payments.push(p)
    })
    return order.map(k => {
      const grpItem = map[k]
      const payments = grpItem.payments
      const grp = poGroups.find(g => payments.some(p => g.rows.some(r => r.id === p.purchase_order_id)) || (grpItem.batchNo && g.anchor.batch_no === grpItem.batchNo))
      const totalPaid = payments.reduce((s, p) => s + Number(p.amount || 0), 0)
      const slips = payments.flatMap(p => Array.isArray(p.slips) ? p.slips : [])
      const methods = [...new Set(payments.map(p => p.payment_method).filter(Boolean))]
      const references = payments.map(p => p.reference).filter(Boolean)
      const latestDate = payments.map(p => p.payment_date).filter(Boolean).sort().slice(-1)[0] || ''
      const sd = supplierDisplay(payments[0].supplier_id, payments[0].supplier_name)
      return { ...grpItem, grp, payments, totalPaid, slips, methods, references, latestDate, sd }
    })
  })()

  // Barcode labels for one batch: one label per unit ordered, on the same A4
  // sheet of 30 as Inventory → Print all. Each line is matched to its inventory
  // product (by link, else by name) for the barcode and today's sell price.
  function printBatchLabels(g) {
    const byName = new Map(products.map(p => [String(p.name || '').trim().toLowerCase(), p]))
    const picked = [], missing = []
    g.rows.filter(r => r.cost_type !== 'extra').forEach(r => {
      const p = products.find(x => x.id === r.product_id) || byName.get(String(r.product_name || '').trim().toLowerCase())
      if (p && p.barcode) picked.push({ product: p, qty: r.qty })
      else missing.push(r.product_name)
    })
    if (!picked.length) { toast.error('None of these products has a barcode in Inventory yet'); return }
    const qtyOf = new Map(picked.map(x => [x.product, x.qty]))
    const labels = buildLabels(picked.map(x => x.product), p => qtyOf.get(p))
    if (missing.length) toast.error(`${missing.length} product${missing.length > 1 ? 's' : ''} left out — no barcode in Inventory: ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}`)
    printLabelSheet({ labels, title: `Labels — ${g.anchor.batch_no || 'batch'}` })
  }

  // A batch's charges (delivery, freight, duty, fees) shared equally over every
  // piece in it. The database adds the same share to each product's cost and
  // to the cost of pieces already sold; this is only for showing it.
  function chargeEach(rows) {
    const pieces = rows.filter(r => r.cost_type !== 'extra').reduce((s, r) => s + Number(r.qty || 0), 0)
    const fees = rows.filter(r => r.cost_type === 'extra').reduce((s, r) => s + Number(r.total_cost || Number(r.qty || 1) * Number(r.unit_cost || 0)), 0)
    return pieces > 0 ? Math.round(fees / pieces * 100) / 100 : 0
  }

  // ── Figures for one batch, the way Order Analysis shows them ──────────────
  // Landed cost = unit cost + the batch's charges shared equally per piece (the
  // same share the database adds to product cost). Sell price is today's price
  // of the matching inventory product.
  const productByName = new Map(products.map(p => [String(p.name || '').trim().toLowerCase(), p]))
  const productOf = r => products.find(x => x.id === r.product_id) || productByName.get(String(r.product_name || '').trim().toLowerCase()) || null
  const mv0 = n => `MVR ${Math.round(Number(n) || 0).toLocaleString('en-US')}`
  const mv2 = n => `MVR ${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const pct = n => `${(Number(n) || 0).toFixed(1)}%`
  const TARGET = 40
  const marginColor = m => m >= TARGET ? '#1D9E75' : m >= 0 ? '#e6940a' : '#E24B4A'
  function batchFigures(g) {
    const each = chargeEach(g.rows)
    const productRows = g.rows.filter(r => r.cost_type !== 'extra')
    const feeRows = g.rows.filter(r => r.cost_type === 'extra')
    const lines = productRows.map(r => {
      const p = productOf(r)
      const qty = Number(r.qty || 0), unit = Number(r.unit_cost || 0)
      const landed = unit + each
      // the price planned in Order Analysis, else the product's own
      const sell = Number(r.sell_price || 0) > 0 ? Number(r.sell_price) : Number(p?.sell_price || 0)
      const profitUnit = sell - landed
      return { r, p, qty, unit, landed, sell, profitUnit, margin: sell > 0 ? profitUnit / sell * 100 : null,
        totalCost: landed * qty, totalProfit: sell > 0 ? profitUnit * qty : 0, revenue: sell * qty }
    })
    const goods = productRows.reduce((s, r) => s + Number(r.total_cost || Number(r.qty || 0) * Number(r.unit_cost || 0)), 0)
    const extras = feeRows.reduce((s, r) => s + Number(r.total_cost || Number(r.qty || 1) * Number(r.unit_cost || 0)), 0)
    const priced = lines.filter(l => l.sell > 0)
    const revenue = priced.reduce((s, l) => s + l.revenue, 0)
    const pricedCost = priced.reduce((s, l) => s + l.totalCost, 0)
    const profit = revenue - pricedCost
    return { each, productRows, feeRows, lines, goods, extras, landed: goods + extras, revenue, profit,
      margin: revenue > 0 ? profit / revenue * 100 : 0, roi: pricedCost > 0 ? profit / pricedCost * 100 : 0,
      qty: lines.reduce((s, l) => s + l.qty, 0), unpriced: lines.length - priced.length }
  }
  const STATUS_LOOK = {
    pending: { bg: '#FFF8E1', fg: '#b8740a' },
    ordered: { bg: '#EAF2FD', fg: '#2f6fc0' },
    received: { bg: '#E1F5EE', fg: '#1D9E75' },
    cancelled: { bg: '#fef2f2', fg: '#E24B4A' },
  }
  function statusPill(g) {
    const sc = STATUS_LOOK[g.anchor.status] || STATUS_LOOK.pending
    return (
      <div className="po-status" onClick={e => e.stopPropagation()} style={{ position: 'relative', background: sc.bg, borderRadius: 99, padding: '4px 8px 4px 10px', display: 'inline-flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
        <select value={g.anchor.status} onChange={e => updateBatchStatus(g, e.target.value)}
          style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 700, color: sc.fg, cursor: 'pointer', fontFamily: 'inherit', appearance: 'none', paddingRight: 0 }}>
          {STATUSES.map(st => <option key={st.value} value={st.value}>{st.label}</option>)}
        </select>
        <ChevronDown size={13} color={sc.fg} style={{ flexShrink: 0, pointerEvents: 'none' }} />
      </div>
    )
  }

  // A batch as a summary card, like an order analysis card. Opens the batch.
  function renderBatchCard(g) {
    const { anchor } = g
    const f = batchFigures(g)
    const sd = supplierDisplay(anchor.supplier_id, anchor.supplier_name)
    const needsStockSync = anchor.status === 'received' && f.productRows.some(r => !r.stock_added)
    return (
      <div key={g.key} onClick={() => setOpenKey(g.key)}
        style={{ background: '#fff', border: '1px solid #eee', borderRadius: 14, padding: '18px 20px', cursor: 'pointer', transition: 'box-shadow .15s, transform .15s' }}
        onMouseEnter={e => { e.currentTarget.style.boxShadow = '0 6px 20px rgba(0,0,0,0.07)'; e.currentTarget.style.transform = 'translateY(-2px)' }}
        onMouseLeave={e => { e.currentTarget.style.boxShadow = 'none'; e.currentTarget.style.transform = 'none' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14.5, fontWeight: 700, color: '#0d1b2a', letterSpacing: '-0.2px' }}>{anchor.batch_no || 'Batch order'}{analysisByBatch[g.key]?.name ? ` · ${analysisByBatch[g.key].name}` : ''}</div>
            <div style={{ fontSize: 11.5, color: '#bbb', marginTop: 3 }}>
              {sd.main || '—'} · {anchor.order_date || ''}{anchor.expected_date && (anchor.status === 'pending' || anchor.status === 'ordered') ? ` · expected ${anchor.expected_date}` : ''}
            </div>
          </div>
          {statusPill(g)}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 10, overflow: 'hidden' }}>
          {f.productRows.slice(0, 10).map(r => r.image_url
            ? <img key={r.id} src={r.image_url} alt="" title={`${r.product_name} ×${r.qty}`} style={{ width: 26, height: 26, objectFit: 'contain', borderRadius: 6, border: '1px solid #f0f0f0', background: '#fff', flexShrink: 0 }} onError={e => e.target.style.display = 'none'} />
            : <div key={r.id} title={r.product_name} style={{ width: 26, height: 26, borderRadius: 6, background: '#f2f2f2', flexShrink: 0 }} />)}
          {f.productRows.length > 10 && <span style={{ fontSize: 11, color: '#aaa', fontWeight: 700, marginLeft: 2 }}>+{f.productRows.length - 10}</span>}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, padding: '10px 0', borderTop: '1px solid #f5f5f5' }}>
          {[['Products', f.productRows.length, '#0d1b2a'], ['Cost', mv0(f.landed), '#0d1b2a'], ['Profit', mv0(f.profit), f.profit >= 0 ? '#1D9E75' : '#E24B4A']].map(([l, v, c]) => (
            <div key={l}>
              <div style={{ fontSize: 10, color: '#ccc', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 700 }}>{l}</div>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: c, marginTop: 2 }}>{v}</div>
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 11.5, color: marginColor(f.margin), fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>
            {f.revenue > 0 ? <>{pct(f.margin)} margin</> : <span style={{ color: '#bbb' }}>No sell prices yet</span>}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={e => e.stopPropagation()}>
            {needsStockSync && (
              <button onClick={() => manualSyncStock(g)} title="Add these items to inventory"
                style={{ background: '#FFF3D6', color: '#b8740a', border: 'none', borderRadius: 99, cursor: 'pointer', padding: '2px 9px', fontSize: 11, fontWeight: 700, fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 4 }}>
                <Truck size={11} /> Add to stock
              </button>
            )}
            {payStatusBadgeForGroup(g)}
            <button onClick={() => delGroup(g)} title="Delete order" style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4, display: 'flex' }}>
              <Trash2 size={14} color="#d5cfc6" />
            </button>
          </div>
        </div>
      </div>
    )
  }

  // One batch on its own page, laid out like an order analysis.
  function renderBatchDetail(g) {
    const { anchor } = g
    const f = batchFigures(g)
    const sd = supplierDisplay(anchor.supplier_id, anchor.supplier_name)
    const paid = paidForGroup(g)
    const due = Math.max(0, g.total - paid)
    const needsStockSync = anchor.status === 'received' && f.productRows.some(r => !r.stock_added)
    const cell = { padding: '12px 12px', textAlign: 'right', whiteSpace: 'nowrap', borderTop: '1px solid #f5f5f5', verticalAlign: 'middle' }
    const box = { display: 'inline-block', minWidth: 64, padding: '6px 10px', borderRadius: 7, background: '#f8f7f4', textAlign: 'right' }
    return (
      <div>
        <button onClick={() => setOpenKey(null)}
          style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', color: '#888', fontSize: 13, fontFamily: 'inherit', padding: 0, marginBottom: 14 }}>
          <ArrowLeft size={15} /> All batch orders
        </button>

        <PageHeader
          title={anchor.batch_no || 'Batch order'}
          subtitle={`${sd.main || '—'}${sd.sub ? ` (${sd.sub})` : ''} · ${f.productRows.length} product${f.productRows.length === 1 ? '' : 's'} · ${f.qty} units · ordered ${anchor.order_date || '—'}`}
          action={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {statusPill(g)}
              {needsStockSync && <Button variant="ghost" onClick={() => manualSyncStock(g)}><Truck size={14} /> Add to stock</Button>}
              <Button variant="ghost" onClick={() => printBatchLabels(g)}><Printer size={14} /> Labels</Button>
              <Button variant="ghost" onClick={() => openEditGroup(g)}><Pencil size={14} /> Edit</Button>
              <Button variant="danger" onClick={async () => { await delGroup(g); setOpenKey(null) }}><Trash2 size={14} /> Delete</Button>
              <Button onClick={() => openGroupPayModal(g)}><CreditCard size={14} /> Payment</Button>
            </div>
          }
        />

        {analysisByBatch[g.key] && (
          <Card style={{ marginBottom: 18, background: '#f2faf5', border: '1px solid #cfe8db', display: 'flex', alignItems: 'center', gap: 10 }}>
            <Calculator size={17} color="#1D9E75" />
            <span style={{ fontSize: 13, color: '#2c7a54' }}>
              This batch came from the order analysis <b>{analysisByBatch[g.key].name || 'Order analysis'}</b>, and the two are kept the same.{' '}
              <button onClick={() => openAnalysis(analysisByBatch[g.key].id)}
                style={{ background: 'none', border: 'none', padding: 0, color: '#1D9E75', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', fontSize: 'inherit', textDecoration: 'underline' }}>Open the analysis</button>
            </span>
          </Card>
        )}

        {/* Headline numbers */}
        <div className="grid-collapse" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 18 }}>
          {[
            { label: 'Total cost', value: mv0(f.landed), sub: `${mv0(f.goods)} goods + ${mv0(f.extras)} extra costs`, color: '#0d1b2a' },
            { label: 'If sold all', value: mv0(f.revenue), sub: `${f.qty} units at today's sell prices${f.unpriced ? ` · ${f.unpriced} without a price` : ''}`, color: '#378ADD' },
            { label: 'Total profit', value: mv0(f.profit), sub: `${f.productRows.length} product${f.productRows.length === 1 ? '' : 's'}`, color: f.profit >= 0 ? '#1D9E75' : '#E24B4A' },
            { label: 'Total margin', value: pct(f.margin), sub: `${pct(f.roi)} return · target ${TARGET}%`, color: marginColor(f.margin) },
          ].map(m => (
            <div key={m.label} style={{ background: '#fff', border: '1px solid #eee', borderRadius: 14, padding: '16px 18px' }}>
              <div style={{ fontSize: 10.5, color: '#bbb', textTransform: 'uppercase', letterSpacing: '0.6px', fontWeight: 700, marginBottom: 5 }}>{m.label}</div>
              <div style={{ fontSize: 23, fontWeight: 800, color: m.color, letterSpacing: '-0.8px', lineHeight: 1.1 }}>{m.value}</div>
              <div style={{ fontSize: 11.5, color: '#aaa', marginTop: 4 }}>{m.sub}</div>
            </div>
          ))}
        </div>

        {/* Batch details + extra costs */}
        <div style={{ display: 'grid', gridTemplateColumns: '1.25fr 1fr', gap: 14, marginBottom: 18, alignItems: 'start' }} className="grid-collapse">
          <Card>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#0d1b2a', marginBottom: 12 }}>Batch details</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 14 }}>
              {[
                ['Supplier', `${sd.main || '—'}${sd.sub ? ` (${sd.sub})` : ''}`],
                ['Ordered', anchor.order_date || '—'],
                ['Expected', anchor.expected_date || '—'],
                ['Order total', mv2(g.total)],
                ['Paid', mv2(paid)],
                ['Still to pay', due > 0.005 ? mv2(due) : 'Nothing'],
              ].map(([l, v]) => (
                <div key={l}>
                  <div style={{ fontSize: 10.5, color: '#999', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 700, marginBottom: 5 }}>{l}</div>
                  <div style={{ fontSize: 13.5, fontWeight: 600, color: l === 'Still to pay' && due > 0.005 ? '#E24B4A' : '#0d1b2a' }}>{v}</div>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14 }}>
              <span style={{ fontSize: 11.5, color: '#999' }}>Payment:</span> {payStatusBadgeForGroup(g)}
            </div>
            {anchor.notes && <div style={{ fontSize: 12.5, color: '#666', marginTop: 12, whiteSpace: 'pre-wrap' }}>{anchor.notes}</div>}
          </Card>
          <Card>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#0d1b2a', marginBottom: 2 }}>Extra costs</div>
            <div style={{ fontSize: 11.5, color: '#aaa', marginBottom: 12 }}>Delivery, shipping, duty and fees — shared equally over every piece in the batch</div>
            {f.feeRows.length === 0 ? (
              <div style={{ fontSize: 12.5, color: '#bbb', padding: '6px 0 2px' }}>None on this batch. Add them with Edit.</div>
            ) : f.feeRows.map(r => (
              <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid #f5f5f5', fontSize: 13 }}>
                <span style={{ color: '#555' }}>{r.product_name || 'Other'}</span>
                <span style={{ fontWeight: 600 }}>{mv2(Number(r.total_cost || Number(r.qty || 1) * Number(r.unit_cost || 0)))}</span>
              </div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0 0', fontSize: 13, fontWeight: 700 }}>
              <span>Total extra costs</span><span>{mv2(f.extras)}</span>
            </div>
            {f.extras > 0 && f.qty > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0 0', fontSize: 12.5, color: '#b8740a', fontWeight: 600 }}>
                <span>Each piece ({f.qty})</span><span>+ {mv2(f.each)}</span>
              </div>
            )}
          </Card>
        </div>

        {/* Products */}
        <div style={{ fontSize: 12, fontWeight: 700, color: '#0d1b2a', marginBottom: 10 }}>Products in this batch</div>
        <Card style={{ padding: 0, overflow: 'clip', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, padding: '13px 18px', background: '#fbfaf8', borderBottom: '1px solid #f0ece6', flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontWeight: 800, color: '#0d1b2a', fontSize: 14 }}>{sd.main || '—'}</div>
              <div style={{ color: '#aaa', marginTop: 2, fontSize: 11.5 }}>{f.productRows.length} product{f.productRows.length === 1 ? '' : 's'} · {f.qty} units</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
              {[['Cost', mv0(f.landed), '#0d1b2a'], ['If sold all', mv0(f.revenue), '#378ADD'], ['Profit', mv0(f.profit), f.profit >= 0 ? '#1D9E75' : '#E24B4A'], ['Margin', pct(f.margin), marginColor(f.margin)]].map(([l, v, c]) => (
                <div key={l} style={{ textAlign: 'right' }}>
                  <div style={{ color: '#c4bcb0', textTransform: 'uppercase', letterSpacing: '0.6px', fontWeight: 700, fontSize: 10 }}>{l}</div>
                  <div style={{ fontWeight: 800, color: c, marginTop: 1, fontSize: 15 }}>{v}</div>
                </div>
              ))}
            </div>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr>
                  {['Product', 'Qty', 'Unit cost', 'Landed cost', 'Sell price', 'Profit / unit', 'Margin', 'Total cost', 'Total profit', 'Stock'].map((h, i) => (
                    <th key={h} style={{ padding: '10px 12px', textAlign: i === 0 || i === 9 ? 'left' : 'right', fontWeight: 700, color: '#aaa', fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.5px', whiteSpace: 'nowrap' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {f.lines.map(l => {
                  const m = productMeta(l.r)
                  const chips = [m.brand, m.pieces && `${m.pieces} pcs`, m.sizes].filter(Boolean)
                  return (
                    <tr key={l.r.id}>
                      <td style={{ ...cell, textAlign: 'left', whiteSpace: 'normal', minWidth: 220 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          {l.r.image_url
                            ? <img src={l.r.image_url} alt="" style={{ width: 48, height: 48, objectFit: 'contain', borderRadius: 8, border: '1px solid #f0f0f0', background: '#fff', flexShrink: 0 }} onError={e => e.target.style.display = 'none'} />
                            : <div style={{ width: 48, height: 48, borderRadius: 8, background: '#f2f2f2', flexShrink: 0 }} />}
                          <div>
                            <div style={{ fontWeight: 600, color: '#0d1b2a' }}>{l.r.product_name}</div>
                            {chips.length > 0 && <div style={{ fontSize: 11, color: '#a39d93', marginTop: 2 }}>{chips.join(' · ')}</div>}
                          </div>
                        </div>
                      </td>
                      <td style={cell}><span style={{ ...box, minWidth: 44 }}>{l.qty}</span></td>
                      <td style={cell}><span style={box}>{l.unit.toFixed(2)}</span></td>
                      <td style={{ ...cell, color: '#666' }} title={l.landed !== l.unit ? `${l.unit.toFixed(2)} + ${f.each.toFixed(2)} extra costs` : undefined}>{mv2(l.landed)}</td>
                      <td style={cell}>{l.sell > 0 ? <span style={box}>{l.sell.toFixed(2)}</span> : <span style={{ color: '#ccc' }}>—</span>}</td>
                      <td style={{ ...cell, fontWeight: 700, color: l.sell > 0 ? (l.profitUnit >= 0 ? '#1D9E75' : '#E24B4A') : '#ccc' }}>{l.sell > 0 ? mv2(l.profitUnit) : '—'}</td>
                      <td style={{ ...cell, fontWeight: 700, color: l.margin == null ? '#ccc' : marginColor(l.margin) }}>{l.margin == null ? '—' : pct(l.margin)}</td>
                      <td style={{ ...cell, color: '#666' }}>{mv0(l.totalCost)}</td>
                      <td style={{ ...cell, fontWeight: 700, color: l.sell > 0 ? (l.totalProfit >= 0 ? '#1D9E75' : '#E24B4A') : '#ccc' }}>{l.sell > 0 ? mv0(l.totalProfit) : '—'}</td>
                      <td style={{ ...cell, textAlign: 'left', color: '#888', fontSize: 12 }}>
                        {l.p ? <>{l.p.stock_qty} in stock</> : <span style={{ color: '#bbb' }}>Not in inventory yet</span>}
                        {l.r.stock_added && <div style={{ fontSize: 11, color: '#1D9E75' }}>Added to stock</div>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    )
  }

  // Compact table row (table view)
  function renderTableRow(g) {
    const { anchor, rows } = g
    const productRows = rows.filter(r => r.cost_type !== 'extra')
    const feeRows = rows.filter(r => r.cost_type === 'extra')
    const totalQty = productRows.reduce((s, r) => s + Number(r.qty || 0), 0)
    const sd = supplierDisplay(anchor.supplier_id, anchor.supplier_name)
    const statusColors = { pending: { bg: '#FFF8E1', fg: '#b8740a' }, ordered: { bg: '#EAF2FD', fg: '#2f6fc0' }, received: { bg: '#E1F5EE', fg: '#1D9E75' }, cancelled: { bg: '#fef2f2', fg: '#E24B4A' } }
    const sc = statusColors[anchor.status] || statusColors.pending
    return (
      <tr key={g.key} style={{ borderBottom: '1px solid #f0f0f0' }}>
        <td style={{ padding: '10px 12px', verticalAlign: 'middle' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Avatar name={sd.main} size={28} />
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontWeight: 600, color: '#0d1b2a', fontSize: 13 }}>{sd.main || '—'}</span>
                {anchor.batch_no && <span style={{ fontSize: 10, fontWeight: 700, color: '#7F77DD', background: '#7F77DD18', padding: '1px 6px', borderRadius: 99 }}>{anchor.batch_no}</span>}
              </div>
              <div style={{ fontSize: 11, color: '#aaa' }}>{anchor.order_date}</div>
            </div>
          </div>
        </td>
        <td onClick={() => setProductsModal(g)} title="View all products" style={{ padding: '10px 12px', verticalAlign: 'middle', color: '#666', fontSize: 12, maxWidth: 240, cursor: 'pointer' }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'block' }}>
            {productRows.map(r => `${r.product_name} ×${r.qty}`).join(', ')}{feeRows.length ? ` · +${feeRows.length} cost${feeRows.length > 1 ? 's' : ''}` : ''}
          </span>
          <span style={{ fontSize: 10.5, color: '#FFA500', fontWeight: 700 }}>View all {productRows.length} →</span>
        </td>
        <td style={{ padding: '10px 12px', verticalAlign: 'middle', fontWeight: 700 }}>{totalQty}</td>
        <td style={{ padding: '10px 12px', verticalAlign: 'middle', fontWeight: 700, color: '#0d1b2a' }}>MVR {g.total.toFixed(2)}</td>
        <td style={{ padding: '10px 12px', verticalAlign: 'middle' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 1, background: sc.bg, borderRadius: 99, padding: '4px 6px 4px 8px' }}>
            <select value={anchor.status} onChange={e => updateBatchStatus(g, e.target.value)}
              style={{ border: 'none', background: 'transparent', color: sc.fg, fontWeight: 700, fontSize: 11, cursor: 'pointer', fontFamily: 'inherit', appearance: 'none', padding: 0 }}>
              {STATUSES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            <ChevronDown size={12} color={sc.fg} style={{ flexShrink: 0, pointerEvents: 'none' }} />
          </div>
        </td>
        <td style={{ padding: '10px 12px', verticalAlign: 'middle' }}>{payStatusBadgeForGroup(g)}</td>
        <td style={{ padding: '10px 12px', verticalAlign: 'middle' }}>
          <div style={{ display: 'flex', gap: 5 }}>
            <button onClick={() => openGroupPayModal(g)} title="Record payment" className="icon-btn primary" style={{ background: '#FFA500', border: 'none', borderRadius: 7, cursor: 'pointer', padding: 6, display: 'flex', color: '#fff' }}><CreditCard size={13} /></button>
            <button onClick={() => openEditGroup(g)} title="Edit order" style={{ background: '#fff', border: '1px solid #e0e0e0', borderRadius: 7, cursor: 'pointer', padding: 6, display: 'flex', color: '#666' }}><Pencil size={13} /></button>
            <button onClick={() => delGroup(g)} title="Delete order" style={{ background: '#fff', border: '1px solid #f3d6d6', borderRadius: 7, cursor: 'pointer', padding: 6, display: 'flex', color: '#E24B4A' }}><Trash2 size={13} /></button>
          </div>
        </td>
      </tr>
    )
  }

  const openGroup = openKey ? poGroups.find(g => g.key === openKey) : null

  return (
    <div>
      <style>{`
        @media (max-width: 600px) {
          .po-status select { font-size: 11px !important; }
          .po-status { padding: 3px 6px 3px 8px !important; }
          .po-total { min-width: 0 !important; }
        }
      `}</style>
      {openGroup ? renderBatchDetail(openGroup) : <>
      <PageHeader
        title="Batch Orders"
        subtitle={`MVR ${totalSpend.toFixed(2)} received · MVR ${pendingValue.toFixed(2)} pending`}
        action={
          <div style={{ display: 'flex', gap: 8 }}>
            <Button variant="ghost" onClick={() => setSupplierModal(true)}><Plus size={15} /> Supplier</Button>
            <Button onClick={openBatchAdd}><Plus size={15} /> Batch order</Button>
          </div>
        }
      />

      {/* Low stock suggestion banner */}
      {lowStockProducts.length > 0 && (restockOpen ? (
        <div style={{ background: '#FFF8E1', border: '1px solid #FAEEDA', borderRadius: 12, padding: '14px 18px', marginBottom: 20, display: 'flex', gap: 14, alignItems: 'center' }}>
          <div style={{ background: '#FBE6BE', borderRadius: 10, padding: 9, flexShrink: 0, display: 'flex' }}>
            <AlertTriangle size={18} color="#f57f17" />
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#854F0B', marginBottom: 4 }}>
              {lowStockProducts.length} {lowStockProducts.length === 1 ? 'product needs' : 'products need'} restocking
            </div>
            <div style={{ fontSize: 12, color: '#a16d0a' }}>
              {lowStockProducts.slice(0, 5).map(p => `${p.name} (${p.stock_qty})`).join(' · ')}
              {lowStockProducts.length > 5 && ` and ${lowStockProducts.length - 5} more...`}
            </div>
          </div>
          <Button onClick={openBatchAdd}>Create batch order</Button>
          <button onClick={closeRestock} title="Hide — stays closed"
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#a16d0a', padding: 4, display: 'flex', flexShrink: 0 }}>
            <X size={16} />
          </button>
        </div>
      ) : (
        <button onClick={openRestock} title="Show which products need restocking"
          style={{ width: '100%', textAlign: 'left', background: '#FFF8E1', border: '1px solid #FAEEDA', borderRadius: 12, padding: '10px 14px', marginBottom: 20, display: 'flex', gap: 10, alignItems: 'center', cursor: 'pointer', fontFamily: 'inherit' }}>
          <AlertTriangle size={15} color="#f57f17" style={{ flexShrink: 0 }} />
          <span style={{ fontSize: 12.5, fontWeight: 600, color: '#854F0B' }}>
            {lowStockProducts.length} {lowStockProducts.length === 1 ? 'product needs' : 'products need'} restocking
          </span>
          <span style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 600, color: '#f57f17' }}>Show</span>
        </button>
      ))}

      {/* Suppliers chips — click to filter the list by supplier */}
      {suppliers.length > 0 && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 20, flexWrap: 'wrap', alignItems: 'center' }}>
          {suppliers.map(s => {
            const main = s.contact_name || s.name
            const sub = (s.contact_name && s.name && s.name.trim().toLowerCase() !== s.contact_name.trim().toLowerCase()) ? s.name : ''
            const active = supplierFilter === s.id
            // Short, modern pills: just a coloured dot + the name. Company and phone
            // stay in the tooltip so the chips stay small and wrap several per row.
            return (
            <button key={s.id} onClick={() => setSupplierFilter(active ? null : s.id)}
              title={`${main}${sub ? ` · ${sub}` : ''}${s.phone ? ` · ${s.phone}` : ''}`}
              style={{ background: active ? '#FFF3D6' : '#fff', border: `1px solid ${active ? '#FFA500' : '#ececec'}`, borderRadius: 99, padding: '4px 11px', fontSize: 12, fontWeight: 600, color: active ? '#0d1b2a' : '#555', display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontFamily: 'inherit', transition: 'all 0.15s', lineHeight: 1.4, whiteSpace: 'nowrap' }}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: active ? '#FFA500' : '#c9c4bc', flexShrink: 0 }} />
              {main}
              {active && <X size={12} color="#FFA500" style={{ flexShrink: 0 }} />}
            </button>
            )
          })}
          {supplierFilter && (
            <button onClick={() => setSupplierFilter(null)} style={{ background: 'none', border: 'none', color: '#FFA500', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>Clear filter</button>
          )}
        </div>
      )}

      <Card>
        {/* Search */}
        <div style={{ marginBottom: 14, position: 'relative', maxWidth: 360 }}>
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search batch no, supplier or product…"
            style={{ width: '100%', padding: '9px 30px 9px 13px', border: '1px solid #e6e6e6', borderRadius: 10, fontSize: 13, fontFamily: 'inherit', boxSizing: 'border-box', background: '#fafafa' }}
          />
          {search && (
            <button onClick={() => setSearch('')} title="Clear" style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#bbb', display: 'flex', padding: 2 }}>
              <X size={15} />
            </button>
          )}
        </div>
        {/* Tabs: Ongoing | History */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 18, borderBottom: '1px solid #f0f0f0', flexWrap: 'wrap', rowGap: 6 }}>
          {[{ k: 'ongoing', label: 'Ongoing', count: ongoingGroups.length }, { k: 'history', label: 'History', count: historyGroups.length }].map(t => {
            const active = viewTab === t.k
            return (
              <button key={t.k} onClick={() => setViewTab(t.k)} style={{
                background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit',
                padding: '9px 16px', fontSize: 13, fontWeight: 700, marginBottom: -1,
                color: active ? '#FFA500' : '#999',
                borderBottom: active ? '2px solid #FFA500' : '2px solid transparent',
                display: 'flex', alignItems: 'center', gap: 7,
              }}>
                {t.label}
                <span style={{ fontSize: 11, fontWeight: 700, background: active ? '#FFF3D6' : '#f0f0f0', color: active ? '#b8740a' : '#aaa', borderRadius: 99, padding: '1px 7px' }}>{t.count}</span>
              </button>
            )
          })}
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10 }}>
            {viewTab === 'ongoing' && ongoingGroups.length > 0 && (
              <Button variant="ghost" size="sm" onClick={markAllReceived}>
                <Truck size={13} /> Mark all received
              </Button>
            )}
            {/* View switcher */}
            <div style={{ display: 'flex', gap: 2, background: '#f5f5f5', borderRadius: 9, padding: 3 }}>
              {[{ k: 'detailed', icon: LayoutGrid, title: 'Card view' }, { k: 'table', icon: List, title: 'List view' }].map(v => {
                const Icon = v.icon
                const active = listView === v.k
                return (
                  <button key={v.k} onClick={() => switchView(v.k)} title={v.title}
                    style={{ background: active ? '#fff' : 'transparent', border: 'none', borderRadius: 7, cursor: 'pointer', padding: '6px 9px', display: 'flex', alignItems: 'center', color: active ? '#FFA500' : '#999', boxShadow: active ? '0 1px 3px rgba(0,0,0,0.1)' : 'none' }}>
                    <Icon size={15} />
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {loading ? <Spinner /> : poGroups.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '56px 0', color: '#c4c4c4', fontSize: 14 }}>
            <Package size={36} color="#e0e0e0" style={{ marginBottom: 12 }} />
            <div style={{ fontWeight: 500 }}>No purchase orders yet. Click 'Batch order' to create one.</div>
          </div>
        ) : displayGroups.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '48px 0', color: '#c4c4c4', fontSize: 14 }}>
            <Package size={32} color="#e0e0e0" style={{ marginBottom: 10 }} />
            <div style={{ fontWeight: 500 }}>{viewTab === 'history' ? 'No completed orders yet. Received orders appear here.' : 'No ongoing orders. All caught up!'}</div>
          </div>
        ) : listView === 'table' ? (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr>{['Supplier', 'Products', 'Qty', 'Total', 'Status', 'Payment', ''].map(h => (
                  <th key={h} style={{ textAlign: 'left', padding: '8px 12px', fontSize: 10, color: '#bbb', borderBottom: '2px solid #f0f0f0', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.6px', whiteSpace: 'nowrap' }}>{h}</th>
                ))}</tr>
              </thead>
              <tbody>
                {displayGroups.map(g => renderTableRow(g))}
              </tbody>
            </table>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 300px), 1fr))', gap: 14, alignItems: 'start' }}>
            {displayGroups.map(g => renderBatchCard(g))}
          </div>
        )}
      </Card>
      </>}

      {/* Batch order modal */}
      {batchModal && (
        <Modal title="Create batch purchase order" subtitle="Order multiple products from a supplier in one go" onClose={() => setBatchModal(false)} width={780}>
          <FormRow>
            <Select label="Supplier" value={batchForm.supplier_id} onChange={handleSupplierChange}
              options={[{ value: '', label: '— Select or type below —' }, ...suppliers.map(s => ({ value: s.id, label: s.contact_name ? `${s.contact_name} (${s.name})` : s.name }))]} />
            <Input label="Order date" type="date" value={batchForm.order_date} onChange={e => setBatchForm(p => ({ ...p, order_date: e.target.value }))} />
            <Input label="Expected delivery" type="date" value={batchForm.expected_date} onChange={e => setBatchForm(p => ({ ...p, expected_date: e.target.value }))} />
          </FormRow>

          {/* Items table */}
          <div style={{ marginTop: 16, marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: '#666', textTransform: 'uppercase', letterSpacing: '0.4px' }}>Items ({batchForm.items.length})</span>
              <Button variant="ghost" size="sm" onClick={addItem}><Plus size={13} /> Add item</Button>
            </div>
            <div style={{ border: '1px solid #eee', borderRadius: 10, overflow: 'visible' }}>
              <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: '#fafafa' }}>
                    <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 600, color: '#999', fontSize: 11, textTransform: 'uppercase' }}>Product</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 600, color: '#999', fontSize: 11, textTransform: 'uppercase' }}>Stock</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 600, color: '#999', fontSize: 11, textTransform: 'uppercase', width: 80 }}>Qty</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 600, color: '#999', fontSize: 11, textTransform: 'uppercase', width: 110 }}>Unit cost</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 600, color: '#999', fontSize: 11, textTransform: 'uppercase', width: 110 }}>Total</th>
                    <th style={{ width: 40 }}></th>
                  </tr>
                </thead>
                <tbody>
                  {batchForm.items.map((item, idx) => (
                    <tr key={idx} style={{ borderTop: '1px solid #f5f5f5' }}>
                      <td style={{ padding: 6 }}>
                        {item.product_id ? (
                          <div style={{ display:'flex', alignItems:'center', gap:6, padding:'4px 8px', border:'1px solid #ddd', borderRadius:6, background:'#fff' }}>
                            {item.image_url && <img src={item.image_url} style={{width:24,height:24,objectFit:'contain',borderRadius:4}} onError={e=>e.target.style.display='none'} />}
                            <span style={{flex:1,fontSize:12,color:'#0d1b2a'}}>{item.product_name}</span>
                            <button onClick={() => updateItem(idx,'product_id','')} style={{background:'none',border:'none',cursor:'pointer',color:'#aaa',padding:0}}><X size={12}/></button>
                          </div>
                        ) : (
                          <div style={{position:'relative'}}>
                            <input
                              value={itemSearch[idx]||''}
                              onChange={e => setItemSearch(p=>({...p,[idx]:e.target.value}))}
                              onFocus={() => setFocusedRow(idx)}
                              onBlur={() => setTimeout(() => setFocusedRow(f => f === idx ? null : f), 180)}
                              placeholder="Search product..."
                              style={{width:'100%',padding:'6px 8px',border:'1px solid #ddd',borderRadius:6,fontSize:12,fontFamily:'inherit',boxSizing:'border-box'}}
                              autoFocus={idx===batchForm.items.length-1}
                            />
                            {(focusedRow === idx || (itemSearch[idx]||'').length > 0) && (() => {
                              const q = (itemSearch[idx]||'').toLowerCase()
                              const suppId = batchForm.supplier_id
                              const catItems = supplierCatalog
                                .filter(p => (!suppId || p.supplier_id === suppId) && (!q || p.product_name?.toLowerCase().includes(q)))
                              const invItems = products
                                .filter(p => !q || p.name?.toLowerCase().includes(q))
                                .slice(0, q ? 20 : 5)
                              const total = catItems.length + invItems.length
                              if (total === 0) return null
                              return (
                                <div style={{position:'absolute',top:'100%',left:0,right:0,marginTop:4,background:'#fff',border:'1px solid #e0e0e0',borderRadius:8,boxShadow:'0 8px 28px rgba(0,0,0,0.16)',zIndex:9999,maxHeight:300,overflowY:'auto'}}>
                                  {catItems.length > 0 && <div style={{padding:'4px 10px',fontSize:10,fontWeight:700,color:'#FFA500',textTransform:'uppercase',letterSpacing:'0.5px',borderBottom:'1px solid #f5f5f5'}}>Supplier Catalog</div>}
                                  {catItems.map(p => (
                                    <div key={'cat:'+p.id} onClick={() => { updateItem(idx,'product_id','cat:'+p.id); setItemSearch(s=>({...s,[idx]:''})) }}
                                      style={{display:'flex',alignItems:'center',gap:8,padding:'7px 10px',cursor:'pointer',fontSize:12,color:'#0d1b2a',borderBottom:'1px solid #f9f9f9'}}
                                      onMouseEnter={e=>e.currentTarget.style.background='#FFF8E0'}
                                      onMouseLeave={e=>e.currentTarget.style.background=''}>
                                      {p.image_url && <img src={p.image_url} style={{width:22,height:22,objectFit:'contain',borderRadius:4,flexShrink:0}} onError={e=>e.target.style.display='none'} />}
                                      <div style={{flex:1}}>
                                        <div>{p.product_name}</div>
                                        {p.cost_price && <div style={{fontSize:10,color:'#aaa'}}>Cost: MVR {Number(p.cost_price).toFixed(2)}</div>}
                                      </div>
                                      {p.sku && <span style={{fontSize:10,color:'#ccc'}}>{p.sku}</span>}
                                    </div>
                                  ))}
                                  {invItems.length > 0 && <div style={{padding:'4px 10px',fontSize:10,fontWeight:700,color:'#378ADD',textTransform:'uppercase',letterSpacing:'0.5px',borderBottom:'1px solid #f5f5f5',marginTop:catItems.length?4:0}}>Inventory</div>}
                                  {invItems.map(p => (
                                    <div key={p.id} onClick={() => { updateItem(idx,'product_id',p.id); setItemSearch(s=>({...s,[idx]:''})) }}
                                      style={{display:'flex',alignItems:'center',gap:8,padding:'7px 10px',cursor:'pointer',fontSize:12,color:'#0d1b2a',borderBottom:'1px solid #f9f9f9'}}
                                      onMouseEnter={e=>e.currentTarget.style.background='#f0f7ff'}
                                      onMouseLeave={e=>e.currentTarget.style.background=''}>
                                      <div style={{flex:1}}>
                                        <div>{p.name}</div>
                                        <div style={{fontSize:10,color:'#aaa'}}>Stock: {p.stock_qty}</div>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )
                            })()}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '6px 10px', textAlign: 'right', color: item.current_stock <= 10 ? '#c62828' : '#888' }}>
                        {item.product_id ? item.current_stock : '—'}
                      </td>
                      <td style={{ padding: 6 }}>
                        <input type="number" min="1" value={item.qty} onChange={e => updateItem(idx, 'qty', e.target.value)}
                          style={{ width: '100%', padding: '6px 8px', border: '1px solid #ddd', borderRadius: 6, fontSize: 12, fontFamily: 'inherit', textAlign: 'right' }} />
                      </td>
                      <td style={{ padding: 6 }}>
                        <input type="number" step="0.01" min="0" value={item.unit_cost} onChange={e => updateItem(idx, 'unit_cost', e.target.value)}
                          style={{ width: '100%', padding: '6px 8px', border: '1px solid #ddd', borderRadius: 6, fontSize: 12, fontFamily: 'inherit', textAlign: 'right' }} />
                      </td>
                      <td style={{ padding: '6px 10px', textAlign: 'right', fontWeight: 600 }}>
                        MVR {(parseFloat(item.qty || 0) * parseFloat(item.unit_cost || 0)).toFixed(2)}
                      </td>
                      <td>
                        <button onClick={() => removeItem(idx)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#c62828', padding: 4 }}>
                          <X size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr style={{ background: '#fafafa', borderTop: '2px solid #eee' }}>
                    <td colSpan={4} style={{ padding: '10px', fontWeight: 700, color: '#0d1b2a' }}>Batch total</td>
                    <td style={{ padding: '10px', textAlign: 'right', fontWeight: 700, color: '#FFA500' }}>MVR {batchTotal.toFixed(2)}</td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Additional costs */}
          <div style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: '#666', textTransform: 'uppercase', letterSpacing: '0.4px' }}>Additional costs ({(batchForm.extraCosts || []).length})</span>
              <Button variant="ghost" size="sm" onClick={addCost}><Plus size={13} /> Add cost</Button>
            </div>
            {(batchForm.extraCosts || []).length > 0 && (
              <div style={{ border: '1px solid #eee', borderRadius: 10, overflow: 'hidden' }}>
                <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: '#fafafa' }}>
                      <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 600, color: '#999', fontSize: 11, textTransform: 'uppercase' }}>Cost type</th>
                      <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 600, color: '#999', fontSize: 11, textTransform: 'uppercase', width: 140 }}>Amount (MVR)</th>
                      <th style={{ width: 40 }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {(batchForm.extraCosts || []).map((c, idx) => (
                      <tr key={idx} style={{ borderTop: '1px solid #f5f5f5' }}>
                        <td style={{ padding: 6 }}>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <select value={c.type} onChange={e => updateCost(idx, 'type', e.target.value)}
                              style={{ flex: c.type === 'Other' ? '0 0 130px' : 1, padding: '6px 8px', border: '1px solid #ddd', borderRadius: 6, fontSize: 12, fontFamily: 'inherit', background: '#fff' }}>
                              {COST_TYPES.map(o => <option key={o} value={o}>{o}</option>)}
                            </select>
                            {c.type === 'Other' && (
                              <input value={c.label} onChange={e => updateCost(idx, 'label', e.target.value)} placeholder="Specify cost..."
                                style={{ flex: 1, padding: '6px 8px', border: '1px solid #ddd', borderRadius: 6, fontSize: 12, fontFamily: 'inherit' }} />
                            )}
                          </div>
                        </td>
                        <td style={{ padding: 6 }}>
                          <input type="number" step="0.01" min="0" value={c.amount} onChange={e => updateCost(idx, 'amount', e.target.value)} placeholder="0.00"
                            style={{ width: '100%', padding: '6px 8px', border: '1px solid #ddd', borderRadius: 6, fontSize: 12, fontFamily: 'inherit', textAlign: 'right', boxSizing: 'border-box' }} />
                        </td>
                        <td>
                          <button onClick={() => removeCost(idx)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#c62828', padding: 4 }}>
                            <X size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Grand total summary */}
          {batchCostsTotal > 0 && (
            <div style={{ background: '#FFF8E0', border: '1px solid #FAEEDA', borderRadius: 10, padding: '12px 16px', marginBottom: 16, fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', color: '#888', marginBottom: 5 }}><span>Products</span><span>MVR {batchItemsTotal.toFixed(2)}</span></div>
              <div style={{ display: 'flex', justifyContent: 'space-between', color: '#888', marginBottom: 8 }}><span>Additional costs</span><span>MVR {batchCostsTotal.toFixed(2)}</span></div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, color: '#0d1b2a', borderTop: '1px solid #FAEEDA', paddingTop: 8 }}><span>Grand total</span><span style={{ color: '#FFA500' }}>MVR {batchTotal.toFixed(2)}</span></div>
            </div>
          )}

          <div style={{ background: '#f8f7f4', borderRadius: 8, padding: '10px 14px', marginBottom: 16, fontSize: 12, color: '#888', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Info size={15} color="#aaa" style={{ flexShrink: 0 }} />
            <span>When you mark items as <strong style={{ color: '#555', fontWeight: 600 }}>Received</strong>, stock will be automatically added to inventory.</span>
          </div>

          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <Button variant="ghost" onClick={() => setBatchModal(false)}>Cancel</Button>
            <Button onClick={saveBatch} disabled={saving}>{saving ? 'Saving…' : `Create batch order (${batchForm.items.filter(i => i.product_id).length} items)`}</Button>
          </div>
        </Modal>
      )}

      {/* Supplier modal */}
      {supplierModal && (
        <Modal title="Add supplier" subtitle="Save a vendor to reuse on future orders" onClose={() => setSupplierModal(false)}>
          <FormRow>
            <Input label="Supplier name *" value={supplierForm.name} onChange={sf('name')} placeholder="e.g. LEGO, Mattel" style={{ gridColumn: 'span 2' }} />
          </FormRow>
          <FormRow>
            <Input label="Contact person" value={supplierForm.contact_name} onChange={sf('contact_name')} placeholder="Name" />
            <Input label="Phone" value={supplierForm.phone} onChange={sf('phone')} placeholder="+1 xxx xxx xxxx" />
          </FormRow>
          <FormRow>
            <Input label="Email" type="email" value={supplierForm.email} onChange={sf('email')} placeholder="orders@supplier.com" style={{ gridColumn: 'span 2' }} />
          </FormRow>
          <Input label="Address" value={supplierForm.address} onChange={sf('address')} placeholder="City, Country" style={{ marginBottom: 16 }} />
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <Button variant="ghost" onClick={() => setSupplierModal(false)}>Cancel</Button>
            <Button onClick={saveSupplier} disabled={saving}>{saving ? 'Saving…' : 'Add supplier'}</Button>
          </div>
        </Modal>
      )}
      {/* Payment modal */}
      {payModal && (() => {
        const modalTotal = payModal._groupTotal || Number(payModal.total_cost || 0)
        const modalPaid = payModal._groupPaid ?? payments.filter(p => p.purchase_order_id === payModal.id).reduce((s, p) => s + Number(p.amount), 0)
        const groupPayments = payments.filter(p => payModal._groupIds?.includes(p.purchase_order_id) || p.purchase_order_id === payModal.id)
        const sd = supplierDisplay(payModal.supplier_id, payModal.supplier_name)
        return (
        <Modal title="Record Payment" subtitle={`${sd.main}${sd.sub ? ` · ${sd.sub}` : ''} — MVR ${modalTotal.toFixed(2)} total`} onClose={() => setPayModal(null)} width={500}>
          <div style={{ background: '#f8f7f4', borderRadius: 10, padding: '12px 16px', marginBottom: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ fontSize: 11, color: '#bbb', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 2 }}>Outstanding Balance</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: '#E24B4A' }}>MVR {Math.max(0, modalTotal - modalPaid).toFixed(2)}</div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 11, color: '#bbb', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 2 }}>Already Paid</div>
              <div style={{ fontSize: 16, fontWeight: 700, color: '#1D9E75' }}>MVR {modalPaid.toFixed(2)}</div>
            </div>
          </div>

          {/* Past invoices / payments for this batch */}
          {groupPayments.length > 0 && (
            <div style={{ marginBottom: 18 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#bbb', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>Previous payments ({groupPayments.length})</div>
              <div style={{ border: '1px solid #eee', borderRadius: 10, overflow: 'hidden' }}>
                {groupPayments.map((p, i) => (
                  <div key={p.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 14px', borderBottom: i < groupPayments.length - 1 ? '1px solid #f5f5f5' : 'none', fontSize: 12 }}>
                    <div>
                      <div style={{ fontWeight: 600, color: '#0d1b2a' }}>MVR {Number(p.amount).toFixed(2)}</div>
                      <div style={{ fontSize: 11, color: '#aaa' }}>{p.payment_date} · {p.payment_method}{p.reference ? ` · ${p.reference}` : ''}</div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      {Array.isArray(p.slips) && p.slips.length > 0 && (
                        <button onClick={() => setViewSlips({ slips: p.slips, title: `Payslips · MVR ${Number(p.amount).toFixed(2)}` })}
                          title={`View ${p.slips.length} payslip(s)`}
                          style={{ display: 'flex', alignItems: 'center', gap: 3, background: '#f5f5f5', border: 'none', borderRadius: 99, padding: '3px 8px', cursor: 'pointer', color: '#555', fontSize: 11, fontWeight: 600, fontFamily: 'inherit' }}>
                          <Paperclip size={11} /> {p.slips.length}
                        </button>
                      )}
                      <button onClick={async () => { if (await deletePaymentRecord(p)) setPayModal(null) }}
                        style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#E24B4A', padding: 4 }}>
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div style={{ fontSize: 11, fontWeight: 700, color: '#bbb', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 10 }}>Add payment</div>
          <FormRow>
            <Input label="Amount (MVR) *" type="number" min="0" step="0.01" value={payForm.amount} onChange={e => setPayForm(p => ({ ...p, amount: e.target.value }))} />
            <Input label="Payment date" type="date" value={payForm.payment_date} onChange={e => setPayForm(p => ({ ...p, payment_date: e.target.value }))} />
          </FormRow>
          <Select label="Payment method" value={payForm.payment_method} onChange={e => setPayForm(p => ({ ...p, payment_method: e.target.value }))}
            options={['Bank Transfer', 'Cash', 'Cheque', 'Online Transfer', 'Other']} style={{ marginBottom: 14 }} />
          <div style={{ marginBottom: 14 }}>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#888', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6 }}>Reference / Transaction ID</label>
            {(payForm.references && payForm.references.length ? payForm.references : ['']).map((ref, i) => (
              <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 6, alignItems: 'center' }}>
                <input value={ref}
                  onChange={e => setPayForm(p => { const rs = [...(p.references && p.references.length ? p.references : [''])]; rs[i] = e.target.value; return { ...p, references: rs } })}
                  placeholder={i === 0 ? 'TXN-12345 (optional)' : 'Another reference'}
                  style={{ flex: 1, padding: '9px 12px', border: '1px solid #e6e6e6', borderRadius: 9, fontSize: 14, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }} />
                {(payForm.references || []).length > 1 && (
                  <button onClick={() => setPayForm(p => { const rs = p.references.filter((_, j) => j !== i); return { ...p, references: rs.length ? rs : [''] } })}
                    title="Remove reference" style={{ width: 30, height: 30, borderRadius: 8, border: '1px solid #eee', background: '#fafafa', color: '#c62828', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <X size={13} />
                  </button>
                )}
              </div>
            ))}
            <button onClick={() => setPayForm(p => ({ ...p, references: [...(p.references && p.references.length ? p.references : ['']), ''] }))}
              style={{ background: 'none', border: 'none', color: '#FFA500', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', padding: '2px 0', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Plus size={13} /> Add another reference
            </button>
          </div>
          <SlipNote ocr={slip.ocr} onDismiss={slip.clear}
            onUndo={() => slip.undo(before => setPayForm(p => ({ ...p, ...before })))} />
          <Input label="Notes" value={payForm.notes} onChange={e => setPayForm(p => ({ ...p, notes: e.target.value }))} placeholder="Optional notes" style={{ marginBottom: 14 }} />

          {/* Payslip uploads — one or more */}
          <div style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#888', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>Payslips ({(payForm.slips || []).length})</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              {(payForm.slips || []).map((s, i) => (
                <div key={i} style={{ position: 'relative', width: 64, height: 64, borderRadius: 8, overflow: 'hidden', border: '1px solid #eee', background: '#f8f7f4' }}>
                  {s.type && s.type.startsWith('image/')
                    ? <img src={s.url} alt={s.name} title={s.name} onClick={() => setViewSlips({ slips: payForm.slips, title: 'New payslips' })} style={{ width: '100%', height: '100%', objectFit: 'cover', cursor: 'pointer' }} />
                    : <div title={s.name} onClick={() => setViewSlips({ slips: payForm.slips, title: 'New payslips' })} style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, cursor: 'pointer', padding: 4, textAlign: 'center' }}>
                        <Paperclip size={16} color="#888" />
                        <span style={{ fontSize: 8, color: '#888', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>{s.name}</span>
                      </div>}
                  <button onClick={() => setPayForm(p => ({ ...p, slips: p.slips.filter((_, j) => j !== i) }))}
                    style={{ position: 'absolute', top: 2, right: 2, width: 16, height: 16, borderRadius: '50%', background: 'rgba(0,0,0,0.6)', border: 'none', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}>
                    <X size={10} />
                  </button>
                </div>
              ))}
              <label style={{ width: 64, height: 64, borderRadius: 8, border: '1.5px dashed #ddd', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, cursor: 'pointer', color: '#999' }}>
                <Plus size={18} />
                <span style={{ fontSize: 9 }}>Add</span>
                <input type="file" accept="image/*,application/pdf" multiple onChange={e => { addSlipFiles(e.target.files); e.target.value = '' }} style={{ display: 'none' }} />
              </label>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <Button variant="ghost" onClick={() => setPayModal(null)}>Done</Button>
            <Button onClick={recordPayment} disabled={saving}><CreditCard size={13} /> {saving ? 'Saving…' : 'Record Payment'}</Button>
          </div>
        </Modal>
        )
      })()}

      {/* Payslip viewer */}
      {viewSlips && (
        <Modal title={viewSlips.title || 'Payslips'} subtitle={`${viewSlips.slips.length} file(s)`} onClose={() => setViewSlips(null)} width={560}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {viewSlips.slips.map((s, i) => (
              <div key={i}>
                {s.type && s.type === 'application/pdf'
                  ? <a href={s.url} download={s.name} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 14px', border: '1px solid #eee', borderRadius: 10, color: '#0d1b2a', textDecoration: 'none', fontSize: 13, fontWeight: 600 }}>
                      <Paperclip size={14} /> {s.name || `Payslip ${i + 1}`} <span style={{ color: '#FFA500', marginLeft: 'auto', fontSize: 12 }}>Download</span>
                    </a>
                  : <img src={s.url} alt={s.name || `Payslip ${i + 1}`} style={{ width: '100%', borderRadius: 10, border: '1px solid #eee', objectFit: 'contain' }} />}
              </div>
            ))}
          </div>
        </Modal>
      )}

      {/* Edit payment modal */}
      {editPayModal && (() => {
        const sd = supplierDisplay(editPayModal.supplier_id, editPayModal.supplier_name)
        const costsTotal = (editPayForm.newCosts || []).reduce((s, c) => s + parseFloat(c.amount || 0), 0)
        return (
        <Modal title="Edit Payment" subtitle={`${sd.main}${sd.sub ? ` · ${sd.sub}` : ''}`} onClose={() => setEditPayModal(null)} width={520}>
          <FormRow>
            <Input label="Amount (MVR) *" type="number" min="0" step="0.01" value={editPayForm.amount} onChange={e => setEditPayForm(p => ({ ...p, amount: e.target.value }))} />
            <Input label="Payment date" type="date" value={editPayForm.payment_date} onChange={e => setEditPayForm(p => ({ ...p, payment_date: e.target.value }))} />
          </FormRow>
          <Select label="Payment method" value={editPayForm.payment_method} onChange={e => setEditPayForm(p => ({ ...p, payment_method: e.target.value }))}
            options={['Bank Transfer', 'Cash', 'Cheque', 'Online Transfer', 'Other']} style={{ marginBottom: 14 }} />
          <div style={{ marginBottom: 14 }}>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#888', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6 }}>Reference / Transaction ID</label>
            {(editPayForm.references && editPayForm.references.length ? editPayForm.references : ['']).map((ref, i) => (
              <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 6, alignItems: 'center' }}>
                <input value={ref}
                  onChange={e => setEditPayForm(p => { const rs = [...(p.references && p.references.length ? p.references : [''])]; rs[i] = e.target.value; return { ...p, references: rs } })}
                  placeholder={i === 0 ? 'TXN-12345 (optional)' : 'Another reference'}
                  style={{ flex: 1, padding: '9px 12px', border: '1px solid #e6e6e6', borderRadius: 9, fontSize: 14, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }} />
                {(editPayForm.references || []).length > 1 && (
                  <button onClick={() => setEditPayForm(p => { const rs = p.references.filter((_, j) => j !== i); return { ...p, references: rs.length ? rs : [''] } })}
                    title="Remove reference" style={{ width: 30, height: 30, borderRadius: 8, border: '1px solid #eee', background: '#fafafa', color: '#c62828', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <X size={13} />
                  </button>
                )}
              </div>
            ))}
            <button onClick={() => setEditPayForm(p => ({ ...p, references: [...(p.references && p.references.length ? p.references : ['']), ''] }))}
              style={{ background: 'none', border: 'none', color: '#FFA500', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', padding: '2px 0', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Plus size={13} /> Add another reference
            </button>
          </div>
          <Input label="Notes" value={editPayForm.notes} onChange={e => setEditPayForm(p => ({ ...p, notes: e.target.value }))} placeholder="Optional notes" style={{ marginBottom: 14 }} />

          <SlipNote ocr={slip.ocr} onDismiss={slip.clear}
            onUndo={() => slip.undo(before => setEditPayForm(p => ({ ...p, ...before })))} />

          {/* Payslips */}
          <div style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#888', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Payslips ({(editPayForm.slips || []).length})</span>
              {(editPayForm.slips || []).some(s => (s.type || '').startsWith('image/') || /^data:image|^https?:/.test(s.url || '')) && (
                <RescanButton busy={slip.ocr?.busy} onClick={() => {
                  const s = (editPayForm.slips || []).find(x => (x.type || '').startsWith('image/') || /^data:image|^https?:/.test(x.url || ''))
                  if (s?.url) scanEditSlip(s.url)
                }} />
              )}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              {(editPayForm.slips || []).map((s, i) => (
                <div key={i} style={{ position: 'relative', width: 64, height: 64, borderRadius: 8, overflow: 'hidden', border: '1px solid #eee', background: '#f8f7f4' }}>
                  {s.type && s.type.startsWith('image/')
                    ? <img src={s.url} alt={s.name} title={s.name} onClick={() => setViewSlips({ slips: editPayForm.slips, title: 'Payslips' })} style={{ width: '100%', height: '100%', objectFit: 'cover', cursor: 'pointer' }} />
                    : <div title={s.name} onClick={() => setViewSlips({ slips: editPayForm.slips, title: 'Payslips' })} style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, cursor: 'pointer', padding: 4, textAlign: 'center' }}>
                        <Paperclip size={16} color="#888" />
                        <span style={{ fontSize: 8, color: '#888', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>{s.name}</span>
                      </div>}
                  <button onClick={() => setEditPayForm(p => ({ ...p, slips: p.slips.filter((_, j) => j !== i) }))}
                    style={{ position: 'absolute', top: 2, right: 2, width: 16, height: 16, borderRadius: '50%', background: 'rgba(0,0,0,0.6)', border: 'none', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}>
                    <X size={10} />
                  </button>
                </div>
              ))}
              <label style={{ width: 64, height: 64, borderRadius: 8, border: '1.5px dashed #ddd', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, cursor: 'pointer', color: '#999' }}>
                <Plus size={18} />
                <span style={{ fontSize: 9 }}>Add</span>
                <input type="file" accept="image/*,application/pdf" multiple onChange={e => { addEditSlipFiles(e.target.files); e.target.value = '' }} style={{ display: 'none' }} />
              </label>
            </div>
          </div>

          {/* Add extra costs to the order under this transaction */}
          <div style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#888', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Add costs to this order ({(editPayForm.newCosts || []).length})</span>
              <Button variant="ghost" size="sm" onClick={() => setEditPayForm(p => ({ ...p, newCosts: [...(p.newCosts || []), { type: 'Transaction charge', label: '', amount: '' }] }))}><Plus size={13} /> Add cost</Button>
            </div>
            {(editPayForm.newCosts || []).length > 0 && (
              <div style={{ border: '1px solid #eee', borderRadius: 10, overflow: 'hidden' }}>
                <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                  <tbody>
                    {(editPayForm.newCosts || []).map((c, idx) => (
                      <tr key={idx} style={{ borderTop: idx ? '1px solid #f5f5f5' : 'none' }}>
                        <td style={{ padding: 6 }}>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <select value={c.type} onChange={e => setEditPayForm(p => ({ ...p, newCosts: p.newCosts.map((x, i) => i === idx ? { ...x, type: e.target.value } : x) }))}
                              style={{ flex: c.type === 'Other' ? '0 0 130px' : 1, padding: '6px 8px', border: '1px solid #ddd', borderRadius: 6, fontSize: 12, fontFamily: 'inherit', background: '#fff' }}>
                              {COST_TYPES.map(o => <option key={o} value={o}>{o}</option>)}
                            </select>
                            {c.type === 'Other' && (
                              <input value={c.label} onChange={e => setEditPayForm(p => ({ ...p, newCosts: p.newCosts.map((x, i) => i === idx ? { ...x, label: e.target.value } : x) }))} placeholder="Specify..."
                                style={{ flex: 1, padding: '6px 8px', border: '1px solid #ddd', borderRadius: 6, fontSize: 12, fontFamily: 'inherit' }} />
                            )}
                          </div>
                        </td>
                        <td style={{ padding: 6, width: 120 }}>
                          <input type="number" step="0.01" min="0" value={c.amount} onChange={e => setEditPayForm(p => ({ ...p, newCosts: p.newCosts.map((x, i) => i === idx ? { ...x, amount: e.target.value } : x) }))} placeholder="0.00"
                            style={{ width: '100%', padding: '6px 8px', border: '1px solid #ddd', borderRadius: 6, fontSize: 12, fontFamily: 'inherit', textAlign: 'right', boxSizing: 'border-box' }} />
                        </td>
                        <td style={{ width: 34 }}>
                          <button onClick={() => setEditPayForm(p => ({ ...p, newCosts: p.newCosts.filter((_, i) => i !== idx) }))} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#c62828', padding: 4 }}><X size={14} /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {costsTotal > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, fontSize: 12 }}>
                <span style={{ color: '#888' }}>Costs to add: <strong style={{ color: '#0d1b2a' }}>MVR {costsTotal.toFixed(2)}</strong></span>
                <button onClick={() => setEditPayForm(p => ({ ...p, amount: (parseFloat(p.amount || 0) + costsTotal).toFixed(2) }))}
                  style={{ background: '#FFF3D6', color: '#b8740a', border: 'none', borderRadius: 7, cursor: 'pointer', padding: '5px 10px', fontSize: 11, fontWeight: 700, fontFamily: 'inherit' }}>
                  + Add to payment amount
                </button>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'center' }}>
            <Button variant="danger" onClick={() => deletePaymentRecord(editPayModal)}><Trash2 size={13} /> Delete</Button>
            <div style={{ display: 'flex', gap: 10 }}>
              <Button variant="ghost" onClick={() => setEditPayModal(null)}>Cancel</Button>
              <Button onClick={saveEditPayment} disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</Button>
            </div>
          </div>
        </Modal>
        )
      })()}

      {/* Payments history panel */}
      {payments.length > 0 && (
        <Card style={{ marginTop: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ background: '#E1F5EE', borderRadius: 8, padding: 7 }}><Wallet size={14} color="#1D9E75" /></div>
              <div>
                <div style={{ fontSize: 14, fontWeight: 700, color: '#0d1b2a' }}>Payment History</div>
                <div style={{ fontSize: 11, color: '#bbb' }}>{q ? `Showing ${filteredPayments.length} of ${payments.length} · MVR ${filteredPayments.reduce((s, p) => s + Number(p.amount), 0).toFixed(2)}` : `Total paid: MVR ${payments.reduce((s, p) => s + Number(p.amount), 0).toFixed(2)}`}</div>
              </div>
            </div>
            <button onClick={() => setPaymentsTab(p => !p)} style={{ fontSize: 12, color: '#FFA500', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600 }}>
              {(paymentsTab || q) ? 'Hide' : `Show all (${payments.length})`}
            </button>
          </div>
          {(paymentsTab || q) && (
            <div className="x-scroll-wrap">
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 760 }}>
              <thead>
                <tr>{['Date','Batch','Supplier','Order total','Payment','Method','Reference','Slip',''].map(h => (
                  <th key={h} style={{ textAlign: 'left', padding: '7px 12px', fontSize: 11, color: '#bbb', borderBottom: '1px solid #f0f0f0', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.4px' }}>{h}</th>
                ))}</tr>
              </thead>
              <tbody>
                {paymentGroups.map(group => {
                  const { grp, payments, totalPaid, slips, methods, references, latestDate, sd, batchNo, key } = group
                  const expanded = expandedPay.has(key)
                  const toggle = () => setExpandedPay(prev => { const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key); return n })
                  // The "transaction" is edited via its main payment (the one holding the slip / largest amount)
                  const primary = [...payments].sort((a, b) => (b.slips?.length || 0) - (a.slips?.length || 0) || Number(b.amount) - Number(a.amount))[0]
                  const productRows = grp ? grp.rows.filter(r => r.cost_type !== 'extra') : []
                  const feeRows = grp ? grp.rows.filter(r => r.cost_type === 'extra') : []
                  const productsSubtotal = productRows.reduce((s, r) => s + Number(r.total_cost || 0), 0)
                  const productQty = productRows.reduce((s, r) => s + Number(r.qty || 0), 0)
                  return (
                    <React.Fragment key={key}>
                    <tr style={{ borderBottom: expanded ? 'none' : '1px solid #f5f5f5' }}>
                      <td style={{ padding: '9px 12px', color: '#888', fontSize: 12 }}>{latestDate}</td>
                      <td style={{ padding: '9px 12px' }}>
                        {batchNo
                          ? <button onClick={() => grp && setProductsModal(grp)} disabled={!grp} title={grp ? 'View all products & costs in this batch' : ''}
                              style={{ fontSize: 11, fontWeight: 700, color: '#7F77DD', background: '#7F77DD18', padding: '3px 9px', borderRadius: 99, border: 'none', cursor: grp ? 'pointer' : 'default', fontFamily: 'inherit' }}>{batchNo}{grp ? ` · ${productRows.length}` : ''}</button>
                          : <span style={{ color: '#ddd', fontSize: 12 }}>—</span>}
                      </td>
                      <td style={{ padding: '9px 12px', fontWeight: 500 }}><div>{sd.main}</div>{sd.sub && <div style={{fontSize:11,color:'#aaa'}}>{sd.sub}</div>}</td>
                      <td style={{ padding: '9px 12px' }}>
                        {grp ? (
                          <div>
                            <div style={{ fontWeight: 700, color: '#0d1b2a' }}>MVR {grp.total.toFixed(2)}</div>
                            {(() => { const paid = paidForGroup(grp); const out = Math.max(0, grp.total - paid); return out > 0.01
                              ? <div style={{ fontSize: 11, color: '#E24B4A' }}>MVR {out.toFixed(2)} due</div>
                              : <div style={{ fontSize: 11, color: '#1D9E75' }}>Fully paid</div> })()}
                          </div>
                        ) : <span style={{ color: '#ddd', fontSize: 12 }}>—</span>}
                      </td>
                      <td style={{ padding: '9px 12px', fontWeight: 700, color: '#1D9E75' }}>MVR {totalPaid.toFixed(2)}</td>
                      <td style={{ padding: '9px 12px', fontSize: 12 }}><span style={{ background: '#f5f5f5', padding: '2px 8px', borderRadius: 99, fontWeight: 500 }}>{methods.length === 1 ? methods[0] : (methods.length === 0 ? '—' : 'Multiple')}</span></td>
                      <td style={{ padding: '9px 12px', color: '#aaa', fontSize: 11 }}>{references[0] || '—'}</td>
                      <td style={{ padding: '9px 12px' }}>
                        {slips.length > 0 ? (
                          <button onClick={() => setViewSlips({ slips, title: `Payslips${batchNo ? ` · ${batchNo}` : ''}` })}
                            title={`View ${slips.length} payslip(s)`}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: '#E1F5EE', border: '1px solid #bfe6d6', borderRadius: 99, padding: '3px 9px', cursor: 'pointer', color: '#1D9E75', fontSize: 11, fontWeight: 600, fontFamily: 'inherit' }}>
                            <Paperclip size={11} /> {slips.length}
                          </button>
                        ) : <span style={{ color: '#ddd', fontSize: 12 }}>—</span>}
                      </td>
                      <td style={{ padding: '9px 12px' }}>
                        <div style={{ display: 'flex', gap: 5, justifyContent: 'flex-end' }}>
                          <button onClick={toggle} title={expanded ? 'Hide details' : 'Show products & cost breakdown'}
                            style={{ background: '#fff', border: '1px solid #e0e0e0', borderRadius: 7, cursor: 'pointer', padding: '6px 8px', display: 'flex', alignItems: 'center', color: '#666' }}>
                            <ChevronDown size={13} style={{ transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s' }} />
                          </button>
                          <button onClick={() => openEditPayment(primary)} title="Edit payment / add costs"
                            style={{ background: '#fff', border: '1px solid #e0e0e0', borderRadius: 7, cursor: 'pointer', padding: 6, display: 'flex', color: '#666' }}>
                            <Pencil size={13} />
                          </button>
                          <button onClick={() => deletePaymentGroup(group)} title="Delete payment"
                            style={{ background: '#fff', border: '1px solid #f3d6d6', borderRadius: 7, cursor: 'pointer', padding: 6, display: 'flex', color: '#E24B4A' }}>
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {expanded && (
                      <tr style={{ borderBottom: '1px solid #f5f5f5', background: '#fcfcfc' }}>
                        <td colSpan={9} style={{ padding: '4px 16px 14px 40px' }}>
                          <div style={{ fontSize: 11, fontWeight: 700, color: '#bbb', textTransform: 'uppercase', letterSpacing: '0.4px', margin: '8px 0 8px' }}>This transaction covers</div>
                          <div style={{ maxWidth: 460, display: 'flex', flexDirection: 'column', gap: 7 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                              <span style={{ color: '#555' }}>Products · {productQty} item{productQty === 1 ? '' : 's'} ({productRows.length} line{productRows.length === 1 ? '' : 's'})</span>
                              <span style={{ fontWeight: 600, color: '#0d1b2a' }}>MVR {productsSubtotal.toFixed(2)}</span>
                            </div>
                            {feeRows.map(f => (
                              <div key={f.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                                <span style={{ color: '#b8740a' }}>{f.product_name}</span>
                                <span style={{ fontWeight: 600, color: '#0d1b2a' }}>MVR {Number(f.total_cost || f.unit_cost || 0).toFixed(2)}</span>
                              </div>
                            ))}
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, borderTop: '1px solid #eee', paddingTop: 7 }}>
                              <span style={{ fontWeight: 700, color: '#0d1b2a' }}>Total</span>
                              <span style={{ fontWeight: 700, color: '#FFA500' }}>MVR {(grp ? grp.total : totalPaid).toFixed(2)}</span>
                            </div>
                            {grp && (
                              <button onClick={() => setProductsModal(grp)} style={{ alignSelf: 'flex-start', marginTop: 2, background: 'none', border: 'none', cursor: 'pointer', color: '#FFA500', fontSize: 12, fontWeight: 700, fontFamily: 'inherit', padding: 0, display: 'flex', alignItems: 'center', gap: 4 }}>
                                <Eye size={13} /> View all products & costs
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                    </React.Fragment>
                  )
                })}
              </tbody>
            </table>
            </div>
          )}
        </Card>
      )}

      {/* Slip modal */}
      {slipModal && (
        <Modal title="Payment Slip" subtitle={`${slipModal.product_name} — ${slipModal.supplier_name || ''}`} onClose={() => setSlipModal(null)} width={520}>
          {slipModal.slip_url ? (
            <div>
              <img src={slipModal.slip_url} alt="Payment slip" style={{ width: '100%', borderRadius: 10, border: '1px solid #eee', marginBottom: 16, maxHeight: 400, objectFit: 'contain' }} />
              <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between' }}>
                <Button variant="ghost" onClick={() => { const a = document.createElement('a'); a.href = slipModal.slip_url; a.download = 'slip.jpg'; a.click() }}>Download</Button>
                <div style={{ display: 'flex', gap: 10 }}>
                  <label style={{ cursor: 'pointer' }}>
                    <input type="file" accept="image/*" style={{ display: 'none' }} onChange={e => uploadSlip(e.target.files[0])} />
                    <Button variant="ghost" as="span">Replace</Button>
                  </label>
                  <Button variant="danger" onClick={async () => { const { error } = await supabase.from('purchase_orders').update({ slip_url: null }).eq('id', slipModal._anchorId || slipModal.id); if (error) { toast.error('Not removed: ' + error.message); return } toast.success('Slip removed'); setSlipModal(null); load() }}>Remove</Button>
                </div>
              </div>
            </div>
          ) : (
            <label
              onDragOver={e => { e.preventDefault(); e.currentTarget.style.borderColor = '#FFA500' }}
              onDragLeave={e => e.currentTarget.style.borderColor = '#e0e0e0'}
              onDrop={e => { e.preventDefault(); e.currentTarget.style.borderColor = '#e0e0e0'; uploadSlip(e.dataTransfer.files[0]) }}
              style={{ display: 'block', border: '2px dashed #e0e0e0', borderRadius: 12, padding: '40px 20px', textAlign: 'center', cursor: 'pointer', transition: 'border-color 0.2s' }}>
              <input type="file" accept="image/*" style={{ display: 'none' }} onChange={e => uploadSlip(e.target.files[0])} />
              <Paperclip size={32} color="#ccc" style={{ marginBottom: 12 }} />
              <div style={{ fontSize: 14, fontWeight: 600, color: '#555', marginBottom: 6 }}>{slipUploading ? 'Uploading…' : 'Drag & drop or click to upload'}</div>
              <div style={{ fontSize: 12, color: '#aaa' }}>Payment receipt, bank slip, or invoice image</div>
            </label>
          )}
        </Modal>
      )}

      {/* Edit batch order modal */}
      {editGroupModal && (
        <Modal title="Edit batch order" subtitle="Add more products to this order" onClose={() => setEditGroupModal(null)} width={780}>
          <div style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
            <div style={{ flex: 1 }}>
              <label style={{ fontSize: 11, color: '#999', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px', display: 'block', marginBottom: 5 }}>Supplier</label>
              <div style={{ padding: '8px 12px', border: '1px solid #eee', borderRadius: 8, fontSize: 13, color: '#0d1b2a', fontWeight: 600, background: '#fafafa' }}>
                {(() => { const sd = supplierDisplay(editGroupModal.supplier_id, editGroupModal.supplier_name); return sd.sub ? `${sd.main} (${sd.sub})` : sd.main })()}
              </div>
            </div>
            <Input label="Expected delivery" type="date" value={editGroupModal.expected_date}
              onChange={e => setEditGroupModal(p => ({ ...p, expected_date: e.target.value }))} />
          </div>

          {/* Existing products (editable qty + remove) */}
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#666', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 8 }}>
              Existing items ({editGroupModal.existingItems.length})
            </div>
            {editGroupModal.existingItems.length > 0 ? (
            <div style={{ border: '1px solid #eee', borderRadius: 10, overflow: 'hidden' }}>
              <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: '#fafafa' }}>
                    <th style={{ padding: '7px 10px', textAlign: 'left', fontWeight: 600, color: '#999', fontSize: 11, textTransform: 'uppercase' }}>Product</th>
                    <th style={{ padding: '7px 10px', textAlign: 'right', fontWeight: 600, color: '#999', fontSize: 11, textTransform: 'uppercase', width: 90 }}>Qty</th>
                    <th style={{ padding: '7px 10px', textAlign: 'right', fontWeight: 600, color: '#999', fontSize: 11, textTransform: 'uppercase', width: 110 }}>Unit cost</th>
                    <th style={{ padding: '7px 10px', textAlign: 'right', fontWeight: 600, color: '#999', fontSize: 11, textTransform: 'uppercase', width: 100 }}>Total</th>
                    <th style={{ width: 40 }}></th>
                  </tr>
                </thead>
                <tbody>
                  {editGroupModal.existingItems.map((it, idx) => (
                    <tr key={it.id} style={{ borderTop: '1px solid #f5f5f5' }}>
                      <td style={{ padding: '7px 10px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                          {it.image_url && <img src={it.image_url} style={{ width: 24, height: 24, objectFit: 'contain', borderRadius: 4 }} onError={e => e.target.style.display='none'} />}
                          <span style={{ fontWeight: 500, color: '#0d1b2a' }}>{it.product_name}</span>
                        </div>
                      </td>
                      <td style={{ padding: 6 }}>
                        <input type="number" min="1" value={it.qty}
                          onChange={e => setEditGroupModal(p => ({ ...p, existingItems: p.existingItems.map((x,i) => i===idx ? {...x, qty: e.target.value} : x) }))}
                          style={{ width:'100%', padding:'6px 8px', border:'1px solid #ddd', borderRadius:6, fontSize:12, fontFamily:'inherit', textAlign:'right' }} />
                      </td>
                      <td style={{ padding: 6 }}>
                        <input type="number" min="0" step="0.01" value={it.unit_cost}
                          onChange={e => setEditGroupModal(p => ({ ...p, existingItems: p.existingItems.map((x,i) => i===idx ? {...x, unit_cost: e.target.value} : x) }))}
                          style={{ width:'100%', padding:'6px 8px', border:'1px solid #ddd', borderRadius:6, fontSize:12, fontFamily:'inherit', textAlign:'right' }} />
                      </td>
                      <td style={{ padding: '7px 10px', textAlign: 'right', fontWeight: 600 }}>MVR {(parseFloat(it.qty||0) * Number(it.unit_cost||0)).toFixed(2)}</td>
                      <td style={{ textAlign: 'center' }}>
                        <button onClick={() => setEditGroupModal(p => ({ ...p, existingItems: p.existingItems.filter((_,i) => i!==idx), removedIds: [...p.removedIds, it.id] }))}
                          title="Remove item" style={{ background:'none', border:'none', cursor:'pointer', color:'#c62828', padding:4 }}>
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            ) : (
              <div style={{ textAlign: 'center', padding: '14px 0', color: '#E24B4A', fontSize: 12, background: '#fef6f6', borderRadius: 8 }}>All items removed — add new items below or deleting will empty this order</div>
            )}
          </div>

          {/* New items to add */}
          <div style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: '#378ADD', textTransform: 'uppercase', letterSpacing: '0.4px' }}>Add new items ({editGroupModal.newItems.length})</span>
              <Button variant="ghost" size="sm" onClick={() => setEditGroupModal(p => ({ ...p, newItems: [...p.newItems, { product_id: '', product_name: '', qty: 1, unit_cost: 0, current_stock: 0 }] }))}><Plus size={13} /> Add item</Button>
            </div>
            {editGroupModal.newItems.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {editGroupModal.newItems.map((item, idx) => (
                  <div key={idx} style={{ border: '1px solid #d0e8ff', borderRadius: 10, background: '#f8fbff', padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {item.product_id ? (
                      <div style={{ display:'flex', alignItems:'center', gap:6, padding:'6px 8px', border:'1px solid #ddd', borderRadius:6, background:'#fff' }}>
                        {item.image_url && <img src={item.image_url} style={{width:24,height:24,objectFit:'contain',borderRadius:4}} onError={e=>e.target.style.display='none'} />}
                        <span style={{flex:1,fontSize:12,color:'#0d1b2a'}}>{item.product_name}</span>
                        <button onClick={() => setEditGroupModal(p => ({ ...p, newItems: p.newItems.map((x,i) => i===idx ? {...x, product_id:'', product_name:''} : x) }))} style={{background:'none',border:'none',cursor:'pointer',color:'#aaa',padding:0}}><X size={12}/></button>
                      </div>
                    ) : (
                      <div style={{position:'relative'}}>
                        <input
                          value={itemSearch[`edit_${idx}`]||''}
                          onChange={e => setItemSearch(p=>({...p,[`edit_${idx}`]:e.target.value}))}
                          onFocus={() => setFocusedRow(`edit_${idx}`)}
                          onBlur={() => setTimeout(() => setFocusedRow(f => f === `edit_${idx}` ? null : f), 180)}
                          placeholder="Search product..."
                          style={{width:'100%',padding:'8px 10px',border:'1px solid #c8e0fc',borderRadius:6,fontSize:13,fontFamily:'inherit',boxSizing:'border-box',background:'#fff'}}
                          autoFocus={idx===editGroupModal.newItems.length-1}
                        />
                        {(focusedRow === `edit_${idx}` || (itemSearch[`edit_${idx}`]||'').length > 0) && (() => {
                          const q = (itemSearch[`edit_${idx}`]||'').toLowerCase()
                          const suppId = editGroupModal.supplier_id
                          const catItems = supplierCatalog.filter(p => (!suppId || p.supplier_id === suppId) && (!q || p.product_name?.toLowerCase().includes(q)))
                          const invItems = products.filter(p => !q || p.name?.toLowerCase().includes(q)).slice(0, q ? 20 : 5)
                          if (catItems.length + invItems.length === 0) return null
                          return (
                            <div style={{position:'absolute',top:'100%',left:0,right:0,marginTop:4,background:'#fff',border:'1px solid #e0e0e0',borderRadius:8,boxShadow:'0 8px 28px rgba(0,0,0,0.16)',zIndex:9999,maxHeight:280,overflowY:'auto'}}>
                              {catItems.length > 0 && <div style={{padding:'4px 10px',fontSize:10,fontWeight:700,color:'#FFA500',textTransform:'uppercase',letterSpacing:'0.5px',borderBottom:'1px solid #f5f5f5'}}>Supplier Catalog</div>}
                              {catItems.map(p => (
                                <div key={'cat:'+p.id} onClick={() => {
                                  setEditGroupModal(prev => ({ ...prev, newItems: prev.newItems.map((x,i) => i===idx ? {...x, product_id:'cat:'+p.id, product_name: p.product_name, unit_cost: p.cost_price || 0, image_url: p.image_url || ''} : x) }))
                                  setItemSearch(s=>({...s,[`edit_${idx}`]:''}))
                                }} style={{display:'flex',alignItems:'center',gap:8,padding:'7px 10px',cursor:'pointer',fontSize:12,borderBottom:'1px solid #f9f9f9'}}
                                onMouseEnter={e=>e.currentTarget.style.background='#FFF8E0'}
                                onMouseLeave={e=>e.currentTarget.style.background=''}>
                                  {p.image_url && <img src={p.image_url} style={{width:22,height:22,objectFit:'contain',borderRadius:4}} onError={e=>e.target.style.display='none'} />}
                                  <div style={{flex:1}}><div>{p.product_name}</div>{p.cost_price && <div style={{fontSize:10,color:'#aaa'}}>MVR {Number(p.cost_price).toFixed(2)}</div>}</div>
                                </div>
                              ))}
                              {invItems.length > 0 && <div style={{padding:'4px 10px',fontSize:10,fontWeight:700,color:'#378ADD',textTransform:'uppercase',letterSpacing:'0.5px',borderBottom:'1px solid #f5f5f5'}}>Inventory</div>}
                              {invItems.map(p => (
                                <div key={p.id} onClick={() => {
                                  setEditGroupModal(prev => ({ ...prev, newItems: prev.newItems.map((x,i) => i===idx ? {...x, product_id: p.id, product_name: p.name, unit_cost: p.cost_price || 0, current_stock: p.stock_qty || 0, image_url: p.photo_url || ''} : x) }))
                                  setItemSearch(s=>({...s,[`edit_${idx}`]:''}))
                                }} style={{display:'flex',alignItems:'center',gap:8,padding:'7px 10px',cursor:'pointer',fontSize:12,borderBottom:'1px solid #f9f9f9'}}
                                onMouseEnter={e=>e.currentTarget.style.background='#f0f7ff'}
                                onMouseLeave={e=>e.currentTarget.style.background=''}>
                                  <div style={{flex:1}}><div>{p.name}</div><div style={{fontSize:10,color:'#aaa'}}>Stock: {p.stock_qty}</div></div>
                                </div>
                              ))}
                            </div>
                          )
                        })()}
                      </div>
                    )}
                    <div style={{ display:'flex', gap:8, alignItems:'flex-end', flexWrap:'wrap' }}>
                      <div style={{ flex:'1 1 64px' }}>
                        <label style={{fontSize:10,color:'#999',textTransform:'uppercase',display:'block',marginBottom:3}}>Qty</label>
                        <input type="number" min="1" value={item.qty}
                          onChange={e => setEditGroupModal(p => ({ ...p, newItems: p.newItems.map((x,i) => i===idx ? {...x, qty: e.target.value} : x) }))}
                          style={{ width:'100%', padding:'7px 8px', border:'1px solid #c8e0fc', borderRadius:6, fontSize:13, fontFamily:'inherit', textAlign:'right', background:'#fff', boxSizing:'border-box' }} />
                      </div>
                      <div style={{ flex:'1 1 90px' }}>
                        <label style={{fontSize:10,color:'#999',textTransform:'uppercase',display:'block',marginBottom:3}}>Unit cost</label>
                        <input type="number" step="0.01" min="0" value={item.unit_cost}
                          onChange={e => setEditGroupModal(p => ({ ...p, newItems: p.newItems.map((x,i) => i===idx ? {...x, unit_cost: e.target.value} : x) }))}
                          style={{ width:'100%', padding:'7px 8px', border:'1px solid #c8e0fc', borderRadius:6, fontSize:13, fontFamily:'inherit', textAlign:'right', background:'#fff', boxSizing:'border-box' }} />
                      </div>
                      <div style={{ flex:'1 1 80px', textAlign:'right' }}>
                        <label style={{fontSize:10,color:'#999',textTransform:'uppercase',display:'block',marginBottom:3}}>Total</label>
                        <div style={{ fontWeight:600, fontSize:13, padding:'7px 0' }}>MVR {(parseFloat(item.qty||0) * parseFloat(item.unit_cost||0)).toFixed(2)}</div>
                      </div>
                      <button onClick={() => setEditGroupModal(p => ({ ...p, newItems: p.newItems.filter((_,i) => i!==idx) }))} style={{ background:'none', border:'none', cursor:'pointer', color:'#c62828', padding:'8px 4px' }}>
                        <X size={16} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {editGroupModal.newItems.length === 0 && (
              <div style={{ textAlign: 'center', padding: '18px 0', color: '#bbb', fontSize: 13 }}>Click "Add item" to add more products to this order</div>
            )}
          </div>

          {/* Additional costs (editable) */}
          <div style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: '#666', textTransform: 'uppercase', letterSpacing: '0.4px' }}>Additional costs ({(editGroupModal.extraCosts || []).length})</span>
              <Button variant="ghost" size="sm" onClick={() => setEditGroupModal(p => ({ ...p, extraCosts: [...(p.extraCosts || []), { type: 'Transaction charge', label: '', amount: '' }] }))}><Plus size={13} /> Add cost</Button>
            </div>
            {(editGroupModal.extraCosts || []).length > 0 && (
              <div style={{ border: '1px solid #eee', borderRadius: 10, overflow: 'hidden' }}>
                <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: '#fafafa' }}>
                      <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 600, color: '#999', fontSize: 11, textTransform: 'uppercase' }}>Cost type</th>
                      <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 600, color: '#999', fontSize: 11, textTransform: 'uppercase', width: 140 }}>Amount (MVR)</th>
                      <th style={{ width: 40 }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {(editGroupModal.extraCosts || []).map((c, idx) => (
                      <tr key={idx} style={{ borderTop: '1px solid #f5f5f5' }}>
                        <td style={{ padding: 6 }}>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <select value={c.type} onChange={e => setEditGroupModal(p => ({ ...p, extraCosts: p.extraCosts.map((x, i) => i === idx ? { ...x, type: e.target.value } : x) }))}
                              style={{ flex: c.type === 'Other' ? '0 0 130px' : 1, padding: '6px 8px', border: '1px solid #ddd', borderRadius: 6, fontSize: 12, fontFamily: 'inherit', background: '#fff' }}>
                              {COST_TYPES.map(o => <option key={o} value={o}>{o}</option>)}
                            </select>
                            {c.type === 'Other' && (
                              <input value={c.label} onChange={e => setEditGroupModal(p => ({ ...p, extraCosts: p.extraCosts.map((x, i) => i === idx ? { ...x, label: e.target.value } : x) }))} placeholder="Specify cost..."
                                style={{ flex: 1, padding: '6px 8px', border: '1px solid #ddd', borderRadius: 6, fontSize: 12, fontFamily: 'inherit' }} />
                            )}
                          </div>
                        </td>
                        <td style={{ padding: 6 }}>
                          <input type="number" step="0.01" min="0" value={c.amount} onChange={e => setEditGroupModal(p => ({ ...p, extraCosts: p.extraCosts.map((x, i) => i === idx ? { ...x, amount: e.target.value } : x) }))} placeholder="0.00"
                            style={{ width: '100%', padding: '6px 8px', border: '1px solid #ddd', borderRadius: 6, fontSize: 12, fontFamily: 'inherit', textAlign: 'right', boxSizing: 'border-box' }} />
                        </td>
                        <td>
                          <button onClick={() => setEditGroupModal(p => ({
                            ...p,
                            extraCosts: p.extraCosts.filter((_, i) => i !== idx),
                            removedCostIds: c._id ? [...(p.removedCostIds || []), c._id] : (p.removedCostIds || []),
                          }))} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#c62828', padding: 4 }}>
                            <X size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <Button variant="ghost" onClick={() => setEditGroupModal(null)}>Cancel</Button>
            <Button onClick={saveEditGroup} disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</Button>
          </div>
        </Modal>
      )}

      {/* Batch history — full product/cost/qty/date/status breakdown */}
      {productsModal && (() => {
        const g = productsModal
        // Most recent first
        const byNewest = (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)
        const productRows = g.rows.filter(r => r.cost_type !== 'extra').slice().sort(byNewest)
        const feeRows = g.rows.filter(r => r.cost_type === 'extra').slice().sort(byNewest)
        const sd = supplierDisplay(g.anchor.supplier_id, g.anchor.supplier_name)
        const statusColors = { pending: { bg: '#FFF8E1', fg: '#b8740a' }, ordered: { bg: '#EAF2FD', fg: '#2f6fc0' }, received: { bg: '#E1F5EE', fg: '#1D9E75' }, cancelled: { bg: '#fef2f2', fg: '#E24B4A' } }
        const sc = statusColors[g.anchor.status] || statusColors.pending
        const paid = paidForGroup(g)
        const each = chargeEach(g.rows)
        const pieces = productRows.reduce((s, r) => s + Number(r.qty || 0), 0)
        return (
          <Modal title={`${g.anchor.batch_no || 'Batch order'} · History`} subtitle={`${sd.main}${sd.sub ? ` · ${sd.sub}` : ''} — ${productRows.length} product${productRows.length === 1 ? '' : 's'}`} onClose={() => setProductsModal(null)} width={720}>
            {/* Summary header */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 16 }}>
              {[
                { label: 'Status', node: <span style={{ fontSize: 12, fontWeight: 700, color: sc.fg, background: sc.bg, padding: '2px 9px', borderRadius: 99 }}>{g.anchor.status}</span> },
                { label: 'Ordered', node: g.anchor.order_date || '—' },
                { label: 'Expected', node: g.anchor.expected_date || '—' },
                { label: 'Paid', node: `MVR ${paid.toFixed(2)}` },
                { label: 'Total', node: `MVR ${g.total.toFixed(2)}` },
              ].map((s, i) => (
                <div key={i} style={{ background: '#f8f7f4', borderRadius: 10, padding: '8px 14px', minWidth: 90 }}>
                  <div style={{ fontSize: 10, color: '#bbb', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 3 }}>{s.label}</div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#0d1b2a' }}>{s.node}</div>
                </div>
              ))}
            </div>

            {/* Products table (scrollable) */}
            <div style={{ border: '1px solid #eee', borderRadius: 10, overflow: 'hidden', maxHeight: 380, overflowY: 'auto' }}>
              <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: '#fafafa', position: 'sticky', top: 0 }}>
                    {['Product', 'Date', 'Unit', ...(each > 0 ? ['Charges each', 'Cost each'] : []), 'Qty', 'Total'].map((h, i) => (
                      <th key={h} style={{ padding: '8px 12px', textAlign: i > 1 ? 'right' : 'left', fontWeight: 600, color: '#999', fontSize: 11, textTransform: 'uppercase', whiteSpace: 'nowrap' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {productRows.map(r => {
                    const m = productMeta(r)
                    const chips = [m.brand, m.age_range && `Age ${m.age_range}`, m.pieces && `${m.pieces} pcs`, m.sizes].filter(Boolean)
                    return (
                      <tr key={r.id} style={{ borderTop: '1px solid #f5f5f5' }}>
                        <td style={{ padding: '8px 12px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                            {r.image_url
                              ? <img src={r.image_url} alt="" style={{ width: 36, height: 36, objectFit: 'contain', borderRadius: 6, border: '1px solid #f0f0f0', background: '#fff', flexShrink: 0 }} onError={e => e.target.style.display = 'none'} />
                              : <div style={{ width: 36, height: 36, borderRadius: 6, background: '#f0f0f0', flexShrink: 0 }} />}
                            <div>
                              <div style={{ fontWeight: 500, color: '#0d1b2a' }}>{r.product_name}</div>
                              {chips.length > 0 && <div style={{ fontSize: 11, color: '#aaa' }}>{chips.join(' · ')}</div>}
                            </div>
                          </div>
                        </td>
                        <td style={{ padding: '8px 12px', color: '#888', fontSize: 12, whiteSpace: 'nowrap' }}>{r.order_date || (r.created_at ? toLocalISO(r.created_at) : '—')}</td>
                        <td style={{ padding: '8px 12px', textAlign: 'right', color: '#888' }}>MVR {Number(r.unit_cost).toFixed(2)}</td>
                        {each > 0 && <td style={{ padding: '8px 12px', textAlign: 'right', color: '#b8740a', whiteSpace: 'nowrap' }}>+ {each.toFixed(2)}</td>}
                        {each > 0 && <td style={{ padding: '8px 12px', textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>MVR {(Number(r.unit_cost) + each).toFixed(2)}</td>}
                        <td style={{ padding: '8px 12px', textAlign: 'right', fontWeight: 700 }}>{r.qty}</td>
                        <td style={{ padding: '8px 12px', textAlign: 'right', fontWeight: 600 }}>MVR {Number(r.total_cost || r.qty * r.unit_cost).toFixed(2)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {feeRows.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#bbb', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>Additional costs</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {feeRows.map(f => (
                    <span key={f.id} style={{ fontSize: 12, fontWeight: 600, color: '#b8740a', background: '#FFF3D6', padding: '4px 10px', borderRadius: 99 }}>
                      {f.product_name} · MVR {Number(f.unit_cost).toFixed(2)}
                    </span>
                  ))}
                </div>
                {pieces > 0 && <p style={{ fontSize: 12, color: '#888', margin: '8px 0 0' }}>
                  Shared equally: <strong style={{ color: '#b8740a' }}>MVR {each.toFixed(2)}</strong> on each of the {pieces} piece{pieces === 1 ? '' : 's'}. It's added to each product's cost price, and to the cost of any already sold — including when a charge is added later.
                </p>}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 16, paddingTop: 14, borderTop: '1px solid #f0f0f0' }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: '#0d1b2a' }}>Grand total</span>
              <span style={{ fontSize: 17, fontWeight: 800, color: '#FFA500' }}>MVR {g.total.toFixed(2)}</span>
            </div>
          </Modal>
        )
      })()}

      <Toasts toasts={toast.toasts} />
    </div>
  )
}
