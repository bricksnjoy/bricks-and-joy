// Who may read and write what.
//
// This file does the job Supabase's Row Level Security used to do. RLS worked
// because the browser held a token the database itself could read; now the
// browser talks to us and we hold the database password, so the rule has to be
// enforced here instead. Everything below is a direct translation of the
// policies that were in supabase_schema.sql, with two deliberate changes noted
// at the bottom.
//
// Three kinds of caller:
//   anon      — nobody is signed in (a visitor browsing the shop)
//   customer  — signed in through the shop
//   staff     — signed in to the back office
//
// A rule is a list of the roles allowed to do that thing. `own` narrows a role
// down to its own rows: the API adds the filter itself, so a customer asking
// for "all orders" silently gets only theirs, and cannot ask for anyone else's.

const ANY = ['anon', 'customer', 'staff']
const STAFF = ['staff']

// Every back-office table: signed-in staff, everything, same as
// "Authenticated users can do everything" was.
const backOffice = {
  select: STAFF, insert: STAFF, update: STAFF, delete: STAFF,
}

// What a caller who is not staff may put in a row.
//
// The rules above answer "may you write to this table at all". They have to say
// yes to orders and customers, because a shopper checking out is a stranger —
// but that let a stranger set *any* column, including marking their own order
// paid and delivered, or approving their own review. Table-level permission was
// never meant to be the only thing standing there.
//
// `allow` is the set of columns the shop genuinely sends. Anything else is
// dropped. `force` is written afterwards, over the top of whatever arrived, so
// the answers that matter are the server's and not the request's.
//
// Orders no longer come through here from the shop at all: checkout runs on
// the server (routes/shop.js) and prices every line itself. The orders guard
// below stays as a second wall in case a rule above is ever loosened again.
const guard = (allow, force) => ({ allow: new Set(allow), force: force || null })

const GUARDS = {
  orders: guard(
    [
      'customer_id', 'customer_name',
      'product_id', 'product_name', 'qty', 'unit_price', 'discount',
      'order_date', 'invoice_number', 'payment_method',
      'transfer_slip_url', 'fulfilment', 'special_request', 'notes',
    ],
    // Nobody places their own order as paid, delivered, or as a shop sale.
    { status: 'review', payment_status: 'unpaid', channel: 'Website' },
  ),

  // Not `notes`: that is where staff write about a customer, and a shopper
  // must not be able to rewrite what the shop has noted about them.
  customers: guard(
    ['id', 'name', 'phone', 'email', 'address', 'landmark', 'news_opt_in', 'dob'],
  ),

  // A review is written by a stranger and read by everyone, so it waits for
  // somebody to say yes. Back office → Website → Reviews.
  //
  // author_id is not on this list on purpose: it is written by the server from
  // whoever is signed in (see the `own` rule below), because a column naming
  // who said something must not be set by the one saying it.
  product_reviews: guard(
    ['product_id', 'author_name', 'rating', 'comment'],
    { approved: false },
  ),

  customer_profiles: guard(
    ['id', 'email', 'full_name', 'phone', 'island', 'address', 'landmark', 'notes', 'updated_at', 'dob', 'news_opt_in', 'region'],
  ),

  // A shopper's saved delivery addresses; user_id is pinned by the `own` rule
  customer_addresses: guard(['label', 'island', 'address', 'landmark', 'is_default', 'kind', 'boat_name', 'boat_phone', 'boat_spot']),
}

const TABLES = {
  // ── Back office ──────────────────────────────────────────────────────────
  products:              backOffice,
  suppliers:             backOffice,
  purchase_orders:       backOffice,
  supplier_products:     backOffice,
  supplier_payments:     backOffice,
  expenses:              backOffice,
  email_contacts:        backOffice,
  categories:            backOffice,
  events:                backOffice,
  event_giveaways:       backOffice,
  order_analyses:        backOffice,
  order_analysis_items:  backOffice,
  loans:                 backOffice,
  loan_payments:         backOffice,
  reconciliations:       backOffice,
  settled_entries:       backOffice,
  app_settings:          backOffice,
  report_settings:       backOffice,
  cash_movements:        backOffice,
  usd_movements:         backOffice,
  // Read here, closed and reopened only through routes/plan.js
  period_locks:          { select: STAFF, insert: [], update: [], delete: [] },
  tasks:                 backOffice,
  message_log:           backOffice,
  campaigns:             backOffice,
  ad_campaigns:          backOffice,
  ad_campaign_months:    backOffice,
  financial_snapshots:   backOffice,
  early_months:          backOffice,
  // Their passwords are not here: only routes/subscriptions.js reaches those
  subscriptions:         backOffice,
  profiles:              backOffice,

  // The coupon list itself is staff-only. Shoppers never read it — they call
  // the validate_coupon function instead, which answers yes/no about one code.
  coupons:               backOffice,
  coupon_uses:           backOffice,
  // Shoppers only ever see the prices a rule gives, never a sale still to come
  sale_rules:            backOffice,
  order_slips:           backOffice,
  // Links sent to customers to review a toy; they open them through /api/shop/review-info
  review_requests:       backOffice,

  // Append-only. No update, no delete, for anyone: a log that can be edited is
  // not a log.
  audit_log:             { select: STAFF, insert: STAFF, update: [], delete: [] },

  // Browser security-policy reports. Staff read them on the Security page and
  // mark them as dealt with; deleting one clears it once it has been fixed.
  //
  // No insert policy, deliberately. These rows are written by the server in
  // routes/csp-report.js, straight through db.query, because the browser
  // posting the report is an anonymous stranger and must not be able to reach
  // the table through the ordinary API — otherwise anyone could fill it.
  security_reports:      { select: STAFF, insert: [], update: STAFF, delete: STAFF },

  // Password guessing at back office logins; written by the server only
  login_alerts:          { select: STAFF, insert: [], update: STAFF, delete: [] },

  // Website traffic (routes/visits.js). Written only by the server from the
  // shop's visit notes; staff read them. Shop problems can be marked as dealt
  // with or cleared, the same as security reports.
  site_events:           { select: STAFF, insert: [], update: [], delete: [] },
  site_carts:            { select: STAFF, insert: [], update: [], delete: STAFF },
  site_wishlists:        { select: STAFF, insert: [], update: [], delete: STAFF },
  site_errors:           { select: STAFF, insert: [], update: STAFF, delete: STAFF },

  // ── Shop ─────────────────────────────────────────────────────────────────
  // The public product view. cost_price is not in it, so browsing is safe.
  shop_products:         { select: ANY, insert: [], update: [], delete: [] },

  // Hero text, promos, shipping fees — the shop reads them, staff edit them.
  site_settings:         { select: ANY, insert: STAFF, update: STAFF, delete: STAFF },

  // Reviews: see below.
  //
  // A customer reaches insert through `own` rather than through the list, so
  // the server stamps author_id with whoever is actually signed in. Left on
  // the list, a shopper could have posted a review under somebody else's id.
  // Staff insert directly, because importing a review on a customer's behalf
  // is a thing the back office legitimately does.
  product_reviews: {
    // Shoppers post reviews through /api/loyalty/review and read the approved
    // ones through /api/shop/reviews (first name only). The table itself, with
    // the ones still waiting and who wrote them, is staff only.
    select: STAFF, insert: STAFF, update: STAFF, delete: STAFF,
  },

  // Checkout writes the customer record on the server (routes/shop.js). A
  // signed-in shopper may still keep their own row up to date from the
  // Account page, and nobody else's.
  customers: {
    select: STAFF, insert: STAFF, update: STAFF, delete: STAFF,
    // No select: the row carries staff notes. The Account page only writes it.
    own: { role: 'customer', column: 'id', ops: ['insert', 'update'] },
  },

  // Orders are only ever written by staff, or by the server's own checkout
  // (routes/shop.js), which prices them itself. The browser used to insert
  // order rows directly — with its own prices, discount and date — so anyone
  // could pay whatever they liked. A signed-in shopper reads their history.
  orders: {
    select: STAFF, insert: STAFF, update: STAFF, delete: STAFF,
    // Not what the toy cost us, which of us typed the order in, nor staff's notes.
    own: { role: 'customer', column: 'customer_id', ops: ['select'], hide: ['unit_cost', 'extra_cost', 'created_by', 'created_by_email', 'notes', 'stock_place'] },
  },

  // Saved delivery details. Yours and only yours.
  customer_profiles: {
    select: STAFF, insert: [], update: STAFF, delete: STAFF,
    // staff shop too: their own profile, like anybody's
    own: { role: ['customer', 'staff'], column: 'id', ops: ['select', 'insert', 'update', 'delete'] },
  },
  customer_addresses: {
    select: STAFF, insert: [], update: [], delete: STAFF,
    own: { role: ['customer', 'staff'], column: 'user_id', ops: ['select', 'insert', 'update', 'delete'] },
  },
}

// Functions callable through /api/rpc, and who may call them.
const FUNCTIONS = {
  // Staff only now: the shop previews codes through /api/shop/coupon, which
  // works out the subtotal itself and is rate limited against guessing.
  validate_coupon: { roles: STAFF, args: ['p_code', 'p_subtotal'] },

  // Moving stock in one statement, so two people dispatching at once cannot
  // erase each other's deduction. Staff only — nobody browsing the shop has any
  // business changing what is on the shelf.
  adjust_stock: { roles: STAFF, args: ['p_product_id', 'p_delta', 'p_place'] },
}

// Server-side functions (what used to be Edge Functions), and who may invoke
// them. All staff-only: these spend money (SMS credits, AI tokens, email quota)
// and must never become an open relay.
const EDGE = {
  'send-sms':       STAFF,
  'send-email':     STAFF,
  'campaign-ai':    STAFF,
  'monthly-report': STAFF,
}

/**
 * Decide whether `role` may perform `op` on `table`.
 *
 * @returns {{ok: false, reason: string} |
 *           {ok: true, force?: {column: string, value: string}}}
 *   `force` means "allowed, but only for their own rows" — the caller must add
 *   it as a filter on reads and as a locked value on writes.
 *   `guard` limits which columns a non-staff caller may set, and pins the ones
 *   the server decides.
 */
function authorize(table, op, role, userId) {
  const rule = Object.hasOwn(TABLES, table) ? TABLES[table] : null
  if (!rule) return { ok: false, reason: `Table '${table}' is not available through the API` }

  // Staff are trusted with every column; everyone else writes through a guard
  // where one exists. Reads are unaffected — this only shapes what goes in.
  const guardFor = op === 'insert' || op === 'update'
    ? (role === 'staff' ? null : GUARDS[table] || null)
    : null

  const allowed = rule[op] || []
  if (allowed.includes(role)) return { ok: true, guard: guardFor }

  const own = rule.own
  if (own && [].concat(own.role).includes(role) && own.ops.includes(op)) {
    if (!userId) return { ok: false, reason: 'Sign in to do that' }
    return { ok: true, force: { column: own.column, value: userId }, guard: guardFor, hide: own.hide || null }
  }

  return {
    ok: false,
    reason: role === 'anon'
      ? 'Sign in to do that'
      : `Not allowed to ${op} ${table}`,
  }
}

const knownTable = t => Object.prototype.hasOwnProperty.call(TABLES, t)

module.exports = { TABLES, FUNCTIONS, EDGE, authorize, knownTable }

// ── Two things that are deliberately stricter than they were ────────────────
//
// 1. orders / customers. Supabase had both "Authenticated users can do
//    everything" AND "Customers read own orders" on `orders`. Postgres ORs
//    permissive policies together, so the narrow one never narrowed anything:
//    any shopper who created an account could read — and write — every order
//    and every customer record in the shop. The same applied to `customers`.
//    Here a customer only ever reaches their own rows.
//
// 2. audit_log had no update or delete policy in Supabase either, so this
//    matches; it is spelled out explicitly so it stays that way.
