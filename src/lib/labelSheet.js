import JsBarcode from 'jsbarcode'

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

// The sheets of labels, ready to print. Both the "print everything" and the
// "print what I selected" buttons come through here, so the two cannot drift
// apart and leave one of them printing off-register.
export function labelSheetHtml({ labels, logoUrl, title }) {
  const one = l => {
    const p = labelPrice(l.price)
    // A name saved with a stray line break or trailing space still prints tidily.
    const name = String(l.name || '').replace(/\s+/g, ' ').trim()
    return `
    <div class="label">
      <div class="top">
        <div class="info">
          <div class="nm">${escapeHtml(name)}</div>
          <div class="pr"><span class="cur">MVR</span><span class="amt">${p.whole}</span>${p.cents ? `<span class="dec">${p.cents}</span>` : ''}</div>
        </div>
        <img class="lg" src="${logoUrl}" alt="" onerror="this.style.display='none'" />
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
  // used later.
  const sheets = []
  for (let i = 0; i < Math.max(labels.length, 1); i += LABELS_PER_SHEET) {
    const chunk = labels.slice(i, i + LABELS_PER_SHEET)
    const empty = '<div class="label empty"></div>'.repeat(LABELS_PER_SHEET - chunk.length)
    sheets.push(`<div class="sheet">${chunk.map(one).join('')}${empty}</div>`)
  }
  return `<html><head><title>${escapeHtml(title)}</title>
    <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@500;700&family=Space+Grotesk:wght@700&display=swap" rel="stylesheet">
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      @page { size: A4; margin: 0; }
      html, body { background: #f0f0f0; }
      body { font-family: 'Poppins', Arial, sans-serif; color: #111;
             -webkit-print-color-adjust: exact; print-color-adjust: exact; }

      .note { padding: 10mm; font-size: 13px; color: #444; }
      .note b { color: #0d1b2a; }

      /* One A4 page: 3 columns × 10 rows of fixed millimetre tracks, no gaps. */
      .sheet { width: 210mm; height: 297mm; overflow: hidden; background: #fff;
               display: grid; grid-template-columns: repeat(3, ${LABEL_W});
               grid-template-rows: repeat(10, ${LABEL_H});
               break-after: page; page-break-after: always; }
      .sheet:last-child { break-after: auto; page-break-after: auto; }

      .label { width: ${LABEL_W}; height: ${LABEL_H}; background: #fff; color: #111;
               display: flex; flex-direction: column; padding: 4px 7px 3px; gap: 2px;
               overflow: hidden; break-inside: avoid; page-break-inside: avoid; }

      /* Name and price on the left, logo on the right. */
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
      .lg { height: 26px; width: auto; margin-right: 6px; flex-shrink: 0; }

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
      @media print {
        html, body { background: none; }
        .note { display: none; }
        .sheet { margin: 0; box-shadow: none; }
        .label { outline: none; }
      }
    </style></head><body>
    <div class="note">
      <b>${labels.length}</b> label${labels.length === 1 ? '' : 's'} · <b>${sheets.length}</b> sheet${sheets.length === 1 ? '' : 's'} of 30 (3 across × 10 down).
      Print on <b>A4</b> at <b>100% / actual size</b> with margins set to <b>none</b> — any scaling moves the labels off the die cuts.
      The dashed cut lines are on screen only.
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
