// Back office → Joy Club: members, points by hand, vouchers on DM orders,
// build photos to approve, what the programme owes, and its rules.
// Every number comes from the server (server/routes/loyalty.js).

import React, { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { TierBrick, tierLook } from '../shop/tiers'
import { REGION_NAMES } from '../shop/account'
import { PageHeader, Card, Button, Input, Select, Badge, Spinner, Modal, useToast, Toasts } from '../components/UI'
import { Search, Eye, RefreshCw, Gift, Check, X, Users, Image, BarChart2, Settings2, Power } from 'lucide-react'
import { webLink } from '../lib/webLink'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const mvr = n => `MVR ${(Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`
const bday = m => (m.birthday_month ? `${m.birthday_day ? m.birthday_day + ' ' : ''}${MONTHS[m.birthday_month - 1].slice(0, 3)}` : '')
const day = d => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—')
const vLabel = v => (v.kind === 'percent' ? `${Number(v.value)}% off` : mvr(v.value))
const TONE = { active: 'green', reserved: 'amber', used: 'blue', expired: 'gray', void: 'red' }

export default function JoyClub() {
  const toast = useToast()
  const [tab, setTab] = useState('members')
  const [rules, setRules] = useState(null)
  const [queueCount, setQueueCount] = useState(0)

  const loadRules = () => supabase.loyalty.get('admin/settings').then(({ data, error }) => { if (error) toast.error(error.message); else setRules(data) })
  useEffect(() => {
    loadRules()
    supabase.loyalty.get('admin/queue').then(({ data }) => setQueueCount((data || []).length))
  }, []) // eslint-disable-line

  async function toggle() {
    const on = !rules.enabled
    if (!window.confirm(on
      ? `Open the ${rules.club} to customers?\n\nThey can join from their account page, earn points on delivered orders and use vouchers at checkout. Staff accounts stop earning from now on.`
      : `Close the ${rules.club} to customers?\n\nThey will no longer see it or be able to use vouchers. Points and vouchers already given are kept.`)) return
    const { data, error } = await supabase.loyalty.post('admin/settings', { ...rules, enabled: on })
    if (error) return toast.error(error.message)
    setRules(data)
    toast.success(on ? `The ${data.club} is open!` : `The ${data.club} is closed to customers`)
  }

  if (!rules) return <Spinner />
  const tabs = [
    ['members', 'Members', Users], ['photos', `Reviews to approve${queueCount ? ` (${queueCount})` : ''}`, Image],
    ['report', 'What we owe', BarChart2], ['settings', 'Rules', Settings2],
  ]
  return (
    <div>
      <Toasts toasts={toast.toasts} />
      <PageHeader title={rules.club} subtitle={`${rules.points_name}, vouchers and tiers for your customers`}
        action={<Button variant={rules.enabled ? 'secondary' : 'primary'} onClick={toggle}><Power size={15} /> {rules.enabled ? 'Close to customers' : 'Open to customers'}</Button>} />
      <Card style={{ marginBottom: 16, background: rules.enabled ? '#f0fdf8' : '#fffaf0', borderColor: rules.enabled ? '#9be3c8' : '#f0d9a8' }}>
        <div style={{ fontSize: 13.5 }}>
          {rules.enabled
            ? <><b>Open.</b> Customers can join from their account, and earn on delivered orders. Staff accounts earn nothing.</>
            : <><b>Test mode — customers can’t see it yet.</b> Staff can join from the shop’s account page and try everything: their accounts earn points and vouchers while it’s closed. Press <b>Open to customers</b> when you’re ready.</>}
        </div>
      </Card>
      {/* What a member of each tier sees, in the shop, with sample numbers */}
      <Card style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 220px' }}>
            <div style={{ fontWeight: 700, fontSize: 14 }}>Preview the tier pages</div>
            <div style={{ fontSize: 12.5, color: '#888', marginTop: 2 }}>Opens the shop’s account page as a member of that tier would see it, with sample numbers. Nothing is saved.</div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {(rules.tiers || []).map((t, i) => {
              const look = tierLook(i)
              return (
                <button key={t.key || i} onClick={() => window.open(`/account?previewTier=${i}`, '_blank', 'noopener')}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '6px 14px 6px 8px', borderRadius: 12, border: 'none', background: look.bg, color: i ? '#fff' : '#1b1b1b', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}>
                  <TierBrick level={i} size={30} /> {t.name}
                </button>
              )
            })}
          </div>
        </div>
      </Card>
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        {tabs.map(([k, l, I]) => (
          <button key={k} onClick={() => setTab(k)} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, padding: '9px 15px', borderRadius: 10, border: '1px solid ' + (tab === k ? '#1a1a2e' : '#e5e0d8'), background: tab === k ? '#1a1a2e' : '#fff', color: tab === k ? '#fff' : '#555', fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}>
            <I size={15} /> {l}
          </button>
        ))}
      </div>
      {tab === 'members' && <Members rules={rules} toast={toast} />}
      {tab === 'photos' && <Photos toast={toast} onCount={setQueueCount} />}
      {tab === 'report' && <Report rules={rules} toast={toast} />}
      {tab === 'settings' && <Rules rules={rules} onSaved={setRules} toast={toast} />}
    </div>
  )
}

// ── members ─────────────────────────────────────────────────────────────────

function Members({ rules, toast }) {
  const [q, setQ] = useState('')
  const [list, setList] = useState(null)
  const [open, setOpen] = useState(null)
  const load = (query = q) => supabase.loyalty.get(`admin/members?q=${encodeURIComponent(query)}`).then(({ data, error }) => {
    if (error) toast.error(error.message); else setList(data)
  })
  useEffect(() => { const t = setTimeout(() => load(q), 250); return () => clearTimeout(t) }, [q]) // eslint-disable-line
  const tierName = k => rules.tiers.find(t => t.key === k)?.name || k

  return (
    <Card>
      <div style={{ display: 'flex', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: '1 1 260px' }}>
          <Search size={15} style={{ position: 'absolute', left: 12, top: 12, color: '#aaa' }} />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find by phone, name, email or referral code"
            style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px 10px 34px', border: '1px solid #e0e0e0', borderRadius: 9, fontSize: 13.5, fontFamily: 'inherit' }} />
        </div>
      </div>
      {!list ? <Spinner /> : list.length === 0 ? (
        <div style={{ textAlign: 'center', color: '#999', padding: 30, fontSize: 13.5 }}>{q ? 'No member matches that.' : 'No members yet.'}</div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead><tr style={{ textAlign: 'left', color: '#999', fontSize: 11, textTransform: 'uppercase' }}>
              {['Member', 'Phone', 'Tier', 'Points', 'Coming', 'Vouchers', 'Birthday', 'Joined'].map(h => <th key={h} style={{ padding: '8px 10px', fontWeight: 600 }}>{h}</th>)}
            </tr></thead>
            <tbody>
              {list.map(m => (
                <tr key={m.id} onClick={() => setOpen(m.id)} style={{ borderTop: '1px solid #f3f0ea', cursor: 'pointer', opacity: m.closed ? 0.5 : 1 }}>
                  <td style={{ padding: '10px' }}><b>{m.name || '—'}</b><div style={{ fontSize: 11.5, color: '#999' }}>{m.email && !/@phone\./.test(m.email) ? m.email : m.joined_via === 'staff' ? 'Signed up in the shop' : ''}</div></td>
                  <td style={{ padding: '10px' }}>{m.phone}</td>
                  <td style={{ padding: '10px' }}>{tierName(m.tier)}</td>
                  <td style={{ padding: '10px', fontWeight: 700 }}>{m.balance}</td>
                  <td style={{ padding: '10px', color: '#b8740a' }}>{m.pending || ''}</td>
                  <td style={{ padding: '10px' }}>{m.vouchers || ''}</td>
                  <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>{bday(m) ? <>🎂 {bday(m)}{m.region && m.region !== 'Maldives' ? <span style={{ color: '#999', fontSize: 11.5 }}> · {m.region}</span> : ''}</> : <span style={{ color: '#ccc' }}>—</span>}</td>
                  <td style={{ padding: '10px', color: '#999' }}>{day(m.joined_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <Member id={open} rules={rules} toast={toast} onClose={() => { setOpen(null); load() }} />}
    </Card>
  )
}

function Member({ id, rules, toast, onClose }) {
  const [s, setS] = useState(null)
  const [adj, setAdj] = useState({ points: '', reason: '' })
  const [gift, setGift] = useState({ value: '', kind: 'amount', note: '' })
  const [edit, setEdit] = useState(null)
  const [admin, setAdmin] = useState(false)
  useEffect(() => { supabase.staff.get().then(({ data }) => setAdmin(!!data?.admin)) }, [])
  const load = () => supabase.loyalty.get(`admin/member/${id}`).then(({ data, error }) => { if (error) toast.error(error.message); else { setS(data); setEdit(e => e || { ...data.member }) } })
  useEffect(() => { load() }, [id]) // eslint-disable-line
  const post = async (path, body, msg) => {
    const { data, error } = await supabase.loyalty.post(path, body)
    if (error) { toast.error(error.message); return false }
    setS(data); if (msg) toast.success(msg); return true
  }
  if (!s) return <Modal title="Member" onClose={onClose}><Spinner /></Modal>
  const m = s.member
  return (
    <Modal title={m.name || m.phone} subtitle={`${m.phone} · ${s.tier.name} · joined ${day(m.joined_at)} · code ${m.referral_code}${bday(m) ? ` · 🎂 ${bday(m)} (${m.region || 'Maldives'} time)` : ''}${m.opt_in ? ' · wants news & offers' : ''}`} onClose={onClose} width={760}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: 16 }}>
        {[['Points', s.balance], ['On the way', s.pending], ['Toward tier (all time)', s.qualifying], ['Friends referred', s.referred]].map(([l, v]) => (
          <div key={l} style={{ background: '#faf8f4', borderRadius: 10, padding: 12 }}><div style={{ fontSize: 11, color: '#999', textTransform: 'uppercase' }}>{l}</div><div style={{ fontSize: 22, fontWeight: 800 }}>{v}</div></div>
        ))}
      </div>

      {admin && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
          <Button size="sm" onClick={() => window.open(`/account?viewAs=${id}`, '_blank', 'noopener')}><Eye size={13} /> View as member</Button>
          <span style={{ fontSize: 12, color: '#999' }}>Opens their account page the way they see it. Look only, and it’s noted in the activity log.</span>
        </div>
      )}

      <h4 style={{ margin: '0 0 8px', fontSize: 13 }}>Vouchers</h4>
      {s.vouchers.length === 0 ? <div style={{ fontSize: 13, color: '#999', marginBottom: 12 }}>None yet.</div> : (
        <div style={{ border: '1px solid #f0ebe3', borderRadius: 10, marginBottom: 12 }}>
          {s.vouchers.map(v => (
            <div key={v.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 12px', borderTop: '1px solid #f5f1ea', fontSize: 13, flexWrap: 'wrap' }}>
              <b style={{ minWidth: 90 }}>{vLabel(v)}</b>
              <code>{v.code}</code>
              <Badge color={TONE[v.status] || 'gray'}>{v.status}{v.invoice ? ` · ${v.invoice}` : ''}</Badge>
              <span style={{ color: '#999', fontSize: 12 }}>{v.source} · until {day(v.expires_at)}</span>
              <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                {v.status === 'active' && <Button size="sm" variant="secondary" onClick={() => { const inv = window.prompt('Invoice number it was used on (e.g. INV-…)'); if (inv) post(`admin/voucher/${v.id}`, { action: 'use', invoice: inv }, 'Marked as used') }}>Use on an order</Button>}
                {(v.status === 'active' || v.status === 'reserved') && <Button size="sm" variant="secondary" onClick={() => window.confirm('Cancel this voucher?') && post(`admin/voucher/${v.id}`, { action: 'void' }, 'Voucher cancelled')}>Cancel</Button>}
                {(v.status !== 'active' || new Date(v.expires_at) < new Date()) && <Button size="sm" variant="secondary" onClick={() => {
                  const days = window.prompt(`Give ${vLabel(v)} back to the customer?${v.invoice ? `\n\nIt is on order ${v.invoice}. If that order got the discount, they would get it twice.` : ''}\n\nHow many days should they have to use it?`, '7')
                  if (days) post(`admin/voucher/${v.id}`, { action: 'restore', days }, 'Voucher given back')
                }}>Give back</Button>}
              </span>
            </div>
          ))}
        </div>
      )}
      <div style={{ fontSize: 12, color: '#999', marginBottom: 16 }}>For a DM or in-shop order: take the voucher’s value off the invoice as a discount, then press <b>Use on an order</b>.</div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 16 }}>
        <div style={{ background: '#faf8f4', borderRadius: 10, padding: 12 }}>
          <h4 style={{ margin: '0 0 8px', fontSize: 13 }}>Add or take away points</h4>
          <div style={{ display: 'grid', gap: 8 }}>
            <Input type="number" placeholder="e.g. 50 or -20" value={adj.points} onChange={e => setAdj({ ...adj, points: e.target.value })} />
            <Input placeholder="Why (the member sees this)" value={adj.reason} onChange={e => setAdj({ ...adj, reason: e.target.value })} />
            <Button size="sm" onClick={async () => { if (await post('admin/adjust', { member_id: id, ...adj }, 'Points updated')) setAdj({ points: '', reason: '' }) }}>Save</Button>
          </div>
        </div>
        <div style={{ background: '#faf8f4', borderRadius: 10, padding: 12 }}>
          <h4 style={{ margin: '0 0 8px', fontSize: 13 }}><Gift size={13} /> Give a voucher</h4>
          <div style={{ display: 'grid', gap: 8 }}>
            <div style={{ display: 'flex', gap: 6 }}>
              <Input type="number" placeholder="Value" value={gift.value} onChange={e => setGift({ ...gift, value: e.target.value })} style={{ flex: 1 }} />
              <Select value={gift.kind} onChange={e => setGift({ ...gift, kind: e.target.value })} options={[{ value: 'amount', label: 'MVR' }, { value: 'percent', label: '% off' }]} />
            </div>
            <Input placeholder="Why (e.g. sorry for the late delivery)" value={gift.note} onChange={e => setGift({ ...gift, note: e.target.value })} />
            <Button size="sm" onClick={async () => { if (await post('admin/voucher', { member_id: id, ...gift }, 'Voucher given')) setGift({ value: '', kind: 'amount', note: '' }) }}>Give</Button>
          </div>
        </div>
      </div>

      {edit && (
        <div style={{ background: '#faf8f4', borderRadius: 10, padding: 12, marginBottom: 16 }}>
          <h4 style={{ margin: '0 0 8px', fontSize: 13 }}>Details</h4>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Input label="Name" value={edit.name || ''} onChange={e => setEdit({ ...edit, name: e.target.value })} />
            <div style={{ display: 'flex', gap: 6 }}>
              <Input label="Birthday" type="number" min="1" max="31" placeholder="Day" value={edit.birthday_day || ''} onChange={e => setEdit({ ...edit, birthday_day: e.target.value })} style={{ width: 70 }} />
              <div style={{ flex: 1 }}><Select label="&nbsp;" value={edit.birthday_month ? String(edit.birthday_month) : ''} onChange={e => setEdit({ ...edit, birthday_month: e.target.value })}
                options={[{ value: '', label: '—' }, ...MONTHS.map((mo, i) => ({ value: String(i + 1), label: mo }))]} /></div>
            </div>
            <Select label="Lives in (sets their birthday's time zone)" value={edit.region || 'Maldives'} onChange={e => setEdit({ ...edit, region: e.target.value })}
              options={REGION_NAMES.map(r => ({ value: r, label: r }))} />
            <Input label="Staff note" value={edit.note || ''} onChange={e => setEdit({ ...edit, note: e.target.value })} style={{ gridColumn: 'span 2' }} />
          </div>
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginTop: 8, fontSize: 13, flexWrap: 'wrap' }}>
            <label><input type="checkbox" checked={!!edit.opt_in} onChange={e => setEdit({ ...edit, opt_in: e.target.checked })} /> Wants news & offers</label>
            <label style={{ color: '#c62828' }}><input type="checkbox" checked={!!edit.closed} onChange={e => setEdit({ ...edit, closed: e.target.checked })} /> Account closed (earns nothing)</label>
            <Button size="sm" style={{ marginLeft: 'auto' }} onClick={() => post(`admin/member/${id}`, edit, 'Details saved')}>Save details</Button>
          </div>
        </div>
      )}

      <MemberReviews id={id} />

      <h4 style={{ margin: '0 0 8px', fontSize: 13 }}>History</h4>
      <div style={{ maxHeight: 260, overflowY: 'auto', border: '1px solid #f0ebe3', borderRadius: 10 }}>
        {s.history.map(h => (
          <div key={h.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '7px 12px', borderTop: '1px solid #f5f1ea', fontSize: 12.5, opacity: h.status === 'void' ? 0.45 : 1 }}>
            <span>{h.note || h.kind}<span style={{ color: '#aaa' }}> · {day(h.created_at)}{h.status === 'pending' ? ` · active ${day(h.available_at)}` : ''}{h.status === 'void' ? ' · cancelled' : ''}</span></span>
            <b style={{ color: h.points < 0 ? '#c62828' : h.status === 'pending' ? '#b8740a' : '#1D9E75' }}>{h.points > 0 ? '+' : ''}{h.points}</b>
          </div>
        ))}
        {s.history.length === 0 && <div style={{ padding: 12, color: '#999', fontSize: 13 }}>Nothing yet.</div>}
      </div>
    </Modal>
  )
}

// What they have reviewed, from their account or connected from a review link
function MemberReviews({ id }) {
  const [list, setList] = useState([])
  useEffect(() => { supabase.loyalty.get(`admin/member/${id}/reviews`).then(({ data }) => setList(data || [])) }, [id])
  if (!list.length) return null
  return (
    <>
      <h4 style={{ margin: '0 0 8px', fontSize: 13 }}>Reviews</h4>
      <div style={{ border: '1px solid #f0ebe3', borderRadius: 10, marginBottom: 16 }}>
        {list.map(r => (
          <div key={r.id} style={{ display: 'flex', gap: 12, padding: '10px 12px', borderTop: '1px solid #f5f1ea', fontSize: 12.5 }}>
            {r.photo_url && <a href={webLink(r.photo_url)} target="_blank" rel="noreferrer"><img src={r.photo_url} alt="" style={{ width: 64, height: 80, objectFit: 'cover', borderRadius: 8, display: 'block' }} /></a>}
            <div style={{ minWidth: 0 }}>
              <b>{r.product || 'A toy'}</b> <span style={{ color: '#FFA500' }}>{'★'.repeat(r.rating)}</span>
              <div style={{ color: '#77706a' }}>{day(r.created_at)} · {!r.approved ? 'waiting for approval' : r.hidden ? 'hidden' : 'on the shop'}</div>
              {r.comment && <div style={{ marginTop: 4, overflowWrap: 'anywhere' }}>{r.comment}</div>}
            </div>
          </div>
        ))}
      </div>
    </>
  )
}

// ── photos to approve ───────────────────────────────────────────────────────

function Photos({ toast, onCount }) {
  const [list, setList] = useState(null)
  const load = () => supabase.loyalty.get('admin/queue').then(({ data }) => { setList(data || []); onCount((data || []).length) })
  useEffect(() => { load() }, []) // eslint-disable-line
  async function decide(x, status) {
    const { error } = await supabase.loyalty.post(`admin/submission/${x.id}`, { status, kind: x.kind })
    if (error) return toast.error(error.message)
    toast.success(status === 'approved' ? (x.kind === 'review' ? 'Published — points added' : 'Approved — points added') : 'Not used')
    load()
  }
  if (!list) return <Spinner />
  return (
    <Card>
      <div style={{ fontSize: 12.5, color: '#888', marginBottom: 12 }}>Reviews with a photo of the finished build, sent from paid and delivered orders. Approve ones that show a real build and no faces: the review goes on the toy’s page and the member gets their points straight away. “Don’t use” removes it so they can send another.</div>
      {list.length === 0 ? <div style={{ textAlign: 'center', color: '#999', padding: 30 }}>Nothing waiting.</div> : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
          {list.map(x => (
            <div key={x.id} style={{ border: '1px solid #f0ebe3', borderRadius: 12, overflow: 'hidden' }}>
              <a href={webLink(x.photo_url)} target="_blank" rel="noreferrer"><img src={x.photo_url} alt="" style={{ width: '100%', height: 200, objectFit: 'cover', display: 'block', background: '#f4f1ec' }} /></a>
              <div style={{ padding: 10, fontSize: 12.5 }}>
                <b>{x.name || x.phone}</b> · {day(x.created_at)}
                {x.kind === 'review' && (
                  <div style={{ marginTop: 4 }}>
                    <span style={{ color: '#FFA500', letterSpacing: 1 }}>{'★'.repeat(x.rating)}<span style={{ color: '#e0ddd7' }}>{'★'.repeat(5 - x.rating)}</span></span>
                    {x.product && <span style={{ color: '#999' }}> · {x.product}</span>}
                  </div>
                )}
                {x.caption && <div style={{ color: '#666', marginTop: 4 }}>“{x.caption}”</div>}
                {x.kind !== 'review' && <div style={{ color: x.may_use ? '#1D9E75' : '#999', marginTop: 4 }}>{x.may_use ? 'May use in posts' : 'Not for posts'}</div>}
                <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                  <Button size="sm" onClick={() => decide(x, 'approved')}><Check size={13} /> Approve</Button>
                  <Button size="sm" variant="secondary" onClick={() => decide(x, 'rejected')}><X size={13} /> Don’t use</Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

// ── what the programme owes ─────────────────────────────────────────────────

function Report({ rules, toast }) {
  const [r, setR] = useState(null)
  const [running, setRunning] = useState(false)
  const load = () => supabase.loyalty.get('admin/report').then(({ data, error }) => { if (error) toast.error(error.message); else setR(data) })
  useEffect(() => { load() }, []) // eslint-disable-line
  async function run() {
    setRunning(true)
    const { data, error } = await supabase.loyalty.post('admin/run')
    setRunning(false)
    if (error) return toast.error(error.message)
    toast.success(`Done — ${data.vouchersMade} voucher(s) made, ${data.activated} point entries turned active`)
    load()
  }
  if (!r) return <Spinner />
  const tile = (label, value, sub) => (
    <Card><div style={{ fontSize: 11, color: '#999', textTransform: 'uppercase', fontWeight: 600 }}>{label}</div><div style={{ fontSize: 24, fontWeight: 800, margin: '4px 0' }}>{value}</div>{sub && <div style={{ fontSize: 12, color: '#999' }}>{sub}</div>}</Card>
  )
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12, marginBottom: 12 }}>
        {tile('Vouchers not yet used', mvr(r.vouchersOwed), `${r.vouchersOpen} voucher(s)${r.birthdayOpen ? `, plus ${r.birthdayOpen} birthday % off` : ''}`)}
        {tile('Points not yet vouchers', mvr(r.pointsValue), `${r.pointsActive.toLocaleString()} points · ${r.pointsPending.toLocaleString()} more on the way`)}
        {tile('Used in the last 30 days', mvr(r.used30), `${r.used30n} voucher(s) · ${r.expired30n} expired unused`)}
        {tile('Members', r.members, `${r.new30} joined in the last 30 days`)}
      </div>
      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ fontSize: 13 }}>
            <b>Members by tier:</b> {rules.tiers.map(t => `${t.name} ${r.tiers.find(x => x.tier === t.key)?.n || 0}`).join(' · ')}
            <div style={{ fontSize: 12, color: '#999', marginTop: 4 }}>“What we owe” is the money the programme could still cost: unused vouchers, plus points that will become vouchers. Tell your accountant to count it as a liability.</div>
          </div>
          <Button variant="secondary" onClick={run} disabled={running}><RefreshCw size={14} /> {running ? 'Running…' : 'Run the nightly update now'}</Button>
        </div>
      </Card>
    </div>
  )
}

// ── the rules ───────────────────────────────────────────────────────────────

function Rules({ rules, onSaved, toast }) {
  const [f, setF] = useState(rules)
  const [busy, setBusy] = useState(false)
  const set = (k, v) => setF(x => ({ ...x, [k]: v }))
  const setA = (k, v) => setF(x => ({ ...x, actions: { ...x.actions, [k]: v } }))
  const setT = (i, k, v) => setF(x => ({ ...x, tiers: x.tiers.map((t, j) => (j === i ? { ...t, [k]: v } : t)) }))
  async function save() {
    setBusy(true)
    const { data, error } = await supabase.loyalty.post('admin/settings', f)
    setBusy(false)
    if (error) return toast.error(error.message)
    onSaved(data); setF(data); toast.success('Rules saved')
  }
  const numIn = (label, value, onChange, w = 150) => <Input label={label} type="number" value={value} onChange={e => onChange(e.target.value)} style={{ width: w }} />
  const row = { display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }
  return (
    <Card>
      <h3 style={{ fontSize: 14, margin: '0 0 10px' }}>Names</h3>
      <div style={row}>
        <Input label="Club" value={f.club} onChange={e => set('club', e.target.value)} style={{ width: 200 }} />
        <Input label="Points" value={f.points_name} onChange={e => set('points_name', e.target.value)} style={{ width: 200 }} />
      </div>
      <h3 style={{ fontSize: 14, margin: '6px 0 10px' }}>Earning and vouchers</h3>
      <div style={row}>
        {numIn('MVR per point', f.earn_per_mvr, v => set('earn_per_mvr', v))}
        {numIn('Points per voucher', f.voucher_points, v => set('voucher_points', v))}
        {numIn('Voucher value (MVR)', f.voucher_value, v => set('voucher_value', v))}
        {numIn('Voucher lasts (days)', f.voucher_days, v => set('voucher_days', v))}
        {numIn('Points wait (days)', f.pending_days, v => set('pending_days', v))}
        {numIn('Min. order for vouchers', f.min_order, v => set('min_order', v))}
        {numIn('Vouchers per order', f.max_vouchers, v => set('max_vouchers', v))}
      </div>
      <div style={{ fontSize: 12, color: '#999', margin: '-4px 0 14px' }}>
        Now: every MVR {f.earn_per_mvr} = 1 point; {f.voucher_points} points = {mvr(f.voucher_value)} — that is {((Number(f.voucher_value) / Number(f.voucher_points) / Number(f.earn_per_mvr)) * 100).toFixed(1)}% back at the first tier. Points never run out, and a tier is for life.
      </div>
      <h3 style={{ fontSize: 14, margin: '6px 0 10px' }}>Bonus points</h3>
      <div style={row}>
        {numIn('Joining', f.actions.join, v => setA('join', v), 110)}
        {numIn('Full profile', f.actions.profile, v => setA('profile', v), 110)}
        {numIn('Opt in', f.actions.optin, v => setA('optin', v), 110)}
        {numIn('Review + photo', f.actions.review, v => setA('review', v), 120)}
        {numIn('Reviews a year', f.actions.review_per_year, v => setA('review_per_year', v), 120)}
        {numIn('Referral', f.actions.referral, v => setA('referral', v), 110)}
        {numIn('Referrals a year', f.actions.referral_per_year, v => setA('referral_per_year', v), 120)}
        {numIn('Bonus cap a year', f.engagement_cap, v => set('engagement_cap', v), 130)}
      </div>
      <h3 style={{ fontSize: 14, margin: '6px 0 10px' }}>Tiers</h3>
      {f.tiers.map((t, i) => (
        <div key={i} style={{ background: '#faf8f4', borderRadius: 10, padding: 12, marginBottom: 8 }}>
          <div style={row}>
            <Input label="Name" value={t.name} onChange={e => setT(i, 'name', e.target.value)} style={{ width: 150 }} />
            {numIn('From points (all time)', t.min, v => setT(i, 'min', v), 150)}
            {numIn('Points ×', t.multiplier, v => setT(i, 'multiplier', v), 100)}
            {numIn('Unlock voucher (MVR)', t.unlock, v => setT(i, 'unlock', v), 160)}
            {numIn('Birthday % (on the day)', t.birthday, v => setT(i, 'birthday', v), 150)}
          </div>
          <label style={{ fontSize: 11, color: '#888', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Perks shown to members (one per line)</label>
          <textarea rows={3} value={(t.perks || []).join('\n')} onChange={e => setT(i, 'perks', e.target.value.split('\n'))}
            style={{ width: '100%', boxSizing: 'border-box', marginTop: 5, padding: '9px 11px', border: '1px solid #e0e0e0', borderRadius: 9, fontSize: 13, fontFamily: 'inherit' }} />
        </div>
      ))}
      <Button onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save rules'}</Button>
      <div style={{ fontSize: 12, color: '#999', marginTop: 8 }}>Your plan says to tell members 30 days before changing earn rates or tiers. Vouchers already given keep their value.</div>
    </Card>
  )
}
