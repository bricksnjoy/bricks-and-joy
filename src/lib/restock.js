// Restock: a monthly routine for ordering, how much of each toy to order, how
// big a buffer each one needs, and which toys have stopped selling.
//
// The routine. Ordering is a set of steps on fixed days of the month — check the
// stock on the 1st, settle the list on the 3rd, buy dollars on the 10th, pay and
// place the order on the 12th — repeated every month (or every 2 or 3). Each step
// knows what it needs: the dollar step works out how many dollars to buy, the
// order step what to put on the batch order. The owner sets the days.
//
// How much to order. Stock plus what is already on its way has to last from
// today until the order after this one arrives: the days until this order is
// placed, plus the time it takes to arrive (the lead time), plus the gap until the
// next order. Demand over those days comes from the forecast (each toy's pace,
// counted over the days it was actually on sale, with the season laid on top).
//
// The buffer. On top of that demand, a buffer for the weeks that sell more than
// usual. It is not a flat 20%: it grows with how unevenly a toy sells (a toy that
// sells 3 every week needs less than one that sells 0 one week and 9 the next),
// with how long the order takes to come, and with how little there is to go on.
// Best sellers are protected more: the toys that make 80% of sales (A) are
// covered 95% of the time, the next 15% (B) 90%, the rest (C) 80%.
//
// Lead times are learned per supplier from past batch orders — from the day
// ordered to the day received, or the expected date where that's all there is.
//
// Promotion alerts. A toy on the shelf that hasn't sold in four months is money
// sitting still. Each one gets a suggestion that fits how long it has sat: feature
// it and bundle it with a top seller, then a discount, then clear it out — never
// below cost. A toy that sold around this time last year is marked seasonal
// instead: hold it and feature it when its season comes.

import { addDays, daysBetween, addMonths, isISODate } from './salesReport'
import { forecastProducts, productKeyer, sumIndex, monthlyHistory, learnSeason, finalSeason } from './forecast'
import { netOf } from './money'

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const normName = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim()
const dayOf = v => {
  if (!v) return ''
  const s = String(v)
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
  const d = new Date(s)
  return isNaN(d) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const median = xs => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export const STEP_KINDS = {
  check: 'Check',
  list: 'Order list',
  fx: 'Buy dollars',
  order: 'Place order',
  plain: 'Task',
  promo: 'Promote',
}

export const DEFAULT_PLAN = {
  everyMonths: 1,          // an order every month; 2 or 3 for every other month or quarter
  anchor: '2026-01',       // the first month of a cycle, for 2- and 3-month cycles
  leadDays: 45,            // order to arrival, until it can be learned from batch orders
  promoDays: 120,          // four months without a sale
  lookbackMonths: 3,       // how far back pace is measured
  service: { A: 95, B: 90, C: 80 },
  steps: [
    { id: 'check', day: 1, kind: 'check', title: 'Check stock and sales', note: 'Count anything that looks wrong and correct it in Inventory, so the order starts from real numbers.' },
    { id: 'list', day: 3, kind: 'list', title: 'Settle the order list', note: 'Go through “What to order”, change any quantity, and send the list to suppliers for prices.' },
    { id: 'fx', day: 10, kind: 'fx', title: 'Convert MVR to dollars', note: 'Buy the dollars for suppliers who charge in USD.' },
    { id: 'order', day: 12, kind: 'order', title: 'Pay and place the order', note: 'Check margins for each supplier, pay them and create the batch order, so the stock shows as on its way.' },
    { id: 'ship', day: 15, kind: 'plain', title: 'Book shipping', note: 'Confirm freight and put the expected arrival date on the batch order.' },
    { id: 'promo', day: 20, kind: 'promo', title: 'Promote slow stock', note: 'Toys not sold in 4 months: feature them, bundle them or mark them down.' },
  ],
  done: {},                // { 'YYYY-MM' cycle: { stepId: 'YYYY-MM-DD' } }
  snooze: {},              // { productId: 'YYYY-MM-DD' } promotion alerts put off until then
  checks: {},              // { 'YYYY-MM' cycle: { supplierKey: order analysis id } } margin checks started
}

/** The saved plan, with anything missing or out of range put back to the default. */
export function cleanPlan(v) {
  const p = v && typeof v === 'object' ? v : {}
  const int = (x, lo, hi, d) => { const n = Math.round(Number(x)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d }
  const steps = Array.isArray(p.steps) && p.steps.length ? p.steps : DEFAULT_PLAN.steps
  const service = p.service && typeof p.service === 'object' ? p.service : {}
  return {
    everyMonths: [1, 2, 3].includes(Number(p.everyMonths)) ? Number(p.everyMonths) : 1,
    anchor: /^\d{4}-\d{2}$/.test(p.anchor || '') ? p.anchor : DEFAULT_PLAN.anchor,
    leadDays: int(p.leadDays, 1, 365, DEFAULT_PLAN.leadDays),
    promoDays: int(p.promoDays, 30, 730, DEFAULT_PLAN.promoDays),
    lookbackMonths: [1, 2, 3, 6, 12].includes(Number(p.lookbackMonths)) ? Number(p.lookbackMonths) : 3,
    service: {
      A: int(service.A, 50, 99, 95),
      B: int(service.B, 50, 99, 90),
      C: int(service.C, 50, 99, 80),
    },
    steps: steps.slice(0, 12).map((s, i) => ({
      id: String(s.id || `s${i}`).slice(0, 24),
      day: int(s.day, 1, 28, 1),
      kind: STEP_KINDS[s.kind] ? s.kind : 'plain',
      title: String(s.title || 'Step').slice(0, 80),
      note: String(s.note || '').slice(0, 300),
    })).sort((a, b) => a.day - b.day),
    done: p.done && typeof p.done === 'object' ? p.done : {},
    snooze: cleanSnooze(p.snooze),
    checks: cleanChecks(p.checks),
  }
}

/** The margin check started for each supplier, kept for the last six cycles. */
function cleanChecks(v) {
  const out = {}
  if (!v || typeof v !== 'object') return out
  Object.keys(v).filter(k => /^\d{4}-\d{2}$/.test(k)).sort().slice(-6).forEach(k => {
    const per = v[k]
    if (!per || typeof per !== 'object') return
    const keep = {}
    Object.entries(per).slice(0, 100).forEach(([sk, id]) => { if (id && typeof id === 'string') keep[String(sk).slice(0, 120)] = id.slice(0, 64) })
    if (Object.keys(keep).length) out[k] = keep
  })
  return out
}

/** Promotion alerts put off: product id → the day they come back. */
function cleanSnooze(v) {
  const out = {}
  if (!v || typeof v !== 'object') return out
  Object.entries(v).slice(0, 500).forEach(([id, d]) => { if (isISODate(d)) out[id] = d })
  return out
}

// ── The routine ──────────────────────────────────────────────────────────────
/** The first month of the cycle that `today` falls in. */
export function cycleStartOf(plan, today) {
  const n = plan.everyMonths
  const [ay, am] = plan.anchor.split('-').map(Number)
  const [ty, tm] = today.slice(0, 7).split('-').map(Number)
  const diff = (ty - ay) * 12 + (tm - am)
  const k = Math.floor(diff / n) * n
  return addMonths(`${plan.anchor}-01`, k)
}

/**
 * This cycle's steps with their dates and where each stands, the day the order
 * should arrive, and the next order day.
 */
export function buildCycle(plan, today, leadDays) {
  const start = cycleStartOf(plan, today)
  const key = start.slice(0, 7)
  const done = plan.done[key] || {}
  const nextStart = addMonths(start, plan.everyMonths)
  const steps = plan.steps.map(s => {
    const date = addDays(start, s.day - 1)
    const doneOn = done[s.id] || null
    const status = doneOn ? 'done' : date < today ? 'late' : date === today ? 'today' : 'upcoming'
    return { ...s, date, doneOn, status }
  })
  const orderStep = steps.find(s => s.kind === 'order')
  // When the order goes in: the day it was placed, its day this cycle, or today
  // if that day has passed without it
  let orderOn = null, nextOrderOn
  const nextOrderStepDay = orderStep ? addDays(nextStart, orderStep.day - 1) : nextStart
  if (orderStep?.doneOn) { orderOn = orderStep.doneOn; nextOrderOn = nextOrderStepDay }
  else if (orderStep) { orderOn = orderStep.date < today ? today : orderStep.date; nextOrderOn = orderOn }
  else nextOrderOn = today
  const arrival = orderOn ? addDays(orderOn, leadDays) : null
  return {
    key, start, end: addDays(nextStart, -1), nextStart, steps,
    orderOn, nextOrderOn, arrival,
    // the gap between one order and the next
    reviewDays: daysBetween(orderStep ? addDays(start, orderStep.day - 1) : start, nextOrderStepDay),
    doneCount: steps.filter(s => s.status === 'done').length,
    lateCount: steps.filter(s => s.status === 'late').length,
  }
}

// ── Lead times ───────────────────────────────────────────────────────────────
const supplierKeyOf = r => (r.supplier_id ? r.supplier_id : r.supplier_name ? 'name:' + normName(r.supplier_name) : null)

/**
 * How long each supplier takes, from past batch orders: order day to the day it
 * was received, or to the expected date where that's all there is.
 * @returns Map supplierKey → { days, n, source: 'received' | 'expected' }
 */
export function learnLeadTimes(purchaseOrders = []) {
  const batches = new Map()
  purchaseOrders.forEach(r => {
    if (r.cost_type === 'extra') return
    const k = r.batch_id || r.id
    if (!batches.has(k)) batches.set(k, r)
  })
  const got = new Map()
  batches.forEach(r => {
    const sk = supplierKeyOf(r)
    const ordered = dayOf(r.order_date)
    if (!sk || !isISODate(ordered)) return
    const g = got.get(sk) || { received: [], expected: [] }
    const rec = dayOf(r.received_at)
    const exp = dayOf(r.expected_date)
    if (r.status === 'received' && isISODate(rec)) {
      const d = daysBetween(ordered, rec)
      if (d >= 1 && d <= 365) g.received.push(d)
    } else if (isISODate(exp)) {
      const d = daysBetween(ordered, exp)
      if (d >= 1 && d <= 365) g.expected.push(d)
    }
    got.set(sk, g)
  })
  const out = new Map()
  got.forEach((g, k) => {
    if (g.received.length) out.set(k, { days: Math.round(median(g.received)), n: g.received.length, source: 'received' })
    else if (g.expected.length) out.set(k, { days: Math.round(median(g.expected)), n: g.expected.length, source: 'expected' })
  })
  return out
}

// ── Best sellers ─────────────────────────────────────────────────────────────
/**
 * A, B or C for every toy, by sales over the last six months: A for the toys
 * that together make 80% of sales, B the next 15%, C the rest.
 */
export function abcClasses(orders, products, today, months = 6) {
  const keyOf = productKeyer(products)
  const from = addDays(addMonths(today, -months), 1)
  const rev = new Map()
  for (const o of orders) {
    if (o.status === 'cancelled') continue
    const d = String(o.order_date || '').slice(0, 10)
    if (!isISODate(d) || d < from || d > today) continue
    const k = keyOf(o)
    if (!k) continue
    rev.set(k.key, (rev.get(k.key) || 0) + netOf(o))
  }
  const total = [...rev.values()].reduce((s, v) => s + v, 0)
  const out = new Map()
  let run = 0
  ;[...rev.entries()].sort((a, b) => b[1] - a[1]).forEach(([k, v]) => {
    const before = run
    run += v
    // A toy is in A if the running total before it is still under 80%
    out.set(k, total <= 0 ? 'C' : before / total < 0.8 ? 'A' : before / total < 0.95 ? 'B' : 'C')
  })
  return out
}

/** The z-score for a one-sided service level (e.g. 95 → 1.645). */
export function zFor(pct) {
  const p = Math.min(0.999, Math.max(0.5, pct / 100))
  // Acklam's rational approximation of the normal quantile, upper region
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.383577518672690e2, -3.066479806614716e1, 2.506628277459239]
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1]
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783]
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416]
  if (p > 0.97575) {
    const q = Math.sqrt(-2 * Math.log(1 - p))
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  }
  const q = p - 0.5, r = q * q
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
}

/** How evenly a toy sells, in words. spread = week-to-week variance over the mean. */
export const evenness = spread => (spread < 1.5 ? 'steady' : spread < 3 ? 'uneven' : 'very uneven')

/**
 * The buffer for a run of days: enough for the weeks that sell more than usual,
 * at the toy's service level. Never more than the demand itself.
 */
export function bufferFor({ demand, spread, sold, z }) {
  if (!(demand > 0)) return 0
  const sd = Math.sqrt(Math.max(1, spread) * demand + (demand * demand) / Math.max(1, sold))
  return Math.min(demand, Math.max(0, z * sd))
}

// ── The order list ───────────────────────────────────────────────────────────
/**
 * Every toy that sells, with how much to order and why.
 *
 * @param p.orders, p.products, p.purchaseOrders, p.suppliers, p.catalog (supplier_products)
 * @param p.plan     cleanPlan(...)
 * @param p.season   12 season indexes (forecast.finalSeason)
 * @param p.today    'YYYY-MM-DD'
 * @param p.rate     MVR per 1 USD
 */
export function buildOrderList({ orders = [], products = [], purchaseOrders = [], suppliers = [], catalog = [], plan, season, today, rate }) {
  const idx = season || Array(12).fill(1)
  const lead = learnLeadTimes(purchaseOrders)
  const abc = abcClasses(orders, products, today)
  const cycle = buildCycle(plan, today, plan.leadDays)
  const supById = new Map(suppliers.map(s => [s.id, s]))
  const productById = new Map(products.map(p => [p.id, p]))

  // Who each toy comes from: its latest batch order, else the supplier catalog
  const supplierOf = new Map()
  ;[...purchaseOrders].filter(r => r.cost_type !== 'extra')
    .sort((a, b) => String(a.order_date || '').localeCompare(String(b.order_date || '')))
    .forEach(r => {
      const id = r.product_id || products.find(p => normName(p.name) === normName(r.product_name))?.id
      const sk = supplierKeyOf(r)
      if (id && sk) supplierOf.set(id, { key: sk, id: r.supplier_id || null, name: supById.get(r.supplier_id)?.name || r.supplier_name || 'Supplier' })
    })
  // Then the supplier set on the toy itself
  products.forEach(p => {
    if (!supplierOf.has(p.id) && p.supplier_id) supplierOf.set(p.id, { key: p.supplier_id, id: p.supplier_id, name: supById.get(p.supplier_id)?.name || 'Supplier' })
  })
  const catalogOf = new Map()
  catalog.forEach(c => {
    if (!c.product_id) return
    if (!catalogOf.has(c.product_id) || c.is_favorite) catalogOf.set(c.product_id, c)
    if (!supplierOf.has(c.product_id) && (c.supplier_id || c.supplier_name)) {
      supplierOf.set(c.product_id, { key: supplierKeyOf(c), id: c.supplier_id || null, name: supById.get(c.supplier_id)?.name || c.supplier_name || 'Supplier' })
    }
  })

  // On its way: batch orders not yet received
  const onOrder = {}
  purchaseOrders.forEach(r => {
    if (r.cost_type === 'extra' || (r.status !== 'pending' && r.status !== 'ordered')) return
    const id = r.product_id || products.find(p => normName(p.name) === normName(r.product_name))?.id
    if (id) onOrder[id] = (onOrder[id] || 0) + num(r.qty)
  })

  // Pace: the look-back, and a year for toys that sold out before it began
  const to = today
  const from = addDays(addMonths(today, -plan.lookbackMonths), 1)
  const recent = forecastProducts({ orders, products, onOrder, from, to, horizonEnd: addDays(today, 30), season: idx })
  const yearRows = forecastProducts({ orders, products, onOrder, from: addDays(addMonths(today, -12), 1), to, horizonEnd: addDays(today, 30), season: idx })
  const have = new Set(recent.map(r => r.key))
  const rows = [
    ...recent.map(r => ({ r, longer: false })),
    ...yearRows.filter(r => !have.has(r.key) && r.id && r.stock <= 0).map(r => ({ r, longer: true })),
  ]

  const list = rows.filter(({ r }) => r.id && productById.has(r.id)).map(({ r, longer }) => {
    const p = productById.get(r.id)
    const sup = supplierOf.get(r.id) || null
    const supRow = sup?.id ? supById.get(sup.id) : null
    const learned = sup ? lead.get(sup.key) : null
    const leadDays = learned ? learned.days : plan.leadDays
    const cls = abc.get(r.key) || 'C'
    const service = plan.service[cls]
    const z = zFor(service)

    // From today until the order after this one arrives
    const orderOn = cycle.nextOrderOn < today ? today : cycle.nextOrderOn
    const coverTo = addDays(orderOn, cycle.reviewDays + leadDays)
    const coverDays = daysBetween(today, coverTo)
    const demand = r.base * sumIndex(addDays(today, 1), coverTo, idx)
    const buffer = bufferFor({ demand, spread: r.spread, sold: r.sold, z })
    // Until anything ordered now could arrive
    const leadEnd = addDays(today, leadDays)
    const leadDemand = r.base * sumIndex(addDays(today, 1), leadEnd, idx)
    const leadBuffer = bufferFor({ demand: leadDemand, spread: r.spread, sold: r.sold, z })
    const reorderPoint = Math.ceil(leadDemand + leadBuffer)

    const stock = num(p.stock_qty)
    const coming = num(onOrder[r.id])
    const available = Math.max(0, stock) + coming
    let qty = Math.max(0, Math.ceil(demand + buffer - available))
    const cat = catalogOf.get(r.id)
    const moq = num(cat?.moq)
    const moqApplied = qty > 0 && moq > qty
    if (moqApplied) qty = Math.ceil(moq)

    const unitCost = num(p.cost_price)
    const usdSupplier = !!supRow && (String(supRow.currency || '').toUpperCase() === 'USD' || !!supRow.is_overseas)
    const unitUsd = num(cat?.cost_usd) > 0 ? num(cat.cost_usd) : usdSupplier && rate > 0 ? unitCost / rate : 0

    let status = 'ok'
    if (stock <= 0) status = 'out'
    else if (available < reorderPoint) status = 'urgent'
    else if (qty > 0) status = 'order'
    // Days the shelf (and what's coming) lasts at this pace
    const lastsDays = r.base > 0 ? available / (r.base * (sumIndex(addDays(today, 1), addDays(today, 90), idx) / 90 || 1)) : Infinity

    return {
      id: r.id, key: r.key, name: p.name, category: p.category || '', photo: p.photo_url || null,
      sku: p.sku || '', cls, service, z,
      sold: r.sold, daysOnSale: r.daysOnSale, windowDays: r.windowDays, perWeek: r.perWeek, base: r.base,
      spread: r.spread, evenness: evenness(r.spread), weeks: r.weeks, longer,
      supplier: sup ? sup.name : null, supplierKey: sup?.key || null, supplierId: sup?.id || null,
      leadDays, leadSource: learned ? learned.source : 'default', leadN: learned ? learned.n : 0,
      orderOn, coverTo, coverDays, demand, buffer, leadDemand, reorderPoint,
      stock, coming, available, qty, moq, moqApplied,
      unitCost, cost: qty * unitCost, usdSupplier, unitUsd, usd: qty * unitUsd,
      runsOut: r.runsOut, lastsDays, status,
    }
  })

  const rank = { out: 0, urgent: 1, order: 2, ok: 3 }
  list.sort((a, b) => (rank[a.status] - rank[b.status]) || (b.cost - a.cost) || a.name.localeCompare(b.name))
  return { list, cycle, lead }
}

/**
 * The Restock Planner's order list from the raw records and the saved settings,
 * so any page that suggests quantities (Order Analysis) gives the same numbers
 * as the Planner: same season, same buffers, same learned lead times.
 */
export function plannerList({ orders = [], products = [], purchaseOrders = [], suppliers = [], catalog = [], planValue, seasonAdjust, today, rate }) {
  const plan = cleanPlan(planValue)
  const season = finalSeason(learnSeason(monthlyHistory(orders, products, today), today), seasonAdjust || {})
  return { ...buildOrderList({ orders, products, purchaseOrders, suppliers, catalog, plan, season, today, rate }), plan }
}

/** What the order comes to, per supplier, in MVR and in dollars. */
export function orderTotals(list, rate) {
  const by = new Map()
  list.filter(r => r.qty > 0).forEach(r => {
    const k = r.supplierKey || 'none'
    const g = by.get(k) || { key: k, name: r.supplier || 'No supplier on record', usd: 0, mvr: 0, items: 0, units: 0, usdSupplier: r.usdSupplier }
    g.mvr += r.cost; g.usd += r.usd; g.items++; g.units += r.qty
    g.usdSupplier = g.usdSupplier || r.usdSupplier
    by.set(k, g)
  })
  const groups = [...by.values()].sort((a, b) => b.mvr - a.mvr)
  const usdGroups = groups.filter(g => g.usdSupplier)
  const usd = usdGroups.reduce((s, g) => s + g.usd, 0)
  return {
    groups, usdGroups,
    mvr: groups.reduce((s, g) => s + g.mvr, 0),
    usd, usdInMvr: usd * (rate || 0),
    items: groups.reduce((s, g) => s + g.items, 0),
    units: groups.reduce((s, g) => s + g.units, 0),
  }
}

// ── Reinvesting the profit ───────────────────────────────────────────────────
/**
 * What a budget pays for: the order list first, toys that are out or running out
 * before the rest and best sellers before slower ones, then new toys with
 * whatever is left. `sold` is the pieces sold per product id over the period.
 */
export function reinvestPlan(list, { budget, sold = {}, avgCost = 0 }) {
  const urgent = r => (r.status === 'out' || r.status === 'urgent' ? 1 : 0)
  const wanted = list.filter(r => r.qty > 0)
    .sort((a, b) => urgent(b) - urgent(a) || (sold[b.id] || 0) - (sold[a.id] || 0))
  let left = budget
  const funded = []
  for (const r of wanted) {
    if (left <= 0) break
    const qty = left >= r.cost ? r.qty : r.unitCost > 0 ? Math.floor(left / r.unitCost) : 0
    if (qty <= 0) continue
    const cost = qty === r.qty ? r.cost : qty * r.unitCost
    funded.push({ id: r.id, name: r.name, qty, cost, full: qty === r.qty })
    left -= cost
  }
  const spent = funded.reduce((s, f) => s + f.cost, 0)
  const needed = wanted.reduce((s, r) => s + r.cost, 0)
  const forNew = Math.max(0, left)
  return {
    funded, spent, needed, wanted: wanted.length, short: Math.max(0, needed - spent),
    forNew, newToys: avgCost > 0 ? Math.floor(forNew / avgCost) : 0,
  }
}

// ── Promotion alerts ─────────────────────────────────────────────────────────
export const TIERS = [
  { key: 'promote', from: 0, pct: 10, label: 'Promote', hint: 'Feature it, bundle it, or take 10% off' },
  { key: 'discount', from: 180, pct: 20, label: 'Discount', hint: 'Six months without a sale: 20% off' },
  { key: 'clear', from: 270, pct: 35, label: 'Clear out', hint: 'Nine months: clear it, down to cost if need be' },
]

/**
 * Toys on the shelf that have not sold in `promoDays` days, each with what to do.
 * @param p.fast  the order list, for a top seller in the same category to bundle with
 */
export function promotionAlerts({ orders = [], products = [], today, promoDays = 120, fast = [] }) {
  const keyOf = productKeyer(products)
  const last = new Map(), lastYear = new Map()
  // The same weeks last year, starting today: did it sell then?
  const lyFrom = addDays(today, -365), lyTo = addDays(today, -365 + 75)
  for (const o of orders) {
    if (o.status === 'cancelled') continue
    const d = String(o.order_date || '').slice(0, 10)
    if (!isISODate(d) || d > today) continue
    const k = keyOf(o)
    if (!k?.p) continue
    if (!last.has(k.p.id) || d > last.get(k.p.id)) last.set(k.p.id, d)
    if (d >= lyFrom && d <= lyTo) {
      const g = lastYear.get(k.p.id) || { units: 0, first: d }
      g.units += num(o.qty); if (d < g.first) g.first = d
      lastYear.set(k.p.id, g)
    }
  }
  const topByCat = new Map()
  fast.filter(r => r.cls === 'A' && r.stock > 0).forEach(r => {
    if (!topByCat.has(r.category) || r.perWeek > topByCat.get(r.category).perWeek) topByCat.set(r.category, r)
  })

  const out = []
  products.forEach(p => {
    if (p.discontinued || num(p.stock_qty) <= 0) return
    const lastSold = last.get(p.id) || null
    const added = dayOf(p.created_at)
    const since = lastSold || (isISODate(added) ? added : null)
    if (!since) return
    const days = daysBetween(since, today)
    if (days < promoDays) return

    const stock = num(p.stock_qty), cost = num(p.cost_price), price = num(p.sell_price)
    const ly = lastYear.get(p.id)
    const seasonal = ly && ly.units >= 2
    const tier = [...TIERS].reverse().find(t => days >= Math.max(t.from, promoDays)) || TIERS[0]
    const floor = cost > 0 ? cost * 1.05 : 0
    const cut = price * (1 - tier.pct / 100)
    let promoPrice = Math.floor(Math.max(floor, cut) / 5) * 5
    if (promoPrice < floor) promoPrice = Math.ceil(floor / 5) * 5
    // No room to discount: the price is at cost, or so near it that the lowest
    // allowed price isn't below it
    const belowCost = price > 0 && cost > 0 && (price <= floor || promoPrice >= price)
    const partner = topByCat.get(p.category || '')
    out.push({
      id: p.id, name: p.name, category: p.category || '', photo: p.photo_url || null, sku: p.sku || '',
      stock, cost, price, tied: stock * cost, atPrice: stock * price,
      lastSold, neverSold: !lastSold, since, days, months: Math.floor(days / 30.4),
      action: seasonal ? 'seasonal' : tier.key,
      label: seasonal ? 'Seasonal' : tier.label,
      hint: seasonal ? 'Sold around this time last year — hold it and feature it when its season comes' : tier.hint,
      pct: seasonal || belowCost || !(price > 0) ? 0 : Math.round((1 - promoPrice / price) * 100),
      promoPrice: seasonal || belowCost || !(price > 0) ? null : promoPrice,
      belowCost,
      seasonal: seasonal ? { units: ly.units, from: ly.first, backOn: addDays(ly.first, 365) } : null,
      partner: partner && partner.id !== p.id ? { id: partner.id, name: partner.name } : null,
    })
  })
  const order = { clear: 0, discount: 1, promote: 2, seasonal: 3 }
  return out.sort((a, b) => (order[a.action] - order[b.action]) || (b.tied - a.tied))
}

/** Selling, but the shelf holds far more than it will sell soon. */
export function overstocked(list, days = 270) {
  return list.filter(r => r.stock > 0 && r.lastsDays > days && r.base > 0)
    .sort((a, b) => (b.stock * b.unitCost) - (a.stock * a.unitCost))
}

/** One line on why a toy's buffer is the size it is. */
export function bufferWhy(r) {
  const how = r.evenness === 'steady' ? 'sells steadily' : r.evenness === 'uneven' ? 'sells unevenly week to week' : 'sells very unevenly — some weeks nothing, some weeks a lot'
  const cls = r.cls === 'A' ? 'a best seller (A)' : r.cls === 'B' ? 'a middle seller (B)' : 'a slower seller (C)'
  return `It ${how}, and is ${cls}, so the buffer covers ${r.service}% of the busier weeks`
}
