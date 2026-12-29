// "New order" messages for the people who run the shop: an email and a post in
// their Telegram group the moment a website order goes in, however it is being
// paid. The Telegram side is set up in Settings → New Order Telegram and kept in
// lib/telegram.js; lib/orderPost.js then keeps the message up to date.
//
// Who gets them is kept in app_settings 'order_emails' (back office → Settings →
// New Order Emails), which only staff can read. This code is public, so the
// addresses never go in here.
//
// Sending never throws and never holds up the order.

const db = require('../db')
const { sendEmail } = require('./mail')
const telegram = require('./telegram')
const orderPost = require('./orderPost')
const { orderPicture } = require('./orderPicture')
const { SITE, esc, money } = require('./orderMail')

const KEY = 'order_emails'

async function recipients() {
  const { rows } = await db.query('select value from app_settings where key = $1', [KEY])
  const all = String(rows[0]?.value?.to || '').split(/[,;\s]+/).filter(s => s.includes('@'))
  return [...new Set(all.map(s => s.toLowerCase()))].slice(0, 10)
}

const PAY = {
  bank: 'Bank transfer — slip to check',
  cash: 'Cash on delivery',
  transfer_later: 'Transfer upon delivery',
}

/** @param out  what checkout worked out (invoice, total, lines…)
 *  @param o    what the shopper filled in */
function build(out, o) {
  const boat = o.via === 'boat'
  const place = [o.address, o.island].filter(Boolean).join(', ')
  const when = boat ? new Date(o.boatTime).toLocaleString('en-GB', { timeZone: 'Indian/Maldives', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : ''
  const facts = [
    ['Payment', PAY[o.payMethod]],
    ['Customer', o.name],
    ['Contact number', o.phone],
    ['Email', o.email],
    ['Delivery', boat ? 'By boat' : 'To the door'],
    [boat ? 'Going to' : 'Address', place],
    ['Landmark', !boat && o.landmark],
    ['Boat', boat && o.boatName],
    ['Boat phone', boat && o.boatPhone],
    ['Boat location', boat && o.boatSpot],
    ['Departs', when],
    ['Gift wrapping', o.giftWrap && (o.giftNote || 'Yes')],
    ['Customer note', o.note],
  ].filter(([, v]) => v)
  const tel = v => `<a href="tel:${esc(v.replace(/[^\d+]/g, ''))}" style="color:#1a1206">${esc(v)}</a>`
  const cell = (k, v) => /phone|number/i.test(k) ? tel(v) : esc(v)
  const link = `${SITE()}/backoffice`

  const html = `<!doctype html><html><body style="margin:0;background:#f6f3ee;font-family:-apple-system,'Segoe UI',Arial,sans-serif;color:#1a1206">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f3ee;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border:1px solid #ece6dc;border-radius:16px;padding:26px 24px">
<tr><td style="font-size:22px;font-weight:800">New order: ${money(out.total)}</td></tr>
<tr><td style="padding:4px 0 16px;font-size:14px;color:#6b6258">${esc(out.invoice)}</td></tr>
<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#faf7f2;border-radius:12px;padding:10px 16px">
${facts.map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;font-size:14px;color:#6b6258;vertical-align:top;white-space:nowrap">${k}</td><td style="padding:6px 0;font-size:14px;font-weight:600;text-align:right">${cell(k, v)}</td></tr>`).join('\n')}
</table></td></tr>
<tr><td style="padding-top:16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${out.lines.map(l => `<tr><td style="padding:6px 0;font-size:14px">${esc(l.name)} <span style="color:#6b6258">× ${l.qty}</span></td><td style="padding:6px 0;font-size:14px;text-align:right">${money(l.line)}</td></tr>`).join('\n')}
${out.discount > 0 ? `<tr><td style="padding:6px 0;font-size:14px">Discount</td><td style="padding:6px 0;font-size:14px;text-align:right">−${money(out.discount)}</td></tr>` : ''}
<tr><td style="padding-top:8px;border-top:1px solid #eee;font-size:15px;font-weight:800">Total</td><td style="padding-top:8px;border-top:1px solid #eee;font-size:15px;font-weight:800;text-align:right">${money(out.total)}</td></tr>
</table></td></tr>
<tr><td style="padding-top:22px;text-align:center"><a href="${esc(link)}" style="display:inline-block;background:#1a1206;color:#fff;text-decoration:none;font-weight:700;font-size:15px;padding:13px 28px;border-radius:10px">Open the back office</a></td></tr>
</table></td></tr></table></body></html>`

  const text = [
    `New order ${out.invoice}: ${money(out.total)}`, '',
    ...facts.map(([k, v]) => `${k}: ${v}`), '',
    ...out.lines.map(l => `${l.name} × ${l.qty} — ${money(l.line)}`),
    ...(out.discount > 0 ? [`Discount: −${money(out.discount)}`] : []),
    `Total: ${money(out.total)}`, '', link,
  ].join('\n')

  // A line break in a name must not end up in the subject
  const subject = `New order ${out.invoice} — ${money(out.total)} — ${o.name}`.replace(/\s+/g, ' ')

  // For the group. An address says it goes to the door, so only boats are named.
  // Telegram takes 4,096 characters, so a very long order ends in
  // "and more". The status and payment lines are filled in by lib/orderPost.js.
  const short = v => { const s = String(v).replace(/\s+/g, ' '); return s.length > 250 ? s.slice(0, 249) + '…' : s }
  const toys = out.lines.slice(0, 12)
  const chat = [
    `🛒 <b>New order: ${money(out.total)}</b>`, esc(out.invoice), '',
    orderPost.SLOT,
    ...facts.filter(([k, v]) => k !== 'Payment' && v !== 'To the door').map(([k, v]) => `<b>${k}:</b> ${esc(short(v))}`), '',
    ...toys.map(l => `• ${esc(short(l.name).slice(0, 80))} × ${l.qty} — ${money(l.line)}`),
    ...(out.lines.length > toys.length ? [`…and ${out.lines.length - toys.length} more`] : []),
    ...(out.discount > 0 ? [`Discount: −${money(out.discount)}`] : []),
    '', `<a href="${esc(link)}">Open the back office</a>`,
  ].join('\n')
  return { subject, html, text, chat }
}

async function emailStaff(out, mail) {
  try {
    const to = await recipients()
    if (!to.length) return console.warn(`[orderAlert] ${out.invoice}: nobody is set to get new order emails (Settings → New Order Emails)`)
    const r = await sendEmail({ to, ...mail, idempotencyKey: `new-order-${out.invoice}` })
    if (!r.ok) console.warn(`[orderAlert] ${out.invoice} not sent:`, r.error, r.detail)
  } catch (e) {
    console.warn(`[orderAlert] ${out.invoice} not sent:`, e.message)
  }
}

async function postToGroup(out, chat) {
  try {
    await orderPost.send(out.invoice, chat, out.lines.map(l => l.photo).filter(Boolean))
  } catch (e) {
    console.warn(`[orderAlert] ${out.invoice} not posted on Telegram:`, e.message)
  }
}

async function notifyStaff(out, o) {
  try {
    const { chat, ...mail } = build(out, o)
    await Promise.all([emailStaff(out, mail), postToGroup(out, chat)])
  } catch (e) {
    console.warn(`[orderAlert] ${out.invoice} not sent:`, e.message)
  }
}

// The same messages with a made-up order, to check they arrive.
const example = () => build(
  { invoice: 'INV-000000', total: 1250, discount: 0, lines: [{ name: 'Example toy', qty: 1, line: 1250 }] },
  { payMethod: 'cash', name: 'Example customer', phone: '0000000', via: 'male', address: 'Example address', island: 'Malé', note: 'This is a test, not a real order' })

async function sendTest() {
  const to = await recipients()
  if (!to.length) return { ok: false, error: 'no_recipients' }
  const { chat, ...mail } = example()
  return sendEmail({ to, ...mail, subject: `[Test] ${mail.subject}` })
}

// With the picture of a toy from the shop, as a real order would have
async function postTest() {
  const { rows } = await db.query('select photo_url from shop_products where photo_url is not null order by id limit 1')
  const photo = await orderPicture(rows.map(r => r.photo_url)).catch(() => null)
  return telegram.post(`<b>[Test]</b>\n${orderPost.fill(example().chat, [{ status: 'review', payment_status: 'unpaid', payment_method: 'Cash' }])}`, photo)
}

module.exports = { notifyStaff, sendTest, postTest }
