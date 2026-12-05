// Batch numbers — PO-1001, PO-1002, … — and the rule that one is never reused.
//
// A batch number is what people say out loud, write on payment slips and type
// into search, and a completed order analysis keeps the number of the order it
// became. So a number has to mean one order, for good.
//
// It used to be "the highest number on a batch order, plus one". Delete the
// newest order and its number came free: the next order got it, and everything
// still naming the old one — the analysis it came from, someone's notes — now
// pointed at a different order without anything saying so.
//
// So the highest number ever issued is also kept in app_settings, and deleting
// an order can no longer lower it. The live orders and the analyses still count
// too, so this picks up from wherever the numbers already are, and keeps working
// if the stored mark were ever lost.

import { supabase } from './supabase'

const KEY = 'batch_no_high_water'
const FLOOR = 1000

// Every number in a batch_no. An analysis split across vendors stores several,
// "PO-1003, PO-1004", and all of them are taken.
const numbersIn = text => (String(text || '').match(/\d+/g) || [])
  .map(n => parseInt(n, 10))
  .filter(Number.isFinite)

/**
 * Hand out `count` new batch numbers, in order, and record them as used before
 * returning. A number reserved for an insert that then fails is skipped, not
 * reissued: a gap in the sequence is harmless, a repeat is not.
 */
export async function reserveBatchNumbers(count = 1) {
  const [orders, analyses, mark] = await Promise.all([
    supabase.from('purchase_orders').select('batch_no'),
    supabase.from('order_analyses').select('batch_no'),
    supabase.from('app_settings').select('value').eq('key', KEY).maybeSingle(),
  ])

  let max = FLOOR
  for (const res of [orders, analyses]) {
    (res.data || []).forEach(r => numbersIn(r.batch_no).forEach(n => { if (n > max) max = n }))
  }
  const stored = Number(mark.data?.value)
  if (Number.isFinite(stored) && stored > max) max = stored

  const numbers = Array.from({ length: count }, (_, i) => `PO-${max + 1 + i}`)
  await supabase.from('app_settings')
    .upsert({ key: KEY, value: max + count, updated_at: new Date().toISOString() })
  return numbers
}
