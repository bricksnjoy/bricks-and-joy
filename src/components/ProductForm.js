import React, { useState } from 'react'
import { ImagePlus, X } from 'lucide-react'
import { Input, Select } from './UI'
import { FormStyles, Section, MoreSection } from './FormKit'
import ProductLocations from './ProductLocations'

// A photo that says how big it really is, in red when it will look soft
function Photo({ src, main, sharp, onMain, onRemove }) {
  const [px, setPx] = useState(null)
  const low = px != null && px < sharp
  return (
    <div className="fk-photo">
      <img src={src} alt={main ? 'Main photo' : 'Product photo'} onLoad={e => setPx(Math.max(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight))} />
      {px != null && (
        <span className={`fk-tag${low ? ' low' : ''}`} title={low ? 'Too small, will look blurry on the shop' : 'Big enough to look sharp'}>{low ? `Blurry, ${px}px` : `${px}px`}</span>
      )}
      <button type="button" className="x" onClick={onRemove} aria-label="Remove photo"><X size={14} /></button>
      {!main && <button type="button" className="main" onClick={onMain}>Set main</button>}
    </div>
  )
}

// A plain 0 reads as an empty box with a 0 in grey, so typing doesn't start with deleting
const num = v => (v === 0 ? '' : v ?? '')
const filled = (form, keys) => keys.filter(k => form[k] && String(form[k]).trim()).length

// The add and edit product form. The page keeps the data and does the saving.
export default function ProductForm({ form, setForm, f, nameMissing, categories, ageRanges, suppliers, autoFamily, uploading, onPhotos, onMain, onRemovePhoto, sharpPx,
  usdCost, setUsdCost, usdRate, margin, pct, onPct, onPctDone, places, setPlaces, toast }) {
  const [over, setOver] = useState(false)
  const images = form.images || []
  const sale = parseFloat(form.sale_price), sell = parseFloat(form.sell_price)
  const onSale = sale > 0 && sale < sell

  return (
    <div className="fk">
      <FormStyles />
      <div className="fk-cols side-left">
        <div className="fk-col fk-stick">
          <Section title="Photos">
            {images[0] && <Photo key={images[0]} src={images[0]} main sharp={sharpPx} onRemove={() => onRemovePhoto(0)} />}
            {images.length > 1 && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))', gap: 8, marginTop: 8 }}>
                {images.slice(1).map((src, i) => <Photo key={src + i} src={src} sharp={sharpPx} onMain={() => onMain(i + 1)} onRemove={() => onRemovePhoto(i + 1)} />)}
              </div>
            )}
            <label className={`fk-drop${over ? ' over' : ''}`} style={{ marginTop: images.length ? 8 : 0, minHeight: images.length ? 84 : 200 }}
              onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
              onDrop={e => { e.preventDefault(); setOver(false); if (!uploading) onPhotos(Array.from(e.dataTransfer.files).filter(x => x.type.startsWith('image/'))) }}>
              <ImagePlus size={images.length ? 20 : 28} color="#8a5600" aria-hidden="true" />
              <span style={{ fontWeight: 600, color: '#0d1b2a' }}>{uploading ? 'Uploading…' : images.length ? 'Add more photos' : 'Add photos'}</span>
              {!images.length && <span className="fk-note">Drop them here or click to choose</span>}
              <input type="file" accept="image/*" multiple disabled={uploading} onChange={async e => { const el = e.target; await onPhotos(Array.from(el.files || [])); el.value = '' }} />
            </label>
            <div className="fk-note" style={{ marginTop: 10 }}>The first photo is the main one on the shop. Under {sharpPx.toLocaleString('en-US')}px wide looks blurry.</div>
          </Section>
        </div>

        <div className="fk-col">
          <Section title="Basics">
            <div className="fk-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 250px), 1fr))' }}>
              <div className="wide">
                <Input id="product-name" label="Product name *" value={form.name} onChange={f('name')} placeholder="e.g. LEGO Classic Set" error={nameMissing && !form.name ? 'Give the product a name to save it' : ''} />
              </div>
              <Select label="Category" value={form.category} onChange={f('category')} options={form.category && !categories.includes(form.category) ? [form.category, ...categories] : categories} />
              <Select label="Age range" value={form.age_range} onChange={f('age_range')} options={ageRanges} />
              <Input label="Brand" value={form.brand} onChange={f('brand')} placeholder="e.g. LEGO, Mattel" />
              <Input label="Pieces (optional)" type="number" value={form.pieces} onChange={f('pieces')} placeholder="e.g. 259" />
              <div className="wide">
                <label htmlFor="product-description" style={{ display: 'block', marginBottom: 5 }}>Description</label>
                <textarea id="product-description" value={form.description} onChange={f('description')} placeholder="Product description, features, materials…" />
              </div>
            </div>
          </Section>

          <Section title="Price">
            <div className="fk-grid">
              <Input label="Cost price (USD $)" type="number" step="0.01" min="0" value={usdCost} placeholder="0.00"
                title={`Converted at 1 USD = ${usdRate.toFixed(2)} MVR (Settings)`}
                onChange={e => { const v = e.target.value; setUsdCost(v); if (v !== '' && usdRate > 0) setForm(p => ({ ...p, cost_price: String(Math.round(parseFloat(v) * usdRate * 100) / 100) })) }} />
              <Input label="Cost price (MVR)" type="number" step="0.01" value={num(form.cost_price)} placeholder="0" onChange={e => { setUsdCost(''); f('cost_price')(e) }} />
              <Input label="Sell price (MVR)" type="number" step="0.01" value={num(form.sell_price)} placeholder="0" onChange={f('sell_price')} />
            </div>
            {Number(form.extra_cost) > 0 && (
              <div className="fk-note" style={{ marginTop: 10 }}>Cost price includes MVR {Number(form.extra_cost).toFixed(2)} each of delivery and charges from its latest batch, added automatically.</div>
            )}
            {form.sell_price > 0 && (
              <div className="fk-stats">
                <div>Margin<b style={{ color: margin >= 40 ? '#13714f' : margin >= 20 ? '#8a5600' : '#b93231' }}>{margin}%</b></div>
                <div>Profit per unit<b>MVR {(form.sell_price - form.cost_price).toFixed(2)}</b></div>
              </div>
            )}
            <div className="fk-grid" style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid #efeae0' }}>
              <Input label="% off (optional)" type="number" step="0.5" min="0" max="99" value={pct} onChange={onPct} onBlur={onPctDone} placeholder="e.g. 5" />
              <Input label="Sale price (MVR, optional)" type="number" step="0.01" value={form.sale_price} onChange={e => { onPctDone(); f('sale_price')(e) }} placeholder="Leave blank for no sale" />
            </div>
            <div className={onSale ? 'fk-good' : 'fk-note'} style={{ marginTop: 10 }}>
              {onSale ? `On sale: customers save ${Math.round((1 - sale / sell) * 100)}%` : 'The shop shows the normal price struck through when the sale price is lower.'}
            </div>
          </Section>

          <Section title="Stock">
            <div className="fk-grid" style={{ marginBottom: 14 }}>
              <Input label="Stock qty" type="number" value={num(form.stock_qty)} placeholder="0" onChange={f('stock_qty')} />
              <Input label="Low stock alert at" type="number" value={form.low_stock_threshold} onChange={f('low_stock_threshold')} />
              <Select label="Supplier" value={form.supplier_id || ''} onChange={f('supplier_id')}
                options={[{ value: '', label: 'None' }, ...suppliers.map(s => ({ value: s.id, label: s.contact_name || s.name }))]} />
            </div>
            <ProductLocations rows={form.locations} onChange={rows => setForm(p => ({ ...p, locations: rows }))}
              stock={form.stock_qty} places={places} onPlaces={setPlaces} toast={toast} />
            <div className="fk-grid">
              <Input label="SKU" value={form.sku} onChange={f('sku')} placeholder="Optional" />
              <Input label="Barcode (auto-generated)" value={form.barcode} onChange={f('barcode')} placeholder="Auto" />
            </div>
          </Section>

          <MoreSection title="Sizes and measurements" hint="Sizes, product family, weight, dimensions"
            filled={filled(form, ['sizes', 'variant_group', 'variant_label', 'weight', 'dimensions'])}>
            <div className="fk-grid">
              <div className="wide"><Input label="Sizes" value={form.sizes} onChange={f('sizes')} placeholder="e.g. Small, Medium or 3-5yrs, 6-8yrs" /></div>
              <Input label="Weight" value={form.weight} onChange={f('weight')} placeholder="e.g. 500g" />
              <Input label="Dimensions" value={form.dimensions} onChange={f('dimensions')} placeholder="e.g. 30×20×10cm" />
            </div>
            {/* Only needed when the name doesn't already say the size */}
            <div style={{ marginTop: 16, padding: 16, borderRadius: 14, background: '#f8f7f4' }}>
              <div style={{ fontWeight: 600 }}>Same product, different size</div>
              <div className="fk-note" style={{ marginBottom: 12 }}>
                {autoFamily.size
                  ? <>Worked out from the name: this is the <b>{autoFamily.size}</b> of <b>{autoFamily.base}</b>. Leave both boxes empty unless that's wrong.</>
                  : <>Leave both empty for a one-off product. Fill them in when several products are the same thing in different sizes but the names don't say so.</>}
              </div>
              <div className="fk-grid">
                <Input label="Product family" value={form.variant_group || ''} onChange={f('variant_group')} placeholder={autoFamily.base || 'e.g. Ferrari SF 24'} />
                <Input label="This one's size" value={form.variant_label || ''} onChange={f('variant_label')} placeholder={autoFamily.size || 'e.g. 1:18 or Large'} />
              </div>
            </div>
          </MoreSection>

          <MoreSection title="Website" hint="Homepage, badge, tags, video, batteries, materials, safety"
            filled={filled(form, ['featured', 'badge', 'tags', 'battery', 'materials', 'video_url', 'safety_warnings'])}>
            <label className="fk-switch" style={{ marginBottom: 12 }}>
              <input type="checkbox" checked={!!form.featured} onChange={e => setForm(p => ({ ...p, featured: e.target.checked }))} />
              Feature on homepage
            </label>
            <div className="fk-grid">
              <Input label="Badge" value={form.badge} onChange={f('badge')} placeholder="New / Sale / Seasonal" />
              <Input label="Tags (comma separated)" value={form.tags} onChange={f('tags')} placeholder="e.g. popular, new arrival, sale" />
              <Input label="Batteries" value={form.battery} onChange={f('battery')} placeholder="e.g. 2 × AA (not included)" />
              <Input label="Materials" value={form.materials} onChange={f('materials')} placeholder="e.g. ABS plastic, BPA-free" />
              <div className="wide"><Input label="Demo video link" value={form.video_url} onChange={f('video_url')} placeholder="YouTube link or .mp4 URL" /></div>
              <div className="wide">
                <label htmlFor="product-safety" style={{ display: 'block', marginBottom: 5 }}>Safety warnings</label>
                <textarea id="product-safety" value={form.safety_warnings} onChange={f('safety_warnings')} placeholder="e.g. Choking hazard — small parts. Not for children under 3." />
              </div>
            </div>
          </MoreSection>
        </div>
      </div>
    </div>
  )
}
