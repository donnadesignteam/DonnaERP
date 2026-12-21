// ส่งข้อความเข้า Telegram (บอทคอนเทนต์ร้าน) — env TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID (ตั้งใน Vercel แล้ว)
export async function sendBotTelegram(text: string): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID
  if (!token || !chat) return false
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text: `🤖 บอทดึงออเดอร์\n${text.slice(0, 1000)}` }),
  }).catch(() => null)
  return !!r?.ok
}

// บอทเครื่องร้านส่งสัญญาณทุกจบรอบ (~15 นาที) — เงียบเกินนี้ = ถือว่าหยุด (Chrome ถูกปิด / คอมดับ / เน็ตหลุด)
export const BOT_SILENT_MIN = 45
