// The shop's own scripts, squeezed harder than the proxy does on the fly
// (Brotli at its best setting: about a sixth less to download). Each file is
// squeezed once, in the background, and kept in memory; until it is ready, or
// for a browser that can't read it, the plain file goes out as before.
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

const TYPES = { '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' }

module.exports = function squeeze(dir) {
  const kept = new Map()   // address -> squeezed file
  ;(async () => {
    for (const sub of ['js', 'css']) {
      const folder = path.join(dir, sub)
      for (const f of fs.existsSync(folder) ? fs.readdirSync(folder) : []) {
        if (!TYPES[path.extname(f)]) continue
        const raw = await fs.promises.readFile(path.join(folder, f))
        const small = await new Promise((ok, no) => zlib.brotliCompress(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }, (e, b) => (e ? no(e) : ok(b))))
        kept.set(`/${sub}/${f}`, small)
      }
    }
  })().catch(e => console.error('[squeeze]', e.message))
  return (req, res, next) => {
    const body = (req.method === 'GET' || req.method === 'HEAD') && !req.headers.range && /\bbr\b/.test(req.headers['accept-encoding'] || '') && kept.get(req.path)
    if (!body) return next()
    res.set({ 'Content-Type': TYPES[path.extname(req.path)], 'Content-Encoding': 'br', Vary: 'Accept-Encoding', 'Cache-Control': 'public, max-age=31536000, immutable' })
    res.send(body)
  }
}
