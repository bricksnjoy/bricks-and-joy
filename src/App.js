import React, { useEffect, useState, useRef } from 'react'
import { supabase } from './lib/supabase'
import { markStaffBrowser } from './lib/visits'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import ErrorBoundary from './components/ErrorBoundary'
import StockAlerts from './components/StockAlerts'
import { Spinner, RenamedPage } from './components/UI'
import { pageNow } from './lib/openPage'
import { getLock } from './lib/periodLock'
import { fetchNewOrders, ORDERS_CHANGED, NEW_ORDER } from './lib/newOrders'
import Orders from './pages/Orders'
import Inventory from './pages/Inventory'
import Customers from './pages/Customers'
import CostManagement from './pages/CostManagement'
import Ads from './pages/Ads'
import ProfitLoss from './pages/ProfitLoss'
import Statistics from './pages/Statistics'
import PurchaseOrders from './pages/PurchaseOrders'
import Vendors from './pages/Vendors'
import TasksCalendar from './pages/TasksCalendar'
import MyTasks from './pages/MyTasks'
import Kpis from './pages/Kpis'
import Budget from './pages/Budget'
import MoneyPots from './pages/MoneyPots'
import MoneyRequests from './pages/MoneyRequests'
import MonthClosing from './pages/MonthClosing'
import SupplierCatalog from './pages/SupplierCatalog'
import OrderAnalysis from './pages/OrderAnalysis'
import MessageCenter from './pages/MessageCenter'
import Deliveries from './pages/Deliveries'
import PlanningEvents from './pages/PlanningEvents'
import FuturePlans from './pages/FuturePlans'
import Reconciliation from './pages/Reconciliation'
import SalesReport from './pages/SalesReport'
import RestockPlanner from './pages/RestockPlanner'
import HelpGuide from './pages/HelpGuide'
import Settings from './pages/Settings'
import AuditLog from './pages/AuditLog'
import Security from './pages/Security'
import Storefront from './pages/Storefront'
import WebsiteTraffic from './pages/WebsiteTraffic'
import JoyClub from './pages/JoyClub'
import Loans from './pages/Loans'
import Cash from './pages/Cash'
import Dollars from './pages/Dollars'
import Subscriptions from './pages/Subscriptions'
import {
  LayoutDashboard, ShoppingCart, Package, Users, Repeat,
  DollarSign, BarChart2, Truck, ChevronDown, ChevronRight,
  LogOut, Building2, FileText, Menu, CalendarDays, BookOpen,
  GripVertical, Check, Settings2, MoreVertical, Sparkles, MessageSquare, LifeBuoy, TrendingUp, Scale, Settings as SettingsIcon, History, Globe, Landmark, Calculator, Wallet, Megaphone, ShieldAlert, Activity, Gift, FileBarChart, CalendarClock, ListChecks, Target, PieChart, PiggyBank, Stamp, Lock, Wrench, Trash2, Undo2, Pencil, Plus } from 'lucide-react'

// Catalog of every page. The sidebar layout (sections + order) is built from
// DEFAULT_NAV but can be reorganized by the user and is persisted to localStorage.
const ITEMS = {
  'my-tasks':         { label: 'My tasks',          icon: ListChecks,      render: <MyTasks /> },
  kpis:               { label: 'KPI report',        icon: Target,          render: <Kpis /> },
  budget:             { label: 'Budget',            icon: PieChart,        render: <Budget /> },
  'money-pots':       { label: 'Money pots',        icon: PiggyBank,       render: <MoneyPots /> },
  'money-requests':   { label: 'Requests',          icon: Stamp,           render: <MoneyRequests /> },
  'month-closing':    { label: 'Month closing',     icon: Lock,            render: <MonthClosing /> },
  dashboard:          { label: 'Dashboard',         icon: LayoutDashboard, render: <Dashboard /> },
  website:            { label: 'Website',           icon: Globe,           render: <Storefront /> },
  traffic:            { label: 'Website Traffic',   icon: Activity,        render: <WebsiteTraffic /> },
  'joy-club':         { label: 'Joy Club',          icon: Gift,            render: <JoyClub /> },
  orders:             { label: 'Orders',            icon: ShoppingCart,    render: <Orders /> },
  customers:          { label: 'Customers & Invoices', icon: Users,           render: <Customers /> },
  deliveries:         { label: 'Deliveries',        icon: Truck,           render: <Deliveries /> },
  tasks:              { label: 'Tasks & Calendar',  icon: CalendarDays,    render: <TasksCalendar /> },
  messages:           { label: 'Message Center',    icon: MessageSquare,   render: <MessageCenter /> },
  planning:           { label: 'Planning & Events', icon: Sparkles,        render: <PlanningEvents /> },
  inventory:          { label: 'Inventory',         icon: Package,         render: <Inventory /> },
  'purchase-orders':  { label: 'Batch Orders',      icon: Truck,           render: <PurchaseOrders /> },
  'order-analysis':   { label: 'Order Analysis',    icon: Calculator,      render: <OrderAnalysis /> },
  'supplier-catalog': { label: 'Supplier Catalog',  icon: BookOpen,        render: <SupplierCatalog /> },
  'sales-report':     { label: 'Sales Report',      icon: FileBarChart,    render: <SalesReport /> },
  'restock-planner':  { label: 'Restock Planner',   icon: CalendarClock,   render: <RestockPlanner /> },
  'future-plans':     { label: 'Future Plans',      icon: TrendingUp,      render: <FuturePlans /> },
  loans:              { label: 'Loans',             icon: Landmark,        render: <Loans /> },
  cash:               { label: 'Cash in Hand',      icon: Wallet,          render: <Cash /> },
  dollars:            { label: 'Dollar Account',    icon: DollarSign,      render: <Dollars /> },
  'profit-loss':      { label: 'Financial Reports', icon: FileText,        render: <ProfitLoss /> },
  reconciliation:     { label: 'Reconciliation',    icon: Scale,           render: <Reconciliation /> },
  costs:              { label: 'Cost Management',    icon: DollarSign,      render: <CostManagement /> },
  subscriptions:      { label: 'Subscriptions',     icon: Repeat,          render: <Subscriptions /> },
  ads:                { label: 'Ads & Campaigns',   icon: Megaphone,       render: <Ads /> },
  vendors:            { label: 'Vendors',           icon: Building2,       render: <Vendors /> },
  statistics:         { label: 'Analytics',         icon: BarChart2,       render: <Statistics /> },
  'audit-log':        { label: 'Audit Log',         icon: History,         render: <AuditLog /> },
  security:           { label: 'Security',          icon: ShieldAlert,     render: <Security /> },
}

// Always first in the menu, above every heading, so it is in none of the groups
const TOP_PAGE = 'dashboard'

const DEFAULT_NAV = [
  { id: 'main',       section: null,             items: ['my-tasks', 'kpis', 'website', 'traffic', 'joy-club'] },
  { id: 'plan',       section: 'Plan & Money',   items: ['money-requests', 'budget', 'money-pots', 'month-closing'] },
  { id: 'pos',        section: 'Point of Sale',  items: ['orders', 'customers', 'deliveries', 'tasks', 'messages', 'planning'] },
  { id: 'inventory',  section: 'Inventory',      items: ['inventory', 'supplier-catalog', 'order-analysis', 'purchase-orders', 'restock-planner', 'sales-report'] },
  { id: 'accounting', section: 'Accounting',     items: ['cash', 'dollars', 'loans', 'future-plans', 'profit-loss', 'reconciliation', 'costs', 'subscriptions', 'ads', 'vendors', 'statistics', 'audit-log', 'security'] },
  // Where pages are put while the menu is being cleaned up
  { id: 'improve',    section: 'Need improvement', items: [] },
  { id: 'waste',      section: 'Waste',            items: [] },
]
const NEW_HEADING = 'new-heading'   // stands in for a heading still being typed
const SORT_BINS = ['improve', 'waste']
const homeOf = id => DEFAULT_NAV.find(s => s.items.includes(id))

const NAV_KEY = 'bnj_nav_layout_v1'
const NAMES_KEY = 'bnj_nav_names_v1'   // pages renamed in the menu: { page id: name }
const readNames = v => Object.fromEntries(Object.entries(v && typeof v === 'object' && !Array.isArray(v) ? v : {})
  .filter(([id, name]) => ITEMS[id] && typeof name === 'string' && name.trim()))

const PRESENCE_COLORS = ['#7F77DD', '#1D9E75', '#FFA500', '#378ADD', '#E24B4A', '#0F6E56']
const presenceColor = name => PRESENCE_COLORS[[...(name || '?')].reduce((a, c) => a + c.charCodeAt(0), 0) % PRESENCE_COLORS.length]

// Live "who's online" indicator (header). Uses Supabase Realtime Presence:
// every open session joins one shared channel and broadcasts its user + current
// page; everyone connected sees the same list update in real time.
function OnlineUsers({ session, pageLabel }) {
  const [online, setOnline] = useState([])
  const channelRef = useRef(null)
  const userId = session?.user?.id

  useEffect(() => {
    if (!userId) return
    const user = session.user
    const name = user.user_metadata?.full_name || (user.email || '').split('@')[0] || 'Someone'
    const channel = supabase.channel('bnj-online', { config: { presence: { key: userId } } })
    channelRef.current = channel
    channel.on('presence', { event: 'sync' }, () => {
      const state = channel.presenceState()
      setOnline(Object.entries(state).map(([id, metas]) => ({ id, ...metas[metas.length - 1] })))
    })
    channel.subscribe(status => {
      if (status === 'SUBSCRIBED') channel.track({ name, email: user.email, page: pageLabel })
    })
    return () => { channelRef.current = null; supabase.removeChannel(channel); setOnline([]) }
  }, [userId])

  // Broadcast the page currently being viewed without rejoining the channel
  useEffect(() => {
    const ch = channelRef.current
    if (!ch || ch.state !== 'joined') return
    const user = session?.user
    if (!user) return
    const name = user.user_metadata?.full_name || (user.email || '').split('@')[0] || 'Someone'
    ch.track({ name, email: user.email, page: pageLabel })
  }, [pageLabel])

  if (!online.length) return null
  const sorted = [...online].sort((a, b) => (a.id === userId) - (b.id === userId)) // self last
  return (
    <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
      {sorted.map(u => {
        const isMe = u.id === userId
        const color = presenceColor(u.name)
        return (
          <div key={u.id} title={`${u.name}${isMe ? ' (you)' : ''} — on ${u.page || '…'}${u.email ? ` · ${u.email}` : ''}`}
            style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 9px 4px 5px', borderRadius: 99, background: '#f8f7f4', border: '1px solid #f0ece6', cursor: 'default' }}>
            <span style={{ position: 'relative', display: 'inline-flex' }}>
              <span style={{ width: 22, height: 22, borderRadius: '50%', background: color, color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 800 }}>
                {(u.name || '?')[0].toUpperCase()}
              </span>
              <span style={{ position: 'absolute', right: -1, bottom: -1, width: 8, height: 8, borderRadius: '50%', background: '#2ecc71', border: '2px solid #fff', animation: 'presencePulse 2s ease-in-out infinite' }} />
            </span>
            <span className="presence-name" style={{ fontSize: 11.5, fontWeight: 600, color: '#556', maxWidth: 90, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {u.name}{isMe ? ' (you)' : ''}
            </span>
          </div>
        )
      })}
    </div>
  )
}

// Merge a saved layout with defaults so newly added pages always appear and
// removed pages are dropped.
function normalizeNav(saved) {
  if (!Array.isArray(saved) || !saved.length) return DEFAULT_NAV
  const known = new Set(Object.keys(ITEMS))
  known.delete(TOP_PAGE)   // menus saved before it moved to the top have it in a group
  const seen = new Set()
  const next = saved
    .filter(s => s && Array.isArray(s.items))
    .map(s => ({
      ...s,
      items: s.items.filter(i => { if (known.has(i) && !seen.has(i)) { seen.add(i); return true } return false })
    }))
  // append any item not present anywhere into its default section (or the last)
  for (const def of DEFAULT_NAV) {
    for (const i of def.items) {
      if (seen.has(i)) continue
      seen.add(i)
      let target = next.find(s => s.id === def.id)
      // Plan & Money sits under the first section, as it does in the usual menu
      if (!target) { target = { ...def, items: [] }; next.splice(def.id === 'plan' ? 1 : next.length, 0, target) }
      // My tasks goes on top, where a menu saved before it existed has none
      if (i === 'my-tasks') target.items.unshift(i)
      else if (i === 'kpis') target.items.splice(target.items.indexOf('my-tasks') + 1, 0, i)
      else target.items.push(i)
    }
  }
  // Menus saved before these two existed get them at the bottom
  for (const id of SORT_BINS) if (!next.some(s => s.id === id)) next.push(DEFAULT_NAV.find(s => s.id === id))
  return next
}

export default function App() {
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(null)   // null until we know who signed in
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [collapsed, setCollapsed] = useState({})
  const [editMode, setEditMode] = useState(false)
  const [nav, setNav] = useState(() => {
    try { return normalizeNav(JSON.parse(localStorage.getItem(NAV_KEY))) } catch { return DEFAULT_NAV }
  })
  const [names, setNames] = useState(() => {
    try { return readNames(JSON.parse(localStorage.getItem(NAMES_KEY))) } catch { return {} }
  })
  const labelOf = id => names[id] || ITEMS[id]?.label || ''
  const [renamingPage, setRenamingPage] = useState(null)   // { id, name } of the page being typed
  const [drag, setDrag] = useState(null) // { type:'item'|'section', id }
  const [dropAt, setDropAt] = useState(null)   // while a heading is dragged: the group it would land above, or 'end'
  const [renaming, setRenaming] = useState(null)   // { id, name } of the heading being typed
  const dropRename = useRef(false)                 // Escape was pressed: leave the heading as it was
  const [menuOpen, setMenuOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [alerts, setAlerts] = useState(0)   // unreviewed security reports
  const [guesses, setGuesses] = useState(0)   // password guessing nobody has looked at yet
  const [newOrders, setNewOrders] = useState(0)   // website orders nobody has attended to
  const [shopProblems, setShopProblems] = useState(0)   // new errors visitors hit on the shop

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session); setLoading(false)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => subscription.unsubscribe()
  }, [])

  // Somebody with a role starts the day on their own list; anyone else, and any
  // trouble asking, gets the Dashboard.
  const userId = session?.user?.id
  useEffect(() => {
    setPage(null)
    if (!userId) return
    let live = true
    const open = id => { if (live) setPage(p => p || id) }
    supabase.roleTasks.get('mine')
      .then(({ data }) => open(data?.length ? 'my-tasks' : 'dashboard'), () => open('dashboard'))
    return () => { live = false }
  }, [userId])

  // Lets any page request navigation (e.g. Dashboard action center) without prop drilling
  useEffect(() => {
    const handler = e => { const to = pageNow(e.detail); if (to && ITEMS[to]) { setPage(to); setSidebarOpen(false) } }
    window.addEventListener('bnj-navigate', handler)
    return () => window.removeEventListener('bnj-navigate', handler)
  }, [])

  // A change to a closed month was refused, whichever page it came from. Several
  // at once (an order with many lines) say it once.
  useEffect(() => {
    let last = 0
    const say = e => { if (Date.now() - last > 2000) { window.alert(e.detail); last = Date.now() } }
    window.addEventListener('bnj-books-closed', say)
    return () => window.removeEventListener('bnj-books-closed', say)
  }, [])

  // The menu layout is shared across devices. localStorage gives an instant first
  // paint; once signed in we pull the saved layout from Supabase and it wins.
  useEffect(() => {
    if (!session) return
    let live = true
    supabase.from('app_settings').select('value').eq('key', 'nav_order').maybeSingle()
      .then(({ data, error }) => {
        if (!live || error || !data || !data.value) return
        const fromDb = normalizeNav(data.value)
        setNav(fromDb)
        try { localStorage.setItem(NAV_KEY, JSON.stringify(fromDb)) } catch {}
      })
    supabase.from('app_settings').select('value').eq('key', 'nav_names').maybeSingle()
      .then(({ data, error }) => {
        if (!live || error || !data) return
        const fromDb = readNames(data.value)
        setNames(fromDb)
        try { localStorage.setItem(NAMES_KEY, JSON.stringify(fromDb)) } catch {}
      })
    return () => { live = false }
  }, [session])

  // A browser our own team works in: its visits to the shop are not customers'
  useEffect(() => {
    const role = session?.user?.role || session?.user?.user_metadata?.role
    if (role === 'staff' && !session.user.shop_only) markStaffBrowser()
  }, [session])

  // Which months are closed is read now, so the check before a save answers at
  // once and a second press on Save can't slip in while it is being looked up.
  useEffect(() => { if (session) getLock().catch(() => {}) }, [session])

  // How many security reports nobody has looked at yet.
  //
  // The browser security policy files anything it blocked (see
  // src/pages/Security.js). Those reports arrive on
  // their own schedule — whenever a visitor happens to trip one — so there is
  // nothing to react to; this asks every few minutes, and on every sign-in.
  //
  // Deliberately quiet about failure. An older server without the table, or a
  // dropped connection, must not put an error in front of somebody trying to
  // take an order.
  useEffect(() => {
    if (!session) return
    let live = true
    const check = () => {
      supabase.from('security_reports').select('id').eq('acknowledged', false).limit(100)
        .then(({ data, error }) => { if (live && !error) setAlerts((data || []).length) })
        .catch(() => {})
      supabase.from('login_alerts').select('id').eq('acknowledged', false).limit(100)
        .then(({ data, error }) => { if (live && !error) setGuesses((data || []).length) })
        .catch(() => {})
      supabase.from('site_errors').select('id').eq('acknowledged', false).limit(100)
        .then(({ data, error }) => { if (live && !error) setShopProblems((data || []).length) })
        .catch(() => {})
    }
    check()
    const t = setInterval(check, 5 * 60 * 1000)
    return () => { live = false; clearInterval(t) }
  }, [session, page])

  // New website orders, asked for every minute, on coming back to the tab, on every
  // page change, and as soon as the Orders page saves something. Quiet about
  // failure, like the checks above: the last number simply stays.
  const lastNewOrders = useRef(0)
  useEffect(() => {
    if (!session) return
    let live = true
    let asked = 0
    const check = async () => {
      const mine = ++asked
      const n = await fetchNewOrders().catch(() => null)
      if (!live || n === null || mine !== asked) return   // a later check answers instead
      const more = n > lastNewOrders.current
      lastNewOrders.current = n
      setNewOrders(n)
      if (more) window.dispatchEvent(new Event(NEW_ORDER))
    }
    const onShow = () => { if (!document.hidden) check() }
    check()
    const t = setInterval(onShow, 60 * 1000)
    window.addEventListener(ORDERS_CHANGED, check)
    document.addEventListener('visibilitychange', onShow)
    return () => {
      live = false
      clearInterval(t)
      window.removeEventListener(ORDERS_CHANGED, check)
      document.removeEventListener('visibilitychange', onShow)
    }
  }, [session, page])

  function persist(next) {
    setNav(next)
    try { localStorage.setItem(NAV_KEY, JSON.stringify(next)) } catch {}
    // Sync to every device — best-effort; the local copy already took effect.
    supabase.from('app_settings')
      .upsert({ key: 'nav_order', value: next, updated_at: new Date().toISOString() })
      .then(() => {}, () => {})
  }

  function persistNames(next) {
    setNames(next)
    try { localStorage.setItem(NAMES_KEY, JSON.stringify(next)) } catch {}
    supabase.from('app_settings')
      .upsert({ key: 'nav_names', value: next, updated_at: new Date().toISOString() })
      .then(() => {}, () => {})
  }

  if (loading) return (
    <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Poppins, sans-serif', background: '#f8f7f4' }}>
      <div style={{ textAlign: 'center' }}>
        <img src="/logo-full.png?v=2" alt="Brick's & Joy" style={{ width: 150, height: 'auto', objectFit: 'contain', marginBottom: 20, filter: 'drop-shadow(0 4px 12px rgba(255,165,0,0.3))', animation: 'bob 1.6s ease-in-out infinite' }} onError={e => e.target.style.display='none'} />
        <div style={{ width: 30, height: 30, border: '3px solid #f0ece6', borderTopColor: '#FFA500', borderRadius: '50%', animation: 'spin 0.8s linear infinite', margin: '0 auto' }} />
        <style>{`@keyframes spin { to { transform: rotate(360deg) } } @keyframes bob { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-8px)} }`}</style>
      </div>
    </div>
  )
  if (!session) return <Login />

  // A shop account is not a back-office account. The API refuses every
  // back-office table to a customer anyway, so without this check they would
  // get the whole sidebar and nothing but errors behind it.
  const role = session.user?.role || session.user?.user_metadata?.role
  // Staff who logged in on the shop: the back office still wants the secret code
  if (session.user?.shop_only) return <Login />
  if (role !== 'staff') return <Login notStaff email={session.user?.email} />

  function navigate(id) {
    if (editMode) return
    setPage(id)
    setSidebarOpen(false)
  }

  function toggleSection(section) {
    if (editMode) return
    setCollapsed(p => ({ ...p, [section]: !p[section] }))
  }

  // --- drag & drop reorder ---
  function moveItem(dragId, overSectionId, overItemId) {
    let next = nav.map(s => ({ ...s, items: s.items.filter(i => i !== dragId) }))
    let sIdx = next.findIndex(s => s.id === overSectionId)
    if (sIdx < 0) {
      // The top group has no name, so it is gone once emptied: bring it back
      const def = DEFAULT_NAV.find(s => s.id === overSectionId)
      if (!def) return
      next.unshift({ ...def, items: [] })
      sIdx = 0
    }
    const items = [...next[sIdx].items]
    let at = items.length
    if (overItemId && overItemId !== dragId) {
      const oi = items.indexOf(overItemId)
      if (oi >= 0) at = oi
    }
    items.splice(at, 0, dragId)
    next[sIdx] = { ...next[sIdx], items }
    persist(next)
  }

  // A heading can be let go anywhere in the sidebar: it lands in the gap nearest
  // the pointer. Its pages are folded away meanwhile, so the headings sit close.
  const draggingSection = editMode && drag?.type === 'section'

  function gapAt(e) {
    const groups = [...e.currentTarget.querySelectorAll('[data-group]')]
    const below = groups.find(g => { const r = g.getBoundingClientRect(); return e.clientY < r.top + r.height / 2 })
    return below ? below.dataset.group : 'end'
  }

  function endDrag() { setDrag(null); setDropAt(null) }

  function moveSection(dragId, beforeId) {
    const moved = nav.find(s => s.id === dragId)
    if (!moved || dragId === beforeId) return
    const next = nav.filter(s => s.id !== dragId)
    const at = beforeId === 'end' ? next.length : next.findIndex(s => s.id === beforeId)
    if (at < 0) return
    next.splice(at, 0, moved)
    if (next.some((s, i) => s !== nav[i])) persist(next)
    // The pages unfold again: keep the heading that was moved in sight
    setTimeout(() => document.querySelector(`[data-group="${dragId}"]`)?.scrollIntoView({ block: 'nearest' }), 50)
  }

  // --- headings: rename, remove, put back ---
  // Removing one takes only the words away. The group and its pages stay where
  // they are, and `was` remembers the name for putting it back.
  function startRename(group) {
    dropRename.current = false
    setRenaming({ id: group.id, name: group.section || group.was || DEFAULT_NAV.find(s => s.id === group.id)?.section || '' })
  }

  function saveRename() {
    if (!renaming) return
    const name = renaming.name.trim()
    const group = nav.find(s => s.id === renaming.id)
    setRenaming(null)
    if (renaming.id === NEW_HEADING) {
      if (!dropRename.current && name) persist([...nav, { id: 'own-' + Date.now().toString(36), section: name, items: [] }])
      return
    }
    if (dropRename.current || !group || !name || name === group.section) return
    persist(nav.map(s => s.id === group.id ? { ...s, section: name } : s))
  }

  // --- pages: rename. An empty name, or the usual one, puts the usual one back ---
  function startPageRename(id) {
    dropRename.current = false
    setRenamingPage({ id, name: labelOf(id) })
  }

  function savePageRename() {
    if (!renamingPage) return
    const { id } = renamingPage
    const name = renamingPage.name.trim()
    setRenamingPage(null)
    if (dropRename.current || name === labelOf(id)) return
    const { [id]: _, ...rest } = names
    persistNames(!name || name === ITEMS[id].label ? rest : { ...rest, [id]: name })
  }

  const headingBox = () => (
    <input autoFocus value={renaming.name} maxLength={30} aria-label="Heading name" placeholder="Heading name"
      onFocus={e => e.target.select()}
      onChange={e => setRenaming({ id: renaming.id, name: e.target.value })}
      onKeyDown={e => {
        if (e.key === 'Escape') dropRename.current = true
        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
      }}
      onBlur={saveRename}
      style={{ width: '100%', padding: '7px 10px', marginBottom: 4, border: '1.5px solid #FFA500', borderRadius: 8, outline: 'none', fontFamily: 'inherit', fontSize: 16, fontWeight: 600, color: '#0d1b2a', background: '#fff' }} />
  )
  const pageNameBox = () => (
    <input autoFocus value={renamingPage.name} maxLength={30} aria-label="Page name" placeholder={ITEMS[renamingPage.id].label}
      onFocus={e => e.target.select()}
      onChange={e => setRenamingPage({ id: renamingPage.id, name: e.target.value })}
      onKeyDown={e => {
        if (e.key === 'Escape') dropRename.current = true
        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
      }}
      onBlur={savePageRename}
      style={{ width: '100%', padding: '7px 10px', margin: '2px 0', border: '1.5px solid #FFA500', borderRadius: 8, outline: 'none', fontFamily: 'inherit', fontSize: 16, fontWeight: 500, color: '#0d1b2a', background: '#fff' }} />
  )
  const pagePencil = id => (
    <button type="button" title="Rename page" aria-label={`Rename page ${labelOf(id)}`} onClick={() => startPageRename(id)}
      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4, borderRadius: 7, display: 'flex', flexShrink: 0 }}>
      <Pencil size={14} color="#378ADD" />
    </button>
  )

  // One that was added here and holds no pages goes altogether
  function removeHeading(id) {
    const group = nav.find(s => s.id === id)
    if (!group.items.length && !DEFAULT_NAV.some(s => s.id === id)) { persist(nav.filter(s => s.id !== id)); return }
    persist(nav.map(s => s.id === id ? { ...s, section: null, was: s.section } : s))
  }

  const headingOf = id => nav.find(s => s.id === id)?.section

  const currentItem = ITEMS[page]

  return (
    <div className="app-shell" style={{ display: 'flex', fontFamily: "'Poppins', sans-serif", background: '#f8f7f4', overflow: 'hidden' }}>
      <style>{`
        * { box-sizing: border-box; }
        ::-webkit-scrollbar { width: 5px; height: 5px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: #e0e0e0; border-radius: 99px; }
        ::-webkit-scrollbar-thumb:hover { background: #ccc; }
        @keyframes spin { to { transform: rotate(360deg) } }
        @keyframes fadeSlideUp { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes wobble { 0%,100%{transform:rotate(-1.2deg)} 50%{transform:rotate(1.2deg)} }
        @keyframes presencePulse { 0%,100%{box-shadow:0 0 0 0 rgba(46,204,113,0.5)} 50%{box-shadow:0 0 0 4px rgba(46,204,113,0)} }
        @media (max-width: 768px) { .presence-name { display: none !important; } }

        .nav-item {
          display: flex; align-items: center; gap: 10px; padding: 9px 12px;
          border-radius: 10px; cursor: pointer; font-size: 13px; font-weight: 500;
          color: #667; transition: all 0.15s; border: none; background: none;
          width: 100%; text-align: left; font-family: inherit; letter-spacing: 0;
          position: relative;
        }
        .nav-item:hover { background: #f5f4f1; color: #0d1b2a; transform: translateX(2px); }
        .nav-item.active {
          background: linear-gradient(135deg, #FFA500, #ff8c00);
          color: #fff; font-weight: 700;
          box-shadow: 0 3px 10px rgba(255,165,0,0.3);
        }
        .nav-item.active svg { color: #fff !important; }
        .nav-item.editing { cursor: grab; padding: 9px 8px; gap: 6px; flex: 1; min-width: 0; overflow-wrap: anywhere; background: #fbfaf8; border: 1px dashed #e4ddd2; animation: wobble 0.4s ease-in-out infinite; }
        .nav-item.dragging { opacity: 0.4; }
        .sec-header.editing { cursor: grab; }
        .sec-header.editing:hover { background: #f5f4f1; }

        .sidebar-overlay { display: none; position: fixed; inset: 0; background: rgba(13,27,42,0.4); z-index: 99; backdrop-filter: blur(2px); }
        .app-shell { height: 100vh; height: 100dvh; max-width: 100vw; overflow-x: hidden; }

        /* A flex item defaults to min-width:auto, so it refuses to shrink below
           its content. A wide table then stretched the whole shell past the
           screen and the window scrolled sideways instead of the table — which
           on a phone meant the last columns could never be reached. */
        .main-content { min-width: 0; }
        .page-content { min-width: 0; max-width: 100%; }

        /* Cap the modal to the *visible* viewport. Plain vh on iOS Safari measures
           the tall viewport behind the toolbars, so the card grew past the screen
           and its top/bottom hid behind the browser chrome with nothing to scroll
           to — the "stuck in the middle, can't scroll up" report. dvh tracks the
           currently visible height, so the card fits and scrolls to its own top. */
        .modal-card { max-height: 92vh; max-height: 92dvh; -webkit-overflow-scrolling: touch; }
        /* Anything that scrolls sideways keeps it to itself */
        .page-content .ui-card { max-width: 100%; }
        .x-scroll-wrap, .rec-scroll { max-width: 100%; overscroll-behavior-x: contain; }
        .sidebar { padding-top: env(safe-area-inset-top); }
        .app-header { padding-left: calc(22px + env(safe-area-inset-left)); padding-right: calc(22px + env(safe-area-inset-right)); }
        @media (max-width: 768px) {
          .sidebar { transform: translateX(-100%); transition: transform 0.28s cubic-bezier(0.4, 0, 0.2, 1); position: fixed !important; z-index: 100; height: 100vh; height: 100dvh; }
          .sidebar.open { transform: translateX(0); }
          .sidebar-overlay.open { display: block; }
          .main-content { margin-left: 0 !important; }
          .app-header { padding-top: calc(13px + env(safe-area-inset-top)); padding-left: calc(14px + env(safe-area-inset-left)); padding-right: calc(14px + env(safe-area-inset-right)); }
          .page-content { padding: 14px 14px calc(16px + env(safe-area-inset-bottom)) !important; }

          /* A 1fr grid track keeps an automatic minimum equal to its content, so
             a card holding a long figure refuses to shrink and stretches the
             page wider than the screen — which turned a sideways swipe into a
             page pan and put the last table columns out of reach. Zeroing that
             minimum lets everything fit. Anything that genuinely needs to stay
             wide and scroll on its own (tables) re-declares it below. */
          .page-content, .page-content * { min-width: 0; }

          /* Multi-column grids that lack their own breakpoint collapse to 2 cols */
          .grid-collapse { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important; }
          /* Shared component spacing tightened for small screens */
          .ui-card { padding: 16px 15px !important; border-radius: 12px !important; }
          .page-header { margin-bottom: 18px !important; }
          .page-header h1 { font-size: 20px !important; }
          .modal-overlay { padding: 10px !important; }
          .modal-head { padding: 15px 16px !important; }
          .modal-body { padding: 16px !important; }
          .modal-card { border-radius: 16px !important; max-height: 94vh !important; max-height: 94dvh !important; }
          /* Nothing inside a modal may force the card wider than the screen */
          .modal-body img, .modal-body video, .modal-body canvas { max-width: 100% !important; height: auto; }
          .modal-body input, .modal-body select, .modal-body textarea { max-width: 100%; }
          .data-table { font-size: 12px !important; min-width: max-content; }
          .data-table th, .data-table td { padding: 8px 9px !important; }
          /* Toasts span the width so they never run off-screen */
          .toast-wrap { left: 12px !important; right: 12px !important; bottom: 12px !important; }
          .toast-wrap > div { min-width: 0 !important; }
        }
        @media (max-width: 480px) {
          /* On phones everything stacks to a single column */
          .grid-collapse { grid-template-columns: 1fr !important; }
          .modal-body { padding: 14px !important; }
          .modal-head { padding: 13px 14px !important; }
          .modal-head h2 { font-size: 16px !important; }
        }
        /* Utilities for narrow screens */
        .x-scroll-wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; }
        @media (max-width: 768px) {
          .x-wrap { flex-wrap: wrap !important; }
          .x-scroll { overflow-x: auto !important; flex-wrap: nowrap !important; max-width: 100%; -webkit-overflow-scrolling: touch; scrollbar-width: none; }
          .x-scroll::-webkit-scrollbar { display: none; }
          .x-scroll > * { flex-shrink: 0 !important; }
        }
        /* 'backwards' (not 'both') so the entry transform is NOT retained after the
           animation — a lingering transform creates a containing block that breaks
           position:fixed for descendants (modals, toasts). */
        .page-content { animation: fadeSlideUp 0.25s ease backwards; }
      `}</style>

      <div className={`sidebar-overlay ${sidebarOpen ? 'open' : ''}`} onClick={() => setSidebarOpen(false)} />

      {/* Sidebar */}
      <div className={`sidebar ${sidebarOpen ? 'open' : ''}`}
        onDragOver={draggingSection ? (e => { e.preventDefault(); setDropAt(gapAt(e)) }) : undefined}
        onDrop={draggingSection ? (e => { e.preventDefault(); moveSection(drag.id, gapAt(e)); endDrag() }) : undefined}
        style={{ width: 234, background: '#fff', borderRight: '1px solid #f0f0f0', display: 'flex', flexDirection: 'column', flexShrink: 0, overflowY: 'auto', position: 'relative', boxShadow: '2px 0 12px rgba(0,0,0,0.04)' }}>

        {/* Logo */}
        <div style={{ padding: '20px 16px 16px', borderBottom: '1px solid #f5f5f5', display: 'flex', justifyContent: 'center' }}>
          <img src="/logo-full.png?v=2" alt="Brick's & Joy" style={{ width: '90%', maxWidth: 190, height: 'auto', objectFit: 'contain' }} />
        </div>

        {/* Nav */}
        <nav style={{ padding: '10px 10px', flex: 1 }}>
          {editMode && renamingPage?.id === TOP_PAGE ? pageNameBox() : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <button className={`nav-item ${page === TOP_PAGE && !editMode ? 'active' : ''}`} onClick={() => navigate(TOP_PAGE)}
            title={editMode ? 'Dashboard always stays at the top' : undefined} style={{ marginBottom: 6, cursor: editMode ? 'default' : 'pointer' }}>
            <LayoutDashboard size={15} color={page === TOP_PAGE && !editMode ? '#fff' : '#aaa'} style={{ flexShrink: 0 }} />
            {labelOf(TOP_PAGE)}
          </button>
          {editMode && pagePencil(TOP_PAGE)}
          </div>
          )}
          {nav.map((group) => (
            <div key={group.id} data-group={group.id}
              style={{ marginBottom: group.section ? 6 : 2, opacity: draggingSection && drag.id === group.id ? 0.4 : 1, boxShadow: draggingSection && dropAt === group.id ? '0 -3px 0 #FFA500' : 'none' }}
              onDragOver={editMode ? (e => { e.preventDefault() }) : undefined}
              onDrop={editMode && drag?.type === 'item' ? (e => { e.preventDefault(); moveItem(drag.id, group.id, null); setDrag(null) }) : undefined}
            >
              {editMode && renaming?.id === group.id ? (
                headingBox()
              ) : (group.section || (editMode && (group.was || draggingSection))) && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 2, marginBottom: 2 }}>
                  <button className={`sec-header ${editMode ? 'editing' : ''}`}
                    draggable={editMode}
                    onClick={editMode && !group.section ? () => startRename(group) : undefined}
                    onDragStart={editMode ? (e => {
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData('text/plain', group.section || '')
                      // A moment later: Chrome drops the drag if the page changes right as it starts
                      setTimeout(() => setDrag({ type: 'section', id: group.id }), 0)
                    }) : undefined}
                    onDragEnd={endDrag}
                    style={{ display: 'flex', alignItems: 'center', flex: 1, minWidth: 0, padding: '6px 8px', background: 'none', border: 'none', cursor: editMode ? 'grab' : 'default', fontFamily: 'inherit', borderRadius: 8, textAlign: 'left' }}>
                    {group.section ? (
                      <span style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0, overflowWrap: 'anywhere', fontSize: 10, fontWeight: 700, color: editMode ? '#FFA500' : '#ccc', textTransform: 'uppercase', letterSpacing: '1px' }}>
                        {editMode && <GripVertical size={11} color="#FFA500" style={{ flexShrink: 0 }} />}
                        {group.section}
                      </span>
                    ) : (
                      <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 600, color: '#999' }}>
                        {draggingSection
                          ? <><GripVertical size={11} color="#999" style={{ flexShrink: 0 }} /> {group.items.map(labelOf).slice(0, 2).join(', ') || 'No heading'}{group.items.length > 2 && '…'}</>
                          : <><Undo2 size={12} color="#999" /> Put back “{group.was}”</>}
                      </span>
                    )}
                  </button>
                  {editMode && group.section && <>
                    <button type="button" title="Rename heading" aria-label={`Rename heading ${group.section}`} onClick={() => startRename(group)}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 6, borderRadius: 7, display: 'flex', flexShrink: 0 }}>
                      <Pencil size={14} color="#378ADD" />
                    </button>
                    <button type="button" title="Remove heading (its pages stay)" aria-label={`Remove heading ${group.section}`} onClick={() => removeHeading(group.id)}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 6, borderRadius: 7, display: 'flex', flexShrink: 0 }}>
                      <Trash2 size={14} color="#e74c3c" />
                    </button>
                  </>}
                </div>
              )}
              {!draggingSection && group.items.map(id => {
                const item = ITEMS[id]
                if (!item) return null
                if (editMode && renamingPage?.id === id) return <div key={id}>{pageNameBox()}</div>
                return (
                  <div key={id} style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                  <button
                    className={`nav-item ${page === id && !editMode ? 'active' : ''} ${editMode ? 'editing' : ''} ${drag?.id === id ? 'dragging' : ''}`}
                    draggable={editMode}
                    onDragStart={editMode ? (e => { setDrag({ type: 'item', id }); e.dataTransfer.effectAllowed = 'move' }) : undefined}
                    onDragEnd={endDrag}
                    onDragOver={editMode && drag?.type === 'item' ? (e => { e.preventDefault() }) : undefined}
                    onDrop={editMode && drag?.type === 'item' ? (e => { e.preventDefault(); e.stopPropagation(); moveItem(drag.id, group.id, id); setDrag(null) }) : undefined}
                    onClick={() => navigate(id)}>
                    {editMode && <GripVertical size={13} color="#d8cdbb" style={{ flexShrink: 0 }} />}
                    {!editMode && <item.icon size={15} color={page === id ? '#fff' : '#aaa'} style={{ flexShrink: 0 }} />}
                    {labelOf(id)}
                    {id === 'orders' && newOrders > 0 && !editMode && (
                      <span title={`${newOrders} new website ${newOrders === 1 ? 'order' : 'orders'} to attend to`} style={{ marginLeft: 'auto', minWidth: 20, height: 20, padding: '0 5px', borderRadius: 99, background: page === id ? '#fff' : '#e74c3c', color: page === id ? '#c0392b' : '#fff', fontSize: 11, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        {newOrders >= 100 ? '99+' : newOrders}
                      </span>
                    )}
                    {id === 'security' && alerts + guesses > 0 && !editMode && (
                      <span style={{ marginLeft: 'auto', minWidth: 18, height: 18, padding: '0 5px', borderRadius: 99, background: '#e74c3c', color: '#fff', fontSize: 10.5, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        {alerts + guesses >= 100 ? '99+' : alerts + guesses}
                      </span>
                    )}
                    {id === 'traffic' && shopProblems > 0 && !editMode && (
                      <span title="Something broke for a visitor on the shop" style={{ marginLeft: 'auto', minWidth: 18, height: 18, padding: '0 5px', borderRadius: 99, background: '#e74c3c', color: '#fff', fontSize: 10.5, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        {shopProblems >= 100 ? '99+' : shopProblems}
                      </span>
                    )}
                  </button>
                  {editMode && pagePencil(id)}
                  {editMode && [
                    // A bin whose heading was removed is no longer offered
                    ['improve', Wrench, '#378ADD', headingOf('improve')], ['waste', Trash2, '#e74c3c', headingOf('waste')],
                    ...(SORT_BINS.includes(group.id) ? [[homeOf(id)?.id, Undo2, '#1D9E75', headingOf(homeOf(id)?.id) || 'its usual place']] : []),
                  ].filter(([to, , , name]) => to && name && to !== group.id).map(([to, Icon, color, name]) => (
                    <button key={to} type="button" title={`Move to ${name}`} aria-label={`Move ${labelOf(id)} to ${name}`} onClick={() => moveItem(id, to, null)}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4, borderRadius: 7, display: 'flex', flexShrink: 0 }}>
                      <Icon size={14} color={color} />
                    </button>
                  ))}
                  </div>
                )
              })}
              {editMode && group.section && !SORT_BINS.includes(group.id) && !group.items.length && !draggingSection && (
                <div style={{ fontSize: 11.5, color: '#bbb', padding: '2px 12px 8px' }}>Drag pages here</div>
              )}
              {SORT_BINS.includes(group.id) && group.section && !group.items.length && !draggingSection && (
                <div style={{ fontSize: 11.5, color: '#bbb', padding: '2px 12px 8px' }}>Nothing here yet</div>
              )}
            </div>
          ))}
          {draggingSection && <div style={{ height: 3, borderRadius: 3, background: dropAt === 'end' ? '#FFA500' : 'transparent' }} />}
          {editMode && !draggingSection && (renaming?.id === NEW_HEADING ? headingBox() : (
            <button type="button" className="nav-item" onClick={() => { dropRename.current = false; setRenaming({ id: NEW_HEADING, name: '' }) }}
              style={{ color: '#FFA500', fontWeight: 700, marginTop: 4 }}>
              <Plus size={15} color="#FFA500" /> Add heading
            </button>
          ))}
        </nav>

        {/* Footer: Sign out + kebab menu */}
        <div style={{ padding: '10px', borderTop: '1px solid #f5f5f5', position: 'relative' }}>
          {editMode ? (
            <>
              <button className="nav-item" onClick={() => { setEditMode(false); setDrag(null); setRenaming(null); setRenamingPage(null) }}
                style={{ color: '#1D9E75', fontWeight: 700 }}>
                <Check size={15} color="#1D9E75" /> Done organizing
              </button>
              <button className="nav-item" onClick={() => { persist(DEFAULT_NAV); persistNames({}) }} style={{ color: '#999', fontSize: 12, paddingLeft: 12 }}>
                Reset to default
              </button>
            </>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button className="nav-item" onClick={() => supabase.auth.signOut()} style={{ color: '#e74c3c', gap: 10, flex: 1 }}>
                <LogOut size={14} color="#e74c3c" /> Sign out
              </button>
              <button onClick={() => setMenuOpen(o => !o)} title="More"
                style={{ background: menuOpen ? '#f5f4f1' : 'none', border: 'none', cursor: 'pointer', padding: '8px', borderRadius: 9, display: 'flex', flexShrink: 0, transition: 'background 0.15s' }}>
                <MoreVertical size={17} color="#888" />
              </button>
            </div>
          )}

          {/* Popover */}
          {menuOpen && !editMode && (
            <>
              <div onClick={() => setMenuOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
              <div style={{ position: 'absolute', right: 10, bottom: 56, zIndex: 41, background: '#fff', borderRadius: 12, border: '1px solid #eee', boxShadow: '0 8px 26px rgba(13,27,42,0.16)', padding: 6, minWidth: 180, animation: 'fadeSlideUp 0.16s ease both' }}>
                <button className="nav-item" onClick={() => { setHelpOpen(true); setMenuOpen(false) }}
                  style={{ color: '#0d1b2a', fontWeight: 600 }}>
                  <LifeBuoy size={15} color="#FFA500" /> How-to guide
                </button>
                <button className="nav-item" onClick={() => { setSettingsOpen(true); setMenuOpen(false) }}
                  style={{ color: '#0d1b2a', fontWeight: 600 }}>
                  <SettingsIcon size={15} color="#FFA500" /> Settings
                </button>
                <button className="nav-item" onClick={() => { setEditMode(true); setMenuOpen(false); setDrag(null) }}
                  style={{ color: '#0d1b2a', fontWeight: 600 }}>
                  <Settings2 size={15} color="#FFA500" /> Reorganize menu
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Main content */}
      <div className="main-content" style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', marginLeft: 0 }}>
        <div className="app-header" style={{
          background: '#fff', borderBottom: '1px solid #f0f0f0', padding: '13px 22px',
          display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0,
          boxShadow: '0 1px 4px rgba(0,0,0,0.04)',
        }}>
          <button onClick={() => setSidebarOpen(true)}
            style={{ display: 'none', background: 'none', border: 'none', cursor: 'pointer', padding: 4, borderRadius: 8 }}
            className="mobile-menu-btn">
            <Menu size={19} color="#0d1b2a" />
          </button>
          <style>{`@media (max-width: 768px) { .mobile-menu-btn { display: flex !important; } }`}</style>
          {currentItem && <currentItem.icon size={16} color="#FFA500" />}
          <span style={{ fontSize: 14, fontWeight: 700, color: '#0d1b2a', letterSpacing: '-0.2px' }}>
            {labelOf(page)}
          </span>
          <OnlineUsers session={session} pageLabel={labelOf(page) || 'Dashboard'} />

          {/* Security alert. Sits in the header rather than only on the sidebar
              item, because the sidebar is hidden on a phone and this is the
              one thing that should reach somebody wherever they are. It shows
              only when there is something to see. */}
          {alerts + guesses > 0 && page !== 'security' && (
            <button onClick={() => { setPage('security'); setSidebarOpen(false) }}
              title={guesses ? 'Someone tried to guess a back office password' : "Something was reported by the website's security policy"}
              style={{
                display: 'flex', alignItems: 'center', gap: 7,
                background: '#FDECEA', border: '1px solid #F7C9C3', color: '#c0392b',
                padding: '6px 12px', borderRadius: 99, cursor: 'pointer',
                fontSize: 12, fontWeight: 700, fontFamily: 'inherit', flexShrink: 0,
              }}>
              <ShieldAlert size={14} />
              <span className="alert-text">
                {guesses ? 'Password guessing' : `${alerts >= 100 ? '99+' : alerts} security ${alerts === 1 ? 'report' : 'reports'}`}
              </span>
            </button>
          )}
          {/* On a narrow screen the count alone is enough — the icon carries the meaning. */}
          <style>{`@media (max-width: 560px) { .alert-text { display: none; } }`}</style>
        </div>
        <StockAlerts />

        <div key={page} className="page-content" style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', padding: '22px 26px' }}>
          {/* One page throwing must not take the back office with it.
              React unmounts the whole tree on an uncaught render error — the
              sidebar included — so without this a single broken page shows as
              a blank screen and looks like everything is down.
              key={page} is on the div above, which remounts the boundary on
              every navigation, so a crash on one page never follows you to
              the next. */}
          <ErrorBoundary name={labelOf(page) || 'This page'}>
            <RenamedPage.Provider value={names[page] ? { from: ITEMS[page].label, to: names[page] } : null}>
              {page ? ITEMS[page]?.render || <Dashboard /> : <Spinner />}
            </RenamedPage.Provider>
          </ErrorBoundary>
        </div>
      </div>

      {helpOpen && <HelpGuide onClose={() => setHelpOpen(false)} />}
      {settingsOpen && <Settings onClose={() => setSettingsOpen(false)} />}
    </div>
  )
}
