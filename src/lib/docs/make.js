// Makes a document's file in the browser and saves it. The parts that write
// PDFs and Excel files are only loaded the first time one is asked for.

import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { getSettings } from '../settings'
import { localToday } from '../dates'
import { printHtml } from '../printWindow'
import { reportWorkbook, reportPdf, reportCsv } from './files'
import { workbook, XLSX_TYPE } from './workbook'
import { fileName, longDay } from './reports'

/** The business's own details, from Settings, for the top of a document. */
export function business() {
  const s = getSettings()
  return {
    name: (s.businessName || "Brick's & Joy").trim(),
    line: [s.address, s.phone && `Phone ${s.phone}`, s.email, s.tin && `TIN ${s.tin}`].filter(Boolean).join('  |  '),
  }
}
export const madeOn = () => longDay(localToday())

export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

// Loaded once and kept; tried again next time if it failed
const kept = {}
const once = (key, load) => (kept[key] = kept[key] || load().catch(e => { delete kept[key]; throw e }))

export const LOGO = '/logo-full.png'
// The shop's logo on white, at the size a document needs. A document without it
// is still a document, so a logo that won't load is left out.
const logo = () => once('logo', async () => {
  const img = new Image()
  img.src = LOGO
  await img.decode()
  const c = document.createElement('canvas')
  c.width = 420; c.height = Math.round(420 * img.naturalHeight / img.naturalWidth)
  const g = c.getContext('2d')
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
  g.imageSmoothingQuality = 'high'
  g.drawImage(img, 0, 0, c.width, c.height)
  const url = c.toDataURL('image/png')
  return { url, ratio: c.width / c.height, bytes: Uint8Array.from(atob(url.split(',')[1]), x => x.charCodeAt(0)) }
}).catch(() => null)

const base64 = async path => {
  const res = await fetch(path)
  if (!res.ok) throw new Error(`${path}: ${res.status}`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(s)
}
const fonts = () => once('fonts', async () => {
  const [regular, bold] = await Promise.all([base64('/fonts/doc-regular.ttf'), base64('/fonts/doc-bold.ttf')])
  return { regular, bold }
}).catch(() => null)

// Text the document font has no letters for, drawn by the browser
const pictures = new Map()
function picture(text, size, bold, color) {
  const key = [text, size, bold, color].join('|')
  if (!pictures.has(key)) {
    const k = 4, c = document.createElement('canvas'), g = c.getContext('2d')
    const font = `${bold ? 600 : 400} ${size * k}px Inter, Arial, "Noto Sans Thaana", "MV Boli", sans-serif`
    g.font = font
    c.width = Math.max(1, Math.ceil(g.measureText(text).width) + 2); c.height = Math.ceil(size * k * 1.6)
    g.font = font; g.fillStyle = color; g.textBaseline = 'alphabetic'
    g.fillText(text, 1, size * k * 1.15)
    pictures.set(key, { name: `t${pictures.size}`, url: c.toDataURL('image/png'), width: c.width / k, height: c.height / k, ascent: size * 1.15 })
  }
  return pictures.get(key)
}

const zipClass = () => import('jszip').then(m => m.default || m)

/** Save sheets made elsewhere (see workbook.js) as one Excel file. */
export async function saveWorkbook(build, name, title) {
  const [JSZip, mark] = await Promise.all([zipClass(), logo()])
  const biz = business()
  const zip = workbook(JSZip, build({ biz, logo: mark, made: madeOn() }), { title, author: biz.name })
  saveBlob(await zip.generateAsync({ type: 'blob', mimeType: XLSX_TYPE, compression: 'DEFLATE' }), name)
}

/** @param format 'pdf', 'xlsx' or 'csv' */
export async function saveReport(report, format) {
  const biz = business(), made = madeOn()
  const name = `${fileName(biz.name, report.title, report.stamp)}.${format}`
  if (format === 'csv') return saveBlob(new Blob([reportCsv(report)], { type: 'text/csv;charset=utf-8' }), name)
  if (format === 'xlsx') {
    const [JSZip, mark] = await Promise.all([zipClass(), logo()])
    const zip = reportWorkbook(JSZip, report, { biz, made, logo: mark })
    return saveBlob(await zip.generateAsync({ type: 'blob', mimeType: XLSX_TYPE, compression: 'DEFLATE' }), name)
  }
  const [{ jsPDF }, mark, face] = await Promise.all([import('jspdf'), logo(), fonts()])
  return saveBlob(reportPdf(jsPDF, report, { biz, made, logo: mark, fonts: face, picture }).output('blob'), name)
}

/** Print what a component draws. Returns null if the browser blocked the window. */
export function printElement(element, title, css) {
  const box = document.createElement('div')
  const root = createRoot(box)
  flushSync(() => root.render(element))
  const body = box.innerHTML
  root.unmount()
  const safe = String(title).replace(/&/g, '&amp;').replace(/</g, '&lt;')
  return printHtml(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${safe}</title><base href="${window.location.origin}/"><style>${css}</style></head><body>${body}</body></html>`, { closeAfter: false })
}
