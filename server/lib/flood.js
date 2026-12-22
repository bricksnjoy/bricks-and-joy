// Keeping one busy (or hostile) computer from taking the shop down.
//
// Everything here runs before a request's body is read, before anybody is
// looked up and before the database is touched, so turning a request away costs
// next to nothing. The limits in the routes (checkout, sign-in, coupons…) are
// far lower and still apply; these are the walls around all of them.
//
// What this cannot stop is a flood from thousands of computers at once: that
// has to be stopped before it reaches this server, by something like Cloudflare.

const net = require('net')
const rateLimit = require('express-rate-limit')

// One visitor. An IPv6 customer is handed a whole block of addresses and could
// use a new one for every request, so the block (/64) is what gets counted.
function visitor(req) {
  const ip = String(req.ip || '').replace(/^::ffff:(?=\d+\.)/i, '')
  if (!net.isIPv6(ip)) return ip || 'unknown'
  const [head, tail] = ip.toLowerCase().split('%')[0].split('::')
  const a = head ? head.split(':') : []
  const b = tail ? tail.split(':') : []
  const all = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b]
  return all.slice(0, 4).join(':') + '::/64'
}

const busy = (res, status, message) => {
  res.set('Retry-After', '10')
  res.status(status).json({ data: null, error: { message } })
}

const limiter = (windowMs, max) => rateLimit({
  windowMs, max, standardHeaders: true, legacyHeaders: false, keyGenerator: visitor,
  handler: (_req, res) => busy(res, 429, 'Too many requests — slow down a moment'),
})

// How many requests may be in progress at once: from one visitor, and in all.
// Slow requests piling up is what actually brings a server down, and counting
// per minute does not see it.
function atOnce({ each, total }) {
  const now = new Map()
  let all = 0
  return (req, res, next) => {
    const who = visitor(req), mine = now.get(who) || 0
    if (mine >= each) return busy(res, 429, 'Too many requests at once — slow down a moment')
    if (all >= total) return busy(res, 503, 'We are very busy — please try again in a moment')
    now.set(who, mine + 1); all++
    let left = false
    const leave = () => {
      if (left) return
      left = true; all--
      const n = now.get(who) - 1
      if (n > 0) now.set(who, n); else now.delete(who)
    }
    res.on('close', leave)
    next()
  }
}

module.exports = { visitor, limiter, atOnce }
