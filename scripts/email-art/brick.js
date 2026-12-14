// Plain-SVG copy of src/shop/tiers.js TierBrick (for email art only)
const LOOKS = [
  { body: '#fbfaf7', side: '#d9d6cf', stud: '#ffffff', face: '#2a2a2a', cheek: '#f3c9c0' },
  { body: '#35b98d', side: '#1f8a66', stud: '#5fd3aa', face: '#0d2b23', cheek: '#7fe0bd' },
  { body: '#5d8dff', side: '#3a63d8', stud: '#8fb0ff', face: '#14205e', cheek: '#ffb3c7' },
  { body: '#ef5f9f', side: '#bb3a77', stud: '#ff8fc0', face: '#3a0f25', cheek: '#ffd0e4' },
  { body: '#ffc23d', side: '#e0960c', stud: '#ffe08a', face: '#3a2500', cheek: '#ff9f7a' },
]
function brick(level, look, id, { hat = false, crown = false } = {}) {
  const c = LOOKS[look]
  const eyes = [
    `<g fill="${c.face}"><circle cx="44" cy="64" r="5.5"/><circle cx="76" cy="64" r="5.5"/><circle cx="45.8" cy="62.2" r="1.7" fill="#fff"/><circle cx="77.8" cy="62.2" r="1.7" fill="#fff"/></g>`,
    `<g><circle cx="44" cy="63" r="6.5" fill="${c.face}"/><circle cx="76" cy="63" r="6.5" fill="${c.face}"/><circle cx="46.2" cy="60.8" r="2.2" fill="#fff"/><circle cx="78.2" cy="60.8" r="2.2" fill="#fff"/></g>`,
    `<g fill="none" stroke="${c.face}" stroke-width="5" stroke-linecap="round"><path d="M37 66 Q44 57 51 66"/><path d="M69 66 Q76 57 83 66"/></g>`,
    `<g fill="#ffd23f" stroke="${c.face}" stroke-width="1.6" stroke-linejoin="round"><path d="M44 55 l2.8 5.9 6.4 .7 -4.8 4.3 1.4 6.3 -5.8-3.3 -5.8 3.3 1.4-6.3 -4.8-4.3 6.4-.7z"/><path d="M76 55 l2.8 5.9 6.4 .7 -4.8 4.3 1.4 6.3 -5.8-3.3 -5.8 3.3 1.4-6.3 -4.8-4.3 6.4-.7z"/></g>`,
  ][level]
  const open = (w, top, depth) => { const l = 60 - w, r = 60 + w, bot = top + depth
    return `M${l} ${top} Q60 ${top + 2.5} ${r} ${top} C${r} ${bot - depth * 0.2} ${60 + w * 0.55} ${bot} 60 ${bot} C${60 - w * 0.55} ${bot} ${l} ${bot - depth * 0.2} ${l} ${top}Z` }
  const ms = [null, open(14, 76, 15), open(15, 75, 18), open(17, 74, 21)][level]
  const mouth = level === 0 ? `<path d="M48 78 Q60 88 72 78" fill="none" stroke="${c.face}" stroke-width="5" stroke-linecap="round"/>`
    : `<clipPath id="${id}m"><path d="${ms}"/></clipPath><path d="${ms}" fill="${c.face}" stroke="${c.face}" stroke-width="3" stroke-linejoin="round"/>
       <g clip-path="url(#${id}m)">${level !== 2 ? `<rect x="40" y="${level === 3 ? 72 : 74}" width="40" height="${level === 3 ? 7.5 : 6.5}" rx="2" fill="#fff"/>` : ''}${level >= 2 ? `<ellipse cx="60" cy="${level === 3 ? 96 : 93}" rx="${level === 3 ? 10 : 9}" ry="6" fill="#ff7b8a"/>` : ''}</g>`
  return `<defs><linearGradient id="${id}b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.body}"/><stop offset="1" stop-color="${c.side}"/></linearGradient>
    <radialGradient id="${id}s" cx="0.35" cy="0.3" r="0.8"><stop offset="0" stop-color="${c.stud}"/><stop offset="1" stop-color="${c.body}"/></radialGradient></defs>
    <ellipse cx="60" cy="122" rx="40" ry="6" fill="#000" opacity="0.25"/>
    ${[38, 82].map(x => `<rect x="${x - 13}" y="30" width="26" height="12" fill="${c.side}"/><ellipse cx="${x}" cy="42" rx="13" ry="5" fill="${c.side}"/><ellipse cx="${x}" cy="30" rx="13" ry="5" fill="url(#${id}s)"/>`).join('')}
    <rect x="12" y="38" width="96" height="80" rx="12" fill="${c.side}"/><rect x="12" y="36" width="96" height="76" rx="12" fill="url(#${id}b)"/>
    <rect x="18" y="41" width="84" height="6" rx="3" fill="#fff" opacity="0.35"/>
    ${level >= 1 ? `<g fill="${c.cheek}" opacity="0.8"><ellipse cx="29" cy="77" rx="7" ry="4.5"/><ellipse cx="91" cy="77" rx="7" ry="4.5"/></g>` : ''}
    ${eyes}${mouth}
    ${hat ? `<g transform="rotate(-12 60 30)"><path d="M44 28 L60 -14 L76 28 Z" fill="#ffd23f"/><path d="M50 12 L70 12 L73 20 L47 20Z" fill="#ef5f9f"/><path d="M55 -1 L65 -1 L67 5 L53 5Z" fill="#35b98d"/><circle cx="60" cy="-16" r="6" fill="#fff"/><ellipse cx="60" cy="28" rx="18" ry="4" fill="#e0a800"/></g>` : ''}
    ${crown ? `<path d="M38 14 L46 26 L60 10 L74 26 L82 14 L80 32 H40 Z" fill="#ffd23f" stroke="#c99a00" stroke-width="1.5" stroke-linejoin="round"/>` : ''}`
}
module.exports = { brick }
