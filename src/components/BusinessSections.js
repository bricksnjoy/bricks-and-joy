import React, { useEffect, useState } from 'react'
import { Card, Button, Badge, Spinner } from './UI'
import { TrendingUp, Wallet, Boxes, Package, CheckCircle2, XCircle, Download, Megaphone, Archive, ChevronDown, ChevronRight, Trash2, Save, ArrowLeftRight, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { logAudit } from '../lib/audit'
import { blockedByLock } from '../lib/periodLock'
import { localToday } from '../lib/dates'
import { COST_CATEGORY_NAMES, SHEET_GROUPS } from '../lib/costCategories'
import { loadBusinessData, computeBusiness, computeSummary, exportBusinessExcel, exportBusinessSummary, monthLabel, num, getOpening, setOpening } from '../lib/business'

const money = n => `MVR ${num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const usdText = n => `${num(n) < 0 ? '-' : ''}$${Math.abs(num(n)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const perDollar = (mvr, usd) => (num(usd) > 0.004 ? (num(mvr) / num(usd)).toFixed(2) : '—')

function BsStyles() {
  return <style>{`
    .bs-scroll { overflow-x:auto; -webkit-overflow-scrolling:touch; }
    table.bs { width:100%; border-collapse:collapse; font-size:12.5px; min-width:820px; }
    .bs th { text-align:right; font-size:10.5px; font-weight:700; color:#999; text-transform:uppercase; letter-spacing:0.4px; padding:9px 10px; border-bottom:2px solid #f0f0f0; white-space:nowrap; }
    .bs th:first-child, .bs td:first-child { text-align:left; }
    .bs td { padding:8px 10px; border-bottom:1px solid #f5f5f5; text-align:right; white-space:nowrap; color:#333; }
    .bs tfoot td { border-top:2px solid #eee; font-weight:800; color:#0d1b2a; }
    .bs .neg { color:#E24B4A; } .bs .pos { color:#1D9E75; }
    .bs .bs-open { background:none; border:none; padding:0; font:inherit; color:inherit; cursor:pointer; border-bottom:1px dashed #c9c9c9; }
    .bs .bs-open:hover, .bs .bs-open.on { color:#b8740a; border-bottom-color:#e8a33a; }
    .bs tfoot .bs-open { font-weight:800; }
    .bs-sticky th:first-child, .bs-sticky td:first-child { position:sticky; left:0; background:#fff; z-index:1; box-shadow:1px 0 0 #f0f0f0; }
  `}</style>
}
function Row({ label, value, color, bold }) {
  return <div style={{ display: 'flex', justifyContent: 'space-between', padding: '9px 0', borderBottom: '1px solid #f5f5f5' }}>
    <span style={{ color: '#667' }}>{label}</span><span style={{ fontWeight: bold ? 800 : 600, color: color || '#0d1b2a' }}>{value}</span>
  </div>
}
function useBusiness() {
  const [data, setData] = useState(null)
  useEffect(() => { loadBusinessData().then(setData) }, [])
  return data
}
const noFile = e => { console.error(e); window.alert('Could not make the file. Check your internet and try again.') }
function DownloadBtn({ data }) {
  return <Button variant="ghost" onClick={() => exportBusinessExcel(data).catch(noFile)} style={{ border: '1px solid #e0e0e0' }}><Download size={15} /> Download Excel</Button>
}

// ── Analytics → Overview: monthly performance ────────────────────────────────────
export function AnalyticsMonthly() {
  const data = useBusiness()
  if (!data) return <Card style={{ marginTop: 20 }}><Spinner /></Card>
  const c = computeBusiness(data)
  return (
    <div style={{ marginTop: 24 }}>
      <BsStyles />
      <Card>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14, flexWrap: 'wrap', gap: 8 }}>
          <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}><TrendingUp size={17} color="#FFA500" /> Monthly performance</h3>
          <DownloadBtn data={data} />
        </div>
        <div className="bs-scroll">
          <table className="bs">
            <thead><tr><th>Month</th><th>Orders</th><th>Revenue</th><th>Cost of sales</th><th>Advertising</th><th>Other costs</th><th>Loan</th><th>Total exp</th><th>Profit</th></tr></thead>
            <tbody>
              {c.monthly.map(r => (
                <tr key={r.m}><td>{monthLabel(r.m)}</td><td>{r.orders}</td><td>{money(r.revenue)}</td><td>{money(r.cogs)}</td><td>{money(r.ad)}</td><td>{money(r.other)}</td><td>{money(r.loan)}</td><td>{money(r.totalExp)}</td><td className={r.profit >= 0 ? 'pos' : 'neg'}>{money(r.profit)}</td></tr>
              ))}
              {c.monthly.length === 0 && <tr><td colSpan={9} style={{ textAlign: 'center', color: '#aaa', padding: 24 }}>No orders or expenses yet.</td></tr>}
            </tbody>
            {c.monthly.length > 0 && <tfoot><tr><td>Total</td><td>{c.totals.orders}</td><td>{money(c.totals.revenue)}</td><td>{money(c.totals.cogs)}</td><td>{money(c.totals.ad)}</td><td>{money(c.totals.other)}</td><td>{money(c.totals.loan)}</td><td>{money(c.totals.totalExp)}</td><td className={c.totals.profit >= 0 ? 'pos' : 'neg'}>{money(c.totals.profit)}</td></tr></tfoot>}
          </table>
        </div>
      </Card>
    </div>
  )
}

// ── Analytics → Products: product-wise cost coverage ─────────────────────────────
export function AnalyticsProducts() {
  const data = useBusiness()
  if (!data) return <Card style={{ marginTop: 20 }}><Spinner /></Card>
  const c = computeBusiness(data)
  return (
    <div style={{ marginTop: 24 }}>
      <BsStyles />
      <Card>
        <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 6px', display: 'flex', alignItems: 'center', gap: 8 }}><Package size={17} color="#FFA500" /> Product cost coverage</h3>
        <p style={{ fontSize: 12, color: '#999', margin: '0 0 14px' }}>"Spent on stock" = cost price × all units bought. "Covered" means sales have earned back what you put into that product.</p>
        <div className="bs-scroll">
          <table className="bs" style={{ minWidth: 780 }}>
            <thead><tr><th>Product</th><th>Category</th><th>Sold</th><th>In stock</th><th>Spent on stock</th><th>Revenue</th><th>Profit</th><th>Covered</th></tr></thead>
            <tbody>
              {c.productAnalysis.map(r => (
                <tr key={r.id}><td style={{ maxWidth: 220, whiteSpace: 'normal' }}>{r.name}</td><td>{r.category}</td><td>{r.soldQty}</td><td>{r.stock}</td><td>{money(r.spent)}</td><td>{money(r.revenue)}</td><td className={r.profit >= 0 ? 'pos' : 'neg'}>{money(r.profit)}</td><td>{r.covered ? <CheckCircle2 size={16} color="#1D9E75" /> : <XCircle size={16} color="#E24B4A" />}</td></tr>
              ))}
              {c.productAnalysis.length === 0 && <tr><td colSpan={8} style={{ textAlign: 'center', color: '#aaa', padding: 20 }}>No product data yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}

// ── Analytics → By Category: category cost coverage ──────────────────────────────
export function AnalyticsCategories() {
  const data = useBusiness()
  if (!data) return <Card style={{ marginTop: 20 }}><Spinner /></Card>
  const c = computeBusiness(data)
  return (
    <div style={{ marginTop: 24 }}>
      <BsStyles />
      <Card>
        <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 14px', display: 'flex', alignItems: 'center', gap: 8 }}><Package size={17} color="#FFA500" /> Is the cost covered by category?</h3>
        <div className="bs-scroll">
          <table className="bs" style={{ minWidth: 640 }}>
            <thead><tr><th>Category</th><th>Products</th><th>Spent on stock</th><th>Revenue</th><th>Profit</th><th>Status</th></tr></thead>
            <tbody>
              {c.categorySummary.map(cat => (
                <tr key={cat.category}><td>{cat.category}</td><td>{cat.items}</td><td>{money(cat.spent)}</td><td>{money(cat.revenue)}</td><td className={cat.profit >= 0 ? 'pos' : 'neg'}>{money(cat.profit)}</td><td>{cat.covered ? <Badge color="green">Covered</Badge> : <Badge color="red">Not yet</Badge>}</td></tr>
              ))}
              {c.categorySummary.length === 0 && <tr><td colSpan={6} style={{ textAlign: 'center', color: '#aaa', padding: 20 }}>No products yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}

// ── Saved snapshots ──────────────────────────────────────────────────────────────
// A month-by-month table frozen on a day, so it can be looked back on later
// even after the records change. "Save today's table" freezes the live table
// above; snapshots can also be loaded from the owner's own sheet.
// Every column a snapshot can hold. Older snapshots have the first set only; a
// column shows when the snapshot has anything in it.
const SNAP_COLS = [['orders', 'Orders'], ['revenue', 'Revenue'], ['cos', 'Cost of sales + delivery'], ['ad', 'Advertise'],
  ...SHEET_GROUPS.map(g => [g.key, g.label]), ['other', 'Other costs'], ['loan', 'Loan'], ['personal', 'Personal use'], ['total_exp', 'Total exp'], ['profit', 'Profit']]
const ALWAYS = ['orders', 'revenue', 'cos', 'ad', 'other', 'total_exp', 'profit']
const r2 = n => Math.round(num(n) * 100) / 100
const plain = n => num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dayText = d => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''

function SavedSnapshots({ months, columns, show = money, usdView = false, rate = 15.42 }) {
  const snapMoney = n => (num(n) === 0 ? '—' : plain(usdView ? num(n) / rate : n))
  const [snaps, setSnaps] = useState(null)
  const [open, setOpen] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const load = () => supabase.from('financial_snapshots').select('*').order('as_of', { ascending: false }).then(({ data, error }) => {
    if (error) setErr(error.message)
    setSnaps(data || [])
    setOpen(o => o ?? (data && data[0] ? data[0].id : null))
  })
  useEffect(() => { load() }, [])

  async function saveToday() {
    if (!months.length) return
    const today = localToday()
    const title = window.prompt('Name this snapshot', `Month by month, as of ${dayText(today)}`)
    if (!title) return
    setBusy(true); setErr('')
    const rows = months.map(r => ({ month: r.m, label: monthLabel(r.m), orders: r.orderCount, revenue: r2(r.revenue), ...Object.fromEntries(columns.map(([k]) => [k, r2(r[k])])), total_exp: r2(r.totalExp), profit: r2(r.profit) }))
    const { data, error } = await supabase.from('financial_snapshots').insert({ title: title.trim(), as_of: today, rows, note: 'Saved from the live Business Sheet.' }).select().single()
    setBusy(false)
    if (error) { setErr(error.message); return }
    logAudit('create', 'financial_snapshot', title.trim(), { as_of: today, months: rows.length })
    setOpen(data?.id || null); load()
  }
  async function remove(s) {
    if (!window.confirm(`Delete the snapshot "${s.title}"? This can't be undone.`)) return
    const { error } = await supabase.from('financial_snapshots').delete().eq('id', s.id)
    if (error) { setErr(error.message); return }
    logAudit('delete', 'financial_snapshot', s.title, { as_of: s.as_of, rows: s.rows })
    if (open === s.id) setOpen(null)
    load()
  }

  return (
    <Card style={{ marginBottom: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 6 }}>
        <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}><Archive size={17} color="#FFA500" /> Saved snapshots</h3>
        <Button variant="ghost" onClick={saveToday} disabled={busy || !months.length} style={{ border: '1px solid #e0e0e0' }}><Save size={15} /> {busy ? 'Saving…' : "Save today's table"}</Button>
      </div>
      <p style={{ fontSize: 11.5, color: '#999', margin: '0 0 12px' }}>Month-by-month tables kept as they were on the day, so you can look back at them later.</p>
      {err && <p style={{ color: '#E24B4A', fontSize: 12.5 }}>{err}</p>}
      {!snaps ? <Spinner /> : snaps.length === 0 ? <p style={{ color: '#aaa', fontSize: 13, textAlign: 'center', padding: 16 }}>No snapshots saved yet.</p> : snaps.map(s => {
        const rows = Array.isArray(s.rows) ? s.rows : []
        const T = SNAP_COLS.reduce((t, [k]) => ({ ...t, [k]: rows.reduce((a, r) => a + num(r[k]), 0) }), {})
        const cols = SNAP_COLS.filter(([k]) => ALWAYS.includes(k) || Math.abs(T[k]) > 0.004)
        const isOpen = open === s.id
        return (
          <div key={s.id} style={{ border: '1px solid #f0f0f0', borderRadius: 10, marginBottom: 10 }}>
            <div onClick={() => setOpen(isOpen ? null : s.id)} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 14px', cursor: 'pointer' }}>
              {isOpen ? <ChevronDown size={16} color="#888" /> : <ChevronRight size={16} color="#888" />}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 13.5, color: '#0d1b2a' }}>{s.title}</div>
                <div style={{ fontSize: 11.5, color: '#999' }}>As of {dayText(s.as_of)} · {rows.length} months{s.note ? ` · ${s.note}` : ''}</div>
              </div>
              <div style={{ textAlign: 'right', fontSize: 12 }}>
                <div style={{ color: '#999' }}>Profit</div>
                <div style={{ fontWeight: 800, color: T.profit >= 0 ? '#1D9E75' : '#E24B4A' }}>{show(T.profit)}</div>
              </div>
              <button title="Delete snapshot" onClick={e => { e.stopPropagation(); remove(s) }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#bbb', padding: 4 }}><Trash2 size={15} /></button>
            </div>
            {isOpen && (
              <div className="bs-scroll" style={{ padding: '0 8px 8px' }}>
                <table className="bs" style={{ minWidth: 200 + cols.length * 100 }}>
                  <thead><tr><th>Month</th>{cols.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead>
                  <tbody>{rows.map((r, i) => (
                    <tr key={r.month || i}><td>{r.label || monthLabel(r.month)}</td>{cols.map(([k]) => (
                      <td key={k} className={k === 'profit' ? (num(r.profit) >= 0 ? 'pos' : 'neg') : undefined}>{k === 'orders' ? num(r[k]) : snapMoney(r[k])}</td>
                    ))}</tr>
                  ))}</tbody>
                  <tfoot><tr><td>Total</td>{cols.map(([k]) => (
                    <td key={k} className={k === 'profit' ? (T.profit >= 0 ? 'pos' : 'neg') : undefined}>{k === 'orders' ? T[k] : snapMoney(T[k])}</td>
                  ))}</tr></tfoot>
                </table>
              </div>
            )}
          </div>
        )
      })}
    </Card>
  )
}

// ── Financial Reports → Business Sheet tab ───────────────────────────────────────
// Laid out to mirror the owner's own spreadsheet: Last Year Performance (month by
// month), advertising by channel, cashflow, money changed to dollars, then
// inventory with quantities. Any cost figure opens up to the entries behind it,
// where a cost can be moved to a better category.
const OPENABLE = k => k !== 'cos' && k !== 'loan'
const dateText = d => (d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '')

export function FinancialBusiness({ currency = 'MVR', rate = 15.42 }) {
  const [data, setData] = useState(null)
  const [opening, setOpen] = useState(getOpening)
  const [pick, setPick] = useState(null)          // { m: 'YYYY-MM' | null for all months, key }
  const [err, setErr] = useState('')
  const reload = () => loadBusinessData().then(setData)
  useEffect(() => { reload() }, [])
  if (!data) return <Card style={{ marginTop: 20 }}><Spinner /></Card>
  const s = computeSummary(data, opening, rate)
  const { months, T, columns, channels, inventory: inv, closingBank, dollars: d } = s
  const saveOpen = v => { setOpen(v); setOpening(v) }
  const qty = n => num(n).toLocaleString('en-US')
  const usdView = currency === 'USD'
  const show = n => usdView ? usdText(num(n) / rate) : money(n)
  const toggle = (m, key) => setPick(p => (p && p.m === m && p.key === key ? null : { m, key }))
  const cell = (row, k, m) => {
    const v = row[k]
    if (!OPENABLE(k) || Math.abs(v) < 0.005) return <td key={k}>{show(v)}</td>
    const on = pick && pick.m === m && pick.key === k
    return <td key={k}><button className={'bs-open' + (on ? ' on' : '')} onClick={() => toggle(m, k)} title="See what's in this">{show(v)}</button></td>
  }

  async function move(e, category) {
    if (category === e.category) return
    if (await blockedByLock(e.expense_date, { action: 'move this cost' })) return
    setErr('')
    const { error } = await supabase.from('expenses').update({ category }).eq('id', e.id)
    if (error) { setErr(error.message); return }
    logAudit('update', 'expense', `${category} · ${e.description}`, { category_from: e.category, category_to: category, amount: e.amount, expense_date: e.expense_date })
    reload()
  }

  return (
    <div style={{ marginTop: 24 }}>
      <BsStyles />
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
        <Button variant="ghost" onClick={() => exportBusinessSummary(data, opening, rate).catch(noFile)} style={{ border: '1px solid #e0e0e0' }}><Download size={15} /> Download Excel</Button>
      </div>

      {/* Last Year Performance — month by month */}
      <Card style={{ marginBottom: 20 }}>
        <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}><TrendingUp size={17} color="#FFA500" /> Performance, month by month</h3>
        <p style={{ fontSize: 11.5, color: '#999', margin: '0 0 12px' }}>
          Advertise is counted in the month a campaign ran (Ads &amp; Campaigns), not when the ad account was topped up. Click a cost to see what's in it{usdView ? ` · USD at ${rate} MVR per $` : ''}.
        </p>
        <div className="bs-scroll">
          <table className="bs bs-sticky" style={{ minWidth: 300 + columns.length * 110 }}>
            <thead><tr>
              <th>Month</th><th>Orders</th><th>Revenue</th>{columns.map(([k, l]) => <th key={k}>{l}</th>)}<th>Total exp</th><th>Profit</th>
            </tr></thead>
            <tbody>
              {months.map(r => (
                <tr key={r.m}>
                  <td>{monthLabel(r.m)}</td><td>{r.orderCount}</td><td>{show(r.revenue)}</td>
                  {columns.map(([k]) => cell(r, k, r.m))}
                  <td>{show(r.totalExp)}</td><td className={r.profit >= 0 ? 'pos' : 'neg'}>{show(r.profit)}</td>
                </tr>
              ))}
              {months.length === 0 && <tr><td colSpan={columns.length + 5} style={{ textAlign: 'center', color: '#aaa', padding: 24 }}>No orders or expenses yet.</td></tr>}
            </tbody>
            {months.length > 0 && <tfoot><tr>
              <td>Total</td><td>{T.orderCount}</td><td>{show(T.revenue)}</td>
              {columns.map(([k]) => cell(T, k, null))}
              <td>{show(T.totalExp)}</td><td className={T.profit >= 0 ? 'pos' : 'neg'}>{show(T.profit)}</td>
            </tr></tfoot>}
          </table>
        </div>
        {err && <p style={{ color: '#E24B4A', fontSize: 12.5, margin: '10px 0 0' }}>{err}</p>}
        {pick && <CostDetail s={s} pick={pick} show={show} onClose={() => setPick(null)} onMove={move} />}
        {(d.noUsdCount > 0 || d.uncoveredUsd > 0.004) && (
          <div style={{ marginTop: 12, padding: '9px 12px', background: '#fff8ea', border: '1px solid #f4e2bd', borderRadius: 9, fontSize: 12, color: '#7a5a1c', lineHeight: 1.5 }}>
            {d.noUsdCount > 0 && <div>{d.noUsdCount} ad top-up{d.noUsdCount === 1 ? '' : 's'} ({money(d.noUsdMvr)}) don't say how many dollars they bought, so they count in the month paid. Add the USD credited in Cost Management and they'll count when campaigns use them.</div>}
            {d.uncoveredUsd > 0.004 && <div>{usdText(d.uncoveredUsd)} of campaign spend has no top-up recorded behind it, so it's priced at {d.fallbackRate.toFixed(2)} MVR/$ for now.</div>}
          </div>
        )}
      </Card>

      <SavedSnapshots months={months} columns={columns} show={show} usdView={usdView} rate={rate} />

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, alignItems: 'start' }} className="grid-collapse">
        {/* Advertising by channel */}
        <Card>
          <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 6px', display: 'flex', alignItems: 'center', gap: 8 }}><Megaphone size={17} color="#FFA500" /> Advertising &amp; channels</h3>
          <p style={{ fontSize: 11.5, color: '#999', margin: '0 0 12px' }}>Orders and revenue are by sales channel. Ad spend can't be split per channel, so it shows in the total only.</p>
          <div className="bs-scroll">
            <table className="bs" style={{ minWidth: 0 }}>
              <thead><tr><th>Channel</th><th>Orders</th><th>Spent on ads</th><th>Revenue</th></tr></thead>
              <tbody>
                {channels.map(ch => (
                  <tr key={ch.channel}><td>{ch.channel}</td><td>{ch.orders}</td><td style={{ color: '#ccc' }}>—</td><td>{show(ch.revenue)}</td></tr>
                ))}
                {channels.length === 0 && <tr><td colSpan={4} style={{ textAlign: 'center', color: '#aaa', padding: 20 }}>No orders yet.</td></tr>}
              </tbody>
              <tfoot><tr><td>Total</td><td>{T.orderCount}</td><td>{show(T.ad)}</td><td>{show(T.revenue)}</td></tr></tfoot>
            </table>
          </div>
        </Card>

        {/* Cashflow */}
        <Card>
          <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 14px', display: 'flex', alignItems: 'center', gap: 8 }}><Wallet size={17} color="#FFA500" /> Cashflow</h3>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '9px 0', borderBottom: '1px solid #f2f2f2' }}>
            <span style={{ color: '#667' }}>Opening balance at bank (MVR)</span>
            <input type="number" value={opening} onChange={e => saveOpen(parseFloat(e.target.value) || 0)} style={{ width: 130, textAlign: 'right', padding: '6px 10px', border: '1px solid #e0e0e0', borderRadius: 8, fontSize: 13, fontFamily: 'inherit' }} />
          </div>
          <Row label="Total revenue (cash in)" value={show(T.revenue)} color="#1D9E75" />
          <Row label="Total expenses (cash out)" value={'− ' + show(T.totalExp)} color="#E24B4A" />
          {d.adTiming > 0.004 && <Row label="Changed to USD, still in ad accounts" value={'− ' + show(d.adTiming)} color="#E24B4A" />}
          {d.adTiming < -0.004 && <Row label="Campaign spend with no top-up recorded" value={'+ ' + show(-d.adTiming)} color="#1D9E75" />}
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0 2px', marginTop: 6, borderTop: '2px solid #eee', fontWeight: 800, fontSize: 16 }}>
            <span>Closing balance at bank</span><span style={{ color: closingBank >= 0 ? '#2f6fc0' : '#E24B4A' }}>{show(closingBank)}</span>
          </div>
          <p style={{ fontSize: 11.5, color: '#aaa', marginTop: 10 }}>Set your bank opening balance above; it's saved on this device. Money topped up into an ad account has left the bank even before a campaign uses it.</p>
        </Card>

        {/* Money changed to dollars */}
        <Card>
          <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 6px', display: 'flex', alignItems: 'center', gap: 8 }}><ArrowLeftRight size={17} color="#FFA500" /> Money changed to dollars</h3>
          <p style={{ fontSize: 11.5, color: '#999', margin: '0 0 10px' }}>Why the bank can hold less MVR than the profit suggests.</p>
          <div className="bs-scroll">
            <table className="bs" style={{ minWidth: 0 }}>
              <thead><tr><th>&nbsp;</th><th>USD</th><th>MVR</th><th>MVR per $</th></tr></thead>
              <tbody>
                <tr><td>Topped up into ad accounts</td><td>{usdText(d.topupUsd)}</td><td>{money(d.topupMvr)}</td><td>{perDollar(d.topupMvr, d.topupUsd)}</td></tr>
                <tr><td>Used by campaigns</td><td>{usdText(d.usedUsd)}</td><td>{money(d.usedMvr)}</td><td>{perDollar(d.usedMvr, d.usedUsd)}</td></tr>
                <tr><td style={{ fontWeight: 700 }}>Still in ad accounts</td><td style={{ fontWeight: 700 }}>{usdText(d.heldUsd)}</td><td style={{ fontWeight: 700 }}>{money(d.heldMvr)}</td><td>{perDollar(d.heldMvr, d.heldUsd)}</td></tr>
                {d.costCount > 0 && <tr><td>Other costs paid in dollars</td><td>{usdText(d.costUsd)}</td><td>{money(d.costMvr)}</td><td>{perDollar(d.costMvr, d.costUsd)}</td></tr>}
              </tbody>
            </table>
          </div>
          <Row label={d.extra >= 0 ? `Paid above your rate (${rate} MVR per $)` : `Paid below your rate (${rate} MVR per $)`} value={money(Math.abs(d.extra))} color={d.extra > 0.004 ? '#E24B4A' : '#1D9E75'} bold />
          <p style={{ fontSize: 11.5, color: '#aaa', marginTop: 10, lineHeight: 1.5 }}>
            "Still in ad accounts" has left the bank but isn't a cost until a campaign spends it. "Paid above your rate" is what buying dollars cost over the rate you set at the top of this page. A cost paid in dollars is entered in Cost Management with the rate the bank actually charged.
          </p>
        </Card>

        {/* Inventory with quantities */}
        <Card>
          <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 14px', display: 'flex', alignItems: 'center', gap: 8 }}><Boxes size={17} color="#FFA500" /> Inventory</h3>
          <div className="bs-scroll">
            <table className="bs" style={{ minWidth: 0 }}>
              <thead><tr><th>&nbsp;</th><th>Qty</th><th>Value</th></tr></thead>
              <tbody>
                <tr><td>Opening inventory value</td><td style={{ color: '#ccc' }}>—</td><td>{show(inv.openingInv)}</td></tr>
                <tr><td>Purchases during period</td><td>{qty(inv.purchasedQty)}</td><td>{show(inv.purchasesVal)}</td></tr>
                <tr><td>Cost of goods sold (sold qty)</td><td>{qty(inv.soldQty)}</td><td>{show(inv.cogsTotal)}</td></tr>
              </tbody>
              <tfoot><tr><td>Closing inventory value</td><td>{qty(inv.closingQty)}</td><td>{show(inv.closing)}</td></tr></tfoot>
            </table>
          </div>
          <Row label="Stock turn" value={`${inv.turn.toFixed(2)}×`} />
          <Row label="How long to sell (days)" value={`${Math.round(inv.days)} days`} />
          <p style={{ fontSize: 11.5, color: '#aaa', marginTop: 10 }}>Closing value = current stock × cost price. Opening is derived (closing + COGS − purchases).</p>
        </Card>
      </div>
    </div>
  )
}

// The entries behind one figure of the sheet. Costs can be moved to a better
// category right here; Advertise also lists the campaigns that spent the money.
function CostDetail({ s, pick, show, onClose, onMove }) {
  const label = (s.columns.find(([k]) => k === pick.key) || [])[1] || 'Costs'
  const rows = s.entries.filter(e => e.col === pick.key && (!pick.m || e.m === pick.m))
    .sort((a, b) => (a.expense_date || '').localeCompare(b.expense_date || ''))
  const camp = {}
  if (pick.key === 'ad') s.adPieces.filter(p => !pick.m || p.month === pick.m).forEach(p => {
    const k = p.campaign_id + '|' + p.month
    const c = camp[k] || (camp[k] = { name: p.name, month: p.month, usd: 0, mvr: 0, guess: false })
    c.usd += p.usd; c.mvr += p.mvr; if (!p.topup_id) c.guess = true
  })
  const camps = Object.values(camp).sort((a, b) => a.month.localeCompare(b.month) || b.mvr - a.mvr)
  const fromSheet = Object.values(s.early).filter(g => (!pick.m || g.month === pick.m) && g[pick.key] > 0)
  const options = cur => (COST_CATEGORY_NAMES.includes(cur) ? COST_CATEGORY_NAMES : [cur, ...COST_CATEGORY_NAMES])
  return (
    <div style={{ marginTop: 14, border: '1px solid #f0e2c8', background: '#fffdf8', borderRadius: 11, padding: '12px 14px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8 }}>
        <div style={{ fontWeight: 800, fontSize: 13.5, color: '#0d1b2a' }}>{label} · {pick.m ? monthLabel(pick.m) : 'all months'}</div>
        <button onClick={onClose} title="Close" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#999', padding: 2 }}><X size={16} /></button>
      </div>
      {camps.length > 0 && (
        <div className="bs-scroll" style={{ marginBottom: rows.length ? 12 : 0 }}>
          <table className="bs" style={{ minWidth: 520 }}>
            <thead><tr><th>Campaign</th><th>Month</th><th>Dollars spent</th><th>MVR per $</th><th>Cost</th></tr></thead>
            <tbody>{camps.map((c, i) => (
              <tr key={i}>
                <td style={{ whiteSpace: 'normal' }}>{c.name}{c.guess && <span style={{ marginLeft: 6, fontSize: 10.5, color: '#b8740a' }}>· part has no top-up recorded</span>}</td>
                <td>{monthLabel(c.month)}</td><td>{usdText(c.usd)}</td><td>{perDollar(c.mvr, c.usd)}</td><td>{show(c.mvr)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {rows.length > 0 && (
        <div className="bs-scroll">
          <table className="bs" style={{ minWidth: 560 }}>
            <thead><tr><th>Date</th><th>Description</th><th>Amount</th><th>Category</th></tr></thead>
            <tbody>{rows.map(e => (
              <tr key={e.id}>
                <td>{dateText(e.expense_date)}</td>
                <td style={{ whiteSpace: 'normal', textAlign: 'left' }}>{e.description}</td>
                <td>{show(e.amount)}</td>
                <td>
                  <select value={e.category} onChange={ev => onMove(e, ev.target.value)}
                    style={{ padding: '5px 8px', border: '1px solid #e0e0e0', borderRadius: 7, fontSize: 12, fontFamily: 'inherit', background: '#fff' }}>
                    {options(e.category).map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {fromSheet.length > 0 && <p style={{ fontSize: 12.5, color: '#666', margin: rows.length || camps.length ? '10px 0 0' : 0 }}>
        From your own sheet, before the back office: {fromSheet.map(g => `${monthLabel(g.month)} ${show(g[pick.key])}`).join(' · ')}
      </p>}
      {!rows.length && !camps.length && !fromSheet.length && <p style={{ color: '#aaa', fontSize: 12.5, margin: 0 }}>Nothing here.</p>}
      {pick.key === 'other' && rows.length > 0 && <p style={{ fontSize: 11.5, color: '#999', margin: '8px 0 0' }}>Pick a better category to move a cost out of Other. It changes in Cost Management too.</p>}
    </div>
  )
}
