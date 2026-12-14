// Smaller copies of shop photos, for product cards and thumbnails.
//
// The originals stay exactly as they are in R2 — the product page shows those,
// full size. A card is a few hundred pixels across, though, and many of the
// originals are 2000–2900px and 250–600 KB, so a page of cards was asking a
// phone for several megabytes it then shrank on screen.
//
// So /api/storage/uploads/NAME?w=500 answers with a 500px-wide WebP made from
// the original, usually a tenth of its size. Each one is made once and kept in
// memory, so only the first visitor after a restart pays for making it.
//
// Only the widths below are made. Any other ?w= is ignored and the original is
// sent — otherwise anyone could make the server resize the same photo at every
// width from 1 to 5000 and fill its memory.

const sharp = require('sharp')

// libvips keeps its own cache of decoded originals; the small results kept
// below are all that is worth holding on to.
sharp.cache(false)

const WIDTHS = new Set([200, 300, 500, 800])

// Photos only. A GIF may be animated, HEIC has no decoder in sharp's prebuilt
// binaries, and a PDF or a video is not a picture to shrink.
const RESIZABLE = /^image\/(jpeg|png|webp|avif|tiff)$/i

const MAX_BYTES = Number(process.env.THUMB_CACHE_MB || 80) * 1024 * 1024

// Least recently used goes first: a Map keeps insertion order, and every hit
// is moved to the end.
const cache = new Map()      // "key@width" -> Buffer
let held = 0
const making = new Map()     // "key@width" -> Promise, so ten visitors at once make it once

function recall(id) {
  const buf = cache.get(id)
  if (buf) { cache.delete(id); cache.set(id, buf) }
  return buf
}

function remember(id, buf) {
  if (buf.length > MAX_BYTES / 4) return
  if (cache.has(id)) { held -= cache.get(id).length; cache.delete(id) }
  cache.set(id, buf)
  held += buf.length
  while (held > MAX_BYTES && cache.size) {
    const [oldest, old] = cache.entries().next().value
    cache.delete(oldest)
    held -= old.length
  }
}

async function shrink(original, width) {
  return sharp(original, { failOn: 'none' })
    .rotate()                                          // honour the photo's own orientation
    .resize({ width, withoutEnlargement: true })       // never blow a small photo up
    .webp({ quality: 80 })
    .toBuffer()
}

// Returns { body, type, made } — the small copy, or the original when it is not
// a photo this resizes (or resizing it failed), so the caller always has
// something to send. `load` fetches the original: () => ({ body, type }).
async function get(key, width, load) {
  const id = `${key}@${width}`
  const hit = recall(id)
  if (hit) return { body: hit, type: 'image/webp', made: 'hit' }

  if (!making.has(id)) {
    making.set(id, (async () => {
      const original = await load()
      if (!RESIZABLE.test(original.type || '')) return { ...original, made: 'original' }
      try {
        const small = await shrink(original.body, width)
        // A photo already smaller than the width asked for can come out bigger
        // as WebP than it went in. Then the original is the better answer.
        if (small.length >= original.body.length) return { ...original, made: 'original' }
        remember(id, small)
        return { body: small, type: 'image/webp', made: 'made' }
      } catch (e) {
        console.error(`[thumbs] could not resize ${key}:`, e.message)
        return { ...original, made: 'original' }
      }
    })().finally(() => making.delete(id)))
  }
  return making.get(id)
}

const stats = () => ({ items: cache.size, megabytes: +(held / 1048576).toFixed(1) })

module.exports = { WIDTHS, get, stats }
