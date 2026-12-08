import React, { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import {
  BANK, money, num, genInvoice, dropMissingCol, onSale, effPrice,
  useShop, ProductImage, ProductCard, Stars, VideoEmbed, QtyStepper, Field, feeOrFree, Logo
} from './core'
import {
  ArrowLeft, CheckCircle2, Gift, Truck, ShieldCheck, BatteryCharging, Boxes,
  Sparkles, ShoppingCart, Trash2, LogOut, Star, Package, ChevronRight, Eye, EyeOff, Heart
} from 'lucide-react'
import { localToday } from '../lib/dates'
import { netOf, sumNet } from '../lib/money'
import { uploadImage, SLIP } from '../lib/uploadImage'
import { readSlip } from '../lib/slipOcr'
import { sendEmail } from '../lib/emailer'
import CarReveal from './CarReveal'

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

const ageEmoji = a => {
  const s = String(a || '')
  if (/all|any/i.test(s)) return '🎁'
  if (/baby|infant/i.test(s)) return '🍼'
  const n = parseInt((s.match(/\d+/) || [])[0])   // first number in the label
  if (isNaN(n)) return '🎁'
  if (n <= 2) return '🍼'
  if (n <= 5) return '🧸'
  if (n <= 8) return '🚀'
  if (n <= 12) return '🎮'
  return '🎯'
}
const TILE_COLORS = ['#FFE7C2', '#D9F2E4', '#DCE9FF', '#F3E2FF', '#FFE0E0', '#E9F5C9', '#FDE8CF']

function Loading() { return <div className="sh-wrap"><div className="sh-spin" /></div> }

// Customer loyalty tiers (points = MVR spent). Perks are cosmetic/marketing.
const TIERS = [
  { name: 'Sprout', min: 0, emoji: '🌱', perks: ['Member prices', 'Order tracking'] },
  { name: 'Star', min: 1000, emoji: '⭐', perks: ['Birthday treat', 'Early sale access'] },
  { name: 'Super', min: 5000, emoji: '🚀', perks: ['Free gift wrapping', 'Priority delivery'] },
  { name: 'Legend', min: 15000, emoji: '👑', perks: ['VIP support', 'Exclusive drops'] },
]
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
  const { products, loading, navigate, settings } = useShop()
  const fresh = useMemo(() => products.filter(isNew).sort((a, b) => new Date(b.created_at) - new Date(a.created_at)), [products])
  const best = useMemo(() => [...products].sort(byBest), [products])
  if (loading) return <Loading />
  // The hero's New arrivals and Best sellers buttons scroll down to them
  // rather than leaving the page
  const open = link => () => {
    const el = { '/new-arrivals': 'new-arrivals', '/best-sellers': 'best-sellers' }[link]
    const to = el && document.getElementById(el)
    if (to) to.scrollIntoView({ behavior: 'smooth', block: 'start' }); else navigate(link)
  }
  return (<>
    {/* Edge to edge, under the see-through header */}
    <div className="sh-home-hero">
      <CarReveal cars={settings.hero_cars} onOpen={id => navigate(`/product/${id}`)}
        slides={(settings.hero_slides || []).map(sl => ({ ...sl, onClick: sl?.link ? open(sl.link) : null }))} />
    </div>
    <Shelf id="new-arrivals" label="New arrivals" title="The latest sets, just landed" list={fresh}
      empty="New sets are on the way. Check back soon." />
    <DriveOff />
    <Shelf id="best-sellers" label="Best sellers" title="The sets everyone is building" list={best} />
  </>)
}

// A centred mark, a small label and a headline over a grid of big pictures:
// 8 at first, 8 more each time Show more is pressed
const SHELF_STEP = 8
function Shelf({ id, label, title, list, empty, frame = true }) {
  const { navigate } = useShop()
  const [shown, setShown] = useState(SHELF_STEP)
  if (!list.length && !empty) return null
  return (
    <section className="na" id={id}>
      {frame && ['t l', 't r', 'b l', 'b r'].map(c => <i key={c} className={'na-frame ' + c} aria-hidden="true" />)}
      <img className="na-mark" src="/crema-heart.svg" alt="" />
      <div className="na-label">{label}</div>
      <h2>{title}</h2>
      {list.length ? (<>
        <div className="na-grid">
          {list.slice(0, shown).map((p, i) => (
            <div key={p.id} className="na-item" style={{ animationDelay: `${(i % SHELF_STEP) * 40}ms` }} onClick={() => navigate(`/product/${p.id}`)}>
              <div className="na-pic"><ProductImage src={p.photo_url} name={p.name} style={{ width: '100%', height: '100%', padding: '9%' }} /></div>
              <div className="na-name">{p.name}</div>
              <div className="na-price">{money(effPrice(p))}{onSale(p) && <s>{money(p.sell_price)}</s>}</div>
            </div>
          ))}
        </div>
        {list.length > shown && <button className="na-more" onClick={() => setShown(n => n + SHELF_STEP)}>Show more</button>}
      </>) : <div className="na-empty">{empty}</div>}
    </section>
  )
}

// Between the shelves: a McLaren seen from above. Tap it and it pulls away to
// the left, laying two tyre tracks behind it with the offer written between
// them. The tracks and words are uncovered exactly where the back wheels have
// been, so they appear to be left by the car.
const REAR = 0.8          // where the back wheels are, across the picture
function DriveOff() {
  const band = useRef(null), car = useRef(null), marks = useRef(null)
  const [state, setState] = useState('parked')     // parked | going | gone
  const go = () => {
    if (state !== 'parked') return
    const b = band.current, c = car.current, m = marks.current
    if (!b || !c || !m) return
    const W = c.offsetWidth, x0 = c.offsetLeft
    const D = x0 + W + 20                         // far enough to leave the band
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const T = reduce ? 1 : 2300
    setState('going')
    const t0 = performance.now()
    const frame = now => {
      const k = Math.min(1, (now - t0) / T)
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
          <span><Truck size={17} />Free Delivery Across Maldives</span>
          <i aria-hidden="true" />
          <span><Gift size={17} />Request For Gift Wrapping</span>
        </div>
      </div>
      <button className="do-car" ref={car} onClick={go} aria-label="Drive the car">
        <img src="/hero/p1-top.webp" alt="" draggable={false} />
      </button>
      {state === 'parked' && <span className="do-hint">Tap the car</span>}
    </div>
  )
}

// ── Shop by Age ─────────────────────────────────────────────────────────────────
export function ByAge() {
  const { products, loading, navigate } = useShop()
  const ages = useMemo(() => {
    const map = {}
    products.forEach(p => { if (p.age_range) map[p.age_range] = (map[p.age_range] || 0) + 1 })
    return Object.entries(map).sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
  }, [products])
  if (loading) return <Loading />
  return (
    <div className="sh-wrap">
      <h1 className="sh-h2" style={{ fontSize: 26 }}>Shop by age 🎈</h1>
      <p style={{ color: '#77706a', margin: '0 0 22px', maxWidth: 560, lineHeight: 1.6 }}>Not sure what to get? Pick the child's age and we'll show toys that are just right.</p>
      {ages.length === 0 ? <div className="sh-empty">No products yet.</div> : (
        <div className="sh-tiles" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(170px,1fr))' }}>
          {ages.map(([a, n], i) => (
            <button key={a} className="sh-tile" style={{ background: TILE_COLORS[i % TILE_COLORS.length], padding: '32px 16px' }} onClick={() => navigate(`/products?age=${encodeURIComponent(a)}`)}>
              <span className="emoji" style={{ fontSize: 38 }}>{ageEmoji(a)}</span>
              <span style={{ fontSize: 17 }}>Ages {a}</span>
              <span style={{ fontSize: 12, fontWeight: 600, color: '#8a7f6e' }}>{n} toy{n === 1 ? '' : 's'}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Product listing with filters ────────────────────────────────────────────────
// Pages the homepage buttons open: the product list with its order set
export const LISTS = {
  '/new-arrivals': { title: 'New arrivals', sort: 'new' },
  '/best-sellers': { title: 'Best sellers', sort: 'best' },
}

export function Listing() {
  const { products, loading, loc, navigate } = useShop()
  const preset = LISTS[loc.path]
  const base = preset ? loc.path : '/products'
  const params = new URLSearchParams(loc.search)
  const q = params.get('q') || ''
  const cat = params.get('cat') || ''
  const brand = params.get('brand') || ''
  const age = params.get('age') || ''
  const sort = params.get('sort') || preset?.sort || 'new'
  const minP = params.get('min') || ''
  const maxP = params.get('max') || ''

  const setParam = (k, v) => {
    const p = new URLSearchParams(loc.search)
    if (v) p.set(k, v); else p.delete(k)
    navigate(`${base}${p.toString() ? '?' + p.toString() : ''}`)
  }

  const brands = useMemo(() => Array.from(new Set(products.map(p => p.brand).filter(Boolean))).sort(), [products])
  const cats = useMemo(() => Array.from(new Set(products.map(p => p.category).filter(Boolean))).sort(), [products])

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase()
    let r = products.filter(p => {
      if (preset?.sort === 'new' && !isNew(p)) return false
      if (cat && p.category !== cat) return false
      if (brand && p.brand !== brand) return false
      if (age && p.age_range !== age) return false
      if (minP && num(p.sell_price) < num(minP)) return false
      if (maxP && num(p.sell_price) > num(maxP)) return false
      if (needle && !`${p.name} ${p.category} ${p.brand || ''} ${p.description || ''}`.toLowerCase().includes(needle)) return false
      return true
    })
    if (sort === 'price-asc') r = [...r].sort((a, b) => num(a.sell_price) - num(b.sell_price))
    else if (sort === 'price-desc') r = [...r].sort((a, b) => num(b.sell_price) - num(a.sell_price))
    else if (sort === 'rating') r = [...r].sort((a, b) => num(b.avg_rating) - num(a.avg_rating) || num(b.review_count) - num(a.review_count))
    else if (sort === 'best') r = [...r].sort(byBest)
    return r
  }, [products, q, cat, brand, age, sort, minP, maxP, preset])

  const hasFilters = q || cat || brand || age || minP || maxP
  if (loading) return <Loading />
  return (
    <div className="sh-wrap">
      <h1 className="sh-h2" style={{ fontSize: 24 }}>
        {q ? `Results for “${q}”` : age ? `Toys for ages ${age}` : cat || preset?.title || 'All toys'}
      </h1>

      <div className="sh-toolbar">
        <select className="sh-sel" value={cat} onChange={e => setParam('cat', e.target.value)}>
          <option value="">All categories</option>
          {cats.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <select className="sh-sel" value={brand} onChange={e => setParam('brand', e.target.value)}>
          <option value="">All brands</option>
          {brands.map(b => <option key={b} value={b}>{b}</option>)}
        </select>
        <input className="sh-inp" style={{ width: 90 }} type="number" min="0" placeholder="Min" value={minP} onChange={e => setParam('min', e.target.value)} />
        <input className="sh-inp" style={{ width: 90 }} type="number" min="0" placeholder="Max" value={maxP} onChange={e => setParam('max', e.target.value)} />
        <select className="sh-sel" value={sort} onChange={e => setParam('sort', e.target.value)}>
          <option value="new">Newest</option>
          <option value="price-asc">Price: low to high</option>
          <option value="price-desc">Price: high to low</option>
          <option value="rating">Top rated</option>
          <option value="best">Best sellers</option>
        </select>
        {hasFilters && <button className="sh-chip" onClick={() => navigate(base)}>Clear filters</button>}
        <span style={{ marginLeft: 'auto', color: '#9a9186', fontSize: 13 }}>{list.length} item{list.length === 1 ? '' : 's'}</span>
      </div>

      {list.length === 0 ? (
        <div className="sh-empty"><Package size={40} color="#e5dcc9" /><div style={{ marginTop: 10, fontWeight: 600 }}>Nothing matches these filters.</div></div>
      ) : <div className="sh-rack"><div className="sh-grid">{list.map(p => <ProductCard key={p.id} p={p} />)}</div></div>}
    </div>
  )
}

// ── Product detail ──────────────────────────────────────────────────────────────
export function ProductPage() {
  const { products, loc, navigate, addToCart, user, signIn, wishlist, toggleWish } = useShop()
  const id = loc.path.split('/').pop()
  const [fetched, setFetched] = useState(null)
  const [qty, setQty] = useState(1)
  const [reviews, setReviews] = useState([])
  const [rForm, setRForm] = useState({ rating: 5, comment: '' })
  const [rSaving, setRSaving] = useState(false)
  const [imgIdx, setImgIdx] = useState(0)
  const p = products.find(x => String(x.id) === String(id)) || fetched

  useEffect(() => {
    window.scrollTo(0, 0)
    if (!products.find(x => String(x.id) === String(id))) {
      supabase.from('shop_products').select('*').eq('id', id).single().then(({ data }) => setFetched(data || null))
    }
    supabase.from('product_reviews').select('*').eq('product_id', id).eq('approved', true).order('created_at', { ascending: false }).then(({ data }) => setReviews(data || []))
  }, [id, products])

  async function submitReview() {
    if (!rForm.comment.trim()) return
    setRSaving(true)
    const payload = {
      product_id: id, author_id: user?.id || null,
      author_name: user?.user_metadata?.full_name || user?.email?.split('@')[0] || 'Customer',
      rating: rForm.rating, comment: rForm.comment.trim(),
    }
    const { error } = await supabase.from('product_reviews').insert(payload)
    setRSaving(false)
    if (!error) { setReviews(r => [{ ...payload, created_at: new Date().toISOString() }, ...r]); setRForm({ rating: 5, comment: '' }) }
    else alert('Could not post review: ' + error.message)
  }

  if (!p) return <div className="sh-wrap"><div className="sh-spin" /></div>
  const low = Number(p.stock_qty) > 0 && Number(p.stock_qty) <= 3
  const avg = reviews.length ? reviews.reduce((s, r) => s + r.rating, 0) / reviews.length : num(p.avg_rating)
  return (
    <div className="sh-wrap">
      <button className="sh-crumb" onClick={() => navigate('/products')}><ArrowLeft size={16} /> Back to toys</button>
      <div className="sh-pd">
        <div>
          {(() => {
            const gallery = (Array.isArray(p.images) && p.images.length ? p.images : (p.photo_url ? [p.photo_url] : []))
            const main = gallery[imgIdx] || gallery[0] || p.photo_url
            return (
              <>
                <ProductImage src={main} name={p.name} style={{ width: '100%', aspectRatio: '1/1', borderRadius: 20, border: '1px solid #f0ebe3' }} />
                {gallery.length > 1 && (
                  <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                    {gallery.map((src, i) => (
                      <img key={i} src={src} alt="" onClick={() => setImgIdx(i)}
                        style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 10, cursor: 'pointer', border: i === imgIdx ? '2px solid #FFA500' : '1px solid #eee' }} />
                    ))}
                  </div>
                )}
              </>
            )
          })()}
          {p.video_url && <div style={{ marginTop: 14 }}><div style={{ fontSize: 12, fontWeight: 800, color: '#8a8278', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 7 }}><Sparkles size={14} color="#FFA500" /> Demo video</div><VideoEmbed url={p.video_url} /></div>}
        </div>

        <div className="sh-pd-info">
          {p.category && <span className="sh-cat">{p.category}</span>}
          <h1>{p.name}</h1>
          <Stars rating={avg} size={16} showValue count={reviews.length} />
          <div className="sh-pd-price">
            {money(effPrice(p))}
            {onSale(p) && <><span className="sh-was" style={{ fontSize: 17 }}>{money(p.sell_price)}</span>
              <span style={{ marginLeft: 8, fontSize: 13, fontWeight: 800, color: '#fff', background: '#E24B4A', padding: '3px 9px', borderRadius: 99 }}>Save {Math.round((1 - num(p.sale_price) / num(p.sell_price)) * 100)}%</span></>}
          </div>
          {p.brand && <div style={{ fontSize: 13.5, color: '#77706a' }}>Brand: {p.brand}{p.age_range ? ` · Ages ${p.age_range}` : ''}</div>}
          {low && <div className="sh-low" style={{ marginTop: 6 }}>Only {p.stock_qty} left in stock</div>}

          <div style={{ display: 'flex', gap: 12, alignItems: 'center', margin: '20px 0 8px' }}>
            <QtyStepper qty={qty} onChange={setQty} max={Number(p.stock_qty) || 99} />
            <button className="sh-btn sh-btn-o" style={{ flex: 1, justifyContent: 'center' }} onClick={() => addToCart(p, qty)}>
              Add to cart · {money(effPrice(p) * qty)}
            </button>
            <button className="sh-btn" title="Save to wishlist" onClick={() => toggleWish(p.id)}
              style={{ border: '1px solid #e6e0d6', background: '#fff', padding: '13px 15px' }}>
              <Heart size={18} color={wishlist?.includes(p.id) ? '#E24B4A' : '#77706a'} fill={wishlist?.includes(p.id) ? '#E24B4A' : 'none'} />
            </button>
          </div>

          {p.description && <div className="sh-panel"><h3><Boxes size={14} color="#FFA500" /> About this toy</h3><p>{p.description}</p></div>}
          {p.safety_warnings && <div className="sh-panel sh-warn"><h3><ShieldCheck size={14} color="#c0800a" /> Safety warnings</h3><p>{p.safety_warnings}</p></div>}
          {p.battery && <div className="sh-panel"><h3><BatteryCharging size={14} color="#FFA500" /> Batteries</h3><p>{p.battery}</p></div>}
          {p.materials && <div className="sh-panel"><h3><Package size={14} color="#FFA500" /> Materials</h3><p>{p.materials}</p></div>}
        </div>
      </div>

      {/* Reviews */}
      <div style={{ marginTop: 40, maxWidth: 760 }}>
        <h2 className="sh-h2" style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Star size={18} color="#f5a623" fill="#f5a623" /> Reviews</h2>
        <div className="sh-card2">
          {user ? (
            <>
              <div className="hd">Write a review</div>
              <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
                {[1, 2, 3, 4, 5].map(n => (
                  <button key={n} onClick={() => setRForm(f => ({ ...f, rating: n }))} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2 }}>
                    <Star size={26} color="#f5a623" fill={n <= rForm.rating ? '#f5a623' : 'none'} />
                  </button>
                ))}
              </div>
              <Field label="Your review"><textarea rows={3} value={rForm.comment} onChange={e => setRForm(f => ({ ...f, comment: e.target.value }))} placeholder="What did you think?" /></Field>
              <button className="sh-btn sh-btn-o" disabled={rSaving || !rForm.comment.trim()} onClick={submitReview}>{rSaving ? 'Posting…' : 'Post review'}</button>
            </>
          ) : (
            <div style={{ textAlign: 'center', padding: '6px 0' }}>
              <p style={{ color: '#77706a', margin: '0 0 12px', fontSize: 14 }}>Sign in with Google to leave a review.</p>
              <button className="sh-btn sh-btn-d" onClick={signIn}>Sign in with Google</button>
            </div>
          )}
        </div>

        {reviews.length === 0 ? <p style={{ color: '#9a9186' }}>No reviews yet — be the first!</p> : reviews.map((r, i) => (
          <div key={i} className="sh-review">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <b style={{ fontSize: 14 }}>{r.author_name || 'Customer'}</b>
              <span style={{ fontSize: 12, color: '#b8ab97' }}>{(r.created_at || '').slice(0, 10)}</span>
            </div>
            <Stars rating={r.rating} size={13} />
            {r.comment && <p style={{ fontSize: 14, color: '#4b453f', margin: '6px 0 0', lineHeight: 1.6 }}>{r.comment}</p>}
          </div>
        ))}
      </div>
    </div>
  )
}

// ── Cart ────────────────────────────────────────────────────────────────────────
export function CartPage() {
  const { cart, setQty, removeItem, cartSubtotal, giftWrap, setGiftWrap, giftNote, setGiftNote, shipIdx, setShipIdx, navigate, settings, products } = useShop()

  // What else to show somebody who is already holding something. Best-sellers
  // would be the obvious answer and cannot be done from here: the shop reads
  // only the product list, and how many of each has sold lives in the orders
  // table, which no shopper is allowed to read. So: things from the same
  // category as what is in the cart first, then whatever is marked featured,
  // then anything at all — never what they have already picked up.
  const alsoLike = useMemo(() => {
    const inCart = new Set(cart.map(c => c.id))
    const wanted = new Set(cart.map(c => products.find(p => p.id === c.id)?.category).filter(Boolean))
    const free = products.filter(p => !inCart.has(p.id) && Number(p.stock_qty) > 0)
    const rank = p => (wanted.has(p.category) ? 0 : p.featured ? 1 : 2)
    return free.slice().sort((a, b) => rank(a) - rank(b)).slice(0, 5)
  }, [cart, products])

  const SHIPPING = settings.shipping || []
  const GIFT_WRAP_FEE = num(settings.gift_wrap_fee)
  const freeOver = num(settings.free_delivery_over)
  const ship = SHIPPING[shipIdx] || SHIPPING[0] || { label: '—', fee: 0 }
  const freeShip = freeOver > 0 && cartSubtotal >= freeOver
  const shipFee = freeShip ? 0 : (ship?.fee || 0)
  const total = cartSubtotal + (giftWrap ? GIFT_WRAP_FEE : 0) + shipFee
  if (!cart.length) return (
    <div className="sh-wrap"><div className="sh-empty">
      <ShoppingCart size={44} color="#e5dcc9" />
      <div style={{ marginTop: 12, fontWeight: 700, color: '#8a8278' }}>Your cart is empty</div>
      <button className="sh-btn sh-btn-o" style={{ marginTop: 18 }} onClick={() => navigate('/products')}>Start shopping</button>
    </div></div>
  )
  return (
    <div className="sh-wrap">
      <h1 className="sh-h2">Your cart</h1>
      <div className="sh-cartgrid">
        <div>
          {cart.map(it => (
            <div key={it.id} className="sh-line">
              <ProductImage src={it.photo_url} name={it.name} style={{ width: 84, height: 84, borderRadius: 12, flexShrink: 0, cursor: 'pointer' }} className="" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 14.5, fontWeight: 600, cursor: 'pointer' }} onClick={() => navigate(`/product/${it.id}`)}>{it.name}</div>
                <div style={{ fontSize: 14, fontWeight: 800, margin: '4px 0 10px' }}>{money(it.price)}</div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <QtyStepper qty={it.qty} onChange={v => setQty(it.id, v)} max={Number(it.stock_qty) || 99} />
                  <button className="sh-x" onClick={() => removeItem(it.id)}><Trash2 size={16} /></button>
                </div>
              </div>
              <div style={{ fontWeight: 800, fontSize: 15 }}>{money(num(it.price) * it.qty)}</div>
            </div>
          ))}

          <div className={`sh-toggle ${giftWrap ? 'on' : ''}`} style={{ marginTop: 18 }} onClick={() => setGiftWrap(g => !g)}>
            <span className="sh-check">{giftWrap && <CheckCircle2 size={16} color="#fff" />}</span>
            <Gift size={18} color="#FFA500" />
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>Add gift wrapping</div>
              <div style={{ fontSize: 12.5, color: '#8a8278' }}>We'll wrap it beautifully — {GIFT_WRAP_FEE > 0 ? money(GIFT_WRAP_FEE) : 'free'}</div>
            </div>
          </div>

          {/* Only once the box is ticked. Asked for before that it is a field
              about something the shopper has not chosen to buy. */}
          {giftWrap && (
            <div className="sh-giftnote">
              <label htmlFor="giftnote">How would you like it wrapped?</label>
              <textarea id="giftnote" rows={3} maxLength={500}
                value={giftNote} onChange={e => setGiftNote(e.target.value)}
                placeholder="Colours, paper, ribbon, a message on the tag — anything you'd like. Leave it blank and we'll choose something nice." />
              <div className="sh-giftnote-c">{giftNote.length}/500</div>
            </div>
          )}
        </div>

        <div className="sh-summary">
          <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 14 }}>Order summary</div>
          <Field label="Delivering to">
            <select value={shipIdx} onChange={e => setShipIdx(Number(e.target.value))}>
              {SHIPPING.map((s, i) => <option key={i} value={i}>{s.label} — {feeOrFree(s.fee)}</option>)}
            </select>
          </Field>
          {freeOver > 0 && !freeShip && <div style={{ fontSize: 12, color: '#1D9E75', fontWeight: 600, marginBottom: 8 }}>Add {money(freeOver - cartSubtotal)} more for FREE delivery 🎉</div>}
          <div className="sh-srow"><span>Subtotal</span><span>{money(cartSubtotal)}</span></div>
          {giftWrap && <div className="sh-srow"><span>Gift wrapping</span><span>{feeOrFree(GIFT_WRAP_FEE)}</span></div>}
          <div className="sh-srow"><span>Delivery</span><span>{shipFee > 0 && !freeShip ? money(shipFee) : <b style={{ color: '#1D9E75' }}>FREE</b>}</span></div>
          <div className="sh-stot"><span>Total</span><span style={{ color: '#E24B4A' }}>{money(total)}</span></div>
          <button className="sh-btn sh-btn-o" style={{ width: '100%', justifyContent: 'center', marginTop: 16 }} onClick={() => navigate('/checkout')}>
            Checkout <ChevronRight size={17} />
          </button>
          <div style={{ fontSize: 11.5, color: '#a79a80', marginTop: 10, textAlign: 'center' }}>You can change where it is going at the checkout.</div>
        </div>
      </div>

      {alsoLike.length > 0 && (<>
        <div className="sh-sec-h" style={{ marginTop: 40 }}>
          <h2>You might also like</h2>
          <button className="sh-see" onClick={() => navigate('/products')}>See all</button>
        </div>
        <div className="sh-rack"><div className="sh-grid">{alsoLike.map(p => <ProductCard key={p.id} p={p} />)}</div></div>
      </>)}
    </div>
  )
}

// ── Checkout ────────────────────────────────────────────────────────────────────
// Automated customer notifications (email / SMS / WhatsApp) are switched off for
// now. Flip this to true to re-enable the order-processing email; SMS/WhatsApp
// are not wired to the storefront yet.
const NOTIFY_CUSTOMER = false

export function CheckoutPage() {
  const { cart, cartSubtotal, giftWrap, giftNote, user, navigate, clearCart, setLastOrder, settings, removeItem, shipIdx, setShipIdx } = useShop()
  const GIFT_WRAP_FEE = num(settings.gift_wrap_fee)
  const [payMethod, setPayMethod] = useState('')   // '' until the shopper picks one
  // Pickup is disabled for now — there's no store to collect from, so every
  // order is a delivery. Kept as a flag so pickup can be switched back on later.
  const pickup = false

  // Delivery is charged from the zone the shopper picks — free to Malé and
  // Hulhumalé, a fee where a ferry is involved. This used to be hardwired to
  // zero while the cart added the zone's fee to its total, so the total fell by
  // the delivery amount between the two pages with nothing to explain it, and
  // an island order was placed with no delivery on it at all.
  const ZONES = settings.shipping || []
  const zone = ZONES[shipIdx] || ZONES[0] || { label: '', fee: 0 }
  const freeOver = num(settings.free_delivery_over)
  const freeShip = freeOver > 0 && cartSubtotal >= freeOver
  const shipFee = freeShip ? 0 : num(zone.fee)
  const meta = user?.user_metadata || {}
  // The same shape as a customer record in the back office — one name, an
  // address, a landmark and a contact number — so what is typed here lands in
  // the customer's own fields instead of being flattened into one line.
  const [form, setForm] = useState({
    name: meta.full_name || [meta.first_name, meta.last_name].filter(Boolean).join(' ') || '',
    phone: meta.phone || '', island: '', address: '', landmark: '', notes: '', email: user?.email || '',
  })
  const fullName = (form.name || '').trim()
  const [coupon, setCoupon] = useState('')
  const [applied, setApplied] = useState(null) // { type, value, code }
  const [couponMsg, setCouponMsg] = useState('')
  const [checking, setChecking] = useState(false)
  const [placing, setPlacing] = useState(false)

  const discount = applied ? (applied.type === 'percent' ? cartSubtotal * num(applied.value) / 100 : num(applied.value)) : 0
  const wrapFee = giftWrap ? GIFT_WRAP_FEE : 0
  const total = Math.max(0, cartSubtotal + wrapFee + shipFee - discount)

  // Name, address, island and contact number are required so a parcel can
  // actually be delivered. The landmark just helps the driver, so it's optional.
  const missing = []
  if (!fullName) missing.push('name')
  if (!form.address.trim()) missing.push('address')
  if (!form.island.trim()) missing.push('island')
  if (!form.phone.trim()) missing.push('contact number')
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
        name: f.name || data.full_name || '',
        phone: f.phone || data.phone || '',
        island: f.island || data.island || '',
        address: f.address || data.address || '',
        landmark: f.landmark || data.landmark || '',
        notes: f.notes || data.notes || '',
      }))
    })
  }, [user]) // eslint-disable-line

  async function applyCoupon(code = coupon, quiet = false) {
    const c = String(code || '').trim()
    if (!c) return false
    if (!quiet) { setChecking(true); setCouponMsg('') }
    const { data, error } = await supabase.rpc('validate_coupon', { p_code: c, p_subtotal: cartSubtotal })
    if (!quiet) setChecking(false)
    const row = Array.isArray(data) ? data[0] : data
    if (error || !row || !row.valid) {
      setApplied(null)
      setCouponMsg(row?.message || (quiet ? 'That code no longer applies to this basket' : 'Invalid code'))
      return false
    }
    setApplied({ type: row.discount_type, value: row.discount_value, code: c.toUpperCase() })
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

  async function placeOrder() {
    if (!detailsComplete || !cart.length) return
    const cash = payMethod === 'cash'
    if (!cash && !slip?.url) { setSlipError('Please attach your transfer slip first'); return }
    setPlacing(true)
    try {
      const invoice = genInvoice()
      // Signed-in shoppers reuse their account id so orders link to one customer
      // record (with their Google email); guests get a fresh id each time.
      const customerId = user?.id || (crypto?.randomUUID && crypto.randomUUID()) || null
      const addr = [form.address, form.island].filter(Boolean).join(', ')
      // Does the amount read off the slip match what's owed? A match means we can
      // reassure the customer straight away; a mismatch (or an unreadable PDF)
      // just leaves the order for the back office to check by hand. Cash orders
      // have no slip, so they never auto-confirm.
      const slipMatches = !cash && slip?.amount != null && Math.abs(num(slip.amount) - total) < 1
      const payLabel = cash ? 'Cash' : 'Bank Transfer'
      const wrapNote = (giftNote || '').trim()
      const extras = [
        pickup ? 'Website order · 🏬 PICKUP from store' : `Website order · ${form.island}`,
        !pickup && form.landmark.trim() ? `Landmark: ${form.landmark.trim()}` : '',
        giftWrap ? (GIFT_WRAP_FEE > 0 ? `Gift wrap +${money(GIFT_WRAP_FEE)}` : 'Gift wrap (free)') : '',
        giftWrap && wrapNote ? `Wrapping: ${wrapNote}` : '',
        pickup ? 'Pickup — collect from store' : `Delivery to ${zone.label} — ${shipFee > 0 ? money(shipFee) : 'free'}`,
        applied ? `Coupon ${applied.code} −${money(discount)}` : '',
        `Amount to pay ${money(total)}`,
        cash
          ? (pickup ? 'Payment: Cash on pickup' : 'Payment: Cash on delivery')
          : (slip?.amount != null ? (slipMatches ? 'Slip amount matches ✓' : `Slip reads ${money(slip.amount)} — please verify`) : 'Slip attached (PDF — verify manually)'),
        form.notes ? `Note: ${form.notes}` : '',
      ].filter(Boolean).join(' · ')

      if (customerId) {
        const cp = {
          id: customerId, name: fullName, phone: form.phone.trim(),
          email: user?.email || form.email || null,
          address: addr, landmark: form.landmark.trim() || null,
        }
        if (!user) cp.notes = `Website order ${invoice}`   // keep existing notes for known accounts
        // A guest inserts; somebody signed in upserts.
        //
        // An upsert asks for permission to update as well as to insert, and a
        // guest has no business updating a customer record — so the API was
        // refusing the whole thing and the shopper's phone and address were
        // being dropped on the floor, quietly, because the failure is tolerated
        // just below. A guest is given a brand new id a few lines up, so there
        // is never a row to update: insert is both what is allowed and what is
        // actually meant.
        const saveCustomer = () => user
          ? supabase.from('customers').upsert(cp, { onConflict: 'id' })
          : supabase.from('customers').insert(cp)
        let { error } = await saveCustomer()
        while (error && dropMissingCol(error, cp)) { error = (await saveCustomer()).error }
        if (error) { /* place order even if the customer record fails */ }
      }
      const orderDate = localToday()
      // The back office reads money off the order rows, not off the note, so a
      // discount has to come out of the line totals.
      //
      // Delivery and wrapping used to be added onto the first product's total,
      // which balanced but blurred the books: a 750 toy with 30 delivery was
      // stored as one 780 line, so the delivery was indistinguishable from
      // product revenue and there was no way to answer what a month's delivery
      // charges came to. They now get their own rows, the way the back office
      // has written staff-entered charges all along — a row with no product_id
      // is a charge, and both pages already know that.
      //
      // The legacy delivery_fee and special_request_cost columns stay at zero
      // deliberately. The order editor reads charge rows AND those columns, so
      // filling in both would show staff the same fee twice.
      //
      // Built first, sent as one insert. Sending them one at a time meant a
      // failure on the third line left the first two behind: the shopper was
      // told the order had not gone through, tried again, and the shop was left
      // with half an invoice nobody placed beside the whole one they did. One
      // statement either writes every line or writes none.
      const lines = cart.map((it, i) => {
        const line = num(it.price) * it.qty
        const itemDiscount = cartSubtotal > 0 ? +(discount * (line / cartSubtotal)).toFixed(2) : 0
        const isFirst = i === 0
        return {
          customer_id: customerId, customer_name: fullName,
          product_id: it.id, product_name: it.name, qty: it.qty,
          unit_price: num(it.price),
          // The database computes this one — `generated always as (qty *
          // unit_price)` — so it is always the price before the discount, and
          // whatever is sent here is dropped. Sent as the gross anyway so the
          // line does not read as though a net figure were being stored.
          total_price: +line.toFixed(2),
          discount: itemDiscount,
          // Website orders land as "under review" — bank or cash — until the back
          // office checks the slip/payment and confirms (or cancels) them.
          channel: 'Website', status: 'review', order_date: orderDate,
          invoice_number: invoice, payment_status: 'unpaid', payment_method: payLabel,
          // Kept on the first row only, the way the back office reads a slip
          transfer_slip_url: isFirst && !cash ? slip?.url || null : null,
          fulfilment: pickup ? 'pickup' : 'delivery',
          delivery_fee: 0,            // carried by its own row below
          delivery_fee_covered: false,
          // The shopper's own words, not just that they ticked the box —
          // otherwise the instruction is collected and then thrown away.
          special_request: isFirst && giftWrap ? (wrapNote ? `Gift wrapping — ${wrapNote}` : 'Gift wrapping') : '',
          special_request_cost: 0,    // carried by its own row below
          special_request_covered: false,
          notes: isFirst ? extras : '',
        }
      })
      let { error: lineErr } = await supabase.from('orders').insert(lines)
      // A column this database has not got yet has to come off every line, not
      // just the one that reported it.
      while (lineErr && lines.every(l => dropMissingCol(lineErr, l))) {
        lineErr = (await supabase.from('orders').insert(lines)).error
      }
      if (lineErr) throw lineErr

      // Delivery and wrapping as their own invoice lines. Same shape the back
      // office writes for a hand-entered cost: no product_id, the label in
      // product_name, the amount in unit_price and total_price. The labels are
      // worded so the back office files them without being asked — it reads the
      // category off the words, matching "deliver" and "wrap".
      const chargeLines = [
        shipFee > 0 && { name: `Delivery — ${zone.label}`, amount: shipFee },
        wrapFee > 0 && { name: 'Gift wrapping', amount: wrapFee },
      ].filter(Boolean)

      for (const c of chargeLines) {
        const row = {
          customer_id: customerId, customer_name: fullName,
          product_id: null, product_name: c.name,
          qty: 1, unit_price: c.amount, total_price: c.amount, discount: 0,
          channel: 'Website', status: 'review', order_date: orderDate,
          invoice_number: invoice, payment_status: 'unpaid', payment_method: payLabel,
          fulfilment: pickup ? 'pickup' : 'delivery',
        }
        let { error } = await supabase.from('orders').insert(row)
        while (error && dropMissingCol(error, row)) { error = (await supabase.from('orders').insert(row)).error }
        // A charge that fails to save must not lose the order that is already
        // in — the shopper has paid. The amount is in the notes either way.
        if (error) console.error('charge line failed:', c.name, error.message)
      }
      // remember the signed-in customer's details for next time (after ordering,
      // not while they type)
      if (user) {
        supabase.from('customer_profiles').upsert({
          id: user.id, email: user.email, full_name: fullName, phone: form.phone.trim(),
          island: form.island.trim(), address: form.address, landmark: form.landmark.trim(), notes: form.notes, updated_at: new Date().toISOString(),
        }, { onConflict: 'id' })
      }
      // When the slip amount matches the total, tell the customer their purchase
      // is being processed. Dispatch itself stays a manual step in the back office
      // — this is just an acknowledgement, sent quietly so a mail hiccup never
      // blocks the order. Guests get it too if they typed an email.
      const notifyEmail = user?.email || form.email.trim()
      if (NOTIFY_CUSTOMER && slipMatches && notifyEmail) {
        sendEmail({
          to: notifyEmail,
          subject: `Your Brick's & Joy order ${invoice} is being processed 🎉`,
          text:
`Hi ${fullName},

Thank you for shopping with Brick's & Joy!

We've received your transfer slip and it matches your order total of ${money(total)}, so your purchase is now confirmed and being processed. We'll get it ready and deliver it to you soon.

  Order:  ${invoice}
  Total:  ${money(total)}

We'll message you on WhatsApp (${form.phone.trim()}) with delivery updates.

With joy,
The Brick's & Joy team`,
          meta: { name: fullName, context: 'order-processing' },
        }).catch(() => { /* acknowledgement only — never block the order */ })
      }
      setLastOrder({ invoice, total, name: fullName, matched: slipMatches, cash, email: NOTIFY_CUSTOMER && slipMatches ? notifyEmail : null })
      clearCart()
      navigate('/order-confirmed')
    } catch (err) {
      alert('Sorry — we could not place your order. Please try again.\n\n' + (err.message || ''))
    } finally {
      setPlacing(false)
    }
  }

  // ── Payment proof ──────────────────────────────────────────────────────────
  // The slip goes to storage as it is picked, so by the time the order is placed
  // its address is already known and nothing has to be uploaded mid-checkout.
  const [slip, setSlip] = useState(null)          // { url, name, type }
  const [slipBusy, setSlipBusy] = useState(false)
  const [slipError, setSlipError] = useState('')
  const [copied, setCopied] = useState('')

  async function attachSlip(file) {
    setSlipError(''); setSlipBusy(true)
    try {
      const { url, name, type } = await uploadImage(file, { prefix: 'web-slip', preset: SLIP })
      if (!url) throw new Error('Could not read that file')
      setSlip({ url, name, type })
      // Read the amount off the slip so we can confirm it matches the total. OCR
      // reads images only (PDFs are left for a manual check); it never blocks the
      // attach, so a failed read just leaves the amount unknown.
      readSlip(file).then(r => {
        if (r?.amount != null) setSlip(s => (s && s.url === url ? { ...s, amount: r.amount } : s))
      }).catch(() => {})
    } catch (e) {
      setSlipError(e?.message || 'Could not upload the slip — please try again')
    } finally { setSlipBusy(false) }
  }

  function copyText(text, key) {
    try { navigator.clipboard?.writeText(String(text)) } catch { /* not fatal */ }
    setCopied(key); setTimeout(() => setCopied(c => (c === key ? '' : c)), 1500)
  }

  // Bank transfer needs the slip attached; cash is settled in person, so it doesn't.
  const canPlace = detailsComplete && cart.length && (payMethod === 'cash' || (payMethod === 'bank' && slip))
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
          : <span onClick={() => navigate('/')} style={{ fontWeight: 900, fontSize: 20, letterSpacing: '-0.4px', cursor: 'pointer' }}>Brick's & Joy</span>}
      </div>
      <div className="co-body">
        {/* LEFT — form */}
        <div className="co-left"><div className="co-left-in">
          {/* DELIVERY — name, address, island and number are required; landmark is optional */}
          <div className="co-sec">
            <div className="co-h">Delivery</div>
            <div style={{ fontSize: 12, color: '#999', marginTop: '-8px', marginBottom: 12 }}>We deliver to your door — the landmark is optional, everything else we need.</div>
            <div className="co-field"><input className={!fullName ? 'co-req' : ''} value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="Name *" /></div>
            <div className="co-field"><input className={!form.address.trim() ? 'co-req' : ''} value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} placeholder="Address (house / street) *" /></div>
            <div className="co-field"><input value={form.landmark} onChange={e => setForm(f => ({ ...f, landmark: e.target.value }))} placeholder="Landmark (e.g. near Sifco) — helps the delivery find you" /></div>
            <div className="co-field"><input className={!form.island.trim() ? 'co-req' : ''} value={form.island} onChange={e => setForm(f => ({ ...f, island: e.target.value }))} placeholder="Island (e.g. Malé, Hulhumalé) *" /></div>
            <div className="co-field"><input className={!form.phone.trim() ? 'co-req' : ''} value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} inputMode="tel" placeholder="Contact number / WhatsApp *" /></div>
          </div>

          {/* Where it is going decides what delivery costs, so it is asked here
              rather than left on the cart page — the cart's picker was never
              read by this page, and the island field above is free text that
              cannot be relied on to say whether a ferry is involved. */}
          {ZONES.length > 0 && (
            <div className="co-sec">
              <div className="co-field" style={{ marginBottom: 10 }}>
                <label htmlFor="zone" style={{ display: 'block', fontSize: 12.5, fontWeight: 700, color: '#6b645d', marginBottom: 6 }}>Delivering to</label>
                <select id="zone" value={shipIdx} onChange={e => setShipIdx(Number(e.target.value))}
                  style={{ width: '100%', padding: '11px 12px', borderRadius: 8, border: '1px solid #e2ded7', fontFamily: 'inherit', fontSize: 14, background: '#fff' }}>
                  {ZONES.map((z, i) => (
                    <option key={i} value={i}>{z.label} — {num(z.fee) > 0 ? money(z.fee) : 'free'}</option>
                  ))}
                </select>
              </div>
              <div style={{ background: '#f0fbf5', border: '1px solid #cfe3d6', borderRadius: 8, padding: '12px 14px', fontSize: 13, color: '#2c7a54' }}>
                {freeShip
                  ? <>🚚 Free delivery on this order.</>
                  : shipFee > 0
                    ? <>🚚 Delivered to your front door. {money(shipFee)} to {zone.label}.</>
                    : <>🚚 Free delivery to your front door.</>}
                {GIFT_WRAP_FEE === 0 && ' Gift wrapping is on us too.'}
              </div>
            </div>
          )}

          {/* PAYMENT */}
          <div className="co-sec">
            <div className="co-h">Payment</div>
            <div style={{ fontSize: 12.5, color: '#888', marginTop: '-8px', marginBottom: 12 }}>All transactions are secure. Choose how you'd like to pay.</div>

            {/* The method is a choice — the transfer details only open once it's picked. */}
            <button type="button" onClick={() => setPayMethod('bank')}
              style={{ width: '100%', textAlign: 'left', border: `1.5px solid ${payMethod === 'bank' ? '#111' : '#ddd'}`, borderRadius: 8, padding: '14px 15px', display: 'flex', alignItems: 'center', gap: 10, background: '#fff', cursor: 'pointer', fontFamily: 'inherit' }}>
              <span style={{ width: 16, height: 16, borderRadius: '50%', border: payMethod === 'bank' ? '5px solid #111' : '1.5px solid #bbb', flexShrink: 0 }} />
              <div><div style={{ fontWeight: 700, fontSize: 14 }}>Bank transfer</div><div style={{ fontSize: 12.5, color: '#888' }}>Transfer now and attach the slip.</div></div>
            </button>

            {payMethod === 'bank' && <>
            {/* Where to send the money. Shown before ordering, not after, because
                the slip has to be attached before the order can be placed. */}
            <div style={{ border: '1px solid #e6e0d6', background: '#fffdf6', borderRadius: 10, padding: '14px 15px', marginTop: 10 }}>
              <div style={{ fontSize: 11.5, fontWeight: 800, color: '#8a6a2a', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 9 }}>Transfer to</div>
              {[['Account name', BANK.name], ['Account number', BANK.account], ['Amount', money(total)]].map(([k, v]) => (
                <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', padding: '5px 0', fontSize: 13.5 }}>
                  <span style={{ color: '#8a8278' }}>{k}</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <b style={{ letterSpacing: k === 'Account number' ? '0.5px' : undefined }}>{v}</b>
                    <button type="button" onClick={() => copyText(v, k)}
                      style={{ background: 'none', border: '1px solid #e6e0d6', borderRadius: 6, padding: '2px 7px', cursor: 'pointer', fontSize: 11, color: '#8a6a2a', fontFamily: 'inherit' }}>
                      {copied === k ? 'Copied' : 'Copy'}
                    </button>
                  </span>
                </div>
              ))}
            </div>

            {/* The slip. Required — an order with no proof of payment is one
                somebody has to chase. */}
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Transfer slip <span style={{ color: '#E24B4A' }}>*</span></div>
              {slip ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, border: '1px solid #cfe8db', background: '#f4fbf7', borderRadius: 10, padding: '10px 12px' }}>
                  {slip.type?.startsWith('image/')
                    ? <img src={slip.url} alt="" style={{ width: 54, height: 54, objectFit: 'contain', background: '#fff', borderRadius: 8, border: '1px solid #e6e0d6' }} />
                    : <span style={{ fontSize: 24 }}>📄</span>}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#1D8A5B' }}>Slip attached</div>
                    <div style={{ fontSize: 11.5, color: '#8a8278', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{slip.name}</div>
                    {slip.amount != null && (
                      Math.abs(num(slip.amount) - total) < 1
                        ? <div style={{ fontSize: 11.5, fontWeight: 700, color: '#1D8A5B', marginTop: 2 }}>✓ Amount matches your total</div>
                        : <div style={{ fontSize: 11.5, fontWeight: 700, color: '#b8740a', marginTop: 2 }}>Reads {money(slip.amount)} — we'll double-check it</div>
                    )}
                  </div>
                  <button type="button" onClick={() => setSlip(null)}
                    style={{ background: 'none', border: '1px solid #e6e0d6', borderRadius: 7, padding: '5px 10px', cursor: 'pointer', fontSize: 12, color: '#888', fontFamily: 'inherit' }}>Change</button>
                </div>
              ) : (
                <label style={{ display: 'block', border: '1.5px dashed #d9cfc0', borderRadius: 10, padding: '16px 14px', textAlign: 'center', cursor: slipBusy ? 'wait' : 'pointer', background: '#fff' }}>
                  <input type="file" accept="image/*,application/pdf" style={{ display: 'none' }} disabled={slipBusy}
                    onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) attachSlip(f) }} />
                  <div style={{ fontSize: 13.5, fontWeight: 700, color: '#8a6a2a' }}>{slipBusy ? 'Uploading…' : 'Attach your transfer slip'}</div>
                  <div style={{ fontSize: 12, color: '#a79a80', marginTop: 3 }}>A screenshot or PDF from your banking app</div>
                </label>
              )}
              {slipError && <div style={{ fontSize: 12, color: '#E24B4A', marginTop: 6 }}>{slipError}</div>}
              {!slip && <div style={{ fontSize: 12, color: '#a79a80', marginTop: 6 }}>Your order can't be placed until the slip is attached.</div>}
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
              </div>
            )}

            <div style={{ border: '1px solid #eee', borderRadius: 8, padding: '14px 15px', display: 'flex', alignItems: 'center', gap: 10, marginTop: 8, opacity: 0.55 }}>
              <span style={{ width: 16, height: 16, borderRadius: '50%', border: '1.5px solid #ccc' }} />
              <div><div style={{ fontWeight: 700, fontSize: 14 }}>Card payment</div><div style={{ fontSize: 12.5, color: '#888' }}>Coming soon</div></div>
            </div>
          </div>

          {!detailsComplete && (
            <div style={{ fontSize: 12.5, color: '#b8740a', textAlign: 'center', margin: '2px 0 -4px' }}>
              Please add your {missing.join(', ').replace(/, ([^,]*)$/, ' and $1')} to continue.
            </div>
          )}
          {detailsComplete && !payMethod && (
            <div style={{ fontSize: 12.5, color: '#b8740a', textAlign: 'center', margin: '2px 0 -4px' }}>
              Select a payment method to continue.
            </div>
          )}
          {detailsComplete && payMethod === 'bank' && !slip && (
            <div style={{ fontSize: 12.5, color: '#b8740a', textAlign: 'center', margin: '2px 0 -4px' }}>
              Attach your transfer slip to place the order.
            </div>
          )}
          <button className="co-pay" disabled={!canPlace || placing} onClick={placeOrder}>{placing ? 'Placing…' : `${payMethod === 'cash' ? 'Place order' : 'Pay now'} · ${money(total)}`}</button>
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
                <div style={{ fontSize: 14, fontWeight: 600, cursor: 'pointer' }} onClick={() => navigate(`/product/${it.id}`)}>{it.name}</div>
                <button type="button" className="co-remove" onClick={() => removeFromOrder(it.id)}><Trash2 size={13} /> Remove</button>
              </div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>{money(num(it.price) * it.qty)}</div>
            </div>
          ))}

          <div className="co-coupon">
            <input value={coupon} onChange={e => setCoupon(e.target.value)} placeholder="Gift card or discount code" />
            <button disabled={checking || !coupon.trim()} onClick={applyCoupon}>{checking ? '…' : 'APPLY'}</button>
          </div>
          {couponMsg && <div style={{ fontSize: 12, margin: '-10px 0 14px', color: applied ? '#1D9E75' : '#E24B4A', fontWeight: 600 }}>{applied ? `✓ ${applied.code} applied` : couponMsg}</div>}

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
          <div className="co-row"><span>{pickup ? 'Pickup' : 'Delivery'}</span>{shipFee > 0
            ? <span>{money(shipFee)}</span>
            : <span style={{ color: '#1D9E75', fontWeight: 700 }}>FREE</span>}</div>
          {discount > 0 && <div className="co-row" style={{ color: '#1D9E75' }}><span>Discount</span><span>−{money(discount)}</span></div>}
          <div className="co-tot"><span>Total</span><span><span className="usd">MVR</span>{money(total).replace('MVR ', '')}</span></div>

          {/* Where it is going, as it will be saved against the customer — so a
              wrong number or a missing landmark is caught before ordering. */}
          {(fullName || form.address || form.landmark || form.phone) && (
            <div style={{ borderTop: '1px solid #e6e0d6', marginTop: 16, paddingTop: 14 }}>
              <div style={{ fontSize: 11.5, fontWeight: 800, color: '#8a8278', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>
                {pickup ? 'Collected by' : 'Deliver to'}
              </div>
              {[
                ['Name', fullName],
                ...(pickup ? [] : [['Address', [form.address, form.island].filter(Boolean).join(', ')], ['Landmark', form.landmark]]),
                ['Contact number', form.phone],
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
export function OrderConfirmed() {
  const { lastOrder, navigate } = useShop()
  useEffect(() => { if (!lastOrder) navigate('/') }, []) // eslint-disable-line
  if (!lastOrder) return null
  const cash = lastOrder.cash
  return (
    <div className="oc-page">
      <div className="oc-card">
        <div className="oc-badge">
          <span className="oc-ring" />
          {/* little confetti bursting out from behind the tick */}
          <span className="oc-confetti">
            {['#FFB020', '#E24B4A', '#1D9E75', '#3B82F6', '#FF7AC6', '#FFD23F'].map((c, i) => (
              <i key={i} style={{ background: c }} />
            ))}
          </span>
          <CheckCircle2 size={46} color="#fff" strokeWidth={2.4} />
        </div>

        <h1 className="oc-title">Thank you! 🎉</h1>
        <p className="oc-sub">Your order <b>{lastOrder.invoice}</b> is placed successfully.</p>

        <div className="oc-detail">
          <div className="oc-row">
            <span>{cash ? 'Amount due (cash)' : 'Amount paid'}</span>
            <b style={{ color: '#E24B4A', fontSize: 19 }}>{money(lastOrder.total)}</b>
          </div>
          <div className="oc-row">
            <span>Status</span>
            <span className="oc-status" style={{ color: '#b8740a', background: '#fdf3e2' }}>Under review</span>
          </div>
          <p className="oc-note">
            {cash
              ? <>We've received your order. Please have <b>{money(lastOrder.total)}</b> ready in cash for the delivery. Our team will review and confirm your order shortly on WhatsApp.</>
              : <>We've received your order and payment slip. Our team will check the payment and confirm your order shortly — you'll hear from us on WhatsApp.</>}
          </p>
        </div>

        <button className="oc-btn" onClick={() => navigate('/')}>Continue shopping</button>
        <button className="oc-link" onClick={() => navigate('/account')}>View my orders</button>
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
    <div className="sh-wrap">
      <h1 className="sh-h2" style={{ display: 'flex', alignItems: 'center', gap: 9 }}><Star size={20} color="#E24B4A" fill="#E24B4A" /> Your wishlist</h1>
      {items.length === 0 ? (
        <div className="sh-empty">
          <Package size={40} color="#e5dcc9" />
          <div style={{ marginTop: 10, fontWeight: 600, color: '#8a8278' }}>Nothing saved yet — tap the ♥ on any toy to save it here.</div>
          <button className="sh-btn sh-btn-o" style={{ marginTop: 16 }} onClick={() => navigate('/products')}>Browse toys</button>
        </div>
      ) : <div className="sh-rack"><div className="sh-grid">{items.map(p => <ProductCard key={p.id} p={p} />)}</div></div>}
    </div>
  )
}

// ── Account ─────────────────────────────────────────────────────────────────────
export function AccountPage() {
  const { user, signIn, signOut, navigate, settings } = useShop()
  const [profile, setProfile] = useState({ full_name: '', phone: '', island: '', address: '', notes: '' })
  const [orders, setOrders] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [savedMsg, setSavedMsg] = useState('')
  const [showDetails, setShowDetails] = useState(false)
  // email/password auth
  const [mode, setMode] = useState('login')
  const [auth, setAuth] = useState({ first: '', last: '', dob: '', phone: '', email: '', password: '', marketing: false })
  const [showPw, setShowPw] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [info, setInfo] = useState('')
  const [needsConfirm, setNeedsConfirm] = useState(false)   // signed up but never confirmed
  const setA = (k, v) => { setAuth(a => ({ ...a, [k]: v })); setErr(''); setInfo('') }

  useEffect(() => {
    if (!user) { setLoaded(true); return }
    supabase.from('customer_profiles').select('*').eq('id', user.id).maybeSingle().then(({ data }) => {
      setProfile({
        full_name: data?.full_name || user.user_metadata?.full_name || '',
        phone: data?.phone || user.user_metadata?.phone || '', island: data?.island || '',
        address: data?.address || '', notes: data?.notes || '',
      })
      setLoaded(true)
    })
    supabase.from('orders').select('*').eq('customer_id', user.id).order('order_date', { ascending: false }).then(({ data }) => setOrders(data || []))
  }, [user])

  const set = (k, v) => { setProfile(p => ({ ...p, [k]: v })); setSavedMsg('') }

  async function saveProfile() {
    setSaving(true)
    const { error } = await supabase.from('customer_profiles').upsert({
      id: user.id, email: user.email, ...profile, updated_at: new Date().toISOString(),
    }, { onConflict: 'id' })
    // also mirror into the back-office Customers list so staff can see & message them
    const addr = [profile.address, profile.island].filter(Boolean).join(', ')
    const cust = { id: user.id, name: profile.full_name || user.user_metadata?.full_name || 'Customer', phone: profile.phone || null, email: user.email, address: addr || null }
    let { error: cErr } = await supabase.from('customers').upsert(cust, { onConflict: 'id' })
    while (cErr && dropMissingCol(cErr, cust)) { cErr = (await supabase.from('customers').upsert(cust, { onConflict: 'id' })).error }
    setSaving(false)
    setSavedMsg(error ? 'Could not save: ' + error.message : 'Saved ✓')
  }

  // ── auth actions ──
  async function doSignup() {
    if (!auth.email || !auth.password) { setErr('Email and password are required'); return }
    if (auth.password.length < 6) { setErr('Password must be at least 6 characters'); return }
    setBusy(true); setErr(''); setInfo('')
    const { data, error } = await supabase.auth.signUp({
      email: auth.email.trim(), password: auth.password,
      options: { data: { full_name: `${auth.first} ${auth.last}`.trim(), first_name: auth.first, last_name: auth.last, dob: auth.dob, phone: auth.phone, marketing: auth.marketing } },
    })
    setBusy(false)
    if (error) { setErr(error.message); return }
    if (!data.session) setInfo(`Almost there! We sent a confirmation link to ${auth.email}. Click it to finish creating your account.`)
    // if a session came back, onAuthStateChange signs them in automatically
  }
  async function doLogin() {
    if (!auth.email || !auth.password) { setErr('Enter your email and password'); return }
    setBusy(true); setErr(''); setInfo(''); setNeedsConfirm(false)
    const { error } = await supabase.auth.signInWithPassword({ email: auth.email.trim(), password: auth.password })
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
    await supabase.auth.resendConfirmation(auth.email.trim())
    setBusy(false); setNeedsConfirm(false)
    setInfo(`Sent again — check ${auth.email.trim()} for the confirmation link.`)
  }
  async function forgot() {
    if (!auth.email) { setErr('Enter your email first, then tap Forgot password'); return }
    setBusy(true); setErr(''); setInfo('')
    const { error } = await supabase.auth.resetPasswordForEmail(auth.email.trim(), { redirectTo: window.location.origin + '/account' })
    setBusy(false)
    if (error) setErr(error.message); else setInfo(`Password reset link sent to ${auth.email}.`)
  }

  // ── not signed in: sign up / log in ──
  if (!user) {
    const signup = mode === 'signup'
    return (
      <div className="sh-auth">
        <Logo className="sh-auth-logo" onClick={() => navigate('/')} onError={e => { e.target.style.display = 'none' }} />
        <h1>{signup ? 'Create your account' : 'Welcome back'}</h1>
        <p className="sub">{signup ? 'One account to check out faster, save your details, and leave reviews.' : 'Log in to check out faster, save your picks & track your orders.'}</p>

        <button className="sh-google" onClick={signIn}><GoogleG /> Continue with Google</button>
        <div className="sh-or">or</div>

        {signup && (
          <>
            <Field label="First name"><input value={auth.first} onChange={e => setA('first', e.target.value)} placeholder="First name" /></Field>
            <Field label="Last name"><input value={auth.last} onChange={e => setA('last', e.target.value)} placeholder="Last name" /></Field>
            <Field label="Phone / WhatsApp"><input value={auth.phone} onChange={e => setA('phone', e.target.value)} inputMode="tel" placeholder="7xxxxxx" /></Field>
            <Field label="Date of birth (optional)"><input type="date" value={auth.dob} onChange={e => setA('dob', e.target.value)} /></Field>
          </>
        )}
        <Field label="Email address"><input type="email" value={auth.email} onChange={e => setA('email', e.target.value)} placeholder="you@example.com" autoComplete="email" /></Field>
        <div className="sh-field" style={{ textAlign: 'left' }}>
          <label>Password</label>
          <div style={{ position: 'relative' }}>
            <input type={showPw ? 'text' : 'password'} value={auth.password} onChange={e => setA('password', e.target.value)} placeholder="Password" autoComplete={signup ? 'new-password' : 'current-password'} style={{ width: '100%', paddingRight: 42 }} />
            <button type="button" onClick={() => setShowPw(s => !s)} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#999', display: 'flex' }}>{showPw ? <EyeOff size={17} /> : <Eye size={17} />}</button>
          </div>
        </div>
        {!signup && <button className="sh-toggle-link" style={{ display: 'block', margin: '2px 0 14px' }} onClick={forgot}>Forgot password?</button>}
        {signup && (
          <label style={{ display: 'flex', gap: 9, alignItems: 'flex-start', textAlign: 'left', fontSize: 12.5, color: '#77706a', margin: '4px 0 16px', cursor: 'pointer' }}>
            <input type="checkbox" checked={auth.marketing} onChange={e => setA('marketing', e.target.checked)} style={{ marginTop: 2, accentColor: '#111' }} />
            <span>Email me about new toys, sales & exclusive offers.</span>
          </label>
        )}

        {err && <p className="sh-err">{err}</p>}
        {/* The one case where the error is not the end of it: the account exists
            and the password was right, and all that is missing is the link from
            an email that may well have been lost. */}
        {needsConfirm && (
          <button type="button" onClick={resendConfirmation} disabled={busy}
            style={{ background: 'none', border: 'none', padding: 0, marginTop: 6, color: '#E24B4A', fontWeight: 700, fontSize: 13, textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit' }}>
            Send the confirmation email again
          </button>
        )}
        {info && <p className="sh-info">{info}</p>}

        <button className="sh-authbtn" disabled={busy} onClick={signup ? doSignup : doLogin}>{busy ? 'Please wait…' : signup ? 'Create account' : 'Log in'}</button>

        <p style={{ fontSize: 13.5, color: '#77706a', marginTop: 18 }}>
          {signup ? 'Already have an account? ' : "Don't have an account? "}
          <button className="sh-toggle-link" onClick={() => { setMode(signup ? 'login' : 'signup'); setErr(''); setInfo('') }}>{signup ? 'Log in' : 'Sign up'}</button>
        </p>
        <p style={{ marginTop: 14 }}>
          <button className="sh-toggle-link" style={{ color: '#b8740a' }} onClick={() => navigate('/products')}>Or keep shopping as a guest →</button>
        </p>
      </div>
    )
  }

  // ── signed in: dashboard ──
  const displayName = profile.full_name || user.user_metadata?.full_name || (user.email || '').split('@')[0]
  const invoices = groupInvoices(orders)
  const totalSpent = sumNet(orders.filter(o => o.status !== 'cancelled'))
  const points = Math.round(totalSpent)
  const tierIdx = TIERS.reduce((idx, t, i) => points >= t.min ? i : idx, 0)
  const tier = TIERS[tierIdx]
  const next = TIERS[tierIdx + 1]
  const progress = next ? Math.min(100, ((points - tier.min) / (next.min - tier.min)) * 100) : 100
  const perks = TIERS.slice(0, tierIdx + 1).flatMap(t => t.perks)

  const whatsapp = settings?.whatsapp
  const instagram = settings?.instagram
  return (
    <div className="acctp">
      {/* full-width hero: name/menu · points · benefits */}
      <div className="acctp-hero">
        <div className="acctp-hero-in">
          <div>
            <div className="acctp-name">{displayName}</div>
            <div className="acctp-menu">
              <button onClick={() => { setShowDetails(true); document.getElementById('acctp-details')?.scrollIntoView({ behavior: 'smooth' }) }}>My details</button>
              <button onClick={() => document.getElementById('acctp-orders')?.scrollIntoView({ behavior: 'smooth' })}>Orders</button>
              <button onClick={signOut}>Sign out</button>
            </div>
          </div>
          <div className="acctp-pts">
            <div className="n">{points.toLocaleString()}<span>PTS</span></div>
            <div className="acctp-bar"><span style={{ width: `${progress}%` }} /></div>
            <div className="acctp-barlbl">
              <span>{points.toLocaleString()} / {next ? next.min.toLocaleString() : points.toLocaleString()} pts</span>
              <span>{next ? `${(next.min - points).toLocaleString()} PTS TO GO` : 'TOP TIER 🎉'}</span>
            </div>
          </div>
          <div className="acctp-benefits">
            <div className="bh">{tier.emoji} {tier.name.toUpperCase()} BENEFITS</div>
            {perks.map((p, i) => <div key={i} className="acctp-benefit"><CheckCircle2 size={14} color="#1D9E75" /> {p}</div>)}
          </div>
        </div>
      </div>

      {/* lower: orders + action rows */}
      <div className="acctp-lower">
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
            const [label, color] = ORDER_STATUS[inv.status] || [inv.status, '#888']
            return (
              <div key={inv.invoice} style={{ padding: '14px 0', borderBottom: '1px solid #f2ede4' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <b style={{ fontSize: 14 }}>{inv.invoice || 'Order'}</b>
                  <span style={{ fontSize: 11, fontWeight: 700, color, background: color + '18', padding: '3px 9px', borderRadius: 99 }}>{label}</span>
                </div>
                <div style={{ fontSize: 13, color: '#77706a', marginBottom: 4 }}>{inv.items.join(', ')}</div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                  <span style={{ color: '#a79a80' }}>{inv.date}{inv.payment === 'unpaid' ? ' · unpaid' : ''}</span>
                  <b>{money(inv.total)}</b>
                </div>
              </div>
            )
          })}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* details & address (expandable) */}
          <div id="acctp-details" className="acctp-panel" style={{ padding: 0, overflow: 'hidden' }}>
            <button className="acctp-row" onClick={() => setShowDetails(s => !s)}>
              <div><div className="t">MY DETAILS & ADDRESS</div><div className="s">Name, phone & delivery info</div></div>
              <ChevronRight size={18} color="#bbb" style={{ transform: showDetails ? 'rotate(90deg)' : 'none', transition: 'transform .15s' }} />
            </button>
            {showDetails && (
              <div style={{ padding: '4px 20px 20px' }}>
                <p style={{ fontSize: 12.5, color: '#8a8278', margin: '0 0 12px' }}>Fills in checkout for you. Nothing saves until you press Save.</p>
                <Field label="Full name"><input value={profile.full_name} onChange={e => set('full_name', e.target.value)} placeholder="Your name" /></Field>
                <Field label="Phone / WhatsApp"><input value={profile.phone} onChange={e => set('phone', e.target.value)} inputMode="tel" placeholder="7xxxxxx" /></Field>
                <Field label="Island"><input value={profile.island} onChange={e => set('island', e.target.value)} placeholder="e.g. Malé, Hulhumalé" /></Field>
                <Field label="Delivery address"><input value={profile.address} onChange={e => set('address', e.target.value)} placeholder="House / street / landmark" /></Field>
                <Field label="Notes (optional)"><textarea rows={2} value={profile.notes} onChange={e => set('notes', e.target.value)} placeholder="Anything we should know for deliveries?" /></Field>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 6 }}>
                  <button className="sh-btn sh-btn-o" disabled={saving || !loaded} onClick={saveProfile}>{saving ? 'Saving…' : 'Save details'}</button>
                  {savedMsg && <span style={{ fontSize: 13, fontWeight: 600, color: savedMsg.startsWith('Saved') ? '#1D9E75' : '#E24B4A' }}>{savedMsg}</span>}
                </div>
              </div>
            )}
          </div>

          {(whatsapp || instagram) && (
            <a className="acctp-panel acctp-row" href={whatsapp ? `https://wa.me/${whatsapp.replace(/\D/g, '')}` : instagram} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>
              <div><div className="t">NEED HELP?</div><div className="s">Message us{whatsapp ? ' on WhatsApp' : ' on Instagram'}</div></div>
              <ChevronRight size={18} color="#bbb" />
            </a>
          )}

          <button className="acctp-panel acctp-row" onClick={signOut}>
            <div><div className="t" style={{ color: '#E24B4A' }}>SIGN OUT</div><div className="s">{user.email}</div></div>
            <LogOut size={17} color="#E24B4A" />
          </button>
        </div>
      </div>
    </div>
  )
}

// Group order rows into invoices for the account page
function groupInvoices(orders) {
  const map = new Map()
  orders.forEach(o => {
    const k = o.invoice_number || o.id
    if (!map.has(k)) map.set(k, { invoice: o.invoice_number, date: o.order_date, status: o.status, payment: o.payment_status, items: [], total: 0 })
    const g = map.get(k)
    g.items.push(`${o.product_name} ×${o.qty}`)
    g.total += netOf(o)
  })
  return [...map.values()]
}
