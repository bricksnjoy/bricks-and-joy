// Text going into an HTML string (receipts, label sheets, reports).
//
// Names, phone numbers and notes on website orders are typed by strangers. Put
// into a receipt as they are, a "name" like <img src=x onerror=…> becomes code
// running in the back office the moment staff print the receipt. Everything a
// customer could have typed goes through here first.
const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => MAP[c])

// A shallow copy of a record with every string value escaped; numbers, dates
// and everything else untouched, so sums and toFixed() still work.
export function escObj(o) {
  if (typeof o === 'string') return escapeHtml(o)
  if (!o || typeof o !== 'object') return o
  const out = {}
  for (const [k, v] of Object.entries(o)) out[k] = typeof v === 'string' ? escapeHtml(v) : v
  return out
}
