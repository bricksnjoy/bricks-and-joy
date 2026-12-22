// Customer reviews on the shop: under each toy, and a row of the latest on the
// home page. Only reviews staff have approved come back from the server
// (/api/shop/reviews), with the writer's first name and initial. Nothing shows
// where there are none yet.

import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Star, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { ProductImage } from './core'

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

const when = d => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

// A picture of the finished build, opened big
function Lightbox({ src, onClose }) {
  useEffect(() => {
    const k = e => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  // On the page itself, above the header, whatever the review sits inside
  return createPortal(
    <div className="rv-lb" onClick={onClose} role="dialog" aria-label="Customer photo">
      <style>{REVIEWS_CSS}</style>
      <button className="rv-lb-x" aria-label="Close"><X size={22} /></button>
      <img src={src} alt="A customer's finished build" onClick={e => e.stopPropagation()} />
    </div>, document.body)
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
            {r.photo_url && <button className="rvp-pic" onClick={() => setBig(r.photo_url)} aria-label="Open the photo"><img src={r.photo_url} alt="" loading="lazy" /></button>}
            <div className="rvp-body">
              <Stars n={Number(r.rating)} />
              {r.comment && <p>{r.comment}</p>}
              <div className="rv-by"><b>{r.name}</b> · {when(r.created_at)} · <span className="rv-ok">Verified buyer</span></div>
            </div>
          </article>
        ))}
      </div>
      {big && <Lightbox src={big} onClose={() => setBig(null)} />}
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
            <button className="rvh-pic" onClick={() => r.photo_url ? setBig(r.photo_url) : navigate(`/product/${r.product_id}`)} aria-label={r.photo_url ? 'Open the photo' : r.product_name}>
              {r.photo_url ? <img src={r.photo_url} alt="" loading="lazy" />
                : <ProductImage src={r.product_photo} name={r.product_name} style={{ width: '100%', height: '100%', padding: '10%' }} />}
            </button>
            <div className="rvh-body">
              <Stars n={Number(r.rating)} />
              {r.comment && <p>{r.comment}</p>}
              <div className="rv-by"><b>{r.name}</b></div>
              <button className="rvh-toy" onClick={() => navigate(`/product/${r.product_id}`)}>{r.product_name} ›</button>
            </div>
          </article>
        ))}
      </div>
      {big && <Lightbox src={big} onClose={() => setBig(null)} />}
    </section>
  )
}

export const REVIEWS_CSS = `
  .rv-stars{ display:inline-flex; gap:1px; color:#d8d3cb; vertical-align:middle; }
  .rv-stars .on{ color:#FFB627; }
  .rv-by{ font-size:12.5px; color:#8a8278; margin-top:8px; }
  .rv-by b{ color:#0d1b2a; }
  .rv-ok{ color:#1D9E75; font-weight:600; white-space:nowrap; }

  .rvp{ max-width:min(1200px, 94%); margin:10px auto 0; padding:34px 0 10px; border-top:1px solid #ece6dc; scroll-margin-top:84px; }
  .rvp-head{ display:flex; align-items:baseline; justify-content:space-between; gap:12px; flex-wrap:wrap; margin-bottom:16px; }
  .rvp-head .sh-h2{ margin:0; }
  .rvp-sum{ display:flex; align-items:center; gap:8px; font-size:13px; color:#6b6258; }
  .rvp-sum b{ font-size:22px; color:#0d1b2a; }
  .rvp-list{ display:grid; grid-template-columns:repeat(auto-fill, minmax(320px, 1fr)); gap:14px; }
  .rvp-card{ display:flex; gap:14px; padding:16px; border:1px solid #ece6dc; border-radius:14px; background:#fff; }
  .rvp-pic{ flex:none; width:112px; height:112px; padding:0; border:0; border-radius:10px; overflow:hidden; cursor:zoom-in; background:#f4f1ec; }
  .rvp-pic img{ width:100%; height:100%; object-fit:cover; display:block; }
  .rvp-body{ min-width:0; flex:1; }
  .rvp-body p, .rvh-body p{ margin:8px 0 0; font-size:14px; line-height:1.55; color:#2c2620; overflow-wrap:anywhere; }
  @media(max-width:600px){ .rvp-list{ grid-template-columns:1fr; } .rvp-pic{ width:92px; height:92px; } }

  .rvh{ text-align:center; padding:56px 0 40px; }
  .rvh h2{ margin:6px 0 22px; }
  .rvh-row{ display:flex; justify-content:safe center; gap:14px; overflow-x:auto; scroll-snap-type:x mandatory; padding:4px max(3vw, 18px) 14px; scrollbar-width:none; text-align:left; }
  .rvh-row::-webkit-scrollbar{ display:none; }
  .rvh-card{ flex:0 0 clamp(230px, 26vw, 300px); scroll-snap-align:start; background:#fff; border:1px solid #ece6dc; border-radius:16px; overflow:hidden; display:flex; flex-direction:column; }
  .rvh-pic{ display:block; width:100%; aspect-ratio:1; padding:0; border:0; background:#f4f1ec; cursor:zoom-in; overflow:hidden; }
  .rvh-pic img{ width:100%; height:100%; object-fit:cover; display:block; }
  .rvh-body{ padding:14px 16px 16px; display:flex; flex-direction:column; flex:1; }
  .rvh-body p{ display:-webkit-box; -webkit-line-clamp:4; -webkit-box-orient:vertical; overflow:hidden; }
  .rvh-toy{ margin-top:auto; padding:10px 0 0; border:0; background:none; text-align:left; font-size:13px; font-weight:700; color:#0d1b2a; cursor:pointer; text-decoration:underline; text-underline-offset:3px; }
  @media(max-width:600px){ .rvh-card{ flex-basis:72%; } }

  .rv-lb{ position:fixed; inset:0; z-index:100000; background:rgba(10,10,10,.88); display:flex; align-items:center; justify-content:center; padding:24px; cursor:zoom-out; }
  .rv-lb img{ max-width:100%; max-height:100%; border-radius:12px; cursor:default; }
  .rv-lb-x{ position:absolute; top:14px; right:14px; width:42px; height:42px; border-radius:50%; border:0; background:rgba(255,255,255,.14); color:#fff; display:flex; align-items:center; justify-content:center; cursor:pointer; }
`
