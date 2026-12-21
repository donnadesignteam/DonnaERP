import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { AUTH_COOKIE, authToken } from './lib/auth'
import { STAFF_COOKIE, MANAGER_CODES, isManagerPath, verifiedStaffCode } from './lib/staffAuth'

// ──────────────────────────────────────────────────────────────
// Cookie auth gate สำหรับ DonnaERP (Next.js 16 = proxy.ts ไม่ใช่ middleware.ts)
// กันทุกหน้า + API + /scan → ไม่ผ่าน redirect ไปหน้า /login (custom)
//
// env (Vercel → Settings → Environments → Production):
//   SITE_USER  (ออปชัน, default = "donna")
//   SITE_PASS  (รหัสผ่าน — ถ้าไม่ตั้ง = ปิด auth ปล่อยผ่านหมด เพื่อไม่ให้ dev/misconfig ล็อกตัวเอง)
// ──────────────────────────────────────────────────────────────

export async function proxy(request: NextRequest) {
  const token = await authToken()
  if (!token) return NextResponse.next() // ยังไม่ตั้ง SITE_PASS → ไม่กัน

  const { pathname } = request.nextUrl

  // หน้า/route ที่เข้าได้โดยไม่ต้อง login
  if (pathname === '/login' || pathname === '/api/login' || pathname === '/api/logout') {
    return NextResponse.next()
  }

  // หน้าเช็คสถานะออเดอร์ของลูกค้า (/t/<token>) — ไม่ต้อง login ลายเซ็นในลิงก์กันเดาเอง (lib/trackLink.ts) ดูได้อย่างเดียว
  if (pathname.startsWith('/t/')) return NextResponse.next()

  // บอท LINE (DonnaBot) เรียกตัวแปลงรายการด้วยกุญแจของตัวเอง (header x-bot-key = env BOT_API_KEY ตั้งทั้ง Vercel + Railway)
  // ‼️ เปิดเฉพาะ /api/parse-items + /api/item-lines (จัดรูปแบบรายการ ไม่แตะฐานข้อมูล) — กุญแจนี้เข้าหน้าอื่น/API อื่นไม่ได้ · ไม่ใช้ SITE_PASS จะได้เปลี่ยนรหัสร้านโดยไม่กระทบบอท
  const botKey = process.env.BOT_API_KEY
  if (botKey && botKey.length >= 16 && (pathname === '/api/parse-items' || pathname === '/api/item-lines') && request.headers.get('x-bot-key') === botKey) {
    return NextResponse.next()
  }

  // ตัวเฝ้าบอทเครื่องร้าน (Supabase pg_cron เรียกทุก 10 นาที) — อ่านอย่างเดียว ไม่ต้องใช้กุญแจ
  if (pathname === '/api/bot-watchdog') return NextResponse.next()

  // บอทดึงออเดอร์ Shopee (extension/shopee-sync บนคอมร้าน) — กุญแจ x-sync-key = env SHOPEE_SYNC_KEY · เปิดเฉพาะ /api/shopee-sync + /api/flow-sync (บอทดึง FlowAccount) + /api/bot-alert (แจ้งเตือน Telegram)
  const syncKey = process.env.SHOPEE_SYNC_KEY
  if (syncKey && syncKey.length >= 16 && (pathname === '/api/shopee-sync' || pathname === '/api/flow-sync' || pathname === '/api/bot-alert') && request.headers.get('x-sync-key') === syncKey) {
    return NextResponse.next()
  }

  const cookie = request.cookies.get(AUTH_COOKIE)?.value
  if (cookie === token) {
    // หมวดพนักงาน / วิเคราะห์ข้อมูล — เฉพาะผู้จัดการ (ดู lib/staffAuth.ts) · คนอื่นเด้งกลับหน้าภาพรวม
    if (isManagerPath(pathname)) {
      const code = await verifiedStaffCode(request.cookies.get(STAFF_COOKIE)?.value)
      const ownPage = !!code && pathname === `/staff/${code}`
      if (!ownPage && !(code && MANAGER_CODES.includes(code))) {
        const url = request.nextUrl.clone()
        url.pathname = '/dashboard'
        url.search = ''
        return NextResponse.redirect(url)
      }
    }
    return NextResponse.next()
  }

  // ไม่ผ่าน: API ตอบ 401, หน้าเว็บ redirect ไป /login
  if (pathname.startsWith('/api/')) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  const from = pathname + (request.nextUrl.search || '') // เก็บ query เดิม (เช่น /scan?o=XXX) ไว้ด้วย
  const url = request.nextUrl.clone()
  url.pathname = '/login'
  url.search = ''
  url.searchParams.set('from', from)
  return NextResponse.redirect(url)
}

export const config = {
  // กันทุก path ยกเว้น static ของ Next + ไฟล์ PWA (manifest/logo เบราว์เซอร์โหลดแบบไม่มี cookie)
  // ‼️ ไฟล์รูปใน public (.png/.jpg/.svg ฯลฯ) ต้องยกเว้นด้วย — ตัวย่อรูปของ next/image ดึงรูปแบบไม่มี cookie โดน redirect ไป /login = โลโก้ในแถบเมนูหาย
  // ‼️ manifest.webmanifest ต้องอยู่ในข้อยกเว้น — เดิมตกหล่นทำให้โดน redirect ไป /login
  //    เบราว์เซอร์เลยอ่าน manifest ไม่ได้ (ชื่อ/ไอคอน/start_url ไม่มีผลบน Android)
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|scan-app.webmanifest|sw.js|donna-logo|icon-|.*\.(?:png|jpe?g|svg|webp|gif|ico)$).*)',
  ],
}
