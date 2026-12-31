import React, { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { localToday } from '../lib/dates'
import { logAudit } from '../lib/audit'
import { uploadImage, PHOTO } from '../lib/uploadImage'
import { useUsdRate } from '../lib/fx'
import { addMonths, addDays, nextEnd, renewOf, endOf, daysTo, stateOf, periodName } from '../lib/subscriptions'
import { PageHeader, Card, Button, Input, Modal, Spinner, useToast, Toasts } from '../components/UI'
import { FormStyles, Section, Segmented } from '../components/FormKit'
import SubscriptionPayments, { AllPayments } from '../components/SubscriptionPayments'
import { Plus, Pencil, Trash2, Eye, EyeOff, Copy, Repeat, ImagePlus, AlertTriangle, Lock, Search, Receipt } from 'lucide-react'

const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n }
const two = n => num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const day = d => String(d || '').slice(0, 10)
const nice = d => new Date(day(d) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const money = (n, cur) => (cur === 'USD' ? `$${two(n)}` : `MVR ${two(n)}`)
const inDays = n => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`)
const SOON = 14        // days ahead that count as coming up
const HIDE_AFTER = 30  // seconds a password stays on the screen
const EMPTY = { name: '', logo_url: '', login_email: '', password: '', clearPassword: false, description: '', price: '', currency: 'USD', billing: 'month', months: '24', renews: true, renew_gap: 0 }

const STATE = {
  on:     { label: 'Active',                  bg: '#dff3ea', fg: '#13543d' },
  ending: { label: 'Active, not renewing',    bg: '#fff0d2', fg: '#7a4d00' },
  over:   { label: 'Expired',                 bg: '#f1ece2', fg: '#5f584d' },
}

const Styles = () => <style>{`
  .sb { color:#0d1b2a; }
  .sb-list { display:grid; grid-template-columns:repeat(auto-fill, minmax(min(100%, 330px), 1fr)); gap:14px; align-items:start; }
  .sb-card { background:#fff; border:1px solid #ebe6dc; border-radius:18px; padding:18px; display:flex; flex-direction:column; gap:14px; min-width:0; }
  .sb-card.over { background:#faf8f4; }
  .sb-top { display:flex; gap:13px; align-items:center; min-width:0; }
  .sb-name { font-size:15.5px; font-weight:600; letter-spacing:-0.01em; overflow-wrap:anywhere; }
  .sb-pill { display:inline-block; margin-top:4px; padding:2px 10px; border-radius:99px; font-size:12px; font-weight:500; }
  .sb-price { margin-left:auto; text-align:right; flex-shrink:0; font-size:16px; font-weight:600; font-variant-numeric:tabular-nums; }
  .sb-price span { display:block; font-size:12px; font-weight:400; color:#5f584d; }
  .sb-text { font-size:13px; color:#4a443b; line-height:1.5; overflow-wrap:anywhere; white-space:pre-line; }
  .sb-rows { margin:0; font-size:13px; }
  .sb-rows > div { display:flex; align-items:center; gap:10px; min-height:36px; padding:3px 0; border-top:1px solid #f1ece2; }
  .sb-rows dt { width:82px; flex-shrink:0; color:#5f584d; }
  .sb-rows dd { margin:0; flex:1; min-width:0; overflow-wrap:anywhere; }
  .sb-rows .pw { font-family:ui-monospace, Menlo, Consolas, monospace; font-size:13.5px; user-select:all; }
  .sb-mini { cursor:pointer; flex-shrink:0; min-height:32px; padding:0 9px; border:0; border-radius:9px; background:none; color:#4a443b; font:500 12.5px inherit; font-family:inherit; display:inline-flex; align-items:center; gap:5px; }
  .sb-mini:hover { background:#fff0d2; color:#0d1b2a; } .sb-mini.danger { color:#b93231; } .sb-mini.danger:hover { background:#fdeceb; }
  .sb-mini:focus-visible, .sb-switch input:focus-visible { outline:3px solid #0d1b2a; outline-offset:2px; }
  .sb-foot { display:flex; align-items:center; gap:4px; border-top:1px solid #f1ece2; padding-top:10px; margin-top:auto; }
  .sb-switch { display:flex; align-items:center; gap:9px; margin-right:auto; min-height:36px; cursor:pointer; font-size:13px; }
  .sb-switch input { appearance:none; -webkit-appearance:none; flex-shrink:0; width:38px; height:22px; margin:0; border-radius:99px; background:#cfc8bb; position:relative; cursor:pointer; transition:background .15s; }
  .sb-switch input::after { content:''; position:absolute; top:3px; left:3px; width:16px; height:16px; border-radius:50%; background:#fff; transition:transform .15s; }
  .sb-switch input:checked { background:#1D9E75; } .sb-switch input:checked::after { transform:translateX(16px); }
  .sb-logo { flex-shrink:0; border-radius:13px; border:1px solid #ebe6dc; background:#fff; display:flex; align-items:center; justify-content:center; overflow:hidden; font-weight:600; color:#0d1b2a; }
  .sb-logo img { width:100%; height:100%; object-fit:contain; }
  .sb-found { display:grid; grid-template-columns:repeat(auto-fill, minmax(86px, 1fr)); gap:8px; margin-top:10px; }
  .sb-found button { cursor:pointer; display:flex; flex-direction:column; align-items:center; gap:6px; padding:10px 6px; border:1px solid #ebe6dc; border-radius:14px; background:#faf8f4; color:#4a443b; font-size:12px; line-height:1.3; min-width:0; }
  .sb-found button:hover { border-color:#FFA500; background:#fff0d2; }
  .sb-found span { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; overflow-wrap:anywhere; max-width:100%; }
  @media (max-width:640px){ .sb-mini, .sb-switch { min-height:44px; } }
`}</style>

function Logo({ src, name, size = 48 }) {
  const [bad, setBad] = useState(false)
  useEffect(() => setBad(false), [src])
  return (
    <div className="sb-logo" style={{ width: size, height: size, fontSize: size * 0.4, background: src && !bad ? '#fff' : '#fff0d2' }}>
      {src && !bad ? <img src={src} alt="" onError={() => setBad(true)} /> : (name || '?').trim().slice(0, 1).toUpperCase() || '?'}
    </div>
  )
}

// A date on a card. The one that comes next also says how far away it is.
const When = ({ date, next, left }) => (
  <span style={{ fontWeight: 600, color: next && left <= SOON ? '#9a5b00' : undefined }}>{nice(date)}{next && <span style={{ fontWeight: 400, color: '#5f584d' }}> · {inDays(left)}</span>}</span>
)

export default function Subscriptions() {
  const [rows, setRows] = useState([])
  const [saved, setSaved] = useState(new Set())   // the ones with a password kept
  const [costs, setCosts] = useState([])          // Cost Management: what paid for them, or could have
  const [allPaid, setAllPaid] = useState(false)   // the list of every payment is open
  const [paying, setPaying] = useState(null)      // the id whose payments are open
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [filter, setFilter] = useState('all')
  const [modal, setModal] = useState(null)        // 'new' or the row being changed
  const [form, setForm] = useState(EMPTY)
  const [tried, setTried] = useState(false)
  const [seePw, setSeePw] = useState(false)
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [asking, setAsking] = useState(null)      // the row whose password is being asked for
  const [confirm, setConfirm] = useState('')
  const [askError, setAskError] = useState('')
  const [shown, setShown] = useState(null)        // { id, password }
  const [logos, setLogos] = useState(null)        // null, 'busy', or { list, error } found online for the name
  const hideTimer = useRef(null)
  const lookNo = useRef(0)                        // only the newest search is shown
  const formNo = useRef(0)                        // which opening of the form a logo belongs to
  const [rate] = useUsdRate()
  const toast = useToast()
  const today = localToday()

  // The name was typed and there is no logo yet: look for one
  const [typed, setTyped] = useState('')
  useEffect(() => {
    if (typed.trim().length < 2) return
    const t = setTimeout(() => findLogo(typed), 900)
    return () => clearTimeout(t)
  }, [typed])

  useEffect(() => { load(); return () => clearTimeout(hideTimer.current) }, [])

  async function load() {
    const [list, pw, spent] = await Promise.all([supabase.from('subscriptions').select('*'), supabase.subscriptions.saved(), supabase.from('expenses').select('*')])
    const err = list.error || pw.error || spent.error
    setLoadError(err ? err.message || 'Could not load the subscriptions' : '')
    if (!list.error) setRows(list.data || [])
    if (!spent.error) setCosts(spent.data || [])
    if (!pw.error) setSaved(new Set((pw.data || []).map(p => p.id)))
    setLoading(false)
  }

  // Soonest first, and the ones that have run out at the bottom
  const list = useMemo(() => rows
    .map(s => ({ ...s, end: endOf(s, today), state: stateOf(s, today) }))
    .map(s => ({ ...s, next: s.renews ? renewOf(s, s.end) : s.end }))   // what happens next: it renews, or it runs out
    .sort((a, b) => (a.state === 'over') - (b.state === 'over') || (a.state === 'over' ? b.end.localeCompare(a.end) : a.next.localeCompare(b.next)) || a.name.localeCompare(b.name)), [rows, today])
  const count = k => list.filter(s => s.state === k).length
  const live = list.filter(s => s.state !== 'over')
  const monthly = live.reduce((t, s) => t + num(s.price) * (s.currency === 'USD' ? rate : 1) / s.months, 0)
  const soon = live.filter(s => daysTo(s.next, today) <= SOON)
  const paidFor = id => costs.filter(c => c.subscription_id === id)
  const sum = rowsOf => rowsOf.reduce((t, c) => t + num(c.amount), 0)
  const yearSpent = sum(costs.filter(c => c.subscription_id && day(c.expense_date).slice(0, 4) === today.slice(0, 4)))
  const seen = filter === 'all' ? list : list.filter(s => s.state === filter)

  // ── The form ───────────────────────────────────────────────────────────
  const monthsOf = f => (f.billing === 'month' ? 1 : f.billing === 'year' ? 12 : Math.round(num(f.months)))
  const goodMonths = f => monthsOf(f) >= 1 && monthsOf(f) <= 120
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  // The start date or the length changed: work the expire date out again
  const setTime = (k, v) => setForm(f => {
    const n = { ...f, [k]: v }
    if (n.start_date && goodMonths(n)) n.expires_on = n.renews ? nextEnd(n.start_date, monthsOf(n), addDays(today, -n.renew_gap)) : addMonths(n.start_date, monthsOf(n))
    return n
  })
  // Turning it off keeps the date: it runs out when the time already paid for ends
  const setRenews = on => setForm(f => ({ ...f, renews: on,
    expires_on: on && f.start_date && f.expires_on && goodMonths(f)
      ? endOf({ start_date: f.start_date, months: monthsOf(f), expires_on: f.expires_on, renews: true, renew_gap: f.renew_gap }, today) : f.expires_on }))

  // The renew date is kept as days away from the expire date. Until it is given a
  // day of its own it is the same day and follows along.
  const setExpires = v => setForm(f => ({ ...f, expires_on: v,
    renew_gap: f.renew_gap && v && f.expires_on ? daysTo(addDays(f.expires_on, f.renew_gap), v) : f.renew_gap }))
  const setRenewDate = v => setForm(f => ({ ...f, renew_gap: v && f.expires_on ? daysTo(v, f.expires_on) : 0 }))
  const renewDate = form.expires_on ? addDays(form.expires_on, form.renew_gap) : ''

  function openForm(s, over = {}) {
    formNo.current++; lookNo.current++
    setTyped(''); setLogos(null)
    setTried(false); setSeePw(false); setUploading(false)
    setForm(s ? {
      ...EMPTY, name: s.name, logo_url: s.logo_url || '', login_email: s.login_email || '', description: s.description || '',
      price: String(+num(s.price)), currency: s.currency, billing: s.months === 1 ? 'month' : s.months === 12 ? 'year' : 'other',
      months: s.months === 1 || s.months === 12 ? '24' : String(s.months), start_date: day(s.start_date), expires_on: s.end, renews: s.renews, renew_gap: s.renew_gap || 0, ...over,
    } : { ...EMPTY, start_date: today, expires_on: addMonths(today, 1) })
    setModal(s || 'new')
  }

  async function pickLogo(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (file) await addLogo(file)
  }

  async function findLogo(name) {
    const mine = ++lookNo.current
    setLogos('busy')
    const { data, error } = await supabase.subscriptions.logos(name.trim())
    if (mine === lookNo.current) setLogos({ list: data || [], error: error?.message })
  }

  function pickFound(l) {
    const [head, body] = l.image.split(',')
    const type = head.slice(5, head.indexOf(';'))
    addLogo(new File([Uint8Array.from(atob(body), c => c.charCodeAt(0))], `logo.${type.split('/')[1]}`, { type }))
  }

  async function addLogo(file) {
    if (!file.type.startsWith('image/')) { toast.error('Choose a picture for the logo'); return }
    const mine = formNo.current
    setUploading(true)
    try {
      // A see-through logo stays see-through
      const clear = /png|webp|gif/.test(file.type)
      const { url } = await uploadImage(file, { prefix: 'logo', keepAlpha: clear && file.size < 2e6, preset: { ...PHOTO, maxDim: 400 } })
      if (mine !== formNo.current) return
      if (url) { set('logo_url', url); setTyped(''); lookNo.current++; setLogos(null) } else toast.error('That picture could not be read')
    } catch (err) { toast.error(err.message || 'The logo could not be saved') }
    if (mine === formNo.current) setUploading(false)
  }

  const missing = {
    name: !form.name.trim(), price: form.price === '' || !(num(form.price) >= 0), months: !goodMonths(form),
    start_date: !form.start_date, expires_on: !form.expires_on || (form.start_date && form.expires_on < form.start_date),
    renews_on: form.renews && !!renewDate && (Math.abs(form.renew_gap) > 400 || (!!form.start_date && renewDate < form.start_date)),
  }

  async function save() {
    setTried(true)
    if (Object.values(missing).some(Boolean)) {
      toast.error(form.expires_on && form.start_date && missing.expires_on ? 'The expire date is before the start date' : missing.renews_on ? 'Check the renew date. It is before the start date, or too far from the expire date' : 'Fill in the boxes marked in red'); return
    }
    setBusy(true)
    const isNew = modal === 'new'
    const row = {
      name: form.name.trim(), logo_url: form.logo_url || null, login_email: form.login_email.trim() || null, description: form.description.trim() || null,
      price: +num(form.price).toFixed(2), currency: form.currency, months: monthsOf(form),
      start_date: form.start_date, expires_on: form.expires_on, renews: form.renews, renew_gap: form.renew_gap,
    }
    const { data, error } = isNew
      ? await supabase.from('subscriptions').insert(row).select().single()
      : await supabase.from('subscriptions').update(row).eq('id', modal.id).select().single()
    if (error) { setBusy(false); toast.error('Not saved: ' + error.message); return }
    logAudit(isNew ? 'create' : 'update', 'subscription', row.name, { status: row.renews ? 'renews' : 'not renewing' })
    if (form.password || form.clearPassword) {
      const r = await supabase.subscriptions.setPassword(data.id, form.password || null)
      if (r.error) {
        // The rest is in; stay open on that one so the password can be tried again
        setBusy(false); setModal({ ...data, end: endOf(data, today) }); load()
        toast.error('Saved, but not the password: ' + r.error.message); return
      }
      if (shown?.id === data.id) hide()
    }
    setBusy(false); setModal(null)
    toast.success(isNew ? 'Subscription added' : 'Saved')
    load()
  }

  // ── On the cards ───────────────────────────────────────────────────────
  async function switchRenew(s) {
    // One that has run out starts again with a new date, so ask for it
    if (s.state === 'over') { openForm(s, { renews: true, start_date: today, expires_on: addMonths(today, s.months) }); return }
    const renews = !s.renews
    const { error } = await supabase.from('subscriptions').update({ renews, expires_on: s.end }).eq('id', s.id)
    if (error) { toast.error('Not saved: ' + error.message); return }
    logAudit('update', 'subscription', s.name, { status: renews ? 'renews' : 'not renewing' })
    toast.success(renews ? `Renews on ${nice(renewOf({ ...s, renews }, endOf({ ...s, renews }, today)))}` : `Runs out on ${nice(s.end)}`)
    load()
  }

  async function remove(s) {
    if (!window.confirm(`Delete ${s.name}?${saved.has(s.id) ? ' Its saved password goes too.' : ''}${paidFor(s.id).length ? ' Its payments stay in Cost Management.' : ''} This doesn't cancel it with the company.`)) return
    const { error } = await supabase.from('subscriptions').delete().eq('id', s.id)
    if (error) { toast.error('Not deleted: ' + error.message); return }
    logAudit('delete', 'subscription', s.name)
    if (shown?.id === s.id) hide()
    toast.success('Deleted'); load()
  }

  function hide() { clearTimeout(hideTimer.current); setShown(null) }
  function ask(s) { setConfirm(''); setAskError(''); setAsking(s) }

  async function reveal(e) {
    e.preventDefault()
    if (!confirm || busy) return
    setBusy(true)
    const { data, error } = await supabase.subscriptions.show(asking.id, confirm)
    setBusy(false)
    if (error) { setAskError(error.message); setConfirm(''); return }
    hide()
    setShown({ id: asking.id, password: data.password })
    hideTimer.current = setTimeout(() => setShown(null), HIDE_AFTER * 1000)
    setAsking(null); setConfirm('')
  }

  async function copy(text, what) {
    try { await navigator.clipboard.writeText(text); toast.success(`${what} copied`) }
    catch { toast.error('This browser did not let us copy. Select it and copy by hand.') }
  }

  if (loading) return <Spinner />
  const editing = modal && modal !== 'new'
  const hasPw = editing && saved.has(modal.id)
  const red = k => (tried && missing[k] ? 'bad' : '')

  return (
    <div className="sb">
      <Styles />
      <PageHeader title="Subscriptions" subtitle="Software the shop pays for, its logins, and when each one renews or runs out"
        action={<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {rows.length > 0 && <Button variant="secondary" onClick={() => setAllPaid(true)} disabled={!!loadError}><Receipt size={15} /> All payments</Button>}
          <Button onClick={() => openForm(null)} disabled={!!loadError}><Plus size={15} /> Add subscription</Button>
        </div>} />

      {loadError && (
        <Card style={{ marginBottom: 16, background: '#fffaf2', border: '1px solid #f3e4c8', fontSize: 13, color: '#7a4d00' }}>
          <AlertTriangle size={15} style={{ verticalAlign: 'middle', marginRight: 8 }} />Could not load everything: {loadError}
        </Card>
      )}

      {rows.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 18 }}>
          {[
            ['Active now', String(live.length), '#f5f5f7', count('ending') ? `${count('ending')} not renewing` : 'all renewing'],
            ['Cost a month', `MVR ${two(monthly)}`, '#E9F7F1', `about ${money(monthly / rate, 'USD')}, longer ones shared out`],
            [`Spent in ${today.slice(0, 4)}`, `MVR ${two(yearSpent)}`, '#EAF2FD', 'payments connected here'],
            ['Next 14 days', String(soon.length), soon.length ? '#fff0d2' : '#f5f5f7', soon.length ? soon.slice(0, 2).map(s => s.name).join(', ') + (soon.length > 2 ? ' and more' : '') : 'nothing renews or runs out'],
          ].map(([label, value, bg, sub]) => (
            <div key={label} style={{ background: bg, borderRadius: 14, padding: '15px 17px', minWidth: 0 }}>
              <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-0.5px' }}>{value}</div>
              <div style={{ fontSize: 12.5, color: '#4a443b', fontWeight: 600, marginTop: 3 }}>{label}</div>
              <div style={{ fontSize: 12, color: '#5f584d', marginTop: 2, overflowWrap: 'anywhere' }}>{sub}</div>
            </div>
          ))}
        </div>
      )}

      {rows.length > 0 && (
        <div className="fk" style={{ marginBottom: 16 }}>
          <FormStyles />
          <Segmented label="Which ones" value={filter} onChange={setFilter} options={[
            ['all', `All ${list.length}`], ['on', `Renewing ${count('on')}`], ['ending', `Not renewing ${count('ending')}`], ['over', `Expired ${count('over')}`],
          ]} />
        </div>
      )}

      {!loadError && seen.length === 0 && (
        <Card>
          <div style={{ textAlign: 'center', padding: '40px 0', color: '#5f584d', fontSize: 13.5 }}>
            <Repeat size={30} color="#cfc8bb" style={{ marginBottom: 10 }} />
            <div>{rows.length ? 'None here.' : 'No subscriptions yet. Add the first one, such as Canva or your email.'}</div>
          </div>
        </Card>
      )}

      <div className="sb-list">
        {seen.map(s => {
          const st = STATE[s.state], left = daysTo(s.next, today), pw = shown?.id === s.id ? shown.password : null
          return (
            <article key={s.id} className={`sb-card ${s.state}`} aria-label={s.name}>
              <div className="sb-top">
                <Logo src={s.logo_url} name={s.name} />
                <div style={{ minWidth: 0 }}>
                  <div className="sb-name">{s.name}</div>
                  <span className="sb-pill" style={{ background: st.bg, color: st.fg }}>{st.label}</span>
                </div>
                <div className="sb-price">{money(s.price, s.currency)}<span>{s.months === 1 || s.months === 12 ? `a ${periodName(s.months)}` : `for ${periodName(s.months)}`}</span></div>
              </div>
              {s.description && <div className="sb-text">{s.description}</div>}
              <dl className="sb-rows">
                <div><dt>Login</dt><dd>{s.login_email || <span style={{ color: '#5f584d' }}>Not added</span>}</dd>
                  {s.login_email && <button className="sb-mini" onClick={() => copy(s.login_email, 'Email')} aria-label={`Copy the ${s.name} email`}><Copy size={14} /></button>}</div>
                <div><dt>Password</dt>
                  {!saved.has(s.id) ? <dd style={{ color: '#5f584d' }}>Not saved</dd> : pw !== null
                    ? <><dd className="pw">{pw}</dd><button className="sb-mini" onClick={() => copy(pw, 'Password')} aria-label="Copy the password"><Copy size={14} /></button>
                      <button className="sb-mini" onClick={hide}><EyeOff size={14} /> Hide</button></>
                    : <><dd aria-label="Hidden">••••••••••</dd><button className="sb-mini" onClick={() => ask(s)}><Eye size={14} /> Show</button></>}
                </div>
                <div><dt>Started</dt><dd>{nice(s.start_date)}</dd></div>
                <div><dt>{s.state === 'over' ? 'Expired' : 'Expires'}</dt><dd><When date={s.end} next={s.state === 'ending'} left={left} /></dd></div>
                <div><dt>Renews</dt><dd>{s.renews ? <When date={s.next} next left={left} /> : <span style={{ color: '#5f584d' }}>Not renewing</span>}</dd></div>
                <div><dt>Paid</dt><dd>{paidFor(s.id).length ? <>MVR {two(sum(paidFor(s.id)))} <span style={{ color: '#5f584d' }}>· {paidFor(s.id).length} payment{paidFor(s.id).length === 1 ? '' : 's'}</span></> : <span style={{ color: '#5f584d' }}>Nothing added</span>}</dd>
                  <button className="sb-mini" onClick={() => setPaying(s.id)} aria-label={`Payments for ${s.name}`}><Receipt size={14} /> Payments</button></div>
              </dl>
              <div className="sb-foot">
                <label className="sb-switch"><input type="checkbox" role="switch" checked={s.renews} onChange={() => switchRenew(s)} aria-label={`${s.name} renews by itself`} />{s.renews ? 'Renews by itself' : 'Renewal off'}</label>
                <button className="sb-mini" onClick={() => openForm(s)}><Pencil size={14} /> Edit</button>
                <button className="sb-mini danger" onClick={() => remove(s)} aria-label={`Delete ${s.name}`}><Trash2 size={14} /></button>
              </div>
            </article>
          )
        })}
      </div>

      {allPaid && <AllPayments subs={list} costs={costs} toast={toast} onClose={() => setAllPaid(false)} onChanged={load} onOpen={id => { setAllPaid(false); setPaying(id) }} />}
      {paying && rows.some(s => s.id === paying) && (
        <SubscriptionPayments sub={rows.find(s => s.id === paying)} costs={costs} rate={rate} toast={toast} onClose={() => setPaying(null)} onChanged={load} />
      )}

      {modal && (
        <Modal title={editing ? 'Edit subscription' : 'Add subscription'} subtitle={editing ? modal.name : ''} onClose={() => setModal(null)} width={680} noBackdropClose stickyHead tint
          footer={
            <div className="fk-foot">
              <div className="info">{form.expires_on && <>{form.renews ? 'Renews on ' : form.expires_on < today ? 'Ran out on ' : 'Runs out on '}<b>{nice(form.renews ? renewDate : form.expires_on)}</b></>}</div>
              <button className="ghost" onClick={() => setModal(null)}>Cancel</button>
              <button onClick={save} disabled={busy || uploading}>{busy ? 'Saving…' : uploading ? 'Adding logo…' : editing ? 'Save' : 'Add'}</button>
            </div>
          }>
          <div className="fk">
            <FormStyles />
            <div className="fk-col">
              <Section title="Software">
                <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 14, flexWrap: 'wrap' }}>
                  <Logo src={form.logo_url} name={form.name} size={64} />
                  <label className="fk-btn" style={{ position: 'relative' }}><ImagePlus size={15} /> {uploading ? 'Adding…' : form.logo_url ? 'Change logo' : 'Add logo'}
                    <input type="file" accept="image/*" onChange={pickLogo} disabled={uploading} style={{ position: 'absolute', opacity: 0, width: 1, height: 1 }} /></label>
                  <button type="button" className="fk-btn" disabled={form.name.trim().length < 2 || logos === 'busy' || uploading} onClick={() => findLogo(form.name)}><Search size={15} /> {logos === 'busy' ? 'Looking…' : 'Find logo online'}</button>
                  {form.logo_url && <button type="button" className="fk-btn" onClick={() => set('logo_url', '')}>Remove</button>}
                </div>
                <div className="fk-grid">
                  <div className={`wide ${red('name')}`}><Input label="Name" value={form.name} onChange={e => { set('name', e.target.value); if (!form.logo_url) setTyped(e.target.value) }} placeholder="Canva Pro" maxLength={120} />
                    {logos && logos !== 'busy' && (logos.list.length ? (
                      <div className="sb-found" role="group" aria-label="Logos found online">
                        {logos.list.map((l, i) => <button key={i} type="button" onClick={() => pickFound(l)} disabled={uploading}><Logo src={l.image} name={l.label} size={52} /><span>{l.label}</span></button>)}
                      </div>
                    ) : <div className="fk-note" style={{ marginTop: 8 }}>{logos.error || 'No logo found for that name. Try the website, such as canva.com, or add your own picture.'}</div>)}</div>
                  <div className="wide"><label htmlFor="sb-desc" style={{ display: 'block', marginBottom: 5 }}>Description</label>
                    <textarea id="sb-desc" value={form.description} onChange={e => set('description', e.target.value)} placeholder="What the shop uses it for" maxLength={1000} /></div>
                </div>
              </Section>

              <Section title="Login">
                <div className="fk-grid">
                  <Input label="Gmail or login email" type="email" value={form.login_email} onChange={e => set('login_email', e.target.value)} placeholder="name@gmail.com" autoComplete="off" maxLength={200} />
                  <div>
                    <label htmlFor="sb-pw" style={{ display: 'block', marginBottom: 5 }}>{hasPw ? 'New password' : 'Password'}</label>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input id="sb-pw" type={seePw ? 'text' : 'password'} value={form.password} autoComplete="new-password" maxLength={500} spellCheck={false} style={{ minWidth: 0 }}
                        onChange={e => setForm(f => ({ ...f, password: e.target.value, clearPassword: false }))} placeholder={hasPw ? (form.clearPassword ? 'Will be removed' : 'Leave empty to keep it') : ''} />
                      <button type="button" className="fk-icon" onClick={() => setSeePw(v => !v)} aria-label={seePw ? 'Hide what you type' : 'Show what you type'}>{seePw ? <EyeOff size={17} /> : <Eye size={17} />}</button>
                    </div>
                  </div>
                </div>
                <div className="fk-note" style={{ marginTop: 12 }}>
                  <Lock size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} aria-hidden="true" />Kept locked. Seeing it needs a back office password. Two-step codes (2FA) will be added here later.
                  {hasPw && <button type="button" className="sb-mini" onClick={() => setForm(f => ({ ...f, password: '', clearPassword: !f.clearPassword }))}>{form.clearPassword ? 'Keep the saved password' : 'Remove the saved password'}</button>}
                </div>
              </Section>

              <Section title="Price and dates">
                <Segmented label="How you pay" value={form.billing} onChange={v => setTime('billing', v)} fill options={[['month', 'Monthly'], ['year', 'Yearly'], ['other', 'Months']]} />
                <div className="fk-grid" style={{ marginTop: 14 }}>
                  {form.billing === 'other' && <div className={`wide ${red('months')}`}><Input label="How many months" type="number" inputMode="numeric" min="1" max="120" step="1" value={form.months} onChange={e => setTime('months', e.target.value)} /></div>}
                  <div className={red('price')}><Input label={`Price for ${form.billing === 'month' ? 'a month' : form.billing === 'year' ? 'a year' : goodMonths(form) ? `all ${monthsOf(form)} months` : 'the whole time'}`} type="number" inputMode="decimal" min="0" step="0.01" value={form.price} onChange={e => set('price', e.target.value)} placeholder="0.00" /></div>
                  <div><div style={{ fontSize: 13, fontWeight: 500, color: '#4a443b', marginBottom: 5 }}>Currency</div>
                    <Segmented label="Currency" value={form.currency} onChange={v => set('currency', v)} fill options={[['USD', 'USD'], ['MVR', 'MVR']]} /></div>
                  <div className={red('start_date')}><Input label="Start date" type="date" value={form.start_date} onChange={e => setTime('start_date', e.target.value)} /></div>
                  <div className={red('expires_on')}><Input label="Expire date" type="date" value={form.expires_on} onChange={e => setExpires(e.target.value)} /></div>
                  {form.renews && <div className={red('renews_on')}><Input label="Renew date" type="date" value={renewDate} onChange={e => setRenewDate(e.target.value)} /></div>}
                </div>
                <label className="fk-switch" style={{ marginTop: 12 }}>
                  <input type="checkbox" role="switch" checked={form.renews} onChange={e => setRenews(e.target.checked)} />
                  <span>Renews by itself</span>
                </label>
                <div className="fk-note">{form.renews ? 'The renew date is the same as the expire date unless you change it. Both move forward by themselves each time.'
                  : form.expires_on && form.expires_on < today ? 'That expire date has passed, so it will show as Expired.'
                  : 'It works until the expire date, then shows as Expired.'}</div>
              </Section>
            </div>
          </div>
        </Modal>
      )}

      {asking && (
        <Modal title="Show password" subtitle={asking.name} onClose={() => setAsking(null)} width={420}>
          <form className="fk" onSubmit={reveal}>
            <FormStyles />
            <div className={askError ? 'bad' : ''}>
              <Input label="Your own back office password" type="password" autoComplete="current-password" autoFocus value={confirm} onChange={e => { setConfirm(e.target.value); setAskError('') }} />
            </div>
            <div className={askError ? 'fk-bad' : 'fk-note'} role={askError ? 'alert' : undefined} style={{ margin: '8px 0 18px', fontSize: 12.5 }}>{askError || `It hides again after ${HIDE_AFTER} seconds. Every look is written in the Audit Log.`}</div>
            <div className="fk-foot">
              <button type="button" className="ghost" onClick={() => setAsking(null)}>Cancel</button>
              <button type="submit" disabled={!confirm || busy}>{busy ? 'Checking…' : 'Show password'}</button>
            </div>
          </form>
        </Modal>
      )}
      <Toasts toasts={toast.toasts} />
    </div>
  )
}
