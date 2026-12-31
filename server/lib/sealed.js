// Passwords that have to be read again later, kept encrypted (AES-256-GCM).
//
// The key comes from JWT_SECRET, which lives in server/.env and not in the
// database, so a stolen copy of the database does not give the passwords away.
// Each use (`purpose`) gets a key of its own, and the row's id is bound in, so
// one sealed password cannot be moved onto another row.

const crypto = require('crypto')

module.exports = purpose => {
  const KEY = Buffer.from(crypto.hkdfSync('sha256', process.env.JWT_SECRET, 'bricksandjoy', purpose, 32))
  return {
    seal(id, password) {
      const iv = crypto.randomBytes(12)
      const c = crypto.createCipheriv('aes-256-gcm', KEY, iv).setAAD(Buffer.from(id))
      const body = Buffer.concat([c.update(password, 'utf8'), c.final()])
      return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64')
    },
    open(id, sealed) {
      try {
        const b = Buffer.from(sealed, 'base64')
        const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12)).setAAD(Buffer.from(id)).setAuthTag(b.subarray(12, 28))
        return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
      } catch { return null }     // JWT_SECRET has changed since: type a new password
    },
  }
}
