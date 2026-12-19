// Keeping a completed order analysis and its batch order the same.
//
// An analysis is where an order is planned; "Create batch order" turns it into
// rows in purchase_orders, which is what the supplier is paid against and what
// accounting counts. After that there were two copies of the same order — the
// analysis lines and the batch order lines — and either could be edited on its
// own page without the other knowing. They drifted: one order, two totals.
//
// So once an analysis is converted, the batch order is the one true copy of
// what was ordered — products, quantities, unit costs and extra costs — and:
//
//   - the analysis pulls the order into itself whenever it is opened or listed,
//     and the Batch Orders page asks for the same pull after every edit, so a
//     change made there shows in the analysis;
//   - an edit made in the analysis is written to the batch order straight away,
//     so a change made here shows there.
//
// What stays the analysis's own is the planning around the order: planned sell
// prices, notes, target margin. The order has nowhere to keep those.
//
// Edits from the analysis are only accepted while every order is still pending
// or ordered. A received order has put its stock on the shelves, and changing it
// has to adjust stock too — the Batch Orders page does that, so a received order
// is changed there, and the change still shows in the analysis.
//
// Each order line remembers the analysis line it stands for (analysis_item_id).
// Lines from before that column existed are matched by product, then by name,
// and get the link written onto them the first time they are pulled.

import { supabase } from './supabase'
import { logAudit } from './audit'

const num = v => (v === '' || v == null || isNaN(Number(v)) ? 0 : Number(v))
const money = v => Math.round(num(v) * 100) / 100
const nameKey = n => String(n || '').trim().toLowerCase()

// The cost types both pages offer; anything else is an "Other" with a label.
const PRESET_COSTS = ['Transaction charge', 'Local delivery', 'Shipping / Freight', 'Customs / Duty']

export const OPEN_STATUSES = new Set(['pending', 'ordered'])

export const newId = () => (window.crypto?.randomUUID?.()
  || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  }))

/** The batch ids a converted analysis became — one per vendor. */
export const batchIdsOf = a => String(a?.batch_id || '').split(',').map(s => s.trim()).filter(Boolean)

async function orderLines(ids) {
  const { data, error } = await supabase.from('purchase_orders').select('*').in('batch_id', ids).order('created_at')
  return error ? null : (data || [])
}

const isCost = l => l.cost_type === 'extra'
const editableOf = lines => lines.every(l => OPEN_STATUSES.has(l.status || 'pending'))

// Pair each order line with the analysis line it stands for: the stored link
// first, then the same product, then the same name.
function pairLines(lines, items) {
  const byId = new Map(items.map(i => [i.id, i]))
  const used = new Set()
  const pairs = []
  const loose = []
  for (const l of lines) {
    const it = l.analysis_item_id ? byId.get(l.analysis_item_id) : null
    if (it && !used.has(it.id)) { pairs.push([l, it]); used.add(it.id) } else loose.push(l)
  }
  const added = []
  for (const l of loose) {
    const free = items.filter(i => !used.has(i.id))
    const it = (l.product_id && free.find(i => i.product_id === l.product_id))
      || free.find(i => nameKey(i.product_name) === nameKey(l.product_name))
    if (it) { pairs.push([l, it]); used.add(it.id) } else added.push(l)
  }
  return { pairs, added, dropped: items.filter(i => !used.has(i.id)) }
}

// An order's cost line, as the analysis's extra-costs list shows it.
function costFromLine(l, tagged) {
  const name = String(l.product_name || '').replace(/\s*\(share\)\s*$/i, '').trim()
  const preset = PRESET_COSTS.includes(name)
  return {
    type: preset ? name : 'Other',
    label: preset ? '' : name,
    amount: String(money(num(l.unit_cost) * (num(l.qty) || 1))),
    supplier_id: tagged ? (l.supplier_id || null) : null,
    po_id: l.id,
  }
}

const costName = c => (c.type === 'Other' ? (String(c.label || '').trim() || 'Other cost') : c.type)
const sameCosts = (a, b) => JSON.stringify((a || []).map(c => [c.po_id || null, costName(c), money(c.amount), c.supplier_id || null]))
  === JSON.stringify((b || []).map(c => [c.po_id || null, costName(c), money(c.amount), c.supplier_id || null]))

// One pull per analysis at a time: the list and the open analysis can both ask
// as a page loads, and two at once would each add the same new line.
const inflight = new Map()

/**
 * Make a converted analysis match its batch order(s) as they are now.
 *
 * Answers null when there is nothing to do (a draft, or the order could not be
 * read), { missing: true } when the order has been deleted — the analysis is
 * then left alone as the record of what was planned — and otherwise
 * { editable, changed, extra_costs }.
 */
export function pullOrderIntoAnalysis(a) {
  if (!a?.id) return Promise.resolve(null)
  if (inflight.has(a.id)) return inflight.get(a.id)
  const run = pull(a).finally(() => inflight.delete(a.id))
  inflight.set(a.id, run)
  return run
}

async function pull(a) {
  const ids = batchIdsOf(a)
  if (!a || a.status !== 'converted' || !ids.length) return null
  const lines = await orderLines(ids)
  if (!lines) return null
  if (!lines.length) return { missing: true, editable: false }

  const [{ data: items, error: itemErr }, { data: fresh }] = await Promise.all([
    supabase.from('order_analysis_items').select('*').eq('analysis_id', a.id).order('sort_order').order('created_at'),
    supabase.from('order_analyses').select('extra_costs').eq('id', a.id).maybeSingle(),
  ])
  if (itemErr) return null

  const productLines = lines.filter(l => !isCost(l))
  const costLines = lines.filter(isCost)
  const canLink = 'analysis_item_id' in lines[0]
  const { pairs, added, dropped } = pairLines(productLines, items || [])
  const writes = []
  const before = []

  // Lines on both sides: the order's quantity and price win.
  for (const [l, it] of pairs) {
    const patch = {}
    if (num(it.qty) !== num(l.qty)) patch.qty = num(l.qty)
    if (Math.abs(num(it.unit_cost) - num(l.unit_cost)) > 0.004) patch.unit_cost = num(l.unit_cost)
    if (Object.keys(patch).length) {
      before.push({ product: it.product_name, qty: num(it.qty), unit_cost: num(it.unit_cost) })
      writes.push(supabase.from('order_analysis_items').update(patch).eq('id', it.id))
    }
    if (canLink && l.analysis_item_id !== it.id) {
      writes.push(supabase.from('purchase_orders').update({ analysis_item_id: it.id }).eq('id', l.id))
    }
  }

  // Lines added to the order on the Batch Orders page join the analysis, at the
  // product's own sell price where it is an inventory product.
  if (added.length) {
    const pids = [...new Set(added.map(l => l.product_id).filter(Boolean))]
    const { data: ps } = pids.length
      ? await supabase.from('products').select('id, sell_price, sku, category, brand, stock_qty').in('id', pids)
      : { data: [] }
    const prod = new Map((ps || []).map(p => [p.id, p]))
    const base = (items || []).reduce((m, i) => Math.max(m, num(i.sort_order)), 0) + 1
    const records = added.map((l, n) => {
      const p = prod.get(l.product_id)
      return {
        id: newId(),
        analysis_id: a.id, source: l.product_id ? 'inventory' : 'manual',
        product_id: l.product_id || null, supplier_product_id: null,
        product_name: l.product_name || 'Product',
        sku: p?.sku || null, category: p?.category || null, brand: p?.brand || null,
        image_url: l.image_url || null,
        qty: num(l.qty), unit_cost: num(l.unit_cost), sell_price: num(p?.sell_price),
        current_stock: p ? num(p.stock_qty) : null,
        sort_order: base + n,
      }
    })
    const { error } = await supabase.from('order_analysis_items').insert(records)
    if (!error && canLink) {
      added.forEach((l, n) => writes.push(supabase.from('purchase_orders').update({ analysis_item_id: records[n].id }).eq('id', l.id)))
    }
  }

  // Lines taken off the order leave the analysis too.
  if (dropped.length) {
    dropped.forEach(it => before.push({ product: it.product_name, qty: num(it.qty), unit_cost: num(it.unit_cost), removed: true }))
    writes.push(supabase.from('order_analysis_items').delete().in('id', dropped.map(i => i.id)))
  }

  // Extra costs: the order's cost lines, one each. With one order a cost is
  // simply "shared"; with several, each belongs to the order it is on. A blank
  // row just added in the analysis and not yet given an amount is kept.
  const current = fresh?.extra_costs || a.extra_costs || []
  const blanks = current.filter(c => c.po_id && money(c.amount) <= 0 && !costLines.some(l => l.id === c.po_id))
  const extra_costs = [...costLines.map(l => costFromLine(l, ids.length > 1)), ...blanks]
  const costsChanged = !sameCosts(current, extra_costs)
  if (costsChanged) {
    writes.push(supabase.from('order_analyses').update({ extra_costs, updated_at: new Date().toISOString() }).eq('id', a.id))
  }

  await Promise.all(writes)

  const changed = before.length > 0 || added.length > 0 || costsChanged
  if (before.length || added.length) {
    // What the analysis said before it was brought in line, so nothing is lost.
    logAudit('update', 'order_analysis',
      `${a.name || 'Analysis'} — brought in line with ${a.batch_no || 'its batch order'}`,
      { changed: before, added: added.map(l => ({ product: l.product_name, qty: num(l.qty), unit_cost: num(l.unit_cost) })) })
  }
  return { editable: editableOf(lines), changed, extra_costs }
}

/** After a batch order changes on the Batch Orders page: update the analysis it came from, if any. */
export async function syncAnalysisForBatch(batchId) {
  if (!batchId) return null
  const { data } = await supabase.from('order_analyses').select('*').eq('status', 'converted').ilike('batch_id', `%${batchId}%`)
  const a = (data || []).find(x => batchIdsOf(x).includes(batchId))
  return a ? pullOrderIntoAnalysis(a) : null
}

// ── From the analysis to the order ──────────────────────────────────────────

async function openOrder(a) {
  const ids = batchIdsOf(a)
  if (!ids.length) throw new Error('This analysis has no batch order')
  const lines = await orderLines(ids)
  if (!lines) throw new Error('Could not read the batch order')
  if (!lines.length) throw new Error('Its batch order has been deleted')
  if (!editableOf(lines)) throw new Error('Its batch order has been received or cancelled — change it on the Batch Orders page')
  return { ids, lines }
}

// The details every line of one order carries.
function stampOf(lines, batchId) {
  const ref = lines.find(l => l.batch_id === batchId && !isCost(l)) || lines.find(l => l.batch_id === batchId)
  return {
    supplier_id: ref.supplier_id || null, supplier_name: ref.supplier_name || '',
    status: ref.status || 'pending', order_date: ref.order_date, expected_date: ref.expected_date || null,
    batch_id: batchId, batch_no: ref.batch_no,
  }
}

// Which order a product or a cost belongs in: its vendor's, or the only one.
function batchFor(ids, lines, supplierId) {
  if (ids.length === 1) return ids[0]
  const hit = supplierId && lines.find(l => !isCost(l) && l.supplier_id === supplierId)
  return hit ? hit.batch_id : null
}

const lineFor = (lines, it) => lines.find(l => !isCost(l) && l.analysis_item_id === it.id)
  || lines.find(l => !isCost(l) && !l.analysis_item_id
    && ((it.product_id && l.product_id === it.product_id) || nameKey(l.product_name) === nameKey(it.product_name)))

/**
 * Delete order lines without losing a payment. A payment is attached to one
 * line of its order (the first product) and the database deletes payments
 * along with their line, so before a line goes its payments move to a line of
 * the same order that stays.
 */
export async function deleteOrderLines(ids, lines) {
  if (!ids.length) return { error: null }
  const gone = new Set(ids)
  for (const b of [...new Set(lines.filter(l => gone.has(l.id)).map(l => l.batch_id))]) {
    const keep = lines.find(l => l.batch_id === b && !gone.has(l.id) && !isCost(l))
      || lines.find(l => l.batch_id === b && !gone.has(l.id))
    const leaving = lines.filter(l => l.batch_id === b && gone.has(l.id)).map(l => l.id)
    if (keep && leaving.length) {
      const { error } = await supabase.from('supplier_payments').update({ purchase_order_id: keep.id }).in('purchase_order_id', leaving)
      if (error) return { error }
    }
  }
  return supabase.from('purchase_orders').delete().in('id', ids)
}

/**
 * Write analysis lines to the order: a line already on it gets the new
 * quantity and price, a new one is added to its vendor's order.
 * `vendorIdOf(item)` says which vendor a line belongs to.
 */
export async function pushItemsToOrder(a, items, vendorIdOf) {
  const { ids, lines } = await openOrder(a)
  const canLink = 'analysis_item_id' in lines[0]
  const canSell = 'sell_price' in lines[0]
  for (const it of items) {
    const qty = Math.max(1, parseInt(it.qty, 10) || 1)
    const unit = money(it.unit_cost)
    const sell = money(it.sell_price)
    const line = lineFor(lines, it)
    if (line) {
      const patch = {}
      if (num(line.qty) !== qty) patch.qty = qty
      if (Math.abs(num(line.unit_cost) - unit) > 0.004) patch.unit_cost = unit
      if (canSell && sell > 0 && Math.abs(num(line.sell_price) - sell) > 0.004) patch.sell_price = sell
      if (canLink && line.analysis_item_id !== it.id) patch.analysis_item_id = it.id
      if (Object.keys(patch).length) {
        const { error } = await supabase.from('purchase_orders').update(patch).eq('id', line.id)
        if (error) throw new Error(error.message)
        Object.assign(line, patch)
      }
      continue
    }
    const batchId = batchFor(ids, lines, vendorIdOf?.(it))
    if (!batchId) throw new Error(`${it.product_name}'s vendor has no batch order in this analysis`)
    const record = {
      ...stampOf(lines, batchId),
      product_id: it.product_id || null, product_name: it.product_name,
      qty, unit_cost: unit, image_url: it.image_url || null,
      notes: `From analysis "${a.name || ''}"`,
      ...(canSell && sell > 0 ? { sell_price: sell } : null),
      ...(canLink ? { analysis_item_id: it.id } : null),
    }
    const { data, error } = await supabase.from('purchase_orders').insert(record).select()
    if (error) throw new Error(error.message)
    if (data?.[0]) lines.push(data[0])
  }
}

/** Take analysis lines off the order. Refuses to empty an order — that is deleting it, done on Batch Orders. */
export async function removeItemsFromOrder(a, items) {
  const { lines } = await openOrder(a)
  const doomed = items.map(it => lineFor(lines, it)).filter(Boolean)
  const gone = new Set(doomed.map(l => l.id))
  for (const b of new Set(doomed.map(l => l.batch_id))) {
    if (!lines.some(l => l.batch_id === b && !isCost(l) && !gone.has(l.id))) {
      const no = lines.find(l => l.batch_id === b)?.batch_no || 'the batch order'
      throw new Error(`That would leave ${no} with no products — delete the order on the Batch Orders page instead`)
    }
  }
  const { error } = await deleteOrderLines([...gone], lines)
  if (error) throw new Error(error.message)
}

/**
 * Write the analysis's extra costs to the order. Each cost is one cost line,
 * named by its po_id (given to a new cost the moment it is added, so it is the
 * same line however many times this runs). `prev` is the list before the edit:
 * only a cost that was in it and is gone now is deleted, so a cost added on the
 * Batch Orders page meanwhile is never touched.
 */
export async function pushCostsToOrder(a, prev, next) {
  const { ids, lines } = await openOrder(a)
  const removed = (prev || []).filter(c => c.po_id && !(next || []).some(n => n.po_id === c.po_id))
  const toDelete = removed.map(c => c.po_id)
  for (const c of next || []) {
    if (!c.po_id) continue
    const amount = money(c.amount)
    const line = lines.find(l => l.id === c.po_id)
    if (amount <= 0) { if (line) toDelete.push(line.id); continue }
    const batchId = batchFor(ids, lines, c.supplier_id) || (line && line.batch_id)
    if (!batchId) throw new Error('Pick which order this cost belongs to')
    if (line) {
      const patch = {}
      if (line.product_name !== costName(c)) patch.product_name = costName(c)
      if (Math.abs(num(line.unit_cost) - amount) > 0.004 || num(line.qty) !== 1) { patch.unit_cost = amount; patch.qty = 1 }
      if (line.batch_id !== batchId) Object.assign(patch, stampOf(lines, batchId))
      if (Object.keys(patch).length) {
        const { error } = await supabase.from('purchase_orders').update(patch).eq('id', line.id)
        if (error) throw new Error(error.message)
      }
    } else {
      const { error } = await supabase.from('purchase_orders').insert({
        id: c.po_id, ...stampOf(lines, batchId),
        product_id: null, product_name: costName(c), qty: 1, unit_cost: amount, cost_type: 'extra',
      })
      if (error) throw new Error(error.message)
    }
  }
  const known = new Set(lines.map(l => l.id))
  const { error } = await deleteOrderLines(toDelete.filter(id => known.has(id)), lines)
  if (error) throw new Error(error.message)
}
