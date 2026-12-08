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
//   price       from shop_products (sale price if there is a live one)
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

const router = express.Router()

// Placing orders is cheap to try and expensive to clean up after, so a single
// visitor gets a handful an hour. A real shopper places one.
const placeLimit = rateLimit({
  windowMs: 60 * 60 * 1000, max: Number(process.env.CHECKOUT_PER_HOUR || 15),
  standardHeaders: true, legacyHeaders: false,
  message: { data: null, error: { message: 'Too many orders from here — please try again later or message us on WhatsApp' } },
})

// Trying codes one after another is how a private code gets found.
const couponLimit = rateLimit({
  windowMs: 10 * 60 * 1000, max: Number(process.env.COUPON_TRIES_PER_10MIN || 20),
  standardHeaders: true, legacyHeaders: false,
  message: { data: null, error: { message: 'Too many codes tried — please wait a few minutes' } },
})

const GIFT_WRAP_FEE_DEFAULT = 30
const ISLANDS = ['Malé', 'Hulhumalé', 'Villimalé']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SLIP_KEY = /^web-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|gif|heic|heif|avif|pdf)$/i

class Refusal extends Error {
  constructor(message, status = 400) { super(message); this.status = status }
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
async function couponDiscount(client, code, subtotal) {
  if (!code) return { discount: 0, applied: null }
  const { rows } = await client.query('select * from validate_coupon($1, $2)', [code, subtotal])
  const row = rows[0]
  if (!row || !row.valid) throw new Refusal(row?.message ? `Discount code: ${row.message}` : 'That discount code is not valid')
  const value = Math.max(0, num(row.discount_value))
  const raw = row.discount_type === 'percent' ? subtotal * Math.min(value, 100) / 100 : value
  const discount = round2(Math.min(subtotal, raw))
  return { discount, applied: code.toUpperCase() }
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
  const key = decodeURIComponent(s.split('?')[0].split('/').pop() || '')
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
    address: text(b.address, 300),
    landmark: text(b.landmark, 200),
    boatName: text(b.boatName, 120),
    boatPhone: text(b.boatPhone, 40),
    boatTime: text(b.boatTime, 40),
    boatSpot: text(b.boatSpot, 200),
    giftWrap: b.giftWrap === true,
    giftNote: text(b.giftNote, 500),
    coupon: text(b.coupon, 60),
    payMethod: b.payMethod === 'cash' ? 'cash' : b.payMethod === 'bank' ? 'bank' : '',
    slipUrl: typeof b.slipUrl === 'string' ? b.slipUrl.slice(0, 600) : '',
    slipAmount: b.slipAmount == null || b.slipAmount === '' ? null : num(b.slipAmount),
  }

  const missing = []
  if (!o.name) missing.push('name')
  if (!/^[+\d][\d\s-]{5,}$/.test(o.phone)) missing.push('contact number')
  if (o.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o.email)) missing.push('a valid email')
  if (!o.via) missing.push('delivery option')
  if (o.via === 'male') {
    if (!ISLANDS.includes(o.island)) missing.push('island')
    if (!o.address) missing.push('address')
  }
  if (o.via === 'boat') {
    if (!o.boatName) missing.push('boat name')
    if (!o.boatPhone) missing.push('boat phone number')
    if (!o.boatTime || Number.isNaN(Date.parse(o.boatTime))) missing.push('departure time')
    if (!o.boatSpot) missing.push('boat location')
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
    const { subtotal } = await priceCart(db, items)
    const { discount, applied } = await couponDiscount(db, code, subtotal)
    res.json({ data: { code: applied, discount, subtotal }, error: null })
  } catch (e) {
    if (e instanceof Refusal) return res.status(e.status).json({ data: null, error: { message: e.message } })
    console.error('[shop] coupon check failed:', e.message)
    res.status(500).json({ data: null, error: { message: 'Could not check that code — please try again' } })
  }
})

async function priceCart(client, items, lock = false) {
  const ids = items.map(i => i.id)
  const { rows } = await client.query(
    lock
      ? `select p.id, p.name, p.stock_qty, p.sell_price, p.sale_price from products p
          where p.id = any($1::uuid[]) and coalesce(p.discontinued, false) = false for update`
      : 'select id, name, stock_qty, sell_price, sale_price from shop_products where id = any($1::uuid[])',
    [ids]
  )
  const byId = new Map(rows.map(r => [r.id, r]))
  const lines = items.map(it => {
    const p = byId.get(it.id)
    if (!p) throw new Refusal('One of the items in your cart is no longer available — please check your cart', 409)
    const stock = Math.floor(num(p.stock_qty))
    if (stock < it.qty) {
      throw new Refusal(stock > 0
        ? `Only ${stock} of “${p.name}” left — please change the quantity in your cart`
        : `“${p.name}” has just sold out — please remove it from your cart`, 409)
    }
    const price = round2(effPrice(p))
    if (!(price > 0)) throw new Refusal(`“${p.name}” cannot be bought online right now`, 409)
    return { id: p.id, name: p.name, qty: it.qty, price, line: round2(price * it.qty) }
  })
  return { lines, subtotal: round2(lines.reduce((s, l) => s + l.line, 0)) }
}

// ── place the order ─────────────────────────────────────────────────────────
router.post('/checkout', placeLimit, async (req, res) => {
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
    const slipUrl = cash ? null : await checkSlip(o.slipUrl)
    const wrapFee = o.giftWrap ? Math.max(0, num(conf.gift_wrap_fee ?? GIFT_WRAP_FEE_DEFAULT)) : 0

    const out = await db.withTransaction(async client => {
      const { lines, subtotal } = await priceCart(client, o.items, true)
      const { discount, applied } = await couponDiscount(client, o.coupon, subtotal)
      const total = round2(Math.max(0, subtotal + wrapFee - discount))
      const invoice = await newInvoice(client)
      const orderDate = maldivesToday()
      const boat = o.via === 'boat'
      const when = boat ? new Date(o.boatTime).toLocaleString('en-GB', { timeZone: 'Indian/Maldives', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : ''
      const addr = boat ? `Boat: ${o.boatName} — ${o.boatSpot}` : [o.address, o.island].filter(Boolean).join(', ')
      const payLabel = cash ? 'Cash' : 'Bank Transfer'

      // What the shopper's own phone read off the slip is a hint, nothing more —
      // it is worded so nobody mistakes it for a check.
      const slipHint = cash ? 'Payment: Cash on delivery'
        : o.slipAmount != null
          ? `Slip attached — shopper's device read ${money(o.slipAmount)}${Math.abs(o.slipAmount - total) < 1 ? '' : ' (does not match the total)'}; check the slip`
          : 'Slip attached — check the amount'

      const extras = [
        boat ? 'Website order · 🚤 BOAT delivery' : `Website order · ${o.island}`,
        boat ? `Boat: ${o.boatName}` : '',
        boat ? `Departs: ${when}` : '',
        boat ? `Boat location: ${o.boatSpot}` : '',
        boat ? `Boat phone: ${o.boatPhone}` : '',
        !boat && o.landmark ? `Landmark: ${o.landmark}` : '',
        o.email ? `Email: ${o.email}${o.news ? ' (wants news & offers)' : ''}` : '',
        o.giftWrap ? (wrapFee > 0 ? `Gift wrap +${money(wrapFee)}` : 'Gift wrap (free)') : '',
        o.giftWrap && o.giftNote ? `Wrapping: ${o.giftNote}` : '',
        `Delivery: ${boat ? 'Boat' : 'Within Malé area'} — free`,
        applied ? `Coupon ${applied} −${money(discount)}` : '',
        `Amount to pay ${money(total)}`,
        slipHint,
      ].filter(Boolean).join(' · ')

      // The customer record. A signed-in shopper's own row is updated; a guest
      // gets a fresh one with an id we choose.
      const customerId = user || crypto.randomUUID()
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
      } else {
        await insert(client, 'customers', { ...cust, notes: `Website order ${invoice}` })
      }

      // One row per toy, the discount shared out by value.
      let given = 0
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i]
        const last = i === lines.length - 1
        const share = last ? round2(discount - given) : round2(subtotal > 0 ? discount * (l.line / subtotal) : 0)
        given = round2(given + share)
        await insert(client, 'orders', {
          customer_id: customerId, customer_name: o.name,
          product_id: l.id, product_name: l.name, qty: l.qty, unit_price: l.price,
          discount: share,
          channel: 'Website', status: 'review', order_date: orderDate,
          invoice_number: invoice, payment_status: 'unpaid', payment_method: payLabel,
          transfer_slip_url: i === 0 ? slipUrl : null,
          fulfilment: 'delivery',
          delivery_fee: 0, delivery_fee_covered: false,
          special_request: i === 0 && o.giftWrap ? (o.giftNote ? `Gift wrapping — ${o.giftNote}` : 'Gift wrapping') : '',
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
          fulfilment: 'delivery',
        })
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

      return { invoice, total, subtotal, discount, wrapFee, name: o.name }
    })

    res.json({ data: out, error: null })
  } catch (e) {
    if (e instanceof Refusal) return res.status(e.status).json({ data: null, error: { message: e.message } })
    console.error('[shop] checkout failed:', e.message)
    res.status(500).json({ data: null, error: { message: 'We could not place your order — please try again' } })
  }
})

module.exports = router
module.exports._test = { readOrder, effPrice, SLIP_KEY }
