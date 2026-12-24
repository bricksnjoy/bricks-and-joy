import React, { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Select } from './UI'

// Who holds each role, and who is covering it. Handing a role back, or cover
// while somebody is away, is one name to change. Admin login only.
export default function RoleHolders({ accounts, toast }) {
  const [roles, setRoles] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    supabase.roleTasks.get('holders').then(({ data }) => setRoles(data || null))
  }, [accounts])

  if (!roles) return null
  const names = accounts.filter(a => !a.is_admin)
    .map(a => ({ value: a.id, label: a.short_name || a.full_name || a.email }))

  async function save(r, change) {
    const next = { holder: r.holder?.id || null, cover: r.cover?.id || null, ...change }
    setBusy(true)
    const { data, error } = await supabase.roleTasks.setHolder(r.role, next)
    setBusy(false)
    if (error) return toast.error(error.message)
    setRoles(data)
    toast.success(`${r.label} saved`)
  }

  return (
    <div style={{ borderTop: '1px solid #f5f1ea', paddingTop: 14, marginTop: 4 }}>
      <div style={{ fontWeight: 700, fontSize: 14, color: '#0d1b2a' }}>Roles and covering</div>
      <div style={{ fontSize: 12.5, color: '#77706a', margin: '2px 0 12px', lineHeight: 1.5 }}>
        The person covering gets the role’s tasks in My tasks and can tick them. Set it back to “Nobody” when they stop.
      </div>
      {roles.map(r => (
        <div key={r.role} style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 12 }}>
          <div style={{ width: 44, fontWeight: 700, fontSize: 14, color: '#0d1b2a', paddingBottom: 11 }}>{r.label}</div>
          <Select label="Held by" aria-label={`${r.label} held by`} style={{ flex: '1 1 150px' }} disabled={busy} value={r.holder?.id || ''}
            onChange={e => save(r, { holder: e.target.value || null })} options={[{ value: '', label: 'Nobody' }, ...names]} />
          <Select label="Covered by" aria-label={`${r.label} covered by`} style={{ flex: '1 1 150px' }} disabled={busy} value={r.cover?.id || ''}
            onChange={e => save(r, { cover: e.target.value || null })} options={[{ value: '', label: 'Nobody' }, ...names.filter(n => n.value !== r.holder?.id)]} />
        </div>
      ))}
    </div>
  )
}
