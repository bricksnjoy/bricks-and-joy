import React, { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from 'react'
import * as THREE from 'three'
import { Canvas, useFrame, useThree, useLoader } from '@react-three/fiber'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { ArrowLeft, X, ShoppingBag, ChevronRight, ChevronLeft, Hand } from 'lucide-react'
import { useShop, money, effPrice, onSale, isSoldOut, sizedPhoto } from './core'
import { readyCutout, readyDepth } from './Showcase'
import SIDE_VIEWS from './showroom.json'

// ── The 3D showroom ─────────────────────────────────────────────────────────────
// A living room on a sunny afternoon, seen as if standing in it: drag to look
// round. Ahead, a wall of tall white bookcases with the cars, bikes and planes
// lined up side-on, one to a shelf, the way collectors keep them. To the left,
// oak shelves of flowers in glass vases between stacks of books, by a window
// with the sun coming through. To the right, glass cabinets lit from inside for
// the display sets. Behind, the sofa. Tap a bookcase or cabinet and the camera
// walks up to it, straight on, and a panel lists what is in it; tap a toy and
// the camera moves in close and its card comes up — price, Add to bag, the full
// page. Back steps out again.
//
// Every toy stands at its real size, from the size on its listing (or, when
// that is missing or plainly the box, from its piece count), so a bike is half
// the length of a Formula 1 car. The sofa, chair, plant and vases are real 3D
// models (public/room3d, see CREDITS.txt there); the room and furniture are
// built here. Each toy is its cut-out photo raised into relief from a depth map
// made ahead of time (scripts/make-depth.py); vehicles use their side-on photo
// (scripts/make-showroom-views.py). Light is worked out as in a real room: the
// sun through the window, a ceiling spot on the bookcases casting each toy's
// shadow on its shelf, corners and creases darkened (ambient occlusion). This
// file, three.js and the models load only when the showroom is opened.

const CEIL = 2.75
const EYE = 1.58
const BOARD = 0.018
const WIN = 1.5                                    // the window, on the left wall
const SILL = 0.72, HEAD = 2.32
const LEAN = 0.26                                  // how far above the toys their photos were taken from
const FOV_ROOM = [58, 70]                          // landscape, portrait
const FOV_CLOSE = 50
const BG = '#cfc8bd'

// The three kinds of furniture. Sizes in metres; shelves counted top first.
const UNITS = {
  // a tall white bookcase: a car to a shelf, side-on
  cars: { W: 0.8, D: 0.3, H: 2.3, base: 0.08, top: 0.02, shelves: 7, side: 0.018, per: [1, 2] },
  // oak shelving: flowers in glass vases, books beside them
  flora: { W: 1.0, D: 0.34, H: 2.1, base: 0.09, top: 0.026, shelves: 4, side: 0.024, per: [1, 2, 3] },
  // a glass cabinet, dark frame, a strip of light under each shelf
  glass: { W: 1.0, D: 0.42, H: 2.4, base: 0.1, top: 0.05, shelves: 5, side: 0.03, per: [1, 2, 3] },
}
Object.values(UNITS).forEach(u => { u.inH = u.H - u.base - u.top; u.rowH = u.inH / u.shelves; u.inW = u.W - 2 * u.side })
const shelfY = (u, s) => u.base + (u.shelves - 1 - s) * u.rowH

const FLORA = /bouquet|botanic|flower|plant|succulent|bonsai|orchid|garden/i
const RIDES = /car|racing|racer|f1|formula|motor|bike|plane|air|jet|truck|vehicle|train|boat|ship/i
const kindOf = c => FLORA.test(c) ? 'flora' : RIDES.test(c) ? 'cars' : 'glass'
const BOUQUET = /bouquet/i

// ── How big each toy really is ──────────────────────────────────────────────────
// Its longest side in metres: the size on its listing when that is believable,
// else a guess from its collection and piece count (a model twice the pieces
// is about a quarter longer). A few listings give the box, not the model.
const SIZE_FIX = { '30fffcdc-641e-49d4-8c51-3aa113d72235': 0.14 }   // Polaroid camera: the listing is its box
function listedSize(d) {
  if (!d) return null
  const s = String(d).toLowerCase()
  const unit = /\dmm|\bmm\b/.test(s) ? 0.001 : /\d\s*(in|inch|inches|")\b|\d"/.test(s) ? 0.0254 : 0.01
  const nums = (s.match(/\d+(?:\.\d+)?/g) || []).map(Number).filter(n => n > 0)
  return nums.length ? Math.max(...nums) * unit : null
}
function sizeOf(p) {
  if (SIZE_FIX[p.id]) return SIZE_FIX[p.id]
  const cat = p.category || '', kind = kindOf(cat), n = Number(p.pieces) || 0
  const cube = n ? Math.cbrt(n) : 0
  const guess = /f1|formula/i.test(cat) ? 0.62
    : /mini|speed/i.test(cat) ? 0.18
    : BOUQUET.test(cat) ? 0.38
    : kind === 'flora' ? (cube ? 0.035 * cube : 0.3)
    : kind === 'cars' ? (cube ? 0.038 * cube : 0.5)
    : (cube ? 0.028 * cube : 0.3)
  const listed = listedSize(p.dimensions)
  const s = listed && listed > guess * 0.45 && listed < guess * 2.2 ? listed : guess
  return Math.min(1.1, Math.max(0.1, s))
}

// Collections become furniture: a bookcase, shelving or a cabinet each. Small
// collections of one kind share one; a big one takes two.
function makeCabinets(products) {
  const byCat = new Map()
  products.forEach(p => {
    const c = (p.category || 'More to discover').trim()
    if (!byCat.has(c)) byCat.set(c, [])
    byCat.get(c).push(p)
  })
  const groups = { cars: [], flora: [], glass: [] }
  ;[...byCat.entries()].sort((a, b) => b[1].length - a[1].length).forEach(e => groups[kindOf(e[0])].push(e))
  const cabs = []
  Object.entries(groups).forEach(([kind, cats]) => {
    const own = [], small = []
    cats.forEach(e => (e[1].length >= 3 || cats.length <= 3 ? own : small).push(e))
    if (small.length === 1) own.push(small[0])
    else if (small.length) own.push([small.length === 2 ? small.map(s => s[0]).join(' & ') : 'More to discover', small.flatMap(s => s[1])])
    const u = UNITS[kind], cap = u.shelves * u.per[u.per.length - 1]
    own.forEach(([title, list]) => {
      const sorted = [...list].sort((a, b) => (isSoldOut(a) - isSoldOut(b)) || effPrice(b) - effPrice(a))
      for (let i = 0; i < sorted.length && cabs.length < 18; i += cap) {
        const items = sorted.slice(i, i + cap)
        cabs.push({ title, kind, items, part: i / cap, slots: slotsFor(u, kind, items.length) })
      }
    })
  })
  return cabs
}

// Where each toy stands: the shelves nearest eye height first, top to bottom,
// the rest left for books and boxes
function slotsFor(u, kind, n) {
  const per = u.per.find(k => n <= u.shelves * k) || u.per[u.per.length - 1]
  const rows = Math.ceil(n / per)
  const near = s => Math.abs(shelfY(u, s) + u.rowH / 2 - 1.3)
  const used = [...Array(u.shelves).keys()].sort((a, b) => near(a) - near(b)).slice(0, rows).sort((a, b) => a - b)
  const list = []
  used.forEach((shelf, r) => {
    const inRow = Math.min(per, n - r * per), w = u.inW / per
    for (let c = 0; c < inRow; c++) {
      if (kind === 'flora' && per === 1) list.push({ shelf, x: shelf % 2 ? 0.16 : -0.16, w: u.inW * 0.58 })   // a vase to one side, books on the other
      else list.push({ shelf, x: (c - (inRow - 1) / 2) * w, w })
    }
  })
  return { per, list, empty: [...Array(u.shelves).keys()].filter(s => !used.includes(s)) }
}

// The room: the bookcases along the back wall, the flower shelves on the left
// before the window, the glass cabinets on the right, the sofa behind
function layoutRoom(cabs) {
  const runs = { cars: [], flora: [], glass: [] }
  cabs.forEach((c, i) => runs[c.kind].push(i))
  const len = k => runs[k].length * UNITS[k].W
  const roomW = Math.max(6, len('cars') + 1.8)
  const roomD = Math.max(6.4, len('flora') + WIN + 3.4, len('glass') + 3.2)
  const backZ = -roomD / 2, frontZ = roomD / 2, L = -roomW / 2, R = roomW / 2
  const placed = []
  let x = -len('cars') / 2
  runs.cars.forEach(i => { const u = UNITS.cars; placed[i] = { x: x + u.W / 2, z: backZ + u.D / 2, ry: 0 }; x += u.W })
  // the flowers and the cabinets face each other across the middle of the room
  const lf = len('flora'), lg = len('glass')
  const f0 = Math.max(backZ + 0.3, Math.min(-0.55 - lf / 2, frontZ - 1.0 - WIN - 0.5 - lf))
  const g0 = Math.max(backZ + 0.3, Math.min(-lg / 2, frontZ - 1.5 - lg))
  let z = f0
  runs.flora.forEach(i => { const u = UNITS.flora; placed[i] = { x: L + u.D / 2, z: z + u.W / 2, ry: Math.PI / 2 }; z += u.W })
  const winZ = f0 + lf + 0.5 + WIN / 2
  z = g0
  runs.glass.forEach(i => { const u = UNITS.glass; placed[i] = { x: R - u.D / 2, z: z + u.W / 2, ry: -Math.PI / 2 }; z += u.W })
  placed.forEach((p, i) => { p.u = UNITS[cabs[i].kind]; p.i = i })
  return {
    placed, roomW, roomD, backZ, frontZ, L, R, winZ,
    cars: [-len('cars') / 2, len('cars') / 2], flora: [f0, f0 + lf], glass: [g0, g0 + lg],
    eye: new THREE.Vector3(0, EYE, 0.15),
  }
}

// A point given in a unit's own space (x across, y up, z out of the front), in
// the room's space
function toWorld(cab, x, y, z) {
  const c = Math.cos(cab.ry), s = Math.sin(cab.ry)
  return new THREE.Vector3(cab.x + x * c + z * s, y, cab.z - x * s + z * c)
}
// The way the visitor faces to look at a point from the middle of the room
const yawTo = (room, x, z) => Math.atan2(x - room.eye.x, -(z - room.eye.z))
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a))

// ── Surfaces, painted once on canvases ───────────────────────────────────────────
const made = new Map()
const once = (key, make) => { if (!made.has(key)) made.set(key, make()); return made.get(key) }
// the same "random" every visit, so the room never changes
function seeded(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) }
function paint(w, h, draw, { colour = true, repeat = false } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h
  draw(c.getContext('2d'), w, h)
  const t = new THREE.CanvasTexture(c)
  if (colour) t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping
  return t
}
function blot(g, x, y, r, rgba) {
  const gr = g.createRadialGradient(x, y, 0, x, y, r)
  gr.addColorStop(0, rgba); gr.addColorStop(1, rgba.replace(/[\d.]+\)$/, '0)'))
  g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2)
}

// Light oak, the grain running along a board (or up it)
const oakTex = up => once('oak' + up, () => paint(512, 512, (g, w, h) => {
  const r = seeded(up ? 7 : 5)
  g.fillStyle = '#c99f70'; g.fillRect(0, 0, w, h)
  if (up) { g.translate(w, 0); g.rotate(Math.PI / 2) }
  for (let i = 0; i < 240; i++) {
    const y = r() * h, a = 0.05 + r() * 0.12, amp = 1 + r() * 5, f = 0.003 + r() * 0.008
    g.strokeStyle = r() < 0.55 ? `rgba(122,80,44,${a})` : `rgba(238,210,165,${a})`
    g.lineWidth = 0.5 + r() * 2
    g.beginPath(); for (let x = 0; x <= w; x += 8) g.lineTo(x, y + Math.sin(x * f + i) * amp); g.stroke()
  }
  for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(140,96,55,${r() * 0.14})`; g.fillRect(r() * w, r() * h, 2 + r() * 7, 0.8) }
}, { repeat: true }))

// A ribbed wool rug
const rugTex = () => once('rug', () => paint(512, 512, (g, w, h) => {
  const r = seeded(3)
  g.fillStyle = '#d6cdbf'; g.fillRect(0, 0, w, h)
  for (let x = 0; x < w; x += 8) {
    const gr = g.createLinearGradient(x, 0, x + 8, 0)
    gr.addColorStop(0, 'rgba(90,75,60,.22)'); gr.addColorStop(0.5, 'rgba(255,252,245,.14)'); gr.addColorStop(1, 'rgba(90,75,60,.22)')
    g.fillStyle = gr; g.fillRect(x, 0, 8, h)
  }
  for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '70,60,50' : '255,250,240'},${r() * 0.1})`; g.fillRect(r() * w, r() * h, 1, 2.5) }
}, { repeat: true }))

// Painted plaster: almost smooth, a faint trowelled cloudiness
const plasterTex = () => once('plaster', () => paint(512, 512, (g, w, h) => {
  const r = seeded(17)
  g.fillStyle = '#808080'; g.fillRect(0, 0, w, h)
  for (let i = 0; i < 500; i++) blot(g, r() * w, r() * h, 8 + r() * 50, `rgba(${r() < 0.5 ? '255,255,255' : '0,0,0'},${0.025 + r() * 0.03})`)
}, { colour: false, repeat: true }))

// The rows of little holes up the inside of a bookcase, for the shelf pins
const pinTex = () => once('pins', () => paint(64, 1024, (g, w, h) => {
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h)
  g.fillStyle = 'rgba(70,66,60,.55)'
  for (let y = 10; y < h - 10; y += 14) [0.18, 0.82].forEach(u => { g.beginPath(); g.arc(u * w, y, 1.4, 0, Math.PI * 2); g.fill() })
}))

// Wood floor, from a photograph (public/room3d), its orange taken down to a
// pale oak
function floorMap(rx, ry) {
  const t = new THREE.Texture()
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 8
  t.colorSpace = THREE.SRGBColorSpace
  const im = new Image()
  im.onload = () => {
    const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight
    const g = c.getContext('2d'); g.drawImage(im, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height), px = d.data
    for (let i = 0; i < px.length; i += 4) {
      const l = px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11
      px[i] = l + (px[i] - l) * 0.55 + 6; px[i + 1] = l + (px[i + 1] - l) * 0.55 + 6; px[i + 2] = l + (px[i + 2] - l) * 0.55 + 4
    }
    g.putImageData(d, 0, 0)
    t.image = c; t.needsUpdate = true
  }
  im.src = '/room3d/wood-diffuse.webp'
  return t
}

// The lit inside of a glass cabinet: each shelf's space brightest under its light
const caseTex = shelves => once('case' + shelves, () => paint(128, 1024, (g, w, h) => {
  const r = seeded(29)
  const k = h / shelves
  for (let i = 0; i < shelves; i++) {
    const v = g.createLinearGradient(0, i * k, 0, (i + 1) * k)
    v.addColorStop(0, '#fffaf2'); v.addColorStop(0.35, '#f1e7d9'); v.addColorStop(1, '#c9bba8')
    g.fillStyle = v; g.fillRect(0, i * k, w, k)
  }
  for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(90,70,50,${r() * 0.04})`; g.fillRect(r() * w, 0, 0.6 + r() * 1.5, h) }
  const s = g.createLinearGradient(0, 0, w, 0)
  s.addColorStop(0, 'rgba(70,55,40,.28)'); s.addColorStop(0.16, 'rgba(70,55,40,0)'); s.addColorStop(0.84, 'rgba(70,55,40,0)'); s.addColorStop(1, 'rgba(70,55,40,.28)')
  g.fillStyle = s; g.fillRect(0, 0, w, h)
}))

// Light caught in glass doors
const sheenTex = () => once('sheen', () => paint(256, 512, (g, w, h) => {
  g.save(); g.translate(w / 2, h / 2); g.rotate(-0.5)
  ;[[-90, 70, 0.22], [40, 26, 0.16], [120, 12, 0.12]].forEach(([x, bw, a]) => {
    const gr = g.createLinearGradient(x - bw, 0, x + bw, 0)
    gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, `rgba(255,255,255,${a})`); gr.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = gr; g.fillRect(x - bw, -h, bw * 2, h * 2)
  })
  g.restore()
}))

const softTex = () => once('soft', () => paint(128, 128, (g) => blot(g, 64, 64, 64, 'rgba(255,255,255,1)'), { colour: false }))
const shadowTex = () => once('shadow', () => paint(128, 128, (g) => blot(g, 64, 64, 64, 'rgba(30,22,16,0.78)')))

// What is outside the window: sky, the trees across the way, a bright day
const outsideTex = () => once('outside', () => paint(512, 384, (g, w, h) => {
  const r = seeded(51)
  const v = g.createLinearGradient(0, 0, 0, h)
  v.addColorStop(0, '#a9c8e6'); v.addColorStop(0.5, '#dce9f2'); v.addColorStop(0.62, '#eef3f1'); v.addColorStop(1, '#cfd8c6')
  g.fillStyle = v; g.fillRect(0, 0, w, h)
  for (let i = 0; i < 70; i++) blot(g, r() * w, h * (0.5 + r() * 0.45), 20 + r() * 60, `rgba(${90 + r() * 40 | 0},${120 + r() * 40 | 0},${80 + r() * 30 | 0},${0.25 + r() * 0.3})`)
  for (let i = 0; i < 6; i++) blot(g, r() * w, h * r() * 0.35, 40 + r() * 70, 'rgba(255,255,255,.5)')
}))

// A print over the sofa: warm shapes on cream paper
const artTex = () => once('art', () => paint(600, 420, (g, w, h) => {
  g.fillStyle = '#efe7da'; g.fillRect(0, 0, w, h)
  g.fillStyle = '#c56b46'; g.beginPath(); g.arc(w * 0.38, h * 0.62, h * 0.3, Math.PI, 0); g.lineTo(w * 0.38 + h * 0.3, h * 0.86); g.lineTo(w * 0.38 - h * 0.3, h * 0.86); g.fill()
  g.fillStyle = '#d9a95b'; g.beginPath(); g.arc(w * 0.64, h * 0.36, h * 0.15, 0, Math.PI * 2); g.fill()
  g.fillStyle = '#8f9a86'; g.fillRect(w * 0.58, h * 0.55, w * 0.18, h * 0.31)
  g.strokeStyle = '#2b2522'; g.lineWidth = 3; g.beginPath(); g.moveTo(w * 0.16, h * 0.86); g.bezierCurveTo(w * 0.4, h * 0.3, w * 0.7, h * 0.95, w * 0.86, h * 0.42); g.stroke()
}))

// Shared materials
const mats = () => once('mats', () => ({
  white: new THREE.MeshStandardMaterial({ color: '#f3f2ee', roughness: 0.5 }),
  whiteBack: new THREE.MeshStandardMaterial({ color: '#eeede8', roughness: 0.75 }),
  pins: new THREE.MeshStandardMaterial({ color: '#f3f2ee', map: pinTex(), roughness: 0.5 }),
  oak: new THREE.MeshStandardMaterial({ map: oakTex(false), roughness: 0.58 }),
  oakUp: new THREE.MeshStandardMaterial({ map: oakTex(true), roughness: 0.58 }),
  oakBack: new THREE.MeshStandardMaterial({ map: oakTex(true), color: '#e2d2c0', roughness: 0.7 }),
  graphite: new THREE.MeshStandardMaterial({ color: '#2c2e31', metalness: 0.55, roughness: 0.38 }),
  glass: new THREE.MeshStandardMaterial({ color: '#e4eeea', transparent: true, opacity: 0.07, roughness: 0.02, envMapIntensity: 1.2, depthWrite: false }),
  shelfGlass: new THREE.MeshStandardMaterial({ color: '#eef3ef', transparent: true, opacity: 0.3, roughness: 0.04, envMapIntensity: 1.2 }),
  shelfEdge: new THREE.MeshStandardMaterial({ color: '#b9d4c4', transparent: true, opacity: 0.85, roughness: 0.05 }),
  led: new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3.6, 3) }),
  black: new THREE.MeshStandardMaterial({ color: '#141210', roughness: 0.6 }),
  linen: new THREE.MeshStandardMaterial({ color: '#d9d1c4', roughness: 1 }),
  stone: new THREE.MeshStandardMaterial({ color: '#d8d2c8', roughness: 0.32 }),
  wall: new THREE.MeshStandardMaterial({ color: '#ece8e2', roughness: 0.92, bumpMap: plasterTex(), bumpScale: 0.3 }),
  ceiling: new THREE.MeshStandardMaterial({ color: '#f2f0ec', roughness: 0.95 }),
  trim: new THREE.MeshStandardMaterial({ color: '#f5f4f0', roughness: 0.45 }),
  bronze: new THREE.MeshStandardMaterial({ color: '#3b3029', metalness: 0.8, roughness: 0.35 }),
}))

// Boards with softly rounded edges, which catch the light as real ones do
const rbox = (w, h, d, r = 0.0025) => once(`rb${w.toFixed(4)},${h.toFixed(4)},${d.toFixed(4)},${r}`,
  () => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, Math.min(w, h, d) / 2 - 1e-4)))

// Shadows are drawn again only when something has changed — a toy or a
// model arriving — not every frame
let shadowFrames = 120
const dirtyShadows = (n = 4) => { shadowFrames = Math.max(shadowFrames, n) }
function ShadowKeeper() {
  const { gl } = useThree()
  useEffect(() => {
    gl.shadowMap.autoUpdate = false; shadowFrames = 120
    return () => { gl.shadowMap.autoUpdate = true }
  }, [gl])
  useFrame(() => { if (shadowFrames > 0) { gl.shadowMap.needsUpdate = true; shadowFrames-- } })
  return null
}

// ── Pictures and depth maps, loaded a few at a time ─────────────────────────────
const texCache = new Map()
let active = 0
const waiting = []
function queued(run) {
  return new Promise(resolve => {
    const go = () => { active++; run(v => { active--; resolve(v); const next = waiting.shift(); if (next) next() }) }
    if (active < 6) go(); else waiting.push(go)
  })
}
function loadTexture(url) {
  if (!texCache.has(url)) texCache.set(url, queued(done => new THREE.TextureLoader().load(url,
    t => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; done(t) }, undefined, () => done(null))))
  return texCache.get(url)
}
function pixels(img, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const g = c.getContext('2d', { willReadFrequently: true })
  g.drawImage(img, 0, 0, w, h)
  return g.getImageData(0, 0, w, h).data
}
const depthCache = new Map()
function loadDepth(url) {
  if (!depthCache.has(url)) depthCache.set(url, queued(done => {
    const im = new Image()
    im.onload = () => {
      const w = im.naturalWidth, h = im.naturalHeight, d = pixels(im, w, h)
      const data = new Uint8Array(w * h); for (let i = 0; i < data.length; i++) data[i] = d[i * 4]
      done({ w, h, data })
    }
    im.onerror = () => done(null)
    im.src = url
  }))
  return depthCache.get(url)
}
function sample(m, u, v) {
  const x = Math.min(m.w - 1.001, Math.max(0, u * (m.w - 1))), y = Math.min(m.h - 1.001, Math.max(0, v * (m.h - 1)))
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = y0 * m.w + x0
  const a = m.data[i], b = m.data[i + 1], c = m.data[i + m.w], d = m.data[i + m.w + 1]
  return ((a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy) / 255
}

// The toy raised into relief: a fine grid over its picture, each point brought
// forward as near as the depth map says. Then leaned back to the angle it was
// photographed from, and measured so its lowest solid point sits on the shelf.
function reliefOf(w, h, depth, relief, img, lean) {
  const n = 72
  const sx = w >= h ? n : Math.max(8, Math.round(n * w / h)), sy = h >= w ? n : Math.max(8, Math.round(n * h / w))
  const g = new THREE.PlaneGeometry(w, h, sx, sy)
  const pos = g.attributes.position, uv = g.attributes.uv
  const aw = 64, ah = Math.max(8, Math.round(64 * h / w))
  const alpha = img ? pixels(img, aw, ah) : null
  const cos = Math.cos(lean), sin = Math.sin(lean)
  let lo = Infinity, zMin = Infinity, zMax = -Infinity, footSum = 0, footN = 0, footMin = Infinity, footMax = -Infinity
  for (let i = 0; i < pos.count; i++) {
    const u = uv.getX(i), v = 1 - uv.getY(i)
    const z = depth ? (sample(depth, u, v) - 0.5) * relief : 0
    pos.setZ(i, z)
    const solid = !alpha || alpha[(Math.min(ah - 1, Math.round(v * (ah - 1))) * aw + Math.min(aw - 1, Math.round(u * (aw - 1)))) * 4 + 3] > 128
    if (!solid) continue
    const x = pos.getX(i), y = pos.getY(i)
    const wy = y * cos + z * sin, wz = -y * sin + z * cos
    if (wy < lo) lo = wy
    if (wz < zMin) zMin = wz
    if (wz > zMax) zMax = wz
    if (v > 0.88) { footSum += x; footN++; footMin = Math.min(footMin, x); footMax = Math.max(footMax, x) }   // the stems, for a vase
  }
  g.computeVertexNormals()
  if (lo === Infinity) { lo = -h / 2; zMin = zMax = 0 }
  return { geo: g, lift: -lo, back: -(zMin + zMax) / 2, foot: footN ? footSum / footN : 0, footW: footN ? footMax - footMin : w * 0.3 }
}

// Which picture a toy stands as: the side-on photo for vehicles, else its
// usual cut-out, leaned back to the angle it was taken from
function viewOf(p) {
  const side = SIDE_VIEWS[p.id]
  if (side?.img) return { sm: side.sm || side.img, lg: side.img, depth: side.depth, lean: 0.03, side: true }
  const sm = readyCutout(p.photo_url)
  if (!sm) return { sm: null, lg: null, depth: null, lean: 0 }
  return { sm, lg: readyCutout(p.photo_url, 'lg'), depth: readyDepth(p.photo_url), lean: BOUQUET.test(p.category || '') ? 0.1 : LEAN }
}

// Glass vases, the stems showing through: a straight one, a ribbed one, a
// green bubble and an amber bottle
const VASES = [
  { shape: 'cyl', color: '#f2f8f5', opacity: 0.16, water: true },
  { shape: 'ribbed', color: '#e8f0f6', opacity: 0.2, water: true },
  { shape: 'bulb', color: '#b9d6b3', opacity: 0.3 },
  { shape: 'cyl', color: '#f6f6f1', opacity: 0.16, water: true },
  { shape: 'bottle', color: '#9a5a26', opacity: 0.55 },
]
function vaseProfile(shape, r, h) {
  const P = (a, b) => new THREE.Vector2(a * r, b * h)
  if (shape === 'ribbed') {
    const out = [P(0, 0)], back = []
    for (let i = 0; i <= 30; i++) { const t = i / 30, k = 0.9 + 0.1 * Math.abs(Math.sin(t * Math.PI * 7)); out.push(P(k, t)); back.unshift(P(k - 0.07, Math.max(0.07, t))) }
    return [...out, ...back, P(0, 0.07)]
  }
  if (shape === 'bulb') return [P(0, 0), P(0.74, 0), P(1, 0.22), P(0.97, 0.46), P(0.64, 0.72), P(0.52, 0.9), P(0.58, 1), P(0.51, 1), P(0.45, 0.9), P(0.57, 0.72), P(0.89, 0.46), P(0.9, 0.24), P(0.67, 0.08), P(0, 0.08)]
  if (shape === 'bottle') return [P(0, 0), P(0.9, 0), P(0.95, 0.04), P(0.95, 0.6), P(0.5, 0.8), P(0.42, 0.92), P(0.46, 1), P(0.38, 1), P(0.35, 0.92), P(0.43, 0.8), P(0.87, 0.6), P(0.87, 0.07), P(0, 0.07)]
  return [P(0, 0), P(1, 0), P(1, 1), P(0.93, 1), P(0.93, 0.07), P(0, 0.07)]
}
function GlassVase({ r, h, kind }) {
  const v = VASES[kind % VASES.length]
  const geo = useMemo(() => new THREE.LatheGeometry(vaseProfile(v.shape, r, h), 64), [v.shape, r, h])
  useEffect(() => () => geo.dispose(), [geo])
  return (
    <group userData={{ noAO: true }}>
      <mesh geometry={geo} renderOrder={2} raycast={() => null}>
        <meshPhysicalMaterial color={v.color} transparent opacity={v.opacity} roughness={0.04} clearcoat={1} clearcoatRoughness={0.03}
          envMapIntensity={2.4} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      {v.water && (
        <mesh position={[0, h * 0.31, 0]} renderOrder={1} raycast={() => null}>
          <cylinderGeometry args={[r * 0.92, r * 0.92, h * 0.5, 40]} />
          <meshPhysicalMaterial color="#e3efe9" transparent opacity={0.1} roughness={0.02} envMapIntensity={1.6} depthWrite={false} />
        </mesh>
      )}
    </group>
  )
}

function Toy({ p, cab, index, slot, u, onPick, picked, sharp }) {
  const view = useMemo(() => viewOf(p), [p])
  const real = useMemo(() => sizeOf(p), [p])
  const cut = view.sm
  const [tex, setTex] = useState(null)
  const [depth, setDepth] = useState(null)
  useEffect(() => {
    let live = true
    loadTexture(cut || sizedPhoto(p.photo_url, 640)).then(t => { if (live && t) setTex(t) })
    if (view.depth) loadDepth(view.depth).then(d => { if (live) setDepth(d || false) })
    return () => { live = false }
  }, [cut, view.depth, p.photo_url])
  // the sharp picture once its unit is open
  useEffect(() => {
    if (!sharp || !view.lg) return
    let live = true
    loadTexture(view.lg).then(t => { if (live && t) setTex(t) })
    return () => { live = false }
  }, [sharp, view.lg])

  const vase = BOUQUET.test(p.category || '') && !!cut
  const aspect = tex?.image ? tex.image.width / tex.image.height : null
  // its real size, made smaller only if it would not fit on the shelf
  const dims = useMemo(() => {
    if (!aspect) return null
    let w = aspect >= 1 ? real : real * aspect, h = aspect >= 1 ? real / aspect : real
    const k = Math.min(1, slot.w * 0.94 / w, (u.rowH - BOARD) * (vase ? 0.84 : 0.88) / h)
    return { w: w * k, h: h * k }
  }, [aspect, real, slot.w, u.rowH, vase])
  const ready = cut && dims && (depth !== null || !view.depth)
  const firstImg = useRef(null)
  if (tex?.image && !firstImg.current) firstImg.current = tex.image
  const shape = useMemo(() => {
    if (!ready) return null
    const relief = Math.min(u.D - 0.1, Math.max(dims.w, dims.h) * (view.side ? 0.22 : 0.4))
    return reliefOf(dims.w, dims.h, depth || null, depth ? relief : 0, firstImg.current, view.lean)
  }, [ready, dims, depth, view.side, view.lean, u.D])
  useEffect(() => { dirtyShadows(); return () => shape?.geo.dispose() }, [shape])
  useEffect(() => { if (tex) dirtyShadows() }, [tex])

  const out = isSoldOut(p)
  const turn = view.side ? (((index * 37) % 5) - 2) * 0.025 : (((index * 37) % 7) - 3) * 0.04   // stood a little this way or that
  const tap = e => { if (e.delta > 8) return; e.stopPropagation(); onPick(cab, index) }
  if (!dims || !tex) return null
  const mat = (
    <meshStandardMaterial map={tex} alphaTest={cut ? 0.5 : 0} alphaToCoverage={!!cut} side={THREE.DoubleSide} roughness={0.42} metalness={0.05}
      color={out ? '#8a837b' : '#ffffff'} emissive={out ? '#4a4540' : '#ffffff'} emissiveMap={tex}
      emissiveIntensity={picked ? 0.26 : 0.14} envMapIntensity={0.8} />
  )
  // a glass vase sized to the stems, the bouquet standing in it
  const vh = vase && shape ? Math.min(0.2, Math.max(0.12, dims.h * 0.4)) : 0
  const vr = vase && shape ? Math.min(0.085, Math.max(0.045, shape.footW * 0.55 + 0.015)) : 0
  return (
    <group position={[slot.x, shelfY(u, slot.shelf), 0.01]} rotation={[0, turn, 0]}>
      <mesh position={[0, 0.002, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[vase ? vr * 3 : dims.w * 1.02, vase ? vr * 2.6 : Math.min(0.22, u.D * 0.6), 1]} raycast={() => null} userData={{ noAO: true }}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={shadowTex()} transparent depthWrite={false} />
      </mesh>
      {shape ? (
        <>
          <group position={[vase ? -shape.foot : 0, shape.lift + 0.002 + (vase ? vh * 0.08 : 0), shape.back]} rotation={[-view.lean, 0, 0]}>
            <mesh geometry={shape.geo} castShadow onClick={tap}>{mat}</mesh>
          </group>
          {vase && <GlassVase r={vr} h={vh} kind={index + cab} />}
        </>
      ) : !cut && (
        // no cut-out yet: the photo as a standing card
        <mesh position={[0, dims.h / 2 + 0.002, 0]} castShadow onClick={tap}>
          <boxGeometry args={[dims.w, dims.h, 0.035]} />
          {mat}
        </mesh>
      )}
    </group>
  )
}

// ── Books and boxes for the shelves with no toy on them ─────────────────────────
const TONES = ['#e9e3d7', '#d5c9b5', '#a99a83', '#6b5f52', '#3c474c', '#8a5944', '#c6b097', '#2e2a27', '#b7a283', '#56634f', '#dcd3c4', '#7b8a8c', '#9c3f2e', '#c9a65a']
function bookRow(out, r, x0, x1, y, zBack, dMax, hMax) {
  let x = x0
  while (x < x1 - 0.03) {
    const w = 0.018 + r() * 0.03, h = hMax * (0.62 + r() * 0.33), d = dMax * (0.65 + r() * 0.3)
    if (x + w > x1) break
    out.push({ x: x + w / 2, y: y + h / 2, z: zBack + d / 2, w, h, d, c: TONES[Math.floor(r() * TONES.length)] })
    x += w + 0.0015
  }
  // the last one leans on the others
  const w = 0.025, h = hMax * 0.8, d = dMax * 0.8, lean = 0.22
  if (x + h * Math.sin(lean) + w < x1) out.push({ x: x + w / 2 + h * Math.sin(lean) / 2 + 0.004, y: y + h * Math.cos(lean) / 2 + w * Math.sin(lean) / 2, z: zBack + d / 2, w, h, d, rz: -lean, c: TONES[Math.floor(r() * TONES.length)] })
}
function bookStack(out, r, x, y, z, n) {
  for (let i = 0; i < n; i++) {
    const h = 0.018 + r() * 0.02, w = 0.15 + r() * 0.08, d = 0.11 + r() * 0.05
    out.push({ x: x + (r() - 0.5) * 0.02, y: y + h / 2, z, w, h, d, ry: (r() - 0.5) * 0.3, c: TONES[Math.floor(r() * TONES.length)] })
    y += h
  }
  return y
}
function Books({ list }) {
  const ref = useRef()
  useLayoutEffect(() => {
    const im = ref.current
    if (!im) return
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), c = new THREE.Color(), p = new THREE.Vector3(), s = new THREE.Vector3()
    list.forEach((b, i) => {
      q.setFromEuler(e.set(0, b.ry || 0, b.rz || 0))
      im.setMatrixAt(i, m.compose(p.set(b.x, b.y, b.z), q, s.set(b.w, b.h, b.d)))
      im.setColorAt(i, c.set(b.c))
    })
    im.instanceMatrix.needsUpdate = true
    if (im.instanceColor) im.instanceColor.needsUpdate = true
    im.computeBoundingSphere()
  }, [list])
  if (!list.length) return null
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, list.length]} castShadow receiveShadow>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial roughness={0.78} />
    </instancedMesh>
  )
}
function decorFor(u, data, seed) {
  const r = seeded(seed * 97 + 13)
  const books = [], boxes = [], balls = []
  const zBack = -u.D / 2 + 0.012
  data.slots.empty.forEach(s => {
    const y = shelfY(u, s), clear = u.rowH - BOARD
    if (data.kind === 'cars') {
      if (s >= u.shelves - 2) {
        // fabric boxes on the low shelves
        const bw = u.inW / 2 - 0.02
        ;[-1, 1].forEach(k => boxes.push({ x: k * (bw / 2 + 0.01), y: y + clear * 0.4, w: bw, h: clear * 0.8, d: u.D * 0.86 }))
      } else {
        const end = -u.inW / 2 + u.inW * (0.42 + r() * 0.2)
        bookRow(books, r, -u.inW / 2 + 0.01, end, y, zBack, u.D * 0.82, Math.min(0.26, clear * 0.9))
        if (r() < 0.6) balls.push({ x: u.inW / 2 - 0.12, y: y + 0.055, r: 0.055 })
        else bookStack(books, r, u.inW / 2 - 0.14, y, 0, 3)
      }
    } else if (data.kind === 'flora') {
      bookRow(books, r, -u.inW / 2 + 0.02, -u.inW / 2 + u.inW * 0.45, y, zBack, u.D * 0.7, 0.26)
      bookStack(books, r, u.inW / 4, y, 0, 4)
    }
  })
  // beside a single vase, a stack of books
  if (data.kind === 'flora' && data.slots.per === 1) data.slots.list.forEach(sl => bookStack(books, r, -sl.x, shelfY(u, sl.shelf), -0.02, 3 + Math.floor(r() * 3)))
  return { books, boxes, balls }
}
function Decor({ u, data, seed }) {
  const M = mats()
  const d = useMemo(() => decorFor(u, data, seed), [u, data, seed])
  return (
    <group raycast={() => null}>
      <Books list={d.books} />
      {d.boxes.map((b, i) => (
        <group key={i} position={[b.x, b.y, 0]}>
          <mesh geometry={rbox(b.w, b.h, b.d, 0.012)} material={M.linen} castShadow receiveShadow />
          <mesh position={[0, b.h * 0.28, b.d / 2 + 0.001]} material={M.black}><planeGeometry args={[b.w * 0.28, 0.022]} /></mesh>
        </group>
      ))}
      {d.balls.map((b, i) => (
        <mesh key={i} position={[b.x, b.y, 0]} castShadow material={M.stone}><sphereGeometry args={[b.r, 32, 24]} /></mesh>
      ))}
    </group>
  )
}

// ── The furniture ───────────────────────────────────────────────────────────────
function WhiteBookcase({ u }) {
  const M = mats()
  const { W, D, H, base, top, side, shelves, rowH, inW } = u
  return (
    <>
      {[-1, 1].map(s => (
        <group key={s}>
          <mesh geometry={rbox(side, H, D)} material={M.white} position={[s * (W / 2 - side / 2), H / 2, 0]} castShadow receiveShadow />
          <mesh material={M.pins} position={[s * (W / 2 - side - 0.0006), H / 2, 0]} rotation={[0, -s * Math.PI / 2, 0]} receiveShadow>
            <planeGeometry args={[D - 0.01, H - 0.01]} />
          </mesh>
        </group>
      ))}
      <mesh geometry={rbox(W, top, D)} material={M.white} position={[0, H - top / 2, 0]} castShadow receiveShadow />
      <mesh geometry={rbox(inW, base - 0.01, BOARD)} material={M.white} position={[0, (base - 0.01) / 2, D / 2 - 0.03]} receiveShadow />
      {Array.from({ length: shelves }, (_, k) => (
        <mesh key={k} geometry={rbox(inW - 0.002, BOARD, D - 0.022)} material={M.white} position={[0, base + k * rowH - BOARD / 2, -0.006]} castShadow receiveShadow />
      ))}
      <mesh material={M.whiteBack} position={[0, H / 2, -D / 2 + 0.003]} receiveShadow><boxGeometry args={[W - 0.004, H - 0.004, 0.004]} /></mesh>
    </>
  )
}

function OakShelves({ u }) {
  const M = mats()
  const { W, D, H, base, top, side, shelves, rowH, inW } = u
  const b = 0.024
  return (
    <>
      {[-1, 1].map(s => <mesh key={s} geometry={rbox(side, H, D, 0.003)} material={M.oakUp} position={[s * (W / 2 - side / 2), H / 2, 0]} castShadow receiveShadow />)}
      <mesh geometry={rbox(W, top, D, 0.003)} material={M.oak} position={[0, H - top / 2, 0]} castShadow receiveShadow />
      <mesh geometry={rbox(inW, base - 0.012, b, 0.003)} material={M.oak} position={[0, (base - 0.012) / 2, D / 2 - 0.04]} receiveShadow />
      {Array.from({ length: shelves }, (_, k) => (
        <mesh key={k} geometry={rbox(inW - 0.002, b, D - 0.02, 0.003)} material={M.oak} position={[0, base + k * rowH - b / 2, -0.005]} castShadow receiveShadow />
      ))}
      <mesh material={M.oakBack} position={[0, H / 2, -D / 2 + 0.004]} receiveShadow><boxGeometry args={[W - 0.004, H - 0.004, 0.006]} /></mesh>
    </>
  )
}

function GlassCase({ u, focused }) {
  const M = mats()
  const { W, D, H, base, top, side, shelves, rowH, inW, inH } = u
  const midY = base + inH / 2
  const door = inW / 2
  return (
    <>
      {[-1, 1].map(s => <mesh key={s} geometry={rbox(side, H, D, 0.004)} material={M.graphite} position={[s * (W / 2 - side / 2), H / 2, 0]} castShadow receiveShadow />)}
      <mesh geometry={rbox(W, top, D, 0.004)} material={M.graphite} position={[0, H - top / 2, 0]} castShadow />
      <mesh geometry={rbox(W, base, D, 0.004)} material={M.graphite} position={[0, base / 2, 0]} receiveShadow />
      {/* the lit inside */}
      <mesh position={[0, midY, -D / 2 + 0.006]} raycast={() => null}>
        <planeGeometry args={[inW, inH]} />
        <meshBasicMaterial map={caseTex(shelves)} color={focused ? '#ffffff' : '#f4efe7'} />
      </mesh>
      {[-1, 1].map(s => (
        <mesh key={s} position={[s * (inW / 2 - 0.001), midY, 0]} rotation={[0, -s * Math.PI / 2, 0]} raycast={() => null}>
          <planeGeometry args={[D - 0.012, inH]} />
          <meshBasicMaterial map={caseTex(shelves)} color="#cfc6b8" />
        </mesh>
      ))}
      <mesh position={[0, base + 0.0015, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[inW, D - 0.012]} />
        <meshStandardMaterial color="#e4ddd2" roughness={0.6} />
      </mesh>
      {/* glass shelves, a strip of light under the front of each, and a little spot in the top */}
      {Array.from({ length: shelves - 1 }, (_, k) => (
        <group key={k} position={[0, base + (k + 1) * rowH, 0]}>
          <mesh material={M.shelfGlass} receiveShadow><boxGeometry args={[inW, 0.008, D - 0.03]} /></mesh>
          <mesh position={[0, 0, D / 2 - 0.016]} material={M.shelfEdge}><boxGeometry args={[inW, 0.008, 0.003]} /></mesh>
        </group>
      ))}
      {Array.from({ length: shelves }, (_, k) => (
        <mesh key={k} position={[0, base + (k + 1) * rowH - 0.01 - (k === shelves - 1 ? 0.004 : 0), D / 2 - 0.045]} material={M.led}>
          <boxGeometry args={[inW - 0.06, 0.005, 0.01]} />
        </mesh>
      ))}
      {/* two glass doors in thin frames, long handles */}
      {[-1, 1].map(s => (
        <group key={s} position={[s * door / 2, midY, D / 2 - 0.006]}>
          <mesh material={M.glass} raycast={() => null}><planeGeometry args={[door - 0.004, inH]} /></mesh>
          <mesh position={[0, 0, 0.001]} raycast={() => null}>
            <planeGeometry args={[door - 0.004, inH]} />
            <meshBasicMaterial map={sheenTex()} transparent opacity={focused ? 0.08 : 0.22} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
          </mesh>
          {[-1, 1].map(e => <mesh key={e} material={M.graphite} position={[e * (door / 2 - 0.006), 0, 0.004]}><boxGeometry args={[0.012, inH, 0.008]} /></mesh>)}
          <mesh material={M.graphite} position={[-s * (door / 2 - 0.035), -0.1, 0.02]}><boxGeometry args={[0.01, 0.5, 0.014]} /></mesh>
        </group>
      ))}
      {/* its glow on the floor */}
      <mesh position={[0, 0.003, D / 2 + 0.55]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null} userData={{ noAO: true }}>
        <planeGeometry args={[W * 0.95, 1.1]} />
        <meshBasicMaterial alphaMap={softTex()} color="#ffd9a8" transparent opacity={0.1} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
    </>
  )
}

function Unit({ cab, data, onCabinet, onPick, focused, pickedIndex, setCursor }) {
  const u = cab.u
  const Body = data.kind === 'cars' ? WhiteBookcase : data.kind === 'flora' ? OakShelves : GlassCase
  return (
    <group position={[cab.x, 0, cab.z]} rotation={[0, cab.ry, 0]}
      onClick={e => { if (e.delta > 8) return; e.stopPropagation(); onCabinet(cab.i) }}
      onPointerOver={e => { e.stopPropagation(); setCursor(true) }} onPointerOut={() => setCursor(false)}>
      <Body u={u} focused={focused} />
      <Decor u={u} data={data} seed={cab.i + 1} />
      {data.items.map((p, i) => (
        <Toy key={p.id} p={p} cab={cab.i} index={i} slot={data.slots.list[i]} u={u} onPick={onPick} sharp={focused} picked={focused && pickedIndex === i} />
      ))}
    </group>
  )
}

function CoffeeTable({ x, z }) {
  const M = mats()
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 0.355, 0]} material={M.stone} castShadow receiveShadow><cylinderGeometry args={[0.5, 0.5, 0.05, 64]} /></mesh>
      <mesh position={[0, 0.165, 0]} material={M.stone} castShadow><cylinderGeometry args={[0.28, 0.32, 0.33, 48]} /></mesh>
      <mesh position={[0.16, 0.385, 0.1]} castShadow><boxGeometry args={[0.28, 0.035, 0.2]} /><meshStandardMaterial color="#cbbfae" roughness={0.8} /></mesh>
      <mesh position={[0.17, 0.415, 0.09]} rotation={[0, 0.3, 0]} castShadow><boxGeometry args={[0.24, 0.028, 0.17]} /><meshStandardMaterial color="#3c474c" roughness={0.8} /></mesh>
    </group>
  )
}

function FloorLamp({ x, z }) {
  const M = mats()
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 0.012, 0]} material={M.bronze} castShadow><cylinderGeometry args={[0.16, 0.17, 0.024, 40]} /></mesh>
      <mesh position={[0, 0.8, 0]} material={M.bronze} castShadow><cylinderGeometry args={[0.011, 0.011, 1.56, 12]} /></mesh>
      <mesh position={[0, 1.62, 0]} castShadow>
        <cylinderGeometry args={[0.2, 0.24, 0.3, 48, 1, true]} />
        <meshStandardMaterial color="#efe6d6" emissive="#ffd9a6" emissiveIntensity={0.35} roughness={0.9} side={THREE.DoubleSide} />
      </mesh>
    </group>
  )
}

// A real model from public/room3d, ready to stand in the room: casting and
// catching shadows, its own lights taken out
const withMeshopt = l => l.setMeshoptDecoder(MeshoptDecoder)
const MODELS = ['sofa.glb', 'chair.glb', 'plant.glb', 'vases.glb']
const preloadModels = () => MODELS.forEach(f => useLoader.preload(GLTFLoader, '/room3d/' + f, withMeshopt))
function useModel(file, prepare) {
  const gltf = useLoader(GLTFLoader, '/room3d/' + file, withMeshopt)
  return useMemo(() => {
    const root = gltf.scene.clone(true)
    const lights = []
    root.traverse(o => {
      if (o.isLight) lights.push(o)
      if (o.isMesh) {
        o.castShadow = true; o.receiveShadow = true
        if (o.material) o.material.envMapIntensity = 0.8
      }
    })
    lights.forEach(l => l.parent && l.parent.remove(l))
    prepare?.(root, gltf)
    dirtyShadows()
    return root
  }, [gltf, prepare])
}

// The velvet sofa, in its champagne fabric
const champagne = (root, gltf) => {
  const i = (gltf.parser.json.materials || []).findIndex(m => /champagne/i.test(m.name || ''))
  if (i < 0) return
  gltf.parser.getDependency('material', i).then(mat => {
    root.traverse(o => { if (o.isMesh && /fabric/i.test(o.material?.name || '')) o.material = mat })
  })
}
function Sofa(props) { return <primitive object={useModel('sofa.glb', champagne)} {...props} /> }
function Chair(props) { return <primitive object={useModel('chair.glb')} {...props} /> }
const noWings = root => root.traverse(o => { if (/wing/i.test(o.name) || /wing/i.test(o.material?.name || '')) o.visible = false })
function HousePlant(props) { return <primitive object={useModel('plant.glb', noWings)} {...props} /> }
function Vases(props) { return <primitive object={useModel('vases.glb')} {...props} /> }

// Sheer curtains, gathered either side of the window
function Curtain({ x, z, len, h }) {
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(len, h, Math.round(len * 60), 1)
    const p = g.attributes.position
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i)
      p.setZ(i, Math.sin(u * 34) * 0.035 + Math.sin(u * 83) * 0.01)
    }
    g.computeVertexNormals()
    return g
  }, [len, h])
  return (
    <mesh geometry={geo} position={[x, h / 2 + 0.01, z]} rotation={[0, Math.PI / 2, 0]} userData={{ noAO: true }} raycast={() => null}>
      <meshStandardMaterial color="#f6f2ea" transparent opacity={0.72} roughness={1} side={THREE.DoubleSide}
        emissive="#fff8ec" emissiveIntensity={0.28} depthWrite={false} />
    </mesh>
  )
}

function Room({ room }) {
  useMemo(preloadModels, [])
  const { roomW, roomD, backZ, frontZ, L, R, winZ } = room
  const M = mats()
  const T = 0.12
  const w0 = winZ - WIN / 2, w1 = winZ + WIN / 2
  const floor = useMemo(() => floorMap(roomW / 2.1, roomD / 1.05), [roomW, roomD])
  useEffect(() => () => floor.dispose(), [floor])
  const rug = useMemo(() => { const t = rugTex().clone(); t.repeat.set(3, 2.2); t.needsUpdate = true; return t }, [])
  const downlights = useMemo(() => {
    const out = [[0, backZ + 2.2], [-1.6, backZ + 1.0], [1.6, backZ + 1.0], [-1.6, frontZ - 1.5], [1.6, frontZ - 1.5], [0, frontZ - 1.7],
      [L + 1.1, (room.flora[0] + room.flora[1]) / 2], [R - 1.1, (room.glass[0] + room.glass[1]) / 2]]
    return out
  }, [backZ, frontZ, L, R, room.flora, room.glass])
  const doorZ = frontZ - 0.85
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[roomW, roomD]} />
        <meshStandardMaterial map={floor} color="#f1e6d8" roughness={0.4} envMapIntensity={0.55} />
      </mesh>
      {/* walls, the window cut through the left one, and the ceiling: solid, so the sun only comes in through the window */}
      <mesh position={[0, CEIL / 2, backZ - T / 2]} material={M.wall} castShadow receiveShadow><boxGeometry args={[roomW + 2 * T, CEIL, T]} /></mesh>
      <mesh position={[0, CEIL / 2, frontZ + T / 2]} material={M.wall} castShadow receiveShadow><boxGeometry args={[roomW + 2 * T, CEIL, T]} /></mesh>
      <mesh position={[R + T / 2, CEIL / 2, 0]} material={M.wall} castShadow receiveShadow><boxGeometry args={[T, CEIL, roomD]} /></mesh>
      <mesh position={[L - T / 2, CEIL / 2, (backZ + w0) / 2]} material={M.wall} castShadow receiveShadow><boxGeometry args={[T, CEIL, w0 - backZ]} /></mesh>
      <mesh position={[L - T / 2, CEIL / 2, (w1 + frontZ) / 2]} material={M.wall} castShadow receiveShadow><boxGeometry args={[T, CEIL, frontZ - w1]} /></mesh>
      <mesh position={[L - T / 2, SILL / 2, winZ]} material={M.wall} castShadow receiveShadow><boxGeometry args={[T, SILL, WIN]} /></mesh>
      <mesh position={[L - T / 2, (HEAD + CEIL) / 2, winZ]} material={M.wall} castShadow receiveShadow><boxGeometry args={[T, CEIL - HEAD, WIN]} /></mesh>
      <mesh position={[0, CEIL + T / 2, 0]} material={M.ceiling} castShadow><boxGeometry args={[roomW + 2 * T, T, roomD + 2 * T]} /></mesh>
      {/* skirting */}
      {[[0, backZ + 0.006, roomW, 0], [0, frontZ - 0.006, roomW, 0], [L + 0.006, 0, roomD, Math.PI / 2], [R - 0.006, 0, roomD, Math.PI / 2]].map(([x, z, l, ry], i) => (
        <mesh key={i} position={[x, 0.045, z]} rotation={[0, ry, 0]} material={M.trim} receiveShadow><boxGeometry args={[l, 0.09, 0.012]} /></mesh>
      ))}
      {/* the window: frame, sill, the day outside, sheer curtains */}
      <group position={[L - T / 2, 0, winZ]}>
        {[[0, HEAD - 0.03, WIN, 0.06], [0, SILL + 0.03, WIN, 0.06]].map(([z, y, l, t], i) => <mesh key={i} position={[0, y, z]} material={M.trim} castShadow><boxGeometry args={[0.07, t, l]} /></mesh>)}
        {[-1, 0, 1].map(k => <mesh key={k} position={[0, (SILL + HEAD) / 2, k * (WIN / 2 - 0.03)]} material={M.trim} castShadow><boxGeometry args={[0.07, HEAD - SILL, k ? 0.06 : 0.045]} /></mesh>)}
        <mesh position={[0, (SILL + HEAD) / 2, 0]} rotation={[0, Math.PI / 2, 0]} material={M.glass} raycast={() => null} userData={{ noAO: true }}><planeGeometry args={[WIN, HEAD - SILL]} /></mesh>
        <mesh position={[0.1, SILL - 0.015, 0]} material={M.trim} receiveShadow><boxGeometry args={[T + 0.08, 0.03, WIN + 0.12]} /></mesh>
      </group>
      <mesh position={[L - T - 2.2, 1.45, winZ]} rotation={[0, Math.PI / 2, 0]} raycast={() => null} userData={{ noAO: true }}>
        <planeGeometry args={[WIN + 4, 3.6]} />
        <meshBasicMaterial map={outsideTex()} color={new THREE.Color(2.6, 2.6, 2.6)} />
      </mesh>
      <mesh position={[L + 0.1, HEAD + 0.16, winZ]} rotation={[Math.PI / 2, 0, 0]} material={M.bronze}><cylinderGeometry args={[0.012, 0.012, WIN + 1.0, 12]} /></mesh>
      <Curtain x={L + 0.1} z={w0 + 0.02} len={0.7} h={HEAD + 0.14} />
      <Curtain x={L + 0.1} z={w1 - 0.02} len={0.7} h={HEAD + 0.14} />
      {/* a print over the sofa */}
      <group position={[0, 1.62, frontZ - 0.02]} rotation={[0, Math.PI, 0]}>
        <mesh material={M.oak} castShadow><boxGeometry args={[1.14, 0.82, 0.03]} /></mesh>
        <mesh position={[0, 0, 0.016]}><planeGeometry args={[1.08, 0.76]} /><meshStandardMaterial color="#f7f4ee" roughness={0.9} /></mesh>
        <mesh position={[0, 0, 0.017]}><planeGeometry args={[0.84, 0.58]} /><meshStandardMaterial map={artTex()} roughness={0.9} /></mesh>
        <mesh position={[0, 0, 0.019]} material={M.glass} userData={{ noAO: true }}><planeGeometry args={[1.08, 0.76]} /></mesh>
      </group>
      {/* the door, near the front of the right-hand wall */}
      <group position={[R - 0.012, 0, doorZ]} rotation={[0, -Math.PI / 2, 0]}>
        <mesh position={[0, 1.03, 0]} material={M.trim} receiveShadow><boxGeometry args={[0.86, 2.06, 0.02]} /></mesh>
        {[[0, 1.48, 0.62, 0.66], [0, 0.56, 0.62, 0.66]].map(([x, y, w, h], i) => <mesh key={i} position={[x, y, 0.012]} material={M.trim}><boxGeometry args={[w, h, 0.006]} /></mesh>)}
        {[-1, 1].map(s => <mesh key={s} position={[s * 0.465, 1.06, 0.006]} material={M.trim}><boxGeometry args={[0.07, 2.12, 0.025]} /></mesh>)}
        <mesh position={[0, 2.13, 0.006]} material={M.trim}><boxGeometry args={[1.0, 0.07, 0.025]} /></mesh>
        <mesh position={[-0.34, 1.0, 0.05]} material={M.black}><boxGeometry args={[0.13, 0.016, 0.016]} /></mesh>
        <mesh position={[-0.3, 1.0, 0.03]} material={M.black}><cylinderGeometry args={[0.022, 0.022, 0.02, 24]} /></mesh>
      </group>
      {/* the ceiling's downlights */}
      {downlights.map(([x, z], i) => (
        <group key={i} position={[x, CEIL - 0.003, z]} rotation={[Math.PI / 2, 0, 0]}>
          <mesh><ringGeometry args={[0.04, 0.055, 32]} /><meshStandardMaterial color="#e2ded8" roughness={0.4} metalness={0.3} /></mesh>
          <mesh position={[0, 0, -0.001]}><circleGeometry args={[0.04, 32]} /><meshBasicMaterial color={new THREE.Color(3, 2.8, 2.5)} /></mesh>
        </group>
      ))}
      {/* the sitting area */}
      <mesh position={[0, 0.006, frontZ - 1.5]} receiveShadow>
        <boxGeometry args={[2.9, 0.012, 2.1]} />
        <meshStandardMaterial map={rug} roughness={1} />
      </mesh>
      <CoffeeTable x={0} z={frontZ - 1.7} />
      <FloorLamp x={1.55} z={frontZ - 0.4} />
      {/* each piece appears as soon as it has loaded */}
      <Suspense fallback={null}><Sofa position={[0, 0, frontZ - 0.58]} rotation={[0, Math.PI, 0]} /></Suspense>
      <Suspense fallback={null}><Chair position={[L + 1.0, 0, winZ + 0.4]} rotation={[0, Math.PI / 2 + 0.55, 0]} /></Suspense>
      <Suspense fallback={null}><HousePlant position={[L + 0.45, 0, frontZ - 0.42]} scale={1.4} rotation={[0, 0.6, 0]} /></Suspense>
      <Suspense fallback={null}><HousePlant position={[R - 0.5, 0, backZ + 0.5]} scale={1.3} rotation={[0, 2.2, 0]} /></Suspense>
      {room.flora[0] > backZ + 1.0 && <Suspense fallback={null}><HousePlant position={[L + 0.5, 0, backZ + 0.5]} scale={1.2} rotation={[0, 4.1, 0]} /></Suspense>}
      <Suspense fallback={null}><Vases position={[-0.18, 0.38, frontZ - 1.8]} scale={1.05} rotation={[0, 0.4, 0]} /></Suspense>
      {room.cars[1] > room.cars[0] && <Suspense fallback={null}><HousePlant position={[room.cars[1] - 0.25, 2.3, backZ + 0.15]} scale={0.42} rotation={[0, 1, 0]} /></Suspense>}
    </group>
  )
}

// Reflections and the light that fills a room on a bright day
function Reflections() {
  const { gl, scene } = useThree()
  useEffect(() => {
    const pm = new THREE.PMREMGenerator(gl)
    const env = pm.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environment = env
    scene.environmentIntensity = 0.36
    pm.dispose()
    return () => { scene.environment = null; env.dispose() }
  }, [gl, scene])
  return null
}

// The afternoon sun: a beam aimed through the window from far off, so its rays
// are all but parallel, laying the window's bright shape across the floor
function Sun({ room, light }) {
  const ref = useRef()
  const { scene } = useThree()
  const target = useMemo(() => new THREE.Vector3(room.L, (SILL + HEAD) / 2, room.winZ), [room.L, room.winZ])
  const pos = useMemo(() => target.clone().add(new THREE.Vector3(-6.5, 6, -2)), [target])
  useEffect(() => {
    const l = ref.current
    l.target.position.copy(target); scene.add(l.target)
    dirtyShadows()
    return () => { scene.remove(l.target) }
  }, [scene, target])
  return (
    <spotLight ref={ref} position={pos} intensity={9} color="#fff0d6" angle={0.17} penumbra={0.25} decay={0} distance={0} castShadow
      shadow-mapSize={light ? [1024, 1024] : [2048, 2048]} shadow-bias={-0.0002} shadow-normalBias={0.01}
      shadow-camera-near={6} shadow-camera-far={16} />
  )
}

function Spot({ from, to, power, angle = 0.62, shadow, light, color = '#ffe6c4' }) {
  const ref = useRef()
  const { scene } = useThree()
  useEffect(() => {
    const l = ref.current
    l.target.position.set(...to); scene.add(l.target)
    dirtyShadows()
    return () => { scene.remove(l.target) }
  }, [scene, to])
  return (
    <spotLight ref={ref} position={from} color={color} intensity={power} angle={angle} penumbra={0.85} decay={2} distance={9}
      castShadow={!!shadow} shadow-mapSize={light ? [1024, 1024] : [2048, 2048]} shadow-bias={-0.0002} shadow-normalBias={0.012}
      shadow-camera-near={0.2} shadow-camera-far={8} />
  )
}

// The lights: the sun and the daylight from the window, a ceiling spot on the
// bookcases (whose shadows sit each toy on its shelf), spots on the flowers and
// the sofa, and the glow from the glass cabinets
function Lights({ room, light }) {
  const { L, R, backZ, frontZ, winZ, flora, glass } = room
  useMemo(() => RectAreaLightUniformsLib.init(), [])
  const win = useRef(), cases = useRef()
  useEffect(() => {
    win.current?.lookAt(L + 5, 1.3, winZ)
    cases.current?.lookAt(R - 5, 1.2, (glass[0] + glass[1]) / 2)
  }, [L, R, winZ, glass])
  const fz = (flora[0] + flora[1]) / 2
  const S = useMemo(() => ({
    hero: { from: [0, CEIL - 0.04, backZ + 2.2], to: [0, 0.9, backZ] },
    flora: { from: [L + 1.2, CEIL - 0.04, fz], to: [L, 1.0, fz] },
    sofa: { from: [0, CEIL - 0.04, frontZ - 1.7], to: [0, 0, frontZ - 1.7] },
  }), [backZ, frontZ, L, fz])
  return (
    <>
      <Sun room={room} light={light} />
      <rectAreaLight ref={win} args={['#edf3ff', 1.8, WIN, HEAD - SILL]} position={[L + 0.03, (SILL + HEAD) / 2, winZ]} />
      {glass[1] > glass[0] && <rectAreaLight ref={cases} args={['#ffe2bd', 1.0, glass[1] - glass[0], UNITS.glass.inH]} position={[R - UNITS.glass.D - 0.02, UNITS.glass.base + UNITS.glass.inH / 2, (glass[0] + glass[1]) / 2]} />}
      <Spot {...S.hero} power={55} angle={0.78} shadow light={light} />
      {flora[1] > flora[0] && <Spot {...S.flora} power={9} angle={0.75} shadow={!light} light={light} />}
      <Spot {...S.sofa} power={5} angle={0.8} />
    </>
  )
}

// Ambient occlusion that leaves out glass, see-through things and the toys
// (whose square pictures would darken the shelf around them)
class RoomAO extends GTAOPass {
  overrideVisibility() {
    const cache = this._visibilityCache
    this.scene.traverse(o => {
      cache.set(o, o.visible)
      const m = o.material
      if (o.isPoints || o.isLine || o.userData.noAO || (m && !Array.isArray(m) && (m.transparent || m.alphaTest > 0))) o.visible = false
    })
  }
}

// The finishing: ambient occlusion, a soft glow round bright lights, then the
// film-like tone curve. Phones get a lighter version.
function Effects({ light }) {
  const { gl, scene, camera, size } = useThree()
  const composer = useMemo(() => {
    const rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: light ? 2 : 4 })
    const c = new EffectComposer(gl, rt)
    c.addPass(new RenderPass(scene, camera))
    const ao = new RoomAO(scene, camera, 2, 2)
    ao.updateGtaoMaterial({ radius: 0.4, distanceExponent: 1.6, thickness: 1.2, scale: 1.2, samples: light ? 8 : 14 })
    ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: light ? 5 : 8, rings: 2, samples: light ? 8 : 14 })
    ao.blendIntensity = 1
    c.addPass(ao)
    c.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.14, 0.45, 1.8))
    c.addPass(new OutputPass())
    return c
  }, [gl, scene, camera, light])
  useEffect(() => {
    composer.setPixelRatio(gl.getPixelRatio())
    composer.setSize(size.width, size.height)
  }, [composer, gl, size.width, size.height])
  useEffect(() => () => composer.dispose(), [composer])
  useFrame((_, dt) => composer.render(dt), 1)
  return null
}

const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

// The camera: flies between shots. In the room it stands near the middle and
// looks wherever the visitor drags, a step back from what it faces; at a
// bookcase or cabinet it stands straight in front; at a toy it comes in close
// and drifts a little so the toy's depth shows. Says which piece of furniture
// is straight ahead, for the label.
function CameraRig({ shot, view, room, onFacing }) {
  const { camera } = useThree()
  const cur = useRef({ look: new THREE.Vector3(0, 1.3, -3) })
  const tween = useRef(null)
  const look = useRef(new THREE.Vector3())
  const dest = useRef(new THREE.Vector3())
  const turn = useRef(0), lift = useRef(0), facing = useRef(-2)
  useEffect(() => {
    tween.current = { fromPos: camera.position.clone(), fromLook: cur.current.look.clone(), fromFov: camera.fov, t0: performance.now(), dur: shot.dur || 1300 }
  }, [shot, camera])
  useFrame(({ clock }, dt) => {
    const v = view.current
    const k = 1 - Math.exp(-Math.min(dt, 0.1) * 7)
    v.sy += (v.yaw - v.sy) * k; v.sp += (v.pitch - v.sp) * k
    let toLook = shot.look
    dest.current.copy(shot.pos)
    if (shot.kind === 'room') {
      const fx = Math.sin(v.sy), fz = -Math.cos(v.sy), c = Math.cos(v.sp)
      dest.current.set(room.eye.x - fx * 0.45, room.eye.y, room.eye.z - fz * 0.45)
      toLook = look.current.set(dest.current.x + fx * c * 3, dest.current.y + Math.sin(v.sp) * 3, dest.current.z + fz * c * 3)
    } else if (shot.kind === 'cab' || shot.kind === 'toy') {
      turn.current += (v.orbit - turn.current) * 0.12
      lift.current += (v.lift - lift.current) * 0.12
      const a = turn.current + (shot.kind === 'toy' ? Math.sin(clock.elapsedTime * 0.55) * 0.05 : 0)
      const dx = shot.pos.x - shot.look.x, dz = shot.pos.z - shot.look.z
      const c = Math.cos(a), s = Math.sin(a)
      dest.current.set(shot.look.x + dx * c + dz * s, shot.pos.y + lift.current, shot.look.z - dx * s + dz * c)
      if (lift.current) toLook = look.current.copy(shot.look).setY(shot.look.y + lift.current)
    }
    const tw = tween.current
    let fov = shot.fov
    if (tw) {
      const e = ease(Math.min(1, (performance.now() - tw.t0) / tw.dur))
      camera.position.lerpVectors(tw.fromPos, dest.current, e)
      cur.current.look.lerpVectors(tw.fromLook, toLook, e)
      fov = tw.fromFov + (shot.fov - tw.fromFov) * e
      if (e >= 1) tween.current = null
    } else {
      camera.position.copy(dest.current)
      cur.current.look.lerp(toLook, 0.2)
    }
    if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix() }
    camera.lookAt(cur.current.look)
    // the piece of furniture straight ahead
    let best = -1
    if (shot.kind === 'room' && !tween.current) {
      let bd = 0.32
      room.placed.forEach((p, i) => { const d = Math.abs(wrap(yawTo(room, p.x, p.z) - v.sy)); if (d < bd) { bd = d; best = i } })
    }
    if (best !== facing.current) { facing.current = best; onFacing(best) }
  })
  return null
}

function Scene({ cabs, layout, focus, onCabinet, onPick, shot, view, light, onFacing, setCursor }) {
  return (
    <>
      <color attach="background" args={[BG]} />
      <Reflections />
      <ShadowKeeper />
      <hemisphereLight args={['#fff6ea', '#8a7a68', 0.26]} />
      <Lights room={layout} light={light} />
      <Room room={layout} />
      {layout.placed.map((c, i) => (
        <Unit key={i} cab={c} data={cabs[i]} onCabinet={onCabinet} onPick={onPick} setCursor={setCursor}
          focused={focus.cab === i} pickedIndex={focus.cab === i ? focus.item : null} />
      ))}
      <CameraRig shot={shot} view={view} room={layout} onFacing={onFacing} />
      <Effects light={light} />
    </>
  )
}

function webglOk() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')) } catch { return false }
}

export default function Showroom() {
  const { products, loading, navigate, addToCart, cartCount } = useShop()
  const visible = useMemo(() => products.filter(p => p.photo_url), [products])
  const cabs = useMemo(() => makeCabinets(visible), [visible])
  const layout = useMemo(() => layoutRoom(cabs), [cabs])
  const [focus, setFocus] = useState({ cab: null, item: null })
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight })
  const [added, setAdded] = useState(null)
  const [hint, setHint] = useState(true)
  const [facing, setFacing] = useState(-1)
  const view = useRef({ yaw: 0, pitch: -0.1, sy: 0, sp: -0.1, orbit: 0, lift: 0 })
  const rootRef = useRef()
  const [ok] = useState(webglOk)
  // phones and small tablets get the lighter finish
  const [light] = useState(() => Math.min(window.screen?.width || 9999, window.screen?.height || 9999) < 820 || (navigator.hardwareConcurrency || 8) <= 4)

  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', on)
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('resize', on); document.body.style.overflow = prev }
  }, [])

  const portrait = size.h > size.w
  // How far back the camera must stand for something w wide and h tall to fill
  // the screen, leaving room for the panel at the bottom on a phone
  const fitDist = useCallback((w, h) => {
    const vf = Math.tan(THREE.MathUtils.degToRad(FOV_CLOSE / 2))
    const hf = vf * (size.w / size.h)
    return Math.max(w / 2 / hf, h / 2 / (vf * (portrait ? 0.62 : 0.86)))
  }, [size.w, size.h, portrait])

  const shot = useMemo(() => {
    const f = focus
    const fovRoom = FOV_ROOM[portrait ? 1 : 0]
    if (f.intro) return { kind: 'intro', pos: new THREE.Vector3(0, EYE, layout.frontZ - 0.75), look: new THREE.Vector3(0, 1.25, layout.backZ), fov: fovRoom, dur: 10 }
    if (f.cab == null) return { kind: 'room', pos: layout.eye, look: layout.eye, fov: fovRoom, dur: f.fromIntro ? 2600 : 1300 }
    const c = layout.placed[f.cab], u = c.u
    if (f.item == null) {
      // straight in front; on a phone the width fills the screen and the
      // visitor drags up and down for the rest
      const d = portrait ? fitDist(u.W + 0.12, 0) : fitDist(u.W + 0.3, u.inH + 0.3)
      const ty = u.base + u.inH / 2 - (portrait ? 0.05 : 0.08)
      return { kind: 'cab', pos: toWorld(c, 0, ty + 0.12, u.D / 2 + d), look: toWorld(c, 0, ty, 0), fov: FOV_CLOSE, dur: 1500 }
    }
    // up close to a toy, from the angle its photo was taken from, framed to its real size
    const item = cabs[f.cab].items[f.item], slot = cabs[f.cab].slots.list[f.item]
    const v = viewOf(item)
    const lean = v.side ? 0.05 : Math.max(0.1, v.lean)        // side-on photos: at eye level
    const frame = Math.max(0.3, Math.min(sizeOf(item) * 1.45, slot.w * 1.4, 0.95))
    const y = shelfY(u, slot.shelf) + Math.min(u.rowH * 0.4, sizeOf(item) * 0.3)
    const d = fitDist(frame, frame * 0.75) + 0.06
    return { kind: 'toy', pos: toWorld(c, slot.x, y + d * Math.sin(lean) * 0.8, d * Math.cos(lean)), look: toWorld(c, slot.x, y - (portrait ? 0.12 : 0.02), 0), fov: FOV_CLOSE, dur: 1100 }
  }, [focus, layout, fitDist, portrait, cabs])

  // Opens at the door and walks in
  useEffect(() => {
    setFocus({ cab: null, item: null, intro: true })
    const t = setTimeout(() => setFocus({ cab: null, item: null, fromIntro: true }), 350)
    return () => clearTimeout(t)
  }, [])
  useEffect(() => { const t = setTimeout(() => setHint(false), 7000); return () => clearTimeout(t) }, [])

  const openCab = useCallback(i => {
    setHint(false)
    // coming back out, the visitor faces what they just looked at
    const c = layout.placed[i], v = view.current
    if (c) { const a = yawTo(layout, c.x, c.z); v.yaw = v.sy = v.sy + wrap(a - v.sy); v.pitch = v.sp = -0.1 }
    setFocus({ cab: i, item: null })
  }, [layout])
  const pick = useCallback((cabI, idx) => {
    if (focus.cab === cabI) setFocus({ cab: cabI, item: idx })
    else openCab(cabI)
  }, [focus.cab, openCab])
  const back = () => setFocus(f => f.item != null ? { cab: f.cab, item: null } : { cab: null, item: null })
  const close = () => { if (window.history.length > 1) window.history.back(); else navigate('/') }
  const turnBy = dir => { const v = view.current; setHint(false); v.yaw = Math.round(v.yaw / (Math.PI / 2)) * (Math.PI / 2) + dir * Math.PI / 2 }
  const setCursor = useCallback(on => { if (rootRef.current) rootRef.current.style.cursor = on ? 'pointer' : '' }, [])

  // Drag to look round the room; at a bookcase or cabinet, drag to step a
  // little to the side (and, on a phone, up and down it)
  const drag = useRef(null)
  const onDown = e => { const v = view.current; drag.current = { x: e.clientX, y: e.clientY, yaw: v.yaw, pitch: v.pitch, orbit: v.orbit, lift: v.lift } }
  const onMove = e => {
    if (!drag.current) return
    const v = view.current, d = drag.current
    const dx = e.clientX - d.x, dy = e.clientY - d.y
    if (focus.cab == null) {
      v.yaw = d.yaw - dx / size.w * (portrait ? 2.0 : 2.6)
      v.pitch = THREE.MathUtils.clamp(d.pitch + dy / size.h * 1.3, -0.6, 0.4)
      if (Math.abs(dx) > 30) setHint(false)
    } else {
      v.orbit = THREE.MathUtils.clamp(d.orbit - dx / size.w * 1.4, -0.45, 0.45)
      if (focus.item == null && portrait) {
        const u = layout.placed[focus.cab].u
        const reach = Math.max(0, u.inH / 2 - 0.35)
        v.lift = THREE.MathUtils.clamp(d.lift + dy / size.h * u.inH, -reach, reach)
      }
    }
  }
  const onUp = () => { drag.current = null }
  useEffect(() => { const v = view.current; v.orbit = 0; v.lift = 0 }, [focus.cab, focus.item])
  useEffect(() => {
    const key = e => {
      if (focus.cab != null) { if (e.key === 'Escape') back(); return }
      if (e.key === 'ArrowLeft') turnBy(-1)
      if (e.key === 'ArrowRight') turnBy(1)
      if (e.key === 'Enter' && facing >= 0) openCab(facing)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  const cab = focus.cab != null ? cabs[focus.cab] : null
  const item = cab && focus.item != null ? cab.items[focus.item] : null
  const ahead = focus.cab == null && facing >= 0 ? cabs[facing] : null
  const add = p => { addToCart(p, 1); setAdded(p.id); setTimeout(() => setAdded(a => a === p.id ? null : a), 1800) }

  if (!ok) return (
    <div className="sr-root sr-fallback"><ShowroomStyles />
      <p>Your browser can't show the 3D showroom.</p>
      <button className="sr-btn" onClick={() => navigate('/products')}>Browse all toys</button>
    </div>
  )

  return (
    <div ref={rootRef} className="sr-root" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}>
      <ShowroomStyles />
      {!loading && cabs.length > 0 && (
        <Canvas className="sr-canvas" dpr={[1, light ? 1.5 : 1.75]} shadows camera={{ fov: FOV_ROOM[portrait ? 1 : 0], near: 0.03, far: 60, position: [0, EYE, 3] }}
          gl={{ antialias: true, powerPreference: 'high-performance', toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 0.95 }}>
          <Scene cabs={cabs} layout={layout} focus={focus} onCabinet={openCab} onPick={pick} shot={shot} view={view} light={light}
            onFacing={setFacing} setCursor={setCursor} />
        </Canvas>
      )}
      <div className="sr-vignette" />
      {(loading || !cabs.length) && <div className="sr-wait">{loading ? 'Opening the showroom…' : 'The showroom is empty for now.'}</div>}

      <div className="sr-top">
        {focus.cab != null
          ? <button className="sr-round" onClick={back} aria-label="Back"><ArrowLeft size={20} /></button>
          : <span className="sr-title">The Showroom</span>}
        <div style={{ display: 'flex', gap: 10 }}>
          <button className="sr-round sr-bag" onClick={() => navigate('/cart')} aria-label="Your bag">
            <ShoppingBag size={19} />{cartCount > 0 && <i>{cartCount}</i>}
          </button>
          <button className="sr-round" onClick={close} aria-label="Leave the showroom"><X size={20} /></button>
        </div>
      </div>

      {focus.cab == null && !loading && cabs.length > 0 && (
        <>
          <button className="sr-round sr-turn l" onClick={() => turnBy(-1)} aria-label="Turn left"><ChevronLeft size={22} /></button>
          <button className="sr-round sr-turn r" onClick={() => turnBy(1)} aria-label="Turn right"><ChevronRight size={22} /></button>
        </>
      )}
      {hint && focus.cab == null && !loading && (
        <div className="sr-hint"><Hand size={16} /> Drag to look around · tap a shelf to look closer</div>
      )}
      {ahead && (
        <button className="sr-ahead" key={'a' + facing} onClick={() => openCab(facing)}>
          <span><b>{ahead.title}</b>{ahead.part ? ' · continued' : ''} · {ahead.items.length} set{ahead.items.length === 1 ? '' : 's'}</span>
          <em>Look closer <ChevronRight size={15} /></em>
        </button>
      )}

      {/* A bookcase or cabinet is open: what is in it */}
      {cab && !item && (
        <div className="sr-panel" key={'c' + focus.cab}>
          <div className="sr-panel-h">
            <div><div className="sr-k">Choose your toy</div><div className="sr-h">{cab.title}</div></div>
            <span className="sr-count">{cab.items.length} set{cab.items.length === 1 ? '' : 's'}</span>
          </div>
          <div className="sr-list">
            {cab.items.map((p, i) => (
              <button key={p.id} className={'sr-chip' + (isSoldOut(p) ? ' out' : '')} onClick={() => pick(focus.cab, i)}>
                <img src={readyCutout(p.photo_url) || sizedPhoto(p.photo_url, 320)} alt="" />
                <span className="sr-chip-n">{p.name}</span>
                <span className="sr-chip-p">{isSoldOut(p) ? 'Sold out' : money(effPrice(p))}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* A toy is picked: its card */}
      {item && (
        <div className="sr-panel sr-card" key={'t' + item.id}>
          <div className="sr-card-top">
            <div style={{ minWidth: 0 }}>
              <div className="sr-k">{cab.title}{item.pieces ? ` · ${item.pieces} pcs` : ''}</div>
              <div className="sr-h">{item.name}</div>
            </div>
            <div className="sr-price">
              {onSale(item) && <s>{money(item.sell_price)}</s>}
              <b>{money(effPrice(item))}</b>
            </div>
          </div>
          <div className="sr-meta">
            {item.age_range && <span>Age {item.age_range}</span>}
            {isSoldOut(item) ? <span className="out">Sold out</span> : Number(item.stock_qty) <= 3 ? <span className="low">Only {item.stock_qty} left</span> : <span>In stock</span>}
          </div>
          <div className="sr-actions">
            <button className="sr-btn ghost" onClick={() => navigate(`/product/${item.id}`)}>View details <ChevronRight size={16} /></button>
            <button className="sr-btn" disabled={isSoldOut(item)} onClick={() => add(item)}>
              <ShoppingBag size={16} /> {added === item.id ? 'Added to bag' : isSoldOut(item) ? 'Sold out' : 'Add to bag'}
            </button>
          </div>
          <div className="sr-steps">
            <button disabled={focus.item === 0} onClick={() => pick(focus.cab, focus.item - 1)}>‹ Previous</button>
            <span>{focus.item + 1} of {cab.items.length}</span>
            <button disabled={focus.item === cab.items.length - 1} onClick={() => pick(focus.cab, focus.item + 1)}>Next ›</button>
          </div>
        </div>
      )}
    </div>
  )
}

function ShowroomStyles() {
  return <style>{`
    .sr-root{ position:fixed; inset:0; z-index:400; background:${BG}; color:#f3e6cf; font-family:Poppins,system-ui,sans-serif; touch-action:none; user-select:none; -webkit-user-select:none; }
    .sr-canvas{ position:absolute !important; inset:0; }
    .sr-vignette{ position:absolute; inset:0; pointer-events:none; background:radial-gradient(ellipse at 50% 48%, rgba(0,0,0,0) 58%, rgba(0,0,0,.28) 100%); }
    .sr-wait{ position:absolute; inset:0; display:flex; align-items:center; justify-content:center; color:#5b4a3c; font-size:14px; letter-spacing:.5px; }
    .sr-fallback{ display:flex; flex-direction:column; align-items:center; justify-content:center; gap:14px; color:#3a2c23; }
    .sr-top{ position:absolute; top:0; left:0; right:0; display:flex; align-items:center; justify-content:space-between; padding:calc(env(safe-area-inset-top) + 14px) 16px 14px; pointer-events:none; }
    .sr-top > *{ pointer-events:auto; }
    .sr-title{ font-weight:800; font-size:15px; letter-spacing:2px; text-transform:uppercase; color:#fff; text-shadow:0 1px 3px rgba(0,0,0,.45), 0 2px 14px rgba(0,0,0,.35); }
    .sr-round{ width:42px; height:42px; border-radius:50%; border:1px solid rgba(243,230,207,.25); background:rgba(23,17,14,.55); color:#f3e6cf; display:flex; align-items:center; justify-content:center; cursor:pointer; backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px); }
    .sr-bag{ position:relative; }
    .sr-bag i{ position:absolute; top:-3px; right:-3px; min-width:18px; height:18px; padding:0 4px; border-radius:9px; background:#FFA500; color:#fff; font-style:normal; font-size:10.5px; font-weight:800; display:flex; align-items:center; justify-content:center; }
    .sr-turn{ position:absolute; top:50%; transform:translateY(-50%); width:44px; height:44px; opacity:.85; }
    .sr-turn.l{ left:12px; } .sr-turn.r{ right:12px; }
    .sr-hint{ position:absolute; left:50%; top:calc(env(safe-area-inset-top) + 70px); transform:translateX(-50%); display:flex; align-items:center; gap:8px; padding:10px 16px; border-radius:99px; background:rgba(23,17,14,.7); border:1px solid rgba(243,230,207,.2); font-size:13px; white-space:nowrap; backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px); animation:srHint .5s ease both .8s; }
    .sr-ahead{ position:absolute; left:50%; bottom:calc(env(safe-area-inset-bottom) + 22px); transform:translateX(-50%); display:flex; align-items:center; gap:14px; max-width:calc(100% - 32px); padding:9px 10px 9px 18px; border-radius:99px; border:1px solid rgba(243,230,207,.22); background:rgba(23,17,14,.72); color:#f3e6cf; font-family:inherit; font-size:13px; cursor:pointer; white-space:nowrap; backdrop-filter:blur(12px); -webkit-backdrop-filter:blur(12px); animation:srHint .35s ease both; }
    .sr-ahead span{ overflow:hidden; text-overflow:ellipsis; }
    .sr-ahead b{ color:#fff7ea; font-weight:700; }
    .sr-ahead em{ font-style:normal; display:flex; align-items:center; gap:2px; padding:7px 10px 7px 14px; border-radius:99px; background:linear-gradient(135deg,#FFA500,#ff7a00); color:#fff; font-weight:700; font-size:12.5px; }
    .sr-panel{ position:absolute; left:12px; right:12px; bottom:calc(env(safe-area-inset-bottom) + 12px); max-width:560px; margin:0 auto; padding:16px; border-radius:22px; background:rgba(30,22,18,.84); border:1px solid rgba(243,230,207,.16); box-shadow:0 20px 60px rgba(0,0,0,.35); backdrop-filter:blur(18px) saturate(1.2); -webkit-backdrop-filter:blur(18px) saturate(1.2); animation:srUp .45s cubic-bezier(.2,.8,.2,1) both .35s; touch-action:pan-x; }
    .sr-panel-h,.sr-card-top{ display:flex; align-items:flex-start; justify-content:space-between; gap:12px; margin-bottom:12px; }
    .sr-k{ font-size:10.5px; font-weight:700; letter-spacing:1.4px; text-transform:uppercase; color:#c9a77a; }
    .sr-h{ font-size:18px; font-weight:800; line-height:1.2; margin-top:3px; color:#fff7ea; }
    .sr-count{ font-size:12px; color:#c9a77a; border:1px solid rgba(201,167,122,.4); padding:3px 10px; border-radius:99px; white-space:nowrap; }
    .sr-list{ display:flex; gap:10px; overflow-x:auto; padding-bottom:4px; scrollbar-width:none; -webkit-overflow-scrolling:touch; }
    .sr-list::-webkit-scrollbar{ display:none; }
    .sr-chip{ flex:0 0 118px; display:flex; flex-direction:column; align-items:center; gap:4px; padding:10px 8px; border-radius:14px; border:1px solid rgba(243,230,207,.14); background:rgba(243,230,207,.06); color:#f3e6cf; cursor:pointer; font-family:inherit; text-align:center; }
    .sr-chip:hover{ background:rgba(243,230,207,.12); }
    .sr-chip img{ width:84px; height:64px; object-fit:contain; }
    .sr-chip.out img{ opacity:.45; filter:grayscale(.6); }
    .sr-chip-n{ font-size:11.5px; font-weight:600; line-height:1.25; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; min-height:29px; }
    .sr-chip-p{ font-size:12px; font-weight:800; color:#ffb547; }
    .sr-chip.out .sr-chip-p{ color:#9b8f80; }
    .sr-price{ text-align:right; white-space:nowrap; }
    .sr-price b{ display:block; font-size:20px; font-weight:800; color:#ffb547; }
    .sr-price s{ font-size:12px; color:#9b8f80; }
    .sr-meta{ display:flex; gap:8px; flex-wrap:wrap; margin-bottom:14px; }
    .sr-meta span{ font-size:11.5px; padding:3px 10px; border-radius:99px; background:rgba(243,230,207,.08); color:#e7d8bd; }
    .sr-meta .low{ color:#ffb547; } .sr-meta .out{ color:#ff8a7a; }
    .sr-actions{ display:grid; grid-template-columns:1fr 1.3fr; gap:10px; }
    .sr-btn{ display:inline-flex; align-items:center; justify-content:center; gap:7px; height:48px; padding:0 18px; border-radius:14px; border:none; background:linear-gradient(135deg,#FFA500,#ff7a00); color:#fff; font-weight:700; font-size:14.5px; font-family:inherit; cursor:pointer; }
    .sr-btn{ white-space:nowrap; }
    .sr-btn.ghost{ background:rgba(243,230,207,.08); color:#f3e6cf; border:1px solid rgba(243,230,207,.2); }
    .sr-btn:disabled{ opacity:.45; cursor:default; }
    .sr-steps{ display:flex; align-items:center; justify-content:space-between; margin-top:12px; font-size:12px; color:#9b8f80; }
    .sr-steps button{ background:none; border:none; color:#e7d8bd; font-family:inherit; font-size:12.5px; font-weight:600; cursor:pointer; padding:4px 2px; }
    .sr-steps button:disabled{ opacity:.3; cursor:default; }
    @keyframes srUp{ from{ opacity:0; transform:translateY(18px); } to{ opacity:1; transform:none; } }
    @keyframes srHint{ from{ opacity:0; transform:translate(-50%,12px); } to{ opacity:1; transform:translate(-50%,0); } }
    @media (min-width:900px){ .sr-panel{ left:auto; right:28px; bottom:28px; width:440px; } }
  `}</style>
}
