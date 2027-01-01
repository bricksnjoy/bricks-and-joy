import React, { useEffect, useState, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { startView } from '../lib/openPage'
import { orderAddress } from '../lib/orderAddress'
import { hasNumber, orderPhone, NUMBER_NEEDED } from '../lib/contactNumber'
import { uploadImage, SLIP, savingLabel } from '../lib/uploadImage'
import { PageHeader, Card, Button, Input, Select, SearchSelect, Table, Modal, Spinner, FormRow, useToast, Toasts, Badge } from '../components/UI'
import { Plus, Trash2, AlertTriangle, Package, Upload, Eye, FileText, CreditCard, X, Edit2, RotateCcw, MessageSquare, MoreVertical, LayoutGrid, List, Instagram, Printer, Phone, MapPin, Minus, ScanBarcode, Ship, Store, Truck, UserPlus } from 'lucide-react'
import BarcodeScanner from '../components/BarcodeScanner'
import { FormStyles, Section, Segmented } from '../components/FormKit'
import { SlipNote, RescanButton, useSlipScan } from '../components/SlipScan'
import { sendSMS } from '../lib/sms'
import { netOf, sumNet, sumDiscount, sumGross, sumRevenue, isRevenue, isChargeLine } from '../lib/money'
import { getSettings } from '../lib/settings'
import { printHtml } from '../lib/printWindow'
import { escObj } from '../lib/escapeHtml'
import { localToday } from '../lib/dates'
import { saleDay, listDay, byDelivery, paidDay, paidAtFor } from '../lib/orderDates'
import { logAudit } from '../lib/audit'
import { blockedByLock, getLock, isLocked } from '../lib/periodLock'
import { adjustStock, announceStock } from '../lib/stock'
import { insertStrip } from '../lib/insertStrip'
import { newInvoiceNo, freeInvoiceNo } from '../lib/invoiceNo'
import { cleanSplit } from '../lib/stockLocations'
import { EMPTY_BOAT, boatOf, boatNotes, boatPlace, boatWhen, timeToInput, inputToTime } from '../lib/boat'
import { CAME_FROM, campaignOf } from '../lib/adLedger'
import { ORDERS_CHANGED, NEW_ORDER } from '../lib/newOrders'

// Bank account shown in the "Payment" SMS template
const BANK_ACCOUNT_NO = '7770000257209'
const BANK_ACCOUNT_NAME = 'BRICKS & JOY'

const CHANNELS = ['Website','Instagram','Facebook','Retail shop','Pop-up shop','Call']
// Website bank-transfer orders: where the slip check stands.
const SLIP_LABEL = {
  review: { text: '💳 Check payment slip', color: '#b8740a', bg: '#FFF3DC' },
  resend: { text: '⏳ Waiting for new slip', color: '#c62828', bg: '#FDECEC' },
  ok:     { text: '✅ Payment confirmed', color: '#1D9E75', bg: '#E6F6EF' },
}
const SLIP_REASONS = ['The amount does not match the order total', 'The slip is blurry or cannot be read', 'We have not received this transfer in our account', 'The transfer went to a different account', 'This slip was already used for another order']

// An order this big is worth a call to the customer before it is confirmed
const LARGE_ORDER = 10000
const LargeTag = ({ style }) => (
  <span title={`MVR ${LARGE_ORDER.toLocaleString('en-US')} or more. Call the customer before confirming.`}
    style={{ display: 'inline-block', fontSize: 11.5, fontWeight: 700, borderRadius: 99, padding: '3px 10px', color: '#c62828', background: '#fdecea', whiteSpace: 'nowrap', ...style }}>
    Large order · call first
  </span>
)

const STATUSES = [{ value: 'review', label: 'Under review' },{ value: 'created', label: 'Order created' },{ value: 'transit', label: 'Dispatched' },{ value: 'delivered', label: 'Delivered' },{ value: 'cancelled', label: 'Cancelled' }]
const PAY_METHODS = ['Cash','BML Transfer','Bank Transfer','Transfer Upon Delivery','Card','Other']
const EMPTY_FORM = { customer_id:'', customer_name:'', channel:'Instagram', status:'created', order_date:'', notes:'', payment_status:'unpaid', payment_method:'', transfer_reference:'', invoice_number:'', fulfilment:'delivery', via:'door', boat: EMPTY_BOAT, delivery_person:'', delivery_date:'', delivery_time:'', discount_value:0, discount_type:'amount', special_request:'', charges: [], came_from:'', paid_currency:'MVR', usd_rate:'', paid_usd:'' }
const today = localToday
const r2 = n => Math.round(n * 100) / 100
// Gift/special-request charges and customer-paid delivery fees live on their OWN
// invoice rows (no product) so each appears as a separate transaction on receipts
// and in reconciliation — e.g. a 550 sale + 30 delivery = two lines, not 580.
// An extra cost on the invoice — delivery, gift wrapping, anything else. Real
// items are always chosen from inventory and so always carry a product_id;
// anything on an invoice without one is a cost line. The old emoji-prefixed
// gift and delivery rows are the same shape, so they read correctly too.
// (isChargeLine in lib/money.js)
// The label as it should read, with the old emoji prefixes tidied away
const chargeLabel = r => String(r.product_name || 'Extra cost')
  .replace(/^🎁\s*Gift \/ special request\s*(—\s*)?/, m => 'Gift / special request' + (m.includes('—') ? ' — ' : ''))
  .replace(/^🚚\s*/, '').replace(/^🎁\s*/, '').trim() || 'Extra cost'

// A new blank cost line in the order form
const newCharge = () => ({ key: Math.random().toString(36).slice(2, 9), label: '', amount: '', covered: false })

// Which Cost Management category an extra cost belongs to, taken from what it is
// called — so the expense lands somewhere sensible without asking on every line.
function chargeCategory(label) {
  const s = String(label || '').toLowerCase()
  if (/deliver|courier|transport|boat|ferry|launch/.test(s)) return 'Delivery'
  if (/ship|freight|cargo|import|customs|duty/.test(s)) return 'Shipping'
  if (/gift|wrap|pack|box|card|ribbon|bag/.test(s)) return 'Packaging'
  return 'Other'
}
const EMPTY_ITEM = { product_id:'', product_name:'', qty:1, unit_price:0, stock_place:'' }

// SMS segment math. Messages of only GSM-7 characters fit 160 per SMS (153 each
// when split); any other character (×, —, emoji…) switches the whole message to
// Unicode where one SMS fits just 70 (67 when split).
const GSM7 = /^[A-Za-z0-9 \r\n@£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./:;<=>?¡ÄÖÑܧ¿äöñüà^{}\\[\]~|€]*$/
const GSM7_EXT = /[\^{}\\[\]~|€]/g
function smsInfo(msg = '') {
  if (GSM7.test(msg)) {
    const len = msg.length + (msg.match(GSM7_EXT) || []).length
    return { len, segments: len === 0 ? 1 : len <= 160 ? 1 : Math.ceil(len / 153), unicode: false }
  }
  return { len: msg.length, segments: msg.length <= 70 ? 1 : Math.ceil(msg.length / 67), unicode: true }
}

// An order takes its product out of inventory the moment it is created — in the
// back office or on the website — and keeps it out whatever status it moves
// through. It is given back only if the order is cancelled or deleted (and taken
// out again if a cancelled order is reopened).
const consumesStock = s => s !== 'cancelled'

export default function Orders() {
  const [orders, setOrders] = useState([])
  // True once the orders table has the `stock_deducted` column (after running the
  // migration). Until then we keep the old behaviour — stock leaves at creation —
  // so nothing breaks in the window before the column exists.
  const [stockAtDispatch, setStockAtDispatch] = useState(true)
  const [customers, setCustomers] = useState([])
  const [adCampaigns, setAdCampaigns] = useState([])
  const cameFromLabel = v => {
    if (!v) return ''
    const id = campaignOf(v)
    if (id) return `Ad: ${adCampaigns.find(c => c.id === id)?.name || 'deleted campaign'}`
    return CAME_FROM.find(x => x.value === v)?.label || v
  }
  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [modal, setModal] = useState(false)
  const [editOrder, setEditOrder] = useState(null)
  const [editOrderRows, setEditOrderRows] = useState([])
  const [editCovered, setEditCovered] = useState([])            // costs the shop covers on it, kept in Cost Management
  const editingRef = useRef(null)
  const [viewCovered, setViewCovered] = useState([])
  const [editChargeRows, setEditChargeRows] = useState([])      // existing cost lines when editing
  const [viewModal, setViewModal] = useState(null)
  const [payModal, setPayModal] = useState(null)
  const [returnModal, setReturnModal] = useState(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [cartItems, setCartItems] = useState([{ ...EMPTY_ITEM }])
  const [payForm, setPayForm] = useState({ payment_method: 'Cash', transfer_reference: '', transfer_slip_url: '', payment_status: 'paid' })
  const [returnForm, setReturnForm] = useState({ ids: [], mode: 'back', reason: '', refund_amount: '', refund_method: 'BML Transfer', refund_reference: '', refunded_on: localToday() })
  const [saving, setSaving] = useState(false)
  const [filter, setFilter] = useState(() => startView('orders', 'review'))
  const [uploadingSlip, setUploadingSlip] = useState(false)
  const [slipOver, setSlipOver] = useState(false)   // a file is being dragged over the slip box
  const [scanning, setScanning] = useState(null)
  const [contacts, setContacts] = useState([])
  const [smsModal, setSmsModal] = useState(null)
  const [smsForm, setSmsForm] = useState({ mode: 'customer', to: '', message: '', contactId: '' })
  const [smsSending, setSmsSending] = useState(false)
  const [userEmail, setUserEmail] = useState('')
  const [stockOpen, setStockOpen] = useState(false)
  const [view, setView] = useState('cards') // cards | list
  const [kebabOpen, setKebabOpen] = useState(null)
  const kebabRef = useRef(null)
  // Quick "add customer" from within the order modal — shares the customers table
  const [custModal, setCustModal] = useState(false)
  const [custForm, setCustForm] = useState({ name: '', email: '', instagram: '', phone: '', address: '', landmark: '', notes: '' })
  const [custSaving, setCustSaving] = useState(false)
  const toast = useToast()
  const slip = useSlipScan()

  useEffect(() => { load() }, [])

  // A website order that arrives while this page is open joins the list by itself.
  // Only the orders are read again, so nothing being typed is disturbed.
  useEffect(() => {
    const arrived = () => supabase.from('orders').select('*').order('created_at', { ascending: false })
      .then(({ data, error }) => { if (!error && data) setOrders(data) }, () => {})
    window.addEventListener(NEW_ORDER, arrived)
    return () => window.removeEventListener(NEW_ORDER, arrived)
  }, [])

  // The dashboard's "New order" shortcut asks for this form to be open on arrival.
  useEffect(() => {
    try {
      if (sessionStorage.getItem('bnj_new_order') === '1') {
        sessionStorage.removeItem('bnj_new_order')
        openAdd()
      }
    } catch { /* private mode */ }
  }, []) // eslint-disable-line

  // Close kebab when clicking outside
  useEffect(() => {
    function handler(e) {
      if (kebabRef.current && !kebabRef.current.contains(e.target)) setKebabOpen(null)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  async function load() {
    setLoading(true)
    const [o, c, p, ct, u] = await Promise.all([
      supabase.from('orders').select('*').order('created_at', { ascending: false }),
      supabase.from('customers').select('id, name, phone, address, instagram, landmark').order('name'),
      supabase.from('products').select('*').order('name'),
      supabase.from('email_contacts').select('*').order('name'),
      supabase.auth.getUser(),
    ])
    // Campaigns an order can say it came from; a missing table just means none yet
    supabase.from('ad_campaigns').select('id, name, status, start_date').order('start_date', { ascending: false })
      .then(r => setAdCampaigns(r.data || []), () => {})
    setUserEmail(u?.data?.user?.email || '')
    setOrders(o.data || [])
    setCustomers(c.data || [])
    setProducts(p.data || [])
    setContacts(ct.data || [])
    // Does the table track when stock was taken out? Decides create-time vs
    // dispatch-time deduction. A missing column makes the probe error.
    const probe = await supabase.from('orders').select('stock_deducted').limit(1)
    // Only that: a dropped connection says nothing about the column.
    setStockAtDispatch(!/column|could not find/i.test(probe.error?.message || ''))
    setLoading(false)
    window.dispatchEvent(new Event(ORDERS_CHANGED))
  }

  // Whether an order row is currently holding stock out of inventory. With the
  // new model that's the flag; before the migration, any live order held it (it
  // was deducted at creation).
  const holdsStock = row => stockAtDispatch ? !!row.stock_deducted : (row.status !== 'cancelled')

  function openAdd() {
    editingRef.current = null; setEditCovered([])
    const { invoicePrefix } = getSettings()
    const num = newInvoiceNo(invoicePrefix)
    setForm({ ...EMPTY_FORM, order_date: today(), delivery_date: today(), invoice_number: num })
    setCartItems([{ ...EMPTY_ITEM }])
    setEditOrder(null)
    setEditChargeRows([])
    setModal(true)
  }

  // A cost the shop covers is not a line on the invoice: it is only in Cost
  // Management, named "what for — invoice". Read back from there, or it looks
  // lost once the order is opened again.
  async function coveredCostsOf(order, chargeRows) {
    const inv = order?.invoice_number
    if (!inv) return []
    // Found by its name: reading the payment slip puts the bank's number in the reference
    const { data, error } = await supabase.from('expenses').select('*').ilike('description', `% — ${inv}`)
    if (error) { toast.error('Could not read the costs you cover on this order'); return [] }
    const end = ` — ${inv}`
    const charged = new Set(chargeRows.flatMap(r => [chargeLabel(r), String(r.product_name || '')]))
    return (data || []).filter(e => String(e.description || '').endsWith(end))
      .map(e => ({ ...e, label: e.description.slice(0, -end.length) }))
      .filter(e => !charged.has(e.label))
  }
  useEffect(() => {
    setViewCovered([])
    if (!viewModal) return
    let live = true
    coveredCostsOf(viewModal, chargesFor(viewModal)).then(list => { if (live) setViewCovered(list) })
    return () => { live = false }
  }, [viewModal])

  function openEdit(order) {
    // Load all rows belonging to this invoice (multi-item support)
    const allRows = invoiceRows(order)
    // Gift and delivery-fee charges are their own rows — keep them out of the product cart
    const chargeRows = allRows.filter(isChargeLine)
    const rows = allRows.filter(r => !isChargeLine(r))
    const boat = boatOf(allRows)
    const totalDiscount = rows.reduce((s, r) => s + Number(r.discount || 0), 0)
    setForm({
      customer_id: order.customer_id || '',
      customer_name: order.customer_name || '',
      channel: order.channel || 'Retail store',
      status: order.status || 'created',
      order_date: order.order_date || today(),
      notes: order.notes || '',
      payment_status: order.payment_status || 'unpaid',
      payment_method: order.payment_method || '',
      transfer_reference: order.transfer_reference || '',
      paid_currency: order.paid_currency === 'USD' ? 'USD' : 'MVR',
      usd_rate: order.usd_rate ? String(order.usd_rate) : '',
      paid_usd: order.paid_usd ? String(order.paid_usd) : '',
      invoice_number: order.invoice_number || '',
      came_from: allRows.map(r => r.came_from).find(Boolean) || '',
      fulfilment: order.fulfilment || (/pickup/i.test(order.notes || '') ? 'pickup' : 'delivery'),
      via: boat ? 'boat' : 'door',
      boat: boat ? { ...EMPTY_BOAT, ...boat, time: timeToInput(boat.time) } : EMPTY_BOAT,
      delivery_person: order.delivery_person || '',
      delivery_date: order.delivery_date || '',
      delivery_time: order.delivery_time || '',
      discount_value: totalDiscount,
      discount_type: 'amount',
      special_request: allRows.map(r => r.special_request).find(Boolean) || '',
      // Existing cost lines on this invoice, back into the editable list.
      // Amounts that were merged into a product row rather than given their own
      // line are picked up too, so nothing is lost by editing an older order.
      charges: [
        ...chargeRows.map(r => ({ key: 'row-' + r.id, id: r.id, label: chargeLabel(r), amount: Number(r.total_price) || '', covered: false })),
        ...(() => {
          const legacy = []
          const fee = rows.find(r => Number(r.delivery_fee) > 0)
          if (fee) legacy.push({ key: 'legacy-fee', label: 'Island delivery fee', amount: Number(fee.delivery_fee), covered: !!fee.delivery_fee_covered })
          const gift = rows.find(r => Number(r.special_request_cost) > 0)
          if (gift) legacy.push({ key: 'legacy-gift', label: 'Gift / special request', amount: Number(gift.special_request_cost), covered: !!gift.special_request_covered })
          return legacy
        })(),
      ],
      special_request_expense: false,
    })
    // gone: a toy since deleted from Inventory. The line stays, only without its stock.
    setCartItems(rows.map(r => ({ product_id: r.product_id || '', gone: !r.product_id, product_name: r.product_name || '', qty: r.qty || 1, unit_price: r.unit_price || 0, stock_place: r.stock_place || '' })))
    setEditOrder(order)
    setEditOrderRows(rows)
    setEditChargeRows(chargeRows)
    setEditCovered([])
    editingRef.current = order.id
    coveredCostsOf(order, chargeRows).then(list => {
      if (editingRef.current !== order.id || !list.length) return
      setEditCovered(list)
      setForm(p => {
        // An older order can hold the same cost on its own row as well
        const fresh = list.filter(e => !p.charges.some(c => c.covered && c.label === e.label))
        return { ...p, charges: [...p.charges, ...fresh.map(e => ({ key: 'cost-' + e.id, expenseId: e.id, label: e.label, amount: Number(e.amount) || '', covered: true }))] }
      })
    })
    
    setModal(true)
  }

  function handleScanResult(code, idx) {
    const found = products.find(p => p.barcode === code || p.sku === code)
    if (found) {
      updateCartItem(idx, { product_id: found.id, gone: false, product_name: found.name, unit_price: found.sell_price || 0, stock_place: '' })
      toast.success(`✅ ${found.name} scanned!`)
    } else {
      toast.error(`No product found for: ${code}`)
    }
    setScanning(null)
  }

  // The sale counts on the day it is delivered, so the order date follows
  function changeDelivery(v) {
    setForm(p => ({ ...p, delivery_date: v, order_date: saleDay(v, editOrder?.order_date || today()) }))
  }

  function handleCustomerChange(id) {
    const cust = customers.find(c => c.id === id)
    setForm(p => ({ ...p, customer_id: id, customer_name: cust?.name || '', contact_number: '' }))
  }

  // Orders arrive newest-first, so the first occurrence of a customer/product
  // in the list is its recency rank. Recently used entries float to the top of
  // the pickers; never-used ones follow alphabetically.
  function byRecentUse(list, key) {
    const rank = new Map()
    orders.forEach((o, i) => { const k = o[key]; if (k && !rank.has(k)) rank.set(k, i) })
    return [...list].sort((a, b) => {
      const ra = rank.has(a.id) ? rank.get(a.id) : Infinity
      const rb = rank.has(b.id) ? rank.get(b.id) : Infinity
      return ra !== rb ? ra - rb : (a.name || '').localeCompare(b.name || '')
    })
  }
  const customerOptions = byRecentUse(customers, 'customer_id').map(c => ({ value: c.id, label: c.name }))
  const productOptions = byRecentUse(products, 'product_id').map(p => ({ value: p.id, label: p.name, hint: `${p.stock_qty ?? 0} in stock` }))

  function openNewCustomer() {
    setCustForm({ name: '', email: '', instagram: '', phone: '', address: '', landmark: '', notes: '' })
    setCustModal(true)
  }

  // Insert into the same customers table the Customers tab uses, then select the
  // new customer in this order. Drops unknown columns and retries (matches Customers.js).
  async function saveNewCustomer() {
    if (!custForm.name.trim()) { toast.error('Customer name is required'); return }
    if (!hasNumber(custForm.phone)) { toast.error(NUMBER_NEEDED); return }
    setCustSaving(true)
    const payload = { ...custForm }
    const run = () => supabase.from('customers').insert(payload).select().single()
    let { data, error } = await run()
    while (error && /column .* does not exist|could not find/i.test(error.message || '')) {
      const m = (error.message || '').match(/'([a-z_]+)' column/i) || (error.message || '').match(/column "?([a-z_]+)"?/i)
      const col = m && m[1]
      if (!col || !(col in payload)) break
      delete payload[col]
      const retry = await run(); data = retry.data; error = retry.error
    }
    setCustSaving(false)
    if (error || !data) { toast.error('Failed to add customer' + (error ? ': ' + error.message : '')); return }
    // Add to the local list and auto-select for this order
    setCustomers(prev => [...prev, { id: data.id, name: data.name, phone: data.phone, address: data.address, instagram: data.instagram, landmark: data.landmark }].sort((a, b) => (a.name || '').localeCompare(b.name || '')))
    setForm(p => ({ ...p, customer_id: data.id, customer_name: data.name || '' }))
    setCustModal(false)
    toast.success('Customer added & selected')
  }

  function updateCartItem(idx, patch) {
    setCartItems(prev => prev.map((item, i) => i === idx ? { ...item, ...patch } : item))
  }

  function handleProductChange(id, idx) {
    const prod = products.find(p => p.id === id)
    updateCartItem(idx, { product_id: id, gone: false, product_name: prod?.name || '', unit_price: prod?.sell_price || 0, stock_place: '' })
  }

  // Where a product can be taken from: its shelves in Inventory, plus what the
  // order being edited already took from each of them.
  function shelvesOf(productId) {
    const left = new Map(cleanSplit(products.find(p => p.id === productId)?.locations).map(r => [r.place, r.qty]))
    if (editOrder) for (const r of editOrderRows) {
      if (r.product_id === productId && r.stock_place && holdsStock(r)) left.set(r.stock_place, (left.get(r.stock_place) || 0) + (Number(r.qty) || 0))
    }
    return [...left].map(([place, qty]) => ({ place, qty }))
  }
  // How many this order wants from one shelf, over all its lines
  const wantedFrom = (productId, place) => cartItems.reduce((t, i) => t + (i.product_id === productId && i.stock_place === place ? parseInt(i.qty) || 0 : 0), 0)
  const shelfShort = item => {
    if (!item.product_id || !item.stock_place) return null
    const have = shelvesOf(item.product_id).find(s => s.place === item.stock_place)?.qty || 0
    return wantedFrom(item.product_id, item.stock_place) > have ? have : null
  }

  // The boat to save on the order's lines: null for the door, unless an order
  // that had a boat was switched to it
  const goesByBoat = form.fulfilment !== 'pickup' && form.via === 'boat'
  function boatField() {
    if (goesByBoat) {
      const b = Object.fromEntries(Object.entries(form.boat).map(([k, v]) => [k, String(v || '').trim()]))
      const time = inputToTime(b.time)
      return { ...b, time, ...(time ? { when: undefined } : {}) }
    }
    const had = editOrder ? invoiceRows(editOrder) : []
    return had.some(r => r.boat) || boatOf(had) ? { door: true } : null
  }
  const setBoat = k => e => { const v = e.target.value; setForm(p => ({ ...p, boat: { ...p.boat, [k]: v } })) }

  // Boats this customer has used: saved on their shop account, or on earlier orders
  const [savedBoats, setSavedBoats] = useState([])
  useEffect(() => {
    setSavedBoats([])
    if (!modal || !form.customer_id) return
    let live = true
    supabase.from('customer_addresses').select('*').eq('user_id', form.customer_id).eq('kind', 'island')
      .then(({ data }) => {
        if (live) setSavedBoats((data || []).filter(a => a.boat_name).map(a => ({ island: a.island || '', address: a.address || '', name: a.boat_name, phone: a.boat_phone || '', spot: a.boat_spot || '' })))
      }, () => {})
    return () => { live = false }
  }, [modal, form.customer_id])
  const knownBoats = () => {
    const seen = new Set()
    return [...savedBoats, ...orders.filter(o => o.customer_id === form.customer_id && o.boat?.name).map(o => o.boat)]
      .filter(b => { const k = [b.island, b.address, b.name].join('|').toLowerCase(); return !seen.has(k) && seen.add(k) }).slice(0, 4)
  }

  function addCartItem() { setCartItems(p => [...p, { ...EMPTY_ITEM }]) }
  function removeCartItem(idx) { if (cartItems.length > 1) setCartItems(p => p.filter((_, i) => i !== idx)) }

  const cartSubtotal = cartItems.reduce((s, item) => s + (parseFloat(item.qty || 0) * parseFloat(item.unit_price || 0)), 0)
  const discountVal = parseFloat(form.discount_value || 0)
  const discountAmount = form.discount_type === 'percent' ? (cartSubtotal * discountVal / 100) : discountVal
  const cartTotal = Math.max(0, cartSubtotal - discountAmount)

  // The delivery fee lives on the FIRST row of an invoice only, so summing an
  // invoice's rows never double-counts it. When the customer pays the fee back
  // it's added to that row's total; when the shop covers it it stays out of
  // revenue and is logged as a Delivery expense instead.
  // ── Extra costs on the order ───────────────────────────────────────────────
  const setCharge = (i, patch) => setForm(p => ({ ...p, charges: (p.charges || []).map((c, n) => n === i ? { ...c, ...patch } : c) }))
  const addCharge = () => setForm(p => ({ ...p, charges: [...(p.charges || []), newCharge()] }))
  const removeCharge = i => setForm(p => ({ ...p, charges: (p.charges || []).filter((_, n) => n !== i) }))

  // The cost lines worth acting on. The amount is what makes a cost real — a
  // line left unnamed still gets saved, under a plain label, rather than being
  // dropped on save with nothing said.
  const liveCharges = () => (form.charges || [])
    .map(c => ({ ...c, amount: parseFloat(c.amount) || 0, label: (c.label || '').trim() || 'Extra cost' }))
    .filter(c => c.amount > 0)

  const chargeTotals = (form.charges || []).reduce((t, c) => {
    const a = parseFloat(c.amount) || 0
    if (!a) return t
    return c.covered ? { ...t, covered: t.covered + a } : { ...t, charged: t.charged + a }
  }, { charged: 0, covered: 0 })

  // Paid in dollars: the order stays in MVR (so every report agrees); this
  // records the dollars the customer handed over and the rate used to turn
  // them into MVR. The same three values sit on every line of the invoice.
  const usdOn = form.paid_currency === 'USD'
  const usdRateNum = parseFloat(form.usd_rate) || parseFloat(getSettings().usdRate) || 0
  const orderTotalMvr = cartTotal + chargeTotals.charged
  const usdDue = usdRateNum > 0 ? orderTotalMvr / usdRateNum : 0
  const usdGiven = form.paid_usd === '' ? usdDue : (parseFloat(form.paid_usd) || 0)
  function usdFields() {
    return usdOn
      ? { paid_currency: 'USD', usd_rate: usdRateNum || null, paid_usd: Math.round(usdGiven * 100) / 100 }
      : { paid_currency: 'MVR', usd_rate: null, paid_usd: null }
  }

  // A cost as its own line on the invoice, sharing the invoice number with the
  // products, so the customer sees what they are paying for and reconciliation
  // has a transaction to match.
  function buildChargeRow(productName, amount) {
    return {
      customer_id: form.customer_id || null,
      customer_name: form.customer_name || '',
      channel: form.channel,
      status: form.status,
      order_date: form.order_date,
      payment_status: form.payment_status,
      payment_method: form.payment_method || '',
      transfer_reference: form.transfer_reference || '',
      ...usdFields(),
      invoice_number: form.invoice_number || '',
      came_from: form.came_from || null,
      product_id: null,
      product_name: productName,
      qty: 1, unit_price: amount, total_price: amount, discount: 0,
      special_request: form.special_request || '',
      created_by_email: editOrder ? (editOrder.created_by_email || userEmail) : userEmail,
    }
  }

  // Every cost on an order is money the shop actually pays out — the courier,
  // the wrapping — whether or not the customer pays it back. So each one is
  // recorded in Cost Management against its invoice, where the invoice number
  // both groups them and stops the same cost being logged twice on an edit.
  async function logChargeExpenses(invoiceNo) {
    const inv = invoiceNo || form.invoice_number || form.customer_name || ''
    for (const c of liveCharges()) {
      if (c.expenseId) continue     // already there: syncCoveredCosts keeps it up to date
      const desc = `${c.label} — ${inv}`
      const { data } = await supabase.from('expenses').select('id').eq('description', desc).limit(1)
      if (data && data.length) continue
      let payload = {
        description: desc,
        category: chargeCategory(c.label),
        amount: c.amount,
        currency: 'MVR',
        expense_date: form.order_date || today(),
        reference: inv || null,
      }
      let { error } = await supabase.from('expenses').insert(payload)
      while (error && dropMissingCol(error, payload)) { error = (await supabase.from('expenses').insert(payload)).error }
      if (error) toast.error(`"${c.label}" was not saved in Cost Management: ${error.message}`)
    }
  }

  // The costs the shop covers that were read back in openEdit: carry a change or
  // a removal through to Cost Management. Untouched ones are left alone.
  async function syncCoveredCosts() {
    const inv = form.invoice_number || form.customer_name || ''
    const gone = []
    for (const e of editCovered) {
      const c = (form.charges || []).find(x => x.expenseId === e.id)
      if (!c) { if (!(form.charges || []).some(x => x.covered && x.label === e.label)) gone.push(e); continue }
      const label = (c.label || '').trim() || 'Extra cost', amount = parseFloat(c.amount) || 0
      if (!(amount > 0)) { gone.push(e); continue }
      if (label === e.label && amount === Number(e.amount)) continue
      const patch = { description: `${label} — ${inv}` }
      if (label !== e.label) patch.category = chargeCategory(label)
      if (amount !== Number(e.amount)) Object.assign(patch, { amount }, e.currency === 'USD' ? { currency: 'MVR', usd_amount: null, fx_rate: null } : {})
      const { error } = await supabase.from('expenses').update(patch).eq('id', e.id)
      if (error) toast.error(`"${e.label}" was not changed in Cost Management: ${error.message}`)
      else logAudit('update', 'expense', `${patch.category || e.category} · ${patch.description}`, { amount, was: Number(e.amount), why: 'changed on its order' })
    }
    if (!gone.length) return
    // One with a payment slip, or matched to the bank statement, was really paid, so it stays
    const h = await supabase.from('reconciliations').select('cleared')
    const cleared = new Set((h.data || []).flatMap(r => (Array.isArray(r.cleared) ? r.cleared : [])))
    for (const e of gone) {
      if ((e.slips || []).length) { toast.error(`"${e.label}" stays in Cost Management: it has a payment slip. Delete it there if it is wrong.`); continue }
      if (h.error || cleared.has('expense:' + e.id)) { toast.error(`"${e.label}" stays in Cost Management: ${h.error ? 'could not check your bank matches' : 'it is matched to your bank statement'}`); continue }
      const { error } = await supabase.from('expenses').delete().eq('id', e.id)
      if (error) toast.error(`"${e.label}" is still in Cost Management: ${error.message}`)
      else logAudit('delete', 'expense', `${e.category} · ${e.description}`, { amount: Number(e.amount), expense_date: e.expense_date, why: 'removed from its order' })
    }
  }

  // Bring the invoice's cost lines in line with the form: update what is still
  // there, remove what was taken away, add what is new. Only costs the customer
  // pays get a line — one the shop covers is a cost to us, not a charge to them.
  async function syncChargeRows(existingRows) {
    const wanted = liveCharges().filter(c => !c.covered)
    const existing = [...(existingRows || [])]
    for (let i = 0; i < Math.max(wanted.length, existing.length); i++) {
      const w = wanted[i], e = existing[i]
      if (w && e) {
        const payload = buildChargeRow(w.label, w.amount)
        let { error } = await supabase.from('orders').update(payload).eq('id', e.id)
        while (error && dropMissingCol(error, payload)) { error = (await supabase.from('orders').update(payload).eq('id', e.id)).error }
        if (error) toast.error(`Extra cost "${w.label}" was not saved: ${error.message}`)
      } else if (w && !e) {
        const payload = buildChargeRow(w.label, w.amount)
        let { error } = await supabase.from('orders').insert(payload)
        while (error && dropMissingCol(error, payload)) { error = (await supabase.from('orders').insert(payload)).error }
        if (error) toast.error(`Extra cost "${w.label}" was not saved: ${error.message}`)
      } else if (!w && e) {
        const { error } = await supabase.from('orders').delete().eq('id', e.id)
        if (error) toast.error(`An extra cost was not removed: ${error.message}`)
      }
    }
  }



  function buildPayload(item, itemDiscount, isFirst = false) {
    // Every extra cost is now its own invoice line, so a product row carries the
    // product and nothing else. The legacy per-row amounts are cleared on save
    // so an older order isn't counted twice once its costs become lines.
    const mergedFee = 0, mergedGift = 0
    return {
      special_request: form.special_request || '',
      delivery_fee: 0,
      delivery_fee_covered: false,
      special_request_cost: 0,
      special_request_covered: isFirst ? !!form.special_request_covered : false,
      customer_id: form.customer_id || null,
      customer_name: form.customer_name || '',
      channel: form.channel,
      status: form.status,
      order_date: form.order_date,
      notes: boatNotes(form.notes || '', goesByBoat ? boatField() : null),
      payment_status: form.payment_status,
      payment_method: form.payment_method || '',
      transfer_reference: form.transfer_reference || '',
      ...usdFields(),
      invoice_number: form.invoice_number || '',
      came_from: form.came_from || null,
      fulfilment: form.fulfilment || 'delivery',
      boat: boatField(),
      delivery_person: form.fulfilment === 'pickup' ? '' : (form.delivery_person || ''),
      delivery_date: form.delivery_date || null,
      delivery_time: form.delivery_time || null,
      product_id: item.product_id || null,
      stock_place: item.stock_place || null,
      product_name: item.product_name,
      qty: parseInt(item.qty) || 0,
      // Records whether this row's stock is currently out of inventory, so the
      // deduction is never applied or reversed twice across its life.
      ...(stockAtDispatch ? { stock_deducted: consumesStock(form.status) } : {}),
      unit_price: parseFloat(item.unit_price) || 0,
      total_price: Math.max(0, (parseFloat(item.unit_price) || 0) * (parseInt(item.qty) || 0) - (itemDiscount || 0)) + mergedFee + mergedGift,
      discount: itemDiscount || 0,
      created_by_email: editOrder ? (editOrder.created_by_email || userEmail) : userEmail,
    }
  }

  // Retry without a column this database does not have yet — and only that.
  // Matching any error that mentions a column meant a not-null violation deleted
  // the offending field and saved anyway, which loses the very data that failed.
  function dropMissingCol(error, payload) {
    const msg = error?.message || ''
    if (!/column .* does not exist|could not find|schema cache/i.test(msg)) return false
    const m = msg.match(/'([a-z_]+)' column/i) || msg.match(/column "?([a-z_]+)"?/i)
    const col = m && m[1]
    if (col && col in payload) { delete payload[col]; return true }
    return false
  }

  async function applyStockDelta(productId, delta, place) {
    await adjustStock(productId, delta, place)
  }

  // These rows as they are in the database now. A page can stay open for hours
  // while somebody else moves, cancels or deletes the same order.
  async function readRows(ids) {
    const { data, error } = await supabase.from('orders').select('*').in('id', ids)
    if (error) { toast.error('Could not check the order: ' + error.message); return null }
    const by = new Map((data || []).map(r => [r.id, r]))
    if (ids.some(id => !by.has(id))) { toast.error('Someone else has changed or deleted this order. The list is up to date now.'); load(); return null }
    return ids.map(id => by.get(id))
  }

  // Save a row only if its stock is still where we saw it, so two people pressing
  // at once can't both give the same toys back. True when this save was the one.
  async function claimRow(row, patch, only = q => q) {
    const run = () => {
      const q = only(supabase.from('orders').update(patch).eq('id', row.id))
      if (!stockAtDispatch) return q.select('id')
      return (row.stock_deducted == null ? q.is('stock_deducted', null) : q.eq('stock_deducted', !!row.stock_deducted)).select('id')
    }
    let { data, error } = await run()
    while (error && dropMissingCol(error, patch)) { ({ data, error } = await run()) }
    if (error) { toast.error('Could not save: ' + error.message); return false }
    if (!data?.length) { toast.error('Someone else has just changed this order. The list is up to date now.'); return false }
    return true
  }

  async function save() {
    if (!form.customer_id) { toast.error('Please select a customer'); return }
    const validItems = cartItems.filter(i => (i.product_id || i.gone) && i.qty)
    if (validItems.length === 0) { toast.error('Add at least one product'); return }
    const short = consumesStock(form.status) && validItems.find(i => shelfShort(i) != null)
    if (short) { toast.error(`Only ${shelfShort(short)} of ${short.product_name} at ${short.stock_place}. Add the product again to take the rest from another location.`); return }
    if (goesByBoat) {
      // The same details the website asks for. An older order may be missing some.
      const missing = [['island', 'island'], ['name', 'boat name'], ['phone', 'boat phone number'], ['time', 'departure time'], ['spot', 'boat location']]
        .filter(([k]) => !String(form.boat[k] || '').trim() && !(k === 'time' && form.boat.when)).map(([, l]) => l)
      if (missing.length) { toast.error(`Add the ${missing.join(', ')}`); return }
    }
    // A new order needs a number. An older one without it can still be corrected.
    const typedNumber = (form.contact_number || '').trim()
    const noNumber = !hasNumber(customers.find(c => c.id === form.customer_id)?.phone)
    if (noNumber && (!editOrder || typedNumber) && !hasNumber(typedNumber)) { toast.error(NUMBER_NEEDED); return }
    // Moving a sale out of or into a closed month changes figures already signed off
    if (!editOrder || editOrder.order_date !== form.order_date) {
      const from = editOrder?.order_date
      const earliest = from && from < form.order_date ? from : form.order_date
      if (await blockedByLock(earliest, { action: 'save this date' })) return
    }
    // The items and prices of a sale in a closed month are fixed too
    if (editOrder && isRevenue(editOrder) && (form.status === 'cancelled' || validItems.length !== editOrderRows.length
      || validItems.some((x, i) => (x.product_id || '') !== (editOrderRows[i].product_id || '') || Number(x.qty) !== Number(editOrderRows[i].qty) || Number(x.unit_price) !== Number(editOrderRows[i].unit_price)))
      && await blockedByLock(editOrder.order_date, { action: 'change what was sold' })) return
    setSaving(true)
    if (noNumber && typedNumber) {
      const { error } = await supabase.from('customers').update({ phone: typedNumber }).eq('id', form.customer_id)
      if (error) { setSaving(false); toast.error('Could not save the contact number: ' + error.message); return }
      setCustomers(prev => prev.map(c => c.id === form.customer_id ? { ...c, phone: typedNumber } : c))
    }

    if (editOrder) {
      // Should the edited order be holding its stock out after this save?
      const newHold = stockAtDispatch ? consumesStock(form.status) : (form.status !== 'cancelled')
      // Reconcile each cart item against its original row (by position). The rule
      // is the same every time: give back whatever the row was holding, then take
      // out whatever it should hold now. That covers a qty change, a product swap,
      // and a status moving into or out of "dispatched" — without double-counting.
      const oldRows = editOrderRows.length ? await readRows(editOrderRows.map(r => r.id)) : []
      if (!oldRows) { setSaving(false); return }
      if (oldRows.some((r, i) => r.status !== editOrderRows[i].status || r.payment_status !== editOrderRows[i].payment_status)) {
        setSaving(false)
        toast.error(`This order changed while you had it open: it is now ${oldRows[0].status} and ${oldRows[0].payment_status || 'unpaid'}. Close this and open it again.`)
        load(); return
      }
      // The rows as this save leaves them. If one is refused the form carries on
      // from here, so pressing Save again neither adds an item nor moves stock twice.
      const rowsNow = [...oldRows]
      const stop = message => { setEditOrderRows(rowsNow.filter(Boolean)); setSaving(false); toast.error(message); load() }
      const maxLen = Math.max(validItems.length, oldRows.length)
      for (let idx = 0; idx < maxLen; idx++) {
        const newItem = validItems[idx]
        const oldRow = oldRows[idx]
        const itemSubtotal = newItem ? parseFloat(newItem.unit_price) * parseInt(newItem.qty) : 0
        const itemDiscount = form.discount_type === 'percent'
          ? itemSubtotal * (parseFloat(form.discount_value || 0) / 100)
          : parseFloat(form.discount_value || 0) / validItems.length

        if (newItem && oldRow) {
          // UPDATE existing row
          const payload = buildPayload(newItem, itemDiscount, idx === 0)
          let { error } = await supabase.from('orders').update(payload).eq('id', oldRow.id)
          while (error && dropMissingCol(error, payload)) { error = (await supabase.from('orders').update(payload).eq('id', oldRow.id)).error }
          if (error) { console.error(error); return stop('Failed to update: ' + error.message) }
          rowsNow[idx] = { ...oldRow, ...payload }
          if (holdsStock(oldRow) && oldRow.product_id) await applyStockDelta(oldRow.product_id, parseInt(oldRow.qty) || 0, oldRow.stock_place)
          if (newHold && newItem.product_id) await applyStockDelta(newItem.product_id, -(parseInt(newItem.qty) || 0), newItem.stock_place)
        } else if (newItem && !oldRow) {
          // INSERT newly added row
          const payload = buildPayload(newItem, itemDiscount, idx === 0)
          const { data, error } = await insertStrip('orders', payload, true)
          if (error) { console.error(error); return stop('Failed to add item: ' + error.message) }
          rowsNow[idx] = { ...payload, ...(data || [])[0] }
          if (newHold && newItem.product_id) await applyStockDelta(newItem.product_id, -(parseInt(newItem.qty) || 0), newItem.stock_place)
        } else if (!newItem && oldRow) {
          // DELETE removed row and restore whatever stock it was holding
          const { error } = await supabase.from('orders').delete().eq('id', oldRow.id)
          if (error) return stop(`${oldRow.product_name} was not removed: ${error.message}`)
          rowsNow[idx] = null
          if (holdsStock(oldRow) && oldRow.product_id) await applyStockDelta(oldRow.product_id, parseInt(oldRow.qty) || 0, oldRow.stock_place)
        }
      }
      // Extra costs — bring the invoice's cost lines in line with the form and
      // record each one in Cost Management.
      await syncChargeRows(editChargeRows)
      await syncCoveredCosts()
      await logChargeExpenses()
      logAudit('update', 'order', `${form.invoice_number || ''} — ${form.customer_name}`, { items: validItems.length, total: cartTotal, came_from: cameFromLabel(form.came_from) || null })
      setSaving(false)
      toast.success(`Order updated!${validItems.length > 1 ? ` (${validItems.length} items)` : ''}`)
      setModal(false); load(); return
    }

    // Everything on the invoice goes in together: all of it is saved, or none.
    const number = await freeInvoiceNo(form.invoice_number || newInvoiceNo(getSettings().invoicePrefix))
    if (number !== form.invoice_number) setForm(p => ({ ...p, invoice_number: number }))
    const lines = validItems.map((item, i) => {
      const itemSubtotal = parseFloat(item.unit_price) * parseInt(item.qty)
      const itemDiscount = form.discount_type === 'percent'
        ? itemSubtotal * (parseFloat(form.discount_value || 0) / 100)
        : parseFloat(form.discount_value || 0) / validItems.length
      return { ...buildPayload(item, itemDiscount, i === 0), invoice_number: number }
    })
    const extras = liveCharges().filter(c => !c.covered).map(c => ({ ...buildChargeRow(c.label, c.amount), invoice_number: number }))
    const { error } = await insertStrip('orders', [...lines, ...extras])
    if (error) { console.error(error); setSaving(false); toast.error('Failed to save: ' + error.message); return }
    for (const item of validItems) {
      // Stock comes out as the order is created (unless it is created as cancelled).
      const deductNow = stockAtDispatch ? consumesStock(form.status) : true
      if (deductNow && item.product_id) {
        const moved = await adjustStock(item.product_id, -(parseInt(item.qty) || 0), item.stock_place)
        announceStock(moved, -1, toast, getSettings().lowStockThreshold)
      }
    }
    // The extra costs, in Cost Management too
    await logChargeExpenses(number)
    logAudit('create', 'order', `${number} — ${form.customer_name}`, { items: validItems.length, total: cartTotal, came_from: cameFromLabel(form.came_from) || null })
    setSaving(false)
    toast.success(`Order added!${validItems.length > 1 ? ` (${validItems.length} items)` : ''}`)
    setModal(false); load()
  }

  async function uploadSlip(file) {
    if (!file) return
    setUploadingSlip(true)
    const { url, before, after } = await uploadImage(file, { prefix: 'slip', preset: SLIP })
    setPayForm(p => ({ ...p, transfer_slip_url: url }))
    setUploadingSlip(false)
    const saved = savingLabel(before, after)
    toast.success(saved ? `Slip uploaded · ${saved}` : 'Slip uploaded!')
    // Read the original, not the shrunk copy — the scan wants every pixel it can
    // get, and the stored size has nothing to do with it.
    if ((file.type || '').startsWith('image/')) scanCustomerSlip(file, payModal)
  }

  // Opening the payment box always starts from this order's own state — the
  // previous slip's reading must not be left on screen against a different
  // customer's payment.
  function openPayModal(o) {
    slip.clear()
    setPayModal(o)
    setPayForm({
      payment_method: o.payment_method || 'Cash',
      transfer_reference: o.transfer_reference || '',
      transfer_slip_url: o.transfer_slip_url || '',
      payment_status: o.payment_status || 'paid',
      transfer_payer: o.transfer_payer || '',
      transfer_amount: o.transfer_amount ?? '',
      transfer_date: o.transfer_date || '',
      transfer_time: o.transfer_time || '',
      paid_on: paidDay(o) || o.transfer_date || today(),
      move_sale: false,
    })
    // If a slip is attached but no reference was ever saved, read it now rather
    // than making you press a button every single time.
    if (o.transfer_slip_url && !o.transfer_reference && !/\.pdf(\?|$)/i.test(o.transfer_slip_url)) {
      scanCustomerSlip(o.transfer_slip_url, o)
    }
  }

  // Read the slip the customer sent — the reference is what lets reconciliation
  // tie this order to the line on the bank statement.
  // `target` is the order being paid — passed in so the total is right even when
  // the scan starts as the modal opens (before payModal state has settled).
  function scanCustomerSlip(source, target) {
    const total = netOf(target || payModal)     // the slip is matched against what is owed
    return slip.scan(source, found => {
      let before
      setPayForm(p => {
        before = {
          transfer_reference: p.transfer_reference, transfer_payer: p.transfer_payer,
          transfer_amount: p.transfer_amount, transfer_date: p.transfer_date, transfer_time: p.transfer_time,
          payment_status: p.payment_status, paid_on: p.paid_on,
        }
        // Set Paid or Partial straight from the amount the slip shows: it covers
        // the order (or more) → paid; less but positive → partial. Still editable.
        // A cent of tolerance absorbs rounding.
        const amt = found.amount != null ? Number(found.amount) : null
        let payment_status = p.payment_status
        if (amt != null && total > 0) payment_status = amt + 0.01 >= total ? 'paid' : (amt > 0 ? 'partial' : p.payment_status)
        return {
          ...p,
          transfer_reference: found.reference || p.transfer_reference,
          // Who actually sent it — often a family member, not the account holder
          transfer_payer: found.counterparty || found.fromName || p.transfer_payer,
          transfer_amount: found.amount != null ? found.amount : p.transfer_amount,
          transfer_date: found.date || p.transfer_date,
          // The slip says when the money was sent
          paid_on: found.date && found.date <= today() ? found.date : p.paid_on,
          transfer_time: found.time || p.transfer_time,
          payment_status,
        }
      })
      // Say what was detected, so the auto-set status isn't a surprise
      if (found.amount != null && total > 0) {
        const amt = Number(found.amount)
        toast.info(`Slip reads MVR ${amt.toFixed(2)} — marked ${amt + 0.01 >= total ? 'Paid' : (amt > 0 ? 'Partial' : 'unchanged')}`)
      }
      return before
    })
  }

  async function savePayment() {
    if (!payModal) return
    const isPaid = payForm.payment_status === 'paid'
    const paidOn = payForm.paid_on || today()
    if (isPaid && paidOn > today()) { toast.error('The payment date can’t be in the future'); return }
    // A payment made now for an order from a closed month is fine: the sale then
    // counts today. Only a payment dated inside it, or taking one back, is not.
    if (isPaid ? await blockedByLock(paidOn, { action: 'record this payment' })
      : isRevenue(payModal) && payModal.status !== 'delivered' && await blockedByLock(payModal.order_date, { action: 'take this payment back' })) return
    setSaving(true)
    const patch = {
      payment_status: payForm.payment_status,
      payment_method: payForm.payment_method,
      transfer_reference: payForm.transfer_reference,
      transfer_slip_url: payForm.transfer_slip_url,
      transfer_payer: payForm.transfer_payer || null,
      transfer_amount: payForm.transfer_amount === '' || payForm.transfer_amount == null ? null : Number(payForm.transfer_amount),
      transfer_date: payForm.transfer_date || null,
      transfer_time: payForm.transfer_time || null,
      paid_at: isPaid ? paidAtFor(paidOn, payModal) : null,
      ...(isPaid && payForm.move_sale && !isLocked(payModal.order_date, await getLock()) ? { order_date: paidOn } : {}),
    }
    // An invoice is one row PER LINE ITEM — mark every sibling row too, so a
    // multi-item invoice doesn't end up half paid / half unpaid.
    const run = pl => {
      let q = supabase.from('orders').update(pl)
      if (payModal.invoice_number) q = q.eq('invoice_number', payModal.invoice_number).eq('customer_id', payModal.customer_id)
      else q = q.eq('id', payModal.id)
      return q
    }
    let { error: payErr } = await run(patch)
    while (payErr && dropMissingCol(payErr, patch)) { payErr = (await run(patch)).error }
    if (payErr) { setSaving(false); toast.error('Could not save: ' + payErr.message); return }
    logAudit('payment', 'order', `${payModal.invoice_number || payModal.id} — ${payModal.customer_name}`, { status: payForm.payment_status, method: payForm.payment_method, ...(isPaid ? { paid_on: paidOn } : {}), ...(isPaid && payForm.move_sale ? { sale_day: paidOn } : {}) })
    setSaving(false); toast.success('Payment recorded!'); setPayModal(null); load()
  }

  // What can still be given back on a line: its price less its discount and less
  // any refund already given. Nothing when no payment is recorded.
  const wasPaid = r => ['paid', 'partial'].includes(r.payment_status)
  const refundLeft = r => wasPaid(r) ? Math.max(0, r2(netOf(r) - (Number(r.refund_amount) || 0))) : 0
  const leftOf = rows => r2(rows.reduce((t, r) => t + refundLeft(r), 0))
  const canRefund = o => invoiceRows(o).some(r => refundLeft(r) > 0)
  const canReturn = o => canRefund(o) || invoiceRows(o).some(r => r.status !== 'cancelled' && !isChargeLine(r))
  const refundedOf = o => r2(invoiceRows(o).reduce((t, r) => t + (Number(r.refund_amount) || 0), 0))

  // The lines the refund box offers: the whole invoice, less what is finished with
  const returnRows = order => invoiceRows(order).filter(r => r.status !== 'cancelled' || refundLeft(r) > 0)
    .sort((a, b) => isChargeLine(a) - isChargeLine(b))

  function openReturn(order) {
    const rows = returnRows(order)
    setReturnModal(order)
    setReturnForm({
      ids: rows.map(r => r.id), mode: rows.some(r => r.status !== 'cancelled') ? 'back' : 'money',
      reason: '', refund_amount: leftOf(rows) || '',
      refund_method: /cash/i.test(order.payment_method || '') ? 'Cash' : 'BML Transfer', refund_reference: '', refunded_on: localToday(),
    })
  }

  function tickReturn(id) {
    setReturnForm(p => {
      const ids = p.ids.includes(id) ? p.ids.filter(x => x !== id) : [...p.ids, id]
      return { ...p, ids, refund_amount: leftOf(returnRows(returnModal).filter(r => ids.includes(r.id))) || '' }
    })
  }

  // One refund over several lines: each carries its share, to the cent
  function splitRefund(rows, amount) {
    const left = rows.map(r => Math.round(refundLeft(r) * 100))
    const total = left.reduce((a, b) => a + b, 0)
    let rest = Math.round(amount * 100), pool = total
    return left.map(c => {
      const share = pool > 0 ? Math.min(c, Math.round(rest * c / pool)) : 0
      rest -= share; pool -= c
      return share / 100
    })
  }

  async function saveReturn() {
    if (!returnModal) return
    const shown = returnRows(returnModal).filter(r => returnForm.ids.includes(r.id))
    const refund = r2(parseFloat(returnForm.refund_amount) || 0)
    const on = returnForm.refunded_on || localToday()
    const back = returnForm.mode === 'back'
    if (!shown.length) { toast.error('Tick what you are refunding'); return }
    if (refund < 0) { toast.error('The refund can’t be less than 0'); return }
    if (!back && !(refund > 0)) { toast.error('Type how much you are giving back'); return }
    if (refund > 0 && !shown.some(wasPaid)) { toast.error('No payment is recorded for this order. Record the payment first, then refund it.'); return }
    if (refund > leftOf(shown)) { toast.error(`The most you can give back for this is MVR ${leftOf(shown).toFixed(2)}`); return }
    if (refund > 0 && on > localToday()) { toast.error('The refund date can’t be in the future'); return }
    const shares = splitRefund(shown, refund)
    // The refund is money of the day it was given, so an order from a closed month
    // can come back. The order's own month is only touched when its sale goes away
    // with no refund, or when a cancelled sale counts again because of one.
    if (refund > 0 && await blockedByLock(on, { action: 'record this refund' })) return
    const moves = shown.find((r, i) => netOf(r) > 0 && !(Number(r.refund_amount) > 0)
      && (r.status === 'cancelled' ? shares[i] > 0 : back && isRevenue(r) && !(shares[i] > 0)))
    if (moves && await blockedByLock(moves.order_date, { action: 'refund this order' })) return
    setSaving(true)
    const rows = await readRows(shown.map(r => r.id))
    if (!rows) { setSaving(false); setReturnModal(null); return }
    if (rows.some((r, i) => r.status !== shown[i].status || r.payment_status !== shown[i].payment_status
      || netOf(r) !== netOf(shown[i]) || (Number(r.refund_amount) || 0) !== (Number(shown[i].refund_amount) || 0))) {
      setSaving(false); toast.error('This order changed while you had it open. Open the refund again.'); setReturnModal(null); load(); return
    }
    const inv = returnModal.invoice_number || rows[0].id.slice(0, 6)
    const names = rows.map(r => isChargeLine(r) ? chargeLabel(r) : r.product_name).join(', ')
    // The refund's cost goes in first, being what a closed month can refuse, then
    // the order, then the stock: a refusal leaves nothing half done.
    let costId = null
    if (refund > 0) {
      // Money leaving the bank needs a matching cost, carrying the transaction
      // reference so reconciliation pairs it with the debit. One transfer, one
      // cost, however many lines it covers.
      const exp = {
        description: `Refund — ${names} (${inv})${returnForm.reason ? ': ' + returnForm.reason : ''}`,
        category: 'Returns / Refunds',
        amount: refund,
        expense_date: on,
        reference: returnForm.refund_reference || null,
        paid_from: /cash/i.test(returnForm.refund_method) ? 'cash' : 'bank',
      }
      const { data, error } = await insertStrip('expenses', exp, true)
      if (error) { setSaving(false); toast.error('Refund not saved: ' + error.message); return }
      costId = (data || [])[0]?.id
    }
    const done = []
    for (const [i, row] of rows.entries()) {
      const cancel = back && row.status !== 'cancelled'
      const patch = {
        ...(cancel ? { status: 'cancelled', ...(stockAtDispatch ? { stock_deducted: false } : {}) } : {}),
        notes: `${cancel ? 'RETURNED' : 'REFUND'}: ${[returnForm.reason, `Refund: MVR ${shares[i].toFixed(2)}`, row.notes].filter(Boolean).join(' | ')}`,
        ...(shares[i] > 0 ? {
          refund_amount: r2((Number(row.refund_amount) || 0) + shares[i]), refunded_on: on,
          refund_method: returnForm.refund_method, refund_reference: returnForm.refund_reference || null,
        } : {}),
      }
      if (await claimRow(row, patch, q => row.refund_amount == null ? q.is('refund_amount', null) : q.eq('refund_amount', row.refund_amount))) { done.push({ row, patch }); continue }
      for (const d of done) await claimRow({ ...d.row, ...d.patch }, Object.fromEntries(Object.keys(d.patch).map(k => [k, d.row[k] ?? null])))
      if (costId) await supabase.from('expenses').delete().eq('id', costId)
      setSaving(false); setReturnModal(null); load(); return
    }
    // Put stock back only for the lines that were actually holding it out.
    let moved = null
    if (back) for (const row of rows) {
      if (row.status === 'cancelled' || !row.product_id || !holdsStock(row)) continue
      const prod = await adjustStock(row.product_id, Number(row.qty) || 0, row.stock_place)
      announceStock(prod, Number(row.qty) || 0, toast)
      moved = prod || moved
    }
    logAudit(back ? 'return' : 'refund', 'order', `${inv} — ${returnModal.customer_name || ''} (${names})`, { reason: returnForm.reason, refund })
    setSaving(false)
    toast.success([refund > 0 ? `MVR ${refund.toFixed(2)} refund saved` : 'Return saved', moved && 'stock restored'].filter(Boolean).join(', '))
    setReturnModal(null); load()
  }

  // One toy of a bigger order can come back while the customer keeps the rest.
  // From then on it is on its own: what happens to the order after that (delivered,
  // paid, edited) must not bring it back to life and take its stock again.
  const invoiceOf = o => `${o.customer_id || ''}|${o.invoice_number || ''}`
  const stillSold = new Set(orders.filter(o => o.invoice_number && o.status !== 'cancelled' && !isChargeLine(o)).map(invoiceOf))
  const cameBack = o => o.status === 'cancelled' && (Number(o.refund_amount) > 0 || /^RETURNED:/.test(o.notes || ''))
  const invKey = o => invoiceOf(o) + (cameBack(o) && stillSold.has(invoiceOf(o)) ? '|returned' : '')

  // Every row of an order — the products bought together on one invoice, plus its
  // charge lines. An invoice moves and cancels as a single order.
  function invoiceRows(order) {
    if (!order) return []
    if (!order.invoice_number) return [order]
    const rows = orders.filter(x => invKey(x) === invKey(order))
    return rows.length ? rows : [order]
  }

  async function updateStatus(id, newStatus) {
    const order = orders.find(o => o.id === id)
    if (!order) return
    const rows = await readRows(invoiceRows(order).map(r => r.id))
    if (!rows) return
    const want = stockAtDispatch ? consumesStock(newStatus) : (newStatus !== 'cancelled')  // should it hold stock after?
    if (isRevenue(order) && !isRevenue({ ...order, status: newStatus })
      && await blockedByLock(order.order_date, { action: `make this order ${newStatus}` })) return
    // Delivered on a day that has now come: the sale counts on that day, unless
    // that would change a closed month.
    const sale = newStatus === 'delivered' ? saleDay(rows.map(r => r.delivery_date).find(Boolean), order.order_date) : order.order_date
    const lock = sale !== order.order_date ? await getLock() : null
    const moveTo = sale !== order.order_date && !isLocked(sale, lock) && !isLocked(order.order_date, lock) ? { order_date: sale } : {}
    for (const row of rows) {
      const held = holdsStock(row)                                   // holding stock now?
      const patch = { status: newStatus, ...moveTo, ...(stockAtDispatch ? { stock_deducted: want } : {}) }
      if (!await claimRow(row, patch)) { load(); return }
      // Move stock only when the holding state actually changes — take it out when
      // dispatched, put it back if it comes off dispatch or is cancelled.
      if (row.product_id && want !== held) {
        const qty = Number(row.qty) || 0
        // One statement, in the database. Reading the level, subtracting here and
        // writing it back meant two people dispatching the same product at the
        // same moment both read the same number and the second write erased the
        // first — stock creeping upward, the shop thinking it held toys it had
        // already sent out.
        const prod = await adjustStock(row.product_id, want ? -qty : qty, row.stock_place)
        announceStock(prod, want ? -qty : qty, toast, getSettings().lowStockThreshold)
      }
    }
    logAudit(newStatus === 'cancelled' ? 'cancel' : 'update', 'order', `${order?.invoice_number || id} — ${order?.customer_name || ''}`, { status: newStatus, items: rows.length })
    load()
  }

  // The refund costs saved for these rows, found by the wording saveReturn gives
  // them; null if they couldn't be looked up.
  async function refundCostsOf(rows) {
    if (!rows.some(r => Number(r.refund_amount) > 0 || /^RETURNED:/.test(r.notes || ''))) return []
    const [x, h] = await Promise.all([
      supabase.from('expenses').select('*').eq('category', 'Returns / Refunds'),
      supabase.from('reconciliations').select('id, cleared'),
    ])
    if (x.error || h.error) return null
    const keys = [...new Set(rows.map(r => `(${r.invoice_number || r.id.slice(0, 6)})`))]
    const cleared = new Set((h.data || []).flatMap(r => (Array.isArray(r.cleared) ? r.cleared : [])))
    return (x.data || []).filter(e => /^Refund — /.test(e.description || '') && keys.some(k => e.description.includes(k)))
      .map(e => ({ ...e, matched: cleared.has('expense:' + e.id) }))
  }

  async function del(id) {
    const order = orders.find(o => o.id === id)
    // With anything that was returned from it: deleting takes the whole invoice
    const rows = order.invoice_number ? orders.filter(o => invoiceOf(o) === invoiceOf(order)) : [order]
    const many = rows.length > 1
    if (rows.some(x => isRevenue(x) || Number(x.refund_amount) > 0) && await blockedByLock(order.order_date, { action: 'delete this order' })) return
    // A return saved its refund as a cost of its own (saveReturn). Left behind, it
    // would lower profit for a sale that is no longer there. A refund already
    // matched to the bank statement was really paid, so that one stays.
    const refunds = await refundCostsOf(rows)
    if (refunds === null) { toast.error('Could not check this order for refunds. Try again.'); return }
    const drop = refunds.filter(e => !e.matched)
    const kept = refunds.length - drop.length
    if (!window.confirm((many
      ? `Delete this order and all ${rows.length} of its lines? Stock will be restored.`
      : 'Delete this order? Stock will be restored.')
      + (drop.length ? `\n\nIts refund of MVR ${drop.reduce((t, e) => t + Number(e.amount), 0).toFixed(2)} will be deleted from your costs too.` : '')
      + (kept ? '\n\nIts refund is matched to your bank statement, so that cost will stay.' : ''))) return
    for (const e of drop) if (await blockedByLock(e.expense_date, { action: 'delete its refund' })) return
    // Stock comes back for the rows this delete really took away, as they were at
    // that moment, so an order somebody else just cancelled isn't given back twice.
    const { data: gone, error: delErr } = await supabase.from('orders').delete().in('id', rows.map(r => r.id)).select('*')
    if (delErr) { toast.error('Not deleted: ' + delErr.message); return }
    for (const row of gone || []) {
      if (holdsStock(row) && row.product_id) await adjustStock(row.product_id, Number(row.qty) || 0, row.stock_place)
    }
    for (const e of drop) {
      const { error } = await supabase.from('expenses').delete().eq('id', e.id)
      if (error) toast.error('The order is deleted, but its refund is still in Cost Management: ' + error.message)
      else logAudit('delete', 'expense', `Returns / Refunds · ${e.description}`, { amount: Number(e.amount), expense_date: e.expense_date, why: 'its order was deleted' })
    }
    logAudit('delete', 'order', `${order?.invoice_number || id} — ${order?.customer_name || ''}`,
      { total: sumNet(rows), items: rows.length })
    toast.success(many ? `Deleted (${rows.length} lines)` : 'Deleted'); load()
  }

  // Whole numbers show without decimals (MVR 385); cents keep 2 (MVR 1,015.50)
  const money = n => n % 1 === 0 ? n.toLocaleString('en-US') : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  // Every product row sharing the invoice number, as "Name x2, ..." plus the
  // invoice grand total. Emoji charge rows become short plain-text labels
  // (emoji would force expensive Unicode SMS encoding).
  function invoiceSummary(o) {
    // Matched on customer + invoice, like everywhere else, so two customers can
    // never have their lines mixed into one message.
    const items = invoiceRows(o)
    const nameOf = r => isChargeLine(r) ? chargeLabel(r) : `${r.product_name} x${r.qty}`
    return { items, list: items.map(nameOf).join(', '), total: sumNet(items) }
  }
  // Status update to the customer. Plain "x" and "-" keep every template GSM-7
  // encoded (160 chars/SMS); × and — would silently switch to Unicode (70/SMS).
  function customerMsg(o) {
    const { list, total } = invoiceSummary(o)
    const greet = `Hi ${(o.customer_name || 'there').trim().split(/\s+/)[0]}`
    const inv = o.invoice_number ? ` ${o.invoice_number}` : ''
    const order = `${list} - MVR ${money(total)}`
    switch (o.status) {
      case 'transit':
        return `${greet}, good news! Your order${inv} (${order}) is on its way to you. Thank you for shopping with us - Brick's & Joy`
      case 'delivered':
        return `${greet}, your order${inv} (${order}) has been delivered. We hope you love it! Thank you for choosing Brick's & Joy`
      case 'cancelled':
        return `${greet}, your order${inv} has been cancelled. If this is unexpected, please contact us. - Brick's & Joy`
      default:
        return `${greet}, thank you for your order! We received${inv ? ` order${inv}` : ' it'}: ${order}. We'll message you when it's on the way. - Brick's & Joy`
    }
  }
  function paymentMsg(o) {
    const { items, total } = invoiceSummary(o)
    const nameOf = r => isChargeLine(r) ? chargeLabel(r) : `${r.product_name} x${r.qty}`
    const greet = `Hi ${o.customer_name || 'there'},`
    const tail = `Please transfer to:\n${BANK_ACCOUNT_NO}\n${BANK_ACCOUNT_NAME}\nThank you - Brick's & Joy`
    if (items.length > 1) {
      return `${greet}\n${items.map(nameOf).join(', ')},\nTotal: MVR ${money(total)}\n${tail}`
    }
    return `${greet}\n${nameOf(items[0])}, MVR ${money(total)}\n${tail}`
  }
  function deliveryMsg(o, cust) {
    // Same layout as the Message Center delivery note, with plain "x"/"-" so
    // the SMS stays GSM-7 encoded (160 chars per segment instead of 70).
    const pay = (o.payment_status || 'unpaid').toUpperCase() + (o.payment_status !== 'paid' && o.payment_method === 'Transfer Upon Delivery' ? ' - TRANSFER UPON DELIVERY' : '')
    let phone = String(cust?.phone || '').replace(/\D/g, '')
    if (phone.startsWith('960') && phone.length > 7) phone = phone.slice(3)
    const fmtTime = t => {
      if (!t) return ''
      const [h, m] = String(t).split(':').map(Number)
      if (isNaN(h)) return t
      return `${h % 12 || 12}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
    }
    const when = o.delivery_date && fmtTime(o.delivery_time)
      ? `${o.delivery_date} at ${fmtTime(o.delivery_time)}`
      : o.delivery_date || fmtTime(o.delivery_time) || ''
    // Every product on the invoice and the amount for the whole order — the
    // driver is delivering all of it and collects one total.
    const { items, list, total } = invoiceSummary(o)
    const place = orderAddress(items, cust)
    // Written at checkout: change for cash, or anything else they asked for
    const customerNote = (items.map(r => r.special_request || '').find(t => t.includes('Customer note: ')) || '').split('Customer note: ').slice(1).join('Customer note: ').trim()
    return [
      `Delivery - Brick's & Joy`,
      `${items.length > 1 ? 'Items' : 'Item'}: ${list}`,
      `Name: ${o.customer_name || 'Walk-in'}${phone ? ` - ${phone}` : ''}`,
      place.address ? `Address: ${place.address}${place.landmark ? `, ${place.landmark}` : ''}` : null,
      when ? `When: ${when}` : null,
      `Total: MVR ${Number(total || 0).toFixed(2)} (${pay})`,
      cust?.notes ? `Drop: ${cust.notes}` : null,
      customerNote ? `Customer note: ${customerNote}` : null,
    ].filter(Boolean).join('\n')
  }
  function openSms(order) {
    const cust = customers.find(c => c.id === order.customer_id)
    setSmsForm({ mode: 'customer', to: cust?.phone || '', contactId: '', message: customerMsg(order) })
    setSmsModal({ ...order, _cust: cust })
  }
  function smsModeSwitch(mode) {
    const o = smsModal
    if (mode === 'customer') setSmsForm({ mode, to: o._cust?.phone || '', contactId: '', message: customerMsg(o) })
    else if (mode === 'payment') setSmsForm({ mode, to: o._cust?.phone || '', contactId: '', message: paymentMsg(o) })
    else setSmsForm({ mode, to: '', contactId: '', message: deliveryMsg(o, o._cust) })
  }
  function pickContact(id) {
    const c = contacts.find(x => x.id === id)
    setSmsForm(p => ({ ...p, contactId: id, to: c?.phone || p.to }))
  }
  // ── Website slip review ────────────────────────────────────────────────────
  const [slipAsk, setSlipAsk] = useState(null)       // invoice being asked about
  const [slipReason, setSlipReason] = useState('')
  const [slipBusy, setSlipBusy] = useState(false)
  const [slipMode, setSlipMode] = useState('replace')   // 'replace' a bad slip, or ask for an extra one ('add')
  const [extraSlips, setExtraSlips] = useState([])
  useEffect(() => {
    const inv = viewModal?.invoice_number
    if (!inv) { setExtraSlips([]); return }
    let live = true
    supabase.from('order_slips').select('*').eq('invoice_number', inv).order('created_at').then(({ data }) => { if (live) setExtraSlips(data || []) }, () => {})
    return () => { live = false }
  }, [viewModal?.invoice_number])
  async function reviewSlip(invoice, action, reason = '', mode = 'replace') {
    setSlipBusy(true)
    const { data, error } = await supabase.shop('slip-review', { invoice, action, reason, mode })
    setSlipBusy(false)
    if (error) { toast.error(error.message || 'Could not update'); return }
    logAudit('payment', 'order', `${invoice} — ${action === 'ok' ? 'payment confirmed' : mode === 'add' ? 'extra slip requested' : 'new slip requested'}`, { reason })
    const msg = action === 'ok' ? 'Payment confirmed' : mode === 'add' ? 'Extra slip requested' : 'New slip requested'
    const n = data?.notified || ''
    if (/^Not sent/.test(n)) toast.error(`${msg} — but the customer was not told: ${n}`)
    else toast.success(`${msg} · ${n}`)
    setSlipAsk(null); setSlipReason(''); setViewModal(null)
    load()
  }

  async function sendSms() {
    if (!smsForm.to) { toast.error('Enter a phone number'); return }
    if (!smsForm.message.trim()) { toast.error('Message is empty'); return }
    setSmsSending(true)
    try {
      await sendSMS(smsForm.to, smsForm.message)
      toast.success('SMS sent!')
      setSmsModal(null)
    } catch (e) {
      toast.error('SMS failed: ' + e.message)
    }
    setSmsSending(false)
  }

  function printReceipt(order) {
    let customer = customers.find(c => c.id === order.customer_id) || { name: order.customer_name || 'Walk-in' }
    let items = invoiceRows(order)
    const itemsTotal = sumGross(items)                 // the lines, before discount
    const netTotal = sumNet(items)                     // and what the SMS already says
    const discountTotal = items.reduce((s, it) => s + Number(it.discount || 0), 0)
    const payStatus = order.payment_status || 'unpaid'
    const payColor = payStatus === 'paid' ? '#1D9E75' : payStatus === 'partial' ? '#f57f17' : '#c62828'
    const logoUrl = window.location.origin + '/logo-full.png?v=2'
    // Anything a shopper could have typed is escaped before it goes into HTML.
    customer = escObj(customer); items = items.map(escObj); order = escObj(order)
    printHtml(`
      <html><head><title>Receipt — ${order.invoice_number || 'Order'}</title>
      <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;600;700;800&display=swap" rel="stylesheet">
      <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: 'Poppins', Arial, sans-serif; color: #0d1b2a; padding: 36px; max-width: 560px; margin: 0 auto; }
        .doc-header { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 20px; border-bottom: 3px solid #FFA500; margin-bottom: 24px; }
        .brand img { height: 50px; width: auto; max-width: 200px; object-fit: contain; }
        .brand-tag { font-size: 10px; color: #aaa; text-transform: uppercase; letter-spacing: 1.2px; margin-top: 2px; }
        .doc-type { text-align: right; }
        .doc-type-label { font-size: 11px; font-weight: 700; color: #FFA500; text-transform: uppercase; letter-spacing: 1.5px; }
        .doc-inv { font-size: 20px; font-weight: 900; color: #0d1b2a; letter-spacing: -0.5px; margin-top: 4px; }
        .doc-date { font-size: 12px; color: #aaa; margin-top: 3px; }
        .info-row { display: flex; gap: 32px; margin-bottom: 22px; padding-bottom: 18px; border-bottom: 1px solid #f0f0f0; }
        .info-block .lbl { font-size: 10px; color: #bbb; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px; font-weight: 600; }
        .info-block .val { font-size: 14px; font-weight: 700; color: #0d1b2a; }
        .info-block .sub { font-size: 11px; color: #aaa; margin-top: 2px; }
        .items-head { display: flex; justify-content: space-between; font-size: 10px; color: #bbb; text-transform: uppercase; letter-spacing: 0.6px; font-weight: 700; padding: 0 0 8px; border-bottom: 1px solid #eee; margin-bottom: 4px; }
        .item-row { display: flex; justify-content: space-between; align-items: center; padding: 11px 0; border-bottom: 1px solid #f5f5f5; }
        .item-name { font-size: 14px; font-weight: 600; color: #0d1b2a; }
        .item-qty { font-size: 12px; color: #aaa; margin-top: 2px; }
        .item-total { font-size: 14px; font-weight: 700; color: #0d1b2a; }
        .total-block { display: flex; justify-content: space-between; align-items: center; margin-top: 16px; padding: 16px 20px; background: #0d1b2a; border-radius: 10px; }
        .total-label { font-size: 11px; color: rgba(255,255,255,0.5); text-transform: uppercase; letter-spacing: 1px; }
        .total-amount { font-size: 24px; font-weight: 900; color: #FFA500; letter-spacing: -0.8px; }
        .pay-section { margin-top: 18px; display: flex; gap: 20px; align-items: flex-start; flex-wrap: wrap; padding-top: 14px; border-top: 1px solid #f0f0f0; }
        .badge { display: inline-flex; padding: 4px 14px; border-radius: 99px; font-size: 11px; font-weight: 700; background: ${payColor}15; color: ${payColor}; border: 1px solid ${payColor}40; }
        .pay-detail .lbl { font-size: 10px; color: #bbb; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 3px; }
        .pay-detail .val { font-size: 13px; font-weight: 600; color: #333; }
        .notes { margin-top: 14px; background: #fffbf0; border-left: 3px solid #FFA500; padding: 10px 14px; border-radius: 0 8px 8px 0; }
        .notes .lbl { font-size: 10px; color: #aaa; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px; }
        .notes .val { font-size: 12px; color: #555; line-height: 1.6; }
        .doc-footer { margin-top: 36px; padding-top: 14px; border-top: 1px solid #f0f0f0; display: flex; justify-content: space-between; align-items: center; }
        .footer-msg { font-size: 11px; color: #ccc; font-style: italic; }
        .footer-brand { font-size: 11px; font-weight: 700; color: #0d1b2a; }
        @media print { body { padding: 20px; } }
      </style></head>
      <body>
        <div class="doc-header">
          <div class="brand">
            <img src="${logoUrl}" alt="Brick's &amp; Joy" />
            <div id="bFb" style="display:none;font-size:18px;font-weight:800;color:#0d1b2a">Brick's &amp; Joy</div>
            <div class="brand-tag">Official Receipt</div>
          </div>
          <div class="doc-type">
            <div class="doc-type-label">Receipt</div>
            <div class="doc-inv">${order.invoice_number || '—'}</div>
            <div class="doc-date">${order.order_date || '—'}</div>
          </div>
        </div>
        <div class="info-row">
          <div class="info-block">
            <div class="lbl">Customer</div>
            <div class="val">${customer.name}</div>
            ${customer.phone ? `<div class="sub">${customer.phone}</div>` : ''}
          </div>
          ${order.channel ? `<div class="info-block"><div class="lbl">Channel</div><div class="val">${order.channel}</div></div>` : ''}
        </div>
        <div class="items-head"><span>Item</span><span>Amount</span></div>
        ${items.map(it => `
        <div class="item-row">
          <div>
            <div class="item-name">${it.product_name}</div>
            <div class="item-qty">${it.qty} unit${it.qty !== 1 ? 's' : ''} × MVR ${Number(it.unit_price || 0).toFixed(2)}</div>
          </div>
          <div class="item-total">MVR ${Number(it.total_price || 0).toFixed(2)}</div>
        </div>`).join('')}
        ${discountTotal > 0 ? `<div class="item-row" style="color:#1D9E75"><span style="font-size:12px">Discount</span><span style="font-weight:700">-MVR ${discountTotal.toFixed(2)}</span></div>` : ''}
        <div class="total-block">
          <div class="total-label">Total Amount</div>
          <div class="total-amount">MVR ${netTotal.toFixed(2)}</div>
        </div>
        <div class="pay-section">
          <span class="badge">${payStatus.toUpperCase()}</span>
          ${order.payment_method ? `<div class="pay-detail"><div class="lbl">Method</div><div class="val">${order.payment_method}</div></div>` : ''}
          ${order.paid_currency === 'USD' ? `<div class="pay-detail"><div class="lbl">Paid in dollars</div><div class="val">$${Number(order.paid_usd || 0).toFixed(2)} at ${order.usd_rate} per $1</div></div>` : ''}
          ${order.transfer_reference ? `<div class="pay-detail"><div class="lbl">Reference</div><div class="val" style="font-family:monospace">${order.transfer_reference}</div></div>` : ''}
        </div>
        ${order.notes ? `<div class="notes"><div class="lbl">Notes</div><div class="val">${order.notes}</div></div>` : ''}
        <div class="doc-footer">
          <div class="footer-msg">This is a computer generated receipt.</div>
          <div class="footer-brand">Brick's &amp; Joy</div>
        </div>
      </body></html>`, { features: 'width=480,height=640' })
  }

const f = k => e => setForm(p => ({ ...p, [k]: e.target.value }))
  const pf = k => e => setPayForm(p => ({ ...p, [k]: e.target.value }))

  const creatorName = email => {
    const c = contacts.find(x => (x.email || '').toLowerCase() === (email || '').toLowerCase())
    return c?.name || email
  }

  // Charge lines (delivery fee / gift) don't get their own card — they display
  // as a small line under their invoice's product order. Only orphaned charges
  // (no product sibling at all) fall back to their own card.
  const isChargeRow = isChargeLine
  const chargesFor = o => o.invoice_number
    ? orders.filter(c => isChargeRow(c) && invKey(c) === invKey(o))
    : []
  // First product row of each invoice carries the charges (avoid duplicating on multi-item invoices)
  const isFirstOfInvoice = o => {
    if (!o.invoice_number) return true
    const sibs = orders.filter(x => !isChargeRow(x) && invKey(x) === invKey(o))
    return sibs.length === 0 || sibs[0].id === o.id
  }
  const hasProductSibling = o => orders.some(x => !isChargeRow(x) && invKey(x) === invKey(o))
  // Every product row of one invoice — the products the customer bought together.
  const productSiblings = o => o.invoice_number
    ? orders.filter(x => !isChargeRow(x) && invKey(x) === invKey(o))
    : [o]
  // What the customer pays for the whole invoice: every product plus its
  // charges, each already less its share of the discount.
  const invoiceTotal = o => sumNet([...productSiblings(o), ...chargesFor(o)])
  // Until it is on its way: after that there is nothing left to check
  const isLarge = o => ['review', 'created', 'pending'].includes(o.status) && !isChargeLine(o) && invoiceTotal(o) >= LARGE_ORDER
  // Collapse raw rows into the orders actually shown: charge lines fold into their
  // invoice, and the products of one invoice count once. Used by both the list and
  // the tab counts, so the numbers always match what's on screen.
  const groupRows = rows => {
    const seen = new Set()
    return rows
      .filter(o => !(isChargeRow(o) && o.invoice_number && hasProductSibling(o)))
      .filter(o => {
        if (isChargeRow(o) || !o.invoice_number) return true
        const k = invKey(o)
        if (seen.has(k)) return false
        seen.add(k)
        return true
      })
  }
  // Orders saved as "pending", or with no status, belong under Created: they had
  // no tab of their own and only showed under All.
  const inTab = (o, status) => (!o.status || o.status === 'pending' ? 'created' : o.status) === status
  const countFor = status => groupRows(status === 'all' ? orders : orders.filter(o => inTab(o, status))).length
  // One card per invoice: the later products of a multi-item order are shown
  // inside the first card, not as separate orders.
  // Listed by delivery date, latest first.
  const displayOrders = groupRows(filter === 'all' ? orders : orders.filter(o => inTab(o, filter))).sort(byDelivery)
  const filteredOrders = displayOrders
  // Same rule as the Profit & Loss page and the Business Sheet — it was spelled
  // out here a third time, which is how three places come to disagree.
  const totalRevenue = sumRevenue(orders)
  const unpaidTotal = sumNet(orders.filter(o => (o.payment_status || 'unpaid') === 'unpaid' && o.status !== 'cancelled'))
  const lowStockCount = products.filter(p => p.stock_qty > 0 && p.stock_qty <= (p.low_stock_threshold ?? 10)).length
  const outOfStockCount = products.filter(p => p.stock_qty <= 0).length

  const AVATAR_COLORS = ['#7F77DD','#1D9E75','#FFA500','#378ADD','#E24B4A','#0F6E56']
  const statusColors = { review: '#E08A00', created: '#7F77DD', pending: '#FFA500', transit: '#378ADD', delivered: '#1D9E75', cancelled: '#E24B4A' }
  const payColors = { paid: '#1D9E75', partial: '#FFA500', unpaid: '#E24B4A' }

  const productPhoto = o => products.find(p => p.id === o.product_id)?.photo_url || ''
  // Who to call and where it is going, for every order in the list
  const contactOf = o => {
    const rows = [o, ...productSiblings(o)]
    const cust = customers.find(c => c.id === o.customer_id)
    const place = orderAddress(rows, cust)
    const pickup = o.fulfilment === 'pickup'
    return {
      phone: orderPhone(rows, cust),
      address: pickup ? 'Pickup from the shop' : [place.address, place.landmark].filter(Boolean).join(', '),
    }
  }
  const customerInsta = o => customers.find(c => c.id === o.customer_id)?.instagram || ''

  // Table columns (list view)
  const columns = [
    { key: 'invoice_number', label: 'Invoice', render: r => (
      <span style={{ fontSize: 11, color: '#999', fontFamily: 'monospace', background: '#f5f5f5', padding: '3px 7px', borderRadius: 6 }}>
        {r.invoice_number || '—'}
        <span style={{ display: 'block', fontFamily: 'inherit', color: '#aaa', marginTop: 2 }}>{listDay(r)}</span>
      </span>
    )},
    { key: 'customer_name', label: 'Customer', render: r => {
      const name = r.customer_name || 'Walk-in'
      const ci = name.charCodeAt(0) % AVATAR_COLORS.length
      const contact = contactOf(r)
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ width: 30, height: 30, borderRadius: 8, background: AVATAR_COLORS[ci] + '18', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 800, color: AVATAR_COLORS[ci], flexShrink: 0 }}>
            {name[0].toUpperCase()}
          </div>
          <div>
            <span style={{ fontWeight: 600, color: '#0d1b2a', fontSize: 13 }}>{name}</span>
            {contact.phone && <a href={`tel:${contact.phone}`} style={{ display: 'block', fontSize: 11.5, color: '#378ADD', textDecoration: 'none', marginTop: 1 }}>{contact.phone}</a>}
            {contact.address && <div style={{ fontSize: 11.5, color: '#888', marginTop: 1, maxWidth: 220 }}>{contact.address}</div>}
          </div>
        </div>
      )
    }},
    { key: 'product_name', label: 'Product', render: r => (
      <div>
        {(isChargeLine(r) ? [r] : productSiblings(r)).map(it => (
          <div key={it.id} style={{ fontWeight: 500, color: '#333', fontSize: 13 }}>
            {it.product_name} <span style={{ fontSize: 11, color: '#bbb' }}>× {it.qty}</span>
          </div>
        ))}
        {isFirstOfInvoice(r) && chargesFor(r).map(c => (
          <div key={c.id} style={{ fontSize: 11, color: '#8a6d1b', marginTop: 2 }}>
            {chargeLabel(c)} · MVR {Number(c.total_price || 0).toFixed(2)}
          </div>
        ))}
      </div>
    )},
    { key: 'total_price', label: 'Total', render: r => {
      const items = isChargeLine(r) ? [r] : productSiblings(r)
      const disc = items.reduce((s, x) => s + Number(x.discount || 0), 0)
      return (
        <div>
          <div style={{ fontWeight: 700, color: '#0d1b2a', fontSize: 13 }}>
            MVR {(isChargeLine(r) ? Number(r.total_price || 0) : invoiceTotal(r)).toFixed(2)}
          </div>
          {items.length > 1 && <div style={{ fontSize: 10, color: '#bbb' }}>{items.length} items together</div>}
          {isLarge(r) && <LargeTag style={{ fontSize: 10, padding: '2px 8px', marginTop: 3 }} />}
          {disc > 0 && <div style={{ fontSize: 10, color: '#1D9E75', fontWeight: 600 }}>-MVR {disc.toFixed(2)} off</div>}
        </div>
      )
    }},
    { key: 'payment', label: 'Payment', render: r => (
      <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
        <Badge color={(r.payment_status || 'unpaid') === 'paid' ? 'green' : (r.payment_status || 'unpaid') === 'partial' ? 'amber' : 'red'}>
          {r.payment_status || 'unpaid'}
        </Badge>
        {refundedOf(r) > 0 && <Badge color="gray">{`refunded ${money(refundedOf(r))}`}</Badge>}
      </div>
    )},
    { key: 'status', label: 'Status', render: r => (
      <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
        <select value={r.status} onChange={e => updateStatus(r.id, e.target.value)}
          style={{ appearance: 'none', WebkitAppearance: 'none', border: 'none', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 700, paddingRight: 16, paddingLeft: 8, paddingTop: 4, paddingBottom: 4, borderRadius: 99, background: (statusColors[r.status] || '#ccc') + '18', color: statusColors[r.status] || '#888', outline: 'none' }}>
          {!STATUSES.some(s => s.value === r.status) && r.status && <option value={r.status}>{r.status}</option>}
          {STATUSES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
        <span style={{ position: 'absolute', right: 4, pointerEvents: 'none', fontSize: 8, color: statusColors[r.status] || '#888' }}>▼</span>
      </div>
    )},
    { key: 'actions', label: '', render: r => (
      <div style={{ display: 'flex', gap: 3 }}>
        <button className="icon-btn primary" onClick={() => setViewModal(r)} title="View"><Eye size={13} /></button>
        <button className="icon-btn" onClick={() => openEdit(r)} title="Edit"><Edit2 size={13} /></button>
        <button className="icon-btn" onClick={() => openSms(r)} title="Send SMS" style={{ color: '#1D9E75' }}><MessageSquare size={13} /></button>
        <button className="icon-btn primary" onClick={() => openPayModal(r)} title="Record payment"><CreditCard size={13} /></button>
        {canReturn(r) && <button className="icon-btn warning" onClick={() => openReturn(r)} title="Refund or return"><RotateCcw size={13} /></button>}
        <button className="icon-btn danger" onClick={() => del(r.id)} title="Delete"><Trash2 size={13} /></button>
      </div>
    )},
  ]

  return (
    <div>
      <style>{`
        .ord-photo { width:220px; height:220px; flex-shrink:0; border-radius:12px; overflow:hidden; background:#fff; border:1px solid #f0eee8; display:flex; align-items:center; justify-content:center; padding:16px; box-sizing:border-box; cursor:pointer; transition: box-shadow 0.18s; }
        .ord-photo:hover { box-shadow: 0 4px 16px rgba(0,0,0,0.10); }
        .ord-photo img { width:100%; height:100%; object-fit:contain; border-radius:6px; }
        .ord-card { display:flex; gap:20px; border:1px solid #eee; border-radius:16px; padding:16px; background:#fff; transition: box-shadow 0.18s, transform 0.18s; animation: ordFade 0.3s ease both; }
        .ord-card:hover { box-shadow: 0 8px 24px rgba(0,0,0,0.06); transform: translateY(-1px); }
        .ord-card.menu-open { position:relative; z-index:20; }   /* its menu goes over the card below */
        .ord-cardbody { flex:1; min-width:0; display:flex; flex-direction:column; gap:10px; }
        .ord-cards { display:grid; grid-template-columns:1fr; gap:16px; }
        @keyframes ordFade { from { opacity:0; transform: translateY(6px) } to { opacity:1; transform:none } }
        .ord-status { appearance:none; -webkit-appearance:none; border:none; font-size:12px; cursor:pointer; font-family:inherit; font-weight:700; padding:5px 20px 5px 10px; border-radius:99px; outline:none; }
        .ord-kebab-wrap { position:relative; }
        .ord-kebab-menu { position:absolute; right:0; top:32px; background:#fff; border:1px solid #eee; border-radius:10px; box-shadow:0 8px 24px rgba(0,0,0,0.10); min-width:140px; z-index:99; overflow:hidden; animation: ordFade 0.15s ease both; }
        .ord-kebab-item { display:flex; align-items:center; gap:8px; width:100%; padding:10px 14px; border:none; background:none; cursor:pointer; font-size:13px; font-family:inherit; color:#333; transition:background 0.12s; text-align:left; }
        .ord-kebab-item:hover { background:#f5f5f5; }
        .ord-kebab-item.danger { color:#E24B4A; }
        .ord-pill-btn { padding:7px 14px; border-radius:99px; border:none; cursor:pointer; font-size:12.5px; font-weight:600; font-family:inherit; transition: all 0.15s; }
        .ord-paybtn { transition: all 0.15s; }
        .ord-paybtn:hover { background:#0d1b2a !important; color:#fff !important; border-color:#0d1b2a !important; }
        .ord-status { transition: background 0.2s, color 0.2s; }
        .stock-detail { overflow:hidden; transition: max-height 0.3s ease, opacity 0.3s ease; }
        @media (max-width: 860px) {
          .ord-card { flex-direction:column; gap:14px; }
          .ord-photo { width:100%; height:auto; aspect-ratio:1/1; max-width:340px; align-self:center; }
        }
        /* Phone-only: keep filter tabs reachable, smaller text, bigger photo */
        @media (max-width: 600px) {
          .ord-filters { flex-wrap:wrap !important; }
          .ord-photo { max-width:100% !important; padding:12px; }
          .ord-cust { font-size:17px !important; }
          .ord-prod { font-size:13px !important; }
          .ord-price { font-size:16px !important; }
          .ord-cardbody { gap:8px; }
          .ord-status { font-size:11px !important; padding:4px 17px 4px 8px !important; }
          .ord-paybtn { font-size:10.5px !important; padding:4px 9px !important; }
          .ord-paybadge { font-size:10.5px !important; padding:3px 9px !important; }
        }
      `}</style>

      <PageHeader title="Orders"
        subtitle={`MVR ${totalRevenue.toFixed(2)} delivered · MVR ${unpaidTotal.toFixed(2)} unpaid`}
        action={<Button onClick={openAdd}><Plus size={15} /> New order</Button>} />

      {(lowStockCount > 0 || outOfStockCount > 0) && (
        <div style={{ marginBottom: 16 }}>
          <button onClick={() => setStockOpen(v => !v)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 8, background: '#FFF8E1', border: '1px solid #FAEEDA', borderRadius: stockOpen ? '10px 10px 0 0' : 10, padding: '10px 16px', cursor: 'pointer', fontFamily: 'inherit', width: '100%', transition: 'border-radius 0.2s' }}>
            <AlertTriangle size={16} color="#f57f17" style={{ flexShrink: 0 }} />
            <span style={{ fontSize: 13, color: '#854F0B', fontWeight: 600, flex: 1, textAlign: 'left' }}>
              Stock alert: {outOfStockCount > 0 && `${outOfStockCount} out of stock`}{outOfStockCount > 0 && lowStockCount > 0 && ', '}{lowStockCount > 0 && `${lowStockCount} low stock`}
            </span>
            <span style={{ fontSize: 11, color: '#c8a85c', fontWeight: 600 }}>{stockOpen ? '▲ hide' : '▼ details'}</span>
          </button>
          <div className="stock-detail" style={{ maxHeight: stockOpen ? '400px' : '0', opacity: stockOpen ? 1 : 0, background: '#FFFBF0', border: stockOpen ? '1px solid #FAEEDA' : 'none', borderTop: 'none', borderRadius: '0 0 10px 10px', padding: stockOpen ? '10px 16px' : '0 16px' }}>
            {outOfStockCount > 0 && (
              <div style={{ marginBottom: 8 }}>
                <div style={{ fontSize: 11, color: '#E24B4A', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 5 }}>Out of stock</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {products.filter(p => p.stock_qty <= 0).map(p => (
                    <span key={p.id} style={{ fontSize: 12, background: '#FFE8E8', color: '#c62828', padding: '3px 10px', borderRadius: 99, fontWeight: 600 }}>{p.name}</span>
                  ))}
                </div>
              </div>
            )}
            {lowStockCount > 0 && (
              <div>
                <div style={{ fontSize: 11, color: '#f57f17', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 5 }}>Low stock</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {products.filter(p => p.stock_qty > 0 && p.stock_qty <= (p.low_stock_threshold ?? 10)).map(p => (
                    <span key={p.id} style={{ fontSize: 12, background: '#FFF3E0', color: '#e65100', padding: '3px 10px', borderRadius: 99, fontWeight: 600 }}>{p.name} <span style={{ opacity: 0.7 }}>({p.stock_qty} left)</span></span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <Card>
        <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            {/* Status filters */}
            <div className="ord-filters" style={{ display: 'flex', background: '#f5f5f5', borderRadius: 10, padding: 3, gap: 2 }}>
              {[
                { key: 'review', label: 'Under review', count: countFor('review') },
                { key: 'created', label: 'Created', count: countFor('created') },
                { key: 'transit', label: 'Dispatched', count: countFor('transit') },
                { key: 'delivered', label: 'Delivered', count: countFor('delivered') },
                { key: 'cancelled', label: 'Cancelled', count: countFor('cancelled') },
                { key: 'all', label: 'All', count: countFor('all') },
              ].map(s => (
                <button key={s.key} onClick={() => setFilter(s.key)} style={{
                  padding: '6px 13px', borderRadius: 8, border: 'none', cursor: 'pointer', fontFamily: 'inherit',
                  fontSize: 12, fontWeight: filter === s.key ? 700 : 500,
                  background: filter === s.key ? '#fff' : 'transparent',
                  color: filter === s.key ? '#0d1b2a' : '#999',
                  boxShadow: filter === s.key ? '0 1px 4px rgba(0,0,0,0.08)' : 'none',
                  transition: 'all 0.15s', display: 'flex', alignItems: 'center', gap: 5,
                }}>
                  {s.label}
                  <span style={{ fontSize: 10, fontWeight: 700, background: filter === s.key ? '#f0f0f0' : 'transparent', borderRadius: 99, padding: filter === s.key ? '1px 5px' : '0', color: filter === s.key ? '#555' : '#bbb' }}>{s.count}</span>
                </button>
              ))}
            </div>
          </div>
          {/* View toggle */}
          <div style={{ display: 'flex', background: '#f3f1ec', borderRadius: 99, padding: 3, gap: 1 }}>
            {[['cards', LayoutGrid], ['list', List]].map(([id, Icon]) => (
              <button key={id} onClick={() => setView(id)} style={{
                padding: '7px 12px', borderRadius: 99, border: 'none', cursor: 'pointer', fontFamily: 'inherit',
                background: view === id ? '#0d1b2a' : 'transparent', color: view === id ? '#fff' : '#888',
                display: 'flex', alignItems: 'center', transition: 'all 0.15s',
              }}><Icon size={14} /></button>
            ))}
          </div>
        </div>

        {loading ? <Spinner /> : view === 'list' ? (
          <Table columns={columns} data={filteredOrders} emptyMessage="No orders yet." />
        ) : filteredOrders.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '46px 0', color: '#c4c4c4' }}>
            <div style={{ width: 58, height: 58, borderRadius: 16, background: 'linear-gradient(135deg,#fff3df,#ffe9c7)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 14 }}>
              <Package size={26} color="#FFA500" />
            </div>
            <div style={{ fontWeight: 600, color: '#999' }}>No orders to show.</div>
          </div>
        ) : (
          <div className="ord-cards" ref={kebabRef}>
            {filteredOrders.map(o => {
              const photo = productPhoto(o)
              const insta = customerInsta(o)
              const contact = contactOf(o)
              const payStatus = o.payment_status || 'unpaid'
              return (
                <div key={o.id} className={`ord-card${kebabOpen === o.id ? ' menu-open' : ''}`}>
                  {/* Left: product photo — click to view details. Charge lines
                      (delivery fee / gift) have no product, so show their emoji big. */}
                  <div className="ord-photo" onClick={() => setViewModal(o)} title="Click to view order details"
                    style={isChargeLine(o) ? { background: 'linear-gradient(135deg,#fff3df,#ffe9c7)' } : undefined}>
                    {photo ? <img src={photo} alt={o.product_name} />
                      : isChargeLine(o) ? <span style={{ fontSize: 64, lineHeight: 1 }}>🧾</span>
                      : <Package size={56} color="#d8d4c8" />}
                  </div>

                  {/* Right: details */}
                  <div className="ord-cardbody">
                    {/* Top row: customer name + kebab */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div>
                        <div className="ord-cust" style={{ fontSize: 22, fontWeight: 800, color: '#0d1b2a', letterSpacing: '-0.3px' }}>{o.customer_name || 'Walk-in'}</div>
                        {contact.phone ? (
                          <a href={`tel:${contact.phone}`} title="Call the customer"
                            style={{ display: 'flex', width: 'fit-content', alignItems: 'center', gap: 5, color: '#378ADD', fontSize: 14, fontWeight: 600, textDecoration: 'none', padding: '4px 0' }}>
                            <Phone size={13} /> {contact.phone}
                          </a>
                        ) : (
                          <div style={{ fontSize: 12.5, color: '#c62828', padding: '3px 0' }}>No contact number saved</div>
                        )}
                        {contact.address && (
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 5, color: '#555', fontSize: 13, lineHeight: 1.4 }}>
                            <MapPin size={13} style={{ flexShrink: 0, marginTop: 2 }} /> {contact.address}
                          </div>
                        )}
                        {isLarge(o) && <div style={{ marginTop: 4 }}><LargeTag /></div>}
                        {o.slip_status && SLIP_LABEL[o.slip_status] && (
                          <button onClick={() => setViewModal(o)} title="Open the payment review"
                            style={{ marginTop: 4, border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: 11.5, fontWeight: 700, borderRadius: 99, padding: '3px 10px', color: SLIP_LABEL[o.slip_status].color, background: SLIP_LABEL[o.slip_status].bg }}>
                            {SLIP_LABEL[o.slip_status].text}
                          </button>
                        )}
                        {insta && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4, color: '#C13584', fontSize: 11.5, marginTop: 1 }}>
                            <Instagram size={11} /> @{insta.replace(/^@/, '')}
                          </div>
                        )}
                      </div>
                      {/* Kebab menu */}
                      <div className="ord-kebab-wrap">
                        <button onClick={() => setKebabOpen(kebabOpen === o.id ? null : o.id)}
                          style={{ padding: 6, border: '1px solid #eee', borderRadius: 8, background: '#fafafa', cursor: 'pointer', display: 'flex', alignItems: 'center', color: '#888' }}>
                          <MoreVertical size={15} />
                        </button>
                        {kebabOpen === o.id && (
                          <div className="ord-kebab-menu">
                            <button className="ord-kebab-item" onClick={() => { openEdit(o); setKebabOpen(null) }}><Edit2 size={13} /> Edit</button>
                            <button className="ord-kebab-item" onClick={() => { printReceipt(o); setKebabOpen(null) }}><Printer size={13} /> Print receipt</button>
                            <button className="ord-kebab-item" onClick={() => { openSms(o); setKebabOpen(null) }}><MessageSquare size={13} /> SMS</button>
                            {canReturn(o) && (
                              <button className="ord-kebab-item" onClick={() => { openReturn(o); setKebabOpen(null) }}><RotateCcw size={13} /> Refund or return</button>
                            )}
                            {o.status !== 'cancelled' && (
                              <button className="ord-kebab-item danger" onClick={() => { if (window.confirm('Cancel this order? The customer will see it as cancelled in their order history.')) updateStatus(o.id, 'cancelled'); setKebabOpen(null) }}><X size={13} /> Cancel order</button>
                            )}
                            <button className="ord-kebab-item danger" onClick={() => { del(o.id); setKebabOpen(null) }}><Trash2 size={13} /> Delete</button>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Products — every item bought on this invoice, in one order */}
                    {(() => {
                      const items = isChargeLine(o) ? [o] : productSiblings(o)
                      return (
                        <div className="ord-prod" style={{ fontSize: 16, color: '#333', fontWeight: 600 }}>
                          {items.map((it, i) => (
                            <div key={it.id} style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginTop: i ? 2 : 0 }}>
                              {items.length > 1 && <span style={{ color: '#ccc', fontSize: 12, fontWeight: 700, flexShrink: 0 }}>{i + 1}.</span>}
                              <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.product_name}</span>
                              <span style={{ color: '#aaa', fontWeight: 500, flexShrink: 0 }}>× {it.qty}</span>
                            </div>
                          ))}
                        </div>
                      )
                    })()}

                    {/* Price — one total for everything on the invoice */}
                    {(() => {
                      const items = isChargeLine(o) ? [o] : productSiblings(o)
                      const rows = isChargeLine(o) ? [o] : [...productSiblings(o), ...chargesFor(o)]
                      const total = isChargeLine(o) ? netOf(o) : invoiceTotal(o)
                      const disc = sumDiscount(rows)
                      const gross = sumGross(rows)
                      return (
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                          <span className="ord-price" style={{ fontWeight: 800, fontSize: 19, color: '#0d1b2a' }}>MVR {total.toFixed(2)}</span>
                          {items.length > 1 && <span style={{ fontSize: 11.5, color: '#aaa', fontWeight: 600 }}>{items.length} items · paid together</span>}
                          {disc > 0 && (
                            <>
                              <span style={{ fontSize: 12.5, color: '#aaa', fontWeight: 600, textDecoration: 'line-through' }}>MVR {gross.toFixed(2)}</span>
                              <span style={{ fontSize: 11, color: '#1D9E75', fontWeight: 600 }}>-MVR {disc.toFixed(2)}</span>
                            </>
                          )}
                        </div>
                      )
                    })()}

                    {/* Charge lines of the same invoice — small, grouped under the order */}
                    {isFirstOfInvoice(o) && chargesFor(o).map(c => (
                      <div key={c.id} onClick={() => setViewModal(c)} title="View charge"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, alignSelf: 'flex-start', cursor: 'pointer',
                          fontSize: 12, fontWeight: 600, color: '#8a6d1b', background: '#FFF8E1', border: '1px solid #FAEEDA',
                          borderRadius: 99, padding: '4px 11px' }}>
                        <span style={{ fontSize: 13 }}>🧾</span>
                        {chargeLabel(c)} · MVR {Number(c.total_price || 0).toFixed(2)}
                        <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'capitalize', color: payColors[c.payment_status || 'unpaid'] || '#888' }}>
                          {c.payment_status || 'unpaid'}
                        </span>
                      </div>
                    ))}

                    {/* Status + Payment row */}
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                      {/* Status inline dropdown */}
                      <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
                        <select
                          value={o.status}
                          onChange={e => updateStatus(o.id, e.target.value)}
                          className="ord-status"
                          style={{ background: (statusColors[o.status] || '#ccc') + '18', color: statusColors[o.status] || '#888', paddingRight: 22 }}>
                          {!STATUSES.some(s => s.value === o.status) && o.status && <option value={o.status}>{o.status}</option>}
                          {STATUSES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                        </select>
                        <span style={{ position: 'absolute', right: 7, pointerEvents: 'none', fontSize: 8, color: statusColors[o.status] || '#888' }}>▼</span>
                      </div>

                      {/* Payment status — display only (change it via the Payment button) */}
                      <span className="ord-paybadge" style={{
                        padding: '5px 12px', borderRadius: 99, fontSize: 11.5, fontWeight: 700, textTransform: 'capitalize',
                        background: (payColors[payStatus] || '#ccc') + '18',
                        color: payColors[payStatus] || '#888',
                      }}>{payStatus}</span>

                      {/* Payment modal button — the only way to change payment */}
                      <button
                        onClick={() => openPayModal(o)}
                        title="Record / change payment"
                        className="ord-paybtn"
                        style={{ padding: '5px 12px', borderRadius: 99, border: '1px solid #ddd', background: '#fafafa', color: '#777', fontSize: 11.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 5 }}>
                        <CreditCard size={12} /> Payment
                      </button>
                      {canRefund(o) && (
                        <button onClick={() => openReturn(o)} title="Give the money back" className="ord-paybtn"
                          style={{ padding: '5px 12px', borderRadius: 99, border: '1px solid #ddd', background: '#fafafa', color: '#777', fontSize: 11.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 5 }}>
                          <RotateCcw size={12} /> Refund
                        </button>
                      )}
                      {refundedOf(o) > 0 && (
                        <span className="ord-paybadge" style={{ padding: '5px 12px', borderRadius: 99, fontSize: 11.5, fontWeight: 700, background: '#f1efe9', color: '#5f584d' }}>
                          Refunded MVR {money(refundedOf(o))}
                        </span>
                      )}
                    </div>

                    {/* Delivered by */}
                    {o.delivery_person && (
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: '#378ADD', background: '#EEF4FF', padding: '4px 10px', borderRadius: 99, alignSelf: 'flex-start', fontWeight: 600 }}>
                        <Package size={11} /> Delivered by {o.delivery_person}
                      </div>
                    )}

                    {/* Date · created by · invoice */}
                    <div style={{ fontSize: 11, color: '#bbb' }}>
                      {listDay(o)}
                      {o.created_by_email && <span style={{ color: '#cfcfc9' }}> · by {creatorName(o.created_by_email)}</span>}
                      {o.invoice_number && <span style={{ fontFamily: 'monospace', color: '#d4d4d4' }}> · {o.invoice_number}</span>}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Card>

      {/* ── VIEW ORDER MODAL ── */}
      {viewModal && (
        <Modal title={`Order ${viewModal.invoice_number || ''}`} onClose={() => setViewModal(null)} width={520}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 16 }}>
            {[
              { label: 'Customer', value: viewModal.customer_name || 'Walk-in' },
              { label: 'Contact number', value: contactOf(viewModal).phone ? <a href={`tel:${contactOf(viewModal).phone}`} style={{ color: '#378ADD', textDecoration: 'none' }}>{contactOf(viewModal).phone}</a> : '—' },
              { label: 'Address', value: contactOf(viewModal).address || '—' },
              { label: 'Product', value: viewModal.product_name },
              { label: 'Quantity', value: viewModal.qty },
              ...(viewModal.stock_place ? [{ label: 'Taken from', value: viewModal.stock_place }] : []),
              { label: 'Unit price', value: `MVR ${Number(viewModal.unit_price || 0).toFixed(2)}` },
              { label: 'Discount', value: viewModal.discount > 0 ? `MVR ${Number(viewModal.discount).toFixed(2)}` : '—' },
              { label: 'Total', value: `MVR ${Number(viewModal.total_price || 0).toFixed(2)}` },
              { label: 'Channel', value: viewModal.channel },
              ...(viewModal.came_from ? [{ label: 'Came from', value: cameFromLabel(viewModal.came_from) }] : []),
              { label: 'Order date', value: viewModal.order_date },
              ...(viewModal.delivery_date ? [{ label: 'Delivery date', value: viewModal.delivery_date }] : []),
              ...(viewModal.paid_at ? [{ label: 'Payment date', value: paidDay(viewModal) }] : []),
              { label: 'Status', value: viewModal.status },
              { label: 'Payment', value: viewModal.payment_status || 'unpaid' },
              { label: 'Pay method', value: viewModal.payment_method || '—' },
              ...(refundedOf(viewModal) > 0 ? [{ label: 'Refunded', value: [`MVR ${refundedOf(viewModal).toFixed(2)}`, viewModal.refunded_on, viewModal.refund_method].filter(Boolean).join(' · ') }] : []),
              ...(viewModal.paid_currency === 'USD' ? [{ label: 'Paid in dollars', value: `$${Number(viewModal.paid_usd || 0).toFixed(2)} at ${viewModal.usd_rate} (MVR ${(Number(viewModal.paid_usd || 0) * Number(viewModal.usd_rate || 0)).toFixed(2)})` }] : []),
              { label: 'Delivery', value: viewModal.delivery_person || '—' },
              ...(() => {
                const b = viewModal.fulfilment !== 'pickup' && boatOf([viewModal, ...invoiceRows(viewModal)])
                return b ? [
                  { label: 'Boat', value: b.name || '—' },
                  { label: 'Boat phone', value: b.phone ? <a href={`tel:${b.phone}`} style={{ color: '#378ADD', textDecoration: 'none' }}>{b.phone}</a> : '—' },
                  { label: 'Boat leaves', value: boatWhen(b) || '—' },
                  { label: 'Boat location', value: b.spot || '—' },
                ] : []
              })(),
            ].map((item, i) => (
              <div key={i} style={{ background: '#f8f7f4', borderRadius: 8, padding: '10px 12px' }}>
                <div style={{ fontSize: 11, color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 2 }}>{item.label}</div>
                <div style={{ fontSize: 13, fontWeight: 600, color: '#0d1b2a' }}>{item.value}</div>
              </div>
            ))}
          </div>
          {viewModal.transfer_reference && <div style={{ fontSize: 13, color: '#555', marginBottom: 8 }}>Reference: <strong>{viewModal.transfer_reference}</strong></div>}
          {viewModal.special_request && (
            <div style={{ background: '#FFF3F7', border: '1px solid #f7d6e3', borderRadius: 8, padding: '10px 14px', marginBottom: 12, fontSize: 13, color: '#8a2b52' }}>
              <div style={{ fontSize: 11, color: '#c77b9c', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 4 }}>🎁 Special request</div>
              {viewModal.special_request}
            </div>
          )}
          {/* Everything this order cost on top of the products, together */}
          {(() => {
            const rows = chargesFor(viewModal)
            const legacy = []
            if (Number(viewModal.delivery_fee) > 0) legacy.push({ id: 'l-fee', product_name: 'Island delivery fee', total_price: Number(viewModal.delivery_fee), covered: viewModal.delivery_fee_covered })
            if (Number(viewModal.special_request_cost) > 0) legacy.push({ id: 'l-gift', product_name: 'Gift / special request', total_price: Number(viewModal.special_request_cost), covered: viewModal.special_request_covered })
            const covered = viewCovered.filter(e => !legacy.some(l => l.product_name === e.label)).map(e => ({ id: e.id, product_name: e.label, total_price: Number(e.amount), covered: true }))
            const all = [...rows, ...legacy, ...covered]
            if (!all.length) return null
            const sum = all.reduce((t, c) => t + (c.covered ? 0 : Number(c.total_price) || 0), 0)
            return (
              <div style={{ background: '#FFFDF6', border: '1px solid #FAEEDA', borderRadius: 8, padding: '10px 14px', marginBottom: 12 }}>
                <div style={{ fontSize: 11, color: '#b8740a', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 6, fontWeight: 700 }}>Extra costs on this invoice</div>
                {all.map(c => (
                  <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13, color: '#555', padding: '3px 0' }}>
                    <span>{chargeLabel(c)}{c.covered ? <span style={{ color: '#c62828', fontSize: 11.5 }}> · shop covers it</span> : null}</span>
                    <strong style={{ color: c.covered ? '#c62828' : '#0d1b2a', whiteSpace: 'nowrap' }}>MVR {(Number(c.total_price) || 0).toFixed(2)}</strong>
                  </div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13, borderTop: '1px dashed #f0e2c8', marginTop: 6, paddingTop: 6, fontWeight: 800, color: '#0d1b2a' }}>
                  <span>Charged to the customer</span><span>MVR {sum.toFixed(2)}</span>
                </div>
                <div style={{ fontSize: 11, color: '#bbb', marginTop: 5 }}>Each of these is also recorded in Cost Management under {viewModal.invoice_number || 'this invoice'}.</div>
              </div>
            )
          })()}
          {isLarge(viewModal) && (
            <div style={{ background: '#fdecea', borderRadius: 8, padding: '10px 14px', marginBottom: 12, fontSize: 13, fontWeight: 600, color: '#c62828' }}>
              Large order: MVR {invoiceTotal(viewModal).toLocaleString('en-US')}. Call the customer before confirming it.
            </div>
          )}
          {viewModal.notes && (
            <div style={{ background: '#FFF8E1', border: '1px solid #FAEEDA', borderRadius: 8, padding: '10px 14px', marginBottom: 12, fontSize: 13, color: '#555' }}>
              <div style={{ fontSize: 11, color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 4 }}>Notes</div>
              {viewModal.notes}
            </div>
          )}
          {viewModal.transfer_slip_url && (
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 11, color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 6 }}>Transfer slip</div>
              {viewModal.transfer_slip_url.match(/\.pdf$/i)
                ? <a href={viewModal.transfer_slip_url} target="_blank" rel="noreferrer" style={{ color: '#378ADD', fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600 }}><Upload size={13} /> Open PDF slip</a>
                : <img src={viewModal.transfer_slip_url} alt="slip" style={{ maxWidth: '100%', maxHeight: 320, borderRadius: 10, border: '1px solid #eee', display: 'block', objectFit: 'contain' }} />
              }
            </div>
          )}
          {viewModal.invoice_number && (viewModal.slip_status || /bank/i.test(viewModal.payment_method || '')) && (() => {
            const group = orders.filter(x => x.invoice_number === viewModal.invoice_number)
            const st = group.find(x => x.slip_status)?.slip_status || viewModal.slip_status
            const slipUrl = group.map(x => x.transfer_slip_url).find(Boolean)
            const owed = sumNet(group.filter(x => x.status !== 'cancelled'))
            const lab = SLIP_LABEL[st]
            return (
              <div style={{ border: '1px solid #eee', borderRadius: 12, padding: '12px 14px', marginBottom: 12, background: '#fcfbf9' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                  <div style={{ fontSize: 11, color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.4px', fontWeight: 700 }}>Payment review · MVR {owed.toFixed(2)}</div>
                  {lab && <span style={{ fontSize: 11.5, fontWeight: 700, borderRadius: 99, padding: '3px 10px', color: lab.color, background: lab.bg }}>{lab.text}</span>}
                </div>
                {slipUrl && viewModal.transfer_slip_url !== slipUrl && (
                  /\.pdf(\?|$)/i.test(slipUrl)
                    ? <a href={slipUrl} target="_blank" rel="noreferrer" style={{ color: '#378ADD', fontSize: 13, fontWeight: 600 }}>Open PDF slip</a>
                    : <img src={slipUrl} alt="slip" style={{ maxWidth: '100%', maxHeight: 320, borderRadius: 10, border: '1px solid #eee', display: 'block', objectFit: 'contain', marginBottom: 8 }} />
                )}
                {extraSlips.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                    {extraSlips.map((sl, i) => (
                      <a key={sl.id} href={sl.url} target="_blank" rel="noreferrer" title={sl.state === 'rejected' ? 'Sent back' : 'Open slip'} style={{ textDecoration: 'none', width: 92, fontSize: 11, color: sl.state === 'rejected' ? '#c62828' : '#555', textAlign: 'center' }}>
                        {/\.pdf(\?|$)/i.test(sl.url)
                          ? <div style={{ height: 70, display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #eee', borderRadius: 8, background: '#fff', fontSize: 22 }}>📄</div>
                          : <img src={sl.url} alt="" style={{ width: 92, height: 70, objectFit: 'cover', borderRadius: 8, border: '1px solid #eee', opacity: sl.state === 'rejected' ? 0.5 : 1 }} />}
                        <div>{sl.state === 'rejected' ? 'Sent back' : `Slip ${i + 2}`}</div>
                      </a>
                    ))}
                  </div>
                )}
                {!slipUrl && <div style={{ fontSize: 12.5, color: '#999', marginBottom: 8 }}>No slip attached yet.</div>}
                {(() => {
                  const until = group.find(x => x.status === 'review' && x.review_until)?.review_until
                  if (!until) return null
                  const ms = new Date(until).getTime() - Date.now()
                  const hrs = Math.floor(Math.abs(ms) / 3600000), mins = Math.floor((Math.abs(ms) % 3600000) / 60000)
                  return <div style={{ fontSize: 12, fontWeight: 700, color: ms < 4 * 3600000 ? '#c62828' : '#b8740a', marginBottom: 8 }}>
                    {ms > 0 ? `⏱ Check within ${hrs}h ${mins}m — then it is cancelled automatically` : '⏱ Time is up — this order is about to be cancelled automatically'}
                  </div>
                })()}
                {slipAsk === viewModal.invoice_number ? (
                  <div>
                    <div style={{ fontSize: 12.5, color: '#555', marginBottom: 6 }}>{slipMode === 'add' ? 'What is still missing? The customer sees this and is asked for one more slip — the slips already sent are kept.' : "Why can't it be accepted? The customer sees this."}</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                      {SLIP_REASONS.map(r => (
                        <button key={r} onClick={() => setSlipReason(r)} style={{ fontSize: 11.5, padding: '5px 9px', borderRadius: 99, cursor: 'pointer', fontFamily: 'inherit', border: '1px solid ' + (slipReason === r ? '#c62828' : '#ddd'), background: slipReason === r ? '#FDECEC' : '#fff', color: slipReason === r ? '#c62828' : '#555' }}>{r}</button>
                      ))}
                    </div>
                    <textarea value={slipReason} onChange={e => setSlipReason(e.target.value)} rows={2} maxLength={300} placeholder="Or write your own reason"
                      style={{ width: '100%', boxSizing: 'border-box', border: '1px solid #ddd', borderRadius: 8, padding: '8px 10px', fontFamily: 'inherit', fontSize: 13, resize: 'vertical' }} />
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 8 }}>
                      <Button variant="ghost" onClick={() => { setSlipAsk(null); setSlipReason('') }}>Back</Button>
                      <Button variant="danger" disabled={slipBusy || !slipReason.trim()} onClick={() => reviewSlip(viewModal.invoice_number, 'resend', slipReason, slipMode)}>{slipBusy ? 'Sending…' : 'Send request to customer'}</Button>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {st !== 'ok' && <Button disabled={slipBusy} onClick={() => { if (window.confirm(`Confirm MVR ${owed.toFixed(2)} received for ${viewModal.invoice_number}? The customer is told their payment is confirmed.`)) reviewSlip(viewModal.invoice_number, 'ok') }}>✓ Payment OK</Button>}
                    <Button variant="ghost" disabled={slipBusy} onClick={() => { setSlipMode('replace'); setSlipAsk(viewModal.invoice_number); setSlipReason('') }}>✗ Slip not valid — ask for a new one</Button>
                    <Button variant="ghost" disabled={slipBusy} onClick={() => { setSlipMode('add'); setSlipAsk(viewModal.invoice_number); setSlipReason('Paid too little — please send another slip for the rest') }}>➕ Paid too little — ask for another slip</Button>
                  </div>
                )}
              </div>
            )
          })()}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 10, color: '#cfcfcf', flexShrink: 1, minWidth: 0 }}>
              {viewModal.created_by_email ? `Created by ${creatorName(viewModal.created_by_email)}` : ''}
            </span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginLeft: 'auto' }}>
              {canReturn(viewModal) && (
                <Button variant="ghost" onClick={() => { openReturn(viewModal); setViewModal(null) }}><RotateCcw size={13} /> Refund or return</Button>
              )}
              {viewModal.status !== 'cancelled' && (
                <Button variant="ghost" onClick={async () => {
                  if (!window.confirm(`Cancel ${viewModal.invoice_number || 'this order'}? Its stock is released and the order stays on file as cancelled.`)) return
                  await updateStatus(viewModal.id, 'cancelled'); setViewModal(null)
                }}><X size={13} /> Cancel order</Button>
              )}
              <Button variant="danger" onClick={async () => { await del(viewModal.id); setViewModal(null) }}><Trash2 size={13} /> Delete</Button>
              <Button variant="ghost" onClick={() => printReceipt(viewModal)}><Printer size={13} /> Print</Button>
              <Button variant="ghost" onClick={() => { openEdit(viewModal); setViewModal(null) }}><Edit2 size={13} /> Edit</Button>
              <Button variant="ghost" onClick={() => setViewModal(null)}>Close</Button>
            </div>
          </div>
        </Modal>
      )}

      {/* ── PAYMENT MODAL ── */}
      {payModal && (
        <Modal title="Record payment" subtitle={[payModal.invoice_number, payModal.customer_name || 'Walk-in'].filter(Boolean).join(' · ')} onClose={() => setPayModal(null)} width={860} noBackdropClose stickyHead tint
          footer={
            <div className="fk-foot">
              <span className="info">Order total <b>MVR {invoiceTotal(payModal).toFixed(2)}</b></span>
              <button type="button" className="ghost" onClick={() => setPayModal(null)}>Cancel</button>
              <button type="button" onClick={savePayment} disabled={saving || uploadingSlip}>{saving ? 'Saving…' : 'Save payment'}</button>
            </div>
          }>
          <div className="fk">
          <FormStyles />
          <SlipNote ocr={slip.ocr} onDismiss={slip.clear}
            onUndo={() => slip.undo(before => setPayForm(p => ({ ...p, ...before })))} />
          <div className="fk-cols side-left">
          {/* The slip comes first: reading it fills in most of the rest */}
          <div className="fk-col">
            <Section title="Transfer slip">
              {payForm.transfer_slip_url ? (
                <>
                  <div className="fk-photo" style={{ aspectRatio: 'auto', minHeight: 110, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <a href={payForm.transfer_slip_url} target="_blank" rel="noreferrer" title="Open the slip" style={{ color: 'inherit', textDecoration: 'none', display: 'block' }}>
                      {payForm.transfer_slip_url.match(/\.pdf$/i)
                        ? <span className="fk-note" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}><FileText size={26} />PDF slip attached</span>
                        : <img src={payForm.transfer_slip_url} alt="Transfer slip" style={{ maxHeight: 260 }} />}
                    </a>
                    <button type="button" className="x" aria-label="Remove slip" title="Remove slip" onClick={() => setPayForm(p => ({ ...p, transfer_slip_url: '' }))}><X size={14} /></button>
                  </div>
                  {!payForm.transfer_slip_url.match(/\.pdf$/i) && (
                    <div style={{ marginTop: 10 }}><RescanButton busy={slip.ocr?.busy} onClick={() => scanCustomerSlip(payForm.transfer_slip_url)} /></div>
                  )}
                </>
              ) : (
                <label className={`fk-drop${slipOver ? ' over' : ''}`} style={{ minHeight: 170 }}
                  onDragOver={e => { e.preventDefault(); setSlipOver(true) }} onDragLeave={() => setSlipOver(false)}
                  onDrop={e => { e.preventDefault(); setSlipOver(false); if (!uploadingSlip) uploadSlip(Array.from(e.dataTransfer.files).find(x => /^image\/|\/pdf$/.test(x.type))) }}>
                  <Upload size={26} color="#8a5600" aria-hidden="true" />
                  <span style={{ fontWeight: 600, color: '#0d1b2a' }}>{uploadingSlip ? 'Uploading…' : 'Attach the slip'}</span>
                  <span className="fk-note">Drop it here or click to choose. Photo or PDF.</span>
                  <input type="file" accept="image/*,.pdf" onChange={e => { uploadSlip(e.target.files[0]); e.target.value = '' }} disabled={uploadingSlip} />
                </label>
              )}
              <div className="fk-note" style={{ marginTop: 10 }}>A photo of the slip fills in the status, date and reference for you.</div>
            </Section>
          </div>

          <div className="fk-col">
            <Section title="Payment">
              <div className="fk-stats" style={{ margin: '0 0 16px' }}>
                {/* The whole invoice — every product and charge is paid together */}
                <div>Order total<b>MVR {invoiceTotal(payModal).toFixed(2)}</b>
                  {invoiceRows(payModal).filter(r => !isChargeLine(r)).length > 1 && <span className="fk-note">{invoiceRows(payModal).filter(r => !isChargeLine(r)).length} products, paid together</span>}
                </div>
              </div>
              <div style={{ fontSize: 13, fontWeight: 500, color: '#4a443b', marginBottom: 5 }}>Payment status</div>
              <Segmented fill label="Payment status" value={payForm.payment_status} onChange={k => setPayForm(p => ({ ...p, payment_status: k }))} options={[['paid', 'Paid'], ['partial', 'Partial'], ['unpaid', 'Unpaid']]} />
              <div className="fk-grid" style={{ marginTop: 16 }}>
                <Select label="Payment method" value={payForm.payment_method} onChange={pf('payment_method')} options={PAY_METHODS.map(m => ({ value: m, label: m }))} />
                {payForm.payment_status === 'paid' && (
                  <Input label="Payment date" type="date" max={today()} value={payForm.paid_on || ''}
                    onChange={e => { const v = e.target.value; setPayForm(p => ({ ...p, paid_on: v, move_sale: !!v && v !== payModal.order_date })) }} />
                )}
              </div>
              {/* Always the same height, so Save stays put when the date changes */}
              {payForm.payment_status === 'paid' && (
                <div style={{ marginTop: 14, minHeight: 64, display: 'flex', alignItems: 'center' }}>
                  {payForm.paid_on && payForm.paid_on !== payModal.order_date ? (
                    <label className="fk-switch">
                      <input type="checkbox" checked={!!payForm.move_sale} onChange={e => { const on = e.target.checked; setPayForm(p => ({ ...p, move_sale: on })) }} />
                      <span>Count the sale on this day too, on the Dashboard and in every report. It counts on {payModal.order_date} now.</span>
                    </label>
                  ) : <div className="fk-note">The sale counts on {payModal.order_date}, on the Dashboard and in every report.</div>}
                </div>
              )}
              <Input label="Transfer reference / note" value={payForm.transfer_reference} onChange={pf('transfer_reference')} placeholder="e.g. TXN123456" style={{ marginTop: 16 }} />
            </Section>
          </div>
          </div>
          </div>
        </Modal>
      )}

      {/* ── REFUND / RETURN MODAL ── */}
      {returnModal && (() => {
        const rows = returnRows(returnModal)
        const ticked = rows.filter(r => returnForm.ids.includes(r.id))
        const amount = parseFloat(returnForm.refund_amount) || 0
        const left = leftOf(ticked)
        const live = rows.some(r => r.status !== 'cancelled')
        const back = returnForm.mode === 'back'
        const out = ticked.filter(r => r.status !== 'cancelled' && r.product_id && holdsStock(r)).reduce((t, r) => t + (Number(r.qty) || 0), 0)
        const set = patch => setReturnForm(p => ({ ...p, ...patch }))
        return (
          <Modal title="Refund or return" subtitle={[returnModal.invoice_number, returnModal.customer_name || 'Walk-in'].filter(Boolean).join(' · ')} onClose={() => setReturnModal(null)} width={600} noBackdropClose stickyHead tint
            footer={
              <div className="fk-foot">
                <span className="info">Giving back <b>MVR {amount.toFixed(2)}</b></span>
                <button type="button" className="ghost" onClick={() => setReturnModal(null)}>Close</button>
                <button type="button" onClick={saveReturn} disabled={saving || !ticked.length}>{saving ? 'Saving…' : amount > 0 ? 'Save refund' : 'Save return'}</button>
              </div>
            }>
            <div className="fk">
              <FormStyles />
              <div className="fk-col">
              <Section title="What are you refunding?">
                {rows.map(r => (
                  <label key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 44, cursor: 'pointer', fontSize: 14, color: '#0d1b2a' }}>
                    <input type="checkbox" checked={returnForm.ids.includes(r.id)} onChange={() => tickReturn(r.id)} style={{ width: 20, height: 20, flexShrink: 0, accentColor: '#FFA500' }} />
                    <span style={{ flex: 1, minWidth: 0 }}>{isChargeLine(r) ? chargeLabel(r) : `${r.product_name} × ${r.qty}`}
                      {Number(r.refund_amount) > 0 && <span className="fk-note" style={{ display: 'block' }}>MVR {Number(r.refund_amount).toFixed(2)} already refunded</span>}
                    </span>
                    <b style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>MVR {(wasPaid(r) ? refundLeft(r) : netOf(r)).toFixed(2)}</b>
                  </label>
                ))}
              </Section>
              <Section title="What happens to the order?">
                {live ? (
                  <>
                    <Segmented fill label="What happens to the order" value={returnForm.mode} onChange={k => set({ mode: k })} options={[['back', 'Cancel it'], ['money', 'Money back only']]} />
                    <div className="fk-note" style={{ marginTop: 10 }}>
                      {!back ? 'The order stays as it is and stock does not change. Use this when the customer keeps the toy, or it came back damaged.'
                        : `What you ticked is cancelled. ${out > 0 ? `${out} ${out === 1 ? 'toy goes' : 'toys go'} back in stock.` : 'Nothing was taken from stock yet, so stock stays the same.'}`}
                    </div>
                  </>
                ) : <div className="fk-note">This order is already cancelled. Only the money you give back is saved.</div>}
              </Section>
              <Section title="Money back">
                <Input label="Refund amount (MVR)" type="number" step="0.01" min="0" value={returnForm.refund_amount} disabled={!left} onChange={e => set({ refund_amount: e.target.value })} />
                <div className="fk-note" style={{ margin: '6px 0 12px' }}>
                  {!ticked.length ? 'Tick something above first.'
                    : !left ? 'No payment is recorded for this, so there is nothing to give back. If they did pay, record the payment first.'
                    : ticked.some(r => r.payment_status === 'partial') ? 'This order was only partly paid. Type what the customer really paid.'
                    : `Up to MVR ${left.toFixed(2)}. Type less for a part refund.`}
                </div>
                {amount > 0 && (
                  <>
                    <FormRow>
                      <Select label="Refunded by" value={returnForm.refund_method} onChange={e => set({ refund_method: e.target.value })}
                        options={['BML Transfer', 'Cash', 'Card reversal', 'Other']} />
                      <Input label="Refunded on" type="date" value={returnForm.refunded_on} onChange={e => set({ refunded_on: e.target.value })} />
                    </FormRow>
                    <Input label="Transfer reference" value={returnForm.refund_reference} placeholder="From the transfer receipt" onChange={e => set({ refund_reference: e.target.value })} />
                    <div className="fk-note" style={{ margin: '6px 0 12px' }}>
                      Saved in Cost Management under Returns / Refunds, {/cash/i.test(returnForm.refund_method) ? 'paid from the cash drawer.' : 'so it matches the money leaving your bank.'} This does not send the money: make the transfer yourself.
                    </div>
                  </>
                )}
                <Input label="Reason" value={returnForm.reason} placeholder="e.g. Damaged, wrong toy, changed their mind" onChange={e => set({ reason: e.target.value })} />
              </Section>
              </div>
            </div>
          </Modal>
        )
      })()}

      {/* ── NEW / EDIT ORDER MODAL ── */}
      {modal && (
        <Modal title={editOrder ? `Edit order — ${editOrder.invoice_number || ''}` : 'New order'} subtitle={editOrder ? '' : `Invoice ${form.invoice_number}`}
          onClose={() => { setModal(false); setScanning(null) }} width={1120} noBackdropClose stickyHead tint
          footer={
            <div className="fk-foot">
              <span className="info">Total <b>MVR {orderTotalMvr.toFixed(2)}</b>{usdOn && usdRateNum > 0 && <> or <b>${usdDue.toFixed(2)}</b></>}</span>
              <button type="button" className="ghost" onClick={() => setModal(false)}>Cancel</button>
              <button type="button" onClick={save} disabled={saving}>{saving ? 'Saving…' : editOrder ? 'Save changes' : 'Add order'}</button>
            </div>
          }>
          <div className="fk">
          <FormStyles />
          <div className="fk-cols side-right">
          <div className="fk-col">
            {/* Customer — required */}
            <Section title="Customer *" action={<button type="button" className="fk-btn" onClick={openNewCustomer}><UserPlus size={15} /> New customer</button>}>
              <SearchSelect className="fk-pick" value={form.customer_id} onChange={handleCustomerChange} options={customerOptions} placeholder="Select a customer" />
              {form.customer_id && !hasNumber(customers.find(c => c.id === form.customer_id)?.phone) && (
                <Input label="Contact number *" value={form.contact_number || ''} onChange={e => setForm(p => ({ ...p, contact_number: e.target.value }))}
                  inputMode="tel" placeholder="No number saved for this customer yet" style={{ marginTop: 12 }} />
              )}
            </Section>

            {/* Cart items */}
            <Section title="Products *" action={<button type="button" className="fk-btn" onClick={addCartItem}><Plus size={15} /> Add item</button>}>
              {cartItems.map((item, idx) => {
                const prod = products.find(p => p.id === item.product_id)
                const avail = prod?.stock_qty || 0
                const qty = parseInt(item.qty || 0) || 0
                const insufficient = prod && qty > avail
                const shelves = shelvesOf(item.product_id)
                const short = shelfShort(item)
                return (
                  <div key={idx} className="fk-item">
                    <div className="fk-line wrap-sm">
                      {prod?.photo_url ? <img className="fk-thumb" src={prod.photo_url} alt="" /> : <span className="fk-thumb"><Package size={18} /></span>}
                      <SearchSelect className="fk-pick" value={item.product_id} onChange={v => handleProductChange(v, idx)} options={productOptions}
                        placeholder={item.gone ? `${item.product_name} (deleted from Inventory)` : 'Select a product'} style={{ flex: 1, minWidth: 0 }} />
                      <button type="button" className="fk-icon" onClick={() => setScanning(scanning === idx ? null : idx)} aria-pressed={scanning === idx}
                        aria-label={scanning === idx ? 'Stop scanning' : 'Scan a barcode'} title={scanning === idx ? 'Stop scanning' : 'Scan a barcode'}>{scanning === idx ? <X size={17} /> : <ScanBarcode size={18} />}</button>
                      {cartItems.length > 1 && <button type="button" className="fk-icon danger" onClick={() => removeCartItem(idx)} aria-label="Remove this product" title="Remove this product"><Trash2 size={16} /></button>}
                    </div>
                    {scanning === idx && (
                      <div style={{ marginTop: 10 }}>
                        <BarcodeScanner onScan={code => handleScanResult(code, idx)} onClose={() => setScanning(null)} />
                      </div>
                    )}
                    {(item.product_id || item.gone) && (
                      <div className="fk-grid" style={{ marginTop: 12, alignItems: 'end', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
                        <div>
                          <label htmlFor={`qty-${idx}`} style={{ display: 'block', marginBottom: 5 }}>Qty</label>
                          <div className="fk-line" style={{ gap: 6 }}>
                            <button type="button" className="fk-icon" aria-label="One less" disabled={qty <= 1} style={qty <= 1 ? { opacity: 0.45 } : undefined} onClick={() => updateCartItem(idx, { qty: Math.max(1, qty - 1) })}><Minus size={16} /></button>
                            <input id={`qty-${idx}`} type="number" min="1" className={insufficient ? 'bad' : ''} value={item.qty} onChange={e => updateCartItem(idx, { qty: e.target.value })} style={{ textAlign: 'center', minWidth: 0 }} />
                            <button type="button" className="fk-icon" aria-label="One more" onClick={() => updateCartItem(idx, { qty: qty + 1 })}><Plus size={16} /></button>
                          </div>
                        </div>
                        <Input label="Unit price (MVR)" type="number" step="0.01" value={item.unit_price} onChange={e => updateCartItem(idx, { unit_price: e.target.value })} />
                        <div style={{ textAlign: 'right' }}>
                          <div className="fk-note">Subtotal</div>
                          <div style={{ fontSize: 17, fontWeight: 600, minHeight: 36 }}>MVR {(parseFloat(item.qty || 0) * parseFloat(item.unit_price || 0)).toFixed(2)}</div>
                        </div>
                      </div>
                    )}
                    {item.product_id && (shelves.length >= 2 || item.stock_place) && (
                      <div style={{ marginTop: 12 }}>
                        <label htmlFor={`place-${idx}`} style={{ display: 'block', marginBottom: 5 }}>Taken from</label>
                        <select id={`place-${idx}`} className={short != null ? 'bad' : ''} value={item.stock_place || ''} onChange={e => updateCartItem(idx, { stock_place: e.target.value })}>
                          <option value="">Choose location</option>
                          {shelves.map(s => <option key={s.place} value={s.place}>{s.place} ({s.qty} there)</option>)}
                          {item.stock_place && !shelves.some(s => s.place === item.stock_place) && <option value={item.stock_place}>{item.stock_place} (0 there)</option>}
                        </select>
                        {short != null && <div className="fk-bad" style={{ marginTop: 6, fontSize: 12.5 }}>Only {short} at this location. Press "Add item" and choose the product again to take the rest from another one.</div>}
                      </div>
                    )}
                    {insufficient && <div className="fk-bad" style={{ marginTop: 10, fontSize: 12.5 }}><AlertTriangle size={13} style={{ verticalAlign: -2 }} /> Only {avail} in stock</div>}
                    {prod && !insufficient && <div className="fk-good" style={{ marginTop: 10, fontSize: 12.5 }}>{avail} in stock, {avail - qty} after this order</div>}
                  </div>
                )
              })}
            </Section>

            {/* Same feature as the Deliveries tab (staff + date), connected via the
                order's delivery_person / delivery_date fields */}
            <Section title="Delivery" action={<Segmented label="Delivery or pickup" value={form.fulfilment} onChange={k => setForm(p => ({ ...p, fulfilment: k }))} options={[['delivery', 'Delivery', Truck], ['pickup', 'Pickup', Store]]} />}>
              {form.fulfilment === 'pickup' ? (
                <div className="fk-note">The customer collects from the store, so no delivery staff is needed. It shows under the <b>Pickup</b> filter in Deliveries.</div>
              ) : (
                <>
                  <div className="fk-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
                    {contacts.length === 0 ? (
                      <Input label="Delivery staff" value={form.delivery_person} onChange={f('delivery_person')} placeholder="Type staff name…" />
                    ) : (
                      <Select label="Delivery staff" value={form.delivery_person} onChange={f('delivery_person')} options={[
                        { value: '', label: 'Assign staff' },
                        ...contacts.map(c => ({ value: c.name, label: `${c.name}${c.role ? ` (${c.role})` : ''}` })),
                        ...(form.delivery_person && !contacts.some(c => c.name === form.delivery_person) ? [form.delivery_person] : []),
                      ]} />
                    )}
                    <Input label="Delivery date" type="date" value={form.delivery_date || ''} onChange={e => changeDelivery(e.target.value)} />
                    <Input label="Delivery time" type="time" value={form.delivery_time || ''} onChange={f('delivery_time')} />
                  </div>
                  <div style={{ marginTop: 16 }}>
                    <Segmented label="Where it goes" value={form.via} onChange={k => setForm(p => ({ ...p, via: k }))} options={[['door', 'Within Malé area', MapPin], ['boat', 'Boat', Ship]]} />
                  </div>
                  {form.via === 'boat' && (
                    <div style={{ marginTop: 14 }}>
                      {knownBoats().length > 0 && (
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
                          {knownBoats().map((b, i) => (
                            <button key={i} type="button" className="fk-btn" onClick={() => setForm(p => ({ ...p, boat: { ...EMPTY_BOAT, island: b.island || '', address: b.address || '', name: b.name || '', phone: b.phone || '', spot: b.spot || '', time: p.boat.time } }))}>
                              {b.name} · {boatPlace(b)}
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="fk-grid">
                        <Input label="Island *" value={form.boat.island} onChange={setBoat('island')} placeholder="e.g. Villimalé, Th. Vilufushi" />
                        <Input label="Address on the island" value={form.boat.address} onChange={setBoat('address')} />
                        <Input label="Boat name *" value={form.boat.name} onChange={setBoat('name')} placeholder="e.g. Vilu Express" />
                        <Input label="Boat phone number *" value={form.boat.phone} onChange={setBoat('phone')} inputMode="tel" />
                        <Input label="Time of departure *" type="datetime-local" value={form.boat.time} onChange={setBoat('time')} />
                        <Input label="Boat location *" value={form.boat.spot} onChange={setBoat('spot')} placeholder="e.g. Jetty 5, North Harbour" />
                      </div>
                      {!form.boat.time && form.boat.when && <div className="fk-note" style={{ marginTop: 8 }}>Departure on the order: {form.boat.when}</div>}
                    </div>
                  )}
                  <div className="fk-note" style={{ marginTop: 12 }}>The sale counts on the delivery date on the Dashboard and in every report. Also editable from the Deliveries tab.</div>
                </>
              )}
            </Section>

            {/* Two different things, so they are kept apart: what the customer asked
                for costs nothing and is an instruction to us; the costs are money
                going on the invoice. */}
            <Section title="Special request">
              <input aria-label="Special request" value={form.special_request} onChange={f('special_request')} placeholder="e.g. Hide the price tag, write 'Happy Birthday Aan'…" />
              <div className="fk-note" style={{ marginTop: 8 }}>What the customer asked for. No charge, just an instruction for us.</div>
            </Section>

            <Section title="Extra costs" action={<button type="button" className="fk-btn" onClick={addCharge}><Plus size={15} /> Add a cost</button>}>
              <div className="fk-note">Money on top of the products, such as delivery or wrapping. Each one gets its own line on the invoice.</div>
              {(form.charges || []).map((c, i) => {
                const amt = parseFloat(c.amount) || 0
                return (
                  <div key={c.key} className="fk-item" style={{ margin: '12px 0 0' }}>
                    <div className="fk-line" style={{ flexWrap: 'wrap' }}>
                      <input aria-label="What the cost is for" value={c.label} placeholder="What is it for? e.g. Island delivery fee" onChange={e => setCharge(i, { label: e.target.value })} style={{ flex: '1 1 200px', minWidth: 0 }} />
                      <input aria-label="Amount in MVR" type="number" min="0" step="0.01" value={c.amount} placeholder="0" onChange={e => setCharge(i, { amount: e.target.value })} style={{ flex: '0 1 110px', width: 110 }} />
                      <Segmented label="Who pays" value={c.covered ? 'shop' : 'customer'} onChange={k => setCharge(i, { covered: k === 'shop' })} options={[['customer', 'Customer pays'], ['shop', 'We cover it']]} />
                      <button type="button" className="fk-icon danger" onClick={() => removeCharge(i)} aria-label="Remove this cost" title="Remove this cost"><Trash2 size={16} /></button>
                    </div>
                    {amt > 0 && (
                      <div className={c.covered ? 'fk-bad' : 'fk-good'} style={{ marginTop: 10, fontSize: 12.5 }}>
                        {c.covered
                          ? `Shop pays MVR ${amt.toFixed(2)}. Not charged to the customer, recorded in Cost Management as ${chargeCategory(c.label)}.`
                          : `MVR ${amt.toFixed(2)} on the invoice as its own line, and recorded in Cost Management as ${chargeCategory(c.label)}.`}
                      </div>
                    )}
                  </div>
                )
              })}
            </Section>
          </div>

          <div className="fk-col">
            <Section title="Order total">
              <div className="fk-sum"><span>Subtotal</span><span>MVR {cartSubtotal.toFixed(2)}</span></div>
              {discountAmount > 0 && <div className="fk-sum fk-good"><span>Discount{form.discount_type === 'percent' ? ` (${form.discount_value}%)` : ''}</span><span>−MVR {discountAmount.toFixed(2)}</span></div>}
              {chargeTotals.charged > 0 && <div className="fk-sum"><span>Extra costs</span><span>+MVR {chargeTotals.charged.toFixed(2)}</span></div>}
              <div className="fk-sum total"><span>Total</span><span>MVR {orderTotalMvr.toFixed(2)}</span></div>
              {usdOn && usdRateNum > 0 && <div className="fk-sum"><span>In dollars</span><span>${usdDue.toFixed(2)}</span></div>}
              {chargeTotals.covered > 0 && <div className="fk-sum fk-bad"><span>Shop covers</span><span>MVR {chargeTotals.covered.toFixed(2)}</span></div>}

              <div style={{ marginTop: 16 }}>
                <label htmlFor="order-discount" style={{ display: 'block', marginBottom: 5 }}>Discount</label>
                <div className="fk-line">
                  <Segmented label="Discount type" value={form.discount_type} onChange={k => setForm(p => ({ ...p, discount_type: k }))} options={[['amount', 'MVR'], ['percent', '%']]} />
                  <input id="order-discount" type="number" min="0" step="0.01" value={form.discount_value === 0 ? '' : form.discount_value} onChange={e => setForm(p => ({ ...p, discount_value: e.target.value }))} placeholder="0" style={{ minWidth: 0 }} />
                </div>
              </div>

              {/* Dollars: when the customer pays in USD, record the dollars and the rate */}
              <div style={{ marginTop: 16 }}>
                <div style={{ fontSize: 13, fontWeight: 500, color: '#4a443b', marginBottom: 5 }}>Customer pays in</div>
                <Segmented fill label="Customer pays in" value={form.paid_currency} options={[['MVR', 'Rufiyaa (MVR)'], ['USD', 'Dollars (USD)']]}
                  onChange={k => setForm(p => ({ ...p, paid_currency: k, usd_rate: k === 'USD' && !p.usd_rate ? String(getSettings().usdRate || '') : p.usd_rate }))} />
                {usdOn && (
                  <>
                    <div className="fk-grid" style={{ marginTop: 12, gridTemplateColumns: '1fr 1fr' }}>
                      <Input label="MVR per $1" type="number" step="0.01" min="0" value={form.usd_rate} onChange={f('usd_rate')} />
                      <Input label="Received ($)" type="number" step="0.01" min="0" value={form.paid_usd === '' ? usdDue.toFixed(2) : form.paid_usd} onChange={f('paid_usd')} />
                    </div>
                    <div className="fk-note" style={{ marginTop: 8 }}>
                  MVR {orderTotalMvr.toFixed(2)} ÷ {usdRateNum || '—'} = <b>${usdDue.toFixed(2)}</b> due.
                  {form.paid_usd !== '' && usdRateNum > 0 && (() => {
                    const worth = usdGiven * usdRateNum, diff = worth - orderTotalMvr
                    return <> The ${usdGiven.toFixed(2)} received is worth <b>MVR {worth.toFixed(2)}</b>{Math.abs(diff) < 0.5 ? ' — matches the order.' : diff < 0 ? <> — <b style={{ color: '#c62828' }}>MVR {Math.abs(diff).toFixed(2)} short</b>.</> : <> — <b style={{ color: '#1D9E75' }}>MVR {diff.toFixed(2)} over</b>.</>}</>
                  })()}
                    </div>
                  </>
                )}
              </div>
            </Section>

            <Section title="Details">
              <div className="fk-grid">
                {editOrder && <div className="wide"><Input label="Order date" type="date" value={form.order_date} onChange={f('order_date')} /></div>}
                <div className="wide"><Select label="Channel" value={form.channel} onChange={f('channel')} options={CHANNELS} /></div>
                {/* Which ad (or not) brought this order — gives the campaign its orders and revenue */}
                <div className="wide"><Select label="Came from (optional)" value={form.came_from} onChange={f('came_from')} options={[
                { value: '', label: 'Worked out from the order date' },
                ...adCampaigns.map(c => ({ value: `campaign:${c.id}`, label: `Ad: ${c.name} · ${c.start_date ? new Date(c.start_date + 'T00:00:00').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : ''}${c.status === 'ended' ? ' (ended)' : ''}` })),
                ...(campaignOf(form.came_from) && !adCampaigns.some(c => c.id === campaignOf(form.came_from)) ? [{ value: form.came_from, label: 'Ad: deleted campaign' }] : []),
                ...CAME_FROM,
                ]} /></div>
                <div className="wide">
                  <label htmlFor="order-notes" style={{ display: 'block', marginBottom: 5 }}>Notes</label>
                  <textarea id="order-notes" value={form.notes} onChange={f('notes')} placeholder="Any notes about this order…" />
                </div>
              </div>
            </Section>
          </div>
          </div>
          </div>
        </Modal>
      )}

      {/* ── SMS MODAL ── */}
      {smsModal && (
        <Modal title={`Send SMS — ${smsModal.invoice_number || smsModal.customer_name || 'Order'}`} onClose={() => setSmsModal(null)} width={480}>
          <div style={{ display: 'flex', background: '#f5f5f5', borderRadius: 10, padding: 3, gap: 2, marginBottom: 14 }}>
            {[{ k: 'customer', label: 'Notify customer' }, { k: 'payment', label: 'Payment' }, { k: 'delivery', label: 'Delivery / staff' }].map(m => (
              <button key={m.k} onClick={() => smsModeSwitch(m.k)} style={{
                flex: 1, padding: '7px 12px', borderRadius: 8, border: 'none', cursor: 'pointer', fontFamily: 'inherit',
                fontSize: 12.5, fontWeight: smsForm.mode === m.k ? 700 : 500,
                background: smsForm.mode === m.k ? '#fff' : 'transparent',
                color: smsForm.mode === m.k ? '#0d1b2a' : '#999',
                boxShadow: smsForm.mode === m.k ? '0 1px 4px rgba(0,0,0,0.08)' : 'none',
              }}>{m.label}</button>
            ))}
          </div>
          {smsForm.mode === 'delivery' && (
            <div style={{ marginBottom: 12 }}>
              <label style={{ fontSize: 12, color: '#666', fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.4px', display: 'block', marginBottom: 5 }}>Send to (saved contact)</label>
              <select value={smsForm.contactId} onChange={e => pickContact(e.target.value)}
                style={{ width: '100%', padding: '9px 12px', border: '1px solid #ddd', borderRadius: 8, fontSize: 13, fontFamily: 'inherit', background: '#fff', outline: 'none' }}>
                <option value="">— Pick a delivery person / staff / director —</option>
                {contacts.filter(c => c.phone).map(c => <option key={c.id} value={c.id}>{c.name}{c.role ? ` (${c.role})` : ''} · {c.phone}</option>)}
              </select>
            </div>
          )}
          <Input label="Phone number" value={smsForm.to} onChange={e => setSmsForm(p => ({ ...p, to: e.target.value }))} placeholder="7-digit or with 960" style={{ marginBottom: 12 }} />
          <div style={{ marginBottom: 8 }}>
            <label style={{ fontSize: 12, color: '#666', fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.4px', display: 'block', marginBottom: 5 }}>Message</label>
            <textarea value={smsForm.message} onChange={e => setSmsForm(p => ({ ...p, message: e.target.value }))}
              style={{ width: '100%', padding: '9px 12px', border: '1px solid #ddd', borderRadius: 8, fontSize: 13, fontFamily: 'inherit', resize: 'vertical', minHeight: 90, boxSizing: 'border-box', outline: 'none' }} />
            {(() => {
              const info = smsInfo(smsForm.message)
              return (
                <div style={{ fontSize: 11, color: info.segments > 1 ? '#E24B4A' : '#aaa', marginTop: 4 }}>
                  {info.len} characters · {info.segments} SMS
                  {info.unicode && <span> · special characters (×, —, emoji…) shrink each SMS to 70 chars</span>}
                </div>
              )
            })()}
          </div>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 14 }}>
            <Button variant="ghost" onClick={() => setSmsModal(null)}>Cancel</Button>
            <Button onClick={sendSms} disabled={smsSending}><MessageSquare size={13} /> {smsSending ? 'Sending…' : 'Send SMS'}</Button>
          </div>
        </Modal>
      )}

      {/* ── QUICK ADD CUSTOMER (from order modal) ── */}
      {custModal && (
        <Modal title="Add customer" subtitle="Saved to your Customers list and selected for this order" onClose={() => setCustModal(false)} width={520}>
          <FormRow>
            <Input label="Name *" value={custForm.name} onChange={e => setCustForm(p => ({ ...p, name: e.target.value }))} placeholder="Customer or store name" style={{ gridColumn: 'span 2' }} />
          </FormRow>
          <FormRow>
            <Input label="Email" value={custForm.email} onChange={e => setCustForm(p => ({ ...p, email: e.target.value }))} placeholder="email@example.com" />
            <Input label="Contact number *" inputMode="tel" value={custForm.phone} onChange={e => setCustForm(p => ({ ...p, phone: e.target.value }))} placeholder="7-digit (960 added automatically)" />
          </FormRow>
          <FormRow>
            <Input label="Instagram username" value={custForm.instagram} onChange={e => setCustForm(p => ({ ...p, instagram: e.target.value }))} placeholder="@username" />
          </FormRow>
          <Input label="Address" value={custForm.address} onChange={e => setCustForm(p => ({ ...p, address: e.target.value }))} placeholder="Street, City" style={{ marginBottom: 12 }} />
          <Input label="Landmark" value={custForm.landmark} onChange={e => setCustForm(p => ({ ...p, landmark: e.target.value }))} placeholder="e.g. near Sifco (optional)" style={{ marginBottom: 12 }} />
          <div style={{ marginBottom: 16 }}>
            <label style={{ fontSize: 12, color: '#666', fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.4px', display: 'block', marginBottom: 4 }}>Notes</label>
            <textarea value={custForm.notes} onChange={e => setCustForm(p => ({ ...p, notes: e.target.value }))} placeholder="Any notes about this customer…"
              style={{ width: '100%', padding: '9px 12px', border: '1px solid #ddd', borderRadius: 8, fontSize: 13, fontFamily: 'inherit', resize: 'vertical', minHeight: 70, boxSizing: 'border-box', outline: 'none' }} />
          </div>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <Button variant="ghost" onClick={() => setCustModal(false)}>Cancel</Button>
            <Button onClick={saveNewCustomer} disabled={custSaving}>{custSaving ? 'Saving…' : 'Add customer'}</Button>
          </div>
        </Modal>
      )}

      <Toasts toasts={toast.toasts} />
    </div>
  )
}
