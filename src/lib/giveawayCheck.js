// Events saved by the version that was live from 14 September to 31 December
// 2026 stopped at their first giveaway: the event and that toy's cost were
// saved, but the toy stayed in stock, and later toys and cash costs were never
// recorded. Pressing Save again made the same event once more. This finds what
// that left behind, until each one is sorted.
import { supabase } from './supabase'

const FROM = Date.parse('2026-09-13T23:22:00Z')
const TO = Date.parse('2027-01-07T00:00:00Z')      // tabs left open kept the old version a while
const within = t => { const at = Date.parse(t); return at >= FROM && at < TO }
const num = v => Number(v) || 0

// Giveaways whose toy never left stock. Taking it out logs the giveaway's id,
// and so does saying the stock is right already.
export async function giveawaysNotTaken() {
  const [ga, log] = await Promise.all([
    supabase.from('event_giveaways').select('*'),
    supabase.from('audit_log').select('entity_label, details, at').eq('action', 'stock')
      .like('entity_label', '%(given away)%').gte('at', new Date(FROM).toISOString()),
  ])
  const error = ga.error || log.error
  if (error) throw error
  const moves = log.data || [], settled = new Set(moves.map(m => m.details?.giveaway).filter(Boolean))
  // The first repaired version logged the toy and the time, not the id
  const loggedAtOnce = g => moves.some(m => !m.details?.giveaway && String(m.entity_label).startsWith(`${g.product_name} −`)
    && Math.abs(Date.parse(m.at) - Date.parse(g.created_at)) < 60000)
  const rows = ga.data || []
  return { rows, notTaken: rows.filter(g => g.product_id && within(g.created_at) && !settled.has(g.id) && !loggedAtOnce(g)) }
}

// One entry for every event that needs a look: which copy it is, the toys still
// in stock, a toy listed twice, and costs shown on it that no book holds.
export function eventsToSort(events, { rows, notTaken }) {
  const keyOf = ev => `${String(ev.name || '').trim().toLowerCase()}|${ev.event_date || ''}`
  const copies = {}
  events.forEach(ev => { (copies[keyOf(ev)] = copies[keyOf(ev)] || []).push(ev) })
  return events.map(ev => {
    const gas = rows.filter(g => g.event_id === ev.id)
    const stock = notTaken.filter(g => g.event_id === ev.id)
    // Saved again within days of each other: the same name each month is no double
    const near = (a, b) => Math.abs(Date.parse(a.created_at) - Date.parse(b.created_at)) < 3 * 864e5
    const same = copies[keyOf(ev)].filter(x => near(x, ev)).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
    const doubled = same.length > 1 && same.some(x => within(x.created_at))
    const twice = [...new Set(stock.filter(g => gas.some(o => o.id !== g.id && o.product_id === g.product_id)).map(g => g.product_name))]
    let missing = 0
    if (within(ev.created_at) || stock.length) {
      const cash = Array.isArray(ev.cash_items) ? ev.cash_items.reduce((s, c) => s + num(c.amount), 0) : ev.cash_expense_id ? num(ev.cash_amount) : 0
      const toys = gas.reduce((s, g) => s + num(g.qty) * num(g.unit_cost), 0)
      const slack = 0.01 + gas.reduce((s, g) => s + num(g.qty), 0) * 0.005     // unit costs are kept to two decimals
      const short = (a, b) => (a - b > slack ? a - b : 0)
      missing = short(num(ev.cash_amount), cash) + short(num(ev.product_cost), toys)
    }
    return { ev, stock, twice, missing, copy: doubled ? same.indexOf(ev) + 1 : 0, copies: doubled ? same.length : 0 }
  }).filter(x => x.stock.length || x.twice.length || x.missing || x.copies)
}
