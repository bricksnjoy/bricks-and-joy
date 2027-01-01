// Brick's & Joy — the API.
//
// Everything the app used to get from Supabase now comes from this one Node
// process on our own server: the database queries, the accounts, the file
// uploads (which go on to Cloudflare R2), the four functions that were Edge
// Functions, the scheduled jobs, and the "who's online" channel.
//
// It also serves the built React app, so a single service answers on port 4000
// and Caddy in front of it only has to do TLS. That is deliberate: one process
// to start, one to watch, one to restart.

require('dotenv').config()

const path = require('path')
const fs = require('fs')
const http = require('http')
const express = require('express')
const cors = require('cors')

require('./lib/asyncGuard')
const db = require('./db')
const { identify } = require('./auth')
const realtime = require('./realtime')
const cronJobs = require('./cron')
const flood = require('./lib/flood')

const PORT = Number(process.env.PORT || 4000)

// Listen on the loopback address only. Caddy is on the same machine and
// reaches us there; the internet cannot. The firewall should say the same
// thing, but a firewall is a rule someone can change by accident and this is
// not — if this port is ever exposed, it will be because somebody meant it.
const HOST = process.env.HOST || '127.0.0.1'

const app = express()

// Caddy sits in front, so the real client address arrives in X-Forwarded-For.
// Without this the rate limiters would see one address — Caddy's — and treat
// the whole internet as a single visitor.
app.set('trust proxy', 1)
app.disable('x-powered-by')

// ── who may call the API from a browser ─────────────────────────────────────
// The site and the API are served from the same origin in production, which
// makes it tempting to think this list does not matter. It does: a browser
// sends an Origin header on same-origin POSTs as well as cross-origin ones, so
// leaving the site's own address off the list refuses every sign-in with
// "Origin https://… is not allowed" — from our own server, about our own page.
//
// So the site's address is derived from PUBLIC_SITE_URL rather than having to
// be listed again by hand, and CORS_ORIGINS is only for the extras: a laptop
// running React on :3000, or a staging hostname.
const allowedOrigins = new Set(
  (process.env.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
)

const siteUrl = (process.env.PUBLIC_SITE_URL || '').replace(/\/+$/, '')
if (siteUrl) {
  allowedOrigins.add(siteUrl)
  // www and the bare domain are the same site to a customer, and Caddy redirects
  // one to the other — but the redirect happens after the browser has already
  // decided whether the request was allowed.
  try {
    const u = new URL(siteUrl)
    const bare = u.hostname.replace(/^www\./, '')
    allowedOrigins.add(`${u.protocol}//${bare}`)
    allowedOrigins.add(`${u.protocol}//www.${bare}`)
  } catch { /* PUBLIC_SITE_URL isn't a URL — the plain string above still counts */ }
}
if (!allowedOrigins.size) allowedOrigins.add('http://localhost:3000')

app.use('/api', cors({
  origin(origin, cb) {
    if (!origin) return cb(null, true)                 // curl, health checks, server-to-server
    if (allowedOrigins.has(origin)) return cb(null, true)
    cb(new Error(`Origin ${origin} is not allowed`))
  },
  credentials: true,
}))

// Toy photos already in memory go out before anything is counted: they cost
// next to nothing and every page has a lot of them (lib/pictures.js).
app.use('/api/storage', require('./lib/pictures').fromMemory(require('./lib/r2').BUCKET))

// Too much from one place is turned away here, before anything is read or looked
// up (lib/flood.js). RATE_LIMIT_PER_MINUTE is the API; pages get twice
// that, and a short burst has its own ceiling so a minute's worth can't arrive
// in one second. Generous on purpose: a mobile network puts a whole crowd of
// shoppers behind one address.
const perMinute = Number(process.env.RATE_LIMIT_PER_MINUTE || 2000)
app.use('/api', flood.limiter(10 * 1000, Number(process.env.RATE_LIMIT_PER_10S || 600)))
app.use('/api', flood.limiter(60 * 1000, perMinute))
app.use('/api', flood.atOnce({ each: Number(process.env.AT_ONCE_EACH || 80), total: Number(process.env.AT_ONCE_TOTAL || 400) }))

// Bodies are JSON except for uploads, which multer handles. 2 MB is roomy for a
// query or a batch insert and far too small to be worth using as an attack.
// Only the back office sends anything that long; a shopper's cart is a few hundred
// letters, so everyone else gets far less room to fill the database with.
const jsonBig = express.json({ limit: process.env.JSON_LIMIT || '2mb' })
const jsonSmall = express.json({ limit: '100kb' })

// Works out who is asking. Anonymous is a valid answer: the shop is public.
app.use('/api', identify)
app.use('/api', (req, res, next) => (req.auth?.role === 'staff' ? jsonBig : jsonSmall)(req, res, next))

// ── routes ──────────────────────────────────────────────────────────────────
app.use('/api/csp-report', require('./routes/csp-report'))
app.use('/api/auth',      require('./routes/auth'))
app.use('/api/db',        require('./routes/db'))
app.use('/api/rpc',       require('./routes/rpc'))
app.use('/api/storage',   require('./routes/storage'))
app.use('/api/functions', require('./routes/functions'))
app.use('/api/shop',      require('./routes/shop'))
app.use('/api/visits',    require('./routes/visits'))
app.use('/api/loyalty', require('./routes/loyalty'))
app.use('/api/staff',     require('./routes/staff'))
app.use('/api/role-tasks', require('./routes/roleTasks'))
app.use('/api/plan',      require('./routes/plan'))
app.use('/api/subscriptions', require('./routes/subscriptions'))
app.use('/api/report-key', require('./routes/reportKey'))

app.get('/api/health', async (_req, res) => {
  try {
    await db.query('select 1')
    res.json({ ok: true, uptime: Math.round(process.uptime()) })
  } catch (e) {
    console.error('[api] health check failed:', e.message)
    res.status(503).json({ ok: false })
  }
})

app.use('/api', (_req, res) => res.status(404).json({ data: null, error: { message: 'No such endpoint' } }))

// Anything thrown past a route lands here. The message goes to the log, not to
// the browser — a stack trace is a map of the server.
// eslint-disable-next-line no-unused-vars
app.use('/api', (err, _req, res, _next) => {
  console.error('[api]', err?.stack || err?.message || err)
  if (res.headersSent) return res.end()
  const status = /not allowed/i.test(err?.message || '') ? 403 : err?.status >= 400 && err.status < 500 ? err.status : 500
  res.status(status).json({ data: null, error: { message: status === 403 ? err.message : status < 500 ? 'That request could not be read' : 'Something went wrong on the server' } })
})

// ── files ───────────────────────────────────────────────────────────────────
// The site's own scripts and pictures. One visit asks for some fifteen and they
// come straight off the disk, so they get a far higher ceiling than pages: many
// customers can share one address on a mobile network.
const notApi = /^(?!\/api\/).*/
const buildDir = path.resolve(__dirname, '..', 'build')
app.use(notApi, flood.limiter(60 * 1000, perMinute * 20))
if (fs.existsSync(buildDir)) {
  // Hashed filenames under /static never change, so they can be cached hard.
  app.use('/static', require('./lib/squeeze')(path.join(buildDir, 'static')))
  app.use('/static', express.static(path.join(buildDir, 'static'), {
    immutable: true, maxAge: '1y',
  }))
  app.use('/fonts', express.static(path.join(buildDir, 'fonts'), { immutable: true, maxAge: '1y' }))
  app.use('/cutouts', express.static(path.join(buildDir, 'cutouts'), { immutable: true, maxAge: '1y' }))   // each name ends in the picture's own code
  app.use('/ocr', express.static(path.join(buildDir, 'ocr'), { immutable: true, maxAge: '1y' }))   // the version is in the address
  app.use(express.static(buildDir, { maxAge: '1h', index: false }))
}
app.use(notApi, flood.limiter(60 * 1000, perMinute * 2))

// ── search engines ──────────────────────────────────────────────────────────
// The shop is open to search engines; the back office never is. Caddy sends
// the same header for /backoffice, and the page itself carries a noindex tag —
// this is here so the rule holds even if the proxy in front ever changes.
// It is a noindex rather than a Disallow in robots.txt on purpose: a search
// engine has to be allowed to fetch a page to read that it must not list it.
app.use('/backoffice', (_req, res, next) => { res.set('X-Robots-Tag', 'noindex, nofollow'); next() })
app.get('/share/:id.jpg', require('./routes/shareImage').image)
app.get('/shop-by-age', (_req, res) => res.redirect(301, '/products'))   // a page we no longer have
app.get('/sitemap.xml', require('./routes/sitemap').sitemap)

// ── the site itself ─────────────────────────────────────────────────────────
if (fs.existsSync(buildDir)) {
  // Every other path is the single-page app. /backoffice is a route inside it,
  // not a folder on disk — which is why index.html has to answer for it.
  //
  // It must be revalidated on every visit. This one file names the hashed
  // bundles, so a browser holding an old copy keeps asking for the old
  // JavaScript and never learns a new build exists — the page looks unchanged
  // after a deploy until somebody thinks to force a reload, which is what made
  // every deploy here need a Ctrl+Shift+R. `no-cache` still lets the browser
  // keep the file; it just has to ask whether it is current first, and an
  // unchanged one comes back as an empty 304.
  // Each address also gets its own title, description and Google's structured
  // data written in before it is sent (server/routes/seo.js).
  app.get('*', require('./routes/seo').page(path.join(buildDir, 'index.html')))
} else {
  console.warn(`[api] no build/ directory at ${buildDir} — serving the API only`)
  app.get('*', (_req, res) => res.status(503).send('The site has not been built yet: run npm run build'))
}

// ── start ───────────────────────────────────────────────────────────────────
const server = http.createServer(app)
server.headersTimeout = 20_000      // a caller who never finishes asking is hung up on
// Caddy keeps its connections to us open for two minutes and uses them again. We
// have to hold them longer than that: hanging up first (Node does after 5 s)
// now and then lost a customer's request just as it was being sent.
server.keepAliveTimeout = 130_000
server.requestTimeout = 180_000     // long enough for a banner video on a slow phone

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set (see server/.env.example)')

  await db.loadSchema()      // must succeed: every query is checked against it
  await require('./lib/staffAccounts').setup().catch(e => console.error('[staff] could not set up the accounts:', e.message))
  await require('./lib/roleTasks').setup().catch(e => console.error('[tasks] could not set up the roles:', e.message))
  realtime.attach(server)
  cronJobs.start()
  require('./lib/orderPost').start()

  server.listen(PORT, HOST, () => {
    require('./routes/storage').warm().catch(e => console.error('[storage] photos not warmed:', e.message))
    console.log(`[api] listening on http://${HOST}:${PORT}`)
    console.log(`[api] serving ${fs.existsSync(buildDir) ? 'the built site + API' : 'the API only'}`)
  })
}

main().catch(e => {
  console.error('[api] failed to start:', e.message)
  process.exit(1)
})

// systemd restarts us; finish what is in flight first so nobody's save is lost.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    console.log(`[api] ${signal} — shutting down`)
    server.close(() => db.pool.end().then(() => process.exit(0)))
    setTimeout(() => process.exit(1), 10_000).unref()
  })
}
