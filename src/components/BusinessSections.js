import React, { useEffect, useState } from 'react'
import { Card, Button, Badge, Spinner } from './UI'
import { TrendingUp, Wallet, Boxes, Package, CheckCircle2, XCircle, Download, Megaphone, Archive, ChevronDown, ChevronRight, Trash2, Save } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { logAudit } from '../lib/audit'
import { loadBusinessData, computeBusiness, computeSummary, exportBusinessExcel, exportBusinessSummary, monthLabel, num, getOpening, setOpening } from '../lib/business'

const money = n => `MVR ${num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function BsStyles() {
  return <style>{`
    .bs-scroll { overflow-x:auto; -webkit-overflow-scrolling:touch; }
    table.bs { width:100%; border-collapse:collapse; font-size:12.5px; min-width:820px; }
    .bs th { text-align:right; font-size:10.5px; font-weight:700; color:#999; text-transform:uppercase; letter-spacing:0.4px; padding:9px 10px; border-bottom:2px solid #f0f0f0; white-space:nowrap; }
    .bs th:first-child, .bs td:first-child { text-align:left; }
    .bs td { padding:8px 10px; border-bottom:1px solid #f5f5f5; text-align:right; white-space:nowrap; color:#333; }
    .bs tfoot td { border-top:2px solid #eee; font-weight:800; color:#0d1b2a; }
    .bs .neg { color:#E24B4A; } .bs .pos { color:#1D9E75; }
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
function DownloadBtn({ data }) {
  return <Button variant="ghost" onClick={() => exportBusinessExcel(data)} style={{ border: '1px solid #e0e0e0' }}><Download size={15} /> Download Excel</Button>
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
const SNAP_COLS = [['orders', 'Orders'], ['revenue', 'Revenue'], ['cos', 'Cost of sales + delivery'], ['other', 'Other costs'], ['ad', 'Advertise'], ['loan', 'Loan'], ['personal', 'Personal use'], ['total_exp', 'Total exp'], ['profit', 'Profit']]
const r2 = n => Math.round(num(n) * 100) / 100
const snapMoney = n => num(n) === 0 ? '—' : num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dayText = d => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''

function SavedSnapshots({ months }) {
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
    const today = new Date().toISOString().slice(0, 10)
    const title = window.prompt('Name this snapshot', `Month by month, as of ${dayText(today)}`)
    if (!title) return
    setBusy(true); setErr('')
    const rows = months.map(r => ({ month: r.m, label: monthLabel(r.m), orders: r.orderCount, revenue: r2(r.revenue), cos: r2(r.cos), other: r2(r.other), ad: r2(r.ad), loan: r2(r.loan), personal: r2(r.personal), total_exp: r2(r.totalExp), profit: r2(r.profit) }))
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
                <div style={{ fontWeight: 800, color: T.profit >= 0 ? '#1D9E75' : '#E24B4A' }}>{money(T.profit)}</div>
              </div>
              <button title="Delete snapshot" onClick={e => { e.stopPropagation(); remove(s) }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#bbb', padding: 4 }}><Trash2 size={15} /></button>
            </div>
            {isOpen && (
              <div className="bs-scroll" style={{ padding: '0 8px 8px' }}>
                <table className="bs" style={{ minWidth: 900 }}>
                  <thead><tr><th>Month</th>{SNAP_COLS.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead>
                  <tbody>{rows.map((r, i) => (
                    <tr key={r.month || i}><td>{r.label || monthLabel(r.month)}</td>{SNAP_COLS.map(([k]) => (
                      <td key={k} className={k === 'profit' ? (num(r.profit) >= 0 ? 'pos' : 'neg') : undefined}>{k === 'orders' ? num(r[k]) : snapMoney(r[k])}</td>
                    ))}</tr>
                  ))}</tbody>
                  <tfoot><tr><td>Total</td>{SNAP_COLS.map(([k]) => (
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
// month), advertising by channel, cashflow, then inventory with quantities.
export function FinancialBusiness() {
  const data = useBusiness()
  const [opening, setOpen] = useState(getOpening)
  if (!data) return <Card style={{ marginTop: 20 }}><Spinner /></Card>
  const s = computeSummary(data, opening)
  const { months, T, channels, inventory: inv, closingBank } = s
  const saveOpen = v => { setOpen(v); setOpening(v) }
  const qty = n => num(n).toLocaleString('en-US')
  return (
    <div style={{ marginTop: 24 }}>
      <BsStyles />
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
        <Button variant="ghost" onClick={() => exportBusinessSummary(data, opening)} style={{ border: '1px solid #e0e0e0' }}><Download size={15} /> Download Excel</Button>
      </div>

      {/* Last Year Performance — month by month */}
      <Card style={{ marginBottom: 20 }}>
        <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 14px', display: 'flex', alignItems: 'center', gap: 8 }}><TrendingUp size={17} color="#FFA500" /> Performance, month by month</h3>
        <div className="bs-scroll">
          <table className="bs" style={{ minWidth: 900 }}>
            <thead><tr>
              <th>Month</th><th>Orders</th><th>Revenue</th><th>Cost of sales + delivery</th><th>Other costs</th><th>Advertise</th><th>Loan</th><th>Personal use</th><th>Total exp</th><th>Profit</th>
            </tr></thead>
            <tbody>
              {months.map(r => (
                <tr key={r.m}>
                  <td>{monthLabel(r.m)}</td><td>{r.orderCount}</td><td>{money(r.revenue)}</td><td>{money(r.cos)}</td>
                  <td>{money(r.other)}</td><td>{money(r.ad)}</td><td>{money(r.loan)}</td><td>{money(r.personal)}</td>
                  <td>{money(r.totalExp)}</td><td className={r.profit >= 0 ? 'pos' : 'neg'}>{money(r.profit)}</td>
                </tr>
              ))}
              {months.length === 0 && <tr><td colSpan={10} style={{ textAlign: 'center', color: '#aaa', padding: 24 }}>No orders or expenses yet.</td></tr>}
            </tbody>
            {months.length > 0 && <tfoot><tr>
              <td>Total</td><td>{T.orderCount}</td><td>{money(T.revenue)}</td><td>{money(T.cos)}</td>
              <td>{money(T.other)}</td><td>{money(T.ad)}</td><td>{money(T.loan)}</td><td>{money(T.personal)}</td>
              <td>{money(T.totalExp)}</td><td className={T.profit >= 0 ? 'pos' : 'neg'}>{money(T.profit)}</td>
            </tr></tfoot>}
          </table>
        </div>
      </Card>

      <SavedSnapshots months={months} />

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
                  <tr key={ch.channel}><td>{ch.channel}</td><td>{ch.orders}</td><td style={{ color: '#ccc' }}>—</td><td>{money(ch.revenue)}</td></tr>
                ))}
                {channels.length === 0 && <tr><td colSpan={4} style={{ textAlign: 'center', color: '#aaa', padding: 20 }}>No orders yet.</td></tr>}
              </tbody>
              <tfoot><tr><td>Total</td><td>{T.orderCount}</td><td>{money(T.ad)}</td><td>{money(T.revenue)}</td></tr></tfoot>
            </table>
          </div>
        </Card>

        {/* Cashflow */}
        <Card>
          <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 14px', display: 'flex', alignItems: 'center', gap: 8 }}><Wallet size={17} color="#FFA500" /> Cashflow</h3>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '9px 0', borderBottom: '1px solid #f2f2f2' }}>
            <span style={{ color: '#667' }}>Opening balance at bank</span>
            <input type="number" value={opening} onChange={e => saveOpen(parseFloat(e.target.value) || 0)} style={{ width: 130, textAlign: 'right', padding: '6px 10px', border: '1px solid #e0e0e0', borderRadius: 8, fontSize: 13, fontFamily: 'inherit' }} />
          </div>
          <Row label="Total revenue (cash in)" value={money(T.revenue)} color="#1D9E75" />
          <Row label="Total expenses (cash out)" value={'− ' + money(T.totalExp)} color="#E24B4A" />
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0 2px', marginTop: 6, borderTop: '2px solid #eee', fontWeight: 800, fontSize: 16 }}>
            <span>Closing balance at bank</span><span style={{ color: closingBank >= 0 ? '#2f6fc0' : '#E24B4A' }}>{money(closingBank)}</span>
          </div>
          <p style={{ fontSize: 11.5, color: '#aaa', marginTop: 10 }}>Set your bank opening balance above; it's saved on this device.</p>
        </Card>

        {/* Inventory with quantities */}
        <Card>
          <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 14px', display: 'flex', alignItems: 'center', gap: 8 }}><Boxes size={17} color="#FFA500" /> Inventory</h3>
          <div className="bs-scroll">
            <table className="bs" style={{ minWidth: 0 }}>
              <thead><tr><th>&nbsp;</th><th>Qty</th><th>Value</th></tr></thead>
              <tbody>
                <tr><td>Opening inventory value</td><td style={{ color: '#ccc' }}>—</td><td>{money(inv.openingInv)}</td></tr>
                <tr><td>Purchases during period</td><td>{qty(inv.purchasedQty)}</td><td>{money(inv.purchasesVal)}</td></tr>
                <tr><td>Cost of goods sold (sold qty)</td><td>{qty(inv.soldQty)}</td><td>{money(inv.cogsTotal)}</td></tr>
              </tbody>
              <tfoot><tr><td>Closing inventory value</td><td>{qty(inv.closingQty)}</td><td>{money(inv.closing)}</td></tr></tfoot>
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
