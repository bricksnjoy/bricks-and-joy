// Draws the email hero pictures (public/email/*.jpg): node scripts/email-art/render.js,
// then save each PNG as JPEG (quality 86). Gmail shows no SVG, so emails need pictures.
const { chromium } = require('playwright')
const { brick } = require('./brick')
const g = (x, y, s, inner, rot = 0) => `<g transform="translate(${x} ${y}) rotate(${rot} 60 65) scale(${s})">${inner}</g>`
// confetti: little bricks and dots, fixed positions so the art is stable
function confetti(w, h, n, seed) {
  let s = seed; const r = () => (s = (s * 9301 + 49297) % 233280) / 233280
  const cols = ['#ffd23f', '#ef5f9f', '#5d8dff', '#35b98d', '#ff8a3d', '#ffffff']
  let out = ''
  for (let i = 0; i < n; i++) {
    const x = r() * w, y = r() * h, c = cols[Math.floor(r() * cols.length)], rot = Math.floor(r() * 180)
    out += r() < 0.6 ? `<rect x="${x}" y="${y}" width="${10 + r() * 10}" height="${6 + r() * 5}" rx="2" fill="${c}" transform="rotate(${rot} ${x} ${y})" opacity=".9"/>`
                     : `<circle cx="${x}" cy="${y}" r="${3 + r() * 4}" fill="${c}" opacity=".9"/>`
  }
  return out
}
// a balloon made like a brick stud: round, shiny, on a string
const balloon = (x, y, c, sh) => `<path d="M${x} ${y + 70} q -10 40 6 80 q 12 30 -4 70" stroke="#ffffff" stroke-opacity=".55" stroke-width="2" fill="none"/>
  <ellipse cx="${x}" cy="${y}" rx="52" ry="62" fill="${c}"/><path d="M${x - 8} ${y + 60} l8 14 l8 -14z" fill="${c}"/>
  <ellipse cx="${x - 18}" cy="${y - 24}" rx="12" ry="18" fill="#fff" opacity=".35" transform="rotate(-25 ${x - 18} ${y - 24})"/>
  <ellipse cx="${x}" cy="${y}" rx="52" ry="62" fill="none" stroke="${sh}" stroke-width="0" />`
// cake: three stacked bricks with candles
function cake(x, y) {
  const layer = (yy, w, c, d) => `<rect x="${x - w / 2}" y="${yy + 8}" width="${w}" height="60" rx="10" fill="${d}"/><rect x="${x - w / 2}" y="${yy}" width="${w}" height="58" rx="10" fill="${c}"/>
    ${Array.from({ length: Math.round(w / 56) }, (_, i) => { const sx = x - w / 2 + 28 + i * (w - 56) / Math.max(1, Math.round(w / 56) - 1); return `<rect x="${sx - 15}" y="${yy - 12}" width="30" height="14" fill="${d}"/><ellipse cx="${sx}" cy="${yy - 12}" rx="15" ry="6" fill="${c}"/>` }).join('')}`
  const candle = (cx, c) => `<rect x="${cx - 6}" y="${y - 84}" width="12" height="48" rx="3" fill="${c}"/><path d="M${cx} ${y - 112} q 10 12 0 24 q -10 -12 0 -24z" fill="#ffb627"/><path d="M${cx} ${y - 102} q 4 6 0 12 q -4 -6 0 -12z" fill="#fff6c8"/>`
  return `<ellipse cx="${x}" cy="${y + 190}" rx="150" ry="14" fill="#000" opacity=".25"/>
    ${layer(y + 120, 280, '#5d8dff', '#3a63d8')}${layer(y + 50, 220, '#ef5f9f', '#bb3a77')}${layer(y - 20, 160, '#ffc23d', '#e0960c')}
    ${candle(x - 40, '#35b98d')}${candle(x, '#ffffff')}${candle(x + 40, '#5d8dff')}`
}
function birthday() {
  const W = 1080, H = 700
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs><radialGradient id="bg" cx=".5" cy=".55" r=".75"><stop offset="0" stop-color="#3550d6"/><stop offset="1" stop-color="#14206b"/></radialGradient></defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  ${confetti(W, H, 70, 7)}
  ${balloon(110, 170, '#ef5f9f')}${balloon(225, 120, '#ffd23f')}${balloon(960, 150, '#35b98d')}${balloon(860, 210, '#ff8a3d')}
  ${cake(330, 360)}
  ${g(560, 210, 3.3, brick(3, 3, 'a', { hat: true }), 6)}
  ${g(820, 400, 2.0, brick(2, 2, 'b', { hat: true }), -8)}
  </svg>`
}
function thanks() {
  const W = 1080, H = 560
  // an open parcel with a brick popping out, friends either side
  const box = `<g transform="translate(540 300)">
    <ellipse cx="0" cy="210" rx="250" ry="18" fill="#000" opacity=".3"/>
    <path d="M-200 40 L200 40 L200 200 Q200 214 186 214 L-186 214 Q-200 214 -200 200Z" fill="#c98a4b"/>
    <path d="M-200 40 L200 40 L200 70 L-200 70Z" fill="#a86d34"/>
    <rect x="-28" y="40" width="56" height="174" fill="#ffd23f"/>
    <path d="M-200 40 L-262 -10 L-150 -10 L-90 40Z" fill="#dba062"/><path d="M200 40 L262 -10 L150 -10 L90 40Z" fill="#dba062"/>
  </g>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs><radialGradient id="bg" cx=".5" cy=".6" r=".75"><stop offset="0" stop-color="#ffcf5a"/><stop offset="1" stop-color="#f29a1d"/></radialGradient></defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  ${confetti(W, H, 45, 3)}
  ${g(370, 40, 2.6, brick(3, 3, 'a', { crown: true }), -4)}
  ${box}
  ${g(90, 250, 2.0, brick(1, 1, 'b'), -10)}
  ${g(800, 250, 2.0, brick(2, 2, 'c'), 10)}
  </svg>`
}
;(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ deviceScaleFactor: 1 })
  for (const [name, svg, w, h] of [['birthday', birthday(), 1080, 700], ['thanks', thanks(), 1080, 560]]) {
    await p.setViewportSize({ width: w, height: h })
    await p.setContent(`<html><body style="margin:0">${svg}</body></html>`)
    await p.screenshot({ path: require('path').join(__dirname, `${name}.png`) })
  }
  await b.close()
})()
