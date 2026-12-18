// What the coming weeks should sell, toy by toy, season by season.
//
// Three ideas, each simple enough to check by hand:
//
// 1. Pace is measured over the days a toy was actually on sale. Ten sold in a
//    two-month window means one thing for a toy that was there all along and
//    quite another for one that arrived twenty days ago — that one was selling
//    at thirty per two months. Dividing by the whole window (the old way) made
//    every new line look slow, and new lines selling well are exactly the ones
//    that run out. A toy cannot have been on sale before it was added, nor after
//    its first sale in the window, so the on-sale days start at whichever of
//    those comes first, and never before the window. A toy with nothing left on
//    the shelf stopped being on sale at its last sale, so its days end there.
//    At least a week is always counted, so one lucky first day does not read
//    as a pace.
//
// 2. Seasons are learned from the shop's own history. Each past month's daily
//    sales are set against the shop's overall growth line (a straight line
//    through the log of monthly sales, so a growing shop does not read as an
//    ever-busier season), and what is left over is that month's season: a
//    December that sold 1.8 times the line is a ×1.8 month. One year of history
//    is trusted less than two, so a single year's reading is pulled part of the
//    way back towards normal. The owner can nudge any month (Eid, school
//    holidays) on top of what was learned.
//
// 3. Recent weeks count a little more than older ones, without betting on a
//    trend continuing: the second half of the on-sale days weighs 60%, the first
//    40%. Every forecast comes with a range — the 80% band from how unevenly the
//    toy sells week to week, plus how little there is to go on when it has only
//    sold a handful.
//
// Demand is every order that was not cancelled. An order still waiting to be
// paid or delivered is a toy somebody wants, which is what a forecast is about.
//
// Dates are 'YYYY-MM-DD' strings, with the arithmetic from salesReport.js.

import { addDays, daysBetween, startOfMonth, endOfMonth, addMonths, isISODate } from './salesReport'
import { netOf } from './money'

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const normName = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim()
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const Z80 = 1.2816   // a two-sided 80% band

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const MON = MONTHS.map(m => m.slice(0, 3))

export const LOOKBACKS = [
  { key: '1m', label: '1 month', months: 1 },
  { key: '2m', label: '2 months', months: 2 },
  { key: '3m', label: '3 months', months: 3 },
  { key: '6m', label: '6 months', months: 6 },
]
export const HORIZONS = [
  { key: '4w', label: '4 weeks', days: 28 },
  { key: '2m', label: '2 months', months: 2 },
  { key: '3m', label: '3 months', months: 3 },
  { key: '6m', label: '6 months', months: 6 },
]

/** The look-back window ending today: "2 months" on 18 Dec is 19 Oct – 18 Dec. */
export function lookbackRange(key, today) {
  const lb = LOOKBACKS.find(l => l.key === key) || LOOKBACKS[1]
  return [addDays(addMonths(today, -lb.months), 1), today]
}
/** The days ahead: tomorrow up to the horizon. */
export function horizonRange(key, today) {
  const h = HORIZONS.find(x => x.key === key) || HORIZONS[1]
  return [addDays(today, 1), h.days ? addDays(today, h.days) : addMonths(today, h.months)]
}

// ── Seasons ──────────────────────────────────────────────────────────────────
const monthOf = d => +d.slice(5, 7) - 1   // 0 = January
const daysInMonth = m => +endOfMonth(m + '-01').slice(8, 10)

/** Sum of the season index over every day from a to b, inclusive. */
export function sumIndex(a, b, idx) {
  if (!isISODate(a) || !isISODate(b) || a > b) return 0
  let s = 0
  for (let m = startOfMonth(a); m <= b; m = addMonths(m, 1)) {
    const start = m < a ? a : m
    const last = endOfMonth(m)
    const end = last > b ? b : last
    s += (daysBetween(start, end) + 1) * idx[monthOf(m)]
  }
  return s
}
/** The average season index over a run of days. */
export const avgIndex = (a, b, idx) => {
  const days = daysBetween(a, b) + 1
  return days > 0 ? sumIndex(a, b, idx) / days : 1
}

const isChargeOf = byName => o => !o.product_id && !byName.has(normName(o.product_name))

/**
 * Which toy an order line is for: by id, or by name for lines typed by hand.
 * Returns null for charges (delivery, gift wrap), which are not toys.
 */
export function productKeyer(products = []) {
  const byId = new Map(products.map(p => [p.id, p]))
  const byName = new Map()
  products.forEach(p => { const k = normName(p.name); if (k && !byName.has(k)) byName.set(k, p) })
  const isCharge = isChargeOf(byName)
  return o => {
    if (isCharge(o)) return null
    const p = o.product_id ? byId.get(o.product_id) : byName.get(normName(o.product_name))
    return { p, key: p ? p.id : (o.product_id || 'name:' + normName(o.product_name)) }
  }
}

/** Items wanted between two dates (orders not cancelled), for toys that `keep` allows. */
export function demandBetween(orders, products, a, b, keep) {
  const keyOf = productKeyer(products)
  let n = 0
  for (const o of orders) {
    if (o.status === 'cancelled') continue
    const d = String(o.order_date || '').slice(0, 10)
    if (!isISODate(d) || d < a || d > b) continue
    const k = keyOf(o)
    if (!k || (keep && !keep(k.p))) continue
    n += num(o.qty)
  }
  return n
}

/** Each toy's last `n` weeks, oldest first, the last week ending today. */
export function recentWeeks(orders, products, today, n = 8) {
  const keyOf = productKeyer(products)
  const start = addDays(today, -7 * n + 1)
  const out = new Map()
  for (const o of orders) {
    if (o.status === 'cancelled') continue
    const d = String(o.order_date || '').slice(0, 10)
    if (!isISODate(d) || d < start || d > today) continue
    const k = keyOf(o)
    if (!k) continue
    const w = Math.floor(daysBetween(start, d) / 7)
    const arr = out.get(k.key) || Array(n).fill(0)
    arr[w] += num(o.qty)
    out.set(k.key, arr)
  }
  return out
}

/**
 * Items and money per month, from demand (orders not cancelled), products only.
 * @returns [{ month:'YYYY-MM', units, revenue }] oldest first, every month from
 *          the first sale to `today`'s month, empty months included.
 */
export function monthlyHistory(orders, products, today) {
  const byName = new Set(products.map(p => normName(p.name)))
  const isCharge = o => !o.product_id && !byName.has(normName(o.product_name))
  const by = {}
  let first = null
  for (const o of orders) {
    if (o.status === 'cancelled' || isCharge(o)) continue
    const d = String(o.order_date || '').slice(0, 10)
    if (!isISODate(d) || d > today) continue
    const m = d.slice(0, 7)
    const r = by[m] || (by[m] = { units: 0, revenue: 0 })
    r.units += num(o.qty); r.revenue += netOf(o)
    if (!first || d < first) first = d
  }
  if (!first) return []
  const out = []
  for (let m = startOfMonth(first); m <= today; m = addMonths(m, 1)) {
    const k = m.slice(0, 7)
    out.push({ month: k, units: by[k]?.units || 0, revenue: by[k]?.revenue || 0, firstSale: first })
  }
  return out
}

/**
 * The season index for each calendar month, learned from history.
 *
 * Only whole months count: the month the shop's sales began (unless they
 * began on the 1st) and the month still running are left out, since a part
 * month would read as a quiet one. Nine whole months are needed before any
 * reading is made at all; with fewer, every month is 1 (normal).
 *
 * @returns {{ index:number[], samples:number[], monthsUsed:number, learned:boolean }}
 */
export function learnSeason(history, today) {
  const flat = { index: Array(12).fill(1), samples: Array(12).fill(0), monthsUsed: 0, learned: false }
  if (!history.length) return flat
  const thisMonth = today.slice(0, 7)
  const firstDay = history[0].firstSale
  const whole = history.filter(h => h.month !== thisMonth && !(h.month === firstDay.slice(0, 7) && !firstDay.endsWith('-01')))
  if (whole.length < 9) return { ...flat, monthsUsed: whole.length }

  // Items a day, each month
  const pts = whole.map((h, t) => ({ t, cal: +h.month.slice(5, 7) - 1, perDay: h.units / daysInMonth(h.month) }))
  const mean = pts.reduce((s, p) => s + p.perDay, 0) / pts.length
  if (mean <= 0) return { ...flat, monthsUsed: whole.length }
  const eps = 0.1 * mean
  // The growth line: least squares through log(items a day)
  const ys = pts.map(p => Math.log(p.perDay + eps))
  const tm = (pts.length - 1) / 2
  const ym = ys.reduce((s, y) => s + y, 0) / ys.length
  let sxy = 0, sxx = 0
  pts.forEach((p, i) => { sxy += (p.t - tm) * (ys[i] - ym); sxx += (p.t - tm) ** 2 })
  const slope = sxx > 0 ? sxy / sxx : 0
  const line = t => Math.exp(ym + slope * (t - tm)) - eps

  const sums = Array(12).fill(0), samples = Array(12).fill(0)
  pts.forEach(p => {
    const expected = Math.max(line(p.t), 0.05 * mean)
    sums[p.cal] += p.perDay / expected
    samples[p.cal]++
  })
  // One year's reading is pulled a third of the way back to normal, two years' a fifth
  let index = sums.map((s, c) => {
    if (!samples[c]) return 1
    const raw = s / samples[c]
    const trust = samples[c] / (samples[c] + 0.5)
    return clamp(1 + trust * (raw - 1), 0.4, 2.5)
  })
  // An average month is 1
  const avg = index.reduce((s, v) => s + v, 0) / 12
  index = index.map(v => v / avg)
  return { index, samples, monthsUsed: whole.length, learned: true }
}

/** What was learned, with the owner's nudges (percent per month) on top. */
export function finalSeason(learned, adjust = {}) {
  return learned.index.map((v, c) => clamp(v * (1 + num(adjust[c + 1]) / 100), 0.1, 5))
}

// ── Toys ─────────────────────────────────────────────────────────────────────
/**
 * Every toy that sold in the look-back, with its pace and its forecast.
 *
 * @param p.orders, p.products
 * @param p.onOrder   { productId: qty } still coming on open batch orders
 * @param p.from, p.to         the look-back (to = today)
 * @param p.horizonEnd         last day forecast
 * @param p.season             12 season indexes (finalSeason)
 * @param p.soldOutRule        end a toy's on-sale days at its last sale when
 *                             the shelf is empty now (off for past windows)
 */
export function forecastProducts({ orders = [], products = [], onOrder = {}, from, to, horizonEnd, season, soldOutRule = true }) {
  const idx = season || Array(12).fill(1)
  const keyOf = productKeyer(products)
  const windowDays = daysBetween(from, to) + 1
  const hFrom = addDays(to, 1)
  const horizonIdx = sumIndex(hFrom, horizonEnd, idx)

  // Sales in the window, per toy, per day
  const sales = new Map()
  for (const o of orders) {
    if (o.status === 'cancelled') continue
    const d = String(o.order_date || '').slice(0, 10)
    if (!isISODate(d) || d < from || d > to) continue
    const k = keyOf(o)
    if (!k) continue
    const { p, key } = k
    const s = sales.get(key) || { p, name: p?.name || o.product_name || 'Unknown product', units: 0, revenue: 0, days: new Map(), first: d, last: d }
    const q = num(o.qty)
    s.units += q; s.revenue += netOf(o)
    s.days.set(d, (s.days.get(d) || 0) + q)
    if (d < s.first) s.first = d
    if (d > s.last) s.last = d
    sales.set(key, s)
  }

  const rows = []
  sales.forEach((s, key) => {
    if (s.units <= 0) return
    const p = s.p
    if (p?.discontinued) return
    const created = p?.created_at ? String(p.created_at).slice(0, 10) : null
    let onSaleFrom = created && isISODate(created) && created > from ? created : from
    if (s.first < onSaleFrom) onSaleFrom = s.first
    // Nothing on the shelf: it was on sale until it sold its last one
    const stock = p ? num(p.stock_qty) : 0
    const soldOut = soldOutRule && !!p && stock <= 0 && s.last < to
    const onSaleTo = soldOut ? s.last : to
    const daysOnSale = Math.max(1, daysBetween(onSaleFrom, onSaleTo) + 1)
    const paceDays = Math.max(7, daysOnSale)
    const perDay = s.units / paceDays

    // Pace with the season taken out, recent half weighted 60/40
    const between = (a, b) => { let n = 0; s.days.forEach((q, d) => { if (d >= a && d <= b) n += q }); return n }
    let base = perDay / avgIndex(onSaleFrom, onSaleTo, idx)
    let trend = null
    if (daysOnSale >= 28 && s.units >= 6) {
      const half = Math.floor(daysOnSale / 2)
      const mid = addDays(onSaleFrom, half)
      const olderBase = between(onSaleFrom, addDays(mid, -1)) / half / avgIndex(onSaleFrom, addDays(mid, -1), idx)
      const recentDays = daysOnSale - half
      const recentBase = between(mid, onSaleTo) / recentDays / avgIndex(mid, onSaleTo, idx)
      base = 0.4 * olderBase + 0.6 * recentBase
      trend = olderBase > 0 ? recentBase / olderBase - 1 : (recentBase > 0 ? 1 : 0)
    }

    // How unevenly it sells: weekly counts, back from its last day on sale
    const weeks = []
    for (let end = onSaleTo; daysBetween(onSaleFrom, end) >= 6; end = addDays(end, -7)) weeks.unshift(between(addDays(end, -6), end))
    let spread = 1.5
    if (weeks.length >= 4) {
      const m = weeks.reduce((a, b) => a + b, 0) / weeks.length
      const v = weeks.reduce((a, b) => a + (b - m) ** 2, 0) / (weeks.length - 1)
      spread = m > 0 ? clamp(v / m, 1, 6) : 1.5
    }

    const forecast = base * horizonIdx
    const sd = Math.sqrt(spread * forecast + forecast * forecast / s.units)
    const low = Math.max(0, forecast - Z80 * sd)
    const high = forecast + Z80 * sd

    const coming = num(onOrder[key])
    const available = Math.max(0, stock) + coming
    const avgPrice = s.revenue / s.units || num(p?.sell_price)

    rows.push({
      key, id: p?.id || null, name: s.name,
      category: p?.category || '', brand: p?.brand || '', photo: p?.photo_url || null,
      costPrice: num(p?.cost_price), avgPrice,
      sold: s.units, revenue: s.revenue,
      onSaleFrom, onSaleTo, soldOut, daysOnSale, windowDays,
      lastSold: s.last,
      perDay, perWeek: perDay * 7,
      // the quantity it would have sold had it been on sale the whole window
      fullWindow: perDay * windowDays,
      base, trend, spread,
      forecast, low, high,
      forecastRevenue: forecast * avgPrice,
      stock, coming, available,
      need: Math.max(0, Math.ceil(forecast - available)),
      needSafe: Math.max(0, Math.ceil(high - available)),
      runsOut: runOutDate(base, available, to, idx),
      weeks,
      daily: Object.fromEntries(s.days),
      isNew: !!created && created > from && daysBetween(created, to) < 14,
      confidence: s.units < 3 || daysOnSale < 14 ? 'low' : s.units < 10 ? 'fair' : 'good',
    })
  })

  rows.sort((a, b) => (b.forecast - a.forecast) || (b.sold - a.sold) || a.name.localeCompare(b.name))
  // The three quickest on the board, among those with enough to go on
  rows.filter(r => r.confidence !== 'low').slice(0, 3).forEach(r => { r.fastest = true })
  rows.forEach((r, i) => {
    r.position = i + 1
    r.status = r.isNew ? 'new' : r.fastest ? 'fastest' : r.trend != null && r.trend >= 0.2 ? 'gaining' : r.trend != null && r.trend <= -0.2 ? 'slowing' : 'steady'
  })
  return rows
}

/**
 * The day the shelf empties at this pace, through the seasons ahead.
 * 'now' when there is nothing left, null when it lasts beyond two years or
 * the toy has stopped selling.
 */
export function runOutDate(base, available, today, idx) {
  if (available <= 0) return 'now'
  if (!(base > 0)) return null
  let left = available
  let d = addDays(today, 1)
  const stop = addMonths(today, 24)
  while (d <= stop) {
    const last = endOfMonth(d)
    const days = daysBetween(d, last) + 1
    const use = base * idx[monthOf(d)]
    if (use * days >= left) return addDays(d, Math.max(0, Math.ceil(left / use) - 1))
    left -= use * days
    d = addDays(last, 1)
  }
  return null
}

/** What the whole shop should sell between two dates, from the toys' paces. */
export function projectShop(rows, a, b, season) {
  const base = rows.reduce((s, r) => s + r.base, 0)
  const units = base * sumIndex(a, b, season)
  const perUnit = rows.reduce((s, r) => s + r.revenue, 0) / Math.max(1, rows.reduce((s, r) => s + r.sold, 0))
  const sold = rows.reduce((s, r) => s + r.sold, 0)
  const sd = Math.sqrt(1.5 * units + (0.1 * units) ** 2 + (sold > 0 ? units * units / sold : 0))
  return { units, low: Math.max(0, units - Z80 * sd), high: units + Z80 * sd, revenue: units * perUnit }
}

/** Totals for the board: the forecast and its range, and what is short. */
export function boardTotals(rows) {
  const units = rows.reduce((s, r) => s + r.forecast, 0)
  const varSum = rows.reduce((s, r) => s + ((r.high - r.forecast) / Z80) ** 2, 0)
  const sd = Math.sqrt(varSum + (0.1 * units) ** 2)
  const short = rows.filter(r => r.need > 0)
  return {
    units, low: Math.max(0, units - Z80 * sd), high: units + Z80 * sd,
    revenue: rows.reduce((s, r) => s + r.forecastRevenue, 0),
    shortCount: short.length,
    shortUnits: short.reduce((s, r) => s + r.need, 0),
    shortCost: short.reduce((s, r) => s + r.need * r.costPrice, 0),
    outNow: rows.filter(r => r.runsOut === 'now').length,
  }
}

/** Items still on their way, per product, from batch orders not yet received. */
export function onOrderMap(purchaseOrders = [], products = []) {
  const byName = new Map(products.map(p => [normName(p.name), p.id]))
  const out = {}
  purchaseOrders.forEach(r => {
    if (r.cost_type === 'extra') return
    if (r.status !== 'pending' && r.status !== 'ordered') return
    const id = r.product_id || byName.get(normName(r.product_name))
    if (!id) return
    out[id] = (out[id] || 0) + num(r.qty)
  })
  return out
}

/** The shop's monthly history and the months ahead, for the season chart. */
export function seasonChart(history, rows, season, today, ahead = 6) {
  const thisMonth = today.slice(0, 7)
  const past = history.filter(h => h.month < thisMonth).slice(-12)
  const out = past.map(h => ({ month: h.month, actual: h.units }))
  // This month: what has sold so far, and the rest forecast
  const soFar = history.find(h => h.month === thisMonth)?.units || 0
  const rest = projectShop(rows, addDays(today, 1), endOfMonth(today), season)
  out.push({ month: thisMonth, actual: soFar, forecast: soFar + rest.units, low: soFar + rest.low, high: soFar + rest.high, partial: true })
  for (let i = 1; i <= ahead; i++) {
    const m = addMonths(startOfMonth(today), i)
    const f = projectShop(rows, m, endOfMonth(m), season)
    out.push({ month: m.slice(0, 7), forecast: f.units, low: f.low, high: f.high })
  }
  return out
}
