import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Search, Heart, User, ShoppingCart, SlidersHorizontal, X, ChevronRight, ChevronLeft, Instagram, Facebook, Mail, MessageCircle, Compass, Truck, Wallet, PackageCheck, Undo2 } from 'lucide-react'
import { useShop, usePageMeta, instagramOf, facebookOf, linkTo } from './core'

// The guide behind "Need help?" in the footer: how to find a toy, order it, pay
// for it, get it delivered, follow it and send it back. The rules themselves
// live in the policy pages; keep the two in step.
//
// PREVIEW: three ways to show it, picked with ?help=page, ?help=panel or
// ?help=tour. Only the chosen one goes live.
export const helpStyle = () => {
  try {
    const asked = new URLSearchParams(window.location.search).get('help')
    if (['page', 'panel', 'tour'].includes(asked)) sessionStorage.setItem('bnj_help', asked)
    return sessionStorage.getItem('bnj_help') || 'page'
  } catch { return 'page' }
}

// The picture of a button, set in the sentence that tells people to press it
const B = ({ icon: Icon, children }) => <span className="hg-b"><Icon size={14} strokeWidth={2} aria-hidden="true" />{children}</span>

const TOPICS = [
  { key: 'find', icon: Compass, title: 'Find a toy', steps: [
    <>Open <b>Collections</b> at the top to see every collection. On a phone it’s in the menu.</>,
    <>Know what you want? Press <B icon={Search}>Search</B> and type its name.</>,
    <>On a list of toys, press <B icon={SlidersHorizontal}>Filter</B> to sort them or set a price range.</>,
    <>Press the <B icon={Heart}>Heart</B> on any toy to save it to your wishlist.</>,
  ], to: '/products', go: 'See all collections' },
  { key: 'order', icon: ShoppingCart, title: 'Place an order', steps: [
    <>Open a toy and press <b>Add to cart</b>.</>,
    <>Open your <B icon={ShoppingCart}>Cart</B> at the top and press <b>Check out</b>.</>,
    <>Fill in your name, contact number and where it’s going. You don’t need an account.</>,
    <>Want it wrapped? Choose gift wrapping at checkout.</>,
    <>Pick how to pay, then place your order.</>,
  ], to: '/products', go: 'Start shopping' },
  { key: 'pay', choices: true, icon: Wallet, title: 'Pay', steps: [
    <><b>Transfer now:</b> transfer to the BML account shown at checkout and attach your slip.</>,
    <><b>Transfer upon delivery:</b> pay nothing now. Transfer when your order arrives and show the slip.</>,
    <><b>Cash:</b> pay the delivery team when your order arrives.</>,
  ], note: 'Card payments are coming soon.', to: '/payment-security', go: 'More about paying safely' },
  { key: 'delivery', choices: true, icon: Truck, title: 'Get it delivered', steps: [
    <><b>Malé and Hulhumalé:</b> we bring it to your door, usually within 1–2 working days after we confirm your order.</>,
    <><b>Villimalé and all other islands:</b> we take it to your boat in Malé. Have the boat’s name, phone number, location and departure time ready.</>,
  ], note: 'Delivery is free both ways.', to: '/delivery-policy', go: 'Read the delivery policy' },
  { key: 'follow', icon: PackageCheck, title: 'Follow your order', steps: [
    <>We send a confirmation by email, or by SMS if you didn’t give an email.</>,
    <>Ordered while signed in? Press <B icon={User}>Account</B> and open <b>Orders</b> to see if it’s confirmed, on the way or delivered.</>,
  ], to: '/account/orders', go: 'See my orders' },
  { key: 'return', choices: true, icon: Undo2, title: 'Cancel or return', steps: [
    <><b>Cancel</b> free of charge any time before your order is sent out.</>,
    <><b>Damaged, wrong or missing?</b> Tell us within 48 hours of delivery, with photos.</>,
    <><b>Changed your mind?</b> Return it within 7 days if it’s unopened and still sealed.</>,
  ], to: '/refund-policy', go: 'Read the returns policy' },
]

function Steps({ t }) {
  return (<>
    {/* Numbered only when the steps follow one another */}
    {React.createElement(t.choices ? 'ul' : 'ol', { className: 'hg-steps' }, t.steps.map((s, i) => <li key={i}>{s}</li>))}
    {t.note && <p className="hg-note">{t.note}</p>}
  </>)
}

function Contacts() {
  const { settings } = useShop()
  const ig = instagramOf(settings), fb = facebookOf(settings), email = settings?.business?.email
  const wa = String(settings?.whatsapp || '').replace(/[^\d]/g, '')
  const out = { target: '_blank', rel: 'noreferrer' }
  return (
    <div className="hg-contacts">
      {wa && <a href={`https://wa.me/${wa}`} {...out}><MessageCircle size={17} strokeWidth={1.8} /> WhatsApp</a>}
      {ig && <a href={ig} {...out}><Instagram size={17} strokeWidth={1.8} /> Instagram</a>}
      {fb && <a href={fb} {...out}><Facebook size={17} strokeWidth={1.8} /> Facebook</a>}
      {email && <a href={`mailto:${email}`}><Mail size={17} strokeWidth={1.8} /> Email</a>}
    </div>
  )
}

// ── 1. A page of its own, /help ──────────────────────────────────────────────
export function HelpPage() {
  const { navigate } = useShop()
  usePageMeta('Need help?', 'How to find a toy, order it, pay, get it delivered and return it at Bricks & Joy.')
  const jump = k => e => { e.preventDefault(); document.getElementById('help-' + k)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
  return (
    <div className="hp">
      <h1>Need help?</h1>
      <p className="hp-lead">How the shop works, from finding a toy to getting it home.</p>
      <nav className="hp-nav" aria-label="Help topics">
        {TOPICS.map(t => <a key={t.key} href={'#help-' + t.key} onClick={jump(t.key)}><t.icon size={24} strokeWidth={1.6} aria-hidden="true" />{t.title}</a>)}
      </nav>
      {TOPICS.map(t => (
        <section key={t.key} className="hp-sec" id={'help-' + t.key}>
          <h2>{t.title}</h2>
          <div>
            <Steps t={t} />
            <a className="hg-go" {...linkTo(navigate, t.to)}>{t.go} <ChevronRight size={16} aria-hidden="true" /></a>
          </div>
        </section>
      ))}
      <section className="hp-ask">
        <h2>Still stuck? Send us a message</h2>
        <Contacts />
      </section>
    </div>
  )
}

// ── 2. A panel that slides in over the page they are on ──────────────────────
export function HelpPanel({ onClose }) {
  const { navigate } = useShop()
  const [at, setAt] = useState(null)
  const t = TOPICS.find(x => x.key === at)
  const box = useRef(null)
  const close = useRef(onClose); close.current = onClose
  useEffect(() => {
    const esc = e => { if (e.key === 'Escape') close.current() }
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', esc)
    return () => { document.body.style.overflow = before; window.removeEventListener('keydown', esc) }
  }, [])
  useEffect(() => { box.current?.focus({ preventScroll: true }) }, [at])
  return (<>
    <div className="sh-scrim" onClick={onClose} />
    <aside className="hd" role="dialog" aria-label="Need help?" ref={box} tabIndex={-1}>
      <div className="hd-top">
        {t ? <button className="hd-back" onClick={() => setAt(null)}><ChevronLeft size={18} /> All topics</button> : <h2>Need help?</h2>}
        <button className="hd-x" onClick={onClose} aria-label="Close help"><X size={20} strokeWidth={1.7} /></button>
      </div>
      <div className="hd-body" key={at || 'all'}>
        {t ? (<>
          <h3>{t.title}</h3>
          <Steps t={t} />
          <button className="hd-go" onClick={() => { onClose(); navigate(t.to) }}>{t.go}</button>
        </>) : TOPICS.map(x => (
          <button key={x.key} className="hd-row" onClick={() => setAt(x.key)}>
            <x.icon size={21} strokeWidth={1.6} aria-hidden="true" /><span>{x.title}</span><ChevronRight size={18} aria-hidden="true" />
          </button>
        ))}
      </div>
      <div className="hd-foot"><span>Still stuck? Send us a message</span><Contacts /></div>
    </aside>
  </>)
}

// ── 3. A tour that points at the real buttons, one at a time ─────────────────
const STOPS = [
  { at: ['.sh-nav', '.sh-burger'], title: 'Browse the toys', text: 'Collections, new arrivals and best sellers are all in here.' },
  { at: ['.sh-right [title="Search"]'], title: 'Search', text: 'Know what you want? Type its name here.' },
  { at: ['.sh-right [title="Wishlist"]'], title: 'Your wishlist', text: 'Press the heart on any toy and it’s saved here for later.' },
  { at: ['.sh-right button:nth-child(3)'], title: 'Your account', text: 'Sign in to see your orders. You can also order without an account.' },
  { at: ['.sh-carticon'], title: 'Your cart', text: 'Toys you add wait here. Open it and press Check out when you’re ready.' },
  { title: 'Paying and delivery', text: 'At checkout, pay by bank transfer or cash. Delivery is free to your door in Malé and Hulhumalé, or to your boat for all other islands.' },
]
export function HelpTour({ onClose }) {
  const { navigate } = useShop()
  const [i, setI] = useState(0)
  const [box, setBox] = useState(null)
  const stop = STOPS[i], last = i === STOPS.length - 1
  const close = useRef(onClose); close.current = onClose
  const measure = useCallback(() => {
    const el = (STOPS[i].at || []).map(s => document.querySelector(s)).find(e => e && e.getClientRects().length)
    if (!el) { setBox(null); return }
    const r = el.getBoundingClientRect(), pad = 6
    setBox({ left: r.left - pad, top: r.top - pad, width: r.width + pad * 2, height: r.height + pad * 2 })
  }, [i])
  useLayoutEffect(() => {
    measure()
    window.addEventListener('resize', measure); window.addEventListener('scroll', measure, { passive: true })
    return () => { window.removeEventListener('resize', measure); window.removeEventListener('scroll', measure) }
  }, [measure])
  useEffect(() => {
    const key = e => { if (e.key === 'Escape') close.current() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  const card = useRef(null)
  useEffect(() => { card.current?.focus({ preventScroll: true }) }, [i])
  const W = Math.min(340, window.innerWidth - 32)
  const mid = box ? box.left + box.width / 2 : 0
  const left = box ? Math.max(16, Math.min(window.innerWidth - W - 16, mid - W / 2)) : 0
  return (
    <div className="ht" role="dialog" aria-modal="true" aria-label="Show me around">
      {box ? <div className="ht-spot" style={box} /> : <div className="ht-dim" />}
      <div className={'ht-card' + (box ? '' : ' mid')} ref={card} tabIndex={-1} style={box ? { left, top: box.top + box.height + 16, width: W, '--tip': `${mid - left}px` } : { width: W }}>
        <button className="ht-x" onClick={onClose} aria-label="End the tour"><X size={18} strokeWidth={1.8} /></button>
        <h2>{stop.title}</h2>
        <p>{stop.text}</p>
        <div className="ht-foot">
          <span>{i + 1} of {STOPS.length}</span>
          {i > 0 && <button className="ht-back" onClick={() => setI(i - 1)}>Back</button>}
          <button className="ht-next" onClick={() => { if (!last) return setI(i + 1); onClose(); navigate('/products') }}>{last ? 'Start shopping' : 'Next'}</button>
        </div>
      </div>
    </div>
  )
}

export const HELP_CSS = `
  .hg-steps{ margin:0; padding:0; list-style:none; counter-reset:s; display:grid; gap:14px; }
  .hg-steps li{ counter-increment:s; position:relative; padding-left:36px; font-size:15px; line-height:1.65; color:#3d3730; }
  .hg-steps li::before{ content:counter(s); position:absolute; left:0; top:1px; width:23px; height:23px; border-radius:50%; background:#0d1b2a; color:#fff; font-size:12px; font-weight:600; line-height:23px; text-align:center; }
  ul.hg-steps li{ padding-left:18px; } ul.hg-steps li::before{ content:''; left:0; top:10px; width:6px; height:6px; background:#C64F2D; }
  ul.hg-steps + .hg-note{ padding-left:18px; } ul.hg-steps ~ .hg-go{ margin-left:18px; }
  .hg-steps b{ color:#1d1a16; font-weight:600; }
  .hg-b{ display:inline-flex; align-items:center; gap:5px; padding:1px 9px; border:1px solid #d9cfc0; border-radius:99px; background:#fff; color:#1d1a16; font-size:13px; font-weight:600; line-height:1.6; white-space:nowrap; vertical-align:1px; }
  .hg-note{ margin:14px 0 0; padding-left:36px; font-size:14px; color:#6d6458; }
  .hg-go{ display:inline-flex; align-items:center; gap:4px; margin:18px 0 0 36px; padding:4px 0; font-size:14.5px; font-weight:600; text-decoration:none; }
  .sh a.hg-go{ color:#B54424; } .hg-go:hover{ text-decoration:underline; text-underline-offset:4px; }
  .hg-contacts{ display:flex; flex-wrap:wrap; gap:10px; }
  .hg-contacts a{ display:inline-flex; align-items:center; gap:8px; min-height:44px; padding:0 18px; box-sizing:border-box; border:1px solid #C64F2D; border-radius:99px; font-size:14px; font-weight:500; text-decoration:none; transition:background .15s, color .15s; }
  .sh .hg-contacts a{ color:#B54424; } .sh .hg-contacts a:hover{ background:#C64F2D; color:#fff; }

  .hp{ max-width:960px; margin:0 auto; padding:clamp(32px,5vw,64px) 22px 80px; box-sizing:border-box; }
  .hp h1{ margin:0; font-size:clamp(30px,4vw,44px); font-weight:700; letter-spacing:-1px; line-height:1.15; }
  .hp-lead{ margin:10px 0 0; font-size:16px; line-height:1.6; color:#6d6458; }
  .hp-nav{ display:grid; grid-template-columns:repeat(6,1fr); margin:32px 0 12px; background:#fff; border:1px solid #e6ddcf; border-radius:16px; overflow:hidden; }
  .hp-nav a{ display:flex; flex-direction:column; align-items:center; justify-content:center; gap:10px; padding:22px 8px; font-size:13.5px; font-weight:500; text-align:center; text-decoration:none; border-left:1px solid #efe8dc; margin-left:-1px; transition:background .15s; }
  .hp-nav a svg{ color:#C64F2D; } .hp-nav a:hover{ background:#fdf6ec; }
  .hp-sec{ display:grid; grid-template-columns:240px 1fr; gap:16px 40px; padding:40px 0; border-bottom:1px solid #e6ddcf; scroll-margin-top:84px; }
  .hp-sec h2, .hp-ask h2{ margin:0; font-size:21px; font-weight:600; letter-spacing:-.3px; line-height:1.35; }
  .hp-ask{ padding:40px 0 0; display:grid; gap:20px; }
  @media(max-width:760px){
    .hp-nav{ grid-template-columns:repeat(2,1fr); margin-top:24px; }
    .hp-nav a{ flex-direction:row; justify-content:flex-start; gap:10px; padding:15px 14px; text-align:left; border-top:1px solid #efe8dc; margin-top:-1px; }
    .hp-nav a svg{ width:20px; flex:none; }
    .hp-sec{ grid-template-columns:1fr; padding:30px 0; }
  }

  .hd{ position:fixed; top:0; right:0; z-index:490; width:min(440px,100vw); height:100%; height:100dvh; background:#FAF6EE; display:flex; flex-direction:column; outline:none; animation:shSlide .28s cubic-bezier(.2,.75,.25,1); }
  .hd-top{ display:flex; align-items:center; justify-content:space-between; padding:18px 14px 14px 24px; }
  .hd-top h2{ margin:0; font-size:22px; font-weight:700; letter-spacing:-.4px; }
  .hd-x{ width:44px; height:44px; display:grid; place-items:center; background:none; border:0; color:inherit; cursor:pointer; }
  .hd-back{ display:flex; align-items:center; gap:4px; min-height:44px; margin-left:-6px; padding:0; background:none; border:0; color:#B54424; font-size:14.5px; font-weight:600; cursor:pointer; }
  .hd-body{ flex:1; overflow-y:auto; padding:6px 24px 28px; animation:shFade .2s ease; }
  .hd-body h3{ margin:4px 0 20px; font-size:24px; font-weight:700; letter-spacing:-.5px; }
  .hd-row{ display:flex; align-items:center; gap:16px; width:100%; min-height:66px; padding:0; background:none; border:0; border-bottom:1px solid #e6ddcf; color:inherit; font-size:16px; font-weight:500; text-align:left; cursor:pointer; }
  .hd-row span{ flex:1; } .hd-row svg:first-child{ color:#C64F2D; } .hd-row svg:last-child{ color:#a3978a; } .hd-row:hover span{ text-decoration:underline; text-underline-offset:4px; }
  .hd-go{ width:100%; min-height:50px; margin-top:26px; background:#0d1b2a; color:#fff; border:0; border-radius:99px; font-size:15px; font-weight:600; cursor:pointer; }
  .hd-foot{ display:grid; gap:12px; padding:18px 24px 22px; background:#fff; border-top:1px solid #e6ddcf; font-size:14px; color:#6d6458; }

  .ht{ position:fixed; inset:0; z-index:500; }
  .ht-spot{ position:fixed; border-radius:14px; box-shadow:0 0 0 3px #FFA500, 0 0 0 200vmax rgba(13,27,42,.62); transition:all .3s cubic-bezier(.2,.75,.25,1); }
  .ht-dim{ position:fixed; inset:0; background:rgba(13,27,42,.62); }
  .ht-card{ position:fixed; box-sizing:border-box; padding:22px 22px 18px; background:#fff; color:#0d1b2a; border-radius:16px; outline:none; transition:left .3s cubic-bezier(.2,.75,.25,1); }
  .ht-card::before{ content:''; position:absolute; top:-7px; left:calc(var(--tip) - 8px); width:16px; height:16px; background:#fff; transform:rotate(45deg); border-radius:3px; }
  .ht-card.mid{ left:50%; top:50%; transform:translate(-50%,-50%); } .ht-card.mid::before{ display:none; }
  .ht-card h2{ margin:0 32px 6px 0; font-size:18px; font-weight:700; letter-spacing:-.3px; }
  .ht-card p{ margin:0; font-size:14.5px; line-height:1.6; color:#3d3730; }
  .ht-x{ position:absolute; top:8px; right:8px; width:44px; height:44px; display:grid; place-items:center; background:none; border:0; color:#6d6458; cursor:pointer; }
  .ht-foot{ display:flex; align-items:center; gap:8px; margin-top:16px; font-size:13px; color:#6d6458; } .ht-foot span{ flex:1; }
  .ht-back, .ht-next{ min-height:44px; padding:0 18px; border:0; border-radius:99px; background:none; color:#0d1b2a; font-size:14px; font-weight:600; cursor:pointer; }
  .ht-next{ background:#0d1b2a; color:#fff; }
`
