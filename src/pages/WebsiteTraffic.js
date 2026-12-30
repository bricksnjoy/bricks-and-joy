import React, { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { PageHeader, Card, MetricCard, Spinner, Button, useToast, Toasts } from '../components/UI'
import { ResponsiveContainer, AreaChart, Area, BarChart, Bar, LabelList, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts'
import {
  Users, Eye, ShoppingBag, Percent, RefreshCw, Search, ShoppingCart, Smartphone, Gauge,
  AlertTriangle, Check, Trash2, CheckCircle2, AlertCircle, XCircle, Radio, Heart, CalendarDays, DoorOpen, UserRound,
} from 'lucide-react'

// Website Traffic: who visits the shop, what they look at, and where they drop
// off. The numbers come from server/routes/visits.js, which collects them from
// the shop as people browse (src/lib/visits.js). A visitor is a random id their
// browser made up; a name shows only for somebody with an account, or who has
// ordered. Our own visits and robots are left out of every count and list.

const ORANGE = '#FFA500'
const INK = '#0d1b2a'
const MUTED = '#8a8f98'
const RANGES = [[1, 'Today'], [7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '12 months']]

const fmt = n => Number(n || 0).toLocaleString('en-US')
const money = n => `MVR ${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}`
// 1 visit, 2 visits — with the number formatted
const many = (n, one, other = one + 's') => `${fmt(n)} ${Number(n) === 1 ? one : other}`
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0)
const secs = ms => (ms == null ? '—' : `${(ms / 1000).toFixed(1)}s`)

function change(now, before) {
  if (!before) return now ? 'new this period' : null
  const d = Math.round(((now - before) / before) * 100)
  return `${d >= 0 ? '▲' : '▼'} ${Math.abs(d)}% vs the period before`
}

function ago(t) {
  const m = Math.round((Date.now() - new Date(t).getTime()) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`
  const d = Math.round(h / 24)
  return `${d} day${d === 1 ? '' : 's'} ago`
}

const PAGE_NAMES = {
  '/': 'Homepage', '/products': 'All toys / search', '/cart': 'Cart', '/checkout': 'Checkout',
  '/order-confirmed': 'Order confirmed', '/wishlist': 'Wishlist', '/account': 'Account',
  '/shop-by-age': 'Shop by age', '/upload-slip': 'Upload slip', '/review': 'Review link',
}

function SectionHead({ icon: Icon, title, note }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 800, color: INK }}>
        {Icon && <Icon size={16} color={ORANGE} />} {title}
      </div>
      {note && <div style={{ fontSize: 12.5, color: MUTED, marginTop: 3, lineHeight: 1.5 }}>{note}</div>}
    </div>
  )
}

// A thin horizontal bar with its label and number in text colours; the bar
// carries the size, never the meaning.
function BarRow({ label, value, max, right, sub, title }) {
  const w = max > 0 ? Math.max(2, (value / max) * 100) : 0
  return (
    <div title={title} style={{ padding: '7px 0' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13, marginBottom: 5 }}>
        <span style={{ color: INK, fontWeight: 600, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
        <span style={{ color: INK, fontWeight: 700, flexShrink: 0 }}>{right ?? fmt(value)}</span>
      </div>
      <div style={{ height: 8, background: '#f3f1ed', borderRadius: 4 }}>
        <div style={{ width: `${w}%`, height: '100%', background: ORANGE, borderRadius: 4 }} />
      </div>
      {sub && <div style={{ fontSize: 11.5, color: MUTED, marginTop: 4 }}>{sub}</div>}
    </div>
  )
}

function Empty({ children }) {
  return <div style={{ color: MUTED, fontSize: 13, padding: '14px 0' }}>{children}</div>
}

// Who a shopper is — only when they told us: signed in, or ordered before from
// the same phone or computer. Otherwise a guest, described by how they came.
const Tag = ({ children, color = '#556' }) => (
  <span style={{ display: 'inline-block', marginLeft: 6, padding: '1px 7px', borderRadius: 99, background: '#f1eee8', color, fontSize: 10.5, fontWeight: 800, verticalAlign: 'middle' }}>{children}</span>
)

function Who({ who, device, source }) {
  const how = [device && device[0].toUpperCase() + device.slice(1), source && `from ${source}`].filter(Boolean).join(' · ')
  if (!who) {
    return (
      <div>
        <div style={{ color: MUTED, fontWeight: 600 }}>Guest</div>
        {how && <div style={{ fontSize: 11.5, color: MUTED }}>{how}</div>}
      </div>
    )
  }
  return (
    <div>
      <div style={{ color: INK, fontWeight: 700 }}>{who.name || who.email || 'Customer'}</div>
      <div style={{ fontSize: 11.5, color: MUTED, lineHeight: 1.5 }}>
        {[who.email, who.phone].filter(Boolean).join(' · ')}
        {(who.email || who.phone) && <br />}
        {who.how}{how ? ` · ${how}` : ''}
      </div>
    </div>
  )
}

const cartText = items => (items || []).map(i => `${i.qty}× ${i.name}`).join(', ')

// A cart is being filled while its shopper is still about; after an hour of
// quiet without an order, it has been left behind.
const cartState = c => {
  const m = (Date.now() - new Date(c.updated_at).getTime()) / 60000
  if (m <= 5) return { key: 'now', label: 'Shopping now', color: '#1D9E75' }
  if (m <= 60) return { key: 'now', label: 'In the last hour', color: '#b8740a' }
  return { key: 'left', label: 'Left behind', color: MUTED }
}

// Google's own thresholds for "the main thing on the page is showing".
function speedStatus(lcp, load) {
  const v = lcp ?? load
  if (v == null) return null
  const t = lcp != null ? [2500, 4000] : [3000, 6000]
  if (v <= t[0]) return { icon: CheckCircle2, color: '#1D9E75', label: 'Fast' }
  if (v <= t[1]) return { icon: AlertCircle, color: '#c98a00', label: 'Could be faster' }
  return { icon: XCircle, color: '#c0392b', label: 'Slow' }
}

const dayLabel = (d, o = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(d + 'T00:00').toLocaleDateString('en-GB', o)
const monthLabel = (m, o = { month: 'long', year: 'numeric' }) => new Date(m + '-01T00:00').toLocaleDateString('en-GB', o)

function ChartTip({ active, payload }) {
  if (!active || !payload?.length) return null
  const d = payload[0].payload
  return (
    <div style={{ background: '#fff', border: '1px solid #eee', borderRadius: 10, padding: '9px 12px', boxShadow: '0 6px 20px rgba(0,0,0,0.1)', fontSize: 12.5 }}>
      <div style={{ fontWeight: 800, color: INK, marginBottom: 4 }}>{d.month ? monthLabel(d.month) : dayLabel(d.day)}</div>
      <div style={{ color: INK }}><b>{fmt(d.visitors)}</b> {Number(d.visitors) === 1 ? 'visitor' : 'visitors'}</div>
      <div style={{ color: MUTED }}>{many(d.visits, 'visit')} · {many(d.views, 'page')} opened · {many(d.orders, 'order')}</div>
    </div>
  )
}

const Chip = ({ on, children, ...rest }) => (
  <button {...rest} aria-pressed={on} style={{ padding: '6px 11px', borderRadius: 8, border: '1px solid ' + (on ? INK : '#e4e1dc'), background: on ? INK : '#fff', color: on ? '#fff' : '#556', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>{children}</button>
)
const TH = ({ children, right }) => <th style={{ padding: '8px 10px', textAlign: right ? 'right' : 'left', whiteSpace: 'nowrap' }}>{children}</th>
const HEAD = { textAlign: 'left', color: MUTED, fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.4px' }
const CELL = { padding: '9px 10px' }

// ── how many people came, by day or by month ────────────────────────────────
function VisitorsCard({ series, monthly, days, robots, staffVisits }) {
  const [by, setBy] = useState('day')
  const [table, setTable] = useState(false)
  const rows = by === 'day' ? series : monthly
  const came = series.filter(d => d.visitors)
  const best = [...came].sort((a, b) => b.visitors - a.visitors)[0]
  // Days before counting began say nothing about how busy the shop is
  const since = series.slice(series.findIndex(d => d.visitors))
  const avg = came.length ? since.reduce((s, d) => s + d.visitors, 0) / since.length : 0
  return (
    <Card style={{ marginBottom: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
        <SectionHead icon={CalendarDays} title="How many people came"
          note={by === 'day'
            ? (best ? `About ${avg < 10 ? Math.round(avg * 10) / 10 : Math.round(avg)} people a day. Busiest: ${dayLabel(best.day)} with ${fmt(best.visitors)}.` : 'Nobody yet in this period.')
            : 'Each person is counted once a month, however often they came.'} />
        <div style={{ display: 'flex', gap: 6 }}>
          <Chip on={by === 'day'} onClick={() => setBy('day')}>Per day</Chip>
          <Chip on={by === 'month'} onClick={() => setBy('month')}>Per month</Chip>
        </div>
      </div>
      <div style={{ height: 230 }}>
        <ResponsiveContainer width="100%" height="100%">
          {by === 'day' && days > 1 ? (
            <AreaChart data={series} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
              <CartesianGrid stroke="#f1efeb" vertical={false} />
              <XAxis dataKey="day" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: MUTED }} minTickGap={24}
                tickFormatter={d => dayLabel(d, { day: 'numeric', month: 'short' })} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: MUTED }} />
              <Tooltip content={<ChartTip />} cursor={{ stroke: '#d9d4cc', strokeWidth: 1 }} />
              <Area type="linear" dataKey="visitors" stroke={ORANGE} strokeWidth={2} fill={ORANGE} fillOpacity={0.12}
                dot={false} activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2, fill: ORANGE }} isAnimationActive={false} />
            </AreaChart>
          ) : (
            <BarChart data={rows} margin={{ top: 20, right: 8, left: -18, bottom: 0 }}>
              <CartesianGrid stroke="#f1efeb" vertical={false} />
              <XAxis dataKey={by} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: MUTED }}
                tickFormatter={x => (by === 'month' ? monthLabel(x, { month: 'short', year: '2-digit' }) : dayLabel(x))} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: MUTED }} />
              <Tooltip content={<ChartTip />} cursor={{ fill: 'rgba(0,0,0,0.03)' }} />
              <Bar dataKey="visitors" fill={ORANGE} radius={[4, 4, 0, 0]} maxBarSize={56} isAnimationActive={false}>
                <LabelList dataKey="visitors" position="top" style={{ fontSize: 12, fontWeight: 700, fill: INK }} />
              </Bar>
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginTop: 10, fontSize: 12, color: MUTED }}>
        <button onClick={() => setTable(t => !t)} style={{ background: 'none', border: 'none', padding: 0, color: '#b8740a', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', fontFamily: 'inherit' }}>
          {table ? 'Hide the list' : `Show every ${by} as a list`}
        </button>
        <span>Left out: {many(robots, 'visit')} by robots (Facebook, Google and others checking links) and {many(staffVisits, 'visit')} by us.</span>
      </div>
      {table && (
        <div className="x-scroll-wrap" style={{ marginTop: 10, maxHeight: 360, overflowY: 'auto' }}>
          <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead><tr style={HEAD}><TH>{by === 'day' ? 'Day' : 'Month'}</TH><TH right>People</TH><TH right>Visits</TH><TH right>Pages opened</TH><TH right>Orders</TH></tr></thead>
            <tbody>
              {[...rows].reverse().map(r => (
                <tr key={r[by]} style={{ borderTop: '1px solid #f3f1ed' }}>
                  <td style={{ ...CELL, color: INK, fontWeight: 600, whiteSpace: 'nowrap' }}>{by === 'day' ? dayLabel(r.day) : monthLabel(r.month)}</td>
                  {['visitors', 'visits', 'views', 'orders'].map(k => <td key={k} style={{ ...CELL, textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: k === 'visitors' ? 700 : 500 }}>{fmt(r[k])}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

// ── everybody with an account, or who put a toy in a cart or wishlist ───────
const names = list => (list || []).map(i => i.name).filter(Boolean)
function Toys({ list, note }) {
  const all = names(list)
  if (!all.length) return <span style={{ color: MUTED }}>—</span>
  return (
    <div title={all.join('\n')} style={{ lineHeight: 1.45 }}>
      <b>{all.length}</b> · {all.slice(0, 2).join(', ')}{all.length > 2 ? ` +${all.length - 2} more` : ''}
      {note && <div style={{ fontSize: 11.5, color: MUTED }}>{note}</div>}
    </div>
  )
}

// What somebody bought, and whether the money is in (server/lib/traffic.js)
const PAID = {
  paid: ['Paid', '#167a58', '#e3f5ee'],
  partial: ['Part paid', '#8a5a00', '#fff0d1'],
  slip: ['Slip to check', '#8a5a00', '#fff0d1'],
  resend: ['New slip needed', '#b3261e', '#fdeaea'],
  delivery: ['Pays on delivery', '#8a5a00', '#fff0d1'],
  unpaid: ['Not paid yet', '#b3261e', '#fdeaea'],
  cancelled: ['Cancelled', '#6b7078', '#f1eee8'],
}
// The toys in their orders, leaving out cancelled ones
const boughtIds = p => new Set(p.bought.filter(b => b.state !== 'cancelled').flatMap(b => b.items.map(i => i.id)))
const PaidTag = ({ state }) => {
  const [label, color, background] = PAID[state] || PAID.unpaid
  return <span style={{ display: 'inline-block', padding: '1px 8px', borderRadius: 99, background, color, fontSize: 11, fontWeight: 800, whiteSpace: 'nowrap' }}>{label}</span>
}
const toysOf = b => b.items.map(i => (i.qty > 1 ? `${i.qty}× ${i.name}` : i.name)).join(', ') || 'Order'

// The newest order that still stands, with a count of the others
function Bought({ list }) {
  if (!list.length) return <span style={{ color: MUTED }}>—</span>
  const live = list.filter(b => b.state !== 'cancelled'), b = live[0] || list[0]
  return (
    <div title={list.map(x => `${x.invoice}: ${toysOf(x)}`).join('\n')} style={{ lineHeight: 1.45, maxWidth: 300 }}>
      <div style={{ color: INK, fontWeight: 700 }}>{toysOf(b)}</div>
      <div style={{ fontSize: 11.5, color: MUTED, marginTop: 2 }}>
        <PaidTag state={b.state} />{live.length > 0 && <span style={{ marginLeft: 6 }}>{money(b.total)}</span>}
        {live.length > 1 && ` · +${many(live.length - 1, 'more order')}`}
      </div>
    </div>
  )
}

function PersonDetail({ p, pageName }) {
  const got = boughtIds(p)
  const inCart = new Set((p.cart?.items || []).map(i => i.id)), saved = new Set(p.wishlist.map(i => i.id))
  const List = ({ title, list, here, label }) => !list.length ? null : (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 12, fontWeight: 800, color: INK, marginBottom: 6 }}>{title}</div>
      {list.map(i => (
        <div key={i.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '3px 0', fontSize: 12.5 }}>
          {i.photo ? <img src={i.photo} alt="" style={{ width: 28, height: 28, objectFit: 'contain', background: '#fff', borderRadius: 6 }} /> : <span style={{ width: 28 }} />}
          <span style={{ color: INK, minWidth: 0 }}>{i.name}</span>
          <span style={{ color: here.has(i.id) || got.has(i.id) ? '#167a58' : MUTED, fontSize: 11.5, fontWeight: 700, whiteSpace: 'nowrap' }}>{here.has(i.id) ? label : got.has(i.id) ? 'bought' : 'taken out'}</span>
        </div>
      ))}
    </div>
  )
  return (
    <div style={{ background: '#faf8f5', borderRadius: 10, padding: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 18 }}>
      <div style={{ fontSize: 12.5, color: INK, lineHeight: 1.8 }}>
        {p.joined && <div><span style={{ color: MUTED }}>Account since</span> {new Date(p.joined).toLocaleDateString('en-GB')}{p.provider === 'google' ? ' with Google' : ''}</div>}
        {!p.joined && p.first_at && <div><span style={{ color: MUTED }}>First came</span> {new Date(p.first_at).toLocaleDateString('en-GB')}</div>}
        <div>{many(p.visits, 'visit')} · {many(p.toys, 'toy')} looked at{p.checkouts ? ' · got to checkout' : ''}</div>
        {p.page && <div><span style={{ color: MUTED }}>Last page</span> {pageName(p.page)}</div>}
        {p.device && <div>{p.device[0].toUpperCase() + p.device.slice(1)}{p.source ? `, from ${p.source}` : ''}</div>}
        {p.searches.length > 0 && <div><span style={{ color: MUTED }}>Searched for</span> {p.searches.map(s => `“${s}”`).join(', ')}</div>}
        {!p.visits && <div style={{ color: MUTED }}>No visits noted yet while signed in.</div>}
      </div>
      {p.bought.length > 0 && (
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: INK, marginBottom: 6 }}>Orders</div>
          {p.bought.map(b => (
            <div key={b.invoice} style={{ padding: '3px 0 7px', fontSize: 12.5, color: INK, lineHeight: 1.5 }}>
              <div>{toysOf(b)}</div>
              <div style={{ fontSize: 11.5, color: MUTED }}>{[b.invoice, new Date(b.at).toLocaleDateString('en-GB'), b.state !== 'cancelled' && money(b.total), b.method, b.channel !== 'Website' && b.channel].filter(Boolean).join(' · ')}</div>
              <PaidTag state={b.state} />
            </div>
          ))}
        </div>
      )}
      <List title="Ever put in the cart" list={p.added} here={inCart} label="in the cart now" />
      <List title="Ever saved to the wishlist" list={p.wished} here={saved} label="saved now" />
    </div>
  )
}

// Customers with an account come first, then guests. Our own team is not listed.
// Inside each group the newest visit is on top, as the server sorts them.
const GROUPS = [
  ['account', 'Customers with an account', 'Signed up, so you know who they are', 25],
  ['guest', 'Guests', 'No account yet', 10],
]

function PeopleCard({ people, error, pageName }) {
  const [tab, setTab] = useState('all')
  const [find, setFind] = useState('')
  const [open, setOpen] = useState(null)
  const [more, setMore] = useState({})   // how many extra rows each group shows
  const all = people || []
  const tabs = {
    all: ['Everybody', () => true],
    accounts: ['Accounts', p => p.kind === 'account'],
    guests: ['Guests', p => p.kind === 'guest'],
    bought: ['Bought', p => p.orders > 0],
    cart: ['Something in the cart', p => !!p.cart],
    wish: ['Something on the wishlist', p => p.wishlist.length > 0],
    never: ['Account, no order yet', p => p.kind === 'account' && !p.orders],
  }
  const words = find.trim().toLowerCase()
  const shown = all.filter(tabs[tab][1]).filter(p => !words
    || [p.name, p.email, p.phone, ...names(p.added), ...names(p.wished), ...p.bought.flatMap(b => [b.invoice, ...names(b.items)])].join(' ').toLowerCase().includes(words))
  // With no accounts yet the full list still says so, rather than starting at the guests
  const groups = GROUPS.map(([kind, title, note, first]) => {
    const list = shown.filter(p => p.kind === kind)
    return { kind, title, note, list, max: first + (more[kind] || 0) }
  }).filter(g => g.list.length || (g.kind === 'account' && tab === 'all' && !words))
  return (
    <Card style={{ marginBottom: 18 }}>
      <SectionHead icon={UserRound} title="Everybody who used the shop"
        note="Customers with an account come first, then every guest who put a toy in a cart or wishlist, searched, or went to pay — whichever period is picked above. Our own team is left out. Press a row to see everything they did." />
      {error ? <Empty>{error}</Empty> : !people ? <Spinner /> : (
        <>
          <div style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            {Object.entries(tabs).map(([k, [label, f]]) => (
              <React.Fragment key={k}>
                {k === 'bought' && <span aria-hidden="true" style={{ width: 1, height: 20, background: '#e4e1dc', margin: '0 4px' }} />}
                <Chip on={tab === k} onClick={() => { setTab(k); setMore({}) }}>{label} · {all.filter(f).length}</Chip>
              </React.Fragment>
            ))}
            <input value={find} onChange={e => setFind(e.target.value)} placeholder="Find a name, email, phone or toy" aria-label="Find a person"
              style={{ flex: '1 1 200px', maxWidth: 300, marginLeft: 'auto', border: '1px solid #e4e1dc', borderRadius: 8, padding: '7px 11px', fontSize: 13, fontFamily: 'inherit' }} />
          </div>
          {groups.length === 0 ? <Empty>{words ? 'Nobody matches that.' : 'Nobody yet.'}</Empty> : (
            <div className="x-scroll-wrap">
              <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead><tr style={HEAD}><TH>Who</TH><TH>Bought</TH><TH>In the cart</TH><TH>Wishlist</TH><TH right>Visits</TH><TH>Last here</TH></tr></thead>
                {groups.map(g => (
                  <tbody key={g.kind}>
                    <tr>
                      <th colSpan={6} scope="rowgroup" style={{ padding: '14px 0 6px', textAlign: 'left', textTransform: 'none', letterSpacing: 0 }}>
                        <div style={{ background: g.kind === 'account' ? '#fff4de' : '#f6f4f0', borderRadius: 8, padding: '8px 10px' }}>
                          <span style={{ position: 'sticky', left: 10, fontSize: 13, fontWeight: 800, color: INK }}>
                            {g.title} · {g.list.length} <span style={{ fontWeight: 500, fontSize: 12, color: '#6b7078', marginLeft: 4 }}>{g.note}</span>
                          </span>
                        </div>
                      </th>
                    </tr>
                    {g.list.length === 0 && <tr><td colSpan={6} style={{ ...CELL, color: MUTED }}>Nobody has made an account yet.</td></tr>}
                    {g.list.slice(0, g.max).map(p => {
                      const flip = () => setOpen(o => (o === p.key ? null : p.key))
                      const got = boughtIds(p)
                      const gone = p.added.filter(i => !got.has(i.id) && !(p.cart?.items || []).some(x => x.id === i.id)).length
                      const unsaved = p.wished.length - p.wishlist.length
                      return (
                        <React.Fragment key={p.key}>
                          <tr onClick={flip} style={{ borderTop: '1px solid #f3f1ed', verticalAlign: 'top', cursor: 'pointer' }}>
                            <td style={{ ...CELL, minWidth: 180 }}>
                              <button onClick={e => { e.stopPropagation(); flip() }} aria-expanded={open === p.key}
                                style={{ background: 'none', border: 'none', padding: 0, font: 'inherit', textAlign: 'left', cursor: 'pointer', color: p.kind === 'guest' ? '#556' : INK, fontWeight: 700 }}>
                                {p.name || p.email || p.phone || 'Guest'}
                              </button>
                              {p.member && <Tag color="#b8740a">Joy Club</Tag>}
                              <div style={{ fontSize: 11.5, color: MUTED }}>
                                {[p.name && p.email, p.phone].filter(Boolean).join(' · ') || (p.kind === 'guest' ? [p.device && p.device[0].toUpperCase() + p.device.slice(1), p.source && `from ${p.source}`].filter(Boolean).join(' · ') : '')}
                              </div>
                            </td>
                            <td style={CELL}><Bought list={p.bought} /></td>
                            <td style={CELL}><Toys list={p.cart?.items} note={[p.cart && money(p.cart.value), gone > 0 && `${gone} taken out`].filter(Boolean).join(' · ')} />{!p.cart && gone > 0 && <div style={{ fontSize: 11.5, color: MUTED }}>{gone} taken out</div>}</td>
                            <td style={CELL}><Toys list={p.wishlist} />{unsaved > 0 && <div style={{ fontSize: 11.5, color: MUTED }}>{unsaved} before</div>}</td>
                            <td style={{ ...CELL, textAlign: 'right' }}>{fmt(p.visits)}</td>
                            <td style={{ ...CELL, whiteSpace: 'nowrap', color: INK }}>{p.last_at ? ago(p.last_at) : '—'}</td>
                          </tr>
                          {open === p.key && <tr><td colSpan={6} style={{ padding: '0 10px 12px' }}><PersonDetail p={p} pageName={pageName} /></td></tr>}
                        </React.Fragment>
                      )
                    })}
                    {g.list.length > g.max && (
                      <tr><td colSpan={6} style={{ padding: '4px 10px 8px' }}>
                        <Button size="sm" variant="ghost" onClick={() => setMore(m => ({ ...m, [g.kind]: (m[g.kind] || 0) + 50 }))}>Show more ({g.list.length - g.max} left)</Button>
                      </td></tr>
                    )}
                  </tbody>
                ))}
              </table>
            </div>
          )}
        </>
      )}
    </Card>
  )
}

export default function WebsiteTraffic() {
  const [days, setDays] = useState(30)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [sortBy, setSortBy] = useState('views')
  const [showAllToys, setShowAllToys] = useState(false)
  const [cartTab, setCartTab] = useState('all')
  const [wishTab, setWishTab] = useState('all')
  const [people, setPeople] = useState(null)
  const [peopleErr, setPeopleErr] = useState('')
  const toast = useToast()

  async function loadPeople() {
    const { data: res, error } = await supabase.visits.people()
    if (error) setPeopleErr(error.message || 'Could not load the list of people')
    else { setPeopleErr(''); setPeople(res) }
  }
  useEffect(() => { loadPeople() }, [])

  async function load(d = days) {
    setLoading(true); setErr('')
    const { data: res, error } = await supabase.visits.summary(d)
    if (error) setErr(error.message || 'Could not load the traffic report')
    else setData(res)
    setLoading(false)
  }
  useEffect(() => { load(days) }, [days]) // eslint-disable-line

  // Fill in the days nobody came, so the chart does not skip over them.
  const series = useMemo(() => {
    if (!data) return []
    const byDay = new Map(data.daily.map(r => [r.day, r]))
    const out = []
    const n = Math.min(days, 365)
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000).toLocaleDateString('en-CA', { timeZone: 'Indian/Maldives' })
      out.push(byDay.get(d) || { day: d, visitors: 0, visits: 0, views: 0, orders: 0 })
    }
    return out
  }, [data, days])

  async function acknowledge(id) {
    const { error } = await supabase.from('site_errors').update({ acknowledged: true, acknowledged_at: new Date().toISOString() }).eq('id', id)
    if (error) toast.error(error.message); else { toast.success('Marked as dealt with'); load() }
  }
  async function clearError(id) {
    const { error } = await supabase.from('site_errors').delete().eq('id', id)
    if (error) toast.error(error.message); else load()
  }

  const header = (
    <PageHeader title="Website Traffic"
      subtitle="Visitors to bricksandjoy.com — what they look at, where they come from, and where they stop"
      action={
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {RANGES.map(([d, label]) => (
            <button key={d} onClick={() => setDays(d)}
              style={{ padding: '7px 12px', borderRadius: 9, border: '1px solid ' + (days === d ? ORANGE : '#e4e1dc'), background: days === d ? ORANGE : '#fff', color: days === d ? '#fff' : '#556', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', fontFamily: 'inherit' }}>
              {label}
            </button>
          ))}
          <Button variant="ghost" size="sm" onClick={() => { load(); loadPeople() }} title="Refresh"><RefreshCw size={13} /></Button>
        </div>
      } />
  )

  if (loading && !data) return <div>{header}<Spinner /></div>
  if (err && !data) return <div>{header}<Card><Empty>{err}</Empty></Card></div>
  if (!data) return null

  const t = data.totals || {}
  const p = data.previous || {}
  const openErrors = (data.errors || []).filter(e => !e.acknowledged)
  const funnel = [
    ['Visits', t.sessions],
    ['Looked at a toy', t.product_sessions],
    ['Added to cart', t.add_sessions],
    ['Reached checkout', t.checkout_sessions],
    ['Placed an order', t.orders],
  ]
  const toys = [...(data.products || [])].sort((a, b) => (b[sortBy] - a[sortBy]) || (b.views - a.views))
  const toysShown = showAllToys ? toys : toys.slice(0, 10)
  const maxToy = Math.max(1, ...toys.map(x => x[sortBy] || 0))
  const toyNames = new Map((data.products || []).map(x => [x.id, x.name]))
  const pageName = path => PAGE_NAMES[path] || (path?.startsWith('/product/') ? (toyNames.get(path.split('/').pop()) || 'A toy page') : path)
  const notFound = (data.searches || []).filter(s => !s.results)
  const found = (data.searches || []).filter(s => s.results)
  const totalDevices = (data.devices || []).reduce((s, d) => s + d.visitors, 0)
  const nothingYet = !t.sessions
  const exitName = page => (page === '/product' ? 'A toy’s page' : pageName(page))
  const exits = data.exits || []
  const left = exits.reduce((s, x) => s + x.leaves, 0)
  const period = RANGES.find(r => r[0] === days)[1].toLowerCase()

  return (
    <div>
      <Toasts toasts={toast.toasts} />
      {header}

      <Card style={{ marginBottom: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 800, color: INK }}>
          <Radio size={16} color={data.live ? '#1D9E75' : MUTED} />
          {data.live ? `${data.live} ${data.live === 1 ? 'person is' : 'people are'} on the shop right now` : 'Nobody on the shop right now'}
        </div>
        <div style={{ fontSize: 12.5, color: MUTED, marginTop: 3, marginBottom: (data.onNow || []).length ? 10 : 0, lineHeight: 1.5 }}>
          Anyone active in the last 5 minutes. A name shows only when the shopper is signed in, or has ordered before from the same phone or computer. Press refresh to update.
        </div>
        {(data.onNow || []).length > 0 && (
          <div className="x-scroll-wrap">
            <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: 'left', color: MUTED, fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                  <th style={{ padding: '8px 10px' }}>Who</th>
                  <th style={{ padding: '8px 10px' }}>Looking at</th>
                  <th style={{ padding: '8px 10px' }}>In their cart</th>
                  <th style={{ padding: '8px 10px' }}>This visit</th>
                </tr>
              </thead>
              <tbody>
                {data.onNow.map(v => (
                  <tr key={v.session} style={{ borderTop: '1px solid #f3f1ed', verticalAlign: 'top' }}>
                    <td style={{ padding: '9px 10px', minWidth: 170 }}><Who who={v.who} device={v.device} source={v.source} /></td>
                    <td style={{ padding: '9px 10px', color: INK, fontWeight: 600 }}>{pageName(v.page) || '—'}</td>
                    <td style={{ padding: '9px 10px', color: v.cart ? INK : MUTED }}>
                      {v.cart ? <>{cartText(v.cart.items)} <b style={{ whiteSpace: 'nowrap' }}>· {money(v.cart.value)}</b></> : 'Empty'}
                    </td>
                    <td style={{ padding: '9px 10px', color: MUTED, whiteSpace: 'nowrap' }}>
                      {many(v.pages, 'page')} · {many(v.toys, 'toy')} looked at<br />started {ago(v.first_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {nothingYet && (
        <Card style={{ marginBottom: 18, background: '#fffaf0', borderColor: '#f5dfb5' }}>
          <div style={{ fontSize: 13.5, color: INK, lineHeight: 1.6 }}>
            <b>No visits counted yet for this period.</b> Our own visits, from any phone or computer a staff
            login has been used on, are never counted or listed here.
          </div>
        </Card>
      )}

      <div className="grid-collapse" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 14, marginBottom: 18 }}>
        <MetricCard icon={Users} label="People today" value={fmt(data.today?.visitors)} sub={`${fmt(data.yesterday?.visitors)} yesterday`} />
        <MetricCard icon={CalendarDays} label="People this month" value={fmt(data.month?.visitors)} sub={`${fmt(data.lastMonth?.visitors)} last month`} />
        <MetricCard icon={Eye} label={days === 1 ? 'Visits today' : `Visits, ${period}`} value={fmt(t.sessions)} sub={change(t.sessions, p.sessions) || `${many(t.views, 'page')} opened`} />
        <MetricCard icon={Percent} label="Visits that ordered" value={`${pct(t.orders, t.sessions)}%`} sub={`${many(t.orders, 'order')}${t.revenue ? ` · ${money(t.revenue)}` : ''}`} />
      </div>

      <VisitorsCard series={series} monthly={data.monthly || []} days={days} robots={data.robots} staffVisits={data.staffVisits} />

      <div className="grid-collapse" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 18, marginBottom: 18 }}>
        <Card>
          <SectionHead icon={DoorOpen} title="Where people leave"
            note="The last page each visit had open before the person went away." />
          {!left ? <Empty>No finished visits in this period yet.</Empty> : (
            <>
              <div style={{ fontSize: 13.5, color: INK, marginBottom: 8, lineHeight: 1.5 }}>
                Most people leave from <b>{exitName(exits[0].page)}</b>. {many(t.one_page, 'visit')} of {fmt(t.sessions)} never opened a second page.
              </div>
              {exits.slice(0, 8).map(x => (
                <BarRow key={x.page} label={exitName(x.page)} title={x.page} value={x.leaves} max={exits[0].leaves}
                  right={`${fmt(x.leaves)} left · ${Math.round(pct(x.leaves, left))}%`}
                  sub={x.page === '/product' && data.exitToys?.length
                    ? `Mostly ${data.exitToys.slice(0, 3).map(e => `${e.name} (${e.leaves})`).join(', ')}`
                    : `Of ${many(x.visits, 'visit')} that opened it, ${Math.round(pct(x.leaves, x.visits))}% ended here`} />
              ))}
            </>
          )}
        </Card>

        <Card>
          <SectionHead icon={ShoppingBag} title="From visit to order"
            note="Of all the visits, how many got to each step. The biggest drop is where shoppers are being lost." />
          {nothingYet ? <Empty>Nothing yet.</Empty> : funnel.map(([label, n], i) => (
            <BarRow key={label} label={label} value={n || 0} max={funnel[0][1] || 1}
              right={`${fmt(n)}${i ? ` · ${pct(n, t.sessions)}%` : ''}`}
              sub={i > 0 && funnel[i - 1][1] > n ? `${many(funnel[i - 1][1] - n, 'visit')} stopped before this` : null} />
          ))}
        </Card>
      </div>

      <PeopleCard people={people} error={peopleErr} pageName={pageName} />

      <div className="grid-collapse" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 18, marginBottom: 18 }}>
        <Card>
          <SectionHead icon={Eye} title="Most viewed toys"
            note="How often each toy's page was opened, by how many people, and how many times it went into a cart." />
          <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
            {[['views', 'Most viewed'], ['adds', 'Most added to cart'], ['wishes', 'Most wishlisted']].map(([k, label]) => (
              <button key={k} onClick={() => setSortBy(k)}
                style={{ padding: '5px 10px', borderRadius: 8, border: '1px solid ' + (sortBy === k ? INK : '#e4e1dc'), background: sortBy === k ? INK : '#fff', color: sortBy === k ? '#fff' : '#556', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                {label}
              </button>
            ))}
          </div>
          {toys.length === 0 ? <Empty>No toy pages opened yet.</Empty> : (
            <>
              {toysShown.map((x, i) => (
                <div key={x.id} style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <span style={{ width: 18, fontSize: 12, color: MUTED, fontWeight: 700, textAlign: 'right', flexShrink: 0 }}>{i + 1}</span>
                  {x.photo
                    ? <img src={x.photo} alt="" style={{ width: 38, height: 38, objectFit: 'contain', borderRadius: 8, background: '#faf8f5', flexShrink: 0 }} />
                    : <div style={{ width: 38, height: 38, borderRadius: 8, background: '#faf8f5', flexShrink: 0 }} />}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <BarRow label={x.name || 'A toy no longer listed'} value={x[sortBy] || 0} max={maxToy}
                      sub={`${many(x.views, 'view')} · ${many(x.people, 'person', 'people')} · ${fmt(x.adds)} added to cart (${pct(x.adds, x.views)}%) · ${fmt(x.wishes)} wishlisted`} />
                  </div>
                </div>
              ))}
              {toys.length > 10 && (
                <button onClick={() => setShowAllToys(s => !s)} style={{ marginTop: 6, background: 'none', border: 'none', color: '#b8740a', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', fontFamily: 'inherit', padding: 0 }}>
                  {showAllToys ? 'Show top 10' : `Show all ${toys.length}`}
                </button>
              )}
            </>
          )}
        </Card>
      </div>

      <div className="grid-collapse" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 18, marginBottom: 18 }}>
        <Card>
          <SectionHead icon={Users} title="Where visitors come from"
            note="Add ?utm_source=instagram (or facebook, tiktok …) to links you post, to be sure each is counted right." />
          {(data.sources || []).length === 0 ? <Empty>Nothing yet.</Empty>
            : data.sources.map(s => <BarRow key={s.source} label={s.source} value={s.visits} max={data.sources[0].visits} right={many(s.visits, 'visit')} />)}
        </Card>
        <Card>
          <SectionHead icon={Smartphone} title="Phone or computer" />
          {(data.devices || []).length === 0 ? <Empty>Nothing yet.</Empty>
            : data.devices.map(d => <BarRow key={d.device} label={d.device[0].toUpperCase() + d.device.slice(1)} value={d.visitors} max={totalDevices} right={`${pct(d.visitors, totalDevices)}%`} />)}
        </Card>
        <Card>
          <SectionHead icon={Eye} title="Pages opened most" />
          {(data.pages || []).length === 0 ? <Empty>Nothing yet.</Empty>
            : data.pages.slice(0, 8).map(pg => <BarRow key={pg.path} label={pageName(pg.path)} title={pg.path} value={pg.views} max={data.pages[0].views} />)}
        </Card>
      </div>

      <div className="grid-collapse" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 18, marginBottom: 18 }}>
        <Card>
          <SectionHead icon={Search} title="What people search for"
            note="Searches that found nothing are toys people wanted and could not find — worth stocking, or adding as search words in Website, Categories." />
          {(data.searches || []).length === 0 ? <Empty>No searches yet.</Empty> : (
            <>
              {notFound.length > 0 && (
                <div style={{ marginBottom: 12 }}>
                  <div style={{ fontSize: 12, fontWeight: 800, color: '#c0392b', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                    <XCircle size={13} /> Found nothing
                  </div>
                  {notFound.map(s => <BarRow key={s.term} label={`“${s.term}”`} value={s.times} max={data.searches[0].times} right={`${fmt(s.times)}×`} />)}
                </div>
              )}
              {found.slice(0, 12).map(s => <BarRow key={s.term} label={`“${s.term}”`} value={s.times} max={data.searches[0].times} right={`${fmt(s.times)}×`} sub={`${many(s.results, 'toy')} found`} />)}
            </>
          )}
        </Card>

        <Card>
          <SectionHead icon={Gauge} title="How fast the shop loads"
            note="Measured on visitors' own phones and connections. ‘Main picture showing’ is how long until the biggest thing on the page appears — under 2.5s is good." />
          {(data.speed || []).length === 0 ? <Empty>No measurements yet.</Empty> : (
            <>
              {data.speed.map(s => {
                const st = speedStatus(s.lcp_p75, s.load_p75)
                return (
                  <div key={s.device} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 0', borderBottom: '1px solid #f5f3ef' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, color: INK, fontSize: 13.5 }}>{s.device[0].toUpperCase() + s.device.slice(1)}</div>
                      <div style={{ fontSize: 12, color: MUTED }}>
                        Main picture showing {secs(s.lcp_p75)} · fully loaded {secs(s.load_median)} typical, {secs(s.load_p75)} for slower visits · {many(s.samples, 'visit')} measured
                      </div>
                    </div>
                    {st && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 800, color: st.color, flexShrink: 0 }}><st.icon size={14} /> {st.label}</span>}
                  </div>
                )
              })}
              {(data.slowPages || []).length > 0 && (
                <div style={{ marginTop: 12 }}>
                  <div style={{ fontSize: 12, fontWeight: 800, color: INK, marginBottom: 2 }}>Slowest first pages</div>
                  {data.slowPages.map(sp => <BarRow key={sp.path} label={pageName(sp.path)} title={sp.path} value={sp.load_p75} max={data.slowPages[0].load_p75} right={secs(sp.load_p75)} />)}
                </div>
              )}
            </>
          )}
        </Card>
      </div>

      <Card style={{ marginBottom: 18 }}>
        <SectionHead icon={ShoppingCart} title="Carts"
          note="Every cart that has not become an order: being filled right now, or left behind (quiet for over an hour). A name shows when the shopper is signed in or has ordered before, so you can follow up." />
        {(() => {
          const all = (data.carts || []).map(c => ({ ...c, state: cartState(c) }))
          if (!all.length) return <Empty>No open carts in this period.</Empty>
          const left = all.filter(c => c.state.key === 'left')
          const now = all.filter(c => c.state.key === 'now')
          const shown = cartTab === 'now' ? now : cartTab === 'left' ? left : all
          return (
            <>
              <div style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
                {[['all', `All · ${all.length}`], ['now', `Being filled · ${now.length}`], ['left', `Left behind · ${left.length}`]].map(([k, label]) => (
                  <button key={k} onClick={() => setCartTab(k)}
                    style={{ padding: '5px 10px', borderRadius: 8, border: '1px solid ' + (cartTab === k ? INK : '#e4e1dc'), background: cartTab === k ? INK : '#fff', color: cartTab === k ? '#fff' : '#556', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                    {label}
                  </button>
                ))}
              </div>
              {left.length > 0 && cartTab !== 'now' && (
                <div style={{ fontSize: 13, color: INK, marginBottom: 10 }}>
                  {many(left.length, 'cart')} worth <b>{money(left.reduce((s, c) => s + c.value, 0))}</b> left behind
                  {' · '}{left.filter(c => c.reached_checkout).length} got as far as checkout
                </div>
              )}
              {shown.length === 0 ? <Empty>None right now.</Empty> : (
                <div className="x-scroll-wrap">
                  <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ textAlign: 'left', color: MUTED, fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                        <th style={{ padding: '8px 10px' }}>Shopper</th>
                        <th style={{ padding: '8px 10px' }}>Toys</th>
                        <th style={{ padding: '8px 10px', textAlign: 'right' }}>Value</th>
                        <th style={{ padding: '8px 10px' }}>Got to</th>
                        <th style={{ padding: '8px 10px' }}>Last active</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map(c => (
                        <tr key={c.token} style={{ borderTop: '1px solid #f3f1ed', verticalAlign: 'top' }}>
                          <td style={{ padding: '9px 10px', minWidth: 170 }}><Who who={c.who} device={c.device} source={c.source} /></td>
                          <td style={{ padding: '9px 10px', color: INK }}>{cartText(c.items)}</td>
                          <td style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{money(c.value)}</td>
                          <td style={{ padding: '9px 10px', whiteSpace: 'nowrap', color: c.reached_checkout ? '#b8740a' : MUTED, fontWeight: c.reached_checkout ? 700 : 500 }}>{c.reached_checkout ? 'Checkout' : 'Cart'}</td>
                          <td style={{ padding: '9px 10px', whiteSpace: 'nowrap' }}>
                            <div style={{ color: INK }}>{ago(c.updated_at)}</div>
                            <div style={{ fontSize: 11.5, fontWeight: 700, color: c.state.color }}>{c.state.label}</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )
        })()}
      </Card>

      <Card style={{ marginBottom: 18 }}>
        <SectionHead icon={Heart} title="Wishlists"
          note="The toys each shopper has saved, for everybody who has been on the shop in this period. Members are in the Joy Club; customers have signed in or ordered before; everyone else is a guest." />
        {(() => {
          const all = (data.wishlists || []).map(w => ({ ...w, kind: !w.who ? 'guest' : w.who.member ? 'member' : 'customer' }))
          if (!all.length) return <Empty>No wishlists in this period.</Empty>
          const count = k => all.filter(w => w.kind === k).length
          const shown = wishTab === 'all' ? all : all.filter(w => w.kind === wishTab)
          return (
            <>
              <div style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
                {[['all', `All · ${all.length}`], ['member', `Members · ${count('member')}`], ['customer', `Customers · ${count('customer')}`], ['guest', `Guests · ${count('guest')}`]].map(([k, label]) => (
                  <button key={k} onClick={() => setWishTab(k)} aria-pressed={wishTab === k}
                    style={{ padding: '5px 10px', borderRadius: 8, border: '1px solid ' + (wishTab === k ? INK : '#e4e1dc'), background: wishTab === k ? INK : '#fff', color: wishTab === k ? '#fff' : '#556', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                    {label}
                  </button>
                ))}
              </div>
              {shown.length === 0 ? <Empty>None in this period.</Empty> : (
                <div style={{ maxHeight: 620, overflowY: 'auto' }}>
                  {shown.map(w => (
                    <div key={w.key} style={{ display: 'flex', flexWrap: 'wrap', gap: '10px 18px', padding: '13px 4px', borderTop: '1px solid #f3f1ed', fontSize: 13 }}>
                      <div style={{ flex: '0 1 230px', minWidth: 190 }}>
                        <Who who={w.who} device={w.device} source={w.source} />
                        {w.kind === 'member' && <div style={{ fontSize: 11.5, fontWeight: 700, color: '#6a1b9a', marginTop: 2 }}>Joy Club member</div>}
                        <div style={{ fontSize: 11.5, color: MUTED, marginTop: 4 }}>{many(w.items.length, 'toy')} · changed {ago(w.updated_at)}</div>
                      </div>
                      <div style={{ flex: '1 1 300px', display: 'flex', flexWrap: 'wrap', gap: 8, alignContent: 'flex-start' }}>
                        {w.items.map(i => (
                          <a key={i.id} href={`/product/${i.id}`} target="_blank" rel="noreferrer"
                            style={{ display: 'flex', alignItems: 'center', gap: 9, maxWidth: 240, padding: '5px 12px 5px 5px', border: '1px solid #ece9e4', borderRadius: 10, background: '#fff', color: INK, textDecoration: 'none' }}>
                            {i.photo ? <img src={i.photo} alt="" loading="lazy" style={{ width: 42, height: 42, objectFit: 'contain', flexShrink: 0 }} /> : <span style={{ width: 42, height: 42, borderRadius: 7, background: '#f4f1ec', flexShrink: 0 }} />}
                            <span style={{ minWidth: 0, lineHeight: 1.35 }}>{i.name}{i.sold_out && <span style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#c0392b' }}>Sold out</span>}</span>
                          </a>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )
        })()}
      </Card>

      <Card style={{ marginBottom: 18, ...(openErrors.length ? { borderColor: '#f7c9c3' } : {}) }}>
        <SectionHead icon={AlertTriangle} title={`Shop problems${openErrors.length ? ` · ${openErrors.length} new` : ''}`}
          note="Things that broke for a visitor: a page that crashed, a script error, or an order that could not be placed. Each new one is also emailed to the monthly report recipients (Settings)." />
        {(data.errors || []).length === 0
          ? <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#1D9E75', fontWeight: 700, fontSize: 13 }}><CheckCircle2 size={15} /> Nothing has gone wrong for a visitor.</div>
          : data.errors.map(e => (
            <div key={e.id} style={{ padding: '11px 0', borderTop: '1px solid #f3f1ed', opacity: e.acknowledged ? 0.6 : 1 }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, color: INK, fontSize: 13.5, wordBreak: 'break-word' }}>
                    {{ crash: 'Page crashed', script: 'Script error', checkout: 'Order failed' }[e.kind] || e.kind}: {e.message}
                  </div>
                  <div style={{ fontSize: 12, color: MUTED, marginTop: 2 }}>
                    {fmt(e.hits)}× · last {ago(e.last_seen)} on {pageName(e.page) || '?'} ({e.device || '?'}) · first {new Date(e.first_seen).toLocaleDateString('en-GB')}
                    {e.acknowledged && ' · dealt with'}
                  </div>
                  {e.detail && (
                    <details style={{ marginTop: 4 }}>
                      <summary style={{ fontSize: 12, color: '#b8740a', cursor: 'pointer' }}>Technical detail</summary>
                      <pre style={{ fontSize: 11, background: '#faf8f5', padding: 8, borderRadius: 8, whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: '6px 0 0' }}>{e.detail}</pre>
                    </details>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  {!e.acknowledged && <Button size="sm" variant="ghost" onClick={() => acknowledge(e.id)} title="Mark as dealt with"><Check size={13} /></Button>}
                  <Button size="sm" variant="ghost" onClick={() => clearError(e.id)} title="Remove"><Trash2 size={13} /></Button>
                </div>
              </div>
            </div>
          ))}
      </Card>
    </div>
  )
}
