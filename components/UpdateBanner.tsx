'use client'

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { readStaffSession } from '@/lib/staffSession'
import { forceUpdate } from '@/lib/appUpdate'
import { OUTDATED_EVENT } from '@/lib/appBuild'
import { usePathname } from 'next/navigation'

// แถบ "มีอัปเดตใหม่" — แก้ปัญหาแอดมินบางคนยังรันโค้ดเก่าค้างอยู่หลายวัน
// (เปิดแท็บ/แอปทิ้งไว้ไม่เคยรีเฟรช หรือ PWA ยังใช้ไฟล์เก่าใน cache)
// วิธีทำงาน: จำเวอร์ชันตอนเปิดหน้าไว้ แล้วถามซ้ำเป็นระยะ + ทุกครั้งที่สลับกลับมาที่แท็บ
// ถ้าเวอร์ชันบนเซิร์ฟเวอร์เปลี่ยน = มี deploy ใหม่ → ขึ้นแถบให้กดอัปเดต (ล้าง cache + service worker แล้วโหลดใหม่)
const CHECK_MS = 5 * 60 * 1000

const fetchVersion = async (): Promise<string | null> => {
  try {
    const res = await fetch('/api/version', { cache: 'no-store' })
    if (!res.ok) return null
    const data = await res.json()
    return typeof data?.version === 'string' ? data.version : null
  } catch {
    return null   // เน็ตหลุด/ออฟไลน์ — ไม่ต้องรบกวน ค่อยเช็กรอบหน้า
  }
}

// รหัสประจำเบราว์เซอร์เครื่องนี้ — ไว้ให้หน้าตั้งค่ารู้ว่าเครื่องไหนใช้เวอร์ชันอะไร (1 เครื่อง = 1 แถว)
const CLIENT_ID_KEY = 'donna_client_id'
const clientId = (): string => {
  let id = localStorage.getItem(CLIENT_ID_KEY)
  if (!id) {
    id = (crypto.randomUUID?.() ?? String(Math.random()).slice(2)) as string
    localStorage.setItem(CLIENT_ID_KEY, id)
  }
  return id
}

// บันทึกว่าเครื่องนี้/คนนี้กำลังรันเวอร์ชันอะไร (ตาราง client_versions — ต้องรัน sql/add_client_versions.sql ก่อน)
// เขียนไม่ได้ก็ไม่เป็นไร ปล่อยเงียบ ไม่ให้กระทบการใช้งาน
// เดิมเขียนทุกครั้งที่เปิด/รีเฟรชหน้า (~300 ครั้ง/วัน กิน Log Ingestion ของ Supabase) → ข้ามถ้าเครื่องนี้เพิ่งรายงาน
// เวอร์ชันเดิม+คนเดิมไปภายใน 1 ชม. (หน้าตั้งค่ายังเห็นเวอร์ชันถูก แค่ "เวลาล่าสุด" ขยับทีละชั่วโมง)
const REPORT_KEY = 'donna_version_reported'
const reportVersion = async (version: string) => {
  try {
    const s = readStaffSession()
    const sig = `${version}|${s?.code ?? ''}`
    try {
      const prev = JSON.parse(localStorage.getItem(REPORT_KEY) || 'null') as { sig: string; at: number } | null
      if (prev && prev.sig === sig && Date.now() - prev.at < 60 * 60 * 1000) return
    } catch { /* อ่านไม่ได้ = รายงานไปเลย */ }
    const { error } = await supabase.from('client_versions').upsert({
      client_id: clientId(),
      staff_code: s?.code ?? null,
      staff_name: s?.nickname ?? null,
      version,
      user_agent: navigator.userAgent.slice(0, 300),
      updated_at: new Date().toISOString(),
    })
    if (!error) localStorage.setItem(REPORT_KEY, JSON.stringify({ sig, at: Date.now() }))
  } catch { /* ไม่มีตาราง/ออฟไลน์ — ข้ามไป */ }
}

export default function UpdateBanner() {
  const pathname = usePathname()
  const onMobileApp = (pathname ?? '').startsWith('/m')   // แอปมือถือ (มีแถบเมนูล่างจอ)
  const [stale, setStale] = useState(false)
  const [updating, setUpdating] = useState(false)

  const onCustomerPage = (pathname ?? '').startsWith('/t/')   // หน้าเช็คสถานะของลูกค้า — ไม่เช็กเวอร์ชัน/ไม่ลงทะเบียนเครื่อง

  useEffect(() => {
    if (onCustomerPage) return
    let current: string | null = null
    let stopped = false

    const check = async () => {
      const v = await fetchVersion()
      if (stopped || !v) return
      if (current === null) {
        current = v
        reportVersion(v)          // เวอร์ชันที่หน้านี้โหลดมา = เวอร์ชันที่เครื่องนี้ใช้อยู่จริง
      } else if (v !== current) {
        setStale(true)
        reportVersion(current)    // ย้ำว่ายังค้างของเก่า (เวลาอัปเดตล่าสุดจะได้ขยับ)
      }
    }

    check()
    // ฐานปฏิเสธการบันทึกเพราะหน้านี้เก่า (lib/supabase.ts) → ขึ้นแถบเลย ไม่ต้องรอรอบเช็ก
    const onOutdated = () => setStale(true)
    window.addEventListener(OUTDATED_EVENT, onOutdated)
    const timer = setInterval(check, CHECK_MS)
    const onVisible = () => { if (document.visibilityState === 'visible') check() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      stopped = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
      window.removeEventListener(OUTDATED_EVENT, onOutdated)
    }
  }, [onCustomerPage])

  const update = async () => {
    setUpdating(true)
    await forceUpdate()
  }

  if (!stale) return null

  return (
    <div style={{
      // แอปมือถือมีแถบเมนูล่างจออยู่แล้ว — ยกแถบขึ้นมาไม่ให้ทับกัน
      position: 'fixed', left: 0, right: 0, bottom: onMobileApp ? 'calc(78px + env(safe-area-inset-bottom))' : 0, zIndex: 3000,
      background: 'var(--ink, #1f2937)', color: '#fff',
      padding: onMobileApp ? '12px 16px' : '12px 16px calc(12px + env(safe-area-inset-bottom))',
      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14,
      fontSize: 14, boxShadow: '0 -2px 12px rgba(0,0,0,0.18)',
    }}>
      <span>มีอัปเดตใหม่ของระบบ — ต้องกดอัปเดตก่อนถึงจะบันทึกข้อมูลได้</span>
      <button onClick={update} disabled={updating}
        style={{
          border: 'none', borderRadius: 8, padding: '7px 18px', fontSize: 14, fontWeight: 700,
          background: updating ? 'rgba(255,255,255,0.35)' : '#fff', color: '#1f2937',
          cursor: updating ? 'default' : 'pointer', whiteSpace: 'nowrap',
        }}>
        {updating ? 'กำลังอัปเดต…' : 'อัปเดต'}
      </button>
    </div>
  )
}
