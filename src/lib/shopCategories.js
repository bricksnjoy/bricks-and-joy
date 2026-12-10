// The shop's own collections — how a shopper thinks about the range, not how
// the supplier files it — and a first guess at which one each product belongs
// in. The guess only reads the name, the piece count and the price, so the
// owner checks it (Inventory → Sort into categories) before anything changes.

export const SHOP_CATEGORIES = ['F1 Cars', 'Big Cars', 'Medium Cars', 'Small Cars', 'Flower Bouquets', 'Flowers']

// The order the collections are shown in on the shop; anything else follows A–Z.
export const categoryRank = c => {
  const i = SHOP_CATEGORIES.findIndex(x => x.toLowerCase() === String(c || '').trim().toLowerCase())
  return i < 0 ? SHOP_CATEGORIES.length : i
}

const F1 = /\b(f1|formula\s*1|formula one|grand prix|mcl\d+|sf-?\d+|rb\d+|w1[0-9]|amr\d+|vcarb|kick sauber|haas|williams racing|alpine a\d+|red bull racing|oracle red bull)\b/i
const BOUQUET = /\b(bouquet|bunch|arrangement|posy|wreath)\b/i
const FLOWER = /\b(flower|flowers|rose|roses|tulip|tulips|sunflower|sunflowers|orchid|orchids|hibiscus|magnolia|lotus|lily|lilies|daisy|daisies|peony|peonies|carnation|lavender|poinsettia|cherry blossom|blossom|bonsai|succulent|plant|plants|cactus|bird of paradise|love ?birds?|botanical|wildflower|wildflowers|dried flower|chrysanthemum|plum|tree)\b/i
const CAR = /\b(car|cars|racer|race car|supercar|hypercar|roadster|coupe|truck|jeep|van|bus|porsche|lamborghini|ferrari|bugatti|mclaren|mercedes|amg|bmw|audi|aston martin|bentley|rolls|koenigsegg|pagani|ford|mustang|shelby|cobra|chevrolet|corvette|camaro|dodge|toyota|nissan|gt-?r|honda|mazda|subaru|lotus|jaguar|land rover|defender|volkswagen|vw|beetle|mini cooper|fiat|alfa romeo|maserati|tesla|batmobile|vehicle|gt3|rally|monster truck|delorean)\b/i

const n = v => { const x = parseFloat(v); return isNaN(x) ? 0 : x }

/**
 * Which shop collection a product most likely belongs in, or null if the name
 * gives nothing to go on (it then keeps its category).
 * Cars are sized by piece count when it's known — over 1,500 is big, 500 to
 * 1,500 medium, under 500 small — and otherwise by price.
 */
export function suggestCategory(p) {
  const name = `${p?.name || ''} ${p?.tags || ''}`
  if (F1.test(name)) return 'F1 Cars'
  if (BOUQUET.test(name)) return 'Flower Bouquets'
  // "Lotus" is a flower and a car maker: the car words win when both are there
  if (CAR.test(name) && !(FLOWER.test(name) && !/\b(car|racer|coupe|gt|evora|elise|exige|emira)\b/i.test(name))) {
    const pcs = n(p?.pieces)
    if (pcs > 0) return pcs >= 1500 ? 'Big Cars' : pcs >= 500 ? 'Medium Cars' : 'Small Cars'
    const price = n(p?.sell_price)
    if (price > 0) return price >= 1500 ? 'Big Cars' : price >= 700 ? 'Medium Cars' : 'Small Cars'
    return 'Medium Cars'
  }
  if (FLOWER.test(name)) return 'Flowers'
  return null
}
