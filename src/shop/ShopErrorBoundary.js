import React from 'react'
import { reportError } from '../lib/visits'

// If the shop itself crashes, a shopper sees a short apology and a way back
// instead of a blank white page — and the back office is told (Website
// Traffic → Shop problems, and an email to the report recipients).
export default class ShopErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null } }

  static getDerivedStateFromError(error) { return { error } }

  componentDidCatch(error, info) {
    console.error('[shop crashed]', error, info?.componentStack)
    const where = String(info?.componentStack || '').trim().split('\n').slice(0, 6).join('\n')
    reportError('crash', error?.message || String(error), `${error?.stack || ''}\n--\n${where}`)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, background: '#faf7f2', fontFamily: "'Poppins', sans-serif", textAlign: 'center' }}>
        <div style={{ maxWidth: 420 }}>
          <div style={{ fontSize: 46, marginBottom: 8 }}>🧸</div>
          <h1 style={{ fontSize: 20, margin: '0 0 8px', color: '#1d1d1f' }}>Oops — something went wrong</h1>
          <p style={{ color: '#667', fontSize: 14.5, lineHeight: 1.6, margin: '0 0 20px' }}>
            Sorry about that. We've been told and will fix it. Your cart is saved — reloading usually sorts it out.
          </p>
          <button onClick={() => window.location.reload()}
            style={{ background: 'linear-gradient(135deg,#FFA500,#ff8c00)', color: '#fff', border: 'none', borderRadius: 12, padding: '12px 22px', fontWeight: 700, fontFamily: 'inherit', fontSize: 14.5, cursor: 'pointer', marginRight: 8 }}>
            Reload
          </button>
          <a href="/" style={{ color: '#b8740a', fontWeight: 700, fontSize: 14.5 }}>Go to the homepage</a>
        </div>
      </div>
    )
  }
}
