// /api/loyalty — the Joy Club, for shoppers and for staff.
//
// The programme's tables are not reachable through the general /api/db
// endpoint at all: every read and write goes through here, so the rules in
// server/lib/loyalty.js are the only way points or vouchers ever move.

const express = require('express')
const rateLimit = require('express-rate-limit')
const db = require('../db')
const L = require('../lib/loyalty')
const { isShopperPhoto } = require('../lib/r2')
const { visitor } = require('../lib/flood')

const router = express.Router()

const limit = rateLimit({
  windowMs: 10 * 60 * 1000, max: 60, keyGenerator: req => req.auth?.userId || visitor(req), standardHeaders: true, legacyHeaders: false,
  message: { data: null, error: { message: 'Too many tries — please wait a few minutes' } },
})

const ok = (res, data) => res.json({ data, error: null })
function fail(res, e, what) {
  if (e instanceof L.Refusal) return res.status(e.status).json({ data: null, error: { message: e.message } })
  console.error(`[loyalty] ${what} failed:`, e.message)
  res.status(500).json({ data: null, error: { message: 'Something went wrong — please try again' } })
}
const signedIn = req => (req.auth.role === 'customer' || req.auth.role === 'staff') && req.auth.userId
const staffOnly = (req, res, next) => (req.auth.role === 'staff' ? next() : res.status(403).json({ data: null, error: { message: 'Staff only' } }))
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, max)
const int = v => Math.trunc(Number(v) || 0)

// A shopper's own card, without what staff have written about them
const own = async (id, conf) => {
  const c = conf || await L.config()
  const s = await L.summary(id, c)
  // `past`: orders from before they joined whose points they can still claim
  return s && { ...s, member: { ...s.member, note: undefined }, past: await L.pastOrders(db, c, { ...s.member, id }) }
}

// ── shoppers ────────────────────────────────────────────────────────────────

// The rules, for the page that explains the club
router.get('/rules', async (_req, res) => {
  try { ok(res, L.publicRules(await L.config())) } catch (e) { fail(res, e, 'rules') }
})

// The signed-in shopper's membership. Staff see it before the club opens.
const meFor = async (uid, role) => {
  const conf = await L.config()
  const rules = L.publicRules(conf)
  if (!uid || (!conf.enabled && role !== 'staff')) return { rules, member: null }
  const { rows } = await db.query('select id from loyalty_members where user_id = $1', [uid])
  return { rules, member: rows[0] ? await own(rows[0].id, conf) : null, staff: role === 'staff' }
}
router.get('/me', async (req, res) => {
  try { ok(res, await meFor(signedIn(req), req.auth.role)) } catch (e) { fail(res, e, 'me') }
})

router.post('/join', limit, async (req, res) => {
  try {
    const uid = signedIn(req)
    if (!uid) throw new L.Refusal('Sign in first', 401)
    const conf = await L.config()
    if (!conf.enabled && req.auth.role !== 'staff') throw new L.Refusal(`The ${conf.club} is not open yet`, 403)
    const b = req.body || {}
    const m = await L.join({ userId: uid, phone: b.phone, name: text(b.name, 120), birthdayMonth: b.birthday_month, birthday: b.birthday, region: b.region, optIn: !!b.opt_in, referral: text(b.referral, 20) })
    ok(res, await own(m.id, conf))
  } catch (e) { fail(res, e, 'join') }
})

// Points for what they bought before joining
router.post('/claim', limit, async (req, res) => {
  try {
    const uid = signedIn(req)
    if (!uid) throw new L.Refusal('Sign in first', 401)
    const conf = await L.config()
    if (!conf.enabled && req.auth.role !== 'staff') throw new L.Refusal(`The ${conf.club} is not open yet`, 403)
    const { memberId, points } = await L.claimPast(uid)
    ok(res, { claimed: points, member: await own(memberId, conf) })
  } catch (e) { fail(res, e, 'claim') }
})

// Their own details: name, the updates switch, where they live, and the
// birthday — which is set once, so it cannot be moved around the calendar for
// extra discounts. Where they live picks the time zone of their birthday.
router.post('/me', limit, async (req, res) => {
  try {
    const uid = signedIn(req)
    if (!uid) throw new L.Refusal('Sign in first', 401)
    const { rows } = await db.query('select * from loyalty_members where user_id = $1', [uid])
    const m = rows[0]
    if (!m) throw new L.Refusal('Join first', 404)
    const b = req.body || {}
    const bd = L.parseBirthday(b.birthday)
    const month = bd ? bd.month : b.birthday_month != null && b.birthday_month !== '' ? int(b.birthday_month) : null
    if (month != null && !(month >= 1 && month <= 12)) throw new L.Refusal('Pick a birthday month')
    const locked = 'Your birthday is already set — ask us if it needs changing'
    if (m.birthday_month && month && month !== m.birthday_month) throw new L.Refusal(locked)
    if (m.birthday_day && bd && bd.day !== m.birthday_day) throw new L.Refusal(locked)
    if (b.region != null && !L.REGIONS[b.region]) throw new L.Refusal('Pick where you live from the list')
    await db.query(
      `update loyalty_members set name = coalesce($2, name), opt_in = coalesce($3, opt_in), birthday_month = coalesce(birthday_month, $4),
              birthday_day = coalesce(birthday_day, $5), region = coalesce($6, region) where id = $1`,
      [m.id, b.name != null ? text(b.name, 120) || null : null, typeof b.opt_in === 'boolean' ? b.opt_in : null, month, bd ? bd.day : null, b.region || null])
    ok(res, await own(m.id))
  } catch (e) { fail(res, e, 'update') }
})

// Build Showcase: a photo of a finished build, for staff to approve
router.post('/showcase', limit, async (req, res) => {
  try {
    const uid = signedIn(req)
    if (!uid) throw new L.Refusal('Sign in first', 401)
    const { rows } = await db.query('select id from loyalty_members where user_id = $1 and not closed', [uid])
    if (!rows[0]) throw new L.Refusal('Join first', 404)
    const url = text(req.body?.photo_url, 500)
    // Only a picture this site stored, never an address somebody typed
    if (!isShopperPhoto(url)) throw new L.Refusal('Upload a photo of your build')
    const waiting = await db.query(`select count(*)::int as n from loyalty_submissions where member_id = $1 and status = 'pending'`, [rows[0].id])
    if (waiting.rows[0].n >= 5) throw new L.Refusal('You have 5 photos waiting already — we will look at them soon')
    await db.query(
      `insert into loyalty_submissions (member_id, photo_url, caption, may_use) values ($1, $2, $3, $4)`,
      [rows[0].id, url, text(req.body?.caption, 300) || null, !!req.body?.may_use])
    ok(res, await own(rows[0].id))
  } catch (e) { fail(res, e, 'showcase') }
})

// Review & photo: one for each toy a shopper bought, once that order is paid
// and delivered. It waits for staff (Back office → Website → Reviews); points
// come once it is published. Every published review, photo and all, may be
// shown on the shop's page: that is what a review is for.
const reviewsFor = async uid => (await db.query(
  `select id, product_id, order_id, rating, comment, photo_url, approved, created_at
     from product_reviews where (author_id = $1 or member_id = (select id from loyalty_members where user_id = $1)) order by created_at desc`, [uid])).rows
router.get('/reviews', async (req, res) => {
  try {
    const uid = signedIn(req)
    ok(res, uid ? await reviewsFor(uid) : [])
  } catch (e) { fail(res, e, 'reviews') }
})

router.post('/review', limit, async (req, res) => {
  try {
    const uid = signedIn(req)
    if (!uid) throw new L.Refusal('Sign in first', 401)
    const b = req.body || {}
    const rating = Number(b.rating)
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new L.Refusal('Pick 1 to 5 stars')
    const photo = text(b.photo_url, 500)
    // Only a picture this site stored, never an address somebody typed
    if (!isShopperPhoto(photo)) throw new L.Refusal('Take a picture of the final product')
    const { rows: [o] } = await db.query(
      `select o.id, o.product_id, o.status, o.payment_status, c.name
         from orders o left join customers c on c.id = o.customer_id
        where o.id = $1 and o.customer_id = $2`, [b.order_id, uid])
    if (!o || !o.product_id) throw new L.Refusal('That order isn’t one of yours', 404)
    if (o.status !== 'delivered' || o.payment_status !== 'paid') throw new L.Refusal('You can review a toy once its order is paid and delivered')
    const had = await db.query('select 1 from product_reviews where (author_id = $1 or member_id = (select id from loyalty_members where user_id = $1)) and product_id = $2', [uid, o.product_id])
    if (had.rows[0]) throw new L.Refusal('You’ve already reviewed this toy — thank you!')
    await db.query(
      `insert into product_reviews (product_id, author_id, author_name, rating, comment, photo_url, may_use, order_id, approved)
       values ($1, $2, $3, $4, $5, $6, $7, $8, false)`,
      [o.product_id, uid, text(o.name, 120) || 'Customer', rating, text(b.comment, 1000) || null, photo, true, o.id])
    ok(res, true)
  } catch (e) {
    if (e.code === '23505') return fail(res, new L.Refusal('You’ve already reviewed this toy — thank you!'), 'review')
    fail(res, e, 'review')
  }
})

// The vouchers this shopper can put on an order now
router.get('/vouchers', async (req, res) => {
  try {
    const uid = signedIn(req)
    const conf = await L.config()
    if (!uid || (!conf.enabled && req.auth.role !== 'staff')) return ok(res, { vouchers: [], rules: L.publicRules(conf) })
    const { rows } = await db.query(
      `select v.code, v.kind, v.value, v.source, v.expires_at from loyalty_vouchers v join loyalty_members m on m.id = v.member_id
        where m.user_id = $1 and not m.closed and v.status = 'active' and v.expires_at > now() order by v.expires_at`, [uid])
    ok(res, { vouchers: rows, rules: L.publicRules(conf) })
  } catch (e) { fail(res, e, 'vouchers') }
})

// ── staff ───────────────────────────────────────────────────────────────────

router.get('/admin/members', staffOnly, async (req, res) => {
  try {
    const q = text(req.query.q, 80)
    const digits = q.replace(/\D/g, '')
    const { rows } = await db.query(
      `select m.id, m.phone, m.name, m.tier, m.joined_at, m.joined_via, m.closed, m.birthday_month, m.birthday_day, m.region, m.opt_in, u.email,
              coalesce((select sum(points) from loyalty_ledger l where l.member_id = m.id and l.status = 'active'), 0)::int as balance,
              coalesce((select sum(points) from loyalty_ledger l where l.member_id = m.id and l.status = 'pending'), 0)::int as pending,
              (select count(*) from loyalty_vouchers v where v.member_id = m.id and v.status = 'active')::int as vouchers
         from loyalty_members m left join app_users u on u.id = m.user_id
        where ($1 = '' or m.name ilike '%' || $1 || '%' or u.email ilike '%' || $1 || '%'
               or ($2 <> '' and m.phone like '%' || $2 || '%') or m.referral_code = upper($1))
        order by m.joined_at desc limit 200`, [q, digits])
    ok(res, rows)
  } catch (e) { fail(res, e, 'members') }
})

router.get('/admin/member/:id', staffOnly, async (req, res) => {
  try {
    const s = await L.summary(req.params.id)
    if (!s) throw new L.Refusal('Member not found', 404)
    ok(res, s)
  } catch (e) { fail(res, e, 'member') }
})

// View as member, for the Admin: what that member's account page is given, and
// nothing that signs anybody in as them. Every look goes in the activity log.
router.get('/admin/member/:id/view', staffOnly, async (req, res) => {
  try {
    if (!req.auth.admin) throw new L.Refusal('Only the Admin login can do that', 403)
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) throw new L.Refusal('Member not found', 404)
    const { rows: [m] } = await db.query(
      `select m.id, m.name, m.phone, u.id as user_id, u.email, u.role, u.full_name, u.phone as login_phone
         from loyalty_members m left join app_users u on u.id = m.user_id where m.id = $1`, [req.params.id])
    if (!m) throw new L.Refusal('Member not found', 404)
    await db.query(`insert into audit_log (user_email, action, entity, entity_label) values ($1, 'view', 'customer', $2)`,
      [req.auth.email, `${m.name || 'Member'} (${m.phone}), viewed as member`])
    const name = m.name || m.full_name || m.phone
    if (!m.user_id) return ok(res, { name, user: null })
    ok(res, {
      name,
      user: { id: m.user_id, email: m.email, user_metadata: { full_name: m.full_name, phone: m.login_phone } },
      me: await meFor(m.user_id, m.role), reviews: await reviewsFor(m.user_id),
    })
  } catch (e) { fail(res, e, 'view as member') }
})

router.get('/admin/member/:id/reviews', staffOnly, async (req, res) => {
  try {
    const { rows } = await db.query(
      `select r.id, r.rating, r.comment, r.photo_url, r.approved, r.hidden, r.created_at, p.name as product
         from product_reviews r left join products p on p.id = r.product_id
         join loyalty_members m on m.id = $1
        where r.member_id = m.id or r.author_id = m.user_id
        order by r.created_at desc limit 50`, [req.params.id])
    ok(res, rows)
  } catch (e) { fail(res, e, 'member reviews') }
})

// Signing up a customer in the shop or from a DM
router.post('/admin/join', staffOnly, limit, async (req, res) => {
  try {
    const b = req.body || {}
    const m = await L.join({ phone: b.phone, name: text(b.name, 120), birthdayMonth: b.birthday_month, birthday: b.birthday || null, region: b.region, optIn: !!b.opt_in, via: 'staff', staffId: req.auth.userId })
    ok(res, await L.summary(m.id))
  } catch (e) { fail(res, e, 'staff join') }
})

router.post('/admin/member/:id', staffOnly, async (req, res) => {
  try {
    const b = req.body || {}
    const month = b.birthday_month === '' || b.birthday_month == null ? null : int(b.birthday_month)
    if (month != null && !(month >= 1 && month <= 12)) throw new L.Refusal('Pick a birthday month')
    const dayN = b.birthday_day === '' || b.birthday_day == null || month == null ? null : int(b.birthday_day)
    if (dayN != null && !(dayN >= 1 && dayN <= new Date(Date.UTC(2024, month, 0)).getUTCDate())) throw new L.Refusal('That day is not in that month')
    if (b.region != null && b.region !== '' && !L.REGIONS[b.region]) throw new L.Refusal('Pick a region from the list')
    await db.query(
      `update loyalty_members set name = $2, birthday_month = $3, birthday_day = $4, region = coalesce($5, region), opt_in = $6, note = $7, closed = $8 where id = $1`,
      [req.params.id, text(b.name, 120) || null, month, dayN, b.region || null, !!b.opt_in, text(b.note, 500) || null, !!b.closed])
    ok(res, await L.summary(req.params.id))
  } catch (e) { fail(res, e, 'member update') }
})

// Points in or out by hand, always with a reason
router.post('/admin/adjust', staffOnly, async (req, res) => {
  try {
    const b = req.body || {}
    const pts = int(b.points)
    const reason = text(b.reason, 300)
    if (!pts) throw new L.Refusal('Enter the points to add or take away')
    if (Math.abs(pts) > 100000) throw new L.Refusal('That is a lot of points — check the number')
    if (!reason) throw new L.Refusal('Say why — it shows in the member’s history')
    await L.addRow(db, {
      member_id: b.member_id, kind: 'adjustment', base_points: b.counts_for_tier ? pts : 0, points: pts, status: 'active',
      available_at: new Date(),
      note: reason, created_by: req.auth.userId,
    })
    ok(res, await L.summary(b.member_id))
  } catch (e) { fail(res, e, 'adjust') }
})

// A voucher by hand: a goodwill gesture, or a replacement
router.post('/admin/voucher', staffOnly, async (req, res) => {
  try {
    const b = req.body || {}
    const conf = await L.config()
    const kind = b.kind === 'percent' ? 'percent' : 'amount'
    const value = Number(b.value)
    if (!(value > 0) || (kind === 'percent' && value > 100)) throw new L.Refusal('Enter the voucher value')
    const reason = text(b.note, 300)
    if (!reason) throw new L.Refusal('Say why — it shows on the voucher')
    await L.issueVoucher(db, conf, b.member_id, { kind, value, source: 'manual', days: int(b.days) || conf.voucher_days, note: reason })
    ok(res, await L.summary(b.member_id))
  } catch (e) { fail(res, e, 'voucher') }
})

// Use a voucher on an order taken in the shop or by DM, cancel one, or give one back
router.post('/admin/voucher/:id', staffOnly, async (req, res) => {
  try {
    const action = req.body?.action
    const { rows } = await db.query('select * from loyalty_vouchers where id = $1', [req.params.id])
    const v = rows[0]
    if (!v) throw new L.Refusal('Voucher not found', 404)
    if (action === 'use') {
      const invoice = text(req.body?.invoice, 40)
      if (!invoice) throw new L.Refusal('Which invoice is it used on?')
      if (v.status !== 'active') throw new L.Refusal('Only an active voucher can be used')
      await db.query(`update loyalty_vouchers set status = 'used', used_at = now(), invoice = $2 where id = $1`, [v.id, invoice])
    } else if (action === 'void') {
      if (v.status === 'used') throw new L.Refusal('That voucher has been used already')
      await db.query(`update loyalty_vouchers set status = 'void', note = coalesce(note, '') || $2 where id = $1`, [v.id, ` · cancelled by staff`])
    } else if (action === 'restore') {
      // Given back whatever happened to it, with days to use it in: one that had
      // run out (a birthday voucher, say) would otherwise come back expired
      if (v.status === 'active' && new Date(v.expires_at) > new Date()) throw new L.Refusal('The customer has this voucher already')
      const days = int(req.body?.days)
      if (!(days >= 1 && days <= 365)) throw new L.Refusal('Give it between 1 and 365 days')
      await db.query(
        `update loyalty_vouchers set status = 'active', invoice = null, used_at = null,
                expires_at = greatest(expires_at, now() + make_interval(days => $2)), note = coalesce(note, '') || ' · given back by staff'
          where id = $1`, [v.id, days])
    } else throw new L.Refusal('Unknown action')
    ok(res, await L.summary(v.member_id))
  } catch (e) { fail(res, e, 'voucher action') }
})

router.get('/admin/queue', staffOnly, async (_req, res) => {
  try {
    // Reviews with a photo, from paid & delivered orders, and any older Build
    // Showcase photos still waiting
    const { rows: reviews } = await db.query(
      `select r.id, 'review' as kind, r.photo_url, r.comment as caption, r.rating, r.may_use, r.created_at,
              coalesce(c.name, r.author_name) as name, c.phone, p.name as product
         from product_reviews r
         left join customers c on c.id = r.author_id
         left join products p on p.id = r.product_id
        where not r.approved and r.photo_url is not null and r.order_id is not null
        order by r.created_at limit 100`)
    const { rows } = await db.query(
      `select s.*, 'showcase' as kind, m.name, m.phone from loyalty_submissions s join loyalty_members m on m.id = s.member_id
        where s.status = 'pending' order by s.created_at limit 100`)
    ok(res, [...reviews, ...rows])
  } catch (e) { fail(res, e, 'queue') }
})

router.post('/admin/submission/:id', staffOnly, async (req, res) => {
  try {
    const status = req.body?.status
    if (status !== 'approved' && status !== 'rejected') throw new L.Refusal('Approve or reject')
    if (req.body?.kind === 'review') {
      // Approved: published on the toy's page, and the points follow. Not used:
      // removed, so the shopper can send a better one.
      if (status === 'approved') await db.query('update product_reviews set approved = true where id = $1', [req.params.id])
      else await db.query('delete from product_reviews where id = $1 and not approved', [req.params.id])
    } else {
      await db.query(`update loyalty_submissions set status = $2, reviewed_by = $3, reviewed_at = now() where id = $1`, [req.params.id, status, req.auth.userId])
    }
    if (status === 'approved') await L.quick()
    ok(res, true)
  } catch (e) { fail(res, e, 'submission') }
})

// The members reviews have been connected to, for their names in that list, and
// the members whose email is the one given with a review not connected yet. Only
// a suggestion: anybody can type an address, so staff make the connection.
router.get('/admin/review-members', staffOnly, async (_req, res) => {
  try {
    const { rows } = await db.query(
      'select id, name, phone from loyalty_members where id in (select member_id from product_reviews where member_id is not null)')
    const { rows: matches } = await db.query(
      `select r.id as review_id, m.id, m.name, m.phone
         from product_reviews r
         join app_users u on lower(u.email::text) = r.author_email
         join loyalty_members m on m.user_id = u.id and not m.closed
        where r.member_id is null and r.author_id is null`)
    ok(res, { members: rows, matches })
  } catch (e) { fail(res, e, 'review members') }
})

// Connect a review that came through a link to the member who wrote it, or
// disconnect it (member_id null). Points follow the club's own rule: only for a
// review sent after they joined, with a picture.
router.post('/admin/review/:id/member', staffOnly, async (req, res) => {
  try {
    const { rows: [r] } = await db.query('select id, product_id, author_id from product_reviews where id = $1', [req.params.id])
    if (!r) throw new L.Refusal('Review not found', 404)
    if (r.author_id) throw new L.Refusal('This review was written from a customer’s own account already')
    const member = req.body?.member_id || null
    if (member) {
      const { rows: [m] } = await db.query('select id, user_id from loyalty_members where id = $1', [member])
      if (!m) throw new L.Refusal('Member not found', 404)
      const { rows: [had] } = await db.query(
        `select 1 from product_reviews where product_id = $1 and id <> $2
            and (member_id = $3 or author_id = $4)`, [r.product_id, r.id, m.id, m.user_id])
      if (had) throw new L.Refusal('This member already has a review of this toy')
    }
    await db.query('update product_reviews set member_id = $2 where id = $1', [r.id, member])
    if (member) await L.quick()
    ok(res, true)
  } catch (e) { fail(res, e, 'connect review') }
})

// What the programme owes: vouchers not yet used, and points not yet turned into vouchers
router.get('/admin/report', staffOnly, async (_req, res) => {
  try {
    const conf = await L.config()
    const one = async (sql, args = []) => (await db.query(sql, args)).rows[0]
    const v = await one(
      `select coalesce(sum(value) filter (where kind = 'amount' and status in ('active', 'reserved')), 0)::numeric as owed,
              count(*) filter (where status in ('active', 'reserved'))::int as open,
              count(*) filter (where kind = 'percent' and status = 'active')::int as birthday_open,
              coalesce(sum(value) filter (where kind = 'amount' and status = 'used' and used_at > now() - interval '30 days'), 0)::numeric as used30,
              count(*) filter (where status = 'used' and used_at > now() - interval '30 days')::int as used30n,
              count(*) filter (where status = 'expired' and expires_at > now() - interval '30 days')::int as expired30n
         from loyalty_vouchers`)
    const p = await one(
      `select coalesce(sum(points) filter (where status = 'active'), 0)::int as active,
              coalesce(sum(points) filter (where status = 'pending'), 0)::int as pending
         from loyalty_ledger`)
    const tiers = (await db.query(`select tier, count(*)::int as n from loyalty_members where not closed group by tier`)).rows
    const m = await one(`select count(*)::int as total, count(*) filter (where joined_at > now() - interval '30 days')::int as new30 from loyalty_members where not closed`)
    const pts = Math.max(0, p.active)
    ok(res, {
      vouchersOwed: Number(v.owed), vouchersOpen: v.open, birthdayOpen: v.birthday_open,
      used30: Number(v.used30), used30n: v.used30n, expired30n: v.expired30n,
      pointsActive: p.active, pointsPending: p.pending,
      pointsValue: Math.round(pts / conf.voucher_points * conf.voucher_value),
      members: m.total, new30: m.new30, tiers,
    })
  } catch (e) { fail(res, e, 'report') }
})

// The programme's rules. Only the `loyalty` part of the site settings is
// written, so this cannot undo an edit made on the Website page meanwhile.
router.get('/admin/settings', staffOnly, async (_req, res) => {
  try { ok(res, await L.config()) } catch (e) { fail(res, e, 'settings') }
})
router.post('/admin/settings', staffOnly, async (req, res) => {
  try {
    // Anything left out keeps its current value
    const cur = await L.config(), body = req.body && typeof req.body === 'object' ? req.body : {}
    const b = { ...cur, ...body, actions: { ...cur.actions, ...(body.actions || {}) } }
    const n = (v, lo, hi) => { const x = Number(v); if (!Number.isFinite(x) || x < lo || x > hi) throw new L.Refusal('One of the numbers is out of range'); return x }
    const tiers = (Array.isArray(b.tiers) ? b.tiers : []).map(t => ({
      key: text(t.key, 30).toLowerCase().replace(/[^a-z0-9-]/g, '') || 'tier', name: text(t.name, 40) || 'Tier',
      min: n(t.min, 0, 1e7), multiplier: n(t.multiplier, 1, 5), unlock: n(t.unlock, 0, 1e5), birthday: n(t.birthday, 0, 100),
      perks: (Array.isArray(t.perks) ? t.perks : []).map(p => text(p, 120)).filter(Boolean).slice(0, 8),
    }))
    if (!tiers.length || tiers[0].min !== 0) throw new L.Refusal('The first tier must start at 0 points')
    if (new Set(tiers.map(t => t.key)).size !== tiers.length) throw new L.Refusal('Two tiers have the same name')
    const a = b.actions || {}
    const next = {
      enabled: !!b.enabled, club: text(b.club, 40) || 'Joy Club', points_name: text(b.points_name, 40) || 'Joy Points',
      earn_per_mvr: n(b.earn_per_mvr, 1, 1000), voucher_points: n(b.voucher_points, 1, 1e5), voucher_value: n(b.voucher_value, 1, 1e5),
      voucher_days: n(b.voucher_days, 1, 3650), pending_days: n(b.pending_days, 0, 90),
      min_order: n(b.min_order, 0, 1e6), max_vouchers: n(b.max_vouchers, 1, 10), engagement_cap: n(b.engagement_cap, 0, 1e5),
      actions: {
        join: n(a.join, 0, 1e4), profile: n(a.profile, 0, 1e4), optin: n(a.optin, 0, 1e4),
        review: n(a.review, 0, 1e4), review_per_year: n(a.review_per_year, 0, 365),
        showcase: n(a.showcase, 0, 1e4), showcase_per_month: n(a.showcase_per_month, 0, 31),
        referral: n(a.referral, 0, 1e5), referral_per_year: n(a.referral_per_year, 0, 365),
      },
      tiers,
    }
    await db.query(
      `insert into site_settings (id, data) values (1, jsonb_build_object('loyalty', $1::jsonb))
       on conflict (id) do update set data = site_settings.data || jsonb_build_object('loyalty', $1::jsonb)`,
      [JSON.stringify(next)])
    ok(res, await L.config())
  } catch (e) { fail(res, e, 'save settings') }
})

// Run the nightly job now (it is safe to run any number of times)
router.post('/admin/run', staffOnly, async (_req, res) => {
  try { ok(res, await L.nightly()) } catch (e) { fail(res, e, 'run') }
})

module.exports = router
