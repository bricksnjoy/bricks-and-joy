// Customer reviews on the shop: under each toy, and a row of the latest on the
// home page. Only reviews staff have approved come back from the server
// (/api/shop/reviews), with the writer's first name and initial. Nothing shows
// where there are none yet.

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Camera, Check, ChevronLeft, ChevronRight, Images, Pencil, Star, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { uploadImage } from '../lib/uploadImage'
import { ProductImage, Logo } from './core'

const cache = new Map()
function useReviews(product) {
  const key = product || 'home'
  const [list, setList] = useState(() => cache.get(key) || null)
  useEffect(() => {
    let live = true
    supabase.shop('reviews', product ? { product } : {}).then(({ data }) => {
      const rows = Array.isArray(data) ? data : []
      cache.set(key, rows)
      if (live) setList(rows)
    })
    return () => { live = false }
  }, [key, product])
  return list
}

export function Stars({ n, size = 14 }) {
  return (
    <span className="rv-stars" aria-label={`${n} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map(i => <Star key={i} size={size} strokeWidth={1.6} fill={i <= n ? 'currentColor' : 'none'} className={i <= n ? 'on' : ''} />)}
    </span>
  )
}

// Every picture on a review: the list, or the single one older reviews have
export const picsOf = r => (Array.isArray(r.photos) && r.photos.length ? r.photos : r.photo_url ? [r.photo_url] : [])

const when = d => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

// A review's pictures, opened big: arrows, keys or a swipe go to the next one
function Lightbox({ pics, onClose }) {
  const [i, setI] = useState(0)
  const n = pics.length, x0 = useRef(null), swiped = useRef(false)
  const step = d => setI(k => (k + d + n) % n)
  useEffect(() => {
    const k = e => { if (e.key === 'Escape') onClose(); else if (n > 1 && e.key === 'ArrowRight') setI(v => (v + 1) % n); else if (n > 1 && e.key === 'ArrowLeft') setI(v => (v - 1 + n) % n) }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose, n])
  const up = e => {
    const dx = x0.current == null ? 0 : e.changedTouches[0].clientX - x0.current
    x0.current = null; swiped.current = Math.abs(dx) > 40
    if (n > 1 && swiped.current) step(dx < 0 ? 1 : -1)
  }
  // On the page itself, above the header, whatever the review sits inside
  return createPortal(
    <div className="rv-lb" onClick={() => { if (swiped.current) swiped.current = false; else onClose() }} role="dialog" aria-modal="true" aria-label="Customer photos"
      onTouchStart={e => { x0.current = e.touches[0].clientX; swiped.current = false }} onTouchEnd={up}>
      <style>{REVIEWS_CSS}</style>
      <button className="rv-lb-x" aria-label="Close"><X size={22} /></button>
      <img src={pics[i]} alt="A customer's finished build" onClick={e => e.stopPropagation()} />
      {n > 1 && (
        <>
          <button className="rv-lb-go back" aria-label="Previous picture" onClick={e => { e.stopPropagation(); step(-1) }}><ChevronLeft size={26} /></button>
          <button className="rv-lb-go fwd" aria-label="Next picture" onClick={e => { e.stopPropagation(); step(1) }}><ChevronRight size={26} /></button>
          <span className="rv-lb-n">{i + 1} / {n}</span>
        </>
      )}
    </div>, document.body)
}

// The first picture, filling the card; how many more there are sits in its corner
function CardPic({ r, className, onOpen }) {
  const pics = picsOf(r)
  return (
    <button className={className} onClick={() => onOpen(pics)} aria-label={pics.length > 1 ? `Open the ${pics.length} photos` : 'Open the photo'}>
      <img src={pics[0]} alt="" loading="lazy" />
      {pics.length > 1 && <span className="rv-count"><Images size={14} /> +{pics.length - 1} more</span>}
    </button>
  )
}

// Under a toy
export function ProductReviews({ productId }) {
  const list = useReviews(productId)
  const [big, setBig] = useState(null)
  // A link straight to the reviews (#reviews), once they're on the page
  const has = !!(list && list.length)
  useEffect(() => {
    if (has && window.location.hash === '#reviews') setTimeout(() => document.getElementById('reviews')?.scrollIntoView({ block: 'start' }), 300)
  }, [has])
  if (!has) return null
  const avg = list.reduce((s, r) => s + Number(r.rating || 0), 0) / list.length
  return (
    <section className="rvp" id="reviews">
      <style>{REVIEWS_CSS}</style>
      <div className="rvp-head">
        <h2 className="sh-h2">Reviews</h2>
        <div className="rvp-sum"><b>{avg.toFixed(1)}</b><Stars n={Math.round(avg)} size={17} /><span>{list.length} review{list.length === 1 ? '' : 's'}</span></div>
      </div>
      <div className="rvp-list">
        {list.map(r => (
          <article key={r.id} className="rvp-card">
            {picsOf(r)[0] && <CardPic r={r} className="rvp-pic" onOpen={setBig} />}
            <div className="rvp-body">
              <Stars n={Number(r.rating)} />
              {r.comment && <p>{r.comment}</p>}
              <div className="rv-by"><b>{r.name}</b> · {when(r.created_at)} · <span className="rv-ok">Verified buyer</span></div>
            </div>
          </article>
        ))}
      </div>
      {big && <Lightbox pics={big} onClose={() => setBig(null)} />}
    </section>
  )
}

// On the home page: the latest builds
export function HomeReviews({ navigate }) {
  const list = useReviews(null)
  const [big, setBig] = useState(null)
  if (!list || !list.length) return null
  return (
    <section className="rvh" id="reviews">
      <style>{REVIEWS_CSS}</style>
      <div className="na-label">Reviews</div>
      <h2>Built by you</h2>
      <div className="rvh-row">
        {list.map(r => (
          <article key={r.id} className="rvh-card">
            {picsOf(r)[0] ? <CardPic r={r} className="rvh-pic" onOpen={setBig} /> : (
              <button className="rvh-pic" onClick={() => navigate(`/product/${r.product_id}`)} aria-label={r.product_name}>
                <ProductImage src={r.product_photo} name={r.product_name} style={{ width: '100%', height: '100%', padding: '10%' }} />
              </button>
            )}
            <div className="rvh-body">
              <Stars n={Number(r.rating)} />
              {r.comment && <p>{r.comment}</p>}
              <div className="rv-by"><b>{r.name}</b></div>
              <button className="rvh-toy" onClick={() => navigate(`/product/${r.product_id}`)}>{r.product_name} ›</button>
            </div>
          </article>
        ))}
      </div>
      {big && <Lightbox pics={big} onClose={() => setBig(null)} />}
    </section>
  )
}

// ── The page a review link opens ─────────────────────────────────────────────
// Staff send the link (Back office → Website → Reviews), usually on Instagram,
// so it opens on a phone: the toy, the stars, a few words, some pictures.
const MAX_PICS = 5
export function ReviewLinkPage({ token }) {
  const [info, setInfo] = useState(null)
  const [bad, setBad] = useState('')
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [pics, setPics] = useState([])
  const [adding, setAdding] = useState(0)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [editing, setEditing] = useState(false)

  const load = useCallback(() => supabase.shop('review-info', { token }).then(({ data, error }) => {
    if (error || !data) setBad(error?.message || 'This link is not valid')
    else setInfo(data)
  }), [token])
  useEffect(() => { load() }, [load])

  function edit() {
    const r = info.review
    setRating(r.rating); setComment(r.comment); setPics(r.photos); setErr(''); setEditing(true); window.scrollTo(0, 0)
  }

  async function add(files) {
    const list = Array.from(files || []).slice(0, MAX_PICS - pics.length)
    if (!list.length) return
    setErr(''); setAdding(list.length)
    for (const f of list) {
      try {
        const { url } = await uploadImage(f, { prefix: 'web' })
        if (!url || url.startsWith('data:')) throw new Error('That picture did not upload. Please try again')
        setPics(a => (a.length >= MAX_PICS ? a : [...a, url]))
      } catch (e) { setErr(e.message || 'That picture did not upload. Please try again') }
      setAdding(n => n - 1)
    }
    setAdding(0)
  }

  async function send() {
    if (!rating) { setErr('Tap the stars to rate it'); return }
    if (!editing && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setErr('Please write your email address'); return }
    setBusy(true); setErr('')
    const { error } = await supabase.shop('review-submit', { token, rating, comment, name, email: email.trim(), photos: pics, edit: editing })
    if (error) { setBusy(false); setErr(error.message || 'Please try again'); return }
    // The page now shows the review as it was saved
    await load()
    setBusy(false); setEditing(false); window.scrollTo(0, 0)
  }

  return (
    <div className="rl">
      <style>{REVIEWS_CSS + REVIEW_LINK_CSS}</style>
      <div className="rl-logo"><Logo /></div>
      <div className="rl-card">
        {info?.review && !editing ? (
          <>
            <div className="rl-msg top">
              <span className="rl-tick"><Check size={30} /></span>
              <h1>Thank you!</h1>
              <p>Here’s your review of {info.product}.</p>
            </div>
            <div className="rl-mine">
              <Stars n={Number(info.review.rating)} size={22} />
              {info.review.comment && <p>{info.review.comment}</p>}
              {info.review.photos.map(u => <img key={u} src={u} alt="From your review" loading="lazy" />)}
            </div>
            {info.canEdit && (
              <>
                <button className="rl-send ghost" onClick={edit}><Pencil size={16} /> Edit my review</button>
                <p className="rl-fine">You can change it once.</p>
              </>
            )}
          </>
        ) : !info ? (
          <div className="rl-msg"><h1>{bad ? 'Link not available' : 'Loading…'}</h1>{bad && <p>{bad}</p>}</div>
        ) : (
          <>
            <h1>{editing ? 'Edit your review' : `${info.name ? `Hi ${info.name}, review` : 'Review'} the product you bought from us`}</h1>
            <div className="rl-toy">
              <ProductImage src={info.photo} name={info.product} style={{ width: 84, height: 84, flex: 'none' }} />
              <b>{info.product}</b>
            </div>
            <div className="rl-label">Your rating</div>
            <div className="rl-stars" role="radiogroup" aria-label="Your rating">
              {[1, 2, 3, 4, 5].map(n => (
                <button key={n} type="button" role="radio" aria-checked={n === rating} aria-label={`${n} star${n > 1 ? 's' : ''}`} className={n <= rating ? 'on' : ''} onClick={() => { setRating(n); setErr('') }}>
                  <Star size={36} strokeWidth={1.5} fill={n <= rating ? 'currentColor' : 'none'} />
                </button>
              ))}
            </div>
            <label className="rl-label" htmlFor="rl-text">Your review</label>
            <textarea id="rl-text" value={comment} onChange={e => setComment(e.target.value)} maxLength={1000} rows={4} placeholder="What did you think of it?" />
            <div className="rl-label">Pictures</div>
            <div className="rl-pics">
              {pics.map(u => (
                <div key={u} className="rl-pic"><img src={u} alt="" /><button type="button" aria-label="Remove this picture" onClick={() => setPics(a => a.filter(x => x !== u))}><X size={14} /></button></div>
              ))}
              {adding > 0 && <div className="rl-pic wait">Adding…</div>}
              {!adding && pics.length < MAX_PICS && (
                <label className="rl-add">
                  <Camera size={20} />{pics.length ? 'Add more' : 'Add pictures'}
                  <input type="file" accept="image/*" multiple hidden disabled={busy} onChange={e => { const f = Array.from(e.target.files || []); e.target.value = ''; add(f) }} />
                </label>
              )}
            </div>
            {!info.name && !editing && (
              <>
                <label className="rl-label" htmlFor="rl-name">Your name</label>
                <input id="rl-name" value={name} onChange={e => setName(e.target.value)} maxLength={120} autoComplete="name" />
              </>
            )}
            {!editing && (
              <>
                <label className="rl-label" htmlFor="rl-email">Your email</label>
                <input id="rl-email" type="email" inputMode="email" autoComplete="email" value={email} onChange={e => { setEmail(e.target.value); setErr('') }} maxLength={200} />
                <div className="rl-note">Not shown on our website. It lets us link your review to your Joy Club account.</div>
              </>
            )}
            {err && <div className="rl-err" role="alert">{err}</div>}
            <button className="rl-send" disabled={busy || adding > 0} onClick={send}>{busy ? 'Sending…' : editing ? 'Save changes' : 'Send review'}</button>
            {editing && <button className="rl-send ghost" disabled={busy} onClick={() => { setEditing(false); window.scrollTo(0, 0) }}>Cancel</button>}
            <p className="rl-fine">{editing ? 'You can change your review once. We look at it again before it shows on our website.' : 'Your review and pictures may be shown on our website, with your first name.'}</p>
          </>
        )}
      </div>
    </div>
  )
}

const REVIEW_LINK_CSS = `
  .rl{ min-height:100vh; box-sizing:border-box; padding:26px 16px 50px; background:#f8f7f4; color:#0d1b2a; }
  .rl-logo{ display:flex; justify-content:center; margin-bottom:20px; }
  .rl-logo img, .rl-logo svg{ height:44px; width:auto; }
  .rl-card{ box-sizing:border-box; max-width:480px; margin:0 auto; background:#fff; border:1px solid #ebe7e0; border-radius:16px; padding:26px 22px 22px; }
  .rl-card h1{ margin:0 0 18px; font-size:21px; font-weight:800; line-height:1.3; letter-spacing:-.2px; text-wrap:balance; }
  .rl-toy{ display:flex; align-items:center; gap:14px; padding:10px; border:1px solid #ece6dc; border-radius:12px; font-size:15px; line-height:1.4; }
  .rl-toy b{ min-width:0; overflow-wrap:anywhere; }
  .rl-label{ display:block; margin:22px 0 8px; font-size:13px; font-weight:700; }
  .rl-stars{ display:flex; gap:4px; margin-left:-5px; }
  .rl-stars button{ background:none; border:0; padding:5px; cursor:pointer; color:#cfc8bd; transition:transform .12s, color .12s; line-height:0; }
  .rl-stars button.on{ color:#FFB627; }
  .rl-stars button:active{ transform:scale(.88); }
  .rl-card textarea, .rl-card input:not([type=file]){ width:100%; box-sizing:border-box; border:1px solid #d8d1c6; border-radius:10px; padding:12px; font:inherit; font-size:16px; color:inherit; background:#fff; resize:vertical; }
  .rl-pics{ display:grid; grid-template-columns:repeat(3, 1fr); gap:8px; }
  .rl-pic, .rl-add{ position:relative; aspect-ratio:1; border-radius:10px; overflow:hidden; background:#f4f1ec; }
  .rl-pic img{ width:100%; height:100%; object-fit:cover; display:block; }
  .rl-pic button{ position:absolute; top:5px; right:5px; width:28px; height:28px; border-radius:50%; border:0; background:rgba(13,27,42,.75); color:#fff; display:flex; align-items:center; justify-content:center; cursor:pointer; }
  .rl-pic.wait{ display:flex; align-items:center; justify-content:center; font-size:12.5px; color:#77706a; }
  .rl-add{ box-sizing:border-box; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:6px; border:1.5px dashed #cfc6b8; background:#faf8f4; font-size:12.5px; font-weight:600; cursor:pointer; }
  .rl-add:only-child{ grid-column:1 / -1; aspect-ratio:auto; min-height:92px; }
  .rl-note{ margin-top:6px; font-size:12px; line-height:1.5; color:#77706a; }
  .rl-err{ margin-top:14px; font-size:13.5px; color:#c62828; }
  .rl-send{ width:100%; margin-top:20px; padding:15px; border:0; border-radius:11px; background:#0b0b14; color:#fff; font:inherit; font-size:15px; font-weight:700; cursor:pointer; }
  .rl-send.ghost{ display:flex; align-items:center; justify-content:center; gap:8px; margin-top:10px; background:#fff; color:#0d1b2a; border:1px solid #d8d1c6; }
  .rl-msg.top{ padding:6px 0 18px; }
  .rl-mine{ border-top:1px solid #ece6dc; padding:18px 0 10px; }
  .rl-mine p{ margin:10px 0 0; font-size:15px; line-height:1.6; overflow-wrap:anywhere; white-space:pre-line; }
  .rl-mine img{ display:block; width:100%; margin-top:12px; border-radius:12px; background:#f4f1ec; }
  .rl-send:disabled{ opacity:.45; cursor:not-allowed; }
  .rl-fine{ margin:12px 0 0; font-size:12px; line-height:1.5; color:#77706a; text-align:center; }
  .rl-msg{ text-align:center; padding:18px 0; }
  .rl-msg h1{ margin-bottom:8px; } .rl-msg p{ margin:0; font-size:14.5px; line-height:1.6; color:#6b6560; }
  .rl-tick{ display:inline-flex; width:60px; height:60px; margin-bottom:16px; border-radius:50%; align-items:center; justify-content:center; background:#dcfce7; color:#16a34a; }
`

export const REVIEWS_CSS = `
  .rv-stars{ display:inline-flex; gap:1px; color:#d8d3cb; vertical-align:middle; }
  .rv-stars .on{ color:#FFB627; }
  .rv-by{ font-size:12.5px; color:#8a8278; margin-top:8px; }
  .rv-by b{ color:#0d1b2a; }
  .rv-ok{ color:#1D9E75; font-weight:600; white-space:nowrap; }

  .rvp{ box-sizing:border-box; max-width:1660px; margin:10px auto 0; padding:34px 24px 10px; scroll-margin-top:84px; }
  .rvp-head{ border-top:1px solid #ece6dc; padding-top:30px; }
  .rvp-head{ display:flex; align-items:baseline; justify-content:space-between; gap:12px; flex-wrap:wrap; margin-bottom:16px; }
  .rvp-head .sh-h2{ margin:0; }
  .rvp-sum{ display:flex; align-items:center; gap:8px; font-size:13px; color:#6b6258; }
  .rvp-sum b{ font-size:22px; color:#0d1b2a; }
  .rvp-list{ display:grid; grid-template-columns:repeat(4, 1fr); gap:14px; align-items:start; }
  @media(max-width:1280px){ .rvp-list{ grid-template-columns:repeat(3, 1fr); } }
  @media(max-width:900px){ .rvp-list{ grid-template-columns:repeat(2, 1fr); } }
  .rvp-card{ border:1px solid #ece6dc; border-radius:14px; background:#fff; overflow:hidden; }
  .rvp-pic{ position:relative; display:block; width:100%; aspect-ratio:4/5; padding:0; border:0; overflow:hidden; cursor:zoom-in; background:#f4f1ec; }
  .rvp-pic img{ width:100%; height:100%; object-fit:cover; display:block; }
  .rvp-body{ padding:16px 18px 18px; }
  .rvp-body p, .rvh-body p{ margin:8px 0 0; font-size:14px; line-height:1.55; color:#2c2620; overflow-wrap:anywhere; }
  @media(max-width:600px){ .rvp-list{ grid-template-columns:1fr; } }
  .rv-count{ position:absolute; right:10px; bottom:10px; display:inline-flex; align-items:center; gap:6px; padding:6px 11px; border-radius:99px; background:rgba(13,27,42,.78); color:#fff; font-size:12.5px; font-weight:600; }

  .rvh{ text-align:center; padding:56px 0 40px; }
  .rvh h2{ margin:6px 0 22px; }
  .rvh-row{ display:flex; justify-content:safe center; gap:14px; overflow-x:auto; scroll-snap-type:x mandatory; padding:4px max(3vw, 18px) 14px; scrollbar-width:none; text-align:left; }
  .rvh-row::-webkit-scrollbar{ display:none; }
  .rvh-card{ flex:0 0 clamp(270px, 27vw, 400px); scroll-snap-align:start; background:#fff; border:1px solid #ece6dc; border-radius:16px; overflow:hidden; display:flex; flex-direction:column; }
  .rvh-pic{ position:relative; display:block; width:100%; aspect-ratio:4/5; padding:0; border:0; background:#f4f1ec; cursor:zoom-in; overflow:hidden; }
  .rvh-pic img{ width:100%; height:100%; object-fit:cover; display:block; }
  .rvh-body{ padding:14px 16px 16px; display:flex; flex-direction:column; flex:1; }
  .rvh-body p{ display:-webkit-box; -webkit-line-clamp:4; -webkit-box-orient:vertical; overflow:hidden; }
  .rvh-toy{ margin-top:auto; padding:10px 0 0; border:0; background:none; text-align:left; font-size:13px; font-weight:700; color:#0d1b2a; cursor:pointer; text-decoration:underline; text-underline-offset:3px; }
  @media(max-width:600px){ .rvh-card{ flex-basis:82%; } }

  .rv-lb{ position:fixed; inset:0; z-index:100000; background:rgba(10,10,10,.88); display:flex; align-items:center; justify-content:center; padding:24px; cursor:zoom-out; }
  .rv-lb img{ max-width:100%; max-height:100%; border-radius:12px; cursor:default; }
  .rv-lb-x, .rv-lb-go{ position:absolute; width:44px; height:44px; padding:0; border-radius:50%; border:0; background:rgba(40,40,40,.7); color:#fff; display:flex; align-items:center; justify-content:center; cursor:pointer; }
  .rv-lb-x{ top:14px; right:14px; }
  .rv-lb-go{ top:50%; margin-top:-22px; } .rv-lb-go.back{ left:14px; } .rv-lb-go.fwd{ right:14px; }
  .rv-lb-n{ position:absolute; bottom:18px; left:50%; translate:-50% 0; padding:5px 12px; border-radius:99px; background:rgba(40,40,40,.7); color:#fff; font-size:13px; }
`
