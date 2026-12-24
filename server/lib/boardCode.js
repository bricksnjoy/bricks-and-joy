// The secret code the back office asks for after the password.
//
// The Admin login chooses it (Security page) and tells the people who should
// have it. Knowing somebody's password is then not enough to get in. It is kept
// as a hash, so it cannot be looked up, only changed; if everybody is signed out
// and it is lost, server/scripts/clear-board-code.js turns it off.

const bcrypt = require('bcryptjs')
const db = require('../db')

const row = async () => (await db.query('select hash, set_at from board_code where id = 1')).rows[0] || null
const clean = v => (typeof v === 'string' ? v.trim() : '')

// true when no code is in use, or this is it
async function right(code) {
  const r = await row()
  return !r || bcrypt.compare(clean(code), r.hash)
}

async function set(code, by) {
  const c = clean(code)
  if (c.length < 6) throw new Error('Use at least 6 letters or numbers for the code')
  if (Buffer.byteLength(c) > 72) throw new Error('That code is too long')
  if (new Set(c).size < 4 || /^(?:0?123456789?0?|abcdefgh\w*|password\d*|bricks\s?(?:&|and|n)?\s?joy\d*)$/i.test(c)) throw new Error('That code is too easy to guess')
  await db.query(`insert into board_code (id, hash, set_by) values (1, $1, $2)
                  on conflict (id) do update set hash = excluded.hash, set_by = excluded.set_by, set_at = now()`, [await bcrypt.hash(c, 12), by])
}
const off = () => db.query('delete from board_code')

module.exports = { row, right, set, off, clean }
