import React, { useState } from 'react'
import { startView } from '../lib/openPage'
import { FormStyles, Segmented } from '../components/FormKit'
import { BookOpen, Building2 } from 'lucide-react'
import SupplierCatalog from './SupplierCatalog'
import Vendors from './Vendors'

// Vendors & Catalog: what each vendor sells, and the vendors themselves, on one page.
export default function Suppliers() {
  const [tab, setTab] = useState(() => startView('supplier-catalog', 'catalog'))
  const [vendorId, setVendorId] = useState(null)   // whose products the catalog opens on

  const tabs = (
    <div className="fk" style={{ marginBottom: 18 }}>
      <FormStyles />
      <Segmented label="Show" value={tab} onChange={t => { setVendorId(null); setTab(t) }} options={[['catalog', 'Products', BookOpen], ['vendors', 'Vendors', Building2]]} />
    </div>
  )
  return tab === 'vendors'
    ? <Vendors tabs={tabs} onProducts={id => { setVendorId(id); setTab('catalog') }} />
    : <SupplierCatalog tabs={tabs} startWith={vendorId} />
}
