// A contact number is needed on every order, so the driver and the shop can
// reach the customer. The website checkout asks for the same thing
// (server/routes/shop.js).
export const NUMBER_NEEDED = 'Enter a contact number, at least 7 digits'

export const hasNumber = raw => String(raw || '').replace(/\D/g, '').length >= 7

// The customer's record has the number as it is today. A customer can clear it
// from their own account later, so website orders keep a copy in their notes.
export function orderPhone(rows, customer) {
  if (customer?.phone) return customer.phone
  for (const r of Array.isArray(rows) ? rows : [rows]) {
    const m = String(r?.notes || '').match(/(?:^| · )Phone: (.*?)(?= · |$)/s)
    if (m) return m[1].trim()
  }
  return ''
}
