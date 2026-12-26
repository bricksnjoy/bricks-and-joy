// Invoices, and the customers they belong to.
//
// Orders are stored one row per item (a toy, the delivery fee, a gift), and the
// rows of one sale share an invoice number. These put them back together.

import { netOf } from './money'
import { loyaltyProfile } from './loyalty'

export const PAY = {
  paid:    { label: 'Paid',      color: '#1D9E75' },
  partial: { label: 'Part paid', color: '#b8740a' },
  unpaid:  { label: 'Unpaid',    color: '#c62828' },
}

// The first row of an invoice that has each of these wins: they are often filled
// in on one item only
const SHARED = ['payment_method', 'transfer_reference', 'transfer_slip_url', 'transfer_payer', 'transfer_amount',
  'transfer_date', 'transfer_time', 'paid_at', 'notes', 'delivery_person', 'channel']

/** One entry per invoice, newest first. */
export function buildInvoices(rows) {
  const map = new Map()
  for (const o of rows || []) {
    const key = o.invoice_number ? `${o.customer_id || o.customer_name || ''}|${o.invoice_number}` : o.id
    let inv = map.get(key)
    if (!inv) {
      inv = { key, invoice_number: o.invoice_number || '', customer_id: o.customer_id || null, customer_name: o.customer_name || 'Walk-in',
        order_date: o.order_date, created_at: o.created_at, status: o.status, payment_status: o.payment_status || 'unpaid', items: [], total: 0 }
      map.set(key, inv)
    }
    for (const k of SHARED) if (inv[k] == null || inv[k] === '') inv[k] = o[k] ?? null
    inv.items.push(o)
    inv.total += netOf(o)          // what the customer actually pays, discount off
  }
  for (const inv of map.values()) {
    // A delivery fee does not decide how the order is going; the toy does
    const main = inv.items.find(o => o.product_id)
    if (main) { inv.status = main.status; inv.payment_status = main.payment_status || 'unpaid' }
    inv.items.sort((a, b) => !!b.product_id - !!a.product_id)
    Object.assign(inv, moneyOf(inv))
  }
  return [...map.values()].sort(newestFirst)
}

// What has been paid on an invoice and what is still owed. A cancelled one is
// neither. A part payment counts for the amount on its transfer, when we have it.
function moneyOf({ status, payment_status, total, transfer_amount }) {
  if (status === 'cancelled') return { paid: 0, owed: 0 }
  if (payment_status === 'paid') return { paid: total, owed: 0 }
  const paid = payment_status === 'partial' ? Math.min(total, Number(transfer_amount) || 0) : 0
  return { paid, owed: total - paid }
}

const newestFirst = (a, b) =>
  String(b.order_date || '').localeCompare(String(a.order_date || '')) || new Date(b.created_at || 0) - new Date(a.created_at || 0)

const digits = s => String(s || '').replace(/\D/g, '').slice(-7)

/**
 * Every customer with their invoices, whoever bought last on top.
 *
 * An invoice whose customer was never saved, or has been deleted, still has to be
 * findable: those are gathered under the name written on them, with `saved: false`.
 */
export function buildCustomers(customers, orders) {
  const byCustomer = new Map()
  const known = new Set(customers.map(c => c.id))
  const loose = new Map()
  for (const o of orders) {
    const [map, key] = known.has(o.customer_id) ? [byCustomer, o.customer_id] : [loose, (o.customer_name || 'Walk-in').trim()]
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(o)
  }
  const phones = new Map()
  for (const c of customers) {
    const p = digits(c.phone)
    if (p.length === 7) phones.set(p, [...(phones.get(p) || []), c.id])
  }
  const entry = (customer, rows, saved) => {
    const invoices = buildInvoices(rows)
    return {
      id: customer.id, customer, saved, invoices,
      loyalty: loyaltyProfile(rows),
      paid: invoices.reduce((s, i) => s + i.paid, 0),
      owed: invoices.reduce((s, i) => s + i.owed, 0),
      lastDate: invoices[0]?.order_date || null,
      sameAs: (phones.get(digits(customer.phone)) || []).filter(id => id !== customer.id),
      sort: { order_date: invoices[0]?.order_date || String(customer.created_at || '').slice(0, 10), created_at: invoices[0]?.created_at || customer.created_at },
    }
  }
  return [
    ...customers.map(c => entry(c, byCustomer.get(c.id) || [], true)),
    ...[...loose].map(([name, rows]) => entry({ id: `name:${name}`, name }, rows, false)),
  ].sort((a, b) => newestFirst(a.sort, b.sort))
}
