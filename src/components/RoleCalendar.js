import React, { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Card, Button, Spinner } from './UI'
import { MonthPicker, Note } from './PlanParts'

// A month of one role's tasks. Daily tasks would fill every square, so a day only
// shows how many of them were done; the weekly and monthly ones are written out.

const LOOK = {
  done: { bg: '#e6f4ee', text: '#1b5e46', dot: '#1D9E75', word: 'Done' },
  missed: { bg: '#fdecea', text: '#a32a1c', dot: '#c0392b', word: 'Not done' },
  open: { bg: '#fdf1d8', text: '#7a4d00', dot: '#e59a00', word: 'To do' },
}
const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// `row` draws a task that can still be ticked, the same as in the list
export default function RoleCalendar({ role, today, tasks, row, changed }) {
  const [month, setMonth] = useState(today.slice(0, 7))
  const [day, setDay] = useState(today)
  const [info, setInfo] = useState(null)
  const [failed, setFailed] = useState('')
  const [again, setAgain] = useState(0)

  useEffect(() => {
    let live = true
    supabase.roleTasks.get(`calendar/${month}`).then(({ data, error }) => {
      if (!live) return
      setFailed(error?.message || '')
      if (data) setInfo(data)
    })
    return () => { live = false }
  }, [month, changed, again])

  if (failed) return <Card><Note style={{ marginBottom: 12 }}>The calendar could not be loaded: {failed}</Note><Button onClick={() => setAgain(n => n + 1)}>Try again</Button></Card>
  if (!info || info.month !== month) return <Spinner />

  const turns = info.lists.find(l => l.role === role)?.turns || []
  const first = new Date(`${month}-01T00:00:00`)
  const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  const onDay = d => turns.filter(t => t.day === d)
  const pick = m => { setMonth(m); setDay(m === today.slice(0, 7) ? today : `${m}-01`) }
  const chosen = onDay(day)

  return (
    <div>
      <style>{`
        .rc-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 1px; background: #e9e3d8; border: 1px solid #e9e3d8; border-radius: 12px; overflow: hidden; }
        .rc-day { background: #fff; min-height: 104px; padding: 7px; border: none; font-family: inherit; text-align: left; cursor: pointer; display: flex; flex-direction: column; gap: 3px; align-items: stretch; }
        .rc-day:hover { background: #fdfbf7; }
        .rc-day.on { box-shadow: inset 0 0 0 2px #FFA500; }
        .rc-day:focus-visible { outline: 2px solid #0d1b2a; outline-offset: -3px; }
        .rc-chip { font-size: 11.5px; line-height: 1.3; border-radius: 5px; border: 3px solid transparent; padding: 0 3px; flex-shrink: 0; font-weight: 600; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
        .rc-dots { display: none; gap: 3px; flex-wrap: wrap; }
        .rc-dot { width: 8px; height: 8px; border-radius: 50%; }
        @media (max-width: 768px) { .rc-day { min-height: 58px; padding: 5px; } .rc-chip, .rc-daily { display: none; } .rc-dots { display: flex; } }
      `}</style>
      <Card style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
          <MonthPicker month={month} onChange={pick} />
          <div style={{ display: 'flex', gap: 14, fontSize: 12.5, color: '#5f5850' }}>
            {Object.values(LOOK).map(l => <span key={l.word} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><span className="rc-dot" style={{ background: l.dot }} />{l.word}</span>)}
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', textAlign: 'center', fontSize: 12, fontWeight: 600, color: '#77706a', marginBottom: 6 }}>{WEEK.map(w => <div key={w}>{w}</div>)}</div>
        <div className="rc-grid">
          {Array.from({ length: first.getDay() }, (_, i) => <div key={`before${i}`} style={{ background: '#faf8f4' }} />)}
          {Array.from({ length: count }, (_, i) => {
            const d = `${month}-${String(i + 1).padStart(2, '0')}`
            const all = onDay(d), daily = all.filter(t => t.daily), rest = all.filter(t => !t.daily)
            const ticked = daily.filter(t => t.tick).length
            return (
              <button key={d} type="button" className={`rc-day ${d === day ? 'on' : ''}`} onClick={() => setDay(d)} aria-pressed={d === day}
                aria-label={`${new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}, ${all.length} tasks`}>
                <span style={{ fontSize: 13, fontWeight: 700, color: d === today ? '#fff' : '#0d1b2a', background: d === today ? '#0d1b2a' : 'none', borderRadius: 99, minWidth: 22, height: 22, padding: '0 5px', boxSizing: 'border-box', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' }}>{i + 1}</span>
                {rest.map(t => <span key={t.id} className="rc-chip" style={{ background: LOOK[t.state].bg, color: LOOK[t.state].text }}>{t.title}</span>)}
                {daily.length > 0 && d <= today && <span className="rc-daily" style={{ fontSize: 11.5, color: ticked < daily.length && d < today ? '#a32a1c' : '#5f5850', marginTop: 'auto' }}>{ticked} of {daily.length} daily</span>}
                <span className="rc-dots">
                  {rest.map(t => <span key={t.id} className="rc-dot" style={{ background: LOOK[t.state].dot }} />)}
                </span>
              </button>
            )
          })}
        </div>
      </Card>

      <Card>
        <h2 style={{ fontSize: 15, fontWeight: 700, color: '#0d1b2a', margin: '0 0 6px' }}>{new Date(`${day}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
        {!chosen.length && <Note>{turns.length ? 'Nothing on this day.' : 'The task lists had not started yet.'}</Note>}
        {chosen.map(t => {
          const live = tasks.find(x => x.id === t.id)
          if (live) return row(live)
          return (
            <div key={t.id} className="mt-row" style={{ justifyContent: 'space-between' }}>
              <div><div style={{ fontSize: 14, fontWeight: 600, color: '#0d1b2a' }}>{t.title}</div>
                <Note>{t.area}{t.tick ? `. Done by ${t.tick.by || 'somebody'}` : t.daily && t.state !== 'done' ? '. Daily' : ''}</Note></div>
              <span style={{ background: LOOK[t.state].bg, color: LOOK[t.state].text, borderRadius: 99, padding: '3px 10px', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' }}>{LOOK[t.state].word}</span>
            </div>
          )
        })}
      </Card>
    </div>
  )
}
