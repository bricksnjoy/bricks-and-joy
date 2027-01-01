import React, { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import {
  BANK, money, num, dropMissingCol, onSale, effPrice,
  useShop, usePageMeta, ProductImage, Stars, VideoEmbed, QtyStepper, Field, feeOrFree, Logo, readRecent, noteViewed, PayLogos,
  isSoldOut, inStockFirst, instagramOf, facebookOf, INSTAGRAM, FACEBOOK, HANDLE, BRAND, linkTo, pressable
} from './core'
import { printHtml } from '../lib/printWindow'
import { escapeHtml } from '../lib/escapeHtml'
import {
  ArrowLeft, Check, CheckCircle2, Clock, Download, Mail, MessageSquare, Upload, Gift, Truck, ShieldCheck, BatteryCharging, Boxes,
  Sparkles, ShoppingCart, Trash2, LogOut, Package, ChevronRight, Eye, EyeOff, Heart, Plus, SlidersHorizontal, X, Minus
} from 'lucide-react'
import { netOf, sumNet } from '../lib/money'
import { uploadImage, SLIP } from '../lib/uploadImage'
import { readSlip } from '../lib/slipOcr'
import CarReveal from './CarReveal'
import FindUs from './FindUs'
import Showcase, { Lineup } from './Showcase'
import { SALE_CAR, SaleTimer, saleEnd, saleLine, useSaleReload } from './saleSlide'
import { orderCategories } from '../lib/shopCategories'
import { makeMatcher } from '../lib/shopSearch'
import { track, trackCheckout, trackPurchase, reportError } from '../lib/visits'
import { POLICY_PAGES, policyText, PolicyBody, DEFAULT_BUSINESS } from './policies'
import ViewAs, { readViewAs } from './ViewAs'
import { JoinCard, ClaimPast, JoyPoints, JoyTier, OrdersPanel, AddressesPanel, DetailsPanel, SubPage, RewardsPage, PointsPage, OverviewPage, ReferPage, ACCOUNT_CSS, readTierPreview, setTierPreview, previewJoy, PreviewBar } from './account'
import { TierBrick, TIER_CSS, tierLook } from './tiers'
import { ProductReviews, HomeReviews, Stars as RvStars } from './reviews'

// Google "G" mark (inline so it works under the strict CSP)
function GoogleG() {
  return (
    <svg width="17" height="17" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}


function Loading() { return <div className="sh-wrap"><div className="sh-spin" /></div> }

// Customer loyalty tiers (points = MVR spent). Perks are cosmetic/marketing.
const ORDER_STATUS = {
  review: ['Under review', '#b8740a'], created: ['Order confirmed', '#6a1b9a'], pending: ['Pending', '#b8740a'],
  transit: ['On the way', '#1565c0'], delivered: ['Delivered', '#1D9E75'], cancelled: ['Cancelled', '#c62828'],
}

// ── Home ───────────────────────────────────────────────────────────────────────
// New arrivals: anything added to the shop in the last two months, newest first
export const NEW_DAYS = 61
export const isNew = p => p?.created_at && Date.now() - new Date(p.created_at).getTime() <= NEW_DAYS * 864e5

// Best sellers: 1 = the most sold. Unsold toys follow, top rated first.
const bestRank = p => (num(p.best_rank) > 0 ? num(p.best_rank) : Infinity)
export const byBest = (a, b) => bestRank(a) - bestRank(b) || num(b.avg_rating) - num(a.avg_rating) || (b.featured ? 1 : 0) - (a.featured ? 1 : 0)

export function Home() {
  const { products, loading, navigate, settings, reload } = useShop()
  const fresh = useMemo(() => inStockFirst(products.filter(isNew).sort((a, b) => new Date(b.created_at) - new Date(a.created_at))), [products])
  const best = useMemo(() => inStockFirst([...products].sort(byBest)), [products])
  const sections = useSections()
  useSaleReload(products, reload)
  usePageMeta(null, null)
  if (loading) return <Loading />
  // The hero's New arrivals and Best sellers buttons scroll down to them
  // rather than leaving the page
  const open = link => () => {
    const el = { '/new-arrivals': 'new-arrivals', '/best-sellers': 'best-sellers' }[link]
    const to = el && document.getElementById(el)
    if (to) to.scrollIntoView({ behavior: 'smooth', block: 'start' }); else navigate(link)
  }
  const ht = settings.home_text || {}
  let cars = (settings.hero_cars || []).filter(c => c?.real && c?.lego)
  let slides = (settings.hero_slides || []).map(sl => ({ ...sl, onClick: sl?.link ? open(sl.link) : null }))
  // While there is a sale, its slide and car go first. The banner deals cars and
  // slides out in turn, so both are written out in full to keep their pairs.
  const ss = settings.sale_slide || {}
  if (ss.on !== false && products.some(onSale)) {
    const own = slides.some(sl => sl.media?.url)
    const turns = own ? Math.max(cars.length, slides.length) : cars.length
    const deal = list => (list.length ? Array.from({ length: turns }, (_, i) => list[i % list.length]) : [])
    slides = [{
      title: ss.title, subtitle: ss.subtitle || saleLine(products), button: ss.button, onClick: () => navigate('/sale'),
      extra: <SaleTimer end={saleEnd(ss, products)} />,
    }, ...(slides.length ? deal(slides) : Array(turns).fill({}))]
    cars = [SALE_CAR, ...deal(cars)]
  }
  return (<>
    {/* Edge to edge, under the see-through header */}
    <div className="sh-home-hero">
      <CarReveal cars={cars} onOpen={id => navigate(`/product/${id}`)} slides={slides} />
    </div>
    {/* New arrivals, Best sellers, Sale and the campaigns, in the order set in
        the back office (Website → Shop sections); the drive-off band after the first
        and the Find us box after Best sellers */}
    {sections.map((sec, i) => (
      <React.Fragment key={sec.key}>
        {sec.key === 'new' ? <Shelf id="new-arrivals" to={sec.to} label={ht.new_label} title={ht.new_title} list={fresh}
            empty="New sets are on the way. Check back soon." />
          : sec.key === 'best' ? <Shelf id="best-sellers" to={sec.to} label={ht.best_label} title={ht.best_title} list={best} />
          : <Shelf id={sec.key === 'sale' ? 'sale' : 'c-' + sec.key} to={sec.to} label={sec.label} title={sec.title}
              list={inStockFirst(products.filter(sec.has))} />}
        {i === 0 && <DriveOff lines={[ht.drive_1, ht.drive_2]} />}
        {sec.key === 'best' && <FindUs />}
      </React.Fragment>
    ))}
    {/* The latest approved reviews, if there are any */}
    <HomeReviews navigate={navigate} />
  </>)
}

// A centred mark, a small label and a headline over a grid of big pictures:
// the first 8, and Show more opens the whole list on its own page
const SHELF_STEP = 8
// One product tile, as on the shelves. On hover two small buttons appear over
// the picture: the heart for the wishlist and + to drop it in the cart. With
// `cart` (the wishlist) the cart button sits under the price instead.
function Tile({ p, style, className = '', cart = false }) {
  const { navigate, wishlist, toggleWish, addToCart } = useShop()
  const loved = (wishlist || []).includes(p.id)
  const stop = fn => e => { e.stopPropagation(); fn() }
  const out = isSoldOut(p)
  return (
    <div className={'na-item' + (out ? ' sold' : '') + (className ? ' ' + className : '')} style={style} onClick={() => navigate(`/product/${p.id}`)}>
      <div className="na-pic">
        {out && <span className="sh-soldout">Sold out</span>}
        <ProductImage src={p.photo_url} name={p.name} style={{ width: '100%', height: '100%', padding: '9%' }} />
        <div className="na-acts">
          <button className={'na-act' + (loved ? ' on' : '')} onClick={e => { e.stopPropagation(); toggleWish(p.id, e) }}
            aria-label={loved ? 'Remove from wishlist' : 'Add to wishlist'} title={loved ? 'In your wishlist' : 'Add to wishlist'}>
            <Heart size={15} strokeWidth={1.8} fill={loved ? 'currentColor' : 'none'} />
          </button>
          {!out && !cart && <button className="na-act" onClick={stop(() => addToCart(p, 1))} aria-label={`Add ${p.name} to cart`} title="Add to cart">
            <Plus size={16} strokeWidth={2} />
          </button>}
        </div>
      </div>
      <a className="na-name" {...linkTo(navigate, `/product/${p.id}`)}>{p.name}</a>
      <div className="na-price">{money(effPrice(p))}{onSale(p) && <s>{money(p.sell_price)}</s>}</div>
      {cart && <button className="wl-cart" disabled={out} onClick={stop(() => addToCart(p, 1))} aria-label={out ? `${p.name} is sold out` : `Add ${p.name} to cart`} title={out ? 'Sold out' : 'Add to cart'}>
        <ShoppingCart size={19} strokeWidth={1.9} />
      </button>}
    </div>
  )
}

function Shelf({ id, to, label, title, list, empty, frame = true }) {
  const { navigate } = useShop()
  if (!list.length && !empty) return null
  return (
    <section className="na" id={id}>
      {frame && ['t l', 't r', 'b l', 'b r'].map(c => <i key={c} className={'na-frame ' + c} aria-hidden="true" />)}
      <img className="na-mark" src="/crema-heart.svg?v=2" alt="" />
      <div className="na-label">{label}</div>
      <h2>{title}</h2>
      {list.length ? (<>
        <div className="na-grid">
          {list.slice(0, SHELF_STEP).map((p, i) => (
            <Tile key={p.id} p={p} style={{ animationDelay: `${i * 40}ms` }} />
          ))}
        </div>
        {/* Show more opens the shelf's own page (/new-arrivals, /sale, a campaign…) */}
        {list.length > SHELF_STEP && <button className="na-more" onClick={() => navigate(to || '/' + id)}>Show more</button>}
      </>) : <div className="na-empty">{empty}</div>}
    </section>
  )
}

// Between the shelves: a McLaren seen from above, idling with its lights
// flashing beside a start button. Press either and it fires up and pulls away to
// the left, laying two tyre tracks behind it with the offer written between
// them. The tracks and words are uncovered exactly where the back wheels have
// been, so they appear to be left by the car.
const REAR = 0.8          // where the back wheels are, across the picture
function DriveOff({ lines = [] }) {
  const band = useRef(null), car = useRef(null), marks = useRef(null)
  const [state, setState] = useState('parked')     // parked | firing | going | gone
  const go = () => {
    if (state !== 'parked') return
    const b = band.current, c = car.current, m = marks.current
    if (!b || !c || !m) return
    const W = c.offsetWidth, x0 = c.offsetLeft
    const D = x0 + W + 20                         // far enough to leave the band
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const T = reduce ? 1 : 2300
    const fire = reduce ? 0 : 520                 // lights on, engine shaking, before it moves
    setState('firing')
    setTimeout(() => setState('going'), fire)
    const t0 = performance.now() + fire
    const frame = now => {
      const k = Math.max(0, Math.min(1, (now - t0) / T))
      const e = k * k * k * (k * (k * 6 - 15) + 10) * 0.25 + k * k * 0.75   // slow pull-away, then fast
      const x = -D * e
      c.style.transform = `translateX(${x}px)`
      m.style.clipPath = `inset(0 0 0 ${Math.max(0, x0 + x + W * REAR)}px)`
      if (k < 1) requestAnimationFrame(frame); else setState('gone')
    }
    requestAnimationFrame(frame)
  }
  return (
    <div className={'do do-' + state} ref={band}>
      <div className="do-marks" ref={marks} aria-hidden={state === 'parked'}>
        <i className="do-track t" /><i className="do-track b" />
        <div className="do-words">
          {lines[0] && <span><Truck size={17} />{lines[0]}</span>}
          {lines[0] && lines[1] && <i aria-hidden="true" />}
          {lines[1] && <span><Gift size={17} />{lines[1]}</span>}
        </div>
      </div>
      <button className="do-car" ref={car} onClick={go} tabIndex={-1} aria-hidden="true">
        <span className="do-body">
          <i className="do-beam t" /><i className="do-beam b" />
          <img src="/hero/p1-top.webp" alt="" draggable={false} loading="lazy" />
          <i className="do-lamp t" /><i className="do-lamp b" />
        </span>
      </button>
      {state !== 'gone' && (
        <button className="do-start" onClick={go} disabled={state !== 'parked'} aria-label="Start the engine">
          <span><i aria-hidden="true" /><b>START</b><small>ENGINE</small></span>
        </button>
      )}
    </div>
  )
}

// ── Product listing with filters ────────────────────────────────────────────────
// Pages the homepage buttons open: the product list with its order set
export const LISTS = {
  '/new-arrivals': { title: 'New arrivals', sort: 'new' },
  '/best-sellers': { title: 'Best sellers', sort: 'best' },
  '/sale': { title: 'Sale', sort: 'best', sale: true },
}

// The shop's own lists — New arrivals, Best sellers, Sale and each campaign
// that is on — in the order set in back office → Website → Shop sections.
// Both the homepage and the row of tabs over a list follow it. Sale is there
// only while some toy has a sale price; a campaign only while it is on.
export const campaignLink = c => `/products?sale=${encodeURIComponent(c.id)}`
export function sectionsFor(settings, products) {
  const camps = (settings?.sales || []).filter(c => c && c.live && Object.keys(c.items || {}).length)
  const pctOf = c => Math.max(0, ...Object.keys(c.items || {}).map(id => {
    const own = c.items[id]; return own === '' || own == null ? num(c.percent) : num(own)
  }))
  const all = {
    new: { key: 'new', name: 'New arrivals', to: '/new-arrivals' },
    best: { key: 'best', name: 'Best sellers', to: '/best-sellers' },
    sale: { key: 'sale', name: 'Sale', to: '/sale', label: 'Sale', title: 'On sale now', has: onSale },
  }
  for (const c of camps) {
    const top = pctOf(c), ids = new Set(Object.keys(c.items))
    all[c.id] = { key: c.id, name: c.name || 'Campaign', to: campaignLink(c), title: c.name || 'Campaign',
      label: top > 0 && top < 100 ? `Up to ${top}% off` : 'Limited time', has: p => ids.has(String(p.id)) }
  }
  const order = [...(Array.isArray(settings?.section_order) ? settings.section_order : []), 'new', 'best', 'sale', ...camps.map(c => c.id)]
  const seen = new Set()
  return order.filter(k => all[k] && !seen.has(k) && seen.add(k))
    .map(k => all[k])
    .filter(sec => sec.key !== 'sale' || products.some(onSale))
}
export function useSections() {
  const { settings, products } = useShop()
  return useMemo(() => sectionsFor(settings, products), [settings, products])
}

// A line under each category on the All Toys page
const BLURBS = {
  'f1 racing': 'Race-day legends, brick by brick.', 'f1 cars': 'Race-day legends, brick by brick.',
  'supercars': 'Big, detailed and unmistakable.', 'big cars': 'Big, detailed and unmistakable.',
  'classic & sports cars': 'Timeless curves, built to display.', 'medium cars': 'Timeless curves, built to display.',
  'mini racers': 'Small builds. Full speed.', 'small cars': 'Small builds. Full speed.',
  'motorbikes': 'Two wheels. Every detail.', 'motorbikes & cycles': 'Two wheels. Every detail.', 'cycles': 'Two wheels. Every detail.',
  'bouquets': 'Flowers that never fade.', 'flower bouquets': 'Flowers that never fade.',
  'botanicals': 'Plants that never need watering.', 'flowers': 'Plants that never need watering.',
  'icons & display': 'Statement pieces for the shelf.',
  'buildings': 'Little worlds to build and explore.',
  'airplanes': 'Take flight from your shelf.', 'planes & space': 'Take flight from your shelf.',
}

// A long grid of toys shows a page's worth, then the next as the bottom
// comes into view — with a button as well, for anyone who would rather press.
function useMore(total, step, resetKey) {
  const [count, setCount] = useState(step)
  const end = useRef(null)
  useEffect(() => { setCount(step) }, [resetKey, step])
  const left = Math.max(0, total - count)
  useEffect(() => {
    if (!left || !end.current || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) setCount(c => c + step) }, { rootMargin: '700px 0px' })
    io.observe(end.current)
    return () => io.disconnect()
  }, [left, count, step])
  return { count, left, end, more: () => setCount(c => c + step) }
}

// A slider with two handles for a lowest and highest value. It moves freely
// while dragged and applies the filter when let go.
function RangeSlider({ label, min, max, step, lo, hi, fmt, onCommit }) {
  const clampV = v => Math.min(max, Math.max(min, v))
  const [v, setV] = useState([clampV(lo), clampV(hi)])
  useEffect(() => { setV([clampV(lo), clampV(hi)]) }, [lo, hi, min, max]) // eslint-disable-line
  const commit = () => onCommit(v)
  const pct = n => ((n - min) / (max - min)) * 100
  const ends = { onPointerUp: commit, onKeyUp: commit, onTouchEnd: commit }
  return (
    <div className="sh-range">
      <div className="sh-range-top"><span>{label}</span><b>{fmt(v[0])} – {fmt(v[1])}</b></div>
      <div className="sh-range-track">
        <i style={{ left: pct(v[0]) + '%', right: (100 - pct(v[1])) + '%' }} />
        <input type="range" min={min} max={max} step={step} value={v[0]} aria-label={`Lowest ${label.toLowerCase()}`}
          onChange={e => setV([Math.min(Number(e.target.value), v[1]), v[1]])} {...ends} />
        <input type="range" min={min} max={max} step={step} value={v[1]} aria-label={`Highest ${label.toLowerCase()}`}
          onChange={e => setV([v[0], Math.max(Number(e.target.value), v[0])])} {...ends} />
      </div>
    </div>
  )
}

export function Listing() {
  const { products, loading, loc, navigate, settings, reload } = useShop()
  const preset = LISTS[loc.path]
  const sections = useSections()
  useSaleReload(products, reload)
  const base = preset ? loc.path : '/products'
  const params = new URLSearchParams(loc.search)
  const q = params.get('q') || ''
  const cat = params.get('cat') || ''
  const brand = params.get('brand') || ''
  const age = params.get('age') || ''
  const sort = params.get('sort') || preset?.sort || 'new'
  const minP = params.get('min') || ''
  const maxP = params.get('max') || ''
  const pcMin = params.get('pcmin') || ''
  const pcMax = params.get('pcmax') || ''
  // A sale from the back office: its own list of toys, opened from the hero
  const saleId = params.get('sale') || ''
  const theSale = saleId ? (settings?.sales || []).find(x => String(x.id) === saleId) : null
  const saleIds = useMemo(() => new Set(Object.keys(theSale?.items || {})), [theSale])
  usePageMeta(
    theSale?.name || preset?.title || cat || (q ? `Search: ${q}` : 'All toys'),
    cat ? `Shop our ${cat} collection — ${BLURBS[cat.toLowerCase()] || 'building sets & gifts'} Delivered across the Maldives.` : null,
  )

  const setParam = (k, v) => {
    const p = new URLSearchParams(loc.search)
    if (v) p.set(k, v); else p.delete(k)
    navigate(`${base}${p.toString() ? '?' + p.toString() : ''}`)
  }

  const cats = useMemo(() => orderCategories(Array.from(new Set(products.map(p => p.category).filter(Boolean))), settings?.category_order), [products, settings])
  const show = params.get('show') || ''
  // A search that is just a collection's name shows as that collection in the
  // picker; picking a collection replaces the search, so the two never clash
  const qCat = cats.find(c => c.toLowerCase() === q.trim().toLowerCase()) || ''
  const pickCat = v => {
    const p = new URLSearchParams(loc.search)
    p.delete('q'); p.delete('brand'); p.delete('min'); p.delete('max')
    if (v) p.set('cat', v); else p.delete('cat')
    navigate(`${base}${p.toString() ? '?' + p.toString() : ''}`)
  }
  const at = params.get('at')
  // One card per category: its sets, the cheapest price, and a cover — the
  // featured set, else the dearest one with a photo (usually the showpiece)
  const colls = useMemo(() => cats.map(c => {
    const items = inStockFirst(products.filter(p => p.category === c))
    // The cover and the "from" price come from toys that can be bought, when any can
    const buyable = items.filter(p => !isSoldOut(p))
    const pool = buyable.length ? buyable : items
    const withPic = pool.filter(p => p.photo_url)
    const cover = withPic.find(p => p.featured) || [...withPic].sort((a, b) => effPrice(b) - effPrice(a))[0] || items[0]
    const from = Math.min(...pool.map(p => effPrice(p)).filter(v => v > 0))
    return { name: c, n: items.length, items, cover, from: isFinite(from) ? from : 0, blurb: BLURBS[c.toLowerCase()] || items.slice(0, 2).map(p => p.name).join(', ') + (items.length > 2 ? ' and more.' : '.') }
  }), [cats, products])
  const showItems = useMemo(() => show ? inStockFirst(products.filter(p => p.category === show)) : [], [show, products])
  const openColl = (name, start) => {
    const p = new URLSearchParams(loc.search)
    p.set('show', name)
    if (start != null) p.set('at', String(start)); else p.delete('at')
    navigate(`${base}?${p.toString()}`)
  }
  const closeColl = () => {
    const p = new URLSearchParams(loc.search)
    p.delete('show'); p.delete('at')
    navigate(`${base}${p.toString() ? '?' + p.toString() : ''}`)
  }
  // All Toys opens on the categories; a search, an age or a chosen category lists sets
  const landing = !preset && !saleId && !q && !cat && !age && !brand && !minP && !maxP && !pcMin && !pcMax && colls.length > 0

  // Everything the search and collection allow; the sliders' ends come from these
  const scope = useMemo(() => {
    const hit = makeMatcher(q, settings?.search_words)
    return products.filter(p => {
      if (preset?.sort === 'new' && !isNew(p)) return false
      if (preset?.sale && !onSale(p)) return false
      if (saleId && !saleIds.has(String(p.id))) return false
      if (cat && p.category !== cat) return false
      if (brand && p.brand !== brand) return false
      if (age && p.age_range !== age) return false
      if (q && !hit(p)) return false
      return true
    })
  }, [products, q, cat, brand, age, preset, settings, saleId, saleIds])
  const span = useMemo(() => {
    const prices = scope.map(p => effPrice(p)).filter(n => n > 0)
    const pieces = scope.map(p => Number(p.pieces)).filter(n => n > 0)
    const lohi = (a, step) => a.length ? [Math.floor(Math.min(...a) / step) * step, Math.ceil(Math.max(...a) / step) * step] : null
    return { price: lohi(prices, 50), pieces: lohi(pieces, 50) }
  }, [scope])
  const list = useMemo(() => {
    let r = scope.filter(p => {
      if (minP && effPrice(p) < num(minP)) return false
      if (maxP && effPrice(p) > num(maxP)) return false
      if (pcMin && !(Number(p.pieces) >= num(pcMin))) return false
      if (pcMax && !(Number(p.pieces) <= num(pcMax))) return false
      return true
    })
    if (sort === 'price-asc') r = [...r].sort((a, b) => num(a.sell_price) - num(b.sell_price))
    else if (sort === 'price-desc') r = [...r].sort((a, b) => num(b.sell_price) - num(a.sell_price))
    else if (sort === 'rating') r = [...r].sort((a, b) => num(b.avg_rating) - num(a.avg_rating) || num(b.review_count) - num(a.review_count))
    else if (sort === 'best') r = [...r].sort(byBest)
    return inStockFirst(r)
  }, [scope, sort, minP, maxP, pcMin, pcMax])

  // Each search is noted with how many toys it found, so the back office can
  // see what people look for — and what they look for that we do not have.
  useEffect(() => {
    if (q.trim() && !loading) track('search', { term: q.trim().toLowerCase(), n: scope.length })
  }, [q, loading]) // eslint-disable-line

  const hasPieces = products.some(p => Number(p.pieces) > 0)
  const setRange = (kLo, kHi, [lo, hi], [min, max]) => {
    const p = new URLSearchParams(loc.search)
    if (lo > min) p.set(kLo, String(lo)); else p.delete(kLo)
    if (hi < max) p.set(kHi, String(hi)); else p.delete(kHi)
    navigate(`${base}${p.toString() ? '?' + p.toString() : ''}`)
  }
  const [filterOpen, setFilterOpen] = useState(false)
  // How many choices the Filter panel is holding, shown on its button
  // (a collection counts only on New arrivals / Best sellers — on a collection's
  // own page it is the page, not a filter)
  const activeFilters = [minP || maxP, pcMin || pcMax, params.get('sort'), preset && cat].filter(Boolean).length
  // Clear takes away the panel's choices; a search or a sale stays what it is
  const clearFilters = () => {
    const p = new URLSearchParams()
    if (q) p.set('q', q)
    if (saleId) p.set('sale', saleId)
    if (!preset && cat) p.set('cat', cat)
    navigate(`${base}${p.toString() ? '?' + p.toString() : ''}`)
  }
  if (loading) return <Loading />
  if (landing) return (
    <div className="sh-wrap">
      <Lineup colls={colls} onOpen={openColl} />
      {showItems.length > 0 && <Showcase key={show + (at || '')} title={show} items={showItems} startAt={at != null && at !== '' ? Math.max(0, Math.min(showItems.length - 1, Number(at) || 0)) : null} onClose={closeColl} />}
    </div>
  )
  const title = theSale ? (theSale.name || 'Sale') : saleId ? 'Sale' : q ? `Results for “${q}”` : age ? `Toys for ages ${age}` : cat || preset?.title || 'All toys'
  // The row of other lists under the title, like a store's department tabs
  // Sale always sits right after Best sellers here, wherever its shelf is on the homepage
  const saleTab = sections.find(sec => sec.key === 'sale')
  const tabs = sections.filter(sec => sec !== saleTab).flatMap(sec => (sec.key === 'best' && saleTab ? [sec, saleTab] : [sec])).map(sec => [sec.name, sec.to])
  const here = saleId ? campaignLink({ id: saleId }) : preset ? loc.path : ''
  return (
    <div className="lp">
      <h1 className="lp-title">{title}</h1>
      {preset?.sale && <SaleTimer className="lp-timer" end={saleEnd(settings.sale_slide, products)} />}
      {!q && tabs.length > 1 && (
        <nav className="lp-tabs" aria-label="Collections">
          {tabs.map(([label, to]) => (
            <a key={to} className={to === here ? 'on' : ''} {...linkTo(navigate, to)}>{label}</a>
          ))}
        </nav>
      )}
      <ListGrid list={list} resetKey={loc.path + loc.search}
        onFilter={() => setFilterOpen(true)} active={activeFilters}
        empty={preset?.sale && !products.some(onSale) ? 'There’s no sale on right now. Check back soon.' : undefined} />
      {filterOpen && (
        <FilterDrawer onClose={() => setFilterOpen(false)} count={list.length}
          sort={sort} setSort={v => setParam('sort', v === (preset?.sort || 'new') ? '' : v)}
          cats={cats} cat={cat || qCat} pickCat={pickCat}
          span={span} hasPieces={hasPieces} minP={minP} maxP={maxP} pcMin={pcMin} pcMax={pcMax} setRange={setRange}
          clear={clearFilters} />
      )}
      {showItems.length > 0 && <Showcase key={show + (at || '')} title={show} items={showItems} startAt={at != null && at !== '' ? Math.max(0, Math.min(showItems.length - 1, Number(at) || 0)) : null} onClose={closeColl} />}
    </div>
  )
}

const LIST_STEP = 24
// The toys of a list in the homepage's own big-picture tiles, with the count
// and the Filter button above them
function ListGrid({ list, resetKey, onFilter, active, empty = 'Nothing matches these filters.' }) {
  const { count, left, end, more } = useMore(list.length, LIST_STEP, resetKey)
  return (<>
    <div className="lp-bar">
      <span>{list.length} {list.length === 1 ? 'toy' : 'toys'}</span>
      <button className="lp-filter" onClick={onFilter}>Filter{active ? ` (${active})` : ''} <SlidersHorizontal size={16} strokeWidth={1.8} /></button>
    </div>
    {list.length === 0 ? (
      <div className="sh-empty"><Package size={40} color="#e5dcc9" /><div style={{ marginTop: 10, fontWeight: 600 }}>{empty}</div></div>
    ) : (
      <div className="na-grid lp-grid">
        {list.slice(0, count).map((p, i) => <Tile key={p.id} p={p} style={{ animationDelay: `${(i % LIST_STEP) * 30}ms` }} />)}
      </div>
    )}
    {left > 0 && <div ref={end} className="lp-end"><button className="na-more" onClick={more}>Show more</button></div>}
  </>)
}

// Filter: a panel that slides in from the right over the list, the way the
// big stores do it. Every choice applies at once; View closes the panel.
const SORTS = [['new', 'Newest'], ['best', 'Best sellers'], ['price-asc', 'Price: low to high'], ['price-desc', 'Price: high to low']]
function FilterDrawer({ onClose, count, sort, setSort, cats, cat, pickCat, span, hasPieces, minP, maxP, pcMin, pcMax, setRange, clear }) {
  const [open, setOpen] = useState({ price: true })
  const flip = k => setOpen(o => ({ ...o, [k]: !o[k] }))
  useEffect(() => {
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const esc = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    return () => { document.body.style.overflow = before; window.removeEventListener('keydown', esc) }
  }, [onClose])
  const Row = ({ k, label, value, children }) => (
    <div className={'fl-sec' + (open[k] ? ' open' : '')}>
      <button className="fl-head" onClick={() => flip(k)} aria-expanded={!!open[k]}>
        <span>{label}</span>
        {value && !open[k] && <em>{value}</em>}
        {open[k] ? <Minus size={18} strokeWidth={1.6} /> : <Plus size={18} strokeWidth={1.6} />}
      </button>
      {open[k] && <div className="fl-body">{children}</div>}
    </div>
  )
  return (<>
    <div className="fl-scrim" onClick={onClose} />
    <aside className="fl" role="dialog" aria-label="Filter">
      <div className="fl-top">
        <span>Filter</span>
        <button className="fl-x" onClick={onClose} aria-label="Close filter"><X size={20} strokeWidth={1.6} /></button>
      </div>
      <div className="fl-scroll">
        {span.price && span.price[1] > span.price[0] && (
          <Row k="price" label="Price range" value={minP || maxP ? `${money(minP || span.price[0])} – ${money(maxP || span.price[1])}` : null}>
            <RangeSlider label="Price" min={span.price[0]} max={span.price[1]} step={50}
              lo={minP ? num(minP) : span.price[0]} hi={maxP ? num(maxP) : span.price[1]}
              fmt={n => money(n)} onCommit={v => setRange('min', 'max', v, span.price)} />
          </Row>
        )}
        <Row k="sort" label="Sort by" value={SORTS.find(([v]) => v === sort)?.[1]}>
          {SORTS.map(([v, label]) => (
            <button key={v} className={'fl-opt' + (sort === v ? ' on' : '')} onClick={() => setSort(v)}><i />{label}</button>
          ))}
        </Row>
        {cats.length > 1 && (
          <Row k="cat" label="Collection" value={cat || null}>
            <button className={'fl-opt' + (!cat ? ' on' : '')} onClick={() => pickCat('')}><i />All collections</button>
            {cats.map(c => <button key={c} className={'fl-opt' + (cat === c ? ' on' : '')} onClick={() => pickCat(c)}><i />{c}</button>)}
          </Row>
        )}
        {hasPieces && span.pieces && span.pieces[1] > span.pieces[0] && (
          <Row k="pieces" label="Number of pieces" value={pcMin || pcMax ? `${pcMin || span.pieces[0]} – ${pcMax || span.pieces[1]}` : null}>
            <RangeSlider label="Pieces" min={span.pieces[0]} max={span.pieces[1]} step={50}
              lo={pcMin ? num(pcMin) : span.pieces[0]} hi={pcMax ? num(pcMax) : span.pieces[1]}
              fmt={n => n.toLocaleString('en-US')} onCommit={v => setRange('pcmin', 'pcmax', v, span.pieces)} />
          </Row>
        )}
      </div>
      <div className="fl-foot">
        <button className="fl-clear" onClick={clear}>Clear</button>
        <button className="fl-view" onClick={onClose}>View [{count}]</button>
      </div>
    </aside>
  </>)
}

// ── Product detail ──────────────────────────────────────────────────────────────
// Laid out like a fashion house's product page: a large picture on one side,
// and on the other a short, quiet column — name, price, the other versions of
// the same set, the button, a few lines about it and folding rows of detail.
export function ProductPage() {
  const { products, loc, navigate, addToCart, wishlist, toggleWish, settings } = useShop()
  const id = loc.path.split('/').pop()
  const [fetched, setFetched] = useState(null)
  const [qty, setQty] = useState(1)
  const [more, setMore] = useState(false)
  const [open, setOpen] = useState(null)
  const p = products.find(x => String(x.id) === String(id)) || fetched
  usePageMeta(p?.name || null, p ? (p.description || `${p.name}${p.pieces ? ` — ${p.pieces} pieces` : ''}${p.category ? `, from our ${p.category} collection` : ''}. MVR ${effPrice(p).toLocaleString('en-US')}, delivered across the Maldives.`) : null)

  useEffect(() => {
    window.scrollTo(0, 0); setQty(1); noteViewed(id); setMore(false); setOpen(null)
    if (!products.find(x => String(x.id) === String(id))) {
      supabase.from('shop_products').select('*').eq('id', id).single().then(({ data }) => setFetched(data || null))
    }
  }, [id, products])

  if (!p) return <div className="sh-wrap"><div className="sh-spin" /></div>
  const gallery = Array.isArray(p.images) && p.images.length ? p.images : (p.photo_url ? [p.photo_url] : [])
  const main = gallery[0] || p.photo_url
  const stock = Number(p.stock_qty) || 0
  const soldOut = stock <= 0
  const sale = onSale(p)
  const wished = wishlist?.includes(p.id)
  const versions = p.variant_group ? products.filter(x => x.variant_group === p.variant_group) : []
  const longText = (p.description || '').length > 220
  const details = [
    Number(p.pieces) > 0 && ['Number of pieces', Number(p.pieces).toLocaleString('en-US')],
    String(p.dimensions || '').trim() && ['Dimensions', String(p.dimensions).trim()],
    String(p.age_range || '').trim() && ['Age', String(p.age_range).trim()],
    String(p.category || '').trim() && ['Category', String(p.category).trim()],
    String(p.sku || '').trim() && ['SKU', String(p.sku).trim()],
  ].filter(Boolean)   // only what has been filled in
  const rows = [
    details.length > 0 && { k: 'details', t: 'Product details', body: <dl className="pd-dl">{details.map(([a, b]) => <React.Fragment key={a}><dt>{a}</dt><dd>{b}</dd></React.Fragment>)}</dl> },
    p.safety_warnings && { k: 'safety', t: 'Safety', body: <p>{p.safety_warnings}</p> },
    p.battery && { k: 'battery', t: 'Batteries', body: <p>{p.battery}</p> },
    p.video_url && { k: 'video', t: 'Demo video', body: <VideoEmbed url={p.video_url} /> },
    { k: 'delivery', t: 'Delivery & gift wrapping', body: <p>Free delivery to your building entrance in Malé and Hulhumalé, or to your boat in Malé for Villimalé and all other islands. Want it wrapped? Choose gift wrapping when you check out. <a href="/delivery-policy" onClick={e => { e.preventDefault(); navigate('/delivery-policy') }}>Delivery policy</a> · <a href="/refund-policy" onClick={e => { e.preventDefault(); navigate('/refund-policy') }}>Returns</a></p> },
  ].filter(Boolean)

  return (
    <div className="pd">
      <div className="pd-main">
        {/* Every picture full height, one under the other: the pictures scroll
            past while the details beside them stay put */}
        <div className="pd-media">
          {(gallery.length ? gallery : [main]).map((src, i) => (
            <div key={i} className="pd-pic" style={i === 0 ? { viewTransitionName: 'toy-hero' } : undefined}><ProductImage trim eager={i === 0} src={src} name={i ? '' : p.name} style={{ width: '100%', height: '100%', padding: '4%' }} /></div>
          ))}
        </div>

        <div className="pd-info">
          <div className="pd-col">
            {(isNew(p) || p.badge || soldOut) && (
              <div className="pd-badges">
                {soldOut && <span className="pd-badge sold">Sold out</span>}
                {isNew(p) && <span className="pd-badge new">New</span>}
                {p.badge && <span className="pd-badge">{p.badge}</span>}
              </div>
            )}
            <div className="pd-top">
              <span className="pd-code">{p.sku || p.brand || p.category || ''}</span>
              <button className="pd-heart" title={wished ? 'Remove from wishlist' : 'Save to wishlist'} onClick={e => toggleWish(p.id, e)}>
                <Heart size={18} color={wished ? '#C64F2D' : '#1d1a16'} fill={wished ? '#C64F2D' : 'none'} strokeWidth={1.5} />
              </button>
            </div>
            <h1>{p.name}</h1>
            {num(p.review_count) > 0 && (
              <a className="pd-rate" href="#reviews" onClick={e => { e.preventDefault(); document.getElementById('reviews')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}>
                <RvStars n={Math.round(num(p.avg_rating))} size={15} /> {num(p.avg_rating).toFixed(1)} · {num(p.review_count)} review{num(p.review_count) === 1 ? '' : 's'}
              </a>
            )}
            <div className="pd-price">{money(effPrice(p))}{sale && <><s>{money(p.sell_price)}</s><span className="pd-save">Save {Math.round((1 - num(p.sale_price) / num(p.sell_price)) * 100)}%</span></>}</div>

            {versions.length > 1 && (
              <div className="pd-versions">
                <div className="pd-vhead"><span>Versions</span><span>{p.variant_label || ''}</span></div>
                <div className="pd-vlist">
                  {versions.map(v => (
                    <button key={v.id} className={String(v.id) === String(p.id) ? 'on' : ''} title={v.variant_label || v.name} onClick={() => navigate(`/product/${v.id}`)}>
                      <ProductImage src={v.photo_url} name={v.variant_label || v.name} style={{ width: '100%', height: '100%', padding: 4 }} />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {settings.show_stock && !soldOut && <div className="pd-stock">{stock <= 3 ? `Only ${stock} left` : `${stock} in stock`}</div>}

            <div className="pd-buy">
              {!soldOut && <QtyStepper qty={qty} onChange={setQty} max={stock || 99} />}
              <button className="pd-add" disabled={soldOut} onClick={() => addToCart(p, qty)}>
                {soldOut ? 'Sold out' : `Add to cart · ${money(effPrice(p) * qty)}`}
              </button>
            </div>

            {p.description && (
              <div className="pd-desc">
                <p className={longText && !more ? 'clip' : ''}>{p.description}</p>
                {longText && <button onClick={() => setMore(m => !m)}>{more ? 'Read less' : 'Read more'}</button>}
              </div>
            )}

            <div className="pd-rows">
              {rows.map(r => (
                <div key={r.k} className={'pd-row' + (open === r.k ? ' open' : '')}>
                  <button onClick={() => setOpen(o => (o === r.k ? null : r.k))}>{r.t}<i aria-hidden="true" /></button>
                  {open === r.k && <div className="pd-rowbody">{r.body}</div>}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <ProductReviews key={'rv' + p.id} productId={p.id} />
      <MoreToys key={p.id} current={p} />
    </div>
  )
}

// Under a toy: more toys to keep browsing, as far down as the shopper scrolls.
// The same collection comes first, then the rest of the shop (best sellers,
// then newest); toys on the shelf before sold-out ones. Ten at a time — the
// next ten load as the bottom comes into view, so the page never ends while
// there is something left to show.
const MORE_STEP = 10
function MoreToys({ current }) {
  const { products } = useShop()

  const list = useMemo(() => {
    const others = products.filter(x => x.id !== current.id && !(current.variant_group && x.variant_group === current.variant_group))
    const newest = (a, b) => new Date(b.created_at) - new Date(a.created_at)
    const same = others.filter(x => current.category && x.category === current.category).sort(newest)
    const rest = others.filter(x => !(current.category && x.category === current.category)).sort((a, b) => byBest(a, b) || newest(a, b))
    return [...inStockFirst(same), ...inStockFirst(rest)]
  }, [products, current])

  const sameCount = useMemo(() => list.filter(x => current.category && x.category === current.category).length, [list, current])
  const { count, left, end, more } = useMore(list.length, MORE_STEP, current.id)
  const shown = list.slice(0, count)

  if (!list.length) return null
  return (
    <section className="pd-more">
      <h2 className="sh-h2">{sameCount ? `More from ${current.category}` : 'You might also like'}</h2>
      <div className="na-grid">
        {shown.map((x, i) => (
          <React.Fragment key={x.id}>
            {sameCount > 0 && i === sameCount && <h2 className="sh-h2 pd-more-break">More toys you might like</h2>}
            <Tile p={x} />
          </React.Fragment>
        ))}
      </div>
      {left > 0 && (
        <div ref={end} className="pd-more-end">
          <button className="na-more" onClick={more}>Show more</button>
        </div>
      )}
    </section>
  )
}

// ── Cart ────────────────────────────────────────────────────────────────────────
// A plain checkout table: the total up top, one row per toy with its price,
// quantity and line total, then the button. Wrapping is asked at checkout.
export function CartPage() {
  const { cart, setQty, removeItem, cartSubtotal, navigate, products } = useShop()

  // Recently viewed first; if there is nothing yet, things like what is in the cart
  const more = useMemo(() => {
    const inCart = new Set(cart.map(c => c.id))
    const seen = readRecent().map(id => products.find(p => p.id === id)).filter(p => p && !inCart.has(p.id))
    if (seen.length) return { title: 'Recently viewed', list: seen.slice(0, 4) }
    const wanted = new Set(cart.map(c => products.find(p => p.id === c.id)?.category).filter(Boolean))
    const rank = p => (wanted.has(p.category) ? 0 : p.featured ? 1 : 2)
    return { title: 'You might also like', list: products.filter(p => !inCart.has(p.id) && !isSoldOut(p)).sort((a, b) => rank(a) - rank(b)).slice(0, 4) }
  }, [cart, products])

  const total = cartSubtotal
  const byId = id => products.find(p => p.id === id)

  if (!cart.length) return (
    <div className="ct">
      <div className="ct-band"><h1>Your cart is empty</h1><p className="ct-sub">Find something you'll love.</p>
        <button className="ct-go" style={{ marginTop: 22 }} onClick={() => navigate('/products')}>Start shopping</button></div>
    </div>
  )
  return (
    <div className="ct">
      <div className="ct-band">
        <h1>Ready to checkout?</h1>
        <p className="ct-sub">Total: {money(total)}</p>
      </div>

      <div className="ct-card">
        <div className="ct-head"><span>Item</span><span>Price</span><span>Quantity</span><span>Total</span></div>
        {cart.map(it => {
          const p = byId(it.id)
          return (
            <div key={it.id} className="ct-row">
              <div className="ct-item">
                <button className="ct-pic" onClick={() => navigate(`/product/${it.id}`)}><ProductImage src={it.photo_url} name={it.name} style={{ width: '100%', height: '100%', padding: 6 }} /></button>
                <div>
                  <button className="ct-name" onClick={() => navigate(`/product/${it.id}`)}>{it.name}</button>
                  {(p?.variant_label || p?.brand) && <div className="ct-meta">{p.variant_label || p.brand}</div>}
                </div>
              </div>
              <div className="ct-price"><span className="ct-lbl">Price</span>{money(it.price)}</div>
              <div className="ct-qty">
                <QtyStepper qty={it.qty} onChange={v => setQty(it.id, v)} max={Number(it.stock_qty) || 99} />
                <button className="ct-remove" onClick={() => removeItem(it.id)}>Remove</button>
              </div>
              <div className="ct-line"><span className="ct-lbl">Total</span>{money(num(it.price) * it.qty)}</div>
            </div>
          )
        })}

        <div className="ct-foot">
          <div className="ct-total">Total: {money(total)}</div>
          <button className="ct-go" onClick={() => navigate('/checkout')}>Checkout</button>
          <PayLogos />
        </div>
      </div>

      {more.list.length > 0 && (
        <section className="ct-more">
          <h2>{more.title}</h2>
          <div className="ct-grid">
            {more.list.map(p => (
              <Tile key={p.id} p={p} />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

// ── Checkout ────────────────────────────────────────────────────────────────────
// The order itself is placed by the server (server/routes/shop.js).

// Delivered to the door. Every other island, Villimalé included, goes by boat.
const ISLANDS = ['Malé', 'Hulhumalé']

export function CheckoutPage() {
  const { cart, cartSubtotal, giftWrap, setGiftWrap, giftNote, setGiftNote, user, signIn, navigate, clearCart, setLastOrder, settings, removeItem, reload } = useShop()
  const GIFT_WRAP_FEE = num(settings.gift_wrap_fee)
  const [payMethod, setPayMethod] = useState('')   // '' until the shopper picks one
  const [note, setNote] = useState('')             // any request, change for cash included
  const payLater = payMethod === 'cash' || payMethod === 'transfer_later'   // settled when the order arrives
  const byTransfer = payMethod === 'bank' || payMethod === 'transfer_later'
  // Pickup is disabled for now — there's no store to collect from, so every
  // order is a delivery. Kept as a flag so pickup can be switched back on later.
  const pickup = false

  // Reaching checkout is a step on the way to an order (Website Traffic → funnel)
  useEffect(() => { if (cart.length) trackCheckout() }, []) // eslint-disable-line

  // Two ways to deliver, both free: to a door in the Malé area, or to a boat
  // leaving from Malé for the islands.
  const [via, setVia] = useState('')                 // '' | 'male' | 'boat'
  const boat = via === 'boat'
  const shipFee = 0
  const zoneLabel = boat ? 'Boat' : 'Within Malé area'
  const meta = user?.user_metadata || {}
  // The same shape as a customer record in the back office — one name, an
  // address, a landmark and a contact number — so what is typed here lands in
  // the customer's own fields instead of being flattened into one line.
  const [form, setForm] = useState({
    name: meta.full_name || [meta.first_name, meta.last_name].filter(Boolean).join(' ') || '',
    phone: meta.phone || '', island: '', address: '', landmark: '', email: /@phone\./.test(user?.email || '') ? '' : user?.email || '',
    boatPhone: '', boatName: '', boatTime: '', boatSpot: '', news: false,
  })
  // Already signed up for news & offers (My details): don't ask again
  const [newsAlready, setNewsAlready] = useState(false)
  // A signed-in shopper's saved contact details show as filled in, with Change
  const [editContact, setEditContact] = useState(false)
  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }))
  const [tried, setTried] = useState(false)          // show what is missing once they try to pay
  const fullName = (form.name || '').trim()
  const [coupon, setCoupon] = useState('')
  const [applied, setApplied] = useState(null) // { type, value, code }
  const [couponMsg, setCouponMsg] = useState('')
  const [checking, setChecking] = useState(false)
  const [placing, setPlacing] = useState(false)
  const placingNow = useRef(false)
  const attemptKey = useRef(null)

  // Joy Club vouchers the shopper can use, and the ones they ticked. The server
  // checks them again when the order is placed; this is only the preview.
  const [joy, setJoy] = useState({ vouchers: [], rules: null })
  const [chosen, setPicked] = useState(null)   // null: they haven't touched the ticks
  useEffect(() => {
    supabase.loyalty.get('vouchers').then(({ data }) => {
      if (data) setJoy(data)
    })
  }, [user])
  const joyRules = joy.rules
  const joyBlock = !joyRules ? ''
    : cartSubtotal < num(joyRules.min_order) ? `Vouchers need an order of at least ${money(joyRules.min_order)}` : ''
  const worthOf = v => v.kind === 'percent' ? cartSubtotal * num(v.value) / 100 : num(v.value)
  // The voucher worth most on this basket starts out ticked. They come soonest
  // to run out first, so of two worth the same that one is used.
  const best = joyRules?.enabled ? joy.vouchers.reduce((a, v) => (!a || worthOf(v) > worthOf(a) ? v : a), null) : null
  const picked = chosen || (best ? [best.code] : [])
  const joyWorth = joyBlock ? 0 : Math.min(cartSubtotal, joy.vouchers.filter(v => picked.includes(v.code)).reduce((s, v) => s + worthOf(v), 0))
  const togglePick = v => setPicked(picked.includes(v.code) ? picked.filter(c => c !== v.code)
    : (v.kind === 'percent' ? picked.filter(c => joy.vouchers.find(x => x.code === c)?.kind !== 'percent') : picked)
      .concat(v.code).slice(-num(joyRules?.max_vouchers || 1)))

  // A promo code (worked out by the server) and vouchers never add up: whichever
  // takes more off is used. The server decides the same way when ordering.
  const codeOff = applied ? num(applied.discount) : 0
  const joyWins = joyWorth > codeOff
  const joyOff = joyWins ? joyWorth : 0
  const discount = joyWins ? joyWorth : codeOff
  const pickedBirthday = joy.vouchers.some(v => v.source === 'birthday' && picked.includes(v.code))
  const wrapFee = giftWrap ? GIFT_WRAP_FEE : 0
  const total = Math.max(0, cartSubtotal + wrapFee + shipFee - discount)

  // Name, address, island and contact number are required so a parcel can
  // actually be delivered. The landmark just helps the driver, so it's optional.
  const emailBad = !!form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())
  const need = {
    email: emailBad,
    name: !fullName,
    phone: !form.phone.trim(),
    via: !via,
    island: via === 'male' ? !ISLANDS.includes(form.island) : !!via && !form.island.trim(),
    address: via === 'male' && !form.address.trim(),
    boatPhone: boat && !form.boatPhone.trim(),
    boatName: boat && !form.boatName.trim(),
    boatTime: boat && !form.boatTime,
    boatSpot: boat && !form.boatSpot.trim(),
  }
  const LABELS = {
    email: 'a valid email', name: 'name', phone: 'contact number', via: 'delivery option', island: boat ? 'the island it’s going to' : 'island', address: 'address',
    boatPhone: 'boat phone number', boatName: 'boat name', boatTime: 'departure time', boatSpot: 'boat location',
  }
  const missing = Object.keys(need).filter(k => need[k]).map(k => LABELS[k])
  const req = k => (need[k] ? (tried ? 'co-req bad' : 'co-req') : '')
  const detailsComplete = missing.length === 0

  useEffect(() => { if (!cart.length) navigate('/cart') }, []) // eslint-disable-line

  // prefill from the signed-in customer's saved profile (only empty fields)
  useEffect(() => {
    if (!user) return
    supabase.from('customer_profiles').select('*').eq('id', user.id).maybeSingle().then(({ data }) => {
      if (!data) return
      setForm(f => ({
        ...f,
        // The form keeps one `name`, not a first and a last. Writing to fields
        // that are not in it meant a returning shopper typed their name out
        // again every time, and nothing said why.
        name: data.full_name || f.name || '',
        phone: data.phone || f.phone || '',
        email: (data.email && !/@phone\./.test(data.email) ? data.email : '') || f.email,
        island: f.island || data.island || '',
        address: f.address || data.address || '',
        landmark: f.landmark || data.landmark || '',
        news: f.news || !!data.news_opt_in,
      }))
      if (data.news_opt_in) setNewsAlready(true)
    })
  }, [user]) // eslint-disable-line

  const cartItems = () => cart.map(it => ({ id: it.id, qty: it.qty }))

  // Saved addresses (Account → Addresses), and whether to keep this one
  const [addresses, setAddresses] = useState([])
  const [saveAddr, setSaveAddr] = useState(true)
  useEffect(() => {
    if (!user) return
    supabase.from('customer_addresses').select('*').eq('user_id', user.id).order('is_default', { ascending: false }).order('created_at', { ascending: true })
      .then(({ data }) => setAddresses(data || []))
  }, [user])

  // The server works the discount out from the cart itself — the browser's own
  // subtotal is never asked for.
  async function applyCoupon(code = coupon, quiet = false) {
    const c = String(code || '').trim()
    if (!c) return false
    // A Joy Club voucher code (from a birthday or reward email) isn't a promo
    // code: it's used by ticking the voucher, so tick it for them
    if (!quiet && /^JOY-/i.test(c)) {
      const v = joy.vouchers.find(x => x.code.toUpperCase() === c.toUpperCase())
      if (v && joyRules?.enabled) {
        setCoupon('')
        if (!picked.includes(v.code)) togglePick(v)
        setCouponMsg(`✓ Your ${v.source === 'birthday' ? 'birthday ' : ''}voucher (${v.kind === 'percent' ? `${num(v.value)}% off` : money(v.value)}) is ticked below`)
      } else if (v) setCouponMsg(`${joyRules?.club || 'Joy Club'} vouchers can be used once the ${joyRules?.club || 'Joy Club'} opens`)
      else if (!user) setCouponMsg(`That’s a ${joyRules?.club || 'Joy Club'} voucher — sign in with the account it was sent to, and it will be here to tick`)
      else setCouponMsg(`That ${joyRules?.club || 'Joy Club'} voucher isn’t on this account, or it has been used or run out`)
      return false
    }
    if (!quiet) { setChecking(true); setCouponMsg('') }
    const { data, error } = await supabase.shop('coupon', { code: c, items: cartItems(), phone: form.phone.trim() })
    if (!quiet) setChecking(false)
    if (error || !data) {
      setApplied(null)
      setCouponMsg(error?.message?.replace(/^Discount code: /, '') || (quiet ? 'That code no longer applies to this basket' : 'Invalid code'))
      return false
    }
    setApplied({ code: data.code, discount: data.discount })
    setCouponMsg('Applied')
    return true
  }

  // A code is checked against the basket it was given for. Change the basket and
  // that answer is stale — a code needing MVR 500 stayed applied while items were
  // taken back out, so the discount came off an order that no longer qualified.
  // Re-asked whenever the subtotal moves; the server decides, same as the first
  // time. Skipped on the first render, when nothing has changed yet.
  const checkedFor = useRef(null)
  useEffect(() => {
    if (!applied) { checkedFor.current = cartSubtotal; return }
    if (checkedFor.current === cartSubtotal) return
    checkedFor.current = cartSubtotal
    applyCoupon(applied.code, true)
  }, [cartSubtotal]) // eslint-disable-line

  // A code works once per customer, and a guest is known by their phone number:
  // asked again when that changes, so they hear it before they pay
  useEffect(() => {
    if (!applied || form.phone.replace(/\D/g, '').length < 7) return
    const t = setTimeout(() => applyCoupon(applied.code, true), 600)
    return () => clearTimeout(t)
  }, [form.phone]) // eslint-disable-line

  // The order is placed by the server. The browser says what is in the cart
  // and where it is going; prices, discount, date and invoice are decided there.
  async function placeOrder() {
    if (!detailsComplete || !cart.length) return
    if (placingNow.current) return            // a second tap before the page redraws
    placingNow.current = true
    // One key per attempt: a retry of the same attempt cannot make a second order
    if (!attemptKey.current) attemptKey.current = (window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '')
    const cash = payMethod === 'cash'
    if (!payLater && !slips.length) { placingNow.current = false; setSlipError('Please attach your transfer slip first'); return }
    setPlacing(true)
    try {
      const { data, error } = await supabase.shop('checkout', {
        requestId: attemptKey.current,
        items: cartItems(), seenSubtotal: Math.round(cartSubtotal * 100) / 100,
        name: fullName, phone: form.phone.trim(), email: form.email.trim(), news: !!form.news,
        via, island: form.island, address: form.address, landmark: form.landmark,
        boatName: form.boatName, boatPhone: form.boatPhone,
        boatTime: form.boatTime ? new Date(form.boatTime).toISOString() : '', boatSpot: form.boatSpot,
        giftWrap: !!giftWrap, giftNote: giftNote || '', note: note.trim(),
        coupon: applied?.code || '',
        vouchers: joyWorth > 0 ? picked : [],
        payMethod, slipUrls: payLater ? [] : slips.map(x => x.url),
        slipAmount: payLater || !slips.length || !slips.every(x => x.amount != null) ? null : slips.reduce((t, x) => t + num(x.amount), 0),
      })
      if (error?.code === 'prices_changed') reload()   // a sale started or ended: show today's prices
      if (error || !data) throw new Error(error?.message || 'Please try again')
      if (user && saveAddr && form.address.trim() && !addresses.some(a => a.address === form.address.trim() && a.island === form.island.trim())) {
        supabase.from('customer_addresses').insert({
          label: form.island.trim() || 'Home', island: form.island.trim(),
          address: form.address.trim(), landmark: (!boat && form.landmark.trim()) || null, is_default: !addresses.length,
          ...(boat ? { kind: 'island', boat_name: form.boatName.trim(), boat_phone: form.boatPhone.trim(), boat_spot: form.boatSpot.trim() } : { kind: 'male' }),
        }).then(() => {}, () => {})
      }
      setLastOrder({ ...data, cash, payLater })
      trackPurchase(data.invoice, data.total)
      attemptKey.current = null
      clearCart()
      navigate('/order-confirmed')
    } catch (err) {
      reportError('checkout', err.message || 'Order could not be placed', `${cart.length} line(s) in the cart, paying by ${payMethod}`)
      alert('Sorry — we could not place your order.\n\n' + (err.message || ''))
    } finally {
      placingNow.current = false
      setPlacing(false)
    }
  }

  // ── Payment proof ──────────────────────────────────────────────────────────
  // The slip goes to storage as it is picked, so by the time the order is placed
  // its address is already known and nothing has to be uploaded mid-checkout.
  const [slips, setSlips] = useState([])          // [{ url, name, type, amount }] — a short transfer can be paid with a second slip
  const [slipBusy, setSlipBusy] = useState(false)
  const [slipError, setSlipError] = useState('')
  const [copied, setCopied] = useState('')

  async function attachSlip(file) {
    setSlipError(''); setSlipBusy(true)
    try {
      const { url, name, type } = await uploadImage(file, { prefix: 'web-slip', preset: SLIP })
      if (!url) throw new Error('Could not read that file')
      setSlips(a => (a.length >= 5 ? a : [...a, { url, name, type }]))
      // Read the amount off the slip so we can confirm it matches the total. OCR
      // reads images only (PDFs are left for a manual check); it never blocks the
      // attach, so a failed read just leaves the amount unknown.
      readSlip(file).then(r => {
        if (r?.amount != null) setSlips(a => a.map(x => (x.url === url ? { ...x, amount: r.amount } : x)))
      }).catch(() => {})
    } catch (e) {
      setSlipError(e?.message || 'Could not upload the slip — please try again')
    } finally { setSlipBusy(false) }
  }

  function copyText(text, key) {
    try { navigator.clipboard?.writeText(String(text))?.catch?.(() => {}) } catch { /* not fatal */ }
    setCopied(key); setTimeout(() => setCopied(c => (c === key ? '' : c)), 1500)
  }

  // Bank transfer needs the slip attached; cash and transfer upon delivery are
  // settled when the order arrives, so they don't.
  const canPlace = detailsComplete && cart.length && (payLater || (payMethod === 'bank' && slips.length))
  // The button always answers: it places the order, or shows what is missing
  // and takes them to the first gap.
  function tryPay() {
    if (canPlace) return placeOrder()
    setTried(true)
    setTimeout(() => {
      const el = document.querySelector('.co .bad, .co-pick.bad, .co-paybox.bad')
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      if (el?.tagName === 'INPUT' || el?.tagName === 'SELECT') el.focus({ preventScroll: true })
    }, 30)
  }
  const [logoOk, setLogoOk] = useState(true)

  // Removing the last line would leave an empty checkout — send them back to the cart.
  function removeFromOrder(id) {
    if (cart.length <= 1) { removeItem(id); navigate('/cart'); return }
    removeItem(id)
  }
  return (
    <div className="co">
      <div className="co-top">
        {logoOk
          ? <Logo onClick={() => navigate('/')} onError={() => setLogoOk(false)} />
          : <span {...pressable(() => navigate('/'))} style={{ fontWeight: 900, fontSize: 20, letterSpacing: '-0.4px', cursor: 'pointer' }}>{BRAND}</span>}
      </div>
      <div className="co-body">
        {/* LEFT — form */}
        <div className="co-left"><div className="co-left-in">
          {/* CONTACT — an email for the receipt; not required */}
          <div className="co-sec">
            <div className="co-hrow">
              <div className="co-h">Contact</div>
              {!user && <button type="button" className="co-signin" onClick={signIn}>Sign in</button>}
            </div>
            {user && !editContact && fullName && form.phone.trim() && !emailBad ? (
              <div className="co-filled">
                <div>
                  <b>{fullName}</b>
                  <span>{form.phone}</span>
                  {form.email && <span>{form.email}</span>}
                </div>
                <button type="button" onClick={() => setEditContact(true)}>Change</button>
              </div>
            ) : (<>
              <div className="co-field"><label className="co-lbl">Name *</label><input className={req('name')} value={form.name} onChange={set('name')} autoComplete="name" placeholder="Your name" /></div>
              <div className="co-field"><label className="co-lbl">Contact number / WhatsApp *</label><input className={req('phone')} value={form.phone} onChange={set('phone')} inputMode="tel" autoComplete="tel" placeholder="7xxxxxx" /></div>
              <div className="co-field"><label className="co-lbl">Email</label><input className={emailBad && tried ? 'bad' : ''} type="email" autoComplete="email" value={form.email} onChange={set('email')} placeholder="you@example.com" /></div>
              {user && <div className="co-hint">Changes here are for this order. To change them for next time too, use My details in your account.</div>}
            </>)}
            {!newsAlready && (
              <label className="co-check">
                <input type="checkbox" checked={form.news} onChange={e => setForm(f => ({ ...f, news: e.target.checked }))} />
                <span>Email me with news and offers</span>
              </label>
            )}
          </div>

          {/* DELIVERY — both ways are free */}
          <div className="co-sec">
            <div className="co-h">Delivery</div>
            <div className={'co-pick' + (need.via && tried ? ' bad' : '')} style={via ? undefined : { marginBottom: 0 }} role="radiogroup" aria-label="Delivery">
              {[['male', 'Within Malé area', 'Malé and Hulhumalé, to your building entrance'], ['boat', 'Boats', 'Villimalé and all other islands, to your boat before it leaves']].map(([k, t, d]) => (
                <button key={k} type="button" role="radio" aria-checked={via === k} className={'co-opt' + (via === k ? ' on' : '')}
                  onClick={() => {
                    // a Malé address doesn't belong on a boat order, nor an island one at the door
                    if (k !== via) setForm(f => (k === 'male') === ISLANDS.includes(f.island) ? f : { ...f, island: '', address: '', landmark: '' })
                    setVia(k)
                  }}>
                  <span className="dot" />
                  <span className="txt"><b>{t}</b><small>{d}</small></span>
                  <span className="free">Free</span>
                </button>
              ))}
            </div>

            {via === 'male' && <>
              {/* A signed-in shopper's saved addresses: one tap fills the form */}
              {addresses.some(a => a.kind !== 'island') && (
                <div className="co-saved">
                  {addresses.filter(a => a.kind !== 'island').map(a => {
                    const on = form.address === a.address && form.island === a.island
                    return (
                      <button type="button" key={a.id} className={on ? 'on' : ''}
                        onClick={() => setForm(f => ({ ...f, island: ISLANDS.includes(a.island) ? a.island : f.island, address: a.address, landmark: a.landmark || '' }))}>
                        <b>{a.island || a.label || 'Saved'}</b><span>{a.address}</span>
                      </button>
                    )
                  })}
                </div>
              )}
              <div className="co-field">
                <select className={req('island')} value={form.island} onChange={set('island')} aria-label="Island">
                  <option value="">Island *</option>
                  {ISLANDS.map(i => <option key={i} value={i}>{i}</option>)}
                </select>
              </div>
              <div className="co-field"><input className={req('address')} value={form.address} onChange={set('address')} autoComplete="street-address" placeholder="Address (house / street) *" /></div>
              <div className="co-field"><input value={form.landmark} onChange={set('landmark')} placeholder="Landmark (e.g. near Sifco)" /></div>
              {user && form.address.trim() && !addresses.some(a => a.address === form.address.trim() && a.island === form.island) && (
                <label className="co-check" style={{ margin: '-4px 0 12px' }}>
                  <input type="checkbox" checked={saveAddr} onChange={e => setSaveAddr(e.target.checked)} /> Save this address for next time
                </label>
              )}
            </>}

            {boat && <>
              {/* saved island addresses: one tap fills the island and the boat */}
              {addresses.some(a => a.kind === 'island') && (
                <div className="co-saved">
                  {addresses.filter(a => a.kind === 'island').map(a => {
                    const on = form.island === a.island && form.address === a.address && form.boatName === (a.boat_name || '')
                    return (
                      <button type="button" key={a.id} className={on ? 'on' : ''}
                        onClick={() => setForm(f => ({ ...f, island: a.island || '', address: a.address || '', boatName: a.boat_name || '', boatPhone: a.boat_phone || '', boatSpot: a.boat_spot || '' }))}>
                        <b>{a.island || a.label || 'Saved'}</b><span>{a.address}{a.boat_name ? ` · 🚤 ${a.boat_name}` : ''}</span>
                      </button>
                    )
                  })}
                </div>
              )}
              <div className="co-two" style={{ marginBottom: 12 }}>
                <div className="co-field"><input className={req('island')} value={form.island} onChange={set('island')} placeholder="Island (e.g. Villimalé, Th. Vilufushi) *" /></div>
                <div className="co-field"><input value={form.address} onChange={set('address')} autoComplete="street-address" placeholder="Address on the island" /></div>
              </div>
              <div className="co-sub">Boat details</div>
              <div className="co-two" style={{ marginBottom: 12 }}>
                <div className="co-field"><input className={req('boatName')} value={form.boatName} onChange={set('boatName')} placeholder="Boat name *" /></div>
                <div className="co-field"><input className={req('boatPhone')} value={form.boatPhone} onChange={set('boatPhone')} inputMode="tel" placeholder="Boat phone number *" /></div>
              </div>
              <div className="co-field">
                <label className="co-lbl" htmlFor="boatTime">Time of departure *</label>
                <input id="boatTime" className={req('boatTime')} type="datetime-local" value={form.boatTime} onChange={set('boatTime')} />
              </div>
              <div className="co-field"><input className={req('boatSpot')} value={form.boatSpot} onChange={set('boatSpot')} placeholder="Boat location (e.g. Jetty 5, North Harbour) *" /></div>
              {user && form.island.trim() && form.address.trim() && !addresses.some(a => a.address === form.address.trim() && a.island === form.island.trim()) && (
                <label className="co-check" style={{ margin: '-4px 0 12px' }}>
                  <input type="checkbox" checked={saveAddr} onChange={e => setSaveAddr(e.target.checked)} /> Save this island and boat for next time
                </label>
              )}
            </>}
          </div>

          {/* GIFT WRAPPING */}
          <div className="co-sec">
            <div className="co-h">Gift wrapping</div>
            <label className={'co-gift' + (giftWrap ? ' on' : '')}>
              <input type="checkbox" checked={giftWrap} onChange={e => setGiftWrap(e.target.checked)} />
              <Gift size={18} />
              <span>Gift wrap this order</span>
              <em>{feeOrFree(GIFT_WRAP_FEE)}</em>
            </label>
            {giftWrap && (
              <textarea className="co-note" rows={3} maxLength={500} value={giftNote} onChange={e => setGiftNote(e.target.value)}
                placeholder="How would you like it wrapped? Colours, ribbon, a message on the tag. Leave it blank and we'll choose something nice." />
            )}
          </div>

          {/* PAYMENT */}
          <div className="co-sec">
            <div className="co-h">Payment</div>
            <div style={{ fontSize: 12.5, color: '#888', marginTop: '-8px', marginBottom: 12 }}>All transactions are secure. Choose how you'd like to pay.</div>
            <div className={'co-paybox' + (tried && !payMethod ? ' bad' : '')}>

            {/* The method is a choice — the transfer details only open once it's picked. */}
            <button type="button" onClick={() => { if (!byTransfer) setPayMethod('bank') }}
              style={{ width: '100%', textAlign: 'left', border: `1.5px solid ${byTransfer ? '#111' : '#ddd'}`, borderRadius: 8, padding: '14px 15px', display: 'flex', alignItems: 'center', gap: 10, background: '#fff', cursor: 'pointer', fontFamily: 'inherit' }}>
              <span style={{ width: 16, height: 16, borderRadius: '50%', border: byTransfer ? '5px solid #111' : '1.5px solid #bbb', flexShrink: 0 }} />
              <div><div style={{ fontWeight: 700, fontSize: 14 }}>Bank transfer</div><div style={{ fontSize: 12.5, color: '#888' }}>Transfer now, or when your order arrives.</div></div>
            </button>

            {/* One option, two moments: now with the slip, or at the door without one. */}
            {byTransfer && (
              <div className="co-pick" role="radiogroup" aria-label="When to transfer" style={{ gridTemplateColumns: '1fr', gap: 8, margin: '8px 0 0 12px', paddingLeft: 14, borderLeft: '2px solid #ddd', borderRadius: 0 }}>
                {[['bank', 'Transfer now', 'Attach the slip'], ['transfer_later', 'Transfer upon delivery', 'Nothing to pay now']].map(([k, t, d]) => (
                  <button key={k} type="button" role="radio" aria-checked={payMethod === k} className={'co-opt' + (payMethod === k ? ' on' : '')} onClick={() => setPayMethod(k)}>
                    <span className="dot" />
                    <span className="txt"><b>{t}</b><small>{d}</small></span>
                  </button>
                ))}
              </div>
            )}
            {payMethod === 'transfer_later' && (
              <div style={{ border: '1px solid #cfe3d6', background: '#f0fbf5', borderRadius: 10, padding: '12px 14px', marginTop: 10, fontSize: 13, color: '#2c7a54' }}>
                When your order arrives, transfer <b>{money(total)}</b> to our BML account <b>{BANK.account}</b> ({BANK.name}) and show the slip to the delivery team.
              </div>
            )}

            {payMethod === 'bank' && <>
            {/* Where to send the money. Shown before ordering, not after, because
                the slip has to be attached before the order can be placed. */}
            <div className="co-bank">
              <div className="co-bank-top">
                <span className="co-bank-mark">BML</span>
                <div>
                  <div className="co-bank-k">Transfer to</div>
                  <div className="co-bank-name">{BANK.name}</div>
                </div>
              </div>
              <div className="co-bank-acc">
                <div>
                  <div className="co-bank-k">Account number</div>
                  <div className="co-bank-no">{BANK.account}</div>
                </div>
                <button type="button" className={'co-copy' + (copied === 'acc' ? ' done' : '')} onClick={() => copyText(BANK.account, 'acc')}>
                  {copied === 'acc' ? <><CheckCircle2 size={15} /> Copied</> : 'Copy'}
                </button>
              </div>
              <div className="co-bank-amt"><span>Amount to transfer</span><b>{money(total)}</b></div>
            </div>

            {/* The slip. Required — an order with no proof of payment is one
                somebody has to chase. */}
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Transfer slip <span style={{ color: '#E24B4A' }}>*</span></div>
              {slips.map((sl, i) => (
                <div key={sl.url} style={{ display: 'flex', alignItems: 'center', gap: 12, border: '1px solid #cfe8db', background: '#f4fbf7', borderRadius: 10, padding: '10px 12px', marginBottom: 8 }}>
                  {sl.type?.startsWith('image/')
                    ? <img src={sl.url} alt="" style={{ width: 54, height: 54, objectFit: 'contain', background: '#fff', borderRadius: 8, border: '1px solid #e6e0d6' }} />
                    : <span style={{ fontSize: 24 }}>📄</span>}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#1D8A5B' }}>{slips.length > 1 ? `Slip ${i + 1} attached` : 'Slip attached'}</div>
                    <div style={{ fontSize: 11.5, color: '#8a8278', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sl.name}</div>
                    {sl.amount != null && <div style={{ fontSize: 11.5, fontWeight: 700, color: '#8a8278', marginTop: 2 }}>Reads {money(sl.amount)}</div>}
                  </div>
                  <button type="button" onClick={() => setSlips(a => a.filter(x => x.url !== sl.url))}
                    style={{ background: 'none', border: '1px solid #e6e0d6', borderRadius: 7, padding: '5px 10px', cursor: 'pointer', fontSize: 12, color: '#888', fontFamily: 'inherit' }}>Remove</button>
                </div>
              ))}
              {slips.length > 0 && slips.every(x => x.amount != null) && (() => {
                const paid = slips.reduce((t, x) => t + num(x.amount), 0)
                return Math.abs(paid - total) < 1
                  ? <div style={{ fontSize: 11.5, fontWeight: 700, color: '#1D8A5B', marginBottom: 8 }}>✓ Amount matches your total</div>
                  : <div style={{ fontSize: 11.5, fontWeight: 700, color: '#b8740a', marginBottom: 8 }}>Slips read {money(paid)} of {money(total)} — we'll double-check</div>
              })()}
              {slips.length < 5 && (
                <label style={{ display: 'block', border: '1.5px dashed #d9cfc0', borderRadius: 10, padding: slips.length ? '10px 14px' : '16px 14px', textAlign: 'center', cursor: slipBusy ? 'wait' : 'pointer', background: '#fff' }}>
                  <input type="file" accept="image/*,application/pdf" style={{ display: 'none' }} disabled={slipBusy}
                    onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) attachSlip(f) }} />
                  <div style={{ fontSize: 13.5, fontWeight: 700, color: '#8a6a2a' }}>{slipBusy ? 'Uploading…' : slips.length ? '+ Add another slip' : 'Attach your transfer slip'}</div>
                  <div style={{ fontSize: 12, color: '#a79a80', marginTop: 3 }}>{slips.length ? 'If you paid in more than one transfer' : 'A screenshot or PDF from your banking app'}</div>
                </label>
              )}
              {slipError && <div style={{ fontSize: 12, color: '#E24B4A', marginTop: 6 }}>{slipError}</div>}
              {!slips.length && <div style={{ fontSize: 12, color: '#a79a80', marginTop: 6 }}>Your order can't be placed until the slip is attached.</div>}
            </div>
            </>}

            {/* Cash — no slip; paid in person on delivery or at pickup. */}
            <button type="button" onClick={() => setPayMethod('cash')}
              style={{ width: '100%', textAlign: 'left', border: `1.5px solid ${payMethod === 'cash' ? '#111' : '#ddd'}`, borderRadius: 8, padding: '14px 15px', display: 'flex', alignItems: 'center', gap: 10, background: '#fff', cursor: 'pointer', fontFamily: 'inherit', marginTop: 8 }}>
              <span style={{ width: 16, height: 16, borderRadius: '50%', border: payMethod === 'cash' ? '5px solid #111' : '1.5px solid #bbb', flexShrink: 0 }} />
              <div><div style={{ fontWeight: 700, fontSize: 14 }}>Pay with cash</div><div style={{ fontSize: 12.5, color: '#888' }}>{pickup ? 'Pay when you collect from the store.' : 'Pay in cash when your order arrives.'}</div></div>
            </button>
            {payMethod === 'cash' && (
              <div style={{ border: '1px solid #cfe3d6', background: '#f0fbf5', borderRadius: 10, padding: '12px 14px', marginTop: 10, fontSize: 13, color: '#2c7a54' }}>
                💵 Please have <b>{money(total)}</b> ready in cash {pickup ? 'when you collect your order.' : 'for the delivery team.'} We'll confirm your order on WhatsApp.
                <div style={{ marginTop: 6 }}>Need change? Write what you'll pay with under <b>Note</b> below, and we'll bring your change.</div>
              </div>
            )}

            <div style={{ border: '1px solid #eee', borderRadius: 8, padding: '14px 15px', display: 'flex', alignItems: 'center', gap: 10, marginTop: 8, opacity: 0.55 }}>
              <span style={{ width: 16, height: 16, borderRadius: '50%', border: '1.5px solid #ccc' }} />
              <div><div style={{ fontWeight: 700, fontSize: 14 }}>Card payment</div><div style={{ fontSize: 12.5, color: '#888' }}>Coming soon</div></div>
            </div>
            </div>
          </div>

          {/* NOTE: straight after Payment, which sends cash shoppers here for change */}
          <div className="co-sec">
            <label className="co-h" htmlFor="co-order-note" style={{ display: 'block' }}>Note <span style={{ fontWeight: 400, fontSize: 12.5, color: '#888' }}>(optional)</span></label>
            <textarea id="co-order-note" className="co-note" style={{ marginTop: 0 }} rows={3} maxLength={500} value={note} onChange={e => setNote(e.target.value)} />
          </div>

          {tried && !detailsComplete && (
            <div style={{ fontSize: 12.5, color: '#b8740a', textAlign: 'center', margin: '2px 0 -4px' }}>
              Please add your {[...missing, ...(payMethod ? [] : ['payment method'])].join(', ').replace(/, ([^,]*)$/, ' and $1')} to continue.
            </div>
          )}
          {tried && detailsComplete && !payMethod && (
            <div style={{ fontSize: 12.5, color: '#b8740a', textAlign: 'center', margin: '2px 0 -4px' }}>
              Select a payment method to continue.
            </div>
          )}
          {detailsComplete && payMethod === 'bank' && !slips.length && (
            <div style={{ fontSize: 12.5, color: '#b8740a', textAlign: 'center', margin: '2px 0 -4px' }}>
              Attach your transfer slip to place the order.
            </div>
          )}
          <p className="co-agree">
            By placing your order you agree to our <a href="/terms" target="_blank" rel="noreferrer">Terms &amp; Conditions</a> and
            our <a href="/refund-policy" target="_blank" rel="noreferrer">Refund, Return &amp; Cancellation Policy</a>.
            Opened or built sets can only be returned if they arrived damaged, faulty or wrong.
          </p>
          <button className={'co-pay' + (canPlace ? '' : ' wait')} disabled={placing} onClick={tryPay}>{placing ? 'Placing…' : `${payLater ? 'Place order' : 'Pay now'} · ${money(total)}`}</button>
          <div style={{ textAlign: 'center', marginTop: 14 }}>
            <button onClick={() => navigate('/cart')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#888', fontSize: 13, fontFamily: 'inherit', textDecoration: 'underline' }}>Return to cart</button>
          </div>
        </div></div>

        {/* RIGHT — grey order summary */}
        <div className="co-right"><div className="co-right-in">
          <div className="co-sumhead">
            <div style={{ fontWeight: 800, fontSize: 16 }}>Order summary</div>
            <button type="button" className="co-editcart" onClick={() => navigate('/cart')}><ArrowLeft size={13} /> Edit cart</button>
          </div>
          {cart.map(it => (
            <div key={it.id} className="co-item">
              <div className="th" onClick={() => navigate(`/product/${it.id}`)} style={{ cursor: 'pointer' }}><ProductImage src={it.photo_url} name={it.name} style={{ width: 118, height: 118, borderRadius: 12, border: '1px solid #e6e0d6' }} /><span className="qb">{it.qty}</span></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <a {...linkTo(navigate, `/product/${it.id}`)} style={{ display: 'block', fontSize: 14, fontWeight: 600, color: 'inherit', textDecoration: 'none' }}>{it.name}</a>
                <button type="button" className="co-remove" onClick={() => removeFromOrder(it.id)}><Trash2 size={13} /> Remove</button>
              </div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>{money(num(it.price) * it.qty)}</div>
            </div>
          ))}

          <div className="co-coupon">
            <input value={coupon} onChange={e => setCoupon(e.target.value)} placeholder="Gift card or discount code" />
            <button disabled={checking || !coupon.trim()} onClick={() => applyCoupon()}>{checking ? '…' : 'APPLY'}</button>
          </div>
          {couponMsg && <div style={{ fontSize: 12, margin: '-10px 0 14px', color: applied || couponMsg.startsWith('✓') ? '#1D9E75' : '#E24B4A', fontWeight: 600 }}>{!applied || couponMsg.startsWith('✓') ? couponMsg : joyWins ? `✓ Your ${pickedBirthday ? 'birthday ' : ''}voucher saves more than ${applied.code}, so we used that` : `✓ ${applied.code} applied`}</div>}

          {/* Joy Club vouchers — tick to use, or an invitation to join */}
          {joyRules?.enabled && joy.vouchers.length > 0 && (
            <div className="co-joy">
              <div className="co-joy-h">{joyRules.club} vouchers</div>
              {joy.vouchers.map(v => (
                <label key={v.code} className={'co-joy-v' + (joyBlock ? ' off' : '')}>
                  <input type="checkbox" disabled={!!joyBlock} checked={!joyBlock && picked.includes(v.code)} onChange={() => togglePick(v)} />
                  <b>{v.kind === 'percent' ? `${num(v.value)}% off` : money(v.value)}</b>
                  <span>{v.source === 'birthday' ? 'Birthday' : v.source === 'tier' ? 'Tier reward' : 'Voucher'} · until {new Date(v.expires_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
                </label>
              ))}
              {joyBlock ? <div className="co-joy-note">{joyBlock}</div>
                : applied && joyWorth > 0 && !joyWins ? <div className="co-joy-note">{applied.code} saves you more, so your voucher isn’t used on this order</div>
                : applied ? <div className="co-joy-note">A code and a voucher don’t add up. You always get the bigger one.</div> : null}
            </div>
          )}
          {joyRules?.enabled && !user && cartSubtotal >= num(joyRules.earn_per_mvr) && (
            <div className="co-joy co-joy-join">
              Join the <b>{joyRules.club}</b> and earn <b>{Math.floor(cartSubtotal / num(joyRules.earn_per_mvr))} {joyRules.points_name}</b> on this order.{' '}
              <button type="button" onClick={() => navigate('/account?next=checkout')}>Sign in or join</button>
            </div>
          )}

          <div className="co-row"><span>Subtotal</span><span>{money(cartSubtotal)}</span></div>
          {giftWrap && <div className="co-row"><span>Gift wrapping</span><span>{feeOrFree(GIFT_WRAP_FEE)}</span></div>}
          {/* Read back, so nobody pays for wrapping without seeing what they
              asked for — and can go back a page to change it. */}
          {giftWrap && giftNote.trim() && (
            <div className="co-row" style={{ alignItems: 'flex-start' }}>
              <span style={{ flexShrink: 0 }}>Wrapping</span>
              <span style={{ textAlign: 'right', fontStyle: 'italic', lineHeight: 1.5, maxWidth: '65%' }}>“{giftNote.trim()}”</span>
            </div>
          )}
          {note.trim() && (
            <div className="co-row" style={{ alignItems: 'flex-start' }}>
              <span style={{ flexShrink: 0 }}>Note</span>
              <span style={{ textAlign: 'right', fontStyle: 'italic', lineHeight: 1.5, maxWidth: '65%', overflowWrap: 'anywhere' }}>“{note.trim()}”</span>
            </div>
          )}
          <div className="co-row"><span>Delivery{via ? ` · ${zoneLabel}` : ''}</span><span style={{ color: '#1D9E75', fontWeight: 700 }}>FREE</span></div>
          {discount - joyOff > 0 && <div className="co-row" style={{ color: '#1D9E75' }}><span>Discount</span><span>−{money(discount - joyOff)}</span></div>}
          {joyOff > 0 && <div className="co-row" style={{ color: '#1D9E75' }}><span>{joyRules.club} voucher{picked.length > 1 ? 's' : ''}</span><span>−{money(joyOff)}</span></div>}
          <div className="co-tot"><span>Total</span><span><span className="usd">MVR</span>{money(total).replace('MVR ', '')}</span></div>

          {/* Where it is going, as it will be saved against the customer — so a
              wrong number or a missing landmark is caught before ordering. */}
          {(fullName || form.address || form.phone || form.boatName) && (
            <div style={{ borderTop: '1px solid #e6e0d6', marginTop: 16, paddingTop: 14 }}>
              <div style={{ fontSize: 11.5, fontWeight: 800, color: '#8a8278', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>
                {boat ? 'Deliver to boat' : 'Deliver to'}
              </div>
              {[
                ['Name', fullName],
                ['Contact number', form.phone],
                ...(boat
                  ? [['Going to', [form.address.replace(/[\s,]+$/, ''), form.island].filter(Boolean).join(', ')], ['Boat', form.boatName], ['Departs', form.boatTime ? new Date(form.boatTime).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : ''], ['Location', form.boatSpot], ['Boat phone', form.boatPhone]]
                  : [['Address', [form.address.replace(/[\s,]+$/, ''), form.island].filter(Boolean).join(', ')], ['Landmark', form.landmark]]),
              ].map(([k, v]) => (
                <div key={k} style={{ display: 'flex', gap: 12, justifyContent: 'space-between', padding: '3px 0', fontSize: 13 }}>
                  <span style={{ color: '#8a8278', flexShrink: 0 }}>{k}</span>
                  <span style={{ textAlign: 'right', fontWeight: 600, color: v ? '#0d1b2a' : '#c4bcb0' }}>{v || '—'}</span>
                </div>
              ))}
            </div>
          )}
        </div></div>
      </div>
    </div>
  )
}

// ── Order confirmed ─────────────────────────────────────────────────────────────
const prettyDay = d => {
  const t = d ? new Date(String(d).length === 10 ? d + 'T12:00:00' : d) : new Date()
  return t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

// A receipt the shopper can print or save as PDF, in the look of the order page.
// It is made before anybody has checked a payment, so it says what is still
// owed. Everything in it is escaped, and the print window runs no scripts.
function receiptHtml(o, biz) {
  const e = escapeHtml
  const at = window.location.origin
  const goods = (o.lines || []).reduce((t, l) => t + num(l.line), 0)
  const row = (k, v) => `<tr><td>${k}</td><td class="r">${v}</td></tr>`
  const fact = (k, ...v) => v.some(Boolean) ? `<div><span>${k}</span>${v.filter(Boolean).map(x => `<b>${e(x)}</b>`).join('')}</div>` : ''
  const lines = (o.lines || []).map(l => `<tr><td><b>${e(l.name)}</b>${l.wrap ? '' : `<span>Qty ${Number(l.qty) || 1}</span>`}</td><td class="r"><b>${e(money(l.line))}</b></td></tr>`).join('')
  const fonts = [400, 600, 800].map(w => `@font-face{font-family:Poppins;font-weight:${w};src:url(${at}/fonts/poppins-${w}.woff2) format('woff2')}`).join('')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Receipt ${e(o.invoice)}</title>
<style>${fonts}@page{margin:14mm}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:Poppins,'Helvetica Neue',Arial,sans-serif;color:#3D1414;max-width:640px;margin:36px auto;padding:0 24px;font-size:14px;line-height:1.5}
.top{display:flex;justify-content:space-between;align-items:center}.top img:first-child{width:120px}.top img:last-child{width:64px}
h1{font-size:32px;line-height:1.15;font-weight:800;letter-spacing:-.8px;color:#7E3434;margin:26px 0 4px}.sub{color:#5f4540}
.due{display:flex;justify-content:space-between;align-items:center;gap:16px;background:#FFF1DA;border-radius:14px;padding:14px 20px;margin:22px 0 0}.due b{font-weight:600}.due strong{font-size:20px;font-weight:800;white-space:nowrap}
.facts{display:grid;grid-template-columns:1fr 1fr;gap:18px 24px;margin:26px 0 10px}.facts span{display:block;font-size:13px;color:#80635c}.facts b{display:block;font-weight:600;overflow-wrap:anywhere}
table{width:100%;border-collapse:collapse;margin-top:14px;border-top:1px solid #f0e6da}tr{break-inside:avoid}td{padding:12px 0 0;vertical-align:top;color:#5f4540}.r{text-align:right;white-space:nowrap;padding-left:16px}
td b{font-weight:600;color:#3D1414}td span{display:block;font-size:13px;color:#80635c}.total td{font-size:16px;font-weight:600;color:#3D1414;vertical-align:baseline}.total .r{font-size:24px;font-weight:800;color:#7E3434}
.f{margin-top:36px;padding-top:16px;border-top:1px solid #f0e6da;font-size:13px;color:#80635c}</style></head>
<body><div class="top"><img src="${at}/logo-full.png?v=2" alt="${e(biz.name || "Brick's & Joy")}"><img src="${at}/faces/${o.payLater ? 'laughing' : 'wink'}.png" alt=""></div>
<h1>Receipt</h1><div class="sub">${e(o.invoice)} · ${e(prettyDay(o.date))}</div>
<div class="due"><b>${o.payLater ? `Not paid yet. ${o.cash ? 'Pay in cash' : 'Transfer'} when it arrives.` : 'We are checking your transfer slip.'}</b><strong>${e(money(o.total))}</strong></div>
<div class="facts">${fact('Customer', o.name, o.phone)}${fact('Deliver to', o.place || o.delivery, o.boat && o.boatName && `Boat: ${o.boatName}`)}${fact('Payment', o.method || (o.cash ? 'Cash on delivery' : 'Bank transfer'))}${o.payLater && !o.cash ? fact(`BML · ${e(BANK.name)}`, BANK.account) : ''}</div>
<table>${lines}</table>
<table>${Number(o.discount) > 0 ? row('Subtotal', e(money(goods))) + row('Discount', `−${e(money(o.discount))}`) : ''}${row('Delivery', 'Free')}
<tr class="total"><td>Total</td><td class="r">${e(money(o.total))}</td></tr></table>
<div class="f">${[biz.name || "Brick's & Joy", biz.reg_no && `Reg. ${biz.reg_no}`, biz.phone, biz.email].filter(Boolean).map(e).join(' · ')}</div>
</body></html>`
}

export function OrderConfirmed() {
  const { lastOrder, navigate, settings } = useShop()
  const [copied, setCopied] = useState(false)
  useEffect(() => { if (!lastOrder) navigate('/') }, []) // eslint-disable-line
  if (!lastOrder) return null
  const o = lastOrder
  const { cash, payLater, boat } = o
  const biz = { ...DEFAULT_BUSINESS, ...(settings?.business || {}) }
  const name = String(o.name || '').trim().split(/\s+/)[0]
  const goods = (o.lines || []).reduce((t, l) => t + num(l.line), 0)
  const later = payLater && !cash
  const tel = String(biz.phone || '').replace(/[^\d+]/g, '')
  const copyAccount = () => navigator.clipboard?.writeText(BANK.account)
    .then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800) }, () => {})

  const steps = [
    payLater
      ? ['Order received', prettyDay(o.date)]
      : ['Order and transfer slip received', prettyDay(o.date)],
    payLater
      ? ['We confirm your order', <>We'll contact you on <b>{o.phone}</b> about the delivery time.</>]
      : ['We check your payment', 'We confirm your order within 24 hours.'],
    [boat ? 'We bring it to your boat' : 'We bring it to your building entrance',
      cash ? <>Please have <b>{money(o.total)}</b> ready in cash.</>
        : later ? <>Transfer <b>{money(o.total)}</b> when it arrives and show the slip to the delivery team.</>
        : boat ? 'Before it leaves Malé.' : "We'll be in touch about the delivery time."],
  ]

  return (
    <div className="od-page">
      <div className="od-wrap">
        <div className="od-main">
          <img className="od-heart" src={payLater ? '/faces/laughing.png' : '/faces/wink.png'} alt="" width="96" height="94" />
          <h1 className="od-title">{payLater ? 'Your order is in.' : "We're checking your payment."}</h1>
          <p className="od-sub">
            Thank you{name ? `, ${name}` : ''}! {payLater ? "There's nothing to pay now." : 'Your order is saved.'}
          </p>

          <h2 className="od-h2">What happens next</h2>
          <ol className="od-steps">
            {steps.map(([t, d], i) => (
              <li key={t} className={i === 0 ? 'done' : i === 1 ? 'now' : ''}>
                <span className="od-dot">{i === 0 ? <Check size={15} strokeWidth={3} /> : i + 1}</span>
                <div><b>{t}</b><span>{d}</span></div>
              </li>
            ))}
          </ol>

          {later && (
            <div className="od-bank">
              <div><span>BML · {BANK.name}</span><b>{BANK.account}</b></div>
              <button type="button" onClick={copyAccount} aria-live="polite">{copied ? 'Copied' : 'Copy number'}</button>
            </div>
          )}

          <div className="od-btns">
            <button className="od-btn" onClick={() => navigate('/products')}>Keep shopping</button>
            <button className="od-btn line" onClick={() => printHtml(receiptHtml(o, biz), { closeAfter: false })}><Download size={17} /> Download receipt</button>
          </div>
        </div>

        <aside className="od-card">
          <div className="od-top">
            <div><span>Order number</span><b>{o.invoice}</b></div>
            <span className={'od-chip' + (payLater ? '' : ' wait')}>{payLater ? 'Order received' : 'Payment under review'}</span>
          </div>
          <div className="od-lines">
            {(o.lines || []).map((l, i) => (
              <div key={i} className="od-line">
                {l.wrap
                  ? <span className="od-pic wrap"><Gift size={24} strokeWidth={1.6} /></span>
                  : <ProductImage className="od-pic" src={l.photo} name={l.name} size={320} />}
                <div><b>{l.name}</b>{!l.wrap && <span>Qty {Number(l.qty) || 1}</span>}</div>
                <span className="od-price">{money(l.line)}</span>
              </div>
            ))}
          </div>
          <div className="od-sums">
            {Number(o.discount) > 0 && <>
              <div><span>Subtotal</span><span>{money(goods)}</span></div>
              <div><span>Discount</span><span>−{money(o.discount)}</span></div>
            </>}
            <div><span>Delivery</span><span>Free</span></div>
            <div className="od-total"><span>Total</span><span>{money(o.total)}</span></div>
          </div>
          <dl className="od-facts">
            <div><dt>Deliver to</dt><dd>{o.place || o.delivery}{boat && o.boatName ? <><br />Boat: {o.boatName}</> : null}</dd></div>
            <div><dt>Payment</dt><dd>{o.method || (cash ? 'Cash on delivery' : 'Bank transfer')}</dd></div>
          </dl>
        </aside>

        {(biz.phone || biz.email) && (
          <p className="od-help">Need help with this order?{' '}
            {biz.phone && <a href={`tel:${tel}`}>{biz.phone}</a>}{biz.phone && biz.email && ' or '}
            {biz.email && <a href={`mailto:${biz.email}`}>{biz.email}</a>}
          </p>
        )}
      </div>
    </div>
  )
}

// ── Upload a new slip (from the link in the email / SMS) ───────────────────────
export function UploadSlipPage() {
  const { loc, navigate } = useShop()
  const token = new URLSearchParams(loc.search || '').get('t') || ''
  const [info, setInfo] = useState(null)
  const [err, setErr] = useState('')
  const [slips, setSlips] = useState([])
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  useEffect(() => {
    if (!token) { setErr('This link is not valid'); return }
    supabase.shop('slip-info', { token }).then(({ data, error }) => {
      if (error || !data) setErr(error?.message || 'This link is not valid')
      else setInfo(data)
    })
  }, [token])

  async function pick(file) {
    if (!file) return
    setErr(''); setBusy(true)
    try {
      const { url, name } = await uploadImage(file, { prefix: 'web-slip', preset: SLIP })
      if (!url) throw new Error('Could not read that file')
      setSlips(a => (a.length >= 5 ? a : [...a, { url, name }]))
      readSlip(file).then(r => { if (r?.amount != null) setSlips(a => a.map(x => (x.url === url ? { ...x, amount: r.amount } : x))) }).catch(() => {})
    } catch (e) { setErr(e?.message || 'Could not upload the slip — please try again') }
    finally { setBusy(false) }
  }

  async function send() {
    if (!slips.length) return
    setBusy(true); setErr('')
    const known = slips.every(x => x.amount != null)
    const { error } = await supabase.shop('slip-upload', { token, slipUrls: slips.map(x => x.url), slipAmount: known ? slips.reduce((t, x) => t + (Number(x.amount) || 0), 0) : null })
    setBusy(false)
    if (error) setErr(error.message || 'Please try again')
    else setDone(true)
  }

  return (
    <div className="oc-page">
      <div className="oc-card">
        {done ? (
          <>
            <div className="oc-icon wait"><Clock size={34} strokeWidth={2.2} /></div>
            <h1 className="oc-title wait">Slip received</h1>
            <p className="oc-sub">Thank you! We'll check the payment for order <b>{info?.invoice}</b> and confirm shortly.</p>
            <button className="oc-btn2" onClick={() => navigate('/')}><ArrowLeft size={16} /> Return to store</button>
          </>
        ) : !info ? (
          <>
            <h1 className="oc-title" style={{ color: '#1a1206' }}>{err ? 'Link not available' : 'Loading…'}</h1>
            {err && <p className="oc-sub">{err}</p>}
            <button className="oc-btn2" onClick={() => navigate('/')}><ArrowLeft size={16} /> Return to store</button>
          </>
        ) : (
          <>
            <div className="oc-icon bad"><Upload size={32} strokeWidth={2.2} /></div>
            <h1 className="oc-title bad">Upload your transfer slip</h1>
            {info.kind === 'add'
              ? <p className="oc-sub">Hi {info.name || 'there'}, the transfer we've seen doesn't cover the full amount. Please upload one more slip for the rest — the slips you already sent are kept.</p>
              : <p className="oc-sub">Hi {info.name || 'there'}, we couldn't confirm the payment for your order from the slip you sent. Please upload a clear slip.</p>}
            {info.reason && <div className="oc-reason"><b>Reason:</b> {info.reason}</div>}
            <div className="oc-detail">
              <div className="oc-row oc-amt"><span>Amount</span><b>{money(info.total)}</b></div>
              <div className="oc-row"><span>Order number</span><span className="oc-pill">{info.invoice}</span></div>
              <div className="oc-row"><span>Account number</span><b>{BANK.account}</b></div>
              <div className="oc-row"><span>Account name</span><b>{BANK.name}</b></div>
            </div>
            {slips.map((sl, i) => (
              <div key={sl.url} className="oc-drop on" style={{ justifyContent: 'space-between' }}>
                <span>Slip {i + 1}: <b>{sl.name || 'slip'}</b></span>
                <button type="button" onClick={() => setSlips(a => a.filter(x => x.url !== sl.url))} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#c62828', fontWeight: 700, fontFamily: 'inherit' }}>Remove</button>
              </div>
            ))}
            {slips.length < 5 && (
              <label className="oc-drop">
                <input type="file" accept="image/*,.pdf" hidden disabled={busy} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; pick(f) }} />
                <Upload size={18} />
                {busy && !slips.length ? 'Uploading…' : slips.length ? '+ Add another slip' : 'Choose slip (photo or PDF)'}
              </label>
            )}
            {err && <div className="oc-err">{err}</div>}
            <button className="oc-btn" disabled={!slips.length || busy} onClick={send}>{busy && slips.length ? 'Sending…' : slips.length > 1 ? `Send ${slips.length} slips` : 'Send slip'}</button>
          </>
        )}
      </div>
    </div>
  )
}

// ── Wishlist ────────────────────────────────────────────────────────────────────
export function Wishlist() {
  const { products, wishlist, loading, navigate } = useShop()
  const items = products.filter(p => wishlist.includes(p.id))
  if (loading) return <Loading />
  return (
    <div className="wl">
      <style>{WISHLIST_CSS}</style>
      <div className="wl-top">
        <h1 className="wl-h">Wishlist</h1>
      </div>
      {items.length === 0 ? (
        <div className="wl-empty">
          <div className="wl-art">
            <svg className="wl-heart" viewBox="0 0 24 24" width="34" height="34" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.1 4.3 2.4.7-1.3 2.2-2.4 4.3-2.4 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z" fill="#ef5f9f" /></svg>
            <TierBrick level={1} size={110} />
          </div>
          <div className="wl-t">Your wishlist is empty</div>
          <p>Tap the <Heart size={14} style={{ verticalAlign: '-2px' }} /> on any toy to save it here for later.</p>
          <div className="wl-btns">
            <button className="wl-btn" onClick={() => navigate('/products')}>Shop all toys</button>
            <button className="wl-btn ghost" onClick={() => navigate('/new-arrivals')}>New arrivals</button>
          </div>
        </div>
      ) : <div className="na-grid">{items.map(p => <Tile key={p.id} p={p} cart />)}</div>}
    </div>
  )
}

const WISHLIST_CSS = `
  /* as wide as the home page's shelves, so the toys are the same size */
  .wl{ width:min(1660px, 84%); margin:0 auto; padding:34px 0 90px; }
  @media(max-width:1024px){ .wl{ width:92%; padding:24px 0 60px; } }
  @media(max-width:640px){ .wl{ width:94%; } }
  .wl .na-grid{ width:100%; margin:0; row-gap:28px; }
  .wl .na-acts{ opacity:1; transform:none; }
  .wl-cart{ width:44px; height:44px; margin-top:10px; padding:0; border:0; border-radius:50%; background:#111; color:#fff; display:flex; align-items:center; justify-content:center; cursor:pointer; transition:opacity .15s, transform .12s; }
  .wl-cart:hover{ opacity:.85; } .wl-cart:active{ transform:scale(.94); }
  .wl-cart:disabled{ background:#e7e1d6; color:#7a7268; cursor:not-allowed; opacity:1; transform:none; }
  .wl-top{ display:flex; align-items:baseline; gap:14px; margin:6px 0 26px; }
  .wl-h{ font-size:20px; font-weight:900; text-transform:uppercase; letter-spacing:-.2px; margin:0; transform:scaleY(1.12); transform-origin:left; color:#0d1b2a; }
  .wl-empty{ background:#fff; border:1px solid #e8e3db; padding:56px 24px 60px; text-align:center; }
  .wl-art{ position:relative; display:inline-block; margin-bottom:18px; }
  .wl-art svg:last-child{ filter:drop-shadow(0 10px 16px rgba(0,0,0,.12)); }
  .wl-heart{ position:absolute; top:-6px; right:-18px; animation:wlBeat 1.6s ease-in-out infinite; }
  @keyframes wlBeat{ 0%,100%{ transform:scale(1) rotate(12deg); } 15%{ transform:scale(1.18) rotate(12deg); } 30%{ transform:scale(1) rotate(12deg); } 45%{ transform:scale(1.12) rotate(12deg); } }
  .wl-t{ font-size:17px; font-weight:900; text-transform:uppercase; color:#0d1b2a; margin-bottom:8px; }
  .wl-empty p{ font-size:14px; color:#6f6860; margin:0 0 24px; }
  .wl-btns{ display:flex; gap:10px; justify-content:center; flex-wrap:wrap; }
  .wl-btn{ background:#111; color:#fff; border:1px solid #111; padding:13px 30px; font-weight:700; font-size:13px; cursor:pointer; font-family:inherit; transition:opacity .15s, transform .12s; }
  .wl-btn.ghost{ background:#fff; color:#111; }
  .wl-btn:hover{ opacity:.85; } .wl-btn:active{ transform:scale(.97); }
  @media (prefers-reduced-motion: reduce){ .wl-heart{ animation:none; } }
`

// ── Account ─────────────────────────────────────────────────────────────────────
// Why Google sign-in sent somebody back (?auth_error= in the address). Only
// reasons the server gives are shown: anyone can write a link with other words in it.
const GOOGLE_ERRORS = {
  'Staff sign in to the back office with their email and password': 'Staff accounts can’t log in with Google. Use your email and password above.',
  'That email has an account here that was never confirmed — finish that first, or reset its password': 'That email has an account here that was never confirmed. Log in with its password to finish it, or tap Forgot password.',
  'That sign-in link expired — try again': 'That Google login expired. Please try again.',
  'That Google account has an unverified email': 'That Google account’s email is not verified with Google yet.',
}
function readGoogleError() {
  const why = new URLSearchParams(window.location.search).get('auth_error')
  if (!why) return ''
  return Object.entries(GOOGLE_ERRORS).find(([k]) => k === why)?.[1] || 'Google login did not work. Please try again.'
}

export function AccountPage() {
  // The Admin looking at a member's account page
  const { user } = useShop()
  const [viewAs, setViewAs] = useState(readViewAs)
  return viewAs && user ? <ViewAs id={viewAs} onExit={() => setViewAs(null)}><Account /></ViewAs> : <Account />
}

function Account() {
  const { user, signIn, signOut, navigate, settings, loc } = useShop()
  const sub = (loc?.path || '').split('/')[2] || ''
  const [profile, setProfile] = useState({ full_name: '', phone: '', email: '', dob: '', region: 'Maldives', news_opt_in: false, island: '', address: '', notes: '' })
  const [orders, setOrders] = useState([])
  const [loaded, setLoaded] = useState(false)
  // email/password auth
  const [mode, setMode] = useState('login')
  const [auth, setAuth] = useState({ first: '', last: '', dob: '', phone: '', email: '', password: '', marketing: false })
  const [showPw, setShowPw] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(readGoogleError)
  const [info, setInfo] = useState('')
  // Shown once: a reload or a shared link should not bring the message back
  useEffect(() => {
    const url = new URL(window.location.href)
    if (!url.searchParams.has('auth_error')) return
    url.searchParams.delete('auth_error')
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
  }, [])
  const [needsConfirm, setNeedsConfirm] = useState(false)   // signed up but never confirmed
  // Signed up: waiting for the 6-digit code from the email (only this once)
  const [codeFor, setCodeFor] = useState('')
  const [code, setCode] = useState('')
  const setA = (k, v) => { setAuth(a => ({ ...a, [k]: v })); setErr(''); setInfo('') }
  // Which sign-in ways the server offers; Google and phone only show when set up
  const [providers, setProviders] = useState({ password: true, google: false, phone: false })
  useEffect(() => {
    if (user) return
    supabase.auth.providers().then(({ data }) => { if (data) setProviders(p => ({ ...p, ...data })) })
  }, [user])

  // The Joy Club: rules, and this shopper's membership (null until they join)
  const [joyReal, setJoy] = useState(null)
  // One switch for news & offers: a Joy Club member who said yes when joining
  // has it on in My details too (and on their back-office customer record)
  const memberOptIn = !!joyReal?.member?.member?.opt_in
  useEffect(() => {
    if (loaded && memberOptIn && !profile.news_opt_in) saveProfile({ news_opt_in: true })
  }, [loaded, memberOptIn]) // eslint-disable-line

  // Staff can preview any tier (Back office → Joy Club → Preview)
  const [previewTier, setPreviewTierState] = useState(readTierPreview)
  const pickPreview = i => { setTierPreview(i); setPreviewTierState(i) }
  const joy = joyReal && joyReal.staff && previewTier != null && joyReal.rules?.tiers?.length
    ? previewJoy(joyReal, previewTier, profile.full_name)
    : joyReal
  const pvBar = joy?.preview != null ? <PreviewBar joy={joy} onPick={pickPreview} /> : null
  useEffect(() => {
    if (!user) { setJoy(null); return }
    supabase.loyalty.get('me').then(({ data }) => setJoy(data || null))
    // Came here from checkout to sign in: go straight back
    if (new URLSearchParams(window.location.search).get('next') === 'checkout') navigate('/checkout')
  }, [user]) // eslint-disable-line

  useEffect(() => {
    if (!user) { setLoaded(true); return }
    supabase.from('customer_profiles').select('*').eq('id', user.id).maybeSingle().then(({ data }) => {
      setProfile({
        full_name: data?.full_name || user.user_metadata?.full_name || '',
        phone: data?.phone || user.user_metadata?.phone || '', island: data?.island || '',
        email: data?.email && !/@phone\./.test(data.email) ? data.email : (/@phone\./.test(user.email || '') ? '' : user.email || ''),
        dob: (data?.dob || user.user_metadata?.dob || '').slice(0, 10), region: data?.region || 'Maldives',
        news_opt_in: data?.news_opt_in != null ? !!data.news_opt_in : !!user.user_metadata?.marketing,
        address: data?.address || '', notes: data?.notes || '',
      })
      setLoaded(true)
    })
    supabase.from('orders').select('*').eq('customer_id', user.id).order('order_date', { ascending: false }).then(({ data }) => setOrders(data || []))
  }, [user])


  async function saveProfile(over) {
    const profile_ = over ? { ...profile, ...over } : profile
    if (over) setProfile(profile_)
    return writeProfile(profile_)
  }
  async function writeProfile(profile) {
    const { error } = await supabase.from('customer_profiles').upsert({
      id: user.id, ...profile, email: profile.email || user.email, dob: profile.dob || null, updated_at: new Date().toISOString(),
    }, { onConflict: 'id' })
    // also mirror into the back-office Customers list so staff can see & message them
    const addr = [profile.address, profile.island].filter(Boolean).join(', ')
    const cust = {
      id: user.id, name: profile.full_name || user.user_metadata?.full_name || 'Customer', phone: profile.phone || null,
      email: profile.email || (/@phone\./.test(user.email || '') ? null : user.email), address: addr || null,
      dob: profile.dob || null, news_opt_in: !!profile.news_opt_in,
    }
    let { error: cErr } = await supabase.from('customers').upsert(cust, { onConflict: 'id' })
    while (cErr && dropMissingCol(cErr, cust)) { cErr = (await supabase.from('customers').upsert(cust, { onConflict: 'id' })).error }
    // keep the Joy Club card in step: name, the offers switch, and the birthday
    // month from the date of birth if none is set yet
    if (!error && joyReal?.member) {
      const mem = joyReal.member.member || {}
      const birthday = profile.dob && !mem.birthday_day && (!mem.birthday_month || mem.birthday_month === Number(profile.dob.slice(5, 7))) ? profile.dob : undefined
      const { data } = await supabase.loyalty.post('me', { name: profile.full_name || undefined, opt_in: !!profile.news_opt_in, birthday, region: profile.region || 'Maldives' })
      if (data) setJoy(j => ({ ...j, member: data }))
    }
    return error
  }

  // ── auth actions ──
  async function doSignup() {
    if (!auth.first.trim()) { setErr('Enter your name'); return }
    if (auth.phone.replace(/\D/g, '').length < 7) { setErr('Enter your phone number'); return }
    if (!auth.email || !auth.password) { setErr('Email and password are required'); return }
    if (auth.password.length < 8) { setErr('Password must be at least 8 characters'); return }
    setBusy(true); setErr(''); setInfo('')
    const { data, error } = await supabase.auth.signUp({
      email: auth.email.trim(), password: auth.password,
      options: { data: { full_name: auth.first.trim(), phone: auth.phone.trim() } },
    })
    setBusy(false)
    if (error) { setErr(error.message); return }
    if (!data.session) { setCode(''); setCodeFor(auth.email.trim()) }
    // if a session came back, onAuthStateChange signs them in automatically
  }
  async function doLogin() {
    if (!auth.email || !auth.password) { setErr('Enter your email and password'); return }
    setBusy(true); setErr(''); setInfo(''); setNeedsConfirm(false)
    const { error } = await supabase.auth.signInWithPassword({ email: auth.email.trim(), password: auth.password, shop: true })
    setBusy(false)
    if (!error) return
    // The password was right and the address was never confirmed. Saying so and
    // offering another email is the difference between a hurdle and a dead end —
    // the first message is easy to lose, and there is nothing else they can do.
    if (error.code === 'email_not_confirmed') { setNeedsConfirm(true); setErr(error.message); return }
    setErr(error.message)
  }

  async function resendConfirmation() {
    if (!auth.email) { setErr('Enter your email first'); return }
    setBusy(true); setErr('')
    await supabase.auth.resendConfirmation(codeFor || auth.email.trim())
    setBusy(false); setNeedsConfirm(false)
    if (codeFor) { setCode(''); setInfo('A new code is on its way.') } else { setCode(''); setCodeFor(auth.email.trim()) }
  }
  async function checkCode() {
    setBusy(true); setErr(''); setInfo('')
    const { error } = await supabase.auth.verifyEmailCode({ email: codeFor, code, password: auth.password })
    setBusy(false)
    if (error) setErr(error.message)
    // signed in: the account page takes over
  }
  // Opened from the "Choose a new password" email: ask for the new one
  const [resetting, setResetting] = useState(() => supabase.auth.hasRecoveryToken())
  const [newPw, setNewPw] = useState({ a: '', b: '' })
  async function saveNewPassword() {
    if (newPw.a.length < 8) { setErr('Password must be at least 8 characters'); return }
    if (newPw.a !== newPw.b) { setErr('The two passwords don’t match'); return }
    setBusy(true); setErr('')
    const { error } = await supabase.auth.updateUser({ password: newPw.a })
    setBusy(false)
    if (error) { setErr(error.message); return }
    setResetting(false); navigate('/account')
  }

  async function forgot() {
    if (!auth.email) { setErr('Enter your email first, then tap Forgot password'); return }
    setBusy(true); setErr(''); setInfo('')
    const { error } = await supabase.auth.resetPasswordForEmail(auth.email.trim(), { redirectTo: window.location.origin + '/account' })
    setBusy(false)
    if (error) setErr(error.message); else setInfo(`If ${auth.email.trim()} has an account, a link to choose a new password is on its way. Check your spam folder too.`)
  }

  if (resetting) {
    const pw = k => e => { setNewPw(v => ({ ...v, [k]: e.target.value })); setErr('') }
    return (
      <div className="sh-auth">
        <Logo className="sh-auth-logo" onClick={() => navigate('/')} onError={e => { e.target.style.display = 'none' }} />
        <div className="pg-in">
          <h1>Choose a new password</h1>
          <p className="sub">Pick a password with at least 8 characters.</p>
          <div className="sh-field" style={{ textAlign: 'left' }}>
            <label htmlFor="new-pw">New password</label>
            <div style={{ position: 'relative' }}>
              <input id="new-pw" type={showPw ? 'text' : 'password'} value={newPw.a} onChange={pw('a')} autoComplete="new-password" autoFocus style={{ width: '100%', paddingRight: 42 }} />
              <button type="button" onClick={() => setShowPw(s => !s)} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#999', display: 'flex' }}>{showPw ? <EyeOff size={17} /> : <Eye size={17} />}</button>
            </div>
          </div>
          <Field label="Type it again"><input type={showPw ? 'text' : 'password'} value={newPw.b} onChange={pw('b')} autoComplete="new-password" onKeyDown={e => e.key === 'Enter' && saveNewPassword()} /></Field>
          {err && <p className="sh-err">{err}</p>}
          <button className="sh-authbtn" disabled={busy} onClick={saveNewPassword}>{busy ? 'Saving…' : 'Save new password'}</button>
          {/expired/i.test(err) && (
            <p style={{ fontSize: 13, color: '#77706a', marginTop: 16 }}>
              <button className="sh-toggle-link" onClick={() => { setResetting(false); setErr(''); setMode('login') }}>Back to login</button> to ask for a new link.
            </p>
          )}
        </div>
      </div>
    )
  }

  // ── not signed in: sign up / log in ──
  if (!user) {
    const signup = mode === 'signup'
    return (
      <div className="sh-auth">
        <Logo className="sh-auth-logo" onClick={() => navigate('/')} onError={e => { e.target.style.display = 'none' }} />
        <div key={codeFor ? 'code' : mode} className="pg-in">
        {codeFor ? (<>
          <h1>Check your email</h1>
          <p className="sub">We sent a 6-digit code to <b>{codeFor}</b>. Enter it to finish creating your account — you only need to do this once.</p>
          <Field label="6-digit code"><input value={code} onChange={e => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setErr('') }} inputMode="numeric" autoComplete="one-time-code" autoFocus placeholder="123456"
            onKeyDown={e => { if (e.key === 'Enter' && code.length === 6 && !busy) checkCode() }} /></Field>
          {err && <p className="sh-err">{err}</p>}
          {info && <p className="sh-info">{info}</p>}
          <button className="sh-authbtn" disabled={busy || code.length !== 6} onClick={checkCode}>{busy ? 'Checking…' : 'Confirm'}</button>
          <p style={{ fontSize: 13, color: '#77706a', marginTop: 16, lineHeight: 1.6 }}>
            Can’t find it? Check your spam folder, or <button className="sh-toggle-link" disabled={busy} onClick={resendConfirmation}>send a new code</button>.
            <br /><button className="sh-toggle-link" onClick={() => { setCodeFor(''); setErr(''); setInfo(''); setMode('login') }}>Back to login</button>
          </p>
        </>) : (<>
        <h1>{signup ? 'Create your account' : 'Login'}</h1>
        <p className="sub">{signup ? 'One account to check out faster, save your details and track your orders.' : 'Log in to check out faster, save your picks & track your orders.'}</p>

        {signup && (
          <>
            <Field label="Name"><input value={auth.first} onChange={e => setA('first', e.target.value)} autoComplete="name" /></Field>
            <Field label="Phone number"><input value={auth.phone} onChange={e => setA('phone', e.target.value)} inputMode="tel" autoComplete="tel" placeholder="7xxxxxx" /></Field>
          </>
        )}
        <Field label="Email address"><input type="email" value={auth.email} onChange={e => setA('email', e.target.value)} autoComplete="email" /></Field>
        <div className="sh-field" style={{ textAlign: 'left' }}>
          <label htmlFor="auth-pw">Password</label>
          <div style={{ position: 'relative' }}>
            <input id="auth-pw" type={showPw ? 'text' : 'password'} value={auth.password} onChange={e => setA('password', e.target.value)} autoComplete={signup ? 'new-password' : 'current-password'}
              enterKeyHint={signup ? 'done' : 'go'} onKeyDown={e => { if (e.key === 'Enter' && !busy) (signup ? doSignup : doLogin)() }} style={{ width: '100%', paddingRight: 42 }} />
            <button type="button" onClick={() => setShowPw(s => !s)} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#999', display: 'flex' }}>{showPw ? <EyeOff size={17} /> : <Eye size={17} />}</button>
          </div>
        </div>
        {!signup && <button className="sh-toggle-link sh-forgot" onClick={forgot}>Forgot password?</button>}

        {err && <p className="sh-err">{err}</p>}
        {/* The one case where the error is not the end of it: the account exists
            and the password was right, and all that is missing is the link from
            an email that may well have been lost. */}
        {needsConfirm && (
          <button type="button" onClick={resendConfirmation} disabled={busy}
            style={{ background: 'none', border: 'none', padding: 0, marginTop: 6, color: '#E24B4A', fontWeight: 700, fontSize: 13, textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit' }}>
            Email me a code to finish signing up
          </button>
        )}
        {info && <p className="sh-info">{info}</p>}

        <button className="sh-authbtn" disabled={busy} onClick={signup ? doSignup : doLogin}>{busy ? 'Please wait…' : signup ? 'Create account' : 'Log in'}</button>

        <div className="sh-or">or</div>
        {/* Google needs its keys on the server; until then it says so instead of failing */}
        <button className="sh-google" onClick={() => providers.google ? signIn() : (setInfo(''), setErr('Signing in with Google is coming soon — please use your email for now.'))}><GoogleG /> {signup ? 'Sign up' : 'Log in'} with Google</button>

        <p style={{ fontSize: 13.5, color: '#77706a', marginTop: 18 }}>
          {signup ? 'Already have an account? ' : "Don't have an account? "}
          <button className="sh-toggle-link" onClick={() => { setMode(signup ? 'login' : 'signup'); setErr(''); setInfo('') }}>{signup ? 'Log in' : 'Sign up'}</button>
        </p>
        </>)}
        </div>
        <p style={{ marginTop: 14 }}>
          <button className="sh-toggle-link" style={{ color: '#b8740a' }} onClick={() => navigate('/products')}>Or keep shopping as a guest →</button>
        </p>
      </div>
    )
  }

  // ── signed in: dashboard ──
  const displayName = profile.full_name || user.user_metadata?.full_name || (user.email || '').replace(/@phone\..*$/, '').split('@')[0]
  const club = joy?.rules && (joy.rules.enabled || joy.staff) ? joy.rules : null

  // ── sub-pages: /account/rewards, /points, /overview, /refer, /addresses ──
  if (sub) {
    const member = club && joy?.member
    const setMember = m => setJoy(j => ({ ...j, member: m }))
    let body
    if (sub === 'orders' && !joy) body = <SubPage title="Orders" navigate={navigate}><OrdersPanel orders={orders} joy={null} navigate={navigate} /></SubPage>
    else if (sub === 'addresses') body = <SubPage title="Address book" navigate={navigate}><AddressesPanel page /></SubPage>
    else if (sub === 'details') body = <SubPage title="My details" navigate={navigate}><DetailsPanel profile={profile} loaded={loaded} onSave={saveProfile} /></SubPage>
    else if (!joy) body = <div className="sh-spin" />
    else if (!member) body = <SubPage title="Joy Club" navigate={navigate}><div className="rw-empty">Join the club from your account page first.</div></SubPage>
    else if (sub === 'rewards') body = <RewardsPage joy={joy} name={displayName} navigate={navigate} />
    else if (sub === 'points') body = <PointsPage joy={joy} navigate={navigate} />
    else if (sub === 'overview') body = <OverviewPage joy={joy} navigate={navigate} setMember={setMember} />
    else if (sub === 'refer') body = <ReferPage joy={joy} navigate={navigate} />
    else if (sub === 'orders') body = <SubPage title="Orders" navigate={navigate}><OrdersPanel orders={orders} joy={joy} navigate={navigate} /></SubPage>
    else body = <SubPage title="Not found" navigate={navigate}><div className="rw-empty">That page isn’t here.</div></SubPage>
    return <div className="acctp"><style>{ACCOUNT_CSS + TIER_CSS}</style>{pvBar}<div key={sub} className="pg-in">{body}</div></div>
  }

  return (
    <div className="acctp pg-in">
      <style>{ACCOUNT_CSS + TIER_CSS}</style>
      {pvBar}
      {club && joy.member && joy.preview == null && <ClaimPast key={joy.member.member.id} joy={joy} onMember={m => setJoy(j => ({ ...j, member: m }))} />}
      {/* full-width hero in the shopper's tier colour: name & menu · points and
          their tier character · tier benefits. Not a member yet: only the
          invitation to join. No club: no hero, the page is the cards below. */}
      {club && (() => {
        const lvl = joy.member ? Math.max(0, joy.member.tierIndex || 0) : 0
        const look = tierLook(lvl)
        const dark = lvl > 0
        return (
          <div className={'acctp-hero' + (dark ? ' dark' : '') + (joy.member ? '' : ' joining')} style={{ background: joy.member ? look.bg : '#ecebe8' }}>
            <div className="acctp-hero-in">
              {joy.member ? (<>
                <div className="acctp-left">
                  <div className="acctp-name">{displayName}</div>
                  {!joy.rules.enabled && <div className="joy-fine">Staff preview — the {club.club} is not open to customers yet.</div>}
                  <div className="acctp-menu">
                    <button onClick={() => navigate('/account/rewards')}>Rewards</button>
                    <button onClick={() => navigate('/account/points')}>Points history</button>
                    <button onClick={() => navigate('/account/overview')}>{club.club} overview</button>
                  </div>
                </div>
                <div className="acctp-mid">
                  <JoyPoints joy={joy} />
                  <div className="acctp-char"><TierBrick level={lvl} size={380} /></div>
                </div>
                <JoyTier joy={joy} />
              </>) : (
                <JoinCard rules={club} profile={profile} onJoined={(m, dob, optIn) => {
                  setJoy(j => ({ ...j, member: m }))
                  // the offers tick on the join card is the same thing as News & offers in My details
                  const over = { ...(dob && !profile.dob ? { dob } : {}), ...(optIn ? { news_opt_in: true } : {}) }
                  if (Object.keys(over).length) saveProfile(over)
                }} />
              )}
            </div>
          </div>
        )
      })()}

      {/* phones: the hero menu sits under the hero as plain rows */}
      {/* phones: the club's own pages, in the tier's colour, set apart from
          the account rows below */}
      {club && joy.member && (() => {
        const lvl = Math.max(0, joy.member.tierIndex || 0)
        return (
          <div className={'acctp-mmenu' + (lvl > 0 ? ' dark' : '')} style={{ background: tierLook(lvl).bg }}>
            <div className="mm-lbl">{club.club.toUpperCase()}</div>
            <button onClick={() => navigate('/account/rewards')}><span className="mm-i"><Gift size={17} /></span>Rewards <ChevronRight size={17} /></button>
            <button onClick={() => navigate('/account/points')}><span className="mm-i"><Clock size={17} /></span>Points history <ChevronRight size={17} /></button>
            <button onClick={() => navigate('/account/overview')}><span className="mm-i"><Sparkles size={17} /></span>{club.club} overview <ChevronRight size={17} /></button>
          </div>
        )
      })()}

      {/* lower: orders · address book, refer a friend, details, sign out */}
      <div className="acctp-lower">
        <div className="acc-d"><OrdersPanel orders={orders} joy={joy} navigate={navigate} /></div>

        <div className="acc-col">
          <div className="acc-lbl">Account</div>
          <button className="acc-link acc-m" onClick={() => navigate('/account/orders')}>
            <div><div className="acc-card-h">Orders</div></div>
            <ChevronRight size={18} />
          </button>
          <button className="acc-link" onClick={() => navigate('/account/details')}>
            <div><div className="acc-card-h">My details</div><div className="s">Name, phone, email, date of birth and news & offers.</div></div>
            <ChevronRight size={18} />
          </button>
          <button className="acc-link" onClick={() => navigate('/account/addresses')}>
            <div><div className="acc-card-h">Address book</div><div className="s">Save addresses and pick one at checkout with a single tap.</div></div>
            <ChevronRight size={18} />
          </button>
          {club && joy.member && (
            <button className="acc-link" onClick={() => navigate('/account/refer')}>
              <div><div className="acc-card-h">Refer a friend</div><div className="s">Bring a friend to the {club.club} and get {club.actions.referral} {club.points_name} when their first order is delivered.</div></div>
              <ChevronRight size={18} />
            </button>
          )}
          <button className="acctp-panel acctp-row" onClick={signOut}>
            <div><div className="t" style={{ color: '#E24B4A' }}>Sign out</div><div className="s">{/@phone\./.test(user.email || '') ? user.user_metadata?.phone || '' : user.email}</div></div>
            <LogOut size={17} color="#E24B4A" />
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Policy pages ────────────────────────────────────────────────────────────────
// Terms, refunds, delivery, privacy, payment security and about/contact. The
// words come from the back office (or the defaults in policies.js).
export function PolicyPage() {
  const { loc, settings, navigate } = useShop()
  const page = POLICY_PAGES.find(pg => pg.path === loc.path) || POLICY_PAGES[0]
  const b = { ...DEFAULT_BUSINESS, ...(settings.business || {}) }
  const wa = String(settings.whatsapp || '').replace(/[^\d]/g, '')
  const contact = [
    ['Registration number', b.reg_no],
    ['Address', b.address],
    ['WhatsApp', wa && <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer">+{wa}</a>],
    ['Email', b.email && <a href={`mailto:${b.email}`}>{b.email}</a>],
    ['Opening hours', b.hours],
    ['Instagram', instagramOf(settings) && <a href={instagramOf(settings)} target="_blank" rel="noreferrer">{instagramOf(settings) === INSTAGRAM ? HANDLE : instagramOf(settings).replace(/^https:\/\/(www\.)?/i, '')}</a>],
    ['Facebook', facebookOf(settings) && <a href={facebookOf(settings)} target="_blank" rel="noreferrer">{facebookOf(settings) === FACEBOOK ? HANDLE : facebookOf(settings).replace(/^https:\/\/(www\.)?/i, '')}</a>],
  ].filter(([, v]) => v)
  useEffect(() => { window.scrollTo(0, 0); document.title = `${page.title} — ${BRAND}` }, [page.path])
  return (
    <div className="pol">
      <aside className="pol-nav">
        {POLICY_PAGES.map(pg => (
          <button key={pg.key} className={pg.key === page.key ? 'on' : ''} onClick={() => navigate(pg.path)}>{pg.title}</button>
        ))}
      </aside>
      <article className="pol-body">
        <h1>{page.title}</h1>
        {page.key === 'about' && settings.slogan && <p className="pol-slogan">{settings.slogan}</p>}
        <PolicyBody text={policyText(page.key, settings)} />
        {page.key === 'about' && (
          <div className="pol-card">
            {contact.map(([k, v]) => <div key={k} className="pol-row"><span>{k}</span><b>{v}</b></div>)}
          </div>
        )}
      </article>
    </div>
  )
}
