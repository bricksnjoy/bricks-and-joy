// View as member (the Admin only): Back office -> Joy Club -> a member -> "View
// as member" opens /account?viewAs=<member id>. The account page is then drawn
// for that member. The Admin stays signed in as themselves throughout, and
// supabase.viewAs() refuses everything that would save (src/lib/supabase.js).
// Kept for the tab only, so the sub-pages follow it.
import React, { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'
import { ShopContext, useShop } from './core'

const KEY = 'bnj_view_as'
export function readViewAs() {
  try {
    const q = new URLSearchParams(window.location.search).get('viewAs')
    if (q && /^[0-9a-f-]{36}$/i.test(q)) sessionStorage.setItem(KEY, q)
    return sessionStorage.getItem(KEY)
  } catch { return null }
}

const CSS = `
  .vwas{ font-family:'Poppins',sans-serif; position:fixed; left:0; right:0; bottom:0; z-index:500; display:flex; flex-wrap:wrap; gap:8px 16px; align-items:center; justify-content:space-between; background:#0d1b2a; color:#fff; padding:12px 20px calc(12px + env(safe-area-inset-bottom)); font-size:13.5px; line-height:1.4; }
  .vwas button{ background:#fff; color:#111; border:none; border-radius:99px; padding:9px 18px; font-size:13px; font-weight:700; font-family:inherit; cursor:pointer; }
  .vwas-pad{ height:90px; }
  .vwas-none{ max-width:460px; margin:70px auto; padding:0 24px; text-align:center; font-size:15px; line-height:1.6; }
  .vwas-none h1{ font-size:22px; margin:0 0 10px; }
`

export default function ViewAs({ id, onExit, children }) {
  const shop = useShop()
  const [v, setV] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let gone = false
    supabase.loyalty.get(`admin/member/${id}/view`).then(({ data, error }) => {
      if (gone) return
      if (error) { setErr(error.message); return }
      // Before the page is drawn, so nothing it asks for is asked as the Admin
      supabase.viewAs(data.user ? { me: data.me, reviews: data.reviews } : null)
      setV(data)
    })
    return () => { gone = true; supabase.viewAs(null) }
  }, [id])

  function exit() {
    try { sessionStorage.removeItem(KEY) } catch { /* private mode */ }
    supabase.viewAs(null)
    onExit()
    window.close()              // the tab the back office opened
    shop.navigate('/account')   // or, if the browser keeps it open, your own page
  }
  const { user } = v || {}
  const theirs = useMemo(() => ({ ...shop, user, signOut: () => {}, addToCart: () => {} }), [shop, user])

  return (
    <>
      <style>{CSS}</style>
      {err ? <div className="vwas-none"><h1>Can’t open this member</h1>{err}</div>
        : !v ? <div className="sh-wrap"><div className="sh-spin" /></div>
        : user ? <ShopContext.Provider value={theirs}>{children}</ShopContext.Provider>
        : <div className="vwas-none"><h1>{v.name} has no website login</h1>Their Joy Club card isn’t connected to a login, so they can’t see their points or vouchers on the website. You can still use their vouchers for them on an order by DM or in the shop.</div>}
      <div className="vwas-pad" />
      {createPortal(<div className="vwas">
        <span>{v ? <>Viewing as <b>{v.name}</b>. Look only, nothing is saved.</> : 'View as member'}</span>
        <button onClick={exit}>Stop viewing</button>
      </div>, document.body)}
    </>
  )
}
