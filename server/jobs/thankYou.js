// A thank-you email once an order is paid and delivered.
//
// Staff mark orders delivered and paid in the back office, in any order and at
// any time, so there is no one moment to hang this on. Every 15 minutes this
// looks for orders that have just become both — every line delivered (or
// cancelled), at least one delivered, every delivered line paid — and sends
// each shopper one email, once.
//
// The email is a little advert: the toys they bought, a thank-you and a way
// back to the shop. Joy Club members also get the review-with-a-photo invite
// and its points, with a link to that order on their account; everyone else
// gets the email without it.

const db = require('../db')
const { sendEmail } = require('../lib/mail')
const loyalty = require('../lib/loyalty')

const SITE = () => (process.env.PUBLIC_SITE_URL || 'https://bricksandjoy.com').replace(/\/+$/, '')
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const first = name => String(name || '').trim().split(/\s+/)[0] || 'there'
// A picture an email client can load: ours over https, never a data: URL
const pic = u => {
  const s = String(u || '')
  if (/^https:\/\//i.test(s)) return s
  if (s.startsWith('/')) return SITE() + s
  return ''
}

function build({ name, invoice, toys, member, rules, biz }) {
  const site = SITE()
  const shopName = biz.name || 'Bricks & Joy'
  const orderLink = `${site}/account/orders?order=${encodeURIComponent(invoice)}`
  const tiles = toys.slice(0, 3).map(t => `
      <td align="center" valign="top" style="padding:6px;width:${Math.floor(100 / Math.min(3, toys.length))}%">
        ${pic(t.photo) ? `<img src="${esc(pic(t.photo))}" alt="" width="140" style="width:100%;max-width:140px;height:auto;border-radius:12px;background:#fff;display:block">` : ''}
        <div style="font-size:12.5px;font-weight:700;color:#1a1206;padding-top:8px;line-height:1.35">${esc(t.name)}</div>
      </td>`).join('')
  const pts = member ? Number(rules.actions?.review) || 0 : 0
  const review = member ? `
  <tr><td style="padding:6px 28px 4px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0d1b2a;border-radius:16px">
      <tr><td style="padding:24px 24px 8px;text-align:center">
        <div style="font-size:11px;letter-spacing:2px;font-weight:800;color:#FFB627">${esc((rules.club || 'Joy Club').toUpperCase())}</div>
        <div style="font-size:22px;font-weight:900;color:#fff;padding-top:6px;line-height:1.25">Built it? Show us!</div>
        <div style="font-size:14px;color:#c9d2dc;line-height:1.6;padding-top:8px">Once your set is built, rate it and add a photo of it finished${pts ? ` — and get <b style="color:#fff">${pts} ${esc(rules.points_name || 'points')}</b>` : ''}. One for each toy you bought.</div>
      </td></tr>
      <tr><td style="padding:14px 24px 26px;text-align:center">
        <a href="${esc(orderLink)}" style="display:inline-block;background:#FFB627;color:#0d1b2a;text-decoration:none;font-weight:800;font-size:14px;padding:13px 26px;border-radius:999px">Review with a photo${pts ? ` · +${pts}` : ''}</a>
      </td></tr>
    </table>
  </td></tr>` : ''
  const html = `<!doctype html><html><body style="margin:0;background:#f6f3ee;font-family:-apple-system,'Segoe UI',Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f3ee;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;background:#fff;border:1px solid #ece6dc;border-radius:20px;overflow:hidden">
  <tr><td style="text-align:center;padding:26px 28px 6px"><img src="${site}/logo-full.png" alt="${esc(shopName)}" width="150" style="width:150px;height:auto"></td></tr>
  <tr><td style="padding:14px 28px 0">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:linear-gradient(160deg,#ffe3a3,#ffb627);background-color:#ffc94d;border-radius:16px">
      <tr><td style="padding:26px 22px 6px;text-align:center">
        <div style="font-size:12px;letter-spacing:2px;font-weight:800;color:#8a4b00">DELIVERED · ${esc(invoice)}</div>
        <div style="font-size:28px;font-weight:900;color:#1a1206;line-height:1.15;padding-top:8px">Thank you, ${esc(first(name))}!</div>
        <div style="font-size:15px;color:#4a3a1c;line-height:1.6;padding-top:8px">Your order is with you and all paid up. We hope it brings lots of joy — happy building!</div>
      </td></tr>
      ${tiles ? `<tr><td style="padding:12px 14px 20px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${tiles}</tr></table></td></tr>` : '<tr><td style="padding:10px"></td></tr>'}
    </table>
  </td></tr>
  ${review}
  <tr><td style="padding:22px 28px 6px;text-align:center">
    <div style="font-size:17px;font-weight:800;color:#1a1206">Ready for the next build?</div>
    <div style="font-size:14px;color:#6b6258;padding-top:6px;line-height:1.6">New sets land all the time — come and see what’s just arrived.</div>
  </td></tr>
  <tr><td style="padding:12px 28px 6px;text-align:center">
    <a href="${site}/new-arrivals" style="display:inline-block;background:#111;color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:13px 26px">New arrivals</a>
    <a href="${site}/products" style="display:inline-block;background:#fff;color:#111;border:1px solid #111;text-decoration:none;font-weight:700;font-size:14px;padding:12px 25px;margin-left:6px">Shop all toys</a>
  </td></tr>
  <tr><td style="text-align:center;padding:24px 28px 28px;font-size:12px;color:#9a9084;line-height:1.6">Something not right with your order? Just reply to this email.<br>${esc(shopName)}${biz.reg_no ? ` · Reg. ${esc(biz.reg_no)}` : ''}</td></tr>
</table></td></tr></table></body></html>`
  const text = [
    `Thank you, ${first(name)}!`, '',
    `Your order ${invoice} is delivered and paid. We hope it brings lots of joy — happy building!`, '',
    ...toys.map(t => `• ${t.name}`), '',
    member ? `Built it? Rate it and add a photo of it finished${pts ? ` for ${pts} ${rules.points_name || 'points'}` : ''} — one for each toy you bought:\n${orderLink}\n` : '',
    `New arrivals: ${site}/new-arrivals`, '',
    shopName,
  ].filter((x, i, a) => !(x === '' && a[i - 1] === '')).join('\n')
  return { subject: `Thank you for your order, ${first(name)}! 🎉`, html, text }
}

async function runThankYou() {
  // Invoices that have just become paid and delivered, not yet thanked
  const { rows: ready } = await db.query(
    `select o.invoice_number as invoice, min(o.customer_id::text) as customer_id
       from orders o
      where o.invoice_number is not null and o.channel = 'Website'
        and not exists (select 1 from order_thanks t where t.invoice_number = o.invoice_number)
      group by o.invoice_number
     having bool_and(o.status in ('delivered', 'cancelled')) and bool_or(o.status = 'delivered')
        and bool_and(o.status = 'cancelled' or o.payment_status = 'paid')
      limit 50`)
  if (!ready.length) return { sent: 0 }
  const rules = await loyalty.config()
  const { rows: [s] } = await db.query('select data from site_settings where id = 1')
  const biz = { name: "Brick's & Joy", ...(s?.data?.business || {}) }
  let sent = 0, skipped = 0
  for (const r of ready) {
    // Claimed first, so two servers (or a slow send) never thank anyone twice
    const claim = await db.query('insert into order_thanks (invoice_number) values ($1) on conflict do nothing', [r.invoice])
    if (!claim.rowCount) continue
    const { rows } = await db.query(
      `select o.product_id, o.product_name, o.notes, p.photo_url, c.email, c.name, o.customer_name
         from orders o
         left join products p on p.id = o.product_id
         left join customers c on c.id = o.customer_id
        where o.invoice_number = $1 and o.status = 'delivered' order by o.created_at, o.id`, [r.invoice])
    const head = rows[0] || {}
    const email = head.email || (rows.map(x => x.notes || '').join(' ').match(/Email:\s*([^\s·]+@[^\s·]+)/) || [])[1]
    if (!email || /@phone\./.test(email)) { skipped++; continue }
    const seen = new Set()
    const toys = rows.filter(x => x.product_id && !seen.has(x.product_id) && seen.add(x.product_id))
      .map(x => ({ name: x.product_name, photo: x.photo_url }))
    let member = false
    if (rules.enabled && r.customer_id) {
      const m = await db.query('select 1 from loyalty_members where user_id = $1 and not closed', [r.customer_id])
      member = !!m.rows[0]
    }
    const mail = build({ name: head.name || head.customer_name, invoice: r.invoice, toys, member, rules, biz })
    const out = await sendEmail({ to: email, ...mail, replyTo: biz.email || undefined }).catch(e => ({ ok: false, error: String(e) }))
    if (out?.ok) sent++
    else {
      console.warn(`[thank-you] ${r.invoice} not sent:`, out?.error)
      // a passing problem (mail not set up yet, the gateway down): try again
      // next time; a bad address would only fail again
      if (out?.error !== 'bad_request') await db.query('delete from order_thanks where invoice_number = $1', [r.invoice])
    }
  }
  return { sent, skipped }
}

module.exports = { runThankYou, _test: { build } }
