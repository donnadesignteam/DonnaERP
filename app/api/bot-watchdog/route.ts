import { NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { sendBotTelegram, BOT_SILENT_MIN } from '@/lib/botTelegram'

// ตัวเฝ้าบอทเครื่องร้าน — Supabase pg_cron เรียกทุก 10 นาที (sql/bot_watchdog_cron.sql)
// บอทเงียบเกิน 45 นาที → แจ้ง Telegram ครั้งเดียว แล้วเตือนซ้ำทุก 3 ชม. ถ้ายังเงียบ (ไม่ต้องเก็บสถานะ: ดูจากช่วงเวลาที่เงียบ)
// กลับมาทำงาน → /api/shopee-sync (heartbeat) แจ้ง ✅ เอง
// เปิดโดยไม่ต้องใช้กุญแจ (proxy.ts) — อ่านอย่างเดียว ตอบแค่ ok ไม่เปิดเผยข้อมูล · เรียกซ้ำก็ไม่แจ้งซ้ำนอกช่วงเวลา
export const dynamic = 'force-dynamic'
const EVERY = 10          // ต้องตรงกับรอบ cron (นาที)
const REPEAT = 180        // เตือนซ้ำทุกกี่นาทีถ้ายังเงียบ

export async function GET() { return check() }
export async function POST() { return check() }

async function check() {
  const { data, error } = await supabase.from('bot_heartbeat').select('bot,at').eq('bot', 'shopee-sync').maybeSingle()
  if (error || !data) return NextResponse.json({ ok: false })
  const silent = (Date.now() - new Date(data.at).getTime()) / 60000
  const past = silent - BOT_SILENT_MIN
  let alerted = false
  if (past >= 0 && past % REPEAT < EVERY) {
    const last = new Date(data.at).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })
    alerted = await sendBotTelegram(`⚠️ บอทเครื่องร้านหยุดทำงาน — เงียบมา ${Math.round(silent)} นาที (ส่งสัญญาณล่าสุด ${last})\nน่าจะมีคนปิด Chrome หรือคอมร้านดับ/เน็ตหลุด → เปิด Chrome ที่เครื่องร้านใหม่ บอทจะกลับมาเอง`)
  }
  return NextResponse.json({ ok: true, alerted })
}
