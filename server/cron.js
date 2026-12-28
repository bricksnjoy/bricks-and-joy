// The scheduled work, which used to be pg_cron calling Edge Functions over
// HTTP. Now it is just this process, on a timer, calling the same code.
//
// Times are in the shop's own timezone (TZ in server/.env, default Indian/Maldives)
// so "8am" means eight in the morning in Malé, not in UTC.

const cron = require('node-cron')
const { runCampaignReminders } = require('./jobs/campaignReminders')
const { runMonthlyReport } = require('./jobs/monthlyReport')
const db = require('./db')
const loyalty = require('./lib/loyalty')
const { runThankYou } = require('./jobs/thankYou')
const shop = require('./routes/shop')

const TZ = process.env.TZ || 'Indian/Maldives'

async function safely(name, fn) {
  const started = Date.now()
  try {
    const out = await fn()
    console.log(`[cron] ${name} finished in ${Date.now() - started}ms:`, JSON.stringify(out))
  } catch (e) {
    console.error(`[cron] ${name} failed:`, e.message)
  }
}

function start() {
  if (process.env.CRON_ENABLED === 'false') {
    console.log('[cron] disabled by CRON_ENABLED=false')
    return
  }

  // Campaign reminders, every morning at 8.
  cron.schedule(process.env.CRON_CAMPAIGN_REMINDERS || '0 8 * * *',
    () => safely('campaign-reminders', runCampaignReminders), { timezone: TZ })

  // Monthly report, 7am on the 1st, covering the month that just ended.
  cron.schedule(process.env.CRON_MONTHLY_REPORT || '0 7 1 * *',
    () => safely('monthly-report', () => runMonthlyReport({})), { timezone: TZ })

  // Housekeeping: expired sessions and used reset tokens pile up forever
  // otherwise. 3am, when nobody is working.
  cron.schedule('0 3 * * *', () => safely('cleanup', async () => {
    const s = await db.query('delete from auth_sessions where expires_at < now()')
    const r = await db.query("delete from password_resets where expires_at < now() - interval '7 days'")
    // Website traffic is kept for 13 months, so a month can always be set
    // beside the same month last year. What somebody with an account did is
    // kept for as long as the account is.
    const v = await db.query("delete from site_events where at < now() - interval '13 months' and user_id is null")
    const c = await db.query("delete from site_carts where updated_at < now() - interval '13 months' and user_id is null")
    await db.query("delete from site_wishlists where seen_at < now() - interval '13 months' and user_id is null")
    await db.query(`delete from telegram_posts where posted_at < now() - interval '${require('./lib/orderPost').FOLLOW_DAYS} days'`)
    await db.query("delete from login_alerts where last_seen < now() - interval '90 days'")
    return { sessions: s.rowCount, resets: r.rowCount, events: v.rowCount, carts: c.rowCount }
  }), { timezone: TZ })

  // Joy Club: points for newly delivered orders and approved bonuses every 15
  // minutes; the full run (points turning active, expiry, vouchers, tiers,
  // birthdays, emails) at 2am. Both are safe to run any number of times.
  cron.schedule('*/15 * * * *', () => safely('loyalty-quick', loyalty.quick), { timezone: TZ })
  cron.schedule('0 2 * * *', () => safely('loyalty-nightly', loyalty.nightly), { timezone: TZ })

  // The shelf as it stands, kept as this month's figure for the KPIs. The last
  // one of the month is the month-end figure.
  const keepStock = () => safely('stock-month', () => require('./lib/plan').keepStock())
  cron.schedule('50 23 * * *', keepStock, { timezone: TZ })
  keepStock()

  // Daily tasks come up only when something is waiting; this notes that there was,
  // also on a day nobody opens the back office
  cron.schedule('*/15 * * * *', () => safely('role-tasks', async () => (await require('./lib/roleTasks').lookForWork()).size), { timezone: TZ })

  // A thank-you email once an order is paid and delivered
  cron.schedule('*/15 * * * *', () => safely('thank-you', runThankYou), { timezone: TZ })

  // Website orders nobody has checked within 24 hours are cancelled, and the
  // shopper is told. Orders get another 24 hours when a slip is sent back or a
  // new one arrives.
  cron.schedule('*/15 * * * *', () => safely('expire-reviews', shop.expireStaleReviews), { timezone: TZ })

  console.log(`[cron] scheduled (timezone ${TZ})`)
}

module.exports = { start }
