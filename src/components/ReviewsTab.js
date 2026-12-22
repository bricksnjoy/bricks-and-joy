// Back office → Website → Reviews: make a review link to send to a customer,
// publish what comes back (with or without the words), and hide or show it.
// Nothing reaches the shop until it is published here.

import React, { useEffect, useMemo, useState } from 'react'
import { Check, Copy, ExternalLink, Eye, EyeOff, Link2, MessageSquare, Star, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { Badge, Button, Card, Input } from './UI'
import { picsOf } from '../shop/reviews'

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

  useEffect(() => {
    load(); loadLinks()
    supabase.from('products').select('id, name, photo_url').order('name').then(({ data }) => setProducts(data || []))
  }, [])
  async function load() {
    const { data } = await supabase.from('product_reviews').select('*').order('created_at', { ascending: false })
    setReviews(data || [])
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
  async function del(r) {
    if (!window.confirm(`Delete this review from ${r.author_name || 'a customer'}?`)) return
    const { error } = await supabase.from('product_reviews').delete().eq('id', r.id)
    if (error) { toast.error('Failed: ' + error.message); return }
    toast.success('Deleted'); load()
  }

  const waiting = reviews.filter(r => !r.approved), done = reviews.filter(r => r.approved)

  const row = r => {
    const on = r.approved && !r.hidden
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
          <span style={{ fontSize: 11.5, color: '#8a8278' }}>{day(r.created_at)}</span>
        </div>
        {r.comment && <div style={{ fontSize: 13, color: r.hide_comment ? '#8a8278' : '#445', lineHeight: 1.65, marginBottom: 9, overflowWrap: 'anywhere' }}>{r.comment}</div>}
        {picsOf(r).length > 0 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 9 }}>
            {picsOf(r).map(u => <a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} alt="" style={{ width: 90, height: 90, objectFit: 'cover', borderRadius: 8, display: 'block' }} /></a>)}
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
        <p style={lead}>Pick the toy they bought, make the link, and paste it to them on Instagram. Each link takes one review and works for {LINK_DAYS} days.</p>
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
        <p style={lead}>Nothing shows on the shop until you publish it. <b>Publish without the words</b> shows only the stars and pictures. You can hide or show the words, or the whole review, at any time.</p>
        {reviews.length === 0 && <div style={{ textAlign: 'center', padding: '30px 0', color: '#77706a', fontSize: 13 }}>No reviews yet. They show up here as soon as a customer sends one.</div>}
        {waiting.length > 0 && <div style={{ fontSize: 12, fontWeight: 700, color: '#b8740a', margin: '0 0 8px' }}>Waiting for you ({waiting.length})</div>}
        <div style={stack}>{waiting.map(row)}</div>
        {done.length > 0 && waiting.length > 0 && <div style={{ fontSize: 12, fontWeight: 700, color: '#0d1b2a', margin: '20px 0 8px' }}>Published</div>}
        <div style={stack}>{done.map(row)}</div>
      </Card>
    </div>
  )
}
