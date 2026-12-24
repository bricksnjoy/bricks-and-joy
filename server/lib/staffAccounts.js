// Back-office logins: making the first ones, and keeping their passwords.
//
// Everybody signs in against a hash, which cannot be read back. The owner asked
// for the passwords we generate to be kept where they can be looked up, so a
// second copy is stored encrypted (AES-256-GCM). The key comes from JWT_SECRET,
// which lives in server/.env and not in the database, so a stolen copy of the
// database does not give the passwords away. Only the Admin login can open one,
// after typing its own password again (routes/staff.js).

const crypto = require('crypto')
const db = require('../db')
const auth = require('../auth')

const key = crypto.hkdfSync('sha256', process.env.JWT_SECRET, 'bricksandjoy', 'staff-passwords', 32)
const KEY = Buffer.from(key)

// The user id is bound in, so one person's sealed password cannot be moved onto another's row
function seal(userId, password) {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv).setAAD(Buffer.from(userId))
  const body = Buffer.concat([c.update(password, 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64')
}
function open(userId, sealed) {
  try {
    const b = Buffer.from(sealed, 'base64')
    const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12)).setAAD(Buffer.from(userId)).setAuthTag(b.subarray(12, 28))
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
  } catch { return null }     // JWT_SECRET has changed since: make a new password
}

// Four groups of four, without the letters and numbers people mix up (0/O, 1/l/I)
const LETTERS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'
const generate = () => Array.from({ length: 4 }, () =>
  Array.from({ length: 4 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('')).join('-')

// Give somebody a password, a generated one unless the Admin chose it, and keep the copy
async function giveNewPassword(userId, password = generate()) {
  await auth.setPassword(userId, password)
  await db.query(
    `insert into staff_passwords (user_id, sealed) values ($1, $2)
     on conflict (user_id) do update set sealed = excluded.sealed, created_at = now()`, [userId, seal(userId, password)])
  return password
}

// The company's logins, made once. Names are left for the back office to fill
// in: this file is in the repository, and people's names are not for it. Admin
// gets no password here either; until somebody signed in to the back office
// chooses one (Security page), nobody can sign in with it.
const FIRST = [
  { email: 'admin@bricksandjoy.com', title: null, short: 'Admin', admin: true },
  { email: 'ceo@bricksandjoy.com', title: 'Managing Director & Chief Executive Officer' },
  { email: 'cfo@bricksandjoy.com', title: 'Director & Chief Financial Officer' },
  { email: 'coo@bricksandjoy.com', title: 'Director & Chief Operating Officer' },
]
const MADE = 'staff_accounts_made'

// A shop account with this address becomes a back-office one, with none of the
// old ways in left working
async function takeOver(userId) {
  await auth.endAllSessions(userId)
  await db.query(`update app_users set role = 'staff', password_hash = null, provider = 'password', metadata = '{}', phone = null, full_name = null, is_admin = false,
                         confirmed_at = coalesce(confirmed_at, now()) where id = $1`, [userId])
  await db.query('update password_resets set used_at = now() where user_id = $1 and used_at is null', [userId])
  await db.query('delete from email_codes where user_id = $1', [userId])
}
const makeStaff = async email => (await db.query(
  `insert into app_users (email, role, provider, confirmed_at) values ($1, 'staff', 'password', now()) returning *`, [email])).rows[0]

async function setup() {
  const done = await db.query('select 1 from app_settings where key = $1', [MADE])
  if (done.rows.length) return
  for (const a of FIRST) {
    let user = await auth.findUserByEmail(a.email)
    const already = user?.role === 'staff' && user.password_hash
    if (user && user.role !== 'staff') await takeOver(user.id)
    else if (!user) user = await makeStaff(a.email)
    await db.query(
      `update app_users set title = coalesce(title, $2), short_name = coalesce(short_name, $3), is_admin = is_admin or $4,
              confirmed_at = coalesce(confirmed_at, now()) where id = $1`, [user.id, a.title, a.short || null, !!a.admin])
    if (!already && !a.admin) await giveNewPassword(user.id)
  }
  await db.query('insert into app_settings (key, value) values ($1, $2) on conflict (key) do nothing', [MADE, JSON.stringify(true)])
  console.log('[staff] company logins are ready')
}

module.exports = { setup, giveNewPassword, open, takeOver, makeStaff }
