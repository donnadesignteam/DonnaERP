// เลขเวอร์ชันของโค้ดชุดนี้ (ฝังตอน build — next.config.ts) · บนเว็บจริง = commit ที่ deploy
// ทุกคำสั่งที่ส่งเข้าฐานแนบเลขนี้ไปด้วย (lib/supabase.ts header x-app-build)
// ฐานเทียบกับเลขของ deploy ล่าสุด (ตาราง app_build) — ไม่ตรง = หน้าเว็บเก่าที่เปิดค้าง → บันทึกไม่ได้
// (sql/app_build_guard_20261218.sql · user 18ธ.ค.69: อัปเดตทุกครั้ง ทุกคนต้องใช้เวอร์ชันใหม่เท่านั้น)
export const APP_BUILD = process.env.NEXT_PUBLIC_APP_BUILD || 'dev-unknown'

// ข้อความ/รหัสที่ฐานตอบเมื่อปฏิเสธหน้าเว็บเก่า
export const OUTDATED_MARK = 'APP_OUTDATED'
export const OUTDATED_EVENT = 'donna:outdated'
