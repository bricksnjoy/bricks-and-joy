// One bad request must never take the shop down.
//
// Express 4 does not look at the promise an async handler returns. If one threw
// outside its own try/catch, Node treated it as an unhandled rejection and ended
// the process: the shop, the till and the back office all went with it, and a
// stranger could do it on purpose with a single malformed request. This sends
// those errors to the ordinary error handler instead, which answers "Something
// went wrong". Loaded first in index.js, before any route is made.
const Layer = require('express/lib/router/layer')

Layer.prototype.handle_request = function handle(req, res, next) {
  const fn = this.handle
  if (fn.length > 3) return next()          // an error handler, not for us
  try {
    const out = fn(req, res, next)
    if (out && typeof out.catch === 'function') out.catch(e => next(e || new Error('Request failed')))
  } catch (e) { next(e) }
}

// And for anything outside a request: write it down, stay up.
process.on('unhandledRejection', e => console.error('[api] unhandled:', e?.stack || e))
