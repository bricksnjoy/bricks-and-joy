import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { X, ChevronLeft, ChevronRight, Package, Check } from 'lucide-react'
import { useShop, money, effPrice, onSale, isSoldOut } from './core'
import READY_CUTOUTS from './cutouts.json'

// The shop's collections.
//
//   Lineup    — the All Toys page: one collection at a time, its sets in a
//               row inside a panel, the middle one largest.
//   Showcase  — a category, full screen: its sets in a row on a backdrop in
//               the collection's colour, and then one at a time, large, with
//               the name written huge behind it. Arrows, a swipe, the keyboard
//               or the dots move along.
//
// Every photo is made ready in the browser: enlarged and sharpened when small,
// cut out of its white background (the white that touches the picture's edge
// becomes see-through, and so does plain backdrop white caught inside the toy;
// the toy's own white parts stay), and cropped tight to the
// toy, so every toy shows at the same size. The toy's strongest colour is
// picked out for its backdrop. Photos on other sites come through the shop's
// image relay so their pixels can be read too.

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

// Waits (briefly) until the new page's photo has drawn, so the glide lands on it
async function photoReady(sel, ms) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    const img = document.querySelector(sel)
    if (img && img.complete && img.naturalWidth) return
    await new Promise(r => setTimeout(r, 30))
  }
}

// True when the photo's corners are see-through and a fair share of it is too:
// it was cut out already
function hasClearBackdrop(bmp) {
  const S = 64
  const c = document.createElement('canvas')
  c.width = S; c.height = S
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(bmp, 0, 0, S, S)
  const a = ctx.getImageData(0, 0, S, S).data
  const at = (x, y) => a[(y * S + x) * 4 + 3]
  if ([at(0, 0), at(S - 1, 0), at(0, S - 1), at(S - 1, S - 1)].some(v => v > 8)) return false
  let n = 0
  for (let i = 3; i < a.length; i += 4) if (a[i] < 8) n++
  return n > S * S * 0.08
}

async function makeCutout(src) {
  const { fetchImageBlob, enhancePhoto } = await import('../lib/imageCompress')
  // Photos shot on white have a cut-out made ahead of time by an AI model
  // (scripts/make-cutouts.py), which tells a pale floor shadow from white
  // plastic far better than the test below can
  const ready = READY_CUTOUTS[src]
  const raw = await fetchImageBlob((typeof ready === 'string' && ready) || src)
  // Many photos already come cut out: a see-through background with the toy's
  // own soft shadow and reflection. Those are used exactly as they are — the
  // sharpening step would flatten them onto white and the backdrop test below
  // would then eat the toy's white parts (a white picture frame, say).
  let bmp = await createImageBitmap(raw, { imageOrientation: 'from-image' })
  const clear = hasClearBackdrop(bmp)
  if (!clear) {
    const better = await enhancePhoto(raw, { minSide: 1600, maxDim: 2000, minGain: 0.02 }).catch(() => null)
    if (better?.blob) { bmp.close?.(); bmp = await createImageBitmap(better.blob, { imageOrientation: 'from-image' }) }
  }
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale)
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bmp, 0, 0, w, h)
  bmp.close?.()
  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data
  const N = w * h
  // Paper: the studio backdrop — near-pure white (or see-through). Kept tight:
  // a looser test also swallowed the toy's own white plastic where it meets
  // the backdrop (a white camera body, a white eye, photo prints).
  const lum = i => (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3
  const paper = i => {
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2]
    return d[i * 4 + 3] < 24 || (Math.min(r, g, b) > 247 && Math.max(r, g, b) - Math.min(r, g, b) < 8)
  }
  // Shadow: light and grey. It is cleared only where it fades smoothly out of
  // the backdrop — a soft floor shadow or reflection changes a little from one
  // pixel to the next, while a white part meets the backdrop at an edge.
  const shade = i => {
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2]
    return Math.min(r, g, b) > 196 && Math.max(r, g, b) - Math.min(r, g, b) < 18
  }
  const bg = new Uint8Array(N)
  const stack = new Int32Array(N)
  let sp = 0
  const flood = ok => {
    while (sp) {
      const i = stack[--sp], x = i % w
      if (x > 0) ok(i - 1, i)
      if (x < w - 1) ok(i + 1, i)
      if (i >= w) ok(i - w, i)
      if (i < N - w) ok(i + w, i)
    }
  }
  const ghost = new Uint8Array(N)
  if (clear) {
    for (let i = 0; i < N; i++) if (d[i * 4 + 3] < 8) bg[i] = 1
  } else {
  // 1. The backdrop itself, from the picture's edges
  const take = j => { if (!bg[j] && paper(j)) { bg[j] = 1; stack[sp++] = j } }
  for (let x = 0; x < w; x++) { take(x); take((h - 1) * w + x) }
  for (let y = 0; y < h; y++) { take(y * w); take(y * w + w - 1) }
  flood(take)
  // 2. Floor shadows and reflections: only under the toy (its lower part), and
  //    only where they fade smoothly out of the backdrop
  let top = h, bottom = -1
  for (let i = 0; i < N; i++) if (!bg[i]) { const y = (i - (i % w)) / w; if (y < top) top = y; if (y > bottom) bottom = y }
  const floor = top + Math.round((bottom - top) * 0.45)
  // In each column, the lowest pixel that is clearly toy (not backdrop, not
  // pale grey). A shadow lies below it; a white door with a black sill or a
  // tyre underneath it does not.
  const base = new Int32Array(w).fill(-1)
  for (let i = 0; i < N; i++) if (!bg[i] && !shade(i)) { const x = i % w; base[x] = (i - x) / w }
  // Taken over a few neighbouring columns, so a pale base under the toy is
  // kept whole rather than in stripes
  const reach = Math.max(2, Math.round(w * 0.012))
  const lowest = base.slice()
  for (let x = 0; x < w; x++) for (let k = Math.max(0, x - reach); k <= Math.min(w - 1, x + reach); k++) if (lowest[k] > base[x]) base[x] = lowest[k]
  const under = j => { const x = j % w; return (j - x) / w > base[x] && j >= floor * w }
  const soft = (j, from) => {
    if (bg[j] || !under(j) || !shade(j) || Math.abs(lum(j) - lum(from)) > 2) return
    bg[j] = 1; stack[sp++] = j
  }
  for (let i = floor * w; i < N; i++) if (bg[i]) stack[sp++] = i
  flood(soft)
  // 3. What is left of a grey studio floor under the toy becomes a see-through
  //    shadow: the darker it was, the more it shows, so it sits on the backdrop
  //    like a real shadow instead of a pale slab
  const dim = (j) => {
    if (bg[j] || ghost[j] || !under(j) || !shade(j)) return
    ghost[j] = 1; stack[sp++] = j
  }
  for (let i = floor * w; i < N; i++) if (bg[i]) { const x = i % w; if ((x > 0 && !bg[i - 1]) || (x < w - 1 && !bg[i + 1]) || (i >= w && !bg[i - w]) || (i < N - w && !bg[i + w])) stack[sp++] = i }
  flood(dim)
  // White trapped inside the toy — under a car's rear wing, between its
  // wheels — never touches the edge, so the flood above can't reach it. Each
  // such pocket is cleared too when it is plain studio white: very light,
  // colourless and flat. White plastic is shaded, so it varies far more than
  // the backdrop and stays; a pocket too small to see is left alone.
  const blank = i => {
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2]
    return d[i * 4 + 3] < 24 || (Math.min(r, g, b) > 234 && Math.max(r, g, b) - Math.min(r, g, b) < 14)
  }
  const done = new Uint8Array(N)
  const pocket = new Int32Array(N)
  const minArea = Math.max(80, Math.round(N * 0.00008))
  for (let s0 = 0; s0 < N; s0++) {
    if (bg[s0] || done[s0] || !blank(s0)) continue
    let n = 0, sum = 0, sq = 0
    done[s0] = 1; stack[sp++] = s0
    while (sp) {
      const i = stack[--sp], x = i % w
      pocket[n++] = i
      const v = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3
      sum += v; sq += v * v
      const next = j => { if (!bg[j] && !done[j] && blank(j)) { done[j] = 1; stack[sp++] = j } }
      if (x > 0) next(i - 1)
      if (x < w - 1) next(i + 1)
      if (i >= w) next(i - w)
      if (i < N - w) next(i + w)
    }
    const mean = sum / n, sd = Math.sqrt(Math.max(0, sq / n - mean * mean))
    if (n >= minArea && mean >= 246 && sd <= 3.5) for (let k = 0; k < n; k++) bg[pocket[k]] = 1
  }
  }
  // Clear the paper; soften the toy's rim so it isn't jagged; find the toy's box
  const hues = new Float64Array(36)
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let i = 0; i < N; i++) {
    if (bg[i]) { d[i * 4 + 3] = 0; continue }
    if (ghost[i]) {
      d[i * 4 + 3] = Math.round(Math.min(110, (255 - lum(i)) * 2.2))
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 20
      continue
    }
    const x = i % w, y = (i - x) / w
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2]
    const nearBg = (x > 0 && bg[i - 1]) || (x < w - 1 && bg[i + 1]) || (i >= w && bg[i - w]) || (i < N - w && bg[i + w])
    if (nearBg && !clear) {
      const light = Math.min(r, g, b)
      if (light > 190) d[i * 4 + 3] = Math.round(255 * Math.max(0.2, (255 - light) / 65))
    }
    if ((i & 3) === 0) {
      const [hh, s, l] = rgbToHsl(r, g, b)
      if (s > 0.25 && l > 0.12 && l < 0.85) hues[Math.floor(hh / 10) % 36] += s * (1 - Math.abs(l - 0.5))
    }
  }
  if (x1 < 0) return null
  ctx.putImageData(img, 0, 0)
  // Crop tight to the toy (a hair of room for the shadow), so all toys share one size
  const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.02)
  const cx = Math.max(0, x0 - pad), cy = Math.max(0, y0 - pad)
  const cw = Math.min(w - cx, x1 - x0 + 1 + pad * 2), ch = Math.min(h - cy, y1 - y0 + 1 + pad * 2)
  const out = document.createElement('canvas')
  out.width = cw; out.height = ch
  out.getContext('2d').drawImage(c, cx, cy, cw, ch, 0, 0, cw, ch)
  let best = -1, bestV = 0
  for (let k = 0; k < 36; k++) {
    const v = hues[k] + 0.5 * (hues[(k + 35) % 36] + hues[(k + 1) % 36])
    if (v > bestV) { bestV = v; best = k }
  }
  const total = hues.reduce((a, v) => a + v, 0)
  const color = best >= 0 && bestV > total * 0.08 ? best * 10 + 5 : null
  const blob = await new Promise(r => out.toBlob(r, 'image/png'))
  return { url: URL.createObjectURL(blob), color, shadow: shadowOf(out) }
}

// The toy's soft shadow as a tiny picture: its outline, a little lower and
// blurred, on a canvas twice its size (as in scripts/make-cutouts.py). A CSS
// drop-shadow would do it live, but a phone is slow at that and an iPhone
// shows a dark box around the toy until it has caught up.
function shadowOf(toy) {
  const k = 160 / Math.max(toy.width, toy.height)
  const tw = Math.max(1, Math.round(toy.width * k)), th = Math.max(1, Math.round(toy.height * k))
  const c = document.createElement('canvas')
  const w = c.width = tw * 2, h = c.height = th * 2
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(toy, tw >> 1, (th >> 1) + 11, tw, th)
  const img = ctx.getImageData(0, 0, w, h)
  let a = Float32Array.from({ length: w * h }, (_, i) => img.data[i * 4 + 3])
  // Averaging along rows then columns, three times over, is a soft blur
  const R = 6
  const smooth = (n, m, step, line) => {
    const b = new Float32Array(w * h)
    for (let l = 0; l < m; l++) for (let i = 0; i < n; i++) {
      let sum = 0
      for (let j = Math.max(0, i - R); j <= Math.min(n - 1, i + R); j++) sum += a[l * line + j * step]
      b[l * line + i * step] = sum / (2 * R + 1)
    }
    a = b
  }
  for (let pass = 0; pass < 3; pass++) { smooth(w, h, 1, w); smooth(h, w, w, 1) }
  for (let i = 0; i < w * h; i++) { img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 0; img.data[i * 4 + 3] = a[i] }
  ctx.putImageData(img, 0, 0)
  return c.toDataURL('image/png')
}

function job(src) {
  if (!src) return null
  if (!cutCache.has(src)) {
    const j = { res: undefined }
    // If it can't be cut out, the plain photo is shown rather than nothing
    j.p = makeCutout(src).catch(() => null).then(r => { j.res = r || { url: src, color: null }; return j.res })
    cutCache.set(src, j)
  }
  return cutCache.get(src)
}

// Pictures made ahead of time (scripts/make-cutouts.py): already cut out,
// cropped and coloured, in a small size for the row of toys and a large one
// for when a toy is opened. Nothing to work out in the browser.
const readyFor = src => {
  const r = src && READY_CUTOUTS[src]
  return r && typeof r === 'object' && r.sm && r.lg ? r : null
}

// Large pictures fetched ahead, so a toy is sharp the moment it is opened
const loadedPics = new Set()
const loadingPics = new Map()
export function preloadPic(url) {
  if (!url || loadedPics.has(url)) return Promise.resolve()
  if (!loadingPics.has(url)) {
    loadingPics.set(url, new Promise(done => {
      const im = new Image()
      im.decoding = 'async'
      im.onload = () => { loadedPics.add(url); done() }
      im.onerror = () => done()
      im.src = url
    }))
  }
  return loadingPics.get(url)
}
export function preloadLarge(srcs) {
  srcs.forEach(s => preloadPic(readyFor(s)?.sh))   // the shadows, tiny, first
  const urls = srcs.map(s => readyFor(s)?.lg).filter(Boolean)
  if (!urls.length) return
  const go = () => urls.reduce((p, u) => p.then(() => preloadPic(u)), Promise.resolve())
  if (window.requestIdleCallback) window.requestIdleCallback(go, { timeout: 2000 })
  else setTimeout(go, 400)
}

// The toy's cut-out made ahead of time (scripts/make-cutouts.py), as a picture
// address, or null when there is none. For the 3D showroom, which stands the
// toys on shelves and has too many at once to cut out in the browser.
export function readyCutout(src, size = 'sm') {
  const r = readyFor(src)
  return r ? (size === 'lg' ? r.lg : r.sm) : null
}

// Its depth map (scripts/make-depth.py), white nearest, for the 3D showroom
export function readyDepth(src) {
  return readyFor(src)?.depth || null
}

export function useCutout(src, size = 'lg') {
  const ready = readyFor(src)
  // Large: the small picture stands in until the large one has arrived
  const [big, setBig] = useState(() => !!ready && loadedPics.has(ready.lg))
  useEffect(() => {
    if (!ready || size !== 'lg') return
    if (loadedPics.has(ready.lg)) { setBig(true); return }
    let live = true
    setBig(false)
    preloadPic(ready.lg).then(() => { if (live) setBig(true) })
    return () => { live = false }
  }, [ready?.lg, size]) // eslint-disable-line
  const [res, setRes] = useState(() => (!ready && src && cutCache.get(src)?.res) || null)
  useEffect(() => {
    if (readyFor(src)) return
    const j = job(src)
    if (!j) return
    let live = true
    if (j.res !== undefined) setRes(j.res)
    else { setRes(null); j.p.then(r => { if (live) setRes(r) }) }
    return () => { live = false }
  }, [src])
  if (ready) return { url: size === 'lg' && big ? ready.lg : ready.sm, color: ready.hue ?? null, shadow: ready.sh }
  return res
}

// A calm, deep backdrop for each toy, from its own colour where we know it
const FALLBACK_HUES = [350, 18, 145, 210, 265, 40, 190, 320]
export const backdrop = (hue, i = 0) => {
  const h = hue == null ? FALLBACK_HUES[i % FALLBACK_HUES.length] : hue
  return { base: `hsl(${h} 46% 24%)`, glow: `hsl(${h} 55% 38%)`, ink: `hsl(${h} 60% 62% / .16)`, soft: `linear-gradient(160deg, hsl(${h} 45% 93%), hsl(${h} 40% 82%))` }
}

// The toy, cut out. Until it's ready the photo shows faintly, then the cutout fades in.
export function Toy({ p, src, className = '', onClick, size = 'lg' }) {
  const url0 = src || p?.photo_url
  const cut = useCutout(url0, size)
  if (!url0) return <div className={`${className} sc-nopic`} onClick={onClick}><Package size={40} strokeWidth={1.2} /></div>
  return (
    <div className={`${className} sc-toy${cut ? ' is-cut' : ' is-wait'}`} onClick={onClick}>
      {cut?.shadow && <img className="toy-sh" src={cut.shadow} alt="" aria-hidden="true" draggable={false} />}
      <img className="toy-pic" src={cut?.url || url0} alt={p?.name || ''} draggable={false} />
    </div>
  )
}

// ── One category, full screen ────────────────────────────────────────────────
export default function Showcase({ title, items, onClose, startAt = null }) {
  const { addToCart, navigate, setCartOpen, cart } = useShop()
  // A small note in the corner when a set goes in the cart; tap it for the cart
  const [added, setAdded] = useState(null)
  useEffect(() => {
    if (!added) return
    const t = setTimeout(() => setAdded(null), 2800)
    return () => clearTimeout(t)
  }, [added])
  const add = it => { addToCart(it, 1, { quiet: true }); setAdded({ p: it, at: Date.now() }) }
  const [mode, setMode] = useState(startAt == null ? 'row' : 'one')
  const [idx, setIdx] = useState(startAt || 0)
  const [dir, setDir] = useState(1)
  const [hues, setHues] = useState({})
  const touch = useRef(null)
  const swiped = useRef(0)
  const count = items.length
  const p = items[idx] || items[0]

  // Most toys' colours are known beforehand. Only a toy with no ready-made
  // picture has to be looked at here, and its colour follows when that is done.
  const hueOf = it => { const r = readyFor(it.photo_url); return r ? r.hue : hues[it.id] }
  useEffect(() => {
    let live = true
    preloadLarge(items.map(it => it.photo_url))
    items.filter(it => !readyFor(it.photo_url)).forEach(it => job(it.photo_url)?.p.then(r => { if (live && r) setHues(h => (h[it.id] === r.color ? h : { ...h, [it.id]: r.color })) }))
    return () => { live = false }
  }, [items])

  const go = useCallback(step => {
    if (!count) return
    setDir(step >= 0 ? 1 : -1)
    setIdx(i => (i + step + count) % count)
  }, [count])
  const pick = i => { setDir(1); setIdx(i); setMode('one') }

  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const key = e => {
      if (e.key === 'Escape') { if (mode === 'one' && startAt == null) setMode('row'); else onClose() }
      if (mode === 'one' && e.key === 'ArrowRight') go(1)
      if (mode === 'one' && e.key === 'ArrowLeft') go(-1)
    }
    window.addEventListener('keydown', key)
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', key) }
  }, [mode, go, onClose, startAt])

  const onDown = e => { touch.current = { x: e.clientX, y: e.clientY } }
  const onUp = e => {
    const s = touch.current; touch.current = null
    if (!s || mode !== 'one') return
    const dx = e.clientX - s.x, dy = e.clientY - s.y
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) { swiped.current = Date.now(); go(dx < 0 ? 1 : -1) }
  }

  const word = useMemo(() => String(title || '').toUpperCase(), [title])
  if (!count) return null
  // The row takes the colour of the category's first set; one set, its own colour
  const firstHue = items.map(hueOf).find(h => h != null)
  const look = mode === 'one' ? backdrop(hueOf(p), idx) : backdrop(firstHue, 0)
  const sale = onSale(p)

  // To the product page with the toy gliding from here into its photo there,
  // where the browser can animate between pages; a plain jump otherwise
  const openDetails = () => {
    const to = `/product/${p.id}`
    const hero = document.querySelector('.sc-root .sc-hero')
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (!document.startViewTransition || !hero || calm) { navigate(to); return }
    hero.style.viewTransitionName = 'toy-hero'
    document.startViewTransition(async () => {
      flushSync(() => navigate(to))
      await photoReady('.pd-pic img', 450)
    })
  }

  return createPortal(
    <div className={`sc-root sc-${mode}`} role="dialog" aria-label={title}
      style={{ '--sc-base': look.base, '--sc-glow': look.glow, '--sc-ink': look.ink }}
      onPointerDown={onDown} onPointerUp={onUp} onPointerCancel={() => { touch.current = null }}>
      <style>{SHOWCASE_CSS}</style>
      <div className="sc-word" aria-hidden="true">{word}</div>

      <div className="sc-top">
        {mode === 'one'
          ? (added
            ? <button key={added.at} className="sc-added" onClick={() => { setAdded(null); setCartOpen(true) }}>
                <span className="sc-added-pic"><Toy p={added.p} className="sc-added-toy" size="sm" /></span>
                <span className="sc-added-txt">
                  <span className="sc-added-name">{added.p.name}</span>
                  <span className="sc-added-price">{money(effPrice(added.p))}</span>
                  <span className="sc-added-rows">
                    <span>Collection</span><span>{title}</span>
                    <span>Quantity</span><span>{(cart || []).find(x => x.id === added.p.id)?.qty || 1}</span>
                  </span>
                  <span className="sc-added-ok"><Check size={12} strokeWidth={3} /> Added to cart</span>
                </span>
              </button>
            : <span />)
          : <span className="sc-kicker">{count} {count === 1 ? 'set' : 'sets'}</span>}
        <button className="sc-btn sc-close" aria-label="Close" onClick={onClose}><X size={20} /></button>
      </div>

      {mode === 'row' ? (
        <div className="sc-rowwrap">
          <div className="sc-eyebrow">Bricks &amp; Joy collection</div>
          <h2 className="sc-title">{title}</h2>
          <div className={`sc-row${count > 4 ? ' many' : ''}`}>
            {items.map((it, i) => (
              <button key={it.id} className="sc-tile" onClick={() => pick(i)} style={{ animationDelay: `${Math.min(i, 10) * 60}ms` }}>
                <Toy p={it} className="sc-tile-pic" size="sm" />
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
            <Toy key={p.id} p={p} className={`sc-hero ${dir > 0 ? 'from-right' : 'from-left'}`}
              onClick={() => { if (Date.now() - swiped.current > 400) openDetails() }} />
          </div>
          <div className="sc-info" key={`i${p.id}`}>
            <div className="sc-count">{title} · {String(idx + 1).padStart(2, '0')} / {String(count).padStart(2, '0')}</div>
            <div className="sc-name">{p.name}</div>
            <div className="sc-price">{money(effPrice(p))}{sale && <s>{money(p.sell_price)}</s>}</div>
            <div className="sc-actions">
              {count > 1 && <button className="sc-nav" aria-label="Previous" onClick={() => go(-1)}><ChevronLeft size={20} /></button>}
              <button className="sc-add" disabled={isSoldOut(p)} onClick={() => add(p)}>{isSoldOut(p) ? 'Sold out' : 'Add to cart'}</button>
              {count > 1 && <button className="sc-nav" aria-label="Next" onClick={() => go(1)}><ChevronRight size={20} /></button>}
            </div>
            <button className="sc-more" onClick={openDetails}>View details</button>
            {count > 1 && <div className="sc-dots">
              {items.map((it, i) => <button key={it.id} aria-label={it.name} className={i === idx ? 'on' : ''} onClick={() => { setDir(i >= idx ? 1 : -1); setIdx(i) }} />)}
            </div>}
          </div>
          {count > 1 && <>
            <button className="sc-side sc-prev" aria-label="Previous" onClick={() => go(-1)}><ChevronLeft size={36} strokeWidth={1.2} /></button>
            <button className="sc-side sc-next" aria-label="Next" onClick={() => go(1)}><ChevronRight size={36} strokeWidth={1.2} /></button>
          </>}
        </>
      )}
    </div>,
    document.body
  )
}

// ── The All Toys page: the collections ───────────────────────────────────────
// Every collection in its own panel, one under the other, each on a backdrop
// in the collection's own colour with its name written huge behind: its sets
// in a row, the middle one largest and the rest smaller the further out they
// sit (five on a computer, three on a phone). Tap a set at the side, swipe or
// use the arrows to bring another to the middle; tap the middle one to open
// it. A panel only starts on its pictures once it is near the screen.
const usePhone = () => {
  const q = '(max-width: 640px)'
  const [on, setOn] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const f = () => setOn(m.matches)
    m.addEventListener ? m.addEventListener('change', f) : m.addListener(f)
    return () => { m.removeEventListener ? m.removeEventListener('change', f) : m.removeListener(f) }
  }, [])
  return on
}

// Where a set sits in the row by its distance from the middle: left edge of
// its centre and width, as shares of the row, and how far it fades
const SLOTS = {
  wide:  { 0: [0, 38, 1], 1: [30.5, 17, 0.95], 2: [45.5, 10.5, 0.8] },
  phone: { 0: [0, 68, 1], 1: [46, 25, 0.9] },
}

export function Lineup({ colls, onOpen }) {
  if (!colls.length) return null
  return (
    <section className="ln">
      <style>{SHOWCASE_CSS}</style>
      <div className="ln-head">
        <h1 className="ln-title">Explore the collection.</h1>
      </div>
      <div className="ln-stack">
        {colls.map((c, i) => <CollectionPanel key={c.name} c={c} i={i} onOpen={onOpen} />)}
      </div>
    </section>
  )
}

function CollectionPanel({ c, i, onOpen }) {
  const { navigate } = useShop()
  const phone = usePhone()
  const reach = phone ? 1 : 2
  const items = c.items || []
  const m = items.length
  const [focus, setFocus] = useState(() => Math.min(2, Math.floor((m - 1) / 2)))
  useEffect(() => { setFocus(Math.min(reach, Math.floor((m - 1) / 2))) }, [m, reach])
  const box = useRef(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el || near) return
    if (typeof IntersectionObserver === 'undefined') { setNear(true); return }
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { setNear(true); io.disconnect() } }, { rootMargin: '400px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [near])
  // Rises in once a good part of the panel is on screen
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el || shown) return
    if (typeof IntersectionObserver === 'undefined') { setShown(true); return }
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { setShown(true); io.disconnect() } }, { threshold: 0.15 })
    io.observe(el)
    return () => io.disconnect()
  }, [shown])
  // Once the row is on its way in, fetch its large pictures quietly, so the
  // toy is sharp the moment it is opened
  useEffect(() => { if (near) preloadLarge(items.map(it => it.photo_url)) }, [near, items])
  const touch = useRef(null)
  const prev = useRef({})
  const move = d => m > 1 && setFocus(f => (f + d + m) % m)
  const offsets = {}
  items.forEach((it, k) => {
    let o = ((k - focus) % m + m) % m
    if (o > m / 2) o -= m
    offsets[it.id] = o
  })
  useEffect(() => { prev.current = offsets })
  const slots = phone ? SLOTS.phone : SLOTS.wide
  const mid = items[focus]
  // The backdrop takes the colour of the set in the middle, and fades to the
  // next one's as it moves along. A set with no strong colour of its own
  // (black, white, grey) keeps the colour that was there before.
  const midCut = useCutout(near ? mid?.photo_url : null, 'sm')
  const known = readyFor(mid?.photo_url)?.hue ?? midCut?.color ?? null
  const [hue, setHue] = useState(known)
  if (known != null && known !== hue) setHue(known)
  const look = backdrop(hue, i)
  // Swipe sideways anywhere on the panel to move along; a tap anywhere else
  // on it (not on a side toy or an arrow) opens the collection
  const swipedAt = useRef(0)
  const onStart = e => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY } }
  const onEnd = e => {
    if (touch.current == null) return
    const dx = e.changedTouches[0].clientX - touch.current.x
    const dy = e.changedTouches[0].clientY - touch.current.y
    touch.current = null
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) { swipedAt.current = Date.now(); move(dx < 0 ? 1 : -1) }
    else if (Math.abs(dx) > 10 || Math.abs(dy) > 10) swipedAt.current = Date.now()
  }
  const onTap = e => {
    if (!onOpen || Date.now() - swipedAt.current < 450) return
    if (e.target.closest('.ln-side, .ln-item:not(.mid)')) return
    onOpen(c.name, focus)
  }
  return (
    <article ref={box} className={"ln-panel" + (shown ? " in" : "")} onClick={onTap} onTouchStart={onStart} onTouchEnd={onEnd} style={{ '--sc-base': look.base, '--sc-glow': look.glow, '--sc-ink': look.ink }}>
      <div className="ln-word" aria-hidden="true">{c.name}</div>
      {m > 1 && <button className="ln-side ln-prev" aria-label={`Previous in ${c.name}`} onClick={() => move(-1)}><ChevronLeft size={24} strokeWidth={1.7} /></button>}
      {m > 1 && <button className="ln-side ln-next" aria-label={`Next in ${c.name}`} onClick={() => move(1)}><ChevronRight size={24} strokeWidth={1.7} /></button>}
      <div className="ln-top">
        {/* A link for search engines and new tabs; a plain tap opens the
            collection here, like the rest of the panel */}
        <h2 className="ln-name"><a href={`/products?cat=${encodeURIComponent(c.name)}`}
          onClick={e => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) e.stopPropagation(); else e.preventDefault() }}>{c.name}</a></h2>
      </div>
      <div className="ln-row">
        {near && items.map(it => {
          const o = offsets[it.id]
          const slot = slots[Math.abs(o)]
          const jump = prev.current[it.id] != null && Math.abs(prev.current[it.id] - o) > 1
          // Every set has the middle one's size and is slid and shrunk into
          // its place with a transform, which phones animate smoothly
          const W = slots[0][1]
          const [x, w, a] = slot || [70, 8, 0]
          const style = {
            width: `${W}%`,
            transform: `translate(calc(-50% + ${(Math.sign(o) * x / W) * 100}%), -50%) scale(${w / W})`,
            opacity: a,
            zIndex: slot ? 10 - Math.abs(o) : 0,
            pointerEvents: slot ? undefined : 'none',
          }
          return (
            <button key={it.id} className={'ln-item' + (o === 0 ? ' mid' : '') + (jump ? ' jump' : '')} style={style}
              tabIndex={slot ? 0 : -1} aria-label={o === 0 ? `Open ${it.name}` : `Show ${it.name}`}
              onClick={() => { if (o !== 0) setFocus(items.indexOf(it)); else if (!onOpen) navigate(`/product/${it.id}`) }}>
              {slot && <Toy p={it} className="ln-toy" size="sm" />}
            </button>
          )
        })}
      </div>
      {mid && (
        <div className="ln-info" key={`i${mid.id}`}>
          <div className="ln-iname">{mid.name}</div>
          <div className="ln-iprice">{money(effPrice(mid))}{onSale(mid) && <s>{money(mid.sell_price)}</s>}</div>
        </div>
      )}
    </article>
  )
}

export const SHOWCASE_CSS = `
.sc-root{position:fixed;inset:0;z-index:400;overflow:hidden;color:#fff;background:radial-gradient(120% 90% at 50% 40%,var(--sc-glow) 0%,var(--sc-base) 62%);touch-action:pan-y;user-select:none;-webkit-user-select:none;font-family:'Poppins',system-ui,sans-serif;animation:scFade .35s ease}
.sc-root.sc-row{overflow-y:auto}
@keyframes scFade{from{opacity:0}to{opacity:1}}
.sc-word{position:absolute;left:50%;top:46%;transform:translate(-50%,-50%);white-space:nowrap;font-weight:900;letter-spacing:-.02em;line-height:.85;font-size:clamp(90px,19vw,330px);color:var(--sc-ink);pointer-events:none}
.sc-row .sc-word{top:60%}
.sc-top{position:absolute;top:0;left:0;right:0;display:flex;justify-content:space-between;align-items:center;padding:18px 22px;z-index:3}
.sc-btn{display:inline-flex;align-items:center;gap:7px;border:1px solid rgba(255,255,255,.3);background:rgba(255,255,255,.1);color:#fff;border-radius:999px;padding:8px 14px;font:inherit;font-size:13px;font-weight:600;cursor:pointer;backdrop-filter:blur(6px)}
.sc-close{padding:8px}
.sc-kicker{font-size:12px;letter-spacing:.18em;text-transform:uppercase;opacity:.7;font-weight:700}
.sc-rowwrap{position:relative;z-index:2;width:100%;min-height:100%;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:84px 0 40px}
.sc-eyebrow{font-size:11.5px;letter-spacing:.24em;text-transform:uppercase;opacity:.7;font-weight:700;text-align:center}
.sc-title{font-size:clamp(28px,4vw,52px);letter-spacing:.06em;text-transform:uppercase;font-weight:600;margin:8px 0 30px;text-align:center}
.sc-row{width:100%;box-sizing:border-box;display:flex;justify-content:center;gap:clamp(14px,2vw,28px);padding:6px 24px 14px}
.sc-row.many{justify-content:flex-start;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}
.sc-row.many::-webkit-scrollbar{display:none}
.sc-row.many>:first-child{margin-left:auto}.sc-row.many>:last-child{margin-right:auto}
.sc-tile{flex:0 0 auto;width:clamp(200px,22vw,300px);scroll-snap-align:center;border:0;background:none;padding:0;cursor:pointer;font:inherit;color:#fff;display:flex;flex-direction:column;align-items:center;gap:6px;animation:scRise .55s cubic-bezier(.2,.8,.2,1) both}
@keyframes scRise{from{opacity:0;transform:translateY(24px)}to{opacity:1;transform:none}}
.sc-tile-pic{width:100%;aspect-ratio:1;transition:transform .35s cubic-bezier(.2,.8,.2,1)}
.sc-tile:hover .sc-tile-pic{transform:translateY(-8px) scale(1.04)}
.sc-tile-name{font-size:14px;font-weight:700;text-align:center;line-height:1.25;margin-top:4px}
.sc-tile-price{font-size:13px;opacity:.75;font-weight:600}
.sc-hint{margin-top:22px;font-size:12px;opacity:.6;letter-spacing:.06em}
.sc-toy{position:relative;display:flex;align-items:center;justify-content:center}
.sc-toy img{width:100%;height:100%;object-fit:contain}
.toy-pic{position:relative;transition:opacity .25s ease}
.sc-toy .toy-sh{position:absolute;inset:0;transform:scale(2);opacity:.45;pointer-events:none}
.sc-toy.is-wait img{opacity:0}
.sc-nopic{display:flex;align-items:center;justify-content:center;opacity:.5}
.sc-stage{position:absolute;left:0;right:0;top:70px;bottom:clamp(190px,28vh,236px);display:flex;align-items:center;justify-content:center;z-index:2;pointer-events:none}
.sc-hero{height:100%;width:min(88vw,1100px);pointer-events:auto;cursor:pointer}
.sc-hero.from-right{animation:scInR .65s cubic-bezier(.2,.8,.2,1)}
.sc-hero.from-left{animation:scInL .65s cubic-bezier(.2,.8,.2,1)}
@keyframes scInR{from{opacity:0;transform:translateX(42vw) rotate(4deg) scale(.9)}to{opacity:1;transform:none}}
@keyframes scInL{from{opacity:0;transform:translateX(-42vw) rotate(-4deg) scale(.9)}to{opacity:1;transform:none}}
.sc-info{position:absolute;left:0;right:0;bottom:0;padding:0 20px clamp(18px,4vh,34px);display:flex;flex-direction:column;align-items:center;text-align:center;z-index:3;animation:scRise .5s .08s cubic-bezier(.2,.8,.2,1) both}
.sc-count{font-size:11px;letter-spacing:.22em;text-transform:uppercase;opacity:.7;font-weight:700}
.sc-name{font-size:clamp(18px,2.4vw,26px);letter-spacing:.08em;text-transform:uppercase;font-weight:600;margin-top:6px;max-width:760px}
.sc-price{font-size:14px;opacity:.9;margin-top:4px;font-weight:600}
.sc-price s{opacity:.55;margin-left:8px;font-weight:400}
.sc-actions{display:flex;align-items:center;gap:14px;margin-top:14px}
.sc-nav{width:38px;height:38px;border-radius:50%;border:1px solid rgba(255,255,255,.35);background:transparent;color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer}
.sc-add{border:0;border-radius:999px;background:#fff;color:#1d1a16;font:inherit;font-weight:800;font-size:13px;letter-spacing:.08em;text-transform:uppercase;padding:12px 26px;cursor:pointer;box-shadow:0 8px 22px rgba(0,0,0,.25)}
.sc-add:active{transform:scale(.97)}
.sc-added{display:flex;align-items:flex-start;gap:14px;width:min(340px,calc(100vw - 96px));padding:12px;border:1px solid rgba(255,255,255,.22);border-radius:4px;background:rgba(10,10,10,.92);color:#fff;font:inherit;text-align:left;cursor:pointer;box-shadow:0 18px 40px rgba(0,0,0,.35);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);transform-origin:left top;animation:scAdded .5s cubic-bezier(.22,1,.36,1) both}
.sc-added-pic{flex:0 0 auto;width:min(104px,26vw);aspect-ratio:1/1;background:#fff;display:flex;align-items:center;justify-content:center;padding:6px}
.sc-added-toy{width:100%;height:100%}
.sc-added-txt{display:flex;flex-direction:column;min-width:0;padding-top:4px}
.sc-added-name{font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:.02em;line-height:1.25;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.sc-added-price{font-size:14px;font-weight:700;margin-top:2px}
.sc-added-rows{display:grid;grid-template-columns:auto 1fr;column-gap:14px;row-gap:2px;margin-top:12px;font-size:11.5px;opacity:.9}
.sc-added-rows span:nth-child(2n){overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sc-added-ok{display:inline-flex;align-items:center;gap:5px;margin-top:10px;font-size:10.5px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#7fdc9f}
@keyframes scAdded{from{opacity:0;transform:translate(-14px,-10px) scale(.85)}to{opacity:1;transform:none}}
.sc-add:disabled{opacity:.6;cursor:not-allowed;transform:none}
.sc-more{margin-top:10px;background:none;border:0;color:#fff;opacity:.75;font:inherit;font-size:12.5px;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.sc-dots{display:flex;gap:6px;margin-top:12px;flex-wrap:wrap;justify-content:center;max-width:80vw}
.sc-dots button{width:18px;height:3px;border:0;border-radius:2px;background:rgba(255,255,255,.3);padding:0;cursor:pointer;transition:all .3s}
.sc-dots button.on{width:34px;background:#fff}
.sc-side{position:absolute;top:44%;transform:translateY(-50%);z-index:3;background:none;border:0;color:#fff;opacity:.6;cursor:pointer;padding:14px}
.sc-side:hover{opacity:1}
.sc-prev{left:max(6px,2vw)}
.sc-next{right:max(6px,2vw)}
@media (max-width:640px){.sc-side{display:none}.sc-word{top:38%}.sc-stage{bottom:230px}.sc-tile{width:62vw}.sc-row{justify-content:flex-start;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}.sc-row>:first-child{margin-left:auto}.sc-row>:last-child{margin-right:auto}}

.ln{padding:clamp(28px,5vw,64px) 0 48px}
.ln-stack{display:flex;flex-direction:column;gap:clamp(18px,2.4vw,28px)}
.ln-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:28px}
.ln-title{font-size:clamp(30px,4.2vw,52px);font-weight:700;letter-spacing:-.02em;margin:0;color:#1d1d1f;line-height:1.05}
.ln-sub{font-size:14px;color:#6e6e73;font-weight:500}
.ln-panel{position:relative;overflow:hidden;border-radius:28px;cursor:pointer;touch-action:pan-y;-webkit-tap-highlight-color:transparent;color:#fff;background-color:var(--sc-base);background-image:radial-gradient(120% 90% at 50% 40%,rgba(255,255,255,.16) 0%,rgba(255,255,255,0) 65%);transition:background-color .35s ease;padding:clamp(30px,4vw,52px) 0 clamp(24px,3vw,36px);display:flex;flex-direction:column;align-items:center;font-family:'Poppins',system-ui,sans-serif}
.ln-word{position:absolute;left:50%;top:56%;transform:translate(-50%,-50%);white-space:nowrap;font-weight:900;letter-spacing:-.02em;line-height:.85;font-size:clamp(70px,14vw,230px);color:var(--sc-ink);pointer-events:none;text-transform:uppercase;transition:color .35s ease}
.ln-top{position:relative;z-index:2;text-align:center;animation:scRise .5s cubic-bezier(.2,.8,.2,1) both;padding:0 60px}
.ln-eyebrow{font-size:11px;letter-spacing:.24em;text-transform:uppercase;opacity:.72;font-weight:700}
.ln-name{font-size:clamp(26px,3.4vw,46px);letter-spacing:.06em;text-transform:uppercase;font-weight:600;margin:8px 0 0;line-height:1.1}
.ln-name a{all:unset;cursor:pointer;text-underline-offset:6px;text-decoration-thickness:2px}
.ln-name a:hover,.ln-name a:focus-visible{text-decoration-line:underline}
.ln-row{position:relative;z-index:3;width:min(calc(100% - 150px),1180px);height:clamp(220px,28vw,390px);margin-top:clamp(10px,2vw,26px);touch-action:pan-y;animation:scFade .45s ease}
.ln-item{position:absolute;top:50%;left:50%;aspect-ratio:4/3;border:0;background:none;padding:0;cursor:pointer;transform-origin:50% 50%;will-change:transform;transition:transform .9s cubic-bezier(.22,1,.36,1),opacity .7s ease}
.ln-item.mid .ln-toy{animation:lnFloat 5s ease-in-out infinite}
@keyframes lnFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-9px)}}
.ln-panel{opacity:0;transform:translateY(60px);transition:opacity .9s ease,transform 1.1s cubic-bezier(.22,1,.36,1),background-color .35s ease}
.ln-panel.in{opacity:1;transform:none}
@media (prefers-reduced-motion: reduce){.ln-item,.ln-item.mid .ln-toy,.ln-panel,.ln-info{animation:none!important;transition:none!important}.ln-panel{opacity:1;transform:none}}
.ln-item.jump{transition:none}
.ln-toy{width:100%;height:100%}
.ln-item.mid:hover .ln-toy .toy-pic{transform:scale(1.04)}
.ln-toy .toy-pic{transition:transform .7s cubic-bezier(.22,1,.36,1),opacity .25s}
.ln-info{position:relative;z-index:3;text-align:center;margin-top:clamp(6px,1.2vw,14px);animation:scRise .8s cubic-bezier(.22,1,.36,1) .12s both;padding:0 20px}
.ln-iname{font-size:clamp(15px,1.4vw,18px);font-weight:700;letter-spacing:.02em}
.ln-iprice{font-size:14px;opacity:.85;margin-top:3px;font-weight:600}
.ln-iprice s{opacity:.55;margin-left:8px;font-weight:400}
.ln-dots{position:relative;z-index:3;display:flex;gap:7px;margin-top:18px;flex-wrap:wrap;justify-content:center}
.ln-dots button{width:8px;height:8px;border-radius:50%;border:0;padding:0;background:rgba(255,255,255,.35);cursor:pointer;transition:all .3s}
.ln-dots button.on{width:26px;border-radius:4px;background:#fff}
.ln-side{position:absolute;top:50%;transform:translateY(-50%);width:44px;height:44px;border-radius:50%;border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.12);color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer;z-index:5;backdrop-filter:blur(6px)}
.ln-side:hover{background:rgba(255,255,255,.24)}
.ln-prev{left:clamp(10px,1.6vw,22px)}
.ln-next{right:clamp(10px,1.6vw,22px)}
@media (max-width:640px){
  .ln-panel{border-radius:22px;padding:26px 0 22px}
  .ln-row{width:100%;height:clamp(180px,52vw,260px)}
  .ln-side{display:none}
  .ln-word{top:52%}
}
`
