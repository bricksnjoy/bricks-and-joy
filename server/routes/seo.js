// The shop's pages as search engines first see them.
//
// The shop is a single-page app: every address is answered with the same
// index.html, and the real title and description are only filled in once the
// JavaScript runs. Google does run it, but later and not always, and it reads
// the page it was first handed to decide what a result is called. So before
// index.html is sent, the title, description and picture for that address are
// written into it here, together with Google's "structured data":
//
//   • on every shop page: the shop itself (an online store in the Maldives, its
//     logo, Instagram, phone, email and address from back office → Website →
//     Policies & business) and the site's name, so a search for the shop shows
//     "Bricks & Joy" with its links rather than a bare address;
//   • on a toy's page: the toy, its price in MVR and whether it is in stock.
//
// The business card on the right of Google's results (map, hours, reviews,
// Call button) is not something a website can create: it comes from a Google
// Business Profile, made at business.google.com.
//
// While the shop shows "coming soon" every address shows that page, so only
// the shop's own details are added. The back office is never touched.

const fs = require('fs')
const path = require('path')
const db = require('../db')
const { compile } = require('../query')
const { authorize } = require('../policies')
const { shareUrl, WIDTH, HEIGHT } = require('./shareImage')

const SITE = () => (process.env.PUBLIC_SITE_URL || 'https://bricksandjoy.com').replace(/\/+$/, '')
const NAME = 'Bricks & Joy'
const REGISTERED = "Brick's & Joy"     // the company's registered spelling
const DESCRIPTION = 'Toys, building sets & gifts that spark joy — delivered across the Maldives.'
const SETTINGS_MS = 60 * 1000
const NEW_DAYS = 61                    // as NEW_DAYS in src/shop/pages.js
const PLAIN = '<div id="plain">'       // the empty place for it in public/index.html

const PAGES = {
  '/products': ['All toys', 'Every toy, building set and gift in the shop — delivered free across the Maldives.'],
  '/new-arrivals': ['New arrivals', 'The newest toys, building sets and gifts at Bricks & Joy — delivered free across the Maldives.'],
  '/best-sellers': ['Best sellers', 'The toys and building sets our customers love most — delivered free across the Maldives.'],
  '/sale': ['Sale', 'Toys and building sets on sale now at Bricks & Joy — delivered free across the Maldives.'],
  '/about': ['About & Contact', 'Who we are and how to reach Bricks & Joy — phone, email and Instagram.'],
  '/help': ['Need help?', 'How to find a toy, order it, pay, get it delivered and return it at Bricks & Joy.'],
  '/terms': ['Terms & Conditions', 'The terms for orders placed with Bricks & Joy — prices, payment, delivery and returns.'],
  '/refund-policy': ['Refund, Return & Cancellation Policy', 'How returns, refunds and cancellations work at Bricks & Joy.'],
  '/delivery-policy': ['Delivery Policy', 'Free delivery within Malé and Hulhumalé, and to the ferries for the islands.'],
  '/privacy-policy': ['Privacy Policy', 'What Bricks & Joy does with the details you give us, and how to reach us about them.'],
  '/payment-security': ['Payment Security', 'How payments to Bricks & Joy are handled and kept safe.'],
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
// JSON inside <script> must not be able to close the tag
const ld = obj => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`
const short = t => { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > 158 ? t.slice(0, 155).replace(/\s+\S*$/, '') + '…' : t }
const num = v => Number(v) || 0
const absUrl = u => !u ? null : /^https?:\/\//i.test(u) ? u : SITE() + (u.startsWith('/') ? '' : '/') + u

let template = null   // { mtime, html }
function readTemplate(file) {
  const mtime = fs.statSync(file).mtimeMs
  if (!template || template.mtime !== mtime) template = { mtime, html: fs.readFileSync(file, 'utf8') }
  return template.html
}

let settings = null   // { at, data }
async function readSettings() {
  if (settings && Date.now() - settings.at < SETTINGS_MS) return settings.data
  const data = (await db.query('select data from site_settings where id = 1')).rows[0]?.data || {}
  settings = { at: Date.now(), data }
  return data
}

function store(s) {
  const site = SITE(), b = s.business || {}
  const instagram = /^https:\/\/(www\.)?instagram\.com\/[^/?#]+/i.test(s.instagram || '') ? s.instagram : 'https://www.instagram.com/bricksandjoy.mv/'
  const facebook = /^https:\/\/([a-z]+\.)?facebook\.com\/[^/?#]+/i.test(s.facebook || '') ? s.facebook : 'https://www.facebook.com/profile.php?id=61591379162520'
  const wa = String(s.whatsapp || '').replace(/[^\d]/g, '')
  const phone = b.phone || (wa ? `+${wa}` : '')
  const org = {
    '@type': 'OnlineStore',
    '@id': `${site}/#store`,
    name: NAME,
    alternateName: [REGISTERED, 'bricksandjoy', 'Bricks and Joy'],
    url: `${site}/`,
    logo: `${site}/logo.png?v=2`,
    image: `${site}/og-image.png?v=2`,
    description: DESCRIPTION,
    slogan: s.slogan || 'Creating joy, one brick at a time',
    areaServed: { '@type': 'Country', name: 'Maldives' },
    currenciesAccepted: 'MVR',
    sameAs: [instagram, facebook],
  }
  if (b.name && b.name !== NAME) org.legalName = b.name
  if (phone) org.telephone = phone
  if (b.email) org.email = b.email
  if (b.address) org.address = { '@type': 'PostalAddress', streetAddress: b.address, addressLocality: 'Malé', addressCountry: 'MV' }
  if (phone || b.email) org.contactPoint = [{ '@type': 'ContactPoint', contactType: 'customer service', areaServed: 'MV', availableLanguage: ['en', 'dv'], ...(phone && { telephone: phone }), ...(b.email && { email: b.email }) }]
  return org
}

function website() {
  const site = SITE()
  return {
    '@type': 'WebSite',
    '@id': `${site}/#website`,
    name: NAME,
    alternateName: [REGISTERED, 'bricksandjoy'],
    url: `${site}/`,
    publisher: { '@id': `${site}/#store` },
    potentialAction: {
      '@type': 'SearchAction',
      target: { '@type': 'EntryPoint', urlTemplate: `${site}/products?q={search_term_string}` },
      'query-input': 'required name=search_term_string',
    },
  }
}

async function product(id) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const p = (await db.query(
    `select id, name, category, brand, sku, stock_qty, sell_price, sale_price, description, photo_url, images, pieces,
            avg_rating, review_count
       from shop_products where id = $1`, [id])).rows[0]
  if (!p) return null
  const site = SITE()
  const sale = num(p.sale_price) > 0 && num(p.sale_price) < num(p.sell_price)
  const price = sale ? num(p.sale_price) : num(p.sell_price)
  const extra = Array.isArray(p.images) ? p.images.map(i => (typeof i === 'string' ? i : i?.url)).filter(Boolean) : []
  const photos = [p.photo_url, ...extra].map(absUrl).filter(Boolean).slice(0, 6)
  const desc = short(p.description || `${p.name}${p.pieces ? ` — ${p.pieces} pieces` : ''}${p.category ? `, from our ${p.category} collection` : ''}. MVR ${price.toLocaleString('en-US')}, delivered across the Maldives.`)
  const data = {
    '@type': 'Product',
    name: p.name,
    url: `${site}/product/${p.id}`,
    description: desc,
    ...(photos.length && { image: photos }),
    ...(p.sku && { sku: p.sku }),
    ...(p.category && { category: p.category }),
    brand: { '@type': 'Brand', name: p.brand || NAME },
    offers: {
      '@type': 'Offer',
      url: `${site}/product/${p.id}`,
      priceCurrency: 'MVR',
      price: price.toFixed(2),
      availability: num(p.stock_qty) > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      itemCondition: 'https://schema.org/NewCondition',
      seller: { '@id': `${site}/#store` },
    },
  }
  if (num(p.review_count) > 0) data.aggregateRating = { '@type': 'AggregateRating', ratingValue: num(p.avg_rating), reviewCount: num(p.review_count) }
  return { title: p.name, desc, image: photos[0], preview: shareUrl(site, p.id, p.photo_url), data }
}

// The toy a review link is about, so the link shows its picture when it is sent
async function reviewToy(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null
  return (await db.query(
    `select p.id, p.name, p.photo_url from review_requests r join products p on p.id = r.product_id where r.token = $1`, [token])).rows[0] || null
}

// What the shop asks for the moment it starts: its settings and the toys. Sent
// inside the page itself, so a phone on a slow or patchy connection does not
// have to make two more trips before it can show anything. It is asked for as a
// stranger, under the same rules as the API, so nothing private can get in.
async function asStranger(q) {
  if (!authorize(q.table, 'select', 'anon', null).ok) return null
  const sql = compile({ op: 'select', columns: '*', filters: [], order: [], ...q }, { mayRead: t => authorize(t, 'select', 'anon', null).ok })
  return (await db.query(sql.text, sql.params)).rows
}
async function startData(url, live) {
  try {
    const [rows, products] = await Promise.all([
      asStranger({ table: 'site_settings', columns: 'data', filters: [['eq', 'id', 1]] }),
      live && url !== '/review' ? asStranger({ table: 'shop_products', order: [{ column: 'created_at', ascending: false }] }) : null,
    ])
    if (!rows?.[0]) return { script: '', products: null }
    const script = `<script type="application/json" id="bnj-data">${JSON.stringify({ settings: rows[0].data, products }).replace(/</g, '\\u003c')}</script>`
    return { script, products }
  } catch (e) {
    console.error('[seo] sending the page without its data:', e.message)   // the shop asks for it instead
    return { script: '', products: null }
  }
}

// ── The page in plain words ──────────────────────────────────────────────────
// Its heading, a line about it, and its toys with their prices, all as real
// links. It goes under the loading screen, inside #root, so the shop replaces
// it the moment it starts. Without it every address began as the same empty
// loading screen, and Google filed /products as a copy of another page. It says
// only what the shop itself shows, so nothing is told to Google alone.
const onSale = p => num(p.sale_price) > 0 && num(p.sale_price) < num(p.sell_price)
const isNew = p => Date.now() - new Date(p.created_at).getTime() < NEW_DAYS * 86400000
const inStockFirst = list => [...list.filter(p => num(p.stock_qty) > 0), ...list.filter(p => !(num(p.stock_qty) > 0))]
const rank = p => num(p.best_rank) || Infinity
const byBest = (a, b) => (rank(a) === rank(b) ? 0 : rank(a) - rank(b)) || num(b.avg_rating) - num(a.avg_rating)
const mvr = n => `MVR ${num(n).toLocaleString('en-US')}`
const link = (to, text) => `<a href="${esc(to)}">${esc(text)}</a>`
const catLink = c => link(`/products?cat=${encodeURIComponent(c)}`, c)
const toyList = list => list.length ? `<ul>${inStockFirst(list).map(p =>
  `<li>${link(`/product/${p.id}`, p.name)} — ${mvr(onSale(p) ? p.sale_price : p.sell_price)}${num(p.stock_qty) > 0 ? '' : ' (sold out)'}</li>`).join('')}</ul>` : ''

function plainPage(url, query, s, products, desc) {
  const cats = [...new Set(products.map(p => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  const byCat = () => cats.map(c => `<h2>${catLink(c)}</h2>${toyList(products.filter(p => p.category === c))}`).join('')
    + toyList(products.filter(p => !p.category))
  const best = () => [...products].sort(byBest)
  const nav = `<nav>${[['/products', 'Collections'], ['/new-arrivals', 'New arrivals'], ['/best-sellers', 'Best sellers'], ['/about', 'About & contact']].map(([to, t]) => link(to, t)).join('')}</nav>`
  const page = (h1, intro, body = '') => `<div class="pre">${nav}<h1>${esc(h1)}</h1>${intro ? `<p>${esc(intro)}</p>` : ''}${body}</div>`

  const toy = url.match(/^\/product\/([^/]+)$/)
  if (toy) {
    const p = products.find(x => String(x.id) === toy[1])
    if (!p) return ''
    const more = products.filter(x => x.id !== p.id && x.category && x.category === p.category).slice(0, 8)
    return page(p.name, p.description, `<p>${mvr(onSale(p) ? p.sale_price : p.sell_price)} · ${num(p.stock_qty) > 0 ? 'In stock' : 'Sold out'}${num(p.pieces) ? ` · ${num(p.pieces)} pieces` : ''}${p.category ? ` · ${catLink(p.category)}` : ''}</p>`
      + (more.length ? `<h2>More from ${esc(p.category)}</h2>${toyList(more)}` : ''))
  }
  if (url === '/') return page(NAME, desc || DESCRIPTION, `<h2>Collections</h2><ul>${cats.map(c => `<li>${catLink(c)}</li>`).join('')}</ul><h2>Best sellers</h2>${toyList(best().slice(0, 8))}`)
  if (url === '/products') {
    // A search is somebody's own; its canonical address is /products
    if (query.q) return ''
    if (typeof query.cat === 'string' && query.cat) return page(query.cat, desc, toyList(products.filter(p => p.category === query.cat)))
    if (typeof query.sale === 'string' && query.sale) {
      const c = (s.sales || []).find(x => x && String(x.id) === query.sale)
      return c ? page(c.name || 'Sale', desc, toyList(products.filter(p => c.items && p.id in c.items))) : ''
    }
    return page('All toys', desc, byCat())
  }
  if (url === '/new-arrivals') return page('New arrivals', desc, toyList(products.filter(isNew)))
  if (url === '/best-sellers') return page('Best sellers', desc, toyList(best()))
  if (url === '/sale') return page('Sale', desc, toyList(products.filter(onSale)))
  if (PAGES[url]) {
    const b = s.business || {}
    const facts = url === '/about' ? [b.address, b.email, b.hours].filter(Boolean) : []
    return page(PAGES[url][0], desc, facts.length ? `<ul>${facts.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : '')
  }
  return ''
}

// Swap the contents of a tag that index.html already has, or leave it alone
const setTitle = (html, t) => html.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(t)}</title>`)
const setMeta = (html, attr, key, value) => html.replace(
  new RegExp(`<meta ${attr}="${key}" content="[^"]*"\\s*/?>`), () => `<meta ${attr}="${key}" content="${esc(value)}" />`)

async function render(req, file) {
  let html = readTemplate(file)
  const url = req.path.replace(/\/+$/, '') || '/'
  // The back office tab has its own name and a darker heart, so it is easy to
  // tell from the shop's
  if (url === '/backoffice' || url.startsWith('/backoffice/')) {
    return setMeta(setTitle(html, 'BJ Backoffice'), 'name', 'apple-mobile-web-app-title', 'BJ Backoffice')
      .replace(/\/((?:favicon|icon)-\d+\.png)/g, '/bo-$1')
      .replace(/\/manifest\.json(?:\?v=\d+)?/, '/bo-manifest.json')   // saved to a home screen, each opens itself
  }

  const s = await readSettings()
  const graph = [store(s), website()]
  let title = null, desc = null, image = null, share = null, preview = null

  // Whether or not the shop is live: these links are sent by hand
  if (url === '/review') {
    const toy = await reviewToy(req.query.t)
    if (toy) {
      title = `How do you like your ${toy.name}?`
      desc = 'Tap to leave a review. It only takes a minute.'
      preview = shareUrl(SITE(), toy.id, toy.photo_url)
      image = preview || absUrl(toy.photo_url)
      // Instagram and Facebook read the page again at og:url, so it has to keep
      // the token or the picture is lost
      share = `${SITE()}/review?t=${req.query.t}`
    }
  }

  if (s.live === true) {
    const toy = url.match(/^\/product\/([^/]+)$/)
    if (toy) {
      const p = await product(toy[1])
      if (p) { title = p.title; desc = p.desc; preview = p.preview; image = preview || p.image; graph.push(p.data) }
    } else if (url === '/products' && typeof req.query.cat === 'string' && req.query.cat) {
      title = req.query.cat
      desc = `Shop our ${req.query.cat} collection — building sets & gifts delivered across the Maldives.`
    } else if (url === '/products' && typeof req.query.sale === 'string') {
      const c = (s.sales || []).find(x => x && String(x.id) === req.query.sale)
      if (c?.name) { title = c.name; desc = `${c.name} at Bricks & Joy — toys and building sets delivered across the Maldives.` }
    } else if (PAGES[url]) {
      [title, desc] = PAGES[url]
    }
  }

  const full = title ? `${title} — ${NAME}` : NAME
  html = setTitle(html, full)
  html = setMeta(html, 'property', 'og:title', title ? full : NAME)
  if (desc) {
    html = setMeta(html, 'name', 'description', short(desc))
    html = setMeta(html, 'property', 'og:description', short(desc))
  }
  if (image) html = setMeta(html, 'property', 'og:image', image)
  // With its size given, the picture shows the very first time a link is sent
  const size = preview ? `<meta property="og:image:type" content="image/jpeg" /><meta property="og:image:width" content="${WIDTH}" /><meta property="og:image:height" content="${HEIGHT}" />` : ''
  const canonical = `${SITE()}${url === '/' ? '/' : url}${url === '/products' && typeof req.query.cat === 'string' && req.query.cat ? `?cat=${encodeURIComponent(req.query.cat)}`
    : url === '/products' && typeof req.query.sale === 'string' && req.query.sale ? `?sale=${encodeURIComponent(req.query.sale)}` : ''}`
  const head = `<link rel="canonical" href="${esc(canonical)}" />`
    + `<meta property="og:site_name" content="${esc(NAME)}" />`
    + `<meta property="og:url" content="${esc(share || canonical)}" />`
    + size
    + ld({ '@context': 'https://schema.org', '@graph': graph })
  const data = await startData(url, s.live === true)
  const plain = s.live === true && data.products ? plainPage(url, req.query, s, data.products, desc) : ''
  // A function, so a $ in a toy's description is not read as an instruction
  return html.replace('</head>', () => head + '</head>').replace('<div id="root">', m => data.script + m)
    .replace(PLAIN, m => m + plain)
}

// Express handler for every address the app answers
function page(file) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-cache, must-revalidate')
    try {
      // Somebody's own link: kept out of search results here, not in robots.txt,
      // because Instagram and Facebook obey that and would show no picture
      if (/^\/review\/?$/.test(req.path)) res.set('X-Robots-Tag', 'noindex')
      res.type('html').send(await render(req, file))
    } catch (e) {
      console.error('[seo] serving the plain page:', e.message)
      res.sendFile(file)
    }
  }
}

module.exports = { page, render }
