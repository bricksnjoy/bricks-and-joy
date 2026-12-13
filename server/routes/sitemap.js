// /sitemap.xml — the list of the shop's pages that search engines are asked
// to read. Built from the database, so a toy added in the back office is in it
// within ten minutes with nobody having to remember.
//
// It follows the shop's publish switch (back office → Website). While the shop
// shows "coming soon", every address shows that same page, so only the
// homepage is listed; the moment the shop is published, every collection and
// every toy on sale is.
//
// Left out on purpose: the back office, the cart, checkout, the account pages
// and anything else that is only somebody's own (see public/robots.txt).

const db = require('../db')

const SITE = () => (process.env.PUBLIC_SITE_URL || 'https://bricksandjoy.com').replace(/\/+$/, '')
const POLICY_PATHS = ['/about', '/terms', '/refund-policy', '/delivery-policy', '/privacy-policy', '/payment-security']
const CACHE_MS = 10 * 60 * 1000

// Kept for ten minutes, separately for each position of the publish switch,
// and the switch itself is read on every request. So publishing or hiding the
// shop changes the sitemap at once — which matters when the shop is published
// briefly to test and hidden again.
const cached = { true: null, false: null }   // { at, xml }

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]))
const day = d => (d ? new Date(d).toISOString().slice(0, 10) : null)

async function isLive() {
  const settings = (await db.query('select data from site_settings where id = 1')).rows[0]?.data || {}
  return settings.live === true
}

async function build(live) {
  const site = SITE()
  const urls = [{ loc: '/', priority: '1.0', changefreq: 'daily' }]

  if (live) {
    urls.push(
      { loc: '/products', priority: '0.8', changefreq: 'daily' },
      { loc: '/new-arrivals', priority: '0.7', changefreq: 'daily' },
      { loc: '/best-sellers', priority: '0.7', changefreq: 'weekly' },
      { loc: '/sale', priority: '0.7', changefreq: 'daily' },
      { loc: '/shop-by-age', priority: '0.6', changefreq: 'weekly' },
    )
    // Each campaign that is on (back office → Website → Campaigns)
    const settings = (await db.query('select data from site_settings where id = 1')).rows[0]?.data || {}
    for (const c of settings.sales || []) {
      if (c && c.live && c.id) urls.push({ loc: `/products?sale=${encodeURIComponent(c.id)}`, priority: '0.7', changefreq: 'daily' })
    }
    const cats = await db.query(
      `select category, max(created_at) as at from shop_products
        where category is not null and category <> '' group by category order by category`)
    for (const c of cats.rows) {
      urls.push({ loc: `/products?cat=${encodeURIComponent(c.category)}`, lastmod: day(c.at), priority: '0.7', changefreq: 'weekly' })
    }
    const toys = await db.query(
      `select s.id, coalesce(p.updated_at, s.created_at) as at
         from shop_products s join products p on p.id = s.id
        order by s.created_at desc limit 45000`)
    for (const t of toys.rows) {
      urls.push({ loc: `/product/${t.id}`, lastmod: day(t.at), priority: '0.6', changefreq: 'weekly' })
    }
    for (const p of POLICY_PATHS) urls.push({ loc: p, priority: '0.3', changefreq: 'monthly' })
  }

  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + urls.map(u => '  <url>'
      + `<loc>${esc(site + u.loc)}</loc>`
      + (u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : '')
      + `<changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority>`
      + '</url>').join('\n')
    + '\n</urlset>\n'
}

async function sitemap(_req, res) {
  try {
    const live = await isLive()
    const hit = cached[live]
    const xml = hit && Date.now() - hit.at < CACHE_MS ? hit.xml : (cached[live] = { at: Date.now(), xml: await build(live) }).xml
    res.set('Content-Type', 'application/xml; charset=utf-8')
    res.set('Cache-Control', 'no-cache')
    res.send(xml)
  } catch (e) {
    console.error('[sitemap] could not build:', e.message)
    res.status(503).type('text/plain').send('Sitemap temporarily unavailable')
  }
}

module.exports = { sitemap }
