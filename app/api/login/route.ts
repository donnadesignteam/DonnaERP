import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { AUTH_COOKIE, authToken } from '@/lib/auth'
import { STAFF_COOKIE, buildStaffCookie, normalizePass, normalizeStaffCode, staffPassVariants } from '@/lib/staffAuth'
import { mintSupabaseJwt } from '@/lib/sbJwt'

const COOKIE_BASE = {
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: 60 * 60 * 24 * 30, // 30 วัน
}

// ฐานข้อมูลฝั่งเซิร์ฟเวอร์ของหน้านี้ — หลังล็อกฐาน (sql/secure_2_lock_anon.sql) anon อ่านตาราง staff ไม่ได้แล้ว
// จึงใช้บัตร service_role อายุสั้นที่เซ็นเอง (lib/sbJwt.ts) · ยังไม่ตั้ง SUPABASE_JWT_SECRET = anon ตามเดิม
function serverDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) return null
  return createClient(url, key, {
    accessToken: async () => (await mintSupabaseJwt({ role: 'service_role', ttl: 120 }))?.token ?? key,
  })
}
type Db = NonNullable<ReturnType<typeof serverDb>>

// ── กันเดารหัส ── รหัสพนักงาน = รหัส + วันเดือนที่เริ่มงาน (มีแค่ ~366 แบบ) ถ้าไม่จำกัด สคริปต์ไล่เดาได้ในไม่กี่นาที
// ผิดเกินกำหนดภายใน 15 นาที → พักก่อน · นับแยกตามเครื่อง (IP) และตามชื่อผู้ใช้ที่กรอก
// เก็บใน public.login_attempts (sql/secure_1_allow_authenticated.sql) — ยังไม่มีตาราง = ไม่จำกัด (เหมือนเดิม)
const WINDOW_MS = 15 * 60_000
const MAX_FAIL_PER_IP = 20
const MAX_FAIL_PER_USER = 10

async function tooManyFails(db: Db, ipKey: string, userKey: string | null) {
  const since = new Date(Date.now() - WINDOW_MS).toISOString()
  const keys = userKey ? [ipKey, userKey] : [ipKey]
  const { data, error } = await db.from('login_attempts').select('key').in('key', keys).gte('at', since).limit(100)
  if (error || !data) return false
  const n = (k: string) => data.filter(r => r.key === k).length
  return n(ipKey) >= MAX_FAIL_PER_IP || (!!userKey && n(userKey) >= MAX_FAIL_PER_USER)
}
async function recordFail(db: Db, ipKey: string, userKey: string | null) {
  await db.from('login_attempts').insert((userKey ? [ipKey, userKey] : [ipKey]).map(key => ({ key })))
  // ล้างของเก่ากว่า 1 วันไปด้วย ตารางจะได้ไม่โต
  await db.from('login_attempts').delete().lt('at', new Date(Date.now() - 24 * 3600_000).toISOString())
}

// ช่องกรอกมีแค่ "ชื่อผู้ใช้ + รหัสผ่าน" ชุดเดียว ไม่มีให้เลือกโหมด —
// ลองรหัสรวมของร้านก่อน ไม่ใช่ค่อยลองเป็นรหัสพนักงาน (ระบบเดาให้เองว่าใครเป็นใคร)
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const { user, pass } = body as { user?: string; pass?: string }

  const expectedUser = process.env.SITE_USER || 'donna'
  const expectedPass = process.env.SITE_PASS

  const db = serverDb()
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || req.headers.get('x-real-ip') || 'local'
  const ipKey = `ip:${ip}`.slice(0, 80)
  const userKey = String(user || '').trim() ? `user:${normalizeStaffCode(String(user))}`.slice(0, 80) : null
  if (db && expectedPass && await tooManyFails(db, ipKey, userKey)) {
    return NextResponse.json({ ok: false, error: 'ลองรหัสผิดหลายครั้งเกินไป — รอ 15 นาทีแล้วลองใหม่' }, { status: 429 })
  }

  if (expectedPass && user === expectedUser && pass === expectedPass) {
    const token = await authToken()
    const res = NextResponse.json({ ok: true, staff: false })
    res.cookies.set(AUTH_COOKIE, token!, { ...COOKIE_BASE, httpOnly: true })
    // เข้าด้วยรหัสรวมของร้าน = ไม่ผูกกับพนักงานคนไหน → ล้างตัวตนเดิมทิ้ง (กันแดชบอร์ดโชว์ของคนก่อนหน้า)
    res.cookies.set(STAFF_COOKIE, '', { path: '/', maxAge: 0 })
    return res
  }

  const asStaff = await staffLogin(db, String(user || ''), String(pass || ''))
  if (asStaff) return asStaff

  // ยังไม่ตั้ง SITE_PASS = ปิด auth → ปล่อยผ่าน (dev) แต่ต้องลองรหัสพนักงานก่อน จะได้มีตัวตนไว้เปิด /m/me
  if (!expectedPass) return NextResponse.json({ ok: true, staff: false })

  if (db) await recordFail(db, ipKey, userKey)
  return NextResponse.json({ ok: false, error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' }, { status: 401 })
}

// ── ลองอ่านสิ่งที่กรอกเป็น "รหัสพนักงาน (DN015) + วันและเดือนที่เริ่มงาน (313)" ──
// ล็อกอินผ่าน = ได้สิทธิ์เท่าคนที่ใช้รหัสรวมของร้าน + ได้คุกกี้ตัวตนไว้เปิดแดชบอร์ดของตัวเองที่ /m/me
// คืน null = "ไม่ใช่รหัสพนักงาน/รหัสผ่านไม่ตรง" → ให้ผู้เรียกไปตอบข้อความ error รวมเอง
// (ไม่บอกว่ารหัสพนักงานมีจริงไหม แต่ถ้ามีจริงแล้วติดปัญหาอื่นจะบอกเหตุผลตรงๆ ให้แก้ถูกจุด)
async function staffLogin(db: Db | null, rawCode: string, rawPass: string) {
  const code = normalizeStaffCode(rawCode)
  const pass = normalizePass(rawPass)
  const passRaw = String(rawPass || '').trim()
  if (!code || !passRaw) return null

  if (!db) return null
  const { data, error } = await db.from('staff').select('code, nickname, active, start_date, login_pass').eq('code', code).maybeSingle()
  if (error) return NextResponse.json({ ok: false, error: 'เชื่อมต่อฐานข้อมูลไม่ได้' }, { status: 500 })
  if (!data) return null
  if (data.active === false) return NextResponse.json({ ok: false, error: 'รหัสพนักงานนี้ไม่ได้ทำงานแล้ว' }, { status: 401 })
  // กรณีพิเศษ (เช่น เด็กฝึกงาน) — ตั้งรหัสผ่านไว้ในช่อง login_pass ของคนนั้นได้เลย
  // มีค่าเมื่อไหร่ = ใช้ค่านี้แทนกติกาวันเริ่มงาน (ไม่ต้องมี start_date ก็ล็อกอินได้)
  const custom = String((data as { login_pass?: string | null }).login_pass || '').trim()
  if (custom) {
    if (passRaw !== custom && pass !== normalizePass(custom)) return null
    return staffOk(data.code, data.nickname)
  }

  // คนที่ยังไม่มีวันเริ่มงานใน DB คำนวณรหัสผ่านไม่ได้ — บอกตรงๆ ดีกว่าปล่อยให้งงว่าพิมพ์ผิด
  if (!data.start_date) {
    return NextResponse.json({ ok: false, error: 'ยังไม่มีวันเริ่มงานในระบบ แจ้ง HR กรอกที่หน้าพนักงานก่อน' }, { status: 401 })
  }
  if (!staffPassVariants(data.start_date).includes(pass)) return null

  return staffOk(data.code, data.nickname)
}

// ล็อกอินผ่าน — ออกคุกกี้สิทธิ์ (donna_auth) + คุกกี้ตัวตน (donna_staff)
async function staffOk(code: string, nickname: string | null) {
  const token = await authToken()
  const res = NextResponse.json({ ok: true, staff: true, code, nickname })
  if (token) res.cookies.set(AUTH_COOKIE, token, { ...COOKIE_BASE, httpOnly: true })
  res.cookies.set(STAFF_COOKIE, await buildStaffCookie(code, nickname), COOKIE_BASE)
  return res
}
