// What a shopper is told about their order, by email and by SMS.
//
// Four moments:
//   placed     the order went in (cash or transfer upon delivery, or a bank
//              transfer waiting for review)
//   resend     staff could not accept the slip; here is a link for a new one
//   received   the new slip arrived
//   confirmed  staff checked the transfer and the payment is confirmed
//
// Everything a shopper typed is escaped before it goes into the HTML.
// Sending never throws and never holds up the order: a missing key or a
// gateway that is down is logged and the shopper still sees their page.

const { sendEmail } = require('./mail')
const { sendSms } = require('./sms')
const { pic } = require('./emailLayout')

const SITE = () => (process.env.PUBLIC_SITE_URL || 'https://bricksandjoy.com').replace(/\/+$/, '')

// The account shoppers pay into: the same one the checkout shows (src/shop/core.js)
const BANK = { name: 'BRICKS & JOY', account: '7770000257209' }

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const round2 = n => Math.round(n * 100) / 100
const money = n => `MVR ${round2(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const prettyDate = d => {
  const t = d ? new Date(d + (String(d).length === 10 ? 'T12:00:00' : '')) : new Date()
  return t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Indian/Maldives' })
}
const first = name => String(name || '').trim().split(/\s+/)[0] || 'there'

const COPY = {
  placed_bank: {
    subject: o => `Order ${o.invoice} — payment under review`,
    title: "We're checking your payment.",
    tone: '#3D1414', toneBg: '#FFE16B', status: 'Payment under review',
    lead: o => `Thank you, ${first(o.name)}! We've received your order and your transfer slip. Our team will check the payment and confirm your order within 24 hours.`,
    sms: o => `Brick's & Joy: thank you! Order ${o.invoice} (${money(o.total)}) is received. We're checking your transfer slip and will confirm shortly.`,
  },
  placed_cash: {
    subject: o => `Order ${o.invoice} — received`,
    title: 'Your order is in.',
    tone: '#1c6b3a', toneBg: '#e6f4ea', status: 'Order received',
    lead: o => `Thank you, ${first(o.name)}! We've received your order. Please have ${money(o.total)} ready in cash for the delivery — we'll confirm the delivery time with you shortly.`,
    sms: o => `Brick's & Joy: thank you! Order ${o.invoice} is received. Please have ${money(o.total)} ready in cash for delivery. We'll confirm shortly.`,
  },
  placed_transfer_later: {
    subject: o => `Order ${o.invoice} — received`,
    title: 'Your order is in.',
    tone: '#1c6b3a', toneBg: '#e6f4ea', status: 'Order received',
    lead: o => `Thank you, ${first(o.name)}! We've received your order. There's nothing to pay now. When it arrives, please transfer ${money(o.total)} to the account below and show the slip to the delivery team. We'll confirm the delivery time with you shortly.`,
    account: true,
    sms: o => `Brick's & Joy: thank you! Order ${o.invoice} is received. Please transfer ${money(o.total)} to BML ${BANK.account} (${BANK.name}) when it arrives. We'll confirm shortly.`,
  },
  resend: {
    subject: o => `Order ${o.invoice} — please send your transfer slip again`,
    title: 'We need a new transfer slip.',
    tone: '#8a1f1f', toneBg: '#fbdcd8', status: 'New slip needed',
    lead: o => `Hi ${first(o.name)}, we couldn't confirm the payment for your order from the slip you sent. Please upload a clear slip for ${money(o.total)} using the button below.`,
    sms: o => `Brick's & Joy: we couldn't confirm the transfer for order ${o.invoice}${o.reason ? ` (${o.reason})` : ''}. Please upload your slip again: ${o.link}`,
  },
  more: {
    subject: o => `Order ${o.invoice} — one more transfer slip needed`,
    title: 'We need one more slip.',
    tone: '#8a1f1f', toneBg: '#fbdcd8', status: 'Another slip needed',
    lead: o => `Hi ${first(o.name)}, the transfer we've seen doesn't cover the full ${money(o.total)} for your order. Please upload one more slip for the rest using the button below — the slips you already sent are kept.`,
    sms: o => `Brick's & Joy: the transfer for order ${o.invoice}${o.reason ? ` (${o.reason})` : ''} doesn't cover the full amount. Please upload one more slip: ${o.link}`,
  },
  cancelled: {
    subject: o => `Order ${o.invoice} — cancelled`,
    title: 'Your order was cancelled.',
    tone: '#5f4540', toneBg: '#f0e6da', status: 'Cancelled',
    lead: o => `Hi ${first(o.name)}, we couldn't confirm the payment for your order within 24 hours, so it has been cancelled and the toys have gone back on the shelf. If you have already paid, please message us on WhatsApp with your transfer slip and we'll sort it out straight away.`,
    sms: o => `Brick's & Joy: order ${o.invoice} was cancelled because we couldn't confirm the payment within 24 hours. Already paid? Message us on WhatsApp with your slip and we'll fix it.`,
  },
  received: {
    subject: o => `Order ${o.invoice} — new slip received`,
    title: 'We got your new slip.',
    tone: '#3D1414', toneBg: '#FFE16B', status: 'Payment under review',
    lead: o => `Thanks, ${first(o.name)}! We've got your new transfer slip and will check it shortly.`,
    sms: o => `Brick's & Joy: thanks, we've got your new slip for order ${o.invoice} and will check it shortly.`,
  },
  confirmed: {
    subject: o => `Order ${o.invoice} — payment confirmed`,
    title: 'Your payment is confirmed.',
    tone: '#1c6b3a', toneBg: '#e6f4ea', status: 'Paid',
    lead: o => `Good news, ${first(o.name)}! We've confirmed your payment of ${money(o.total)}. We're getting your order ready and will be in touch about delivery.`,
    sms: o => `Brick's & Joy: payment for order ${o.invoice} (${money(o.total)}) is confirmed. We'll be in touch about delivery. Thank you!`,
  },
}

// A toy's picture as a mail app can load it: over https, and our own ones small
const thumb = u => {
  const p = pic(u)
  return /\/api\/storage\/uploads\/[^?/]+$/.test(p) ? `${p}?w=320` : p
}

// Tables and inline styles, the only layout every mail app agrees on. Colours
// are the brand's: deep rose on cream, with the order on a white card.
const FONT = "Poppins,'Helvetica Neue',Helvetica,Arial,sans-serif"
const INK = '#3D1414', ROSE = '#A94A4A', DEEP = '#7E3434', SOFT = '#5f4540', MUTE = '#80635c', LINE = '#f0e6da'

function html(kind, o, biz) {
  const c = COPY[kind]
  const table = 'role="presentation" width="100%" cellpadding="0" cellspacing="0"'
  const lines = o.lines || []
  const toys = lines.map(l => {
    const src = thumb(l.photo)
    return `<tr>
<td width="64" style="width:64px;padding:0 0 14px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" valign="middle" width="64" height="64" bgcolor="#FAF6EE" style="width:64px;height:64px;background:#FAF6EE;border-radius:12px">${src ? `<img src="${esc(src)}" alt="" width="52" style="display:block;width:52px;height:auto;max-height:52px;border:0">` : '&nbsp;'}</td></tr></table></td>
<td valign="middle" style="padding:0 12px 14px 14px;font-size:15px;line-height:1.4;font-weight:600;color:${INK}">${esc(l.name)}<br><span style="font-size:13px;font-weight:400;color:${MUTE}">Qty ${Number(l.qty) || 1}</span></td>
<td valign="middle" align="right" style="padding:0 0 14px;font-size:14px;font-weight:600;color:${INK};white-space:nowrap">${money(l.line ?? l.price * l.qty)}</td></tr>`
  }).join('')
  const sum = (k, v) => `<tr><td style="padding:4px 0;font-size:14px;color:${SOFT}">${k}</td><td align="right" style="padding:4px 0;font-size:14px;color:${SOFT};white-space:nowrap">${v}</td></tr>`
  const fact = (k, v) => `<td valign="top" width="50%" style="padding:16px 12px 0 0;font-size:14px;line-height:1.5;font-weight:600;color:${INK}"><span style="font-size:13px;font-weight:400;color:${MUTE}">${k}</span><br>${v}</td>`
  const facts = [
    o.delivery && fact('Delivery', esc(o.delivery)),
    o.method && fact('Payment', esc(o.method)),
  ].filter(Boolean).join('')
  const askSlip = kind === 'resend' || kind === 'more'
  const reason = askSlip && o.reason
    ? `<tr><td style="padding:22px 0 0"><table ${table}><tr><td bgcolor="#fbdcd8" style="background:#fbdcd8;border-radius:14px;padding:14px 18px;font-size:14px;line-height:1.55;color:#8a1f1f"><b>Reason:</b> ${esc(o.reason)}</td></tr></table></td></tr>`
    : ''
  const button = askSlip && o.link
    ? `<tr><td style="padding:22px 0 0"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="${ROSE}" style="background:${ROSE};border-radius:999px"><a href="${esc(o.link)}" style="display:block;padding:15px 30px;font-family:${FONT};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none">Upload transfer slip</a></td></tr></table></td></tr>`
    : ''
  const account = c.account || askSlip
    ? `<tr><td style="padding:22px 0 0"><table ${table}><tr><td bgcolor="#FFF1DA" style="background:#FFF1DA;border-radius:14px;padding:16px 20px;font-size:13px;line-height:1.5;color:${DEEP}">BML &middot; ${esc(BANK.name)}<br><b style="font-size:21px;letter-spacing:.3px;color:${INK}">${BANK.account}</b></td></tr></table></td></tr>`
    : ''
  const link = 'style="color:' + DEEP + ';font-weight:600;white-space:nowrap;text-decoration:underline"'
  const contact = [
    biz.phone && `<a href="tel:${esc(String(biz.phone).replace(/[^\d+]/g, ''))}" ${link}>${esc(biz.phone)}</a>`,
    biz.email && `<a href="mailto:${esc(biz.email)}" ${link}>${esc(biz.email)}</a>`,
  ].filter(Boolean).join(' or ')

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(c.title)}</title>
<style>@media(max-width:480px){.px{padding-left:20px!important;padding-right:20px!important}.hx{font-size:29px!important}}</style></head>
<body style="margin:0;padding:0;background:#FAF6EE">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(o.invoice)} &middot; ${money(o.total)}</div>
<table ${table} bgcolor="#FAF6EE" style="background:#FAF6EE;font-family:${FONT}"><tr><td align="center">
<table ${table} style="max-width:560px">
<tr><td class="px" style="padding:32px 28px 26px"><a href="${SITE()}"><img src="${SITE()}/logo-full.png?v=2" alt="${esc(biz.name)}" width="116" style="display:block;width:116px;height:auto;border:0"></a></td></tr>
<tr><td class="px" style="padding:0 28px"><table ${table}>
<tr><td class="hx" style="font-size:34px;line-height:1.15;font-weight:800;letter-spacing:-.8px;color:${DEEP}">${c.title}</td></tr>
<tr><td style="padding:14px 0 0;font-size:16px;line-height:1.65;color:${SOFT}">${esc(c.lead(o))}</td></tr>
${reason}${button}${account}
</table></td></tr>
<tr><td class="px" style="padding:28px 28px 0"><table ${table}><tr><td class="px" bgcolor="#ffffff" style="background:#ffffff;border-radius:20px;padding:24px 26px 26px">
<table ${table}><tr>
<td style="padding:0 0 20px;font-size:18px;line-height:1.4;font-weight:700;color:${INK}"><span style="font-size:13px;font-weight:400;color:${MUTE}">Order number</span><br>${esc(o.invoice)}</td>
<td align="right" style="padding:0 0 20px"><span style="display:inline-block;padding:6px 12px;border-radius:999px;background:${c.toneBg};color:${c.tone};font-size:12px;font-weight:700">${c.status}</span></td></tr></table>
${toys ? `<table ${table}>${toys}</table>` : ''}
<table ${table} style="border-top:1px solid ${LINE}"><tr><td colspan="2" height="10" style="height:10px;line-height:10px;font-size:1px">&nbsp;</td></tr>
${Number(o.discount) > 0 ? sum('Discount', `&minus;${money(o.discount)}`) : ''}
${o.delivery ? sum('Delivery', 'Free') : ''}
<tr><td style="padding:6px 0 16px;font-size:16px;font-weight:700;color:${INK}">Total</td><td align="right" style="padding:6px 0 16px;font-size:23px;font-weight:800;letter-spacing:-.4px;color:${DEEP};white-space:nowrap">${money(o.total)}</td></tr></table>
<table ${table} style="border-top:1px solid ${LINE}"><tr>${facts}</tr>
${o.date ? `<tr><td colspan="2" style="padding:16px 0 0;font-size:13px;color:${MUTE}">Ordered on ${prettyDate(o.date)}</td></tr>` : ''}</table>
</td></tr></table></td></tr>
<tr><td class="px" style="padding:28px 28px 40px;font-size:14px;line-height:1.7;color:${MUTE}">Need help with this order? ${contact ? `Contact us at ${contact}` : 'Reply to this email'}.<br>${esc(biz.name)}${biz.reg_no ? ` &middot; Reg. ${esc(biz.reg_no)}` : ''} &middot; Maldives</td></tr>
</table></td></tr></table></body></html>`
}

function text(kind, o, biz) {
  const c = COPY[kind]
  return [
    c.title, '', c.lead(o), '',
    (kind === 'resend' || kind === 'more') && o.reason ? `Reason: ${o.reason}\n` : '',
    (kind === 'resend' || kind === 'more') && o.link ? `Upload your slip: ${o.link}\n` : '',
    `Order number: ${o.invoice}`,
    `Amount: ${money(o.total)}`,
    o.method ? `Payment method: ${o.method}` : '',
    o.date ? `Date: ${prettyDate(o.date)}` : '',
    c.account ? `Pay to: BML ${BANK.account} (${BANK.name})` : '',
    o.delivery ? `Delivery: ${o.delivery}` : '',
    '',
    ...(o.lines || []).map(l => `${l.name} × ${l.qty} — ${money(l.line ?? l.price * l.qty)}`),
    Number(o.discount) > 0 ? `Discount: −${money(o.discount)}` : '',
    '',
    `${biz.name}${biz.phone ? ` · ${biz.phone}` : ''}${biz.email ? ` · ${biz.email}` : ''}`,
  ].filter(x => x !== '').join('\n')
}

/**
 * Tell the shopper: by email when we have an address, otherwise by SMS.
 * @returns {Promise<{email: object|null, sms: object|null}>}
 */
async function notifyShopper(kind, o, business = {}) {
  const c = COPY[kind]
  if (!c) return { email: null, sms: null }
  const biz = { name: "Brick's & Joy", ...business }
  // Email first. SMS only when there is no email address — or the email
  // could not be sent, so the shopper is never left hearing nothing.
  let email = null, sms = null
  if (o.email) {
    email = await sendEmail({ to: o.email, subject: c.subject(o), html: html(kind, o, biz), text: text(kind, o, biz), replyTo: biz.email || undefined })
      .catch(e => ({ ok: false, error: String(e) }))
  }
  if ((!email || !email.ok) && o.phone) {
    sms = await sendSms({ to: o.phone, message: c.sms(o) }).catch(e => ({ ok: false, error: String(e) }))
  }
  if (email && !email.ok) console.warn(`[orderMail] ${kind} email for ${o.invoice} not sent:`, email.error)
  if (sms && !sms.ok) console.warn(`[orderMail] ${kind} sms for ${o.invoice} not sent:`, sms.error)
  return { email, sms }
}

module.exports = { notifyShopper, SITE, esc, money, _test: { html, text, COPY } }
