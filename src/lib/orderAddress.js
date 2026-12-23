// Where an order is going.
//
// A website order writes its own address into its notes (server/routes/shop.js).
// The customer's record only holds the latest address they used, so it is the
// fallback: for orders typed in by staff, and website orders from before this.
const noteOf = (notes, label) => {
  const m = String(notes || '').match(new RegExp(`(?:^| · )${label}: (.*?)(?= · |$)`, 's'))
  return m ? m[1].trim() : ''
}

export function orderAddress(rows, customer) {
  const notes = (Array.isArray(rows) ? rows : [rows]).map(r => r?.notes).find(n => noteOf(n, 'Address'))
  if (notes) return { address: noteOf(notes, 'Address'), landmark: noteOf(notes, 'Landmark') }
  return { address: customer?.address || '', landmark: customer?.landmark || '' }
}
