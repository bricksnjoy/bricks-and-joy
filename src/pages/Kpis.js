import React, { useMemo, useState } from 'react'
import { KPIS, kpiValues, colourOf, addMonths, monthName, dayName } from '../lib/plan'
import { PageHeader, Card, Button, Input, Select, Modal } from '../components/UI'
import { usePlan, roleName, MonthPicker, Tabs, H2, Note } from '../components/PlanParts'

// The scorecard: each role's numbers for a month against the target, what is
// being done about the red ones, and the same numbers over the last six months.

const LOOK = {
  green: { label: 'Good', bg: '#e6f4ee', text: '#1b5e46', line: '#1D9E75' },
  amber: { label: 'Watch', bg: '#fdf1d8', text: '#7a4d00', line: '#e59a00' },
  red: { label: 'Act now', bg: '#fdecea', text: '#a32a1c', line: '#c0392b' },
  none: { label: '', bg: '#f5f1ea', text: '#5f5850', line: '#d9d2c6' },
}
const isShare = k => k.show(0.5) === '50%'

export default function Kpis() {
  const { plan, books, busy, act, waiting, toasts } = usePlan()
  const [picked, setMonth] = useState(null)
  const [role, setRole] = useState(null)
  const [step, setStep] = useState(null)          // the KPI a next step is being written for
  const [typing, setTyping] = useState(null)      // the month's typed numbers
  const [targets, setTargets] = useState(null)

  const now = plan?.today.slice(0, 7)
  const month = picked || (now && addMonths(now, -1))
  const months = useMemo(() => (month ? Array.from({ length: 6 }, (_, i) => addMonths(month, i - 5)) : []), [month])
  const values = useMemo(() => (books ? Object.fromEntries(months.map(m => [m, kpiValues(books, plan, m)])) : {}), [books, plan, months])
  if (waiting) return waiting

  const tab = role || plan.me.roles[0] || 'ceo'
  const list = KPIS.filter(k => k.role === tab)
  const running = month === now
  const colour = (k, m = month) => colourOf(k, values[m][k.key], plan.targets?.[k.key], m === now)
  const can = plan.me.roles.length > 0
  const reds = list.filter(k => colour(k) === 'red').length
  const coo = plan.holders.find(h => h.role === 'coo'), ceo = plan.holders.find(h => h.role === 'ceo')
  const record = key => plan.records.find(r => r.month === month && r.key === key)?.value ?? ''
  const people = [...new Set(plan.holders.flatMap(h => [h.holder?.name, h.cover?.name]).filter(Boolean))]

  async function saveStep(e) {
    e.preventDefault()
    if (await act(`kpi/${month}/action`, step, 'Next step saved')) setStep(null)
  }
  async function saveTyped(e) {
    e.preventDefault()
    if (await act(`kpi/${month}/records`, { values: typing }, 'Numbers saved')) setTyping(null)
  }
  async function saveTargets(e) {
    e.preventDefault()
    const value = { ...plan.targets }
    KPIS.forEach(k => {
      const t = targets[k.key]
      if (t.target === '' && t.red === '') delete value[k.key]
      else value[k.key] = Object.fromEntries(['target', 'red'].map(f => [f, t[f] === '' ? '' : isShare(k) ? Number(t[f]) / 100 : Number(t[f])]))
    })
    if (await act('settings/targets', { value }, 'Targets saved')) setTargets(null)
  }
  const openTargets = () => setTargets(Object.fromEntries(KPIS.map(k => {
    const t = plan.targets?.[k.key]
    const show = v => (v == null ? '' : String(Math.round((isShare(k) ? v * 100 : v) * 100) / 100))
    return [k.key, { target: show(t?.target), red: show(t?.red) }]
  })))

  return (
    <div style={{ maxWidth: 1040 }}>
      <PageHeader title="KPI report" subtitle={running ? 'This month so far' : 'How the month went against the targets'}
        action={<MonthPicker month={month} onChange={setMonth} max={now} />} />
      <Tabs tabs={plan.holders.map(h => [h.role, h.label])} value={tab} onChange={setRole} style={{ marginBottom: 14 }} />

      {!plan.targets && <Card style={{ marginBottom: 16 }}><Note>No targets are set yet, so nothing has a colour. Upload your plan numbers on the Budget page, or press Change targets below.</Note></Card>}
      <div style={{ fontSize: 14, color: '#0d1b2a', marginBottom: 14, fontWeight: 600 }}>
        {roleName(plan, tab)}{plan.targets && `: ${reds ? `${reds} ${reds === 1 ? 'number needs' : 'numbers need'} action` : 'nothing is red'}`}
        {tab === 'coo' && coo?.cover && coo.cover.id === ceo?.holder?.id && <span style={{ fontWeight: 400, color: '#77706a' }}>. While {coo.cover.name} covers, the CFO reviews these.</span>}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 300px), 1fr))', gap: 14, marginBottom: 16 }}>
        {list.map(k => {
          const v = values[month][k.key]
          const c = colour(k)
          const look = LOOK[c || 'none']
          const t = plan.targets?.[k.key]
          const todo = plan.actions.find(a => a.month === month && a.kpi === k.key)
          const again = c === 'red' && colour(k, addMonths(month, -1)) === 'red'
          return (
            <Card key={k.key} style={{ padding: 18, borderLeft: `4px solid ${look.line}`, display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: '#0d1b2a' }}>{k.label}</div>
                {c && <span style={{ background: look.bg, color: look.text, borderRadius: 99, padding: '3px 10px', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' }}>{look.label}</span>}
              </div>
              <div style={{ fontSize: v == null ? 16 : 28, fontWeight: 700, color: v == null ? '#77706a' : '#0d1b2a', margin: '8px 0 2px', lineHeight: 1.2 }}>
                {v == null ? 'No data yet' : k.show(v)}
              </div>
              {t && <div style={{ fontSize: 12.5, color: '#5f5850' }}>Target {k.better === 'up' ? 'at least' : 'at most'} {k.show(t.target)}, red {k.better === 'up' ? 'below' : 'above'} {k.show(t.red)}</div>}
              <div style={{ fontSize: 12.5, color: '#77706a', marginTop: 4, lineHeight: 1.45 }}>{k.how}{running && k.sofar && v != null ? '. The month is still running.' : ''}</div>
              {again && <div style={{ fontSize: 12.5, color: LOOK.red.text, fontWeight: 600, marginTop: 8 }}>Red two months in a row: take it to the review.</div>}
              {todo && (
                <div style={{ fontSize: 13, color: '#0d1b2a', marginTop: 10, paddingTop: 10, borderTop: '1px solid #f0ebe2', lineHeight: 1.5 }}>
                  {todo.action}<br /><span style={{ color: '#77706a' }}>{todo.owner}, by {dayName(todo.due_on)}</span>
                </div>
              )}
              {can && (c === 'red' || todo) && (
                <div style={{ marginTop: 'auto', paddingTop: 12 }}>
                  <Button size="sm" variant={todo ? 'ghost' : 'primary'} onClick={() => setStep({ kpi: k.key, action: todo?.action || '', owner: todo?.owner || people[0] || '', due: todo?.due_on || '' })}>
                    {todo ? 'Change next step' : 'Add a next step'}
                  </Button>
                </div>
              )}
            </Card>
          )
        })}
      </div>

      <Card style={{ marginBottom: 16 }}>
        <H2>The last six months</H2>
        <div style={{ overflowX: 'auto', overscrollBehaviorX: 'contain' }}>
          <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 3, fontSize: 13 }}>
            <thead><tr><th scope="col" style={{ textAlign: 'left', fontSize: 12, color: '#77706a', padding: 6 }}>KPI</th>
              {months.map(m => <th key={m} scope="col" style={{ fontSize: 12, color: '#77706a', padding: 6, whiteSpace: 'nowrap' }}>{monthName(m, { month: 'short' })}{m === now ? ' so far' : ''}</th>)}</tr></thead>
            <tbody>{list.map(k => (
              <tr key={k.key}>
                <th scope="row" style={{ textAlign: 'left', fontWeight: 500, color: '#0d1b2a', padding: 6, minWidth: 150 }}>{k.label}</th>
                {months.map(m => {
                  const v = values[m][k.key], c = colour(k, m), look = LOOK[c || 'none']
                  return <td key={m} title={c ? look.label : undefined} style={{ textAlign: 'center', padding: '8px 6px', borderRadius: 6, whiteSpace: 'nowrap', background: v == null ? '#fbfaf7' : look.bg, color: v == null ? '#a39b90' : look.text, fontWeight: c === 'red' ? 700 : 500 }}>{v == null ? '–' : k.show(v)}</td>
                })}
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Card>

      <Card>
        <H2>Numbers to type in for {monthName(month)}</H2>
        <Note style={{ marginBottom: 12 }}>The back office can’t see these by itself. New followers need the month before as well.</Note>
        <div style={{ display: 'flex', gap: '6px 24px', flexWrap: 'wrap', fontSize: 13.5, color: '#0d1b2a', marginBottom: 14 }}>
          {TYPED.map(([key, label]) => <span key={key}>{label}: <b>{record(key) === '' ? 'not typed yet' : Number(record(key)).toLocaleString('en-US')}</b></span>)}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {can && <Button onClick={() => setTyping(Object.fromEntries(TYPED.map(([key]) => [key, record(key)])))}>Type the numbers</Button>}
          {(plan.me.roles.includes('ceo') || plan.me.roles.includes('cfo')) && <Button variant="ghost" onClick={openTargets}>Change targets</Button>}
        </div>
      </Card>

      {step && (
        <Modal title="Next step" subtitle={KPIS.find(k => k.key === step.kpi).label} width={460} onClose={() => setStep(null)}>
          <form onSubmit={saveStep} style={{ display: 'grid', gap: 14 }}>
            <Input label="What will be done" required maxLength={300} value={step.action} onChange={e => setStep({ ...step, action: e.target.value })} />
            <Select label="By whom" value={step.owner} onChange={e => setStep({ ...step, owner: e.target.value })} options={people} />
            <Input label="By which day" type="date" required value={step.due} onChange={e => setStep({ ...step, due: e.target.value })} />
            <Button disabled={busy}>Save</Button>
          </form>
        </Modal>
      )}
      {typing && (
        <Modal title={`Numbers for ${monthName(month)}`} width={460} onClose={() => setTyping(null)}>
          <form onSubmit={saveTyped} style={{ display: 'grid', gap: 14 }}>
            {TYPED.map(([key, label]) => <Input key={key} label={label} type="number" min="0" step="1" value={typing[key]} onChange={e => setTyping({ ...typing, [key]: e.target.value })} />)}
            <Button disabled={busy}>Save</Button>
          </form>
        </Modal>
      )}
      {targets && (
        <Modal title="Targets" subtitle="Green meets the target, red is past the red limit, amber is between" width={620} onClose={() => setTargets(null)}>
          <form onSubmit={saveTargets} style={{ display: 'grid', gap: 10 }}>
            {KPIS.map(k => (
              <div key={k.key} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 92px 92px', gap: 10, alignItems: 'end' }}>
                <div style={{ fontSize: 13.5, color: '#0d1b2a', paddingBottom: 11 }}>{k.label}{isShare(k) && ' (%)'}</div>
                {[['target', 'Target'], ['red', 'Red']].map(([f, label]) => (
                  <Input key={f} label={label} aria-label={`${k.label}: ${label}`} type="number" min="0" step="any" value={targets[k.key][f]}
                    onChange={e => setTargets({ ...targets, [k.key]: { ...targets[k.key], [f]: e.target.value } })} />
                ))}
              </div>
            ))}
            <Button disabled={busy}>Save targets</Button>
          </form>
        </Modal>
      )}
      {toasts}
    </div>
  )
}

const TYPED = [
  ['followers', 'Instagram followers at the end of the month'],
  ['counted', 'Items counted this month'],
  ['matched', 'Counted items that matched'],
  ['damaged', 'Damaged items'],
]
