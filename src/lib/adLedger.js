// Ad money, from the top-up to the campaign.
//
// We pay the ad account in MVR (a top-up, recorded once in Cost Management) and
// the platform bills each campaign in USD. To know what a campaign cost in MVR,
// each month's USD spend is drawn from the oldest top-up that still has a
// balance — first in, first out — at that top-up's rate (MVR paid ÷ USD
// credited). A month that empties a top-up carries on into the next one.
//
// Nothing here is stored: it is worked out from the top-ups and the monthly
// spend rows every time, so editing either one re-flows everything after it.

import { sumRevenue } from './money'

// Cost Management categories that are money paid into an ad account
export const AD_CATS = ['Meta Ads', 'Promotions', 'Sponsorship']
export const isTopup = e => AD_CATS.includes(e?.category)

export const PLATFORMS = ['Meta', 'TikTok', 'Other']
export const GOALS = ['profile visits', 'messages', 'reach', 'link clicks', 'sales']
export const STATUSES = ['draft', 'running', 'ended']
export const PAY_METHODS = ['Card', 'Bank transfer', 'Cash', 'Other']
// Cost Management category a new top-up lands under
export const categoryForPlatform = p => (p === 'Meta' ? 'Meta Ads' : 'Promotions')
// Platform of a top-up typed before platforms were recorded
export const topupPlatform = e => e.ad_platform || null

// The per-month numbers kept for a campaign
export const MONTH_FIELDS = [
  { key: 'impressions', label: 'Impressions', csv: 'impressions' },
  { key: 'reach', label: 'Reach', csv: 'reach' },
  { key: 'clicks', label: 'Link clicks', csv: 'link_clicks' },
  { key: 'profile_visits', label: 'Profile visits', csv: 'profile_visits' },
  { key: 'messages', label: 'Messages', csv: 'messages' },
  { key: 'likes', label: 'Likes', csv: 'likes' },
  { key: 'new_followers', label: 'New followers', csv: 'new_followers' },
  { key: 'orders_count', label: 'Orders (reported)', csv: 'orders' },
]

// Orders: where a sale came from
export const CAME_FROM = [
  { value: 'instagram', label: 'Instagram (no ad)' },
  { value: 'walk_in', label: 'Walk-in' },
  { value: 'phone', label: 'Phone call' },
  { value: 'website', label: 'Website' },
  { value: 'other', label: 'Other' },
]
export const campaignOf = cameFrom => (/^campaign:/.test(cameFrom || '') ? cameFrom.slice(9) : null)

export const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export const round2 = n => Math.round((num(n) + Number.EPSILON) * 100) / 100
export const mvr = n => `MVR ${num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export const usd = n => `${num(n) < 0 ? '-' : ''}$${Math.abs(num(n)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export const rateText = r => (r ? `${num(r).toFixed(4).replace(/0{1,2}$/, '')} MVR/$` : '—')

const monthEnd = m => {
  const [y, mo] = m.split('-').map(Number)
  return `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`
}

// What a top-up holds. usd: the USD it put in the account (null when unknown);
// rate: MVR per USD; rateSet: worked out from USD credited rather than typed.
export function topupInfo(e) {
  const mvrPaid = num(e.amount)
  const credited = num(e.usd_credited)
  if (credited > 0) return { mvrPaid, usd: credited, rate: mvrPaid / credited, rateSet: true }
  const typed = num(e.ad_rate)
  if (typed > 0) return { mvrPaid, usd: mvrPaid / typed, rate: typed, rateSet: false }
  return { mvrPaid, usd: null, rate: null, rateSet: false }
}

const sameAccount = (a, b) => !a || !b || a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * Match every month of campaign spend to the top-ups that paid for it.
 * @returns {{ topups, pieces, byCampaign, byMonthRow, fallbackRate }}
 */
export function buildLedger({ expenses = [], campaigns = [], months = [] }) {
  const tops = expenses.filter(isTopup)
    .map(e => ({ ...e, ...topupInfo(e), usedUsd: 0, usedMvr: 0 }))
    .sort((a, b) => (a.expense_date || '').localeCompare(b.expense_date || '') || (a.created_at || '').localeCompare(b.created_at || ''))
  const known = tops.filter(t => t.rate)
  // Spend no top-up covers is costed at the latest known rate (or the bank's
  // usual one), and flagged so it is plain it is a guess
  const fallbackRate = known.length ? known[known.length - 1].rate : 15.42

  const camp = new Map(campaigns.map(c => [c.id, c]))
  const rows = months.filter(m => camp.has(m.campaign_id) && num(m.usd_spent) > 0)
    .sort((a, b) => a.month.localeCompare(b.month)
      || (camp.get(a.campaign_id).start_date || '').localeCompare(camp.get(b.campaign_id).start_date || '')
      || (a.created_at || '').localeCompare(b.created_at || '') || String(a.id).localeCompare(String(b.id)))

  const pieces = []
  for (const m of rows) {
    const c = camp.get(m.campaign_id)
    const last = monthEnd(m.month)
    let need = round2(m.usd_spent)
    for (const t of tops) {
      if (need <= 0.004) break
      if (t.usd == null || (t.expense_date || '') > last) continue
      if (t.ad_platform && c.platform && t.ad_platform !== c.platform) continue
      if (!sameAccount(t.ad_account, c.ad_account)) continue
      const left = round2(t.usd - t.usedUsd)
      if (left <= 0.004) continue
      const take = Math.min(left, need)
      // The MVR this takes out of the top-up, at the top-up's rate. The piece
      // that empties it takes whatever MVR is left, so a top-up's MVR is used
      // up exactly when its USD is — no laari left over from rounding.
      const empties = take >= left - 0.004
      const fromTopup = empties ? t.mvrPaid - t.usedMvr : take * t.rate
      t.usedUsd = round2(t.usedUsd + take); t.usedMvr += fromTopup; need = round2(need - take)
      if (empties) t.usedUsd = round2(t.usd)
      const override = num(c.rate_override) > 0 ? num(c.rate_override) : null
      const mvrCost = override ? take * override : fromTopup
      pieces.push({ campaign_id: c.id, month: m.month, month_id: m.id, topup_id: t.id, usd: take, rate: override || t.rate, mvr: mvrCost })
    }
    if (need > 0.004) {
      const rate = num(c.rate_override) > 0 ? num(c.rate_override) : fallbackRate
      pieces.push({ campaign_id: c.id, month: m.month, month_id: m.id, topup_id: null, usd: need, rate, mvr: need * rate })
    }
  }

  const topups = tops.map(t => ({
    ...t,
    usdLeft: t.usd == null ? null : round2(t.usd - t.usedUsd),
    mvrLeft: t.usd == null ? t.mvrPaid : Math.max(0, t.mvrPaid - t.usedMvr),
  }))

  const byCampaign = {}
  const byMonthRow = {}
  for (const p of pieces) {
    const k = byCampaign[p.campaign_id] || (byCampaign[p.campaign_id] = { usd: 0, mvr: 0, uncovered: 0 })
    k.usd += p.usd; k.mvr += p.mvr; if (!p.topup_id) k.uncovered += p.usd
    const r = byMonthRow[p.month_id] || (byMonthRow[p.month_id] = { usd: 0, mvr: 0, pieces: [] })
    r.usd += p.usd; r.mvr += p.mvr; r.pieces.push(p)
  }
  return { topups, pieces, byCampaign, byMonthRow, fallbackRate }
}

// Which campaign an order counts for.
//
// An order whose "Came from" names a campaign counts for that campaign; one
// marked as not from an ad (walk-in, Instagram without an ad…) counts for none.
// Any other order counts for the campaign running on its date — and once a
// campaign ends, it keeps the orders until the next one starts: a campaign on
// 1–3 Dec followed by one on 5–6 Dec gets everything sold 1–4 Dec.
// When campaigns overlap, the one that started last wins, then the one ending
// soonest (start dates typed as the 1st of the month are often the same).
export function campaignForDate(timeline, date) {
  if (!date) return null
  const started = timeline.filter(c => c.start_date <= date)
  if (!started.length) return null
  const running = started.filter(c => !c.end_date || c.end_date >= date)
  const end = c => c.end_date || '9999-12-31'
  if (running.length) {
    return running.sort((x, y) => y.start_date.localeCompare(x.start_date) || end(x).localeCompare(end(y)))[0].id
  }
  // Nothing running that day: the campaign that ended last still has it
  return started.sort((x, y) => end(y).localeCompare(end(x)) || y.start_date.localeCompare(x.start_date))[0].id
}
export const campaignTimeline = campaigns => campaigns
  .filter(c => c.status !== 'draft' && c.start_date)
  .sort((a, b) => a.start_date.localeCompare(b.start_date) || (a.end_date || '9').localeCompare(b.end_date || '9'))

// Orders and revenue each campaign brought in
export function ordersByCampaign(orders, campaigns, inPeriod = () => true) {
  const timeline = campaignTimeline(campaigns)
  const invoices = {}
  for (const o of orders) {
    if (o.status === 'cancelled') continue
    const k = o.invoice_number ? `${o.customer_id || ''}|${o.invoice_number}` : o.id
    ;(invoices[k] || (invoices[k] = [])).push(o)
  }
  const out = {}
  for (const rows of Object.values(invoices)) {
    const date = rows.map(r => r.order_date).filter(Boolean).sort()[0]
    if (!inPeriod(date)) continue
    const tag = rows.map(r => r.came_from).find(Boolean)
    let id = campaignOf(tag)
    const byDate = !tag
    if (byDate) id = campaignForDate(timeline, date)
    if (!id) continue
    const a = out[id] || (out[id] = { orders: 0, revenue: 0, byDate: 0, byMonth: {} })
    const rev = sumRevenue(rows)
    a.orders += 1; a.revenue += rev; if (byDate) a.byDate += 1
    const m = (date || '').slice(0, 7)
    const bm = a.byMonth[m] || (a.byMonth[m] = { orders: 0, revenue: 0 })
    bm.orders += 1; bm.revenue += rev
  }
  return out
}

// The period filters, as tests on a date and on a month
export function periodTests(period, today, daysAgo) {
  if (period === 'all') return { day: () => true, month: () => true }
  if (period === 'month') { const m = today.slice(0, 7); return { day: d => (d || '').startsWith(m), month: x => x === m } }
  const from = daysAgo(parseInt(period, 10))
  return {
    day: d => (d || '') >= from && (d || '') <= today,
    month: x => monthEnd(x) >= from && `${x}-01` <= today,
  }
}
