// Where an order is going.
//
// A website order writes its own address into its notes (server/routes/shop.js).
// The customer's record only holds the latest address they used, so it is the
// fallback: for orders typed in by staff, and website orders from before this.
// An order on a boat goes to that boat, wherever the customer lives.
import { boatOf, boatPlace, boatLine, noteOf } from './boat'

export function orderAddress(rows, customer) {
  const boat = boatOf(rows)
  if (boat) return { address: `${boatPlace(boat)} (by boat: ${boatLine(boat)})`.trim(), landmark: '' }
  const notes = (Array.isArray(rows) ? rows : [rows]).map(r => r?.notes).find(n => noteOf(n, 'Address'))
  if (notes) return { address: noteOf(notes, 'Address'), landmark: noteOf(notes, 'Landmark') }
  return { address: customer?.address || '', landmark: customer?.landmark || '' }
}
