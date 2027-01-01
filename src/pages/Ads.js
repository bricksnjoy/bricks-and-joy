import React, { useEffect, useMemo, useRef, useState } from 'react'
import DateField from '../components/DateField'
import { supabase } from '../lib/supabase'
import { PageHeader, Card, Button, Input, Select, Modal, Spinner, FormRow, useToast, Toasts, Badge } from '../components/UI'
import {
  Plus, Megaphone, Eye, Target, Heart, MousePointerClick, UserPlus, ShoppingCart, Edit2, Trash2,
  AlertTriangle, Download, Upload, FileSpreadsheet, Wallet, ChevronDown, ChevronUp, ExternalLink, CalendarRange, X, Check, SlidersHorizontal,
} from 'lucide-react'
import { AudienceView, AudienceForm, audienceToForm, audienceFromForm } from '../components/AdAudience'
import { localToday, localDaysAgo } from '../lib/dates'
import { logAudit } from '../lib/audit'
import {
  AD_CATS, PLATFORMS, GOALS, STATUSES, PAY_METHODS, MONTH_FIELDS, buildLedger, ordersByCampaign, periodTests,
  topupInfo, num, round2, mvr, usd, rateText,
} from '../lib/adLedger'
import {
  readTemplateFiles, readMetaCsv, planImport, applyImport, refreshCampaignTotal, downloadTemplateXlsx, downloadTemplateCsv,
} from '../lib/adImport'

const PERIODS = [
  { key: 'all', label: 'All time' },
  { key: '30', label: 'Last 30 days' },
  { key: '90', label: 'Last 90 days' },
  { key: 'month', label: 'This month' },
]
const STATUS_COLOR = { draft: 'gray', running: 'green', ended: 'blue' }
const PLATFORM_COLOR = { Meta: '#1877F2', TikTok: '#0d1b2a', Other: '#8a8278' }
const ACTION = {
  add: { label: 'Add', color: 'green' }, update: { label: 'Update', color: 'amber' },
  same: { label: 'No change', color: 'gray' }, error: { label: 'Error', color: 'red' },
}
const int = n => Math.round(num(n)).toLocaleString('en-US')
const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : '')
const monthLabel = m => new Date(m + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
const dayLabel = d => (d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
// Saved lists come back with their keys in another order, so compare them sorted
const sorted = v => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v)
const asText = v => (v && typeof v === 'object' ? JSON.stringify(sorted(v)) : String(v ?? ''))
const EMPTY_MONTH = () => ({ key: Math.random().toString(36).slice(2), id: null, month: localToday().slice(0, 7), usd_spent: '', ...Object.fromEntries(MONTH_FIELDS.map(f => [f.key, ''])) })
const EMPTY = () => ({
  name: '', platform: 'Meta', ad_account: '', promoted_post: '', promoted_url: '', goal: 'profile visits',
  start_date: localToday(), end_date: '', status: 'running', rate_override: '', notes: '', months: [EMPTY_MONTH()], audience: audienceToForm(null),
})
const TOPUP_FIELDS = 'id, description, category, amount, expense_date, created_at, ad_platform, ad_account, ad_payment_method, usd_credited, ad_rate, paid_from'

export default function Ads() {
  const [campaigns, setCampaigns] = useState([])
  const [months, setMonths] = useState([])
  const [expenses, setExpenses] = useState([])
  const [orders, setOrders] = useState([])
  const [loading, setLoading] = useState(true)
  const [missingTable, setMissingTable] = useState(false)
  const [saving, setSaving] = useState(false)
  const [period, setPeriod] = useState('all')
  const [open, setOpen] = useState({})
  const [openMonth, setOpenMonth] = useState({})
  const [rowEdit, setRowEdit] = useState(null)     // the campaign row being typed over in Month by month
  const [modal, setModal] = useState(false)
  const [editItem, setEditItem] = useState(null)
  const [form, setForm] = useState(EMPTY)
  const [topupEdit, setTopupEdit] = useState(null)
  const [focus, setFocus] = useState(null)
  const [templateMenu, setTemplateMenu] = useState(false)
  const [importer, setImporter] = useState(null)   // { source, title, busy, preview }
  const toast = useToast()
  const topupsRef = useRef(null)

  useEffect(() => {
    load()
    // Cost Management's "View in Ads & Campaigns" points at one top-up
    try {
      const id = sessionStorage.getItem('bnj.ads.focus')
      if (id) { sessionStorage.removeItem('bnj.ads.focus'); setFocus(id) }
    } catch {}
  }, [])
  useEffect(() => {
    if (!focus || loading) return
    const el = document.getElementById(`topup-${focus}`)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    const t = setTimeout(() => setFocus(null), 4000)
    return () => clearTimeout(t)
  }, [focus, loading])

  async function load() {
    const [c, m, e, o] = await Promise.all([
      supabase.from('ad_campaigns').select('*').order('start_date', { ascending: false }),
      supabase.from('ad_campaign_months').select('*'),
      supabase.from('expenses').select(TOPUP_FIELDS).in('category', AD_CATS),
      // Every order: one with no "Came from" counts for the campaign running on its date
      supabase.from('orders').select('id, customer_id, invoice_number, came_from, status, payment_status, order_date, total_price, discount, product_id'),
    ])
    if (c.error || m.error) setMissingTable(true)
    setCampaigns(c.data || []); setMonths(m.data || []); setExpenses(e.data || []); setOrders(o.data || [])
    setLoading(false)
  }

  // ── The numbers ─────────────────────────────────────────────────────────────
  const tests = useMemo(() => periodTests(period, localToday(), localDaysAgo), [period])
  const ledger = useMemo(() => buildLedger({ expenses, campaigns, months }), [expenses, campaigns, months])
  const sales = useMemo(() => ordersByCampaign(orders, campaigns), [orders, campaigns])
  const salesInPeriod = useMemo(() => ordersByCampaign(orders, campaigns, tests.day), [orders, campaigns, tests])
  const campName = useMemo(() => Object.fromEntries(campaigns.map(c => [c.id, c.name])), [campaigns])

  const totals = useMemo(() => {
    const recorded = ledger.topups.filter(t => tests.day(t.expense_date)).reduce((s, t) => s + t.mvrPaid, 0)
    const inP = ledger.pieces.filter(p => tests.month(p.month))
    const given = inP.reduce((s, p) => s + p.mvr, 0)
    const uncovered = inP.filter(p => !p.topup_id).reduce((s, p) => s + p.usd, 0)
    // Spend no known top-up covers was still paid from the ad account, so it
    // comes off the balance too (an estimate until those top-ups get a rate)
    const uncoveredMvr = ledger.pieces.filter(p => !p.topup_id).reduce((s, p) => s + p.mvr, 0)
    const balMvr = Math.max(0, ledger.topups.reduce((s, t) => s + t.mvrLeft, 0) - uncoveredMvr)
    const balUsd = ledger.topups.reduce((s, t) => s + (t.usdLeft || 0), 0)
    const unknown = ledger.topups.filter(t => t.usd == null)
    const revenue = Object.values(salesInPeriod).reduce((s, a) => s + a.revenue, 0)
    const ordersN = Object.values(salesInPeriod).reduce((s, a) => s + a.orders, 0)
    const byDateN = Object.values(salesInPeriod).reduce((s, a) => s + a.byDate, 0)
    const ms = months.filter(m => tests.month(m.month))
    const sum = k => ms.reduce((s, m) => s + num(m[k]), 0)
    return {
      recorded, given, uncovered, uncoveredMvr, balMvr, balUsd, unknown, revenue, orders: ordersN, byDate: byDateN,
      roas: given > 0 ? revenue / given : null,
      impressions: sum('impressions'), reach: sum('reach'), likes: sum('likes'), followers: sum('new_followers'), clicks: sum('clicks'),
      campaignsRun: new Set(inP.map(p => p.campaign_id)).size,
    }
  }, [ledger, tests, salesInPeriod, months])

  // Month by month
  const monthRows = useMemo(() => {
    const set = new Set()
    ledger.topups.forEach(t => t.expense_date && set.add(t.expense_date.slice(0, 7)))
    months.forEach(m => set.add(m.month))
    Object.values(sales).forEach(a => Object.keys(a.byMonth).forEach(k => k && set.add(k)))
    return [...set].filter(tests.month).sort().reverse().map(m => {
      const ps = ledger.pieces.filter(p => p.month === m)
      const ms = months.filter(x => x.month === m)
      let ordersN = 0, revenue = 0
      Object.values(sales).forEach(a => { const b = a.byMonth[m]; if (b) { ordersN += b.orders; revenue += b.revenue } })
      // The campaigns in this month: spend in it, or orders that count for them in it
      const ids = new Set([...ms.map(x => x.campaign_id), ...Object.keys(sales).filter(id => sales[id].byMonth[m])])
      const list = [...ids].filter(id => campaigns.some(c => c.id === id)).map(id => {
        const c = campaigns.find(x => x.id === id)
        const row = ms.find(x => x.campaign_id === id)
        const cp = ps.filter(p => p.campaign_id === id)
        const sold = sales[id]?.byMonth[m] || { orders: 0, revenue: 0 }
        const cost = cp.reduce((s, p) => s + p.mvr, 0)
        return {
          id, name: c.name, status: c.status, start: c.start_date, end: c.end_date,
          usd: num(row?.usd_spent), cost, reach: num(row?.reach), clicks: num(row?.clicks),
          orders: sold.orders, revenue: sold.revenue, roas: cost > 0 ? sold.revenue / cost : null,
        }
      }).sort((a, b) => (a.start || '').localeCompare(b.start || '') || (a.end || '9').localeCompare(b.end || '9'))
      return {
        list,
        month: m,
        topped: ledger.topups.filter(t => (t.expense_date || '').startsWith(m)).reduce((s, t) => s + t.mvrPaid, 0),
        usd: ps.reduce((s, p) => s + p.usd, 0),
        cost: ps.reduce((s, p) => s + p.mvr, 0),
        campaigns: new Set(ms.filter(x => num(x.usd_spent) > 0).map(x => x.campaign_id)).size,
        reach: ms.reduce((s, x) => s + num(x.reach), 0),
        clicks: ms.reduce((s, x) => s + num(x.clicks), 0),
        orders: ordersN, revenue,
      }
    })
  }, [ledger, months, sales, tests, campaigns])

  // Campaigns that ran (or start) in the period
  const shown = useMemo(() => campaigns.filter(c => {
    const ms = months.filter(m => m.campaign_id === c.id)
    return ms.some(m => tests.month(m.month)) || tests.day(c.start_date)
  }), [campaigns, months, tests])

  // ── Campaign create / edit ──────────────────────────────────────────────────
  function openAdd() { setEditItem(null); setForm(EMPTY()); setModal(true) }
  function openEdit(c) {
    setEditItem(c)
    const ms = months.filter(m => m.campaign_id === c.id).sort((a, b) => a.month.localeCompare(b.month))
    setForm({
      name: c.name || '', platform: PLATFORMS.includes(c.platform) ? c.platform : 'Other', ad_account: c.ad_account || '',
      promoted_post: c.promoted_post || c.product_name || '', promoted_url: c.promoted_url || '', goal: c.goal || '',
      start_date: c.start_date || localToday(), end_date: c.end_date || '', status: STATUSES.includes(c.status) ? c.status : 'running',
      rate_override: c.rate_override ?? '', notes: c.notes || '', audience: audienceToForm(c.audience_split),
      months: ms.map(m => ({ key: m.id, id: m.id, month: m.month, usd_spent: m.usd_spent ?? '', ...Object.fromEntries(MONTH_FIELDS.map(f => [f.key, m[f.key] ?? ''])) })),
    })
    setModal(true)
  }
  const setMonth = (key, patch) => setForm(f => ({ ...f, months: f.months.map(m => (m.key === key ? { ...m, ...patch } : m)) }))

  async function save() {
    const name = form.name.trim()
    if (!name) { toast.error('Give the campaign a name'); return }
    if (form.end_date && form.end_date < form.start_date) { toast.error('The end date is before the start date'); return }
    const rows = form.months.filter(m => m.month || m.usd_spent !== '')
    if (rows.some(m => !/^\d{4}-(0[1-9]|1[0-2])$/.test(m.month))) { toast.error('Each monthly spend row needs a month'); return }
    if (new Set(rows.map(m => m.month)).size !== rows.length) { toast.error('A month is in the monthly spend twice'); return }
    if (rows.some(m => num(m.usd_spent) < 0)) { toast.error('USD spent can\'t be below zero'); return }
    if (form.rate_override !== '' && !(num(form.rate_override) > 0)) { toast.error('The rate must be above zero, or empty'); return }
    const seen = audienceFromForm(form.audience)
    if (seen.error) { toast.error(seen.error); return }
    setSaving(true)
    const total = round2(rows.reduce((s, m) => s + num(m.usd_spent), 0))
    const payload = {
      name, platform: form.platform, ad_account: form.ad_account.trim() || null,
      promoted_post: form.promoted_post.trim() || null, promoted_url: form.promoted_url.trim() || null,
      goal: form.goal || null, start_date: form.start_date, end_date: form.end_date || null, status: form.status,
      rate_override: form.rate_override === '' ? null : num(form.rate_override), notes: form.notes.trim() || null,
      audience_split: seen.value, usd_spent: total, updated_at: new Date().toISOString(),
    }
    let id = editItem?.id
    if (id) {
      const { error } = await supabase.from('ad_campaigns').update(payload).eq('id', id)
      if (error) { setSaving(false); toast.error('Could not save: ' + error.message); return }
      const changed = Object.keys(payload).filter(k => k !== 'updated_at' && asText(editItem[k]) !== asText(payload[k]))
      if (changed.length) logAudit('update', 'ad_campaign', name, Object.fromEntries(changed.map(k => [k, { from: editItem[k] ?? null, to: payload[k] }])))
    } else {
      const { data, error } = await supabase.from('ad_campaigns').insert({ ...payload, spend: 0 }).select('id').single()
      if (error || !data) { setSaving(false); toast.error('Could not save: ' + (error?.message || '')); return }
      id = data.id
      logAudit('create', 'ad_campaign', name, { platform: payload.platform, start_date: payload.start_date, usd_spent: total })
    }
    // The monthly spend rows: remove the ones taken out, then update and add
    const before = months.filter(m => m.campaign_id === id)
    const failed = []
    for (const old of before.filter(o => !rows.some(r => r.id === o.id))) {
      const { error } = await supabase.from('ad_campaign_months').delete().eq('id', old.id)
      if (error) failed.push(error.message); else logAudit('delete', 'ad_campaign_month', `${name} · ${old.month}`, { usd_spent: num(old.usd_spent) })
    }
    for (const r of rows) {
      const vals = { month: r.month, usd_spent: round2(r.usd_spent), ...Object.fromEntries(MONTH_FIELDS.map(f => [f.key, Math.max(0, Math.round(num(r[f.key])))])), updated_at: new Date().toISOString() }
      const old = before.find(o => o.id === r.id)
      if (old) {
        const diff = ['month', 'usd_spent', ...MONTH_FIELDS.map(f => f.key)].filter(k => String(k === 'month' ? old[k] : num(old[k])) !== String(k === 'month' ? vals[k] : num(vals[k])))
        if (!diff.length) continue
        const { error } = await supabase.from('ad_campaign_months').update(vals).eq('id', old.id)
        if (error) failed.push(error.message); else logAudit('update', 'ad_campaign_month', `${name} · ${vals.month}`, Object.fromEntries(diff.map(k => [k, { from: old[k], to: vals[k] }])))
      } else {
        const { error } = await supabase.from('ad_campaign_months').insert({ campaign_id: id, ...vals })
        if (error) failed.push(error.message); else logAudit('create', 'ad_campaign_month', `${name} · ${vals.month}`, { usd_spent: vals.usd_spent })
      }
    }
    await refreshCampaignTotal(id)
    setSaving(false)
    if (failed.length) toast.error('Saved, but some monthly rows did not: ' + failed[0])
    else toast.success(editItem ? 'Campaign updated' : 'Campaign created')
    setModal(false); load()
  }

  // ── Month by month: type over one campaign's row ────────────────────────────
  // Only what was typed is saved. MVR cost, orders and revenue are worked out.
  function openRow(month, r) {
    const text = v => (num(v) ? String(num(v)) : '')
    const was = { name: r.name || '', status: r.status, start_date: r.start || '', end_date: r.end || '', usd_spent: text(r.usd), reach: text(r.reach), clicks: text(r.clicks) }
    setRowEdit({ id: r.id, month, was, ...was })
  }
  const setRow = patch => setRowEdit(x => ({ ...x, ...patch }))
  async function saveRow() {
    if (saving) return
    const e = rowEdit, name = e.name.trim()
    if (!name) { toast.error('Give the campaign a name'); return }
    if (!e.start_date) { toast.error('The campaign needs a start date'); return }
    if (e.end_date && e.end_date < e.start_date) { toast.error('The end date is before the start date'); return }
    const numbers = ['usd_spent', 'reach', 'clicks']
    if (numbers.some(k => num(e[k]) < 0)) { toast.error('The numbers can\'t be below zero'); return }

    const camp = {}
    if (name !== e.was.name) camp.name = name
    if (e.start_date !== e.was.start_date) camp.start_date = e.start_date
    if (e.end_date !== e.was.end_date) {
      camp.end_date = e.end_date || null
      // Keep the badge in step with the dates; a draft stays a draft
      const status = e.end_date && e.end_date < localToday() ? 'ended' : 'running'
      if (e.status !== 'draft' && e.status !== status) camp.status = status
    }
    const vals = {}
    numbers.filter(k => num(e[k]) !== num(e.was[k])).forEach(k => { vals[k] = k === 'usd_spent' ? round2(e[k]) : Math.round(num(e[k])) })
    if (!Object.keys(camp).length && !Object.keys(vals).length) { setRowEdit(null); return }

    setSaving(true)
    const now = new Date().toISOString()
    const fail = error => { setSaving(false); toast.error('Could not save: ' + error.message); load() }
    if (Object.keys(camp).length) {
      const { error } = await supabase.from('ad_campaigns').update({ ...camp, updated_at: now }).eq('id', e.id)
      if (error) return fail(error)
      logAudit('update', 'ad_campaign', name, Object.fromEntries(Object.keys(camp).map(k => [k, { from: e.was[k] || null, to: camp[k] }])))
    }
    if (Object.keys(vals).length) {
      const old = months.find(m => m.campaign_id === e.id && m.month === e.month)
      const { error } = old
        ? await supabase.from('ad_campaign_months').update({ ...vals, updated_at: now }).eq('id', old.id)
        : await supabase.from('ad_campaign_months').insert({ campaign_id: e.id, month: e.month, ...vals })
      if (error) return fail(error)
      logAudit(old ? 'update' : 'create', 'ad_campaign_month', `${name} · ${e.month}`, Object.fromEntries(Object.keys(vals).map(k => [k, { from: old ? old[k] : null, to: vals[k] }])))
      if ('usd_spent' in vals) await refreshCampaignTotal(e.id)
    }
    await load()
    setSaving(false); setRowEdit(null)
    toast.success(`${name} updated`)
  }

  async function remove(c) {
    const linked = sales[c.id]?.orders || 0
    if (!window.confirm(`Delete "${c.name}" and its monthly spend?${linked ? ` ${linked} order${linked === 1 ? '' : 's'} linked to it will show "deleted campaign".` : ''} The top-ups stay in Cost Management.`)) return
    const ms = months.filter(m => m.campaign_id === c.id)
    const { error } = await supabase.from('ad_campaigns').delete().eq('id', c.id)
    if (error) { toast.error('Could not delete: ' + error.message); return }
    logAudit('delete', 'ad_campaign', c.name, { usd_spent: num(c.usd_spent), months: ms.map(m => `${m.month} $${num(m.usd_spent).toFixed(2)}`) })
    toast.success('Campaign deleted'); load()
  }

  // ── Top-up details (the amount and date stay in Cost Management) ────────────
  function openTopup(t) {
    setTopupEdit({ row: t, ad_platform: t.ad_platform || 'Meta', ad_account: t.ad_account || '', ad_payment_method: t.ad_payment_method || '', usd_credited: t.usd_credited ?? '', ad_rate: t.ad_rate ?? '' })
  }
  async function saveTopup() {
    const t = topupEdit
    if (t.usd_credited !== '' && !(num(t.usd_credited) > 0)) { toast.error('USD credited must be above zero, or empty'); return }
    if (t.usd_credited === '' && t.ad_rate !== '' && !(num(t.ad_rate) > 0)) { toast.error('The rate must be above zero, or empty'); return }
    setSaving(true)
    const set = {
      ad_platform: t.ad_platform, ad_account: t.ad_account.trim() || null, ad_payment_method: t.ad_payment_method || null,
      usd_credited: t.usd_credited === '' ? null : round2(t.usd_credited),
      ad_rate: t.usd_credited === '' && t.ad_rate !== '' ? num(t.ad_rate) : null,
    }
    const { error } = await supabase.from('expenses').update(set).eq('id', t.row.id)
    setSaving(false)
    if (error) { toast.error('Could not save: ' + error.message); return }
    const changed = Object.keys(set).filter(k => String(t.row[k] ?? '') !== String(set[k] ?? ''))
    if (changed.length) logAudit('update', 'expense', `Ad top-up · ${t.row.description}`, Object.fromEntries(changed.map(k => [k, { from: t.row[k] ?? null, to: set[k] }])))
    toast.success('Top-up saved'); setTopupEdit(null); load()
  }

  // ── Import ──────────────────────────────────────────────────────────────────
  async function readFiles(source, fileList) {
    const files = Array.from(fileList || [])
    if (!files.length) return
    setImporter(x => ({ ...x, busy: true, preview: null }))
    try {
      const parsed = source === 'meta' ? await readMetaCsv(files[0], localToday()) : await readTemplateFiles(files)
      const preview = await planImport(parsed, { campaigns, months, expenses })
      setImporter(x => ({ ...x, busy: false, preview, files: files.map(f => f.name).join(', ') }))
    } catch (e) {
      setImporter(x => ({ ...x, busy: false }))
      toast.error('Could not read the file: ' + (e?.message || e))
    }
  }
  async function confirmImport() {
    setImporter(x => ({ ...x, busy: true }))
    const done = await applyImport(importer.preview, importer.source === 'meta' ? 'Meta CSV' : 'template upload')
    logAudit('create', 'ad_import', `${importer.source === 'meta' ? 'Meta CSV' : 'Template'} · ${importer.files}`, { campaigns: done.campaigns, months: done.months, topups: done.topups, failed: done.failed.length })
    setImporter(null)
    if (done.failed.length) toast.error(`Saved most of it — ${done.failed.length} could not be saved: ${done.failed[0]}`)
    else toast.success(`Saved: ${done.campaigns} campaign${done.campaigns === 1 ? '' : 's'}, ${done.months} month${done.months === 1 ? '' : 's'}, ${done.topups} top-up${done.topups === 1 ? '' : 's'}`)
    load()
  }
  async function download(kind) {
    setTemplateMenu(false)
    try {
      if (kind === 'xlsx') await downloadTemplateXlsx({ campaigns, months, expenses })
      else await downloadTemplateCsv({ campaigns, months, expenses })
    } catch (e) { toast.error('Could not make the template: ' + (e?.message || e)) }
  }

  if (loading) return <Spinner />
  if (missingTable) return (
    <div>
      <PageHeader title="Ads & Campaigns" subtitle="Where the advertising money goes, and what it brought back" />
      <Card style={{ textAlign: 'center', padding: '46px 24px' }}>
        <AlertTriangle size={32} color="#e6940a" style={{ marginBottom: 12 }} />
        <div style={{ fontSize: 15, fontWeight: 700, color: '#0d1b2a', marginBottom: 6 }}>The ad tables aren't there yet</div>
        <div style={{ fontSize: 13, color: '#8a8278' }}>They are made when the site is next deployed. Reload this page after that.</div>
      </Card>
    </div>
  )

  const hasPreviewSave = importer?.preview && (importer.preview.counts.add + importer.preview.counts.update) > 0

  return (
    <div>
      <Toasts toasts={toast.toasts} />
      <PageHeader
        title="Ads & Campaigns"
        subtitle="Top-ups paid in MVR, campaigns billed in USD — matched oldest top-up first"
        action={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <Button variant="ghost" onClick={() => setImporter({ source: 'meta', title: 'Import from Meta CSV' })}><Upload size={14} /> Import from Meta CSV</Button>
            <div style={{ position: 'relative' }}>
              <Button variant="ghost" onClick={() => setTemplateMenu(v => !v)}><Download size={14} /> Download template <ChevronDown size={13} /></Button>
              {templateMenu && (
                <div className="ads-menu" onMouseLeave={() => setTemplateMenu(false)}>
                  <button onClick={() => download('xlsx')}><FileSpreadsheet size={14} /> Excel (.xlsx) — 3 sheets, with dropdowns</button>
                  <button onClick={() => download('csv')}><FileSpreadsheet size={14} /> CSV — Campaigns + Top-ups (2 files)</button>
                </div>
              )}
            </div>
            <Button variant="ghost" onClick={() => setImporter({ source: 'template', title: 'Upload filled template' })}><Upload size={14} /> Upload filled template</Button>
            <Button onClick={openAdd}><Plus size={15} /> New campaign</Button>
          </div>
        }
      />

      <style>{`
        .ads-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; margin-bottom: 16px; }
        .ads-stat { background: #fff; border: 1px solid #eee; border-radius: 14px; padding: 15px 17px; }
        .ads-lbl { font-size: 10.5px; font-weight: 700; letter-spacing: .7px; text-transform: uppercase; color: #a9a094; }
        .ads-val { font-size: 21px; font-weight: 800; color: #0d1b2a; letter-spacing: -.5px; margin-top: 7px; overflow-wrap: anywhere; }
        .ads-sub { font-size: 11.5px; color: #a9a094; margin-top: 3px; }
        .ads-res { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 10px; margin-top: 12px; }
        .ads-res div { background: #faf9f6; border-radius: 9px; padding: 8px 10px; }
        .ads-res b { display: block; font-size: 14px; color: #0d1b2a; margin-top: 2px; }
        .ads-card { background: #fff; border: 1px solid #eee; border-radius: 16px; padding: 18px 20px; margin-bottom: 12px; }
        .ads-h { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 14px; color: #0d1b2a; margin-bottom: 12px; }
        .ads-tbl { width: 100%; border-collapse: collapse; font-size: 12.5px; }
        .ads-tbl th { text-align: left; font-size: 10.5px; font-weight: 700; letter-spacing: .5px; text-transform: uppercase; color: #a9a094; padding: 8px 10px; border-bottom: 1px solid #f0ece4; white-space: nowrap; }
        .ads-tbl td { padding: 9px 10px; border-bottom: 1px solid #f7f4ee; color: #0d1b2a; white-space: nowrap; }
        .ads-tbl td.r, .ads-tbl th.r { text-align: right; }
        .ads-tbl tfoot td { font-weight: 800; border-top: 1px solid #eee; border-bottom: none; }
        .ads-mrow { cursor: pointer; }
        .ads-mrow:hover td { background: #fffaf0; }
        .ads-sub-row td { background: #fcfbf8; font-size: 12px; color: #5c5750; }
        .ads-sub-row td:first-child { padding-left: 28px; }
        .ads-edit-row td { background: #fffaf0; vertical-align: top; }
        .ads-edit-row input { box-sizing: border-box; padding: 7px 8px; border: 1px solid #e0e0e0; border-radius: 7px; font-family: inherit; font-size: 12.5px; color: #0d1b2a; background: #fff; }
        .ads-edit-row input:focus { outline: none; border-color: #FFA500; }
        .ads-edit-row .n { width: 76px; text-align: right; }
        .ads-edit-row .calc { color: #a9a094; padding-top: 17px; }
        .ads-acts { display: inline-flex; gap: 2px; flex-shrink: 0; }
        .ads-tbl tr.focus td { background: #fff5e2; transition: background .6s; }
        .ads-scroll { overflow-x: auto; overscroll-behavior-x: contain; }
        .ads-menu { position: absolute; right: 0; top: calc(100% + 6px); z-index: 50; background: #fff; border: 1px solid #eee; border-radius: 11px; box-shadow: 0 10px 30px rgba(0,0,0,.1); padding: 6px; min-width: 290px; }
        .ads-menu button { display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; background: none; border: none; padding: 9px 10px; border-radius: 8px; font-family: inherit; font-size: 13px; color: #0d1b2a; cursor: pointer; }
        .ads-menu button:hover { background: #fff5e2; }
        .ads-mtbl input { width: 100%; min-width: 70px; box-sizing: border-box; padding: 7px 8px; border: 1px solid #e0e0e0; border-radius: 7px; font-family: inherit; font-size: 12.5px; }
        .ads-mtbl td { padding: 4px 4px; border-bottom: none; }
        .ads-link { color: #b8740a; font-weight: 700; text-decoration: none; display: inline-flex; align-items: center; gap: 4px; }
        @media (max-width: 620px) {
          .ads-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
          .ads-stat { padding: 13px 14px; }
          .ads-val { font-size: 17px; }
          .ads-card { padding: 15px 16px; border-radius: 14px; }
        }
      `}</style>

      <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', marginBottom: 14 }}>
        {PERIODS.map(p => (
          <button key={p.key} className={`filter-pill${period === p.key ? ' active' : ''}`} onClick={() => setPeriod(p.key)}>{p.label}</button>
        ))}
      </div>

      {/* ── The four cards ─────────────────────────────────────────────────── */}
      <div className="ads-stats">
        <div className="ads-stat">
          <div className="ads-lbl">Ad spend recorded</div>
          <div className="ads-val">{mvr(totals.recorded)}</div>
          <div className="ads-sub">Top-ups in Cost Management</div>
        </div>
        <div className="ads-stat">
          <div className="ads-lbl">Given to campaigns</div>
          <div className="ads-val">{mvr(totals.given)}</div>
          <div className="ads-sub">
            {totals.campaignsRun} campaign{totals.campaignsRun === 1 ? '' : 's'}
            {totals.uncovered > 0.004 && <span style={{ color: '#e6940a' }}> · {usd(totals.uncovered)} not covered by a top-up</span>}
          </div>
        </div>
        <div className="ads-stat">
          <div className="ads-lbl">Still in ad balance</div>
          <div className="ads-val">{mvr(totals.balMvr)}</div>
          <div className="ads-sub">
            {usd(totals.balUsd)} left in the ad accounts{totals.uncoveredMvr > 0.004 ? ' (estimate)' : ''}
            {totals.unknown.length > 0 && <span style={{ color: '#e6940a' }}> · {totals.unknown.length} top-up{totals.unknown.length === 1 ? '' : 's'} with rate not set ({mvr(totals.unknown.reduce((s, t) => s + t.mvrPaid, 0))} counted, $ unknown)</span>}
          </div>
        </div>
        <div className="ads-stat">
          <div className="ads-lbl">Return on ad spend</div>
          <div className="ads-val" style={{ color: totals.roas == null ? '#c4bcb0' : totals.roas >= 1 ? '#1D9E75' : '#E24B4A' }}>
            {totals.roas == null ? '—' : `${totals.roas.toFixed(2)}×`}
          </div>
          <div className="ads-sub">{mvr(totals.revenue)} from {totals.orders} order{totals.orders === 1 ? '' : 's'}{totals.byDate ? ` (${totals.byDate} by order date)` : ''}</div>
        </div>
      </div>

      <Card style={{ marginBottom: 16 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 14 }}>
          {[
            ['Impressions', int(totals.impressions), Eye], ['Reach', int(totals.reach), Target], ['Likes', int(totals.likes), Heart],
            ['New followers', int(totals.followers), UserPlus], ['Link clicks', int(totals.clicks), MousePointerClick], ['Orders', int(totals.orders), ShoppingCart],
          ].map(([l, v, Ic]) => (
            <div key={l}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: '#a9a094', fontWeight: 600 }}><Ic size={13} color="#c4bcb0" /> {l}</div>
              <div style={{ fontSize: 19, fontWeight: 800, color: '#0d1b2a', marginTop: 4 }}>{v}</div>
            </div>
          ))}
        </div>
      </Card>

      {/* ── Month by month ─────────────────────────────────────────────────── */}
      <Card style={{ marginBottom: 16 }}>
        <div className="ads-h"><CalendarRange size={15} color="#FFA500" /> Month by month
          <span style={{ fontSize: 12, fontWeight: 500, color: '#a9a094' }}>Open a month, then press the pencil on a campaign to edit it</span>
        </div>
        {monthRows.length === 0 ? <div style={{ fontSize: 13, color: '#aaa' }}>Nothing in this period yet.</div> : (
          <div className="ads-scroll">
            <table className="ads-tbl">
              <thead><tr>
                <th>Month</th><th className="r">MVR topped up</th><th className="r">USD spent</th><th className="r">MVR cost</th>
                <th className="r">Campaigns</th><th className="r">Reach</th><th className="r">Link clicks</th><th className="r">Orders</th><th className="r">Revenue</th>
              </tr></thead>
              <tbody>
                {monthRows.map(r => (
                  <React.Fragment key={r.month}>
                    <tr className={r.list.length ? 'ads-mrow' : ''} onClick={() => r.list.length && setOpenMonth(o => ({ ...o, [r.month]: !o[r.month] }))}>
                      <td style={{ fontWeight: 700 }}>
                        {r.list.length > 0 && (openMonth[r.month] ? <ChevronUp size={12} style={{ marginRight: 5, verticalAlign: -1 }} /> : <ChevronDown size={12} style={{ marginRight: 5, verticalAlign: -1 }} />)}
                        {monthLabel(r.month)}
                      </td>
                      <td className="r">{mvr(r.topped)}</td><td className="r">{usd(r.usd)}</td><td className="r">{mvr(r.cost)}</td>
                      <td className="r">{r.campaigns}</td><td className="r">{int(r.reach)}</td><td className="r">{int(r.clicks)}</td>
                      <td className="r">{r.orders}</td><td className="r">{mvr(r.revenue)}</td>
                    </tr>
                    {openMonth[r.month] && r.list.map(c => (rowEdit && rowEdit.id === c.id && rowEdit.month === r.month ? (
                      <tr key={c.id} className="ads-sub-row ads-edit-row" onKeyDown={e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') saveRow(); if (e.key === 'Escape' && !saving) setRowEdit(null) }}>
                        <td style={{ whiteSpace: 'normal', minWidth: 270 }}>
                          <input aria-label="Campaign name" autoFocus value={rowEdit.name} onChange={e => setRow({ name: e.target.value })} style={{ width: '100%', fontWeight: 600 }} />
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 6 }}>
                            <DateField aria-label="Start date" type="date" value={rowEdit.start_date} onChange={e => setRow({ start_date: e.target.value })} style={{ flex: 1, minWidth: 0 }} />
                            →
                            <DateField aria-label="End date" type="date" value={rowEdit.end_date} onChange={e => setRow({ end_date: e.target.value })} style={{ flex: 1, minWidth: 0 }} />
                          </div>
                          <div style={{ fontSize: 11, color: '#a9a094', marginTop: 5 }}>No end date means it is still running</div>
                          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                            <Button size="sm" onClick={saveRow} disabled={saving}><Check size={13} /> {saving ? 'Saving…' : 'Save'}</Button>
                            <Button size="sm" variant="ghost" onClick={() => setRowEdit(null)} disabled={saving}>Cancel</Button>
                          </div>
                        </td>
                        <td />
                        <td className="r"><input aria-label="USD spent" className="n" type="number" min="0" step="0.01" value={rowEdit.usd_spent} placeholder="0.00" onChange={e => setRow({ usd_spent: e.target.value })} /></td>
                        <td className="r calc" title="Worked out from the top-ups">{c.cost ? mvr(c.cost) : '—'}</td>
                        <td />
                        <td className="r"><input aria-label="Reach" className="n" type="number" min="0" step="1" value={rowEdit.reach} placeholder="0" onChange={e => setRow({ reach: e.target.value })} /></td>
                        <td className="r"><input aria-label="Link clicks" className="n" type="number" min="0" step="1" value={rowEdit.clicks} placeholder="0" onChange={e => setRow({ clicks: e.target.value })} /></td>
                        <td className="r calc" title="Counted from Orders">{c.orders}</td><td className="r calc" title="Counted from Orders">{mvr(c.revenue)}</td>
                      </tr>
                    ) : (
                      <tr key={c.id} className="ads-sub-row">
                        <td style={{ whiteSpace: 'normal', minWidth: 220 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ fontWeight: 600 }}>{c.name}</span>
                            <span className="ads-acts">
                              <button className="icon-btn" title="Edit this row" aria-label={`Edit ${c.name}`} disabled={saving} onClick={() => openRow(r.month, c)}><Edit2 size={13} /></button>
                              <button className="icon-btn" title="All details: impressions, messages, likes, other months…" aria-label={`All details of ${c.name}`} disabled={saving} onClick={() => openEdit(campaigns.find(x => x.id === c.id))}><SlidersHorizontal size={13} /></button>
                            </span>
                          </div>
                          <div style={{ fontSize: 11, color: '#a9a094' }}>{dayLabel(c.start)}{c.end ? ` → ${dayLabel(c.end)}` : ' → running'}{c.roas != null && c.revenue > 0 ? ` · ${c.roas.toFixed(2)}× return` : ''}</div>
                        </td>
                        <td className="r" style={{ color: '#bbb' }}>—</td>
                        <td className="r">{c.usd ? usd(c.usd) : '—'}</td><td className="r">{c.cost ? mvr(c.cost) : '—'}</td>
                        <td className="r" />
                        <td className="r">{c.reach ? int(c.reach) : '—'}</td><td className="r">{c.clicks ? int(c.clicks) : '—'}</td>
                        <td className="r">{c.orders}</td><td className="r">{mvr(c.revenue)}</td>
                      </tr>
                    )))}
                  </React.Fragment>
                ))}
              </tbody>
              <tfoot><tr>
                <td>Total</td>
                <td className="r">{mvr(monthRows.reduce((s, r) => s + r.topped, 0))}</td>
                <td className="r">{usd(monthRows.reduce((s, r) => s + r.usd, 0))}</td>
                <td className="r">{mvr(monthRows.reduce((s, r) => s + r.cost, 0))}</td>
                <td className="r">{totals.campaignsRun}</td>
                <td className="r">{int(monthRows.reduce((s, r) => s + r.reach, 0))}</td>
                <td className="r">{int(monthRows.reduce((s, r) => s + r.clicks, 0))}</td>
                <td className="r">{monthRows.reduce((s, r) => s + r.orders, 0)}</td>
                <td className="r">{mvr(monthRows.reduce((s, r) => s + r.revenue, 0))}</td>
              </tr></tfoot>
            </table>
          </div>
        )}
      </Card>

      {/* ── Top-ups ────────────────────────────────────────────────────────── */}
      <Card style={{ marginBottom: 16 }}>
        <div ref={topupsRef} className="ads-h" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><Wallet size={15} color="#FFA500" /> Ad top-ups</span>
          <span style={{ fontSize: 12, fontWeight: 500, color: '#a9a094' }}>Added in Cost Management under {AD_CATS.join(' / ')} — entered once, shown here</span>
        </div>
        {ledger.topups.length === 0 ? <div style={{ fontSize: 13, color: '#aaa' }}>No top-ups yet. Add one in Cost Management under Meta Ads.</div> : (
          <div className="ads-scroll">
            <table className="ads-tbl">
              <thead><tr>
                <th>Date</th><th>Platform</th><th>Ad account</th><th>Paid by</th><th className="r">MVR paid</th>
                <th className="r">USD credited</th><th className="r">Rate</th><th className="r">USD used</th><th className="r">USD left</th><th className="r">MVR used</th><th className="r">MVR left</th><th />
              </tr></thead>
              <tbody>
                {[...ledger.topups].reverse().map(t => (
                  <tr key={t.id} id={`topup-${t.id}`} className={focus === t.id ? 'focus' : ''}>
                    <td><div style={{ fontWeight: 700 }}>{dayLabel(t.expense_date)}</div><div style={{ fontSize: 11, color: '#a9a094', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.description}</div></td>
                    <td>{t.ad_platform || <span style={{ color: '#bbb' }}>—</span>}</td>
                    <td>{t.ad_account || <span style={{ color: '#bbb' }}>—</span>}</td>
                    <td>{t.ad_payment_method || <span style={{ color: '#bbb' }}>—</span>}</td>
                    <td className="r" style={{ fontWeight: 700 }}>{mvr(t.mvrPaid)}</td>
                    <td className="r">{num(t.usd_credited) > 0 ? usd(t.usd_credited) : <span style={{ color: '#bbb' }}>—</span>}</td>
                    <td className="r">{t.rateSet ? rateText(t.rate) : t.rate ? <span title="Typed by hand">{rateText(t.rate)} <Badge color="amber">typed</Badge></span> : <Badge color="amber">Rate not set</Badge>}</td>
                    <td className="r">{t.usd == null ? '—' : usd(t.usedUsd)}</td>
                    <td className="r" style={{ fontWeight: 700, color: t.usdLeft > 0.004 ? '#1D9E75' : '#0d1b2a' }}>{t.usd == null ? '—' : usd(t.usdLeft)}</td>
                    <td className="r">{t.usd == null ? '—' : mvr(t.usedMvr)}</td>
                    <td className="r" style={{ fontWeight: 700, color: t.mvrLeft > 0.004 && t.usd != null ? '#1D9E75' : '#0d1b2a' }}>{t.usd == null ? '—' : mvr(t.mvrLeft)}</td>
                    <td><button className="icon-btn" title="USD credited, rate, account" onClick={() => openTopup(t)}><Edit2 size={14} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* ── Campaigns ──────────────────────────────────────────────────────── */}
      {shown.length === 0 ? (
        <Card style={{ textAlign: 'center', padding: '52px 24px' }}>
          <Megaphone size={32} color="#e0dcd4" style={{ marginBottom: 12 }} />
          <div style={{ fontSize: 15, fontWeight: 700, color: '#0d1b2a', marginBottom: 6 }}>No campaigns in this period</div>
          <div style={{ fontSize: 13, color: '#aaa', maxWidth: 440, margin: '0 auto 18px', lineHeight: 1.6 }}>
            Add one by hand, import Ads Manager's CSV, or fill in the template and upload it.
          </div>
          <Button onClick={openAdd}><Plus size={15} /> New campaign</Button>
        </Card>
      ) : shown.map(c => {
        const ms = months.filter(m => m.campaign_id === c.id).sort((a, b) => a.month.localeCompare(b.month))
        const cost = ledger.byCampaign[c.id] || { usd: 0, mvr: 0, uncovered: 0 }
        const sold = sales[c.id] || { orders: 0, revenue: 0, byDate: 0 }
        const roas = cost.mvr > 0 ? sold.revenue / cost.mvr : null
        const sum = k => ms.reduce((s, m) => s + num(m[k]), 0)
        const isOpen = !!open[c.id]
        return (
          <div key={c.id} className="ads-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 16, fontWeight: 800, color: '#0d1b2a' }}>{c.name}</span>
                  <Badge color={STATUS_COLOR[c.status] || 'gray'}>{cap(c.status)}</Badge>
                  <span style={{ fontSize: 11, fontWeight: 700, color: PLATFORM_COLOR[c.platform] || '#8a8278', background: (PLATFORM_COLOR[c.platform] || '#8a8278') + '18', padding: '3px 9px', borderRadius: 99 }}>{c.platform}</span>
                </div>
                <div style={{ fontSize: 12, color: '#a9a094', marginTop: 5, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <span>{dayLabel(c.start_date)}{c.end_date ? ` → ${dayLabel(c.end_date)}` : ''}</span>
                  {c.goal && <span>· {cap(c.goal)}</span>}
                  {c.ad_account && <span>· {c.ad_account}</span>}
                  {(c.promoted_post || c.product_name) && <span>· {c.promoted_post || c.product_name}</span>}
                  {c.promoted_url && <a className="ads-link" href={c.promoted_url} target="_blank" rel="noreferrer"><ExternalLink size={11} /> Post</a>}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 18, fontWeight: 800, color: '#0d1b2a' }}>{mvr(cost.mvr)}</div>
                  <div style={{ fontSize: 11.5, color: '#a9a094' }}>
                    {usd(sum('usd_spent'))}{cost.usd > 0 ? ` · ${rateText(cost.mvr / cost.usd)}${num(c.rate_override) > 0 ? ' (set by hand)' : ''}` : ''}
                  </div>
                  {roas != null && sold.revenue > 0 && <div style={{ fontSize: 11.5, fontWeight: 700, color: roas >= 1 ? '#1D9E75' : '#E24B4A' }}>{roas.toFixed(2)}× return</div>}
                </div>
                <button className="icon-btn" title="Edit" onClick={() => openEdit(c)}><Edit2 size={14} /></button>
                <button className="icon-btn danger" title="Delete" onClick={() => remove(c)}><Trash2 size={14} /></button>
              </div>
            </div>
            {cost.uncovered > 0.004 && (
              <div style={{ marginTop: 10, fontSize: 12, color: '#b8740a', background: '#fff8e8', border: '1px solid #f4e7cd', borderRadius: 9, padding: '7px 11px' }}>
                {usd(cost.uncovered)} isn't covered by a top-up with a known rate yet, so it is costed at {rateText(num(c.rate_override) || ledger.fallbackRate)}. Fill in USD credited on the top-up that paid for it.
              </div>
            )}
            <div className="ads-res">
              {[
                ['Reach', sum('reach')], ['Impressions', sum('impressions')], ['Link clicks', sum('clicks')], ['Profile visits', sum('profile_visits')],
                ['Messages', sum('messages')], ['Likes', sum('likes')], ['New followers', sum('new_followers')],
              ].filter(([, v]) => v > 0).map(([l, v]) => <div key={l}><span style={{ fontSize: 10.5, color: '#a9a094', fontWeight: 600 }}>{l}</span><b>{int(v)}</b></div>)}
              <div><span style={{ fontSize: 10.5, color: '#a9a094', fontWeight: 600 }}>Orders{sold.byDate ? ` · ${sold.byDate} by date` : ''}</span><b>{sold.orders}{sum('orders_count') > 0 ? <span style={{ fontSize: 11, color: '#a9a094', fontWeight: 500 }}> · {int(sum('orders_count'))} reported</span> : null}</b></div>
              <div><span style={{ fontSize: 10.5, color: '#a9a094', fontWeight: 600 }}>Revenue</span><b>{mvr(sold.revenue)}</b></div>
            </div>
            <AudienceView data={c.audience_split} />
            {ms.length > 0 && (
              <button className="filter-pill" style={{ marginTop: 12 }} onClick={() => setOpen(o => ({ ...o, [c.id]: !o[c.id] }))}>
                {isOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />} Monthly spend & which top-ups paid ({ms.length} month{ms.length === 1 ? '' : 's'})
              </button>
            )}
            {isOpen && (
              <div className="ads-scroll" style={{ marginTop: 10 }}>
                <table className="ads-tbl">
                  <thead><tr><th>Month</th><th className="r">USD spent</th><th>Paid from</th><th className="r">MVR cost</th><th className="r">Reach</th><th className="r">Link clicks</th></tr></thead>
                  <tbody>
                    {ms.map(m => {
                      const r = ledger.byMonthRow[m.id] || { mvr: 0, pieces: [] }
                      return (
                        <tr key={m.id}>
                          <td style={{ fontWeight: 700 }}>{monthLabel(m.month)}</td>
                          <td className="r">{usd(m.usd_spent)}</td>
                          <td style={{ whiteSpace: 'normal', minWidth: 220 }}>
                            {r.pieces.length === 0 ? <span style={{ color: '#bbb' }}>—</span> : r.pieces.map((p, i) => {
                              const t = ledger.topups.find(x => x.id === p.topup_id)
                              return <div key={i} style={{ fontSize: 12, color: t ? '#5c5750' : '#b8740a' }}>
                                {usd(p.usd)} {t ? `from the ${dayLabel(t.expense_date)} top-up` : 'not covered by a top-up'} at {rateText(p.rate)}
                              </div>
                            })}
                          </td>
                          <td className="r" style={{ fontWeight: 700 }}>{mvr(r.mvr)}</td>
                          <td className="r">{int(m.reach)}</td><td className="r">{int(m.clicks)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )
      })}

      {/* ── New / edit campaign ─────────────────────────────────────────────── */}
      {modal && (
        <Modal title={editItem ? 'Edit campaign' : 'New campaign'} subtitle="What it was, and what the platform charged each month in USD" onClose={() => setModal(false)} width={860} noBackdropClose>
          <Input label="Campaign name" value={form.name} placeholder="e.g. Pink Rose 789 pcs" onChange={e => setForm(f => ({ ...f, name: e.target.value }))} style={{ marginBottom: 14 }} />
          <FormRow>
            <Select label="Platform" value={form.platform} onChange={e => setForm(f => ({ ...f, platform: e.target.value }))} options={PLATFORMS} />
            <Input label="Ad account" value={form.ad_account} placeholder="e.g. Current account" onChange={e => setForm(f => ({ ...f, ad_account: e.target.value }))} />
            <Select label="Goal" value={form.goal} onChange={e => setForm(f => ({ ...f, goal: e.target.value }))} options={[{ value: '', label: '—' }, ...GOALS.map(g => ({ value: g, label: cap(g) }))]} />
          </FormRow>
          <FormRow>
            <Input label="Promoted post / product" value={form.promoted_post} placeholder="e.g. Pink Rose 789 pcs" onChange={e => setForm(f => ({ ...f, promoted_post: e.target.value }))} />
            <Input label="Link to the post" value={form.promoted_url} placeholder="https://instagram.com/p/…" onChange={e => setForm(f => ({ ...f, promoted_url: e.target.value }))} />
          </FormRow>
          <FormRow>
            <Input label="Start date" type="date" value={form.start_date} onChange={e => setForm(f => ({ ...f, start_date: e.target.value }))} />
            <Input label="End date" type="date" value={form.end_date} onChange={e => setForm(f => ({ ...f, end_date: e.target.value }))} />
            <Select label="Status" value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))} options={STATUSES.map(s => ({ value: s, label: cap(s) }))} />
            <Input label="Rate override (MVR per $)" type="number" min="0" step="0.0001" value={form.rate_override} placeholder="From the top-ups"
              onChange={e => setForm(f => ({ ...f, rate_override: e.target.value }))} />
          </FormRow>

          <div style={{ fontSize: 11, color: '#888', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', margin: '4px 0 6px', display: 'flex', justifyContent: 'space-between' }}>
            <span>Monthly spend</span>
            <span style={{ textTransform: 'none', letterSpacing: 0, color: '#0d1b2a' }}>USD spent: <b>{usd(form.months.reduce((s, m) => s + num(m.usd_spent), 0))}</b></span>
          </div>
          <div className="ads-scroll" style={{ border: '1px solid #f0ece4', borderRadius: 10, padding: 6, marginBottom: 8 }}>
            <table className="ads-tbl ads-mtbl">
              <thead><tr><th>Month</th><th>USD spent</th>{MONTH_FIELDS.map(f => <th key={f.key}>{f.label}</th>)}<th /></tr></thead>
              <tbody>
                {form.months.map(m => (
                  <tr key={m.key}>
                    <td><DateField type="month" aria-label="Month" value={m.month} onChange={e => setMonth(m.key, { month: e.target.value })} style={{ minWidth: 130 }} /></td>
                    <td><input type="number" min="0" step="0.01" value={m.usd_spent} placeholder="0.00" onChange={e => setMonth(m.key, { usd_spent: e.target.value })} /></td>
                    {MONTH_FIELDS.map(f => <td key={f.key}><input type="number" min="0" step="1" value={m[f.key]} placeholder="0" onChange={e => setMonth(m.key, { [f.key]: e.target.value })} /></td>)}
                    <td><button className="icon-btn danger" title="Remove this month" onClick={() => setForm(f => ({ ...f, months: f.months.filter(x => x.key !== m.key) }))}><X size={13} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setForm(f => {
            const last = f.months.map(m => m.month).filter(Boolean).sort().pop()
            const next = last ? (() => { const [y, mo] = last.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}` })() : localToday().slice(0, 7)
            return { ...f, months: [...f.months, { ...EMPTY_MONTH(), month: next }] }
          })}><Plus size={13} /> Add a month</Button>
          <AudienceForm value={form.audience} onChange={audience => setForm(f => ({ ...f, audience }))} />
          <Input label="Notes" value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} style={{ marginTop: 14 }} />
          <div style={{ fontSize: 12, color: '#8a8278', background: '#faf9f6', borderRadius: 9, padding: '9px 12px', marginTop: 12, lineHeight: 1.5 }}>
            The MVR cost comes from the top-ups: each month's USD is taken from the oldest top-up that still has a balance, at its rate. A rate override prices this campaign at your rate instead (it still uses up the top-ups' USD).
            Orders count for a campaign when their <b>Came from</b> names it, or — when Came from is empty — when they were placed while it ran, or after it ended until the next campaign started.
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
            <Button variant="ghost" onClick={() => setModal(false)}>Cancel</Button>
            <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : editItem ? 'Save changes' : 'Create campaign'}</Button>
          </div>
        </Modal>
      )}

      {/* ── Top-up details ──────────────────────────────────────────────────── */}
      {topupEdit && (() => {
        const t = topupEdit
        const live = topupInfo({ amount: t.row.amount, usd_credited: t.usd_credited, ad_rate: t.usd_credited === '' ? t.ad_rate : '' })
        return (
          <Modal title={`Top-up · ${dayLabel(t.row.expense_date)}`} subtitle={`${mvr(t.row.amount)} · ${t.row.description} — the amount and date are changed in Cost Management`} onClose={() => setTopupEdit(null)} width={560}>
            <FormRow>
              <Select label="Platform" value={t.ad_platform} onChange={e => setTopupEdit(x => ({ ...x, ad_platform: e.target.value }))} options={PLATFORMS} />
              <Input label="Ad account" value={t.ad_account} onChange={e => setTopupEdit(x => ({ ...x, ad_account: e.target.value }))} />
              <Select label="Payment method" value={t.ad_payment_method} onChange={e => setTopupEdit(x => ({ ...x, ad_payment_method: e.target.value }))} options={[{ value: '', label: '—' }, ...PAY_METHODS]} />
            </FormRow>
            <FormRow>
              <Input label="USD credited" type="number" min="0" step="0.01" value={t.usd_credited} placeholder="What Meta added, e.g. 61.25" onChange={e => setTopupEdit(x => ({ ...x, usd_credited: e.target.value }))} />
              {t.usd_credited !== ''
                ? <Input label="Rate (MVR per $)" value={live.rate ? live.rate.toFixed(4) : ''} readOnly />
                : <Input label="Rate (MVR per $) — type it" type="number" min="0" step="0.0001" value={t.ad_rate} placeholder="Rate not set" onChange={e => setTopupEdit(x => ({ ...x, ad_rate: e.target.value }))} />}
            </FormRow>
            <div style={{ fontSize: 12, color: live.rateSet ? '#1D9E75' : '#b8740a' }}>
              {live.rateSet ? `${mvr(t.row.amount)} ÷ ${usd(t.usd_credited)} = ${rateText(live.rate)}` : live.rate ? `Rate typed by hand — this top-up holds about ${usd(live.usd)}` : 'Rate not set — campaigns can\'t draw from this top-up until USD credited or a rate is filled in.'}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
              <Button variant="ghost" onClick={() => setTopupEdit(null)}>Cancel</Button>
              <Button onClick={saveTopup} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
            </div>
          </Modal>
        )
      })()}

      {/* ── Import / upload preview ─────────────────────────────────────────── */}
      {importer && (
        <Modal title={importer.title} onClose={() => !importer.busy && setImporter(null)} width={980} noBackdropClose
          subtitle={importer.source === 'meta'
            ? 'The CSV Ads Manager exports: Campaign name, Reporting starts, Reporting ends, Amount spent (USD), Reach, Impressions, Results, Result type, Link clicks'
            : 'The template from "Download template" — the .xlsx, or the Campaigns and Top-ups .csv files'}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '10px 16px', border: '1px dashed #e0c890', background: '#fffdf6', borderRadius: 10, cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#8a6a2a' }}>
            <Upload size={14} /> {importer.busy ? 'Reading…' : importer.files ? `Choose another file (${importer.files})` : 'Choose file'}
            <input type="file" accept={importer.source === 'meta' ? '.csv,text/csv' : '.xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}
              multiple={importer.source !== 'meta'} style={{ display: 'none' }} onChange={e => { readFiles(importer.source, e.target.files); e.target.value = '' }} />
          </label>
          {importer.preview && (() => {
            const { lines, counts } = importer.preview
            return (
              <div style={{ marginTop: 14 }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                  <Badge color="green">{counts.add} to add</Badge><Badge color="amber">{counts.update} to update</Badge>
                  <Badge color="gray">{counts.same} unchanged</Badge><Badge color="red">{counts.error} with errors</Badge>
                </div>
                <div className="ads-scroll" style={{ maxHeight: '48vh', overflowY: 'auto', border: '1px solid #f0ece4', borderRadius: 10 }}>
                  <table className="ads-tbl">
                    <thead><tr><th>File / sheet</th><th className="r">Row</th><th>What</th><th>Action</th><th>Details</th></tr></thead>
                    <tbody>
                      {lines.length === 0 ? <tr><td colSpan={5} style={{ color: '#aaa' }}>The file has no rows.</td></tr> : lines.map((l, i) => (
                        <tr key={i} style={l.action === 'error' ? { background: '#fff6f5' } : undefined}>
                          <td style={{ color: '#a9a094' }}>{l.sheet}</td><td className="r" style={{ color: '#a9a094' }}>{l.row}</td>
                          <td style={{ fontWeight: 600 }}>{l.what}</td><td><Badge color={ACTION[l.action].color}>{ACTION[l.action].label}</Badge></td>
                          <td style={{ whiteSpace: 'normal', minWidth: 260, color: l.action === 'error' ? '#c62828' : '#5c5750' }}>{l.detail}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {counts.error > 0 && <div style={{ fontSize: 12, color: '#c62828', marginTop: 8 }}>Rows with errors are skipped, and so is the rest of any campaign that has one. Fix them in the file and upload it again to bring them in.</div>}
              </div>
            )
          })()}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
            <Button variant="ghost" onClick={() => setImporter(null)} disabled={importer.busy}>Cancel</Button>
            <Button onClick={confirmImport} disabled={!hasPreviewSave || importer.busy}>
              {importer.busy && importer.preview ? 'Saving…' : hasPreviewSave ? `Confirm — save ${importer.preview.counts.add + importer.preview.counts.update} row${importer.preview.counts.add + importer.preview.counts.update === 1 ? '' : 's'}` : 'Confirm'}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  )
}
