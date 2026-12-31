import React from 'react'
import { show, showKpi, cellOf } from '../lib/docs/files'
import { LOGO } from '../lib/docs/make'

// A document as it will look on paper, for the preview and for printing. The
// figures come from the same report as the PDF and Excel files.

const right = t => t !== 'text' && t !== 'date' && t !== 'link'

export default function ReportPaper({ report: r, biz, made, limit = Infinity }) {
  const cols = r.columns.map((c, i) => ({ ...c, i })).filter(c => !c.filesOnly)
  const rows = r.rows?.slice(0, limit)
  return (
    <div className="rp">
      <div className="rp-top">
        <img src={LOGO} alt={biz.name} />
        <div>
          <div className="rp-title">{r.title}</div>
          <div className="rp-dated">{r.dated}</div>
          <div className="rp-soft">{[r.subtitle, `Prepared ${made}`].filter(Boolean).join(' | ')}</div>
        </div>
      </div>
      <div className="rp-soft rp-biz">{[biz.name, biz.line].filter(Boolean).join(' | ')}</div>
      {r.kpis?.length > 0 && <div className="rp-kpis">{r.kpis.slice(0, 4).map(k => <div key={k.label}><span>{k.label}</span><b>{showKpi(k)}</b></div>)}</div>}
      <div className="rp-scroll">
        <table>
          <thead><tr>{r.statement && <th />}{cols.map(c => <th key={c.i} className={right(c.type) ? 'r' : ''}>{c.label}</th>)}</tr></thead>
          {r.statement ? (
            <tbody>
              {r.lines.map((l, k) => (l.vals ? (
                <tr key={k} className={l.kind}>
                  <td>{l.label}{l.note && <small>{l.note}</small>}</td>
                  {cols.map(c => { const x = cellOf(l.vals[c.i], c); return <td key={c.i} className={`r${c.soft ? ' soft' : ''}`}>{show(x.v, x.type)}</td> })}
                </tr>
              ) : <tr key={k} className={l.kind}><td colSpan={cols.length + 1}>{l.label}</td></tr>))}
            </tbody>
          ) : (
            <tbody>
              {rows.map((row, k) => {
                const same = r.groups && k > 0 && r.groups[k] === r.groups[k - 1]
                return (
                  <tr key={k} className={same ? 'same' : ''}>
                    {cols.map(c => <td key={c.i} className={right(c.type) ? 'r' : c.type === 'date' || (!c.grow && String(row[c.i] ?? '').length < 30) ? 'd' : ''}>{same && r.repeats?.includes(c.i) ? '' : show(row[c.i], c.type)}</td>)}
                  </tr>
                )
              })}
              {r.rows.length > limit && <tr><td colSpan={cols.length} className="more">Showing the first {limit} of {r.rows.length.toLocaleString('en-US')} lines. The files have all of them.</td></tr>}
              {r.totals && <tr className="grand">{cols.map((c, i) => <td key={c.i} className={right(c.type) ? 'r' : ''}>{i === 0 ? 'Total' : r.totals[c.i] == null ? '' : show(r.totals[c.i], c.type)}</td>)}</tr>}
            </tbody>
          )}
        </table>
      </div>
      {r.notes?.length > 0 && <div className="rp-notes"><b>Notes</b>{r.notes.map((n, i) => <p key={i}>{n}</p>)}</div>}
    </div>
  )
}

export const PAPER_CSS = `
  .rp { color:#0d1b2a; font-family:Inter, Arial, sans-serif; font-size:12px; font-variant-numeric:tabular-nums; }
  .rp * { box-sizing:border-box; }
  .rp-top { display:flex; justify-content:space-between; align-items:flex-start; gap:20px; padding-bottom:12px; border-bottom:3px solid #FFA500; }
  .rp-top img { height:62px; width:auto; }
  .rp-top > div { text-align:right; min-width:0; }
  .rp-title { font-size:24px; font-weight:700; letter-spacing:-.4px; line-height:1.15; }
  .rp-dated { font-size:13px; margin-top:4px; }
  .rp-soft { font-size:11px; color:#5b6775; margin-top:3px; }
  .rp-biz { margin:8px 0 14px; }
  .rp-kpis { display:flex; flex-wrap:wrap; gap:10px; margin-bottom:16px; }
  .rp-kpis > div { flex:1 1 130px; background:#f4f6f9; border-left:3px solid #0d1b2a; padding:9px 12px; min-width:0; }
  .rp-kpis span { display:block; font-size:11px; color:#5b6775; }
  .rp-kpis b { display:block; font-size:16px; font-weight:700; margin-top:2px; overflow-wrap:anywhere; }
  .rp-scroll { overflow-x:auto; }
  .rp table { width:100%; border-collapse:collapse; }
  .rp th { background:#0d1b2a; color:#fff; font-size:11px; font-weight:600; text-align:left; padding:8px 9px; vertical-align:middle; }
  .rp td { padding:6px 9px; border-bottom:1px solid #e9edf2; vertical-align:top; }
  .rp .r { text-align:right; white-space:nowrap; } .rp th.r { white-space:normal; } .rp .d { white-space:nowrap; } .rp .soft { color:#5b6775; }
  .rp .r + .d { padding-left:16px; } .rp tr.line td:first-child { min-width:150px; }
  .rp small { display:block; font-size:10.5px; color:#6b7785; margin-top:1px; }
  .rp tr.same td { border-top:0; } .rp tr.head td { font-size:10.5px; font-weight:700; color:#96590a; text-transform:uppercase; letter-spacing:.8px; padding-top:16px; }
  .rp tr.head2 td { font-weight:600; color:#5b6775; border:0; padding-top:9px; }
  .rp tr.line td:first-child, .rp tr.memo td:first-child, .rp tr.empty td { padding-left:20px; }
  .rp tr.empty td { color:#6b7785; } .rp tr.memo td { color:#5b6775; }
  .rp tr.sub td, .rp tr.total td, .rp tr.grand td { font-weight:700; }
  .rp tr.total td, .rp tr.grand td { background:#f4f6f9; border-top:1px solid #0d1b2a; }
  .rp tr.grand td { border-bottom:3px double #0d1b2a; }
  .rp td.more { text-align:center; color:#5b6775; padding:14px; }
  .rp-notes { margin-top:18px; font-size:11px; color:#4a5561; line-height:1.5; } .rp-notes b { color:#0d1b2a; } .rp-notes p { margin:3px 0 0; }
  @media (max-width:560px){ .rp-top { flex-direction:column; gap:8px; } .rp-top > div { text-align:left; } .rp-top img { height:48px; } .rp-title { font-size:20px; } .rp-kpis > div { flex-basis:40%; } .rp-kpis b { font-size:14px; } }
`
export const PRINT_CSS = PAPER_CSS + `
  @page { margin:12mm; } body { margin:0; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  .rp { font-size:10px; } .rp-scroll { overflow:visible; } thead { display:table-header-group; } tr { break-inside:avoid; }
`
