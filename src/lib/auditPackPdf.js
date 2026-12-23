// The Audit Pack as a PDF: cover, management's approval, the four statements
// and the notes, laid out the way year-end financial statements usually are —
// a notes column, this year and last year side by side, costs in brackets.
//
// It is management's own set of accounts for the auditor to work from. The
// independent auditor's report is the auditor's to write and sign, so the pack
// leaves a place for it and says so; it never writes one.

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const plural = (n, w) => `${Number(n).toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const longDate = iso => (iso ? `${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}` : '')
// Standard PDF fonts carry Latin-1 and a few more; keep to those
const clean = s => String(s ?? '')
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/−/g, '-')
  .replace(/≈/g, '~').replace(/…/g, '...').replace(/·/g, '-')
  .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
/** 1,234 · (1,234) for a negative · – for nothing. Blank when there's no column. */
export const amount = v => {
  if (v == null) return ''
  const n = Math.round(num(v))
  if (n === 0) return '-'
  const s = Math.abs(n).toLocaleString('en-US')
  return n < 0 ? `(${s})` : s
}

const W = 595.28, H = 841.89, M = 56
const NAVY = [13, 27, 42], GREY = [110, 120, 132], LINE = [190, 196, 204]

/**
 * @param jsPDF  the jsPDF class (passed in so the page can load it only when asked)
 * @param pack   buildAuditPack(...)
 * @param info   { businessName, owner, title, regNo, tin, address, auditor }
 * @param notes  auditNotes(pack, info)
 * @returns the jsPDF document
 */
export function auditPackPdf(jsPDF, pack, info, notes) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  const name = clean(info.businessName || 'The business')
  const y1 = String(pack.year), y0 = pack.prev ? String(pack.year - 1) : null
  const endText = pack.complete ? `31 December ${y1}` : longDate(pack.asAt)
  const periodText = pack.complete ? `for the year ended 31 December ${y1}` : `for the period 1 January to ${longDate(pack.asAt)} (the year is not yet over)`
  const contents = []
  let y = M

  const font = (size, style = 'normal', color = NAVY) => { doc.setFont('helvetica', style); doc.setFontSize(size); doc.setTextColor(...color) }
  const text = (s, x, yy, opts) => doc.text(clean(s), x, yy, opts)
  const para = (s, x, width, size = 9.5, style = 'normal', gap = 4) => {
    font(size, style)
    const lines = doc.splitTextToSize(clean(s), width)
    lines.forEach(l => { ensure(size + 3); text(l, x, y); y += size + 3 })
    y += gap
  }
  const hr = (x1, x2, yy, w = 0.6, color = LINE) => { doc.setDrawColor(...color); doc.setLineWidth(w); doc.line(x1, yy, x2, yy) }
  let pageHeader = null
  function newPage() {
    doc.addPage()
    y = M
    if (pageHeader) pageHeader()
  }
  function ensure(h) { if (y + h > H - 70) newPage() }

  // ── Cover ──────────────────────────────────────────────────────────────────
  doc.setFillColor(...NAVY); doc.rect(0, 0, W, 8, 'F')
  doc.setFillColor(255, 165, 0); doc.rect(0, 8, W, 3, 'F')
  y = 200
  font(24, 'bold'); text(name, W / 2, y, { align: 'center' }); y += 40
  font(14, 'bold'); text('FINANCIAL STATEMENTS', W / 2, y, { align: 'center' }); y += 20
  font(11, 'normal'); text(periodText.toUpperCase(), W / 2, y, { align: 'center' }); y += 34
  doc.setDrawColor(255, 165, 0); doc.setLineWidth(1)
  doc.roundedRect(W / 2 - 150, y - 14, 300, 30, 4, 4)
  font(10, 'bold'); text('Prepared by management for audit - unaudited', W / 2, y + 5, { align: 'center' })
  y += 60
  const facts = [
    ['Proprietor', info.owner], ['Registration number', info.regNo], ['Taxpayer number (TIN)', info.tin],
    ['Address', info.address], ['Auditor', info.auditor], ['Currency', 'Maldivian Rufiyaa (MVR)'],
  ].filter(([, v]) => v)
  facts.forEach(([k, v]) => {
    font(9.5, 'normal', GREY); text(k, W / 2 - 10, y, { align: 'right' })
    font(9.5, 'normal'); const ls = doc.splitTextToSize(clean(v), 220); ls.forEach((l, i) => text(l, W / 2 + 10, y + i * 12)); y += 12 * ls.length + 6
  })
  const contentsY = y + 30

  // ── Every page after the cover ────────────────────────────────────────────
  pageHeader = () => {
    font(8.5, 'bold', GREY); text(name, M, 34)
    font(8.5, 'normal', GREY); text(`Financial statements ${periodText}`, W - M, 34, { align: 'right' })
    hr(M, W - M, 40)
  }
  const section = title => { newPage(); contents.push([title, doc.getNumberOfPages()]) }
  const statementTitle = (title, sub) => {
    font(13, 'bold'); text(title.toUpperCase(), M, y + 12); y += 30
    font(9.5, 'normal', GREY); text(sub, M, y); y += 22
  }

  // ── Management's responsibility and approval ──────────────────────────────
  section("Management's responsibility and approval")
  statementTitle("Management's responsibility and approval", periodText)
  para(`The proprietor is responsible for preparing financial statements that present fairly the financial position of ${name} at ${endText} and its results and cash flows ${periodText}, and for keeping the records they are drawn from.`, M, W - 2 * M)
  para('These financial statements were prepared by management from the records kept in the business\'s back office, using the accounting policies in note 2. They have not been audited.', M, W - 2 * M)
  if (!pack.complete) para(`The year is not over: the figures run to ${longDate(pack.asAt)}. A final set should be prepared after 31 December.`, M, W - 2 * M, 9.5, 'bold')
  para('The independent auditor\'s report on these financial statements is issued separately by the auditor, who forms and signs their own opinion. It is to be placed in front of these statements once received.', M, W - 2 * M)
  y += 30
  para('Approved by management on ____________________ and signed by:', M, W - 2 * M)
  y += 40
  hr(M, M + 220, y, 0.8, NAVY); y += 14
  font(9.5, 'bold'); text(info.owner || 'Name', M, y); y += 13
  font(9.5, 'normal', GREY); text(info.title || 'Proprietor', M, y); y += 13

  // ── A statement table ──────────────────────────────────────────────────────
  const xNote = 360, xCur = 470, xPrev = W - M
  function columnsHead() {
    font(8.5, 'bold', GREY)
    text('Note', xNote, y, { align: 'center' })
    text(y1, xCur, y, { align: 'right' })
    if (y0) text(y0, xPrev, y, { align: 'right' })
    y += 4; hr(M, W - M, y); y += 6
    font(8, 'normal', GREY)
    text('MVR', xCur, y + 2, { align: 'right' }); if (y0) text('MVR', xPrev, y + 2, { align: 'right' })
    y += 14
  }
  function statement(lines) {
    columnsHead()
    lines.forEach(l => {
      if (l.kind === 'gap') { y += 8; return }
      ensure(18)
      if (l.kind === 'head') { y += 4; font(9.5, 'bold'); text(l.label, M, y); y += 15; return }
      if (l.kind === 'head2') { font(9.5, 'bold', [60, 72, 86]); text(l.label, M, y); y += 14; return }
      const strong = l.kind !== 'line'
      const ruled = strong && l.kind !== 'bold'
      font(9.5, strong ? 'bold' : 'normal')
      text(l.label, strong ? M : M + 10, y)
      if (l.note) { font(9, 'normal', GREY); text(l.note, xNote, y, { align: 'center' }); font(9.5, strong ? 'bold' : 'normal') }
      if (ruled) { hr(xCur - 70, xCur, y - 10, 0.5, NAVY); if (y0) hr(xPrev - 70, xPrev, y - 10, 0.5, NAVY) }
      text(amount(l.cur), xCur, y, { align: 'right' })
      if (y0) text(amount(l.prev), xPrev, y, { align: 'right' })
      if (l.kind === 'grand') {
        hr(xCur - 70, xCur, y + 4, 0.5, NAVY); hr(xCur - 70, xCur, y + 6, 0.5, NAVY)
        if (y0) { hr(xPrev - 70, xPrev, y + 4, 0.5, NAVY); hr(xPrev - 70, xPrev, y + 6, 0.5, NAVY) }
        y += 6
      }
      y += ruled ? 17 : 14
    })
    y += 8
    font(8.5, 'normal', GREY); text('The notes form part of these financial statements.', M, y); y += 12
  }

  section('Statement of financial position')
  statementTitle('Statement of financial position', `as at ${endText}`)
  statement(pack.position)

  section('Statement of comprehensive income')
  statementTitle('Statement of comprehensive income', periodText)
  statement(pack.income)

  // ── Changes in equity: four columns ───────────────────────────────────────
  section('Statement of changes in equity')
  statementTitle('Statement of changes in equity', periodText)
  const cols = [["Owner's capital", 330], ['Accumulated profit', 400], ["Owner's drawings", 470], ['Total', W - M]]
  font(8.5, 'bold', GREY)
  cols.forEach(([h, x]) => { doc.splitTextToSize(h, 62).forEach((l, i) => text(l, x, y + i * 10, { align: 'right' })) })
  y += 22; hr(M, W - M, y); y += 6
  font(8, 'normal', GREY); cols.forEach(([, x]) => text('MVR', x, y + 2, { align: 'right' })); y += 14
  pack.equity.forEach(r => {
    ensure(18)
    const strong = r.kind === 'sub'
    font(9.5, strong ? 'bold' : 'normal')
    const ls = doc.splitTextToSize(clean(r.label), 250)
    ls.forEach((l, i) => text(l, strong ? M : M + 10, y + i * 11))
    if (strong) cols.forEach(([, x]) => hr(x - 60, x, y - 10, 0.5, NAVY))
    ;[r.capital, r.profit, r.drawings, r.total].forEach((v, i) => text(amount(v), cols[i][1], y, { align: 'right' }))
    y += (strong ? 17 : 14) + (ls.length - 1) * 11
  })
  y += 8
  font(8.5, 'normal', GREY)
  doc.splitTextToSize(clean("The records do not hold the owner's original investment, so owner's capital is the balancing figure: what the business is worth less the profit kept and the drawings taken (note 8)."), W - 2 * M).forEach(l => { text(l, M, y); y += 11 })
  y += 4; text('The notes form part of these financial statements.', M, y)

  section('Statement of cash flows')
  statementTitle('Statement of cash flows', periodText)
  statement(pack.cash)

  // ── Notes ─────────────────────────────────────────────────────────────────
  section('Notes to the financial statements')
  statementTitle('Notes to the financial statements', periodText)
  notes.forEach(n => {
    ensure(60)
    font(10.5, 'bold'); text(`${n.no}. ${n.title}`, M, y); y += 16
    ;(n.paras || []).forEach(p => para(p, M, W - 2 * M))
    if (n.table) {
      const [head, ...rows] = n.table
      const xs = head.length === 3 ? [M, xCur, xPrev] : head.length === 2 ? [M, xPrev] : [M, 400, xCur, xPrev]
      ensure(30)
      font(8.5, 'bold', GREY); head.forEach((h, i) => text(h, xs[i], y, { align: i ? 'right' : 'left' })); y += 4; hr(M, W - M, y); y += 12
      rows.forEach(r => {
        ensure(16)
        const strong = r.strong
        const cells = r.cells || r
        font(9.5, strong ? 'bold' : 'normal')
        cells.forEach((c, i) => text(i === 0 ? c : (typeof c === 'number' ? amount(c) : c), xs[i], y, { align: i ? 'right' : 'left' }))
        if (strong) cells.forEach((c, i) => { if (i) hr(xs[i] - 70, xs[i], y - 10, 0.5, NAVY) })
        y += strong ? 16 : 13
      })
      y += 8
    }
    y += 6
  })

  // ── Contents on the cover, footers everywhere ─────────────────────────────
  doc.setPage(1)
  let cy = contentsY
  font(10.5, 'bold'); text('Contents', M + 60, cy); cy += 18
  contents.forEach(([t, p]) => {
    font(9.5, 'normal'); text(t, M + 60, cy)
    text(String(p), W - M - 60, cy, { align: 'right' })
    doc.setDrawColor(...LINE); doc.setLineDashPattern([1, 2], 0); doc.line(M + 70 + doc.getTextWidth(clean(t)), cy - 2, W - M - 70, cy - 2); doc.setLineDashPattern([], 0)
    cy += 15
  })
  const pages = doc.getNumberOfPages()
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i)
    hr(M, W - M, H - 44)
    font(8, 'normal', GREY)
    text('Prepared by management for audit - unaudited', M, H - 32)
    text(`Page ${i} of ${pages}`, W - M, H - 32, { align: 'right' })
  }
  return doc
}

/**
 * The notes, in words and small tables, numbered to match the statements.
 * @param pack  buildAuditPack(...)
 * @param info  business details
 */
export function auditNotes(pack, info) {
  const c = pack.cur, p = pack.prev
  const a = c.pos.sheet.assets, l = c.pos.sheet.liabilities, e = c.pos.sheet.equity, d = c.pos.sheet.detail
  const inc = c.income
  const y1 = String(pack.year), y0 = p ? String(pack.year - 1) : null
  const two = (label, f, strong) => ({ cells: y0 ? [label, f(c), f(p)] : [label, f(c)], strong })
  const head = first => (y0 ? [first, y1, y0] : [first, y1])
  const end = pack.complete ? `31 December ${y1}` : longDate(pack.asAt)
  const stock = c.pos.data.stock.filter(s => s.qty > 0)
  const short = c.pos.data.stock.filter(s => s.short > 0)
  const opexOf = (y, k) => num(y.income.opex.find(x => x.key === k)?.amount)
  const name = info.businessName || 'The business'

  const notes = [
    { no: 1, title: 'The business', paras: [
      `${name} sells toys in the Maldives${info.owner ? `. It is owned by ${info.owner}` : ''}${info.regNo ? `, registration number ${info.regNo}` : ''}${info.tin ? `, TIN ${info.tin}` : ''}.${info.address ? ` Address: ${info.address}.` : ''}`,
    ] },
    { no: 2, title: 'Basis of preparation and accounting policies', paras: [
      'These financial statements were prepared by management from the records kept in the business\'s back office, at historical cost, in Maldivian Rufiyaa (MVR), on the basis that the business will carry on trading. They follow the principles of IFRS for SMEs as a guide and have not been audited.',
      'Revenue: an order counts as a sale when it is paid or delivered, at its value after discounts, on the date of the order. Refunds for returned orders are taken off revenue.',
      'Cost of sales: the cost of the goods sold, plus delivery and shipping.',
      'Inventories: stock is valued at cost.',
      'Advertising: counted as a cost in the month each campaign ran, at the rate of the dollars bought to pay for it. Dollars bought and not yet spent are carried as a prepayment.',
      'Borrowings: carried at the amount borrowed less what has been repaid. The profit (interest) part of each repayment is a finance cost when paid.',
      'Equipment: counted as a cost in the year it is bought (note 3).',
      'Year-end cut-off: sales, costs, payments, batch orders and bank statements dated after the reporting date are left out. A sale paid after the year end is shown as owed by the customer at the year end.',
    ] },
    { no: 3, title: 'Property, plant and equipment', paras: [
      `Equipment is counted as a cost in the year it is bought, so no non-current assets are carried. Equipment bought in ${y1} and included in operating expenses: MVR ${Math.round(opexOf(c, 'equipment')).toLocaleString('en-US')}.`,
    ] },
    { no: 4, title: 'Inventories', paras: [
      `Stock at cost at ${end}: ${plural(stock.length, 'toy')}, ${plural(stock.reduce((s, x) => s + x.qty, 0), 'piece')}.`,
      'The records keep the stock count as it is today, not as it was on the reporting date, so the year-end figure is worked back from today\'s count: today\'s stock, plus pieces sent out to customers since, less pieces received from suppliers since. It is an estimate; a physical count close to the year end supports it. The full listing is in the Excel schedules.',
      ...(short.length ? [`${short.length} toy${short.length === 1 ? '' : 's'} came out below zero when worked back (stock adjusted by hand, or a batch received without its date) and ${short.length === 1 ? 'is' : 'are'} counted as nil.`] : []),
    ], table: [head('MVR'), two('Goods held for sale, at cost', y => y.pos.sheet.assets.inventory, true)] },
    { no: 5, title: 'Trade receivables', paras: [
      `Orders delivered (or counted as sales) and not paid at ${end}: ${d.owedCount}. The list is in the Excel schedules.`,
    ], table: [head('MVR'), two('Owed by customers', y => y.pos.sheet.assets.receivable, true)] },
    { no: 6, title: 'Prepayments and advances', table: [head('MVR'),
      two('Paid to suppliers for stock not yet received', y => y.pos.sheet.assets.prepaid),
      two('Dollars in ad accounts not yet spent', y => y.pos.sheet.assets.adHeld),
      two('Total', y => y.pos.sheet.assets.prepaid + y.pos.sheet.assets.adHeld, true)] },
    { no: 7, title: 'Cash and cash equivalents', paras: [
      d.anchor ? `The bank balance starts from the last saved bank statement (${d.anchor.account}, ${longDate(d.anchor.date)}: MVR ${Math.round(d.anchor.closing).toLocaleString('en-US')}) and adds the money recorded in and out since.`
        : 'No bank statement has been saved, so the bank balance is the money recorded in less the money recorded out. It should be agreed to the bank\'s year-end statement.',
      ...(Math.abs(num(inc.cashDiff)) > 0.5 ? [`Cash counts in the year found MVR ${Math.round(inc.cashDiff).toLocaleString('en-US')} ${inc.cashDiff > 0 ? 'more' : 'less'} in the drawer than the records showed; this is shown in the statement of comprehensive income.`] : []),
    ], table: [head('MVR'),
      two('Bank', y => y.pos.sheet.assets.bank),
      two('Cash in hand', y => y.pos.sheet.assets.cash),
      two('Dollar account, at cost', y => y.pos.sheet.assets.dollars),
      two('Total', y => y.pos.sheet.assets.bank + y.pos.sheet.assets.cash + y.pos.sheet.assets.dollars, true)] },
    { no: 8, title: 'Equity', paras: [
      'The records do not hold the money the owner first put into the business, so owner\'s capital is the balancing figure: what the business is worth (assets less liabilities) less the profit kept, plus the drawings taken.',
      `Drawings are money and goods taken out for personal use. In ${y1}: MVR ${Math.round(num(inc.personal)).toLocaleString('en-US')}.`,
    ], table: [head('MVR'),
      two("Owner's capital", y => y.pos.sheet.equity.owner),
      two('Accumulated profit', y => y.pos.sheet.equity.profit),
      two("Owner's drawings", y => -y.pos.sheet.equity.personal),
      two('Total equity', y => y.pos.sheet.equity.total, true)] },
    { no: 9, title: 'Borrowings', paras: [
      d.loanRows.length ? 'Loans are carried at the amount borrowed less repayments. The part the next twelve instalments pay off is shown as short-term; the rest as long-term.' : `There were no loans outstanding at ${end}.`,
      `Finance costs (the profit part of loan repayments) in ${y1}: MVR ${Math.round(num(inc.finance)).toLocaleString('en-US')}.`,
    ], table: d.loanRows.length ? [['Lender', 'Within a year', 'After a year', 'Total'],
      ...d.loanRows.map(r => [r.lender, r.dueInYear, r.owed - r.dueInYear, r.owed]),
      { cells: ['Total', l.loansCurrent, l.loansLong, l.loans], strong: true }] : null },
    { no: 10, title: 'Trade and other payables', paras: [
      `Batches received and not fully paid for at ${end}: ${d.payableCount}. The list is in the Excel schedules.`,
    ], table: [head('MVR'),
      two('Owed to suppliers', y => y.pos.sheet.liabilities.payable),
      two('Ad spend not yet matched to dollars bought', y => y.pos.sheet.liabilities.adUnmatched),
      two('Total', y => y.pos.sheet.liabilities.payable + y.pos.sheet.liabilities.adUnmatched, true)] },
    { no: 11, title: 'Revenue', paras: [`${plural(inc.invoices, 'invoice')} in ${y1}${inc.returnedCount ? `, ${inc.returnedCount} of them later returned` : ''}.`],
      table: [head('MVR'), two('Sales', y => y.income.sales), two('Returns and refunds', y => -y.income.returns), two('Revenue', y => y.income.netSales, true)] },
    { no: 12, title: 'Cost of sales', table: [head('MVR'),
      two('Cost of goods sold', y => y.income.goods), two('Delivery and shipping', y => y.income.delivery), two('Cost of sales', y => y.income.costOfSales, true)] },
    { no: 13, title: 'Operating expenses', table: [head('MVR'),
      ...c.income.opex.filter((x, i) => x.amount || (p && p.income.opex[i].amount)).map((x, i) => two(x.label, y => num(y.income.opex.find(o => o.key === x.key)?.amount))),
      two('Total operating expenses', y => y.income.totalOpex, true)] },
    { no: 14, title: 'Taxation', paras: [
      'No provision for business profit tax has been made in these financial statements. Any tax due for the year is to be worked out under the Income Tax Act and agreed with the auditor before the return is filed.',
    ] },
    { no: 15, title: 'Events after the reporting date', paras: [
      'To be confirmed by management when these financial statements are approved.',
    ] },
  ]
  return notes
}

