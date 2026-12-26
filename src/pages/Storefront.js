import React, { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { PageHeader, Card, Button, Input, Select, Spinner, useToast, Toasts, Badge } from '../components/UI'
import { DEFAULT_SETTINGS, mergeSettings, settingsToStore } from '../shop/core'
import {
  Globe, ExternalLink, Copy, Check, Eye, ShoppingBag, Grid3x3, ShoppingCart,
  Settings2, Ticket, Plus, Trash2, Rocket, EyeOff, MessageSquare, FileText, Percent, ChevronUp, ChevronDown
} from 'lucide-react'
import { localToday } from '../lib/dates'
import HeroCarsEditor from '../components/HeroCarsEditor'
import SalesEditor, { saleLink } from '../components/SalesEditor'
import SaleRules from '../components/SaleRules'
import SaleSlideEditor from '../components/SaleSlideEditor'
import ReviewsTab from '../components/ReviewsTab'
import { uploadImage } from '../lib/uploadImage'
import { POLICY_PAGES, DEFAULT_POLICIES } from '../shop/policies'

const TABS = [
  { key: 'preview', label: 'Preview & links', icon: Eye },
  { key: 'settings', label: 'Content & settings', icon: Settings2 },
  { key: 'policies', label: 'Policies & business', icon: FileText },
  { key: 'rules', label: 'Sale rules', icon: Percent },
  { key: 'coupons', label: 'Coupons', icon: Ticket },
  { key: 'reviews', label: 'Reviews', icon: MessageSquare },
]

const NO_COUPON = { code: '', discount_type: 'percent', discount_value: '', min_order: '', min_item_price: '', starts_on: '', expires_on: '' }
const dmy = d => String(d).slice(0, 10).split('-').reverse().join('/')

export default function Storefront() {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://bricksandjoy.com'
  const [tab, setTab] = useState('preview')
  const [settings, setSettings] = useState(DEFAULT_SETTINGS)
  const opened = useRef(DEFAULT_SETTINGS)   // as last read or saved, to tell what was changed here
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [copied, setCopied] = useState('')
  const [coupons, setCoupons] = useState([])
  const [uses, setUses] = useState([])
  const [showUses, setShowUses] = useState(null)   // the coupon whose list is open
  const [cForm, setCForm] = useState(NO_COUPON)
  const toast = useToast()

  useEffect(() => { load(); loadCoupons() }, [])

  async function load() {
    setLoading(true)
    const { data } = await supabase.from('site_settings').select('data').eq('id', 1).single()
    opened.current = mergeSettings(data?.data)
    setSettings(opened.current)
    setLoading(false)
  }
  async function loadCoupons() {
    const { data } = await supabase.from('coupons').select('*').order('created_at', { ascending: false })
    setCoupons(data || [])
    const { data: used } = await supabase.from('coupon_uses').select('*').order('used_at', { ascending: false })
    setUses(used || [])
  }
  async function saveSettings(next = settings, quiet = false) {
    setSaving(true)
    const latest = await supabase.from('site_settings').select('data').eq('id', 1).single()
    const { error } = latest.error ? latest : await supabase.from('site_settings').upsert({ id: 1, data: settingsToStore(latest.data?.data, opened.current, next), updated_at: new Date().toISOString() }, { onConflict: 'id' })
    setSaving(false)
    if (error) { toast.error('Failed to save: ' + error.message); return false }
    opened.current = next
    if (!quiet) toast.success('Website updated!')
    return true
  }

  async function toggleLive() {
    // Easy to undo, but it is the whole public shop — so say what happens first
    const sure = settings.live
      ? window.confirm('Hide the website?\n\nCustomers will see the “coming soon” page straight away, and search engines will stop being given the list of toys. You can publish again at any time.\n\n(Staff can still see the full shop with the preview link.)')
      : window.confirm('Publish the website?\n\nAnyone visiting bricksandjoy.com will be able to browse and order straight away, and search engines will be given the list of toys. You can hide it again at any time with the same button.')
    if (!sure) return
    const next = { ...settings, live: !settings.live }
    setSettings(next)
    const ok = await saveSettings(next, true)
    if (ok) toast.success(next.live ? '🎉 Your website is now LIVE!' : 'Website hidden (coming-soon page shown)')
  }

  const set = (k, v) => setSettings(s => ({ ...s, [k]: v }))
  const setIn = (group, k, v) => setSettings(s => ({ ...s, [group]: { ...(s[group] || {}), [k]: v } }))
  const [polKey, setPolKey] = useState('terms')

  const copy = (text, key) => navigator.clipboard?.writeText(text).then(() => { setCopied(key); setTimeout(() => setCopied(''), 1600) }).catch(() => {})
  const preview = p => `${origin}${p}${p.includes('?') ? '&' : '?'}preview=on`

  async function addCoupon() {
    if (!cForm.code.trim() || !cForm.discount_value) { toast.error('Enter a code and value'); return }
    const payload = {
      code: cForm.code.trim().toUpperCase(), discount_type: cForm.discount_type,
      discount_value: parseFloat(cForm.discount_value) || 0,
      min_order: parseFloat(cForm.min_order) || 0, min_item_price: parseFloat(cForm.min_item_price) || 0,
      starts_on: cForm.starts_on || null, expires_on: cForm.expires_on || null,
    }
    if (payload.starts_on && payload.expires_on && payload.starts_on > payload.expires_on) { toast.error('The start date is after the end date'); return }
    const { error } = cForm.id
      ? await supabase.from('coupons').update(payload).eq('id', cForm.id)
      : await supabase.from('coupons').insert({ ...payload, active: true })
    if (error) { toast.error(/duplicate/i.test(error.message) ? 'That code already exists' : 'Failed: ' + error.message); return }
    toast.success(cForm.id ? 'Coupon saved!' : 'Coupon created!')
    setCForm(NO_COUPON)
    loadCoupons()
  }
  function editCoupon(c) {
    setCForm({
      id: c.id, code: c.code, discount_type: c.discount_type || 'percent', discount_value: String(Number(c.discount_value) || ''),
      min_order: Number(c.min_order) > 0 ? String(Number(c.min_order)) : '', min_item_price: Number(c.min_item_price) > 0 ? String(Number(c.min_item_price)) : '',
      starts_on: (c.starts_on || '').slice(0, 10), expires_on: (c.expires_on || '').slice(0, 10),
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  async function toggleCoupon(c) { await supabase.from('coupons').update({ active: !c.active }).eq('id', c.id); loadCoupons() }
  async function giveBack(u, c) {
    if (!window.confirm(`Let ${u.name || u.phone} use ${c.code} again?\n\nOrder ${u.invoice} keeps the discount it already has.`)) return
    const { error } = await supabase.from('coupon_uses').update({ given_back_at: new Date().toISOString() }).eq('id', u.id)
    if (error) toast.error(error.message); else toast.success(`${c.code} given back to ${u.name || u.phone}`)
    loadCoupons()
  }
  async function delCoupon(c) { if (!window.confirm(`Delete coupon ${c.code}?`)) return; await supabase.from('coupons').delete().eq('id', c.id); loadCoupons() }

  const LinkRow = ({ label, url, hint, primary }) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', border: '1px solid #eee', borderRadius: 12, background: primary ? '#FFF8EC' : '#fff', marginBottom: 10, flexWrap: 'wrap' }}>
      <div style={{ flex: 1, minWidth: 200 }}>
        <div style={{ fontSize: 13.5, fontWeight: 700, color: '#0d1b2a' }}>{label}</div>
        <div style={{ fontSize: 12, color: '#8a8278', wordBreak: 'break-all' }}>{url}</div>
        {hint && <div style={{ fontSize: 11.5, color: '#b8ab97', marginTop: 2 }}>{hint}</div>}
      </div>
      <Button variant="ghost" size="sm" onClick={() => copy(url, url)}>{copied === url ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy</>}</Button>
      <a href={url} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}><Button size="sm"><ExternalLink size={13} /> Open</Button></a>
    </div>
  )

  const pages = [
    { icon: ShoppingBag, label: 'Homepage', path: '/' },
    { icon: Grid3x3, label: 'All Toys (listing + filters)', path: '/products' },
    { icon: ShoppingCart, label: 'Cart', path: '/cart' },
    ...POLICY_PAGES.map(pg => ({ icon: FileText, label: pg.title, path: pg.path })),
  ]

  return (
    <div>
      <PageHeader title="Website" subtitle="Control your public shop — content, delivery, sales, coupons & when to go live"
        action={
          <Button onClick={toggleLive} disabled={saving} style={settings.live ? { background: '#E24B4A' } : undefined}>
            {settings.live ? <><EyeOff size={15} /> Hide website</> : <><Rocket size={15} /> Publish website</>}
          </Button>
        } />

      {/* status banner */}
      <Card style={{ marginBottom: 16, background: settings.live ? '#f0fdf6' : '#fff8e1', border: `1px solid ${settings.live ? '#b6ecd0' : '#ffe6b8'}` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Globe size={22} color={settings.live ? '#2e7d32' : '#FFA500'} />
          <div>
            <div style={{ fontSize: 14.5, fontWeight: 800 }}>{settings.live ? 'Your shop is LIVE 🎉' : 'Shop is hidden while you build'}</div>
            <div style={{ fontSize: 12.5, color: '#667' }}>{settings.live ? 'Anyone visiting your site can shop now.' : 'The public sees “coming soon”. Use the preview links to check progress.'}</div>
          </div>
        </div>
      </Card>

      {/* tabs */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 18, flexWrap: 'wrap' }}>
        {TABS.map(t => (
          <button key={t.key} onClick={() => setTab(t.key)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 7, padding: '9px 16px', borderRadius: 10, cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, fontWeight: 600, border: `1px solid ${tab === t.key ? '#0d1b2a' : '#e0e0e0'}`, background: tab === t.key ? '#0d1b2a' : '#fff', color: tab === t.key ? '#fff' : '#667' }}>
            <t.icon size={14} /> {t.label}
          </button>
        ))}
      </div>

      {loading ? <Spinner /> : tab === 'preview' ? (
        <>
          <Card style={{ marginBottom: 16 }}>
            <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 7 }}><Eye size={16} color="#FFA500" /> Staff preview</h3>
            <p style={{ fontSize: 12.5, color: '#8a8278', margin: '0 0 14px' }}>Open a link once on a device and it stays unlocked there — even the plain address shows you the real site afterward.</p>
            <LinkRow primary label="Open the live preview" url={preview('/')} hint="Unlocks the full site on this device" />
            {pages.map(pg => <LinkRow key={pg.path} label={pg.label} url={preview(pg.path)} />)}
            <p style={{ fontSize: 12, color: '#b8ab97', margin: '6px 0 0' }}>Turn your own preview off with <code>{origin}/?preview=off</code></p>
          </Card>
          <Card>
            <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 14px', display: 'flex', alignItems: 'center', gap: 7 }}><Globe size={16} color="#FFA500" /> Public addresses</h3>
            <LinkRow label="Your shop (customers)" url={origin + '/'} hint={settings.live ? 'Live now' : 'Currently shows “coming soon”'} />
            <LinkRow label="Back office (staff login)" url={origin + '/backoffice'} />
          </Card>
        </>
      ) : tab === 'settings' ? (
        <Card>
          <Section title="Shop sections">
            <SectionOrder order={settings.section_order} sales={settings.sales || []} onChange={v => set('section_order', v)} />
          </Section>

          <Section title="Campaigns">
            <SalesEditor sales={settings.sales || []} onChange={v => set('sales', v)} toast={toast}
              onSave={v => saveSettings({ ...settings, sales: v }, true)} />
          </Section>

          <Section title="Homepage banner">
            <HeroSlidesEditor slides={settings.hero_slides || []} sales={settings.sales || []} onChange={v => set('hero_slides', v)} toast={toast} />
            <div style={{ marginTop: 12 }}>
              <Input label="Announcement bar (top strip — leave blank to hide)" value={settings.announcement} onChange={e => set('announcement', e.target.value)} placeholder="e.g. Ramadan sale — 15% off everything!" />
            </div>
          </Section>

          <Section title="Product pages">
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5, cursor: 'pointer' }}>
              <input type="checkbox" checked={!!settings.show_stock} onChange={e => set('show_stock', e.target.checked)} style={{ width: 17, height: 17, accentColor: '#FFA500' }} />
              Show customers how many are left in stock
            </label>
            <div style={{ fontSize: 12.5, color: '#888', marginTop: 6 }}>Off: customers never see stock numbers.</div>
          </Section>

          <Section title="Homepage cars — real to LEGO">
            <HeroCarsEditor cars={settings.hero_cars} onChange={v => set('hero_cars', v)} toast={toast} />
          </Section>

          <Section title="Homepage words">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
              <Input label="New arrivals — small label" value={settings.home_text?.new_label || ''} onChange={e => setIn('home_text', 'new_label', e.target.value)} />
              <Input label="New arrivals — heading" value={settings.home_text?.new_title || ''} onChange={e => setIn('home_text', 'new_title', e.target.value)} />
              <Input label="Best sellers — small label" value={settings.home_text?.best_label || ''} onChange={e => setIn('home_text', 'best_label', e.target.value)} />
              <Input label="Best sellers — heading" value={settings.home_text?.best_title || ''} onChange={e => setIn('home_text', 'best_title', e.target.value)} />
              <Input label="Car road — first point" value={settings.home_text?.drive_1 || ''} onChange={e => setIn('home_text', 'drive_1', e.target.value)} />
              <Input label="Car road — second point" value={settings.home_text?.drive_2 || ''} onChange={e => setIn('home_text', 'drive_2', e.target.value)} />
            </div>
          </Section>

          <Section title="Contact box">
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5, cursor: 'pointer', marginBottom: 12 }}>
              <input type="checkbox" checked={settings.contact_box?.on !== false} onChange={e => setIn('contact_box', 'on', e.target.checked)} style={{ width: 17, height: 17, accentColor: '#FFA500' }} />
              Show the contact box on the homepage, under Best sellers
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
              <Input label="Heading" value={settings.contact_box?.title || ''} onChange={e => setIn('contact_box', 'title', e.target.value)} />
              <Input label="Line under it" value={settings.contact_box?.text || ''} onChange={e => setIn('contact_box', 'text', e.target.value)} />
              <Input label="Viber number" value={settings.contact_box?.viber || ''} onChange={e => setIn('contact_box', 'viber', e.target.value)} placeholder={settings.business?.phone || '+960 7xx xxxx'} />
              <Input label="Call number" value={settings.contact_box?.call || ''} onChange={e => setIn('contact_box', 'call', e.target.value)} placeholder={settings.business?.phone || '+960 7xx xxxx'} />
            </div>
            <div style={{ fontSize: 12.5, color: '#888', marginTop: 6 }}>A number left blank uses the business phone. The phone and the opening hours in the box come from the Policies & business tab.</div>
          </Section>

          <Section title="Footer">
            <Input label="Slogan" value={settings.slogan || ''} onChange={e => set('slogan', e.target.value)} style={{ marginBottom: 10 }} />
            <Input label="Line under the slogan" value={settings.footer_tagline || ''} onChange={e => set('footer_tagline', e.target.value)} />
            <div style={{ fontSize: 12.5, color: '#888', marginTop: 6 }}>Phone, email and the policy links in the footer come from the Policies & business tab.</div>
          </Section>

          <Section title="Gift wrapping & delivery">
            <Input label="Gift wrap fee (MVR, 0 = free)" type="number" value={settings.gift_wrap_fee} onChange={e => set('gift_wrap_fee', e.target.value)} style={{ width: 220 }} />
            <div style={{ fontSize: 12.5, color: '#888', marginTop: 8 }}>
              Delivery is free, with two options at checkout: <b>Within Malé area</b> and <b>Boats</b>. The wording customers read is in the Delivery Policy (Policies & business tab).
            </div>
          </Section>

          <Section title="Social links">
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <Input label="Instagram URL" value={settings.instagram} onChange={e => set('instagram', e.target.value)} placeholder="https://instagram.com/…" style={{ flex: 1, minWidth: 200 }} />
              <Input label="Facebook URL" value={settings.facebook || ''} onChange={e => set('facebook', e.target.value)} placeholder="https://facebook.com/…" style={{ flex: 1, minWidth: 200 }} />
              <Input label="WhatsApp number" value={settings.whatsapp} onChange={e => set('whatsapp', e.target.value)} placeholder="9607xxxxxx" style={{ flex: 1, minWidth: 160 }} />
            </div>
          </Section>

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 20 }}>
            <Button onClick={() => saveSettings()} disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</Button>
          </div>
        </Card>
      ) : tab === 'policies' ? (
        <Card>
          <Section title="Business details (About & Contact page, footer, policies)">
            <div style={{ fontSize: 12.5, color: '#888', marginBottom: 10 }}>BML asks for these to be shown on the website. They are filled into the policy pages wherever they say {'{name}'}, {'{phone}'}, {'{email}'}. The registered name and phone number are not listed on the About & Contact page or in the footer.</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
              <Input label="Registered business name" value={settings.business?.name || ''} onChange={e => setIn('business', 'name', e.target.value)} placeholder="Brick's & Joy" />
              <Input label="Registration number" value={settings.business?.reg_no || ''} onChange={e => setIn('business', 'reg_no', e.target.value)} placeholder="e.g. SP12345/2024" />
              <Input label="Registered address" value={settings.business?.address || ''} onChange={e => setIn('business', 'address', e.target.value)} placeholder="House, street, Malé" />
              <Input label="Phone" value={settings.business?.phone || ''} onChange={e => setIn('business', 'phone', e.target.value)} placeholder="+960 7xx xxxx" />
              <Input label="Email" value={settings.business?.email || ''} onChange={e => setIn('business', 'email', e.target.value)} placeholder="hello@bricksandjoy.com" />
              <Input label="Opening / delivery hours" value={settings.business?.hours || ''} onChange={e => setIn('business', 'hours', e.target.value)} placeholder="e.g. Sat–Thu, 10am–10pm" />
            </div>
            {['reg_no', 'address', 'phone', 'email'].some(k => !settings.business?.[k]) && (
              <div style={{ marginTop: 10, fontSize: 12.5, color: '#b8740a', background: '#fff8ec', border: '1px solid #f3dfb8', borderRadius: 8, padding: '8px 12px' }}>
                Still missing: {[['reg_no', 'registration number'], ['address', 'address'], ['phone', 'phone'], ['email', 'email']].filter(([k]) => !settings.business?.[k]).map(([, l]) => l).join(', ')}.
              </div>
            )}
          </Section>

          <Section title="Policy pages">
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
              {POLICY_PAGES.map(pg => (
                <Button key={pg.key} size="sm" variant={polKey === pg.key ? 'primary' : 'ghost'} onClick={() => setPolKey(pg.key)}>{pg.title}</Button>
              ))}
            </div>
            {(() => {
              const pg = POLICY_PAGES.find(x => x.key === polKey)
              const custom = typeof settings.policies?.[polKey] === 'string' && settings.policies[polKey].trim() !== ''
              return (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
                    <span style={{ fontSize: 12.5, color: '#888' }}>{custom ? 'Your own wording is shown.' : 'The standard wording is shown.'} Lines starting “## ” are headings, “- ” are bullet points.</span>
                    <a href={pg.path} target="_blank" rel="noreferrer" style={{ fontSize: 12.5, color: '#b8740a' }}>Open page ↗</a>
                    {custom && <Button size="sm" variant="ghost" onClick={() => setIn('policies', polKey, '')}>Go back to standard wording</Button>}
                  </div>
                  <textarea
                    value={custom ? settings.policies[polKey] : DEFAULT_POLICIES[polKey]}
                    onChange={e => setIn('policies', polKey, e.target.value)}
                    rows={22}
                    style={{ width: '100%', boxSizing: 'border-box', border: '1px solid #e5e0d8', borderRadius: 10, padding: 12, fontFamily: 'inherit', fontSize: 13, lineHeight: 1.6, resize: 'vertical' }}
                  />
                </>
              )
            })()}
          </Section>

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 20 }}>
            <Button onClick={() => saveSettings()} disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</Button>
          </div>
        </Card>
      ) : tab === 'rules' ? (
        <>
          <SaleRules toast={toast} origin={origin} />
          <SaleSlideEditor slide={settings.sale_slide} onChange={v => set('sale_slide', v)} onSave={() => saveSettings()} saving={saving} />
        </>
      ) : tab === 'coupons' ? (
        <>
          <Card style={{ marginBottom: 16 }}>
            <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 14px' }}>{cForm.id ? `Edit ${cForm.code}` : 'Create a coupon'}</h3>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <Input label="Code" value={cForm.code} onChange={e => setCForm(f => ({ ...f, code: e.target.value.toUpperCase() }))} placeholder="WELCOME10" style={{ width: 150 }} />
              <Select label="Type" value={cForm.discount_type} onChange={e => setCForm(f => ({ ...f, discount_type: e.target.value }))} options={[{ value: 'percent', label: '% off' }, { value: 'amount', label: 'MVR off' }]} style={{ width: 120 }} />
              <Input label="Value" type="number" value={cForm.discount_value} onChange={e => setCForm(f => ({ ...f, discount_value: e.target.value }))} placeholder={cForm.discount_type === 'percent' ? '10' : '50'} style={{ width: 100 }} />
              <Input label="Min order (MVR)" type="number" value={cForm.min_order} onChange={e => setCForm(f => ({ ...f, min_order: e.target.value }))} placeholder="0" style={{ width: 130 }} />
              <Input label="Only toys from (MVR)" type="number" value={cForm.min_item_price} onChange={e => setCForm(f => ({ ...f, min_item_price: e.target.value }))} placeholder="Any price" style={{ width: 160 }} />
              <Input label="Starts (optional)" type="date" value={cForm.starts_on} onChange={e => setCForm(f => ({ ...f, starts_on: e.target.value }))} style={{ width: 160 }} />
              <Input label="Last day (optional)" type="date" value={cForm.expires_on} onChange={e => setCForm(f => ({ ...f, expires_on: e.target.value }))} style={{ width: 160 }} />
              <Button onClick={addCoupon}>{cForm.id ? 'Save' : <><Plus size={14} /> Add</>}</Button>
              {cForm.id && <Button variant="ghost" onClick={() => setCForm(NO_COUPON)}>Cancel</Button>}
            </div>
          </Card>
          <Card>
            <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 14px' }}>Your coupons</h3>
            {coupons.length === 0 ? <p style={{ color: '#aaa', fontSize: 13 }}>No coupons yet.</p> : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {coupons.map(c => {
                  const expired = c.expires_on && c.expires_on < localToday()
                  const waiting = c.starts_on && c.starts_on > localToday()
                  return (
                    <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '11px 14px', border: '1px solid #eee', borderRadius: 11, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 800, fontFamily: 'monospace', fontSize: 14, letterSpacing: '0.5px' }}>{c.code}</span>
                      <span style={{ fontSize: 13, color: '#556' }}>{c.discount_type === 'percent' ? `${c.discount_value}% off` : `MVR ${c.discount_value} off`}{Number(c.min_order) > 0 ? ` · min MVR ${c.min_order}` : ''}{Number(c.min_item_price) > 0 ? ` · only toys of MVR ${Number(c.min_item_price).toLocaleString('en-US')} and above` : ''}</span>
                      {expired ? <Badge color="gray">Expired</Badge> : c.active && waiting ? <Badge color="amber">Not started</Badge> : c.active ? <Badge color="green">Active</Badge> : <Badge color="red">Off</Badge>}
                      {(c.starts_on || c.expires_on) && <span style={{ fontSize: 11.5, color: '#888' }}>{c.starts_on ? `from ${dmy(c.starts_on)} ` : ''}{c.expires_on ? `until ${dmy(c.expires_on)}` : ''}</span>}
                      <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                        <Button variant="ghost" size="sm" onClick={() => setShowUses(showUses === c.id ? null : c.id)}>Used by {uses.filter(u => u.coupon_id === c.id).length}</Button>
                        <Button variant="ghost" size="sm" onClick={() => editCoupon(c)}>Edit</Button>
                        <Button variant="ghost" size="sm" onClick={() => toggleCoupon(c)}>{c.active ? 'Turn off' : 'Turn on'}</Button>
                        <Button variant="danger" size="sm" onClick={() => delCoupon(c)}><Trash2 size={13} /></Button>
                      </div>
                      {showUses === c.id && (
                        <div style={{ flexBasis: '100%', borderTop: '1px solid #eee', paddingTop: 8 }}>
                          <div style={{ fontSize: 12, color: '#888', marginBottom: 4 }}>Each customer can use a code once. A cancelled order gives it back by itself.</div>
                          {uses.filter(u => u.coupon_id === c.id).map(u => (
                            <div key={u.id} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '6px 0', fontSize: 13 }}>
                              <b>{u.name || 'Customer'}</b><span>{u.phone}</span><span style={{ color: '#888' }}>{u.invoice} · {dmy(u.used_at)}</span>
                              <span style={{ marginLeft: 'auto' }}>{u.given_back_at ? <Badge color="green">Given back</Badge> : <Button size="sm" variant="ghost" onClick={() => giveBack(u, c)}>Give back</Button>}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </Card>
        </>
      ) : (
        <ReviewsTab toast={toast} origin={origin} />
      )}
      <Toasts toasts={toast.toasts} />
    </div>
  )
}

// The words, button and (optionally) a picture or video for each turn of the
// homepage banner. A slide without a picture sits over the car in the same place.
const VIDEO_MAX = 60 * 1024 * 1024
function HeroSlidesEditor({ slides, sales, onChange, toast }) {
  const [busy, setBusy] = useState(-1)
  const put = (i, k, v) => onChange(slides.map((x, j) => (j === i ? { ...x, [k]: v } : x)))
  const move = (i, d) => { const n = [...slides]; const j = i + d; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j], n[i]]; onChange(n) }
  const links = [
    { value: '/products', label: 'All products' }, { value: '/new-arrivals', label: 'New arrivals' },
    { value: '/best-sellers', label: 'Best sellers' }, { value: '/sale', label: 'Sale' },
    ...sales.map(x => ({ value: saleLink(x), label: `Campaign: ${x.name || 'untitled'}` })),
  ]
  async function pick(i, file) {
    const video = (file.type || '').startsWith('video/')
    if (!video && !(file.type || '').startsWith('image/')) { toast.error('Pick a picture or a video'); return }
    if (video && file.size > VIDEO_MAX) { toast.error('That video is over 60 MB — trim it or export it smaller'); return }
    setBusy(i)
    try {
      const r = await uploadImage(file, { prefix: 'banner', preset: { maxDim: 2400, quality: 0.85 } })
      if (!r.url || r.url.startsWith('data:')) throw new Error('The upload did not go through')
      put(i, 'media', { type: video ? 'video' : 'image', url: r.url })
      toast.success((video ? 'Video' : 'Picture') + ' added — remember to save')
    } catch (e) { toast.error(e.message || 'Upload failed') }
    setBusy(-1)
  }
  return (
    <div>
      <div style={{ fontSize: 12.5, color: '#888', marginBottom: 10 }}>Each slide is one turn of the banner. Without a picture or video it shows over the next car. Leave a box empty to hide it.</div>
      {slides.map((sl, i) => (
        <div key={i} style={{ border: '1px solid #f0ebe3', borderRadius: 12, padding: 12, marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#b8740a', flex: 1 }}>Slide {i + 1}{sl.media?.url ? ` · ${sl.media.type === 'video' ? 'video' : 'picture'}` : ' · over a car'}</div>
            <button onClick={() => move(i, -1)} disabled={i === 0} style={miniBtn}>↑</button>
            <button onClick={() => move(i, 1)} disabled={i === slides.length - 1} style={miniBtn}>↓</button>
            <button onClick={() => onChange(slides.filter((_, j) => j !== i))} title="Remove slide" style={{ ...miniBtn, color: '#c0392b' }}><Trash2 size={13} /></button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
            <Input label="Headline" value={sl.title || ''} onChange={e => put(i, 'title', e.target.value)} />
            <Input label="Line under it" value={sl.subtitle || ''} onChange={e => put(i, 'subtitle', e.target.value)} />
            <Input label="Button" value={sl.button || ''} onChange={e => put(i, 'button', e.target.value)} />
            <Select label="Button opens" value={sl.link || ''} onChange={e => put(i, 'link', e.target.value)}
              options={links.some(l => l.value === sl.link) || !sl.link ? links : [...links, { value: sl.link, label: sl.link }]} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
            {sl.media?.url && (sl.media.type === 'video'
              ? <video src={sl.media.url} muted autoPlay loop playsInline style={{ width: 160, height: 90, objectFit: 'cover', borderRadius: 8, background: '#000' }} />
              : <img src={sl.media.url} alt="" style={{ width: 160, height: 90, objectFit: 'cover', borderRadius: 8 }} />)}
            <label style={{ ...miniBtn, padding: '8px 12px', cursor: busy === i ? 'wait' : 'pointer' }}>
              {busy === i ? 'Uploading…' : sl.media?.url ? 'Change picture / video' : 'Add picture / video'}
              <input type="file" accept="image/*,video/mp4,video/quicktime,video/webm" style={{ display: 'none' }} disabled={busy === i}
                onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) pick(i, f) }} />
            </label>
            {sl.media?.url && <button onClick={() => put(i, 'media', null)} style={{ ...miniBtn, padding: '8px 12px' }}>Remove picture / video</button>}
            <span style={{ fontSize: 11.5, color: '#aaa' }}>Wide pictures work best. Videos play silently on a loop — MP4, under 60 MB.</span>
          </div>
        </div>
      ))}
      <Button variant="secondary" size="sm" onClick={() => onChange([...slides, { title: '', subtitle: '', button: 'Shop now', link: '/products' }])}><Plus size={14} /> Add slide</Button>
    </div>
  )
}
const miniBtn = { border: '1px solid #e0e0e0', background: '#fff', borderRadius: 8, padding: '4px 8px', fontSize: 12, fontFamily: 'inherit', cursor: 'pointer', color: '#555', display: 'inline-flex', alignItems: 'center', gap: 4 }

// The order of the shop's own lists — New arrivals, Best sellers, Sale and the
// campaigns. The homepage shows them in this order and so does the row of tabs
// over every list. Saved with "Save changes".
function SectionOrder({ order, sales, onChange }) {
  const names = { new: 'New arrivals', best: 'Best sellers', sale: 'Sale — every toy with a discount' }
  for (const c of sales) names[c.id] = `Campaign: ${c.name || 'untitled'}`
  const live = new Set(['new', 'best', 'sale', ...sales.filter(c => c.live).map(c => c.id)])
  const seen = new Set()
  const keys = [...(Array.isArray(order) ? order : []), 'new', 'best', 'sale', ...sales.map(c => c.id)]
    .filter(k => names[k] && !seen.has(k) && seen.add(k))
  const move = (i, d) => {
    const next = [...keys]; const j = i + d
    if (j < 0 || j >= next.length) return
    ;[next[i], next[j]] = [next[j], next[i]]
    onChange(next)
  }
  const btn = { border: '1px solid #e8e1d6', background: '#fff', borderRadius: 7, width: 30, height: 28, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#555' }
  return (
    <div>
      <div style={{ fontSize: 12.5, color: '#888', marginBottom: 10 }}>
        Which comes first on the homepage and in the tabs over the toy lists, where Sale always sits next to Best sellers. Sale shows only while a toy has a discount; a campaign only while it is on.
      </div>
      <div style={{ border: '1px solid #f0ebe3', borderRadius: 10, overflow: 'hidden' }}>
        {keys.map((k, i) => (
          <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderTop: i ? '1px solid #f5f1ea' : 'none', fontSize: 13, background: '#fff' }}>
            <b style={{ width: 18, color: '#b8ab97' }}>{i + 1}</b>
            <span style={{ flex: 1, color: live.has(k) ? '#333' : '#aaa' }}>{names[k]}{!live.has(k) && ' (off — not shown)'}</span>
            <button style={{ ...btn, opacity: i ? 1 : 0.35 }} disabled={!i} onClick={() => move(i, -1)} aria-label="Move up"><ChevronUp size={15} /></button>
            <button style={{ ...btn, opacity: i < keys.length - 1 ? 1 : 0.35 }} disabled={i === keys.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><ChevronDown size={15} /></button>
          </div>
        ))}
      </div>
    </div>
  )
}

function Section({ title, children }) {
  return (
    <div style={{ paddingBottom: 18, marginBottom: 18, borderBottom: '1px solid #f2f2f2' }}>
      <div style={{ fontSize: 12, fontWeight: 800, color: '#b8740a', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 12 }}>{title}</div>
      {children}
    </div>
  )
}
