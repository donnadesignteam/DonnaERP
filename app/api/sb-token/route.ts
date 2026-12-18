import { NextRequest, NextResponse } from 'next/server'
import { AUTH_COOKIE, authToken } from '@/lib/auth'
import { STAFF_COOKIE, verifiedStaffCode } from '@/lib/staffAuth'
import { mintSupabaseJwt } from '@/lib/sbJwt'
import { registerBuild } from '@/lib/registerBuild'

// บัตรผ่านฐานข้อมูลของเบราว์เซอร์ที่ล็อกอินแล้ว (lib/sbJwt.ts) — lib/supabase.ts มาขอเองแล้วจำไว้จนใกล้หมดอายุ
// proxy.ts กัน /api/* ไว้แล้ว เช็กคุกกี้ซ้ำตรงนี้อีกชั้น (เผื่อวันหลังแก้ matcher ของ proxy แล้วหลุด)
// ยังไม่ตั้ง SUPABASE_JWT_SECRET → { token: null } เบราว์เซอร์ใช้ anon key ตามเดิม
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' }

export async function GET(req: NextRequest) {
  const expected = await authToken()
  if (expected && req.cookies.get(AUTH_COOKIE)?.value !== expected) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE })
  }
  await registerBuild()
  const staff = await verifiedStaffCode(req.cookies.get(STAFF_COOKIE)?.value)
  const t = await mintSupabaseJwt({ staff })
  return NextResponse.json(t ?? { token: null }, { headers: NO_STORE })
}
