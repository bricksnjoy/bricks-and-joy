import React, { useMemo, useState } from 'react'
import { BUDGET_FIELDS, COMPARE, planned, actual, addMonths, monthEnd, monthName, plain } from '../lib/plan'
import { PageHeader, Card, Button, Input, Badge, Modal } from '../components/UI'
import { usePlan, MonthPicker, H2, Note, Figures } from '../components/PlanParts'
import { Upload } from 'lucide-react'

// What was planned for a month, what really happened, and the yes on it.

const STATUS = { waiting: ['Waiting for approval', 'amber'], approved: ['Approved', 'green'], sent_back: ['Sent back', 'red'] }

export default function Budget() {
  const { plan, books, busy, act, waiting, holds, toast, toasts } = usePlan()
  const [picked, setMonth] = useState(null)
  const [form, setForm] = useState(null)
  const [back, setBack] = useState(null)
  const month = picked || plan?.today.slice(0, 7)
  const real = useMemo(() => (books && month ? actual(books, month) : null), [books, month])
  const year = month?.slice(0, 4)
  const months = useMemo(() => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`), [year])
  const reals = useMemo(() => (books ? Object.fromEntries(months.map(m => [m, actual(books, m)])) : {}), [books, months])
  if (waiting) return waiting

  const now = plan.today.slice(0, 7)
  const b = plan.budget[month]
  const goal = planned(b?.lines)
  const canEdit = (holds('ceo') || holds('cfo')) && !(plan.lockedThrough && monthEnd(month) <= plan.lockedThrough)
  const toAnswer = Object.values(plan.budget).filter(x => x.canAnswer).map(x => x.month)
  const gap = (key, up) => {
    if (!goal) return ''
    const d = real[key] - goal[key]
    if (Math.abs(d) < 0.5) return 'On plan'
    const good = up ? d > 0 : d < 0
    return <span style={{ color: good ? '#1b5e46' : '#a32a1c' }}>{plain(Math.abs(d))} {d > 0 ? 'more' : 'less'}</span>
  }
  const line = (key, label, up) => [label, goal ? plain(goal[key]) : '–', plain(real[key]), gap(key, up)]

  async function readFile(e) {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    let data
    try { data = JSON.parse(await file.text()) } catch { toast.error('That is not a plan numbers file'); return }
    const n = Object.keys(data.budget || {}).length
    if (!window.confirm(`Load the plan numbers from ${file.name}?\n\nIt replaces the targets, pots, limits and batches that are in the file${n ? `, and the budget of ${n} months, which then have to be approved` : ''}.`)) return
    await act('import', { file: data }, 'Plan numbers loaded')
  }
  async function save(e) {
    e.preventDefault()
    if (await act(`budget/${month}`, { lines: form }, 'Budget saved. It now has to be approved.')) setForm(null)
  }
  const [label, color] = STATUS[b?.status] || []

  return (
    <div style={{ maxWidth: 960 }}>
      <PageHeader title="Budget" subtitle="Planned against what really happened" action={<MonthPicker month={month} onChange={setMonth} />} />

      {toAnswer.length > 0 && (
        <Card style={{ marginBottom: 16, border: '1px solid #f3c46b' }}>
          <H2>Waiting for your yes: {toAnswer.length === 1 ? monthName(toAnswer[0]) : `${toAnswer.length} months, ${monthName(toAnswer[0])} to ${monthName(toAnswer[toAnswer.length - 1])}`}</H2>
          <Note style={{ marginBottom: 12 }}>Set by {[...new Set(toAnswer.map(m => plan.budget[m].set_by_name))].join(' and ')}. The months are listed below.</Note>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button disabled={busy} onClick={() => act('budget/answer', { months: toAnswer, yes: true }, 'Approved')}>{toAnswer.length === 1 ? 'Approve' : `Approve all ${toAnswer.length}`}</Button>
            <Button variant="ghost" disabled={busy} onClick={() => setBack({ months: toAnswer, note: '' })}>Send back</Button>
          </div>
        </Card>
      )}

      <Card style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
          <H2 style={{ margin: 0 }}>{monthName(month)}{month === now && ' so far'}</H2>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {b && <Badge color={color}>{label}</Badge>}
            {canEdit && <Button variant="ghost" size="sm" onClick={() => setForm(Object.fromEntries(BUDGET_FIELDS.map(([k]) => [k, b?.lines[k] ?? ''])))}>{b ? 'Change' : 'Set the budget'}</Button>}
          </div>
        </div>
        {b?.status === 'sent_back' && <Note style={{ marginBottom: 10, color: '#a32a1c' }}>{b.answered_by_name}: {b.note}</Note>}
        {b?.status === 'approved' && <Note style={{ marginBottom: 10 }}>Set by {b.set_by_name}, approved by {b.answered_by_name}.</Note>}
        {!b && <Note style={{ marginBottom: 10 }}>There is no budget for this month yet.</Note>}
        <Figures head={['In MVR', 'Planned', 'Real', 'Difference']}
          rows={[line('units', 'Items sold', true), ...COMPARE.map(c => line(c.key, c.label, c.good === 'up'))]}
          foot={line('profit', 'Profit', true)} />
      </Card>

      <Card style={{ marginBottom: 16 }}>
        <H2>{year}, in MVR</H2>
        <Figures head={['Month', 'Planned sales', 'Real sales', 'Planned profit', 'Real profit', '']}
          rows={months.map(m => {
            const p = planned(plan.budget[m]?.lines), r = reals[m], past = m <= now
            return [
              <button type="button" onClick={() => { setMonth(m); window.scrollTo({ top: 0, behavior: 'smooth' }) }} style={{ background: 'none', border: 'none', padding: '4px 0', font: 'inherit', fontWeight: m === month ? 700 : 500, color: '#1565c0', cursor: 'pointer' }}>{monthName(m, { month: 'long' })}</button>,
              p ? plain(p.sales) : '–', past ? plain(r.sales) : '–', p ? plain(p.profit) : '–', past ? plain(r.profit) : '–',
              plan.budget[m] ? STATUS[plan.budget[m].status][0] : 'Not set',
            ]
          })}
          foot={['Year', plain(months.reduce((s, m) => s + (planned(plan.budget[m]?.lines)?.sales || 0), 0)), plain(months.filter(m => m <= now).reduce((s, m) => s + reals[m].sales, 0)),
            plain(months.reduce((s, m) => s + (planned(plan.budget[m]?.lines)?.profit || 0), 0)), plain(months.filter(m => m <= now).reduce((s, m) => s + reals[m].profit, 0)), '']} />
      </Card>

      {(holds('ceo') || holds('cfo')) && (
        <Card>
          <H2>Plan numbers file</H2>
          <Note style={{ marginBottom: 12 }}>Loads a whole year at once: the monthly budget, KPI targets, money pots, batches and approval limits.</Note>
          <label className="plan-file" style={{ display: 'inline-flex', gap: 8, alignItems: 'center', border: '1px solid #e0e0e0', borderRadius: 9, padding: '10px 16px', fontSize: 13, fontWeight: 600, color: '#0d1b2a', cursor: 'pointer' }}>
            <style>{'.plan-file:focus-within { outline: 2px solid #FFA500; outline-offset: 2px; }'}</style>
            <Upload size={15} /> Choose the file
            <input type="file" accept="application/json,.json" onChange={readFile} disabled={busy} style={{ position: 'absolute', opacity: 0, width: 1, height: 1 }} />
          </label>
        </Card>
      )}

      {form && (
        <Modal title={`Budget for ${monthName(month)}`} subtitle="In MVR. Leave a line empty when nothing is planned." width={560} onClose={() => setForm(null)}>
          <form onSubmit={save} style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
              {BUDGET_FIELDS.map(([k, name]) => <Input key={k} label={name} type="number" min={k === 'cash' ? undefined : 0} step="any" required={k === 'sales'} value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })} />)}
            </div>
            {plan.budget[addMonths(month, -1)] && <Button type="button" variant="ghost" onClick={e => { e.preventDefault(); setForm(Object.fromEntries(BUDGET_FIELDS.map(([k]) => [k, plan.budget[addMonths(month, -1)].lines[k] ?? '']))) }}>Copy the month before</Button>}
            <Button disabled={busy}>Save and send for approval</Button>
          </form>
        </Modal>
      )}
      {back && (
        <Modal title="Send back" width={440} onClose={() => setBack(null)}>
          <form onSubmit={async e => { e.preventDefault(); if (await act('budget/answer', { ...back, yes: false }, 'Sent back')) setBack(null) }} style={{ display: 'grid', gap: 14 }}>
            <Input label="What should change" required maxLength={500} value={back.note} onChange={e => setBack({ ...back, note: e.target.value })} />
            <Button disabled={busy}>Send back</Button>
          </form>
        </Modal>
      )}
      {toasts}
    </div>
  )
}
