// Somebody guessing at a back office password: written down where staff see it
// (Back office → Security, and the red alert in the header).
const db = require('../db')

const save = (email, ip, tries) => db.query(
  `insert into login_alerts (email, ip, tries) values ($1, $2, $3)
   on conflict (email, ip) do update set tries = login_alerts.tries + $3, last_seen = now(), acknowledged = false`,
  [email, ip, tries]).catch(e => console.error('[login] could not save the alert:', e.message))

// The same place got the password right within a day of being flagged: either
// the owner remembered it, or the guessing worked. Staff should know which.
const gotIn = (email, ip) => db.query(
  `update login_alerts set got_in = now(), acknowledged = false where email = $1 and ip = $2 and last_seen > now() - interval '1 day'`,
  [email, ip]).catch(e => console.error('[login] could not save the alert:', e.message))

module.exports = { save, gotIn }
