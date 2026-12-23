// One order, one day.
//
// Every page that adds up sales (Dashboard, Profit & Loss, Sales Report,
// Statistics and the rest) counts an order on its order_date. The delivery and
// payment dates were kept beside it and moved nothing, so correcting a delivery
// date left the sale on the old day everywhere else. These helpers let the
// order_date follow instead, so the pages keep agreeing without each of them
// having to know about three dates.
import { localToday, toLocalISO } from './dates'

const day = v => String(v || '').slice(0, 10)

/** The day the sale counts on once it is delivered on `delivery`. A delivery
 *  still to come moves nothing yet: a sale can't sit on a day that hasn't
 *  happened. It moves when the order is marked delivered. */
export function saleDay(delivery, current) {
  const d = day(delivery)
  return d && d <= localToday() ? d : current
}

/** The day an order is listed under: its delivery, or when it was placed. */
export const listDay = o => day(o.delivery_date) || day(o.order_date) || (o.created_at ? toLocalISO(o.created_at) : '')

/** Latest delivery first; the newest entry first within a day. */
export const byDelivery = (a, b) =>
  listDay(b).localeCompare(listDay(a)) || String(b.created_at || '').localeCompare(String(a.created_at || ''))

/** The day a payment was made, in the shop's own time. */
export const paidDay = o => (o.paid_at ? toLocalISO(o.paid_at) : '')

/** The payment moment to store for a chosen day. An unchanged day keeps its
 *  exact time; another day gets midday, which no timezone turns into the day
 *  before. */
export function paidAtFor(chosen, o) {
  if (o.paid_at && paidDay(o) === chosen) return o.paid_at
  if (!chosen || chosen === localToday()) return new Date().toISOString()
  return new Date(`${chosen}T12:00:00`).toISOString()
}
