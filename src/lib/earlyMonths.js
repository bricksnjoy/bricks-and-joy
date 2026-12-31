// The first two quarters of 2026, from before the back office. The shop kept
// them in the owner's own sheet: one line a month, with no orders behind it.
// The Income Statement adds them (earlyGaps in statements.js), and with it every
// page that shows its figures. They never move money: the sheet says what was
// earned, not what went through the bank and when.
import { supabase, missingTable } from './supabase'

/** The months in the sheet: { month, orders, revenue, cos, ad, other }. */
export async function loadEarly() {
  const { data, error } = await supabase.from('early_months').select('*').order('month')
  if (error && !missingTable(error)) throw new Error(error.message)
  return data || []
}

const lastDay = m => `${m}-${String(new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate()).padStart(2, '0')}`
const nameOf = m => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })

/** The same months as rows, for lists that show every sale and cost. */
export function earlyRows(gaps = []) {
  const orders = [], expenses = []
  gaps.forEach(g => {
    const date = lastDay(g.month), qty = Math.max(1, g.orders)
    if (g.revenue > 0 || g.cos > 0) orders.push({
      id: `early-${g.month}`, early: true, order_date: date, paid_at: date, invoice_number: 'Own sheet', customer_name: 'Before the back office',
      product_name: `Sales in ${nameOf(g.month)}`, qty, unit_price: g.revenue / qty, total_price: g.revenue, discount: 0,
      unit_cost: g.cos / qty, status: 'delivered', payment_status: 'paid', payment_method: '',
    })
    ;[['ad', 'Meta Ads', 'Advertising'], ['other', 'Other', 'Other costs']].forEach(([k, category, what]) => {
      if (g[k] > 0) expenses.push({ id: `early-${g.month}-${k}`, early: true, expense_date: date, category, amount: g[k], description: `${what} in ${nameOf(g.month)}, from the owner's sheet` })
    })
  })
  return { orders, expenses }
}
