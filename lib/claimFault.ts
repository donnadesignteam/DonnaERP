import { supabase } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetchAll'

// ช่อง "ผิดโดย" ของงานเคลม — ค่าที่ไม่ใช่ชื่อพนักงาน ต้องรู้จักตรงกันทั้งหน้าเคลมและหมวดพนักงาน
// ‼️ แก้ที่นี่ที่เดียว (เดิมรายชื่อขนส่งเขียนซ้ำ 2 ไฟล์ ทำให้กรองไม่ตรงกัน)

// เคสที่ตรวจแล้วไม่เป็นความผิดของใคร (ของเสียจากโรงงาน ลูกค้าเปลี่ยนใจ ฯลฯ)
// เลือกค่านี้ = ไม่ถูกนับเป็นงานเคลมของพนักงานคนไหน ไม่ขึ้นในหมวดพนักงาน/แอปมือถือ
export const NO_FAULT = 'ไม่ถือว่าเป็นความผิด'

// ช่างที่ใส่ในช่อง "ผิดโดย" ได้ (คนละชุดกับ TECH_OPTIONS ที่เป็นช่างผู้รับผิดชอบงาน)
export const FAULT_BY_TECHS = ['ช่างพี่ฟอง', 'ช่างบัวบาน', 'ช่างกทม']

export const FAULT_COURIERS = ['Flash Express', 'J&T Express', 'Kerry', 'ไปรษณีย์ไทย', 'SPX Express']

// ค่านี้นับเป็น "งานเคลมของคน" ไหม — ว่าง / ขนส่ง / ไม่ถือว่าเป็นความผิด = ไม่นับ
export const isPersonFault = (name?: string | null): boolean => {
  const n = (name ?? '').trim()
  return !!n && n !== NO_FAULT && !FAULT_COURIERS.includes(n)
}

// ช่อง "ผิดโดย" ใส่ได้หลายชื่อ — เก็บในคอลัมน์ข้อความเดิม (claims.fault_by) คั่นด้วย ", " ไม่ต้องแก้ฐานข้อมูล
export const FAULT_SEP = ', '
export const splitFaultBy = (v?: string | null): string[] =>
  (v ?? '').split(',').map(s => s.trim()).filter(Boolean)
export const joinFaultBy = (names: string[]): string =>
  Array.from(new Set(names.map(s => s.trim()).filter(Boolean))).join(FAULT_SEP)

// ชื่อพนักงาน/ช่างในช่อง "ผิดโดย" ของเคสนั้น (ตัดขนส่ง/ไม่ถือว่าผิดออก)
export const faultPeople = (v?: string | null): string[] => splitFaultBy(v).filter(isPersonFault)

// ค่าเคลมหารกี่ส่วน = จำนวนผู้ผิดทั้งหมดในช่อง (รวมบริษัทขนส่งด้วย เพราะเป็นผู้ผิดอีกรายหนึ่ง) อย่างน้อย 1
export const faultShareCount = (v?: string | null): number =>
  Math.max(1, splitFaultBy(v).filter(n => n !== NO_FAULT).length)

// ── งานที่ทำผิดของพนักงานคนหนึ่ง (ใช้ทั้งแอปมือถือ /m/me และหน้าพนักงานบนคอม /staff/[code]) ──
export type ClaimFault = {
  id: string
  claim_date: string | null
  original_order_number: string | null
  customer_username: string | null
  claim_type: string | null
  fault: string | null
  fault_by: string | null            // ผิดโดย — อาจมีหลายชื่อคั่นด้วย ", "
  fix_method: string | null
  fault_review: string | null
  fault_appeal: string | null        // ข้อความอุทธรณ์ที่พนักงานยื่นเอง (ต้องรัน sql/add_claim_fault_appeal.sql)
  fault_appeal_at: string | null
  fault_appeal_photos: string[] | null   // รูปที่แนบมากับอุทธรณ์ (ต้องรัน sql/add_claim_appeal_photos.sql)
  ship_back_cost: number | null      // ค่าส่งกลับ
  ship_return_cost: number | null    // ค่าส่งคืน
  estimated_price: number | null     // ราคาประเมิน (ค่าของที่ต้องทำใหม่)
}

// มูลค่าที่ทำผิดของเคสหนึ่ง = ค่าส่งกลับ + ค่าส่งคืน + ราคาประเมิน (สูตรเดียวกับหน้า /staff/claims ของผู้จัดการ)
export const claimCost = (c: ClaimFault) => (c.ship_back_cost ?? 0) + (c.ship_return_cost ?? 0) + (c.estimated_price ?? 0)
// ผิดร่วมกันหลายคน → ส่วนที่คนนี้ต้องรับ = ค่าเคลม ÷ จำนวนผู้ผิด (สูตรเดียวกับ /staff/claims)
export const claimShare = (c: ClaimFault) => claimCost(c) / faultShareCount(c.fault_by)

// สถานะผลตรวจสอบเคสที่ถูกลงชื่อว่า "ผิดโดย" คนนี้ — พนักงานเห็นอย่างเดียว เปลี่ยนได้เฉพาะบัญชีร้าน (/staff/claims)
export const CLAIM_PENDING = 'รอตรวจสอบ'
export const CLAIM_REVIEW_COLOR: Record<string, string> = {
  [CLAIM_PENDING]: '#C79A4B',
  'ตรวจสอบแล้วไม่พบความผิด': 'var(--green)',
  'ตรวจสอบแล้วผิดจริง': 'var(--red)',
}

// เคสเคลมที่ช่อง "ผิดโดย" เป็นชื่อของคนนี้ (ชื่อในช่องนั้นเก็บเป็น ชื่อเล่น หรือ ชื่อจริง — เทียบทั้งสองแบบ)
export async function fetchMyFaultClaims(names: string[]): Promise<ClaimFault[]> {
  if (!names.length) return []
  const COLS = 'id, claim_date, original_order_number, customer_username, claim_type, fault, fault_by, fix_method, ship_back_cost, ship_return_cost, estimated_price'
  // ช่องผิดโดยอาจเป็น "ชื่อ1, ชื่อ2" → ดึงแถวที่มีชื่อนี้อยู่ในข้อความ แล้วกรองให้ตรงชื่อเป๊ะอีกชั้น
  const byName = names.map(n => `fault_by.ilike."*${n.replace(/["*,()]/g, '')}*"`).join(',')
  // ยังไม่ได้รัน sql/add_claim_appeal_photos.sql / add_claim_fault_appeal.sql / add_claim_fault_review.sql → ถอยไปดึงแบบไม่มีคอลัมน์ใหม่ จะได้เห็นเคสก่อน
  let r = await fetchAllRows<ClaimFault>(() => supabase.from('claims').select(`${COLS}, fault_review, fault_appeal, fault_appeal_at, fault_appeal_photos`).or(byName).order('id', { ascending: true }))
  if (r.error) r = await fetchAllRows<ClaimFault>(() => supabase.from('claims').select(`${COLS}, fault_review, fault_appeal, fault_appeal_at`).or(byName).order('id', { ascending: true }))
  if (r.error) r = await fetchAllRows<ClaimFault>(() => supabase.from('claims').select(`${COLS}, fault_review`).or(byName).order('id', { ascending: true }))
  if (r.error) r = await fetchAllRows<ClaimFault>(() => supabase.from('claims').select(COLS).or(byName).order('id', { ascending: true }))
  if (r.error) return []
  return [...((r.data as ClaimFault[]) ?? [])].filter(c => splitFaultBy(c.fault_by).some(n => names.includes(n))).sort((a, b) => (b.claim_date ?? '').localeCompare(a.claim_date ?? ''))
}
