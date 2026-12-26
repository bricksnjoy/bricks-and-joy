import React, { useEffect, useState, useCallback, useRef, Suspense, lazy } from 'react'
import { supabase } from '../lib/supabase'
import { ShoppingBag } from 'lucide-react'
import {
  flyHeart,
  previewAllowed, num, effPrice, DEFAULT_SETTINGS, mergeSettings, isSoldOut, inStockFirst,
  ShopContext, Header, Footer, ShopStyles, CartDrawer, readCart, writeCart, readWish, writeWish, Logo,
} from './core'
import { Home, Listing, ProductPage, CartPage, CheckoutPage, OrderConfirmed, UploadSlipPage, AccountPage, Wishlist, LISTS, PolicyPage } from './pages'
import { ReviewLinkPage } from './reviews'
import { HelpPage, HelpPanel, HelpTour, HELP_CSS, helpStyle } from './Help'
import { POLICY_PAGES } from './policies'
import { trackView, track, syncCart, syncWishlist, measureSpeed, watchErrors, watchForPerson } from '../lib/visits'
// The 3D showroom and three.js load only when it is opened
const Showroom = lazy(() => import('./Showroom'))

const parseLoc = () => ({ path: (window.location.pathname.replace(/\/+$/, '') || '/'), search: window.location.search })

// The server sends the settings and the toys inside the page (server/routes/seo.js)
function sentWithPage() {
  try { return JSON.parse(document.getElementById('bnj-data').textContent) || {} } catch { return {} }
}
const SENT = sentWithPage()

// A phone connection drops for a moment all the time: ask again a few times
// before giving up. Only for a lost connection or a busy server.
async function keepAsking(ask) {
  for (const wait of [700, 2000, 4000, null]) {
    const r = await ask()
    const lost = r?.error && (r.error.code === 'NETWORK' || /^(429|5\d\d)$/.test(r.error.code || ''))
    if (!lost || wait == null) return r
    await new Promise(ok => setTimeout(ok, wait))
  }
}

function NoConnection() {
  return (
    <div className="boot">
      <img src="/crema-heart.svg?v=2" alt="Bricks & Joy" width="72" height="72" />
      <div>
        <b style={{ display: 'block', fontSize: 19, marginBottom: 6 }}>We can’t reach the shop</b>
        Your internet connection may be weak. Please try again.
      </div>
      <button onClick={() => window.location.reload()} style={{ background: '#a84a4a', color: '#fff', border: 'none', borderRadius: 99, padding: '12px 26px', font: 'inherit', fontWeight: 600, cursor: 'pointer' }}>Try again</button>
    </div>
  )
}

export default function Shop() {
  const [loc, setLoc] = useState(parseLoc)
  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [needsSetup, setNeedsSetup] = useState(false)
  const [user, setUser] = useState(null)
  const [cart, setCart] = useState(readCart)
  const [giftWrap, setGiftWrap] = useState(false)
  // What the wrapping should look like, in the shopper's own words. Kept beside
  // giftWrap rather than inside it so ticking the box and describing the paper
  // are one decision followed by another, not one field doing both jobs.
  const [giftNote, setGiftNote] = useState('')
  const [shipIdx, setShipIdx] = useState(0)
  const [cartOpen, setCartOpen] = useState(false)
  const [wishlist, setWishlist] = useState(readWish)
  const [lastOrder, setLastOrder] = useState(null)
  const [help, setHelp] = useState(null)   // 'panel' | 'tour' while it is open
  const [settings, setSettings] = useState(() => SENT.settings ? mergeSettings(SENT.settings) : DEFAULT_SETTINGS)
  const [settingsLoaded, setSettingsLoaded] = useState(!!SENT.settings)
  const [lost, setLost] = useState(false)   // the shop could not be reached
  const firstProducts = useRef(null)
  const productsQuery = () => keepAsking(() => supabase.from('shop_products').select('*').order('created_at', { ascending: false }))
  const [authReady, setAuthReady] = useState(false)
  const preview = previewAllowed()
  const gated = !settings.live && !preview

  // routing
  // A new page starts at its top straight away. The site scrolls smoothly
  // (index.html), which is right within a page but not between pages: gliding
  // up from the bottom of the last one also ran past the end of a long list
  // and made it load everything at once.
  const navigate = useCallback(to => {
    window.history.pushState({}, '', to); setLoc(parseLoc())
    const html = document.documentElement, was = html.style.scrollBehavior
    // Smooth scrolling stays off until the jump has landed: the browser carries
    // it out on a later frame, under whatever the setting is by then
    // (reading a layout value makes the browser take the new setting now —
    // without it, Chrome still scrolls smoothly under the old one)
    html.style.scrollBehavior = 'auto'; void html.offsetHeight; window.scrollTo(0, 0)
    requestAnimationFrame(() => requestAnimationFrame(() => { html.style.scrollBehavior = was }))
  }, [])
  // A friend's Joy Club invite (/?ref=CODE) is kept until this shopper joins
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get('ref')
    if (ref && /^[A-Z0-9]{5,12}$/i.test(ref)) { try { localStorage.setItem('bnj_ref', ref.toUpperCase()) } catch { /* fine */ } }
  }, [])
  useEffect(() => {
    const on = () => setLoc(parseLoc())
    window.addEventListener('popstate', on)
    return () => window.removeEventListener('popstate', on)
  }, [])

  // load editable site settings first (decides live vs. coming-soon). The
  // products are asked for at the same moment rather than after, which saved a
  // whole round trip to the server on a phone's first visit.
  // Usually both came with the page and there is nothing to ask for.
  useEffect(() => {
    if (!firstProducts.current) firstProducts.current = SENT.products ? Promise.resolve({ data: SENT.products, error: null }) : productsQuery()
    if (SENT.settings) return
    keepAsking(() => supabase.from('site_settings').select('data').eq('id', 1).single())
      .then(({ data, error }) => {
        // Not knowing is not the same as "coming soon"
        if (error || !data) setLost(true)
        else setSettings(mergeSettings(data.data))
      })
      .catch(() => setLost(true))
      .finally(() => setSettingsLoaded(true))
  }, [])
  // The connection came back: carry on without being asked
  useEffect(() => {
    if (!lost) return
    const again = () => window.location.reload()
    window.addEventListener('online', again)
    return () => window.removeEventListener('online', again)
  }, [lost])

  // products + auth (only once we know the site is visible to this viewer)
  useEffect(() => {
    if (!settingsLoaded || gated) { if (settingsLoaded) setLoading(false); return }
    load()
    supabase.auth.getUser().then(({ data }) => { setUser(data?.user || null); setAuthReady(true) })
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => { setUser(s?.user || null); setAuthReady(true) })
    return () => sub?.subscription?.unsubscribe()
  }, [settingsLoaded, gated])

  useEffect(() => { writeCart(cart) }, [cart])

  // Website traffic (back office → Website Traffic). A note for each page
  // opened and each toy looked at; the cart is kept in step so abandoned carts
  // can be seen. See src/lib/visits.js for what is sent.
  useEffect(() => { watchErrors(); measureSpeed(); watchForPerson() }, [])
  useEffect(() => { trackView(loc.path) }, [loc.path, loc.search])
  useEffect(() => {
    const m = loc.path.match(/^\/product\/([0-9a-f-]{36})$/i)
    if (m) track('product', { id: m[1] })
  }, [loc.path])
  useEffect(() => { syncCart(cart) }, [cart])
  useEffect(() => { writeWish(wishlist); syncWishlist(wishlist) }, [wishlist])
  // Saving a toy sends a heart from the button up to the wishlist icon, so
  // it is plain where it went
  const wishRef = useRef(wishlist); wishRef.current = wishlist
  const toggleWish = useCallback((id, ev) => {
    if (!wishRef.current.includes(id)) { flyHeart(ev?.currentTarget); track('wish', { id }) }
    setWishlist(w => w.includes(id) ? w.filter(x => x !== id) : [...w, id])
  }, [])

  async function load() {
    setLoading(true)
    // Sold-out toys are loaded too and shown as sold out (retired ones are
    // left out by the view); they sit after the toys that are on the shelf.
    const early = firstProducts.current; firstProducts.current = 'used'
    const { data, error } = await (early && early !== 'used' ? early : productsQuery())
    if (error) {
      if (/relation|does not exist|schema cache|permission/i.test(error.message)) setNeedsSetup(true)
      else if (!products.length) setLost(true)   // toys already on screen stay there
    } else {
      setNeedsSetup(false); setProducts(inStockFirst(data || []))
      // The cart lives in this browser, prices included, so it can be stale or
      // edited by hand. Bring every line back in line with the shop: today's
      // price and name, capped at what is on the shelf, dropped if it is gone.
      // (The server prices the order itself either way; this keeps what the
      // shopper sees — and the amount they are told to transfer — honest.)
      const live = new Map((data || []).map(p => [p.id, p]))
      setCart(c => c.flatMap(i => {
        const p = live.get(i.id)
        if (!p || isSoldOut(p)) return []
        const max = Math.max(1, Number(p.stock_qty) || 1)
        const qty = Math.max(1, Math.min(max, Math.floor(Number(i.qty)) || 1))
        return [{ ...i, name: p.name, price: effPrice(p), photo_url: p.photo_url, stock_qty: p.stock_qty, qty }]
      }))
    }
    setLoading(false)
  }

  // cart ops
  const addToCart = useCallback((p, qty = 1, opts = {}) => {
    if (isSoldOut(p)) return
    track('add', { id: p.id })
    setCart(c => {
      const ex = c.find(i => i.id === p.id)
      const max = Number(p.stock_qty) || 99
      if (ex) return c.map(i => i.id === p.id ? { ...i, qty: Math.min(max, i.qty + qty) } : i)
      return [...c, { id: p.id, name: p.name, price: effPrice(p), photo_url: p.photo_url, stock_qty: p.stock_qty, qty: Math.min(max, qty) }]
    })
    if (!opts.quiet) setCartOpen(true)   // pop the bag open on add, like a real store (the swipe view shows its own note)
  }, [])
  const setQty = useCallback((id, qty) => setCart(c => c.map(i => i.id === id ? { ...i, qty: Math.max(1, Math.min(Number(i.stock_qty) || 99, qty)) } : i)), [])
  const removeItem = useCallback(id => setCart(c => c.filter(i => i.id !== id)), [])
  const clearCart = useCallback(() => { setCart([]); writeCart([]); setGiftWrap(false); setGiftNote(''); try { localStorage.removeItem('bnj_cart_note') } catch {} }, [])

  const signIn = useCallback(() => {
    supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin + '/account' } })
  }, [])
  const signOut = useCallback(() => supabase.auth.signOut(), [])

  const cartCount = cart.reduce((s, i) => s + i.qty, 0)
  const cartSubtotal = cart.reduce((s, i) => s + num(i.price) * i.qty, 0)

  // hold the first paint until we know whether the site is live (avoids a flash
  // of the shop before the "coming soon" gate, or vice-versa)
  if (!settingsLoaded) {
    return <div className="boot"><img src="/crema-heart.svg?v=2" alt="Bricks & Joy" width="72" height="72" /><div className="boot-bar"><i /></div><div className="boot-late"><span className="boot-slow" /></div></div>
  }

  // ── a review link staff sent to a customer: just the review, nothing around
  // it, and it works while the shop still says "coming soon"
  if (loc.path === '/review') {
    return (
      <div className="sh">
        <ShopStyles />
        <ReviewLinkPage token={new URLSearchParams(loc.search).get('t') || ''} />
      </div>
    )
  }

  if (lost) return <NoConnection />

  // ── coming soon gate (public, while building) ─────────────────────────────────
  if (gated) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center', fontFamily: "'Poppins',sans-serif", background: 'linear-gradient(160deg,#FFA500,#ff7a00)' }}>
        <style>{`@keyframes bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-10px)}}.cs-logo{width:min(380px,82vw);height:auto;display:block;margin:0 auto}@media(max-width:820px){.cs-logo{width:min(250px,64vw)}}`}</style>
        <div style={{ color: '#fff', maxWidth: 460 }}>
          <div style={{ fontSize: 60, marginBottom: 10, animation: 'bob 2s ease-in-out infinite' }}>🧸</div>
          <h1 style={{ margin: '0 0 18px', lineHeight: 0 }}><Logo className="cs-logo" /></h1>
          <p style={{ fontSize: 17, fontWeight: 600, margin: '0 0 6px' }}>Our online shop is opening soon ✨</p>
          <p style={{ fontSize: 14.5, opacity: 0.92, lineHeight: 1.6, margin: 0 }}>
            We're putting the finishing touches on something joyful. In the meantime, find us on Instagram to shop our toys, sets & gifts.
          </p>
          {settings.instagram && <a href={settings.instagram} target="_blank" rel="noreferrer" style={{ display: 'inline-block', marginTop: 20, background: '#fff', color: '#d97800', fontWeight: 800, padding: '11px 22px', borderRadius: 12, textDecoration: 'none' }}>Visit our Instagram</a>}
        </div>
      </div>
    )
  }

  // ── setup gate (owner only, until SQL is run) ─────────────────────────────────
  if (needsSetup) {
    return (
      <div style={{ fontFamily: "'Poppins',sans-serif", background: '#faf7f2', minHeight: '100vh', padding: 24 }}>
        <ShopStyles />
        <div style={{ maxWidth: 640, margin: '40px auto', background: '#fff', border: '1px solid #f0ebe3', borderRadius: 18, padding: '28px 26px' }}>
          <ShoppingBag size={30} color="#FFA500" />
          <h2 style={{ margin: '14px 0 8px', fontSize: 20 }}>Website setup needed</h2>
          <p style={{ color: '#667', fontSize: 14, lineHeight: 1.6, margin: 0 }}>
            Run the “PUBLIC WEBSITE / STOREFRONT” section from <code>supabase_schema.sql</code> in your Supabase SQL editor
            (it creates the <b>shop_products</b> view, reviews, coupons and the public order policies), then refresh.
          </p>
          <button onClick={load} style={{ marginTop: 20, background: 'linear-gradient(135deg,#FFA500,#ff8c00)', color: '#fff', border: 'none', borderRadius: 12, padding: '12px 22px', fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' }}>I've run it — refresh</button>
        </div>
      </div>
    )
  }

  // ── route ─────────────────────────────────────────────────────────────────────
  let Page = Home
  // Shop by age is gone; an old link or banner to it opens all the toys
  if (loc.path === '/products' || loc.path === '/shop-by-age' || LISTS[loc.path]) Page = Listing
  else if (loc.path.startsWith('/product/')) Page = ProductPage
  else if (loc.path === '/cart') Page = CartPage
  else if (loc.path === '/checkout') Page = CheckoutPage
  else if (loc.path === '/order-confirmed') Page = OrderConfirmed
  else if (loc.path === '/upload-slip') Page = UploadSlipPage
  else if (loc.path === '/wishlist') Page = Wishlist
  else if (loc.path === '/help') Page = HelpPage
  else if (loc.path === '/account' || loc.path.startsWith('/account/')) Page = AccountPage
  else if (POLICY_PAGES.some(pg => pg.path === loc.path)) Page = PolicyPage

  const ctx = {
    loc, navigate, products, loading, needsSetup, reload: load, settings,
    user, signIn, signOut,
    cart, cartCount, cartSubtotal, addToCart, setQty, removeItem, clearCart,
    giftWrap, setGiftWrap, giftNote, setGiftNote, shipIdx, setShipIdx, cartOpen, setCartOpen,
    wishlist, toggleWish, lastOrder, setLastOrder,
    openHelp: () => { const how = helpStyle(); if (how === 'page') return navigate('/help'); if (how === 'tour') window.scrollTo({ top: 0, behavior: 'instant' }); setHelp(how) },
  }

  // The account sign-up / log-in screen is a full-page takeover (no shop header
  // or footer) — like a dedicated auth page.
  if ((loc.path === '/account' || loc.path.startsWith('/account/')) && !user) {
    return (
      <ShopContext.Provider value={ctx}>
        <div className="sh sh-authpage">
          <ShopStyles />
          {authReady ? <AccountPage /> : <div className="sh-spin" />}
        </div>
      </ShopContext.Provider>
    )
  }

  // The 3D showroom fills the screen on its own
  if (preview && (loc.path === '/showroom' || loc.path === '/showroom/')) {
    return (
      <ShopContext.Provider value={ctx}>
        <div className="sh">
          <ShopStyles />
          <Suspense fallback={<div style={{ position: 'fixed', inset: 0, background: '#17110e', color: '#c9a77a', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, fontFamily: 'Poppins,sans-serif' }}>Opening the showroom…</div>}>
            <Showroom />
          </Suspense>
        </div>
      </ShopContext.Provider>
    )
  }

  // Checkout is a dedicated full-page flow (Gymshark-style) — no shop header,
  // footer or cart drawer around it.
  if (loc.path === '/checkout') {
    return (
      <ShopContext.Provider value={ctx}>
        <div className="sh sh-checkoutpage">
          <ShopStyles />
          <CheckoutPage />
        </div>
      </ShopContext.Provider>
    )
  }

  return (
    <ShopContext.Provider value={ctx}>
      <div className="sh">
        <ShopStyles />
        {settings.announcement && <div className="sh-announce">{settings.announcement}</div>}
        {!settings.live && preview && (
          <div style={{ background: '#b8740a', color: '#fff', textAlign: 'center', fontSize: 12.5, fontWeight: 600, padding: '6px 14px' }}>
            👀 Staff preview — the public still sees “coming soon”. Publish from the back office → Website tab.
          </div>
        )}
        <Header />
        <main className="sh-main">
          {/* a new page eases in; the account's own pages animate inside it, so
              moving between them doesn't reload the account */}
          <div key={loc.path.startsWith('/account') ? '/account' : loc.path} className="sh-pg"><Page /></div>
        </main>
        <Footer />
        <CartDrawer />
        <style>{HELP_CSS}</style>
        {help === 'panel' && <HelpPanel onClose={() => setHelp(null)} />}
        {help === 'tour' && <HelpTour onClose={() => setHelp(null)} />}
      </div>
    </ShopContext.Provider>
  )
}
