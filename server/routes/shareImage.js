// The picture a link shows when it is sent in a chat.
//
// Instagram, Facebook and WhatsApp fetch a page's og:image themselves, and are
// fussier than a browser: the stored photos are mostly WebP, any shape, and sit
// under /api/, which robots.txt closes to them. So each toy also gets one plain
// JPEG here, 1200 × 630 on white, at /share/<product id>.jpg. It is made the
// first time it is asked for and kept in the bucket beside the photo.
const crypto = require('crypto')
const db = require('../db')
const r2 = require('../lib/r2')

const WIDTH = 1200, HEIGHT = 630
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const tag = url => crypto.createHash('sha1').update(String(url)).digest('hex').slice(0, 12)

// Only a photo from our own storage; an address on another site is never fetched
function ownKey(url) {
  let key = ''
  try { key = decodeURIComponent(String(url || '').split('?')[0].split('/').pop() || '') } catch { return null }
  return key && r2.isSafeKey(key) && r2.publicUrl(key) === String(url).split('?')[0] ? key : null
}

/** Where a toy's sharing picture is, or null if one can't be made for it. A new
 *  photo gives a new address, because the apps remember a picture by address. */
const shareUrl = (site, id, photo) => (r2.configured() && ownKey(photo) ? `${site}/share/${id}.jpg?v=${tag(photo)}` : null)

async function read(key) {
  const chunks = []
  for await (const c of (await r2.get(key)).Body) chunks.push(c)
  return Buffer.concat(chunks)
}

const making = new Map()   // so several apps asking at once make it once
async function picture(photo) {
  const key = ownKey(photo)
  if (!key) return null
  const kept = `share-${tag(photo)}.jpg`
  if (await r2.exists(kept).catch(() => false)) return read(kept)
  if (!making.has(kept)) {
    making.set(kept, (async () => {
      const out = await require('sharp')(await read(key), { failOn: 'none', limitInputPixels: 60_000_000 }).rotate()
        .resize({ width: WIDTH, height: HEIGHT - 40, fit: 'contain', background: '#ffffff' })
        .flatten({ background: '#ffffff' })
        .extend({ top: 20, bottom: 20, background: '#ffffff' })
        .jpeg({ quality: 86 }).toBuffer()
      await r2.put(kept, out, 'image/jpeg').catch(e => console.error('[share] not kept:', e.message))
      return out
    })().finally(() => making.delete(kept)))
  }
  return making.get(kept)
}

async function image(req, res) {
  const id = String(req.params.id || '')
  if (!UUID.test(id) || !r2.configured()) return res.status(404).end()
  try {
    const p = (await db.query('select photo_url from products where id = $1', [id])).rows[0]
    const out = p && await picture(p.photo_url)
    if (!out) return res.status(404).end()
    res.set('Cache-Control', 'public, max-age=86400').type('image/jpeg').send(out)
  } catch (e) {
    console.error('[share] picture failed:', e.message)
    res.status(502).end()
  }
}

module.exports = { ownKey, read, image, shareUrl, WIDTH, HEIGHT }
