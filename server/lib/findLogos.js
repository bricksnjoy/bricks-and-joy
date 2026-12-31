// Logos for a piece of software, looked up by its name.
//
// Two public places, neither needing a key: the App Store's search, which has a
// clean square icon for most software, and Google's website icons, for the ones
// that are only a website. Only the name is sent. The pictures are fetched here
// and handed over as data, so the browser never talks to anybody else and the
// one picked is stored with our own pictures.

const { sniff } = require('./filetype')

const MAX = 1024 * 1024
const get = (url, redirect) => fetch(url, { redirect, signal: AbortSignal.timeout(7000), headers: { accept: '*/*' } })

async function picture(url, redirect = 'error') {
  const res = await get(url, redirect)
  if (!res.ok || Number(res.headers.get('content-length')) > MAX) return null
  const buf = Buffer.from(await res.arrayBuffer())
  const type = buf.length <= MAX ? sniff(buf) : null
  return type?.startsWith('image/') ? `data:${type};base64,${buf.toString('base64')}` : null
}

async function apps(name) {
  const res = await get(`https://itunes.apple.com/search?${new URLSearchParams({ term: name, entity: 'software', country: 'us', limit: '5' })}`, 'error')
  if (!res.ok) throw new Error(`App Store answered ${res.status}`)
  const { results } = await res.json()
  return Promise.all((results || []).map(async r => {
    const u = new URL(r.artworkUrl100)
    if (u.protocol !== 'https:' || !u.hostname.endsWith('.mzstatic.com')) return null
    u.pathname = u.pathname.replace(/\/100x100bb\./, '/256x256bb.')
    const image = await picture(u).catch(() => null)
    return image && { label: String(r.trackName).slice(0, 80), image }
  }))
}

// "canva.com" is a website already; "Canva Pro" is tried as canvapro.com and canva.com
function sites(name) {
  if (/^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(name)) return [name.replace(/^https?:\/\//i, '').split('/')[0].toLowerCase()]
  const words = name.toLowerCase().split(/\s+/).map(w => w.replace(/[^a-z0-9]/g, '')).filter(Boolean)
  return [...new Set([words.join(''), words[0]])].filter(w => w?.length > 1).map(w => `${w}.com`)
}
async function website(site) {
  const image = await picture(`https://www.google.com/s2/favicons?${new URLSearchParams({ domain: site, sz: '128' })}`, 'follow')
  return image && { label: site, image }
}

module.exports = async function findLogos(name) {
  const got = await Promise.allSettled([...sites(name).map(website), apps(name)])
  const failed = got.filter(r => r.status === 'rejected')
  for (const r of failed) console.error('[logos]', r.reason?.cause?.code || r.reason?.message)
  const found = got.flatMap(r => r.value || []).filter(Boolean)
  // Nothing to show because a place did not answer is not the same as no logo
  if (!found.length && failed.length) throw new Error('unreachable')
  return found.filter((l, i) => found.findIndex(x => x.image === l.image) === i)
}
