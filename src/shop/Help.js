import React from 'react'
import { Search, Heart, User, ShoppingCart, SlidersHorizontal, ChevronRight, Instagram, Facebook, Mail, MessageCircle, Compass, Truck, Wallet, PackageCheck, Undo2 } from 'lucide-react'
import { useShop, usePageMeta, instagramOf, facebookOf, linkTo } from './core'

// The guide behind "Need help?" in the footer: how to find a toy, order it, pay
// for it, get it delivered, follow it and send it back. The rules themselves
// live in the policy pages; keep the two in step.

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
    <><b>Malé and Hulhumalé:</b> we bring it to your building entrance, usually within 1–2 working days after we confirm your order.</>,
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

export function HelpPage() {
  const { navigate } = useShop()
  usePageMeta('Need help?', 'How to find a toy, order it, pay, get it delivered and return it at Bricks & Joy.')
  const jump = k => e => { e.preventDefault(); document.getElementById('help-' + k)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
  return (
    <div className="hp">
      <style>{HELP_CSS}</style>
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

const HELP_CSS = `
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
`
