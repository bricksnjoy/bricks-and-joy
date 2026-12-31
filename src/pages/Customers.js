import React, { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { hasNumber, NUMBER_NEEDED } from '../lib/contactNumber'
import { logAudit } from '../lib/audit'
import { startView } from '../lib/openPage'
import { PageHeader, Button, Input, Modal, Spinner, FormRow, useToast, Toasts, StatusBadge } from '../components/UI'
import { Plus, Trash2, Edit2, Printer, MessageSquare, Sparkles, Search, Download, ChevronRight, ChevronDown, Phone, Mail, Instagram, MapPin, Cake, Truck, Ship, FileText, Users, X } from 'lucide-react'
import { TIERS, AT_RISK_DAYS } from '../lib/loyalty'
import { buildCustomers, PAY } from '../lib/invoices'
import { printReceipt } from '../lib/receipt'
import { sendSMS } from '../lib/sms'
import { getSettings } from '../lib/settings'
import { localToday } from '../lib/dates'
import { grossOf, discountOf } from '../lib/money'

const EMPTY = { name: '', email: '', instagram: '', phone: '', address: '', landmark: '', notes: '', dob: '', news_opt_in: false, admin_label: false }

// One of us, not a customer: shown as Admin in place of a loyalty level
const ADMIN = { key: 'admin', label: 'Admin', color: '#2337a8', perk: 'One of us, not a customer' }

const STEP = 60     // rows shown before "Show more"

const mvr = n => 'MVR ' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(Number(n || 0)) ? 0 : 2, maximumFractionDigits: 2 })
const day = d => d ? new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''
const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
const isPdf = url => /\.pdf($|\?)/i.test(url)

function Pill({ color, children }) {
  return <span className="cu-pill" style={{ background: color + '17', color }}>{children}</span>
}
function Level({ tier, waiting }) {
  return <span className="cu-level" style={{ color: tier.key === 'prospect' ? '#767c86' : '#0d1b2a' }}><i style={{ background: tier.color }} />{tier.key !== 'prospect' ? tier.label : waiting ? 'First order open' : 'No orders yet'}</span>
}
const payPill = inv => {
  if (inv.status === 'cancelled') return <Pill color="#767c86">Cancelled</Pill>
  const p = PAY[inv.payment_status] || PAY.unpaid
  return <Pill color={p.color}>{p.label}</Pill>
}

export default function Customers() {
  const [customers, setCustomers] = useState([])
  const [orders, setOrders] = useState([])
  const [loading, setLoading] = useState(true)
  const [modal, setModal] = useState(null)
  const [openId, setOpenId] = useState(null)          // the customer being looked at
  const [openInv, setOpenInv] = useState({})          // which of their invoices are unfolded
  const [viewExtra, setViewExtra] = useState(null)    // saved addresses and slips, read when a customer is opened
  const [slipView, setSlipView] = useState(null)
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [show, setShow] = useState(() => ({ unpaid: 'owes', partial: 'owes', paid: 'paid', atrisk: 'quiet' })[startView('customers', 'all')] || 'all')
  const [level, setLevel] = useState('all')
  const [limit, setLimit] = useState(STEP)
  const [rewardModal, setRewardModal] = useState(null) // { customer, profile }
  const [rewardMsg, setRewardMsg] = useState('')
  const [sendingReward, setSendingReward] = useState(false)
  const toast = useToast()

  useEffect(() => { load() }, [])
  useEffect(() => { setLimit(STEP) }, [search, show, level])

  async function load() {
    setLoading(true)
    // Named columns, to leave behind the transfer slip: on older orders it holds
    // the whole picture inline. The slips are read when a customer is opened.
    // Naming a column this database doesn't have refuses the whole query, which
    // would read as nobody having ordered, so then everything is asked for.
    const SLIM = 'id, customer_id, customer_name, product_id, order_date, status, payment_status, payment_method, channel, product_name, qty, unit_price, total_price, discount, invoice_number, delivery_person, notes, transfer_reference, transfer_payer, transfer_amount, transfer_date, transfer_time, paid_at, created_at'
    const loadOrders = async () => {
      const slim = await supabase.from('orders').select(SLIM).order('created_at', { ascending: false })
      if (!slim.error) return slim
      return supabase.from('orders').select('*').order('created_at', { ascending: false })
    }
    const [c, o] = await Promise.all([
      supabase.from('customers').select('*').order('created_at', { ascending: false }),
      loadOrders(),
    ])
    if (c.error || o.error) toast.error('Could not load everything. Please refresh the page.')
    setCustomers(c.data || [])
    setOrders(o.data || [])
    setLoading(false)
  }

  const all = useMemo(() => buildCustomers(customers, orders).map(r => r.customer.admin_label
    ? { ...r, loyalty: { ...r.loyalty, tier: ADMIN, atRisk: false, isRepeat: false } } : r), [customers, orders])

  const viewed = openId ? all.find(r => r.id === openId) : null

  // What the list leaves out: the slip pictures, and a shop account's own saved
  // addresses (Malé area, or an island and its boat) and where they live
  useEffect(() => {
    setViewExtra(null)
    if (!viewed) return
    let live = true
    const ids = viewed.invoices.flatMap(i => i.items.map(o => o.id))
    const none = Promise.resolve({ data: null })
    Promise.all([
      viewed.saved ? supabase.from('customer_addresses').select('*').eq('user_id', viewed.id).order('is_default', { ascending: false }) : none,
      viewed.saved ? supabase.from('customer_profiles').select('region').eq('id', viewed.id).maybeSingle() : none,
      ids.length ? supabase.from('orders').select('id, transfer_slip_url').in('id', ids) : none,
    ]).then(([a, p, s]) => {
      if (live) setViewExtra({ addresses: a.data || [], region: p.data?.region || null, slips: Object.fromEntries((s.data || []).filter(o => o.transfer_slip_url).map(o => [o.id, o.transfer_slip_url])) })
    })
    return () => { live = false }
  }, [openId])

  // Esc closes whatever is on top
  useEffect(() => {
    const onKey = e => {
      if (e.key !== 'Escape') return
      if (slipView) setSlipView(null)
      else if (rewardModal) setRewardModal(null)
      else if (openId && !modal) setOpenId(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [slipView, rewardModal, openId, modal])

  const f = k => e => setForm(p => ({ ...p, [k]: e.target.value }))

  function openView(r, inv = r.invoices[0]) {
    setOpenInv(inv ? { [inv.key]: true } : {})
    setOpenId(r.id)
  }
  function openAdd() { setForm(EMPTY); setModal('add') }
  function openEdit(c) { setForm(c); setModal('edit') }

  async function save() {
    if (!form.name) return
    // Older customers without a number can still be edited, but one cannot be removed
    if ((modal === 'add' || customers.find(c => c.id === form.id)?.phone) && !hasNumber(form.phone)) { toast.error(NUMBER_NEEDED); return }
    setSaving(true)
    const payload = { ...form, dob: form.dob || null, news_opt_in: !!form.news_opt_in, admin_label: !!form.admin_label }
    const run = () => modal === 'add'
      ? supabase.from('customers').insert(payload).select().single()
      : supabase.from('customers').update(payload).eq('id', form.id).select().single()
    let { data, error } = await run()
    // Drop any columns the database doesn't have yet (e.g. instagram, landmark) and retry
    while (error && /column .* does not exist|could not find/i.test(error.message || '')) {
      const m = (error.message || '').match(/'([a-z_]+)' column/i) || (error.message || '').match(/column "?([a-z_]+)"?/i)
      const col = m && m[1]
      if (!col || !(col in payload)) break
      delete payload[col]
      const retry = await run(); data = retry.data; error = retry.error
    }
    setSaving(false)
    if (error) { toast.error('Failed to save: ' + error.message); return }
    logAudit(modal === 'add' ? 'create' : 'update', 'customer', form.name, null)
    toast.success(modal === 'add' ? 'Customer added!' : 'Updated!')
    setModal(null)
    // Put the change straight into the list. Reloading here meant fetching every
    // order in the shop again just to show one new name, which is what made
    // saving feel slow.
    const saved = data || { ...payload, id: form.id }
    setCustomers(prev => modal === 'add'
      ? [saved, ...prev]
      : prev.map(c => (c.id === saved.id ? { ...c, ...saved } : c)))
  }

  async function del(r) {
    const kept = r.invoices.length ? ` ${r.invoices.length === 1 ? 'Their invoice stays' : `Their ${r.invoices.length} invoices stay`} in your records under the same name.` : ''
    if (!window.confirm(`Delete ${r.customer.name}?${kept}`)) return
    const { error } = await supabase.from('customers').delete().eq('id', r.id)
    if (error) { toast.error('Could not delete this customer'); return }
    logAudit('delete', 'customer', r.customer.name || r.id, null)
    setOpenId(null)
    toast.success('Deleted'); load()
  }

  function openReward(customer, profile) {
    const t = profile.tier
    const footer = getSettings().smsFooter || "— Brick's & Joy"
    const first = (customer.name || 'there').split(' ')[0]
    let msg
    if (profile.atRisk) msg = `Hi ${first}! We miss you at Brick's & Joy 🧱 It's been a while — here's 10% off your next order to welcome you back. ${footer}`
    else if (t.key === 'vip') msg = `Hi ${first}! As one of our top customers 👑 you get early access to new sets + an exclusive bundle deal. Thank you for your loyalty! ${footer}`
    else if (t.key === 'loyal') msg = `Hi ${first}! Thanks for being a loyal customer ⭐ Here's a special discount on your next order as our thank-you. ${footer}`
    else if (t.key === 'returning') msg = `Hi ${first}! Thanks for coming back 🔁 Order one more and get a little something extra on us. ${footer}`
    else msg = `Hi ${first}! Thanks for your order 🌱 We'd love to see you again — here's a treat for your next purchase. ${footer}`
    setRewardMsg(msg)
    setRewardModal({ customer, profile })
  }

  async function sendReward() {
    if (!rewardModal?.customer?.phone) { toast.error('No phone number on file'); return }
    if (!rewardMsg.trim()) { toast.error('Message is empty'); return }
    setSendingReward(true)
    try {
      await sendSMS(rewardModal.customer.phone, rewardMsg)
      toast.success('Offer sent!')
      setRewardModal(null)
    } catch (e) {
      toast.error('SMS failed: ' + e.message)
    }
    setSendingReward(false)
  }

  // ── what the list shows ────────────────────────────────────────────────────
  const q = search.trim().toLowerCase()
  const invoiceHit = inv => inv.invoice_number.toLowerCase().includes(q) || (inv.order_date || '').includes(q) ||
    day(inv.order_date).toLowerCase().includes(q) || inv.items.some(o => (o.product_name || '').toLowerCase().includes(q))
  const customerHit = c => [c.name, c.email, c.phone, c.instagram].some(v => (v || '').toLowerCase().includes(q))

  const SHOW = {
    all: () => true,
    owes: r => r.owed > 0,
    paid: r => r.owed === 0 && r.paid > 0,
    quiet: r => r.loyalty.atRisk,
  }
  const people = all.filter(r => r.saved && !r.customer.admin_label)
  const tally = key => all.filter(SHOW[key]).length
  const collected = all.reduce((s, r) => s + r.paid, 0)
  const owed = all.reduce((s, r) => s + r.owed, 0)
  const invoices = all.flatMap(r => r.invoices)
  const owing = invoices.filter(i => i.owed > 0).length
  const quiet = tally('quiet')
  const repeat = people.filter(r => r.loyalty.isRepeat).length

  const filtered = all.filter(r => SHOW[show](r) && (level === 'all' || (r.saved && r.loyalty.tier.key === level)))
    .map(r => {
      // The invoice named on the row is the one looked for, else the newest
      const found = q ? r.invoices.find(invoiceHit) : null
      if (q && !found && !customerHit(r.customer)) return null
      return { ...r, shown: found || (show === 'owes' && r.invoices.find(i => i.owed > 0)) || r.invoices[0] }
    }).filter(Boolean)

  const levels = [...TIERS, ...(customers.some(c => c.admin_label) ? [ADMIN] : [])]
    .map(t => ({ ...t, n: all.filter(r => r.saved && r.loyalty.tier.key === t.key).length }))

  // Just the invoices behind what is on screen
  function downloadCSV() {
    const wanted = inv => show === 'owes' ? inv.owed > 0 : show === 'paid' ? inv.paid > 0 : true
    const list = filtered.flatMap(r => (q && !customerHit(r.customer) ? r.invoices.filter(invoiceHit) : r.invoices).filter(wanted).map(inv => [r, inv]))
      .sort(([, a], [, b]) => String(b.order_date || '').localeCompare(String(a.order_date || '')))
    const rows = [
      ['Invoice #', 'Customer', 'Date', 'Items', 'Total', 'Payment Status', 'Method', 'Reference', 'Channel'],
      ...list.map(([r, inv]) => [inv.invoice_number, r.customer.name, inv.order_date, inv.items.map(it => `${it.product_name} ×${it.qty}`).join('; '),
        inv.total.toFixed(2), inv.status === 'cancelled' ? 'cancelled' : inv.payment_status, inv.payment_method, inv.transfer_reference, inv.channel]),
    ]
    // A name starting with = or @ would be run as a formula by Excel
    const cell = v => `"${String(v ?? '').replace(/^([=+@-])/, "'$1").replace(/"/g, '""')}"`
    const url = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(cell).join(',')).join('\n')], { type: 'text/csv' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `invoices-${localToday()}.csv`
    a.click()
    URL.revokeObjectURL(url)
    toast.success(`${count(list.length, 'invoice')} exported`)
  }

  const cards = [
    { label: 'Customers', value: people.length, sub: `${repeat} came back to buy again`, on: show === 'all', go: () => { setShow('all'); setLevel('all') } },
    { label: 'Paid', value: mvr(collected), sub: `from ${count(invoices.filter(i => i.paid > 0).length, 'invoice')}`, on: show === 'paid', go: () => setShow('paid') },
    { label: 'Still owed', value: mvr(owed), sub: owing ? `on ${count(owing, 'invoice')}` : 'everyone has paid', color: owed > 0 ? '#c62828' : undefined, on: show === 'owes', go: () => setShow('owes') },
    { label: 'Gone quiet', value: quiet, sub: `repeat buyers, ${AT_RISK_DAYS}+ days`, on: show === 'quiet', go: () => setShow('quiet') },
  ]

  return (
    <div className="cu">
      <style>{CSS}</style>
      <PageHeader title="Customers & Invoices" subtitle="Everyone who bought from you, and what they paid"
        action={<div className="cu-head-btns">
          <Button variant="ghost" onClick={downloadCSV} style={{ background: '#fff' }}><Download size={14} /> Export CSV</Button>
          <Button onClick={openAdd}><Plus size={15} /> Add customer</Button>
        </div>} />

      {loading ? <Spinner /> : <>
        <div className="cu-cards">
          {cards.map(c => (
            <button key={c.label} type="button" className={`cu-card${c.on ? ' on' : ''}`} aria-pressed={c.on} onClick={c.go}>
              <span>{c.label}</span>
              <b style={{ color: c.color }}>{c.value}</b>
              <small>{c.sub}</small>
            </button>
          ))}
        </div>

        <div className="cu-list">
          <div className="cu-tools">
            <label className="cu-search">
              <Search size={15} color="#8a909a" />
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, phone, invoice or toy" aria-label="Search customers and invoices" />
              {search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search"><X size={14} /></button>}
            </label>
            <div className="cu-tabs">
              {[['all', 'All'], ['owes', 'Owes money'], ['paid', 'Paid'], ['quiet', 'Gone quiet']].map(([k, label]) => (
                <button key={k} type="button" className={show === k ? 'on' : ''} aria-pressed={show === k} onClick={() => setShow(k)}>{label} <span>{tally(k)}</span></button>
              ))}
            </div>
            <select value={level} onChange={e => setLevel(e.target.value)} aria-label="Customer level">
              <option value="all">Every level</option>
              {levels.map(t => <option key={t.key} value={t.key}>{t.key === 'prospect' ? 'Nothing delivered yet' : t.label} ({t.n})</option>)}
            </select>
          </div>

          {filtered.length === 0 ? (
            <div className="cu-empty"><Users size={24} /><div>{all.length ? 'Nobody matches that.' : 'No customers yet.'}</div>
              {(q || show !== 'all' || level !== 'all') && <Button variant="ghost" size="sm" onClick={() => { setSearch(''); setShow('all'); setLevel('all') }}>Show everyone</Button>}
            </div>
          ) : <>
            <div className="cu-row cu-cols" aria-hidden="true"><span>Customer</span><span>Level</span><span>Invoice</span><span>Date</span><span className="r">Total paid</span><span className="r">Payment</span><span /></div>
            {filtered.slice(0, limit).map(r => {
              const c = r.customer, inv = r.shown
              return (
                <button key={r.id} type="button" className="cu-row" onClick={() => openView(r, inv)}>
                  <span className="cu-who">
                    <span className="cu-av" aria-hidden="true">{(c.name || '?').trim().charAt(0).toUpperCase()}</span>
                    <span className="cu-name"><b>{c.name}</b><small>{c.phone || c.email || (r.saved ? 'No phone number' : 'Not in your customer list')}</small></span>
                  </span>
                  <span className="cu-lv">{r.saved && <Level tier={r.loyalty.tier} waiting={r.invoices.some(i => i.status !== 'cancelled')} />}</span>
                  <span className="cu-inv">{inv ? <><span>{inv.invoice_number || 'No number'}</span>{r.invoices.length > 1 && <small>+{r.invoices.length - 1} more</small>}</> : ''}</span>
                  <span className="cu-date">{day(inv?.order_date)}</span>
                  <span className="cu-sum">{r.invoices.length ? mvr(r.paid) : ''}</span>
                  <span className="cu-pay">{r.owed > 0 ? <Pill color="#c62828">Owes {mvr(r.owed)}</Pill> : r.invoices.length ? payPill(r.paid > 0 ? { payment_status: 'paid' } : inv) : null}</span>
                  <ChevronRight className="cu-go" size={16} />
                </button>
              )
            })}
            {filtered.length > limit && <div className="cu-more"><Button variant="ghost" onClick={() => setLimit(l => l + STEP)}>Show more ({filtered.length - limit} left)</Button></div>}
          </>}
        </div>
      </>}

      {viewed && (
        <CustomerView key={viewed.id} r={viewed} extra={viewExtra} openInv={openInv}
          toggle={key => setOpenInv(p => ({ ...p, [key]: !p[key] }))}
          twins={viewed.sameAs.map(id => all.find(x => x.id === id)).filter(Boolean)} openTwin={openView}
          onClose={() => setOpenId(null)} onSlip={setSlipView}
          onEdit={() => openEdit(viewed.customer)} onDelete={() => del(viewed)} onOffer={() => openReward(viewed.customer, viewed.loyalty)} />
      )}

      {modal && (
        <Modal title={modal === 'add' ? 'Add customer' : 'Edit customer'} onClose={() => setModal(null)}>
          <FormRow>
            <Input label="Name *" value={form.name} onChange={f('name')} placeholder="Customer or store name" style={{ gridColumn: 'span 2' }} />
          </FormRow>
          <FormRow>
            <Input label="Email" value={form.email} onChange={f('email')} placeholder="email@example.com" />
            <Input label="Contact number *" inputMode="tel" value={form.phone} onChange={f('phone')} placeholder="7-digit (960 added automatically)" />
          </FormRow>
          <FormRow>
            <Input label="Instagram username" value={form.instagram} onChange={f('instagram')} placeholder="@username" />
            <Input label="Date of birth" type="date" value={form.dob ? String(form.dob).slice(0, 10) : ''} onChange={f('dob')} />
          </FormRow>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, marginBottom: 12, cursor: 'pointer' }}>
            <input type="checkbox" checked={!!form.news_opt_in} onChange={e => setForm(p => ({ ...p, news_opt_in: e.target.checked }))} /> Receives news and offers
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, marginBottom: 12, cursor: 'pointer' }}>
            <input type="checkbox" checked={!!form.admin_label} onChange={e => setForm(p => ({ ...p, admin_label: e.target.checked }))} /> Admin (one of us, not a customer)
          </label>
          <Input label="Address" value={form.address} onChange={f('address')} placeholder="Street, City" style={{ marginBottom: 12 }} />
          <Input label="Landmark" value={form.landmark} onChange={f('landmark')} placeholder="e.g. near Sifco (optional)" style={{ marginBottom: 12 }} />
          <div style={{ marginBottom: 16 }}>
            <label style={{ fontSize: 12, color: '#666', fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.4px', display: 'block', marginBottom: 4 }}>Notes</label>
            <textarea value={form.notes} onChange={f('notes')} placeholder="Any notes about this customer…"
              style={{ width: '100%', padding: '9px 12px', border: '1px solid #ddd', borderRadius: 8, fontSize: 13, fontFamily: 'inherit', resize: 'vertical', minHeight: 70, boxSizing: 'border-box', outline: 'none' }} />
          </div>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <Button variant="ghost" onClick={() => setModal(null)}>Cancel</Button>
            <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : modal === 'add' ? 'Add customer' : 'Save changes'}</Button>
          </div>
        </Modal>
      )}
      {/* Reward / win-back SMS modal */}
      {rewardModal && (
        <Modal title={`${rewardModal.profile.atRisk ? 'Win back' : 'Offer for'} ${rewardModal.customer.name}`} onClose={() => setRewardModal(null)} width={480}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: '#f8f7f4', borderRadius: 10, padding: '12px 14px', marginBottom: 16, flexWrap: 'wrap' }}>
            <Level tier={rewardModal.profile.tier} />
            <span style={{ fontSize: 12.5, color: '#666' }}>
              {rewardModal.profile.deliveredCount} delivered · MVR {rewardModal.profile.totalSpent.toFixed(0)} spent
              {rewardModal.profile.lastOrder && ` · last ${rewardModal.profile.lastOrder}`}
            </span>
          </div>
          <Input label="Send to" value={rewardModal.customer.phone || ''} disabled style={{ marginBottom: 12 }} />
          <div style={{ marginBottom: 14 }}>
            <label style={{ fontSize: 12, color: '#666', fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.4px', display: 'block', marginBottom: 5 }}>Message (editable)</label>
            <textarea value={rewardMsg} onChange={e => setRewardMsg(e.target.value)}
              style={{ width: '100%', padding: '9px 12px', border: '1px solid #ddd', borderRadius: 8, fontSize: 13, fontFamily: 'inherit', resize: 'vertical', minHeight: 100, boxSizing: 'border-box', outline: 'none' }} />
            <div style={{ fontSize: 11, color: '#aaa', marginTop: 4 }}>{rewardMsg.length} characters · ~{Math.max(1, Math.ceil(rewardMsg.length / 160))} SMS</div>
          </div>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <Button variant="ghost" onClick={() => setRewardModal(null)}>Cancel</Button>
            <Button onClick={sendReward} disabled={sendingReward}><MessageSquare size={13} /> {sendingReward ? 'Sending…' : 'Send SMS'}</Button>
          </div>
        </Modal>
      )}

      {slipView && (
        <div className="cu-slip" onClick={() => setSlipView(null)}>
          <img src={slipView} alt="Payment slip" />
          <a href={slipView} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>Open full size</a>
        </div>
      )}

      <Toasts toasts={toast.toasts} />
    </div>
  )
}

// One customer: how to reach them, what they paid, and every invoice
function CustomerView({ r, extra, openInv, toggle, twins, openTwin, onClose, onSlip, onEdit, onDelete, onOffer }) {
  const { customer: c, loyalty, invoices } = r
  const delivered = invoices.filter(i => i.status === 'delivered').length
  const canOffer = r.saved && c.phone && !['prospect', 'admin'].includes(loyalty.tier.key)
  return (
    <Modal stickyHead width={720} onClose={onClose}
      title={<span className="cu-title">{c.name}{r.saved && <Level tier={loyalty.tier} waiting={invoices.some(i => i.status !== 'cancelled')} />}</span>}
      subtitle={r.saved ? loyalty.tier.perk : 'Not in your customer list. These invoices only have the name on them.'}>
      {(c.phone || c.email || c.instagram || c.address || c.dob || (extra?.region && extra.region !== 'Maldives')) && (
        <div className="cu-contact">
          {c.phone && <a href={`tel:${c.phone}`}><Phone size={14} />{c.phone}</a>}
          {c.email && <a href={`mailto:${c.email}`}><Mail size={14} />{c.email}</a>}
          {c.instagram && <span><Instagram size={14} />{c.instagram}</span>}
          {c.address && <span><MapPin size={14} />{c.address}{c.landmark ? `, ${c.landmark}` : ''}</span>}
          {c.dob && <span><Cake size={14} />{day(c.dob)}</span>}
          {extra?.region && extra.region !== 'Maldives' && <span><MapPin size={14} />Lives in {extra.region}</span>}
          {c.news_opt_in && <span className="cu-dim">Gets news and offers</span>}
        </div>
      )}

      {twins.length > 0 && (
        <div className="cu-note">
          <span>This phone number is saved more than once.</span>
          {twins.map(t => <button key={t.id} type="button" onClick={() => openTwin(t)}>Open {t.customer.name} ({count(t.invoices.length, 'invoice')})</button>)}
        </div>
      )}
      {loyalty.atRisk && <div className="cu-note"><span>Hasn’t ordered for {loyalty.daysSinceLast} days. An offer may bring them back.</span></div>}

      <div className="cu-facts">
        <div><span>Orders</span><b>{invoices.length}</b><small>{delivered} delivered</small></div>
        <div><span>Total paid</span><b>{mvr(r.paid)}</b></div>
        <div><span>Still owes</span><b style={{ color: r.owed > 0 ? '#c62828' : undefined }}>{r.owed > 0 ? mvr(r.owed) : 'Nothing'}</b></div>
      </div>

      <h3>{invoices.length === 1 ? 'Invoice' : 'Invoices'}</h3>
      {invoices.length === 0 && <p className="cu-dim">No orders yet.</p>}
      {invoices.map(inv => (
        <InvoiceCard key={inv.key} inv={inv} open={!!openInv[inv.key]} toggle={() => toggle(inv.key)}
          slip={inv.transfer_slip_url || inv.items.map(o => extra?.slips?.[o.id]).find(Boolean)} onSlip={onSlip}
          onPrint={() => printReceipt(inv, c)} />
      ))}

      {extra?.addresses?.length > 0 && <>
        <h3>Saved addresses</h3>
        {extra.addresses.map(a => (
          <div key={a.id} className="cu-addr">
            <b>{a.island || a.label}</b>{a.is_default && <Pill color="#b8740a">Main</Pill>}{a.kind === 'island' && <Pill color="#2337a8">By boat</Pill>}
            <div>{a.address}{a.landmark ? `, ${a.landmark}` : ''}</div>
            {a.kind === 'island' && <div className="cu-dim"><Ship size={13} /> {a.boat_name ? `${a.boat_name}, ${a.boat_phone}, leaves from ${a.boat_spot}` : 'No boat details yet'}</div>}
          </div>
        ))}
      </>}
      {c.notes && <><h3>Notes</h3><p className="cu-notes">{c.notes}</p></>}

      {r.saved && (
        <div className="cu-foot">
          <Button variant="ghost" onClick={onDelete} style={{ color: '#c0392b' }}><Trash2 size={13} /> Delete</Button>
          <span />
          <Button variant="ghost" onClick={onEdit}><Edit2 size={13} /> Edit</Button>
          {canOffer && <Button onClick={onOffer}><Sparkles size={13} /> {loyalty.atRisk ? 'Win them back' : 'Send offer'}</Button>}
        </div>
      )}
    </Modal>
  )
}

function InvoiceCard({ inv, open, toggle, slip, onSlip, onPrint }) {
  const discount = inv.items.reduce((s, o) => s + discountOf(o), 0)
  const transfer = [
    inv.transfer_payer && ['From', inv.transfer_payer],
    inv.transfer_amount != null && ['Amount', mvr(inv.transfer_amount)],
    inv.transfer_date && ['Date', `${day(inv.transfer_date)}${inv.transfer_time ? `, ${inv.transfer_time}` : ''}`],
    inv.transfer_reference && ['Reference', inv.transfer_reference],
  ].filter(Boolean)
  const gap = inv.transfer_amount != null ? Number(inv.transfer_amount) - inv.total : 0
  return (
    <div className="cu-bill">
      <button type="button" className="cu-bill-head" aria-expanded={open} onClick={toggle}>
        <span className="cu-bill-id"><b>{inv.invoice_number || 'No number'}</b><small>{[day(inv.order_date), inv.channel].filter(Boolean).join(' · ')}</small></span>
        <span className="cu-bill-state">{inv.status !== 'cancelled' && <StatusBadge status={inv.status} />}{payPill(inv)}</span>
        <b className="cu-bill-total">{mvr(inv.total)}</b>
        <ChevronDown size={16} className={open ? 'up' : ''} />
      </button>
      {open && (
        <div className="cu-bill-body">
          {inv.items.map(o => (
            <div key={o.id} className="cu-line">
              <span>{o.product_name}{Number(o.qty) > 1 && <small> {o.qty} × {mvr(o.unit_price)}</small>}</span>
              <span>{mvr(grossOf(o))}</span>
            </div>
          ))}
          {discount > 0 && <div className="cu-line" style={{ color: '#1D7A4F' }}><span>Discount</span><span>−{mvr(discount)}</span></div>}
          {inv.owed > 0 && inv.paid > 0 && <div className="cu-line" style={{ color: '#c62828' }}><span>Still owed</span><span>{mvr(inv.owed)}</span></div>}
          <div className="cu-meta">
            {inv.payment_method && <span>Paid by <b>{inv.payment_method}</b></span>}
            {transfer.map(([k, v]) => <span key={k}>{k} <b>{v}</b></span>)}
            {inv.delivery_person && <span><Truck size={13} /> <b>{inv.delivery_person}</b></span>}
          </div>
          {Math.abs(gap) > 0.01 && inv.payment_status !== 'partial' && <div className="cu-gap">The slip says {mvr(inv.transfer_amount)}, which is {mvr(Math.abs(gap))} {gap > 0 ? 'more' : 'less'} than the invoice.</div>}
          {inv.notes && <p className="cu-notes">{inv.notes}</p>}
          <div className="cu-bill-btns">
            {slip && (isPdf(slip)
              ? <a className="cu-btn" href={slip} target="_blank" rel="noopener noreferrer"><FileText size={13} /> View slip</a>
              : <button type="button" className="cu-btn" onClick={() => onSlip(slip)}><FileText size={13} /> View slip</button>)}
            <button type="button" className="cu-btn" onClick={onPrint}><Printer size={13} /> Print receipt</button>
          </div>
        </div>
      )}
    </div>
  )
}

const CSS = `
.cu button, .cu-title, .modal-body button { font-family: inherit; }
.cu-head-btns { display: flex; gap: 8px; flex-wrap: wrap; }
.cu-pill { display: inline-block; padding: 4px 10px; border-radius: 99px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.cu-level { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 500; white-space: nowrap; letter-spacing: 0; }
.cu-level i { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
.cu-dim { color: #767c86; }

.cu-cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 16px; }
.cu-card { text-align: left; background: #fff; border: 1px solid #ebe8e2; border-radius: 14px; padding: 16px 18px; cursor: pointer; transition: border-color .15s, box-shadow .15s; display: flex; flex-direction: column; gap: 3px; }
.cu-card:hover { border-color: #d8d2c6; }
.cu-card.on { border-color: #FFA500; box-shadow: 0 0 0 1px #FFA500; }
.cu-card span { font-size: 13px; color: #5d6470; font-weight: 500; }
.cu-card b { font-size: 24px; font-weight: 700; letter-spacing: -.6px; color: #0d1b2a; line-height: 1.25; }
.cu-card small { font-size: 12px; color: #767c86; }

.cu-list { background: #fff; border: 1px solid #ebe8e2; border-radius: 14px; overflow: hidden; }
.cu-tools { display: flex; align-items: center; gap: 10px; padding: 14px 16px; border-bottom: 1px solid #f0ede8; flex-wrap: wrap; }
.cu-search { flex: 1 1 260px; display: flex; align-items: center; gap: 9px; background: #f8f7f4; border: 1px solid transparent; border-radius: 10px; padding: 0 12px; min-width: 0; }
.cu-search:focus-within { background: #fff; border-color: #FFA500; }
.cu-search input { flex: 1; min-width: 0; border: 0; background: none; outline: none; font: inherit; font-size: 13.5px; padding: 10px 0; color: #0d1b2a; }
.cu-search input::placeholder { color: #767c86; }
.cu-search button { border: 0; background: none; cursor: pointer; color: #767c86; display: flex; padding: 4px; }
.cu-tabs { display: flex; gap: 2px; background: #f8f7f4; border-radius: 10px; padding: 3px; }
.cu-tabs button { border: 0; background: none; border-radius: 8px; padding: 7px 12px; font-size: 13px; font-weight: 500; color: #5d6470; cursor: pointer; white-space: nowrap; }
.cu-tabs button.on { background: #fff; color: #0d1b2a; font-weight: 600; box-shadow: 0 1px 3px rgba(13,27,42,.1); }
.cu-tabs button span { color: #767c86; font-weight: 500; margin-left: 2px; }
.cu-tools select { font: inherit; font-size: 13px; font-weight: 500; color: #0d1b2a; background: #fff; border: 1px solid #e2ded6; border-radius: 10px; padding: 9px 10px; cursor: pointer; }

.cu-row { display: grid; grid-template-columns: minmax(180px, 1.7fr) minmax(110px, .8fr) minmax(130px, 1fr) 105px 120px minmax(130px, .9fr) 16px; gap: 16px; align-items: center; width: 100%; text-align: left; padding: 12px 18px; border: 0; border-bottom: 1px solid #f4f2ee; background: #fff; font-size: 13px; color: #0d1b2a; }
button.cu-row { cursor: pointer; }
button.cu-row:hover { background: #fbfaf7; }
button.cu-row:focus-visible, .cu-card:focus-visible, .cu-tabs button:focus-visible, .cu-bill-head:focus-visible { outline: 2px solid #FFA500; outline-offset: -2px; }
.cu-row:last-child { border-bottom: 0; }
.cu-cols { padding: 10px 18px; font-size: 12px; color: #767c86; font-weight: 500; }
.cu-cols .r, .cu-sum, .cu-pay { text-align: right; }
.cu-who { display: flex; align-items: center; gap: 12px; min-width: 0; }
.cu-av { width: 36px; height: 36px; border-radius: 50%; background: #fff1d9; color: #8a5a00; font-weight: 600; font-size: 14px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
.cu-name { min-width: 0; display: flex; flex-direction: column; }
.cu-name b { font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cu-row small { font-size: 12px; color: #767c86; font-weight: 400; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cu-inv { display: flex; gap: 8px; align-items: baseline; white-space: nowrap; }
.cu-date { color: #5d6470; white-space: nowrap; }
.cu-sum { font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
.cu-go { color: #b5b9c0; }
.cu-more { padding: 14px; text-align: center; }
.cu-more button { margin: 0 auto; }
.cu-empty { padding: 56px 20px; display: flex; flex-direction: column; align-items: center; gap: 12px; color: #767c86; font-size: 14px; }

.cu-title { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; overflow-wrap: anywhere; }
.cu-contact { display: flex; flex-wrap: wrap; gap: 8px 20px; font-size: 13.5px; margin-bottom: 18px; }
.cu-contact > * { display: inline-flex; align-items: center; gap: 7px; color: #0d1b2a; text-decoration: none; overflow-wrap: anywhere; }
.cu-contact a:hover { text-decoration: underline; }
.cu-contact svg { color: #8a909a; flex-shrink: 0; }
.cu-contact .cu-dim { color: #767c86; }
.cu-note { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: center; background: #fff7e8; color: #6b4a08; border-radius: 10px; padding: 10px 14px; font-size: 13px; margin-bottom: 14px; }
.cu-note button { border: 0; background: none; padding: 0; color: inherit; font-size: 13px; font-weight: 600; text-decoration: underline; cursor: pointer; }
.cu-facts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); background: #f8f7f4; border-radius: 12px; margin-bottom: 22px; }
.cu-facts > div { padding: 14px 18px; display: flex; flex-direction: column; min-width: 0; }
.cu-facts > div + div { border-left: 1px solid #ebe8e2; }
.cu-facts span, .cu-facts small { font-size: 12px; color: #767c86; }
.cu-facts b { font-size: 18px; font-weight: 700; letter-spacing: -.3px; color: #0d1b2a; }
.modal-body h3 { font-size: 14px; font-weight: 600; color: #0d1b2a; margin: 20px 0 10px; }
.cu-bill { border: 1px solid #ebe8e2; border-radius: 12px; margin-bottom: 10px; overflow: hidden; }
.cu-bill-head { display: flex; align-items: center; gap: 14px; width: 100%; border: 0; background: #fff; padding: 13px 16px; cursor: pointer; text-align: left; color: #0d1b2a; }
.cu-bill-head:hover { background: #fbfaf7; }
.cu-bill-id { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.cu-bill-id b { font-size: 14px; font-weight: 600; white-space: nowrap; }
.cu-bill-id small { font-size: 12px; color: #767c86; }
.cu-bill-state { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.cu-bill-total { font-size: 14px; font-weight: 700; white-space: nowrap; }
.cu-bill-head svg { color: #8a909a; flex-shrink: 0; transition: transform .15s; }
.cu-bill-head svg.up { transform: rotate(180deg); }
.cu-bill-body { padding: 4px 16px 14px; border-top: 1px solid #f4f2ee; }
.cu-line { display: flex; justify-content: space-between; gap: 16px; padding: 8px 0; font-size: 13.5px; border-bottom: 1px solid #f4f2ee; }
.cu-line > span:last-child { white-space: nowrap; font-weight: 600; font-variant-numeric: tabular-nums; }
.cu-line small { color: #767c86; font-size: 12.5px; }
.cu-meta { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 12.5px; color: #767c86; padding-top: 11px; }
.cu-meta span { display: inline-flex; gap: 5px; align-items: center; overflow-wrap: anywhere; }
.cu-meta b { color: #0d1b2a; font-weight: 600; }
.cu-meta:empty { display: none; }
.cu-gap { margin-top: 10px; font-size: 12.5px; color: #8a5a00; background: #fff7e8; border-radius: 8px; padding: 8px 12px; }
.cu-notes { margin: 10px 0 0; font-size: 13px; color: #5d6470; white-space: pre-line; overflow-wrap: anywhere; }
.cu-bill-btns { display: flex; gap: 8px; margin-top: 14px; }
.cu-btn { display: inline-flex; align-items: center; gap: 6px; border: 1px solid #e2ded6; background: #fff; border-radius: 9px; padding: 8px 13px; font-size: 12.5px; font-weight: 600; color: #0d1b2a; cursor: pointer; text-decoration: none; }
.cu-btn:hover { background: #f8f7f4; }
.cu-addr { border: 1px solid #ebe8e2; border-radius: 12px; padding: 11px 14px; font-size: 13px; margin-bottom: 8px; color: #5d6470; }
.cu-addr b { color: #0d1b2a; margin-right: 8px; }
.cu-addr .cu-pill { font-size: 11px; padding: 2px 8px; margin-right: 6px; }
.cu-addr svg { vertical-align: -2px; }
.cu-foot { display: flex; gap: 8px; margin-top: 24px; padding-top: 18px; border-top: 1px solid #f0ede8; }
.cu-foot > span { flex: 1; }
.cu-slip { position: fixed; inset: 0; background: rgba(13,27,42,.85); z-index: 3000; display: flex; flex-direction: column; gap: 16px; align-items: center; justify-content: center; padding: 24px; cursor: zoom-out; }
.cu-slip img { max-width: 100%; max-height: calc(100% - 60px); border-radius: 12px; }
.cu-slip a { background: #fff; color: #0d1b2a; padding: 9px 18px; border-radius: 99px; text-decoration: none; font-weight: 600; font-size: 13px; }

@media (max-width: 1180px) {
  .cu-row { grid-template-columns: minmax(170px, 1.6fr) minmax(120px, 1fr) 100px 110px minmax(120px, .9fr) 16px; gap: 12px; }
  .cu-lv, .cu-cols span:nth-child(2) { display: none; }
}
@media (max-width: 900px) {
  .cu-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .cu-card { padding: 13px 14px; }
  .cu-card b { font-size: 20px; }
  .cu-cols { display: none; }
  .cu-tabs { overflow-x: auto; max-width: 100%; scrollbar-width: none; }
  .cu-tabs button { flex-shrink: 0; }
  /* name and payment on top, the invoice and its date under them */
  .cu-row { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "who pay" "inv date"; gap: 6px 12px; padding: 13px 16px; }
  .cu-who { grid-area: who; } .cu-pay { grid-area: pay; } .cu-inv { grid-area: inv; padding-left: 48px; color: #5d6470; } .cu-date { grid-area: date; text-align: right; }
  .cu-inv:empty, .cu-date:empty { display: none; }
  .cu-sum, .cu-go { display: none; }
}
@media (max-width: 600px) {
  .cu-head-btns { width: 100%; }
  .cu-head-btns button { flex: 1; justify-content: center; }
  .cu-search { flex-basis: 100%; }
  .cu-search input { font-size: 16px; }
  .cu-tools select { width: 100%; }
  .cu-tabs { width: 100%; }
  .cu-facts > div { padding: 12px; }
  .cu-facts b { font-size: 15px; }
  .cu-bill-head { flex-wrap: wrap; gap: 8px 10px; padding: 12px 14px; }
  .cu-bill-state { order: 4; width: 100%; justify-content: flex-start; }
  .cu-bill-body { padding: 4px 14px 14px; }
  .cu-btn { flex: 1; justify-content: center; }
  .cu-foot { flex-wrap: wrap; }
  .cu-foot > span { display: none; }
  .cu-foot button { flex: 1 1 auto; justify-content: center; white-space: nowrap; padding: 9px 12px !important; }
}
`
