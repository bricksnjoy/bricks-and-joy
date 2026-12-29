// Sign in, sign up, sign out, refresh, forgot-password, and Google.
//
// The responses copy supabase-js closely — { data: { user, session }, error } —
// because the front end reads them directly.

const express = require('express')
const rateLimit = require('express-rate-limit')
const crypto = require('crypto')
const auth = require('../auth')
const db = require('../db')
const { sendEmail } = require('../lib/mail')
const light = require('../lib/lightEmail')
const { business } = require('../lib/loyalty')
const { SITE } = require('../lib/emailLayout')
const { safeReturnTo } = require('../lib/safeUrl')
const { visitor } = require('../lib/flood')
const alerts = require('../lib/loginAlerts')

const boardCode = require('../lib/boardCode')

const router = express.Router()

// Guessing a password should be slow and boring.
const tight = rateLimit({
  windowMs: 15 * 60 * 1000, max: 20, keyGenerator: visitor,
  standardHeaders: true, legacyHeaders: false,
  message: { data: null, error: { message: 'Too many attempts — wait a few minutes and try again' } },
})

const ok = (res, body) => res.json({ data: body, error: null })

// Nobody's inbox gets filled from our forms: one email of a kind every half
// minute to the same account, and eight an hour. The one already sent still works.
const MAILED = new Map()   // kind:account → times sent
function mayMail(kind, userId) {
  const k = `${kind}:${userId}`, t = Date.now()
  const sent = (MAILED.get(k) || []).filter(x => t - x < 60 * 60_000)
  if (sent.length >= 8 || t - (sent[sent.length - 1] || 0) < 30_000) return false
  if (MAILED.size > 20_000) MAILED.clear()   // never grows without end
  MAILED.set(k, [...sent, t])
  return true
}
// Sent after the answer has gone out, never before it: waiting for the email
// made the answer slower for an address that has an account.
const later = (what, fn) => { Promise.resolve().then(fn).catch(e => console.error(`[auth] ${what} failed:`, e.message)) }
const no = (res, status, message) => res.status(status).json({ data: { user: null, session: null }, error: { message, status } })


// ── password sign-in ────────────────────────────────────────────────────────
// Per account as well as per address: `signinLimit` stops one computer guessing,
// this stops many computers guessing at one account. Five wrong passwords from
// one place and that place is refused for 15 minutes; fifty from everywhere and
// the account rests. Two numbers so that a stranger who knows an address cannot
// keep its owner locked out by typing nonsense.
//
// Five wrong at a back office login is flagged to staff as well, and so is one
// place that goes through its twenty tries on any mix of accounts.
const FAILS = new Map()   // email → { n, until }
const FAIL_MAX = 5, FAIL_MAX_ALL = 50, FAIL_WINDOW = 15 * 60_000
const failKey = e => String(e || '').trim().toLowerCase()
const over = (k, max) => { const f = FAILS.get(k); return !!f && Date.now() <= f.until && f.n >= max }
const lockedOut = (email, ip) => over(`${failKey(email)}|${ip}`, FAIL_MAX) || over(failKey(email), FAIL_MAX_ALL)
function noteFail(email, ip) {
  for (const k of [failKey(email), `${failKey(email)}|${ip}`]) {
    const f = FAILS.get(k)
    if (!f || Date.now() > f.until) FAILS.set(k, { n: 1, until: Date.now() + FAIL_WINDOW })
    else f.n++
  }
  if (FAILS.size > 50_000) FAILS.clear()   // never grows without end
}

const signinLimit = rateLimit({
  windowMs: 15 * 60 * 1000, max: 20, keyGenerator: visitor,
  standardHeaders: true, legacyHeaders: false,
  handler: async (req, res) => {
    await alerts.save('', visitor(req), 1)
    no(res, 429, 'Too many attempts — wait 15 minutes and try again')
  },
})

// An email link proves the inbox, not the secret code, so it does not sign staff in
const mustSignIn = async user => user?.role === 'staff' && !!(await boardCode.row())

router.post('/signin', signinLimit, async (req, res) => {
  const { email, password } = req.body || {}
  const began = Date.now()
  const place = visitor(req)
  const user = await auth.findUserByEmail(email)
  const staff = user?.role === 'staff'
  if (lockedOut(email, place)) {
    if (staff) await alerts.save(user.email, place, 1)
    return no(res, 429, 'Too many wrong passwords for this account — wait 15 minutes, or use “Forgot password?”')
  }
  // Counted before it is checked, so many tries sent at the same moment can't
  // all slip in under the limit. A right password clears it again.
  noteFail(email, place)

  // Same answer either way: which of the two was wrong is not the caller's
  // business, and telling them turns a login form into an account-checker.
  if (!(await auth.verifyPassword(user, password))) {
    if (staff && lockedOut(email, place)) await alerts.save(user.email, place, FAILS.get(`${failKey(email)}|${place}`)?.n || 1)
    // Older accounts check faster than newer ones; a no always takes this long
    await new Promise(r => setTimeout(r, Math.max(0, 700 - (Date.now() - began))))
    return no(res, 400, 'Wrong email or password')
  }
  const notCounted = () => { for (const k of [failKey(email), `${failKey(email)}|${place}`]) { const f = FAILS.get(k); if (f) f.n-- } }
  // Signing in to shop needs no secret code, and gives no way into the back office.
  // Earlier wrong tries stay counted, or this would be a way to keep guessing the code.
  const shopOnly = staff && req.body?.shop === true
  // The back office asks for the secret code too. A wrong one counts like a wrong
  // password; being asked for it does not.
  if (staff && !shopOnly && !(await boardCode.right(req.body?.code))) {
    const asked = !boardCode.clean(req.body?.code)
    if (asked) notCounted()
    else if (lockedOut(email, place)) await alerts.save(user.email, place, FAILS.get(`${failKey(email)}|${place}`)?.n || 1)
    return res.status(403).json({ data: { user: null, session: null }, error: { message: asked ? 'Type the secret code' : 'That is not the secret code', status: 403, code: 'secret_code' } })
  }
  if (shopOnly) notCounted()
  else { FAILS.delete(failKey(email)); FAILS.delete(`${failKey(email)}|${place}`) }
  if (staff) await alerts.gotIn(user.email, place)

  // An account whose address was never confirmed is not an account anybody has
  // proved they own. Said plainly, with a code the shop uses to offer another
  // email — a person who has lost the first one is stuck otherwise.
  if (!auth.isConfirmed(user)) {
    return res.status(403).json({
      data: { user: null, session: null },
      error: { message: 'Check your email to finish creating your account', status: 403, code: 'email_not_confirmed' },
    })
  }

  const session = await auth.createSession(shopOnly ? auth.asShopper(user) : user, req.get('user-agent'))
  return ok(res, { user: session.user, session })
})

// ── shop sign-up ────────────────────────────────────────────────────────────
// Always creates a customer. Staff accounts are made on the server with
// `npm run create-staff`; there is no path to one through the API.
router.post('/signup', tight, async (req, res) => {
  const { email, password } = req.body || {}
  const given = req.body?.data && typeof req.body.data === 'object' ? req.body.data : {}
  const field = (v, max) => String(typeof v === 'string' ? v : '').trim().slice(0, max)
  const data = { full_name: field(given.full_name, 120), phone: field(given.phone, 30) }
  // Before looking the address up: answered only for new addresses, this told
  // a stranger which ones were taken
  if (typeof password !== 'string' || password.length < 8) return no(res, 400, 'Password must be at least 8 characters')
  // Our own addresses are for the team, never a shop account waiting for one
  if (/@([a-z0-9-]+\.)*bricksandjoy\.com$/i.test(String(email || '').trim())) return no(res, 400, 'Please use your personal email address')

  // Answer the same whether or not this address is already registered.
  //
  // It used to say "an account with that email already exists", which turns the
  // signup form into a way of asking whether somebody shops here — the very
  // thing /auth/recover below is careful not to answer. It could only say it
  // because it signed you straight in and had to decide on the spot. Now that
  // nobody is signed in until the link comes back, there is nothing to give
  // away: both answers are "we have sent you an email", and both are true.
  const existing = await auth.findUserByEmail(email)
  if (existing) {
    if (auth.isConfirmed(existing)) {
      await auth.verifyPassword(null, password)   // takes as long as making an account does
      // Tell the owner of the address, not the person at the form.
      if (mayMail('have', existing.id)) later('account email', async () => sendEmail({
        to: existing.email,
        subject: "You already have a Brick's & Joy account",
        text: `Somebody just tried to create an account with this email address.

You already have one, so nothing has changed. If that was you, sign in as usual — and if you have forgotten your password, use "Forgot password" on the sign-in page.

If it wasn't you, you can ignore this. Nobody can get into your account from that form.`,
        html: light.page({
          title: 'You already have an account.', face: 'surprised',
          preheader: 'Nothing has changed. Sign in as usual.',
          body: light.para('Somebody just tried to create an account with this email address. You already have one, so nothing has changed.')
            + light.para('If that was you, sign in as usual. If you have forgotten your password, press <b>Forgot password</b> on the sign-in page.')
            + light.button(`${SITE()}/account`, 'Sign in')
            + light.para("If it wasn't you, you can ignore this. Nobody can get into your account from that form.", { small: true }),
          biz: await business(),
        }),
      }))
    } else {
      // Never confirmed — so this may well be the owner, trying again. Whoever
      // typed the address first has proved nothing, and must not leave a
      // password of theirs behind on it.
      await auth.renewUnconfirmed(existing.id, password, data)
      if (mayMail('code', existing.id)) later('confirmation email', () => sendVerification(existing, req))
    }
    return ok(res, { user: null, session: null })
  }

  let user
  try {
    user = await auth.createUser({
      email,
      password,
      fullName: data.full_name || null,
      role: 'customer',
      metadata: data,
      confirmed: false,     // until the link in the email comes back
    })
  } catch (e) {
    return no(res, 400, e.message)
  }

  if (mayMail('code', user.id)) later('confirmation email', () => sendVerification(user, req))
  // No session, and no account in the answer either: that alone would tell a
  // new address from one already here.
  return ok(res, { user: null, session: null })
})

// ── confirming the address ──────────────────────────────────────────────────
// The email carries a 6-digit code to type into the sign-up page, and the old
// link as well. Only needed once: a confirmed account logs in with its password.
const CODE_MINUTES = 30, CODE_TRIES = 5
const emailCodeHash = (userId, code) => crypto.createHmac('sha256', process.env.JWT_SECRET || 'x').update(`email:${userId}:${code}`).digest('hex')

async function sendVerification(user, req) {
  const token = await auth.createVerificationToken(user.id)
  const base = safeReturnTo(req.body?.redirectTo)
  const link = `${base}${base.includes('?') ? '&' : '?'}verify_token=${encodeURIComponent(token)}`
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
  await db.query(
    `insert into email_codes (user_id, code_hash, expires_at, attempts) values ($1, $2, $3, 0)
     on conflict (user_id) do update set code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, created_at = now()`,
    [user.id, emailCodeHash(user.id, code), new Date(Date.now() + CODE_MINUTES * 60_000)])
  await sendEmail({
    to: user.email,
    subject: `${code} is your Brick's & Joy code`,
    text: `Welcome to Brick's & Joy!

Your code to finish creating your account: ${code}

Type it into the sign-up page. It works for ${CODE_MINUTES} minutes.

Or open this link instead:
${link}

If you didn't sign up, you can ignore this email — the account cannot be used until somebody enters that code.`,
    html: light.page({
      title: 'Welcome! Here is your code.', face: 'laughing',
      preheader: `${code} finishes creating your account. It works for ${CODE_MINUTES} minutes.`,
      body: light.para('Type it into the sign-up page to finish creating your account.')
        + light.codeCard('Your code', code, `Works for ${CODE_MINUTES} minutes`)
        + light.para(`Not on that page any more? ${light.link(link, 'Confirm your account with this link')}.`)
        + light.para("If you didn't sign up, you can ignore this email. The account cannot be used until somebody enters that code.", { small: true }),
      biz: await business(),
    }),
  }).catch(e => console.error('[auth] could not send verification:', e.message))
}

// The code from the email: right, and the account is confirmed and signed in
router.post('/verify-code', tight, async (req, res) => {
  const code = String(req.body?.code || '').replace(/\D/g, '')
  const user = await auth.findUserByEmail(req.body?.email)
  const wrong = () => no(res, 400, 'That code isn’t right — check the email, or send a new code')
  if (!user || code.length !== 6) return wrong()
  if (auth.isConfirmed(user)) return no(res, 400, 'This account is already confirmed — log in with your password')
  const { rows } = await db.query(
    `update email_codes set attempts = attempts + 1 where user_id = $1 returning code_hash, expires_at, attempts`, [user.id])
  const c = rows[0]
  if (!c) return wrong()
  if (new Date(c.expires_at) < new Date() || c.attempts > CODE_TRIES) return no(res, 400, 'That code has expired — send a new one')
  const a = Buffer.from(c.code_hash), b = Buffer.from(emailCodeHash(user.id, code))
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return wrong()
  await db.query('delete from email_codes where user_id = $1', [user.id])
  // The password goes with the code: the one typed by the person who has the email
  // is the one that counts, whatever was put on the account before.
  const pw = req.body?.password
  if (typeof pw === 'string' && pw.length >= 8) await auth.setPassword(user.id, pw)
  await db.query('update app_users set confirmed_at = coalesce(confirmed_at, now()) where id = $1', [user.id])
  if (await mustSignIn(user)) return no(res, 403, 'Sign in to the back office with your password and the secret code')
  const session = await auth.createSession(await auth.findUserById(user.id), req.get('user-agent'))
  return ok(res, { user: session.user, session })
})

router.post('/verify', tight, async (req, res) => {
  const userId = await auth.consumeVerificationToken(req.body?.token)
  if (!userId) return no(res, 400, 'That confirmation link has expired — ask for a new one')
  const user = await auth.findUserById(userId)
  if (!user) return no(res, 400, 'That account no longer exists')
  if (await mustSignIn(user)) return no(res, 403, 'Sign in to the back office with your password and the secret code')
  // Confirmed, so sign them in — they have just proved the address is theirs.
  const session = await auth.createSession(user, req.get('user-agent'))
  return ok(res, { user: session.user, session })
})

// Another copy of the email, for the one that never arrived. Same answer
// whatever the address, for the same reason as signup.
router.post('/resend', tight, async (req, res) => {
  const user = await auth.findUserByEmail(req.body?.email)
  if (user && !auth.isConfirmed(user) && mayMail('code', user.id)) later('confirmation email', () => sendVerification(user, req))
  return ok(res, {})
})

// ── keeping a session alive ─────────────────────────────────────────────────
router.post('/refresh', async (req, res) => {
  const token = req.body?.refresh_token
  if (!token) return no(res, 400, 'No refresh token')
  const session = await auth.refreshSession(token, req.get('user-agent'))
  if (!session) return no(res, 401, 'Session expired')
  return ok(res, { user: session.user, session })
})

router.post('/signout', async (req, res) => {
  const token = req.body?.refresh_token
  if (token) await auth.endSession(token)
  return ok(res, {})
})

router.get('/user', async (req, res) => {
  if (!req.auth.userId) return res.json({ data: { user: null }, error: null })
  const row = await auth.findUserById(req.auth.userId)
  return res.json({ data: { user: auth.publicUser(req.auth.shopOnly ? auth.asShopper(row) : row) }, error: null })
})

// ── forgot password ─────────────────────────────────────────────────────────
router.post('/recover', tight, async (req, res) => {
  const { email, redirectTo } = req.body || {}
  const user = await auth.findUserByEmail(email)

  // Always the same reply, whether or not that address has an account —
  // otherwise this becomes a way to find out who shops here.
  if (user && mayMail('reset', user.id)) later('reset email', async () => {
    const token = await auth.createResetToken(user.id)
    // The address this link points at decides who ends up holding the token,
    // and it arrived in the request — so it is checked against our own origin
    // rather than used as given. Anything else and this endpoint would post a
    // genuine email from us, carrying a working reset token, to a page of the
    // sender's choosing: an attacker needed only the victim's address.
    const base = safeReturnTo(redirectTo)
    const link = `${base}${base.includes('?') ? '&' : '?'}reset_token=${encodeURIComponent(token)}`
    await sendEmail({
      to: user.email,
      subject: "Reset your Brick's & Joy password",
      text: `Someone asked to reset the password for this account.\n\nOpen this link to choose a new one:\n${link}\n\nThe link works for ${auth.RESET_TTL_MINUTES} minutes. If this wasn't you, nothing has changed — you can ignore this email.`,
      html: light.page({
        title: 'Choose a new password.', face: 'wink',
        preheader: `The link works for ${auth.RESET_TTL_MINUTES} minutes.`,
        body: light.para('Someone asked to reset the password for your account. Press the button to choose a new one.')
          + light.button(link, 'Choose a new password')
          + light.para(`The button works for ${auth.RESET_TTL_MINUTES} minutes. If this wasn't you, nothing has changed and you can ignore this email.`, { small: true }),
        biz: await business(),
      }),
    })
  })
  return ok(res, {})
})

router.post('/reset', tight, async (req, res) => {
  const { token, password } = req.body || {}
  // Check the new password first, so a too-short one doesn't use up the link
  if (!password || password.length < 8) return no(res, 400, 'Password must be at least 8 characters')
  const userId = await auth.consumeResetToken(token)
  if (!userId) return no(res, 400, 'That reset link has expired — ask for a new one')
  try {
    await auth.setPassword(userId, password)
  } catch (e) {
    return no(res, 400, e.message)
  }
  // Opening a link sent to an address proves the address, whichever link it was.
  // Somebody who signed up, lost the confirmation email and reset their password
  // instead has proved exactly what the confirmation was asking for, and should
  // not then be told to go and find that first email.
  await db.query('update app_users set confirmed_at = coalesce(confirmed_at, now()) where id = $1', [userId])
  const user = await auth.findUserById(userId)
  if (await mustSignIn(user)) return no(res, 403, 'Your password is changed. Now sign in to the back office with it and the secret code.')
  const session = await auth.createSession(user, req.get('user-agent'))
  return ok(res, { user: session.user, session })
})

// Changing your own password while signed in.
router.post('/password', tight, auth.requireUser, async (req, res) => {
  // It answers with a full session, which a staff login on the shop must not get
  if (req.auth.shopOnly) return no(res, 403, 'Change this password in the back office')
  const { current_password, password } = req.body || {}
  const user = await auth.findUserById(req.auth.userId)
  if (user.password_hash && !(await auth.verifyPassword(user, current_password))) {
    return no(res, 400, 'Current password is wrong')
  }
  try {
    await auth.setPassword(user.id, password)
  } catch (e) {
    return no(res, 400, e.message)
  }
  const session = await auth.createSession(user, req.get('user-agent'))
  return ok(res, { user: session.user, session })
})

// ── Google ──────────────────────────────────────────────────────────────────
// The authorization-code flow, by hand — it is three requests and avoids
// another dependency. `state` is a signed, short-lived value so the callback
// can prove the round trip started here and can carry the page to return to.
const stateSecret = () => process.env.JWT_SECRET

function signState(payload) {
  const body = Buffer.from(JSON.stringify({ ...payload, t: Date.now() })).toString('base64url')
  const mac = crypto.createHmac('sha256', stateSecret()).update(body).digest('base64url')
  return `${body}.${mac}`
}

function readState(state) {
  const [body, mac] = String(state || '').split('.')
  if (!body || !mac) return null
  const expect = crypto.createHmac('sha256', stateSecret()).update(body).digest('base64url')
  const a = Buffer.from(mac), b = Buffer.from(expect)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString())
    if (Date.now() - parsed.t > 10 * 60 * 1000) return null   // ten minutes is plenty
    return parsed
  } catch { return null }
}

const G_COOKIE = 'bnj_g'
const cookieOf = (req, name) => {
  const m = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`))
  return m ? m[1] : ''
}

const googleConfigured = () =>
  Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)

const googleRedirectUri = () =>
  process.env.GOOGLE_REDIRECT_URI || `${(process.env.PUBLIC_API_URL || '').replace(/\/+$/, '')}/auth/google/callback`

router.get('/google', (req, res) => {
  if (!googleConfigured()) return res.status(503).send('Google sign-in is not configured on this server')

  // Only ever bounce back to our own site. The callback appends the access and
  // refresh tokens to this address, so anywhere it can be pointed is somewhere
  // a session can be read out of the address bar. It used to be checked with
  // startsWith, which let through any host merely beginning with ours —
  // bricksandjoy.com.somebodyelse.example, and the same again with an @.
  const safeReturn = safeReturnTo(req.query.redirect_to)

  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  url.searchParams.set('client_id', process.env.GOOGLE_CLIENT_ID)
  url.searchParams.set('redirect_uri', googleRedirectUri())
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', 'openid email profile')
  // The same browser has to come back with it. Without this, somebody could send
  // a half-finished sign-in of their own and have you land in their account.
  const mine = cookieOf(req, G_COOKIE)
  const browser = /^[\w-]{20,60}$/.test(mine) ? mine : crypto.randomBytes(24).toString('base64url')
  res.cookie(G_COOKIE, browser, { httpOnly: true, secure: req.secure, sameSite: 'lax', maxAge: 10 * 60_000, path: '/' })
  url.searchParams.set('state', signState({ returnTo: safeReturn, b: crypto.createHash('sha256').update(browser).digest('base64url') }))
  url.searchParams.set('prompt', 'select_account')
  res.redirect(url.toString())
})

router.get('/google/callback', async (req, res) => {
  const state = readState(req.query.state)
  // Checked again on the way back, not only on the way out. The state is
  // signed and cannot be forged, but one signed in the ten minutes before this
  // check existed would still carry whatever it was given — and this is the
  // request that attaches the tokens.
  const back = safeReturnTo(state?.returnTo)
  const bounce = msg => res.redirect(`${back}${back.includes('?') ? '&' : '?'}auth_error=${encodeURIComponent(msg)}`)

  if (!state) return bounce('That sign-in link expired — try again')
  const browser = cookieOf(req, G_COOKIE)
  if (!browser || crypto.createHash('sha256').update(browser).digest('base64url') !== state.b) return bounce('That sign-in link expired — try again')
  if (!req.query.code) return bounce('Google did not send a code back')

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: String(req.query.code),
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: googleRedirectUri(),
        grant_type: 'authorization_code',
      }),
    })
    const tokens = await tokenRes.json()
    if (!tokenRes.ok) return bounce('Google refused the sign-in')

    const infoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    })
    const info = await infoRes.json()
    if (!info?.email) return bounce('Google did not share an email address')
    // Must be verified, not merely "not stated". The check here was
    // `=== false`, which let a missing field through — and a missing field is
    // exactly what we cannot afford, since the whole of the next step rests on
    // Google having actually confirmed this address belongs to them.
    if (info.email_verified !== true) return bounce('That Google account has an unverified email')

    let user = await auth.findUserByEmail(info.email)

    // An account already here with a password on it is not proof that the
    // person at Google owns it. Anyone can sign up with anyone's address —
    // nothing verifies it — so somebody could register a victim's email today,
    // and the day that victim first clicked "Sign in with Google" they would
    // be handed straight into the waiting account, which its owner can still
    // open with the password they chose. Known as pre-hijacking, and the fix
    // is to refuse the link rather than guess.
    //
    // Accounts made by Google have no password and are matched as before, so
    // the ordinary case is untouched. Someone who really does own both can
    // still get in with their password, or reset it by email.
    // A password account whose address was confirmed belongs to whoever opened
    // the link sent to it, and Google has just told us it belongs to the person
    // signing in. Same address, both proved — same person, so they are linked.
    //
    // An unconfirmed one has proved nothing. That is the account somebody could
    // have registered in a stranger's name and sat waiting on, which is what
    // this refusal is for.
    if (user && user.password_hash && !auth.isConfirmed(user)) {
      return bounce('That email has an account here that was never confirmed — finish that first, or reset its password')
    }

    // The back office is opened with its own password, and the secret code after it
    if (user?.role === 'staff') return bounce('Staff sign in to the back office with their email and password')

    if (!user) {
      user = await auth.createUser({
        email: info.email,
        password: null,
        fullName: info.name || null,
        role: 'customer',
        provider: 'google',
        metadata: { full_name: info.name, avatar_url: info.picture, provider: 'google' },
        confirmed: true,        // Google told us it verified this address
      })
    }

    const session = await auth.createSession(user, req.get('user-agent'))
    // Handed over in the fragment, so the tokens never reach a server log or a
    // Referer header. The shop picks them up and clears the address bar.
    const frag = new URLSearchParams({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_at: String(session.expires_at),
    })
    return res.redirect(`${back}#${frag.toString()}`)
  } catch (e) {
    console.error('[auth] google callback failed:', e.message)
    return bounce('Google sign-in failed')
  }
})

// ── phone sign-in (an SMS code) ─────────────────────────────────────────────
// A shopper types their mobile number, gets a six-digit code by SMS and is
// signed in — a new account is made the first time. Needs the SMS gateway
// (MESSAGEOWL_* in server/.env); without it the shop does not offer this.
const { sendSms } = require('../lib/sms')
const smsConfigured = () => Boolean(process.env.MESSAGEOWL_URL && process.env.MESSAGEOWL_API_KEY)
const phone7 = raw => {
  let d = String(raw || '').replace(/\D/g, '')
  if (d.length === 10 && d.startsWith('960')) d = d.slice(3)
  return /^[379]\d{6}$/.test(d) ? d : null      // Maldivian mobiles start 7, 9 or 3
}
const codeHash = (p, c) => crypto.createHmac('sha256', process.env.JWT_SECRET || 'x').update(`${p}:${c}`).digest('hex')
const smsLimit = rateLimit({
  windowMs: 60 * 60 * 1000, max: 8, keyGenerator: visitor, standardHeaders: true, legacyHeaders: false,
  message: { data: null, error: { message: 'Too many codes asked for — try again in an hour' } },
})

router.post('/phone/send', smsLimit, async (req, res) => {
  if (!smsConfigured()) return no(res, 503, 'Signing in by phone is not available yet')
  const p = phone7(req.body?.phone)
  if (!p) return no(res, 400, 'Enter a 7-digit Maldivian mobile number')
  const staff = await db.query(`select 1 from app_users where phone = $1 and role = 'staff'`, [p])
  if (staff.rows.length) return no(res, 403, 'Staff sign in to the back office with their email')
  const { rows } = await db.query('select sent_at from phone_codes where phone = $1', [p])
  if (rows[0] && Date.now() - new Date(rows[0].sent_at).getTime() < 60_000) return no(res, 429, 'A code was just sent — wait a minute before asking again')
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
  await db.query(
    `insert into phone_codes (phone, code_hash, tries, expires_at, sent_at) values ($1, $2, 0, now() + interval '10 minutes', now())
     on conflict (phone) do update set code_hash = excluded.code_hash, tries = 0, expires_at = excluded.expires_at, sent_at = now()`,
    [p, codeHash(p, code)])
  const r = await sendSms({ to: p, message: `Bricks & Joy: your sign-in code is ${code}. It works for 10 minutes. Never share it.` })
  if (r.error) { console.error('[auth] sms code failed:', r.error, r.detail); return no(res, 502, 'We could not send the code — please try again') }
  return ok(res, { sent: true })
})

router.post('/phone/verify', tight, async (req, res) => {
  const p = phone7(req.body?.phone)
  const code = String(req.body?.code || '').replace(/\D/g, '')
  if (!p || code.length !== 6) return no(res, 400, 'Enter the 6-digit code')
  const { rows } = await db.query('select * from phone_codes where phone = $1', [p])
  const row = rows[0]
  if (!row || new Date(row.expires_at) < new Date() || row.tries >= 5) return no(res, 400, 'That code has expired — ask for a new one')
  if (!crypto.timingSafeEqual(Buffer.from(row.code_hash), Buffer.from(codeHash(p, code)))) {
    await db.query('update phone_codes set tries = tries + 1 where phone = $1', [p])
    return no(res, 400, 'That code is not right')
  }
  await db.query('delete from phone_codes where phone = $1', [p])
  let user = (await db.query('select * from app_users where phone = $1', [p])).rows[0]
  if (user && user.role === 'staff') return no(res, 403, 'Staff sign in to the back office with their email')
  if (!user) {
    const name = String(req.body?.name || '').trim().slice(0, 120) || null
    user = (await db.query(
      `insert into app_users (email, role, full_name, provider, metadata, confirmed_at, phone)
       values ($1, 'customer', $2, 'phone', $3, now(), $4) returning *`,
      [`${p}@phone.bricksandjoy.com`, name, JSON.stringify({ full_name: name, phone: p }), p])).rows[0]
  }
  const session = await auth.createSession(user, req.get('user-agent'))
  return ok(res, { user: session.user, session })
})

// Tells the shop which ways to sign in it may offer.
router.get('/providers', (_req, res) => {
  res.json({ data: { password: true, google: googleConfigured(), phone: smsConfigured() }, error: null })
})

module.exports = router
