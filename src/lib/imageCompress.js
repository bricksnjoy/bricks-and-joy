// Shrinking photos to a size that suits a web shop.
//
// A photo straight off a phone is 1–3 MB and thousands of pixels wide — far more
// than a product card or listing ever shows. Re-drawn at a sensible width and
// re-encoded, the same picture is a fraction of the size with no visible loss on
// screen. This is used both to compress the photos already uploaded and, later,
// to shrink new ones as they arrive.

export const DEFAULTS = { maxDim: 1000, quality: 0.82 }

export const humanBytes = n => {
  if (!n && n !== 0) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

export const isDataUrl = u => /^data:image\//i.test(String(u || ''))
export const isHttpUrl = u => /^https?:\/\//i.test(String(u || ''))

// The object name inside the `uploads` bucket, taken from a public URL, so the
// compressed version can be written back over exactly the same object — which
// keeps the URL, and therefore every product that already points at it, working.
// Returns null when the URL points somewhere else (an external link).
//
// Three shapes are recognised, because pictures uploaded at different times
// live at different addresses and all of them are still in the database:
//   .../object/public/uploads/NAME   — the old Supabase URLs
//   .../api/storage/uploads/NAME     — served by our own API
//   https://files.example.com/NAME   — Cloudflare R2's public bucket domain
const R2_BASE = (process.env.REACT_APP_R2_PUBLIC_BASE || '').replace(/\/+$/, '')

export function storagePathFromUrl(url) {
  const s = String(url || '')

  const legacy = s.match(/\/object\/(?:public|sign)\/uploads\/([^?]+)/)
  if (legacy) return decode(legacy[1])

  const viaApi = s.match(/\/storage\/uploads\/([^?/]+)/)
  if (viaApi) return decode(viaApi[1])

  if (R2_BASE && s.startsWith(R2_BASE + '/')) {
    const rest = s.slice(R2_BASE.length + 1).split('?')[0]
    if (rest && !rest.includes('/')) return decode(rest)
  }

  return null
}

function decode(s) {
  try { return decodeURIComponent(s) } catch { return s }
}

export const isStorageUrl = u => storagePathFromUrl(u) != null

// Draw a blob onto a canvas at the capped size and re-encode it. Honours the
// photo's own orientation so nothing ends up sideways, and lays it on white so a
// transparent PNG doesn't turn black when it becomes a JPEG.
//
// Returns { blob, width, height } — or throws if the image can't be decoded.
export async function compressImage(blob, { maxDim = DEFAULTS.maxDim, quality = DEFAULTS.quality } = {}) {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  try {
    const { width: w, height: h } = bmp
    const scale = Math.min(1, maxDim / Math.max(w, h))
    const cw = Math.max(1, Math.round(w * scale))
    const ch = Math.max(1, Math.round(h * scale))
    const canvas = document.createElement('canvas')
    canvas.width = cw; canvas.height = ch
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, cw, ch)
    // The best resampling the browser has — the default is tuned for speed and
    // leaves a shrunk photo visibly softer.
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bmp, 0, 0, cw, ch)
    const out = await new Promise((res, rej) =>
      canvas.toBlob(b => b ? res(b) : rej(new Error('Could not encode image')), 'image/jpeg', quality))
    return { blob: out, width: cw, height: ch }
  } finally {
    bmp.close?.()
  }
}

// Worth compressing? Skip anything already small enough that re-encoding would
// only cost quality for a handful of saved bytes.
export function worthCompressing(bytes) {
  return typeof bytes === 'number' && bytes > 160 * 1024   // ~160 KB
}

// ── Empty edges ───────────────────────────────────────────────────────────────
// Supplier photos often put the toy in one corner of a big white (or see-through)
// canvas. The shop shows the whole picture, so the toy comes out small. This
// finds the toy — everything that isn't near-white or transparent — and crops
// to it with a small even margin.

// Read a picture's pixels. Our own storage is read through the API (same
// origin), so the canvas is never "tainted" by a cross-site image.
const API_BASE = (process.env.REACT_APP_API_URL || '/api').replace(/\/+$/, '')
export async function fetchImageBlob(url) {
  const path = storagePathFromUrl(url)
  // Another site's picture comes through our shop's image relay, which only
  // passes on pictures that are a product's photo
  const src = path ? `${API_BASE}/storage/uploads/${encodeURIComponent(path)}`
    : /^https?:\/\//i.test(String(url)) ? `${API_BASE}/shop/img?u=${encodeURIComponent(url)}` : url
  const res = await fetch(src)
  if (!res.ok) throw new Error(`Could not read the photo (${res.status})`)
  return res.blob()
}

/**
 * How much of the picture is empty edge, and the box the toy sits in.
 * @returns {Promise<{w:number,h:number,box:{x:number,y:number,w:number,h:number},fill:number}>}
 *   fill = the toy's box as a share of the whole picture (1 = no empty edges)
 */
export async function measureEdges(blob) {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  try {
    const { width: W, height: H } = bmp
    // Measured on a small copy — plenty to find the edges, and quick.
    const s = Math.min(1, 400 / Math.max(W, H))
    const w = Math.max(1, Math.round(W * s)), h = Math.max(1, Math.round(H * s))
    const c = document.createElement('canvas'); c.width = w; c.height = h
    const ctx = c.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(bmp, 0, 0, w, h)
    const d = ctx.getImageData(0, 0, w, h).data
    const solid = i => d[i + 3] > 24 && !(d[i] > 238 && d[i + 1] > 238 && d[i + 2] > 238)
    let x0 = w, y0 = h, x1 = -1, y1 = -1
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (solid((y * w + x) * 4)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
    }
    if (x1 < 0) return { w: W, h: H, box: { x: 0, y: 0, w: W, h: H }, fill: 1 }   // all white — leave it
    const box = { x: Math.floor(x0 / s), y: Math.floor(y0 / s), w: Math.ceil((x1 - x0 + 1) / s), h: Math.ceil((y1 - y0 + 1) / s) }
    // Judged on a square, the way the shop shows it.
    const side = Math.max(box.w, box.h)
    return { w: W, h: H, box, fill: Math.min(1, side / Math.max(W, H)) }
  } finally { bmp.close?.() }
}

// Unsharp mask: brings back edge crispness lost to enlarging or soft
// compression. A light blur is subtracted from the picture and the difference
// added back; tiny differences (flat areas, JPEG noise) are left alone so the
// noise is not sharpened along with the detail.
export function sharpenCanvas(canvas, { amount = 0.7, threshold = 3 } = {}) {
  const { width: w, height: h } = canvas
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const img = ctx.getImageData(0, 0, w, h)
  const src = img.data
  const tmp = new Float32Array(w * h * 3)
  const blur = new Float32Array(w * h * 3)
  // [1 2 1]/4 across, then down — a small Gaussian.
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const l = Math.max(0, x - 1), r = Math.min(w - 1, x + 1)
    for (let c = 0; c < 3; c++) tmp[(y * w + x) * 3 + c] = (src[(y * w + l) * 4 + c] + 2 * src[(y * w + x) * 4 + c] + src[(y * w + r) * 4 + c]) / 4
  }
  for (let y = 0; y < h; y++) {
    const u = Math.max(0, y - 1), d = Math.min(h - 1, y + 1)
    for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) blur[(y * w + x) * 3 + c] = (tmp[(u * w + x) * 3 + c] + 2 * tmp[(y * w + x) * 3 + c] + tmp[(d * w + x) * 3 + c]) / 4
  }
  for (let i = 0, j = 0; i < src.length; i += 4, j += 3) {
    for (let c = 0; c < 3; c++) {
      const diff = src[i + c] - blur[j + c]
      if (Math.abs(diff) > threshold) src[i + c] = Math.max(0, Math.min(255, src[i + c] + amount * diff))
    }
  }
  ctx.putImageData(img, 0, 0)
}

/**
 * Make a photo look its best on the product page: crop away empty edges (when
 * there are enough to matter), enlarge a small picture to `minSide` with the
 * browser's best resampling, and sharpen what was enlarged.
 * Returns null when the photo is already big and tight enough to leave alone.
 */
export async function enhancePhoto(blob, { margin = 0.05, minGain = 0.08, minSide = 1600, maxDim = 2000, quality = 0.92 } = {}) {
  const m = await measureEdges(blob)
  const trim = m.fill <= 1 - minGain
  let sx = 0, sy = 0, sw = m.w, sh = m.h
  if (trim) {
    const pad = Math.round(Math.max(m.box.w, m.box.h) * margin)
    sx = Math.max(0, m.box.x - pad); sy = Math.max(0, m.box.y - pad)
    sw = Math.min(m.w - sx, m.box.w + pad * 2); sh = Math.min(m.h - sy, m.box.h + pad * 2)
  }
  const small = Math.max(sw, sh) < minSide
  if (!trim && !small) return null
  const scale = Math.min(maxDim / Math.max(sw, sh), Math.max(1, minSide / Math.max(sw, sh)))
  const cw = Math.round(sw * scale), ch = Math.round(sh * scale)
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  try {
    const c = document.createElement('canvas'); c.width = cw; c.height = ch
    const ctx = c.getContext('2d', { willReadFrequently: true })
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cw, ch)
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, cw, ch)
    // The more it was enlarged, the more it needs sharpening (within reason).
    if (scale > 1.05) sharpenCanvas(c, { amount: Math.min(1.1, 0.45 + 0.35 * (scale - 1)), threshold: 3 })
    const out = await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('Could not encode image')), 'image/jpeg', quality))
    return { blob: out, width: cw, height: ch, trimmed: trim, enlarged: scale > 1.05 }
  } finally { bmp.close?.() }
}

/**
 * Crop away empty edges, leaving `margin` (share of the toy's size) around it.
 * Returns null when there is nothing worth trimming.
 */
export async function trimEdges(blob, { margin = 0.06, minGain = 0.12, maxDim = 2000, quality = 0.92 } = {}) {
  const m = await measureEdges(blob)
  if (m.fill > 1 - minGain) return null
  const pad = Math.round(Math.max(m.box.w, m.box.h) * margin)
  const sx = Math.max(0, m.box.x - pad), sy = Math.max(0, m.box.y - pad)
  const sw = Math.min(m.w - sx, m.box.w + pad * 2), sh = Math.min(m.h - sy, m.box.h + pad * 2)
  const scale = Math.min(1, maxDim / Math.max(sw, sh))
  const cw = Math.round(sw * scale), ch = Math.round(sh * scale)
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  try {
    const c = document.createElement('canvas'); c.width = cw; c.height = ch
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cw, ch)
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, cw, ch)
    const out = await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('Could not encode image')), 'image/jpeg', quality))
    return { blob: out, before: m.fill, width: cw, height: ch }
  } finally { bmp.close?.() }
}
