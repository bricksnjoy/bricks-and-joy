// The birthday email: a big hello, the discount and its code, how to use it,
// and a few toys to treat yourself to. Built on the shared dark email look.

const { SITE, esc, first, button, tiles, shell, C } = require('./emailLayout')

const num = v => Number(v) || 0
const money = v => `MVR ${num(v).toLocaleString('en-US', { maximumFractionDigits: 2 })}`

// "Monday 14 December", where the member lives
const dayLabel = (d, tz) => new Date(d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz })

function birthdayEmail({ name, voucher: v, club = 'Joy Club', region = 'Maldives', tz = 'Indian/Maldives', toys = [], biz = {} }) {
  const site = SITE()
  const F = C.FONT
  const off = v.kind === 'percent' ? `${num(v.value)}% off` : `${money(v.value)} off`
  const who = first(name)
  const day = dayLabel(v.expires_at, tz)
  const when = `${day}, 00:00–23:59 ${region} time`
  const step = (n, title, line) => `
    <tr><td valign="top" width="44" style="padding:0 0 18px">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" width="32" height="32" bgcolor="${C.SUN}" style="background:${C.SUN};border-radius:16px;font-family:${F};font-size:15px;font-weight:900;color:${C.INK}">${n}</td></tr></table>
    </td><td valign="top" style="padding:3px 0 18px;font-family:${F}">
      <div style="font-size:17px;font-weight:800;color:#fff">${title}</div>
      <div style="font-size:16px;color:${C.MUTED};line-height:1.5;padding-top:3px">${line}</div>
    </td></tr>`
  const treats = toys.map(t => ({
    name: t.name, photo: t.photo_url, href: `${site}/product/${t.id}`,
    price: num(t.sale_price) > 0 && num(t.sale_price) < num(t.sell_price) ? money(t.sale_price) : money(t.sell_price),
  }))
  const body = `
  <tr><td><a href="${site}/products"><img src="${site}/email/birthday.jpg" alt="Happy birthday from Bricks &amp; Joy" width="560" style="display:block;width:100%;max-width:560px;height:auto;border:0"></a></td></tr>
  <tr><td class="px" align="center" style="padding:36px 32px 0;font-family:${F}">
    <div class="hx" style="font-size:46px;line-height:.98;font-weight:900;color:#fff;text-transform:uppercase;letter-spacing:-.5px">Happy birthday,<br>${esc(who)}!</div>
    <div style="font-size:24px;font-weight:900;color:${C.SUN};padding-top:18px;text-transform:uppercase;letter-spacing:.5px">Here’s ${esc(off)}</div>
    <div style="font-size:17px;color:${C.MUTED};line-height:1.6;padding-top:12px">As you’re a ${esc(club)} member, here’s ${esc(off)} one order to celebrate your special day. It’s yours for today only — go treat yourself!</div>
  </td></tr>
  <tr><td class="px" style="padding:26px 32px 0">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.CARD}" style="background:${C.CARD};border:2px dashed ${C.SUN};border-radius:16px">
      <tr><td align="center" style="padding:20px 16px;font-family:${F}">
        <div style="font-size:11px;letter-spacing:2.5px;font-weight:700;color:${C.MUTED}">YOUR BIRTHDAY CODE</div>
        <div style="font-size:30px;font-weight:900;letter-spacing:5px;color:#fff;padding-top:6px">${esc(v.code)}</div>
        <div style="font-size:14px;color:${C.MUTED};padding-top:6px">Valid ${esc(when)}</div>
      </td></tr>
    </table>
  </td></tr>
  <tr><td class="px" style="padding:22px 32px 0">${button(`${site}/products`, 'Get your treat')}</td></tr>
  <tr><td class="px" style="padding:40px 32px 0">
    <div style="font-family:${F};font-size:22px;font-weight:900;color:#fff;text-transform:uppercase;padding-bottom:18px">How to redeem</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      ${step(1, 'Sign in', `Sign in at <a href="${site}/account" style="color:#fff">bricksandjoy.com</a> with the account this email came to.`)}
      ${step(2, 'Fill your bag', 'Add the toys you’ve been wishing for.')}
      ${step(3, 'Tick your birthday voucher', `At checkout, tick <b style="color:#fff">Birthday · ${esc(off)}</b> under your ${esc(club)} vouchers — or type the code in the discount box. That’s it!`)}
    </table>
    <div style="font-family:${F};font-size:14px;color:#b5b5b5;line-height:1.6">Good for one order on ${esc(when)}.</div>
  </td></tr>
  ${treats.length ? `
  <tr><td class="px" align="center" style="padding:40px 32px 0;font-family:${F}">
    <div style="font-size:26px;font-weight:900;color:#fff;text-transform:uppercase;line-height:1.1">Treat yourself</div>
    <div style="font-size:17px;color:${C.MUTED};padding-top:8px;line-height:1.6">A few of our favourites, now ${esc(off)} for you.</div>
  </td></tr>
  <tr><td class="px" style="padding:22px 27px 0">${tiles(treats)}</td></tr>
  <tr><td class="px" style="padding:24px 32px 0">${button(`${site}/products`, 'Shop all toys', { outline: true })}</td></tr>` : ''}`
  const html = shell({
    title: `Happy birthday, ${who}!`,
    preheader: `${off} one order, today only — code ${v.code}. Happy birthday from all of us!`,
    body, biz,
    footer: `You’re getting this because you’re a ${esc(club)} member and today’s your birthday.`,
  })
  const text = [
    `Happy birthday, ${who}!`, '',
    `As you're a ${club} member, here's ${off} one order to celebrate. It's yours for today only: ${when}.`, '',
    `Your code: ${v.code}`, '',
    'How to redeem:',
    `1. Sign in at ${site}/account with the account this email came to.`,
    '2. Add the toys you want to your bag.',
    `3. At checkout, tick "Birthday · ${off}" under your ${club} vouchers (or type the code in the discount box).`, '',
    ...(treats.length ? ['Treat yourself:', ...treats.map(t => `• ${t.name} — ${t.price}: ${t.href}`), ''] : []),
    `Shop now: ${site}/products`, '',
    biz.name || 'Bricks & Joy',
  ].join('\n')
  return { subject: `HAPPY BIRTHDAY, ${who.toUpperCase()} 🎉🎁`, html, text }
}

module.exports = { birthdayEmail }
