import React, { useEffect, useMemo, useRef, useState } from 'react'
import DateField from '../components/DateField'
import * as XLSX from 'xlsx'
import { supabase, missingTable } from '../lib/supabase'
import { loanInCash, payInCash } from '../lib/loans'
import { PageHeader, Card, Button, Spinner, useToast, Toasts, Modal } from '../components/UI'
import { Upload, CheckCircle, AlertTriangle, X, Plus, FileSpreadsheet, EyeOff, RefreshCw, Lock, History, Settings, Undo2 } from 'lucide-react'
import { getSettings } from '../lib/settings'
import { netOf } from '../lib/money'
import { getLock, blockedByLock } from '../lib/periodLock'
import { openPage } from '../lib/openPage'
import { loadBooksStart, saveBooksStart as persistBooksStart, loadSettled, addSettled, removeSettled, readLocalStart, readLocalSettled } from '../lib/reconStore'
import { parseNum as sharedParseNum } from '../lib/parseNum'
import { COST_CATEGORY_NAMES } from '../lib/costCategories'
import { AD_CATS as AD_TOPUP_CATS } from '../lib/adLedger'
import { paidInDollars } from '../lib/dollars'

// Trading that happened before the shop started keeping records here has no
// counterpart to match and never will. It is explained, not missing.
const BACKLOG_REASON = 'Backlog — traded before the system'

// Book entries that are real costs or sales but will never show on THIS bank
// statement — paid from another account, given away as a product, taken in cash.
// Settling one keeps the cost in the books and in Profit & Loss; it only stops
// the reconciliation asking about it forever. Stored in Supabase (settled_entries)
// so it follows the shop, with a localStorage copy as a cache — see lib/reconStore.
const SETTLE_REASONS = [
  'Paid from another account, before this bank existed',
  'Product given away — no money moved',
  'Paid in cash, not through the bank',
  'Owner paid it personally',
  'Recorded twice / not really owed',
]

// Common reasons a real bank movement will never appear in the books
const IGNORE_REASONS = [
  BACKLOG_REASON,
  'Bank charge / fee',
  'Interest received',
  'Transfer between own accounts',
  'Owner drawing',
  'Owner top-up',
  'Reversed / duplicate',
]

// Payments leave on the 28th and the books are checked on the 29th, so a period
// runs 29th → 28th. That way no day belongs to two reconciliations and each
// month's payment falls inside the period being closed.
const CYCLE_END_DAY = 28
const isoOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
// The most recent complete cycle as of `today`
function defaultPeriod(today = new Date()) {
  let end = new Date(today.getFullYear(), today.getMonth(), CYCLE_END_DAY)
  if (today.getDate() <= CYCLE_END_DAY) end = new Date(today.getFullYear(), today.getMonth() - 1, CYCLE_END_DAY)
  const start = new Date(end.getFullYear(), end.getMonth() - 1, CYCLE_END_DAY + 1)
  return { from: isoOf(start), to: isoOf(end) }
}
// Shift a period a whole cycle back or forward
function shiftPeriod(from, to, months) {
  const t = new Date(to + 'T00:00:00')
  const end = new Date(t.getFullYear(), t.getMonth() + months, CYCLE_END_DAY)
  const start = new Date(end.getFullYear(), end.getMonth() - 1, CYCLE_END_DAY + 1)
  return { from: isoOf(start), to: isoOf(end) }
}

// The statement after one that ended on `to`: from the next day to the end of the
// cycle that day is in, so one finished early leaves no days out and none twice.
function periodAfter(to) {
  const t = new Date(to + 'T00:00:00')
  const start = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1)
  const end = new Date(start.getFullYear(), start.getMonth() + (start.getDate() > CYCLE_END_DAY ? 1 : 0), CYCLE_END_DAY)
  return { from: isoOf(start), to: isoOf(end) }
}

// Two records that add up to one transfer. Same customer first, since goods and
// their delivery charge are the usual case; capped so a long list stays quick.
function findPair(pool, target) {
  const list = pool.slice(0, 120)
  const nameOf = b => (b.label || '').split('·')[0].trim().toLowerCase()
  let fallback = null
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      if (Math.abs(list[i].amount + list[j].amount - target) > 0.01) continue
      if (nameOf(list[i]) && nameOf(list[i]) === nameOf(list[j])) return [list[i], list[j]]
      if (!fallback) fallback = [list[i], list[j]]
    }
  }
  return fallback
}

// The bank writes a payer's full name; the shop often has a shorter one. They
// agree when every word of the shorter is in the longer, and there are at least
// two of them — "Ahmed" alone could be anybody.
const nameWords = s => [...new Set(String(s || '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(w => w.length > 1))]
function sameName(a, b) {
  const x = nameWords(a), y = nameWords(b)
  const [few, many] = x.length <= y.length ? [x, y] : [y, x]
  return few.length >= 2 && few.every(w => many.includes(w))
}
// What a note in the statement file says the line is, so only that kind of
// record is suggested for it
const kindsFromNote = note => /^cash/i.test(note || '') ? ['cash'] : /^supplier/i.test(note || '') ? ['spay', 'expense'] : null
// What the account held before its first line. Nothing at all means the account
// was opened with that line.
const openingOf = t => Math.round((t.balance - t.credit + t.debit) * 100) / 100

const LS_KEY = 'bnj_reconciliations_v1'
const readLocal = () => { try { const v = JSON.parse(localStorage.getItem(LS_KEY)); return Array.isArray(v) ? v : [] } catch { return [] } }
const writeLocal = arr => localStorage.setItem(LS_KEY, JSON.stringify(arr))

// Was a local copy; now the shared one, which also copes with a currency symbol
// and with the European way round of writing a decimal.
const parseNum = v => sharedParseNum(v)
// "21-06-2026 21-22-46" or "21/06/2026" → Date (local midnight)
function parseStmtDate(s, serialFallback) {
  if (s) {
    const m = String(s).trim().match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})/)
    if (m) return new Date(+m[3], +m[2] - 1, +m[1])
  }
  // ODS/XLSX numeric serial fallback (1899-12-30 epoch)
  const n = parseNum(serialFallback)
  if (n > 20000 && n < 80000) return new Date(Math.round((n - 25569) * 86400 * 1000))
  return null
}
// The day the bank posted a line: "2026/12/29", "29/12/2026" or a sheet's date
// number. A transfer sent late at night posts the next day, and it is the posted
// day that decides which statement, and which closing balance, it is part of.
function parsePosted(v) {
  if (v instanceof Date) return isNaN(v) ? null : new Date(v.getFullYear(), v.getMonth(), v.getDate())
  const m = String(v ?? '').trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (m) return new Date(+m[1], +m[2] - 1, +m[3])
  const d = parseStmtDate(v, v)
  return d && new Date(d.getFullYear(), d.getMonth(), d.getDate())
}
const postedOf = t => t.posted || t.date
const normRef = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
// A payment settled in more than one transfer carries one reference per
// transfer. Record Payment stores them as a list where the column exists and
// comma-joined in the plain reference field either way, so read both and treat
// each code separately. Run together as one string they only matched by
// accident — a code happening to sit inside the joined blob — and a statement
// line could just as easily match the wrong half.
// Split on the separators the app joins with, and nothing else: bank codes
// contain slashes and spaces of their own.
const refCodes = (ref, list) => {
  const raw = Array.isArray(list) && list.length ? list : String(ref || '').split(/[,;\n]+/)
  return [...new Set(raw.map(normRef).filter(r => r.length >= 4))]
}
const dayMs = 86400000
const daysApart = (a, b) => (!a || !b) ? 999 : Math.abs(Math.round((a - b) / dayMs))
// Local calendar date. Not toISOString() — statement dates are parsed as local
// midnight, and converting those to UTC lands on the day before anywhere east
// of Greenwich, which put every line under the wrong day and shifted the period
// filter by one.
const ymd = d => {
  if (!d) return ''
  if (typeof d === 'string') return d.slice(0, 10)
  const x = new Date(d)
  return isNaN(x) ? '' : isoOf(x)
}
// A bank line can settle more than one record — a customer paying for the
// goods and the delivery in one transfer. Rows carry a list, with older saved
// reconciliations still readable through their single matchId.
const idsOf = x => Array.isArray(x?.matchIds) ? x.matchIds.filter(Boolean) : (x?.matchId ? [x.matchId] : [])
const fmtDate = d => d ? new Date(d).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'

// "Dec 29 – Jan 28", with the year only when it is not this one
const dayDate = d => new Date(typeof d === 'string' && d.length === 10 ? d + 'T00:00:00' : d)
const fmtDay = d => d ? dayDate(d).toLocaleDateString('en', { day: 'numeric', month: 'short' }) : '—'
function fmtRange(from, to) {
  const y = to ? dayDate(to).getFullYear() : null
  return `${fmtDay(from)} – ${fmtDay(to)}${y && y !== new Date().getFullYear() ? `, ${y}` : ''}`
}

// Money borrowed and handed back, or lent and returned: two lines on the same
// statement, the same amount, opposite ways. Neither is a sale or a cost, so
// they settle each other and nothing is written to the books.
const CANCEL_REASON = 'Temporary loan, returned'
// Lines that could cancel this one, nearest day first. `rows` are plain
// { amt, isIn, date, open } so the working view and a saved one share the rule.
function cancelPartners(rows, idx) {
  const me = rows[idx]
  if (!me || !me.open) return []
  return rows
    .map((x, i) => ({ ...x, i }))
    .filter(x => x.i !== idx && x.open && x.isIn !== me.isIn && Math.abs(x.amt - me.amt) < 0.01)
    .sort((a, b) => daysApart(a.date, me.date) - daysApart(b.date, me.date) || a.i - b.i)
}
// Records waiting this long are more often a mistake than a slow payment
const STALE_DAYS = 60

export default function Reconciliation() {
  const [orders, setOrders] = useState([])
  const [expenses, setExpenses] = useState([])
  const [supplierPayments, setSupplierPayments] = useState([])
  const [loans, setLoans] = useState([])
  const [loanPays, setLoanPays] = useState([])
  const [cashMoves, setCashMoves] = useState([])
  const [usdMoves, setUsdMoves] = useState([])
  const [history, setHistory] = useState([])
  const [usingLocal, setUsingLocal] = useState(false)
  const [loadError, setLoadError] = useState('')   // the books could not be read
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const [account, setAccount] = useState(() => localStorage.getItem('bnj_recon_last_account') || 'BML Business')
  const [stmtTxns, setStmtTxns] = useState(null)   // parsed statement rows
  const [matches, setMatches] = useState([])        // [{ stmt, amt, isIn, matchId }]
  const [fileName, setFileName] = useState('')
  // View / edit a saved reconciliation
  const [viewRecon, setViewRecon] = useState(null)  // the history record being viewed
  const [editLines, setEditLines] = useState([])    // working copy of its lines
  const [reconFilter, setReconFilter] = useState('all') // all | matched | unmatched
  const [savingEdit, setSavingEdit] = useState(false)
  // Only used by the table of every line; the review itself goes one at a time
  const [workFilter, setWorkFilter] = useState('all') // review | all | matched | ignored
  const [search, setSearch] = useState('')
  const [expenseModal, setExpenseModal] = useState(null) // record a missing expense from a line
  const [period, setPeriod] = useState(() => defaultPeriod())
  const [allTxns, setAllTxns] = useState(null)   // everything read from the file, before the period filter
  const [outsideCount, setOutsideCount] = useState(0)
  const [cur, setCur] = useState(0)              // the bank line being decided
  const [panel, setPanel] = useState('')         // '' | match | explain | cancel
  const [picked, setPicked] = useState([])       // records ticked in the match panel
  const [recSearch, setRecSearch] = useState('') // search inside the match panel
  const [ownReason, setOwnReason] = useState('')
  const [undoStack, setUndoStack] = useState([]) // [{ label, matches }], newest last
  const [showAll, setShowAll] = useState(false)  // every line in a table, not one at a time
  const [showMore, setShowMore] = useState(false)
  const [showDates, setShowDates] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [waitFilter, setWaitFilter] = useState('All')
  const [waitLimit, setWaitLimit] = useState(25)
  const [selStmt, setSelStmt] = useState(null)   // id of the past statement opened up
  const [allStmts, setAllStmts] = useState(false)
  const [justSettled, setJustSettled] = useState(null)
  const stmtRef = useRef(null)
  const waitRef = useRef(null)
  const [lock, setLock] = useState(null)        // books closed up to this date
  const [booksStart, setBooksStart] = useState(readLocalStart)   // cache first, cloud on load
  const [settled, setSettled] = useState(readLocalSettled)       // { bookId: { reason, at } }
  const [settleSynced, setSettleSynced] = useState(true)         // false until the sync tables exist
  const [settleTarget, setSettleTarget] = useState(null)    // the row being settled, or null
  const [settleReason, setSettleReason] = useState('')
  const [showSetup, setShowSetup] = useState(false)         // the tucked-away setup & records panel
  const fileRef = useRef(null)
  const toast = useToast()

  const currency = getSettings().currency || 'MVR'
  const money = n => `${currency} ${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

  const lineName = m => m?.stmt?.party || m?.stmt?.type || 'Bank line'

  useEffect(() => { load(); getLock({ force: true }).then(setLock) }, [])

  async function load() {
    setLoading(true)
    // These select every column rather than a named list on purpose: naming a
    // column the table has not been migrated to have (paid_from, reference,
    // transfer_reference…) makes Supabase reject the whole query, which silently
    // emptied every cost or sale from the reconciliation. The mapping below
    // guards each optional field, so extra or missing columns are both fine.
    const [o, e, sp, ln, lp, cm, um] = await Promise.all([
      supabase.from('orders').select('*'),
      supabase.from('expenses').select('*'),
      supabase.from('supplier_payments').select('*'),
      supabase.from('loans').select('*'),
      supabase.from('loan_payments').select('*'),
      supabase.from('cash_movements').select('*'),
      supabase.from('usd_movements').select('*'),
    ])
    setOrders(o.data || [])
    setExpenses(e.data || [])
    setSupplierPayments(sp.data || [])
    setLoans(ln.data || [])
    setLoanPays(lp.data || [])
    setCashMoves(cm.data || [])
    setUsdMoves(um.data || [])
    // reconciliation history — supabase table with localStorage fallback
    const r = await supabase.from('reconciliations').select('*').order('created_at', { ascending: false })
    // Books that didn't arrive must not look like books with nothing in them:
    // every line would find no match, and the past would look unreconciled.
    const failed = [o, e, sp, ln, lp, cm, um, r].map(x => x.error).find(err => err && !missingTable(err))
    setLoadError(failed ? failed.message || 'no connection' : '')
    if (failed) { setLoading(false); return }
    if (r.error) { setUsingLocal(true); setHistory(readLocal()) }
    else {
      const rows = r.data || []
      const local = readLocal()
      if (rows.length === 0 && local.length > 0) { setUsingLocal(true); setHistory(local) }
      else { setUsingLocal(false); setHistory(rows) }
    }
    // Start date & settled entries — Supabase, cached on the device
    const [bs, st] = await Promise.all([loadBooksStart(), loadSettled()])
    setBooksStart(bs.value)
    setSettled(st.map)
    setSettleSynced(bs.synced && st.synced)
    setLoading(false)
  }

  // IDs already accounted for and so excluded from matching — either cleared by a
  // saved reconciliation, or settled by hand as never going to reach this bank.
  const reconciledIds = useMemo(() => {
    const set = new Set()
    history.forEach(h => (h.cleared || []).forEach(id => set.add(id)))
    Object.keys(settled).forEach(id => set.add(id))
    // Paid from the dollar account: what this bank shows is the dollars being bought
    paidInDollars({ expenses, supplierPayments, usdMoves }).forEach(id => set.add(id))
    return set
  }, [history, settled, expenses, supplierPayments, usdMoves])

  function openSettle(row) { setSettleTarget(row); setSettleReason(SETTLE_REASONS[0]) }
  async function confirmSettle() {
    const reason = settleReason.trim()
    if (!settleTarget || !reason) return
    const id = settleTarget.id
    const next = { ...settled, [id]: { reason, at: Date.now() } }
    setSettled(next)
    setSettleTarget(null)
    setJustSettled({ id, label: settleTarget.label })
    const { synced } = await addSettled(id, reason, next)
    toast.success(synced
      ? 'Settled — kept in your books, off the reconciliation'
      : 'Settled on this device — run reconciliation-sync-setup.sql to sync it')
  }
  async function unsettle(id) {
    const next = { ...settled }; delete next[id]
    setSettled(next)
    if (justSettled?.id === id) setJustSettled(null)
    await removeSettled(id, next)
    toast.info('Back on the reconciliation list')
  }

  // Money settled in cash never reaches the bank, so it can only ever sit here
  // unexplained and drag the balance proof out. It belongs to Cash in Hand.
  const isCashSettled = o => /cash/i.test(o.payment_method || '')

  // Books — money IN (paid orders + loans drawn down + cash banked) and money OUT
  // (expenses + supplier payments + loan repayments)
  const bookIn = useMemo(() => [
    ...orders
      .filter(o => (o.payment_status === 'paid' || o.payment_status === 'partial') && netOf(o) > 0)
      .filter(o => !isCashSettled(o))
      .map(o => ({
        id: 'order:' + o.id, kind: 'order',
        date: new Date(o.paid_at || o.order_date),
        // The discount comes off here or the bank will never agree with us.
        amount: netOf(o), ref: o.transfer_reference || '',
        name: o.customer_name || '', invoice: o.invoice_number || '',
        label: `${o.customer_name || 'Order'}${o.invoice_number ? ' · ' + o.invoice_number : ''}`,
        method: o.payment_method || '',
      })),
    // Borrowed or repaid in cash is Cash in Hand's too
    ...loans.filter(l => Number(l.amount) > 0 && !loanInCash(l)).map(l => ({
      id: 'loan:' + l.id, kind: 'loan',
      date: new Date(l.received_date || l.taken_on),
      amount: Number(l.amount), ref: l.reference || '',
      label: `Loan received · ${l.lender || 'lender'}`,
    })),
    // Cash carried to the bank is a real deposit, and the one cash event that
    // does show on a statement — Cash in Hand promises it will match here.
    ...cashMoves.filter(m => m.kind === 'banked' && Number(m.amount) > 0).map(m => ({
      id: 'cash:' + m.id, kind: 'cash',
      date: new Date(m.occurred_on),
      amount: Number(m.amount), ref: m.reference || '',
      label: `Cash banked${m.note ? ' · ' + m.note : ''}`,
    })),
  ], [orders, loans, cashMoves])

  const bookOut = useMemo(() => [
    // Costs paid out of the drawer are Cash in Hand's, not the bank's
    ...expenses.filter(e => (e.paid_from || 'bank') !== 'cash').map(e => ({
      id: 'expense:' + e.id, kind: 'expense',
      date: new Date(e.expense_date), amount: Number(e.amount), ref: e.reference || '',
      label: `${e.category || 'Expense'}${e.description ? ' · ' + e.description : ''}`,
    })),
    ...supplierPayments.map(p => ({
      id: 'spay:' + p.id, kind: 'spay',
      date: new Date(p.payment_date), amount: Number(p.amount), ref: p.reference || '',
      // One entry per transfer when the payment was made in several
      refList: Array.isArray(p.payment_references) ? p.payment_references : null,
      label: `Supplier payment · ${p.supplier_name || ''}`,
    })),
    ...loanPays.filter(p => !payInCash(p)).map(p => {
      const l = loans.find(x => x.id === p.loan_id)
      return {
        id: 'lpay:' + p.id, kind: 'lpay',
        date: new Date(p.paid_on), amount: Number(p.amount), ref: p.reference || '',
        label: `Loan repayment · ${l?.lender || 'lender'}`,
      }
    }),
    ...usdMoves.filter(m => m.kind === 'bought' && Number(m.amount) > 0).map(m => ({
      id: 'usd:' + m.id, kind: 'usd',
      date: new Date(m.occurred_on), amount: Number(m.amount), ref: m.reference || '',
      label: `Dollars bought · $${Number(m.usd).toLocaleString()}`,
    })),
  ], [expenses, supplierPayments, loanPays, loans, usdMoves])

  // Categories already in use, so a new expense lands under a familiar heading
  const expenseCategories = useMemo(() => {
    const used = [...new Set(expenses.map(e => e.category).filter(Boolean))].sort()
    // The same names Cost Management files under, so the Business Sheet puts them in the right column
    const base = COST_CATEGORY_NAMES.filter(c => !AD_TOPUP_CATS.includes(c))
    return [...new Set([...used, ...base])]
  }, [expenses])

  const bookById = useMemo(() => {
    const m = {}
    ;[...bookIn, ...bookOut].forEach(b => { m[b.id] = b })
    return m
  }, [bookIn, bookOut])

  // Book entries settled by hand, paired back with the entry for display
  const settledRows = useMemo(() =>
    Object.entries(settled)
      .map(([id, meta]) => ({ id, ...meta, entry: bookById[id] }))
      .filter(r => r.entry)
      .sort((a, b) => (b.at || 0) - (a.at || 0)),
  [settled, bookById])

  // Dated before the shop started recording here, so no book entry exists for it
  const isBacklog = d => { const s = ymd(d); return !!(booksStart && s && s < booksStart) }

  function saveBooksStart(v) {
    setBooksStart(v)
    persistBooksStart(v)   // writes the device cache, then Supabase
  }

  // Changing the start date after a statement is open re-settles the lines it
  // now covers. Anything decided by hand is left alone, and a line that is only
  // backlogged because of the old date is handed back for review.
  useEffect(() => {
    if (!stmtTxns) return
    setMatches(ms => ms.map(m => {
      if (m.manual) return m
      const back = isBacklog(m.stmt?.date)
      if (back && !m.ignored) return { ...m, matchIds: [], suggestion: null, ignored: true, backlog: true, reason: BACKLOG_REASON }
      if (!back && m.backlog) return { ...m, ignored: false, backlog: false, reason: '' }
      return m
    }))
  }, [booksStart]) // eslint-disable-line

  // The day this account was opened, when that is known: either the statement
  // in hand begins from nothing, or one already reconciled for it did.
  function openedOn(txns) {
    if (txns?.length && Math.abs(openingOf(txns[0])) < 0.01) return ymd(txns[0].date)
    const first = history.find(h => h.account === account && h.opening_balance != null && Math.abs(Number(h.opening_balance)) < 0.01)
    return first ? (first.lines?.[0]?.date || ymd(first.period_start)) : ''
  }

  // The amount agreeing AND the reference — or the payer's name, when only one
  // record fits — is proof enough to match on its own. Anything resting on the amount alone is offered as a suggestion and
  // stays in review — a payment can easily land days after the order it pays,
  // and two customers paying the same amount in the same week is common.
  function autoMatch(txns, keep = [], opened = openedOn(txns)) {
    const used = new Set(reconciledIds)
    keep.forEach(k => idsOf(k).forEach(id => used.add(id)))

    // An invoice for several toys is one record per toy, but the customer pays it
    // in one transfer. Whole invoices are looked at beside the single records.
    const byInvoice = new Map()
    bookIn.forEach(b => {
      if (b.kind !== 'order' || !b.invoice || used.has(b.id)) return
      const k = `${b.invoice}|${b.name}`
      if (!byInvoice.has(k)) byInvoice.set(k, [])
      byInvoice.get(k).push(b)
    })
    const invoices = [...byInvoice.entries()].filter(([, l]) => l.length > 1).map(([k, l]) => ({
      ...l[0], id: 'invoice:' + k, ids: l.map(b => b.id),
      amount: Math.round(l.reduce((a, b) => a + b.amount, 0) * 100) / 100,
      ref: [...new Set(l.map(b => b.ref).filter(Boolean))].join(','),
    }))
    const inPool = [...invoices, ...bookIn]
    const recIds = b => b.ids || [b.id]

    // Codes on a statement line: the transfer reference and the bank's own id
    const refsOfTxn = t => [t.ref, t.ref2].map(normRef).filter(r => r.length >= 4)
    // Worked out once per record rather than once per record per statement line
    const codeCache = new Map()
    const codesFor = b => {
      if (!codeCache.has(b.id)) codeCache.set(b.id, refCodes(b.ref, b.refList))
      return codeCache.get(b.id)
    }
    const hits = (b, stmtRefs) => codesFor(b).some(bref =>
      stmtRefs.some(r => bref === r
        // Containment only between two long codes, so a short reference can't
        // accidentally sit inside an unrelated transaction id
        || (bref.length >= 8 && r.length >= 8 && (bref.includes(r) || r.includes(bref)))))
    const settledByHand = (prev) => prev && (prev.manual || prev.ignored)

    // ── One payment, several transfers ────────────────────────────────────────
    // A supplier paid in two goes is one record in the books carrying a
    // reference for each transfer, and two lines on the statement. Neither line
    // matches the record's amount, so both landed in review saying "reference
    // matches but the amount differs" — twice, for a payment that is in fact
    // fully accounted for. Find those groups before matching line by line: when
    // the lines pointing at one record add up to it exactly, that is the same
    // proof a single matching line would be.
    const splitOf = new Map()   // statement index → { entry, part, of }
    {
      const groups = new Map()  // book id → { entry, lines: [{ i, amt }] }
      txns.forEach((t, i) => {
        if (settledByHand(keep[i]) || isBacklog(t.date) || t.explain) return
        const stmtRefs = refsOfTxn(t)
        if (!stmtRefs.length) return
        const isIn = t.credit > 0
        const amt = isIn ? t.credit : t.debit
        ;(isIn ? bookIn : bookOut).forEach(b => {
          if (used.has(b.id)) return
          // A line that already equals the whole amount is a match on its own,
          // not a part of one
          if (Math.abs(b.amount - amt) < 0.01) return
          if (!hits(b, stmtRefs)) return
          if (!groups.has(b.id)) groups.set(b.id, { entry: b, lines: [] })
          groups.get(b.id).lines.push({ i, amt })
        })
      })
      // Only the groups whose parts actually add up to the record are candidates.
      const candidates = []
      groups.forEach(({ entry, lines }) => {
        if (lines.length < 2) return
        if (Math.abs(lines.reduce((s, l) => s + l.amt, 0) - entry.amount) > 0.01) return
        candidates.push({ entry, lines })
      })

      // If a line could belong to two different groups the sum proves nothing,
      // so every group it appears in is left for a person to look at.
      //
      // This used to be decided as the groups were walked: the first group to
      // reach a line claimed it, and later groups wanting the same line were
      // the only ones held back. But the first group was every bit as ambiguous
      // as the ones it beat — whichever happened to come first won, and won at
      // "high confidence". Two payments of the same amount pointing at the same
      // pair of transfers would see one of them settled against a record nobody
      // had checked. Which line is contested has to be known before any group is
      // accepted, so it is counted first.
      const seen = new Map()
      candidates.forEach(({ lines }) => lines.forEach(l => seen.set(l.i, (seen.get(l.i) || 0) + 1)))

      candidates.forEach(({ entry, lines }) => {
        if (lines.some(l => seen.get(l.i) > 1)) return
        lines.forEach((l, n) => splitOf.set(l.i, { entry, part: n + 1, of: lines.length }))
      })
    }

    const rows = txns.map((t, i) => {
      const prev = keep[i]
      // Anything already decided by hand is left exactly as it was
      if (settledByHand(prev)) return prev
      const isIn = t.credit > 0
      const amt = isIn ? t.credit : t.debit
      const pool = isIn ? inPool : bookOut
      const free = b => !recIds(b).some(id => used.has(id))
      const sameAmount = b => Math.abs(b.amount - amt) < 0.01

      // Trading from before the shop kept records here has nothing to match
      // against, so it is settled straight away rather than sitting in review
      // every month asking to be explained again.
      if (isBacklog(t.date)) {
        return {
          stmt: t, amt, isIn, matchIds: [],
          ignored: true, backlog: true, reason: BACKLOG_REASON,
          why: '', confidence: '', manual: false,
        }
      }

      // The file itself says what this is ("Explain as")
      if (t.explain) {
        return {
          stmt: t, amt, isIn, matchIds: [],
          ignored: true, backlog: false, reason: t.explain,
          why: '', confidence: '', manual: true,
        }
      }

      // Proof: the reference matches and so does the amount. A slip may carry
      // the bank's transaction id or the transfer code, and the statement holds
      // both, so either side matching either column counts.
      const stmtRefs = refsOfTxn(t)

      // Part of a payment made in several transfers, proved by the parts adding
      // up to the record. Settled here before the single-line rules below, and
      // deliberately not subject to `free` — the sibling lines share the record.
      const split = splitOf.get(i)
      if (split) {
        used.add(split.entry.id)
        return {
          stmt: t, amt, isIn, matchIds: [split.entry.id],
          why: `Part ${split.part} of ${split.of} · ${money(split.entry.amount)} paid in ${split.of} transfers`,
          confidence: 'high', ignored: false, reason: '', manual: false,
        }
      }

      const refHit = b => hits(b, stmtRefs)
      const byRef = stmtRefs.length ? pool.filter(b => free(b) && refHit(b)) : []
      const solid = byRef.find(sameAmount)
      if (solid) {
        recIds(solid).forEach(id => used.add(id))
        return { stmt: t, amt, isIn, matchIds: recIds(solid), why: `Reference ${solid.ref}`, confidence: 'high', ignored: false, reason: '', manual: false }
      }

      return {
        stmt: t, amt, isIn, matchIds: [], byRef,
        suggestion: null,
        why: '', confidence: '', ignored: false, reason: '', manual: false,
      }
    })

    // ── What is left, looked at together ──────────────────────────────────────
    // Each record is offered to one line only. Several customers pay the same
    // amount in the same week, and offering all their lines the same order made
    // most of the suggestions wrong.
    const isOpen = m => !idsOf(m).length && !m.ignored && !m.manual && !m.suggestion
    const taken = new Set(used)
    const free = b => !recIds(b).some(id => taken.has(id))
    const poolFor = m => {
      const kinds = kindsFromNote(m.stmt.note)
      return (m.isIn ? inPool : bookOut).filter(b => free(b) && (!kinds || kinds.includes(b.kind)))
    }
    // Resting on the amount alone, a record from before this account was opened
    // belongs to the account before it
    const thisAccount = b => !opened || ymd(b.date) >= opened
    const suggest = (m, ids, why, confidence, split) => {
      m.suggestion = { ids, why, confidence, split: !!split }
      ids.forEach(id => taken.add(id))
    }

    // The payer's name and the exact amount, and only one line and one record
    // that fit each other: that is as good as a reference.
    const named = []
    rows.forEach(m => {
      if (!isOpen(m) || !m.isIn || m.byRef?.length || kindsFromNote(m.stmt.note)) return
      poolFor(m).forEach(b => {
        if (Math.abs(b.amount - m.amt) < 0.01 && daysApart(b.date, m.stmt.date) <= 14 && sameName(b.name, m.stmt.party)) named.push({ m, b })
      })
    })
    named.forEach(({ m, b }) => {
      if (named.filter(x => x.m === m).length > 1 || named.filter(x => x.b === b).length > 1) return
      Object.assign(m, { matchIds: recIds(b), why: 'Same name and amount', confidence: 'high' })
      recIds(b).forEach(id => taken.add(id))
    })

    rows.forEach(m => {
      if (!isOpen(m)) return
      const b = (m.byRef || []).find(free)
      if (b) suggest(m, recIds(b), `Reference matches but the amount differs by ${money(Math.abs(b.amount - m.amt))}`, 'check')
    })

    // Same amount within two weeks: names first, then the nearest day
    const pairs = []
    rows.forEach(m => {
      if (!isOpen(m)) return
      poolFor(m).forEach(b => {
        const days = daysApart(b.date, m.stmt.date)
        if (Math.abs(b.amount - m.amt) > 0.01 || days > 14) return
        const named2 = sameName(b.name, m.stmt.party)
        if (named2 || thisAccount(b)) pairs.push({ m, b, days, named: named2 })
      })
    })
    pairs.sort((a, b) => (b.named - a.named) || (a.days - b.days))
    pairs.forEach(({ m, b, days, named: n }) => {
      if (!isOpen(m) || !free(b)) return
      suggest(m, recIds(b), (n ? 'Same name and amount, ' : 'Same amount, ') + (days === 0 ? 'same day' : `${days} day${days === 1 ? '' : 's'} apart`), 'amount')
    })

    // One payment sent as two transfers on the same day
    const near = (m, b) => daysApart(b.date, m.stmt.date) <= 14 && thisAccount(b)
    rows.forEach((m, i) => {
      if (m.isIn) return
      rows.slice(i + 1).forEach(n => {
        if (!isOpen(m) || !isOpen(n) || n.isIn || ymd(m.stmt.date) !== ymd(n.stmt.date)) return
        const b = poolFor(m).filter(x => near(m, x) && Math.abs(x.amount - m.amt - n.amt) < 0.01)
          .sort((x, y) => daysApart(x.date, m.stmt.date) - daysApart(y.date, m.stmt.date))[0]
        if (!b) return
        const why = `${money(m.amt)} + ${money(n.amt)} together`
        suggest(m, [b.id], why, 'amount', true)
        suggest(n, [b.id], why, 'amount', true)
      })
    })

    // One transfer that settles two records — the goods and the delivery
    // charge, or two invoices paid together
    rows.forEach(m => {
      if (!isOpen(m)) return
      const pair = findPair(poolFor(m).filter(b => !b.ids && near(m, b)), m.amt)
      if (pair) suggest(m, pair.map(x => x.id), `${pair.map(x => money(x.amount)).join(' + ')} together`, 'amount')
    })

    return rows.map(({ byRef, ...m }) => m)
  }

  // Kept before every decision so the last one can be taken back
  const remember = label => setUndoStack(st => [...st.slice(-49), { label, matches }])
  function undoLast() {
    const last = undoStack[undoStack.length - 1]
    if (!last) return
    setMatches(last.matches)
    setUndoStack(st => st.slice(0, -1))
    closePanel()
    // Go back to the line that was decided
    const back = last.matches.findIndex((m, i) => !idsOf(m).length && !m.ignored && (idsOf(matches[i]).length || matches[i]?.ignored))
    if (back >= 0) setCur(back)
  }
  function closePanel() { setPanel(''); setPicked([]); setRecSearch(''); setOwnReason('') }
  function openPanel(k) { const same = panel === k; closePanel(); if (!same) setPanel(k) }
  function resetReview() { setCur(0); setUndoStack([]); setShowAll(false); setShowMore(false); closePanel(); setWorkFilter('all'); setSearch('') }

  // Take every suggestion in one go, for when they've all been eyeballed
  function acceptAllSuggestions() {
    const n = matches.filter(m => !idsOf(m).length && !m.ignored && m.suggestion).length
    if (!n) return
    if (!window.confirm(`Accept ${n} suggested match${n > 1 ? 'es' : ''}?\n\nThese rest on the amount rather than a reference, so check they look right first.`)) return
    const used = new Set(matches.flatMap(idsOf))
    remember(`${n} suggestion${n > 1 ? 's' : ''} accepted.`)
    const halves = new Set()   // records paid in two transfers, which both lines share
    setMatches(ms => ms.map(m => {
      if (idsOf(m).length || m.ignored || !m.suggestion) return m
      if (m.suggestion.ids.some(id => used.has(id) && !(m.suggestion.split && halves.has(id)))) return m
      m.suggestion.ids.forEach(id => { used.add(id); if (m.suggestion.split) halves.add(id) })
      return { ...m, matchIds: [...m.suggestion.ids], manual: true, why: m.suggestion.why, confidence: 'accepted' }
    }))
  }

  function handleUpload(e) {
    const file = e.target.files[0]
    e.target.value = ''
    readStatement(file)
  }

  async function readStatement(file) {
    if (!file) return
    if (loadError) { toast.error('Your books are not loaded yet. Press Try again first.'); return }
    if (!/\.(csv|ods|xlsx?)$/i.test(file.name)) { toast.error('Choose a CSV, Excel or ODS file from your bank'); return }
    setFileName(file.name)
    try {
      const buf = await file.arrayBuffer()
      const wb = XLSX.read(buf, { type: 'array' })
      const ws = wb.Sheets[wb.SheetNames[0]]
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' })
      const txns = []
      // Two extra columns a prepared file may carry: what a line is, when it
      // needs no record, and a note to show beside it
      const head = rows.find(r => r.some(c => /^explain as$/i.test(String(c).trim()))) || []
      const col = name => head.findIndex(c => String(c).trim().toLowerCase() === name)
      const cExplain = col('explain as'), cNote = col('note')
      for (const r of rows) {
        if (!r || r.length < 10) continue
        const debit = parseNum(r[8]), credit = parseNum(r[9])
        if (!debit && !credit) continue   // skips blanks and any header row
        const date = parseStmtDate(r[5], r[0])
        // Column D carries the reference the slips print; E holds the bank's own
        // transaction id. Both are kept and either may match.
        txns.push({
          date, posted: parsePosted(r[0]), type: String(r[2] || '').trim(),
          ref: String(r[3] || '').trim(),
          ref2: String(r[4] || '').trim(),
          party: String(r[6] || '').trim(),
          debit, credit, balance: parseNum(r[10]),
          explain: cExplain < 0 ? '' : String(r[cExplain] || '').trim(),
          note: cNote < 0 ? '' : String(r[cNote] || '').trim(),
        })
      }
      if (!txns.length) { toast.error('No transactions found in that file'); return }
      txns.sort((a, b) => (postedOf(a) || 0) - (postedOf(b) || 0))
      setAllTxns(txns)
      applyPeriod(txns, period)
    } catch (err) {
      toast.error('Could not read file: ' + (err.message || err))
    }
  }

  // Keep only the lines inside the chosen period, so a statement exported with
  // a few extra days on either end still reconciles to exactly one cycle.
  function applyPeriod(txns, p) {
    // Statements used to be cut by the day a transfer was sent, so one sent on the
    // last night may already be in the statement before
    const keyOf = l => `${normRef(l.ref2 || l.ref)}|${Math.round(Number(l.amount) * 100)}`
    const mine = history.filter(h => h.account === account)
    const saved = new Set(mine.flatMap(h => (h.lines || []).filter(l => l.ref2 || l.ref).map(keyOf)))
    // Posted on the last day of the statement before, after its file was made
    const lastEnd = mine.filter(h => h.period_end && (h.lines || []).some(l => l.ref2 || l.ref)).map(h => h.period_end)
      .find(d => p.from && periodAfter(d).from === p.from)
    const inRange = txns.filter(t => {
      const d = ymd(postedOf(t))
      if (!d) return true
      const done = saved.has(keyOf({ ...t, amount: t.credit || t.debit }))
      if (p.from && ymd(t.date) < p.from && done) return false
      if (d === lastEnd && !done) return true
      if (p.from && d < p.from) return false
      if (p.to && d > p.to) return false
      return true
    })
    if (!inRange.length) {
      toast.error(`None of the ${txns.length} lines fall between ${fmtDate(p.from)} and ${fmtDate(p.to)} — check the dates`)
      return
    }
    setOutsideCount(txns.length - inRange.length)
    setStmtTxns(inRange)
    const m = autoMatch(inRange)
    setMatches(m)
    resetReview()
    toast.success(`${inRange.length} lines in period · auto-matched ${m.filter(x => idsOf(x).length).length}`
      + (txns.length > inRange.length ? ` · ${txns.length - inRange.length} outside left out` : ''))
  }

  function reapplyPeriod() {
    if (!allTxns) return
    if (matches.some(m => m.manual) && !window.confirm('Changing the period re-reads the statement and clears anything you matched or explained by hand. Continue?')) return
    applyPeriod(allTxns, period)
  }

  // Periods already reconciled that overlap the one being set up
  const overlapping = useMemo(() => history.filter(h =>
    h.period_start && h.period_end && period.from && period.to
    && h.period_start <= period.to && h.period_end >= period.from
  ), [history, period])

  // The next statement to reconcile: the cycle right after the latest one already
  // reconciled. This is what turns "I closed a month" into "here's the next one".
  const nextPeriod = useMemo(() => {
    const done = history.filter(h => h.period_end)
    if (!done.length) return defaultPeriod()
    const latest = done.reduce((a, b) => (a.period_end >= b.period_end ? a : b))
    return periodAfter(latest.period_end)
  }, [history])
  const onNextPeriod = period.from === nextPeriod.from && period.to === nextPeriod.to

  // Land on the next unreconciled cycle once history is known, unless the person
  // has already moved the dates themselves.
  const pickedPeriodRef = useRef(false)
  useEffect(() => {
    if (loading || pickedPeriodRef.current) return
    pickedPeriodRef.current = true
    if (history.length) setPeriod(nextPeriod)
  }, [loading, history, nextPeriod])

  // Adds a record to the line, or removes it if it is already on there. Several
  // records can settle one transfer.
  function setMatch(idx, id) {
    remember('Match changed.')
    setMatches(ms => ms.map((m, i) => {
      if (i !== idx) return m
      const cur = idsOf(m)
      const next = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]
      return { ...m, matchIds: next, manual: true, ignored: false, reason: '',
        why: next.length ? (next.length > 1 ? `${next.length} records` : 'Matched by hand') : '',
        confidence: next.length ? 'manual' : '' }
    }))
  }

  function clearMatches(idx) {
    remember('Match removed.')
    setMatches(ms => ms.map((m, i) => (i === idx ? { ...m, matchIds: [], manual: true, why: '', confidence: '' } : m)))
  }

  // Accept a whole suggestion, which may name more than one record
  function acceptSuggestion(idx, ids, why) {
    remember(`${lineName(matches[idx])} matched.`)
    closePanel()
    setMatches(ms => ms.map((m, i) => (i === idx
      ? { ...m, matchIds: [...ids], manual: true, ignored: false, reason: '', why, confidence: 'accepted' }
      : m)))
  }

  // Bank movements that are real but will never appear in the books — bank
  // charges, interest, a transfer between your own accounts. Marking one
  // explained stops it counting as an exception without inventing a record.
  function ignoreLine(idx, reason) {
    remember(`${lineName(matches[idx])} explained: ${reason}. Not added to your books.`)
    closePanel()
    setMatches(ms => ms.map((m, i) => i === idx
      ? { ...m, matchIds: [], ignored: true, manual: true, backlog: reason === BACKLOG_REASON, reason: reason || 'Not in the books', why: '', confidence: '' }
      : m))
  }
  // Reopening a backlogged line marks it decided by hand, so the start date
  // does not immediately settle it again.
  // A cancelled line takes its other half back with it.
  function unignore(idx) {
    remember('Put back for review.')
    const pair = matches[idx].cancelId
    setMatches(ms => ms.map((m, i) => i === idx || (pair && m.cancelId === pair)
      ? { ...m, ignored: false, backlog: false, reason: '', why: '', cancelId: null, manual: !!m.backlog } : m))
  }

  // Borrowed and returned: the two lines settle each other
  const partnersOf = idx => cancelPartners(matches.map(m => ({ amt: m.amt, isIn: m.isIn, date: m.stmt.date, open: !idsOf(m).length && !m.ignored })), idx)
  function cancelOut(idx, other) {
    const [a, b] = [matches[idx], matches[other]]
    // Two lines can only settle each other while both are still open
    if (!partnersOf(idx).some(p => p.i === other)) return
    remember(`${CANCEL_REASON}: +${money(a.amt)} and −${money(a.amt)} cancelled out. Not added to your books.`)
    closePanel()
    const cancelId = `cancel-${Date.now()}-${idx}`
    const settle = (m, w) => ({ ...m, matchIds: [], ignored: true, manual: true, backlog: false, reason: CANCEL_REASON, confidence: '',
      cancelId, why: `Cancelled out with ${lineName(w)}, ${fmtDate(w.stmt.date)}` })
    setMatches(ms => ms.map((m, i) => i === idx ? settle(m, b) : i === other ? settle(m, a) : m))
  }

  function rerunAutoMatch() {
    if (!stmtTxns) return
    remember('Matched again.')
    const next = autoMatch(stmtTxns, matches)
    setMatches(next)
    toast.success(`Auto-matched ${next.filter(m => idsOf(m).length).length} of ${next.length} lines`)
  }

  function clearAllMatches() {
    if (!window.confirm('Clear every match and note on this statement and start again?')) return
    setMatches(autoMatch(stmtTxns, []))
    resetReview()
  }

  // A record dated before this period that has never been reconciled — an order
  // placed on the 26th and paid on the 29th falls into the next cycle, so these
  // must stay available rather than being written off with the period they sat in.
  const isCarriedOver = b => !!(b && period.from && ymd(b.date) && ymd(b.date) < period.from)

  // Candidate book entries for a manual match (same direction, not used elsewhere)
  function candidates(row, idx, q = '') {
    const usedElsewhere = new Set(matches.flatMap((m, i) => (i === idx ? [] : idsOf(m))))
    const needle = q.toLowerCase().trim()
    const pool = (row.isIn ? bookIn : bookOut).filter(b => !reconciledIds.has(b.id) && !usedElsewhere.has(b.id)
      && (!needle || b.label.toLowerCase().includes(needle) || (b.ref || '').toLowerCase().includes(needle) || String(b.amount).includes(needle)))
    // sort by closeness in amount then date
    return pool.sort((a, b) => Math.abs(a.amount - row.amt) - Math.abs(b.amount - row.amt) || daysApart(a.date, row.stmt.date) - daysApart(b.date, row.stmt.date)).slice(0, 40)
  }

  // ── Everything the books have that no reconciliation has ever cleared ───────
  // Visible without uploading anything, so unpaid sales and unlogged costs can
  // be chased between statements.
  const unreconciled = useMemo(() => {
    const rows = [...bookIn.map(b => ({ ...b, dir: 'in' })), ...bookOut.map(b => ({ ...b, dir: 'out' }))]
      .filter(b => !reconciledIds.has(b.id))
      .sort((a, b) => (b.date || 0) - (a.date || 0))
    const KIND = { order: 'Sales', loan: 'Loans received', expense: 'Costs', spay: 'Supplier payments', lpay: 'Loan repayments', cash: 'Cash banked', usd: 'Dollars bought' }
    const groups = {}
    rows.forEach(r => {
      const k = KIND[r.kind] || 'Other'
      if (!groups[k]) groups[k] = { name: k, dir: r.dir, rows: [], total: 0 }
      groups[k].rows.push(r)
      groups[k].total += r.amount
    })
    return {
      rows,
      groups: Object.values(groups).sort((a, b) => b.total - a.total),
      totalIn: rows.filter(r => r.dir === 'in').reduce((s, r) => s + r.amount, 0),
      totalOut: rows.filter(r => r.dir === 'out').reduce((s, r) => s + r.amount, 0),
    }
  }, [bookIn, bookOut, reconciledIds])

  // Summary
  const sum = useMemo(() => {
    const tot = f => matches.filter(f).reduce((s, m) => s + m.amt, 0)
    const credits = tot(m => m.isIn)
    const debits = tot(m => !m.isIn)
    const matchedIn = tot(m => m.isIn && idsOf(m).length)
    const matchedOut = tot(m => !m.isIn && idsOf(m).length)
    // An ignored line is explained too — it just has no counterpart in the books
    const ignoredIn = tot(m => m.isIn && m.ignored)
    const ignoredOut = tot(m => !m.isIn && m.ignored)
    const needsReview = matches.filter(m => !idsOf(m).length && !m.ignored)
    const stmtClosing = stmtTxns && stmtTxns.length ? stmtTxns[stmtTxns.length - 1].balance : 0
    return {
      credits, debits, net: credits - debits,
      matchedIn, matchedOut, matchedNet: matchedIn - matchedOut,
      ignoredIn, ignoredOut, ignoredCount: matches.filter(m => m.ignored).length,
      // Explained because it predates the system, rather than because it was judged
      backlogCount: matches.filter(m => m.backlog).length,
      backlogIn: tot(m => m.isIn && m.backlog),
      backlogOut: tot(m => !m.isIn && m.backlog),
      matchedCount: matches.filter(m => idsOf(m).length).length,
      suggestionCount: needsReview.filter(m => m.suggestion).length,
      unmatchedCount: needsReview.length,
      needsReviewIn: tot(m => m.isIn && !idsOf(m).length && !m.ignored),
      needsReviewOut: tot(m => !m.isIn && !idsOf(m).length && !m.ignored),
      unexplained: (credits - debits) - ((matchedIn + ignoredIn) - (matchedOut + ignoredOut)),
      // How far through the review you are
      progress: matches.length ? Math.round(((matches.length - needsReview.length) / matches.length) * 100) : 0,
      stmtClosing,
      periodEnd: stmtTxns && stmtTxns.length ? postedOf(stmtTxns[stmtTxns.length - 1]) : null,
      periodStart: stmtTxns && stmtTxns.length ? postedOf(stmtTxns[0]) : null,
    }
  }, [matches, stmtTxns])

  // ── Proving the balance ─────────────────────────────────────────────────────
  // Matching every line only proves the lines were looked at. The real check is
  // whether the bank's closing balance and your own books agree once you allow
  // for money recorded but not yet through the bank.
  //
  //   bank closing balance
  //   + money in you have recorded that has not landed yet
  //   − money out you have recorded that has not been taken yet
  //   = what your books should show
  //
  // Anything sitting in that list for months is almost always a mistake, not a
  // slow payment, so it gets flagged.
  //
  // This has to sit below `sum`, since it reads the statement's closing balance.
  const proof = useMemo(() => {
    if (!stmtTxns) return null
    const cutoff = period.to || ymd(sum.periodEnd)
    // Book entries on or before the period end that no reconciliation has cleared
    const all = [...bookIn.map(b => ({ ...b, dir: 'in' })), ...bookOut.map(b => ({ ...b, dir: 'out' }))]
      .filter(b => !reconciledIds.has(b.id))
      .filter(b => !matches.some(m => idsOf(m).includes(b.id)))
      .filter(b => { const d = ymd(b.date); return d && cutoff && d <= cutoff })
    const opened = openedOn(stmtTxns)
    // Dated before this account existed: the previous account's, not this one's
    const older = opened ? all.filter(b => ymd(b.date) < opened) : []
    const outstanding = all.filter(b => !opened || ymd(b.date) >= opened)
      .sort((a, b) => (a.date || 0) - (b.date || 0))
    const outIn = outstanding.filter(b => b.dir === 'in').reduce((s2, b) => s2 + b.amount, 0)
    const outOut = outstanding.filter(b => b.dir === 'out').reduce((s2, b) => s2 + b.amount, 0)
    const cutoffDate = cutoff ? new Date(cutoff + 'T00:00:00') : null
    const stale = outstanding.filter(b => cutoffDate && b.date && (cutoffDate - b.date) / 86400000 > 60)
    return {
      bank: sum.stmtClosing,
      outIn, outOut, outstanding, stale, opened, olderCount: older.length,
      books: sum.stmtClosing + outIn - outOut,
    }
  }, [stmtTxns, bookIn, bookOut, reconciledIds, matches, period, sum, history, account]) // eslint-disable-line

  // The rows actually shown, after the filter chips and the search box
  const workRows = useMemo(() => {
    const q = search.toLowerCase().trim()
    return matches
      .map((m, idx) => ({ m, idx }))
      .filter(({ m }) => workFilter === 'all' ? true
        : workFilter === 'matched' ? !!idsOf(m).length
          : workFilter === 'ignored' ? !!m.ignored
            : !idsOf(m).length && !m.ignored)
      .filter(({ m }) => !q
        || (m.stmt.party || '').toLowerCase().includes(q)
        || (m.stmt.type || '').toLowerCase().includes(q)
        || (m.stmt.ref || '').toLowerCase().includes(q)
        || (m.stmt.ref2 || '').toLowerCase().includes(q)
        || String(m.amt).includes(q))
  }, [matches, workFilter, search])

  // Rows grouped under the day they happened, oldest first, with that day's
  // running totals — a statement reads far better by date than as one long list.
  const workDays = useMemo(() => {
    const byDay = new Map()
    workRows.forEach(r => {
      const key = ymd(r.m.stmt.date) || 'No date'
      if (!byDay.has(key)) byDay.set(key, { key, date: r.m.stmt.date, rows: [], in: 0, out: 0, review: 0 })
      const g = byDay.get(key)
      g.rows.push(r)
      if (r.m.isIn) g.in += r.m.amt; else g.out += r.m.amt
      if (!idsOf(r.m).length && !r.m.ignored) g.review += 1
    })
    return [...byDay.values()].sort((a, b) => a.key.localeCompare(b.key))
  }, [workRows])

  async function finish() {
    const cleared = matches.flatMap(idsOf)
    if (!cleared.length && !sum.ignoredCount) { toast.error('Nothing matched to reconcile'); return }
    if (sum.unmatchedCount > 0 && !window.confirm(
      `${sum.unmatchedCount} line${sum.unmatchedCount > 1 ? 's are' : ' is'} still unreviewed, leaving ${money(Math.abs(sum.unexplained))} unexplained.\n\nFinish anyway? You can come back and match them later.`
    )) return
    setSaving(true)
    const rec = {
      account,
      // The period you chose, not just where the file happened to start and end
      period_start: period.from || ymd(sum.periodStart),
      // Finished before the cycle is over: it ends where the bank's file does
      period_end: period.to && period.to <= ymd(new Date()) ? period.to : ymd(sum.periodEnd) || period.to,
      statement_in: sum.credits,
      statement_out: sum.debits,
      opening_balance: stmtTxns?.length ? openingOf(stmtTxns[0]) : null,
      closing_balance: sum.stmtClosing,
      book_balance: proof ? proof.books : null,
      matched_count: cleared.length,
      unmatched_count: sum.unmatchedCount,
      cleared,
      // Full line detail so the reconciliation can be reviewed & edited later
      lines: matches.map(m => ({
        date: ymd(m.stmt.date), party: m.stmt.party || '', type: m.stmt.type || '',
        ref: m.stmt.ref || '', ref2: m.stmt.ref2 || '', amount: m.amt, isIn: m.isIn,
        matchIds: idsOf(m), matchId: idsOf(m)[0] || null,
        ignored: !!m.ignored, backlog: !!m.backlog, reason: m.reason || '', why: m.why || '',
        ...(m.cancelId ? { cancelId: m.cancelId } : {}),
      })),
      created_at: new Date().toISOString(),
    }
    localStorage.setItem('bnj_recon_last_account', account)
    if (usingLocal) {
      const arr = [{ id: 'local-' + Date.now(), ...rec }, ...history]
      writeLocal(arr); setHistory(arr)
    } else {
      let { error } = await supabase.from('reconciliations').insert(rec)
      // Older table without the `lines` column — save without the detail
      if (error && /lines/i.test(error.message || '')) {
        const { lines: _l, ...noLines } = rec
        error = (await supabase.from('reconciliations').insert(noLines)).error
        if (!error) toast.info('Saved. Run integrations/reconciliation-setup.sql to also store line details for later review.')
      }
      // Any other column the table has not caught up with yet — drop it and
      // save the rest, rather than losing the whole reconciliation to Supabase
      // over one extra figure.
      while (error && /column .* does not exist|'[a-z_]+' column/i.test(error.message || '')) {
        const m = (error.message || '').match(/'([a-z_]+)' column/i) || (error.message || '').match(/column "?([a-z_]+)"?/i)
        const col = m && m[1]
        if (!col || !(col in rec)) break
        delete rec[col]
        error = (await supabase.from('reconciliations').insert(rec)).error
      }
      // Only a missing table is a reason to keep it on this device. After a dropped
      // connection the review stays open, to be finished when it is back.
      if (error && !missingTable(error)) { setSaving(false); toast.error('Not saved, nothing is lost. Try again: ' + error.message); return }
      if (error) {
        setUsingLocal(true)
        const arr = [{ id: 'local-' + Date.now(), ...rec }, ...readLocal()]
        writeLocal(arr); setHistory(arr)
        toast.info('Saved on this device — create the reconciliations table in Supabase to sync.')
      } else { await load() }
    }
    setSaving(false)
    setStmtTxns(null); setMatches([]); setFileName(''); resetReview()
    // Roll the picker on to the next cycle, so finishing one month lands you ready
    // for the next — the dates for the statement to upload next.
    setPeriod(periodAfter(rec.period_end))
    setAllTxns(null); setOutsideCount(0)
    toast.success(`Reconciled ${cleared.length} transaction${cleared.length === 1 ? '' : 's'} · next: ${fmtDate(periodAfter(rec.period_end).from)} – ${fmtDate(periodAfter(rec.period_end).to)}`)
  }

  async function deleteRecon(rec) {
    if (!window.confirm('Delete this reconciliation? Its transactions become un-reconciled.')) return
    if (usingLocal || String(rec.id).startsWith('local-')) {
      const arr = history.filter(h => h.id !== rec.id); writeLocal(arr); setHistory(arr)
    } else {
      const { error } = await supabase.from('reconciliations').delete().eq('id', rec.id)
      if (error) { toast.error('Not removed: ' + error.message); return }
      setHistory(h => h.filter(x => x.id !== rec.id))
    }
    toast.success('Reconciliation removed')
  }

  function cancelUpload() {
    if (undoStack.length && !window.confirm('Leave this statement? What you decided on it is not saved. Expenses and cash you recorded stay in your books.')) return
    resetReview(); setStmtTxns(null); setMatches([]); setFileName(''); setAllTxns(null); setOutsideCount(0)
  }

  // ── Record a missing expense straight from an unmatched bank line ───────────
  // An unmatched debit is nearly always something real that was never logged —
  // a bank charge, fuel, a salary. This writes it into the books and matches it
  // on the spot, instead of sending you off to another page and back.
  function openAddExpense(idx) {
    const m = matches[idx]
    setExpenseModal({
      idx,
      amount: m.amt,
      expense_date: ymd(m.stmt.date) || ymd(new Date()),
      category: expenseCategories[0] || 'Bank charges',
      description: m.stmt.party || m.stmt.type || 'From bank statement',
    })
  }

  async function saveExpenseFromLine() {
    const f = expenseModal
    if (!f) return
    setSaving(true)
    const row = {
      description: f.description || 'From bank statement',
      category: f.category || 'Other',
      amount: Number(f.amount) || 0,
      expense_date: f.expense_date,
    }
    const { data, error } = await supabase.from('expenses').insert(row).select()
    setSaving(false)
    if (error) { toast.error('Could not save: ' + error.message); return }
    const created = data?.[0]
    if (created) {
      setExpenses(prev => [...prev, created])
      // Match the bank line to the record we just made
      remember(`${lineName(matches[f.idx])} recorded as an expense. Undo reopens the line; the expense stays in your books.`)
      closePanel()
      setMatches(ms => ms.map((m, i) => i === f.idx
        ? { ...m, matchIds: [...idsOf(m), 'expense:' + created.id], manual: true, ignored: false, reason: '', why: 'Recorded from this line', confidence: 'manual' }
        : m))
    }
    setExpenseModal(null)
    toast.success('Expense recorded and matched')
  }

  // Cash from sales paid in by hand or through somebody's own account. It leaves
  // the drawer (Cash in Hand) and lands on this line; the sales themselves are
  // already in the books, so this must never be written as a new sale.
  async function bankCashFromLine(idx) {
    const m = matches[idx]
    if (!window.confirm(`Record ${money(m.amt)} as cash from sales put into the bank on ${fmtDate(m.stmt.date)}?\n\nOnly do this if the sale itself is recorded as paid by Cash. If the sale is recorded as a transfer, use “Match to…” instead.`)) return
    if (await blockedByLock(ymd(m.stmt.date), { action: 'record this cash' })) return
    setSaving(true)
    const { data, error } = await supabase.from('cash_movements').insert({
      kind: 'banked', amount: m.amt, occurred_on: ymd(m.stmt.date), reference: m.stmt.ref || null,
      note: `Cash sales, paid in by ${m.stmt.party || 'transfer'}`,
    }).select()
    setSaving(false)
    if (error || !data?.[0]) { toast.error('Could not save: ' + (error?.message || 'nothing was returned')); return }
    remember(`${lineName(m)} recorded as cash from sales. Undo reopens the line; the cash entry stays in Cash in Hand.`)
    closePanel()
    setCashMoves(prev => [...prev, data[0]])
    setMatches(ms => ms.map((x, i) => i === idx
      ? { ...x, matchIds: ['cash:' + data[0].id], manual: true, ignored: false, reason: '', why: 'Cash banked', confidence: 'manual' }
      : x))
    toast.success('Recorded in Cash in Hand and matched')
  }

  // ── Export a reconciliation that was already finished ───────────────────────
  function exportSaved(h, lines) {
    const rows = (lines || []).map(l => {
      const bs = idsOf(l).map(id => bookById[id]).filter(Boolean)
      return {
        'Date': l.date || '',
        'Type': l.type || '',
        'Party': l.party || '',
        'Reference': l.ref || '',
        'Money in': l.isIn ? +Number(l.amount || 0).toFixed(2) : '',
        'Money out': l.isIn ? '' : +Number(l.amount || 0).toFixed(2),
        'Status': idsOf(l).length ? 'Matched' : l.ignored ? 'Explained' : 'Never reviewed',
        'Matched to': bs.length ? bs.map(x => x.label).join(' + ') : (l.ignored ? l.reason : (idsOf(l).length ? 'Record since deleted' : '')),
        'Why': l.why || '',
      }
    })
    if (!rows.length) { toast.error('This reconciliation has no line detail saved'); return }
    rows.push({})
    rows.push({
      'Party': 'TOTAL', 'Money in': +Number(h.statement_in || 0).toFixed(2), 'Money out': +Number(h.statement_out || 0).toFixed(2),
      'Status': `${h.matched_count || 0} matched · ${h.unmatched_count || 0} unreviewed`,
      'Matched to': `Closing balance ${Number(h.closing_balance || 0).toFixed(2)}`,
    })
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Reconciliation')
    XLSX.writeFile(wb, `reconciliation-${(h.account || 'account').replace(/[^\w]+/g, '_')}-${h.period_end || ''}.xlsx`)
    toast.success('Downloaded')
  }

  // ── Export the working reconciliation ───────────────────────────────────────
  function exportWorking() {
    if (!matches.length) { toast.error('Nothing to export'); return }
    const rows = matches.map(m => {
      const bs = idsOf(m).map(id => bookById[id]).filter(Boolean)
      return {
        'Date': ymd(m.stmt.date),
        'Type': m.stmt.type || '',
        'Party': m.stmt.party || '',
        'Reference': m.stmt.ref || '',
        'Transaction id': m.stmt.ref2 || '',
        'Money in': m.isIn ? +m.amt.toFixed(2) : '',
        'Money out': m.isIn ? '' : +m.amt.toFixed(2),
        'Status': idsOf(m).length ? 'Matched' : m.ignored ? 'Explained' : 'Needs review',
        'Matched to': bs.length ? bs.map(x => x.label).join(' + ') : (m.ignored ? m.reason : ''),
        'Why': m.why || '',
        'Suggested': !idsOf(m).length && !m.ignored && m.suggestion ? `${m.suggestion.ids.map(id => bookById[id]?.label).filter(Boolean).join(' + ')} (${m.suggestion.why})` : '',
        'Note': m.stmt.note || '',
      }
    })
    rows.push({})
    rows.push({
      'Party': 'TOTAL', 'Money in': +sum.credits.toFixed(2), 'Money out': +sum.debits.toFixed(2),
      'Status': `${sum.matchedCount} matched · ${sum.ignoredCount} explained · ${sum.unmatchedCount} to review`,
      'Matched to': `Unexplained ${sum.unexplained.toFixed(2)}`,
    })
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Reconciliation')
    // What the books hold that no bank line has been matched to
    const left = (proof?.outstanding || []).map(b => ({
      'Date': ymd(b.date), 'Record': b.label, 'Reference': b.ref || '',
      'Money in': b.dir === 'in' ? b.amount : '', 'Money out': b.dir === 'out' ? b.amount : '',
    }))
    if (left.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(left), 'In books, not on bank')
    XLSX.writeFile(wb, `reconciliation-${account.replace(/[^\w]+/g, '_')}-${ymd(sum.periodEnd) || ymd(new Date())}.xlsx`)
    toast.success('Downloaded')
  }

  // ── View / edit a saved reconciliation ──────────────────────────────────────
  function openRecon(h) {
    setViewRecon(h)
    setEditLines(Array.isArray(h.lines) ? h.lines.map(l => ({ ...l })) : [])
    setReconFilter('all')
  }

  // Book ids cleared by OTHER reconciliations (this record's own matches stay available)
  const reconciledElsewhere = useMemo(() => {
    if (!viewRecon) return reconciledIds
    const set = new Set()
    history.forEach(h => { if (h.id !== viewRecon.id) (h.cleared || []).forEach(id => set.add(id)) })
    return set
  }, [history, viewRecon, reconciledIds])

  function reconCandidates(line, idx) {
    const usedHere = new Set(editLines.flatMap((l, i) => (i === idx ? [] : idsOf(l))))
    const pool = (line.isIn ? bookIn : bookOut).filter(b => !reconciledElsewhere.has(b.id) && !usedHere.has(b.id))
    const lineDate = line.date ? new Date(line.date) : null
    return pool.sort((a, b) =>
      Math.abs(a.amount - line.amount) - Math.abs(b.amount - line.amount) ||
      daysApart(a.date, lineDate) - daysApart(b.date, lineDate)
    ).slice(0, 40)
  }

  const savedPartners = idx => cancelPartners(editLines.map(l => ({ amt: Number(l.amount) || 0, isIn: !!l.isIn, date: l.date ? dayDate(l.date) : null, open: !idsOf(l).length && !l.ignored })), idx)
  function cancelSaved(idx, other) {
    const cancelId = `cancel-${Date.now()}-${idx}`
    const settle = (l, w) => ({ ...l, ignored: true, reason: CANCEL_REASON, cancelId, why: `Cancelled out with ${w.party || w.type || 'Bank line'}, ${fmtDate(w.date)}` })
    setEditLines(ls => ls.map((l, i) => i === idx ? settle(l, ls[other]) : i === other ? settle(l, ls[idx]) : l))
  }

  async function saveReconEdits() {
    if (!viewRecon) return
    setSavingEdit(true)
    const cleared = editLines.flatMap(idsOf)
    const changes = {
      cleared,
      lines: editLines,
      matched_count: cleared.length,
      unmatched_count: editLines.filter(l => !idsOf(l).length && !l.ignored).length,
    }
    if (usingLocal || String(viewRecon.id).startsWith('local-')) {
      const arr = history.map(h => h.id === viewRecon.id ? { ...h, ...changes } : h)
      writeLocal(arr); setHistory(arr)
    } else {
      let { error } = await supabase.from('reconciliations').update(changes).eq('id', viewRecon.id)
      if (error && /lines/i.test(error.message || '')) {
        const { lines: _l, ...noLines } = changes
        error = (await supabase.from('reconciliations').update(noLines).eq('id', viewRecon.id)).error
      }
      if (error) { toast.error('Could not save: ' + error.message); setSavingEdit(false); return }
      setHistory(hs => hs.map(h => h.id === viewRecon.id ? { ...h, ...changes } : h))
    }
    setSavingEdit(false)
    setViewRecon(null)
    toast.success('Reconciliation updated')
  }

  // ── The line being decided ──────────────────────────────────────────────────
  const openIdx = matches.map((m, i) => i).filter(i => !idsOf(matches[i]).length && !matches[i].ignored)
  // Deciding a line moves on to the next open one, and round to the start after the last
  const at = openIdx.includes(cur) ? cur : (openIdx.find(i => i > cur) ?? openIdx[0] ?? -1)
  const line = at >= 0 ? matches[at] : null
  const goTo = i => { setCur(i); closePanel() }
  // A suggestion is only good while no other line has taken its record
  function suggestionFor(m, idx) {
    const g = m?.suggestion
    if (!g || !g.ids.every(id => bookById[id])) return null
    if (!g.split && matches.some((x, i) => i !== idx && idsOf(x).some(id => g.ids.includes(id)))) return null
    return g
  }
  const suggested = line ? suggestionFor(line, at) : null
  const partners = line ? partnersOf(at) : []
  const pickedTotal = picked.reduce((t, id) => t + (bookById[id]?.amount || 0), 0)
  function pickRecord(id) {
    const next = picked.includes(id) ? picked.filter(x => x !== id) : [...picked, id]
    const total = next.reduce((t, x) => t + (bookById[x]?.amount || 0), 0)
    // The exact amount needs no second click; anything else is confirmed first
    if (next.length && Math.abs(total - line.amt) < 0.01) acceptSuggestion(at, next, next.length > 1 ? `${next.length} records` : 'Matched by hand')
    else setPicked(next)
  }

  // ── The opening view ────────────────────────────────────────────────────────
  const today = dayDate(ymd(new Date()))
  const daysTo = d => Math.round((dayDate(d) - today) / dayMs)
  const cycleNote = !period.from || !period.to ? 'Choose the dates this statement covers.'
    : daysTo(period.from) > 0 ? 'This cycle has not started yet.'
      : daysTo(period.to) > 0 ? `This cycle ends in ${daysTo(period.to)} day${daysTo(period.to) === 1 ? '' : 's'}. You can upload early and check the days so far.`
        : daysTo(period.to) === 0 ? 'This cycle ends today.' : 'This cycle has ended. Your statement is ready to upload.'
  const waitedDays = b => b.date && !isNaN(b.date) ? Math.max(0, Math.round((today - dayDate(ymd(b.date))) / dayMs)) : 0
  const staleRows = unreconciled.rows.filter(b => waitedDays(b) > STALE_DAYS)
  const waitTabs = [['All', unreconciled.rows], ...unreconciled.groups.map(g => [g.name, g.rows]),
    ...(staleRows.length ? [[`Over ${STALE_DAYS} days`, staleRows]] : [])]
  const waitTab = (waitTabs.find(([k]) => k === waitFilter) || waitTabs[0])
  // Newest first. Long waits are flagged under "Needs you" and have their own tab.
  const waitRows = [...waitTab[1]].sort((a, b) => (b.date || 0) - (a.date || 0))
  const statements = [...history].sort((a, b) => String(b.period_end || '').localeCompare(String(a.period_end || '')))
  const shownStmts = (allStmts ? statements : statements.slice(0, 5)).slice().reverse()
  const stmt = history.find(h => h.id === selStmt)
  const manyAccounts = new Set(history.map(h => h.account)).size > 1
  const unfinished = statements.filter(h => h.unmatched_count > 0)
  const scrollTo = ref => setTimeout(() => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60)

  return (
    <div className="rec-page">
      <style>{`
        .rec-cards { display:grid; grid-template-columns:repeat(auto-fit, minmax(160px,1fr)); gap:12px; margin-bottom:18px; }
        .rec-card { border-radius:14px; padding:15px 17px; }
        .rec-card .v { font-size:22px; font-weight:800; letter-spacing:-0.5px; }
        .rec-card .l { font-size:12px; color:#888; font-weight:600; margin-top:3px; }
        .rec-scroll { overflow-x:auto; -webkit-overflow-scrolling:touch; }
        table.rec-table { width:100%; border-collapse:collapse; font-size:13px; min-width:720px; }
        .rec-table th { text-align:left; font-size:11px; font-weight:700; color:#999; text-transform:uppercase; letter-spacing:0.4px; padding:9px 10px; border-bottom:2px solid #f0f0f0; white-space:nowrap; }
        .rec-table td { padding:9px 10px; border-bottom:1px solid #f5f5f5; vertical-align:middle; }
        .rec-table tr.unmatched td { background:#FFFBF2; }
        .rec-table tr.rec-day td { background:#f8f7f4; border-bottom:1px solid #efece6; padding:7px 10px;
          font-size:11px; font-weight:800; color:#8a8378; text-transform:uppercase; letter-spacing:0.5px; white-space:nowrap; }
        .rec-in { color:#1D9E75; font-weight:700; }
        .rec-out { color:#E24B4A; font-weight:700; }
        .rec-pill { font-size:11px; font-weight:700; padding:3px 9px; border-radius:99px; display:inline-flex; align-items:center; gap:4px; white-space:nowrap; }
        .rec-sel { border:1px solid #ddd; border-radius:8px; padding:6px 8px; font-size:12px; font-family:inherit; max-width:230px; background:#fff; outline:none; }
        .rec-page { color:#0d1b2a; }
        /* A big monitor shows the statements and the waiting list side by side */
        @media (min-width:1800px){
          .rec-home { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:18px; align-items:start; }
        }
        .rec-page button:focus-visible, .rec-page input:focus-visible { outline:3px solid #0d1b2a; outline-offset:2px; }
        .rp, .rg, .rq { font-family:inherit; cursor:pointer; min-height:42px; font-size:13.5px; display:inline-flex; align-items:center; justify-content:center; gap:7px; }
        .rp { padding:0 18px; border:0; border-radius:12px; background:#FFA500; color:#0d1b2a; font-weight:600; }
        .rp:hover { background:#ffb52e; }
        .rg { padding:0 15px; border:1px solid #ddd7cc; border-radius:12px; background:#fff; color:#0d1b2a; font-weight:500; }
        .rg:hover, .rg.on { border-color:#0d1b2a; }
        .rq { padding:0 8px; border:0; background:none; color:#5f584d; font-weight:500; font-size:13px; text-decoration:underline; text-underline-offset:3px; }
        .rq:hover { color:#0d1b2a; }
        .rec-act { font-family:inherit; cursor:pointer; min-height:36px; padding:0 14px; border:1px solid #e6e1d8; border-radius:99px; background:#fff; color:#0d1b2a; font-size:13px; font-weight:500; white-space:nowrap; display:inline-flex; align-items:center; gap:7px; box-shadow:0 1px 2px rgba(13,27,42,.06); transition:background .15s, border-color .15s, box-shadow .15s; }
        .rec-act svg { color:#8a8174; transition:color .15s; }
        .rec-act:hover { background:#fff0d2; border-color:#FFA500; box-shadow:0 2px 8px rgba(255,165,0,.18); }
        .rec-act:hover svg { color:#8a5600; }
        .rec-act:active { transform:translateY(1px); }
        @media (max-width:640px){ .rec-act { min-height:44px; } }
        .rp:disabled, .rg:disabled { opacity:.5; cursor:not-allowed; }
        .rec-box { background:#fff; border-radius:20px; padding:24px; margin-bottom:18px; }
        .rec-box h2, .rec-hero h2 { margin:0; font-weight:600; letter-spacing:-0.01em; }
        .rec-box h2 { font-size:17px; }
        .rec-note { font-size:13.5px; color:#5f584d; line-height:1.55; }
        .rec-row { display:flex; flex-wrap:wrap; gap:18px; margin-bottom:18px; }
        .rec-row > * { margin-bottom:0; min-width:0; box-sizing:border-box; }
        .rec-hero { flex:1.5 1 440px; background:#0d1b2a; color:#fff; border-radius:20px; padding:26px; display:flex; flex-direction:column; gap:16px; }
        .rec-hero h2 { font-size:30px; line-height:1.15; margin:2px 0 6px; }
        .rec-drop { border:1.5px dashed #71808f; border-radius:14px; padding:16px 18px; display:flex; flex-wrap:wrap; gap:12px; align-items:center; justify-content:space-between; }
        .rec-drop.over { border-color:#FFA500; background:#1a2c40; }
        .rec-in-field { min-height:42px; box-sizing:border-box; border:1px solid #ddd7cc; border-radius:12px; padding:0 12px; font-size:13.5px; font-family:inherit; background:#fff; color:#0d1b2a; min-width:0; max-width:100%; }
        .rec-todo { display:flex; gap:12px; align-items:center; justify-content:space-between; padding:12px 0; border-bottom:1px solid #f0ece4; font-size:13.5px; }
        .rec-stmts { display:grid; grid-template-columns:repeat(auto-fill, minmax(190px, 1fr)); gap:10px; }
        .rec-stmt { font-family:inherit; cursor:pointer; display:flex; flex-direction:column; gap:2px; text-align:left; padding:14px; border-radius:14px; background:#fff; color:#0d1b2a; border:1px solid #ddd7cc; }
        .rec-stmt.on { box-shadow:0 0 0 1px #0d1b2a; border-color:#0d1b2a; }
        .rec-tag { align-self:flex-start; padding:3px 10px; border-radius:99px; font-size:12.5px; font-weight:500; background:#dff3ea; color:#13543d; white-space:nowrap; }
        .rec-tag.warn { background:#ffe9bd; color:#6b4300; }
        .rec-tab { font-family:inherit; cursor:pointer; min-height:40px; padding:0 14px; border:0; border-radius:12px; background:#f3efe7; color:#0d1b2a; font-size:13.5px; font-weight:500; }
        .rec-tab.on { background:#0d1b2a; color:#fff; }
        table.rec-wait { width:100%; border-collapse:collapse; font-size:13.5px; }
        .rec-wait th { text-align:left; font-size:12.5px; font-weight:500; color:#6b6459; padding:9px 12px; border-bottom:1px solid #e6e1d8; }
        .rec-wait td { padding:7px 12px; border-bottom:1px solid #f0ece4; }
        .rec-wait tr:last-child td { border-bottom:0; }
        .rec-plus { color:#13714f; font-weight:600; white-space:nowrap; font-variant-numeric:tabular-nums; }
        .rec-minus { color:#b93231; font-weight:600; white-space:nowrap; font-variant-numeric:tabular-nums; }
        .rec-queue { max-height:560px; overflow-y:auto; display:flex; flex-direction:column; gap:4px; padding:3px; }
        .rec-q { font-family:inherit; cursor:pointer; display:flex; flex-shrink:0; justify-content:space-between; align-items:center; gap:10px; text-align:left; min-height:54px; padding:8px 12px; border:0; border-radius:12px; font-size:13.5px; color:#0d1b2a; background:none; }
        .rec-q:hover { background:#f8f7f4; }
        .rec-q.on { background:#fff0d2; }
        .rec-pair { display:grid; grid-template-columns:repeat(auto-fit, minmax(230px, 1fr)); gap:14px; }
        .rec-side { border-radius:16px; padding:18px 20px; background:#f8f7f4; font-size:13.5px; line-height:1.5; overflow-wrap:anywhere; }
        .rec-side .big { font-size:24px; font-weight:600; margin:3px 0; font-variant-numeric:tabular-nums; }
        .rec-side.good { background:#dff3ea; color:#0d3b2b; }
        .rec-side.none { background:#fff0d2; color:#3f2800; }
        .rec-opts { display:flex; flex-wrap:wrap; gap:8px; }
        .rec-opts .rg { text-align:left; padding:8px 14px; }
        .rec-opts .rg.on { background:#fff0d2; }
        .rec-bar { display:flex; flex-wrap:wrap; gap:6px 14px; align-items:center; justify-content:space-between; background:#0d1b2a; color:#fff; border-radius:12px; padding:6px 8px 6px 18px; font-size:13.5px; margin-bottom:18px; }
        .rec-bar button { font-family:inherit; cursor:pointer; min-height:42px; padding:0 14px; border:0; background:none; color:#ffc65c; font-size:13.5px; font-weight:600; display:inline-flex; align-items:center; gap:6px; }
        @media (max-width:640px){
          .rec-card .v { font-size:19px; }
          .rec-box, .rec-hero { padding:18px; border-radius:16px; }
          .rec-wait thead { display:none; }
          .rec-wait tr { display:grid; grid-template-columns:minmax(0,1fr) auto; padding:8px 0; border-bottom:1px solid #f0ece4; }
          .rec-wait td { border:0; padding:3px 2px; align-self:center; }
          .rec-wait td.w-date { order:3; } .rec-wait td.w-name { order:1; } .rec-wait td.w-amt { order:2; }
          .rec-wait td.w-days { order:5; } .rec-wait td.w-act { order:4; }
        }
      `}</style>

      {!stmtTxns ? (
        <PageHeader title="Reconciliation"
          action={
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <label htmlFor="rec-account" style={{ fontSize: 13.5, color: '#5f584d' }}>Account</label>
              <input id="rec-account" className="rec-in-field" value={account} onChange={e => setAccount(e.target.value)} list="rec-accts" style={{ width: 170 }} />
              <datalist id="rec-accts">
                {[...new Set(history.map(h => h.account).filter(Boolean))].map(a => <option key={a} value={a} />)}
              </datalist>
              <button className={`rg${showSetup ? ' on' : ''}`} aria-expanded={showSetup} onClick={() => setShowSetup(x => !x)}><Settings size={15} /> Settings</button>
            </div>
          }
        />
      ) : (
        <PageHeader title={fmtRange(period.from, period.to)}
          subtitle={<span style={{ color: '#5f584d' }}>{account} · {matches.length} lines{fileName ? ` · ${fileName}` : ''}</span>}
          action={
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {sum.suggestionCount > 1 && (
                <button className="rg" onClick={acceptAllSuggestions}><CheckCircle size={15} /> Accept {sum.suggestionCount} suggestions</button>
              )}
              <button className="rg" onClick={exportWorking}><FileSpreadsheet size={15} /> Excel</button>
              <button className={`rg${showMore ? ' on' : ''}`} aria-expanded={showMore} onClick={() => setShowMore(x => !x)}>More</button>
              <button className="rg" onClick={cancelUpload}><X size={15} /> Discard</button>
              {openIdx.length > 0 && <button className="rg" onClick={finish} disabled={saving}>{saving ? 'Saving…' : 'Finish anyway'}</button>}
            </div>
          }
        />
      )}
      <input ref={fileRef} type="file" accept=".csv,.ods,.xlsx,.xls" style={{ display: 'none' }} onChange={handleUpload} />

      {loadError && (
        <div style={{ background: '#fffaf2', border: '1px solid #f3e4c8', borderRadius: 12, padding: '11px 15px', marginBottom: 16, fontSize: 13, color: '#8a6a2a', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <AlertTriangle size={15} style={{ flexShrink: 0 }} />
          <span style={{ flex: '1 1 220px' }}>Your books could not be loaded, so nothing can be matched yet. Nothing is lost. <span style={{ color: '#a9a094' }}>({loadError})</span></span>
          <Button size="sm" onClick={load}>Try again</Button>
        </div>
      )}
      {usingLocal && (
        <div style={{ background: '#EAF2FD', border: '1px solid #cfe0f5', borderRadius: 12, padding: '11px 15px', marginBottom: 16, fontSize: 12.5, color: '#2f6fc0', display: 'flex', gap: 9, alignItems: 'flex-start' }}>
          <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>Reconciliations are saved on this device only. Create a <strong>reconciliations</strong> table in Supabase to sync across devices (ask for the SQL).</span>
        </div>
      )}

      {loading ? <Spinner /> : !stmtTxns ? (
        <>
          {!settleSynced && showSetup && (
            <div className="rec-note" style={{ color: '#6b4300', marginBottom: 12 }}>
              <AlertTriangle size={13} style={{ verticalAlign: -2 }} /> These settings are saved on this device only.
            </div>
          )}
          {showSetup && (<>
          {/* Where the records begin */}
          <Card style={{ marginBottom: 18, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
              <History size={16} color={booksStart ? '#1D9E75' : '#c4bcb0'} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#0d1b2a' }}>
                  {booksStart ? `Records start ${fmtDate(booksStart)}` : 'Trading before the system'}
                </div>
                <div style={{ fontSize: 11.5, color: '#aaa', marginTop: 3, maxWidth: 560, lineHeight: 1.6 }}>
                  {booksStart
                    ? `Statement lines before this date are settled as backlog — the trading is real, but it was never recorded here, so there is nothing to match it to.`
                    : 'Set the date you began recording sales and costs here. Anything on a statement from before it gets settled as backlog instead of asking to be explained every month.'}
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <DateField type="date" value={booksStart} onChange={e => saveBooksStart(e.target.value)}
                style={{ border: '1px solid #e6e2da', borderRadius: 8, padding: '6px 10px', fontSize: 12.5, fontFamily: 'inherit' }} />
              {booksStart && <Button variant="ghost" onClick={() => saveBooksStart('')}><X size={13} /> Clear</Button>}
            </div>
          </Card>

          {/* Closing the books */}
          <Card style={{ marginBottom: 18, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
              <Lock size={16} color={lock?.lockedThrough ? '#1D9E75' : '#c4bcb0'} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#0d1b2a' }}>
                  {lock?.lockedThrough ? `Books closed up to ${fmtDate(lock.lockedThrough)}` : 'Books are open'}
                </div>
                <div style={{ fontSize: 11.5, color: '#aaa', marginTop: 3, maxWidth: 560, lineHeight: 1.6 }}>
                  {lock?.lockedThrough
                    ? 'Money dated on or before then can’t be changed, so a finished reconciliation stays right.'
                    : 'Once a month is reconciled, close it on the Month closing page. Otherwise an order edited later changes totals you have already agreed with the bank.'}
                </div>
              </div>
            </div>
            <Button variant="ghost" onClick={() => openPage('month-closing')}><Lock size={13} /> Month closing</Button>
          </Card>

          {/* Settled — real, but never on this statement */}
          {settledRows.length > 0 && (
            <Card style={{ marginBottom: 18, background: '#fbfaf8' }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#0d1b2a', display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4 }}>
                <CheckCircle size={14} color="#1D9E75" /> Settled — not in bank
              </div>
              <div style={{ fontSize: 11.5, color: '#aaa', marginBottom: 12, lineHeight: 1.6, maxWidth: 640 }}>
                These are still real costs and sales — they stay in your books and your Profit &amp; Loss. They're just marked as never reaching this bank account, so the reconciliation stops asking. Undo any to put it back.
              </div>
              <div className="rec-scroll" style={{ border: '1px solid #f2f2f2', borderRadius: 9, overflowX: 'auto' }}>
                <table className="rec-table" style={{ minWidth: 520 }}>
                  <tbody>
                    {settledRows.map(r => (
                      <tr key={r.id}>
                        <td style={{ whiteSpace: 'nowrap', color: '#999', width: 110 }}>{fmtDate(r.entry.date)}</td>
                        <td>{r.entry.label}</td>
                        <td style={{ color: '#b8740a', fontSize: 11.5 }}>{r.reason}</td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} className={/order|loan:|cash/.test(r.id) ? 'rec-in' : 'rec-out'}>
                          {money(r.entry.amount)}
                        </td>
                        <td style={{ textAlign: 'right', width: 70 }}>
                          <button onClick={() => unsettle(r.id)} title="Put back on the reconciliation list"
                            style={{ background: 'none', border: 'none', color: '#aaa', cursor: 'pointer', fontFamily: 'inherit', fontSize: 11, fontWeight: 700, textDecoration: 'underline' }}>Undo</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          </>)}

          <div className="rec-home">
          <div>
          <div className="rec-row">
            {/* The next statement, and the one thing to do about it */}
            <section className="rec-hero">
              <div>
                <div style={{ fontSize: 13.5, color: '#c3cbd5' }}>{onNextPeriod ? 'Next statement' : 'Statement dates you chose'}</div>
                <h2>{fmtRange(period.from, period.to)}</h2>
                <div style={{ fontSize: 13.5, color: '#dfe4ea' }}>{cycleNote}</div>
              </div>
              <div className={`rec-drop${dragging ? ' over' : ''}`}
                onDragOver={e => { e.preventDefault(); setDragging(true) }}
                onDragLeave={() => setDragging(false)}
                onDrop={e => { e.preventDefault(); setDragging(false); readStatement(e.dataTransfer.files[0]) }}>
                <div style={{ fontSize: 13.5 }}>
                  <div style={{ fontWeight: 600 }}>Drop your bank file here</div>
                  <div style={{ color: '#c3cbd5' }}>CSV, Excel or ODS from internet banking</div>
                </div>
                <button className="rp" onClick={() => fileRef.current.click()}><Upload size={15} /> Upload statement</button>
              </div>
              {overlapping.length > 0 && (
                <div style={{ fontSize: 13, color: '#ffd88a', lineHeight: 1.55 }}>
                  <AlertTriangle size={13} style={{ verticalAlign: -2, marginRight: 5 }} />
                  Overlaps {overlapping.map(h => fmtRange(h.period_start, h.period_end)).join(', ')}, already reconciled. Nothing matches twice, but these totals will count those days again.
                </div>
              )}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 20px' }}>
                <button className="rq" style={{ color: '#fff', padding: 0 }} aria-expanded={showDates} onClick={() => setShowDates(x => !x)}>{showDates ? 'Hide dates' : 'Change dates'}</button>
                {!onNextPeriod && <button className="rq" style={{ color: '#fff', padding: 0 }} onClick={() => setPeriod(nextPeriod)}>Back to the next statement</button>}
              </div>
              {showDates && (
                <div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', fontSize: 13.5 }}>
                    <button className="rg" aria-label="Previous cycle" onClick={() => setPeriod(p => shiftPeriod(p.from, p.to, -1))}>‹</button>
                    <DateField type="date" aria-label="From" className="rec-in-field" value={period.from} max={period.to || undefined} onChange={e => setPeriod(p => ({ ...p, from: e.target.value }))} />
                    <span>to</span>
                    <DateField type="date" aria-label="To" className="rec-in-field" value={period.to} min={period.from || undefined} onChange={e => setPeriod(p => ({ ...p, to: e.target.value }))} />
                    <button className="rg" aria-label="Next cycle" onClick={() => setPeriod(p => shiftPeriod(p.from, p.to, 1))}>›</button>
                  </div>
                  <div style={{ fontSize: 13, color: '#c3cbd5', marginTop: 8 }}>
                    A cycle runs from the {CYCLE_END_DAY + 1}th to the {CYCLE_END_DAY}th, so no day lands in two months.
                  </div>
                </div>
              )}
            </section>

            {/* Unfinished business only; empty is the goal */}
            <section className="rec-box" style={{ flex: '1 1 330px' }}>
              <h2 style={{ marginBottom: 6 }}>Needs you</h2>
              {unfinished.slice(0, 4).map(h => (
                <div key={h.id} className="rec-todo">
                  <div>
                    <div style={{ fontWeight: 600 }}>{h.unmatched_count} bank line{h.unmatched_count > 1 ? 's' : ''} never reviewed</div>
                    <div style={{ color: '#5f584d' }}>{fmtRange(h.period_start, h.period_end)}</div>
                  </div>
                  <button className="rg" onClick={() => { if (!shownStmts.some(x => x.id === h.id)) setAllStmts(true); setSelStmt(h.id); scrollTo(stmtRef) }}>Show</button>
                </div>
              ))}
              {staleRows.length > 0 && (
                <div className="rec-todo">
                  <div>
                    <div style={{ fontWeight: 600 }}>{staleRows.length} record{staleRows.length > 1 ? 's' : ''} waiting over {STALE_DAYS} days</div>
                    <div style={{ color: '#5f584d' }}>Often a typing mistake, a double entry or a failed payment</div>
                  </div>
                  <button className="rg" onClick={() => { setWaitFilter(`Over ${STALE_DAYS} days`); scrollTo(waitRef) }}>Show</button>
                </div>
              )}
              <div className="rec-note" style={{ paddingTop: 12 }}>
                {unfinished.length || staleRows.length ? 'Everything else is up to date.' : 'Nothing right now. Everything is up to date.'}
              </div>
            </section>
          </div>

          {/* Past statements */}
          <section className="rec-box" ref={stmtRef}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <h2>Statements</h2>
              {statements.length > 5 && <button className="rq" onClick={() => setAllStmts(x => !x)}>{allStmts ? 'Show the last 5' : `Show all ${statements.length}`}</button>}
            </div>
            {history.length === 0 ? <div className="rec-note">None yet. Upload a statement to start.</div> : (
              <div className="rec-stmts">
                {shownStmts.map(h => (
                  <button key={h.id} className={`rec-stmt${selStmt === h.id ? ' on' : ''}`} aria-pressed={selStmt === h.id} onClick={() => setSelStmt(x => x === h.id ? null : h.id)}>
                    <span style={{ fontSize: 13.5, fontWeight: 600 }}>{fmtRange(h.period_start, h.period_end)}</span>
                    {manyAccounts && <span style={{ fontSize: 12.5, color: '#5f584d' }}>{h.account || '—'}</span>}
                    <span style={{ fontSize: 12.5, color: '#5f584d' }}>Closed at {money(h.closing_balance)}</span>
                    <span className={`rec-tag${h.unmatched_count > 0 ? ' warn' : ''}`} style={{ marginTop: 6 }}>{h.unmatched_count > 0 ? `${h.unmatched_count} to review` : 'Complete'}</span>
                  </button>
                ))}
              </div>
            )}
            {stmt && (
              <div style={{ marginTop: 14, padding: '14px 18px', background: '#f8f7f4', borderRadius: 14, display: 'flex', flexWrap: 'wrap', gap: '10px 26px', alignItems: 'center', fontSize: 13.5 }}>
                <b style={{ fontWeight: 600 }}>{fmtRange(stmt.period_start, stmt.period_end)}</b>
                <span>Money in <span className="rec-plus">{money(stmt.statement_in)}</span></span>
                <span>Money out <span className="rec-minus">{money(stmt.statement_out)}</span></span>
                <span>{stmt.matched_count || 0} matched, {(stmt.lines || []).filter(l => l.ignored).length} explained, {stmt.unmatched_count || 0} unreviewed</span>
                <span style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginLeft: 'auto' }}>
                  <button className={stmt.unmatched_count > 0 ? 'rp' : 'rg'} onClick={() => openRecon(stmt)}>View and edit lines</button>
                  <button className="rg" onClick={() => exportSaved(stmt, stmt.lines)}><FileSpreadsheet size={15} /> Excel</button>
                  <button className="rq" onClick={() => deleteRecon(stmt)}>Delete</button>
                </span>
              </div>
            )}
          </section>

          </div>

          <div>
          {justSettled && (
            <div className="rec-bar" role="status">
              <span>{justSettled.label} settled. It stays in your books.</span>
              <button onClick={() => unsettle(justSettled.id)}><Undo2 size={15} /> Undo</button>
            </div>
          )}

          {/* In the books, not on any statement yet */}
          <section className="rec-box" ref={waitRef}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <div>
                <h2>Waiting for the bank: {unreconciled.rows.length} record{unreconciled.rows.length === 1 ? '' : 's'}</h2>
                <div className="rec-note">{unreconciled.rows.length ? `${money(unreconciled.totalIn)} in, ${money(unreconciled.totalOut)} out. Each one leaves this list when a statement matches it.` : 'Everything in your books has cleared the bank.'}</div>
              </div>
              {unreconciled.rows.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {waitTabs.map(([k, rows]) => (
                    <button key={k} className={`rec-tab${waitTab[0] === k ? ' on' : ''}`} aria-pressed={waitTab[0] === k} onClick={() => { setWaitFilter(k); setWaitLimit(25) }}>{k} {rows.length}</button>
                  ))}
                </div>
              )}
            </div>
            {waitRows.length > 0 && (
              <table className="rec-wait">
                <thead><tr><th>Date</th><th>Record</th><th>Waiting</th><th style={{ textAlign: 'right' }}>Amount</th><th style={{ textAlign: 'right' }}>Action</th></tr></thead>
                <tbody>
                  {waitRows.slice(0, waitLimit).map(b => {
                    const d = waitedDays(b)
                    return (
                      <tr key={b.id}>
                        <td className="w-date" style={{ color: '#5f584d', whiteSpace: 'nowrap' }}>{fmtDate(b.date)}</td>
                        <td className="w-name" style={{ overflowWrap: 'anywhere' }}><span style={{ fontWeight: 500 }}>{b.label}</span>{b.ref ? <span style={{ color: '#6b6459', fontSize: 12.5 }}> · {b.ref}</span> : null}</td>
                        <td className="w-days">{d > STALE_DAYS ? <span className="rec-tag warn">{d} days, check this</span> : <span style={{ color: '#5f584d' }}>{d === 0 ? 'Today' : `${d} day${d === 1 ? '' : 's'}`}</span>}</td>
                        <td className={`w-amt ${b.dir === 'in' ? 'rec-plus' : 'rec-minus'}`} style={{ textAlign: 'right' }}>{b.dir === 'in' ? '+' : '−'}{money(b.amount)}</td>
                        <td className="w-act" style={{ textAlign: 'right' }}><button className="rec-act" title="Real, but it will never be on this bank statement" onClick={() => openSettle(b)}><EyeOff size={14} /> Not in bank</button></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
            {waitRows.length > waitLimit && <button className="rg" style={{ marginTop: 12 }} onClick={() => setWaitLimit(n => n + 50)}>Show more ({waitRows.length - waitLimit})</button>}
          </section>
          </div>
          </div>
        </>
      ) : (
        <>
          {showMore && (
            <section className="rec-box" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', padding: '16px 24px' }}>
              <span style={{ fontSize: 13.5, fontWeight: 600 }}>Dates</span>
              <DateField type="date" aria-label="From" className="rec-in-field" value={period.from} onChange={e => setPeriod(p => ({ ...p, from: e.target.value }))} />
              <span className="rec-note">to</span>
              <DateField type="date" aria-label="To" className="rec-in-field" value={period.to} onChange={e => setPeriod(p => ({ ...p, to: e.target.value }))} />
              <button className="rg" onClick={reapplyPeriod}>Use these dates</button>
              <span style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginLeft: 'auto' }}>
                <button className="rg" title="Match again, keeping anything you set by hand" onClick={rerunAutoMatch}><RefreshCw size={15} /> Match again</button>
                <button className="rg" onClick={clearAllMatches}>Start over</button>
              </span>
            </section>
          )}

          {/* How far along */}
          <section className="rec-box">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 22px', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h2>{matches.length - openIdx.length} of {matches.length} lines done</h2>
              <span className="rec-note">
                {sum.matchedCount} matched, {sum.ignoredCount} explained. {openIdx.length ? `${money(sum.needsReviewIn + sum.needsReviewOut)} still to account for.` : 'Nothing left to account for.'}
              </span>
              <button className="rg" onClick={() => { setShowAll(x => !x); closePanel() }}>{showAll ? 'Back to one at a time' : `See all ${matches.length} lines`}</button>
            </div>
            <div role="progressbar" aria-valuenow={sum.progress} aria-valuemin={0} aria-valuemax={100} aria-label="Lines done" style={{ height: 10, borderRadius: 99, background: '#efeae0', overflow: 'hidden' }}>
              <div style={{ width: `${sum.progress}%`, height: '100%', borderRadius: 99, transition: 'width .3s', background: openIdx.length ? '#FFA500' : '#1D9E75' }} />
            </div>
            <div className="rec-note" style={{ marginTop: 10 }}>
              Money in {money(sum.credits)}, money out {money(sum.debits)}, closing balance {money(sum.stmtClosing)}.
              {outsideCount > 0 && ` ${outsideCount} line${outsideCount > 1 ? 's' : ''} in the file fell outside these dates and ${outsideCount > 1 ? 'were' : 'was'} left out.`}
              {sum.backlogCount > 0 && ` ${sum.backlogCount} line${sum.backlogCount > 1 ? 's' : ''} from before ${fmtDate(booksStart)} settled as backlog.`}
            </div>
          </section>

          {/* One line at a time */}
          {!showAll && line && (
            <div className="rec-row" style={{ alignItems: 'flex-start' }}>
              <section className="rec-box" style={{ flex: '1 1 270px', padding: 16 }} aria-label="Lines to review">
                <div style={{ fontSize: 13.5, fontWeight: 600, padding: '4px 10px 8px' }}>To review: {openIdx.length}</div>
                <div className="rec-queue">
                  {openIdx.map(i => (
                    <button key={i} className={`rec-q${i === at ? ' on' : ''}`} aria-current={i === at} onClick={() => goTo(i)}>
                      <span style={{ minWidth: 0 }}>
                        <span style={{ display: 'block', fontWeight: 500, overflowWrap: 'anywhere' }}>{lineName(matches[i])}</span>
                        <span style={{ fontSize: 12.5, color: '#5f584d' }}>{fmtDay(matches[i].stmt.date)}</span>
                      </span>
                      <span className={matches[i].isIn ? 'rec-plus' : 'rec-minus'}>{matches[i].isIn ? '+' : '−'}{money(matches[i].amt)}</span>
                    </button>
                  ))}
                </div>
              </section>

              <section className="rec-box" style={{ flex: '2.4 1 480px' }}>
                <div className="rec-pair">
                  <div className="rec-side">
                    <div style={{ color: '#5f584d' }}>The bank says</div>
                    <div className={`big ${line.isIn ? 'rec-plus' : 'rec-minus'}`}>{line.isIn ? '+' : '−'}{money(line.amt)}</div>
                    <div style={{ fontWeight: 500 }}>{lineName(line)}</div>
                    <div style={{ color: '#5f584d' }}>
                      {[fmtDate(line.stmt.date) + (ymd(postedOf(line.stmt)) !== ymd(line.stmt.date) ? `, posted by the bank ${fmtDate(postedOf(line.stmt))}` : ''), line.stmt.party && line.stmt.type, line.stmt.ref, line.stmt.ref2 !== line.stmt.ref && line.stmt.ref2].filter(Boolean).join(' · ')}
                    </div>
                    {line.stmt.note && <div style={{ color: '#5f584d' }}>{line.stmt.note}</div>}
                  </div>
                  {suggested ? (
                    <div className="rec-side good">
                      <div>Your books have</div>
                      <div className="big">{line.isIn ? '+' : '−'}{money(suggested.ids.reduce((t, id) => t + bookById[id].amount, 0))}</div>
                      {suggested.ids.map(id => (
                        <div key={id}><span style={{ fontWeight: 500 }}>{bookById[id].label}</span>, {fmtDate(bookById[id].date)}{isCarriedOver(bookById[id]) ? ' (last period)' : ''}</div>
                      ))}
                      <div>{suggested.why}.</div>
                    </div>
                  ) : (
                    <div className="rec-side none">
                      <div>Your books have</div>
                      <div style={{ fontSize: 19, fontWeight: 600, margin: '5px 0' }}>{partners.length ? 'Borrowed and returned?' : 'Nothing like this yet'}</div>
                      <div>{partners.length
                        ? `The same amount ${line.isIn ? 'went out' : 'came in'} on ${fmtDay(matches[partners[0].i].stmt.date)}. If this was a temporary loan, cancel the two out.`
                        : line.isIn ? 'Match it to a record yourself, or explain it. If you borrowed this and still owe it, add it on the Loans page.' : 'Record it, match it yourself, or explain it.'}</div>
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 9, marginTop: 20 }}>
                  {suggested && <button className="rp" onClick={() => acceptSuggestion(at, suggested.ids, suggested.why)}>{suggested.confidence === 'check' ? 'Yes, match anyway' : 'Yes, same money'}</button>}
                  {partners.length > 0 && <button className={`${suggested ? 'rg' : 'rp'}${panel === 'cancel' ? ' on' : ''}`} aria-expanded={panel === 'cancel'} onClick={() => openPanel('cancel')}>Cancel out</button>}
                  {!line.isIn && <button className={suggested || partners.length ? 'rg' : 'rp'} onClick={() => openAddExpense(at)}>Record as expense</button>}
                  {line.isIn && <button className="rg" disabled={saving} onClick={() => bankCashFromLine(at)}>Cash from sales</button>}
                  <button className={`rg${panel === 'match' ? ' on' : ''}`} aria-expanded={panel === 'match'} onClick={() => openPanel('match')}>Match another record</button>
                  <button className={`rg${panel === 'explain' ? ' on' : ''}`} aria-expanded={panel === 'explain'} onClick={() => openPanel('explain')}>Explain</button>
                  {openIdx.length > 1 && <button className="rq" onClick={() => goTo(openIdx[(openIdx.indexOf(at) + 1) % openIdx.length])}>Skip for now</button>}
                </div>

                {panel && (
                  <div style={{ borderTop: '1px solid #efeae0', marginTop: 20, paddingTop: 18 }}>
                    {panel === 'cancel' && <>
                      <div style={{ fontSize: 13.5, fontWeight: 600 }}>Which line cancels this one?</div>
                      <div className="rec-note" style={{ marginBottom: 10 }}>Together they come to {money(0)}. Nothing is added to your books.</div>
                      <div className="rec-opts">
                        {partners.slice(0, 12).map(p => (
                          <button key={p.i} className="rg" onClick={() => cancelOut(at, p.i)}>
                            {fmtDay(matches[p.i].stmt.date)}, {lineName(matches[p.i])}{matches[p.i].stmt.ref ? `, ${matches[p.i].stmt.ref}` : ''}, {p.isIn ? '+' : '−'}{money(p.amt)}
                          </button>
                        ))}
                      </div>
                    </>}
                    {panel === 'explain' && <>
                      <div style={{ fontSize: 13.5, fontWeight: 600, marginBottom: 10 }}>Why will this never be in your books?</div>
                      <div className="rec-opts">
                        {IGNORE_REASONS.map(x => <button key={x} className="rg" onClick={() => ignoreLine(at, x)}>{x}</button>)}
                      </div>
                      <form onSubmit={e => { e.preventDefault(); if (ownReason.trim()) ignoreLine(at, ownReason.trim()) }} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                        <input className="rec-in-field" style={{ flex: '1 1 220px' }} aria-label="Your own reason" placeholder="Or write your own reason" value={ownReason} onChange={e => setOwnReason(e.target.value)} />
                        <button type="submit" className="rg" disabled={!ownReason.trim()}>Use this reason</button>
                      </form>
                    </>}
                    {panel === 'match' && (() => {
                      const list = candidates(line, at, recSearch)
                      const shown = [...picked.map(id => bookById[id]).filter(b => b && !list.slice(0, 8).includes(b)), ...list.slice(0, 8)]
                      return <>
                        <div style={{ fontSize: 13.5, fontWeight: 600 }}>Closest records in your books</div>
                        <div className="rec-note" style={{ marginBottom: 10 }}>Pick more than one if a single transfer paid for several.</div>
                        <input className="rec-in-field" style={{ width: '100%', marginBottom: 10 }} aria-label="Search records" placeholder="Search name, invoice, reference or amount" value={recSearch} onChange={e => setRecSearch(e.target.value)} />
                        <div className="rec-opts">
                          {shown.map(b => (
                            <button key={b.id} className={`rg${picked.includes(b.id) ? ' on' : ''}`} aria-pressed={picked.includes(b.id)} onClick={() => pickRecord(b.id)}>
                              {fmtDay(b.date)}, {b.label}, {money(b.amount)}
                            </button>
                          ))}
                          {shown.length === 0 && <span className="rec-note">No open records found.</span>}
                        </div>
                        {picked.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginTop: 12 }}>
                            <span className="rec-note">Picked {money(pickedTotal)} of {money(line.amt)}, {money(Math.abs(line.amt - pickedTotal))} {pickedTotal < line.amt ? 'short' : 'over'}.</span>
                            <button className="rg" onClick={() => acceptSuggestion(at, picked, picked.length > 1 ? `${picked.length} records` : 'Matched by hand')}>Match anyway</button>
                          </div>
                        )}
                      </>
                    })()}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* Proving the balance: what matching every line does not do by itself */}
          {proof && (showAll || !line) && (
            <section className="rec-box">
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
                <div>
                  <h2 style={{ fontSize: line ? 17 : 23 }}>{line ? 'What this account should hold' : 'Every line is accounted for'}</h2>
                  <div className="rec-note">{line ? `${openIdx.length} line${openIdx.length > 1 ? 's are' : ' is'} still open, so this will move.` : 'Check the balance below, then finish.'}</div>
                </div>
                {!line && <button className="rp" onClick={finish} disabled={saving}><CheckCircle size={15} /> {saving ? 'Saving…' : 'Finish reconciliation'}</button>}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
                {[
                  ['Bank balance', proof.bank],
                  [`Plus money not landed yet (${proof.outstanding.filter(b => b.dir === 'in').length})`, proof.outIn],
                  [`Less money not taken yet (${proof.outstanding.filter(b => b.dir === 'out').length})`, proof.outOut],
                  ['Your true position', proof.books],
                ].map(([k, v], i) => (
                  <div key={i} className={`rec-side${i === 3 ? ' good' : ''}`}><div>{k}</div><div style={{ fontSize: 19, fontWeight: 600 }}>{money(v)}</div></div>
                ))}
              </div>
              {proof.olderCount > 0 && (
                <div style={{ marginTop: 12, fontSize: 11.5, color: '#888', lineHeight: 1.6 }}>
                  This account opened on {fmtDate(proof.opened)}, so {proof.olderCount} unreconciled record{proof.olderCount > 1 ? 's' : ''} from before then {proof.olderCount > 1 ? 'are' : 'is'} left out here — {proof.olderCount > 1 ? 'they belong' : 'it belongs'} to the account before it.
                </div>
              )}


              {proof.stale.length > 0 && (
                <div style={{ marginTop: 12, background: '#fffaf2', border: '1px solid #f3e4c8', borderRadius: 10, padding: '11px 13px' }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: '#8a6a2a', display: 'flex', alignItems: 'center', gap: 7, marginBottom: 7 }}>
                    <AlertTriangle size={13} color="#e6940a" />
                    {proof.stale.length} record{proof.stale.length > 1 ? 's have' : ' has'} been waiting over 60 days to clear
                  </div>
                  <div style={{ fontSize: 11.5, color: '#a9a094', marginBottom: 8, lineHeight: 1.6 }}>
                    Money that never reached the bank this long after being recorded is usually an entry made twice, an amount typed wrong, or a payment that quietly failed — not a slow payer.
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {proof.stale.slice(0, 6).map(b => (
                      <div key={b.id} style={{ display: 'flex', gap: 10, fontSize: 11.5, color: '#6b665e', flexWrap: 'wrap' }}>
                        <span style={{ color: '#bbb', minWidth: 90 }}>{fmtDate(b.date)}</span>
                        <span style={{ flex: 1, minWidth: 0 }}>{b.label}</span>
                        <span className={b.dir === 'in' ? 'rec-in' : 'rec-out'} style={{ whiteSpace: 'nowrap' }}>
                          {b.dir === 'in' ? '+' : '−'}{money(b.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {undoStack.length > 0 && (
            <div className="rec-bar" role="status">
              <span>{undoStack[undoStack.length - 1].label}</span>
              <button onClick={undoLast}><Undo2 size={15} /> Undo</button>
            </div>
          )}

          {showAll && (
          <Card>
            {/* filter + search */}
            <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap', alignItems: 'center' }}>
              {[
                ['review', `Needs review (${sum.unmatchedCount})`, '#b8740a'],
                ['all', `All (${matches.length})`, '#0d1b2a'],
                ['matched', `Matched (${sum.matchedCount})`, '#1D9E75'],
                ['ignored', `Explained (${sum.ignoredCount})`, '#7F77DD'],
              ].map(([k, label, colour]) => (
                <button key={k} onClick={() => setWorkFilter(k)}
                  style={{ padding: '7px 14px', borderRadius: 99, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700, fontFamily: 'inherit',
                    background: workFilter === k ? colour : '#f3f1ec', color: workFilter === k ? '#fff' : '#777' }}>
                  {label}
                </button>
              ))}
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search party, reference or amount…"
                style={{ marginLeft: 'auto', minWidth: 220, flex: '0 1 300px', border: '1px solid #e0e0e0', borderRadius: 9, padding: '8px 12px', fontSize: 12.5, fontFamily: 'inherit', outline: 'none' }} />
            </div>

            <div className="rec-scroll">
              <table className="rec-table">
                <thead><tr>
                  <th>Date</th><th>Bank line</th><th style={{ textAlign: 'right' }}>Amount</th><th>Matched to</th>
                </tr></thead>
                {workRows.length === 0 && (
                  <tbody><tr><td colSpan={4} style={{ textAlign: 'center', color: '#bbb', padding: '26px 0' }}>
                    {workFilter === 'review' ? 'Nothing left to review — every line is accounted for. 🎉' : 'No lines here.'}
                  </td></tr></tbody>
                )}
                {workDays.map(day => (
                <tbody key={day.key}>
                  {/* one heading per day, with what moved that day */}
                  <tr className="rec-day">
                    <td colSpan={2}>
                      {fmtDate(day.key)}
                      <span style={{ color: '#c4bcb0', fontWeight: 500 }}> · {day.rows.length} line{day.rows.length > 1 ? 's' : ''}</span>
                      {day.review > 0 && <span style={{ color: '#b8740a', fontWeight: 700 }}> · {day.review} to review</span>}
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {day.in > 0 && <span style={{ color: '#1D9E75', fontWeight: 700 }}>+{money(day.in)}</span>}
                      {day.in > 0 && day.out > 0 && <span style={{ color: '#ddd' }}> / </span>}
                      {day.out > 0 && <span style={{ color: '#E24B4A', fontWeight: 700 }}>−{money(day.out)}</span>}
                    </td>
                    <td />
                  </tr>
                  {day.rows.map(({ m, idx }) => {
                    const mine = idsOf(m)
                    const matchedRecs = mine.map(id => bookById[id]).filter(Boolean)
                    // With several records on one line, show whether they add up
                    const matchedTotal = matchedRecs.reduce((a, b) => a + b.amount, 0)
                    // …counting every line that shares the record, when one payment
                    // went out as several transfers
                    const lineTotal = mine.length === 1
                      ? matches.filter(x => idsOf(x).length === 1 && idsOf(x)[0] === mine[0]).reduce((a, x) => a + x.amt, 0) : m.amt
                    const shortBy = mine.length ? lineTotal - matchedTotal : 0
                    return (
                      <tr key={idx} className={mine.length || m.ignored ? '' : 'unmatched'}>
                        <td style={{ whiteSpace: 'nowrap', color: '#bbb', fontSize: 11.5 }}>{fmtDate(m.stmt.date)}</td>
                        <td>
                          <div style={{ fontWeight: 600, color: '#0d1b2a' }}>{m.stmt.party || m.stmt.type || 'Transaction'}</div>
                          <div style={{ fontSize: 11, color: '#aaa' }}>
                            {m.stmt.type}{m.stmt.ref ? ` · ${m.stmt.ref}` : ''}
                            {m.stmt.ref2 && m.stmt.ref2 !== m.stmt.ref ? <span style={{ color: '#d0ccc4' }}> · {m.stmt.ref2}</span> : null}
                          </div>
                        </td>
                        <td style={{ textAlign: 'right' }} className={m.isIn ? 'rec-in' : 'rec-out'}>
                          {m.isIn ? '+' : '−'}{money(m.amt)}
                        </td>
                        <td>
                          {mine.length ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              {matchedRecs.map(b => (
                                <span key={b.id} className="rec-pill" style={{ background: '#E1F5EE', color: '#1D9E75' }}>
                                  <CheckCircle size={12} /> {b.label}
                                  <button onClick={() => setMatch(idx, b.id)} title="Take this one off"
                                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#8fc4ad', padding: 0, marginLeft: 2, display: 'inline-flex' }}><X size={11} /></button>
                                </span>
                              ))}
                              {Math.abs(shortBy) > 0.01 && (
                                <span className="rec-pill" style={{ background: '#FFF3D6', color: '#b8740a' }}>
                                  {money(Math.abs(shortBy))} {shortBy > 0 ? 'still unaccounted' : 'over'}
                                </span>
                              )}
                              {/* room to add another record to the same transfer */}
                              {Math.abs(shortBy) > 0.01 && (
                                <select className="rec-sel" style={{ maxWidth: 190 }} value="" onChange={e => e.target.value && setMatch(idx, e.target.value)}>
                                  <option value="">Add another…</option>
                                  {candidates(m, idx).map(b => (
                                    <option key={b.id} value={b.id}>{money(b.amount)} · {fmtDate(b.date)} · {b.label}</option>
                                  ))}
                                </select>
                              )}
                              {m.why && (
                                <span className="rec-pill" title="Why this was matched"
                                  style={{ background: m.confidence === 'accepted' ? '#FFF3D6' : '#f3f1ec', color: m.confidence === 'accepted' ? '#b8740a' : '#999' }}>
                                  {m.why}
                                </span>
                              )}
                              <button onClick={() => clearMatches(idx)} title="Unmatch all" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ccc' }}><X size={13} /></button>
                            </span>
                          ) : m.ignored ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <span className="rec-pill" style={{ background: '#EFEDFB', color: '#7F77DD' }}><EyeOff size={12} /> {m.reason}</span>
                              {m.cancelId && <span style={{ fontSize: 12, color: '#5f584d' }}>{m.why}</span>}
                              <button onClick={() => unignore(idx)} title="Put it back for review" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ccc' }}><X size={13} /></button>
                            </span>
                          ) : (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span className="rec-pill" style={{ background: '#FFF3D6', color: '#b8740a' }}><AlertTriangle size={12} /> Needs review</span>
                              {suggestionFor(m, idx) && (
                                <button onClick={() => acceptSuggestion(idx, m.suggestion.ids, m.suggestion.why)} title={`${m.suggestion.why} — click to accept`}
                                  style={{ background: '#EFFAF4', border: '1px dashed #1D9E75', color: '#13714f', borderRadius: 99, padding: '5px 11px', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                  <Plus size={11} /> {m.suggestion.ids.map(id => bookById[id].label).join(' + ')} · {m.suggestion.why}
                                </button>
                              )}
                              <button className="rg" style={{ minHeight: 34 }} onClick={() => { setShowAll(false); goTo(idx) }}>Decide</button>
                            </span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                ))}
              </table>
            </div>
            <div style={{ fontSize: 12, color: '#aaa', marginTop: 12, lineHeight: 1.6 }}>
              Highlighted rows still need you. Click <strong>Decide</strong> to match, record, explain or cancel one out.
            </div>
          </Card>
          )}
        </>
      )}

      {/* ── View / edit a saved reconciliation ── */}
      {viewRecon && (() => {
        const matchedN = editLines.filter(l => idsOf(l).length).length
        const unmatchedN = editLines.filter(l => !idsOf(l).length && !l.ignored).length
        const shown = editLines
          .map((l, idx) => ({ l, idx }))
          .filter(({ l }) => reconFilter === 'all' ? true : reconFilter === 'matched' ? !!idsOf(l).length : (!idsOf(l).length && !l.ignored))
        // Same day-by-day grouping as the working view
        const shownDays = (() => {
          const byDay = new Map()
          shown.forEach(r => {
            const key = r.l.date || 'No date'
            if (!byDay.has(key)) byDay.set(key, { key, rows: [], in: 0, out: 0 })
            const g = byDay.get(key)
            g.rows.push(r)
            if (r.l.isIn) g.in += Number(r.l.amount) || 0; else g.out += Number(r.l.amount) || 0
          })
          return [...byDay.values()].sort((a, b) => String(a.key).localeCompare(String(b.key)))
        })()
        const dirty = JSON.stringify(editLines) !== JSON.stringify(viewRecon.lines || [])
        return (
          <Modal title={`${viewRecon.account || 'Reconciliation'} — ${fmtDate(viewRecon.period_start)} to ${fmtDate(viewRecon.period_end)}`}
            subtitle={`In ${money(viewRecon.statement_in)} · Out ${money(viewRecon.statement_out)} · Closing ${money(viewRecon.closing_balance)}`}
            onClose={() => setViewRecon(null)} width={860}>
            {/* the finished picture — what was found, what was explained, what was left */}
            {(() => {
              const ignoredN = editLines.filter(l => l.ignored).length
              const inTot = editLines.filter(l => l.isIn).reduce((s, l) => s + Number(l.amount || 0), 0)
              const outTot = editLines.filter(l => !l.isIn).reduce((s, l) => s + Number(l.amount || 0), 0)
              const accountedIn = editLines.filter(l => l.isIn && (idsOf(l).length || l.ignored)).reduce((s, l) => s + Number(l.amount || 0), 0)
              const accountedOut = editLines.filter(l => !l.isIn && (idsOf(l).length || l.ignored)).reduce((s, l) => s + Number(l.amount || 0), 0)
              const gap = editLines.length
                ? (inTot - outTot) - (accountedIn - accountedOut)
                : Number(viewRecon.statement_in || 0) - Number(viewRecon.statement_out || 0)
              const done = Math.abs(gap) < 0.01
              return (
                <div style={{ marginBottom: 16 }}>
                  <div className="rec-cards" style={{ marginBottom: 12 }}>
                    <div className="rec-card" style={{ background: '#E9F7F1' }}>
                      <div className="v" style={{ color: '#1D9E75', fontSize: 19 }}>{money(editLines.length ? inTot : viewRecon.statement_in)}</div>
                      <div className="l">Money in</div>
                    </div>
                    <div className="rec-card" style={{ background: '#FDECEC' }}>
                      <div className="v" style={{ color: '#E24B4A', fontSize: 19 }}>{money(editLines.length ? outTot : viewRecon.statement_out)}</div>
                      <div className="l">Money out</div>
                    </div>
                    <div className="rec-card" style={{ background: '#EAF2FD' }}>
                      <div className="v" style={{ color: '#2f6fc0', fontSize: 19 }}>{money(viewRecon.closing_balance)}</div>
                      <div className="l">Closing balance</div>
                    </div>
                    <div className="rec-card" style={{ background: done ? '#E9F7F1' : '#FFF6E2' }}>
                      <div className="v" style={{ color: done ? '#1D9E75' : '#b8740a', fontSize: 19 }}>{money(gap)}</div>
                      <div className="l">{done ? 'Fully reconciled' : 'Still unexplained'}</div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 12, color: '#888' }}>
                    <span className="rec-pill" style={{ background: '#E1F5EE', color: '#1D9E75' }}><CheckCircle size={11} /> {matchedN} matched</span>
                    {ignoredN > 0 && <span className="rec-pill" style={{ background: '#EFEDFB', color: '#7F77DD' }}><EyeOff size={11} /> {ignoredN} explained</span>}
                    {unmatchedN > 0
                      ? <span className="rec-pill" style={{ background: '#FFF3D6', color: '#b8740a' }}><AlertTriangle size={11} /> {unmatchedN} never reviewed</span>
                      : <span className="rec-pill" style={{ background: '#E1F5EE', color: '#1D9E75' }}>Nothing outstanding</span>}
                    <span style={{ color: '#bbb' }}>· reconciled {fmtDate(viewRecon.created_at)}</span>
                    <Button size="sm" variant="ghost" style={{ marginLeft: 'auto' }} onClick={() => exportSaved(viewRecon, editLines)}>
                      <FileSpreadsheet size={13} /> Excel
                    </Button>
                  </div>
                </div>
              )
            })()}

            {editLines.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '30px 10px', color: '#999', fontSize: 13, lineHeight: 1.7 }}>
                This reconciliation was saved before line details were stored, so only the summary is available.<br />
                {viewRecon.matched_count} transaction{viewRecon.matched_count === 1 ? '' : 's'} cleared{viewRecon.unmatched_count ? ` · ${viewRecon.unmatched_count} left unreviewed` : ''}.
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', gap: 6, marginBottom: 14, flexWrap: 'wrap', alignItems: 'center' }}>
                  {[
                    ['all', `All (${editLines.length})`],
                    ['matched', `Matched (${matchedN})`],
                    ['unmatched', `Unreviewed (${unmatchedN})`],
                  ].map(([k, label]) => (
                    <button key={k} onClick={() => setReconFilter(k)}
                      style={{ padding: '7px 14px', borderRadius: 99, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700, fontFamily: 'inherit',
                        background: reconFilter === k ? (k === 'unmatched' ? '#b8740a' : '#0d1b2a') : '#f3f1ec',
                        color: reconFilter === k ? '#fff' : '#777' }}>
                      {label}
                    </button>
                  ))}
                  {unmatchedN > 0 && reconFilter !== 'unmatched' && (
                    <span style={{ fontSize: 12, color: '#b8740a', fontWeight: 600 }}>· {unmatchedN} line{unmatchedN === 1 ? '' : 's'} still need review</span>
                  )}
                </div>
                <div className="rec-scroll" style={{ maxHeight: '48vh', overflowY: 'auto', border: '1px solid #f0f0f0', borderRadius: 12 }}>
                  <table className="rec-table" style={{ minWidth: 640 }}>
                    <thead><tr>
                      <th>Date</th><th>Bank line</th><th style={{ textAlign: 'right' }}>Amount</th><th>Matched to</th>
                    </tr></thead>
                    {shownDays.map(day => (
                    <tbody key={day.key}>
                      <tr className="rec-day">
                        <td colSpan={2}>{fmtDate(day.key)}<span style={{ color: '#c4bcb0', fontWeight: 500 }}> · {day.rows.length} line{day.rows.length > 1 ? 's' : ''}</span></td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {day.in > 0 && <span style={{ color: '#1D9E75', fontWeight: 700 }}>+{money(day.in)}</span>}
                          {day.in > 0 && day.out > 0 && <span style={{ color: '#ddd' }}> / </span>}
                          {day.out > 0 && <span style={{ color: '#E24B4A', fontWeight: 700 }}>−{money(day.out)}</span>}
                        </td>
                        <td />
                      </tr>
                      {day.rows.map(({ l, idx }) => {
                        const mine = idsOf(l)
                        const matchedRecs = mine.map(id => bookById[id]).filter(Boolean)
                        return (
                          <tr key={idx} className={mine.length || l.ignored ? '' : 'unmatched'}>
                            <td style={{ whiteSpace: 'nowrap', color: '#bbb', fontSize: 11.5 }}>{fmtDate(l.date)}</td>
                            <td>
                              <div style={{ fontWeight: 600, color: '#0d1b2a' }}>{l.party || l.type || 'Transaction'}</div>
                              <div style={{ fontSize: 11, color: '#aaa' }}>{l.type}{l.ref ? ` · ${l.ref}` : ''}</div>
                            </td>
                            <td style={{ textAlign: 'right' }} className={l.isIn ? 'rec-in' : 'rec-out'}>
                              {l.isIn ? '+' : '−'}{money(l.amount)}
                            </td>
                            <td>
                              {matchedRecs.length ? (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                  {matchedRecs.map(b => (
                                    <span key={b.id} className="rec-pill" style={{ background: '#E1F5EE', color: '#1D9E75' }}><CheckCircle size={12} /> {b.label}</span>
                                  ))}
                                  <button onClick={() => setEditLines(ls => ls.map((x, i) => i === idx ? { ...x, matchIds: [], matchId: null } : x))} title="Unmatch"
                                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ccc' }}><X size={13} /></button>
                                </span>
                              ) : mine.length ? (
                                // matched to a book entry that no longer exists
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                                  <span className="rec-pill" style={{ background: '#f5f5f5', color: '#999' }}>Matched (record deleted)</span>
                                  <button onClick={() => setEditLines(ls => ls.map((x, i) => i === idx ? { ...x, matchIds: [], matchId: null } : x))} title="Unmatch"
                                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ccc' }}><X size={13} /></button>
                                </span>
                              ) : l.ignored ? (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                                  <span className="rec-pill" style={{ background: '#EFEDFB', color: '#7F77DD' }}><EyeOff size={12} /> {l.reason || 'Explained'}</span>
                                  <button onClick={() => setEditLines(ls => ls.map((x, i) => i === idx || (l.cancelId && x.cancelId === l.cancelId) ? { ...x, ignored: false, backlog: false, reason: '', why: '', cancelId: null } : x))} title="Put it back for review"
                                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ccc' }}><X size={13} /></button>
                                </span>
                              ) : (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                                  <span className="rec-pill" style={{ background: '#FFF3D6', color: '#b8740a' }}><AlertTriangle size={12} /> Unreviewed</span>
                                  <select className="rec-sel" value="" onChange={e => { const v = e.target.value; if (v) setEditLines(ls => ls.map((x, i) => i === idx ? { ...x, matchIds: [...idsOf(x), v], matchId: idsOf(x)[0] || v } : x)) }}>
                                    <option value="">Match to…</option>
                                    {reconCandidates(l, idx).map(b => (
                                      <option key={b.id} value={b.id}>{money(b.amount)} · {fmtDate(b.date)} · {b.label}</option>
                                    ))}
                                  </select>
                                  <select className="rec-sel" aria-label="Explain" value="" onChange={e => { const v = e.target.value; if (v) setEditLines(ls => ls.map((x, i) => i === idx ? { ...x, ignored: true, backlog: v === BACKLOG_REASON, reason: v } : x)) }}>
                                    <option value="">Explain…</option>
                                    {IGNORE_REASONS.map(x => <option key={x} value={x}>{x}</option>)}
                                  </select>
                                  {savedPartners(idx).length > 0 && (
                                    <select className="rec-sel" aria-label="Cancel out" value="" onChange={e => { if (e.target.value !== '') cancelSaved(idx, Number(e.target.value)) }}>
                                      <option value="">Cancel out…</option>
                                      {savedPartners(idx).map(p => <option key={p.i} value={p.i}>{fmtDate(editLines[p.i].date)} · {editLines[p.i].party || editLines[p.i].type || 'Bank line'} · {money(p.amt)}</option>)}
                                    </select>
                                  )}
                                </span>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                    ))}
                    {shown.length === 0 && (
                      <tbody><tr><td colSpan={4} style={{ textAlign: 'center', color: '#bbb', padding: '22px 0' }}>
                        {reconFilter === 'unmatched' ? 'Nothing left to review — every line is matched. 🎉' : 'No lines here.'}
                      </td></tr></tbody>
                    )}
                  </table>
                </div>
                <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 16 }}>
                  <Button variant="ghost" onClick={() => setViewRecon(null)}>Close</Button>
                  <Button onClick={saveReconEdits} disabled={savingEdit || !dirty}>
                    {savingEdit ? 'Saving…' : dirty ? <><CheckCircle size={14} /> Save changes</> : 'No changes'}
                  </Button>
                </div>
              </>
            )}
          </Modal>
        )
      })()}

      {/* ── Settle a book entry that will never reach this bank account ── */}
      {settleTarget && (
        <Modal title="Not in bank"
          subtitle="It stays a real cost in your books — this only takes it off the reconciliation"
          onClose={() => setSettleTarget(null)} width={460}>
          <div style={{ background: '#fbfaf8', border: '1px solid #f0ece6', borderRadius: 10, padding: '11px 13px', marginBottom: 16, display: 'flex', justifyContent: 'space-between', gap: 10 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#0d1b2a' }}>{settleTarget.label}</div>
              <div style={{ fontSize: 11.5, color: '#aaa', marginTop: 2 }}>{fmtDate(settleTarget.date)}{settleTarget.ref ? ` · ${settleTarget.ref}` : ''}</div>
            </div>
            <div style={{ fontSize: 15, fontWeight: 800, whiteSpace: 'nowrap' }} className={settleTarget.dir === 'in' ? 'rec-in' : 'rec-out'}>
              {settleTarget.dir === 'in' ? '+' : '−'}{money(settleTarget.amount)}
            </div>
          </div>

          <label style={{ fontSize: 11, color: '#888', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', display: 'block', marginBottom: 8 }}>Why won't it show?</label>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginBottom: 12 }}>
            {SETTLE_REASONS.map(reason => (
              <button key={reason} onClick={() => setSettleReason(reason)}
                style={{ textAlign: 'left', padding: '10px 12px', borderRadius: 9, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12.5,
                  border: `1px solid ${settleReason === reason ? '#FFA500' : '#e6e2da'}`, background: settleReason === reason ? '#FFF8EC' : '#fff',
                  color: settleReason === reason ? '#0d1b2a' : '#666', fontWeight: settleReason === reason ? 700 : 500 }}>
                {reason}
              </button>
            ))}
          </div>
          <input value={SETTLE_REASONS.includes(settleReason) ? '' : settleReason}
            onChange={e => setSettleReason(e.target.value)} placeholder="…or write your own reason"
            style={{ width: '100%', boxSizing: 'border-box', padding: '10px 13px', border: '1px solid #e0e0e0', borderRadius: 9, fontSize: 13, fontFamily: 'inherit', marginBottom: 18 }} />

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => setSettleTarget(null)}>Cancel</Button>
            <Button onClick={confirmSettle} disabled={!settleReason.trim()}><CheckCircle size={14} /> Settle it</Button>
          </div>
        </Modal>
      )}

      {/* ── Record a missing expense straight from a bank line ── */}
      {expenseModal && (
        <Modal title="Record this as an expense"
          subtitle="Writes it into your books and matches this bank line to it"
          onClose={() => setExpenseModal(null)} width={480}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <label style={{ fontSize: 11, color: '#888', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', display: 'block', marginBottom: 5 }}>Description</label>
              <input value={expenseModal.description} onChange={e => setExpenseModal(f => ({ ...f, description: e.target.value }))}
                style={{ width: '100%', boxSizing: 'border-box', padding: '10px 13px', border: '1px solid #e0e0e0', borderRadius: 9, fontSize: 13, fontFamily: 'inherit' }} />
            </div>
            <div>
              <label style={{ fontSize: 11, color: '#888', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', display: 'block', marginBottom: 5 }}>Category</label>
              <select value={expenseModal.category} onChange={e => setExpenseModal(f => ({ ...f, category: e.target.value }))}
                style={{ width: '100%', boxSizing: 'border-box', padding: '10px 13px', border: '1px solid #e0e0e0', borderRadius: 9, fontSize: 13, fontFamily: 'inherit', background: '#fff' }}>
                {expenseCategories.map(c => <option key={c}>{c}</option>)}
              </select>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div>
                <label style={{ fontSize: 11, color: '#888', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', display: 'block', marginBottom: 5 }}>Amount</label>
                <input type="number" value={expenseModal.amount} onChange={e => setExpenseModal(f => ({ ...f, amount: e.target.value }))}
                  style={{ width: '100%', boxSizing: 'border-box', padding: '10px 13px', border: '1px solid #e0e0e0', borderRadius: 9, fontSize: 13, fontFamily: 'inherit' }} />
              </div>
              <div>
                <label style={{ fontSize: 11, color: '#888', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', display: 'block', marginBottom: 5 }}>Date</label>
                <DateField type="date" value={expenseModal.expense_date} onChange={e => setExpenseModal(f => ({ ...f, expense_date: e.target.value }))}
                  style={{ width: '100%', boxSizing: 'border-box', padding: '10px 13px', border: '1px solid #e0e0e0', borderRadius: 9, fontSize: 13, fontFamily: 'inherit' }} />
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 18 }}>
            <Button variant="ghost" onClick={() => setExpenseModal(null)}>Cancel</Button>
            <Button onClick={saveExpenseFromLine} disabled={saving || !Number(expenseModal.amount)}>
              {saving ? 'Saving…' : 'Record & match'}
            </Button>
          </div>
        </Modal>
      )}

      <Toasts toasts={toast.toasts} />
    </div>
  )
}
