// What sold, between two dates, broken into days, weeks or months.
//
// The Analytics page ranks products over all time and the Stock Report looks
// back 30, 60 or 90 days from today. Neither can answer the questions asked at
// the end of a week or a month: what went out between the 1st and the 15th,
// how each toy did week by week, which week was best, what sat on the shelf
// and never sold. This answers those, for any two dates.
//
// Counting follows the books, so the totals here agree with Financial Reports:
//
//   - a sale is an order that is paid, or delivered (isRevenue in money.js);
//     orders still open are shown beside the totals, and can be counted in on
//     request, but are never silently mixed in
//   - money is the price less its discount (netOf)
//   - cost is the cost written on the order when it was placed, or the
//     product's cost today for orders older than that column (costOfRow)
//   - a return is a cancelled order with a refund (isReturned); it is not a sale
//   - a line with no product is a charge — delivery, gift wrapping — and is
//     kept out of the product tables but counted in what customers paid. An old
//     line typed in by name before the toy was in inventory has no product id
//     either, so a nameless line is only a charge when no product carries its name.
//
// Dates are 'YYYY-MM-DD' strings throughout, and all date arithmetic is done in
// UTC on those strings, so the shop's timezone (or the browser's) can never move
// an order into the wrong day.

import { netOf, isRevenue, costOfRow } from './money'

const DAY = 86400000
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const normName = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim()

// ── Dates ────────────────────────────────────────────────────────────────────
const toUTC = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))
const fromUTC = t => new Date(t).toISOString().slice(0, 10)

export const isISODate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(toUTC(s))
export const addDays = (s, n) => fromUTC(toUTC(s) + n * DAY)
/** Whole days from a to b (b − a). */
export const daysBetween = (a, b) => Math.round((toUTC(b) - toUTC(a)) / DAY)
/** 0 = Sunday … 6 = Saturday */
export const weekdayOf = s => new Date(toUTC(s)).getUTCDay()
/** The first day of the week holding s. weekStart: 0 = Sunday, 1 = Monday. */
export const startOfWeek = (s, weekStart = 0) => addDays(s, -((weekdayOf(s) - weekStart + 7) % 7))
export const startOfMonth = s => s.slice(0, 7) + '-01'
export const endOfMonth = s => fromUTC(Date.UTC(+s.slice(0, 4), +s.slice(5, 7), 0))
/** The same day n months away, held to the last day of a shorter month. */
export function addMonths(s, n) {
  const y = +s.slice(0, 4), m = +s.slice(5, 7) - 1 + n, d = +s.slice(8, 10)
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return fromUTC(Date.UTC(y, m, Math.min(d, last)))
}
const monthIndex = s => +s.slice(0, 4) * 12 + (+s.slice(5, 7) - 1)

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const dd = s => +s.slice(8, 10)
const mon = s => MON[+s.slice(5, 7) - 1]
const yr = s => s.slice(0, 4)

/** "18 Dec 2026" */
export const fmtDate = s => isISODate(s) ? `${dd(s)} ${mon(s)} ${yr(s)}` : ''
/** "Fri 18 Dec" */
export const fmtDay = s => isISODate(s) ? `${DOW[weekdayOf(s)]} ${dd(s)} ${mon(s)}` : ''

/**
 * Two dates as people write them: "1–18 Dec 2026", "28 Nov – 3 Dec 2026",
 * "28 Dec 2026 – 3 Jan 2027", and one date on its own when they are the same.
 */
export function fmtRange(a, b, { year = true } = {}) {
  if (!isISODate(a) || !isISODate(b)) return ''
  const y = year ? ` ${yr(b)}` : ''
  if (a === b) return `${dd(a)} ${mon(a)}${y}`
  if (yr(a) !== yr(b)) return `${fmtDate(a)} – ${fmtDate(b)}`
  if (a.slice(0, 7) === b.slice(0, 7)) return `${dd(a)}–${dd(b)} ${mon(b)}${y}`
  return `${dd(a)} ${mon(a)} – ${dd(b)} ${mon(b)}${y}`
}

// ── Ready-made ranges ────────────────────────────────────────────────────────
export const PRESETS = [
  { key: 'today', label: 'Today', grain: 'day' },
  { key: 'thisWeek', label: 'This week', grain: 'day' },
  { key: 'lastWeek', label: 'Last week', grain: 'day' },
  { key: 'thisMonth', label: 'This month', grain: 'week' },
  { key: 'lastMonth', label: 'Last month', grain: 'week' },
  { key: 'last3Months', label: 'Last 3 months', grain: 'week' },
  { key: 'thisYear', label: 'This year', grain: 'month' },
  { key: 'lastYear', label: 'Last year', grain: 'month' },
]

/** The dates a ready-made range covers, as of `today`. */
export function presetRange(key, today, weekStart = 0) {
  const wk = startOfWeek(today, weekStart)
  const lm = addMonths(startOfMonth(today), -1)
  const y = +yr(today)
  switch (key) {
    case 'today': return [today, today]
    case 'thisWeek': return [wk, today]
    case 'lastWeek': return [addDays(wk, -7), addDays(wk, -1)]
    case 'thisMonth': return [startOfMonth(today), today]
    case 'lastMonth': return [lm, endOfMonth(lm)]
    case 'last3Months': return [addMonths(startOfMonth(today), -2), today]
    case 'thisYear': return [`${y}-01-01`, today]
    case 'lastYear': return [`${y - 1}-01-01`, `${y - 1}-12-31`]
    default: return null
  }
}

/**
 * The period to compare against.
 *
 * A range that starts on the 1st is set against the same days of the month (or
 * months) before — the 1st to the 18th against the 1st to the 18th, not against
 * the 13th to the 30th, which would hand one side the end-of-month salary week.
 * Any other range is set against the same number of days just before it, so a
 * week is compared with the week before, weekday for weekday.
 */
export function previousRange(from, to) {
  if (from.endsWith('-01')) {
    const months = monthIndex(to) - monthIndex(from) + 1
    const pf = addMonths(from, -months)
    let pt = addMonths(to, -months)
    if (to === endOfMonth(to)) pt = endOfMonth(pt)
    return [pf, pt]
  }
  const len = daysBetween(from, to) + 1
  return [addDays(from, -len), addDays(from, -1)]
}

// ── Periods ──────────────────────────────────────────────────────────────────
/**
 * The days, weeks or months between two dates, each cut to the range so a week
 * that starts before `from` only counts the days inside it — and says so.
 */
export function buildBuckets(from, to, grain = 'week', weekStart = 0) {
  const out = []
  if (!isISODate(from) || !isISODate(to) || from > to) return out
  if (grain === 'day') {
    for (let d = from; d <= to; d = addDays(d, 1)) {
      out.push({ key: d, start: d, end: d, label: fmtDay(d) + ' ' + yr(d), short: `${dd(d)} ${mon(d)}`, partial: false, days: 1 })
    }
  } else if (grain === 'month') {
    for (let m = startOfMonth(from); m <= to; m = addMonths(m, 1)) {
      const start = m < from ? from : m
      const last = endOfMonth(m)
      const end = last > to ? to : last
      const partial = start !== m || end !== last
      out.push({
        key: m.slice(0, 7), start, end,
        label: partial ? `${MONTH[+m.slice(5, 7) - 1]} ${yr(m)} (${fmtRange(start, end, { year: false })})` : `${MONTH[+m.slice(5, 7) - 1]} ${yr(m)}`,
        short: `${mon(m)} ${yr(m).slice(2)}`, partial, days: daysBetween(start, end) + 1,
      })
    }
  } else {
    for (let w = startOfWeek(from, weekStart); w <= to; w = addDays(w, 7)) {
      const start = w < from ? from : w
      const last = addDays(w, 6)
      const end = last > to ? to : last
      out.push({
        key: w, start, end,
        label: fmtRange(start, end),
        short: `${dd(start)} ${mon(start)}`,
        partial: start !== w || end !== last, days: daysBetween(start, end) + 1,
      })
    }
  }
  return out
}

/** Which bucket a date falls in, or -1 when it is outside them all. */
function bucketFinder(buckets, grain, weekStart) {
  if (!buckets.length) return () => -1
  const from = buckets[0].start, to = buckets[buckets.length - 1].end
  if (grain === 'day') return d => (d < from || d > to) ? -1 : daysBetween(from, d)
  if (grain === 'month') { const m0 = monthIndex(from); return d => (d < from || d > to) ? -1 : monthIndex(d) - m0 }
  const w0 = startOfWeek(from, weekStart)
  return d => (d < from || d > to) ? -1 : Math.floor(daysBetween(w0, d) / 7)
}

// One order is one invoice; the table holds one row per line. Keyed as on the
// Analytics page, so a walk-in with no customer still groups by its invoice.
const invoiceKey = o => (o.invoice_number ? `${o.customer_id || ''}|${o.invoice_number}` : o.id)

/** Is this a return? Cancelled with money given back — as Financial Reports counts it. */
const isReturnedRow = o => !!o && o.status === 'cancelled' && num(o.refund_amount) > 0

// ── The report ───────────────────────────────────────────────────────────────
/**
 * @param {object} p
 * @param {Array}  p.orders    order rows (every status; this sorts them)
 * @param {Array}  p.products  products
 * @param {string} p.from      'YYYY-MM-DD', inclusive
 * @param {string} p.to        'YYYY-MM-DD', inclusive
 * @param {'day'|'week'|'month'} p.grain
 * @param {0|1}    p.weekStart 0 = weeks start Sunday, 1 = Monday
 * @param {boolean} p.includeOpen  count orders not yet paid or delivered as sold
 * @param {string} p.category  only this category ('' = all)
 * @param {string} p.channel   only this sales channel ('' = all)
 */
export function buildSalesReport({ orders = [], products = [], from, to, grain = 'week', weekStart = 0, includeOpen = false, category = '', channel = '' }) {
  const buckets = buildBuckets(from, to, grain, weekStart)
  const n = buckets.length
  const find = bucketFinder(buckets, grain, weekStart)
  const [pFrom, pTo] = previousRange(from, to)

  const byId = new Map(products.map(p => [p.id, p]))
  const byName = new Map()
  products.forEach(p => { const k = normName(p.name); if (k && !byName.has(k)) byName.set(k, p) })
  const costById = {}
  products.forEach(p => { costById[p.id] = num(p.cost_price) })

  // What product a line is, or null for a charge (delivery, gift wrap…)
  const productOf = o => (o.product_id ? (byId.get(o.product_id) || null) : (byName.get(normName(o.product_name)) || null))
  const isCharge = o => !o.product_id && !byName.has(normName(o.product_name))
  const keyOf = o => {
    const p = productOf(o)
    return p ? p.id : (o.product_id || 'name:' + normName(o.product_name))
  }
  const categoryOf = o => (productOf(o)?.category || '')
  const channelOf = o => o.channel || 'Not set'
  // A line typed in by name is costed as the product that carries the name
  const costOf = o => {
    const p = !o.product_id ? productOf(o) : null
    return costOfRow(p ? { ...o, product_id: p.id } : o, costById)
  }

  const passes = o => (!category || categoryOf(o) === category) && (!channel || channelOf(o) === channel)
  const counts = o => o.status !== 'cancelled' && (isRevenue(o) || includeOpen)

  const blank = () => ({ units: 0, revenue: 0, cost: 0 })
  const productRows = new Map()
  const rowFor = o => {
    const k = keyOf(o)
    let r = productRows.get(k)
    if (!r) {
      const p = productOf(o)
      r = {
        key: k, id: p?.id || null,
        name: p?.name || o.product_name || 'Unknown product',
        category: p?.category || '', brand: p?.brand || '', sku: p?.sku || '',
        photo: p?.photo_url || null,
        stock: p ? num(p.stock_qty) : null, discontinued: !!p?.discontinued,
        units: 0, revenue: 0, cost: 0, costMissing: false,
        byBucket: Array.from({ length: n }, blank),
        lines: [], invoices: new Set(), firstSold: null, lastSold: null,
      }
      productRows.set(k, r)
    }
    return r
  }

  const periods = buckets.map(b => ({ ...b, units: 0, revenue: 0, cost: 0, extras: 0, invoices: new Set(), byProduct: new Map() }))
  const weekdays = WEEKDAYS.map((name, i) => ({ day: i, name, units: 0, revenue: 0, invoices: new Set() }))
  const categories = new Map()
  const channels = new Map()
  const allInvoices = new Set()
  let extras = 0
  const prev = { units: 0, revenue: 0, cost: 0, extras: 0, invoices: new Set(), products: new Set() }
  const returns = { units: 0, refunded: 0, lines: 0 }
  const open = { units: 0, value: 0, invoices: new Set() }
  const lastSoldByKey = new Map()

  for (const o of orders) {
    const d = String(o.order_date || '').slice(0, 10)
    if (!isISODate(d)) continue
    const charge = isCharge(o)

    // When each toy last sold, whatever the range, for the "didn't sell" list
    if (!charge && o.status !== 'cancelled' && (isRevenue(o) || includeOpen) && d <= to) {
      const k = keyOf(o)
      if (!lastSoldByKey.has(k) || lastSoldByKey.get(k) < d) lastSoldByKey.set(k, d)
    }

    if (!passes(o)) continue
    if (charge && category) continue   // a delivery fee belongs to no category

    // The period before, for the comparison figures
    if (d >= pFrom && d <= pTo && counts(o)) {
      const v = netOf(o)
      if (charge) prev.extras += v
      else {
        prev.units += num(o.qty); prev.revenue += v; prev.cost += costOf(o)
        prev.products.add(keyOf(o))
      }
      prev.invoices.add(invoiceKey(o))
    }

    const i = find(d)
    if (i < 0) continue

    if (isReturnedRow(o)) {
      if (!charge) { returns.units += num(o.qty); returns.lines++ }
      returns.refunded += num(o.refund_amount)
      continue
    }
    if (o.status === 'cancelled') continue
    if (!counts(o)) {
      if (!charge) open.units += num(o.qty)
      open.value += netOf(o)
      open.invoices.add(invoiceKey(o))
      continue
    }

    const v = netOf(o)
    const inv = invoiceKey(o)
    allInvoices.add(inv)
    periods[i].invoices.add(inv)
    weekdays[weekdayOf(d)].invoices.add(inv)

    if (charge) {
      extras += v
      periods[i].extras += v
      continue
    }

    const qty = num(o.qty)
    const cost = costOf(o)
    const r = rowFor(o)
    r.units += qty; r.revenue += v; r.cost += cost
    if (cost <= 0 && qty > 0) r.costMissing = true
    r.byBucket[i].units += qty; r.byBucket[i].revenue += v; r.byBucket[i].cost += cost
    r.invoices.add(inv)
    r.lines.push(o)
    if (!r.firstSold || d < r.firstSold) r.firstSold = d
    if (!r.lastSold || d > r.lastSold) r.lastSold = d

    const pd = periods[i]
    pd.units += qty; pd.revenue += v; pd.cost += cost
    pd.byProduct.set(r.key, (pd.byProduct.get(r.key) || 0) + qty)

    weekdays[weekdayOf(d)].units += qty
    weekdays[weekdayOf(d)].revenue += v

    const cat = r.category || 'Uncategorised'
    const c = categories.get(cat) || { name: cat, units: 0, revenue: 0, cost: 0, products: new Set() }
    c.units += qty; c.revenue += v; c.cost += cost; c.products.add(r.key)
    categories.set(cat, c)

    const chName = channelOf(o)
    const ch = channels.get(chName) || { name: chName, units: 0, revenue: 0, invoices: new Set() }
    ch.units += qty; ch.revenue += v; ch.invoices.add(inv)
    channels.set(chName, ch)
  }

  // ── Totals ──
  const productList = [...productRows.values()]
  const units = productList.reduce((s, r) => s + r.units, 0)
  const revenue = productList.reduce((s, r) => s + r.revenue, 0)
  const cost = productList.reduce((s, r) => s + r.cost, 0)
  const profit = revenue - cost
  const invoices = allInvoices.size
  const totals = {
    units, revenue, cost, profit, extras,
    sales: revenue + extras,
    margin: revenue > 0 ? profit / revenue * 100 : null,
    invoices,
    avgOrder: invoices > 0 ? (revenue + extras) / invoices : 0,
    productsSold: productList.filter(r => r.units > 0).length,
    days: daysBetween(from, to) + 1,
  }
  const prevInvoices = prev.invoices.size
  const previous = {
    from: pFrom, to: pTo,
    units: prev.units, revenue: prev.revenue, cost: prev.cost, extras: prev.extras,
    sales: prev.revenue + prev.extras,
    profit: prev.revenue - prev.cost,
    margin: prev.revenue > 0 ? (prev.revenue - prev.cost) / prev.revenue * 100 : null,
    invoices: prevInvoices,
    avgOrder: prevInvoices > 0 ? (prev.revenue + prev.extras) / prevInvoices : 0,
    productsSold: prev.products.size,
  }

  // ── Products, best first ──
  const finished = productList.map(r => {
    const profitR = r.revenue - r.cost
    return {
      ...r,
      profit: profitR,
      margin: r.revenue > 0 && !r.costMissing ? profitR / r.revenue * 100 : null,
      share: revenue > 0 ? r.revenue / revenue * 100 : 0,
      avgPrice: r.units > 0 ? r.revenue / r.units : 0,
      orders: r.invoices.size,
      lines: r.lines.slice().sort((a, b) => String(b.order_date).localeCompare(String(a.order_date))),
      byBucket: r.byBucket.map(b => ({ ...b, profit: b.revenue - b.cost })),
      invoices: undefined,
    }
  }).sort((a, b) => (b.units - a.units) || (b.revenue - a.revenue) || a.name.localeCompare(b.name))
  const nameOfKey = new Map(finished.map(r => [r.key, r.name]))

  // ── Periods ──
  const periodList = periods.map(p => {
    let best = null
    p.byProduct.forEach((q, k) => { if (q > 0 && (!best || q > best.units)) best = { key: k, name: nameOfKey.get(k) || '', units: q } })
    const pr = p.revenue - p.cost
    return {
      key: p.key, start: p.start, end: p.end, label: p.label, short: p.short, partial: p.partial, days: p.days,
      units: p.units, revenue: p.revenue, cost: p.cost, profit: pr, extras: p.extras,
      margin: p.revenue > 0 ? pr / p.revenue * 100 : null,
      invoices: p.invoices.size,
      productsSold: p.byProduct.size,
      best,
    }
  })
  let bestPeriod = -1
  periodList.forEach((p, i) => { if (p.units > 0 && (bestPeriod < 0 || p.units > periodList[bestPeriod].units)) bestPeriod = i })

  // ── The toys that sat still ──
  // Active, in stock, and not one sold in the range. The money is what they
  // cost, which is what is sitting on the shelf.
  const soldKeys = new Set(finished.filter(r => r.units > 0).map(r => r.key))
  const notSold = products
    .filter(p => !p.discontinued && num(p.stock_qty) > 0 && !soldKeys.has(p.id) && (!category || p.category === category))
    .map(p => {
      const last = lastSoldByKey.get(p.id) || null
      return {
        key: p.id, id: p.id, name: p.name, category: p.category || '', brand: p.brand || '', photo: p.photo_url || null,
        stock: num(p.stock_qty), costPrice: num(p.cost_price), sellPrice: num(p.sell_price),
        stockValue: num(p.stock_qty) * num(p.cost_price),
        lastSold: last,
        daysSinceSold: last ? daysBetween(last, to) : null,
        addedOn: p.created_at ? String(p.created_at).slice(0, 10) : null,
      }
    })
    .sort((a, b) => (b.stockValue - a.stockValue) || a.name.localeCompare(b.name))

  const withShare = list => list.map(x => ({ ...x, share: revenue > 0 ? x.revenue / revenue * 100 : 0 }))

  return {
    from, to, grain, weekStart,
    buckets, periods: periodList, bestPeriod,
    totals, previous,
    products: finished,
    notSold,
    notSoldValue: notSold.reduce((s, r) => s + r.stockValue, 0),
    categories: withShare([...categories.values()].map(c => ({ name: c.name, units: c.units, revenue: c.revenue, profit: c.revenue - c.cost, products: c.products.size })))
      .sort((a, b) => b.revenue - a.revenue),
    channels: withShare([...channels.values()].map(c => ({ name: c.name, units: c.units, revenue: c.revenue, invoices: c.invoices.size })))
      .sort((a, b) => b.revenue - a.revenue),
    weekdays: weekdays.map(w => ({ day: w.day, name: w.name, units: w.units, revenue: w.revenue, invoices: w.invoices.size })),
    returns,
    open: { units: open.units, value: open.value, invoices: open.invoices.size },
    costMissing: finished.filter(r => r.costMissing).length,
  }
}

/** The change from b to a as a percentage, or null when there is nothing to compare with. */
export const pctChange = (a, b) => (b > 0 ? (a - b) / b * 100 : null)
