// Audit Pack — a year's financial statements, ready for the auditor.
//
// The statements are cut off at 31 December and set out the way year-end
// accounts usually are (statement of financial position, comprehensive income,
// changes in equity, cash flows, notes), with last year alongside. The PDF is
// the set of statements; the Excel file holds the schedules behind each figure
// — every sale, what customers and suppliers owed, the stock listing, costs,
// loans and money in and out.
//
// It is management's own set, marked unaudited. The auditor's report is the
// auditor's to write and sign, so the pack leaves room for it and never writes
// one. All of the maths is in src/lib/auditPack.js.

import React, { useEffect, useMemo, useState } from 'react'
import * as XLSX from 'xlsx'
import { FileDown, Download, AlertTriangle, CheckCircle2, RefreshCw, Pencil, ChevronRight, Info, FileText, Table2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { PageHeader, Spinner, Modal, Button, useToast, Toasts } from '../components/UI'
import { getSettings } from '../lib/settings'
import { localToday } from '../lib/dates'
import { getLock } from '../lib/periodLock'
import { readLocalSettled } from '../lib/reconStore'
import { netOf } from '../lib/money'
import { CASH_LINES } from '../lib/statements'
import {
  buildAuditPack, salesSchedule, receivablesSchedule, suppliersSchedule, costsSchedule, movementsSchedule,
} from '../lib/auditPack'
import { auditPackPdf, auditNotes, amount, longDate } from '../lib/auditPackPdf'

const INFO_KEY = 'audit_pack_info'
const NAVY = '#0d1b2a'
const ORANGE = '#FFA500'
const TABS = [
  { key: 'position', label: 'Financial position' },
  { key: 'income', label: 'Income' },
  { key: 'equity', label: 'Changes in equity' },
  { key: 'cash', label: 'Cash flows' },
]
const go = page => window.dispatchEvent(new CustomEvent('bnj-navigate', { detail: page }))

function defaultInfo() {
  const s = getSettings()
  return { businessName: s.businessName || '', owner: '', title: 'Proprietor', regNo: '', tin: s.tin || '', address: s.address || '', auditor: '' }
}
function cleanInfo(v) {
  const d = defaultInfo()
  const o = v && typeof v === 'object' ? v : {}
  const out = {}
  Object.keys(d).forEach(k => { out[k] = String(o[k] ?? d[k] ?? '').slice(0, 200) })
  return out
}

// Also a tab of Financial Reports, which passes `onChecklist`: that page is then
// already open, so what is fixed there is a tab away rather than a page away.
export default function AuditPack({ onChecklist }) {
  const today = useMemo(() => localToday(), [])
  const [data, setData] = useState(null)
  const [suppliers, setSuppliers] = useState([])
  const [lock, setLock] = useState({})
  const [info, setInfo] = useState(defaultInfo)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [year, setYear] = useState(null)
  const [tab, setTab] = useState('position')
  const [editInfo, setEditInfo] = useState(null)
  const [saving, setSaving] = useState(false)
  const [making, setMaking] = useState(false)
  const toast = useToast()

  useEffect(() => { load() }, [])
  async function load() {
    setLoading(true); setLoadError('')
    const [o, p, e, po, s, l, lp, sp, cm, rc, st, ac, am, inf, um] = await Promise.all([
      supabase.from('orders').select('*').order('order_date'),
      supabase.from('products').select('id, name, category, sku, cost_price, sell_price, stock_qty, discontinued, created_at'),
      supabase.from('expenses').select('*').order('expense_date'),
      supabase.from('purchase_orders').select('*'),
      supabase.from('suppliers').select('id, name'),
      supabase.from('loans').select('*'),
      supabase.from('loan_payments').select('*'),
      supabase.from('supplier_payments').select('*'),
      supabase.from('cash_movements').select('*'),
      supabase.from('reconciliations').select('id, account, period_end, closing_balance, cleared, created_at'),
      supabase.from('settled_entries').select('book_id'),
      supabase.from('ad_campaigns').select('*'),
      supabase.from('ad_campaign_months').select('*'),
      supabase.from('app_settings').select('value').eq('key', INFO_KEY).maybeSingle(),
      supabase.from('usd_movements').select('*'),
    ])
    const err = o.error || p.error || e.error
    if (err) setLoadError(err.message || 'Could not load the books')
    setData({
      orders: o.data || [], products: p.data || [], expenses: e.data || [], purchaseOrders: po.data || [],
      loans: l.data || [], loanPays: lp.data || [], supplierPayments: sp.data || [], cashMoves: cm.data || [], usdMoves: um.data || [],
      reconciliations: rc.data || [],
      settledIds: [...new Set([...(st.data || []).map(r => r.book_id), ...Object.keys(readLocalSettled())])],
      campaigns: ac.data || [], campaignMonths: am.data || [],
    })
    setSuppliers(s.data || [])
    setInfo(cleanInfo(inf.error ? null : inf.data?.value))
    getLock({ force: true }).then(x => setLock(x || {})).catch(() => {})
    setLoading(false)
  }

  // Years with records, newest first; the last finished one to start with
  const years = useMemo(() => {
    if (!data) return []
    const first = [...data.orders.map(o => o.order_date), ...data.expenses.map(e => e.expense_date)]
      .map(d => String(d || '').slice(0, 4)).filter(y => /^\d{4}$/.test(y)).sort()[0]
    const last = +today.slice(0, 4)
    const from = first ? Math.min(+first, last) : last
    const out = []
    for (let y = last; y >= from; y--) out.push(y)
    return out
  }, [data, today])
  useEffect(() => {
    if (year != null || !years.length) return
    const finished = years.find(y => y < +today.slice(0, 4))
    setYear(finished ?? years[0])
  }, [years, year, today])

  const pack = useMemo(() => (data && year ? buildAuditPack(data, year, today, lock) : null), [data, year, today, lock])
  const notes = useMemo(() => (pack ? auditNotes(pack, info) : []), [pack, info])

  // ── Downloads ──────────────────────────────────────────────────────────────
  async function downloadPdf() {
    if (!pack) return
    setMaking(true)
    try {
      const { jsPDF } = await import('jspdf')
      const doc = auditPackPdf(jsPDF, pack, info, notes)
      doc.save(`financial-statements-${pack.year}${pack.complete ? '' : '-to-date'}.pdf`)
      toast.success('PDF downloaded')
    } catch (e) {
      toast.error('Could not make the PDF: ' + (e.message || 'try again'))
    }
    setMaking(false)
  }
  function downloadExcel() {
    try {
      exportExcel(pack, data, suppliers, info)
      toast.success('Excel schedules downloaded')
    } catch (e) {
      toast.error('Could not make the Excel file: ' + e.message)
    }
  }
  async function saveInfo() {
    const clean = cleanInfo(editInfo)
    setSaving(true)
    const { error } = await supabase.from('app_settings').upsert({ key: INFO_KEY, value: clean, updated_at: new Date().toISOString() })
    setSaving(false)
    if (error) { toast.error('Could not save: ' + (error.message || 'try again')); return }
    setInfo(clean); setEditInfo(null)
    toast.success('Business details saved')
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  const subtitle = 'Year-end financial statements and the schedules behind them, ready for your auditor.'
  const header = action => onChecklist
    ? (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: NAVY }}>Audit Pack</h2>
          <div style={{ fontSize: 12.5, color: '#6b6458', marginTop: 2 }}>{subtitle}</div>
        </div>
        {action}
      </div>
    )
    : <PageHeader title="Audit Pack" subtitle={subtitle} action={action} />
  if (loading || !pack) return <div>{header()}<Spinner /></div>

  const c = pack.cur, p = pack.prev
  const y1 = String(pack.year), y0 = p ? String(pack.year - 1) : null
  const open = pack.checks.filter(x => !x.ok)
  const lineOf = (lines, label) => lines.find(l => l.label === label) || {}
  const tiles = [
    { label: 'Revenue', l: lineOf(pack.income, 'Revenue') },
    { label: 'Profit for the year', l: lineOf(pack.income, 'PROFIT FOR THE YEAR') },
    { label: 'Total assets', l: lineOf(pack.position, 'TOTAL ASSETS') },
    { label: 'Total equity', l: lineOf(pack.position, 'Total equity') },
  ]

  return (
    <div className="ap">
      <style>{CSS}</style>
      <Toasts toasts={toast.toasts} />
      {header(
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="ghost" onClick={downloadExcel}><Download size={14} /> Excel schedules</Button>
            <Button onClick={downloadPdf} disabled={making}><FileDown size={14} /> {making ? 'Making PDF…' : 'Download PDF'}</Button>
          </div>
      )}

      {loadError && (
        <div className="ap-alert" role="alert">
          <AlertTriangle size={16} />
          <div style={{ flex: 1 }}>Some records could not be loaded, so the figures may be off: {loadError}</div>
          <Button size="sm" variant="ghost" onClick={load}><RefreshCw size={13} /> Try again</Button>
        </div>
      )}

      <section className="ap-bar" aria-label="Which year">
        <label className="ap-year">
          <span>Year</span>
          <select value={year} onChange={e => setYear(Number(e.target.value))}>
            {years.map(y => <option key={y} value={y}>{y}{String(y) === today.slice(0, 4) ? ' (to date)' : ''}</option>)}
          </select>
        </label>
        <div className="ap-bar-text">
          {pack.complete
            ? <>Year ended <b>31 December {y1}</b>{y0 ? <>, with {y0} alongside</> : ' — the first year on record'}.</>
            : <><b>{y1} isn’t over</b>: the figures run to {longDate(pack.asAt)}. Make the final pack after 31 December.</>}
        </div>
        <span className="ap-stamp">Prepared by management · unaudited</span>
      </section>

      <section className="ap-tiles" aria-label="The year in brief">
        {tiles.map(t => (
          <div key={t.label} className="ap-tile">
            <div className="ap-tile-label">{t.label}</div>
            <div className="ap-tile-value">MVR {amount(t.l.cur)}</div>
            {y0 && <div className="ap-tile-sub">{y0}: MVR {amount(t.l.prev)}</div>}
          </div>
        ))}
      </section>

      <div className="ap-grid">
        <section className="ap-card" aria-label="Statements">
          <div className="ap-tabs" role="tablist">
            {TABS.map(t => (
              <button key={t.key} role="tab" aria-selected={tab === t.key} className={tab === t.key ? 'on' : ''} onClick={() => setTab(t.key)}>{t.label}</button>
            ))}
          </div>
          <div className="ap-statement">
            <div className="ap-st-title">
              {tab === 'position' ? 'Statement of financial position' : tab === 'income' ? 'Statement of comprehensive income' : tab === 'equity' ? 'Statement of changes in equity' : 'Statement of cash flows'}
            </div>
            <div className="ap-st-sub">
              {tab === 'position' ? `as at ${pack.complete ? `31 December ${y1}` : longDate(pack.asAt)}` : pack.complete ? `for the year ended 31 December ${y1}` : `1 January to ${longDate(pack.asAt)}`} · MVR
            </div>
            {tab === 'equity'
              ? <EquityTable rows={pack.equity} />
              : <StatementTable lines={pack[tab]} y1={y1} y0={y0} />}
          </div>
        </section>

        <aside className="ap-side">
          <section className="ap-card">
            <div className="ap-h3">Before you send it</div>
            <div className="ap-sub">{open.length ? `${open.length} thing${open.length === 1 ? '' : 's'} to look at` : 'Everything checks out.'}</div>
            <ul className="ap-checks">
              {pack.checks.map(x => (
                <li key={x.title} className={x.ok ? 'ok' : 'todo'}>
                  {x.ok ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
                  <div>
                    <div className="ap-check-title">{x.title}</div>
                    <div className="ap-check-detail">{x.detail}</div>
                    {!x.ok && x.page && <button className="ap-link" onClick={() => (onChecklist && x.page === 'profit-loss' ? onChecklist() : go(x.page))}>Open <ChevronRight size={12} /></button>}
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section className="ap-card">
            <div className="ap-head">
              <div className="ap-h3">On the cover</div>
              <button className="ap-link" onClick={() => setEditInfo({ ...info })}><Pencil size={12} /> Edit</button>
            </div>
            <dl className="ap-info">
              <dt>Business</dt><dd>{info.businessName || '—'}</dd>
              <dt>Proprietor</dt><dd>{info.owner || <span className="ap-missing">Add the owner’s name</span>}</dd>
              <dt>Registration</dt><dd>{info.regNo || <span className="ap-missing">Add it</span>}</dd>
              <dt>TIN</dt><dd>{info.tin || <span className="ap-missing">Add it</span>}</dd>
              <dt>Address</dt><dd>{info.address || '—'}</dd>
              <dt>Auditor</dt><dd>{info.auditor || '—'}</dd>
            </dl>
          </section>

          <section className="ap-card">
            <div className="ap-h3">What’s in the pack</div>
            <div className="ap-files">
              <div><FileText size={15} /><div><b>PDF — the financial statements.</b> Cover, management’s approval page to sign, the four statements with {y0 ? 'last year alongside' : 'this year'}, and {notes.length} notes.</div></div>
              <div><Table2 size={15} /><div><b>Excel — the schedules.</b> Every sale in {y1}, customers and suppliers owing at the year end, the stock listing, costs, loans, and money in and out.</div></div>
            </div>
            <div className="ap-note">
              <Info size={14} />
              <div>The <b>independent auditor’s report</b> isn’t in the pack: it is the auditor’s own opinion, which they write and sign after checking these figures. The approval page leaves a place for it.</div>
            </div>
          </section>
        </aside>
      </div>

      {editInfo && (
        <Modal title="Business details for the cover" subtitle="Saved for everyone." onClose={() => setEditInfo(null)} width={560}>
          <div className="ap-form">
            {[
              ['businessName', 'Business name'], ['owner', 'Proprietor (owner’s full name)'], ['title', 'Signs as'],
              ['regNo', 'Registration number'], ['tin', 'Taxpayer number (TIN)'], ['address', 'Address'], ['auditor', 'Auditor (firm name)'],
            ].map(([k, label]) => (
              <label key={k} className="ap-field">
                <span>{label}</span>
                <input value={editInfo[k] || ''} maxLength={200} onChange={e => setEditInfo(v => ({ ...v, [k]: e.target.value }))} />
              </label>
            ))}
            <div className="ap-form-foot">
              <Button variant="ghost" onClick={() => setEditInfo(null)}>Cancel</Button>
              <Button onClick={saveInfo} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

function StatementTable({ lines, y1, y0 }) {
  return (
    <div className="ap-table-wrap">
      <table className="ap-table">
        <thead>
          <tr><th></th><th className="note">Note</th><th className="num">{y1}</th>{y0 && <th className="num prev">{y0}</th>}</tr>
        </thead>
        <tbody>
          {lines.map((l, i) => {
            if (l.kind === 'gap') return <tr key={i} className="gap"><td colSpan={4} /></tr>
            if (l.kind === 'head' || l.kind === 'head2') return <tr key={i} className={l.kind}><td colSpan={4}>{l.label}</td></tr>
            return (
              <tr key={i} className={l.kind}>
                <td>{l.label}</td>
                <td className="note">{l.note}</td>
                <td className="num">{amount(l.cur)}</td>
                {y0 && <td className="num prev">{amount(l.prev)}</td>}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function EquityTable({ rows }) {
  return (
    <div className="ap-table-wrap">
      <table className="ap-table eq">
        <thead>
          <tr><th></th><th className="num">Owner’s capital</th><th className="num">Accumulated profit</th><th className="num">Drawings</th><th className="num">Total</th></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={r.kind}>
              <td>{r.label}</td>
              <td className="num">{amount(r.capital)}</td>
              <td className="num">{amount(r.profit)}</td>
              <td className="num">{amount(r.drawings)}</td>
              <td className="num">{amount(r.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ── Excel: the schedules ─────────────────────────────────────────────────────
function exportExcel(pack, data, suppliers, info) {
  const wb = XLSX.utils.book_new()
  const r2 = n => Math.round((Number(n) || 0) * 100) / 100
  const y1 = String(pack.year), y0 = pack.prev ? String(pack.year - 1) : null
  const sheet = (rows, name, empty) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ '': empty }]), name)

  // The statements, as figures
  const aoa = [[info.businessName || ''], [`Financial statements ${pack.complete ? `for the year ended 31 December ${y1}` : `1 January to ${pack.asAt}`} — prepared by management, unaudited`], []]
  const block = (title, lines) => {
    aoa.push([title.toUpperCase()], ['', 'Note', y1, ...(y0 ? [y0] : [])])
    lines.forEach(l => {
      if (l.kind === 'gap') aoa.push([])
      else if (l.kind === 'head' || l.kind === 'head2') aoa.push([l.label])
      else aoa.push([l.label, l.note, r2(l.cur), ...(y0 ? [l.prev == null ? '' : r2(l.prev)] : [])])
    })
    aoa.push([])
  }
  block('Statement of financial position', pack.position)
  block('Statement of comprehensive income', pack.income)
  aoa.push(['STATEMENT OF CHANGES IN EQUITY'], ['', "Owner's capital", 'Accumulated profit', 'Drawings', 'Total'])
  pack.equity.forEach(r => aoa.push([r.label, r2(r.capital), r2(r.profit), r2(r.drawings), r2(r.total)]))
  aoa.push([])
  block('Statement of cash flows', pack.cash)
  const ws = XLSX.utils.aoa_to_sheet(aoa)
  ws['!cols'] = [{ wch: 58 }, { wch: 14 }, { wch: 16 }, { wch: 16 }, { wch: 14 }]
  XLSX.utils.book_append_sheet(wb, ws, 'Statements')

  sheet(pack.checks.map(c => ({ Check: c.title, Status: c.ok ? 'OK' : 'To look at', Detail: c.detail })), 'Checks', '')

  sheet(salesSchedule(pack).map(o => ({
    Date: o.order_date, Invoice: o.invoice_number || '', Customer: o.customer_name || '', Item: o.product_name || '',
    Qty: Number(o.qty) || 0, 'Unit price': r2(o.unit_price), Discount: r2(o.discount), 'Net (MVR)': r2(netOf(o)),
    Status: o.status, Payment: o.payment_status || '', 'Paid on': String(o.paid_at || '').slice(0, 10), Method: o.payment_method || '',
    Returned: o.status === 'cancelled' ? 'Yes' : '',
  })), `Sales ${y1}`, 'No sales')

  sheet(receivablesSchedule(pack).map(o => ({
    Date: o.order_date, Invoice: o.invoice_number || '', Customer: o.customer_name || '', Item: o.product_name || '', 'Owed (MVR)': r2(netOf(o)),
  })), 'Receivables', 'Nothing owed by customers at the year end')

  sheet(pack.cur.pos.data.stock.filter(s => s.qty > 0 || s.short > 0).map(s => ({
    Toy: s.name, SKU: s.sku, Category: s.category, 'Stock today': s.now, 'Sent out since': s.soldAfter, 'Received since': s.receivedAfter,
    'At year end': s.qty, 'Unit cost': r2(s.cost), 'Value (MVR)': r2(s.value), Note: s.short ? `Worked back to ${-s.short}; counted as nil` : '',
  })), 'Inventory', 'No stock at the year end')

  sheet(suppliersSchedule(pack, suppliers).map(g => ({
    Batch: g.batch, Supplier: g.supplier, Ordered: g.ordered, Status: g.status, 'Value (MVR)': r2(g.value), Paid: r2(g.paid), Owed: r2(g.owed), 'Paid ahead': r2(g.ahead),
  })), 'Suppliers', 'Nothing owed to or paid ahead to suppliers')

  sheet(costsSchedule(pack).map(e => ({
    Date: e.expense_date, Category: e.category || '', Description: e.description || '', 'Amount (MVR)': r2(e.amount), 'Paid from': e.paid_from || 'bank',
  })), `Costs ${y1}`, 'No costs')

  sheet(pack.cur.pos.sheet.detail.loanRows.map(l => ({
    Lender: l.lender, 'Owed (MVR)': r2(l.owed), 'Due within a year': r2(l.dueInYear), 'Due after a year': r2(l.owed - l.dueInYear),
  })), 'Loans', 'No loans at the year end')

  const label = k => CASH_LINES[k]?.label || (k === 'transfer' ? 'Cash carried to the bank' : k)
  sheet(movementsSchedule(pack, data).map(m => ({
    Date: m.date, Where: m.where === 'bank' ? 'Bank' : 'Cash drawer', Line: label(m.line), 'Amount (MVR)': r2(m.amount), Reference: m.id,
  })), 'Money in and out', 'No money moved')

  XLSX.writeFile(wb, `audit-schedules-${pack.year}${pack.complete ? '' : '-to-date'}.xlsx`)
}

const CSS = `
  .ap { --navy: ${NAVY}; }
  .ap-alert { display: flex; align-items: center; gap: 10px; background: #fdecec; border: 1px solid #f5b5b5; color: #8e1c1c; border-radius: 10px; padding: 10px 14px; font-size: 13px; margin-bottom: 14px; }
  .ap-link { border: none; background: none; color: #1D4ED8; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; padding: 3px 0; }
  .ap-link:hover { text-decoration: underline; }

  .ap-bar { display: flex; align-items: center; gap: 10px 16px; flex-wrap: wrap; background: radial-gradient(120% 140% at 100% 0%, #16304a 0%, ${NAVY} 55%); color: #c9d5e1; border-radius: 14px; padding: 14px 18px; margin-bottom: 14px; font-size: 13px; position: relative; overflow: hidden; }
  .ap-bar::before { content: ''; position: absolute; left: 0; right: 0; top: 0; height: 3px; background: repeating-linear-gradient(90deg, ${ORANGE} 0 18px, #fff 18px 36px); opacity: .9; }
  .ap-bar b { color: #fff; }
  .ap-year { display: inline-flex; align-items: center; gap: 8px; }
  .ap-year span { font-size: 10.5px; font-weight: 700; color: #8fa3b8; text-transform: uppercase; letter-spacing: .8px; }
  .ap-year select { border: 1px solid #1d3349; background: rgba(255,255,255,.08); color: #fff; border-radius: 9px; padding: 7px 10px; font: inherit; font-size: 14px; font-weight: 700; min-height: 36px; }
  .ap-year select option { color: ${NAVY}; background: #fff; }
  .ap-bar-text { flex: 1; min-width: 220px; }
  .ap-stamp { font-size: 11px; font-weight: 700; color: ${ORANGE}; border: 1px solid rgba(255,165,0,.5); border-radius: 99px; padding: 4px 10px; white-space: nowrap; }

  .ap-tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-bottom: 14px; }
  .ap-tile { background: #fff; border: 1px solid #eceff3; border-radius: 14px; padding: 13px 15px; min-width: 0; }
  .ap-tile-label { font-size: 10.5px; color: #8a96a3; font-weight: 700; text-transform: uppercase; letter-spacing: .8px; }
  .ap-tile-value { font-size: 21px; font-weight: 700; color: var(--navy); letter-spacing: -.5px; margin-top: 5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
  .ap-tile-sub { font-size: 12px; color: #6b7785; margin-top: 3px; }

  .ap-grid { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 14px; align-items: start; }
  .ap-side { display: flex; flex-direction: column; gap: 14px; }
  .ap-card { background: #fff; border: 1px solid #eceff3; border-radius: 16px; padding: 16px 18px; min-width: 0; }
  .ap-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .ap-h3 { font-size: 15px; font-weight: 700; color: var(--navy); }
  .ap-sub { font-size: 12.5px; color: #6b7785; margin-top: 2px; }

  .ap-tabs { display: flex; gap: 2px; border-bottom: 1px solid #e6eaef; margin: -4px -4px 14px; overflow-x: auto; }
  .ap-tabs button { flex: 0 0 auto; border: none; background: none; font: inherit; font-size: 13px; font-weight: 600; color: #6b7785; padding: 9px 12px; cursor: pointer; border-bottom: 2px solid transparent; margin-bottom: -1px; white-space: nowrap; }
  .ap-tabs button.on { color: var(--navy); border-bottom-color: ${ORANGE}; }
  .ap-st-title { font-size: 14px; font-weight: 800; color: var(--navy); text-transform: uppercase; letter-spacing: .3px; }
  .ap-st-sub { font-size: 12px; color: #8a96a3; margin: 2px 0 12px; }
  .ap-table-wrap { overflow-x: auto; }
  .ap-table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
  .ap-table th { font-size: 11px; font-weight: 700; color: #8a96a3; text-align: left; padding: 6px 8px; border-bottom: 1px solid #e6eaef; white-space: nowrap; }
  .ap-table td { padding: 5px 8px; color: #2b3a4a; }
  .ap-table .num { text-align: right; white-space: nowrap; width: 110px; }
  .ap-table.eq .num { width: auto; min-width: 90px; }
  .ap-table .note { text-align: center; color: #8a96a3; width: 50px; font-size: 12px; }
  .ap-table .prev { color: #6b7785; }
  .ap-table tr.line td:first-child { padding-left: 20px; }
  .ap-table tr.head td { font-weight: 800; color: var(--navy); padding-top: 12px; font-size: 12.5px; letter-spacing: .3px; }
  .ap-table tr.head2 td { font-weight: 700; color: #4a5a6b; padding-top: 8px; }
  .ap-table tr.bold td, .ap-table tr.sub td, .ap-table tr.grand td { font-weight: 700; color: var(--navy); }
  .ap-table tr.sub td.num { border-top: 1px solid #b9c3ce; }
  .ap-table tr.grand td.num { border-top: 1px solid ${NAVY}; border-bottom: 3px double ${NAVY}; }
  .ap-table tr.gap td { height: 8px; padding: 0; }

  .ap-checks { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
  .ap-checks li { display: flex; gap: 9px; align-items: flex-start; font-size: 12.5px; }
  .ap-checks li svg { flex-shrink: 0; margin-top: 2px; }
  .ap-checks li.ok svg { color: #15803D; }
  .ap-checks li.todo svg { color: #B45309; }
  .ap-check-title { font-weight: 700; color: var(--navy); }
  .ap-check-detail { color: #5b6b7c; margin-top: 1px; }

  .ap-info { display: grid; grid-template-columns: 90px minmax(0, 1fr); gap: 6px 10px; margin: 10px 0 0; font-size: 12.5px; }
  .ap-info dt { color: #8a96a3; }
  .ap-info dd { margin: 0; color: var(--navy); overflow-wrap: anywhere; }
  .ap-missing { color: #B45309; }
  .ap-files { display: flex; flex-direction: column; gap: 10px; margin-top: 10px; font-size: 12.5px; color: #3b4a5c; }
  .ap-files > div { display: flex; gap: 9px; }
  .ap-files svg { flex-shrink: 0; margin-top: 2px; color: #5b6b7c; }
  .ap-files b { color: var(--navy); }
  .ap-note { display: flex; gap: 8px; background: #F4F7FB; border: 1px solid #E3EAF3; color: #3b4a5c; border-radius: 10px; padding: 9px 11px; font-size: 12px; margin-top: 12px; }
  .ap-note svg { flex-shrink: 0; margin-top: 2px; }

  .ap-form { padding: 18px 28px 22px; display: flex; flex-direction: column; gap: 12px; }
  .ap-field { display: flex; flex-direction: column; gap: 5px; }
  .ap-field span { font-size: 11px; font-weight: 700; color: #6b7785; text-transform: uppercase; letter-spacing: .4px; }
  .ap-field input { border: 1px solid #dfe5ec; border-radius: 8px; padding: 9px 11px; font: inherit; font-size: 13.5px; color: var(--navy); }
  .ap-field input:focus { outline: 2px solid ${ORANGE}; outline-offset: 0; border-color: transparent; }
  .ap-form-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px; }

  @media (max-width: 1200px) {
    .ap-grid { grid-template-columns: minmax(0, 1fr); }
    .ap-side { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); }
  }
  @media (max-width: 760px) {
    .ap-tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .ap-card { padding: 14px 12px; }
    .ap-table { font-size: 12px; }
    .ap-table .num { width: 84px; }
    .ap-table .note { width: 34px; }
    .ap-table tr.line td:first-child { padding-left: 12px; }
    .ap-form { padding: 16px; }
  }
  @media (max-width: 480px) {
    .ap-table td, .ap-table th { padding-left: 4px; padding-right: 4px; }
    .ap-table .note { display: none; }
    .ap-tile-value { font-size: 17px; }
  }
`
