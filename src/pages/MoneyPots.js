import React, { useMemo, useState } from 'react'
import { POTS, potBalances, moneyCheck, reserveGoal, cashOn, monthName, dayName, mvr, plain } from '../lib/plan'
import { PageHeader, Card, Button, Input, Select, Badge, Modal } from '../components/UI'
import { usePlan, H2, Note, Figures } from '../components/PlanParts'

// Every sale is split into pots, and each cost is paid from its own pot. The page
// works it out from the records: no money moves in the bank.

const NONE = { value: '', label: 'Outside the pots' }

export default function MoneyPots() {
  const { plan, books, busy, act, waiting, holds, toasts } = usePlan()
  const [move, setMove] = useState(null)
  const [setup, setSetup] = useState(null)
  const [batch, setBatch] = useState(null)
  const pots = useMemo(() => (books ? potBalances(books, plan, plan.today) : null), [books, plan])
  const bank = useMemo(() => (books ? cashOn(books, plan.today).total : 0), [books, plan])
  const checks = useMemo(() => (books ? moneyCheck(books, plan, pots) : []), [books, plan, pots])
  if (waiting) return waiting

  const now = plan.today.slice(0, 7)
  const editor = holds('ceo') || holds('cfo')
  const goal = reserveGoal(plan)
  const ads = plan.budget[now]?.lines.ads
  const gap = pots ? bank - pots.total : 0
  const openSetup = () => setSetup({
    from: plan.pots?.from || now, reserveMonths: plan.pots?.reserveMonths ?? '',
    pots: Object.fromEntries(POTS.map(([k]) => [k, { share: plan.pots?.pots[k].share ?? '', start: plan.pots?.pots[k].start ?? 0 }])),
  })
  const total = setup ? POTS.reduce((s, [k]) => s + (Number(setup.pots[k].share) || 0), 0) : 0

  return (
    <div style={{ maxWidth: 960 }}>
      <PageHeader title="Money pots" subtitle="How much of the money is already meant for something"
        action={holds('cfo') && pots && <Button onClick={() => setMove({ from: '', to: 'stock', amount: '', reason: '' })}>Move or correct</Button>} />

      {!pots ? (
        <Card style={{ marginBottom: 16 }}>
          <Note style={{ marginBottom: 12 }}>The pots are not set up yet. {editor ? 'Set the share of each pot here, or upload your plan numbers on the Budget page.' : 'The CEO or the CFO can set them up.'}</Note>
          {editor && <Button onClick={openSetup}>Set up the pots</Button>}
        </Card>
      ) : <>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12, marginBottom: 16 }}>
          {pots.rows.map(r => (
            <Card key={r.key} style={{ padding: 16 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#0d1b2a' }}>{r.label}</div>
              <div style={{ fontSize: 21, fontWeight: 700, margin: '6px 0 4px', color: r.left < -0.5 ? '#a32a1c' : '#0d1b2a', whiteSpace: 'nowrap' }}>{mvr(r.left)}</div>
              <div style={{ fontSize: 12.5, color: '#77706a', lineHeight: 1.45 }}>
                {r.left < -0.5 ? 'This pot is short. ' : ''}{r.share}% of sales. {r.pays}
                {r.key === 'reserve' && goal ? `. Goal: ${mvr(goal)}` : ''}
              </div>
            </Card>
          ))}
        </div>

        <Card style={{ marginBottom: 16 }}>
          <H2>Does it match the bank?</H2>
          <Note style={{ marginBottom: 10 }}>The pots add up to <b style={{ color: '#0d1b2a' }}>{mvr(pots.total)}</b>. The bank, the drawer and the dollar account hold <b style={{ color: '#0d1b2a' }}>{mvr(bank)}</b> by your records.{' '}
            {Math.abs(gap) < 1 ? 'They match.' : gap > 0 ? `${mvr(gap)} is in no pot: money from before ${monthName(plan.pots.from)}, or put in by the owners.` : `The pots hold ${mvr(-gap)} more than there is: some sales are not paid yet, or money left that is in no pot.`}</Note>
          <Figures head={['In MVR', 'Started with', 'From sales', 'Spent', 'Moved', 'Left']}
            rows={pots.rows.map(r => [r.label, plain(r.began), plain(r.added), plain(r.spent), plain(r.moved), plain(r.left)])}
            foot={['Total', plain(pots.rows.reduce((s, r) => s + r.began, 0)), plain(pots.sales), plain(pots.rows.reduce((s, r) => s + r.spent, 0)), plain(pots.rows.reduce((s, r) => s + r.moved, 0)), plain(pots.total)]} />
          <Note style={{ marginTop: 10 }}>Counted from {dayName(`${plan.pots.from}-01`)}. {editor && <Button size="sm" variant="ghost" style={{ marginLeft: 8 }} onClick={openSetup}>Change the shares</Button>}</Note>
        </Card>
      </>}

      {ads != null && <Card style={{ marginBottom: 16 }}><H2>Ads money for {monthName(now)}</H2><Note>The budget has {mvr(ads)} for ads. The CFO sends it to the CEO on the 1st.{plan.budget[now].status !== 'approved' && ' This budget is not approved yet.'}</Note></Card>}

      <Card style={{ marginBottom: 16 }}>
        <H2>Money check: can the stock pot pay for the batch?</H2>
        <Note style={{ marginBottom: 10 }}>What is in the stock pot now, plus its share of the sales planned before the order month, less the batches before it.</Note>
        {checks.length ? checks.map(c => (
          <div key={c.month} style={{ display: 'flex', gap: '6px 16px', alignItems: 'center', flexWrap: 'wrap', padding: '12px 0', borderTop: '1px solid #f5f1ea' }}>
            <div style={{ flex: '1 1 260px' }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: '#0d1b2a' }}>{monthName(c.month)}: products for {mvr(c.products)}</div>
              <Note>{c.paid ? 'A supplier payment is recorded this month.' : <>Stock pot before paying: {mvr(c.before)}. {c.go ? `${mvr(c.left)} left after.` : `${mvr(-c.left)} short.`}{c.missing && ' Some months have no budget, so this is too low.'}</>}</Note>
            </div>
            <Badge color={c.paid ? 'blue' : c.go ? 'green' : 'red'}>{c.paid ? 'Paid' : c.go ? 'Go' : 'Wait, or order less'}</Badge>
          </div>
        )) : <Note>{!pots ? 'Set up the pots first.' : 'No coming batches are planned.'}</Note>}
        {editor && <Button size="sm" variant="ghost" style={{ marginTop: 10 }} onClick={() => setBatch([...(plan.batches || []), { month: '', products: '' }])}>Change the batches</Button>}
      </Card>

      {plan.moves.length > 0 && (
        <Card>
          <H2>Moves and corrections</H2>
          <Figures head={['Why', 'Pot', 'Day', 'By', 'Amount']} rows={plan.moves.slice(0, 30).map(m => [m.reason, POTS.find(p => p[0] === m.pot)?.[1], dayName(m.moved_on), m.by_name, mvr(m.amount)])} />
        </Card>
      )}

      {move && (
        <Modal title="Move or correct" subtitle="Only the pots change. Nothing is sent from the bank." width={460} onClose={() => setMove(null)}>
          <form onSubmit={async e => { e.preventDefault(); if (await act('pots/move', move, 'Pots updated')) setMove(null) }} style={{ display: 'grid', gap: 14 }}>
            <Select label="Take from" value={move.from} onChange={e => setMove({ ...move, from: e.target.value })} options={[NONE, ...POTS.map(([value, label]) => ({ value, label }))]} />
            <Select label="Put into" value={move.to} onChange={e => setMove({ ...move, to: e.target.value })} options={[NONE, ...POTS.map(([value, label]) => ({ value, label }))]} />
            <Input label="Amount in MVR" type="number" min="0.01" step="0.01" required value={move.amount} onChange={e => setMove({ ...move, amount: e.target.value })} />
            <Input label="Why" required maxLength={300} value={move.reason} onChange={e => setMove({ ...move, reason: e.target.value })} />
            <Button disabled={busy}>Save</Button>
          </form>
        </Modal>
      )}
      {setup && (
        <Modal title="Pot shares" subtitle={`They add up to ${Math.round(total * 100) / 100}%`} width={500} onClose={() => setSetup(null)}>
          <form onSubmit={async e => { e.preventDefault(); if (await act('settings/pots', { value: setup }, 'Pots saved')) setSetup(null) }} style={{ display: 'grid', gap: 12 }}>
            {POTS.map(([k, label]) => (
              <div key={k} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 90px 120px', gap: 10, alignItems: 'end' }}>
                <div style={{ fontSize: 13.5, color: '#0d1b2a', paddingBottom: 11 }}>{label}</div>
                <Input label="Share %" aria-label={`${label}: share`} type="number" min="0" max="100" step="any" required value={setup.pots[k].share} onChange={e => setSetup({ ...setup, pots: { ...setup.pots, [k]: { ...setup.pots[k], share: e.target.value } } })} />
                <Input label="Starts with" aria-label={`${label}: starts with`} type="number" step="any" required value={setup.pots[k].start} onChange={e => setSetup({ ...setup, pots: { ...setup.pots, [k]: { ...setup.pots[k], start: e.target.value } } })} />
              </div>
            ))}
            <Input label="Count sales and costs from" type="month" required value={setup.from} onChange={e => setSetup({ ...setup, from: e.target.value })} />
            <Input label="Reserve goal, in months of running costs" type="number" min="0" max="24" step="1" value={setup.reserveMonths} onChange={e => setSetup({ ...setup, reserveMonths: e.target.value })} />
            <Button disabled={busy || Math.abs(total - 100) > 0.001}>Save</Button>
          </form>
        </Modal>
      )}
      {batch && (
        <Modal title="Planned batches" subtitle="The month the order is placed, and what its products cost" width={460} onClose={() => setBatch(null)}>
          <form onSubmit={async e => { e.preventDefault(); if (await act('settings/batches', { value: batch.filter(b => b.month || b.products) }, 'Batches saved')) setBatch(null) }} style={{ display: 'grid', gap: 12 }}>
            {batch.map((b, i) => (
              <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <Input label="Month" type="month" value={b.month} onChange={e => setBatch(batch.map((x, j) => (j === i ? { ...x, month: e.target.value } : x)))} />
                <Input label="Products, MVR" type="number" min="0" step="any" value={b.products} onChange={e => setBatch(batch.map((x, j) => (j === i ? { ...x, products: e.target.value } : x)))} />
              </div>
            ))}
            <Note>Empty a line to take it out.</Note>
            <Button disabled={busy}>Save</Button>
          </form>
        </Modal>
      )}
      {toasts}
    </div>
  )
}
