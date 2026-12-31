// When a subscription renews or runs out. Dates are 'YYYY-MM-DD' throughout.
import { localToday } from './dates'

const day = d => String(d || '').slice(0, 10)

// The same day so many months on; the 31st becomes the last day of a shorter month
export function addMonths(date, n) {
  const [y, m, d] = day(date).split('-').map(Number)
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10)
}

// The first period end on or after today, counted from the start date
export function nextEnd(start, months, today = localToday()) {
  let k = 1
  while (addMonths(start, k * months) < today && k < 2400) k++
  return addMonths(start, k * months)
}

export const addDays = (date, n) => new Date(Date.parse(day(date)) + n * 864e5).toISOString().slice(0, 10)

// The renew date can be some days before or after the expire date
export const renewOf = (s, end = endOf(s)) => addDays(end, s.renew_gap || 0)

// The day it expires. One that renews moves on by itself once its renew date
// has passed; if the saved date was typed by hand, the periods are counted from
// that instead.
export function endOf(s, now = localToday()) {
  const saved = day(s.expires_on)
  const today = s.renews ? addDays(now, -(s.renew_gap || 0)) : now
  if (!s.renews || saved >= today) return saved
  for (let k = 1; k < 2400; k++) {
    const d = addMonths(s.start_date, k * s.months)
    if (d === saved) return nextEnd(s.start_date, s.months, today)
    if (d > saved) break
  }
  return nextEnd(saved, s.months, today)
}

export const daysTo = (date, today = localToday()) => Math.round((Date.parse(day(date)) - Date.parse(today)) / 864e5)

// 'on' renews by itself, 'ending' still works but will run out, 'over' has run out
export function stateOf(s, today = localToday()) {
  if (s.renews) return 'on'
  return endOf(s, today) < today ? 'over' : 'ending'
}

export const periodName = months => (months === 1 ? 'month' : months === 12 ? 'year' : `${months} months`)
