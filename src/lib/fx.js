// The dollar rate the owner types on the reports (MVR per 1 USD).
//
// It is one shared setting (app_settings 'report_usd_rate'), so the laptop and
// the phone show the same USD figures; a copy is kept on the device so a report
// opens at the right rate before the server answers. Until one is typed, the
// catalog's rate from Settings is used.
import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { getSettings } from './settings'

const KEY = 'report_usd_rate'
const LOCAL = 'bnj_report_usd_rate'
export const DEFAULT_RATE = 15.42

export const validRate = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null }

export function cachedRate() {
  try { const v = validRate(localStorage.getItem(LOCAL)); if (v) return v } catch {}
  return validRate(getSettings().usdRate) || DEFAULT_RATE
}

export async function loadRate() {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', KEY).maybeSingle()
  const v = !error && validRate(data?.value?.rate ?? data?.value)
  if (v) { try { localStorage.setItem(LOCAL, String(v)) } catch {} }
  return v || cachedRate()
}

export async function saveRate(rate) {
  const n = validRate(rate)
  if (!n) return false
  try { localStorage.setItem(LOCAL, String(n)) } catch {}
  const { error } = await supabase.from('app_settings').upsert({ key: KEY, value: { rate: n }, updated_at: new Date().toISOString() })
  return !error
}

// [rate, setRate]: setRate updates at once and saves the rate for every device.
export function useUsdRate() {
  const [rate, setRate] = useState(cachedRate)
  useEffect(() => {
    let on = true
    loadRate().then(r => { if (on) setRate(r) })
    return () => { on = false }
  }, [])
  const update = v => { const n = validRate(v); if (n) { setRate(n); saveRate(n) } }
  return [rate, update]
}
