// Who saw an ad: women and men, their ages, where on Instagram or Facebook it
// was shown, and which places they are in. Typed over from Meta's "View
// insights" and kept on the campaign as audience_split:
//   { gender: { women, men, other }, ages: { '18-24': { women, men } },
//     shown: [{ name, n }], places: [{ name, n }], about: true }
// gender and ages are shares of everyone who saw it, in %. `about` means the
// ages were read off Meta's chart, which gives no exact numbers.
import React, { useState } from 'react'
import { Plus, X, ChevronDown, ChevronUp, Users } from 'lucide-react'

export const AGES = ['13-17', '18-24', '25-34', '35-44', '45-54', '55-64', '65+']
const WOMEN = '#eb6834'
const MEN = '#2a78d6'
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const pct = v => `${Math.round(num(v) * 10) / 10}%`
const LISTS = [['shown', 'Where it was shown', 'e.g. Instagram feed'], ['places', 'Where they are', 'e.g. Kaafu Atoll']]

export function audienceToForm(a) {
  return {
    women: a?.gender?.women ?? '', men: a?.gender?.men ?? '', other: a?.gender?.other ?? '', about: !!a?.about,
    ages: Object.fromEntries(AGES.map(k => [k, { women: a?.ages?.[k]?.women ?? '', men: a?.ages?.[k]?.men ?? '' }])),
    ...Object.fromEntries(LISTS.map(([k]) => [k, (a?.[k] || []).map((r, i) => ({ key: `${k}${i}`, name: r.name, n: r.n }))])),
  }
}

// What to save, or what is wrong with it
export function audienceFromForm(f) {
  const all = [f.women, f.men, f.other, ...AGES.flatMap(k => [f.ages[k].women, f.ages[k].men])]
  if (all.some(v => v !== '' && !(Number(v) >= 0 && Number(v) <= 100))) return { error: 'The gender and age numbers are %, from 0 to 100' }
  if (num(f.women) + num(f.men) + num(f.other) > 101) return { error: 'Women, men and non-binary add up to more than 100%' }
  if (AGES.reduce((t, k) => t + num(f.ages[k].women) + num(f.ages[k].men), 0) > 102) return { error: 'The ages add up to more than 100%' }
  const out = {}
  const put = (o, k, v) => { if (v !== '') o[k] = Number(v) }
  const gender = {}; put(gender, 'women', f.women); put(gender, 'men', f.men); put(gender, 'other', f.other)
  if (Object.keys(gender).length) out.gender = gender
  const ages = {}
  for (const k of AGES) { const a = {}; put(a, 'women', f.ages[k].women); put(a, 'men', f.ages[k].men); if (Object.keys(a).length) ages[k] = a }
  if (Object.keys(ages).length) { out.ages = ages; if (f.about) out.about = true }
  for (const [k] of LISTS) {
    const rows = f[k].filter(r => r.name.trim()).map(r => ({ name: r.name.trim(), n: Math.max(0, Math.round(num(r.n))) }))
    if (rows.length) out[k] = rows
  }
  return { value: Object.keys(out).length ? out : null }
}

const Styles = () => (
  <style>{`
    .aud-box { margin-top:14px; padding-top:14px; border-top:1px solid #f0ece4; display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr)); gap:18px 28px; }
    .aud-t { font-size:12.5px; font-weight:600; color:#0d1b2a; margin-bottom:8px; }
    .aud-key { display:flex; flex-wrap:wrap; gap:4px 14px; font-size:12.5px; color:#5f584d; } .aud-key b { color:#0d1b2a; }
    .aud-key i { display:inline-block; width:10px; height:10px; border-radius:3px; margin-right:6px; }
    .aud-split { display:flex; gap:2px; height:12px; margin-bottom:10px; } .aud-split span { border-radius:3px; min-width:3px; }
    .aud-row { display:grid; grid-template-columns:44px 1fr; gap:10px; align-items:center; font-size:12px; color:#5f584d; margin-bottom:8px; }
    .aud-bar { display:flex; align-items:center; gap:7px; line-height:1.35; color:#0d1b2a; font-variant-numeric:tabular-nums; }
    .aud-bar i { display:block; height:9px; border-radius:0 4px 4px 0; min-width:2px; }
    .aud-item { font-size:12.5px; color:#5f584d; margin-bottom:8px; } .aud-item div { display:flex; justify-content:space-between; gap:10px; }
    .aud-item b { color:#0d1b2a; font-weight:600; font-variant-numeric:tabular-nums; } .aud-item i { display:block; height:5px; border-radius:0 3px 3px 0; background:#8a8278; margin-top:3px; min-width:2px; }
    .aud-form { border:1px solid #f0ece4; border-radius:10px; padding:14px; margin-top:14px; }
    .aud-form input[type=number], .aud-form input[type=text] { width:100%; box-sizing:border-box; min-height:40px; padding:7px 10px; border:1px solid #e0e0e0; border-radius:8px; font-family:inherit; font-size:13.5px; }
    .aud-3 { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px; margin-bottom:14px; font-size:12px; color:#5f584d; }
    .aud-ages { display:grid; grid-template-columns:56px minmax(0,1fr) minmax(0,1fr); gap:6px 10px; align-items:center; font-size:12.5px; color:#5f584d; }
    .aud-line { display:grid; grid-template-columns:minmax(0,1fr) 92px 36px; gap:8px; margin-bottom:6px; align-items:center; }
    .aud-cols { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr)); gap:18px 24px; }
  `}</style>
)

// One line on the card when closed: "56% men · mostly 25-34"
function summary(a) {
  const g = a.gender || {}
  const top = [['women', g.women], ['men', g.men]].filter(x => x[1] != null).sort((x, y) => y[1] - x[1])[0]
  const age = Object.entries(a.ages || {}).map(([k, v]) => [k, num(v.women) + num(v.men)]).sort((x, y) => y[1] - x[1])[0]
  return [top && `${Math.round(top[1])}% ${top[0]}`, age && `most are ${age[0]}`].filter(Boolean).join(' · ')
}

export function AudienceView({ data }) {
  const [open, setOpen] = useState(false)
  if (!data) return null
  const g = data.gender || {}
  const ages = AGES.filter(k => data.ages?.[k])
  const most = Math.max(1, ...ages.flatMap(k => [num(data.ages[k].women), num(data.ages[k].men)]))
  const parts = [['Women', g.women, WOMEN], ['Men', g.men, MEN], ['Non-binary', g.other, '#8a8278']].filter(p => p[1] != null)
  const s = summary(data)
  return (
    <>
      <button className="filter-pill" style={{ marginTop: 12, marginRight: 8 }} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronUp size={12} /> : <ChevronDown size={12} />} <Users size={12} /> Who saw it{s && `: ${s}`}
      </button>
      {open && (
        <div className="aud-box">
          <Styles />
          {(parts.length > 0 || ages.length > 0) && (
            <div>
              {parts.length > 0 && <>
                <div className="aud-t">Women and men</div>
                <div className="aud-split" aria-hidden="true">{parts.map(([l, v, c]) => <span key={l} style={{ flex: `${num(v)} 1 0`, background: c }} />)}</div>
                <div className="aud-key">{parts.map(([l, v, c]) => <span key={l}><i style={{ background: c }} />{l} <b>{pct(v)}</b></span>)}</div>
              </>}
            </div>
          )}
          {ages.length > 0 && (
            <div>
              <div className="aud-t">Age{data.about && <span style={{ fontWeight: 400, color: '#5f584d' }}> (about, read from Meta's chart)</span>}</div>
              {ages.map(k => (
                <div key={k} className="aud-row">
                  <span>{k}</span>
                  <div>{[['women', WOMEN], ['men', MEN]].map(([w, c]) => (
                    <div key={w} className="aud-bar" title={`${w === 'women' ? 'Women' : 'Men'} ${k}: ${pct(data.ages[k][w])} of everyone who saw it`}>
                      <i style={{ width: `${num(data.ages[k][w]) / most * 72}%`, background: c }} />{pct(data.ages[k][w])}
                    </div>
                  ))}</div>
                </div>
              ))}
              {!parts.length && <div className="aud-key"><span><i style={{ background: WOMEN }} />Women</span><span><i style={{ background: MEN }} />Men</span></div>}
            </div>
          )}
          {LISTS.filter(([k]) => data[k]?.length).map(([k, title]) => {
            const top = Math.max(1, ...data[k].map(r => num(r.n)))
            return (
              <div key={k}>
                <div className="aud-t">{title}</div>
                {data[k].map((r, i) => (
                  <div key={i} className="aud-item"><div><span>{r.name}</span><b>{num(r.n).toLocaleString('en-US')}</b></div><i style={{ width: `${num(r.n) / top * 100}%` }} /></div>
                ))}
              </div>
            )
          })}
        </div>
      )}
    </>
  )
}

export function AudienceForm({ value: f, onChange }) {
  const set = patch => onChange({ ...f, ...patch })
  const box = (label, v, fn) => <input type="number" min="0" max="100" step="0.1" aria-label={label} placeholder="0" value={v} onChange={e => fn(e.target.value)} />
  return (
    <div className="aud-form">
      <Styles />
      <div style={{ fontSize: 14, fontWeight: 600, color: '#0d1b2a' }}>Who saw it</div>
      <div style={{ fontSize: 12.5, color: '#5f584d', margin: '2px 0 12px' }}>From Meta: press View insights on the ad and scroll to Audience. Leave empty what you don't have.</div>
      <div className="aud-3">
        {[['women', 'Women %'], ['men', 'Men %'], ['other', 'Non-binary %']].map(([k, l]) => <label key={k}>{l}{box(l, f[k], v => set({ [k]: v }))}</label>)}
      </div>
      <div className="aud-cols">
        <div>
          <div className="aud-ages">
            <b>Age</b><span>Women %</span><span>Men %</span>
            {AGES.map(k => (
              <React.Fragment key={k}>
                <span>{k}</span>
                {['women', 'men'].map(w => <React.Fragment key={w}>{box(`${w === 'women' ? 'Women' : 'Men'} ${k} %`, f.ages[k][w], v => set({ ages: { ...f.ages, [k]: { ...f.ages[k], [w]: v } } }))}</React.Fragment>)}
              </React.Fragment>
            ))}
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: '#5f584d', marginTop: 10, minHeight: 32, cursor: 'pointer' }}>
            <input type="checkbox" checked={f.about} onChange={e => set({ about: e.target.checked })} style={{ width: 18, height: 18, accentColor: '#FFA500' }} /> Ages are read from the chart (not exact)
          </label>
        </div>
        <div>
          {LISTS.map(([k, title, hint]) => (
            <div key={k} style={{ marginBottom: 14 }}>
              <div className="aud-t">{title}</div>
              {f[k].map(r => {
                const edit = patch => set({ [k]: f[k].map(x => (x.key === r.key ? { ...x, ...patch } : x)) })
                return (
                  <div key={r.key} className="aud-line">
                    <input type="text" aria-label={`${title}: name`} placeholder={hint} value={r.name} onChange={e => edit({ name: e.target.value })} />
                    <input type="number" min="0" step="1" aria-label={`${title}: people`} placeholder="0" value={r.n} onChange={e => edit({ n: e.target.value })} />
                    <button type="button" className="icon-btn danger" aria-label={`Remove ${r.name || 'this line'}`} onClick={() => set({ [k]: f[k].filter(x => x.key !== r.key) })}><X size={13} /></button>
                  </div>
                )
              })}
              <button type="button" className="filter-pill" onClick={() => set({ [k]: [...f[k], { key: Math.random().toString(36).slice(2), name: '', n: '' }] })}><Plus size={12} /> Add a line</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
