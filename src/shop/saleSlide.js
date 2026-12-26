import React, { useEffect, useState } from 'react'
import { onSale, num } from './core'

// The homepage slide for a sale, and its countdown. The slide is there only
// while some toy is on sale. Its words and timer are edited in the back office
// (Website → Sale rules → Sale slide) and kept in site_settings.sale_slide:
// { on, title, subtitle, button, timer, ends_at }.
//   timer 'sale'  counts down to the end of the running sale rule
//         'own'   counts down to ends_at, a Maldives date and time
//         'off'   no timer

export const SALE_CAR = { name: 'Porsche 911', real: '/hero/p911-real.webp?v=6', lego: '/hero/p911-lego.webp?v=6', bg: 'sunset', low: true, product_id: '' }

// The moment the timer counts to, or null when there is nothing to count to.
// With several rules running it is the first to end, so no toy's price goes
// back up while the timer still shows time left.
export function saleEnd(slide, products, now = Date.now()) {
  if (slide?.timer === 'off') return null
  const ends = slide?.timer === 'own'
    ? [slide.ends_at ? Date.parse(slide.ends_at + ':00+05:00') : NaN]
    : products.filter(onSale).map(p => Date.parse(p.sale_ends_at))
  const left = ends.filter(t => t > now)
  return left.length ? Math.min(...left) : null
}

// When a sale rule ends while the page is open, ask for the toys again so the
// old prices, the slide and the Sale tab go without anyone refreshing
export function useSaleReload(products, reload) {
  useEffect(() => {
    const end = saleEnd(null, products)
    if (!end) return
    const wait = end - Date.now() + 1500
    if (wait > 864e5) return       // more than a day off: nobody has the page open that long
    const t = setTimeout(reload, wait)
    return () => clearTimeout(t)
  }, [products]) // eslint-disable-line
}

// What the slide says under its headline when nothing is typed there
export function saleLine(products) {
  const offs = products.filter(onSale).map(p => Math.round((1 - num(p.sale_price) / num(p.sell_price)) * 100)).filter(n => n > 0)
  if (!offs.length) return 'Lower prices on selected toys.'
  const top = Math.max(...offs)
  return `${Math.min(...offs) === top ? '' : 'Up to '}${top}% off ${products.every(onSale) ? 'every toy' : 'selected toys'}.`
}

export function SaleTimer({ end, className = '' }) {
  const [now, setNow] = useState(() => Date.now())
  const over = !end || now >= end
  useEffect(() => {
    if (!end || Date.now() >= end) return
    setNow(Date.now())
    const iv = setInterval(() => {
      const t = Date.now()
      setNow(t)
      if (t >= end) clearInterval(iv)
    }, 1000)
    return () => clearInterval(iv)
  }, [end])
  if (over) return null
  const s = Math.floor((end - now) / 1000)
  const parts = [[Math.floor(s / 86400), 'days'], [Math.floor(s / 3600) % 24, 'hours'], [Math.floor(s / 60) % 60, 'mins'], [s % 60, 'secs']]
  const until = new Date(end).toLocaleString('en-GB', { timeZone: 'Indian/Maldives', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true })
  return (
    <div className={'st ' + className} role="timer" aria-label={`Sale ends ${until}, Maldives time`}>
      <span className="st-label" aria-hidden="true">Ends in</span>
      <span className="st-nums" aria-hidden="true">
        {parts.map(([n, unit]) => <span className="st-part" key={unit}><b>{String(n).padStart(2, '0')}</b><small>{unit}</small></span>)}
      </span>
    </div>
  )
}

export const SALE_CSS = `
  .st{ display:flex; align-items:center; font-variant-numeric:tabular-nums; }
  .st-nums{ display:flex; }
  .st-part{ display:flex; flex-direction:column; align-items:center; min-width:2.9em; }
  .st-part + .st-part{ border-left:1px solid currentColor; border-color:color-mix(in srgb, currentColor 22%, transparent); }
  .st-part b{ font-weight:600; line-height:1; }
  .st-part small{ font-size:12px; line-height:1; margin-top:6px; opacity:.8; }
  .cr-caption .st{ flex-direction:column; gap:12px; margin-top:clamp(16px, 2.4vh, 26px); color:#fff; }
  .cr-caption .st-label{ font-size:15px; color:rgba(255,255,255,.85); }
  .cr-caption .st-part{ min-width:clamp(68px, 6.4vw, 92px); }
  .cr-caption .st-part b{ font-size:clamp(30px, 3vw, 44px); }
  /* a short, wide window (most laptops): the timer in one line */
  @media (orientation:landscape) and (max-height:820px){
    .cr-caption .st{ flex-direction:row; justify-content:center; gap:16px; margin-top:12px; }
    .cr-caption .st-part{ min-width:62px; }
    .cr-caption .st-part b{ font-size:26px; }
    .cr-caption .st + .cr-cta{ margin-top:14px; }
  }
  .lp-timer{ gap:18px; margin-top:16px; color:#1d1a16; }
  .lp-timer .st-label{ font-size:14px; color:#6b6359; }
  .lp-timer .st-part{ min-width:58px; }
  .lp-timer .st-part b{ font-size:22px; }
`
