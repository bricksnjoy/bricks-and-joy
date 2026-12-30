import React from 'react'

// The shop's policy pages. Every one can be rewritten in the back office
// (Website → Content & settings → Policy pages); an empty box there means the
// text below is used. Words in {braces} are filled in from the business
// details saved in the same place, so a phone number or address only has to be
// typed once.
//
// Layout of the text: a line starting "## " is a heading, a line starting
// "- " is a bullet, and a blank line starts a new paragraph.

export const POLICY_PAGES = [
  { key: 'terms',    path: '/terms',             title: 'Terms & Conditions' },
  { key: 'refunds',  path: '/refund-policy',     title: 'Refund, Return & Cancellation Policy' },
  { key: 'delivery', path: '/delivery-policy',   title: 'Delivery Policy' },
  { key: 'privacy',  path: '/privacy-policy',    title: 'Privacy Policy' },
  { key: 'payment',  path: '/payment-security',  title: 'Payment Security' },
  { key: 'about',    path: '/about',             title: 'About & Contact' },
]

export const DEFAULT_BUSINESS = {
  name: "Brick's & Joy",   // registered business name
  reg_no: '',              // business registration number
  address: '',
  phone: '',
  email: '',
  hours: '',
}

export const DEFAULT_POLICIES = {
  terms: `These terms apply to every order placed on this website. By placing an order you agree to them.

## Who we are
This shop is run by {name}{reg_line}. You can reach us using the details on our About & Contact page.

## Prices and payment
- All prices are in Maldivian Rufiyaa (MVR).
- The price you pay is the price shown at checkout when you place your order.
- We accept bank transfer to our BML account (when you order, or upon delivery) and cash on delivery. Card payments (Visa, Mastercard and American Express) will be added soon.
- For bank transfers made when you order, your order is confirmed once we have checked your transfer slip against the amount received.

## Your order
- Every order is reviewed by our team before it is confirmed. We will contact you on the number you gave us.
- We may cancel an order if an item is out of stock, if a price was shown wrongly because of an error, or if we cannot verify the payment. If you have already paid, we refund you in full.
- Product photos are for illustration. Colours and packaging can vary slightly.

## Age and safety
- Please check the age range and safety warnings on each product before buying.
- Many building sets contain small parts and are not suitable for children under 3 years.

## Delivery, returns and refunds
Delivery is covered in our Delivery Policy, and returns, refunds and cancellations in our Refund, Return & Cancellation Policy. Both are part of these terms.

## Our responsibility
We are responsible for delivering the products you ordered in good condition. We are not responsible for misuse of a product, or for delays caused by events outside our control (for example weather affecting boats).

## Changes
We may update these terms from time to time. The terms in force when you place an order apply to that order.

## Law
These terms are governed by the laws of the Republic of Maldives.`,

  refunds: `We want you to be happy with every order. Please read this policy before you buy.

## Cancelling an order
- You can cancel free of charge any time before your order is dispatched. Message us with your order number.
- If you have already paid, we refund the full amount.
- Once an order has been dispatched it can no longer be cancelled, but you may be able to return it (see below).

## Damaged, faulty, wrong or missing items
- Tell us within 48 hours of delivery, with photos of the item and the packaging.
- We will replace the item, or refund it in full if a replacement is not available.
- We cover any delivery cost for these returns.

## Change of mind
- You can return an item within 7 days of delivery if it is unopened, unused and in its original sealed packaging.
- Please contact us first so we can arrange the return. Within the Malé area we can collect it.
- Once we receive the item and check its condition, we refund the price of the item.

## Items we cannot take back
The following cannot be returned or refunded unless they arrived damaged, faulty or wrong:
- Building sets and toys that have been opened, built or used.
- Items without their original packaging.
- Gift wrapping and personalised orders.
- Items sold as "final sale".

## How refunds are paid
- Bank transfer payments are refunded by bank transfer to the account you paid from, within 7 working days of approval.
- Transfer upon delivery payments are refunded by bank transfer to the account you paid from, and cash on delivery orders by bank transfer to an account in your name.
- Card payments (once available) are refunded to the same card. Your bank may take 7–14 days to show it.

## Contact
For any cancellation, return or refund, contact us on {phone} or {email} with your order number.`,

  delivery: `## Where we deliver
- Within the Malé area: Malé and Hulhumalé, to your door.
- Boats: for Villimalé and all other islands, we deliver to your boat in Malé before it leaves, so your order can travel with you or to your island.

## Delivery fees
Delivery is free for both options.

## Delivery times
- Malé area orders are usually delivered within 1–2 working days after your order is confirmed.
- For boat delivery, please give us the boat name, the boat's phone number, the departure time and where the boat is docked. Please order at least one working day before the boat leaves so we can reach it in time.
- We will contact you to arrange a time. Delivery hours: {hours_or_default}.

## Other atolls and islands
We send orders to islands outside the Malé area, including Villimalé, by handing them to the boat you choose. Once your order is handed over to the boat, the boat is responsible for carrying it, and the order counts as delivered. Please make sure the boat details are correct.

## If something goes wrong
- If nobody is available to receive the order, we will contact you to arrange another time.
- If your order arrives damaged, tell us within 48 hours (see our Refund, Return & Cancellation Policy).

## Gift wrapping
You can ask for gift wrapping at checkout. Gift wrapping costs {gift_wrap_fee}.`,

  privacy: `This policy explains what personal information we collect when you shop with us and how we use it.

## What we collect
- Your name, phone number and email address.
- Your delivery address, or your boat details if you choose boat delivery.
- Your order history and any gift wrapping notes.
- The transfer slip you upload when paying by bank transfer.
- If you create an account: your sign-in email and the details you save.
- How you use our website: the pages and toys you open, what you search for, what is in your cart and wishlist, whether you reach checkout, how you found us, and whether you are on a phone, tablet or computer. A random number saved in your browser tells one visitor from another. If you are signed in, this is linked to your account.
- Any problem our website has on your device, so that we can fix it.

## How we use it
- To process, deliver and support your orders.
- To contact you about your order by phone, WhatsApp, SMS or email.
- To send news and offers by email, only if you ticked the box to receive them. You can ask us to stop at any time.
- To keep accounting and tax records we are required to keep.
- To see which toys and pages people like, and to make our website better.

## What is saved in your browser
Our website saves your cart, your wishlist, the toys you looked at, your sign-in and the random number above in your browser. We do not use advertising cookies. You can clear all of this in your browser's settings.

## Who we share it with
We do not sell or rent your information. We only share what is needed with the people who help us run the shop: our delivery team or the boat you choose, our bank for payments, and the companies that host our website and send our emails.

## How we protect it
Your information is stored on secure servers and is only available to our staff through a password-protected back office. Our website uses an encrypted connection (HTTPS). Transfer slips are stored at private, unguessable addresses.

## How long we keep it
We keep order records for as long as the law requires for accounting. Notes about website visits, carts and wishlists that are not linked to an account are deleted after about 13 months. You can ask us to delete your account and marketing details at any time.

## Your choices
You can ask to see, correct or delete the personal information we hold about you by contacting us on {phone} or {email}.`,

  payment: `Your safety when paying matters to us.

## Bank transfer
- Only transfer to our BML account in the name shown at checkout. Always check the account name before you send money.
- Attach your transfer slip at checkout. We check every slip against the amount received before we confirm the order.
- We will never ask you for your internet banking password, PIN or one-time code (OTP), by phone, message or email.

## Transfer upon delivery
Choose this under Bank transfer at checkout to pay when your order arrives. Transfer the full amount to our BML account and show the slip to the delivery team.

## Cash on delivery
Pay the delivery team when your order arrives. Please have the exact amount ready. If you need change, write what you will pay with under Note at checkout so the delivery team can bring it.

## Card payments (coming soon)
When card payments are switched on, Visa, Mastercard and American Express payments will be processed by Bank of Maldives' secure payment page. Your card number is entered on the bank's page, not ours, and we never see or store your card details.

## A secure website
- Our website uses an encrypted HTTPS connection (look for the padlock in your browser).
- Prices and totals are checked by our server when you place your order.
- Uploaded slips are stored at private addresses that cannot be guessed.

## Something looks wrong?
If you receive a message asking for payment that you did not expect, or you are unsure whether a message is from us, contact us directly on {phone} or {email} before paying.`,

  about: `{name} brings toys, building sets and gifts that spark joy to families across the Maldives.

We deliver free within the Malé area and to your boat in Malé for the islands. Every order is checked by our team and packed with care, and we are happy to gift wrap it for you.

Questions about a product or an order? Contact us any time using the details below.`,
}

// Fill in {name}, {phone} and the rest from the saved details.
export function fillPolicy(text, settings = {}) {
  const b = { ...DEFAULT_BUSINESS, ...(settings.business || {}) }
  const fee = Number(settings.gift_wrap_fee) || 0
  const vars = {
    name: b.name || "Brick's & Joy",
    reg_no: b.reg_no || '',
    reg_line: b.reg_no ? ` (registration number ${b.reg_no})` : '',
    address: b.address || '',
    phone: b.phone || (settings.whatsapp ? `+${String(settings.whatsapp).replace(/^\+/, '')}` : 'Instagram or Facebook'),
    email: b.email || 'email',
    hours: b.hours || '',
    hours_or_default: b.hours || 'we will agree a time with you',
    gift_wrap_fee: fee > 0 ? `MVR ${fee}` : 'nothing',
    whatsapp: settings.whatsapp || '',
    instagram: settings.instagram || '',
  }
  return String(text || '').replace(/\{([a-z_]+)\}/g, (m, k) => (k in vars ? vars[k] : m))
}

export const policyText = (key, settings = {}) => {
  const saved = settings.policies && typeof settings.policies[key] === 'string' ? settings.policies[key].trim() : ''
  return fillPolicy(saved || DEFAULT_POLICIES[key] || '', settings)
}

// Plain text to page: "## " headings, "- " bullets, blank-line paragraphs.
// Rendered as React elements, never as HTML, so anything typed is just text.
export function PolicyBody({ text }) {
  const blocks = []
  let list = null
  let para = []
  const flushPara = () => { if (para.length) { blocks.push(<p key={blocks.length}>{para.join(' ')}</p>); para = [] } }
  const flushList = () => { if (list) { blocks.push(<ul key={blocks.length}>{list.map((li, i) => <li key={i}>{li}</li>)}</ul>); list = null } }
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim()
    if (!line) { flushPara(); flushList(); continue }
    if (line.startsWith('## ')) { flushPara(); flushList(); blocks.push(<h2 key={blocks.length}>{line.slice(3)}</h2>); continue }
    if (line.startsWith('- ')) { flushPara(); (list = list || []).push(line.slice(2)); continue }
    flushList(); para.push(line)
  }
  flushPara(); flushList()
  return <>{blocks}</>
}
