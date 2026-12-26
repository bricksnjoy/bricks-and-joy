import React, { useMemo, useState } from 'react'
import { actual, planned, differences, potBalances, cashOn, addMonths, monthEnd, monthName, dayName, mvr } from '../lib/plan'
import { dayOf } from '../lib/balanceSheet'
import { netOf } from '../lib/money'
import { clearLockCache } from '../lib/periodLock'
import { openPage } from '../lib/openPage'
import { PageHeader, Card, Button, Input, Modal } from '../components/UI'
import { usePlan, roleName, MonthPicker, H2, Note } from '../components/PlanParts'
import { Check, Lock, ArrowRight } from 'lucide-react'

// The nine steps before a month is closed. Next to each one is what the records
// say about it right now. Once closed, the database refuses changes to its money.

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

// [key, title, page, view, what the records say: { ok, text }]
const STEPS = [
  ['sales', 'Every sale is in, and matched to its payment', 'orders', 'review', ({ orders }) => {
    const open = new Set(orders.filter(o => o.status !== 'cancelled' && o.payment_status !== 'paid').map(o => o.invoice_number || o.id)).size
    return { ok: !open, text: open ? `${plural(open, 'order is', 'orders are')} not paid` : 'Every order is paid' }
  }],
  ['bills', 'Every bill and receipt is entered', 'costs', null, ({ expenses }) => {
    const bare = expenses.filter(e => !(Array.isArray(e.slips) && e.slips.length)).length
    return { ok: !bare, text: bare ? `${bare} of ${plural(expenses.length, 'cost has', 'costs have')} no receipt` : `${plural(expenses.length, 'cost', 'costs')}, all with a receipt` }
  }],
  ['batches', 'The real batch bills are entered', 'purchase-orders', null, ({ payments }) => ({ text: payments.length ? `${plural(payments.length, 'supplier payment', 'supplier payments')}, ${mvr(payments.reduce((s, p) => s + Number(p.amount || 0), 0))}` : 'No supplier payments this month' })],
  ['stock', 'The stock value is checked', 'inventory', null, ({ cash }) => ({ text: `On the shelf today, at cost: ${mvr(cash.now.assets.inventory)}` })],
  ['owed', 'What is owed to us and by us is written down', 'customers', 'unpaid', ({ cash }) => ({ text: `Today customers owe ${mvr(cash.now.assets.receivable)} and we owe suppliers ${mvr(cash.now.liabilities.payable)}` })],
  ['actuals', 'The month’s real numbers are checked', 'budget', null, ({ real }) => ({ text: `Sales ${mvr(real.sales)}, profit ${mvr(real.profit)}` })],
  ['bank', 'The bank is reconciled, or the gap is explained', 'reconciliation', null, ({ reconciled, end }) => ({ ok: !!reconciled && reconciled >= end, text: reconciled ? `Reconciled up to ${dayName(reconciled)}` : 'No bank statement is reconciled yet' })],
  ['pots', 'The money pots are corrected and match the bank', 'money-pots', null, ({ pots, cash }) => (pots
    ? { ok: Math.abs(pots.total - cash.total) < 1, text: `Pots ${mvr(pots.total)}, bank and cash ${mvr(cash.total)}` }
    : { text: 'The pots are not set up, or start later' })],
  ['differences', 'Big differences from the budget are explained', 'budget', null, ({ gaps, goal }) => ({
    ok: goal ? !gaps.length : undefined,
    text: !goal ? 'There is no budget for this month' : gaps.length ? `${gaps.slice(0, 3).map(g => `${g.label} ${mvr(Math.abs(g.diff))} ${g.diff > 0 ? 'more' : 'less'}`).join(', ')}` : 'Everything is within a tenth of the plan',
  })],
]

export default function MonthClosing() {
  const { plan, books, busy, act, waiting, holds, toasts } = usePlan()
  const [picked, setMonth] = useState(null)
  const [reopen, setReopen] = useState(null)
  const now = plan?.today.slice(0, 7)
  const month = picked || (now && addMonths(now, -1))
  const facts = useMemo(() => {
    if (!books || !month) return null
    const end = monthEnd(month)
    const inMonth = d => dayOf(d).startsWith(month)
    const real = actual(books, month)
    const goal = planned(plan.budget[month]?.lines)
    return {
      end, real, goal, gaps: differences(goal, real), cash: cashOn(books, end),
      pots: plan.pots && plan.pots.from <= month ? potBalances(books, plan, end) : null,
      orders: books.orders.filter(o => inMonth(o.order_date) && netOf(o) > 0),
      expenses: books.expenses.filter(e => inMonth(e.expense_date)),
      payments: books.supplierPayments.filter(p => inMonth(p.payment_date)),
      reconciled: books.reconciliations.filter(r => r.closing_balance != null).map(r => dayOf(r.period_end)).sort().pop() || null,
    }
  }, [books, plan, month])
  if (waiting) return waiting

  const locked = plan.lockedThrough
  const closed = !!locked && facts.end <= locked
  const over = month < now
  const lastClosed = closed && addMonths(month, 1) > locked.slice(0, 7)
  const ticked = Object.fromEntries(plan.steps.filter(s => s.month === month).map(s => [s.step, s]))
  const left = STEPS.filter(([k]) => !ticked[k]).length

  async function close() {
    if (!window.confirm(`Close ${monthName(month)}?\n\nIts sales, costs and payments can’t be changed after this. Corrections go in the current month.`)) return
    if (await act(`close/${month}`, {}, `${monthName(month)} is closed`)) clearLockCache()
  }

  return (
    <div style={{ maxWidth: 860 }}>
      <PageHeader title="Month closing" subtitle="By the 5th, for the month before" action={<MonthPicker month={month} onChange={setMonth} max={now} />} />

      <Card style={{ marginBottom: 16, display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
        <Lock size={20} color={closed ? '#1D9E75' : '#b9b2a7'} style={{ flexShrink: 0 }} />
        <div style={{ flex: '1 1 260px' }}>
          <H2 style={{ margin: 0 }}>{monthName(month)} {closed ? 'is closed' : over ? 'is open' : 'is still running'}</H2>
          <Note>{closed ? 'Its money can’t be changed. Corrections go in the current month.'
            : !over ? 'It can be closed once it is over.'
              : left ? `${plural(left, 'step', 'steps')} left before it can be closed.` : 'All nine steps are ticked.'}</Note>
        </div>
        {!closed && over && holds('cfo') && <Button disabled={busy || left > 0} onClick={close}><Lock size={14} /> Close {monthName(month, { month: 'long' })}</Button>}
        {lastClosed && (holds('ceo') || plan.me.admin) && <Button variant="ghost" disabled={busy} onClick={() => setReopen('')}>Reopen</Button>}
      </Card>

      <Card>
        {STEPS.map(([key, title, page, view, say], i) => {
          const s = ticked[key], role = plan.stepRoles[key]
          const can = holds(role) && over && !closed
          const { ok, text } = say(facts)
          return (
            <div key={key} style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '10px 0', borderTop: i ? '1px solid #f5f1ea' : 'none' }}>
              <button type="button" role="checkbox" aria-checked={!!s} aria-label={title} disabled={!can || busy} onClick={() => act(`close/${month}/step`, { step: key, done: !s })}
                style={{ width: 44, height: 44, marginLeft: -10, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'none', border: 'none', cursor: can ? 'pointer' : 'default', borderRadius: 10 }}>
                <span style={{ width: 24, height: 24, borderRadius: 7, display: 'flex', alignItems: 'center', justifyContent: 'center', border: `2px solid ${s ? '#1D9E75' : can ? '#b9b2a7' : '#e0dbd2'}`, background: s ? '#1D9E75' : can ? '#fff' : '#faf9f6' }}>{s && <Check size={15} color="#fff" strokeWidth={3} />}</span>
              </button>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: '#0d1b2a', lineHeight: 1.4 }}>{i + 1}. {title}</div>
                <div style={{ fontSize: 13, color: ok === false ? '#a32a1c' : ok ? '#1b5e46' : '#5f5850', lineHeight: 1.5 }}>{text}</div>
                <div style={{ fontSize: 12.5, color: '#77706a' }}>{s ? `Ticked by ${s.done_by_name}, ${dayName(s.done_at)}` : roleName(plan, role)}</div>
              </div>
              <Button variant="ghost" size="sm" style={{ flexShrink: 0 }} title={`Open the page for: ${title}`} onClick={() => openPage(page, view)}>Open <ArrowRight size={13} /></Button>
            </div>
          )
        })}
      </Card>

      {reopen != null && (
        <Modal title={`Reopen ${monthName(month)}`} subtitle="Only when the month itself is wrong. The reason is kept in the Audit Log." width={460} onClose={() => setReopen(null)}>
          <form onSubmit={async e => { e.preventDefault(); if (await act('reopen', { reason: reopen }, `${monthName(month)} is open again`)) { clearLockCache(); setReopen(null) } }} style={{ display: 'grid', gap: 14 }}>
            <Input label="Why" required maxLength={300} value={reopen} onChange={e => setReopen(e.target.value)} />
            <Button disabled={busy}>Reopen</Button>
          </form>
        </Modal>
      )}
      {toasts}
    </div>
  )
}
