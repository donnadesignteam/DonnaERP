'use client'

import { useState, useEffect, useRef, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import ApScan from '@/components/ApScan'
import { supabase } from '@/lib/supabase'
import { STAGES, stageByKey, statusRank } from '@/lib/staff'
import { readStaffSession, type StaffSession } from '@/lib/staffSession'
import { reuseQuery } from '@/lib/reuse'
import { detectCarrier, CARRIER_OPTIONS } from '@/lib/carriers'
import { uploadPackingFile, deletePackingFile, compressImage, addPackingPhotoUrl, removePackingPhotoUrl } from '@/lib/packingPhotos'
import { round2, cutMeters } from '@/lib/fabricUsage'
import { realCutMeters } from '@/lib/cutFabric'

import { syncStockCut } from '@/lib/stockCut'
import HubButton from '@/components/HubButton'
import PhotoViewer from '@/components/PhotoViewer'
import { useConfirm } from '@/components/ConfirmDialog'
import { useShipConfirm } from '@/components/ShipConfirm'
import { isOwnSale, payOf } from '@/lib/orderMoney'
import { setInStatus } from '@/lib/apCancel'
import { inProduced } from '@/lib/orderTabs'

const STOCK_CUT_ON = false   // ตัดสต็อกผ้าอัตโนมัติตอนสแกนตัด (ปิดไว้ก่อน รอใส่ยอดตั้งต้น)

const LS_KEY = 'donna-scan-tech'
type Tech = { code: string; name: string; stageKey: string }

// งานพิเศษ (ไม่ใช่สายผลิตปกติ) — แพ็คราง = ติ๊ก rail_packed, จัดส่งแล้ว = ตั้ง order_status+shipped_at
type SpecialKind = 'rail' | 'shipped' | 'install'
const SPECIAL_STAGES: { key: string; label: string; status: string; special: SpecialKind }[] = [
  { key: 'rail_pack', label: 'แพ็คราง', status: 'แพ็คราง', special: 'rail' },
  { key: 'shipped', label: 'จัดส่งแล้ว', status: 'จัดส่งแล้ว', special: 'shipped' },
  // ช่างติดตั้ง (17ต.ค.69) — สแกนได้เฉพาะงานติดตั้ง → ติดตั้งสำเร็จ ไม่แตะสถานะผลิต (RPC install_scan_advance ใน sql/install_scan.sql)
  { key: 'install', label: 'ช่างติดตั้ง', status: 'ติดตั้งสำเร็จ', special: 'install' },
]
const resolveStage = (key: string): any => stageByKey(key) || SPECIAL_STAGES.find(s => s.key === key)
type Phase = 'scanning' | 'working' | 'done' | 'already' | 'noorder' | 'error' | 'barcode' | 'undone' | 'joined'

// กรอบสแกนจัตุรัสอันเดียว — ใช้ทั้ง QR ใบออเดอร์และ QR เลขพัสดุบนใบปะหน้า
// (เดิมเลขพัสดุอ่านจากบาร์โค้ด 1D กรอบแนวนอน ซึ่งจับยากมากบนมือถือ user เลยสั่งให้เปลี่ยนมาสแกน QR แทน)
const QR_BOX = { width: 250, height: 250 }
// กรอบแนวนอนสำหรับบาร์โค้ด 1D (เลขพัสดุบางเจ้ายังเป็นบาร์โค้ด ไม่มี QR)
const BAR_BOX = { width: 280, height: 140 }
const SYM_KEY = 'donna-scan-symbol'   // จำชนิดโค้ดที่เลือกไว้ต่อเครื่อง

// เลขพัสดุ: ตัวอักษร/ตัวเลขล้วน ไม่ใช่ URL/QR ใบออเดอร์
const isTrackingNo = (s: string) => /^[A-Z0-9-]{8,25}$/i.test(s) && !/^HTTP/i.test(s) && !s.includes('=')

// ดึงเลขพัสดุจาก QR บนใบปะหน้า — บางเจ้าใส่เลขตรงๆ บางเจ้าใส่เป็นลิงก์เช็คสถานะ/ข้อความยาว
// เลือกคำที่ "หน้าตาเป็นเลขพัสดุ" และเดาเจ้าขนส่งออก ถ้าเดาไม่ออกเอาคำที่ยาวสุด · '' = ไม่เจอ
function trackingFromQr(raw: string): string {
  const s = String(raw).trim().toUpperCase()
  if (isTrackingNo(s)) return s
  const tokens = s.split(/[^A-Z0-9-]+/).filter(t => isTrackingNo(t))
  return tokens.find(t => detectCarrier(t)) || tokens.sort((a, b) => b.length - a.length)[0] || ''
}

// รูปที่แต่ละแผนกอัพโหลดได้หลังสแกน → เก็บลง order_entries.packing_photos (โชว์ในโฟลเดอร์ลูกค้า)
const UPLOAD_SLOTS: Record<string, { tag: string; label: string }[]> = {
  pack: [{ tag: 'rail', label: 'ภาพรางม่าน' }, { tag: 'packed', label: 'ภาพแพ็คแล้ว' }],
  rail_pack: [{ tag: 'rail', label: 'ภาพรางม่าน' }, { tag: 'packed', label: 'ภาพแพ็คแล้ว' }],
  iron: [{ tag: 'ironed', label: 'ภาพม่านที่รีด' }],
  // 22ต.ค.69 user ขอให้ทุกแผนกส่งรูปได้เหมือนแพ็ค
  cut: [{ tag: 'cut', label: 'ภาพผ้าที่ตัด' }],
  sew: [{ tag: 'sewn', label: 'ภาพม่านที่เย็บ' }],
  assist: [{ tag: 'checked', label: 'ภาพตรวจงาน' }],
  shipped: [{ tag: 'shipped', label: 'ภาพพัสดุก่อนส่ง' }],   // โผล่หลังจบสแกนเลขพัสดุ (finishBarcode)
  install: [{ tag: 'installed', label: 'ภาพติดตั้งเสร็จ' }],
}

// ── แผนกตัด: เมตรผ้าที่ตัดในออเดอร์ที่เพิ่งสแกน (sql/fabric_meters.sql) ──
// กติกา (user สั่ง 4 ส.ค. 69): ไม่ถามว่าใครตัดรายการไหนแล้ว —
// คิดเมตรทั้งใบตามสูตร (เช่นม่านจีบ ×2.2) แล้ว "หารเท่ากัน" ตามจำนวนคนที่ลงชื่อขั้นตัดของออเดอร์นั้น
// คนที่ 2 ขึ้นไปเข้ามาด้วยคำถามเดิม "ลงชื่อเป็นผู้ร่วมทำออเดอร์ไหม" แล้วระบบเฉลี่ยใหม่ให้ทุกคนเอง

function loadTech(): Tech | null {
  try { const v = localStorage.getItem(LS_KEY); return v ? JSON.parse(v) : null } catch { return null }
}

// ดึงเลขออเดอร์จาก QR (รองรับทั้ง URL .../scan?o=XXX และข้อความเลขเปล่า)
// ถ้าเป็น URL แต่ไม่มี ?o= → คืนค่าว่าง (ห้ามคืนทั้ง URL มาใช้เป็นเลขออเดอร์ — เคยทำให้ order_number ในฐานข้อมูลเป็น URL)
function extractOrder(text: string): string {
  const t = String(text).trim()
  const m = t.match(/[?&]o=([^&\s]+)/); if (m) return decodeURIComponent(m[1])
  if (/^https?:\/\//i.test(t)) return ''
  return t
}

// ดึง id ของ "งานเคลม" จาก QR ใบเคลม (ฝัง ?c=<uuid>) — คนละตารางกับออเดอร์ (claims)
function extractClaimId(text: string): string {
  const m = String(text).match(/[?&]c=([0-9a-f-]{36})/i)
  return m ? m[1] : ''
}

// QR ของนัดหมาย AP (?ap=<uuid>) → หน้าสแกน AP แยก (components/ApScan.tsx)
function extractApId(text: string): string {
  const m = String(text).match(/[?&]ap=([0-9a-f-]{36})/i)
  return m ? m[1] : ''
}

// ดึง id ของแถวจาก QR (QR ใหม่ฝัง ?id=NNN — แม่นยำกว่า order_number)
function extractId(text: string): string {
  try { const u = new URL(text); const id = u.searchParams.get('id'); if (id) return id } catch {}
  const m = String(text).match(/[?&]id=([^&\s]+)/); if (m) return decodeURIComponent(m[1])
  return ''
}

const wrap: React.CSSProperties = { minHeight: '100dvh', background: '#0b1220', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', padding: 0, fontFamily: 'Sarabun, -apple-system, "Segoe UI", sans-serif', textAlign: 'center' }
const centerWrap: React.CSSProperties = { ...wrap, justifyContent: 'center', padding: 24 }
const card: React.CSSProperties = { background: '#fff', color: '#1a1a1a', borderRadius: 18, padding: 24, width: '100%', maxWidth: 440, boxShadow: '0 10px 40px rgba(0,0,0,0.4)' }

function ScanContent() {
  const sp = useSearchParams()
  const urlOrder = (sp.get('o') || '').trim()
  const urlId = (sp.get('id') || '').trim()
  const urlClaim = (sp.get('c') || '').trim()   // เปิดจาก QR ใบเคลม

  const [tech, setTech] = useState<Tech | null>(null)
  const [ready, setReady] = useState(false)
  const [phase, setPhase] = useState<Phase>('scanning')
  const [order, setOrder] = useState<any>(null)
  // ใบที่เปิดอยู่ตอนนี้ — กันรูปของใบก่อนหน้าที่โหลดเสร็จช้า มาโผล่ในใบใหม่ (แล้วกดลบ = ลบไฟล์ของอีกใบ)
  const photoOwnerRef = useRef<string | null>(null)
  const [msg, setMsg] = useState('')
  const [camState, setCamState] = useState<'idle' | 'starting' | 'on' | 'error'>('idle')
  const [camErr, setCamErr] = useState('')
  // กล่องยืนยันของเว็บเอง (ไม่ใช้ window.confirm — ดูเหตุผลใน components/ConfirmDialog.tsx)
  const { ask, confirmDialog } = useConfirm()
  const { askShip, shipDialog } = useShipConfirm()   // กล่องยืนยันก่อนบันทึกจัดส่งแล้ว (ธีมแบรนด์)
  const DEMO_SHIP_CONFIRM = process.env.NODE_ENV === 'development' && sp.get('demoShipConfirm') === '1'
  useEffect(() => {
    if (!DEMO_SHIP_CONFIRM) return
    const loop = async () => { for (let i = 0; i < 50; i++) await askShip({ title: '2609263JB77MP6', sub: 'งานนอก · คุณตัวอย่าง', unpaid: 2450 }) }   // กดแล้วเด้งขึ้นใหม่ ให้ดูซ้ำได้
    void loop()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [DEMO_SHIP_CONFIRM])

  // อัพโหลดรูปหลังสแกน (แผนกรีด/แพ็ค/แพ็คราง)
  const [uploading, setUploading] = useState<string | null>(null)
  const [uploadedCnt, setUploadedCnt] = useState<Record<string, number>>({})
  const [uploadErr, setUploadErr] = useState('')
  const [preview, setPreview] = useState<{ file: File; tag: string; url: string; label: string } | null>(null) // เช็ครูปก่อนยืนยันอัพโหลด
  const [photos, setPhotos] = useState<string[]>([])       // รูปที่อัพแล้วของออเดอร์ที่เพิ่งสแกน (ลบได้)
  const [delBusy, setDelBusy] = useState<string | null>(null)

  // login form (เหลือแค่เลือกแผนก — ชื่อยึดตามคนที่ล็อกอิน)
  const [staff, setStaff] = useState<StaffSession | null>(null)
  const [pickStage, setPickStage] = useState('')
  const [undoing, setUndoing] = useState(false)
  // สแกนผิดแผนกแล้วเลือกเปลี่ยนในกล่องถาม (จัดส่งแล้ว↔แพ็คราง/แพ็ค) → หน้าผล/ช่องรูปใช้ของแผนกที่บันทึกจริง
  const [overrideKey, setOverrideKey] = useState<string | null>(null)

  // ช่วยกันทำขั้นเดียวกันหลายคน — สแกนซ้ำแล้วถามว่าจะลงชื่อเพิ่มไหม (sql/scan_helpers.sql)
  const [joinInfo, setJoinInfo] = useState<{ stage: string; people: string[]; mine: boolean } | null>(null)
  const [joining, setJoining] = useState(false)

  const scannerRef = useRef<any>(null)
  const resumeTimerRef = useRef<any>(null)  // timer auto-กลับไปสแกนต่อ (undo ต้องยกเลิกก่อน ไม่งั้นเด้งทับหน้า "ยกเลิกแล้ว")
  const busyRef = useRef(false)
  const startedRef = useRef(false)
  const askJoinRef = useRef(false)  // กำลังถาม "ลงชื่อช่วยไหม" — ห้าม timer เด้งกลับไปสแกนต่อทับคำถาม

  // โหมดสแกนบาร์โค้ดเลขพัสดุ (ต่อจากสแกนจัดส่งแล้ว) — ใช้ ref คู่ state เพราะ callback ของกล้องเป็น closure เก่า
  const modeRef = useRef<'order' | 'barcode'>('order')
  const shipRef = useRef<{ id: string; orderNumber: string; courier: string; existing: any[]; isClaim?: boolean } | null>(null)
  const shipNosRef = useRef<{ no: string; carrier: string }[]>([])
  const [shipNos, setShipNos] = useState<{ no: string; carrier: string }[]>([])
  const [shipMsg, setShipMsg] = useState('')
  const [shipTyped, setShipTyped] = useState('')   // ช่องพิมพ์เลขพัสดุเอง (ใบที่ไม่มี QR)
  const [shipSaving, setShipSaving] = useState(false)
  const [shipToast, setShipToast] = useState('')
  // ชนิดโค้ดที่กล้องอ่านตอนสแกนเลขพัสดุ: QR (ค่าเริ่มต้น) หรือบาร์โค้ด 1D — จำค่าไว้ต่อเครื่อง
  const [symbol, setSymbol] = useState<'qr' | 'barcode'>('qr')
  const symbolRef = useRef<'qr' | 'barcode'>('qr')

  // ชื่อผู้สแกน = คนที่ล็อกอินอยู่ (คุกกี้ donna_staff) ไม่ให้เลือกชื่อเองแล้ว — เครื่องนี้จำแค่ "แผนก"
  // ล็อกอินคนใหม่บนมือถือเครื่องเดิม → ชื่อเปลี่ยนตามทันที ไม่ต้องไปแก้ที่หน้าตั้งค่า
  useEffect(() => {
    try {
      const sym = localStorage.getItem(SYM_KEY)
      if (sym === 'barcode' || sym === 'qr') { symbolRef.current = sym; setSymbol(sym) }
    } catch {}
    const s = readStaffSession()
    setStaff(s)
    const saved = loadTech()
    setTech(s && saved?.stageKey ? { code: s.code, name: `${s.nickname || s.code} (${s.code})`, stageKey: saved.stageKey } : null)
    setReady(true)
  }, [])

  // พื้นหลังหน้า /scan เป็นสีเข้ม (กัน iOS bounce โชว์ขอบขาว) + กัน overscroll — คืนค่าเดิมตอนออกจากหน้า
  useEffect(() => {
    const html = document.documentElement, body = document.body
    const prev = { htmlBg: html.style.background, bodyBg: body.style.background, htmlOver: html.style.overscrollBehavior, bodyOver: body.style.overscrollBehavior }
    html.style.background = '#0b1220'
    body.style.background = '#0b1220'
    html.style.overscrollBehavior = 'none'
    body.style.overscrollBehavior = 'none'
    return () => {
      html.style.background = prev.htmlBg; body.style.background = prev.bodyBg
      html.style.overscrollBehavior = prev.htmlOver; body.style.overscrollBehavior = prev.bodyOver
    }
  }, [])

  // กรณีเปิดจากลิงก์ที่มี id/เลขออเดอร์ (เช่นสแกนด้วยแอปกล้องของเครื่อง) → อัปเดตครั้งเดียว
  useEffect(() => {
    if (!ready || !tech || (!urlOrder && !urlId && !urlClaim)) return
    if (urlClaim) runClaimScan(tech, urlClaim)
    else runScan(tech, urlId, urlOrder)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, tech, urlOrder, urlId, urlClaim])

  // handler สแกน — เก็บใน ref ให้ callback ของกล้องเรียกตัวล่าสุดเสมอ (เปลี่ยนโหมด/state แล้วไม่ค้าง closure เก่า)
  const decodeRef = useRef<(decoded: string) => void>(() => {})
  decodeRef.current = async (decoded: string) => {
    const html5 = scannerRef.current
    if (busyRef.current || !html5 || !tech) return
    busyRef.current = true
    try { await html5.pause(true) } catch {}

    // ---- QR ใบใช้ของ (พัสดุส่งกลับ / งานยกเลิก-ตีกลับ) — คนละสายกับงานผลิต/งานเคลม/แพ็คราง/จัดส่ง ----
    // เช็กก่อนทุกอย่าง: ต้องไม่ไหลไป runScan / runClaimScan และต้องไม่ถูกเก็บเป็นเลขพัสดุ
    const useQ = reuseQuery(decoded)
    if (useQ && modeRef.current === 'barcode') {
      setShipMsg('อันนี้คือ QR ใบใช้ของ — ให้จ่อ QR บนใบปะหน้าพัสดุ')
      setTimeout(() => setShipMsg(''), 2200)
      setTimeout(() => { try { html5.resume() } catch {}; busyRef.current = false }, 1100)
      return
    }
    // ไปหน้า /use ด้วย origin ของเครื่องนี้ (ใบที่ปริ้นจากเครื่อง dev ชี้ localhost) — หน้า /use บันทึกว่าใครเอาไปใช้ ไม่เดินสถานะงาน
    if (useQ) { window.location.href = `/use?${useQ}`; return }
    // QR นัดหมาย AP → หน้ากดผลวัด/ติดตั้ง (ไม่เดินสถานะผลิต)
    const apId = extractApId(decoded)
    if (apId && modeRef.current !== 'barcode') { window.location.href = `/scan?ap=${apId}`; return }

    // ---- โหมดสแกน QR เลขพัสดุ ----
    if (modeRef.current === 'barcode') {
      // กันสแกนโดน QR ใบออเดอร์/ใบเคลมของร้านเอง (ตอนนี้สแกน QR ทั้งคู่ จ่อผิดใบได้ง่าย)
      if (extractId(decoded) || extractClaimId(decoded) || extractApId(decoded) || /[?&]o=/.test(decoded)) {
        setShipMsg('อันนี้คือ QR ใบออเดอร์ — ให้จ่อ QR บนใบปะหน้าพัสดุ')
        setTimeout(() => setShipMsg(''), 2200)
        setTimeout(() => { try { html5.resume() } catch {}; busyRef.current = false }, 1100)
        return
      }
      if (addShipNo(decoded)) { try { navigator.vibrate?.(120) } catch {} }
      setTimeout(() => { try { html5.resume() } catch {}; busyRef.current = false }, 1100)
      return
    }

    // ---- QR ใบเคลม (?c=) → เดินสถานะงานเคลม ----
    const claimId = extractClaimId(decoded)
    if (claimId) {
      const cres = await runClaimScan(tech, claimId)
      if (cres?.cancelled) { try { html5.resume() } catch {}; busyRef.current = false; return }   // กดยกเลิกในกล่องยืนยันจัดส่ง
      // แผนกจัดส่งแล้ว: งานเคลมก็ต่อด้วยสแกนเลขพัสดุเหมือนออเดอร์ (บันทึกลง claims.shipments)
      if (tech.stageKey === 'shipped' && cres?.id) { startBarcode(cres); return }
      // แผนกที่อัพรูปได้ → ค้างหน้าผลให้อัพรูปก่อน (เหมือนออเดอร์ปกติ)
      if ((UPLOAD_SLOTS[tech.stageKey] ?? []).length === 0 && !askJoinRef.current) {
        resumeTimerRef.current = setTimeout(() => { try { html5.resume() } catch {}; busyRef.current = false; setPhase('scanning') }, 4000)
      }
      return
    }

    // ---- โหมดปกติ: สแกน QR ใบออเดอร์ ----
    const res = await runScan(tech, extractId(decoded), extractOrder(decoded))
    if (res?.cancelled) { try { html5.resume() } catch {}; busyRef.current = false; return }   // กดยกเลิกในกล่องยืนยันจัดส่ง
    // แผนกจัดส่งแล้ว: ติ๊กเสร็จ → ต่อด้วยสแกนบาร์โค้ดเลขพัสดุทันที
    // (QR เก่าของใบเคลมที่ runScan ส่งต่อไปงานเคลม ก็ได้ res.isClaim = true → บันทึกลงงานเคลม)
    if (res?.id && (res.stageAs || tech.stageKey) === 'shipped') { startBarcode(res); return }
    // แผนกที่อัพโหลดรูปได้ → ค้างหน้าผลไว้ให้อัพรูปก่อน กด "สแกนต่อ" เอง
    // แผนกที่ไม่มีรูป → ค้างหน้าผล 4 วิ (ให้ทันเช็ก+กดยกเลิกถ้าสแกนผิด) แล้วกลับไปสแกนต่ออัตโนมัติ
    if ((UPLOAD_SLOTS[tech.stageKey] ?? []).length === 0 && !askJoinRef.current) {
      resumeTimerRef.current = setTimeout(() => { try { html5.resume() } catch {}; busyRef.current = false; setPhase('scanning') }, 4000)
    }
  }

  // โหมดสแกนในแอป: เปิดกล้องสแกนต่อเนื่อง (เมื่อ login แล้ว และไม่ได้มาจากลิงก์)
  async function startCamera() {
    if (startedRef.current || !tech) return
    startedRef.current = true
    setCamState('starting'); setCamErr('')
    try {
      const { Html5Qrcode, Html5QrcodeSupportedFormats: F } = await import('html5-qrcode')
      // อ่านทีละชนิด — ไล่ถอดทุกฟอร์แมตทุกเฟรมจะช้า · โหมดบาร์โค้ดยังอ่าน QR ใบออเดอร์ได้ด้วย
      const formats = symbolRef.current === 'barcode'
        ? [F.QR_CODE, F.CODE_128, F.CODE_39, F.CODE_93, F.ITF, F.EAN_13, F.EAN_8, F.UPC_A, F.CODABAR]
        : [F.QR_CODE]
      const html5 = new Html5Qrcode('qr-reader', { verbose: false, formatsToSupport: formats } as any)
      scannerRef.current = html5
      await html5.start(
        { facingMode: 'environment' },
        // บาร์โค้ด 1D = กรอบแนวนอน (จ่อง่ายกว่ากรอบจัตุรัส) · QR = กรอบจัตุรัส
        { fps: 10, qrbox: symbolRef.current === 'barcode' ? BAR_BOX : QR_BOX },
        (decoded: string) => decodeRef.current(decoded),
        () => {} // ละเว้น error รายเฟรม
      )
      setCamState('on')
    } catch (e: any) {
      startedRef.current = false
      setCamState('error'); setCamErr(e?.message || String(e))
    }
  }

  // สลับ QR ↔ บาร์โค้ด ระหว่างสแกนเลขพัสดุ — ต้องเปิดกล้องใหม่เพราะฟอร์แมตตั้งตอนสร้างตัวอ่าน
  async function switchSymbol(next: 'qr' | 'barcode') {
    if (next === symbolRef.current) return
    symbolRef.current = next
    setSymbol(next)
    try { localStorage.setItem(SYM_KEY, next) } catch {}
    const s = scannerRef.current
    if (s) { try { await s.stop() } catch {} ; try { s.clear() } catch {} }
    scannerRef.current = null
    startedRef.current = false
    busyRef.current = false
    await startCamera()
  }

  // เพิ่มเลขพัสดุ 1 เลข (มาจาก QR ที่สแกน หรือพิมพ์เองในช่องด้านล่าง) — true = เพิ่มสำเร็จ
  function addShipNo(raw: string): boolean {
    const text = trackingFromQr(raw)
    if (!text) {
      setShipMsg('อ่านเลขพัสดุไม่ได้ — พิมพ์เลขเองในช่องด้านล่างได้')
      setTimeout(() => setShipMsg(''), 2200)
      return false
    }
    const known = [...shipNosRef.current.map(x => x.no), ...(shipRef.current?.existing || []).map((s: any) => s.no)]
    if (known.includes(text)) {
      setShipMsg('เลขนี้สแกนไปแล้ว')
      setTimeout(() => setShipMsg(''), 1800)
      return false
    }
    shipNosRef.current = [...shipNosRef.current, { no: text, carrier: detectCarrier(text, shipRef.current?.courier) || 'อื่นๆ' }]
    setShipNos(shipNosRef.current)
    setShipMsg('')
    return true
  }

  // ลบเลขที่เพิ่งเพิ่ม (สแกนผิดใบ/พิมพ์ผิด) — ลบได้เฉพาะเลขที่ยังไม่บันทึก
  function removeShipNo(no: string) {
    shipNosRef.current = shipNosRef.current.filter(x => x.no !== no)
    setShipNos(shipNosRef.current)
  }

  // เปลี่ยนเจ้าขนส่งของเลขที่สแกนแล้ว (บางออเดอร์ส่งคนละเจ้า ระบบเดาให้ก่อน แก้ได้ต่อเลข)
  function setShipCarrier(no: string, carrier: string) {
    shipNosRef.current = shipNosRef.current.map(x => x.no === no ? { ...x, carrier } : x)
    setShipNos(shipNosRef.current)
  }

  // เข้าโหมดสแกนเลขพัสดุหลังสแกน QR ใบงานในแผนกจัดส่งแล้ว — ใช้ทั้งออเดอร์และงานเคลม
  function startBarcode(res: any) {
    shipRef.current = { id: res.id, orderNumber: res.order_number || '', courier: res.courier || '', existing: Array.isArray(res.shipments) ? res.shipments : [], isClaim: !!res.isClaim }
    shipNosRef.current = []; setShipNos([]); setShipMsg('')
    modeRef.current = 'barcode'
    setPhase('barcode')
    // กรอบเดียวกับ QR ใบออเดอร์ → ไม่ต้องเปิดกล้องใหม่ แค่สแกนต่อได้เลย
    try { scannerRef.current?.resume() } catch {}
    busyRef.current = false
  }

  // จบโหมดบาร์โค้ด: บันทึกเลขที่สแกนได้ (ถ้ามี) แล้วกลับไปสแกน QR ออเดอร์ถัดไป
  async function finishBarcode(save: boolean) {
    const info = shipRef.current
    let savedCnt = 0
    if (save && info && shipNosRef.current.length > 0) {
      setShipSaving(true)
      const now = new Date().toISOString()
      // ‼️ อ่านเลขพัสดุล่าสุดจากฐานก่อนต่อท้าย — info.existing เป็นค่าตอนสแกน QR ระหว่างนั้นถ้ามีคนใส่เลขจากหน้าเว็บ จะโดนทับหาย
      // อ่านไม่สำเร็จ (เน็ตสะดุด) → หยุดให้กดบันทึกใหม่ (เดิมใช้ค่าตอนสแกนแทน เลขที่คนอื่นเพิ่งใส่จะโดนทับหาย)
      const { data: cur, error: curErr } = await supabase.from(info.isClaim ? 'claims' : 'order_entries').select('shipments').eq('id', info.id).maybeSingle()
      if (curErr) { setShipSaving(false); setShipMsg(`บันทึกไม่สำเร็จ: ${curErr.message}`); return }
      const base: { no?: string }[] = Array.isArray(cur?.shipments) ? cur.shipments : info.existing
      const list = [
        ...base,
        ...shipNosRef.current.filter(x => !base.some(b => b?.no === x.no))   // เลขที่มีอยู่แล้วไม่ใส่ซ้ำ
          .map(x => ({ no: x.no, carrier: x.carrier, status: '', events: null, checked_at: null })),
      ]
      // งานเคลม → claims.shipments (+ outbound_tracking ช่องเดิม ให้ตรงกับ popup จัดส่งแล้วในหน้าเคลม)
      const { error } = info.isClaim
        ? await supabase.from('claims').update({ shipments: list, outbound_tracking: list.map((x: any) => x.no).join(', ') || null, updated_at: now }).eq('id', info.id)
        : await supabase.from('order_entries').update({ shipments: list, updated_at: now }).eq('id', info.id)
      setShipSaving(false)
      if (error) { setShipMsg(`บันทึกไม่สำเร็จ: ${error.message}`); return }
      savedCnt = shipNosRef.current.length
    }
    modeRef.current = 'order'
    shipRef.current = null
    shipNosRef.current = []; setShipNos([]); setShipMsg(''); setShipTyped('')
    if (savedCnt > 0) { setShipToast(`✓ บันทึก ${savedCnt} เลขพัสดุแล้ว`); setTimeout(() => setShipToast(''), 3000) }
    // แผนกจัดส่งมีช่องรูป → ค้างหน้าผลให้อัพรูปพัสดุก่อน กด "สแกนต่อ" เอง (เหมือนแพ็ค)
    if ((UPLOAD_SLOTS[overrideKey || (tech?.stageKey || '')] ?? []).length > 0 && info?.id) { setPhase('done'); return }
    setPhase('scanning')
    try { scannerRef.current?.resume() } catch {}
    busyRef.current = false
  }

  useEffect(() => {
    if (!ready || !tech || urlOrder || urlId || urlClaim) return
    startCamera()
    return () => {
      const s = scannerRef.current
      if (s) { try { s.stop().then(() => s.clear()).catch(() => {}) } catch {} ; scannerRef.current = null; startedRef.current = false }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, tech, urlOrder, urlId, urlClaim])

  // ค้นออเดอร์: id ก่อน (แม่นสุด) → order_number แบบไม่สนตัวพิมพ์ → contains (เผื่อช่องว่าง/QR เก่า)
  async function findOrder(id: string, ord: string) {
    const cols = 'id, order_number, customer_name, order_status, courier, shipments, packing_photos, items, notes, platform, is_installation, price, payment_status, paid_amount, deposit, appointment_id'
    if (id) {
      const { data } = await supabase.from('order_entries').select(cols).eq('id', id).limit(1)
      if (data && data[0]) return data[0]
      // ‼️ ใบงานเคลมที่ปริ้นจากหมวดออเดอร์ก่อน 1ต.ค.69 ได้ QR แบบออเดอร์ (?id=<id งานเคลม>&o=<เลขออเดอร์เดิม>)
      //    ถ้าปล่อยไปค้นด้วยเลขออเดอร์ จะไปเจอ "ออเดอร์แรก" แล้วเดินสถานะ/อัพรูปผิดใบ → เช็กตาราง claims ก่อน
      const { data: cl } = await supabase.from('claims').select('id').eq('id', id).limit(1)
      if (cl && cl[0]) return { __claimId: cl[0].id as string }
    }
    const term = ord.trim()
    if (term) {
      const exact = await supabase.from('order_entries').select(cols).ilike('order_number', term).order('id', { ascending: false }).limit(1)
      if (exact.data && exact.data[0]) return exact.data[0]
      const like = await supabase.from('order_entries').select(cols).ilike('order_number', `%${term}%`).order('id', { ascending: false }).limit(1)
      if (like.data && like.data[0]) return like.data[0]
    }
    return null
  }

  // ── แผนกตัด: บันทึกว่าใครตัดผ้าไปกี่เมตร ────────────────────────────────
  // เมตรทั้งใบคิดตามสูตร (lib/fabricUsage.ts) แล้วหารเท่ากันตามจำนวนคนที่ลงชื่อขั้นตัดของออเดอร์นี้
  // เขียนเมตรของ "ทุกคน" ใหม่ทั้งชุดทุกครั้ง (RPC set_cut_meters) → ไม่มีทางนับซ้ำ/นับขาด
  // ทำเงียบๆ เบื้องหลัง ไม่ขึ้นอะไรบนหน้าสแกน (user สั่ง: ดูยอดที่เว็บ พนักงาน → ยอดตัดผ้า)
  async function splitCut(scanNo: string, items: unknown, isClaim: boolean) {
    // ยอดตัด = ผ้าที่ตัดจริงตามหน้าผ้า (lib/cutFabric.ts, 8 ธ.ค. 69) · ยอดเย็บแยกไปใช้สูตรตัวคูณเดิม
    const c = realCutMeters(items, { isClaim })
    // ตัดสต็อกผ้า (lib/stockCut.ts) — ‼️ ปิดไว้ก่อน (user 8 ธ.ค. 69: สต็อกตั้ง 0 ยังไม่ต้องตัด) เปิดคืนด้วย STOCK_CUT_ON
    if (STOCK_CUT_ON) syncStockCut(scanNo, items, c.lines).catch(() => {})
    try {
      const { data } = await supabase.from('production_scans')
        .select('tech_code').eq('order_number', scanNo).eq('stage', 'ตัด')
      const codes = [...new Set((data ?? []).map((r: any) => r.tech_code).filter(Boolean))] as string[]
      if (!codes.length) return
      const share = round2(c.total / codes.length)
      const rows = codes.map(code => ({
        tech_code: code,
        meters: share,
        calc: { total: c.total, people: codes.length, share, lines: c.lines, warns: c.warns },
      }))
      const { error } = await supabase.rpc('set_cut_meters', { p_scan_no: scanNo, p_rows: rows })
      if (error) throw new Error(error.message)
    } catch {
      // เก็บเมตรไม่สำเร็จไม่ควรไปขวางงานสแกน (สถานะออเดอร์บันทึกไปแล้ว) — เงียบไว้
    }
  }

  // เลขที่ใช้อ้างแถวสแกนของออเดอร์/ใบเคลมนี้ (ตรงกับที่ RPC เขียนลง production_scans)
  const scanNoOf = (o: any, fallbackTerm = '') =>
    o?.isClaim ? `claim:${o.id}` : ((o?.order_number || '').trim() || fallbackTerm.trim() || `id:${o?.id}`)

  // กลับไปสแกนต่อ (ปุ่มกดเองของแผนกที่อัพโหลดรูปได้)
  function resumeScan() {
    if (resumeTimerRef.current) { clearTimeout(resumeTimerRef.current); resumeTimerRef.current = null }
    setUploadedCnt({}); setUploadErr(''); setJoinInfo(null)
    askJoinRef.current = false
    setPhase('scanning')
    busyRef.current = false
    try { scannerRef.current?.resume() } catch {}
  }

  // เลือกรูปแล้วยังไม่อัพ — ย่อรูปก่อน (ประหยัดพื้นที่ R2) แล้วเปิดหน้าเช็ครูป กดยืนยันค่อยอัพโหลดจริง
  async function pickPhoto(file: File, tag: string) {
    const label = (UPLOAD_SLOTS[overrideKey || (tech?.stageKey || '')] ?? []).find(s => s.tag === tag)?.label || 'รูปที่เลือก'
    const small = await compressImage(file, 1024, 0.7, { dept: resolveStage(tech?.stageKey || '')?.label })
    setPreview({ file: small, tag, url: URL.createObjectURL(small), label })
  }
  function cancelPreview() {
    if (preview) URL.revokeObjectURL(preview.url)
    setPreview(null)
  }
  async function confirmPreview() {
    if (!preview) return
    const p = preview
    setPreview(null)
    URL.revokeObjectURL(p.url)
    await uploadPhoto(p.file, p.tag)
  }

  // อัพโหลดรูปเข้า Cloudflare R2 แล้ว append URL เข้า order_entries.packing_photos
  // งานเคลม → เก็บลง claims.photos ({url, caption=ชื่อช่อง}) โชว์ในหน้าต่างแก้ไขเคลมที่ /claims
  async function uploadPhoto(file: File, tag: string) {
    if (!order?.id) return
    setUploading(tag); setUploadErr('')
    try {
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase()
      if (order.isClaim) {
        const publicUrl = await uploadPackingFile(file, `claims/${order.id}/${tag}-${Date.now()}.${ext}`)
        const label = (UPLOAD_SLOTS[overrideKey || (tech?.stageKey || '')] ?? []).find(s => s.tag === tag)?.label || ''
        const { data: row, error: rErr } = await supabase.from('claims').select('photos').eq('id', order.id).single()
        if (rErr) throw rErr
        const cur = Array.isArray(row?.photos) ? row.photos : []
        const { error: err } = await supabase.from('claims')
          .update({ photos: [...cur, { url: publicUrl, caption: label }] }).eq('id', order.id)
        if (err) throw err
        setUploadedCnt(c => ({ ...c, [tag]: (c[tag] || 0) + 1 }))
        setPhotos(p => [...p, publicUrl])
        setUploading(null)
        return
      }
      const key = `${order.id}/${tag}-${Date.now()}.${ext}`
      const publicUrl = await uploadPackingFile(file, key)
      await addPackingPhotoUrl(order.id, publicUrl)
      setUploadedCnt(c => ({ ...c, [tag]: (c[tag] || 0) + 1 }))
      setPhotos(p => [...p, publicUrl])
    } catch (e: any) {
      setUploadErr(e?.message || String(e))
    }
    setUploading(null)
  }

  // ลบรูปออกจากโฟลเดอร์ออเดอร์: ลบไฟล์ (R2/Supabase ตามที่มา) + เอา URL ออกจาก packing_photos
  async function deletePhoto(url: string) {
    if (!order?.id) return
    if (!(await ask(order.isClaim ? 'ลบรูปนี้ออกจากงานเคลม?' : 'ลบรูปนี้ออกจากออเดอร์?', { okText: 'ลบ', danger: true }))) return
    setDelBusy(url); setUploadErr('')
    try {
      // เอา URL ออกจากฐานก่อน แล้วค่อยลบไฟล์ — บันทึกพลาดไฟล์ยังอยู่ (เดิมลบไฟล์ก่อน พลาดแล้วเหลือรูปเสียค้างในรายการ)
      // รูปไม่ได้อยู่ในใบนี้แล้ว (เครื่องอื่นลบไปก่อน) → ไม่ลบไฟล์ กันลบไฟล์ของใบอื่น
      let had = false
      if (order.isClaim) {
        const { data: row, error: rErr } = await supabase.from('claims').select('photos').eq('id', order.id).single()
        if (rErr) throw rErr
        const cur = Array.isArray(row?.photos) ? row.photos : []
        had = cur.some((x: any) => x?.url === url)
        if (had) {
          const { error: err } = await supabase.from('claims')
            .update({ photos: cur.filter((x: any) => x?.url !== url) }).eq('id', order.id)
          if (err) throw err
        }
      } else {
        had = await removePackingPhotoUrl(order.id, url)
      }
      if (had) await deletePackingFile(url)
      setPhotos(p => p.filter(u => u !== url))
    } catch (e: any) {
      setUploadErr(e?.message || String(e))
    }
    setDelBusy(null)
  }

  // คืนค่า order ที่อัปเดตแล้วเมื่อสำเร็จ (แผนกจัดส่งแล้วใช้ต่อเป็นโหมดสแกนบาร์โค้ด) / null เมื่อไม่สำเร็จ
  // การบันทึกทั้งหมด (สถานะ + กันข้ามขั้น + sync กระดานงาน + log สแกน + ประวัติ) ทำใน RPC ตัวเดียว
  // ===== สแกน QR ใบเคลม → เดินสถานะงานเคลม (ตาราง claims ผ่าน RPC claim_scan_advance) =====
  // ‼️ ต้องรัน sql/claim_scan.sql ใน Supabase ก่อน ไม่งั้น RPC ไม่มีจริง
  async function runClaimScan(t: Tech, claimId: string): Promise<any> {
    const stage = resolveStage(t.stageKey)
    if (!stage) { setPhase('error'); setMsg('ไม่พบแผนกของผู้ใช้ กรุณาตั้งค่าใหม่'); return null }
    if (t.stageKey === 'install') { setOrder({ order_number: 'ใบเคลม', isClaim: true }); setPhase('error'); setMsg('แผนกช่างติดตั้งสแกนได้เฉพาะใบออเดอร์งานติดตั้ง'); return null }
    setUploadedCnt({}); setUploadErr(''); setPhotos([]); photoOwnerRef.current = null; setJoinInfo(null); askJoinRef.current = false
    setPhase('working')

    const { data: c } = await supabase.from('claims')
      .select('id, claim_date, channel, customer_username, original_order_number, status, items, courier, shipments')
      .eq('id', claimId).limit(1)
    const cl = c && c[0]
    if (!cl) { setOrder({ order_number: 'ใบเคลม (ไม่พบในระบบ)', isClaim: true }); setPhase('noorder'); return null }

    // ใช้โครงเดียวกับออเดอร์เพื่อให้หน้าจอผลลัพธ์ใช้ร่วมกันได้ (order_number = ป้ายที่โชว์)
    const base = {
      id: cl.id, isClaim: true, items: cl.items, courier: cl.courier, shipments: cl.shipments,
      order_number: 'เคลม ' + [cl.channel, cl.customer_username].filter(Boolean).join(': '),
      customer_name: cl.original_order_number ? 'ออเดอร์เดิม ' + cl.original_order_number : '',
      order_status: cl.status,
    }
    setOrder(base)
    if (t.stageKey === 'shipped' && !(await askShip({ title: base.order_number, sub: base.customer_name, claim: true }))) return cancelShipped()
    // รูปที่อัพไว้แล้วของงานเคลม (claims.photos) — แยก query เผื่อยังไม่ได้รัน migrations/add_claim_photos.sql จะได้ไม่พังการสแกน
    photoOwnerRef.current = cl.id
    supabase.from('claims').select('photos').eq('id', cl.id).single()
      .then(({ data: pr }) => {
        if (photoOwnerRef.current !== cl.id || !Array.isArray(pr?.photos)) return   // สแกนใบอื่นไปแล้ว
        const urls: string[] = pr.photos.map((x: any) => x?.url).filter(Boolean)
        setPhotos(p => [...new Set([...urls, ...p])])   // รวมกับรูปที่เพิ่งอัประหว่างรอ
      })

    const { data, error } = await supabase.rpc('claim_scan_advance', {
      p_claim_id: cl.id,
      p_stage_key: t.stageKey,
      p_tech_code: t.code,
      p_tech_name: t.name,
    })
    if (error) { setPhase('error'); setMsg(error.message); return null }
    if (!data?.ok) {
      if (data?.result === 'already') {
        setJoinInfo({ stage: data.stage || stage.label, people: Array.isArray(data.people) ? data.people : [], mine: !!data.mine })
        askJoinRef.current = true
        setPhase('already'); setMsg(`สถานะปัจจุบัน: ${data.current_status || 'รอของคืน'}`); return null
      }
      if (data?.result === 'bad_stage') { setPhase('error'); setMsg('งานเคลมไม่มีขั้นนี้ — เปลี่ยนแผนกก่อนสแกน'); return null }
      if (data?.result === 'not_found') { setPhase('noorder'); return null }
      setPhase('error'); setMsg(String(data?.result || 'อัปเดตไม่สำเร็จ')); return null
    }
    const done = { ...base, order_status: data.status }
    setOrder(done)
    setPhase('done')
    // งานเคลม = งานแก้ → ทุกชนิดคิดเมตร ×1 (กติกาในชีท)
    if (t.stageKey === 'cut') splitCut(`claim:${cl.id}`, cl.items, true)
    return done
  }

  // แผนกจัดส่งแล้ว: ถามยืนยันก่อนบันทึก (สแกนจัดส่งแล้ว = ปิดจ๊อบ + ไปต่อหน้าเลขพัสดุ สแกนผิดใบแล้วแก้ยาก) — user ขอ 2ต.ค.69
  // กดยกเลิก → ไม่บันทึกอะไร กลับไปหน้าสแกน (เปิดจากลิงก์ = ไม่มีกล้อง → ขึ้นว่ายกเลิกแล้ว)
  const cancelShipped = () => {
    if (urlOrder || urlId || urlClaim) { setMsg('ยังไม่ได้บันทึกจัดส่ง'); setPhase('undone') }
    else { setOrder(null); setPhase('scanning') }
    return { cancelled: true }
  }

  // แบบ all-or-nothing (sql/scan_advance_rpc.sql) — สำเร็จคือครบทุกตาราง พังคือไม่บันทึกอะไรเลย
  async function runScan(t: Tech, id: string, ord: string): Promise<any> {
    const stage = resolveStage(t.stageKey)
    if (!stage) { setPhase('error'); setMsg('ไม่พบแผนกของผู้ใช้ กรุณาตั้งค่าใหม่'); return null }
    if (!id && !ord) { setPhase('noorder'); setMsg(''); return null }
    // ระบบนัดหมายใหม่: ติดตั้งเสร็จ/ไม่เสร็จ สแกนที่ QR ของ AP เท่านั้น — QR ออเดอร์ IN สแกนได้แค่ขั้นผลิต
    if (t.stageKey === 'install') { setPhase('error'); setMsg('งานติดตั้งต้องสแกน QR ของนัดหมาย (AP) — QR ของออเดอร์ IN สแกนได้แค่ ตัด / เย็บ / งานเสร็จ'); return null }
    setUploadedCnt({}); setUploadErr(''); setPhotos([]); photoOwnerRef.current = null; setJoinInfo(null); askJoinRef.current = false; setOverrideKey(null)
    setPhase('working')
    // ช่างติดตั้ง: RPC แยก — เช็กว่าเป็นงานติดตั้ง แล้วตั้งสถานะติดตั้งสำเร็จ (sql/install_scan.sql)
    const advance = (orderId: string) => t.stageKey === 'install' ? supabase.rpc('install_scan_advance', {
      p_order_id: orderId,
      p_tech_code: t.code,
      p_tech_name: t.name,
      p_scanned_term: ord || '',
    }) : supabase.rpc('scan_advance', {
      p_order_id: orderId,
      p_stage_key: t.stageKey,
      p_tech_code: t.code,
      p_tech_name: t.name,
      p_scanned_term: ord || '',
    })
    // ‼️ 16ต.ค.69 QR มี id + ไม่ใช่แผนกจัดส่ง (ไม่มีกล่องยืนยันก่อนบันทึก) → ค้นออเดอร์กับเดินสถานะพร้อมกัน ประหยัด 1 รอบ
    //    id ไม่ตรงออเดอร์ (QR เก่าของใบเคลม/ค้นเจอด้วยเลขคำสั่งซื้อแทน) → RPC ตอบ not_found ไม่บันทึกอะไร แล้วเรียกใหม่ด้วย id ที่ถูกตามเดิม
    // ‼️ 9ธ.ค.69 แผนกตัด/เย็บ สแกนใบที่ไม่มีผ้า (ใบราง/อุปกรณ์) ไม่ได้ — เคสจริง ช่าง 4 คนสแกนเย็บใบราง 26120303TRC8EE แทนใบผ้า …ED ยอดหาย 85 ม.
    //    ต้องเช็กรายการก่อนเดินสถานะ → แผนกนี้ไม่ยิง RPC ล่วงหน้า
    const needFabric = t.stageKey === 'cut' || t.stageKey === 'sew'
    const packLike = t.stageKey === 'pack' || t.stageKey === 'rail_pack'   // ต้องดูสถานะก่อน (อาจถามว่าจะจัดส่งเลยไหม)
    const early = id && t.stageKey !== 'shipped' && !needFabric && !packLike ? Promise.resolve(advance(id)) : null   // Promise.resolve = ยิงทันที (builder ของ supabase ไม่ยิงจนกว่าจะ then)
    const o = await findOrder(id, ord)
    if (!o) { setOrder({ order_number: ord || `id:${id}` }); setPhase('noorder'); return null }
    if ('__claimId' in o) return runClaimScan(t, o.__claimId)   // QR เก่าของใบเคลม → เดินสถานะงานเคลมแทน
    // ออเดอร์ IN ของนัดหมาย AP: ติดตั้งแล้ว = นัดติดตั้งเสร็จ (สแกน QR ของ AP) — ไม่ให้สแกนจัดส่งที่ใบ IN (นัดถูกยกเลิก = ส่งของแทน สแกนได้) · ฐานกันซ้ำ: sql/scan_install_guard_20261212.sql
    // apLive = ผูกนัดที่ยังไม่ยกเลิก (นัดยกเลิก = ส่งของแทน สแกนจัดส่ง/ถามจัดส่งเลยได้ตามปกติ)
    const apLive = !!o.appointment_id && (shipLike(t.stageKey) || packLike)
      && (await supabase.from('appointments').select('box').eq('id', o.appointment_id).maybeSingle()).data?.box !== 'cancelled'
    if (t.stageKey === 'shipped' && apLive) { setOrder(o); setPhase('error'); setMsg(AP_SHIP_MSG); return null }
    // ‼️ 10ธ.ค.69 ช่างแพ็ค=คนจัดส่ง สแกน "จัดส่งแล้ว" ใบที่ผ้ายังไม่ได้รีด (ตั้งใจแพ็คราง) — เจอ ~10 ใบ พ.ย.-ธ.ค. → ถามก่อน
    if (t.stageKey === 'shipped') {
      const its0: any[] = Array.isArray(o.items) ? o.items : []
      const hasFabric = its0.length > 0 && cutMeters(its0).lines.some(l => !l.skip)
      const rank = statusRank(o.order_status || 'รอดำเนินการ')
      if (hasFabric && rank >= 0 && rank < statusRank('รีดแล้ว')
        && await ask(`ผ้าม่านใบนี้ยังไม่ได้รีด (สถานะตอนนี้: ${o.order_status || 'รอดำเนินการ'}) — แค่แพ็คราง ใช่ไหม?`, { okText: 'ใช่ แพ็คราง', cancelText: 'ส่งจริงทั้งใบ' })) {
        const r = await runScan({ ...t, stageKey: 'rail_pack' }, id, ord)
        setOverrideKey('rail_pack')
        return r ? { ...r, stageAs: 'rail_pack' } : r
      }
    }
    // กลับด้าน: แผนกแพ็ค/แพ็คราง สแกนใบที่ผ้าแพ็คเสร็จแล้ว (แพ็คแล้ว/รอจัดส่ง) — อาจตั้งใจกดจัดส่ง
    // IN ผูกนัด AP: ติดตั้งแล้วเปลี่ยนตามนัด ไม่ถามจัดส่งเลย (user 15ธ.ค.69)
    if (packLike && !apLive) {
      const st = o.order_status || 'รอดำเนินการ'
      if ((st === 'แพ็คแล้ว' || st === 'รอจัดส่ง')
        && await ask(`ใบนี้พร้อมส่งแล้ว (สถานะตอนนี้: ${st}) — จะบันทึกจัดส่งเลยไหม?`, { okText: 'จัดส่งเลย', cancelText: 'แพ็ค' })) {
        const r = await runScan({ ...t, stageKey: 'shipped' }, id, ord)
        if (!r || r.cancelled) return r
        setOverrideKey('shipped')
        return { ...r, stageAs: 'shipped' }
      }
    }
    if (t.stageKey === 'shipped' && !(await askShip({ title: o.order_number || o.customer_name || 'ไม่มีเลขคำสั่งซื้อ', sub: o.order_number ? o.customer_name : '', unpaid: isOwnSale(o) ? payOf(o).remain : null }))) return cancelShipped()
    // ไม่บล็อก: ใบที่ยังไม่มีรายการ (แอดมินยังไม่ลง) · ตัวอย่างผ้า (แผนกตัดตัดจริง)
    const its: any[] = Array.isArray(o.items) ? o.items : []
    const noFabric = its.length > 0 && !cutMeters(its).lines.some(l => !l.skip) && !its.some(i => /ตัวอย่างผ้า/.test(String(i?.type ?? '')))
    if (needFabric && noFabric) {
      // เลขออเดอร์ที่แอดมินโยงไว้ในหมายเหตุ เช่น "ใช้กับผ้าม่าน ออเดอร์26120303TRC8ED"
      const link = (String(o.notes ?? '').match(/[0-9A-Z]{12,}/g) ?? []).filter((n: string) => n !== o.order_number)
      setOrder(o); setPhase('error')
      setMsg(`ใบนี้ไม่มีผ้าม่าน (มีแต่ราง/อุปกรณ์) — ไม่ได้บันทึก${link.length ? ` · ใบผ้าน่าจะเป็น ${link.join(', ')} ให้สแกนใบนั้นแทน` : ' · สแกนผิดใบหรือเปล่า? ให้สแกนใบที่มีผ้าม่าน'}`)
      return null
    }
    setOrder(o)
    setPhotos(Array.isArray(o.packing_photos) ? o.packing_photos : [])

    const pre = early && o.id === id ? await early : null
    const { data, error } = pre && !(pre.data?.result === 'not_found') ? pre : await advance(o.id)
    if (error) { setPhase('error'); setMsg(/install_scan_advance/.test(error.message) ? 'ยังไม่ได้รัน sql/install_scan.sql' : error.message); return null }
    if (!data?.ok) {
      if (data?.result === 'not_install') { setPhase('error'); setMsg('ใบนี้ไม่ใช่งานติดตั้ง — แผนกช่างติดตั้งสแกนได้เฉพาะงานติดตั้ง'); return null }
      if (t.stageKey === 'install' && data?.result === 'already') {
        const people = Array.isArray(data.people) && data.people.length ? ` (สแกนโดย ${data.people.join(', ')})` : ''
        setPhase('error'); setMsg(`งานนี้ติดตั้งสำเร็จไปแล้ว${people}`); return null
      }
      if (data?.result === 'already') {
        // ขั้นนี้มีคนสแกนไปแล้ว → ถามว่าเป็นการช่วยกันทำหรือเปล่า (ยืนยันแล้วค่อยเรียก scan_join)
        setJoinInfo({ stage: data.stage || stage.label, people: Array.isArray(data.people) ? data.people : [], mine: !!data.mine })
        askJoinRef.current = true   // ค้างหน้าถามไว้ ห้าม auto-กลับไปสแกนต่อทับคำถาม
        setPhase('already'); setMsg(`สถานะปัจจุบัน: ${data.current_status || 'รอดำเนินการ'}`); return null
      }
      if (data?.result === 'not_found') { setPhase('noorder'); return null }
      // sql/scan_guard_20261011.sql — ใบยกเลิกแล้วไม่เดินสถานะ
      if (data?.result === 'ap_install') { setPhase('error'); setMsg(AP_SHIP_MSG); return null }
      if (data?.result === 'cancelled') { setPhase('error'); setMsg('ออเดอร์นี้ถูกยกเลิกแล้ว — ไม่ได้บันทึก ถ้าจะทำต่อให้แอดมินเปลี่ยนสถานะก่อน'); return null }
      setPhase('error'); setMsg(String(data?.result || 'อัปเดตไม่สำเร็จ')); return null
    }

    // แพ็คราง = ติ๊ก flag อย่างเดียว ไม่เปลี่ยนสถานะหลักของออเดอร์
    const special: SpecialKind | undefined = stage.special
    let done = special === 'rail' || special === 'install' ? o : { ...o, order_status: data.status }
    // IN ผลิตเสร็จ (แพ็คแล้ว) หลังนัด AP ติดตั้งเสร็จไปแล้ว → จัดส่งแล้วเลย แบบเดียวกับตอนกดนัดติดตั้งเสร็จ (ยอดภาพรวม/โบนัสนับจากจัดส่งแล้ว · user 15ธ.ค.69)
    if (o.appointment_id && inProduced(done.order_status)) {
      const { data: ap } = await supabase.from('appointments').select('box').eq('id', o.appointment_id).maybeSingle()
      if (ap?.box === 'done') {
        try {
          await setInStatus([{ id: o.id, status: 'จัดส่งแล้ว', order_number: o.order_number ?? null, customer_name: o.customer_name ?? null }], tech?.name || tech?.code || null, { shipped_at: new Date().toISOString() })
          done = { ...done, order_status: 'จัดส่งแล้ว' }
        } catch {}
      }
    }
    setOrder(done)
    setPhase('done')
    if (t.stageKey === 'cut') splitCut(scanNoOf(o, ord), o.items, false)
    return done
  }

  // ยืนยัน "ช่วยกันทำขั้นนี้" — บันทึกชื่อเพิ่มลง production_scans (is_helper) ไม่เดินสถานะออเดอร์
  async function joinScan() {
    if (!order?.id || !tech || joining) return
    setJoining(true)
    try {
      const { data, error } = order.isClaim
        ? await supabase.rpc('claim_scan_join', {
            p_claim_id: order.id, p_stage_key: tech.stageKey, p_tech_code: tech.code, p_tech_name: tech.name,
          })
        : await supabase.rpc('scan_join', {
            p_order_id: order.id,
            p_stage_key: tech.stageKey,
            p_tech_code: tech.code,
            p_tech_name: tech.name,
            p_scanned_term: order.order_number || '',
          })
      if (error) { setMsg(error.message); setPhase('error') }
      else if (!data?.ok) {
        // คนเดิมสแกนซ้ำเอง — ไม่บันทึกซ้ำ กันนับผลงานเกินจริง
        if (data?.result === 'dup_self') { setMsg('คุณลงชื่อขั้นนี้ไปแล้ว ไม่ต้องลงซ้ำ'); setPhase('error') }
        else { setMsg(String(data?.result || 'บันทึกไม่สำเร็จ')); setPhase('error') }
      } else {
        setJoinInfo({ stage: data.stage, people: Array.isArray(data.people) ? data.people : [], mine: true })
        setPhase('joined')
        // ช่วยกันตัด → เฉลี่ยเมตรทั้งใบใหม่ตามจำนวนคนที่ลงชื่อ (ไม่ถามว่าใครตัดรายการไหนแล้ว)
        if (tech.stageKey === 'cut') splitCut(scanNoOf(order), order.items, !!order.isClaim)
      }
    } catch (e: any) {
      setMsg(e?.message || String(e)); setPhase('error')
    }
    askJoinRef.current = false
    setJoining(false)
  }

  // ยกเลิกการสแกนล่าสุด (สแกนผิด) — เรียก RPC scan_undo (all-or-nothing) ถอยสถานะ+ลบ log
  async function undoScan() {
    if (!order?.id || undoing) return
    if (resumeTimerRef.current) { clearTimeout(resumeTimerRef.current); resumeTimerRef.current = null }  // กันเด้งกลับไปสแกนทับหน้า "ยกเลิกแล้ว"
    setUndoing(true)
    try {
      // ‼️ ใบเคลมต้องใช้ claim_scan_undo (sql/claim_scan_undo.sql) — scan_undo หาในตารางออเดอร์ เคลมจะขึ้น not_found
      const { data, error } = order.isClaim
        ? await supabase.rpc('claim_scan_undo', { p_claim_id: order.id })
        : await supabase.rpc('scan_undo', {
            p_order_id: order.id,
            p_scanned_term: order.order_number || '',
          })
      if (error) { setMsg(error.message); setPhase('error') }
      else if (!data?.ok) { setMsg(data?.result === 'no_scan' ? 'ไม่พบรายการสแกนให้ยกเลิก' : String(data?.result || 'ยกเลิกไม่สำเร็จ')); setPhase('error') }
      else {
        setOrder((o: any) => o ? { ...o, order_status: data.status } : o); setPhase('undone')
        // ยกเลิกคนที่ตัด → เฉลี่ยเมตรใหม่ให้คนที่เหลือ (ไม่งั้นยอดรวมของออเดอร์นี้จะขาดไปส่วนหนึ่ง)
        if (tech?.stageKey === 'cut') splitCut(scanNoOf(order), order.items, !!order.isClaim)
      }
    } catch (e: any) {
      setMsg(e?.message || String(e)); setPhase('error')
    }
    setUndoing(false)
  }

  function saveLogin() {
    if (!staff || !pickStage) return
    localStorage.setItem(LS_KEY, JSON.stringify({ code: staff.code, name: `${staff.nickname || staff.code} (${staff.code})`, stageKey: pickStage }))
    setTech(loadTech())
  }

  // กด "เปลี่ยน" — กลับไปหน้าเลือกแผนก (ชื่อเปลี่ยนไม่ได้แล้ว ยึดตามคนที่ล็อกอิน)
  function logout() {
    const s = scannerRef.current
    if (s) { try { s.stop().catch(() => {}) } catch {} }
    setTech(null); startedRef.current = false; setCamState('idle')
    setPickStage('')
  }

  if (!ready) return <div style={centerWrap}><div style={{ opacity: 0.6 }}>กำลังโหลด…</div></div>

  // ตัวอย่างกล่องยืนยันจัดส่ง — เฉพาะตอนรัน localhost (next dev) · /scan?demoShipConfirm=1 · ไม่บันทึกอะไร
  if (DEMO_SHIP_CONFIRM) return <div style={centerWrap}><div style={{ opacity: 0.6 }}>ตัวอย่างกล่องยืนยัน (ไม่บันทึกอะไร)</div>{shipDialog}</div>

  // ---------- ตั้งค่าครั้งแรก: เหลือแค่เลือกแผนก ----------
  if (!tech) {
    // ยังไม่ได้ล็อกอินด้วยรหัสพนักงาน (เช่นเข้าด้วยรหัสร้าน) → สแกนไม่ได้ เพราะไม่รู้ว่าใครสแกน
    if (!staff) return (
      <div style={centerWrap}>
        <div style={card}>
          <h1 style={{ fontSize: 22, fontWeight: 800, marginBottom: 6 }}>เข้าระบบด้วยรหัสพนักงานก่อน</h1>
          <p style={{ fontSize: 14, color: '#666', marginBottom: 20 }}>
            ชื่อผู้สแกนยึดตามคนที่ล็อกอิน ไม่ต้องเลือกชื่อเองแล้ว —
            ตอนนี้เครื่องนี้เข้าด้วยรหัสร้าน กรุณาออกแล้วเข้าใหม่ด้วย <b>รหัสพนักงาน + วันเดือนที่เริ่มงาน</b> ของตัวเอง
          </p>
          <a href="/login?from=%2Fscan" style={{ display: 'block', padding: 14, borderRadius: 12, background: '#2563eb', color: '#fff', fontSize: 16, fontWeight: 700, textDecoration: 'none' }}>ไปหน้าเข้าสู่ระบบ</a>
        </div>
        <HubButton dark />
      </div>
    )
    return (
      <div style={centerWrap}>
        <div style={card}>
          <h1 style={{ fontSize: 22, fontWeight: 800, marginBottom: 4 }}>เลือกแผนก</h1>
          <p style={{ fontSize: 14, color: '#666', marginBottom: 18 }}>สแกนในชื่อ <b style={{ color: '#1a1a1a' }}>{staff.nickname || staff.code}</b> <span style={{ color: '#2563eb' }}>({staff.code})</span></p>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 22 }}>
            {[...STAGES, ...SPECIAL_STAGES].map(s => (
              <button key={s.key} onClick={() => setPickStage(s.key)}
                style={{ padding: 14, borderRadius: 12, border: pickStage === s.key ? '2px solid #2563eb' : '1px solid #ccc', background: pickStage === s.key ? '#eff6ff' : '#fff', cursor: 'pointer', fontSize: 16, fontWeight: 700, color: '#1a1a1a' }}>
                {s.label}<div style={{ fontSize: 11, fontWeight: 400, color: '#888' }}>→ {s.status}</div>
              </button>
            ))}
          </div>
          <button onClick={saveLogin} disabled={!pickStage}
            style={{ width: '100%', padding: 14, borderRadius: 12, border: 'none', background: !pickStage ? '#c7c7c7' : '#2563eb', color: '#fff', fontSize: 16, fontWeight: 700, cursor: !pickStage ? 'not-allowed' : 'pointer' }}>บันทึก</button>
        </div>
        <HubButton dark />
      </div>
    )
  }

  const stage = resolveStage(overrideKey || tech.stageKey)
  const stageColor = '#2563eb'
  // งานเคลมใช้ช่องรูปชุดเดียวกับออเดอร์ (เก็บลง claims.photos แทน packing_photos)
  const slots = UPLOAD_SLOTS[overrideKey || tech.stageKey] ?? []
  // อัพรูปได้เมื่อเจอออเดอร์แล้ว (done หรือ already — เผื่อสแกนซ้ำเพื่อเพิ่มรูป)
  const canUpload = slots.length > 0 && (phase === 'done' || phase === 'already' || phase === 'joined') && order?.id

  // ---------- โหมดลิงก์ (มาจากแอปกล้องของเครื่อง) ----------
  if (urlOrder || urlId) {
    return (
      <div style={centerWrap}>
        <div style={card}>
          <Identity tech={tech} stageLabel={stage?.label} onLogout={logout} />
          <Result phase={phase} order={order} msg={msg} stage={stage} onUndo={order?.isClaim ? undefined : undoScan} undoing={undoing} />
          {canUpload && <PhotoUpload slots={slots} uploading={uploading} counts={uploadedCnt} err={uploadErr} onPick={pickPhoto} photos={photos} delBusy={delBusy} onDelete={deletePhoto} />}
          <a href="/scan" style={{ display: 'inline-block', marginTop: 18, color: stageColor, fontSize: 14, fontWeight: 600 }}>เปิดกล้องสแกนต่อ →</a>
        </div>
        {preview && <PhotoPreview preview={preview} onCancel={cancelPreview} onConfirm={confirmPreview} />}
        <HubButton dark />
      </div>
    )
  }

  // ---------- โหมดสแกนในแอป ----------
  const showOverlay = phase !== 'scanning' && phase !== 'barcode'
  return (
    <div style={wrap}>
      <div style={{ width: '100%', maxWidth: 480, padding: '14px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
        <div style={{ textAlign: 'left', fontSize: 13 }}>
          <div style={{ fontWeight: 700 }}>{tech.name}</div>
          <div style={{ color: '#7dd3fc' }}>แผนก {stage?.label} → {stage?.status}</div>
        </div>
        {/* ปุ่มเครื่องมืออยู่ในแถบนี้ ไม่ลอยทับกล้อง/แผงสแกนเลขพัสดุที่กินพื้นที่ล่างจอ */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <HubButton dark inline />
          <button onClick={logout} style={{ border: '1px solid rgba(255,255,255,0.25)', background: 'transparent', color: '#fff', borderRadius: 8, padding: '6px 12px', fontSize: 12, cursor: 'pointer' }}>เปลี่ยน</button>
        </div>
      </div>

      <div style={{ position: 'relative', width: '100%', maxWidth: 480, flex: 1 }}>
        <div id="qr-reader" style={{ width: '100%' }} />

        {camState !== 'on' && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
            {camState === 'error' ? (
              <>
                <div style={{ fontSize: 44, marginBottom: 10 }}>📷</div>
                <p style={{ fontSize: 14, color: '#fca5a5', marginBottom: 14 }}>เปิดกล้องไม่ได้ — โปรดอนุญาตให้เว็บใช้กล้อง<br /><span style={{ fontSize: 12, color: '#94a3b8' }}>{camErr}</span></p>
                <button onClick={() => { startedRef.current = false; startCamera() }} style={{ background: '#2563eb', color: '#fff', border: 'none', borderRadius: 12, padding: '12px 24px', fontSize: 15, fontWeight: 700, cursor: 'pointer' }}>ลองอีกครั้ง</button>
              </>
            ) : (
              <>
                <div style={{ fontSize: 44, marginBottom: 10 }}>📷</div>
                <button onClick={() => { startedRef.current = false; startCamera() }} style={{ background: '#2563eb', color: '#fff', border: 'none', borderRadius: 12, padding: '14px 28px', fontSize: 16, fontWeight: 700, cursor: 'pointer' }}>
                  {camState === 'starting' ? 'กำลังเปิดกล้อง…' : 'แตะเพื่อเปิดกล้อง'}
                </button>
              </>
            )}
          </div>
        )}

        {camState === 'on' && !showOverlay && phase !== 'barcode' && (
          <div style={{ position: 'absolute', bottom: 20, left: 0, right: 0, textAlign: 'center', fontSize: 15, color: '#fff', textShadow: '0 1px 4px #000' }}>
            จ่อ QR บนใบออเดอร์ให้อยู่ในกรอบ
          </div>
        )}

        {shipToast && phase === 'scanning' && (
          <div style={{ position: 'absolute', top: 16, left: 0, right: 0, display: 'flex', justifyContent: 'center', pointerEvents: 'none' }}>
            <div style={{ background: '#5F7F5A', color: '#fff', borderRadius: 10, padding: '8px 18px', fontSize: 14, fontWeight: 700, boxShadow: '0 4px 16px rgba(0,0,0,0.4)' }}>{shipToast}</div>
          </div>
        )}

        {/* โหมดสแกนบาร์โค้ดเลขพัสดุ — กล้องยังเปิดอยู่ แผงคุมอยู่ด้านล่าง */}
        {phase === 'barcode' && (
          <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, background: 'rgba(11,18,32,0.95)', borderTop: '1px solid rgba(255,255,255,0.15)', padding: '14px 16px 18px', textAlign: 'left' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 2 }}>
              <div style={{ fontSize: 15, fontWeight: 800, color: '#7dd3fc' }}>
                📦 สแกน{symbol === 'barcode' ? 'บาร์โค้ด' : ' QR'}เลขพัสดุ
              </div>
              {/* ใบปะหน้าบางเจ้าเป็นบาร์โค้ด บางเจ้าเป็น QR — เลือกได้เอง (จำค่าไว้ให้) */}
              <div style={{ display: 'flex', gap: 4, background: 'rgba(255,255,255,0.10)', borderRadius: 980, padding: 3 }}>
                {([['QR', 'qr'], ['บาร์โค้ด', 'barcode']] as [string, 'qr' | 'barcode'][]).map(([label, val]) => (
                  <button key={val} onClick={() => switchSymbol(val)}
                    style={{ border: 'none', borderRadius: 980, padding: '4px 12px', fontSize: 12, fontWeight: 700, cursor: 'pointer', background: symbol === val ? '#2563eb' : 'transparent', color: symbol === val ? '#fff' : '#cbd5e1' }}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 10 }}>
              ออเดอร์ <b style={{ color: '#fff' }}>{shipRef.current?.orderNumber || order?.customer_name || ''}</b> — จ่อ{symbol === 'barcode' ? 'บาร์โค้ด' : ' QR'}บนใบปะหน้าทีละกล่อง มีหลายกล่องสแกนต่อได้เลย
            </div>
            {shipNos.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                {shipNos.map(x => (
                  <span key={x.no} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#5F7F5A', color: '#fff', borderRadius: 8, padding: '4px 6px 4px 10px', fontSize: 12, fontWeight: 700 }}>
                    ✓ {x.no}
                    <select value={x.carrier} onChange={e => setShipCarrier(x.no, e.target.value)}
                      style={{ border: 'none', borderRadius: 6, background: 'rgba(255,255,255,0.25)', color: '#fff', fontSize: 11, fontWeight: 600, padding: '2px 4px', outline: 'none', cursor: 'pointer' }}>
                      {CARRIER_OPTIONS.map(c => <option key={c} value={c} style={{ color: '#111' }}>{c}</option>)}
                    </select>
                    <button onClick={() => removeShipNo(x.no)} aria-label={`เอา ${x.no} ออก`}
                      style={{ border: 'none', background: 'transparent', color: '#fff', fontSize: 14, lineHeight: 1, padding: '0 4px', cursor: 'pointer' }}>✕</button>
                  </span>
                ))}
              </div>
            )}
            {shipMsg && <div style={{ fontSize: 12, color: '#fbbf24', marginBottom: 8 }}>{shipMsg}</div>}

            {/* ใบไหนไม่มี QR / QR เลอะอ่านไม่ออก → พิมพ์เลขเองได้ ไม่ต้องกลับไปทำที่เว็บคอม */}
            <form onSubmit={e => { e.preventDefault(); if (addShipNo(shipTyped)) setShipTyped('') }}
              style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
              <input value={shipTyped} onChange={e => setShipTyped(e.target.value)} placeholder="พิมพ์เลขพัสดุเอง"
                autoComplete="off" autoCapitalize="characters" spellCheck={false}
                style={{ flex: 1, minWidth: 0, borderRadius: 10, border: '1px solid rgba(255,255,255,0.25)', background: 'rgba(255,255,255,0.08)', color: '#fff', padding: '10px 12px', fontSize: 14, outline: 'none' }} />
              <button type="submit" disabled={!shipTyped.trim()}
                style={{ borderRadius: 10, border: 'none', background: shipTyped.trim() ? '#2563eb' : '#475569', color: '#fff', padding: '0 16px', fontSize: 14, fontWeight: 700, cursor: shipTyped.trim() ? 'pointer' : 'not-allowed' }}>เพิ่ม</button>
            </form>

            <div style={{ display: 'flex', gap: 10 }}>
              <button onClick={() => finishBarcode(false)} disabled={shipSaving}
                style={{ flex: 1, padding: 12, borderRadius: 12, border: '1px solid rgba(255,255,255,0.3)', background: 'transparent', color: '#cbd5e1', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
                ข้าม
              </button>
              <button onClick={() => finishBarcode(true)} disabled={shipSaving || shipNos.length === 0}
                style={{ flex: 2, padding: 12, borderRadius: 12, border: 'none', background: shipNos.length === 0 ? '#475569' : '#5F7F5A', color: '#fff', fontSize: 15, fontWeight: 800, cursor: shipNos.length === 0 ? 'not-allowed' : 'pointer' }}>
                {shipSaving ? 'กำลังบันทึก…' : shipNos.length > 0 ? `บันทึก ${shipNos.length} เลข ✓` : 'ยังไม่มีเลขพัสดุ'}
              </button>
            </div>
          </div>
        )}

        {showOverlay && (
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(11,18,32,0.92)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, overflowY: 'auto' }}>
            <div style={{ ...card, maxWidth: 380 }}>
              <Result phase={phase} order={order} msg={msg} stage={stage} onUndo={order?.isClaim ? undefined : undoScan} undoing={undoing}
                joinInfo={joinInfo} onJoin={joinScan} onSkipJoin={resumeScan} joining={joining} />
              {canUpload && <PhotoUpload slots={slots} uploading={uploading} counts={uploadedCnt} err={uploadErr} onPick={pickPhoto} photos={photos} delBusy={delBusy} onDelete={deletePhoto} />}
              {/* หน้า 'already' ที่ยังรอตอบ "ลงชื่อช่วยไหม" ไม่ต้องมีปุ่มสแกนต่อ — ปุ่ม "ไม่ใช่" ทำหน้าที่นั้นแทน */}
              {['done', 'already', 'undone', 'error', 'joined'].includes(phase) && !(phase === 'already' && joinInfo && !joinInfo.mine) && (
                <button onClick={resumeScan} disabled={uploading !== null}
                  style={{ width: '100%', marginTop: 16, padding: 13, borderRadius: 12, border: 'none', background: uploading ? '#c7c7c7' : '#2563eb', color: '#fff', fontSize: 15, fontWeight: 700, cursor: uploading ? 'not-allowed' : 'pointer' }}>
                  สแกนต่อ →
                </button>
              )}
            </div>
          </div>
        )}

        {preview && <PhotoPreview preview={preview} onCancel={cancelPreview} onConfirm={confirmPreview} />}
      </div>

      {/* กล่องยืนยัน (ลบรูป) — ต้องอยู่ท้ายสุดเพื่อทับหน้าพรีวิวรูปเต็มจอ */}
      {confirmDialog}
      {shipDialog}
    </div>
  )
}

// หน้าเช็ครูปก่อนยืนยันอัพโหลด — เต็มจอ กดยืนยันค่อยอัพจริง / ไม่ใช่รูปนี้กดเลือกใหม่
function PhotoPreview({ preview, onCancel, onConfirm }: {
  preview: { url: string; label: string }
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(11,18,32,0.96)', zIndex: 10000, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ fontSize: 15, fontWeight: 800, color: '#7dd3fc', marginBottom: 4 }}>เช็ครูปก่อนอัพโหลด</div>
      <div style={{ fontSize: 13, color: '#94a3b8', marginBottom: 12 }}>{preview.label} — รูปถูกต้องไหม?</div>
      <img src={preview.url} alt="" style={{ maxWidth: '100%', maxHeight: '58dvh', borderRadius: 12, boxShadow: '0 10px 40px rgba(0,0,0,0.5)' }} />
      <div style={{ display: 'flex', gap: 10, marginTop: 18, width: '100%', maxWidth: 400 }}>
        <button onClick={onCancel}
          style={{ flex: 1, padding: 13, borderRadius: 12, border: '1px solid rgba(255,255,255,0.35)', background: 'transparent', color: '#cbd5e1', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
          ✕ เลือกใหม่
        </button>
        <button onClick={onConfirm}
          style={{ flex: 2, padding: 13, borderRadius: 12, border: 'none', background: '#5F7F5A', color: '#fff', fontSize: 15, fontWeight: 800, cursor: 'pointer' }}>
          ✓ ยืนยันอัพโหลด
        </button>
      </div>
    </div>
  )
}

// ปุ่มถ่าย/เลือกรูปอัพโหลด — อัพซ้ำได้หลายรูปต่อช่อง + รูปที่อัพแล้วของออเดอร์ (ลบได้)
function PhotoUpload({ slots, uploading, counts, err, onPick, photos, delBusy, onDelete }: {
  slots: { tag: string; label: string }[]
  uploading: string | null
  counts: Record<string, number>
  err: string
  onPick: (file: File, tag: string) => void
  photos: string[]
  delBusy: string | null
  onDelete: (url: string) => void
}) {
  // Android หลายรุ่นเปิดแค่อัลบั้มถ้าไม่ใส่ capture → แยกปุ่มเฉพาะ Android (ตรวจหลังโหลดหน้า กัน hydration ไม่ตรง)
  const [android, setAndroid] = useState(false)
  const [menu, setMenu] = useState<string | null>(null)   // ช่องที่เปิดตัวเลือก ถ่ายรูป/อัลบั้ม อยู่ (Android)
  // รูปที่เปิดดูเต็มจอ — ลบได้จากในนั้นเท่านั้น (ปุ่ม ✕ มุมรูปจิ๋วกดโดนง่าย user ขอเอาออก 29ก.ย.69)
  // ลบสำเร็จ = url หายจาก photos → ตัวดูรูปปิดเอง
  const [view, setView] = useState<string | null>(null)
  const shown = view && photos.includes(view) ? view : null
  useEffect(() => { setAndroid(/android/i.test(navigator.userAgent)) }, [])
  return (
    <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid #eee', textAlign: 'left' }}>
      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8, color: '#1a1a1a' }}>📷 อัพโหลดรูป</div>
      <div style={{ display: 'grid', gap: 8 }}>
        {slots.map(s => {
          const done = counts[s.tag] || 0
          const busy = uploading === s.tag
          return (
            // ไอโฟน = ปุ่มเดียว (ระบบให้เลือกถ่ายรูป/อัลบั้มเองอยู่แล้ว) · แอนดรอยด์ = แยกปุ่มถ่ายรูป/อัลบั้ม
            !android ? (
              <label key={s.tag} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', border: done ? '1.5px solid #5F7F5A' : '1.5px dashed #94a3b8', background: done ? '#f0fdf4' : '#f8fafc', borderRadius: 12, padding: '12px 14px', cursor: busy ? 'wait' : 'pointer', fontSize: 14, fontWeight: 600, color: '#1a1a1a' }}>
                {/* ไม่ใส่ capture → มือถือให้เลือกได้ทั้งถ่ายใหม่และรูปในเครื่อง */}
                <input type="file" accept="image/*" disabled={busy} style={{ display: 'none' }}
                  onChange={e => { const f = e.target.files?.[0]; if (f) onPick(f, s.tag); e.target.value = '' }} />
                <span>{busy ? '⏳ กำลังอัพโหลด…' : s.label}</span>
                <span style={{ fontSize: 12, color: done ? '#5F7F5A' : '#94a3b8', fontWeight: 700 }}>
                  {done > 0 ? `✓ ${done} รูป · เพิ่มอีก` : 'ถ่าย/เลือกรูป'}
                </span>
              </label>
            ) : (
              // หน้าตาเหมือนไอโฟน — กดแล้วเด้งตัวเลือก คลังรูปภาพ / ถ่ายรูป ใต้ช่อง (คำเดียวกับเมนูไอโฟน)
              <div key={s.tag}>
                <div onClick={() => !busy && setMenu(m => m === s.tag ? null : s.tag)}
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', border: done ? '1.5px solid #5F7F5A' : '1.5px dashed #94a3b8', background: done ? '#f0fdf4' : '#f8fafc', borderRadius: 12, padding: '12px 14px', cursor: busy ? 'wait' : 'pointer', fontSize: 14, fontWeight: 600, color: '#1a1a1a' }}>
                  <span>{busy ? '⏳ กำลังอัพโหลด…' : s.label}</span>
                  <span style={{ fontSize: 12, color: done ? '#5F7F5A' : '#94a3b8', fontWeight: 700 }}>
                    {done > 0 ? `✓ ${done} รูป · เพิ่มอีก` : 'ถ่าย/เลือกรูป'}
                  </span>
                </div>
                {menu === s.tag && !busy && (
                  <div style={{ marginTop: 6, border: '1px solid #e2e8f0', borderRadius: 12, overflow: 'hidden', background: '#fff', boxShadow: '0 6px 18px rgba(0,0,0,0.10)' }}>
                    {([['คลังรูปภาพ', false], ['ถ่ายรูป', true]] as const).map(([txt, cam], i) => (
                      <label key={txt} style={{ display: 'block', padding: '12px 14px', fontSize: 14, fontWeight: 600, color: '#1a1a1a', cursor: 'pointer', borderTop: i ? '1px solid #eef2f7' : 'none' }}>
                        <input type="file" accept="image/*" {...(cam ? { capture: 'environment' as const } : {})} style={{ display: 'none' }}
                          onChange={e => { const f = e.target.files?.[0]; setMenu(null); if (f) onPick(f, s.tag); e.target.value = '' }} />
                        {txt}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )
          )
        })}
      </div>
      {photos.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#475569', marginBottom: 6 }}>รูปในออเดอร์นี้ ({photos.length}) — แตะรูปเพื่อดู/ลบ</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            {photos.map(u => (
              <button key={u} onClick={() => setView(u)} aria-label="ดูรูปเต็ม"
                style={{ padding: 0, border: 'none', background: 'transparent', cursor: 'pointer', lineHeight: 0, WebkitTapHighlightColor: 'transparent' }}>
                <img src={u} alt="" style={{ width: '100%', height: 90, objectFit: 'cover', borderRadius: 10, display: 'block', opacity: delBusy === u ? 0.4 : 1 }} />
              </button>
            ))}
          </div>
        </div>
      )}
      {err && <p style={{ color: '#C0563F', fontSize: 12, marginTop: 8 }}>ไม่สำเร็จ: {err}</p>}
      {shown && (
        <PhotoViewer url={shown} onClose={() => setView(null)} onDelete={() => onDelete(shown)}
          title="รูปในออเดอร์นี้" subtitle={`รูปที่ ${photos.indexOf(shown) + 1} / ${photos.length}`}
          deleting={delBusy === shown} error={err ? `ไม่สำเร็จ: ${err}` : ''} />
      )}
    </div>
  )
}

function Identity({ tech, stageLabel, onLogout }: { tech: Tech; stageLabel?: string; onLogout: () => void }) {
  return (
    <div style={{ fontSize: 13, color: '#666', marginBottom: 16 }}>
      {tech.name} · แผนก <b style={{ color: '#1a1a1a' }}>{stageLabel}</b>
      <button onClick={onLogout} style={{ marginLeft: 8, border: 'none', background: 'transparent', color: '#2563eb', cursor: 'pointer', fontSize: 12, textDecoration: 'underline' }}>เปลี่ยน</button>
    </div>
  )
}

function Result({ phase, order, msg, stage, onUndo, undoing, joinInfo, onJoin, onSkipJoin, joining }: {
  phase: Phase; order: any; msg: string; stage: any; onUndo?: () => void; undoing?: boolean
  joinInfo?: { stage: string; people: string[]; mine: boolean } | null
  onJoin?: () => void; onSkipJoin?: () => void; joining?: boolean
}) {
  if (phase === 'working') return <div style={{ fontSize: 16, padding: '24px 0' }}>⏳ กำลังอัปเดต…</div>
  if (phase === 'done') return (
    <>
      <div style={{ fontSize: 54, marginBottom: 8 }}>✅</div>
      <h1 style={{ fontSize: 22, fontWeight: 800, marginBottom: 6, color: '#5F7F5A' }}>{order?.isClaim ? (order?.order_status || stage?.status) : stage?.status}</h1>
      <p style={{ fontSize: 15 }}>{order?.isClaim ? '' : 'ออเดอร์ '}<b>{order?.order_number}</b></p>
      <p style={{ fontSize: 14, color: '#666' }}>{order?.customer_name}</p>
      {onUndo && (
        <button onClick={onUndo} disabled={undoing}
          style={{ marginTop: 16, border: '1px solid #C0563F', background: undoing ? '#fca5a5' : '#fff', color: '#C0563F', borderRadius: 10, padding: '9px 18px', fontSize: 14, fontWeight: 700, cursor: undoing ? 'default' : 'pointer' }}>
          {undoing ? 'กำลังยกเลิก…' : 'ยกเลิก'}
        </button>
      )}
    </>
  )
  if (phase === 'undone') return (
    <>
      <div style={{ fontSize: 54, marginBottom: 8 }}>↩️</div>
      <h1 style={{ fontSize: 20, fontWeight: 800, marginBottom: 6, color: '#C0563F' }}>ยกเลิกการสแกนแล้ว</h1>
      <p style={{ fontSize: 15 }}>{order?.isClaim ? '' : 'ออเดอร์ '}<b>{order?.order_number}</b></p>
      <p style={{ fontSize: 14, color: '#666' }}>สถานะกลับเป็น: <b>{order?.order_status || 'รอดำเนินการ'}</b></p>
    </>
  )
  // สแกนซ้ำ = ส่วนใหญ่คือแบ่งงานกันทำหลายคนใน 1 ออเดอร์ → ถามก่อนว่าจะลงชื่อช่วยไหม (ไม่เดินสถานะให้เอง)
  if (phase === 'already') return (
    <>
      <div style={{ fontSize: 54, marginBottom: 8 }}>ℹ️</div>
      <h1 style={{ fontSize: 19, fontWeight: 800, marginBottom: 6, color: '#d97706' }}>ออเดอร์นี้สแกนไปแล้ว</h1>
      <p style={{ fontSize: 15 }}>{order?.isClaim ? '' : 'ออเดอร์ '}<b>{order?.order_number}</b></p>
      <p style={{ fontSize: 14, color: '#666' }}>{msg}</p>
      {joinInfo && joinInfo.people.length > 0 && (
        <p style={{ fontSize: 13, color: '#666', marginTop: 6 }}>
          ขั้น <b style={{ color: '#1a1a1a' }}>{joinInfo.stage}</b> สแกนโดย: {joinInfo.people.join(', ')}
        </p>
      )}
      {joinInfo?.mine ? (
        <p style={{ fontSize: 13, color: '#d97706', marginTop: 12, fontWeight: 700 }}>คุณลงชื่อขั้นนี้ไปแล้ว ไม่ต้องลงซ้ำ</p>
      ) : onJoin && (
        <>
          <p style={{ fontSize: 14, color: '#1a1a1a', marginTop: 14, fontWeight: 700 }}>
            คุณช่วยทำขั้น{joinInfo?.stage ? ` "${joinInfo.stage}" ` : ''}ของออเดอร์นี้ด้วยใช่ไหม?
          </p>
          <p style={{ fontSize: 12, color: '#888', marginTop: 2 }}>ยืนยันแล้วจะบันทึกชื่อคุณเพิ่ม (สถานะออเดอร์ไม่เปลี่ยน)</p>
          <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
            <button onClick={onSkipJoin} disabled={joining}
              style={{ flex: 1, padding: 12, borderRadius: 12, border: '1px solid #ccc', background: '#fff', color: '#555', fontSize: 14, fontWeight: 700, cursor: 'pointer' }}>
              ไม่ใช่
            </button>
            <button onClick={onJoin} disabled={joining}
              style={{ flex: 2, padding: 12, borderRadius: 12, border: 'none', background: joining ? '#c7c7c7' : '#5F7F5A', color: '#fff', fontSize: 15, fontWeight: 800, cursor: joining ? 'default' : 'pointer' }}>
              {joining ? 'กำลังบันทึก…' : 'ยืนยัน ลงชื่อเพิ่ม'}
            </button>
          </div>
        </>
      )}
    </>
  )
  if (phase === 'joined') return (
    <>
      {/* ไม่มีอีโมจิหน้านี้ (ผู้ใช้สั่งเอาออก) — เว้นระยะบนแทนให้การ์ดไม่ดูชิดขอบ */}
      <h1 style={{ fontSize: 20, fontWeight: 800, margin: '10px 0 6px', color: '#5F7F5A' }}>บันทึกว่าช่วยทำแล้ว</h1>
      <p style={{ fontSize: 15 }}>{order?.isClaim ? '' : 'ออเดอร์ '}<b>{order?.order_number}</b></p>
      <p style={{ fontSize: 13, color: '#666', marginTop: 6 }}>
        ขั้น <b style={{ color: '#1a1a1a' }}>{joinInfo?.stage}</b> — {(joinInfo?.people ?? []).join(', ')}
      </p>
      {onUndo && (
        <button onClick={onUndo} disabled={undoing}
          style={{ marginTop: 16, border: '1px solid #C0563F', background: undoing ? '#fca5a5' : '#fff', color: '#C0563F', borderRadius: 10, padding: '9px 18px', fontSize: 14, fontWeight: 700, cursor: undoing ? 'default' : 'pointer' }}>
          {undoing ? 'กำลังยกเลิก…' : 'ยกเลิก'}
        </button>
      )}
    </>
  )
  if (phase === 'noorder') return (
    <>
      <div style={{ fontSize: 54, marginBottom: 8 }}>❓</div>
      <h1 style={{ fontSize: 19, fontWeight: 800, marginBottom: 6, color: '#C0563F' }}>ไม่พบออเดอร์</h1>
      <p style={{ fontSize: 14, color: '#666' }}>{order?.order_number || 'QR ไม่ถูกต้อง'}</p>
    </>
  )
  if (phase === 'error') return (
    <>
      <div style={{ fontSize: 54, marginBottom: 8 }}>⚠️</div>
      <h1 style={{ fontSize: 19, fontWeight: 800, marginBottom: 6, color: '#C0563F' }}>เกิดข้อผิดพลาด</h1>
      <p style={{ fontSize: 13, color: '#666' }}>{msg}</p>
    </>
  )
  return null
}

function ScanRouter() {
  const ap = (useSearchParams().get('ap') || '').trim()
  return ap ? <ApScan id={ap} /> : <ScanContent />
}

const shipLike = (k: string) => k === 'shipped'
const AP_SHIP_MSG = 'ออเดอร์นี้มาจากนัดหมายติดตั้ง (AP) — ติดตั้งเสร็จให้ช่างสแกน QR ของนัดหมาย ไม่ต้องสแกนจัดส่งที่ใบนี้ · ไม่ได้บันทึก'

export default function ScanPage() {
  return (
    <>
      <Suspense fallback={<div style={centerWrap}><div style={{ opacity: 0.6 }}>กำลังโหลด…</div></div>}>
        <ScanRouter />
      </Suspense>
    </>
  )
}
