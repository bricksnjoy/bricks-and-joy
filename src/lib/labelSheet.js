import JsBarcode from 'jsbarcode'
import { printHtml } from './printWindow'

// ── Printing onto label sheets ────────────────────────────────────────────────
// The shop buys the common A4 sheet of 30: three across, ten down, each label
// 70 × 29.7mm. Three of those fill 210mm and ten fill 297mm exactly, so the
// labels are die-cut right to the paper's edge with no margin and no gutter —
// which is why the page margin has to be zero and the sheet is a grid of fixed
// millimetre tracks. A layout that stretches to fill the page drifts a little
// further out of register with each row until the bottom labels print across
// the perforation.
const LABEL_W = '70mm'
const LABEL_H = '29.7mm'
const LABELS_PER_SHEET = 30

// Code 128 at an X-dimension of 1.8px (≈0.48mm) and 30px (≈8mm) of bar, with
// ten modules of white either side — the quiet zone a scanner needs to find
// where the code starts. A twelve-digit code comes to about 58mm, which leaves
// the 70mm label its margins. The number is set underneath as text in its own
// type rather than by the library, so it can be spaced for reading.
const LABEL_BARCODE_OPTS = {
  format: 'CODE128', width: 1.8, height: 30,
  // the quiet zone goes either side; above and below, the label's own layout spaces it
  // (JsBarcode reads a side margin of 0 as "not set" and falls back to
  // `margin`, so the default is 0 and only the sides are given 18px.)
  margin: 0, marginLeft: 18, marginRight: 18,
  displayValue: false, background: '#ffffff', lineColor: '#000000',
}

export function labelBarcodeSvg(value) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  document.body.appendChild(svg)
  try {
    JsBarcode(svg, value, LABEL_BARCODE_OPTS)
    return new XMLSerializer().serializeToString(svg)
  } finally {
    document.body.removeChild(svg)
  }
}

const escapeHtml = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

// "1,800" for a whole price; "1,399" and ".97" when there are cents.
function labelPrice(v) {
  const cents = Math.round((Number(v) || 0) * 100)
  const whole = Math.trunc(cents / 100)
  const rest = Math.abs(cents % 100)
  return { whole: whole.toLocaleString('en-US'), cents: rest ? '.' + String(rest).padStart(2, '0') : '' }
}

const IG_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="5"/><circle cx="12" cy="12" r="4.2"/><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/></svg>'
const FB_ICON = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#111"/><path fill="#fff" d="M13.4 19.6v-6.3h2.1l.32-2.45H13.4V9.28c0-.71.2-1.19 1.22-1.19h1.3V5.9a17 17 0 0 0-1.9-.1c-1.88 0-3.17 1.15-3.17 3.26v1.8H8.73v2.45h2.12v6.3z"/></svg>'

// The calibration test sheet: three lines where label cuts should fall, for
// measuring with a ruler. A = top of row 2 (29.7mm), B = bottom of row 9
// (267.3mm), C = between columns 1 and 2 (70mm). Rows 1 and 10 and the
// outer edge are where printers cannot reach, so the lines sit inside.
const TEST_MARKS = `
  <div class="tm tm-h" style="top:29.7mm"><span>A — should be 29.7 mm from the top edge of the paper</span></div>
  <div class="tm tm-h" style="top:267.3mm"><span>B — should be 267.3 mm from the top edge of the paper</span></div>
  <div class="tm tm-v" style="left:70mm"><span>C — should be 70 mm from the left edge</span></div>`

// The sheets of labels, ready to print. Both the "print everything" and the
// "print what I selected" buttons come through here, so the two cannot drift
// apart and leave one of them printing off-register.
export function labelSheetHtml({ labels, title, skipEdgeRows = false }) {
  // Where a label sits on the sheet, so the ones along the paper's edges can
  // keep their text clear of the strip a printer cannot reach (about 3mm on top
  // and at the sides on most desktop printers).
  const pos = i => [i < 3 ? 'r0' : '', i % 3 === 0 ? 'c0' : '', i % 3 === 2 ? 'c2' : ''].filter(Boolean).join(' ')
  const one = (l, i) => {
    const p = labelPrice(l.price)
    // A name saved with a stray line break or trailing space still prints tidily.
    const name = String(l.name || '').replace(/\s+/g, ' ').trim()
    return `
    <div class="label ${pos(i)}">
      <div class="top">
        <div class="info">
          <div class="nm">${escapeHtml(name)}</div>
          <div class="pr"><span class="cur">MVR</span><span class="amt">${p.whole}</span>${p.cents ? `<span class="dec">${p.cents}</span>` : ''}</div>
        </div>
      </div>
      <div class="bottom">
        <div class="bcg">
          ${l.svg}
          <div class="code">${escapeHtml(l.barcode)}</div>
        </div>
        <div class="foot">${IG_ICON}${FB_ICON}<span>bricksandjoy.mv</span></div>
      </div>
    </div>`
  }
  // Thirty to a sheet, 3 across × 10 down; slots after the last label stay
  // empty, so a part sheet still lands on the die cuts and the rest can be
  // used later. Many inkjets cannot print the top few mm or the bottom ~17mm
  // of a page, which clips the first row and cuts the tenth in half; so by
  // default the top and bottom rows are left empty and labels fill rows 2–9,
  // 24 to a sheet.
  const EMPTY = '<div class="label empty"></div>'
  const lead = skipEdgeRows ? 3 : 0
  const perSheet = LABELS_PER_SHEET - (skipEdgeRows ? 6 : 0)
  const sheets = []
  for (let i = 0; i < Math.max(labels.length, 1); i += perSheet) {
    const chunk = labels.slice(i, i + perSheet)
    const cells = EMPTY.repeat(lead) + chunk.map((l, j) => one(l, lead + j)).join('') +
      EMPTY.repeat(LABELS_PER_SHEET - lead - chunk.length)
    sheets.push(`<div class="sheet"><div class="grid">${cells}${i === 0 ? TEST_MARKS : ''}</div></div>`)
  }
  return `<html><head><title>${escapeHtml(title)}</title>
    <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@500;700&family=Space+Grotesk:wght@700&display=swap" rel="stylesheet">
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      @page { size: A4; margin: 0; }
      html, body { background: #f0f0f0; }
      body { font-family: 'Poppins', Arial, sans-serif; color: #111;
             -webkit-print-color-adjust: exact; print-color-adjust: exact; }

      .note { padding: 8mm 10mm 4mm; font-size: 13px; color: #444; max-width: 210mm; margin: 0 auto; }
      .note b { color: #0d1b2a; }
      .adj { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; margin-top: 10px;
             padding: 10px 12px; background: #fff; border: 1px solid #ddd; border-radius: 8px; }
      .adj label { display: flex; align-items: center; gap: 6px; font-size: 12px; color: #333; }
      .adj input { width: 64px; padding: 4px 6px; border: 1px solid #ccc; border-radius: 6px; font: inherit; }
      .adj button { padding: 6px 12px; border: 1px solid #0d1b2a; border-radius: 6px; background: #0d1b2a;
                    color: #fff; font: inherit; font-size: 12px; cursor: pointer; }
      .adj button.ghost { background: #fff; color: #0d1b2a; }
      .cal { flex-basis: 100%; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px;
             padding-top: 10px; border-top: 1px dashed #ddd; font-size: 12px; color: #333; }
      .calmsg { font-size: 12px; font-weight: 600; color: #0a7a3d; }

      /* One A4 page. Clipped a hair inside 297 mm: a box of exactly the paper's
         height can round over it, and then every sheet spills a sliver onto a
         blank extra page and the rest drift off the die cuts. */
      .sheet { width: 210mm; height: 296.5mm; overflow: hidden; background: #fff; position: relative;
               break-after: page; page-break-after: always; }
      /* 3 columns × 10 rows of fixed millimetre tracks, no gaps. The printer
         adjustment (shift and size, set in the bar above the preview) moves the
         grid, never the page, so it cannot push anything onto another sheet. */
      .grid { position: relative; display: grid; grid-template-columns: repeat(3, ${LABEL_W});
              grid-template-rows: repeat(10, ${LABEL_H}); width: 210mm; height: 297mm;
              transform-origin: 0 0;
              transform: translate(var(--dx, 0mm), var(--dy, 0mm)) scale(var(--sc, 1)); }
      .sheet:last-child { break-after: auto; page-break-after: auto; }

      .label { width: ${LABEL_W}; height: ${LABEL_H}; background: #fff; color: #111;
               display: flex; flex-direction: column; padding: 4px 7px 3px; gap: 2px;
               overflow: hidden; break-inside: avoid; page-break-inside: avoid; }

      /* Name and price across the top. */
      .top { height: 44px; margin-top: 4px; display: flex; justify-content: space-between;
             align-items: flex-start; gap: 6px; }
      .info { flex: 1 1 auto; padding-left: 4px; min-width: 0; display: flex;
              flex-direction: column; gap: 1px; }
      .nm { font-size: 11px; font-weight: 700; color: #111; line-height: 1.1;
            display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
            overflow: hidden; overflow-wrap: anywhere; }
      .pr { display: flex; align-items: flex-start; gap: 2px; white-space: nowrap; color: #111; }
      .cur { font-size: 8px; font-weight: 500; line-height: 1; margin-top: 3px; }
      .amt { font-family: 'Space Grotesk', 'Poppins', Arial, sans-serif; font-size: 18px;
             font-weight: 700; letter-spacing: -0.02em; line-height: 1; }
      .dec { font-family: 'Space Grotesk', 'Poppins', Arial, sans-serif; font-size: 9px;
             font-weight: 700; line-height: 1; margin-top: 2px; }

      /* Labels along the paper's edges keep their text out of the printer's
         unprintable strip: the top row starts lower (one line of name), the
         outer columns sit further in. */
      .label.r0 .top { margin-top: 15px; height: 32px; }
      .label.r0 .nm { -webkit-line-clamp: 1; }
      .label.c0 { padding-left: 13px; }
      .label.c2 { padding-right: 13px; }

      /* Barcode, its number, and the shop's handles along the bottom. */
      .bottom { margin-top: auto; margin-bottom: 2px; height: 53px; display: flex;
                flex-direction: column; align-items: center; justify-content: center; gap: 1px; }
      .bcg { margin-top: -2px; display: flex; flex-direction: column; align-items: center; gap: 1px; }
      .bcg svg { display: block; }
      /* letter-spacing trails the last digit too; the matching indent keeps the
         number centred under the bars. */
      .code { font-family: ui-monospace, 'SF Mono', Menlo, Consolas, 'Courier New', monospace;
              font-size: 7.5px; line-height: 1; letter-spacing: 0.16em; padding-left: 0.16em; color: #111; }
      .foot { margin-top: 3px; display: flex; align-items: center; justify-content: center; gap: 4px;
              font-size: 9px; font-weight: 700; color: #111; line-height: 1; }
      .foot svg { width: 11px; height: 11px; display: block; flex-shrink: 0; }

      @media screen {
        body { padding-bottom: 10mm; }
        .sheet { margin: 0 auto 8mm; box-shadow: 0 4px 24px rgba(0,0,0,0.12); }
        /* Cut lines for checking a test print — on screen only, never on paper */
        .label { outline: 1px dashed #C8C8C8; outline-offset: -0.5px; }
      }
      /* Test sheet: off unless the "Print test sheet" button is printing. */
      .tm { display: none; }
      html.test .tm { display: block; position: absolute; background: #000; }
      html.test .tm-h { left: 0; width: 210mm; height: 0.3mm; margin-top: -0.15mm; }
      html.test .tm-v { top: 29.7mm; height: 237.6mm; width: 0.3mm; margin-left: -0.15mm; }
      html.test .tm span { position: absolute; font-size: 10px; font-weight: 700; white-space: nowrap; color: #000; }
      html.test .tm-h span { left: 80mm; top: 1.5mm; }
      html.test .tm-v span { left: 2mm; top: 110mm; }
      html.test .label > * { visibility: hidden; }
      html.test .sheet ~ .sheet { display: none; }

      @media print {
        html, body { background: none; }
        .note { display: none; }
        .sheet { margin: 0; box-shadow: none; }
        .label { outline: none; }
      }
    </style></head><body>
    <div class="note">
      <b>${labels.length}</b> label${labels.length === 1 ? '' : 's'} · <b>${sheets.length}</b> sheet${sheets.length === 1 ? '' : 's'} of ${perSheet} (3 across × ${skipEdgeRows ? '8 down, rows 2–9; top and bottom rows left empty' : '10 down'}).
      Print on <b>A4</b> at <b>100% / actual size</b> with margins set to <b>none</b> — any scaling moves the labels off the die cuts.
      The dashed cut lines are on screen only.
      <div class="adj">
        <b style="font-size:12px">Printer adjustment</b>
        <label>Move right <input type="number" step="0.5" data-k="dx"> mm</label>
        <label>Move down <input type="number" step="0.5" data-k="dy"> mm</label>
        <label>Size <input type="number" step="0.5" data-k="sc"> %</label>
        <label><input type="checkbox" data-k="edges" style="width:auto"> Leave top and bottom rows empty</label>
        <button type="button" data-act="print">Print</button>
        <button type="button" class="ghost" data-act="reset">Reset</button>
        <div class="cal">
          <b style="font-size:12px">Calibrate</b>
          <button type="button" class="ghost" data-act="test">1. Print test sheet</button>
          <span>2. Measure with a ruler:</span>
          <label>paper top → line A <input type="number" step="0.5" data-cal="T"> mm</label>
          <label>paper top → line B <input type="number" step="0.5" data-cal="B"> mm</label>
          <label>paper left → line C <input type="number" step="0.5" data-cal="L"> mm</label>
          <button type="button" data-act="cal">3. Apply</button>
          <span class="calmsg"></span>
        </div>
        <div style="flex-basis:100%;font-size:11px;color:#666">
          If the print lands off the label cuts, measure how far and enter it here (use minus to move left / up).
          If labels come out smaller than the cuts, your printer is shrinking the page: set its option to
          “Actual size” / “100%”, or raise Size until they match. Most printers cannot print the very top and
          bottom of the page, so keep “Leave top and bottom rows empty” ticked unless yours prints edge to edge. Saved on this computer.
        </div>
      </div>
    </div>
    ${sheets.join('')}
    </body></html>`
}


// Labels for a list of products, `qtyOf(product)` copies of each. A product
// without a barcode is left out, and so is one whose code cannot be drawn.
export function buildLabels(products, qtyOf) {
  return products.filter(p => p && p.barcode).flatMap(p => {
    try {
      const svg = labelBarcodeSvg(p.barcode)
      const qty = Math.max(1, parseInt(qtyOf(p)) || 1)
      return Array.from({ length: qty }, () => ({ name: p.name, price: p.sell_price, barcode: p.barcode, svg }))
    } catch { return [] }
  })
}


// Per-printer adjustment, kept on this computer. Printers differ: many cannot
// print to the very edge of the page and shift or shrink it a little, which is
// enough to walk a 10-row sheet off its die cuts by the bottom row.
const ADJ_KEY = 'bnj_label_adjust'
const readAdjust = () => {
  try {
    const a = JSON.parse(localStorage.getItem(ADJ_KEY) || '{}')
    return { dx: Number(a.dx) || 0, dy: Number(a.dy) || 0, sc: Number(a.sc) || 100, edges: a.edges !== false }
  } catch { return { dx: 0, dy: 0, sc: 100, edges: true } }
}
const saveAdjust = a => { try { localStorage.setItem(ADJ_KEY, JSON.stringify(a)) } catch { /* private mode */ } }

/**
 * Open the label sheet and print it, with the printer adjustment applied and
 * its controls wired up. The controls are wired from here, not by a script in
 * the document, because the Content-Security-Policy blocks inline scripts.
 */
export function printLabelSheet({ labels, title }) {
  let adj = readAdjust()
  const win = printHtml(labelSheetHtml({ labels, title, skipEdgeRows: adj.edges }), { closeAfter: false })
  if (!win) return null

  const wire = () => {
    const doc = win.document
    const apply = () => {
      const st = doc.documentElement.style
      st.setProperty('--dx', `${adj.dx}mm`)
      st.setProperty('--dy', `${adj.dy}mm`)
      st.setProperty('--sc', String(Math.min(Math.max(adj.sc, 80), 120) / 100))
    }
    const inputs = doc.querySelectorAll('.adj input[data-k]')
    inputs.forEach(i => { if (i.type === 'checkbox') i.checked = adj.edges; else i.value = adj[i.dataset.k] })
    apply()
    inputs.forEach(i => i.addEventListener(i.type === 'checkbox' ? 'change' : 'input', () => {
      if (i.type === 'checkbox') {
        // Changes how many labels go on a sheet, so the sheets are laid out again.
        adj = { ...adj, edges: i.checked }; saveAdjust(adj); rebuild(); return
      }
      const v = parseFloat(i.value)
      adj = { ...adj, [i.dataset.k]: Number.isFinite(v) ? v : (i.dataset.k === 'sc' ? 100 : 0) }
      apply(); saveAdjust(adj)
    }))
    const act = name => doc.querySelector(`.adj [data-act="${name}"]`)
    act('print')?.addEventListener('click', () => { win.focus(); win.print() })
    // Test sheet: print just the measuring lines on page one.
    act('test')?.addEventListener('click', () => {
      const root = doc.documentElement
      root.classList.add('test')
      win.addEventListener('afterprint', () => root.classList.remove('test'), { once: true })
      win.focus(); win.print()
      setTimeout(() => root.classList.remove('test'), 1000)
    })
    // From the three measurements, work out how this printer scales and shifts
    // the page, and set the adjustment that undoes it. Measured with the
    // current adjustment already applied, so the new one builds on it.
    act('cal')?.addEventListener('click', () => {
      const val = k => parseFloat(doc.querySelector(`[data-cal="${k}"]`)?.value)
      const T = val('T'), B = val('B'), L = val('L')
      const msg = doc.querySelector('.calmsg')
      if (!(T > 5 && T < 60 && B > T + 150 && B < 297)) {
        msg.style.color = '#b42318'; msg.textContent = 'Enter line A (about 20–40 mm) and line B (about 250–280 mm).'; return
      }
      const scOld = adj.sc / 100
      const A = (B - T) / (267.3 - 29.7)          // how much the printer + current Size scale it
      const off = T - A * 29.7                   // where the grid's top edge lands
      const next = { ...adj, sc: +(adj.sc / A).toFixed(2), dy: +(adj.dy - off * scOld / A).toFixed(2) }
      if (L > 30 && L < 110) next.dx = +(adj.dx - (L - A * 70) * scOld / A).toFixed(2)
      if (next.sc < 80 || next.sc > 120) {
        msg.style.color = '#b42318'; msg.textContent = 'Those numbers mean a size change over 20% — check the measurements, or set the printer to Actual size.'; return
      }
      adj = next; saveAdjust(adj); apply()
      inputs.forEach(i => { if (i.type !== 'checkbox') i.value = adj[i.dataset.k] })
      msg.style.color = '#0a7a3d'; msg.textContent = `Applied: size ${adj.sc}%, down ${adj.dy} mm, right ${adj.dx} mm. Print another test sheet to check.`
    })
    act('reset')?.addEventListener('click', () => {
      adj = { dx: 0, dy: 0, sc: 100, edges: true }; saveAdjust(adj); rebuild()
    })
  }
  const rebuild = () => {
    const doc = win.document
    doc.open(); doc.write(labelSheetHtml({ labels, title, skipEdgeRows: adj.edges })); doc.close()
    wire()
  }
  wire()
  return win
}
