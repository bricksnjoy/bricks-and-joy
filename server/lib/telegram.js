// The shop's Telegram bot: posts new website orders in the owners' group.
//
// The bot's token is the key to it, so it is kept in its own table
// (telegram_bot), which is not in policies.js: no browser, staff included, can
// read it back. It never goes in the code either, which is public.
//
// Anybody can add a bot to a group of their own, and the messages carry
// customers' addresses. So a group only counts once the bot has seen, in that
// group, the one-off code that the back office made (Settings → New Order
// Telegram).

const crypto = require('crypto')
const db = require('../db')

const TOKEN = /^\d{5,20}:[A-Za-z0-9_-]{30,100}$/

/** One call to Telegram. Never throws; the token never reaches a log. */
async function call(token, method, body = {}) {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
    })
    const r = await res.json().catch(() => ({}))
    if (r.ok) return { ok: true, result: r.result }
    return { ok: false, code: r.error_code || res.status, error: r.description || 'Telegram gave no answer', parameters: r.parameters || {} }
  } catch (e) {
    return { ok: false, code: 0, error: e.name === 'TimeoutError' ? 'Telegram took too long to answer' : 'Telegram could not be reached', parameters: {} }
  }
}

const load = async () => (await db.query('select * from telegram_bot where id = 1')).rows[0] || null

/** What the Settings page may know: everything except the token. */
async function status() {
  const b = await load()
  if (!b) return { connected: false }
  return { connected: true, username: b.username, group: b.chat_id ? b.chat_title || 'your group' : null, code: b.chat_id ? null : b.link_code }
}

const newCode = () => crypto.randomBytes(12).toString('hex')

async function connect(token) {
  const t = String(token || '').trim()
  if (!TOKEN.test(t)) return { ok: false, error: 'That does not look like a bot token. Copy the whole line that BotFather gave you.' }
  const me = await call(t, 'getMe')
  if (!me.ok) return { ok: false, error: me.code === 401 || me.code === 404 ? 'Telegram does not know this token. Copy it again from BotFather.' : me.error }
  // getUpdates is refused while a webhook is set, as it may be on a bot used elsewhere
  await call(t, 'deleteWebhook')
  await db.query(
    `insert into telegram_bot (id, token, username, link_code) values (1, $1, $2, $3)
     on conflict (id) do update set token = excluded.token, username = excluded.username,
       link_code = excluded.link_code, chat_id = null, chat_title = null, updated_at = now()`,
    [t, me.result.username, newCode()])
  return { ok: true }
}

/** Look for the group where the code was posted. */
async function findGroup() {
  const b = await load()
  if (!b) return { ok: false, error: 'Connect the bot first' }
  if (b.chat_id) return { ok: true }
  let offset, chat = null
  for (let page = 0; page < 20 && !chat; page++) {
    const r = await call(b.token, 'getUpdates', { offset, limit: 100, timeout: 0, allowed_updates: ['message'] })
    if (!r.ok) return { ok: false, error: r.error }
    if (!r.result.length) break
    const hit = r.result.find(u => /group$/.test(u.message?.chat?.type || '') && String(u.message.text || '').split(/\s+/).includes(b.link_code))
    chat = hit?.message.chat
    offset = r.result[r.result.length - 1].update_id + 1
  }
  if (!chat) return { ok: false, error: 'The bot is not in your group yet. Add it with the button, then try again.' }
  await db.query('update telegram_bot set chat_id = $1, chat_title = $2, updated_at = now() where id = 1 and link_code = $3', [String(chat.id), chat.title || null, b.link_code])
  return { ok: true }
}

async function disconnect() {
  await db.query('delete from telegram_bot where id = 1')
  return { ok: true }
}

/** Post in the group. `skipped` when no group is set up. */
async function post(html) {
  const b = await load()
  if (!b?.chat_id) return { ok: false, skipped: true, error: 'No group is connected yet' }
  const send = chatId => call(b.token, 'sendMessage', { chat_id: chatId, text: html, parse_mode: 'HTML', link_preview_options: { is_disabled: true } })
  let r = await send(b.chat_id)
  // Telegram gives a group a new id when it grows into a "supergroup"
  const moved = r.parameters?.migrate_to_chat_id
  if (!r.ok && moved) {
    await db.query('update telegram_bot set chat_id = $1 where id = 1 and chat_id = $2', [String(moved), b.chat_id])
    r = await send(String(moved))
  } else if (!r.ok && r.code === 429) {
    await new Promise(done => setTimeout(done, Math.min(Number(r.parameters.retry_after) || 5, 60) * 1000))
    r = await send(b.chat_id)
  }
  return r.ok ? { ok: true } : { ok: false, code: r.code, error: r.error }
}

module.exports = { status, connect, findGroup, disconnect, post }
