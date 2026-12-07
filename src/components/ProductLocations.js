import React, { useState } from 'react'
import { MapPin, Plus, X, Settings2 } from 'lucide-react'
import { saveLocations } from '../lib/stockLocations'

const box = { padding: '8px 10px', border: '1px solid #e0e0e0', borderRadius: 9, fontSize: 13, fontFamily: 'inherit', color: '#0d1b2a', background: '#fff', outline: 'none' }
const link = { background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, fontWeight: 700, color: '#b8740a', display: 'inline-flex', alignItems: 'center', gap: 4, padding: 0 }

// Where this product's units are kept. `rows` is [{ place, qty }].
// `places` is the shared list; onPlaces gets the new list after an edit.
export default function ProductLocations({ rows, onChange, stock, places, onPlaces, toast }) {
  const [managing, setManaging] = useState(false)
  const [newPlace, setNewPlace] = useState('')
  const list = Array.isArray(rows) ? rows : []
  const placed = list.reduce((s, r) => s + (parseInt(r.qty) || 0), 0)
  const stockN = parseInt(stock) || 0
  // A place a product still points at stays pickable even if it was removed from the list
  const options = [...new Set([...places, ...list.map(r => r.place).filter(Boolean)])]

  const set = (i, patch) => onChange(list.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const add = () => {
    const free = places.find(p => !list.some(r => r.place === p)) || ''
    onChange([...list, { place: free, qty: Math.max(1, stockN - placed) }])
  }

  async function persist(next) {
    const { value, error } = await saveLocations(next)
    if (error) { toast?.error?.('Could not save the locations: ' + error.message); return }
    onPlaces(value)
  }
  async function addPlace() {
    const n = newPlace.trim()
    if (!n) return
    if (places.some(p => p.toLowerCase() === n.toLowerCase())) { setNewPlace(''); return }
    await persist([...places, n])
    setNewPlace('')
  }

  return (
    <div style={{ background: '#f8f9fb', border: '1px solid #eceef2', borderRadius: 12, padding: '12px 14px', marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: list.length ? 10 : 4 }}>
        <MapPin size={14} color="#FFA500" />
        <span style={{ fontSize: 12, color: '#666', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.4px' }}>Where it's kept</span>
        {list.length > 0 && (
          <span style={{ fontSize: 11.5, fontWeight: 700, color: placed === stockN ? '#1D9E75' : '#c77700' }}>
            {placed} of {stockN} placed
          </span>
        )}
        <button type="button" onClick={() => setManaging(m => !m)} style={{ ...link, marginLeft: 'auto', color: '#888' }}>
          <Settings2 size={12} /> {managing ? 'Done' : 'Edit locations'}
        </button>
      </div>

      {list.map((r, i) => (
        <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 8, alignItems: 'center' }}>
          <select value={r.place} onChange={e => set(i, { place: e.target.value })} style={{ ...box, flex: 1, minWidth: 0, cursor: 'pointer' }}>
            <option value="">Choose a place…</option>
            {options.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
          <input type="number" min="0" value={r.qty} onChange={e => set(i, { qty: e.target.value })} style={{ ...box, width: 70 }} aria-label="Quantity" />
          <button type="button" onClick={() => onChange(list.filter((_, j) => j !== i))} title="Remove"
            style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4, display: 'flex' }}><X size={14} color="#bbb" /></button>
        </div>
      ))}

      <button type="button" onClick={add} style={link}><Plus size={13} /> Add a location</button>
      {list.length > 0 && placed !== stockN && (
        <div style={{ fontSize: 11.5, color: '#a06a10', marginTop: 8 }}>
          {placed < stockN ? `${stockN - placed} not placed yet.` : `${placed - stockN} more placed than in stock — something sold?`}
        </div>
      )}

      {managing && (
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px dashed #e0e3ea' }}>
          <div style={{ fontSize: 11.5, color: '#999', marginBottom: 8 }}>The places every product can choose from</div>
          {places.map(p => (
            <div key={p} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0', fontSize: 13, color: '#333' }}>
              <MapPin size={12} color="#ccc" />
              <span style={{ flex: 1 }}>{p}</span>
              <button type="button" title="Remove from the list"
                onClick={() => { if (window.confirm(`Remove "${p}" from the list? Products already placed there keep it until you change them.`)) persist(places.filter(x => x !== p)) }}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2, display: 'flex' }}><X size={13} color="#d88" /></button>
            </div>
          ))}
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <input value={newPlace} onChange={e => setNewPlace(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addPlace() } }}
              placeholder="New place, e.g. Store room · shelf 2" style={{ ...box, flex: 1 }} />
            <button type="button" onClick={addPlace} style={{ ...box, cursor: 'pointer', fontWeight: 700, color: '#b8740a' }}>Add</button>
          </div>
        </div>
      )}
    </div>
  )
}
