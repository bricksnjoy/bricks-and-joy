import { supabase } from './supabase'

// A new invoice number: the prefix and the last six digits of the clock. Those
// come round again every seventeen minutes, so one already on an order is
// skipped — two orders sharing a number get mixed up in search and in the bank
// matching.
export const newInvoiceNo = (prefix = 'INV') => `${prefix || 'INV'}-${Date.now().toString().slice(-6)}`

export async function freeInvoiceNo(wanted) {
  const prefix = wanted.slice(0, wanted.lastIndexOf('-'))
  let no = wanted
  for (let i = 0; i < 5; i++) {
    const { data, error } = await supabase.from('orders').select('id').eq('invoice_number', no).limit(1)
    if (error || !data?.length) return no
    no = `${prefix}-${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`
  }
  return no
}
