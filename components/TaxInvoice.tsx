'use client'

import { useState } from 'react'

// ช่อง "ใบกำกับภาษี" ในตารางออเดอร์ (order_entries.tax_invoice ข้อความอิสระ — แอดมินกรอกในฟอร์ม / บอทดึงออเดอร์เติมให้)
// โชว์บรรทัดแรก · ชี้ดูครบ · กด = คัดลอกทั้งหมดไปออกใบกำกับ
export function TaxInvoiceCell({ value }: { value: string | null | undefined }) {
  const [copied, setCopied] = useState(false)
  const t = (value ?? '').trim()
  if (!t) return <span style={{ color: 'var(--ink-4)' }}>—</span>
  const copy = async () => {
    try { await navigator.clipboard.writeText(t); setCopied(true); setTimeout(() => setCopied(false), 1200) } catch { /* ไม่มีสิทธิ์คลิปบอร์ด */ }
  }
  return (
    <div onClick={copy} title={`${t}\n\n(กดเพื่อคัดลอก)`}
      style={{ cursor: 'copy', minWidth: 90, maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
      {copied ? 'คัดลอกแล้ว ✓' : t.split('\n')[0]}
    </div>
  )
}
