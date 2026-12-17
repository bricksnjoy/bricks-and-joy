// Cost categories, shared by Cost Management (where a cost is filed), the bank
// Reconciliation (costs added straight from a statement) and the Business Sheet
// (which adds them up into columns), so a cost lands under the same heading
// wherever it is typed.
import { AD_CATS } from './adLedger'

export const COST_CATEGORY_NAMES = [
  'Meta Ads', 'Promotions', 'Sponsorship', 'Giveaway', 'Sample Testing',
  'Packaging', 'Supplies', 'Shipping', 'Delivery', 'Returns / Refunds',
  'Rent', 'Utilities', 'Salaries', 'Transport', 'Bank charges', 'Currency exchange',
  'Equipment', 'Software', 'Document', 'Personal use', 'Other',
]

// Columns of the Business Sheet besides Cost of sales, Advertise, Other, Loan
// and Personal use. A column only shows once something has been spent in it.
export const SHEET_GROUPS = [
  { key: 'packaging', label: 'Packaging & supplies', cats: ['Packaging', 'Supplies'] },
  { key: 'giveaways', label: 'Giveaways & samples', cats: ['Giveaway', 'Sample Testing'] },
  { key: 'returns', label: 'Returns', cats: ['Returns / Refunds'] },
  { key: 'rent', label: 'Rent & bills', cats: ['Rent', 'Utilities'] },
  { key: 'staff', label: 'Staff', cats: ['Salaries'] },
  { key: 'transport', label: 'Transport', cats: ['Transport'] },
  { key: 'fees', label: 'Bank & exchange fees', cats: ['Bank charges', 'Currency exchange'] },
  { key: 'admin', label: 'Software & admin', cats: ['Software', 'Document'] },
  { key: 'equipment', label: 'Equipment', cats: ['Equipment'] },
]
export const DELIVERY_CATS = ['Delivery', 'Shipping']
export const PERSONAL_CATS = ['Personal use', 'Personal', 'Owner draw']
// Advertising paid straight out, with no ad account behind it
export const MARKETING_CATS = ['Marketing']

const norm = s => String(s || '').trim().toLowerCase()
// Names typed before this list existed, matched to the column they belong in
const ALIASES = {
  'utilities & phone': 'rent', electricity: 'rent', internet: 'rent', phone: 'rent', water: 'rent', 'rent & bills': 'rent',
  salary: 'staff', wages: 'staff', staff: 'staff', 'staff & wages': 'staff',
  fuel: 'transport', petrol: 'transport', taxi: 'transport',
  'bank fees': 'fees', 'card fees': 'fees', 'bank & card fees': 'fees', exchange: 'fees',
  stationery: 'admin', subscription: 'admin', subscriptions: 'admin', licence: 'admin', license: 'admin',
  samples: 'giveaways', giveaways: 'giveaways',
}
const BY_NAME = {}
SHEET_GROUPS.forEach(g => g.cats.forEach(c => { BY_NAME[norm(c)] = g.key }))

/**
 * Which Business Sheet column a cost category adds up into.
 * @returns {'topup'|'cos'|'ad'|'personal'|'other'|string} a SHEET_GROUPS key, or one of the fixed columns.
 * 'topup' is money paid into an ad account: it counts once campaigns spend it.
 */
export function sheetGroupOf(category) {
  if (AD_CATS.includes(category)) return 'topup'
  const n = norm(category)
  if (DELIVERY_CATS.some(c => norm(c) === n)) return 'cos'
  if (MARKETING_CATS.some(c => norm(c) === n)) return 'ad'
  if (PERSONAL_CATS.some(c => norm(c) === n)) return 'personal'
  return BY_NAME[n] || ALIASES[n] || 'other'
}
