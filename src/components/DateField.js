import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { toLocalISO } from '../lib/dates'

// Stands in for <input type="date | time | datetime-local | month"> everywhere in
// the back office, on computers and phones alike. Same props and the same values
// in and out ("2026-12-31", "13:00", "2026-12-31T13:00", "2026-12"), so a page
// only has to swap the tag. Click to pick, or type it: "5 jan", "1:07 pm".

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const pad = n => String(n).padStart(2, '0')
const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`
const partsOf = s => { const [y, m, d] = s.split('-').map(Number); return [y, m - 1, d] }
const realDay = (y, m, d) => { const x = new Date(y, m, d); return y > 999 && x.getMonth() === m && x.getDate() === d }
const plus = (s, days) => { const [y, m, d] = partsOf(s); return toLocalISO(new Date(y, m, d + days)) }
// The same day in another month, or that month's last day
const plusMonths = (s, n) => { const [y, m, d] = partsOf(s); return toLocalISO(new Date(y, m + n, Math.min(d, new Date(y, m + n + 1, 0).getDate()))) }

function split(type, value) {
  const v = String(value || '')
  if (type === 'time') return { date: '', time: /^\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(v) ? v.slice(0, 5) : '' }
  if (type === 'month') return { date: /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? `${v}-01` : '', time: '' }
  const m = v.match(type === 'date' ? /^(\d{4}-\d\d-\d\d)$/ : /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d)(:\d\d(\.\d+)?)?$/)
  return m ? { date: m[1], time: m[2] || '' } : { date: '', time: '' }
}
const join = (type, { date, time }) => type === 'time' ? time : type === 'date' ? date : type === 'month' ? date.slice(0, 7) : date && time ? `${date}T${time}` : ''

const showTime = t => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}` }
function show(type, value) {
  const { date, time } = split(type, value)
  if (type === 'time') return time ? showTime(time) : ''
  if (!date) return ''
  const [y, m, d] = partsOf(date)
  if (type === 'date') return `${d} ${MON[m]} ${y}`
  if (type === 'month') return `${MON[m]} ${y}`
  // Both together have to fit a narrow box: the year only when it isn't this one
  return `${d} ${MON[m]}${y === new Date().getFullYear() ? '' : ` ${pad(y % 100)}`}, ${showTime(time)}`
}

// An hour with no AM or PM is taken as one the shop keeps: 7 to 11 morning, the rest afternoon
const shopHour = h => h >= 7 && h <= 11 ? h : h === 12 ? 12 : h + 12

function readTime(text) {
  const m = text.trim().toLowerCase().match(/^(\d{1,2})(?:[:.\s]?(\d\d))?(?::\d\d)?\s*(a|p)?\.?(?:m\.?)?$/)
  if (!m) return ''
  let h = Number(m[1]); const min = Number(m[2] || 0)
  if (min > 59 || h > 23 || (m[3] && (h < 1 || h > 12))) return ''
  if (m[3]) h = (h % 12) + (m[3] === 'p' ? 12 : 0)
  else if (h >= 1 && h <= 12 && m[1][0] !== '0') h = shopHour(h)
  return `${pad(h)}:${pad(min)}`
}

// 3/4 is read the way this computer writes dates, as the browser's own box did
const dayFirst = () => new Intl.DateTimeFormat().formatToParts(new Date(2026, 11, 31)).find(p => p.type === 'day' || p.type === 'month')?.type === 'day'
const fullYear = y => y < 100 ? 2000 + y : y

function readDate(text) {
  const s = text.trim().toLowerCase().replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+/, '')
  let y, m, d, r
  if (s === 'today') return toLocalISO(new Date())
  if ((r = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/))) [y, m, d] = [Number(r[1]), Number(r[2]) - 1, Number(r[3])]
  else if ((r = s.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{4}|\d\d))?$/))) {
    let [a, b] = [Number(r[1]), Number(r[2])]
    if (a <= 12 && (b > 12 || !dayFirst())) [a, b] = [b, a]
    d = a; m = b - 1; y = r[3] && fullYear(Number(r[3]))
  } else {
    if ((r = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s-]*([a-z]{3,})\.?(?:[\s,-]+(\d{4}|\d\d))?$/))) { d = Number(r[1]); m = r[2] }
    else if ((r = s.match(/^([a-z]{3,})\.?\s*(\d{1,2})(?:st|nd|rd|th)?(?:[\s,]+(\d{4}|\d\d))?$/))) { d = Number(r[2]); m = r[1] }
    else return ''
    const name = m
    m = MONTHS.findIndex(x => x.toLowerCase().startsWith(name)); y = r[3] && fullYear(Number(r[3]))
  }
  if (!(m >= 0 && m < 12)) return ''
  if (!y) {   // no year: whichever makes it nearest to today
    const now = new Date(), far = yr => Math.abs(new Date(yr, m, d) - now)
    y = [now.getFullYear(), now.getFullYear() - 1, now.getFullYear() + 1].sort((a, b) => far(a) - far(b))[0]
  }
  return realDay(y, m, d) ? iso(y, m, d) : ''
}

// "dec 2026", "12/2026" or "2026-12"; a name alone is the nearest one
function readMonth(text) {
  const s = text.trim().toLowerCase()
  const r = s.match(/^(\d{4})[-/. ](\d{1,2})$/), n = s.match(/^(\d{1,2})[-/. ](\d{4})$/), w = s.match(/^([a-z]{3,})\.?[\s,-]*(\d{4}|\d\d)?$/)
  const v = r ? readDate(`${r[1]}-${r[2]}-1`) : n ? readDate(`${n[2]}-${n[1]}-1`) : w ? readDate(`1 ${w[1]} ${w[2] || ''}`.trim()) : ''
  return v.slice(0, 7)
}

function read(type, text) {
  if (type === 'month') return readMonth(text)
  if (type === 'time') return readTime(text)
  if (type === 'date') return readDate(text)
  const r = text.trim().match(/^(.*?\S)(?:\s*,\s*|T|\s+at\s+|\s+)(\d{1,2}(?:[:.]\d\d)?(?::\d\d)?\s*(?:[ap]\.?m?\.?)?)$/i)
  const date = r && readDate(r[1]), time = r && readTime(r[2])
  return date && time ? `${date}T${time}` : ''
}

const ICON = {
  date: "%3Crect x='3' y='4' width='18' height='18' rx='3'/%3E%3Cpath d='M16 2v4M8 2v4M3 10h18'/%3E",
  time: "%3Ccircle cx='12' cy='12' r='9'/%3E%3Cpath d='M12 7v5l3 2'/%3E",
}
const icon = k => `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='none' stroke='%235f584d' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' viewBox='0 0 24 24'%3E${ICON[k]}%3C/svg%3E")`

const CSS = `
  /* repeated so it also wins inside a form with its own input padding */
  input.dtf.dtf.dtf.dtf { padding-right:32px !important; background-repeat:no-repeat !important; background-position:right 10px center !important; cursor:pointer; text-overflow:ellipsis; }
  input.dtf.dtf.dtf.dtf.k-date { background-image:${icon('date')} !important; }
  input.dtf.dtf.dtf.dtf.k-time { background-image:${icon('time')} !important; }
  .dtp { position:fixed; z-index:3000; box-sizing:border-box; max-width:calc(100vw - 16px); max-height:calc(100vh - 16px); max-height:calc(100dvh - 16px); overflow:auto; overscroll-behavior:contain; background:#fff; border:1px solid #ebe6dc; border-radius:18px; box-shadow:0 18px 50px rgba(13,27,42,.24); padding:14px; color:#0d1b2a; font-family:Poppins,sans-serif; font-size:13.5px; animation:backdropIn .12s ease both; }
  .dtp * { box-sizing:border-box; }
  .dtp-cols { display:flex; flex-wrap:wrap; gap:16px; }
  .dtp-cal { width:280px; }
  .dtp-clock { width:232px; }
  .dtp-cal + .dtp-clock { box-sizing:content-box; border-left:1px solid #ebe6dc; padding-left:16px; }
  .dtp button { font-family:inherit; font-size:13.5px; cursor:pointer; border:0; background:none; color:#0d1b2a; border-radius:11px; padding:0; transition:background .12s; }
  .dtp button:hover:not(:disabled) { background:#fff0d2; }
  .dtp button:focus-visible { outline:2px solid #0d1b2a; outline-offset:1px; }
  .dtp button:disabled { color:#c4bdb1; cursor:not-allowed; }
  .dtp-head { display:flex; align-items:center; gap:4px; margin-bottom:6px; }
  .dtp-head .t { flex:1; height:38px; font-weight:600; font-size:14.5px; }
  .dtp-head .n { width:38px; height:38px; display:flex; align-items:center; justify-content:center; }
  .dtp-days { display:grid; grid-template-columns:repeat(7,40px); }
  .dtp-days span { height:28px; display:flex; align-items:center; justify-content:center; font-size:12px; color:#6b6458; }
  .dtp-days button { width:40px; height:38px; font-variant-numeric:tabular-nums; }
  .dtp-days .out { color:#a39b8d; }
  .dtp .today { box-shadow:inset 0 0 0 1.5px #FFA500; }
  .dtp button.on, .dtp button.on:hover { background:#FFA500; font-weight:600; color:#0d1b2a; }
  .dtp-big { display:grid; grid-template-columns:repeat(3,1fr); gap:6px; }
  .dtp-big button { height:56px; }
  .dtp-now { display:flex; align-items:center; justify-content:center; gap:3px; height:54px; margin-bottom:8px; font-size:28px; font-weight:600; font-variant-numeric:tabular-nums; }
  .dtp .dtp-now > button { min-width:54px; height:50px; padding:0 8px; font-size:28px; font-weight:600; color:#6b6458; }
  .dtp .dtp-now > button.at { background:#fff0d2; color:#0d1b2a; }
  .dtp-now span { display:flex; flex-direction:column; gap:2px; margin-left:8px; }
  .dtp .dtp-now span button { height:26px; padding:0 12px; font-size:13px; font-weight:500; border-radius:8px; }
  .dtp-face { position:relative; width:232px; height:232px; border-radius:50%; background:#f8f7f4; cursor:pointer; touch-action:none; user-select:none; -webkit-user-select:none; }
  .dtp .dtp-face button { position:absolute; width:40px; height:40px; margin:-20px 0 0 -20px; border-radius:50%; font-size:15px; font-weight:500; font-variant-numeric:tabular-nums; }
  .dtp-face i { position:absolute; left:115px; bottom:50%; width:2.5px; height:91px; background:#FFA500; transform-origin:50% 100%; pointer-events:none; transition:transform .18s; }
  .dtp-face i::after { content:''; position:absolute; bottom:-4px; left:-3px; width:9px; height:9px; border-radius:50%; background:#FFA500; }
  .dtp-face i b { position:absolute; top:-4px; left:-3px; width:9px; height:9px; border-radius:50%; background:#FFA500; }
  @media (prefers-reduced-motion:reduce) { .dtp-face i { transition:none; } }
  .dtp-foot { display:flex; align-items:center; gap:6px; margin-top:12px; padding-top:10px; border-top:1px solid #ebe6dc; }
  @media (max-width:599px) {
    .dtp-cols { justify-content:center; gap:8px; }
    .dtp-cal + .dtp-clock { border-left:0; padding-left:0; border-top:1px solid #ebe6dc; padding-top:6px; }
    .dtp-foot { position:sticky; bottom:-14px; background:#fff; margin-bottom:-14px; padding-bottom:12px; z-index:1; }
  }
  .dtp .dtp-foot .go { margin-left:auto; background:#0d1b2a; color:#fff; font-weight:600; } .dtp .dtp-foot .go:hover { background:#24384f; }
  .dtp .dtp-foot button { height:38px; padding:0 14px; font-weight:500; }
`
if (typeof document !== 'undefined' && !document.getElementById('dtf-css')) {
  const el = document.createElement('style')
  el.id = 'dtf-css'; el.textContent = CSS
  document.head.appendChild(el)
}

// On a phone the keyboard stays away: tapping the box is for picking
const thumb = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches

export default function DateField({ type = 'date', value, onChange, min, max, className = '', onKeyDown, onBlur, onClick, ...rest }) {
  const has = split(type, value)
  const [text, setText] = useState(null)        // what is being typed; null shows the value
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(has)       // a day picked but no time yet is not a value
  const [day, setDay] = useState(has.date)      // where the calendar is
  const [view, setView] = useState('days')
  const [hand, setHand] = useState('h')         // the clock sets the hour, then the minutes
  const [pos, setPos] = useState(null)
  const field = useRef(null), pop = useRef(null), moved = useRef(false), drag = useRef(null), skip = useRef(false)
  const withDate = type !== 'time', withTime = type === 'time' || type === 'datetime-local', byMonth = type === 'month'
  const today = toLocalISO(new Date())
  const okDay = d => { const lo = String(min || '').slice(0, 10), hi = String(max || '').slice(0, 10); return !(lo && d.slice(0, lo.length) < lo) && !(hi && d.slice(0, hi.length) > hi) }

  const send = v => { if (v !== join(type, has)) onChange?.({ target: { value: v }, currentTarget: { value: v } }) }
  const start = () => { setDraft(has); setDay(has.date || (okDay(today) ? today : `${max || min}-01`.slice(0, 10))); setView(byMonth ? 'months' : 'days'); setHand('h'); setOpen(true) }
  const close = back => { setOpen(false); setPos(null); if (back) field.current?.focus() }
  const pick = next => { setText(null); setDraft(next); const v = join(type, next); if (v) send(v) }

  // Typed text counts once the box is left or Enter is pressed. What can't be
  // read as a date goes back to what was there.
  function takeText() {
    if (text === null) return
    setText(null)
    if (!text.trim()) return send('')
    const v = read(type, text)
    const at = v ? split(type, v) : null
    if (at && (!withDate || okDay(at.date))) { send(v); setDraft(at); if (withDate) setDay(at.date) }
  }

  // Something typed out in full counts at once, as in the browser's own box. If it
  // waited until the box was left, a form that changes size with the date could
  // move its Save button out from under the click that left the box.
  function typing(t) {
    setText(t)
    const whole = (!withDate || /\d{4}/.test(t)) && (!withTime || /\d[:.]\d\d\s*([ap]\.?m\.?)?$|\d\s*[ap]\.?m\.?$/i.test(t.trim()))
    const v = whole && read(type, t)
    const at = v ? split(type, v) : null
    if (at && (!withDate || okDay(at.date))) { send(v); setDraft(at); if (withDate) setDay(at.date) }
  }

  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const a = field.current?.getBoundingClientRect(), p = pop.current
      if (!a || !p) return
      const w = p.offsetWidth, h = p.offsetHeight, room = window.innerHeight
      const below = a.bottom + 6 + h <= room - 8, above = a.top - 6 - h >= 8
      const top = below ? a.bottom + 6 : above ? a.top - 6 - h : Math.max(8, room - 8 - h)
      // No room under or over the box: go beside it, so what is picked stays in sight
      const wide = window.innerWidth - 8 - w
      const left = below || above ? a.left : a.right + 8 <= wide ? a.right + 8 : a.left - 8 - w >= 8 ? a.left - 8 - w : a.left
      // On a phone it sits in the middle, whichever side the box is on
      setPos({ top, left: window.innerWidth < 600 ? Math.max(8, wide / 2 + 4) : Math.max(8, Math.min(left, wide)) })
    }
    place()
    window.addEventListener('scroll', place, true); window.addEventListener('resize', place)
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place) }
  }, [open, view])

  useEffect(() => {
    if (!open) return
    const away = e => { if (!pop.current?.contains(e.target) && !field.current?.contains(e.target)) close() }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])

  // Arrow keys carry the focus along with the day
  useEffect(() => {
    if (open && moved.current) { moved.current = false; pop.current?.querySelector(`[data-day="${day}"]`)?.focus() }
  }, [day, open])

  function fieldKey(e) {
    if (e.key === 'ArrowDown') {
      e.preventDefault(); if (!open) start()
      setTimeout(() => (pop.current?.querySelector(byMonth ? (pop.current?.querySelector('.dtp-big .on') ? '.dtp-big .on' : '.dtp-big button') : withDate ? '.dtp-days [tabindex="0"]' : '.dtp-face [tabindex="0"]'))?.focus(), 30)
    } else if (e.key === 'Enter' && (open || text !== null)) { e.preventDefault(); e.stopPropagation(); takeText(); close(); return }
    else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setText(null); close(); return }
    else if (e.key === 'Tab') close()
    onKeyDown?.(e)
  }
  function popKey(e) {
    e.stopPropagation()
    if (e.key === 'Escape') { e.preventDefault(); return close(true) }
    if (e.target.dataset?.n) {
      const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: 11, ArrowUp: 11 }[e.key]
      if (by) { e.preventDefault(); pop.current.querySelector(`[data-n="${(Number(e.target.dataset.n) + by) % 12}"]`)?.focus() }
      return
    }
    if (e.target.parentNode?.className === 'dtp-big') {
      const all = [...e.target.parentNode.children], by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[e.key]
      if (by) { e.preventDefault(); all[all.indexOf(e.target) + by]?.focus() }
      return
    }
    if (!e.target.dataset?.day) return
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]
    const next = step ? plus(day, step) : e.key === 'PageUp' ? plusMonths(day, -1) : e.key === 'PageDown' ? plusMonths(day, 1) : ''
    if (next) { e.preventDefault(); moved.current = true; setDay(next) }
  }

  const [y, m] = day ? partsOf(day) : [0, 0]
  const first = withDate && new Date(y, m, 1)
  const cells = withDate ? Array.from({ length: 42 }, (_, i) => toLocalISO(new Date(y, m, 1 - first.getDay() + i))) : []
  const tenYears = Math.floor(y / 12) * 12
  const [h, mi] = draft.time ? draft.time.split(':').map(Number) : [null, null]
  const setTime = (hh, mm) => pick({ date: draft.date || (withDate ? today : ''), time: `${pad(hh)}:${pad(mm)}` })
  // The hour first, then the hand moves on to the minutes
  const turn = n => {
    if (hand === 'm' && h !== null) return setTime(h, n * 5)
    setTime(h === null ? shopHour(n || 12) : n + (h >= 12 ? 12 : 0), mi || 0); setHand('m')
  }
  // Which way a point on the face lies from its middle, out of so many steps
  const aim = (e, steps) => {
    const b = pop.current.querySelector('.dtp-face').getBoundingClientRect()
    return (Math.round(Math.atan2(e.clientX - b.left - b.width / 2, b.top + b.height / 2 - e.clientY) / (2 * Math.PI) * steps) + steps) % steps
  }
  // A tap lands on the nearest number; dragging the hand reaches every single minute
  const dragHand = e => {
    const from = drag.current
    if (!from || (!from.on && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 8)) return
    if (!from.on) { from.on = true; e.currentTarget.setPointerCapture?.(e.pointerId) }
    if (hand === 'm') setTime(h, aim(e, 60))
    else { const n = aim(e, 12); setTime(h === null ? shopHour(n || 12) : n + (h >= 12 ? 12 : 0), mi || 0) }
  }
  const dropHand = () => {
    if (drag.current?.on) { if (hand === 'h') setHand('m'); skip.current = true; setTimeout(() => { skip.current = false }, 0) }
    drag.current = null
  }
  const shift = n => setDay(plusMonths(day, view === 'days' ? n : view === 'months' ? n * 12 : n * 144))
  const now = () => { const d = new Date(); pick({ date: withDate ? today : '', time: `${pad(d.getHours())}:${pad(d.getMinutes())}` }) }

  return (
    <>
      <input {...rest} ref={field} type="text" inputMode={thumb() ? 'none' : undefined} autoComplete="off" role="combobox" aria-haspopup="dialog" aria-expanded={open}
        size={type === 'date' || byMonth ? 11 : type === 'time' ? 8 : 18} className={`${className} dtf k-${withDate ? 'date' : 'time'}`}
        placeholder={rest.placeholder || (type === 'time' ? 'Pick a time' : type === 'date' ? 'Pick a date' : byMonth ? 'Pick a month' : 'Pick date and time')}
        title={rest.title || show(type, value) || undefined}
        value={text ?? show(type, value)} onChange={e => typing(e.target.value)}
        onClick={e => { if (!open && !rest.disabled && !rest.readOnly) start(); onClick?.(e) }} onKeyDown={fieldKey}
        onBlur={e => { takeText(); onBlur?.(e) }} />
      {open && createPortal(
        <div ref={pop} className="dtp" role="dialog" aria-label={type === 'time' ? 'Pick a time' : byMonth ? 'Pick a month' : 'Pick a date'}
          style={pos ? pos : { top: 0, left: 0, visibility: 'hidden' }}
          onMouseDown={e => e.preventDefault()} onClick={e => e.stopPropagation()} onKeyDown={popKey}>
          <div className="dtp-cols">
            {withDate && (
              <div className="dtp-cal">
                <div className="dtp-head">
                  <button type="button" className="n" aria-label="Earlier" onClick={() => shift(-1)}><ChevronLeft size={18} /></button>
                  <button type="button" className="t" title={view === 'days' ? 'Jump to a month' : 'Jump to a year'} onClick={() => setView(view === 'days' ? 'months' : 'years')}>
                    {view === 'days' ? `${MONTHS[m]} ${y}` : view === 'months' ? y : `${tenYears} to ${tenYears + 11}`}
                  </button>
                  <button type="button" className="n" aria-label="Later" onClick={() => shift(1)}><ChevronRight size={18} /></button>
                </div>
                {view === 'days' ? (
                  <div className="dtp-days">
                    {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(d => <span key={d} aria-hidden="true">{d}</span>)}
                    {cells.map(d => {
                      const [cy, cm, cd] = partsOf(d)
                      return (
                        <button key={d} type="button" data-day={d} tabIndex={d === day ? 0 : -1} disabled={!okDay(d)} aria-label={`${cd} ${MONTHS[cm]} ${cy}`} aria-pressed={d === draft.date}
                          className={[cm !== m && 'out', d === today && 'today', d === draft.date && 'on'].filter(Boolean).join(' ')}
                          onClick={() => { setDay(d); pick({ ...draft, date: d }); if (!withTime) close(true) }}>{cd}</button>
                      )
                    })}
                  </div>
                ) : (
                  <div className="dtp-big">
                    {(view === 'months' ? MON : Array.from({ length: 12 }, (_, i) => tenYears + i)).map((x, i) => (
                      <button key={x} type="button" disabled={byMonth && view === 'months' && !okDay(iso(y, i, 1))}
                        className={(view === 'months' ? (byMonth ? draft.date === iso(y, i, 1) : i === m) : x === y) ? 'on' : ''}
                        onClick={() => {
                          if (byMonth && view === 'months') { setDay(iso(y, i, 1)); pick({ date: iso(y, i, 1), time: '' }); return close(true) }
                          setDay(plusMonths(day, view === 'months' ? i - m : (x - y) * 12)); setView(view === 'months' ? 'days' : 'months') }}>{x}</button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {withTime && (
              <div className="dtp-clock">
                <div className="dtp-now">
                  <button type="button" className={hand === 'h' ? 'at' : ''} aria-label="Set the hour" onClick={() => setHand('h')}>{h === null ? '--' : h % 12 || 12}</button>:
                  <button type="button" className={hand === 'm' ? 'at' : ''} aria-label="Set the minutes" disabled={h === null} onClick={() => setHand('m')}>{h === null ? '--' : pad(mi)}</button>
                  <span role="group" aria-label="Morning or afternoon">
                    {['AM', 'PM'].map((x, i) => (
                      <button key={x} type="button" disabled={h === null} aria-pressed={h !== null && (h >= 12) === !!i} className={h !== null && (h >= 12) === !!i ? 'on' : ''} onClick={() => setTime((h % 12) + i * 12, mi)}>{x}</button>
                    ))}
                  </span>
                </div>
                {/* Anywhere on the face counts as the number nearest to it */}
                <div className="dtp-face" role="group" aria-label={hand === 'h' ? 'Hour' : 'Minutes'}
                  onPointerDown={e => { drag.current = { x: e.clientX, y: e.clientY } }} onPointerMove={dragHand} onPointerUp={dropHand} onPointerCancel={dropHand}
                  onClick={e => { if (!skip.current) turn(aim(e, 12)) }}>
                  {h !== null && <i style={{ transform: `rotate(${hand === 'h' ? (h % 12) * 30 : mi * 6}deg)` }}><b /></i>}
                  {Array.from({ length: 12 }, (_, n) => {
                    const on = h !== null && (hand === 'h' ? h % 12 === n : mi === n * 5)
                    return (
                      <button key={n} type="button" data-n={n} tabIndex={on || (n === 0 && (h === null || (hand === 'm' && mi % 5 > 0))) ? 0 : -1} aria-pressed={on} className={on ? 'on' : ''}
                        aria-label={hand === 'h' ? `${n || 12} o'clock` : `${n * 5} minutes`}
                        style={{ left: 116 + 91 * Math.sin(n * Math.PI / 6), top: 116 - 91 * Math.cos(n * Math.PI / 6) }}
                        onClick={e => { e.stopPropagation(); if (!skip.current) turn(n) }}>{hand === 'h' ? n || 12 : pad(n * 5)}</button>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
          <div className="dtp-foot">
            {withTime ? <button type="button" onClick={now}>Now</button>
              : <button type="button" disabled={!okDay(today)} onClick={() => { pick({ ...draft, date: byMonth ? `${today.slice(0, 7)}-01` : today }); close(true) }}>{byMonth ? 'This month' : 'Today'}</button>}
            {!rest.required && <button type="button" onClick={() => { setText(null); setDraft({ date: '', time: '' }); send(''); close(true) }}>Clear</button>}
            {withTime && <button type="button" className="go" onClick={() => close(true)}>Done</button>}
          </div>
        </div>, document.body)}
    </>
  )
}
