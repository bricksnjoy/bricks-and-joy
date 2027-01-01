// The signed-in shopper's account: the Joy Club (points, vouchers, tiers,
// history, referrals, Build Showcase), orders with their progress, and saved
// delivery addresses. Everything about points comes from the server
// (server/lib/loyalty.js); this file only shows it.

import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'
import { uploadImage } from '../lib/uploadImage'
import { money, num, Field, DateField, isPastDate, useShop, ProductImage, pressable } from './core'
import { netOf } from '../lib/money'
import { CheckCircle2, Copy, Check, Gift, Package, ChevronRight, ChevronLeft, ChevronDown, Trash2, Star, MapPin, Clock, ShoppingBag, UserRound, Mail, Camera, Users } from 'lucide-react'
import { TierBrick, TierCards, tierLook } from './tiers'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
// Delivered to the door. Every other island, Villimalé included, goes by boat.
const ISLANDS = ['Malé', 'Hulhumalé']
const day = d => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const vLabel = v => (v.kind === 'percent' ? `${num(v.value)}% off` : money(v.value))
const REF_KEY = 'bnj_ref'
// Where a member lives picks the time zone of their birthday (the server keeps
// the same list in server/lib/loyalty.js)
export const REGION_NAMES = ['Maldives', 'Sri Lanka', 'India', 'Bangladesh', 'Pakistan', 'United Arab Emirates', 'Saudi Arabia', 'Qatar',
  'Malaysia', 'Singapore', 'Thailand', 'China', 'Japan', 'Australia', 'United Kingdom', 'Germany', 'Turkey', 'United States', 'Canada']
const bdayLabel = m => (m.birthday_month ? `${m.birthday_day ? m.birthday_day + ' ' : ''}${MONTHS[m.birthday_month - 1]}` : '')

// ── Joining ─────────────────────────────────────────────────────────────────

export function JoinCard({ rules, profile, onJoined }) {
  const [f, setF] = useState({
    phone: (profile.phone || '').replace(/\D/g, '').slice(-7), dob: profile.dob || '', opt_in: true,
    referral: (() => { try { return localStorage.getItem(REF_KEY) || '' } catch { return '' } })(),
  })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [showCode, setShowCode] = useState(!!f.referral)
  async function join(e) {
    e.preventDefault()
    if (f.phone.replace(/\D/g, '').length < 7) { setErr('Enter your 7-digit mobile number'); return }
    if (f.dob && !isPastDate(f.dob)) { setErr('Check the birthday: day, month, then year'); return }
    setBusy(true); setErr('')
    const { data, error } = await supabase.loyalty.post('join', {
      phone: f.phone, birthday: f.dob || null, region: profile.region || 'Maldives', opt_in: f.opt_in, referral: f.referral, name: profile.full_name,
    })
    setBusy(false)
    if (error) { setErr(error.message); return }
    try { localStorage.removeItem(REF_KEY) } catch { /* fine */ }
    onJoined(data, f.dob || null, f.opt_in)
  }
  return (
    <>
      <div className="jn-pitch">
        <div className="joy-kicker">{rules.club}</div>
        <div className="jn-big">Join and get <b>{rules.actions.join} {rules.points_name}</b> to start</div>
        <p className="jn-sub">
          Earn 1 point for every MVR {rules.earn_per_mvr} you spend. Every {rules.voucher_points} points
          become a {money(rules.voucher_value)} voucher.
        </p>
        <div className="jn-brick"><TierBrick level={0} size={220} /></div>
      </div>
      <form className="jn-card" onSubmit={join} noValidate>
        <label className="jn-f">
          <span className="jn-l">Mobile number</span>
          <input type="tel" value={f.phone} onChange={e => { setErr(''); setF({ ...f, phone: e.target.value }) }} autoComplete="tel-national" placeholder="7 digits" />
        </label>
        {!profile.dob && (
          <label className="jn-f">
            <span className="jn-l">Birthday <i>yours or your child’s, for a birthday discount</i></span>
            <DateField value={f.dob} onChange={dob => { setErr(''); setF({ ...f, dob }) }} />
          </label>
        )}
        {showCode ? (
          <label className="jn-f">
            <span className="jn-l">Friend’s code <i>optional</i></span>
            <input value={f.referral} onChange={e => setF({ ...f, referral: e.target.value.toUpperCase() })} autoCapitalize="characters" autoComplete="off" />
          </label>
        ) : <button type="button" className="jn-code" onClick={() => setShowCode(true)}>Have a friend’s code?</button>}
        <label className="jn-tick">
          <input type="checkbox" checked={f.opt_in} onChange={e => setF({ ...f, opt_in: e.target.checked })} />
          <span>Send me offers by WhatsApp or email <b>+{rules.actions.optin} {rules.points_name}</b></span>
        </label>
        {err && <div className="joy-err" role="alert">{err}</div>}
        <button className="jn-btn" disabled={busy}>{busy ? 'Joining…' : `Join the ${rules.club}`}</button>
        <div className="jn-fine">Your mobile number is your member number, so orders by DM earn points too.</div>
      </form>
    </>
  )
}

// ── Points for orders from before they joined ───────────────────────────────
// A gift over the hero until they are claimed; opening it shows what is inside.

const GiftBox = ({ className, width }) => (
  <svg className={'clm-gift ' + (className || '')} width={width} viewBox="0 0 104 112" aria-hidden="true">
    <rect x="12" y="46" width="80" height="58" rx="8" fill="#FFF1DA" stroke="#F2C879" strokeWidth="2" />
    <rect x="44" y="46" width="16" height="58" fill="#E4675F" />
    <g className="lid">
      <rect x="6" y="32" width="92" height="22" rx="7" fill="#FFE0A3" />
      <rect x="44" y="32" width="16" height="22" fill="#E4675F" />
      <path d="M52 32C30 30 22 8 36 6c10-1 15 14 16 26C53 20 58 5 68 6c14 2 6 24-16 26Z" fill="#E4675F" stroke="#fff" strokeWidth="3" strokeLinejoin="round" />
    </g>
  </svg>
)

export function ClaimPast({ joy, onMember }) {
  const past = joy.member?.past || []
  const total = past.reduce((n, o) => n + o.points, 0)
  const unit = joy.rules.points_name
  const [open, setOpen] = useState(false)
  const [done, setDone] = useState(0)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const close = () => { setOpen(false); setDone(0); setErr('') }
  useEffect(() => {
    if (!open) return
    const key = e => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [open]) // eslint-disable-line
  async function claim() {
    setBusy(true); setErr('')
    const { data, error } = await supabase.loyalty.post('claim', {})
    setBusy(false)
    if (error) { setErr(error.message); return }
    setDone(data.claimed); onMember(data.member)
  }
  if (!total && !done) return null
  return (
    <>
      {total > 0 && (
        <div className="clm-bar">
          <GiftBox width={104} />
          <div className="clm-txt">
            <b>A gift for your past orders</b><span>{total.toLocaleString()} {unit} {total === 1 ? 'is' : 'are'} inside</span>
            <button className="clm-open" onClick={() => setOpen(true)}>Open it</button>
          </div>
        </div>
      )}
      {open && createPortal(
        <div className="clm-scrim" onClick={close}>
          <div className="clm" role="dialog" aria-modal="true" aria-label="Claim your points" onClick={e => e.stopPropagation()}>
            <GiftBox className="opening" width={112} />
            {done ? (<>
              <h2>{done.toLocaleString()} {unit} added!</h2>
              <p>Thank you for being with us from the start.</p>
              <button className="clm-btn wide" onClick={close}>Done</button>
            </>) : (<>
              <h2>You have {total.toLocaleString()} {unit} to claim</h2>
              <p>For the toys you bought before you joined the {joy.rules.club}.</p>
              <div className="clm-list">
                {past.map(o => (
                  <div key={o.invoice}><span>{o.toys.join(', ') || o.invoice}<i>{new Date(o.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</i></span><b>+{o.points}</b></div>
                ))}
              </div>
              {err && <div className="joy-err" role="alert">{err}</div>}
              <button className="clm-btn wide" disabled={busy} onClick={claim}>{busy ? 'One moment…' : `Claim ${total.toLocaleString()} ${unit}`}</button>
              <button className="clm-later" onClick={close}>Later</button>
            </>)}
          </div>
        </div>, document.body)}
    </>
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
        <span>{Math.max(0, s.balance)}/{rules.voucher_points}</span>
        <span>{s.toNextVoucher} TO A {money(rules.voucher_value).toUpperCase()} VOUCHER</span>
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
      <div className="bh">{t.name.toUpperCase()} benefits{num(t.multiplier) > 1 ? ` · ${t.multiplier}× points` : ''}</div>
      <div className="acctp-blist">{(t.perks || []).map((p, i) => <div key={i} className="acctp-benefit"><Check size={14} /> <span>{p}</span></div>)}</div>
      {next && (
        <div className="joy-next">
          <div className="joy-next-bar"><span style={{ width: `${pct}%` }} /></div>
          {s.qualifying >= num(next.min)
            ? <>You reached <b>{next.name}</b>! It starts tonight{num(next.unlock) > 0 ? `, with a ${money(next.unlock)} voucher` : ''}</>
            : <>{num(next.min) - s.qualifying} points to <b>{next.name}</b>{num(next.unlock) > 0 ? ` and a ${money(next.unlock)} voucher` : ''}</>}
        </div>
      )}
    </div>
  )
}

// ── Account sub-pages: Rewards, Points history, overview, refer, addresses ──

// "‹ Back to account" and a title, over the page's content
export function SubPage({ title, navigate, children, wide }) {
  return (
    <div className={'subp' + (wide ? ' wide' : '')}>
      <button className="subp-back" onClick={() => navigate('/account')}><ChevronLeft size={15} /> <span>Back to account</span></button>
      <h1 className="subp-h">{title}</h1>
      {children}
    </div>
  )
}

const vSource = v => (v.source === 'birthday' ? 'Birthday' : v.source === 'tier' ? 'Tier reward' : v.source === 'manual' ? 'A gift from us' : 'From your points')

export function RewardsPage({ joy, name, navigate }) {
  const { rules, member: s } = joy
  const [copied, setCopied] = useState('')
  const copy = (t, k) => { try { navigator.clipboard?.writeText(t) } catch { /* fine */ } setCopied(k); setTimeout(() => setCopied(''), 1500) }
  const active = s.vouchers.filter(v => v.status === 'active' || v.status === 'reserved')
  const past = s.vouchers.filter(v => !(v.status === 'active' || v.status === 'reserved')).slice(0, 10)
  const first = (name || '').split(' ')[0].toUpperCase()
  const card = v => {
    const live = v.status === 'active' || v.status === 'reserved'
    const title = v.source === 'birthday' ? `HAPPY BIRTHDAY${first ? ` ${first}` : ''} 🎂🎁` : v.source === 'tier' ? `${vLabel(v).toUpperCase()} TIER REWARD 🎉` : `${vLabel(v).toUpperCase()} VOUCHER`
    return (
      <div key={v.id} className={'rw' + (live ? '' : ' past')}>
        <div className="rw-pic" style={{ background: tierLook(s.tierIndex).bg }}><TierBrick level={s.tierIndex} size={54} /></div>
        <div className="rw-txt">
          <div className="rw-t">{title}</div>
          <div className="rw-s">
            {v.source === 'birthday' ? `Celebrate with ${vLabel(v)}: ` : `${vSource(v)} — `}
            <span className="rw-code" {...pressable(() => copy(v.code, v.id), `Copy code ${v.code}`)}>{v.code} {copied === v.id ? <Check size={11} /> : <Copy size={11} />}</span>
          </div>
          <div className="rw-d">
            {v.status === 'reserved' ? `Held for order ${v.invoice}` : v.status === 'used' ? `Used${v.invoice ? ` on ${v.invoice}` : ''}` : v.status === 'active' ? `Use by ${day(v.expires_at)}` : v.status === 'expired' ? `Ran out ${day(v.expires_at)}` : 'Cancelled'}
          </div>
        </div>
      </div>
    )
  }
  return (
    <SubPage title="Rewards" navigate={navigate}>
      {active.length === 0
        ? <div className="rw-empty">No rewards yet — {s.toNextVoucher} more {rules.points_name} and your first {money(rules.voucher_value)} voucher appears here.</div>
        : active.map(card)}
      <div className="subp-note">Tick a reward at checkout (orders from {money(rules.min_order)}, {num(rules.max_vouchers) > 1 ? `up to ${rules.max_vouchers}` : 'one'} per order), or give the code when you order by DM. Rewards don’t add up with promo codes: the bigger one is used, and rewards have no cash value.</div>
      {past.length > 0 && <><div className="subp-h2">Used & expired</div>{past.map(card)}</>}
    </SubPage>
  )
}

export function PointsPage({ joy, navigate }) {
  const { rules, member: s } = joy
  const unit = rules.points_name.toUpperCase()
  return (
    <SubPage title="Points history" navigate={navigate}>
      {s.history.length === 0 && <div className="rw-empty">Nothing yet.</div>}
      {s.history.map(h => (
        <div key={h.id} className={'ph' + (h.status === 'void' ? ' void' : '')}>
          <div>
            <div className="ph-t">{(h.note || h.kind).toUpperCase()}</div>
            <div className="ph-d">{new Date(h.created_at).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}{h.status === 'pending' ? ` · arrives ${day(h.available_at)}` : h.status === 'void' ? ' · cancelled' : ''}</div>
          </div>
          <b className={h.points < 0 ? 'neg' : h.status === 'pending' ? 'pend' : ''}>{h.points > 0 ? '+' : ''}{h.points} {unit}</b>
        </div>
      ))}
      <div className="subp-note">Your points never run out. Every {rules.voucher_points} turn into a {money(rules.voucher_value)} reward overnight.</div>
    </SubPage>
  )
}

export function OverviewPage({ joy, navigate, setMember }) {
  const { rules, member: s } = joy
  const A = rules.actions
  const done = a => s.history.some(h => h.kind === 'action' && h.action === a)
  const earn = [
    [ShoppingBag, `Earn 1 point for every MVR ${rules.earn_per_mvr} you spend on toys${num(s.tier.multiplier) > 1 ? ` — ${s.tier.multiplier}× as a ${s.tier.name} member` : ''}`],
    [Gift, `Join the ${rules.club}: +${A.join}`, done('join')],
    [UserRound, `Complete your profile — name, island and birthday: +${A.profile}`, done('profile')],
    [Mail, `Say yes to offers by WhatsApp or email: +${A.optin}`, done('optin')],
    [Camera, `Review a toy you bought, with a photo once you’ve built it: +${A.review} (up to ${A.review_per_year} a year — find it under each delivered order)`],
    [Users, `Refer a friend: +${A.referral} when their first order is delivered`],
  ]
  return (
    <SubPage title={`${rules.club} overview`} navigate={navigate} wide>
      <div className="ov-banner">
        <div className="ov-word">{rules.club.toUpperCase()}</div>
        <TierBrick level={s.tierIndex} size={240} />
      </div>
      <p className="ov-lead">Get rewards and treats by earning {rules.points_name} for the toys you buy, the builds you share and the friends you bring.</p>
      <div className="subp-h2">How do I earn?</div>
      <div className="ov-earn">
        {earn.map(([Icon, t, isDone]) => (
          <div key={t} className={'ov-e' + (isDone ? ' done' : '')}><span className="ov-i"><Icon size={16} /></span>{t}{isDone && <CheckCircle2 size={14} color="#1D9E75" />}</div>
        ))}
      </div>
      {joy.preview == null && (
        <div className="ov-two one">
          <Birthday s={s} setMember={setMember} />
        </div>
      )}
      <TierCards rules={rules} current={s.tierIndex} />
      <div className="subp-note" style={{ marginTop: 22 }}>
        Bonus points (everything but orders and referrals) add up to {rules.engagement_cap} a year — {s.engagementLeft} left this year. Points arrive {rules.pending_days} days after delivery and never run out. Your tier is set by all the points you ever earn, and it’s yours for life.
      </div>
    </SubPage>
  )
}

export function ReferPage({ joy, navigate }) {
  const { rules, member: s } = joy
  const [copied, setCopied] = useState('')
  const copy = (t, k) => { try { navigator.clipboard?.writeText(t) } catch { /* fine */ } setCopied(k); setTimeout(() => setCopied(''), 1500) }
  const link = `${window.location.origin}/?ref=${s.member.referral_code}`
  const look = tierLook(2)
  return (
    <SubPage title="Refer a friend" navigate={navigate} wide>
      <div className="rf" style={{ background: look.bg }}>
        <div className="rf-txt">
          <h2>BRING A FRIEND, GET {rules.actions.referral} {rules.points_name.toUpperCase()}.</h2>
          <p>Share your code. When your friend joins the {rules.club} and their first order is delivered, you get {rules.actions.referral} {rules.points_name} — and they start with {rules.actions.join} of their own.</p>
          <div className="rf-code" {...pressable(() => copy(s.member.referral_code, 'code'), `Copy code ${s.member.referral_code}`)}>{s.member.referral_code} {copied === 'code' ? <Check size={16} /> : <Copy size={16} />}</div>
          <button className="rf-btn" onClick={() => copy(link, 'link')}>{copied === 'link' ? 'LINK COPIED' : 'COPY MY INVITE LINK'}</button>
          <a className="rf-btn ghost" href={`https://wa.me/?text=${encodeURIComponent(`Join the Bricks & Joy ${rules.club} with my code ${s.member.referral_code}: ${link}`)}`} target="_blank" rel="noreferrer">SHARE ON WHATSAPP</a>
          <div className="rf-fine">Up to {rules.actions.referral_per_year} friends a year. Your friend needs a new phone number and a different delivery address.{s.referred > 0 ? ` ${s.referred} friend${s.referred === 1 ? ' has' : 's have'} joined with your code so far.` : ''}</div>
        </div>
        <div className="rf-art">
          <TierBrick level={1} size={150} style={{ transform: 'rotate(-10deg)' }} />
          <TierBrick level={2} size={190} style={{ marginLeft: -30, transform: 'rotate(8deg)' }} />
        </div>
      </div>
    </SubPage>
  )
}

function Birthday({ s, setMember }) {
  const [dob, setDob] = useState('')
  const m = s.member
  if (m.birthday_month && m.birthday_day) {
    return <div className="joy-fine" style={{ textAlign: 'center', marginTop: 16 }}>🎂 Your birthday is {bdayLabel(m)}. A {s.tier.birthday}% off voucher arrives at midnight and is good for that day only ({m.region || 'Maldives'} time).</div>
  }
  async function save() {
    const { data, error } = await supabase.loyalty.post('me', { birthday: dob })
    if (error) alert(error.message); else setMember(data)
  }
  return (
    <div className="joy-show">
      <div className="joy-sub">Your birthday</div>
      <div className="joy-fine" style={{ marginTop: 0 }}>Yours or your child’s — set once. You get {s.tier.birthday}% off one order on the day itself, 00:00 to 23:59.</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <DateField className="joy-cap" value={dob} onChange={setDob} aria-label="Birthday" />
        <button className="joy-btn" disabled={!isPastDate(dob)} onClick={save}>Save</button>
      </div>
    </div>
  )
}

// ── Orders, with where each one is ──────────────────────────────────────────

const STEPS = ['Placed', 'Confirmed', 'On the way', 'Delivered']
const stepOf = st => ({ review: 0, pending: 1, created: 1, transit: 2, delivered: 3 }[st] ?? 0)
// The heart and what it says at each step
const face = n => `/faces/${n}.png`
const STEP_SAY = [
  { face: face('laughing'), title: 'We’ve got your order', text: 'We’ll contact you to confirm it.' },
  { face: face('star-eyes'), title: 'Your order is confirmed', text: 'We’re getting it ready for you.' },
  { face: face('cool'), title: 'It’s on the way', text: 'Keep your phone close, we may call you.' },
  { face: face('in-love'), title: 'It’s been delivered', text: 'Have fun building!' },
]
const CANCELLED_SAY = { face: face('surprised'), title: 'This order was cancelled', text: 'Contact us if you have a question about it.' }
const CHECKING_SAY = { face: face('wink'), title: 'We’re checking your payment', text: 'We’ll confirm your order once we’ve seen the transfer.' }
const NEW_SLIP_SAY = { face: face('surprised'), title: 'We need a new transfer slip', text: 'Use the link we sent you to upload it.' }

function Pic({ row, photo, more = 0 }) {
  return (
    <span className="ord-pic">
      {row.product_id ? <ProductImage src={photo} name="" size={320} /> : <Gift size={22} strokeWidth={1.6} />}
      {more > 0 && <em>+{more}</em>}
    </span>
  )
}

// Review & photo: one for each toy bought, once its order is paid and
// delivered. A star rating, a few words if they like, and a photo of the set
// built. Staff look at it first; points arrive when it is published.
function ReviewForm({ row, pts, onDone, onCancel }) {
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])
  const pick = f => { if (!f) return; setFile(f); setPreview(URL.createObjectURL(f)); setErr('') }
  async function send() {
    if (!rating) { setErr('Tap the stars to rate it'); return }
    if (!file) { setErr('Take a picture of the final product'); return }
    setBusy(true); setErr('')
    try {
      const { url } = await uploadImage(file, { prefix: 'web' })
      if (!url) throw new Error('Could not read that picture')
      const { error } = await supabase.loyalty.post('review', { order_id: row.id, rating, comment, photo_url: url })
      if (error) throw new Error(error.message)
      onDone()
    } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  return (
    <div className="rv-form">
      <div className="rv-stars" role="radiogroup" aria-label="Your rating">
        {[1, 2, 3, 4, 5].map(n => (
          <button key={n} type="button" aria-label={`${n} star${n > 1 ? 's' : ''}`} className={n <= rating ? 'on' : ''} onClick={() => { setRating(n); setErr('') }}>
            <Star size={22} fill={n <= rating ? 'currentColor' : 'none'} />
          </button>
        ))}
      </div>
      <textarea value={comment} onChange={e => setComment(e.target.value)} maxLength={1000} rows={3} placeholder="How was building it? (optional)" />
      <label className={'rv-photo' + (preview ? ' has' : '')}>
        {preview ? <img src={preview} alt="" /> : <><Camera size={18} /> Take a picture of the final product</>}
        <input type="file" accept="image/*" hidden disabled={busy} onChange={e => pick(e.target.files?.[0])} />
      </label>
      {err && <div className="rv-err">{err}</div>}
      <div className="rv-btns">
        <button className="sq-btn" disabled={busy} onClick={send}>{busy ? 'Sending…' : `Send review${pts ? ` · +${pts}` : ''}`}</button>
        <button className="sq-btn ghost" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  )
}

export function OrdersPanel({ orders, joy, navigate }) {
  const { products } = useShop()
  const photoOf = r => products?.find(p => String(p.id) === String(r.product_id))?.photo_url
  // From the thank-you email: /account/orders?order=INV-123 opens that order
  const wanted = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('order') : null
  const [reviews, setReviews] = useState([])
  const [writing, setWriting] = useState(null)
  const loadReviews = () => supabase.loyalty.get('reviews').then(({ data }) => setReviews(data || []))
  const canReview = orders.some(o => o.status === 'delivered' && o.payment_status === 'paid' && o.product_id)
  useEffect(() => { if (canReview) loadReviews() }, [canReview])
  const club = joy?.rules && joy.member && (joy.rules.enabled || joy.staff) ? joy.rules : null
  const reviewPts = club ? Number(club.actions?.review) || 0 : 0
  const reviewOf = pid => reviews.find(r => String(r.product_id) === String(pid))
  // A toy bought twice is reviewed once: offer it on the first delivered line
  const firstLine = new Map()
  for (const o of orders) if (o.status === 'delivered' && o.payment_status === 'paid' && o.product_id && !firstLine.has(o.product_id)) firstLine.set(o.product_id, o.id)

  const [open, setOpen] = useState(undefined)   // undefined: not tapped yet
  const opened = React.useRef(false)
  useEffect(() => {
    if (!wanted || opened.current || !orders.some(o => o.invoice_number === wanted)) return
    opened.current = true
    setOpen(wanted)
    setTimeout(() => document.getElementById('acctp-orders')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300)
  }, [wanted, orders])
  const map = new Map()
  for (const o of orders) {
    const k = o.invoice_number || o.id
    if (!map.has(k)) map.set(k, { key: k, invoice: o.invoice_number, date: o.order_date, rows: [] })
    map.get(k).rows.push(o)
  }
  const invoices = [...map.values()]
  const earned = inv => (joy?.member?.history || []).filter(h => h.invoice === inv && (h.kind === 'order' || h.kind === 'reversal') && h.status !== 'void')
  // The newest order still on its way starts open, until the shopper taps one
  const newest = invoices[0]
  const startsOpen = !wanted && newest && newest.rows.some(r => r.status !== 'cancelled' && r.status !== 'delivered') ? newest.key : null
  const openKey = open === undefined ? startsOpen : open
  return (
    <div id="acctp-orders" className="ords">
      <h2 className="ords-h">Orders</h2>
      {invoices.length === 0 ? (
        <div className="ord ord-empty">
          <div className="art">
            <TierBrick level={0} size={64} style={{ transform: 'rotate(-8deg)' }} />
            <TierBrick level={1} size={82} />
            <TierBrick level={2} size={64} style={{ transform: 'rotate(8deg)' }} />
          </div>
          <p>You haven’t made any orders yet. When you make an order it’ll show up here.</p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button className="od-btn" onClick={() => navigate('/products')}>Shop all toys</button>
            <button className="od-btn line" onClick={() => navigate('/new-arrivals')}>New arrivals</button>
          </div>
        </div>
      ) : invoices.map(inv => {
        const live = inv.rows.filter(r => r.status !== 'cancelled')
        const cancelled = live.length === 0
        const status = cancelled ? 'cancelled' : live.reduce((lo, r) => (stepOf(r.status) < stepOf(lo) ? r.status : lo), live[0].status)
        const step = stepOf(status)
        // A cancelled order still shows what it was for
        const counted = cancelled ? inv.rows : live
        const total = counted.reduce((s, r) => s + netOf(r), 0)
        const off = counted.reduce((s, r) => s + num(r.discount), 0)
        const pts = earned(inv.invoice)
        const ptsNow = pts.reduce((s, h) => s + h.points, 0)
        const isOpen = openKey === inv.key
        const head = live[0] || inv.rows[0]
        const toys = inv.rows.filter(r => r.product_id)
        const first = toys[0] || inv.rows[0]
        const more = toys.length - 1
        const say = cancelled ? CANCELLED_SAY
          : step === 0 && head.slip_status === 'resend' ? NEW_SLIP_SAY
          : step === 0 && head.slip_status === 'review' ? CHECKING_SAY : STEP_SAY[step]
        const paid = head.payment_status === 'paid' ? 'Paid'
          : head.slip_status === 'resend' ? 'New slip needed'
          : head.slip_status === 'review' ? 'Checking your transfer' : 'Not paid yet'
        const bodyId = `ord-${inv.key}`
        return (
          <div key={inv.key} className={'ord' + (isOpen ? ' open' : '')}>
            <button className="ord-head" aria-expanded={isOpen} aria-controls={bodyId} onClick={() => setOpen(isOpen ? null : inv.key)}>
              <Pic row={first} photo={photoOf(first)} more={more} />
              <span className="ord-what">
                <b>{first.product_name}{more > 0 ? ` and ${more} more` : ''}</b>
                <span>{[inv.invoice, day(inv.date)].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="ord-sum">
                <span className={'ord-st ' + status}>{cancelled ? 'Cancelled' : STEPS[step]}</span>
                <b>{money(total)}</b>
              </span>
              <ChevronDown className="ord-chev" size={20} />
            </button>
            {isOpen && (
              <div className="ord-body" id={bodyId}>
                <div className="ord-now">
                  <img src={say.face} alt="" width="52" height="51" />
                  <div><b>{say.title}</b><span>{say.text}</span></div>
                </div>
                {!cancelled && (
                  <ol className="ord-steps">
                    {STEPS.map((l, i) => (
                      <li key={l} className={i <= step ? 'on' : ''} aria-current={i === step ? 'step' : undefined}>
                        <i>{i <= step ? <Check size={14} strokeWidth={3} /> : i + 1}</i>{l}
                      </li>
                    ))}
                  </ol>
                )}
                <div className="ord-cols">
                  <div className="ord-lines">
                    {inv.rows.map(r => {
                      const mine = r.product_id ? reviewOf(r.product_id) : null
                      const offer = firstLine.get(r.product_id) === r.id
                      return (
                        <React.Fragment key={r.id}>
                          <div className={'ord-line' + (r.status === 'cancelled' && !cancelled ? ' gone' : '')}>
                            <Pic row={r} photo={photoOf(r)} />
                            <div><b>{r.product_name}</b>{r.product_id && <span>Qty {r.qty}</span>}</div>
                            <span className="ord-price">{money(num(r.total_price))}</span>
                          </div>
                          {offer && (mine ? (
                            <div className="rv-done">
                              <Check size={13} /> {mine.approved ? 'Your review is up — thank you!' : `Review sent — we’ll take a look${reviewPts ? ` and add ${reviewPts} ${club.points_name}` : ''}.`}
                            </div>
                          ) : writing === r.id ? (
                            <ReviewForm row={r} pts={reviewPts} onCancel={() => setWriting(null)}
                              onDone={() => { setWriting(null); loadReviews() }} />
                          ) : (
                            <button className="rv-open" onClick={() => setWriting(r.id)}>
                              <Camera size={14} /> Built it? Review it with a photo{reviewPts ? <b>+{reviewPts} {club.points_name}</b> : null}
                            </button>
                          ))}
                        </React.Fragment>
                      )
                    })}
                  </div>
                  <dl className="ord-facts">
                    <div><dt>Payment</dt><dd>{head.payment_method || 'Payment'}{!cancelled && <span className={paid === 'Paid' ? 'ok' : ''}>{paid}</span>}</dd></div>
                    {head.delivery_date && <div><dt>Delivery</dt><dd>{day(head.delivery_date)}{head.delivery_time ? `, ${head.delivery_time}` : ''}</dd></div>}
                    {off > 0 && <div><dt>Discounts</dt><dd>−{money(off)}</dd></div>}
                    {pts.length > 0 && <div><dt>{joy.rules.points_name}</dt><dd>{ptsNow > 0 ? '+' : ''}{ptsNow}{pts.some(h => h.status === 'pending') && <span>Arrive {day(pts[0].available_at)}</span>}</dd></div>}
                    <div className="tot"><dt>Total</dt><dd>{money(total)}</dd></div>
                  </dl>
                </div>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ── Saved addresses ─────────────────────────────────────────────────────────

// My details: name, phone, email, date of birth and the news & offers tick.
// Laid out like the address book: a box that reads back what is saved, and an
// edit form in its place. Saved to the shopper's profile and their customer
// record in the back office.
const dobLabel = d => (d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '')
export function DetailsPanel({ profile, loaded, onSave }) {
  const [edit, setEdit] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const start = () => { setErr(''); setMsg(''); setEdit({ full_name: profile.full_name || '', phone: profile.phone || '', email: profile.email || '', dob: profile.dob || '', region: profile.region || 'Maldives', news_opt_in: !!profile.news_opt_in }) }
  async function save() {
    setErr('')
    if (!edit.full_name.trim()) { setErr('Enter your name'); return }
    if (edit.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(edit.email.trim())) { setErr('That email doesn’t look right'); return }
    if (edit.dob && !isPastDate(edit.dob)) { setErr('Check the date of birth: day, month, then year'); return }
    setBusy(true)
    const error = await onSave({ ...edit, full_name: edit.full_name.trim(), phone: edit.phone.trim(), email: edit.email.trim(), dob: profile.dob || edit.dob || null })
    setBusy(false)
    if (error) { setErr(error.message || 'Could not save'); return }
    setEdit(null); setMsg('Saved ✓')
  }
  const rows = [
    ['Name', profile.full_name], ['Phone', profile.phone], ['Email', profile.email],
    ['Date of birth', dobLabel(profile.dob)], ['Where you live', profile.region || 'Maldives'], ['News & offers', profile.news_opt_in ? 'Yes, email me' : 'No'],
  ]
  return (
    <div className="ab">
      <div><button className="sq-btn wide" disabled={!loaded || !!edit} onClick={start}>Edit my details</button></div>
      <div>
        <div className="subp-h2" style={{ marginTop: 0 }}>Your details</div>
        <div className="ab-box">
          {edit ? (
            <div className="addr-form">
              <Field label="Name"><input value={edit.full_name} onChange={e => setEdit({ ...edit, full_name: e.target.value })} placeholder="Your name" autoComplete="name" /></Field>
              <Field label="Phone number"><input value={edit.phone} onChange={e => setEdit({ ...edit, phone: e.target.value })} inputMode="tel" placeholder="7-digit number" autoComplete="tel" /></Field>
              <Field label="Email"><input value={edit.email} onChange={e => setEdit({ ...edit, email: e.target.value })} type="email" placeholder="you@example.com" autoComplete="email" /></Field>
              <Field label="Date of birth">
                {profile.dob
                  ? <input value={dobLabel(profile.dob)} disabled />
                  : <DateField value={edit.dob} onChange={dob => setEdit(d => ({ ...d, dob }))} />}
              </Field>
              <div className="dt-hint">{profile.dob ? 'Your date of birth is set. Message us if it needs changing.' : 'Set once — your birthday discount is for that day.'}</div>
              <Field label="Where you live">
                <select value={edit.region} onChange={e => setEdit({ ...edit, region: e.target.value })}>
                  {REGION_NAMES.map(r => <option key={r}>{r}</option>)}
                </select>
              </Field>
              <div className="dt-hint">Your birthday runs from 00:00 to 23:59 in this place’s time.</div>
              <label className="joy-check"><input type="checkbox" checked={edit.news_opt_in} onChange={e => setEdit({ ...edit, news_opt_in: e.target.checked })} /> Receive news and offers</label>
              {err && <div className="joy-err">{err}</div>}
              <div className="addr-btns">
                <button className="sq-btn" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
                <button className="sq-btn ghost" disabled={busy} onClick={() => { setEdit(null); setErr('') }}>Cancel</button>
              </div>
            </div>
          ) : !loaded ? <div className="sh-spin" /> : (
            <div className="dt-list">
              {rows.map(([k, v]) => <div key={k} className="dt-row"><span>{k}</span><b>{v || <i>Not added</i>}</b></div>)}
              {msg && <div style={{ fontSize: 13, fontWeight: 600, color: '#1D9E75', marginTop: 10 }}>{msg}</div>}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function AddressesPanel({ page } = {}) {
  const [list, setList] = useState([])
  const [edit, setEdit] = useState(null)   // null | {} (new) | address
  const [err, setErr] = useState('')
  // only your own, also for a staff login (staff can read every customer's)
  const { user } = useShop()
  const load = () => supabase.from('customer_addresses').select('*').eq('user_id', user?.id).order('is_default', { ascending: false }).order('created_at', { ascending: true })
    .then(({ data }) => setList(data || []))
  useEffect(() => { load() }, [])
  async function save() {
    setErr('')
    const far = edit.kind === 'island'
    if (far && !edit.island?.trim()) { setErr('Enter the island you live on'); return }
    if (!far && !edit.island) { setErr('Pick the island'); return }
    if (!edit.address?.trim()) { setErr('Enter the address'); return }
    if (far && (!edit.boat_name?.trim() || !edit.boat_phone?.trim() || !edit.boat_spot?.trim())) { setErr('Add the boat’s name, phone number and where it leaves from'); return }
    const row = {
      label: (far ? edit.island.trim() : edit.island) || 'Home', kind: far ? 'island' : 'male', island: far ? edit.island.trim() : edit.island || '',
      address: edit.address.trim(), landmark: edit.landmark?.trim() || null, is_default: !!edit.is_default || !list.length,
      boat_name: far ? edit.boat_name.trim() : null, boat_phone: far ? edit.boat_phone.trim() : null, boat_spot: far ? edit.boat_spot.trim() : null,
    }
    if (row.is_default) await Promise.all(list.filter(a => a.is_default && a.id !== edit.id).map(a => supabase.from('customer_addresses').update({ is_default: false }).eq('id', a.id)))
    const { error } = edit.id
      ? await supabase.from('customer_addresses').update(row).eq('id', edit.id)
      : await supabase.from('customer_addresses').insert(row)
    if (error) { setErr(error.message); return }
    setEdit(null); load()
  }
  async function remove(a) {
    if (!window.confirm(`Delete this address (${[a.address, a.island].filter(Boolean).join(', ')})?`)) return
    await supabase.from('customer_addresses').delete().eq('id', a.id); load()
  }
  const rows = list.map(a => (
    <div key={a.id} className="addr">
      <MapPin size={15} color="#b8740a" />
      <div style={{ flex: 1, minWidth: 0 }}>
        <b>{a.island || a.label}</b>{a.is_default && <span className="addr-def">Main</span>}
        <div>{[a.address, a.island].filter(Boolean).join(', ')}{a.landmark ? ` · ${a.landmark}` : ''}</div>
        {a.kind === 'island' && <div className="addr-boat">🚤 By boat{a.boat_name ? `: ${a.boat_name} · ${a.boat_phone} · leaves from ${a.boat_spot}` : ' (press Edit to add your boat)'}</div>}
      </div>
      <button onClick={() => setEdit(a)}>Edit</button>
      <button onClick={() => remove(a)} aria-label="Delete"><Trash2 size={14} /></button>
    </div>
  ))
  const form = edit && (
    <div className="addr-form">
      <div className="addr-kind" role="radiogroup" aria-label="Where is it">
        {[['male', 'Malé area', 'Malé and Hulhumalé — to your building entrance'], ['island', 'Another island', 'Villimalé and all others — on your boat from Malé']].map(([k, t, d]) => (
          <button key={k} type="button" role="radio" aria-checked={(edit.kind || 'male') === k} className={(edit.kind || 'male') === k ? 'on' : ''}
            onClick={() => setEdit({ ...edit, kind: k, island: k === (edit.kind || 'male') ? edit.island : '' })}><b>{t}</b><small>{d}</small></button>
        ))}
      </div>
      {edit.kind === 'island' ? <>
        <Field label="Island you live on"><input value={edit.island || ''} onChange={e => setEdit({ ...edit, island: e.target.value })} placeholder="e.g. Villimalé or Th. Vilufushi" /></Field>
        <Field label="Address"><input value={edit.address || ''} onChange={e => setEdit({ ...edit, address: e.target.value })} placeholder="House / street on the island" /></Field>
        <div className="subp-h2" style={{ margin: '18px 0 10px', fontSize: 13 }}>Boat details</div>
        <Field label="Boat name"><input value={edit.boat_name || ''} onChange={e => setEdit({ ...edit, boat_name: e.target.value })} placeholder="e.g. Vilu Express" /></Field>
        <Field label="Boat phone number"><input value={edit.boat_phone || ''} onChange={e => setEdit({ ...edit, boat_phone: e.target.value })} inputMode="tel" placeholder="Captain or boat contact" /></Field>
        <Field label="Where the boat leaves from"><input value={edit.boat_spot || ''} onChange={e => setEdit({ ...edit, boat_spot: e.target.value })} placeholder="e.g. Jetty 5, North Harbour" /></Field>
        <div className="dt-hint">You give the departure time when you order.</div>
      </> : <>
        <Field label="Island">
          <select value={edit.island || ''} onChange={e => setEdit({ ...edit, island: e.target.value })}>
            <option value="">Please choose</option>{ISLANDS.map(i => <option key={i}>{i}</option>)}
          </select>
        </Field>
        <Field label="Address"><input value={edit.address || ''} onChange={e => setEdit({ ...edit, address: e.target.value })} placeholder="House / street" /></Field>
        <Field label="Landmark (optional)"><input value={edit.landmark || ''} onChange={e => setEdit({ ...edit, landmark: e.target.value })} placeholder="e.g. near Sifco" /></Field>
      </>}
      <label className="joy-check"><input type="checkbox" checked={!!edit.is_default} onChange={e => setEdit({ ...edit, is_default: e.target.checked })} /> Make this my main address</label>
      {err && <div className="joy-err">{err}</div>}
      <div className="addr-btns">
        <button className="sq-btn" onClick={save}>Save</button>
        <button className="sq-btn ghost" onClick={() => { setEdit(null); setErr('') }}>Cancel</button>
      </div>
    </div>
  )
  if (page) return (
    <div className="ab">
      <div><button className="sq-btn wide" onClick={() => setEdit({ kind: 'male' })}>+ Add an address</button></div>
      <div>
        <div className="subp-h2" style={{ marginTop: 0 }}>Your addresses</div>
        <div className="ab-box">
          {form || (list.length ? rows : <div className="rw-empty" style={{ border: 'none', padding: 0 }}>No saved addresses yet. Save one and pick it at checkout with a single tap.</div>)}
        </div>
      </div>
    </div>
  )
  return (
    <div id="acctp-addr" className="acctp-panel">
      <div className="acctp-panel-h">ADDRESSES</div>
      {rows}{form || <button className="joy-btn ghost" style={{ marginTop: 10 }} onClick={() => setEdit({})}>+ Add an address</button>}
    </div>
  )
}

export const ACCOUNT_CSS = `
  .clm-bar{ display:flex; align-items:center; justify-content:center; gap:20px; max-width:1160px; margin:18px auto; padding:22px 20px; box-sizing:border-box; background:#A94A4A; color:#fff; border-radius:20px; }
  @media(max-width:1200px){ .clm-bar{ margin:16px 18px; } }
  @media(max-width:600px){ .clm-bar{ justify-content:flex-start; gap:16px; } }
  .clm-gift{ flex:none; height:auto; overflow:visible; }
  .clm-txt{ min-width:0; display:flex; flex-direction:column; align-items:flex-start; gap:3px; font-size:18px; line-height:1.25; }
  .clm-txt span{ font-size:13.5px; }
  .clm-open{ margin-top:10px; border:none; border-radius:99px; background:#fff; color:#A94A4A; font-family:inherit; font-size:14px; font-weight:700; padding:11px 22px; cursor:pointer; }
  .clm-open:hover{ background:#FFF1DA; }
  .clm-gift.opening{ margin-top:14px; } .clm-gift.opening .lid{ transform-origin:98px 54px; animation:clmLid .6s .25s cubic-bezier(.3,1.4,.5,1) both; }
  @keyframes clmLid{ from{ transform:none; } to{ transform:translate(6px,-12px) rotate(16deg); } }
  .clm-btn{ flex:none; border:none; border-radius:99px; background:#A94A4A; color:#fff; font-family:inherit; font-size:14px; font-weight:700; padding:11px 20px; cursor:pointer; }
  .clm-btn:hover{ background:#8f3c3c; } .clm-btn:disabled{ opacity:.6; cursor:wait; }
  .clm-btn.wide{ width:100%; padding:14px 20px; font-size:15px; }
  .clm-scrim{ font-family:'Poppins',sans-serif; position:fixed; inset:0; z-index:600; background:rgba(20,14,10,.55); display:flex; align-items:center; justify-content:center; padding:18px; }
  .clm{ width:min(400px,100%); max-height:calc(100dvh - 36px); overflow-y:auto; box-sizing:border-box; background:#fff; border-radius:22px; padding:30px 24px 20px; text-align:center; animation:clmIn .3s cubic-bezier(.2,.9,.3,1.1) both; }
  @keyframes clmIn{ from{ opacity:0; transform:translateY(14px) scale(.96); } to{ opacity:1; transform:none; } }
  @media(prefers-reduced-motion:reduce){ .clm{ animation:none; } .clm-gift.opening .lid{ animation-duration:.01s; animation-delay:0s; } }
  .clm h2{ font-size:21px; font-weight:800; line-height:1.25; color:#0d1b2a; margin:18px 0 6px; }
  .clm p{ font-size:14px; line-height:1.5; color:#5c554d; margin:0 0 18px; }
  .clm-list{ text-align:left; border-top:1px solid #eee6da; margin-bottom:18px; }
  .clm-list > div{ display:flex; justify-content:space-between; gap:14px; padding:11px 2px; border-bottom:1px solid #eee6da; font-size:14px; color:#0d1b2a; }
  .clm-list i{ display:block; font-style:normal; font-size:12px; color:#7a7168; margin-top:2px; } .clm-list b{ color:#A94A4A; white-space:nowrap; }
  .clm-later{ background:none; border:none; font-family:inherit; font-size:13.5px; color:#6d6458; padding:12px; cursor:pointer; }
  .pvbar{ position:relative; z-index:2; display:flex; flex-wrap:wrap; gap:8px 14px; align-items:center; justify-content:space-between; background:#0d1b2a; color:#fff; padding:10px 22px; font-size:13px; }
  .pvbar-btns{ display:flex; gap:6px; flex-wrap:wrap; }
  .pvbar button{ background:rgba(255,255,255,.12); color:#fff; border:none; border-radius:99px; padding:6px 12px; font-size:12px; font-weight:700; cursor:pointer; font-family:inherit; }
  .pvbar button.on{ background:#FFA500; color:#111; }
  .pvbar button.exit{ background:#fff; color:#111; }
  /* sub-pages */
  .subp{ max-width:1240px; margin:0 auto; padding:34px 40px 80px; }
  @media(max-width:880px){ .subp{ padding:24px 20px 60px; } }
  .subp-back{ display:inline-flex; align-items:center; gap:6px; background:none; border:none; padding:0; cursor:pointer; font-family:inherit; font-size:13px; color:#111; }
  .subp-back span{ text-decoration:underline; font-weight:600; }
  .subp-h{ font-size:20px; font-weight:900; text-transform:uppercase; letter-spacing:-.2px; margin:40px 0 24px; transform:scaleY(1.12); transform-origin:left; color:#0d1b2a; }
  .subp-h2{ font-size:15px; font-weight:900; text-transform:uppercase; margin:30px 0 14px; color:#0d1b2a; }
  .subp-note{ font-size:12px; color:#8a8278; line-height:1.6; margin:12px 0 0; max-width:760px; }
  .rw, .ph{ display:flex; align-items:center; gap:16px; border:1px solid #dedad3; padding:16px 18px; margin-bottom:12px; background:#fff; }
  .rw.past{ opacity:.5; }
  .rw-pic{ width:76px; height:94px; display:flex; align-items:center; justify-content:center; flex:none; }
  .rw-t{ font-size:14px; font-weight:800; color:#0d1b2a; }
  .rw-s{ font-size:12.5px; color:#555; margin-top:4px; }
  .rw-code{ font-weight:800; letter-spacing:.8px; color:#0d1b2a; cursor:pointer; display:inline-flex; gap:4px; align-items:center; }
  .rw-d{ font-size:11.5px; color:#9a9186; margin-top:3px; }
  .rw-empty{ border:1px solid #dedad3; padding:26px 20px; font-size:13.5px; color:#77706a; background:#fff; }
  .ph{ justify-content:space-between; padding:22px 20px; }
  .ph-t{ font-size:14px; font-weight:900; color:#0d1b2a; transform:scaleY(1.08); }
  .ph-d{ font-size:11.5px; color:#8a8278; margin-top:4px; }
  .ph b{ font-size:14px; font-weight:900; color:#0d1b2a; white-space:nowrap; }
  .ph b.neg{ color:#c62828; } .ph b.pend{ color:#b8740a; }
  .ph.void{ opacity:.45; }
  .ov-banner{ position:relative; background:#ecebe8; height:330px; display:flex; align-items:flex-end; justify-content:center; overflow:hidden; container-type:inline-size; }
  .ov-banner svg{ position:relative; margin-bottom:24px; filter:drop-shadow(0 14px 24px rgba(0,0,0,.18)); }
  .ov-word{ position:absolute; top:26px; left:0; right:0; text-align:center; font-size:min(11cqw, 120px); font-weight:900; letter-spacing:-.04em; color:#2b2b2b; transform:scaleY(1.3); transform-origin:top; white-space:nowrap; line-height:.9; }
  .ov-lead{ font-size:13.5px; color:#4b453f; margin:14px 0 0; }
  .ov-earn{ display:flex; flex-direction:column; gap:10px; }
  .ov-e{ display:flex; align-items:center; gap:12px; font-size:13px; font-weight:600; color:#222; }
  .ov-e.done{ color:#8a8278; }
  .ov-i{ width:38px; height:38px; background:#f1efeb; display:flex; align-items:center; justify-content:center; flex:none; }
  .ov-two{ display:grid; grid-template-columns:1fr 1fr; gap:24px; margin:10px 0 10px; }
  @media(max-width:880px){ .ov-two{ grid-template-columns:1fr; gap:0; } }
  .subp .tierc-wrap{ padding:30px 0 0; max-width:none; }
  .rf{ display:grid; grid-template-columns:1.1fr 1fr; align-items:center; min-height:460px; overflow:hidden; color:#fff; }
  @media(max-width:880px){ .rf{ grid-template-columns:1fr; } .rf-art{ order:-1; padding-top:30px; } }
  .rf-txt{ padding:40px; text-align:center; }
  .rf-txt h2{ font-size:28px; font-weight:900; line-height:1.15; margin:0 0 14px; letter-spacing:-.3px; }
  .rf-txt p{ font-size:14.5px; line-height:1.55; margin:0 0 20px; opacity:.92; }
  .rf-code{ font-size:30px; font-weight:900; letter-spacing:4px; cursor:pointer; display:inline-flex; gap:10px; align-items:center; margin-bottom:16px; }
  .rf-btn{ display:block; width:100%; max-width:380px; margin:0 auto 10px; background:#fff; color:#111; border:none; border-radius:99px; padding:15px; font-weight:800; font-size:13.5px; cursor:pointer; font-family:inherit; text-decoration:none; }
  .rf-btn.ghost{ background:transparent; color:#fff; border:1.5px solid rgba(255,255,255,.7); }
  .rf-fine{ font-size:11px; opacity:.7; margin-top:12px; line-height:1.5; }
  .rf-art{ display:flex; justify-content:center; align-items:flex-end; }
  .ab{ display:grid; grid-template-columns:230px 1fr; gap:32px; align-items:start; }
  @media(max-width:880px){ .ab{ grid-template-columns:1fr; gap:20px; } }
  .ab-box{ border:1px solid #dedad3; padding:24px 26px; background:#fff; }
  .addr-form{ max-width:320px; }
  .addr-form .sh-field input, .addr-form .sh-field select{ border-radius:2px; }
  .addr-btns{ display:flex; gap:10px; margin-top:14px; }
  .sq-btn{ background:#111; color:#fff; border:1px solid #111; padding:12px 34px; font-weight:700; font-size:13px; cursor:pointer; font-family:inherit; }
  .dt-row{ display:flex; justify-content:space-between; gap:16px; padding:12px 0; border-bottom:1px solid #eee9e2; font-size:13.5px; }
  .dt-row:last-of-type{ border-bottom:none; }
  .dt-row span{ color:#8a8278; }
  .dt-row b{ font-weight:600; color:#111; text-align:right; word-break:break-word; }
  .dt-row i{ font-style:normal; color:#b5aea5; font-weight:400; }
  .dt-hint{ font-size:11.5px; color:#8a8278; margin:-6px 0 12px; }
  .addr-kind{ display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:16px; }
  .addr-kind button{ text-align:left; background:#fff; border:1px solid #dedad3; padding:12px 14px; cursor:pointer; font-family:inherit; }
  .addr-kind button.on{ border-color:#111; box-shadow:inset 0 0 0 1px #111; }
  .addr-kind b{ display:block; font-size:13px; color:#111; }
  .addr-kind small{ display:block; font-size:11.5px; color:#8a8278; margin-top:2px; }
  .addr-boat{ font-size:12px; color:#8a8278; margin-top:3px; }
  .sq-btn:disabled{ opacity:.4; cursor:default; }
  .sq-btn.ghost{ background:#fff; color:#111; border-color:#ccc; }
  .sq-btn.wide{ width:100%; padding:14px; }
  /* main account page: lower cards */
  .acctp-lower .acctp-row{ background:#fff; border:none; border-radius:24px; padding:24px 28px; }
  .acctp-lower .acctp-row .t{ font-size:16px; font-weight:700; letter-spacing:0; }
  .acctp-lower .acctp-row .s{ font-size:13.5px; line-height:1.5; color:#80635c; }
  .rv-open{ display:flex; align-items:center; gap:7px; width:100%; margin:2px 0 10px; padding:10px 12px; background:#fff; border:1px dashed #cfc6b8; font:inherit; font-size:12.5px; font-weight:600; color:#0d1b2a; cursor:pointer; text-align:left; transition:border-color .15s, background .15s; }
  .rv-open:hover{ border-color:#0d1b2a; background:#fbfaf7; }
  .rv-open b{ margin-left:auto; font-size:11.5px; color:#1D9E75; white-space:nowrap; }
  .rv-done{ display:flex; align-items:center; gap:6px; margin:2px 0 10px; font-size:12px; color:#1D9E75; }
  .rv-form{ margin:4px 0 12px; padding:14px; background:#fff; border:1px solid #e8e3db; animation:bnjIn .3s ease both; }
  .rv-stars{ display:flex; gap:4px; margin-bottom:10px; }
  .rv-stars button{ background:none; border:0; padding:2px; cursor:pointer; color:#d8d2c8; transition:transform .12s, color .12s; }
  .rv-stars button.on{ color:#FFA500; }
  .rv-stars button:active{ transform:scale(.88); }
  .rv-form textarea{ width:100%; box-sizing:border-box; border:1px solid #ddd6cb; padding:10px; font:inherit; font-size:13px; resize:vertical; margin-bottom:10px; }
  .rv-photo{ display:flex; align-items:center; justify-content:center; gap:8px; min-height:74px; border:1px dashed #cfc6b8; background:#faf8f4; font-size:12.5px; font-weight:600; color:#5f5850; cursor:pointer; margin-bottom:8px; overflow:hidden; }
  .rv-photo.has{ padding:0; border-style:solid; }
  .rv-photo img{ width:100%; max-height:220px; object-fit:cover; display:block; }
  .rv-err{ font-size:12px; color:#E24B4A; margin:4px 0 8px; }
  .rv-btns{ display:flex; gap:8px; margin-top:8px; }
  .sq-btn.ghost{ background:#fff; color:#111; }
  .ov-two.one{ grid-template-columns:1fr; max-width:560px; margin-left:auto; margin-right:auto; }
  .ord-empty{ text-align:center; padding:34px 20px; }
  .ord-empty .art{ display:flex; justify-content:center; align-items:flex-end; gap:0; margin-bottom:18px; }
  .ord-empty p{ font-size:13px; color:#555; max-width:260px; margin:0 auto 18px; line-height:1.5; }
  .acc-card-h{ font-size:16px; font-weight:700; color:#3D1414; }
  .acc-link{ width:100%; display:flex; align-items:center; justify-content:space-between; gap:12px; background:#fff; border:none; border-radius:24px; padding:24px 28px; cursor:pointer; text-align:left; font-family:inherit; color:#A94A4A; }
  .acc-link:focus-visible, .acctp-lower .acctp-row:focus-visible{ outline:3px solid #F08C84; outline-offset:2px; }
  .acc-link .s{ font-size:13.5px; line-height:1.5; color:#80635c; margin-top:2px; }
  .acc-link > svg, .acctp-lower .acctp-row > svg{ flex:none; }
  @media(min-width:881px){ .acc-lbl{ display:block; margin:0 0 2px; font-size:24px; font-weight:800; letter-spacing:-.02em; color:#7E3434; } }
  .acc-col{ display:flex; flex-direction:column; gap:14px; }
  .acc-m{ display:none !important; }
  @media(max-width:880px){
    .acc-d{ display:none; }
    .acc-m{ display:flex !important; }
    .acctp-lower{ background:#fff; padding:0 0 40px !important; gap:0 !important; max-width:none !important; }
    /* phones: one plain list, the same as the Rewards / Points rows above it */
    .acc-col{ gap:0; margin:0; }
    .acc-col .acc-link, .acc-col .acctp-row{ background:#fff !important; border-radius:0; padding:24px 28px !important; border-bottom:1px solid #f0eeea; box-shadow:none !important; }
    .acc-col .acc-link .s, .acc-col .acctp-row .s{ display:none; }
    .acc-col .acc-card-h, .acc-col .acctp-row .t{ font-size:16px !important; font-weight:600 !important; text-transform:none !important; transform:none !important; letter-spacing:0 !important; color:#111; }
    .acc-col .acctp-row .t{ color:#E24B4A !important; }
    .acc-col svg{ color:#bbb; }
    .acc-col .acctp-row svg{ color:#E24B4A; }
  }
  /* not a member yet: what the club is in the middle, the form in its own card */
  .acctp-hero.joining{ padding-top:0; }
  .acctp-hero.joining .acctp-hero-in{ grid-template-columns:minmax(0,1fr) 420px; gap:64px; max-width:1040px; align-items:center; padding-top:56px; padding-bottom:56px; }
  .jn-pitch{ text-align:center; }
  .jn-big{ font-size:clamp(26px,2.4vw,36px); font-weight:800; line-height:1.15; color:#0d1b2a; margin:10px auto 10px; max-width:460px; text-wrap:balance; }
  .jn-big b{ color:#c62828; font-weight:800; white-space:nowrap; }
  .jn-sub{ font-size:14px; line-height:1.6; color:#5d554c; margin:0 auto; max-width:380px; text-wrap:pretty; }
  .jn-brick{ margin-top:22px; display:flex; justify-content:center; }
  .jn-brick svg{ width:190px; height:auto; filter:drop-shadow(0 14px 22px rgba(0,0,0,.14)); }
  .jn-card{ background:#fff; border-radius:16px; padding:28px; box-shadow:0 10px 30px rgba(13,27,42,.07); display:flex; flex-direction:column; gap:16px; text-align:left; }
  .jn-f{ display:block; }
  .jn-l{ display:block; font-size:13px; font-weight:700; color:#0d1b2a; margin-bottom:6px; }
  .jn-l i{ font-style:normal; font-weight:400; color:#776e62; margin-left:4px; }
  .jn-f input{ display:block; width:100%; height:48px; box-sizing:border-box; border:1px solid #d9d4cb; background:#fff; border-radius:10px; padding:0 14px; font-size:16px; font-family:inherit; color:#0d1b2a; -webkit-appearance:none; appearance:none; }
  .jn-f input.dt-bad, .joy-cap.dt-bad, .addr-form input.dt-bad{ border-color:#C62828; }
  .jn-f input:focus{ outline:none; border-color:#0d1b2a; box-shadow:0 0 0 1px #0d1b2a; }
  .jn-code{ align-self:flex-start; background:none; border:none; padding:4px 0; margin:-6px 0; font:600 13px/1.4 inherit; font-family:inherit; color:#0d1b2a; text-decoration:underline; text-underline-offset:3px; cursor:pointer; }
  .jn-tick{ display:flex; gap:10px; align-items:flex-start; font-size:13px; line-height:1.5; color:#5d554c; cursor:pointer; }
  .jn-tick input{ width:18px; height:18px; margin:1px 0 0; flex:none; accent-color:#0d1b2a; }
  .jn-tick b{ color:#0d1b2a; white-space:nowrap; }
  .jn-card .joy-err{ margin:-4px 0; }
  .jn-btn{ width:100%; height:50px; background:#111; color:#fff; border:none; border-radius:10px; font-weight:700; font-size:14.5px; font-family:inherit; cursor:pointer; transition:opacity .15s, transform .12s; }
  .jn-btn:hover{ opacity:.88; } .jn-btn:active{ transform:scale(.98); } .jn-btn:disabled{ opacity:.5; cursor:default; }
  .jn-btn:focus-visible, .jn-code:focus-visible{ outline:2px solid #0d1b2a; outline-offset:3px; }
  .jn-fine{ font-size:12px; line-height:1.5; color:#776e62; text-align:center; margin-top:-4px; }
  @media (max-width:900px){
    .acctp-hero.joining .acctp-hero-in{ grid-template-columns:1fr; gap:22px; padding-top:28px; padding-bottom:28px; }
    .jn-pitch{ width:100%; max-width:480px; margin:0 auto; }
    .jn-brick{ margin-top:14px; } .jn-brick svg{ width:120px; }
    .jn-card{ width:100%; max-width:480px; margin:0 auto; box-sizing:border-box; padding:22px 20px; }
  }
  .joy-kicker{ font-size:11px; font-weight:800; letter-spacing:1.4px; text-transform:uppercase; color:#b8740a; }
  .joy-check{ display:flex; gap:8px; align-items:center; font-size:12.5px; color:#5d554c; margin:4px 0; }
  .joy-check input{ width:auto; accent-color:#FFA500; }
  .joy-cap{ width:100%; box-sizing:border-box; border:1px solid #d9d0c1; background:#fff; border-radius:8px; padding:11px 12px; font-size:13.5px; font-family:inherit; }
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
  .ords{ container-type:inline-size; color:#3D1414; }
  .ords-h{ margin:0 0 16px; font-size:24px; font-weight:800; letter-spacing:-.02em; color:#7E3434; }
  .subp .ords-h{ display:none; }
  .ord{ background:#fff; border-radius:24px; margin-bottom:14px; }
  .ord-head{ width:100%; display:grid; grid-template-columns:76px minmax(0,1fr) auto 20px; gap:18px; align-items:center; padding:20px 24px; background:none; border:none; border-radius:24px; cursor:pointer; text-align:left; font-family:inherit; color:inherit; }
  .ord-head:focus-visible, .ord .rv-open:focus-visible{ outline:3px solid #F08C84; outline-offset:2px; }
  .ord-pic{ position:relative; width:76px; height:76px; border-radius:14px; background:#FAF6EE; display:flex; align-items:center; justify-content:center; color:#A94A4A; }
  .ord-pic > img, .ord-pic > div{ width:100%; height:100%; box-sizing:border-box; padding:7px; border-radius:14px; object-fit:contain; mix-blend-mode:multiply; }
  .ord-pic em{ position:absolute; right:-6px; bottom:-6px; min-width:26px; height:26px; box-sizing:border-box; padding:0 6px; border-radius:99px; background:#7E3434; color:#FFF1DA; font-size:12px; font-weight:700; font-style:normal; line-height:26px; text-align:center; }
  .ord-what{ display:grid; gap:3px; min-width:0; }
  .ord-what b{ font-size:16px; font-weight:700; line-height:1.35; overflow-wrap:anywhere; }
  .ord-what > span{ font-size:13.5px; color:#80635c; }
  .ord-sum{ display:grid; gap:7px; justify-items:end; }
  .ord-sum b{ font-size:16px; font-weight:700; white-space:nowrap; font-variant-numeric:tabular-nums; }
  .ord-st{ font-size:12.5px; font-weight:600; padding:5px 12px; border-radius:99px; background:#FFF1DA; color:#7E3434; white-space:nowrap; }
  .ord-st.transit{ background:#FFE16B; color:#3D1414; } .ord-st.delivered{ background:#e6f4ea; color:#1c6b3a; } .ord-st.cancelled{ background:#f1ece6; color:#6b5650; }
  .ord-chev{ color:#A94A4A; transition:transform .2s; }
  .ord.open .ord-chev{ transform:rotate(180deg); }
  .ord-body{ padding:4px 24px 26px; animation:bnjFade .25s ease both; }
  .ord-now{ display:flex; align-items:center; gap:16px; background:#FFF1DA; border-radius:16px; padding:14px 18px; }
  .ord-now img{ flex:none; width:52px; height:auto; }
  .ord-now div{ display:grid; gap:1px; }
  .ord-now b{ font-size:16px; font-weight:700; color:#7E3434; }
  .ord-now span{ font-size:14px; line-height:1.5; color:#5f4540; }
  .ord-steps{ list-style:none; margin:26px 0 0; padding:0; display:grid; grid-template-columns:repeat(4,1fr); }
  .ord-steps li{ position:relative; display:grid; justify-items:center; align-content:start; gap:8px; font-size:13px; line-height:1.3; text-align:center; color:#80635c; }
  .ord-steps i{ position:relative; width:30px; height:30px; border-radius:50%; display:flex; align-items:center; justify-content:center; background:#f3e6d6; color:#7E3434; font-style:normal; font-size:13px; font-weight:700; }
  .ord-steps li:not(:first-child)::before{ content:''; position:absolute; top:14px; right:calc(50% + 15px); width:calc(100% - 30px); height:2px; background:#ecdccb; }
  .ord-steps li.on{ color:#3D1414; font-weight:600; }
  .ord-steps li.on i{ background:#A94A4A; color:#FFF1DA; }
  .ord-steps li.on:not(:first-child)::before{ background:#A94A4A; }
  .ord-cols{ display:grid; gap:20px; margin-top:26px; padding-top:22px; border-top:1px solid #f0e6da; }
  .ord-lines{ display:grid; gap:14px; align-content:start; }
  .ord-line{ display:grid; grid-template-columns:76px minmax(0,1fr) auto; gap:16px; align-items:center; font-size:14.5px; }
  .ord-line > div{ display:grid; gap:2px; }
  .ord-line b{ font-weight:600; line-height:1.4; overflow-wrap:anywhere; }
  .ord-line > div > span{ font-size:13.5px; color:#80635c; }
  .ord-price{ font-weight:600; white-space:nowrap; font-variant-numeric:tabular-nums; }
  .ord-line.gone{ opacity:.5; } .ord-line.gone b, .ord-line.gone .ord-price{ text-decoration:line-through; }
  .ord-facts{ margin:0; display:grid; gap:12px; align-content:start; font-size:14px; }
  .ord-facts > div{ display:flex; justify-content:space-between; gap:18px; }
  .ord-facts dt{ color:#80635c; }
  .ord-facts dd{ margin:0; text-align:right; font-weight:600; font-variant-numeric:tabular-nums; }
  .ord-facts dd span{ display:block; margin-top:2px; font-size:13px; font-weight:500; color:#80635c; } .ord-facts dd span.ok{ color:#1c6b3a; }
  .ord-facts .tot{ align-items:baseline; padding-top:14px; border-top:1px solid #f0e6da; }
  .ord-facts .tot dt{ font-size:16px; font-weight:700; color:#3D1414; }
  .ord-facts .tot dd{ font-size:22px; font-weight:800; letter-spacing:-.02em; color:#7E3434; }
  .ord .rv-open, .ord .rv-form{ border-radius:14px; margin:0; } .ord .rv-open{ min-height:44px; } .ord .rv-done{ margin:0; }
  @container (min-width:680px){
    .ord-cols{ grid-template-columns:minmax(0,1fr) 300px; gap:48px; }
  }
  @container (max-width:479px){
    .ord{ border-radius:20px; }
    .ord-head{ grid-template-columns:60px minmax(0,1fr) 20px; gap:8px 14px; padding:16px; border-radius:20px; }
    .ord-pic{ width:60px; height:60px; }
    .ord-chev{ grid-column:3; grid-row:1; }
    .ord-sum{ grid-column:1 / -1; display:flex; align-items:center; justify-content:space-between; padding-top:4px; }
    .ord-body{ padding:0 16px 20px; }
    .ord-line{ grid-template-columns:60px minmax(0,1fr) auto; gap:12px; }
    .ord-steps li{ font-size:12px; }
  }
  .addr{ display:flex; gap:10px; align-items:center; padding:10px 0; border-bottom:1px solid #f5f1ea; font-size:13px; color:#555; }
  .addr b{ color:#0d1b2a; }
  .addr button{ background:none; border:none; color:#b8740a; cursor:pointer; font-family:inherit; font-size:12.5px; font-weight:600; }
  .addr-def{ font-size:10px; font-weight:800; background:#e6f6ef; color:#1D9E75; padding:2px 7px; border-radius:99px; margin-left:6px; }
`

// ── Tier preview (staff only) ───────────────────────────────────────────────
// Back office → Joy Club → "Preview" opens /account?previewTier=N. The account
// page then shows that tier with made-up numbers, so staff can see what a
// Smile, Grin, Beam or Overjoyed member sees. Nothing is saved; the server is
// never told. Kept for the tab in sessionStorage so the sub-pages follow it.
const PREVIEW_KEY = 'bnj_tier_preview'
export function readTierPreview() {
  try {
    const q = new URLSearchParams(window.location.search).get('previewTier')
    if (q === 'off') sessionStorage.removeItem(PREVIEW_KEY)
    else if (q != null && /^\d+$/.test(q)) sessionStorage.setItem(PREVIEW_KEY, q)
    const v = sessionStorage.getItem(PREVIEW_KEY)
    return v == null ? null : parseInt(v)
  } catch { return null }
}
export function setTierPreview(i) {
  try { if (i == null) sessionStorage.removeItem(PREVIEW_KEY); else sessionStorage.setItem(PREVIEW_KEY, String(i)) } catch { /* private mode */ }
}

export function previewJoy(joy, i, name) {
  const rules = joy.rules, tiers = rules.tiers || []
  const ti = Math.max(0, Math.min(tiers.length - 1, i))
  const t = tiers[ti], next = tiers[ti + 1] || null
  const qualifying = next ? Math.round((num(t.min) + num(next.min)) / 2) : num(t.min) + 240
  const balance = Math.round(num(rules.voucher_points) * 0.6)
  const day = n => new Date(Date.now() + n * 86_400_000).toISOString()
  const vouchers = [
    { id: 'pv1', code: 'JOY-SAMPLE', kind: 'amount', value: rules.voucher_value, source: 'points', status: 'active', issued_at: day(-10), expires_at: day(80) },
    num(t.unlock) > 0 && { id: 'pv2', code: 'JOY-TIERUP', kind: 'amount', value: t.unlock, source: 'tier', status: 'active', issued_at: day(-3), expires_at: day(87) },
    { id: 'pv3', code: 'JOY-BDAY' + num(t.birthday), kind: 'percent', value: t.birthday, source: 'birthday', status: 'active', issued_at: day(-1), expires_at: day(20) },
    { id: 'pv4', code: 'JOY-USED01', kind: 'amount', value: rules.voucher_value, source: 'points', status: 'used', issued_at: day(-60), expires_at: day(30), invoice: 'INV-000101', used_at: day(-40) },
  ].filter(Boolean)
  const mult = num(t.multiplier) || 1
  const history = [
    { id: 'ph1', kind: 'order', points: Math.floor(64 * mult), status: 'pending', note: `Order INV-000188${mult !== 1 ? ` · ${mult}× ${t.name}` : ''}`, created_at: day(-2), available_at: day(5) },
    { id: 'ph2', kind: 'voucher', points: -num(rules.voucher_points), status: 'active', note: `1 × ${money(rules.voucher_value)} voucher`, created_at: day(-10), available_at: day(-10) },
    { id: 'ph3', kind: 'order', points: Math.floor(180 * mult), status: 'active', note: `Order INV-000150${mult !== 1 ? ` · ${mult}× ${t.name}` : ''}`, created_at: day(-20), available_at: day(-13) },
    { id: 'ph4', kind: 'action', action: 'optin', points: rules.actions.optin, status: 'active', note: 'Said yes to updates', created_at: day(-30), available_at: day(-30) },
    { id: 'ph5', kind: 'action', action: 'join', points: rules.actions.join, status: 'active', note: `Joined the ${rules.club}`, created_at: day(-30), available_at: day(-30) },
  ]
  return {
    ...joy,
    preview: ti,
    member: {
      member: { id: 'preview', phone: '7xxxxxx', name: name || 'Sample Member', birthday_month: null, opt_in: true, referral_code: 'SAMPLE1', joined_at: day(-30) },
      balance, pending: Math.floor(64 * mult), qualifying,
      tier: t, tierIndex: ti, earnedTier: t, nextTier: next,
      toNextVoucher: Math.max(0, num(rules.voucher_points) - balance),
      vouchers, history, showcase: [], referred: 2,
      engagementLeft: Math.max(0, num(rules.engagement_cap) - num(rules.actions.join) - num(rules.actions.optin)),
    },
  }
}

export function PreviewBar({ joy, onPick }) {
  const tiers = joy.rules.tiers || []
  return (
    <div className="pvbar">
      <span><b>Preview</b> — what a {tiers[joy.preview]?.name} member sees. Sample numbers; nothing is saved.</span>
      <span className="pvbar-btns">
        {tiers.map((t, i) => <button key={t.key || i} className={i === joy.preview ? 'on' : ''} onClick={() => onPick(i)}>{t.name}</button>)}
        <button className="exit" onClick={() => onPick(null)}>Exit preview</button>
      </span>
    </div>
  )
}
