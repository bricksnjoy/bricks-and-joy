// Campaigns (kept as "sales" in the settings): a named list of toys, with a
// discount or without one. Each toy takes the campaign's own "% off" unless it
// is given one of its own, so one campaign can be 10% off most sets and 25% off
// a few — or 0% for a plain collection such as "Eid gifts". A campaign that is
// on gets its own tab and homepage section (ordered under Shop sections).
//
// Starting a sale writes each toy's sale price into the products table, which
// is what the shop shows and what checkout charges. Ending it clears them.
// The list itself is kept in site_settings.sales, so the home banner can link
// to a page of just that sale's toys (/products?sale=<id>).

import React, { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Button, Input } from './UI'
import { Plus, Trash2, Play, Square, X, ExternalLink } from 'lucide-react'

const num = v => { const n = parseFloat(v); return isFinite(n) ? n : 0 }
const priceAt = (sell, pct) => Math.round(num(sell) * (1 - pct / 100) * 100) / 100
const newId = () => 'sale-' + Math.random().toString(36).slice(2, 8)

export const saleLink = s => `/products?sale=${encodeURIComponent(s.id)}`

export default function SalesEditor({ sales = [], onChange, onSave, toast }) {
  const [products, setProducts] = useState([])
  const [busy, setBusy] = useState('')

  useEffect(() => {
    supabase.from('products').select('id, name, category, sell_price, sale_price, photo_url, discontinued')
      .order('name', { ascending: true })
      .then(({ data }) => setProducts((data || []).filter(p => !p.discontinued)))
  }, [])
  const byId = useMemo(() => Object.fromEntries(products.map(p => [String(p.id), p])), [products])
  const cats = useMemo(() => Array.from(new Set(products.map(p => p.category).filter(Boolean))).sort(), [products])

  const put = (i, patch) => onChange(sales.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const add = () => onChange([...sales, { id: newId(), name: 'New campaign', percent: 10, items: {}, live: false }])

  // The % a toy actually gets: its own, else the sale's
  const pctFor = (s, id) => {
    const own = s.items?.[id]
    return own === '' || own == null ? num(s.percent) : num(own)
  }

  async function writePrices(s, on) {
    const ids = Object.keys(s.items || {})
    let failed = 0
    for (const id of ids) {
      const p = byId[id]; if (!p) continue
      const pct = pctFor(s, id)
      // No discount: leave the price alone (another campaign may have set it)
      if (!(pct > 0 && pct < 100)) continue
      const sale_price = on && pct > 0 && pct < 100 && num(p.sell_price) > 0 ? priceAt(p.sell_price, pct) : null
      const { error } = await supabase.from('products').update({ sale_price }).eq('id', id)
      if (error) failed++
      else p.sale_price = sale_price
    }
    setProducts(ps => [...ps])
    return failed
  }

  async function start(i) {
    const s = sales[i]
    if (!Object.keys(s.items || {}).length) { toast?.error('Add some toys to the campaign first'); return }
    setBusy(s.id)
    const failed = await writePrices(s, true)
    const next = sales.map((x, j) => (j === i ? { ...x, live: true } : x))
    onChange(next); await onSave(next, true)
    setBusy('')
    if (failed) toast?.error(`${failed} toy${failed === 1 ? '' : 's'} could not be updated`)
    else toast?.success(`“${s.name}” is on — it is in the shop now`)
  }
  async function stop(i, then) {
    const s = sales[i]
    setBusy(s.id)
    const failed = await writePrices(s, false)
    const next = then ? then(sales) : sales.map((x, j) => (j === i ? { ...x, live: false } : x))
    onChange(next); await onSave(next, true)
    setBusy('')
    if (failed) toast?.error(`${failed} toy${failed === 1 ? '' : 's'} could not be updated`)
    else toast?.success(then ? 'Campaign deleted — prices back to normal' : `“${s.name}” ended — prices back to normal`)
  }
  async function remove(i) {
    const s = sales[i]
    if (!window.confirm(`Delete “${s.name}”?${s.live ? ' Its toys go back to full price.' : ''}`)) return
    const drop = list => list.filter((_, j) => j !== i)
    if (s.live) return stop(i, drop)
    const next = drop(sales); onChange(next); await onSave(next, true)
  }

  return (
    <div>
      <div style={{ fontSize: 12.5, color: '#888', marginBottom: 12 }}>
        Make a campaign, add its toys and give it a % off (0 for no discount). Any toy can have its own % instead.
        <b> Start campaign</b> puts it in the shop — its own tab and homepage section, with the prices live; <b>End campaign</b> takes it out and puts the prices back.
      </div>
      {sales.map((s, i) => (
        <SaleCard key={s.id} s={s} products={products} byId={byId} cats={cats} busy={busy === s.id}
          pctFor={id => pctFor(s, id)} put={patch => put(i, patch)}
          onStart={() => start(i)} onStop={() => stop(i)} onRemove={() => remove(i)} />
      ))}
      <Button variant="secondary" size="sm" onClick={add}><Plus size={14} /> New campaign</Button>
    </div>
  )
}

function SaleCard({ s, products, byId, cats, busy, pctFor, put, onStart, onStop, onRemove }) {
  const [find, setFind] = useState('')
  const items = s.items || {}
  const ids = Object.keys(items)
  const setItem = (id, v) => put({ items: { ...items, [id]: v } })
  const addIds = list => put({ items: { ...Object.fromEntries(list.map(id => [String(id), ''])), ...items } })
  // Out of a sale that is on: back to full price straight away
  const drop = id => {
    const n = { ...items }; delete n[id]; put({ items: n })
    if (s.live && pctFor(id) > 0) supabase.from('products').update({ sale_price: null }).eq('id', id).then(() => { if (byId[id]) byId[id].sale_price = null })
  }
  const hits = find.trim().length < 2 ? [] : products
    .filter(p => !(String(p.id) in items) && `${p.name} ${p.category || ''}`.toLowerCase().includes(find.trim().toLowerCase()))
    .slice(0, 8)

  return (
    <div style={{ border: `1px solid ${s.live ? '#9be3c8' : '#f0ebe3'}`, background: s.live ? '#f4fcf8' : '#fff', borderRadius: 12, padding: 14, marginBottom: 12 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <Input label="Campaign name" value={s.name || ''} onChange={e => put({ name: e.target.value })} style={{ flex: '1 1 200px' }} />
        <Input label="% off (all toys)" type="number" min="0" max="99" value={s.percent ?? ''} onChange={e => put({ percent: e.target.value })} style={{ width: 130 }} />
        <span style={{ fontSize: 12, fontWeight: 700, padding: '6px 10px', borderRadius: 99, marginBottom: 6, background: s.live ? '#1D9E75' : '#eee', color: s.live ? '#fff' : '#777' }}>{s.live ? 'ON' : 'OFF'}</span>
      </div>

      <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: '1 1 240px' }}>
          <Input placeholder="Add toys — type a name" value={find} onChange={e => setFind(e.target.value)} />
          {hits.length > 0 && (
            <div style={{ position: 'absolute', zIndex: 5, left: 0, right: 0, top: '100%', marginTop: 4, background: '#fff', border: '1px solid #e0e0e0', borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,.08)', maxHeight: 280, overflow: 'auto' }}>
              {hits.map(p => (
                <button key={p.id} onClick={() => { addIds([p.id]); setFind('') }}
                  style={{ display: 'flex', gap: 10, alignItems: 'center', width: '100%', padding: '8px 10px', border: 'none', background: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', fontSize: 13 }}>
                  {p.photo_url ? <img src={p.photo_url} alt="" style={{ width: 32, height: 32, objectFit: 'contain' }} /> : <span style={{ width: 32 }} />}
                  <span style={{ flex: 1 }}>{p.name}</span><span style={{ color: '#999', fontSize: 12 }}>{p.category}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <select value="" onChange={e => { const c = e.target.value; if (c) addIds(products.filter(p => p.category === c).map(p => p.id)) }}
          style={{ padding: '10px 12px', border: '1px solid #e0e0e0', borderRadius: 9, fontSize: 13, fontFamily: 'inherit', background: '#fff' }}>
          <option value="">Add a whole collection…</option>
          {cats.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      {ids.length > 0 && (
        <div style={{ marginTop: 10, border: '1px solid #f0ebe3', borderRadius: 10, overflow: 'hidden' }}>
          {ids.map(id => {
            const p = byId[id]
            const pct = pctFor(id)
            return (
              <div key={id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderTop: '1px solid #f5f1ea', fontSize: 13 }}>
                {p?.photo_url ? <img src={p.photo_url} alt="" style={{ width: 34, height: 34, objectFit: 'contain' }} /> : <span style={{ width: 34 }} />}
                <span style={{ flex: 1, minWidth: 0 }}>{p ? p.name : <i style={{ color: '#aaa' }}>No longer in stock list</i>}</span>
                {p && (pct > 0 && pct < 100 ? <span style={{ color: '#999', whiteSpace: 'nowrap' }}>
                  <s>MVR {num(p.sell_price).toFixed(2)}</s> → <b style={{ color: '#1D9E75' }}>MVR {priceAt(p.sell_price, pct).toFixed(2)}</b>
                </span> : <span style={{ color: '#999', whiteSpace: 'nowrap' }}>MVR {num(p.sell_price).toFixed(2)} · no discount</span>)}
                <input type="number" min="0" max="99" value={items[id] ?? ''} placeholder={String(num(s.percent))} title="This toy's own % off — blank uses the campaign's"
                  onChange={e => setItem(id, e.target.value)}
                  style={{ width: 64, padding: '6px 8px', border: '1px solid #e0e0e0', borderRadius: 8, fontSize: 13, fontFamily: 'inherit' }} />
                <span style={{ color: '#999' }}>%</span>
                <button onClick={() => drop(id)} title="Take out of the campaign" style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#bbb', padding: 4 }}><X size={15} /></button>
              </div>
            )
          })}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <Button size="sm" onClick={onStart} disabled={busy}><Play size={13} /> {s.live ? 'Update campaign' : 'Start campaign'}</Button>
        {s.live && <Button size="sm" variant="secondary" onClick={onStop} disabled={busy}><Square size={13} /> End campaign</Button>}
        <a href={saleLink(s) + '&preview=on'} target="_blank" rel="noreferrer" style={{ fontSize: 12.5, color: '#b8740a', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <ExternalLink size={13} /> See the campaign page
        </a>
        <span style={{ fontSize: 12, color: '#999' }}>{ids.length} toy{ids.length === 1 ? '' : 's'}{s.live ? ' · changes to toys or % need “Update campaign”' : ''}</span>
        <button onClick={onRemove} disabled={busy} style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: '#c0392b', fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: 'inherit' }}>
          <Trash2 size={13} /> Delete campaign
        </button>
      </div>
    </div>
  )
}
