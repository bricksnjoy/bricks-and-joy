import { supabase } from './supabase'

// Insert that quietly drops columns the database doesn't have yet, so an older
// schema still saves what it can instead of failing outright.
export async function insertStrip(table, rows, select) {
  let payload = Array.isArray(rows) ? rows.map(r => ({ ...r })) : { ...rows }
  const run = () => (select ? supabase.from(table).insert(payload).select() : supabase.from(table).insert(payload))
  let res = await run()
  while (res.error && /column .* does not exist|could not find/i.test(res.error.message || '')) {
    const col = (res.error.message.match(/'([a-z_]+)' column/i) || res.error.message.match(/column "?([a-z_]+)"?/i) || [])[1]
    if (!col) break
    const arr = Array.isArray(payload) ? payload : [payload]
    let removed = false
    arr.forEach(p => { if (col in p) { delete p[col]; removed = true } })
    if (!removed) break
    res = await run()
  }
  return res
}
