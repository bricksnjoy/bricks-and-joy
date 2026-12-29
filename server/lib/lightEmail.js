// The look of the emails customers get about orders, accounts and the club:
// deep rose on cream, the logo on top, one headline. (The thank-you and the
// birthday have their own dark look: lib/emailLayout.js.)
//
// Tables and inline styles, the only layout every mail app agrees on.

const { SITE, esc } = require('./emailLayout')

const FONT = "Poppins,'Helvetica Neue',Helvetica,Arial,sans-serif"
const C = { INK: '#3D1414', ROSE: '#A94A4A', DEEP: '#7E3434', SOFT: '#5f4540', MUTE: '#80635c', LINE: '#f0e6da' }
const TABLE = 'role="presentation" width="100%" cellpadding="0" cellspacing="0"'

// Rows for under the headline
const row = (inner, top = 22) => `<tr><td style="padding:${top}px 0 0">${inner}</td></tr>`
const para = (html, { small = false } = {}) =>
  row(`<div style="font-size:${small ? 14 : 16}px;line-height:1.65;color:${small ? C.MUTE : C.SOFT}">${html}</div>`, small ? 22 : 14)
const button = (href, label) => row(`<table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="${C.ROSE}" style="background:${C.ROSE};border-radius:999px"><a href="${esc(href)}" style="display:block;padding:15px 30px;font-family:${FONT};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none">${esc(label)}</a></td></tr></table>`)
const link = (href, label) => `<a href="${esc(href)}" style="color:${C.DEEP};font-weight:600;text-decoration:underline">${esc(label)}</a>`
// A code to read or copy, big, on its own card
const codeCard = (label, code, note = '') => row(`<table ${TABLE}><tr><td align="center" bgcolor="#ffffff" style="background:#ffffff;border-radius:20px;padding:26px 16px 28px">
<div style="font-size:14px;color:${C.MUTE}">${esc(label)}</div>
<div class="code" style="padding:6px 0 0;font-size:34px;line-height:1.25;font-weight:800;letter-spacing:4px;color:${C.INK};white-space:nowrap">${esc(code)}</div>
${note ? `<div style="padding:8px 0 0;font-size:14px;color:${C.MUTE}">${esc(note)}</div>` : ''}</td></tr></table>`, 26)

function contacts(biz) {
  const a = 'style="color:' + C.DEEP + ';font-weight:600;white-space:nowrap;text-decoration:underline"'
  return [
    biz.phone && `<a href="tel:${esc(String(biz.phone).replace(/[^\d+]/g, ''))}" ${a}>${esc(biz.phone)}</a>`,
    biz.email && `<a href="mailto:${esc(biz.email)}" ${a}>${esc(biz.email)}</a>`,
  ].filter(Boolean).join(' or ')
}

// title and preheader are plain text; body and after are rows of HTML. face is
// one of public/faces: the heart, with the look that fits the message.
function page({ title, face = 'happy', preheader = '', body = '', after = '', help = 'Need help?', biz = {} }) {
  const name = biz.name || "Brick's & Joy"
  const contact = contacts(biz)
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(title)}</title>
<style>@media(max-width:480px){.px{padding-left:20px!important;padding-right:20px!important}.hx{font-size:29px!important}.code{font-size:27px!important;letter-spacing:3px!important}}</style></head>
<body style="margin:0;padding:0;background:#FAF6EE">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</div>
<table ${TABLE} bgcolor="#FAF6EE" style="background:#FAF6EE;font-family:${FONT}"><tr><td align="center">
<table ${TABLE} style="max-width:560px">
<tr><td class="px" style="padding:32px 28px 26px"><table ${TABLE}><tr><td valign="middle"><a href="${SITE()}"><img src="${SITE()}/logo-full.png?v=2" alt="${esc(name)}" width="116" style="display:block;width:116px;height:auto;border:0"></a></td><td valign="middle" align="right"><img src="${SITE()}/faces/${face}.png" alt="" width="68" style="display:block;width:68px;height:auto;border:0"></td></tr></table></td></tr>
<tr><td class="px" style="padding:0 28px"><table ${TABLE}>
<tr><td class="hx" style="font-size:34px;line-height:1.15;font-weight:800;letter-spacing:-.8px;color:${C.DEEP}">${esc(title)}</td></tr>
${body}
</table></td></tr>
${after}
<tr><td class="px" style="padding:28px 28px 40px;font-size:14px;line-height:1.7;color:${C.MUTE}">${esc(help)} ${contact ? `Contact us at ${contact}` : 'Reply to this email'}.<br>${esc(name)}${biz.reg_no ? ` &middot; Reg. ${esc(biz.reg_no)}` : ''} &middot; Maldives</td></tr>
</table></td></tr></table></body></html>`
}

// What staff type in Message Center: their subject as the headline, their words
// as they typed them, and web addresses made into links.
function letter({ subject, text, biz }) {
  const words = String(text || '').trim().split(/(https?:\/\/[^\s<>"]*[^\s<>".,!?;:)])/g)
    .map((s, i) => (i % 2 ? link(s, s.replace(/^https?:\/\/(www\.)?/, '')) : esc(s).replace(/\r?\n/g, '<br>'))).join('')
  return page({ title: subject, preheader: String(text || '').slice(0, 120), body: para(words) + button(SITE(), 'Visit the shop'), help: 'Questions?', biz })
}

module.exports = { page, letter, para, button, link, codeCard, FONT, C, TABLE }
