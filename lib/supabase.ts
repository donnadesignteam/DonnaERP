import { createClient } from '@supabase/supabase-js'
import { READ_ONLY } from './readOnly'
import { APP_BUILD, OUTDATED_EVENT, OUTDATED_MARK } from './appBuild'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

// ── บัตรผ่านฐานข้อมูล (lib/sbJwt.ts) ──
// เบราว์เซอร์: ขอบัตรจาก /api/sb-token (ต้องล็อกอินเว็บอยู่) จำไว้ในเครื่องจนใกล้หมดอายุ (รีเฟรชหน้าไม่ต้องขอใหม่ = ไม่ช้าลง)
// เซิร์ฟเวอร์: เซ็นเองตรงนี้ · ยังไม่เปิดใช้ (ไม่มี SUPABASE_JWT_SECRET) / ขอไม่สำเร็จ → ใช้ anon key ตามเดิม
type DbToken = { token: string; exp: number }
const DB_TOK_KEY = 'donna_dbtok'
let dbTok: DbToken | null = null
let dbTokPending: Promise<string> | null = null
let dbTokOffUntil = 0   // เซิร์ฟเวอร์ตอบว่ายังไม่เปิดใช้ → ไม่ต้องถามซ้ำ (ถามใหม่ทุก 10 นาที)
let dbTokTimer: ReturnType<typeof setTimeout> | null = null
const nowSec = () => Math.floor(Date.now() / 1000)
const validTok = () => (dbTok && dbTok.exp > nowSec() ? dbTok.token : supabaseAnonKey)

function saveDbTok() {
  try { localStorage.setItem(DB_TOK_KEY, JSON.stringify(dbTok ?? { off: dbTokOffUntil })) } catch { /* โหมดส่วนตัว */ }
}
// ขอใบใหม่ก่อนหมด 10 นาที (ช่องอัปเดตสดไม่ถามบัตรใหม่เอง ต้องส่งให้)
function scheduleDbTok() {
  if (dbTokTimer) clearTimeout(dbTokTimer)
  if (dbTok) dbTokTimer = setTimeout(() => { void browserDbToken(true) }, Math.max(60, dbTok.exp - nowSec() - 600) * 1000)
}

async function fetchDbToken(): Promise<string> {
  try {
    const r = await fetch('/api/sb-token', { cache: 'no-store', credentials: 'same-origin' })
    const j = (await r.json().catch(() => null)) as { token?: string | null; exp?: number } | null
    if (r.ok && j?.token && j.exp) {
      const changed = dbTok?.token !== j.token
      dbTok = { token: j.token, exp: j.exp }
      saveDbTok()
      scheduleDbTok()
      if (changed) void raw.realtime.setAuth(j.token)   // ไม่งั้นช่องอัปเดตสดหลุดตอนใบเก่าหมดอายุ
      return j.token
    }
    if (r.ok) { dbTok = null; dbTokOffUntil = Date.now() + 10 * 60_000; saveDbTok() }
  } catch { /* เน็ตหลุด — ใช้ใบเดิมถ้ายังไม่หมดอายุ */ }
  return validTok()
}

function browserDbToken(force = false): Promise<string> {
  if (!force && dbTok && dbTok.exp - nowSec() > 300) return Promise.resolve(dbTok.token)
  if (!force && dbTokOffUntil > Date.now()) return Promise.resolve(validTok())
  if (!dbTokPending) dbTokPending = fetchDbToken().finally(() => { dbTokPending = null })
  return dbTokPending
}

async function serverDbToken(): Promise<string> {
  const { mintSupabaseJwt } = await import('./sbJwt')
  return (await mintSupabaseJwt())?.token ?? supabaseAnonKey
}

// ออกจากระบบ → ทิ้งบัตรที่จำไว้
export function clearDbToken() {
  dbTok = null
  dbTokOffUntil = 0
  if (dbTokTimer) { clearTimeout(dbTokTimer); dbTokTimer = null }
  try { localStorage.removeItem(DB_TOK_KEY) } catch { /* ไม่มี localStorage */ }
}

if (typeof window !== 'undefined') {
  // ใบที่จำไว้จากรอบก่อน (ยังเหลืออายุ) / สถานะ "ยังไม่เปิดใช้"
  try {
    const j = JSON.parse(localStorage.getItem(DB_TOK_KEY) || 'null') as { token?: string; exp?: number; off?: number } | null
    if (j?.token && j.exp && j.exp - nowSec() > 300) { dbTok = { token: j.token, exp: j.exp }; scheduleDbTok() }
    else if (j?.off && j.off > Date.now()) dbTokOffUntil = j.off
  } catch { /* ค่าเสีย — ขอใหม่ */ }
  // คอมพัก/ปิดจอนาน ตัวตั้งเวลาอาจไม่ทำงาน → กลับมาใช้งาน/เน็ตกลับมา เช็กว่าบัตรใกล้หมดหรือยัง
  const wake = () => {
    if (document.visibilityState === 'visible' && dbTok && dbTok.exp - nowSec() < 900) void browserDbToken(true)
  }
  document.addEventListener('visibilitychange', wake)
  window.addEventListener('online', wake)
}

// บัตรใช้ไม่ได้ (หมดอายุก่อนเวลาเพราะนาฬิกาเครื่องเพี้ยน / เปลี่ยนกุญแจฐาน) → ขอใบใหม่แล้วลองซ้ำครั้งเดียว
const dbFetch: typeof fetch = async (input, init) => {
  const res = await fetch(input, init)
  // ฐานปฏิเสธเพราะหน้านี้เป็นเวอร์ชันเก่า (มี deploy ใหม่ระหว่างเปิดค้าง) → ขึ้นแถบอัปเดตทันที
  if (typeof window !== 'undefined' && res.status >= 400 && res.status < 500 && res.status !== 401) {
    res.clone().text().then(t => { if (t.includes(OUTDATED_MARK)) window.dispatchEvent(new Event(OUTDATED_EVENT)) }).catch(() => {})
  }
  if (res.status !== 401 || typeof window === 'undefined' || !dbTok) return res
  const headers = new Headers(init?.headers)
  const sent = headers.get('Authorization')
  if (!sent || sent === `Bearer ${supabaseAnonKey}`) return res
  const fresh = await browserDbToken(true)
  if (`Bearer ${fresh}` === sent) return res
  headers.set('Authorization', `Bearer ${fresh}`)
  return fetch(input, { ...init, headers })
}

// accessToken เอง = ข้าม auth.getSession() (บน Safari ค้างได้ → ปุ่มบันทึกค้าง) — ดูเหตุผลในเว็บจริง
const raw = createClient(supabaseUrl, supabaseAnonKey, {
  accessToken: async () => (typeof window === 'undefined' ? serverDbToken() : browserDbToken()),
  global: { fetch: dbFetch, headers: { 'x-app-build': APP_BUILD } },
})

// ‼️ โคลนสำหรับลองดีไซน์เท่านั้น (donnaweb-design) — ต่อฐานข้อมูลจริงแบบ "อ่านได้ เขียนไม่ได้"
// insert/update/upsert/delete และการอัป/ลบไฟล์ จะไม่ถูกส่งออกไป คืน error ให้หน้าจอแสดงตามปกติ
// เปิดด้วย NEXT_PUBLIC_READ_ONLY=1 เท่านั้น (lib/readOnly.ts) — เว็บจริงไม่มีค่านี้ = เขียนได้ปกติ
const DENIED = 'โหมดลองดีไซน์: บันทึกข้อมูลถูกปิดไว้ (โคลน donnaweb-design ต่อฐานจริงแบบอ่านอย่างเดียว)'

// ตัวปลอมของ query builder — ต่อ .eq().select() ฯลฯ ได้เรื่อยๆ แล้วจบด้วย { data: null, error }
function deadBuilder(): Record<string, unknown> {
  const result = { data: null, error: { message: DENIED, code: 'READ_ONLY' } }
  const target = {
    then: (resolve: (v: typeof result) => unknown) => Promise.resolve(result).then(resolve),
    catch: () => Promise.resolve(result),
    finally: (fn: () => void) => Promise.resolve(result).finally(fn),
  }
  return new Proxy(target, {
    get(t, prop) {
      if (prop in t) return (t as Record<string | symbol, unknown>)[prop]
      return () => proxied   // .eq/.select/.single/.maybeSingle/... คืนตัวเดิม
    },
  }) as Record<string, unknown>
}
const proxied = deadBuilder()

const WRITE_METHODS = new Set(['insert', 'update', 'upsert', 'delete'])
const STORAGE_WRITES = new Set(['upload', 'update', 'remove', 'move', 'copy', 'createSignedUploadUrl', 'uploadToSignedUrl'])

export const supabase = READ_ONLY
  ? (new Proxy(raw, {
      get(target, prop, receiver) {
        if (prop === 'from') {
          return (table: string) => {
            const qb = target.from(table)
            return new Proxy(qb, {
              get(q, m, r) {
                if (typeof m === 'string' && WRITE_METHODS.has(m)) {
                  return () => { console.warn(`[read-only] ${m} ${table} ถูกปิดไว้`); return proxied }
                }
                return Reflect.get(q, m, r)
              },
            })
          }
        }
        if (prop === 'storage') {
          const st = target.storage
          return new Proxy(st, {
            get(s, m, r) {
              if (m === 'from') {
                return (bucket: string) => new Proxy(s.from(bucket), {
                  get(b, bm, br) {
                    if (typeof bm === 'string' && STORAGE_WRITES.has(bm)) {
                      return async () => ({ data: null, error: { message: DENIED } })
                    }
                    return Reflect.get(b, bm, br)
                  },
                })
              }
              return Reflect.get(s, m, r)
            },
          })
        }
        return Reflect.get(target, prop, receiver)
      },
    }) as typeof raw)
  : raw
