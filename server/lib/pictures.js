// The toys' photos, kept in memory once they have been asked for.
//
// Every photo a shopper saw used to be fetched from Cloudflare again, two trips
// each time, and passed on through this process. That was the first thing to
// give way when many people arrived together: about 12 new visitors a second,
// against more than 40 without it.
//
// Only product photos are kept. The same bucket holds customers' bank slips and
// their review pictures, and those are never held here.

const rateLimit = require('express-rate-limit')
const { visitor } = require('./flood')

const MAX_TOTAL = Number(process.env.PICTURES_MAX_BYTES || 150 * 1024 * 1024)
const MAX_ONE = 2 * 1024 * 1024
const WIDTHS = [320, 640, 960]

const kept = new Map()      // key -> { type, body }, the least recently used first
const loading = new Map()   // key -> { p, stale }, so ten shoppers at once fetch it once
const tooBig = new Set()
let total = 0

const keepable = key => /^(w\d+-)?product-/.test(key)
const thumbKey = (key, w) => `w${w}-${key.replace(/\.[A-Za-z0-9]+$/, '')}.webp`

function get(key) {
  const hit = kept.get(key)
  if (hit) { kept.delete(key); kept.set(key, hit) }
  return hit
}

function drop(key) {
  const old = kept.get(key)
  if (old) { kept.delete(key); total -= old.body.length }
  tooBig.delete(key)
  const job = loading.get(key)
  if (job) job.stale = true
}

// A photo was replaced or deleted: it and its smaller copies are fetched afresh
function forget(key) {
  drop(key)
  for (const w of WIDTHS) drop(thumbKey(key, w))
}

function keep(key, pic) {
  drop(key)
  kept.set(key, pic); total += pic.body.length
  for (const [k] of kept) { if (total <= MAX_TOTAL) break; drop(k) }
}

// The photo from memory, or fetched with `fetch(key)` (an S3 answer) and kept.
// null means it isn't one to keep, and has to be passed straight through.
function load(key, fetch) {
  const hit = get(key)
  if (hit) return Promise.resolve(hit)
  if (!keepable(key) || tooBig.has(key)) return Promise.resolve(null)
  if (loading.has(key)) return loading.get(key).p
  const job = { stale: false }
  job.p = (async () => {
    const obj = await fetch(key)
    if (!/^image\//.test(obj.ContentType || '') || !(obj.ContentLength <= MAX_ONE)) {
      obj.Body.destroy?.()
      if (tooBig.size < 5000) tooBig.add(key)
      return null
    }
    const chunks = []
    for await (const c of obj.Body) chunks.push(c)
    const pic = { type: obj.ContentType, body: Buffer.concat(chunks) }
    loading.delete(key)
    if (!job.stale) keep(key, pic)
    return pic
  })().finally(() => { if (loading.get(key) === job) loading.delete(key) })
  loading.set(key, job)
  return job.p
}

function send(res, pic) {
  res.set('Content-Type', pic.type)
  res.set('Cache-Control', 'public, max-age=31536000, immutable')
  res.set('Content-Length', String(pic.body.length))
  res.end(pic.body)
}

// Goes in front of the walls in index.js. A photo already in memory costs next
// to nothing, and a page has some fifteen of them, so they don't count towards
// one visitor's requests: a mobile network can put hundreds of customers behind
// one address. A photo that isn't here yet goes on to the usual limits, and so
// does anybody asking for an unreasonable number.
const plenty = rateLimit({
  windowMs: 60 * 1000, max: Number(process.env.PICTURES_PER_MINUTE || 12000),
  standardHeaders: false, legacyHeaders: false, keyGenerator: visitor,
  handler: (_req, _res, next) => next('router'),
})
function fromMemory(bucket) {
  const find = req => {
    const m = req.method === 'GET' && /^\/([^/]+)\/([^/]+)$/.exec(req.path)
    if (!m || m[1] !== bucket()) return null
    const w = Number(req.query.w)
    return get(WIDTHS.includes(w) && !/^w\d+-/.test(m[2]) ? thumbKey(m[2], w) : m[2])
  }
  const router = require('express').Router()
  router.use((req, _res, next) => { req.pic = find(req); next(req.pic ? undefined : 'router') })
  router.use(plenty)
  router.use((req, res) => send(res, req.pic))
  return router
}

module.exports = { WIDTHS, thumbKey, load, send, forget, fromMemory, size: () => ({ count: kept.size, bytes: total }) }
