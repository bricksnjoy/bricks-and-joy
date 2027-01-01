import React, { useState, useMemo } from 'react'
import { createPortal } from 'react-dom'
import {
  X, Search, LifeBuoy, ShoppingCart, BookOpen, Truck, Lightbulb,
  Users, Package, Tag, Building2, MessageSquare, Sparkles, CalendarDays,
  FileText, DollarSign, BarChart2, LayoutDashboard, Smartphone, ChevronRight, ArrowLeft, Calculator
} from 'lucide-react'

// ── Guide content ─────────────────────────────────────────────────────────────
// Each guide is a "how-to" card with numbered steps. A step can carry an optional
// `tip` callout. Keep these in plain language — this is the manual for new staff.
const GUIDES = [
  {
    id: 'getting-started',
    icon: LayoutDashboard,
    color: '#0d1b2a',
    title: 'Getting around the app',
    desc: 'The basics — the menu, the dashboard, and finding things.',
    steps: [
      { text: 'The left side menu is how you move between sections. On a phone, tap the ☰ menu icon at the top-left to open it.' },
      { text: 'The Dashboard is your home screen — today’s sales, this month’s total, revenue, profit, active orders, stock levels and recent orders at a glance.' },
      { text: 'Tap the three-dots (⋯) next to "Sign out" at the bottom of the menu for extra options: this How-to guide and "Reorganize menu".' },
      { text: 'Use "Reorganize menu" to drag sections and pages into the order you like. The wrench moves a page to "Need improvement" and the bin moves it to "Waste". The pencil renames a page or a heading. The bin on a heading removes the heading, but its pages stay. "Add heading" at the bottom of the menu makes a new one; then drag pages under it. Press "Done organizing" when finished.', tip: 'Your menu layout is saved to your account, so it stays the same on every device you sign in on.' },
      { text: 'Open this guide any time from the three-dots menu, and use the search box at the top to jump straight to a task.' },
    ],
  },
  {
    id: 'team',
    icon: Users,
    color: '#0d1b2a',
    title: 'Adding staff & managing access',
    desc: 'Sign-ups are invite-only — here’s how the owner adds a team member.',
    steps: [
      { text: 'For security, no one can create their own account. Only an administrator can add staff.', tip: 'The login screen is sign-in only — there is no public sign-up.' },
      { text: 'Open your Supabase dashboard → Authentication → Users → "Add user".' },
      { text: 'Enter the staff member’s email and a temporary password, and tick "Auto confirm user" so they can log in right away.' },
      { text: 'Share that email and password with them — they sign in on the app’s login screen and can change the password later.' },
      { text: 'Add the same person under Message Center → Contacts using the exact same email.', tip: 'Matching the email means orders they create show "by <their name>" instead of the raw email.' },
      { text: 'To remove access, go back to Authentication → Users and delete or ban that user.' },
    ],
  },
  {
    id: 'customers',
    icon: Users,
    color: '#378ADD',
    title: 'Adding & managing customers',
    desc: 'Keep a clean customer list so orders and delivery notes come out right.',
    steps: [
      { text: 'Open Customers & Invoices and press "Add customer".' },
      { text: 'Enter the name and phone number. Add the email and Instagram username if you have them.', tip: 'Type the phone number without 960 — it’s added automatically when sending an SMS.' },
      { text: 'Fill in the Address, and the Landmark right below it (e.g. "near the school"). Leave Landmark blank if you don’t have it.', tip: 'The landmark is added to delivery notes to help the rider find the place.' },
      { text: 'Save. The customer now appears when you create an order and in the delivery notes.' },
      { text: 'To change a customer’s details later, press their name in the list, then Edit.' },
      { text: 'Their invoices are in the same place: press the name to see what they bought, what is paid or still owed, the transfer slip, and to print a receipt.', tip: 'You can also search by invoice number.' },
    ],
  },
  {
    id: 'new-order',
    icon: ShoppingCart,
    color: '#FFA500',
    title: 'Taking a new order',
    desc: 'From picking the customer to saving the order.',
    steps: [
      { text: 'Make sure the customer exists first (see "Adding & managing customers").' },
      { text: 'Go to Orders and press "New order".' },
      { text: 'Choose the customer — this is required, an order can’t be saved without one.' },
      { text: 'Add the product: tap the camera button to scan its barcode, or pick it from the dropdown. The price fills in automatically.', tip: 'Scanning is fastest — point your phone camera at the product’s barcode.' },
      { text: 'If the product is kept in more than one place, choose where you took it from under "Taken from". That location goes down by the same amount.' },
      { text: 'Selling more than one item? Press "Add item" and add the next product.' },
      { text: 'Giving a discount? Pick MVR or % and type the amount, next to the Discount label.' },
      { text: 'Sending it to an island? Under Fulfilment choose "Boat" and fill in the island, boat name, phone number, departure time and boat location.' },
      { text: 'Pick the Channel (where the sale came from — retail, Instagram, etc.) and add any notes.' },
      { text: 'Press "Add order". New orders start as "Order created" and instantly appear in Deliveries and the Message Center.', tip: 'The order date is set to today automatically. To back-date it, open the order with Edit afterwards.' },
    ],
  },
  {
    id: 'manage-orders',
    icon: ShoppingCart,
    color: '#7F77DD',
    title: 'Managing an order (status, payment, returns)',
    desc: 'Everything you can do to an order after it’s created.',
    steps: [
      { text: 'In Orders, switch between the card view (big product photo) and list view using the toggle on the right.' },
      { text: 'Tap the product photo on a card to see the full order details.' },
      { text: 'Change the order’s progress with the status dropdown on the card: Order created → Dispatched → Delivered (or Cancelled).' },
      { text: 'To record a payment, press the "Payment" button, choose Paid / Partial / Unpaid, pick the method, and upload the bank slip if there is one.', tip: 'The payment badge on the card shows the current status — it updates when you save in the Payment box.' },
      { text: 'Use the three-dots (⋮) on a card for: Edit, SMS (text the customer), Refund or return, or Delete.' },
      { text: 'To give money back, press "Refund" on a paid order and tick what you are refunding. "Cancel it" also puts the toys back in stock. "Money back only" leaves the order and stock as they are. The refund is saved in Cost Management by itself.' },
      { text: 'Filter the list with the tabs on top (Created, Dispatched, Delivered, Cancelled, All).' },
    ],
  },
  {
    id: 'deliveries',
    icon: Truck,
    color: '#1D9E75',
    title: 'Assigning deliveries',
    desc: 'Attach a delivery person and date to each order — for your records.',
    steps: [
      { text: 'Open Deliveries. Every order shows as a card with the product photo and customer.' },
      { text: 'Type the delivery staff name in "Delivery staff" and set the "Delivery date". The date defaults to the order’s date until you change it.' },
      { text: 'Press Save on the card to store it. The card border turns orange until you’ve saved.', tip: 'Nothing is saved until you press Save — so you can change your mind before committing.' },
      { text: 'Filter with the tabs on top: Unassigned, Assigned, Delivered or All — the numbers show how many are in each.' },
      { text: 'The "Deliveries by staff" panel shows how many each person has delivered and how many they’re assigned.' },
      { text: 'This tab is record-keeping only — it does not control who you can message. Sending the note is done in the Message Center.' },
    ],
  },
  {
    id: 'message-center',
    icon: MessageSquare,
    color: '#E24B4A',
    title: 'Sending SMS & emails',
    desc: 'Broadcasts, delivery notes, and one-off messages — all in one place.',
    steps: [
      { text: 'Open the Message Center. Pick a channel (SMS or Email) for each action.' },
      { text: 'Broadcast: send all your customers an SMS about a sale or announcement. Write the message and send.', tip: 'Type numbers without 960 anywhere — it’s added automatically when the SMS goes out.' },
      { text: 'Deliveries: pick an order to auto-generate its delivery note, then send it to any staff member. Email gives a long detailed note; SMS uses the short compact format.' },
      { text: 'Stock & Tasks: quickly message the team about low stock or jobs to do.' },
      { text: 'Contacts: add staff, directors and delivery people once — they’re shared everywhere SMS/email is used. Add a phone number to text them.' },
      { text: 'Use "Compose" in Contacts to send anyone an email or SMS about anything — type the address/number directly or tick saved contacts.' },
    ],
  },
  {
    id: 'inventory',
    icon: Package,
    color: '#0F6E56',
    title: 'Managing inventory & stock',
    desc: 'Add products, photos, barcodes, and keep stock counts right.',
    steps: [
      { text: 'Open Inventory and press "Add product". Fill in the name, category, prices and stock count.' },
      { text: 'Upload a product photo so it shows on order and delivery cards.' },
      { text: 'Give it a barcode/SKU so it can be scanned when taking orders or doing stock.' },
      { text: 'Use the tabs to filter: Active, Retired, Low Stock, Cleared Out.', tip: 'A "Stock alert" shows at the top of Orders when items are low or out — tap it to see exactly which.' },
      { text: 'Use "Select" to tick several products at once and retire, delete or print barcodes in bulk.' },
      { text: 'Stock goes down automatically when you sell, and back up when you receive a batch or process a return.' },
    ],
  },
  {
    id: 'categories',
    icon: Tag,
    color: '#FFA500',
    title: 'Organising categories',
    desc: 'Group products so they’re easy to filter and report on.',
    steps: [
      { text: 'Open Website, then the Categories tab, to see all your product groups and how many products are in each.' },
      { text: 'Add a category and give it a colour so it’s easy to spot.' },
      { text: 'Assign products to a category from the product’s details in Inventory.' },
      { text: 'Categories are used across filters and the financial reports, so keep them tidy.' },
    ],
  },
  {
    id: 'suppliers',
    icon: Building2,
    color: '#7F77DD',
    title: 'Setting up suppliers',
    desc: 'Add the companies you buy stock from.',
    steps: [
      { text: 'Open Vendors & Catalog and press "Add vendor".' },
      { text: 'Fill in the company, contact name, phone and any notes correctly.', tip: 'The contact name shows as the main name in the list, with the company underneath.' },
      { text: 'Once added, the vendor appears in the list and when creating batch orders.' },
      { text: 'Choose a vendor to see its products. "Orders & details" shows what you ordered, paid and still owe. With "All vendors" chosen, "Compare vendors" shows them side by side.' },
    ],
  },
  {
    id: 'add-products',
    icon: BookOpen,
    color: '#1D9E75',
    title: 'Importing a supplier’s product catalog',
    desc: 'Bulk-add a supplier’s products from an Excel sheet.',
    steps: [
      { text: 'Add the vendor first (see "Setting up suppliers").' },
      { text: 'In Vendors & Catalog, open Tools, download the import template and fill it in.', tip: 'If a column doesn’t apply to a product, just leave it blank.' },
      { text: 'No picture link? Leave the image column empty — you can add each photo after importing.' },
      { text: 'Select the supplier, then import your filled-in template.' },
      { text: 'The importer marks each row as New, Changed or Duplicate. Press Import to add the new ones and update the changed ones.', tip: 'Re-importing the same sheet won’t create duplicates — unchanged rows are skipped.' },
      { text: 'Use "Price compare" to see the same product across different suppliers and spot the best price.' },
    ],
  },
  {
    id: 'batch-order',
    icon: Truck,
    color: '#378ADD',
    title: 'Ordering stock (batch / purchase orders)',
    desc: 'Buy from a supplier and receive it into inventory.',
    steps: [
      { text: 'In Vendors & Catalog, tick the products you want and create a batch order — or start one directly in Purchase Orders.' },
      { text: 'The batch now shows in Purchase Orders under "Ongoing".' },
      { text: 'After paying the supplier, press "Payment", upload the slip and mark it Paid.' },
      { text: 'Add extra costs (shipping, customs) to the batch so your real cost is accurate.' },
      { text: 'When goods arrive, set the status to "Received" (or "Mark all received").', tip: 'Receiving a batch automatically adds every item to your Inventory — no manual entry.' },
      { text: 'Finished batches move to the "History" tab, and payments are tracked in "Payment History".' },
    ],
  },
  {
    id: 'planning',
    icon: Sparkles,
    color: '#E24B4A',
    title: 'Planning seasonal campaigns',
    desc: 'Get ready for Eid, Ramadan, birthdays and big sale days in advance.',
    steps: [
      { text: 'Open Planning and add a campaign with its occasion date.' },
      { text: 'The app builds a plan — what to stock up on, package ideas, marketing and a checklist.' },
      { text: 'Set how many days before the event you want to start preparing.' },
      { text: 'You’ll get an email reminder when it’s time to begin, and again for the final push.' },
    ],
  },
  {
    id: 'my-tasks',
    icon: CalendarDays,
    color: '#1D9E75',
    title: 'My tasks',
    desc: 'The jobs of your role that come round every day, week and month.',
    steps: [
      { text: 'My tasks opens when you sign in. It lists what is late, what is for today and what is still to come.' },
      { text: 'A daily job, such as packing orders or checking a payment slip, is only there when something is waiting, and it says how many. It goes to Done by itself when nothing is left.' },
      { text: 'Press Open to go to the page where the job is done.' },
      { text: 'Tick a task when it is done. It saves your name and the time, and comes back by itself next time.' },
      { text: 'Press Calendar to see the whole month, with what was done and what was not.' },
      { text: 'The Admin login chooses who holds each role, and who is covering, on the Security page.' },
    ],
  },
  {
    id: 'kpis',
    icon: FileText,
    color: '#0d1b2a',
    title: 'KPI report',
    desc: 'The numbers of each role against their targets.',
    steps: [
      { text: 'Open KPI report and choose a role. It starts on the month before; use the arrows for another month.' },
      { text: 'Good meets the target, Watch is close, and Act now is past the red limit.' },
      { text: 'Add a next step to every red number: what will be done, by whom and by which day.' },
      { text: 'At month end, type the followers, the stock count and the damaged items at the bottom of the page.' },
    ],
  },
  {
    id: 'plan-money',
    icon: FileText,
    color: '#FFA500',
    title: 'Requests, budget and money pots',
    desc: 'Ask before spending, follow the budget, and see what money is meant for.',
    steps: [
      { text: 'Requests: press New request before money is spent. It shows who has to say yes. Nobody approves their own.' },
      { text: 'Budget: the CFO sets a month and the CEO approves it. The page shows planned and real side by side.' },
      { text: 'Money pots: each sale is split into five pots, and each cost comes out of its own. No money moves in the bank.' },
      { text: 'The money check on that page says Go when the stock pot can pay for the next batch.' },
    ],
  },
  {
    id: 'month-closing',
    icon: FileText,
    color: '#1D9E75',
    title: 'Month closing',
    desc: 'Nine steps, then the month is locked.',
    steps: [
      { text: 'Open Month closing by the 5th. Each step shows what your records say about it.' },
      { text: 'Tick the nine steps. The COO ticks the stock value and the CFO ticks the rest.' },
      { text: 'The CFO presses Close. Sales, costs and payments of that month can’t be changed after that.' },
      { text: 'A correction goes in the current month. If the month itself is wrong, the CEO or the Admin login can reopen it.' },
    ],
  },
  {
    id: 'tasks',
    icon: CalendarDays,
    color: '#FFA500',
    title: 'Tasks & calendar',
    desc: 'Keep track of jobs and important dates.',
    steps: [
      { text: 'Open Tasks & Calendar to see the month view.' },
      { text: 'Add a task with a due date and it shows on the calendar.' },
      { text: 'Tick tasks off as you finish them.' },
      { text: 'Use it for restock reminders, follow-ups, deliveries and anything date-based.' },
    ],
  },
  {
    id: 'reports',
    icon: FileText,
    color: '#0d1b2a',
    title: 'Financial reports',
    desc: 'See your profit and download proper documents.',
    steps: [
      { text: 'Open Financial Reports and choose the period at the top.' },
      { text: 'View the Income Statement, Balance Sheet, Cash Flow, GST/Tax and Monthly reports.' },
      { text: 'Download any report as a CSV (opens in Excel / Google Sheets) or Print/PDF where available.' },
      { text: 'Open the Download Documents tab for everything you can save or print. Pick the period, click a document to look at it, then choose PDF, Excel or CSV.', tip: 'PDF to send or print, Excel to sort and work in, CSV for other programs.' },
    ],
  },
  {
    id: 'audit-pack',
    icon: FileText,
    color: '#0d1b2a',
    title: 'Audit Pack',
    desc: 'Year-end financial statements and schedules to hand to your auditor.',
    steps: [
      { text: 'Open Financial Reports (under Accounting), then the Audit Pack tab, and pick the year. The statements are cut off at 31 December, with last year alongside.' },
      { text: 'Work through "Before you send it": reconcile the bank to 31 December, lock the year, give every toy a cost and every cost a kind.' },
      { text: 'Tap "Edit" under "On the cover" once to add the owner\'s name, registration number and TIN. They are saved for everyone.' },
      { text: '"Download PDF" gives the financial statements: cover, approval page to sign, the statement of financial position, comprehensive income, changes in equity, cash flows, and notes.' },
      { text: '"Excel schedules" gives the detail behind every figure: each sale, what customers and suppliers owed at the year end, the stock listing, costs, loans and money in and out.', tip: 'Stock on 31 December is worked back from today\'s count, so count the shelf close to the year end. The auditor\'s own report is written and signed by the auditor — it is not part of the pack.' },
    ],
  },
  {
    id: 'costs',
    icon: DollarSign,
    color: '#E24B4A',
    title: 'Tracking costs & expenses',
    desc: 'Log every business cost — ads, giveaways, samples, operations.',
    steps: [
      { text: 'Open Cost Management and press "Add cost".' },
      { text: 'Enter the amount, pick a category and the date, and a short description.' },
      { text: 'Filter by category or month to see where money is going.' },
      { text: 'The "By category" breakdown shows your biggest spending areas.', tip: 'Refunds from returns are logged here automatically.' },
    ],
  },
  {
    id: 'subscriptions',
    icon: DollarSign,
    title: 'Subscriptions',
    desc: 'The software the shop pays for: logins, prices and when each one runs out.',
    steps: [
      { text: 'Open Subscriptions and press "Add subscription". Write the name, the login email, the price and the start date.', tip: 'Logos for that name are looked up online. Tap the right one, or add your own picture.' },
      { text: 'Choose Monthly, Yearly or a number of months. The expire and renew dates fill in by themselves.', tip: 'If the software renews on a different day than it expires, change the renew date.' },
      { text: 'Cancelled it, but it still works until the period ends? Turn "Renews by itself" off. It shows the day it runs out.' },
      { text: 'To see a password, press "Show" and type your own back office password.', tip: 'It hides again after 30 seconds, and every look is written in the Audit Log.' },
      { text: 'Press "Payments" to add what you paid for each month, year or period, with the invoice they sent. It is saved in Cost Management as a Software cost.', tip: 'Already added it in Cost Management? Use "Connect costs" so it is not counted twice. Or press "Connect subscription" on the cost in Cost Management.' },
      { text: 'Several months paid together? Choose all of them when you add, connect or edit the payment. The money is counted once.' },
    ],
  },
  {
    id: 'dollars',
    icon: DollarSign,
    title: 'Dollar account',
    desc: 'Dollars you bought, what they paid for, and what is left.',
    steps: [
      { text: 'Bought dollars? Open Dollar Account and press "Buy dollars". Enter the dollars, the rate and the date.', tip: 'Do not add it as a cost too. It is still your money.' },
      { text: 'In Reconciliation, match that purchase to the transfer on the bank statement.' },
      { text: 'Paid for something in dollars? Save the cost or supplier payment first, then press "Use dollars" and pick it.' },
      { text: 'Compare "In the account" with your bank app. The Balance Sheet shows the same dollars in MVR.' },
    ],
  },
  {
    id: 'loans',
    icon: DollarSign,
    title: 'Loans',
    desc: 'Money the shop borrowed, what to pay and when.',
    steps: [
      { text: 'Open Loans and press "Add a loan". Write who lent it, how much, and the day the money came.' },
      { text: 'Choose how it is paid back: every month, all at once, or when you can.' },
      { text: 'Each time you pay, press "Record payment" and add the slip.', tip: 'It goes to the oldest month still owing, whatever day you pay. Paying extra lowers the months after it.' },
      { text: 'The lender says you owe nothing more? Open "Show details" and press "Mark as settled".', tip: 'Do not add a loan as a sale, or a repayment as a cost. The reports already count them.' },
    ],
  },
  {
    id: 'sales-report',
    icon: BarChart2,
    color: '#FFA500',
    title: 'Sales Report',
    desc: 'See what sold between any two dates — by day, week or month.',
    steps: [
      { text: 'Open Sales Report (under Inventory). Tap a ready-made range like "This week" or "Last month", or pick your own From and To dates.' },
      { text: 'Choose Show by Day, Week or Month. Each period gets a row with its orders, items, sales, profit and top seller — the best period is marked.' },
      { text: 'Tap a bar on the chart (or a row) to see what sold in that period alone. Tap it again to go back to the whole range.' },
      { text: 'Under "What sold", switch to "By week" (or day / month) to see every product period by period, darker squares selling more. Tap a product to see each sale.' },
      { text: '"Didn\'t sell" lists toys in stock that never sold in the range, and the money they hold at cost.' },
      { text: 'Press Reorder (top right) to send every toy that sold in the chosen dates to Order Analysis, at the quantity sold. There you can change quantities, add more toys, enter freight and customs, and make the batch order.', tip: 'Reorder follows what is on screen: the dates, the category and channel filters, a period picked on the chart, and the search box.' },
      { text: 'Every figure is compared with the period before. Use Excel or Print / PDF to keep or share the report.', tip: 'Only paid or delivered orders count, the same as Financial Reports. Orders still open are shown in a note and can be counted in with one tap.' },
    ],
  },
  {
    id: 'restock-planner',
    icon: Truck,
    color: '#FFA500',
    title: 'Restock Planner',
    desc: 'A routine for every month, how much of each toy to order, and which toys need a push.',
    steps: [
      { text: 'Open Restock Planner (under Inventory). The top card is this month\'s routine: check stock on the 1st, settle the list on the 3rd, convert MVR to dollars on the 10th, pay and place the order on the 12th, book shipping on the 15th, promote slow stock on the 20th.' },
      { text: 'Each step shows what it needs that day. "Convert MVR to dollars" works out how many dollars to buy for suppliers who charge in USD, at the rate you type. "Pay and place the order" lists each supplier with a "Check margins" button (see below) and an "Order directly" button that skips the check.' },
      { text: 'Tap "Mark done" as you finish each step. Late steps turn red. "Edit routine" changes the days, the steps, how often you order (every 1, 2 or 3 months), and the numbers behind the plan. It is saved for everyone.' },
      { text: '"What to order" lists every toy with how much to order. The quantity covers the shelf until the order after this one arrives. You can type your own quantity; "suggested" shows what the plan worked out.' },
      { text: 'The buffer is worked out per toy, not a flat 20%. A toy that sells unevenly gets more, and best sellers (A) are covered more than slower ones (C). "Reorder at" is the level below which a new order can\'t arrive in time. Tap a toy to see its working.' },
      { text: 'Delivery times are learned per supplier: the days from a batch order to the day it is marked received. Until then your default (45 days) is used.' },
      { text: 'When the list is settled, press "Check margins" next to a supplier. Order Analysis opens with a draft holding that supplier\'s toys and the same quantities. Add freight and customs there, check the profit, and create the batch order from it (see "Checking an order\'s margins").', tip: 'The Planner decides what to order and how many; Order Analysis checks whether the order makes money. Once the batch order exists, the Planner counts it as on its way and stops asking for those toys.' },
      { text: '"Promote" lists toys on the shelf that haven\'t sold in 4 months, with what to do: feature or bundle them at 4 months, 20% off at 6, clear them at 9 — never below cost. A toy that sold around this time last year is marked Seasonal instead. Snooze any alert for 30 days.', tip: 'The Dashboard shows the same alert, so slow stock never goes unnoticed.' },
      { text: '"Reinvest profit" shows how far your profit goes: it pays for the order list first, best sellers before slower toys, then says how much is left and about how many new toys that buys. Type another budget to try it.' },
    ],
  },
  {
    id: 'order-analysis',
    icon: Calculator,
    color: '#378ADD',
    title: 'Checking an order\'s margins (Order Analysis)',
    desc: 'Add freight and customs to an order and see the real profit on every toy before you buy.',
    steps: [
      { text: 'Start from the Restock Planner: on order day, press "Check margins" next to a supplier. Order Analysis opens a draft called "Restock <month> · <supplier>" with the Planner\'s toys and quantities already in it.' },
      { text: 'Check each toy\'s unit cost (the supplier\'s price; dollar prices use the draft\'s rate) and its sell price. Change a quantity here if you need to — the draft is now the order.' },
      { text: 'Fill in the extra costs: freight, customs and the bank\'s transaction charge for an overseas supplier, or local delivery. They are shared over every piece, so each toy shows its landed cost.' },
      { text: 'Read the verdict on each toy: Good margin, Below target or Loses money (the target is 40% unless you change it). Raise the sell price, order fewer, or take the toy off.' },
      { text: 'Press "Create batch order". It goes to Batch Orders as pending, and the Restock Planner counts it as on its way.', tip: 'Until the batch is received, a change made here also changes the batch order.' },
      { text: 'You can also start an analysis yourself ("New analysis") to try new toys from a supplier catalog. The "needs reordering" suggestions on this page use the Planner\'s quantities, so both pages always agree.' },
    ],
  },
  {
    id: 'analytics',
    icon: BarChart2,
    color: '#1D9E75',
    title: 'Analytics',
    desc: 'Understand your best sellers and trends.',
    steps: [
      { text: 'Open Analytics for charts on sales, top products and customers.' },
      { text: 'Use it to decide what to restock and what to promote.' },
    ],
  },
  {
    id: 'phone-tips',
    icon: Smartphone,
    color: '#7F77DD',
    title: 'Using it on your phone',
    desc: 'Quick tips for the mobile view.',
    steps: [
      { text: 'Tap ☰ at the top-left to open the menu; tap a page to jump there.' },
      { text: 'Filter tabs that don’t fit can be swiped left/right.' },
      { text: 'Wide tables (like payment history) can be scrolled sideways to see all columns.' },
      { text: 'Order and delivery cards stack the photo on top with the details below for easy tapping.' },
    ],
  },
]

export default function HelpGuide({ onClose }) {
  const [query, setQuery] = useState('')
  const [openId, setOpenId] = useState(null)

  const q = query.trim().toLowerCase()
  const filtered = useMemo(() => {
    if (!q) return GUIDES
    return GUIDES
      .map(g => {
        const titleHit = g.title.toLowerCase().includes(q) || g.desc.toLowerCase().includes(q)
        const steps = g.steps.filter(s => s.text.toLowerCase().includes(q) || (s.tip || '').toLowerCase().includes(q))
        if (titleHit) return g
        if (steps.length) return { ...g, steps }
        return null
      })
      .filter(Boolean)
  }, [q])

  const active = openId ? GUIDES.find(g => g.id === openId) : null

  return createPortal((
    <div className="help-overlay" style={{
      position: 'fixed', inset: 0, background: '#f8f7f4', zIndex: 3000,
      display: 'flex', flexDirection: 'column', fontFamily: "'Poppins', sans-serif",
      animation: 'helpIn 0.25s ease both',
    }}>
      <style>{`
        @keyframes helpIn { from { opacity: 0; transform: scale(0.99); } to { opacity: 1; transform: scale(1); } }
        @keyframes helpRise { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: translateY(0); } }
        .help-step:hover { background: #faf9f6; }
        .help-x:hover { background: #fee !important; color: #c0392b !important; }
        .help-scroll::-webkit-scrollbar { width: 8px; }
        .help-scroll::-webkit-scrollbar-thumb { background: #e0ddd6; border-radius: 99px; }
        .help-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 14px; }
        .help-tile {
          display: flex; align-items: center; gap: 16px; text-align: left;
          background: #fff; border: 1px solid #eee; border-radius: 16px;
          padding: 20px 22px; cursor: pointer; font-family: inherit; width: 100%;
          transition: all 0.16s ease; animation: helpRise 0.35s ease backwards;
        }
        .help-tile:hover { border-color: #d8d4cc; box-shadow: 0 6px 20px rgba(0,0,0,0.07); transform: translateY(-2px); }
        .help-tile .chev { color: #ccc; transition: transform 0.16s ease, color 0.16s ease; }
        .help-tile:hover .chev { color: #FFA500; transform: translateX(3px); }
        .help-back { display: inline-flex; align-items: center; gap: 7px; background: #fff; border: 1px solid #eee; border-radius: 99px; padding: 8px 16px 8px 12px; cursor: pointer; font-family: inherit; font-size: 13px; font-weight: 600; color: #555; transition: all 0.15s; margin-bottom: 20px; }
        .help-back:hover { border-color: #FFA500; color: #FFA500; transform: translateX(-2px); }
        .help-hero { text-align: center; padding: 48px 24px 36px; animation: helpRise 0.4s ease both; }
        .help-body-inner { max-width: 780px; margin: 0 auto; }
        /* Large desktops — wider content, 3 columns possible */
        @media (min-width: 1200px) {
          .help-body-inner { max-width: 1040px; }
          .help-grid { grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 16px; }
          .help-hero h1 { font-size: 36px; }
        }
        /* Tablets / iPads — keep 2 columns, comfortable padding */
        @media (min-width: 601px) and (max-width: 1024px) {
          .help-grid { grid-template-columns: repeat(2, 1fr); }
          .help-hero { padding: 40px 20px 32px; }
        }
        /* Phones — single column, compact */
        @media (max-width: 600px) {
          .help-scroll { padding: 0 12px 50px !important; }
          .help-grid { grid-template-columns: 1fr !important; gap: 10px; }
          .help-hero { padding: 20px 6px 24px !important; }
          .help-hero h1 { font-size: 22px !important; letter-spacing: -0.3px !important; }
          .help-hero p { font-size: 13px !important; margin-bottom: 20px !important; }
          .help-hero-icon { width: 44px !important; height: 44px !important; margin-bottom: 14px !important; }
          .help-tile { padding: 14px 16px !important; gap: 12px !important; }
          .help-tile .chev { display: none; }
          .help-back { font-size: 12px !important; padding: 7px 13px 7px 10px !important; }
          .help-step { padding: 10px 6px !important; }
        }
      `}</style>

      {/* Minimal top bar */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '14px 18px', flexShrink: 0 }}>
        <button onClick={onClose} className="help-x" title="Close" style={{
          background: '#f0ede8', border: 'none', cursor: 'pointer', color: '#666',
          width: 36, height: 36, borderRadius: 10, display: 'flex', alignItems: 'center',
          justifyContent: 'center', transition: 'all 0.15s',
        }}>
          <X size={18} />
        </button>
      </div>

      {/* Body */}
      <div className="help-scroll" style={{ flex: 1, overflowY: 'auto', padding: '0 26px 60px' }}>
        <div className="help-body-inner">

          {/* ── DETAIL VIEW ── */}
          {active ? (
            <div style={{ animation: 'helpRise 0.3s ease both' }}>
              <button className="help-back" onClick={() => { setOpenId(null); document.querySelector('.help-scroll')?.scrollTo({ top: 0 }) }}>
                <ArrowLeft size={15} /> All guides
              </button>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 22 }}>
                <div style={{ background: `${active.color}18`, borderRadius: 14, width: 52, height: 52, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <active.icon size={26} color={active.color} />
                </div>
                <div>
                  <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: '#0d1b2a', letterSpacing: '-0.3px' }}>{active.title}</h2>
                  <p style={{ margin: '3px 0 0', fontSize: 13.5, color: '#999' }}>{active.desc}</p>
                </div>
              </div>
              <div style={{ background: '#fff', border: '1px solid #eee', borderRadius: 16, padding: '14px 18px', boxShadow: '0 1px 4px rgba(0,0,0,0.04)' }}>
                {active.steps.map((s, i) => (
                  <div key={i} className="help-step" style={{ display: 'flex', gap: 13, padding: '12px 10px', borderRadius: 10, transition: 'background 0.15s' }}>
                    <div style={{ flexShrink: 0, width: 26, height: 26, borderRadius: '50%', background: active.color, color: '#fff', fontSize: 13, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{i + 1}</div>
                    <div style={{ paddingTop: 2 }}>
                      <div style={{ fontSize: 14, color: '#2c3a47', lineHeight: 1.55 }}>{s.text}</div>
                      {s.tip && (
                        <div style={{ display: 'flex', gap: 7, alignItems: 'flex-start', marginTop: 8, background: '#FFF8E1', border: '1px solid #FAEEDA', borderRadius: 9, padding: '8px 11px' }}>
                          <Lightbulb size={14} color="#f0a500" style={{ flexShrink: 0, marginTop: 1 }} />
                          <span style={{ fontSize: 12.5, color: '#8a6d1b', lineHeight: 1.5 }}>{s.tip}</span>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <>
              {/* ── HERO: title + search ── */}
              <div className="help-hero">
                <div className="help-hero-icon" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg,#FFA500,#ff8c00)', borderRadius: 18, width: 56, height: 56, marginBottom: 20, boxShadow: '0 6px 18px rgba(255,165,0,0.3)' }}>
                  <LifeBuoy size={28} color="#fff" />
                </div>
                <h1 style={{ margin: '0 0 10px', fontSize: 32, fontWeight: 900, color: '#0d1b2a', letterSpacing: '-0.8px', lineHeight: 1.2 }}>
                  Help &amp; Guidelines
                </h1>
                <p style={{ margin: '0 0 28px', fontSize: 15, color: '#999', fontWeight: 400 }}>
                  Step-by-step guides for everything in the app.
                </p>
                {/* Search */}
                <div style={{ position: 'relative', maxWidth: 520, margin: '0 auto' }}>
                  <Search size={17} color="#aaa" style={{ position: 'absolute', left: 16, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                  <input
                    autoFocus
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                    placeholder="Search for anything…"
                    style={{ width: '100%', padding: '14px 18px 14px 46px', border: '2px solid #e8e5df', borderRadius: 99, fontSize: 14.5, fontFamily: 'inherit', outline: 'none', background: '#fff', boxSizing: 'border-box', boxShadow: '0 2px 12px rgba(0,0,0,0.06)', transition: 'border-color 0.15s' }}
                    onFocus={e => e.target.style.borderColor = '#FFA500'}
                    onBlur={e => e.target.style.borderColor = '#e8e5df'}
                  />
                </div>
              </div>

              {filtered.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '50px 0', color: '#c4c4c4' }}>
                  <Search size={34} color="#dcd8d0" />
                  <div style={{ marginTop: 14, fontWeight: 600, color: '#999' }}>No guide matches "{query}".</div>
                  <div style={{ fontSize: 13, marginTop: 4 }}>Try a simpler word like "order", "product" or "supplier".</div>
                </div>
              ) : (
                <>
                  {/* ── CARD GRID ── */}
                  <div className="help-grid">
                    {filtered.map((g, gi) => (
                      <button key={g.id} className="help-tile"
                        onClick={() => { setOpenId(g.id); document.querySelector('.help-scroll')?.scrollTo({ top: 0 }) }}
                        style={{ animationDelay: `${gi * 40}ms` }}>
                        <div style={{ background: `${g.color}18`, borderRadius: 12, width: 46, height: 46, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                          <g.icon size={22} color={g.color} />
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 14.5, fontWeight: 700, color: '#0d1b2a', letterSpacing: '-0.2px' }}>{g.title}</div>
                          <div style={{ fontSize: 12.5, color: '#999', marginTop: 3, lineHeight: 1.45 }}>{g.desc}</div>
                        </div>
                        <ChevronRight className="chev" size={20} />
                      </button>
                    ))}
                  </div>
                  {!q && (
                    <div style={{ textAlign: 'center', color: '#bbb', fontSize: 12.5, marginTop: 28 }}>
                      Tap a card to see step-by-step instructions.
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  ), document.body)
}
