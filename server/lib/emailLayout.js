// The look shared by the designed emails (thank-you, birthday).
//
// Dark on purpose: Gmail's dark mode repaints light emails and washes out
// coloured cards and text, but leaves a dark email alone. Everything is tables
// and inline styles, the only layout every mail app agrees on, and pictures
// are JPEG/PNG (Gmail shows no SVG).

const SITE = () => (process.env.PUBLIC_SITE_URL || 'https://bricksandjoy.com').replace(/\/+$/, '')
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const first = name => String(name || '').trim().split(/\s+/)[0] || 'there'
// The background-removed picture of a toy, made by scripts/make-cutouts.py
let CUTS = {}
try { CUTS = require('./emailCutouts.json') } catch { /* none made yet */ }
const cutout = u => CUTS[String(u || '')] ? SITE() + CUTS[String(u || '')] : ''

// A picture an email client can load: ours over https, never a data: URL
const pic = u => {
  const s = String(u || '')
  if (/^https?:\/\//i.test(s)) return s
  if (s.startsWith('/')) return SITE() + s
  return ''
}

const INK = '#0b0b0b'     // page
const CARD = '#161616'    // panels
const LINE = '#2a2a2a'
const MUTED = '#d6d6d6'   // body text: light enough to read easily on black
const SUN = '#FFB627'     // our yellow
const FONT = "'Helvetica Neue',Helvetica,Arial,sans-serif"

// A full-width button: solid (yellow) or outline (white)
const button = (href, label, { outline = false } = {}) => `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="${outline ? `border:2px solid #fff` : `background:${SUN}`};border-radius:999px">
    <a href="${esc(href)}" style="display:block;padding:15px 20px;font-family:${FONT};font-size:14px;font-weight:800;letter-spacing:1.5px;color:${outline ? '#fff' : INK};text-decoration:none;text-transform:uppercase">${esc(label)}</a>
  </td></tr></table>`

// Product tiles, up to three across. A toy with a background-removed picture
// stands on a soft spotlight; one without keeps its photo on a white card.
function tiles(items) {
  const list = items.slice(0, 3)
  if (!list.length) return ''
  const w = Math.floor(100 / list.length)
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${list.map(t => {
    const cut = cutout(t.photo), photo = cut || pic(t.photo)
    return `
    <td valign="top" width="${w}%" style="padding:0 5px">
      <a href="${esc(t.href || SITE() + '/products')}" style="text-decoration:none;color:#fff">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" valign="middle" height="130" bgcolor="${cut ? '#1d1d1d' : '#ffffff'}" style="background:${cut ? 'radial-gradient(circle at 50% 45%,#3a3a3a,#1d1d1d 70%)' : '#ffffff'};background-color:${cut ? '#1d1d1d' : '#ffffff'};border-radius:16px;padding:12px;height:130px">
          ${photo ? `<img src="${esc(photo)}" alt="${esc(t.name)}" style="display:block;margin:0 auto;width:auto;height:auto;max-width:100%;max-height:130px;border:0">` : ''}
        </td></tr></table>
        <div style="font-family:${FONT};font-size:14px;font-weight:700;color:#ffffff;line-height:1.35;padding-top:10px">${esc(t.name)}</div>
        ${t.price ? `<div style="font-family:${FONT};font-size:14px;color:${SUN};font-weight:700;padding-top:3px">${esc(t.price)}</div>` : ''}
      </a>
    </td>`
  }).join('')}</tr></table>`
}

// The page: hidden preview line, logo, the body rows, the footer
function shell({ title, preheader, body, footer, biz = {} }) {
  const site = SITE()
  const shopName = biz.name || 'Bricks & Joy'
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark light"><meta name="supported-color-schemes" content="dark light">
<title>${esc(title)}</title>
<style>:root{color-scheme:dark light;supported-color-schemes:dark light}body{margin:0!important;padding:0!important}a{color:inherit}
@media(max-width:480px){.px{padding-left:18px!important;padding-right:18px!important}.hx{font-size:38px!important}}</style>
</head>
<body style="margin:0;padding:0;background:${INK}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${INK}">${esc(preheader)}&#8202;&#847;&zwnj;&nbsp;&#8202;&#847;&zwnj;&nbsp;&#8202;&#847;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${INK}" style="background:${INK}"><tr><td align="center" style="padding:0 0 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
  <tr><td align="center" style="padding:26px 24px 20px"><a href="${site}" style="display:inline-block;background:#A94A4A;border-radius:14px;padding:16px 22px"><img src="${site}/logo-full.png" alt="${esc(shopName)}" width="120" style="display:block;width:120px;height:auto;border:0"></a></td></tr>
  ${body}
  <tr><td class="px" style="padding:34px 32px 8px"><div style="height:1px;background:${LINE};line-height:1px;font-size:1px">&nbsp;</div></td></tr>
  <tr><td align="center" style="padding:10px 24px 4px">
    <a href="${site}/new-arrivals" style="font-family:${FONT};font-size:12px;font-weight:700;letter-spacing:1px;color:#fff;text-decoration:none;padding:0 9px">NEW IN</a>
    <a href="${site}/products" style="font-family:${FONT};font-size:12px;font-weight:700;letter-spacing:1px;color:#fff;text-decoration:none;padding:0 9px">ALL TOYS</a>
    <a href="${site}/account" style="font-family:${FONT};font-size:12px;font-weight:700;letter-spacing:1px;color:#fff;text-decoration:none;padding:0 9px">MY ACCOUNT</a>
  </td></tr>
  <tr><td class="px" align="center" style="padding:18px 32px 34px;font-family:${FONT};font-size:13px;line-height:1.7;color:#a8a8a8">
    ${footer ? `${footer}<br>` : ''}${esc(shopName)}${biz.reg_no ? ` · Reg. ${esc(biz.reg_no)}` : ''} · Maldives
  </td></tr>
</table></td></tr></table></body></html>`
}

module.exports = { SITE, esc, first, pic, cutout, button, tiles, shell, C: { INK, CARD, LINE, MUTED, SUN, FONT } }
