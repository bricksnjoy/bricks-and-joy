// The shop's own collections and a first guess at which one each product
// belongs in. The categories themselves are whatever the owner keeps on the
// Categories page; each kind of toy below lists the names it may go by there,
// and the guess uses the first one that page actually has. The guess only
// reads the name, the piece count and the price, so the owner checks it
// (Inventory → Sort into categories) before anything changes.

// Kinds of toy, in the order collections are shown on the shop, with the
// names each may go by on the Categories page.
export const KINDS = [
  { kind: 'f1', names: ['F1 Racing', 'F1 Cars', 'F1'] },
  { kind: 'big', names: ['Supercars', 'Big Cars'] },
  { kind: 'medium', names: ['Classic & Sports Cars', 'Medium Cars', 'Sports Cars'] },
  { kind: 'small', names: ['Mini Racers', 'Small Cars'] },
  { kind: 'moto', names: ['Motorbikes', 'Motorbikes & Cycles', 'Cycles', 'Bikes', 'Motorcycles'] },
  { kind: 'truck', names: ['Trucks & Construction', 'Trucks'] },
  { kind: 'air', names: ['Planes & Space', 'Planes', 'Space'] },
  { kind: 'bouquet', names: ['Bouquets', 'Flower Bouquets'] },
  { kind: 'flower', names: ['Botanicals', 'Flowers', 'Plants'] },
  { kind: 'icon', names: ['Icons & Display', 'Icons', 'Display'] },
  { kind: 'building', names: ['Buildings', 'Landmarks'] },
  { kind: 'mini', names: ['Mini Houses & Rooms', 'Mini Houses'] },
  { kind: 'wood', names: ['3D Wooden Puzzles', 'Wooden Puzzles'] },
]
const ALL_NAMES = KINDS.flatMap(k => k.names.map(n => n.toLowerCase()))

// The order the collections are shown in on the shop; anything else follows A–Z.
// The order the owner set on the Categories page (saved with the website
// settings as category_order) comes first; the rest follow in the order above.
export const orderCategories = (names, saved) => {
  const key = s => String(s || '').trim().toLowerCase()
  const pos = new Map((Array.isArray(saved) ? saved : []).map((n, i) => [key(n), i]))
  const at = n => (pos.has(key(n)) ? pos.get(key(n)) : 1e6 + categoryRank(n))
  return [...names].sort((a, b) => at(a) - at(b) || String(a).localeCompare(String(b)))
}

export const categoryRank = c => {
  const i = ALL_NAMES.indexOf(String(c || '').trim().toLowerCase())
  return i < 0 ? ALL_NAMES.length : i
}

const F1 = /\b(f1|formula\s*1|formula one|grand prix|mcl\d+|sf[- ]?\d+|rb\d+|w1[0-9]|amr\d+|vcarb|kick sauber|haas|williams racing|alpine a\d+|red bull racing|oracle red bull)\b/i
const MOTO = /\b(motorbike|motorbikes|motorcycle|motorcycles|bike|bikes|bicycle|cycle|cycles|scooter|vespa|ducati|kawasaki|yamaha|harley|davidson|m ?1000 ?rr|s ?1000 ?rr|r ?1250|panigale|ninja|chopper|dirt bike|moto)\b/i
const BOUQUET = /\b(bouquet|bunch|arrangement|posy|wreath)\b/i
const FLOWER = /\b(flower|flowers|rose|roses|tulip|tulips|sunflower|sunflowers|orchid|orchids|hibiscus|magnolia|lotus|lily|lilies|daisy|daisies|peony|peonies|carnation|lavender|poinsettia|cherry blossom|blossom|bonsai|succulent|plant|plants|cactus|bird of paradise|love ?birds?|botanical|wildflower|wildflowers|chrysanthemum|plum|tree)\b/i
const TRUCK = /\b(truck|lorry|excavator|digger|crane|bulldozer|loader|tractor|dump|fire engine|fire truck|forklift)\b/i
const AIR = /\b(plane|aeroplane|airplane|jet|helicopter|rocket|space|shuttle|satellite|lunar|mars|nasa|artemis|apollo|saturn v)\b/i
const ICON = /\b(trophy|cup|statue|bust|helmet|globe|portrait|mosaic|art|skyline|camera|typewriter|piano|guitar|record player|clock)\b/i
const BUILDING = /\b(house|haunted|castle|tower|temple|palace|mansion|building|cottage|cathedral|church|bridge|street|cafe|café|shop|store|hotel|station|library|museum|theatre|theater|bookshop|book nook)\b/i
const WOOD = /\b(wooden|rokr|3d puzzle|mechanical puzzle|music box)\b/i
const CAR = /\b(car|cars|racer|race car|supercar|hypercar|roadster|coupe|jeep|van|bus|porsche|lamborghini|ferrari|bugatti|chiron|mclaren|mercedes|amg|bmw|audi|aston martin|bentley|rolls|koenigsegg|pagani|ford|mustang|shelby|cobra|chevrolet|corvette|camaro|dodge|toyota|nissan|gt-?r|honda|mazda|subaru|jaguar|land rover|defender|volkswagen|vw|beetle|mini cooper|fiat|alfa romeo|maserati|tesla|batmobile|vehicle|gt3|rally|monster truck|delorean|daytona|sian|sián|rsr|p1)\b/i

const n = v => { const x = parseFloat(v); return isNaN(x) ? 0 : x }

function kindOf(p) {
  const name = `${p?.name || ''} ${p?.tags || ''}`
  if (F1.test(name)) return 'f1'
  if (MOTO.test(name)) return 'moto'
  if (BOUQUET.test(name)) return 'bouquet'
  if (WOOD.test(name)) return 'wood'
  if (CAR.test(name) && !TRUCK.test(name)) {
    const pcs = n(p?.pieces)
    if (pcs > 0) return pcs >= 1500 ? 'big' : pcs >= 500 ? 'medium' : 'small'
    const price = n(p?.sell_price)
    if (price > 0) return price >= 1500 ? 'big' : price >= 700 ? 'medium' : 'small'
    return 'medium'
  }
  if (TRUCK.test(name)) return 'truck'
  if (AIR.test(name)) return 'air'
  if (FLOWER.test(name)) return 'flower'
  if (ICON.test(name)) return 'icon'
  if (BUILDING.test(name)) return 'building'
  return null
}

/**
 * Which of the given categories (the ones on the Categories page) a product
 * most likely belongs in, or null when nothing fits — it then keeps its own.
 * Cars are sized by piece count when it's known — 1,500 or more is big, 500 to
 * 1,499 medium, under 500 small — and otherwise by price.
 */
export function suggestCategory(p, available = []) {
  const kind = kindOf(p)
  if (!kind) return null
  const have = new Map(available.map(c => [String(c).trim().toLowerCase(), c]))
  const k = KINDS.find(x => x.kind === kind)
  for (const nm of k.names) { const hit = have.get(nm.toLowerCase()); if (hit) return hit }
  // A car size with no category of its own: any car category is better than none
  if (['big', 'medium', 'small'].includes(kind)) {
    for (const kk of ['big', 'medium', 'small']) for (const nm of KINDS.find(x => x.kind === kk).names) { const hit = have.get(nm.toLowerCase()); if (hit) return hit }
  }
  return null
}
