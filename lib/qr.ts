// สร้างรูป QR (data URL) สำหรับใบปริ้น — โหลดไลบรารีเฉพาะตอนปริ้น ไม่ให้หน้าออเดอร์/ปฏิทิน/เคลมต้องโหลดมาตั้งแต่เปิดหน้า
// พลาด (เน็ตหลุดตอนโหลดไลบรารี/สร้างไม่ได้) คืน '' → ใบปริ้นไม่มี QR แต่ยังปริ้นได้ (แบบเดียวกับเดิมที่ .catch(() => ''))
export async function qrDataUrl(text: string): Promise<string> {
  try {
    const QRCode = (await import('qrcode')).default
    return await QRCode.toDataURL(text, { margin: 1, width: 240 })
  } catch {
    return ''
  }
}
