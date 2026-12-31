import React, { useDeferredValue, useEffect, useMemo, useState, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { uploadImage, PRODUCT, savingLabel } from '../lib/uploadImage'
import { localToday } from '../lib/dates'
import { getSettings } from '../lib/settings'
import { logAudit } from '../lib/audit'
import { prepare, similarityPrepared } from '../lib/nameMatch'
import { compressImage, worthCompressing, storagePathFromUrl, isStorageUrl, isDataUrl, isHttpUrl, humanBytes } from '../lib/imageCompress'
import { useVendorDesk, otherName } from '../components/VendorDesk'
import { FormStyles, Segmented } from '../components/FormKit'
import { PageHeader, Card, Button, Input, Select, Modal, Spinner, FormRow, useToast, Toasts, Badge, ImageTile } from '../components/UI'
import {
  Plus, Trash2, Edit2, Search, Building2, Package, Truck,
  Barcode, Upload, Download, FileSpreadsheet,
  ArrowUpDown, CheckCircle, AlertTriangle, X,
  LayoutGrid, List, MoreVertical, Star, Calculator, Images, Minimize2, Phone, Mail, Eye, Wrench, ChevronDown, Table2
} from 'lucide-react'
import JsBarcode from 'jsbarcode'
import QRCode from 'qrcode'
import * as XLSX from 'xlsx'
import JSZip from 'jszip'
import { toNumber } from '../lib/parseNum'
import { loadCategories, ensureCategory } from '../lib/categories'

// A number for the database, or nothing. `whole` rounds to an integer, for the
// columns that count things rather than measure them.
const numOrNull = (v, whole = false) => {
  const n = toNumber(v)
  if (!Number.isFinite(n)) return null
  return whole ? Math.round(n) : n
}

const AVATAR_COLORS = ['#7F77DD','#1D9E75','#FFA500','#378ADD','#E24B4A','#0F6E56']

const CATEGORIES = ['Building & Blocks','Action Figures','Dolls & Plush','Board Games','Outdoor & Sports','Educational','Vehicles & RC','Arts & Crafts','Puzzles','Other']
const AGE_RANGES = ['0–2','3–5','6–8','9–12','12+','18+','All ages']
const UNITS = ['piece','box','set','pack','dozen','kg','litre']
// How many catalog items are drawn before "show more" takes over
const PAGE = 60

// Drawn under a capped list, so it is always clear the rest is there.
function ShowMore({ shown, total, onMore }) {
  if (shown >= total) return null
  const left = total - shown
  return (
    <div style={{ textAlign: 'center', padding: '18px 0 4px' }}>
      <Button variant="ghost" onClick={onMore}>Show {Math.min(left, PAGE)} more</Button>
      <div style={{ fontSize: 11.5, color: '#b8ab97', marginTop: 7 }}>
        Showing {shown} of {total} — search or filter to narrow it down
      </div>
    </div>
  )
}

// Header aliases the importer already understands — any Excel column NOT in this
// set is imported into the product's custom_fields under its original name.
const KNOWN_IMPORT_HEADERS = new Set([
  'product name','product','name','item','item name','product title','title',
  'cost price (usd)','cost price (mvr)','cost price','cost','buying price','purchase price','unit cost','buy price','our price','supplier price',
  'sell price (mvr)','sell price','delivery price','selling price','sale price','retail price','unit price','price','mrp','rate',
  'amount','value',
  'image url','image','photo url','photo','picture url','picture','img url','img',
  'sku','item code','product code','part no','part number','ref',
  'category','cat','type','group','dept','department',
  'brand','make','manufacturer',
  'age range','age','ages','age group',
  'pieces','piece','pcs','piece count','no of pieces',
  'sizes','size','weight','wt',
  'dimensions','dimension','size (cm)','measurements',
  'unit','uom','unit of measure','sold per',
  'description','desc','details','about',
  'tags','tag','labels',
  'notes','note','remarks','remark','comment',
  'quantity','qty','stock','stock qty','stock quantity','in stock','quantity in stock','units',
])

// Ensure a select can display a value imported from Excel even when it isn't one
// of the predefined options (e.g. an unusual age range like "14+" or "8-12").
const withValue = (options, val) =>
  val && !options.includes(val) ? [val, ...options] : options

// Fields compared when re-importing a sheet to decide if an existing product is
// unchanged (duplicate), changed (update) or new.
const COMPARE_KEYS = ['category','brand','age_range','pieces','sizes','weight','dimensions','cost_price','sell_price','unit','description','tags','notes','image_url']
const NUMERIC_KEYS = new Set(['cost_price','sell_price','pieces'])
const normVal = v => (v == null ? '' : String(v).trim())
// Returns the set of field keys that differ between an imported row and an
// existing catalog record (numeric fields compared by value).
function diffFields(row, existing) {
  const changed = new Set()
  for (const k of COMPARE_KEYS) {
    const a = normVal(row[k]), b = normVal(existing[k])
    // A blank cell means "keep what is there", for every column and not just the
    // image — which is what the save does now, so the preview has to say the
    // same. Otherwise it lists a sell price as about to be cleared and then
    // quite rightly does not clear it.
    if (a === '') continue
    if (NUMERIC_KEYS.has(k)) {
      const na = parseFloat(a) || 0, nb = parseFloat(b) || 0
      if (na !== nb) changed.add(k)
    } else if (a !== b) changed.add(k)
  }
  return changed
}

// Pull the offending column name out of a Postgres / PostgREST error message.
// Handles both: column "x" does not exist  AND  Could not find the 'x' column ... in the schema cache
function missingColumn(msg = '') {
  const m = msg.match(/'([a-z_]+)' column/i) || msg.match(/column "?'?([a-z_]+)'?"?/i)
  return m ? m[1] : null
}

// Custom line-art icons (match Inventory cards)
const cash = n => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const BrickIcon = ({ size = 16, color = '#FFA500' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
    <path d="M4 9.5l8-4 8 4v6l-8 4-8-4z" /><path d="M4 9.5l8 4 8-4M12 13.5v6" />
    <ellipse cx="8.5" cy="6.6" rx="1.5" ry="0.9" /><ellipse cx="13" cy="4.7" rx="1.5" ry="0.9" />
  </svg>
)
const CakeIcon = ({ size = 15, color = '#378ADD' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
    <path d="M4 20h16v-7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2z" />
    <path d="M4 15c1.3 1 2.7 1 4 0s2.7-1 4 0 2.7 1 4 0 2.7-1 4 0" /><path d="M8 8V5M12 8V4.5M16 8V5" />
  </svg>
)
function avatarColor(name=''){let h=0;for(let i=0;i<name.length;i++)h=name.charCodeAt(i)+((h<<5)-h);return AVATAR_COLORS[Math.abs(h)%AVATAR_COLORS.length]}
function Avatar({ name, size=34 }){const c=avatarColor(name);return <div style={{width:size,height:size,borderRadius:size>28?10:7,background:c+'18',color:c,display:'flex',alignItems:'center',justifyContent:'center',fontSize:size>28?14:11,fontWeight:700,flexShrink:0}}>{(name||'?').charAt(0).toUpperCase()}</div>}

function genBarcode(name, id) {
  const prefix = '299'
  const hash = (name + (id || Date.now())).split('').reduce((a,c)=>((a<<5)-a+c.charCodeAt(0))|0,0)
  return prefix + Math.abs(hash).toString().padStart(9,'0').slice(0,9)
}

async function renderBarcodeSvg(code) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg')
  JsBarcode(svg, code, { format:'CODE128', width:2, height:50, displayValue:false, margin:0 })
  return new XMLSerializer().serializeToString(svg)
}

async function renderQRDataUrl(code) {
  return QRCode.toDataURL(code, { width:120, margin:1 })
}

export default function SupplierCatalog() {
  const [toolsOpen, setToolsOpen] = useState(false)
  const [comparing, setComparing] = useState(false)   // the vendors side by side, on All vendors
  const [findVendor, setFindVendor] = useState('')
  const [suppliers, setSuppliers] = useState([])
  const [catalog, setCatalog] = useState([])   // supplier_products rows
  const [loading, setLoading] = useState(true)
  const [activeSupplier, setActiveSupplier] = useState(null) // supplier obj
  const [search, setSearch] = useState('')
  // How much of the list is actually drawn. A catalog of thousands rendered in
  // full is what made typing stall — nobody scrolls past the first screenful
  // before narrowing the search anyway.
  const [limit, setLimit] = useState(PAGE)
  const [compareMode, setCompareMode] = useState(false)
  const [inventoryNames, setInventoryNames] = useState(() => new Set()) // normalized inventory product names
  const [inventoryByName, setInventoryByName] = useState(() => new Map()) // normalized name -> { id, stock_qty }
  const [invFilter, setInvFilter] = useState('all') // 'all' | 'missing' | 'present'
  const [addModal, setAddModal] = useState(false)
  const [editItem, setEditItem] = useState(null)
  const EMPTY_FORM = { product_name:'', sku:'', category:'Building & Blocks', brand:'', age_range:'All ages', pieces:'', sizes:'', weight:'', dimensions:'', cost_price:'', cost_usd:'', sell_price:'', unit:'piece', notes:'', description:'', tags:'', image_url:'', images:[], customFields:[] }
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [viewItem, setViewItem] = useState(null)
  const [view, setView] = useState(() => localStorage.getItem('bnj_cat_view') || 'grid')
  const changeView = v => { setView(v); localStorage.setItem('bnj_cat_view', v) }
  const [importModal, setImportModal] = useState(false)
  const [importRows, setImportRows] = useState([])
  const [importLoading, setImportLoading] = useState(false)
  const [barcodePreview, setBarcodePreview] = useState(null) // { item, svgUrl, qrUrl }
  const [selectedIds, setSelectedIds] = useState(new Set())
  const [selectMode, setSelectMode] = useState(false)
  const [poModal, setPoModal] = useState(null) // catalog item to order
  const [poForm, setPoForm] = useState({ qty: 1, unit_cost: '', expected_date: '' })
  const [batchPoModal, setBatchPoModal] = useState(false)
  const [batchPoItems, setBatchPoItems] = useState([])
  const [batchPoDate, setBatchPoDate] = useState('')
  const [batchPoExtras, setBatchPoExtras] = useState([])
  const [favs, setFavs] = useState(() => new Set(JSON.parse(localStorage.getItem('bnj_cat_favs') || '[]')))
  const [favFilter, setFavFilter] = useState(false)
  const [sortMode, setSortMode] = useState(() => localStorage.getItem('bnj_cat_sort') || 'name') // 'name' | 'tag'
  const changeSort = v => { setSortMode(v); localStorage.setItem('bnj_cat_sort', v) }
  const fileRef = useRef()
  // Bulk photo matching: the picked files matched to catalog rows, awaiting review
  const [photoModal, setPhotoModal] = useState(null)   // { rows } | null
  const [photoBusy, setPhotoBusy] = useState(false)
  const [photoProgress, setPhotoProgress] = useState(null)  // { done, total } | null
  // Release the preview object URLs if the page unmounts before the modal closes
  // Compressing photos already uploaded
  const [compressModal, setCompressModal] = useState(null)  // { storage, data, external, none } | null
  const [compressBusy, setCompressBusy] = useState(false)
  const [compressProgress, setCompressProgress] = useState(null)  // { done, total, saved, shrunk, skipped, failed }
  const toast = useToast()
  const desk = useVendorDesk({ vendors: suppliers, catalog, toast, onSaved: reloadVendors,
    onDeleted: id => { setSuppliers(l => l.filter(v => v.id !== id)); setCatalog(l => l.filter(c => c.supplier_id !== id)); setActiveSupplier(null) } })

  useEffect(() => { load() }, [])
  useEffect(() => {
    if (!toolsOpen) return
    const key = e => { if (e.key === 'Escape') setToolsOpen(false) }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [toolsOpen])

  // Photos the shop itself shows. The compressor never touches these: it writes
  // over the same file, and a product page needs the full-size picture.
  const shopPhotos = useRef(new Set())

  // After a vendor is added or changed: only the vendors, so the list keeps its place
  async function reloadVendors() {
    const { data, error } = await supabase.from('suppliers').select('*').order('name')
    if (error || !data) { toast.error('The vendors could not be refreshed'); return }
    const fresh = data.filter(v => !suppliers.some(s => s.id === v.id))
    setSuppliers(data)
    setActiveSupplier(prev => fresh[0] || (prev && data.find(v => v.id === prev.id)) || null)
  }

  async function load() {
    setLoading(true)
    const [s, c, pr] = await Promise.all([
      supabase.from('suppliers').select('*').order('name'),
      supabase.from('supplier_products').select('*').order('product_name'),
      supabase.from('products').select('id, name, stock_qty, photo_url, images'),
    ])
    const sup = s.data || []
    setSuppliers(sup)
    setCatalog(c.data || [])
    syncFavs(c.data || [])
    const prods = pr.data || []
    shopPhotos.current = new Set(prods.flatMap(p => [p.photo_url, ...(Array.isArray(p.images) ? p.images : [])]).filter(Boolean))
    setInventoryNames(new Set(prods.map(p => (p.name || '').toLowerCase().trim()).filter(Boolean)))
    setInventoryByName(new Map(prods.filter(p => p.name).map(p => [p.name.toLowerCase().trim(), { id: p.id, stock_qty: p.stock_qty }])))
    setLoading(false)
  }

  // Favourites are shared across devices via supplier_products.is_favorite.
  // Legacy per-device favourites (localStorage 'bnj_cat_favs') are merged into
  // the database once per device, then the local copy is removed.
  async function syncFavs(items) {
    const dbFavs = new Set(items.filter(i => i.is_favorite).map(i => i.id))
    const validIds = new Set(items.map(i => i.id))
    const local = JSON.parse(localStorage.getItem('bnj_cat_favs') || '[]')
    const toMigrate = local.filter(id => validIds.has(id) && !dbFavs.has(id))
    if (toMigrate.length) {
      const { error } = await supabase.from('supplier_products').update({ is_favorite: true }).in('id', toMigrate)
      if (error) {
        // DB not ready (e.g. is_favorite column missing) — keep local favourites visible and retry next load
        console.warn('Favourite migration failed:', error.message)
        toMigrate.forEach(id => dbFavs.add(id))
        setFavs(dbFavs)
        return
      }
      toMigrate.forEach(id => dbFavs.add(id))
    }
    localStorage.removeItem('bnj_cat_favs')
    setFavs(dbFavs)
  }

  async function toggleFav(id) {
    const willFav = !favs.has(id)
    setFavs(prev => {
      const next = new Set(prev)
      willFav ? next.add(id) : next.delete(id)
      return next
    })
    const { error } = await supabase.from('supplier_products').update({ is_favorite: willFav }).eq('id', id)
    if (error) {
      setFavs(prev => {
        const next = new Set(prev)
        willFav ? next.delete(id) : next.add(id)
        return next
      })
      toast.error('Failed to save favourite: ' + error.message)
    }
  }

  // ── Filter ──────────────────────────────────────────────────────────────────
  const inInventory = item => inventoryNames.has((item.product_name || '').toLowerCase().trim())
  // A catalog runs to thousands of rows, and every keystroke re-filtered, re-sorted
  // and re-rendered all of them. Deferring the search term lets the box update
  // immediately and the list catch up a moment later, interruptibly, so typing
  // never waits for the grid.
  const listSearch = useDeferredValue(search)
  const scopedCatalog = useMemo(() => {
    const q = listSearch.toLowerCase()
    return catalog.filter(item => {
      const matchSupplier = compareMode ? true : (!activeSupplier || item.supplier_id === activeSupplier.id)
      const matchSearch = !q || item.product_name?.toLowerCase().includes(q) || item.sku?.toLowerCase().includes(q)
      return matchSupplier && matchSearch
    })
  }, [catalog, listSearch, compareMode, activeSupplier])
  const missingCount = useMemo(() => scopedCatalog.filter(i => !inInventory(i)).length, [scopedCatalog, inventoryNames]) // eslint-disable-line
  // Sort key: when sorting by tag, use the first tag's letter; if a product has no
  // tag, fall back to its product name so it still slots in alphabetically.
  const sortKey = item => {
    if (sortMode === 'tag') {
      const firstTag = (item.tags || '').split(',')[0].trim()
      if (firstTag) return firstTag.toLowerCase()
    }
    return (item.product_name || '').toLowerCase()
  }
  // Cost sort: numeric on cost price, cheapest or priciest first; items without
  // a cost sink to the bottom (alphabetically among themselves) instead of
  // polluting the top.
  const priceOf = item => (item.cost_price === null || item.cost_price === undefined || item.cost_price === '' ? null : Number(item.cost_price))
  const compareItems = (a, b) => {
    if (sortMode === 'price-asc' || sortMode === 'price-desc') {
      const pa = priceOf(a), pb = priceOf(b)
      if (pa === null && pb === null) return sortKey(a).localeCompare(sortKey(b))
      if (pa === null) return 1
      if (pb === null) return -1
      if (pa !== pb) return sortMode === 'price-asc' ? pa - pb : pb - pa
      return sortKey(a).localeCompare(sortKey(b))
    }
    return sortKey(a).localeCompare(sortKey(b))
  }
  const visibleCatalog = useMemo(() => scopedCatalog.filter(item =>
    (invFilter === 'all' ? true : invFilter === 'missing' ? !inInventory(item) : inInventory(item))
    && (!favFilter || favs.has(item.id))
  ).sort(compareItems), [scopedCatalog, invFilter, favFilter, favs, sortMode, inventoryNames]) // eslint-disable-line
  const pagedCatalog = useMemo(() => visibleCatalog.slice(0, limit), [visibleCatalog, limit])
  // Narrowing the list starts it from the top again
  useEffect(() => { setLimit(PAGE) }, [listSearch, invFilter, favFilter, sortMode, activeSupplier, compareMode])
  const favCountForSupplier = s => catalog.filter(i => i.supplier_id === s.id && favs.has(i.id)).length

  // Dropdown options grow from data: base presets + any value already used by a
  // product (e.g. an age imported from Excel) so it's reusable on every product.
  const ADD_NEW = '__add_new__'
  const uniq = arr => [...new Set(arr.filter(Boolean).map(v => String(v).trim()).filter(Boolean))]
  // Three more full passes over the catalog that only change when it does
  // The categories on the Categories page (only while it has none: the starters and what the catalog uses)
  const [managedCats, setManagedCats] = useState(null)
  useEffect(() => { loadCategories(catalog).then(setManagedCats).catch(() => {}) }, [catalog.length]) // eslint-disable-line
  const dynCategories = useMemo(() => managedCats || uniq([...CATEGORIES, ...catalog.map(c => c.category)]), [managedCats, catalog]) // eslint-disable-line
  const dynAges = useMemo(() => uniq([...AGE_RANGES, ...catalog.map(c => c.age_range)]), [catalog]) // eslint-disable-line
  const dynUnits = useMemo(() => uniq([...UNITS, ...catalog.map(c => c.unit)]), [catalog]) // eslint-disable-line
  // When the user picks "➕ Add new…", prompt for a value and use it
  const pickOrAdd = (field, value, label) => {
    if (value === ADD_NEW) {
      const v = window.prompt(`New ${label}:`)
      if (v && v.trim()) {
        setForm(p => ({ ...p, [field]: v.trim() }))
        // A new category goes on the Categories page, so it's offered everywhere
        if (field === 'category') ensureCategory(v.trim()).then(() => setManagedCats(c => c && !c.includes(v.trim()) ? [...c, v.trim()].sort((a, b) => a.localeCompare(b)) : c))
      }
      return
    }
    setForm(p => ({ ...p, [field]: value }))
  }

  // Group by product name for comparison view
  const { comparedGroups, singleItems } = useMemo(() => {
    const grouped = {}
    visibleCatalog.forEach(item => {
      const key = item.product_name?.trim().toLowerCase()
      if (!grouped[key]) grouped[key] = []
      grouped[key].push(item)
    })
    return {
      comparedGroups: Object.values(grouped).filter(g => g.length > 1).sort((a, b) => b.length - a.length),
      singleItems: Object.values(grouped).filter(g => g.length === 1).map(g => g[0]),
    }
  }, [visibleCatalog])

  // ── Add / Edit ───────────────────────────────────────────────────────────────
  function genSKU(productName, supplierName) {
    const prefix = (supplierName || 'SUP').replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase()
    const suffix = (productName || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase()
    const num = Math.floor(Math.random() * 900 + 100)
    return `${prefix}-${suffix}${num}`
  }

  function openAdd() {
    setForm({ ...EMPTY_FORM })
    setEditItem(null)
    setAddModal(true)
  }

  function openEdit(item) {
    setForm({
      product_name: item.product_name, sku: item.sku||'', category: item.category||'Building & Blocks',
      brand: item.brand||'', age_range: item.age_range||'All ages', pieces: item.pieces||'',
      sizes: item.sizes||'', weight: item.weight||'', dimensions: item.dimensions||'',
      cost_price: item.cost_price||'', cost_usd: item.cost_usd ?? '', sell_price: item.sell_price||'',
      unit: item.unit||'piece', notes: item.notes||'', description: item.description||'',
      tags: item.tags||'', image_url: item.image_url||'',
      images: Array.isArray(item.images) && item.images.length ? item.images : (item.image_url ? [item.image_url] : []),
      customFields: item.custom_fields && typeof item.custom_fields === 'object'
        ? Object.entries(item.custom_fields).map(([key, value]) => ({ key, value: String(value ?? '') }))
        : []
    })
    setEditItem(item)
    setAddModal(true)
  }

  // Several photos per product. The first is the main one (image_url).
  const setPhotos = fn => setForm(p => {
    const images = [...new Set(fn(Array.isArray(p.images) ? p.images : (p.image_url ? [p.image_url] : [])).filter(Boolean))]
    return { ...p, images, image_url: images[0] || '' }
  })
  const [photoUrl, setPhotoUrl] = useState('')
  const [vmPic, setVmPic] = useState(null)        // photo picked in the view window
  function addPhotoUrl() {
    const u = photoUrl.trim()
    if (!/^https?:\/\//i.test(u)) return
    setPhotos(l => [...l, u]); setPhotoUrl('')
  }
  async function uploadPhoto(e) {
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    if (!files.length) return
    setUploading(true)
    let n = 0
    for (const file of files) {
      const { url } = await uploadImage(file, { prefix: 'catalog', preset: PRODUCT })
      if (url) { n++; setPhotos(list => [...list, url]) }
    }
    setUploading(false)
    toast.success(n === 1 ? 'Photo uploaded!' : `${n} photos uploaded!`)
  }

  // ── Bulk photo matching ─────────────────────────────────────────────────────
  // Pick a folder of photos and let filenames find their products. Matching runs
  // against the supplier in view when one is chosen, else the whole catalog, so
  // "Bouquet of Roses.jpg" never lands on another supplier's namesake by mistake.
  // ── Borrowing a photo from another vendor ───────────────────────────────────
  // The same toy is often listed by several suppliers, and usually only one of
  // them bothered with a picture. Rather than hunting for image files, this
  // looks for a product of the same name that another vendor has photographed
  // and offers to point this one at the same picture. Nothing is changed until
  // each match is confirmed.
  const MATCH_SURE = 0.999   // identical once punctuation and case are ignored
  const MATCH_LIKELY = 0.6

  function findVendorPhotoMatches() {
    const supName = id => suppliers.find(s => s.id === id)?.name || 'No vendor'
    // Only fill the gaps, and only from a *different* vendor — a photo already
    // on this vendor's own product is not news.
    const targets = (activeSupplier ? catalog.filter(c => c.supplier_id === activeSupplier.id) : catalog)
      .filter(c => !c.image_url)
    const sources = catalog.filter(c => c.image_url)
    if (!targets.length) { toast.info('Every product here already has a photo'); return }
    if (!sources.length) { toast.error('No product anywhere in the catalog has a photo to copy'); return }

    // Names are tidied once each rather than inside the loop below, which
    // compares every gap against every photographed product.
    const prepped = sources.map(s => ({ s, p: prepare(s.product_name) }))
    const rows = []
    targets.forEach(t => {
      const tp = prepare(t.product_name)
      let best = null
      for (const { s, p } of prepped) {
        if (s.supplier_id === t.supplier_id) continue      // same vendor — not a cross-match
        const score = similarityPrepared(tp, p)
        if (score >= MATCH_LIKELY && (!best || score > best.score)) best = { source: s, score }
      }
      if (!best) return
      rows.push({
        id: t.id,
        name: t.product_name,
        vendor: supName(t.supplier_id),
        sourceId: best.source.id,
        sourceName: best.source.product_name,
        sourceVendor: supName(best.source.supplier_id),
        url: best.source.image_url,
        score: best.score,
        exact: best.score >= MATCH_SURE,
        // An identical name is safe to tick; anything looser is offered but left
        // for a person to agree with.
        enabled: best.score >= MATCH_SURE,
      })
    })
    if (!rows.length) { toast.info('No product without a photo matches one that another vendor has photographed'); return }
    rows.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    setPhotoModal({ rows })
  }

  function setPhotoRow(id, patch) {
    setPhotoModal(m => ({ ...m, rows: m.rows.map(r => r.id === id ? { ...r, ...patch } : r) }))
  }

  function closePhotoModal() { setPhotoModal(null); setPhotoProgress(null) }

  async function applyPhotoMatches() {
    const todo = photoModal.rows.filter(r => r.enabled)
    if (!todo.length) { toast.error('Nothing confirmed to apply'); return }
    setPhotoBusy(true); setPhotoProgress({ done: 0, total: todo.length })
    let ok = 0, failed = 0
    for (const r of todo) {
      // Both products point at the same stored picture. Nothing is copied or
      // re-uploaded, so this costs no extra storage.
      const { error } = await supabase.from('supplier_products').update({ image_url: r.url }).eq('id', r.id)
      if (error) failed++; else ok++
      setPhotoProgress(p => ({ ...p, done: p.done + 1 }))
    }
    setPhotoBusy(false)
    if (ok) logAudit('update', 'supplier_products', `Photos borrowed from other vendors — ${ok}`, { applied: ok, failed })
    toast[failed ? 'info' : 'success'](`${ok} photo${ok === 1 ? '' : 's'} set${failed ? `, ${failed} failed` : ''}`)
    closePhotoModal()
    load()
  }

  // ── Compressing photos already uploaded ─────────────────────────────────────
  // Report what's there first, then re-save each photo smaller over the original,
  // which keeps its link and so keeps every product pointing at it working.
  function openCompress() {
    let storage = 0, data = 0, external = 0, none = 0
    catalog.forEach(c => {
      const u = c.image_url
      if (!u) none++
      else if (isStorageUrl(u)) storage++
      else if (isDataUrl(u)) data++
      else if (isHttpUrl(u)) external++
      else none++
    })
    setCompressProgress(null)
    setCompressModal({ storage, data, external, none })
  }

  async function runCompress() {
    // Only what lives in our own storage or is pasted-in base64 can be shrunk;
    // an external link belongs to another site and is left alone.
    const items = catalog.filter(c => (isStorageUrl(c.image_url) || isDataUrl(c.image_url)) && !shopPhotos.current.has(c.image_url))
    if (!items.length) { toast.info('Nothing to compress'); return }
    setCompressBusy(true)
    let done = 0, saved = 0, shrunk = 0, skipped = 0, failed = 0
    const tick = () => setCompressProgress({ done, total: items.length, saved, shrunk, skipped, failed })
    tick()
    for (const it of items) {
      try {
        const resp = await fetch(it.image_url)
        if (!resp.ok) throw new Error('fetch failed')
        const orig = await resp.blob()
        const before = orig.size
        if (!worthCompressing(before)) { skipped++ }
        else {
          const { blob } = await compressImage(orig, PRODUCT)
          // Only keep it if it actually saved something worth the quality cost
          if (blob.size < before * 0.9) {
            const path = storagePathFromUrl(it.image_url)
            if (path) {
              // Overwrite the same object — the URL, and every product on it, is unchanged
              const { error } = await supabase.storage.from('uploads').upload(path, blob, { upsert: true, contentType: 'image/jpeg' })
              if (error) throw error
            } else {
              // A base64 image lived in the database — move it to storage and repoint
              const fileName = `catalog-${it.id}-${Date.now()}.jpg`
              const { error } = await supabase.storage.from('uploads').upload(fileName, blob, { upsert: true, contentType: 'image/jpeg' })
              if (error) throw error
              const url = supabase.storage.from('uploads').getPublicUrl(fileName).data.publicUrl
              const { error: upErr } = await supabase.from('supplier_products').update({ image_url: url }).eq('id', it.id)
              if (upErr) throw upErr
            }
            saved += before - blob.size; shrunk++
          } else { skipped++ }
        }
      } catch { failed++ }
      done++; tick()
    }
    setCompressBusy(false)
    if (shrunk) logAudit('update', 'supplier_products', `Compressed ${shrunk} photos`, { shrunk, savedBytes: saved, skipped, failed })
    toast[failed ? 'info' : 'success'](`${shrunk} photo${shrunk === 1 ? '' : 's'} compressed · ${humanBytes(saved)} saved${failed ? ` · ${failed} couldn't be read` : ''}`)
    load()
  }

  async function save() {
    if (!form.product_name.trim()) { toast.error('Product name is required'); return }
    const supplierId = editItem?.supplier_id || activeSupplier?.id
    if (!supplierId) { toast.error('Select a supplier first'); return }
    const supplier = suppliers.find(s => s.id === supplierId)
    const barcode = editItem?.barcode || genBarcode(form.product_name, supplierId)
    const sku = form.sku.trim() || genSKU(form.product_name, supplier?.name)
    setSaving(true)
    const payload = {
      supplier_id: supplierId,
      supplier_name: supplier?.name || '',
      product_name: form.product_name.trim(),
      sku,
      category: form.category.trim() || null,
      brand: form.brand?.trim() || null,
      age_range: form.age_range || null,
      pieces: form.pieces === '' || form.pieces == null ? null : parseInt(form.pieces) || null,
      sizes: form.sizes?.trim() || null,
      weight: form.weight?.trim() || null,
      dimensions: form.dimensions?.trim() || null,
      cost_price: form.cost_price === '' || form.cost_price == null ? null : (parseFloat(form.cost_price) || 0),
      // Typed in dollars: the dollar amount is kept, and the MVR cost follows the
      // rate. Typed in MVR: it is MVR-native and no longer rate-driven.
      cost_usd: form.cost_usd === '' || form.cost_usd == null ? null : (parseFloat(form.cost_usd) || null),
      sell_price: form.sell_price === '' || form.sell_price == null ? null : (parseFloat(form.sell_price) || 0),
      unit: form.unit || 'piece',
      notes: form.notes.trim() || null,
      description: form.description?.trim() || null,
      tags: form.tags?.trim() || null,
      barcode,
      image_url: (form.images?.[0] || form.image_url || '').trim() || null,
      images: Array.isArray(form.images) && form.images.length ? form.images : null,
    }
    // Custom fields: collapse the editable [{key,value}] list into an object
    const customObj = {}
    ;(form.customFields || []).forEach(({ key, value }) => {
      const k = (key || '').trim()
      if (k) customObj[k] = value
    })
    payload.custom_fields = Object.keys(customObj).length ? customObj : null
    const doSave = pl => editItem
      ? supabase.from('supplier_products').update(pl).eq('id', editItem.id)
      : supabase.from('supplier_products').insert(pl)
    let { error } = await doSave(payload)
    // Gracefully drop any column the DB doesn't have yet
    while (error && /column .* does not exist|could not find/i.test(error.message || '')) {
      const col = missingColumn(error.message)
      if (!col || !(col in payload)) break
      delete payload[col]
      const retry = await doSave(payload); error = retry.error
    }
    setSaving(false)
    if (error) { toast.error('Failed to save: ' + error.message); return }

    // Keep open order analyses in step with the catalog — one way only. An edit to
    // a catalog product's cost or details flows into every draft analysis whose
    // lines reference it; nothing an analysis does ever flows back here. Converted
    // analyses are history and keep the prices they were ordered at.
    if (editItem) {
      try {
        const { data: openA } = await supabase.from('order_analyses').select('id, status, usd_rate')
        const openDrafts = (openA || []).filter(a => a.status !== 'converted')
        if (openDrafts.length) {
          const openIds = openDrafts.map(a => a.id)
          // Details flow straight through to every draft line.
          const syncPatch = {
            product_name: payload.product_name, sku: payload.sku,
            category: payload.category, brand: payload.brand,
            sizes: payload.sizes, image_url: payload.image_url,
          }
          let { error: sErr } = await supabase.from('order_analysis_items').update(syncPatch).eq('supplier_product_id', editItem.id).in('analysis_id', openIds)
          // Drop any column this DB doesn't have and retry, like the save above.
          while (sErr && /column .* does not exist|could not find/i.test(sErr.message || '')) {
            const col = missingColumn(sErr.message)
            if (!col || !(col in syncPatch)) break
            delete syncPatch[col]
            sErr = (await supabase.from('order_analysis_items').update(syncPatch).eq('supplier_product_id', editItem.id).in('analysis_id', openIds)).error
          }
          // Cost flows in at each draft's OWN dollar rate — a draft keeps the rate it
          // was priced at, so the same product lands at a different MVR per batch.
          const settingsRate = Number(getSettings().usdRate) || 15.42
          const cp = payload.cost_price == null ? NaN : Number(payload.cost_price)
          const recorded = (payload.cost_usd == null || payload.cost_usd === '') ? NaN : Number(payload.cost_usd)
          const dollars = isFinite(recorded) ? recorded : (isFinite(cp) && settingsRate > 0 ? cp / settingsRate : NaN)
          for (const a of openDrafts) {
            const draftRate = Number(a.usd_rate) || settingsRate
            const unit = isFinite(dollars) ? Math.round(dollars * draftRate * 100) / 100 : (isFinite(cp) ? cp : 0)
            await supabase.from('order_analysis_items').update({ unit_cost: unit }).eq('supplier_product_id', editItem.id).eq('analysis_id', a.id)
          }
        }
      } catch { /* best-effort — a sync hiccup must never block the catalog save */ }
    }

    toast.success(editItem ? 'Updated!' : 'Product added to catalog!')
    setAddModal(false)
    load()
  }

  async function del(item) {
    if (!window.confirm(`Delete "${item.product_name}" from catalog?`)) return
    const { error } = await supabase.from('supplier_products').delete().eq('id', item.id)
    if (error) { toast.error('Not deleted: ' + error.message); return }
    toast.success('Deleted')
    load()
  }

  async function deleteSelected() {
    if (selectedIds.size === 0) return
    if (!window.confirm(`Delete ${selectedIds.size} product(s)?`)) return
    const { error } = await supabase.from('supplier_products').delete().in('id', [...selectedIds])
    if (error) { toast.error('Not deleted: ' + error.message); return }
    toast.success(`Deleted ${selectedIds.size} products`)
    setSelectedIds(new Set())
    load()
  }

  function toggleSelect(id) {
    setSelectedIds(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
  }

  function toggleSelectAll() {
    if (selectedIds.size === visibleCatalog.length) setSelectedIds(new Set())
    else setSelectedIds(new Set(visibleCatalog.map(i => i.id)))
  }

  function exitSelectMode() {
    setSelectMode(false)
    setSelectedIds(new Set())
  }

  // Send the selected products to the Order Analysis page instead of ordering
  // straight away — the numbers get checked there before anything is committed.
  async function analyzeSelected() {
    const chosen = catalog.filter(i => selectedIds.has(i.id))
    if (!chosen.length) return
    setSaving(true)
    const supplierId = chosen[0].supplier_id || activeSupplier?.id || null
    const supplierName = chosen[0].supplier_name || suppliers.find(s => s.id === supplierId)?.name || ''
    const { data, error } = await supabase.from('order_analyses').insert({
      name: `${supplierName || 'Order'} — ${localToday()}`,
      supplier_id: supplierId, supplier_name: supplierName,
      status: 'draft', target_margin: 40, extra_costs: [],
    }).select()
    if (error || !data?.[0]) {
      setSaving(false)
      toast.error('Could not start the analysis: ' + (error?.message || 'unknown error'))
      return
    }
    const analysis = data[0]
    const records = chosen.map((c, n) => {
      const inv = inventoryByName.get((c.product_name || '').toLowerCase().trim())
      return {
        analysis_id: analysis.id, source: 'catalog', supplier_product_id: c.id,
        product_id: inv?.id || null, product_name: c.product_name, sku: c.sku || null,
        category: c.category || null, brand: c.brand || null, image_url: c.image_url || null,
        qty: 1, unit_cost: parseFloat(c.cost_price) || 0, sell_price: parseFloat(c.sell_price) || 0,
        current_stock: inv ? Number(inv.stock_qty) || 0 : null, sort_order: n,
      }
    })
    const { error: itemErr } = await supabase.from('order_analysis_items').insert(records)
    setSaving(false)
    if (itemErr) { toast.error('Failed: ' + itemErr.message); return }
    // The Order Analysis page opens whichever analysis is stashed here
    localStorage.setItem('bnj_open_analysis', analysis.id)
    exitSelectMode()
    toast.success(`Analysing ${records.length} product${records.length > 1 ? 's' : ''}…`)
    window.dispatchEvent(new CustomEvent('bnj-navigate', { detail: 'order-analysis' }))
  }

  function openBatchPO() {
    const items = catalog.filter(i => selectedIds.has(i.id)).map(i => ({
      ...i,
      qty: 1,
      order_cost: i.cost_price || ''
    }))
    setBatchPoItems(items)
    setBatchPoDate('')
    setBatchPoExtras([])
    setBatchPoModal(true)
  }

  async function saveBatchPO() {
    if (batchPoItems.length === 0) return
    setSaving(true)
    const orderDate = localToday()
    // Single batch_id groups everything into one purchase order — one invoice, arrives once.
    const batchId = (window.crypto?.randomUUID?.() || `b${Date.now()}${Math.random().toString(36).slice(2, 8)}`)
    const records = batchPoItems.map(item => {
      const supplier = suppliers.find(s => s.id === item.supplier_id)
      return {
        supplier_id: item.supplier_id || null,
        supplier_name: item.supplier_name || supplier?.name || '',
        product_id: null,
        product_name: item.product_name,
        qty: parseInt(item.qty) || 1,
        unit_cost: parseFloat(item.order_cost) || 0,
        status: 'pending',
        order_date: orderDate,
        expected_date: batchPoDate || null,
        image_url: item.image_url || null,
        batch_id: batchId,
        notes: `From supplier catalog — SKU: ${item.sku || 'N/A'}`,
      }
    })
    // Extra costs (shipping, fees) become their own grouped line items — one shared payment.
    const supplierName = batchPoItems[0]?.supplier_name || suppliers.find(s => s.id === batchPoItems[0]?.supplier_id)?.name || ''
    const costRecords = (batchPoExtras || [])
      .filter(c => Number(c.amount) > 0)
      .map(c => ({
        supplier_id: batchPoItems[0]?.supplier_id || null,
        supplier_name: supplierName,
        product_id: null,
        product_name: c.type === 'Other' ? (c.label || 'Other cost') : c.type,
        qty: 1,
        unit_cost: parseFloat(c.amount),
        status: 'pending',
        order_date: orderDate,
        expected_date: batchPoDate || null,
        cost_type: 'extra',
        batch_id: batchId,
      }))
    let { error } = await supabase.from('purchase_orders').insert([...records, ...costRecords])
    // Gracefully retry if optional columns (batch_id / cost_type) don't exist yet
    while (error && /column .* does not exist|could not find/i.test(error.message || '')) {
      const col = (error.message.match(/column "?([a-z_]+)"?/i) || [])[1]
      if (!col) break
      ;[...records, ...costRecords].forEach(r => { delete r[col] })
      const retry = await supabase.from('purchase_orders').insert([...records, ...costRecords]); error = retry.error
    }
    setSaving(false)
    if (error) { toast.error('Failed: ' + error.message); return }
    toast.success(`Batch order created — ${records.length} item${records.length > 1 ? 's' : ''}${costRecords.length ? ` + ${costRecords.length} cost${costRecords.length > 1 ? 's' : ''}` : ''}`)
    setBatchPoModal(false)
    exitSelectMode()
  }

  function openPO(item) {
    setPoForm({ qty: 1, unit_cost: item.cost_price || '', expected_date: '' })
    setPoModal(item)
  }

  async function createPO() {
    if (!poModal) return
    const supplier = suppliers.find(s => s.id === poModal.supplier_id)
    if (!supplier) { toast.error('Supplier not found'); return }
    setSaving(true)
    const { error } = await supabase.from('purchase_orders').insert({
      supplier_id: supplier.id,
      supplier_name: supplier.name,
      product_id: null,
      product_name: poModal.product_name,
      qty: parseInt(poForm.qty) || 1,
      unit_cost: parseFloat(poForm.unit_cost) || 0,
      status: 'pending',
      expected_date: poForm.expected_date || null,
      image_url: poModal.image_url || null,
      notes: `From supplier catalog — SKU: ${poModal.sku || 'N/A'}`,
    })
    setSaving(false)
    if (error) { toast.error('Failed: ' + error.message); return }
    toast.success('Purchase order created!')
    setPoModal(null)
  }

  // ── Barcode preview ──────────────────────────────────────────────────────────
  async function showBarcode(item) {
    const code = item.barcode || genBarcode(item.product_name, item.id)
    const svgStr = await renderBarcodeSvg(code)
    const svgUrl = 'data:image/svg+xml;base64,' + btoa(svgStr)
    const qrUrl = await renderQRDataUrl(code)
    setBarcodePreview({ item, svgUrl, qrUrl, code })
  }

  async function downloadPdf(preview) {
    // Convert SVG barcode data URL → PNG via canvas (jsPDF can't embed SVG directly)
    const barcodePng = await new Promise((resolve) => {
      const img = new Image()
      img.onload = () => {
        const c = document.createElement('canvas')
        c.width = img.naturalWidth || 400; c.height = img.naturalHeight || 100
        const ctx = c.getContext('2d')
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height)
        ctx.drawImage(img, 0, 0)
        resolve(c.toDataURL('image/png'))
      }
      img.onerror = () => resolve(null)
      img.src = preview.svgUrl
    })

    const { jsPDF } = await import('jspdf')
    // Label: 85mm wide × 110mm tall
    const doc = new jsPDF({ unit: 'mm', format: [85, 110] })

    // Header bar
    doc.setFillColor(13, 27, 42)
    doc.rect(0, 0, 85, 14, 'F')
    doc.setTextColor(255, 165, 0)
    doc.setFontSize(8); doc.setFont('helvetica', 'bold')
    doc.text("BRICK'S & JOY", 4, 9)
    doc.setTextColor(180, 180, 180)
    doc.setFontSize(6); doc.setFont('helvetica', 'normal')
    doc.text('SUPPLIER LABEL', 60, 9)

    // Barcode
    if (barcodePng) doc.addImage(barcodePng, 'PNG', 6, 17, 73, 20)

    // Code text
    doc.setTextColor(160, 160, 160); doc.setFontSize(6)
    doc.text(preview.code, 42.5, 40, { align: 'center' })

    // Divider
    doc.setDrawColor(240, 240, 240); doc.line(4, 43, 81, 43)

    // Product name
    doc.setTextColor(13, 27, 42); doc.setFontSize(10); doc.setFont('helvetica', 'bold')
    const name = (preview.item.product_name || '').slice(0, 36)
    doc.text(name, 4, 51)

    // Supplier
    if (preview.item.supplier_name) {
      doc.setTextColor(150, 150, 150); doc.setFontSize(7); doc.setFont('helvetica', 'normal')
      doc.text(preview.item.supplier_name, 4, 57)
    }

    // Price pill (left) + QR code (right)
    if (preview.item.sell_price) {
      doc.setFillColor(13, 27, 42)
      doc.roundedRect(4, 64, 40, 11, 2, 2, 'F')
      doc.setTextColor(255, 165, 0); doc.setFontSize(9); doc.setFont('helvetica', 'bold')
      doc.text('MVR ' + Number(preview.item.sell_price).toFixed(2), 24, 71.5, { align: 'center' })
    }
    // QR code (top-right of label bottom section)
    doc.addImage(preview.qrUrl, 'PNG', 58, 60, 23, 23)

    doc.save(`label-${preview.code}.pdf`)
  }

  // ── Excel export ──────────────────────────────────────────────────────────────
  // Downloads the current products in the same column format the importer reads,
  // so the sheet can be edited and re-uploaded — only changed/new rows are applied.
  function exportExcel() {
    // What you see is what you export: the active filters (favourites,
    // inventory status, search) and sort order all apply to the sheet.
    const rows = visibleCatalog
    if (!rows.length) { toast.error('No products to export'); return }
    // Expand any custom fields into their own columns so they round-trip too.
    const customKeys = [...new Set(rows.flatMap(r => (r.custom_fields ? Object.keys(r.custom_fields) : [])))]
    // Costs are stored in MVR but the sheet is written in USD to match the import
    // template — convert back so the file round-trips (edit → re-upload → MVR again).
    const usdRate = Number(getSettings().usdRate) || 0
    const toUsd = mvr => {
      const n = mvr === '' || mvr == null ? NaN : Number(mvr)
      if (isNaN(n) || usdRate <= 0) return mvr ?? ''
      return Math.round((n / usdRate) * 100) / 100
    }
    const data = rows.map(r => {
      const row = {
        'Product Name': r.product_name || '',
        'SKU': r.sku || '',
        'Category': r.category || '',
        'Brand': r.brand || '',
        'Age Range': r.age_range || '',
        'Pieces': r.pieces ?? '',
        'Sizes': r.sizes || '',
        'Weight': r.weight || '',
        'Dimensions': r.dimensions || '',
        'Cost Price (USD)': (r.cost_usd != null && r.cost_usd !== '') ? Number(r.cost_usd) : toUsd(r.cost_price),
        'Sell Price (MVR)': r.sell_price ?? '',
        'Unit': r.unit || '',
        'Description': r.description || '',
        'Tags': r.tags || '',
        'Notes': r.notes || '',
        // Only export real web links; embedded/base64 images would blow past Excel's
        // cell limit. A blank cell is read as "keep the existing image" on re-upload.
        'Image URL': /^https?:\/\//i.test(r.image_url || '') ? r.image_url : '',
      }
      customKeys.forEach(k => { row[k] = r.custom_fields?.[k] ?? '' })
      return row
    })
    const ws = XLSX.utils.json_to_sheet(data)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Catalog')
    const who = activeSupplier ? activeSupplier.name.replace(/[^\w]+/g, '_') : 'all-suppliers'
    const suffix = favFilter ? '-favourites' : ''
    XLSX.writeFile(wb, `supplier-catalog-${who}${suffix}-${localToday()}.xlsx`)
    toast.success(`Exported ${rows.length} product${rows.length === 1 ? '' : 's'}${favFilter ? ' (favourites only)' : ''}`)
  }

  // ── Excel import ──────────────────────────────────────────────────────────────
  async function handleFileImport(e) {
    const file = e.target.files[0]
    if (!file) return
    e.target.value = ''
    setImportLoading(true)
    setImportModal(true)

    const isImage = file.type.startsWith('image/')
    if (isImage) {
      setImportRows([{ _image: true, _file: URL.createObjectURL(file) }])
      setImportLoading(false)
      return
    }

    // Supplier costs are quoted in USD in the template; convert to MVR on import
    // using the rate saved in Settings so inventory always stores/shows MVR.
    const usdRate = Number(getSettings().usdRate) || 0

    const buf = await file.arrayBuffer()

    const wb = XLSX.read(buf, { type: 'array' })
    const ws = wb.Sheets[wb.SheetNames[0]]
    const rows = XLSX.utils.sheet_to_json(ws, { defval: '' })
    // Header row is first row of the sheet (sheetStartRow is 1-indexed)
    const sheetStartRow = ws['!ref'] ? parseInt(ws['!ref'].match(/\d+/)?.[0] || 1) : 1

    // Extract embedded images, map each to its data row via drawing XML anchors
    let rowImageMap = {}
    try {
      const zip = await JSZip.loadAsync(buf)

      // Convert all media files to base64 data URLs (persist across reloads)
      const toDataUrl = blob => new Promise(res => {
        const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob)
      })
      const mediaData = {}
      await Promise.all(
        Object.keys(zip.files)
          .filter(n => /^xl\/media\//i.test(n) && !zip.files[n].dir)
          .map(async n => {
            const blob = await zip.files[n].async('blob')
            mediaData[n.split('/').pop()] = await toDataUrl(blob)
          })
      )

      // Parse rels file: rId → media filename
      // e.g. Id="rId1" Target="../media/image1.png"
      const ridToFile = {}
      const relsFile = zip.files['xl/drawings/_rels/drawing1.xml.rels']
      if (relsFile) {
        const txt = await relsFile.async('string')
        const relMatches = [...txt.matchAll(/Id="(rId\d+)"[^>]*Target="[^"]*\/([^"\/]+)"/g)]
        relMatches.forEach(([,id,fname]) => { ridToFile[id] = fname })
      }

      // Parse drawing XML using pure regex (namespaces stripped by matching `:row>`, `embed=`)
      const drawFile = zip.files['xl/drawings/drawing1.xml']
      if (drawFile) {
        const xml = await drawFile.async('string')
        // Split into per-anchor blocks
        const blocks = xml.split(/<[^:>]+:(?:two|one)CellAnchor[\s>]/)
        blocks.slice(1).forEach(block => {
          // From row: first <*:row> inside <*:from>...</*:from>
          const fromM = block.match(/:from>([\s\S]*?)\/:from>|:from>([\s\S]*?)<[^:]+:to>/)
          const fromBlock = fromM?.[1] || fromM?.[2] || block
          const rowM = fromBlock.match(/:row>(\d+)</)
          // rId: embed="rIdX" or r:embed="rIdX"
          const ridM = block.match(/embed="(rId\d+)"/)
          if (!rowM || !ridM) return
          const xmlRow = parseInt(rowM[1])          // 0-indexed
          const dataIdx = xmlRow - sheetStartRow    // subtract header rows
          const fname = ridToFile[ridM[1]]
          if (fname && mediaData[fname] && dataIdx >= 0 && !rowImageMap[dataIdx]) {
            rowImageMap[dataIdx] = mediaData[fname]
          }
        })
      }

      // Fallback: positional (if drawing XML gave nothing)
      if (Object.keys(rowImageMap).length === 0) {
        Object.keys(zip.files)
          .filter(n => /^xl\/media\/image\d+\./i.test(n))
          .sort((a,b) => parseInt(a.match(/(\d+)\./)?.[1]||0) - parseInt(b.match(/(\d+)\./)?.[1]||0))
          .forEach((path, i) => {
            const fname = path.split('/').pop()
            if (mediaData[fname]) rowImageMap[i] = mediaData[fname]
          })
      }
    } catch (e) {
      console.warn('Image extraction:', e)
    }

    const mapped = rows.map((row, idx) => {
      const get = (...names) => {
        for (const n of names) {
          const k = Object.keys(row).find(k => k.toLowerCase().trim() === n)
          if (k && row[k] !== '' && row[k] !== undefined) return String(row[k]).trim()
        }
        return ''
      }
      const productName = get('product name','product','name','item','item name','product title','title')
      // getWithKey returns [value, matchedHeader] so we can tell a USD column from
      // an MVR one and only convert the dollars.
      // Exact header first, then any header that merely contains one of the
      // names. A supplier writes "cost (mvr)" or "Unit Cost USD" at least as
      // often as "Cost Price", and an exact list will never be finished — a real
      // sheet headed "cost (mvr)" matched nothing at all, so its costs were read
      // as blank and the whole catalog came in priced at nothing.
      //
      // Returns the header actually found, not the name we went looking for, so
      // the currency can be read off what the supplier wrote.
      const getWithKey = (...names) => {
        const keys = Object.keys(row)
        const norm = k => k.toLowerCase().trim()
        const filled = k => row[k] !== '' && row[k] !== undefined && row[k] !== null
        for (const n of names) {
          const k = keys.find(k => norm(k) === n && filled(k))
          if (k) return [String(row[k]).trim(), norm(k)]
        }
        for (const n of names) {
          const k = keys.find(k => norm(k).includes(n) && filled(k))
          if (k) return [String(row[k]).trim(), norm(k)]
        }
        return ['', '']
      }
      const [costRaw, costHeader] = getWithKey('cost price (usd)','cost price (mvr)','cost price','cost','buying price','purchase price','unit cost','buy price','our price','supplier price')
      // Costs are quoted in USD (the template and supplier sheets), so convert to
      // MVR using the Settings rate. But a column explicitly labelled MVR — e.g. a
      // catalog export re-imported — is already MVR and must NOT be converted.
      // Which currency this column is in, and the cost of getting it wrong is a
      // factor of fifteen either way.
      //
      // The header usually says — "cost (mvr)", "Cost Price (USD)". When it does
      // not, the cell very often does: a supplier sheet writes "MVR 354.66" in
      // the cell itself, currency and all. An explicit USD header settles it;
      // failing that, either the header or the value saying rufiyaa settles it;
      // failing both, dollars, which is what the template documents and what
      // these sheets have always been.
      const saysMvr = s => /\bmvr\b|rufiyaa|\brf\b/i.test(String(s))
      const saysUsd = s => /\busd\b|\$|dollar/i.test(String(s))
      const costIsMvr = saysUsd(costHeader) ? false : (saysMvr(costHeader) || saysMvr(costRaw))
      // toNumber, not parseFloat: a sheet writes "1,250" or "$80" as often as it
      // writes 80, and parseFloat stops at the first character it cannot read —
      // so "1,250" became 1, and then MVR 15.42 once the dollar rate was applied.
      const costUsdNum = toNumber(costRaw)
      const doConvert = !costIsMvr && !isNaN(costUsdNum) && usdRate > 0
      const cost = doConvert
        ? String(Math.round(costUsdNum * usdRate * 100) / 100)
        // Not converted — but still worth storing as the number it is, rather
        // than the text it arrived as.
        : (Number.isFinite(toNumber(costRaw)) ? String(toNumber(costRaw)) : costRaw)
      const sell = get('sell price (mvr)','sell price','delivery price','selling price','sale price','retail price','unit price','price','mrp','rate')
      const onlyPrice = get('amount','value')
      // Image URL column takes priority (guaranteed correct match); fallback to embedded image by row
      const imageUrl = get('image url','image','photo url','photo','picture url','picture','img url','img')
        || rowImageMap[idx] || ''
      // Any column not understood above is captured as a custom field
      const custom = {}
      Object.keys(row).forEach(k => {
        const norm = k.toLowerCase().trim()
        if (!norm || KNOWN_IMPORT_HEADERS.has(norm)) return
        const val = row[k]
        if (val === '' || val == null) return
        custom[k.trim()] = String(val).trim()
      })
      return {
        product_name: productName,
        sku: (() => { const v = get('sku','item code','product code','part no','part number','ref'); return v && /\D/.test(v) ? v : '' })(),
        category: get('category','cat','type','group','dept','department'),
        brand: get('brand','make','manufacturer'),
        age_range: get('age range','age','ages','age group'),
        pieces: get('pieces','piece','pcs','piece count','no of pieces'),
        sizes: get('sizes','size'),
        weight: get('weight','wt'),
        dimensions: get('dimensions','dimension','size (cm)','measurements'),
        cost_price: cost || '',
        cost_usd: doConvert ? costRaw : '',
        sell_price: sell || onlyPrice || '',
        unit: get('unit','uom','unit of measure','sold per') || 'piece',
        description: get('description','desc','details','about'),
        tags: get('tags','tag','labels'),
        notes: get('notes','note','remarks','remark','comment') || '',
        image_url: imageUrl,
        // Inventory stock quantity (blank = leave stock unchanged on import)
        stock_qty: get('quantity', 'qty', 'stock', 'stock qty', 'stock quantity', 'in stock', 'quantity in stock', 'units'),
        custom_fields: Object.keys(custom).length ? custom : null,
        _selected: true,
      }
    }).filter(r => r.product_name)

    // Diff against products already saved for this supplier so a re-imported
    // sheet detects duplicates (unchanged → deselected), changes (highlighted &
    // updated) and brand-new rows (added).
    const existing = activeSupplier ? catalog.filter(c => c.supplier_id === activeSupplier.id) : []
    const existingByName = new Map(existing.map(c => [(c.product_name || '').toLowerCase().trim(), c]))
    const annotated = mapped.map(r => {
      const match = existingByName.get((r.product_name || '').toLowerCase().trim())
      if (!match) return { ...r, _status: 'new', _selected: true }
      const changed = diffFields(r, match)
      if (changed.size === 0) return { ...r, _status: 'duplicate', _existingId: match.id, _selected: false }
      return { ...r, _status: 'updated', _existingId: match.id, _changed: [...changed], _old: match, _selected: true }
    })

    setImportRows(annotated)
    setImportLoading(false)
  }

  async function confirmImport() {
    if (!activeSupplier) { toast.error('Select a supplier first'); return }
    const rows = importRows.filter(r => r._selected && r.product_name)
    if (rows.length === 0) { toast.error('Nothing selected to import'); return }
    setSaving(true)

    // Shared field payload for both insert and update.
    const fields = r => ({
      product_name: r.product_name,
      category: r.category || null,
      brand: r.brand || null,
      age_range: r.age_range || null,
      // Everything numeric goes through toNumber, because these values came out
      // of somebody's spreadsheet and may still be carrying a comma, a currency
      // symbol or a stray space. A cell that is not a number at all stores as
      // null rather than as whatever parseFloat made of its first character.
      pieces: numOrNull(r.pieces, true),
      sizes: r.sizes || null,
      weight: r.weight || null,
      dimensions: r.dimensions || null,
      cost_price: numOrNull(r.cost_price),
      // Original USD cost (blank for MVR columns) — lets a later rate change re-price it
      cost_usd: numOrNull(r.cost_usd),
      sell_price: numOrNull(r.sell_price),
      unit: r.unit || null,          // the 'piece' default is applied on insert only
      description: r.description || null,
      tags: r.tags || null,
      notes: r.notes || null,
      image_url: r.image_url || null,
      custom_fields: r.custom_fields || null,
    })

    const newRows = rows.filter(r => !r._existingId)
    const changedRows = rows.filter(r => r._existingId)

    // INSERT new products
    let error = null
    if (newRows.length) {
      const records = newRows.map(r => ({
        supplier_id: activeSupplier.id,
        supplier_name: activeSupplier.name,
        sku: r.sku || genSKU(r.product_name, activeSupplier.name),
        barcode: genBarcode(r.product_name, activeSupplier.id + r.product_name),
        ...fields(r),
        unit: r.unit || 'piece',       // a brand-new product needs one
      }))
      let res = await supabase.from('supplier_products').insert(records)
      error = res.error
      while (error && /column .* does not exist|could not find/i.test(error.message || '')) {
        const col = missingColumn(error.message)
        if (!col) break
        records.forEach(rec => { delete rec[col] })
        res = await supabase.from('supplier_products').insert(records); error = res.error
      }
    }

    // UPDATE changed products (one by one, dropping missing columns as needed)
    let updated = 0
    if (!error) {
      for (const r of changedRows) {
        const payload = { ...fields(r), ...(r.sku ? { sku: r.sku } : {}) }
        // A blank cell means "leave this as it is", not "empty it".
        //
        // Every column went into the update, filled with null for anything the
        // sheet did not have — so importing a perfectly ordinary list of names
        // and costs stripped the sell price, brand, category, description and
        // unit off every product it touched, and said it had updated them.
        // Only the image was protected, and the same reasoning applies to all
        // of it: a sheet says what it says, and is silent about the rest.
        //
        // Clearing a field is still possible, from the product's own edit form,
        // where it is deliberate and visible.
        Object.keys(payload).forEach(k => {
          if (k === 'product_name') return
          const v = payload[k]
          if (v === null || v === undefined || v === '') delete payload[k]
        })
        let res = await supabase.from('supplier_products').update(payload).eq('id', r._existingId)
        let e = res.error
        while (e && /column .* does not exist|could not find/i.test(e.message || '')) {
          const col = missingColumn(e.message)
          if (!col) break
          delete payload[col]
          res = await supabase.from('supplier_products').update(payload).eq('id', r._existingId); e = res.error
        }
        if (e) { error = e; break }
        updated++
      }
    }

    // Update inventory stock for any row that has a Quantity and matches an
    // existing inventory product by name (blank quantity = leave stock alone).
    let stockUpdated = 0
    if (!error) {
      for (const r of rows) {
        if (r.stock_qty === '' || r.stock_qty == null) continue
        const qty = parseInt(r.stock_qty)
        if (isNaN(qty)) continue
        const inv = inventoryByName.get((r.product_name || '').toLowerCase().trim())
        if (inv && qty !== Number(inv.stock_qty)) {
          const { error: se } = await supabase.from('products').update({ stock_qty: qty }).eq('id', inv.id)
          if (!se) stockUpdated++
        }
      }
    }

    setSaving(false)
    if (error) { toast.error('Import failed: ' + error.message); return }
    const added = newRows.length
    const parts = []
    if (added) parts.push(`${added} added`)
    if (updated) parts.push(`${updated} updated`)
    if (stockUpdated) parts.push(`${stockUpdated} stock updated`)
    toast.success(parts.length ? `Import done — ${parts.join(' · ')}` : 'Nothing to import')
    setImportModal(false)
    setImportRows([])
    load()
  }

  // ── UI ───────────────────────────────────────────────────────────────────────
  const supplierCatalogCount = sid => catalog.filter(c => c.supplier_id === sid).length

  // Resolve display names from an item: main = contact name, small = company name
  const supplierNames = item => {
    const s = suppliers.find(x => x.id === item.supplier_id)
    const company = s?.name || item.supplier_name || ''
    const contact = s?.contact_name || ''
    return { main: contact || company, sub: contact ? company : '' }
  }

  const priceColor = (price, allPrices) => {
    if (!price || allPrices.length < 2) return '#0d1b2a'
    const min = Math.min(...allPrices)
    const max = Math.max(...allPrices)
    if (price === min) return '#1D9E75'
    if (price === max) return '#E24B4A'
    return '#f57f17'
  }

  function downloadTemplate() {
    const rate = (Number(getSettings().usdRate) || 0).toFixed(2)
    const headers = [
      'Product Name',
      'Cost Price (USD)',
      'Sell Price (MVR)',
      'Category',
      'Brand',
      'Age Range',
      'Pieces',
      'Sizes',
      'Weight',
      'Dimensions',
      'Unit',
      'Description',
      'Tags',
      'Notes',
      'Image URL',
    ]
    const examples = [
      ['LEGO Classic Bricks', '8.00', '350.00', 'Building & Blocks', 'LEGO', 'All ages', '300', 'Medium', '500g', '30×20×10cm', 'set', 'Creative building set', 'popular, new', 'Best seller', 'https://example.com/image.jpg'],
      ['Hot Wheels Car', '3.00', '150.00', 'Vehicles & RC', 'Hot Wheels', '3–5', '', '', '120g', '', 'piece', 'Die-cast toy car', 'sale', '', ''],
      ['Barbie Doll', '5.00', '220.00', 'Dolls & Plush', 'Mattel', '6–8', '', 'One size', '', '', 'piece', '', 'popular', 'Popular item', ''],
    ]
    const ws = XLSX.utils.aoa_to_sheet([headers, ...examples])
    // Column widths
    ws['!cols'] = [{ wch: 30 }, { wch: 16 }, { wch: 16 }, { wch: 18 }, { wch: 14 }, { wch: 11 }, { wch: 9 }, { wch: 14 }, { wch: 10 }, { wch: 14 }, { wch: 9 }, { wch: 28 }, { wch: 16 }, { wch: 22 }, { wch: 40 }]
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Products')

    // Instructions sheet
    const instr = XLSX.utils.aoa_to_sheet([
      ['Brick\'s & Joy — Supplier Catalog Import Template'],
      [''],
      ['COLUMNS:'],
      ['Product Name', 'Required. Full product name.'],
      ['Cost Price (USD)', `What you PAY the supplier, in US DOLLARS. It is converted to MVR on import at the rate in Settings (currently 1 USD = ${rate} MVR).`],
      ['Sell Price (MVR)', 'What you CHARGE customers, in MVR (the "Delivery price" in your sheet).'],
      ['Category', 'e.g. Vehicles & RC, Dolls & Plush, Building & Blocks'],
      ['Brand', 'e.g. LEGO, Mattel, Hot Wheels'],
      ['Age Range', '0–2 / 3–5 / 6–8 / 9–12 / 12+ / 18+ / All ages'],
      ['Pieces', 'Number of pieces (for building sets).'],
      ['Sizes', 'e.g. Small, Medium, One size.'],
      ['Weight', 'e.g. 500g'],
      ['Dimensions', 'e.g. 30×20×10cm'],
      ['Unit', 'piece / box / set / pack / dozen'],
      ['Description', 'Product description, features, materials.'],
      ['Tags', 'Comma separated, e.g. popular, new arrival.'],
      ['Notes', 'Any extra notes.'],
      ['Image URL', 'Paste a direct image link (https://...) — this ensures the image matches the correct product.'],
      [''],
      ['TIP: You can also paste images directly into the cells in column A — they will be imported in row order.'],
    ])
    instr['!cols'] = [{ wch: 22 }, { wch: 60 }]
    XLSX.utils.book_append_sheet(wb, instr, 'Instructions')

    XLSX.writeFile(wb, 'bricksjoy-supplier-template.xlsx')
    toast.success('Template downloaded!')
  }

  return (
    <div className="vc">
      <style>{`
        .vc button, .vc input, .vc select { font-family: inherit; }
        .vc-top { display:flex; flex-wrap:wrap; align-items:flex-start; justify-content:space-between; gap:12px; margin-bottom:22px; }
        .vc-top .page-header { margin-bottom:0 !important; }
        .vc-main { cursor:pointer; min-height:40px; padding:0 16px; border:0; border-radius:12px; background:#FFA500; color:#0d1b2a; font-size:13.5px; font-weight:600; display:inline-flex; align-items:center; justify-content:center; gap:7px; transition:background .15s; }
        .vc-main:hover { background:#ffb52e; }
        .vc-tools { position:relative; }
        .vc-menu { position:absolute; right:0; top:46px; z-index:30; width:270px; padding:6px; border-radius:16px; background:#fff; border:1px solid #ebe6dc; box-shadow:0 16px 40px rgba(13,27,42,.18); }
        .vc-menu button { width:100%; display:flex; align-items:center; gap:11px; padding:10px 12px; border:0; border-radius:11px; background:none; color:#0d1b2a; font-size:13.5px; font-weight:500; text-align:left; cursor:pointer; }
        .vc-menu button:hover, .vc-menu button:focus-visible { background:#fff0d2; }
        .vc-menu small { display:block; font-size:12px; font-weight:400; color:#5f584d; }
        .vc-menu hr { border:0; border-top:1px solid #f1ece2; margin:6px 8px; }

        .vc-grid { display:grid; grid-template-columns:256px minmax(0,1fr); gap:20px; align-items:start; }
        .vc-side { position:sticky; top:0; max-height:calc(100vh - 100px); overflow-y:auto; background:#fff; border-radius:18px; padding:10px; box-sizing:border-box; }
        .vc-side input { width:100%; box-sizing:border-box; min-height:40px; margin-bottom:8px; padding:0 12px; border:1px solid #ddd7cc; border-radius:12px; font-size:13.5px; background:#faf8f4; }
        .vc-v { width:100%; display:flex; align-items:center; gap:11px; padding:9px 10px; border:0; border-radius:13px; background:none; color:#0d1b2a; text-align:left; cursor:pointer; transition:background .12s; }
        .vc-v:hover { background:#f8f7f4; }
        .vc-v.on { background:#fff0d2; }
        .vc-v > span:last-child { min-width:0; flex:1; }
        .vc-v b, .vc-v small { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .vc-v b { font-size:14px; font-weight:600; } .vc-v small { font-size:12px; color:#5f584d; margin-top:1px; }
        .vc-all { width:34px; height:34px; border-radius:10px; background:#0d1b2a; color:#fff; display:flex; align-items:center; justify-content:center; flex-shrink:0; }

        .vc-card { background:#fff; border-radius:18px; padding:18px 20px; margin-bottom:16px; }
        .vc-who { display:flex; flex-wrap:wrap; align-items:center; gap:12px 16px; }
        .vc-who h2 { margin:0; font-size:19px; font-weight:700; letter-spacing:-.02em; color:#0d1b2a; overflow-wrap:anywhere; }
        .vc-facts { display:flex; flex-wrap:wrap; gap:3px 14px; margin-top:3px; font-size:13px; color:#5f584d; overflow-wrap:anywhere; }
        .vc-facts span { display:inline-flex; align-items:center; gap:5px; }
        .vc-do { display:flex; flex-wrap:wrap; gap:8px; }
        .vc .fk-stats b { white-space:nowrap; }
        .vc-bar { display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-bottom:16px; }
        .vc-find { flex:1 1 180px; min-width:0; position:relative; }
        .vc-find svg { position:absolute; left:14px; top:50%; transform:translateY(-50%); color:#6b6459; pointer-events:none; }
        .vc-find input { width:100%; box-sizing:border-box; min-height:44px; padding:0 14px 0 38px; border:1px solid #ddd7cc; border-radius:14px; font-size:14px; background:#fff; color:#0d1b2a; }
        .vc-find input:focus, .vc-side input:focus { outline:2px solid #FFA500; outline-offset:0; }
        .vc-bar select { width:132px; min-height:44px; padding:0 8px 0 12px; border:1px solid #ddd7cc; border-radius:14px; font-size:13.5px; font-weight:500; background-color:#fff; color:#0d1b2a; cursor:pointer; }
        .vc-bar .fk-btn { min-height:44px; }
        .vc-bar .fk-btn.fav { background:#fff0d2; border-color:#FFA500; }
        .sc-product-row { display: grid; grid-template-columns: 1fr auto auto auto; gap: 12px; align-items: center; padding: 11px 16px; border-bottom: 1px solid #f5f5f5; transition: background 0.1s; }
        .sc-product-row:hover { background: #fafafa; }
        @media (max-width: 900px) {
          .vc-grid { grid-template-columns:minmax(0,1fr); gap:14px; }
          /* the vendors become one row to swipe, so the products are not a screen away */
          .vc-side { position:static; max-height:none; padding:8px; }
          .vc-vs { display:flex; gap:6px; overflow-x:auto; -webkit-overflow-scrolling:touch; scrollbar-width:none; }
          .vc-vs::-webkit-scrollbar { display:none; }
          .vc-v { width:auto; flex:0 0 auto; max-width:210px; }
          .vc-card { padding:16px; }
          .vc .fk-stats > div { padding:12px 14px; } .vc .fk-stats b { font-size:15.5px; }
          .vc-side input, .vc-find input, .vc-bar select { font-size:16px; }
        }
        @media (max-width: 520px) { .vc-menu { right:auto; left:0; } }
      `}</style>
      <FormStyles />

      <div className="vc-top">
        <PageHeader title="Vendors & Catalog" subtitle="Who you buy from, what they sell and at what price" />
        <div className="vc-do">
          <button type="button" className={`fk-btn${compareMode ? ' on' : ''}`} aria-pressed={compareMode} onClick={() => setCompareMode(m => !m)}><ArrowUpDown size={15} /> {compareMode ? 'Exit compare' : 'Price compare'}</button>
          <div className="vc-tools">
            <button type="button" className="fk-btn" aria-haspopup="menu" aria-expanded={toolsOpen} onClick={() => setToolsOpen(o => !o)}><Wrench size={15} /> Tools <ChevronDown size={15} /></button>
            {toolsOpen && <>
              <div onClick={() => setToolsOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 29 }} />
              <div className="vc-menu" role="menu" onClick={() => setToolsOpen(false)}>
                <button role="menuitem" onClick={() => fileRef.current.click()}><Upload size={16} /><span>Import Excel<small>Add products from a sheet</small></span></button>
                <button role="menuitem" onClick={downloadTemplate}><Download size={16} /><span>Template<small>Empty sheet to fill in</small></span></button>
                <button role="menuitem" onClick={exportExcel}><FileSpreadsheet size={16} /><span>Export Excel<small>The products you see now</small></span></button>
                <hr />
                <button role="menuitem" onClick={findVendorPhotoMatches}><Images size={16} /><span>Match photos<small>Borrow from the same product elsewhere</small></span></button>
                <button role="menuitem" onClick={openCompress}><Minimize2 size={16} /><span>Compress photos<small>Make big photos smaller</small></span></button>
              </div>
            </>}
          </div>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv,image/*" style={{ display:'none' }} onChange={handleFileImport} />
          <button type="button" className="vc-main" onClick={desk.openAdd}><Plus size={16} /> Add vendor</button>
        </div>
      </div>

      {loading ? <Spinner /> : (
        <div className="vc-grid">
          {/* Left: who you buy from */}
          <aside className="vc-side" aria-label="Vendors">
            {suppliers.length > 5 && <input value={findVendor} onChange={e => setFindVendor(e.target.value)} placeholder="Find a vendor" aria-label="Find a vendor" />}
            <div className="vc-vs">
              {!findVendor.trim() && (
                <button type="button" className={`vc-v${!activeSupplier && !compareMode ? ' on' : ''}`} aria-pressed={!activeSupplier && !compareMode} onClick={() => { setActiveSupplier(null); setCompareMode(false) }}>
                  <span className="vc-all"><Building2 size={17} /></span>
                  <span><b>All vendors</b><small>{catalog.length} products</small></span>
                </button>
              )}
              {suppliers.filter(s => `${s.name} ${s.contact_name || ''} ${s.email || ''}`.toLowerCase().includes(findVendor.trim().toLowerCase())).map(s => {
                const display = s.contact_name || s.name
                const favCount = favCountForSupplier(s)
                const on = !compareMode && activeSupplier?.id === s.id
                const n = supplierCatalogCount(s.id)
                return (
                  <button key={s.id} type="button" className={`vc-v${on ? ' on' : ''}`} aria-pressed={on} onClick={() => { setActiveSupplier(s); setCompareMode(false); setFavFilter(false) }}>
                    <Avatar name={display} />
                    <span>
                      <b>{display}</b>
                      <small>{n} product{n === 1 ? '' : 's'}{favCount > 0 && ` · ${favCount} ★`}{otherName(s) && ` · ${otherName(s)}`}</small>
                    </span>
                  </button>
                )
              })}
            </div>
          </aside>

          {/* Right: the vendor, then what they sell */}
          <div style={{ minWidth: 0 }}>
            {!compareMode && (activeSupplier ? (() => {
              const st = desk.stats(activeSupplier.id)
              return (
                <section className="vc-card" data-vendor={activeSupplier.id}>
                  <div className="vc-who">
                    <Avatar name={activeSupplier.contact_name || activeSupplier.name} size={48} />
                    <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                      <h2>{activeSupplier.contact_name || activeSupplier.name}</h2>
                      <div className="vc-facts">
                        {otherName(activeSupplier) && <span>{otherName(activeSupplier)}</span>}
                        {activeSupplier.phone && <span><Phone size={13} /> {activeSupplier.phone}</span>}
                        {activeSupplier.email && <span><Mail size={13} /> {activeSupplier.email}</span>}
                        {activeSupplier.payment_terms && <span>{activeSupplier.payment_terms}</span>}
                      </div>
                    </div>
                    <div className="vc-do">
                      <button type="button" className="vc-main" onClick={openAdd}><Plus size={16} /> Add product</button>
                      <button type="button" className="fk-btn" onClick={() => desk.openView(activeSupplier)}><Eye size={15} /> Orders & details</button>
                      <button type="button" className="fk-btn" onClick={() => desk.openEdit(activeSupplier)}><Edit2 size={15} /> Edit</button>
                      {desk.hasBatches(activeSupplier.id) && <button type="button" className="fk-btn" onClick={() => desk.download(activeSupplier)} aria-label="Download batch history" title="Download batch history"><Download size={15} /></button>}
                      <button type="button" className="fk-btn" style={{ color: '#b93231' }} onClick={() => desk.del(activeSupplier.id)} aria-label="Delete vendor" title="Delete vendor"><Trash2 size={15} /></button>
                    </div>
                  </div>
                  <div className="fk-stats">
                    <div><span className="fk-note">In the catalog</span><b>{supplierCatalogCount(activeSupplier.id)}</b></div>
                    <div><span className="fk-note">In your inventory</span><b>{st.productCount}</b></div>
                    <div><span className="fk-note">Total purchased</span><b>MVR {cash(st.totalSpent)}</b></div>
                    <div><span className="fk-note">Orders on the way</span><b>{st.pendingOrders}{st.pendingOrders > 0 && <small style={{ fontSize: 12.5, fontWeight: 500, color: '#5f584d' }}> · MVR {cash(st.pendingValue)}</small>}</b></div>
                  </div>
                </section>
              )
            })() : (
              <section className="vc-card">
                <div className="vc-who">
                  <h2 style={{ marginRight: 'auto' }}>All vendors</h2>
                  {suppliers.length > 0 && <button type="button" className={`fk-btn${comparing ? ' on' : ''}`} aria-expanded={comparing} onClick={() => setComparing(c => !c)}><Table2 size={15} /> {comparing ? 'Hide comparison' : 'Compare vendors'}</button>}
                </div>
                <div className="fk-stats">
                  <div><span className="fk-note">Vendors</span><b>{suppliers.length}</b></div>
                  <div><span className="fk-note">In the catalog</span><b>{catalog.length}</b></div>
                  <div><span className="fk-note">Total purchased</span><b>MVR {cash(desk.totals.spent)}</b></div>
                  <div><span className="fk-note">Orders on the way</span><b>{desk.totals.pending}</b></div>
                </div>
                {comparing && <div style={{ marginTop: 16 }}>{desk.compare(v => { setActiveSupplier(v); window.scrollTo({ top: 0 }) })}</div>}
              </section>
            ))}

            <div className="vc-bar">
              <div className="vc-find">
                <Search size={16} aria-hidden="true" />
                <input value={search} onChange={e => setSearch(e.target.value)} placeholder={activeSupplier && !compareMode ? `Search ${activeSupplier.contact_name || activeSupplier.name}` : 'Search all products'} aria-label="Search products" />
              </div>
              {compareMode ? (
                <span className="fk-count" style={{ padding: '9px 14px' }}>{comparedGroups.length} shared product{comparedGroups.length !== 1 ? 's' : ''} across vendors</span>
              ) : <>
                <Segmented label="Inventory" value={invFilter} onChange={setInvFilter} options={[['all', 'All'], ['missing', `Not in inventory${missingCount ? ` (${missingCount})` : ''}`], ['present', 'In inventory']]} />
                <button type="button" className={`fk-btn${favFilter ? ' fav' : ''}`} aria-pressed={favFilter} onClick={() => setFavFilter(f => !f)}>
                  <Star size={15} fill={favFilter ? '#FFA500' : 'none'} stroke={favFilter ? '#b87700' : 'currentColor'} /> Favourites{favFilter && visibleCatalog.length > 0 ? ` (${visibleCatalog.length})` : ''}
                </button>
                <select value={sortMode} onChange={e => changeSort(e.target.value)} aria-label="Sort products">
                  <option value="name">Name A–Z</option>
                  <option value="tag">Tag A–Z</option>
                  <option value="price-asc">Cost: low–high</option>
                  <option value="price-desc">Cost: high–low</option>
                </select>
                <button type="button" className={`fk-btn${selectMode ? ' on' : ''}`} aria-pressed={selectMode} onClick={() => { if (selectMode) exitSelectMode(); else setSelectMode(true) }}><CheckCircle size={15} /> {selectMode ? 'Cancel select' : 'Select'}</button>
              </>}
              {!compareMode && (
                <div className="fk-seg" role="group" aria-label="View">
                  <button type="button" className={view === 'grid' ? 'on' : ''} aria-pressed={view === 'grid'} aria-label="Grid" title="Grid" onClick={() => changeView('grid')}><LayoutGrid size={16} /></button>
                  <button type="button" className={view === 'list' ? 'on' : ''} aria-pressed={view === 'list'} aria-label="List" title="List" onClick={() => changeView('list')}><List size={16} /></button>
                </div>
              )}
            </div>

            {compareMode ? (
              /* Price comparison view */
              <div>
                {comparedGroups.length === 0 ? (
                  <Card><p style={{ textAlign:'center', color:'#ccc', padding:'40px 0', fontSize:13 }}>No products shared across multiple suppliers{search && ` matching "${search}"`}</p></Card>
                ) : comparedGroups.map(group => {
                  const prices = group.map(i => Number(i.cost_price) || 0).filter(p => p > 0)
                  const minP = prices.length ? Math.min(...prices) : 0
                  return (
                    <Card key={group[0].product_name} style={{ marginBottom: 12 }}>
                      <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:12, paddingBottom:10, borderBottom:'1px solid #f5f5f5' }}>
                        <Package size={15} color="#FFA500" />
                        <span style={{ fontSize:14, fontWeight:700, color:'#0d1b2a' }}>{group[0].product_name}</span>
                        <span style={{ fontSize:11, color:'#bbb', background:'#f5f5f5', padding:'2px 8px', borderRadius:99 }}>{group[0].category || 'No category'}</span>
                        <span style={{ marginLeft:'auto', fontSize:11, fontWeight:700, color:'#1D9E75' }}>Cheapest cost: MVR {minP.toFixed(2)}</span>
                      </div>
                      {group.sort((a,b) => ((Number(a.cost_price)||Infinity))-((Number(b.cost_price)||Infinity))).map((item, i) => {
                        const p = Number(item.cost_price) || 0
                        const isMin = p === minP && p > 0
                        const savings = i > 0 && p > 0 && minP > 0 ? ((p - minP) / minP * 100).toFixed(0) : null
                        return (
                          <div key={item.id} style={{ display:'flex', alignItems:'center', gap:12, padding:'9px 0', borderBottom:'1px solid #f8f8f8' }}>
                            <Avatar name={supplierNames(item).main||'?'} size={28} />
                            <div style={{ flex:1 }}>
                              <div style={{ fontSize:13, fontWeight:600, color:'#0d1b2a' }}>{supplierNames(item).main}</div>
                              {supplierNames(item).sub && <div style={{ fontSize:11, color:'#999', fontWeight:500 }}>{supplierNames(item).sub}</div>}
                              {item.sku && <div style={{ fontSize:11, color:'#bbb' }}>SKU: {item.sku}</div>}
                            </div>
                            {item.image_url && <img src={item.image_url} alt="" style={{ width:36, height:36, objectFit:'cover', borderRadius:6, flexShrink:0 }} onError={e=>e.target.style.display='none'} />}
                            <div style={{ textAlign:'right' }}>
                              <div style={{ fontSize:11, color:'#bbb', marginBottom:2 }}>Cost price</div>
                              <div style={{ fontSize:15, fontWeight:700, color: priceColor(p, prices) }}>
                                MVR {p.toFixed(2)}
                                {isMin && <span style={{ marginLeft:6, fontSize:10, background:'#E1F5EE', color:'#1D9E75', padding:'1px 6px', borderRadius:99, fontWeight:600 }}>Cheapest</span>}
                              </div>
                              {savings && Number(savings) > 0 && <div style={{ fontSize:10, color:'#E24B4A' }}>+{savings}% vs cheapest</div>}
                            </div>
                            <button className="icon-btn" onClick={() => showBarcode(item)} title="View barcode"><Barcode size={13} /></button>
                          </div>
                        )
                      })}
                    </Card>
                  )
                })}

                {singleItems.length > 0 && (
                  <Card>
                    <div style={{ fontSize:12, color:'#bbb', fontWeight:600, textTransform:'uppercase', letterSpacing:'0.5px', marginBottom:10 }}>Unique to one supplier</div>
                    {singleItems.map(item => (
                      <div key={item.id} className="sc-product-row">
                        <div>
                          <div style={{ fontSize:13, fontWeight:500, color:'#0d1b2a' }}>{item.product_name}</div>
                          <div style={{ fontSize:11, color:'#bbb' }}>{supplierNames(item).main}{supplierNames(item).sub ? ` · ${supplierNames(item).sub}` : ''}</div>
                        </div>
                        <div style={{ fontSize:13, fontWeight:700, color:'#0d1b2a' }}>MVR {(Number(item.cost_price) || 0).toFixed(2)}<span style={{ fontSize:10, color:'#bbb', fontWeight:500, marginLeft:4 }}>cost</span></div>
                        <button className="icon-btn" onClick={() => showBarcode(item)}><Barcode size={13}/></button>
                        <button className="icon-btn" onClick={() => openEdit(item)}><Edit2 size={13}/></button>
                      </div>
                    ))}
                  </Card>
                )}
              </div>
            ) : visibleCatalog.length === 0 ? (
              <Card>
                <div style={{ textAlign:'center', padding:'48px 0', color:'#ccc' }}>
                  <Package size={32} color="#e0e0e0" style={{ marginBottom:12 }} />
                  <div style={{ fontSize:13 }}>
                    {activeSupplier ? `No products for ${activeSupplier.name} yet.` : 'No products in catalog yet.'}
                  </div>
                  {activeSupplier && <div style={{ marginTop:12 }}><Button onClick={openAdd}><Plus size={13}/> Add first product</Button></div>}
                </div>
              </Card>
            ) : (
              <div>
                {selectedIds.size > 0 && (
                  <div className="vc-card vc-do" style={{ alignItems: 'center', padding: '12px 16px', background: '#fff0d2' }}>
                    <b style={{ fontSize: 14, fontWeight: 600, color: '#0d1b2a', marginRight: 'auto', whiteSpace: 'nowrap' }}>{selectedIds.size} selected</b>
                    <button type="button" className="vc-main" onClick={analyzeSelected} disabled={saving}><Calculator size={15} /> Analyse first</button>
                    <button type="button" className="fk-btn" onClick={openBatchPO}><Truck size={15} /> Straight to batch PO</button>
                    <button type="button" className="fk-btn" style={{ color: '#b93231' }} onClick={deleteSelected}><Trash2 size={15} /> Delete selected</button>
                    <button type="button" className="fk-btn" onClick={() => setSelectedIds(new Set())}>Clear</button>
                  </div>
                )}

                {view === 'grid' ? (
                  <>
                    <CatalogGrid items={pagedCatalog} activeSupplier={activeSupplier} suppliers={suppliers} selectMode={selectMode}
                      selectedIds={selectedIds} onToggleSelect={toggleSelect} inventoryNames={inventoryNames}
                      onView={setViewItem} onPO={openPO} onEdit={openEdit} onBarcode={showBarcode} onDelete={del}
                      favs={favs} onToggleFav={toggleFav} />
                    <ShowMore shown={pagedCatalog.length} total={visibleCatalog.length} onMore={() => setLimit(n => n + PAGE)} />
                  </>
                ) : (
                  <Card>
                    <div style={{ display:'grid', gridTemplateColumns:`${selectMode?'32px ':''}1fr auto auto auto auto`, gap:12, padding:'8px 16px', borderBottom:'2px solid #f0f0f0', fontSize:10, color:'#bbb', fontWeight:700, textTransform:'uppercase', letterSpacing:'0.5px' }}>
                      {selectMode && <div><input type="checkbox" checked={selectedIds.size === visibleCatalog.length && visibleCatalog.length > 0} onChange={toggleSelectAll} /></div>}
                      <div>Product</div>
                      <div style={{ textAlign:'right', width:130 }}>Cost / Sell Price</div>
                      <div style={{ width:60, textAlign:'center' }}>SKU</div>
                      <div style={{ width:30 }}></div>
                      <div style={{ width:30 }}></div>
                    </div>
                    {pagedCatalog.map(item => (
                      <div key={item.id} style={{ display:'grid', gridTemplateColumns:`${selectMode?'32px ':''}1fr auto auto auto auto`, gap:12, alignItems:'center', padding:'11px 16px', borderBottom:'1px solid #f5f5f5', transition:'background 0.1s', background: selectedIds.has(item.id) ? '#FFF8E1' : '' }}
                        onMouseEnter={e=>{ if(!selectedIds.has(item.id)) e.currentTarget.style.background='#fafafa' }}
                        onMouseLeave={e=>{ if(!selectedIds.has(item.id)) e.currentTarget.style.background='' }}>
                        {selectMode && <input type="checkbox" checked={selectedIds.has(item.id)} onChange={() => toggleSelect(item.id)} onClick={e=>e.stopPropagation()} />}
                        <div>
                          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                            {item.image_url
                              ? <img src={item.image_url} alt="" style={{ width:36, height:36, objectFit:'contain', borderRadius:7, flexShrink:0, background:'#f8f8f8' }} onError={e=>{e.target.style.display='none'}} />
                              : <Avatar name={item.supplier_name||item.product_name||'?'} size={36} />
                            }
                            <div>
                              <div style={{ fontSize:13, fontWeight:600, color:'#0d1b2a', display:'flex', alignItems:'center', gap:7 }}>
                                {item.product_name}
                                {!inInventory(item) && <span style={{ fontSize:9.5, fontWeight:700, color:'#E24B4A', background:'#fef2f2', padding:'1px 7px', borderRadius:99, textTransform:'uppercase', letterSpacing:'0.3px' }}>Not in inventory</span>}
                              </div>
                              <div style={{ fontSize:11, color:'#bbb' }}>
                                {!activeSupplier && <span>{supplierNames(item).main} · </span>}
                                {item.category && <span>{item.category} · </span>}
                                {item.unit}
                              </div>
                            </div>
                          </div>
                        </div>
                        <div style={{ textAlign:'right', width:130 }}>
                          {item.cost_price && <div style={{ fontSize:11, color:'#bbb' }}>Cost: MVR {Number(item.cost_price).toFixed(2)}</div>}
                          <div style={{ fontSize:13, fontWeight:700, color:'#0d1b2a' }}>
                            {item.sell_price ? `Sell: MVR ${Number(item.sell_price).toFixed(2)}` : item.cost_price ? '' : <span style={{color:'#ddd'}}>—</span>}
                          </div>
                        </div>
                        <div style={{ width:60, textAlign:'center', fontSize:11, color:'#aaa' }}>{item.sku || '—'}</div>
                        <button className="icon-btn" onClick={() => showBarcode(item)} title="Barcode / QR"><Barcode size={13}/></button>
                        <div style={{ display:'flex', gap:4 }}>
                          <button className="icon-btn" onClick={e => { e.stopPropagation(); toggleFav(item.id) }} title={favs.has(item.id) ? 'Remove from favourites' : 'Add to favourites'}
                            style={{ color: favs.has(item.id) ? '#FFA500' : '#ccc' }}>
                            <Star size={13} fill={favs.has(item.id) ? '#FFA500' : 'none'} stroke={favs.has(item.id) ? '#FFA500' : '#ccc'} />
                          </button>
                          <button className="icon-btn" onClick={() => openPO(item)} title="Create Purchase Order" style={{ color:'#378ADD' }}><Truck size={13}/></button>
                          <button className="icon-btn" onClick={() => openEdit(item)} title="Edit"><Edit2 size={13}/></button>
                          <button className="icon-btn danger" onClick={() => del(item)} title="Delete"><Trash2 size={13}/></button>
                        </div>
                      </div>
                    ))}
                    <ShowMore shown={pagedCatalog.length} total={visibleCatalog.length} onMore={() => setLimit(n => n + PAGE)} />
                  </Card>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Add / Edit modal */}
      {addModal && (
        <Modal title={editItem ? 'Edit product' : `Add product — ${activeSupplier?.name}`}
          subtitle="Product details for this supplier's catalog"
          onClose={() => setAddModal(false)} width={620}>
          {/* Photos — several; the first is the main one */}
          <div style={{ marginBottom:16 }}>
            <div style={{ display:'flex', gap:10, flexWrap:'wrap', alignItems:'flex-start' }}>
              {(form.images || []).map((src, i) => (
                <div key={src} style={{ position:'relative' }}>
                  <img src={src} alt="" title={i ? 'Click to make this the main photo' : 'Main photo'} onClick={() => i && setPhotos(l => [src, ...l.filter(x => x !== src)])}
                    style={{ width:84, height:84, borderRadius:12, objectFit:'contain', background:'#fff', border: i ? '1px solid #eee' : '2px solid #FFA500', cursor: i ? 'pointer' : 'default', display:'block' }} />
                  {i === 0 && <span style={{ position:'absolute', left:4, bottom:4, background:'#FFA500', color:'#fff', fontSize:9, fontWeight:700, borderRadius:5, padding:'1px 5px' }}>MAIN</span>}
                  <button type="button" onClick={() => setPhotos(l => l.filter(x => x !== src))} title="Remove"
                    style={{ position:'absolute', top:-6, right:-6, background:'#c62828', border:'none', borderRadius:'50%', width:20, height:20, display:'flex', alignItems:'center', justifyContent:'center', cursor:'pointer', color:'#fff' }}><X size={11} /></button>
                </div>
              ))}
              <label style={{ width:84, height:84, borderRadius:12, border:'1.5px dashed #ccc', background:'#fafafa', display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:4, cursor: uploading ? 'default' : 'pointer', color:'#888', fontSize:11, fontWeight:600, textAlign:'center' }}>
                <Upload size={18} />{uploading ? 'Uploading…' : (form.images?.length ? 'Add photos' : 'Upload photos')}
                <input type="file" accept="image/*" multiple onChange={uploadPhoto} style={{ display:'none' }} disabled={uploading} />
              </label>
            </div>
            <div style={{ display:'flex', gap:8, marginTop:8 }}>
              <Input label="" value={photoUrl} onChange={e => setPhotoUrl(e.target.value)} placeholder="…or paste an image URL (https://…)" style={{ flex:1 }}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addPhotoUrl() } }} />
              <Button variant="ghost" onClick={addPhotoUrl} disabled={!/^https?:\/\//i.test(photoUrl.trim())}>Add</Button>
            </div>
            <div style={{ fontSize:11, color:'#aaa', marginTop:4 }}>You can pick several photos at once. The first is the main photo — click another to make it the main one.</div>
          </div>
          <FormRow>
            <Input label="Product name *" value={form.product_name} onChange={e => setForm(p=>({...p,product_name:e.target.value}))} placeholder="e.g. LEGO Classic Bricks" style={{ gridColumn:'span 2' }} />
          </FormRow>
          <FormRow>
            <Select label="Category" value={form.category} onChange={e => pickOrAdd('category', e.target.value, 'category')} options={[...withValue(dynCategories, form.category), { value: ADD_NEW, label: '➕ Add new category…' }]} />
            <Select label="Age range" value={form.age_range} onChange={e => pickOrAdd('age_range', e.target.value, 'age range')} options={[...withValue(dynAges, form.age_range), { value: ADD_NEW, label: '➕ Add new age range…' }]} />
          </FormRow>
          <FormRow>
            <Input label="Brand" value={form.brand} onChange={e => setForm(p=>({...p,brand:e.target.value}))} placeholder="e.g. LEGO, Mattel" />
            <Input label="SKU (auto if blank)" value={form.sku} onChange={e => setForm(p=>({...p,sku:e.target.value}))} placeholder="Auto-generate" />
          </FormRow>
          <FormRow>
            <Input label="Pieces (optional)" type="number" value={form.pieces} onChange={e => setForm(p=>({...p,pieces:e.target.value}))} placeholder="e.g. 259" />
            <Input label="Sizes" value={form.sizes} onChange={e => setForm(p=>({...p,sizes:e.target.value}))} placeholder="e.g. Small, Medium" />
          </FormRow>
          <FormRow>
            <Input label="Weight" value={form.weight} onChange={e => setForm(p=>({...p,weight:e.target.value}))} placeholder="e.g. 500g" />
            <Input label="Dimensions" value={form.dimensions} onChange={e => setForm(p=>({...p,dimensions:e.target.value}))} placeholder="e.g. 30×20×10cm" />
          </FormRow>
          <FormRow>
            <Input label="Cost price (USD $)" type="number" min="0" step="0.01" value={form.cost_usd ?? ''} placeholder="0.00"
              onChange={e => { const v = e.target.value; const rate = Number(getSettings().usdRate) || 0
                setForm(p => ({ ...p, cost_usd: v, cost_price: v === '' ? p.cost_price : (rate > 0 ? String(Math.round(parseFloat(v) * rate * 100) / 100) : p.cost_price) })) }} />
            <Input label="Cost price — what you paid (MVR)" type="number" min="0" step="0.01" value={form.cost_price} onChange={e => setForm(p=>({...p,cost_price:e.target.value, cost_usd:''}))} placeholder="0.00" />
            <Input label="Sell price — what you charge (MVR)" type="number" min="0" step="0.01" value={form.sell_price} onChange={e => setForm(p=>({...p,sell_price:e.target.value}))} placeholder="0.00" />
          </FormRow>
          <div style={{ fontSize:11, color:'#aaa', margin:'-8px 0 14px' }}>Type the supplier's price in dollars and it is converted at 1 USD = {(Number(getSettings().usdRate) || 0).toFixed(2)} MVR (change the rate in Settings). Or type the MVR cost directly.</div>
          <FormRow>
            <Select label="Unit" value={form.unit} onChange={e => pickOrAdd('unit', e.target.value, 'unit')} options={[...withValue(dynUnits, form.unit), { value: ADD_NEW, label: '➕ Add new unit…' }]} />
            {form.cost_price && form.sell_price && (
              <div style={{ display:'flex', alignItems:'flex-end', paddingBottom:2 }}>
                <div style={{ background:'#E1F5EE', borderRadius:9, padding:'9px 14px', fontSize:12, color:'#1D9E75', fontWeight:600 }}>
                  {/* Margin is profit as a share of the SALE; markup is the same
                      profit as a share of the cost. This showed the markup and
                      called it the margin, which reads far healthier than it is:
                      100 bought and 150 sold is a 50% markup and a 33% margin.
                      Order Analysis has always kept the two apart — both are
                      shown here now, in its words. */}
                  Profit: MVR {(parseFloat(form.sell_price||0)-parseFloat(form.cost_price||0)).toFixed(2)}
                  {parseFloat(form.sell_price)>0 && <> · margin {(((parseFloat(form.sell_price||0)-parseFloat(form.cost_price||0))/parseFloat(form.sell_price))*100).toFixed(0)}%</>}
                  {parseFloat(form.cost_price)>0 && <> · markup {(((parseFloat(form.sell_price||0)-parseFloat(form.cost_price||0))/parseFloat(form.cost_price))*100).toFixed(0)}%</>}
                </div>
              </div>
            )}
          </FormRow>
          <div style={{ marginBottom:12 }}>
            <label style={{ fontSize:12, color:'#666', fontWeight:500, textTransform:'uppercase', letterSpacing:'0.4px', display:'block', marginBottom:5 }}>Description</label>
            <textarea value={form.description} onChange={e => setForm(p=>({...p,description:e.target.value}))} placeholder="Product description, features, materials…"
              style={{ width:'100%', padding:'9px 12px', border:'1px solid #ddd', borderRadius:8, fontSize:13, fontFamily:'inherit', resize:'vertical', minHeight:60, boxSizing:'border-box', outline:'none' }} />
          </div>
          <Input label="Tags (comma separated)" value={form.tags} onChange={e => setForm(p=>({...p,tags:e.target.value}))} placeholder="e.g. popular, new arrival, sale" style={{ marginBottom:12 }} />
          <Input label="Notes" value={form.notes} onChange={e => setForm(p=>({...p,notes:e.target.value}))} placeholder="Any notes about this product from this supplier" style={{ marginBottom:16 }} />

          {/* Custom fields */}
          <div style={{ marginBottom:20 }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:8 }}>
              <label style={{ fontSize:12, color:'#666', fontWeight:500, textTransform:'uppercase', letterSpacing:'0.4px' }}>Custom fields ({(form.customFields||[]).length})</label>
              <Button variant="ghost" size="sm" onClick={() => setForm(p => ({ ...p, customFields:[...(p.customFields||[]), { key:'', value:'' }] }))}><Plus size={13} /> Add field</Button>
            </div>
            {(form.customFields||[]).map((cf, idx) => (
              <div key={idx} style={{ display:'flex', gap:8, marginBottom:8 }}>
                <input value={cf.key} onChange={e => setForm(p => ({ ...p, customFields: p.customFields.map((x,i)=> i===idx ? {...x, key:e.target.value} : x) }))}
                  placeholder="Field name (e.g. Material)"
                  style={{ flex:'0 0 38%', padding:'9px 12px', border:'1px solid #ddd', borderRadius:8, fontSize:13, fontFamily:'inherit', boxSizing:'border-box', outline:'none' }} />
                <input value={cf.value} onChange={e => setForm(p => ({ ...p, customFields: p.customFields.map((x,i)=> i===idx ? {...x, value:e.target.value} : x) }))}
                  placeholder="Value"
                  style={{ flex:1, padding:'9px 12px', border:'1px solid #ddd', borderRadius:8, fontSize:13, fontFamily:'inherit', boxSizing:'border-box', outline:'none' }} />
                <button onClick={() => setForm(p => ({ ...p, customFields: p.customFields.filter((_,i)=> i!==idx) }))}
                  style={{ background:'none', border:'1px solid #f3d6d6', borderRadius:8, cursor:'pointer', color:'#E24B4A', padding:'0 11px', display:'flex', alignItems:'center' }}><X size={14} /></button>
              </div>
            ))}
            {(form.customFields||[]).length === 0 && (
              <div style={{ fontSize:12, color:'#bbb' }}>Add your own attributes (extra ages, material, colour…). They save per product and show on the product, and Excel columns that don't match a standard field import here automatically.</div>
            )}
          </div>

          <div style={{ display:'flex', gap:10, justifyContent:'flex-end' }}>
            <Button variant="ghost" onClick={() => setAddModal(false)}>Cancel</Button>
            <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : editItem ? 'Save changes' : 'Add to catalog'}</Button>
          </div>
        </Modal>
      )}

      {/* Barcode preview modal */}
      {barcodePreview && (
        <Modal title={barcodePreview.item.product_name} subtitle={barcodePreview.item.supplier_name} onClose={() => setBarcodePreview(null)} width={380}>
          <div style={{ textAlign:'center' }}>
            <div style={{ background:'#f8f7f4', borderRadius:12, padding:'16px', marginBottom:16 }}>
              <img src={barcodePreview.svgUrl} alt="barcode" style={{ maxWidth:'100%', height:60 }} />
              <div style={{ fontSize:10, color:'#bbb', marginTop:6, fontFamily:'monospace' }}>{barcodePreview.code}</div>
            </div>
            <div style={{ display:'inline-block', background:'#fff', border:'1px solid #f0f0f0', borderRadius:10, padding:12, marginBottom:16 }}>
              <img src={barcodePreview.qrUrl} alt="qr" style={{ width:100, height:100 }} />
              <div style={{ fontSize:10, color:'#bbb', marginTop:4 }}>QR Code</div>
            </div>
            <div style={{ display:'flex', gap:8, justifyContent:'center' }}>
              <Button variant="ghost" onClick={() => {
                const a = document.createElement('a'); a.href = barcodePreview.qrUrl; a.download = `qr-${barcodePreview.code}.png`; a.click()
              }}><Download size={13} /> Download QR</Button>
              <Button onClick={() => downloadPdf(barcodePreview)}><Download size={13} /> Download PDF</Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Import modal */}
      {importModal && (
        <Modal title="Import Products" subtitle={activeSupplier
          ? <span>{activeSupplier.contact_name || activeSupplier.name}{activeSupplier.contact_name && <span style={{ color:'#c4c4c4', fontWeight:400 }}> · {activeSupplier.name}</span>}</span>
          : 'Select a supplier first'} onClose={() => { setImportModal(false); setImportRows([]) }} width={740}>
          {!activeSupplier && (
            <div style={{ background:'#FFF8E1', border:'1px solid #FAEEDA', borderRadius:10, padding:'12px 16px', marginBottom:16, fontSize:13, color:'#854F0B' }}>
              Please select a supplier from the left panel before importing.
            </div>
          )}
          {importLoading ? <Spinner /> : importRows.length === 0 ? (
            <div style={{ textAlign:'center', padding:'32px 0', color:'#ccc' }}>No rows detected. Make sure the file has a column named "Product Name" or similar.</div>
          ) : importRows[0]?._image ? (
            <div style={{ textAlign:'center' }}>
              <img src={importRows[0]._file} alt="uploaded" style={{ maxWidth:'100%', maxHeight:300, borderRadius:10, marginBottom:16 }} />
              <div style={{ background:'#f8f7f4', borderRadius:10, padding:'14px 16px', fontSize:13, color:'#666' }}>
                Image import detected. Please use an Excel/CSV file for automatic import. You can type the product names manually after uploading a photo.
              </div>
            </div>
          ) : (
            <>
              {(() => {
                const nNew = importRows.filter(r => r._status === 'new').length
                const nUpd = importRows.filter(r => r._status === 'updated').length
                const nDup = importRows.filter(r => r._status === 'duplicate').length
                return (
                  <div style={{ fontSize:13, color:'#555', marginBottom:12, display:'flex', alignItems:'center', gap:8, flexWrap:'wrap' }}>
                    <span>Found <strong>{importRows.length}</strong> rows.</span>
                    {nNew > 0 && <Badge color="green">{nNew} new</Badge>}
                    {nUpd > 0 && <Badge color="amber">{nUpd} changed</Badge>}
                    {nDup > 0 && <Badge color="gray">{nDup} duplicate{nDup !== 1 ? 's' : ''}</Badge>}
                    <span style={{ color:'#aaa' }}>
                      {nDup > 0 ? 'Duplicates are unchecked so they won’t be re-added. ' : ''}Changed rows will update the existing product.
                    </span>
                  </div>
                )
              })()}
              {importRows.some(r => r.cost_usd) && (
                <div style={{ fontSize:12, color:'#1e4d8c', background:'#f0f7ff', border:'1px solid #dbeafe', borderRadius:9, padding:'9px 13px', marginBottom:12 }}>
                  Cost prices were read as <strong>USD</strong> and converted to <strong>MVR</strong> at 1 USD = {(Number(getSettings().usdRate) || 0).toFixed(2)} MVR (from Settings). The Cost column below shows MVR.
                </div>
              )}
              <div style={{ maxHeight:340, overflow:'auto', border:'1px solid #f0f0f0', borderRadius:10, marginBottom:16 }}>
                <table style={{ fontSize:12, borderCollapse:'collapse', minWidth:1100 }}>
                  <thead>
                    <tr style={{ background:'#fafafa', position:'sticky', top:0 }}>
                      <th style={{ padding:'8px 10px', textAlign:'left', fontWeight:600, color:'#999', fontSize:11, textTransform:'uppercase', width:32 }}>
                        <input type="checkbox" checked={importRows.every(r=>r._selected)} onChange={e => setImportRows(rows => rows.map(r=>({...r,_selected:e.target.checked})))} />
                      </th>
                      <th style={{ padding:'8px 10px', width:44 }}></th>
                      <th style={{ padding:'8px 10px', textAlign:'left', fontWeight:600, color:'#999', fontSize:11, textTransform:'uppercase', whiteSpace:'nowrap' }}>Status</th>
                      {['Product Name','Category','Brand','Age','Pieces','Cost','Sell','Qty','Unit','Sizes','Weight','Dimensions','Tags','Notes'].map(h=>(
                        <th key={h} style={{ padding:'8px 10px', textAlign:'left', fontWeight:600, color:'#999', fontSize:11, textTransform:'uppercase', whiteSpace:'nowrap' }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {importRows.map((row, i) => {
                      const changed = new Set(row._changed || [])
                      const rowBg = !row._selected ? '#fafafa' : row._status === 'updated' ? '#fffaf0' : '#fff'
                      const statusBadge = row._status === 'new'
                        ? <Badge color="green">New</Badge>
                        : row._status === 'updated'
                          ? <Badge color="amber">Changed</Badge>
                          : <Badge color="gray">Duplicate</Badge>
                      return (
                      <tr key={i} style={{ borderBottom:'1px solid #f5f5f5', background: rowBg, opacity: row._selected ? 1 : 0.55 }}>
                        <td style={{ padding:'8px 10px' }}>
                          <input type="checkbox" checked={!!row._selected} onChange={e => setImportRows(rows => rows.map((r,j) => j===i ? {...r,_selected:e.target.checked} : r))} />
                        </td>
                        <td style={{ padding:'7px 10px', whiteSpace:'nowrap' }}>{statusBadge}</td>
                        <td style={{ padding:'6px 10px' }}>
                          {row.image_url
                            ? <img src={row.image_url} alt="" style={{ width:32, height:32, objectFit:'cover', borderRadius:6, display:'block' }} onError={e=>e.target.style.display='none'} />
                            : <div style={{ width:32, height:32, borderRadius:6, background:'#f0f0f0' }} />}
                        </td>
                        {['product_name','category','brand','age_range','pieces','cost_price','sell_price','stock_qty','unit','sizes','weight','dimensions','tags','notes'].map(k=>{
                          const isChanged = changed.has(k)
                          return (
                          <td key={k} style={{ padding:'7px 10px', background: isChanged ? '#fff3df' : 'transparent', borderRadius: isChanged ? 6 : 0 }}
                            title={isChanged ? `Was: ${normVal(row._old?.[k]) || '(empty)'}` : undefined}>
                            <input value={row[k]||''} onChange={e => setImportRows(rows => rows.map((r,j) => j===i ? {...r,[k]:e.target.value, ...(k==='cost_price' ? {cost_usd:''} : {})} : r))}
                              style={{ width: k==='product_name'?140:80, border:'none', background:'transparent', fontSize:12, fontFamily:'inherit', outline:'none', color:'#0d1b2a', fontWeight: isChanged ? 700 : 400 }} />
                            {k==='cost_price' && row.cost_usd && (
                              <div style={{ fontSize:10, color:'#8aa', whiteSpace:'nowrap' }}>${row.cost_usd} USD</div>
                            )}
                            {isChanged && row._old && (
                              <div style={{ fontSize:10, color:'#c9a', textDecoration:'line-through', whiteSpace:'nowrap', maxWidth:140, overflow:'hidden', textOverflow:'ellipsis' }}>
                                {normVal(row._old[k]) || '(empty)'}
                              </div>
                            )}
                          </td>
                          )
                        })}
                      </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div style={{ display:'flex', gap:10, justifyContent:'flex-end' }}>
                <Button variant="ghost" onClick={() => { setImportModal(false); setImportRows([]) }}>Cancel</Button>
                <Button onClick={confirmImport} disabled={saving || !activeSupplier || !importRows.some(r=>r._selected)}>
                  {saving ? 'Importing…' : `Import ${importRows.filter(r=>r._selected).length} selected`}
                </Button>
              </div>
            </>
          )}
        </Modal>
      )}

      {/* Create Purchase Order modal */}
      {photoModal && (() => {
        const rows = photoModal.rows
        const willApply = rows.filter(r => r.enabled).length
        const exactCount = rows.filter(r => r.exact).length
        return (
        <Modal title="Use a photo from another vendor"
          subtitle={`${rows.length} product${rows.length === 1 ? '' : 's'} without a photo match one another vendor has photographed · ${exactCount} name${exactCount === 1 ? '' : 's'} identical`}
          onClose={photoBusy ? () => {} : closePhotoModal} width={820}>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 14, fontSize: 12, color: '#888' }}>
            <span><b style={{ color: '#0d1b2a' }}>{willApply}</b> confirmed</span>
            <span style={{ color: '#ddd' }}>·</span>
            <button onClick={() => setPhotoModal(m => ({ ...m, rows: m.rows.map(r => ({ ...r, enabled: true })) }))}
              style={{ background: 'none', border: 'none', color: '#FFA500', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12 }}>Confirm all</button>
            <span style={{ color: '#ddd' }}>·</span>
            <button onClick={() => setPhotoModal(m => ({ ...m, rows: m.rows.map(r => ({ ...r, enabled: r.exact })) }))}
              style={{ background: 'none', border: 'none', color: '#888', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12 }}>Only identical names</button>
            <span style={{ color: '#ddd' }}>·</span>
            <button onClick={() => setPhotoModal(m => ({ ...m, rows: m.rows.map(r => ({ ...r, enabled: false })) }))}
              style={{ background: 'none', border: 'none', color: '#aaa', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12 }}>Clear</button>
          </div>

          <div style={{ maxHeight: '54vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {rows.map(r => (
              <label key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '9px 11px', border: `1px solid ${r.enabled ? '#f0dfc2' : '#f0ece4'}`, borderRadius: 11, background: r.enabled ? '#fffdfa' : '#fafafa', cursor: 'pointer' }}>
                <input type="checkbox" checked={r.enabled} onChange={e => setPhotoRow(r.id, { enabled: e.target.checked })}
                  style={{ width: 16, height: 16, flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: '#0d1b2a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={r.name}>{r.name}</div>
                  <div style={{ fontSize: 10.5, color: '#bbb', marginTop: 2 }}>{r.vendor} · no photo</div>
                </div>
                <span style={{ fontSize: 15, color: '#d8d2c8', flexShrink: 0 }}>←</span>
                <img src={r.url} alt="" style={{ width: 46, height: 46, borderRadius: 8, objectFit: 'contain', background: '#f7f5f2', flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: '#0d1b2a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={r.sourceName}>{r.sourceName}</div>
                  <div style={{ fontSize: 10.5, color: '#bbb', marginTop: 2 }}>{r.sourceVendor}</div>
                </div>
                <span style={{ fontSize: 10, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.4px', flexShrink: 0, borderRadius: 6, padding: '2px 7px',
                  color: r.exact ? '#1D8A5B' : '#b8740a', background: r.exact ? '#EAF7EF' : '#FFF6E5', border: `1px solid ${r.exact ? '#c9ebd6' : '#f3e0bb'}` }}>
                  {r.exact ? 'Same name' : `${Math.round(r.score * 100)}% alike`}
                </span>
              </label>
            ))}
          </div>

          <div style={{ fontSize: 11.5, color: '#bbb', marginTop: 12, lineHeight: 1.6 }}>
            Both products end up pointing at the same stored picture, so nothing is uploaded and no extra space is used.
            Check the looser matches — two vendors can name different toys almost the same.
          </div>

          {photoProgress && (
            <div style={{ marginTop: 14 }}>
              <div style={{ height: 7, background: '#f2f0ec', borderRadius: 99, overflow: 'hidden' }}>
                <div style={{ width: `${Math.round(photoProgress.done / photoProgress.total * 100)}%`, height: '100%', background: 'linear-gradient(90deg,#FFA500,#ff8c00)', transition: 'width .2s' }} />
              </div>
              <div style={{ fontSize: 11.5, color: '#bbb', marginTop: 5, textAlign: 'center' }}>Setting {photoProgress.done} of {photoProgress.total}…</div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
            <Button variant="ghost" onClick={closePhotoModal} disabled={photoBusy}>Cancel</Button>
            <Button onClick={applyPhotoMatches} disabled={photoBusy || willApply === 0}>
              <CheckCircle size={14} /> {photoBusy ? 'Setting…' : `Use ${willApply} photo${willApply === 1 ? '' : 's'}`}
            </Button>
          </div>
        </Modal>
        )
      })()}

      {compressModal && (() => {
        const { storage, data, external, none } = compressModal
        const eligible = storage + data
        const p = compressProgress
        const finished = p && !compressBusy && p.done === p.total
        return (
          <Modal title="Compress uploaded photos"
            subtitle="Re-saves each photo at web size over the original — smaller storage, same links"
            onClose={compressBusy ? () => {} : () => { setCompressModal(null); setCompressProgress(null) }} width={520}>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 16 }}>
              {[
                ['On your storage', storage, '#1D9E75', 'will be compressed in place'],
                ['Pasted-in images', data, '#378ADD', 'moved to storage & shrunk'],
                ['External links', external, '#b8ab97', 'left alone — not yours to change'],
                ['No photo', none, '#c4bcb0', 'nothing to do'],
              ].map(([l, v, c, sub]) => (
                <div key={l} style={{ border: '1px solid #f0ece4', borderRadius: 11, padding: '11px 13px', background: '#fffdfa' }}>
                  <div style={{ fontSize: 20, fontWeight: 800, color: c, letterSpacing: '-0.4px' }}>{v}</div>
                  <div style={{ fontSize: 11.5, fontWeight: 700, color: '#0d1b2a' }}>{l}</div>
                  <div style={{ fontSize: 10.5, color: '#b8ab97', marginTop: 1 }}>{sub}</div>
                </div>
              ))}
            </div>

            {!p && (
              <div style={{ background: '#fffaf2', border: '1px solid #f3e4c8', borderRadius: 10, padding: '11px 13px', fontSize: 12, color: '#8a6a2a', lineHeight: 1.6, marginBottom: 16 }}>
                <AlertTriangle size={13} style={{ verticalAlign: -2, marginRight: 5 }} />
                Photos are shrunk to ~1000px and re-saved <b>over the originals</b>. On screen they look the same, but the full-size original is replaced and this can't be undone. Photos already small enough are skipped. Anything that can't be read is left untouched.
              </div>
            )}

            {p && (
              <div style={{ marginBottom: 16 }}>
                <div style={{ height: 8, background: '#f2f0ec', borderRadius: 99, overflow: 'hidden' }}>
                  <div style={{ width: `${p.total ? Math.round(p.done / p.total * 100) : 0}%`, height: '100%', background: finished ? '#1D9E75' : 'linear-gradient(90deg,#FFA500,#ff8c00)', transition: 'width .2s' }} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#666', marginTop: 8 }}>
                  <span>{finished ? 'Done' : `Compressing ${p.done} of ${p.total}…`}</span>
                  <span><b style={{ color: '#1D9E75' }}>{humanBytes(p.saved)}</b> saved</span>
                </div>
                {finished && (
                  <div style={{ fontSize: 11.5, color: '#aaa', marginTop: 4 }}>
                    {p.shrunk} shrunk · {p.skipped} already small · {p.failed} couldn't be read
                  </div>
                )}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <Button variant="ghost" onClick={() => { setCompressModal(null); setCompressProgress(null) }} disabled={compressBusy}>
                {finished ? 'Close' : 'Cancel'}
              </Button>
              {!finished && (
                <Button onClick={runCompress} disabled={compressBusy || eligible === 0}>
                  <Minimize2 size={14} /> {compressBusy ? 'Working…' : `Compress ${eligible} photo${eligible === 1 ? '' : 's'}`}
                </Button>
              )}
            </div>
          </Modal>
        )
      })()}

      {poModal && (
        <Modal title="Create Purchase Order" subtitle={`${poModal.product_name} · ${poModal.supplier_name}`} onClose={() => setPoModal(null)} width={440}>
          <div style={{ display:'flex', alignItems:'center', gap:12, background:'#f8f7f4', borderRadius:10, padding:'12px 14px', marginBottom:20 }}>
            {poModal.image_url && <img src={poModal.image_url} alt="" style={{ width:48, height:48, objectFit:'contain', borderRadius:8, background:'#fff' }} onError={e=>e.target.style.display='none'} />}
            <div>
              <div style={{ fontSize:13, fontWeight:700, color:'#0d1b2a' }}>{poModal.product_name}</div>
              <div style={{ fontSize:11, color:'#aaa' }}>Supplier: {poModal.supplier_name} · SKU: {poModal.sku || '—'}</div>
              {poModal.cost_price && <div style={{ fontSize:12, color:'#1D9E75', fontWeight:600, marginTop:2 }}>Catalog cost: MVR {Number(poModal.cost_price).toFixed(2)}</div>}
            </div>
          </div>
          <FormRow>
            <Input label="Quantity *" type="number" min="1" value={poForm.qty} onChange={e=>setPoForm(p=>({...p,qty:e.target.value}))} />
            <Input label="Unit cost (MVR) *" type="number" min="0" step="0.01" value={poForm.unit_cost} onChange={e=>setPoForm(p=>({...p,unit_cost:e.target.value}))} />
          </FormRow>
          <Input label="Expected delivery date" type="date" value={poForm.expected_date} onChange={e=>setPoForm(p=>({...p,expected_date:e.target.value}))} style={{ marginBottom:8 }} />
          {poForm.qty && poForm.unit_cost && (
            <div style={{ background:'#E1F5EE', borderRadius:9, padding:'10px 14px', fontSize:13, color:'#1D9E75', fontWeight:600, marginBottom:20 }}>
              Total: MVR {(parseFloat(poForm.qty)*parseFloat(poForm.unit_cost)).toFixed(2)}
            </div>
          )}
          <div style={{ display:'flex', gap:10, justifyContent:'flex-end' }}>
            <Button variant="ghost" onClick={() => setPoModal(null)}>Cancel</Button>
            <Button onClick={createPO} disabled={saving}>{saving ? 'Creating…' : 'Create Purchase Order'}</Button>
          </div>
        </Modal>
      )}

      {batchPoModal && (
        <Modal title={`Batch Purchase Order — ${batchPoItems.length} items`} subtitle="One grouped order · single invoice · arrives together · shared extra costs" onClose={() => setBatchPoModal(false)} width={680}>
          <Input label="Expected delivery date" type="date" value={batchPoDate} onChange={e=>setBatchPoDate(e.target.value)} style={{marginBottom:16}} />
          <div style={{border:'1px solid #f0f0f0',borderRadius:10,overflow:'hidden',marginBottom:16,maxHeight:360,overflowY:'auto'}}>
            <table style={{width:'100%',borderCollapse:'collapse',fontSize:12}}>
              <thead>
                <tr style={{background:'#fafafa'}}>
                  <th style={{padding:'8px 12px',textAlign:'left',fontWeight:600,color:'#999',fontSize:11,textTransform:'uppercase'}}>Product</th>
                  <th style={{padding:'8px 12px',textAlign:'left',fontWeight:600,color:'#999',fontSize:11,textTransform:'uppercase'}}>Supplier</th>
                  <th style={{padding:'8px 12px',textAlign:'right',fontWeight:600,color:'#999',fontSize:11,textTransform:'uppercase',width:80}}>Qty</th>
                  <th style={{padding:'8px 12px',textAlign:'right',fontWeight:600,color:'#999',fontSize:11,textTransform:'uppercase',width:110}}>Unit cost (MVR)</th>
                  <th style={{padding:'8px 12px',textAlign:'right',fontWeight:600,color:'#999',fontSize:11,textTransform:'uppercase',width:100}}>Total</th>
                </tr>
              </thead>
              <tbody>
                {batchPoItems.map((item,i) => (
                  <tr key={item.id} style={{borderTop:'1px solid #f5f5f5'}}>
                    <td style={{padding:'8px 12px'}}>
                      <div style={{display:'flex',alignItems:'center',gap:8}}>
                        {item.image_url && <img src={item.image_url} style={{width:28,height:28,objectFit:'contain',borderRadius:5}} onError={e=>e.target.style.display='none'} />}
                        <div>
                          <div style={{fontWeight:600,color:'#0d1b2a'}}>{item.product_name}</div>
                          {item.sku && <div style={{fontSize:10,color:'#aaa'}}>{item.sku}</div>}
                        </div>
                      </div>
                    </td>
                    <td style={{padding:'8px 12px',color:'#666'}}>{item.supplier_name}</td>
                    <td style={{padding:'8px 12px'}}>
                      <input type="number" min="1" value={item.qty}
                        onChange={e => setBatchPoItems(prev => prev.map((it,j) => j===i ? {...it,qty:e.target.value} : it))}
                        style={{width:'100%',padding:'4px 6px',border:'1px solid #ddd',borderRadius:5,fontSize:12,textAlign:'right',fontFamily:'inherit'}} />
                    </td>
                    <td style={{padding:'8px 12px'}}>
                      <input type="number" step="0.01" min="0" value={item.order_cost}
                        onChange={e => setBatchPoItems(prev => prev.map((it,j) => j===i ? {...it,order_cost:e.target.value} : it))}
                        style={{width:'100%',padding:'4px 6px',border:'1px solid #ddd',borderRadius:5,fontSize:12,textAlign:'right',fontFamily:'inherit'}} />
                    </td>
                    <td style={{padding:'8px 12px',textAlign:'right',fontWeight:700,color:'#0d1b2a'}}>
                      MVR {(parseFloat(item.qty||0)*parseFloat(item.order_cost||0)).toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr style={{background:'#fafafa',borderTop:'2px solid #eee'}}>
                  <td colSpan={4} style={{padding:'10px 12px',fontWeight:700,color:'#0d1b2a'}}>Total</td>
                  <td style={{padding:'10px 12px',textAlign:'right',fontWeight:700,color:'#FFA500'}}>
                    MVR {batchPoItems.reduce((s,i)=>s+(parseFloat(i.qty||0)*parseFloat(i.order_cost||0)),0).toFixed(2)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Additional costs — shared across the batch (one payment) */}
          <div style={{ marginTop: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: '#666', textTransform: 'uppercase', letterSpacing: '0.4px' }}>Additional costs ({batchPoExtras.length})</span>
              <Button variant="ghost" onClick={() => setBatchPoExtras(prev => [...prev, { type: 'Shipping / Freight', label: '', amount: '' }])} style={{ fontSize: 12, padding: '4px 10px' }}><Plus size={13} /> Add cost</Button>
            </div>
            {batchPoExtras.length > 0 && (
              <div style={{ border: '1px solid #eee', borderRadius: 10, overflow: 'hidden' }}>
                <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: '#fafafa' }}>
                      <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 600, color: '#999', fontSize: 11, textTransform: 'uppercase' }}>Cost type</th>
                      <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 600, color: '#999', fontSize: 11, textTransform: 'uppercase', width: 140 }}>Amount (MVR)</th>
                      <th style={{ width: 40 }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {batchPoExtras.map((c, idx) => (
                      <tr key={idx} style={{ borderTop: '1px solid #f5f5f5' }}>
                        <td style={{ padding: 6 }}>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <select value={c.type} onChange={e => setBatchPoExtras(prev => prev.map((x,j) => j===idx ? {...x, type: e.target.value} : x))}
                              style={{ flex: c.type === 'Other' ? '0 0 130px' : 1, padding: '6px 8px', border: '1px solid #ddd', borderRadius: 6, fontSize: 12, fontFamily: 'inherit', background: '#fff' }}>
                              {['Alibaba transaction charge', 'China local delivery', 'Shipping / Freight', 'Customs / Duty', 'Other'].map(o => <option key={o} value={o}>{o}</option>)}
                            </select>
                            {c.type === 'Other' && (
                              <input value={c.label} onChange={e => setBatchPoExtras(prev => prev.map((x,j) => j===idx ? {...x, label: e.target.value} : x))} placeholder="Specify cost..."
                                style={{ flex: 1, padding: '6px 8px', border: '1px solid #ddd', borderRadius: 6, fontSize: 12, fontFamily: 'inherit' }} />
                            )}
                          </div>
                        </td>
                        <td style={{ padding: 6 }}>
                          <input type="number" step="0.01" min="0" value={c.amount} onChange={e => setBatchPoExtras(prev => prev.map((x,j) => j===idx ? {...x, amount: e.target.value} : x))} placeholder="0.00"
                            style={{ width: '100%', padding: '6px 8px', border: '1px solid #ddd', borderRadius: 6, fontSize: 12, textAlign: 'right', fontFamily: 'inherit' }} />
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <button className="icon-btn" onClick={() => setBatchPoExtras(prev => prev.filter((_,j) => j!==idx))}><Trash2 size={13} color="#E24B4A" /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12, fontSize: 14, fontWeight: 700, color: '#0d1b2a' }}>
              Grand total: <span style={{ color: '#FFA500', marginLeft: 8 }}>MVR {(batchPoItems.reduce((s,i)=>s+(parseFloat(i.qty||0)*parseFloat(i.order_cost||0)),0) + batchPoExtras.reduce((s,c)=>s+parseFloat(c.amount||0),0)).toFixed(2)}</span>
            </div>
          </div>

          <div style={{display:'flex',gap:10,justifyContent:'flex-end',marginTop:16}}>
            <Button variant="ghost" onClick={() => setBatchPoModal(false)}>Cancel</Button>
            <Button onClick={saveBatchPO} disabled={saving}>{saving?'Creating…':`Create batch order (${batchPoItems.length} item${batchPoItems.length>1?'s':''})`}</Button>
          </div>
        </Modal>
      )}

      {/* Catalog item detail modal */}
      {viewItem && (() => {
        const vm = viewItem
        const m = vm.cost_price > 0 && vm.sell_price > 0 ? Math.round((vm.sell_price - vm.cost_price) / vm.cost_price * 100) : 0
        const stats = [
          vm.cost_price ? { label: 'Cost price', value: `MVR ${Number(vm.cost_price).toFixed(2)}` } : null,
          vm.sell_price ? { label: 'Sell price', value: `MVR ${Number(vm.sell_price).toFixed(2)}` } : null,
          (vm.cost_price && vm.sell_price) ? { label: 'Margin', value: `${m}%`, color: '#1D9E75' } : null,
          { label: 'Unit', value: vm.unit || 'piece' },
          vm.pieces ? { label: 'Pieces', value: vm.pieces } : null,
          vm.sizes ? { label: 'Sizes', value: vm.sizes } : null,
          vm.weight ? { label: 'Weight', value: vm.weight } : null,
          vm.dimensions ? { label: 'Dimensions', value: vm.dimensions } : null,
        ].filter(Boolean)
        return (
        <Modal title="" onClose={() => setViewItem(null)} width={1240}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 40, alignItems: 'stretch' }} className="cat-vm-grid">
            <style>{`@media (max-width: 820px){ .cat-vm-grid { grid-template-columns: 1fr !important; } }`}</style>
            <div style={{ position: 'relative', width: '100%', minHeight: '100%', aspectRatio: '1 / 1', borderRadius: 24, overflow: 'hidden',
              background: '#fff', padding: 28, boxSizing: 'border-box',
              boxShadow: 'inset 0 2px 0 rgba(255,255,255,0.95), inset 0 -4px 10px rgba(0,0,0,0.08), 0 10px 30px rgba(13,27,42,0.12)' }}>
              {(vmPic?.id === vm.id ? vmPic.src : vm.image_url)
                ? <img src={vmPic?.id === vm.id ? vmPic.src : vm.image_url} alt={vm.product_name} style={{ width: '100%', height: '100%', objectFit: 'contain', background: '#fff', borderRadius: 12 }} onError={e=>e.target.style.display='none'} />
                : <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Package size={80} color="#cfcfd6" /></div>}
              {Array.isArray(vm.images) && vm.images.length > 1 && (
                <div style={{ position: 'absolute', left: 14, right: 14, bottom: 14, display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
                  {vm.images.map(src => {
                    const on = (vmPic?.id === vm.id ? vmPic.src : vm.image_url) === src
                    return <img key={src} src={src} alt="" onClick={() => setVmPic({ id: vm.id, src })}
                      style={{ width: 54, height: 54, objectFit: 'contain', background: '#fff', borderRadius: 9, cursor: 'pointer', border: on ? '2px solid #FFA500' : '1px solid #e5e5e5', boxShadow: '0 2px 8px rgba(0,0,0,0.08)' }} />
                  })}
                </div>
              )}
            </div>
            <div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                {vm.category && <Badge color="purple">{vm.category}</Badge>}
                {vm.age_range && <Badge color="blue">{vm.age_range}</Badge>}
                {vm.pieces ? <span style={{ background: '#FFF3D6', color: '#b8740a', padding: '3px 11px', borderRadius: 99, fontSize: 12, fontWeight: 700 }}>{vm.pieces} pieces</span> : null}
              </div>
              <h1 style={{ fontSize: 36, fontWeight: 800, margin: '0 0 6px', color: '#0d1b2a', letterSpacing: '-1px', lineHeight: 1.05 }}>{vm.product_name}</h1>
              <div style={{ fontSize: 14, color: '#888', marginBottom: 16 }}>
                {vm.brand && <span><strong style={{ color: '#555' }}>{vm.brand}</strong> · </span>}
                from <strong style={{ color: '#555' }}>{supplierNames(vm).main}</strong>{supplierNames(vm).sub ? ` (${supplierNames(vm).sub})` : ''}{vm.sku ? ` · SKU ${vm.sku}` : ''}
              </div>
              {vm.description && <p style={{ fontSize: 15.5, color: '#555', lineHeight: 1.6, margin: '0 0 20px' }}>{vm.description}</p>}
              <div className="grid-collapse" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 20 }}>
                {stats.map((s, i) => (
                  <div key={i} style={{ background: '#f8f7f4', borderRadius: 14, padding: '13px 15px' }}>
                    <div style={{ fontSize: 11, color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 5 }}>{s.label}</div>
                    <div style={{ fontSize: 18, fontWeight: 800, color: s.color || '#0d1b2a' }}>{s.value}</div>
                  </div>
                ))}
              </div>
              {vm.custom_fields && typeof vm.custom_fields === 'object' && Object.keys(vm.custom_fields).length > 0 && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10, marginBottom: 20 }}>
                  {Object.entries(vm.custom_fields).map(([k, v]) => (
                    <div key={k} style={{ background: '#f8f7f4', borderRadius: 12, padding: '10px 14px' }}>
                      <div style={{ fontSize: 11, color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>{k}</div>
                      <div style={{ fontSize: 14, fontWeight: 700, color: '#0d1b2a' }}>{String(v)}</div>
                    </div>
                  ))}
                </div>
              )}
              {vm.tags && (
                <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', marginBottom: 22 }}>
                  {vm.tags.split(',').map(t => t.trim()).filter(Boolean).map(tag => (
                    <span key={tag} style={{ background: '#EEEDFE', color: '#6a1b9a', padding: '4px 13px', borderRadius: 99, fontSize: 12.5, fontWeight: 600 }}>{tag}</span>
                  ))}
                </div>
              )}
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                <Button onClick={() => { setViewItem(null); openPO(vm) }}><Truck size={14} /> Create purchase order</Button>
                <Button variant="ghost" onClick={() => { setViewItem(null); openEdit(vm) }}><Edit2 size={14} /> Edit</Button>
                <Button variant="ghost" onClick={() => showBarcode(vm)}><Barcode size={14} /> Barcode</Button>
                <Button variant="ghost" onClick={() => toggleFav(vm.id)}
                  style={{ color: favs.has(vm.id) ? '#FFA500' : undefined, borderColor: favs.has(vm.id) ? '#FFA500' : undefined }}>
                  <Star size={14} fill={favs.has(vm.id) ? '#FFA500' : 'none'} stroke={favs.has(vm.id) ? '#FFA500' : 'currentColor'} />
                  {favs.has(vm.id) ? 'Unfavourite' : 'Favourite'}
                </Button>
              </div>
            </div>
          </div>
        </Modal>
        )
      })()}

      {desk.windows}

      <Toasts toasts={toast.toasts} />
    </div>
  )
}

// ── Apple-style catalog grid ───────────────────────────────
function CatalogGrid({ items, activeSupplier, suppliers, selectMode, selectedIds, onToggleSelect, inventoryNames, onView, onPO, onEdit, onBarcode, onDelete, favs = new Set(), onToggleFav }) {
  const [openMenuId, setOpenMenuId] = useState(null)
  const noPhotos = !items.some(i => i.image_url)
  const inInventory = item => inventoryNames?.has((item.product_name || '').toLowerCase().trim())
  const supplierNames = item => {
    const s = suppliers?.find(x => x.id === item.supplier_id)
    const company = s?.name || item.supplier_name || ''
    const contact = s?.contact_name || ''
    return { main: contact || company, sub: contact ? company : '' }
  }
  return (
    <>
      <style>{`
        @keyframes catIn { from { opacity:0; transform: translateY(14px);} to { opacity:1; transform: translateY(0);} }
        .cat-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(min(100%, 212px), 1fr)); gap:16px; }
        .cat-card { animation:catIn .28s ease both; position:relative; display:flex; flex-direction:column; height:100%; background:#fff; border-radius:18px; overflow:hidden; border:1px solid #ebe6dc; transition:box-shadow .2s, border-color .2s; }
        .cat-card:hover { border-color:#e0d8c9; box-shadow:0 10px 26px rgba(13,27,42,.1); }
        .cat-card.sel { border-color:#FFA500; box-shadow:0 0 0 2px #FFA500; }
        .cat-tile { position:relative; width:100%; aspect-ratio:1; overflow:hidden; cursor:pointer; background:#fff; }
        /* none of them has a photo: a low band, not rows of big empty squares */
        .cat-tile.none { aspect-ratio:16/10; background:#f8f7f4; }
        .cat-tile img { width:100%; height:100%; object-fit:contain; display:block; padding:16px; box-sizing:border-box; }
        .cat-meta { display:flex; gap:6px; flex-wrap:wrap; margin-top:8px; }
        .cat-chip { display:inline-flex; align-items:center; gap:4px; font-size:12px; font-weight:500; color:#4a443b; background:#f8f7f4; padding:3px 9px; border-radius:99px; }
        .cat-chip.up { background:#dff3ea; color:#13543d; }
        .cat-flag { position:absolute; left:10px; top:10px; z-index:2; padding:4px 10px; border-radius:99px; background:rgba(255,255,255,.94); border:1px solid #ebe6dc; color:#93450a; font-size:11.5px; font-weight:500; }
        .cat-kebab { position:absolute; top:8px; right:8px; z-index:4; display:flex; align-items:center; gap:7px; }
        .cat-tray { display:flex; align-items:center; gap:7px; max-width:0; opacity:0; overflow:hidden; transition: max-width .32s cubic-bezier(.2,.7,.3,1), opacity .22s; }
        .cat-tray.open { max-width:160px; opacity:1; }
        .cat-act { width:34px; height:34px; border-radius:11px; border:none; cursor:pointer; display:flex; align-items:center; justify-content:center; flex-shrink:0; background:rgba(255,255,255,0.92); backdrop-filter:blur(6px); box-shadow:0 2px 8px rgba(0,0,0,0.14); transition:transform .15s; }
        .cat-act:hover { transform:scale(1.1); }
        .cat-sel { position:absolute; top:14px; left:14px; z-index:2; width:26px; height:26px; border-radius:8px; border:2px solid rgba(255,255,255,0.9); background:rgba(255,255,255,0.85); cursor:pointer; display:flex; align-items:center; justify-content:center; box-shadow:0 2px 6px rgba(0,0,0,0.12); }
        .cat-sel.on { background:#FFA500; border-color:#FFA500; }
        .cat-body { display:flex; flex-direction:column; flex:1; padding:12px 14px 14px; }
        .cat-name { font-size:14.5px; font-weight:600; line-height:1.35; color:#0d1b2a; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; overflow-wrap:anywhere; }
        .cat-sub { font-size:12px; color:#5f584d; margin-top:2px; }
        .cat-buy { display:flex; align-items:flex-end; justify-content:space-between; gap:8px; margin-top:auto; padding-top:12px; }
        .cat-price b { display:block; font-size:16.5px; font-weight:700; letter-spacing:-.02em; color:#0d1b2a; font-variant-numeric:tabular-nums; }
        .cat-price small { display:block; font-size:12px; color:#5f584d; font-variant-numeric:tabular-nums; }
        .cat-po { flex-shrink:0; min-height:38px; padding:0 14px; display:inline-flex; align-items:center; gap:7px; border:0; border-radius:11px; background:#0d1b2a; color:#fff; font-size:13px; font-weight:600; font-family:inherit; cursor:pointer; transition:background .15s; }
        .cat-po:hover { background:#22384f; }
        @media (max-width: 768px) {
          .cat-grid { grid-template-columns:repeat(auto-fill, minmax(min(100%, 155px), 1fr)); gap:12px; }
          .cat-tile img { padding:12px; }
          .cat-body { padding:10px 12px 12px; }
          .cat-buy { flex-direction:column; align-items:stretch; }
          .cat-po { justify-content:center; }
          .cat-flag { font-size:11px; padding:3px 8px; max-width:62%; }
          /* the actions drop down, so they never cover the label */
          .cat-tray { position:absolute; top:38px; right:0; flex-direction:column; align-items:stretch; max-width:none !important; max-height:0; background:#fff; border-radius:12px; box-shadow:0 8px 24px rgba(0,0,0,.18); transition:max-height .28s ease, opacity .2s; }
          .cat-tray.open { max-height:160px; opacity:1; padding:5px; gap:5px; }
        }
      `}</style>
      <div className="cat-grid">
        {items.map(item => {
          const m = item.cost_price > 0 && item.sell_price > 0 ? Math.round((item.sell_price - item.cost_price) / item.cost_price * 100) : 0
          const sel = selectedIds?.has(item.id)
          const menuOpen = openMenuId === item.id
          return (
            <div key={item.id} className={`cat-card${sel ? ' sel' : ''}`} onMouseEnter={() => { if (openMenuId && openMenuId !== item.id) setOpenMenuId(null) }}>
              <ImageTile src={item.image_url} className={`cat-tile${noPhotos ? ' none' : ''}`} onClick={() => selectMode ? onToggleSelect(item.id) : onView(item)}>
                {item.image_url
                  ? <img src={item.image_url} alt={item.product_name} onError={e=>{e.target.style.display='none'}} />
                  : <div style={{ width:'100%', height:'100%', display:'flex', alignItems:'center', justifyContent:'center', background:'#f8f7f4' }}><Package size={34} color="#c5bdae" /></div>}

                {selectMode && (
                  <div className={`cat-sel ${sel ? 'on' : ''}`} onClick={e => { e.stopPropagation(); onToggleSelect(item.id) }}>
                    {sel && <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M2.5 7L6 10.5L11.5 3.5" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>}
                  </div>
                )}

                {!inInventory(item) && !selectMode && <span className="cat-flag">Not in inventory</span>}

                {!selectMode && (
                  <div className={`cat-kebab ${menuOpen ? 'pinned' : ''}`} onClick={e => e.stopPropagation()}>
                    <div className={`cat-tray ${menuOpen ? 'open' : ''}`}>
                      <button className="cat-act" title="Barcode" onClick={() => onBarcode(item)}><Barcode size={15} color="#FFA500" /></button>
                      <button className="cat-act" title="Edit" onClick={() => onEdit(item)}><Edit2 size={15} color="#0d1b2a" /></button>
                      <button className="cat-act" title="Delete" onClick={() => onDelete(item)}><Trash2 size={15} color="#E24B4A" /></button>
                    </div>
                    <button className="cat-act" title={favs.has(item.id) ? 'Remove from favourites' : 'Add to favourites'} aria-pressed={favs.has(item.id)} onClick={() => onToggleFav && onToggleFav(item.id)}>
                      <Star size={15} fill={favs.has(item.id) ? '#FFA500' : 'none'} stroke={favs.has(item.id) ? '#FFA500' : '#5f584d'} />
                    </button>
                    <button className="cat-act" title="More" aria-expanded={menuOpen} onClick={() => setOpenMenuId(menuOpen ? null : item.id)}>
                      {menuOpen ? <X size={15} color="#0d1b2a" /> : <MoreVertical size={15} color="#0d1b2a" />}
                    </button>
                  </div>
                )}
              </ImageTile>

              <div className="cat-body">
                <div className="cat-name" title={item.product_name}>{item.product_name}</div>
                <div className="cat-sub">{!activeSupplier && `${supplierNames(item).main} · `}{item.category || item.unit}</div>
                <div className="cat-meta">
                  {item.pieces ? <span className="cat-chip"><BrickIcon size={14} color="#b87700" /> {item.pieces}</span> : null}
                  {item.age_range ? <span className="cat-chip"><CakeIcon size={13} color="#2b6fae" /> {item.age_range}</span> : null}
                  {m > 0 && <span className="cat-chip up" title="Added on top of the cost">+{m}%</span>}
                </div>
                <div className="cat-buy">
                  <div className="cat-price">
                    <b>{item.sell_price ? `MVR ${Number(item.sell_price).toFixed(2)}` : (item.cost_price ? '—' : 'No price')}</b>
                    {item.cost_price ? <small>Cost MVR {Number(item.cost_price).toFixed(2)}</small> : null}
                  </div>
                  {!selectMode && <button className="cat-po" onClick={() => onPO(item)}><Truck size={15} /> Order</button>}
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}
