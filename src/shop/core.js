import React, { createContext, useContext, useEffect, useRef, useState } from 'react'
import {
  ShoppingBag, ShoppingCart, Search, User, Menu, X, Star, Package, Plus, Minus, Trash2, Lock, Heart, Instagram, Facebook
} from 'lucide-react'
import { CAR_REVEAL_CSS, OLD_BACKGROUNDS } from './CarReveal'
import { SALE_CSS } from './saleSlide'
import { orderCategories } from '../lib/shopCategories'
import { makeMatcher } from '../lib/shopSearch'

// ── Brand / config ────────────────────────────────────────────────────────────
export const BRAND = 'Bricks & Joy'

// A real link that still changes page without a reload. Search engines only
// follow links, not buttons, and people can open one in a new tab.
export const linkTo = (navigate, to) => ({
  href: to,
  onClick: e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) { e.stopPropagation(); return }
    e.preventDefault(); e.stopPropagation(); navigate(to)
  },
})
// For something that is pressed but is not a link or a button: it can also be
// reached with Tab and pressed with Enter or Space, and is read out as a button.
export const pressable = (fn, label) => ({
  role: 'button', tabIndex: 0, 'aria-label': label, onClick: fn,
  onKeyDown: e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); fn(e) } },
})
export const BANK = { name: 'BRICKS & JOY', account: '7770000257209' }
export const INSTAGRAM = 'https://www.instagram.com/bricksandjoy.mv/'
export const FACEBOOK = 'https://www.facebook.com/profile.php?id=61591379162520'
export const HANDLE = 'bricksandjoy.mv'            // our name on both
export const PHONE = '+960 999 8378'
// Only a real profile address, never the bare site
export const instagramOf = s => (/^https:\/\/(www\.)?instagram\.com\/[^/?#]+/i.test(s?.instagram || '') ? s.instagram : '')
export const facebookOf = s => (/^https:\/\/([a-z]+\.)?facebook\.com\/[^/?#]+/i.test(s?.facebook || '') ? s.facebook : '')
export const WHATSAPP = ''                          // e.g. '9607xxxxxx' — blank hides the button

// While false, the public sees a "coming soon" page. Preview the real site by
// visiting the homepage with ?preview=on once (remembered on your device).
// The back office → Website tab has the ready-made preview link.
export const SHOP_LIVE = false
const PREVIEW_KEY = 'bnj_shop_preview'
export function previewAllowed() {
  try {
    const p = new URLSearchParams(window.location.search).get('preview')
    if (p === 'on' || p === '1') { localStorage.setItem(PREVIEW_KEY, '1'); return true }
    if (p === 'off') { localStorage.removeItem(PREVIEW_KEY); return false }
    return localStorage.getItem(PREVIEW_KEY) === '1'
  } catch { return false }
}

// Delivery zones + gift wrapping fee — the back office can override all of
// these under Website → Delivery & gift wrapping; these are only the fallbacks
// used before anything has been saved there.
//
// Delivery is free everywhere we go: within the Malé area, or to a boat.
export const SHIPPING = [
  { label: 'Within Malé area', fee: 0 },
  { label: 'Boats', fee: 0 },
]
export const GIFT_WRAP_FEE = 30

// Everything the back office → Website tab can edit. Stored in the site_settings
// table and merged over these defaults at load time.
export const DEFAULT_SETTINGS = {
  live: SHOP_LIVE,
  hero_title: 'Toys that spark joy ✨',
  hero_subtitle: 'Building sets, bouquets & gifts — delivered across the Maldives. Find the perfect present in a few taps.',
  // The words over the homepage cars, one set per car in order: a headline,
  // a line under it and a button to a page. Blank fields are left out.
  hero_slides: [
    { title: 'Welcome', subtitle: 'Toys, sets & gifts, delivered across the Maldives.', button: 'Shop all products', link: '/products' },
    { title: 'New arrivals', subtitle: 'The latest sets, just landed.', button: 'Shop new arrivals', link: '/new-arrivals' },
    { title: 'Best sellers', subtitle: 'The sets everyone is building.', button: 'Shop best sellers', link: '/best-sellers' },
  ],
  announcement: '',
  promos: ['Island-wide delivery', 'Gift wrapping available', 'Safe, quality toys'],
  gift_wrap_fee: GIFT_WRAP_FEE,
  shipping: SHIPPING,
  instagram: INSTAGRAM,
  facebook: FACEBOOK,
  whatsapp: WHATSAPP,
  free_delivery_over: 0,
  // Product pages say how many are left only when this is switched on
  show_stock: false,
  // Words on the homepage and footer, all editable in the back office
  home_text: {
    new_label: 'New arrivals', new_title: 'The latest sets, just landed',
    best_label: 'Best sellers', best_title: 'The sets everyone is building',
    drive_1: 'Free Delivery Across Maldives', drive_2: 'Request For Gift Wrapping',
  },
  slogan: 'Creating joy, one brick at a time',
  footer_tagline: 'Toys, building sets & gifts that spark joy — delivered across the Maldives.',
  // The homepage slide shown while there is a sale (saleSlide.js)
  sale_slide: { on: true, title: 'The sale is on', subtitle: '', button: 'Shop the sale', timer: 'sale', ends_at: '' },
  // The box under Best sellers with Instagram and Facebook buttons (FindUs.js)
  find_us: { on: true, title: 'Find us on', text: 'See the newest sets first, or send us a message.' },
  // Registration number, address, email, hours — shown on the About & Contact
  // page and filled into the policy pages. The registered name and phone are
  // only filled into the policy pages.
  business: {},
  // Policy page texts; an empty one uses the default in policies.js
  policies: {},
  // The homepage hero: each real car turns into its LEGO version. Edited in the
  // back office → Website → Homepage cars. bg: one of HERO_BACKGROUNDS or an image URL.
  hero_cars: [
    { name: 'McLaren MCL38 · F1 2024', real: '/hero/mclaren-real.webp?v=6', lego: '/hero/mclaren-lego.webp?v=6', bg: 'silk', product_id: '' },
    { name: 'Ferrari Daytona SP3', real: '/hero/daytona-real.webp?v=6', lego: '/hero/daytona-lego.webp?v=6', bg: 'waves', product_id: '' },
    { name: 'Ferrari SF-24 · F1 2024', real: '/hero/sf24-real.webp?v=6', lego: '/hero/sf24-lego.webp?v=6', bg: 'aurora', product_id: '' },
  ],
}
// Built-in hero pictures are re-made now and then: point saved copies of them
// at the latest version so browsers don't keep showing the old ones. Built-in
// cars move to the backdrop they ship with now unless someone picked another,
// and backdrops that were replaced become their successors.
const HERO_PICS_V = 6
const latestPic = u => (typeof u === 'string' ? u.replace(/^(\/hero\/[\w-]+\.webp)(\?v=\d+)?$/, `$1?v=${HERO_PICS_V}`) : u)
const heroCarFix = c => {
  if (!c) return c
  const out = { ...c, real: latestPic(c.real), lego: latestPic(c.lego) }
  const built = (name, from, to) => { if (out.bg === from && new RegExp(`^/hero/${name}-lego\\.webp`).test(out.lego || '')) out.bg = to }
  built('sf24', 'garage', 'aurora'); built('mclaren', 'track', 'silk'); built('daytona', 'garage', 'waves')
  out.bg = OLD_BACKGROUNDS[out.bg] || out.bg
  return out
}
export const mergeSettings = d => ({ ...DEFAULT_SETTINGS, ...(d || {}), shipping: (d?.shipping?.length ? d.shipping : DEFAULT_SETTINGS.shipping), promos: (d?.promos?.length ? d.promos : DEFAULT_SETTINGS.promos), hero_cars: (Array.isArray(d?.hero_cars) ? d.hero_cars.map(heroCarFix) : DEFAULT_SETTINGS.hero_cars), hero_slides: (Array.isArray(d?.hero_slides) && d.hero_slides.length ? d.hero_slides : DEFAULT_SETTINGS.hero_slides), home_text: { ...DEFAULT_SETTINGS.home_text, ...(d?.home_text || {}) }, sale_slide: { ...DEFAULT_SETTINGS.sale_slide, ...(d?.sale_slide || {}) }, find_us: { ...DEFAULT_SETTINGS.find_us, ...(d?.find_us || {}) }, business: { phone: PHONE, ...(d?.business || {}) }, policies: { ...(d?.policies || {}) },
  // the address of instagram itself is an old placeholder, not a choice
  instagram: /^https?:\/\/(www\.)?instagram\.com\/?$/i.test(d?.instagram || '') ? INSTAGRAM : d?.instagram ?? INSTAGRAM })

// What to store when the Website page is saved: only the parts changed on that
// page since it was opened, laid over what is stored now. Saving the page's whole
// copy put back old values for anything changed elsewhere in the meantime.
const PARTS = ['business', 'policies', 'home_text', 'sale_slide', 'find_us']
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
export function settingsToStore(stored, opened, now) {
  const out = { ...(stored || {}) }
  for (const k of Object.keys(now)) {
    if (same(now[k], opened[k])) continue
    if (!PARTS.includes(k)) { out[k] = now[k]; continue }
    out[k] = { ...(out[k] || {}) }
    for (const j of Object.keys(now[k] || {})) if (!same(now[k][j], opened[k]?.[j])) out[k][j] = now[k][j]
  }
  return out
}

// Products looked at lately, newest first
const RECENT_KEY = 'bnj_recent'
export const readRecent = () => { try { const v = JSON.parse(localStorage.getItem(RECENT_KEY)); return Array.isArray(v) ? v : [] } catch { return [] } }
export const noteViewed = id => { try { localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...readRecent().filter(x => x !== id)].slice(0, 12))) } catch {} }
// Things to suggest beside a cart: recently viewed first, then the same
// kind of toy as what is in it, then featured ones — never what is already in it
export function suggestFor(cart, products, n = 6) {
  const inCart = new Set(cart.map(c => c.id))
  const seen = readRecent().map(id => products.find(p => p.id === id)).filter(p => p && !inCart.has(p.id) && !isSoldOut(p))
  const wanted = new Set(cart.map(c => products.find(p => p.id === c.id)?.category).filter(Boolean))
  const rank = p => (wanted.has(p.category) ? 0 : p.featured ? 1 : 2)
  const rest = products.filter(p => !inCart.has(p.id) && !seen.includes(p) && !isSoldOut(p)).sort((a, b) => rank(a) - rank(b))
  return [...seen, ...rest].slice(0, n)
}

// Out of stock. Sold-out toys stay on the shop, marked as sold out and with no
// way to add them to the cart, so people can still see and save them; retired
// (discontinued) toys never reach the shop at all.
export const isSoldOut = p => !(Number(p?.stock_qty) > 0)
// Keep a list's own order but move sold-out toys after the ones on the shelf.
export const inStockFirst = list => [...list.filter(p => !isSoldOut(p)), ...list.filter(isSoldOut)]

// Sale-price helpers
export const onSale = p => p && num(p.sale_price) > 0 && num(p.sale_price) < num(p.sell_price)
export const effPrice = p => onSale(p) ? num(p.sale_price) : num(p.sell_price)

// ── helpers ───────────────────────────────────────────────────────────────────
export const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n }
export const money = n => `MVR ${num(n) % 1 === 0 ? num(n).toLocaleString('en-US') : num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
// A fee of nothing is worth saying in words. "MVR 0" beside gift wrapping reads
// like a price that failed to load rather than a thing the shop is giving away.
export const feeOrFree = n => (num(n) > 0 ? money(n) : 'Free')
export const genInvoice = () => 'INV-' + Date.now().toString().slice(-6)

export const CART_KEY = 'bnj_shop_cart'
export const readCart = () => { try { const v = JSON.parse(localStorage.getItem(CART_KEY)); return Array.isArray(v) ? v : [] } catch { return [] } }
export const writeCart = c => { try { localStorage.setItem(CART_KEY, JSON.stringify(c)) } catch {} }

export const WISH_KEY = 'bnj_shop_wishlist'

// A red heart pops on the button that was pressed and flies in an arc to the
// wishlist icon in the header, which gives a small bounce when it lands
const HEART_SVG = '<svg viewBox="0 0 24 24" width="100%" height="100%"><path fill="#E0413A" d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.8 4.5c2.1 0 3.6 1.2 4.4 2.5.8-1.3 2.3-2.5 4.4-2.5 3.8 0 5.9 3.9 4.4 7.3C19.5 16.4 12 21 12 21z"/></svg>'
export function flyHeart(fromEl) {
  if (typeof document === 'undefined') return
  const target = document.querySelector('.sh-icon[title="Wishlist"]')
  const bump = () => { if (!target) return; target.classList.remove('wish-bump'); void target.offsetWidth; target.classList.add('wish-bump'); target.addEventListener('animationend', () => target.classList.remove('wish-bump'), { once: true }) }
  if (fromEl?.animate) fromEl.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.35)' }, { transform: 'scale(.9)' }, { transform: 'scale(1)' }], { duration: 420, easing: 'ease-out' })
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  if (!fromEl || !target || reduce) { bump(); return }
  const a = fromEl.getBoundingClientRect(), b = target.getBoundingClientRect()
  if (!a.width || !b.width) { bump(); return }
  const size = 26
  const x0 = a.left + a.width / 2 - size / 2, y0 = a.top + a.height / 2 - size / 2
  const x1 = b.left + b.width / 2 - size / 2, y1 = b.top + b.height / 2 - size / 2
  const dx = x1 - x0, dy = y1 - y0
  // a little ring bursting out of the button
  const ring = document.createElement('span')
  ring.style.cssText = `position:fixed;left:${a.left + a.width / 2 - 20}px;top:${a.top + a.height / 2 - 20}px;width:40px;height:40px;border-radius:50%;border:2px solid #E0413A;pointer-events:none;z-index:9999`
  document.body.appendChild(ring)
  ring.animate([{ transform: 'scale(.3)', opacity: .9 }, { transform: 'scale(1.6)', opacity: 0 }], { duration: 500, easing: 'ease-out' }).onfinish = () => ring.remove()
  const h = document.createElement('div')
  h.innerHTML = HEART_SVG
  h.style.cssText = `position:fixed;left:${x0}px;top:${y0}px;width:${size}px;height:${size}px;pointer-events:none;z-index:10000;filter:drop-shadow(0 4px 8px rgba(224,65,58,.35))`
  document.body.appendChild(h)
  const lift = Math.min(140, Math.abs(dy) * 0.35 + 60)
  const anim = h.animate([
    { transform: 'translate(0,0) scale(.4)', opacity: 0 },
    { transform: 'translate(0,-14px) scale(1.25)', opacity: 1, offset: .15 },
    { transform: `translate(${dx * .5}px,${dy * .5 - lift}px) scale(1)`, opacity: 1, offset: .55 },
    { transform: `translate(${dx}px,${dy}px) scale(.45)`, opacity: .9 },
  ], { duration: 850, easing: 'cubic-bezier(.45,0,.3,1)' })
  anim.onfinish = () => { h.remove(); bump() }
}
export const readWish = () => { try { const v = JSON.parse(localStorage.getItem(WISH_KEY)); return Array.isArray(v) ? v : [] } catch { return [] } }
export const writeWish = w => { try { localStorage.setItem(WISH_KEY, JSON.stringify(w)) } catch {} }

// Drop an unknown column and retry — keeps checkout working across schema drift.
// Retry a save without a column this database does not have yet.
//
// Only for that. This used to match any error message with a column name in it,
// and Postgres puts a column name in plenty of them — "null value in column
// \"qty\" violates not-null constraint" among others. So an order that should
// have been refused had its quantity quietly deleted and was saved again, taking
// the column default of 1. An error handler that discards the data it could not
// save is worse than the error.
//
// The message has to actually say the column is missing.
const MISSING_COLUMN = /column .* does not exist|could not find|schema cache/i

export function dropMissingCol(error, payload) {
  const msg = error?.message || ''
  if (!MISSING_COLUMN.test(msg)) return false
  const m = msg.match(/'([a-z_]+)' column/i) || msg.match(/column "?([a-z_]+)"?/i)
  const col = m && m[1]
  if (col && col in payload) { delete payload[col]; return true }
  return false
}

// ── context ───────────────────────────────────────────────────────────────────
export const ShopContext = createContext(null)

// The tab title and the description search engines show under it. Each page
// that matters for search says what it is; anything left blank falls back to
// the shop's name.
export const SHOP_DESCRIPTION = 'Toys, building sets & gifts that spark joy — delivered across the Maldives.'
export function usePageMeta(title, description) {
  useEffect(() => {
    document.title = title ? `${title} — ${BRAND}` : BRAND
    let tag = document.querySelector('meta[name="description"]')
    if (!tag) { tag = document.createElement('meta'); tag.name = 'description'; document.head.appendChild(tag) }
    const text = String(description || SHOP_DESCRIPTION).replace(/\s+/g, ' ').trim()
    tag.content = text.length > 158 ? text.slice(0, 155).replace(/\s+\S*$/, '') + '…' : text
  }, [title, description])
}
export const useShop = () => useContext(ShopContext)

// ── small components ───────────────────────────────────────────────────────────
// Supplier photos often leave the toy small in a corner of a big white canvas.
// On the product page the picture is cropped to the toy — and a small one
// enlarged and sharpened — in the browser before it is shown (our own storage is read through the API, so the pixels can be read).
// Done once per photo per visit; anything that cannot be read is shown as it is.
const trimmedCache = new Map()
function useTrimmed(src, on) {
  const [out, setOut] = useState(() => ({ src, url: (on && trimmedCache.get(src)?.url) || null }))
  useEffect(() => {
    if (!on || !src) return
    let live = true
    if (!trimmedCache.has(src)) {
      const job = { url: null }
      job.p = import('../lib/imageCompress').then(async ({ fetchImageBlob, enhancePhoto, storagePathFromUrl }) => {
        if (!storagePathFromUrl(src) && !/^https?:\/\//i.test(src)) return null   // not a picture we can fetch
        // Cropped to the toy, and a small picture enlarged and sharpened.
        const t = await enhancePhoto(await fetchImageBlob(src), { minSide: 1600 })
        return t ? URL.createObjectURL(t.blob) : null
      }).catch(() => null).then(u => { job.url = u; return u })
      trimmedCache.set(src, job)
    }
    trimmedCache.get(src).p.then(u => { if (live && u) setOut({ src, url: u }) })
    return () => { live = false }
  }, [src, on])
  if (!on) return src
  if (out.src === src && out.url) return out.url
  return trimmedCache.get(src)?.url || src
}

// A photo in our own storage can be asked for smaller: the server makes a
// copy no bigger than `w` pixels once and keeps it. Rows of cards use 640 — a
// two-column phone tile is about 200 points wide, so 640 is sharp at 3x —
// instead of the 2000-pixel original a phone was drawing half-loaded.
export function sizedPhoto(src, w = 640) {
  const s = String(src || '')
  if (!w || !/\/api\/storage\/uploads\/[^?/]+$/.test(s)) return s
  return `${s}?w=${w}`
}

export function ProductImage({ src: given, name, style, className, trim = false, eager = false, size = 640 }) {
  const trimmed = useTrimmed(given, trim)
  // The product page's own pictures (trim) stay full size; everything else
  // gets the smaller copy, falling back to the original if that fails.
  const [useOriginal, setUseOriginal] = useState(false)
  const src = trim || useOriginal ? trimmed : sizedPhoto(trimmed, size)
  const [failed, setFailed] = useState(false)
  // Shown only once the whole picture is in, so a slow connection never shows
  // half a photo; until then the white tile sits there on its own.
  const [loadedSrc, setLoadedSrc] = useState(null)
  const ready = loadedSrc === src
  if (!src || failed) {
    return (
      <div className={className} style={{ ...style, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg,#fff4e0,#ffe9c7)' }}>
        <Package size={34} color="#e9b048" />
      </div>
    )
  }
  // Contained, not cropped. A toy photographed on white is the whole point of
  // the picture — filling the square cut the ends off long boxes like an
  // aeroplane or a camera. The small inset stops it touching the card's edge.
  // Lazy unless it is the first thing on screen: a page of cards otherwise asks
  // for every photo at once, and the ones in view queue behind the ones far
  // below. `eager` is for the product page's main picture.
  return (
    <img className={className} src={src} alt={name}
      onError={() => { if (!useOriginal && !trim && src !== trimmed) setUseOriginal(true); else setFailed(true) }}
      onLoad={() => setLoadedSrc(src)}
      ref={el => { if (el && el.complete && el.naturalWidth > 0 && loadedSrc !== src) setLoadedSrc(src) }}
      loading={eager ? 'eager' : 'lazy'} decoding="async"
      style={{ objectFit: 'contain', background: '#fff', padding: 5, boxSizing: 'border-box', ...style, opacity: ready ? 1 : 0, transition: 'opacity .25s ease' }} />
  )
}

export function Stars({ rating = 0, size = 14, showValue = false, count }) {
  const r = Math.round(num(rating))
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
      {[1, 2, 3, 4, 5].map(i => (
        <Star key={i} size={size} color="#f5a623" fill={i <= r ? '#f5a623' : 'none'} />
      ))}
      {showValue && count > 0 && <span style={{ fontSize: 12, color: '#8a8278', marginLeft: 4 }}>{num(rating).toFixed(1)} ({count})</span>}
      {showValue && !count && <span style={{ fontSize: 12, color: '#b8ab97', marginLeft: 4 }}>No reviews yet</span>}
    </span>
  )
}

export function VideoEmbed({ url }) {
  if (!url) return null
  const yt = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([\w-]{11})/)
  if (yt) return (
    <div style={{ position: 'relative', paddingTop: '56.25%', borderRadius: 14, overflow: 'hidden', background: '#000' }}>
      <iframe title="Demo video" src={`https://www.youtube.com/embed/${yt[1]}`} allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0 }} />
    </div>
  )
  return <video src={url} controls style={{ width: '100%', borderRadius: 14, background: '#000' }} />
}

// Built like the back office's inventory card: the photograph floats on its own
// rounded tile and the words sit on the page underneath it, rather than
// everything living inside one bordered box. The tile carries the lift on hover
// — the text stays put, so a row of cards does not jitter as the cursor crosses
// it.
export function ProductCard({ p }) {
  const { navigate, addToCart, wishlist, toggleWish, settings } = useShop()
  const low = Number(p.stock_qty) > 0 && Number(p.stock_qty) <= 3
  const out = isSoldOut(p)
  const sale = onSale(p)
  const wished = wishlist?.includes(p.id)
  const tag = p.badge || (sale ? `Save ${Math.round((1 - num(p.sale_price) / num(p.sell_price)) * 100)}%` : null)
  return (
    <div className={'sh-card' + (out ? ' sold' : '')} onClick={() => navigate(`/product/${p.id}`)}>
      <div className="sh-photo">
        {out && <span className="sh-soldout">Sold out</span>}
        <ProductImage src={p.photo_url} name={p.name} className="sh-photo-img" style={{ width: '100%', height: '100%', padding: 0 }} />
        {tag && !out && <span className="sh-tag" style={sale && !p.badge ? { background: '#E24B4A' } : undefined}>{tag}</span>}
        <button className="sh-heart" title={wished ? 'Remove from wishlist' : 'Save to wishlist'} onClick={e => { e.stopPropagation(); toggleWish(p.id, e) }}>
          <Heart size={17} color={wished ? '#E24B4A' : '#9a9186'} fill={wished ? '#E24B4A' : 'none'} />
        </button>
      </div>

      <div className="bd">
        <a className="sh-name" {...linkTo(navigate, `/product/${p.id}`)}>{p.name}</a>
        {p.category && <span className="sh-cat">{p.category}</span>}
        {low && settings?.show_stock && <span className="sh-low">Only {p.stock_qty} left</span>}
        <div className="sh-buyrow">
          <span className="sh-price">{money(effPrice(p))}{sale && <span className="sh-was">{money(p.sell_price)}</span>}</span>
          <button className="sh-buy" title={out ? 'Sold out' : 'Add to cart'} disabled={out} onClick={e => { e.stopPropagation(); addToCart(p) }}>
            {out ? 'Sold out' : 'Add'}
          </button>
        </div>
      </div>
    </div>
  )
}

export function QtyStepper({ qty, onChange, min = 1, max = 99 }) {
  return (
    <div className="sh-qty">
      <button type="button" aria-label="One less" onClick={() => onChange(Math.max(min, qty - 1))}><Minus size={13} /></button>
      <span>{qty}</span>
      <button type="button" aria-label="One more" onClick={() => onChange(Math.min(max, qty + 1))}><Plus size={13} /></button>
    </div>
  )
}

// A date typed as DD/MM/YYYY. The browser's own date box follows the language of
// the device, so many people here were shown month first. Typing the numbers is
// enough, the slashes come by themselves. Gives back YYYY-MM-DD, '' when empty,
// or 'bad' while it isn't a whole, real date that has already been.
const isoToDmy = v => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}` : '')
export const isPastDate = v => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) return false
  const [y, m, d] = v.split('-').map(Number), t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d && y >= 1900 && t <= new Date()
}
export function DateField({ value, onChange, className = '', ...rest }) {
  const [text, setText] = useState(() => isoToDmy(value))
  const type = raw => {
    let s = isoToDmy(raw.trim()) || raw   // filled in by the browser as YYYY-MM-DD
    s = s.replace(/[.\-\s]/g, '/').replace(/^(\d)\//, '0$1/').replace(/^(\d\d)\/(\d)\//, '$1/0$2/')
    const n = s.replace(/\D/g, '').slice(0, 8)
    // a slash the person typed themselves stays, one we add waits for the next number
    const own = /\/$/.test(s) && (n.length === 2 || n.length === 4) && s.length > text.length
    const out = [n.slice(0, 2), n.slice(2, 4), n.slice(4)].filter(Boolean).join('/') + (own ? '/' : '')
    setText(out)
    const iso = n.length === 8 ? `${n.slice(4)}-${n.slice(2, 4)}-${n.slice(0, 2)}` : ''
    onChange(!n ? '' : isPastDate(iso) ? iso : 'bad')
  }
  const wrong = text.length === 10 && value === 'bad'
  return <input {...rest} className={(className + (wrong ? ' dt-bad' : '')).trim()} type="text" inputMode="numeric" autoComplete="bday" placeholder="DD/MM/YYYY" maxLength={10} value={text} aria-invalid={wrong || undefined} onChange={e => type(e.target.value)} />
}

export function Field({ label, children, required }) {
  // The label is tied to its box, so tapping it focuses the box and screen
  // readers and password managers know what each box is for
  const auto = React.useId()
  const one = React.isValidElement(children) && (['input', 'select', 'textarea'].includes(children.type) || children.type === DateField)
  const id = one ? children.props.id || auto : undefined
  return (
    <div className="sh-field">
      <label htmlFor={id}>{label}{required && ' *'}</label>
      {one && !children.props.id ? React.cloneElement(children, { id }) : children}
    </div>
  )
}

// ── header / footer ────────────────────────────────────────────────────────────
export function Header() {
  const { navigate, loc, cartCount, user, setCartOpen, wishlist } = useShop()
  const [term, setTerm] = useState('')
  const [menu, setMenu] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [logoOk, setLogoOk] = useState(true)
  // On the home page the header sits over the hero, see-through, until the
  // page is scrolled; its height is published so the hero can slide under it.
  const [scrolled, setScrolled] = useState(false)
  const head = useRef(null)
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  useEffect(() => {
    const el = head.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => document.documentElement.style.setProperty('--sh-head-h', el.offsetHeight + 'px'))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const over = loc.path === '/' && !scrolled && !menu && !searchOpen
  const go = to => { setMenu(false); setSearchOpen(false); navigate(to) }
  const submit = () => { const t = term.trim(); go(t ? `/products?q=${encodeURIComponent(t)}` : '/products') }
  const links = [['/products', 'Collections'], ['/new-arrivals', 'New arrivals'], ['/best-sellers', 'Best sellers'], ['/about', 'About']]
  return (
    <>
    <header ref={head} className={'sh-head' + (over ? ' over' : '')}>
      <div className="sh-head-grid">
        {/* left: nav (desktop) / burger (mobile) */}
        <div className="sh-left">
          <button className="sh-burger" onClick={() => setMenu(m => !m)} aria-label="Menu">{menu ? <X size={20} /> : <Menu size={20} />}</button>
          <nav className="sh-nav">
            {links.map(([to, label]) => (
              <a key={to} className={`sh-navlink ${loc.path === to ? 'on' : ''}`} {...linkTo(go, to)}>{label}</a>
            ))}
          </nav>
        </div>

        {/* center: logo → home */}
        <button className="sh-logo-btn" onClick={() => go('/')} title={BRAND}>
          {logoOk
            ? <Logo className="sh-logo-img" onError={() => setLogoOk(false)} />
            : <span className="sh-logo"><span className="dot"><ShoppingBag size={17} color="#fff" /></span><span>{BRAND}</span></span>}
        </button>

        {/* right: icons */}
        <div className="sh-right">
          <button className="sh-icon" title="Search" onClick={() => setSearchOpen(o => !o)}><Search size={19} /></button>
          <button className="sh-icon" title="Wishlist" onClick={() => go('/wishlist')}>
            <Heart size={19} />
            {wishlist?.length > 0 && <span className="sh-badge">{wishlist.length}</span>}
          </button>
          <button className="sh-icon" title={user ? 'My account' : 'Sign in / account'} onClick={() => go('/account')}>
            <User size={19} />
          </button>
          <button className="sh-icon sh-carticon" title="Cart" onClick={() => { setMenu(false); setSearchOpen(false); setCartOpen(true) }}>
            <ShoppingCart size={19} />
            {cartCount > 0 && <span className="sh-badge">{cartCount}</span>}
          </button>
        </div>
      </div>

      {menu && (
        <div className="sh-mobilenav">
          {links.map(([to, label]) => <a key={to} {...linkTo(go, to)}>{label}</a>)}
        </div>
      )}
    </header>
    {/* Outside the header: its backdrop blur would trap a fixed panel inside it */}
    {searchOpen && <SearchDrawer term={term} setTerm={setTerm} onClose={() => setSearchOpen(false)} go={go} submit={submit} />}
    </>
  )
}

// Search slides in from the right over a dimmed page: an underlined box, then
// popular searches (the shop's categories) or, while typing, matching sets.
function SearchDrawer({ term, setTerm, onClose, go, submit }) {
  const { products, settings } = useShop()
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  // Esc closes it, and the page behind stays put while it is open
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') closeRef.current() }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [])
  const all = products || []
  const popular = orderCategories(Array.from(new Set(all.map(p => p.category).filter(Boolean))), settings?.category_order).slice(0, 6)
  const needle = term.trim().toLowerCase()
  const hit = makeMatcher(needle, settings?.search_words)
  const matches = needle ? all.filter(hit).slice(0, 6) : []
  const find = t => go(`/products?q=${encodeURIComponent(t)}`)
  return (
    <>
      <div className="sh-scrim srch-scrim" onClick={onClose} />
      <div className="srch" role="dialog" aria-label="Search">
        <div className="srch-bar">
          <Search size={18} />
          <input autoFocus value={term} onChange={e => setTerm(e.target.value)} onKeyDown={e => e.key === 'Enter' && submit()} placeholder="Search" aria-label="Search" />
          <button className="srch-x" onClick={onClose} aria-label="Close search"><X size={20} /></button>
        </div>
        <div className="srch-body">
          {!needle && popular.length > 0 && (
            <>
              <div className="srch-h">Popular searches</div>
              {popular.map(c => <button key={c} className="srch-link" onClick={() => find(c)}>{c}</button>)}
            </>
          )}
          {needle && (
            <>
              <div className="srch-h">{matches.length ? 'Suggestions' : 'No matching sets'}</div>
              {matches.map(p => <button key={p.id} className="srch-link" onClick={() => go(`/product/${p.id}`)}>{p.name}</button>)}
              <button className="srch-link srch-all" onClick={submit}>See all results for “{term.trim()}”</button>
            </>
          )}
        </div>
      </div>
    </>
  )
}

// The wordmark: on one line on wide screens, stacked on phones (same width
// the header switches to the menu button)
export const LOGO_STACK_MEDIA = '(max-width: 820px)'
export function Logo({ className, onClick, onError, style }) {
  return (
    <picture className="sh-logo-pic">
      <source media={LOGO_STACK_MEDIA} srcSet="/logo-stacked.svg?v=2" />
      <img className={className} src="/logo-line.svg?v=2" alt={BRAND} onClick={onClick} onError={onError} style={style} />
    </picture>
  )
}

export function Footer() {
  const { navigate, settings } = useShop()
  const instagram = instagramOf(settings), facebook = facebookOf(settings)
  const slogan = settings?.slogan ?? DEFAULT_SETTINGS.slogan
  const wa = String(settings?.whatsapp || '').replace(/[^\d]/g, '')
  const biz = settings?.business || {}
  const go = path => e => { e.preventDefault(); navigate(path) }
  return (
    <footer className="sh-footer">
      <div className="sh-footer-in">
        <div>
          <Logo className="sh-footer-logo" onClick={() => navigate('/')} />
          {slogan && <p className="sh-slogan">{slogan}</p>}
          <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: 13, lineHeight: 1.6, margin: 0, maxWidth: 300 }}>
            {settings?.footer_tagline || DEFAULT_SETTINGS.footer_tagline}
          </p>
          <PayLogos className="pay-logos sh-footer-pay" />
        </div>
        <div>
          <div className="sh-fh">Shop</div>
          <a href="/products" onClick={go('/products')}>All toys</a>
          <a href="/new-arrivals" onClick={go('/new-arrivals')}>New arrivals</a>
          <a href="/best-sellers" onClick={go('/best-sellers')}>Best sellers</a>
        </div>
        <div>
          <div className="sh-fh">Policies</div>
          {POLICY_LINKS.map(([path, label]) => <a key={path} href={path} onClick={go(path)}>{label}</a>)}
        </div>
        <div>
          <div className="sh-fh">Contact</div>
          <a href="/about" onClick={go('/about')}>About & contact</a>
          <a href="/help" onClick={go('/help')}>Need help?</a>
          {biz.email && <a href={`mailto:${biz.email}`}>{biz.email}</a>}
          {wa && <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer">WhatsApp</a>}
          {instagram && <a className="sh-soc" href={instagram} target="_blank" rel="noreferrer"><Instagram size={16} /> Instagram</a>}
          {facebook && <a className="sh-soc" href={facebook} target="_blank" rel="noreferrer"><Facebook size={16} /> Facebook</a>}
        </div>
      </div>
      <div className="sh-copy">© {new Date().getFullYear()} {BRAND}{biz.reg_no ? ` · Reg. no. ${biz.reg_no}` : ''} · Maldives</div>
    </footer>
  )
}

const POLICY_LINKS = [
  ['/terms', 'Terms & Conditions'],
  ['/refund-policy', 'Refunds, returns & cancellations'],
  ['/delivery-policy', 'Delivery policy'],
  ['/privacy-policy', 'Privacy policy'],
  ['/payment-security', 'Payment security'],
]

// ── slide-out cart / bag ────────────────────────────────────────────────────────
// Two columns, like a boutique's bag: what is in it on the left with the total
// and the buttons, and things to add on the right, each one tap away.
// The ways we take money, as marks people recognise (public/pay)
export function PayLogos({ className = 'pay-logos' }) {
  return (
    <div className={className} aria-label="We accept Visa, Mastercard, American Express, BML Pay and cash">
      <span className="pl visa" title="Visa"><img src="/pay/visa.png" alt="" /></span>
      <span className="pl mc" title="Mastercard"><img src="/pay/mastercard.png" alt="" /></span>
      <span className="pl amex" title="American Express"><img src="/pay/amex.png" alt="" /></span>
      <span className="pl bml" title="BML Pay"><img src="/pay/bml.png" alt="" /><i>Pay</i></span>
      <span className="pl cash" title="Cash"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="2" /><circle cx="12" cy="12" r="2.6" fill="none" stroke="currentColor" strokeWidth="2" /></svg><i>Cash</i></span>
    </div>
  )
}

export function CartDrawer() {
  const { cartOpen, setCartOpen, cart, setQty, removeItem, cartSubtotal, navigate, products, addToCart } = useShop()
  if (!cartOpen) return null
  const total = cartSubtotal
  const count = cart.reduce((n, it) => n + it.qty, 0)
  const ideas = suggestFor(cart, products || [], 6)
  const close = () => setCartOpen(false)
  const go = to => { close(); navigate(to) }
  const byId = id => (products || []).find(p => p.id === id)
  return (
    <>
      <div className="sh-scrim" onClick={close} />
      <div className={'bag' + (ideas.length ? ' two' : '')} role="dialog" aria-label="Your cart">
        <div className="bag-h">
          <span className="bag-title">Your cart {count > 0 && <b>{count}</b>}</span>
          <button className="bag-x" onClick={close} aria-label="Close"><X size={20} /></button>
        </div>
        <div className="bag-cols">
          <div className="bag-main">
            {cart.length === 0 ? (
              <div className="bag-empty">
                <div>Your cart is empty</div>
                <button className="bag-btn dark" onClick={() => go('/products')}>Start shopping</button>
              </div>
            ) : (<>
              <div className="bag-lines">
                {cart.map(it => {
                  const p = byId(it.id)
                  return (
                    <div key={it.id} className="bag-line">
                      <button className="bag-pic" onClick={() => go(`/product/${it.id}`)}><ProductImage src={it.photo_url} name={it.name} style={{ width: '100%', height: '100%', padding: 6 }} /></button>
                      <div className="bag-info">
                        <button className="bag-name" onClick={() => go(`/product/${it.id}`)}>{it.name}</button>
                        {(p?.variant_label || p?.brand) && <div className="bag-meta">{p.variant_label || p.brand}</div>}
                        <QtyStepper qty={it.qty} onChange={v => setQty(it.id, v)} max={Number(it.stock_qty) || 99} />
                      </div>
                      <div className="bag-right">
                        <button className="bag-del" onClick={() => removeItem(it.id)} aria-label="Remove"><Trash2 size={19} strokeWidth={1.4} /></button>
                        <span>{money(num(it.price) * it.qty)}</span>
                      </div>
                    </div>
                  )
                })}
              </div>
              <div className="bag-foot">
                <div className="bag-total"><span>Total</span><span>{money(total)}</span></div>
                <div className="bag-btns">
                  <button className="bag-btn" onClick={() => go('/cart')}>View cart</button>
                  <button className="bag-btn dark" onClick={() => go('/checkout')}>Check out</button>
                </div>
                <PayLogos className="bag-pay" />
              </div>
            </>)}
          </div>

          {ideas.length > 0 && (
            <aside className="bag-ideas">
              <div className="bag-ideas-h">You'll love this too</div>
              {ideas.map(p => (
                <div key={p.id} className="bag-idea">
                  <button className="bag-pic sm" onClick={() => go(`/product/${p.id}`)}><ProductImage src={p.photo_url} name={p.name} style={{ width: '100%', height: '100%', padding: 4 }} /></button>
                  <div className="bag-info">
                    <button className="bag-name" onClick={() => go(`/product/${p.id}`)}>{p.name}</button>
                    <div className="bag-price">{money(effPrice(p))}</div>
                  </div>
                  <button className="bag-add" title="Add to cart" aria-label={`Add ${p.name} to cart`} onClick={() => addToCart(p, 1)}><Plus size={20} strokeWidth={2.4} /></button>
                </div>
              ))}
            </aside>
          )}
        </div>
      </div>
    </>
  )
}

// ── styles ─────────────────────────────────────────────────────────────────────
export function ShopStyles() {
  return <style>{CAR_REVEAL_CSS + SALE_CSS + `
    .sh * { box-sizing:border-box; }
    .sh { font-family:'Poppins',sans-serif; background:#FAF6EE; min-height:100vh; color:#0d1b2a; display:flex; flex-direction:column; }
    .sh button { font-family:inherit; }
    .sh a { color:inherit; }
    /* The invitation into the 3D showroom on the home page */
    .sr-invite{ display:grid; gap:6px; justify-items:start; text-align:left; width:min(1160px, calc(100% - 32px)); margin:28px auto 8px; padding:30px 28px; border:none; border-radius:24px; cursor:pointer; color:#f3e6cf;
      background:radial-gradient(120% 140% at 85% 10%, rgba(255,200,120,.35), transparent 55%), linear-gradient(135deg,#2a1d16,#17110e); box-shadow:0 18px 40px rgba(40,24,10,.18); transition:transform .25s ease, box-shadow .25s ease; }
    .sr-invite:hover{ transform:translateY(-3px); box-shadow:0 24px 50px rgba(40,24,10,.25); }
    .sr-invite-k{ font-size:11px; font-weight:700; letter-spacing:1.6px; text-transform:uppercase; color:#ffb547; }
    .sr-invite-h{ font-size:clamp(22px, 3.4vw, 32px); font-weight:800; line-height:1.15; color:#fff7ea; }
    .sr-invite-p{ font-size:14px; color:#d9c8ab; max-width:520px; line-height:1.5; }
    .sr-invite-b{ margin-top:10px; font-size:14px; font-weight:700; padding:11px 18px; border-radius:12px; background:linear-gradient(135deg,#FFA500,#ff7a00); color:#fff; }
    @keyframes shSpin{to{transform:rotate(360deg)}}
    @keyframes shFade{from{opacity:0}to{opacity:1}}
    @keyframes shSlide{from{transform:translateX(100%)}to{transform:translateX(0)}}
    @keyframes shBob{0%,100%{transform:translateY(0)}50%{transform:translateY(-10px)}}

    /* header */
    .sh-head{ position:sticky; top:0; z-index:50; background:rgba(255,255,255,0.94); backdrop-filter:blur(10px); border-bottom:1px solid #f0ebe3; }
    .sh-head-grid{ max-width:min(2200px, 94%); margin:0 auto; padding:14px 22px; display:grid; grid-template-columns:1fr auto 1fr; align-items:center; gap:14px; }
    .sh-left{ display:flex; align-items:center; gap:6px; justify-self:start; }
    .sh-right{ display:flex; align-items:center; gap:2px; justify-self:end; }
    .sh-burger{ display:none; background:none; border:none; cursor:pointer; color:#0d1b2a; padding:2px; }
    .sh-logo-btn{ background:none; border:none; cursor:pointer; padding:0; justify-self:center; display:flex; align-items:center; }
    .sh-logo-pic{ display:block; line-height:0; }
    .sh-logo-img{ height:34px; width:auto; display:block; }
    .sh-scrim.srch-scrim{ background:rgba(0,0,0,0.6); backdrop-filter:none; }
    .srch{ position:fixed; top:0; right:0; height:100%; width:min(33.3vw, 860px); min-width:420px; max-width:100vw; background:#000; color:#fff; z-index:490; display:flex; flex-direction:column; padding:22px 24px 0; box-sizing:border-box; animation:shSlide .3s cubic-bezier(.4,0,.2,1); }
    .srch-bar{ display:flex; align-items:center; gap:12px; }
    .srch-bar > svg{ flex:none; color:#fff; }
    .srch-bar input{ flex:1; min-width:0; background:none; border:none; border-bottom:1px solid rgba(255,255,255,0.7); outline:none; color:#fff; font-family:inherit; font-size:16px; padding:12px 0 12px; margin-right:6px; }
    .srch-bar input::placeholder{ color:rgba(255,255,255,0.75); }
    /* beats the site-wide orange focus ring in index.html, which is !important */
    .srch .srch-bar input:focus, .srch .srch-bar input:focus-visible{ outline:none !important; box-shadow:none !important; border-color:#fff !important; }
    .srch-x{ flex:none; background:none; border:none; color:#fff; cursor:pointer; padding:6px; display:flex; }
    .srch-body{ flex:1; overflow-y:auto; padding:48px 0 32px; }
    .srch-h{ font-size:14px; font-weight:700; letter-spacing:0.2px; text-transform:uppercase; margin-bottom:22px; }
    .srch-link{ display:block; width:100%; text-align:left; background:none; border:none; color:#fff; font-family:inherit; font-size:14px; text-transform:uppercase; padding:0; margin-bottom:24px; cursor:pointer; }
    .srch-link:hover{ text-decoration:underline; text-underline-offset:4px; }
    .srch-all{ margin-top:8px; text-transform:none; font-weight:600; color:rgba(255,255,255,0.8); }
    @media(max-width:640px){ .srch{ width:100vw; min-width:0; padding:16px 18px 0; } .srch-body{ padding-top:32px; } }
    @media(max-width:820px){ .sh-logo-img{ height:46px; } }
    @media(max-width:560px){ .sh-logo-img{ height:42px; } }
    .sh-logo{ display:flex; align-items:center; gap:9px; font-weight:800; font-size:18px; letter-spacing:-0.4px; cursor:pointer; flex-shrink:0; }
    .sh-logo .dot{ width:30px; height:30px; border-radius:9px; background:linear-gradient(135deg,#FFA500,#ff8c00); display:flex; align-items:center; justify-content:center; box-shadow:0 4px 10px rgba(255,165,0,0.3); }
    .sh-nav{ display:flex; gap:4px; }
    .sh-navlink{ text-decoration:none; white-space:nowrap; background:none; border:none; cursor:pointer; padding:8px 12px; border-radius:9px; font-size:13.5px; font-weight:600; color:#6b645d; }
    .sh-navlink:hover{ background:#f4f0e9; color:#0d1b2a; }
    .sh-navlink.on{ color:#b8740a; }
    .sh-search{ flex:1; max-width:420px; display:flex; align-items:center; gap:8px; background:#f4f0e9; border:1px solid #efe9df; border-radius:99px; padding:10px 16px; }
    .sh-search input{ border:none; background:none; outline:none; font-family:inherit; font-size:13.5px; width:100%; color:#0d1b2a; }
    .sh-icon{ position:relative; background:none; border:none; cursor:pointer; color:#0d1b2a; padding:7px; border-radius:10px; display:flex; }
    .sh-icon:hover{ background:#f4f0e9; }
    .sh-icon.wish-bump{ animation:wishBump .5s cubic-bezier(.3,1.6,.5,1); color:#E0413A; }
    @keyframes wishBump{ 0%{ transform:scale(1) } 35%{ transform:scale(1.35) } 100%{ transform:scale(1) } }
    .sh-badge{ position:absolute; top:-3px; right:-3px; background:#FFA500; color:#fff; font-size:10.5px; font-weight:800; min-width:18px; height:18px; border-radius:99px; display:flex; align-items:center; justify-content:center; padding:0 4px; border:2px solid #fff; }
    .sh-mobilenav{ display:none; flex-direction:column; padding:6px 14px 12px; border-top:1px solid #f0ebe3; background:#fff; }
    .sh-mobilenav a{ text-decoration:none; text-align:left; background:none; border:none; padding:11px 6px; font-size:14.5px; font-weight:600; color:#0d1b2a; cursor:pointer; border-bottom:1px solid #f6f2ec; }
    @media(max-width:820px){ .sh-head{ background:#fff; backdrop-filter:none; } }
    /* Below this the links would push the logo off centre, so they go in the menu */
    @media(max-width:1240px){ .sh-nav{ display:none; } .sh-burger{ display:flex; } .sh-mobilenav{ display:flex; } }
    @media(max-width:560px){ .sh-logo span:last-child{ display:none; } }

    /* layout */
    .sh-main{ flex:1; }
    .sh-wrap{ max-width:min(2200px, 94%); margin:0 auto; padding:24px 18px 56px; width:100%; }
    .sh-h2{ font-size:22px; font-weight:800; letter-spacing:-0.5px; margin:0 0 16px; }
    .sh-crumb{ background:none; border:none; cursor:pointer; color:#77706a; font-weight:600; font-size:13.5px; display:inline-flex; align-items:center; gap:6px; margin-bottom:14px; padding:0; }

    /* hero */
    .sh-hero{ background:linear-gradient(135deg,#FFA500,#ff7a00); border-radius:28px; padding:72px 52px; color:#fff; position:relative; overflow:hidden; margin-bottom:14px; min-height:340px; display:flex; flex-direction:column; justify-content:center; }
    .sh-hero h1{ margin:0 0 14px; font-size:48px; font-weight:900; letter-spacing:-1.4px; max-width:620px; line-height:1.05; }
    .sh-hero p{ margin:0 0 26px; font-size:17px; opacity:0.96; max-width:540px; line-height:1.55; }
    .sh-hero .blob{ position:absolute; right:-60px; top:-60px; width:300px; height:300px; background:rgba(255,255,255,0.14); border-radius:50%; }
    .sh-hero .blob2{ position:absolute; right:120px; bottom:-100px; width:220px; height:220px; background:rgba(255,255,255,0.10); border-radius:50%; }
    @media(max-width:600px){ .sh-hero{ padding:44px 26px; min-height:270px; border-radius:22px; } .sh-hero h1{ font-size:32px; } .sh-hero p{ font-size:15px; } }
    .sh-btn{ border:none; border-radius:12px; padding:13px 22px; font-weight:700; font-size:14.5px; cursor:pointer; display:inline-flex; align-items:center; gap:8px; transition:transform .12s; }
    .sh-btn:hover{ transform:translateY(-1px); }
    .sh-btn-w{ background:#fff; color:#d97800; }
    .sh-btn-d{ background:#0d1b2a; color:#fff; }
    .sh-btn-o{ background:linear-gradient(135deg,#FFA500,#ff8c00); color:#fff; box-shadow:0 6px 18px rgba(255,165,0,0.32); }
    .sh-btn:disabled{ opacity:0.5; cursor:default; transform:none; }

    .sh-promos{ display:grid; grid-template-columns:repeat(3,1fr); gap:12px; margin:18px 0 30px; }
    .sh-promo{ background:#fff; border:1px solid #f0ebe3; border-radius:14px; padding:14px 16px; display:flex; align-items:center; gap:11px; font-size:13px; font-weight:600; color:#4b453f; }
    @media(max-width:640px){ .sh-promos{ grid-template-columns:1fr; } }

    .sh-sec-h{ display:flex; align-items:center; justify-content:space-between; margin:34px 0 16px; }
    .sh-sec-h h2{ font-size:21px; font-weight:800; letter-spacing:-0.5px; margin:0; }
    .sh-see{ background:none; border:none; color:#b8740a; font-weight:700; font-size:13px; cursor:pointer; }

    /* grids & cards */
    /* The inventory grid from the back office, brought over whole: the same
       tile radius, the same layered inset highlights, the same lift. The
       numbers are copied rather than approximated — a shadow that is nearly
       the same reads as a mistake next to the real one. */
    /* The grid sits on a white panel, as the back office's inventory does. The
       cards are white tiles on a cream page otherwise, which leaves them
       floating with nothing holding the row together. */
    .sh-rack{ background:#fff; border:1px solid #eee; border-radius:16px; padding:26px 24px; box-shadow:0 1px 4px rgba(0,0,0,0.04); }
    @media(max-width:768px){ .sh-rack{ padding:16px 12px; border-radius:14px; } }

    /* Five across on a desktop and two on a phone, counted rather than fitted.
       auto-fill decides the count from whatever width it is given, so the same
       page showed three cards on a laptop and five on a monitor; asking for a
       number gives the same row everywhere. The steps between exist so a tablet
       is not handed five columns of 150px. */
    .sh-grid{ display:grid; grid-template-columns:repeat(5,1fr); gap:34px 28px; }
    .pd-more{ max-width:1660px; margin:56px auto 0; padding:0 24px 40px; }
    .pd-more .na-grid{ width:100%; margin-top:0; }
    .pd-more .sh-h2{ margin-bottom:18px; }
    .pd-more-break{ grid-column:1 / -1; margin:22px 0 0 !important; }
    .pd-more-end{ display:flex; justify-content:center; padding:26px 0 6px; }
    @media(max-width:820px){ .pd-more{ margin-top:36px; padding:0 14px 30px; } }
    @media(max-width:1280px){ .sh-grid{ grid-template-columns:repeat(4,1fr); } }
    @media(max-width:1024px){ .sh-grid{ grid-template-columns:repeat(3,1fr); gap:28px 20px; } }
    /* Two, not the back office's one: that is a list you work down, this is a
       rack you browse, and a shopper wants to compare. */
    @media(max-width:768px){ .sh-grid{ grid-template-columns:repeat(2,1fr); gap:20px 12px; } }
    @keyframes shCardIn{ from{ opacity:0; transform:translateY(14px); } to{ opacity:1; transform:translateY(0); } }
    .sh-card{ animation:shCardIn .35s ease both; position:relative; display:flex; flex-direction:column; height:100%; cursor:pointer; }
    .sh-photo{
      position:relative; width:100%; aspect-ratio:372/443; border-radius:22px; overflow:hidden; background:#fff;
      box-shadow: inset 0 1.5px 0 rgba(255,255,255,0.95), inset 0 -3px 8px rgba(0,0,0,0.07),
                  inset 0 0 0 1px rgba(0,0,0,0.04), 0 2px 6px rgba(0,0,0,0.05);
      transition: transform .28s cubic-bezier(.2,.7,.3,1), box-shadow .28s;
    }
    .sh-card:hover .sh-photo{
      transform:translateY(-6px) scale(1.012);
      box-shadow: inset 0 1.5px 0 rgba(255,255,255,0.95), inset 0 -3px 8px rgba(0,0,0,0.07),
                  inset 0 0 0 1px rgba(0,0,0,0.04), 0 16px 34px rgba(13,27,42,0.16);
    }
    .sh-photo-img{ object-fit:contain; background:#fff; display:block; padding:25px !important; box-sizing:border-box; }
    @media(max-width:768px){ .sh-photo{ border-radius:18px; } .sh-photo-img{ padding:16px !important; } }
    /* Chips on the picture, as the back office does with its stock numbers */
    .sh-ratewrap{ position:absolute; bottom:12px; left:12px; right:12px; display:flex; justify-content:center; pointer-events:none; }
    .sh-rate{ display:inline-flex; align-items:center; gap:4px; font-size:11.5px; font-weight:700; color:#4a5568; background:rgba(255,255,255,0.88); backdrop-filter:blur(6px); padding:5px 10px; border-radius:999px; box-shadow:0 2px 6px rgba(0,0,0,0.08); }
    .sh-card .bd{ text-align:center; padding:16px 8px 0; display:flex; flex-direction:column; flex:1; }
    .sh-cat{ font-size:12px; font-weight:600; color:#aaa; margin-top:4px; }
    .sh-low{ font-size:15px; font-weight:800; color:#f57f17; margin-top:9px; }
    /* Two lines' worth of room whether or not the name needs it, so the prices
       across a row line up instead of stepping up and down. */
    .sh-name{ text-decoration:none; font-size:19px; font-weight:700; color:#0d1b2a; letter-spacing:-0.3px; line-height:1.2; min-height:2.4em; display:flex; align-items:center; justify-content:center; }
    .sh-buyrow{ display:flex; align-items:center; justify-content:center; gap:11px; margin-top:auto; padding:9px 0 4px; flex-wrap:wrap; }
    .sh-price{ font-size:18px; font-weight:700; color:#0d1b2a; letter-spacing:-0.3px; }
    .sh-was{ font-size:13px; font-weight:600; color:#b0a595; text-decoration:line-through; margin-left:7px; }
    .sh-buy{ display:inline-flex; align-items:center; justify-content:center; padding:9px 20px; border-radius:999px; border:none; cursor:pointer; font-family:inherit; font-size:13px; font-weight:700; color:#fff; background:linear-gradient(135deg,#FFA500,#ff8c00); box-shadow:0 4px 12px rgba(255,165,0,0.28); transition:transform .15s, box-shadow .15s; }
    .sh-buy:hover{ transform:translateY(-1px); box-shadow:0 7px 18px rgba(255,165,0,0.36); }
    /* Those sizes are pitched at a wide column. Once the grid is down to two
       across, the type comes down with the column rather than shouting. */
    @media(max-width:768px){
      .sh-name{ font-size:15px; letter-spacing:-0.2px; }
      .sh-cat{ font-size:11px; }
      .sh-low{ font-size:12.5px; margin-top:6px; }
      .sh-price{ font-size:16px; }
      .sh-was{ font-size:11.5px; margin-left:5px; }
      .sh-card .bd{ padding:12px 4px 0; }
      .sh-rate{ font-size:10.5px; padding:4px 8px; }
      /* Price above, button below its own width. Side by side there is not
         room for a struck-through was-price as well, so discounted cards wrapped
         and sat at a different height from the ones beside them. Stacking is a
         little taller and the same on every card — and it gives the button a
         proper thumb-sized target instead of a 13px pill. */
      .sh-buyrow{ flex-direction:column; gap:9px; }
      .sh-buy{ width:100%; justify-content:center; font-size:13px; padding:11px 12px; }
    }
    .sh-announce{ background:#0d1b2a; color:#fff; text-align:center; font-size:13px; font-weight:600; padding:8px 14px; }
    .sh-add{ margin-top:8px; border:none; background:#FFF1D6; color:#b8740a; font-weight:700; font-size:12.5px; padding:9px; border-radius:10px; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:6px; }
    .sh-add:hover{ background:#ffe6b8; }
    .sh-soldout{ position:absolute; top:10px; left:10px; z-index:2; background:#5c5650; color:#fff; font-size:10.5px; font-weight:800; padding:4px 9px; border-radius:99px; text-transform:uppercase; letter-spacing:0.4px; pointer-events:none; }
    .sh-card.sold .sh-photo img, .na-item.sold .na-pic img{ opacity:.55; filter:grayscale(.6); }
    .sh-card.sold .sh-buy, .sh-buy:disabled{ background:#e7e1d6; color:#7a7268; box-shadow:none; cursor:not-allowed; transform:none; }
    .sh-tag{ position:absolute; top:10px; left:10px; background:#0d1b2a; color:#fff; font-size:10.5px; font-weight:800; padding:4px 9px; border-radius:99px; text-transform:uppercase; letter-spacing:0.4px; }
    /* Kept off the picture until the cursor arrives, the way the back office
       holds its card actions back — but always there on a touchscreen, where
       there is no hover and a hidden button is simply a missing one. */
    .sh-heart{ position:absolute; top:12px; right:12px; width:34px; height:34px; border-radius:11px; background:rgba(255,255,255,0.92); backdrop-filter:blur(6px); border:none; cursor:pointer; display:flex; align-items:center; justify-content:center; box-shadow:0 2px 8px rgba(0,0,0,0.14); opacity:0; transition:opacity .2s, transform .15s; }
    .sh-card:hover .sh-heart{ opacity:1; }
    .sh-heart:hover{ transform:scale(1.1); }
    @media(hover:none){ .sh-heart{ opacity:1; } }

    /* tiles (age / category) */

    /* filters */
    .sh-toolbar{ display:flex; gap:10px; flex-wrap:wrap; align-items:center; margin-bottom:18px; }
    .sh-sel, .sh-inp{ border:1px solid #e6e0d6; border-radius:10px; padding:9px 12px; font-family:inherit; font-size:13px; background:#fff; color:#0d1b2a; outline:none; }
    .sh-sel:focus, .sh-inp:focus{ border-color:#FFA500; }
    .sh-chips{ display:flex; gap:8px; overflow-x:auto; padding-bottom:6px; margin-bottom:14px; scrollbar-width:none; }
    .sh-chips::-webkit-scrollbar{ display:none; }
    .sh-chip{ flex-shrink:0; padding:8px 16px; border-radius:99px; border:1px solid #ece6db; background:#fff; font-size:13px; font-weight:600; color:#77706a; cursor:pointer; }
    .sh-swipe{ flex-shrink:0; padding:8px 16px; border-radius:99px; border:0; background:#1d1a16; color:#fff; font:inherit; font-size:13px; font-weight:600; cursor:pointer; }
    .sh-swipe:hover{ background:#000; }
    .sh-chip.on{ background:#0d1b2a; border-color:#0d1b2a; color:#fff; }

    /* product page */
    /* The page wrapper is deliberately wide, which suits a grid of toys and
       does not suit one toy: half of 2200px made the photograph about a
       thousand pixels square, and ran the description across the whole of a
       monitor where the eye loses the start of the next line. Capping the block
       halves the picture and gives the words a column you can read down.
       Left-aligned so it lines up with the "Back to toys" link above it. */
    .sh-pd{ display:grid; grid-template-columns:minmax(0,448px) minmax(0,1fr); gap:34px; max-width:1040px; align-items:start; }
    @media(max-width:820px){ .sh-pd{ grid-template-columns:1fr; gap:22px; } }
    .sh-pd-info h1{ font-size:27px; font-weight:800; letter-spacing:-0.6px; margin:8px 0 8px; }
    .sh-pd-price{ font-size:26px; font-weight:900; margin:6px 0; }
    .sh-panel{ background:#fff; border:1px solid #f0ebe3; border-radius:14px; padding:16px 18px; margin-top:14px; }
    .sh-panel h3{ font-size:13px; font-weight:800; text-transform:uppercase; letter-spacing:0.5px; color:#8a8278; margin:0 0 8px; display:flex; align-items:center; gap:7px; }
    .sh-panel p{ font-size:14px; color:#4b453f; line-height:1.65; margin:0; white-space:pre-wrap; }
    .sh-warn{ background:#fff7ed; border-color:#ffe0b8; }
    .sh-warn p{ color:#a15c00; }

    /* reviews */
    .sh-review{ border-top:1px solid #f0ebe3; padding:14px 0; }
    .sh-review:first-of-type{ border-top:none; }

    /* cart / drawer-free page */
    .sh-line{ display:flex; gap:14px; padding:16px 0; border-bottom:1px solid #f0ebe3; }
    .sh-qty{ display:flex; align-items:center; border:1px solid #e6e0d6; border-radius:9px; overflow:hidden; }
    .sh-qty button{ border:none; background:#faf7f2; width:32px; height:32px; cursor:pointer; display:flex; align-items:center; justify-content:center; color:#0d1b2a; }
    .sh-qty span{ min-width:34px; text-align:center; font-weight:700; font-size:13px; }
    .sh-x{ background:none; border:none; cursor:pointer; color:#bbb; padding:6px; border-radius:8px; display:flex; }
    .sh-x:hover{ background:#f5f5f5; color:#E24B4A; }
    .sh-summary{ background:#fff; border:1px solid #f0ebe3; border-radius:16px; padding:20px 22px; position:sticky; top:84px; }
    .sh-srow{ display:flex; justify-content:space-between; font-size:14px; padding:6px 0; color:#4b453f; }
    .sh-stot{ display:flex; justify-content:space-between; font-size:18px; font-weight:800; border-top:1px solid #f0ebe3; margin-top:10px; padding-top:12px; }
    .sh-cartgrid{ display:grid; grid-template-columns:1fr 340px; gap:26px; align-items:start; }
    @media(max-width:820px){ .sh-cartgrid{ grid-template-columns:1fr; } .sh-summary{ position:static; } }

    /* forms */
    .sh-field{ display:flex; flex-direction:column; gap:6px; margin-bottom:14px; }
    .sh-field label{ font-size:11px; font-weight:700; color:#8a8278; text-transform:uppercase; letter-spacing:0.4px; }
    .sh-field input, .sh-field textarea, .sh-field select{ border:1px solid #e6e0d6; border-radius:11px; padding:12px 14px; font-family:inherit; font-size:14px; outline:none; background:#fff; color:#0d1b2a; width:100%; }
    .sh-field input:focus, .sh-field textarea:focus, .sh-field select:focus{ border-color:#FFA500; }
    .sh-card2{ background:#fff; border:1px solid #f0ebe3; border-radius:16px; padding:20px 22px; margin-bottom:18px; }
    .sh-card2 .hd{ font-size:12px; font-weight:800; color:#8a8278; text-transform:uppercase; letter-spacing:0.5px; margin-bottom:14px; }

    .sh-toggle{ display:flex; align-items:center; gap:12px; padding:14px; border:1px solid #eee3d3; border-radius:12px; cursor:pointer; background:#fffdf8; }
    /* Hangs off the bottom of the toggle it belongs to — no top border and no
       gap, so it reads as part of that choice rather than a new question. */
    .sh-giftnote{ border:1px solid #eee3d3; border-top:none; border-radius:0 0 12px 12px; background:#fffdf8; padding:0 14px 14px; margin-top:-1px; }
    .sh-giftnote label{ display:block; font-size:12.5px; font-weight:700; color:#8a6a2a; padding:12px 0 8px; }
    .sh-giftnote textarea{ width:100%; border:1px solid #eee3d3; border-radius:10px; padding:10px 12px; font-family:inherit; font-size:13.5px; line-height:1.55; color:#0d1b2a; background:#fff; resize:vertical; outline:none; }
    .sh-giftnote textarea:focus{ border-color:#FFA500; box-shadow:0 0 0 3px rgba(255,165,0,0.14); }
    .sh-giftnote textarea::placeholder{ color:#b5ab9c; }
    .sh-giftnote-c{ text-align:right; font-size:11px; color:#b5ab9c; margin-top:5px; }
    .sh-toggle.on{ border-color:#FFA500; background:#FFF8EC; }
    /* Ticked, the toggle and the note below it are one control: the toggle
       gives up its bottom corners and the note takes the same orange edge and
       cream fill, its -1px pulling it over the join. Left as two outlines in
       two different colours it read as a stray panel stuck underneath. */
    .sh-toggle.on{ border-bottom-left-radius:0; border-bottom-right-radius:0; }
    .sh-toggle.on + .sh-giftnote{ border-color:#FFA500; background:#FFF8EC; }
    .sh-check{ width:22px; height:22px; border-radius:6px; border:2px solid #d8cdbb; display:flex; align-items:center; justify-content:center; flex-shrink:0; }
    .sh-toggle.on .sh-check{ background:#FFA500; border-color:#FFA500; }

    .sh-modal{ position:fixed; inset:0; z-index:100; display:flex; align-items:center; justify-content:center; padding:16px; background:rgba(13,27,42,0.55); backdrop-filter:blur(6px); animation:shFade .2s ease; }
    .sh-sheet{ background:#fff; border-radius:22px; width:100%; max-width:560px; max-height:92vh; overflow-y:auto; box-shadow:0 30px 80px rgba(0,0,0,0.3); }

    /* footer */
    /* New arrivals on the home page: a centred mark, a small label and a
       headline over a plain grid of big pictures, inside a thin frame */
    .na{ position:relative; scroll-margin-top:var(--sh-head-h, 77px); padding:clamp(40px, 6vw, 72px) 0 clamp(48px, 6vw, 80px); text-align:center; }
    /* A thin double line in each corner, fading towards the middle */
    .na-frame{ position:absolute; width:clamp(90px, 17vw, 330px); height:clamp(120px, 14vw, 200px); pointer-events:none; --c1:rgba(198,79,45,.55); --c2:rgba(198,79,45,.35); }
    .na-frame::before, .na-frame::after{ content:''; position:absolute; inset:0; }
    .na-frame::after{ inset:7px; }
    .na-frame.t{ top:clamp(24px, 3vw, 40px); } .na-frame.b{ bottom:clamp(24px, 3vw, 40px); }
    .na-frame.l{ left:2%; } .na-frame.r{ right:2%; }
    .na-frame.t::before{ border-top:1px solid var(--c1); } .na-frame.t::after{ border-top:1px solid var(--c2); }
    .na-frame.b::before{ border-bottom:1px solid var(--c1); } .na-frame.b::after{ border-bottom:1px solid var(--c2); }
    .na-frame.l::before{ border-left:1px solid var(--c1); } .na-frame.l::after{ border-left:1px solid var(--c2); }
    .na-frame.r::before{ border-right:1px solid var(--c1); } .na-frame.r::after{ border-right:1px solid var(--c2); }
    .na-frame.t::before, .na-frame.t::after{ -webkit-mask:linear-gradient(180deg,#000 35%,transparent); mask:linear-gradient(180deg,#000 35%,transparent); }
    .na-frame.b::before, .na-frame.b::after{ -webkit-mask:linear-gradient(0deg,#000 35%,transparent); mask:linear-gradient(0deg,#000 35%,transparent); }
    .na-mark{ width:34px; height:auto; display:block; margin:0 auto; }
    .na-label{ margin-top:14px; font-size:10.5px; font-weight:600; letter-spacing:1.8px; text-transform:uppercase; color:#C64F2D; }
    .na h2{ margin:10px auto 0; max-width:640px; font-size:clamp(24px, 2.2vw, 32px); font-weight:400; line-height:1.3; letter-spacing:-.2px; color:#1d1a16; }
    .na-grid{ display:grid; grid-template-columns:repeat(4, 1fr); gap:clamp(8px, 1vw, 14px); width:min(1660px, 84%); margin:clamp(22px, 2.5vw, 34px) auto 0; text-align:left; }
    @media(max-width:1024px){ .na-grid{ grid-template-columns:repeat(3, 1fr); width:92%; } }
    @media(max-width:640px){ .na-grid{ grid-template-columns:repeat(2, 1fr); width:94%; } .na-frame{ display:none; } }
    .na-item{ cursor:pointer; animation:shCardIn .35s ease both; }
    .sh-results{ width:100%; margin:18px 0 0; }

    /* A list of toys on its own page (New arrivals, Best sellers, a collection,
       search results): big title, a row of the other lists, the count and the
       Filter button, then the homepage's own big-picture tiles */
    .lp{ width:min(1660px, 94%); margin:0 auto; padding:clamp(26px, 4vw, 56px) 0 64px; }
    .lp-title{ margin:0; font-size:clamp(30px, 5vw, 64px); font-weight:800; letter-spacing:-1.5px; line-height:1.02; text-transform:uppercase; color:#1d1a16; }
    .lp-tabs{ display:flex; gap:clamp(16px, 2vw, 28px); margin-top:clamp(22px, 3vw, 44px); border-bottom:1px solid #e6ddcf; overflow-x:auto; scrollbar-width:none; -webkit-overflow-scrolling:touch; }
    .lp-tabs::-webkit-scrollbar{ display:none; }
    .lp-tabs a{ text-decoration:none; flex:none; background:none; border:none; border-bottom:2px solid transparent; margin-bottom:-1px; padding:0 0 12px; font-size:clamp(12.5px, 1vw, 14.5px); font-weight:500; letter-spacing:.4px; text-transform:uppercase; color:#6b6359; cursor:pointer; white-space:nowrap; }
    .lp-tabs a:hover{ color:#1d1a16; }
    .lp-tabs a.on{ color:#1d1a16; font-weight:700; border-bottom-color:#1d1a16; }
    .lp-bar{ display:flex; align-items:center; justify-content:space-between; gap:12px; margin:clamp(18px, 2vw, 26px) 0 clamp(12px, 1.4vw, 18px); font-size:13px; color:#8a8278; }
    .lp-filter{ display:inline-flex; align-items:center; gap:9px; background:none; border:none; padding:6px 0; font-size:13.5px; font-weight:600; letter-spacing:.5px; text-transform:uppercase; color:#1d1a16; cursor:pointer; }
    .lp-filter:hover{ text-decoration:underline; text-underline-offset:4px; }
    .lp .na-grid.lp-grid{ width:100%; margin:0; }
    .lp-end{ display:flex; justify-content:center; padding-top:34px; }

    /* Filter panel, sliding in from the right */
    .fl-scrim{ position:fixed; inset:0; background:rgba(20,16,12,.45); z-index:300; animation:flFade .25s ease both; }
    .fl{ position:fixed; top:0; right:0; bottom:0; width:min(460px, 100vw); background:#fff; z-index:301; display:flex; flex-direction:column; box-shadow:-12px 0 40px rgba(0,0,0,.12); animation:flIn .32s cubic-bezier(.22,1,.36,1) both; }
    @keyframes flIn{ from{ transform:translateX(100%) } to{ transform:none } }
    @keyframes flFade{ from{ opacity:0 } to{ opacity:1 } }
    .fl-top{ position:relative; display:flex; align-items:center; justify-content:center; height:76px; flex:none; font-size:14px; font-weight:600; letter-spacing:1px; text-transform:uppercase; color:#1d1a16; }
    .fl-x{ position:absolute; right:16px; top:50%; transform:translateY(-50%); width:46px; height:46px; display:flex; align-items:center; justify-content:center; background:none; border:1px solid #1d1a16; color:#1d1a16; cursor:pointer; }
    .fl-scroll{ flex:1; overflow-y:auto; padding:6px 24px 20px; }
    .fl-sec{ border-bottom:1px solid #f0ebe3; }
    .fl-head{ width:100%; display:flex; align-items:center; gap:10px; background:none; border:none; padding:20px 0; cursor:pointer; color:#1d1a16; font-size:13.5px; font-weight:600; letter-spacing:.5px; text-transform:uppercase; text-align:left; }
    .fl-head span{ flex:1; }
    .fl-head em{ font-style:normal; font-weight:500; text-transform:none; letter-spacing:0; color:#8a8278; font-size:13px; max-width:50%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .fl-body{ padding:0 0 20px; }
    .fl-body .sh-range{ width:100%; border:none; padding:0; background:none; }
    .fl-opt{ display:flex; align-items:center; gap:12px; width:100%; background:none; border:none; padding:9px 0; font-size:14px; color:#3d372f; cursor:pointer; text-align:left; }
    .fl-opt i{ width:18px; height:18px; flex:none; border:1.5px solid #b9afa2; border-radius:50%; position:relative; }
    .fl-opt.on{ color:#1d1a16; font-weight:600; }
    .fl-opt.on i{ border-color:#1d1a16; }
    .fl-opt.on i::after{ content:''; position:absolute; inset:3px; border-radius:50%; background:#1d1a16; }
    .fl-foot{ display:grid; grid-template-columns:1fr 1fr; gap:14px; padding:16px 24px calc(18px + env(safe-area-inset-bottom)); flex:none; border-top:1px solid #f0ebe3; }
    .fl-clear, .fl-view{ height:54px; border:none; font-size:14px; font-weight:600; letter-spacing:.8px; text-transform:uppercase; cursor:pointer; }
    .fl-clear{ background:#efebe5; color:#1d1a16; }
    .fl-clear:hover{ background:#e6e0d7; }
    .fl-view{ background:#1d1a16; color:#fff; }
    .fl-view:hover{ background:#000; }
    @media (prefers-reduced-motion: reduce){ .fl, .fl-scrim{ animation:none; } }
    .sh-range{ display:flex; flex-direction:column; gap:6px; width:220px; padding:6px 14px 8px; background:#fff; border:1px solid #ece6db; border-radius:12px; }
    .sh-range-top{ display:flex; justify-content:space-between; gap:8px; font-size:11.5px; color:#9a9186; }
    .sh-range-top b{ color:#1d1a16; font-weight:600; white-space:nowrap; }
    .sh-range-track{ position:relative; height:18px; }
    .sh-range-track::before{ content:''; position:absolute; left:0; right:0; top:8px; height:3px; border-radius:2px; background:#e8e1d5; }
    .sh-range-track i{ position:absolute; top:8px; height:3px; border-radius:2px; background:#1d1a16; }
    .sh-range-track input{ position:absolute; left:0; top:0; width:100%; height:18px; margin:0; background:none; pointer-events:none; -webkit-appearance:none; appearance:none; }
    .sh-range-track input::-webkit-slider-runnable-track{ background:none; border:0; height:18px; }
    .sh-range-track input::-moz-range-track{ background:none; border:0; }
    .sh-range-track input::-webkit-slider-thumb{ -webkit-appearance:none; pointer-events:auto; width:18px; height:18px; border-radius:50%; background:#fff; border:2px solid #1d1a16; box-shadow:0 1px 4px rgba(0,0,0,.18); cursor:grab; }
    .sh-range-track input::-moz-range-thumb{ pointer-events:auto; width:14px; height:14px; border-radius:50%; background:#fff; border:2px solid #1d1a16; cursor:grab; }
    /* Sets revealed by Show more unfold up into place, one after another */
    .na-item.unfold{ animation:naUnfold .85s cubic-bezier(.22,1,.36,1) both; transform-origin:50% 100%; }
    @keyframes naUnfold{ from{ opacity:0; transform:perspective(900px) translateY(70px) rotateX(-22deg) scale(.9); filter:blur(8px); } 60%{ filter:blur(0); } to{ opacity:1; transform:none; filter:none; } }
    @media (prefers-reduced-motion: reduce){ .na-item.unfold{ animation:none; } }
    .na-pic{ aspect-ratio:4/5; background:#fff; overflow:hidden; }
    .na-pic img{ width:100%; height:100%; object-fit:contain; padding:9%; box-sizing:border-box; display:block; transition:transform .6s cubic-bezier(.22,.61,.36,1); }
    .na-item:hover .na-pic img{ transform:scale(1.04); }
    .na-pic{ position:relative; }
    .na-acts{ position:absolute; right:10px; bottom:10px; display:flex; gap:6px; opacity:0; transform:translateY(6px); transition:opacity .2s, transform .2s; }
    .na-item:hover .na-acts, .na-acts:focus-within{ opacity:1; transform:none; }
    .na-act{ width:32px; height:32px; border-radius:50%; border:1px solid #e3dccd; background:#fff; color:#1d1a16; display:flex; align-items:center; justify-content:center; cursor:pointer; padding:0; box-shadow:0 2px 8px rgba(0,0,0,.08); transition:background .15s, color .15s; }
    .na-act:hover{ background:#1d1a16; color:#fff; border-color:#1d1a16; }
    .na-act.on{ color:#C64F2D; }
    .na-act.on:hover{ color:#fff; background:#C64F2D; border-color:#C64F2D; }
    @media (hover:none){ .na-acts{ opacity:1; transform:none; } }
    .na-name{ text-decoration:none; margin-top:12px; font-size:13.5px; color:#1d1a16; line-height:1.4; overflow:hidden; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; }
    .na-price{ margin-top:3px; font-size:13px; color:#6d6458; }
    .na-price s{ margin-left:6px; color:#a59a8b; }
    .na-more{ margin-top:clamp(28px, 3vw, 40px); background:none; border:1px solid #1d1a16; color:#1d1a16; border-radius:980px; padding:12px 30px; font:inherit; font-size:14px; cursor:pointer; transition:background .2s, color .2s; }
    .na-more:hover{ background:#1d1a16; color:#FAF6EE; }
    /* The Find us box between the homepage shelves */
    .fu{ padding:clamp(8px, 1.5vw, 20px) 16px; }
    .fu-box{ max-width:740px; margin:0 auto; box-sizing:border-box; padding:clamp(36px, 5vw, 64px) clamp(20px, 6vw, 72px); background:#fff; border:1px solid #e6ddcf; border-radius:16px; text-align:center; }
    .fu-box h2{ margin:0; font-size:clamp(24px, 2.2vw, 32px); font-weight:400; line-height:1.3; letter-spacing:-.2px; color:#1d1a16; }
    .fu-box p{ margin:14px auto 0; max-width:400px; font-size:14px; line-height:1.6; color:#6d6458; }
    .fu-btns{ display:grid; gap:12px; max-width:450px; margin:26px auto 0; }
    .fu-btns a{ display:flex; align-items:center; justify-content:center; gap:10px; min-height:48px; box-sizing:border-box; border:1px solid #C64F2D; border-radius:980px; color:#B54424; font-size:14.5px; font-weight:500; text-decoration:none; transition:background .2s, color .2s; }
    .fu-btns a:hover{ background:#C64F2D; color:#fff; }
    .na-empty{ margin-top:24px; color:#6d6458; font-size:14px; }

    /* The car between the shelves (see DriveOff) */
    .do{ --h:clamp(100px, 11vw, 180px); position:relative; height:calc(var(--h) * 1.5); overflow:hidden; margin:clamp(8px, 2vw, 24px) 0;
      background:linear-gradient(180deg, rgba(255,255,255,.05), transparent 30%, transparent 70%, rgba(0,0,0,.25)), #2a2520; }
    .do::before, .do::after{ content:''; position:absolute; left:0; right:0; height:3px; background:repeating-linear-gradient(90deg, #C64F2D 0 26px, #FAF6EE 26px 52px); opacity:.85; }
    .do::before{ top:0; } .do::after{ bottom:0; }
    /* Parked half off the edge, ticking over */
    .do-car{ position:absolute; z-index:2; top:calc(var(--h) * .25); left:calc(100% - var(--h)); height:var(--h); aspect-ratio:2/1; padding:0; border:none; background:none; cursor:pointer; will-change:transform; }
    .do-car img{ width:100%; height:100%; display:block; filter:drop-shadow(0 10px 14px rgba(0,0,0,.45)); user-select:none; -webkit-user-select:none; }
    .do-parked .do-car img{ animation:doRev 2.6s linear infinite; }
    .do-parked .do-car:hover img{ animation-duration:1.3s; }
    @keyframes doRev{
      0%{ translate:0 0; rotate:0deg; } 4%{ translate:-.6px .4px; rotate:-.15deg; } 8%{ translate:.5px -.4px; rotate:.12deg; } 12%{ translate:-.4px .3px; rotate:-.1deg; }
      16%{ translate:.4px -.3px; rotate:.1deg; } 20%{ translate:-.3px .2px; rotate:0deg; } 24%{ translate:.3px -.2px; } 28%{ translate:-.4px .3px; } 32%{ translate:.4px -.3px; }
      58%{ translate:0 0; rotate:0deg; }
      60%{ translate:-1.8px .9px; rotate:-.45deg; } 62%{ translate:1.6px -.9px; rotate:.4deg; } 64%{ translate:-1.6px .8px; rotate:-.4deg; } 66%{ translate:1.5px -.8px; rotate:.35deg; }
      68%{ translate:-1.4px .7px; rotate:-.3deg; } 70%{ translate:1.2px -.6px; rotate:.25deg; } 72%{ translate:-1px .5px; rotate:-.2deg; } 74%{ translate:.8px -.4px; rotate:.15deg; }
      78%{ translate:-.5px .3px; rotate:-.08deg; } 82%{ translate:.4px -.2px; rotate:0deg; } 86%{ translate:-.4px .3px; } 90%{ translate:.3px -.2px; } 100%{ translate:0 0; rotate:0deg; } }
    .do-gone .do-car{ visibility:hidden; }
    .do-marks{ position:absolute; inset:0; clip-path:inset(0 0 0 100%); }
    .do-track{ position:absolute; left:0; right:0; height:calc(var(--h) * .085);
      background:repeating-linear-gradient(90deg, rgba(0,0,0,.62) 0 3px, rgba(0,0,0,.28) 3px 6px, rgba(0,0,0,.5) 6px 8px, rgba(0,0,0,.14) 8px 12px);
      -webkit-mask:linear-gradient(90deg, transparent, #000 10%); mask:linear-gradient(90deg, transparent, #000 10%); }
    .do-track.t{ top:calc(var(--h) * .34); } .do-track.b{ bottom:calc(var(--h) * .34); }
    .do-words{ position:absolute; left:0; right:0; top:50%; translate:0 -50%; display:flex; justify-content:center; align-items:center; gap:clamp(18px, 4vw, 64px); flex-wrap:wrap; padding:0 16px; }
    .do-words span{ display:inline-flex; align-items:center; gap:9px; font-size:clamp(12.5px, 1.05vw, 15px); font-weight:500; letter-spacing:.02em; color:#FAF6EE; white-space:nowrap; }
    .do-words svg{ color:#FF8C42; flex-shrink:0; }
    .do-words i{ width:4px; height:4px; border-radius:50%; background:#C64F2D; }
    /* Waiting: every few seconds the headlights flash twice and the car creeps
       forward, as if it wants to go */
    .do-body{ position:relative; display:block; width:100%; height:100%; }
    .do-parked .do-body{ animation:doCreep 5s ease-in-out infinite; }
    .do-firing .do-body{ animation:doShake .09s linear infinite; }
    @keyframes doCreep{ 0%, 52%, 100%{ transform:none; } 66%, 74%{ transform:translateX(-7%); } 88%{ transform:none; } }
    @keyframes doShake{ 0%, 100%{ transform:translate(0, 0); } 25%{ transform:translate(-1px, 1px); } 50%{ transform:translate(1px, -1px); } 75%{ transform:translate(-1px, -1px); } }
    .do-lamp, .do-beam{ position:absolute; opacity:0; pointer-events:none; }
    .do-lamp{ left:8%; width:9%; aspect-ratio:1; border-radius:50%; translate:-50% -50%; background:radial-gradient(circle, #fff 12%, rgba(255,240,200,.85) 30%, rgba(255,214,130,0) 70%); }
    .do-beam{ right:91%; width:150%; height:62%; translate:0 -50%; background:radial-gradient(ellipse 100% 50% at 100% 50%, rgba(255,232,180,.6), rgba(255,220,150,.18) 45%, transparent 72%); clip-path:polygon(100% 44%, 100% 56%, 0 100%, 0 0); }
    .do-lamp.t, .do-beam.t{ top:15%; } .do-lamp.b, .do-beam.b{ top:84%; }
    .do-parked .do-lamp, .do-parked .do-beam{ animation:doFlash 5s linear infinite; }
    .do-firing .do-lamp, .do-firing .do-beam, .do-going .do-lamp, .do-going .do-beam{ opacity:1; }
    @keyframes doFlash{ 0%, 42%{ opacity:0; } 44%, 47%{ opacity:1; } 49%, 51%{ opacity:.1; } 53%, 74%{ opacity:1; } 82%, 100%{ opacity:0; } }
    /* The start button: a metal ring round a red push button that glows */
    .do button.do-start{ --b:clamp(74px, calc(var(--h) * .72), 118px); position:absolute; z-index:3; left:50%; top:50%; width:var(--b); height:var(--b); margin:calc(var(--b) / -2) 0 0 calc(var(--b) / -2); padding:calc(var(--b) * .07); border:0; border-radius:50%; cursor:pointer; font:inherit;
      background:conic-gradient(from 40deg, #f4f1ec, #8d8780, #e9e5df, #6f6a64, #f4f1ec, #8d8780, #e9e5df, #6f6a64, #f4f1ec); box-shadow:0 8px 18px rgba(0,0,0,.55), inset 0 0 0 1px rgba(255,255,255,.35); transition:opacity .35s .25s, transform .15s; }
    .do-start::before{ content:''; position:absolute; inset:0; border-radius:50%; box-shadow:0 0 0 2px rgba(255,86,60,.75); animation:doRing 2.2s ease-out infinite; pointer-events:none; }
    @keyframes doRing{ 0%{ transform:scale(1); opacity:.9; } 70%, 100%{ transform:scale(1.5); opacity:0; } }
    .do-start > span{ position:relative; display:flex; flex-direction:column; align-items:center; justify-content:center; width:100%; height:100%; border-radius:50%; color:#fff; line-height:1.15;
      background:radial-gradient(circle at 50% 28%, #ff6a4d, #d6281b 52%, #8f120c); box-shadow:inset 0 2px 3px rgba(255,255,255,.4), inset 0 -5px 10px rgba(60,0,0,.5), 0 0 0 2px #1c1815; transition:transform .1s, filter .2s; }
    .do-start > span i{ width:26%; height:3px; margin-bottom:9%; border-radius:3px; background:#ffe9c9; box-shadow:0 0 8px 2px rgba(255,214,150,.9); }
    .do-start b{ font-size:calc(var(--b) * .165); font-weight:800; letter-spacing:.06em; }
    .do-start small{ font-size:calc(var(--b) * .1); font-weight:700; letter-spacing:.12em; }
    @media(hover:hover){ .do button.do-start:hover{ transform:scale(1.06); } .do-start:hover > span{ filter:brightness(1.12); } }
    .do-start:active > span, .do-start:disabled > span{ transform:scale(.94); }
    .do button.do-start:focus-visible{ outline:3px solid #fff; outline-offset:4px; }
    .do button.do-start:disabled{ opacity:0; cursor:default; } .do-start:disabled::before{ animation:none; opacity:0; }
    @media(prefers-reduced-motion:reduce){ .do .do-body, .do .do-start::before, .do .do-lamp, .do .do-beam{ animation:none; } .do-parked .do-lamp, .do-parked .do-beam{ opacity:1; } }
    @media(max-width:640px){ .do{ --h:clamp(84px, 24vw, 110px); } .do-words{ flex-direction:column; gap:6px; } .do-words i{ display:none; } .do-words span{ font-size:12px; } }

    /* Cart page */
    .ct{ padding-bottom:clamp(40px, 6vw, 80px); }
    .ct-band{ background:#E9DAB4; text-align:center; padding:clamp(40px, 6vw, 72px) 18px clamp(90px, 9vw, 120px); }
    .ct-band h1{ margin:0; font-size:clamp(30px, 3vw, 44px); font-weight:700; letter-spacing:-.02em; color:#1d1a16; }
    .ct-sub{ margin:6px 0 0; font-size:clamp(17px, 1.5vw, 21px); font-weight:500; color:#1d1a16; }
    .ct-sub sup, .ct-total sup{ font-size:.55em; }
    .ct-card{ position:relative; width:min(900px, 94%); margin:calc(-1 * clamp(60px, 6vw, 80px)) auto 0; background:#fff; padding:12px clamp(14px, 2vw, 24px) 28px; box-shadow:0 2px 18px rgba(60,40,10,.06); }
    .ct-head, .ct-row{ display:grid; grid-template-columns:minmax(0, 2.6fr) 1.1fr 1.1fr .9fr; gap:16px; align-items:center; }
    .ct-head{ padding:12px 8px; border-bottom:1px solid #ece4d3; font-size:14.5px; font-weight:600; color:#1d1a16; }
    .ct-row{ padding:16px 8px; border-bottom:1px solid #ece4d3; }
    .ct-item{ display:flex; align-items:center; gap:18px; min-width:0; }
    .ct-pic{ flex:0 0 auto; width:110px; height:110px; padding:0; border:none; background:#faf6ee; cursor:pointer; }
    .ct-name{ background:none; border:none; padding:0; text-align:left; font:inherit; font-size:13.5px; font-weight:600; text-transform:uppercase; line-height:1.45; color:#1d1a16; cursor:pointer; }
    .ct-meta{ margin-top:6px; font-size:12.5px; color:#6d6458; }
    .ct-price{ font-size:14px; font-weight:600; color:#1d1a16; }
    .ct-qty{ display:flex; flex-direction:column; align-items:flex-start; gap:6px; }
    .ct-remove{ background:none; border:none; padding:0; font:inherit; font-size:12px; color:#6d6458; cursor:pointer; align-self:center; }
    .ct-remove:hover{ color:#C64F2D; text-decoration:underline; }
    .ct-line{ font-size:14px; color:#4b453f; }
    .ct-lbl{ display:none; }
    .ct-foot{ display:flex; flex-direction:column; align-items:center; gap:14px; padding-top:24px; }
    .ct-note{ width:min(440px, 100%); box-sizing:border-box; border:1px solid #ddd3c0; padding:10px 12px; font:inherit; font-size:13px; color:#1d1a16; resize:vertical; outline:none; background:#fff; }
    .ct-note:focus{ border-color:#1d1a16; }
    .ct-wrap{ display:flex; align-items:center; gap:10px; font-size:14px; cursor:pointer; color:#1d1a16; }
    .ct-wrap input{ width:17px; height:17px; accent-color:#C64F2D; }
    .ct-wrap span{ display:inline-flex; align-items:center; gap:7px; }
    .ct-wrap svg{ color:#C64F2D; }
    .ct-total{ margin-top:4px; font-size:clamp(18px, 1.6vw, 22px); font-weight:700; color:#1d1a16; }
    .ct-go{ width:min(190px, 100%); background:#FFB21A; color:#1d1a16; border:none; padding:13px 20px; font:inherit; font-size:14.5px; font-weight:500; cursor:pointer; transition:background .2s; }
    .ct-go:hover{ background:#FF9F00; }
    .ct-small{ display:flex; align-items:center; gap:10px; font-size:11.5px; color:#6d6458; }
    .ct-small i{ width:1px; height:12px; background:#cfc4ae; }
    .ct-more{ width:min(900px, 94%); margin:clamp(40px, 5vw, 64px) auto 0; text-align:center; }
    .ct-more h2{ margin:0 0 22px; font-size:clamp(24px, 2.2vw, 32px); font-weight:700; letter-spacing:-.01em; color:#1d1a16; }
    .ct-grid{ display:grid; grid-template-columns:repeat(4, 1fr); gap:14px; text-align:left; }
    @media(max-width:700px){
      .ct-head{ display:none; }
      .ct-row{ grid-template-columns:1fr 1fr; gap:10px 14px; }
      .ct-item{ grid-column:1 / -1; }
      .ct-pic{ width:84px; height:84px; }
      .ct-lbl{ display:block; font-size:11px; font-weight:500; color:#6d6458; margin-bottom:2px; }
      .ct-qty{ grid-row:3; grid-column:1 / -1; flex-direction:row; align-items:center; gap:16px; }
      .ct-grid{ grid-template-columns:repeat(2, 1fr); }
    }

    /* Product page */
    .pd{ padding:0; }
    .pd-main{ display:grid; grid-template-columns:minmax(0, 1fr) minmax(0, 1fr); align-items:start; }
    .pd-media{ display:flex; flex-direction:column; gap:4px; }
    .pd-pic{ background:#fff; height:calc(100vh - var(--sh-head-h, 77px)); min-height:480px; }
    /* never stretched past the photo's own size: a small photo stays sharp */
    .pd-pic img{ object-fit:contain !important; }
    .pd-info{ position:sticky; top:var(--sh-head-h, 77px); height:calc(100vh - var(--sh-head-h, 77px)); min-height:480px; overflow-y:auto; display:flex; padding:clamp(28px, 4vw, 64px) clamp(24px, 4vw, 72px); box-sizing:border-box; scrollbar-width:none; }
    .pd-info::-webkit-scrollbar{ display:none; }
    .pd-col{ width:100%; max-width:470px; margin:auto; color:#1d1a16; }
    /* Labels sit as one quiet line of small caps, split by dots, never a row of blocks */
    .pd-badges{ display:flex; flex-wrap:wrap; align-items:center; margin-bottom:10px; font-size:11.5px; font-weight:600; letter-spacing:.14em; text-transform:uppercase; color:#1d1a16; }
    .pd-badge + .pd-badge::before{ content:'·'; margin:0 9px; color:#b5ab9d; }
    .pd-badge.new{ color:#C64F2D; }
    .pd-badge.sold{ color:#6d6458; }
    /* Swipe view -> product page: the toy glides into place as the page fades up */
    ::view-transition-old(root){ animation:vtOut .35s ease both; }
    ::view-transition-new(root){ animation:vtIn .6s cubic-bezier(.22,1,.36,1) both; }
    ::view-transition-group(toy-hero){ animation-duration:.75s; animation-timing-function:cubic-bezier(.22,1,.36,1); }
    ::view-transition-old(toy-hero), ::view-transition-new(toy-hero){ width:100%; height:100%; object-fit:contain; }
    @keyframes vtOut{ to{ opacity:0; } }
    @keyframes vtIn{ from{ opacity:0; transform:translateY(28px); } }
    @supports not (view-transition-name: none){ .pd{ animation:vtIn .6s cubic-bezier(.22,1,.36,1) both; } }
    @media (prefers-reduced-motion: reduce){ ::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*){ animation:none !important; } }
    .pd-top{ display:flex; align-items:center; justify-content:space-between; gap:12px; }
    .pd-code{ font-size:12.5px; letter-spacing:.12em; text-transform:uppercase; color:#6d6458; }
    .pd-heart{ background:none; border:none; padding:4px; cursor:pointer; display:flex; }
    .pd-col h1{ margin:8px 0 0; font-size:clamp(28px, 2.4vw, 40px); font-weight:400; line-height:1.25; letter-spacing:-.01em; }
    .pd-price{ margin-top:12px; font-size:21px; }
    .pd-rate{ display:inline-flex; align-items:center; gap:6px; margin-top:8px; font-size:13px; color:#4b453f; text-decoration:none; }
    .pd-rate .rv-stars{ display:inline-flex; color:#d8d3cb; } .pd-rate .rv-stars .on{ color:#FFB627; }
    .pd-price s{ margin-left:10px; color:#a59a8b; font-size:17px; }
    .pd-save{ margin-left:10px; font-size:13px; font-weight:600; color:#D33F3E; vertical-align:2px; }
    .pd-versions{ margin-top:24px; }
    .pd-vhead{ display:flex; justify-content:space-between; font-size:15px; margin-bottom:10px; }
    .pd-vhead span:last-child{ color:#6d6458; }
    .pd-vlist{ display:flex; gap:8px; flex-wrap:wrap; }
    .pd-vlist button{ width:62px; height:62px; padding:0; background:#fff; border:1px solid rgba(29,26,22,.12); cursor:pointer; }
    .pd-vlist button.on{ border:1.5px solid #1d1a16; }
    .pd-stock{ margin-top:18px; font-size:15px; color:#C64F2D; }
    .pd-buy{ display:flex; gap:12px; align-items:stretch; margin-top:28px; }
    .pd-buy .sh-qty{ background:#fff; border-radius:980px; border-color:rgba(29,26,22,.18); padding:0 4px; }
    .pd-buy .sh-qty button{ background:transparent; }
    .pd-add{ flex:1; background:#1d1a16; color:#fff; border:none; border-radius:980px; padding:17px 24px; font:inherit; font-size:16.5px; cursor:pointer; transition:background .2s; }
    .pd-add:hover{ background:#C64F2D; }
    .pd-add:disabled{ background:#a59a8b; cursor:default; }
    .pd-desc{ margin-top:34px; font-size:15.5px; line-height:1.7; color:#4b453f; }
    .pd-desc p{ margin:0; white-space:pre-line; }
    .pd-desc p.clip{ display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; -webkit-mask:linear-gradient(180deg,#000 55%,transparent); mask:linear-gradient(180deg,#000 55%,transparent); }
    .pd-desc button{ margin-top:10px; background:none; border:none; padding:0 0 1px; border-bottom:1px solid #1d1a16; font:inherit; font-size:15px; color:#1d1a16; cursor:pointer; }
    .pd-rows{ margin-top:28px; border-top:1px solid rgba(29,26,22,.14); }
    .pd-row{ border-bottom:1px solid rgba(29,26,22,.14); }
    .pd-row > button{ width:100%; display:flex; align-items:center; justify-content:space-between; background:none; border:none; padding:21px 0; font:inherit; font-size:16px; color:#1d1a16; cursor:pointer; text-align:left; }
    .pd-row > button i{ position:relative; width:12px; height:12px; }
    .pd-row > button i::before, .pd-row > button i::after{ content:''; position:absolute; left:0; right:0; top:50%; height:1px; background:#1d1a16; transition:transform .25s; }
    .pd-row > button i::after{ transform:rotate(90deg); }
    .pd-row.open > button i::after{ transform:rotate(0deg); }
    .pd-rowbody{ padding:0 0 20px; font-size:15px; line-height:1.7; color:#4b453f; animation:shFade .25s ease; }
    .pd-rowbody p{ margin:0; white-space:pre-line; }
    .pd-dl{ display:grid; grid-template-columns:auto 1fr; gap:6px 18px; margin:0; }
    .pd-dl dt{ color:#6d6458; } .pd-dl dd{ margin:0; }
    @media(max-width:900px){
      .pd-main{ grid-template-columns:1fr; }
      .pd-media{ flex-direction:row; overflow-x:auto; overflow-y:hidden; overscroll-behavior-x:contain; touch-action:pan-x pan-y; scroll-snap-type:x mandatory; scrollbar-width:none; gap:2px; }
      .pd-media::-webkit-scrollbar{ display:none; }
      .pd-pic{ flex:0 0 100%; height:auto; aspect-ratio:1/1; min-height:0; overflow:hidden; scroll-snap-align:start; scroll-snap-stop:always; }
      .pd-media:has(.pd-pic + .pd-pic) .pd-pic{ flex-basis:88%; }
      .pd-info{ position:static; height:auto; min-height:0; overflow:visible; padding:26px 18px 40px; }
      .pd-col{ max-width:none; margin:0; }
      .pd-col h1{ font-size:26px; }
    }

    .sh-footer{ background:#0d1b2a; color:#fff; margin-top:auto; }
    .sh-footer-in{ max-width:min(2200px, 94%); margin:0 auto; padding:40px 18px 24px; display:grid; grid-template-columns:2fr 1fr 1.3fr 1fr; gap:24px; }
    .sh-footer .sh-footer-pay{ justify-content:flex-start; margin-top:18px; }
    .pol{ max-width:1100px; margin:0 auto; padding:clamp(28px,5vw,64px) 22px 80px; display:grid; grid-template-columns:240px 1fr; gap:clamp(24px,4vw,56px); width:100%; box-sizing:border-box; }
    .pol-nav{ display:flex; flex-direction:column; gap:2px; position:sticky; top:90px; align-self:start; }
    .pol-nav button{ text-align:left; background:none; border:none; border-left:2px solid transparent; padding:9px 14px; font-size:13.5px; color:#6d6458; cursor:pointer; }
    .pol-nav button:hover{ color:#1d1a16; }
    .pol-nav button.on{ color:#1d1a16; font-weight:700; border-left-color:#C64F2D; }
    .pol-body{ background:#fff; padding:clamp(24px,4vw,48px); color:#1d1a16; line-height:1.7; font-size:15px; min-width:0; }
    .pol-body h1{ font-size:clamp(24px,3vw,34px); letter-spacing:-0.6px; margin:0 0 18px; line-height:1.2; }
    .pol-slogan{ font-size:17px; font-weight:600; color:#C64F2D; margin:-8px 0 18px; }
    .pol-body h2{ font-size:17px; margin:28px 0 8px; }
    .pol-body p{ margin:0 0 12px; color:#3d3730; }
    .pol-body ul{ margin:0 0 12px; padding-left:20px; color:#3d3730; }
    .pol-body li{ margin-bottom:6px; }
    .pol-card{ margin-top:24px; border:1px solid #ece6db; }
    .pol-row{ display:flex; justify-content:space-between; gap:16px; padding:13px 16px; border-bottom:1px solid #f1ece2; font-size:14px; }
    .pol-row:last-child{ border-bottom:none; }
    .pol-row span{ color:#6d6458; }
    .pol-row b{ text-align:right; font-weight:600; word-break:break-word; }
    .pol-row a{ color:#C64F2D; }
    @media(max-width:760px){ .pol{ grid-template-columns:1fr; } .pol-nav{ position:static; flex-direction:row; overflow-x:auto; gap:6px; } .pol-nav button{ white-space:nowrap; border-left:none; border-bottom:2px solid transparent; } .pol-nav button.on{ border-bottom-color:#C64F2D; } }
    .co-agree{ font-size:12px; color:#777; line-height:1.55; text-align:center; margin:14px 4px 4px; }
    .co-agree a{ color:#111; }
    @media(max-width:900px){ .sh-footer-in{ grid-template-columns:1fr 1fr; } .sh-footer-in > :first-child{ grid-column:1 / -1; } }
    .sh-slogan{ margin:0 0 6px; font-size:15px; font-weight:600; line-height:1.4; color:#fff; }
    .sh-footer a.sh-soc{ display:flex; align-items:center; gap:8px; }
    .sh-fh{ font-size:12px; font-weight:800; text-transform:uppercase; letter-spacing:0.6px; color:rgba(255,255,255,0.55); margin-bottom:12px; }
    .sh-footer button, .sh-footer a{ display:block; background:none; border:none; color:rgba(255,255,255,0.82); font-size:13.5px; padding:5px 0; cursor:pointer; text-decoration:none; text-align:left; }
    .sh-footer button:hover, .sh-footer a:hover{ color:#fff; }
    .sh-copy{ text-align:center; color:rgba(255,255,255,0.5); font-size:12px; padding:16px; border-top:1px solid rgba(255,255,255,0.1); }

    /* slide-out bag */
    .sh-scrim{ position:fixed; inset:0; background:rgba(13,27,42,0.45); backdrop-filter:blur(2px); z-index:480; animation:shFade .2s ease; }
    /* Cart drawer */
    .bag{ position:fixed; top:0; right:0; height:100%; width:min(560px, 100vw); background:#fff; z-index:490; box-shadow:-12px 0 40px rgba(0,0,0,.16); display:flex; flex-direction:column; animation:shSlide .26s cubic-bezier(.4,0,.2,1); color:#1d1a16; }
    .bag.two{ width:min(980px, 100vw); }
    .bag-h{ display:flex; align-items:center; justify-content:space-between; padding:16px 22px 16px 36px; border-bottom:1px solid #ece6db; }
    .bag-title{ display:flex; align-items:center; gap:8px; font-size:22px; font-weight:400; }
    .bag-title b{ display:inline-flex; align-items:center; justify-content:center; min-width:22px; height:22px; padding:0 6px; box-sizing:border-box; border-radius:99px; background:#1d1a16; color:#fff; font-size:12px; font-weight:600; }
    .bag-x{ width:40px; height:40px; border-radius:50%; border:none; background:#e8e2d6; color:#1d1a16; cursor:pointer; display:flex; align-items:center; justify-content:center; }
    .bag-x:hover{ background:#ddd5c5; }
    .bag-cols{ flex:1; min-height:0; display:flex; }
    .bag-main{ flex:1; min-width:0; display:flex; flex-direction:column; }
    .bag.two .bag-main{ flex:0 0 57%; border-right:1px solid #ece6db; }
    .bag-lines{ flex:1; overflow-y:auto; padding:28px 36px; }
    .bag-line{ display:flex; gap:16px; padding-bottom:22px; margin-bottom:22px; border-bottom:1px solid #f1ece2; }
    .bag-pic{ flex:0 0 auto; width:96px; height:96px; padding:0; border:none; background:#f6f3ed; cursor:pointer; }
    .bag-pic.sm{ width:64px; height:64px; }
    .bag-info{ flex:1; min-width:0; display:flex; flex-direction:column; align-items:flex-start; gap:4px; }
    .bag-name{ background:none; border:none; padding:0; text-align:left; font:inherit; font-size:14px; color:#1d1a16; cursor:pointer; line-height:1.4; }
    .bag-name:hover{ text-decoration:underline; }
    .bag-meta{ font-size:12px; color:#6d6458; }
    .bag-info .sh-qty{ margin-top:8px; border-radius:4px; border-color:#ddd5c5; }
    .bag-info .sh-qty button{ background:#fff; }
    .bag-right{ display:flex; flex-direction:column; align-items:flex-end; gap:10px; font-size:14px; white-space:nowrap; }
    .bag-del{ background:none; border:none; padding:2px; cursor:pointer; color:#1d1a16; }
    .bag-del:hover{ color:#C64F2D; }
    .bag-foot{ border-top:1px solid #ece6db; padding:20px 36px 22px; }
    .bag-total{ display:flex; justify-content:space-between; font-size:20px; margin-bottom:16px; }
    .bag-btns{ display:grid; grid-template-columns:1fr 1fr; gap:6px; }
    .bag-btn{ padding:13px 16px; border:1px solid #1d1a16; background:#fff; color:#1d1a16; font:inherit; font-size:14px; border-radius:4px; cursor:pointer; transition:background .2s, color .2s; }
    .bag-btn:hover{ background:#f3eee4; }
    .bag-btn.dark{ background:#1d1a16; color:#fff; }
    .bag-btn.dark:hover{ background:#C64F2D; border-color:#C64F2D; }
    .bag-pay, .pay-logos{ display:flex; justify-content:center; align-items:center; gap:8px; margin-top:14px; flex-wrap:wrap; }
    /* Every mark sits on the same white card, with the same space around it */
    .pl{ width:64px; height:38px; background:#fff; border:1px solid #e3dccd; border-radius:6px; display:inline-flex; align-items:center; justify-content:center; gap:4px; box-sizing:border-box; color:#1d1a16; }
    .pl svg, .pl img{ display:block; }
    .pl.visa img{ height:15px; }
    .pl.mc img{ height:24px; }
    .pl.amex img{ height:22px; border-radius:2px; }
    .pl.bml img{ height:22px; border-radius:5px; }
    .pl i{ font-style:normal; font-size:11px; font-weight:700; }
    .pl.cash{ color:#1D7A4F; }
    .pl.cash svg{ width:17px; height:17px; }
    /* On a phone: one row of five, never a stray card on a second line */
    @media(max-width:480px){
      .bag-pay, .pay-logos{ display:grid; grid-template-columns:repeat(5,minmax(0,64px)); gap:6px; }
      .sh-footer .sh-footer-pay{ justify-content:start; }
      .pl{ width:100%; }
    }
    @media(max-width:360px){ .pl{ height:32px; gap:2px; } .pl.visa img{ height:12px; } .pl.mc img{ height:19px; } .pl.amex img{ height:16px; } .pl.bml img{ height:17px; } .pl.cash svg{ width:15px; height:15px; } .pl i{ font-size:9.5px; } }
    .bag-empty{ flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:16px; padding:28px 18px; font-size:15px; color:#6d6458; }
    .bag-ideas{ flex:1; min-width:0; overflow-y:auto; padding:36px 36px 28px 46px; }
    .bag-ideas-h{ font-size:15px; margin-bottom:18px; }
    .bag-idea{ display:flex; gap:12px; align-items:flex-start; padding:0 0 18px; margin-bottom:18px; border-bottom:1px solid #ece6db; }
    .bag-price{ font-size:13.5px; margin-top:6px; }
    .bag-add{ flex:0 0 auto; width:36px; height:36px; border-radius:4px; border:none; background:#1d1a16; color:#fff; cursor:pointer; display:flex; align-items:center; justify-content:center; transition:background .2s; }
    .bag-add:hover{ background:#C64F2D; }
    @media(max-width:760px){
      .bag.two{ width:100vw; }
      .bag-cols{ flex-direction:column; overflow-y:auto; }
      .bag.two .bag-main{ flex:0 0 auto; border-right:none; }
      .bag-empty{ padding:48px 18px 52px; }
      .bag-lines{ overflow:visible; padding:20px 18px; }
      .bag-foot{ padding:16px 18px 18px; }
      .bag-ideas{ overflow:visible; padding:22px 18px; border-top:1px solid #ece6db; }
      .bag-h{ padding:12px 14px 12px 18px; }
    }
    .sh-drawer{ position:fixed; top:0; right:0; height:100%; width:420px; max-width:94vw; background:#fff; z-index:90; box-shadow:-12px 0 40px rgba(0,0,0,0.16); display:flex; flex-direction:column; animation:shSlide .26s cubic-bezier(0.4,0,0.2,1); }
    .sh-drawer-h{ padding:18px 22px; border-bottom:1px solid #f0ebe3; display:flex; align-items:center; justify-content:space-between; }
    .sh-drawer-body{ flex:1; overflow-y:auto; padding:16px 22px; }
    .sh-drawer-foot{ border-top:1px solid #f0ebe3; padding:16px 22px 20px; background:#fff; }
    .sh-freebar-wrap{ margin-bottom:16px; }
    .sh-freemsg{ font-size:12.5px; color:#4b453f; margin-bottom:7px; }
    .sh-freebar{ height:7px; background:#f0ebe3; border-radius:99px; overflow:hidden; }
    .sh-freebar span{ display:block; height:100%; background:linear-gradient(90deg,#FFA500,#ff7a00); border-radius:99px; transition:width .3s ease; }
    .sh-bagline{ display:flex; gap:12px; padding:14px 0; border-bottom:1px solid #f5f1ea; }

    /* account — full-page dashboard */
    .acctp{ width:100%; }
    .acctp-hero{ background:#ecebe8; padding:90px 0 0; overflow:hidden; color:#0d1b2a; transition:background .3s; }
    .acctp-hero-in{ max-width:min(2200px, 96%); margin:0 auto; padding:0 40px; display:grid; grid-template-columns:1fr 1.3fr 1fr; gap:40px; align-items:start; }
    .acctp-left, .acctp-benefits{ padding-top:44px; padding-bottom:60px; }
    .acctp-name{ font-size:15px; font-weight:800; color:inherit; margin-bottom:22px; }
    .acctp-menu{ display:flex; flex-direction:column; gap:4px; max-width:300px; }
    .acctp-menu button{ text-align:left; background:rgba(0,0,0,.07); border:none; padding:16px 24px; font-weight:700; font-size:13.5px; cursor:pointer; color:inherit; font-family:inherit; transition:background .15s; }
    .acctp-menu button:hover{ background:rgba(0,0,0,.12); }
    .acctp-mid{ display:flex; flex-direction:column; align-items:center; }
    .acctp-pts{ text-align:center; width:100%; max-width:280px; }
    .acctp-pts .n{ white-space:nowrap; font-size:96px; font-weight:900; letter-spacing:-5px; line-height:1; transform:scaleY(1.18); transform-origin:bottom; display:inline-block; }
    .acctp-pts .n span{ font-size:13px; font-weight:800; letter-spacing:0.5px; vertical-align:top; margin-left:6px; position:relative; top:8px; display:inline-block; transform:scaleY(.85); }
    .acctp-bar{ height:3px; background:rgba(0,0,0,.12); overflow:hidden; margin:34px 0 8px; }
    .acctp-bar span{ display:block; height:100%; background:currentColor; }
    .acctp-barlbl{ display:flex; justify-content:space-between; font-size:11px; font-weight:700; letter-spacing:0.2px; }
    .acctp-barlbl span:last-child{ opacity:.55; }
    .acctp-pts .joy-pending{ margin-top:10px; opacity:.7; }
    .acctp-char{ height:310px; margin-top:26px; display:flex; justify-content:center; align-items:flex-start; }
    .acctp-char svg{ width:340px; max-width:90vw; height:auto; filter:drop-shadow(0 18px 30px rgba(0,0,0,.18)); }
    .acctp-benefits .bh{ font-size:14px; font-weight:800; margin-bottom:14px; text-align:center; }
    .acctp-benefit{ background:rgba(0,0,0,.07); padding:17px 22px; font-size:13.5px; font-weight:700; display:flex; align-items:center; gap:10px; margin-bottom:4px; }
    .acctp-hero.dark{ color:#fff; }
    .acctp-hero.dark .acctp-menu button, .acctp-hero.dark .acctp-benefit{ background:rgba(255,255,255,.1); }
    .acctp-hero.dark .acctp-menu button:hover{ background:rgba(255,255,255,.18); }
    .acctp-hero.dark .acctp-bar, .acctp-hero.dark .joy-next-bar{ background:rgba(255,255,255,.2); }
    .acctp-hero.dark .joy-next-bar span{ background:#fff; }
    .acctp-hero .joy-next-bar{ background:rgba(0,0,0,.1); }
    .acctp-hero.dark .joy-next, .acctp-hero.dark .joy-fine, .acctp-hero.dark .joy-pending{ color:rgba(255,255,255,.75); }
    @media(max-width:880px){
      /* phones: name and points on the left, the tier character beside them,
         then the benefits as a list — all on the same margins as the menu */
      .acctp-hero{ padding:28px 0 0; }
      .acctp-hero-in{ grid-template-columns:1fr 128px; column-gap:12px; row-gap:0; padding:0 28px; align-items:start; }
      .acctp-left{ grid-column:1; grid-row:1; padding:0 0 20px; text-align:left; }
      .acctp-name{ margin:0; font-size:17px; }
      .acctp-menu{ display:none; }
      .acctp-mid{ display:contents; }
      .acctp-pts{ grid-column:1; grid-row:2; margin:0; max-width:none; text-align:left; }
      .acctp-pts .n{ font-size:68px; letter-spacing:-4px; transform-origin:bottom left; }
      .acctp-pts .n span{ font-size:11px; top:4px; letter-spacing:.3px; }
      .acctp-bar{ margin:22px 0 7px; }
      .acctp-barlbl{ flex-wrap:wrap; gap:2px 10px; font-size:10.5px; }
      .acctp-char{ grid-column:2; grid-row:1 / span 2; height:auto; margin:0; align-self:center; justify-content:flex-end; }
      .acctp-char svg{ width:128px; max-width:100%; filter:drop-shadow(0 10px 16px rgba(0,0,0,.16)); }
      .acctp-benefits{ grid-column:1 / -1; grid-row:3; padding:26px 0 28px; }
      .acctp-benefits .bh{ text-align:left; font-size:12px; letter-spacing:.6px; margin-bottom:10px; }
      .acctp-blist{ display:flex; flex-direction:column; gap:4px; }
      .acctp-blist .acctp-benefit{ margin:0; padding:14px 16px; font-size:13.5px; font-weight:600; }
      .acctp-benefits .joy-next{ margin-top:14px; }
    }
    .acctp-mmenu{ display:none; }
    .acc-lbl{ display:none; }
    @media(max-width:880px){
      .acctp-mmenu{ display:flex; flex-direction:column; gap:6px; padding:4px 16px 22px; color:#0d1b2a; }
      .acctp-mmenu.dark{ color:#fff; }
      .acctp-mmenu .mm-lbl, .acc-lbl{ font-size:11px; font-weight:800; letter-spacing:1.6px; opacity:.6; padding:6px 12px 4px; }
      .acctp-mmenu button{ width:100%; display:flex; align-items:center; gap:14px; background:rgba(255,255,255,.6); border:none; border-radius:14px; padding:16px 16px; font-family:inherit; font-size:16px; font-weight:700; color:inherit; cursor:pointer; text-align:left; }
      .acctp-mmenu.dark button{ background:rgba(255,255,255,.12); }
      .acctp-mmenu button > svg{ margin-left:auto; opacity:.5; }
      .acctp-mmenu .mm-i{ width:34px; height:34px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; background:rgba(0,0,0,.07); flex-shrink:0; }
      .acctp-mmenu.dark .mm-i{ background:rgba(255,255,255,.16); }
      .acctp-mmenu .mm-i svg{ opacity:1; margin:0; }
      .acc-lbl{ display:block; text-transform:uppercase; padding:26px 28px 8px; color:#0d1b2a; border-bottom:1px solid #f0eeea; }
    }
    .acctp-lower{ max-width:min(2200px, 96%); margin:0 auto; padding:36px 40px 70px; display:grid; grid-template-columns:1.4fr 1fr; gap:26px; align-items:start; }
    @media(max-width:880px){ .acctp-lower{ grid-template-columns:1fr; padding:30px 22px 60px; } }
    .acctp-panel{ background:#fff; border:1px solid #f0ebe3; border-radius:14px; padding:26px 28px; }
    .acctp-panel-h{ font-size:14px; font-weight:800; letter-spacing:0.5px; color:#0d1b2a; margin-bottom:6px; }
    .acctp-row{ width:100%; display:flex; align-items:center; justify-content:space-between; gap:12px; padding:24px 28px; border:none; background:#fff; cursor:pointer; text-align:left; font-family:inherit; }
    @media(hover:hover){ .acctp-row:hover{ background:#faf9f6; } }
    .acctp-row .t{ font-size:13.5px; font-weight:800; letter-spacing:0.5px; color:#0d1b2a; }
    .acctp-row .s{ font-size:12.5px; color:#8a8278; margin-top:2px; }

    /* account dashboard (legacy) */
    .acct-hero{ background:linear-gradient(135deg,#fff6e8,#ffeccb); border-radius:22px; padding:26px 30px; display:grid; grid-template-columns:1.1fr 1.3fr 1fr; gap:26px; align-items:center; margin-bottom:22px; }
    @media(max-width:860px){ .acct-hero{ grid-template-columns:1fr; gap:20px; text-align:center; } }
    .acct-id{ display:flex; align-items:center; gap:14px; }
    @media(max-width:860px){ .acct-id{ justify-content:center; } }
    .acct-id img{ width:56px; height:56px; border-radius:50%; }
    .acct-name{ font-size:24px; font-weight:900; letter-spacing:-0.6px; text-transform:uppercase; line-height:1.1; }
    .acct-email{ font-size:13px; color:#a2916f; }
    .acct-points .pts{ font-size:40px; font-weight:900; color:#0d1b2a; letter-spacing:-1.5px; }
    .acct-points .pts span{ font-size:15px; font-weight:700; color:#b8740a; }
    .acct-bar{ height:8px; background:#fff; border-radius:99px; overflow:hidden; margin:8px 0 6px; }
    .acct-bar span{ display:block; height:100%; background:linear-gradient(90deg,#FFA500,#ff7a00); border-radius:99px; }
    .acct-bar-lbl{ display:flex; justify-content:space-between; font-size:12px; font-weight:600; color:#8a7a58; }
    .acct-perks-h{ font-size:11px; font-weight:800; text-transform:uppercase; letter-spacing:0.7px; color:#b8740a; margin-bottom:9px; }
    .acct-perk{ display:flex; align-items:center; gap:8px; font-size:13px; color:#5c5344; padding:3px 0; }
    @media(max-width:860px){ .acct-perk{ justify-content:center; } }
    .acct-grid{ display:grid; grid-template-columns:1fr 1fr; gap:20px; align-items:start; }
    @media(max-width:820px){ .acct-grid{ grid-template-columns:1fr; } }

    /* motion: pages and panels ease in, rows and buttons answer a press */
    @keyframes bnjIn{ from{ opacity:0; transform:translateY(16px); } to{ opacity:1; transform:none; } }
    @keyframes bnjFade{ from{ opacity:0; } to{ opacity:1; } }
    .sh-pg, .pg-in{ animation:bnjIn .5s cubic-bezier(.2,.75,.25,1) both; }
    .acctp-hero{ animation:bnjFade .6s ease both; }
    .acctp-char svg{ animation:bnjIn .7s .15s cubic-bezier(.2,.75,.25,1) both; }
    .acc-col > *{ animation:bnjIn .5s cubic-bezier(.2,.75,.25,1) both; }
    .acc-col > *:nth-child(2){ animation-delay:.05s; } .acc-col > *:nth-child(3){ animation-delay:.1s; }
    .acc-col > *:nth-child(4){ animation-delay:.15s; } .acc-col > *:nth-child(5){ animation-delay:.2s; } .acc-col > *:nth-child(6){ animation-delay:.25s; }
    .acc-link, .acctp-row, .acctp-menu button, .acctp-mmenu button{ transition:background-color .2s, transform .15s, box-shadow .2s; }
    .acc-link svg, .acctp-row svg, .acctp-mmenu svg{ transition:transform .2s; }
    /* only where there is a mouse: on a phone a tap leaves :hover stuck on */
    @media(hover:hover){
      .acc-link:hover, .acctp-row:hover{ box-shadow:0 6px 18px rgba(0,0,0,.06); }
      .acc-link:hover svg, .acctp-row:hover svg, .acctp-mmenu button:hover svg{ transform:translateX(4px); }
    }
    .acc-link:active, .acctp-row:active{ background-color:#f7f6f3 !important; }
    .acctp-mmenu button:active{ filter:brightness(.96); }
    .acc-link:active, .acctp-row:active, .acctp-menu button:active, .acctp-mmenu button:active{ transform:scale(.985); }
    .sq-btn, .sh-authbtn, .sh-google, .joy-btn{ transition:opacity .15s, transform .12s, background-color .2s; }
    .sq-btn:active:not(:disabled), .sh-authbtn:active:not(:disabled), .sh-google:active, .joy-btn:active:not(:disabled){ transform:scale(.97); }
    .addr-form, .dt-list, .addr, .rw, .ph{ animation:bnjIn .4s cubic-bezier(.2,.75,.25,1) both; }
    @media (prefers-reduced-motion: reduce){ .sh *, .sh-pg, .pg-in{ animation:none !important; transition:none !important; } }

    /* auth (sign up / log in) */
    .sh-authpage{ background:#fff; }
    .sh-footer-logo{ height:32px; width:auto; display:block; margin-bottom:14px; cursor:pointer; }
    @media(max-width:820px){ .sh-footer-logo{ height:64px; } }
    /* centred on the page, top to bottom, with the logo on top */
    .sh-auth{ max-width:420px; min-height:100vh; box-sizing:border-box; margin:0 auto; padding:40px 22px; text-align:center;
      display:flex; flex-direction:column; justify-content:center; }
    .sh-auth > *{ flex-shrink:0; }
    .sh-auth-logo{ height:50px; width:auto; margin:0 auto 26px; display:block; cursor:pointer; }
    @media(max-width:820px){ .sh-auth{ padding:32px 22px; } .sh-auth-logo{ height:64px; } }
    .sh-auth h1{ font-size:19px; font-weight:900; letter-spacing:-0.2px; text-transform:uppercase; margin:0 0 14px; transform:scaleY(1.12); }
    .sh-auth .sub{ color:#444; font-size:13.5px; line-height:1.55; margin:0 auto 26px; max-width:310px; }
    /* boxes with the label inside, like a printed form */
    .sh-auth .sh-field{ text-align:left; border:1px solid #d8d4cd; border-radius:2px; padding:7px 14px 5px; gap:1px; margin-bottom:12px; background:#fff; transition:border-color .15s; }
    .sh-auth .sh-field:focus-within{ border-color:#111; }
    .sh-auth .sh-field label{ text-transform:none; letter-spacing:0; font-weight:500; font-size:11.5px; color:#555; }
    .sh-auth .sh-field input, .sh-auth .sh-field select{ border:none; border-radius:0; padding:3px 0 4px; font-size:15px; background:transparent; }
    .sh-auth .sh-field input:focus{ border:none; }
    .sh-forgot{ display:block; margin:6px auto 22px; font-size:13px; }
    .sh-authbtn{ width:100%; border:none; background:#111; color:#fff; font-weight:800; font-size:14px; padding:17px; border-radius:2px; cursor:pointer; transition:opacity .15s; }
    .sh-authbtn:hover{ opacity:0.86; }
    .sh-authbtn:disabled{ opacity:0.5; cursor:default; }
    .sh-google{ width:100%; border:1px solid #111; background:#fff; color:#111; font-weight:700; font-size:14px; padding:15px; border-radius:2px; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:10px; font-family:inherit; }
    .sh-google:hover{ background:#f6f5f2; }
    .sh-or{ display:flex; align-items:center; gap:12px; color:#9a948b; font-size:12px; margin:18px 0; }
    .sh-or::before,.sh-or::after{ content:''; flex:1; height:1px; background:#e6e2db; }
    .sh-toggle-link{ background:none; border:none; color:#111; font-weight:700; cursor:pointer; text-decoration:underline; font-family:inherit; font-size:13.5px; padding:0; }
    .sh-err{ color:#E24B4A; font-size:13px; margin:0 0 12px; font-weight:600; }
    .sh-info{ color:#1D9E75; font-size:13px; margin:0 0 12px; font-weight:600; }
    .sh-spin{ width:34px; height:34px; border:3px solid #f0e6d2; border-top-color:#FFA500; border-radius:50%; animation:shSpin .8s linear infinite; margin:60px auto; }
    .sh-empty{ text-align:center; padding:64px 0; color:#9a9186; }

    /* ── Checkout (Gymshark-style full page) ───────────────────────── */
    .sh-checkoutpage{ background:#fff; }
    .co{ min-height:100vh; background:#fff; color:#111; }
    .co-top{ border-bottom:1px solid #ececec; padding:20px 0; display:flex; justify-content:center; }
    .co-top img{ height:30px; width:auto; cursor:pointer; }
    @media(max-width:820px){ .co-top img{ height:50px; } }
    .co-body{ display:grid; grid-template-columns:1fr 1fr; align-items:stretch; min-height:calc(100vh - 75px); }
    /* left = form, pinned toward the centre gutter */
    .co-left{ display:flex; justify-content:flex-end; }
    .co-left-in{ width:100%; max-width:560px; padding:44px 56px 80px; }
    /* right = grey order summary, pinned toward the centre gutter */
    .co-right{ background:#f4f3f1; border-left:1px solid #ececec; display:flex; justify-content:flex-start; }
    .co-right-in{ width:100%; max-width:480px; padding:44px 56px 80px; position:sticky; top:0; align-self:flex-start; }
    .co-sec{ margin-bottom:26px; }
    .co-h{ font-size:16px; font-weight:800; letter-spacing:-0.2px; margin:0 0 14px; }
    .co-field{ margin-bottom:12px; }
    .co-field input, .co-field select{ width:100%; box-sizing:border-box; border:1px solid #cfcbc4; border-radius:8px; padding:14px 14px; font-size:14px; font-family:inherit; background:#fff; color:#111; outline:none; transition:border-color .15s, box-shadow .15s; }
    /* the browser's autofill colour made filled boxes look locked: keep them white */
    .co-field input:-webkit-autofill, .sh-auth .sh-field input:-webkit-autofill, .sh-field input:-webkit-autofill{ -webkit-box-shadow:0 0 0 60px #fff inset; -webkit-text-fill-color:#111; caret-color:#111; }
    .co-filled{ display:flex; align-items:flex-start; justify-content:space-between; gap:12px; border:1px solid #cfcbc4; border-radius:8px; padding:14px; margin-bottom:12px; background:#fff; animation:bnjIn .35s both; }
    .co-filled b{ display:block; font-size:14px; color:#111; margin-bottom:3px; }
    .co-filled span{ display:block; font-size:13px; color:#666; line-height:1.55; }
    .co-filled button{ background:none; border:none; padding:0; font:inherit; font-size:13px; font-weight:700; color:#111; text-decoration:underline; cursor:pointer; }
    .co-hint{ font-size:11.5px; color:#8a8278; margin:-4px 0 10px 2px; }
    .co-field input:focus, .co-field select:focus{ border-color:#111; box-shadow:0 0 0 1px #111; }
    .co-field input::placeholder{ color:#a09a90; }
    .sh input:placeholder-shown{ text-overflow:ellipsis; }
    /* an unfilled required field — a soft amber hint, not an error */
    .co-field input.co-req, .co-field select.co-req{ border-color:#e8c98f; background:#fffdf7; }
    .co-field input.bad, .co-field select.bad{ border-color:#D93025; background:#fff8f7; box-shadow:0 0 0 1px #D93025; }
    .co-hrow{ display:flex; justify-content:space-between; align-items:baseline; }
    .co-signin{ background:none; border:none; padding:0; font:inherit; font-size:13.5px; color:#111; text-decoration:underline; cursor:pointer; }
    .co-sub{ font-size:13px; font-weight:700; color:#555; margin:6px 0 10px; }
    .co-lbl{ display:block; font-size:12px; color:#777; margin:0 0 5px 2px; }
    .co-pick{ display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:14px; border-radius:10px; }
    .co-pick.bad{ box-shadow:0 0 0 2px #fff, 0 0 0 3.5px #D93025; }
    .co-opt{ display:flex; align-items:center; gap:10px; text-align:left; border:1.5px solid #ddd; border-radius:8px; background:#fff; padding:13px 14px; cursor:pointer; font:inherit; color:#111; }
    .co-opt .dot{ width:16px; height:16px; border-radius:50%; border:1.5px solid #bbb; flex-shrink:0; box-sizing:border-box; }
    .co-opt.on{ border-color:#111; }
    .co-opt.on .dot{ border:5px solid #111; }
    .co-opt .txt{ display:flex; flex-direction:column; flex:1; min-width:0; }
    .co-opt b{ font-size:14px; }
    .co-opt small{ font-size:11.5px; color:#888; }
    .co-opt .free{ font-size:11.5px; font-weight:800; color:#1D9E75; }
    .co-gift{ display:flex; align-items:center; gap:10px; border:1.5px solid #ddd; border-radius:8px; padding:14px 15px; cursor:pointer; font-size:14px; font-weight:600; }
    .co-gift.on{ border-color:#111; }
    .co-gift input{ width:17px; height:17px; accent-color:#C64F2D; margin:0; }
    .co-gift svg{ color:#C64F2D; }
    .co-gift em{ margin-left:auto; font-style:normal; font-size:13px; color:#888; font-weight:600; }
    .co-note{ width:100%; box-sizing:border-box; margin-top:10px; border:1px solid #cfcbc4; border-radius:8px; padding:12px 14px; font:inherit; font-size:13.5px; resize:vertical; outline:none; }
    .co-note:focus{ border-color:#111; box-shadow:0 0 0 1px #111; }
    .co-paybox{ border-radius:10px; }
    .co-paybox.bad{ box-shadow:0 0 0 2px #fff, 0 0 0 3.5px #D93025; }
    .co-pay.wait{ opacity:0.55; }
    .co-check{ display:flex; align-items:center; gap:10px; font-size:13.5px; color:#333; cursor:pointer; margin-top:2px; }
    .co-check input{ width:17px; height:17px; accent-color:#111; margin:0; }
    .co-bank{ margin-top:10px; border-radius:12px; overflow:hidden; border:1px solid #e6e0d6; background:#fff; }
    .co-bank-top{ display:flex; align-items:center; gap:12px; padding:14px 16px; background:#1d1a16; color:#fff; }
    .co-bank-mark{ background:#D7272F; color:#fff; font-weight:900; font-size:12px; letter-spacing:.4px; padding:6px 8px; border-radius:6px; }
    .co-bank-k{ font-size:11px; font-weight:600; letter-spacing:.6px; text-transform:uppercase; opacity:.65; }
    .co-bank-name{ font-size:15px; font-weight:800; letter-spacing:.3px; }
    .co-bank-acc{ display:flex; align-items:center; justify-content:space-between; gap:12px; padding:16px; border-bottom:1px solid #efe9df; }
    .co-bank-acc .co-bank-k{ color:#8a8278; opacity:1; }
    .co-bank-no{ font-size:20px; font-weight:800; letter-spacing:1px; color:#111; font-variant-numeric:tabular-nums; margin-top:2px; }
    .co-copy{ display:inline-flex; align-items:center; gap:6px; border:1.5px solid #111; background:#111; color:#fff; border-radius:99px; padding:9px 18px; font:inherit; font-size:13px; font-weight:700; cursor:pointer; transition:background .15s, border-color .15s; flex-shrink:0; }
    .co-copy:hover{ background:#C64F2D; border-color:#C64F2D; }
    .co-copy.done{ background:#1D9E75; border-color:#1D9E75; }
    .co-bank-amt{ display:flex; justify-content:space-between; align-items:center; padding:12px 16px; font-size:13.5px; color:#6b645d; background:#faf8f4; }
    .co-bank-amt b{ color:#111; font-size:15px; }
    @media(max-width:520px){ .co-pick, .co-two{ grid-template-columns:1fr; } }
    .co-two{ display:grid; grid-template-columns:1fr 1fr; gap:12px; }
    .co-two .co-field{ margin-bottom:0; }
    .co-pay{ width:100%; border:none; background:#111; color:#fff; font-weight:800; font-size:15px; letter-spacing:0.3px; padding:18px; border-radius:99px; cursor:pointer; margin-top:8px; transition:opacity .15s; }
    .co-pay:hover{ opacity:0.9; }
    .co-pay:disabled{ opacity:0.45; cursor:default; }
    /* summary items */
    .co-sumhead{ display:flex; justify-content:space-between; align-items:center; margin-bottom:18px; }
    .co-editcart{ display:inline-flex; align-items:center; gap:5px; background:none; border:none; color:#8a6a2a; font-weight:700; font-size:13px; cursor:pointer; font-family:inherit; text-decoration:underline; padding:0; }
    .co-editcart:hover{ color:#5f4914; }
    .co-item{ display:flex; align-items:center; gap:14px; margin-bottom:18px; }
    .co-item .th{ position:relative; flex-shrink:0; }
    .co-item .qb{ position:absolute; top:-8px; right:-8px; min-width:20px; height:20px; padding:0 5px; box-sizing:border-box; background:#5c5750; color:#fff; border-radius:99px; font-size:11px; font-weight:700; display:flex; align-items:center; justify-content:center; }
    .co-remove{ margin-top:8px; display:inline-flex; align-items:center; gap:5px; background:none; border:none; color:#a3948a; font-size:12.5px; cursor:pointer; font-family:inherit; padding:0; }
    .co-remove:hover{ color:#E24B4A; }
    .co-coupon{ display:flex; gap:8px; margin:6px 0 18px; }
    .co-saved{ display:flex; gap:8px; flex-wrap:wrap; margin-bottom:12px; }
    .co-saved button{ display:flex; flex-direction:column; align-items:flex-start; gap:2px; text-align:left; max-width:240px; border:1px solid #d9d3c8; background:#fff; border-radius:10px; padding:9px 12px; cursor:pointer; font-family:inherit; font-size:12.5px; }
    .co-saved button b{ font-size:12px; }
    .co-saved button span{ color:#8a8278; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:100%; }
    .co-saved button.on{ border-color:#111; box-shadow:0 0 0 1px #111; }
    .co-joy{ border:1px solid #f0d9a8; background:#fffaf0; border-radius:10px; padding:12px 14px; margin:-6px 0 18px; font-size:13px; }
    .co-joy-h{ font-size:11.5px; font-weight:800; letter-spacing:.5px; text-transform:uppercase; color:#b8740a; margin-bottom:8px; }
    .co-joy-v{ display:flex; align-items:center; gap:9px; padding:6px 0; cursor:pointer; }
    .co-joy-v input{ width:16px; height:16px; accent-color:#FFA500; }
    .co-joy-v span{ color:#8a8278; font-size:12px; margin-left:auto; }
    .co-joy-v.off{ opacity:.5; cursor:default; }
    .co-joy-note{ font-size:12px; color:#b8740a; margin-top:6px; }
    .co-joy-join button{ background:none; border:none; padding:0; color:#b8740a; font-weight:700; text-decoration:underline; cursor:pointer; font-family:inherit; font-size:13px; }
    .co-coupon input{ flex:1; min-width:0; border:1px solid #cfcbc4; border-radius:8px; padding:13px 13px; font-size:13.5px; font-family:inherit; background:#fff; outline:none; }
    .co-coupon input:focus{ border-color:#111; }
    .co-coupon button{ border:1px solid #bdb8b0; background:#eceae6; color:#555; font-weight:700; font-size:12.5px; letter-spacing:0.4px; padding:0 18px; border-radius:8px; cursor:pointer; font-family:inherit; }
    .co-coupon button:disabled{ opacity:0.5; cursor:default; }
    .co-row{ display:flex; justify-content:space-between; align-items:center; font-size:14px; color:#5b564f; padding:7px 0; }
    .co-tot{ display:flex; justify-content:space-between; align-items:flex-end; font-size:20px; font-weight:800; color:#111; border-top:1px solid #e2ded6; margin-top:12px; padding-top:16px; }
    .co-tot .usd{ font-size:12px; font-weight:700; color:#8a847b; margin-right:6px; }
    @media(max-width:900px){
      .co-body{ grid-template-columns:minmax(0,1fr); min-height:0; }
      .co-left{ order:2; justify-content:center; }
      .co-right{ order:1; border-left:none; border-bottom:1px solid #ececec; justify-content:center; }
      .co-left-in, .co-right-in{ max-width:560px; padding:28px 20px 40px; position:static; }
    }

    /* ── Order placed ──────────────────────────────────────────────── */
    .od-page{ flex:1; background:#FAF6EE; color:#3D1414; padding:64px 24px 80px; }
    .od-wrap{ max-width:1080px; margin:0 auto; display:grid; grid-template-columns:minmax(0,1fr) minmax(0,440px); column-gap:72px; align-items:start; }
    .od-main, .od-card{ animation:ocIn .35s ease-out both; }
    .od-heart{ display:block; width:96px; height:auto; margin:0 0 22px -3px; }
    .od-title{ margin:0; font-size:clamp(34px, 4.4vw, 52px); font-weight:800; line-height:1.08; letter-spacing:-0.03em; color:#7E3434; text-wrap:balance; }
    .od-sub{ margin:16px 0 0; max-width:46ch; font-size:16px; line-height:1.65; color:#5f4540; overflow-wrap:anywhere; }
    .od-sub b, .od-steps b{ color:#3D1414; font-weight:600; }
    .od-h2{ margin:40px 0 18px; font-size:17px; font-weight:700; }
    .od-steps{ list-style:none; margin:0; padding:0; }
    .od-steps li{ position:relative; display:flex; gap:16px; padding-bottom:24px; }
    .od-steps li:last-child{ padding-bottom:0; }
    .od-steps li:not(:last-child)::before{ content:''; position:absolute; left:15px; top:32px; bottom:0; width:2px; background:#ecdccb; }
    .od-steps li.done:not(:last-child)::before{ background:#A94A4A; }
    .od-dot{ flex:none; width:32px; height:32px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-size:14px; font-weight:700; background:#f3e6d6; color:#7E3434; }
    .od-steps .done .od-dot{ background:#A94A4A; color:#FFF1DA; }
    .od-steps .now .od-dot{ background:#FAF6EE; box-shadow:inset 0 0 0 2px #A94A4A; }
    .od-steps li > div{ display:grid; gap:2px; padding-top:4px; font-size:15px; line-height:1.55; }
    .od-steps li > div > span{ font-size:14.5px; color:#5f4540; }
    .od-bank{ margin-top:28px; display:flex; align-items:center; justify-content:space-between; gap:16px; background:#FFF1DA; border-radius:16px; padding:16px 16px 16px 20px; }
    .od-bank > div{ display:grid; gap:2px; min-width:0; }
    .od-bank span{ font-size:13px; color:#7E3434; }
    .od-bank b{ font-size:20px; font-weight:700; letter-spacing:.02em; font-variant-numeric:tabular-nums; }
    .od-bank button{ flex:none; min-width:116px; min-height:44px; border:none; border-radius:99px; background:#7E3434; color:#FFF1DA; font-size:14px; font-weight:600; padding:0 18px; cursor:pointer; }
    .od-bank button:hover{ background:#6a2a2a; }
    .od-btns{ display:flex; flex-wrap:wrap; gap:12px; margin-top:32px; }
    .od-btn{ display:inline-flex; align-items:center; justify-content:center; gap:9px; min-height:50px; padding:0 28px; border-radius:99px; border:2px solid #A94A4A; background:#A94A4A; color:#fff; font-size:15px; font-weight:700; cursor:pointer; transition:background .15s, color .15s; }
    .od-btn:hover{ background:#7E3434; border-color:#7E3434; }
    .od-btn.line{ background:transparent; color:#7E3434; border-color:#dcc3b4; }
    .od-btn.line:hover{ background:#FFF1DA; }
    .od-page button:focus-visible, .od-page a:focus-visible{ outline:3px solid #F08C84; outline-offset:2px; }
    .od-card{ background:#fff; border-radius:24px; padding:26px 28px; }
    .od-top{ display:flex; align-items:center; justify-content:space-between; gap:12px; padding-bottom:20px; }
    .od-top > div{ display:grid; }
    .od-top div span, .od-facts dt{ font-size:13px; color:#80635c; }
    .od-top b{ font-size:18px; font-weight:700; }
    .od-chip{ font-size:12.5px; font-weight:600; padding:6px 12px; border-radius:99px; background:#e6f4ea; color:#1c6b3a; white-space:nowrap; }
    .od-chip.wait{ background:#FFE16B; color:#3D1414; }
    .od-lines{ display:grid; gap:14px; padding-bottom:20px; }
    .od-line{ display:grid; grid-template-columns:76px 1fr auto; align-items:center; gap:16px; font-size:14.5px; }
    .od-line > div:not(.od-pic){ display:grid; gap:2px; min-width:0; }
    .od-line b{ font-weight:600; line-height:1.4; overflow-wrap:anywhere; }
    .od-line > div > span{ font-size:13.5px; color:#80635c; }
    .od-pic{ width:76px; height:76px; border-radius:14px; background:#FAF6EE; padding:7px; object-fit:contain; }
    .od-pic.wrap{ display:flex; align-items:center; justify-content:center; color:#A94A4A; }
    .od-price{ font-weight:600; white-space:nowrap; }
    .od-sums{ display:grid; gap:9px; padding:18px 0; border-top:1px solid #f0e6da; font-size:14.5px; font-variant-numeric:tabular-nums; }
    .od-sums > div{ display:flex; justify-content:space-between; gap:12px; color:#5f4540; }
    .od-sums .od-total{ align-items:baseline; font-size:16px; font-weight:700; color:#3D1414; }
    .od-total span:last-child{ font-size:24px; font-weight:800; letter-spacing:-0.02em; color:#7E3434; }
    .od-facts{ margin:0; padding-top:18px; border-top:1px solid #f0e6da; display:grid; grid-template-columns:1fr 1fr; gap:20px; }
    .od-facts dd{ margin:3px 0 0; font-size:14px; font-weight:500; line-height:1.5; overflow-wrap:anywhere; }
    .od-help{ grid-column:1 / -1; margin:48px 0 0; font-size:14px; color:#80635c; }
    .od-help a{ color:#7E3434 !important; font-weight:600; text-underline-offset:3px; }
    @media(max-width:900px){
      .od-page{ padding:32px 18px 56px; }
      .od-wrap{ grid-template-columns:minmax(0,1fr); row-gap:32px; }
      .od-heart{ width:76px; margin-bottom:16px; }
      .od-card{ padding:22px 20px; border-radius:20px; }
      .od-help{ margin-top:0; }
      .od-btn{ flex:1 1 100%; }
    }
    @media(prefers-reduced-motion:reduce){ .od-main, .od-card{ animation:none; } }

    /* ── Slip upload ─────────────────────────────── */
    .oc-page{ min-height:calc(100vh - 140px); display:flex; align-items:center; justify-content:center; padding:36px 18px; background:#f8f7f4; }
    .oc-card{ width:100%; max-width:480px; background:#fff; border:1px solid #ebe7e0; border-radius:16px; padding:36px 32px 28px; text-align:center;
      box-shadow:0 10px 30px -18px rgba(60,40,10,0.25); animation:ocIn .35s ease-out both; }
    .oc-icon{ width:64px; height:64px; margin:0 auto 18px; border-radius:50%; display:flex; align-items:center; justify-content:center;
      background:#dcfce7; color:#16a34a; }
    .oc-icon.wait{ background:#fdf3e2; color:#c2780a; }
    .oc-icon.bad{ background:#fdecec; color:#c62828; }
    .oc-title{ margin:0 0 8px; font-size:24px; font-weight:800; letter-spacing:-0.3px; color:#16a34a; }
    .oc-title.wait{ color:#c2780a; }
    .oc-title.bad{ color:#c62828; }
    .oc-sub{ margin:0 0 22px; font-size:14.5px; line-height:1.6; color:#6b6560; }
    .oc-detail{ background:#f6f5f3; border-radius:12px; padding:16px 18px; text-align:left; }
    .oc-row{ display:flex; justify-content:space-between; align-items:center; gap:12px; font-size:14px; }
    .oc-row + .oc-row{ margin-top:12px; }
    .oc-row > span:first-child{ color:#77706a; }
    .oc-row > b{ font-weight:600; color:#1a1206; text-align:right; }
    .oc-amt{ padding-bottom:12px; border-bottom:1px solid #e6e2dc; }
    .oc-amt > b{ font-size:17px; font-weight:700; }
    .oc-pill{ font-family:ui-monospace,Menlo,monospace; font-size:12.5px; font-weight:700; color:#1a1206; background:#fff; border:1px solid #dcd7cf; border-radius:7px; padding:3px 8px; }
    .oc-status{ font-size:12px; font-weight:700; padding:4px 10px; border-radius:99px; color:#b8740a; background:#fdf3e2; }
    .oc-status.ok{ color:#16a34a; background:#dcfce7; }
    .oc-sent{ margin-top:14px; background:#eef5ff; color:#4b5563; border-radius:10px; padding:11px 14px; font-size:13px;
      display:flex; align-items:center; justify-content:center; gap:8px; flex-wrap:wrap; }
    .oc-sent b{ color:#1a1206; font-weight:600; word-break:break-all; }
    .oc-reason{ margin:-6px 0 16px; background:#fdecec; color:#8a1f1f; border-radius:10px; padding:11px 14px; font-size:13.5px; text-align:left; }
    .oc-btn, .oc-btn2{ width:100%; display:flex; align-items:center; justify-content:center; gap:9px; font-family:inherit; font-weight:700;
      font-size:15px; padding:13px; border-radius:10px; cursor:pointer; transition:background .15s, opacity .15s; }
    .oc-btn{ margin-top:22px; border:none; background:#0b0b14; color:#fff; }
    .oc-btn:hover{ background:#24242e; }
    .oc-btn:disabled{ opacity:.4; cursor:not-allowed; }
    .oc-btn2{ margin-top:10px; border:1px solid #dcd7cf; background:#fff; color:#1a1206; }
    .oc-btn2:hover{ background:#f6f5f3; }
    .oc-help{ margin-top:22px; font-size:12.5px; color:#8a8278; }
    .oc-drop{ margin-top:16px; display:flex; align-items:center; justify-content:center; gap:9px; border:1.5px dashed #cfc8bd; border-radius:12px;
      padding:18px 14px; font-size:14px; color:#5b544c; cursor:pointer; background:#fcfbf9; }
    .oc-drop.on{ border-color:#16a34a; background:#f0fdf4; color:#166534; }
    .oc-err{ margin-top:10px; color:#c62828; font-size:13px; }
    @keyframes ocIn{ from{ opacity:0; transform:translateY(10px); } to{ opacity:1; transform:none; } }
    @media(max-width:560px){ .oc-card{ padding:30px 20px 24px; } .oc-title{ font-size:22px; } }
    @media(prefers-reduced-motion:reduce){ .oc-card{ animation:none; } }
  `}</style>
}
