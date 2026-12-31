import React, { useEffect, useState } from 'react'
import DateField from '../components/DateField'
import { supabase } from '../lib/supabase'
import { startView } from '../lib/openPage'
import { localToday, toLocalISO } from '../lib/dates'
import { saleDay, byDelivery } from '../lib/orderDates'
import { blockedByLock, getLock, isLocked } from '../lib/periodLock'
import { netOf, isChargeLine } from '../lib/money'
import { boatOf, boatPlace, boatLine } from '../lib/boat'
import { PageHeader, Card, Spinner, useToast, Toasts, StatusBadge, MetricCard } from '../components/UI'
import { Truck, User, Bike, CalendarDays, Package, CheckCircle, Search, Instagram, LayoutGrid, List, Award, Save, ChevronRight, X } from 'lucide-react'

// Charge lines (delivery fee / gift) are money rows, not deliverable items —
// they show as a small note under their invoice's order instead of own cards.
//
// A row with no product_id is a charge, which is what Orders decides on too. It
// used to also demand an emoji at the front of the name, a convention the order
// form stopped writing long ago — so every charge a person typed in by hand was
// invisible here, and so were the ones the website now writes.
const isChargeRow = isChargeLine

// What kind of charge, read from what it is called rather than from a prefix.
// The same words Orders files expenses under, so the two agree on a given line.
const chargeKind = r => {
  const s = String(r.product_name || '').toLowerCase()
  if (/deliver|courier|transport|boat|ferry|launch/.test(s)) return { icon: '🚚', label: 'Delivery fee' }
  if (/gift|wrap|pack|box|card|ribbon|bag/.test(s)) return { icon: '🎁', label: 'Gift' }
  return { icon: '💰', label: String(r.product_name || 'Extra cost').replace(/^[🚚🎁]\s*/, '') }
}

// Deliveries is a record-keeping tab: attach a staff member and a delivery date
// to each order. Changes stay local until Save is clicked.
export default function Deliveries() {
  const [orders, setOrders] = useState([])
  const [charges, setCharges] = useState([])
  const [contacts, setContacts] = useState([])
  const [customers, setCustomers] = useState([])
  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState(() => startView('deliveries', 'unassigned')) // unassigned | assigned | delivered | all
  const [staffModal, setStaffModal] = useState(null)   // a delivery person's full history
  const [view, setView] = useState('cards') // list | cards
  const [savingId, setSavingId] = useState(null)
  const [dateColMissing, setDateColMissing] = useState(false)
  // drafts: { [orderId]: { delivery_person?, delivery_date? } } — unsaved local edits
  const [drafts, setDrafts] = useState({})
  const toast = useToast()

  useEffect(() => { load() }, [])

  async function load() {
    setLoading(true)
    const [o, c, cu, p] = await Promise.all([
      supabase.from('orders').select('*').neq('status', 'cancelled').order('created_at', { ascending: false }),
      supabase.from('email_contacts').select('*').order('name'),
      supabase.from('customers').select('*'),
      supabase.from('products').select('id, name, photo_url'),
    ])
    const all = o.data || []
    setOrders(all.filter(r => !isChargeRow(r)).sort(byDelivery))
    setCharges(all.filter(isChargeRow))
    setContacts(c.data || [])
    setCustomers(cu.data || [])
    setProducts(p.data || [])
    setDrafts({}) // clear drafts after reload
    setLoading(false)
  }

  // Update only the local draft — does NOT touch the DB.
  function draftChange(orderId, patch) {
    setDrafts(prev => ({ ...prev, [orderId]: { ...(prev[orderId] || {}), ...patch } }))
  }

  // Persist the draft for one order and merge it back into orders state.
  async function saveDelivery(orderId) {
    const draft = drafts[orderId]
    if (!draft) return
    // A new delivery date moves the whole invoice: every product on it, and the
    // day the sale counts on in the Dashboard and reports.
    const me = orders.find(o => o.id === orderId)
    const moved = me && 'delivery_date' in draft && (draft.delivery_date || '') !== (me.delivery_date || '')
    const lock = moved ? await getLock() : null
    // In a closed month the delivery day can still change; the sale stays where it is
    const sale = moved && !isLocked(me.order_date, lock) ? saleDay(draft.delivery_date, me.order_date) : me?.order_date
    if (me && sale !== me.order_date && await blockedByLock(sale, { action: 'move this sale' })) return
    setSavingId(orderId)
    const patch = { ...draft }
    let { error } = await supabase.from('orders').update(patch).eq('id', orderId)
    // Drop any column the DB doesn't have yet (delivery_date / delivery_time) and retry.
    while (error && /column .* does not exist|could not find|delivery_(date|time)/i.test(error.message || '')) {
      const m = (error.message || '').match(/'([a-z_]+)' column/i) || (error.message || '').match(/column "?(delivery_[a-z]+)"?/i)
      const col = m && m[1]
      if (!col || !(col in patch)) break
      if (/delivery_(date|time)/.test(col)) setDateColMissing(true)
      delete patch[col]
      if (!Object.keys(patch).length) { error = null; break }
      error = (await supabase.from('orders').update(patch).eq('id', orderId)).error
    }
    if (error) {
      toast.error('Could not save: ' + error.message)
    } else {
      // Merge saved values back into the orders list immediately
      const together = moved ? { delivery_date: draft.delivery_date, ...(sale !== me.order_date ? { order_date: sale } : {}) } : null
      const ids = moved ? [...orders, ...charges].filter(x => x.id === orderId || (me.invoice_number && invKey(x) === invKey(me))).map(x => x.id) : []
      if (together) {
        const { error: e2 } = await supabase.from('orders').update(together).in('id', ids)
        if (e2) { toast.error('Could not move the sale to that date: ' + e2.message); setSavingId(null); return }
      }
      setOrders(prev => prev.map(o => ({ ...o, ...(ids.includes(o.id) ? together : {}), ...(o.id === orderId ? patch : {}) })))
      // Clear only this order's draft
      setDrafts(prev => { const n = { ...prev }; delete n[orderId]; return n })
      toast.success('Saved!')
    }
    setSavingId(null)
  }

  const customer = o => customers.find(c => c.id === o.customer_id)
  // The website writes the boat on an order's first line, so all of them are read
  const BoatNote = ({ o }) => {
    const b = !isPickup(o) && boatOf(o.invoice_number ? [o, ...orders.filter(x => invKey(x) === invKey(o))] : o)
    return b ? <div style={{ fontSize: 12, color: '#2337a8', marginTop: 2, lineHeight: 1.45 }}>🚤 {boatPlace(b)}<br />{boatLine(b)}</div> : null
  }
  const customerName = o => customer(o)?.name || o.customer_name || 'Walk-in'
  const customerInsta = o => customer(o)?.instagram || ''
  const productPhoto = o => products.find(p => p.id === o.product_id)?.photo_url || ''
  const orderDate = o => o.order_date || (o.created_at ? toLocalISO(o.created_at) : '')
  // Use the unsaved draft if present (even when cleared to empty), else the
  // saved value, else fall back to the order's creation date.
  const effectiveDate = o => {
    const d = drafts[o.id]
    if (d && 'delivery_date' in d) return d.delivery_date || ''
    return o.delivery_date || orderDate(o)
  }
  const effectiveTime = o => {
    const d = drafts[o.id]
    if (d && 'delivery_time' in d) return d.delivery_time || ''
    return o.delivery_time || ''
  }
  const draftStaff = o => drafts[o.id]?.delivery_person !== undefined ? drafts[o.id].delivery_person : (o.delivery_person || '')
  const isDirty = o => !!drafts[o.id] && Object.keys(drafts[o.id]).length > 0
  const contactNames = contacts.map(c => c.name)

  // Charge lines of this order's invoice (shown on its first product row only)
  const invKey = o => `${o.customer_id || ''}|${o.invoice_number || ''}`
  const chargesFor = o => {
    if (!o.invoice_number) return []
    const sibs = orders.filter(x => invKey(x) === invKey(o))
    if (sibs.length && sibs[0].id !== o.id) return []
    return charges.filter(c => invKey(c) === invKey(o))
  }

  // Pickup orders (customer collects) — no delivery staff needed
  const isPickup = o => o.fulfilment === 'pickup' || /pickup/i.test(o.notes || '')

  const filtered = orders.filter(o => {
    const matchSearch = !search ||
      (o.product_name || '').toLowerCase().includes(search.toLowerCase()) ||
      customerName(o).toLowerCase().includes(search.toLowerCase()) ||
      customerInsta(o).toLowerCase().includes(search.toLowerCase()) ||
      (o.invoice_number || '').toLowerCase().includes(search.toLowerCase())
    let matchFilter = true
    // unassigned = needs a delivery (no staff, and not a pickup)
    // assigned   = has staff AND not yet delivered
    // delivered  = status === 'delivered'
    // pickup     = customer collects from store
    if (filter === 'unassigned') matchFilter = !o.delivery_person && !isPickup(o)
    else if (filter === 'assigned') matchFilter = !!o.delivery_person && o.status !== 'delivered'
    else if (filter === 'delivered') matchFilter = o.status === 'delivered'
    else if (filter === 'pickup') matchFilter = isPickup(o)
    return matchSearch && matchFilter
  })

  // Counted per delivery, not per line. An order is a row for each product, so
  // a basket of three toys is three rows and one trip to one address — counting
  // rows said three deliveries, and every multi-item order inflated the day's
  // numbers. Rows stay as they are below, because each one is assigned and
  // marked off separately; it is only the counting that had to change.
  const trips = list => new Set(list.map(o => o.invoice_number ? invKey(o) : 'id:' + o.id)).size

  // assigned = has staff AND not yet delivered (delivered ones drop out of this count)
  const assignedCount = trips(orders.filter(o => o.delivery_person && o.status !== 'delivered'))
  const unassignedCount = trips(orders.filter(o => !o.delivery_person && !isPickup(o)))
  const pickupCount = trips(orders.filter(isPickup))
  const deliveredCount = trips(orders.filter(o => o.status === 'delivered'))
  const today = localToday()
  const todayCount = trips(orders.filter(o => effectiveDate(o) === today))

  // Deliveries handled by each staff member (assigned total + completed).
  const staffReport = (() => {
    const map = {}
    orders.forEach(o => {
      const name = (o.delivery_person || '').trim()
      if (!name) return
      if (!map[name]) map[name] = { name, rows: [] }
      map[name].rows.push(o)
    })
    Object.values(map).forEach(s => {
      s.total = trips(s.rows)
      s.pending = trips(s.rows.filter(o => o.status !== 'delivered'))
      s.delivered = s.total - s.pending     // done once everything on it is
    })
    // Newest first within each person, so the last run is at the top
    Object.values(map).forEach(s => s.rows.sort((a, b) =>
      String(effectiveDate(b) || '').localeCompare(String(effectiveDate(a) || ''))))
    return Object.values(map).sort((a, b) => b.total - a.total)
  })()

  // Every delivery a person has handled, grouped by the day they ran it
  const staffDays = staff => {
    if (!staff) return []
    const byDay = {}
    staff.rows.forEach(o => {
      const d = effectiveDate(o) || 'No date'
      if (!byDay[d]) byDay[d] = { day: d, rows: [] }
      byDay[d].rows.push(o)
    })
    Object.values(byDay).forEach(d => {
      d.drops = trips(d.rows)
      d.delivered = d.drops - trips(d.rows.filter(o => o.status !== 'delivered'))
    })
    return Object.values(byDay).sort((a, b) => String(b.day).localeCompare(String(a.day)))
  }

  const FILTERS = [
    ['unassigned', `Unassigned (${unassignedCount})`],
    ['assigned', `Assigned (${assignedCount})`],
    ['pickup', `Pickup (${pickupCount})`],
    ['delivered', 'Delivered'],
    ['all', 'All'],
  ]

  const StaffInput = ({ o, width = 180 }) => {
    const current = draftStaff(o)
    const hasCustom = current && !contactNames.includes(current)
    const dirty = { borderColor: isDirty(o) ? '#FFA500' : undefined }
    if (contactNames.length === 0) {
      return (
        <input className="dlv-input" value={current}
          placeholder="Type staff name…"
          style={{ width, ...dirty }}
          onChange={e => draftChange(o.id, { delivery_person: e.target.value })} />
      )
    }
    return (
      <select className="dlv-input" value={current}
        style={{ width, ...dirty }}
        onChange={e => draftChange(o.id, { delivery_person: e.target.value })}>
        <option value="">— Assign staff —</option>
        {contactNames.map(n => <option key={n} value={n}>{n}</option>)}
        {hasCustom && <option value={current}>{current}</option>}
      </select>
    )
  }
  // Called, not rendered as tags: a tag made in here is a new one on every
  // change, which would shut the open calendar
  const DateInput = ({ o, width = 150 }) => (
    <DateField className="dlv-input" type="date" value={effectiveDate(o)} style={{ width, borderColor: isDirty(o) ? '#FFA500' : undefined }}
      onChange={e => draftChange(o.id, { delivery_date: e.target.value || null })} />
  )
  const TimeInput = ({ o, width = 120 }) => (
    <DateField className="dlv-input" type="time" value={effectiveTime(o)} style={{ width, borderColor: isDirty(o) ? '#FFA500' : undefined }}
      onChange={e => draftChange(o.id, { delivery_time: e.target.value || null })} />
  )
  const SaveBtn = ({ o }) => isDirty(o)
    ? <button onClick={() => saveDelivery(o.id)} disabled={savingId === o.id}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '7px 16px', border: 'none', borderRadius: 8, background: '#FFA500', color: '#fff', fontWeight: 700, fontSize: 13, fontFamily: 'inherit', cursor: 'pointer', boxShadow: '0 2px 8px rgba(255,165,0,0.35)', transition: 'opacity 0.15s' }}>
        <Save size={13} /> {savingId === o.id ? 'Saving…' : 'Save'}
      </button>
    : (o.delivery_person ? <CheckCircle size={16} color="#1D9E75" /> : null)

  return (
    <div>
      <style>{`
        .dlv-row { transition: background 0.15s ease; }
        .dlv-row:hover { background: #faf9f6; }
        .dlv-input { padding: 7px 10px; border: 1px solid #e2e0da; border-radius: 8px; font-size: 13px; font-family: inherit; outline: none; background: #fff; transition: border 0.15s, box-shadow 0.15s; box-sizing: border-box; }
        .dlv-input:focus { border-color: #FFA500; box-shadow: 0 0 0 3px rgba(255,165,0,0.12); }
        .dlv-pill { display:flex; gap:6px; flex-wrap:wrap; }
        .dlv-fbtn { padding:7px 14px; border-radius:99px; border:none; cursor:pointer; font-size:12.5px; font-weight:600; font-family:inherit; transition: all 0.15s; }
        .dlv-cards { display:grid; grid-template-columns: 1fr; gap:16px; }
        .dlv-card { display:flex; gap:20px; border:1px solid #eee; border-radius:16px; padding:16px; background:#fff; transition: box-shadow 0.18s, transform 0.18s; animation: dlvFade 0.3s ease both; }
        .dlv-card:hover { box-shadow: 0 8px 24px rgba(0,0,0,0.07); transform: translateY(-1px); }
        .dlv-photo { width:340px; height:340px; flex-shrink:0; border-radius:12px; overflow:hidden; background:#fff; border:1px solid #f0eee8; display:flex; align-items:center; justify-content:center; padding:20px; box-sizing:border-box; }
        .dlv-photo img { width:100%; height:100%; object-fit:contain; border-radius:6px; }
        .dlv-cardbody { flex:1; min-width:0; display:flex; flex-direction:column; gap:10px; }
        @keyframes dlvFade { from { opacity:0; transform: translateY(6px) } to { opacity:1; transform:none } }
        @media (max-width: 860px) {
          .dlv-card { flex-direction:column; gap:14px; }
          .dlv-photo { width:100%; height:auto; aspect-ratio:1/1; max-width:340px; align-self:center; }
        }
        /* Phone-only: bigger photo, smaller text */
        @media (max-width: 600px) {
          .dlv-photo { max-width:100% !important; }
          .dlv-cust { font-size:17px !important; }
        }
      `}</style>

      <PageHeader title="Deliveries" subtitle="Assign a staff member and date to each order — for your records" />

      {dateColMissing && (
        <div style={{ background: '#FFF8E1', border: '1px solid #FAEEDA', borderRadius: 10, padding: '10px 14px', marginBottom: 16, fontSize: 12.5, color: '#8a6d1b' }}>
          Staff is being saved, but delivery date/time can’t be stored yet. Run this once in Supabase → SQL editor:
          <code style={{ display: 'block', marginTop: 6, background: '#fff', padding: '7px 10px', borderRadius: 6, fontFamily: 'monospace', color: '#a15c00' }}>alter table orders add column if not exists delivery_date date;<br/>alter table orders add column if not exists delivery_time text;</code>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 14, marginBottom: 20 }}>
        <MetricCard label="Orders" value={trips(orders)} icon={Package} />
        <MetricCard label="Assigned" value={assignedCount} sub={`${unassignedCount} unassigned`} color="#378ADD" icon={Bike} />
        <MetricCard label="Delivered" value={deliveredCount} color="#1D9E75" icon={CheckCircle} />
        <MetricCard label="Scheduled today" value={todayCount} color="#FFA500" icon={CalendarDays} />
      </div>

      {/* Deliveries handled by each staff member */}
      {staffReport.length > 0 && (
        <Card style={{ marginBottom: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
            <Award size={16} color="#FFA500" />
            <span style={{ fontWeight: 700, fontSize: 14, color: '#0d1b2a' }}>Deliveries by staff</span>
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            {staffReport.map(s => (
              <div key={s.name} onClick={() => setStaffModal(s)} title={`See every delivery ${s.name} has handled`}
                style={{ display: 'flex', alignItems: 'center', gap: 12, background: '#faf9f6', border: '1px solid #f0eee8', borderRadius: 12, padding: '10px 16px', cursor: 'pointer', transition: 'box-shadow .15s' }}
                onMouseEnter={e => { e.currentTarget.style.boxShadow = '0 4px 14px rgba(0,0,0,0.07)' }}
                onMouseLeave={e => { e.currentTarget.style.boxShadow = 'none' }}>
                <div style={{ width: 34, height: 34, borderRadius: '50%', background: 'linear-gradient(135deg,#FFA500,#ff8c00)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 14 }}>
                  {s.name.charAt(0).toUpperCase()}
                </div>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13, color: '#0d1b2a' }}>{s.name}</div>
                  <div style={{ fontSize: 11.5, color: '#888' }}>
                    <span style={{ color: '#1D9E75', fontWeight: 600 }}>{s.delivered} delivered</span> · {s.total} assigned
                    {s.pending > 0 && <span style={{ color: '#b8740a', fontWeight: 600 }}> · {s.pending} open</span>}
                  </div>
                </div>
                <ChevronRight size={15} color="#ccc" />
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: 1, minWidth: 220, maxWidth: 320 }}>
            <Search size={14} color="#bbb" style={{ position: 'absolute', left: 11, top: 10 }} />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search orders, customers, @insta…"
              style={{ width: '100%', padding: '8px 12px 8px 32px', border: '1px solid #ddd', borderRadius: 8, fontSize: 13, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }} />
          </div>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
            <div className="dlv-pill">
              {FILTERS.map(([id, label]) => (
                <button key={id} className="dlv-fbtn" onClick={() => setFilter(id)} style={{
                  background: filter === id ? '#FFA500' : '#f3f1ec', color: filter === id ? '#fff' : '#777',
                  boxShadow: filter === id ? '0 3px 10px rgba(255,165,0,0.28)' : 'none',
                }}>{label}</button>
              ))}
            </div>
            <div className="dlv-pill" style={{ background: '#f3f1ec', borderRadius: 99, padding: 3 }}>
              {[['list', List], ['cards', LayoutGrid]].map(([id, Icon]) => (
                <button key={id} className="dlv-fbtn" onClick={() => setView(id)} style={{
                  background: view === id ? '#0d1b2a' : 'transparent', color: view === id ? '#fff' : '#888',
                  padding: '7px 12px', display: 'flex', alignItems: 'center', gap: 5,
                }}><Icon size={14} /></button>
              ))}
            </div>
          </div>
        </div>

        {loading ? <Spinner /> : filtered.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '46px 0', color: '#c4c4c4' }}>
            <div style={{ width: 58, height: 58, borderRadius: 16, background: 'linear-gradient(135deg,#fff3df,#ffe9c7)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 14 }}>
              <Truck size={26} color="#FFA500" />
            </div>
            <div style={{ fontWeight: 600, color: '#999' }}>No orders to show.</div>
          </div>
        ) : view === 'cards' ? (
          <div className="dlv-cards">
            {filtered.map(o => {
              const photo = productPhoto(o)
              const insta = customerInsta(o)
              return (
                <div key={o.id} className="dlv-card">
                  <div className="dlv-photo">
                    {photo ? <img src={photo} alt={o.product_name} /> : <Package size={56} color="#d8d4c8" />}
                  </div>
                  <div className="dlv-cardbody">
                    <div>
                      <div className="dlv-cust" style={{ fontSize: 19, fontWeight: 700, color: '#0d1b2a' }}>{customerName(o)}</div>
                      {insta && <div style={{ display: 'flex', alignItems: 'center', gap: 5, color: '#C13584', fontSize: 13, marginTop: 2 }}><Instagram size={13} /> @{insta.replace(/^@/, '')}</div>}
                      {BoatNote({ o })}
                    </div>
                    <div style={{ fontSize: 14, color: '#555', fontWeight: 600 }}>{o.product_name} × {o.qty}</div>
                    {chargesFor(o).map(c => (
                      <div key={c.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, alignSelf: 'flex-start', fontSize: 11.5, fontWeight: 600, color: '#8a6d1b', background: '#FFF8E1', border: '1px solid #FAEEDA', borderRadius: 99, padding: '3px 10px' }}>
                        {chargeKind(c).icon} {chargeKind(c).label} · MVR {netOf(c).toFixed(2)}
                      </div>
                    ))}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 12, color: '#aaa', fontFamily: 'monospace' }}>{o.invoice_number || '—'}</span>
                      <StatusBadge status={o.status} />
                      {isPickup(o) && <span style={{ fontSize: 11, fontWeight: 700, color: '#2c7a54', background: '#e8f7ee', padding: '3px 10px', borderRadius: 99 }}>🏬 Pickup</span>}
                    </div>
                    <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 4 }}>
                      <label style={{ fontSize: 11, color: '#999', fontWeight: 600 }}>
                        <span style={{ display: 'block', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Delivery staff</span>
                        {StaffInput({ o, width: 180 })}
                      </label>
                      <label style={{ fontSize: 11, color: '#999', fontWeight: 600 }}>
                        <span style={{ display: 'block', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Delivery date</span>
                        {DateInput({ o, width: 170 })}
                      </label>
                      <label style={{ fontSize: 11, color: '#999', fontWeight: 600 }}>
                        <span style={{ display: 'block', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Delivery time</span>
                        {TimeInput({ o, width: 130 })}
                      </label>
                    </div>
                    <div><SaveBtn o={o} /></div>
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 760 }}>
              <thead>
                <tr>
                  {['Order', 'Customer', 'Status', 'Delivery staff', 'Delivery date', 'Delivery time', ''].map(h => (
                    <th key={h} style={{ textAlign: 'left', padding: '8px 12px', fontSize: 10, color: '#bbb', borderBottom: '2px solid #f0f0f0', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.6px', whiteSpace: 'nowrap' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map(o => {
                  const insta = customerInsta(o)
                  return (
                    <tr key={o.id} className="dlv-row" style={{ borderBottom: '1px solid #f5f5f5' }}>
                      <td style={{ padding: '10px 12px' }}>
                        <div style={{ fontWeight: 600, color: '#0d1b2a' }}>{o.product_name} × {o.qty}</div>
                        <div style={{ fontSize: 11, color: '#aaa', fontFamily: 'monospace' }}>{o.invoice_number || '—'}</div>
                        {chargesFor(o).map(c => (
                          <div key={c.id} style={{ fontSize: 11, color: '#8a6d1b', marginTop: 2 }}>
                            {chargeKind(c).icon} {chargeKind(c).label} · MVR {netOf(c).toFixed(2)}
                          </div>
                        ))}
                      </td>
                      <td style={{ padding: '10px 12px' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: '#555' }}><User size={13} /> {customerName(o)}</div>
                        {insta && <div style={{ display: 'flex', alignItems: 'center', gap: 4, color: '#C13584', fontSize: 11.5, marginTop: 2 }}><Instagram size={11} /> @{insta.replace(/^@/, '')}</div>}
                        {BoatNote({ o })}
                      </td>
                      <td style={{ padding: '10px 12px' }}><StatusBadge status={o.status} /></td>
                      <td style={{ padding: '10px 12px' }}>{StaffInput({ o })}</td>
                      <td style={{ padding: '10px 12px' }}>{DateInput({ o })}</td>
                      <td style={{ padding: '10px 12px' }}>{TimeInput({ o })}</td>
                      <td style={{ padding: '10px 12px', width: 80 }}>
                        <SaveBtn o={o} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* One person's whole delivery history, day by day */}
      {staffModal && (
        <div onClick={() => setStaffModal(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(13,27,42,0.45)', zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div onClick={e => e.stopPropagation()}
            style={{ background: '#fff', borderRadius: 16, width: 'min(760px, 100%)', maxHeight: '88vh', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(0,0,0,0.25)' }}>
            <div style={{ padding: '18px 22px', borderBottom: '1px solid #f0f0f0', display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ width: 40, height: 40, borderRadius: '50%', background: 'linear-gradient(135deg,#FFA500,#ff8c00)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 16 }}>
                {staffModal.name.charAt(0).toUpperCase()}
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 16, fontWeight: 800, color: '#0d1b2a' }}>{staffModal.name}</div>
                <div style={{ fontSize: 12, color: '#999', marginTop: 2 }}>
                  {staffModal.total} deliveries · <span style={{ color: '#1D9E75', fontWeight: 600 }}>{staffModal.delivered} completed</span>
                  {staffModal.pending > 0 && <span style={{ color: '#b8740a', fontWeight: 600 }}> · {staffModal.pending} still open</span>}
                </div>
              </div>
              <button onClick={() => setStaffModal(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 5 }}><X size={18} color="#bbb" /></button>
            </div>

            <div style={{ overflowY: 'auto', padding: '14px 22px 20px' }}>
              {staffDays(staffModal).map(d => (
                <div key={d.day} style={{ marginBottom: 16 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 7 }}>
                    <span style={{ fontSize: 11, fontWeight: 800, color: '#8a8378', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                      {d.day === 'No date' ? 'No date set' : d.day}
                    </span>
                    <span style={{ flex: 1, height: 1, background: '#f2f0ec' }} />
                    <span style={{ fontSize: 11, color: '#bbb' }}>{d.drops} drop{d.drops > 1 ? 's' : ''} · {d.delivered} done</span>
                  </div>
                  {d.rows.map(o => (
                    <div key={o.id} style={{ display: 'flex', alignItems: 'center', gap: 10, border: '1px solid #f2f2f2', borderRadius: 9, padding: '9px 12px', marginBottom: 6, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 12.5, fontWeight: 600, color: '#0d1b2a', flex: '1 1 160px', minWidth: 0 }}>
                        {o.customer_name || 'Walk-in'}
                        {o.invoice_number && <span style={{ color: '#c4bcb0', fontWeight: 400 }}> · {o.invoice_number}</span>}
                      </span>
                      <span style={{ fontSize: 11.5, color: '#999', flex: '1 1 130px', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {o.product_name}{o.qty > 1 ? ` ×${o.qty}` : ''}
                      </span>
                      <span style={{ fontSize: 12.5, fontWeight: 700, color: '#0d1b2a', whiteSpace: 'nowrap' }}>
                        MVR {netOf(o).toFixed(2)}
                      </span>
                      <StatusBadge status={o.status} />
                    </div>
                  ))}
                </div>
              ))}
              {staffDays(staffModal).length === 0 && (
                <div style={{ textAlign: 'center', color: '#bbb', fontSize: 13, padding: '30px 0' }}>Nothing recorded yet.</div>
              )}
            </div>
          </div>
        </div>
      )}

      <Toasts toasts={toast.toasts} />
    </div>
  )
}
