import type { NextConfig } from "next";
import path from "path";

// เว็บอุปกรณ์ราง (โปรเจกต์ donna-rail) เสิร์ฟผ่านโดเมนเดียวกับ ERP ที่ /rail
// → อยู่ใน scope ของ PWA "Donna Design" กดจาก hub แล้วไม่เด้งออกเบราว์เซอร์
// ‼️ โค้ดยังอยู่ที่ repo donna-rail เหมือนเดิม (แก้ที่นั่น deploy ที่นั่น) ที่นี่แค่ proxy ต่อ — ไม่ก๊อปมาไว้ 2 ที่
const RAIL = process.env.NEXT_PUBLIC_RAIL_URL || 'https://donna-rail.vercel.app'

// เว็บคำนวณราคาม่าน (repo prawattana/curtaincalculator.github.io-main บน GitHub Pages) — แนวเดียวกับ /rail
// ‼️ โค้ดอยู่ที่ repo เดิม แก้ที่นั่น deploy ที่นั่น ที่นี่แค่ proxy ต่อ
const CALC = process.env.NEXT_PUBLIC_CALC_URL || 'https://prawattana.github.io/curtaincalculator.github.io-main'

const nextConfig: NextConfig = {
  // เลขเวอร์ชันฝังลงโค้ดตอน build (lib/appBuild.ts) — หน้าเว็บที่เปิดค้างจะถือเลขเก่าไว้ ฐานเลยรู้ว่าเป็นของเก่า
  env: {
    NEXT_PUBLIC_APP_BUILD: process.env.VERCEL_GIT_COMMIT_SHA || `dev-${Date.now()}`,
  },
  turbopack: {
    root: path.resolve(__dirname),
  },
  // unpdf (อ่านข้อความจาก PDF ใบเสนอราคา) ต้องรันแบบ external ไม่ให้ bundler แตะ ไม่งั้น worker ของ pdfjs พังตอน build
  serverExternalPackages: ['unpdf'],
  // ทดสอบสแกน QR จากมือถือในวง Wi-Fi เดียวกัน (http://192.168.x.x:3005) — มีผลเฉพาะ next dev
  allowedDevOrigins: ['192.168.*.*', '10.*.*.*'],
  // ปฏิทินงานติดตั้งเก่า → ปฏิทินนัดหมาย AP (11ธ.ค.69) — หน้าเก่ายังแก้ข้อมูลได้ เปิดทิ้งไว้ = ลงนัดผิดที่ ข้อมูลสองที่ไม่ตรงกัน
  // ‼️ โค้ดหน้าเก่ายังอยู่ (ถอยกลับ = ลบ 2 บรรทัดนี้) · permanent: false = เบราว์เซอร์ไม่จำ ถอยได้ทันที
  async redirects() {
    return [
      { source: '/installations', destination: '/appointments', permanent: false },
      { source: '/m/installations', destination: '/m/appointments', permanent: false },
    ]
  },
  async rewrites() {
    return [
      { source: '/rail', destination: `${RAIL}/` },
      { source: '/rail/:path*', destination: `${RAIL}/:path*` },
      // หน้า rail เรียก API 2 ตัวนี้แบบ absolute (/api/...) — ต้อง proxy ให้ด้วย ไม่งั้น autocomplete + autofill ตายเงียบ
      // เช็กแล้วไม่ชนกับ API ของ ERP (donnaweb ไม่มี route ชื่อ suggest/order)
      { source: '/api/suggest', destination: `${RAIL}/api/suggest` },
      { source: '/api/order', destination: `${RAIL}/api/order` },
      // คำนวณราคาม่าน — ทุกไฟล์ที่หน้านั้นเรียก (styles.css / script.js / *.json) อ้างแบบสัมพัทธ์
      // จึงวิ่งมาที่ /calc/… แล้ว proxy ต่อไป GitHub Pages ทั้งก้อน
      { source: '/calc/:path*', destination: `${CALC}/:path*` },
    ]
  },
};

export default nextConfig;
