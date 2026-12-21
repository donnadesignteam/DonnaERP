import { NextRequest, NextResponse } from 'next/server'
import * as XLSX from 'xlsx'
import { supabase } from '@/lib/supabase'
import { sendBotTelegram, BOT_SILENT_MIN } from '@/lib/botTelegram'
import { syncWorkStatus } from '@/lib/workStatusSync'
import { markPOReceivedForOrders } from '@/lib/outsourceSync'

// บอทดึงออเดอร์ Shopee อัตโนมัติ (extension/shopee-sync บนคอมร้านที่เปิด Seller Center ค้างไว้)
// ส่งออเดอร์ที่อ่านได้จากหน้า Seller Center มาที่นี่ → ทำแบบเดียวกับนำเข้า excel ในหมวดออเดอร์ (OrderWorkspace savePasteRows)
//   ใหม่ + สถานะต้องจัดส่ง/จัดส่งแล้ว/สำเร็จ → เพิ่ม (สำเร็จ = บันทึกเป็นจัดส่งแล้ว)
//   มีแล้ว + Drop-off → ติ๊ก drop-off · มีแล้ว + สำเร็จ → ติ๊กจัดส่งแล้ว · มีแล้ว + ยกเลิก → ย้ายเข้าหมวดยกเลิก
// body.xlsx (base64) = ไฟล์รายงาน "คำสั่งซื้อทั้งหมด" ที่บอทโหลดวันละครั้ง → อ่านคอลัมน์แบบเดียวกับ OrderWorkspace XLSX_COL_MAP
//   + แก้วันชำระ (entry_date) ของใบที่มีแล้วให้ตรงไฟล์ (รอบ 15 นาทีใส่วันที่บอทเจอไว้ก่อน)
// กุญแจ: header x-sync-key = env SHOPEE_SYNC_KEY (≥16 ตัว, proxy.ts เปิดให้เฉพาะ route นี้) · body.dry = ดูผลเฉยๆ ไม่บันทึก
export const dynamic = 'force-dynamic'

type InRow = {
  orderNumber: string; customerName?: string; paymentDate?: string; deadline?: string
  price?: number; courier?: string; orderStatus?: string; isDropoff?: boolean; shippedDate?: string
  noInsert?: boolean   // ใบเก่าจากแท็บจัดส่งแล้ว/สำเร็จ (TikTok) — อัปเดตสถานะได้ แต่ไม่สร้างใหม่
  cancelBy?: 'buyer' | 'system' | ''   // ใครยกเลิก (อ่านจากหน้ารายการ) → ใช้เขียนข้อความแจ้งเข้า LINE
  taxInvoice?: string   // ใบกำกับภาษีที่ลูกค้าขอ (ชื่อ/เลขผู้เสียภาษี/สาขา/ที่อยู่/เบอร์ หลายบรรทัด) → order_entries.tax_invoice
}
// ใบที่บอทเพิ่งย้ายเป็นยกเลิก → extension เอาไปตอบกลับโพสต์ออเดอร์ในกลุ่ม LINE
type CancelNote = { no: string; platform: string; name: string; date: string | null; by: string }
const PLATFORMS = ['Shopee', 'Tiktok', 'Lazada'] as const
type Existing = { id: string; order_number: string; entry_date: string | null; order_status: string | null; is_dropoff: boolean | null; shipped_at: string | null; customer_name: string | null; tax_invoice: string | null; status_history: { status: string; at: string; by: string | null }[] | null }

const isDelivered = (s: string) => s.includes('สำเร็จ') || s.includes('ได้รับสินค้าแล้ว')
const isSaveable = (s: string) => !!s && (s.includes('ต้องจัดส่ง') || s.includes('จัดส่งแล้ว') || isDelivered(s))

// ชุดเดียวกับ OrderWorkspace (normalizeCourier / calcShipping) — แก้ที่นั่นให้แก้ที่นี่ด้วย
function normalizeCourier(s: string): string {
  const t = s.trim()
  if (t.startsWith('Standard Delivery') && t.includes('Flash Express Bulky')) return 'Flash Express Bulky'
  if (t.startsWith('Standard Delivery') && t.includes('Flash')) return 'Flash Express'
  if (t.startsWith('Standard Delivery')) return 'SPX Express'
  return t
}
// ช่องขนส่งที่เก็บลงฐาน = ชื่อเต็มแบบไฟล์ excel ของ Shopee (ออเดอร์ที่แอดมินนำเข้าเก็บแบบนี้เกือบทั้งหมด)
// การ์ดหน้ารายการให้ชื่อย่อ → แปลงกลับเป็นชื่อเต็ม · ชื่อที่ไม่รู้จักเก็บตามเดิม
const FULL_COURIER: Record<string, string> = {
  'SPX Express': 'Standard Delivery - ส่งธรรมดาในประเทศ-SPX Express',
  'Flash Express': 'Standard Delivery - ส่งธรรมดาในประเทศ-Flash Express',
  'Flash Express Bulky': 'Standard Delivery Bulky - ส่งสินค้าขนาดใหญ่-Flash Express Bulky',
}
function fullCourier(s: string): string {
  const t = s.trim()
  if (t.startsWith('Standard Delivery')) return t
  return FULL_COURIER[t] ?? t
}
function calcShipping(deadline: string, courier: string): string {
  if (!deadline || !courier) return '-'
  const d = new Date(deadline)
  d.setDate(d.getDate() - (courier.includes('Flash') ? 2 : 1))
  let time = '13:00:00'
  if (courier.includes('SPX Express') || courier === 'J&T Express' || courier === 'LEX TH') time = '15:00:00'
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()},${time}`
}
const ymd = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null)

// วันที่ในไฟล์ Shopee: "2026-12-06 23:30" หรือ "06/12/2026 23:30" (เวลาไทย) → { date: YYYY-MM-DD, iso }
function thaiDate(v: string): { date: string; iso: string } | null {
  const t = (v || '').trim()
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/)
  let y: string, mo: string, d: string, hh: string | undefined, mi: string | undefined
  if (m) [, y, mo, d, hh, mi] = m
  else {
    m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s+(\d{1,2}):(\d{2}))?/)
    if (!m) return null
    ;[, d, mo, y, hh, mi] = m
  }
  const date = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`
  return { date, iso: new Date(`${date}T${(hh ?? '12').padStart(2, '0')}:${mi ?? '00'}:00+07:00`).toISOString() }
}
const COLS: Record<string, keyof InRow> = {
  'หมายเลขคำสั่งซื้อ': 'orderNumber', 'ชื่อผู้ใช้ (ผู้ซื้อ)': 'customerName', 'เวลาการชำระสินค้า': 'paymentDate',
  'ตัวเลือกการจัดส่ง': 'courier', 'วันที่คาดว่าจะทำการจัดส่งสินค้า': 'deadline', 'ราคาขายสุทธิ': 'price',
  'สถานะการสั่งซื้อ': 'orderStatus', 'วิธีการจัดส่ง': 'isDropoff', 'เวลาส่งสินค้า': 'shippedDate',
}
function rowsFromXlsx(b64: string): InRow[] {
  const wb = XLSX.read(Buffer.from(b64, 'base64'), { type: 'buffer' })
  const ws = wb.Sheets[wb.SheetNames[0]]
  const raw = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, defval: '', raw: false }) as string[][]
  const h = raw.findIndex(r => r.some(c => String(c).trim() === 'หมายเลขคำสั่งซื้อ'))
  if (h < 0) throw new Error('ไฟล์รายงานไม่มีคอลัมน์ "หมายเลขคำสั่งซื้อ"')
  const idx = raw[h].map(c => COLS[String(c).trim()])
  const out: InRow[] = []
  for (const r of raw.slice(h + 1)) {
    const o: Record<string, unknown> = {}
    idx.forEach((k, i) => { if (k) o[k] = String(r[i] ?? '').trim() })
    if (!o.orderNumber) continue
    out.push({
      orderNumber: String(o.orderNumber), customerName: String(o.customerName || ''),
      paymentDate: thaiDate(String(o.paymentDate || ''))?.date || '',
      deadline: thaiDate(String(o.deadline || ''))?.date || '',
      price: parseFloat(String(o.price || '0').replace(/,/g, '')) || 0,
      courier: String(o.courier || ''), orderStatus: String(o.orderStatus || ''),
      isDropoff: !!String(o.isDropoff || '').trim(),
      shippedDate: thaiDate(String(o.shippedDate || ''))?.iso || '',
    })
  }
  return out
}

async function logStatus(id: string, status: string, now: string, bot: string) {
  if (status === 'จัดส่งแล้ว') await markPOReceivedForOrders([id])
  const { data: cur, error } = await supabase.from('order_entries').select('status_history').eq('id', id).maybeSingle()
  if (error) return
  const prev = Array.isArray(cur?.status_history) ? cur.status_history : []
  if (prev.length && prev[prev.length - 1]?.status === status) return
  await supabase.from('order_entries').update({ status_history: [...prev, { status, at: now, by: bot }] }).eq('id', id)
}

// รายรับรายออเดอร์ (บอทอ่านจากหน้าการเงินของ Shopee / TikTok / Lazada) → ราคาในออเดอร์ = เงินเข้าร้านจริงหลังหักค่าธรรมเนียม
//   released (โอนแล้ว) → price + net_income + net_income_at = ยอดจริง (เขียนทับเสมอถ้าต่าง)
//   ยังไม่โอน → price = ยอดประมาณ (ใบที่ยังไม่มี net_income เท่านั้น)
// ไม่แตะ admin_name/actor (เจ้าของโบนัสคงเดิม)
type IncomeRow = { orderNumber: string; amount: number; released: boolean; at?: string }
async function applyIncome(input: IncomeRow[], dry: boolean, platform: typeof PLATFORMS[number]) {
  const byNo = new Map<string, IncomeRow>()
  for (const r of input) {
    const no = String(r?.orderNumber ?? '').trim()
    const amount = Number(r?.amount)
    if (!/^[0-9A-Z]{10,20}$/.test(no) || !isFinite(amount) || amount <= 0) continue
    const had = byNo.get(no)
    if (!had || (r.released && !had.released)) byNo.set(no, { orderNumber: no, amount: Math.round(amount * 100) / 100, released: !!r.released, at: ymd(r.at) ?? undefined })
  }
  const nos = [...byNo.keys()]
  type Ex = { id: string; order_number: string; price: number | null; net_income: number | null; net_income_at: string | null }
  const ex: Ex[] = []
  for (let i = 0; i < nos.length; i += 200) {
    const { data, error } = await supabase.from('order_entries')
      .select('id, order_number, price, net_income, net_income_at')
      .eq('platform', platform).in('order_number', nos.slice(i, i + 200))
    if (error) return NextResponse.json({ error: `อ่านฐานข้อมูลไม่สำเร็จ: ${error.message}` }, { status: 500 })
    ex.push(...((data ?? []) as Ex[]))
  }
  const jobs: { id: string; patch: Record<string, unknown>; net: boolean }[] = []
  for (const e of ex) {
    const r = byNo.get(e.order_number)!
    const price = e.price == null ? null : Number(e.price)
    if (r.released) {
      const net = e.net_income == null ? null : Number(e.net_income)
      if (price === r.amount && net === r.amount && (e.net_income_at ?? null) === (r.at ?? e.net_income_at ?? null)) continue
      jobs.push({ id: e.id, net: net !== r.amount, patch: { price: r.amount, net_income: r.amount, net_income_at: r.at ?? e.net_income_at ?? null } })
    } else if (e.net_income == null && price !== r.amount) {
      jobs.push({ id: e.id, net: false, patch: { price: r.amount } })
    }
  }
  let failed = 0
  if (!dry) {
    for (let i = 0; i < jobs.length; i += 25) {
      const res = await Promise.all(jobs.slice(i, i + 25).map(j => supabase.from('order_entries').update({ ...j.patch, actor_code: null, actor_name: `บอท ${platform}` }).eq('id', j.id)))
      failed += res.filter(x => x.error).length
    }
  }
  return NextResponse.json({ ok: true, dry, seen: nos.length, matched: ex.length, priced: jobs.length, netted: jobs.filter(j => j.net).length, failed })
}

export async function POST(req: NextRequest) {
  const key = process.env.SHOPEE_SYNC_KEY
  if (!key || key.length < 16 || req.headers.get('x-sync-key') !== key) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  const body = await req.json().catch(() => null) as { rows?: InRow[]; xlsx?: string; dry?: boolean; platform?: string; income?: IncomeRow[]; heartbeat?: { bot?: string; version?: string; ok?: boolean; msg?: string } } | null
  // สัญญาณ "ยังทำงานอยู่" จากบอทเครื่องร้าน (ทุกจบรอบ) → ตาราง bot_heartbeat (sql/bot_heartbeat.sql) ให้ donna-shift เช็ก
  if (body?.heartbeat) {
    const h = body.heartbeat
    // เคยเงียบเกินเกณฑ์ (ตัวเฝ้า /api/bot-watchdog แจ้งไปแล้ว) → แจ้งว่ากลับมาแล้ว
    const { data: prev } = await supabase.from('bot_heartbeat').select('at').eq('bot', String(h.bot || 'shopee-sync').slice(0, 40)).maybeSingle()
    const gap = prev?.at ? (Date.now() - new Date(prev.at).getTime()) / 60000 : 0
    if (gap >= BOT_SILENT_MIN) await sendBotTelegram(`✅ บอทเครื่องร้านกลับมาทำงานแล้ว (หยุดไป ${gap >= 120 ? (gap / 60).toFixed(1) + ' ชม.' : Math.round(gap) + ' นาที'})`)
    const { error } = await supabase.from('bot_heartbeat').upsert({
      bot: String(h.bot || 'shopee-sync').slice(0, 40), at: new Date().toISOString(),
      version: String(h.version || '').slice(0, 20), ok: h.ok !== false, msg: String(h.msg || '').slice(0, 500),
    })
    return NextResponse.json({ ok: !error, error: error?.message })
  }
  if (Array.isArray(body?.income)) return applyIncome(body!.income, !!body?.dry, PLATFORMS.find(p => p === body?.platform) ?? 'Shopee')
  // แพลตฟอร์มที่บอทดึงมา (ไม่ส่ง = Shopee แบบเดิม) → ช่อง platform + ชื่อผู้แก้ "บอท Tiktok"
  const platform = PLATFORMS.find(p => p === body?.platform) ?? 'Shopee'
  const BOT = `บอท ${platform}`
  const fromReport = typeof body?.xlsx === 'string' && body.xlsx.length > 0
  let inRows: InRow[] = body?.rows ?? []
  if (fromReport) {
    try { inRows = rowsFromXlsx(body!.xlsx!) } catch (e) { return NextResponse.json({ error: `อ่านไฟล์รายงานไม่สำเร็จ: ${(e as Error).message}` }, { status: 400 }) }
  }
  const rows = inRows.filter(r => r && typeof r.orderNumber === 'string' && /^[0-9A-Z]{10,20}$/.test(r.orderNumber.trim()))
  const dry = !!body?.dry
  if (!rows.length) return NextResponse.json({ ok: true, dry, fromReport, inserted: [], dropoff: [], shipped: [], cancelled: [], dated: [] })

  // รวมเลขซ้ำ (หลายสินค้าในออเดอร์เดียว) — ราคาบวกกันแบบ excel
  const byNo = new Map<string, InRow>()
  for (const r of rows) {
    const no = r.orderNumber.trim()
    const p = Number(r.price) || 0
    const had = byNo.get(no)
    if (had) had.price = (Number(had.price) || 0) + p
    else byNo.set(no, { ...r, orderNumber: no, price: p })
  }
  const nos = [...byNo.keys()]

  const existing = new Map<string, Existing>()
  for (let i = 0; i < nos.length; i += 200) {
    const { data, error } = await supabase.from('order_entries')
      .select('id, order_number, entry_date, order_status, is_dropoff, shipped_at, customer_name, tax_invoice, status_history')
      .in('order_number', nos.slice(i, i + 200))
    if (error) return NextResponse.json({ error: `อ่านฐานข้อมูลไม่สำเร็จ: ${error.message}` }, { status: 500 })
    for (const d of (data ?? []) as Existing[]) if (!existing.has(d.order_number)) existing.set(d.order_number, d)
  }

  const now = new Date().toISOString()
  const taxed: string[] = []
  const inserted: string[] = [], dropoff: string[] = [], shipped: string[] = [], cancelled: string[] = [], dated: string[] = []
  const cancelNotes: CancelNote[] = []
  const insertPayload: Record<string, unknown>[] = []

  for (const r of byNo.values()) {
    const st = (r.orderStatus || '').trim()
    const ex = existing.get(r.orderNumber)
    const courier = normalizeCourier(r.courier || '')
    if (!ex) {
      if (r.noInsert || !isSaveable(st)) continue
      const delivered = isDelivered(st)
      // หน้ารายการ Shopee ไม่มีวันชำระเงิน → ใบใหม่ใช้ "วันที่บอทเจอครั้งแรก" (ใบที่ต้องจัดส่งเจอภายใน 15 นาที)
      // ใบเก่าที่ส่งแล้ว/สำเร็จแต่ไม่มีในระบบ ไม่รู้วันจริง → ข้าม ไม่ใส่วันผิด
      if (!ymd(r.paymentDate) && (delivered || /จัดส่งแล้ว/.test(st))) continue
      const deadline = ymd(r.deadline)
      inserted.push(r.orderNumber)
      insertPayload.push({
        entry_date: ymd(r.paymentDate) || new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10),   // วันนี้ตามเวลาไทย
        deadline,
        shipping_datetime: deadline && courier ? calcShipping(deadline, courier) : null,
        status: 'อยู่ในกำหนด',
        order_number: r.orderNumber, notes: null, price: r.price || null,
        tax_invoice: (r.taxInvoice || '').trim() || null,
        order_status: delivered ? 'จัดส่งแล้ว' : 'รอดำเนินการ',
        is_urgent: delivered,
        shipped_at: delivered ? (r.shippedDate || now) : null,
        is_installation: false,
        is_dropoff: !!r.isDropoff, dropoff_at: r.isDropoff ? now : null,
        admin_name: null, technician: null,
        customer_name: r.customerName || null, courier: fullCourier(r.courier || '') || null,
        shipping_date: null, platform, items: null, installation_date: null,
        actor_code: null, actor_name: BOT,
        // ประวัติแถวแรก = บอทสร้าง → ใช้แยกว่าใบไหนวันชำระเป็น "วันที่บอทเจอ" ที่ไฟล์รายงานต้องแก้ทับ
        status_history: [{ status: delivered ? 'จัดส่งแล้ว' : 'รอดำเนินการ', at: now, by: BOT }],
      })
      continue
    }
    // ใบกำกับภาษี: เติมให้เฉพาะใบที่ช่องยังว่าง (แอดมินแก้เองแล้วไม่ทับ)
    const tax = (r.taxInvoice || '').trim()
    if (tax && !(ex.tax_invoice || '').trim()) {
      taxed.push(r.orderNumber)
      if (!dry) await supabase.from('order_entries').update({ tax_invoice: tax, actor_code: null, actor_name: BOT }).eq('id', ex.id)
    }
    // ไฟล์รายงานมีวันชำระจริง → แก้ทับวันที่บอทใส่ไว้ตอนเจอ (เฉพาะใบที่บอทสร้าง — ใบที่แอดมินลง/แก้วันเองไม่ยุ่ง)
    const pay = ymd(r.paymentDate)
    const botMade = Array.isArray(ex.status_history) && String(ex.status_history[0]?.by ?? '').startsWith('บอท ')
    if (fromReport && pay && botMade && ex.entry_date !== pay) {
      dated.push(r.orderNumber)
      if (!dry) await supabase.from('order_entries').update({ entry_date: pay }).eq('id', ex.id)
    }
    // "คำขอยกเลิก" = ลูกค้าขอ ร้านยังไม่อนุมัติ (ปฏิเสธได้) → ไม่นับ · ยกเลิกจริงคือ "ยกเลิกแล้ว"
    if (st.includes('ยกเลิกแล้ว') || st === 'ยกเลิก') {
      if (ex.order_status === 'ยกเลิก') continue
      // ส่งของไปแล้ว = ไม่ยกเลิก (TikTok ใส่ใบคืนของ/ส่งไม่สำเร็จหลังส่งไว้ในแท็บยกเลิกด้วย — 8 ธ.ค. 69 บอทเปลี่ยนใบส่งแล้วเป็นยกเลิกผิด 11 ใบ)
      if (ex.order_status === 'จัดส่งแล้ว' || ex.shipped_at) continue
      cancelled.push(r.orderNumber)
      if (dry) continue
      const { error } = await supabase.from('order_entries').update({ order_status: 'ยกเลิก', updated_at: now, actor_code: null, actor_name: BOT }).eq('id', ex.id)
      if (!error) {
        await syncWorkStatus(ex.order_number, ex.customer_name, 'ยกเลิก', now); await logStatus(ex.id, 'ยกเลิก', now, BOT)
        cancelNotes.push({ no: ex.order_number, platform, name: ex.customer_name || r.customerName || '', date: ex.entry_date, by: r.cancelBy || '' })
      }
      continue
    }
    if (r.isDropoff && !ex.is_dropoff) {
      dropoff.push(r.orderNumber)
      if (!dry) await supabase.from('order_entries').update({ is_dropoff: true, dropoff_at: now, updated_at: now, actor_code: null, actor_name: BOT }).eq('id', ex.id)
    }
    if (isDelivered(st) && ex.order_status !== 'จัดส่งแล้ว' && ex.order_status !== 'ยกเลิก') {
      shipped.push(r.orderNumber)
      if (dry) continue
      const { error } = await supabase.from('order_entries').update({ order_status: 'จัดส่งแล้ว', shipped_at: r.shippedDate || ex.shipped_at || now, is_urgent: true, updated_at: now, actor_code: null, actor_name: BOT }).eq('id', ex.id)
      if (!error) { await syncWorkStatus(ex.order_number, ex.customer_name, 'จัดส่งแล้ว', now); await logStatus(ex.id, 'จัดส่งแล้ว', now, BOT) }
    }
  }

  if (!dry && insertPayload.length) {
    const { error } = await supabase.from('order_entries').insert(insertPayload)
    if (error) return NextResponse.json({ error: `เพิ่มออเดอร์ไม่สำเร็จ: ${error.message}`, dropoff, shipped, cancelled }, { status: 500 })
  }
  return NextResponse.json({ ok: true, dry, fromReport, seen: nos.length, inserted, dropoff, shipped, cancelled, dated, taxed, cancelNotes })
}
