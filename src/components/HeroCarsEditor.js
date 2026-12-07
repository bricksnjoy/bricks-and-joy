import React, { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { uploadImage } from '../lib/uploadImage'
import { makeCutout } from '../lib/cutout'
import { ArrowUp, ArrowDown, Trash2, Plus, Upload, FlipHorizontal } from 'lucide-react'

// Back office → Website → Homepage cars. Each car is a real photo and the LEGO
// version; the shop's hero sweeps a line across turning one into the other.
const BGS = [
  { v: 'track', label: 'Race track' },
  { v: 'garage', label: 'Red-lit garage' },
]
const field = { padding: '8px 10px', border: '1px solid #e0e0e0', borderRadius: 9, fontSize: 13, fontFamily: 'inherit', background: '#fff', outline: 'none' }
const small = { display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 10px', border: '1px solid #e0e0e0', borderRadius: 8, background: '#fff', cursor: 'pointer', fontSize: 12, fontWeight: 600, color: '#555', fontFamily: 'inherit' }

function Pic({ label, src, flip, busy, onPick, onFlip }) {
  const input = useRef(null)
  return (
    <div style={{ flex: 1, minWidth: 200 }}>
      <div style={{ fontSize: 11, color: '#999', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 5 }}>{label}</div>
      <div onClick={() => input.current?.click()}
        style={{ height: 110, borderRadius: 10, background: 'radial-gradient(ellipse at 50% 0%, #4a1015, #0b0709 70%)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', overflow: 'hidden', padding: 8 }}>
        {busy ? <span style={{ color: '#ccc', fontSize: 12 }}>Cutting out…</span>
          : src ? <img src={src} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', transform: flip ? 'scaleX(-1)' : undefined }} />
          : <span style={{ color: '#aaa', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}><Upload size={14} /> Upload</span>}
      </div>
      <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
        <button type="button" style={small} onClick={() => input.current?.click()}><Upload size={12} /> {src ? 'Replace' : 'Upload'}</button>
        {src && <button type="button" style={{ ...small, ...(flip ? { borderColor: '#FFA500', color: '#b8740a' } : {}) }} onClick={onFlip}><FlipHorizontal size={12} /> Flip</button>}
      </div>
      <input ref={input} type="file" accept="image/*" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onPick(f) }} />
    </div>
  )
}

// Lay the real car over the LEGO one, half see-through, and nudge it until the
// wheels sit on top of each other — the hover reveal swaps one for the other in
// place, so anything off shows as the car jumping.
function LineUp({ car, onFit }) {
  const fit = { s: 1, x: 0, y: 0, ...(car.fit || {}) }
  const set = (k, v) => onFit({ ...fit, [k]: v })
  const row = (label, k, min, max, step) => (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#777' }}>
      <span style={{ width: 54 }}>{label}</span>
      <input type="range" min={min} max={max} step={step} value={fit[k]} onChange={e => set(k, parseFloat(e.target.value))} style={{ flex: 1 }} />
      <span style={{ width: 42, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{k === 's' ? `${Math.round(fit[k] * 100)}%` : `${(fit[k] * 100).toFixed(1)}`}</span>
    </label>
  )
  const img = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', objectPosition: 'center bottom' }
  return (
    <div style={{ marginTop: 12, display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
      <div style={{ position: 'relative', flex: '1 1 320px', aspectRatio: '2400 / 640', borderRadius: 10, background: 'radial-gradient(ellipse at 50% 0%, #3a0f14, #0b0709 70%)', overflow: 'hidden' }}>
        <img src={car.lego} alt="" style={{ ...img, transform: car.flip_lego ? 'scaleX(-1)' : undefined }} />
        <img src={car.real} alt="" style={{ ...img, opacity: 0.5, transformOrigin: '50% 100%',
          transform: `translate(${fit.x * 100}%, ${fit.y * 100}%) scale(${fit.s})${car.flip_real ? ' scaleX(-1)' : ''}` }} />
      </div>
      <div style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ fontSize: 11, color: '#999', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px' }}>Line the real car up with the LEGO one</div>
        {row('Size', 's', 0.6, 1.4, 0.005)}
        {row('Left/right', 'x', -0.25, 0.25, 0.002)}
        {row('Up/down', 'y', -0.25, 0.25, 0.002)}
        <button type="button" style={{ ...small, alignSelf: 'flex-start' }} onClick={() => onFit({ s: 1, x: 0, y: 0 })}>Reset</button>
      </div>
    </div>
  )
}

export default function HeroCarsEditor({ cars, onChange, toast }) {
  const list = Array.isArray(cars) ? cars : []
  const [products, setProducts] = useState([])
  const [busy, setBusy] = useState('')            // `${i}:real` while a picture is processed
  const bgInput = useRef({})

  useEffect(() => {
    supabase.from('products').select('id, name').order('name').then(({ data }) => setProducts(data || []))
  }, [])

  const set = (i, patch) => onChange(list.map((c, j) => (j === i ? { ...c, ...patch } : c)))
  const move = (i, d) => { const n = [...list]; const [c] = n.splice(i, 1); n.splice(i + d, 0, c); onChange(n) }

  async function pick(i, which, file) {
    setBusy(`${i}:${which}`)
    try {
      const { blob, cut } = await makeCutout(file)
      if (!cut) toast?.info?.("Couldn't remove that background — it isn't plain. A cutout (transparent PNG) looks best on the dark hero.")
      const r = await uploadImage(blob, { prefix: 'hero', keepAlpha: true })
      if (!r.url) throw new Error('upload failed')
      set(i, { [which]: r.url })
    } catch (e) {
      toast?.error?.('Could not use that picture: ' + (e.message || e))
    }
    setBusy('')
  }
  async function pickBg(i, file) {
    setBusy(`${i}:bg`)
    const r = await uploadImage(file, { prefix: 'hero-bg', preset: { maxDim: 2000, quality: 0.8 } })
    setBusy('')
    if (r.url) set(i, { bg: r.url }); else toast?.error?.('Could not upload the background')
  }

  return (
    <div>
      <div style={{ fontSize: 12.5, color: '#8a8278', marginBottom: 12, lineHeight: 1.5 }}>
        The homepage shows each real car, then a line sweeps across and turns it into the LEGO version, then the next car.
        Upload a side-on photo of each, facing the same way (use <b>Flip</b> if not). Plain white backgrounds are removed for you.
      </div>
      {list.map((c, i) => (
        <div key={i} style={{ border: '1px solid #eee', borderRadius: 14, padding: 14, marginBottom: 12, background: '#fcfbf9' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, fontWeight: 800, color: '#b8740a', width: 22 }}>{i + 1}</span>
            <input value={c.name || ''} onChange={e => set(i, { name: e.target.value })} placeholder="Car name, e.g. Ferrari Daytona SP3" style={{ ...field, flex: 1, minWidth: 200 }} />
            <button type="button" style={small} disabled={i === 0} onClick={() => move(i, -1)} title="Earlier"><ArrowUp size={12} /></button>
            <button type="button" style={small} disabled={i === list.length - 1} onClick={() => move(i, 1)} title="Later"><ArrowDown size={12} /></button>
            <button type="button" style={{ ...small, color: '#E24B4A' }} onClick={() => { if (window.confirm(`Remove ${c.name || 'this car'} from the homepage?`)) onChange(list.filter((_, j) => j !== i)) }}><Trash2 size={12} /></button>
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <Pic label="Real car" src={c.real} flip={c.flip_real} busy={busy === `${i}:real`} onPick={f => pick(i, 'real', f)} onFlip={() => set(i, { flip_real: !c.flip_real })} />
            <Pic label="LEGO version" src={c.lego} flip={c.flip_lego} busy={busy === `${i}:lego`} onPick={f => pick(i, 'lego', f)} onFlip={() => set(i, { flip_lego: !c.flip_lego })} />
          </div>
          {c.real && c.lego && <LineUp car={c} onFit={fit => set(i, { fit })} />}
          <div style={{ display: 'flex', gap: 10, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <label style={{ fontSize: 12, color: '#777' }}>Background</label>
            <select value={BGS.some(b => b.v === c.bg) ? c.bg : 'custom'} style={field}
              onChange={e => { if (e.target.value === 'custom') bgInput.current[i]?.click(); else set(i, { bg: e.target.value }) }}>
              {BGS.map(b => <option key={b.v} value={b.v}>{b.label}</option>)}
              <option value="custom">{BGS.some(b => b.v === c.bg) ? 'Upload my own…' : 'My own picture'}</option>
            </select>
            {busy === `${i}:bg` && <span style={{ fontSize: 12, color: '#999' }}>Uploading…</span>}
            <input ref={el => { bgInput.current[i] = el }} type="file" accept="image/*" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) pickBg(i, f) }} />
            <label style={{ fontSize: 12, color: '#777', marginLeft: 8 }}>Links to</label>
            <select value={c.product_id || ''} onChange={e => set(i, { product_id: e.target.value })} style={{ ...field, maxWidth: 280 }}>
              <option value="">No product (just for show)</option>
              {products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
        </div>
      ))}
      <button type="button" style={{ ...small, color: '#b8740a', fontWeight: 700 }}
        onClick={() => onChange([...list, { name: '', real: '', lego: '', bg: 'track', product_id: '' }])}>
        <Plus size={13} /> Add a car
      </button>
      <div style={{ fontSize: 11.5, color: '#b8ab97', marginTop: 8 }}>A car only shows once it has both pictures. Remember to press Save.</div>
    </div>
  )
}
