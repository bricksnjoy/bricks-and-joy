// The receipt for one invoice, opened in its own window and printed.

import { printHtml } from './printWindow'
import { escObj } from './escapeHtml'
import { PAY } from './invoices'

export function printReceipt(inv, customer) {
  customer = customer || { name: inv.customer_name }
  let items = inv.items
  const discountTotal = items.reduce((s, it) => s + Number(it.discount || 0), 0)
  const payStatus = inv.payment_status
  const payColor = PAY[payStatus]?.color || '#888'
  const logoUrl = window.location.origin + '/logo-full.png?v=2'
  // Anything a shopper could have typed is escaped before it goes into HTML.
  customer = escObj(customer); items = items.map(escObj); inv = escObj(inv)
  printHtml(`
    <html><head><title>Receipt — ${inv.invoice_number || 'Order'}</title>
    <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;600;700;800&display=swap" rel="stylesheet">
    <style>
      * { margin:0; padding:0; box-sizing:border-box; }
      body { font-family:'Poppins',Arial,sans-serif; color:#0d1b2a; padding:36px; max-width:560px; margin:0 auto; }
      .doc-header { display:flex; justify-content:space-between; align-items:flex-start; padding-bottom:20px; border-bottom:3px solid #FFA500; margin-bottom:24px; }
      .brand img { height:50px; width:auto; max-width:200px; object-fit:contain; }
      .brand-tag { font-size:10px; color:#aaa; text-transform:uppercase; letter-spacing:1.2px; margin-top:2px; }
      .doc-type { text-align:right; }
      .doc-type-label { font-size:11px; font-weight:700; color:#FFA500; text-transform:uppercase; letter-spacing:1.5px; }
      .doc-inv { font-size:20px; font-weight:900; color:#0d1b2a; letter-spacing:-0.5px; margin-top:4px; }
      .doc-date { font-size:12px; color:#aaa; margin-top:3px; }
      .info-row { display:flex; gap:32px; margin-bottom:22px; padding-bottom:18px; border-bottom:1px solid #f0f0f0; }
      .info-block .lbl { font-size:10px; color:#bbb; text-transform:uppercase; letter-spacing:0.5px; margin-bottom:4px; font-weight:600; }
      .info-block .val { font-size:14px; font-weight:700; color:#0d1b2a; }
      .info-block .sub { font-size:11px; color:#aaa; margin-top:2px; }
      .items-head { display:flex; justify-content:space-between; font-size:10px; color:#bbb; text-transform:uppercase; letter-spacing:0.6px; font-weight:700; padding:0 0 8px; border-bottom:1px solid #eee; margin-bottom:4px; }
      .item-row { display:flex; justify-content:space-between; align-items:center; padding:11px 0; border-bottom:1px solid #f5f5f5; }
      .item-name { font-size:14px; font-weight:600; color:#0d1b2a; }
      .item-qty { font-size:12px; color:#aaa; margin-top:2px; }
      .item-total { font-size:14px; font-weight:700; color:#0d1b2a; }
      .total-block { display:flex; justify-content:space-between; align-items:center; margin-top:16px; padding:16px 20px; background:#0d1b2a; border-radius:10px; }
      .total-label { font-size:11px; color:rgba(255,255,255,0.5); text-transform:uppercase; letter-spacing:1px; }
      .total-amount { font-size:24px; font-weight:900; color:#FFA500; letter-spacing:-0.8px; }
      .pay-section { margin-top:18px; display:flex; gap:20px; align-items:flex-start; flex-wrap:wrap; padding-top:14px; border-top:1px solid #f0f0f0; }
      .badge { display:inline-flex; padding:4px 14px; border-radius:99px; font-size:11px; font-weight:700; background:${payColor}15; color:${payColor}; border:1px solid ${payColor}40; }
      .pay-detail .lbl { font-size:10px; color:#bbb; text-transform:uppercase; letter-spacing:0.5px; margin-bottom:3px; }
      .pay-detail .val { font-size:13px; font-weight:600; color:#333; }
      .notes { margin-top:14px; background:#fffbf0; border-left:3px solid #FFA500; padding:10px 14px; border-radius:0 8px 8px 0; }
      .notes .lbl { font-size:10px; color:#aaa; text-transform:uppercase; letter-spacing:0.5px; margin-bottom:4px; }
      .notes .val { font-size:12px; color:#555; line-height:1.6; }
      .doc-footer { margin-top:36px; padding-top:14px; border-top:1px solid #f0f0f0; display:flex; justify-content:space-between; align-items:center; }
      .footer-msg { font-size:11px; color:#ccc; font-style:italic; }
      .footer-brand { font-size:11px; font-weight:700; color:#0d1b2a; }
      @media print { body { padding:20px; } }
    </style></head>
    <body>
      <div class="doc-header">
        <div class="brand">
          <img src="${logoUrl}" alt="Brick's &amp; Joy" />
          <div id="bFb" style="display:none;font-size:18px;font-weight:800;color:#0d1b2a">Brick's &amp; Joy</div>
          <div class="brand-tag">Official Receipt</div>
        </div>
        <div class="doc-type">
          <div class="doc-type-label">Receipt</div>
          <div class="doc-inv">${inv.invoice_number || '—'}</div>
          <div class="doc-date">${inv.order_date || '—'}</div>
        </div>
      </div>
      <div class="info-row">
        <div class="info-block">
          <div class="lbl">Customer</div>
          <div class="val">${customer.name}</div>
          ${customer.phone ? `<div class="sub">${customer.phone}</div>` : ''}
        </div>
        ${inv.channel ? `<div class="info-block"><div class="lbl">Channel</div><div class="val">${inv.channel}</div></div>` : ''}
      </div>
      <div class="items-head"><span>Item</span><span>Amount</span></div>
      ${items.map(it => `
      <div class="item-row">
        <div>
          <div class="item-name">${it.product_name}</div>
          <div class="item-qty">${it.qty} unit${it.qty !== 1 ? 's' : ''} × MVR ${Number(it.unit_price || 0).toFixed(2)}</div>
        </div>
        <div class="item-total">MVR ${Number(it.total_price || 0).toFixed(2)}</div>
      </div>`).join('')}
      ${discountTotal > 0 ? `<div class="item-row" style="color:#1D9E75"><span style="font-size:12px">Discount</span><span style="font-weight:700">-MVR ${discountTotal.toFixed(2)}</span></div>` : ''}
      <div class="total-block">
        <div class="total-label">Total Amount</div>
        <div class="total-amount">MVR ${inv.total.toFixed(2)}</div>
      </div>
      <div class="pay-section">
        <span class="badge">${payStatus.toUpperCase()}</span>
        ${inv.payment_method ? `<div class="pay-detail"><div class="lbl">Method</div><div class="val">${inv.payment_method}</div></div>` : ''}
        ${inv.transfer_reference ? `<div class="pay-detail"><div class="lbl">Reference</div><div class="val" style="font-family:monospace">${inv.transfer_reference}</div></div>` : ''}
      </div>
      ${inv.notes ? `<div class="notes"><div class="lbl">Notes</div><div class="val">${inv.notes}</div></div>` : ''}
      <div class="doc-footer">
        <div class="footer-msg">This is a computer generated receipt.</div>
        <div class="footer-brand">Brick's &amp; Joy</div>
      </div>
    </body></html>`, { features: 'width=480,height=640' })
}
