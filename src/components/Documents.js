import React, { useMemo, useState } from 'react'
import {
  FileText, Scale, TrendingUp, Table2, Landmark, ShoppingCart, Tag, Shapes, Users, Hourglass, Contact, Wallet, CalendarDays,
  BookOpen, Package, AlertTriangle, Truck, ClipboardList, HandCoins, Receipt, Search, Printer, Eye, Loader2,
} from 'lucide-react'
import { Modal, useToast, Toasts } from './UI'
import ReportPaper, { PAPER_CSS, PRINT_CSS } from './ReportPaper'
import { buildReport, periodName, periodShort } from '../lib/docs/reports'
import { saveReport, printElement, business, madeOn } from '../lib/docs/make'

// Every document the back office can make, in one place: look at it first, then
// save it as a PDF to read or send, an Excel file to work in, or a CSV for
// another program.

const GROUPS = [
  { title: 'Financial statements', sub: 'For the owner, the bank and the accountant', docs: [
    { id: 'income', title: 'Income Statement', desc: 'Sales, costs and profit, beside the period before', icon: FileText },
    { id: 'balance', title: 'Balance Sheet', desc: 'What the shop owns, owes and is worth', icon: Scale },
    { id: 'cashflow', title: 'Cash Flow Statement', desc: 'Money that really came in and went out', icon: TrendingUp },
    { id: 'summary', title: 'Business Summary', desc: 'Every month, stock, dollars and a forecast to fill in', icon: Table2, own: 'Excel', when: 'All time' },
    { id: 'mira', title: 'MIRA Schedule 2', desc: 'The official tax form, filled in. Check it and add your TIN before filing', icon: Landmark, own: 'PDF form' },
  ] },
  { title: 'Sales and customers', sub: 'What sold, who bought it and who still owes', docs: [
    { id: 'orders', title: 'Orders Report', desc: 'Every order line with its price, discount and status', icon: ShoppingCart },
    { id: 'salesByProduct', title: 'Sales by Product', desc: 'Units, revenue, cost, profit and margin', icon: Tag },
    { id: 'salesByCategory', title: 'Sales by Category', desc: 'The same, for each category', icon: Shapes },
    { id: 'salesByCustomer', title: 'Sales by Customer', desc: 'Orders, total spent and unpaid', icon: Users },
    { id: 'unpaid', title: 'Unpaid Invoices', desc: 'Who to remind, their phone and how long it has been', icon: Hourglass },
    { id: 'customers', title: 'Customer List', desc: 'Names, phone numbers and addresses', icon: Contact },
  ] },
  { title: 'Stock and suppliers', sub: 'What is on the shelf and what it cost', docs: [
    { id: 'stock', title: 'Inventory Valuation', desc: 'Each product’s stock at cost and at sell price', icon: Package },
    { id: 'lowStock', title: 'Low Stock and Reorder', desc: 'Products at or below their alert', icon: AlertTriangle },
    { id: 'purchases', title: 'Supplier Purchases', desc: 'Every line of the batch orders', icon: Truck },
    { id: 'prices', title: 'Price List', desc: 'Products in stock and their prices, ready to share', icon: ClipboardList },
  ] },
  { title: 'Costs and accounting', sub: 'Where the money went, for the books', docs: [
    { id: 'costs', title: 'Cost Detail Report', desc: 'Every cost with its category', icon: Wallet },
    { id: 'monthlyCosts', title: 'Monthly Cost Report', desc: 'Each category, month by month', icon: CalendarDays },
    { id: 'journal', title: 'General Journal', desc: 'Every sale, cost and purchase as debit and credit', icon: BookOpen },
  ] },
  { title: 'Loans', sub: 'Money the shop borrowed', docs: [
    { id: 'loans', title: 'Loan Statement', desc: 'Borrowed, paid and left on each loan', icon: HandCoins },
    { id: 'loanPayments', title: 'Loan Payments', desc: 'Every repayment, with its slips', icon: Receipt },
  ] },
]
const LEFT = ['Financial statements', 'Stock and suppliers', 'Loans']
const FORMATS = [['pdf', 'PDF', 'To read, print or send'], ['xlsx', 'Excel', 'To sort, filter and work in'], ['csv', 'CSV', 'Plain data for other programs']]
const NAMES = { pdf: 'PDF', xlsx: 'Excel file', csv: 'CSV file' }

/**
 * @param ctx      what buildReport needs
 * @param months   the months with records, newest first ('YYYY-MM')
 * @param setPeriod picks 'all', 'YYYY' or 'YYYY-MM'
 * @param onSummary, onMira  the two documents made elsewhere
 */
export default function Documents({ ctx, months, setPeriod, onSummary, onMira }) {
  const { period, today } = ctx
  const toast = useToast()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(null)
  const [busy, setBusy] = useState('')
  const reports = useMemo(() => Object.fromEntries(GROUPS.flatMap(g => g.docs).filter(d => !d.own).map(d => [d.id, buildReport(d.id, ctx)])), [ctx])

  const now = today.slice(0, 7)
  const last = (() => { const d = new Date(+now.slice(0, 4), +now.slice(5) - 2, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` })()
  const quick = [[now, 'This month'], [last, 'Last month'], [now.slice(0, 4), 'This year'], ['all', 'All time']]
  const years = [...new Set(months.map(m => m.slice(0, 4)))]
  const isQuick = quick.some(([k]) => k === period)

  async function run(key, name, work) {
    if (busy) return
    setBusy(key)
    try { await work(); toast.success(`${name} saved to your downloads`) }
    catch (e) { console.error(e); toast.error(`Could not make the ${name}. Check your internet and try again.`) }
    setBusy('')
  }
  const save = (doc, format) => run(`${doc.id}:${format}`, `${doc.title} ${NAMES[format]}`, () => saveReport(reports[doc.id], format))
  const saveOwn = doc => run(`${doc.id}:own`, doc.title, doc.id === 'mira' ? onMira : onSummary)
  const print = doc => {
    const w = printElement(<ReportPaper report={reports[doc.id]} biz={business()} made={madeOn()} />, doc.title, PRINT_CSS)
    if (!w) toast.error('The browser blocked the print window. Allow pop-ups for this site and try again.')
  }

  const q = query.trim().toLowerCase()
  const groups = GROUPS.map(g => ({ ...g, docs: g.docs.filter(d => !q || `${d.title} ${d.desc} ${g.title}`.toLowerCase().includes(q)) })).filter(g => g.docs.length)
  const shown = period === 'all' ? 'All time' : periodShort(period)
  const spin = <Loader2 size={14} className="dc-spin" />

  const files = doc => FORMATS.map(([f, label, tip]) => (
    <button key={f} type="button" title={tip} aria-label={`${doc.title}: save as ${label}`} disabled={reports[doc.id].empty || !!busy} onClick={() => save(doc, f)}>{busy === `${doc.id}:${f}` ? spin : label}</button>
  ))
  const row = doc => {
    const Icon = doc.icon, r = reports[doc.id]
    const body = <>
      <span className="dc-icon"><Icon size={19} /></span>
      <span className="dc-text">
        <b>{doc.title}</b>
        <span>{doc.desc}</span>
        <em>{r ? `${r.when === 'today' ? 'Today' : shown}: ${r.empty ? 'nothing to show' : String(r.brief).replace('MVR ', 'MVR\u00a0').replace('USD ', 'USD\u00a0')}` : doc.when || shown}</em>
      </span>
    </>
    return (
      <li key={doc.id} className="dc-row">
        {doc.own ? <div className="dc-main">{body}</div>
          : <button type="button" className="dc-main" disabled={r.empty} onClick={() => setOpen(doc)} aria-label={`Look at the ${doc.title}`}>{body}{!r.empty && <span className="dc-look"><Eye size={14} /> View</span>}</button>}
        <div className="dc-files">
          {doc.own ? <button type="button" className="one" disabled={!!busy} onClick={() => saveOwn(doc)} aria-label={`${doc.title}: save as ${doc.own}`}>{busy === `${doc.id}:own` ? spin : doc.own}</button> : files(doc)}
        </div>
      </li>
    )
  }
  const card = g => (
    <section key={g.title} className="dc-card" aria-label={g.title}>
      <h3>{g.title}</h3><p>{g.sub}</p>
      <ul>{g.docs.map(row)}</ul>
    </section>
  )

  return (
    <div className="dc">
      <style>{CSS + PAPER_CSS}</style>
      <div className="dc-bar">
        <div className="dc-period" role="group" aria-label="Period">
          {quick.map(([k, label]) => <button key={k} type="button" className={period === k ? 'on' : ''} aria-pressed={period === k} onClick={() => setPeriod(k)}>{label}</button>)}
          <select aria-label="Another month or year" className={isQuick ? '' : 'on'} value={isQuick ? '' : period} onChange={e => e.target.value && setPeriod(e.target.value)}>
            <option value="">Another month or year</option>
            <optgroup label="Years">{years.map(y => <option key={y} value={y}>{y}</option>)}</optgroup>
            <optgroup label="Months">{months.map(m => <option key={m} value={m}>{periodName(m)}</option>)}</optgroup>
          </select>
        </div>
        <label className="dc-search"><Search size={15} /><input type="search" placeholder="Find a document" aria-label="Find a document" value={query} onChange={e => setQuery(e.target.value)} /></label>
      </div>

      {!groups.length && <div className="dc-card dc-none">No document matches “{query}”.</div>}
      <div className={`dc-cols${q ? ' found' : ''}`}>
        {q ? groups.map(card) : <><div>{groups.filter(g => LEFT.includes(g.title)).map(card)}</div><div>{groups.filter(g => !LEFT.includes(g.title)).map(card)}</div></>}
      </div>

      {open && (
        <Modal title={open.title} subtitle={reports[open.id].dated} onClose={() => setOpen(null)} width={1080} stickyHead tint footer={(
          <div className="dc-foot">
            <button type="button" className="dc-btn" onClick={() => print(open)}><Printer size={15} /> Print</button>
            <span />
            <button type="button" className="dc-btn" disabled={!!busy} onClick={() => save(open, 'csv')}>{busy === `${open.id}:csv` && spin} CSV</button>
            <button type="button" className="dc-btn" disabled={!!busy} onClick={() => save(open, 'xlsx')}>{busy === `${open.id}:xlsx` && spin} Excel</button>
            <button type="button" className="dc-btn main" disabled={!!busy} onClick={() => save(open, 'pdf')}>{busy === `${open.id}:pdf` && spin} Save PDF</button>
          </div>
        )}>
          <div className="dc-paper"><ReportPaper report={reports[open.id]} biz={business()} made={madeOn()} limit={100} /></div>
        </Modal>
      )}
      <Toasts toasts={toast.toasts} />
    </div>
  )
}

const CSS = `
  .dc { color:#0d1b2a; }
  .dc-bar { display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; margin-bottom:16px; }
  .dc-period { display:flex; flex-wrap:wrap; gap:4px; background:#efece4; border-radius:14px; padding:4px; }
  .dc-period button, .dc-period select { border:0; background:transparent; font:inherit; font-size:13px; font-weight:600; color:#5a5348; min-height:38px; padding:0 14px; border-radius:11px; cursor:pointer; }
  .dc-period select { padding-right:8px; max-width:210px; }
  .dc-period .on { background:#fff; color:#0d1b2a; box-shadow:0 1px 4px rgba(13,27,42,.14); }
  .dc-search { display:flex; align-items:center; gap:8px; background:#fff; border:1px solid #dcd6c9; border-radius:12px; padding:0 13px; min-height:44px; flex:0 1 270px; color:#6b6457; }
  .dc-search input { border:0; outline:0; background:none; font:inherit; font-size:13.5px; color:#0d1b2a; width:100%; min-width:0; } .dc .dc-search input:focus { outline:0 !important; box-shadow:none !important; }
  .dc-search:focus-within { border-color:#FFA500; box-shadow:0 0 0 3px rgba(255,165,0,.18); }
  .dc-cols > div, .dc-cols.found { display:grid; gap:16px; align-content:start; min-width:0; } .dc-cols { display:grid; gap:16px; grid-template-columns:minmax(0,1fr); }
  .dc-card { background:#fff; border:1px solid #ebe6dc; border-radius:20px; padding:20px 22px 8px; min-width:0; }
  .dc-card h3 { margin:0; font-size:16px; font-weight:700; letter-spacing:-.2px; } .dc-card > p { margin:2px 0 8px; font-size:12.5px; color:#6b6457; }
  .dc-none { padding:26px; text-align:center; font-size:13.5px; color:#6b6457; }
  .dc-card ul { list-style:none; margin:0; padding:0; }
  .dc-row { display:flex; align-items:center; gap:12px; border-top:1px solid #f1ede5; padding:6px 0; }
  .dc-main { flex:1; min-width:0; display:flex; align-items:center; gap:13px; text-align:left; border:0; background:none; font:inherit; color:inherit; padding:8px; margin-left:-8px; border-radius:12px; position:relative; }
  button.dc-main:not(:disabled) { cursor:pointer; } button.dc-main:not(:disabled):hover { background:#faf8f4; }
  .dc-icon { flex:0 0 40px; height:40px; border-radius:12px; background:#fff0d2; color:#8a5200; display:flex; align-items:center; justify-content:center; }
  .dc-text { min-width:0; display:block; flex:1; } .dc-text b { display:block; font-size:14px; font-weight:600; } .dc-text span { display:block; font-size:12.5px; color:#6b6457; line-height:1.4; }
  .dc-text em { display:block; font-style:normal; font-size:12px; color:#0d1b2a; margin-top:2px; font-variant-numeric:tabular-nums; }
  .dc-look { display:flex; align-items:center; gap:5px; font-size:12.5px; font-weight:600; color:#0d1b2a; opacity:0; transition:opacity .15s; } .dc-main:hover .dc-look, .dc-main:focus-visible .dc-look { opacity:1; }
  .dc-files { display:flex; flex:0 0 auto; border:1px solid #dcd6c9; border-radius:11px; overflow:hidden; background:#fff; }
  .dc-files button { border:0; border-left:1px solid #ebe6dc; background:#fff; font:inherit; font-size:12.5px; font-weight:600; color:#0d1b2a; min-height:38px; min-width:52px; padding:0 11px; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; }
  .dc-files button:first-child { border-left:0; } .dc-files button:hover:not(:disabled) { background:#FFA500; } .dc-files .one { min-width:158px; }
  .dc button:focus-visible, .dc select:focus-visible, .dc-foot button:focus-visible { outline:2px solid #0d1b2a; outline-offset:-2px; }
  .dc button:disabled { cursor:default; } .dc-files button:disabled { color:#a59d8f; } .dc-row:has(.dc-main:disabled) .dc-icon { background:#f3f0ea; color:#8d8576; }
  .dc-spin { animation:spin .8s linear infinite; }
  .dc-paper { background:#fff; border-radius:6px; padding:30px 34px; box-shadow:0 2px 14px rgba(13,27,42,.1); }
  .dc-foot { display:flex; gap:10px; align-items:center; flex-wrap:wrap; } .dc-foot > span { flex:1; }
  .dc-btn { display:inline-flex; align-items:center; justify-content:center; gap:7px; min-height:44px; padding:0 20px; border-radius:12px; border:1px solid #dcd6c9; background:#fff; font:inherit; font-size:14px; font-weight:600; color:#0d1b2a; cursor:pointer; }
  .dc-btn:hover { background:#faf8f4; } .dc-btn.main { background:#FFA500; border-color:#FFA500; } .dc-btn.main:hover { background:#f59b00; } .dc-btn:disabled { opacity:.6; }
  @media (min-width:1240px){ .dc-cols:not(.found) { grid-template-columns:repeat(2,minmax(0,1fr)); } }
  @media (max-width:640px){
    .dc-period { width:100%; } .dc-period button { flex:1 1 40%; min-height:42px; } .dc-period select { flex:1 1 100%; max-width:none; min-height:42px; } .dc-search { flex:1 1 100%; }
    .dc-card { padding:16px 14px 6px; } .dc-row { flex-direction:column; align-items:stretch; gap:4px; padding:8px 0 12px; } .dc-main { margin:0; padding:6px 2px; }
    .dc-files button { flex:1; min-height:44px; } .dc-paper { padding:16px 12px; } .dc-foot > span { display:none; } .dc-btn { flex:1 1 40%; padding:0 12px; }
  }
`
