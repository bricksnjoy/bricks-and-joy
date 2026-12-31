// Open a back office page from another one, already on the right tab or filter.
//
//   openPage('orders', 'created')          from the page with the button
//   startView('orders', 'review')          the page's first tab, unless one was asked for

// Pages that became part of another one. Saved task lists still use the old name.
const MOVED = { invoices: 'customers', 'stock-report': 'restock-planner', categories: 'website', 'audit-pack': 'profit-loss', vendors: 'supplier-catalog' }
const MOVED_TO_TAB = { categories: 'categories', 'audit-pack': 'audit', vendors: 'vendors' }
export const pageNow = page => MOVED[page] || page

let asked = null

export function openPage(page, view = null) {
  view = view || MOVED_TO_TAB[page] || null
  page = pageNow(page)
  asked = view && { page, view, at: Date.now() }
  window.dispatchEvent(new CustomEvent('bnj-navigate', { detail: page }))
}

// Only for the page opening right now: coming back to it later from the menu
// starts where it always did.
export const startView = (page, usual) =>
  asked && asked.page === page && Date.now() - asked.at < 2000 ? asked.view : usual
