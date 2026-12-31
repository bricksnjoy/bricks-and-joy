// Writes a styled Excel file (.xlsx).
//
// The xlsx package the site uses to read spreadsheets can write values, but not
// how they look: no fonts, colours, frozen headings or page setup. Files people
// hand to a bank or an accountant need those, so this writes the file itself.
// An .xlsx is a zip of small XML files; JSZip, already here, makes the zip.
//
// A sheet is { name, cols, rows, merges, freeze, landscape, repeat, tables,
// logo, footer }. A row is { h, cells }. A cell is null or
// { v, f, s, link }: a value (string, number or 'YYYY-MM-DD' with s.date), a
// formula whose worked-out value is v, a style, and a web address.

const X = 'http://schemas.openxmlformats.org'
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
export const FONT = 'Calibri'

// Characters XML can't hold would make Excel call the file damaged
const esc = s => String(s ?? '')
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(^|[^\ud800-\udbff])[\udc00-\udfff]/g, '$1')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** 0 → A, 26 → AA */
export function colName(i) {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}
/** 'YYYY-MM-DD' as Excel counts days. null when it isn't a real date. */
export function serialOf(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return null
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3])
  return new Date(t).getUTCDate() === +m[3] && +m[1] > 1900 ? Math.round(t / 864e5) + 25569 : null
}

// A column's name inside a table formula: these four need an apostrophe in front
export const tableRef = name => String(name).replace(/(['[\]#])/g, "'$1")

function styles() {
  const fonts = [`<font><sz val="11"/><color rgb="FF0D1B2A"/><name val="${FONT}"/><family val="2"/></font>`]
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>']
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>']
  const nums = []
  const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>']
  const seen = new Map([['{}', 0]])
  const put = (list, xml) => { const i = list.indexOf(xml); return i >= 0 ? i : list.push(xml) - 1 }
  const side = (tag, b) => (b ? `<${tag} style="${b[0]}"><color rgb="FF${b[1]}"/></${tag}>` : `<${tag}/>`)
  return {
    id(s = {}) {
      const key = JSON.stringify(s)
      if (seen.has(key)) return seen.get(key)
      const font = put(fonts, `<font>${s.b ? '<b/>' : ''}${s.i ? '<i/>' : ''}${s.u ? '<u/>' : ''}<sz val="${s.size || 11}"/><color rgb="FF${s.color || '0D1B2A'}"/><name val="${FONT}"/><family val="2"/></font>`)
      const fill = s.fill ? put(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0
      const border = s.top || s.bottom ? put(borders, `<border><left/><right/>${side('top', s.top)}${side('bottom', s.bottom)}<diagonal/></border>`) : 0
      const num = s.num ? 164 + put(nums, s.num) : 0
      const align = s.align || s.valign || s.wrap || s.indent
        ? `<alignment${s.align ? ` horizontal="${s.align}"` : ''} vertical="${s.valign || 'center'}"${s.wrap ? ' wrapText="1"' : ''}${s.indent ? ` indent="${s.indent}"` : ''}/>` : '<alignment vertical="center"/>'
      xfs.push(`<xf numFmtId="${num}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${num ? ' applyNumberFormat="1"' : ''} applyFont="1"${fill ? ' applyFill="1"' : ''}${border ? ' applyBorder="1"' : ''} applyAlignment="1">${align}</xf>`)
      seen.set(key, xfs.length - 1)
      return xfs.length - 1
    },
    xml: () => `${HEAD}<styleSheet xmlns="${X}/spreadsheetml/2006/main">`
      + (nums.length ? `<numFmts count="${nums.length}">${nums.map((n, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(n)}"/>`).join('')}</numFmts>` : '')
      + `<fonts count="${fonts.length}">${fonts.join('')}</fonts><fills count="${fills.length}">${fills.join('')}</fills><borders count="${borders.length}">${borders.join('')}</borders>`
      + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>`
      + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/><tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/></styleSheet>',
  }
}

const rels = list => `${HEAD}<Relationships xmlns="${X}/package/2006/relationships">${list.map(([id, type, target, ext]) =>
  `<Relationship Id="${id}" Type="${type.startsWith('http') ? type : `${X}/officeDocument/2006/relationships/${type}`}" Target="${esc(target)}"${ext ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`

// Excel's own rules for a tab's name
function sheetNames(sheets) {
  const used = new Set()
  return sheets.map((s, i) => {
    const base = (String(s.name || `Sheet${i + 1}`).replace(/[[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ').replace(/^'+|'+$/g, '').trim() || `Sheet${i + 1}`).slice(0, 31).trim()
    let name = base
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base.slice(0, 28)} ${n}`
    used.add(name.toLowerCase())
    return name
  })
}

/**
 * @param JSZip  the JSZip class, passed in so it loads only when a file is made
 * @param sheets see the top of this file
 * @param props  { title, author, created: Date }
 * @returns the zip, ready for generateAsync
 */
export function workbook(JSZip, sheets, props = {}) {
  const zip = new JSZip()
  const st = styles()
  const strings = new Map()
  const str = v => { const s = String(v).slice(0, 32000); if (!strings.has(s)) strings.set(s, strings.size); return strings.get(s) }
  let stringCount = 0
  const names = sheetNames(sheets)
  const types = []
  let tableNo = 0, drawingNo = 0
  const defined = []

  sheets.forEach((sheet, si) => {
    const no = si + 1
    const links = [], sheetRels = []
    const lastCol = Math.max(sheet.cols.length, ...sheet.rows.map(r => (r?.cells || []).length), 1)
    const body = sheet.rows.map((row, ri) => {
      if (!row) return ''
      const r = ri + 1
      const cells = (row.cells || []).map((c, ci) => {
        if (!c) return ''
        const ref = colName(ci) + r
        const s = { ...(c.s || {}) }
        let v = c.v
        if (s.date) {
          const n = serialOf(v)
          delete s.date
          if (n != null) { v = n; s.num = 'd mmm yyyy' }
        }
        const sid = ` s="${st.id(s)}"`
        if (c.link) links.push([ref, c.link])
        if (typeof v === 'number' && Number.isFinite(v)) {
          return `<c r="${ref}"${sid}>${c.f ? `<f>${esc(c.f)}</f>` : ''}<v>${Math.abs(v) < 1e-9 ? 0 : v}</v></c>`
        }
        if (c.f) return `<c r="${ref}"${sid} t="str"><f>${esc(c.f)}</f><v>${esc(v)}</v></c>`
        if (v == null || v === '') return `<c r="${ref}"${sid}/>`
        stringCount++
        return `<c r="${ref}"${sid} t="s"><v>${str(v)}</v></c>`
      }).join('')
      return `<row r="${r}"${row.h ? ` ht="${row.h}" customHeight="1"` : ''}>${cells}</row>`
    }).join('')

    const tables = (sheet.tables || []).map(t => {
      const id = ++tableNo
      const columns = t.columns.map((c, i) => `<tableColumn id="${i + 1}" name="${esc(c.name)}"`
        + (t.totals && c.label ? ` totalsRowLabel="${esc(c.label)}"` : '')
        + (t.totals && c.sum ? ' totalsRowFunction="sum"' : '')
        + (t.totals && c.formula ? ` totalsRowFunction="custom"><totalsRowFormula>${esc(c.formula)}</totalsRowFormula></tableColumn>` : '/>')).join('')
      const [from, to] = t.ref.split(':')
      const filter = t.totals ? `${from}:${to.replace(/\d+$/, n => Number(n) - 1)}` : t.ref
      zip.file(`xl/tables/table${id}.xml`, `${HEAD}<table xmlns="${X}/spreadsheetml/2006/main" id="${id}" name="${t.name}" displayName="${t.name}" ref="${t.ref}"${t.totals ? ' totalsRowCount="1"' : ' totalsRowShown="0"'}><autoFilter ref="${filter}"/>`
        + `<tableColumns count="${t.columns.length}">${columns}</tableColumns><tableStyleInfo name="TableStyleLight1" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>`)
      types.push([`/xl/tables/table${id}.xml`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml'])
      sheetRels.push([`rId${sheetRels.length + 1}`, 'table', `../tables/table${id}.xml`])
      return `<tablePart r:id="rId${sheetRels.length}"/>`
    })
    const linkXml = links.map(([ref, url]) => {
      sheetRels.push([`rId${sheetRels.length + 1}`, 'hyperlink', url, true])
      return `<hyperlink ref="${ref}" r:id="rId${sheetRels.length}"/>`
    }).join('')
    let drawing = ''
    if (sheet.logo) {
      const d = ++drawingNo, { data, width, height, col, colOff = 0, row = 0, rowOff = 0 } = sheet.logo
      const emu = px => Math.round(px * 9525)
      zip.file(`xl/media/logo${d}.png`, data)
      zip.file(`xl/drawings/drawing${d}.xml`, `${HEAD}<xdr:wsDr xmlns:xdr="${X}/drawingml/2006/spreadsheetDrawing" xmlns:a="${X}/drawingml/2006/main"><xdr:oneCellAnchor>`
        + `<xdr:from><xdr:col>${col}</xdr:col><xdr:colOff>${emu(colOff)}</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>${emu(rowOff)}</xdr:rowOff></xdr:from><xdr:ext cx="${emu(width)}" cy="${emu(height)}"/>`
        + '<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo" descr="Logo"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>'
        + `<xdr:blipFill><a:blip xmlns:r="${X}/officeDocument/2006/relationships" r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>`
        + `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(width)}" cy="${emu(height)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`)
      zip.file(`xl/drawings/_rels/drawing${d}.xml.rels`, rels([['rId1', 'image', `../media/logo${d}.png`]]))
      types.push([`/xl/drawings/drawing${d}.xml`, 'application/vnd.openxmlformats-officedocument.drawing+xml'])
      sheetRels.push([`rId${sheetRels.length + 1}`, 'drawing', `../drawings/drawing${d}.xml`])
      drawing = `<drawing r:id="rId${sheetRels.length}"/>`
    }

    const pane = sheet.freeze
      ? `<pane ySplit="${sheet.freeze}" topLeftCell="A${sheet.freeze + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${sheet.freeze + 1}" sqref="A${sheet.freeze + 1}"/>` : ''
    // & starts a code in a footer, so a real one is written twice
    const foot = s => esc(String(s || '').replace(/&/g, '&&').slice(0, 120))
    zip.file(`xl/worksheets/sheet${no}.xml`, `${HEAD}<worksheet xmlns="${X}/spreadsheetml/2006/main" xmlns:r="${X}/officeDocument/2006/relationships">`
      + `<sheetPr>${sheet.tab ? `<tabColor rgb="FF${sheet.tab}"/>` : ''}<pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${colName(lastCol - 1)}${Math.max(1, sheet.rows.length)}"/>`
      + `<sheetViews><sheetView showGridLines="0"${si === 0 ? ' tabSelected="1"' : ''} workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>`
      + `<cols>${sheet.cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${(w + 0.71).toFixed(2)}" customWidth="1"/>`).join('')}</cols><sheetData>${body}</sheetData>`
      + (sheet.merges?.length ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '')
      + (linkXml ? `<hyperlinks>${linkXml}</hyperlinks>` : '')
      + '<printOptions horizontalCentered="1"/><pageMargins left="0.45" right="0.45" top="0.5" bottom="0.6" header="0.3" footer="0.3"/>'
      + `<pageSetup paperSize="9" orientation="${sheet.landscape ? 'landscape' : 'portrait'}" fitToHeight="0"/>`
      + `<headerFooter><oddFooter>&amp;L&amp;8${foot(sheet.footer)}&amp;R&amp;8Page &amp;P of &amp;N</oddFooter></headerFooter>`
      + drawing + (tables.length ? `<tableParts count="${tables.length}">${tables.join('')}</tableParts>` : '') + '</worksheet>')
    if (sheetRels.length) zip.file(`xl/worksheets/_rels/sheet${no}.xml.rels`, rels(sheetRels))
    types.push([`/xl/worksheets/sheet${no}.xml`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'])
    if (sheet.repeat) defined.push(`<definedName name="_xlnm.Print_Titles" localSheetId="${si}">'${esc(names[si].replace(/'/g, "''"))}'!$${sheet.repeat[0]}:$${sheet.repeat[1]}</definedName>`)
  })

  const now = (props.created || new Date()).toISOString().replace(/\.\d+Z$/, 'Z')
  zip.file('xl/workbook.xml', `${HEAD}<workbook xmlns="${X}/spreadsheetml/2006/main" xmlns:r="${X}/officeDocument/2006/relationships"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="15000"/></bookViews>`
    + `<sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${defined.length ? `<definedNames>${defined.join('')}</definedNames>` : ''}</workbook>`)
  zip.file('xl/_rels/workbook.xml.rels', rels([
    ...sheets.map((_, i) => [`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`]),
    [`rId${sheets.length + 1}`, 'styles', 'styles.xml'], [`rId${sheets.length + 2}`, 'sharedStrings', 'sharedStrings.xml'],
  ]))
  zip.file('xl/styles.xml', st.xml())
  zip.file('xl/sharedStrings.xml', `${HEAD}<sst xmlns="${X}/spreadsheetml/2006/main" count="${stringCount}" uniqueCount="${strings.size}">${[...strings.keys()].map(s => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>`)
  zip.file('docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="${X}/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`
    + `<dc:title>${esc(props.title)}</dc:title><dc:creator>${esc(props.author)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`)
  zip.file('docProps/app.xml', `${HEAD}<Properties xmlns="${X}/officeDocument/2006/extended-properties"><Application>Microsoft Excel</Application><Company>${esc(props.author)}</Company></Properties>`)
  zip.file('_rels/.rels', rels([['rId1', 'officeDocument', 'xl/workbook.xml'], ['rId2', `${X}/package/2006/relationships/metadata/core-properties`, 'docProps/core.xml'], ['rId3', 'extended-properties', 'docProps/app.xml']]))
  zip.file('[Content_Types].xml', `${HEAD}<Types xmlns="${X}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>`
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>'
    + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
    + types.map(([p, t]) => `<Override PartName="${p}" ContentType="${t}"/>`).join('') + '</Types>')
  return zip
}
export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
