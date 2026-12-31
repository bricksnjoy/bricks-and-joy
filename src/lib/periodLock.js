// Closing the books.
//
// Once a month has been reconciled and signed off, editing anything dated inside
// it silently breaks that reconciliation — the totals it was agreed on no longer
// match the records behind them. A lock fixes everything on or before a date.
//
// The database is what holds (books_closed in db/schema.sql); this asks first, so
// a page can stop before it has done half of something. Months are closed and
// reopened on the Month closing page.

import { supabase } from './supabase'

let cached = null          // { lockedThrough, note, at }
let inflight = null

// The lock is read once and kept, since it changes at most monthly.
export async function getLock({ force = false } = {}) {
  if (cached && !force) return cached
  if (inflight && !force) return inflight
  inflight = (async () => {
    const { data, error } = await supabase
      .from('period_locks').select('*').order('locked_through', { ascending: false }).limit(1)
    // No table yet, or nothing locked — nothing is closed
    const row = error ? null : (data || [])[0]
    const lock = { lockedThrough: row?.locked_through || null, note: row?.note || '', at: row?.created_at || null }
    if (!error) cached = lock     // a read that failed is tried again next time
    inflight = null
    return lock
  })()
  return inflight
}

export function clearLockCache() { cached = null; inflight = null }

// Is this date inside a closed period?
export function isLocked(date, lock) {
  const through = lock?.lockedThrough
  if (!through || !date) return false
  return String(date).slice(0, 10) <= through
}

// Before writing. Returns true when the caller should stop: a closed month is
// corrected in the current one, not changed.
export async function blockedByLock(date, { action = 'change this', onWarn } = {}) {
  const lock = await getLock()
  if (!isLocked(date, lock)) return false
  window.alert(`The books are closed up to ${lock.lockedThrough}, and this is dated ${String(date).slice(0, 10)}, `
    + `so you can’t ${action}.\n\nPut the correction in the current month instead.`)
  if (onWarn) onWarn(lock)
  return true
}
