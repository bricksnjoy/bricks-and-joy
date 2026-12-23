// Pictures in and out of Cloudflare R2.
//
// The front end still writes supabase.storage.from('uploads').upload(...); the
// shim posts here instead. Files arrive already shrunk by the browser (see
// src/lib/imageCompress.js), so these are tens of kilobytes, not megabytes.
//
// Who may upload, and under what name, is the interesting part:
//
//   staff     — may name the object. The supplier catalog re-compresses photos
//               in place and has to write back to the exact same key, or every
//               image_url in the database would need rewriting.
//   everyone  — a shopper paying by transfer uploads their slip at checkout,
//               and checkout happens before there is an account. So anonymous
//               uploads are allowed, but the server picks the name, refuses to
//               overwrite anything, and only takes images and PDFs.
//
// "Only images and PDFs" is decided by reading the file, not by believing the
// type the browser sends with it — see lib/filetype.js.

const express = require('express')
const multer = require('multer')
const rateLimit = require('express-rate-limit')
const crypto = require('crypto')
const { pipeline } = require('stream')
const r2 = require('../lib/r2')
const pictures = require('../lib/pictures')
const { sniff } = require('../lib/filetype')
const db = require('../db')
const { visitor } = require('../lib/flood')

const router = express.Router()

const MAX_BYTES = Number(process.env.UPLOAD_MAX_BYTES || 10 * 1024 * 1024)

const ALLOWED = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
  'image/avif', 'application/pdf',
])

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1 },
})

// Staff may also store a short video for the home banner: bigger, and only them
const VIDEO_MAX_BYTES = Number(process.env.VIDEO_MAX_BYTES || 60 * 1024 * 1024)
const VIDEO = new Set(['video/mp4', 'video/quicktime', 'video/webm'])
const staffUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: VIDEO_MAX_BYTES, files: 1 },
})
const pickUpload = (req, res, next) =>
  (req.auth?.role === 'staff' ? staffUpload : upload).single('file')(req, res, next)

// An open upload endpoint is an invitation to fill someone else's bucket, so
// anonymous callers get a modest allowance.
const anonLimit = rateLimit({
  // enough for a lot of slips from one mobile network's shared address
  windowMs: 10 * 60 * 1000, max: Number(process.env.UPLOADS_PER_10MIN || 60), keyGenerator: visitor,
  standardHeaders: true, legacyHeaders: false,
  skip: req => req.auth?.role === 'staff',
  message: { data: null, error: { message: 'Too many uploads — try again shortly' } },
})

const extFor = (mime, fallback) => ({
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/heic': 'heic', 'image/heif': 'heif', 'image/avif': 'avif',
  'application/pdf': 'pdf',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
}[mime] || fallback || 'bin')

const fail = (res, status, message) =>
  res.status(status).json({ data: null, error: { message } })

router.post('/:bucket/upload', anonLimit, pickUpload, async (req, res) => {
  if (!r2.configured()) return fail(res, 503, 'File storage is not configured on this server')
  if (req.params.bucket !== r2.BUCKET()) return fail(res, 404, `No bucket named '${req.params.bucket}'`)
  if (!req.file) return fail(res, 400, 'No file was sent')

  // What the upload claims to be, and what it actually is. The claim is only
  // used to word the refusal; everything after this point goes by the bytes,
  // because the claim is chosen by whoever is posting and the bytes are not.
  const claimed = req.file.mimetype || 'application/octet-stream'
  const type = sniff(req.file.buffer)
  const staffVideo = req.auth?.role === 'staff' && VIDEO.has(type)
  if (!staffVideo && req.file.size > MAX_BYTES) return fail(res, 413, 'That file is too large')
  if (!staffVideo && (!type || !ALLOWED.has(type))) {
    return fail(res, 415, claimed && claimed !== 'application/octet-stream'
      ? `That file is not a picture or a PDF, whatever its name says (it was sent as ${claimed})`
      : 'That file is not a picture or a PDF')
  }

  const isStaff = req.auth?.role === 'staff'
  const requested = String(req.body?.name || '')
  const upsert = String(req.body?.upsert) === 'true'

  let key
  if (isStaff && requested) {
    if (!r2.isSafeKey(requested)) return fail(res, 400, 'That file name has characters that are not allowed')
    key = requested
  } else {
    // Everyone else gets a name we choose. `web-` marks it as having come from
    // the public site, so it can never collide with, or overwrite, a product
    // photo or a staff-uploaded slip.
    //
    // The bucket is public — product photos need to be — so the name is the
    // only thing keeping a stranger away from a customer's bank slip. It was a
    // millisecond and six characters of Math.random(), which is neither
    // unpredictable nor much of a search space next to a guessable timestamp.
    // randomUUID is 122 bits from the system's cryptographic source.
    key = `web-${crypto.randomUUID()}.${extFor(type, 'jpg')}`
  }

  if (!isStaff || !upsert) {
    try {
      if (await r2.exists(key)) return fail(res, 409, 'A file with that name already exists')
    } catch (e) {
      return fail(res, 502, `Storage did not answer: ${e.message}`)
    }
  }

  try {
    const out = await r2.put(key, req.file.buffer, type)
    return res.json({
      data: { path: out.key, publicUrl: out.url, size: req.file.size, contentType: type },
      error: null,
    })
  } catch (e) {
    console.error('[storage] upload failed:', e.message)
    return fail(res, 502, `Upload failed: ${e.message}`)
  }
})

// Serving the files ourselves. Only used until a public bucket domain is
// connected in Cloudflare — after that R2_PUBLIC_BASE is set and browsers go
// straight to Cloudflare, which is both faster and free.
// Smaller copies of a photo, for the shop's rows of cards. A phone was fetching
// 2000-pixel, 300KB photos for 200-pixel tiles and drawing each one half-done
// while it arrived. ?w=640 gives a WebP no wider or taller than 640, made the
// first time it is asked for and kept in the bucket beside the original, so it
// is only ever made once. Only these widths, so the bucket can't be filled with
// copies at every size, and only of pictures that already exist.
const THUMB_WIDTHS = new Set(pictures.WIDTHS)
let sharpLib
function loadSharp() {
  if (sharpLib === undefined) {
    try { sharpLib = require('sharp') } catch (e) { sharpLib = null; console.error('[storage] sharp not available:', e.message) }
  }
  return sharpLib
}
const making = new Map() // thumb key -> promise, so ten shoppers at once make it once
// A picture can be tiny to send and gigantic to open. Bigger than any phone's
// photo is not opened at all.
const MAX_PIXELS = 60_000_000
const keyOf = raw => { try { return decodeURIComponent(raw) } catch { return '' } }
async function thumbOf(key, w) {
  if (/^w\d+-/.test(key)) return null   // never a copy of a copy
  const tkey = pictures.thumbKey(key, w)
  if (!r2.isSafeKey(tkey)) return null
  if (await r2.exists(tkey).catch(() => false)) return tkey
  if (!making.has(tkey)) {
    making.set(tkey, (async () => {
      const sharp = loadSharp()
      if (!sharp) return null
      const obj = await r2.get(key)
      if (!/^image\//.test(obj.ContentType || '')) return null
      const chunks = []
      for await (const c of obj.Body) chunks.push(c)
      const out = await sharp(Buffer.concat(chunks), { failOn: 'none', limitInputPixels: MAX_PIXELS }).rotate()
        .resize({ width: w, height: w, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 }).toBuffer()
      await r2.put(tkey, out, 'image/webp')
      return tkey
    })().catch(e => { console.error('[storage] thumbnail failed:', key, e.message); return null })
      .finally(() => setTimeout(() => making.delete(tkey), 1000)))
  }
  return making.get(tkey)
}

router.get('/:bucket/:key', async (req, res) => {
  if (!r2.configured()) return res.status(503).end()
  if (req.params.bucket !== r2.BUCKET()) return res.status(404).end()

  let key = keyOf(req.params.key)
  if (!r2.isSafeKey(key)) return res.status(400).end()

  try {
    const w = Number(req.query.w)
    if (THUMB_WIDTHS.has(w)) {
      // Anything that can't be made smaller is served as it is.
      const tkey = await thumbOf(key, w)
      if (tkey) key = tkey
    }
    const pic = await pictures.load(key, r2.get)
    if (pic) return pictures.send(res, pic)
    const obj = await r2.get(key)
    res.set('Content-Type', obj.ContentType || 'application/octet-stream')
    res.set('Cache-Control', 'public, max-age=31536000, immutable')
    if (obj.ContentLength) res.set('Content-Length', String(obj.ContentLength))
    // pipeline, not pipe: when a shopper leaves the page mid-download, pipe()
    // leaves the R2 side open, and each one keeps a socket from the S3 client's
    // small pool. Enough of those and every picture waits for a free socket.
    pipeline(obj.Body, res, err => {
      if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('[storage] stream failed:', err.message)
    })
  } catch (e) {
    if (e?.$metadata?.httpStatusCode === 404 || e?.name === 'NoSuchKey') return res.status(404).end()
    console.error('[storage] read failed:', e.message)
    res.status(502).end()
  }
})

// After a restart the photos in memory are gone. The ones every visitor sees
// first — each toy's main photo, card size — are fetched again quietly.
router.warm = async () => {
  if (!r2.configured()) return
  const { rows } = await db.query('select photo_url from shop_products where photo_url is not null')
  const keys = [...new Set(rows.map(p => /\/uploads\/([^/?]+)$/.exec(p.photo_url)?.[1]).filter(k => k && r2.isSafeKey(k)))]
  const next = async () => {
    for (let key; (key = keys.pop());) {
      try { await pictures.load(await thumbOf(key, 640) || key, r2.get) } catch (e) { console.error('[storage] not warmed:', key, e.message) }
    }
  }
  await Promise.all([next(), next(), next()])
  const { count, bytes } = pictures.size()
  console.log(`[storage] ${count} photos ready in memory (${Math.round(bytes / 1024)} KB)`)
}

// Staff only — removing a picture that is still referenced somewhere leaves a
// broken image, so this is never called automatically.
router.delete('/:bucket/:key', async (req, res) => {
  if (req.auth?.role !== 'staff') return fail(res, 403, 'Staff only')
  if (req.params.bucket !== r2.BUCKET()) return fail(res, 404, 'No such bucket')

  const key = keyOf(req.params.key)
  if (!r2.isSafeKey(key)) return fail(res, 400, 'Bad file name')

  try {
    await r2.remove(key)
    return res.json({ data: { path: key }, error: null })
  } catch (e) {
    return fail(res, 502, e.message)
  }
})

router.get('/:bucket', async (req, res) => {
  if (req.auth?.role !== 'staff') return fail(res, 403, 'Staff only')
  if (req.params.bucket !== r2.BUCKET()) return fail(res, 404, 'No such bucket')
  try {
    const out = await r2.list(String(req.query.prefix || ''), req.query.cursor || undefined)
    return res.json({ data: out, error: null })
  } catch (e) {
    return fail(res, 502, e.message)
  }
})

// multer throws its own errors (file too large); turn them into our shape.
router.use((err, _req, res, _next) => {
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return fail(res, 413, `That file is larger than ${Math.round(MAX_BYTES / 1024 / 1024)} MB`)
  }
  console.error('[storage]', err?.message || err)
  if (res.headersSent) return res.end()
  if (err?.status >= 400 && err.status < 500) return fail(res, err.status, 'That file address is not valid')
  return fail(res, 500, 'Upload failed')
})

module.exports = router
