import React, { Suspense, useEffect, useMemo, useRef, useState, useCallback } from 'react'
import * as THREE from 'three'
import { Canvas, useFrame, useThree, useLoader } from '@react-three/fiber'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { ArrowLeft, X, ShoppingBag, ChevronRight, Hand } from 'lucide-react'
import { useShop, money, effPrice, onSale, isSoldOut, sizedPhoto } from './core'
import { readyCutout, readyDepth } from './Showcase'
import SIDE_VIEWS from './showroom.json'

// ── The 3D showroom ─────────────────────────────────────────────────────────────
// An evening living room: a built-in wall of tall glass cabinets lit from
// inside, one per collection, with a sofa, rug, coffee table, lamp and plant in
// front. It opens looking down into the room and glides in. Tap a cabinet and
// the camera flies up to it and a panel lists what is inside; tap a toy and the
// camera moves in close and its card comes up — price, Add to bag, the full
// page. Drag to look around the room, or to turn round a toy. Back pulls out.
//
// The sofa, chair, plant and vases are real 3D models (public/showroom, see
// CREDITS.txt there); the room and cabinets are built here. Each toy is its
// cut-out photo raised into relief from a depth map made ahead of time
// (scripts/make-depth.py). Cars, bikes and planes use their side-on photo
// (scripts/make-showroom-views.py) and stand upright; the rest lean back to the
// angle they were photographed from; bouquets stand in vases. Every toy casts a
// real shadow on its glass shelf. The light is worked out as in a real room:
// the lit cabinets throw a warm glow over the room, downlights wash the walls,
// corners and creases darken (ambient occlusion) and bright lights glow. This
// file, three.js and the models load only when the showroom is opened.

const CEIL = 3.0
const CAB_W = 1.3, CAB_D = 0.46
const BASE = 0.46                                  // the cupboard under the glass
const CAB_TOP = 2.72
const RAIL = 0.03
const SHELVES = 4
const PER_CAB = SHELVES * 3
const IN_H = CAB_TOP - RAIL - BASE                 // height of the glass case inside
const ROW_H = IN_H / SHELVES                       // one shelf's space
const BACK_MAX = 6                                 // cabinets on the back wall; the rest go on the right
const SHELF_W = 1.0                                // the open bookcase at the end of the run
const LEAN = 0.26                                  // how far above the toys their photos were taken from
const BG = '#0d0907'

// Collections become cabinets: the biggest get their own, the small ones share
// "More to discover", and a collection too big for one cabinet takes two.
function makeCabinets(products) {
  const byCat = new Map()
  products.forEach(p => {
    const c = (p.category || 'More to discover').trim()
    if (!byCat.has(c)) byCat.set(c, [])
    byCat.get(c).push(p)
  })
  const cats = [...byCat.entries()].sort((a, b) => b[1].length - a[1].length)
  const own = [], more = []
  cats.forEach(([c, list]) => {
    if (list.length >= 3 || cats.length <= 6) own.push([c, list])
    else more.push(...list)
  })
  if (more.length) own.push(['More to discover', more])
  const cabs = []
  own.forEach(([title, list]) => {
    const sorted = [...list].sort((a, b) => (isSoldOut(a) - isSoldOut(b)) || effPrice(b) - effPrice(a))
    for (let i = 0; i < sorted.length && cabs.length < 12; i += PER_CAB) {
      const items = sorted.slice(i, i + PER_CAB)
      // a few sets get a shelf each; more stand two or three to a shelf
      cabs.push({ title, items, part: i / PER_CAB, per: items.length <= SHELVES ? 1 : items.length <= SHELVES * 2 ? 2 : 3 })
    }
  })
  return cabs
}

// The room: the cabinets built into the back wall with a bookcase at the end,
// any more down the right-hand wall, and the sitting area on the left.
function layoutRoom(n) {
  const back = Math.min(n, BACK_MAX), side = n - back
  const run = back * CAB_W
  const roomW = Math.max(run + SHELF_W + 3.2, 7.6)
  const roomD = Math.max(8.6, 1.3 + side * CAB_W + 4.8)
  const backZ = -3
  const runL = -(run + SHELF_W) / 2
  const placed = []
  for (let i = 0; i < back; i++) placed.push({ x: runL + (i + 0.5) * CAB_W, z: backZ + CAB_D / 2, ry: 0 })
  for (let i = 0; i < side; i++) placed.push({ x: roomW / 2 - CAB_D / 2, z: backZ + 1.3 + (i + 0.5) * CAB_W, ry: -Math.PI / 2 })
  return {
    placed, roomW, roomD, backZ, frontZ: backZ + roomD, runL, runR: runL + run + SHELF_W, side,
    shelf: { x: runL + run + SHELF_W / 2, z: backZ + CAB_D / 2 },
  }
}

// A point given in a cabinet's own space (x across, y up, z out of the glass),
// in the room's space
function toWorld(cab, x, y, z) {
  const c = Math.cos(cab.ry), s = Math.sin(cab.ry)
  return new THREE.Vector3(cab.x + x * c + z * s, y, cab.z - x * s + z * c)
}
const slotW = per => (CAB_W - 0.08) / per
const slotOf = (i, per) => ({ shelf: Math.floor(i / per), col: i % per })
const slotX = (col, per) => (col - (per - 1) / 2) * slotW(per)
const shelfY = shelf => BASE + (SHELVES - 1 - shelf) * ROW_H    // top shelf first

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

// Smoked oak, the grain running across
const woodTex = () => once('wood', () => paint(512, 512, (g, w, h) => {
  const r = seeded(11)
  g.fillStyle = '#3a2c23'; g.fillRect(0, 0, w, h)
  for (let i = 0; i < 260; i++) {
    const y = r() * h, a = 0.04 + r() * 0.1, amp = 2 + r() * 6, f = 0.004 + r() * 0.01
    g.strokeStyle = r() < 0.6 ? `rgba(20,12,8,${a})` : `rgba(120,95,70,${a})`
    g.lineWidth = 0.6 + r() * 2.2
    g.beginPath(); for (let x = 0; x <= w; x += 8) g.lineTo(x, y + Math.sin(x * f + i) * amp); g.stroke()
  }
}, { repeat: true }))

// A ribbed wool rug
const rugTex = () => once('rug', () => paint(512, 512, (g, w, h) => {
  const r = seeded(3)
  g.fillStyle = '#a69a88'; g.fillRect(0, 0, w, h)
  for (let x = 0; x < w; x += 8) {
    const gr = g.createLinearGradient(x, 0, x + 8, 0)
    gr.addColorStop(0, 'rgba(60,50,40,.35)'); gr.addColorStop(0.5, 'rgba(255,250,240,.12)'); gr.addColorStop(1, 'rgba(60,50,40,.35)')
    g.fillStyle = gr; g.fillRect(x, 0, 8, h)
  }
  for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '50,40,30' : '250,245,235'},${r() * 0.12})`; g.fillRect(r() * w, r() * h, 1, 2.5) }
}, { repeat: true }))

// Painted plaster: almost smooth, a faint trowelled cloudiness
const plasterTex = () => once('plaster', () => paint(512, 512, (g, w, h) => {
  const r = seeded(17)
  g.fillStyle = '#808080'; g.fillRect(0, 0, w, h)
  for (let i = 0; i < 500; i++) blot(g, r() * w, r() * h, 8 + r() * 50, `rgba(${r() < 0.5 ? '255,255,255' : '0,0,0'},${0.025 + r() * 0.03})`)
}, { colour: false, repeat: true }))

// Wood floor, from a photograph (public/showroom)
function floorMaps(rx, ry) {
  const load = (f, colour) => {
    const t = new THREE.TextureLoader().load('/showroom/' + f)
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 8
    if (colour) t.colorSpace = THREE.SRGBColorSpace
    return t
  }
  return { map: load('wood-diffuse.webp', true) }
}

// The lit inside of a cabinet: each shelf's space brightest under its light
const caseTex = () => once('case', () => paint(128, 1024, (g, w, h) => {
  const r = seeded(29)
  const k = h / SHELVES
  for (let i = 0; i < SHELVES; i++) {
    const v = g.createLinearGradient(0, i * k, 0, (i + 1) * k)
    v.addColorStop(0, '#fff1dc'); v.addColorStop(0.3, '#f1d8b2'); v.addColorStop(1, '#b38d66')
    g.fillStyle = v; g.fillRect(0, i * k, w, k)
  }
  for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(90,60,35,${r() * 0.05})`; g.fillRect(r() * w, 0, 0.6 + r() * 1.5, h) }
  const s = g.createLinearGradient(0, 0, w, 0)
  s.addColorStop(0, 'rgba(70,40,20,.38)'); s.addColorStop(0.18, 'rgba(70,40,20,0)'); s.addColorStop(0.82, 'rgba(70,40,20,0)'); s.addColorStop(1, 'rgba(70,40,20,.38)')
  g.fillStyle = s; g.fillRect(0, 0, w, h)
}))

// Light caught in the glass doors
const sheenTex = () => once('sheen', () => paint(256, 512, (g, w, h) => {
  g.save(); g.translate(w / 2, h / 2); g.rotate(-0.5)
  ;[[-90, 70, 0.22], [40, 26, 0.16], [120, 12, 0.12]].forEach(([x, bw, a]) => {
    const gr = g.createLinearGradient(x - bw, 0, x + bw, 0)
    gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, `rgba(255,255,255,${a})`); gr.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = gr; g.fillRect(x - bw, -h, bw * 2, h * 2)
  })
  g.restore()
}))

// The glow a lit cabinet throws on the polished floor in front of it
const poolTex = () => once('pool', () => paint(256, 256, (g, w, h) => {
  const v = g.createLinearGradient(0, 0, 0, h)
  v.addColorStop(0, 'rgba(255,255,255,1)'); v.addColorStop(0.35, 'rgba(255,255,255,.35)'); v.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = v; g.fillRect(0, 0, w, h)
  g.globalCompositeOperation = 'destination-in'
  const s = g.createLinearGradient(0, 0, w, 0)
  s.addColorStop(0, 'rgba(0,0,0,0)'); s.addColorStop(0.15, 'rgba(0,0,0,1)'); s.addColorStop(0.85, 'rgba(0,0,0,1)'); s.addColorStop(1, 'rgba(0,0,0,0)')
  g.fillStyle = s; g.fillRect(0, 0, w, h)
}))

const softTex = () => once('soft', () => paint(128, 128, (g) => blot(g, 64, 64, 64, 'rgba(255,255,255,1)'), { colour: false }))
const shadowTex = () => once('shadow', () => paint(128, 128, (g) => blot(g, 64, 64, 64, 'rgba(30,18,10,0.6)')))

// The name of a collection, set in brass on its cupboard
function plaqueTexture(text, sub) {
  return paint(1024, 200, (g, w, h) => {
    g.textAlign = 'center'; g.textBaseline = 'middle'
    try { g.letterSpacing = '10px' } catch { /* older browsers */ }
    g.fillStyle = '#e2c89c'; g.font = '600 66px Poppins, system-ui, sans-serif'
    g.fillText(text.toUpperCase(), w / 2, sub ? 74 : 100, 980)
    if (sub) { try { g.letterSpacing = '4px' } catch { /* */ } g.font = '500 38px Poppins, system-ui, sans-serif'; g.fillStyle = '#a99172'; g.fillText(sub, w / 2, 148, 980) }
  })
}

// Shared materials
const mats = () => once('mats', () => ({
  bronze: new THREE.MeshStandardMaterial({ color: '#2b231e', metalness: 0.85, roughness: 0.32 }),
  wood: new THREE.MeshStandardMaterial({ map: woodTex(), roughness: 0.55, metalness: 0.05 }),
  darkWood: new THREE.MeshStandardMaterial({ map: woodTex(), color: '#8a7a6e', roughness: 0.6 }),
  glass: new THREE.MeshStandardMaterial({ color: '#dfece6', transparent: true, opacity: 0.05, roughness: 0.03, metalness: 0, envMapIntensity: 0.8, depthWrite: false }),
  shelf: new THREE.MeshStandardMaterial({ color: '#f3f5ef', transparent: true, opacity: 0.32, roughness: 0.05, envMapIntensity: 1.2 }),
  shelfEdge: new THREE.MeshStandardMaterial({ color: '#b9d4c4', transparent: true, opacity: 0.85, roughness: 0.05 }),
  caseFloor: new THREE.MeshStandardMaterial({ color: '#d9c3a4', roughness: 0.6 }),
  led: new THREE.MeshBasicMaterial({ color: '#fff6e6', toneMapped: false }),
  black: new THREE.MeshBasicMaterial({ color: '#0d0a08' }),
  stone: new THREE.MeshStandardMaterial({ color: '#2a2522', roughness: 0.28, metalness: 0.05 }),
  wall: new THREE.MeshStandardMaterial({ color: '#cbc1b4', roughness: 0.92, bumpMap: plasterTex(), bumpScale: 0.4 }),
  ceiling: new THREE.MeshStandardMaterial({ color: '#d4cdc3', roughness: 0.95 }),
}))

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
const BOUQUET = /bouquet/i
function viewOf(p) {
  const side = SIDE_VIEWS[p.id]
  if (side?.img) return { sm: side.sm || side.img, lg: side.img, depth: side.depth, lean: 0.03, side: true }
  const sm = readyCutout(p.photo_url)
  if (!sm) return { sm: null, lg: null, depth: null, lean: 0 }
  return { sm, lg: readyCutout(p.photo_url, 'lg'), depth: readyDepth(p.photo_url), lean: BOUQUET.test(p.category || '') ? 0.1 : LEAN }
}

// A ceramic vase, its stems hidden inside
const VASE_TONES = ['#ebe5da', '#c8b59c', '#3b3734', '#a9ae9a', '#d8c6b4']
function Vase({ r, h, tone }) {
  const geo = useMemo(() => new THREE.LatheGeometry(
    [[0, 0], [0.82, 0], [0.95, 0.03], [1, 0.22], [0.93, 0.58], [0.66, 0.84], [0.58, 0.94], [0.63, 1], [0.57, 1], [0.5, 0.95], [0.4, 0.9]]
      .map(([a, b]) => new THREE.Vector2(a * r, b * h)), 56), [r, h])
  useEffect(() => () => geo.dispose(), [geo])
  return (
    <mesh geometry={geo} castShadow receiveShadow>
      <meshPhysicalMaterial color={tone} roughness={0.42} clearcoat={0.35} clearcoatRoughness={0.3} side={THREE.DoubleSide} />
    </mesh>
  )
}

function Toy({ p, cab, index, per, onPick, picked, sharp }) {
  const view = useMemo(() => viewOf(p), [p])
  const cut = view.sm
  const [tex, setTex] = useState(null)
  const [depth, setDepth] = useState(null)
  useEffect(() => {
    let live = true
    loadTexture(cut || sizedPhoto(p.photo_url, 640)).then(t => { if (live && t) setTex(t) })
    if (view.depth) loadDepth(view.depth).then(d => { if (live) setDepth(d || false) })
    return () => { live = false }
  }, [cut, view.depth, p.photo_url])
  // the sharp picture once its cabinet is open
  useEffect(() => {
    if (!sharp || !view.lg) return
    let live = true
    loadTexture(view.lg).then(t => { if (live && t) setTex(t) })
    return () => { live = false }
  }, [sharp, view.lg])

  const vase = BOUQUET.test(p.category || '') && !!cut
  const aspect = tex?.image ? tex.image.width / tex.image.height : null
  const dims = useMemo(() => {
    if (!aspect) return null
    const maxW = Math.min(slotW(per) * 0.9, view.side ? 0.7 : 0.62), maxH = ROW_H * (vase ? 0.84 : 0.78)
    let w = maxW, h = maxW / aspect
    if (h > maxH) { h = maxH; w = maxH * aspect }
    return { w, h }
  }, [aspect, per, view.side, vase])
  const ready = cut && dims && (depth !== null || !view.depth)
  const firstImg = useRef(null)
  if (tex?.image && !firstImg.current) firstImg.current = tex.image
  const shape = useMemo(() => {
    if (!ready) return null
    const relief = Math.min(CAB_D - 0.16, Math.max(dims.w, dims.h) * (view.side ? 0.24 : 0.42))
    return reliefOf(dims.w, dims.h, depth || null, depth ? relief : 0, firstImg.current, view.lean)
  }, [ready, dims, depth, view.side, view.lean])
  useEffect(() => () => shape?.geo.dispose(), [shape])

  const { shelf, col } = slotOf(index, per)
  const out = isSoldOut(p)
  const turn = view.side ? (((index * 37) % 5) - 2) * 0.03 : (((index * 37) % 7) - 3) * 0.04   // stood a little this way or that
  const tap = e => { if (e.delta > 8) return; e.stopPropagation(); onPick(cab, index) }
  if (!dims || !tex) return null
  const mat = (
    <meshStandardMaterial map={tex} alphaTest={cut ? 0.5 : 0} alphaToCoverage={!!cut} side={THREE.DoubleSide} roughness={0.42} metalness={0.05}
      color={out ? '#8a837b' : '#ffffff'} emissive={out ? '#4a4540' : '#ffffff'} emissiveMap={tex}
      emissiveIntensity={picked ? 0.34 : 0.22} envMapIntensity={0.8} />
  )
  // a vase sized to the stems, the bouquet standing in it
  const vh = vase && shape ? Math.min(0.17, Math.max(0.1, dims.h * 0.3)) : 0
  const vr = vase && shape ? Math.min(0.09, Math.max(0.05, shape.footW * 0.6 + 0.012)) : 0
  return (
    <group position={[slotX(col, per), shelfY(shelf), 0]} rotation={[0, turn, 0]}>
      <mesh position={[0, 0.003, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[vase ? vr * 3 : dims.w * 1.05, vase ? vr * 2.6 : 0.2, 1]} raycast={() => null}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={shadowTex()} transparent depthWrite={false} />
      </mesh>
      {shape ? (
        <>
          <group position={[vase ? -shape.foot : 0, shape.lift + 0.002 + (vase ? vh * 0.3 : 0), shape.back]} rotation={[-view.lean, 0, 0]}>
            <mesh geometry={shape.geo} castShadow onClick={tap}>{mat}</mesh>
          </group>
          {vase && <Vase r={vr} h={vh} tone={VASE_TONES[index % VASE_TONES.length]} />}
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

function Cabinet({ cab, data, onCabinet, onPick, focused, pickedIndex }) {
  const M = mats()
  const plaque = useMemo(() => plaqueTexture(data.title, data.part ? 'continued' : `${data.items.length} set${data.items.length === 1 ? '' : 's'}`), [data.title, data.part, data.items.length])
  useEffect(() => () => plaque.dispose(), [plaque])
  const t = 0.026, midY = BASE + IN_H / 2
  return (
    <group position={[cab.x, 0, cab.z]} rotation={[0, cab.ry, 0]}
      onClick={e => { if (e.delta > 8) return; e.stopPropagation(); onCabinet(cab.i) }}>
      {/* the cupboard below, its name in brass */}
      <mesh position={[0, BASE / 2 + 0.04, 0]} material={M.wood} receiveShadow><boxGeometry args={[CAB_W, BASE - 0.08, CAB_D]} /></mesh>
      <mesh position={[0, 0.04, -0.03]} material={M.black}><boxGeometry args={[CAB_W, 0.08, CAB_D - 0.06]} /></mesh>
      <mesh position={[0, BASE * 0.5, CAB_D / 2 + 0.002]} material={M.black}><planeGeometry args={[0.004, BASE - 0.1]} /></mesh>
      <mesh position={[0, BASE * 0.62, CAB_D / 2 + 0.003]}>
        <planeGeometry args={[CAB_W * 0.62, CAB_W * 0.62 * 200 / 1024]} />
        <meshBasicMaterial map={plaque} transparent toneMapped={false} depthWrite={false} />
      </mesh>
      {/* the bronze case */}
      {[-1, 1].map(s => (
        <mesh key={s} position={[s * (CAB_W / 2 - t / 2), BASE + (IN_H + RAIL) / 2, 0]} material={M.bronze}><boxGeometry args={[t, IN_H + RAIL, CAB_D]} /></mesh>
      ))}
      <mesh position={[0, CAB_TOP - RAIL / 2, 0]} material={M.bronze}><boxGeometry args={[CAB_W, RAIL, CAB_D]} /></mesh>
      <mesh position={[0, BASE + 0.006, CAB_D / 2 - 0.01]} material={M.bronze}><boxGeometry args={[CAB_W, 0.012, 0.02]} /></mesh>
      {/* the wall above, flush with the front */}
      <mesh position={[0, (CAB_TOP + CEIL) / 2, CAB_D / 2]} material={M.wall}><planeGeometry args={[CAB_W, CEIL - CAB_TOP]} /></mesh>
      {/* the lit inside */}
      <mesh position={[0, midY, -CAB_D / 2 + 0.005]}>
        <planeGeometry args={[CAB_W - 2 * t, IN_H]} />
        <meshBasicMaterial map={caseTex()} color={focused ? '#ffffff' : '#efe4d4'} toneMapped={false} />
      </mesh>
      {[-1, 1].map(s => (
        <mesh key={s} position={[s * (CAB_W / 2 - t - 0.001), midY, 0]} rotation={[0, -s * Math.PI / 2, 0]}>
          <planeGeometry args={[CAB_D - 0.01, IN_H]} />
          <meshBasicMaterial map={caseTex()} color="#a8957d" toneMapped={false} />
        </mesh>
      ))}
      <mesh position={[0, BASE + 0.0015, 0]} rotation={[-Math.PI / 2, 0, 0]} material={M.caseFloor} receiveShadow><planeGeometry args={[CAB_W - 2 * t, CAB_D - 0.01]} /></mesh>
      {/* glass shelves, a strip of light under each */}
      {Array.from({ length: SHELVES - 1 }, (_, k) => (
        <group key={k} position={[0, BASE + (k + 1) * ROW_H, 0]}>
          <mesh material={M.shelf} receiveShadow><boxGeometry args={[CAB_W - 2 * t, 0.01, CAB_D - 0.03]} /></mesh>
          <mesh position={[0, 0, CAB_D / 2 - 0.016]} material={M.shelfEdge}><boxGeometry args={[CAB_W - 2 * t, 0.01, 0.003]} /></mesh>
        </group>
      ))}
      {Array.from({ length: SHELVES }, (_, k) => (
        <mesh key={k} position={[0, BASE + (k + 1) * ROW_H - 0.012 - (k === SHELVES - 1 ? 0.004 : 0), CAB_D / 2 - 0.05]} material={M.led}>
          <boxGeometry args={[CAB_W - 0.1, 0.006, 0.012]} />
        </mesh>
      ))}
      {data.items.map((p, i) => (
        <Toy key={p.id} p={p} cab={cab.i} index={i} per={data.per} onPick={onPick} sharp={focused} picked={focused && pickedIndex === i} />
      ))}
      {/* the glass door and its handle — taps go through it to the toys */}
      <mesh position={[0, midY, CAB_D / 2 - 0.004]} material={M.glass} raycast={() => null}><planeGeometry args={[CAB_W - 2 * t, IN_H]} /></mesh>
      <mesh position={[0, midY, CAB_D / 2 - 0.002]} raycast={() => null}>
        <planeGeometry args={[CAB_W - 2 * t, IN_H]} />
        <meshBasicMaterial map={sheenTex()} transparent opacity={focused ? 0.12 : 0.3} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh position={[CAB_W / 2 - 0.07, midY - 0.1, CAB_D / 2 + 0.012]} material={M.bronze}><boxGeometry args={[0.012, 0.55, 0.018]} /></mesh>
      {/* its glow on the floor */}
      <mesh position={[0, 0.002, CAB_D / 2 + 0.7]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
        <planeGeometry args={[CAB_W * 0.95, 1.4]} />
        <meshBasicMaterial map={poolTex()} color="#ffcf91" transparent opacity={0.16} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  )
}

// The open bookcase at the end of the cabinets
function Bookcase({ x, z }) {
  const M = mats()
  const books = useMemo(() => {
    const r = seeded(41), out = []
    const tones = ['#5b4a3c', '#8c7b66', '#c9bba4', '#3f4a4a', '#7a5a44', '#d8cfc0', '#2f2a27', '#9a8a70']
    ;[0, 1, 3].forEach(row => {
      let bx = -SHELF_W / 2 + 0.1
      const end = row === 1 ? 0.05 : SHELF_W / 2 - 0.12
      while (bx < end) {
        const w = 0.025 + r() * 0.03, h = 0.2 + r() * 0.12
        out.push({ x: bx + w / 2, y: BASE + row * ROW_H + h / 2, w, h, d: 0.17 + r() * 0.05, c: tones[Math.floor(r() * tones.length)], lean: bx > end - 0.08 ? -0.12 : 0 })
        bx += w + 0.003
      }
    })
    return out
  }, [])
  const ledges = [0, 1, 2, 3, 4]
  return (
    <group position={[x, 0, z]} raycast={() => null}>
      <mesh position={[0, BASE / 2 + 0.04, 0]} material={M.wood} receiveShadow><boxGeometry args={[SHELF_W, BASE - 0.08, CAB_D]} /></mesh>
      <mesh position={[0, 0.04, -0.03]} material={M.black}><boxGeometry args={[SHELF_W, 0.08, CAB_D - 0.06]} /></mesh>
      <mesh position={[0, BASE + IN_H / 2, -CAB_D / 2 + 0.01]} material={M.darkWood} receiveShadow><boxGeometry args={[SHELF_W, IN_H + RAIL, 0.02]} /></mesh>
      {[-1, 1].map(s => <mesh key={s} position={[s * (SHELF_W / 2 - 0.015), BASE + (IN_H + RAIL) / 2, 0]} material={M.wood}><boxGeometry args={[0.03, IN_H + RAIL, CAB_D]} /></mesh>)}
      {ledges.map(k => (
        <mesh key={k} position={[0, BASE + k * ROW_H + (k === 4 ? -0.015 : 0), 0]} material={M.wood} receiveShadow castShadow={false}><boxGeometry args={[SHELF_W, 0.03, CAB_D]} /></mesh>
      ))}
      <mesh position={[0, (CAB_TOP + CEIL) / 2, CAB_D / 2]} material={M.wall}><planeGeometry args={[SHELF_W, CEIL - CAB_TOP]} /></mesh>
      {books.map((b, i) => (
        <mesh key={i} position={[b.x, b.y + 0.015, -0.04]} rotation={[0, 0, b.lean]} castShadow receiveShadow>
          <boxGeometry args={[b.w, b.h, b.d]} />
          <meshStandardMaterial color={b.c} roughness={0.8} />
        </mesh>
      ))}
      {/* a stone ball and a vase */}
      <mesh position={[0.22, BASE + ROW_H + 0.1, 0]} castShadow><sphereGeometry args={[0.09, 32, 24]} /><meshStandardMaterial color="#cfc6b8" roughness={0.45} /></mesh>
      <mesh position={[-0.2, BASE + 2 * ROW_H + 0.13, -0.02]} castShadow>
        <latheGeometry args={[[[0, 0], [0.07, 0.005], [0.09, 0.08], [0.05, 0.2], [0.035, 0.26], [0.04, 0.27]].map(([a, b]) => new THREE.Vector2(a, b)), 32]} />
        <meshStandardMaterial color="#1f1a17" roughness={0.3} />
      </mesh>
      <mesh position={[0.18, BASE + 2 * ROW_H + 0.06, 0]} castShadow><boxGeometry args={[0.22, 0.09, 0.16]} /><meshStandardMaterial color="#b9a58a" roughness={0.7} /></mesh>
    </group>
  )
}

function CoffeeTable({ x, z }) {
  const M = mats()
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 0.355, 0]} material={M.stone} castShadow receiveShadow><cylinderGeometry args={[0.52, 0.52, 0.05, 64]} /></mesh>
      <mesh position={[0, 0.165, 0]} material={M.stone} castShadow><cylinderGeometry args={[0.3, 0.34, 0.33, 48]} /></mesh>
      <mesh position={[0.12, 0.385, 0.08]} castShadow><boxGeometry args={[0.28, 0.035, 0.2]} /><meshStandardMaterial color="#cbbfae" roughness={0.8} /></mesh>
      <mesh position={[0.13, 0.415, 0.07]} rotation={[0, 0.3, 0]} castShadow><boxGeometry args={[0.24, 0.028, 0.17]} /><meshStandardMaterial color="#5b4a3c" roughness={0.8} /></mesh>
      <mesh position={[-0.2, 0.39, -0.12]} castShadow>
        <latheGeometry args={[[[0, 0], [0.06, 0.002], [0.13, 0.04], [0.14, 0.06]].map(([a, b]) => new THREE.Vector2(a, b)), 48]} />
        <meshStandardMaterial color="#b88d63" metalness={0.9} roughness={0.25} side={THREE.DoubleSide} />
      </mesh>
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
        <meshStandardMaterial color="#efe3cf" emissive="#ffcf8f" emissiveIntensity={0.9} roughness={0.9} side={THREE.DoubleSide} />
      </mesh>
      <pointLight position={[0, 1.52, 0]} color="#ffc98a" intensity={2.6} distance={6} decay={2} />
      <mesh position={[0, 0.003, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[2.2, 2.2]} />
        <meshBasicMaterial alphaMap={softTex()} color="#ffbe78" transparent opacity={0.1} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  )
}

// A real model from public/showroom, ready to stand in the room: casting and
// catching shadows, its own lights taken out
const withMeshopt = l => l.setMeshoptDecoder(MeshoptDecoder)
const MODELS = ['sofa.glb', 'chair.glb', 'plant.glb', 'vases.glb']
const preloadModels = () => MODELS.forEach(f => useLoader.preload(GLTFLoader, '/showroom/' + f, withMeshopt))
function useModel(file, prepare) {
  const gltf = useLoader(GLTFLoader, '/showroom/' + file, withMeshopt)
  return useMemo(() => {
    const root = gltf.scene.clone(true)
    const lights = []
    root.traverse(o => {
      if (o.isLight) lights.push(o)
      if (o.isMesh) {
        o.castShadow = true; o.receiveShadow = true
        if (o.material) o.material.envMapIntensity = 0.7
      }
    })
    lights.forEach(l => l.parent && l.parent.remove(l))
    prepare?.(root, gltf)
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

// Sheer curtains drawn across a window, the evening outside glowing through
function Curtain({ x, z, len }) {
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(len, CEIL - 0.08, Math.round(len * 40), 1)
    const p = g.attributes.position
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i)
      p.setZ(i, Math.sin(u * 26) * 0.035 + Math.sin(u * 61) * 0.012)
    }
    g.computeVertexNormals()
    return g
  }, [len])
  return (
    <group position={[x, (CEIL - 0.08) / 2 + 0.02, z]} rotation={[0, Math.PI / 2, 0]}>
      <mesh position={[0, 0.1, -0.12]} userData={{ noAO: true }}>
        <planeGeometry args={[len * 0.9, 2.1]} />
        <meshBasicMaterial color="#3a4a66" />
      </mesh>
      <mesh geometry={geo} userData={{ noAO: true }}>
        <meshStandardMaterial color="#efe8dc" transparent opacity={0.82} roughness={1} side={THREE.DoubleSide}
          emissive="#55617a" emissiveIntensity={0.18} depthWrite={false} />
      </mesh>
    </group>
  )
}

function Room({ room }) {
  useMemo(preloadModels, [])
  const { roomW, roomD, backZ, runL, runR } = room
  const M = mats()
  const cz = backZ + roomD / 2
  const floor = useMemo(() => floorMaps(roomW / 2.2, roomD / 1.1), [roomW, roomD])
  const rug = useMemo(() => { const t = rugTex().clone(); t.repeat.set(3, 3.5); t.needsUpdate = true; return t }, [])
  const downlights = useMemo(() => {
    const out = []
    for (let x = runL + 0.35; x < runR - 0.2; x += 0.65) out.push([x, backZ + CAB_D + 0.12, 0.03])
    for (let z = backZ + 1.4; z < backZ + roomD - 1; z += 2.6) { out.push([-roomW / 2 + 0.45, z, 0.04]); if (z > backZ + 1.3 + (room.side + 0.2) * CAB_W) out.push([roomW / 2 - 0.45, z, 0.04]) }
    out.push([-0.4, backZ + 3.6, 0.045], [-0.4, backZ + 5.4, 0.045])
    return out
  }, [runL, runR, backZ, roomW, roomD, room.side])
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, cz]} receiveShadow>
        <planeGeometry args={[roomW, roomD]} />
        <meshStandardMaterial {...floor} color="#b3a395" roughness={0.42} envMapIntensity={0.4} />
      </mesh>
      {/* walls, skirting and ceiling */}
      <mesh position={[0, CEIL / 2, backZ]} material={M.wall} receiveShadow><planeGeometry args={[roomW, CEIL]} /></mesh>
      <mesh position={[-roomW / 2, CEIL / 2, cz]} rotation={[0, Math.PI / 2, 0]} material={M.wall} receiveShadow><planeGeometry args={[roomD, CEIL]} /></mesh>
      <mesh position={[roomW / 2, CEIL / 2, cz]} rotation={[0, -Math.PI / 2, 0]} material={M.wall} receiveShadow><planeGeometry args={[roomD, CEIL]} /></mesh>
      <mesh position={[0, CEIL, cz]} rotation={[Math.PI / 2, 0, 0]} material={M.ceiling}><planeGeometry args={[roomW, roomD]} /></mesh>
      {[[0, backZ + 0.006, roomW, 0], [-roomW / 2 + 0.006, cz, roomD, Math.PI / 2], [roomW / 2 - 0.006, cz, roomD, -Math.PI / 2]].map(([x, z, l, ry], i) => (
        <mesh key={i} position={[x, 0.05, z]} rotation={[0, ry, 0]}><boxGeometry args={[l, 0.1, 0.012]} /><meshStandardMaterial color="#e4ddd2" roughness={0.6} /></mesh>
      ))}
      {/* a dark slot in the ceiling along the cabinets, lights set in it; downlights over the room */}
      <mesh position={[(runL + runR) / 2, CEIL - 0.002, backZ + CAB_D + 0.12]} rotation={[Math.PI / 2, 0, 0]}><planeGeometry args={[runR - runL, 0.16]} /><meshBasicMaterial color="#0b0908" /></mesh>
      {downlights.map(([x, z, r], i) => (
        <group key={i} position={[x, CEIL - 0.004, z]} rotation={[Math.PI / 2, 0, 0]}>
          <mesh><ringGeometry args={[r, r * 1.35, 32]} /><meshStandardMaterial color="#d9d4cc" roughness={0.4} metalness={0.3} /></mesh>
          <mesh position={[0, 0, -0.001]}><circleGeometry args={[r, 32]} /><meshBasicMaterial color={new THREE.Color(3, 2.7, 2.3)} /></mesh>
        </group>
      ))}
      {/* the sitting area, facing the display wall */}
      <mesh position={[-0.4, 0.006, backZ + 3.9]} receiveShadow>
        <boxGeometry args={[3.4, 0.012, 2.6]} />
        <meshStandardMaterial map={rug} color="#d8d0c4" roughness={1} />
      </mesh>
      <CoffeeTable x={-0.4} z={backZ + 3.45} />
      <FloorLamp x={-2.95} z={backZ + 2.45} />
      <Curtain x={-roomW / 2 + 0.12} z={backZ + 2.6 + (roomD - 3.2) / 2} len={roomD - 3.4} />
      {/* each piece appears as soon as it has loaded */}
      <Suspense fallback={null}><Sofa position={[-0.4, 0, backZ + 4.85]} rotation={[0, Math.PI, 0]} /></Suspense>
      <Suspense fallback={null}><Chair position={[-2.35, 0, backZ + 3.3]} rotation={[0, Math.PI / 2 - 0.45, 0]} /></Suspense>
      <Suspense fallback={null}><HousePlant position={[runL - 0.55, 0, backZ + 0.55]} scale={1.45} rotation={[0, 0.6, 0]} /></Suspense>
      <Suspense fallback={null}><Vases position={[-0.55, 0.38, backZ + 3.3]} scale={1.1} rotation={[0, 0.4, 0]} /></Suspense>
      <Bookcase x={room.shelf.x} z={room.shelf.z} />
    </group>
  )
}

// Reflections: a soft studio light the glass, metal and floor can reflect
function Reflections() {
  const { gl, scene } = useThree()
  useEffect(() => {
    const pm = new THREE.PMREMGenerator(gl)
    const env = pm.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environment = env
    scene.environmentIntensity = 0.3
    pm.dispose()
    return () => { scene.environment = null; env.dispose() }
  }, [gl, scene])
  return null
}

// Light from overhead that casts the shadows: under each toy on its shelf,
// the sofa and table on the floor
function Overhead({ room }) {
  const ref = useRef()
  const { scene } = useThree()
  const cz = room.backZ + room.roomD / 2
  const S = Math.max(room.roomW, room.roomD) / 2 + 0.5
  useEffect(() => {
    const l = ref.current
    l.target.position.set(0, 0, cz)
    scene.add(l.target)
    l.shadow.camera.updateProjectionMatrix()
    return () => { scene.remove(l.target) }
  }, [scene, cz])
  return (
    <directionalLight ref={ref} position={[0.7, 9, cz + 2.4]} intensity={0.9} color="#ffe2bd" castShadow
      shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.015} shadow-radius={3}
      shadow-camera-left={-S} shadow-camera-right={S} shadow-camera-top={S} shadow-camera-bottom={-S}
      shadow-camera-near={2} shadow-camera-far={16} />
  )
}

// The glow the lit cabinets throw into the room, the downlights washing the
// walls, and the lamp by the sofa
function RoomLights({ room }) {
  const { roomW, roomD, backZ, runL, runR, side } = room
  useMemo(() => RectAreaLightUniformsLib.init(), [])
  const back = useRef(), right = useRef()
  useEffect(() => {
    back.current?.lookAt((runL + runR) / 2, BASE + IN_H / 2, backZ + 5)
    right.current?.lookAt(0, BASE + IN_H / 2, backZ + 1.3 + side * CAB_W / 2)
  }, [runL, runR, backZ, side])
  const washers = useMemo(() => {
    const out = []
    for (let z = backZ + 1.4; z < backZ + roomD - 1; z += 2.6) out.push([-roomW / 2 + 0.45, z, -roomW / 2])
    return out
  }, [roomW, roomD, backZ])
  return (
    <>
      <rectAreaLight ref={back} args={['#ffd7a3', 2.6, runR - runL, IN_H]} position={[(runL + runR) / 2, BASE + IN_H / 2, backZ + CAB_D + 0.02]} />
      {side > 0 && <rectAreaLight ref={right} args={['#ffd7a3', 2.6, side * CAB_W, IN_H]} position={[roomW / 2 - CAB_D - 0.02, BASE + IN_H / 2, backZ + 1.3 + side * CAB_W / 2]} />}
      {washers.map(([x, z, wx], i) => <WallWasher key={i} from={[x, CEIL - 0.05, z]} to={[wx, 1.1, z]} />)}
      <WallWasher from={[-0.4, CEIL - 0.05, backZ + 3.6]} to={[-0.4, 0, backZ + 3.6]} power={4} angle={0.7} />
    </>
  )
}
function WallWasher({ from, to, power = 5, angle = 0.62 }) {
  const ref = useRef()
  const { scene } = useThree()
  useEffect(() => {
    const l = ref.current
    l.target.position.set(...to); scene.add(l.target)
    return () => { scene.remove(l.target) }
  }, [scene, to])
  return <spotLight ref={ref} position={from} color="#ffd6a0" intensity={power} angle={angle} penumbra={0.9} decay={2} distance={7} />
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
    ao.updateGtaoMaterial({ radius: 0.45, distanceExponent: 1.6, thickness: 1.2, scale: 1.25, samples: light ? 8 : 14 })
    ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: light ? 5 : 8, rings: 2, samples: light ? 8 : 14 })
    ao.blendIntensity = 1
    c.addPass(ao)
    c.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.16, 0.4, 1.6))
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

// The camera: flies between shots. A shot is where it stands and what it looks
// at. In the room the visitor drags to look around; up close they drag to walk
// a little way round the cabinet or toy, and a toy's view drifts gently so its
// depth shows.
function CameraRig({ shot, yaw, orbit }) {
  const { camera } = useThree()
  const cur = useRef({ look: new THREE.Vector3(0, 1, -3) })
  const tween = useRef(null)
  const look = useRef(new THREE.Vector3())
  const dest = useRef(new THREE.Vector3())
  const turn = useRef(0)
  useEffect(() => {
    tween.current = { fromPos: camera.position.clone(), fromLook: cur.current.look.clone(), t0: performance.now(), dur: shot.dur || 1300 }
  }, [shot, camera])
  useFrame(({ clock }) => {
    const to = shot
    let toLook = to.look
    dest.current.copy(to.pos)
    if (to.kind === 'room') {
      const L = 5
      toLook = look.current.set(to.pos.x + Math.sin(yaw.current) * L, to.look.y, to.pos.z - Math.cos(yaw.current) * L)
    } else if (to.kind === 'cab' || to.kind === 'toy') {
      turn.current += (orbit.current - turn.current) * 0.12
      const a = turn.current + (to.kind === 'toy' ? Math.sin(clock.elapsedTime * 0.55) * 0.05 : 0)
      const dx = to.pos.x - to.look.x, dz = to.pos.z - to.look.z
      const c = Math.cos(a), s = Math.sin(a)
      dest.current.set(to.look.x + dx * c + dz * s, to.pos.y, to.look.z - dx * s + dz * c)
    }
    const tw = tween.current
    if (tw) {
      const k = ease(Math.min(1, (performance.now() - tw.t0) / tw.dur))
      camera.position.lerpVectors(tw.fromPos, dest.current, k)
      cur.current.look.lerpVectors(tw.fromLook, toLook, k)
      if (k >= 1) tween.current = null
    } else {
      camera.position.copy(dest.current)
      cur.current.look.lerp(toLook, 0.18)
    }
    camera.lookAt(cur.current.look)
  })
  return null
}

function Scene({ cabs, layout, focus, onCabinet, onPick, shot, yaw, orbit, light }) {
  return (
    <>
      <color attach="background" args={[BG]} />
      <Reflections />
      <hemisphereLight args={['#ffe7c8', '#3a2c22', 0.35]} />
      <Overhead room={layout} />
      <RoomLights room={layout} />
      <Room room={layout} />
      {layout.placed.map((c, i) => (
        <Cabinet key={i} cab={{ ...c, i }} data={cabs[i]} onCabinet={onCabinet} onPick={onPick}
          focused={focus.cab === i} pickedIndex={focus.cab === i ? focus.item : null} />
      ))}
      <CameraRig shot={shot} yaw={yaw} orbit={orbit} />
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
  const layout = useMemo(() => layoutRoom(cabs.length), [cabs.length])
  const [focus, setFocus] = useState({ cab: null, item: null })
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight })
  const [added, setAdded] = useState(null)
  const [hint, setHint] = useState(true)
  const yaw = useRef(0)
  const orbit = useRef(0)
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
    const vf = Math.tan(THREE.MathUtils.degToRad(25))
    const hf = vf * (size.w / size.h)
    return Math.max(w / 2 / hf, h / 2 / (vf * (portrait ? 0.62 : 0.86)))
  }, [size.w, size.h, portrait])

  const shot = useMemo(() => {
    const f = focus
    const { backZ, roomD } = layout
    if (f.intro) return { kind: 'aerial', pos: new THREE.Vector3(0, 10.5, backZ + roomD + 1.5), look: new THREE.Vector3(0, 0.4, backZ + roomD * 0.38), dur: 10 }
    if (f.cab == null) {
      return { kind: 'room', pos: new THREE.Vector3(-0.2, 1.55, backZ + (portrait ? 7.5 : 7.7)), look: new THREE.Vector3(-0.2, portrait ? 1.15 : 1.12, backZ), dur: f.fromAerial ? 3000 : 1300 }
    }
    const c = layout.placed[f.cab]
    if (f.item == null) {
      const d = fitDist(CAB_W + 0.3, IN_H + 0.55)
      const ty = BASE + IN_H / 2 - (portrait ? 0.42 : 0.1)
      return { kind: 'cab', pos: toWorld(c, 0, BASE + IN_H / 2 + 0.12, CAB_D / 2 + d), look: toWorld(c, 0, ty, 0), dur: 1400 }
    }
    // up close to a toy, from the angle its photo was taken from
    const per = cabs[f.cab].per
    const v = viewOf(cabs[f.cab].items[f.item])
    const lean = v.side ? 0.05 : Math.max(0.1, v.lean)        // side-on photos: at eye level
    const { shelf, col } = slotOf(f.item, per)
    const x = slotX(col, per), y = shelfY(shelf) + ROW_H * 0.36
    const d = fitDist(Math.min(slotW(per) * 1.6, 0.95), ROW_H * 1.55) + 0.1
    return { kind: 'toy', pos: toWorld(c, x, y + d * Math.sin(lean) * 0.8, d * Math.cos(lean)), look: toWorld(c, x, y - (portrait ? 0.2 : 0.04), 0), dur: 1100 }
  }, [focus, layout, fitDist, portrait, cabs])

  // Opens on an aerial view, then glides down into the room
  useEffect(() => {
    setFocus({ cab: null, item: null, intro: true })
    const t = setTimeout(() => setFocus({ cab: null, item: null, fromAerial: true }), 350)
    return () => clearTimeout(t)
  }, [])
  useEffect(() => { const t = setTimeout(() => setHint(false), 6000); return () => clearTimeout(t) }, [])

  const openCab = useCallback(i => { setHint(false); setFocus({ cab: i, item: null }) }, [])
  const pick = useCallback((cabI, idx) => { setHint(false); setFocus(f => f.cab === cabI ? { cab: cabI, item: idx } : { cab: cabI, item: null }) }, [])
  const back = () => setFocus(f => f.item != null ? { cab: f.cab, item: null } : { cab: null, item: null })
  const close = () => { if (window.history.length > 1) window.history.back(); else navigate('/') }

  // Look around the room by dragging, while no cabinet is open
  const drag = useRef(null)
  const onDown = e => { drag.current = { x: e.clientX, yaw: yaw.current, orbit: orbit.current } }
  const onMove = e => {
    if (!drag.current) return
    const dx = e.clientX - drag.current.x
    if (focus.cab == null) yaw.current = THREE.MathUtils.clamp(drag.current.yaw - dx / size.w * 2.2, -1.25, 1.25)
    else orbit.current = THREE.MathUtils.clamp(drag.current.orbit - dx / size.w * 1.4, -0.45, 0.45)
  }
  const onUp = () => { drag.current = null }
  // Each time the room view comes back it faces the back wall again
  useEffect(() => { if (focus.cab != null) yaw.current = 0 }, [focus.cab])
  useEffect(() => { orbit.current = 0 }, [focus.cab, focus.item])

  const cab = focus.cab != null ? cabs[focus.cab] : null
  const item = cab && focus.item != null ? cab.items[focus.item] : null
  const add = p => { addToCart(p, 1); setAdded(p.id); setTimeout(() => setAdded(a => a === p.id ? null : a), 1800) }

  if (!ok) return (
    <div className="sr-root sr-fallback"><ShowroomStyles />
      <p>Your browser can't show the 3D showroom.</p>
      <button className="sr-btn" onClick={() => navigate('/products')}>Browse all toys</button>
    </div>
  )

  return (
    <div className="sr-root" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}>
      <ShowroomStyles />
      {!loading && cabs.length > 0 && (
        <Canvas className="sr-canvas" dpr={[1, light ? 1.5 : 1.75]} shadows camera={{ fov: 50, near: 0.05, far: 80, position: [0, 13, 9] }}
          gl={{ antialias: true, powerPreference: 'high-performance', toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 0.78 }}>
          <Scene cabs={cabs} layout={layout} focus={focus} onCabinet={openCab} onPick={pick} shot={shot} yaw={yaw} orbit={orbit} light={light} />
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

      {hint && focus.cab == null && !loading && (
        <div className="sr-hint"><Hand size={16} /> Tap a cabinet to look inside · drag to look around</div>
      )}

      {/* A cabinet is open: what is inside it */}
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
    .sr-vignette{ position:absolute; inset:0; pointer-events:none; background:radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0) 55%, rgba(0,0,0,.42) 100%); }
    .sr-wait{ position:absolute; inset:0; display:flex; align-items:center; justify-content:center; color:#c9a77a; font-size:14px; letter-spacing:.5px; }
    .sr-fallback{ display:flex; flex-direction:column; align-items:center; justify-content:center; gap:14px; }
    .sr-top{ position:absolute; top:0; left:0; right:0; display:flex; align-items:center; justify-content:space-between; padding:calc(env(safe-area-inset-top) + 14px) 16px 14px; pointer-events:none; }
    .sr-top > *{ pointer-events:auto; }
    .sr-title{ font-weight:800; font-size:15px; letter-spacing:2px; text-transform:uppercase; color:#f3e6cf; text-shadow:0 2px 12px rgba(0,0,0,.6); }
    .sr-round{ width:42px; height:42px; border-radius:50%; border:1px solid rgba(243,230,207,.25); background:rgba(23,17,14,.55); color:#f3e6cf; display:flex; align-items:center; justify-content:center; cursor:pointer; backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px); }
    .sr-bag{ position:relative; }
    .sr-bag i{ position:absolute; top:-3px; right:-3px; min-width:18px; height:18px; padding:0 4px; border-radius:9px; background:#FFA500; color:#fff; font-style:normal; font-size:10.5px; font-weight:800; display:flex; align-items:center; justify-content:center; }
    .sr-hint{ position:absolute; left:50%; bottom:calc(env(safe-area-inset-bottom) + 26px); transform:translateX(-50%); display:flex; align-items:center; gap:8px; padding:10px 16px; border-radius:99px; background:rgba(23,17,14,.7); border:1px solid rgba(243,230,207,.2); font-size:13px; white-space:nowrap; backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px); animation:srUp .5s ease both .8s; }
    .sr-panel{ position:absolute; left:12px; right:12px; bottom:calc(env(safe-area-inset-bottom) + 12px); max-width:560px; margin:0 auto; padding:16px; border-radius:22px; background:rgba(30,22,18,.82); border:1px solid rgba(243,230,207,.16); box-shadow:0 20px 60px rgba(0,0,0,.45); backdrop-filter:blur(18px) saturate(1.2); -webkit-backdrop-filter:blur(18px) saturate(1.2); animation:srUp .45s cubic-bezier(.2,.8,.2,1) both .35s; touch-action:pan-x; }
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
    .sr-hint{ animation-name:srHint; } @keyframes srHint{ from{ opacity:0; transform:translate(-50%,12px); } to{ opacity:1; transform:translate(-50%,0); } }
    @media (min-width:900px){ .sr-panel{ left:auto; right:28px; bottom:28px; width:440px; } }
  `}</style>
}
