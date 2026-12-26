// Sale rules: a discount for every toy that fits a condition, between two dates.
// "15% off every toy from MVR 1,500, 1 to 7 January."
//
// Saving a rule only stores the rule. The database works the price out whenever
// the shop or checkout asks (sale_price_now in db/schema.sql), so the sale starts
// and ends by itself and the toys' own prices are never touched. What is shown
// here follows the same sums: the lower of the rule's price and the toy's own
// sale price, and of several rules the biggest %.
//
// For a hand-picked list of toys with its own page, use Campaigns instead.

import React, { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Button, Input, Select, Card, Badge } from './UI'
import { Plus, Trash2, ExternalLink } from 'lucide-react'

const num = v => { const n = parseFloat(v); return isFinite(n) ? n : 0 }
const blank = v => v === '' || v == null
const mvr = n => `MVR ${num(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`
const dmy = d => String(d).slice(0, 10).split('-').reverse().join('/')
// The shop's day, wherever this browser is
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Indian/Maldives' })
const EMPTY = { name: '', percent: '', min_price: '', max_price: '', category: '', starts_on: '', ends_on: '' }

const fits = (r, p) => num(p.sell_price) > 0
  && (blank(r.min_price) || num(p.sell_price) >= num(r.min_price))
  && (blank(r.max_price) || num(p.sell_price) <= num(r.max_price))
  && (!r.category || r.category === p.category)
const rulePrice = (r, p) => Math.round(num(p.sell_price) * (1 - num(r.percent) / 100) * 100) / 100

const condition = r => {
  const what = r.category ? `${r.category} toys` : 'every toy'
  if (!blank(r.min_price) && !blank(r.max_price)) return `${what} from ${mvr(r.min_price)} to ${mvr(r.max_price)}`
  if (!blank(r.min_price)) return `${what} of ${mvr(r.min_price)} and above`
  if (!blank(r.max_price)) return `${what} of ${mvr(r.max_price)} and below`
  return what
}
const stateOf = r => (!r.active ? ['Off', 'red'] : r.ends_on < today() ? ['Ended', 'gray'] : r.starts_on > today() ? ['Not started', 'amber'] : ['On now', 'green'])

export default function SaleRules({ toast, origin = '' }) {
  const [rules, setRules] = useState([])
  const [products, setProducts] = useState([])
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const [open, setOpen] = useState(null)   // the rule whose toys are listed

  async function load() {
    const { data, error } = await supabase.from('sale_rules').select('*').order('starts_on', { ascending: false })
    if (error) toast.error('Could not load the sale rules: ' + error.message)
    setRules((data || []).map(r => ({ ...r, starts_on: r.starts_on.slice(0, 10), ends_on: r.ends_on.slice(0, 10) })))
  }
  useEffect(() => {
    load()
    supabase.from('products').select('id, name, category, sell_price, sale_price, cost_price, stock_qty, photo_url, discontinued').order('sell_price', { ascending: false })
      .then(({ data }) => setProducts((data || []).filter(p => !p.discontinued)))
  }, []) // eslint-disable-line
  const cats = useMemo(() => Array.from(new Set(products.map(p => p.category).filter(Boolean))).sort(), [products])

  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }))
  const pctOk = num(form.percent) > 0 && num(form.percent) < 100

  async function save() {
    if (!pctOk) return toast.error('Enter a % off between 1 and 99')
    if (!form.starts_on || !form.ends_on) return toast.error('Pick the first and the last day')
    if (form.starts_on > form.ends_on) return toast.error('The first day is after the last day')
    if (!blank(form.min_price) && !blank(form.max_price) && num(form.min_price) > num(form.max_price)) return toast.error('“Priced from” is more than “Priced up to”')
    const row = {
      name: form.name.trim() || `${num(form.percent)}% off`, percent: num(form.percent),
      min_price: blank(form.min_price) ? null : num(form.min_price), max_price: blank(form.max_price) ? null : num(form.max_price),
      category: form.category || null, starts_on: form.starts_on, ends_on: form.ends_on,
    }
    setSaving(true)
    const { error } = form.id
      ? await supabase.from('sale_rules').update(row).eq('id', form.id)
      : await supabase.from('sale_rules').insert({ ...row, active: true })
    setSaving(false)
    if (error) return toast.error('Failed to save: ' + error.message)
    toast.success(form.active === false ? 'Saved. This rule is still turned off'
      : row.ends_on < today() ? 'Saved. Its last day has already passed'
        : row.starts_on > today() ? `Saved. It starts by itself on ${dmy(row.starts_on)}` : 'Saved. The sale is on in the shop now')
    setForm(EMPTY); load()
  }
  function edit(r) {
    setForm({ ...r, percent: String(num(r.percent)), min_price: r.min_price ?? '', max_price: r.max_price ?? '', category: r.category || '' })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  async function toggle(r) {
    const { error } = await supabase.from('sale_rules').update({ active: !r.active }).eq('id', r.id)
    if (error) toast.error(error.message)
    load()
  }
  async function remove(r) {
    if (!window.confirm(`Delete “${r.name}”?${stateOf(r)[0] === 'On now' ? ' Its toys go back to their normal prices straight away.' : ''}`)) return
    const { error } = await supabase.from('sale_rules').delete().eq('id', r.id)
    if (error) toast.error(error.message)
    if (form.id === r.id) setForm(EMPTY)
    load()
  }

  return (
    <>
      <Card style={{ marginBottom: 16 }}>
        <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 4px' }}>{form.id ? `Edit “${form.name}”` : 'Create a sale rule'}</h3>
        <p style={{ fontSize: 12.5, color: '#888', margin: '0 0 14px' }}>Every toy that fits gets the discount, from the start of the first day to the end of the last day. It starts and ends by itself, and your normal prices don’t change.</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, alignItems: 'end' }}>
          <Input label="Name (only you see it)" value={form.name} onChange={set('name')} placeholder="New Year sale" />
          <Input label="% off" type="number" min="1" max="99" value={form.percent} onChange={set('percent')} placeholder="15" />
          <Input label="Priced from (MVR)" type="number" min="0" value={form.min_price} onChange={set('min_price')} placeholder="Any price" />
          <Input label="Priced up to (MVR)" type="number" min="0" value={form.max_price} onChange={set('max_price')} placeholder="Any price" />
          <Select label="Category" value={form.category} onChange={set('category')} options={[{ value: '', label: 'All toys' }, ...cats]} />
          <Input label="First day" type="date" value={form.starts_on} onChange={set('starts_on')} />
          <Input label="Last day" type="date" value={form.ends_on} onChange={set('ends_on')} />
        </div>
        {pctOk && (
          <div style={{ marginTop: 14 }}>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>{num(form.percent)}% off {condition(form)}</div>
            <Toys rule={form} products={products} />
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : form.id ? 'Save' : <><Plus size={14} /> Add rule</>}</Button>
          {form.id && <Button variant="ghost" onClick={() => setForm(EMPTY)}>Cancel</Button>}
        </div>
      </Card>

      <Card>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 6 }}>
          <h3 style={{ fontSize: 14, fontWeight: 700, margin: 0 }}>Your sale rules</h3>
          <a href={`${origin}/sale?preview=on`} target="_blank" rel="noreferrer" style={{ fontSize: 12.5, color: '#b8740a', display: 'inline-flex', alignItems: 'center', gap: 4 }}><ExternalLink size={13} /> See the Sale page</a>
        </div>
        <p style={{ fontSize: 12.5, color: '#888', margin: '0 0 14px' }}>Sale discounts never add up: a toy in two sales, or with its own sale price, gets the lower price. A coupon code still comes off the sale price.</p>
        {rules.length === 0 ? <p style={{ color: '#aaa', fontSize: 13 }}>No sale rules yet.</p> : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {rules.map(r => {
              const [label, color] = stateOf(r)
              return (
                <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '11px 14px', border: '1px solid #eee', borderRadius: 11, flexWrap: 'wrap' }}>
                  <div style={{ flex: '1 1 240px', minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}><b style={{ fontSize: 13.5 }}>{r.name}</b><Badge color={color}>{label}</Badge></div>
                    <div style={{ fontSize: 13, color: '#556', marginTop: 3 }}>{num(r.percent)}% off {condition(r)} · {dmy(r.starts_on)} to {dmy(r.ends_on)}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <Button variant="ghost" size="sm" onClick={() => setOpen(open === r.id ? null : r.id)}>{products.filter(p => fits(r, p)).length} toys</Button>
                    <Button variant="ghost" size="sm" onClick={() => edit(r)}>Edit</Button>
                    <Button variant="ghost" size="sm" onClick={() => toggle(r)}>{r.active ? 'Turn off' : 'Turn on'}</Button>
                    <Button variant="danger" size="sm" title="Delete" onClick={() => remove(r)}><Trash2 size={13} /></Button>
                  </div>
                  {open === r.id && <div style={{ flexBasis: '100%' }}><Toys rule={r} products={products} /></div>}
                </div>
              )
            })}
          </div>
        )}
      </Card>
    </>
  )
}

// The toys a rule covers, with the price each would have
function Toys({ rule, products }) {
  const list = products.filter(p => fits(rule, p))
  if (!list.length) return <div style={{ fontSize: 13, color: '#b8740a' }}>No toys fit this at the moment.</div>
  const loss = list.filter(p => num(p.cost_price) > 0 && rulePrice(rule, p) < num(p.cost_price))
  return (
    <div>
      {loss.length > 0 && (
        <div style={{ marginBottom: 8, fontSize: 12.5, color: '#c0392b', background: '#fdf1ef', border: '1px solid #f5cfc9', borderRadius: 8, padding: '8px 12px' }}>
          {loss.length === 1 ? '1 toy would sell' : `${loss.length} toys would sell`} for less than cost. {loss.length === 1 ? 'It is' : 'They are'} marked below.
        </div>
      )}
      <div style={{ border: '1px solid #f0ebe3', borderRadius: 10, maxHeight: 300, overflow: 'auto' }}>
        {list.map((p, i) => {
          const price = rulePrice(rule, p), own = num(p.sale_price)
          const lower = own > 0 && own < price
          return (
            <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderTop: i ? '1px solid #f5f1ea' : 'none', fontSize: 13, flexWrap: 'wrap' }}>
              {p.photo_url ? <img src={p.photo_url} alt="" loading="lazy" style={{ width: 32, height: 32, objectFit: 'contain' }} /> : <span style={{ width: 32 }} />}
              <span style={{ flex: '1 1 140px', minWidth: 0 }}>{p.name}{num(p.stock_qty) > 0 ? '' : <span style={{ color: '#aaa' }}> · sold out</span>}</span>
              {loss.includes(p) && <Badge color="red">Below cost</Badge>}
              <span style={{ color: '#999', whiteSpace: 'nowrap' }}><s>{mvr(p.sell_price)}</s> → <b style={{ color: '#1D9E75' }}>{mvr(lower ? own : price)}</b>{lower && ' (its own sale price)'}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
