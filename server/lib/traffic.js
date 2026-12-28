// Reading the shop's visit notes (site_events) back for the back office's
// Website Traffic page: which visits were people, how many came each day and
// month, where they left, and everybody who has an account or put a toy in a
// cart or wishlist. The notes are written by routes/visits.js.

const db = require('../db')

// The shop's days are Maldives days, whatever clock the server runs on.
const ZONE = 'Indian/Maldives'

// Robots open links in a real browser too: Facebook and Instagram check every
// link sent in a message, search engines load the page to read it. A visit is a
// person once it does something a robot does not — touches the page, moves the
// mouse, opens a second page, saves a toy, signs in.
//
// The touch was not noted before this moment, so older visits that stopped at
// one page are judged by what they look like: on a phone they are taken for a
// person, on a computer or straight to a review link they are not.
const TOUCH_SINCE = '2026-12-23 19:17:00+00'
const isPerson = `(
  bool_or(type in ('alive', 'add', 'wish', 'search', 'checkout', 'purchase'))
  or bool_or(user_id is not null)
  or count(distinct path) filter (where type = 'view') > 1
  or (max(at) < '${TOUCH_SINCE}' and count(*) filter (where type = 'view') > 0
      and bool_and(device <> 'computer' and path <> '/review'))
)`

// The phones and computers our own team has used: a visit from one of these is
// ours every time, before and after signing in, signed in or not. A login counts
// by what it is now, so visits noted before it became a staff login are ours too.
const isUs = `(staff or user_id in (select id from app_users where role = 'staff'))`
const staffVisitors = `(
  select visitor from site_events where ${isUs}
  union select visitor from site_carts where ${isUs} and visitor is not null
  union select visitor from site_wishlists where ${isUs}
)`

// One row per visit for the last 13 months, in a temporary table: `v`. And the
// notes of the visits by people in the chosen period: `ev`. `us` is the browsers
// of our own team. `from` is the first
// day of the period, as a Maldives date.
async function prepare(c, days) {
  const [{ from, before }] = (await c.query(
    `select to_char(d, 'YYYY-MM-DD') as from, to_char(d - $1::int, 'YYYY-MM-DD') as before
       from (select (now() at time zone '${ZONE}')::date - ($1::int - 1) as d) x`, [days])).rows
  await c.query(`create temp table us on commit drop as ${staffVisitors}`)
  await c.query(`
    create temp table v on commit drop as
    select session, min(visitor) as visitor, min(at) as started, max(at) as last_at,
           (min(at) at time zone '${ZONE}')::date as day,
           min(visitor) in (select visitor from us) as staff, ${isPerson} as person,
           (array_agg(device order by at))[1] as device,
           (array_agg(source order by at) filter (where source is not null))[1] as source,
           (array_agg(path order by at desc, id desc) filter (where type = 'view'))[1] as exit,
           count(*) filter (where type = 'view')::int as views,
           count(distinct path) filter (where type = 'view')::int as pages,
           bool_or(type = 'product') as looked, bool_or(type = 'add') as added,
           bool_or(type = 'checkout') as checkout,
           count(*) filter (where type = 'purchase')::int as orders,
           coalesce(sum(num) filter (where type = 'purchase'), 0)::float as revenue
      from site_events
     where at >= now() - interval '13 months'
     group by session`)
  await c.query(`create index on v(session)`)
  await c.query(`
    create temp table ev on commit drop as
    select e.* from site_events e join v using (session)
     where v.person and not v.staff and v.day >= '${from}'`)
  return { from, before }
}

const totalsSql = where => `
  select count(distinct visitor)::int as visitors, count(*)::int as sessions,
         coalesce(sum(views), 0)::int as views,
         count(*) filter (where looked)::int as product_sessions,
         count(*) filter (where added)::int as add_sessions,
         count(*) filter (where checkout)::int as checkout_sessions,
         coalesce(sum(orders), 0)::int as orders, coalesce(sum(revenue), 0)::float as revenue,
         count(*) filter (where pages = 1)::int as one_page,
         percentile_cont(0.5) within group (order by extract(epoch from last_at - started))::int as stay
    from v where person and not staff and ${where}`

const perSql = (unit, format, where) => `
  select to_char(date_trunc('${unit}', day), '${format}') as ${unit},
         count(distinct visitor)::int as visitors, count(*)::int as visits,
         sum(views)::int as views, sum(orders)::int as orders
    from v where person and not staff and ${where} group by 1 order by 1`

// Where visits ended: the last page each one had open, once it has been quiet
// for half an hour. All toy pages count together, with the toys named under it.
const exitsSql = from => `
  select case when exit like '/product/%' then '/product' else exit end as page,
         count(*)::int as leaves, count(*) filter (where pages = 1)::int as straight_away
    from v where person and not staff and day >= '${from}' and exit is not null
     and last_at < now() - interval '30 minutes'
   group by 1 order by 2 desc limit 12`
const seenSql = `
  select case when path like '/product/%' then '/product' else path end as page,
         count(distinct session)::int as visits
    from ev where type = 'view' group by 1`
const exitToysSql = from => `
  select p.id, p.name, count(*)::int as leaves
    from v join products p on p.id::text = split_part(v.exit, '/', 3)
   where v.person and not v.staff and v.day >= '${from}' and v.exit like '/product/%'
     and v.last_at < now() - interval '30 minutes'
   group by 1, 2 order by 3 desc limit 5`

// ── everybody ───────────────────────────────────────────────────────────────
// Every customer's account there has ever been, whether or not it did anything,
// and every guest who put a toy in a cart or wishlist, searched or went to pay.
// Our own logins, and whatever was done on our own phones and computers, are not
// in it.
const phoneOf = u => u.phone || (/@phone\./.test(u.email || '') ? u.email.split('@')[0] : null)
const mailOf = u => (/@phone\./.test(u.email || '') ? null : u.email)

// How far an order has got with its money. A slip waiting to be looked at is not
// money yet: the back office confirms it on Orders.
const payState = b => (b.cancelled ? 'cancelled' : b.paid ? 'paid' : b.part_paid ? 'partial'
  : b.resend ? 'resend' : b.slip ? 'slip'
  : !b.delivered && /^(cash|transfer upon delivery)$/i.test(b.method || '') ? 'delivery' : 'unpaid')

async function people() {
  const q = (sql, p) => db.query(sql, p).then(r => r.rows)
  const [accounts, seen, touched, carts, wishes, bought] = await Promise.all([
    q(`select u.id, u.email::text, u.provider, u.created_at, u.last_sign_in,
              coalesce(nullif(pr.full_name, ''), u.full_name, u.metadata->>'full_name') as name,
              coalesce(nullif(pr.phone, ''), u.phone, u.metadata->>'phone') as phone,
              exists (select 1 from loyalty_members m where m.user_id = u.id and not m.closed) as member
         from app_users u left join customer_profiles pr on pr.id = u.id
        where u.role <> 'staff'`),
    // Browsers that belong to an account, or did more than look
    q(`select visitor, (array_agg(user_id order by at desc) filter (where user_id is not null))[1] as user_id,
              min(at) as first_at, max(at) as last_at,
              count(distinct session)::int as visits,
              count(distinct path) filter (where type = 'product')::int as toys,
              count(*) filter (where type = 'checkout')::int as checkouts,
              array_agg(distinct term) filter (where type = 'purchase' and term is not null) as invoices,
              (array_agg(path order by at desc, id desc) filter (where type = 'view'))[1] as page,
              (array_agg(device order by at desc))[1] as device,
              (array_agg(source order by at) filter (where source is not null))[1] as source,
              (array_agg(distinct lower(term)) filter (where type = 'search' and term is not null))[1:8] as searches
         from site_events where visitor not in ${staffVisitors} group by visitor
       having bool_or(user_id is not null)
           or bool_or(type in ('add', 'wish', 'search', 'checkout', 'purchase'))`),
    // Every toy ever put in a cart or saved, still there or not
    q(`select e.visitor, e.type, e.product_id as id, max(e.at) as at, p.name, p.photo_url as photo
         from site_events e left join products p on p.id = e.product_id
        where e.type in ('add', 'wish') and e.product_id is not null
        group by 1, 2, 3, 5, 6 order by 4 desc`),
    q(`select visitor, user_id, items, value::float, reached_checkout, ordered, invoice, created_at, updated_at
         from site_carts where visitor not in ${staffVisitors} order by updated_at desc`),
    q(`select w.visitor, w.user_id, w.created_at, w.seen_at, w.updated_at,
              (select json_agg(json_build_object('id', p.id, 'name', p.name, 'photo', p.photo_url,
                                                 'sold_out', coalesce(p.stock_qty, 0) <= 0) order by i.n desc)
                 from jsonb_array_elements_text(w.items) with ordinality i(id, n) join products p on p.id::text = i.id) as items
         from site_wishlists w where w.visitor not in ${staffVisitors}`),
    // Every order on the shop's books, one row per invoice. What was bought and
    // whether it is paid is read off the toys, not the gift wrapping or a fee.
    q(`select o.customer_id, o.invoice_number as invoice, lower(c.email) as email,
              right(regexp_replace(coalesce(c.phone, ''), '\\D', '', 'g'), 7) as phone,
              coalesce(nullif(c.name, ''), max(o.customer_name)) as name, min(o.created_at) as at,
              max(o.channel) as channel, max(o.payment_method) as method,
              coalesce(sum(o.total_price - coalesce(o.discount, 0)) filter (where o.status <> 'cancelled'), 0)::float as total,
              bool_and(o.status = 'cancelled') as cancelled,
              coalesce(bool_or(o.status = 'delivered'), false) as delivered,
              coalesce(bool_and(o.payment_status = 'paid') filter (where o.product_id is not null and o.status <> 'cancelled'),
                       bool_and(o.payment_status = 'paid')) as paid,
              coalesce(bool_or(o.payment_status in ('paid', 'partial')), false) as part_paid,
              coalesce(bool_or(o.slip_status = 'resend'), false) as resend,
              coalesce(bool_or(o.slip_status = 'review' or (o.slip_status is null and o.transfer_slip_url <> '')), false) as slip,
              coalesce(json_agg(json_build_object('id', o.product_id, 'name', coalesce(o.product_name, p.name), 'photo', p.photo_url, 'qty', o.qty)
                                order by o.created_at, o.id) filter (where o.product_id is not null), '[]') as items
         from orders o left join customers c on c.id = o.customer_id left join products p on p.id = o.product_id
        where o.invoice_number is not null
        group by o.customer_id, o.invoice_number, c.id`),
  ])

  const rows = new Map()   // one per account, and one per guest's browser
  const byVisitor = new Map()
  const blank = o => ({ visits: 0, toys: 0, checkouts: 0, orders: 0, first_at: null, last_at: null, cart: null, wishlist: [], added: [], wished: [], bought: [], searches: [], invoices: new Set(), ...o })
  for (const u of accounts) {
    rows.set(u.id, blank({
      key: u.id, kind: 'account', name: u.name, email: mailOf(u), phone: phoneOf(u),
      provider: u.provider, joined: u.created_at, last_sign_in: u.last_sign_in, member: u.member,
      first_at: u.created_at, last_at: u.last_sign_in || u.created_at,
    }))
  }
  const later = (a, b) => (!a || (b && new Date(b) > new Date(a)) ? b : a)
  const sooner = (a, b) => (!a || (b && new Date(b) < new Date(a)) ? b : a)
  // Whose browser: the account last signed in on it, else a guest of its own
  const rowFor = (visitor, userId) => {
    let r = (userId && rows.get(userId)) || byVisitor.get(visitor)
    if (!r) {
      r = blank({ key: visitor.slice(0, 10), kind: 'guest' })
      rows.set('g:' + visitor, r)
    }
    if (visitor && !byVisitor.has(visitor)) byVisitor.set(visitor, r)
    return r
  }
  for (const s of seen) {
    const r = rowFor(s.visitor, s.user_id)
    if (!r.device || new Date(s.last_at) >= new Date(r.last_seen || 0)) { r.device = s.device; r.page = s.page; r.source = s.source || r.source; r.last_seen = s.last_at }
    r.visits += s.visits; r.toys += s.toys; r.checkouts += s.checkouts
    for (const i of s.invoices || []) r.invoices.add(i)
    r.first_at = sooner(r.first_at, s.first_at); r.last_at = later(r.last_at, s.last_at)
    for (const t of s.searches || []) if (!r.searches.includes(t)) r.searches.push(t)
  }
  for (const c of carts) {
    const r = rowFor(c.visitor, c.user_id)
    r.first_at = sooner(r.first_at, c.created_at); r.last_at = later(r.last_at, c.updated_at)
    if (!c.ordered && !r.cart && c.items?.length) r.cart = { items: c.items, value: c.value, reached_checkout: c.reached_checkout, updated_at: c.updated_at }
    for (const i of c.items || []) if (!r.added.some(x => x.id === i.id)) r.added.push({ id: i.id, name: i.name, at: c.updated_at })
  }
  for (const w of wishes) {
    const r = rowFor(w.visitor, w.user_id)
    r.first_at = sooner(r.first_at, w.created_at); r.last_at = later(r.last_at, w.seen_at)
    for (const i of w.items || []) {
      if (!r.wishlist.some(x => x.id === i.id)) r.wishlist.push(i)
      if (!r.wished.some(x => x.id === i.id)) r.wished.push({ id: i.id, name: i.name, photo: i.photo, at: w.updated_at })
    }
  }
  for (const t of touched) {
    const r = byVisitor.get(t.visitor)
    if (!r) continue
    const list = t.type === 'add' ? r.added : r.wished
    const had = list.find(x => x.id === t.id)
    if (had) { had.photo = had.photo || t.photo; had.name = had.name || t.name } else list.push({ id: t.id, name: t.name || 'A toy no longer listed', photo: t.photo, at: t.at })
  }
  for (const r of rows.values()) {
    const phone = String(r.phone || '').replace(/\D/g, '').slice(-7)
    // Orders placed on their own phone or computer, and any other order of the
    // customer those belong to
    const customers = new Set(bought.filter(b => b.customer_id && r.invoices.has(b.invoice)).map(b => b.customer_id))
    const theirs = bought.filter(b => (r.email && b.email === r.email.toLowerCase()) || (phone.length === 7 && b.phone === phone)
      || r.invoices.has(b.invoice) || customers.has(b.customer_id))
      .sort((a, b) => new Date(b.at) - new Date(a.at))
    if (theirs.length && !r.name) r.name = theirs[0].name
    r.bought = theirs.map(b => ({ invoice: b.invoice, at: b.at, total: b.total, items: b.items, channel: b.channel, method: b.method, state: payState(b) }))
    r.orders = r.bought.filter(b => b.state !== 'cancelled').length
    delete r.last_seen; delete r.invoices
  }
  return [...rows.values()].sort((a, b) => new Date(b.last_at || 0) - new Date(a.last_at || 0))
}

module.exports = { ZONE, prepare, totalsSql, perSql, exitsSql, seenSql, exitToysSql, people }
