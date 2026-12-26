// What the shop tells the server about a visit — the other half of
// server/routes/visits.js, which explains what is kept and why.
//
// In short: a page opened, a toy looked at, something added to the cart, a
// search, a checkout, an order, how long the first page took to load, and
// anything that broke. Nothing about who the visitor is: the ids below are
// random strings made up in this browser.
//
// Notes are gathered for a couple of seconds and sent together, and whatever
// is still waiting when the visitor leaves goes with sendBeacon, which the
// browser delivers even as the tab closes. None of it can slow the shop down
// or break it: every failure here is swallowed.

import { supabase } from './supabase'

const VISITOR_KEY = 'bnj_vid'
const SESSION_KEY = 'bnj_sid'
const CART_TOKEN_KEY = 'bnj_cart_token'
const PREVIEW_KEY = 'bnj_shop_preview'
const STAFF_KEY = 'bnj_staff'
const SESSION_GAP = 30 * 60 * 1000   // half an hour of quiet starts a new visit

const randomId = () => {
  try {
    const a = new Uint8Array(12); crypto.getRandomValues(a)
    return Array.from(a, b => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return (Date.now().toString(36) + Math.random().toString(36).slice(2)).slice(0, 24)
  }
}

const store = {
  get: k => { try { return localStorage.getItem(k) } catch { return null } },
  set: (k, v) => { try { localStorage.setItem(k, v) } catch {} },
  del: k => { try { localStorage.removeItem(k) } catch {} },
}

// A browser being driven by a test script is not a visitor.
function counting() {
  if (typeof window === 'undefined') return false
  if (navigator.webdriver) return false
  return true
}

// Staff looking at the shop are marked as such and never counted: those with the
// preview switch on, and any browser the back office has been open in, signed in
// or not.
const isStaff = () => store.get(PREVIEW_KEY) === '1' || !!store.get(STAFF_KEY)

function visitorId() {
  let v = store.get(VISITOR_KEY)
  if (!v || !/^[a-z0-9]{8,40}$/i.test(v)) { v = randomId(); store.set(VISITOR_KEY, v) }
  return v
}

// { id, last, fresh } — fresh means this note opens a new visit, which is when
// we say where the visitor came from.
function session() {
  const now = Date.now()
  let s = null
  try { s = JSON.parse(store.get(SESSION_KEY)) } catch {}
  const fresh = !s || !s.id || now - (s.last || 0) > SESSION_GAP
  if (fresh) s = { id: randomId() }
  s.last = now
  store.set(SESSION_KEY, JSON.stringify({ id: s.id, last: s.last }))
  return { id: s.id, fresh }
}

// The cart's own id, so the server can tell one shopper's cart from another's
// and know when it became an order. A new one is made after each order.
export function cartToken() {
  let t = store.get(CART_TOKEN_KEY)
  if (!t || !/^[a-z0-9]{8,40}$/i.test(t)) { t = randomId(); store.set(CART_TOKEN_KEY, t) }
  return t
}

// Instagram, Facebook and TikTok open links inside their own apps and usually
// send no referrer at all; their apps do say who they are, though.
function appSource() {
  const ua = navigator.userAgent || ''
  if (/Instagram/i.test(ua)) return 'instagram'
  if (/FBAN|FBAV|FB_IAB|FBIOS/i.test(ua)) return 'facebook'
  if (/musical_ly|BytedanceWebview|TikTok/i.test(ua)) return 'tiktok'
  return ''
}

// ── sending ─────────────────────────────────────────────────────────────────
let queue = []
let timer = null

function payload() {
  const s = session()
  const body = { v: visitorId(), s: s.id, e: queue.slice(0, 20) }
  if (isStaff()) body.staff = true
  queue = queue.slice(20)
  return body
}

function flush() {
  clearTimeout(timer); timer = null
  if (!queue.length) return
  const body = payload()
  supabase.visits.send(body).catch(() => {})
  if (queue.length) timer = setTimeout(flush, 500)
}

// The tab is closing or going to the background: hand what is left to the
// browser to deliver on its own.
function flushNow() {
  sendCart(); sendWishlist()
  if (!queue.length) return
  clearTimeout(timer); timer = null
  while (queue.length) {
    const body = JSON.stringify(payload())
    let sent = false
    try { sent = navigator.sendBeacon?.('/api/visits', new Blob([body], { type: 'text/plain' })) } catch {}
    if (!sent) { try { fetch('/api/visits', { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }) } catch {} }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushNow)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushNow() })
}

function push(note) {
  if (!counting()) return
  queue.push(note)
  // What somebody wanted is worth more than a page view: it goes at once, so a
  // reload a moment later cannot lose it.
  if (note.t === 'add' || note.t === 'wish' || note.t === 'checkout') { clearTimeout(timer); timer = setTimeout(flush, 30); return }
  if (!timer) timer = setTimeout(flush, 2000)
}

// The first touch, key press or mouse movement of a page load says a person is
// there. Facebook, Instagram and the search engines open every link they are
// shown in a real browser of their own, and without this each of those counts
// as a visitor. (Scrolling is left out: a script can do that.)
const SIGNS = ['pointerdown', 'pointermove', 'touchstart', 'keydown', 'wheel']
export function watchForPerson() {
  if (!counting() || window.__bnjAlive) return
  window.__bnjAlive = true
  const seen = e => {
    if (!e.isTrusted) return
    SIGNS.forEach(n => window.removeEventListener(n, seen, true))
    push({ t: 'alive', p: window.location.pathname })
  }
  SIGNS.forEach(n => window.addEventListener(n, seen, { capture: true, passive: true }))
}

// The back office is open in this browser, so it is one of ours. The server is
// told once, which also takes out the visits this browser made before today.
export function markStaffBrowser() {
  if (!counting()) return
  const v = visitorId()
  if (store.get(STAFF_KEY) === v) return
  supabase.visits.send({ v, s: randomId(), staff: true, e: [{ t: 'staff' }] })
    .then(({ error }) => { if (!error) store.set(STAFF_KEY, v) }, () => {})
}

// ── what the shop calls ─────────────────────────────────────────────────────

// A page was opened. The first one of a visit also says where it came from.
export function trackView(path) {
  if (!counting()) return
  const s = session()
  const note = { t: 'view', p: path }
  if (s.fresh) {
    const q = new URLSearchParams(window.location.search)
    note.first = true
    note.ref = document.referrer || ''
    note.utm = q.get('utm_source') || q.get('src') || q.get('ref') || appSource()
  }
  push(note)
}

// Anything else: product, add, wish, search, checkout, purchase.
export function track(type, data = {}) {
  push({ t: type, p: window.location.pathname, ...data })
}

// The cart as it stands, a moment after it stops changing — or straight away if
// the visitor is leaving.
let cartTimer = null
let cartNote = null
let lastCart = ''
function sendCart() {
  clearTimeout(cartTimer)
  if (cartNote) { push(cartNote); cartNote = null }
}
export function syncCart(cart) {
  if (!counting()) return
  const items = (cart || []).map(i => ({ id: i.id, name: i.name, qty: i.qty, price: i.price }))
  const key = JSON.stringify(items)
  if (key === lastCart) return
  const first = lastCart === ''
  lastCart = key
  // The cart read back from storage on page load is not a change.
  if (first && !items.length) return
  clearTimeout(cartTimer)
  cartNote = { t: 'cart', cart: cartToken(), items }
  cartTimer = setTimeout(sendCart, first ? 0 : 1500)
}

// The wishlist as it stands. Sent on each visit too, which is what tells the
// back office that its shopper is still coming back.
let wishTimer = null
let wishNote = null
let lastWish = null
function sendWishlist() {
  clearTimeout(wishTimer)
  if (wishNote) { push(wishNote); wishNote = null }
}
export function syncWishlist(ids) {
  if (!counting()) return
  const items = (ids || []).slice(-100)
  const key = JSON.stringify(items)
  const first = lastWish === null
  if (key === lastWish) return
  lastWish = key
  if (first && !items.length) return
  clearTimeout(wishTimer)
  wishNote = { t: 'wishlist', items }
  wishTimer = setTimeout(sendWishlist, first ? 0 : 1500)
}

// An order went through: tie the cart to it, and start a fresh cart id.
export function trackPurchase(invoice, total) {
  sendCart()
  push({ t: 'purchase', cart: cartToken(), term: invoice, n: total })
  lastCart = JSON.stringify([])
  flush()
  store.del(CART_TOKEN_KEY)
}

export function trackCheckout() {
  push({ t: 'checkout', p: window.location.pathname, cart: cartToken() })
}

// ── how fast the first page was ─────────────────────────────────────────────
// Measured on real visitors' own phones and connections, which is what
// matters: how long until the page had finished loading, and how long until
// the biggest thing on it (usually the hero picture) was on screen.
let perfDone = false
export function measureSpeed() {
  if (perfDone || !counting() || typeof PerformanceObserver === 'undefined') return
  perfDone = true
  let lcp = null
  try {
    new PerformanceObserver(list => {
      const all = list.getEntries(); const last = all[all.length - 1]
      if (last) lcp = Math.round(last.startTime)
    }).observe({ type: 'largest-contentful-paint', buffered: true })
  } catch {}
  const path = window.location.pathname
  const send = () => {
    const nav = performance.getEntriesByType?.('navigation')?.[0]
    if (!nav || !(nav.loadEventEnd > 0)) return
    push({
      t: 'perf', p: path, n: Math.round(nav.loadEventEnd),
      m: { lcp, ttfb: Math.round(nav.responseStart), net: navigator.connection?.effectiveType || '' },
    })
  }
  const later = () => setTimeout(send, 3000)
  if (document.readyState === 'complete') later()
  else window.addEventListener('load', later, { once: true })
}

// ── something broke ─────────────────────────────────────────────────────────
// Sent straight away, not queued, because a crash may be the last thing this
// page does. At most a few per page load, and only errors from our own code:
// browser extensions and in-app browsers inject scripts that throw all the
// time, and those are not the shop's problems.
let errorsSent = 0
const seen = new Set()
export function reportError(kind, message, detail) {
  if (!counting() || errorsSent >= 5) return
  const msg = String(message || '').slice(0, 300)
  if (!msg || seen.has(kind + msg)) return
  seen.add(kind + msg); errorsSent++
  supabase.visits.error({
    kind, message: msg, page: window.location.pathname,
    detail: detail ? String(detail).slice(0, 1500) : null,
  }).catch(() => {})
}

const NOISE = /ResizeObserver loop|Script error\.?$|Non-Error promise rejection|Load failed|Failed to fetch|NetworkError|AbortError|cancelled|chrome-extension|moz-extension|safari-extension|webkit-masked-url/i

export function watchErrors() {
  if (typeof window === 'undefined' || window.__bnjWatching) return
  window.__bnjWatching = true
  window.addEventListener('error', e => {
    const file = e.filename || ''
    if (file && !file.startsWith(window.location.origin)) return
    const msg = e.message || String(e.error || '')
    if (!msg || NOISE.test(msg) || NOISE.test(file)) return
    reportError('script', msg, e.error?.stack || `${file}:${e.lineno}`)
  })
  window.addEventListener('unhandledrejection', e => {
    const r = e.reason
    const msg = r?.message || (typeof r === 'string' ? r : '')
    if (!msg || NOISE.test(msg) || NOISE.test(r?.stack || '')) return
    reportError('script', msg, r?.stack)
  })
}
