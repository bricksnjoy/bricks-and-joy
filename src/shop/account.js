// The signed-in shopper's account: the Joy Club (points, vouchers, tiers,
// history, referrals, Build Showcase), orders with their progress, and saved
// delivery addresses. Everything about points comes from the server
// (server/lib/loyalty.js); this file only shows it.

import React, { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { uploadImage } from '../lib/uploadImage'
import { money, num, Field } from './core'
import { netOf } from '../lib/money'
import { CheckCircle2, Copy, Check, Gift, Upload, Package, ChevronRight, Trash2, Star, MapPin, Clock } from 'lucide-react'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const ISLANDS = ['Malé', 'Hulhumalé', 'Villimalé']
const day = d => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const vLabel = v => (v.kind === 'percent' ? `${num(v.value)}% off` : money(v.value))
const REF_KEY = 'bnj_ref'

// ── Joining ─────────────────────────────────────────────────────────────────

export function JoinCard({ rules, profile, onJoined }) {
  const [f, setF] = useState({
    phone: (profile.phone || '').replace(/\D/g, '').slice(-7), month: '', opt_in: true,
    referral: (() => { try { return localStorage.getItem(REF_KEY) || '' } catch { return '' } })(),
  })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function join() {
    setBusy(true); setErr('')
    const { data, error } = await supabase.loyalty.post('join', {
      phone: f.phone, birthday_month: f.month || null, opt_in: f.opt_in, referral: f.referral, name: profile.full_name,
    })
    setBusy(false)
    if (error) { setErr(error.message); return }
    try { localStorage.removeItem(REF_KEY) } catch { /* fine */ }
    onJoined(data)
  }
  return (
    <div className="joy-join">
      <div className="joy-kicker">{rules.club}</div>
      <div className="joy-big">Join and get <b>{rules.actions.join}</b> {rules.points_name} to start</div>
      <p className="joy-small">
        1 point for every MVR {rules.earn_per_mvr} you spend. Every {rules.voucher_points} points become a
        {' '}{money(rules.voucher_value)} voucher — automatically.
      </p>
      <div className="joy-form">
        <input value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} inputMode="tel" placeholder="Mobile number (7 digits)" />
        <select value={f.month} onChange={e => setF({ ...f, month: e.target.value })}>
          <option value="">Birthday month (yours or your child’s)</option>
          {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
        <input value={f.referral} onChange={e => setF({ ...f, referral: e.target.value.toUpperCase() })} placeholder="Friend’s referral code (optional)" />
        <label><input type="checkbox" checked={f.opt_in} onChange={e => setF({ ...f, opt_in: e.target.checked })} /> Send me offers by WhatsApp or email (+{rules.actions.optin} points)</label>
      </div>
      {err && <div className="joy-err">{err}</div>}
      <button className="joy-btn" disabled={busy || f.phone.replace(/\D/g, '').length < 7} onClick={join}>{busy ? 'Joining…' : `Join the ${rules.club}`}</button>
      <div className="joy-fine">Your mobile number is your member number, so we can add points to orders you place by DM too.</div>
    </div>
  )
}

// ── The hero: points and tier ───────────────────────────────────────────────

export function JoyPoints({ joy }) {
  const { rules, member: s } = joy
  const toVoucher = Math.min(100, (Math.max(0, s.balance) / rules.voucher_points) * 100)
  return (
    <div className="acctp-pts">
      <div className="n">{s.balance.toLocaleString()}<span>{rules.points_name.toUpperCase()}</span></div>
      <div className="acctp-bar"><span style={{ width: `${toVoucher}%` }} /></div>
      <div className="acctp-barlbl">
        <span>{Math.max(0, s.balance)} / {rules.voucher_points}</span>
        <span>{s.toNextVoucher} TO YOUR NEXT {money(rules.voucher_value).toUpperCase()} VOUCHER</span>
      </div>
      {s.pending > 0 && <div className="joy-pending"><Clock size={13} /> {s.pending} more on the way — they arrive {rules.pending_days} days after delivery</div>}
    </div>
  )
}

export function JoyTier({ joy }) {
  const { member: s } = joy
  const t = s.tier, next = s.nextTier
  const pct = next ? Math.min(100, ((s.qualifying - num(t.min)) / (num(next.min) - num(t.min))) * 100) : 100
  return (
    <div className="acctp-benefits">
      <div className="bh">{t.name.toUpperCase()} MEMBER{num(t.multiplier) > 1 ? ` · ${t.multiplier}× POINTS` : ''}</div>
      {(t.perks || []).map((p, i) => <div key={i} className="acctp-benefit"><CheckCircle2 size={14} color="#1D9E75" /> {p}</div>)}
      {next && (
        <div className="joy-next">
          <div className="joy-next-bar"><span style={{ width: `${pct}%` }} /></div>
          {Math.max(0, num(next.min) - s.qualifying)} points to <b>{next.name}</b>{num(next.unlock) > 0 ? ` and a ${money(next.unlock)} voucher` : ''}
        </div>
      )}
    </div>
  )
}

// ── The Joy Club panel: vouchers, ways to earn, referral, photos, history ───

export function JoyPanel({ joy, setMember }) {
  const { rules, member: s } = joy
  const [copied, setCopied] = useState('')
  const [tab, setTab] = useState('vouchers')
  const copy = (t, k) => { try { navigator.clipboard?.writeText(t) } catch { /* fine */ } setCopied(k); setTimeout(() => setCopied(''), 1500) }
  const link = `${window.location.origin}/?ref=${s.member.referral_code}`
  const active = s.vouchers.filter(v => v.status === 'active' || v.status === 'reserved')
  const done = a => s.history.some(h => h.kind === 'action' && h.action === a)
  const A = rules.actions
  const earn = [
    [`Join the ${rules.club}`, A.join, done('join')],
    ['Complete your profile — name, island and birthday month', A.profile, done('profile')],
    ['Say yes to offers by WhatsApp or email', A.optin, done('optin')],
    [`Review a toy you bought (up to ${A.review_per_year} a year)`, A.review],
    [`Share a photo of your finished build (up to ${A.showcase_per_month} a month)`, A.showcase],
    [`Refer a friend — when their first order is delivered (up to ${A.referral_per_year} a year)`, A.referral],
  ]
  return (
    <div id="acctp-joy" className="acctp-panel">
      <div className="acctp-panel-h">{rules.club.toUpperCase()}</div>
      <div className="joy-tabs">
        {[['vouchers', `Vouchers${active.length ? ` (${active.length})` : ''}`], ['earn', 'Earn more'], ['history', 'History']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      {tab === 'vouchers' && (active.length === 0 ? (
        <div className="joy-empty"><Gift size={30} color="#e5dcc9" /><div>No vouchers yet — {s.toNextVoucher} more points and your first {money(rules.voucher_value)} voucher appears here.</div></div>
      ) : (
        <div className="joy-vouchers">
          {active.map(v => (
            <div key={v.id} className={'joy-v' + (v.status === 'reserved' ? ' held' : '')}>
              <div className="amt">{vLabel(v)}</div>
              <div className="meta">
                <div>{v.source === 'birthday' ? 'Birthday month' : v.source === 'tier' ? 'Tier reward' : v.source === 'manual' ? 'A gift from us' : 'From your points'}</div>
                <div className="code" onClick={() => copy(v.code, v.id)}>{v.code} {copied === v.id ? <Check size={12} /> : <Copy size={12} />}</div>
                <div className="exp">{v.status === 'reserved' ? `On order ${v.invoice}` : `Use by ${day(v.expires_at)}`}</div>
              </div>
            </div>
          ))}
          <div className="joy-fine">Tick a voucher at checkout (orders from {money(rules.min_order)}, up to {rules.max_vouchers} per order), or give the code when you order by DM.</div>
        </div>
      ))}

      {tab === 'earn' && (<>
        <div className="joy-earn">
          <div className="row"><span>Every MVR {rules.earn_per_mvr} you spend on toys</span><b>1{num(s.tier.multiplier) > 1 ? ` × ${s.tier.multiplier}` : ''}</b></div>
          {earn.map(([label, pts, isDone]) => (
            <div key={label} className={'row' + (isDone ? ' done' : '')}><span>{isDone && <CheckCircle2 size={13} color="#1D9E75" />} {label}</span><b>+{pts}</b></div>
          ))}
          <div className="joy-fine">Bonus points (everything but orders and referrals) add up to {rules.engagement_cap} a year — {s.engagementLeft} left.</div>
        </div>
        <div className="joy-ref">
          <div className="joy-sub">Your referral code</div>
          <div className="joy-refcode" onClick={() => copy(s.member.referral_code, 'code')}>{s.member.referral_code} {copied === 'code' ? <Check size={14} /> : <Copy size={14} />}</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button className="joy-btn ghost" onClick={() => copy(link, 'link')}>{copied === 'link' ? 'Link copied' : 'Copy invite link'}</button>
            <a className="joy-btn ghost" href={`https://wa.me/?text=${encodeURIComponent(`Join the Bricks & Joy ${rules.club} with my code ${s.member.referral_code}: ${link}`)}`} target="_blank" rel="noreferrer">Share on WhatsApp</a>
          </div>
          {s.referred > 0 && <div className="joy-fine">{s.referred} friend{s.referred === 1 ? '' : 's'} joined with your code.</div>}
        </div>
        <Showcase s={s} rules={rules} setMember={setMember} />
        <Birthday s={s} setMember={setMember} />
      </>)}

      {tab === 'history' && (
        <div className="joy-hist">
          {s.history.length === 0 && <div className="joy-empty">Nothing yet.</div>}
          {s.history.map(h => (
            <div key={h.id} className={'row' + (h.status === 'void' ? ' void' : '')}>
              <div>
                <div className="what">{h.note || h.kind}</div>
                <div className="when">{day(h.created_at)}{h.status === 'pending' ? ` · arrives ${day(h.available_at)}` : h.status === 'void' ? ' · cancelled' : ''}</div>
              </div>
              <b className={h.points < 0 ? 'neg' : h.status === 'pending' ? 'pend' : ''}>{h.points > 0 ? '+' : ''}{h.points}</b>
            </div>
          ))}
          <div className="joy-fine">Points last {rules.expiry_months} months; vouchers {rules.voucher_days} days.</div>
        </div>
      )}
    </div>
  )
}

function Showcase({ s, rules, setMember }) {
  const [busy, setBusy] = useState(false)
  const [caption, setCaption] = useState('')
  const [mayUse, setMayUse] = useState(true)
  const [msg, setMsg] = useState('')
  async function send(file) {
    if (!file) return
    setBusy(true); setMsg('')
    try {
      const { url } = await uploadImage(file, { prefix: 'web' })
      if (!url) throw new Error('Could not read that picture')
      const { data, error } = await supabase.loyalty.post('showcase', { photo_url: url, caption, may_use: mayUse })
      if (error) throw new Error(error.message)
      setMember(data); setCaption(''); setMsg(`Thanks! We’ll add ${rules.actions.showcase} points once we’ve had a look.`)
    } catch (e) { setMsg(e.message) } finally { setBusy(false) }
  }
  return (
    <div className="joy-show">
      <div className="joy-sub">Build Showcase</div>
      <div className="joy-fine" style={{ marginTop: 0 }}>Show us a set you finished — no faces, please — and get +{rules.actions.showcase} points.</div>
      <input className="joy-cap" value={caption} onChange={e => setCaption(e.target.value)} placeholder="What did you build? (optional)" />
      <label className="joy-check"><input type="checkbox" checked={mayUse} onChange={e => setMayUse(e.target.checked)} /> You may share it on Bricks & Joy’s page</label>
      <label className="joy-btn ghost" style={{ cursor: busy ? 'default' : 'pointer' }}>
        <Upload size={14} /> {busy ? 'Uploading…' : 'Upload a photo'}
        <input type="file" accept="image/*" hidden disabled={busy} onChange={e => send(e.target.files?.[0])} />
      </label>
      {msg && <div className="joy-fine">{msg}</div>}
      {s.showcase.length > 0 && (
        <div className="joy-shots">
          {s.showcase.map(x => (
            <div key={x.id} className="shot"><img src={x.photo_url} alt="" /><span className={x.status}>{x.status === 'pending' ? 'Waiting' : x.status === 'approved' ? 'Approved' : 'Not used'}</span></div>
          ))}
        </div>
      )}
    </div>
  )
}

function Birthday({ s, setMember }) {
  const [month, setMonth] = useState('')
  if (s.member.birthday_month) {
    return <div className="joy-fine" style={{ textAlign: 'center', marginTop: 16 }}>🎂 Your birthday month is {MONTHS[s.member.birthday_month - 1]} — a {s.tier.birthday}% off voucher arrives then.</div>
  }
  async function save() {
    const { data, error } = await supabase.loyalty.post('me', { birthday_month: month })
    if (error) alert(error.message); else setMember(data)
  }
  return (
    <div className="joy-show">
      <div className="joy-sub">Birthday month</div>
      <div className="joy-fine" style={{ marginTop: 0 }}>Yours or your child’s — chosen once. You get {s.tier.birthday}% off one order that month.</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <select className="joy-cap" value={month} onChange={e => setMonth(e.target.value)}>
          <option value="">Pick a month</option>
          {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
        <button className="joy-btn" disabled={!month} onClick={save}>Save</button>
      </div>
    </div>
  )
}

// ── Orders, with where each one is ──────────────────────────────────────────

const STEPS = ['Placed', 'Confirmed', 'On the way', 'Delivered']
const stepOf = st => ({ review: 0, pending: 1, created: 1, transit: 2, delivered: 3 }[st] ?? 0)

export function OrdersPanel({ orders, joy, navigate }) {
  const [open, setOpen] = useState(null)
  const map = new Map()
  for (const o of orders) {
    const k = o.invoice_number || o.id
    if (!map.has(k)) map.set(k, { key: k, invoice: o.invoice_number, date: o.order_date, rows: [] })
    map.get(k).rows.push(o)
  }
  const invoices = [...map.values()]
  const earned = inv => (joy?.member?.history || []).filter(h => h.invoice === inv && (h.kind === 'order' || h.kind === 'reversal') && h.status !== 'void')
  return (
    <div id="acctp-orders" className="acctp-panel">
      <div className="acctp-panel-h">ORDERS</div>
      {invoices.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '40px 10px', color: '#9a9186' }}>
          <Package size={34} color="#e5dcc9" />
          <div style={{ marginTop: 10, fontWeight: 600, color: '#77706a' }}>You haven't made any orders yet.</div>
          <div style={{ fontSize: 13, color: '#a79a80', marginTop: 2 }}>When you order, it'll show up here.</div>
          <button className="sh-btn sh-btn-o" style={{ marginTop: 16 }} onClick={() => navigate('/products')}>Start shopping</button>
        </div>
      ) : invoices.map(inv => {
        const live = inv.rows.filter(r => r.status !== 'cancelled')
        const cancelled = live.length === 0
        const status = cancelled ? 'cancelled' : live.reduce((lo, r) => (stepOf(r.status) < stepOf(lo) ? r.status : lo), live[0].status)
        const step = stepOf(status)
        const total = live.reduce((s, r) => s + netOf(r), 0)
        const off = live.reduce((s, r) => s + num(r.discount), 0)
        const pts = earned(inv.invoice)
        const ptsNow = pts.reduce((s, h) => s + h.points, 0)
        const isOpen = open === inv.key
        const head = inv.rows[0]
        return (
          <div key={inv.key} className={'ord' + (isOpen ? ' open' : '')}>
            <button className="ord-head" onClick={() => setOpen(isOpen ? null : inv.key)}>
              <div style={{ minWidth: 0 }}>
                <b>{inv.invoice || 'Order'}</b>
                <div className="ord-items">{inv.rows.filter(r => r.product_id).map(r => `${r.product_name} ×${r.qty}`).join(', ')}</div>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <span className={'ord-st ' + status}>{cancelled ? 'Cancelled' : STEPS[step]}</span>
                <div className="ord-tot">{money(total)}</div>
              </div>
              <ChevronRight size={16} color="#bbb" style={{ transform: isOpen ? 'rotate(90deg)' : 'none', transition: 'transform .15s', flexShrink: 0 }} />
            </button>
            {isOpen && (
              <div className="ord-body">
                {!cancelled && (
                  <div className="ord-steps">
                    {STEPS.map((l, i) => <div key={l} className={i <= step ? 'on' : ''}><i />{l}</div>)}
                  </div>
                )}
                {inv.rows.map(r => (
                  <div key={r.id} className={'ord-line' + (r.status === 'cancelled' ? ' gone' : '')}>
                    <span>{r.product_name}{r.qty > 1 ? ` × ${r.qty}` : ''}</span><span>{money(num(r.total_price))}</span>
                  </div>
                ))}
                {off > 0 && <div className="ord-line"><span>Discounts</span><span>−{money(off)}</span></div>}
                <div className="ord-line tot"><span>Total</span><span>{money(total)}</span></div>
                <div className="ord-meta">
                  Ordered {day(inv.date)} · {head.payment_method || 'Payment'} · {head.payment_status === 'paid' ? 'Paid' : head.slip_status === 'resend' ? 'New slip needed' : 'Not paid yet'}
                  {head.delivery_date ? ` · delivery ${day(head.delivery_date)}${head.delivery_time ? ` ${head.delivery_time}` : ''}` : ''}
                </div>
                {pts.length > 0 && (
                  <div className="ord-pts"><Star size={13} /> {ptsNow > 0 ? '+' : ''}{ptsNow} {joy.rules.points_name}{pts.some(h => h.status === 'pending') ? ` — arrive ${day(pts[0].available_at)}` : ''}</div>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ── Saved addresses ─────────────────────────────────────────────────────────

export function AddressesPanel() {
  const [list, setList] = useState([])
  const [edit, setEdit] = useState(null)   // null | {} (new) | address
  const [err, setErr] = useState('')
  const load = () => supabase.from('customer_addresses').select('*').order('is_default', { ascending: false }).order('created_at', { ascending: true })
    .then(({ data }) => setList(data || []))
  useEffect(() => { load() }, [])
  async function save() {
    setErr('')
    if (!edit.address?.trim()) { setErr('Enter the address'); return }
    const row = { label: edit.label?.trim() || 'Home', island: edit.island || '', address: edit.address.trim(), landmark: edit.landmark?.trim() || null, is_default: !!edit.is_default || !list.length }
    if (row.is_default) await Promise.all(list.filter(a => a.is_default && a.id !== edit.id).map(a => supabase.from('customer_addresses').update({ is_default: false }).eq('id', a.id)))
    const { error } = edit.id
      ? await supabase.from('customer_addresses').update(row).eq('id', edit.id)
      : await supabase.from('customer_addresses').insert(row)
    if (error) { setErr(error.message); return }
    setEdit(null); load()
  }
  async function remove(a) {
    if (!window.confirm(`Delete “${a.label}”?`)) return
    await supabase.from('customer_addresses').delete().eq('id', a.id); load()
  }
  return (
    <div id="acctp-addr" className="acctp-panel">
      <div className="acctp-panel-h">ADDRESSES</div>
      <div style={{ fontSize: 12.5, color: '#8a8278', marginBottom: 10 }}>Pick one at checkout with a single tap.</div>
      {list.map(a => (
        <div key={a.id} className="addr">
          <MapPin size={15} color="#b8740a" />
          <div style={{ flex: 1, minWidth: 0 }}>
            <b>{a.label}</b>{a.is_default && <span className="addr-def">Default</span>}
            <div>{[a.address, a.island].filter(Boolean).join(', ')}{a.landmark ? ` · ${a.landmark}` : ''}</div>
          </div>
          <button onClick={() => setEdit(a)}>Edit</button>
          <button onClick={() => remove(a)} aria-label="Delete"><Trash2 size={14} /></button>
        </div>
      ))}
      {edit ? (
        <div style={{ marginTop: 10 }}>
          <Field label="Name for it"><input value={edit.label || ''} onChange={e => setEdit({ ...edit, label: e.target.value })} placeholder="Home, Office, Grandma's…" /></Field>
          <Field label="Island">
            <select value={edit.island || ''} onChange={e => setEdit({ ...edit, island: e.target.value })}>
              <option value="">Pick one</option>{ISLANDS.map(i => <option key={i}>{i}</option>)}
            </select>
          </Field>
          <Field label="Address"><input value={edit.address || ''} onChange={e => setEdit({ ...edit, address: e.target.value })} placeholder="House / street" /></Field>
          <Field label="Landmark (optional)"><input value={edit.landmark || ''} onChange={e => setEdit({ ...edit, landmark: e.target.value })} placeholder="e.g. near Sifco" /></Field>
          <label className="joy-check"><input type="checkbox" checked={!!edit.is_default} onChange={e => setEdit({ ...edit, is_default: e.target.checked })} /> Use this one first</label>
          {err && <div className="joy-err">{err}</div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button className="sh-btn sh-btn-o" onClick={save}>Save address</button>
            <button className="sh-btn" style={{ background: 'none', color: '#888' }} onClick={() => setEdit(null)}>Cancel</button>
          </div>
        </div>
      ) : (
        <button className="joy-btn ghost" style={{ marginTop: 10 }} onClick={() => setEdit({})}>+ Add an address</button>
      )}
    </div>
  )
}

export const ACCOUNT_CSS = `
  .joy-join{ text-align:left; max-width:440px; margin:0 auto; }
  .joy-kicker{ font-size:11px; font-weight:800; letter-spacing:1.4px; text-transform:uppercase; color:#b8740a; }
  .joy-big{ font-size:24px; font-weight:800; color:#0d1b2a; margin:6px 0 6px; line-height:1.2; }
  .joy-big b{ color:#ff7a00; }
  .joy-small{ font-size:13px; color:#6f665c; margin:0 0 12px; line-height:1.5; }
  .joy-form{ display:flex; flex-direction:column; gap:8px; }
  .joy-form input, .joy-form select, .joy-cap{ width:100%; box-sizing:border-box; border:1px solid #d9d0c1; background:#fff; border-radius:8px; padding:11px 12px; font-size:13.5px; font-family:inherit; }
  .joy-form label, .joy-check{ display:flex; gap:8px; align-items:center; font-size:12.5px; color:#5d554c; margin:4px 0; }
  .joy-form label input, .joy-check input{ width:auto; accent-color:#FFA500; }
  .joy-btn{ display:inline-flex; align-items:center; justify-content:center; gap:6px; margin-top:10px; background:#0d1b2a; color:#fff; border:none; border-radius:99px; padding:12px 22px; font-weight:700; font-size:13px; cursor:pointer; font-family:inherit; text-decoration:none; }
  .joy-btn:disabled{ opacity:.45; cursor:default; }
  .joy-btn.ghost{ background:#fff; color:#0d1b2a; border:1px solid #d9d0c1; }
  .joy-err{ color:#c62828; font-size:12.5px; margin-top:8px; font-weight:600; }
  .joy-fine{ font-size:11.5px; color:#9a8f80; margin-top:10px; line-height:1.5; }
  .joy-pending{ display:inline-flex; gap:6px; align-items:center; margin-top:12px; font-size:12px; color:#8a7a58; }
  .joy-next{ font-size:12.5px; color:#6f665c; margin-top:6px; }
  .joy-next-bar{ height:4px; background:#fff; border-radius:99px; overflow:hidden; margin-bottom:6px; }
  .joy-next-bar span{ display:block; height:100%; background:#0d1b2a; }
  .joy-tabs{ display:flex; gap:18px; border-bottom:1px solid #f0ebe3; margin:6px 0 14px; }
  .joy-tabs button{ background:none; border:none; padding:10px 0; font-family:inherit; font-size:12.5px; font-weight:700; letter-spacing:.4px; text-transform:uppercase; color:#9a8f80; cursor:pointer; border-bottom:2px solid transparent; margin-bottom:-1px; }
  .joy-tabs button.on{ color:#0d1b2a; border-bottom-color:#0d1b2a; }
  .joy-empty{ text-align:center; color:#9a8f80; font-size:13px; padding:26px 10px; display:flex; flex-direction:column; align-items:center; gap:8px; }
  .joy-vouchers{ display:grid; gap:10px; }
  .joy-v{ display:flex; gap:14px; align-items:center; border:2px dashed #FFA500; border-radius:12px; padding:12px 16px; background:#fffaf0; }
  .joy-v.held{ border-color:#ccc; background:#fafafa; }
  .joy-v .amt{ font-size:22px; font-weight:900; color:#0d1b2a; min-width:110px; }
  .joy-v .meta{ font-size:12.5px; color:#6f665c; }
  .joy-v .code{ font-weight:800; letter-spacing:1px; color:#0d1b2a; cursor:pointer; display:inline-flex; gap:5px; align-items:center; }
  .joy-v .exp{ color:#9a8f80; font-size:11.5px; }
  .joy-earn .row, .joy-hist .row{ display:flex; justify-content:space-between; gap:12px; align-items:center; padding:9px 0; border-bottom:1px solid #f5f1ea; font-size:13px; }
  .joy-earn .row span{ display:flex; gap:6px; align-items:center; }
  .joy-earn .row.done{ color:#9a8f80; }
  .joy-earn .row b{ color:#1D9E75; white-space:nowrap; }
  .joy-hist .what{ font-size:13px; color:#333; }
  .joy-hist .when{ font-size:11.5px; color:#9a8f80; }
  .joy-hist b{ color:#1D9E75; } .joy-hist b.neg{ color:#c62828; } .joy-hist b.pend{ color:#b8740a; }
  .joy-hist .row.void{ opacity:.45; text-decoration:line-through; }
  .joy-sub{ font-size:12px; font-weight:800; letter-spacing:.6px; text-transform:uppercase; color:#0d1b2a; margin-bottom:6px; }
  .joy-ref{ text-align:center; margin-top:20px; padding:16px; background:#faf6ef; border-radius:12px; }
  .joy-refcode{ font-size:26px; font-weight:900; letter-spacing:3px; color:#0d1b2a; cursor:pointer; display:inline-flex; gap:8px; align-items:center; }
  .joy-show{ margin-top:18px; padding-top:16px; border-top:1px solid #f0ebe3; }
  .joy-show .joy-cap{ margin-top:8px; }
  .joy-shots{ display:flex; gap:8px; flex-wrap:wrap; margin-top:10px; }
  .joy-shots .shot{ position:relative; width:76px; height:76px; border-radius:8px; overflow:hidden; background:#f4f1ec; }
  .joy-shots img{ width:100%; height:100%; object-fit:cover; }
  .joy-shots span{ position:absolute; left:0; right:0; bottom:0; font-size:9.5px; font-weight:700; text-align:center; color:#fff; background:rgba(0,0,0,.55); padding:2px; }
  .joy-shots span.approved{ background:rgba(29,158,117,.85); }
  .ord{ border-bottom:1px solid #f2ede4; }
  .ord-head{ width:100%; display:flex; gap:12px; align-items:center; justify-content:space-between; padding:14px 0; background:none; border:none; cursor:pointer; text-align:left; font-family:inherit; }
  .ord-head b{ font-size:14px; }
  .ord-items{ font-size:12.5px; color:#77706a; margin-top:2px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .ord-st{ font-size:11px; font-weight:700; padding:3px 9px; border-radius:99px; background:#fdf3e2; color:#b8740a; }
  .ord-st.delivered{ background:#e6f6ef; color:#1D9E75; } .ord-st.transit{ background:#e3eefc; color:#1565c0; } .ord-st.cancelled{ background:#fdecec; color:#c62828; }
  .ord-tot{ font-size:13px; font-weight:700; margin-top:4px; }
  .ord-body{ padding:0 0 16px; }
  .ord-steps{ display:grid; grid-template-columns:repeat(4,1fr); margin:4px 0 14px; }
  .ord-steps div{ font-size:11px; color:#b5ab9c; text-align:center; position:relative; padding-top:16px; }
  .ord-steps i{ position:absolute; top:3px; left:50%; width:10px; height:10px; margin-left:-5px; border-radius:50%; background:#e6dfd3; }
  .ord-steps div::before{ content:''; position:absolute; top:7px; left:-50%; width:100%; height:2px; background:#e6dfd3; }
  .ord-steps div:first-child::before{ display:none; }
  .ord-steps div.on{ color:#0d1b2a; font-weight:700; } .ord-steps div.on i, .ord-steps div.on::before{ background:#1D9E75; }
  .ord-line{ display:flex; justify-content:space-between; font-size:13px; padding:4px 0; color:#444; }
  .ord-line.gone{ text-decoration:line-through; color:#bbb; }
  .ord-line.tot{ font-weight:800; border-top:1px solid #f0ebe3; margin-top:4px; padding-top:8px; }
  .ord-meta{ font-size:12px; color:#9a8f80; margin-top:8px; }
  .ord-pts{ display:inline-flex; gap:6px; align-items:center; margin-top:8px; font-size:12.5px; font-weight:700; color:#b8740a; }
  .addr{ display:flex; gap:10px; align-items:center; padding:10px 0; border-bottom:1px solid #f5f1ea; font-size:13px; color:#555; }
  .addr b{ color:#0d1b2a; }
  .addr button{ background:none; border:none; color:#b8740a; cursor:pointer; font-family:inherit; font-size:12.5px; font-weight:600; }
  .addr-def{ font-size:10px; font-weight:800; background:#e6f6ef; color:#1D9E75; padding:2px 7px; border-radius:99px; margin-left:6px; }
`
