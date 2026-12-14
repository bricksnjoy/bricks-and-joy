// A stock move that failed (see src/lib/stock.js) shows here, on whatever page
// made it, and stays until someone closes it: the count in Inventory is then
// wrong and someone has to put it right by hand.

import React, { useEffect, useState } from 'react'
import { AlertTriangle, X } from 'lucide-react'
import { supabase } from '../lib/supabase'

export default function StockAlerts() {
  const [list, setList] = useState([])
  useEffect(() => {
    const on = async e => {
      const { productId, delta, message } = e.detail || {}
      let name = 'a product'
      try {
        const { data } = await supabase.from('products').select('name').eq('id', productId).maybeSingle()
        if (data?.name) name = data.name
      } catch { /* keep the generic name */ }
      setList(l => [...l, { id: Date.now() + Math.random(), name, delta, message }])
    }
    window.addEventListener('stock-failed', on)
    return () => window.removeEventListener('stock-failed', on)
  }, [])
  if (!list.length) return null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 22px 0' }}>
      {list.map(a => (
        <div key={a.id} role="alert" style={{ display: 'flex', alignItems: 'flex-start', gap: 10, background: '#fdecec', border: '1px solid #f5b5b5', color: '#8e1c1c', borderRadius: 10, padding: '10px 14px', fontSize: 13 }}>
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
          <div style={{ flex: 1 }}>
            <b>Stock NOT updated for {a.name}</b> ({a.delta > 0 ? '+' : ''}{a.delta}). The rest was saved, but the stock count in Inventory did not change — please correct it there by hand.
            <div style={{ fontSize: 11.5, opacity: 0.75, marginTop: 2 }}>Reason: {a.message}</div>
          </div>
          <button onClick={() => setList(l => l.filter(x => x.id !== a.id))} aria-label="Close" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#8e1c1c', padding: 0 }}><X size={16} /></button>
        </div>
      ))}
    </div>
  )
}
