// Sending the Restock Planner's order to Order Analysis for a margin check.
//
// The Planner decides what to order and how many. Order Analysis adds freight,
// customs and bank charges, shows the profit on every toy, and makes the batch
// order. This writes one draft analysis for one supplier, holding exactly the
// Planner's quantities, ready to open.

import { supabase } from './supabase'
import { getSettings } from './settings'
import { insertStrip } from './insertStrip'

const num = v => (v === '' || v == null || isNaN(Number(v)) ? 0 : Number(v))
const normName = s => (s || '').toLowerCase().trim()

/** Open one analysis on the Order Analysis page. */
export function openAnalysis(id) {
  try { localStorage.setItem('bnj_open_analysis', id) } catch { /* private browsing */ }
  window.dispatchEvent(new CustomEvent('bnj-navigate', { detail: 'order-analysis' }))
}

// A catalog price for this batch, worked out the way Order Analysis does when it
// opens a draft: the supplier's dollar price at the batch's own rate, else the
// catalog's MVR price.
function catalogCost(c, rate) {
  const settingsRate = num(getSettings().usdRate) || 15.42
  const recorded = c.cost_usd == null || c.cost_usd === '' ? NaN : Number(c.cost_usd)
  const cp = c.cost_price == null || c.cost_price === '' ? NaN : Number(c.cost_price)
  const usd = isFinite(recorded) ? recorded : (isFinite(cp) && settingsRate > 0 ? cp / settingsRate : NaN)
  if (isFinite(usd)) return Math.round(usd * rate * 100) / 100
  return isFinite(cp) ? cp : 0
}

// The landed costs to fill in, as blank lines, so none is forgotten
function blankCosts(overseas) {
  const line = type => ({ type, label: '', amount: '' })
  return overseas
    ? [line('Shipping / Freight'), line('Customs / Duty'), line('Transaction charge')]
    : [line('Local delivery')]
}

/**
 * Make the draft. `rows` are the Planner's lines for one supplier (qty > 0);
 * `supplier` is { id, name }. Returns { id, name }.
 */
export async function startMarginCheck({ rows, supplier, rate, today, label, overseas, name: givenName, notes }) {
  if (!rows.length) throw new Error('Nothing to order from this supplier')
  const ids = rows.map(r => r.id)
  const [pr, cr] = await Promise.all([
    supabase.from('products').select('*').in('id', ids),
    supabase.from('supplier_products').select('*').in('product_id', ids),
  ])
  if (pr.error) throw new Error(pr.error.message || 'Could not read the toys')
  const productById = new Map((pr.data || []).map(p => [p.id, p]))
  // Only this supplier's own catalog price counts; another supplier's is a
  // different deal
  // (`supplier.any`: a list from sales, not one supplier — each toy takes its
  // own favourite supplier's price)
  const fromThisSupplier = c => (supplier.any ? true : supplier.id
    ? c.supplier_id === supplier.id
    : !!supplier.name && !c.supplier_id && normName(c.supplier_name) === normName(supplier.name))
  const catalog = (cr.error ? [] : (cr.data || [])).filter(fromThisSupplier)

  const draftRate = num(rate) || num(getSettings().usdRate) || 15.42
  const name = givenName || `Restock ${label} · ${supplier.name || 'No supplier'}`
  const { data, error } = await insertStrip('order_analyses', {
    name,
    supplier_id: supplier.id || null,
    supplier_name: supplier.name || '',
    status: 'draft',
    target_margin: 40,
    usd_rate: draftRate,
    extra_costs: blankCosts(overseas ?? catalog.some(c => c.cost_usd != null && c.cost_usd !== '')),
    notes: notes || `Sent from the Restock Planner on ${today}. Quantities last until the order after this one arrives, with a buffer for each toy. Fill in freight, customs and bank charges, check every margin, then create the batch order.`,
  }, true)
  if (error || !data?.[0]) throw new Error(error?.message || 'Could not start the margin check')
  const analysis = data[0]

  const lines = rows.map((r, n) => {
    const p = productById.get(r.id) || {}
    const options = catalog.filter(c => c.product_id === r.id)
    const cat = options.find(c => c.is_favorite) || options[0] || null
    return {
      analysis_id: analysis.id,
      source: cat ? 'catalog' : 'inventory',
      product_id: r.id,
      supplier_product_id: cat ? cat.id : null,
      product_name: p.name || r.name,
      sku: p.sku || cat?.sku || null,
      category: p.category || null,
      brand: p.brand || cat?.brand || null,
      image_url: p.photo_url || cat?.image_url || null,
      sizes: p.sizes || cat?.sizes || null,
      qty: r.qty,
      unit_cost: cat ? catalogCost(cat, draftRate) : num(p.cost_price ?? r.unitCost),
      sell_price: num(p.sell_price) || num(cat?.sell_price),
      current_stock: num(p.stock_qty ?? r.stock),
      sort_order: n,
      supplier_id: supplier.any ? (cat?.supplier_id || null) : (supplier.id || null),
      supplier_name: supplier.any ? null : (supplier.id ? null : (supplier.name || null)),
    }
  })
  const { error: lineErr } = await insertStrip('order_analysis_items', lines)
  if (lineErr) {
    await supabase.from('order_analyses').delete().eq('id', analysis.id)
    throw new Error(lineErr.message || 'Could not add the toys')
  }
  return { id: analysis.id, name }
}
