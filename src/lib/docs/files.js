// Turns a report (see reports.js) into files: Excel, PDF and CSV.

import { workbook, colName, tableRef } from './workbook'

const NAVY = '0D1B2A', ORANGE = 'FFA500', GREY = '6B7785', PALE = 'F4F6F9', RULE = 'C9D1DB'
const NUM = { money: '#,##0.00_);(#,##0.00);"-"_)', int: '#,##0_);(#,##0);"-"_)', pct: '0.0%_);(0.0%);"-"_)', pts: '+0.0" pts"_);-0.0" pts"_);"-"_)' }
const isNum = t => t === 'money' || t === 'int' || t === 'pct' || t === 'pts'

/** How a value reads on paper: 1,234.50, (1,234.50) for a negative, - for nothing. */
export function show(v, type) {
  if (v == null || v === '') return ''
  if (typeof v !== 'number') return type === 'date' ? dayText(v) : String(v)
  const abs = Math.abs(v)
  if (type === 'pts') return Math.abs(v) < 0.05 ? '-' : `${v > 0 ? '+' : '-'}${abs.toFixed(1)} pts`
  const s = type === 'pct' ? `${(abs * 100).toFixed(1)}%` : type === 'int' ? Math.round(abs).toLocaleString('en-US') : abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (!/[1-9]/.test(s)) return '-'
  return v < 0 ? `(${s})` : s
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayText = v => { const m = String(v).match(/^(\d{4})-(\d\d)-(\d\d)/); return m ? `${+m[3]} ${MON[+m[2] - 1] || ''} ${m[1]}` : String(v) }
/** A headline figure, with its currency */
export const showKpi = k => (k.type === 'money' ? `${k.cur || 'MVR'} ${k.v < -0.004 ? `(${show(-k.v, 'money')})` : show(k.v, 'money') === '-' ? '0.00' : show(k.v, 'money')}` : k.type === 'int' ? Math.round(k.v).toLocaleString('en-US') : show(k.v, k.type) || '-')
// A line's cell may carry a type of its own
export const cellOf = (x, col) => (x && typeof x === 'object' ? x : { v: x, type: typeof x === 'string' ? 'text' : col.type })

const stampLine = (r, made) => [r.dated, r.subtitle, `Prepared ${made}`].filter(Boolean).join('  |  ')

// ── Excel ────────────────────────────────────────────────────────────────────

const DARK = { b: true, color: 'FFFFFF', fill: NAVY, valign: 'center' }

// Name, title and dates across the top, then an orange rule
function heading(r, biz, cols, made) {
  const wide = `${colName(Math.max(cols - 1, 0))}`
  const merges = cols > 1 ? [1, 2, 3].map(n => `A${n}:${wide}${n}`) : []
  return {
    merges,
    rows: [
      { h: 18, cells: [{ v: biz.name, s: { b: true, size: 11, color: 'B36B00' } }] },
      { h: 27, cells: [{ v: r.title, s: { b: true, size: 20 } }] },
      { h: 18, cells: [{ v: stampLine(r, made), s: { size: 10, color: GREY } }] },
      { h: 6, cells: Array.from({ length: cols }, () => ({ v: '', s: { bottom: ['medium', ORANGE] } })) },
    ],
  }
}
function notesRows(r, biz, cols, widths, rows, merges) {
  const total = widths.reduce((a, b) => a + b, 0)
  rows.push(null)
  const line = (v, s) => {
    rows.push({ h: 14 * Math.max(1, Math.ceil(v.length / Math.max(total * 1.05, 30))), cells: [{ v, s: { size: 10, color: GREY, wrap: true, valign: 'top', ...s } }] })
    if (cols > 1) merges.push(`A${rows.length}:${colName(cols - 1)}${rows.length}`)
  }
  ;(r.notes || []).forEach(n => line(n))
  if (biz.line) line(biz.line, { color: '8A96A3' })
}
// The logo sits at the right edge of the table, over the heading
function logoAt(widths, logo) {
  if (!logo) return null
  const px = widths.map(w => Math.round(w * 7 + 10))
  const height = 58, width = Math.round(height * logo.ratio)
  let left = px.reduce((a, b) => a + b, 0) - width - 4
  if (left < 330) return null          // too narrow a table: it would cover the title
  let col = 0
  while (col < px.length - 1 && left >= px[col]) left -= px[col++]
  return { data: logo.bytes, width, height, col, colOff: left, row: 0, rowOff: 3 }
}

function tableSheet(r, biz, logo, made) {
  const cols = r.columns
  const widths = cols.map((c, i) => {
    let w = c.label.length + 6            // room for the filter arrow
    const longest = r.rows.slice(0, 3000).reduce((m, row) => Math.max(m, c.type === 'date' ? 12 : c.type === 'link' ? 9 : show(row[i], c.type).length + 2), 0)
    w = Math.max(w, longest, r.totals?.[i] != null ? show(r.totals[i], c.type).length + 3 : 0)
    return Math.min(Math.max(w, 9), c.type === 'text' ? (c.grow ? 56 : 30) : 24)
  })
  // Text beside a number gets a little air. Left is said out loud, as Excel
  // would push a name in Dhivehi to the right. Number headings stop short of the
  // filter arrow.
  const left = cols.map((c, i) => ({ align: 'left', ...(i && isNum(cols[i - 1].type) ? { indent: 1 } : {}) }))
  const { rows, merges } = heading(r, biz, cols.length, made)
  const headAt = rows.length + 1
  rows.push({ h: 24, cells: cols.map((c, i) => ({ v: c.label, s: { ...DARK, ...(isNum(c.type) ? { align: 'right', indent: 2 } : left[i]) } })) })
  let group = null
  r.rows.forEach((row, ri) => {
    const starts = r.groups && r.groups[ri] !== group
    if (r.groups) group = r.groups[ri]
    // A long name goes onto a second line instead of being cut off
    const lines = Math.max(1, ...row.map((v, i) => (cols[i].type === 'text' ? Math.ceil(String(v ?? '').length / (widths[i] * 0.95)) : 1)))
    rows.push({
      h: lines > 1 ? Math.min(lines, 6) * 15 : 17,
      cells: row.map((v, i) => {
        const c = cols[i], s = { ...(starts && ri ? { top: ['thin', RULE] } : {}) }
        if (c.type === 'date') return { v: v || '', s: { ...s, date: true, ...left[i] } }
        if (c.type === 'link') return v ? { v: 'Open slip', link: v, s: { ...s, u: true, color: '1D4ED8' } } : { v: '', s }
        if (isNum(c.type)) return { v: v == null ? '' : v, s: { ...s, num: NUM[c.type], align: 'right', b: c.strong } }
        return { v: v ?? '', s: { ...s, ...left[i], wrap: lines > 1 } }
      }),
    })
  })
  const table = 'Data'
  const names = cols.map(c => c.label)
  const formula = c => (c.ratio ? `IF(${table}[[#Totals],[${tableRef(c.ratio[1])}]]=0,0,${table}[[#Totals],[${tableRef(c.ratio[0])}]]/${table}[[#Totals],[${tableRef(c.ratio[1])}]])` : null)
  if (r.totals) {
    rows.push({
      h: 21,
      cells: cols.map((c, i) => {
        const s = { b: true, fill: PALE, top: ['thin', NAVY], bottom: ['double', NAVY] }
        if (i === 0) return { v: 'Total', s }
        if (c.total) return { v: r.totals[i], f: `SUBTOTAL(109,${table}[${tableRef(c.label)}])`, s: { ...s, num: NUM[c.type], align: 'right' } }
        if (c.ratio) return { v: r.totals[i] ?? 0, f: formula(c), s: { ...s, num: NUM.pct, align: 'right' } }
        return { v: '', s }
      }),
    })
  }
  const end = rows.length
  notesRows(r, biz, cols.length, widths, rows, merges)
  return {
    name: r.title, cols: widths, rows, merges, freeze: headAt, tab: ORANGE, repeat: [headAt, headAt],
    landscape: widths.reduce((a, b) => a + b, 0) > 105, footer: `${biz.name}  |  ${r.title}  |  ${r.dated}`, logo: logoAt(widths, logo),
    tables: [{ name: table, ref: `A${headAt}:${colName(cols.length - 1)}${end}`, totals: !!r.totals, columns: names.map((name, i) => ({ name, label: r.totals && i === 0 ? 'Total' : '', sum: cols[i].total, formula: formula(cols[i]) })) }],
  }
}

function statementSheet(r, biz, logo, made) {
  const cols = r.columns, n = cols.length
  const hasNotes = r.lines.some(l => l.note)
  const widths = [44, ...cols.map(c => Math.max(17, c.label.length + 3)), ...(hasNotes ? [58] : [])]
  const { rows, merges } = heading(r, biz, widths.length, made)
  const headAt = rows.length + 1
  rows.push({ h: 24, cells: [{ v: '', s: DARK }, ...cols.map(c => ({ v: c.label, s: { ...DARK, align: 'right' } })), ...(hasNotes ? [{ v: 'Note', s: { ...DARK, indent: 1, align: 'left' } }] : [])] })
  const at = {}
  r.lines.forEach(l => {
    const row = rows.length + 1
    if (l.key) at[l.key] = row
    if (l.kind === 'head' || l.kind === 'head2') {
      rows.push({ h: l.kind === 'head' ? 26 : 19, cells: [{ v: l.kind === 'head' ? l.label.toUpperCase() : l.label, s: l.kind === 'head' ? { b: true, size: 10, color: 'B36B00', valign: 'bottom' } : { b: true, color: GREY } }] })
      return
    }
    if (l.kind === 'empty') { rows.push({ h: 17, cells: [{ v: l.label, s: { i: true, color: '8A96A3', indent: 1, align: 'left' } }] }); return }
    const strong = l.kind === 'sub' || l.kind === 'total' || l.kind === 'grand'
    const s = strong ? { b: true, top: ['thin', l.kind === 'sub' ? RULE : NAVY], ...(l.kind === 'grand' ? { bottom: ['double', NAVY], fill: PALE } : l.kind === 'total' ? { fill: PALE } : {}) } : l.kind === 'memo' ? { i: true, color: GREY } : {}
    rows.push({
      h: strong ? 20 : 17,
      cells: [{ v: l.label, s: { ...s, ...(strong ? {} : { indent: 1, align: 'left' }) } }, ...cols.map((c, i) => {
        const { v, type } = cellOf(l.vals[i], c), here = colName(i + 1)
        let f
        if (typeof v === 'number' && type === 'money') {
          if (c.diff) f = `${colName(c.diff[0] + 1)}${row}-${colName(c.diff[1] + 1)}${row}`
          else if (l.sum?.length) f = l.sum.map(k => `${here}${at[k]}`).join('+')
        }
        return { v, f, s: { ...s, ...(isNum(type) ? { num: NUM[type] } : {}), align: 'right' } }
      }), ...(hasNotes ? [{ v: l.note || '', s: { ...s, b: false, size: 9, color: GREY, indent: 1, align: 'left', wrap: true } }] : [])],
    })
    if (hasNotes && l.note && l.note.length > 68) rows[rows.length - 1].h = 13 * Math.ceil(l.note.length / 68) + 3
  })
  notesRows(r, biz, widths.length, widths, rows, merges)
  return { name: r.title, cols: widths, rows, merges, freeze: headAt, tab: ORANGE, repeat: [headAt, headAt], landscape: n + (hasNotes ? 2 : 0) > 4, footer: `${biz.name}  |  ${r.title}  |  ${r.dated}`, logo: logoAt(widths, logo) }
}

/** @param opts { biz: { name, line }, logo: { bytes, ratio }, made } @returns the zip */
export const reportWorkbook = (JSZip, r, { biz, logo, made }) =>
  workbook(JSZip, [(r.statement ? statementSheet : tableSheet)(r, biz, logo, made)], { title: `${r.title}, ${r.dated}`, author: biz.name })

// ── CSV ──────────────────────────────────────────────────────────────────────

/** Plain rows for other programs: one heading line, no totals. */
export function reportCsv(r) {
  // A name starting with = or @ would be run as a formula by Excel. The mark at
  // the front of the file tells Excel the text is UTF-8, so – and ’ read right.
  const cell = v => `"${String(v ?? '').replace(/^([=@\t\r]|[+-](?![\d. ()]+$))/, "'$1").replace(/"/g, '""')}"`
  const plain = (v, type) => (typeof v !== 'number' ? v : type === 'int' ? v : type === 'pct' ? `${(v * 100).toFixed(1)}%` : type === 'pts' ? `${v.toFixed(1)} pts` : (Math.abs(v) < 0.005 ? 0 : v).toFixed(2))
  const rows = r.statement
    ? [['Item', ...r.columns.map(c => c.label)], ...r.lines.filter(l => l.vals).map(l => [l.label, ...r.columns.map((c, i) => { const x = cellOf(l.vals[i], c); return plain(x.v, x.type) })])]
    : [r.columns.map(c => c.label), ...r.rows.map(row => row.map((v, i) => plain(v, r.columns[i].type)))]
  return '\ufeff' + rows.map(x => x.map(cell).join(',')).join('\r\n')
}

// ── PDF ──────────────────────────────────────────────────────────────────────

const rgb = h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16))
const A4 = [595.28, 841.89]

/**
 * @param jsPDF the class, passed in so it loads only when a file is made
 * @param opts  { biz, made, logo: { url, ratio }, fonts: { regular, bold } in base64,
 *              picture: (text, size, bold, color) => an image of text the font has no letters for }
 */
export function reportPdf(jsPDF, r, { biz, made, logo, fonts, picture }) {
  const cols = r.statement ? [{ label: '', type: 'text', grow: 3 }, ...r.columns.map((c, at) => ({ ...c, at, grow: 0.5 })).filter(c => !c.filesOnly)] : r.columns.filter(c => !c.filesOnly)
  const from = r.statement ? null : cols.map(c => r.columns.indexOf(c))
  const measure = new jsPDF({ unit: 'pt', format: 'a4' })
  const setup = d => { if (!fonts) return; ['regular', 'bold'].forEach(k => { d.addFileToVFS(`${k}.ttf`, fonts[k]); d.addFont(`${k}.ttf`, 'doc', k === 'bold' ? 'bold' : 'normal') }) }
  setup(measure)
  const family = fonts ? 'doc' : 'helvetica'
  measure.setFont(family, 'normal')
  // Which characters the font can draw
  const face = fonts ? measure.getFont().metadata : null, has = new Map()
  const known = ch => {
    if (!has.has(ch)) { const n = ch.codePointAt(0); has.set(ch, face ? n < 65536 && face.characterToGlyph(n) > 0 : n < 256) }
    return has.get(ch)
  }

  // Width of text, a character at a time and remembered: long lists stay quick
  const widthOf = { normal: new Map(), bold: new Map() }
  const charW = (ch, style) => {
    const m = widthOf[style]
    if (!m.has(ch)) { measure.setFont(family, style); m.set(ch, known(ch) ? measure.getStringUnitWidth(ch) : 0.62) }
    return m.get(ch)
  }
  const textW = (s, size, style = 'normal') => { let w = 0; for (const ch of s) w += charW(ch, style); return w * size }
  const clean = s => String(s ?? '').replace(/[\s\u200b-\u200f\ufe0f]+/g, ' ').trim()
  const wrap = (s, width, size, style, max = 4) => {
    const out = []
    let line = ''
    for (const word of clean(s).split(' ')) {
      const next = line ? `${line} ${word}` : word
      if (textW(next, size, style) <= width + 0.1) { line = next; continue }
      if (line) out.push(line)
      line = word
      while (textW(line, size, style) > width + 0.1 && line.length > 1) {        // one word wider than the column
        let n = 1; while (n < line.length && textW(line.slice(0, n + 1), size, style) <= width) n++
        out.push(line.slice(0, n)); line = line.slice(n)
      }
    }
    if (line || !out.length) out.push(line)
    if (out.length > max) { out.length = max; let l = out[max - 1]; while (l && textW(l + '…', size, style) > width) l = l.slice(0, -1); out[max - 1] = l + '…' }
    return out
  }

  // ── Column widths: what each needs, then shared out over the page ──
  const SIZE = r.statement ? 9.5 : cols.length > 9 ? 7.6 : 8.4, PAD = 5
  const sample = r.statement ? r.lines.filter(l => l.vals).map(l => [l.label, ...l.vals.filter((_, i) => !r.columns[i].filesOnly).map((x, i) => { const c = cellOf(x, cols[i + 1]); return show(c.v, c.type) })])
    : r.rows.slice(0, 1500).map(row => from.map((k, i) => show(row[k], cols[i].type)))
  if (r.totals) sample.push(from.map((k, i) => show(r.totals[k], cols[i].type)))
  const need = cols.map((c, i) => {
    const body = sample.reduce((m, row) => Math.max(m, textW(clean(row[i]), SIZE, isNum(c.type) ? 'bold' : 'normal')), 0)
    const words = Math.max(0, ...clean(c.label).split(' ').map(w => textW(w, SIZE - 0.6, 'bold')))
    const word = c.type === 'text' ? Math.min(90, sample.reduce((m, row) => Math.max(m, ...clean(row[i]).split(' ').map(w => textW(w, SIZE, 'normal'))), 0)) : body
    // A short heading stays on one line if there is room for it
    const head = textW(clean(c.label), SIZE - 0.6, 'bold')
    return { min: Math.max(words, word) + PAD * 2, want: Math.max(words, head < 95 ? head : 0, Math.min(body, c.type === 'text' ? (c.grow ? 230 : 130) : body)) + PAD * 2 }
  })
  const wantAll = need.reduce((a, c) => a + c.want, 0)
  const landscape = !r.statement && wantAll > A4[0] - 72
  const [W, H] = landscape ? [A4[1], A4[0]] : A4
  const L = 36, R = W - 36, room = R - L
  const minAll = need.reduce((a, c) => a + c.min, 0)
  let widths
  if (wantAll <= room) {
    const grow = cols.map(c => (c.grow ? c.grow : 0)), g = grow.reduce((a, b) => a + b, 0)
    widths = need.map((c, i) => c.want + (g ? (room - wantAll) * grow[i] / g : (room - wantAll) / cols.length))
  } else if (minAll <= room) {
    const k = (room - minAll) / (wantAll - minAll)
    widths = need.map(c => c.min + (c.want - c.min) * k)
  } else widths = need.map(c => c.min * room / minAll)
  const x = widths.reduce((a, w) => [...a, a[a.length - 1] + w], [L])

  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: landscape ? 'landscape' : 'portrait', compress: true })
  setup(doc)
  doc.setProperties({ title: `${r.title}, ${r.dated}`, author: biz.name, creator: biz.name })
  const put = (s, px, py, { size = SIZE, style = 'normal', color = NAVY, align } = {}) => {
    const t = clean(s)
    if (!t) return
    const w = textW(t, size, style)
    // A name in another script (Dhivehi, say) or an emoji is drawn as a small
    // picture, since the font has no letters for it
    if (picture && [...t].some(ch => !known(ch))) {
      const img = picture(t, size, style === 'bold', `#${color}`)
      if (img) {
        const fit = Math.min(1, 200 / img.width)
        doc.addImage(img.url, 'PNG', align === 'right' ? px - img.width * fit : px, py - img.ascent * fit, img.width * fit, img.height * fit, img.name, 'FAST')
        return
      }
    }
    doc.setFont(family, style); doc.setFontSize(size); doc.setTextColor(...rgb(color))
    doc.text([...t].filter(known).join(''), align === 'right' ? px - w : px, py)
  }
  const box = (px, py, w, h, color) => { doc.setFillColor(...rgb(color)); doc.rect(px, py, w, h, 'F') }
  const rule = (x1, x2, py, color = RULE, w = 0.5) => { doc.setDrawColor(...rgb(color)); doc.setLineWidth(w); doc.line(x1, py, x2, py) }

  // ── Top of the first page ──
  let y = 34
  const logoH = 46
  if (logo) doc.addImage(logo.url, 'PNG', L, y - 6, logoH * logo.ratio, logoH, 'logo', 'FAST')
  else put(biz.name, L, y + 18, { size: 16, style: 'bold' })
  put(r.title, R, y + 13, { size: 19, style: 'bold', align: 'right' })
  put(r.dated, R, y + 28, { size: 10, align: 'right' })
  put([r.subtitle, `Prepared ${made}`].filter(Boolean).join('  |  '), R, y + 41, { size: 8, color: GREY, align: 'right' })
  y += 52
  box(L, y, room, 2, ORANGE); y += 14
  if (biz.line || logo) {
    wrap([biz.name, biz.line].filter(Boolean).join('  |  '), room, 7.5, 'normal', 2).forEach(l => { put(l, L, y, { size: 7.5, color: GREY }); y += 10 })
    y += 4
  }
  const kpis = (r.kpis || []).slice(0, 4)
  if (kpis.length) {
    const gap = 8, w = (room - gap * (kpis.length - 1)) / kpis.length
    kpis.forEach((k, i) => {
      const bx = L + i * (w + gap)
      box(bx, y, w, 40, PALE); box(bx, y, 2.5, 40, NAVY)
      put(k.label, bx + 11, y + 14, { size: 7.5, color: GREY })
      const v = clean(showKpi(k)); let size = 12.5
      while (size > 8 && textW(v, size, 'bold') > w - 18) size -= 0.5
      put(wrap(v, w - 18, size, 'bold', 1)[0], bx + 11, y + 30, { size, style: 'bold' })
    })
    y += 54
  }

  // ── The table ──
  const bottom = H - 44
  const headLines = cols.map((c, i) => wrap(c.label, widths[i] - PAD * 2, SIZE - 0.6, 'bold', 3))
  const headH = Math.max(1, ...headLines.map(l => l.length)) * (SIZE + 1.4) + 9
  const tableHead = () => {
    box(L, y, room, headH, NAVY)
    headLines.forEach((ls, i) => ls.forEach((l, k) => put(l, isNum(cols[i].type) ? x[i + 1] - PAD : x[i] + PAD, y + headH / 2 + (SIZE - 0.6) * 0.36 + (k - (ls.length - 1) / 2) * (SIZE + 1.4), { size: SIZE - 0.6, style: 'bold', color: 'FFFFFF', align: isNum(cols[i].type) ? 'right' : undefined })))
    y += headH
  }
  const newPage = head => {
    doc.addPage()
    y = 30
    put(r.title, L, y, { size: 9, style: 'bold' }); put(r.dated, R, y, { size: 8, color: GREY, align: 'right' })
    y += 8
    if (head) tableHead(); else y += 10
  }
  tableHead()

  if (r.statement) {
    r.lines.forEach((l, li) => {
      if (l.kind === 'head' || l.kind === 'head2') {
        if (y + (l.kind === 'head' ? 60 : 40) > bottom) newPage(true)
        y += l.kind === 'head' ? 17 : 12
        if (l.kind === 'head') { put(l.label.toUpperCase(), L + PAD, y, { size: 8, style: 'bold', color: 'B36B00' }); y += 5; rule(L, R, y) }
        else { put(l.label, L + PAD, y, { size: 8.5, style: 'bold', color: GREY }); y += 3 }
        return
      }
      if (l.kind === 'empty') { y += 13; put(l.label, L + PAD + 8, y, { size: 8.5, color: '8A96A3' }); y += 4; return }
      const strong = l.kind === 'sub' || l.kind === 'total' || l.kind === 'grand', style = strong ? 'bold' : 'normal'
      const inset = strong ? 0 : 8
      const note = l.note ? wrap(l.note, widths[0] - PAD * 2 - inset, 7, 'normal', 3) : []
      const h = (strong ? 19 : 16) + note.length * 8.6
      // Keep a subtotal with the line above it
      if (y + h + (r.lines[li + 1]?.sum ? 20 : 0) > bottom) newPage(true)
      if (l.kind === 'total' || l.kind === 'grand') box(L, y + 1, room, h - 1, PALE)
      if (strong) rule(L, R, y + 1, l.kind === 'sub' ? RULE : NAVY, l.kind === 'sub' ? 0.5 : 0.8)
      const base = y + (strong ? 13 : 11.5)
      put(l.label, L + PAD + inset, base, { style, color: l.kind === 'memo' ? GREY : NAVY })
      note.forEach((t, k) => put(t, L + PAD + inset, base + 9.4 + k * 8.6, { size: 7, color: '7B8794' }))
      cols.slice(1).forEach((c, i) => {
        const cell = cellOf(l.vals[c.at], c)
        put(show(cell.v, cell.type), x[i + 2] - PAD, base, { style, align: 'right', color: c.soft || l.kind === 'memo' ? GREY : NAVY })
      })
      y += h
      if (l.kind === 'grand') { rule(L, R, y + 0.5, NAVY, 0.8); rule(L, R, y + 2.5, NAVY, 0.8); y += 4 }
    })
  } else {
    let band = false, group = null, first = true
    const gap = r.groups ? 3.6 : 5.4          // lines of one entry sit closer
    r.rows.forEach((row, ri) => {
      const starts = !r.groups || r.groups[ri] !== group
      if (starts) { band = !band; group = r.groups ? r.groups[ri] : null }
      const lines = from.map((k, i) => (r.repeats?.includes(k) && !starts && !first ? [''] : cols[i].type === 'text' ? wrap(row[k], widths[i] - PAD * 2, SIZE) : [show(row[k], cols[i].type)]))
      const h = Math.max(...lines.map(l => l.length)) * (SIZE + 1.8) + gap
      if (y + h > bottom) {
        newPage(true)
        // An entry that carries over says again which one it is
        if (r.repeats && !starts) r.repeats.forEach(k => { const i = from.indexOf(k); if (i >= 0) lines[i] = cols[i].type === 'text' ? wrap(row[k], widths[i] - PAD * 2, SIZE, 'normal', Math.max(1, Math.floor((h - gap) / (SIZE + 1.8)))) : [show(row[k], cols[i].type)] })
      }
      first = false
      if (!band) box(L, y, room, h, 'F8F9FB')
      lines.forEach((ls, i) => ls.forEach((t, k) => put(t, isNum(cols[i].type) ? x[i + 1] - PAD : x[i] + PAD, y + SIZE + 1.8 + k * (SIZE + 1.8), { align: isNum(cols[i].type) ? 'right' : undefined, style: cols[i].strong ? 'bold' : 'normal' })))
      y += h
      if (!r.groups || r.groups[ri + 1] !== group) rule(L, R, y, 'E6EAEF', 0.4)
    })
    if (r.totals) {
      if (y + 24 > bottom) newPage(true)
      box(L, y, room, 20, PALE); rule(L, R, y, NAVY, 0.9)
      put('Total', L + PAD, y + 13.4, { style: 'bold' })
      from.forEach((k, i) => { if (i && r.totals[k] != null) put(show(r.totals[k], cols[i].type), x[i + 1] - PAD, y + 13.4, { style: 'bold', align: 'right' }) })
      y += 20; rule(L, R, y, NAVY, 0.6); rule(L, R, y + 2, NAVY, 0.6)
    }
  }

  // ── Notes, then page numbers on every page ──
  const notes = (r.notes || []).map(n => wrap(n, room, 7.6, 'normal', 6))
  if (notes.length) {
    if (y + 26 + notes[0].length * 10 > bottom) newPage(false)
    y += 22
    put('Notes', L, y, { size: 8, style: 'bold' }); y += 12
    notes.forEach(ls => { if (y + ls.length * 10 > bottom) newPage(false); ls.forEach(t => { put(t, L, y, { size: 7.6, color: '56616E' }); y += 10 }); y += 3 })
  }
  const pages = doc.getNumberOfPages()
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p)
    rule(L, R, H - 32)
    put([biz.name, r.title, r.dated].join('  |  '), L, H - 21, { size: 7.5, color: GREY })
    put(`Page ${p} of ${pages}`, R, H - 21, { size: 7.5, color: GREY, align: 'right' })
  }
  return doc
}
