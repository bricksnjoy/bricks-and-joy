import React, { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Card, Button, Input, Modal } from './UI'
import { KeyRound, Copy, Check } from 'lucide-react'

// A key that only reads the shop's figures, for 7 days (server/routes/reportKey.js)
const when = ts => new Date(ts).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

export default function ReportKey({ toast }) {
  const [live, setLive] = useState(null)
  const [step, setStep] = useState(null)   // 'ask' | 'show'
  const [confirm, setConfirm] = useState('')
  const [key, setKey] = useState('')
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)

  async function load() {
    const { data, error } = await supabase.reportKey.get()
    if (!error) setLive(data)
  }
  useEffect(() => { load() }, [])

  const close = () => { setStep(null); setConfirm(''); setKey(''); setCopied(false) }
  async function make() {
    setBusy(true)
    const { data, error } = await supabase.reportKey.make(confirm)
    setBusy(false)
    if (error) return toast.error(error.message)
    setConfirm(''); setKey(data.key); setStep('show'); load()
  }
  async function off() {
    if (!window.confirm('Switch the report key off? It stops working straight away.')) return
    const { error } = await supabase.reportKey.off()
    if (error) return toast.error('Could not switch it off: ' + error.message)
    toast.success('Report key switched off'); load()
  }
  async function copy() {
    try { await navigator.clipboard.writeText(key); setCopied(true) } catch { toast.error('Could not copy. Select the key and copy it yourself.') }
  }

  return (
    <Card style={{ marginBottom: 18 }}>
      <div style={{ display: 'flex', gap: 14, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 260px', minWidth: 0, fontSize: 13, color: '#5f584d', lineHeight: 1.55 }}>
          <div style={{ fontWeight: 700, fontSize: 15, color: '#0d1b2a' }}>Report key</div>
          {live
            ? <>On until {when(live.expires_at)}. Made by {live.made_by}. {live.last_used_at ? `Last used ${when(live.last_used_at)}.` : 'Not used yet.'}</>
            : 'Lets a helper read your sales, costs, stock, ad and website figures for 7 days. It can’t change anything or see customer details.'}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button size="sm" variant={live ? 'ghost' : 'primary'} onClick={() => setStep('ask')}><KeyRound size={13} /> {live ? 'Make a new key' : 'Create report key'}</Button>
          {live && <Button size="sm" variant="ghost" onClick={off}>Switch off</Button>}
        </div>
      </div>

      {step === 'ask' && (
        <Modal title="Create report key" subtitle={live ? 'The key you have now will stop working.' : 'It works for 7 days, then stops by itself.'} onClose={close} width={440}>
          <form onSubmit={e => { e.preventDefault(); if (confirm && !busy) make() }}>
            <Input label="Your back office password" type="password" autoComplete="current-password" autoFocus value={confirm} onChange={e => setConfirm(e.target.value)} />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
              <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
              <Button type="submit" disabled={!confirm || busy}>{busy ? 'Creating…' : 'Create key'}</Button>
            </div>
          </form>
        </Modal>
      )}
      {step === 'show' && (
        <Modal title="Your report key" subtitle="Copy it now. It is shown only this once." onClose={close} width={480} noBackdropClose>
          <div aria-label="Report key" style={{ background: '#faf9f6', border: '1px solid #eee5d8', borderRadius: 10, padding: '13px 14px', fontFamily: 'monospace', fontSize: 14, color: '#0d1b2a', overflowWrap: 'anywhere', userSelect: 'all' }}>{key}</div>
          <div style={{ fontSize: 13, color: '#5f584d', marginTop: 10, lineHeight: 1.5 }}>Paste it only into the secure box you were sent. Don’t put it in a chat.</div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
            <Button variant="ghost" onClick={close}>Done</Button>
            <Button onClick={copy}>{copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy key'}</Button>
          </div>
        </Modal>
      )}
    </Card>
  )
}
