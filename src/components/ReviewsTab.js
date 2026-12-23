// Back office → Website → Reviews: make a review link to send to a customer,
// publish what comes back (with or without the words), and hide or show it.
// Nothing reaches the shop until it is published here.

import React, { useEffect, useMemo, useState } from 'react'
import { Check, Copy, ExternalLink, Eye, EyeOff, Image as ImageIcon, Link2, MessageSquare, Star, Trash2, UserPlus, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { Badge, Button, Card, Input, Modal } from './UI'
import { picsOf } from '../shop/reviews'
import { webLink } from '../lib/webLink'

const LINK_DAYS = 90   // the server stops accepting a link after this (routes/shop.js)
const heading = { fontSize: 14, fontWeight: 700, margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 7 }
const lead = { fontSize: 12.5, color: '#77706a', margin: '0 0 16px', lineHeight: 1.6 }
const day = d => String(d || '').slice(0, 10)

export default function ReviewsTab({ toast, origin }) {
  const [reviews, setReviews] = useState([])
  const [links, setLinks] = useState([])
  const [products, setProducts] = useState([])
  const [find, setFind] = useState('')
  const [picked, setPicked] = useState(null)
  const [customer, setCustomer] = useState('')
  const [making, setMaking] = useState(false)
  const [fresh, setFresh] = useState('')
  const [copied, setCopied] = useState('')
  const [members, setMembers] = useState(new Map())
  const [sameMail, setSameMail] = useState(new Map())   // review → the member with the same email
  const [joining, setJoining] = useState(null)   // the review being connected to a member

  useEffect(() => {
    load(); loadLinks()
    supabase.from('products').select('id, name, photo_url').order('name').then(({ data }) => setProducts(data || []))
  }, [])
  async function load() {
    const { data } = await supabase.from('product_reviews').select('*').order('created_at', { ascending: false })
    setReviews(data || [])
    const { data: ms } = await supabase.loyalty.get('admin/review-members')
    setMembers(new Map((ms?.members || []).map(m => [m.id, m.name || m.phone])))
    setSameMail(new Map((ms?.matches || []).map(m => [m.review_id, m])))
  }
  async function loadLinks() {
    const { data } = await supabase.from('review_requests').select('*').is('used_at', null).order('created_at', { ascending: false })
    setLinks((data || []).filter(l => Date.now() - new Date(l.created_at).getTime() < LINK_DAYS * 864e5))
  }

  const nameOf = useMemo(() => {
    const m = new Map(products.map(p => [String(p.id), p.name]))
    return id => m.get(String(id)) || 'a product'
  }, [products])
  const matches = useMemo(() => {
    const words = find.toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return []
    return products.filter(p => words.every(w => String(p.name || '').toLowerCase().includes(w))).slice(0, 8)
  }, [find, products])

  const urlOf = l => `${origin}/review?t=${l.token}`
  const messageOf = l => `Hi${l.customer_name ? ' ' + l.customer_name.split(/\s+/)[0] : ''}! Thank you for shopping with Bricks & Joy 🧡 We'd love to hear what you think of your ${nameOf(l.product_id)}. Tap here to leave a review: ${urlOf(l)}`
  const copy = (t, key) => navigator.clipboard?.writeText(t).then(() => { setCopied(key); setTimeout(() => setCopied(''), 1600) })
    .catch(() => toast.error('Could not copy. Press and hold the link to copy it'))

  // Chat apps decide for themselves whether a link shows its picture, so the
  // picture can also be copied and pasted into the chat like any other. Handed to
  // the clipboard as a promise: an iPhone only allows it straight from the tap.
  async function copyPicture(l) {
    const src = `/share/${l.product_id}.jpg`
    const png = async () => {
      const r = await fetch(src)
      if (!r.ok) throw new Error('no picture')
      const img = await createImageBitmap(await r.blob())
      const c = document.createElement('canvas')
      c.width = img.width; c.height = img.height
      c.getContext('2d').drawImage(img, 0, 0)
      return new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('no picture'))), 'image/png'))
    }
    try {
      await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': png() })])
      setCopied('p' + l.token); setTimeout(() => setCopied(''), 1600)
      toast.success('Picture copied. Paste it in the chat')
    } catch { toast.error('Could not copy the picture on this device') }
  }

  async function make() {
    if (!picked) { toast.error('Pick the toy first'); return }
    setMaking(true)
    const { data, error } = await supabase.shop('review-link', { product: picked.id, name: customer })
    setMaking(false)
    if (error) { toast.error(error.message); return }
    setFresh(data.token); setPicked(null); setFind(''); setCustomer('')
    toast.success('Link ready to send')
    loadLinks()
  }
  async function delLink(l) {
    if (!window.confirm('Delete this link? It will stop working for the customer.')) return
    const { error } = await supabase.from('review_requests').delete().eq('token', l.token)
    if (error) { toast.error('Failed: ' + error.message); return }
    toast.success('Link deleted'); loadLinks()
  }

  async function change(r, patch, said) {
    const { error } = await supabase.from('product_reviews').update(patch).eq('id', r.id)
    if (error) { toast.error('Failed: ' + error.message); return }
    toast.success(said); load()
  }
  async function connect(r, m) {
    const { error } = await supabase.loyalty.post(`admin/review/${r.id}/member`, { member_id: m ? m.id : null })
    if (error) { toast.error(error.message); return }
    toast.success(m ? `Connected to ${m.name || m.phone}` : 'Disconnected'); setJoining(null); load()
  }
  function hidePic(r, u) {
    const off = r.hidden_photos || [], was = off.includes(u)
    change(r, { hidden_photos: was ? off.filter(x => x !== u) : [...off, u] }, was ? 'Picture showing again' : 'Picture hidden from the shop')
  }
  async function del(r) {
    if (!window.confirm(`Delete this review from ${r.author_name || 'a customer'}?`)) return
    const { error } = await supabase.from('product_reviews').delete().eq('id', r.id)
    if (error) { toast.error('Failed: ' + error.message); return }
    toast.success('Deleted'); load()
  }

  const waiting = reviews.filter(r => !r.approved), done = reviews.filter(r => r.approved)

  const row = r => {
    const on = r.approved && !r.hidden
    const match = !r.member_id && sameMail.get(r.id)
    return (
      <div key={r.id} style={{ border: `1px solid ${on ? '#b6ecd0' : '#eee'}`, background: on ? '#f7fdfa' : r.hidden ? '#f6f6f6' : '#fff', borderRadius: 11, padding: '12px 14px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap', marginBottom: 6 }}>
          <span style={{ display: 'inline-flex', gap: 1 }} aria-label={`${r.rating} out of 5 stars`}>
            {[1, 2, 3, 4, 5].map(n => <Star key={n} size={13} color={n <= Number(r.rating) ? '#FFA500' : '#e0ddd7'} fill={n <= Number(r.rating) ? '#FFA500' : 'none'} />)}
          </span>
          <span style={{ fontSize: 13, fontWeight: 700, color: '#0d1b2a' }}>{r.author_name || 'Customer'}</span>
          <span style={{ fontSize: 12, color: '#77706a' }}>on {nameOf(r.product_id)}</span>
          {!r.approved ? <Badge color="amber">Waiting for you</Badge> : r.hidden ? <Badge>Hidden</Badge> : <Badge color="green">On the shop</Badge>}
          {r.approved && r.hide_comment && <Badge color="blue">Words hidden</Badge>}
          {r.edited_at && <Badge>Edited by customer</Badge>}
          {r.member_id && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Badge color="purple">Member: {members.get(r.member_id) || '…'}</Badge>
              <button onClick={() => { if (window.confirm('Disconnect this review from the member? Points already given stay.')) connect(r, null) }} title="Disconnect" aria-label="Disconnect from the member" style={{ border: 0, background: 'none', padding: 4, cursor: 'pointer', color: '#77706a', lineHeight: 0 }}><X size={13} /></button>
            </span>
          )}
          <span style={{ fontSize: 11.5, color: '#8a8278' }}>{day(r.created_at)}</span>
        </div>
        {r.comment && <div style={{ fontSize: 13, color: r.hide_comment ? '#8a8278' : '#445', lineHeight: 1.65, marginBottom: 9, overflowWrap: 'anywhere' }}>{r.comment}</div>}
        {picsOf(r).length > 0 && (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            {picsOf(r).map(u => {
              const off = (r.hidden_photos || []).includes(u)
              return (
                <div key={u} style={{ width: 170 }}>
                  <a href={webLink(u)} target="_blank" rel="noreferrer" title="Open full size"><img src={u} alt="" style={{ width: 170, height: 212, objectFit: 'cover', borderRadius: 10, display: 'block', background: '#f4f1ec', opacity: off ? 0.35 : 1 }} /></a>
                  {(picsOf(r).length > 1 || off) && (
                    <Button variant="ghost" size="sm" style={{ width: '100%', marginTop: 6, justifyContent: 'center' }} onClick={() => hidePic(r, u)}>{off ? <><Eye size={13} /> Show picture</> : <><EyeOff size={13} /> Hide picture</>}</Button>
                  )}
                </div>
              )
            })}
          </div>
        )}
        {r.author_email && !r.member_id && <div style={{ fontSize: 12, color: '#77706a', marginBottom: 9 }}>{r.author_email}</div>}
        {match && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', background: '#f3e5f5', color: '#4a148c', borderRadius: 9, padding: '8px 12px', marginBottom: 10, fontSize: 12.5 }}>
            <span style={{ flex: '1 1 200px' }}>Same email as Joy Club member <b>{match.name || match.phone}</b></span>
            <Button size="sm" onClick={() => connect(r, match)}><UserPlus size={13} /> Connect</Button>
          </div>
        )}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {!r.approved ? (
            <>
              <Button size="sm" onClick={() => change(r, { approved: true, hidden: false, hide_comment: false }, 'Published on the shop')}><Check size={13} /> Publish</Button>
              {r.comment && <Button variant="secondary" size="sm" onClick={() => change(r, { approved: true, hidden: false, hide_comment: true }, 'Published without the words')}><Star size={13} /> Publish without the words</Button>}
            </>
          ) : (
            <>
              {r.comment && <Button variant="ghost" size="sm" onClick={() => change(r, { hide_comment: !r.hide_comment }, r.hide_comment ? 'Words showing again' : 'Words hidden')}>{r.hide_comment ? <><Eye size={13} /> Show words</> : <><EyeOff size={13} /> Hide words</>}</Button>}
              <Button variant={r.hidden ? 'primary' : 'ghost'} size="sm" onClick={() => change(r, { hidden: !r.hidden }, r.hidden ? 'Shown on the shop again' : 'Hidden from the shop')}>{r.hidden ? <><Eye size={13} /> Show review</> : <><EyeOff size={13} /> Hide review</>}</Button>
              {on && r.product_id && <a href={`/product/${r.product_id}#reviews`} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}><Button variant="ghost" size="sm"><ExternalLink size={13} /> See it</Button></a>}
            </>
          )}
          {!r.author_id && !r.member_id && !match && <Button variant="ghost" size="sm" onClick={() => setJoining(r)}><UserPlus size={13} /> Connect to member</Button>}
          <Button variant="danger" size="sm" title="Delete" aria-label="Delete this review" onClick={() => del(r)}><Trash2 size={13} /></Button>
        </div>
      </div>
    )
  }
  const stack = { display: 'flex', flexDirection: 'column', gap: 10 }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Card>
        <h3 style={heading}><Link2 size={16} color="#FFA500" /> Ask a customer for a review</h3>
        <p style={lead}>Pick the toy they bought, make the link, and paste it to them on Instagram. Each link takes one review, which they can open again and change once. It works for {LINK_DAYS} days.</p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div style={{ flex: '2 1 240px', position: 'relative' }}>
            <Input label="Toy" placeholder="Type to search" value={picked ? picked.name : find} onChange={e => { setPicked(null); setFind(e.target.value) }} />
            {!picked && find.trim() && (
              <div style={{ position: 'absolute', zIndex: 5, left: 0, right: 0, top: '100%', marginTop: 4, background: '#fff', border: '1px solid #e0e0e0', borderRadius: 9, overflow: 'hidden', boxShadow: '0 8px 24px rgba(13,27,42,.12)' }}>
                {matches.length === 0 && <div style={{ padding: 12, fontSize: 13, color: '#77706a' }}>No toy with that name</div>}
                {matches.map(p => (
                  <button key={p.id} onClick={() => setPicked(p)} style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '8px 12px', border: 0, borderBottom: '1px solid #f4f1ec', background: 'none', textAlign: 'left', font: 'inherit', fontSize: 13, color: '#0d1b2a', cursor: 'pointer' }}>
                    {p.photo_url ? <img src={p.photo_url} alt="" style={{ width: 32, height: 32, objectFit: 'contain' }} /> : <span style={{ width: 32 }} />}{p.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <Input label="Customer name (optional)" value={customer} maxLength={120} onChange={e => setCustomer(e.target.value)} style={{ flex: '1 1 180px' }} />
          <Button onClick={make} disabled={making || !picked}><Link2 size={14} /> {making ? 'Making…' : 'Make link'}</Button>
        </div>

        {links.length > 0 && (
          <>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#0d1b2a', margin: '20px 0 8px' }}>Waiting for the customer ({links.length})</div>
            <div style={stack}>
              {links.map(l => (
                <div key={l.token} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', border: '1px solid #eee', background: l.token === fresh ? '#FFF8EC' : '#fff', borderRadius: 11, padding: '10px 14px' }}>
                  <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: '#0d1b2a' }}>{nameOf(l.product_id)}</div>
                    <div style={{ fontSize: 12, color: '#77706a' }}>{l.customer_name ? `${l.customer_name} · ` : ''}{day(l.created_at)}</div>
                    <div style={{ fontSize: 12, color: '#77706a', wordBreak: 'break-all', userSelect: 'all' }}>{urlOf(l)}</div>
                  </div>
                  <Button size="sm" onClick={() => copy(messageOf(l), 'm' + l.token)}>{copied === 'm' + l.token ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy message</>}</Button>
                  <Button variant="ghost" size="sm" onClick={() => copyPicture(l)}>{copied === 'p' + l.token ? <><Check size={13} /> Copied</> : <><ImageIcon size={13} /> Copy picture</>}</Button>
                  <Button variant="ghost" size="sm" onClick={() => copy(urlOf(l), l.token)}>{copied === l.token ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy link</>}</Button>
                  <Button variant="danger" size="sm" title="Delete" aria-label="Delete this link" onClick={() => delLink(l)}><Trash2 size={13} /></Button>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>

      <Card>
        <h3 style={heading}><MessageSquare size={16} color="#FFA500" /> What customers wrote</h3>
        <p style={lead}>Nothing shows on the shop until you publish it. <b>Publish without the words</b> shows only the stars and pictures. You can hide or show the words, a single picture, or the whole review at any time. If a customer edits their review, it waits for you again.</p>
        {reviews.length === 0 && <div style={{ textAlign: 'center', padding: '30px 0', color: '#77706a', fontSize: 13 }}>No reviews yet. They show up here as soon as a customer sends one.</div>}
        {waiting.length > 0 && <div style={{ fontSize: 12, fontWeight: 700, color: '#b8740a', margin: '0 0 8px' }}>Waiting for you ({waiting.length})</div>}
        <div style={stack}>{waiting.map(row)}</div>
        {done.length > 0 && waiting.length > 0 && <div style={{ fontSize: 12, fontWeight: 700, color: '#0d1b2a', margin: '20px 0 8px' }}>Published</div>}
        <div style={stack}>{done.map(row)}</div>
      </Card>
      {joining && <MemberPicker review={joining} toy={nameOf(joining.product_id)} onPick={m => connect(joining, m)} onClose={() => setJoining(null)} />}
    </div>
  )
}

// Find the Joy Club member who wrote a review that came through a link
function MemberPicker({ review, toy, onPick, onClose }) {
  const [q, setQ] = useState(review.author_name && review.author_name !== 'Customer' ? review.author_name.split(/\s+/)[0] : '')
  const [list, setList] = useState(null)
  useEffect(() => {
    let live = true
    const t = setTimeout(() => supabase.loyalty.get(`admin/members?q=${encodeURIComponent(q.trim())}`).then(({ data }) => { if (live) setList((data || []).filter(m => !m.closed).slice(0, 30)) }), 250)
    return () => { live = false; clearTimeout(t) }
  }, [q])
  return (
    <Modal title="Connect to a member" subtitle={`${review.author_name || 'Customer'}’s review of ${toy}`} onClose={onClose} width={460}>
      <Input autoFocus placeholder="Name, phone or email" value={q} onChange={e => setQ(e.target.value)} />
      <div style={{ margin: '12px 0', maxHeight: 320, overflowY: 'auto', border: '1px solid #eee', borderRadius: 10 }}>
        {!list ? <div style={{ padding: 14, fontSize: 13, color: '#77706a' }}>Looking…</div>
          : list.length === 0 ? <div style={{ padding: 14, fontSize: 13, color: '#77706a' }}>No member found. They need to join the Joy Club first.</div>
          : list.map(m => (
            <button key={m.id} onClick={() => onPick(m)} style={{ display: 'block', width: '100%', padding: '10px 14px', border: 0, borderBottom: '1px solid #f4f1ec', background: 'none', textAlign: 'left', font: 'inherit', cursor: 'pointer' }}>
              <span style={{ display: 'block', fontSize: 13.5, fontWeight: 700, color: '#0d1b2a' }}>{m.name || 'No name'}</span>
              <span style={{ fontSize: 12, color: '#77706a' }}>{[m.phone, m.email].filter(Boolean).join(' · ')}</span>
            </button>
          ))}
      </div>
      <p style={{ fontSize: 12, color: '#77706a', margin: 0, lineHeight: 1.6 }}>The review shows on their member page. They get review points only if they sent it, with a picture, after they joined.</p>
    </Modal>
  )
}
