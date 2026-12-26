import React from 'react'
import { Instagram, Facebook } from 'lucide-react'
import { useShop, instagramOf, facebookOf } from './core'

// The "Find us on" box on the homepage, under Best sellers, with a button to
// each of our pages. Its words are set in the back office (Website → Content &
// settings → Find us box) and the addresses come from Social links there.
export default function FindUs() {
  const { settings } = useShop()
  const c = settings.find_us || {}
  const instagram = instagramOf(settings), facebook = facebookOf(settings)
  if (c.on === false || (!instagram && !facebook)) return null
  return (
    <section className="fu" id="find-us" aria-label={c.title || 'Find us on'}>
      <div className="fu-box">
        {c.title && <h2>{c.title}</h2>}
        {c.text && <p>{c.text}</p>}
        <div className="fu-btns">
          {instagram && <a href={instagram} target="_blank" rel="noreferrer"><Instagram size={18} strokeWidth={1.8} aria-hidden="true" /> Instagram</a>}
          {facebook && <a href={facebook} target="_blank" rel="noreferrer"><Facebook size={18} strokeWidth={1.8} aria-hidden="true" /> Facebook</a>}
        </div>
      </div>
    </section>
  )
}
