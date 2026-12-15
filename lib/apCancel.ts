// ยกเลิกนัดหมาย AP ↔ ออเดอร์ IN (user 11ธ.ค.69)
//   ไม่เอาทั้งงาน → ยกเลิก AP (ถาม IN ที่ผูกอยู่ทีละใบ) · ไม่เอาบางชุด → ยกเลิก IN ใบนั้น · เลื่อนวัน → ล้างวันนัด
//   ยกเลิก IN จนไม่เหลือ → ถามยกเลิก AP · ย้าย AP กลับ → ถามคืน IN ที่ยกเลิกไปพร้อมกัน
// ‼️ ใบที่ยกเลิกพร้อม AP จดไว้ใน appointments.status_history (รายการ status 'ยกเลิก' มีช่อง ins: [{id, prev}])
import { supabase } from '@/lib/supabase'
import { syncWorkStatus } from '@/lib/workStatusSync'
import { oeUpdate } from '@/lib/adminActor'
import { inProduced } from '@/lib/orderTabs'

export type ApIn = { id: string; serial_no: string | null; order_status: string | null; price: number | null; order_number: string | null; customer_name: string | null }
export type ApCancelLog = { status: string; at: string; by: string | null; ins?: { id: string; prev: string }[] }

// เริ่มผลิตแล้ว = สแกนตัดผ้าไปแล้วขึ้นไป (รอดำเนินการ/ว่าง = ยังไม่เริ่ม)
export const inStarted = (s: string | null) => !!s && s !== 'รอดำเนินการ' && s !== 'ยกเลิก'

// IN ที่ยังไม่ยกเลิกของ AP นี้
export async function activeInsOf(apId: string): Promise<ApIn[]> {
  const { data, error } = await supabase.from('order_entries').select('id, serial_no, order_status, price, order_number, customer_name')
    .eq('appointment_id', apId).order('created_at', { ascending: true })
  if (error) throw new Error(error.message)
  return ((data ?? []) as ApIn[]).filter(o => o.order_status !== 'ยกเลิก')
}

// IN ที่ยังผลิตไม่เสร็จ (ยังไม่ถึง "รอติดตั้ง" = ยังไม่ได้ติ๊กงานเสร็จ) — เตือนก่อนกด AP ติดตั้งเสร็จ
export async function unfinishedInsOf(apId: string): Promise<ApIn[]> {
  return (await activeInsOf(apId)).filter(o => !inProduced(o.order_status) && o.order_status !== 'จัดส่งแล้ว')
}

// เปลี่ยนสถานะ IN หลายใบ — ทำแบบเดียวกับแก้สถานะในหมวดออเดอร์ (กระดานงาน + ประวัติสถานะ)
// extra = ช่องที่เปลี่ยนพร้อมกัน (เช่น shipped_at ตอนติดตั้งเสร็จ)
// คืนค่าก่อน/หลังของแต่ละใบ — ไว้ลงกองย้อน ↶ ของหน้านัดหมาย
export type InChange = { id: string; on: string | null; cn: string | null; prev: Record<string, unknown>; next: Record<string, unknown> }
export async function setInStatus(list: { id: string; status: string; order_number: string | null; customer_name: string | null }[], by: string | null, extra: Record<string, unknown> = {}): Promise<InChange[]> {
  const now = new Date().toISOString()
  const out: InChange[] = []
  for (const o of list) {
    const { data: cur } = await supabase.from('order_entries').select('status_history, order_status, shipped_at').eq('id', o.id).maybeSingle()
    const hist = Array.isArray(cur?.status_history) ? cur.status_history : []
    const next = { ...extra, order_status: o.status, status_history: [...hist, { status: o.status, at: now, by }] }
    const { error } = await oeUpdate({ ...next, updated_at: now }).eq('id', o.id)
    if (error) throw new Error(error.message)
    out.push({ id: o.id, on: o.order_number, cn: o.customer_name, next, prev: { order_status: cur?.order_status ?? null, status_history: cur?.status_history ?? null, ...('shipped_at' in extra ? { shipped_at: cur?.shipped_at ?? null } : {}) } })
    if (o.status !== 'รอดำเนินการ') await syncWorkStatus(o.order_number, o.customer_name, o.status, now)
  }
  return out
}

// AP เข้า/ออกกล่องงานเสร็จ (ติดตั้งเสร็จ) → IN ที่ผูกเปลี่ยนตาม (user 11ธ.ค.69)
//   ติดตั้งเสร็จ: IN ที่ผลิตเสร็จ (รอติดตั้ง) → จัดส่งแล้ว แบบเดียวกับปฏิทินเก่า (ติดตั้งแล้ว = จัดส่งแล้ว · หน้าภาพรวม/โบนัสแอดมินนับจากสถานะนี้)
//   ย้ายกลับ: IN ที่จัดส่งแล้ว → รอติดตั้ง · IN ที่ยังผลิตไม่เสร็จไม่แตะ (ติ๊กงานเสร็จทีหลัง → หมวดออเดอร์ตั้งเป็นจัดส่งแล้วให้เอง)
// ‼️ เรียกเฉพาะตอนกล่องเปลี่ยนระหว่าง active ↔ done (ยกเลิก/คืนจากยกเลิก มีขั้นถาม IN ของตัวเอง)
export async function syncInsWithAp(apId: string, installed: boolean, by: string | null): Promise<InChange[]> {
  const list = (await activeInsOf(apId)).filter(o => installed ? inProduced(o.order_status) : o.order_status === 'จัดส่งแล้ว')
  return list.length ? setInStatus(list.map(o => ({ ...o, status: installed ? 'จัดส่งแล้ว' : 'รอติดตั้ง' })), by,
    { shipped_at: installed ? new Date().toISOString() : null }) : []
}
// กล่องของ AP เปลี่ยนจาก/เข้า "งานเสร็จ" ไหม (null = ไม่เกี่ยว เช่น ยกเลิก/คืนจากยกเลิก)
export const apDoneShift = (fromBox: string | null | undefined, toBox: string | null | undefined): boolean | null => {
  const f = fromBox || 'active', t = toBox || 'active'
  if (f === 'active' && t === 'done') return true
  if (f === 'done' && t === 'active') return false
  return null
}

// ใบที่ยกเลิกไปพร้อม AP ครั้งล่าสุด
export const lastCancelledIns = (hist: ApCancelLog[] | null | undefined) =>
  [...(hist ?? [])].reverse().find(h => h.status === 'ยกเลิก')?.ins ?? []
