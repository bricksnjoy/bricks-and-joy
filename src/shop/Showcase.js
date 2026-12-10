import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { X, ChevronLeft, ChevronRight, LayoutGrid } from 'lucide-react'
import { useShop, money, effPrice, onSale } from './core'

// A collection, one toy at a time, full screen. It opens on the whole row of
// them under the collection's name; choose one and it slides in large, on a
// backdrop coloured from the toy itself, with the collection's name written
// huge behind it. Arrows, a swipe, the keyboard or the dots move along.
//
// Our photos are toys on white. On a coloured backdrop the white has to go, so
// each photo is cut out in the browser: the white that touches the picture's
// edge is made see-through (white inside the toy stays), and the toy's own
// strongest colour is taken for the backdrop. Photos from another site cannot
// be read, so those keep a soft white card instead.

const cutCache = new Map()

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
  let h = 0, s = 0
  const l = (mx + mn) / 2
  if (mx !== mn) {
    const d = mx - mn
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
    h *= 60
  }
  return [h, s, l]
}

async function makeCutout(src) {
  const { fetchImageBlob, enhancePhoto, storagePathFromUrl } = await import('../lib/imageCompress')
  if (!storagePathFromUrl(src)) return null
  const raw = await fetchImageBlob(src)
  const better = await enhancePhoto(raw, { minSide: 1400, maxDim: 1600 }).catch(() => null)
  const bmp = await createImageBitmap(better?.blob || raw)
  const scale = Math.min(1, 1400 / Math.max(bmp.width, bmp.height))
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale)
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const ctx = c.getContext('2d')
  ctx.drawImage(bmp, 0, 0, w, h)
  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data
  const N = w * h
  // Paper white: light and colourless
  const paper = i => {
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2]
    return d[i * 4 + 3] < 24 || (Math.min(r, g, b) > 226 && Math.max(r, g, b) - Math.min(r, g, b) < 22)
  }
  const bg = new Uint8Array(N)
  const stack = new Int32Array(N)
  let sp = 0
  const seed = i => { if (!bg[i] && paper(i)) { bg[i] = 1; stack[sp++] = i } }
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x) }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1) }
  while (sp) {
    const i = stack[--sp], x = i % w
    if (x > 0) seed(i - 1)
    if (x < w - 1) seed(i + 1)
    if (i >= w) seed(i - w)
    if (i < N - w) seed(i + w)
  }
  const cleared = bg.reduce((a, v) => a + v, 0)
  if (cleared < N * 0.04) return { url: URL.createObjectURL(better?.blob || raw), color: null, cut: false }
  // Clear the background; soften the pixels along its edge so the toy isn't jagged
  const hues = new Float64Array(36)
  for (let i = 0; i < N; i++) {
    if (bg[i]) { d[i * 4 + 3] = 0; continue }
    const x = i % w
    const nearBg = (x > 0 && bg[i - 1]) || (x < w - 1 && bg[i + 1]) || (i >= w && bg[i - w]) || (i < N - w && bg[i + w])
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2]
    if (nearBg) {
      const light = Math.min(r, g, b)
      if (light > 200) d[i * 4 + 3] = Math.round(255 * Math.max(0.25, (255 - light) / 55))
    }
    if ((i & 3) === 0) {
      const [hh, s, l] = rgbToHsl(r, g, b)
      if (s > 0.25 && l > 0.12 && l < 0.85) hues[Math.floor(hh / 10) % 36] += s * (1 - Math.abs(l - 0.5))
    }
  }
  ctx.putImageData(img, 0, 0)
  // The strongest hue, smoothed with its neighbours
  let best = -1, bestV = 0
  for (let k = 0; k < 36; k++) {
    const v = hues[k] + 0.5 * (hues[(k + 35) % 36] + hues[(k + 1) % 36])
    if (v > bestV) { bestV = v; best = k }
  }
  const total = hues.reduce((a, v) => a + v, 0)
  const color = best >= 0 && bestV > total * 0.08 ? best * 10 + 5 : null
  const blob = await new Promise(r => c.toBlob(r, 'image/png'))
  return { url: URL.createObjectURL(blob), color, cut: true }
}

function useCutout(src) {
  const [res, setRes] = useState(() => (src && cutCache.get(src)?.res) || null)
  useEffect(() => {
    if (!src) return
    let live = true
    if (!cutCache.has(src)) {
      const job = { res: null }
      job.p = makeCutout(src).catch(() => null).then(r => { job.res = r; return r })
      cutCache.set(src, job)
    }
    const job = cutCache.get(src)
    if (job.res) setRes(job.res)
    else { setRes(null); job.p.then(r => { if (live) setRes(r) }) }
    return () => { live = false }
  }, [src])
  return res
}

// Start the work for photos the shopper is about to see
const warm = src => { if (src && !cutCache.has(src)) { const job = { res: null }; job.p = makeCutout(src).catch(() => null).then(r => { job.res = r; return r }); cutCache.set(src, job) } }

// A calm, deep backdrop for each toy, from its own colour where we know it
const FALLBACK_HUES = [350, 18, 145, 210, 265, 40, 190, 320]
const backdrop = (hue, i) => {
  const h = hue == null ? FALLBACK_HUES[i % FALLBACK_HUES.length] : hue
  return { base: `hsl(${h} 46% 26%)`, glow: `hsl(${h} 58% 40%)`, ink: `hsl(${h} 60% 62% / .16)` }
}

function Toy({ p, className, onClick }) {
  const cut = useCutout(p.photo_url)
  if (!p.photo_url) return <div className={`${className} sc-nopic`} onClick={onClick}>{p.name}</div>
  const url = cut?.url || p.photo_url
  return (
    <div className={`${className}${cut?.cut ? ' is-cut' : ' is-card'}`} onClick={onClick}>
      <img src={url} alt={p.name} draggable={false} />
    </div>
  )
}

export default function Showcase({ title, items, onClose }) {
  const { addToCart, navigate } = useShop()
  const [mode, setMode] = useState('row')         // 'row' | 'one'
  const [idx, setIdx] = useState(0)
  const [dir, setDir] = useState(1)
  const [hues, setHues] = useState({})
  const touch = useRef(null)
  const swiped = useRef(0)
  const count = items.length
  const p = items[idx] || items[0]

  // Learn each toy's colour as its cutout arrives
  useEffect(() => {
    let live = true
    items.forEach(it => { warm(it.photo_url) })
    items.forEach(it => cutCache.get(it.photo_url)?.p?.then(r => { if (live && r) setHues(h => (h[it.id] === r.color ? h : { ...h, [it.id]: r.color })) }))
    return () => { live = false }
  }, [items])

  const go = useCallback(step => {
    if (!count) return
    setDir(step >= 0 ? 1 : -1)
    setIdx(i => (i + step + count) % count)
  }, [count])
  const pick = i => { setDir(i >= idx ? 1 : -1); setIdx(i); setMode('one') }

  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const key = e => {
      if (e.key === 'Escape') { if (mode === 'one') setMode('row'); else onClose() }
      if (mode === 'one' && e.key === 'ArrowRight') go(1)
      if (mode === 'one' && e.key === 'ArrowLeft') go(-1)
    }
    window.addEventListener('keydown', key)
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', key) }
  }, [mode, go, onClose])

  const onDown = e => { touch.current = { x: e.clientX, y: e.clientY, t: Date.now() } }
  const onUp = e => {
    const s = touch.current; touch.current = null
    if (!s || mode !== 'one') return
    const dx = e.clientX - s.x, dy = e.clientY - s.y
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) { swiped.current = Date.now(); go(dx < 0 ? 1 : -1) }
  }

  const word = useMemo(() => String(title || '').toUpperCase(), [title])
  if (!count) return null
  const look = mode === 'one' ? backdrop(hues[p.id], idx) : { base: '#f3efe8', glow: '#ffffff', ink: 'rgba(30,20,10,.06)' }
  const sale = onSale(p)

  return (
    <div className={`sc-root sc-${mode}`} role="dialog" aria-label={title}
      style={{ '--sc-base': look.base, '--sc-glow': look.glow, '--sc-ink': look.ink }}
      onPointerDown={onDown} onPointerUp={onUp} onPointerCancel={() => { touch.current = null }}>
      <div className="sc-word" aria-hidden="true">{word}</div>

      <div className="sc-top">
        {mode === 'one'
          ? <button className="sc-btn sc-back" onClick={() => setMode('row')}><LayoutGrid size={16} /> All {title}</button>
          : <span className="sc-kicker">{count} {count === 1 ? 'set' : 'sets'}</span>}
        <button className="sc-btn sc-close" aria-label="Close" onClick={onClose}><X size={20} /></button>
      </div>

      {mode === 'row' ? (
        <div className="sc-rowwrap">
          <div className="sc-eyebrow">Bricks &amp; Joy collection</div>
          <h2 className="sc-title">{title}</h2>
          <div className="sc-row">
            {items.map((it, i) => (
              <button key={it.id} className="sc-tile" onClick={() => pick(i)} style={{ animationDelay: `${Math.min(i, 10) * 60}ms` }}>
                <Toy p={it} className="sc-tile-pic" />
                <span className="sc-tile-name">{it.name}</span>
                <span className="sc-tile-price">{money(effPrice(it))}</span>
              </button>
            ))}
          </div>
          <div className="sc-hint">Choose one to see it up close</div>
        </div>
      ) : (
        <>
          <div className="sc-stage">
            <Toy key={p.id} p={p} className={`sc-hero ${dir > 0 ? 'from-right' : 'from-left'}`} onClick={() => { if (Date.now() - swiped.current > 400) navigate(`/product/${p.id}`) }} />
          </div>
          <div className="sc-info" key={`i${p.id}`}>
            <div className="sc-count">{title} · {String(idx + 1).padStart(2, '0')} / {String(count).padStart(2, '0')}</div>
            <div className="sc-name">{p.name}</div>
            <div className="sc-price">{money(effPrice(p))}{sale && <s>{money(p.sell_price)}</s>}</div>
            <div className="sc-actions">
              {count > 1 && <button className="sc-nav" aria-label="Previous" onClick={() => go(-1)}><ChevronLeft size={20} /></button>}
              <button className="sc-add" onClick={() => addToCart(p)}>Add to cart</button>
              {count > 1 && <button className="sc-nav" aria-label="Next" onClick={() => go(1)}><ChevronRight size={20} /></button>}
            </div>
            <button className="sc-more" onClick={() => navigate(`/product/${p.id}`)}>View details</button>
            {count > 1 && <div className="sc-dots">
              {items.map((it, i) => <button key={it.id} aria-label={it.name} className={i === idx ? 'on' : ''} onClick={() => { setDir(i >= idx ? 1 : -1); setIdx(i) }} />)}
            </div>}
          </div>
          {count > 1 && <>
          <button className="sc-side sc-prev" aria-label="Previous" onClick={() => go(-1)}><ChevronLeft size={34} strokeWidth={1.3} /></button>
          <button className="sc-side sc-next" aria-label="Next" onClick={() => go(1)}><ChevronRight size={34} strokeWidth={1.3} /></button>
          </>}
        </>
      )}
    </div>
  )
}

export const SHOWCASE_CSS = `
.sc-root{position:fixed;inset:0;z-index:400;overflow:hidden;color:#fff;background:radial-gradient(120% 90% at 50% 40%,var(--sc-glow) 0%,var(--sc-base) 62%);transition:background .7s ease;touch-action:pan-y;user-select:none;-webkit-user-select:none;font-family:inherit;animation:scFade .35s ease}
.sc-root.sc-row{color:#1d1a16;overflow-y:auto}
@keyframes scFade{from{opacity:0}to{opacity:1}}
.sc-word{position:absolute;left:50%;top:46%;transform:translate(-50%,-50%);white-space:nowrap;font-weight:900;letter-spacing:-.02em;line-height:.85;font-size:clamp(90px,19vw,330px);color:var(--sc-ink);pointer-events:none;transition:color .7s ease}
.sc-row .sc-word{top:62%}
.sc-top{position:absolute;top:0;left:0;right:0;display:flex;justify-content:space-between;align-items:center;padding:18px 22px;z-index:3}
.sc-btn{display:inline-flex;align-items:center;gap:7px;border:1px solid currentColor;border-color:rgba(127,127,127,.35);background:rgba(255,255,255,.08);color:inherit;border-radius:999px;padding:8px 14px;font:inherit;font-size:13px;font-weight:600;cursor:pointer;backdrop-filter:blur(6px)}
.sc-close{padding:8px}
.sc-kicker{font-size:12px;letter-spacing:.18em;text-transform:uppercase;opacity:.6;font-weight:700}
.sc-rowwrap{position:relative;z-index:2;min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:80px 0 40px}
.sc-eyebrow{font-size:11.5px;letter-spacing:.24em;text-transform:uppercase;opacity:.55;font-weight:700}
.sc-title{font-size:clamp(26px,3.6vw,44px);letter-spacing:.06em;text-transform:uppercase;font-weight:500;margin:8px 0 26px;text-align:center}
.sc-row{display:flex;gap:18px;overflow-x:auto;scroll-snap-type:x mandatory;padding:6px max(22px,calc(50vw - 560px)) 14px;max-width:100vw;box-sizing:border-box;scrollbar-width:none}
.sc-row::-webkit-scrollbar{display:none}
.sc-row>:first-child{margin-left:auto}.sc-row>:last-child{margin-right:auto}
.sc-tile{flex:0 0 auto;width:clamp(170px,22vw,240px);scroll-snap-align:center;border:0;background:none;padding:0;cursor:pointer;font:inherit;color:inherit;display:flex;flex-direction:column;align-items:center;gap:6px;animation:scRise .55s cubic-bezier(.2,.8,.2,1) both}
@keyframes scRise{from{opacity:0;transform:translateY(24px)}to{opacity:1;transform:none}}
.sc-tile-pic{width:100%;aspect-ratio:1;display:flex;align-items:center;justify-content:center;transition:transform .35s cubic-bezier(.2,.8,.2,1)}
.sc-tile:hover .sc-tile-pic{transform:translateY(-8px) scale(1.04)}
.sc-tile-pic img{max-width:100%;max-height:100%;object-fit:contain;filter:drop-shadow(0 14px 16px rgba(0,0,0,.18))}
.sc-tile-pic.is-card{background:#fff;border-radius:16px}
.sc-tile-name{font-size:13.5px;font-weight:700;text-align:center;line-height:1.25}
.sc-tile-price{font-size:12.5px;opacity:.6;font-weight:600}
.sc-hint{margin-top:18px;font-size:12px;opacity:.5;letter-spacing:.06em}
.sc-stage{position:absolute;left:0;right:0;top:70px;bottom:clamp(190px,30vh,240px);display:flex;align-items:center;justify-content:center;z-index:2;pointer-events:none}
.sc-hero{height:88%;width:min(86vw,860px);display:flex;align-items:center;justify-content:center;pointer-events:auto;cursor:pointer}
.sc-hero img{max-width:100%;max-height:100%;object-fit:contain;filter:drop-shadow(0 30px 30px rgba(0,0,0,.35));pointer-events:none}
.sc-hero.is-card img{background:#fff;border-radius:20px;padding:4%;box-sizing:border-box}
.sc-hero.from-right{animation:scInR .65s cubic-bezier(.2,.8,.2,1)}
.sc-hero.from-left{animation:scInL .65s cubic-bezier(.2,.8,.2,1)}
@keyframes scInR{from{opacity:0;transform:translateX(42vw) rotate(4deg) scale(.9)}to{opacity:1;transform:none}}
@keyframes scInL{from{opacity:0;transform:translateX(-42vw) rotate(-4deg) scale(.9)}to{opacity:1;transform:none}}
.sc-nopic{font-size:22px;font-weight:700;opacity:.7}
.sc-info{position:absolute;left:0;right:0;bottom:0;padding:0 20px clamp(18px,4vh,34px);display:flex;flex-direction:column;align-items:center;text-align:center;z-index:3;animation:scRise .5s .08s cubic-bezier(.2,.8,.2,1) both}
.sc-count{font-size:11px;letter-spacing:.22em;text-transform:uppercase;opacity:.65;font-weight:700}
.sc-name{font-size:clamp(18px,2.4vw,26px);letter-spacing:.08em;text-transform:uppercase;font-weight:600;margin-top:6px;max-width:760px}
.sc-price{font-size:14px;opacity:.85;margin-top:4px;font-weight:600}
.sc-price s{opacity:.55;margin-left:8px;font-weight:400}
.sc-actions{display:flex;align-items:center;gap:14px;margin-top:14px}
.sc-nav{width:38px;height:38px;border-radius:50%;border:1px solid rgba(255,255,255,.35);background:transparent;color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer}
.sc-add{border:0;border-radius:999px;background:#fff;color:#1d1a16;font:inherit;font-weight:800;font-size:13px;letter-spacing:.08em;text-transform:uppercase;padding:12px 26px;cursor:pointer;box-shadow:0 8px 22px rgba(0,0,0,.25)}
.sc-add:active{transform:scale(.97)}
.sc-more{margin-top:10px;background:none;border:0;color:#fff;opacity:.7;font:inherit;font-size:12.5px;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.sc-dots{display:flex;gap:6px;margin-top:12px;flex-wrap:wrap;justify-content:center;max-width:80vw}
.sc-dots button{width:18px;height:3px;border:0;border-radius:2px;background:rgba(255,255,255,.3);padding:0;cursor:pointer;transition:all .3s}
.sc-dots button.on{width:34px;background:#fff}
.sc-side{position:absolute;top:44%;transform:translateY(-50%);z-index:3;background:none;border:0;color:#fff;opacity:.55;cursor:pointer;padding:14px}
.sc-side:hover{opacity:1}
.sc-prev{left:max(6px,2vw)}
.sc-next{right:max(6px,2vw)}
@media (max-width:640px){.sc-side{display:none}.sc-word{top:38%}.sc-stage{bottom:230px}}
.sh-colls{display:flex;gap:12px;overflow-x:auto;padding:4px 2px 14px;margin-bottom:6px;scrollbar-width:none}
.sh-colls::-webkit-scrollbar{display:none}
.sh-coll{flex:0 0 auto;width:150px;border:1px solid #efe6d6;background:#fff;border-radius:16px;padding:10px 10px 12px;cursor:pointer;font:inherit;display:flex;flex-direction:column;align-items:center;gap:6px;transition:transform .2s,box-shadow .2s;color:#1d1a16}
.sh-coll:hover{transform:translateY(-3px);box-shadow:0 10px 22px rgba(80,50,10,.1)}
.sh-coll.on{border-color:#f5a623;box-shadow:0 0 0 2px #f5a62355}
.sh-coll-pic{width:100%;height:96px;display:flex;align-items:center;justify-content:center}
.sh-coll-pic img{max-width:100%;max-height:100%;object-fit:contain}
.sh-coll-name{font-weight:800;font-size:13.5px}
.sh-coll-n{font-size:11.5px;color:#9a9186;font-weight:600}
.sh-swipe{display:inline-flex;align-items:center;gap:6px;border:0;border-radius:999px;background:#1d1a16;color:#fff;font:inherit;font-weight:700;font-size:13px;padding:9px 16px;cursor:pointer}
`
