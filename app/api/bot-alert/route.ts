import { NextRequest, NextResponse } from 'next/server'

// บอทดึงออเดอร์ (extension บนคอมร้าน) แจ้งเตือนเข้า Telegram — หลุดล็อกอินแล้วเข้าเองไม่ได้ / กลับมาเข้าได้แล้ว
// กุญแจ: header x-sync-key = env SHOPEE_SYNC_KEY (proxy.ts เปิดให้ route นี้ด้วย) · Telegram: env TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const key = process.env.SHOPEE_SYNC_KEY
  if (!key || req.headers.get('x-sync-key') !== key) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID
  if (!token || !chat) return NextResponse.json({ error: 'ยังไม่ได้ตั้ง TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID' }, { status: 500 })
  const b = await req.json().catch(() => ({})) as { text?: string }
  const text = String(b.text || '').slice(0, 1000)
  if (!text) return NextResponse.json({ error: 'ไม่มีข้อความ' }, { status: 400 })
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text: `🤖 บอทดึงออเดอร์\n${text}` }),
  })
  if (!r.ok) return NextResponse.json({ error: `Telegram ตอบ ${r.status}` }, { status: 502 })
  return NextResponse.json({ ok: true })
}
