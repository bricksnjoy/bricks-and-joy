// Joy Club — the loyalty programme's rules, in one place.
//
// How points move:
//   • An order earns 1 point per MVR 10 paid for toys (after discounts, not
//     delivery or gift wrap), times the member's tier multiplier. The points
//     wait as "pending" for the return window (7 days), then turn active.
//   • Bonus points (joining, a full profile, opting in, reviews, build photos,
//     referrals) are active at once; all but referrals share a yearly cap.
//   • Every full 150 active points become a MVR 50 voucher automatically.
//   • Points never expire.
//   • Tiers come from all the base points ever earned. Reaching one gives its
//     unlock voucher, once; a tier is for life and never goes down.
//
// Nothing here keeps a running total. Each movement is a row in loyalty_ledger
// and every balance is a sum over it, so it can always be checked and rebuilt.
// All the jobs below can be run any number of times: what has been credited
// carries a `ref`, and the database refuses the same ref twice.

const crypto = require('crypto')
const db = require('../db')
const { sendEmail } = require('./mail')
const { sendSms } = require('./sms')
const { birthdayEmail } = require('./birthdayEmail')
const light = require('./lightEmail')

const SITE = () => (process.env.PUBLIC_SITE_URL || 'https://bricksandjoy.com').replace(/\/+$/, '')

const DEFAULTS = {
  enabled: false,
  club: 'Joy Club',
  points_name: 'Joy Points',
  earn_per_mvr: 10,        // MVR paid per base point
  voucher_points: 150,     // points per voucher
  voucher_value: 50,       // MVR value of a points voucher
  voucher_days: 90,
  pending_days: 7,
  min_order: 300,          // a voucher needs an order of at least this
  max_vouchers: 1,         // per order
  engagement_cap: 400,     // bonus points a year, referrals not counted
  actions: {
    join: 50, profile: 25, optin: 25,
    // a review of a toy they bought, with a photo of it built
    review: 25, review_per_year: 6,
    showcase: 0, showcase_per_month: 2,
    referral: 50, referral_per_year: 10,
  },
  tiers: [
    { key: 'smile', name: 'Smile', min: 0, multiplier: 1, unlock: 0, birthday: 10,
      perks: ['10% off one order on your birthday', 'Monthly member prices on selected sets'] },
    { key: 'grin', name: 'Grin', min: 250, multiplier: 1.2, unlock: 50, birthday: 15,
      perks: ['1.2× points on every order', 'MVR 50 voucher when you reach Grin', '15% birthday discount', 'Monthly member prices'] },
    { key: 'beam', name: 'Beam', min: 500, multiplier: 1.3, unlock: 100, birthday: 20,
      perks: ['1.3× points on every order', 'MVR 100 voucher when you reach Beam', '20% birthday discount', 'Monthly member prices'] },
    { key: 'overjoyed', name: 'Overjoyed', min: 1000, multiplier: 1.5, unlock: 200, birthday: 25,
      perks: ['1.5× points on every order', 'MVR 200 voucher when you reach Overjoyed', '25% birthday discount', 'Monthly member prices', 'A surprise gift every year'] },
  ],
}

class Refusal extends Error {
  constructor(message, status = 400) { super(message); this.status = status }
}

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const int = v => Math.trunc(num(v))
const round2 = n => Math.round(n * 100) / 100

// Seven digits, the way people in the Maldives write their number
function normPhone(raw) {
  let d = String(raw || '').replace(/\D/g, '')
  if (d.length === 10 && d.startsWith('960')) d = d.slice(3)
  return /^\d{7}$/.test(d) ? d : null
}

function merge(saved) {
  const s = saved && typeof saved === 'object' ? saved : {}
  const out = { ...DEFAULTS, ...s, actions: { ...DEFAULTS.actions, ...(s.actions || {}) } }
  out.tiers = Array.isArray(s.tiers) && s.tiers.length ? s.tiers : DEFAULTS.tiers
  out.tiers = [...out.tiers].sort((a, b) => num(a.min) - num(b.min))
  return out
}

async function config(client = db) {
  const { rows } = await client.query('select data from site_settings where id = 1')
  return merge(rows[0]?.data?.loyalty)
}

const tierIndex = (L, key) => Math.max(0, L.tiers.findIndex(t => t.key === key))
const tierForPoints = (L, q) => L.tiers.reduce((best, t, i) => (q >= num(t.min) ? i : best), 0)

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const randomCode = (n = 6) => Array.from(crypto.randomBytes(n), b => ALPHA[b % ALPHA.length]).join('')

// Where a member lives sets which day is their birthday. The Maldives unless
// they pick another place in My details; the list is fixed here so a time zone
// can't be made up. The day is always worked out on the server's clock.
const REGIONS = {
  Maldives: 'Indian/Maldives', 'Sri Lanka': 'Asia/Colombo', India: 'Asia/Kolkata', Bangladesh: 'Asia/Dhaka',
  Pakistan: 'Asia/Karachi', 'United Arab Emirates': 'Asia/Dubai', 'Saudi Arabia': 'Asia/Riyadh', Qatar: 'Asia/Qatar',
  Malaysia: 'Asia/Kuala_Lumpur', Singapore: 'Asia/Singapore', Thailand: 'Asia/Bangkok', China: 'Asia/Shanghai',
  Japan: 'Asia/Tokyo', Australia: 'Australia/Sydney', 'United Kingdom': 'Europe/London', Germany: 'Europe/Berlin',
  Turkey: 'Europe/Istanbul', 'United States': 'America/New_York', Canada: 'America/Toronto',
}
const regionTz = r => REGIONS[r] || REGIONS.Maldives
// The calendar date somewhere, and the last moment of that day there
function localDay(tz, at = new Date()) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' })
  const p = Object.fromEntries(f.formatToParts(at).map(x => [x.type, Number(x.value)]))
  const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at.getTime() / 1000) * 1000
  return { year: p.year, month: p.month, day: p.day, end: new Date(Date.UTC(p.year, p.month - 1, p.day + 1) - offset - 1) }
}
const isLeap = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
// A 29 February birthday is kept on the 28th in other years
const birthdayToday = (m, d) => m.birthday_month === d.month &&
  (m.birthday_day === d.day || (m.birthday_month === 2 && m.birthday_day === 29 && d.day === 28 && !isLeap(d.year)))
// "YYYY-MM-DD" → { month, day }, or null
function parseBirthday(v) {
  const x = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ''))
  if (!x) return null
  const y = +x[1], mo = +x[2], d = +x[3]
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCMonth() !== mo - 1 || y < 1900 || dt > new Date()) throw new Refusal('Check the date of birth')
  return { month: mo, day: d }
}

// ── ledger helpers ──────────────────────────────────────────────────────────

async function addRow(client, row) {
  const cols = Object.keys(row)
  const { rowCount } = await client.query(
    `insert into loyalty_ledger (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})
     on conflict (member_id, ref) where ref is not null do nothing`,
    cols.map(c => row[c]))
  return rowCount > 0
}

async function issueVoucher(client, L, memberId, { kind = 'amount', value, source, ref = null, days, expiresAt, note = null }) {
  const expires = expiresAt || new Date(Date.now() + (days ?? L.voucher_days) * 86_400_000)
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const { rows } = await client.query(
        `insert into loyalty_vouchers (member_id, code, kind, value, source, ref, expires_at, note)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (member_id, ref) where ref is not null do nothing
         returning *`,
        [memberId, `JOY-${randomCode()}`, kind, value, source, ref, expires, note])
      return rows[0] || null
    } catch (e) {
      if (e.code === '23505' && /code/.test(e.constraint || e.detail || '')) continue   // code taken — try another
      throw e
    }
  }
  throw new Error('could not make a unique voucher code')
}

// ── a member's numbers ──────────────────────────────────────────────────────

async function totals(client, memberId) {
  const { rows } = await client.query(
    `select coalesce(sum(points) filter (where status = 'active'), 0)::int as balance,
            coalesce(sum(points) filter (where status = 'pending'), 0)::int as pending,
            coalesce(sum(base_points) filter (where status = 'active' and kind in ('order', 'action', 'reversal', 'adjustment')), 0)::int as qualifying
       from loyalty_ledger where member_id = $1`, [memberId])
  return rows[0]
}

// Bonus points left this year under the cap (referrals not counted)
async function engagementLeft(client, L, memberId) {
  const { rows } = await client.query(
    `select coalesce(sum(points), 0)::int as used from loyalty_ledger
      where member_id = $1 and kind = 'action' and action <> 'referral' and status <> 'void'
        and created_at > now() - interval '12 months'`, [memberId])
  return Math.max(0, num(L.engagement_cap) - rows[0].used)
}

async function award(client, L, member, action, ref, note) {
  let pts = int(L.actions[action])
  if (pts <= 0) return false
  if (action !== 'referral') pts = Math.min(pts, await engagementLeft(client, L, member.id))
  if (pts <= 0) return false
  return addRow(client, {
    member_id: member.id, kind: 'action', action, base_points: pts, points: pts, status: 'active',
    ref, available_at: new Date(), note,
  })
}

async function isStaffMember(client, member) {
  if (!member.user_id) return false
  const { rows } = await client.query('select role from app_users where id = $1', [member.user_id])
  return rows[0]?.role === 'staff'
}

// ── joining ─────────────────────────────────────────────────────────────────

async function join({ userId = null, phone, name, birthdayMonth, birthday, region, optIn, referral, via = 'shop', staffId = null }) {
  const L = await config()
  const p = normPhone(phone)
  if (!p) throw new Refusal('Enter a 7-digit Maldivian mobile number')
  const bd = parseBirthday(birthday)
  const month = bd ? bd.month : birthdayMonth ? int(birthdayMonth) : null
  if (month != null && !(month >= 1 && month <= 12)) throw new Refusal('Pick a birthday month')

  return db.withTransaction(async client => {
    if (userId) {
      const mine = await client.query('select * from loyalty_members where user_id = $1', [userId])
      if (mine.rows[0]) return mine.rows[0]
    }
    const taken = await client.query('select * from loyalty_members where phone = $1', [p])
    if (taken.rows[0]) {
      const m = taken.rows[0]
      // A number staff signed up in the shop, being claimed by its owner online.
      // Only allowed when the login itself is that phone (proven by an SMS code).
      if (userId && !m.user_id) {
        const u = await client.query('select phone from app_users where id = $1', [userId])
        if (normPhone(u.rows[0]?.phone) === p) {
          const { rows } = await client.query('update loyalty_members set user_id = $1 where id = $2 returning *', [userId, m.id])
          return rows[0]
        }
        throw new Refusal('That number is already a member. Ask us on Instagram or WhatsApp to link it to this account.', 409)
      }
      throw new Refusal('That number is already a Joy Club member', 409)
    }

    let referredBy = null
    if (referral) {
      const r = await client.query('select id from loyalty_members where referral_code = $1 and not closed', [String(referral).trim().toUpperCase()])
      referredBy = r.rows[0]?.id || null
    }
    let member
    for (let attempt = 0; attempt < 5 && !member; attempt++) {
      try {
        const { rows } = await client.query(
          `insert into loyalty_members (phone, user_id, name, birthday_month, birthday_day, region, opt_in, referral_code, referred_by, joined_via)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning *`,
          [p, userId, String(name || '').trim().slice(0, 120) || null, month, bd ? bd.day : null, REGIONS[region] ? region : 'Maldives', !!optIn, randomCode(7), referredBy, via])
        member = rows[0]
      } catch (e) {
        if (e.code === '23505' && /referral_code/.test(e.constraint || '')) continue
        throw e
      }
    }
    if (!L.enabled || !(await isStaffMember(client, member))) {
      await award(client, L, member, 'join', 'join', `Joined ${L.club}`)
    }
    if (staffId) await client.query('update loyalty_members set note = $1 where id = $2', ['Signed up by staff', member.id])
    return member
  })
}

// ── orders → points ─────────────────────────────────────────────────────────

// Every invoice of every member since they joined, with what was paid for toys
// Staff earn nothing once the club is open; before that, their accounts are
// how the programme gets tested
const noStaff = L => (L.enabled ? `and coalesce(u.role, 'customer') <> 'staff'` : '')

async function memberInvoices(client, L) {
  const { rows } = await client.query(
    `with m as (
       select lm.id, lm.phone, lm.user_id, lm.joined_at, lm.tier
         from loyalty_members lm left join app_users u on u.id = lm.user_id
        where not lm.closed ${noStaff(L)}
     )
     select m.id as member_id, m.tier, o.invoice_number as invoice,
            bool_and(o.status in ('delivered', 'cancelled')) and bool_or(o.status = 'delivered') as done,
            greatest(0,
              -- a returned toy is not in this sum, so its refund isn't taken off it again
              sum(case when o.product_id is not null and o.status = 'delivered'
                       then greatest(0, o.total_price - coalesce(o.discount, 0) - coalesce(o.refund_amount, 0)) else 0 end)) as paid
       from orders o
       join customers c on c.id = o.customer_id
       -- An order placed from a shopper account belongs to that account's member only;
       -- the phone matches guest and in-store customers, who have no account. (A
       -- signed-in customer's phone is whatever they typed last, so it can't decide.)
       join m on (m.user_id = o.customer_id
              or (not exists (select 1 from app_users au where au.id = o.customer_id)
                  and right(regexp_replace(coalesce(c.phone, ''), '\\D', '', 'g'), 7) = m.phone))
      where o.invoice_number is not null
        and coalesce(o.created_at, o.order_date::timestamptz) >= m.joined_at
        and o.order_date > current_date - 400
      group by m.id, m.tier, o.invoice_number`)
  return rows
}

async function syncOrders(L) {
  const invoices = await memberInvoices(db, L)
  const tiers = L.tiers
  let credited = 0, changed = 0
  for (const inv of invoices) {
    const expected = inv.done ? Math.floor(num(inv.paid) / num(L.earn_per_mvr)) : 0
    await db.withTransaction(async client => {
      const { rows } = await client.query(
        `select * from loyalty_ledger where member_id = $1 and invoice = $2 and kind in ('order', 'reversal') order by id for update`,
        [inv.member_id, inv.invoice])
      const orig = rows.find(r => r.ref === `order:${inv.invoice}`)
      const mult = num(tiers[tierIndex(L, inv.tier)]?.multiplier) || 1
      if (!orig) {
        if (expected <= 0) return
        await addRow(client, {
          member_id: inv.member_id, kind: 'order', base_points: expected, points: Math.floor(expected * mult),
          status: 'pending', invoice: inv.invoice, ref: `order:${inv.invoice}`,
          available_at: new Date(Date.now() + L.pending_days * 86_400_000),
          note: `Order ${inv.invoice}${mult !== 1 ? ` · ${mult}× ${tiers[tierIndex(L, inv.tier)].name}` : ''}`,
        })
        credited++
        return
      }
      const origMult = orig.base_points > 0 ? orig.points / orig.base_points : mult
      if (orig.status !== 'active') {
        // Still inside the return window (or voided): rewrite it in place
        if (expected > 0) {
          if (orig.base_points === expected && orig.status === 'pending') return
          await client.query(
            `update loyalty_ledger set base_points = $2, points = $3, status = 'pending',
                    available_at = case when status = 'void' then now() + make_interval(days => $4) else available_at end
              where id = $1`,
            [orig.id, expected, Math.floor(expected * (orig.status === 'void' ? mult : origMult)), L.pending_days])
          changed++
        } else if (orig.status === 'pending') {
          await client.query(`update loyalty_ledger set status = 'void', note = coalesce(note, '') || ' · returned' where id = $1`, [orig.id])
          changed++
        }
        return
      }
      // Already active: put the difference through as a correction
      const creditedBase = rows.reduce((s, r) => s + (r.status === 'void' ? 0 : r.base_points), 0)
      const delta = expected - creditedBase
      if (delta === 0) return
      await addRow(client, {
        member_id: inv.member_id, kind: 'reversal', base_points: delta, points: Math.round(delta * origMult),
        status: 'active', invoice: inv.invoice, ref: `order-adj:${inv.invoice}:${rows.length}`,
        available_at: new Date(),
        note: delta < 0 ? `Return on order ${inv.invoice}` : `Correction on order ${inv.invoice}`,
      })
      changed++
    })
  }

  // Pending points for an order that no longer counts for that member (order deleted,
  // moved to another customer, or a staff account once the club is open): void them
  const pairs = invoices.map(i => `${i.member_id}|${i.invoice}`)
  const gone = await db.query(
    `update loyalty_ledger set status = 'void', note = coalesce(note, '') || ' · no longer linked'
      where kind = 'order' and status = 'pending'
        and not (member_id::text || '|' || invoice = any($1::text[]))`, [pairs])
  changed += gone.rowCount

  // Vouchers held by an order: used once it is delivered, given back if it is cancelled
  const used = await db.query(
    `update loyalty_vouchers set status = 'used', used_at = now()
      where status = 'reserved' and invoice in (
        select invoice_number from orders where invoice_number is not null group by invoice_number
        having bool_and(status in ('delivered', 'cancelled')) and bool_or(status = 'delivered'))`)
  const freed = await db.query(
    `update loyalty_vouchers v
        set status = case when expires_at < now() then 'expired' else 'active' end, invoice = null
      where status = 'reserved' and (
        invoice in (select invoice_number from orders where invoice_number is not null
                     group by invoice_number having bool_and(status = 'cancelled'))
        or (issued_at < now() - interval '1 day' and not exists (select 1 from orders o where o.invoice_number = v.invoice)))`)
  return { credited, changed, vouchersUsed: used.rowCount, vouchersFreed: freed.rowCount }
}

// ── orders from before they joined ──────────────────────────────────────────

// Toys a member bought before joining, for them to claim once from their account
// page. Only orders on their own shop account: a phone number somebody typed is
// not proof enough to show, or pay out on, another person's shopping. Paid,
// delivered and past the return window, at the plain rate. Newer orders earn by
// themselves (syncOrders).
async function pastOrders(client, L, member) {
  if (!member?.user_id || member.closed || (L.enabled && await isStaffMember(client, member))) return []
  const { rows } = await client.query(
    `select o.invoice_number as invoice, min(o.order_date) as date,
            array_agg(o.product_name order by o.total_price desc) filter (where o.product_id is not null and o.status = 'delivered') as toys,
            greatest(0, sum(case when o.product_id is not null and o.status = 'delivered'
                                 then greatest(0, o.total_price - coalesce(o.discount, 0) - coalesce(o.refund_amount, 0)) else 0 end))::float as paid
       from orders o
      where o.customer_id = $1 and o.invoice_number is not null
        and not exists (select 1 from loyalty_ledger l where l.member_id = $2 and l.invoice = o.invoice_number and l.kind in ('order', 'adjustment'))
      group by o.invoice_number
     having max(coalesce(o.created_at, o.order_date::timestamptz)) < $3
        and bool_and(o.status in ('delivered', 'cancelled')) and bool_or(o.status = 'delivered')
        and bool_and(o.payment_status = 'paid' or o.status = 'cancelled')
        and max(coalesce(o.delivery_date, o.order_date)) <= current_date - $4::int
      order by min(o.order_date) desc`,
    [member.user_id, member.id, member.joined_at, int(L.pending_days)])
  return rows.map(r => ({ invoice: r.invoice, date: r.date, toys: r.toys || [], points: Math.floor(num(r.paid) / num(L.earn_per_mvr)) })).filter(r => r.points > 0)
}

async function claimPast(userId) {
  const L = await config()
  return db.withTransaction(async client => {
    const { rows: [m] } = await client.query('select * from loyalty_members where user_id = $1 and not closed for update', [userId])
    if (!m) throw new Refusal('Join first', 404)
    let points = 0
    // An adjustment, not an order: a friend's referral bonus is for a first order after joining
    for (const o of await pastOrders(client, L, m)) {
      if (await addRow(client, {
        member_id: m.id, kind: 'adjustment', base_points: o.points, points: o.points, status: 'active',
        invoice: o.invoice, ref: `past:${o.invoice}`, available_at: new Date(), note: `Past order ${o.invoice}`,
      })) points += o.points
    }
    if (!points) throw new Refusal('There is nothing left to claim', 409)
    return { memberId: m.id, points }
  })
}

// ── bonus points ────────────────────────────────────────────────────────────

async function syncActions(L) {
  const { rows: members } = await db.query(
    `select lm.*, cp.island, cp.address, u.role
       from loyalty_members lm
       left join app_users u on u.id = lm.user_id
       left join customer_profiles cp on cp.id = lm.user_id
      where not lm.closed ${noStaff(L)}`)
  let awarded = 0
  for (const m of members) {
    await db.withTransaction(async client => {
      if (m.name && m.birthday_month && (m.island || m.address)) {
        if (await award(client, L, m, 'profile', 'profile', 'Completed your profile')) awarded++
      }
      if (m.opt_in && await award(client, L, m, 'optin', 'optin', 'Said yes to updates')) awarded++

      // Approved reviews, up to the yearly limit
      if (int(L.actions.review) > 0) {
        const { rows: reviews } = await client.query(
          `select r.id from product_reviews r
            where (r.author_id = $1 or (r.member_id = $3 and r.photo_url is not null)) and r.approved and r.created_at >= $2
              and not exists (select 1 from loyalty_ledger l where l.member_id = $3 and l.ref = 'review:' || r.id)
            order by r.created_at`, [m.user_id, m.joined_at, m.id])
        for (const r of reviews) {
          const { rows: [c] } = await client.query(
            `select count(*)::int as n from loyalty_ledger where member_id = $1 and action = 'review' and created_at > now() - interval '12 months'`, [m.id])
          if (c.n >= int(L.actions.review_per_year)) break
          if (await award(client, L, m, 'review', `review:${r.id}`, 'Reviewed a toy with a photo')) awarded++
        }
      }

      // Approved build photos, up to the monthly limit
      const { rows: shots } = await client.query(
        `select s.id from loyalty_submissions s
          where s.member_id = $1 and s.status = 'approved'
            and not exists (select 1 from loyalty_ledger l where l.member_id = $1 and l.ref = 'showcase:' || s.id)
          order by s.reviewed_at`, [m.id])
      for (const s of shots) {
        const { rows: [c] } = await client.query(
          `select count(*)::int as n from loyalty_ledger where member_id = $1 and action = 'showcase'
              and date_trunc('month', created_at at time zone 'Indian/Maldives') = date_trunc('month', now() at time zone 'Indian/Maldives')`, [m.id])
        if (c.n >= int(L.actions.showcase_per_month)) break
        if (await award(client, L, m, 'showcase', `showcase:${s.id}`, 'Build Showcase photo')) awarded++
      }

      // Referrals: once the friend's first order has cleared the return window,
      // and only for a friend at a different delivery address
      if (int(L.actions.referral) > 0) {
        const { rows: friends } = await client.query(
          `select f.id, f.name from loyalty_members f
            where f.referred_by = $1 and not f.closed
              and exists (select 1 from loyalty_ledger l where l.member_id = f.id and l.kind = 'order' and l.status = 'active')
              and not exists (select 1 from loyalty_ledger l where l.member_id = $1 and l.ref = 'referral:' || f.id)`, [m.id])
        for (const f of friends) {
          const same = await client.query(
            `select 1 from customers a, customers b
              where right(regexp_replace(coalesce(a.phone, ''), '\\D', '', 'g'), 7) = $1
                and right(regexp_replace(coalesce(b.phone, ''), '\\D', '', 'g'), 7) = (select phone from loyalty_members where id = $2)
                and nullif(lower(trim(a.address)), '') = lower(trim(b.address)) limit 1`, [m.phone, f.id])
          if (same.rowCount) continue
          const { rows: [c] } = await client.query(
            `select count(*)::int as n from loyalty_ledger where member_id = $1 and action = 'referral' and created_at > now() - interval '12 months'`, [m.id])
          if (c.n >= int(L.actions.referral_per_year)) break
          if (await award(client, L, m, 'referral', `referral:${f.id}`, `Referred ${f.name || 'a friend'}`)) awarded++
        }
      }
    })
  }
  return { awarded }
}

// ── the nightly steps ───────────────────────────────────────────────────────

async function activate() {
  const r = await db.query(`update loyalty_ledger set status = 'active' where status = 'pending' and available_at <= now()`)
  return r.rowCount
}

async function convert(L, notes) {
  const per = int(L.voucher_points)
  if (per <= 0) return 0
  const { rows } = await db.query(
    `select member_id, sum(points)::int as balance from loyalty_ledger where status = 'active'
      group by member_id having sum(points) >= $1`, [per])
  let made = 0
  for (const r of rows) {
    const n = Math.floor(r.balance / per)
    await db.withTransaction(async client => {
      const ref = `voucher:${crypto.randomUUID()}`
      await addRow(client, { member_id: r.member_id, kind: 'voucher', points: -n * per, status: 'active', ref,
        note: `${n} × MVR ${L.voucher_value} voucher${n > 1 ? 's' : ''}` })
      for (let i = 0; i < n; i++) {
        const v = await issueVoucher(client, L, r.member_id, { value: L.voucher_value, source: 'points', ref: `${ref}:${i}` })
        if (v) { made++; notes.push({ member_id: r.member_id, kind: 'voucher', voucher: v }) }
      }
    })
  }
  return made
}

async function expireVouchers() {
  const r = await db.query(`update loyalty_vouchers set status = 'expired' where status = 'active' and expires_at < now()`)
  return r.rowCount
}

// A tier is for life: it only ever goes up, and its unlock voucher is given once
async function tiers(L, notes) {
  const { rows: members } = await db.query(
    `select lm.* from loyalty_members lm left join app_users u on u.id = lm.user_id
      where not lm.closed ${noStaff(L)}`)
  let up = 0
  for (const m of members) {
    const { qualifying } = await totals(db, m.id)
    const next = tierForPoints(L, qualifying)
    if (next <= tierIndex(L, m.tier)) continue
    up++
    const t = L.tiers[next]
    await db.withTransaction(async client => {
      await client.query('update loyalty_members set tier = $2, tier_since = now(), tier_review_at = null where id = $1', [m.id, t.key])
      if (num(t.unlock) > 0) {
        const v = await issueVoucher(client, L, m.id, { value: num(t.unlock), source: 'tier', ref: `tier:${t.key}`, note: `${t.name} unlocked` })
        if (v) notes.push({ member_id: m.id, kind: 'tier', tier: t, voucher: v })
      }
    })
  }
  return { up }
}

// Birthday vouchers: good for the member's birthday only, 00:00 to 23:59 where
// they live, by the server's clock. Runs every 15 minutes, so the voucher
// lands just after midnight there.
async function birthdays(L, notes) {
  const { rows } = await db.query(
    `select lm.* from loyalty_members lm left join app_users u on u.id = lm.user_id
      where not lm.closed and lm.birthday_month is not null and lm.birthday_day is not null ${noStaff(L)}`)
  let made = 0
  for (const m of rows) {
    const today = localDay(regionTz(m.region))
    if (!birthdayToday(m, today)) continue
    const t = L.tiers[tierIndex(L, m.tier)]
    if (!(num(t.birthday) > 0)) continue
    const v = await issueVoucher(db, L, m.id, { kind: 'percent', value: num(t.birthday), source: 'birthday', ref: `birthday:${today.year}`, expiresAt: today.end, note: 'Happy birthday!' })
    if (v) { made++; notes.push({ member_id: m.id, kind: 'birthday', voucher: v }) }
  }
  return made
}

// Vouchers about to run out, said once a week before
async function expiringSoon(notes) {
  const { rows } = await db.query(
    `update loyalty_vouchers set note = coalesce(note, '') || ' · reminded'
      where status = 'active' and expires_at between now() + interval '6 days' and now() + interval '7 days'
        and coalesce(note, '') not like '%reminded%' returning *`)
  for (const v of rows) notes.push({ member_id: v.member_id, kind: 'expiring', voucher: v })
  return rows.length
}

// ── telling members ─────────────────────────────────────────────────────────

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const vLabel = v => v.kind === 'percent' ? `${num(v.value)}% off` : `MVR ${num(v.value)}`
const vDate = d => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Indian/Maldives' })

function message(L, n) {
  const v = n.voucher
  const until = `Use it by ${vDate(v.expires_at)} — code ${v.code}.`
  if (n.kind === 'voucher') return { subject: `Your ${vLabel(v)} ${L.club} voucher is ready`, text: `Your ${L.points_name} just turned into a ${vLabel(v)} voucher. ${until}` }
  if (n.kind === 'tier') return { subject: `Welcome to ${n.tier.name}!`, text: `You've reached ${n.tier.name} in the ${L.club}, and it's yours for life. Here's a ${vLabel(v)} voucher to celebrate. ${until}` }
  if (n.kind === 'birthday') return { subject: 'Happy birthday from Bricks & Joy!', text: `Happy birthday! Enjoy ${vLabel(v)} one order today — it's good until midnight. Code ${v.code}.` }
  return { subject: `Your ${vLabel(v)} voucher runs out in 7 days`, text: `A reminder: your ${vLabel(v)} ${L.club} voucher expires on ${vDate(v.expires_at)}. Code ${v.code}.` }
}

// A few toys for the birthday email: in stock, with a photo, the featured and
// best-selling ones first
let treatCache = null
async function treats() {
  if (treatCache && treatCache.at > Date.now() - 10 * 60e3) return treatCache.rows
  const { rows } = await db.query(
    `select id, name, photo_url, sell_price, sale_price from shop_products
      where stock_qty > 0 and coalesce(photo_url, '') <> ''
      order by coalesce(featured, false) desc, best_rank nulls last, created_at desc limit 3`).catch(() => ({ rows: [] }))
  treatCache = { at: Date.now(), rows }
  return rows
}
async function business() {
  const { rows: [s] } = await db.query('select data from site_settings where id = 1').catch(() => ({ rows: [] }))
  return { name: 'Bricks & Joy', ...(s?.data?.business || {}) }
}

// The voucher, new level and running-out emails
function clubEmail(L, n, name, link, biz) {
  const v = n.voucher, worth = vLabel(v), day = vDate(v.expires_at)
  const hi = `Hi ${esc(name || 'there')}!`
  const [title, lead] = {
    voucher: [`Your ${worth} voucher is ready.`, `${hi} Your ${esc(L.points_name)} just turned into a ${worth} voucher.`],
    tier: [`Welcome to ${n.tier?.name}!`, `${hi} You've reached ${esc(n.tier?.name)} in the ${esc(L.club)}, and it's yours for life. Here's a ${worth} voucher to celebrate.`],
    expiring: [`Your ${worth} voucher runs out in 7 days.`, `${hi} A reminder to use your ${esc(L.club)} voucher before it goes.`],
  }[n.kind]
  const perks = n.kind === 'tier' && n.tier.perks?.length
    ? light.para(`<b style="color:${light.C.INK}">What you get at ${esc(n.tier.name)}</b><br>${n.tier.perks.map(p => `&bull; ${esc(p)}`).join('<br>')}`) : ''
  return light.page({
    title, biz, face: { voucher: 'in-love', tier: 'star-eyes', expiring: 'surprised' }[n.kind], preheader: `Use it by ${day}. Code ${v.code}.`,
    body: light.para(lead)
      + light.codeCard(`${worth} voucher`, v.code, `Use it by ${day}`)
      + light.para(`Sign in and tick the voucher at checkout, or type the code in the discount box.`)
      + perks + light.button(link, `See my ${L.club}`),
  })
}

async function tell(L, notes) {
  let sent = 0
  for (const n of notes) {
    const { rows } = await db.query(
      `select lm.phone, lm.name, lm.region, u.email from loyalty_members lm left join app_users u on u.id = lm.user_id where lm.id = $1`, [n.member_id])
    const m = rows[0]
    if (!m) continue
    const { subject, text } = message(L, n)
    const link = `${SITE()}/account`
    let ok = false
    if (m.email && !/@phone\./.test(m.email) && n.kind === 'birthday') {
      // The birthday has its own designed email
      const mail = birthdayEmail({ name: m.name, voucher: n.voucher, club: L.club, region: REGIONS[m.region] ? m.region : 'Maldives', tz: regionTz(m.region), toys: await treats(), biz: await business() })
      const r = await sendEmail({ to: m.email, ...mail, idempotencyKey: `birthday/${n.voucher.code}` }).catch(() => ({ ok: false }))
      ok = r.ok
    } else if (m.email && !/@phone\./.test(m.email)) {
      const r = await sendEmail({
        to: m.email, subject, text: `Hi ${m.name || 'there'},\n\n${text}\n\nSee your ${L.club}: ${link}\n\nBricks & Joy`,
        html: clubEmail(L, n, m.name, link, await business()),
      }).catch(() => ({ ok: false }))
      ok = r.ok
    }
    if (!ok) ok = !(await sendSms({ to: m.phone, message: `Bricks & Joy: ${text}` }).catch(() => ({ error: true }))).error
    if (ok) sent++
  }
  return sent
}

// ── the runs ────────────────────────────────────────────────────────────────

// Often: points for new orders and bonuses, and vouchers held by orders
async function quick() {
  const L = await config()
  const orders = await syncOrders(L)
  const actions = await syncActions(L)
  const notes = []
  const birthdaysMade = await birthdays(L, notes)
  if (notes.length) await tell(L, notes)
  return { orders, actions, birthdays: birthdaysMade }
}

// Nightly: everything, in the order the rules need
async function nightly() {
  const L = await config()
  const notes = []
  const out = {
    orders: await syncOrders(L),
    actions: await syncActions(L),
    activated: await activate(),
    vouchersMade: await convert(L, notes),
    vouchersExpired: await expireVouchers(),
    tiers: await tiers(L, notes),
    reminders: await expiringSoon(notes),
  }
  out.told = await tell(L, notes)
  return out
}

// ── for the shop and the back office ────────────────────────────────────────

async function summary(memberId, L) {
  L = L || await config()
  const { rows: [m] } = await db.query('select * from loyalty_members where id = $1', [memberId])
  if (!m) return null
  const t = await totals(db, memberId)
  const ti = tierIndex(L, m.tier)
  const qi = tierForPoints(L, t.qualifying)
  const { rows: vouchers } = await db.query(
    `select id, code, kind, value, source, status, issued_at, expires_at, invoice, used_at from loyalty_vouchers
      where member_id = $1 order by (status = 'active') desc, expires_at desc limit 50`, [memberId])
  const { rows: history } = await db.query(
    `select id, kind, action, base_points, points, status, invoice, available_at, expires_at, note, created_at
       from loyalty_ledger where member_id = $1 order by created_at desc, id desc limit 100`, [memberId])
  const { rows: shots } = await db.query(
    `select id, photo_url, caption, status, created_at from loyalty_submissions where member_id = $1 order by created_at desc limit 20`, [memberId])
  const { rows: [ref] } = await db.query(`select count(*)::int as n from loyalty_members where referred_by = $1`, [memberId])
  return {
    member: { id: m.id, phone: m.phone, name: m.name, birthday_month: m.birthday_month, birthday_day: m.birthday_day, region: m.region || 'Maldives', opt_in: m.opt_in,
      referral_code: m.referral_code, joined_at: m.joined_at, tier_since: m.tier_since,
      user_id: m.user_id, joined_via: m.joined_via, closed: m.closed, note: m.note },
    balance: t.balance, pending: t.pending, qualifying: t.qualifying,
    tier: L.tiers[ti], tierIndex: ti, earnedTier: L.tiers[qi],
    nextTier: L.tiers[ti + 1] || null,
    toNextVoucher: Math.max(0, L.voucher_points - Math.max(0, t.balance)),
    vouchers, history, showcase: shots, referred: ref.n,
    engagementLeft: await engagementLeft(db, L, memberId),
  }
}

// What the shop may know about the programme
function publicRules(L) {
  return {
    enabled: !!L.enabled, club: L.club, points_name: L.points_name,
    earn_per_mvr: L.earn_per_mvr, voucher_points: L.voucher_points, voucher_value: L.voucher_value,
    voucher_days: L.voucher_days, pending_days: L.pending_days,
    min_order: L.min_order, max_vouchers: L.max_vouchers, actions: L.actions, engagement_cap: L.engagement_cap,
    tiers: L.tiers.map(t => ({ key: t.key, name: t.name, min: t.min, multiplier: t.multiplier, unlock: t.unlock, birthday: t.birthday, perks: t.perks || [] })),
  }
}

// ── checkout ────────────────────────────────────────────────────────────────

// The discount a list of voucher codes gives on this cart. Locks the vouchers
// so the same one cannot go on two orders at once.
async function voucherDiscount(client, { userId, role, codes, subtotal }) {
  const list = [...new Set((Array.isArray(codes) ? codes : []).map(c => String(c || '').trim().toUpperCase()).filter(Boolean))]
  if (!list.length) return { discount: 0, vouchers: [] }
  const L = await config(client)
  if (!L.enabled && role !== 'staff') throw new Refusal(`The ${L.club} is not open yet`)
  if (!userId) throw new Refusal('Sign in to use your vouchers')
  if (list.length > int(L.max_vouchers)) throw new Refusal(int(L.max_vouchers) === 1 ? 'Only one voucher per order' : `Up to ${L.max_vouchers} vouchers per order`)
  if (subtotal < num(L.min_order)) throw new Refusal(`Vouchers need an order of at least MVR ${num(L.min_order)}`)
  const { rows } = await client.query(
    `select v.* from loyalty_vouchers v join loyalty_members m on m.id = v.member_id
      where m.user_id = $1 and not m.closed and v.code = any($2) and v.status = 'active' and v.expires_at > now()
      for update of v`, [userId, list])
  if (rows.length !== list.length) throw new Refusal('One of your vouchers can no longer be used — please refresh and pick again', 409)
  if (rows.filter(v => v.kind === 'percent').length > 1) throw new Refusal('Only one birthday discount per order')
  const raw = rows.reduce((s, v) => s + (v.kind === 'percent' ? subtotal * Math.min(100, num(v.value)) / 100 : num(v.value)), 0)
  return { discount: round2(Math.min(subtotal, raw)), vouchers: rows }
}

async function reserveVouchers(client, vouchers, invoice) {
  if (!vouchers.length) return
  await client.query(`update loyalty_vouchers set status = 'reserved', invoice = $2 where id = any($1)`, [vouchers.map(v => v.id), invoice])
}

module.exports = {
  DEFAULTS, Refusal, config, merge, normPhone, join, summary, pastOrders, claimPast, publicRules, REGIONS, parseBirthday,
  quick, nightly, voucherDiscount, reserveVouchers, issueVoucher, addRow, totals, business,
  _test: { syncOrders, syncActions, activate, convert, tiers, birthdays, localDay, birthdayToday },
}
