// Shop search: a set matches when every word typed is the start of a word in
// its name, collection, brand, description or tags (Inventory), or in its collection's search
// words. Search words are set per collection in the back office (Categories,
// "Order on the website"); a few sensible ones are built in, so "flowers"
// finds Bouquets and Botanicals before anything is set.

// Built-in search words by collection (lower-case name). The back office's own
// words are added to these.
export const DEFAULT_SEARCH_WORDS = {
  bouquets: 'flowers, flower, roses, rose, gift, bouquet, valentine',
  botanicals: 'flowers, flower, plants, plant, bonsai, botanical, tree',
  'f1 racing': 'formula 1, formula one, f1, race car, racing car, grand prix',
  supercars: 'cars, car, sports car, technic',
  'classic cars': 'cars, car, vintage, retro, classic',
  'classic & sports cars': 'cars, car, vintage, retro, classic, sports car',
  'mini racers': 'cars, car, small, speed champions, mini',
  motorbikes: 'bike, bikes, motorcycle, motorbike',
  airplanes: 'plane, planes, aeroplane, aircraft, jet, aviation',
  buildings: 'architecture, city, landmark, house, skyline',
  'icons & display': 'display, decor, gift, icons',
}

// Folds a word to a common form, so "flowers", "Flower" and "flower's" agree
const fold = w => {
  let s = String(w || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '')
  if (s.length > 4 && s.endsWith('ies')) s = s.slice(0, -3) + 'y'
  else if (s.length > 3 && s.endsWith('es') && /(ch|sh|x|ss)es$/.test(s)) s = s.slice(0, -2)
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1)
  return s
}
const words = text => String(text || '').split(/[\s,/&+\-–—()]+/).map(fold).filter(Boolean)

// The search words for one collection: built-in plus the owner's
export function searchWordsFor(category, saved) {
  const key = String(category || '').trim().toLowerCase()
  const own = saved && typeof saved === 'object'
    ? Object.entries(saved).find(([k]) => k.trim().toLowerCase() === key)?.[1]
    : ''
  return `${DEFAULT_SEARCH_WORDS[key] || ''} ${own || ''}`
}

// Returns a test for one search; saved = settings.search_words
export function makeMatcher(query, saved) {
  const want = words(query)
  if (!want.length) return () => true
  const cache = new Map()
  const extra = cat => {
    if (!cache.has(cat)) cache.set(cat, words(searchWordsFor(cat, saved)))
    return cache.get(cat)
  }
  return p => {
    const have = [...words(`${p.name} ${p.category || ''} ${p.brand || ''} ${p.description || ''} ${p.tags || ''}`), ...extra(p.category)]
    return want.every(w => have.some(h => h.startsWith(w)))
  }
}

// Collections whose name or search words match the search
export function matchingCollections(query, names, saved) {
  const want = words(query)
  if (!want.length) return []
  return names.filter(n => {
    const have = [...words(n), ...words(searchWordsFor(n, saved))]
    return want.every(w => have.some(h => h.startsWith(w)))
  })
}

// Price and size bands for the filters
export const PRICE_BANDS = [
  { key: '0-500', label: 'Under MVR 500', min: 0, max: 499.99 },
  { key: '500-1000', label: 'MVR 500 – 1,000', min: 500, max: 1000 },
  { key: '1000-2000', label: 'MVR 1,000 – 2,000', min: 1000.01, max: 2000 },
  { key: '2000-', label: 'Over MVR 2,000', min: 2000.01, max: Infinity },
]
export const PIECE_BANDS = [
  { key: '0-500', label: 'Under 500 pieces', min: 1, max: 499 },
  { key: '500-1000', label: '500 – 1,000 pieces', min: 500, max: 1000 },
  { key: '1000-2000', label: '1,000 – 2,000 pieces', min: 1001, max: 2000 },
  { key: '2000-', label: 'Over 2,000 pieces', min: 2001, max: Infinity },
]
export const inBand = (bands, key, n) => {
  const b = bands.find(x => x.key === key)
  return !b || (Number(n) >= b.min && Number(n) <= b.max)
}
