import React, { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Card, Button, Input, Modal, Spinner, useToast, Toasts } from '../components/UI'
import { Tag, Plus, Edit2, Trash2, Package, AlertTriangle, ArrowUp, ArrowDown } from 'lucide-react'
import { categoryRank, orderCategories, KINDS } from '../lib/shopCategories'
import { DEFAULT_SEARCH_WORDS } from '../lib/shopSearch'

const PRESET_COLORS = ['#FFA500','#7F77DD','#1D9E75','#378ADD','#E24B4A','#0F6E56','#f57f17','#29b6f6','#c62828','#6a1b9a']

const DEFAULT_CATS = ['Building & Blocks','Action Figures','Dolls & Plush','Board Games','Outdoor & Sports','Educational','Vehicles & RC','Arts & Crafts','Puzzles','Other']

// A tab of the Website page
export default function Categories() {
  const [categories, setCategories] = useState([])  // from categories table
  const [productCats, setProductCats] = useState([]) // unique cats used in products
  const [productCounts, setProductCounts] = useState({}) // cat -> count
  const [loading, setLoading] = useState(true)
  const [searchWords, setSearchWords] = useState({}) // collection -> extra words shoppers may search
  const [modal, setModal] = useState(null) // null | 'add' | category obj for edit
  const [form, setForm] = useState({ name: '', color: '#FFA500' })
  const [saving, setSaving] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState(null)
  const toast = useToast()

  useEffect(() => { load() }, [])

  async function load() {
    setLoading(true)
    const [cats, prods, site] = await Promise.all([
      supabase.from('categories').select('*').order('name'),
      supabase.from('products').select('category'),
      supabase.from('site_settings').select('data').eq('id', 1).single(),
    ])
    const savedOrder = site.data?.data?.category_order
    setSearchWords(site.data?.data?.search_words || {})
    let catData = cats.data || []
    const prodData = prods.data || []

    // Any category a product is filed under but this page doesn't have yet is
    // added, so every category in use shows here. Nothing else is added: the
    // list is the owner's.
    if (!cats.error) {
      const key = s => String(s || '').trim().toLowerCase()
      const have = new Set(catData.map(c => key(c.name)))
      const missing = [...new Map(prodData.map(p => String(p.category || '').trim()).filter(Boolean).filter(n => !have.has(key(n))).map(n => [key(n), n])).values()]
      if (missing.length) {
        const rows = missing.map((name, i) => ({ name, color: PRESET_COLORS[(catData.length + i) % PRESET_COLORS.length] }))
        const { error } = await supabase.from('categories').insert(rows)
        if (!error) {
          const again = await supabase.from('categories').select('*').order('name')
          if (!again.error) catData = again.data || catData
        }
      }
    }
    // In the order the shop shows them: the one set here, then the usual one
    const byName = new Map(catData.map(c => [c.name, c]))
    catData = orderCategories(catData.map(c => c.name), savedOrder).map(n => byName.get(n))

    // Count products per category
    const counts = {}
    prodData.forEach(p => { if (p.category) counts[p.category] = (counts[p.category] || 0) + 1 })
    setProductCounts(counts)

    // Unique categories from products
    const usedCats = [...new Set(prodData.map(p => p.category).filter(Boolean))]
    setProductCats(usedCats)
    setCategories(catData)
    setLoading(false)
  }

  // Build merged list: managed categories + legacy ones from products not yet in the table
  function getMergedList() {
    const managedNames = new Set(categories.map(c => c.name))
    const legacy = productCats.filter(c => !managedNames.has(c))
    return { managed: categories, legacy }
  }

  function openAdd() {
    setForm({ name: '', color: '#FFA500' })
    setModal('add')
  }

  function openEdit(cat) {
    setForm({ name: cat.name, color: cat.color || '#FFA500' })
    setModal(cat)
  }

  async function save() {
    if (!form.name.trim()) { toast.error('Name is required'); return }
    setSaving(true)
    if (modal === 'add') {
      const { error } = await supabase.from('categories').insert({ name: form.name.trim(), color: form.color })
      if (error) { toast.error(error.message.includes('unique') ? 'Category already exists' : 'Failed to save: ' + error.message); setSaving(false); return }
      toast.success('Category added!')
    } else {
      const oldName = modal.name
      const { error } = await supabase.from('categories').update({ name: form.name.trim(), color: form.color }).eq('id', modal.id)
      if (error) { toast.error('Failed to update: ' + error.message); setSaving(false); return }
      // Rename in products if name changed.
      //
      // Checked, because the message below says it happened. It used to be sent
      // whatever the answer, so a failure here left the category renamed, every
      // product still filed under a name that no longer exists — and therefore
      // missing from that category everywhere — while the screen said all the
      // products had been updated.
      if (oldName !== form.name.trim()) {
        // Keep its place in the shop's order under the new name
        await saveOrder(categories.map(c => (c.name === oldName ? form.name.trim() : c.name)))
        const { error: prodErr } = await supabase.from('products').update({ category: form.name.trim() }).eq('category', oldName)
        if (prodErr) {
          toast.error(`Category renamed, but the products still say "${oldName}" — try the rename again`)
          setSaving(false); load(); setModal(null); return
        }
        toast.success(`Renamed "${oldName}" → "${form.name.trim()}" and updated all products`)
      } else {
        toast.success('Category updated!')
      }
    }
    setSaving(false)
    setModal(null)
    load()
  }

  // The order here is the order collections appear on the shop's Collections
  // page. It is kept with the website settings, which the shop already reads.
  async function saveOrder(names) {
    const { data, error: readErr } = await supabase.from('site_settings').select('data').eq('id', 1).single()
    if (readErr) { toast.error('Could not save the order'); return false }
    const next = { ...(data?.data || {}), category_order: names }
    const { error } = await supabase.from('site_settings').upsert({ id: 1, data: next, updated_at: new Date().toISOString() }, { onConflict: 'id' })
    if (error) { toast.error('Could not save the order'); return false }
    return true
  }
  async function moveCat(idx, d) {
    const j = idx + d
    if (j < 0 || j >= categories.length) return
    const list = [...categories]
    const [c] = list.splice(idx, 1)
    list.splice(j, 0, c)
    setCategories(list)
    if (!(await saveOrder(list.map(x => x.name)))) load()
  }

  // Only the collections that have toys show on the website: they get their
  // own short list to put in order, the rest keep their place after them
  // Words a shopper might search that should find this collection
  async function saveWords(name, text) {
    const clean = String(text || '').split(',').map(w => w.trim()).filter(Boolean).join(', ')
    if ((searchWords[name] || '') === clean) return
    const { data, error: readErr } = await supabase.from('site_settings').select('data').eq('id', 1).single()
    if (readErr) { toast.error('Could not save the search words'); return }
    const words = { ...(data?.data?.search_words || {}), [name]: clean }
    if (!clean) delete words[name]
    const { error } = await supabase.from('site_settings').upsert({ id: 1, data: { ...(data?.data || {}), search_words: words }, updated_at: new Date().toISOString() }, { onConflict: 'id' })
    if (error) { toast.error('Could not save the search words'); return }
    setSearchWords(words)
    toast.success(`Search words saved for ${name}`)
  }

  async function moveOnSite(idx, d) {
    const site = categories.filter(c => productCounts[c.name] > 0)
    const j = idx + d
    if (j < 0 || j >= site.length) return
    const [c] = site.splice(idx, 1)
    site.splice(j, 0, c)
    const list = [...site, ...categories.filter(x => !(productCounts[x.name] > 0))]
    setCategories(list)
    if (await saveOrder(list.map(x => x.name))) toast.success('Website order saved')
    else load()
  }

  async function deleteCat(cat) {
    const count = productCounts[cat.name] || 0
    if (count > 0) { setDeleteConfirm({ cat, count }); return }
    const { error } = await supabase.from('categories').delete().eq('id', cat.id)
    if (error) { toast.error('Not deleted: ' + error.message); return }
    toast.success('Deleted')
    load()
  }

  async function confirmDelete() {
    const { cat } = deleteConfirm
    // Move the products first, and only delete the category once they have
    // actually moved. The other way round — or without looking at the answer —
    // loses the category while its products still point at it, and they drop
    // out of every list that goes by category.
    const { error: moveErr } = await supabase.from('products').update({ category: 'Other' }).eq('category', cat.name)
    if (moveErr) {
      toast.error(`Could not move the ${deleteConfirm.count} product(s) — "${cat.name}" has been left alone`)
      setDeleteConfirm(null); load(); return
    }
    const { error: delErr } = await supabase.from('categories').delete().eq('id', cat.id)
    if (delErr) {
      toast.error(`Products moved to "Other", but "${cat.name}" could not be deleted`)
      setDeleteConfirm(null); load(); return
    }
    toast.success(`Deleted "${cat.name}" — ${deleteConfirm.count} product(s) moved to "Other"`)
    setDeleteConfirm(null)
    load()
  }

  async function importLegacy(name) {
    const color = PRESET_COLORS[Math.floor(Math.random() * PRESET_COLORS.length)]
    const { error } = await supabase.from('categories').insert({ name, color })
    if (error) { toast.error('Failed to import: ' + error.message); return }
    toast.success(`"${name}" added to managed categories`)
    load()
  }

  async function seedDefaults() {
    if (!window.confirm('Add all default Brick\'s & Joy categories?')) return
    const managedNames = new Set(categories.map(c => c.name))
    const toAdd = DEFAULT_CATS.filter(n => !managedNames.has(n))
    if (toAdd.length === 0) { toast.info('All defaults already exist'); return }
    const records = toAdd.map((name, i) => ({ name, color: PRESET_COLORS[i % PRESET_COLORS.length] }))
    const { error } = await supabase.from('categories').insert(records)
    if (error) { toast.error('Not added: ' + error.message); return }
    toast.success(`Added ${records.length} default categories`)
    load()
  }

  const { managed, legacy } = getMergedList()

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <div>
          <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0, color: '#0d1b2a' }}>Product categories</h2>
          <p style={{ margin: '3px 0 0', color: '#999', fontSize: 12.5 }}>The collections in your shop. Inventory and the reports use the same list.</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {categories.length === 0 && (
            <Button variant="ghost" onClick={seedDefaults}><Plus size={14} /> Seed defaults</Button>
          )}
          <Button onClick={openAdd}><Plus size={14} /> Add category</Button>
        </div>
      </div>

      {loading ? <Spinner /> : (
        <>
          {/* Stats */}
          <div className="grid-collapse" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 20 }}>
            {[
              { label: 'Managed categories', value: managed.length, color: '#FFA500' },
              { label: 'Legacy (unmanaged)', value: legacy.length, color: '#7F77DD' },
              { label: 'Total products', value: Object.values(productCounts).reduce((a, b) => a + b, 0), color: '#1D9E75' },
            ].map((s, i) => (
              <Card key={i} style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <div style={{ width: 42, height: 42, borderRadius: 12, background: s.color + '14', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <Tag size={18} color={s.color} />
                </div>
                <div>
                  <div style={{ fontSize: 10, color: '#bbb', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600, marginBottom: 2 }}>{s.label}</div>
                  <div style={{ fontSize: 22, fontWeight: 700, color: '#0d1b2a' }}>{s.value}</div>
                </div>
              </Card>
            ))}
          </div>

          {/* The order of the collections on the website */}
          {(() => {
            const site = categories.filter(c => productCounts[c.name] > 0)
            if (!site.length) return null
            return (
              <Card style={{ marginBottom: 16 }}>
                <h3 style={{ fontSize: 13, fontWeight: 600, color: '#0d1b2a', margin: '0 0 6px', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <ArrowUp size={14} color="#FFA500" /> Order on the website
                </h3>
                <p style={{ fontSize: 12, color: '#999', margin: '0 0 14px' }}>The Collections page shows these from top to bottom. Use the arrows to move one up or down; it saves straight away. Under each, add search words (separated by commas): someone searching any of them finds that collection's toys.</p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxWidth: 620 }}>
                  {site.map((c, idx) => (
                    <div key={c.name} style={{ padding: '8px 10px', border: '1px solid #eee', borderRadius: 10, background: '#fff' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span style={{ width: 22, fontSize: 12, fontWeight: 700, color: '#bbb', textAlign: 'right' }}>{idx + 1}</span>
                      <span style={{ width: 10, height: 10, borderRadius: '50%', background: c.color || '#FFA500', flex: '0 0 10px' }} />
                      <span style={{ flex: 1, fontSize: 13, fontWeight: 600, color: '#0d1b2a' }}>{c.name}</span>
                      <span style={{ fontSize: 11.5, color: '#999' }}>{productCounts[c.name]} toys</span>
                      <button className="icon-btn" onClick={() => moveOnSite(idx, -1)} disabled={idx === 0} title="Move up" style={idx === 0 ? { opacity: 0.3 } : undefined}><ArrowUp size={14} /></button>
                      <button className="icon-btn" onClick={() => moveOnSite(idx, 1)} disabled={idx === site.length - 1} title="Move down" style={idx === site.length - 1 ? { opacity: 0.3 } : undefined}><ArrowDown size={14} /></button>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, paddingLeft: 42 }}>
                      <span style={{ fontSize: 11.5, color: '#999', whiteSpace: 'nowrap' }}>Search words</span>
                      <input key={c.name + (searchWords[c.name] || '')} defaultValue={searchWords[c.name] || ''}
                        placeholder={DEFAULT_SEARCH_WORDS[c.name.trim().toLowerCase()] ? `Already: ${DEFAULT_SEARCH_WORDS[c.name.trim().toLowerCase()]}` : 'e.g. flowers, gift'}
                        onBlur={e => saveWords(c.name, e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
                        style={{ flex: 1, minWidth: 0, fontSize: 12.5, padding: '6px 9px', border: '1px solid #e6e6e6', borderRadius: 7, fontFamily: 'inherit' }} />
                    </div>
                    </div>
                  ))}
                </div>
              </Card>
            )
          })()}

          {/* Managed categories */}
          <Card style={{ marginBottom: 16 }}>
            <h3 style={{ fontSize: 13, fontWeight: 600, color: '#0d1b2a', margin: '0 0 16px', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Tag size={14} color="#FFA500" /> Managed Categories
            </h3>
            <p style={{ fontSize: 12, color: '#999', margin: '-8px 0 14px' }}>Collections with toys appear on the website in this order too (the card above shows just those).</p>
            {managed.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '32px 0', color: '#ccc' }}>
                <p style={{ fontSize: 13, marginBottom: 12 }}>No managed categories yet.</p>
                <Button variant="ghost" onClick={seedDefaults}><Plus size={13} /> Seed default categories</Button>
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 8, maxWidth: 640 }}>
                {managed.map((cat, idx) => (
                  <div key={cat.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', border: '1px solid #f0f0f0', borderRadius: 12, transition: 'box-shadow 0.15s' }}
                    onMouseEnter={e => e.currentTarget.style.boxShadow = '0 2px 12px rgba(0,0,0,0.07)'}
                    onMouseLeave={e => e.currentTarget.style.boxShadow = 'none'}>
                    <div style={{ width: 36, height: 36, borderRadius: 10, background: (cat.color || '#FFA500') + '18', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <div style={{ width: 12, height: 12, borderRadius: '50%', background: cat.color || '#FFA500' }} />
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: '#0d1b2a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cat.name}</div>
                      <div style={{ fontSize: 11, color: '#bbb', marginTop: 1 }}>
                        <Package size={10} style={{ display: 'inline', marginRight: 3 }} />
                        {productCounts[cat.name] || 0} product{productCounts[cat.name] !== 1 ? 's' : ''}
                        {categoryRank(cat.name) < KINDS.flatMap(k => k.names).length && <span style={{ marginLeft: 6, background: '#FFF3DC', color: '#b8740a', borderRadius: 99, padding: '1px 7px', fontWeight: 700, fontSize: 10 }}>Shop collection</span>}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                      <button className="icon-btn" onClick={() => moveCat(idx, -1)} disabled={idx === 0} title="Move up" style={idx === 0 ? { opacity: 0.3 } : undefined}><ArrowUp size={13} /></button>
                      <button className="icon-btn" onClick={() => moveCat(idx, 1)} disabled={idx === managed.length - 1} title="Move down" style={idx === managed.length - 1 ? { opacity: 0.3 } : undefined}><ArrowDown size={13} /></button>
                      <button className="icon-btn" onClick={() => openEdit(cat)} title="Edit"><Edit2 size={13} /></button>
                      <button className="icon-btn danger" onClick={() => deleteCat(cat)} title="Delete"><Trash2 size={13} /></button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Legacy categories */}
          {legacy.length > 0 && (
            <Card>
              <h3 style={{ fontSize: 13, fontWeight: 600, color: '#0d1b2a', margin: '0 0 6px', display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertTriangle size={14} color="#f57f17" /> Legacy Categories
              </h3>
              <p style={{ fontSize: 12, color: '#aaa', margin: '0 0 14px' }}>These categories exist in your products but aren't managed. Click to add them.</p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {legacy.map(name => (
                  <div key={name} style={{ display: 'flex', alignItems: 'center', gap: 8, background: '#f8f7f4', border: '1px solid #eee', borderRadius: 99, padding: '5px 12px 5px 8px', fontSize: 12 }}>
                    <span style={{ color: '#666' }}>{name}</span>
                    <span style={{ fontSize: 10, color: '#bbb' }}>{productCounts[name] || 0} products</span>
                    <button onClick={() => importLegacy(name)} style={{ background: '#FFA500', color: '#fff', border: 'none', borderRadius: 99, padding: '2px 8px', fontSize: 10, fontWeight: 600, cursor: 'pointer' }}>Add</button>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </>
      )}

      {/* Add / Edit modal */}
      {modal && (
        <Modal
          title={modal === 'add' ? 'Add category' : `Edit "${modal.name}"`}
          subtitle={modal !== 'add' && productCounts[modal.name] ? `Used by ${productCounts[modal.name]} product(s) — renaming will update them all` : undefined}
          onClose={() => setModal(null)}
          width={440}
        >
          <div style={{ marginBottom: 16 }}>
            <label style={{ fontSize: 11, color: '#888', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', display: 'block', marginBottom: 6 }}>Category name <span style={{ color: '#FFA500' }}>*</span></label>
            <input
              value={form.name}
              onChange={e => setForm(p => ({ ...p, name: e.target.value }))}
              placeholder="e.g. Board Games"
              autoFocus
              style={{ width: '100%', padding: '10px 13px', border: '1px solid #e0e0e0', borderRadius: 9, fontSize: 13, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }}
            />
          </div>
          <div style={{ marginBottom: 22 }}>
            <label style={{ fontSize: 11, color: '#888', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', display: 'block', marginBottom: 8 }}>Color</label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {PRESET_COLORS.map(c => (
                <button key={c} onClick={() => setForm(p => ({ ...p, color: c }))} style={{
                  width: 30, height: 30, borderRadius: 8, background: c, border: form.color === c ? '3px solid #0d1b2a' : '2px solid transparent',
                  cursor: 'pointer', transition: 'transform 0.1s', transform: form.color === c ? 'scale(1.15)' : 'scale(1)',
                }} />
              ))}
            </div>
          </div>
          {/* Preview */}
          <div style={{ background: '#f8f7f4', borderRadius: 10, padding: '12px 14px', marginBottom: 20, display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 34, height: 34, borderRadius: 9, background: form.color + '18', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <div style={{ width: 12, height: 12, borderRadius: '50%', background: form.color }} />
            </div>
            <span style={{ fontSize: 13, fontWeight: 600, color: '#0d1b2a' }}>{form.name || 'Preview'}</span>
          </div>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <Button variant="ghost" onClick={() => setModal(null)}>Cancel</Button>
            <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : modal === 'add' ? 'Add category' : 'Save changes'}</Button>
          </div>
        </Modal>
      )}

      {/* Delete confirm modal */}
      {deleteConfirm && (
        <Modal title="Delete category?" onClose={() => setDeleteConfirm(null)} width={420}>
          <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '14px 16px', marginBottom: 20, fontSize: 13, color: '#b91c1c' }}>
            <strong>"{deleteConfirm.cat.name}"</strong> is used by {deleteConfirm.count} product(s). Deleting it will move those products to "Other".
          </div>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <Button variant="ghost" onClick={() => setDeleteConfirm(null)}>Cancel</Button>
            <Button variant="danger" onClick={confirmDelete}>Delete &amp; move to Other</Button>
          </div>
        </Modal>
      )}

      <Toasts toasts={toast.toasts} />
    </div>
  )
}
