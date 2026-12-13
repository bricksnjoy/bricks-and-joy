import React, { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { PageHeader, Card, MetricCard, Spinner, Button, useToast, Toasts } from '../components/UI'
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts'
import {
  Users, Eye, ShoppingBag, Percent, RefreshCw, Search, ShoppingCart, Smartphone, Gauge,
  AlertTriangle, Check, Trash2, CheckCircle2, AlertCircle, XCircle, Radio,
} from 'lucide-react'

// Website Traffic: who visits the shop, what they look at, and where they drop
// off. The numbers come from server/routes/visits.js, which collects them from
// the shop as people browse (src/lib/visits.js). Nobody is named — a visitor
// is a random id their browser made up — except a signed-in shopper's own
// abandoned cart, which shows their account so somebody can follow up.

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
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`
  const d = Math.round(h / 24)
  return `${d} day${d === 1 ? '' : 's'} ago`
}

const PAGE_NAMES = {
  '/': 'Homepage', '/products': 'All toys / search', '/cart': 'Cart', '/checkout': 'Checkout',
  '/order-confirmed': 'Order confirmed', '/wishlist': 'Wishlist', '/account': 'Account',
  '/shop-by-age': 'Shop by age', '/upload-slip': 'Upload slip',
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

// Google's own thresholds for "the main thing on the page is showing".
function speedStatus(lcp, load) {
  const v = lcp ?? load
  if (v == null) return null
  const t = lcp != null ? [2500, 4000] : [3000, 6000]
  if (v <= t[0]) return { icon: CheckCircle2, color: '#1D9E75', label: 'Fast' }
  if (v <= t[1]) return { icon: AlertCircle, color: '#c98a00', label: 'Could be faster' }
  return { icon: XCircle, color: '#c0392b', label: 'Slow' }
}

function ChartTip({ active, payload, label }) {
  if (!active || !payload?.length) return null
  const d = payload[0].payload
  return (
    <div style={{ background: '#fff', border: '1px solid #eee', borderRadius: 10, padding: '9px 12px', boxShadow: '0 6px 20px rgba(0,0,0,0.1)', fontSize: 12.5 }}>
      <div style={{ fontWeight: 800, color: INK, marginBottom: 4 }}>{new Date(label + 'T00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</div>
      <div style={{ color: INK }}><b>{fmt(d.visitors)}</b> visitors</div>
      <div style={{ color: MUTED }}>{fmt(d.views)} pages opened · {fmt(d.orders)} orders</div>
    </div>
  )
}

export default function WebsiteTraffic() {
  const [days, setDays] = useState(30)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [sortBy, setSortBy] = useState('views')
  const [showAllToys, setShowAllToys] = useState(false)
  const toast = useToast()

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
      out.push(byDay.get(d) || { day: d, visitors: 0, views: 0, orders: 0 })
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
          <Button variant="ghost" size="sm" onClick={() => load()} title="Refresh"><RefreshCw size={13} /></Button>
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

  return (
    <div>
      <Toasts toasts={toast.toasts} />
      {header}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16, fontSize: 13, color: INK, fontWeight: 600 }}>
        <Radio size={15} color={data.live ? '#1D9E75' : MUTED} />
        {data.live ? `${data.live} ${data.live === 1 ? 'person is' : 'people are'} on the shop right now` : 'Nobody on the shop right now'}
      </div>

      {nothingYet && (
        <Card style={{ marginBottom: 18, background: '#fffaf0', borderColor: '#f5dfb5' }}>
          <div style={{ fontSize: 13.5, color: INK, lineHeight: 1.6 }}>
            <b>No visits counted yet for this period.</b> Counting started when this page was added. Visits from
            a device with the staff preview switched on are not counted, so your own browsing will not show here.
          </div>
        </Card>
      )}

      <div className="grid-collapse" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 14, marginBottom: 18 }}>
        <MetricCard icon={Users} label="Visitors" value={fmt(t.visitors)} sub={change(t.visitors, p.visitors) || `${fmt(data.newVisitors)} first-time`} />
        <MetricCard icon={Eye} label="Pages opened" value={fmt(t.views)} sub={many(t.product_views, 'toy page')} />
        <MetricCard icon={ShoppingBag} label="Website orders" value={fmt(t.orders)} sub={t.revenue ? money(t.revenue) : change(t.orders, p.orders)} />
        <MetricCard icon={Percent} label="Visits that ordered" value={`${pct(t.orders, t.sessions)}%`} sub={`${many(t.sessions, 'visit')} in all`} />
      </div>

      {days > 1 && (
        <Card style={{ marginBottom: 18 }}>
          <SectionHead title="Visitors per day" note="Hover over (or tap) a day to see pages opened and orders." />
          <div style={{ height: 230 }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid stroke="#f1efeb" vertical={false} />
                <XAxis dataKey="day" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: MUTED }} minTickGap={24}
                  tickFormatter={d => new Date(d + 'T00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: MUTED }} />
                <Tooltip content={<ChartTip />} cursor={{ stroke: '#d9d4cc', strokeWidth: 1 }} />
                <Area type="monotone" dataKey="visitors" stroke={ORANGE} strokeWidth={2} fill={ORANGE} fillOpacity={0.12}
                  dot={false} activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2, fill: ORANGE }} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      <div className="grid-collapse" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr)', gap: 18, marginBottom: 18 }}>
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

        <Card>
          <SectionHead icon={ShoppingBag} title="From visit to order"
            note="Of all the visits, how many got to each step. The biggest drop is where shoppers are being lost." />
          {nothingYet ? <Empty>Nothing yet.</Empty> : funnel.map(([label, n], i) => (
            <BarRow key={label} label={label} value={n || 0} max={funnel[0][1] || 1}
              right={`${fmt(n)}${i ? ` · ${pct(n, t.sessions)}%` : ''}`}
              sub={i > 0 && funnel[i - 1][1] ? `${pct(n, funnel[i - 1][1])}% of the step before` : null} />
          ))}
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
            note="Searches that found nothing are toys people wanted and could not find — worth stocking, or adding as search words in Categories." />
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
        <SectionHead icon={ShoppingCart} title="Abandoned carts"
          note="Carts with toys in them that went quiet for over an hour without an order. A signed-in shopper's name is shown so you can follow up." />
        {(data.carts || []).length === 0 ? <Empty>No abandoned carts in this period.</Empty> : (
          <>
            <div style={{ fontSize: 13, color: INK, marginBottom: 10 }}>
              <b>{data.carts.length}</b> {data.carts.length === 1 ? 'cart' : 'carts'} worth <b>{money(data.carts.reduce((s, c) => s + c.value, 0))}</b> left behind
              {' · '}{data.carts.filter(c => c.reached_checkout).length} got as far as checkout
            </div>
            <div className="x-scroll-wrap">
              <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: MUTED, fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                    <th style={{ padding: '8px 10px' }}>Last active</th>
                    <th style={{ padding: '8px 10px' }}>Toys</th>
                    <th style={{ padding: '8px 10px', textAlign: 'right' }}>Value</th>
                    <th style={{ padding: '8px 10px' }}>Got to</th>
                    <th style={{ padding: '8px 10px' }}>Shopper</th>
                  </tr>
                </thead>
                <tbody>
                  {data.carts.map(c => (
                    <tr key={c.token} style={{ borderTop: '1px solid #f3f1ed', verticalAlign: 'top' }}>
                      <td style={{ padding: '9px 10px', whiteSpace: 'nowrap', color: INK }}>{ago(c.updated_at)}</td>
                      <td style={{ padding: '9px 10px', color: INK }}>{(c.items || []).map(i => `${i.qty}× ${i.name}`).join(', ')}</td>
                      <td style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{money(c.value)}</td>
                      <td style={{ padding: '9px 10px', whiteSpace: 'nowrap', color: c.reached_checkout ? '#b8740a' : MUTED, fontWeight: c.reached_checkout ? 700 : 500 }}>{c.reached_checkout ? 'Checkout' : 'Cart'}</td>
                      <td style={{ padding: '9px 10px', color: c.email ? INK : MUTED }}>{c.email ? `${c.full_name || ''} ${c.email}`.trim() : 'Not signed in'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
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
