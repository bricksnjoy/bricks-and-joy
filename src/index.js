import React from 'react'
import ReactDOM from 'react-dom/client'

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

// The shop and the back office are loaded separately, so a shopper's phone
// downloads only the shop — not every admin page, the spreadsheet and PDF
// makers and the barcode scanner, which were most of what it used to fetch.
const root = ReactDOM.createRoot(document.getElementById('root'))
if (isBackoffice) {
  import('./App').then(({ default: App }) => root.render(<React.StrictMode><App /></React.StrictMode>))
} else {
  Promise.all([import('./shop/Shop'), import('./shop/ShopErrorBoundary')]).then(([{ default: Shop }, { default: ShopErrorBoundary }]) =>
    root.render(<React.StrictMode><ShopErrorBoundary><Shop /></ShopErrorBoundary></React.StrictMode>))
}
