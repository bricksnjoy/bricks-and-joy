import React, { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Card, Button, Input, Modal } from './UI'
import { KeyRound, Eye, Pencil, UserX, Copy } from 'lucide-react'

// Who can sign in to the back office (server/routes/staff.js). The Admin login
// sees everybody and looks after their passwords; anyone else sees only
// themselves and can change their own password.

const when = ts => ts ? new Date(ts).toLocaleString('en', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'never'

export default function StaffAccounts({ toast }) {
  const [info, setInfo] = useState(null)
  const [open, setOpen] = useState(null)   // { kind, account }

  async function load() {
    const { data, error } = await supabase.staff.get()
    if (error) toast.error('Could not load the logins: ' + error.message)
    else setInfo(data)
  }
  useEffect(() => { load() }, [])

  if (!info) return null
  const close = changed => { setOpen(null); if (changed) load() }

  return (
    <Card style={{ marginBottom: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        <div style={{ fontWeight: 700, fontSize: 15, color: '#0d1b2a' }}>{info.admin ? 'Who can sign in' : 'My login'}</div>
        <Button variant="ghost" size="sm" onClick={() => setOpen({ kind: 'mine' })}><KeyRound size={13} /> Change my password</Button>
      </div>

      {info.waiting && (
        <div style={{ background: '#FFF8E7', border: '1px solid #FAEEDA', borderRadius: 10, padding: '12px 14px', marginBottom: 12, fontSize: 13, color: '#6b4a12', display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span style={{ flex: '1 1 240px' }}><b>{info.waiting}</b> has no password yet. Choose one, then sign in with it to see everyone’s passwords.</span>
          <Button size="sm" onClick={() => setOpen({ kind: 'first' })}>Choose Admin password</Button>
        </div>
      )}

      {info.accounts.map(a => (
        <div key={a.id} style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', padding: '12px 0', borderTop: '1px solid #f5f1ea' }}>
          <div style={{ flex: '1 1 230px', minWidth: 0, fontSize: 12.5, color: '#77706a', lineHeight: 1.55 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: '#0d1b2a' }}>{a.full_name || a.short_name || 'No name yet'}</div>
            {a.title && <div>{a.title}</div>}
            <div style={{ overflowWrap: 'anywhere' }}>{a.email}</div>
            <div style={{ color: '#a9a29a' }}>Last signed in: {when(a.last_sign_in)}</div>
          </div>
          {info.admin && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <Button variant="ghost" size="sm" onClick={() => setOpen({ kind: 'name', account: a })}><Pencil size={13} /> Name</Button>
              {a.saved && <Button variant="ghost" size="sm" onClick={() => setOpen({ kind: 'show', account: a })}><Eye size={13} /> Show password</Button>}
              {a.id !== info.me && <Button variant="ghost" size="sm" onClick={() => setOpen({ kind: 'new-password', account: a })}><KeyRound size={13} /> New password</Button>}
              {!a.is_admin && <Button variant="danger" size="sm" onClick={() => setOpen({ kind: 'remove', account: a })}><UserX size={13} /> Remove</Button>}
            </div>
          )}
        </div>
      ))}

      {open?.kind === 'name' && <NameForm account={open.account} toast={toast} onClose={close} />}
      {(open?.kind === 'mine' || open?.kind === 'first') && <ChooseForm first={open.kind === 'first'} email={info.waiting} toast={toast} onClose={close} />}
      {['show', 'new-password', 'remove'].includes(open?.kind) && <AdminAction kind={open.kind} account={open.account} toast={toast} onClose={close} />}
    </Card>
  )
}

const Err = ({ children }) => children ? <div style={{ background: '#fdecea', color: '#c62828', padding: '9px 12px', borderRadius: 8, fontSize: 13 }}>{children}</div> : null
const form = { display: 'flex', flexDirection: 'column', gap: 14 }

function NameForm({ account, toast, onClose }) {
  const [f, setF] = useState({ full_name: account.full_name || '', short_name: account.short_name || '', title: account.title || '' })
  const [err, setErr] = useState('')
  const set = k => e => setF({ ...f, [k]: e.target.value })
  async function save(e) {
    e.preventDefault()
    const { error } = await supabase.staff.post(account.id, f)
    if (error) return setErr(error.message)
    toast.success('Saved'); onClose(true)
  }
  return (
    <Modal title="Name and title" subtitle={account.email} onClose={() => onClose()} width={440}>
      <form onSubmit={save} style={form}>
        <Input label="Full name" value={f.full_name} onChange={set('full_name')} />
        <Input label="Welcome them as" value={f.short_name} onChange={set('short_name')} placeholder="First name or nickname" />
        <Input label="Title" value={f.title} onChange={set('title')} />
        {f.short_name.trim() && <div style={{ fontSize: 13, color: '#77706a' }}>They will see: <b>Welcome {f.short_name.trim()}</b></div>}
        <Err>{err}</Err>
        <div><Button>Save</Button></div>
      </form>
    </Modal>
  )
}

function ChooseForm({ first, email, toast, onClose }) {
  const [f, setF] = useState({ now: '', a: '', b: '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = k => e => setF({ ...f, [k]: e.target.value })
  async function save(e) {
    e.preventDefault()
    if (f.a !== f.b) return setErr('The two passwords are not the same')
    if (f.a.length < 10) return setErr('Use at least 10 characters')
    setBusy(true)
    const { error } = first
      ? await supabase.staff.post('first-admin', { password: f.a })
      : await supabase.auth.updateUser({ password: f.a, currentPassword: f.now })
    setBusy(false)
    if (error) return setErr(error.message)
    toast.success(first ? 'Admin password set. Sign out, then sign in as Admin.' : 'Password changed. Your other devices are signed out.')
    onClose(true)
  }
  return (
    <Modal title={first ? 'Choose the Admin password' : 'Change my password'} subtitle={first ? email : undefined} onClose={() => onClose()} width={420}>
      <form onSubmit={save} style={form}>
        {!first && <Input label="Password now" type="password" autoComplete="current-password" value={f.now} onChange={set('now')} />}
        <Input label="New password" type="password" autoComplete="new-password" value={f.a} onChange={set('a')} />
        <Input label="New password again" type="password" autoComplete="new-password" value={f.b} onChange={set('b')} />
        <Err>{err}</Err>
        <div><Button disabled={busy}>{busy ? 'Saving…' : 'Save password'}</Button></div>
      </form>
    </Modal>
  )
}

const ACTIONS = {
  show: { title: 'Show password', go: 'Show it', text: 'This is noted in the Audit Log.' },
  'new-password': { title: 'Make a new password', go: 'Make new password', text: 'Their password now stops working and they are signed out everywhere.' },
  remove: { title: 'Remove from the back office', go: 'Remove access', text: 'They are signed out everywhere and can’t come back in. Orders and notes they entered stay.' },
}
function AdminAction({ kind, account, toast, onClose }) {
  const [confirm, setConfirm] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const a = ACTIONS[kind]
  async function go(e) {
    e.preventDefault()
    setBusy(true); setErr('')
    const { data, error } = await supabase.staff.post(`${account.id}/${kind}`, { confirm })
    setBusy(false)
    if (error) return setErr(error.message)
    if (kind === 'remove') { toast.success('Access removed'); return onClose(true) }
    setPassword(data.password)
  }
  async function copy() {
    try { await navigator.clipboard.writeText(password); toast.success('Copied') } catch { toast.error('Could not copy — select it instead') }
  }
  return (
    <Modal title={a.title} subtitle={account.email} onClose={() => onClose(!!password)} width={420}>
      {password ? (
        <div style={form}>
          <code style={{ fontSize: 19, letterSpacing: 1, background: '#f8f7f4', border: '1px solid #eee', borderRadius: 10, padding: '14px 16px', textAlign: 'center', userSelect: 'all', overflowWrap: 'anywhere' }}>{password}</code>
          <div style={{ display: 'flex', gap: 8 }}><Button onClick={copy}><Copy size={13} /> Copy</Button><Button variant="ghost" onClick={() => onClose(true)}>Done</Button></div>
        </div>
      ) : (
        <form onSubmit={go} style={form}>
          <div style={{ fontSize: 13, color: '#667', lineHeight: 1.55 }}>{a.text}</div>
          <Input label="Admin password" type="password" autoComplete="current-password" autoFocus value={confirm} onChange={e => setConfirm(e.target.value)} />
          <Err>{err}</Err>
          <div><Button variant={kind === 'remove' ? 'danger' : 'primary'} disabled={busy || !confirm}>{busy ? 'One moment…' : a.go}</Button></div>
        </form>
      )}
    </Modal>
  )
}
