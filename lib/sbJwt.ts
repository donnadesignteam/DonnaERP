// บัตรผ่านเข้าฐานข้อมูล (JWT) ที่เว็บออกเอง — ใช้แทน anon key หลังล็อกฐาน (sql/secure_1_*.sql → secure_2_*.sql)
// ‼️ ทำไม: anon key ฝังอยู่ในโค้ดหน้าเว็บที่ใครก็โหลดได้ — ถ้าฐานยอมให้ anon อ่าน/เขียน คนนอกจะดึงข้อมูลลูกค้า/พนักงาน
//    หรือแก้ออเดอร์ได้ตรงๆ โดยไม่ต้องล็อกอินเว็บ · ทางแก้: ฐานรับเฉพาะ role "authenticated" ที่เซ็นด้วย JWT secret ของโปรเจกต์
//    และเว็บออกบัตรให้เฉพาะคนที่ล็อกอินแล้ว (/api/sb-token หลัง proxy.ts)
// เปิดใช้ด้วย env SUPABASE_JWT_SECRET (Supabase → Project Settings → JWT Keys → Legacy JWT Secret)
//    ไม่ตั้ง = คืน null → ทุกที่ใช้ anon key ตามเดิม (ไม่มีอะไรเปลี่ยน)
// ใช้ฝั่งเซิร์ฟเวอร์เท่านั้น (secret ไม่มีในเบราว์เซอร์อยู่แล้ว แต่ไม่ควรเอาโค้ดเซ็นบัตรไปไว้หน้าเว็บ)

export const SB_TOKEN_TTL = 12 * 60 * 60   // วินาที — เบราว์เซอร์ขอใบใหม่เองก่อนหมด (lib/supabase.ts)

// sub ต้องเป็น uuid (ฟังก์ชัน auth.uid() ของ Supabase แปลงค่านี้เป็น uuid) — ระบบนี้ไม่ได้แยกบัญชีรายคน ใช้ค่าคงที่ของร้าน
const SHOP_SUB = '00000000-0000-4000-8000-00000000d0a1'

const enc = new TextEncoder()
const b64url = (bytes: Uint8Array) => {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export const sbJwtEnabled = () => !!process.env.SUPABASE_JWT_SECRET

export async function mintSupabaseJwt(opts: {
  role?: 'authenticated' | 'service_role'   // service_role = ข้ามสิทธิ์ตาราง ใช้เฉพาะงานฝั่งเซิร์ฟเวอร์ (เช่น เช็กรหัสตอนล็อกอิน)
  ttl?: number
  staff?: string | null                     // รหัสพนักงานที่ล็อกอิน (ถ้ามี) — แปะไว้ในบัตรเผื่อใช้ตรวจย้อนหลัง
} = {}): Promise<{ token: string; exp: number } | null> {
  const secret = process.env.SUPABASE_JWT_SECRET
  if (!secret) return null
  const now = Math.floor(Date.now() / 1000)
  const exp = now + (opts.ttl ?? SB_TOKEN_TTL)
  const payload: Record<string, unknown> = {
    iss: 'donnaweb', sub: SHOP_SUB, role: opts.role ?? 'authenticated', aud: 'authenticated',
    iat: now - 30,   // เผื่อนาฬิกาเซิร์ฟเวอร์ต่างกันเล็กน้อย
    exp,
  }
  if (opts.staff) payload.staff = opts.staff
  const head = b64url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })))
  const body = b64url(enc.encode(JSON.stringify(payload)))
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${head}.${body}`)))
  return { token: `${head}.${body}.${b64url(sig)}`, exp }
}
