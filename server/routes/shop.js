// The shop's checkout, decided on the server.
//
// The browser used to write the order rows itself: it sent the price of every
// toy, the discount, the order date and the invoice number, and the database
// took its word for all of it. Anybody with the browser's developer tools
// could buy a MVR 1,200 set for MVR 1, give themselves any discount, backdate
// an order, or write "Slip amount matches ✓" into the note staff read.
//
// Now the browser only says WHAT it wants — which products, how many, where to
// deliver, which code to try — and everything that has a price or a date on it
// is worked out here, from the database:
//
//   price       from the toy (its sale price, or a running sale rule's, if there is one)
//   stock       checked against what is on the shelf right now
//   coupon      checked here with the real subtotal, capped at the subtotal
//   delivery    free (both options)
//   gift wrap   the fee from the back office settings
//   date        today in the Maldives, by the server's clock
//   invoice     made here, and checked to be unused
//   slip        must be a file this server's own upload endpoint created
//
// The rows go in inside one transaction, so a failure part-way leaves nothing.

const express = require('express')
const crypto = require('crypto')
const rateLimit = require('express-rate-limit')
const db = require('../db')
const r2 = require('../lib/r2')
const { notifyShopper, SITE } = require('../lib/orderMail')
const { notifyStaff, sendTest, postTest } = require('../lib/orderAlert')
const telegram = require('../lib/telegram')
const orderPost = require('../lib/orderPost')
const loyalty = require('../lib/loyalty')
const { visitor } = require('../lib/flood')

const router = express.Router()

// Placing orders is cheap to try and expensive to clean up after, so one address
// gets only so many an hour. Not a handful: a mobile network puts many customers
// behind the same address, and on a busy day 15 turned real shoppers away. An
// order that was refused (sold out, a missing detail) doesn't count.
const placeLimit = rateLimit({
  windowMs: 60 * 60 * 1000, max: Number(process.env.CHECKOUT_PER_HOUR || 60),
  keyGenerator: visitor, skipFailedRequests: true,
  standardHeaders: true, legacyHeaders: false,
  message: { data: null, error: { message: 'Too many orders from here — please try again later or message us on WhatsApp' } },
})

// Trying codes one after another is how a private code gets found.
const couponLimit = rateLimit({
  windowMs: 10 * 60 * 1000, max: Number(process.env.COUPON_TRIES_PER_10MIN || 40),
  keyGenerator: visitor,
  standardHeaders: true, legacyHeaders: false,
  message: { data: null, error: { message: 'Too many codes tried — please wait a few minutes' } },
})

const GIFT_WRAP_FEE_DEFAULT = 30
// Paid by transfer when the order arrives: no slip at checkout, unpaid until then.
// The wording has no "cash" in it on purpose: that word puts a sale in the cash drawer.
const TRANSFER_LATER = 'Transfer Upon Delivery'
const REVIEW_HOURS = 24           // how long staff have to check a website order
const MAX_SLIPS = 5
// Delivered to the door. Every other island, Villimalé included, goes by boat.
const ISLANDS = ['Malé', 'Hulhumalé']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// web-<uuid> is what a shopper's upload is named; web-slip-<uuid> is the same
// upload made by a signed-in staff member (who keeps the name the page asks for).
const SLIP_KEY = /^web-(?:slip-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|gif|heic|heif|avif|pdf)$/i

class Refusal extends Error {
  constructor(message, status = 400, code) { super(message); this.status = status; this.code = code }
}

const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0 }
const round2 = n => Math.round(n * 100) / 100
const money = n => `MVR ${round2(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`

// Free text from a stranger: a string, trimmed, no control characters, and no
// longer than the field could ever need.
function text(v, max) {
  if (v == null) return ''
  if (typeof v !== 'string' && typeof v !== 'number') throw new Refusal('Some of the details could not be read')
  // eslint-disable-next-line no-control-regex
  return String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max)
}

const effPrice = p => {
  const sell = num(p.sell_price), sale = num(p.sale_price)
  return sale > 0 && sale < sell ? sale : sell
}

// Today, as a date, in the Maldives — the date staff see the order under.
const maldivesToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Indian/Maldives' })

async function settings() {
  const { rows } = await db.query('select data from site_settings where id = 1')
  return (rows[0] && rows[0].data) || {}
}

// The coupon, asked of the same database function the shop has always used,
// but with the subtotal the server worked out. Returns the discount in MVR.
// A code can be for the dearer toys only (min_item_price): then it is worked out
// on those lines alone, and `covers` says which ones so the discount is recorded
// against them.
const everyLine = () => true
//
// A code works once for each customer: `who` is their account and phone number.
const phoneKey = p => loyalty.normPhone(p) || String(p || '').replace(/\D/g, '')
async function couponDiscount(client, code, lines, subtotal, who = {}) {
  if (!code) return { discount: 0, applied: null, covers: everyLine }
  const { rows } = await client.query('select * from validate_coupon($1, $2)', [code, subtotal])
  const row = rows[0]
  if (!row || !row.valid) throw new Refusal(row?.message ? `Discount code: ${row.message}` : 'That discount code is not valid')
  const c = await client.query('select id, min_item_price from coupons where lower(code) = lower(trim($1)) limit 1', [code])
  const couponId = c.rows[0]?.id
  const phone = phoneKey(who.phone)
  if (who.lock) {
    // Two orders sent in the same instant wait for each other here
    for (const k of [who.user, phone].filter(Boolean).map(k => `coupon:${couponId}:${k}`).sort()) {
      await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [k])
    }
  }
  if (who.user || phone) {
    const used = await client.query(
      `select 1 from coupon_uses u
        where u.coupon_id = $1 and u.given_back_at is null
          and (u.user_id = $2 or (length($3) >= 6 and u.phone = $3))
          and exists (select 1 from orders o where o.invoice_number = u.invoice and o.status is distinct from 'cancelled')
        limit 1`, [couponId, who.user || null, phone])
    if (used.rows.length) throw new Refusal('Discount code: You have already used this code. Each code works once per customer.')
  }
  const floor = Math.max(0, num(c.rows[0]?.min_item_price))
  const covers = l => l.price >= floor
  const base = round2(lines.filter(covers).reduce((s, l) => s + l.line, 0))
  if (!(base > 0)) throw new Refusal(`Discount code: This code is for toys of MVR ${floor.toLocaleString('en-US')} and above`)
  const value = Math.max(0, num(row.discount_value))
  const raw = row.discount_type === 'percent' ? base * Math.min(value, 100) / 100 : value
  const discount = round2(Math.min(base, raw))
  return { discount, applied: code.toUpperCase(), covers, couponId }
}

async function newInvoice(client) {
  for (let i = 0; i < 8; i++) {
    const inv = 'INV-' + String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
    const { rows } = await client.query('select 1 from orders where invoice_number = $1 limit 1', [inv])
    if (!rows.length) return inv
  }
  return 'INV-' + Date.now().toString().slice(-8)
}

// Only a slip this server stored through its own public upload — named by us,
// web-<uuid> — and only at the address the server itself would give it. A link
// to anywhere else (another customer's slip, a page on another site) is refused.
async function checkSlip(url) {
  const s = typeof url === 'string' ? url.trim() : ''
  if (!s) throw new Refusal('Please attach your transfer slip first')
  let key = ''
  try { key = decodeURIComponent(s.split('?')[0].split('/').pop() || '') } catch { /* refused below */ }
  if (!SLIP_KEY.test(key) || r2.publicUrl(key) !== s) throw new Refusal('Please attach your transfer slip again')
  if (r2.configured()) {
    let there = false
    try { there = await r2.exists(key) } catch { there = true /* storage hiccup: staff still see the link */ }
    if (!there) throw new Refusal('Please attach your transfer slip again')
  }
  return s
}

// Only the columns this database actually has — older databases are missing a
// few, and an insert naming one of them would fail outright.
function pick(table, row) {
  const out = {}
  for (const [k, v] of Object.entries(row)) if (db.hasColumn(table, k)) out[k] = v
  return out
}

async function insert(client, table, row) {
  const r = pick(table, row)
  const cols = Object.keys(r)
  const sql = `insert into ${db.quote(table)} (${cols.map(db.quote).join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})`
  await client.query(sql, cols.map(c => r[c]))
}

// ── read the request ────────────────────────────────────────────────────────
// One slip, or several: a transfer that came out short is paid with a second.
function readSlipUrls(b) {
  const list = Array.isArray(b.slipUrls) ? b.slipUrls : [b.slipUrl]
  return list.filter(u => typeof u === 'string' && u.trim()).map(u => u.trim().slice(0, 600)).slice(0, MAX_SLIPS)
}

// A transfer slip pays for one order. The same file sent twice would pass for
// two payments.
async function slipsUnused(client, urls) {
  if (!urls.length) return
  // One order at a time per slip: sent on ten orders in the same instant, each
  // would look before any of the others had been saved
  for (const u of [...urls].sort()) await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [u])
  const q = db.hasTable('order_slips')
    ? 'select 1 from orders where transfer_slip_url = any($1) union all select 1 from order_slips where url = any($1) limit 1'
    : 'select 1 from orders where transfer_slip_url = any($1) limit 1'
  const used = await client.query(q, [urls])
  if (used.rows.length) throw new Refusal('That slip has already been used for another payment — please attach the slip for this one')
}

function readOrder(body) {
  const b = body && typeof body === 'object' ? body : {}

  const raw = Array.isArray(b.items) ? b.items : []
  if (!raw.length) throw new Refusal('Your cart is empty')
  if (raw.length > 50) throw new Refusal('That is more items than one order can take — please split it')
  const qtyById = new Map()
  for (const it of raw) {
    const id = String(it && it.id || '')
    const qty = Number(it && it.qty)
    if (!UUID.test(id)) throw new Refusal('One of the items in your cart is no longer available')
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) throw new Refusal('Please check the quantities in your cart')
    qtyById.set(id, (qtyById.get(id) || 0) + qty)
  }

  const via = b.via === 'boat' ? 'boat' : b.via === 'male' ? 'male' : ''
  const o = {
    items: [...qtyById].map(([id, qty]) => ({ id, qty })),
    name: text(b.name, 120),
    phone: text(b.phone, 40),
    email: text(b.email, 200).toLowerCase(),
    news: b.news === true,
    via,
    island: text(b.island, 40),
    address: text(b.address, 300).replace(/[\s,]+$/, ''),   // the island is added after a comma
    landmark: text(b.landmark, 200),
    boatName: text(b.boatName, 120),
    boatPhone: text(b.boatPhone, 40),
    boatTime: text(b.boatTime, 40),
    boatSpot: text(b.boatSpot, 200),
    giftWrap: b.giftWrap === true,
    giftNote: text(b.giftNote, 500),
    note: text(b.note, 500),              // anything they asked for, change for cash included
    coupon: text(b.coupon, 60),
    // Joy Club voucher codes the shopper ticked
    vouchers: (Array.isArray(b.vouchers) ? b.vouchers : []).slice(0, 5).map(v => text(v, 20)).filter(Boolean),
    payMethod: ['cash', 'bank', 'transfer_later'].includes(b.payMethod) ? b.payMethod : '',
    slipUrls: readSlipUrls(b),
    // What the toys came to on the shopper's screen: only ever compared, never charged
    seenSubtotal: b.seenSubtotal == null ? null : num(b.seenSubtotal),
    slipAmount: b.slipAmount == null || b.slipAmount === '' ? null : num(b.slipAmount),
  }

  const missing = []
  if (!o.name) missing.push('name')
  if (!/^[+\d][\d\s-]{5,}$/.test(o.phone)) missing.push('contact number')
  if (o.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o.email)) missing.push('a valid email')
  if (!o.via) missing.push('delivery option')
  if (o.via === 'male') {
    // a checkout opened before Villimalé moved to boats can still offer it
    if (o.island === 'Villimalé') throw new Refusal('We deliver to Villimalé by boat. Please refresh the page, choose Boats and add your boat details')
    if (!ISLANDS.includes(o.island)) missing.push('island')
    if (!o.address) missing.push('address')
  }
  if (o.via === 'boat') {
    if (!o.boatName) missing.push('boat name')
    if (!o.boatPhone) missing.push('boat phone number')
    if (!o.boatTime || Number.isNaN(Date.parse(o.boatTime))) missing.push('departure time')
    if (!o.boatSpot) missing.push('boat location')
    if (!o.island) missing.push('the island it is going to')
  }
  if (!o.payMethod) missing.push('payment method')
  if (missing.length) throw new Refusal(`Please add your ${missing.join(', ')}`)
  return o
}

// ── preview a coupon ────────────────────────────────────────────────────────
// What the summary shows before ordering. Same rules as placing the order,
// with the subtotal worked out here from the cart — the browser's own sum is
// never asked for.
router.post('/coupon', couponLimit, async (req, res) => {
  try {
    const code = text(req.body?.code, 60)
    if (!code) throw new Refusal('Enter a code')
    const items = readOrder({ ...req.body, name: 'x', phone: '000000', via: 'male', island: ISLANDS[0], address: 'x', payMethod: 'cash' }).items
    const { lines, subtotal } = await priceCart(db, items)
    const { discount, applied } = await couponDiscount(db, code, lines, subtotal,
      { user: req.auth.userId, phone: text(req.body?.phone, 40) })
    res.json({ data: { code: applied, discount, subtotal }, error: null })
  } catch (e) {
    if (e instanceof Refusal) return res.status(e.status).json({ data: null, error: { message: e.message } })
    console.error('[shop] coupon check failed:', e.message)
    res.status(500).json({ data: null, error: { message: 'Could not check that code — please try again' } })
  }
})

async function priceCart(client, items, lock = false) {
  // The rows are locked in one fixed order. Two carts with the same two toys the
  // other way round would otherwise each hold what the other is waiting for.
  const ids = items.map(i => i.id)
  const { rows } = await client.query(
    lock
      ? `select p.id, p.name, p.stock_qty, p.sell_price, p.photo_url,
                sale_price_now(p.sell_price, p.sale_price, p.category) as sale_price
           from products p
          where p.id = any($1::uuid[]) and coalesce(p.discontinued, false) = false
          order by p.id for update`
      : 'select id, name, stock_qty, sell_price, sale_price, photo_url from shop_products where id = any($1::uuid[])',
    [ids]
  )
  const byId = new Map(rows.map(r => [r.id, r]))
  // Stock only leaves the shelf when an order is dispatched, so toys that are
  // already promised to orders still waiting (under review, or created) are not
  // free to sell again. Counted while the product rows are locked, so two
  // shoppers can never both get the last one.
  const held = new Map()
  if (lock && rows.length) {
    const r = await client.query(
      `select product_id, coalesce(sum(qty), 0)::int as qty from orders
        where product_id = any($1::uuid[]) and status in ('review', 'created')
          and coalesce(stock_deducted, false) = false
        group by product_id`, [rows.map(x => x.id)])
    for (const h of r.rows) held.set(h.product_id, Number(h.qty) || 0)
  }
  const lines = items.map(it => {
    const p = byId.get(it.id)
    if (!p) throw new Refusal('One of the items in your cart is no longer available — please check your cart', 409)
    const stock = Math.max(0, Math.floor(num(p.stock_qty)) - (held.get(p.id) || 0))
    if (stock < it.qty) {
      throw new Refusal(stock > 0
        ? `Only ${stock} of “${p.name}” left — please change the quantity in your cart`
        : `“${p.name}” has just sold out — please remove it from your cart`, 409)
    }
    const price = round2(effPrice(p))
    if (!(price > 0)) throw new Refusal(`“${p.name}” cannot be bought online right now`, 409)
    return { id: p.id, name: p.name, qty: it.qty, price, line: round2(price * it.qty), photo: p.photo_url || null }
  })
  return { lines, subtotal: round2(lines.reduce((s, l) => s + l.line, 0)) }
}

// ── place the order ─────────────────────────────────────────────────────────
// The browser sends a one-off key with each attempt. A double tap, or a retry
// after a slow connection, carries the same key, so it gets the first order's
// answer back instead of making a second order.
const attempts = new Map()   // key -> { promise, at }
function once(key, make) {
  const now = Date.now()
  for (const [k, v] of attempts) if (now - v.at > 10 * 60 * 1000) attempts.delete(k)
  if (key && attempts.has(key)) return { promise: attempts.get(key).promise, fresh: false }
  const promise = make()
  if (key) {
    attempts.set(key, { promise, at: now })
    promise.catch(() => attempts.delete(key))   // a refused order may be tried again
  }
  return { promise, fresh: true }
}

router.post('/checkout', placeLimit, async (req, res) => {
  const attemptKey = typeof req.body?.requestId === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(req.body.requestId) ? req.body.requestId : null
  let o
  try { o = readOrder(req.body) } catch (e) {
    if (e instanceof Refusal) return res.status(e.status).json({ data: null, error: { message: e.message } })
    throw e
  }
  const { role, userId } = req.auth
  const user = role === 'customer' || role === 'staff' ? userId : null

  try {
    const conf = await settings()
    // While the shop is still "coming soon", only staff (testing) can order.
    // The ?preview=on switch only changes what the browser shows; it is not a
    // way past this.
    if (conf.live !== true && role !== 'staff') throw new Refusal('The shop is not open for orders yet', 403)
    const cash = o.payMethod === 'cash'
    const transferLater = o.payMethod === 'transfer_later'
    const payLater = cash || transferLater     // settled at the door, so no slip yet
    if (!payLater && !o.slipUrls.length) throw new Refusal('Please attach your transfer slip first')
    const slipUrls = payLater ? [] : await Promise.all(o.slipUrls.map(checkSlip))
    if (new Set(slipUrls).size !== slipUrls.length) throw new Refusal('The same slip was attached twice')
    const slipUrl = slipUrls[0] || null
    const reviewUntil = new Date(Date.now() + REVIEW_HOURS * 3600 * 1000)
    const wrapFee = o.giftWrap ? Math.max(0, num(conf.gift_wrap_fee ?? GIFT_WRAP_FEE_DEFAULT)) : 0

    const run = once(attemptKey, () => db.withRetry(async client => {
      await slipsUnused(client, slipUrls)
      const { lines, subtotal } = await priceCart(client, o.items, true)
      // A sale can start or end while the checkout page is open. They are told,
      // rather than charged something other than the total they were looking at.
      if (o.seenSubtotal != null && Math.abs(o.seenSubtotal - subtotal) >= 0.01) {
        throw new Refusal('A price in your basket has just changed because a sale started or ended. Your basket now shows the new prices, so please check the total and place the order again. If you have already sent a transfer, message us and we will sort it out.', 409, 'prices_changed')
      }
      // The toys leave the shelf as the order is placed (the rows are locked, so
      // two shoppers cannot both take the last one). They go back if the order is
      // cancelled or deleted.
      for (const l of lines) await client.query('select * from adjust_stock($1::uuid, $2::int)', [l.id, -l.qty])
      let { discount: couponOff, applied, covers, couponId } = await couponDiscount(client, o.coupon, lines, subtotal,
        { user, phone: o.phone, lock: true })
      // Joy Club vouchers come off the toys, like a coupon, and are held by the
      // order until it is delivered (or given back if it is cancelled)
      let joy = await loyalty.voucherDiscount(client, { userId: user, role, codes: o.vouchers, subtotal })
      // A promo code and vouchers never add up: the order gets whichever takes
      // more off. On a tie the code is used, and vouchers not used stay theirs.
      if (applied && joy.vouchers.length) {
        if (joy.discount > couponOff) { couponOff = 0; applied = null; covers = everyLine }
        else joy = { discount: 0, vouchers: [] }
      }
      const discount = round2(Math.min(subtotal, couponOff + joy.discount))
      const total = round2(Math.max(0, subtotal + wrapFee - discount))
      const invoice = await newInvoice(client)
      const orderDate = maldivesToday()
      const boat = o.via === 'boat'
      const when = boat ? new Date(o.boatTime).toLocaleString('en-GB', { timeZone: 'Indian/Maldives', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : ''
      const addr = boat ? `${[o.address, o.island].filter(Boolean).join(', ')} (by boat: ${o.boatName} — ${o.boatSpot})` : [o.address, o.island].filter(Boolean).join(', ')
      const payLabel = cash ? 'Cash' : transferLater ? TRANSFER_LATER : 'Bank Transfer'

      // What the shopper's own phone read off the slip is a hint, nothing more —
      // it is worded so nobody mistakes it for a check.
      const slipHint = cash ? 'Payment: Cash on delivery'
        : transferLater ? 'Payment: Transfer upon delivery'
        : o.slipAmount != null
          ? `Slip attached — shopper's device read ${money(o.slipAmount)}${Math.abs(o.slipAmount - total) < 1 ? '' : ' (does not match the total)'}; check the slip`
          : 'Slip attached — check the amount'

      const extras = [
        boat ? 'Website order · 🚤 BOAT delivery' : `Website order · ${o.island}`,
        `Phone: ${o.phone}`,
        boat ? `Going to: ${[o.address, o.island].filter(Boolean).join(', ')}` : '',
        boat ? `Boat: ${o.boatName}` : '',
        boat ? `Departs: ${when}` : '',
        boat ? `Boat location: ${o.boatSpot}` : '',
        boat ? `Boat phone: ${o.boatPhone}` : '',
        !boat && o.landmark ? `Landmark: ${o.landmark}` : '',
        o.email ? `Email: ${o.email}${o.news ? ' (wants news & offers)' : ''}` : '',
        o.giftWrap ? (wrapFee > 0 ? `Gift wrap +${money(wrapFee)}` : 'Gift wrap (free)') : '',
        o.giftWrap && o.giftNote ? `Wrapping: ${o.giftNote}` : '',
        o.note ? `Customer note: ${o.note}` : '',
        `Delivery: ${boat ? 'Boat' : 'Within Malé area'} — free`,
        // The order keeps its own address. The customer's record only has the
        // latest one, so a second order (a gift, say) used to change where the
        // first one was going.
        !boat ? `Address: ${addr}` : '',
        applied ? `Coupon ${applied} −${money(couponOff)}` : '',
        joy.vouchers.length ? `Joy Club voucher${joy.vouchers.length > 1 ? 's' : ''} ${joy.vouchers.map(v => v.code).join(', ')} −${money(joy.discount)}` : '',
        `Amount to pay ${money(total)}`,
        slipHint,
      ].filter(Boolean).join(' · ')

      // The customer record. A signed-in shopper's own row is updated; a guest
      // gets a fresh one with an id we choose.
      // A guest who has ordered before (same phone number) goes onto the record
      // they already have, instead of getting a new customer every time. Accounts
      // are never matched this way, so nobody can attach an order to someone's
      // login by typing their number.
      let known = null
      const digits = o.phone.replace(/[^0-9]/g, '')
      if (!user && digits.length >= 7) {
        const noAccount = db.hasTable('customer_profiles') ? 'and not exists (select 1 from customer_profiles cp where cp.id = c.id)' : ''
        const r = await client.query(
          `select c.id from customers c
            where regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g') = $1 ${noAccount}
            order by c.id limit 1`, [digits])
        known = r.rows[0]?.id || null
      }
      const customerId = user || known || crypto.randomUUID()
      const cust = pick('customers', {
        id: customerId, name: o.name, phone: o.phone, email: o.email || null,
        address: addr, landmark: (!boat && o.landmark) || null,
        news_opt_in: !!(o.news && o.email),
      })
      if (user) {
        const cols = Object.keys(cust)
        const upd = cols.filter(c => c !== 'id')
        await client.query(
          `insert into customers (${cols.map(db.quote).join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})
           on conflict (id) do update set ${upd.map(c => `${db.quote(c)} = excluded.${db.quote(c)}`).join(', ')}`,
          cols.map(c => cust[c])
        )
      } else if (known) {
        // Keep their name and phone as they are and refresh where this order is
        // going. Anybody can type somebody else's number, so an email already on
        // the record is never replaced from here.
        const sets = [], vals = []
        const add = (col, v) => { if (db.hasColumn('customers', col)) { vals.push(v); sets.push(`${db.quote(col)} = $${vals.length}`) } }
        add('address', addr)
        if (!boat) add('landmark', o.landmark || null)
        if (o.email) {
          vals.push(o.email)
          const n = `$${vals.length}::text`
          if (o.news && db.hasColumn('customers', 'news_opt_in')) sets.push(`news_opt_in = coalesce(news_opt_in, false) or coalesce(nullif(email, ''), ${n}) = ${n}`)
          sets.push(`email = coalesce(nullif(email, ''), ${n})`)
        }
        if (sets.length) await client.query(`update customers set ${sets.join(', ')} where id = $${vals.length + 1}`, [...vals, known])
      } else {
        await insert(client, 'customers', { ...cust, notes: `Website order ${invoice}` })
      }

      // One row per toy, the discount shared out by value among the toys it is for.
      let given = 0
      const shared = round2(lines.filter(covers).reduce((s, l) => s + l.line, 0))
      const lastOne = lines.map(covers).lastIndexOf(true)
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i]
        const share = !covers(l) ? 0 : i === lastOne ? round2(discount - given) : round2(shared > 0 ? discount * (l.line / shared) : 0)
        given = round2(given + share)
        await insert(client, 'orders', {
          customer_id: customerId, customer_name: o.name,
          product_id: l.id, product_name: l.name, qty: l.qty, unit_price: l.price,
          discount: share,
          channel: 'Website', status: 'review', order_date: orderDate,
          invoice_number: invoice, payment_status: 'unpaid', payment_method: payLabel,
          transfer_slip_url: i === 0 ? slipUrl : null,
          slip_status: payLater ? null : 'review',
          review_until: reviewUntil, stock_deducted: true,
          fulfilment: 'delivery',
          boat: boat ? { island: o.island, address: o.address, name: o.boatName, phone: o.boatPhone, spot: o.boatSpot, time: new Date(o.boatTime).toISOString() } : null,
          delivery_fee: 0, delivery_fee_covered: false,
          // The customer's note goes last: Orders reads it back from there for the driver
          special_request: i > 0 ? '' : [
            o.giftWrap ? (o.giftNote ? `Gift wrapping — ${o.giftNote}` : 'Gift wrapping') : '',
            o.note ? `Customer note: ${o.note}` : '',
          ].filter(Boolean).join(' · '),
          special_request_cost: 0, special_request_covered: false,
          notes: i === 0 ? extras : '',
        })
      }
      if (wrapFee > 0) {
        await insert(client, 'orders', {
          customer_id: customerId, customer_name: o.name,
          product_id: null, product_name: 'Gift wrapping', qty: 1, unit_price: wrapFee, discount: 0,
          channel: 'Website', status: 'review', order_date: orderDate,
          invoice_number: invoice, payment_status: 'unpaid', payment_method: payLabel,
          slip_status: payLater ? null : 'review', review_until: reviewUntil,
          fulfilment: 'delivery',
        })
      }
      for (const extra of slipUrls.slice(1)) {
        await insert(client, 'order_slips', { invoice_number: invoice, url: extra, state: 'review' })
      }

      // A signed-in shopper's details, remembered for next time.
      if (user && db.hasTable('customer_profiles')) {
        const prof = pick('customer_profiles', {
          id: user, email: o.email || null, full_name: o.name, phone: o.phone,
          ...(boat ? {} : { island: o.island, address: o.address, landmark: o.landmark }),
          updated_at: new Date(),
        })
        const cols = Object.keys(prof)
        await client.query(
          `insert into customer_profiles (${cols.map(db.quote).join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})
           on conflict (id) do update set ${cols.filter(c => c !== 'id').map(c => `${db.quote(c)} = excluded.${db.quote(c)}`).join(', ')}`,
          cols.map(c => prof[c])
        )
      }

      await loyalty.reserveVouchers(client, joy.vouchers, invoice)
      if (applied) await insert(client, 'coupon_uses', { coupon_id: couponId, invoice, user_id: user, phone: phoneKey(o.phone), name: o.name })

      const shown = lines.map(l => ({ name: l.name, qty: l.qty, price: l.price, line: l.line, photo: l.photo }))
      if (wrapFee > 0) shown.push({ name: 'Gift wrapping', qty: 1, price: wrapFee, line: wrapFee, wrap: true })
      return {
        invoice, total, subtotal, discount, wrapFee, name: o.name,
        date: orderDate, method: cash ? 'Cash on delivery' : transferLater ? 'Transfer upon delivery' : 'Bank transfer',
        delivery: boat ? `Boat — ${o.boatName}` : `Within Malé area — ${o.island}`,
        boat, place: [o.address, o.island].filter(Boolean).join(', '), boatName: boat ? o.boatName : null,
        lines: shown, email: o.email || null, phone: o.phone,
      }
    }))
    const out = await run.promise

    // Tell the shopper and the owners — after the answer, so a slow mail server
    // never holds up their confirmation page. Only once, however many times it
    // was sent.
    res.json({ data: out, error: null })
    if (run.fresh) {
      notifyShopper(cash ? 'placed_cash' : transferLater ? 'placed_transfer_later' : 'placed_bank', out, conf.business || {}).catch(() => {})
      notifyStaff(out, o)
    }
  } catch (e) {
    if (e instanceof Refusal || e instanceof loyalty.Refusal) return res.status(e.status).json({ data: null, error: { message: e.message, ...(e.code ? { code: e.code } : {}) } })
    console.error('[shop] checkout failed:', e.message)
    res.status(500).json({ data: null, error: { message: 'We could not place your order — please try again' } })
  }
})

// Staff: send a made-up "new order" email to whoever is set to get them.
router.post('/order-alert-test', async (req, res) => {
  try {
    if (req.auth.role !== 'staff') throw new Refusal('Not allowed', 403)
    const r = await sendTest()
    if (r.error === 'no_recipients') throw new Refusal('Add an email address and save first')
    if (!r.ok) throw new Refusal(`The email could not be sent (${r.error})`, 502)
    res.json({ data: { to: r.to }, error: null })
  } catch (e) { fail(res, e, 'order alert test') }
})

// Staff: the Telegram bot that posts new orders in the group. The answer is
// always how things stand now, never the token.
const TELEGRAM = {
  status: async () => ({ ok: true }),
  connect: body => telegram.connect(body.token),
  find: body => telegram.findGroup(body.group),
  topic: body => telegram.chooseTopic(Number.isInteger(body.topic) ? body.topic : undefined),
  test: async () => { const r = await postTest(); return { ...r, extra: { general: r.general } } },
  disconnect: () => telegram.disconnect(),
}
router.post('/telegram', async (req, res) => {
  try {
    if (req.auth.role !== 'staff') throw new Refusal('Not allowed', 403)
    const action = String(req.body?.action || '')
    if (!Object.hasOwn(TELEGRAM, action)) throw new Refusal('Unknown action')
    const r = await TELEGRAM[action](req.body)
    if (!r.ok) throw new Refusal(r.error)
    if (action !== 'status') await orderPost.hurry()
    res.json({ data: { ...await telegram.status(), waiting: await orderPost.waiting(), late: await orderPost.late(), ...r.extra }, error: null })
  } catch (e) { fail(res, e, 'telegram') }
})

// ── bank-transfer slip review ───────────────────────────────────────────────
// Staff look at the slip in the back office and either confirm the payment or
// ask for a new slip. Asking makes a one-off link; the shopper opens it, sees
// only their order number and the amount, and uploads a fresh slip.

const SLIP_LINK_DAYS = 14
const slipLimit = rateLimit({
  windowMs: 10 * 60 * 1000, max: 60, keyGenerator: visitor, standardHeaders: true, legacyHeaders: false,
  message: { data: null, error: { message: 'Too many tries — please wait a few minutes' } },
})
const fail = (res, e, what) => {
  if (e instanceof Refusal) return res.status(e.status).json({ data: null, error: { message: e.message } })
  console.error(`[shop] ${what} failed:`, e.message)
  res.status(500).json({ data: null, error: { message: 'Something went wrong — please try again' } })
}

// Everything the messages need about one invoice, from the database.
async function invoiceFacts(client, invoice) {
  const { rows } = await client.query(
    `select o.*, c.email as c_email, c.phone as c_phone, c.name as c_name, p.photo_url as p_photo
       from orders o left join customers c on c.id = o.customer_id left join products p on p.id = o.product_id
      where o.invoice_number = $1 order by o.created_at, o.id`, [invoice])
  if (!rows.length) throw new Refusal('That order was not found', 404)
  const live = rows.filter(r => r.status !== 'cancelled')
  const total = round2(live.reduce((s, r) => s + num(r.total_price) - num(r.discount), 0))
  const head = rows[0]
  const noteEmail = (rows.map(r => r.notes || '').join(' ').match(/Email:\s*([^\s·]+@[^\s·]+)/) || [])[1]
  return {
    rows,
    facts: {
      // What this order was placed with comes first: the customer record may have
      // been matched by phone number alone
      invoice, total, name: head.customer_name || head.c_name,
      email: noteEmail || head.c_email || null, phone: head.c_phone || null,
      date: head.order_date instanceof Date ? head.order_date.toISOString().slice(0, 10) : head.order_date,
      method: head.payment_method === 'Cash' ? 'Cash on delivery' : head.payment_method === TRANSFER_LATER ? 'Transfer upon delivery' : (head.payment_method || 'Bank transfer'),
      lines: live.map(r => ({ name: r.product_name, qty: r.qty, price: num(r.unit_price), line: round2(num(r.total_price) - num(r.discount)), photo: r.p_photo || null })),
    },
  }
}

// What happened, in words staff can act on.
const sentWhere = n => {
  if (n.email?.ok) return 'Email sent'
  if (n.sms?.ok) return n.email ? `Email failed (${n.email.error}) — SMS sent instead` : 'No email on file — SMS sent'
  const why = [n.email && `email: ${n.email.error}`, n.sms && `SMS: ${n.sms.error}`].filter(Boolean).join(', ')
  return `Not sent${why ? ` (${why})` : ' — no email or phone on file'}`
}

// Staff: confirm the payment, or ask for a new slip.
router.post('/slip-review', async (req, res) => {
  try {
    if (req.auth.role !== 'staff') throw new Refusal('Not allowed', 403)
    const invoice = text(req.body?.invoice, 40)
    const action = req.body?.action
    const reason = text(req.body?.reason, 300)
    const mode = req.body?.mode === 'add' ? 'add' : 'replace'
    if (!invoice) throw new Refusal('Which order?')
    if (action !== 'ok' && action !== 'resend') throw new Refusal('Unknown action')
    const conf = await settings()

    if (action === 'ok') {
      await db.query(
        `update orders set slip_status = 'ok', payment_status = 'paid', paid_at = coalesce(paid_at, now()),
                status = case when status = 'review' then 'created' else status end, review_until = null
          where invoice_number = $1 and status <> 'cancelled'`, [invoice])
      if (db.hasTable('order_slips')) await db.query(`update order_slips set state = 'ok' where invoice_number = $1 and state = 'review'`, [invoice])
      const { facts } = await invoiceFacts(db, invoice)
      const n = await notifyShopper('confirmed', facts, conf.business || {})
      return res.json({ data: { invoice, slip_status: 'ok', notified: sentWhere(n) }, error: null })
    }

    if (!reason) throw new Refusal('Say why the slip could not be accepted — the shopper sees it')
    const token = crypto.randomBytes(24).toString('base64url')
    const { facts } = await db.withTransaction(async client => {
      const f = await invoiceFacts(client, invoice)
      // An older link for the same order stops working: only the newest counts.
      await client.query('update slip_requests set used_at = now() where invoice_number = $1 and used_at is null', [invoice])
      await client.query('insert into slip_requests (token, invoice_number, reason, kind) values ($1, $2, $3, $4)', [token, invoice, reason, mode])
      await client.query(
        `update orders set slip_status = 'resend', payment_status = 'unpaid', paid_at = null,
                review_until = now() + interval '${REVIEW_HOURS} hours'
          where invoice_number = $1 and status <> 'cancelled'`, [invoice])
      return f
    })
    const link = `${SITE()}/upload-slip?t=${token}`
    const n = await notifyShopper(mode === 'add' ? 'more' : 'resend', { ...facts, reason, link }, conf.business || {})
    res.json({ data: { invoice, slip_status: 'resend', mode, link, notified: sentWhere(n) }, error: null })
  } catch (e) { fail(res, e, 'slip review') }
})

async function openRequest(client, token, lock = false) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new Refusal('This link is not valid', 404)
  const { rows } = await client.query(
    `select * from slip_requests where token = $1 ${lock ? 'for update' : ''}`, [token])
  const r = rows[0]
  if (!r) throw new Refusal('This link is not valid', 404)
  if (r.used_at) throw new Refusal('This link has already been used — if you still need to send a slip, message us on WhatsApp', 410)
  if (Date.now() - new Date(r.created_at).getTime() > SLIP_LINK_DAYS * 864e5) throw new Refusal('This link has expired — please message us on WhatsApp', 410)
  return r
}

// Reviews the shop shows: approved ones only, with just a first name and
// initial, never who wrote them. One toy's (`product`), or the newest from
// all toys for the home page, the ones with a photo of the finished build first.
const UUID_RE = /^[0-9a-f-]{36}$/i
router.post('/reviews', async (req, res) => {
  try {
    const product = String(req.body?.product || '')
    const one = UUID_RE.test(product)
    const { rows } = await db.query(
      `select r.id, r.product_id, r.rating, case when r.hide_comment then null else r.comment end as comment,
              r.photo_url, r.photos, r.hidden_photos, r.created_at, r.author_name,
              p.name as product_name, p.photo_url as product_photo
         from product_reviews r join products p on p.id = r.product_id
        where r.approved and not r.hidden and coalesce(p.discontinued, false) = false ${one ? 'and r.product_id = $1' : ''}
        order by ${one ? '' : "(coalesce(r.photo_url, '') <> '') desc,"} r.created_at desc
        limit ${one ? 50 : 12}`, one ? [product] : [])
    const shortName = n => {
      const w = String(n || '').trim().split(/\s+/).filter(Boolean)
      return w.length ? w[0] + (w.length > 1 ? ` ${w[w.length - 1][0].toUpperCase()}.` : '') : 'Customer'
    }
    res.json({ data: rows.map(({ author_name, hidden_photos, ...r }) => {
      // Pictures staff have hidden never leave the server
      const photos = (r.photos?.length ? r.photos : [r.photo_url]).filter(u => u && !(hidden_photos || []).includes(u))
      return { ...r, photos, photo_url: photos[0] || null, name: shortName(author_name) }
    }), error: null })
  } catch (e) { fail(res, e, 'reviews') }
})

// ── review links ───────────────────────────────────────────────────────────
// Staff make a link for a toy and send it to the customer. Opening it shows the
// toy, and takes stars, words and pictures, once. What comes in waits in the
// back office like every other review: nothing shows until staff publish it.
const REVIEW_LINK_DAYS = 90
const MAX_REVIEW_PHOTOS = 5
const REVIEW_PHOTO_KEY = /^web-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|gif|heic|heif|avif)$/i

router.post('/review-link', async (req, res) => {
  try {
    if (req.auth.role !== 'staff') throw new Refusal('Not allowed', 403)
    const product = String(req.body?.product || '')
    if (!UUID.test(product)) throw new Refusal('Pick the toy first')
    const { rows: [p] } = await db.query('select id from products where id = $1', [product])
    if (!p) throw new Refusal('That toy was not found', 404)
    const token = crypto.randomBytes(18).toString('base64url')
    await db.query('insert into review_requests (token, product_id, customer_name) values ($1, $2, $3)',
      [token, product, text(req.body?.name, 120) || null])
    res.json({ data: { token }, error: null })
  } catch (e) { fail(res, e, 'review link') }
})

async function openReviewLink(client, token, lock = false) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new Refusal('This link is not valid', 404)
  const { rows: [r] } = await client.query(
    `select r.*, p.name as product_name, p.photo_url as product_photo
       from review_requests r join products p on p.id = r.product_id
      where r.token = $1 ${lock ? 'for update of r' : ''}`, [token])
  if (!r) throw new Refusal('This link is not valid', 404)
  const old = Date.now() - new Date(r.created_at).getTime() > REVIEW_LINK_DAYS * 864e5
  if (r.used_at) {
    // Used: it now shows the review it brought in, which can be changed once
    const { rows: [v] } = await client.query(
      'select id, rating, comment, photo_url, photos, edited_at from product_reviews where id = $1', [r.review_id])
    if (!v) throw new Refusal('This link has already been used. Thank you for your review!', 410)
    return { ...r, review: v, canEdit: !v.edited_at && !old }
  }
  if (old) throw new Refusal('This link has expired. Please message us for a new one', 410)
  return r
}

router.post('/review-info', slipLimit, async (req, res) => {
  try {
    const r = await openReviewLink(db, req.body?.token)
    res.json({ data: { product: r.product_name, photo: r.product_photo, name: String(r.customer_name || '').split(/\s+/)[0],
      review: r.review ? { rating: r.review.rating, comment: r.review.comment || '', photos: r.review.photos?.length ? r.review.photos : [r.review.photo_url].filter(Boolean) } : null,
      canEdit: !!r.canEdit }, error: null })
  } catch (e) { fail(res, e, 'review link') }
})

// Only a picture this server's own upload endpoint stored, never an address somebody typed
async function checkReviewPhoto(url) {
  const s = typeof url === 'string' ? url.trim() : ''
  let key = ''
  try { key = decodeURIComponent(s.split('?')[0].split('/').pop() || '') } catch { /* refused below */ }
  let there = REVIEW_PHOTO_KEY.test(key) && r2.publicUrl(key) === s
  if (there && r2.configured()) {
    try { there = await r2.exists(key) } catch { /* storage hiccup: staff look at it anyway */ }
  }
  if (!there) throw new Refusal('Please add your picture again')
  return s
}

router.post('/review-submit', slipLimit, async (req, res) => {
  try {
    const b = req.body || {}
    const rating = Number(b.rating)
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new Refusal('Tap the stars to rate it')
    const raw = Array.isArray(b.photos) ? b.photos : []
    if (raw.length > MAX_REVIEW_PHOTOS) throw new Refusal(`Up to ${MAX_REVIEW_PHOTOS} pictures, please`)
    const comment = text(b.comment, 1000) || null
    const typed = text(b.name, 120)
    const email = text(b.email, 200).toLowerCase()
    const photos = [...new Set(await Promise.all(raw.map(checkReviewPhoto)))]
    await db.withTransaction(async client => {
      const r = await openReviewLink(client, b.token, true)
      if (r.review) {
        // `edit` is asked for by name, so pressing Send twice can't use it up
        if (b.edit !== true) throw new Refusal('This review has already been sent. Thank you!', 410)
        if (!r.canEdit) throw new Refusal('This review can’t be changed any more', 410)
        // Changed words and pictures are looked at again before the shop shows them
        await client.query(
          `update product_reviews set rating = $2, comment = $3, photo_url = $4, photos = $5, edited_at = now(),
                  approved = false, hidden = false, hide_comment = false, hidden_photos = '[]' where id = $1`,
          [r.review.id, rating, comment, photos[0] || null, JSON.stringify(photos)])
        return
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Refusal('Please check your email address')
      const { rows: [made] } = await client.query(
        `insert into product_reviews (product_id, author_name, rating, comment, photo_url, photos, may_use, approved, author_email)
         values ($1, $2, $3, $4, $5, $6, true, false, $7) returning id`,
        [r.product_id, r.customer_name || typed || 'Customer', rating, comment, photos[0] || null, JSON.stringify(photos), email])
      await client.query('update review_requests set used_at = now(), review_id = $2 where token = $1', [r.token, made.id])
    })
    res.json({ data: true, error: null })
  } catch (e) { fail(res, e, 'review') }
})

// Shopper: what the link is for. Only the order number, amount and reason.
router.post('/slip-info', slipLimit, async (req, res) => {
  try {
    const r = await openRequest(db, req.body?.token)
    const { facts } = await invoiceFacts(db, r.invoice_number)
    res.json({ data: { invoice: facts.invoice, total: facts.total, reason: r.reason, kind: r.kind || 'replace', name: String(facts.name || '').split(/\s+/)[0] }, error: null })
  } catch (e) { fail(res, e, 'slip link') }
})

// Shopper: the new slip.
router.post('/slip-upload', slipLimit, async (req, res) => {
  try {
    const raw = readSlipUrls(req.body || {})
    if (!raw.length) throw new Refusal('Please attach your transfer slip first')
    const urls = await Promise.all(raw.map(checkSlip))
    if (new Set(urls).size !== urls.length) throw new Refusal('The same slip was attached twice')
    const amt = req.body?.slipAmount == null || req.body.slipAmount === '' ? null : num(req.body.slipAmount)
    const conf = await settings()
    const facts = await db.withTransaction(async client => {
      const r = await openRequest(client, req.body?.token, true)
      await slipsUnused(client, urls)
      const { rows, facts } = await invoiceFacts(client, r.invoice_number)
      const target = rows.find(x => x.transfer_slip_url) || rows.find(x => x.product_id) || rows[0]
      const stamp = new Date().toLocaleString('en-GB', { timeZone: 'Indian/Maldives', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
      const more = r.kind === 'add' && !!target.transfer_slip_url
      const note = `${more ? 'Extra slip' : 'New slip'}${urls.length > 1 ? 's' : ''} uploaded ${stamp}${amt != null ? ` — shopper's device read ${money(amt)}${Math.abs(amt - facts.total) < 1 ? '' : ' (does not match the total)'}` : ''}; check ${urls.length > 1 ? 'them' : 'it'}`
      // A replacement takes the place of the slip that was sent back (which is kept,
      // marked rejected). An extra slip goes alongside the ones already there.
      const primary = more ? null : urls[0]
      const rest = more ? urls : urls.slice(1)
      if (primary && target.transfer_slip_url && target.transfer_slip_url !== primary) {
        await client.query(`insert into order_slips (invoice_number, url, state) values ($1, $2, 'rejected')`, [r.invoice_number, target.transfer_slip_url])
      }
      await client.query(
        `update orders set transfer_slip_url = coalesce($2::text, transfer_slip_url),
                notes = case when coalesce(notes, '') = '' then $3 else notes || ' · ' || $3 end
          where id = $1`, [target.id, primary, note])
      for (const u of rest) {
        await client.query(`insert into order_slips (invoice_number, url, state) values ($1, $2, 'review')`, [r.invoice_number, u])
      }
      await client.query(
        `update orders set slip_status = 'review', review_until = now() + interval '${REVIEW_HOURS} hours'
          where invoice_number = $1 and status <> 'cancelled'`, [r.invoice_number])
      await client.query('update slip_requests set used_at = now() where token = $1', [r.token])
      return facts
    })
    res.json({ data: { invoice: facts.invoice, total: facts.total }, error: null })
    notifyShopper('received', facts, conf.business || {}).catch(() => {})
  } catch (e) { fail(res, e, 'slip upload') }
})

// Website orders still "under review" after their 24 hours are cancelled, and
// the shopper is told. Nothing was taken off the shelf for them, so there is no
// stock to give back; Joy Club vouchers return on their own once an order is
// cancelled. Run every few minutes by the scheduler.
async function expireStaleReviews() {
  const { rows } = await db.query(
    `select distinct invoice_number from orders
      where channel = 'Website' and status = 'review' and invoice_number is not null
        and review_until is not null and review_until < now()`)
  let cancelled = 0
  const conf = rows.length ? await settings() : {}
  for (const { invoice_number: inv } of rows) {
    try {
      const facts = await db.withTransaction(async client => {
        const still = await client.query(
          `select id from orders where invoice_number = $1 and status = 'review' and review_until < now() for update`, [inv])
        if (!still.rows.length) return null
        const f = await invoiceFacts(client, inv)
        const held = await client.query(
          `select product_id, stock_place, sum(qty)::int as qty from orders
            where invoice_number = $1 and status = 'review' and stock_deducted = true and product_id is not null
            group by product_id, stock_place`, [inv])
        for (const h of held.rows) await client.query('select * from adjust_stock($1::uuid, $2::int, $3::text)', [h.product_id, h.qty, h.stock_place])
        const why = `Auto-cancelled: payment not confirmed within ${REVIEW_HOURS} hours`
        await client.query(
          `update orders set status = 'cancelled', stock_deducted = false,
                  notes = case when coalesce(notes, '') = '' then $2 else notes || ' · ' || $2 end
            where invoice_number = $1 and status = 'review'`, [inv, why])
        await client.query('update slip_requests set used_at = now() where invoice_number = $1 and used_at is null', [inv])
        return f.facts
      })
      if (facts) {
        cancelled++
        notifyShopper('cancelled', facts, conf.business || {}).catch(() => {})
      }
    } catch (e) { console.error(`[shop] could not expire ${inv}:`, e.message) }
  }
  return { cancelled }
}

// ── Product photos kept on other sites ─────────────────────────────────────────
// The shop cuts each toy out of its white background in the browser, which
// needs the picture's pixels — and a browser may not read a picture from
// another site. So a product photo that lives elsewhere (a supplier's page) is
// passed through here. Only addresses that really are a product's photo are
// fetched, never anything on a private network, and only pictures come back.
const dns = require('dns').promises
const net = require('net')
const imgLimit = rateLimit({ windowMs: 60 * 1000, max: Number(process.env.IMG_PROXY_PER_MIN || 240), keyGenerator: visitor, standardHeaders: true, legacyHeaders: false })
const privateIp = ip => {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number)
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
  }
  const v = ip.toLowerCase()
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('::ffff:') && privateIp(v.slice(7))
}
async function safeUrl(raw) {
  let u
  try { u = new URL(raw) } catch { return null }
  if (!['http:', 'https:'].includes(u.protocol) || (u.port && !['80', '443'].includes(u.port)) || u.username || u.password) return null
  const addrs = net.isIP(u.hostname) ? [{ address: u.hostname }] : await dns.lookup(u.hostname, { all: true }).catch(() => [])
  if (!addrs.length || addrs.some(a => privateIp(a.address))) return null
  return u
}
router.get('/img', imgLimit, async (req, res) => {
  const raw = String(req.query.u || '').slice(0, 2000)
  try {
    const known = await db.query(
      `select 1 from products where photo_url = $1 or (jsonb_typeof(images) = 'array' and images ? $1) limit 1`, [raw])
    if (!known.rows.length) return res.status(404).end()
    let url = await safeUrl(raw)
    let r
    for (let hop = 0; url && hop < 4; hop++) {
      r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; shop-image-fetch)', accept: 'image/*' } })
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { url = await safeUrl(new URL(r.headers.get('location'), url).toString()); r = null; continue }
      break
    }
    if (!r || !r.ok) return res.status(502).end()
    const type = String(r.headers.get('content-type') || '')
    if (!/^image\/(jpeg|png|webp|gif|avif)/i.test(type)) return res.status(415).end()
    const buf = Buffer.from(await r.arrayBuffer())
    if (buf.length > 12 * 1024 * 1024) return res.status(413).end()
    res.set({ 'Content-Type': type, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" })
    res.send(buf)
  } catch (e) { res.status(502).end() }
})

module.exports = router
module.exports.expireStaleReviews = expireStaleReviews
module.exports._test = { readOrder, effPrice, SLIP_KEY }
