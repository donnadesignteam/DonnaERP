// นัดหมายงานติดตั้ง (ตาราง appointments · เลข AP0001) — คำ/สถานะ/กติกาเปลี่ยนสถานะ ใช้ร่วมกันระหว่างหน้านัดหมายกับหน้าสแกน
// ‼️ แก้ที่นี่ที่เดียว · flowchart: docs/install-flow.html (repo หลัก)
//   งาน   = รอนัดหมาย / วัดหน้างาน / ติดตั้ง
//   สถานะ = รอดำเนินการ / วัดหน้างานเสร็จ / ติดตั้งเสร็จ / เสร็จ50% / รอแก้ (user 10ธ.ค.69 เดิมใช้คำว่า เสร็จ)
//   กล่อง = active (รายการปกติ) / done (งานเสร็จ — ติดตั้งสำเร็จ) / cancelled (ยกเลิก)

export type Appointment = {
  id: string
  serial_no: string | null
  appointment_datetime: string | null
  work_type: string
  status: string
  box: string
  customer_name: string | null
  platform: string | null
  measure_fee: number | null
  payment_status: string
  receipt_no: string | null
  receipt_checked_at: string | null
  receipt_note: string | null
  province: string | null
  install_zone: string | null
  technician: string | null
  address: string | null
  phone: string | null
  location_link: string | null
  notes: string | null
  photos?: { url: string; caption: string }[] | null   // รูปแนบ (sql/appointments_photos_20261210.sql)
  status_history: { status: string; work?: string; at: string; by: string | null }[] | null
  done_at: string | null
  cancelled_at: string | null
  actor_name: string | null
  created_at: string
  updated_at: string
}

export const AP_WORKS = ['รอนัดหมาย', 'วัดหน้างาน', 'ติดตั้ง']
export const AP_STATUSES = ['รอดำเนินการ', 'วัดหน้างานเสร็จ', 'ติดตั้งเสร็จ', 'เสร็จ50%', 'รอแก้']
export const AP_TECHS = ['ช่างร้าน', 'ช่างเหน่ง', 'ช่างบูม', 'ช่างเอ็ม', 'ช่างเบิ่ม']
export const AP_ZONES = ['เชียงราย', 'เชียงใหม่', 'กทม']
export const AP_PAYMENTS = ['ยังไม่ชำระ', 'ชำระแล้ว']
export const AP_PLATFORMS = ['Facebook', 'LineOA', 'Tiktok-Chat', 'Shopee-Chat', 'หน้าร้าน',
  'Lineส่วนตัวยุน', 'Lineส่วนตัวสู้', 'Lineส่วนตัวเฟิร์น', 'Lineส่วนตัวน็อต', 'Shopee', 'Tiktok', 'Lazada']

// สีพื้นป้าย (.dn-pill) — โทนเดียวกับปฏิทินเดิม (lib/installMeta.ts)
export const AP_WORK_BG: Record<string, string> = { 'รอนัดหมาย': '#ECE9E7', 'วัดหน้างาน': '#CFE0EA', 'ติดตั้ง': '#F9E0C3' }
export const AP_STATUS_BG: Record<string, string> = { 'รอดำเนินการ': '#F6EFE4', 'วัดหน้างานเสร็จ': '#E3F3E0', 'ติดตั้งเสร็จ': '#E3F3E0', 'เสร็จ50%': '#E2D5EC', 'รอแก้': '#F0C0B7' }
export const AP_PAY_BG: Record<string, string> = { 'ยังไม่ชำระ': '#F6DFC6', 'ชำระแล้ว': '#E3F3E0' }
export const AP_PAY_INK: Record<string, string> = { 'ยังไม่ชำระ': '#C79A4B', 'ชำระแล้ว': '#6F8F6A' }   // สีตัวหนังสือชุดเดียวกับช่องชำระของหมวดออเดอร์
// จุดสีบนการ์ดปฏิทิน
export const AP_DOT: Record<string, string> = { 'วัดหน้างาน': '#5ac8fa', 'ติดตั้ง': '#C79A4B', 'รอแก้': '#C0564A', 'เสร็จ50%': '#9A7BA0' }
export const apDot = (a: Pick<Appointment, 'work_type' | 'status'>) =>
  a.status === 'รอแก้' || a.status === 'เสร็จ50%' ? AP_DOT[a.status] : AP_DOT[a.work_type] ?? '#8e8e93'

type Patch = Record<string, unknown>
const hist = (a: Pick<Appointment, 'status_history'>, status: string, work: string, by: string | null) =>
  [...(a.status_history ?? []), { status, work, at: new Date().toISOString(), by }]

// ── สแกน QR ของ AP (ช่าง) ──
export type ApScanAction = 'measure_done' | 'measure_fix' | 'measure_half' | 'install_ok' | 'install_fix' | 'install_half'
export function scanPatch(a: Appointment, action: ApScanAction, by: string | null): Patch {
  const now = new Date().toISOString()
  if (action === 'install_ok')
    return { status: 'ติดตั้งเสร็จ', box: 'done', done_at: now, status_history: hist(a, 'ติดตั้งเสร็จ', 'ติดตั้ง', by), updated_at: now }
  // วัดเสร็จ / วัดหรือติดตั้งไม่สำเร็จ → งานกลับเป็นรอนัดหมาย ล้างวันนัด รอแอดมินตั้งงาน+วันใหม่
  const status = action === 'measure_done' ? 'วัดหน้างานเสร็จ' : (action === 'install_fix' || action === 'measure_fix') ? 'รอแก้' : 'เสร็จ50%'
  return { status, work_type: 'รอนัดหมาย', appointment_datetime: null, status_history: hist(a, status, a.work_type, by), updated_at: now }
}
// สแกนได้ไหม — งานรอนัดหมาย (ยังไม่มีงานให้ทำ) / อยู่ในกล่องงานเสร็จ/ยกเลิก = สแกนไม่ได้
export const scanActions = (a: Appointment): ApScanAction[] =>
  a.box !== 'active' ? [] : a.work_type === 'วัดหน้างาน' ? ['measure_done', 'measure_fix', 'measure_half'] : a.work_type === 'ติดตั้ง' ? ['install_ok', 'install_fix', 'install_half'] : []

// ── แอดมินเปลี่ยนงาน/วันนัด ──
// ตั้งงานวัด/ติดตั้งหลังงานก่อนหน้า "เสร็จ" → สถานะกลับเป็นรอดำเนินการ · รอแก้/เสร็จ50% คงป้ายไว้จนสแกนติดตั้งสำเร็จ
export function workPatch(a: Appointment, work: string): Patch {
  const p: Patch = { work_type: work }
  if (work === 'รอนัดหมาย') p.appointment_datetime = null
  else if (a.status === 'ติดตั้งเสร็จ' || a.status === 'วัดหน้างานเสร็จ') p.status = 'รอดำเนินการ'
  return p
}
// ใส่วันนัดตอนงานยังเป็นรอนัดหมาย → เดางานให้ (ยังไม่เคยวัด = วัดหน้างาน · วัดแล้ว/รอแก้/เสร็จ50% = ติดตั้ง) แก้ทีหลังได้
// ล้างวันนัด → งานกลับเป็นรอนัดหมาย
export function datePatch(a: Appointment, iso: string | null): Patch {
  if (!iso) return { appointment_datetime: null, work_type: 'รอนัดหมาย' }
  const p: Patch = { appointment_datetime: iso }
  if (a.work_type === 'รอนัดหมาย') Object.assign(p, workPatch(a, guessWork(a)))
  return p
}
// เดางานตอนใส่วันนัดให้นัดที่รอนัดหมาย: วัดเสร็จแล้ว/ติดตั้งค้าง (สถานะไม่ใช่รอดำเนินการ) = ติดตั้ง
// · รอดำเนินการ = เลื่อนนัดเดิม → งานล่าสุดก่อนล้างวัน (นัดติดตั้งที่ลูกค้าขอเลื่อน ไม่กลายเป็นวัดหน้างาน) · ไม่มีประวัติ = วัดหน้างาน
export function guessWork(a: Partial<Pick<Appointment, 'status' | 'status_history'>>): string {
  const st = a.status || 'รอดำเนินการ'
  if (st === 'วัดหน้างานเสร็จ' || st === 'ติดตั้งเสร็จ') return 'ติดตั้ง'
  // เลื่อนนัด (รอดำเนินการ) / ไม่สำเร็จ (รอแก้ · เสร็จ50%) → ไปทำงานเดิมต่อ: วัดไม่สำเร็จ = นัดวัดใหม่ ไม่ใช่ติดตั้ง
  const last = [...(a.status_history ?? [])].reverse().find(h => h.work && h.work !== 'รอนัดหมาย')
  if (last?.work === 'ติดตั้ง' || last?.work === 'วัดหน้างาน') return last.work
  return st === 'รอดำเนินการ' ? 'วัดหน้างาน' : 'ติดตั้ง'   // ไม่มีประวัติ (ย้ายมาจากปฏิทินเก่า)
}
// แอดมินเลือกสถานะเอง: ติดตั้งเสร็จ = ย้ายเข้ากล่องงานเสร็จ (เหมือนสแกนติดตั้งสำเร็จ → ยอดติดตั้งนับ) · เปลี่ยนออกจากติดตั้งเสร็จ = กลับรายการปกติ
export function statusPatch(a: Pick<Appointment, 'box'>, status: string): Patch {
  const p: Patch = { status }
  if (status === 'ติดตั้งเสร็จ' && (a.box || 'active') === 'active') Object.assign(p, { box: 'done', done_at: new Date().toISOString() })
  else if (status !== 'ติดตั้งเสร็จ' && a.box === 'done') Object.assign(p, { box: 'active', done_at: null })
  return p
}
// เปลี่ยนเป็นรอแก้/เสร็จ50% เอง (= ไปหน้างานแล้วไม่สำเร็จ) → ล้างวันนัด งานกลับรอนัดหมาย เหมือนช่างสแกนไม่สำเร็จ (user 15ธ.ค.69)
//   ทั้งในตาราง/แก้ไขทั้งหมด และทั้งกล่องงานเสร็จ/รายการปกติ · สลับรอแก้↔เสร็จ50% ในนัดแก้ที่ตั้งวันใหม่แล้ว = ไม่ล้าง
const AP_FAIL = ['รอแก้', 'เสร็จ50%']
export const failReset = (a: Pick<Appointment, 'box' | 'status'>, status: string): Patch | null =>
  AP_FAIL.includes(status) && (a.box === 'done' || !AP_FAIL.includes(a.status || '')) ? { work_type: 'รอนัดหมาย', appointment_datetime: null } : null
export const withHistory = (a: Appointment, p: Patch, by: string | null): Patch =>
  ('status' in p || 'work_type' in p)
    ? { ...p, status_history: hist(a, String(p.status ?? a.status), String(p.work_type ?? a.work_type), by) }
    : p
