import React, { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { uploadImages, SLIP } from '../lib/uploadImage'
import { localToday } from '../lib/dates'
import { logAudit } from '../lib/audit'
import { blockedByLock, getLock, isLocked } from '../lib/periodLock'
import { loanState, planOf, receivedOn, loanInCash, payInCash, dueDateOf, usualFirst, fromFirst, PAYMENT_DAY } from '../lib/loans'
import { FormStyles, Section, MoreSection, Segmented } from '../components/FormKit'
import { useSlipScan, SlipNote, RescanButton } from '../components/SlipScan'
import { PageHeader, Input, Select, Modal, Spinner, useToast, Toasts } from '../components/UI'
import { Plus, Trash2, Landmark, ChevronDown, FileText, X, Pencil, AlertTriangle, CheckCircle2, Upload, Banknote, UserPlus, Phone } from 'lucide-react'

// What the shop borrowed, what is still to pay, and every payment made. All of
// the maths — which month a payment covers, what is left, what a loan costs — is
// in lib/loans.js, which the reports use too.

const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n }
const money = n => {
  const v = Math.round(num(n) * 100) / 100
  return `MVR ${v.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const partsOf = d => String(d || '').slice(0, 10).split('-').map(Number)
const day = d => { const [y, m, n] = partsOf(d); return n ? `${n} ${MON[m - 1]} ${y}` : '' }
const monthName = d => { const [y, m] = partsOf(d); return m ? `${MONTHS[m - 1]}${y === Number(localToday().slice(0, 4)) ? '' : ` ${y}`}` : '' }
const clock = t => { const [h, m] = String(t || '').split(':').map(Number); return isNaN(m) ? '' : `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` }
const listOf = a => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0] || '')
const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`

const METHODS = ['Bank transfer', 'Cash', 'Cheque', 'Standing order', 'Other']
const LENDER_TYPES = ['Family', 'Friend', 'Bank', 'Investor', 'Business', 'Other']
const NEW_LENDER = { name: '', type: 'Family', amount: '', phone: '' }
const STATUS = {
  paid: ['Paid', 'ok'], overdue: ['Overdue', 'bad'], partial: ['Part paid', 'warn'], due: ['Due this month', 'warn'], upcoming: ['To come', ''],
}

const lendersOf = l => (Array.isArray(l.lenders) && l.lenders.length
  ? l.lenders
  : l.lender ? [{ name: l.lender, type: 'Other', amount: l.amount, phone: '' }] : [])   // older loans kept one name
const nameOf = l => l.lender || 'Lender not set'
const slipsOf = s => (Array.isArray(s) ? s : [])
const isImage = s => (s.type || '').startsWith('image/') || /^data:image/.test(s.url || '') || /\.(jpe?g|png|webp|gif)(\?|$)/i.test(s.url || '')

const emptyLoan = reference => ({
  lenders: [{ ...NEW_LENDER }], reference, amount: '', purpose: '', taken_on: '', received_date: localToday(), received_in: 'bank',
  repay_plan: 'monthly', tenure_months: '12', first_on: '', due_on: '', rate_type: 'none', profit_rate: '', extra_amount: '',
  monthly_auto: true, monthly_payment: '', notes: '', slips: [], received_slips: [],
})

export default function Loans() {
  const [loans, setLoans] = useState([])
  const [pays, setPays] = useState([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState('')
  const [open, setOpen] = useState({})            // loan id → its details are shown (or not)
  const [allMonths, setAllMonths] = useState({})
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(null)          // the loan pop-up
  const [pay, setPay] = useState(null)            // the payment pop-up: { loan, payment, …fields }
  const [settle, setSettle] = useState(null)      // { loan, on }
  const [viewSlip, setViewSlip] = useState(null)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const slip = useSlipScan()
  const toast = useToast()
  const today = localToday()

  // A slip can take a while to upload and read. What it says must only ever land
  // in the pop-up it was added to, and Undo must bring back what was there.
  const popup = useRef(0)
  const latest = useRef({})
  latest.current = { form, pay }

  useEffect(() => { load() }, [])
  async function load() {
    const [l, p] = await Promise.all([
      supabase.from('loans').select('*').order('taken_on', { ascending: false }),
      supabase.from('loan_payments').select('*'),
    ])
    // Half of it would show money as owed that was already paid
    const err = l.error || p.error
    setFailed(err ? err.message || 'No answer from the shop’s records' : '')
    if (!err) { setLoans(l.data || []); setPays(p.data || []) }
    setLoading(false)
  }

  const rows = useMemo(() => loans.map(l => ({ l, mine: pays.filter(p => p.loan_id === l.id), st: loanState(l, pays, { today, keep: p => p.principal != null }) })), [loans, pays, today])
  const live = rows.filter(r => !r.st.closed)
  const done = rows.filter(r => r.st.closed)
  const sum = (list, f) => list.reduce((s, r) => s + num(f(r)), 0)
  const accounts = useMemo(() => [...new Set(pays.map(p => (p.account || '').trim()).filter(Boolean))].sort(), [pays])

  // What to pay now: everything late, and what falls due this month
  const toPay = live.flatMap(({ l, st }) => {
    const out = []
    if (st.overdue.length) out.push({ l, late: true, amount: st.overdueAmount, on: st.overdue[0].due, text: `${st.plan === 'once' ? 'Was due' : `${count(st.overdue.length, 'payment')} late, since`} ${day(st.overdue[0].due)}` })
    const now = st.rows.find(r => r.amount > r.paid && r.status !== 'overdue')
    if (now && now.due.slice(0, 7) <= today.slice(0, 7)) out.push({ l, amount: now.amount - now.paid, on: now.due, text: `Due ${day(now.due)}${now.paid > 0 ? `, ${money(now.paid)} already paid` : ''}` })
    return out
  }).sort((a, b) => a.on.localeCompare(b.on))
  const coming = live.map(({ l, st }) => ({ l, r: st.rows.find(r => r.amount > r.paid && r.due.slice(0, 7) > today.slice(0, 7)) })).filter(x => x.r)
    .sort((a, b) => a.r.due.localeCompare(b.r.due))

  // ── Slips ───────────────────────────────────────────────────────────────────
  // Uploaded, attached, and a photo is read: what it says is filled in, and one
  // click takes it back.
  async function attach(where, files) {
    const list = Array.from(files || []).filter(f => /^image\/|\/pdf$/.test(f.type))
    if (!list.length || uploading) return
    const mine = popup.current
    setUploading(true)
    const saved = (await uploadImages(list, { prefix: 'loan', preset: SLIP })).filter(r => r.url).map(r => ({ name: r.name, type: r.type, url: r.url }))
    setUploading(false)
    if (popup.current !== mine) return
    if (!saved.length) { toast.error('The file could not be added. Try again.'); return }
    if (where === 'pay') setPay(p => ({ ...p, slips: [...p.slips, ...saved] }))
    else setForm(f => ({ ...f, [where]: [...f[where], ...saved] }))
    const photo = list.find(f => f.type.startsWith('image/'))
    if (photo && where !== 'slips') readFrom(photo, where)
  }

  async function readFrom(photo, where) {
    const mine = popup.current
    await slip.scan(photo, found => {
      if (popup.current !== mine) return null
      if (where === 'pay') {
        const p = latest.current.pay
        setPay(x => ({
          ...x, amount: found.amount != null ? String(found.amount) : x.amount, paid_on: found.date || x.paid_on,
          paid_time: found.time || x.paid_time, reference: found.reference || x.reference, account: found.account || x.account,
        }))
        return { amount: p.amount, paid_on: p.paid_on, paid_time: p.paid_time, reference: p.reference, account: p.account }
      }
      const f = latest.current.form
      setForm(x => ({ ...x, amount: found.amount != null && x.lenders.length < 2 ? String(found.amount) : x.amount, received_date: found.date || x.received_date }))
      return { amount: f.amount, received_date: f.received_date }
    })
    if (popup.current !== mine) slip.clear()
  }

  function closePopups() { popup.current += 1; slip.clear(); setForm(null); setEditing(null); setPay(null); setSettle(null) }

  // ── Add / edit a loan ───────────────────────────────────────────────────────
  function nextNo() {
    const used = loans.map(l => /^L-(\d+)$/.exec((l.reference || '').trim())).filter(Boolean).map(m => Number(m[1]))
    return `L-${String(Math.max(0, ...used) + 1).padStart(2, '0')}`
  }
  function openAdd() { closePopups(); setForm(emptyLoan(nextNo())) }
  function openEdit(l) {
    closePopups()
    setEditing(l)
    const list = lendersOf(l)
    setForm({
      lenders: list.length ? list.map(x => ({ ...NEW_LENDER, ...x })) : [{ ...NEW_LENDER }],
      reference: l.reference || '', amount: l.amount ?? '', purpose: l.purpose || '',
      taken_on: l.taken_on && l.taken_on !== receivedOn(l) ? l.taken_on : '', received_date: receivedOn(l) || today, received_in: loanInCash(l) ? 'cash' : 'bank',
      repay_plan: planOf(l), tenure_months: l.tenure_months ? String(l.tenure_months) : '12',
      first_on: planOf(l) === 'monthly' ? dueDateOf(l, 1) : '', due_on: l.due_on || '',
      rate_type: l.rate_type === 'fixed' ? 'fixed' : num(l.profit_rate) > 0 && l.rate_type !== 'none' ? l.rate_type || 'flat' : 'none',
      profit_rate: num(l.profit_rate) > 0 ? String(l.profit_rate) : '', extra_amount: num(l.extra_amount) > 0 ? String(l.extra_amount) : '',
      monthly_auto: l.monthly_auto !== false, monthly_payment: l.monthly_auto === false ? l.monthly_payment ?? '' : '',
      notes: l.notes || '', slips: slipsOf(l.slips), received_slips: slipsOf(l.received_slips),
    })
  }

  const setF = patch => setForm(f => ({ ...f, ...patch }))
  const setLender = (i, patch) => setForm(f => ({ ...f, lenders: f.lenders.map((x, n) => (n === i ? { ...x, ...patch } : x)) }))
  const several = form?.lenders.length > 1

  /** The pop-up's answers as the loan they describe. */
  function loanOf(f) {
    const plan = f.repay_plan
    const monthly = plan === 'monthly'
    const amount = f.lenders.length > 1 ? f.lenders.reduce((s, x) => s + num(x.amount), 0) : num(f.amount)
    const first = f.first_on || usualFirst(f.received_date)
    const when = monthly && first && f.received_date ? fromFirst(f.received_date, first) : { grace_months: 0, payment_day: PAYMENT_DAY }
    // The 31st shows as the 30th in a short month; it is still the 31st
    if (editing && monthly && dueDateOf(editing, 1) === first && editing.payment_day) when.payment_day = editing.payment_day
    // A percentage needs a length of time; one on what's left needs monthly payments
    const rate = plan === 'open' && f.rate_type !== 'fixed' ? 'none' : plan === 'once' && f.rate_type === 'reducing' ? 'flat' : f.rate_type
    const loan = {
      amount: Math.round(amount * 100) / 100, received_date: f.received_date || null, received_in: f.received_in, repay_plan: plan,
      tenure_months: monthly ? parseInt(f.tenure_months, 10) || null : null, ...when,
      due_on: plan === 'once' ? f.due_on || null : null,
      rate_type: rate, profit_rate: rate === 'flat' || rate === 'reducing' ? num(f.profit_rate) : 0,
      extra_amount: rate === 'fixed' ? num(f.extra_amount) : null,
      monthly_auto: !monthly || f.monthly_auto, monthly_payment: monthly && !f.monthly_auto ? num(f.monthly_payment) : 0,
    }
    const st = loanState(loan)
    return { ...loan, total_payable: st.total, monthly_payment: loan.monthly_auto ? (monthly ? st.rows[0]?.amount || 0 : 0) : loan.monthly_payment }
  }
  function problemWith(f, l) {
    if (f.lenders.some(x => !x.name.trim())) return f.lenders.length > 1 ? 'Write the name of every lender' : 'Write who lent the money'
    if (f.lenders.length > 1 && f.lenders.some(x => !(num(x.amount) > 0))) return 'Write how much each lender gave'
    if (!(l.amount > 0)) return 'Enter the amount'
    if (!l.received_date) return 'Pick the day the money came'
    if (l.received_date > today) return 'The money can’t have come on a day that hasn’t happened yet'
    if (l.repay_plan === 'monthly' && !(l.tenure_months > 0)) return 'Enter how many months it is paid over'
    if (l.repay_plan === 'monthly' && l.tenure_months > 600) return 'That is more than 50 years. Check the months.'
    if (l.repay_plan === 'monthly' && dueDateOf(l, 1) < l.received_date) return 'The first payment is before the money came'
    if (l.repay_plan === 'monthly' && !l.monthly_auto && !(l.monthly_payment > 0)) return 'Enter the monthly amount'
    if (l.repay_plan === 'once' && !l.due_on) return 'Pick the day it is paid back'
    if (l.repay_plan === 'once' && l.due_on < l.received_date) return 'The day it is paid back is before the money came'
    if (l.rate_type === 'fixed' && !(l.extra_amount > 0)) return 'Enter the extra amount, or choose “Nothing extra”'
    if ((l.rate_type === 'flat' || l.rate_type === 'reducing') && !(l.profit_rate > 0)) return 'Enter the percentage, or choose “Nothing extra”'
    return ''
  }

  async function saveLoan() {
    if (saving) return
    const l = loanOf(form), wrong = problemWith(form, l)
    if (wrong) { toast.error(wrong); return }
    const moneyChanged = !editing || num(editing.amount) !== l.amount || receivedOn(editing) !== l.received_date || loanInCash(editing) !== loanInCash(l)
    if (moneyChanged) {
      if (await blockedByLock(l.received_date, { action: editing ? 'change its money' : 'add this loan' })) return
      if (editing && await blockedByLock(receivedOn(editing), { action: 'change its money' })) return
    }
    const lenders = form.lenders.map(x => ({ name: x.name.trim(), type: x.type || 'Other', amount: form.lenders.length > 1 ? num(x.amount) : l.amount, phone: (x.phone || '').trim() }))
    setSaving(true)
    const payload = {
      ...l, lenders,
      lender: lenders.map(x => x.name).join(', '),   // every report reads the names here
      reference: form.reference.trim() || nextNo(), purpose: form.purpose.trim() || null, taken_on: form.taken_on || l.received_date,
      notes: form.notes.trim() || null, slips: form.slips, received_slips: form.received_slips,
    }
    const { error } = editing ? await supabase.from('loans').update(payload).eq('id', editing.id) : await supabase.from('loans').insert(payload)
    // A new amount or cost changes what each payment was for
    const split = error || !editing ? null : await saveSplits({ ...editing, ...payload }, pays.filter(p => p.loan_id === editing.id))
    setSaving(false)
    if (error) { toast.error('Not saved: ' + error.message); return }
    logAudit(editing ? 'update' : 'create', 'loan', `${payload.reference} · ${payload.lender}`, { amount: l.amount, received: l.received_date, in: l.received_in, plan: l.repay_plan, total: l.total_payable })
    if (split) toast.error('The loan is saved, but the loan cost of its payments is not: ' + split)
    else toast.success(editing ? 'Loan updated' : 'Loan added')
    closePopups(); load()
  }

  /**
   * Keeps each payment's split (money borrowed / loan cost) true after something
   * changed. A payment in a closed month keeps the split it was closed with; one
   * just added ('new') was saved with its own.
   * @returns the first error, or ''
   */
  async function saveSplits(loan, list) {
    const lock = await getLock()
    const keep = p => isLocked(p.paid_on, lock)
    const before = new Map(list.map(p => [p.id, p]))
    const changed = loanState(loan, list, { keep }).payments.filter(p => {
      const was = before.get(p.id)
      return p.id !== 'new' && !keep(p) && (was.principal == null || num(was.principal) !== p.principal || num(was.profit) !== p.profit)
    })
    const res = await Promise.all(changed.map(p => supabase.from('loan_payments').update({ principal: p.principal, profit: p.profit }).eq('id', p.id)))
    return res.find(r => r.error)?.error.message || ''
  }

  async function delLoan({ l, mine }) {
    const dates = [receivedOn(l), ...mine.map(p => p.paid_on), l.status === 'closed' ? l.settled_on : ''].filter(Boolean).sort()
    if (await blockedByLock(dates[0], { action: 'delete this loan' })) return
    if (!window.confirm(`Delete the ${money(l.amount)} loan from ${nameOf(l)}${mine.length ? ` and its ${count(mine.length, 'payment')}` : ''}? This can’t be undone.`)) return
    // Its payments go with it, in one step, so nothing is left half deleted
    const { error } = await supabase.from('loans').delete().eq('id', l.id)
    if (error) { toast.error('Not deleted: ' + error.message); return }
    logAudit('delete', 'loan', `${l.reference || 'Loan'} · ${nameOf(l)}`, { amount: num(l.amount), payments: mine.length })
    toast.success('Loan deleted'); load()
  }

  async function saveSettled(loan, on) {
    if (saving) return
    if (on && on < receivedOn(loan)) { toast.error('That is before the money came'); return }
    if (await blockedByLock(on || loan.settled_on, { action: on ? 'settle this loan on that day' : 'reopen this loan' })) return
    setSaving(true)
    const patch = { status: on ? 'closed' : 'active', settled_on: on || null }
    const { error } = await supabase.from('loans').update(patch).eq('id', loan.id)
    const split = error ? '' : await saveSplits({ ...loan, ...patch }, pays.filter(p => p.loan_id === loan.id))
    setSaving(false)
    if (error) { toast.error('Not saved: ' + error.message); return }
    logAudit('update', 'loan', `${loan.reference || 'Loan'} · ${nameOf(loan)} ${on ? 'settled' : 'reopened'}`, patch)
    if (split) toast.error('Saved, but the loan cost of its payments is not: ' + split)
    else toast.success(on ? 'Loan settled' : 'Loan reopened')
    closePopups(); load()
  }

  // ── Payments ────────────────────────────────────────────────────────────────
  function openPay(l, amount) {
    closePopups()
    const last = pays.filter(p => p.loan_id === l.id).sort((a, b) => String(b.paid_on).localeCompare(String(a.paid_on)))[0]
    setPay({
      loan: l, payment: null, amount: amount ? amount.toFixed(2) : '', paid_on: today, paid_time: '',
      method: last?.method || 'Bank transfer', account: last?.account || accounts[0] || '', reference: '', notes: '', slips: [],
    })
  }
  function openPayment(l, p) {
    closePopups()
    setPay({
      loan: l, payment: p, amount: String(num(p.amount)), paid_on: String(p.paid_on || today).slice(0, 10), paid_time: p.paid_time || '',
      method: p.method || 'Bank transfer', account: p.account || '', reference: p.reference || '', notes: p.notes || '', slips: slipsOf(p.slips),
    })
  }
  const setP = patch => setPay(p => ({ ...p, ...patch }))

  /** The payment in the pop-up, with the loan as it was before it and is after it. */
  const draft = useMemo(() => {
    if (!pay) return null
    const others = pays.filter(p => p.loan_id === pay.loan.id && p.id !== pay.payment?.id)
    const row = { ...(pay.payment || {}), id: pay.payment?.id || 'new', loan_id: pay.loan.id, amount: Math.round(num(pay.amount) * 100) / 100, paid_on: pay.paid_on, paid_time: pay.paid_time }
    const opts = { today: pay.paid_on || today }
    const after = loanState(pay.loan, [...others, row], opts)
    return { others, row, before: loanState(pay.loan, others, opts), after, mine: after.payments.find(p => p.id === row.id) }
  }, [pay, pays, today])

  async function savePayment() {
    if (saving) return
    const { loan, payment: was } = pay
    const { row, others } = draft
    if (!(row.amount > 0)) { toast.error('Enter the amount'); return }
    if (!pay.paid_on) { toast.error('Pick the day it was paid'); return }
    if (pay.paid_on > today) { toast.error('Record it on the day it is paid, not before'); return }
    if (pay.paid_on < receivedOn(loan)) { toast.error(`The money only came on ${day(receivedOn(loan))}`); return }
    const cash = payInCash({ method: pay.method })
    if (!was || num(was.amount) !== row.amount || was.paid_on !== pay.paid_on || payInCash(was) !== cash) {
      if (await blockedByLock(pay.paid_on, { action: was ? 'change this payment' : 'record this payment' })) return
      if (was && await blockedByLock(was.paid_on, { action: 'change this payment' })) return
    }
    if (!was && others.some(p => num(p.amount) === row.amount && p.paid_on === pay.paid_on)
      && !window.confirm(`You already recorded ${money(row.amount)} to ${nameOf(loan)} on ${day(pay.paid_on)}. Is this another payment?`)) return
    if (draft.after.over >= 1
      && !window.confirm(`This is ${money(draft.after.over)} more than is left on the loan. Save it anyway? The extra counts as a cost of the loan.`)) return
    setSaving(true)
    const lock = await getLock()
    const mine = loanState(loan, [...others, row], { keep: p => p.id !== 'new' && isLocked(p.paid_on, lock) }).payments.find(p => p.id === row.id)
    const payload = {
      loan_id: loan.id, amount: row.amount, principal: mine.principal, profit: mine.profit, paid_on: pay.paid_on, paid_time: pay.paid_time || null,
      due_date: draft.after.rows.find(r => r.n === mine.covers[0])?.due || null, method: pay.method, account: cash ? null : pay.account.trim() || null,
      reference: pay.reference.trim() || null, notes: pay.notes.trim() || null, slips: pay.slips,
    }
    const { error } = was ? await supabase.from('loan_payments').update(payload).eq('id', was.id) : await supabase.from('loan_payments').insert(payload)
    const split = error ? '' : await saveSplits(loan, [...others, { ...row, ...payload }])
    setSaving(false)
    if (error) { toast.error('Not saved: ' + error.message); return }
    logAudit(was ? 'update' : 'payment', 'loan_payment', `${money(row.amount)} to ${nameOf(loan)}${loan.reference ? ' · ' + loan.reference : ''}`, { amount: row.amount, paid_on: pay.paid_on, method: pay.method, reference: payload.reference })
    if (split) toast.error('The payment is saved, but the loan cost of the others is not: ' + split)
    else toast.success(draft.after.closed && !draft.before.closed ? 'Saved. This loan is fully paid back' : was ? 'Payment updated' : 'Payment recorded')
    closePopups(); load()
  }

  async function delPayment(l, p) {
    if (await blockedByLock(p.paid_on, { action: 'delete this payment' })) return
    if (!window.confirm(`Delete the ${money(p.amount)} payment of ${day(p.paid_on)}? This can’t be undone.`)) return
    const { error } = await supabase.from('loan_payments').delete().eq('id', p.id)
    if (error) { toast.error('Not deleted: ' + error.message); return }
    const split = await saveSplits(l, pays.filter(x => x.loan_id === l.id && x.id !== p.id))
    logAudit('delete', 'loan_payment', `${money(p.amount)} on ${p.paid_on} · ${nameOf(l)}`, { amount: num(p.amount), reference: p.reference || null })
    if (split) toast.error('Deleted, but the loan cost of the other payments is not updated: ' + split)
    else toast.success('Payment deleted')
    closePopups(); load()
  }

  // ── The page ────────────────────────────────────────────────────────────────
  if (loading) return <Spinner />
  const paidBack = sum(rows, r => r.st.paid), toGo = sum(live, r => r.st.left)
  const late = sum(live, r => r.st.overdueAmount)
  const share = toGo > 0 ? Math.min(99, Math.round((paidBack / (paidBack + toGo)) * 100)) : 100

  const card = r => {
    const { l, mine, st } = r
    const shown = open[l.id] ?? (!st.closed && live.length === 1)
    const list = lendersOf(l)
    const paidRows = st.rows.filter(x => x.status === 'paid').length
    const pct = st.closed ? 100 : st.total > 0 ? Math.min(100, (st.paid / st.total) * 100) : 0
    const tag = st.settled ? ['Settled', 'ok'] : st.closed ? ['Paid back', 'ok'] : st.overdue.length ? ['Overdue', 'bad'] : ['On track', 'ok']
    const next = st.next
    const from = allMonths[l.id] || st.rows.length <= 14 ? 0 : Math.max(0, Math.min(st.rows.length - 12, st.rows.findIndex(x => x.status !== 'paid') - 1))
    const months = allMonths[l.id] || st.rows.length <= 14 ? st.rows : st.rows.slice(from, from + 12)
    return (
      <section className="ln-card" key={l.id} aria-label={`Loan from ${nameOf(l)}`}>
        <div className="ln-head">
          <span className="ln-ico" aria-hidden="true"><Landmark size={20} /></span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2>{list.length > 2 ? `${list[0].name} and ${list.length - 1} others` : listOf(list.map(x => x.name)) || nameOf(l)} <span className={`ln-tag ${tag[1]}`}>{tag[0]}</span></h2>
            <div className="ln-note">{[l.reference, l.purpose, `${money(l.amount)} received ${day(receivedOn(l))}${loanInCash(l) ? ' in cash' : ''}`].filter(Boolean).join(' · ')}</div>
          </div>
          <div className="ln-acts">
            {!st.closed && <button type="button" className="ln-go" onClick={() => openPay(l, st.overdueAmount || (next ? next.amount - next.paid : 0))}><Banknote size={16} /> Record payment</button>}
            <button type="button" className="ln-btn" onClick={() => openEdit(l)}><Pencil size={15} /> Edit</button>
          </div>
        </div>

        <div className="ln-nums">
          <div><span>Left to pay</span><b>{money(st.left)}</b></div>
          <div><span>Paid back</span><b>{money(st.paid)}</b></div>
          {st.cost > 0 && <div><span>Cost of the loan</span><b>{money(st.cost)}</b></div>}
          {!st.closed && (st.overdue.length
            ? <div className="bad"><span>Overdue since {day(st.overdue[0].due)}</span><b>{money(st.overdueAmount)}</b></div>
            : next ? <div><span>Next, {day(next.due)}</span><b>{money(next.amount - next.paid)}</b></div>
              : <div><span>When</span><b>No date agreed</b></div>)}
          {st.closed && <div><span>{st.settled ? 'Settled' : 'Last payment'}</span><b>{day(st.settled ? l.settled_on : st.payments[st.payments.length - 1]?.paid_on) || '—'}</b></div>}
        </div>
        <div className="ln-bar" role="img" aria-label={`${Math.round(pct)}% paid back`}><i style={{ width: `${pct}%` }} /></div>
        <button type="button" className="ln-fold" aria-expanded={shown} onClick={() => setOpen(o => ({ ...o, [l.id]: !shown }))}>
          <span>{st.plan === 'monthly' ? `${paidRows} of ${count(st.rows.length, 'monthly payment')} done` : mine.length ? `${count(mine.length, 'payment')} made` : 'Nothing paid yet'}</span>
          <span className="ln-fold-t">{shown ? 'Hide details' : 'Show details'} <ChevronDown size={16} style={{ transform: shown ? 'rotate(180deg)' : 'none' }} /></span>
        </button>

        {shown && (
          <div className="ln-more">
            {st.plan === 'monthly' && st.rows.length > 0 && (
              <div className="ln-part">
                <h3>Month by month</h3>
                <table className="ln-t">
                  <thead><tr><th>Due</th><th>To pay</th><th>Paid</th><th className="opt">Left after</th><th>Status</th></tr></thead>
                  <tbody>
                    {months.map(x => (
                      <tr key={x.n} className={x.status}>
                        <td>{day(x.due)}</td>
                        <td>{money(x.amount)}</td>
                        <td>{x.paid > 0 ? money(x.paid + x.extra) : '—'}{x.extra > 0 && <small>{money(x.extra)} extra</small>}</td>
                        <td className="opt">{money(x.left)}</td>
                        <td><span className={`ln-tag ${STATUS[x.status][1]}`}>{STATUS[x.status][0]}</span>{x.status === 'overdue' && x.paid > 0 && <small>{money(x.amount - x.paid)} short</small>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {st.rows.length > 14 && <button type="button" className="ln-link" onClick={() => setAllMonths(a => ({ ...a, [l.id]: !a[l.id] }))}>{allMonths[l.id] ? 'Show fewer months' : `Show all ${st.rows.length} months`}</button>}
              </div>
            )}

            <div className={st.plan === 'monthly' ? 'ln-side' : 'ln-side two'}>
            <div className="ln-part">
              <h3>Payments made</h3>
              {!st.payments.length && <div className="ln-note">None yet. Record one each time you pay, and it goes to the oldest month still owing.</div>}
              {[...st.payments].reverse().map(p => {
                const on = p.covers.map(n => monthName(st.rows.find(x => x.n === n)?.due)).filter(Boolean)
                return (
                  <div className="ln-pay" key={p.id}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="ln-pay-t"><b>{money(p.amount)}</b> <span>{day(p.paid_on)}{p.paid_time ? `, ${clock(p.paid_time)}` : ''}</span></div>
                      <div className="ln-note">
                        {[st.plan === 'monthly' && on.length > 0 && `For ${on.length > 3 ? `${on[0]} to ${on[on.length - 1]}` : listOf(on)}`, p.method, p.account, p.reference && `Ref ${p.reference}`].filter(Boolean).join(' · ')}
                        {p.profit > 0 && <div>{money(p.principal)} off the loan, {money(p.profit)} loan cost</div>}
                        {p.notes && <div>{p.notes}</div>}
                      </div>
                      <Slips slips={slipsOf(p.slips)} onView={setViewSlip} />
                    </div>
                    <button type="button" className="ln-x" aria-label={`Edit the payment of ${day(p.paid_on)}`} title="Edit" onClick={() => openPayment(l, mine.find(x => x.id === p.id))}><Pencil size={15} /></button>
                    <button type="button" className="ln-x bad" aria-label={`Delete the payment of ${day(p.paid_on)}`} title="Delete" onClick={() => delPayment(l, p)}><Trash2 size={15} /></button>
                  </div>
                )
              })}
            </div>

            <div className="ln-part">
              <h3>About this loan</h3>
              <dl className="ln-dl">
                {list.map((x, i) => (
                  <React.Fragment key={i}>
                    <dt>{i ? '' : list.length > 1 ? 'Lenders' : 'Lender'}</dt>
                    <dd>{x.name}{x.type ? `, ${x.type.toLowerCase()}` : ''}{list.length > 1 && num(x.amount) > 0 ? `, ${money(x.amount)}` : ''}{x.phone && <> <a href={`tel:${x.phone}`}><Phone size={12} /> {x.phone}</a></>}</dd>
                  </React.Fragment>
                ))}
                <dt>Paid back</dt>
                <dd>{st.plan === 'monthly' ? `Monthly, ${count(st.rows.length, 'month')}${l.monthly_auto === false ? `, ${money(l.monthly_payment)} a month set by you` : ''}` : st.plan === 'once' ? `All at once on ${day(l.due_on)}` : 'No date agreed'}</dd>
                <dt>Cost</dt>
                <dd>{st.letGo > 0 ? `Settled with ${money(st.letGo)} not paid` : l.rate_type === 'fixed' ? `${money(l.extra_amount)} extra` : num(l.profit_rate) > 0 && l.rate_type !== 'none' ? `${num(l.profit_rate)}% a year on ${l.rate_type === 'reducing' ? 'what is still owed' : 'the full amount'}${st.costPaid > 0 ? `, ${money(st.costPaid)} paid so far` : ''}` : 'Nothing extra'}</dd>
                {l.taken_on && l.taken_on !== receivedOn(l) && <><dt>Agreed on</dt><dd>{day(l.taken_on)}</dd></>}
                {l.notes && <><dt>Notes</dt><dd>{l.notes}</dd></>}
              </dl>
              {slipsOf(l.received_slips).length > 0 && <><div className="ln-note" style={{ marginTop: 12 }}>Slip for the money received</div><Slips slips={l.received_slips} onView={setViewSlip} /></>}
              {slipsOf(l.slips).length > 0 && <><div className="ln-note" style={{ marginTop: 12 }}>Loan documents</div><Slips slips={l.slips} onView={setViewSlip} /></>}
              <div className="ln-end">
                {st.settled ? <button type="button" className="ln-btn" onClick={() => saveSettled(l, null)} disabled={saving}>Reopen this loan</button>
                  : !st.closed && <button type="button" className="ln-btn" onClick={() => { closePopups(); setSettle({ loan: l, on: today }) }}><CheckCircle2 size={15} /> Mark as settled</button>}
                <button type="button" className="ln-btn bad" onClick={() => delLoan(r)}><Trash2 size={15} /> Delete loan</button>
              </div>
            </div>
            </div>
          </div>
        )}
      </section>
    )
  }

  const plan = form && loanOf(form)
  const view = form && loanState({ id: editing?.id, ...plan }, editing ? pays.filter(p => p.loan_id === editing.id) : [], { today })
  const full = form && loanState(plan)
  const first = full?.rows[0], last = full?.rows[full.rows.length - 1]
  const more = form ? [form.purpose, form.notes, form.slips.length, form.taken_on && form.taken_on !== form.received_date, !several && form.lenders[0].phone].filter(Boolean).length : 0

  return (
    <div className="ln">
      <Styles />
      <PageHeader title="Loans" subtitle="Money the shop borrowed, and paying it back"
        action={<button type="button" className="ln-go" onClick={openAdd} disabled={!!failed}><Plus size={17} /> Add a loan</button>} />

      {failed ? (
        <section className="ln-card ln-empty">
          <AlertTriangle size={30} color="#b93231" aria-hidden="true" />
          <h2>Your loans could not be loaded</h2>
          <div className="ln-note">Nothing is lost. {failed}</div>
          <button type="button" className="ln-go" onClick={() => { setLoading(true); load() }}>Try again</button>
        </section>
      ) : !rows.length ? (
        <section className="ln-card ln-empty">
          <span className="ln-ico"><Landmark size={22} /></span>
          <h2>No loans</h2>
          <div className="ln-note">When the shop borrows money, add it here. This page then tells you what to pay and when, and your reports count it as money owed, not as sales.</div>
          <button type="button" className="ln-go" onClick={openAdd}><Plus size={17} /> Add a loan</button>
        </section>
      ) : (
        <>
          <div className="ln-top">
            <section className="ln-owe">
              <span>You still owe</span>
              <strong>{money(toGo)}</strong>
              <div className="ln-bar" role="img" aria-label={`${share}% of all loans paid back`}><i style={{ width: `${share}%` }} /></div>
              <span style={{ marginTop: 6 }}>{share}% paid back</span>
              <div className="ln-owe-n">
                <div><span>Borrowed</span><b>{money(sum(rows, r => r.st.borrowed))}</b></div>
                <div><span>Paid back</span><b>{money(paidBack)}</b></div>
                <div><span>Cost of loans</span><b>{money(sum(rows, r => r.st.cost))}</b></div>
              </div>
            </section>
            <section className="ln-card ln-now">
              <h2>{toPay.length ? 'To pay now' : live.length ? 'Nothing to pay this month' : 'All paid back'}</h2>
              {late > 0 && <div className="ln-late"><AlertTriangle size={16} aria-hidden="true" /> {money(late)} is overdue</div>}
              {toPay.map((x, i) => (
                <div className="ln-row" key={i}>
                  <div style={{ flex: 1, minWidth: 0 }}><b>{nameOf(x.l)}</b><div className={x.late ? 'ln-note bad' : 'ln-note'}>{x.text}</div></div>
                  <b className="n">{money(x.amount)}</b>
                  <button type="button" className="ln-btn" onClick={() => openPay(x.l, x.amount)}>Pay</button>
                </div>
              ))}
              {coming.length > 0 && <div className="ln-note" style={{ marginTop: toPay.length ? 12 : 6 }}>
                {toPay.length ? 'After that' : 'Next'}: {coming.slice(0, 2).map(x => `${money(x.r.amount - x.r.paid)} to ${nameOf(x.l)} on ${day(x.r.due)}`).join(', then ')}.
              </div>}
              {!toPay.length && !coming.length && live.length > 0 && <div className="ln-note" style={{ marginTop: 6 }}>These loans have no date agreed. Pay them back when you can.</div>}
            </section>
          </div>
          {live.map(card)}
          {done.length > 0 && (
            <details className="ln-done" open={!live.length}>
              <summary>Paid back <span className="ln-tag ok">{done.length}</span> <ChevronDown size={17} aria-hidden="true" /></summary>
              {done.map(card)}
            </details>
          )}
        </>
      )}

      {/* ── Add / edit a loan ── */}
      {form && (
        <Modal title={editing ? 'Edit loan' : 'Add a loan'} subtitle={editing ? [editing.reference, nameOf(editing)].filter(Boolean).join(' · ') : 'Who lent it, how it is paid back, and what it costs'} onClose={closePopups} width={1000} noBackdropClose stickyHead tint
          footer={
            <div className="fk-foot">
              <span className="info">To pay back <b>{money(full.total)}</b></span>
              <button type="button" className="ghost" onClick={closePopups}>Cancel</button>
              <button type="button" onClick={saveLoan} disabled={saving || uploading}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Add loan'}</button>
            </div>
          }>
          <div className="fk">
            <FormStyles />
            <SlipNote ocr={slip.ocr} onDismiss={slip.clear} onUndo={() => slip.undo(setF)} />
            <div className="fk-cols side-right">
              <div className="fk-col">
                <Section title="1. Who lent it, and how much" action={<button type="button" className="fk-btn" onClick={() => setForm(f => ({ ...f, lenders: [...(f.lenders.length === 1 ? [{ ...f.lenders[0], amount: f.amount }] : f.lenders), { ...NEW_LENDER }] }))}><UserPlus size={15} /> Another lender</button>}>
                  {form.lenders.map((x, i) => (
                    <div key={i} className={several ? 'fk-item' : ''}>
                      <div className="fk-grid">
                        <Input label="Lender’s name *" value={x.name} onChange={e => setLender(i, { name: e.target.value })} placeholder="e.g. Ahmed, or BML" />
                        <Select label="Who are they" value={x.type} options={LENDER_TYPES} onChange={e => setLender(i, { type: e.target.value })} />
                        {several && <Input label="They gave (MVR) *" type="number" min="0" step="0.01" inputMode="decimal" value={x.amount} onChange={e => setLender(i, { amount: e.target.value })} />}
                        {several && <Input label="Phone" value={x.phone} onChange={e => setLender(i, { phone: e.target.value })} inputMode="tel" />}
                      </div>
                      {several && <button type="button" className="ln-link" onClick={() => setForm(f => { const left = f.lenders.filter((_, n) => n !== i); return { ...f, lenders: left, amount: left.length === 1 ? left[0].amount : f.amount } })}>Remove this lender</button>}
                    </div>
                  ))}
                  <div className="fk-grid" style={{ marginTop: 14 }}>
                    {several
                      ? <div><div className="ln-lab">Amount borrowed</div><div className="ln-total">{money(plan.amount)}</div></div>
                      : <Input label="Amount borrowed (MVR) *" type="number" min="0" step="0.01" inputMode="decimal" value={form.amount} onChange={e => setF({ amount: e.target.value })} />}
                    <Input label="Day the money came *" type="date" max={today} value={form.received_date} onChange={e => setF({ received_date: e.target.value })} />
                  </div>
                  <div className="ln-lab" style={{ marginTop: 14 }}>Where did the money go?</div>
                  <Segmented label="Where did the money go" value={form.received_in} onChange={k => setF({ received_in: k })} options={[['bank', 'Into the bank'], ['cash', 'Cash in hand']]} />
                </Section>

                <Section title="2. How it is paid back">
                  <Segmented fill label="How it is paid back" value={form.repay_plan} onChange={k => setF({ repay_plan: k })} options={[['monthly', 'Every month'], ['once', 'All at once'], ['open', 'When I can']]} />
                  {form.repay_plan === 'monthly' && (
                    <>
                      <div className="fk-grid" style={{ marginTop: 16 }}>
                        <Input label="Over how many months *" type="number" min="1" step="1" inputMode="numeric" value={form.tenure_months} onChange={e => setF({ tenure_months: e.target.value })} />
                        <Input label="First payment on *" type="date" min={form.received_date} value={form.first_on || usualFirst(form.received_date)} onChange={e => setF({ first_on: e.target.value })} />
                      </div>
                      <label className="fk-switch" style={{ marginTop: 12 }}>
                        <input type="checkbox" checked={!form.monthly_auto} onChange={e => { const own = e.target.checked; setForm(f => ({ ...f, monthly_auto: !own, monthly_payment: own ? f.monthly_payment || (first ? first.amount.toFixed(2) : '') : f.monthly_payment })) }} />
                        <span>I’ll set the monthly amount myself</span>
                      </label>
                      {!form.monthly_auto && <Input label="Monthly amount (MVR) *" type="number" min="0" step="0.01" inputMode="decimal" value={form.monthly_payment} onChange={e => setF({ monthly_payment: e.target.value })} style={{ marginTop: 10 }} />}
                    </>
                  )}
                  {form.repay_plan === 'once' && <Input label="Paid back on *" type="date" min={form.received_date} value={form.due_on} onChange={e => setF({ due_on: e.target.value })} style={{ marginTop: 16 }} />}
                  {form.repay_plan === 'open' && <div className="fk-note" style={{ marginTop: 14 }}>No date and no reminders. Record a payment whenever you pay some back.</div>}
                </Section>

                <Section title="3. What it costs">
                  <Segmented fill label="What it costs" value={plan.rate_type === 'reducing' ? 'flat' : plan.rate_type} onChange={k => setF({ rate_type: k })}
                    options={[['none', 'Nothing extra'], ['fixed', 'A fixed amount'], ...(form.repay_plan === 'open' ? [] : [['flat', '% a year']])]} />
                  {plan.rate_type === 'fixed' && <Input label="Extra to pay, on top of what you borrowed (MVR) *" type="number" min="0" step="0.01" inputMode="decimal" value={form.extra_amount} onChange={e => setF({ extra_amount: e.target.value })} style={{ marginTop: 16 }} />}
                  {(plan.rate_type === 'flat' || plan.rate_type === 'reducing') && (
                    <div className="fk-grid" style={{ marginTop: 16 }}>
                      <Input label="Profit or interest (% a year) *" type="number" min="0" step="0.01" inputMode="decimal" value={form.profit_rate} onChange={e => setF({ profit_rate: e.target.value })} />
                      {form.repay_plan === 'monthly' && <Select label="Worked out on" value={form.rate_type} onChange={e => setF({ rate_type: e.target.value })}
                        options={[{ value: 'flat', label: 'The full amount (flat)' }, { value: 'reducing', label: 'What is still owed (reducing)' }]} />}
                    </div>
                  )}
                </Section>

                <MoreSection title="More details" filled={more} hint="What it’s for, phone, papers, notes. Not needed.">
                  <div className="fk-grid">
                    <Input label="What is it for?" value={form.purpose} onChange={e => setF({ purpose: e.target.value })} placeholder="e.g. Stock for Eid" />
                    {!several && <Input label="Lender’s phone" value={form.lenders[0].phone} onChange={e => setLender(0, { phone: e.target.value })} inputMode="tel" />}
                    <Input label="Loan number" value={form.reference} onChange={e => setF({ reference: e.target.value })} />
                    <Input label="Day it was agreed" type="date" value={form.taken_on || form.received_date} onChange={e => setF({ taken_on: e.target.value })} />
                    <div className="wide"><label htmlFor="ln-notes">Notes</label><textarea id="ln-notes" value={form.notes} onChange={e => setF({ notes: e.target.value })} style={{ marginTop: 5 }} /></div>
                  </div>
                  <div className="ln-lab" style={{ marginTop: 16 }}>Loan papers (agreement, contract)</div>
                  <SlipBox slips={form.slips} busy={uploading} title="Add the papers" onAdd={f => attach('slips', f)} onView={setViewSlip} onRemove={i => setForm(f => ({ ...f, slips: f.slips.filter((_, n) => n !== i) }))} />
                </MoreSection>
              </div>

              <div className="fk-col fk-stick">
                <Section title="Your loan">
                  {full.plan === 'monthly' && first && (
                    <div className="ln-say">
                      <b>{money(first.amount)}</b> a month
                      <div className="fk-note">{count(full.rows.length, 'payment')}, from {day(first.due)} to {day(last.due)}{Math.abs(last.amount - first.amount) >= 1 && <>. The last one is {money(last.amount)}</>}.</div>
                    </div>
                  )}
                  {full.plan === 'once' && <div className="ln-say"><b>{money(full.total)}</b><div className="fk-note">{plan.due_on ? `all at once on ${day(plan.due_on)}` : 'Pick the day it is paid back.'}</div></div>}
                  {full.plan === 'open' && <div className="ln-say"><b>{money(full.total)}</b><div className="fk-note">whenever you can</div></div>}
                  <div className="fk-sum"><span>Borrowed</span><span>{money(full.borrowed)}</span></div>
                  <div className="fk-sum"><span>Cost of the loan</span><span>{money(full.cost)}</span></div>
                  <div className="fk-sum total"><span>To pay back</span><span>{money(full.total)}</span></div>
                  {view.paid > 0 && <><div className="fk-sum" style={{ marginTop: 8 }}><span>Already paid</span><span>{money(view.paid)}</span></div><div className="fk-sum"><span>Left</span><span>{money(view.left)}</span></div></>}
                </Section>
                <Section title="Slip for the money received">
                  <SlipBox slips={form.received_slips} busy={uploading} title="Attach the slip" onAdd={f => attach('received_slips', f)} onView={setViewSlip} onRemove={i => setForm(f => ({ ...f, received_slips: f.received_slips.filter((_, n) => n !== i) }))} />
                  <div className="fk-note" style={{ marginTop: 10 }}>A photo of the slip fills in the amount and the date for you.</div>
                </Section>
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* ── Record / edit a payment ── */}
      {pay && (
        <Modal title={pay.payment ? 'Edit payment' : 'Record a payment'} subtitle={[pay.loan.reference, nameOf(pay.loan)].filter(Boolean).join(' · ')} onClose={closePopups} width={900} noBackdropClose stickyHead tint
          footer={
            <div className="fk-foot">
              <span className="info">Left after this <b>{money(draft.after.left)}</b></span>
              {pay.payment && <button type="button" className="ghost" onClick={() => delPayment(pay.loan, pay.payment)} disabled={saving}>Delete</button>}
              <button type="button" className="ghost" onClick={closePopups}>Cancel</button>
              <button type="button" onClick={savePayment} disabled={saving || uploading}>{saving ? 'Saving…' : pay.payment ? 'Save changes' : 'Save payment'}</button>
            </div>
          }>
          <div className="fk">
            <FormStyles />
            <SlipNote ocr={slip.ocr} onDismiss={slip.clear} onUndo={() => slip.undo(setP)} />
            <div className="fk-cols side-left">
              <div className="fk-col">
                <Section title="Payment slip">
                  <SlipBox slips={pay.slips} busy={uploading} title="Attach the slip" onAdd={f => attach('pay', f)} onView={setViewSlip} onRemove={i => setPay(p => ({ ...p, slips: p.slips.filter((_, n) => n !== i) }))} />
                  {pay.slips.some(isImage) && <div style={{ marginTop: 10 }}><RescanButton busy={slip.ocr?.busy} onClick={() => readFrom(pay.slips.find(isImage).url, 'pay')} /></div>}
                  <div className="fk-note" style={{ marginTop: 10 }}>A photo of the slip fills in the amount, date, time and reference for you.</div>
                </Section>
              </div>
              <div className="fk-col">
                <Section title="Payment">
                  <Input label="Amount (MVR) *" type="number" min="0" step="0.01" inputMode="decimal" value={pay.amount} onChange={e => setP({ amount: e.target.value })} />
                  <div className="ln-quick">
                    {[
                      draft.before.overdue.length > 1 && [draft.before.overdueAmount, 'All overdue'],
                      draft.before.next && draft.before.plan === 'monthly' && [draft.before.next.amount - draft.before.next.paid, monthName(draft.before.next.due)],
                      draft.before.toClear > 0 && [draft.before.toClear, 'Pay it all off'],
                    ].filter(Boolean).map(([v, text]) => (
                      <button key={text} type="button" className={`fk-btn${Math.abs(num(pay.amount) - v) < 0.005 ? ' on' : ''}`} onClick={() => setP({ amount: v.toFixed(2) })}>{text}: {money(v)}</button>
                    ))}
                  </div>
                  <PaySays draft={draft} loan={pay.loan} />
                  <div className="fk-grid" style={{ marginTop: 16 }}>
                    <Input label="Paid on *" type="date" max={today} value={pay.paid_on} onChange={e => setP({ paid_on: e.target.value })} />
                    <Input label="Time" type="time" value={pay.paid_time} onChange={e => setP({ paid_time: e.target.value })} />
                    <Select label="How you paid" value={pay.method} options={METHODS} onChange={e => setP({ method: e.target.value })} />
                    {!payInCash(pay) && (
                      <div>
                        <Input label="From which account" list="ln-accounts" value={pay.account} onChange={e => setP({ account: e.target.value })} placeholder="e.g. BML 7730…" />
                        <datalist id="ln-accounts">{accounts.map(a => <option key={a} value={a} />)}</datalist>
                      </div>
                    )}
                    <Input label="Reference" value={pay.reference} onChange={e => setP({ reference: e.target.value })} placeholder="From the slip" />
                    <Input label="Note" value={pay.notes} onChange={e => setP({ notes: e.target.value })} />
                  </div>
                  {payInCash(pay) && <div className="fk-note" style={{ marginTop: 12 }}>This comes out of Cash in hand, not the bank.</div>}
                </Section>
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* ── Settle ── */}
      {settle && (() => {
        const st = loanState(settle.loan, pays, { today })
        return (
          <Modal title="Mark as settled" subtitle={nameOf(settle.loan)} onClose={closePopups} width={520} noBackdropClose stickyHead tint
            footer={
              <div className="fk-foot">
                <button type="button" className="ghost" onClick={closePopups}>Cancel</button>
                <button type="button" onClick={() => saveSettled(settle.loan, settle.on)} disabled={saving || !settle.on}>{saving ? 'Saving…' : 'Mark as settled'}</button>
              </div>
            }>
            <div className="fk">
              <FormStyles />
              <Section>
                <div style={{ marginBottom: 16 }}><b>{money(st.left)}</b> is not paid yet. Do this only if the lender agrees that nothing more is owed. If you paid it, close this and record the payment instead.</div>
                <Input label="Settled on *" type="date" min={receivedOn(settle.loan)} max={today} value={settle.on} onChange={e => setSettle(s => ({ ...s, on: e.target.value }))} />
              </Section>
            </div>
          </Modal>
        )
      })()}

      {viewSlip && (
        <div className="ln-see" onClick={() => setViewSlip(null)}>
          <button type="button" className="ln-see-x" aria-label="Close" onClick={() => setViewSlip(null)}><X size={20} /></button>
          {isImage(viewSlip)
            ? <img src={viewSlip.url} alt={viewSlip.name || 'Slip'} />
            : <div onClick={e => e.stopPropagation()} className="ln-card ln-empty"><FileText size={34} color="#8d867a" /><b>{viewSlip.name || 'Document'}</b><a href={viewSlip.url} target="_blank" rel="noreferrer" className="ln-go">Open document</a></div>}
        </div>
      )}
      <Toasts toasts={toast.toasts} />
    </div>
  )
}

/** In words, what the payment in the pop-up does to the loan. */
function PaySays({ draft, loan }) {
  const { before, after, mine, row } = draft
  if (!(row.amount > 0)) return null
  const say = []
  const months = mine.covers.map(n => after.rows.find(r => r.n === n)).filter(Boolean)
  const full = months.filter(r => r.amount <= r.paid), part = months.find(r => r.amount > r.paid)
  if (after.over >= 1) say.push(['bad', `${money(after.over)} more than is left on this loan.`])
  if (after.closed && !before.closed) say.push(['ok', 'This finishes the loan.'])
  else if (after.plan === 'monthly') {
    if (full.length) say.push(['ok', `Pays ${full.length > 3 ? `${monthName(full[0].due)} to ${monthName(full[full.length - 1].due)}` : listOf(full.map(r => monthName(r.due)))}.`])
    if (part) say.push(['warn', `${money(part.amount - part.paid)} of ${monthName(part.due)} is still to pay.`])
    const extra = after.rows.reduce((s, r) => s + r.extra, 0) - before.rows.reduce((s, r) => s + r.extra, 0)
    if (extra >= 0.01 && after.next) say.push(['ok', `${money(extra)} is extra. It comes off what you owe, ${loan.monthly_auto === false ? 'so the loan ends sooner' : `so each month after is ${money(after.next.amount)}`}.`])
    if (after.overdue.length && !part) say.push(['warn', `${money(after.overdueAmount)} is still overdue.`])
  }
  if (mine.profit > 0 && after.over < 1) say.push(['', `${money(mine.principal)} comes off the loan and ${money(mine.profit)} is the loan’s cost.`])
  return <div className="ln-says" aria-live="polite">{say.map(([k, t]) => <div key={t} className={k}>{t}</div>)}</div>
}

function Slips({ slips, onView, onRemove }) {
  if (!slips.length) return null
  return (
    <div className="ln-slips">
      {slips.map((s, i) => (
        <span key={i}>
          <button type="button" title={s.name || 'Slip'} aria-label={`Open ${s.name || 'slip'}`} onClick={() => onView(s)}>
            {isImage(s) ? <img src={s.url} alt="" /> : <><FileText size={20} /><small>PDF</small></>}
          </button>
          {onRemove && <button type="button" className="x" aria-label={`Remove ${s.name || 'slip'}`} title="Remove" onClick={() => onRemove(i)}><X size={13} /></button>}
        </span>
      ))}
    </div>
  )
}

function SlipBox({ slips, title, busy, onAdd, onView, onRemove }) {
  const [over, setOver] = useState(false)
  return (
    <>
      <Slips slips={slips} onView={onView} onRemove={onRemove} />
      <label className={`fk-drop${over ? ' over' : ''}`} style={{ minHeight: slips.length ? 56 : 130, marginTop: slips.length ? 10 : 0 }}
        onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); onAdd(e.dataTransfer.files) }}>
        {!slips.length && <Upload size={24} color="#8a5600" aria-hidden="true" />}
        <span style={{ fontWeight: 600, color: '#0d1b2a' }}>{busy ? 'Uploading…' : slips.length ? 'Add another' : title}</span>
        {!slips.length && <span className="fk-note">Drop it here or click to choose. Photo or PDF.</span>}
        <input type="file" accept="image/*,application/pdf" multiple disabled={busy} onChange={e => { onAdd(e.target.files); e.target.value = '' }} />
      </label>
    </>
  )
}

function Styles() {
  return <style>{`
    .ln { color:#0d1b2a; font-size:14px; }
    .ln h2 { margin:0; font-size:17px; font-weight:600; letter-spacing:-0.01em; } .ln-more h3 { margin:0 0 10px; font-size:14.5px; font-weight:600; }
    .ln-note { font-size:13px; color:#5f584d; line-height:1.55; overflow-wrap:anywhere; } .ln-note.bad { color:#b93231; font-weight:500; }
    .ln-go, .ln-btn { font-family:inherit; cursor:pointer; min-height:42px; padding:0 16px; border-radius:12px; font-size:13.5px; display:inline-flex; align-items:center; justify-content:center; gap:7px; white-space:nowrap; text-decoration:none; }
    .ln-go { border:0; background:#FFA500; color:#0d1b2a; font-weight:600; } .ln-go:hover { background:#ffb52e; }
    .ln-btn { border:1px solid #ddd7cc; background:#fff; color:#0d1b2a; font-weight:500; } .ln-btn:hover { border-color:#FFA500; background:#fff0d2; }
    .ln-btn.bad { color:#b93231; } .ln-btn.bad:hover { border-color:#b93231; background:#fdeceb; }
    .ln-go:disabled, .ln-btn:disabled { opacity:.5; cursor:not-allowed; }
    .ln button:focus-visible, .ln summary:focus-visible, .ln a:focus-visible { outline:3px solid #0d1b2a; outline-offset:2px; }
    .ln-link { font-family:inherit; cursor:pointer; min-height:40px; padding:0; border:0; background:none; color:#5f584d; font-size:13px; font-weight:500; text-decoration:underline; text-underline-offset:3px; } .ln-link:hover { color:#0d1b2a; }
    .ln-tag { display:inline-block; vertical-align:middle; padding:3px 10px; border-radius:99px; font-size:12px; font-weight:500; letter-spacing:0; background:#f1ece2; color:#4a443b; white-space:nowrap; }
    .ln-tag.ok { background:#dff3ea; color:#13543d; } .ln-tag.warn { background:#ffe9bd; color:#6b4300; } .ln-tag.bad { background:#fbdedc; color:#8f2322; }

    .ln-top { display:grid; grid-template-columns:repeat(auto-fit, minmax(min(100%, 380px), 1fr)); gap:16px; margin-bottom:16px; }
    .ln-owe { background:#0d1b2a; color:#fff; border-radius:20px; padding:24px 26px; display:flex; flex-direction:column; }
    .ln-owe .ln-bar { background:#2b3b4d; } .ln-owe span { font-size:13.5px; color:#c3ccd6; } .ln-owe strong { font-size:36px; line-height:1.2; font-weight:600; letter-spacing:-0.03em; font-variant-numeric:tabular-nums; }
    .ln-owe-n { display:flex; flex-wrap:wrap; gap:12px 28px; margin-top:auto; padding-top:20px; } .ln-owe-n b { display:block; font-size:15.5px; font-weight:600; font-variant-numeric:tabular-nums; }
    .ln-card { background:#fff; border:1px solid #ebe6dc; border-radius:20px; padding:22px 24px; margin-bottom:16px; min-width:0; }
    .ln-now { margin:0; } .ln-late { display:flex; align-items:center; gap:8px; margin-top:12px; padding:10px 14px; border-radius:12px; background:#fdeceb; color:#8f2322; font-size:13.5px; font-weight:500; }
    .ln-row { display:flex; align-items:center; gap:14px; padding:12px 0; border-bottom:1px solid #f0ece4; } .ln-row:last-child { border:0; padding-bottom:0; } .ln-row b { font-weight:600; overflow-wrap:anywhere; } .ln-row .n { white-space:nowrap; font-variant-numeric:tabular-nums; }
    .ln-empty { display:flex; flex-direction:column; align-items:center; gap:10px; padding:52px 24px; text-align:center; } .ln-empty .ln-note { max-width:440px; margin-bottom:8px; }
    .ln-ico { flex-shrink:0; width:44px; height:44px; border-radius:14px; background:#fff0d2; color:#8a5600; display:flex; align-items:center; justify-content:center; }

    .ln-head { display:flex; flex-wrap:wrap; align-items:center; gap:14px; } .ln-head h2 { font-size:18px; line-height:1.45; } .ln-head > div:nth-child(2) { flex-basis:220px !important; }
    .ln-acts { display:flex; flex-wrap:wrap; gap:8px; }
    .ln-nums { display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:10px; margin-top:18px; }
    .ln-nums > div { background:#f8f7f4; border-radius:14px; padding:12px 16px; min-width:0; } .ln-nums span { font-size:12.5px; color:#5f584d; } .ln-nums b { display:block; font-size:18px; font-weight:600; font-variant-numeric:tabular-nums; letter-spacing:-0.01em; }
    .ln-nums .bad { background:#fdeceb; } .ln-nums .bad span, .ln-nums .bad b { color:#8f2322; }
    .ln-bar { height:8px; margin-top:16px; border-radius:99px; background:#f1ece2; overflow:hidden; } .ln-bar i { display:block; height:100%; border-radius:99px; background:#1D9E75; transition:width .3s; }
    .ln-fold { font-family:inherit; cursor:pointer; width:100%; min-height:44px; margin-top:6px; padding:0; border:0; background:none; display:flex; align-items:center; justify-content:space-between; gap:12px; font-size:13px; color:#5f584d; text-align:left; margin-bottom:-10px; }
    .ln-fold-t { display:inline-flex; align-items:center; gap:5px; color:#0d1b2a; font-weight:500; white-space:nowrap; } .ln-fold:hover .ln-fold-t { text-decoration:underline; text-underline-offset:3px; } .ln-fold svg { transition:transform .2s; }
    .ln-more { display:grid; grid-template-columns:minmax(0,1fr); gap:26px; margin-top:18px; padding-top:20px; border-top:1px solid #ebe6dc; }
    .ln-side { display:grid; grid-template-columns:minmax(0,1fr); gap:26px; align-content:start; min-width:0; }
    @media (min-width:1180px){ .ln-more:not(:has(.two)) { grid-template-columns:minmax(0,1.35fr) minmax(0,1fr); } .ln-side.two { grid-template-columns:repeat(2, minmax(0,1fr)); } }

    .ln-t { width:100%; border-collapse:collapse; font-size:13.5px; font-variant-numeric:tabular-nums; } .ln-t th { text-align:right; font-size:12.5px; font-weight:500; color:#5f584d; padding:8px 10px; border-bottom:1px solid #e6e1d8; white-space:nowrap; }
    .ln-t td { text-align:right; padding:10px; border-bottom:1px solid #f0ece4; vertical-align:top; } .ln-t th:first-child, .ln-t td:first-child { text-align:left; padding-left:0; white-space:nowrap; } .ln-t th:last-child, .ln-t td:last-child { padding-right:0; }
    .ln-t small { display:block; font-size:12px; color:#5f584d; margin-top:2px; } .ln-t tr.paid td { color:#5f584d; } .ln-t tr.overdue td:nth-child(2) { color:#b93231; font-weight:600; } .ln-t tr:last-child td { border-bottom:0; }
    .ln-pay { display:flex; align-items:flex-start; gap:6px; padding:12px 0; border-bottom:1px solid #f0ece4; } .ln-pay:last-child { border-bottom:0; } .ln-pay-t b { font-weight:600; font-size:15px; } .ln-pay-t span { color:#5f584d; font-size:13px; margin-left:4px; }
    .ln-x { cursor:pointer; flex-shrink:0; width:40px; height:40px; padding:0; border:0; border-radius:11px; background:none; color:#5f584d; display:flex; align-items:center; justify-content:center; } .ln-x:hover { background:#fff0d2; color:#0d1b2a; } .ln-x.bad:hover { background:#fdeceb; color:#b93231; }
    .ln-dl { display:grid; grid-template-columns:auto minmax(0,1fr); gap:8px 18px; margin:0; font-size:13.5px; } .ln-dl dt { color:#5f584d; } .ln-dl dd { margin:0; overflow-wrap:anywhere; } .ln-dl a { color:#0d1b2a; white-space:nowrap; }
    .ln-end { display:flex; flex-wrap:wrap; gap:8px; margin-top:18px; }
    .ln-done > summary { cursor:pointer; list-style:none; display:flex; align-items:center; gap:9px; min-height:48px; font-size:15.5px; font-weight:600; } .ln-done > summary::-webkit-details-marker { display:none; } .ln-done > summary svg { transition:transform .2s; } .ln-done[open] > summary svg { transform:rotate(180deg); }

    .ln-slips { display:flex; flex-wrap:wrap; gap:8px; margin-top:8px; } .ln-slips > span { position:relative; } .ln-slips button { cursor:pointer; width:60px; height:60px; padding:0; border:1px solid #ebe6dc; border-radius:12px; overflow:hidden; background:#faf8f4; color:#5f584d; display:flex; flex-direction:column; align-items:center; justify-content:center; } .ln-slips img { width:100%; height:100%; object-fit:cover; } .ln-slips small { font-size:11px; }
    .ln-slips button.x { position:absolute; right:-6px; top:-6px; width:26px; height:26px; border:2px solid #fff; border-radius:50%; background:#0d1b2a; color:#fff; } .ln-slips button.x:hover { background:#b93231; }
    .ln-lab { font-size:13px; font-weight:500; color:#4a443b; margin-bottom:5px; } .ln-total { min-height:44px; display:flex; align-items:center; font-size:19px; font-weight:600; font-variant-numeric:tabular-nums; }
    .ln-say { padding:14px 16px; margin-bottom:12px; border-radius:14px; background:#fff0d2; } .ln-say b { font-size:22px; font-weight:600; letter-spacing:-0.02em; font-variant-numeric:tabular-nums; }
    .ln-quick { display:flex; flex-wrap:wrap; gap:8px; margin-top:10px; }
    .ln-says { margin-top:14px; display:flex; flex-direction:column; gap:6px; min-height:42px; } .ln-says > div { padding:9px 14px; border-radius:12px; background:#f8f7f4; color:#4a443b; font-size:13.5px; } .ln-says .ok { background:#dff3ea; color:#13543d; } .ln-says .warn { background:#ffe9bd; color:#6b4300; } .ln-says .bad { background:#fdeceb; color:#8f2322; }
    .ln-see { position:fixed; inset:0; z-index:3000; padding:24px; background:rgba(13,27,42,.82); display:flex; align-items:center; justify-content:center; } .ln-see img { max-width:94%; max-height:92%; border-radius:12px; } .ln-see-x { position:absolute; top:16px; right:16px; width:44px; height:44px; border:0; border-radius:50%; background:#fff; color:#0d1b2a; cursor:pointer; display:flex; align-items:center; justify-content:center; }
    @media (max-width:640px){
      .ln-card { padding:18px 16px; border-radius:18px; } .ln-owe { padding:20px 18px; } .ln-owe strong { font-size:30px; } .ln-acts { width:100%; } .ln-acts .ln-go { flex:1; } .ln-nums { grid-template-columns:repeat(2, minmax(0,1fr)); } .ln-nums > div { padding:11px 12px; } .ln-nums > div:last-child:nth-child(odd) { grid-column:1 / -1; } .ln-nums b { font-size:16px; }
      .ln-t .opt { display:none; } .ln-t { font-size:13px; } .ln-t td, .ln-t th { padding-left:5px; padding-right:5px; } .ln-row { gap:10px; }
    }
  `}</style>
}
