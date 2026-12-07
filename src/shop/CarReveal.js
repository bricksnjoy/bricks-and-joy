import React, { useEffect, useRef, useState } from 'react'

// The homepage hero: a real car, and a line that sweeps across it turning it
// into the LEGO version. Then the next car, round and round.
//
// Full-bleed, edge to edge, with the shop header laid over the top and a small
// centred caption at the foot — the car is the picture.
//
// Cars come from site_settings.hero_cars (back office → Website → Homepage
// cars): { name, real, lego, bg: 'track' | 'garage' | <image url>, flip_real,
// flip_lego, product_id }. Both pictures are cutouts on a transparent
// background, drawn in the same box and bottom-aligned so the two line up.
//
// Hovering (or dragging on a phone) takes the line over — scrub it by hand.

const T = { in: 800, hold: 1200, sweep: 2800, rest: 2000, out: 700 }
const TOTAL = T.in + T.hold + T.sweep + T.rest + T.out
const ease = x => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)

// Where we are in one car's turn: how visible the car is, and how far the line is
function phase(t) {
  let x = t
  if (x < T.in) return { show: x / T.in, p: 0 }
  x -= T.in
  if (x < T.hold) return { show: 1, p: 0 }
  x -= T.hold
  if (x < T.sweep) return { show: 1, p: ease(x / T.sweep) }
  x -= T.sweep
  if (x < T.rest) return { show: 1, p: 1 }
  x -= T.rest
  return { show: Math.max(0, 1 - x / T.out), p: 1 }
}

function Backdrop({ bg, on }) {
  const style = { opacity: on ? 1 : 0 }
  if (!bg || bg === 'garage') return <div className="cr-bg cr-garage" style={style}><i className="cr-neon" /><i className="cr-floor" /></div>
  const src = bg === 'track' ? '/hero/track.webp' : bg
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
  const [state, setState] = useState({ show: 0, p: 0 })
  const [manual, setManual] = useState(null)        // 0..1 while a hand is on the car
  const start = useRef(performance.now())
  const box = useRef(null)
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const pics = list.flatMap(c => [c.real, c.lego])
  const picsKey = pics.join('|')

  // Load every picture up front so a car never pops in half-drawn
  useEffect(() => {
    picsKey.split('|').filter(Boolean).forEach(u => { const i = new Image(); i.src = u })
  }, [picsKey])

  useEffect(() => {
    if (!list.length) return
    let raf
    const tick = now => {
      if (manual == null) {
        const t = now - start.current
        if (t >= TOTAL) { start.current = now; setIdx(i => (i + 1) % list.length); setState({ show: 0, p: 0 }) }
        else setState(reduce ? { show: 1, p: t > TOTAL / 2 ? 1 : 0 } : phase(t))
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [list.length, manual, reduce])

  const car = list.length ? list[idx % list.length] : null
  const p = manual != null ? manual : state.p
  const show = manual != null ? 1 : state.show
  const pct = (p * 100).toFixed(2)
  const leaving = state.p >= 1 && manual == null

  const go = i => { start.current = performance.now() - T.in; setIdx(i); setManual(null) }
  const scrub = e => {
    const r = box.current?.getBoundingClientRect()
    if (!r) return
    const x = (e.touches ? e.touches[0].clientX : e.clientX) - r.left
    setManual(Math.min(1, Math.max(0, x / r.width)))
  }
  const release = () => {
    // Carry on from where the hand left it rather than jumping back
    const at = manual ?? 0
    start.current = performance.now() - (at >= 1 ? T.in + T.hold + T.sweep : T.in + T.hold + at * T.sweep)
    setManual(null)
  }

  const allLinks = [...links, ...(car?.product_id ? [{ label: 'See this set', onClick: () => onOpen?.(car.product_id) }] : [])]

  return (
    <section className={'cr-stage' + (car ? '' : ' cr-empty')}>
      {list.map((c, i) => <Backdrop key={i} bg={c.bg} on={i === idx % list.length} />)}

      {car && (
        <div className="cr-car" ref={box}
          style={{ opacity: show, transform: `translateX(${(1 - show) * (leaving ? -30 : 30)}px)` }}
          onMouseMove={scrub} onMouseLeave={release} onTouchStart={scrub} onTouchMove={scrub} onTouchEnd={release}
          onClick={() => car.product_id && onOpen?.(car.product_id)}
          aria-label={`${car.name}: the real car turning into the LEGO version`}>
          <i className="cr-shadow" />
          <img className="cr-img" src={car.real} alt={`${car.name} — the real car`} draggable={false}
            style={{ transform: car.flip_real ? 'scaleX(-1)' : undefined, clipPath: `inset(0 0 0 ${pct}%)` }} />
          <img className="cr-img" src={car.lego} alt={`${car.name} — LEGO version`} draggable={false}
            style={{ transform: car.flip_lego ? 'scaleX(-1)' : undefined, clipPath: `inset(0 ${(100 - p * 100).toFixed(2)}% 0 0)` }} />
          <span className="cr-line" style={{ left: `${pct}%`, opacity: p > 0.002 && p < 0.998 ? 1 : 0 }}>
            <b /><em className="cr-tag cr-tag-l">LEGO</em><em className="cr-tag cr-tag-r">Real</em>
          </span>
        </div>
      )}

      <div className="cr-caption">
        {car && (
          <div className="cr-eyebrow" style={{ opacity: show }}>
            {car.name}<span className={'cr-state' + (p >= 0.5 ? ' lego' : '')}>{p >= 0.5 ? 'LEGO' : 'Real'}</span>
          </div>
        )}
        {title && <h1>{title}</h1>}
        {subtitle && <p>{subtitle}</p>}
        {allLinks.length > 0 && (
          <div className="cr-links">{allLinks.map(l => <button key={l.label} onClick={l.onClick}>{l.label}</button>)}</div>
        )}
      </div>

      {list.length > 1 && (
        <div className="cr-dots">
          {list.map((c, i) => <button key={i} aria-label={c.name} className={i === idx % list.length ? 'on' : ''} onClick={() => go(i)} />)}
        </div>
      )}
    </section>
  )
}

export const CAR_REVEAL_CSS = `
  .cr-stage{ position:relative; overflow:hidden; height:100vh; height:100svh; min-height:600px; max-height:1100px; background:#07080b; color:#fff; isolation:isolate; }
  .cr-stage.cr-empty{ height:auto; min-height:420px; background:linear-gradient(135deg,#FFA500,#ff7a00); display:flex; align-items:flex-end; justify-content:center; }
  .cr-bg{ position:absolute; inset:0; transition:opacity 1s ease; z-index:-1; }
  .cr-track img{ width:100%; height:100%; object-fit:cover; object-position:center 60%; filter:brightness(.6) saturate(1.1) blur(.8px); transform:scale(1.04); }
  .cr-track .cr-shade{ position:absolute; inset:0; background:
      linear-gradient(180deg, rgba(4,6,10,.7) 0%, rgba(4,6,10,.15) 22%, rgba(4,6,10,0) 50%, rgba(4,6,10,.35) 74%, rgba(4,6,10,.92) 100%),
      radial-gradient(ellipse 80% 60% at 50% 55%, transparent 40%, rgba(4,6,10,.45) 100%); }
  /* the dark garage, lit red */
  .cr-garage{ background:
      radial-gradient(ellipse 50% 34% at 50% -6%, rgba(255,30,42,.6), transparent 70%),
      radial-gradient(ellipse 30% 26% at 6% 4%, rgba(255,20,30,.22), transparent 70%),
      radial-gradient(ellipse 30% 26% at 94% 4%, rgba(255,20,30,.22), transparent 70%),
      radial-gradient(ellipse 55% 16% at 50% 76%, rgba(255,30,40,.3), transparent 72%),
      linear-gradient(180deg, #17070a 0%, #0b0709 44%, #060608 66%, #0d0a0c 100%); }
  .cr-garage .cr-neon{ position:absolute; left:0; right:0; top:0; height:64%;
      background:repeating-linear-gradient(90deg, transparent 0 7%, rgba(255,40,50,.6) 7% calc(7% + 2px), transparent calc(7% + 2px) 14%);
      -webkit-mask:linear-gradient(180deg, transparent 8%, #000 26%, #000 72%, transparent 100%); mask:linear-gradient(180deg, transparent 8%, #000 26%, #000 72%, transparent 100%);
      filter:drop-shadow(0 0 6px rgba(255,40,50,.9)); opacity:.5; }
  .cr-garage .cr-floor{ position:absolute; left:0; right:0; bottom:0; height:38%;
      background:linear-gradient(180deg, rgba(255,60,70,.16) 0, transparent 3px, transparent 40%, rgba(0,0,0,.55) 100%),
                 repeating-linear-gradient(90deg, rgba(255,255,255,.03) 0 1px, transparent 1px 10%);
      border-top:1px solid rgba(255,70,80,.32); }

  /* the car sits on the floor line, centred */
  .cr-car{ position:absolute; z-index:1; left:50%; top:66%; width:min(1500px, 82vw); aspect-ratio:1400/350; translate:-50% -100%; transition:opacity .2s linear; cursor:ew-resize; touch-action:pan-y; user-select:none; }
  .cr-img{ position:absolute; inset:0; width:100%; height:100%; object-fit:contain; object-position:center bottom; pointer-events:none; }
  .cr-shadow{ position:absolute; left:5%; right:5%; bottom:-16px; height:38px; background:radial-gradient(ellipse at center, rgba(0,0,0,.8), transparent 70%); filter:blur(5px); }
  .cr-line{ position:absolute; top:-14%; bottom:-10%; width:2px; margin-left:-1px; background:linear-gradient(180deg, transparent, #fff 16%, #fff 84%, transparent);
      box-shadow:0 0 12px 2px rgba(255,165,0,.95), 0 0 38px 8px rgba(255,90,0,.5); transition:opacity .25s; pointer-events:none; }
  .cr-line b{ position:absolute; top:50%; left:50%; width:32px; height:32px; margin:-16px 0 0 -16px; border-radius:50%; background:#fff; box-shadow:0 0 0 5px rgba(255,165,0,.4), 0 4px 16px rgba(0,0,0,.45); }
  .cr-line b::before, .cr-line b::after{ content:''; position:absolute; top:50%; margin-top:-5px; border:5px solid transparent; }
  .cr-line b::before{ left:4px; border-right-color:#d97800; }
  .cr-line b::after{ right:4px; border-left-color:#d97800; }
  .cr-tag{ position:absolute; top:50%; margin-top:-11px; font-style:normal; font-size:10.5px; font-weight:800; letter-spacing:1.6px; text-transform:uppercase; padding:4px 10px; border-radius:99px; white-space:nowrap; }
  .cr-tag-l{ right:26px; background:#FFA500; color:#fff; }
  .cr-tag-r{ left:26px; background:rgba(10,12,16,.55); color:#fff; border:1px solid rgba(255,255,255,.3); backdrop-filter:blur(6px); }

  /* centred caption at the foot, like a magazine cover */
  .cr-caption{ position:absolute; z-index:2; left:50%; bottom:clamp(36px, 7vh, 72px); translate:-50% 0; width:min(760px, 90%); text-align:center; }
  .cr-stage.cr-empty .cr-caption{ position:static; translate:none; padding:0 0 56px; }
  .cr-eyebrow{ display:inline-flex; align-items:center; gap:10px; font-size:11.5px; font-weight:700; letter-spacing:2.4px; text-transform:uppercase; color:rgba(255,255,255,.82); margin-bottom:12px; transition:opacity .3s; }
  .cr-state{ font-size:9.5px; letter-spacing:1.6px; padding:3px 8px; border-radius:99px; border:1px solid rgba(255,255,255,.4); color:#fff; transition:background .3s, border-color .3s; }
  .cr-state.lego{ background:#FFA500; border-color:#FFA500; }
  .cr-caption h1{ margin:0; font-size:clamp(28px, 3.2vw, 46px); font-weight:600; letter-spacing:-.6px; line-height:1.1; text-shadow:0 2px 30px rgba(0,0,0,.5); }
  .cr-caption p{ margin:10px auto 0; max-width:540px; font-size:14.5px; line-height:1.55; color:rgba(255,255,255,.72); }
  .cr-links{ display:flex; justify-content:center; flex-wrap:wrap; gap:8px 26px; margin-top:18px; }
  .cr-links button{ background:none; border:none; padding:2px 0; color:#fff; font:inherit; font-size:14px; font-weight:600; cursor:pointer; border-bottom:1px solid rgba(255,255,255,.7); transition:border-color .2s, color .2s; }
  .cr-links button:hover{ color:#FFB733; border-bottom-color:#FFB733; }
  .cr-dots{ position:absolute; z-index:2; right:clamp(20px, 3vw, 48px); bottom:clamp(36px, 7vh, 72px); display:flex; gap:8px; }
  .cr-dots button{ width:8px; height:8px; border-radius:99px; border:none; padding:0; background:rgba(255,255,255,.35); cursor:pointer; transition:width .3s, background .3s; }
  .cr-dots button.on{ width:26px; background:#FFA500; }

  @media(max-width:900px){
    .cr-car{ width:94vw; top:58%; }
    .cr-dots{ right:50%; translate:50% 0; bottom:18px; }
    .cr-caption{ bottom:46px; }
  }
  @media(max-width:600px){
    .cr-stage{ min-height:560px; max-height:820px; }
    .cr-car{ width:96vw; top:63%; }
    .cr-tag{ display:none; }
    .cr-line b{ width:26px; height:26px; margin:-13px 0 0 -13px; }
    .cr-eyebrow{ font-size:10px; letter-spacing:1.8px; }
    .cr-caption p{ font-size:13.5px; }
  }

  /* the shop header, laid over the hero on the home page */
  .sh-head{ transition:background .3s, border-color .3s; }
  .sh-head.over{ background:transparent; backdrop-filter:none; border-bottom-color:transparent; }
  .sh-head.over .sh-navlink, .sh-head.over .sh-icon, .sh-head.over .sh-burger{ color:#fff; }
  .sh-head.over .sh-navlink:hover, .sh-head.over .sh-icon:hover{ background:rgba(255,255,255,.12); }
  .sh-head.over .sh-navlink.on{ color:#FFB733; }
  .sh-head.over .sh-badge{ border-color:transparent; }
  .sh-head.over .sh-logo-img{ filter:drop-shadow(0 0 1px rgba(255,255,255,.9)) drop-shadow(0 2px 10px rgba(0,0,0,.35)); }
  .sh-home-hero{ margin-top:calc(-1 * var(--sh-head-h, 77px)); }
`
