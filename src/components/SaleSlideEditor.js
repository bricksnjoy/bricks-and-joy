// Back office → Website → Sale rules: the homepage slide that shows by itself
// while any toy is on sale, and its countdown. See src/shop/saleSlide.js.
import React from 'react'
import { Card, Input, Select, Button } from './UI'

export default function SaleSlideEditor({ slide, onChange, onSave, saving }) {
  const put = (k, v) => onChange({ ...slide, [k]: v })
  const past = slide.timer === 'own' && slide.ends_at && Date.parse(slide.ends_at + ':00+05:00') < Date.now()
  return (
    <Card style={{ marginTop: 16 }}>
      <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 4px' }}>Sale slide on the homepage</h3>
      <p style={{ fontSize: 12.5, color: '#888', margin: '0 0 14px' }}>It’s the first slide while any toy is on sale, and goes away by itself when the sale ends. Its button opens the Sale page.</p>
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5, cursor: 'pointer', marginBottom: 14 }}>
        <input type="checkbox" checked={slide.on !== false} onChange={e => put('on', e.target.checked)} style={{ width: 17, height: 17, accentColor: '#FFA500' }} />
        Show the slide when there is a sale
      </label>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, alignItems: 'end' }}>
        <Input label="Headline" value={slide.title || ''} onChange={e => put('title', e.target.value)} />
        <Input label="Line under it" value={slide.subtitle || ''} onChange={e => put('subtitle', e.target.value)} placeholder="Blank: shows the % off" />
        <Input label="Button" value={slide.button || ''} onChange={e => put('button', e.target.value)} />
        <Select label="Timer" value={slide.timer || 'sale'} onChange={e => put('timer', e.target.value)}
          options={[{ value: 'sale', label: 'Until the sale rule ends' }, { value: 'own', label: 'Until a time I pick' }, { value: 'off', label: 'No timer' }]} />
        {slide.timer === 'own' && <Input label="Timer ends (Maldives time)" type="datetime-local" value={slide.ends_at || ''} onChange={e => put('ends_at', e.target.value)} />}
      </div>
      <p style={{ fontSize: 12.5, color: past ? '#c0392b' : '#888', margin: '10px 0 0' }}>
        {past ? 'That time has passed, so no timer shows.'
          : slide.timer === 'own' ? 'This only sets the timer. Prices go back up when the sale rule ends, so pick the same moment.'
            : slide.timer === 'off' ? 'The slide shows without a timer.'
              : 'Counts down to the end of the rule’s last day. If two rules are on, it counts to the first one to end. Toys with only their own sale price have no end date, so they show no timer.'}
      </p>
      <div style={{ marginTop: 14 }}><Button onClick={onSave} disabled={saving}>{saving ? 'Saving…' : 'Save slide'}</Button></div>
    </Card>
  )
}
