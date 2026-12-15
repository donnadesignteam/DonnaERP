// โฟลเดอร์ลูกค้า (คอม + มือถือ): หมวด "งานติดตั้ง / วัดหน้างาน" = นัดหมาย AP + งานจากปฏิทินเก่า (ตาราง installations) — 11ธ.ค.69
// ‼️ แถวเก่าที่ย้ายเป็น AP แล้ว (appointments.legacy_installation_id) ไม่โชว์ซ้ำ — ใช้ของ AP ที่เป็นข้อมูลปัจจุบัน
import { supabase } from '@/lib/supabase'

type Row = { id: string; serial_no: string | null; appointment_datetime: string | null }

// แปลง AP เป็นหน้าตาเดียวกับแถวงานติดตั้งเก่า (การ์ดในโฟลเดอร์ใช้ชุดช่องเดียวกัน) แล้วรวม เรียงวันนัดใหม่ → เก่า (ไม่มีวันไว้ท้าย)
export async function withAppointments<T extends Row>(name: string, old: T[]): Promise<T[]> {
  const { data, error } = await supabase.from('appointments')
    .select('id, serial_no, appointment_datetime, work_type, status, box, province, address, notes, legacy_installation_id')
    .eq('customer_name', name)
  if (error || !data?.length) return old
  const moved = new Set(data.map(a => a.legacy_installation_id).filter(Boolean).map(String))
  const aps = data.map(a => ({
    id: a.id, serial_no: a.serial_no, appointment_datetime: a.appointment_datetime,
    work_type: a.work_type, province: a.province, work_details: a.address, notes: a.notes, price: null,
    installation_status: a.box === 'cancelled' ? 'ยกเลิก' : a.status,
  }) as unknown as T)
  const t = (r: T) => (r.appointment_datetime ? new Date(r.appointment_datetime).getTime() : -Infinity)
  return [...aps, ...old.filter(r => !moved.has(String(r.id)))].sort((x, y) => (t(y) - t(x)) || 0)
}

// เลขที่บนการ์ด: AP0012 โชว์ตามนั้น · งานเก่าเติม IN
export const folderSerial = (s: string | null | undefined) =>
  !s ? '' : /^AP/.test(String(s)) ? String(s) : `IN${String(s).replace(/^IN/, '')}`
