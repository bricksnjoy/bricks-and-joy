import React, { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { openPage } from '../lib/openPage'
import { PageHeader, Card, Button, Spinner, useToast, Toasts } from '../components/UI'
import RoleCalendar from '../components/RoleCalendar'
import { Tabs } from '../components/PlanParts'
import { Check, ArrowRight } from 'lucide-react'

// The jobs that come round for your role. The server works out what is due
// (server/lib/roleTasks.js); ticking one saves who did it and when, and it is
// back by itself the next time.

const GROUPS = [
  { state: 'late', title: 'Late', color: '#c0392b' },
  { state: 'today', title: 'Today', color: '#0d1b2a' },
  { state: 'week', title: 'This week', color: '#0d1b2a' },
  { state: 'month', title: 'Later this month', color: '#77706a' },
]

const day = (d, opts) => new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', opts)
const SHORT = { day: 'numeric', month: 'short' }

function when(t) {
  if (t.waiting) return `${t.waiting.length} waiting`
  if (t.usual && t.state === 'late') return `${t.repeats}, missed last week`
  if (t.usual) return `${t.repeats}, usually ${day(t.usual, { weekday: 'long' })}`
  if (t.state === 'late') return `${t.repeats}, was due ${day(t.due, SHORT)}`
  if (t.state === 'month') return `${t.repeats}, due ${day(t.due, SHORT)}`
  return t.repeats
}
const doneAt = ts => new Date(ts).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })

function Task({ t, canTick, busy, onTick }) {
  const done = !!t.tick
  return (
    <div className="mt-row">
      <button type="button" role="checkbox" aria-checked={done} aria-label={t.title} disabled={!canTick || busy || (done && !t.tick.at)} onClick={() => onTick(t)} className="mt-tick">
        <span className={`mt-box ${done ? 'on' : ''}`}>{done && <Check size={15} color="#fff" strokeWidth={3} />}</span>
      </button>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: done ? '#77706a' : '#0d1b2a', lineHeight: 1.4 }}>{t.title}</div>
        <div style={{ fontSize: 12.5, color: '#77706a', lineHeight: 1.5, marginTop: 2 }}>
          {done && !t.tick.at ? 'Nothing left waiting' : done ? `Done by ${t.tick.by || 'somebody'}, ${doneAt(t.tick.at)}` : <>
            <span style={t.state === 'late' ? { color: '#c0392b', fontWeight: 600 } : undefined}>{when(t)}</span>
            {' · '}{t.area}<br />Done when: {t.done.charAt(0).toLowerCase() + t.done.slice(1)}
          </>}
        </div>
      </div>
      {!done && <Button variant="ghost" size="sm" onClick={() => openPage(t.page, t.view)} title={`Open the page for: ${t.title}`} style={{ flexShrink: 0 }}>Open <ArrowRight size={13} /></Button>}
    </div>
  )
}

export default function MyTasks() {
  const [info, setInfo] = useState(null)
  const [failed, setFailed] = useState('')
  const [role, setRole] = useState(null)
  const [busy, setBusy] = useState('')
  const [view, setView] = useState('list')
  const toast = useToast()

  const load = useCallback(async () => {
    const { data, error } = await supabase.roleTasks.get()
    if (error) setFailed(error.message)
    else { setInfo(data); setFailed('') }
  }, [])

  // Left open overnight, the list has to be today's again when they come back
  useEffect(() => {
    load()
    const again = () => { if (!document.hidden) load() }
    document.addEventListener('visibilitychange', again)
    const timer = setInterval(again, 3 * 60 * 1000)      // a new order brings a new task
    return () => { document.removeEventListener('visibilitychange', again); clearInterval(timer) }
  }, [load])

  async function tick(t) {
    setBusy(t.id)
    const { data, error } = await supabase.roleTasks.tick({ key: t.key, due: t.due, done: !t.tick, waiting: t.waiting })
    setBusy('')
    if (error) { toast.error(error.message); return load() }
    setInfo(data)
  }

  if (!info) return failed
    ? <Card><div style={{ fontSize: 14, color: '#0d1b2a', marginBottom: 12 }}>Your tasks could not be loaded: {failed}</div><Button onClick={load}>Try again</Button></Card>
    : <Spinner />

  if (!info.lists.length) return (
    <div>
      <PageHeader title="My tasks" />
      <Card><div style={{ fontSize: 14, color: '#667', lineHeight: 1.6 }}>Your login has no role yet, so there are no tasks here. The Admin login can give you one on the Security page.</div></Card>
    </div>
  )

  const list = info.lists.find(l => l.role === role) || info.lists[0]
  const open = list.tasks.filter(t => !t.tick)
  const done = list.tasks.filter(t => t.tick).sort((a, b) => (b.tick.at || '').localeCompare(a.tick.at || ''))
  const due = l => l.tasks.filter(t => !t.tick && ['late', 'today'].includes(t.state)).length
  const covering = list.cover && `${list.cover.name} is covering${list.holder ? ` for ${list.holder.name}` : ''}`
  const row = t => <Task key={t.id} t={t} canTick={list.mine} busy={!!busy} onTick={tick} />

  return (
    <div style={{ maxWidth: view === 'calendar' ? 1040 : 820 }}>
      <style>{`
        .mt-row { display: flex; gap: 6px; align-items: center; padding: 10px 0; border-top: 1px solid #f5f1ea; }
        .mt-row:first-child { border-top: none; }
        .mt-tick { width: 44px; height: 44px; margin-left: -10px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; background: none; border: none; cursor: pointer; border-radius: 10px; }
        .mt-tick:disabled { cursor: default; }
        .mt-tick:focus-visible, .mt-tab:focus-visible { outline: 2px solid #FFA500; outline-offset: 2px; }
        .mt-box { width: 24px; height: 24px; border-radius: 7px; border: 2px solid #b9b2a7; background: #fff; display: flex; align-items: center; justify-content: center; }
        .mt-tick:hover:not(:disabled) .mt-box { border-color: #1D9E75; }
        .mt-tick:disabled .mt-box:not(.on) { border-color: #e0dbd2; background: #faf9f6; }
        .mt-box.on { background: #1D9E75; border-color: #1D9E75; }
        .mt-tab { padding: 9px 16px; min-height: 40px; border-radius: 9px; font-size: 13px; font-weight: 600; font-family: inherit; cursor: pointer; background: #fff; color: #555; border: 1px solid #e6e0d6; }
        .mt-tab.on { background: #0d1b2a; border-color: #0d1b2a; color: #fff; }
      `}</style>

      <PageHeader title={list.mine ? 'My tasks' : `${list.label} tasks`}
        subtitle={[day(info.today, { weekday: 'long', day: 'numeric', month: 'long' }), covering].filter(Boolean).join('. ')} />

      {info.lists.length > 1 && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
          {info.lists.map(l => (
            <button key={l.role} type="button" className={`mt-tab ${l === list ? 'on' : ''}`} aria-pressed={l === list} onClick={() => setRole(l.role)}>
              {l.label}{due(l) > 0 && ` (${due(l)})`}
            </button>
          ))}
        </div>
      )}
      {!list.mine && <div style={{ fontSize: 13, color: '#77706a', marginBottom: 14 }}>You can look at this list. Only {list.cover?.name || list.holder?.name || `the ${list.label}`} can tick it.</div>}

      <Tabs tabs={[['list', 'List'], ['calendar', 'Calendar']]} value={view} onChange={setView} style={{ marginBottom: 16 }} />
      {view === 'calendar' && <RoleCalendar role={list.role} today={info.today} tasks={list.tasks} row={row} changed={list.tasks.filter(t => t.tick).length} />}

      {view === 'list' && !open.some(t => t.state !== 'month') && (
        <Card style={{ marginBottom: 16 }}><div style={{ fontSize: 14, color: '#1b5e46', fontWeight: 600 }}>All done for this week.</div></Card>
      )}
      {view === 'list' && GROUPS.map(g => {
        const tasks = open.filter(t => t.state === g.state).sort((a, b) => (a.usual || a.due).localeCompare(b.usual || b.due))
        return tasks.length > 0 && (
          <Card key={g.state} style={{ marginBottom: 16 }}>
            <h2 style={{ fontSize: 15, fontWeight: 700, color: g.color, margin: '0 0 6px' }}>{g.title} ({tasks.length})</h2>
            <div>{tasks.map(row)}</div>
          </Card>
        )
      })}
      {view === 'list' && done.length > 0 && (
        <Card>
          <h2 style={{ fontSize: 15, fontWeight: 700, color: '#1b5e46', margin: '0 0 6px' }}>Done ({done.length})</h2>
          <div>{done.map(row)}</div>
        </Card>
      )}
      <Toasts toasts={toast.toasts} />
    </div>
  )
}
