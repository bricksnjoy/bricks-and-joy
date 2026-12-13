import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import Shop from './shop/Shop'
import ShopErrorBoundary from './shop/ShopErrorBoundary'

// Routing:
//   bricksandjoy.com/backoffice…  → the admin back office (login required)
//   everything else               → the public website / shop
const path = window.location.pathname.replace(/\/+$/, '').toLowerCase()
const isBackoffice = path === '/backoffice' || path.startsWith('/backoffice/')

// The back office must never turn up in search results. The server and the
// proxy both send a noindex header for it too; this tag is the one a search
// engine that runs the page's JavaScript sees in the page itself.
if (isBackoffice) {
  const tag = document.createElement('meta')
  tag.name = 'robots'; tag.content = 'noindex, nofollow'
  document.head.appendChild(tag)
}

const root = ReactDOM.createRoot(document.getElementById('root'))
root.render(<React.StrictMode>{isBackoffice ? <App /> : <ShopErrorBoundary><Shop /></ShopErrorBoundary>}</React.StrictMode>)
