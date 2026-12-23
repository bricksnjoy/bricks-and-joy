import React, { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { localToday } from '../lib/dates'
import { logAudit } from '../lib/audit'
import { blockedByLock } from '../lib/periodLock'
import { dollarsHeld, dollarUses, USD_MINIMUM } from '../lib/dollars'
import { PageHeader, Card, Button, Input, Select, Modal, Spinner, FormRow, useToast, Toasts } from '../components/UI'
import { DollarSign, Plus, Trash2, Send, AlertTriangle } from 'lucide-react'

const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n }
const two = n => num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const day = d => String(d || '').slice(0, 10)
const EMPTY = { usd: '', rate: '', amount: '', book_id: '', reference: '', note: '' }

export default function Dollars() {
  const [data, setData] = useState({ expenses: [], supplierPayments: [], usdMoves: [] })
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [modal, setModal] = useState(null)   // 'bought' | 'used'
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const toast = useToast()

  useEffect(() => { load() }, [])

  async function load() {
    const [e, p, m] = await Promise.all([
      supabase.from('expenses').select('*'),
      supabase.from('supplier_payments').select('*'),
      supabase.from('usd_movements').select('*').order('occurred_on', { ascending: false }),
    ])
    const err = e.error || p.error || m.error
    setLoadError(err ? err.message || 'Could not load the dollar account' : '')
    setData({ expenses: e.data || [], supplierPayments: p.data || [], usdMoves: m.data || [] })
    setLoading(false)
  }

  const held = useMemo(() => dollarsHeld(data), [data])

  // Everything dollars can have paid for, newest first
  const books = useMemo(() => [
    ...data.expenses.filter(e => (e.paid_from || 'bank') !== 'cash')
      .map(e => ({ id: 'expense:' + e.id, date: day(e.expense_date), label: e.description || e.category || 'Cost', amount: num(e.amount) })),
    ...data.supplierPayments
      .map(p => ({ id: 'spay:' + p.id, date: day(p.payment_date), label: `Supplier payment · ${p.batch_no || p.supplier_name || ''}`, amount: num(p.amount) })),
  ].sort((a, b) => b.date.localeCompare(a.date)), [data])

  const rows = useMemo(() => {
    const live = new Set(dollarUses(data).map(u => u.id))
    const byId = new Map(books.map(b => [b.id, b]))
    return [...data.usdMoves]
      .sort((a, b) => day(b.occurred_on).localeCompare(day(a.occurred_on)) || String(b.created_at).localeCompare(String(a.created_at)))
      .map(m => ({ ...m, book: byId.get(m.book_id), gone: m.kind === 'used' && !live.has(m.id) }))
  }, [data, books])

  function open(kind) {
    setForm({ ...EMPTY, occurred_on: localToday(), rate: kind === 'bought' && held.rate ? String(+held.rate.toFixed(2)) : '' })
    setModal(kind)
  }

  // Dollars and rate fill in the rufiyaa; the total can still be typed over
  const setBuy = (k, v) => setForm(f => {
    const n = { ...f, [k]: v }
    if (num(n.usd) > 0 && num(n.rate) > 0) n.amount = (num(n.usd) * num(n.rate)).toFixed(2)
    return n
  })

  function pick(id) {
    const b = books.find(x => x.id === id)
    setForm(f => ({ ...f, book_id: id, occurred_on: b?.date || f.occurred_on,
      usd: f.usd || (b && held.rate ? (b.amount / held.rate).toFixed(2) : '') }))
  }

  async function save() {
    const usd = +num(form.usd).toFixed(2)
    if (usd <= 0) { toast.error('Enter the dollars'); return }
    if (!form.occurred_on) { toast.error('Enter the date'); return }
    if (modal === 'bought' && num(form.amount) <= 0) { toast.error('Enter what you paid in MVR'); return }
    if (modal === 'used' && !form.book_id) { toast.error('Pick what the dollars paid for'); return }
    if (modal === 'used' && usd > held.usd + 0.004) { toast.error(`Only $${two(held.usd)} is in the account`); return }
    if (await blockedByLock(form.occurred_on, { action: 'save this' })) return
    setSaving(true)
    const { error } = await supabase.from('usd_movements').insert({
      kind: modal, usd, occurred_on: form.occurred_on,
      amount: modal === 'bought' ? +num(form.amount).toFixed(2) : null,
      book_id: modal === 'used' ? form.book_id : null,
      reference: form.reference.trim() || null, note: form.note.trim() || null,
    })
    setSaving(false)
    if (error) { toast.error('Failed: ' + error.message); return }
    logAudit('create', 'dollars', `${modal} $${two(usd)}`, { kind: modal, usd, amount: num(form.amount) || null })
    toast.success(modal === 'bought' ? 'Saved. Match it in Reconciliation to the transfer that paid for it' : 'Saved')
    setModal(null); load()
  }

  async function del(m) {
    const warn = m.kind === 'bought' ? ' If it is matched in Reconciliation, unmatch it there too.' : ' The cost itself stays, and counts as paid from the main bank account again.'
    if (!window.confirm(`Delete this $${two(m.usd)} entry?${warn}`)) return
    if (await blockedByLock(day(m.occurred_on), { action: 'delete this' })) return
    const { error } = await supabase.from('usd_movements').delete().eq('id', m.id)
    if (error) { toast.error('Failed: ' + error.message); return }
    logAudit('delete', 'dollars', `${m.kind} $${two(m.usd)}`, { kind: m.kind, usd: m.usd })
    toast.success('Deleted'); load()
  }

  if (loading) return <Spinner />
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const blocked = !!loadError

  return (
    <div>
      <PageHeader title="Dollar account" subtitle="Dollars you bought, what you used them for, and what is left"
        action={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="ghost" onClick={() => open('used')} disabled={blocked}><Send size={14} /> Use dollars</Button>
            <Button onClick={() => open('bought')} disabled={blocked}><Plus size={15} /> Buy dollars</Button>
          </div>
        } />

      {loadError && (
        <Card style={{ marginBottom: 16, background: '#fffaf2', border: '1px solid #f3e4c8', fontSize: 12.5, color: '#8a6a2a' }}>
          <AlertTriangle size={15} style={{ verticalAlign: 'middle', marginRight: 8 }} />Could not load everything, so the figures may be wrong: {loadError}
        </Card>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 18 }}>
        {[
          ['In the account', `$${two(held.usd)}`, held.usd < 0 ? '#E24B4A' : '#0d1b2a', '#f5f5f7', `MVR ${two(held.mvr)} at what you paid`],
          ['Free to spend', `$${two(held.free)}`, '#1D9E75', '#E9F7F1', `the bank keeps $${USD_MINIMUM} as the minimum`],
          ['Bought', `$${two(held.usdIn)}`, '#2f6fc0', '#EAF2FD', held.rate ? `average rate ${two(held.rate)}` : 'nothing yet'],
          ['Used', `$${two(held.usdOut)}`, '#E24B4A', '#FDECEC', 'on costs and suppliers'],
        ].map(([label, value, color, bg, sub]) => (
          <div key={label} style={{ background: bg, borderRadius: 14, padding: '15px 17px' }}>
            <div style={{ fontSize: 20, fontWeight: 800, color, letterSpacing: '-0.5px' }}>{value}</div>
            <div style={{ fontSize: 11.5, color: '#666', fontWeight: 600, marginTop: 3 }}>{label}</div>
            <div style={{ fontSize: 10.5, color: '#888', marginTop: 2 }}>{sub}</div>
          </div>
        ))}
      </div>

      <Card style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '15px 20px', borderBottom: '1px solid #f2f2f2' }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: '#0d1b2a' }}>Dollars in and out</div>
          <div style={{ fontSize: 11.5, color: '#888', marginTop: 2 }}>Buying dollars is not a cost. It becomes one when you use them.</div>
        </div>
        {rows.length === 0 ? (
          <div style={{ padding: '46px 20px', textAlign: 'center', color: '#999', fontSize: 13 }}>
            <DollarSign size={30} color="#e0dcd4" style={{ marginBottom: 10 }} /><div>No dollars recorded yet.</div>
          </div>
        ) : rows.map(m => {
          const inn = m.kind === 'bought'
          return (
            <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '13px 20px', borderBottom: '1px solid #f6f6f6' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: '#0d1b2a', overflowWrap: 'anywhere' }}>{inn ? 'Bought dollars' : m.book?.label || 'Used'}</div>
                <div style={{ fontSize: 11.5, color: '#888', marginTop: 2, overflowWrap: 'anywhere' }}>
                  {new Date(day(m.occurred_on) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                  {inn && ` · MVR ${two(m.amount)} at ${two(num(m.amount) / num(m.usd))}`}
                  {m.reference && ` · ${m.reference}`}{m.note && ` · ${m.note}`}
                </div>
                {m.gone && <div style={{ fontSize: 11.5, color: '#b26a00', marginTop: 3 }}>The cost this paid for was deleted, so it isn't counted. Delete this too, or add it again.</div>}
              </div>
              <div style={{ fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap', color: m.gone ? '#aaa' : inn ? '#1D9E75' : '#c62828' }}>{inn ? '+' : '−'}${two(m.usd)}</div>
              <button onClick={() => del(m)} aria-label="Delete" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#bbb', padding: 6 }}><Trash2 size={14} /></button>
            </div>
          )
        })}
      </Card>

      {modal && (
        <Modal title={modal === 'bought' ? 'Buy dollars' : 'Use dollars'} width={480} onClose={() => setModal(null)}
          subtitle={modal === 'bought' ? 'Rufiyaa from the main account, turned into dollars' : `$${two(held.usd)} in the account, $${two(held.free)} free to spend`}>
          {modal === 'bought' ? (
            <>
              <FormRow>
                <Input label="Dollars" type="number" inputMode="decimal" value={form.usd} onChange={e => setBuy('usd', e.target.value)} />
                <Input label="Rate" type="number" inputMode="decimal" value={form.rate} onChange={e => setBuy('rate', e.target.value)} />
              </FormRow>
              <FormRow>
                <Input label="Paid in MVR" type="number" inputMode="decimal" value={form.amount} onChange={e => set('amount', e.target.value)} />
                <Input label="Date" type="date" value={form.occurred_on} onChange={e => set('occurred_on', e.target.value)} />
              </FormRow>
            </>
          ) : (
            <>
              <Select label="What it paid for" value={form.book_id} onChange={e => pick(e.target.value)} style={{ marginBottom: 6 }}
                options={[{ value: '', label: 'Pick a cost or supplier payment' }, ...books.map(b => ({ value: b.id, label: `${b.date} · ${b.label} · MVR ${two(b.amount)}` }))]} />
              <div style={{ fontSize: 11.5, color: '#888', marginBottom: 14, lineHeight: 1.5 }}>Not in the list? Save it first in Cost Management or Purchase Orders, then come back.</div>
              <FormRow>
                <Input label="Dollars sent" type="number" inputMode="decimal" value={form.usd} onChange={e => set('usd', e.target.value)} />
                <Input label="Date" type="date" value={form.occurred_on} onChange={e => set('occurred_on', e.target.value)} />
              </FormRow>
            </>
          )}
          <FormRow>
            <Input label="Bank reference" value={form.reference} onChange={e => set('reference', e.target.value)} />
            <Input label="Note" value={form.note} onChange={e => set('note', e.target.value)} />
          </FormRow>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="ghost" onClick={() => setModal(null)}>Cancel</Button>
            <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
          </div>
        </Modal>
      )}
      <Toasts toasts={toast.toasts} />
    </div>
  )
}
