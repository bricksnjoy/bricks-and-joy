import React, { useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { localToday } from '../lib/dates'
import { logAudit } from '../lib/audit'
import { blockedByLock } from '../lib/periodLock'
import { uploadImages, SLIP } from '../lib/uploadImage'
import { validRate } from '../lib/fx'
import { AD_CATS } from '../lib/adLedger'
import { periodsOf, periodPaidOn, periodOfCost } from '../lib/subscriptions'
import { Input, Modal } from './UI'
import { FormStyles, Section, Segmented } from './FormKit'
import { Plus, Link2, Unlink, Pencil, Paperclip, FileText, X, Landmark, Wallet } from 'lucide-react'

// What was paid for one subscription, period by period. Every payment is an
// ordinary Software cost in Cost Management with a link back to here, so the
// money is in the books once.

const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n }
const two = n => num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const day = d => String(d || '').slice(0, 10)
const nice = d => new Date(day(d) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const span = p => `${nice(p.from)} to ${nice(p.to)}`
const isPic = f => (f.type || '').startsWith('image/')
const slipsOf = c => (Array.isArray(c.slips) ? c.slips : [])

const Styles = () => <style>{`
  .sp-row { border-top:1px solid #f1ece2; padding:12px 0; }
  .sp-row:first-of-type { border-top:0; padding-top:0; }
  .sp-head { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
  .sp-head b { font-weight:600; margin-right:auto; }
  .sp-pay { display:flex; flex-wrap:wrap; align-items:center; gap:10px; margin-top:8px; padding:10px 12px; border-radius:12px; background:#f8f7f4; }
  .sp-pay .main { flex:1 1 180px; min-width:0; overflow-wrap:anywhere; }
  .sp-pay .amt { font-weight:600; font-variant-numeric:tabular-nums; }
  .sp-files { display:flex; flex-wrap:wrap; gap:6px; }
  .sp-file { position:relative; width:52px; height:52px; border-radius:10px; border:1px solid #ddd7cc; background:#fff; overflow:hidden; display:flex; align-items:center; justify-content:center; color:#5f584d; }
  .sp-file img { width:100%; height:100%; object-fit:cover; }
  .sp-file button { position:absolute; right:2px; top:2px; width:24px; height:24px; padding:0; border:0; border-radius:50%; background:rgba(13,27,42,.75); color:#fff; cursor:pointer; display:flex; align-items:center; justify-content:center; }
  .sp-files.big .sp-file { width:84px; height:84px; }
  .sp-pick { display:flex; align-items:center; gap:12px; padding:10px 4px; border-top:1px solid #f1ece2; cursor:pointer; }
  .sp-pick input { width:20px; height:20px; flex-shrink:0; accent-color:#1D9E75; cursor:pointer; }
`}</style>

function Files({ list, onRemove, big }) {
  if (!list.length) return null
  return (
    <div className={`sp-files${big ? ' big' : ''}`}>
      {list.map((f, i) => (
        <span key={i} className="sp-file">
          <a href={f.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${f.name || 'invoice'}`} title={f.name} style={{ color: 'inherit', width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {isPic(f) ? <img src={f.url} alt="" /> : <FileText size={20} />}
          </a>
          {onRemove && <button type="button" onClick={() => onRemove(i)} aria-label={`Remove ${f.name || 'invoice'}`}><X size={13} /></button>}
        </span>
      ))}
    </div>
  )
}

export default function SubscriptionPayments({ sub, costs, rate, toast, onClose, onChanged }) {
  const today = localToday()
  const [form, setForm] = useState(null)      // a payment being added or changed
  const [picking, setPicking] = useState(null) // choosing costs to connect: { period } or { period: null } for by date
  const [ticked, setTicked] = useState(new Set())
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [tried, setTried] = useState(false)
  const [all, setAll] = useState(false)

  const periods = useMemo(() => periodsOf(sub, today), [sub, today])
  const mine = useMemo(() => costs.filter(c => c.subscription_id === sub.id).sort((a, b) => day(b.expense_date).localeCompare(day(a.expense_date))), [costs, sub.id])
  const inPeriod = p => mine.filter(c => periodOfCost(periods, c) === p)
  const loose = mine.filter(c => !periodOfCost(periods, c))
  const total = mine.reduce((t, c) => t + num(c.amount), 0)
  const unpaid = num(sub.price) > 0 ? periods.filter(p => p.from <= today && !inPeriod(p).length).length : 0
  const shown = all ? periods : periods.slice(0, 12)

  // ── Adding or changing one ─────────────────────────────────────────────
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  function openAdd(period) {
    setTried(false)
    setForm({ period, amount: num(sub.price) ? String(+num(sub.price)) : '', currency: sub.currency, mvr: '', expense_date: period.from < today ? period.from : today, paid_from: 'bank', reference: '', slips: [] })
  }
  function openEdit(c) {
    const usd = c.currency === 'USD' && num(c.usd_amount) > 0
    setTried(false)
    setForm({ cost: c, amount: String(+num(usd ? c.usd_amount : c.amount)), currency: usd ? 'USD' : 'MVR', mvr: usd ? String(num(c.amount)) : '',
      expense_date: day(c.expense_date), paid_from: c.paid_from || 'bank', reference: c.reference || '', slips: slipsOf(c) })
  }
  const startRate = validRate(rate) || 15.42
  const mvrOf = f => +(f.currency === 'USD' ? (num(f.mvr) || num(f.amount) * startRate) : num(f.amount)).toFixed(2)

  async function attach(files) {
    const list = Array.from(files || []).filter(f => /^image\/|\/pdf$/.test(f.type))
    if (!list.length) { toast.error('Choose a picture or a PDF'); return }
    setUploading(true)
    try {
      const out = (await uploadImages(list, { prefix: 'invoice', preset: SLIP })).filter(r => r.url).map(r => ({ name: r.name, type: r.type, url: r.url }))
      if (!out.length) toast.error('Could not read the file')
      setForm(f => f && { ...f, slips: [...f.slips, ...out] })
    } catch (e) { toast.error(e.message || 'The invoice could not be saved') }
    setUploading(false)
  }

  async function save() {
    setTried(true)
    if (!(num(form.amount) > 0) || !form.expense_date) { toast.error('Fill in the amount and the date'); return }
    const usd = form.currency === 'USD', amount = mvrOf(form), old = form.cost
    const money = {
      amount, currency: form.currency, usd_amount: usd ? +num(form.amount).toFixed(2) : null, fx_rate: usd ? +(amount / num(form.amount)).toFixed(4) : null,
      expense_date: form.expense_date, paid_from: form.paid_from,
    }
    const moved = !old || amount !== num(old.amount) || money.usd_amount !== (old.usd_amount == null ? null : num(old.usd_amount)) || form.expense_date !== day(old.expense_date) || form.paid_from !== (old.paid_from || 'bank')
    // Adding an invoice to a closed month is fine; changing its money is not
    if (moved && (await blockedByLock(form.expense_date, { action: 'save this payment' }) || (old && await blockedByLock(day(old.expense_date), { action: 'change this payment' })))) return
    if (!old) {
      const twin = costs.find(c => !c.subscription_id && c.category === 'Software' && Math.abs(num(c.amount) - amount) < 1 && Math.abs(Date.parse(day(c.expense_date)) - Date.parse(form.expense_date)) <= 3 * 864e5)
      if (twin && !window.confirm(`Cost Management already has “${twin.description}” for MVR ${two(twin.amount)} on ${nice(twin.expense_date)}. If it is the same payment, press Cancel and use “Connect a cost”, so it isn’t counted twice.\n\nSave a new cost anyway?`)) return
    }
    setBusy(true)
    const row = { ...(moved ? money : {}), reference: form.reference.trim() || null, slips: form.slips }
    const { error } = old
      ? await supabase.from('expenses').update(row).eq('id', old.id)
      : await supabase.from('expenses').insert({ ...row, category: 'Software', description: `${sub.name} (${span(form.period)})`, subscription_id: sub.id, subscription_period: form.period.from })
    setBusy(false)
    if (error) { toast.error('Not saved: ' + error.message); return }
    logAudit(old ? 'update' : 'create', 'expense', `Software · ${old ? old.description : sub.name}`, { amount, expense_date: form.expense_date, paid_from: form.paid_from })
    toast.success(old ? 'Payment saved' : 'Saved, and added to Cost Management')
    setForm(null); onChanged()
  }

  // ── Connecting costs that are already in Cost Management ───────────────
  const words = sub.name.toLowerCase().split(/\s+/).filter(w => w.length > 2)
  const looksLike = c => words.some(w => (c.description || '').toLowerCase().includes(w))
  const free = useMemo(() => costs.filter(c => !c.subscription_id && !AD_CATS.includes(c.category))
    .sort((a, b) => day(b.expense_date).localeCompare(day(a.expense_date))), [costs])
  const q = search.trim().toLowerCase()
  const choices = q ? free.filter(c => `${c.description} ${c.category} ${c.amount} ${c.reference || ''}`.toLowerCase().includes(q)) : free.filter(c => c.category === 'Software')
  function openPick(period) {
    setSearch('')
    // Connecting everything at once: the ones with its name are ticked already
    setTicked(new Set(period ? [] : free.filter(c => c.category === 'Software' && looksLike(c)).map(c => c.id)))
    setPicking({ period })
  }
  const tick = id => setTicked(t => { const n = new Set(t); if (n.has(id)) n.delete(id); else n.add(id); return n })

  async function connect() {
    const picked = free.filter(c => ticked.has(c.id))
    setBusy(true)
    let done = 0, failed = null
    for (const c of picked) {
      const p = picking.period || periodPaidOn(periods, day(c.expense_date))
      const { error } = await supabase.from('expenses').update({ subscription_id: sub.id, subscription_period: p?.from || null }).eq('id', c.id)
      if (error) { failed = error; break }
      done++
    }
    setBusy(false)
    if (done) logAudit('update', 'subscription', `${sub.name} — ${done} cost${done === 1 ? '' : 's'} connected`)
    if (failed) toast.error(`${done} connected, then it stopped: ${failed.message}`)
    else { toast.success(`${done} cost${done === 1 ? '' : 's'} connected`); setPicking(null) }
    onChanged()
  }
  async function disconnect(c) {
    if (!window.confirm(`Disconnect “${c.description}”? It stays in Cost Management.`)) return
    const { error } = await supabase.from('expenses').update({ subscription_id: null, subscription_period: null }).eq('id', c.id)
    if (error) { toast.error('Not disconnected: ' + error.message); return }
    logAudit('update', 'subscription', `${sub.name} — a cost disconnected`)
    toast.success('Disconnected'); onChanged()
  }

  const Pay = c => (
    <div key={c.id} className="sp-pay">
      <div className="main">
        <span className="amt">MVR {two(c.amount)}</span>{c.currency === 'USD' && num(c.usd_amount) > 0 && <span className="fk-note"> · ${two(c.usd_amount)}</span>}
        <div className="fk-note">{nice(c.expense_date)} · {c.paid_from === 'cash' ? 'Cash' : 'Bank'}{c.category !== 'Software' && ` · ${c.category}`}{slipsOf(c).length ? '' : ' · no invoice yet'}</div>
      </div>
      <Files list={slipsOf(c)} />
      <button type="button" className="fk-btn" onClick={() => openEdit(c)}><Pencil size={14} /> {slipsOf(c).length ? 'Edit' : 'Add invoice'}</button>
      <button type="button" className="fk-icon" onClick={() => disconnect(c)} aria-label={`Disconnect ${c.description}`} title="Disconnect"><Unlink size={15} /></button>
    </div>
  )

  const back = () => { setForm(null); setPicking(null) }
  return (
    <Modal title={form ? (form.cost ? 'Edit payment' : 'Add payment') : picking ? 'Connect costs' : 'Payments'} subtitle={form?.period || picking?.period ? `${sub.name} · ${span(form?.period || picking.period)}` : sub.name}
      onClose={form || picking ? back : onClose} width={720} noBackdropClose stickyHead tint
      footer={form ? (
        <div className="fk-foot">
          <span className="info">{num(form.amount) > 0 && <>In the books: <b>MVR {two(mvrOf(form))}</b></>}</span>
          <button className="ghost" onClick={back}>Back</button>
          <button onClick={save} disabled={busy || uploading}>{busy ? 'Saving…' : uploading ? 'Adding invoice…' : 'Save payment'}</button>
        </div>
      ) : picking ? (
        <div className="fk-foot">
          <span className="info">{ticked.size ? <><b>{ticked.size}</b> chosen, MVR {two(free.filter(c => ticked.has(c.id)).reduce((t, c) => t + num(c.amount), 0))}</> : 'Tick the ones that paid for it'}</span>
          <button className="ghost" onClick={back}>Back</button>
          <button onClick={connect} disabled={busy || !ticked.size}>{busy ? 'Connecting…' : 'Connect'}</button>
        </div>
      ) : null}>
      <div className="fk">
        <FormStyles /><Styles />
        {form ? (
          <div className="fk-col">
            <Section title="Invoice from them">
              <Files list={form.slips} big onRemove={i => setForm(f => ({ ...f, slips: f.slips.filter((_, j) => j !== i) }))} />
              <label className="fk-drop" style={{ minHeight: 84, marginTop: form.slips.length ? 10 : 0 }} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); attach(e.dataTransfer.files) }}>
                <Paperclip size={20} color="#8a5600" aria-hidden="true" />
                <span style={{ fontWeight: 600 }}>{uploading ? 'Adding…' : form.slips.length ? 'Add another' : 'Add the invoice'}</span>
                <span className="fk-note">Photo, screenshot or PDF</span>
                <input type="file" accept="image/*,application/pdf" multiple disabled={uploading} onChange={e => { attach(e.target.files); e.target.value = '' }} />
              </label>
            </Section>
            <Section title="What you spent">
              <div className="fk-grid">
                <div><div style={{ fontSize: 13, fontWeight: 500, color: '#4a443b', marginBottom: 5 }}>Currency</div>
                  <Segmented fill label="Currency" value={form.currency} onChange={v => setForm(f => ({ ...f, currency: v, mvr: '' }))} options={[['MVR', 'MVR'], ['USD', 'USD']]} /></div>
                <div className={tried && !(num(form.amount) > 0) ? 'bad' : ''}><Input label={`Amount in ${form.currency}`} type="number" inputMode="decimal" min="0" step="0.01" value={form.amount} onChange={e => set('amount', e.target.value)} placeholder="0.00" /></div>
                {form.currency === 'USD' && <Input label="MVR that left the bank" type="number" inputMode="decimal" min="0" step="0.01" value={form.mvr} onChange={e => set('mvr', e.target.value)} placeholder={two(num(form.amount) * startRate)} />}
                <div className={tried && !form.expense_date ? 'bad' : ''}><Input label="Date paid" type="date" value={form.expense_date} onChange={e => set('expense_date', e.target.value)} /></div>
                <div><div style={{ fontSize: 13, fontWeight: 500, color: '#4a443b', marginBottom: 5 }}>Paid from</div>
                  <Segmented fill label="Paid from" value={form.paid_from} onChange={v => set('paid_from', v)} options={[['bank', 'Bank', Landmark], ['cash', 'Cash', Wallet]]} /></div>
                <Input label="Reference" value={form.reference} onChange={e => set('reference', e.target.value)} placeholder="Invoice or bank number" maxLength={120} />
              </div>
              {form.currency === 'USD' && <div className="fk-note" style={{ marginTop: 10 }}>Use the MVR on your bank statement if you have it. Left empty, your rate of {two(startRate)} is used.</div>}
            </Section>
          </div>
        ) : picking ? (
          <Section title={q ? 'Found in all costs' : 'Software costs not connected yet'}>
            <Input label="Search all costs" value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, amount or reference" />
            {!picking.period && <div className="fk-note" style={{ marginTop: 10 }}>Each one goes to the period it was paid in. Only the connection is saved; the cost itself doesn’t change.</div>}
            <div style={{ marginTop: 10 }}>
              {choices.slice(0, 100).map(c => (
                <label key={c.id} className="sp-pick">
                  <input type="checkbox" checked={ticked.has(c.id)} onChange={() => tick(c.id)} />
                  <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{c.description}<span className="fk-note" style={{ display: 'block' }}>{nice(c.expense_date)}{c.category !== 'Software' && ` · ${c.category}`}</span></span>
                  <b style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>MVR {two(c.amount)}</b>
                </label>
              ))}
              {!choices.length && <div className="fk-note" style={{ padding: '18px 0', textAlign: 'center' }}>{q ? 'Nothing found.' : 'No Software costs left to connect. Search to look in the other categories.'}</div>}
              {choices.length > 100 && <div className="fk-note" style={{ paddingTop: 10 }}>Showing the newest 100. Search to find older ones.</div>}
            </div>
          </Section>
        ) : (
          <div className="fk-col">
            <Section title={`MVR ${two(total)} spent so far`} action={<button type="button" className="fk-btn" onClick={() => openPick(null)}><Link2 size={15} /> Connect costs</button>}>
              <div className="fk-note">{mine.length} payment{mine.length === 1 ? '' : 's'}{unpaid > 0 && ` · ${unpaid} ${sub.months === 1 ? 'month' : sub.months === 12 ? 'year' : 'period'}${unpaid === 1 ? '' : 's'} without one`}. They are the same costs you see in Cost Management.</div>
            </Section>
            <Section title={sub.months === 1 ? 'Month by month' : sub.months === 12 ? 'Year by year' : `Every ${sub.months} months`}>
              {shown.map(p => {
                const paid = inPeriod(p)
                return (
                  <div key={p.from} className="sp-row" data-period={p.from}>
                    <div className="sp-head">
                      <b>{span(p)}</b>
                      {!paid.length && <span className="fk-note">{p.from > today ? 'Not started' : 'No payment yet'}</span>}
                      <button type="button" className="fk-btn" onClick={() => openAdd(p)}><Plus size={15} /> {paid.length ? 'Add another' : 'Add payment'}</button>
                      {!paid.length && <button type="button" className="fk-btn" onClick={() => openPick(p)}><Link2 size={15} /> Connect a cost</button>}
                    </div>
                    {paid.map(Pay)}
                  </div>
                )
              })}
              {periods.length > shown.length && <button type="button" className="fk-btn" style={{ marginTop: 10 }} onClick={() => setAll(true)}>Show all {periods.length}</button>}
            </Section>
            {loose.length > 0 && <Section title="Outside these dates"><div className="fk-note">Paid before the start date, or after it ended.</div>{loose.map(Pay)}</Section>}
          </div>
        )}
      </div>
    </Modal>
  )
}

// Every payment for every subscription, and the Software costs still belonging to none
export function AllPayments({ subs, costs, toast, onClose, onChanged, onOpen }) {
  const [busy, setBusy] = useState('')
  const [shown, setShown] = useState(100)
  const byDate = (a, b) => day(b.expense_date).localeCompare(day(a.expense_date))
  const paid = costs.filter(c => c.subscription_id).sort(byDate)
  const free = costs.filter(c => !c.subscription_id && c.category === 'Software').sort(byDate)
  const nameOf = id => subs.find(s => s.id === id)?.name || 'Subscription'
  const months = []
  for (const c of paid.slice(0, shown)) {
    const m = day(c.expense_date).slice(0, 7)
    if (months[months.length - 1]?.m !== m) months.push({ m, rows: [], total: paid.filter(x => day(x.expense_date).slice(0, 7) === m).reduce((t, x) => t + num(x.amount), 0) })
    months[months.length - 1].rows.push(c)
  }

  async function connect(c, id) {
    const s = subs.find(x => x.id === id)
    if (!s) return
    setBusy(c.id)
    const { error } = await supabase.from('expenses').update({ subscription_id: id, subscription_period: periodPaidOn(periodsOf(s), day(c.expense_date))?.from || null }).eq('id', c.id)
    setBusy('')
    if (error) { toast.error('Not connected: ' + error.message); return }
    logAudit('update', 'subscription', `${s.name} — 1 cost connected`)
    toast.success(`Connected to ${s.name}`); onChanged()
  }

  return (
    <Modal title="All payments" subtitle={`MVR ${two(paid.reduce((t, c) => t + num(c.amount), 0))} in ${paid.length} payment${paid.length === 1 ? '' : 's'}`} onClose={onClose} width={720} stickyHead tint>
      <div className="fk">
        <FormStyles /><Styles />
        <div className="fk-col">
          {free.length > 0 && (
            <Section title={`Not connected yet (${free.length})`}>
              <div className="fk-note" style={{ marginBottom: 6 }}>Software costs in Cost Management. Choose which subscription each one paid for.</div>
              {free.slice(0, 100).map(c => (
                <div key={c.id} className="sp-pay">
                  <div className="main">{c.description}<div className="fk-note">{nice(c.expense_date)} · MVR {two(c.amount)}</div></div>
                  <select aria-label={`Subscription for ${c.description}`} value="" disabled={busy === c.id} onChange={e => connect(c, e.target.value)} style={{ flex: '1 1 170px', width: 'auto', minWidth: 0 }}>
                    <option value="">Connect to…</option>
                    {subs.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
              ))}
            </Section>
          )}
          {months.map(g => (
            <Section key={g.m} title={new Date(g.m + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })} action={<b style={{ fontWeight: 600 }}>MVR {two(g.total)}</b>}>
              {g.rows.map(c => (
                <div key={c.id} className="sp-pay">
                  <div className="main"><span className="amt">{nameOf(c.subscription_id)}</span><div className="fk-note">{nice(c.expense_date)} · {c.paid_from === 'cash' ? 'Cash' : 'Bank'}{slipsOf(c).length ? '' : ' · no invoice yet'}</div></div>
                  <Files list={slipsOf(c)} />
                  <span className="amt">MVR {two(c.amount)}</span>
                  <button type="button" className="fk-btn" onClick={() => onOpen(c.subscription_id)}>Open</button>
                </div>
              ))}
            </Section>
          ))}
          {!paid.length && <Section><div className="fk-note" style={{ textAlign: 'center', padding: '14px 0' }}>No payments yet. Open a subscription’s Payments to add one.</div></Section>}
          {paid.length > shown && <button type="button" className="fk-btn" style={{ alignSelf: 'center' }} onClick={() => setShown(n => n + 100)}>Show more</button>}
        </div>
      </div>
    </Modal>
  )
}
