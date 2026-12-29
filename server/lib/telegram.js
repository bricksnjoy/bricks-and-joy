// The shop's Telegram bot: posts new website orders in the owners' group.
//
// The bot's token is the key to it, so it is kept in its own table
// (telegram_bot), which is not in policies.js: no browser, staff included, can
// read it back. It never goes in the code either, which is public.
//
// Anybody can add a bot to a group of their own, and the messages carry
// customers' addresses. So a group only counts once the bot has seen, in that
// group, the one-off code that the back office made (Settings → New Order
// Telegram), or once staff have picked it there from the groups the bot is in.

const crypto = require('crypto')
const net = require('net')
const db = require('../db')

const TOKEN = /^\d{5,20}:[A-Za-z0-9_-]{30,100}$/

// Node gives each of a site's addresses a quarter of a second to answer before
// it gives up on it. Telegram is far from here and can need longer than that.
net.setDefaultAutoSelectFamilyAttemptTimeout?.(3000)

// Failures before anything was sent, so trying again cannot post twice
const NEVER_SENT = new Set(['ETIMEDOUT', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'EAI_AGAIN', 'ENOTFOUND', 'UND_ERR_CONNECT_TIMEOUT'])

// A picture goes up as a file, the rest as fields beside it
function form(body) {
  const f = new FormData()
  for (const [k, v] of Object.entries(body)) {
    if (v == null) continue
    if (k === 'photo') f.append(k, new Blob([v], { type: 'image/jpeg' }), 'order.jpg')
    else f.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v))
  }
  return f
}

/** One call to Telegram. Never throws; the token never reaches a log. */
async function call(token, method, body = {}, again = true) {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', ...(body.photo ? { body: form(body) } : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(body.photo ? 30_000 : 15_000),
    })
    const r = await res.json().catch(() => ({}))
    if (r.ok) return { ok: true, result: r.result }
    return { ok: false, code: r.error_code || res.status, error: r.description || 'Telegram gave no answer', parameters: r.parameters || {} }
  } catch (e) {
    const why = e.cause?.code || e.cause?.errors?.[0]?.code || ''
    if (again && NEVER_SENT.has(why)) return call(token, method, body, false)
    return { ok: false, code: 0, error: e.name === 'TimeoutError' ? 'Telegram took too long to answer' : `Telegram could not be reached${why ? ` (${why})` : ''}`, parameters: {} }
  }
}

const load = async () => (await db.query('select * from telegram_bot where id = 1')).rows[0] || null

const DEAD = 'Telegram no longer accepts this token, most likely because a new one was made. Paste the newest token from BotFather.'
const plain = r => r.code === 401 || r.code === 404 ? DEAD
  : r.code === 403 || /chat not found/i.test(r.error) ? 'The bot is not allowed to post in the group. Add it to the group again, then send a test message.'
  : r.error

/** What the Settings page may know: everything except the token. `problem` is
 *  asked of Telegram there and then, so a dead token shows without a test. */
async function status() {
  const b = await load()
  if (!b) return { connected: false }
  const me = await call(b.token, 'getMe')
  const chat = me.ok && b.chat_id ? await inGroup(b, 'getChat') : me
  return {
    connected: true, username: b.username, group: b.chat_id ? b.chat_title || 'your group' : null, code: b.chat_id ? null : b.link_code,
    topics: !!(b.chat_id && chat.result?.is_forum), topic: b.topic_id ? b.topic_name : null,
    problem: chat.ok ? null : plain(chat), badToken: !chat.ok && plain(chat) === DEAD,
  }
}

/** A call about the shop's group. Telegram gives a group a new id when it grows
 *  into a "supergroup", as switching on Topics can do: then the new one is kept. */
async function inGroup(b, method, body = {}) {
  const r = await call(b.token, method, { ...body, chat_id: b.chat_id })
  const moved = r.parameters?.migrate_to_chat_id
  if (r.ok || !moved) return r
  await db.query('update telegram_bot set chat_id = $1 where id = 1 and chat_id = $2', [String(moved), b.chat_id])
  b.chat_id = String(moved)
  return call(b.token, method, { ...body, chat_id: b.chat_id })
}

const newCode = () => crypto.randomBytes(12).toString('hex')

async function connect(token) {
  const t = String(token || '').trim()
  if (!TOKEN.test(t)) return { ok: false, error: 'That does not look like a bot token. Copy the whole line that BotFather gave you.' }
  const me = await call(t, 'getMe')
  if (!me.ok) return { ok: false, error: me.code === 401 || me.code === 404 ? 'Telegram does not know this token. Copy it again from BotFather.' : me.error }
  // getUpdates is refused while a webhook is set, as it may be on a bot used elsewhere
  await call(t, 'deleteWebhook')
  // Ask for the "added to a group" notes from now on, or Telegram may not keep them
  await updates(t)
  // A new token for the same bot (the number in front stays) keeps its group
  await db.query(
    `insert into telegram_bot as b (id, token, username, link_code) values (1, $1, $2, $3)
     on conflict (id) do update set token = excluded.token, username = excluded.username, link_code = excluded.link_code,
       chat_id = case when split_part(b.token, ':', 1) = split_part(excluded.token, ':', 1) then b.chat_id end,
       chat_title = case when split_part(b.token, ':', 1) = split_part(excluded.token, ':', 1) then b.chat_title end,
       topic_id = case when split_part(b.token, ':', 1) = split_part(excluded.token, ':', 1) then b.topic_id end,
       topic_name = case when split_part(b.token, ':', 1) = split_part(excluded.token, ':', 1) then b.topic_name end,
       updated_at = now()`,
    [t, me.result.username, newCode()])
  return { ok: true }
}

/** What the bot has seen in the last day. Telegram keeps it until it is told
 *  otherwise, so only a full page is let go, to reach what comes after it. */
async function updates(token) {
  const all = []
  let offset
  for (let page = 0; page < 20; page++) {
    const r = await call(token, 'getUpdates', { offset, limit: 100, timeout: 0, allowed_updates: ['message', 'my_chat_member'] })
    if (!r.ok) return r
    all.push(...r.result)
    if (r.result.length < 100) break
    offset = r.result[99].update_id + 1
  }
  return { ok: true, result: all }
}

/** The groups the bot is in, as far as it has seen: newest first. */
function groupsIn(list) {
  const found = new Map()
  for (const u of list) {
    const m = u.my_chat_member || u.message
    if (!m || !/group$|^channel$/.test(m.chat?.type || '')) continue
    const id = String(m.chat.id)
    found.delete(id)
    if (u.message?.migrate_to_chat_id) continue      // it has a new id now
    if (u.my_chat_member && !['member', 'administrator', 'restricted'].includes(m.new_chat_member?.status)) continue
    found.set(id, { id, title: m.chat.title || 'Unnamed group', by: [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ') })
  }
  return [...found.values()].reverse().slice(0, 10)
}

const link = (b, id, title) => db.query(
  'update telegram_bot set chat_id = $1, chat_title = $2, topic_id = null, topic_name = null, updated_at = now() where id = 1 and link_code = $3', [id, title || null, b.link_code])

/** Look for the group where the code was posted. Without one, say which groups
 *  the bot is in, for staff to pick from; `pick` is the one they chose. */
async function findGroup(pick) {
  const b = await load()
  if (!b) return { ok: false, error: 'Connect the bot first' }
  if (b.chat_id) return { ok: true }
  const r = await updates(b.token)
  if (!r.ok) return { ok: false, error: plain(r) }
  const groups = groupsIn(r.result)
  const hit = pick ? groups.find(g => g.id === String(pick))
    : r.result.find(u => /group$/.test(u.message?.chat?.type || '') && String(u.message.text || '').split(/\s+/).includes(b.link_code))?.message.chat
  if (hit) { await link(b, String(hit.id), hit.title); return { ok: true } }
  if (groups.length) return { ok: true, extra: { groups } }
  return { ok: false, error: `Telegram has not told us about any group yet. Send the /start@${b.username} line below in the group, then press "I've added it" again.` }
}

/** The topics of the group, as far as the bot has seen: it is told when one is
 *  made or renamed, and sees the topic of a line sent to it. */
function topicsIn(list, chatId) {
  const found = new Map()
  for (const { message: m } of list) {
    if (!m?.message_thread_id || String(m.chat?.id) !== chatId) continue
    if (!m.is_topic_message && !m.forum_topic_created) continue     // a thread of replies, not a topic
    const name = (m.forum_topic_created || m.forum_topic_edited || {}).name || m.reply_to_message?.forum_topic_created?.name
    const id = m.message_thread_id
    // The name in a reply is the first one the topic had
    if (m.forum_topic_created || m.forum_topic_edited?.name || !found.has(id)) found.set(id, { id, name: name || found.get(id)?.name || `Topic ${id}` })
  }
  return [...found.values()].reverse().slice(0, 20)
}

/** List the topics to pick from, or post in the one picked (0 is General). */
async function chooseTopic(pick) {
  const b = await load()
  if (!b?.chat_id) return { ok: false, error: 'Connect the bot to your group first' }
  if (pick !== 0) {
    await inGroup(b, 'getChat')         // the topics are filed under the id the group has now
    const r = await updates(b.token)
    if (!r.ok) return { ok: false, error: plain(r) }
    const topics = topicsIn(r.result, b.chat_id)
    const hit = pick && topics.find(t => t.id === pick)
    if (!hit) return { ok: true, extra: { choose: topics } }
    await db.query('update telegram_bot set topic_id = $1, topic_name = $2, updated_at = now() where id = 1 and chat_id = $3', [hit.id, hit.name, b.chat_id])
  } else await db.query('update telegram_bot set topic_id = null, topic_name = null, updated_at = now() where id = 1')
  return { ok: true }
}

async function disconnect() {
  await db.query('delete from telegram_bot where id = 1')
  return { ok: true }
}

const unreadable = r => !r.ok && r.code === 400 && /entit|parse|utf-?8|too long/i.test(r.error)
const bare = html => html.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .toWellFormed()
const cut = (s, most) => s.slice(0, most).toWellFormed()

// Telegram takes 1,024 characters under a picture. The status lines grow as an
// order moves on, so a message starts well below that.
const UNDER_PICTURE = 1024
const ROOM = 800

/** Post in the group, in its topic if one is chosen. `skipped` when no group is
 *  set up, `general` when the topic is gone or closed and it went there instead.
 *  With `photo` (a JPEG) the text goes under the picture; a text too long for
 *  that follows it as its own message. `picture` says which it was. */
async function post(html, photo) {
  if (photo) {
    const fits = bare(html).length <= ROOM
    const r = await deliver(fits ? html : null, photo)
    // Away or busy: the whole thing is tried again later. Anything else is about
    // the picture (the group may not allow them), and the order matters more.
    if (fits && (r.ok || r.skipped || [0, 401, 403, 404, 429].includes(r.code) || r.code >= 500)) return { ...r, picture: true }
    if (!r.ok) console.warn('[telegram] order picture not posted:', r.error)
  }
  return deliver(html)
}

async function deliver(html, photo) {
  const b = await load()
  if (!b?.chat_id) return { ok: false, skipped: true, error: 'No group is connected yet' }
  let look = photo ? { photo, ...(html ? { caption: html, parse_mode: 'HTML' } : {}) } : { text: html, parse_mode: 'HTML', link_preview_options: { is_disabled: true } }
  const send = topic => inGroup(b, photo ? 'sendPhoto' : 'sendMessage', { ...look, ...(topic ? { message_thread_id: topic } : {}) })
  let r = await send(b.topic_id)
  if (!r.ok && r.code === 429) {
    await new Promise(done => setTimeout(done, Math.min(Number(r.parameters.retry_after) || 5, 60) * 1000))
    r = await send(b.topic_id)
  }
  // Nor because of something a customer typed: then it goes without the bold
  let refused = null
  if (html && unreadable(r)) {
    refused = r.error
    look = photo ? { photo, caption: cut(bare(html), UNDER_PICTURE) } : { text: cut(bare(html), 4000), link_preview_options: { is_disabled: true } }
    r = await send(b.topic_id)
  }
  // An order must never go missing because somebody deleted a topic
  let general = false
  if (!r.ok && b.topic_id && /thread not found|topic/i.test(r.error)) {
    r = await send(null)
    general = r.ok
  }
  return r.ok ? { ok: true, general, refused, chatId: b.chat_id, messageId: r.result.message_id } : { ok: false, code: r.code, error: plain(r) }
}

/** Change a message the bot posted. Nobody is notified of an edit. */
async function edit(chatId, messageId, html, picture) {
  const b = await load()
  if (!b) return { ok: false, skipped: true }
  const change = (text, how) => call(b.token, picture ? 'editMessageCaption' : 'editMessageText', {
    chat_id: chatId, message_id: messageId, ...how, ...(picture ? { caption: text } : { text, link_preview_options: { is_disabled: true } }),
  })
  let r = await change(html, { parse_mode: 'HTML' })
  if (unreadable(r)) r = await change(cut(bare(html), picture ? UNDER_PICTURE : 4000))
  if (r.ok || /not modified/i.test(r.error)) return { ok: true }
  return { ok: false, code: r.code, error: r.error, retryAfter: Number(r.parameters.retry_after) || 0 }
}

module.exports = { status, connect, findGroup, chooseTopic, disconnect, post, edit }
