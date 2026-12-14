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

const { SITE, esc, first, button, tiles, shell, C } = require('../lib/emailLayout')

function build({ name, invoice, toys, member, rules, biz }) {
  const site = SITE()
  const shopName = biz.name || 'Bricks & Joy'
  const orderLink = `${site}/account/orders?order=${encodeURIComponent(invoice)}`
  const pts = member ? Number(rules.actions?.review) || 0 : 0
  const club = rules.club || 'Joy Club'
  const F = C.FONT
  const step = (n, line) => `<tr>
          <td valign="top" width="38" style="padding:0 0 12px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" width="28" height="28" bgcolor="${C.INK}" style="background:${C.INK};border-radius:14px;font-family:${F};font-size:14px;font-weight:900;color:${C.SUN}">${n}</td></tr></table></td>
          <td valign="top" style="padding:4px 0 12px;font-family:${F};font-size:16px;line-height:1.45;color:${C.INK};font-weight:600">${line}</td></tr>`
  const review = member ? `
  <tr><td class="px" style="padding:32px 32px 0">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.SUN}" style="background:${C.SUN};border-radius:18px">
      <tr><td style="padding:28px 24px 4px;text-align:center;font-family:${F}">
        <div style="font-size:12px;letter-spacing:2.5px;font-weight:800;color:${C.INK}">${esc(club.toUpperCase())}</div>
        <div style="font-size:28px;font-weight:900;color:${C.INK};padding-top:8px;line-height:1.1;text-transform:uppercase">Review it &amp; get ${pts ? `+${pts}` : 'points'}</div>
        <div style="font-size:16px;color:${C.INK};line-height:1.5;padding-top:10px">Tell us how the build went and show us the finished set${pts ? ` — we’ll add <b>${pts} ${esc(rules.points_name || 'points')}</b> for each toy you review` : ''}.</div>
      </td></tr>
      <tr><td style="padding:18px 26px 0">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          ${step(1, 'Build your set')}
          ${step(2, 'Click the <b>Write a review</b> button below')}
          ${step(3, 'Give it stars and take a picture of the final product')}
        </table>
      </td></tr>
      <tr><td style="padding:10px 24px 28px" align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="${C.INK}" style="background:${C.INK};border-radius:999px">
          <a href="${esc(orderLink)}" style="display:block;padding:16px 20px;font-family:${F};font-size:15px;font-weight:800;letter-spacing:1.2px;color:#fff;text-decoration:none;text-transform:uppercase">Write a review${pts ? ` · +${pts}` : ''}</a>
        </td></tr></table>
      </td></tr>
    </table>
  </td></tr>` : ''
  const body = `
  <tr><td><a href="${site}"><img src="${site}/email/thanks.jpg" alt="" width="560" style="display:block;width:100%;max-width:560px;height:auto;border:0"></a></td></tr>
  <tr><td class="px" align="center" style="padding:34px 32px 0;font-family:${F}">
    <div style="font-size:12px;letter-spacing:2.5px;font-weight:700;color:${C.SUN}">DELIVERED · ${esc(invoice)}</div>
    <div class="hx" style="font-size:44px;line-height:1;font-weight:900;color:#fff;padding-top:12px;text-transform:uppercase;letter-spacing:-.5px">Thank you, ${esc(first(name))}!</div>
    <div style="font-size:17px;color:${C.MUTED};line-height:1.6;padding-top:14px">Your order is with you and all paid up. We hope it brings lots of joy — happy building!</div>
  </td></tr>
  ${toys.length ? `<tr><td class="px" style="padding:28px 27px 0">${tiles(toys)}</td></tr>` : ''}
  ${review}
  <tr><td class="px" align="center" style="padding:40px 32px 0;font-family:${F}">
    <div style="font-size:26px;font-weight:900;color:#fff;text-transform:uppercase;line-height:1.1">Ready for the next build?</div>
    <div style="font-size:17px;color:${C.MUTED};padding-top:10px;line-height:1.6">New sets land all the time — come and see what’s just arrived.</div>
  </td></tr>
  <tr><td class="px" style="padding:22px 32px 0">${button(`${site}/new-arrivals`, 'New arrivals')}</td></tr>
  <tr><td class="px" style="padding:12px 32px 0">${button(`${site}/products`, 'Shop all toys', { outline: true })}</td></tr>`
  const html = shell({
    title: 'Thank you for your order',
    preheader: `Your order ${invoice} is delivered and paid — thank you!${member ? ` Review it with a photo for ${pts} ${rules.points_name || 'points'}.` : ''}`,
    body, biz,
    footer: 'Something not right with your order? Just reply to this email.',
  })
  const text = [
    `Thank you, ${first(name)}!`, '',
    `Your order ${invoice} is delivered and paid. We hope it brings lots of joy — happy building!`, '',
    ...toys.map(t => `• ${t.name}`), '',
    member ? `Review it: build your set, click the link below, give it stars and take a picture of the final product${pts ? ` for ${pts} ${rules.points_name || 'points'}` : ''} — one for each toy you bought:\n${orderLink}\n` : '',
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
  const biz = { name: 'Bricks & Joy', ...(s?.data?.business || {}) }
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
    if (r.customer_id) {
      // While the club is only open to staff (preview), staff members get the
      // club part too, as they would see it once it opens
      const m = await db.query(
        `select u.role from loyalty_members lm left join app_users u on u.id = lm.user_id
          where lm.user_id = $1 and not lm.closed`, [r.customer_id])
      member = !!m.rows[0] && (!!rules.enabled || m.rows[0].role === 'staff')
    }
    const mail = build({ name: head.name || head.customer_name, invoice: r.invoice, toys, member, rules, biz })
    const out = await sendEmail({ to: email, ...mail, replyTo: biz.email || undefined, idempotencyKey: `thanks/${r.invoice}` }).catch(e => ({ ok: false, error: String(e) }))
    if (out?.ok) sent++
    else {
      console.warn(`[thank-you] ${r.invoice} not sent:`, out?.error)
      // A passing problem (mail not set up yet, Resend out of reach, busy or
      // down): try again next time. Anything else (a bad address, a refusal)
      // would only fail again, and might have half-gone, so it stays done.
      const code = Number(out?.detail?.statusCode) || 0
      const passing = ['not_configured', 'resend_unreachable'].includes(out?.error) ||
        (out?.error === 'resend_failed' && (code === 429 || code >= 500))
      if (passing) await db.query('delete from order_thanks where invoice_number = $1', [r.invoice])
    }
  }
  return { sent, skipped }
}

module.exports = { runThankYou, _test: { build } }
