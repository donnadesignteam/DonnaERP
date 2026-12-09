import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'

// บอทดึง FlowAccount (extension บนคอมร้านที่ล็อกอิน FlowAccount ค้างไว้) — กุญแจ x-sync-key เดียวกับ /api/shopee-sync (proxy.ts)
//   GET  → คำขอที่รออยู่ (flow_requests status=pending ไม่เกิน 30 นาที)
//   POST { id, ok, text?, paid?, error? } → ส่งผล
//     kind=qt      : text = ข้อความใบเสนอราคา (หน้าเว็บเอาไปแปลงต่อด้วย /api/parse-order)
//     kind=receipt : paid = เจอใบเสร็จ/ใบกำกับฯ เลขนี้ใน FlowAccount → ติ๊กค่าวัดหน้างานของนัดหมายเป็น "ชำระแล้ว"
export const dynamic = 'force-dynamic'

export async function GET() {
  const since = new Date(Date.now() - 30 * 60 * 1000).toISOString()
  const { data, error } = await supabase.from('flow_requests').select('id, kind, doc_no, ref_id, created_at')
    .eq('status', 'pending').gte('created_at', since).order('created_at').limit(10)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ requests: data ?? [] })
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as { id?: string; ok?: boolean; text?: string; paid?: boolean; error?: string } | null
  if (!b?.id) return NextResponse.json({ error: 'ไม่มี id' }, { status: 400 })
  const { data: r, error: e1 } = await supabase.from('flow_requests').select('id, kind, doc_no, ref_id, status').eq('id', b.id).maybeSingle()
  if (e1 || !r) return NextResponse.json({ error: e1?.message || 'ไม่พบคำขอ' }, { status: 404 })
  const now = new Date().toISOString()
  const ok = !!b.ok
  await supabase.from('flow_requests').update({
    status: ok ? 'done' : 'error',
    result: ok ? { text: b.text ?? null, paid: b.paid ?? null } : null,
    error: ok ? null : (b.error || 'ดึงไม่สำเร็จ'),
    done_at: now,
  }).eq('id', b.id)
  // ใบเสร็จ: เจอใน FlowAccount → ค่าวัดหน้างานชำระแล้ว (แก้เฉพาะใบที่เลขใบเสร็จยังตรงกับที่ขอเช็ก)
  if (r.kind === 'receipt' && r.ref_id) {
    const patch: Record<string, unknown> = { receipt_checked_at: now, receipt_note: ok ? (b.paid ? 'พบใน FlowAccount' : 'ไม่พบใน FlowAccount') : (b.error || 'เช็กไม่สำเร็จ') }
    if (ok && b.paid) { patch.payment_status = 'ชำระแล้ว'; patch.updated_at = now }
    await supabase.from('appointments').update(patch).eq('id', r.ref_id).eq('receipt_no', r.doc_no)
  }
  return NextResponse.json({ ok: true })
}
