// An order that goes to an island on a boat leaving Malé.
//
// The details sit on every line of the invoice in orders.boat:
//   { island, address, name, phone, spot, time }        time is an ISO instant
// An order staff switched back to door delivery holds { door: true }, so the
// boat a website order wrote into its notes is not read back again.
//
// Website orders from before the column existed only have the notes
// (server/routes/shop.js), so those are read when there is nothing better.

export const EMPTY_BOAT = { island: '', address: '', name: '', phone: '', time: '', spot: '' }

// One labelled piece of a website order's notes
export const noteOf = (notes, label) => {
  const m = String(notes || '').match(new RegExp(`(?:^| · )${label}: (.*?)(?= · |$)`, 's'))
  return m ? m[1].trim() : ''
}

/** The boat an order goes on, from any of its lines, or null for door delivery. */
export function boatOf(rows) {
  const list = (Array.isArray(rows) ? rows : [rows]).filter(Boolean)
  const saved = list.map(r => r.boat).find(Boolean)
  if (saved) return saved.door ? null : saved
  const notes = list.map(r => r.notes).find(n => noteOf(n, 'Boat') && noteOf(n, 'Boat location'))
  if (!notes) return null
  return {
    island: noteOf(notes, 'Going to'), address: '', name: noteOf(notes, 'Boat'), phone: noteOf(notes, 'Boat phone'),
    spot: noteOf(notes, 'Boat location'), time: '', when: noteOf(notes, 'Departs'),
  }
}

export const boatPlace = b => [b?.address, b?.island].map(x => String(x || '').trim()).filter(Boolean).join(', ')

export function boatWhen(b) {
  if (!b?.time || Number.isNaN(Date.parse(b.time))) return b?.when || ''
  return new Date(b.time).toLocaleString('en-GB', { timeZone: 'Indian/Maldives', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    .replace(/\u202f/g, ' ')
}

// Departure times are Malé time, whatever the clock of the computer typing them
export const timeToInput = iso => iso && !Number.isNaN(Date.parse(iso))
  ? new Date(Date.parse(iso) + 5 * 3600e3).toISOString().slice(0, 16) : ''
export const inputToTime = v => v ? new Date(`${v}:00+05:00`).toISOString() : ''

/** Everything the driver needs on one line. Plain characters keep the SMS short. */
export const boatLine = b => [
  `${b.name}${b.spot ? ` - ${b.spot}` : ''}`, b.phone, boatWhen(b) && `leaves ${boatWhen(b)}`,
].filter(Boolean).join(', ')

// A website order also spells its boat out in its notes. When staff change the
// boat, those pieces follow, so the notes never name a different one.
export function boatNotes(notes, b) {
  if (!noteOf(notes, 'Boat location')) return notes
  const now = b ? { 'Going to': boatPlace(b), Boat: b.name, Departs: boatWhen(b), 'Boat location': b.spot, 'Boat phone': b.phone } : {}
  return String(notes).split(' · ').map(part => {
    const label = ['Going to', 'Boat location', 'Boat phone', 'Boat', 'Departs'].find(l => part.startsWith(l + ': '))
    if (label) return now[label] ? `${label}: ${now[label]}` : ''
    if (!b && (part === '🚤 BOAT delivery' || part.startsWith('Delivery: Boat'))) return ''
    return part
  }).filter(Boolean).join(' · ')
}
