import React, { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Card, Button } from './UI'
import { ShieldAlert, Check } from 'lucide-react'

// Somebody guessing at a back office password (server/lib/loginAlerts.js).
// Shown only while there is something nobody has dealt with yet.
const when = ts => new Date(ts).toLocaleString('en', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

export default function LoginAlerts({ toast }) {
  const [rows, setRows] = useState([])
  async function load() {
    const { data } = await supabase.from('login_alerts').select('*').eq('acknowledged', false).order('last_seen', { ascending: false }).limit(50)
    setRows(data || [])
  }
  useEffect(() => { load() }, [])
  async function seen(id) {
    const { error } = await supabase.from('login_alerts').update({ acknowledged: true }).eq('id', id)
    if (error) return toast.error('Could not save: ' + error.message)
    load()
  }
  if (!rows.length) return null
  return (
    <Card style={{ marginBottom: 18, border: '1px solid #f8d7d2', background: '#FFF9F8' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15, color: '#c0392b', marginBottom: 4 }}><ShieldAlert size={17} /> Someone was guessing passwords</div>
      <div style={{ fontSize: 12.5, color: '#77706a', marginBottom: 8 }}>They were blocked for 15 minutes each time. It may just be one of you mistyping.</div>
      {rows.map(r => (
        <div key={r.id} style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', padding: '11px 0', borderTop: '1px solid #f8e4e0' }}>
          <div style={{ flex: '1 1 240px', minWidth: 0, fontSize: 12.5, color: '#667', lineHeight: 1.6 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: '#0d1b2a', overflowWrap: 'anywhere' }}>{r.email || 'Many different accounts'}</div>
            <div>{r.email ? `${r.tries} wrong or blocked tries` : `Blocked ${r.tries} time${r.tries === 1 ? '' : 's'} after 20 sign-in tries`} · last {when(r.last_seen)}</div>
            <div style={{ overflowWrap: 'anywhere' }}>From internet address {r.ip}</div>
            {r.got_in && <div style={{ color: '#c0392b', fontWeight: 700 }}>Then signed in from the same place, {when(r.got_in)}. If that wasn’t you, make a new password for this login now.</div>}
          </div>
          <Button variant="ghost" size="sm" onClick={() => seen(r.id)}><Check size={13} /> {r.got_in ? 'It was us' : 'Mark as seen'}</Button>
        </div>
      ))}
    </Card>
  )
}
