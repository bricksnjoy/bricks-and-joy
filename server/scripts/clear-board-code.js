// Turns off the back office's secret code, for when it is lost and everybody is
// signed out. Run on the server:  node scripts/clear-board-code.js
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') })
const db = require('../db')
require('../lib/boardCode').off()
  .then(() => { console.log('The secret code is off. Choose a new one on the Security page.'); return db.pool.end() })
  .catch(e => { console.error(e.message); process.exit(1) })
