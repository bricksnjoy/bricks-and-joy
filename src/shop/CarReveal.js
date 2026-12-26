import React, { useEffect, useRef, useState } from 'react'

// The homepage hero. The LEGO version of a car sits on the floor; move the
// mouse over it (or press a finger on it) and a lens that glides after the
// pointer shows the real car — only the real car — with a short trail of
// softer circles behind it, the way the helmet shows over the face on
// landonorris.com. The whole real car is never shown at once. When nobody is
// playing with it, a ghost cursor sweeps across now and then so people know
// they can.
//
// Cars change with a slow crossfade, on their own after a while or with the
// thin arrows at the sides. Each car has its own softly moving backdrop.
//
// Cars come from site_settings.hero_cars (back office → Website → Homepage
// cars): { name, real, lego, bg, flip_real, flip_lego, fit: { s, x, y },
// product_id }. bg is one of HERO_BACKGROUNDS or a picture's address. `fit`
// nudges the real picture onto the LEGO one: s scales it about the bottom
// centre, x and y move it by a fraction of the box.

export const HERO_BACKGROUNDS = [
  { v: 'silk', label: 'Papaya silk' },
  { v: 'waves', label: 'Red waves' },
  { v: 'aurora', label: 'Scarlet aurora' },
  { v: 'sunset', label: 'Sunset drive' },
  { v: 'studio', label: 'Night studio' },
  { v: 'track', label: 'Race track photo' },
  { v: 'garage', label: 'Red-lit garage' },
]

const DWELL = 9000           // how long a car stays when nobody touches it
const SWAP = 1200            // the crossfade between two cars
const IDLE_BEFORE_GHOST = 3200
const GHOST_EVERY = 7000
const GHOST_FOR = 3400

const easeOut = x => 1 - Math.pow(1 - x, 3)
const easeInOut = x => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)
const smooth = x => x * x * (3 - 2 * x)
const rand = i => { const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x) }

// Where a picture lands inside the box: contained, bottom-centred, then nudged
export function placeOf(img, w, h, fit) {
  const ir = img.naturalWidth / img.naturalHeight
  let dw = w, dh = w / ir
  if (dh > h) { dh = h; dw = h * ir }
  const s = fit?.s || 1
  dw *= s; dh *= s
  return { x: (w - dw) / 2 + (fit?.x || 0) * w, y: h - dh + (fit?.y || 0) * h, w: dw, h: dh }
}

function drawPic(ctx, img, w, h, fit, flip) {
  const at = placeOf(img, w, h, fit)
  if (!flip) { ctx.drawImage(img, at.x, at.y, at.w, at.h); return }
  ctx.save(); ctx.translate(at.x + at.w, at.y); ctx.scale(-1, 1); ctx.drawImage(img, 0, 0, at.w, at.h); ctx.restore()
}

function radiusOf(p, now) {
  const age = now - p.t
  const k = age / p.life
  if (k < 0 || k >= 1) return 0
  if (k < 0.2) return p.r * (0.35 + 0.65 * easeOut(k / 0.2))
  return p.r * (1 - smooth((k - 0.2) / 0.8))
}

// ── Backdrops ────────────────────────────────────────────────────────────────
// Drawn backdrops run only while showing, and hold still for people who ask
// their system for less motion.
function useLoop(ref, on, draw, fps = 60) {
  useEffect(() => {
    if (!on) return
    const still = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const start = performance.now()
    let raf, lastT = 0
    const tick = now => {
      raf = requestAnimationFrame(tick)
      if (now - lastT < 1000 / fps - 3) return
      lastT = now
      const c = ref.current; if (!c || document.hidden) return
      const w = c.clientWidth, h = c.clientHeight; if (!w || !h) return
      const dpr = Math.min(1.5, window.devicePixelRatio || 1)
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr) }
      const ctx = c.getContext('2d')
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      draw(ctx, w, h, still ? 4 : (now - start) / 1000)
      if (still) cancelAnimationFrame(raf)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [on, ref, draw, fps])
}

// Where the car sits (matches --car-w and --floor in the CSS), so the
// backdrops can work around it
function carBox(w, h) {
  const cw = w <= 600 ? w * 0.8 : w <= 900 ? w * 0.82 : Math.min(1340, w * 0.72)
  const ch = cw * 0.2667
  const floor = (w <= 900 ? 0.6 : 0.78) * h
  return { cx: w / 2, cy: floor - ch * 0.42, cw, ch, floor }
}

// Papaya silk (McLaren): three ribbons of fine lines swaying slowly and
// twisting like silk, with a band of light gliding along each one
const SILK = [
  { y: -0.15, amp: 0.10, f: 5.2, sp: 0.26, n: 36, tw: 0.14, c: '255,128,0', a: 0.24, lt: 0.045 },
  { y: 0.03, amp: 0.075, f: 7.0, sp: -0.19, n: 28, tw: 0.1, c: '255,176,96', a: 0.15, lt: 0.035 },
  { y: -0.30, amp: 0.06, f: 3.6, sp: 0.15, n: 20, tw: 0.08, c: '71,199,252', a: 0.11, lt: 0.03 },
]
const STOPS = 16
function drawSilk(ctx, w, h, t) {
  ctx.clearRect(0, 0, w, h)
  const { cy, ch } = carBox(w, h)
  const mid = cy - ch * 0.15
  const step = Math.max(8, w / 150)
  ctx.globalCompositeOperation = 'lighter'
  SILK.forEach((R, r) => {
    const at = ((t * R.lt + r * 0.37) % 1.5) - 0.25          // where the light is, across the screen
    for (let i = 0; i < R.n; i++) {
      const k = i / (R.n - 1)
      const a0 = R.a * (0.25 + 0.75 * Math.sin(k * Math.PI))
      const g = ctx.createLinearGradient(0, 0, w, 0)
      for (let j = 0; j <= STOPS; j++) {
        const u = j / STOPS
        const edge = Math.min(1, u * 5, (1 - u) * 5)
        g.addColorStop(u, `rgba(${R.c},${(a0 * (0.35 + 0.65 * edge) * (1 + 2.4 * Math.exp(-Math.pow((u - at) / 0.1, 2)))).toFixed(3)})`)
      }
      ctx.strokeStyle = g
      ctx.lineWidth = r === 0 ? 1.1 : 0.9
      ctx.beginPath()
      for (let x = -step; x <= w + step; x += step) {
        const u = x / w
        const env = 0.55 + 0.45 * Math.sin(u * Math.PI)
        const twist = Math.sin(u * 2.3 + t * 0.12 + r * 1.7)       // the ribbon narrows and turns over
        const y = mid + R.y * h
          + Math.sin(u * R.f + t * R.sp + k * 0.8 + r * 2) * h * R.amp * env
          + Math.sin(u * 1.4 - t * 0.09 + r) * h * 0.035
          + (k - 0.5) * h * R.tw * twist
        if (x === -step) ctx.moveTo(x, y); else ctx.lineTo(x, y)
      }
      ctx.stroke()
    }
  })
  ctx.globalCompositeOperation = 'source-over'
}

// Red waves (Daytona): two ribbons of fine lines rolling behind the car, and
// a grid floor gliding towards you
function drawWaves(ctx, w, h, t) {
  ctx.clearRect(0, 0, w, h)
  const { cy, ch, floor } = carBox(w, h)
  const mid = cy - ch * 0.2
  const N = 44, step = Math.max(8, w / 160)
  for (let rb = 0; rb < 2; rb++) {
    for (let i = 0; i < N; i++) {
      const k = i / (N - 1)
      ctx.beginPath()
      for (let x = -step; x <= w + step; x += step) {
        const u = x / w
        const env = 0.5 + 0.5 * Math.sin(u * Math.PI)
        const y = mid + (rb ? h * 0.07 : -h * 0.05)
          + Math.sin(u * (4.2 + rb * 1.7) + t * (0.45 + rb * 0.15) + k * (1.4 + rb * 0.9) + rb * 2.1) * h * 0.1 * env
          + Math.sin(u * 2.1 - t * 0.22 + k * 0.7) * h * 0.04
          + (k - 0.5) * h * (0.11 + 0.05 * Math.sin(t * 0.35 + u * 3 + rb))
        if (x === -step) ctx.moveTo(x, y); else ctx.lineTo(x, y)
      }
      const a = (rb ? 0.12 : 0.2) * (0.3 + 0.7 * Math.sin(k * Math.PI))
      ctx.strokeStyle = rb ? `rgba(255,150,120,${a})` : `rgba(255,44,60,${a})`
      ctx.lineWidth = rb ? 0.8 : 1
      ctx.stroke()
    }
  }
  // the floor: lines running to a point on the horizon, rows sliding forward
  ctx.lineWidth = 1
  const vx = w / 2, cols = 26
  for (let j = 0; j <= cols; j++) {
    const f = j / cols - 0.5
    ctx.strokeStyle = `rgba(255,50,64,${0.05 + 0.12 * (1 - Math.abs(f) * 1.6)})`
    ctx.beginPath(); ctx.moveTo(vx + f * w * 0.9, floor); ctx.lineTo(vx + f * w * 3.2, h); ctx.stroke()
  }
  const rows = 9, slide = (t * 0.35) % 1
  for (let r = 0; r < rows; r++) {
    const z = (r + slide) / rows
    const y = floor + (h - floor) * z * z
    ctx.strokeStyle = `rgba(255,60,74,${0.04 + z * 0.22})`
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke()
  }
}

// Scarlet aurora (Ferrari F1): soft bands of red and gold light swaying
// slowly, each glowing around a fine bright thread, a glow travelling along it
const AURORA = [
  { y: -0.28, amp: 0.08, f: 4.4, sp: 0.2, c: '255,36,24', a: 1, crest: '255,120,90' },
  { y: -0.12, amp: 0.1, f: 6.0, sp: -0.15, c: '235,16,40', a: 0.85, crest: '255,90,96' },
  { y: -0.42, amp: 0.05, f: 3.2, sp: 0.12, c: '255,150,40', a: 0.5, crest: '255,210,110' },
  { y: 0.04, amp: 0.06, f: 5.0, sp: 0.17, c: '210,16,32', a: 0.7, crest: '255,70,70' },
]
const GLOW = [[0.2, 0.022], [0.11, 0.035], [0.05, 0.05], [0.018, 0.08]]   // band width (share of height), strength
function drawAurora(ctx, w, h, t) {
  ctx.clearRect(0, 0, w, h)
  const { cy, ch } = carBox(w, h)
  const mid = cy - ch * 0.1
  const step = Math.max(10, w / 120)
  const n = Math.ceil(w / step) + 3
  const ys = new Float32Array(n)
  const path = (dy = () => 0) => {
    ctx.beginPath()
    for (let i = 0; i < n; i++) { const x = (i - 1) * step, y = ys[i] + dy(i); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y) }
  }
  ctx.globalCompositeOperation = 'lighter'
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  AURORA.forEach((R, r) => {
    for (let i = 0; i < n; i++) {
      const u = (i - 1) * step / w
      const env = 0.6 + 0.4 * Math.sin(u * Math.PI)
      ys[i] = mid + R.y * h
        + Math.sin(u * R.f + t * R.sp + r * 1.9) * h * R.amp * env
        + Math.sin(u * 1.7 - t * 0.08 + r * 2.6) * h * 0.04
    }
    // the soft band: wide faint strokes under narrower brighter ones
    const pulse = 0.8 + 0.2 * Math.sin(t * 0.3 + r * 1.3)
    for (const [bw, k] of GLOW) {
      const g = ctx.createLinearGradient(0, 0, w, 0)
      g.addColorStop(0, `rgba(${R.c},0)`); g.addColorStop(0.18, `rgba(${R.c},${k * R.a * pulse})`)
      g.addColorStop(0.82, `rgba(${R.c},${k * R.a * pulse})`); g.addColorStop(1, `rgba(${R.c},0)`)
      ctx.strokeStyle = g; ctx.lineWidth = h * bw
      path(); ctx.stroke()
    }
    // fine threads along the crest, brightest where the glow is passing
    const at = ((t * 0.04 + r * 0.29) % 1.5) - 0.25
    const lg = ctx.createLinearGradient(0, 0, w, 0)
    for (let j = 0; j <= STOPS; j++) {
      const u = j / STOPS
      const edge = Math.min(1, u * 5, (1 - u) * 5)
      lg.addColorStop(u, `rgba(${R.crest},${((0.12 + 0.55 * Math.exp(-Math.pow((u - at) / 0.12, 2))) * edge * R.a).toFixed(3)})`)
    }
    ctx.strokeStyle = lg
    for (let k = 0; k < 4; k++) {
      ctx.lineWidth = k ? 0.6 : 1.2
      ctx.globalAlpha = 1 - k * 0.22
      path(i => (k - 1.5) * h * 0.01 * (1 + 0.5 * Math.sin(i * 0.15 + t * 0.2 + k)))
      ctx.stroke()
    }
    ctx.globalAlpha = 1
  })
  ctx.globalCompositeOperation = 'source-over'
}

// Night studio: soft out-of-focus lights drifting upward
const LIGHTS = Array.from({ length: 26 }, (_, i) => ({
  x: rand(i + 1), y: rand(i + 51), r: 10 + rand(i + 91) * 46, sp: 0.006 + rand(i + 21) * 0.012,
  c: rand(i + 33) < 0.62 ? '255,176,72' : '140,180,255', a: 0.05 + rand(i + 77) * 0.12, ph: rand(i + 5) * 6.3,
}))
function drawStudio(ctx, w, h, t) {
  ctx.clearRect(0, 0, w, h)
  const k = Math.max(0.55, w / 1500)
  for (const d of LIGHTS) {
    const y = ((((d.y - t * d.sp) % 1) + 1) % 1) * h * 1.2 - h * 0.1
    const x = d.x * w + Math.sin(t * 0.25 + d.ph) * 26 * k
    const r = d.r * k
    const a = d.a * (0.75 + 0.25 * Math.sin(t * 0.7 + d.ph))
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, `rgba(${d.c},${a})`); g.addColorStop(0.55, `rgba(${d.c},${a * 0.45})`); g.addColorStop(1, `rgba(${d.c},0)`)
    ctx.fillStyle = g
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill()
  }
}

// Sunset drive (Porsche, the sale): the sun going down behind the car, and the
// lights of a road at dusk streaming past
const STREAKS = Array.from({ length: 34 }, (_, i) => ({
  y: Math.pow(rand(i + 7), 1.6), len: 0.12 + rand(i + 61) * 0.34, sp: 0.05 + rand(i + 29) * 0.13, off: rand(i + 13) * 1.6,
  c: rand(i + 41) < 0.7 ? '255,170,80' : '255,236,205', a: 0.1 + rand(i + 83) * 0.3, lw: 0.8 + rand(i + 17) * 1.8,
}))
function drawSunset(ctx, w, h, t) {
  ctx.clearRect(0, 0, w, h)
  // measured off the page, since a slide with a timer has a smaller, lower car
  const ref = ctx.canvas.parentNode.querySelector('.cr-ref')
  const cx = w / 2, floor = ref.offsetTop, ch = ref.offsetWidth * 0.2667
  const wide = w > h
  const r = ch * (wide ? 0.75 : 0.95)
  const sy = floor - ch * (wide ? 0.45 : 0.62)
  ctx.save()
  ctx.beginPath(); ctx.rect(0, 0, w, floor); ctx.clip()
  const halo = ctx.createRadialGradient(cx, sy, r * 0.6, cx, sy, r * 3.2)
  const k = 0.9 + 0.1 * Math.sin(t * 0.5)
  halo.addColorStop(0, `rgba(255,140,30,${0.42 * k})`); halo.addColorStop(0.4, `rgba(255,96,20,${0.15 * k})`); halo.addColorStop(1, 'rgba(255,80,20,0)')
  ctx.fillStyle = halo; ctx.fillRect(0, 0, w, floor)
  const sun = ctx.createLinearGradient(0, sy - r, 0, floor)
  sun.addColorStop(0, '#ffb12e'); sun.addColorStop(0.5, '#ff8412'); sun.addColorStop(1, '#d8420f')
  ctx.fillStyle = sun; ctx.beginPath(); ctx.arc(cx, sy, r, 0, Math.PI * 2); ctx.fill()
  ctx.restore()
  // the lights, thinning out towards the top, running back past the car
  ctx.globalCompositeOperation = 'lighter'
  ctx.lineCap = 'round'
  for (const s of STREAKS) {
    const y = floor - 6 - s.y * ch * 1.5
    const x = (1.6 - ((s.off + t * s.sp) % 1.6)) * w - 0.3 * w, L = s.len * w
    const g = ctx.createLinearGradient(x, 0, x + L, 0)
    g.addColorStop(0, `rgba(${s.c},${s.a})`); g.addColorStop(1, `rgba(${s.c},0)`)
    ctx.strokeStyle = g; ctx.lineWidth = s.lw
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + L, y); ctx.stroke()
  }
  ctx.globalCompositeOperation = 'source-over'
}

function Drawn({ on, draw, fps }) {
  const ref = useRef(null)
  useLoop(ref, on, draw, fps)
  return <canvas className="cr-drawn" ref={ref} aria-hidden="true" />
}

// backdrops that were replaced, and what they became
export const OLD_BACKGROUNDS = { speed: 'silk', tunnel: 'aurora' }

function Backdrop({ bg, on, low }) {
  const cls = 'cr-bg' + (on ? ' on' : '') + (low ? ' cr-low' : '')
  bg = OLD_BACKGROUNDS[bg] || bg
  if (bg === 'silk') return <div className={cls + ' cr-silk'}><i className="cr-glow" /><Drawn on={on} draw={drawSilk} fps={45} /><i className="cr-floor" /></div>
  if (bg === 'waves') return <div className={cls + ' cr-waves'}><i className="cr-glow" /><Drawn on={on} draw={drawWaves} /><i className="cr-floor" /></div>
  if (bg === 'aurora') return <div className={cls + ' cr-aurora'}><i className="cr-glow" /><Drawn on={on} draw={drawAurora} fps={45} /><i className="cr-floor" /></div>
  if (bg === 'sunset') return <div className={cls + ' cr-sunset'}><i className="cr-ref" /><Drawn on={on} draw={drawSunset} /><i className="cr-floor" /></div>
  if (bg === 'studio') return <div className={cls + ' cr-studio'}><Drawn on={on} draw={drawStudio} fps={30} /><i className="cr-spot" /><i className="cr-floor" /></div>
  if (!bg || bg === 'garage') return <div className={cls + ' cr-garage'}><i className="cr-sweep" /><i className="cr-neon" /><i className="cr-floor" /><i className="cr-haze" /></div>
  const src = bg === 'track' ? '/hero/track.webp?v=3' : bg
  return (
    <div className={cls + ' cr-track'}>
      <img src={src} alt="" />
      <i className="cr-glint" /><i className="cr-haze" /><i className="cr-shade" />
    </div>
  )
}

const Chevron = ({ back }) => (
  <svg viewBox="0 0 26 72" aria-hidden="true"><path d={back ? 'M22 3 L4 36 L22 69' : 'M4 3 L22 36 L4 69'} /></svg>
)

// ── The hero ─────────────────────────────────────────────────────────────────
// Our own car pictures also come half as wide, which is all a phone can show
const small = typeof window !== 'undefined' && window.innerWidth * Math.min(2, window.devicePixelRatio || 1) <= 1000
const fit = u => (small ? String(u).replace(/^(\/hero\/(?:mclaren|daytona|sf24|p911)-(?:lego|real))\.webp/, '$1-m.webp') : u)

export default function CarReveal({ cars, onOpen, slides = [] }) {
  const list = (cars || []).filter(c => c && c.real && c.lego).map(c => ({ ...c, real: fit(c.real), lego: fit(c.lego) }))
  const count = list.length
  // A slide with its own picture or video takes a turn of its own, so there
  // are as many turns as cars, or slides when a slide brings its own picture
  const frames = slides.some(sl => sl?.media?.url) ? Math.max(count, slides.length) : count
  const [idx, setIdx] = useState(0)
  const [dir, setDir] = useState(1)
  const [prev, setPrev] = useState(null)           // the car fading out: { car, key }
  const slide = slides.length ? slides[idx % slides.length] : null
  const media = slide?.media?.url ? slide.media : null
  const car = !media && count ? list[idx % count] : null

  const box = useRef(null), canvas = useRef(null), ghost = useRef(null), legoEl = useRef(null)
  const realImg = useRef(null), legoImg = useRef(null)
  const carRef = useRef(car); carRef.current = car
  const pts = useRef([])
  const target = useRef(null)                      // where the pointer is
  const pos = useRef(null)                         // where the lens is: glides after the pointer
  const lens = useRef(0)                           // the lens's radius
  const hover = useRef(false)
  const down = useRef(null)
  const lastTouch = useRef(0)
  const shownAt = useRef(0)
  const entering = useRef(true)
  const ghostRun = useRef(null)
  const lastGhost = useRef(0)
  const touchy = typeof window !== 'undefined' && !!window.matchMedia?.('(hover: none)').matches
  const reduce = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  // The first car's pictures come first, on their own. The others follow one
  // car at a time, and a car takes its turn only once its pictures are here, so
  // it never pops in half-drawn. (All at once, they slowed the first one down.)
  const ready = useRef(new Set())
  const picsKey = list.flatMap(c => [c.real, c.lego]).join('|')
  useEffect(() => {
    let off = false
    const get = u => new Promise(done => {
      if (ready.current.has(u)) return done()
      const i = new Image(); i.onload = i.onerror = () => { ready.current.add(u); done() }; i.src = u
    })
    ;(async () => {
      const urls = picsKey.split('|').filter(Boolean)
      for (let n = 0; n < urls.length && !off; n += 2) await Promise.all([get(urls[n]), get(urls[n + 1])])
    })()
    return () => { off = true }
  }, [picsKey])
  const canShow = useRef(null)
  canShow.current = n => {
    if (slides.length && slides[n % slides.length]?.media?.url) return true
    const c = count ? list[n % count] : null
    return !c || (ready.current.has(c.real) && ready.current.has(c.lego))
  }

  // Both pictures of the current car, for the canvas
  const realSrc = car?.real, legoSrc = car?.lego
  useEffect(() => {
    realImg.current = null; legoImg.current = null
    if (!realSrc || !legoSrc) return
    const r = new Image(); r.onload = () => { realImg.current = r }; r.src = realSrc
    const l = new Image(); l.onload = () => { legoImg.current = l }; l.src = legoSrc
  }, [realSrc, legoSrc])

  const go = useRef(null)
  go.current = (n, d) => {
    if (!frames) return
    const next = ((n % frames) + frames) % frames
    if (next === idx % frames) return
    setDir(d < 0 ? -1 : 1)
    setPrev({ car, key: performance.now() })
    setIdx(next)
  }

  // One car's turn: fade in, stay while people play, then the next one
  useEffect(() => {
    if (!frames) return
    pts.current = []; target.current = null; pos.current = null; lens.current = 0; ghostRun.current = null; hover.current = false
    entering.current = true
    shownAt.current = performance.now()
    lastGhost.current = performance.now() - GHOST_EVERY + 1800
    const t1 = setTimeout(() => { entering.current = false; setPrev(null) }, SWAP)
    const iv = setInterval(() => {
      const now = performance.now()
      if (frames < 2 || now - shownAt.current < DWELL || hover.current || down.current || now - lastTouch.current < 3000) return
      if (!canShow.current((idx + 1) % frames)) return
      go.current(idx + 1, 1)
    }, 300)
    return () => { clearTimeout(t1); clearInterval(iv) }
  }, [idx, frames])

  // Lay a short trail of circles along the way the lens just moved
  function trail(x0, y0, x1, y1, speed, now, unit) {
    const r = unit * 0.19 * (0.9 + Math.min(0.45, speed * 0.32))
    const dist = Math.hypot(x1 - x0, y1 - y0)
    const steps = Math.max(1, Math.ceil(dist / (r * 0.28)))
    for (let s = 1; s <= steps; s++) {
      const k = s / steps
      pts.current.push({
        x: x0 + (x1 - x0) * k + (Math.random() - 0.5) * r * 0.12,
        y: y0 + (y1 - y0) * k + (Math.random() - 0.5) * r * 0.12,
        r: r * (0.88 + Math.random() * 0.24), t: now, life: 820 + Math.random() * 320,
      })
    }
    if (pts.current.length > 320) pts.current.splice(0, pts.current.length - 320)
  }

  // Every frame: move the lens, then draw the toy with holes in it and the
  // real car showing through them
  useEffect(() => {
    let raf, lastFrame = 0
    const mask = document.createElement('canvas'), real = document.createElement('canvas')
    const loop = now => {
      raf = requestAnimationFrame(loop)
      const dt = Math.min(50, lastFrame ? now - lastFrame : 16); lastFrame = now
      const c = canvas.current, b = box.current
      if (!c || !b) return
      const w = b.clientWidth, h = b.clientHeight
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const W = Math.round(w * dpr), H = Math.round(h * dpr)
      for (const cv of [c, mask, real]) if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H }
      const unit = Math.max(h, touchy ? 200 : 150)

      // The ghost: a slow sweep across the car while nobody is playing
      const g = ghost.current
      if (!reduce && !entering.current && !hover.current && !down.current && !ghostRun.current &&
          now - lastTouch.current > IDLE_BEFORE_GHOST && now - lastGhost.current > GHOST_EVERY) {
        ghostRun.current = { t: now }; pos.current = { x: w * 0.12, y: h * 0.55 }
      }
      if (ghostRun.current) {
        const k = (now - ghostRun.current.t) / GHOST_FOR
        if (k >= 1 || hover.current || down.current || entering.current) {
          ghostRun.current = null; lastGhost.current = now
          if (!hover.current && !down.current) target.current = null
          if (g) g.style.opacity = 0
        } else {
          const e = easeInOut(k)
          const gx = w * (0.12 + 0.76 * e), gy = h * (0.55 + 0.16 * Math.sin(k * Math.PI * 2))
          target.current = { x: gx, y: gy }
          if (g) { g.style.opacity = k < 0.1 ? k / 0.1 : k > 0.88 ? (1 - k) / 0.12 : 1; g.style.transform = `translate(${gx}px, ${gy}px)` }
        }
      }

      // The lens glides after the pointer, leaving a trail when it moves
      const tg = target.current
      if (tg) {
        if (!pos.current) pos.current = { x: tg.x, y: tg.y }
        const px = pos.current.x, py = pos.current.y
        const f = 1 - Math.exp(-dt / 75)
        pos.current.x += (tg.x - px) * f; pos.current.y += (tg.y - py) * f
        const moved = Math.hypot(pos.current.x - px, pos.current.y - py)
        if (moved > 0.5) trail(px, py, pos.current.x, pos.current.y, moved / dt, now, unit)
      }
      const goal = tg ? unit * (ghostRun.current ? 0.24 : 0.28) : 0
      lens.current += (goal - lens.current) * (1 - Math.exp(-dt / (goal > lens.current ? 170 : 280)))
      if (lens.current < 0.3) lens.current = 0

      pts.current = pts.current.filter(p => now - p.t < p.life)
      const live = pts.current, lr = lens.current
      const ctx = c.getContext('2d')
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H)
      const toy = legoImg.current, photo = realImg.current, cr = carRef.current, el = legoEl.current
      if ((live.length || lr > 0.5) && toy && photo && cr) {
        const mx = mask.getContext('2d')
        mx.setTransform(dpr, 0, 0, dpr, 0, 0); mx.clearRect(0, 0, w, h)
        mx.fillStyle = '#fff'; mx.beginPath()
        if (lr > 0.5 && pos.current) { mx.moveTo(pos.current.x + lr, pos.current.y); mx.arc(pos.current.x, pos.current.y, lr, 0, Math.PI * 2) }
        for (const p of live) { const r = radiusOf(p, now); if (r > 0.5) { mx.moveTo(p.x + r, p.y); mx.arc(p.x, p.y, r, 0, Math.PI * 2) } }
        mx.fill()
        // the toy, with the circles cut out of it…
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        drawPic(ctx, toy, w, h, null, cr.flip_lego)
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.globalCompositeOperation = 'destination-out'; ctx.drawImage(mask, 0, 0)
        // …and the real car only inside them
        const rx = real.getContext('2d')
        rx.setTransform(1, 0, 0, 1, 0, 0); rx.globalCompositeOperation = 'source-over'
        rx.clearRect(0, 0, W, H); rx.drawImage(mask, 0, 0)
        rx.globalCompositeOperation = 'source-in'
        rx.setTransform(dpr, 0, 0, dpr, 0, 0); drawPic(rx, photo, w, h, cr.fit, cr.flip_real)
        rx.globalCompositeOperation = 'source-over'
        ctx.globalCompositeOperation = 'source-over'; ctx.drawImage(real, 0, 0)
        if (el && el.style.visibility !== 'hidden') el.style.visibility = 'hidden'
      } else if (el && el.style.visibility === 'hidden') el.style.visibility = ''
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [reduce, touchy])

  const posOf = e => { const r = box.current.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  const touched = () => {
    lastTouch.current = performance.now()
    if (ghostRun.current) { ghostRun.current = null; lastGhost.current = performance.now(); if (ghost.current) ghost.current.style.opacity = 0 }
  }
  const onMove = e => {
    if (e.pointerType !== 'mouse' && !down.current) return
    const p = posOf(e)
    if (e.pointerType === 'mouse') hover.current = true
    target.current = p
    if (!pos.current || lens.current < 2) pos.current = { ...p }   // a new lens opens where the pointer is
    if (down.current && Math.hypot(p.x - down.current.x, p.y - down.current.y) > 12) down.current.moved = true
    touched()
  }
  const onDown = e => {
    const p = posOf(e)
    down.current = { ...p, t: performance.now(), moved: false, type: e.pointerType }
    if (e.pointerType !== 'mouse') onMove(e)
  }
  const onUp = e => {
    const d = down.current; down.current = null
    if (e.pointerType !== 'mouse') target.current = null
    if (!d || d.moved || performance.now() - d.t > 400) return
    touched()
    // A click on a linked car opens the set. Pressing never shows the whole real
    // car: only the circle under the pointer or finger does.
    if (d.type === 'mouse' && carRef.current?.product_id) onOpen?.(carRef.current.product_id)
  }
  const step = d => { lastTouch.current = performance.now(); go.current(idx + d, d) }


  return (
    <section className={'cr-stage' + (car || media ? '' : ' cr-empty')} style={{ '--dir': dir }}>
      {list.map((c, i) => <Backdrop key={i} bg={c.bg} low={c.low} on={!media && i === idx % count} />)}

      {media && (
        <div key={'m' + idx} className="cr-media" aria-hidden="true">
          {media.type === 'video'
            ? <video src={media.url} autoPlay muted loop playsInline preload="auto" />
            : <img src={media.url} alt="" draggable={false} />}
        </div>
      )}

      {prev?.car && (
        <div key={'out' + prev.key} className={'cr-car out' + (prev.car.low ? ' cr-low' : '')} aria-hidden="true">
          <i className="cr-shadow" />
          <img className="cr-img" src={prev.car.lego} alt="" draggable={false} style={{ transform: prev.car.flip_lego ? 'scaleX(-1)' : undefined }} />
        </div>
      )}

      {car && (
        <div key={idx} className={'cr-car in' + (car.low ? ' cr-low' : '')} ref={box}
          onPointerEnter={e => { if (e.pointerType === 'mouse') hover.current = true }}
          onPointerLeave={e => { hover.current = false; down.current = null; if (e.pointerType === 'mouse') target.current = null }}
          onPointerMove={onMove} onPointerDown={onDown} onPointerUp={onUp}
          onPointerCancel={() => { down.current = null; target.current = null }}
          aria-label={`${car.name} — LEGO version. Move across it to see the real car underneath.`}>
          <i className="cr-shadow" />
          <img className="cr-img" ref={legoEl} src={car.lego} alt={`${car.name} — LEGO version`} draggable={false}
            style={{ transform: car.flip_lego ? 'scaleX(-1)' : undefined }} />
          <canvas className="cr-real" ref={canvas} aria-hidden="true" />
          <span className="cr-ghost" ref={ghost} aria-hidden="true" />
        </div>
      )}

      {frames > 1 && (
        <>
          <button className="cr-arrow back" aria-label="Previous" onClick={() => step(-1)}><Chevron back /></button>
          <button className="cr-arrow fwd" aria-label="Next" onClick={() => step(1)}><Chevron /></button>
        </>
      )}

      {slide && (slide.title || slide.subtitle || slide.button) && (
        <div className="cr-caption" key={'c' + idx}>
          {slide.title && <h1>{slide.title}</h1>}
          {slide.subtitle && <p>{slide.subtitle}</p>}
          {slide.extra}
          {slide.button && slide.onClick && <div className="cr-cta"><button onClick={slide.onClick}>{slide.button}</button></div>}
        </div>
      )}

    </section>
  )
}

export const CAR_REVEAL_CSS = `
  .cr-stage{ --car-w:min(1340px, 72vw); --floor:78%; position:relative; overflow:hidden; height:100vh; height:100svh; min-height:600px; max-height:max(1100px, 100vw); background:#07080b; color:#fff; isolation:isolate; }
  .cr-stage.cr-empty{ height:auto; min-height:420px; background:linear-gradient(135deg,#FFA500,#ff7a00); display:flex; align-items:flex-end; justify-content:center; }

  /* a car under a slide with more to say (the sale's timer): lower on a wide
     screen, and no bigger than the room left under the words */
  .cr-ref{ left:0; top:var(--floor); width:var(--car-w); height:0; visibility:hidden; }
  @media (orientation:landscape){
    .cr-low{ --stage-h:max(600px, calc(100vh - clamp(44px, 5vh, 64px))); --floor:85%; --car-w:min(1340px, 72vw, calc((var(--stage-h) * .85 - 430px) / .2667)); }
  }
  @media (orientation:landscape) and (max-height:820px){
    .cr-low{ --car-w:min(72vw, calc((var(--stage-h) * .85 - 310px) / .2667)); }
  }

  @media (orientation:portrait) and (max-height:720px){ .cr-low{ --floor:68%; } }

  /* backdrops: one per car, crossfading, each moving slowly */
  .cr-bg{ position:absolute; inset:0; z-index:-2; opacity:0; transition:opacity 1.6s ease; overflow:hidden; }
  .cr-bg.on{ opacity:1; }
  .cr-bg:not(.on) *{ animation-play-state:paused !important; }
  .cr-bg i{ position:absolute; pointer-events:none; }
  .cr-drawn{ position:absolute; inset:0; width:100%; height:100%; }

  .cr-track img{ position:absolute; inset:-4%; width:108%; height:108%; object-fit:cover; object-position:center 60%; filter:brightness(.6) saturate(1.08); animation:crDrift 28s ease-in-out infinite alternate; will-change:transform; }
  @keyframes crDrift{ from{ transform:scale(1.02) translate3d(-1.2%,0,0); } to{ transform:scale(1.09) translate3d(1.2%,-1%,0); } }
  .cr-track .cr-glint{ inset:-20% -60%; background:linear-gradient(105deg, transparent 42%, rgba(255,190,120,.10) 49%, rgba(255,220,180,.16) 50%, rgba(255,190,120,.10) 51%, transparent 58%); mix-blend-mode:screen; animation:crGlint 11s ease-in-out infinite; }
  @keyframes crGlint{ 0%,18%{ transform:translateX(-45%); } 62%,100%{ transform:translateX(45%); } }
  .cr-haze{ left:-30%; right:-30%; bottom:8%; height:46%; background:radial-gradient(ellipse 30% 40% at 30% 60%, rgba(255,255,255,.07), transparent 70%), radial-gradient(ellipse 26% 34% at 72% 50%, rgba(255,255,255,.05), transparent 70%); filter:blur(8px); animation:crHaze 22s ease-in-out infinite alternate; }
  @keyframes crHaze{ from{ transform:translateX(-6%); } to{ transform:translateX(6%); } }
  .cr-track .cr-shade{ inset:0; background:
      linear-gradient(180deg, rgba(4,6,10,.72) 0%, rgba(4,6,10,.12) 24%, rgba(4,6,10,0) 50%, rgba(4,6,10,.35) 74%, rgba(4,6,10,.94) 100%),
      radial-gradient(ellipse 80% 60% at 50% 55%, transparent 40%, rgba(4,6,10,.45) 100%); }

  /* the dark garage, lit red, a spotlight drifting over the car */
  .cr-garage{ background:
      radial-gradient(ellipse 50% 34% at 50% -6%, rgba(255,30,42,.5), transparent 70%),
      radial-gradient(ellipse 55% 16% at 50% 76%, rgba(255,30,40,.22), transparent 72%),
      linear-gradient(180deg, #17070a 0%, #0b0709 44%, #060608 66%, #0d0a0c 100%); }
  .cr-garage .cr-sweep{ inset:-10% -30%; background:radial-gradient(ellipse 22% 48% at 50% 30%, rgba(255,70,80,.22), transparent 70%); animation:crSweep 16s ease-in-out infinite alternate; }
  @keyframes crSweep{ from{ transform:translateX(-18%); } to{ transform:translateX(18%); } }
  .cr-garage .cr-neon{ left:0; right:0; top:0; height:64%;
      background:repeating-linear-gradient(90deg, transparent 0 7%, rgba(255,40,50,.6) 7% calc(7% + 2px), transparent calc(7% + 2px) 14%);
      -webkit-mask:linear-gradient(180deg, transparent 8%, #000 26%, #000 72%, transparent 100%); mask:linear-gradient(180deg, transparent 8%, #000 26%, #000 72%, transparent 100%);
      filter:drop-shadow(0 0 6px rgba(255,40,50,.9)); animation:crBreathe 7s ease-in-out infinite; }
  @keyframes crBreathe{ 0%,100%{ opacity:.28; } 50%{ opacity:.5; } }
  .cr-floor{ left:0; right:0; bottom:0; height:calc(106% - var(--floor));
      background:linear-gradient(180deg, rgba(255,60,70,.14) 0, transparent 3px, transparent 40%, rgba(0,0,0,.55) 100%),
                 linear-gradient(90deg, transparent 0%, rgba(255,255,255,.05) 50%, transparent 100%) no-repeat;
      background-size:100% 100%, 40% 100%; border-top:1px solid rgba(255,70,80,.28); animation:crShimmer 14s ease-in-out infinite alternate; }
  @keyframes crShimmer{ from{ background-position:0 0, -40% 0; } to{ background-position:0 0, 140% 0; } }

  @keyframes crPulse{ 0%,100%{ transform:scale(1); opacity:.8; } 50%{ transform:scale(1.12); opacity:1; } }

  /* scarlet aurora: near black, red light breathing behind the curtains */
  .cr-aurora{ background:radial-gradient(ellipse 80% 60% at 50% 38%, #1c0608 0%, #0d0507 55%, #050405 100%); }
  .cr-aurora .cr-glow{ inset:-20%; background:radial-gradient(ellipse 36% 26% at 50% 44%, rgba(255,36,30,.18), transparent 70%), radial-gradient(ellipse 24% 16% at 30% 30%, rgba(255,160,60,.06), transparent 70%); animation:crPulse 12s ease-in-out infinite; }
  .cr-aurora .cr-floor{ border-top-color:rgba(255,80,70,.32); background:linear-gradient(180deg, rgba(255,40,30,.12) 0, transparent 34%, rgba(0,0,0,.5) 100%); }

  /* papaya silk: anthracite with a warm glow behind the car */
  .cr-silk{ background:radial-gradient(ellipse 80% 60% at 50% 40%, #15100c 0%, #0b0a0b 55%, #060607 100%); }
  .cr-silk .cr-glow{ inset:-10%; background:radial-gradient(ellipse 42% 26% at 50% 50%, rgba(255,128,0,.16), transparent 70%), radial-gradient(ellipse 30% 18% at 72% 34%, rgba(71,199,252,.06), transparent 70%); animation:crPulse 12s ease-in-out infinite; }
  .cr-silk .cr-floor{ border-top-color:rgba(255,128,0,.35); background:linear-gradient(180deg, rgba(255,128,0,.10) 0, transparent 30%, rgba(0,0,0,.45) 100%); }

  /* red waves: deep crimson, ribbons of light */
  .cr-waves{ background:radial-gradient(ellipse 80% 60% at 50% 40%, #22070b 0%, #10060a 55%, #060508 100%); }
  .cr-waves .cr-glow{ inset:-10%; background:radial-gradient(ellipse 40% 30% at 50% 45%, rgba(255,30,45,.16), transparent 70%); animation:crPulse 10s ease-in-out infinite; }
  .cr-waves .cr-floor{ border-top-color:rgba(255,60,74,.4); background:linear-gradient(180deg, rgba(255,40,55,.12) 0, transparent 30%, rgba(0,0,0,.45) 100%); animation:none; }

  /* sunset drive: a dusk sky over a dark road */
  .cr-sunset{ background:linear-gradient(180deg, #150c1c 0%, #2a1122 calc(var(--floor) * .5), #5a1f1c var(--floor), #0c070a var(--floor)); }
  .cr-sunset .cr-floor{ height:calc(100% - var(--floor)); border-top-color:rgba(255,170,90,.5); background:linear-gradient(180deg, rgba(255,120,30,.34) 0, rgba(255,100,30,.08) 30%, rgba(0,0,0,.4) 100%); animation:none; }

  /* night studio: a soft spotlight and drifting lights */
  .cr-studio{ background:linear-gradient(180deg, #0b0d16 0%, #090a10 60%, #0c0c10 100%); }
  .cr-studio .cr-spot{ inset:-10% -20%; background:radial-gradient(ellipse 30% 46% at 50% 20%, rgba(255,214,160,.16), transparent 70%); animation:crSweep 18s ease-in-out infinite alternate; }
  .cr-studio .cr-floor{ border-top-color:rgba(255,220,180,.16); }

  /* the car sits on the floor line, centred */
  .cr-car{ position:absolute; z-index:1; left:50%; top:var(--floor); width:var(--car-w); aspect-ratio:2400/640; translate:-50% -100%; touch-action:pan-y; user-select:none; -webkit-user-select:none; cursor:crosshair; }
  .cr-car.in{ animation:crIn ${SWAP}ms cubic-bezier(.22,.61,.36,1) both; }
  .cr-car.out{ z-index:0; pointer-events:none; animation:crOut ${Math.round(SWAP * 0.8)}ms cubic-bezier(.45,0,.55,1) both; }
  @keyframes crIn{ from{ opacity:0; transform:translateX(calc(var(--dir, 1) * 3%)) scale(.985); filter:blur(3px); } to{ opacity:1; transform:none; filter:none; } }
  @keyframes crOut{ from{ opacity:1; transform:none; filter:none; } to{ opacity:0; transform:translateX(calc(var(--dir, 1) * -3%)) scale(.985); filter:blur(3px); } }
  .cr-img, .cr-real{ position:absolute; inset:0; width:100%; height:100%; pointer-events:none; }
  .cr-img{ object-fit:contain; object-position:center bottom; }
  .cr-shadow{ position:absolute; left:6%; right:6%; bottom:-14px; height:36px; background:radial-gradient(ellipse at center, rgba(0,0,0,.8), transparent 70%); filter:blur(5px); }
  .cr-ghost{ position:absolute; left:-12px; top:-12px; width:24px; height:24px; border-radius:50%; border:1.5px solid rgba(255,255,255,.85); box-shadow:0 2px 12px rgba(0,0,0,.35); opacity:0; pointer-events:none; }

  /* thin arrows at the sides, level with the car */
  .cr-arrow{ position:absolute; z-index:3; top:calc(var(--floor) - var(--car-w) * 0.2667 * 0.5); translate:0 -50%; width:44px; height:88px; display:flex; align-items:center; justify-content:center; background:none; border:none; padding:0; cursor:pointer; color:#fff; opacity:.6; transition:opacity .3s, transform .4s cubic-bezier(.22,.61,.36,1); }
  .cr-arrow svg{ width:22px; height:62px; overflow:visible; }
  .cr-arrow path{ fill:none; stroke:currentColor; stroke-width:1.2; vector-effect:non-scaling-stroke; stroke-linecap:round; stroke-linejoin:round; }
  .cr-arrow.back{ left:clamp(10px, 2.4vw, 44px); }
  .cr-arrow.fwd{ right:clamp(10px, 2.4vw, 44px); }
  .cr-arrow:hover{ opacity:1; }
  .cr-arrow.back:hover{ transform:translateX(-4px); }
  .cr-arrow.fwd:hover{ transform:translateX(4px); }
  .cr-arrow:focus-visible{ outline:1px solid rgba(255,255,255,.6); outline-offset:4px; border-radius:6px; }

  /* centred caption at the foot, like a magazine cover */
  /* Laid out like a product page: headline, one line under it, a pill button,
     all above the car */
  /* a slide's own picture or video, edge to edge, darkened at the top for the words */
  .cr-media{ position:absolute; inset:0; z-index:0; background:#07080b; animation:crFade 1s ease both; }
  .cr-media img, .cr-media video{ width:100%; height:100%; object-fit:cover; display:block; }
  .cr-media::after{ content:''; position:absolute; inset:0; background:linear-gradient(to bottom, rgba(0,0,0,.55), rgba(0,0,0,.12) 45%, rgba(0,0,0,.25)); pointer-events:none; }
  .cr-caption{ position:absolute; z-index:2; left:50%; top:calc(var(--sh-head-h, 77px) + clamp(22px, 5.5vh, 56px)); translate:-50% 0; width:min(820px, 90%); text-align:center; pointer-events:none; animation:crFade .9s ease both; }
  .cr-caption button{ pointer-events:auto; }
  .cr-stage.cr-empty .cr-caption{ position:static; translate:none; padding:0 0 56px; }
  @keyframes crFade{ from{ opacity:0; transform:translateY(6px); } to{ opacity:1; transform:none; } }
  .cr-caption h1{ margin:0; font-size:clamp(34px, 3.9vw, 56px); font-weight:600; letter-spacing:-.01em; line-height:1.07; text-shadow:0 2px 30px rgba(0,0,0,.45); }
  .cr-caption p{ margin:6px auto 0; max-width:720px; font-size:clamp(18px, 1.95vw, 28px); font-weight:400; line-height:1.15; letter-spacing:.005em; color:rgba(255,255,255,.88); text-wrap:balance; }
  .cr-cta{ display:flex; justify-content:center; flex-wrap:wrap; gap:14px; margin-top:clamp(16px, 1.6vw, 22px); }
  .cr-cta button{ background:#FF8C00; color:#fff; border:1px solid #FF8C00; border-radius:980px; padding:11px 22px; font:inherit; font-size:17px; font-weight:500; line-height:1.18; cursor:pointer; transition:background .2s, border-color .2s; }
  .cr-cta button:hover{ background:#FFA500; border-color:#FFA500; }
  .cr-cta button:focus-visible{ outline:2px solid #fff; outline-offset:3px; }

  /* on a computer the top of the next section peeks in under the banner */
  @media(min-width:901px){
    .cr-stage{ height:calc(100vh - clamp(44px, 5vh, 64px)); height:calc(100svh - clamp(44px, 5vh, 64px)); }
  }
  @media(max-width:900px){
    .cr-stage{ --car-w:82vw; --floor:60%; }
  }
  @media(max-width:600px){
    .cr-stage{ --car-w:80vw; min-height:560px; max-height:820px; }
    .cr-arrow{ width:9vw; height:64px; }
    .cr-arrow.back{ left:0; }
    .cr-arrow.fwd{ right:0; }
    .cr-arrow svg{ width:10px; height:34px; }
    .cr-cta button{ font-size:15px; padding:10px 20px; }
  }
  @media (prefers-reduced-motion: reduce){
    .cr-car.in, .cr-car.out{ animation-duration:1ms; }
    .cr-bg *{ animation:none !important; }
  }

  /* the shop header, laid over the hero on the home page */
  .sh-head{ transition:background .3s, border-color .3s; }
  .sh-head.over{ background:transparent; backdrop-filter:none; border-bottom-color:transparent; }
  .sh-head.over .sh-navlink, .sh-head.over .sh-icon, .sh-head.over .sh-burger{ color:#fff; }
  .sh-head.over .sh-navlink:hover, .sh-head.over .sh-icon:hover{ background:rgba(255,255,255,.12); }
  .sh-head.over .sh-navlink.on{ color:#FFB733; }
  .sh-head.over .sh-badge{ border-color:transparent; }
  .sh-home-hero{ margin-top:calc(-1 * var(--sh-head-h, 77px)); }
`
