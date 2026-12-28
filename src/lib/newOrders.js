// Website orders nobody on the team has attended to yet: the number beside
// Orders in the menu.
//
// Checkout saves every website order as Under review, and it stays there until
// somebody confirms the payment, moves it on, or cancels it. One waiting for the
// customer to send another slip has been attended to; it counts again when the
// new slip arrives. Orders staff add by hand never count.

import { supabase } from './supabase'

// Fired by the Orders page after it loads or saves anything, so the number
// follows straight away.
export const ORDERS_CHANGED = 'bnj-orders-changed'
// Fired when the number goes up, so an Orders page already open shows the order.
export const NEW_ORDER = 'bnj-new-order'

export const isNewOrder = o => o.channel === 'Website' && o.status === 'review' && o.slip_status !== 'resend'

// An order has one row per product, so the rows are counted by invoice.
export const countNewOrders = rows => new Set(rows.filter(isNewOrder).map(o => o.invoice_number || o.id)).size

// null when it could not be asked, so the last number stays up
export async function fetchNewOrders() {
  const { data, error } = await supabase.from('orders')
    .select('id, invoice_number, channel, status, slip_status')
    .eq('channel', 'Website').eq('status', 'review')
  return error ? null : countNewOrders(data || [])
}
