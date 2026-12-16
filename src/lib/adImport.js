// Getting ad numbers in and out of the back office in bulk: the fill-in template
// (.xlsx with dropdowns, or two .csv files), the same template filled in, and
// the CSV that Meta Ads Manager exports.
//
// Every file goes through the same three steps: read it into plain rows, check
// each row and work out what it would add or change (the preview), and only on
// "Confirm" write it. Nothing is saved while a file is only being looked at.

import { supabase } from './supabase'
import { logAudit } from './audit'
import { getLock, isLocked } from './periodLock'
import { localToday } from './dates'
import {
  PLATFORMS, GOALS, STATUSES, PAY_METHODS, MONTH_FIELDS, isTopup, categoryForPlatform, num, round2,
} from './adLedger'

export const CAMPAIGN_COLS = ['campaign_name', 'platform', 'ad_account', 'promoted_post', 'goal', 'start_date', 'end_date', 'status', 'month', 'usd_spent', 'impressions', 'reach', 'link_clicks', 'profile_visits', 'messages', 'likes', 'new_followers', 'orders', 'notes']
export const TOPUP_COLS = ['date', 'mvr_paid', 'platform', 'ad_account', 'payment_method', 'usd_credited', 'notes']

const HOW_TO = [
  ['Campaigns', 'campaign_name', 'The campaign name as it is in Ads Manager. Rows with the same campaign_name + platform + start_date are one campaign, one row per month.', 'Text', 'Yes'],
  ['Campaigns', 'platform', 'Where the ad ran.', PLATFORMS.join(' / '), 'Yes'],
  ['Campaigns', 'ad_account', 'The ad account that paid for it. Spend is only matched to top-ups of the same account.', 'Text, e.g. Current account', 'No'],
  ['Campaigns', 'promoted_post', 'The post or product being promoted: a name, a link, or both ("Pink Rose 789 pcs https://…").', 'Text and/or link', 'No'],
  ['Campaigns', 'goal', 'What the campaign was for.', GOALS.join(' / '), 'No'],
  ['Campaigns', 'start_date', 'The day the campaign started. Left empty, the 1st of its first month is used.', 'Date, YYYY-MM-DD', 'No'],
  ['Campaigns', 'end_date', 'The day it ended. Empty if it is still running.', 'Date, YYYY-MM-DD', 'No'],
  ['Campaigns', 'status', 'Where it stands. Empty: ended if end_date is past, otherwise running.', STATUSES.join(' / '), 'No'],
  ['Campaigns', 'month', 'The month this row\'s spend and results belong to. One row per month the campaign ran.', 'YYYY-MM, e.g. 2026-07', 'Yes, when there is spend'],
  ['Campaigns', 'usd_spent', 'What Meta/TikTok charged the campaign in this month, in USD.', 'Number, e.g. 11.43', 'Yes, when there is a month'],
  ...MONTH_FIELDS.map(f => ['Campaigns', f.csv, `${f.label} in this month, from the platform's report.`, 'Whole number', 'No']),
  ['Campaigns', 'notes', 'Anything worth remembering.', 'Text', 'No'],
  ['Top-ups', 'date', 'The day the ad account was topped up. A row with the same date and mvr_paid as a top-up already in Cost Management fills in that one instead of adding another.', 'Date, YYYY-MM-DD', 'Yes'],
  ['Top-ups', 'mvr_paid', 'What was paid, in MVR.', 'Number, e.g. 950.00', 'Yes'],
  ['Top-ups', 'platform', 'Which ad account it went to.', PLATFORMS.join(' / '), 'Yes'],
  ['Top-ups', 'ad_account', 'The ad account\'s name.', 'Text', 'No'],
  ['Top-ups', 'payment_method', 'How it was paid.', PAY_METHODS.join(' / '), 'No'],
  ['Top-ups', 'usd_credited', 'The USD the platform added to the account. Sets the rate (mvr_paid ÷ usd_credited).', 'Number, e.g. 61.25', 'No, but needed for the rate'],
  ['Top-ups', 'notes', 'Shown as the cost\'s description.', 'Text', 'No'],
]

// ── Small readers ────────────────────────────────────────────────────────────
const pad = n => String(n).padStart(2, '0')
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
function realDate(y, m, d) {
  const dt = new Date(y, m - 1, d)
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null
}
async function serialDate(n) {
  const XLSX = await import('xlsx')
  const p = XLSX.SSF.parse_date_code(n)
  return p ? realDate(p.y, p.m, p.d) : null
}
// A date as typed or as Excel stored it → YYYY-MM-DD, or null when it isn't one
export async function readDate(v) {
  if (v == null || v === '') return ''
  if (typeof v === 'number') return (v > 20000 && v < 80000) ? serialDate(v) : null
  const s = String(v).trim()
  let m
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s))) return realDate(+m[1], +m[2], +m[3])
  if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s))) return realDate(+m[3], +m[2], +m[1])   // day first, as here
  if ((m = /^(\d{1,2})\s+([a-z]{3,9})\.?,?\s+(\d{4})$/i.exec(s))) { const i = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()); return i < 0 ? null : realDate(+m[3], i + 1, +m[1]) }
  if ((m = /^([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/i.exec(s))) { const i = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()); return i < 0 ? null : realDate(+m[3], i + 1, +m[2]) }
  return null
}
export async function readMonth(v) {
  if (v == null || v === '') return ''
  if (typeof v === 'number') { const d = await readDate(v); return d ? d.slice(0, 7) : null }
  const s = String(v).trim()
  let m
  if ((m = /^(\d{4})[-/.](\d{1,2})$/.exec(s)) && +m[2] >= 1 && +m[2] <= 12) return `${m[1]}-${pad(+m[2])}`
  if ((m = /^([a-z]{3,9})\.?\s+(\d{4})$/i.exec(s))) { const i = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()); return i < 0 ? null : `${m[2]}-${pad(i + 1)}` }
  const d = await readDate(s)
  return d ? d.slice(0, 7) : null
}
// "$1,234.50" → 1234.5; '' → ''; anything else that isn't a number → null
export function readNumber(v) {
  if (v == null || v === '') return ''
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const s = String(v).replace(/[\s,$]|USD|MVR/gi, '')
  if (s === '' || s === '-' || s === '—') return ''
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null
}
const pick = (v, list) => {
  const s = String(v ?? '').trim().toLowerCase().replace(/[_-]+/g, ' ')
  if (!s) return ''
  return list.find(x => x.toLowerCase() === s) ?? null
}
const text = v => String(v ?? '').trim()
const fmtDate = d => (d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const fmtMonth = m => (m ? new Date(m + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : '')
// "Pink Rose 789 pcs https://instagram.com/p/…" → text and link
export function splitPost(v) {
  const s = text(v)
  const url = (s.match(/https?:\/\/\S+/) || [])[0] || ''
  return { post: s.replace(url, '').trim(), url }
}
const keyOf = (name, platform, start) => `${text(name).toLowerCase()}|${platform}|${start}`

// ── Reading a file into rows ─────────────────────────────────────────────────
async function sheetsOf(file) {
  const XLSX = await import('xlsx')
  const isCsv = /\.csv$/i.test(file.name) || /csv/.test(file.type)
  const wb = isCsv
    ? XLSX.read(await file.text(), { type: 'string', raw: true })
    : XLSX.read(await file.arrayBuffer(), { type: 'array' })
  return wb.SheetNames.map(n => ({
    name: n,
    rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '', blankrows: false }),
  }))
}
const norm = h => String(h || '').trim().toLowerCase().replace(/^\ufeff/, '')
// Turn a sheet's rows into objects keyed by column name, keeping each row's number
function objects(rows) {
  const head = (rows[0] || []).map(norm)
  return rows.slice(1).map((r, i) => {
    const o = { _row: i + 2 }
    head.forEach((h, j) => { if (h) o[h] = r[j] })
    return o
  }).filter(o => Object.keys(o).some(k => k !== '_row' && text(o[k]) !== ''))
}

/**
 * Read filled-in templates (.xlsx, or the two .csv files) into campaign and
 * top-up rows. Each row is checked here; problems go on row.errors.
 */
export async function readTemplateFiles(files) {
  const out = { campaigns: [], topups: [], fileErrors: [] }
  for (const file of files) {
    let sheets
    try { sheets = await sheetsOf(file) } catch { out.fileErrors.push(`${file.name}: could not be read as .xlsx or .csv`); continue }
    let used = false
    for (const sh of sheets) {
      const head = (sh.rows[0] || []).map(norm)
      const label = sheets.length > 1 ? `${file.name} › ${sh.name}` : file.name
      if (head.includes('campaign_name')) {
        used = true
        const missing = CAMPAIGN_COLS.filter(c => !head.includes(c))
        if (missing.length) { out.fileErrors.push(`${label}: missing column${missing.length > 1 ? 's' : ''} ${missing.join(', ')}`); continue }
        for (const o of objects(sh.rows)) out.campaigns.push(await checkCampaignRow(o, label))
      } else if (head.includes('mvr_paid')) {
        used = true
        const missing = TOPUP_COLS.filter(c => !head.includes(c))
        if (missing.length) { out.fileErrors.push(`${label}: missing column${missing.length > 1 ? 's' : ''} ${missing.join(', ')}`); continue }
        for (const o of objects(sh.rows)) out.topups.push(await checkTopupRow(o, label))
      }
    }
    if (!used) out.fileErrors.push(`${file.name}: no "Campaigns" or "Top-ups" sheet with the template's column names in its first row`)
  }
  return out
}

async function checkCampaignRow(o, sheet) {
  const errors = []
  const r = { sheet, row: o._row, errors }
  r.name = text(o.campaign_name)
  if (!r.name) errors.push('campaign_name is empty')
  r.platform = pick(o.platform, PLATFORMS)
  if (r.platform === null) { errors.push(`platform "${text(o.platform)}" is not one of ${PLATFORMS.join(' / ')}`); r.platform = '' }
  else if (!r.platform) errors.push('platform is empty')
  r.ad_account = text(o.ad_account)
  Object.assign(r, splitPost(o.promoted_post))
  r.goal = pick(o.goal, GOALS)
  if (r.goal === null) { errors.push(`goal "${text(o.goal)}" is not one of ${GOALS.join(' / ')}`); r.goal = '' }
  r.status = pick(o.status, STATUSES)
  if (r.status === null) { errors.push(`status "${text(o.status)}" is not one of ${STATUSES.join(' / ')}`); r.status = '' }
  r.start_date = await readDate(o.start_date)
  if (r.start_date === null) { errors.push(`start_date "${text(o.start_date)}" is not a real date`); r.start_date = '' }
  r.end_date = await readDate(o.end_date)
  if (r.end_date === null) { errors.push(`end_date "${text(o.end_date)}" is not a real date`); r.end_date = '' }
  if (r.start_date && r.end_date && r.end_date < r.start_date) errors.push('end_date is before start_date')
  r.month = await readMonth(o.month)
  if (r.month === null) { errors.push(`month "${text(o.month)}" is not a month (YYYY-MM)`); r.month = '' }
  r.usd_spent = readNumber(o.usd_spent)
  if (r.usd_spent === null) { errors.push(`usd_spent "${text(o.usd_spent)}" is not a number`); r.usd_spent = '' }
  else if (r.usd_spent < 0) errors.push('usd_spent is below zero')
  r.nums = {}
  for (const f of MONTH_FIELDS) {
    const v = readNumber(o[f.csv])
    if (v === null || (v !== '' && (v < 0 || !Number.isInteger(v)))) errors.push(`${f.csv} "${text(o[f.csv])}" is not a whole number`)
    else r.nums[f.key] = v === '' ? 0 : v
  }
  if (!text(o.month) && (r.usd_spent !== '' || Object.values(r.nums).some(v => v > 0))) errors.push('month is empty but the row has numbers')
  r.notes = text(o.notes)
  return r
}

async function checkTopupRow(o, sheet) {
  const errors = []
  const r = { sheet, row: o._row, errors }
  r.date = await readDate(o.date)
  if (r.date === null) { errors.push(`date "${text(o.date)}" is not a real date`); r.date = '' }
  else if (!r.date) errors.push('date is empty')
  r.mvr_paid = readNumber(o.mvr_paid)
  if (r.mvr_paid === null || r.mvr_paid === '' || r.mvr_paid <= 0) errors.push(`mvr_paid "${text(o.mvr_paid)}" is not an amount above zero`)
  r.platform = pick(o.platform, PLATFORMS)
  if (r.platform === null) { errors.push(`platform "${text(o.platform)}" is not one of ${PLATFORMS.join(' / ')}`); r.platform = '' }
  else if (!r.platform) errors.push('platform is empty')
  r.ad_account = text(o.ad_account)
  r.payment_method = pick(o.payment_method, PAY_METHODS)
  if (r.payment_method === null) { errors.push(`payment_method "${text(o.payment_method)}" is not one of ${PAY_METHODS.join(' / ')}`); r.payment_method = '' }
  r.usd_credited = readNumber(o.usd_credited)
  if (r.usd_credited === null || (r.usd_credited !== '' && r.usd_credited <= 0)) { errors.push(`usd_credited "${text(o.usd_credited)}" is not an amount above zero`); r.usd_credited = '' }
  r.notes = text(o.notes)
  return r
}

// ── Meta Ads Manager export ──────────────────────────────────────────────────
const META_COLS = {
  name: ['campaign name'],
  starts: ['reporting starts'],
  ends: ['reporting ends'],
  spend: ['amount spent (usd)', 'amount spent'],
  reach: ['reach'],
  impressions: ['impressions'],
  results: ['results'],
  result_type: ['result type', 'result indicator'],
  clicks: ['link clicks'],
}
// Which of a campaign's numbers Meta's "Results" counts, and the goal it implies
function resultKind(type) {
  const s = String(type || '').toLowerCase()
  if (/profile visit/.test(s)) return { field: 'profile_visits', goal: 'profile visits' }
  if (/messag|conversation/.test(s)) return { field: 'messages', goal: 'messages' }
  if (/reach|people reached/.test(s)) return { field: 'reach', goal: 'reach' }
  if (/link click/.test(s)) return { field: 'clicks', goal: 'link clicks' }
  if (/follow/.test(s)) return { field: 'new_followers', goal: 'profile visits' }
  if (/purchase|sale/.test(s)) return { field: null, goal: 'sales' }
  if (/like|engagement/.test(s)) return { field: 'likes', goal: '' }
  return { field: null, goal: '' }
}

export async function readMetaCsv(file, today) {
  const out = { campaigns: [], topups: [], fileErrors: [] }
  let sheets
  try { sheets = await sheetsOf(file) } catch { out.fileErrors.push(`${file.name}: could not be read`); return out }
  const rows = sheets[0]?.rows || []
  const head = (rows[0] || []).map(norm)
  const col = {}
  for (const [k, names] of Object.entries(META_COLS)) col[k] = head.findIndex(h => names.includes(h))
  const need = ['name', 'starts', 'ends', 'spend']
  const missing = need.filter(k => col[k] < 0).map(k => META_COLS[k][0])
  if (missing.length) { out.fileErrors.push(`${file.name}: missing the column${missing.length > 1 ? 's' : ''} ${missing.map(m => `"${m}"`).join(', ')} — export it from Ads Manager as a CSV with them`); return out }
  for (let i = 1; i < rows.length; i++) {
    const raw = rows[i]
    const v = k => (col[k] >= 0 ? raw[col[k]] : '')
    if (!text(v('name')) && !text(v('spend'))) continue
    const errors = []
    const r = { sheet: file.name, row: i + 1, errors, platform: 'Meta', ad_account: '', post: '', url: '', notes: '', meta: true }
    r.name = text(v('name'))
    if (!r.name) errors.push('Campaign name is empty')
    r.start_date = await readDate(v('starts'))
    if (!r.start_date) { errors.push(`Reporting starts "${text(v('starts'))}" is not a date`); r.start_date = '' }
    r.end_date = await readDate(v('ends'))
    if (!r.end_date) { errors.push(`Reporting ends "${text(v('ends'))}" is not a date`); r.end_date = '' }
    r.rowStart = r.start_date
    r.month = r.start_date ? r.start_date.slice(0, 7) : ''
    if (r.start_date && r.end_date && r.end_date.slice(0, 7) !== r.month) r.warning = `Reports ${fmtDate(r.start_date)} – ${fmtDate(r.end_date)}; all of it goes in ${fmtMonth(r.month)}. Export by month to split it.`
    r.usd_spent = readNumber(v('spend'))
    if (r.usd_spent === null || r.usd_spent === '') { errors.push(`Amount spent "${text(v('spend'))}" is not a number`); r.usd_spent = '' }
    r.nums = { impressions: 0, reach: 0, clicks: 0, profile_visits: 0, messages: 0, likes: 0, new_followers: 0, orders_count: 0 }
    for (const k of ['reach', 'impressions', 'clicks']) {
      const n = readNumber(v(k))
      if (n === null) errors.push(`${META_COLS[k][0]} "${text(v(k))}" is not a number`)
      else r.nums[k] = Math.round(n || 0)
    }
    const kind = resultKind(v('result_type'))
    const res = readNumber(v('results'))
    if (res === null) errors.push(`Results "${text(v('results'))}" is not a number`)
    else if (kind.field && kind.field !== 'reach' && res !== '') r.nums[kind.field] = Math.round(res)
    r.goal = kind.goal
    r.status = ''
    out.campaigns.push(r)
  }
  // One campaign spans its rows: it started on its first day and ended on its last
  for (const g of Object.values(groupBy(out.campaigns, r => r.name.toLowerCase()))) {
    const starts = g.map(r => r.start_date).filter(Boolean).sort()
    const ends = g.map(r => r.end_date).filter(Boolean).sort()
    for (const r of g) {
      r.start_date = starts[0] || r.start_date
      r.end_date = ends[ends.length - 1] || r.end_date
      r.status = r.end_date && r.end_date < today ? 'ended' : 'running'
    }
  }
  return out
}

function groupBy(list, fn) {
  const m = {}
  for (const x of list) (m[fn(x)] || (m[fn(x)] = [])).push(x)
  return m
}

// A Meta export names campaigns but carries no id, and one name can be several
// runs (the same set advertised again a month later). Each row is matched on
// its own, so nothing is added twice: first to a campaign of that name that
// already has this month, then to one that started on the row's first day or
// whose dates cover it. Rows that match nothing become new campaigns, one per name.
function matchMetaRows(rows, existing) {
  const named = n => existing.campaigns.filter(c => c.platform === 'Meta' && text(c.name).toLowerCase() === text(n).toLowerCase())
  for (const r of rows) {
    if (!r.meta || r.errors.length) continue
    const cands = named(r.name)
    const hasMonth = cands.find(c => existing.months.some(m => m.campaign_id === c.id && m.month === r.month))
    const day = r.rowStart || r.start_date
    const covers = cands.find(c => c.start_date === day)
      || cands.find(c => (c.start_date || '') <= `${r.month}-31` && (!c.end_date || c.end_date >= `${r.month}-01`))
    const hit = hasMonth || covers
    if (hit) r.metaMatch = hit.id
  }
}

// ── The preview: what each row would do ──────────────────────────────────────
/**
 * @param parsed   from readTemplateFiles or readMetaCsv
 * @param existing { campaigns, months, expenses } as loaded on the Ads page
 * @returns { lines: [{sheet,row,what,action,detail}], campaigns: [...], topups: [...], counts }
 */
export async function planImport(parsed, existing) {
  const lock = await getLock().catch(() => null)
  const lines = []
  const plans = { campaigns: [], topups: [] }

  // Campaigns: rows that share name + platform + start date are one campaign.
  // With no start date, rows with the same end date are one run (a campaign
  // that crossed a month), and it is taken to start on the 1st of its first month.
  const undated = groupBy(parsed.campaigns.filter(r => !r.start_date && !r.meta), r => `${keyOf(r.name, r.platform, '')}|${r.end_date || r.month}`)
  for (const g of Object.values(undated)) {
    const first = g.map(r => r.month).filter(Boolean).sort()[0]
    if (first) for (const r of g) { r.start_date = `${first}-01`; r.startGuessed = true }
  }
  if (parsed.campaigns.some(r => r.meta)) matchMetaRows(parsed.campaigns, existing)
  const groups = groupBy(parsed.campaigns, r => (r.metaMatch ? `id|${r.metaMatch}` : keyOf(r.name, r.platform, r.start_date)))
  for (const rows of Object.values(groups)) {
    const first = rows[0]
    const head = {
      name: first.name, platform: first.platform, start_date: first.start_date,
      ...Object.fromEntries(['ad_account', 'post', 'url', 'goal', 'end_date', 'status', 'notes'].map(k => [k, (rows.find(r => r[k]) || {})[k] || ''])),
    }
    if (!head.status) head.status = head.end_date && head.end_date < localToday() ? 'ended' : 'running'
    // The same month twice for one campaign: which one is right is not ours to guess
    const seen = {}
    for (const r of rows) {
      if (!r.month) continue
      if (seen[r.month]) r.errors.push(`${fmtMonth(r.month)} appears twice for this campaign (rows ${seen[r.month]} and ${r.row})`)
      else seen[r.month] = r.row
    }
    const bad = rows.some(r => r.errors.length)
    let match = first.metaMatch
      ? existing.campaigns.find(c => c.id === first.metaMatch)
      : existing.campaigns.find(c => keyOf(c.name, c.platform, c.start_date) === keyOf(head.name, head.platform, head.start_date))
    const oldMonths = match ? existing.months.filter(m => m.campaign_id === match.id) : []

    if (match && first.meta) {
      // A report covers a date range, not the campaign's own dates: keep the
      // campaign's own; on a campaign already here only the numbers are updated
      head.end_date = ''; head.status = ''
      head.goal = match.goal ? '' : head.goal
    }
    const changes = []
    if (match) {
      const cmp = { ad_account: 'ad_account', promoted_post: 'post', promoted_url: 'url', goal: 'goal', end_date: 'end_date', status: 'status', notes: 'notes' }
      for (const [col, k] of Object.entries(cmp)) if (head[k] && String(match[col] || '') !== String(head[k])) changes.push(col)
    }
    const monthPlans = []
    for (const r of rows) {
      const what = `${head.name || '(no name)'}${r.month ? ` · ${fmtMonth(r.month)}` : ''}`
      const notes = [r.warning, r.startGuessed ? `No start_date — using ${fmtDate(r.start_date)}` : ''].filter(Boolean)
      if (r.errors.length) { lines.push({ sheet: r.sheet, row: r.row, what, action: 'error', detail: r.errors.join('; ') }); continue }
      if (bad) { lines.push({ sheet: r.sheet, row: r.row, what, action: 'error', detail: 'Skipped: another row of this campaign has an error' }); continue }
      if (!r.month) { lines.push({ sheet: r.sheet, row: r.row, what, action: match ? (changes.length ? 'update' : 'same') : 'add', detail: match ? (changes.length ? `Changes ${changes.join(', ')}` : 'Already here, nothing new') : 'New campaign, no spend yet' }); continue }
      const vals = { usd_spent: round2(r.usd_spent || 0), ...r.nums }
      const old = oldMonths.find(m => m.month === r.month)
      if (!old) {
        monthPlans.push({ month: r.month, vals, id: null })
        lines.push({ sheet: r.sheet, row: r.row, what, action: 'add', detail: [`${match ? 'New month' : 'New campaign'} · $${vals.usd_spent.toFixed(2)}`, ...notes].join(' · ') })
      } else {
        const diff = Object.keys(vals).filter(k => round2(old[k]) !== round2(vals[k]))
        if (diff.length) monthPlans.push({ month: r.month, vals, id: old.id })
        const act = diff.length || changes.length ? 'update' : 'same'
        lines.push({ sheet: r.sheet, row: r.row, what, action: act, detail: [act === 'same' ? 'Already here, nothing new' : `Updates ${[...diff.map(k => k === 'usd_spent' ? `USD $${num(old[k]).toFixed(2)} → $${vals[k].toFixed(2)}` : `${k} ${num(old[k])} → ${vals[k]}`), ...changes].join(', ')}`, ...notes].join(' · ') })
      }
    }
    if (!bad) plans.campaigns.push({ head, match, changes, months: monthPlans })
  }

  // Top-ups: the same date and amount as one already in Cost Management is that one
  const taken = new Set()
  const adCosts = existing.expenses.filter(isTopup)
  for (const r of parsed.topups) {
    const what = `${r.date ? fmtDate(r.date) : '(no date)'} · MVR ${num(r.mvr_paid).toFixed(2)}`
    if (!r.errors.length && r.date && isLocked(r.date, lock)) r.errors.push(`${fmtDate(r.date)} is in a closed period (locked through ${fmtDate(lock.lockedThrough)})`)
    if (r.errors.length) { lines.push({ sheet: r.sheet, row: r.row, what, action: 'error', detail: r.errors.join('; ') }); continue }
    const match = adCosts.find(e => !taken.has(e.id) && e.expense_date === r.date && Math.abs(num(e.amount) - r.mvr_paid) < 0.005)
    if (match) {
      taken.add(match.id)
      const set = {}
      if (r.platform && match.ad_platform !== r.platform) set.ad_platform = r.platform
      if (r.ad_account && match.ad_account !== r.ad_account) set.ad_account = r.ad_account
      if (r.payment_method && match.ad_payment_method !== r.payment_method) set.ad_payment_method = r.payment_method
      if (r.usd_credited !== '' && round2(match.usd_credited) !== round2(r.usd_credited)) set.usd_credited = round2(r.usd_credited)
      const n = Object.keys(set).length
      if (n) plans.topups.push({ match, set, row: r })
      lines.push({ sheet: r.sheet, row: r.row, what, action: n ? 'update' : 'same', detail: n ? `Fills in ${Object.keys(set).map(k => k.replace('ad_', '').replace('_', ' ')).join(', ')} on "${match.description}" (amount and date stay)` : 'Already in Cost Management, nothing new' })
    } else {
      plans.topups.push({ match: null, row: r })
      lines.push({ sheet: r.sheet, row: r.row, what, action: 'add', detail: `New top-up in Cost Management under ${categoryForPlatform(r.platform)}${r.usd_credited !== '' ? ` · $${num(r.usd_credited).toFixed(2)} credited` : ' · rate not set'}` })
    }
  }
  for (const e of parsed.fileErrors) lines.unshift({ sheet: '', row: '', what: 'File', action: 'error', detail: e })

  const counts = { add: 0, update: 0, same: 0, error: 0 }
  lines.forEach(l => { counts[l.action] += 1 })
  return { lines, plans, counts }
}

// ── Saving what the preview showed ───────────────────────────────────────────
export async function applyImport({ plans }, source) {
  const done = { campaigns: 0, months: 0, topups: 0, failed: [] }
  const now = () => new Date().toISOString()

  for (const t of plans.topups) {
    const r = t.row
    if (t.match) {
      const { error } = await supabase.from('expenses').update(t.set).eq('id', t.match.id)
      if (error) { done.failed.push(`Top-up ${r.date}: ${error.message}`); continue }
      logAudit('update', 'expense', `Ad top-up · ${t.match.description}`, { ...t.set, via: source })
    } else {
      const payload = {
        description: r.notes || `${r.platform} ad top-up${r.ad_account ? ` — ${r.ad_account}` : ''}`,
        category: categoryForPlatform(r.platform), amount: round2(r.mvr_paid), currency: 'MVR',
        expense_date: r.date, paid_from: r.payment_method === 'Cash' ? 'cash' : 'bank',
        ad_platform: r.platform, ad_account: r.ad_account || null, ad_payment_method: r.payment_method || null,
        usd_credited: r.usd_credited === '' ? null : round2(r.usd_credited),
      }
      const { error } = await supabase.from('expenses').insert(payload)
      if (error) { done.failed.push(`Top-up ${r.date}: ${error.message}`); continue }
      logAudit('create', 'expense', `${payload.category} · ${payload.description}`, { amount: payload.amount, expense_date: payload.expense_date, usd_credited: payload.usd_credited, via: source })
    }
    done.topups += 1
  }

  for (const p of plans.campaigns) {
    const h = p.head
    let id = p.match?.id
    if (!id) {
      const payload = {
        name: h.name, platform: h.platform, ad_account: h.ad_account || null, promoted_post: h.post || null, promoted_url: h.url || null,
        goal: h.goal || null, start_date: h.start_date, end_date: h.end_date || null, status: h.status, notes: h.notes || null,
        usd_spent: 0, spend: 0,
      }
      const { data, error } = await supabase.from('ad_campaigns').insert(payload).select('id').single()
      if (error || !data) { done.failed.push(`${h.name}: ${error?.message || 'not saved'}`); continue }
      id = data.id
      logAudit('create', 'ad_campaign', h.name, { platform: h.platform, start_date: h.start_date, via: source })
      done.campaigns += 1
    } else if (p.changes.length) {
      const map = { ad_account: 'ad_account', promoted_post: 'post', promoted_url: 'url', goal: 'goal', end_date: 'end_date', status: 'status', notes: 'notes' }
      const set = Object.fromEntries(p.changes.map(c => [c, h[map[c]]]))
      const { error } = await supabase.from('ad_campaigns').update({ ...set, updated_at: now() }).eq('id', id)
      if (error) { done.failed.push(`${h.name}: ${error.message}`); continue }
      logAudit('update', 'ad_campaign', h.name, { ...set, via: source })
      done.campaigns += 1
    }
    for (const m of p.months) {
      const vals = { ...m.vals, updated_at: now() }
      const { error } = m.id
        ? await supabase.from('ad_campaign_months').update(vals).eq('id', m.id)
        : await supabase.from('ad_campaign_months').insert({ campaign_id: id, month: m.month, ...vals })
      if (error) { done.failed.push(`${h.name} ${m.month}: ${error.message}`); continue }
      logAudit(m.id ? 'update' : 'create', 'ad_campaign_month', `${h.name} · ${m.month}`, { usd_spent: m.vals.usd_spent, via: source })
      done.months += 1
    }
    if (p.months.length) await refreshCampaignTotal(id)
  }
  return done
}

// The campaign's USD spent is always the sum of its months
export async function refreshCampaignTotal(id) {
  const { data } = await supabase.from('ad_campaign_months').select('usd_spent').eq('campaign_id', id)
  const total = round2((data || []).reduce((s, m) => s + num(m.usd_spent), 0))
  await supabase.from('ad_campaigns').update({ usd_spent: total, updated_at: new Date().toISOString() }).eq('id', id)
  return total
}

// ── The template ─────────────────────────────────────────────────────────────
function templateRows({ campaigns, months, expenses }) {
  const camp = [CAMPAIGN_COLS]
  for (const c of [...campaigns].sort((a, b) => (a.start_date || '').localeCompare(b.start_date || ''))) {
    const base = [c.name, c.platform || '', c.ad_account || '', [c.promoted_post, c.promoted_url].filter(Boolean).join(' '), c.goal || '', c.start_date || '', c.end_date || '', c.status || '']
    const ms = months.filter(m => m.campaign_id === c.id).sort((a, b) => a.month.localeCompare(b.month))
    if (!ms.length) camp.push([...base, '', '', ...MONTH_FIELDS.map(() => ''), c.notes || ''])
    ms.forEach((m, i) => camp.push([...base, m.month, num(m.usd_spent), ...MONTH_FIELDS.map(f => num(m[f.key])), i === 0 ? (c.notes || '') : '']))
  }
  const tops = [TOPUP_COLS]
  for (const e of expenses.filter(isTopup).sort((a, b) => (a.expense_date || '').localeCompare(b.expense_date || ''))) {
    tops.push([e.expense_date, num(e.amount), e.ad_platform || '', e.ad_account || '', e.ad_payment_method || '', e.usd_credited == null ? '' : num(e.usd_credited), e.description || ''])
  }
  return { camp, tops }
}

function save(blob, name) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 4000)
}

const colLetter = i => (i < 26 ? '' : String.fromCharCode(64 + Math.floor(i / 26))) + String.fromCharCode(65 + (i % 26))
const xmlEsc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
function validations(cols, lists) {
  const items = Object.entries(lists).map(([col, values]) => {
    const c = colLetter(cols.indexOf(col))
    return `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Not in the list" error="${xmlEsc(`Pick one of: ${values.join(', ')}`)}" sqref="${c}2:${c}2000"><formula1>"${xmlEsc(values.join(','))}"</formula1></dataValidation>`
  })
  return `<dataValidations count="${items.length}">${items.join('')}</dataValidations>`
}

export async function downloadTemplateXlsx(data) {
  const [XLSX, { default: JSZip }] = await Promise.all([import('xlsx'), import('jszip')])
  const { camp, tops } = templateRows(data)
  const wb = XLSX.utils.book_new()
  const sheet = (rows, widths, textCols) => {
    const ws = XLSX.utils.aoa_to_sheet(rows)
    ws['!cols'] = widths.map(w => ({ wch: w }))
    // Dates and months stay as typed, so Excel doesn't turn 2026-07 into a date
    for (let r = 1; r < rows.length; r++) for (const c of textCols) {
      const ref = XLSX.utils.encode_cell({ r, c }); if (ws[ref]) { ws[ref].t = 's'; ws[ref].v = String(ws[ref].v); ws[ref].z = '@' }
    }
    return ws
  }
  XLSX.utils.book_append_sheet(wb, sheet(camp, [34, 10, 18, 36, 15, 12, 12, 10, 10, 10, 12, 10, 11, 13, 10, 8, 13, 8, 30], [5, 6, 8]), 'Campaigns')
  XLSX.utils.book_append_sheet(wb, sheet(tops, [12, 11, 10, 18, 16, 13, 36], [0]), 'Top-ups')
  XLSX.utils.book_append_sheet(wb, sheet([['sheet', 'column', 'what goes in it', 'allowed values / format', 'required'], ...HOW_TO], [11, 16, 90, 44, 22], []), 'How to fill')
  const bytes = XLSX.write(wb, { bookType: 'xlsx', type: 'array' })

  // SheetJS can't write dropdowns, so they're added to the sheets' XML here
  const zip = await JSZip.loadAsync(bytes)
  const add = async (path, xml) => {
    const f = zip.file(path); if (!f) return
    const s = await f.async('string')
    zip.file(path, s.replace('</sheetData>', `</sheetData>${xml}`))
  }
  await add('xl/worksheets/sheet1.xml', validations(CAMPAIGN_COLS, { platform: PLATFORMS, goal: GOALS, status: STATUSES }))
  await add('xl/worksheets/sheet2.xml', validations(TOPUP_COLS, { platform: PLATFORMS, payment_method: PAY_METHODS }))
  const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  save(blob, 'bricks-and-joy-ads-template.xlsx')
}

export async function downloadTemplateCsv(data) {
  const XLSX = await import('xlsx')
  const { camp, tops } = templateRows(data)
  const csv = rows => new Blob(['\ufeff' + XLSX.utils.sheet_to_csv(XLSX.utils.aoa_to_sheet(rows))], { type: 'text/csv;charset=utf-8' })
  save(csv(camp), 'bricks-and-joy-ads-campaigns.csv')
  setTimeout(() => save(csv(tops), 'bricks-and-joy-ads-topups.csv'), 400)
}
