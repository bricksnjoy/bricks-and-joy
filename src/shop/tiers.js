// The Joy Club tier characters: a toy brick with a face that gets happier with
// every tier, each in its own colour. Drawn in SVG so they stay sharp and need
// no image files. Tiers are matched by position (first tier, second…), so a
// renamed tier keeps its look.

import React from 'react'
import { num } from './core'

export const TIER_LOOKS = [
  { bg: '#ecebe8', ink: '#dcdad5', text: '#1b1b1b', body: '#FFF1DA', side: '#d9d6cf', stud: '#ffffff', face: '#2a2a2a', cheek: '#f3c9c0' },  // Smile
  { bg: '#0f3b31', ink: '#16503f', text: '#ffffff', body: '#35b98d', side: '#1f8a66', stud: '#5fd3aa', face: '#0d2b23', cheek: '#7fe0bd' },  // Grin
  { bg: '#2337a8', ink: '#2e47c4', text: '#ffffff', body: '#5d8dff', side: '#3a63d8', stud: '#8fb0ff', face: '#14205e', cheek: '#ffb3c7' },  // Beam
  { bg: '#5a1c3c', ink: '#74264f', text: '#ffffff', body: '#ef5f9f', side: '#bb3a77', stud: '#ff8fc0', face: '#3a0f25', cheek: '#ffd0e4' },  // Overjoyed
]
export const tierLook = i => TIER_LOOKS[Math.max(0, i) % TIER_LOOKS.length]

// One brick character. `level` 0–3 picks the face.
export function TierBrick({ level = 0, size = 120, style }) {
  const c = tierLook(level)
  const id = `tb${level}`
  // Faces sit high on the brick so the hero, which shows only the top of it,
  // never cuts a mouth off. Open mouths clip their teeth and tongue to the
  // mouth shape, so nothing pokes out past its edge.
  const eyes = [
    // 0 · Smile: friendly dots
    <g key="e" fill={c.face}><circle cx="44" cy="64" r="5.5" /><circle cx="76" cy="64" r="5.5" /><circle cx="45.8" cy="62.2" r="1.7" fill="#fff" /><circle cx="77.8" cy="62.2" r="1.7" fill="#fff" /></g>,
    // 1 · Grin: bigger eyes with a shine
    <g key="e"><circle cx="44" cy="63" r="6.5" fill={c.face} /><circle cx="76" cy="63" r="6.5" fill={c.face} /><circle cx="46.2" cy="60.8" r="2.2" fill="#fff" /><circle cx="78.2" cy="60.8" r="2.2" fill="#fff" /></g>,
    // 2 · Beam: happy closed arcs
    <g key="e" fill="none" stroke={c.face} strokeWidth="5" strokeLinecap="round"><path d="M37 66 Q44 57 51 66" /><path d="M69 66 Q76 57 83 66" /></g>,
    // 3 · Overjoyed: star eyes
    <g key="e" fill="#ffd23f" stroke={c.face} strokeWidth="1.6" strokeLinejoin="round">
      <path d="M44 55 l2.8 5.9 6.4 .7 -4.8 4.3 1.4 6.3 -5.8-3.3 -5.8 3.3 1.4-6.3 -4.8-4.3 6.4-.7z" />
      <path d="M76 55 l2.8 5.9 6.4 .7 -4.8 4.3 1.4 6.3 -5.8-3.3 -5.8 3.3 1.4-6.3 -4.8-4.3 6.4-.7z" />
    </g>,
  ][Math.min(3, level)]
  // open mouth: a soft "D" — gently curved top, round bottom, rounded corners
  const open = (w, top, depth) => {
    const l = 60 - w, r = 60 + w, bot = top + depth
    return `M${l} ${top} Q60 ${top + 2.5} ${r} ${top} C${r} ${bot - depth * 0.2} ${60 + w * 0.55} ${bot} 60 ${bot} C${60 - w * 0.55} ${bot} ${l} ${bot - depth * 0.2} ${l} ${top}Z`
  }
  const mouthShape = [null, open(14, 76, 15), open(15, 75, 18), open(17, 74, 21)][Math.min(3, level)]
  const clip = `${id}m`
  const mouth = level === 0
    ? <path key="m" d="M48 78 Q60 88 72 78" fill="none" stroke={c.face} strokeWidth="5" strokeLinecap="round" />
    : <g key="m">
        <clipPath id={clip}><path d={mouthShape} /></clipPath>
        <path d={mouthShape} fill={c.face} stroke={c.face} strokeWidth="3" strokeLinejoin="round" />
        <g clipPath={`url(#${clip})`}>
          {level !== 2 && <rect x="40" y={level === 3 ? 72 : 74} width="40" height={level === 3 ? 7.5 : 6.5} rx="2" fill="#fff" />}
          {level >= 2 && <ellipse cx="60" cy={level === 3 ? 96 : 93} rx={level === 3 ? 10 : 9} ry="6" fill="#ff7b8a" />}
        </g>
      </g>
  return (
    <svg viewBox="0 0 120 130" width={size} height={size * 130 / 120} style={style} aria-hidden="true">
      <defs>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={c.body} /><stop offset="1" stopColor={c.side} /></linearGradient>
        <radialGradient id={`${id}s`} cx="0.35" cy="0.3" r="0.8"><stop offset="0" stopColor={c.stud} /><stop offset="1" stopColor={c.body} /></radialGradient>
      </defs>
      {/* shadow */}
      <ellipse cx="60" cy="122" rx="40" ry="6" fill="#3D1414" opacity="0.18" />
      {/* crown for the top tier */}
      {level >= 3 && <path d="M38 14 L46 26 L60 10 L74 26 L82 14 L80 32 H40 Z" fill="#ffd23f" stroke="#c99a00" strokeWidth="1.5" strokeLinejoin="round" />}
      {/* studs */}
      {[38, 82].map(x => (
        <g key={x}>
          <rect x={x - 13} y="30" width="26" height="12" fill={c.side} />
          <ellipse cx={x} cy="42" rx="13" ry="5" fill={c.side} />
          <ellipse cx={x} cy="30" rx="13" ry="5" fill={`url(#${id}s)`} />
        </g>
      ))}
      {/* body */}
      <rect x="12" y="38" width="96" height="80" rx="12" fill={c.side} />
      <rect x="12" y="36" width="96" height="76" rx="12" fill={`url(#${id}b)`} />
      <rect x="18" y="41" width="84" height="6" rx="3" fill="#fff" opacity="0.35" />
      {/* cheeks */}
      {level >= 1 && <g fill={c.cheek} opacity="0.8"><ellipse cx="29" cy="77" rx="7" ry="4.5" /><ellipse cx="91" cy="77" rx="7" ry="4.5" /></g>}
      {eyes}{mouth}
      {/* sparkles */}
      {level >= 2 && <g fill="#fff"><path d="M8 30 l2 6 6 2 -6 2 -2 6 -2-6 -6-2 6-2z" /><path d="M108 22 l1.6 4.4 4.4 1.6 -4.4 1.6 -1.6 4.4 -1.6-4.4 -4.4-1.6 4.4-1.6z" /></g>}
      {level >= 3 && <g><rect x="100" y="56" width="6" height="6" rx="1" fill="#ffd23f" transform="rotate(20 103 59)" /><rect x="10" y="62" width="5" height="5" rx="1" fill="#7fe0ff" transform="rotate(-25 12 64)" /><circle cx="104" cy="90" r="3" fill="#b9f27c" /></g>}
    </svg>
  )
}

// "What's included": one card per tier, like a poster each
export function TierCards({ rules, current = -1, pointsName = 'points' }) {
  const tiers = rules?.tiers || []
  return (
    <div className="tierc-wrap">
      <div className="tierc-h">What’s included?</div>
      <div className="tierc-row">
        {tiers.map((t, i) => {
          const c = tierLook(i), next = tiers[i + 1]
          const range = next ? `${num(t.min).toLocaleString()}–${(num(next.min) - 1).toLocaleString()} ${pointsName}` : `${num(t.min).toLocaleString()}+ ${pointsName}`
          const word = t.name.toUpperCase()
          return (
            <div key={t.key || i} className={'tierc' + (i === current ? ' on' : '')}>
              <div className="tierc-art" style={{ background: c.bg }}>
                <div className="tierc-word" style={{ color: c.ink, fontSize: `${Math.min(30, 132 / Math.max(4, word.length))}cqw` }}>{word}</div>
                <TierBrick level={i} size={150} style={{ position: 'relative', width: '62%', height: 'auto' }} />
                {i === current && <div className="tierc-you">You’re here</div>}
              </div>
              <div className="tierc-range">{range} · last 12 months</div>
              <div className="tierc-name">{t.name}</div>
              <ul className="tierc-perks">
                {i > 0 && <li><span>✓</span> Everything in {tiers[i - 1].name}</li>}
                {(t.perks || []).map((p, k) => <li key={k}><span>{/voucher/i.test(p) ? '★' : '✓'}</span> {p}</li>)}
              </ul>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export const TIER_CSS = `
  .tierc-wrap{ max-width:min(2200px, 96%); margin:0 auto; padding:40px 40px 0; }
  @media(max-width:880px){ .tierc-wrap{ padding:30px 0 0 22px; } }
  .tierc-h{ font-size:13px; font-weight:900; letter-spacing:1px; text-transform:uppercase; color:#3D1414; margin-bottom:14px; }
  .tierc-row{ display:grid; grid-template-columns:repeat(4, 1fr); gap:10px; }
  @media(max-width:880px){ .tierc-row{ display:flex; overflow-x:auto; scroll-snap-type:x mandatory; padding-right:22px; scrollbar-width:none; } .tierc-row::-webkit-scrollbar{ display:none; } .tierc{ flex:0 0 72%; scroll-snap-align:start; } }
  .tierc-art{ position:relative; aspect-ratio:3/4; display:flex; align-items:center; justify-content:center; overflow:hidden; container-type:inline-size; }
  .tierc-word{ position:absolute; top:5%; left:0; right:0; text-align:center; font-weight:900; line-height:0.85; letter-spacing:-0.04em; transform:scaleY(1.35); transform-origin:top; white-space:nowrap; }
  .tierc-art svg{ margin-top:22%; filter:drop-shadow(0 10px 18px rgba(0,0,0,.18)); transition:transform .25s; }
  .tierc:hover .tierc-art svg{ transform:translateY(-4px) rotate(-3deg); }
  .tierc.on .tierc-art{ outline:3px solid #3D1414; outline-offset:-3px; }
  .tierc-you{ position:absolute; top:10px; right:10px; background:#3D1414; color:#fff; font-size:10px; font-weight:800; letter-spacing:.8px; text-transform:uppercase; padding:5px 9px; border-radius:99px; }
  .tierc-range{ font-size:11px; color:#9B6F6C; margin-top:10px; }
  .tierc-name{ font-size:14px; font-weight:800; color:#3D1414; margin:2px 0 6px; }
  .tierc-perks{ list-style:none; margin:0; padding:0; font-size:12.5px; color:#6B3A3A; line-height:1.55; }
  .tierc-perks li{ display:flex; gap:6px; }
  .tierc-perks span{ width:12px; flex:none; color:#3D1414; }
`
