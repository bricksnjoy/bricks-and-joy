import { supabase } from './supabase'
import { incomeStatement, adLedgerOf } from './statements'
import { loadEarly } from './earlyMonths'

// Profit as the Income Statement works it out, for pages that show it beside
// other figures. The Dashboard and Statistics each had a sum of their own, and
// neither agreed with Financial Reports: they left the cost of goods out until
// an order was delivered, took a returned order off twice, and counted personal
// spending and money still waiting in an ad account as costs.

/** What the statement needs besides the orders, products and expenses. */
export const profitTables = () => Promise.all([
  ...['loans', 'loan_payments', 'cash_movements', 'ad_campaigns', 'ad_campaign_months'].map(t => supabase.from(t).select('*')),
  loadEarly().then(data => ({ data })),
])

/**
 * @param books  { orders, products, expenses }: every column of each
 * @param tables the answer of profitTables()
 * @returns period => the Income Statement for 'all', 'YYYY' or 'YYYY-MM'
 */
export function profitFor(books, [l, lp, cm, ac, am, early]) {
  const data = {
    ...books, loans: l.data || [], loanPays: lp.data || [], cashMoves: cm.data || [],
    campaigns: ac.data || [], campaignMonths: am.data || [], early: early.data || [],
  }
  const ledger = adLedgerOf(data)
  return period => incomeStatement(data, period, ledger)
}
