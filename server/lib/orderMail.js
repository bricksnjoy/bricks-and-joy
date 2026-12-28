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
    title: 'Payment under review',
    tone: '#b8740a', toneBg: '#fdf3e2', status: 'Payment under review',
    lead: o => `Thank you, ${first(o.name)}! We've received your order and your transfer slip. Our team will check the payment and confirm your order within 24 hours.`,
    sms: o => `Brick's & Joy: thank you! Order ${o.invoice} (${money(o.total)}) is received. We're checking your transfer slip and will confirm shortly.`,
  },
  placed_cash: {
    subject: o => `Order ${o.invoice} — received`,
    title: 'Order received',
    tone: '#1D9E75', toneBg: '#e6f6ef', status: 'Cash on delivery',
    lead: o => `Thank you, ${first(o.name)}! We've received your order. Please have ${money(o.total)} ready in cash for the delivery — we'll confirm the delivery time with you shortly.`,
    sms: o => `Brick's & Joy: thank you! Order ${o.invoice} is received. Please have ${money(o.total)} ready in cash for delivery. We'll confirm shortly.`,
  },
  placed_transfer_later: {
    subject: o => `Order ${o.invoice} — received`,
    title: 'Order received',
    tone: '#1D9E75', toneBg: '#e6f6ef', status: 'Transfer upon delivery',
    lead: o => `Thank you, ${first(o.name)}! We've received your order. There's nothing to pay now: please transfer ${money(o.total)} to our BML account ${BANK.account} (${BANK.name}) when your order arrives. We'll confirm the delivery time with you shortly.`,
    sms: o => `Brick's & Joy: thank you! Order ${o.invoice} is received. Please transfer ${money(o.total)} to BML ${BANK.account} (${BANK.name}) when it arrives. We'll confirm shortly.`,
  },
  resend: {
    subject: o => `Order ${o.invoice} — please send your transfer slip again`,
    title: 'We need a new transfer slip',
    tone: '#c62828', toneBg: '#fdecec', status: 'New slip needed',
    lead: o => `Hi ${first(o.name)}, we couldn't confirm the payment for your order from the slip you sent. Please upload a clear slip for ${money(o.total)} using the button below.`,
    sms: o => `Brick's & Joy: we couldn't confirm the transfer for order ${o.invoice}${o.reason ? ` (${o.reason})` : ''}. Please upload your slip again: ${o.link}`,
  },
  more: {
    subject: o => `Order ${o.invoice} — one more transfer slip needed`,
    title: 'We need another slip',
    tone: '#c62828', toneBg: '#fdecec', status: 'Another slip needed',
    lead: o => `Hi ${first(o.name)}, the transfer we've seen doesn't cover the full ${money(o.total)} for your order. Please upload one more slip for the rest using the button below — the slips you already sent are kept.`,
    sms: o => `Brick's & Joy: the transfer for order ${o.invoice}${o.reason ? ` (${o.reason})` : ''} doesn't cover the full amount. Please upload one more slip: ${o.link}`,
  },
  cancelled: {
    subject: o => `Order ${o.invoice} — cancelled`,
    title: 'Order cancelled',
    tone: '#6b6258', toneBg: '#f1ede6', status: 'Cancelled',
    lead: o => `Hi ${first(o.name)}, we couldn't confirm the payment for your order within 24 hours, so it has been cancelled and the toys have gone back on the shelf. If you have already paid, please message us on WhatsApp with your transfer slip and we'll sort it out straight away.`,
    sms: o => `Brick's & Joy: order ${o.invoice} was cancelled because we couldn't confirm the payment within 24 hours. Already paid? Message us on WhatsApp with your slip and we'll fix it.`,
  },
  received: {
    subject: o => `Order ${o.invoice} — new slip received`,
    title: 'New slip received',
    tone: '#b8740a', toneBg: '#fdf3e2', status: 'Payment under review',
    lead: o => `Thanks, ${first(o.name)}! We've got your new transfer slip and will check it shortly.`,
    sms: o => `Brick's & Joy: thanks, we've got your new slip for order ${o.invoice} and will check it shortly.`,
  },
  confirmed: {
    subject: o => `Order ${o.invoice} — payment confirmed`,
    title: 'Payment confirmed',
    tone: '#1D9E75', toneBg: '#e6f6ef', status: 'Paid',
    lead: o => `Good news, ${first(o.name)}! We've confirmed your payment of ${money(o.total)}. We're getting your order ready and will be in touch about delivery.`,
    sms: o => `Brick's & Joy: payment for order ${o.invoice} (${money(o.total)}) is confirmed. We'll be in touch about delivery. Thank you!`,
  },
}

function html(kind, o, biz) {
  const c = COPY[kind]
  const row = (k, v) => `<tr><td style="padding:7px 0;color:#7a7166;font-size:14px">${k}</td><td style="padding:7px 0;text-align:right;color:#1a1206;font-size:14px;font-weight:600">${v}</td></tr>`
  const lines = (o.lines || []).map(l =>
    `<tr><td style="padding:6px 0;font-size:14px;color:#1a1206">${esc(l.name)} <span style="color:#9a9084">× ${Number(l.qty) || 1}</span></td><td style="padding:6px 0;text-align:right;font-size:14px;color:#1a1206">${money(l.line ?? l.price * l.qty)}</td></tr>`
  ).join('')
  const contact = [biz.phone && esc(biz.phone), biz.email && `<a href="mailto:${esc(biz.email)}" style="color:#7a7166">${esc(biz.email)}</a>`].filter(Boolean).join(' · ')
  const button = (kind === 'resend' || kind === 'more') && o.link
    ? `<tr><td style="padding:22px 0 4px;text-align:center"><a href="${esc(o.link)}" style="display:inline-block;background:#1a1206;color:#fff;text-decoration:none;font-weight:700;font-size:15px;padding:13px 28px;border-radius:10px">Upload transfer slip</a></td></tr>`
    : ''
  const reason = (kind === 'resend' || kind === 'more') && o.reason
    ? `<tr><td style="padding:14px 16px;background:#fdecec;border-radius:10px;font-size:14px;color:#8a1f1f"><b>Reason:</b> ${esc(o.reason)}</td></tr>`
    : ''
  return `<!doctype html><html><body style="margin:0;background:#f6f3ee;font-family:-apple-system,'Segoe UI',Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f3ee;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border:1px solid #ece6dc;border-radius:16px;padding:32px 28px">
<tr><td style="text-align:center;padding-bottom:18px"><img src="${SITE()}/logo-full.png?v=2" alt="${esc(biz.name)}" width="150" style="width:150px;height:auto"></td></tr>
<tr><td style="text-align:center"><div style="display:inline-block;font-size:12px;font-weight:700;color:${c.tone};background:${c.toneBg};padding:5px 12px;border-radius:99px">${c.status}</div></td></tr>
<tr><td style="text-align:center;padding:14px 0 6px;font-size:24px;font-weight:800;color:${c.tone}">${c.title}</td></tr>
<tr><td style="text-align:center;padding-bottom:22px;font-size:15px;line-height:1.6;color:#6b6258">${esc(c.lead(o))}</td></tr>
${reason}${button}
<tr><td style="padding-top:18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#faf7f2;border-radius:12px;padding:14px 18px">
${row('Order number', esc(o.invoice))}
${row('Amount', money(o.total))}
${o.method ? row('Payment method', esc(o.method)) : ''}
${o.date ? row('Date', prettyDate(o.date)) : ''}
${o.delivery ? row('Delivery', esc(o.delivery)) : ''}
</table></td></tr>
${lines ? `<tr><td style="padding-top:18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${lines}<tr><td style="padding-top:8px;border-top:1px solid #eee;font-weight:800;font-size:15px">Total</td><td style="padding-top:8px;border-top:1px solid #eee;text-align:right;font-weight:800;font-size:15px">${money(o.total)}</td></tr></table></td></tr>` : ''}
<tr><td style="text-align:center;padding-top:26px;font-size:12.5px;color:#9a9084;line-height:1.6">Need help? ${contact ? `Contact us at ${contact}` : `Reply to this email`}.<br>${esc(biz.name)}${biz.reg_no ? ` · Reg. ${esc(biz.reg_no)}` : ''}</td></tr>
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
    o.delivery ? `Delivery: ${o.delivery}` : '',
    '',
    ...(o.lines || []).map(l => `${l.name} × ${l.qty} — ${money(l.line ?? l.price * l.qty)}`),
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
