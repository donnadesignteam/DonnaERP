import { APP_BUILD } from './appBuild'

// ลงทะเบียนเลขเวอร์ชันของ deploy นี้ลงฐาน — เรียกจากฝั่งเซิร์ฟเวอร์เท่านั้น (/api/version, /api/sb-token)
// ทำเฉพาะเว็บจริง (VERCEL_ENV=production) · localhost ต่อฐานเดียวกัน ห้ามเขียนทับ ไม่งั้นเว็บจริงโดนบล็อกทั้งร้าน
let registered = false
export async function registerBuild(): Promise<void> {
  if (registered || process.env.VERCEL_ENV !== 'production' || APP_BUILD.startsWith('dev-')) return
  try {
    const { mintSupabaseJwt } = await import('./sbJwt')
    const t = await mintSupabaseJwt({ role: 'service_role', ttl: 120 })
    if (!t) return
    const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/app_build?on_conflict=id`, {
      method: 'POST',
      headers: {
        apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        Authorization: `Bearer ${t.token}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify({ id: 1, version: APP_BUILD, updated_at: new Date().toISOString() }),
      cache: 'no-store',
    })
    if (res.ok) registered = true
  } catch { /* ลองใหม่ครั้งหน้าที่มีคนเรียก */ }
}
