import React, { useState } from 'react'
import { mvr, dayName } from '../lib/plan'
import { openPage } from '../lib/openPage'
import { uploadImage, SLIP } from '../lib/uploadImage'
import { PageHeader, Card, Button, Input, Select, Badge, Modal } from '../components/UI'
import { usePlan, roleName, Tabs, H2, Note } from '../components/PlanParts'
import { Plus, Paperclip } from 'lucide-react'

// Asking before money is spent, and the yes or no. Who has to say yes is worked
// out on the server (server/lib/plan.js needsYes): this page only shows it.

const KINDS = [
  { value: 'expense', label: 'Expense' }, { value: 'own-money', label: 'Own money to pay back' }, { value: 'refund', label: 'Refund' },
  { value: 'discount', label: 'Extra discount' }, { value: 'price', label: 'Price change' }, { value: 'write-off', label: 'Stock write-off' }, { value: 'other', label: 'Other' },
]
const STATUS = {
  waiting: ['Waiting', 'amber'], approved: ['Approved', 'green'], sent_back: ['Sent back', 'red'], paid: ['Paid', 'blue'], withdrawn: ['Taken back', 'gray'],
}
const EMPTY = { kind: 'expense', what: '', amount: '', receipt_url: '' }

export default function MoneyRequests() {
  const { plan, busy, act, waiting, holds, toast, toasts } = usePlan({ books: false })
  const [tab, setTab] = useState('open')
  const [form, setForm] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [back, setBack] = useState(null)
  const [limits, setLimits] = useState(null)
  if (waiting) return waiting

  const { rules } = plan
  const forMe = plan.requests.filter(r => r.canAnswer)
  const open = plan.requests.filter(r => !r.canAnswer && (r.status === 'waiting' || (r.status === 'approved' && r.paidKind)))
  const done = plan.requests.filter(r => !r.canAnswer && !open.includes(r))

  async function attach(e) {
    const file = e.target.files[0]
    if (!file) return
    setUploading(true)
    try {
      const { url } = await uploadImage(file, { prefix: 'request', preset: SLIP })
      if (!url || url.startsWith('data:')) throw new Error('the upload did not go through')
      setForm(f => f && ({ ...f, receipt_url: url }))
    } catch (err) { toast.error(`The receipt was not added: ${err.message}`) }
    setUploading(false)
  }
  async function send(e) {
    e.preventDefault()
    if (await act('requests', form, 'Request saved')) setForm(null)
  }

  const row = (r, i) => {
    const [label, color] = STATUS[r.status]
    const missing = r.needs.filter(n => !r.yes.some(y => y.role === n))
    const said = r.yes.filter(y => !y.asking).map(y => y.name)
    return (
      <div key={r.id} style={{ padding: '14px 0', borderTop: i ? '1px solid #f5f1ea' : 'none', display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ flex: '1 1 260px', minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: '#0d1b2a', overflowWrap: 'anywhere' }}>{r.what}</div>
          <Note>
            {KINDS.find(k => k.value === r.kind)?.label || r.kind}, asked by {r.asked_by_name}, {dayName(r.created_at)}
            {r.status === 'waiting' && <><br />Waiting for the {missing.map(m => roleName(plan, m)).join(' and the ')}{said.length > 0 && `. ${said.join(', ')} said yes`}</>}
            {r.status === 'approved' && <><br />{r.needs.length ? `${said.join(' and ')} said yes` : 'Small expense, no approval needed'}{r.paidKind && '. Not paid yet'}</>}
            {r.status === 'sent_back' && <><br />{r.answered_by_name}: {r.note}</>}
            {r.status === 'paid' && <><br />Paid by {r.paid_by_name}, {dayName(r.paid_at)}</>}
          </Note>
          {r.receipt_url && <a href={r.receipt_url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 13, color: '#1565c0', display: 'inline-flex', gap: 5, alignItems: 'center', marginTop: 4 }}><Paperclip size={13} /> Receipt</a>}
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: '#0d1b2a', marginBottom: 4 }}>{r.amount == null ? '' : mvr(r.amount)}</div>
          <Badge color={color}>{label}</Badge>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {r.canAnswer && <>
            <Button disabled={busy} onClick={() => act(`requests/${r.id}/yes`, {}, 'Approved')}>Approve</Button>
            <Button variant="ghost" disabled={busy} onClick={() => setBack({ id: r.id, note: '' })}>Send back</Button>
          </>}
          {r.status === 'approved' && r.paidKind && holds('cfo') && <Button disabled={busy} onClick={() => act(`requests/${r.id}/paid`, {}, 'Marked as paid')}>Mark as paid</Button>}
          {r.status === 'waiting' && r.mine && <Button variant="ghost" disabled={busy} onClick={() => act(`requests/${r.id}/withdraw`, {}, 'Taken back')}>Take back</Button>}
        </div>
      </div>
    )
  }

  const shown = tab === 'open' ? open : done
  return (
    <div style={{ maxWidth: 900 }}>
      <PageHeader title="Requests and approvals" subtitle="Ask before money is spent. Nobody approves their own request."
        action={<Button onClick={() => setForm(EMPTY)}><Plus size={15} /> New request</Button>} />

      {forMe.length > 0 && (
        <Card style={{ marginBottom: 16, border: '1px solid #f3c46b' }}>
          <H2>Waiting for your yes ({forMe.length})</H2>
          {forMe.map(row)}
        </Card>
      )}
      <Tabs tabs={[['open', `Open (${open.length})`], ['done', `Finished (${done.length})`]]} value={tab} onChange={setTab} style={{ marginBottom: 14 }} />
      <Card style={{ marginBottom: 16 }}>
        {shown.length ? shown.map(row) : <Note>{tab === 'open' ? 'Nothing is waiting.' : 'Finished requests from the last 12 months will be here.'}</Note>}
      </Card>

      <Card>
        <H2>Who approves</H2>
        {rules ? (
          <Note>
            An expense up to {mvr(rules.free)} needs no approval, only the receipt. Above that the CFO approves, and above {mvr(rules.both)} the CEO and the CFO both do.
            When the CFO asks, the CEO approves. When the person who has to approve is away, the Admin login sets who covers on the Security page.
          </Note>
        ) : <Note>No limits are set, so every request needs the CFO’s yes, or the CEO’s when the CFO asks.</Note>}
        {(holds('ceo') || holds('cfo')) && <Button variant="ghost" size="sm" style={{ marginTop: 12 }} onClick={() => setLimits({ free: rules?.free ?? '', both: rules?.both ?? '' })}>Change limits</Button>}
        <Note style={{ marginTop: 12 }}>Marking a request paid does not add the cost to your books. Add it in <button type="button" onClick={() => openPage('costs')} style={{ background: 'none', border: 'none', padding: 0, color: '#1565c0', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>Cost Management</button> as usual.</Note>
      </Card>

      {form && (
        <Modal title="New request" width={480} onClose={() => setForm(null)}>
          <form onSubmit={send} style={{ display: 'grid', gap: 14 }}>
            <Select label="Kind" value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })} options={KINDS} />
            <Input label="What is it for" required maxLength={300} value={form.what} onChange={e => setForm({ ...form, what: e.target.value })} />
            <Input label={['price', 'other'].includes(form.kind) ? 'Amount in MVR, if there is one' : 'Amount in MVR'} type="number" min="0.01" step="0.01" required={!['price', 'other'].includes(form.kind)} value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} />
            <label style={{ fontSize: 13.5, color: '#0d1b2a' }}>
              Receipt or quote{form.receipt_url && ' (added)'}
              <input type="file" accept="image/*,application/pdf" onChange={attach} style={{ display: 'block', marginTop: 6, fontSize: 13, maxWidth: '100%' }} />
            </label>
            <Button disabled={busy || uploading}>{uploading ? 'Adding the receipt…' : 'Send request'}</Button>
          </form>
        </Modal>
      )}
      {back && (
        <Modal title="Send back" width={440} onClose={() => setBack(null)}>
          <form onSubmit={async e => { e.preventDefault(); if (await act(`requests/${back.id}/back`, { note: back.note }, 'Sent back')) setBack(null) }} style={{ display: 'grid', gap: 14 }}>
            <Input label="Why, or what to change" required maxLength={500} value={back.note} onChange={e => setBack({ ...back, note: e.target.value })} />
            <Button disabled={busy}>Send back</Button>
          </form>
        </Modal>
      )}
      {limits && (
        <Modal title="Approval limits" width={440} onClose={() => setLimits(null)}>
          <form onSubmit={async e => { e.preventDefault(); if (await act('settings/rules', { value: limits }, 'Limits saved')) setLimits(null) }} style={{ display: 'grid', gap: 14 }}>
            <Input label="No approval needed up to (MVR)" type="number" min="0" step="1" required value={limits.free} onChange={e => setLimits({ ...limits, free: e.target.value })} />
            <Input label="CEO and CFO both above (MVR)" type="number" min="0" step="1" required value={limits.both} onChange={e => setLimits({ ...limits, both: e.target.value })} />
            <Note>New limits count for new requests. The change is kept in the Audit Log.</Note>
            <Button disabled={busy}>Save</Button>
          </form>
        </Modal>
      )}
      {toasts}
    </div>
  )
}
