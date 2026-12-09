import { NextRequest, NextResponse } from 'next/server'
import os from 'os'

// ทดสอบบน localhost: QR ของ AP ต้องชี้ไปที่ IP ของเครื่องในวง Wi-Fi (มือถือเปิด localhost ไม่ได้)
// คืน http://<IP วง LAN>:<พอร์ต> · เว็บจริง (ไม่ใช่ localhost) ไม่ได้ใช้ route นี้
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const port = req.nextUrl.port || '3000'
  const ips = Object.values(os.networkInterfaces()).flat()
    .filter(n => n && n.family === 'IPv4' && !n.internal && !n.address.startsWith('169.254.'))
    .map(n => n!.address)
  const ip = ips.find(a => /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\./.test(a)) ?? ips[0]
  return NextResponse.json({ origin: ip ? `http://${ip}:${port}` : null })
}
