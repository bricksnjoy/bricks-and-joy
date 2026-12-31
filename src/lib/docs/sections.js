// An Excel sheet made of several small tables under one heading, in the look of
// the other documents. Used by the Business Summary and the Analytics export.

import { colName } from './workbook'

const NAVY = '0D1B2A', ORANGE = 'FFA500', GREY = '6B7785', PALE = 'F4F6F9', YELLOW = 'FFF6D6'
const NUM = { money: '#,##0.00_);(#,##0.00);"-"_)', int: '#,##0_);(#,##0);"-"_)', pct: '0.0%_);(0.0%);"-"_)', times: '0.00"x"', days: '#,##0" days"' }

/**
 * @param o.title, o.period  the heading
 * @param o.widths           one per column
 * @param o.sections         [{ title, columns: [{ label, type }], rows, total, note }]
 *   A row is a list of values. A value is a number, a string, or
 *   { v, type, f, input }: f is given ({ row, first, last, prev }) and returns a
 *   formula; input marks a cell to fill in by hand.
 *   total is a row like the others; 'sum' in it adds the column up.
 */
export function sectionSheet({ name, title, period, widths, sections, notes = [] }, { biz, logo, made }) {
  const cols = widths.length, last = colName(cols - 1)
  const rows = [
    { h: 18, cells: [{ v: biz.name, s: { b: true, color: 'B36B00' } }] },
    { h: 27, cells: [{ v: title, s: { b: true, size: 20 } }] },
    { h: 18, cells: [{ v: [period, `Prepared ${made}`].filter(Boolean).join('  |  '), s: { size: 10, color: GREY } }] },
    { h: 6, cells: Array.from({ length: cols }, () => ({ v: '', s: { bottom: ['medium', ORANGE] } })) },
  ]
  const merges = cols > 1 ? [1, 2, 3].map(n => `A${n}:${last}${n}`) : []
  const say = v => {
    rows.push({ h: 15 * Math.max(1, Math.ceil(v.length / (widths.reduce((a, b) => a + b, 0) * 1.1))), cells: [{ v, s: { size: 10, color: GREY, wrap: true, valign: 'top' } }] })
    if (cols > 1) merges.push(`A${rows.length}:${last}${rows.length}`)
  }
  sections.forEach(sec => {
    rows.push(null)
    if (sec.title) rows.push({ h: 21, cells: [{ v: sec.title, s: { b: true, size: 13 } }] })
    rows.push({ h: 21, cells: sec.columns.map((c, i) => ({ v: c.label, s: { b: true, color: 'FFFFFF', fill: NAVY, wrap: true, align: i && c.type !== 'text' ? 'right' : 'left' } })) })
    if (sec.columns.some((c, i) => c.label.length > widths[i])) rows[rows.length - 1].h = 32
    const first = rows.length + 1
    const add = (row, isTotal) => {
      const at = { row: rows.length + 1, first, last: isTotal ? rows.length : first + sec.rows.length - 1, prev: rows.length }
      const strong = isTotal || row.strong
      rows.push({
        h: strong ? 20 : 17,
        cells: sec.columns.map((c, i) => {
          const x = row[i], cell = x && typeof x === 'object' ? x : { v: x }
          const type = cell.type || c.type
          const s = {
            ...(strong ? { b: true, fill: PALE, top: ['thin', NAVY], bottom: isTotal ? ['double', NAVY] : undefined } : { bottom: ['hair', 'C9D1DB'] }),
            ...(cell.input ? { fill: YELLOW } : {}),
            ...(NUM[type] && (typeof cell.v === 'number' || cell.input || cell.f) ? { num: NUM[type] } : {}),
            align: i && type !== 'text' ? 'right' : 'left', wrap: type === 'text' || !i || undefined,
          }
          return { v: cell.v ?? '', f: cell.f ? cell.f({ ...at, col: colName(i) }) : undefined, s }
        }),
      })
    }
    sec.rows.forEach(r => add(r, false))
    if (sec.total) add(sec.total.map((x, i) => (x === 'sum' ? { v: sec.rows.reduce((s, r) => s + (Number(typeof r[i] === 'object' && r[i] ? r[i].v : r[i]) || 0), 0), f: a => `SUM(${colName(i)}${a.first}:${colName(i)}${a.last})` } : x)), true)
    if (sec.note) say(sec.note)
  })
  rows.push(null)
  notes.forEach(say)
  if (biz.line) say(biz.line)

  let mark = null
  if (logo) {
    const px = widths.map(w => Math.round(w * 7 + 10)), height = 58, width = Math.round(height * logo.ratio)
    let left = px.reduce((a, b) => a + b, 0) - width - 4, col = 0
    if (left > 330) {
      while (col < px.length - 1 && left >= px[col]) left -= px[col++]
      mark = { data: logo.bytes, width, height, col, colOff: left, row: 0, rowOff: 3 }
    }
  }
  return { name, cols: widths, rows, merges, freeze: 4, tab: ORANGE, landscape: widths.reduce((a, b) => a + b, 0) > 105, footer: `${biz.name}  |  ${title}`, logo: mark }
}
