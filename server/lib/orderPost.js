// The Telegram message about a website order, and keeping it true.
//
// An order's status and payment change in many places: the Orders and Deliveries
// pages write the rows themselves, the slip review and the 24-hour cancellation
// run here. Rather than have each of them remember Telegram, this looks every
// few seconds at the orders it has posted and edits the message of any that no
// longer reads right. A restart or a Telegram outage only makes it later.

const db = require('../db')
const telegram = require('./telegram')

const EVERY_MS = 4000
const FOLLOW_DAYS = 60
const SLOT = '%%STATUS%%'      // where the status goes in the saved message

const STATUS = {
  review: '🟡 Under review', created: '🟣 Order created', transit: '🚚 Dispatched',
  delivered: '✅ Delivered', cancelled: '❌ Cancelled',
}
const UNPAID = { Cash: 'Cash on delivery, not paid yet', 'Transfer Upon Delivery': 'Transfer upon delivery, not paid yet' }
const statusOf = r => (!r.status || r.status === 'pending' ? 'created' : r.status)
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))
const money = n => `MVR ${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function payment(rows) {
  const live = rows.filter(r => statusOf(r) !== 'cancelled')
  const all = live.length ? live : rows
  const how = all.find(r => r.payment_method)?.payment_method
  const by = how ? ` (${esc(how)})` : ''
  const paid = all.filter(r => r.payment_status === 'paid').length
  if (paid === all.length) return `✅ Paid${by}`
  if (paid || all.some(r => r.payment_status === 'partial')) return `🟠 Partly paid${by}`
  if (!live.length) return 'Not paid'
  if (all.some(r => r.slip_status === 'resend')) return '⏳ Waiting for a new slip'
  if (all.some(r => r.slip_status === 'review')) return '💳 Bank transfer, slip to check'
  return UNPAID[how] || `Not paid yet${by}`
}

/** The lines about where an order stands, from its rows (one for each toy). */
function state(rows) {
  if (!rows.length) return '<b>Status:</b> 🗑 No longer in the back office'
  const count = new Map()
  for (const r of rows) count.set(statusOf(r), (count.get(statusOf(r)) || 0) + 1)
  const status = [...count].map(([s, n]) => (STATUS[s] || esc(s)) + (count.size > 1 ? ` (${n} of ${rows.length})` : '')).join(', ')
  const back = rows.reduce((sum, r) => sum + (Number(r.refund_amount) || 0), 0)
  return [`<b>Status:</b> ${status}`, `<b>Payment:</b> ${payment(rows)}`, ...(back > 0 ? [`<b>Refunded:</b> ${money(back)}`] : [])].join('\n')
}

const isNew = rows => rows.length > 0 && rows.every(r => statusOf(r) === 'review')

// The first of each is always ours: what the customer typed comes further down
function fill(body, rows, edited) {
  const when = new Date().toLocaleString('en-GB', { timeZone: 'Indian/Maldives', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
  const text = body.replace(SLOT, () => state(rows)) + (edited ? `\n<i>Updated ${when}</i>` : '')
  return isNew(rows) ? text : text.replace('New order', 'Order')
}

const COLS = 'status, payment_status, payment_method, slip_status, refund_amount'

/** Post a new order in the group and remember the message. */
async function send(invoice, body) {
  const { rows } = await db.query(`select ${COLS} from orders where invoice_number = $1`, [invoice])
  const r = await telegram.post(fill(body, rows))
  if (r.ok) {
    await db.query(
      `insert into telegram_posts (invoice, chat_id, message_id, body, shown) values ($1, $2, $3, $4, $5)
       on conflict (invoice) do update set chat_id = excluded.chat_id, message_id = excluded.message_id,
         body = excluded.body, shown = excluded.shown, posted_at = now(), done = false`,
      [invoice, r.chatId, r.messageId, body, state(rows)])
  }
  return r
}

let waitUntil = 0
async function sweep() {
  if (Date.now() < waitUntil) return
  const { rows: posts } = await db.query(
    `select t.*, coalesce(json_agg(json_build_object('status', o.status, 'payment_status', o.payment_status, 'payment_method', o.payment_method,
              'slip_status', o.slip_status, 'refund_amount', o.refund_amount) order by o.created_at, o.id) filter (where o.id is not null), '[]') as rows
       from telegram_posts t left join orders o on o.invoice_number = t.invoice
      where not t.done and t.posted_at > now() - interval '${FOLLOW_DAYS} days'
      group by t.invoice order by t.posted_at`)
  for (const p of posts) {
    const now = state(p.rows)
    if (now === p.shown) continue
    const r = await telegram.edit(p.chat_id, p.message_id, fill(p.body, p.rows, true))
    if (r.skipped) return
    if (r.ok) {
      await db.query('update telegram_posts set shown = $2 where invoice = $1', [p.invoice, now])
    } else if ([0, 401, 404, 429].includes(r.code) || r.code >= 500) {
      // Not about this message: Telegram is busy or away, or the token is dead
      waitUntil = Date.now() + (r.retryAfter || 60) * 1000
      return console.warn('[orderPost] Telegram messages not updated, trying again shortly:', r.error)
    } else {
      // Deleted, or from a group or bot that is no longer there: leave it be
      await db.query('update telegram_posts set done = true where invoice = $1', [p.invoice])
      console.warn(`[orderPost] ${p.invoice}: the message can no longer be changed:`, r.error)
    }
  }
}

function start() {
  let busy = false
  setInterval(async () => {
    if (busy) return
    busy = true
    try { await sweep() } catch (e) { waitUntil = Date.now() + 60_000; console.error('[orderPost] failed:', e.message) } finally { busy = false }
  }, EVERY_MS).unref()
}

module.exports = { SLOT, FOLLOW_DAYS, fill, send, start }
