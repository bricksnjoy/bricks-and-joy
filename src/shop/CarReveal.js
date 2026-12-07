import React, { useEffect, useRef, useState } from 'react'

// The homepage hero. The LEGO version of a car sits on the floor; move the
// mouse over it (or drag a finger) and blobs trailing the pointer show the real
// car through them, swelling and shrinking away as they go — the way the
// helmet appears over the face on landonorris.com. A tap shows the whole real
// car for a moment. When nobody is playing with it, a ghost cursor sweeps
// across now and then so people know they can.
//
// Then the car speeds off and the next one drives in.
//
// Cars come from site_settings.hero_cars (back office → Website → Homepage
// cars): { name, real, lego, bg: 'track' | 'garage' | <image url>, flip_real,
// flip_lego, fit: { s, x, y }, product_id }. `fit` nudges the real picture
// onto the LEGO one: s scales it about the bottom centre, x and y move it by a
// fraction of the box.

const DWELL = 9000          // how long a car stays when nobody touches it
const ENTER = 950
const EXIT = 620
const IDLE_BEFORE_GHOST = 2600
const GHOST_EVERY = 5200
const GHOST_FOR = 2600

const easeOut = x => 1 - Math.pow(1 - x, 3)
const easeIn = x => x * x

// Where a picture lands inside the box: contained, bottom-centred, then nudged
export function placeOf(img, w, h, fit) {
  const ir = img.naturalWidth / img.naturalHeight
  let dw = w, dh = w / ir
  if (dh > h) { dh = h; dw = h * ir }
  const s = fit?.s || 1
  dw *= s; dh *= s
  return { x: (w - dw) / 2 + (fit?.x || 0) * w, y: h - dh + (fit?.y || 0) * h, w: dw, h: dh }
}

function radiusOf(p, now) {
  const age = now - p.t
  if (p.burst) {
    const grow = 520, shrink = 560
    if (age < grow) return p.r * easeOut(age / grow)
    if (age > p.life - shrink) return p.r * (1 - easeIn((age - (p.life - shrink)) / shrink))
    return p.r
  }
  const k = age / p.life
  if (k < 0) return 0
  if (k < 0.14) return p.r * (0.45 + 0.55 * easeOut(k / 0.14))
  return Math.max(0, p.r * (1 - easeIn((k - 0.14) / 0.86)))
}

function Backdrop({ bg, on }) {
  const style = { opacity: on ? 1 : 0 }
  if (!bg || bg === 'garage') return <div className="cr-bg cr-garage" style={style}><i className="cr-neon" /><i className="cr-floor" /></div>
  const src = bg === 'track' ? '/hero/track.webp?v=2' : bg
  return (
    <div className="cr-bg cr-track" style={style}>
      <img src={src} alt="" />
      <i className="cr-shade" />
    </div>
  )
}

export default function CarReveal({ cars, onOpen, title, subtitle, links = [] }) {
  const list = (cars || []).filter(c => c && c.real && c.lego)
  const [idx, setIdx] = useState(0)
  const [mode, setMode] = useState('enter')        // enter | show | exit
  const [played, setPlayed] = useState(false)      // someone has had a go — drop the hint
  const car = list.length ? list[idx % list.length] : null

  const box = useRef(null), canvas = useRef(null), echo = useRef(null), stage = useRef(null), ghost = useRef(null)
  const realImg = useRef(null)
  const carRef = useRef(car); carRef.current = car
  const modeRef = useRef(mode); modeRef.current = mode
  const pts = useRef([])
  const last = useRef(null)
  const hover = useRef(false)
  const lastTouch = useRef(0)                       // last time a real hand moved
  const shownAt = useRef(0)
  const ghostRun = useRef(null)                     // { t } while the ghost is sweeping
  const lastGhost = useRef(0)
  const down = useRef(null)
  const touchy = typeof window !== 'undefined' && !!window.matchMedia?.('(hover: none)').matches
  const reduce = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  // Load every picture up front so a car never pops in half-drawn
  const picsKey = list.flatMap(c => [c.real, c.lego]).join('|')
  useEffect(() => { picsKey.split('|').filter(Boolean).forEach(u => { const i = new Image(); i.src = u }) }, [picsKey])

  // The real picture of the current car, for the canvas
  const realSrc = car?.real
  useEffect(() => {
    realImg.current = null
    if (!realSrc) return
    const i = new Image()
    i.onload = () => { realImg.current = i }
    i.src = realSrc
  }, [realSrc])

  // One car's turn: drive in, stay while people play, speed off, next
  const count = list.length
  useEffect(() => {
    if (!count) return
    setMode('enter'); pts.current = []
    let t2
    const t1 = setTimeout(() => { setMode('show'); shownAt.current = performance.now(); lastGhost.current = performance.now() - GHOST_EVERY + 900 }, ENTER)
    const iv = setInterval(() => {
      const now = performance.now()
      if (modeRef.current !== 'show' || count < 2) return
      if (now - shownAt.current < DWELL || hover.current || now - lastTouch.current < 3000) return
      setMode('exit')
      t2 = setTimeout(() => setIdx(i => (i + 1) % count), EXIT)
    }, 250)
    return () => { clearTimeout(t1); clearTimeout(t2); clearInterval(iv) }
  }, [idx, count])

  // Lay blobs along the way from the last point to this one
  const trail = useRef(null)
  trail.current = (x, y, now, gentle) => {
    const b = box.current; if (!b) return
    const h = b.clientHeight
    const prev = last.current
    const dist = prev ? Math.hypot(x - prev.x, y - prev.y) : 0
    const dt = prev ? Math.max(8, now - prev.t) : 16
    const speed = dist / dt                                  // px per ms
    const base = h * (gentle ? 0.34 : 0.42) * (touchy ? 1.15 : 1)
    const r = base * (0.8 + Math.min(0.65, speed * 0.45))
    const steps = prev ? Math.max(1, Math.ceil(dist / (r * 0.35))) : 1
    for (let s = 1; s <= steps; s++) {
      const k = s / steps
      const jx = (Math.random() - 0.5) * r * 0.3, jy = (Math.random() - 0.5) * r * 0.3
      pts.current.push({
        x: (prev ? prev.x + (x - prev.x) * k : x) + jx,
        y: (prev ? prev.y + (y - prev.y) * k : y) + jy,
        r: r * (0.75 + Math.random() * 0.5), t: now - (1 - k) * dt, life: 760 + Math.random() * 420,
      })
    }
    if (pts.current.length > 260) pts.current.splice(0, pts.current.length - 260)
    last.current = { x, y, t: now }
  }

  function burst(x, y) {
    const b = box.current; if (!b) return
    const w = b.clientWidth, h = b.clientHeight
    const far = Math.max(Math.hypot(x, y), Math.hypot(w - x, y), Math.hypot(x, h - y), Math.hypot(w - x, h - y))
    pts.current.push({ x, y, r: far * 1.05, t: performance.now(), life: 2300, burst: true })
  }

  // Draw: the real car, cut to the blobs; echoes of the blobs on the backdrop
  useEffect(() => {
    let raf
    const loop = now => {
      const c = canvas.current, b = box.current, e = echo.current, st = stage.current
      if (c && b) {
        const w = b.clientWidth, h = b.clientHeight
        const dpr = Math.min(2, window.devicePixelRatio || 1)
        if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr) }
        const ctx = c.getContext('2d')

        // The ghost: a slow sweep across the car while nobody is playing
        const g = ghost.current
        if (modeRef.current === 'show' && !reduce && !hover.current && now - lastTouch.current > IDLE_BEFORE_GHOST && !ghostRun.current && now - lastGhost.current > GHOST_EVERY) {
          ghostRun.current = { t: now }; last.current = null
        }
        if (ghostRun.current) {
          const k = (now - ghostRun.current.t) / GHOST_FOR
          if (k >= 1 || hover.current || modeRef.current !== 'show') {
            ghostRun.current = null; lastGhost.current = now; last.current = null
            if (g) g.style.opacity = 0
          } else {
            const e2 = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2
            const gx = w * (0.1 + 0.8 * e2), gy = h * (0.52 + 0.2 * Math.sin(k * Math.PI * 2.4))
            trail.current(gx, gy, now, true)
            if (g) { g.style.opacity = k < 0.08 ? k / 0.08 : k > 0.9 ? (1 - k) / 0.1 : 1; g.style.transform = `translate(${gx}px, ${gy}px)` }
          }
        }

        const live = pts.current.filter(p => now - p.t < p.life)
        pts.current = live
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        ctx.clearRect(0, 0, w, h)
        const img = realImg.current, cr = carRef.current
        if (live.length && img && cr) {
          ctx.globalCompositeOperation = 'source-over'
          ctx.fillStyle = '#000'
          ctx.beginPath()
          for (const p of live) { const r = radiusOf(p, now); if (r > 0.5) { ctx.moveTo(p.x + r, p.y); ctx.arc(p.x, p.y, r, 0, Math.PI * 2) } }
          ctx.fill()
          ctx.globalCompositeOperation = 'source-in'
          const at = placeOf(img, w, h, cr.fit)
          if (cr.flip_real) { ctx.save(); ctx.translate(at.x + at.w, at.y); ctx.scale(-1, 1); ctx.drawImage(img, 0, 0, at.w, at.h); ctx.restore() }
          else ctx.drawImage(img, at.x, at.y, at.w, at.h)
          ctx.globalCompositeOperation = 'source-over'
        }

        // Echoes: bigger, softer, a beat behind, on the backdrop
        if (e && st) {
          const W = st.clientWidth, H = st.clientHeight
          if (e.width !== Math.round(W * dpr) || e.height !== Math.round(H * dpr)) { e.width = Math.round(W * dpr); e.height = Math.round(H * dpr) }
          const ex = e.getContext('2d')
          ex.setTransform(dpr, 0, 0, dpr, 0, 0)
          ex.clearRect(0, 0, W, H)
          if (live.length) {
            const sb = st.getBoundingClientRect(), bb = b.getBoundingClientRect()
            const ox = bb.left - sb.left, oy = bb.top - sb.top
            ex.fillStyle = 'rgba(255,255,255,0.055)'
            ex.beginPath()
            for (const p of live) {
              if (p.burst) continue
              const r = radiusOf(p, now - 170) * 1.55
              if (r > 0.5) { const x = ox + p.x + r * 0.22, y = oy + p.y - r * 0.12; ex.moveTo(x + r, y); ex.arc(x, y, r, 0, Math.PI * 2) }
            }
            ex.fill()
          }
        }
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [reduce])

  const posOf = e => { const r = box.current.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }
  const onMove = e => {
    if (modeRef.current !== 'show') return
    if (e.pointerType !== 'mouse' && !down.current) return
    const [x, y] = posOf(e)
    const now = performance.now()
    lastTouch.current = now
    if (ghostRun.current) { ghostRun.current = null; last.current = null }
    trail.current(x, y, now)
    if (down.current && Math.hypot(x - down.current.x, y - down.current.y) > 12) down.current.moved = true
    if (!played) setPlayed(true)
  }
  const onDown = e => {
    const [x, y] = posOf(e)
    down.current = { x, y, t: performance.now(), moved: false, type: e.pointerType }
    if (e.pointerType !== 'mouse') { last.current = null; onMove(e) }
  }
  const onUp = () => {
    const d = down.current; down.current = null
    if (!d || modeRef.current !== 'show') return
    if (d.moved || performance.now() - d.t > 400) return
    lastTouch.current = performance.now()
    if (!played) setPlayed(true)
    // A tap shows the whole car; a click on a linked car opens the set
    if (d.type === 'mouse' && carRef.current?.product_id) onOpen?.(carRef.current.product_id)
    else burst(d.x, d.y)
  }

  const allLinks = [...links, ...(car?.product_id ? [{ label: 'See this set', onClick: () => onOpen?.(car.product_id) }] : [])]

  return (
    <section className={'cr-stage' + (car ? '' : ' cr-empty')} ref={stage}>
      {list.map((c, i) => <Backdrop key={i} bg={c.bg} on={i === idx % list.length} />)}
      <canvas className="cr-echo" ref={echo} aria-hidden="true" />

      {car && (
        <div key={idx} className={`cr-car ${mode}`} ref={box}
          onPointerEnter={() => { hover.current = true; last.current = null }}
          onPointerLeave={() => { hover.current = false; last.current = null; down.current = null }}
          onPointerMove={onMove} onPointerDown={onDown} onPointerUp={onUp} onPointerCancel={() => { down.current = null }}
          aria-label={`${car.name} — LEGO version. Hover or tap to see the real car.`}>
          <i className="cr-shadow" />
          <img className="cr-img" src={car.lego} alt={`${car.name} — LEGO version`} draggable={false}
            style={{ transform: car.flip_lego ? 'scaleX(-1)' : undefined }} />
          <canvas className="cr-real" ref={canvas} aria-hidden="true" />
          <span className="cr-ghost" ref={ghost} aria-hidden="true" />
        </div>
      )}

      <div className="cr-caption">
        {car && <div className="cr-eyebrow" key={'n' + idx}>{car.name}</div>}
        {title && <h1>{title}</h1>}
        {subtitle && <p>{subtitle}</p>}
        {allLinks.length > 0 && (
          <div className="cr-links">{allLinks.map(l => <button key={l.label} onClick={l.onClick}>{l.label}</button>)}</div>
        )}
      </div>

      {car && !played && (
        <div className="cr-hint">{touchy ? 'Tap or drag the car to see the real one' : 'Hover over the car to see the real one'}</div>
      )}

      {list.length > 1 && (
        <div className="cr-dots">
          {list.map((c, i) => <button key={i} aria-label={c.name} className={i === idx % list.length ? 'on' : ''} onClick={() => setIdx(i)} />)}
        </div>
      )}
    </section>
  )
}

export const CAR_REVEAL_CSS = `
  .cr-stage{ position:relative; overflow:hidden; height:100vh; height:100svh; min-height:600px; max-height:1100px; background:#07080b; color:#fff; isolation:isolate; }
  .cr-stage.cr-empty{ height:auto; min-height:420px; background:linear-gradient(135deg,#FFA500,#ff7a00); display:flex; align-items:flex-end; justify-content:center; }
  .cr-bg{ position:absolute; inset:0; transition:opacity 1.1s ease; z-index:-2; }
  .cr-track img{ width:100%; height:100%; object-fit:cover; object-position:center 60%; filter:brightness(.62) saturate(1.08); }
  .cr-track .cr-shade{ position:absolute; inset:0; background:
      linear-gradient(180deg, rgba(4,6,10,.72) 0%, rgba(4,6,10,.12) 24%, rgba(4,6,10,0) 50%, rgba(4,6,10,.35) 74%, rgba(4,6,10,.94) 100%),
      radial-gradient(ellipse 80% 60% at 50% 55%, transparent 40%, rgba(4,6,10,.45) 100%); }
  /* the dark garage, lit red */
  .cr-garage{ background:
      radial-gradient(ellipse 50% 34% at 50% -6%, rgba(255,30,42,.55), transparent 70%),
      radial-gradient(ellipse 30% 26% at 6% 4%, rgba(255,20,30,.2), transparent 70%),
      radial-gradient(ellipse 30% 26% at 94% 4%, rgba(255,20,30,.2), transparent 70%),
      radial-gradient(ellipse 55% 16% at 50% 76%, rgba(255,30,40,.26), transparent 72%),
      linear-gradient(180deg, #17070a 0%, #0b0709 44%, #060608 66%, #0d0a0c 100%); }
  .cr-garage .cr-neon{ position:absolute; left:0; right:0; top:0; height:64%;
      background:repeating-linear-gradient(90deg, transparent 0 7%, rgba(255,40,50,.6) 7% calc(7% + 2px), transparent calc(7% + 2px) 14%);
      -webkit-mask:linear-gradient(180deg, transparent 8%, #000 26%, #000 72%, transparent 100%); mask:linear-gradient(180deg, transparent 8%, #000 26%, #000 72%, transparent 100%);
      filter:drop-shadow(0 0 6px rgba(255,40,50,.9)); opacity:.45; }
  .cr-garage .cr-floor{ position:absolute; left:0; right:0; bottom:0; height:38%;
      background:linear-gradient(180deg, rgba(255,60,70,.16) 0, transparent 3px, transparent 40%, rgba(0,0,0,.55) 100%),
                 repeating-linear-gradient(90deg, rgba(255,255,255,.03) 0 1px, transparent 1px 10%);
      border-top:1px solid rgba(255,70,80,.32); }
  .cr-echo{ position:absolute; inset:0; width:100%; height:100%; z-index:-1; pointer-events:none; }

  /* the car sits on the floor line, centred */
  .cr-car{ position:absolute; z-index:1; left:50%; top:68%; width:min(1560px, 84vw); aspect-ratio:2400/640; translate:-50% -100%; touch-action:pan-y; user-select:none; -webkit-user-select:none; cursor:crosshair; }
  .cr-car.enter{ animation:crIn ${ENTER}ms cubic-bezier(.2,.9,.3,1) both; }
  .cr-car.exit{ animation:crOut ${EXIT}ms cubic-bezier(.55,0,.85,.35) both; }
  @keyframes crIn{
    0%{ transform:translateX(68vw) skewX(-16deg); opacity:0; filter:blur(6px); }
    55%{ transform:translateX(-2.6%) skewX(5deg); opacity:1; filter:blur(0); }
    75%{ transform:translateX(1.1%) skewX(-2deg) translateY(-1.5%); }
    88%{ transform:translateX(-.4%) skewX(.6deg) translateY(0); }
    100%{ transform:none; }
  }
  @keyframes crOut{
    0%{ transform:none; opacity:1; }
    22%{ transform:translateX(1.8%) skewX(4deg); }
    100%{ transform:translateX(-78vw) skewX(-16deg); opacity:0; filter:blur(6px); }
  }
  .cr-img, .cr-real{ position:absolute; inset:0; width:100%; height:100%; pointer-events:none; }
  .cr-img{ object-fit:contain; object-position:center bottom; }
  .cr-shadow{ position:absolute; left:6%; right:6%; bottom:-14px; height:36px; background:radial-gradient(ellipse at center, rgba(0,0,0,.8), transparent 70%); filter:blur(5px); }
  .cr-ghost{ position:absolute; left:-14px; top:-14px; width:28px; height:28px; border-radius:50%; border:2px solid rgba(255,255,255,.9); box-shadow:0 0 0 6px rgba(255,255,255,.12), 0 2px 12px rgba(0,0,0,.4); opacity:0; pointer-events:none; }

  /* centred caption at the foot, like a magazine cover */
  .cr-caption{ position:absolute; z-index:2; left:50%; bottom:clamp(36px, 7vh, 72px); translate:-50% 0; width:min(760px, 90%); text-align:center; pointer-events:none; }
  .cr-caption button{ pointer-events:auto; }
  .cr-stage.cr-empty .cr-caption{ position:static; translate:none; padding:0 0 56px; }
  .cr-eyebrow{ font-size:11.5px; font-weight:700; letter-spacing:2.6px; text-transform:uppercase; color:rgba(255,255,255,.8); margin-bottom:12px; animation:crFade .8s ease both; }
  @keyframes crFade{ from{ opacity:0; transform:translateY(6px); } to{ opacity:1; transform:none; } }
  .cr-caption h1{ margin:0; font-size:clamp(28px, 3.2vw, 46px); font-weight:600; letter-spacing:-.6px; line-height:1.1; text-shadow:0 2px 30px rgba(0,0,0,.5); }
  .cr-caption p{ margin:10px auto 0; max-width:540px; font-size:14.5px; line-height:1.55; color:rgba(255,255,255,.72); }
  .cr-links{ display:flex; justify-content:center; flex-wrap:wrap; gap:8px 26px; margin-top:18px; }
  .cr-links button{ background:none; border:none; padding:2px 0; color:#fff; font:inherit; font-size:14px; font-weight:600; cursor:pointer; border-bottom:1px solid rgba(255,255,255,.7); transition:border-color .2s, color .2s; }
  .cr-links button:hover{ color:#FFB733; border-bottom-color:#FFB733; }
  .cr-hint{ position:absolute; z-index:2; left:50%; top:calc(68% - min(1560px, 84vw) * 0.2667); translate:-50% -100%; font-size:12px; font-weight:600; color:rgba(255,255,255,.75); padding:6px 14px; border-radius:99px; background:rgba(255,255,255,.08); border:1px solid rgba(255,255,255,.16); backdrop-filter:blur(8px); white-space:nowrap; pointer-events:none; animation:crFade .8s 1.2s ease both, crPulse 2.4s 2s ease-in-out infinite; }
  @keyframes crPulse{ 0%,100%{ box-shadow:0 0 0 0 rgba(255,165,0,0); } 50%{ box-shadow:0 0 0 6px rgba(255,165,0,.12); } }
  .cr-dots{ position:absolute; z-index:2; right:clamp(20px, 3vw, 48px); bottom:clamp(36px, 7vh, 72px); display:flex; gap:8px; }
  .cr-dots button{ width:8px; height:8px; border-radius:99px; border:none; padding:0; background:rgba(255,255,255,.35); cursor:pointer; transition:width .3s, background .3s; }
  .cr-dots button.on{ width:26px; background:#FFA500; }

  @media(max-width:900px){
    .cr-car{ width:96vw; top:60%; }
    .cr-hint{ top:calc(60% - 96vw * 0.2667); }
    .cr-dots{ right:50%; translate:50% 0; bottom:18px; }
    .cr-caption{ bottom:46px; }
  }
  @media(max-width:600px){
    .cr-stage{ min-height:560px; max-height:820px; }
    .cr-car{ width:100vw; top:60%; }
    .cr-eyebrow{ font-size:10px; letter-spacing:1.9px; }
    .cr-caption p{ font-size:13.5px; }
    .cr-hint{ font-size:11px; top:calc(60% - 100vw * 0.2667); }
  }
  @media (prefers-reduced-motion: reduce){ .cr-car.enter, .cr-car.exit{ animation-duration:1ms; } }

  /* the shop header, laid over the hero on the home page */
  .sh-head{ transition:background .3s, border-color .3s; }
  .sh-head.over{ background:transparent; backdrop-filter:none; border-bottom-color:transparent; }
  .sh-head.over .sh-navlink, .sh-head.over .sh-icon, .sh-head.over .sh-burger{ color:#fff; }
  .sh-head.over .sh-navlink:hover, .sh-head.over .sh-icon:hover{ background:rgba(255,255,255,.12); }
  .sh-head.over .sh-navlink.on{ color:#FFB733; }
  .sh-head.over .sh-badge{ border-color:transparent; }
  .sh-home-hero{ margin-top:calc(-1 * var(--sh-head-h, 77px)); }
`
