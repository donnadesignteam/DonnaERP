// อัพโหลด/ลบไฟล์รูปแพ็ค — รูปใหม่เก็บบน Cloudflare R2, รูปเก่ายังอยู่ Supabase Storage (ลบได้ทั้งคู่)
// ใช้ร่วมกันหน้า /scan และโฟลเดอร์ลูกค้า (customers)
import { supabase } from '@/lib/supabase'
import { READ_ONLY } from './readOnly'
import { stampLines, drawStamp, type StampOpts } from './photoStamp'

// ย่อรูปก่อนอัพ: จำกัดด้านยาวสุด 1024px + JPEG 70% — รูปมือถือ ~4MB เหลือ ~100-150KB
// ‼️ 5ก.ย.69 ลดจาก 1600px/80% (ได้ ~500KB/รูป กินโควต้า R2 ฟรีเดือนละ ~650MB) — เทียบภาพจริงแล้ว
//    ตัวหนังสือบนใบสั่งงาน/QR ยังคมอ่านออกครบ · รูปเก่าบน R2 ย่อย้อนหลังไปแล้ว (scripts/r2_shrink_all.mjs)
// แปลงไม่ได้ (เช่น HEIC บนบางเบราว์เซอร์) → ใช้ไฟล์เดิม (ไม่มีลายน้ำ)
// ‼️ 22ต.ค.69 ทุกรูปที่ผ่านตรงนี้ได้ลายน้ำ ชื่อ · แผนก + วันเวลา (lib/photoStamp.ts) — stamp=false ปิดได้
export async function compressImage(file: File, maxDim = 1024, quality = 0.7, stamp: StampOpts | false = {}): Promise<File> {
  try {
    const lines = stamp === false ? [] : await stampLines(stamp)
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height))
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale)
    const canvas = document.createElement('canvas')
    canvas.width = w; canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.drawImage(bmp, 0, 0, w, h)
    bmp.close()
    drawStamp(ctx, w, h, lines)
    const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, 'image/jpeg', quality))
    if (!blob) return file
    // ไม่มีลายน้ำ + ย่อแล้วใหญ่กว่าเดิม → ใช้ไฟล์เดิม (มีลายน้ำต้องใช้ไฟล์ใหม่เสมอ)
    if (!lines.length && blob.size >= file.size) return file
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch { return file }
}

// อัพรูปเข้า R2: ขอ presigned URL จาก /api/r2 แล้ว PUT ตรงเข้า R2 — คืน public URL สำหรับเก็บลง packing_photos
// ‼️ โคลนลองดีไซน์: ปิดการอัป/ลบไฟล์บน R2 (ของจริงอยู่ที่ donnaweb)
const RO_MSG = 'โหมดลองดีไซน์: อัปโหลดรูปถูกปิดไว้'

export async function uploadPackingFile(file: File, key: string): Promise<string> {
  if (READ_ONLY) throw new Error(RO_MSG)
  const ct = file.type || 'image/jpeg'
  const res = await fetch('/api/r2', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'sign', key, contentType: ct }),
  })
  const j = await res.json().catch(() => ({}))
  if (!res.ok || !j.uploadUrl) throw new Error(j.error || 'ขอลิงก์อัพโหลดไม่สำเร็จ')
  const put = await fetch(j.uploadUrl, { method: 'PUT', headers: { 'Content-Type': ct }, body: file })
  if (!put.ok) throw new Error(`อัพโหลดเข้า R2 ไม่สำเร็จ (${put.status})`)
  return j.publicUrl as string
}

// ต่อ/เอา URL ออกจาก order_entries.packing_photos — อ่านค่าล่าสุดจากฐานก่อนเสมอ (เครื่องอื่นอาจเพิ่มรูประหว่างนั้น)
// ‼️ อ่านไม่สำเร็จ (เน็ตมือถือสะดุด) ต้องหยุดแล้วโยน error — เดิมถือว่า "ยังไม่มีรูป" แล้วเขียนทับ
//    อัปรูป 1 รูปตอนเน็ตกระตุก = รูปเก่าของออเดอร์หายหมด · ลบรูป 1 รูป = รายการรูปว่างทั้งใบ
// edit คืน null = ไม่มีอะไรต้องเปลี่ยน (ไม่เขียน) · คืนค่า true = บันทึกแล้ว
async function editPackingPhotos(orderId: string, edit: (cur: string[]) => string[] | null): Promise<boolean> {
  const { data, error } = await supabase.from('order_entries').select('packing_photos').eq('id', orderId).single()
  if (error) throw error
  const cur: string[] = Array.isArray(data?.packing_photos) ? data.packing_photos : []
  const next = edit(cur)
  if (!next) return false
  const { error: err } = await supabase.from('order_entries')
    .update({ packing_photos: next, updated_at: new Date().toISOString() }).eq('id', orderId)
  if (err) throw err
  return true
}
export const addPackingPhotoUrl = (orderId: string, url: string) => editPackingPhotos(orderId, cur => [...cur, url])
// คืน false = รูปนี้ไม่ได้อยู่ในใบนี้ (เครื่องอื่นลบไปก่อน / เป็นรูปของใบอื่นที่ค้างบนจอ) → ฝั่งเรียก "ห้ามลบไฟล์"
//    กันลบไฟล์รูปของออเดอร์อื่นทิ้ง (รูปใบนั้นจะกลายเป็นลิงก์เสีย)
export const removePackingPhotoUrl = (orderId: string, url: string) =>
  editPackingPhotos(orderId, cur => (cur.includes(url) ? cur.filter(u => u !== url) : null))

// ลบไฟล์ตามที่มาของ URL: R2 ผ่าน API (handled:true) / รูปเก่า Supabase ลบตรงจาก bucket
// ลบไฟล์ไม่สำเร็จไม่ throw — ให้ฝั่งเรียกเอา URL ออกจากออเดอร์ต่อได้เสมอ
export async function deletePackingFile(url: string) {
  if (READ_ONLY) { console.warn(RO_MSG); return }
  try {
    const res = await fetch('/api/r2', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', url }),
    })
    const j = await res.json().catch(() => ({}))
    if (j.handled) return
  } catch {}
  const path = decodeURIComponent((url.split('/packing-photos/')[1] || '').split('?')[0])
  if (path) { try { await supabase.storage.from('packing-photos').remove([path]) } catch {} }
}
