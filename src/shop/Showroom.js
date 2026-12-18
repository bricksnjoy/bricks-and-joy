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
import { readyCutout } from './Showcase'
import REPLICAS from './replicas.json'

// ── The 3D showroom ─────────────────────────────────────────────────────────────
// A bright, modern living room kept as a showroom, seen as if standing in it:
// drag to look round, or pick a collection and the camera walks up to it. Each
// collection has its own display, the way collectors keep them at home: the
// cars one to a shelf in tall white bookcases, side-on; the bouquets in white
// ceramic vases, two to a floating shelf; the botanicals on staggered shelves;
// the bikes in a row on an oak sideboard; the planes on a long low plinth; the
// display pieces on plinths under acrylic covers; the buildings on a sideboard,
// the framed one hung above it. Tap a toy and the camera comes in close and its
// card comes up: price, Add to bag, the full page.
//
// Every toy is a solid 3D model at its real size, made ahead of time from its
// photos and the size LEGO gives for the built set (scripts/make-replicas.py,
// public/room3d/toys). The sofa, chair, plant and vases are real 3D models
// (public/room3d, see CREDITS.txt there); the room and furniture are built
// here. Light is worked out as in a real room: the sun through the glazing,
// ceiling spots on each wall casting the toys' shadows, the bookcases lit from
// inside, corners and creases darkened (ambient occlusion). This file, three.js
// and the models load only when the showroom is opened.

const CEIL = 2.8
const EYE = 1.58
const BOARD = 0.018
const HEAD = 2.5                                   // top of the glazing
const WINW = 3.3                                   // the glazed part of the left wall
const FOV_ROOM = [60, 72]                          // landscape, portrait
const FOV_CLOSE = 46
const BG = '#d8d2c8'
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))

// ── How big each toy is ─────────────────────────────────────────────────────────
// From its 3D replica when it has one (its real size); else its longest side
// from the listing, or a guess from its collection and piece count, and it
// stands as its cut-out photo.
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
  const cat = p.category || '', n = Number(p.pieces) || 0
  const cube = n ? Math.cbrt(n) : 0
  const guess = /f1|formula/i.test(cat) ? 0.62 : /mini|speed/i.test(cat) ? 0.18 : /bouquet/i.test(cat) ? 0.38 : (cube ? 0.03 * cube : 0.3)
  const listed = listedSize(p.dimensions)
  return clamp(listed && listed > guess * 0.45 && listed < guess * 2.2 ? listed : guess, 0.1, 1.1)
}
function measure(p) {
  const r = REPLICAS[p.id]
  if (r) return { a: r.size[0], h: r.size[1], d: r.size[2], cx: (r.x[0] + r.x[1]) / 2, cz: (r.z[0] + r.z[1]) / 2, foot: r.foot, view: r.view, rep: r }
  const s = sizeOf(p)
  return { a: s, h: s * 0.7, d: 0.04, cx: 0, cz: 0, foot: 0, view: 'card', rep: null }
}
// how much a toy is made smaller to fit its place (never larger than life)
const fitK = (m, s) => Math.min(1, s.w / Math.max(m.a, 1e-3), s.h / Math.max(m.h, 1e-3), s.d / Math.max(m.d, 1e-3))
// how far a bouquet's stems go down into its vase
const sinkOf = (m, k, v) => Math.min(v.h * 0.78, m.h * k * 0.26)

// ── Which display each collection gets ──────────────────────────────────────────
const DISPLAYS = [
  [/bouquet/i, 'vases'],
  [/botanic|plant|flower|bonsai|orchid|succulent|garden/i, 'floating'],
  [/mini|micro/i, 'ledge'],
  [/motor|bike/i, 'sideboard'],
  [/air|plane|jet|space|shuttle|rocket/i, 'console'],
  [/build|architect|city|house|landmark|skyline/i, 'buildings'],
  [/car|racing|racer|f1|formula|truck|vehicle|speed/i, 'bookcase'],
]
const CAP = { bookcase: 7, vases: 8, floating: 6, ledge: 3, sideboard: 4, console: 3, buildings: 4, plinths: 5 }
const typeOf = cat => (DISPLAYS.find(([re]) => re.test(cat)) || [0, 'plinths'])[1]

const shelfY = (u, s) => u.base + (u.shelves - 1 - s) * u.rowH

// Toys in a row along the top of a sideboard or plinth, spread evenly
function rowOn(ms, { H, D, minW, maxW, gap, maxA, h = 0.9 }) {
  let ws = ms.map(m => Math.min(m.a, maxA))
  const sum = ws.reduce((s, w) => s + w, 0)
  const shrink = Math.min(1, (maxW - gap * (ms.length + 1)) / Math.max(sum, 1e-3))
  ws = ws.map(w => w * shrink)
  const W = clamp(ws.reduce((s, w) => s + w, 0) + gap * (ms.length + 1), minW, maxW)
  const g = (W - ws.reduce((s, w) => s + w, 0)) / (ms.length + 1)
  let x = -W / 2 + g
  const slots = ws.map(w => { const s = { x: x + w / 2, y: H, z: 0, w: w + 0.002, h, d: D - 0.03 }; x += w + g; return s })
  return { W, slots }
}

// Each display: what it holds, where each toy stands (in its own space: x
// across, y up, z out from the wall, the middle of its footprint at 0), how
// wide and deep it is, and the part of it the camera frames
const BUILD = {
  // a tall white bookcase, a car to a shelf; the angled photos low down, where they are seen from above
  bookcase(d) {
    const idx = d.items.map((_, i) => i).sort((i, j) => (d.ms[i].view === 'angled') - (d.ms[j].view === 'angled') || i - j)
    const items = idx.map(i => d.items[i]), ms = idx.map(i => d.ms[i])
    const n = items.length, shelves = Math.max(6, n)
    const u = { W: 0.8, D: 0.4, H: 2.02, base: 0.08, top: 0.025, side: 0.018, shelves }
    u.inH = u.H - u.base - u.top; u.rowH = u.inH / shelves; u.inW = u.W - 2 * u.side
    const slots = items.map((_, i) => {
      const s = shelves - n + i
      return { shelf: s, x: 0, y: shelfY(u, s), z: 0.012, w: u.inW - 0.03, h: u.rowH - BOARD - 0.014, d: u.D - 0.06 }
    })
    return { items, ms, u, slots, W: u.W, D: u.D, empty: [...Array(shelves - n).keys()], frame: { x0: -u.W / 2, x1: u.W / 2, y0: 0.04, y1: u.H + 0.02 } }
  },
  // floating shelves, two white ceramic vases to a shelf, in columns of two
  vases(d) {
    const n = d.items.length, cols = n > 4 ? 2 : 1
    const nShelves = Math.ceil(n / 2), rows = Math.ceil(nShelves / cols)
    const SL = 0.98, GX = 0.22
    const step = rows > 2 ? 0.62 : 0.76, y0 = rows > 2 ? 0.6 : 0.86
    const shelves = Array.from({ length: nShelves }, (_, k) => {
      const r = Math.floor(k / cols), c = k % cols
      return { x: cols > 1 ? (c - 0.5) * (SL + GX) : 0, y: y0 + (rows - 1 - r) * step, w: SL, d: 0.24 }
    })
    const VH = [0.2, 0.165, 0.215, 0.18], VR = [0.062, 0.08, 0.056, 0.072]
    const slots = d.items.map((_, i) => {
      const sh = shelves[i >> 1], two = (i >> 1) * 2 + 1 < n
      return { x: sh.x + (two ? ((i & 1) - 0.5) * 0.48 : 0), y: sh.y, z: 0, w: 0.5, h: step - 0.06, d: 0.7, vase: { h: VH[i % 4], r: VR[i % 4], kind: i } }
    })
    const W = cols * SL + (cols - 1) * GX
    return { shelves, slots, W, D: 0.24, frame: { x0: -W / 2, x1: W / 2, y0: y0 - 0.1, y1: y0 + (rows - 1) * step + 0.66 } }
  },
  // staggered floating shelves, two pots to each, the tallest lowest
  floating(d) {
    const idx = d.items.map((_, i) => i).sort((i, j) => d.ms[j].h - d.ms[i].h)
    const items = idx.map(i => d.items[i]), ms = idx.map(i => d.ms[i])
    const n = items.length, SL = 0.96, shelves = [], slots = []
    let y = 0.9
    for (let r = 0; r * 2 < n; r++) {
      const x = r % 2 ? 0.13 : -0.13, row = [r * 2, r * 2 + 1].filter(i => i < n)
      shelves.push({ x, y, w: SL, d: 0.26 })
      let top = 0
      row.forEach((i, j) => {
        const s = { x: x + (row.length > 1 ? (j - 0.5) * 0.46 : 0), y, z: 0, w: 0.44, h: 0.56, d: 0.34 }
        slots.push(s); top = Math.max(top, ms[i].h * fitK(ms[i], s))
      })
      y += top + 0.15
    }
    const W = SL + 0.26
    return { items, ms, shelves, slots, W, D: 0.26, frame: { x0: -W / 2, x1: W / 2, y0: 0.78, y1: y - 0.04 } }
  },
  // one short oak shelf on the wall, a few books at its end
  ledge(d) {
    const n = d.items.length, gap = 0.08
    const ws = d.ms.map(m => Math.min(m.a, 0.5))
    const W = Math.max(0.8, ws.reduce((s, w) => s + w, 0) + gap * (n + 1) + 0.3)
    const y = 1.34
    let x = -W / 2 + gap
    const slots = ws.map(w => { const s = { x: x + w / 2, y, z: 0, w: w + 0.002, h: 0.4, d: 0.3 }; x += w + gap; return s })
    return { shelves: [{ x: 0, y, w: W, d: 0.22, oak: true }], slots, W, D: 0.22, books: { x: W / 2 - 0.14, y }, frame: { x0: -W / 2, x1: W / 2, y0: y - 0.1, y1: y + 0.32 } }
  },
  // a low oak sideboard, the bikes side-on along it, a print above
  sideboard(d) {
    const H = 0.74, D = 0.46
    const row = rowOn(d.ms, { H, D, minW: 1.6, maxW: 2.6, gap: 0.1, maxA: 0.6, h: 0.7 })
    const top = Math.max(...d.ms.map((m, i) => m.h * fitK(m, row.slots[i])))
    return { slots: row.slots, W: row.W, D, H, art: true, frame: { x0: -row.W / 2, x1: row.W / 2, y0: 0.42, y1: H + top + 0.12 } }
  },
  // the same sideboard; a framed piece hangs on the wall above it
  buildings(d) {
    const H = 0.74, D = 0.46, wallI = [], tableI = []
    d.ms.forEach((m, i) => (m.d < 0.07 && m.view === 'front' ? wallI : tableI).push(i))
    const row = rowOn(tableI.map(i => d.ms[i]), { H, D, minW: 1.5, maxW: 2.6, gap: 0.14, maxA: 0.75, h: 0.7 })
    const slots = []
    tableI.forEach((i, k) => { slots[i] = row.slots[k] })
    wallI.forEach((i, k) => { slots[i] = { x: (k - (wallI.length - 1) / 2) * 0.62, y: 1.3, z: 0, w: 0.56, h: 0.62, d: 0.08, wall: true } })
    return { slots, W: row.W, D, H, art: !wallI.length, frame: { x0: -row.W / 2, x1: row.W / 2, y0: 0.42, y1: wallI.length ? 1.92 : 1.5 } }
  },
  // a long, low white plinth for the planes
  console(d) {
    const H = 0.56, D = 0.64
    const row = rowOn(d.ms, { H, D, minW: 1.6, maxW: 2.8, gap: 0.12, maxA: 1.2, h: 0.8 })
    const top = Math.max(...d.ms.map((m, i) => m.h * fitK(m, row.slots[i])))
    return { slots: row.slots, W: row.W, D, H, frame: { x0: -row.W / 2, x1: row.W / 2, y0: 0.3, y1: H + top + 0.12 } }
  },
  // a white plinth each, under an acrylic cover
  plinths(d) {
    const ps = d.ms.map(m => ({ pw: clamp(Math.max(m.a, m.d) + 0.1, 0.34, 0.52), ph: clamp(1.12 - m.h * 0.6, 0.74, 0.98) }))
    const gap = 0.2, W = ps.reduce((s, p) => s + p.pw, 0) + gap * (ps.length - 1)
    const D = Math.max(...ps.map(p => p.pw))
    let x = -W / 2
    const slots = d.ms.map((m, i) => {
      const p = ps[i]
      const s = { x: x + p.pw / 2, y: p.ph, z: -D / 2 + p.pw / 2, w: p.pw - 0.07, h: 0.52, d: p.pw - 0.07, plinth: p }
      x += p.pw + gap
      return s
    })
    return { slots, W, D, frame: { x0: -W / 2, x1: W / 2, y0: 0.55, y1: 1.6 } }
  },
}

function makeDisplays(products) {
  const byCat = new Map()
  products.forEach(p => {
    const c = (p.category || 'More to discover').trim()
    if (!byCat.has(c)) byCat.set(c, [])
    byCat.get(c).push(p)
  })
  const out = []
  ;[...byCat.entries()].sort((a, b) => b[1].length - a[1].length).forEach(([title, list]) => {
    const type = typeOf(title), cap = CAP[type]
    const sorted = [...list].sort((a, b) => (isSoldOut(a) - isSoldOut(b)) || effPrice(b) - effPrice(a))
    for (let i = 0; i < sorted.length && out.length < 16; i += cap) {
      const items = sorted.slice(i, i + cap)
      const d = { title, type, part: i / cap, items, ms: items.map(measure) }
      out.push(Object.assign(d, BUILD[type](d)))
    }
  })
  return out
}

// ── The room: each wall has its displays ─────────────────────────────────────────
// Ahead, the bookcases of cars with the botanicals and the bouquets either side;
// on the right, the display pieces and the buildings, the door beyond; behind,
// the bikes and the small cars; on the left, the planes, then the glazing with
// the sofa and a chair before it.
const WALL = { floating: 'back', bookcase: 'back', vases: 'back', plinths: 'right', buildings: 'right', ledge: 'front', sideboard: 'front', console: 'left' }
const RANK = { floating: 0, bookcase: 1, vases: 2, plinths: 0, buildings: 1, ledge: 0, sideboard: 1, console: 0 }
function layoutRoom(ds) {
  const walls = { back: [], right: [], front: [], left: [] }
  ds.forEach((d, i) => walls[WALL[d.type]].push(i))
  Object.values(walls).forEach(l => l.sort((a, b) => RANK[ds[a].type] - RANK[ds[b].type] || a - b))
  const gapOf = (a, b) => (ds[a].type === 'bookcase' && ds[b].type === 'bookcase' ? 0.02 : 0.5)
  // the left edge of each display along its wall, from 0
  const run = l => { let s = 0; return { at: l.map((i, k) => { if (k) s += gapOf(l[k - 1], i); const a = s; s += ds[i].W; return a }), len: s } }
  const R = {}; Object.entries(walls).forEach(([w, l]) => { R[w] = run(l) })
  // ahead: the bookcases in the middle
  const bl = walls.back
  const bc = bl.map((i, k) => (ds[i].type === 'bookcase' ? k : -1)).filter(k => k >= 0)
  const mid = bc.length ? (R.back.at[bc[0]] + R.back.at[bc[bc.length - 1]] + ds[bl[bc[bc.length - 1]]].W) / 2 : R.back.len / 2
  const half = Math.max(mid, R.back.len - mid) + 0.35
  const roomW = Math.max(8.2, 2 * half, 2 * R.front.len + 0.8)
  const roomD = Math.max(7.2, R.right.len + 2.3, R.left.len + WINW + 1.9)
  const backZ = -roomD / 2, frontZ = roomD / 2, L = -roomW / 2, Rx = roomW / 2
  const placed = []
  bl.forEach((i, k) => { placed[i] = { x: R.back.at[k] - mid + ds[i].W / 2, z: backZ + ds[i].D / 2 + 0.002, ry: 0 } })
  // on the right, from the back
  walls.right.forEach((i, k) => { placed[i] = { x: Rx - ds[i].D / 2 - 0.002, z: backZ + 0.4 + R.right.at[k] + ds[i].W / 2, ry: -Math.PI / 2 } })
  // behind, to the right of the sofa
  const fc = (-0.2 + Rx - 0.3) / 2
  walls.front.forEach((i, k) => { const a = R.front.at[k] - R.front.len / 2 + ds[i].W / 2; placed[i] = { x: fc - a, z: frontZ - ds[i].D / 2 - 0.002, ry: Math.PI } })
  // on the left, from the back corner (a plant stands in it)
  walls.left.forEach((i, k) => { placed[i] = { x: L + ds[i].D / 2 + 0.002, z: backZ + 0.95 + R.left.at[k] + ds[i].W / 2, ry: Math.PI / 2 } })
  const leftEnd = walls.left.length ? backZ + 0.95 + R.left.len : backZ + 0.6
  const w0 = Math.max(leftEnd + 0.55, Math.min(-WINW / 2, frontZ - 0.5 - WINW))
  const win = [w0, Math.min(frontZ - 0.45, w0 + WINW)]
  const rightEnd = walls.right.length ? backZ + 0.4 + R.right.len : backZ
  placed.forEach((p, i) => { p.i = i; p.wall = WALL[ds[i].type] })
  return {
    placed, roomW, roomD, backZ, frontZ, L, R: Rx, win, doorZ: frontZ - 0.8, rightEnd,
    sofa: { x: L + 2.5, z: frontZ - 1.28 },
    eye: new THREE.Vector3(0.45, EYE, 0.15),
  }
}

// A point given in a display's own space, in the room's space
function toWorld(cab, x, y, z) {
  const c = Math.cos(cab.ry), s = Math.sin(cab.ry)
  return new THREE.Vector3(cab.x + x * c + z * s, y, cab.z - x * s + z * c)
}
// The way the visitor faces to look at a point from where they stand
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
  g.fillStyle = '#c9a274'; g.fillRect(0, 0, w, h)
  if (up) { g.translate(w, 0); g.rotate(Math.PI / 2) }
  for (let i = 0; i < 240; i++) {
    const y = r() * h, a = 0.05 + r() * 0.12, amp = 1 + r() * 5, f = 0.003 + r() * 0.008
    g.strokeStyle = r() < 0.55 ? `rgba(122,80,44,${a})` : `rgba(238,210,165,${a})`
    g.lineWidth = 0.5 + r() * 2
    g.beginPath(); for (let x = 0; x <= w; x += 8) g.lineTo(x, y + Math.sin(x * f + i) * amp); g.stroke()
  }
  for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(140,96,55,${r() * 0.14})`; g.fillRect(r() * w, r() * h, 2 + r() * 7, 0.8) }
}, { repeat: true }))

// Fluted oak, for the sideboard doors: rounded reeds side by side
const flutedTex = () => once('fluted', () => paint(256, 256, (g, w, h) => {
  const r = seeded(11)
  g.fillStyle = '#c59e72'; g.fillRect(0, 0, w, h)
  for (let i = 0; i < 160; i++) { g.strokeStyle = `rgba(${r() < 0.5 ? '120,80,45' : '240,214,170'},${0.05 + r() * 0.1})`; g.lineWidth = 0.6 + r() * 1.4; const x = r() * w; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + (r() - 0.5) * 6, h); g.stroke() }
  const n = 8, rw = w / n
  for (let i = 0; i < n; i++) {
    const gr = g.createLinearGradient(i * rw, 0, (i + 1) * rw, 0)
    gr.addColorStop(0, 'rgba(60,38,20,.42)'); gr.addColorStop(0.16, 'rgba(255,236,205,.06)'); gr.addColorStop(0.45, 'rgba(255,242,220,.24)')
    gr.addColorStop(0.8, 'rgba(120,80,45,.06)'); gr.addColorStop(1, 'rgba(60,38,20,.45)')
    g.fillStyle = gr; g.fillRect(i * rw, 0, rw, h)
  }
}, { repeat: true }))

// A ribbed wool rug
const rugTex = () => once('rug', () => paint(512, 512, (g, w, h) => {
  const r = seeded(3)
  g.fillStyle = '#ddd5c8'; g.fillRect(0, 0, w, h)
  for (let x = 0; x < w; x += 8) {
    const gr = g.createLinearGradient(x, 0, x + 8, 0)
    gr.addColorStop(0, 'rgba(90,75,60,.2)'); gr.addColorStop(0.5, 'rgba(255,252,245,.14)'); gr.addColorStop(1, 'rgba(90,75,60,.2)')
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

// The light from the strip under each shelf, falling down the back of a bookcase
const glowTex = shelves => once('glow' + shelves, () => paint(32, 512, (g, w, h) => {
  const k = h / shelves
  for (let i = 0; i < shelves; i++) {
    const v = g.createLinearGradient(0, i * k, 0, (i + 1) * k)
    v.addColorStop(0, '#ffffff'); v.addColorStop(0.22, '#a9a49c'); v.addColorStop(0.7, '#4c4844'); v.addColorStop(1, '#3a3734')
    g.fillStyle = v; g.fillRect(0, i * k, w, k)
  }
}))

// Wood floor, from a photograph (public/room3d), taken down to a pale oak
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
      px[i] = l + (px[i] - l) * 0.45 + 22; px[i + 1] = l + (px[i + 1] - l) * 0.45 + 20; px[i + 2] = l + (px[i + 2] - l) * 0.45 + 14
    }
    g.putImageData(d, 0, 0)
    t.image = c; t.needsUpdate = true
  }
  im.src = '/room3d/wood-diffuse.webp'
  return t
}

const shadowTex = () => once('shadow', () => paint(128, 128, (g) => blot(g, 64, 64, 64, 'rgba(30,22,16,0.7)')))

// What is outside the glazing: sky, a lawn, trees and a hedge, a bright day
const outsideTex = () => once('outside', () => paint(1024, 512, (g, w, h) => {
  const r = seeded(51)
  const v = g.createLinearGradient(0, 0, 0, h)
  v.addColorStop(0, '#8fb6dc'); v.addColorStop(0.45, '#cfe0ee'); v.addColorStop(0.6, '#e9eff0'); v.addColorStop(0.61, '#9db37f'); v.addColorStop(1, '#7f9a63')
  g.fillStyle = v; g.fillRect(0, 0, w, h)
  for (let i = 0; i < 8; i++) blot(g, r() * w, h * r() * 0.3, 60 + r() * 90, 'rgba(255,255,255,.45)')
  // trees across the lawn
  for (let i = 0; i < 26; i++) {
    const x = r() * w, y = h * (0.38 + r() * 0.2), rr = 30 + r() * 60
    for (let j = 0; j < 7; j++) blot(g, x + (r() - 0.5) * rr, y + (r() - 0.5) * rr * 0.8, rr * (0.5 + r() * 0.5), `rgba(${60 + r() * 40 | 0},${90 + r() * 40 | 0},${50 + r() * 30 | 0},${0.35 + r() * 0.3})`)
  }
  // a clipped hedge
  g.fillStyle = '#4f6a3c'; g.fillRect(0, h * 0.6, w, h * 0.06)
  for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '40,60,30' : '120,150,90'},${r() * 0.3})`; g.fillRect(r() * w, h * (0.6 + r() * 0.06), 3, 3) }
}))

// A print over the sideboard: warm shapes on cream paper
const artTex = () => once('art', () => paint(600, 420, (g, w, h) => {
  g.fillStyle = '#efe7da'; g.fillRect(0, 0, w, h)
  g.fillStyle = '#c56b46'; g.beginPath(); g.arc(w * 0.38, h * 0.62, h * 0.3, Math.PI, 0); g.lineTo(w * 0.38 + h * 0.3, h * 0.86); g.lineTo(w * 0.38 - h * 0.3, h * 0.86); g.fill()
  g.fillStyle = '#d9a95b'; g.beginPath(); g.arc(w * 0.64, h * 0.36, h * 0.15, 0, Math.PI * 2); g.fill()
  g.fillStyle = '#8f9a86'; g.fillRect(w * 0.58, h * 0.55, w * 0.18, h * 0.31)
  g.strokeStyle = '#2b2522'; g.lineWidth = 3; g.beginPath(); g.moveTo(w * 0.16, h * 0.86); g.bezierCurveTo(w * 0.4, h * 0.3, w * 0.7, h * 0.95, w * 0.86, h * 0.42); g.stroke()
}))

// Shared materials
const mats = () => once('mats', () => ({
  white: new THREE.MeshStandardMaterial({ color: '#f4f3ef', roughness: 0.48 }),
  lacquer: new THREE.MeshPhysicalMaterial({ color: '#f5f4f1', roughness: 0.32, clearcoat: 0.5, clearcoatRoughness: 0.2 }),
  matte: new THREE.MeshStandardMaterial({ color: '#efede8', roughness: 0.85 }),
  pins: new THREE.MeshStandardMaterial({ color: '#f4f3ef', map: pinTex(), roughness: 0.5 }),
  oak: new THREE.MeshStandardMaterial({ map: oakTex(false), roughness: 0.55 }),
  oakUp: new THREE.MeshStandardMaterial({ map: oakTex(true), roughness: 0.55 }),
  graphite: new THREE.MeshStandardMaterial({ color: '#232427', metalness: 0.5, roughness: 0.42 }),
  glass: new THREE.MeshStandardMaterial({ color: '#e4eeea', transparent: true, opacity: 0.06, roughness: 0.02, envMapIntensity: 1.2, depthWrite: false }),
  acrylic: new THREE.MeshPhysicalMaterial({ color: '#ffffff', transparent: true, opacity: 0.1, roughness: 0.02, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 2.2, depthWrite: false, side: THREE.DoubleSide }),
  acrylicEdge: new THREE.MeshPhysicalMaterial({ color: '#f2f7f5', transparent: true, opacity: 0.38, roughness: 0.05, envMapIntensity: 1.5, depthWrite: false }),
  led: new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3.6, 3) }),
  black: new THREE.MeshStandardMaterial({ color: '#141210', roughness: 0.6 }),
  linen: new THREE.MeshStandardMaterial({ color: '#d9d1c4', roughness: 1 }),
  stone: new THREE.MeshStandardMaterial({ color: '#dcd7cf', roughness: 0.3 }),
  wall: new THREE.MeshStandardMaterial({ color: '#f1eee9', roughness: 0.92, bumpMap: plasterTex(), bumpScale: 0.3 }),
  ceiling: new THREE.MeshStandardMaterial({ color: '#f5f3ef', roughness: 0.95, emissive: '#fbf6ee', emissiveIntensity: 0.16 }),
  trim: new THREE.MeshStandardMaterial({ color: '#f6f5f2', roughness: 0.45 }),
  bronze: new THREE.MeshStandardMaterial({ color: '#3b3029', metalness: 0.8, roughness: 0.35 }),
  brass: new THREE.MeshStandardMaterial({ color: '#b89457', metalness: 0.9, roughness: 0.3 }),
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

// ── The toys: their 3D models, loaded a few at a time ───────────────────────────
let active = 0
const waiting = []
function queued(run) {
  return new Promise(resolve => {
    const go = () => { active++; run(v => { active--; resolve(v); const next = waiting.shift(); if (next) next() }) }
    if (active < 6) go(); else waiting.push(go)
  })
}
const texCache = new Map()
function loadTexture(url) {
  if (!texCache.has(url)) texCache.set(url, queued(done => new THREE.TextureLoader().load(url,
    t => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; done(t) }, undefined, () => done(null))))
  return texCache.get(url)
}
const withMeshopt = l => l.setMeshoptDecoder(MeshoptDecoder)
const toyLoader = () => once('toyLoader', () => withMeshopt(new GLTFLoader()))
const repCache = new Map()
function loadReplica(r) {
  if (!repCache.has(r.glb)) repCache.set(r.glb, queued(done => {
    let scene = null, tex = null, left = 2
    const fin = () => { if (--left === 0) done(scene && tex ? { scene, tex } : null) }
    toyLoader().load(r.glb, g => { scene = g.scene; fin() }, undefined, fin)
    new THREE.TextureLoader().load(r.tex, t => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; tex = t; fin() }, undefined, fin)
  }))
  return repCache.get(r.glb)
}

// The toy's own colours, from its photo. The photo was taken from one side; the
// surfaces facing elsewhere (a car's roof, the ends of a bouquet) take its
// colours softened, so they read as paint rather than stretched pixels.
function toyMaterial(tex) {
  const m = new THREE.MeshPhysicalMaterial({
    map: tex, roughness: 0.4, metalness: 0, clearcoat: 0.3, clearcoatRoughness: 0.28,
    emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.05, envMapIntensity: 0.85,
  })
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjN;')
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvObjN = objectNormal;')
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjN;')
      .replace('#include <map_fragment>', `#ifdef USE_MAP
  float facing = smoothstep(0.22, 0.72, abs(normalize(vObjN).z));
  vec4 sharpC = texture2D(map, vMapUv);
  vec4 softC = texture2D(map, vMapUv, 3.5);
  diffuseColor *= mix(softC, sharpC, facing);
#endif`)
  }
  m.customProgramCacheKey = () => 'toy'
  return m
}

// White ceramic vases, glazed and matt, for the bouquets
const VASES = ['tall', 'round', 'flare', 'bottle']
function vaseProfile(shape, r, h) {
  const P = (a, b) => new THREE.Vector2(a * r, b * h)
  if (shape === 'round') return [P(0, 0), P(0.62, 0), P(0.86, 0.1), P(1, 0.36), P(0.94, 0.62), P(0.66, 0.86), P(0.6, 1), P(0.53, 1), P(0.56, 0.86), P(0.84, 0.62), P(0.9, 0.38), P(0, 0.38)]
  if (shape === 'flare') return [P(0, 0), P(0.64, 0), P(0.66, 0.04), P(0.6, 0.4), P(0.74, 0.78), P(1, 1), P(0.93, 1), P(0.68, 0.79), P(0.53, 0.4), P(0, 0.4)]
  if (shape === 'bottle') return [P(0, 0), P(0.88, 0), P(0.96, 0.05), P(1, 0.5), P(0.9, 0.7), P(0.58, 0.84), P(0.52, 1), P(0.45, 1), P(0.5, 0.84), P(0.85, 0.68), P(0.9, 0.5), P(0, 0.5)]
  return [P(0, 0), P(0.8, 0), P(0.86, 0.03), P(0.9, 0.5), P(0.86, 0.94), P(0.8, 1), P(0.73, 1), P(0.78, 0.94), P(0.8, 0.5), P(0, 0.5)]
}
function CeramicVase({ r, h, kind }) {
  const shape = VASES[kind % VASES.length], glazed = kind % 3 !== 1
  const geo = useMemo(() => new THREE.LatheGeometry(vaseProfile(shape, r, h), 72), [shape, r, h])
  useEffect(() => () => geo.dispose(), [geo])
  return (
    <mesh geometry={geo} castShadow receiveShadow raycast={() => null}>
      <meshPhysicalMaterial color={glazed ? '#f6f4f0' : '#ebe6dd'} roughness={glazed ? 0.16 : 0.62} clearcoat={glazed ? 0.9 : 0} clearcoatRoughness={0.1} envMapIntensity={glazed ? 1.1 : 0.6} />
    </mesh>
  )
}

function Blob({ w, d }) {
  return (
    <mesh position={[0, 0.0015, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[w, d, 1]} raycast={() => null} userData={{ noAO: true }}>
      <planeGeometry args={[1, 1]} />
      <meshBasicMaterial map={shadowTex()} transparent depthWrite={false} />
    </mesh>
  )
}

// A toy with no 3D model yet: its cut-out photo, standing
function Card({ p, s, onTap }) {
  const url = readyCutout(p.photo_url) || sizedPhoto(p.photo_url, 640)
  const [tex, setTex] = useState(null)
  useEffect(() => { let live = true; loadTexture(url).then(t => { if (live && t) setTex(t) }); return () => { live = false } }, [url])
  if (!tex?.image) return null
  const asp = tex.image.width / tex.image.height
  let w = Math.min(s.w * 0.9, 0.5), h = w / asp
  if (h > s.h) { h = s.h; w = h * asp }
  return (
    <mesh position={[0, h / 2 + 0.002, 0]} castShadow onClick={onTap}>
      <planeGeometry args={[w, h]} />
      <meshStandardMaterial map={tex} alphaTest={0.5} side={THREE.DoubleSide} roughness={0.5} />
    </mesh>
  )
}

function Toy({ p, m, s, D, onTap, picked }) {
  const [rep, setRep] = useState(null)
  useEffect(() => {
    if (!m.rep) return
    let live = true
    loadReplica(m.rep).then(r => { if (live && r) setRep(r) })
    return () => { live = false }
  }, [m.rep])
  const model = useMemo(() => {
    if (!rep) return null
    const root = rep.scene.clone(true), mat = toyMaterial(rep.tex)
    root.traverse(o => { if (o.isMesh) { o.material = mat; o.castShadow = true; o.receiveShadow = true } })
    return { root, mat }
  }, [rep])
  const out = isSoldOut(p)
  useEffect(() => {
    if (!model) return
    model.mat.color.set(out ? '#9c968f' : '#ffffff')
    model.mat.emissiveIntensity = picked ? 0.13 : 0.05
  }, [model, out, picked])
  useEffect(() => { if (model) dirtyShadows(); return () => model?.mat.dispose() }, [model])

  const k = fitK(m, s), v = s.vase
  const lift = v ? v.h - sinkOf(m, k, v) : 0
  const ox = -(v ? m.foot : m.cx) * k, oz = -m.cz * k
  const z = s.wall ? -D / 2 + m.d * k / 2 + 0.004 : s.z
  const tap = e => { if (e.delta > 8) return; e.stopPropagation(); onTap() }
  return (
    <group position={[s.x, s.y, z]} rotation={[0, s.turn || 0, 0]}>
      {!s.wall && <Blob w={v ? v.r * 3.4 : m.a * k * 1.05} d={v ? v.r * 3.2 : Math.min(m.d * k * 1.35, 0.55)} />}
      {v && <CeramicVase {...v} />}
      {model
        ? <group position={[ox, lift + 0.001, oz]} scale={k}><primitive object={model.root} onClick={tap} /></group>
        : !m.rep && <Card p={p} s={s} onTap={tap} />}
    </group>
  )
}

// ── Books and boxes for the shelves with no car on them ─────────────────────────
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
    <instancedMesh ref={ref} args={[undefined, undefined, list.length]} castShadow receiveShadow raycast={() => null}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial roughness={0.78} />
    </instancedMesh>
  )
}

// ── The furniture ───────────────────────────────────────────────────────────────
// A tall white bookcase with a strip of light under each shelf
function Bookcase({ d, seed }) {
  const M = mats()
  const u = d.u
  const { W, D, H, base, top, side, shelves, rowH, inW, inH } = u
  const decor = useMemo(() => {
    const r = seeded(seed * 97 + 13), books = [], balls = []
    const zBack = -D / 2 + 0.012
    d.empty.forEach(s => {
      const y = shelfY(u, s), clear = rowH - BOARD
      const end = -inW / 2 + inW * (0.42 + r() * 0.2)
      bookRow(books, r, -inW / 2 + 0.01, end, y, zBack, D * 0.62, Math.min(0.26, clear * 0.9))
      if (r() < 0.6) balls.push({ x: inW / 2 - 0.12, y: y + 0.055, r: 0.055 })
      else bookStack(books, r, inW / 2 - 0.14, y, 0, 3)
    })
    // on top: a vase, a short stack of books or a trailing plant, so the
    // wall above the bookcases isn't bare
    const k = seed % 3
    if (k === 0) balls.push({ x: -W / 2 + 0.2, y: bookStack(books, r, -W / 2 + 0.2, H, 0, 3) + 0.045, r: 0.045 })
    else if (k === 1) bookStack(books, r, W / 2 - 0.2, H, 0, 2)
    return { books, balls, vase: k !== 2 ? { x: k === 0 ? W / 2 - 0.18 : -W / 2 + 0.2, kind: seed } : null, plant: k === 2 }
  }, [d, u, seed, D, inW, rowH, W, H])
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
      {/* the strips of light, at the front under each shelf */}
      {Array.from({ length: shelves }, (_, k) => (
        <mesh key={k} position={[0, base + (k + 1) * rowH - BOARD - 0.004, D / 2 - 0.035]} material={M.led} raycast={() => null}>
          <boxGeometry args={[inW - 0.05, 0.004, 0.008]} />
        </mesh>
      ))}
      <mesh position={[0, base + inH / 2, -D / 2 + 0.004]} receiveShadow>
        <planeGeometry args={[inW, inH]} />
        <meshStandardMaterial color="#f1efea" roughness={0.75} emissive="#ffe6c6" emissiveMap={glowTex(shelves)} emissiveIntensity={0.42} />
      </mesh>
      <mesh material={M.white} position={[0, H / 2, -D / 2 + 0.001]}><boxGeometry args={[W - 0.004, H - 0.004, 0.002]} /></mesh>
      <Books list={decor.books} />
      {decor.balls.map((b, i) => <mesh key={i} position={[b.x, b.y, 0]} castShadow material={M.stone} raycast={() => null}><sphereGeometry args={[b.r, 32, 24]} /></mesh>)}
      {decor.vase && <group position={[decor.vase.x, H, -0.02]}><CeramicVase r={0.075} h={decor.vase.kind % 2 ? 0.3 : 0.22} kind={decor.vase.kind} /></group>}
      {decor.plant && <Suspense fallback={null}><HousePlant position={[0, H, -0.04]} scale={0.3} rotation={[0, 0.5, 0]} /></Suspense>}
    </>
  )
}

// Floating shelves: thick white slabs straight out of the wall (or oak)
function Floating({ d }) {
  const M = mats()
  return d.shelves.map((s, i) => (
    <mesh key={i} geometry={rbox(s.w, 0.036, s.d, 0.004)} material={s.oak ? M.oak : M.lacquer} position={[s.x, s.y - 0.018, -d.D / 2 + s.d / 2]} castShadow receiveShadow />
  ))
}

// A few books and a little pot at the end of a ledge
function LedgeDecor({ d, seed }) {
  const list = useMemo(() => { const r = seeded(seed * 31 + 7), out = []; bookStack(out, r, d.books.x, d.books.y, -0.01, 3); return out }, [d, seed])
  const top = list.reduce((y, b) => Math.max(y, b.y + b.h / 2), d.books.y)
  return (
    <>
      <Books list={list} />
      <Suspense fallback={null}><HousePlant position={[d.books.x, top, -0.01]} scale={0.18} rotation={[0, 0.8, 0]} /></Suspense>
    </>
  )
}

// A low oak sideboard: fluted doors, an oak top, standing on a dark recessed plinth
function Sideboard({ d }) {
  const M = mats()
  const { W, H, D } = d
  const legH = 0.1, body = H - legH - 0.024
  const flutes = useMemo(() => { const t = flutedTex().clone(); t.repeat.set(W / (8 * 0.026), 1); t.needsUpdate = true; return t }, [W])
  useEffect(() => () => flutes.dispose(), [flutes])
  const doors = Math.max(2, Math.round(W / 0.55))
  return (
    <>
      <mesh geometry={rbox(W, 0.024, D, 0.004)} material={M.oak} position={[0, H - 0.012, 0]} castShadow receiveShadow />
      <mesh geometry={rbox(W - 0.006, body, D - 0.012, 0.003)} material={M.oakUp} position={[0, legH + body / 2, -0.006]} castShadow receiveShadow />
      <mesh position={[0, legH + body / 2, D / 2 - 0.0115]} receiveShadow>
        <planeGeometry args={[W - 0.02, body - 0.012]} />
        <meshStandardMaterial map={flutes} roughness={0.6} />
      </mesh>
      {Array.from({ length: doors - 1 }, (_, k) => (
        <mesh key={k} position={[-W / 2 + 0.01 + (W - 0.02) * (k + 1) / doors, legH + body / 2, D / 2 - 0.011]} material={M.black}><boxGeometry args={[0.003, body - 0.012, 0.002]} /></mesh>
      ))}
      <mesh geometry={rbox(W - 0.08, legH, D - 0.08, 0.002)} material={M.graphite} position={[0, legH / 2, -0.01]} receiveShadow />
      {d.art && (
        <group position={[0, 1.62, -D / 2 + 0.016]}>
          <mesh material={M.black} castShadow><boxGeometry args={[Math.min(1.2, W * 0.62), 0.82, 0.028]} /></mesh>
          <mesh position={[0, 0, 0.0145]}><planeGeometry args={[Math.min(1.2, W * 0.62) - 0.03, 0.79]} /><meshStandardMaterial color="#f7f4ee" roughness={0.9} /></mesh>
          <mesh position={[0, 0, 0.0155]}><planeGeometry args={[Math.min(1.2, W * 0.62) * 0.7, 0.56]} /><meshStandardMaterial map={artTex()} roughness={0.9} /></mesh>
          <mesh position={[0, 0, 0.017]} material={M.glass} userData={{ noAO: true }}><planeGeometry args={[Math.min(1.2, W * 0.62) - 0.03, 0.79]} /></mesh>
        </group>
      )}
    </>
  )
}

// A long, low white plinth, floating on a dark recessed base
function Console({ d }) {
  const M = mats()
  const { W, H, D } = d
  return (
    <>
      <mesh geometry={rbox(W, H - 0.04, D, 0.006)} material={M.matte} position={[0, 0.04 + (H - 0.04) / 2, 0]} castShadow receiveShadow />
      <mesh geometry={rbox(W - 0.06, 0.04, D - 0.06, 0.002)} material={M.graphite} position={[0, 0.02, 0]} receiveShadow />
    </>
  )
}

// White plinths, each toy under an acrylic cover, a small brass plate in front
function Plinths({ d }) {
  const M = mats()
  return d.slots.map((s, i) => {
    const { pw, ph } = s.plinth, m = d.ms[i]
    const ch = m.h * fitK(m, s) + 0.06, cw = pw - 0.012
    return (
      <group key={i} position={[s.x, 0, s.z]}>
        <mesh geometry={rbox(pw, ph, pw, 0.005)} material={M.matte} position={[0, ph / 2, 0]} castShadow receiveShadow />
        <mesh position={[0, ph * 0.72, pw / 2 + 0.002]} material={M.brass}><boxGeometry args={[0.1, 0.03, 0.003]} /></mesh>
        <group position={[0, ph + ch / 2 + 0.001, 0]} userData={{ noAO: true }}>
          <mesh material={M.acrylic} renderOrder={2} raycast={() => null}><boxGeometry args={[cw, ch, cw]} /></mesh>
          {[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([a, b], k) => (
            <mesh key={k} position={[a * cw / 2, 0, b * cw / 2]} material={M.acrylicEdge} renderOrder={3} raycast={() => null}><boxGeometry args={[0.003, ch, 0.003]} /></mesh>
          ))}
          {[[0, cw / 2, cw, 0.003], [0, -cw / 2, cw, 0.003], [cw / 2, 0, 0.003, cw], [-cw / 2, 0, 0.003, cw]].map(([x, z, sx, sz], k) => (
            <mesh key={'t' + k} position={[x, ch / 2, z]} material={M.acrylicEdge} renderOrder={3} raycast={() => null}>
              <boxGeometry args={[sx, 0.003, sz]} />
            </mesh>
          ))}
        </group>
      </group>
    )
  })
}

function Display({ i, d, place, onOpen, onPick, focused, pickedIndex, setCursor }) {
  return (
    <group position={[place.x, 0, place.z]} rotation={[0, place.ry, 0]}
      onClick={e => { if (e.delta > 8) return; e.stopPropagation(); onOpen(i) }}
      onPointerOver={e => { e.stopPropagation(); setCursor(true) }} onPointerOut={() => setCursor(false)}>
      {d.type === 'bookcase' && <Bookcase d={d} seed={i + 1} />}
      {(d.type === 'vases' || d.type === 'floating' || d.type === 'ledge') && <Floating d={d} />}
      {d.type === 'ledge' && <LedgeDecor d={d} seed={i + 1} />}
      {(d.type === 'sideboard' || d.type === 'buildings') && <Sideboard d={d} />}
      {d.type === 'console' && <Console d={d} />}
      {d.type === 'plinths' && <Plinths d={d} />}
      {d.items.map((p, j) => (
        <Toy key={p.id} p={p} m={d.ms[j]} s={d.slots[j]} D={d.D} picked={focused && pickedIndex === j} onTap={() => onPick(i, j)} />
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
function HousePlant(props) { return <primitive object={useModel('plant.glb', noWings)} {...props} raycast={() => null} /> }
function Vases(props) { return <primitive object={useModel('vases.glb')} {...props} /> }

// Sheer curtains, gathered at the ends of the glazing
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

// The ceiling spots over each display: black cans on stems
function Track({ cans }) {
  const M = mats()
  const parts = useMemo(() => cans.map(c => {
    const o = new THREE.Object3D(); o.position.set(...c.from); o.lookAt(...c.to)
    return { pos: c.from, q: o.quaternion.clone() }
  }), [cans])
  // each can hangs on a short stem from a round ceiling plate, pointing at its display
  return parts.map((c, i) => (
    <group key={i} raycast={() => null}>
      <mesh position={[c.pos[0], CEIL - 0.006, c.pos[2]]} material={M.black}><cylinderGeometry args={[0.045, 0.045, 0.012, 32]} /></mesh>
      <mesh position={[c.pos[0], (CEIL + c.pos[1]) / 2, c.pos[2]]} material={M.black}><cylinderGeometry args={[0.006, 0.006, CEIL - c.pos[1], 12]} /></mesh>
      <group position={c.pos} quaternion={c.q}>
        <mesh position={[0, 0, 0.02]} rotation={[Math.PI / 2, 0, 0]} material={M.black} castShadow={false}><cylinderGeometry args={[0.036, 0.032, 0.13, 32]} /></mesh>
        <mesh position={[0, 0, 0.0855]}><circleGeometry args={[0.027, 32]} /><meshBasicMaterial color={new THREE.Color(3, 2.8, 2.5)} /></mesh>
      </group>
    </group>
  ))
}

function Room({ room }) {
  useMemo(preloadModels, [])
  const { roomW, roomD, backZ, frontZ, L, R, win, doorZ, sofa } = room
  const M = mats()
  const T = 0.14
  const [w0, w1] = win, wc = (w0 + w1) / 2, ww = w1 - w0
  const floor = useMemo(() => floorMap(roomW / 2.1, roomD / 1.05), [roomW, roomD])
  useEffect(() => () => floor.dispose(), [floor])
  const rug = useMemo(() => { const t = rugTex().clone(); t.repeat.set(3, 2.2); t.needsUpdate = true; return t }, [])
  const panes = Math.max(2, Math.round(ww / 1.1))
  const downlights = useMemo(() => [[sofa.x, sofa.z - 0.9], [0.6, 0.2], [0.6, backZ + 2.2], [R - 1.6, 0], [0.8, frontZ - 1.8], [L + 1.6, backZ + 1.9]], [sofa, backZ, frontZ, L, R])
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[roomW, roomD]} />
        <meshStandardMaterial map={floor} color="#f6ede2" roughness={0.38} envMapIntensity={0.55} />
      </mesh>
      {/* walls and ceiling: solid, so the sun only comes in through the glazing */}
      <mesh position={[0, CEIL / 2, backZ - T / 2]} material={M.wall} castShadow receiveShadow><boxGeometry args={[roomW + 2 * T, CEIL, T]} /></mesh>
      <mesh position={[0, CEIL / 2, frontZ + T / 2]} material={M.wall} castShadow receiveShadow><boxGeometry args={[roomW + 2 * T, CEIL, T]} /></mesh>
      <mesh position={[R + T / 2, CEIL / 2, 0]} material={M.wall} castShadow receiveShadow><boxGeometry args={[T, CEIL, roomD]} /></mesh>
      <mesh position={[L - T / 2, CEIL / 2, (backZ + w0) / 2]} material={M.wall} castShadow receiveShadow><boxGeometry args={[T, CEIL, w0 - backZ]} /></mesh>
      <mesh position={[L - T / 2, CEIL / 2, (w1 + frontZ) / 2]} material={M.wall} castShadow receiveShadow><boxGeometry args={[T, CEIL, frontZ - w1]} /></mesh>
      <mesh position={[L - T / 2, (HEAD + CEIL) / 2, wc]} material={M.wall} castShadow receiveShadow><boxGeometry args={[T, CEIL - HEAD, ww]} /></mesh>
      <mesh position={[0, CEIL + T / 2, 0]} material={M.ceiling} castShadow><boxGeometry args={[roomW + 2 * T, T, roomD + 2 * T]} /></mesh>
      {/* a slim skirting */}
      {[[0, backZ + 0.005, roomW, 0], [0, frontZ - 0.005, roomW, 0], [R - 0.005, 0, roomD, Math.PI / 2], [L + 0.005, (backZ + w0) / 2, w0 - backZ, Math.PI / 2], [L + 0.005, (w1 + frontZ) / 2, frontZ - w1, Math.PI / 2]].map(([x, z, l, ry], i) => (
        <mesh key={i} position={[x, 0.035, z]} rotation={[0, ry, 0]} material={M.trim} receiveShadow><boxGeometry args={[l, 0.07, 0.01]} /></mesh>
      ))}
      {/* the glazing: floor to near the ceiling, slim black frames */}
      <group position={[L - T / 2, 0, wc]}>
        {[[HEAD - 0.025, 0.05], [0.025, 0.05]].map(([y, t], i) => <mesh key={i} position={[0, y, 0]} material={M.graphite} castShadow><boxGeometry args={[0.06, t, ww]} /></mesh>)}
        {Array.from({ length: panes + 1 }, (_, k) => (
          <mesh key={k} position={[0, HEAD / 2, -ww / 2 + (ww * k) / panes]} material={M.graphite} castShadow><boxGeometry args={[0.06, HEAD, 0.045]} /></mesh>
        ))}
        <mesh position={[0, HEAD / 2, 0]} rotation={[0, Math.PI / 2, 0]} material={M.glass} raycast={() => null} userData={{ noAO: true }}><planeGeometry args={[ww, HEAD]} /></mesh>
      </group>
      {/* outside: a pale stone terrace, then the garden */}
      <mesh position={[L - T - 2.0, -0.005, wc]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow raycast={() => null}>
        <planeGeometry args={[4, ww + 6]} />
        <meshStandardMaterial color="#d9d3c8" roughness={0.8} />
      </mesh>
      <mesh position={[L - T - 4.0, 1.6, wc]} rotation={[0, Math.PI / 2, 0]} raycast={() => null} userData={{ noAO: true }}>
        <planeGeometry args={[ww + 9, 5.2]} />
        <meshBasicMaterial map={outsideTex()} color={new THREE.Color(1.9, 1.9, 1.9)} />
      </mesh>
      <mesh position={[L + 0.1, HEAD + 0.12, wc]} rotation={[Math.PI / 2, 0, 0]} material={M.graphite}><cylinderGeometry args={[0.01, 0.01, ww + 0.8, 12]} /></mesh>
      <Curtain x={L + 0.1} z={w0 + 0.05} len={0.55} h={HEAD + 0.1} />
      <Curtain x={L + 0.1} z={w1 - 0.05} len={0.55} h={HEAD + 0.1} />
      {/* the door, flush, near the front of the right-hand wall */}
      <group position={[R - 0.012, 0, doorZ]} rotation={[0, -Math.PI / 2, 0]}>
        <mesh position={[0, 1.08, 0]} material={M.trim} receiveShadow><boxGeometry args={[0.9, 2.16, 0.02]} /></mesh>
        {[-1, 1].map(s => <mesh key={s} position={[s * 0.465, 1.1, 0.004]} material={M.trim}><boxGeometry args={[0.03, 2.2, 0.024]} /></mesh>)}
        <mesh position={[0, 2.2, 0.004]} material={M.trim}><boxGeometry args={[0.96, 0.03, 0.024]} /></mesh>
        <mesh position={[-0.36, 1.02, 0.04]} material={M.black}><boxGeometry args={[0.14, 0.014, 0.014]} /></mesh>
        <mesh position={[-0.32, 1.02, 0.025]} material={M.black}><cylinderGeometry args={[0.02, 0.02, 0.016, 24]} /></mesh>
      </group>
      {/* recessed downlights */}
      {downlights.map(([x, z], i) => (
        <group key={i} position={[x, CEIL - 0.003, z]} rotation={[Math.PI / 2, 0, 0]}>
          <mesh><ringGeometry args={[0.04, 0.052, 32]} /><meshStandardMaterial color="#e2ded8" roughness={0.4} metalness={0.3} /></mesh>
          <mesh position={[0, 0, -0.001]}><circleGeometry args={[0.04, 32]} /><meshBasicMaterial color={new THREE.Color(3, 2.8, 2.5)} /></mesh>
        </group>
      ))}
      {/* the sitting area by the glazing */}
      <mesh position={[sofa.x, 0.006, sofa.z - 0.75]} receiveShadow raycast={() => null}>
        <boxGeometry args={[3.0, 0.012, 2.4]} />
        <meshStandardMaterial map={rug} roughness={1} />
      </mesh>
      <CoffeeTable x={sofa.x} z={sofa.z - 1.05} />
      <FloorLamp x={sofa.x - 1.45} z={sofa.z + 0.3} />
      <Suspense fallback={null}><Sofa position={[sofa.x, 0, sofa.z]} rotation={[0, Math.PI, 0]} /></Suspense>
      <Suspense fallback={null}><Chair position={[L + 0.85, 0, Math.min(w1 - 0.6, sofa.z - 1.7)]} rotation={[0, Math.PI / 2 + 0.7, 0]} /></Suspense>
      <Suspense fallback={null}><Vases position={[sofa.x - 0.18, 0.38, sofa.z - 1.15]} scale={1.05} rotation={[0, 0.4, 0]} /></Suspense>
      <Suspense fallback={null}><HousePlant position={[L + 0.45, 0, frontZ - 0.45]} scale={1.4} rotation={[0, 0.6, 0]} /></Suspense>
      <Suspense fallback={null}><HousePlant position={[L + 0.42, 0, backZ + 0.42]} scale={1.25} rotation={[0, 4.1, 0]} /></Suspense>
      {room.rightEnd < doorZ - 1.3 && <Suspense fallback={null}><HousePlant position={[R - 0.42, 0, (room.rightEnd + doorZ - 0.5) / 2]} scale={1.2} rotation={[0, 2.2, 0]} /></Suspense>}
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
    scene.environmentIntensity = 0.42
    pm.dispose()
    return () => { scene.environment = null; env.dispose() }
  }, [gl, scene])
  return null
}

// The afternoon sun: a beam aimed through the glazing from far off, so its rays
// are all but parallel, laying the window's bright shape across the floor
function Sun({ room, light }) {
  const ref = useRef()
  const { scene } = useThree()
  const wc = (room.win[0] + room.win[1]) / 2
  const target = useMemo(() => new THREE.Vector3(room.L, 1.1, wc), [room.L, wc])
  const pos = useMemo(() => target.clone().add(new THREE.Vector3(-6.5, 5.2, -2.2)), [target])
  useEffect(() => {
    const l = ref.current
    l.target.position.copy(target); scene.add(l.target)
    dirtyShadows()
    return () => { scene.remove(l.target) }
  }, [scene, target])
  return (
    <spotLight ref={ref} position={pos} intensity={8} color="#fff0d6" angle={0.3} penumbra={0.3} decay={0} distance={0} castShadow
      shadow-mapSize={light ? [1024, 1024] : [2048, 2048]} shadow-bias={-0.0002} shadow-normalBias={0.01}
      shadow-camera-near={5} shadow-camera-far={16} />
  )
}

function Spot({ from, to, power, angle = 0.62, shadow, light, color = '#ffe8c8', penumbra = 0.85 }) {
  const ref = useRef()
  const { scene } = useThree()
  useEffect(() => {
    const l = ref.current
    l.target.position.set(...to); scene.add(l.target)
    dirtyShadows()
    return () => { scene.remove(l.target) }
  }, [scene, to])
  return (
    <spotLight ref={ref} position={from} color={color} intensity={power} angle={angle} penumbra={penumbra} decay={2} distance={10}
      castShadow={!!shadow} shadow-mapSize={light ? [1024, 1024] : [2048, 2048]} shadow-bias={-0.0002} shadow-normalBias={0.012}
      shadow-camera-near={0.3} shadow-camera-far={9} />
  )
}

// The lights: the sun and the daylight through the glazing; on each wall a
// ceiling spot whose shadows sit every toy on its shelf; a small spot on each
// display; the light from inside the bookcases
function lightPlan(room, ds) {
  const { L, R, backZ, frontZ, placed } = room
  const along = w => { const ps = placed.filter(p => p.wall === w); return ps.length ? [Math.min(...ps.map(p => (w === 'back' || w === 'front' ? p.x : p.z))), Math.max(...ps.map(p => (w === 'back' || w === 'front' ? p.x : p.z)))] : null }
  const mid = w => { const a = along(w); return a ? (a[0] + a[1]) / 2 : 0 }
  const walls = []
  if (along('back')) walls.push({ from: [mid('back'), CEIL - 0.06, backZ + 2.4], to: [mid('back'), 0.9, backZ], power: 80, angle: 1.05 })
  if (along('right')) walls.push({ from: [R - 2.2, CEIL - 0.06, mid('right')], to: [R, 0.9, mid('right')], power: 45, angle: 0.95 })
  if (along('front')) walls.push({ from: [mid('front'), CEIL - 0.06, frontZ - 2.1], to: [mid('front'), 0.9, frontZ], power: 38, angle: 0.95 })
  if (along('left')) walls.push({ from: [L + 2.0, CEIL - 0.06, mid('left')], to: [L, 0.6, mid('left')], power: 30, angle: 0.9 })
  // a small spot on each display, from a can on the track in front of it
  const cans = placed.map((p, i) => {
    const d = ds[i], f = d.frame, cy = (f.y0 + f.y1) / 2
    return { from: toWorld(p, 0, CEIL - 0.08, d.D / 2 + 1.15).toArray(), to: toWorld(p, 0, cy, 0).toArray(), power: d.type === 'bookcase' ? 0 : 9, angle: clamp(Math.atan((d.W / 2 + 0.1) / 1.6), 0.3, 0.7) }
  }).filter(c => c.power)
  // the bookcases' own light, as if from their strips
  const bk = placed.filter((p, i) => ds[i].type === 'bookcase')
  const books = bk.length ? { x: (Math.min(...bk.map(p => p.x)) + Math.max(...bk.map(p => p.x))) / 2, w: Math.max(...bk.map(p => p.x)) - Math.min(...bk.map(p => p.x)) + 0.8, z: backZ + 0.95 } : null
  return { walls, cans, books }
}
function Lights({ room, ds, light }) {
  useMemo(() => RectAreaLightUniformsLib.init(), [])
  const plan = useMemo(() => lightPlan(room, ds), [room, ds])
  const win = useRef(), books = useRef()
  const wc = (room.win[0] + room.win[1]) / 2
  useEffect(() => {
    win.current?.lookAt(room.L + 5, 1.2, wc)
    books.current?.lookAt(plan.books?.x || 0, 1.0, room.backZ)
  }, [room, wc, plan])
  return (
    <>
      <Sun room={room} light={light} />
      <rectAreaLight ref={win} args={['#eef4ff', 2.4, room.win[1] - room.win[0], HEAD]} position={[room.L + 0.03, HEAD / 2, wc]} />
      {plan.books && <rectAreaLight ref={books} args={['#ffeedd', 1.5, plan.books.w, 1.9]} position={[plan.books.x, 1.05, plan.books.z]} />}
      {plan.walls.map((s, i) => <Spot key={i} {...s} shadow light={light} />)}
      {!light && plan.cans.map((s, i) => <Spot key={'c' + i} {...s} penumbra={0.7} />)}
      <Spot from={[room.sofa.x, CEIL - 0.04, room.sofa.z - 1.0]} to={[room.sofa.x, 0, room.sofa.z - 1.0]} power={5} angle={0.8} />
      <Track cans={plan.cans} />
    </>
  )
}

// Ambient occlusion that leaves out glass and see-through things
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
    ao.updateGtaoMaterial({ radius: 0.35, distanceExponent: 1.6, thickness: 1.1, scale: 1.15, samples: light ? 8 : 14 })
    ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: light ? 5 : 8, rings: 2, samples: light ? 8 : 14 })
    ao.blendIntensity = 1
    c.addPass(ao)
    c.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.12, 0.45, 1.8))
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
// display it stands straight in front; at a toy it comes in close and drifts a
// little so the toy's depth shows. Says which display is straight ahead.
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
      const a = turn.current + (shot.kind === 'toy' ? Math.sin(clock.elapsedTime * 0.55) * 0.06 : 0)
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
    // the display straight ahead
    let best = -1
    if (shot.kind === 'room' && !tween.current) {
      let bd = 0.3
      room.placed.forEach((p, i) => { const d = Math.abs(wrap(yawTo(room, p.x, p.z) - v.sy)); if (d < bd) { bd = d; best = i } })
    }
    if (best !== facing.current) { facing.current = best; onFacing(best) }
  })
  return null
}

function Scene({ ds, layout, focus, onOpen, onPick, shot, view, light, onFacing, setCursor }) {
  return (
    <>
      <color attach="background" args={[BG]} />
      <Reflections />
      <ShadowKeeper />
      <hemisphereLight args={['#fff8ee', '#8a7a68', 0.3]} />
      <Lights room={layout} ds={ds} light={light} />
      <Room room={layout} />
      {layout.placed.map((c, i) => (
        <Display key={i} i={i} d={ds[i]} place={c} onOpen={onOpen} onPick={onPick} setCursor={setCursor}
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

// How far the camera can stand back from a display before it meets the far wall
function roomToStep(layout, p) {
  const across = p.wall === 'back' || p.wall === 'front' ? layout.roomD : layout.roomW
  return across - 0.6
}

export default function Showroom() {
  const { products, loading, navigate, addToCart, cartCount } = useShop()
  const visible = useMemo(() => products.filter(p => p.photo_url), [products])
  const ds = useMemo(() => makeDisplays(visible), [visible])
  const layout = useMemo(() => layoutRoom(ds), [ds])
  const [focus, setFocus] = useState({ cab: null, item: null })
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight })
  const [added, setAdded] = useState(null)
  const [hint, setHint] = useState(true)
  const [facing, setFacing] = useState(-1)
  const view = useRef({ yaw: 0, pitch: -0.08, sy: 0, sp: -0.08, orbit: 0, lift: 0 })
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
  // the screen, leaving room for the panel at the bottom
  const fitDist = useCallback((w, h) => {
    const vf = Math.tan(THREE.MathUtils.degToRad(FOV_CLOSE / 2))
    const hf = vf * (size.w / size.h)
    return Math.max(w / 2 / hf, h / 2 / (vf * (portrait ? 0.62 : 0.8)))
  }, [size.w, size.h, portrait])

  const shot = useMemo(() => {
    const f = focus
    const fovRoom = FOV_ROOM[portrait ? 1 : 0]
    if (f.intro) return { kind: 'intro', pos: new THREE.Vector3(0.6, EYE, layout.frontZ - 0.9), look: new THREE.Vector3(0.3, 1.2, layout.backZ), fov: fovRoom, dur: 10 }
    if (f.cab == null) return { kind: 'room', pos: layout.eye, look: layout.eye, fov: fovRoom, dur: f.fromIntro ? 2600 : 1300 }
    const c = layout.placed[f.cab], d = ds[f.cab], fr = d.frame
    const w = fr.x1 - fr.x0, h = fr.y1 - fr.y0, cx = (fr.x0 + fr.x1) / 2, cy = (fr.y0 + fr.y1) / 2
    const room = roomToStep(layout, c) - d.D
    if (f.item == null) {
      // straight in front, a little above the middle of what it holds; on a
      // phone the width fills the screen and the visitor drags up and down
      const dist = Math.min(room, portrait ? fitDist(w + 0.15, 0) : fitDist(w + 0.4, h + 0.3))
      const y = clamp(cy + Math.min(0.45, dist * 0.18), 0.95, 1.75)
      return { kind: 'cab', pos: toWorld(c, cx, y, d.D / 2 + dist), look: toWorld(c, cx, cy - (portrait ? 0 : 0.04), 0), fov: FOV_CLOSE, dur: 1500 }
    }
    // up close to a toy, from the side its photo was taken, framed to its size
    const m = d.ms[f.item], s = d.slots[f.item]
    const k = fitK(m, s), H = m.h * k, A = m.a * k
    const base = s.y + (s.vase ? s.vase.h - sinkOf(m, k, s.vase) : 0)
    const ty = base + H / 2
    const frame = Math.max(0.26, Math.max(A, H * 1.25) * 1.3)
    const dist = Math.min(room, fitDist(frame, frame * 0.75) + 0.05)
    const elev = m.view === 'angled' ? 0.42 : m.view === 'side' ? 0.07 : 0.14
    const z = s.wall ? -d.D / 2 + m.d * k : s.z + m.d * k / 2
    return { kind: 'toy', pos: toWorld(c, s.x, ty + dist * Math.sin(elev), z + dist * Math.cos(elev)), look: toWorld(c, s.x, ty - (portrait ? frame * 0.16 : 0), z), fov: FOV_CLOSE, dur: 1100 }
  }, [focus, layout, fitDist, portrait, ds])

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
    if (c) { const a = yawTo(layout, c.x, c.z); v.yaw = v.sy = v.sy + wrap(a - v.sy); v.pitch = v.sp = -0.08 }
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

  // Drag to look round the room; at a display, drag to step a little to the
  // side (and, on a phone, up and down it)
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
        const fr = ds[focus.cab].frame, h = fr.y1 - fr.y0
        const reach = Math.max(0, h / 2 - 0.35)
        v.lift = THREE.MathUtils.clamp(d.lift + dy / size.h * h, -reach, reach)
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

  const cab = focus.cab != null ? ds[focus.cab] : null
  const item = cab && focus.item != null ? cab.items[focus.item] : null
  const ahead = focus.cab == null && facing >= 0 ? ds[facing] : null
  const add = p => { addToCart(p, 1); setAdded(p.id); setTimeout(() => setAdded(a => a === p.id ? null : a), 1800) }
  const nameOf = d => d.title + (d.part ? ' (more)' : '')

  if (!ok) return (
    <div className="sr-root sr-fallback"><ShowroomStyles />
      <p>Your browser can't show the 3D showroom.</p>
      <button className="sr-btn" onClick={() => navigate('/products')}>Browse all toys</button>
    </div>
  )

  return (
    <div ref={rootRef} className="sr-root" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}>
      <ShowroomStyles />
      {!loading && ds.length > 0 && (
        <Canvas className="sr-canvas" dpr={[1, light ? 1.5 : 1.75]} shadows={{ type: THREE.PCFSoftShadowMap }} camera={{ fov: FOV_ROOM[portrait ? 1 : 0], near: 0.03, far: 60, position: [0, EYE, 3] }}
          gl={{ antialias: true, powerPreference: 'high-performance', toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.0 }}>
          <Scene ds={ds} layout={layout} focus={focus} onOpen={openCab} onPick={pick} shot={shot} view={view} light={light}
            onFacing={setFacing} setCursor={setCursor} />
        </Canvas>
      )}
      <div className="sr-vignette" />
      {(loading || !ds.length) && <div className="sr-wait">{loading ? 'Opening the showroom…' : 'The showroom is empty for now.'}</div>}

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

      {focus.cab == null && !loading && ds.length > 0 && (
        <>
          <button className="sr-round sr-turn l" onClick={() => turnBy(-1)} aria-label="Turn left"><ChevronLeft size={22} /></button>
          <button className="sr-round sr-turn r" onClick={() => turnBy(1)} aria-label="Turn right"><ChevronRight size={22} /></button>
          {/* every collection, to go straight to it */}
          <div className="sr-cols" onPointerDown={e => e.stopPropagation()}>
            {ds.map((d, i) => (
              <button key={i} className={'sr-col' + (facing === i ? ' on' : '')} onClick={() => openCab(i)}>
                {nameOf(d)}<i>{d.items.length}</i>
              </button>
            ))}
          </div>
        </>
      )}
      {hint && focus.cab == null && !loading && (
        <div className="sr-hint"><Hand size={16} /> Drag to look around · pick a collection below</div>
      )}
      {ahead && (
        <button className="sr-ahead" key={'a' + facing} onClick={() => openCab(facing)}>
          <span><b>{nameOf(ahead)}</b> · {ahead.items.length} set{ahead.items.length === 1 ? '' : 's'}</span>
          <em>Look closer <ChevronRight size={15} /></em>
        </button>
      )}

      {/* A display is open: what is in it */}
      {cab && !item && (
        <div className="sr-panel" key={'c' + focus.cab}>
          <div className="sr-panel-h">
            <div><div className="sr-k">Choose your toy</div><div className="sr-h">{nameOf(cab)}</div></div>
            <div className="sr-hops">
              <button aria-label="Previous collection" onClick={() => openCab((focus.cab + ds.length - 1) % ds.length)}><ChevronLeft size={16} /></button>
              <span className="sr-count">{cab.items.length} set{cab.items.length === 1 ? '' : 's'}</span>
              <button aria-label="Next collection" onClick={() => openCab((focus.cab + 1) % ds.length)}><ChevronRight size={16} /></button>
            </div>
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
    .sr-vignette{ position:absolute; inset:0; pointer-events:none; background:radial-gradient(ellipse at 50% 48%, rgba(0,0,0,0) 60%, rgba(0,0,0,.22) 100%); }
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
    .sr-cols{ position:absolute; left:0; right:0; bottom:calc(env(safe-area-inset-bottom) + 14px); display:flex; gap:8px; padding:0 16px; overflow-x:auto; scrollbar-width:none; -webkit-overflow-scrolling:touch; touch-action:pan-x; justify-content:safe center; }
    .sr-cols::-webkit-scrollbar{ display:none; }
    .sr-col{ flex:0 0 auto; display:flex; align-items:center; gap:7px; padding:8px 8px 8px 14px; border-radius:99px; border:1px solid rgba(243,230,207,.22); background:rgba(23,17,14,.62); color:#f3e6cf; font-family:inherit; font-size:12.5px; font-weight:600; cursor:pointer; white-space:nowrap; backdrop-filter:blur(12px); -webkit-backdrop-filter:blur(12px); }
    .sr-col i{ font-style:normal; min-width:20px; height:20px; padding:0 6px; border-radius:10px; background:rgba(243,230,207,.14); font-size:11px; display:flex; align-items:center; justify-content:center; }
    .sr-col.on{ background:linear-gradient(135deg,#FFA500,#ff7a00); border-color:transparent; color:#fff; }
    .sr-col.on i{ background:rgba(255,255,255,.25); }
    .sr-ahead{ position:absolute; left:50%; bottom:calc(env(safe-area-inset-bottom) + 66px); transform:translateX(-50%); display:flex; align-items:center; gap:14px; max-width:calc(100% - 32px); padding:9px 10px 9px 18px; border-radius:99px; border:1px solid rgba(243,230,207,.22); background:rgba(23,17,14,.72); color:#f3e6cf; font-family:inherit; font-size:13px; cursor:pointer; white-space:nowrap; backdrop-filter:blur(12px); -webkit-backdrop-filter:blur(12px); animation:srHint .35s ease both; }
    .sr-ahead span{ overflow:hidden; text-overflow:ellipsis; }
    .sr-ahead b{ color:#fff7ea; font-weight:700; }
    .sr-ahead em{ font-style:normal; display:flex; align-items:center; gap:2px; padding:7px 10px 7px 14px; border-radius:99px; background:linear-gradient(135deg,#FFA500,#ff7a00); color:#fff; font-weight:700; font-size:12.5px; }
    .sr-panel{ position:absolute; left:12px; right:12px; bottom:calc(env(safe-area-inset-bottom) + 12px); max-width:560px; margin:0 auto; padding:16px; border-radius:22px; background:rgba(30,22,18,.84); border:1px solid rgba(243,230,207,.16); box-shadow:0 20px 60px rgba(0,0,0,.35); backdrop-filter:blur(18px) saturate(1.2); -webkit-backdrop-filter:blur(18px) saturate(1.2); animation:srUp .45s cubic-bezier(.2,.8,.2,1) both .35s; touch-action:pan-x; }
    .sr-panel-h,.sr-card-top{ display:flex; align-items:flex-start; justify-content:space-between; gap:12px; margin-bottom:12px; }
    .sr-hops{ display:flex; align-items:center; gap:6px; }
    .sr-hops button{ width:28px; height:28px; border-radius:50%; border:1px solid rgba(243,230,207,.22); background:rgba(243,230,207,.06); color:#f3e6cf; display:flex; align-items:center; justify-content:center; cursor:pointer; }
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
