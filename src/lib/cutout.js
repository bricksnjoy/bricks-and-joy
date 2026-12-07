// Turn a car photo into a cutout for the homepage hero.
//
// A picture that already has a transparent background is only trimmed to the
// car. One shot on a plain studio background (white, or any flat colour the
// four corners agree on) has that background flooded away from the edges, so
// the car's own white bits — headlights, logos — survive. A photo taken in a
// real place can't be cut this way; the editor says so and asks for a cutout.
//
// Returns { blob, cut } — cut is false when nothing could be removed.

const load = file => new Promise((res, rej) => {
  const url = URL.createObjectURL(file)
  const img = new Image()
  img.onload = () => { URL.revokeObjectURL(url); res(img) }
  img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Could not open that picture')) }
  img.src = url
})

export async function makeCutout(file, { maxW = 1400, tolerance = 34 } = {}) {
  const img = await load(file)
  const scale = Math.min(1, 2000 / Math.max(img.width, img.height))
  const w = Math.round(img.width * scale), h = Math.round(img.height * scale)
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const g = c.getContext('2d', { willReadFrequently: true })
  g.drawImage(img, 0, 0, w, h)
  const d = g.getImageData(0, 0, w, h); const px = d.data
  const at = (x, y) => (y * w + x) * 4

  const corners = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].map(([x, y]) => px.slice(at(x, y), at(x, y) + 4))
  const transparent = corners.every(k => k[3] < 20)
  let cut = transparent
  if (!transparent) {
    const avg = [0, 1, 2].map(i => corners.reduce((s, k) => s + k[i], 0) / 4)
    const flat = corners.every(k => Math.hypot(k[0] - avg[0], k[1] - avg[1], k[2] - avg[2]) < tolerance)
    if (flat) {
      // Flood from every edge pixel through anything close to the background
      const seen = new Uint8Array(w * h)
      const stack = []
      const near = i => Math.hypot(px[i] - avg[0], px[i + 1] - avg[1], px[i + 2] - avg[2]) < tolerance
      for (let x = 0; x < w; x++) { stack.push(x, 0, x, h - 1) }
      for (let y = 0; y < h; y++) { stack.push(0, y, w - 1, y) }
      while (stack.length) {
        const y = stack.pop(), x = stack.pop()
        if (x < 0 || y < 0 || x >= w || y >= h) continue
        const k = y * w + x
        if (seen[k]) continue
        const i = k * 4
        if (!near(i)) continue
        seen[k] = 1; px[i + 3] = 0
        stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1)
      }
      // Soften the edge by a pixel so it doesn't look scissor-cut
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const k = y * w + x
        if (seen[k]) continue
        if (seen[k - 1] || seen[k + 1] || seen[k - w] || seen[k + w]) px[k * 4 + 3] = Math.min(px[k * 4 + 3], 150)
      }
      g.putImageData(d, 0, 0)
      cut = true
    }
  }

  // Trim to the car
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  const a = g.getImageData(0, 0, w, h).data
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (a[(y * w + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  }
  if (x1 < 0) { x0 = 0; y0 = 0; x1 = w - 1; y1 = h - 1 }
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1
  const outW = Math.min(maxW, cw), outH = Math.round(ch * outW / cw)
  const o = document.createElement('canvas'); o.width = outW; o.height = outH
  o.getContext('2d').drawImage(c, x0, y0, cw, ch, 0, 0, outW, outH)
  const blob = await new Promise(res => o.toBlob(b => res(b), 'image/webp', 0.88))
    || await new Promise(res => o.toBlob(b => res(b), 'image/png'))
  return { blob, cut }
}
