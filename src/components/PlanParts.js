import React, { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { loadBooks, addMonths, monthName } from '../lib/plan'
import { Card, Button, Spinner, useToast, Toasts } from './UI'
import { ChevronLeft, ChevronRight } from 'lucide-react'

// What the KPI and money pages share: loading, saving, the month at the top.

/** The plan, and the shop's records when a page needs them. */
export function usePlan({ books: wantBooks = true } = {}) {
  const [plan, setPlan] = useState(null)
  const [books, setBooks] = useState(null)
  const [failed, setFailed] = useState('')
  const [busy, setBusy] = useState(false)
  const toast = useToast()

  const load = useCallback(async () => {
    setFailed('')
    try {
      const [p, b] = await Promise.all([supabase.plan.get(), wantBooks ? loadBooks() : null])
      if (p.error) throw new Error(p.error.message)
      setPlan(p.data); setBooks(b)
    } catch (e) { setFailed(e.message || 'the connection dropped') }
  }, [wantBooks])
  useEffect(() => { load() }, [load])

  // Saves, and shows the page as the server now has it. True when it worked.
  async function act(path, body, done) {
    setBusy(true)
    const { data, error } = await supabase.plan.post(path, body)
    setBusy(false)
    if (error) { toast.error(error.message); return false }
    setPlan(data)
    if (done) toast.success(done)
    return true
  }

  const waiting = failed
    ? <Card><div style={{ fontSize: 14, color: '#0d1b2a', marginBottom: 12 }}>This page could not be loaded: {failed}</div><Button onClick={load}>Try again</Button></Card>
    : !plan || (wantBooks && !books) ? <Spinner /> : null
  const holds = role => !!plan?.me.roles.includes(role)
  return { plan, books, busy, act, waiting, holds, toast, toasts: <Toasts toasts={toast.toasts} /> }
}

export const roleName = (plan, role) => {
  const h = plan.holders.find(x => x.role === role)
  const person = h?.cover?.name || h?.holder?.name
  return person ? `${h.label} (${person})` : role.toUpperCase()
}

export function MonthPicker({ month, onChange, min, max }) {
  const step = { width: 40, height: 40, borderRadius: 9, border: '1px solid #e6e0d6', background: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#0d1b2a' }
  const button = (to, label, Icon, off) => (
    <button type="button" aria-label={label} disabled={off} onClick={() => onChange(to)} style={{ ...step, opacity: off ? 0.35 : 1, cursor: off ? 'default' : 'pointer' }}><Icon size={18} /></button>
  )
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      {button(addMonths(month, -1), 'Month before', ChevronLeft, min && month <= min)}
      <div aria-live="polite" style={{ minWidth: 132, textAlign: 'center', fontWeight: 700, fontSize: 15, color: '#0d1b2a' }}>{monthName(month)}</div>
      {button(addMonths(month, 1), 'Next month', ChevronRight, max && month >= max)}
    </div>
  )
}

export function Tabs({ tabs, value, onChange, style }) {
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', ...style }}>
      {tabs.map(([id, label]) => (
        <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange(id)} style={{
          padding: '9px 16px', minHeight: 40, borderRadius: 9, fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer',
          background: id === value ? '#0d1b2a' : '#fff', color: id === value ? '#fff' : '#555', border: `1px solid ${id === value ? '#0d1b2a' : '#e6e0d6'}`,
        }}>{label}</button>
      ))}
    </div>
  )
}

export const H2 = ({ children, style }) => <h2 style={{ fontSize: 15, fontWeight: 700, color: '#0d1b2a', margin: '0 0 6px', ...style }}>{children}</h2>
export const Note = ({ children, style }) => <div style={{ fontSize: 13, color: '#77706a', lineHeight: 1.55, ...style }}>{children}</div>

/** A plain table of figures: first column text, the rest right-aligned. Scrolls inside itself on a phone. */
export function Figures({ head, rows, foot }) {
  const cell = (c, i, extra) => <td key={i} style={{ padding: '9px 10px', textAlign: i ? 'right' : 'left', whiteSpace: i ? 'nowrap' : 'normal', fontVariantNumeric: 'tabular-nums', ...extra }}>{c}</td>
  return (
    <div style={{ overflowX: 'auto', overscrollBehaviorX: 'contain' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5, color: '#0d1b2a' }}>
        <thead><tr>{head.map((h, i) => <th key={i} scope="col" style={{ padding: '6px 10px', textAlign: i ? 'right' : 'left', fontSize: 12, color: '#77706a', fontWeight: 600, borderBottom: '1px solid #e6e0d6', whiteSpace: 'nowrap' }}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} style={{ borderBottom: '1px solid #f5f1ea' }}>{r.map((c, j) => cell(c, j))}</tr>)}</tbody>
        {foot && <tfoot><tr>{foot.map((c, j) => cell(c, j, { fontWeight: 700, borderTop: '1px solid #cfc8bb' }))}</tr></tfoot>}
      </table>
    </div>
  )
}
