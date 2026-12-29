// One picture of the toys in an order, for its Telegram message: a single toy
// large, several side by side. Only photos from our own storage are used.

const { ownKey, read } = require('../routes/shareImage')

const MOST = 9
const GAP = 16

/** @param photos  the toys' photo addresses, in the order they are listed
 *  @returns a JPEG, or null when none of them can be shown */
async function orderPicture(photos) {
  const sharp = require('sharp')
  const keys = [...new Set((photos || []).map(ownKey).filter(Boolean))].slice(0, MOST)
  const across = keys.length < 2 ? 1 : keys.length < 5 ? 2 : 3
  const size = across === 1 ? 900 : across === 2 ? 560 : 400
  const tiles = (await Promise.all(keys.map(async key => {
    try {
      return await sharp(await read(key), { failOn: 'none', limitInputPixels: 60_000_000 }).rotate()
        .resize({ width: size, height: size, fit: 'contain', background: '#ffffff' })
        .flatten({ background: '#ffffff' }).toBuffer()
    } catch (e) { console.warn('[orderPicture] left out:', key, e.message); return null }
  }))).filter(Boolean)
  if (!tiles.length) return null
  const cols = Math.min(across, tiles.length), rows = Math.ceil(tiles.length / cols)
  const at = n => GAP + n * (size + GAP)
  // A last row that is not full sits in the middle
  const left = i => { const inRow = Math.min(cols, tiles.length - Math.floor(i / cols) * cols); return Math.round(at(i % cols) + (cols - inRow) * (size + GAP) / 2) }
  return sharp({ create: { width: at(cols), height: at(rows), channels: 3, background: '#ffffff' } })
    .composite(tiles.map((input, i) => ({ input, left: left(i), top: at(Math.floor(i / cols)) })))
    .jpeg({ quality: 86 }).toBuffer()
}

module.exports = { orderPicture }
