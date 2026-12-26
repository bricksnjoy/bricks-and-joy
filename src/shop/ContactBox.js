import React from 'react'
import { Phone } from 'lucide-react'
import { useShop } from './core'

// The contact box on the homepage, under Best sellers: a heading, a line, and
// buttons that open Viber or the phone's dialler. Its words and numbers are set
// in the back office (Website → Content & settings → Contact box); a number left
// blank there is the business phone, and the hours are the business hours. The
// number itself is not written out on the page.

// Digits with the country code; a bare 7-digit number is a Maldives one
export const intlNumber = v => {
  const d = String(v || '').replace(/\D/g, '').replace(/^00/, '')
  return d.length === 7 ? '960' + d : d
}

const ViberMark = () => (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 2.5c-6 0-9 2.3-9 8.3 0 4 1.3 6.4 4 7.5V22l3.4-3.1c.5.05 1.05.1 1.6.1 6 0 9-2.3 9-8.2s-3-8.3-9-8.3z" />
    <path d="M8.6 7.2c-.9.5-1.1 1.3-.7 2.4.9 2.5 2.6 4.2 5.1 5.2 1.1.4 1.9.1 2.4-.8l-2-1.5-1 .7c-1.1-.5-1.9-1.3-2.4-2.4l.7-1z" />
    <path d="M12.7 6.6c2 .1 3.3 1.4 3.4 3.4" />
  </svg>
)

export default function ContactBox() {
  const { settings } = useShop()
  const c = settings.contact_box || {}
  const viber = intlNumber(c.viber || settings.business?.phone)
  const call = intlNumber(c.call || settings.business?.phone)
  if (c.on === false || (!viber && !call)) return null
  const hours = settings.business?.hours
  return (
    <section className="cb" id="contact" aria-label={c.title || 'Contact us'}>
      <div className="cb-box">
        {c.title && <h2>{c.title}</h2>}
        {c.text && <p>{c.text}</p>}
        <div className="cb-btns">
          {viber && <a href={`viber://chat?number=%2B${viber}`}><ViberMark /> Viber us</a>}
          {call && <a href={`tel:+${call}`}><Phone size={17} strokeWidth={1.8} aria-hidden="true" /> Call us</a>}
        </div>
        {hours && <div className="cb-hours">{hours}</div>}
      </div>
    </section>
  )
}
