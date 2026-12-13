// Website traffic: what visitors do on the shop, and what broke for them.
//
// The shop sends small notes here as people browse (src/lib/visits.js): a page
// opened, a toy looked at, something added to the cart, a search, a checkout,
// how long the page took to load. They are saved to site_events and summed up
// for the back office's Website Traffic page by GET /summary below.
//
// Nothing here names anybody. The visitor and session ids are random strings
// the browser made up; the IP address is used only to apply the rate limit and
// is never stored. Staff previewing the shop are not counted (the browser does
// not send anything while the preview switch is on).
//
// Everything is first-party: no outside service sees any of it, and the
// browser security policy does not have to allow anything new.

const express = require('express')
const rateLimit = require('express-rate-limit')
const db = require('../db')
const { sendEmail } = require('../lib/mail')

const router = express.Router()

// A busy visitor sends a note every few seconds at most. This is room for
// that and not much more.
const noteLimit = rateLimit({
  windowMs: 60 * 1000, max: 120,
  standardHeaders: false, legacyHeaders: false, message: {},
})
const errorLimit = rateLimit({
  windowMs: 60 * 1000, max: 20,
  standardHeaders: false, legacyHeaders: false, message: {},
})

// sendBeacon posts with text/plain so it never needs a CORS preflight; read
// that as JSON too.
const parse = express.json({ type: ['application/json', 'text/plain'], limit: '32kb' })

const TYPES = new Set(['view', 'product', 'add', 'checkout', 'purchase', 'search', 'wish', 'perf', 'cart'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ID = /^[a-z0-9]{8,40}$/i

const text = (v, cap = 200) => {
  // eslint-disable-next-line no-control-regex
  const s = String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]+/g, ' ').trim()
  return s ? s.slice(0, cap) : null
}
const number = v => { const n = Number(v); return Number.isFinite(n) && Math.abs(n) < 1e9 ? n : null }

// Crawlers and link previews are not visitors.
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp\/|headless|lighthouse|pingdom|monitor|curl|wget|python|node-fetch|axios/i

function deviceOf(ua) {
  if (/ipad|tablet|(android(?!.*mobile))/i.test(ua)) return 'tablet'
  if (/mobi|iphone|ipod|android/i.test(ua)) return 'phone'
  return 'computer'
}

// Where a visit came from, in words the owner uses. A campaign tag in the
// address (?utm_source=instagram) wins over the referrer, because Instagram's
// own app usually sends no referrer at all.
const SOURCES = [
  [/instagram/i, 'Instagram'], [/facebook|fb\.|^fb$|messenger/i, 'Facebook'],
  [/tiktok/i, 'TikTok'], [/whatsapp|wa\.me/i, 'WhatsApp'], [/viber/i, 'Viber'],
  [/google/i, 'Google'], [/bing|duckduckgo|yahoo|ecosia/i, 'Other search'],
  [/t\.co|twitter|x\.com/i, 'X / Twitter'], [/youtube|youtu\.be/i, 'YouTube'],
  [/mail|email|resend|newsletter/i, 'Email'], [/sms/i, 'SMS'],
]
function sourceOf(utm, referrer, ownHost) {
  const tag = text(utm, 60)
  if (tag) {
    for (const [re, name] of SOURCES) if (re.test(tag)) return name
    return tag.slice(0, 1).toUpperCase() + tag.slice(1)
  }
  const ref = text(referrer, 300)
  if (!ref) return 'Direct'
  let host
  try { host = new URL(ref).hostname.replace(/^www\./, '') } catch { return 'Direct' }
  if (ownHost && host.replace(/^www\./, '') === ownHost) return null   // moving around our own site
  for (const [re, name] of SOURCES) if (re.test(host)) return name
  return host
}

// ── notes from the shop ─────────────────────────────────────────────────────
router.post('/', noteLimit, parse, async (req, res) => {
  res.status(204).end()   // the visitor's page never waits on us

  const ua = req.get('user-agent') || ''
  if (BOT.test(ua)) return
  const b = req.body || {}
  const visitor = ID.test(b.v || '') ? b.v : null
  const session = ID.test(b.s || '') ? b.s : null
  if (!visitor || !session) return
  const device = deviceOf(ua)
  const ownHost = (req.get('host') || '').replace(/^www\./, '').split(':')[0]
  const events = Array.isArray(b.e) ? b.e.slice(0, 20) : []

  for (const e of events) {
    const type = TYPES.has(e?.t) ? e.t : null
    if (!type) continue
    try {
      if (type === 'cart') { await saveCart(visitor, e, req.auth?.userId); continue }
      const path = text(e.p, 200)
      const productId = UUID.test(e.id || '') ? e.id : null
      const source = type === 'view' && e.first ? sourceOf(e.utm, e.ref, ownHost) : null
      const meta = type === 'perf' && e.m && typeof e.m === 'object'
        ? { lcp: number(e.m.lcp), ttfb: number(e.m.ttfb), net: text(e.m.net, 10) }
        : null
      await db.query(
        `insert into site_events (visitor, session, type, path, product_id, source, device, term, num, meta)
              values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [visitor, session, type, path, productId, source, device,
          text(e.term, 100), number(e.n), meta ? JSON.stringify(meta) : null],
      )
      if (type === 'purchase' && ID.test(e.cart || '')) {
        await db.query(
          `update site_carts set ordered = true, invoice = $2, updated_at = now() where token = $1`,
          [e.cart, text(e.term, 40)])
      }
      if (type === 'checkout' && ID.test(e.cart || '')) {
        await db.query(`update site_carts set reached_checkout = true where token = $1`, [e.cart])
      }
    } catch (err) {
      console.error('[visits] could not save a note:', err.message)
    }
  }
})

// The cart as it stands now. An emptied cart that never became an order is
// deleted: there is nothing left to have abandoned.
async function saveCart(visitor, e, userId) {
  const token = ID.test(e.cart || '') ? e.cart : null
  if (!token) return
  const items = (Array.isArray(e.items) ? e.items : []).slice(0, 50).flatMap(i =>
    UUID.test(i?.id || '') ? [{ id: i.id, name: text(i.name, 120), qty: Math.max(1, Math.min(99, Math.trunc(number(i.qty) || 1))), price: number(i.price) || 0 }] : [])
  if (!items.length) {
    await db.query('delete from site_carts where token = $1 and not ordered', [token])
    return
  }
  const value = items.reduce((s, i) => s + i.qty * i.price, 0)
  await db.query(
    `insert into site_carts (token, visitor, user_id, items, value)
          values ($1, $2, $3, $4, $5)
     on conflict (token) do update
           set items = excluded.items, value = excluded.value, updated_at = now(),
               user_id = coalesce(excluded.user_id, site_carts.user_id)
         where not site_carts.ordered`,
    [token, visitor, UUID.test(userId || '') ? userId : null, JSON.stringify(items), value])
}

// ── something broke in a visitor's browser ──────────────────────────────────
// Each distinct problem is one row. A new one is emailed to whoever gets the
// monthly report, at most a few an hour so a bad deploy cannot flood the inbox.
let mailed = []   // times of recent alert emails
const ALERTS_PER_HOUR = 4

router.post('/error', errorLimit, parse, async (req, res) => {
  res.status(204).end()
  const ua = req.get('user-agent') || ''
  if (BOT.test(ua)) return
  const b = req.body || {}
  const kind = ['crash', 'script', 'checkout'].includes(b.kind) ? b.kind : null
  const message = text(b.message, 300)
  if (!kind || !message) return
  const page = text(b.page, 200)
  const detail = text(b.detail, 1500)
  const device = deviceOf(ua)

  try {
    const { rows } = await db.query(
      `insert into site_errors (kind, message, page, detail, device)
            values ($1, $2, $3, $4, $5)
       on conflict (kind, message) do update
              set hits = site_errors.hits + 1, last_seen = now(),
                  page = excluded.page, device = excluded.device,
                  detail = coalesce(excluded.detail, site_errors.detail),
                  acknowledged = false, acknowledged_at = null
       returning hits, (xmax = 0) as is_new`,
      [kind, message, page, detail, device])
    console.log(`[shop-error] ${kind}: ${message} (on ${page || '?'})`)
    if (rows[0]?.is_new) alertOwner({ kind, message, page, device }).catch(err =>
      console.error('[shop-error] alert email failed:', err.message))
  } catch (err) {
    console.error('[shop-error] could not save:', err.message)
  }
})

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

async function alertOwner({ kind, message, page, device }) {
  const now = Date.now()
  mailed = mailed.filter(t => now - t < 60 * 60 * 1000)
  if (mailed.length >= ALERTS_PER_HOUR) return
  const cfg = (await db.query('select recipients from report_settings where id = 1')).rows[0] || {}
  const to = String(cfg.recipients || '').split(/[,;\s]+/).map(s => s.trim()).filter(s => s.includes('@'))
  if (!to.length) return
  mailed.push(now)
  const what = { crash: 'A page on the shop crashed', script: 'A script error on the shop', checkout: 'An order could not be placed' }[kind]
  const site = (process.env.PUBLIC_SITE_URL || 'https://bricksandjoy.com').replace(/\/+$/, '')
  await sendEmail({
    to,
    subject: `Shop problem: ${what}`,
    html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;line-height:1.5">
      <h2 style="font-size:17px;margin:0 0 10px">${esc(what)}</h2>
      <p style="margin:0 0 6px"><b>What the visitor hit:</b> ${esc(message)}</p>
      <p style="margin:0 0 6px"><b>Page:</b> ${esc(page || 'unknown')} &nbsp;·&nbsp; <b>Device:</b> ${esc(device)}</p>
      <p style="margin:14px 0 0;color:#666">You are told once per new problem. Repeats are counted on the
      <a href="${site}/backoffice">back office</a> → Website Traffic → Shop problems.</p></div>`,
  })
}

// ── the back office's report ────────────────────────────────────────────────
const TZ = process.env.TZ || 'Indian/Maldives'

router.get('/summary', async (req, res) => {
  if (req.auth?.role !== 'staff') return res.status(403).json({ data: null, error: { message: 'Staff only' } })
  const days = Math.max(1, Math.min(365, Math.trunc(Number(req.query.days) || 30)))

  try {
    const span = [`${days} days`]
    const q = (sql, params = span) => db.query(sql, params).then(r => r.rows)
    const inRange = `at >= now() - $1::interval`

    const totalsSql = range => `
      select count(distinct visitor)::int as visitors,
             count(distinct session)::int as sessions,
             count(*) filter (where type = 'view')::int as views,
             count(*) filter (where type = 'product')::int as product_views,
             count(distinct session) filter (where type = 'add')::int as add_sessions,
             count(distinct session) filter (where type = 'checkout')::int as checkout_sessions,
             count(*) filter (where type = 'purchase')::int as orders,
             coalesce(sum(num) filter (where type = 'purchase'), 0)::float as revenue,
             count(distinct session) filter (where type = 'product')::int as product_sessions
        from site_events where ${range}`

    const [totals, previous, daily, products, pages, sources, devices, searches, carts, speed, slowPages, live, newVisitors, errors] = await Promise.all([
      q(totalsSql(inRange)),
      q(totalsSql(`at >= now() - 2 * $1::interval and at < now() - $1::interval`)),
      q(`select to_char(at at time zone '${TZ}', 'YYYY-MM-DD') as day,
                count(distinct visitor)::int as visitors,
                count(*) filter (where type = 'view')::int as views,
                count(*) filter (where type = 'purchase')::int as orders
           from site_events where ${inRange} group by 1 order by 1`),
      q(`select e.product_id as id, p.name, p.category, p.photo_url as photo,
                count(*) filter (where e.type = 'product')::int as views,
                count(distinct e.visitor) filter (where e.type = 'product')::int as people,
                count(*) filter (where e.type = 'add')::int as adds,
                count(*) filter (where e.type = 'wish')::int as wishes
           from site_events e left join products p on p.id = e.product_id
          where e.${inRange} and e.product_id is not null
          group by 1, 2, 3, 4 order by views desc, adds desc limit 50`),
      q(`select path, count(*)::int as views, count(distinct visitor)::int as people
           from site_events where ${inRange} and type = 'view'
          group by 1 order by 2 desc limit 20`),
      q(`select source, count(distinct session)::int as visits
           from site_events where ${inRange} and source is not null
          group by 1 order by 2 desc limit 12`),
      q(`select device, count(distinct visitor)::int as visitors
           from site_events where ${inRange} group by 1 order by 2 desc`),
      q(`select lower(term) as term, count(*)::int as times, round(avg(num))::int as results
           from site_events where ${inRange} and type = 'search' and term is not null
          group by 1 order by 2 desc limit 30`),
      q(`select c.token, c.items, c.value::float, c.reached_checkout, c.updated_at, c.created_at,
                u.full_name, u.email
           from site_carts c left join app_users u on u.id = c.user_id
          where not c.ordered and c.updated_at < now() - interval '1 hour'
            and c.updated_at >= now() - $1::interval
          order by c.updated_at desc limit 60`),
      q(`select device, count(*)::int as samples,
                percentile_cont(0.5) within group (order by num)::int as load_median,
                percentile_cont(0.75) within group (order by num)::int as load_p75,
                percentile_cont(0.75) within group (order by (meta->>'lcp')::numeric)::int as lcp_p75
           from site_events where ${inRange} and type = 'perf' and num > 0
          group by 1 order by 2 desc`),
      q(`select path, count(*)::int as samples,
                percentile_cont(0.75) within group (order by num)::int as load_p75
           from site_events where ${inRange} and type = 'perf' and num > 0
          group by 1 having count(*) >= 3 order by 3 desc limit 8`),
      q(`select count(distinct session)::int as now from site_events where at >= now() - interval '5 minutes'`, []),
      q(`select count(*)::int as n from (
           select visitor, min(at) as first from site_events group by visitor
         ) f where f.first >= now() - $1::interval`),
      q(`select * from site_errors order by acknowledged, last_seen desc limit 50`, []),
    ])

    res.json({
      data: {
        days, totals: totals[0], previous: previous[0], daily, products, pages, sources, devices,
        searches, carts, speed, slowPages, live: live[0]?.now || 0, newVisitors: newVisitors[0]?.n || 0, errors,
      },
      error: null,
    })
  } catch (err) {
    console.error('[visits] summary failed:', err.message)
    res.status(500).json({ data: null, error: { message: 'Could not build the traffic report' } })
  }
})

module.exports = router
