import React, { useState } from 'react'
import { ChevronDown } from 'lucide-react'

// The look shared by the big pop-up forms (Add product, New order). Everything
// is scoped to .fk, so <Input> and <Select> keep their usual look elsewhere.
export function FormStyles() {
  return <style>{`
    .fk { color:#0d1b2a; font-size:13.5px; line-height:1.5; }
    .fk * { box-sizing:border-box; }
    .fk label { font-size:13px !important; font-weight:500 !important; color:#4a443b !important; text-transform:none !important; letter-spacing:0 !important; }
    .fk input:not([type=checkbox]):not([type=file]), .fk select, .fk textarea, .fk-pick > button {
      min-height:44px; width:100%; padding:10px 14px !important; border:1px solid #ddd7cc !important; border-radius:12px !important;
      font-family:inherit; font-size:14px !important; background-color:#fff !important; color:#0d1b2a; outline:none; transition:border-color .15s, box-shadow .15s; }
    .fk textarea { min-height:92px; resize:vertical; display:block; }
    .fk select { appearance:none; -webkit-appearance:none; cursor:pointer; padding-right:38px !important; text-overflow:ellipsis;
      background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='none' stroke='%235f584d' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' viewBox='0 0 24 24'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") !important;
      background-repeat:no-repeat !important; background-position:right 13px center !important; }
    .fk input::placeholder, .fk textarea::placeholder { color:#8d867a; }
    .fk input:not([type=checkbox]):not([type=file]):hover, .fk select:hover, .fk textarea:hover, .fk-pick > button:hover { border-color:#b9b1a3 !important; }
    .fk input:not([type=checkbox]):not([type=file]):focus, .fk select:focus, .fk textarea:focus, .fk-pick > button:focus-visible { border-color:#FFA500 !important; box-shadow:0 0 0 3px rgba(255,165,0,.2); }
    .fk .bad, .fk .bad input { border-color:#b93231 !important; }
    /* the search box inside an open picker sits in its own frame */
    .fk .fk-pick > div input { border:0 !important; min-height:32px; padding:4px 0 !important; box-shadow:none !important; }
    .fk button { font-family:inherit; }
    .fk button:focus-visible, .fk summary:focus-visible, .fk .fk-drop:focus-within { outline:3px solid #0d1b2a; outline-offset:2px; }

    .fk-cols { display:grid; grid-template-columns:minmax(0,1fr); gap:16px; align-items:start; }
    .fk-col { display:flex; flex-direction:column; gap:16px; min-width:0; }
    @media (min-width:960px){
      .fk-cols.side-left { grid-template-columns:300px minmax(0,1fr); }
      .fk-cols.side-right { grid-template-columns:minmax(0,1fr) 350px; }
      .fk-stick { position:sticky; top:92px; }
    }
    .fk-sec { background:#fff; border-radius:18px; padding:20px 22px; min-width:0; }
    .fk-head { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; margin-bottom:14px; }
    .fk-head h3 { margin:0; font-size:15.5px; font-weight:600; letter-spacing:-0.01em; color:#0d1b2a; }
    .fk-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(min(100%, 180px), 1fr)); gap:14px; }
    .fk-grid .wide { grid-column:1 / -1; }
    .fk-note { font-size:12.5px; color:#5f584d; line-height:1.55; }
    .fk-good { color:#13714f; font-weight:500; } .fk-bad { color:#b93231; font-weight:500; }

    .fk-btn { cursor:pointer; min-height:40px; padding:0 14px; border:1px solid #ddd7cc; border-radius:12px; background:#fff; color:#0d1b2a; font-size:13.5px; font-weight:500; display:inline-flex; align-items:center; justify-content:center; gap:7px; transition:background .15s, border-color .15s; }
    .fk-btn:hover { background:#fff0d2; border-color:#FFA500; }
    .fk-btn.on { background:#0d1b2a; border-color:#0d1b2a; color:#fff; }
    .fk-icon { cursor:pointer; flex-shrink:0; width:44px; height:44px; padding:0; border:1px solid #ddd7cc; border-radius:12px; background:#fff; color:#0d1b2a; display:inline-flex; align-items:center; justify-content:center; transition:background .15s, border-color .15s; }
    .fk-icon:hover { background:#fff0d2; border-color:#FFA500; }
    .fk-icon.danger { color:#b93231; } .fk-icon.danger:hover { background:#fdeceb; border-color:#b93231; }

    .fk-seg { display:inline-flex; flex-wrap:wrap; max-width:100%; padding:4px; gap:2px; border-radius:14px; background:#f1ece2; }
    .fk-seg button { cursor:pointer; min-height:38px; padding:0 15px; border:0; border-radius:10px; background:none; color:#4a443b; font-size:13.5px; font-weight:500; display:inline-flex; align-items:center; justify-content:center; gap:7px; }
    .fk-seg button.on { background:#fff; color:#0d1b2a; font-weight:600; box-shadow:0 1px 4px rgba(13,27,42,.16); }
    .fk-seg.fill { display:flex; } .fk-seg.fill button { flex:1; }

    .fk-more { background:#fff; border-radius:18px; }
    .fk-more > summary { cursor:pointer; list-style:none; display:flex; align-items:center; gap:12px; padding:18px 22px; border-radius:18px; }
    .fk-more > summary::-webkit-details-marker { display:none; }
    .fk-more > summary h3 { margin:0; font-size:15.5px; font-weight:600; }
    .fk-more > summary svg { margin-left:auto; flex-shrink:0; color:#5f584d; transition:transform .2s; }
    .fk-more[open] > summary svg { transform:rotate(180deg); }
    .fk-more > div { padding:0 22px 22px; }
    .fk-count { padding:3px 10px; border-radius:99px; background:#dff3ea; color:#13543d; font-size:12.5px; font-weight:500; white-space:nowrap; }

    .fk-switch { display:flex; align-items:center; gap:12px; min-height:44px; cursor:pointer; }
    .fk-switch input { appearance:none; -webkit-appearance:none; flex-shrink:0; width:44px; height:26px; margin:0; border-radius:99px; background:#cfc8bb; position:relative; cursor:pointer; transition:background .15s; }
    .fk-switch input::after { content:''; position:absolute; top:3px; left:3px; width:20px; height:20px; border-radius:50%; background:#fff; box-shadow:0 1px 3px rgba(13,27,42,.3); transition:transform .15s; }
    .fk-switch input:checked { background:#1D9E75; } .fk-switch input:checked::after { transform:translateX(18px); }
    .fk-switch input:focus-visible { outline:3px solid #0d1b2a; outline-offset:2px; }

    .fk-drop { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:4px; text-align:center; cursor:pointer; border:1.5px dashed #b9b1a3; border-radius:16px; background:#faf8f4; padding:16px; transition:background .15s, border-color .15s; }
    .fk-drop:hover, .fk-drop.over { border-color:#FFA500; background:#fff0d2; }
    .fk-drop input { position:absolute; opacity:0; width:1px; height:1px; }
    .fk-photo { position:relative; border-radius:16px; overflow:hidden; background:#fff; border:1px solid #ebe6dc; aspect-ratio:1; }
    .fk-photo img { width:100%; height:100%; object-fit:contain; display:block; }
    .fk-tag { position:absolute; left:6px; top:6px; padding:2px 8px; border-radius:99px; font-size:11.5px; font-weight:500; background:#dff3ea; color:#13543d; }
    .fk-tag.low { background:#b93231; color:#fff; }
    .fk-photo .x { position:absolute; right:6px; top:6px; width:28px; height:28px; padding:0; border:0; border-radius:50%; background:rgba(13,27,42,.75); color:#fff; cursor:pointer; display:flex; align-items:center; justify-content:center; }
    .fk-photo .x:hover { background:#b93231; }
    .fk-photo .main { position:absolute; left:6px; right:6px; bottom:6px; min-height:28px; padding:0 6px; border:0; border-radius:9px; background:rgba(13,27,42,.78); color:#fff; font-size:11.5px; font-weight:500; cursor:pointer; }
    .fk-photo .main:hover { background:#0d1b2a; }

    .fk-stats { display:grid; grid-template-columns:repeat(auto-fit, minmax(120px, 1fr)); gap:10px; margin-top:14px; }
    .fk-stats > div { border-radius:14px; padding:12px 16px; background:#f8f7f4; }
    .fk-stats b { display:block; font-size:18px; font-weight:600; font-variant-numeric:tabular-nums; }
    .fk-item { border:1px solid #ebe6dc; border-radius:16px; padding:14px; margin-bottom:10px; }
    .fk-line { display:flex; gap:8px; align-items:center; }
    .fk-line .fk-seg { flex-shrink:0; flex-wrap:nowrap; }
    .fk-thumb { flex-shrink:0; width:44px; height:44px; border-radius:12px; border:1px solid #ebe6dc; background:#faf8f4; object-fit:contain; display:flex; align-items:center; justify-content:center; color:#8d867a; }
    .fk-sum { display:flex; justify-content:space-between; gap:12px; padding:5px 0; font-variant-numeric:tabular-nums; }
    .fk-sum.total { border-top:1px solid #ebe6dc; margin-top:8px; padding-top:12px; align-items:baseline; font-weight:600; }
    .fk-sum.total span:last-child { font-size:23px; letter-spacing:-0.02em; text-align:right; }
    .fk-foot { display:flex; flex-wrap:wrap; align-items:center; justify-content:flex-end; gap:10px; }
    .fk-foot .info { margin-right:auto; font-size:13.5px; color:#5f584d; min-width:0; }
    .fk-foot .info b { color:#0d1b2a; font-weight:600; }
    .fk-foot button { font-family:inherit; cursor:pointer; min-height:46px; padding:0 22px; border-radius:13px; font-size:14px; font-weight:600; border:0; background:#FFA500; color:#0d1b2a; }
    .fk-foot button:hover { background:#ffb52e; }
    .fk-foot button.ghost { background:#fff; border:1px solid #ddd7cc; font-weight:500; }
    .fk-foot button.ghost:hover { border-color:#0d1b2a; }
    .fk-foot button:disabled { opacity:.55; cursor:not-allowed; }
    .fk-foot button:focus-visible { outline:3px solid #0d1b2a; outline-offset:2px; }
    @media (max-width:640px){
      .fk-sec, .fk-more > div { padding:16px; } .fk-more > summary { padding:16px; } .fk-more > div { padding-top:0; }
      /* the product's name gets the whole row, its buttons go under it */
      .fk-line.wrap-sm { flex-wrap:wrap; } .fk-line.wrap-sm .fk-pick { flex:1 1 calc(100% - 60px) !important; }
      .fk-foot .info { flex-basis:100%; } .fk-foot button { flex:1; }
      /* 16px keeps iPhones from zooming in on every tap */
      .fk input:not([type=checkbox]):not([type=file]), .fk select, .fk textarea { font-size:16px !important; }
    }
  `}</style>
}

export function Section({ title, action, children }) {
  return (
    <section className="fk-sec">
      {title && <div className="fk-head"><h3>{title}</h3>{action}</div>}
      {children}
    </section>
  )
}

// A section that starts folded. `filled` says how much is already in there, so
// nothing entered is ever hidden without a sign of it.
export function MoreSection({ title, filled = 0, hint, startOpen = false, children }) {
  const [open, setOpen] = useState(startOpen)
  return (
    <details className="fk-more" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>
        <div style={{ minWidth: 0 }}><h3>{title}</h3>{hint && <div className="fk-note">{hint}</div>}</div>
        {filled > 0 && <span className="fk-count">{filled} filled in</span>}
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <div>{children}</div>
    </details>
  )
}

// One choice out of a few. options: [value, label, Icon?]
export function Segmented({ label, value, onChange, options, fill = false }) {
  return (
    <div className={`fk-seg${fill ? ' fill' : ''}`} role="group" aria-label={label}>
      {options.map(([k, text, Icon]) => (
        <button key={k} type="button" className={value === k ? 'on' : ''} aria-pressed={value === k} onClick={() => onChange(k)}>
          {Icon && <Icon size={15} aria-hidden="true" />}{text}
        </button>
      ))}
    </div>
  )
}
