// Where stock is physically kept — rooms, closets, other people's houses.
//
// The list of places is one shared list (app_settings 'stock_locations'), so
// every product picks from the same names and a place renamed or removed is
// renamed or removed once. Each product then carries its own split in
// products.locations: [{ place, qty }].
//
// Staff-only: the shop reads shop_products, which does not include locations.

import { supabase } from './supabase'

const KEY = 'stock_locations'

export const DEFAULT_LOCATIONS = [
  'Muaz room · on top of the closet',
  'Muaz room · on top of the bed',
  "Mujahid's room · inside the closet",
  "Muzna's room · inside the closet",
  "Mom's room · on top of the closet",
  'Laundry balcony · on top',
  "Izyan's house",
]

const clean = s => String(s || '').trim()

export async function loadLocations() {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', KEY).maybeSingle()
  if (error || !Array.isArray(data?.value)) return DEFAULT_LOCATIONS
  return data.value.map(clean).filter(Boolean)
}

export async function saveLocations(list) {
  const seen = new Set()
  const value = list.map(clean).filter(n => n && !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()))
  const { error } = await supabase.from('app_settings').upsert({ key: KEY, value, updated_at: new Date().toISOString() })
  return { value, error }
}

// A product's rows, cleaned: named places with a positive whole number
export function cleanSplit(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map(r => ({ place: clean(r.place), qty: Math.max(0, parseInt(r.qty) || 0) }))
    .filter(r => r.place && r.qty > 0)
}

export const placedQty = rows => cleanSplit(rows).reduce((s, r) => s + r.qty, 0)
