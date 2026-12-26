'use client'

import NotifyBell from '@/components/NotifyBell'
import { useState, useEffect, useRef, useMemo, useCallback, type SetStateAction } from 'react'
import { flushSync } from 'react-dom'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { syncRows, byEntryDateDesc } from '@/lib/rowCache'
import { useResync, resyncOnReconnect } from '@/lib/useResync'
import { changedOnly } from '@/lib/changedOnly'
import { fetchAllRows } from '@/lib/fetchAll'
import { setPageCache, peekPageCache, useRestorePageCache } from '@/lib/pageCache'
import { formatItemLines, railKind, railSplit, railLayers, railIssues, normalizeRailColor, ITEM_FIELDS, ITEM_FIELD_OPTIONS, shownFields, ITEM_INSTALL_FIELDS, railNoField, itemFieldMissing, itemInputValue, buildItemSuggestions, fixHalfCm, emptyItem as emptyRawItem } from '@/lib/itemFormat'
import { railLink } from '@/lib/rail'
import { installSerial, formatSerial, matchSerial, serialNum } from '@/lib/serialNo'
import { AP_TECHS } from '@/lib/appointmentMeta'
import { activeInsOf, type ApCancelLog } from '@/lib/apCancel'
import { readStaffSession } from '@/lib/staffSession'
import { buildCustomerBook } from '@/lib/customerBook'
import CustomerPickStep from '@/components/CustomerPickStep'
import { TECH_OPTIONS, techClass, techColor } from '@/lib/techs'
import { OUTSIDE_PLATFORMS, PLATFORM_NAMES, PROD_STATUSES, INSTALL_STATUSES, PROD_STATUS_COLOR, matchQuickTab, inProduced, inferPlatform, effectiveDueDate, cmpDaysSort, cmpDeadlineSort, cmpColor, sameDay, type QuickTab } from '@/lib/orderTabs'
import { detectCarrier, CARRIER_OPTIONS } from '@/lib/carriers'
import { effShipping } from '@/lib/shipping'
import { thaiTrackStatus } from '@/lib/trackExtract'
import { syncOutsourcePO, markPOReceivedForOrders } from '@/lib/outsourceSync'
import { useInstallPhotos, photoSaveError } from '@/components/InstallPhotos'
import { ThemedSelect, SuggestInput } from '@/components/ItemInputs'
import ReadingNotice from '@/components/ReadingNotice'
import { fillFabricOnEdit } from '@/lib/fabrics'
import ProvinceSelect from '@/components/ProvinceSelect'
import { syncWorkStatus as syncWorkStatusExact } from '@/lib/workStatusSync'
import { recordAction, UNDO_SKIP } from '@/lib/history'
import { opUpdate, opInsert, opDelete } from '@/lib/historyOps'
import { prevOf } from '@/lib/trackedDb'
import { stampInsert, oeUpdate, oeInsert, instUpdate, instInsert, claimUpdate, stampActor } from '@/lib/adminActor'
import { useConfirm } from '@/components/ConfirmDialog'
import AnchoredMenu from '@/components/AnchoredMenu'
import { usePrintColumns, PrintColumnPicker, PrintScopePicker, printTableHtml, type PrintCol } from '@/components/PrintColumnPicker'
import { WORK_TYPE_OPTIONS, ZONES, TECHS as INST_TECHS, statusOptions, statusLabel, normStatus, INSTALL_COLUMNS, WORK_PILL_BG, INST_PILL_BG } from '@/lib/installMeta'
import { orderPatchFromInstall, installPatchFromOrder } from '@/lib/installOrderSync'
import { useStableView } from '@/lib/useStableView'
import { TH_MONTHS } from '@/lib/shopCalendar'
import { todayYmd, ymdLocal } from '@/lib/thaiDate'
import { parseMoney } from '@/lib/money'
// ข้อความใบออเดอร์ (คัดลอก/ใบปริ้นแบบฟอร์ม) อยู่ใน lib/orderPrint.ts — หน้าปฏิทินติดตั้งใช้ตัวเดียวกัน
import { formatOrderText, formatOrderHtml } from '@/lib/orderPrint'
import { feeOf, feeText, itemsPreview } from '@/lib/orderMoney'
import { takeSerialNumber } from '@/lib/serialCounter'
import { PlatformIcon, CourierIcon, INSTALL_ICON_PATH } from '@/components/BrandMark'
// ไอคอน+ชื่อประเภทงาน — ใช้ทั้งกล่องเลือกประเภทงาน และหัวฟอร์มกรอก
const TYPE_META: Record<'platform' | 'outside' | 'install', [string, string]> = {
  platform: ['งานแพลตฟอร์ม', 'M6 8.5h12l-1 11H7zM9.2 8.5V6.6a2.8 2.8 0 015.6 0v1.9'],
  outside: ['งานนอก', 'M20 12.2c0 3.3-3.6 6-8 6-.9 0-1.8-.1-2.6-.3L5 19.5l1.2-3A5.6 5.6 0 014 12.2c0-3.3 3.6-6 8-6s8 2.7 8 6z'],
  install: ['งานติดตั้ง', INSTALL_ICON_PATH],
}
import CreamSelect from '@/components/CreamSelect'
import CreamDate from '@/components/CreamDate'
import { pillBg, pillInk } from '@/components/OrderDetailModal'
import { READ_ONLY } from '@/lib/readOnly'
import { TaxInvoiceCell } from './TaxInvoice'
import { backdropClose } from '@/lib/backdrop'
import { qrDataUrl } from '@/lib/qr'

type Item = {
  type: string
  supply?: string         // แบบ: สั่งตัด / พร้อมส่ง — ไม่ระบุ = สั่งตัด
  floors: number | null
  rail_head: string       // หัวราง (ของรางตาไก่): หัวกระดุม / หัวกลมจุก / หัวกลมเรียบ
  pleat?: string          // จีบ (ของม่านจีบ): 1จีบ / 2จีบ / 3จีบ
  rail_color?: string     // สีราง: ลายไม้ / สัก / โอ๊ค / ขาว / ดำ
  opacity?: string        // ความทึบ (ม่านม้วน): 3% / 1% / Blackout
  model?: string          // รุ่น: Luxury,P-net (มุ้งจีบ) · ปกติ,RG (มุ้งนิรภัย) · STE,KACEE (มู่ลี่อลูมิเนียม)
  slat_size?: string      // ขนาดใบ (มู่ลี่): 16mm / 25mm / 35mm / 50mm
  hook_type?: string      // ชนิดตะขอ (ตะขอสั้น/ยาว/เพดาน) แยกช่องจากจำนวนจีบ
  eyelet_color?: string   // สีห่วงตาไก่ (เฉพาะม่านตาไก่): สีขาว สีดำ สีโอ๊ค สีสัก สีเงิน
  fabric_type: string     // Dimout / Blackout / ลินิน / ผ้าโปร่ง
  color_code: string
  color_name: string
  color_desc: string
  width: number | string
  height: number | string
  quantity: number | string
  unit: string
  hooks: string
  orientation?: string    // การวางผ้า เช่น "ขวางผ้า" — โชว์ต่อท้ายบรรทัดสีตามใบออเดอร์ต้นฉบับ
  fabric_split?: string   // แบ่งผ้า (ม่านผ้าทั่วไป): แยกกลาง / สไลด์เดี่ยว
  chemical?: string       // เคมี (เฉพาะม่านซ่อนหู): ใส่เคมี / ไม่ใส่เคมี
  weight_chain?: string   // โซ่ถ่วง: ว่าง = ไม่ได้ระบุ / ใส่โซ่ถ่วง / ไม่รับโซ่ถ่วง
  pull_side?: string      // ฝั่งดึง (ม่านพับ/มู่ลี่): ดึงซ้าย / ดึงขวา
  room?: string           // ห้อง/จุดติดตั้ง
  note: string
  outsource?: string      // สั่งนอกของรายการนี้ — ตอนบันทึกจะรวมทุกรายการไปลงคอลัมน์สั่งนอกของออเดอร์
  price?: number          // ราคาของรายการนี้ (ยอดทั้งบรรทัด) — มีเฉพาะตอนแปลงจากข้อความที่เขียนราคาแยกไว้
}

type StatusEvent = {
  status: string
  at: string
  by: string | null   // ใครทำ — ยังว่าง (null) จนกว่าจะเริ่มใช้ตัวสแกนเดือนหน้า
}

// พัสดุ 1 เลข = 1 รายการ — status/events เติมทีหลังจาก extension เช็คให้
type Shipment = {
  no: string
  carrier: string
  status: string                                    // ข้อความสถานะล่าสุด เช่น "กำลังนำส่ง"
  events: { time: string; desc: string }[] | null   // timeline ใหม่ → เก่า
  checked_at: string | null
}

// นัดหมาย AP แบบย่อ — ใช้เลือกตอนเพิ่มออเดอร์งานติดตั้ง + คอลัมน์ "มาจาก AP"
type ApLite = { id: string; serial_no: string | null; customer_name: string | null; platform: string | null; address: string | null; phone: string | null
  location_link: string | null; province: string | null; box: string; work_type: string; appointment_datetime: string | null }

type Entry = {
  id: string
  entry_date: string
  deadline: string
  shipping_datetime: string
  status: string
  admin_name: string
  technician: string
  customer_name: string
  order_number: string
  shipping_date: string
  is_urgent: boolean
  platform: string
  items: Item[] | null
  order_status: string
  courier: string
  is_installation: boolean
  appointment_id?: string | null   // ออเดอร์ IN มาจากนัดหมาย AP ไหน (sql/appointments_20261209.sql)
  quotation_no?: string | null     // เลขใบเสนอราคา FlowAccount ที่บอทดึงรายการมา
  export_to?: string | null        // ส่งออก: 'ลูกค้า' หรือชื่อช่าง
  is_dropoff: boolean
  dropoff_at?: string | null   // เวลาที่กด Drop-off (ต้องรัน sql/add_dropoff_at.sql) — ใช้จับใบที่ดรอปแล้วเกิน 24 ชม. แต่ยังไม่ติ๊กจัดส่ง
  installation_date: string
  install_time: string
  province: string
  phone: string
  location_link: string
  outsource: string
  outsource_at: string | null
  address: string
  install_status: string
  notes: string
  price: number | null
  payment_status: string
  deposit: number | null
  paid_amount: number | null   // ยอดที่ลูกค้าชำระมาแล้ว (กรอกเอง) — ที่เหลือ = ยอดทั้งหมด − ยอดนี้
  ship_fee?: number | null     // ค่าส่ง (งานนอก) · ค่าติดตั้ง (งานติดตั้ง) = รวมอยู่ในยอดทั้งหมดแล้ว แค่บอกว่าเท่าไหร่ (sql/add_order_fees.sql)
  install_fee?: number | null
  discount?: number | null     // ส่วนลด (บาท) — ยอดทั้งหมด = รายการ + ค่าส่ง/ค่าติดตั้ง − ส่วนลด (sql/add_order_discount.sql)
  order_assigned: string
  created_at: string
  updated_at: string
  shipped_at: string | null
  rail_packed: boolean
  rail_packed_at: string | null
  done_at: string | null
  printed_at: string | null
  status_history: StatusEvent[] | null
  shipments: Shipment[] | null
  // ยอดโอนจริงจากไฟล์ Income Shopee (sql/add_net_income.sql)
  net_income?: number | null
  net_income_at?: string | null
  // ใครทำ (sql/admin_activity.sql) — คนลงออเดอร์ตั้งครั้งเดียว, actor = คนบันทึกล่าสุด
  created_by_code?: string | null
  created_by_name?: string | null
  actor_code?: string | null
  actor_name?: string | null
  admin_code?: string | null
  last_content_at?: string | null
  // แถวที่ดึงมาจากหน้าเคลม (ตาราง claims) — ไม่ใช่ใบออเดอร์จริง แก้ได้เฉพาะสถานะ/งานเสร็จ/จัดส่ง/ปริ้น/หมายเหตุ
  claim_id?: string | null
  serial_no?: string | null      // เลขที่ใบ: งานนอก DR0001 · งานเคลม DM0001 (งานติดตั้งใช้ของ installations) — ดู lib/serialNo.ts
  entry_kind?: string | null     // ประเภทที่กดเลือกตอนเพิ่มรายการ — ใช้จัดแท็บเมื่อช่องแพลตฟอร์มว่าง (lib/orderTabs.ts)
  // ปักหมุดออเดอร์สำคัญ (sql/add_pinned_column.sql) — ลอยขึ้นบนสุดของทุกแท็บ เห็นร่วมกันทั้งทีม
  pinned?: boolean | null
  pinned_at?: string | null
  tax_invoice?: string | null   // ใบกำกับภาษีที่ลูกค้าขอ ข้อความอิสระ (sql/add_tax_invoice_20261218.sql)
}

// สถานะเคลม ↔ สถานะออเดอร์ (ต่างกันแค่หัวกับท้ายของสายงาน)
const CLAIM_TO_ORDER_STATUS: Record<string, string> = { 'รอของคืน': 'รอดำเนินการ', 'ส่งแล้ว': 'จัดส่งแล้ว' }
const ORDER_TO_CLAIM_STATUS: Record<string, string> = { 'รอดำเนินการ': 'รอของคืน', 'จัดส่งแล้ว': 'ส่งแล้ว', 'รอจัดส่ง': 'แพ็คแล้ว', 'รอติดตั้ง': 'แพ็คแล้ว' }
const isClaimEntry = (r: { claim_id?: string | null }) => !!r.claim_id

// แถวเคลม → หน้าตาแบบใบออเดอร์ (ใช้ตัวกรอง/การเรียง/คอลัมน์ชุดเดียวกับออเดอร์)
// แถวในปฏิทินติดตั้งที่ผูกกับใบออเดอร์ (เอามาโชว์ในแท็บงานติดตั้ง)
type InstMeta = {
  id: string
  work_type: string | null
  serial_no: string | null
  installation_status: string | null
  install_zone: string | null
  technician_type: string | null
}

type ClaimSource = {
  id: string; claim_date: string | null; deadline: string | null; channel: string | null
  customer_username: string | null; original_order_number: string | null; items: Item[] | null
  status: string | null; is_urgent: boolean | null; notes: string | null; courier: string | null
  printed_at: string | null; shipped_at: string | null; admin_name: string | null
  technician?: string | null
  estimated_price: number | null; created_at?: string | null; updated_at?: string | null
  pinned?: boolean | null; pinned_at?: string | null
  serial_no?: string | null
}
const claimToEntry = (c: ClaimSource): Entry => ({
  ...emptyForm(),
  id: c.id,
  claim_id: c.id,
  serial_no: c.serial_no ?? null,
  entry_date: c.claim_date,
  deadline: c.deadline,
  platform: `เคลม:${c.channel || 'หน้าร้าน'}`,
  customer_name: c.customer_username,
  order_number: c.original_order_number,
  items: c.items,
  order_status: CLAIM_TO_ORDER_STATUS[c.status ?? ''] ?? c.status ?? 'รอดำเนินการ',
  is_urgent: !!c.is_urgent,
  notes: c.notes,
  courier: c.courier,
  printed_at: c.printed_at,
  shipped_at: c.shipped_at,
  admin_name: c.admin_name,
  technician: c.technician ?? null,   // ช่างที่ลงไว้ในหน้าเคลม (แก้ที่หน้าเคลม)
  price: c.estimated_price,
  pinned: !!c.pinned,
  pinned_at: c.pinned_at ?? null,
  created_at: c.created_at ?? '',
  updated_at: c.updated_at ?? '',
} as Entry)

// รายการสินค้าใช้ชุดช่อง/ลำดับคอลัมน์กลางจาก lib/itemFormat.ts (ITEM_FIELDS) ร่วมกับหน้าปฏิทินงานติดตั้ง
const emptyItem = (): Item => emptyRawItem() as Item
// ช่องในกล่องเพิ่ม/แก้ออเดอร์ที่ยังไม่ได้กรอก → พื้นน้ำตาลอ่อน ขอบน้ำตาลแบรนด์ (สีตั้งใน globals.css ทั้งโหมดสว่าง/มืด)
const MISSING_STYLE: React.CSSProperties = { background: 'var(--missing-bg)', borderColor: 'var(--missing-border)' }

// รวมข้อความสั่งนอกจากทุกรายการ → ไว้ลงคอลัมน์สั่งนอกของออเดอร์
const itemsOutsourceText = (items: Item[]): string =>
  items.map(it => (it.outsource ?? '').trim()).filter(Boolean).join(', ')

const PLATFORMS = ['Tiktok','Tiktok-Chat','Shopee','Shopee-Chat','Lazada','Facebook','LineOA',
  'Lineส่วนตัวยุน','Lineส่วนตัวสู้','Lineส่วนตัวเฟิร์น','Lineส่วนตัวน็อต','หน้าร้าน',
  'เคลม:Shopee','เคลม:Lazada','เคลม:Tiktok','เคลม:Facebook','เคลม:หน้าร้าน',
  'เคลม:LineOA','เคลม:Lineส่วนตัวยุน','เคลม:Lineส่วนตัวสู้','เคลม:Lineส่วนตัวเฟิร์น','เคลม:Lineส่วนตัวน็อต']

const COURIERS = [
  'J&T Express',
  'LEX TH',
  'Standard Delivery - ส่งธรรมดาในประเทศ-SPX Express',
  'Standard Delivery - ส่งธรรมดาในประเทศ-Flash Express',
  'Standard Delivery - ส่งธรรมดาในประเทศ',
  'Standard Delivery Bulky - ส่งสินค้าขนาดใหญ่-Flash Express Bulky',
]

// ตัวเลือกในช่องแอดมิน (เลือกเอง) — user กำหนดรายชื่อชุดนี้เอง
// ‼️ คนละชุดกับ BONUS_ADMINS ใน lib/adminActor.ts (กลุ่มที่ระบบใส่ชื่อให้อัตโนมัติ)
const ADMINS = ['กาย', 'แพท', 'หนูนา', 'ติว', 'ยุน', 'ส้ม', 'เก๋', 'ช่างแพ็ค']
const TECHS = TECH_OPTIONS   // แก้รายชื่อช่างที่ lib/techs.ts (หน้าเคลมใช้ชุดเดียวกัน)

// ไฮไลต์ช่องที่ยังไม่ได้ลงข้อมูล (คอลัมน์แอดมิน/ช่าง) — ป้ายพีชครีมมุมมน อยู่ที่คลาส .ow-empty ใน app/globals.css

const TIMES = ['8:00','9:00','10:00','11:00','12:00','13:00','14:00','15:00','16:00','17:00','18:00']

function calcShipping(deadline: string, courier: string): string {
  if (!deadline || !courier) return '-'
  const d = new Date(deadline)
  const isFlash = courier.includes('Flash')
  d.setDate(d.getDate() - (isFlash ? 2 : 1))
  let time = '13:00:00'
  if (courier.includes('SPX Express') || courier === 'J&T Express' || courier === 'LEX TH') time = '15:00:00'
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()},${time}`
}

// ‼️ deadline (งานติดตั้ง/งานนอก) เป็น YYYY-MM-DD — new Date() ตรงๆ จะอ่านเป็น UTC เที่ยงคืน
//    (= 07:00 ไทย) แล้ว Math.ceil ปัดขึ้นอีก 1 วัน งานที่ต้องส่ง/ติดตั้งวันนี้เลยขึ้นว่า "1 วัน"
function daysRemaining(dateStr: string): number | null {
  if (!dateStr) return null
  let target: Date
  const dmy = dateStr.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/)
  const ymd = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (dmy) {
    target = new Date(parseInt(dmy[3]), parseInt(dmy[2]) - 1, parseInt(dmy[1]))
  } else if (ymd) {
    target = new Date(parseInt(ymd[1]), parseInt(ymd[2]) - 1, parseInt(ymd[3]))
  } else {
    target = new Date(dateStr)
  }
  const diff = target.getTime() - new Date().setHours(0, 0, 0, 0)
  const result = Math.ceil(diff / 86400000)
  return isNaN(result) ? null : result
}

// detectCarrier/CARRIER_OPTIONS ย้ายไป lib/carriers.ts (ใช้ร่วมกับหน้า /scan)
// เจ้าที่ extension เปิดแท็บดึงสถานะได้ — J&T มีสไลด์ captcha ต้องเปิดแท็บจริงให้คนเลื่อน 1 ครั้ง (active)
// SPX เรียก API ตรงได้ผ่าน /api/track-spx, ไปรษณีย์ไทยใช้ API ทางการผ่าน /api/track-thailandpost (Kerry เว็บกันหนัก อาจ timeout)
const EXT_CARRIERS = ['Flash Express', 'J&T Express', 'Kerry Express']
const API_CARRIERS: Record<string, string> = { 'SPX Express': '/api/track-spx', 'ไปรษณีย์ไทย': '/api/track-thailandpost' }
const isAutoCarrier = (c: string) => EXT_CARRIERS.includes(c) || c in API_CARRIERS

const CARRIER_TRACK_URL: Record<string, (no: string) => string> = {
  'Flash Express': no => `https://www.flashexpress.com/fle/tracking?se=${no}`,
  'SPX Express': no => `https://spx.co.th/track?${no}`,
  'ไปรษณีย์ไทย': no => `https://track.thailandpost.co.th/?trackNumber=${no}`,
  'J&T Express': no => `https://www.jtexpress.co.th/service/track?bills=${no}`,
  'Kerry Express': no => `https://th.kerryexpress.com/th/track/?track=${no}`,
  'Ninja Van': no => `https://www.ninjavan.co/th-th/tracking?id=${no}`,
}
const carrierTrackUrl = (sh: Shipment) =>
  CARRIER_TRACK_URL[sh.carrier]?.(sh.no) || `https://www.google.com/search?q=${encodeURIComponent(sh.no + ' เช็คพัสดุ')}`

// สี/ข้อความคอลัมน์วันที่เหลือ: เกินกำหนด+0 วัน = แดง (0 = ต้องจัดส่งวันนี้), 1-10 วัน = เหลือง, >10 วัน = เขียว
const daysLabel = (d: number) => d < 0 ? `เกิน ${Math.abs(d)} วัน` : d === 0 ? 'ต้องจัดส่งวันนี้' : `${d} วัน`
const daysColor = (d: number) => d <= 0 ? 'var(--red)' : d <= 10 ? '#C79A4B' : '#6F8F6A'

const emptyForm = (): Omit<Entry, 'id' | 'created_at' | 'updated_at' | 'shipping_datetime' | 'shipped_at' | 'rail_packed' | 'rail_packed_at' | 'done_at' | 'printed_at' | 'status_history' | 'shipments' | 'outsource_at' | 'install_status'> => ({
  entry_date: todayYmd(),
  deadline: '',
  status: 'อยู่ในกำหนด',
  admin_name: '',
  technician: '',
  customer_name: '',
  order_number: '',
  shipping_date: '',
  is_urgent: false,
  platform: '',
  items: null,
  order_status: 'รอดำเนินการ',
  courier: '',
  is_installation: false,
  is_dropoff: false,
  installation_date: '',
  install_time: '9:00',
  province: '',
  phone: '',
  address: '',
  location_link: '',
  outsource: '',
  notes: '',
  price: null,
  payment_status: 'ยังไม่ชำระ',
  deposit: null,
  paid_amount: null,
  order_assigned: 'รออัพเดท',
})

// PROD_STATUSES / INSTALL_STATUSES / PROD_STATUS_COLOR / OUTSIDE_PLATFORMS / matchQuickTab
// ย้ายไป lib/orderTabs.ts แล้ว — ใช้ร่วมกับหน้ามือถือ (/m/orders) จะได้ไม่กรองข้อมูลเพี้ยนจากกัน

const PAYMENT_STATUSES = ['ยังไม่ชำระ', 'มัดจำ', 'มัดจำ50%', 'ชำระครบ']
const PAYMENT_STATUS_COLOR: Record<string, string> = {
  'ยังไม่ชำระ': '#C79A4B',
  'มัดจำ': '#9A7BA0',
  'มัดจำ50%': '#6E8CA0',
  'ชำระครบ': '#6F8F6A',
}
const ORDER_ASSIGNED = ['รออัพเดท', 'แจ้งลงหน้าร้าน', 'พี่ฟอง', 'ช่างเชียงใหม่']
// ค่าที่ไม่อยู่ในตัวเลือก (เช่น "สรุปออเดอร์" ที่ติดมาจาก Google Sheet ก.ค.) = รออัพเดท — ไม่ให้โผล่เป็นตัวเลือกแปลกในตาราง (ชุดเดียวกับ OrderDetailModal)
const assignedOf = (v?: string | null) => ORDER_ASSIGNED.includes(v ?? '') ? (v as string) : 'รออัพเดท'

// คอลัมน์ที่ซ่อน/โชว์ได้ ต่อแต่ละแท็บ (คอลัมน์ checkbox เลือกแถว + ··· ซ่อนไม่ได้)
const COLUMN_DEFS: Record<string, { id: string; label: string }[]> = {
  all: [
    { id: 'days', label: 'วันผลิตที่เหลือ' }, { id: 'deadline', label: 'ต้องส่งภายใน' },
    { id: 'print', label: 'ปริ้น' },
    { id: 'customer', label: 'ลูกค้า' }, { id: 'platform', label: 'แพลตฟอร์ม' },
    { id: 'courier', label: 'บริษัทจัดส่ง' }, { id: 'status', label: 'สถานะงาน' },
    { id: 'done', label: 'งานเสร็จ' }, { id: 'shipped', label: 'จัดส่งแล้ว' },
    { id: 'rail', label: 'สถานะราง' },
    { id: 'notes', label: 'หมายเหตุ' }, { id: 'updated', label: 'แก้ไขล่าสุด' },
  ],
  platform: [
    { id: 'days', label: 'วันผลิตที่เหลือ' }, { id: 'shipping', label: 'ต้องส่งภายใน' },
    { id: 'print', label: 'ปริ้น' },
    { id: 'order_number', label: 'เลขคำสั่งซื้อ' }, { id: 'customer', label: 'ลูกค้า' },
    { id: 'price', label: 'ราคาสุทธิ' }, { id: 'items', label: 'รายการ' },
    { id: 'platform', label: 'แพลตฟอร์ม' }, { id: 'courier', label: 'บริษัทส่ง' },
    { id: 'pay_date', label: 'วันที่ชำระ' }, { id: 'ship_date', label: 'วันที่ต้องส่ง' },
    { id: 'admin', label: 'แอดมิน' }, { id: 'tech', label: 'ช่าง' },
    { id: 'status', label: 'สถานะงาน' }, { id: 'dropoff', label: 'Drop-off' },
    { id: 'done', label: 'งานเสร็จ' }, { id: 'shipped', label: 'จัดส่งแล้ว' },
    { id: 'rail', label: 'สถานะราง' }, { id: 'outsource', label: 'สั่งนอก' },
    { id: 'ship_address', label: 'ที่อยู่จัดส่งแยก' }, { id: 'taxinv', label: 'ใบกำกับภาษี' },
    { id: 'notes', label: 'หมายเหตุ' }, { id: 'updated', label: 'เวลาที่แก้ไข' },
  ],
  outside: [
    { id: 'days', label: 'วันผลิตที่เหลือ' }, { id: 'deadline', label: 'ต้องส่งภายใน' },
    { id: 'print', label: 'ปริ้น' },
    { id: 'serial', label: 'Serial' }, { id: 'customer', label: 'ลูกค้า' }, { id: 'platform', label: 'แพลตฟอร์ม' },
    { id: 'items', label: 'รายการ' }, { id: 'total', label: 'ยอดทั้งหมด' },
    { id: 'payment', label: 'ชำระ' }, { id: 'paid', label: 'ชำระแล้ว' },
    { id: 'paybefore', label: 'ยอดชำระก่อนจัดส่ง' },
    { id: 'assigned', label: 'ลงออเดอร์' }, { id: 'admin', label: 'แอดมิน' },
    { id: 'status', label: 'สถานะงาน' },
    { id: 'done', label: 'งานเสร็จ' }, { id: 'shipped', label: 'จัดส่งแล้ว' },
    { id: 'rail', label: 'สถานะราง' },
    { id: 'created', label: 'วันที่สร้าง' }, { id: 'outsource', label: 'สั่งนอก' },
    { id: 'address', label: 'ที่อยู่' }, { id: 'phone', label: 'เบอร์โทร' }, { id: 'taxinv', label: 'ใบกำกับภาษี' },
    { id: 'notes', label: 'หมายเหตุ' },
    { id: 'updated', label: 'แก้ไขล่าสุด' },
  ],
  install: INSTALL_COLUMNS,
}

// คอลัมน์รายการโชว์ได้ไม่เกินกี่บรรทัด (เกินนี้ขึ้น "+ อีก N รายการ" แทน แถวจะได้ไม่ยืด)
// ‼️ แถวทุกแท็บสูงเท่ากัน = 2 บรรทัด 56px (.ow-card tbody tr ใน globals.css) — ช่องไหนซ้อน 2 บรรทัด แถวจะสูงกว่าแถวอื่นทันที
// 11ต.ค.69 user ขอโชว์ทุกรายการในหน้าเดียว ไม่แบ่งหน้า — ยกเว้นแท็บจัดส่งแล้ว (4,000+ ใบ) หน้าละ 150
const SHIPPED_PAGE_SIZE = 150
const DEMO_LOCAL_TICKS = READ_ONLY   // โหมดอ่านอย่างเดียว (โคลน) ติ๊กบนจอได้แต่ไม่บันทึก · เว็บจริง = false

const isClaimRow = (platform: string | null | undefined) => (platform ?? '').startsWith('เคลม:')

// ปริ้นใบงานเกิน 24 ชม. แล้ว แต่สถานะผลิตยังไม่ขยับ (ยังเป็น "รอดำเนินการ")
const isPrintedPending = (r: Entry) => {
  if (!r.printed_at) return false
  if (r.order_status && r.order_status !== 'รอดำเนินการ') return false
  const t = new Date(r.printed_at).getTime()
  if (Number.isNaN(t)) return false
  return Date.now() - t >= 24 * 60 * 60 * 1000
}

const DAY_MS = 24 * 60 * 60 * 1000
const olderThanADay = (v: string | null | undefined) => {
  if (!v) return false
  const t = new Date(v).getTime()
  return !Number.isNaN(t) && Date.now() - t >= DAY_MS
}

// กด Drop-off ไปเกิน 24 ชม. แล้ว แต่ยังไม่ได้ติ๊กจัดส่ง (ของหลุดอยู่กับขนส่ง/ยังไม่ได้เอาไปส่งจริง)
// ‼️ is_dropoff ถูกใช้ซ้ำเป็นธง "ติดตั้งแล้ว" ของงานติดตั้ง → นับเฉพาะใบขายที่ไม่ใช่งานติดตั้ง/งานเคลม
// ‼️ dropoff_at ว่าง (ใบเก่าก่อนมีคอลัมน์นี้) → ถอยไปใช้ updated_at เพื่อให้ใบเก่ายังเตือนได้
const isDropoffPending = (r: Entry) => {
  if (!r.is_dropoff || r.is_installation || isClaimEntry(r)) return false
  if (r.order_status === 'จัดส่งแล้ว' || r.order_status === 'ยกเลิก') return false
  if (r.shipped_at) return false
  return olderThanADay(r.dropoff_at || r.updated_at)
}

// งานแพลตฟอร์มที่ค้างสถานะเดิมมาเกิน 24 ชม. — เวลาอ้างจากประวัติสถานะล่าสุด (status_history)
// ใบที่ยังไม่เคยขยับสถานะเลย ใช้ updated_at/created_at แทน
const statusSince = (r: Entry) => {
  const h = Array.isArray(r.status_history) ? r.status_history : []
  return h.length ? h[h.length - 1]?.at : (r.updated_at || r.created_at)
}
// วันเวลาที่สแกนเข้าสถานะปัจจุบัน (โชว์ใต้ป้ายสถานะ) — อ่านจาก status_history ที่ RPC scan_advance เขียนไว้
// หาครั้งแรกสุดที่เข้าสถานะนี้ (ไล่จากท้ายย้อนขึ้นไปจนสถานะเปลี่ยน)
const statusScanAt = (r: Entry) => {
  const cur = r.order_status || ''
  const h = Array.isArray(r.status_history) ? r.status_history : []
  let at: string | null = null
  for (let i = h.length - 1; i >= 0; i--) {
    if (h[i]?.status !== cur) break
    if (h[i]?.at) at = h[i].at
  }
  if (!at) return ''
  const d = new Date(at)
  if (isNaN(d.getTime())) return ''
  return `${d.toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })} ${d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}`
}

const isStatusStale = (r: Entry) => {
  if (r.is_installation || isClaimEntry(r)) return false
  if (!PLATFORM_NAMES.includes(r.platform ?? '')) return false
  if (r.order_status === 'จัดส่งแล้ว' || r.order_status === 'ยกเลิก') return false
  return olderThanADay(statusSince(r))
}

// สถานะติดตั้ง: แถวเก่าที่ติ๊ก checkbox ไว้ (is_dropoff) ให้ถือเป็น "ติดตั้งแล้ว"
const installStatusOf = (r: Entry) => r.install_status || (r.is_dropoff ? 'ติดตั้งแล้ว' : '')
const INSTALL_STATUS_OPTIONS = ['ติดตั้งแล้ว', 'ติดตั้ง50%']
// พื้นป้าย "งาน" / "สถานะ" ของแท็บงานติดตั้ง — โทนพาสเทลชุดเดียวกับ PILL_BG ของหน้าภาพรวม (components/OrderDetailModal.tsx)
// ตัวหนังสือใช้ #6B4326 หนา 700 เหมือนป้ายสถานะงาน (.dn-pill)
const linkHref = (l: string) => /^https?:\/\//i.test(l) ? l : `https://${l}`

// แถวที่ id ซ้ำ เก็บอันแรกไว้ (ไม่มีซ้ำ = คืนอาร์เรย์เดิม)
function uniqById<T extends { id: string }>(rs: T[]): T[] {
  const seen = new Set<string>()
  const out = rs.filter(r => (seen.has(r.id) ? false : (seen.add(r.id), true)))
  return out.length === rs.length ? rs : out
}

export default function OrderWorkspace({ scope = 'orders' }: { scope?: 'orders' | 'claims' }) {
  const router = useRouter()
  const selectAllRef = useRef<HTMLInputElement>(null)
  const modalDownOnBackdrop = useRef(false)
  const tableCardRef = useRef<HTMLDivElement>(null)
  // เปิดหน้าซ้ำ → โชว์ข้อมูลรอบก่อนทันที แล้ว load() ดึงของใหม่เบื้องหลัง (stale-while-revalidate)
  const cached = peekPageCache<{ rows: Entry[]; sortOrder: string[] }>('order_entries')
  const [rows, setRowsRaw] = useState<Entry[]>(() => uniqById(cached?.rows ?? []))
  // ‼️ 13ก.ย.69 (ของจริง f59bd24) ออเดอร์ขึ้นซ้ำ 2-4 แถว (ลบอันเดียวหายหมด เพราะ id เดียวกัน): realtime INSERT มาถึงระหว่างรอ
  //    syncInstallation/อัปรูป แล้วหน้าต่างเพิ่มออเดอร์ต่อท้ายใบเดิมซ้ำอีกรอบ → ทุกครั้งที่ตั้งค่าแถว ตัด id ซ้ำทิ้ง
  const setRows = useCallback((u: SetStateAction<Entry[]>) =>
    setRowsRaw(prev => uniqById(typeof u === 'function' ? u(prev) : u)), [])
  // แถวไม่เด้งหนีตอนติ๊ก/เปลี่ยนสถานะ — กรอง+เรียงด้วย stable() แต่แสดงผลด้วย live() (ดู lib/useStableView.ts)
  const { snapshot, stable, live } = useStableView<Entry>(rows)
  const [loading, setLoading] = useState(!cached)
  const [modal, setModal] = useState<{ mode: 'add' | 'edit'; data: Partial<Entry> } | null>(null)
  // ค่าของใบตอนกดเปิดแก้ไข — บันทึกแล้วส่งเฉพาะช่องที่ต่างจากนี้ (ดู saveInner)
  const editOrigRef = useRef<Entry | null>(null)
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [error, setError] = useState('')
  // กล่องยืนยันของเว็บเอง (ไม่ใช้ window.confirm — ดูเหตุผลใน components/ConfirmDialog.tsx)
  const { ask, confirmDialog } = useConfirm()
  const [platformFilters, setPlatformFilters] = useState<string[]>([])
  const [courierFilters, setCourierFilters] = useState<string[]>([])
  const [urgentFilter, setUrgentFilter] = useState<boolean | null>(null)
  const [adminFilters, setAdminFilters] = useState<string[]>([])
  const [techFilters, setTechFilters] = useState<string[]>([])
  const [shippingDateFrom, setShippingDateFrom] = useState('')
  const [shippingDateTo, setShippingDateTo] = useState('')
  const [month, setMonth] = useState('all')   // เดือนของวันที่รับออเดอร์: 'all' | 'YYYY-MM' | 'none'
  const [openFilter, setOpenFilter] = useState<'platform' | 'courier' | 'status' | 'admin' | 'tech' | 'shipping' | 'urgent' | 'install' | 'days' | 'updated' | 'out-days' | 'out-deadline' | 'out-platform' | 'out-payment' | 'out-assigned' | 'out-admin' | 'out-status' | 'out-done' | 'out-installed' | 'out-updated' | 'out-created' | 'pay-date' | 'ship-date' | 'items' | 'out-items' | null>(null)
  const [daysSort, setDaysSort] = useState<'asc' | 'desc' | null>('asc')
  const [sortOrder, setSortOrder] = useState<string[]>(cached?.sortOrder ?? [])
  useRestorePageCache<{ rows: Entry[]; sortOrder: string[] }>(cached ? null : 'order_entries', c => { setRows(c.rows ?? []); setSortOrder(c.sortOrder ?? []); setLoading(false) })   // แคชใน localStorage เติมหลัง mount (lib/pageCache.ts)
  const [updatedSort, setUpdatedSort] = useState<'asc' | 'desc' | null>(null)
  // เรียงตามวันที่สร้าง/วันที่ชำระ (entry_date) — ใช้ร่วมกันทุกแท็บ ทับการเรียงแบบอื่นเมื่อเลือกไว้
  const [createdSort, setCreatedSort] = useState<'asc' | 'desc' | null>(null)
  // เรียงตามวันที่ต้องส่ง (deadline) — แท็บงานแพลตฟอร์ม
  const [shipDateSort, setShipDateSort] = useState<'asc' | 'desc' | null>(null)
  const [outDaysSort, setOutDaysSort] = useState<'asc' | 'desc' | null>('asc')
  // เรียงตามรหัสสีผ้า (ปุ่มหัวคอลัมน์ "รายการ") — ไม่สนวันที่ต้องส่ง ทับการเรียงอื่นทั้งหมด
  const [colorSort, setColorSort] = useState<'asc' | 'desc' | null>(null)
  const [outUpdatedSort, setOutUpdatedSort] = useState<'asc' | 'desc' | null>(null)
  const [outDeadlineFrom, setOutDeadlineFrom] = useState('')
  const [outDeadlineTo, setOutDeadlineTo] = useState('')
  const [outPlatformFilters, setOutPlatformFilters] = useState<string[]>([])
  const [outPaymentFilters, setOutPaymentFilters] = useState<string[]>([])
  const [outAssignedFilters, setOutAssignedFilters] = useState<string[]>([])
  const [outAdminFilters, setOutAdminFilters] = useState<string[]>([])
  const [outStatusFilters, setOutStatusFilters] = useState<string[]>([])
  const [outDoneFilter, setOutDoneFilter] = useState<boolean | null>(null)
  const [outInstalledFilter, setOutInstalledFilter] = useState<boolean | null>(null)
  const [outFilterPos, setOutFilterPos] = useState<{top: number; left: number} | null>(null)
  const [rowPlatformDropdown, setRowPlatformDropdown] = useState<{id: string; pos: {top: number; left: number}} | null>(null)
  const [modalTab, setModalTab] = useState<'form' | 'paste' | 'file'>('form')
  const [fileDragOver, setFileDragOver] = useState(false)
  const [quoteDragOver, setQuoteDragOver] = useState(false)   // ลาก PDF ใบเสนอราคามาวางในกล่องเพิ่มงานนอก/ติดตั้ง
  const [fileParseError, setFileParseError] = useState('')
  const [pasteCol1, setPasteCol1] = useState('')
  const [pasteCol2, setPasteCol2] = useState('')
  const [pasteCol3, setPasteCol3] = useState('')
  const [pasteCol4, setPasteCol4] = useState('')
  const [pasteCol5, setPasteCol5] = useState('')
  const [pasteCol6, setPasteCol6] = useState('')
  const [pasteCol7, setPasteCol7] = useState('')
  const [pasteCol8, setPasteCol8] = useState('')
  const [pasteCol9, setPasteCol9] = useState('') // เวลาส่งสินค้า (Shopee) → ใช้เป็นวันที่จัดส่งแล้ว
  const [pasteRows, setPasteRows] = useState<{ paymentDate: string; deadline: string; orderNumber: string; price: number; customerName: string; courier: string; orderStatus: string; isDuplicate: boolean; isDropoff: boolean; shippedDate: string }[]>([])
  const [pasteSaving, setPasteSaving] = useState(false)
  // ไฟล์ Income Shopee (ยอดโอนจริงหลังหักค่าธรรมเนียมครบ) — drop ช่องเดียวกับไฟล์ออเดอร์ ตรวจแยกอัตโนมัติ
  const [incomeRows, setIncomeRows] = useState<{ orderNumber: string; amount: number; payoutDate: string; matchedId: string | null; hasIncome: boolean }[]>([])
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [modalItems, setModalItems] = useState<Item[]>([])
  // fee = แถว "+ ค่าส่ง/ค่าติดตั้ง" ท้ายรายการ (เฉพาะงานนอก/งานติดตั้ง) — val เป็นข้อความในช่อง, orig = ค่าเดิมไว้เทียบว่าแก้ไหม
  const [itemsModal, setItemsModal] = useState<{ id: string; items: Item[]; instId: string | null; isInst?: boolean; fee?: { key: 'ship_fee' | 'install_fee'; label: string; val: string; orig: string } | null; disc?: { val: string; orig: string } | null } | null>(null)
  // คำแนะนำในช่องรายการสินค้า = คำที่เคยลงในออเดอร์ที่โหลดอยู่ (ไม่ดึงฐานเพิ่ม)
  const itemSuggest = useMemo(() => buildItemSuggestions(rows.map(r => r.items)), [rows])
  // รูปหน้างาน (งานติดตั้ง) — คอมโพเนนต์กลางตัวเดียวกับหน้างานติดตั้ง
  const ph = useInstallPhotos()
  const [itemsPasteText, setItemsPasteText] = useState('')
  const [itemsModalPasteText, setItemsModalPasteText] = useState('')
  const [itemsModalLoading, setItemsModalLoading] = useState(false)
  const [itemsCardAll, setItemsCardAll] = useState<number[]>([])   // ป๊อปอัปรายการสินค้า: การ์ดที่กดขอดูทุกช่อง (index)   // ตารางรายการสินค้า: โชว์ทุกช่อง (ปกติโชว์เฉพาะช่องที่เกี่ยวข้อง)
  const [itemsModalError, setItemsModalError] = useState('')
  const [openAction, setOpenAction] = useState<string | null>(null)
  const [actionRect, setActionRect] = useState<DOMRect | null>(null)
  // จัดส่งแล้ว + ติดตามพัสดุ — manual = ผู้ใช้เลือกเจ้าเองจาก dropdown แล้ว ไม่ต้องเดาทับ
  // orig = เลขที่มีตอนเปิดกล่อง (ไว้แยกว่าเลขไหนผู้ใช้ลบเอง / เลขไหนเครื่องอื่นเพิ่มเข้ามาระหว่างเปิดค้าง)
  const [shipModal, setShipModal] = useState<{ id: string; orig?: string[]; parcels: { no: string; carrier: string; manual: boolean }[] } | null>(null)
  const [shipSaving, setShipSaving] = useState(false)
  const [editShipped, setEditShipped] = useState<string | null>(null)  // "<entry id>|<done_at|shipped_at>" ที่กำลังแก้วัน-เวลา
  const [trackModal, setTrackModal] = useState<string | null>(null)   // entry id ที่เปิดดูสถานะพัสดุ
  const [trackChecking, setTrackChecking] = useState<string | null>(null)  // entry id ที่กำลังเช็ค — แยกต่อออเดอร์ กันเช็คตัวหนึ่งค้างแล้วล็อกทั้งหน้า
  const [trackError, setTrackError] = useState('')
  const [extReady, setExtReady] = useState(false)                     // Chrome extension "Donna Track" ติดตั้งอยู่ไหม
  const [extPrompt, setExtPrompt] = useState<{ id: string; orig?: string[]; parcels: { no: string; carrier: string; manual: boolean }[] } | null>(null)  // popup ชวนติดตั้ง extension (เก็บ payload ไว้ไปต่อ shipModal)
  const [printAsk, setPrintAsk] = useState<Entry[] | null>(null) // หลายรายการ → ถามก่อนว่าตาราง/ฟอร์ม
  const [editCell, setEditCell] = useState<{id: string; field: string; val: string} | null>(null)
  const [shipDtEdit, setShipDtEdit] = useState<{ id: string; date: string; time: string } | null>(null) // จิ้มคอลัมน์ต้องส่งภายในเพื่อแก้วัน/เวลา
  const [installDtEdit, setInstallDtEdit] = useState<{ id: string; date: string; time: string } | null>(null) // จิ้มคอลัมน์วันที่ติดตั้งเพื่อแก้วัน/เวลานัด
  const [printModal, setPrintModal] = useState(false)
  const [printMaxDays, setPrintMaxDays] = useState(3)
  const [printScope, setPrintScope] = useState<'tab' | 'days'>('tab')   // ปริ้นตารางตามแท็บที่เปิดอยู่ / ตามวันที่เหลือ
  const [printColStep, setPrintColStep] = useState(false)   // กดปริ้นแบบตารางแล้ว → ขั้นถัดไปคือเลือกคอลัมน์
  const [printModalCols, setPrintModalCols] = useState(false)   // ป๊อปอัปปริ้นตาราง — ขั้นเลือกคอลัมน์
  // id ใบออเดอร์ที่ในปฏิทินไม่ใช่ "งานติดตั้ง" (งานวัดหน้างาน ฯลฯ) — ซ่อนจากหมวดออเดอร์
  const [nonOrderIds, setNonOrderIds] = useState<Set<string>>(new Set())
  // ข้อมูลจากปฏิทินติดตั้ง (installations) ของใบออเดอร์ที่ผูกกันไว้ — orderId → แถวติดตั้ง
  const [instMeta, setInstMeta] = useState<Record<string, InstMeta>>({})
  const [quickFilter, setQuickFilter] = useState<'all' | 'platform' | 'outside' | 'install' | 'claim' | 'shipped' | 'cancelled'>('all')
  // แบ่งหน้าตาราง หน้าละ PAGE_SIZE แถว (13ก.ย.69 ดีไซน์ใหม่) — เปลี่ยนแท็บ/ค้นหา/เดือน กลับหน้า 1
  const [page, setPage] = useState(1)
  // ‼️ โคลนอ่านอย่างเดียว: ติ๊กแล้วบันทึกไม่ได้ ช่องเลยเด้งกลับ → จำค่าที่ติ๊กไว้บนจอเฉยๆ ให้ลองกดดูหน้าตา/อนิเมชั่นได้
  //    ไม่ส่งอะไรไปฐานข้อมูล · รีเฟรชหน้า = กลับเป็นค่าจริง · ปิดด้วย DEMO_LOCAL_TICKS = false
  const [demoTicks, setDemoTicks] = useState<Record<string, boolean>>({})
  const tickVal = (id: string, f: string, real: boolean) => demoTicks[`${id}:${f}`] ?? real
  const tickSet = (id: string, f: string, v: boolean) => setDemoTicks(m => ({ ...m, [`${id}:${f}`]: v }))
  const [hiddenCols, setHiddenCols] = useState<Record<string, string[]>>(() => {
    if (typeof window === 'undefined') return {}
    try { return JSON.parse(localStorage.getItem(`ow_hidden_cols_${scope}`) || '{}') } catch { return {} }
  })
  const [openColMenu, setOpenColMenu] = useState(false)
  const colTabKey = (quickFilter === 'claim' || quickFilter === 'shipped' || quickFilter === 'cancelled') ? 'all' : quickFilter
  const tabHidden = hiddenCols[colTabKey] ?? []
  // แท็บงานติดตั้ง: โชว์เฉพาะคอลัมน์ในชุด IN (lib/installMeta INSTALL_COLUMNS) — คอลัมน์ปฏิทินเก่า (งาน/ติดตั้ง/โซน/ช่างติดตั้ง…) ย้ายไปอยู่ที่นัดหมาย AP แล้ว
  const showCol = (id: string) => !tabHidden.includes(id) && (colTabKey !== 'install' || INSTALL_COLUMNS.some(c => c.id === id))
  const printCols = usePrintColumns(`${scope}-${colTabKey}`)   // เลือกคอลัมน์ที่จะเอาลงใบปริ้นแบบตาราง (จำแยกตามแท็บ)
  const toggleCol = (id: string) => setHiddenCols(prev => {
    const cur = prev[colTabKey] ?? []
    const next = cur.includes(id) ? cur.filter(c => c !== id) : [...cur, id]
    const obj = { ...prev, [colTabKey]: next }
    try { localStorage.setItem(`ow_hidden_cols_${scope}`, JSON.stringify(obj)) } catch {}
    return obj
  })
  const [addTypeModal, setAddTypeModal] = useState(false)
  const [incompleteFilter, setIncompleteFilter] = useState(false)
  const [unprintedFilter, setUnprintedFilter] = useState(false)
  const [printedPendingFilter, setPrintedPendingFilter] = useState(false)
  const [dropoffPendingFilter, setDropoffPendingFilter] = useState(false)
  const [statusStaleFilter, setStatusStaleFilter] = useState(false)
  const [allDaysSort, setAllDaysSort] = useState<'asc' | 'desc' | null>('asc')
  const [allUpdatedSort, setAllUpdatedSort] = useState<'asc' | 'desc' | null>(null)
  const [allDeadlineFrom, setAllDeadlineFrom] = useState('')
  const [allDeadlineTo, setAllDeadlineTo] = useState('')
  const [allPlatformFilters, setAllPlatformFilters] = useState<string[]>([])
  const [allStatusFilters, setAllStatusFilters] = useState<string[]>([])
  const [allDoneFilter, setAllDoneFilter] = useState<boolean | null>(null)
  const [allCourierFilters, setAllCourierFilters] = useState<string[]>([])
  const [openAllFilter, setOpenAllFilter] = useState<'days'|'deadline'|'platform'|'courier'|'status'|'done'|'updated'|null>(null)
  const [addType, setAddType] = useState<'platform' | 'outside' | 'install' | 'claim' | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  // ===== ขั้นแรกของ "เพิ่มรายการ": เลือกลูกค้าก่อนกรอกอย่างอื่น =====
  // ‼️ แอดมินแต่ละคนเคยลงชื่อลูกค้าคนเดียวกันคนละแบบ (ชื่อไลน์ / ชื่อ Shopee / ชื่อจริง) → ใบของลูกค้าคนเดียวแตกเป็นหลายโฟลเดอร์
  //    เลยบังคับให้ค้นชื่อเดิมก่อนเสมอ เจอแล้วกดเลือก (ได้ชื่อสะกดเดิมเป๊ะ) ไม่เจอค่อยกดเพิ่มลูกค้าใหม่
  const [custStep, setCustStep] = useState<{ type: 'platform' | 'outside' | 'install' | 'claim'; extra: object; keepModal?: boolean } | null>(null)
  // ── ระบบนัดหมายใหม่: ออเดอร์งานติดตั้ง (IN) ต้องเลือกนัดหมาย AP ก่อน · 1 AP มีหลาย IN ──
  const [apPick, setApPick] = useState(false)
  const [apQuery, setApQuery] = useState('')
  const [apList, setApList] = useState<ApLite[]>([])
  const apById = useMemo(() => new Map(apList.map(a => [a.id, a])), [apList])
  useEffect(() => {
    supabase.from('appointments').select('id, serial_no, customer_name, platform, address, phone, location_link, province, box, work_type, appointment_datetime')
      .order('created_at', { ascending: false }).limit(3000)
      .then(({ data, error: e }) => { if (!e) setApList((data ?? []) as ApLite[]) })
  }, [apPick])
  const apDoneOf = (r: { appointment_id?: string | null }) => !!r.appointment_id && apById.get(r.appointment_id)?.box === 'done'   // ใช้คู่กับสถานะรอติดตั้ง ใน matchQuickTab
  // ปุ่ม "＋ ออเดอร์ IN" จากป๊อปอัปนัดหมาย (/order-entry?newIn=<AP id>) → เปิดฟอร์มงานติดตั้งที่ผูก AP นั้นให้เลย (ครั้งเดียว)
  const newInDone = useRef(false)
  useEffect(() => {
    if (newInDone.current || !apList.length) return
    const id = new URLSearchParams(window.location.search).get('newIn')
    if (!id) { newInDone.current = true; return }
    const a = apList.find(x => x.id === id)
    newInDone.current = true
    window.history.replaceState(null, '', window.location.pathname)
    if (!a) { setError('ไม่พบนัดหมายนี้'); return }
    // ลิงก์เก่า/นัดเพิ่งถูกปิด → ไม่ผูก IN ใหม่กับนัดที่เสร็จ/ยกเลิกแล้ว (กล่องเลือก AP ก็โชว์แค่นัดที่ยังเปิด)
    if (a.box && a.box !== 'active') { setError(`นัด ${formatSerial('appointment', serialNum(a.serial_no))} ${a.box === 'done' ? 'ติดตั้งเสร็จ' : 'ยกเลิก'}ไปแล้ว — เพิ่มออเดอร์ IN ไม่ได้ (ย้ายนัดกลับรายการปกติก่อน)`); return }
    openAddFormFor('install', { is_installation: true, appointment_id: a.id, platform: a.platform ?? '', address: a.address ?? '', location_link: a.location_link ?? '', province: a.province ?? '' },
      a.customer_name ?? '', a.phone ?? '')
  }, [apList])   // eslint-disable-line react-hooks/exhaustive-deps
  // ยกเลิก IN จนไม่เหลือ แต่นัดหมาย AP ยังค้าง → ถามยกเลิกนัดด้วย (กันช่างไปบ้านลูกค้าเปล่า) — lib/apCancel.ts
  const askCancelEmptyAp = async (apId: string) => {
    const { data: ap } = await supabase.from('appointments').select('id, serial_no, customer_name, box, status_history').eq('id', apId).maybeSingle()
    if (!ap || ap.box !== 'active') return
    const left = await activeInsOf(apId).catch(() => null)
    if (!left || left.length) return
    const serial = formatSerial('appointment', serialNum(ap.serial_no))
    if (!(await ask(`นัดหมาย ${serial} ${ap.customer_name ?? ''} ไม่มีออเดอร์ IN เหลือแล้ว\nยกเลิกนัดหมายด้วยไหม?`, { okText: 'ยกเลิกนัดด้วย', cancelText: 'เก็บนัดไว้', danger: true, focusCancel: true }))) return
    const now = new Date().toISOString()
    const log: ApCancelLog = { status: 'ยกเลิก', at: now, by: readStaffSession()?.nickname ?? null, ins: [] }
    const prevHist = Array.isArray(ap.status_history) ? ap.status_history : []
    const off = { box: 'cancelled', cancelled_at: now, status_history: [...prevHist, log] }, on = { box: 'active', cancelled_at: null, status_history: prevHist }
    const { error: e } = await supabase.from('appointments').update(stampActor({ ...off, updated_at: now })).eq('id', apId)
    if (e) { setError('ยกเลิกนัดหมายไม่สำเร็จ: ' + e.message); return }
    setApList(p => p.map(a => (a.id === apId ? { ...a, box: 'cancelled' } : a)))
    recordApBox(apId, `ยกเลิกนัดหมาย ${serial}`, off, on)
  }
  // เอา IN กลับจากยกเลิก แต่นัดหมายยังยกเลิกอยู่ → ถามว่าเอานัดกลับมาด้วยไหม (ไม่งั้น IN ลอยอยู่ใต้นัดที่ยกเลิก)
  const askRestoreAp = async (apId: string) => {
    const { data: ap } = await supabase.from('appointments').select('id, serial_no, customer_name, box, cancelled_at').eq('id', apId).maybeSingle()
    if (!ap || ap.box !== 'cancelled') return
    const serial = formatSerial('appointment', serialNum(ap.serial_no))
    if (!(await ask(`นัดหมาย ${serial} ${ap.customer_name ?? ''} ถูกยกเลิกอยู่\nเอานัดหมายกลับมาด้วยไหม?`, { okText: 'เอานัดกลับมาด้วย', cancelText: 'ไม่ต้อง' }))) return
    const now = new Date().toISOString()
    const { error: e } = await supabase.from('appointments').update(stampActor({ box: 'active', cancelled_at: null, updated_at: now })).eq('id', apId)
    if (e) { setError('เอานัดหมายกลับไม่สำเร็จ: ' + e.message); return }
    setApList(p => p.map(a => (a.id === apId ? { ...a, box: 'active' } : a)))
    recordApBox(apId, `เอานัดหมาย ${serial} กลับ`, { box: 'active', cancelled_at: null }, { box: 'cancelled', cancelled_at: ap.cancelled_at ?? now })
  }
  // ยกเลิก/เอานัดกลับที่ถามต่อจาก IN → ลงกองประวัติด้วย: กด ↶ ย้อนการยกเลิก IN แล้วนัดไม่ค้างยกเลิกเงียบๆ (หายจากปฏิทินช่าง)
  // กองเป็นลำดับ: ↶ ครั้งแรกย้อนนัด ครั้งถัดไปย้อน IN
  // ‼️ ย้อน/ทำซ้ำเฉพาะตอนนัดยังอยู่กล่องเดิม — ถูกแก้ต่อไปแล้ว (เอากลับเอง/ติดตั้งเสร็จ) = ข้าม ไม่งั้นนัดติดตั้งเสร็จเด้งกลับรายการปกติ + ประวัติหาย
  const recordApBox = (apId: string, label: string, done: Record<string, unknown>, undone: Record<string, unknown>) => {
    const put = async (v: Record<string, unknown>, from: unknown) => {
      const { data, error: e } = await supabase.from('appointments').update(stampActor({ ...v, updated_at: new Date().toISOString() })).eq('id', apId).eq('box', from).select('id')
      if (e) throw e
      if (!data?.length) return UNDO_SKIP
      setApList(p => p.map(a => (a.id === apId ? { ...a, box: String(v.box) } : a)))
    }
    recordAction({ label, undo: () => put(undone, done.box), redo: () => put(done, undone.box),
      undoOps: [opUpdate('appointments', apId, undone, 'id', { box: done.box }, true)], redoOps: [opUpdate('appointments', apId, done, 'id', { box: undone.box }, true)] })
  }
  // เลขใบเสนอราคา → บอทเครื่องร้านดึงจาก FlowAccount (คิว flow_requests) · ระหว่างรอห้ามบันทึก
  const [qtBusy, setQtBusy] = useState(false)
  const [qtMsg, setQtMsg] = useState('')
  const [orderParsing, setOrderParsing] = useState(false)
  const [fileReading, setFileReading] = useState(false)   // ดรอปไฟล์ Excel/CSV แล้วกำลังอ่าน (ไฟล์ใหญ่ใช้เวลาหลายวิ)
  const [orderParseError, setOrderParseError] = useState('')
  const [formParseLoading, setFormParseLoading] = useState(false)
  const [formShowAll, setFormShowAll] = useState<number[]>([])   // การ์ดรายการที่กดขอดูทุกช่อง (เก็บเป็น index)
  const [formParseError, setFormParseError] = useState('')

  // เทียบวันที่สร้าง (entry_date) — ใบที่ไม่มีวันที่ไปอยู่ล่างสุดเสมอ
  const cmpCreated = (a: Entry, b: Entry, dir: 'asc' | 'desc') => {
    const ms = (r: Entry) => (r.entry_date ? new Date(r.entry_date).getTime() : null)
    const da = ms(a), db = ms(b)
    if (da === null && db === null) return 0
    if (da === null) return 1
    if (db === null) return -1
    return dir === 'asc' ? da - db : db - da
  }

  // เทียบวันที่ต้องส่ง (deadline) — ใบที่ไม่มีวันที่ไปอยู่ล่างสุดเสมอ
  const cmpDeadline = (a: Entry, b: Entry, dir: 'asc' | 'desc') => {
    const ms = (r: Entry) => (r.deadline ? new Date(r.deadline).getTime() : null)
    const da = ms(a), db = ms(b)
    if (da === null && db === null) return 0
    if (da === null) return 1
    if (db === null) return -1
    return dir === 'asc' ? da - db : db - da
  }

  // ‼️ ตัวเทียบอยู่ที่ lib/orderTabs.ts (cmpDaysSort) — ตารางรายการใต้ปฏิทินงานติดตั้งใช้ตัวเดียวกัน
  const computeSortOrder = (rs: Entry[], sort: 'asc' | 'desc' | null): string[] => {
    if (!sort) return rs.map(r => r.id)
    return [...rs].sort((a, b) => cmpDaysSort(a, b, sort)).map(r => r.id)
  }

  const load = async () => {
    // จำออเดอร์ไว้ในเครื่อง ขอเฉพาะใบที่เปลี่ยน (lib/rowCache.ts) — เดิมดึงทั้งตาราง ~1.4 MB ทุกครั้งที่เปิด/undo
    // ‼️ 16ต.ค.69 ออเดอร์ / งานติดตั้ง / งานเคลม ขอพร้อมกัน (เดิมรอทีละตาราง เปิดหน้าช้าเพราะเซิร์ฟเวอร์ตอบครั้งละ ~0.3-0.5 วิ)
    const CLAIM_COLS = 'id, serial_no, claim_date, channel, customer_username, original_order_number, items, status, is_urgent, notes, courier, printed_at, shipped_at, admin_name, estimated_price, created_at, updated_at'
    const loadClaims = async () => {
      let claimRes = await fetchAllRows<ClaimSource>(() => supabase.from('claims').select(`${CLAIM_COLS}, deadline, technician, pinned, pinned_at, serial_no`).order('id', { ascending: true }))
      // ยังไม่ได้รัน sql/add_serial_no.sql → ดึงแบบไม่มีเลขที่ใบไปก่อน (คอลัมน์ Serial ของงานเคลมจะขึ้น —)
      if (claimRes.error) claimRes = await fetchAllRows<ClaimSource>(() => supabase.from('claims').select(`${CLAIM_COLS}, deadline, technician, pinned, pinned_at`).order('id', { ascending: true }))
      // ยังไม่ได้รัน sql/add_pinned_column.sql → ดึงแบบไม่มีคอลัมน์ปักหมุดไปก่อน
      if (claimRes.error) claimRes = await fetchAllRows<ClaimSource>(() => supabase.from('claims').select(`${CLAIM_COLS}, deadline, technician`).order('id', { ascending: true }))
      // ยังไม่ได้รัน scripts/add_claim_deadline.sql / add_claim_technician.sql → ดึงแบบไม่มี 2 คอลัมน์นั้นไปก่อน (งานเคลมยังโชว์ได้)
      if (claimRes.error) claimRes = await fetchAllRows<ClaimSource>(() => supabase.from('claims').select(CLAIM_COLS).order('id', { ascending: true }))
      return claimRes
    }
    const [{ data, error: err }, { data: insts, error: instErr }, claimRes] = await Promise.all([
      syncRows<Entry>({
        key: 'workspace', table: 'order_entries', select: '*', sort: byEntryDateDesc,
        full: () => supabase.from('order_entries').select('*').order('entry_date', { ascending: false, nullsFirst: false }).order('id', { ascending: true }),
      }),
      // ใบที่ผูกกับปฏิทิน แต่ในปฏิทินไม่ใช่ "งานติดตั้ง" (เช่น งานวัดหน้างาน) → ไม่ต้องโชว์ในหมวดออเดอร์
      fetchAllRows<InstMeta & { source_order_id: string | null }>(() =>
        supabase.from('installations').select('id, source_order_id, work_type, serial_no, installation_status, install_zone, technician_type').not('source_order_id', 'is', null).order('id', { ascending: true })),
      // งานเคลมจากหน้าเคลม (ตาราง claims) → โชว์ปนในหมวดออเดอร์ด้วย จะได้เรียงวันที่เหลือรวมกัน
      loadClaims(),
    ])
    // ‼️ โหลดออเดอร์พลาด (เน็ตหลุดกลางทาง) → คงตารางเดิมไว้ ไม่ทับด้วยข้อมูลครึ่งๆ กลางๆ
    //    เดิมตั้งแถวเป็นส่วนที่ได้มา (บางหน้า/ว่าง) + จำลงแคช → ตารางหาย และนำเข้าไฟล์ Shopee แล้วเช็กใบซ้ำไม่เจอ
    if (err) { setError(`โหลดข้อมูลไม่ได้: ${err.message}`); setLoading(false); return }
    // งานติดตั้งโหลดพลาด → คงข้อมูลแท็บงานติดตั้งเดิมไว้
    if (!instErr) {
      setNonOrderIds(new Set(insts.filter(i => i.source_order_id && i.work_type !== 'งานติดตั้ง').map(i => i.source_order_id as string)))
      // แท็บงานติดตั้งเอา Serial/งาน/สถานะ มาโชว์+แก้ได้ตรงตาราง
      setInstMeta(Object.fromEntries(insts.filter(i => i.source_order_id).map(i =>
        [i.source_order_id as string, { id: i.id, work_type: i.work_type, serial_no: i.serial_no, installation_status: i.installation_status,
          install_zone: i.install_zone, technician_type: i.technician_type }])))
    }
    // งานเคลมโหลดพลาด → ใช้แถวเคลมเดิมที่มีอยู่ (เดิมแถวเคลมหายจากตารางทั้งหมด)
    const claimEntries = claimRes.error ? rows.filter(isClaimEntry) : claimRes.data.map(claimToEntry)
    const entries = scope === 'claims' ? data : [...data, ...claimEntries]
    const order = computeSortOrder(entries, daysSort)
    setPageCache('order_entries', { rows: entries, sortOrder: order })
    setRows(entries)
    snapshot(entries)   // ตั้งจุดอ้างอิงใหม่ → แถวที่ค้างรอย้าย (ติ๊กจัดส่ง/งานเสร็จ) ไปเข้าที่ตอนนี้
    setSortOrder(order)
    setLoading(false)
  }

  useEffect(() => { load() }, [])
  const resync = useResync(load)   // เปิดค้าง/คอมพัก/เน็ตหลุด → ดึงส่วนที่พลาดกลับมา (lib/useResync.ts)

  // อัปเดตสด: สแกน/แก้จากเครื่องอื่นแล้วตารางนี้เปลี่ยนเองโดยไม่ต้องรีเฟรช
  // ‼️ 11ก.ย.69 เดิม INSERT/DELETE สั่ง load() = ดึงออเดอร์+งานติดตั้ง+เคลม "ทั้งตาราง" ใหม่ทุกเครื่องที่เปิดหน้านี้
  //    ต่อออเดอร์ 1 ใบ (อัพไฟล์ Shopee 40 ใบ = 40 รอบ × ทุกเครื่อง) → กิน Egress ของ Supabase จนเกินโควตาฟรี
  //    ตอนนี้ใช้แถวที่ realtime ส่งมาเลย: เพิ่ม/ลบใบเดียว + ดึงงานติดตั้งของใบนั้นใบเดียว
  const daysSortRef = useRef(daysSort)
  useEffect(() => { daysSortRef.current = daysSort }, [daysSort])
  useEffect(() => {
    // งานติดตั้งที่ผูกกับออเดอร์ใหม่ (ถ้ามี) — ให้แท็บงานติดตั้ง/การซ่อนงานวัดหน้างานถูกเหมือนตอน load()
    const loadInstFor = async (orderId: string) => {
      const { data } = await supabase.from('installations')
        .select('id, source_order_id, work_type, serial_no, installation_status, install_zone, technician_type').eq('source_order_id', orderId)
      const i = (data ?? [])[0] as (InstMeta & { source_order_id: string | null }) | undefined
      if (!i) return
      setInstMeta(m => ({ ...m, [orderId]: { id: i.id, work_type: i.work_type, serial_no: i.serial_no, installation_status: i.installation_status,
        install_zone: i.install_zone, technician_type: i.technician_type } }))
      if (i.work_type !== 'งานติดตั้ง') setNonOrderIds(s => new Set(s).add(orderId))
    }
    const ch = supabase
      .channel('order_entries_live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_entries' }, (payload) => {
        if (payload.eventType === 'UPDATE') {
          const row = payload.new as Entry
          setRows(prev => prev.map(r => r.id === row.id ? { ...r, ...row } : r))
        } else if (payload.eventType === 'INSERT') {
          const row = payload.new as Entry
          setRows(prev => {
            const next = prev.some(r => r.id === row.id)
              ? prev.map(r => r.id === row.id ? { ...r, ...row } : r)
              : [row, ...prev]
            setSortOrder(computeSortOrder(next, daysSortRef.current))   // ใบใหม่เข้าที่ตามวันผลิตที่เหลือ ไม่ตกไปท้ายตาราง
            return next
          })
          void loadInstFor(row.id)
        } else if (payload.eventType === 'DELETE') {
          const id = (payload.old as { id?: string }).id
          if (id) setRows(prev => prev.filter(r => r.id !== id))
        }
      })
      .subscribe(resyncOnReconnect(resync))
    return () => { supabase.removeChannel(ch) }
  }, [])

  const set = (k: string, v: string | boolean) =>
    setModal(m => {
      if (!m) return null
      const updated = { ...m.data, [k]: v }
      if (k === 'deadline' || k === 'courier') {
        updated.shipping_datetime = calcShipping(
          k === 'deadline' ? String(v) : (m.data.deadline ?? ''),
          k === 'courier' ? String(v) : (m.data.courier ?? '')
        )
      }
      return { ...m, data: updated }
    })

  // sync ออเดอร์ติดตั้ง → ปฏิทินงานติดตั้ง (ตาราง installations) ผูกด้วย source_order_id
  // ออเดอร์เป็นเจ้าของข้อมูลการนัด (วัน/เวลา/จังหวัด/เบอร์/โลเคชั่น) → push ทุกครั้งที่บันทึก
  // ส่วนสถานะติดตั้ง/ลักษณะงาน เป็นของฝั่งปฏิทิน ไม่ทับ
  // - ปลด is_installation: ลบแถวในปฏิทิน (ลบออเดอร์ทั้งแถวมี FK cascade จัดการเอง)
  const syncInstallation = async (p: Record<string, unknown>, orderId: string) => {
    if (!orderId) return
    if (p.is_installation) {
      // "กำหนดติดตั้ง" เก็บที่ deadline (installation_date มักว่าง) + เวลานัดจาก install_time
      const instDate = p.installation_date || p.deadline
      const t = String(p.install_time || '9:00').split(':')
      const hhmm = `${(t[0] || '9').padStart(2, '0')}:${(t[1] || '00').padStart(2, '0')}`
      const apptFromDate = instDate ? `${String(instDate)}T${hhmm}:00+07:00` : null
      // ข้อมูลที่ออเดอร์เป็นเจ้าของ (ไม่รวม serial_no — กำหนดครั้งเดียวตอนสร้าง ไม่เปลี่ยนตอนแก้)
      const onsite = {
        appointment_datetime: apptFromDate,
        // ‼️ ยอด/สถานะชำระต้องตามไปด้วย ไม่งั้นหน้า "ยอดติดตั้ง" กับแอปมือถืออ่านสำเนาเก่า (เคยเพี้ยน 47 จาก 72 แถว)
        ...(p.payment_status ? { payment_status: p.payment_status } : {}),
        platform: p.platform || '',
        customer_id: p.customer_name || '',
        customer_real_name: p.customer_name || '',
        province: p.province || '',
        phone: p.phone || '',
        location_link: p.location_link || '',
        price: p.price ?? 0,
        notes: p.notes || '',
        entered_by: p.admin_name || '',
        updated_at: p.updated_at,
      }
      const { data: existing } = await supabase.from('installations').select('id').eq('source_order_id', orderId).maybeSingle()
      if (existing) {
        await instUpdate(onsite).eq('source_order_id', orderId)
      } else {
        // รัน serial เลข 4 หลักจากตัวนับกลาง (เหมือนรายการที่ลงในหน้าปฏิทินเอง) — ใบที่ลบไปแล้วเลขไม่ถูกใช้ซ้ำ
        const { data: serials } = await supabase.from('installations').select('serial_no')
        const nextN = await takeSerialNumber('install', (serials ?? []).map(r => String(r.serial_no ?? '')))
        await instInsert({
          source_order_id: orderId,
          serial_no: String(nextN).padStart(4, '0'),
          work_type: 'งานติดตั้ง',
          work_details: '',
          payment_status: p.payment_status || 'รอมัดจำ',
          appointment_status: 'นัดหมายแล้ว',
          production_status: 'กำลังผลิต',
          send_to_technician: 'หน้าร้าน',
          installation_status: 'ติดตั้ง',
          ...onsite,
        })
      }
    } else if (p.__wasInstall !== false) {
      // ‼️ 16ต.ค.69 รู้แน่ว่าไม่มีแถวในปฏิทิน (ใบใหม่ / ใบเดิมไม่ใช่งานติดตั้งและไม่ผูกปฏิทิน) → ข้ามคำขอลบ (บันทึกเร็วขึ้น 1 รอบ)
      await supabase.from('installations').delete().eq('source_order_id', orderId)
    }
  }

  // Safari รุ่นก่อน 16 ไม่มี AbortSignal.timeout — เรียกตรงๆ จะพังทั้งการบันทึก จึงเช็กก่อนใช้
  const abortAfter = (ms: number): AbortSignal | undefined => {
    try { return typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined } catch { return undefined }
  }

  // ‼️ กันปุ่มค้าง "กำลังบันทึก…" — คำสั่งที่ยิงไปแล้วเซิร์ฟเวอร์ไม่ตอบ (เน็ตสะดุด/คิวค้าง)
  //    จะแขวนตลอดกาลถ้าไม่ใส่เวลาจำกัด แอดมินจะเข้าใจว่าเว็บพัง กดอะไรไม่ได้เลย
  // (ใช้ Awaited<P> ไม่ใช่ PromiseLike<T> — ตัว builder ของ supabase ทำให้ TS เดาชนิดผลลัพธ์ไม่ออก)
  async function withTimeout<P extends PromiseLike<unknown>>(p: P, what: string, ms = 25000): Promise<Awaited<P>> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        p as PromiseLike<Awaited<P>>,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`${what}: เซิร์ฟเวอร์ไม่ตอบใน ${Math.round(ms / 1000)} วินาที — เน็ตอาจสะดุด กดบันทึกอีกครั้งได้เลย`)), ms)
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  const save = async () => {
    if (!modal) return
    if (qtBusy) { setError('รอบอทดึงใบเสนอราคาให้เสร็จก่อน แล้วค่อยบันทึก'); return }
    if (orderParsing) { setError('รออ่านไฟล์ใบเสนอราคาให้เสร็จก่อน แล้วค่อยบันทึก'); return }
    if (modal.mode === 'add' && modal.data.is_installation && !modal.data.appointment_id) { setError('ออเดอร์งานติดตั้งต้องเลือกนัดหมาย (AP) ก่อน'); return }
    setSaving(true)
    setError('')
    try {
      await saveInner()
    } catch (e) {
      // พังกลางทาง (เน็ตหลุด/หมดเวลา) — บอกสาเหตุแล้วปล่อยให้กดใหม่ได้ ไม่ปิดกล่อง
      setError(`บันทึกไม่สำเร็จ: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      // ‼️ ต้องอยู่ใน finally เสมอ ไม่งั้นถ้าหลุด throw ปุ่มจะค้างคำว่า "กำลังบันทึก…" ตลอด
      setSaving(false)
    }
  }

  const saveInner = async () => {
    if (!modal) return
    const d = modal.data
    const now = new Date().toISOString()
    // งานเคลม: บังคับให้ platform ขึ้นต้นด้วย "เคลม:" เสมอ เพื่อให้ไปอยู่ tab งานเคลม
    const isClaimAdd = modal.mode === 'add' && addType === 'claim'
    const platformVal = d.platform
      ? (isClaimAdd && !d.platform.startsWith('เคลม:') ? `เคลม:${d.platform}` : d.platform)
      : (!isClaimAdd && inferPlatform(d.order_number)) || null
    // สั่งนอกจากรายการสินค้า: มีข้อความ → ทับช่องสั่งนอกของออเดอร์ + ประทับเวลาเมื่อข้อความเปลี่ยน
    const itemsOut = itemsOutsourceText(modalItems)
    const origRow = modal.mode === 'edit' ? (editOrigRef.current?.id === d.id ? editOrigRef.current : rows.find(r => r.id === d.id)) : undefined
    const prevOutsource = origRow?.outsource ?? ''
    const outsourceVal = itemsOut || d.outsource || null
    // ‼️ ส่งช่องแอดมินไปเฉพาะตอนที่คนกรอกเปลี่ยนเอง — ถ้าส่งไปทุกครั้ง ระบบจะถือว่า "เลือกเอง"
    //    แล้วไม่ใส่ชื่อแอดมินหลักที่มาแก้ให้อัตโนมัติ (ดู stampUpdate ใน lib/adminActor.ts)
    const prevAdmin = origRow?.admin_name ?? ''
    const adminPicked = (d.admin_name ?? '') !== prevAdmin
    const payload = {
      entry_date: d.entry_date || null,
      deadline: d.deadline || null,
      shipping_datetime: (d.shipping_datetime && d.shipping_datetime !== '-') ? d.shipping_datetime : calcShipping(d.deadline ?? '', d.courier ?? ''),
      status: d.status || 'อยู่ในกำหนด',
      ...(adminPicked ? { admin_name: d.admin_name || null } : {}),
      technician: d.technician || null,
      customer_name: d.customer_name || null,
      order_number: d.order_number || null,
      shipping_date: d.shipping_date || null,
      is_urgent: !!d.is_urgent,
      platform: platformVal,
      items: modalItems.length > 0 ? modalItems : null,
      order_status: d.order_status || 'รอดำเนินการ',
      courier: d.courier || null,
      is_installation: !!d.is_installation,
      ...(d.is_installation && (d.appointment_id || d.quotation_no) ? { appointment_id: d.appointment_id || null, quotation_no: d.quotation_no || null } : {}),
      ...(!d.is_installation && d.quotation_no ? { quotation_no: d.quotation_no } : {}),   // งานนอกดึงจาก QT ก็เก็บเลขไว้
      installation_date: d.is_installation ? (d.installation_date || null) : null,
      install_time: d.is_installation ? (d.install_time || '9:00') : null,
      province: d.is_installation ? (d.province || null) : null,
      // ‼️ ที่อยู่/เบอร์โทร เก็บทุกประเภทงาน (เดิมเบอร์โทรบันทึกเฉพาะงานติดตั้ง ทำให้เบอร์ที่แปลงมาจากข้อความหายตอนบันทึก)
      phone: d.phone || null,
      address: d.address || null,
      location_link: d.is_installation ? (d.location_link || null) : null,
      outsource: outsourceVal,
      ...(outsourceVal && outsourceVal !== prevOutsource ? { outsource_at: now } : {}),
      notes: d.notes || null,
      tax_invoice: (d.tax_invoice ?? '').trim() || null,
      price: d.price ? Number(d.price) : null,
      // ค่าส่ง/ค่าติดตั้ง — ส่งเฉพาะตอนมีคอลัมน์แล้ว (แถวที่โหลดมามีคีย์นี้) หรือกรอกค่ามา · ยังไม่รัน sql/add_order_fees.sql ก็บันทึกออเดอร์ได้ปกติ
      ...(['ship_fee', 'install_fee', 'discount'] as const).reduce((o, k) => {
        const v = (d as Record<string, unknown>)[k]
        return k in d || (v != null && String(v) !== '') ? { ...o, [k]: v != null && String(v) !== '' ? Number(v) : null } : o
      }, {} as Record<string, number | null>),
      payment_status: d.payment_status || 'ยังไม่ชำระ',
      // ชำระแล้ว: กรอกเอง · ไม่กรอกแล้วเลือกมัดจำ50% → ครึ่งหนึ่งของยอดทั้งหมด · ยอดที่เหลือคิดจากยอดนี้
      ...(() => {
        const typed = d.paid_amount != null && String(d.paid_amount) !== '' ? Number(d.paid_amount) : null
        const paid = typed ?? (d.payment_status === 'มัดจำ50%' && d.price ? Number(d.price) / 2 : null)
        return {
          deposit: paid != null && d.price ? Math.max(0, Number(d.price) - paid) : (d.deposit ? Number(d.deposit) : null),
          paid_amount: paid,
        }
      })(),
      order_assigned: d.order_assigned || 'รออัพเดท',
      updated_at: now,
    }
    const oname = (payload.order_number || payload.customer_name || '').toString()
    if (modal.mode === 'add') {
      // ‼️ งานติดตั้งต้องมาจากนัดหมาย AP เท่านั้น (ฐานกันซ้ำอีกชั้น sql/app_build_guard_20261218.sql)
      if (payload.is_installation && !(payload as Record<string, unknown>).appointment_id) { setError('งานติดตั้งต้องเลือกนัดหมาย AP ก่อน — เพิ่มรายการ → สั่งพร้อมติดตั้ง → เลือก AP'); return }
      // เลขที่ใบงานนอก DR0001 — ออกเฉพาะงานนอก (งานติดตั้งใช้เลขของปฏิทิน · งานแพลตฟอร์มไม่มีเลข)
      // ‼️ ถามเลขล่าสุดจากฐานตอนกดบันทึก ไม่ใช้เลขในหน้าจอ (แอดมินหลายคนเปิดค้างไว้พร้อมกัน)
      if (!payload.is_installation && OUTSIDE_PLATFORMS.includes(String(payload.platform ?? '')) && !isClaimRow(payload.platform)) {
        const { data: used, error: serErr } = await withTimeout(supabase.from('order_entries').select('serial_no').like('serial_no', 'DR%'), 'ขอเลขที่ใบ')
        // ยังไม่ได้รัน sql/add_serial_no.sql (ไม่มีคอลัมน์) → ข้ามไป บันทึกได้ตามปกติ ไม่พัง
        // ตัวนับกลาง (lib/serialCounter.ts) — ใบที่เคยลบไปแล้วเลขไม่ถูกใช้ซ้ำ
        if (!serErr) (payload as Record<string, unknown>).serial_no = formatSerial('outside', await takeSerialNumber('outside', (used ?? []).map(x => (x as { serial_no: string | null }).serial_no)))
      }
      // ระบบนัดหมายใหม่: ออเดอร์งานติดตั้งที่มาจาก AP ได้เลข IN ของตัวเอง (ตัวนับ install ชุดเดียวกับปฏิทินเก่า)
      if (payload.is_installation && (payload as Record<string, unknown>).appointment_id) {
        const { data: used } = await withTimeout(supabase.from('order_entries').select('serial_no').like('serial_no', 'IN%'), 'ขอเลขที่ใบ')
        ;(payload as Record<string, unknown>).serial_no = formatSerial('install', await takeSerialNumber('install', (used ?? []).map(x => (x as { serial_no: string | null }).serial_no)))
      }
      // abortSignal = ยกเลิกคำขอที่ค้างจริงๆ (ไม่ใช่แค่เลิกรอ) — กดใหม่แล้วได้การเชื่อมต่อใหม่ ไม่ไปต่อคิวเดิมที่ตายแล้ว
      // จำประเภทที่กดเลือกตอนเพิ่มรายการ — ใบที่ไม่มีแพลตฟอร์มจะได้ไปอยู่แท็บที่ถูก (lib/orderTabs.ts)
      const insertOnce = async (row: Record<string, unknown>) => {
        const qIns = oeInsert(row).select().single()
        const sigIns = abortAfter(20000)
        return withTimeout(sigIns ? qIns.abortSignal(sigIns) : qIns, 'บันทึกออเดอร์')
      }
      let res = await insertOnce(addType ? { ...payload, entry_kind: addType } : payload)
      // ยังไม่ได้รัน sql/add_entry_kind.sql (ไม่มีคอลัมน์) → บันทึกแบบเดิมไปก่อน ไม่พัง
      if (res.error && /entry_kind/.test(res.error.message)) res = await insertOnce(payload)
      if (res.error) { setError(`บันทึกไม่สำเร็จ: ${res.error.message}`); return }
      const saved = res.data as Entry
      // ‼️ ใบออเดอร์บันทึกลงฐานแล้ว — งานต่อเนื่อง (ปฏิทินติดตั้ง/รูป/ใบสั่งซื้อ) ถ้าพลาดต้องไม่ทำให้
      //    ใบที่บันทึกไปแล้วดูเหมือนบันทึกไม่สำเร็จ จึงจับ error แยกแล้วแจ้งเป็นคำเตือนแทน
      try {
        // ออเดอร์จาก AP ไม่สร้างแถวในปฏิทินเก่า (installations) — นัดหมายอยู่ที่ตาราง appointments แล้ว
        if (!(payload as Record<string, unknown>).appointment_id) await withTimeout(syncInstallation({ ...payload, admin_name: d.admin_name || null, __wasInstall: false }, saved.id), 'ซิงค์ปฏิทินงานติดตั้ง')
        if (payload.is_installation) await withTimeout(saveOrderPhotos(saved.id), 'บันทึกรูปหน้างาน')
        if (outsourceVal) await withTimeout(syncOutsourcePO(saved.id, payload.customer_name, payload.order_number, outsourceVal, modalItems), 'ซิงค์ใบสั่งซื้อ')
      } catch (e) {
        setError(`บันทึกออเดอร์แล้ว แต่ ${e instanceof Error ? e.message : String(e)}`)
      }
      setRows(prev => prev.some(r => r.id === saved.id) ? prev.map(r => r.id === saved.id ? { ...r, ...saved } : r) : [saved, ...prev])
      recordAction({
        label: `เพิ่มออเดอร์ ${oname}`,
        // ย้อน = ลบออเดอร์ + งานติดตั้ง/สั่งซื้อที่ผูกกัน (source_order_id)
        undo: async () => {
          await supabase.from('installations').delete().eq('source_order_id', saved.id)
          await supabase.from('purchase_orders').delete().eq('source_order_id', saved.id)
          await supabase.from('order_entries').delete().eq('id', saved.id)
          await load()
        },
        redo: async () => {
          await supabase.from('order_entries').insert(saved)
          // ออเดอร์ IN จาก AP ไม่มีแถวในปฏิทินเก่า — ทำซ้ำแล้วต้องไม่ไปสร้าง (เดิมสร้างแถว installations + กินเลข IN)
          if (!(payload as Record<string, unknown>).appointment_id) await syncInstallation({ ...payload, admin_name: d.admin_name || null }, saved.id)
          if (outsourceVal) await syncOutsourcePO(saved.id, payload.customer_name, payload.order_number, outsourceVal, modalItems)
          await load()
        },
        // หลังรีเฟรช: ย้อน = ลบครบเหมือนเดิม · ทำซ้ำ = ใส่ใบออเดอร์กลับ (งานติดตั้ง/สั่งซื้อที่ผูกกัน เปิดใบแล้วกดบันทึกอีกครั้ง)
        undoOps: [opDelete('installations', saved.id, 'source_order_id'), opDelete('purchase_orders', saved.id, 'source_order_id'), opDelete('order_entries', saved.id)],
        redoOps: [opInsert('order_entries', saved)],
      })
    } else {
      const orig = origRow
      // รายการสินค้าไม่ได้แก้ = ตัด items ออกจากคำสั่ง → ชื่อแอดมิน/โบนัสไม่ขยับ
      // (กติกา 3 ส.ค. 69: แก้เฉพาะรายการสินค้าเท่านั้นที่ย้าย/ล้างเจ้าของโบนัส — ดู lib/adminActor.ts)
      if (orig && JSON.stringify(orig.items ?? null) === JSON.stringify(payload.items ?? null)) delete (payload as Record<string, unknown>).items
      // ‼️ 11ต.ค.69 ส่งเฉพาะช่องที่ต่างจากตอนเปิดกล่อง — เดิมส่งทุกช่อง ระหว่างเปิดกล่องแก้อยู่ถ้ามีคนสแกนเปลี่ยนสถานะ/ติ๊กจัดส่ง
      //    กดบันทึกแล้วค่าเก่าในกล่องทับกลับ (สถานะย้อน) · ซิงค์ปฏิทินยังใช้ payload เต็มเหมือนเดิม
      const patch: Record<string, unknown> = changedOnly(payload, orig)
      // ย้าย IN ออกจากนัดที่ติดตั้งเสร็จแล้ว (เลือกได้แต่นัดที่ยังไม่ติดตั้ง) → ใบที่ "ติดตั้งแล้ว" ตามนัดเดิม กลับเป็นรอติดตั้ง รอนัดใหม่
      const apMoveBack = 'appointment_id' in patch && orig?.order_status === 'จัดส่งแล้ว' && !!orig.appointment_id && apById.get(orig.appointment_id)?.box === 'done'
      if (apMoveBack) Object.assign(patch, { order_status: 'รอติดตั้ง', shipped_at: null })
      // ‼️ maybeSingle ไม่ใช่ single — ถ้า update ไม่โดนแถวไหนเลย single() จะโยน PGRST116
      //    ("Cannot coerce the result to a single JSON object") ซึ่งแอดมินอ่านไม่รู้เรื่อง
      //    เกิดได้เมื่อแถวถูกลบไปแล้ว หรือเป็นแถวงานเคลม (id อยู่ตาราง claims ไม่ใช่ order_entries)
      const qUpd = oeUpdate(patch).eq('id', d.id).select().maybeSingle()
      const sigUpd = abortAfter(20000)
      const res = await withTimeout(sigUpd ? qUpd.abortSignal(sigUpd) : qUpd, 'บันทึกออเดอร์')
      if (res.error) { setError(`บันทึกไม่สำเร็จ: ${res.error.message}`); return }
      if (!res.data) {
        setError('บันทึกไม่สำเร็จ: ไม่พบใบนี้ในตารางออเดอร์แล้ว — ถ้าเป็นงานเคลมให้แก้ที่หน้าเคลม (เมนู ··· → แก้ไข (ไปหน้าเคลม)) ถ้าไม่ใช่ ให้รีเฟรชหน้าแล้วลองใหม่')
        return
      }
      if (apMoveBack && orig) { await syncWorkStatus(orig.order_number, orig.customer_name, 'รอติดตั้ง', now); await logStatus(String(d.id), 'รอติดตั้ง', now, orig.status_history) }
      // งานต่อเนื่องพลาดไม่ทำให้ใบที่บันทึกแล้วหาย — แจ้งเป็นคำเตือนแทน (เหตุผลเดียวกับตอนเพิ่มใบใหม่)
      try {
        // เป็นงานติดตั้งอยู่แล้วทั้งก่อน/หลัง → ส่งไปปฏิทินเฉพาะช่องที่แก้ (ไม่ทับวันนัด/หมายเหตุที่ปฏิทินหรือบอทไลน์เพิ่งแก้)
        // สลับเป็น/ไม่เป็นงานติดตั้ง → syncInstallation เต็มแบบเดิม (สร้าง/ลบแถวปฏิทิน)
        const apOrder = !!(orig?.appointment_id || (payload as Record<string, unknown>).appointment_id)
        const instPatch = !apOrder && orig?.is_installation && payload.is_installation
          ? installPatchFromOrder(patch, { ...orig, ...payload } as Record<string, unknown>) : null
        let instDone = apOrder
        if (instPatch) {
          const r = await withTimeout(instUpdate({ ...instPatch, updated_at: now }).eq('source_order_id', String(d.id)).select('id'), 'ซิงค์ปฏิทินงานติดตั้ง') as { data: unknown[] | null }
          instDone = !!r.data?.length   // ไม่มีแถวในปฏิทิน (เคยถูกลบ) → ให้ syncInstallation สร้างใหม่ข้างล่าง
        }
        if (!instDone) await withTimeout(syncInstallation({ ...payload, admin_name: d.admin_name || null, ...(orig && !orig.is_installation && !instMeta[String(d.id)] ? { __wasInstall: false } : {}) }, String(d.id)), 'ซิงค์ปฏิทินงานติดตั้ง')
        if (payload.is_installation) await withTimeout(saveOrderPhotos(String(d.id)), 'บันทึกรูปหน้างาน')
        if (outsourceVal || prevOutsource) await withTimeout(syncOutsourcePO(String(d.id), payload.customer_name, payload.order_number, outsourceVal, modalItems), 'ซิงค์ใบสั่งซื้อ')
      } catch (e) {
        setError(`บันทึกออเดอร์แล้ว แต่ ${e instanceof Error ? e.message : String(e)}`)
      }
      setRows(prev => prev.map(r => r.id === d.id ? res.data as Entry : r))
      if (orig) trackOrderField(String(d.id), patch, prevOf(orig, patch), `แก้ออเดอร์ ${oname}`)
    }
    setModal(null)
    setAddType(null)
  }

  const del = async (id: string) => {
    const row = rows.find(r => r.id === id)
    if (row && isClaimEntry(row)) { setError('งานเคลมลบได้ที่หน้าเคลม'); return }
    if (!(await ask('ลบรายการนี้?', { okText: 'ลบ', danger: true }))) return
    setError('')
    try {
      // แปะชื่อคนลบก่อน แล้วค่อยลบ — ประวัติจะได้รู้ว่าใครลบ (trigger อ่านจากแถวที่กำลังถูกลบ)
      await oeUpdate({ updated_at: new Date().toISOString() }).eq('id', id)
      const { error: err } = await supabase.from('order_entries').delete().eq('id', id)
      // ‼️ ลบไม่สำเร็จต้องฟ้องเสมอ ห้ามเงียบ — เคยเจอเครื่องเดียวลบไม่ได้แล้วไล่สาเหตุไม่ได้
      if (err) { setError(`ลบไม่สำเร็จ: ${err.message}`); return }
      setSelectedIds(prev => { const s = new Set(prev); s.delete(id); return s })
      setRows(prev => prev.filter(r => r.id !== id))
      if (row) recordAction({
        label: `ลบออเดอร์ ${row.order_number || row.customer_name || ''}`,
        undo: async () => { const { error: e } = await supabase.from('order_entries').insert(row); if (e) throw e; await load() },
        redo: async () => { const { error: e } = await supabase.from('order_entries').delete().eq('id', id); if (e) throw e; await load() },
        undoOps: [opInsert('order_entries', row)],
        redoOps: [opDelete('order_entries', id)],
      })
      // ลบ IN ใบสุดท้ายของนัด → ถามยกเลิกนัดด้วย เหมือนยกเลิก IN ใบสุดท้าย (user 15ธ.ค.69)
      if (row?.appointment_id) await askCancelEmptyAp(row.appointment_id)
    } catch (e) {
      setError(`ลบไม่สำเร็จ: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // สร้างบรรทัดของใบออเดอร์ พร้อมธง rail (บรรทัดของรายการ "ราง")
  // เลขที่ใบที่ขึ้นในใบปริ้น/ข้อความคัดลอก (แทนเลขคำสั่งซื้อเมื่อไม่มี) — งานติดตั้งใช้เลข IN ของปฏิทินติดตั้ง
  const withPrintSerial = (r: Entry): Entry => r.serial_no ? r
    : r.is_installation && instMeta[r.id]?.serial_no ? { ...r, serial_no: installSerial(instMeta[r.id].serial_no) } : r

  const copyOrderText = async (r: Entry) => {
    setOpenAction(null)
    await navigator.clipboard.writeText(formatOrderText(withPrintSerial(r)))
    setCopiedId(r.id)
    setTimeout(() => setCopiedId(null), 2000)
  }

  // ลิงก์เช็คสถานะส่งให้ลูกค้า (หน้า /t/<token> ดูได้อย่างเดียว ไม่ต้อง login) — ลายเซ็นออกฝั่งเซิร์ฟเวอร์ /api/track-link
  const [linkCopiedId, setLinkCopiedId] = useState<string | null>(null)
  const copyTrackLink = async (r: Entry) => {
    try {
      const res = await fetch(`/api/track-link?id=${encodeURIComponent(r.id)}`)
      const { url } = await res.json()
      if (!url) throw new Error()
      await navigator.clipboard.writeText(url)
      setLinkCopiedId(r.id)
      setTimeout(() => setLinkCopiedId(null), 2000)
    } catch { setError('สร้างลิงก์เช็คสถานะไม่สำเร็จ ลองใหม่อีกครั้ง') }
  }

  // ===== เชื่อมกับเว็บคำนวณอุปกรณ์ราง (donna-rail) =====
  const railItemsOf = (r: Entry) => (Array.isArray(r.items) ? r.items : []).filter(it => typeof it.type === 'string' && it.type.startsWith('ราง'))
  const hasRail = (r: Entry) => railItemsOf(r).length > 0
  const openRailCalc = async (r: Entry) => {
    // เว็บรางข้ามรายการที่ไม่มีขนาดเงียบๆ → ต้องเตือนก่อน ไม่งั้นบิลขาดไปทั้งรายการโดยไม่มีใครรู้
    const issues = railIssues(railItemsOf(r))
    if (issues.length && !(await ask(`ข้อมูลรางไม่ครบ ${issues.length} รายการ:\n\n${issues.map(t => `• ${t}`).join('\n')}\n\nเปิดเว็บคำนวณรางต่อเลยไหม?`, { okText: 'เปิดต่อ' }))) return
    const courier = (r.courier || '').toLowerCase()
    const carrier = r.is_installation ? 'ติดตั้ง'
      : /spx|shopee/.test(courier) ? 'Spx'
      : /flash/.test(courier) ? 'Flash'
      : /j&t|jt/.test(courier) ? 'J&T'
      : 'อื่นๆ'
    // ชนิดรางดูจากคำในชื่อ (railKind) — เครื่องคำนวณมีสูตรแค่ รางจีบ/รางลอนเทป/รางตาไก่
    // ชนิดอื่น (ลอนตะขอ ลอนโซ่ไข่ปลา รางไฟฟ้า) ส่งชื่อต้นฉบับไป เว็บรางจะเปิดเป็นชนิด "อื่นๆ"
    // ให้ช่างกรอกของที่ต้องใช้เอง — ห้ามเดาชนิดให้ จะได้อุปกรณ์ผิดทั้งใบ
    const items = railItemsOf(r).map(it => ({
      type: railKind(it.type) || it.type,
      size: typeof it.width === 'string' && it.width.includes('+') ? it.width.trim() : (Number(it.width) || 0),
      qty: Number(it.quantity) || 1,
      layers: railLayers(it),   // ช่องชั้นว่าง → อ่านจากชื่อชนิด ("รางม่านจีบ 2 ชั้น")
      color: normalizeRailColor(it.rail_color || it.color_name || '') || undefined,   // แปลงคำมาตรฐานก่อนส่ง ('สักลายไม้' = ลายไม้ ไม่ใช่สัก)
      // ออเดอร์ไม่ได้ลงว่าแยกกลาง/สไลด์เดี่ยว → ส่งค่าว่าง ไม่เดาให้ (donna-rail จะเว้นไว้ให้ช่างกดเลือกเอง)
      split: railSplit(`${it.fabric_split || ''} ${it.note || ''}`),
      head: it.rail_head || undefined,
      carrier,
    }))
    const scanBase = typeof window !== 'undefined' ? window.location.origin : ''
    const payload = { cust: r.customer_name || '', order: r.order_number || '', platform: r.platform || '', note: r.notes || '', id: r.id, scanBase, items }
    window.open(railLink({ prefill: JSON.stringify(payload) }), '_blank')
  }

  const bulkDelete = async () => {
    const ids = Array.from(selectedIds).filter(id => !rows.some(r => r.id === id && isClaimEntry(r)))
    if (ids.length < selectedIds.size) setError('งานเคลมลบได้ที่หน้าเคลม — ข้ามให้แล้ว')
    if (!ids.length) return
    if (!(await ask(`ลบ ${ids.length} รายการที่เลือก?`, { okText: 'ลบ', danger: true }))) return
    const deleted = rows.filter(r => ids.includes(r.id))   // เก็บแถวที่ลบไว้ย้อนกลับ
    try {
      await oeUpdate({ updated_at: new Date().toISOString() }).in('id', ids)   // แปะชื่อคนลบก่อนลบ (ดู del)
      const { error: err } = await supabase.from('order_entries').delete().in('id', ids)
      if (err) { setError(`ลบไม่สำเร็จ: ${err.message}`); return }
      setSelectedIds(new Set())
      setRows(prev => prev.filter(r => !ids.includes(r.id)))
      if (deleted.length) recordAction({
        label: `ลบออเดอร์ ${deleted.length} รายการ`,
        undo: async () => { const { error: e } = await supabase.from('order_entries').insert(deleted); if (e) throw e; await load() },
        redo: async () => { const { error: e } = await supabase.from('order_entries').delete().in('id', ids); if (e) throw e; await load() },
        undoOps: [opInsert('order_entries', deleted)],
        redoOps: [opDelete('order_entries', ids)],
      })
      for (const apId of new Set(deleted.map(r => r.appointment_id).filter(Boolean) as string[])) await askCancelEmptyAp(apId)
    } catch (e) {
      setError(`ลบไม่สำเร็จ: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const syncWorkStatus = async (orderNumber: string, customerName: string, status: string, now: string) => {
    if (status === 'รอดำเนินการ') return
    await syncWorkStatusExact(orderNumber, customerName, status, now)
  }

  // บันทึกประวัติสถานะ (สถานะ + เวลา + ใครทำ) แบบ best-effort
  // แยกออกจาก update หลัก เผื่อคอลัมน์ status_history ยังไม่ถูกสร้าง จะได้ไม่พังสถานะหลัก
  const logStatus = async (id: string, status: string, now: string, existing: StatusEvent[] | null | undefined) => {
    if (!status) return
    // ออเดอร์จัดส่งแล้ว → รายการในหมวดสั่งซื้อที่ผูกกันไว้ เปลี่ยนเป็น "ของเข้าแล้ว" ให้เลย
    if (status === 'จัดส่งแล้ว') await markPOReceivedForOrders([id])
    // ‼️ อ่านประวัติล่าสุดจากฐานก่อนต่อท้าย — ในจออาจตามไม่ทัน (หน้าสแกนเพิ่งต่อท้ายจากอีกเครื่อง) เดิมเขียนทับหาย
    //    อ่านไม่ได้ = ไม่แตะประวัติเลย (ดีกว่าเขียนทับ)
    const { data: cur, error: rErr } = await supabase.from('order_entries').select('status_history').eq('id', id).maybeSingle()
    if (rErr) return
    const prev: StatusEvent[] = Array.isArray(cur?.status_history) ? cur.status_history : (Array.isArray(existing) ? existing : [])
    if (prev.length && prev[prev.length - 1]?.status === status) return  // กันบันทึกซ้ำสถานะเดิม
    const next = [...prev, { status, at: now, by: null }]
    const { error } = await oeUpdate({ status_history: next }).eq('id', id)
    if (!error) setRows(p => p.map(r => r.id === id ? { ...r, status_history: next } as Entry : r))
  }

  // แก้ค่าจริง (DB + sync กระดานงาน + log ประวัติ + state) — ไม่บันทึกกองประวัติ ใช้ซ้ำได้ทั้ง undo/redo
  // แถวเคลม: แก้ได้เฉพาะช่องที่มีในตาราง claims — ช่องอื่นให้ไปแก้ที่หน้าเคลม
  const CLAIM_EDITABLE = ['order_status', 'notes', 'courier', 'admin_name', 'deadline', 'printed_at', 'shipped_at', 'is_urgent']
  const claimFieldPatch = (field: string, value: unknown): Record<string, unknown> | null => {
    if (!CLAIM_EDITABLE.includes(field)) return null
    if (field === 'order_status') return { status: ORDER_TO_CLAIM_STATUS[String(value)] ?? value }
    return { [field]: value }
  }

  const applyField = async (id: string, field: string, value: string | boolean): Promise<boolean> => {
    const now = new Date().toISOString()
    const claimRow = rows.find(r => r.id === id && isClaimEntry(r))
    if (claimRow) {
      const patch = claimFieldPatch(field, value)
      if (!patch) { setError('ช่องนี้ของงานเคลมแก้ได้ที่หน้าเคลม'); return false }
      const { error: cErr } = await claimUpdate({ ...patch, updated_at: now }).eq('id', id)
      if (cErr) { setError(`บันทึกงานเคลมไม่สำเร็จ: ${cErr.message}`); return false }
      const sy = window.scrollY
      flushSync(() => setRows(prev => prev.map(r => r.id === id ? { ...r, [field]: value, updated_at: now } as Entry : r)))
      window.scrollTo(window.scrollX, sy)
      return true
    }
    // ติ๊ก Drop-off = ประทับเวลาไว้ด้วย (ใช้จับใบที่ดรอปแล้วเกิน 24 ชม. แต่ยังไม่ติ๊กจัดส่ง) · ติ๊กออก = ล้างเวลา
    const extra: Record<string, unknown> = field === 'is_dropoff' ? { dropoff_at: value ? now : null } : {}
    // IN ของนัดที่ติดตั้งเสร็จแล้ว ตั้งเป็นรอติดตั้ง (เลือกในช่องสถานะ / ↶ ย้อนยกเลิก) → จัดส่งแล้วเลย แบบเดียวกับติ๊กงานเสร็จ ไม่ค้างรอติดตั้ง
    const apRow = field === 'order_status' ? rows.find(r => r.id === id && r.appointment_id) : undefined
    if (apRow?.appointment_id) {
      if (value === 'รอติดตั้ง') {
        const { data: ap } = await supabase.from('appointments').select('box').eq('id', apRow.appointment_id).maybeSingle()
        if (ap?.box === 'done') { value = 'จัดส่งแล้ว'; extra.shipped_at = now }
      }
      if (value !== 'จัดส่งแล้ว' && value !== 'ยกเลิก') extra.shipped_at = null   // ถอยจากติดตั้งแล้ว (เช่น ↶) → ล้างวันติดตั้ง (ไม่ดูแถวในจอ — ↶ ใช้แถวชุดเก่า)
    }
    let { error: err } = await oeUpdate({ [field]: value, ...extra, updated_at: now }).eq('id', id)
    // ยังไม่ได้รัน sql/add_dropoff_at.sql → ลองใหม่แบบไม่มีคอลัมน์ใหม่ ไม่ให้ติ๊ก Drop-off พังทั้งช่อง
    if (err && field === 'is_dropoff') ({ error: err } = await oeUpdate({ [field]: value, updated_at: now }).eq('id', id))
    if (err) return false
    if (field === 'order_status' && typeof value === 'string') {
      const row = rows.find(r => r.id === id)
      if (row) {
        await syncWorkStatus(row.order_number, row.customer_name, value, now)
        await logStatus(id, value, now, row.status_history)
      }
    }
    const sy = window.scrollY
    flushSync(() => setRows(prev => prev.map(r => r.id === id ? { ...r, [field]: value, ...extra, updated_at: now } as Entry : r)))
    window.scrollTo(window.scrollX, sy)
    await pushToInstall(rows.find(r => r.id === id), { [field]: value, ...extra })
    return true
  }

  const updateField = async (id: string, field: string, value: string | boolean) => {
    const row = rows.find(r => r.id === id)
    const old = row ? (row as any)[field] ?? null : null
    const ok = await applyField(id, field, value)
    if (!ok) return
    const what = field === 'order_status' ? 'สถานะ' : 'ข้อมูล'
    recordAction({
      label: `แก้${what} ${(row?.appointment_id && row.serial_no) || row?.order_number || row?.customer_name || ''}`,   // IN จากนัด: ชื่อลูกค้าซ้ำกันทุกใบของนัด → ใช้เลข IN
      undo: async () => { await applyField(id, field, old); await load() },
      redo: async () => { await applyField(id, field, value); await load() },
      // หลังรีเฟรช: แก้ค่ากลับตรงๆ (งานเคลมที่โชว์ปนอยู่ เขียนตาราง claims ตามช่องที่จับคู่กันไว้)
      ...(row && isClaimEntry(row)
        ? { undoOps: [opUpdate('claims', id, claimFieldPatch(field, old) ?? {})], redoOps: [opUpdate('claims', id, claimFieldPatch(field, value) ?? {})] }
        : { undoOps: [opUpdate('order_entries', id, { [field]: old })], redoOps: [opUpdate('order_entries', id, { [field]: value })] }),
    })
  }

  // บันทึกการแก้ช่องออเดอร์ (แบบ raw update) เข้ากองประวัติ — ใช้กับช่องที่ไม่มี side-effect พิเศษ
  const trackOrderField = (id: string, patch: Record<string, any>, prev: Record<string, any>, label: string) => {
    recordAction({
      label,
      undo: async () => { await oeUpdate(prev).eq('id', id); await load() },
      redo: async () => { await oeUpdate(patch).eq('id', id); await load() },
      undoOps: [opUpdate('order_entries', id, prev)],
      redoOps: [opUpdate('order_entries', id, patch)],
    })
  }

  // คอลัมน์สถานะ: dropdown เลือกสถานะ (เปลี่ยนสถานะย้อนได้ด้วยปุ่มเลิกทำ ↶ รวมของทั้งเว็บ)
  const statusCell = (r: Entry) => {
    // IN ที่มาจากนัดหมาย AP: สถานะงาน = ขั้นผลิต + รอติดตั้ง (ผลิตเสร็จ) · ติดตั้งแล้วหรือยังดูที่นัดหมาย (user 11ธ.ค.69)
    // นัดหมายถูกยกเลิก (ลูกค้ารับของเอง/ส่งพัสดุแทน) → เลือก "จัดส่งแล้ว" ได้ ไม่งั้น IN ค้างในรายการตลอด
    const apCancelled = !!r.appointment_id && apById.get(r.appointment_id)?.box === 'cancelled'
    const flow = r.is_installation
      ? (r.appointment_id && !apCancelled ? INSTALL_STATUSES.filter(s => s !== 'จัดส่งแล้ว') : INSTALL_STATUSES)
      : PROD_STATUSES
    const instLabel = r.is_installation && !apCancelled   // งานติดตั้ง: จัดส่งแล้ว โชว์เป็น "ติดตั้งแล้ว" (ยกเว้น IN ที่นัดถูกยกเลิก = ส่งของจริง)
    // IN ของนัดที่ติดตั้งเสร็จแล้ว (จัดส่งแล้ว · หรือรอติดตั้งของเก่าก่อนมีระบบเปลี่ยนให้) → ป้าย "ติดตั้งแล้ว" (กดเปลี่ยนไม่ได้ — ย้อนต้องไปย้ายนัดกลับที่ปฏิทินนัดหมาย)
    if (r.appointment_id && !apCancelled && (r.order_status === 'จัดส่งแล้ว' || (inProduced(r.order_status) && apDoneOf(r)))) return (
      <td style={{ padding: '8px 14px' }}>
        <div style={{ display: 'inline-block' }}>
          <span className="dn-pill ow-pill" title="นัดหมายติดตั้งเสร็จแล้ว — ดูที่ปฏิทินนัดหมาย" style={{ color: pillInk('จัดส่งแล้ว'), background: pillBg('จัดส่งแล้ว'), display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>ติดตั้งแล้ว</span>
          <div aria-hidden style={{ fontSize: 10, marginTop: 2, visibility: 'hidden' }}> </div>
        </div>
      </td>
    )
    // 13ก.ย.69 เอาวันเวลาที่เปลี่ยนสถานะใต้ป้ายออก (user ขอ) — ดูย้อนหลังได้ในป๊อปอัปรายละเอียดออเดอร์ (ไทม์ไลน์)
    // 20ก.ย.69 เอาวันเวลาที่สแกนกลับมาไว้ใต้ป้าย (user ขอ — ไม่ต้องเอาเมาส์จ่อ)
    return (
      <td style={{ padding: '8px 14px' }}>
        {/* กล่องนี้หดตามความกว้างป้าย — วันเวลาข้างล่างเลยอยู่กึ่งกลางป้ายพอดี */}
        <div style={{ display: 'inline-block' }}>
        {/* ป้ายหน้าตาเดียวกับหน้าภาพรวม (.dn-pill: กว้าง 100 · ตัวน้ำตาลเข้ม · พื้นสีตามขั้นจาก pillBg) — กดแล้วเลือกสถานะได้ */}
        <CreamSelect value={r.order_status || ''} onChange={v => (apCancelled && v === 'จัดส่งแล้ว' ? toggleShipped(r.id, true) : r.is_installation && v === 'จัดส่งแล้ว' ? handleInstallStatus(r, 'ติดตั้งแล้ว') : updateField(r.id, 'order_status', v))}
          className="dn-pill ow-pill" style={{ color: pillInk(r.order_status || ''), background: pillBg(r.order_status || '') }} menuMinWidth={170}
          options={flow.map(s => ({ value: s, label: instLabel && s === 'จัดส่งแล้ว' ? 'ติดตั้งแล้ว' : s, color: PROD_STATUS_COLOR[s] }))}
          renderValue={o => <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>{o?.label ?? ((instLabel && r.order_status === 'จัดส่งแล้ว' ? 'ติดตั้งแล้ว' : r.order_status) || '—')}</span>} />
        {/* วันเวลาที่สแกนเข้าสถานะนี้ — บรรทัดนี้ต้องมีเสมอ (แถวที่ยังไม่มีประวัติใช้บรรทัดเปล่า) ไม่งั้นแต่ละแถวสูงไม่เท่ากัน */}
        <div aria-hidden={!statusScanAt(r)} style={{ fontSize: 10, color: '#A8744F', fontWeight: 600, marginTop: 2, whiteSpace: 'nowrap', textAlign: 'center', visibility: statusScanAt(r) ? 'visible' : 'hidden' }}>
          {statusScanAt(r) || ' '}
        </div>
        </div>
      </td>
    )
  }

  // ติ๊กช่องปริ้นเอง: ติ๊ก = บันทึกเวลาปริ้นตอนนี้, เอาติ๊กออก = ล้างค่า (ไม่แตะ updated_at เพราะไม่ใช่การแก้ข้อมูลออเดอร์)
  const togglePrinted = async (id: string, printed: boolean) => {
    const val = printed ? new Date().toISOString() : null
    const isClaim = rows.some(r => r.id === id && isClaimEntry(r))
    const { error: err } = isClaim
      ? await claimUpdate({ printed_at: val }).eq('id', id)
      : await oeUpdate({ printed_at: val }).eq('id', id)
    if (!err) setRows(prev => prev.map(r => r.id === id ? { ...r, printed_at: val } : r))
  }

  // ช่องคอลัมน์ "ปริ้น": ติ๊กถูก = ปริ้นแล้ว + โชว์วันเวลาที่ปริ้น (auto ติ๊กเมื่อกดปริ้นในเมนู ···)
  const printCell = (r: Entry) => (
    <td style={{ padding: '8px 14px', textAlign: 'center', whiteSpace: 'nowrap' }}>
      <input type="checkbox" checked={tickVal(r.id, 'printed', !!r.printed_at)} onChange={e => DEMO_LOCAL_TICKS ? tickSet(r.id, 'printed', e.target.checked) : togglePrinted(r.id, e.target.checked)}
        style={{ cursor: 'pointer', width: 14, height: 14, accentColor: 'var(--blue)' }} />
      {/* ‼️ บรรทัดวันที่ต้องมีเสมอ (แถวที่ยังไม่ปริ้นใช้บรรทัดเปล่า) ไม่งั้นช่องติ๊กของแต่ละแถว
          อยู่คนละระดับ — แถวที่ปริ้นแล้วจะถูกดันขึ้นไปครึ่งบรรทัด มองแล้วไม่ตรงแนวกัน */}
      <div aria-hidden={!r.printed_at} style={{ fontSize: 10, color: '#A8744F', fontWeight: 600, marginTop: 2, whiteSpace: 'nowrap', visibility: r.printed_at ? 'visible' : 'hidden' }}>
        {r.printed_at
          ? `${new Date(r.printed_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })} ${new Date(r.printed_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}`
          : ' '}
      </div>
    </td>
  )
  const printHeader = () => (
    <th style={{ textAlign: 'center', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>ปริ้น</th>
  )

  // ── ปักหมุดออเดอร์สำคัญ ──
  // แถวที่ปักหมุดลอยขึ้นบนสุดของแท็บที่เปิดอยู่เสมอ (ไม่ว่าจะเรียงคอลัมน์ไหน) · หมุดเก็บในฐาน เห็นตรงกันทั้งทีม
  // ‼️ ต้องรัน sql/add_pinned_column.sql ก่อน ไม่งั้นกดแล้วขึ้น error
  const togglePin = async (id: string) => {
    const row = rows.find(r => r.id === id)
    if (!row) return
    const next = !row.pinned
    const now = new Date().toISOString()
    const patch = { pinned: next, pinned_at: next ? now : null }
    const upd = isClaimEntry(row) ? claimUpdate(patch) : oeUpdate(patch)
    const { error: err } = await upd.eq('id', id)
    if (err) { setError(`ปักหมุดไม่สำเร็จ: ${err.message}`); return }
    setRows(prev => prev.map(r => r.id === id ? { ...r, ...patch } as Entry : r))
  }

  const prevProdStatus = (hist: unknown) => {
    const list = Array.isArray(hist) ? (hist as { status?: string }[]) : []
    return [...list].reverse().find(h => h.status && h.status !== 'รอติดตั้ง' && h.status !== 'ยกเลิก' && h.status !== 'จัดส่งแล้ว')?.status || 'รอดำเนินการ'
  }
  const toggleDone = async (id: string, checked: boolean) => {
    const row = rows.find(r => r.id === id)
    const now = new Date().toISOString()
    if (row && isClaimEntry(row)) {
      // งานเคลม: งานเสร็จ = แพ็คแล้ว (สายงานเคลมไม่มีขั้น "รอจัดส่ง")
      const st = checked ? 'แพ็คแล้ว' : 'รอของคืน'
      const { error: cErr } = await claimUpdate({ is_urgent: checked, status: st, updated_at: now }).eq('id', id)
      if (cErr) { setError(`บันทึกงานเคลมไม่สำเร็จ: ${cErr.message}`); return }
      const sy = window.scrollY
      flushSync(() => setRows(prev => prev.map(r => r.id === id ? { ...r, is_urgent: checked, order_status: CLAIM_TO_ORDER_STATUS[st] ?? st, done_at: checked ? now : null, updated_at: now } as Entry : r)))
      window.scrollTo(window.scrollX, sy)
      return
    }
    // IN ของนัดที่ติดตั้งเสร็จไปแล้ว (ติ๊กงานเสร็จทีหลัง) → จัดส่งแล้วเลย ไม่ค้างรอติดตั้ง (เช็คจากฐาน — apList ไม่ realtime)
    let apInstalled = false
    if (checked && row?.appointment_id) {
      const { data: ap } = await supabase.from('appointments').select('box, serial_no').eq('id', row.appointment_id).maybeSingle()
      apInstalled = ap?.box === 'done'
      // ‼️ นัดปิดไปแล้ว แต่ใบนี้เพิ่งผลิตเสร็จ (เอากลับจากยกเลิกหลังติดตั้ง / ช่างกดติดตั้งสำเร็จทั้งที่ใบนี้ยังไม่เสร็จ) → ถามก่อน
      //   เดิมขึ้น "ติดตั้งแล้ว" ทันทีทั้งที่ยังไม่มีใครไปติด และไม่มีนัดค้างให้เห็น · ติ๊กช้า (ติดไปแล้วแต่ลืมติ๊ก) = กดติดตั้งแล้ว
      if (apInstalled && !(await ask(`นัด ${formatSerial('appointment', serialNum(ap?.serial_no))} ติดตั้งเสร็จไปแล้ว\nใบนี้ติดตั้งไปพร้อมนัดนั้นแล้วใช่ไหม?\n\nยังไม่ได้ติด → ไปหน้านัดหมาย แท็บงานเสร็จ เปลี่ยนสถานะนัดเป็น "เสร็จ50%" แล้วใส่วันนัด จากนั้นค่อยกลับมาติ๊กใบนี้`, { okText: 'ติดตั้งแล้ว', cancelText: 'ยังไม่ได้ติด' }))) return
    }
    const updates: Record<string, unknown> & { order_status: string } = checked
      ? { is_urgent: true, order_status: apInstalled ? 'จัดส่งแล้ว' : row?.is_installation ? 'รอติดตั้ง' : 'รอจัดส่ง', done_at: now, updated_at: now, ...(apInstalled ? { shipped_at: now } : {}) }
      // IN จากนัดหมาย AP: เอาติ๊กออก → กลับสถานะผลิตก่อนหน้า (เช่น แพ็คแล้ว) ไม่รีเซ็ตเป็นรอดำเนินการ
      : { is_urgent: false, order_status: row?.appointment_id ? prevProdStatus(row.status_history) : 'รอดำเนินการ', done_at: null, updated_at: now, ...(row?.appointment_id ? { shipped_at: null } : {}) }
    const { error: err } = await oeUpdate(updates).eq('id', id)
    if (!err) {
      if (row) {
        await syncWorkStatus(row.order_number, row.customer_name, updates.order_status, now)
        await logStatus(id, updates.order_status, now, row.status_history)
      }
      const sy = window.scrollY
      flushSync(() => setRows(prev => prev.map(r => r.id === id ? { ...r, ...updates } as Entry : r)))
      window.scrollTo(window.scrollX, sy)
    }
  }

  // ติ๊ก "จัดส่งแล้ว": order_status='จัดส่งแล้ว' + shipped_at=now + is_urgent (คงงานเสร็จ)
  // ติ๊กออก: กลับเป็น 'รอจัดส่ง' + shipped_at=null (ยังถือว่างานเสร็จ)
  // IN ผูกนัดที่ยังไม่ยกเลิก → จัดส่ง/ติดตั้งแล้วเปลี่ยนตาม AP เท่านั้น (กันติ๊ก/ใส่เลขพัสดุข้ามนัด · user 15ธ.ค.69)
  const apLocked = (r?: Entry) => !!r?.appointment_id && apById.get(r.appointment_id)?.box !== 'cancelled'
  const AP_LOCK_MSG = 'ออเดอร์นี้ผูกนัดหมาย AP — จัดส่ง/ติดตั้งแล้วเปลี่ยนตามนัด ไปกดที่ปฏิทินนัดหมาย'
  const toggleShipped = async (id: string, checked: boolean) => {
    const row = rows.find(r => r.id === id)
    const now = new Date().toISOString()
    if (apLocked(row)) { setError(AP_LOCK_MSG); return }
    if (row && isClaimEntry(row)) {
      const st = checked ? 'ส่งแล้ว' : 'แพ็คแล้ว'
      const { error: cErr } = await claimUpdate({ status: st, shipped_at: checked ? now : null, updated_at: now }).eq('id', id)
      if (cErr) { setError(`บันทึกงานเคลมไม่สำเร็จ: ${cErr.message}`); return }
      const sy = window.scrollY
      flushSync(() => setRows(prev => prev.map(r => r.id === id ? { ...r, order_status: CLAIM_TO_ORDER_STATUS[st] ?? st, shipped_at: checked ? now : null, updated_at: now } as Entry : r)))
      window.scrollTo(window.scrollX, sy)
      return
    }
    const updates = checked
      ? { is_urgent: true, order_status: 'จัดส่งแล้ว', shipped_at: now, updated_at: now }
      : { is_urgent: true, order_status: 'รอจัดส่ง', shipped_at: null, updated_at: now }
    const { error: err } = await oeUpdate(updates).eq('id', id)
    if (!err) {
      if (row) {
        await syncWorkStatus(row.order_number, row.customer_name, updates.order_status, now)
        await logStatus(id, updates.order_status, now, row.status_history)
      }
      const sy = window.scrollY
      flushSync(() => setRows(prev => prev.map(r => r.id === id ? { ...r, ...updates } as Entry : r)))
      window.scrollTo(window.scrollX, sy)
    }
  }

  // แก้วัน-เวลาย้อนหลังใต้ช่องติ๊ก "งานเสร็จ" (done_at) และ "จัดส่งแล้ว" (shipped_at)
  // — เผื่อติ๊กช้ากว่าที่ทำจริง กดที่ตัวเลขแล้วเลือกใหม่ได้
  const toLocalInput = (iso: string) => {
    const d = new Date(iso), p = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
  }
  const saveStampAt = async (id: string, field: 'done_at' | 'shipped_at', local: string) => {
    setEditShipped(null)
    const row = rows.find(r => r.id === id)
    if (!row || !local) return
    const iso = new Date(local).toISOString()
    if (!iso || iso === row[field]) return
    const patch = { [field]: iso, updated_at: new Date().toISOString() }
    const { error: err } = await oeUpdate(patch).eq('id', id)
    if (err) { alert('บันทึกวัน-เวลาไม่สำเร็จ: ' + err.message); return }
    setRows(prev => prev.map(r => r.id === id ? { ...r, ...patch } as Entry : r))
    trackOrderField(id, patch, { [field]: row[field], updated_at: row.updated_at },
      `แก้${field === 'done_at' ? 'วันงานเสร็จ' : 'วันจัดส่ง'} ${row.order_number || row.customer_name || ''}`)
  }
  // วัน-เวลาใต้ช่องติ๊ก (ใช้ร่วมกันทั้ง 3 ตาราง ทั้งงานเสร็จและจัดส่ง) — กดที่ตัวเลขเพื่อแก้
  const timeStamp = (r: Entry, field: 'done_at' | 'shipped_at') => {
    const iso = r[field]
    const shown = field === 'done_at' ? !!r.is_urgent : r.order_status === 'จัดส่งแล้ว'
    if (!shown || !iso) return null
    const key = `${r.id}|${field}`
    if (editShipped === key) return (
      <input type="datetime-local" autoFocus defaultValue={toLocalInput(iso)}
        onBlur={e => saveStampAt(r.id, field, e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') setEditShipped(null)
        }}
        style={{ fontSize: 10, padding: '1px 4px', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--ink)', background: 'var(--bg)' }} />
    )
    return (
      <span onClick={() => setEditShipped(key)} title={`กดเพื่อแก้วัน-เวลา${field === 'done_at' ? 'งานเสร็จ' : 'จัดส่ง'}`}
        style={{ color: '#6F8F6A', fontSize: 10, lineHeight: 1.3, cursor: 'pointer', textDecoration: 'underline dotted' }}>
        {new Date(iso).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })}{' '}
        {new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}
      </span>
    )
  }
  const shippedStamp = (r: Entry) => timeStamp(r, 'shipped_at')

  // ===== ติดตามพัสดุ (Donna Track extension) =====
  // จับมือกับ extension: extension ประกาศ READY ตอนโหลดหน้า / ตอบ PING
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== window || e.data?.source !== 'donna-track-ext') return
      if (e.data.type === 'READY') setExtReady(true)
    }
    window.addEventListener('message', onMsg)
    window.postMessage({ source: 'donna-track', type: 'PING' }, window.location.origin)
    return () => window.removeEventListener('message', onMsg)
  }, [])

  // บันทึกเลขพัสดุจาก popup "จัดส่งแล้ว" → ติ๊กจัดส่งแล้ว (เจ้าขนส่งตามที่โชว์/เลือกใน popup)
  const saveShipments = async () => {
    if (!shipModal) return
    const row = rows.find(r => r.id === shipModal.id)
    if (apLocked(row)) { setError(AP_LOCK_MSG); setShipModal(null); return }
    const parcels = shipModal.parcels.map(p => ({ ...p, no: p.no.trim() })).filter(p => p.no)
    if (parcels.length === 0) { alert('กรอกเลขพัสดุอย่างน้อย 1 เลข'); return }
    setShipSaving(true)
    const now = new Date().toISOString()
    // ‼️ อ่านเลขล่าสุดจากฐานก่อน — ระหว่างเปิดกล่องค้างไว้ หน้าสแกน/เครื่องอื่นอาจเพิ่มเลขเข้ามา (เดิมบันทึกทับหาย)
    const { data: curRow, error: curErr } = await supabase.from('order_entries').select('shipments').eq('id', shipModal.id).maybeSingle()
    if (curErr) { setShipSaving(false); alert(`บันทึกไม่สำเร็จ: ${curErr.message}`); return }
    const prev: Shipment[] = Array.isArray(curRow?.shipments) ? curRow.shipments : (Array.isArray(row?.shipments) ? row!.shipments! : [])
    const list: Shipment[] = parcels.map(p => {
      const carrier = p.carrier || detectCarrier(p.no, row?.courier) || 'อื่นๆ'
      const old = prev.find(s => s.no === p.no)
      return old ? { ...old, carrier } : { no: p.no, carrier, status: '', events: null, checked_at: null }
    })
    // เลขที่เพิ่มเข้ามาจากที่อื่นระหว่างเปิดกล่อง (ไม่ใช่เลขที่ผู้ใช้ลบเองในกล่อง) → เก็บไว้ต่อท้าย
    const removedHere = new Set((shipModal.orig ?? []).filter(no => !parcels.some(p => p.no === no)))
    for (const s of prev) if (s?.no && !removedHere.has(s.no) && !list.some(x => x.no === s.no)) list.push(s)
    const updates = { shipments: list, is_urgent: true, order_status: 'จัดส่งแล้ว', shipped_at: row?.shipped_at || now, updated_at: now }
    const { error: err } = await oeUpdate(updates).eq('id', shipModal.id)
    setShipSaving(false)
    if (err) {
      alert(`บันทึกไม่สำเร็จ: ${err.message}${/shipments/.test(err.message) ? '\n\n(ต้องรัน sql/add_shipments.sql ใน Supabase ก่อน)' : ''}`)
      return
    }
    if (row) {
      await syncWorkStatus(row.order_number, row.customer_name, 'จัดส่งแล้ว', now)
      await logStatus(shipModal.id, 'จัดส่งแล้ว', now, row.status_history)
    }
    setRows(p => p.map(r => r.id === shipModal.id ? { ...r, ...updates } as Entry : r))
    const id = shipModal.id
    setShipModal(null)
    setTrackModal(id)          // เปิดหน้าสถานะต่อเลย จะได้กดเช็คได้ทันที
    setTrackError('')
  }

  // เช็คสถานะ: Flash/Kerry ผ่าน extension แท็บเบื้องหลัง, J&T ผ่าน extension แท็บจริง (มีสไลด์ captcha ให้คนเลื่อน),
  // SPX + ไปรษณีย์ไทย ผ่าน API ฝั่งเซิร์ฟเวอร์ — ยิงพร้อมกันแล้วรวมผล
  // รับ shipments ตรงๆ ไม่อ่านจาก rows ตอนผลกลับมา — กัน closure เก่าตอนถูกเรียกอัตโนมัติหลังเพิ่งบันทึก
  const checkTracking = async (entryId: string, shipments: Shipment[]) => {
    if (trackChecking === entryId) return
    const extParcels = shipments.filter(s => EXT_CARRIERS.includes(s.carrier))
    const apiParcels = shipments.filter(s => s.carrier in API_CARRIERS)
    if (extParcels.length === 0 && apiParcels.length === 0) return
    if (extParcels.length > 0 && !extReady && apiParcels.length === 0) {
      setTrackError('ไม่พบ extension "Donna Track" — ติดตั้งใน Chrome ก่อน (โฟลเดอร์ extension ใน repo)')
      return
    }
    setTrackChecking(entryId)
    setTrackError('')
    type CheckResult = { no: string; ok: boolean; status: string; events: { time: string; desc: string }[] }
    const jobs: Promise<CheckResult[]>[] = []
    let sideError = ''
    if (extParcels.length > 0 && extReady) {
      const reqId = `${entryId}-${Date.now()}`
      jobs.push(new Promise<CheckResult[]>(resolve => {
        // J&T ต้องรอคนเลื่อนสไลด์ → เผื่อเวลาเยอะกว่า
        const budget = extParcels.reduce((t, s) => t + (s.carrier === 'J&T Express' ? 170000 : 60000), 0)
        const timeout = setTimeout(() => { window.removeEventListener('message', onResult); resolve([]) }, budget)
        const onResult = (e: MessageEvent) => {
          if (e.source !== window || e.data?.source !== 'donna-track-ext' || e.data.type !== 'RESULT' || e.data.reqId !== reqId) return
          window.removeEventListener('message', onResult)
          clearTimeout(timeout)
          resolve(e.data.results || [])
        }
        window.addEventListener('message', onResult)
        window.postMessage({ source: 'donna-track', type: 'CHECK', reqId, parcels: extParcels.map(s => ({ no: s.no, carrier: s.carrier, url: carrierTrackUrl(s), active: s.carrier === 'J&T Express' })) }, window.location.origin)
      }))
    }
    for (const [carrier, api] of Object.entries(API_CARRIERS)) {
      const nos = apiParcels.filter(s => s.carrier === carrier).map(s => s.no)
      if (nos.length === 0) continue
      jobs.push(
        fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nos }) })
          .then(async r => { const d = await r.json(); if (d.error) { sideError = d.error; return [] } return (d.results || []) as CheckResult[] })
          .catch(() => [] as CheckResult[])
      )
    }
    const results = (await Promise.all(jobs)).flat()
    const now = new Date().toISOString()
    const merged = shipments.map(s => {
      const res = results.find(x => x.no === s.no)
      return res?.ok ? { ...s, status: res.status || s.status, events: res.events?.length ? res.events : s.events, checked_at: now } : s
    })
    if (results.some(x => x.ok)) {
      const { error: err } = await oeUpdate({ shipments: merged, updated_at: now }).eq('id', entryId)
      if (!err) setRows(p => p.map(r => r.id === entryId ? { ...r, shipments: merged } as Entry : r))
    }
    setTrackChecking(c => c === entryId ? null : c)
    if (results.length === 0 || results.every(x => !x.ok)) {
      setTrackError(sideError || 'ดึงสถานะไม่ได้ — ลองใหม่ หรือกดเปิดเว็บขนส่งดูตรงๆ')
    } else if (sideError) {
      setTrackError(sideError)
    }
  }

  // เปิดหน้าสถานะพัสดุเมื่อไหร่ (รวมถึงเด้งมาหลังกดยืนยันเลขพัสดุ) → เช็คให้เองถ้ามีเลข Flash ที่ยังไม่เคยเช็ค
  // autoCheckedRef กันยิงวนถ้าเช็คไม่สำเร็จ (checked_at ยัง null อยู่) — อัตโนมัติแค่ครั้งเดียวต่อการเปิด ที่เหลือใช้ปุ่ม
  const autoCheckedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!trackModal) { autoCheckedRef.current = null; return }
    if (trackChecking === trackModal || autoCheckedRef.current === trackModal) return
    const r = rows.find(x => x.id === trackModal)
    const sh = Array.isArray(r?.shipments) ? r!.shipments! : []
    // extension-เจ้า ต้องมี extension / เจ้าที่เช็คผ่าน API (SPX/ไปรษณีย์ไทย) เช็คได้เสมอ
    const need = sh.some(s => !s.checked_at && (EXT_CARRIERS.includes(s.carrier) ? extReady : s.carrier in API_CARRIERS))
    if (need) {
      autoCheckedRef.current = trackModal
      checkTracking(trackModal, sh)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackModal, extReady, rows])

  // ติ๊ก "สถานะราง" (แพ็ครางเสร็จ) — ไม่ยุ่งกับ order_status สายผลิต
  const toggleRailPacked = async (id: string, checked: boolean) => {
    const now = new Date().toISOString()
    const updates = { rail_packed: checked, rail_packed_at: checked ? now : null, updated_at: now }
    const { error: err } = await oeUpdate(updates).eq('id', id)
    if (!err) {
      const sy = window.scrollY
      flushSync(() => setRows(prev => prev.map(r => r.id === id ? { ...r, ...updates } as Entry : r)))
      window.scrollTo(window.scrollX, sy)
    }
  }

  function toggleSelect(id: string) {
    setSelectedIds(prev => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s })
  }

  function toggleSelectAll() {
    const allSelected = activeDisplayed.every(r => selectedIds.has(r.id))
    if (allSelected) {
      setSelectedIds(prev => { const s = new Set(prev); activeDisplayed.forEach(r => s.delete(r.id)); return s })
    } else {
      setSelectedIds(prev => { const s = new Set(prev); activeDisplayed.forEach(r => s.add(r.id)); return s })
    }
  }


  function normalizeCourier(s: string): string {
    const t = s.trim()
    if (t === 'Standard Delivery - ส่งธรรมดาในประเทศ-SPX Express') return 'SPX Express'
    if (t === 'Standard Delivery - ส่งธรรมดาในประเทศ') return 'SPX Express'
    if (t === 'Standard Delivery - ส่งธรรมดาในประเทศ-Flash Express') return 'Flash Express'
    if (t === 'Standard Delivery Bulky - ส่งสินค้าขนาดใหญ่-Flash Express Bulky') return 'Flash Express Bulky'
    return t
  }

  function toIsoDate(s: string): string | null {
    if (!s) return null
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
    const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/)
    if (m) {
      const y = m[3].length === 2 ? `20${m[3]}` : m[3]
      return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
    }
    const d = new Date(s)
    return isNaN(d.getTime()) ? null : ymdLocal(d)
  }

  function computePasteRowsFromCols(c1: string, c2: string, c3: string, c4: string, c5: string, c6: string, c7: string, c8: string, c9 = '') {
    const split = (s: string) => s.trimEnd().split('\n').map(x => x.trim())
    const orderNums = split(c1); const customers = split(c2); const payDates = split(c3); const couriers = split(c4)
    const deadlines = split(c5); const prices = split(c6); const statuses = split(c7); const dropoffs = split(c8)
    const shippedDates = split(c9)
    const existingNums = new Set(rows.map(r => r.order_number?.trim()).filter(Boolean))
    const len = Math.max(orderNums.length, customers.length, payDates.length, couriers.length, deadlines.length, prices.length, statuses.length, dropoffs.length)
    const map = new Map<string, { paymentDate: string; deadline: string; orderNumber: string; price: number; customerName: string; courier: string; orderStatus: string; isDuplicate: boolean; isDropoff: boolean; shippedDate: string }>()
    for (let i = 0; i < len; i++) {
      const orderNumber = orderNums[i] ?? ''
      const price = parseFloat((prices[i] ?? '0').replace(/,/g, '')) || 0
      if (!orderNumber) continue
      if (map.has(orderNumber)) { map.get(orderNumber)!.price += price }
      else {
        const isDropoff = !!(dropoffs[i] ?? '').trim()
        map.set(orderNumber, { paymentDate: payDates[i] ?? '', deadline: deadlines[i] ?? '', orderNumber, price, customerName: customers[i] ?? '', courier: normalizeCourier(couriers[i] ?? ''), orderStatus: statuses[i] ?? '', isDuplicate: existingNums.has(orderNumber), isDropoff, shippedDate: shippedDates[i] ?? '' })
      }
    }
    setPasteRows(Array.from(map.values()))
  }

  function parsePasteData() {
    computePasteRowsFromCols(pasteCol1, pasteCol2, pasteCol3, pasteCol4, pasteCol5, pasteCol6, pasteCol7, pasteCol8, pasteCol9)
  }

  // สถานะ Shopee ที่ถือว่า "ส่งถึงมือลูกค้าแล้ว" → ติ๊กจัดส่งแล้วอัตโนมัติ + นับโบนัสแอดมิน
  const isDeliveredStatus = (s: string) => s.includes('สำเร็จ') || s.includes('ได้รับสินค้าแล้ว')

  // แปลง "เวลาส่งสินค้า" จาก excel เป็น ISO (รองรับ DD/MM/YYYY HH:mm, YYYY-MM-DD และ Date string)
  function toShippedIso(s: string): string | null {
    const t = (s || '').trim()
    if (!t || t === '-') return null
    const m = t.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:\s+(\d{1,2}):(\d{2}))?/)
    if (m) {
      const d = new Date(+m[3], +m[2] - 1, +m[1], +(m[4] ?? '12'), +(m[5] ?? '0'))
      return isNaN(d.getTime()) ? null : d.toISOString()
    }
    const d = new Date(t)
    return isNaN(d.getTime()) ? null : d.toISOString()
  }

  const XLSX_COL_MAP: Record<string, number> = {
    'หมายเลขคำสั่งซื้อ': 0,      // col1 = เลขออเดอร์
    'ชื่อผู้ใช้ (ผู้ซื้อ)': 1,    // col2 = ชื่อลูกค้า
    'เวลาการชำระสินค้า': 2,       // col3 = วันชำระ
    'ตัวเลือกการจัดส่ง': 3,       // col4 = courier
    'วันที่คาดว่าจะทำการจัดส่งสินค้า': 4, // col5 = วันต้องส่ง
    'ราคาขายสุทธิ': 5,            // col6 = ราคา
    'สถานะการสั่งซื้อ': 6,        // col7 = สถานะ
    'วิธีการจัดส่ง': 7,           // col8 = Drop-off
    'เวลาส่งสินค้า': 8,           // col9 = วันที่ส่งถึงลูกค้า → ใช้เป็นวันที่จัดส่งแล้ว
  }

  function processRawRows(rawRows: string[][]) {
    if (rawRows.length === 0) { setFileParseError('ไฟล์ว่างเปล่า'); return }
    const headers = rawRows[0].map(h => h.toString().trim())
    const isNamedHeader = headers.some(h => Object.keys(XLSX_COL_MAP).includes(h))

    let cols: string[]
    if (isNamedHeader) {
      const colIdx = new Array(9).fill(-1)
      headers.forEach((h, i) => { if (XLSX_COL_MAP[h] !== undefined) colIdx[XLSX_COL_MAP[h]] = i })
      const data = rawRows.slice(1).filter(r => r.some(c => c.toString().trim()))
      if (data.length === 0) { setFileParseError('ไม่พบข้อมูล'); return }
      cols = colIdx.map(ci => data.map(r => ci >= 0 ? (r[ci] ?? '').toString().trim() : '').join('\n'))
    } else {
      const hasHeader = headers.some(c => isNaN(parseFloat(c.replace(/,/g, ''))) && c.length > 0 && !/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/.test(c))
      const data = (hasHeader ? rawRows.slice(1) : rawRows).filter(r => r.some(c => c.toString().trim()))
      if (data.length === 0) { setFileParseError('ไม่พบข้อมูล'); return }
      cols = [0,1,2,3,4,5,6,7,8].map(i => data.map(r => (r[i] ?? '').toString().trim()).join('\n'))
    }

    const [c1,c2,c3,c4,c5,c6,c7,c8,c9] = cols
    setPasteCol1(c1); setPasteCol2(c2); setPasteCol3(c3); setPasteCol4(c4)
    setPasteCol5(c5); setPasteCol6(c6); setPasteCol7(c7); setPasteCol8(c8); setPasteCol9(c9)
    computePasteRowsFromCols(c1, c2, c3, c4, c5, c6, c7, c8, c9)
    setModalTab('paste')
  }

  // ไฟล์รายรับ Shopee (การเงิน → รายรับของฉัน → Export) มีชีทชื่อ "Income"
  // หัวตารางไม่อยู่แถวแรก ต้องหาแถวที่มี "หมายเลขคำสั่งซื้อ" แล้วอ่านคอลัมน์ตามชื่อ
  function processIncomeSheet(rawRows: string[][]) {
    const hIdx = rawRows.findIndex(r => r.some(c => String(c).trim() === 'หมายเลขคำสั่งซื้อ'))
    if (hIdx < 0) { setFileParseError('ไฟล์ Income ไม่มีหัวตาราง "หมายเลขคำสั่งซื้อ"'); return }
    const headers = rawRows[hIdx].map(h => String(h).trim())
    const colOrder = headers.indexOf('หมายเลขคำสั่งซื้อ')
    const colAmount = headers.findIndex(h => h.startsWith('จำนวนเงินทั้งหมดที่โอนแล้ว'))
    const colDate = headers.indexOf('วันที่โอนชำระเงินสำเร็จ')
    if (colAmount < 0) { setFileParseError('ไฟล์ Income ไม่มีคอลัมน์ "จำนวนเงินทั้งหมดที่โอนแล้ว"'); return }
    // ออเดอร์เดียวอาจมีหลายแถว (เช่นมีแถวคืนสินค้า) → รวมยอดต่อออเดอร์
    const map = new Map<string, { amount: number; payoutDate: string }>()
    for (const r of rawRows.slice(hIdx + 1)) {
      const orderNumber = String(r[colOrder] ?? '').trim()
      if (!orderNumber) continue
      const amount = parseFloat(String(r[colAmount] ?? '0').replace(/,/g, '')) || 0
      const payoutDate = colDate >= 0 ? String(r[colDate] ?? '').trim() : ''
      const prev = map.get(orderNumber)
      if (prev) prev.amount += amount
      else map.set(orderNumber, { amount, payoutDate })
    }
    if (map.size === 0) { setFileParseError('ไม่พบข้อมูลในชีท Income'); return }
    setIncomeRows(Array.from(map.entries()).map(([orderNumber, v]) => {
      const existing = rows.find(row => row.order_number?.trim() === orderNumber)
      return { orderNumber, amount: v.amount, payoutDate: v.payoutDate, matchedId: existing?.id ?? null, hasIncome: existing?.net_income != null }
    }))
  }

  async function processFileBuffer(buf: ArrayBuffer, filename: string) {
    setFileParseError('')
    try {
      // ตัวอ่าน Excel ใหญ่ (~400KB) — โหลดเฉพาะตอนนำเข้าไฟล์ ไม่ให้หน้าออเดอร์ต้องโหลดทุกครั้งที่เปิด
      const XLSX = await import('xlsx')
      const wb = XLSX.read(buf, { type: 'array', cellDates: true })
      // แยกชนิดไฟล์อัตโนมัติ: ไฟล์รายรับมีชีท "Income", ไฟล์ออเดอร์มีชีทเดียว
      const incomeSheet = wb.SheetNames.find(n => n.trim().toLowerCase() === 'income')
      if (incomeSheet) {
        const rawRows = XLSX.utils.sheet_to_json<string[]>(wb.Sheets[incomeSheet], { header: 1, defval: '' }) as string[][]
        processIncomeSheet(rawRows)
        return
      }
      const ws = wb.Sheets[wb.SheetNames[0]]
      const rawRows = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, defval: '' }) as string[][]
      processRawRows(rawRows)
    } catch {
      setFileParseError('อ่านไฟล์ไม่ได้: ' + filename)
    }
  }

  async function saveIncomeRows() {
    setPasteSaving(true)
    const now = new Date().toISOString()
    const applied = new Map<string, { price: number; net_income: number; net_income_at: string | null }>()
    for (const r of incomeRows) {
      if (!r.matchedId) continue
      // ราคา Shopee = ยอดเงินสุทธิ (เงินเข้าร้าน) — ตรงกับที่บอทลงให้
      const updates = { price: r.amount, net_income: r.amount, net_income_at: toIsoDate(r.payoutDate) || null }
      const { error: err } = await oeUpdate({ ...updates, updated_at: now }).eq('id', r.matchedId)
      if (err) { setPasteSaving(false); setError(`บันทึกยอดโอนไม่สำเร็จ: ${err.message}`); return }
      applied.set(r.matchedId, updates)
    }
    setRows(prev => prev.map(r => applied.has(r.id) ? { ...r, ...applied.get(r.id)! } : r))
    setPasteSaving(false)
    setIncomeRows([])
    setModal(null)
  }

  function processFileText(text: string, filename: string) {
    setFileParseError('')
    try {
      const firstLine = text.split('\n')[0] ?? ''
      const sep = firstLine.includes('\t') ? '\t' : ','
      const rawRows = text.trim().split('\n').map(row => {
        const cells: string[] = []; let inQ = false; let cur = ''
        for (const ch of row) {
          if (ch === '"') { inQ = !inQ; continue }
          if (ch === sep && !inQ) { cells.push(cur.trim()); cur = ''; continue }
          cur += ch
        }
        cells.push(cur.trim())
        return cells
      })
      processRawRows(rawRows)
    } catch {
      setFileParseError('อ่านไฟล์ไม่ได้: ' + filename)
    }
  }

  function handleFile(file: File) {
    const isExcel = /\.(xlsx|xls|xlsm)$/i.test(file.name)   // ไม่สนตัวพิมพ์ใหญ่/เล็ก (เดิม .XLSX ถูกอ่านเป็นข้อความแล้วพัง)
    setFileReading(true)
    // แยกไฟล์หนักจนหน้าเว็บนิ่ง → รอให้ข้อความ "กำลังอ่านไฟล์" ขึ้นจอก่อน (setTimeout) แล้วค่อยเริ่มแยก
    const done = (fn: () => void | Promise<void>) => setTimeout(async () => { try { await fn() } finally { setFileReading(false) } }, 30)
    const reader = new FileReader()
    reader.onerror = () => setFileReading(false)
    if (isExcel) {
      reader.onload = ev => done(() => processFileBuffer(ev.target?.result as ArrayBuffer, file.name))
      reader.readAsArrayBuffer(file)
    } else {
      reader.onload = ev => done(() => processFileText(ev.target?.result as string, file.name))
      reader.readAsText(file, 'utf-8')
    }
  }

  function isPasteRowSaveable(r: { orderStatus: string; isDuplicate: boolean }): boolean {
    if (r.isDuplicate) return false
    const s = r.orderStatus.trim()
    if (!s) return true
    // รวมสถานะส่งถึงลูกค้าแล้ว (จัดส่งสำเร็จแล้ว/สำเร็จแล้ว/ได้รับสินค้าแล้ว) → บันทึกใหม่พร้อมติ๊กจัดส่งแล้ว
    return s.includes('ต้องจัดส่ง') || s.includes('จัดส่งแล้ว') || isDeliveredStatus(s)
  }

  async function savePasteRows() {
    setPasteSaving(true)
    const today = todayYmd()
    const resetCols = () => { setPasteRows([]); setPasteCol1(''); setPasteCol2(''); setPasteCol3(''); setPasteCol4(''); setPasteCol5(''); setPasteCol6(''); setPasteCol7(''); setPasteCol8(''); setPasteCol9('') }

    const newRows = pasteRows.filter(isPasteRowSaveable)
    const dropoffUpdateRows = pasteRows.filter(r => {
      if (!r.isDuplicate || !r.isDropoff) return false
      const existing = rows.find(row => row.order_number?.trim() === r.orderNumber)
      return existing && !existing.is_dropoff
    })
    // สถานะ excel = สำเร็จ/ผู้ซื้อได้รับสินค้าแล้ว → ติ๊กจัดส่งแล้ว + วันที่ตามช่องเวลาส่งสินค้า
    // (ถ้าติ๊กจัดส่งไปแล้ว → ข้าม ไม่อัพเดทซ้ำ)
    const shippedUpdateRows = pasteRows.filter(r => {
      if (!r.isDuplicate || !isDeliveredStatus(r.orderStatus)) return false
      const existing = rows.find(row => row.order_number?.trim() === r.orderNumber)
      return existing && existing.order_status !== 'จัดส่งแล้ว'
    })
    // สถานะ excel = ยกเลิก + มีออเดอร์ในระบบ → ย้ายเข้าหมวด "ยกเลิก" (ไม่ลบทิ้ง เผื่อดูย้อนหลัง) — ยกเลิกอยู่แล้วข้าม
    const cancelRows = pasteRows.filter(r => {
      if (!r.orderStatus.includes('ยกเลิก') || !r.isDuplicate) return false
      const existing = rows.find(row => row.order_number?.trim() === r.orderNumber)
      return existing && existing.order_status !== 'ยกเลิก'
    })

    // ‼️ 11ต.ค.69 เช็กเลขซ้ำกับฐานข้อมูลจริงก่อนบันทึก — isDuplicate ดูจากรายการบนจอ ถ้าเปิดหน้าค้างข้ามคืน
    //    จะไม่เห็นใบที่คนอื่นเพิ่งลง → นำเข้าไฟล์แล้วได้ออเดอร์ซ้ำ (เคส 2610109UX8GTEK + อีก 4 ใบ)
    const inDb = new Set<string>()
    const newNums = newRows.map(r => r.orderNumber).filter(Boolean)
    for (let i = 0; i < newNums.length; i += 200) {
      const { data, error: err } = await supabase.from('order_entries').select('order_number').in('order_number', newNums.slice(i, i + 200))
      if (err) { setPasteSaving(false); setError(`เช็กเลขออเดอร์ซ้ำไม่สำเร็จ: ${err.message}`); return }
      for (const d of data ?? []) if (d.order_number) inDb.add(d.order_number)
    }
    const insertPayload = newRows.filter(r => !inDb.has(r.orderNumber)).map(r => {
      // สถานะ excel = ส่งถึงลูกค้าแล้ว → บันทึกเป็นจัดส่งแล้วเลย พร้อมวันที่จากช่องเวลาส่งสินค้า
      const delivered = isDeliveredStatus(r.orderStatus)
      return {
        entry_date: (r.paymentDate && r.paymentDate !== '-') ? (toIsoDate(r.paymentDate) || today) : null,
        deadline: toIsoDate(r.deadline) || null,
        shipping_datetime: (toIsoDate(r.deadline) && r.courier) ? calcShipping(toIsoDate(r.deadline)!, r.courier) : null,
        status: 'อยู่ในกำหนด',
        order_number: r.orderNumber || null,
        notes: null,
        price: r.price || null,
        order_status: delivered ? 'จัดส่งแล้ว' : 'รอดำเนินการ',
        is_urgent: delivered,
        shipped_at: delivered ? (toShippedIso(r.shippedDate) || new Date().toISOString()) : null,
        is_installation: false,
        is_dropoff: r.isDropoff,
        dropoff_at: r.isDropoff ? new Date().toISOString() : null,
        admin_name: null, technician: null,
        customer_name: r.customerName || null,
        courier: r.courier || null,
        shipping_date: null, platform: 'Shopee', items: null, installation_date: null,
      }
    })

    const updatedIds: string[] = []
    for (const r of dropoffUpdateRows) {
      const existing = rows.find(row => row.order_number?.trim() === r.orderNumber)
      if (!existing) continue
      const now = new Date().toISOString()
      let { error: err } = await oeUpdate({ is_dropoff: true, dropoff_at: now, updated_at: now }).eq('id', existing.id)
      if (err) ({ error: err } = await oeUpdate({ is_dropoff: true, updated_at: now }).eq('id', existing.id))   // เผื่อยังไม่ได้รัน sql/add_dropoff_at.sql
      if (!err) updatedIds.push(existing.id)
    }

    // ติ๊กจัดส่งแล้วตามสถานะ excel (สำเร็จ/ผู้ซื้อได้รับสินค้าแล้ว)
    const shippedApplied = new Map<string, Partial<Entry>>()
    for (const r of shippedUpdateRows) {
      const existing = rows.find(row => row.order_number?.trim() === r.orderNumber)
      if (!existing) continue
      const now = new Date().toISOString()
      const shippedAt = toShippedIso(r.shippedDate) || existing.shipped_at || now
      const updates = { order_status: 'จัดส่งแล้ว', shipped_at: shippedAt, is_urgent: true, updated_at: now }
      const { error: err } = await oeUpdate(updates).eq('id', existing.id)
      if (!err) {
        shippedApplied.set(existing.id, updates)
        if (existing.order_status !== 'จัดส่งแล้ว') {
          await syncWorkStatus(existing.order_number, existing.customer_name, 'จัดส่งแล้ว', now)
          await logStatus(existing.id, 'จัดส่งแล้ว', now, existing.status_history)
        }
      }
    }

    // ย้ายออเดอร์ที่ยกเลิกใน excel เข้าหมวดยกเลิก
    const cancelApplied = new Map<string, Partial<Entry>>()
    for (const r of cancelRows) {
      const existing = rows.find(row => row.order_number?.trim() === r.orderNumber)
      if (!existing) continue
      const now = new Date().toISOString()
      const updates = { order_status: 'ยกเลิก', updated_at: now }
      const { error: err } = await oeUpdate(updates).eq('id', existing.id)
      if (!err) {
        cancelApplied.set(existing.id, updates)
        await syncWorkStatus(existing.order_number, existing.customer_name, 'ยกเลิก', now)
        await logStatus(existing.id, 'ยกเลิก', now, existing.status_history)
      }
    }

    if (insertPayload.length === 0 && updatedIds.length === 0 && shippedApplied.size === 0 && cancelApplied.size === 0) {
      setPasteSaving(false)
      setModal(null)
      resetCols()
      return
    }

    let insertedRows: Entry[] = []
    if (insertPayload.length > 0) {
      let res = await supabase.from('order_entries').insert(insertPayload.map(p => stampInsert(p))).select()
      // เผื่อยังไม่ได้รัน sql/add_dropoff_at.sql → ตัดคอลัมน์ใหม่ออกแล้วบันทึกใหม่ ไม่ให้อัพไฟล์ Shopee พังทั้งชุด
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      if (res.error) res = await supabase.from('order_entries').insert(insertPayload.map(({ dropoff_at, ...p }) => stampInsert(p))).select()
      if (res.error) { setPasteSaving(false); setError(`บันทึกไม่สำเร็จ: ${res.error.message}`); return }
      insertedRows = res.data as Entry[]
    }

    setPasteSaving(false)
    const insertedIds = new Set(insertedRows.map(r => r.id))
    setRows(prev => [
      ...insertedRows,
      ...prev.filter(r => !insertedIds.has(r.id)).map(r => {
        const shipped = shippedApplied.get(r.id)
        const cancelled = cancelApplied.get(r.id)
        const dropoff = updatedIds.includes(r.id) ? { is_dropoff: true, dropoff_at: new Date().toISOString() } : null
        return (shipped || cancelled || dropoff) ? { ...r, ...dropoff, ...shipped, ...cancelled } as Entry : r
      }),
    ])
    setModal(null)
    resetCols()
  }

  function toggleArr(arr: string[], val: string): string[] {
    return arr.includes(val) ? arr.filter(x => x !== val) : [...arr, val]
  }

  function parseShippingDate(s: string): Date | null {
    if (!s || s === '-') return null
    const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/)
    if (!m) return null
    return new Date(parseInt(m[3]), parseInt(m[2]) - 1, parseInt(m[1]))
  }

  // ตั้งแต่บรรทัดนี้ถึงจบการเรียงลำดับ ทุกอย่างทำงานบนค่า "ตอนโหลดหน้า" (stable) แถวจึงไม่ขยับตอนแก้
  // หมวดออเดอร์รวมงานเคลมด้วย (แท็บทั้งหมดจะได้เรียงงานเคลม/งานติดตั้งปนกันตามวันที่เหลือ)
  const scopedRows = rows.map(stable).filter(r => scope === 'claims' ? isClaimRow(r.platform) : true)

  // ── ตัวเลือกเดือน (ยึดวันที่รับออเดอร์) ──
  const monthKey = (r: Entry) => (r.entry_date ?? '').slice(0, 7) || 'none'
  const monthOptions = (() => {
    const keys = Array.from(new Set(scopedRows.map(monthKey)))
    return { ym: keys.filter(k => k !== 'none').sort().reverse(), hasNone: keys.includes('none') }
  })()
  const monthLabel = (k: string) => {
    if (k === 'none') return 'ไม่ระบุวันที่รับออเดอร์'
    const [y, m] = k.split('-')
    return `${TH_MONTHS[Number(m) - 1]} ${Number(y) + 543}`
  }

  // ปักหมุด: แถวที่ปักไว้ลอยขึ้นบนสุดเสมอ ไม่ว่าจะเรียงคอลัมน์ไหนอยู่ (หมุดใหม่สุดอยู่บน)
  // ‼️ ใช้ค่าสด (หลัง .map(live)) แถวจึงเด้งขึ้นบนทันทีที่กดหมุด
  const pinFirst = (rs: Entry[]): Entry[] => {
    if (!rs.some(r => r.pinned)) return rs
    const at = (r: Entry) => (r.pinned_at ? new Date(r.pinned_at).getTime() : 0)
    return [...rs].sort((a, b) => (a.pinned ? 1 : 0) === (b.pinned ? 1 : 0) ? (a.pinned ? at(b) - at(a) : 0) : (a.pinned ? -1 : 1))
  }

  const searching = search.trim().length > 0
  const searchLc = search.toLowerCase()
  const displayedFrozen = scopedRows.filter(r => {
    const matchMonth = month === 'all' || monthKey(r) === month
    const matchSearch = (r.customer_name ?? '').toLowerCase().includes(searchLc) ||
      (r.order_number ?? '').toLowerCase().includes(searchLc) ||
      // เลขที่ใบ: DR (งานนอก) / DM (เคลม) อยู่ในแถว · IN (งานติดตั้ง) อยู่ในแถวปฏิทินที่ผูกกับใบนี้
      (searching && (matchSerial(r.serial_no, search) || matchSerial(installSerial(instMeta[r.id]?.serial_no), search)
        // เลขนัด AP (โชว์ในคอลัมน์ AP / ใบ QR ของช่าง) → เจอ IN ทุกใบของนัดนั้น · ต้องพิมพ์ AP นำหน้า (เลขเปล่ากันปนกับ DR/IN)
        || (!!r.appointment_id && /^\s*ap/i.test(search) && matchSerial(apById.get(r.appointment_id)?.serial_no, search))))
    const matchStatus = statusFilters.length === 0 || statusFilters.includes(r.order_status ?? '')
    const matchPlatform = platformFilters.length === 0 || platformFilters.includes(r.platform ?? '')
    const matchCourier = courierFilters.length === 0 || courierFilters.includes(r.courier ?? '')
    const matchAdmin = adminFilters.length === 0 || adminFilters.includes(r.admin_name ?? '')
    const matchTech = techFilters.length === 0 || techFilters.includes(r.technician ?? '')
    const matchUrgent = urgentFilter === null || r.is_urgent === urgentFilter
    const matchShipping = (() => {
      if (!shippingDateFrom && !shippingDateTo) return true
      const d = parseShippingDate(r.shipping_datetime)
      if (!d) return false
      if (shippingDateFrom && d < new Date(shippingDateFrom)) return false
      if (shippingDateTo && d > new Date(shippingDateTo + 'T23:59:59')) return false
      return true
    })()
    // จัดส่งแล้ว/ยกเลิก → ย้ายไปอยู่หมวดของตัวเองหมวดเดียว หายจากหมวดอื่นทั้งหมด (ตรรกะอยู่ใน lib/orderTabs.ts)
    // ‼️ ค้นหา = ค้นเฉพาะแท็บที่เลือกอยู่ (เดิมข้ามตัวกรองแท็บ ทำให้อยู่แท็บงานติดตั้ง/งานนอก
    //    แล้วค้นเจองานแท็บอื่นโผล่ปนมา) — จะค้นทุกงานให้กดแท็บ "ทั้งหมด"
    //    ค้นในแท็บ "ทั้งหมด" = เจอทุกใบรวมจัดส่งแล้ว/ยกเลิกด้วย (แต่ตอนไม่ได้ค้น แท็บนี้ยังไม่โชว์ 2 กลุ่มนั้นเหมือนเดิม)
    const matchQuick = (searching && quickFilter === 'all') || matchQuickTab(r, quickFilter as QuickTab, apDoneOf(r))
    const matchIncomplete = !incompleteFilter || (!r.items || r.items.length === 0 || !r.deadline || r.price == null || !r.customer_name || (OUTSIDE_PLATFORMS.includes(r.platform ?? '') && assignedOf(r.order_assigned) === 'รออัพเดท') || ((OUTSIDE_PLATFORMS.includes(r.platform ?? '') || r.is_installation) && (!r.payment_status || r.payment_status === 'ยังไม่ชำระ')))
    const matchUnprinted = !unprintedFilter || !r.printed_at
    const matchPrintedPending = !printedPendingFilter || isPrintedPending(r)
    const matchDropoffPending = !dropoffPendingFilter || isDropoffPending(r)
    const matchStatusStale = !statusStaleFilter || isStatusStale(r)
    // งานในปฏิทินที่ยังไม่ใช่งานติดตั้ง (เช่น รอวัดหน้างาน) ไม่ต้องขึ้นในหมวดออเดอร์
    const matchFromCalendar = !nonOrderIds.has(r.id)
    return matchMonth && matchSearch && matchStatus && matchPlatform && matchCourier && matchAdmin && matchTech && matchUrgent && matchShipping && matchQuick && matchIncomplete && matchUnprinted && matchPrintedPending && matchDropoffPending && matchStatusStale && matchFromCalendar
  })

  if (colorSort) {
    displayedFrozen.sort((a, b) => cmpColor(a, b, colorSort))
  } else if (shipDateSort) {
    displayedFrozen.sort((a, b) => cmpDeadline(a, b, shipDateSort))
  } else if (createdSort) {
    displayedFrozen.sort((a, b) => cmpCreated(a, b, createdSort))
  } else if (updatedSort) {
    displayedFrozen.sort((a, b) => {
      const da = a.updated_at ? new Date(a.updated_at).getTime() : 0
      const db = b.updated_at ? new Date(b.updated_at).getTime() : 0
      return updatedSort === 'desc' ? db - da : da - db
    })
  } else if (daysSort && sortOrder.length > 0) {
    const orderMap = new Map(sortOrder.map((id, i) => [id, i]))
    displayedFrozen.sort((a, b) => (orderMap.get(a.id) ?? 999999) - (orderMap.get(b.id) ?? 999999))
  }

  // ตารางที่โชว์ขึ้นกับแท็บ — คำนวณเฉพาะชุดของแท็บที่เปิดอยู่
  // (เดิมกรอง+เรียงครบทั้ง 3 ชุดทุกครั้งที่หน้าวาดใหม่ เช่นทุกตัวอักษรที่พิมพ์ในช่องค้นหา/ฟอร์ม)
  const tabView: 'all' | 'out' | 'platform' = (quickFilter === 'all' || quickFilter === 'claim' || quickFilter === 'shipped') ? 'all'
    : (quickFilter === 'outside' || quickFilter === 'install') ? 'out' : 'platform'

  // คืนค่าสดก่อนเอาไปวาดบนจอ — ลำดับ/สมาชิกได้จาก stable แล้ว แต่ข้อมูลที่โชว์ต้องเป็นของล่าสุด
  const displayed: Entry[] = tabView === 'platform' ? pinFirst(displayedFrozen.map(live)) : []

  // ตัวเลือกกรองคอลัมน์แอดมิน = รายชื่อในช่องเลือก + ชื่อที่มีอยู่จริงในข้อมูล
  // (ชื่อที่ระบบใส่ให้อัตโนมัติ เช่น น็อต จะได้กรองได้ด้วย ถึงจะไม่มีในช่องเลือก)
  const adminNames = Array.from(new Set([
    ...ADMINS,
    ...rows.map(r => r.admin_name).filter((n): n is string => !!n),
  ]))

  const displayedOut: Entry[] = tabView !== 'out' ? [] : (() => {
    let rs = displayedFrozen
    if (outPlatformFilters.length) rs = rs.filter(r => outPlatformFilters.includes(r.platform ?? ''))
    if (outPaymentFilters.length) rs = rs.filter(r => outPaymentFilters.includes(r.payment_status || 'ยังไม่ชำระ'))
    if (outAssignedFilters.length) rs = rs.filter(r => outAssignedFilters.includes(assignedOf(r.order_assigned)))
    if (outAdminFilters.length) rs = rs.filter(r => outAdminFilters.includes(r.admin_name ?? ''))
    if (outStatusFilters.length) rs = rs.filter(r => outStatusFilters.includes(r.order_status ?? ''))
    if (outDoneFilter !== null) rs = rs.filter(r => !!r.is_urgent === outDoneFilter)
    if (outInstalledFilter !== null) rs = rs.filter(r => !!r.is_dropoff === outInstalledFilter)
    if (outDeadlineFrom || outDeadlineTo) rs = rs.filter(r => {
      if (!r.deadline) return false
      const d = new Date(r.deadline)
      if (outDeadlineFrom && d < new Date(outDeadlineFrom)) return false
      if (outDeadlineTo && d > new Date(outDeadlineTo + 'T23:59:59')) return false
      return true
    })
    if (colorSort) {
      rs = [...rs].sort((a, b) => cmpColor(a, b, colorSort))
    } else if (createdSort) {
      rs = [...rs].sort((a, b) => cmpCreated(a, b, createdSort))
    } else if (outUpdatedSort) {
      rs = [...rs].sort((a, b) => {
        const da = a.updated_at ? new Date(a.updated_at).getTime() : 0
        const db = b.updated_at ? new Date(b.updated_at).getTime() : 0
        return outUpdatedSort === 'desc' ? db - da : da - db
      })
    } else if (outDaysSort) {
      // ‼️ ตัวเทียบอยู่ที่ lib/orderTabs.ts (cmpDeadlineSort) — ตารางใต้ปฏิทินงานติดตั้งใช้ตัวเดียวกัน
      rs = [...rs].sort((a, b) => cmpDeadlineSort(a, b, outDaysSort))
    }
    return pinFirst(rs.map(live))
  })()

  const displayedAll: Entry[] = tabView !== 'all' ? [] : (() => {
    let rs = displayedFrozen
    if (allPlatformFilters.length) rs = rs.filter(r => allPlatformFilters.includes(r.platform ?? ''))
    if (allCourierFilters.length) rs = rs.filter(r => r.is_installation ? allCourierFilters.includes('งานติดตั้ง') : allCourierFilters.includes(r.courier ?? ''))
    if (allStatusFilters.length) rs = rs.filter(r => allStatusFilters.includes(r.order_status ?? ''))
    if (allDoneFilter !== null) rs = rs.filter(r => !!r.is_urgent === allDoneFilter)
    if (allDeadlineFrom || allDeadlineTo) rs = rs.filter(r => {
      const d = r.deadline ? new Date(r.deadline) : null
      if (!d) return false
      if (allDeadlineFrom && d < new Date(allDeadlineFrom)) return false
      if (allDeadlineTo && d > new Date(allDeadlineTo + 'T23:59:59')) return false
      return true
    })
    if (colorSort) {
      rs = [...rs].sort((a, b) => cmpColor(a, b, colorSort))
    } else if (createdSort) {
      rs = [...rs].sort((a, b) => cmpCreated(a, b, createdSort))
    } else if (allUpdatedSort) {
      rs = [...rs].sort((a, b) => {
        const da = a.updated_at ? new Date(a.updated_at).getTime() : 0
        const db = b.updated_at ? new Date(b.updated_at).getTime() : 0
        return allUpdatedSort === 'desc' ? db - da : da - db
      })
    } else if (allDaysSort) {
      // วันต้องส่งของแต่ละแถวคิดครั้งเดียวก่อนเรียง (เดิมแปลงข้อความวันที่ใหม่ทุกครั้งที่เทียบ = หลายหมื่นครั้งต่อการวาด)
      const getMs = (r: Entry) => {
        const isOut = OUTSIDE_PLATFORMS.includes(r.platform ?? '') || r.is_installation
        if (isOut) return r.deadline ? new Date(r.deadline).getTime() : null
        const eff = effShipping(r)
        if (!eff || eff === '-') return null
        const m = eff.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/)
        return m ? new Date(parseInt(m[3]), parseInt(m[2]) - 1, parseInt(m[1])).getTime() : null
      }
      const msOf = new Map<Entry, number | null>(rs.map(r => [r, getMs(r)]))
      rs = [...rs].sort((a, b) => {
        // เรียงน้อยไปมาก: งานเสร็จ (is_urgent) เลื่อนไปอยู่ล่างสุดเสมอ
        if (allDaysSort === 'asc' && !!a.is_urgent !== !!b.is_urgent) return a.is_urgent ? 1 : -1
        const da = msOf.get(a) ?? null, db = msOf.get(b) ?? null
        if (da === null && db === null) return 0
        if (da === null) return 1
        if (db === null) return -1
        if (sameDay(da, db)) return cmpColor(a, b)   // ส่งวันเดียวกัน → เรียงรหัสสี
        return allDaysSort === 'asc' ? da - db : db - da
      })
    }
    return pinFirst(rs.map(live))
  })()

  const activeDisplayed = tabView === 'all' ? displayedAll : tabView === 'out' ? displayedOut : displayed

  const PAGE_SIZE = quickFilter === 'shipped' ? SHIPPED_PAGE_SIZE : Math.max(1, activeDisplayed.length)
  const pageCount = Math.max(1, Math.ceil(activeDisplayed.length / PAGE_SIZE))
  const curPage = Math.min(page, pageCount)
  const pageSlice = <T,>(rs: T[]) => rs.slice((curPage - 1) * PAGE_SIZE, curPage * PAGE_SIZE)
  useEffect(() => { setPage(1) }, [quickFilter, search, month])

  useEffect(() => {
    if (selectAllRef.current) {
      const some = activeDisplayed.some(r => selectedIds.has(r.id))
      const all = activeDisplayed.length > 0 && activeDisplayed.every(r => selectedIds.has(r.id))
      selectAllRef.current.indeterminate = some && !all
    }
  })

  // ‼️ ปิดกล่องระหว่างบอทดึง QT / อ่าน PDF → ผลที่มาทีหลังต้องทิ้ง (เดิมไปกรอกใส่กล่องใบถัดไป + ปุ่มบันทึกโดนกันค้างถึง 3 นาที)
  //    เปิด/ปิดกล่องแต่ละครั้งขยับเลขนี้ — งานที่เริ่มตอนเลขเก่าไม่แตะฟอร์มอีก
  const parseSeq = useRef(0)
  const modalOpen = !!modal
  useEffect(() => {
    if (modalOpen) return
    parseSeq.current++
    setQtBusy(false)
    setOrderParsing(false)
  }, [modalOpen])

  // แปลงข้อความ (จากช่องวางข้อความ หรือจาก PDF ใบเสนอราคา) → กรอกลงฟอร์ม
  // คืน true = แปลงสำเร็จ (พลาด = ขึ้น orderParseError แล้วคืน false) · seq = กล่องที่สั่ง (ปิดไปแล้ว = ไม่กรอก คืน false)
  const parseOrderText = async (text: string, seq?: number): Promise<boolean> => {
    try {
      const res = await fetch('/api/parse-order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) })
      const data = await res.json()
      if (seq !== undefined && seq !== parseSeq.current) return false
      if (!res.ok || data.error) throw new Error(data.error || 'แปลงไม่สำเร็จ')
      const o = data.order || {}
      // ‼️ ไม่เติม customer_name จาก AI — ชื่อลูกค้าเลือกจากทะเบียนในขั้นแรกแล้ว (กัน AI อ่านชื่อเพี้ยนจนโฟลเดอร์ลูกค้าแตก)
      if (o.platform) set('platform', String(o.platform))
      if (o.order_number) set('order_number', String(o.order_number))
      if (o.deadline) set('deadline', String(o.deadline))
      if (o.price != null && o.price !== '') set('price', String(o.price))
      // ค่าส่ง → งานนอก · ค่าติดตั้ง → งานติดตั้ง (ช่องในฟอร์มมีตามประเภทงาน)
      // ‼️ ใช้ isInstallForm (แก้ไขออเดอร์ติดตั้งเดิม addType ไม่ใช่ install → ค่าติดตั้งเคยไม่ลงช่อง)
      const fee = isInstallForm ? o.install_fee : o.ship_fee
      if (fee != null && fee !== '') set(isInstallForm ? 'install_fee' : 'ship_fee', String(fee))
      if (o.discount != null && o.discount !== '' && Number(o.discount) > 0) set('discount', String(o.discount))
      if (o.payment_status) set('payment_status', String(o.payment_status))
      if (o.notes) set('notes', String(o.notes))
      // บริษัทจัดส่งท้ายออเดอร์แพลตฟอร์ม — กรอกให้เฉพาะที่ตรงกับตัวเลือกในระบบ (กันชื่อแปลกๆ ทำให้ช่องว่างเปล่า)
      if (o.courier && COURIERS.includes(String(o.courier))) set('courier', String(o.courier))
      if (o.address) set('address', String(o.address))
      if (o.phone) set('phone', String(o.phone))
      if (Array.isArray(o.items) && o.items.length) setModalItems(o.items)
      return true
    } catch (e: unknown) {
      setOrderParseError(e instanceof Error ? e.message : 'เกิดข้อผิดพลาด')
      return false
    }
  }

  // เลขใบเสนอราคา (QT) → คิวให้บอทเครื่องร้านดึงจาก FlowAccount → แปลงเป็นรายการ/ราคา/ค่าติดตั้งแบบเดียวกับวางข้อความ
  // ‼️ ระหว่างรอ (qtBusy) ปุ่มบันทึกถูกกันไว้ใน save()
  const fetchQuotation = async () => {
    const no = String(modal?.data.quotation_no ?? '').trim().toUpperCase()
    if (!/^QT\d{6,}$/.test(no)) { setQtMsg('เลขใบเสนอราคาต้องเป็นแบบ QT2026120019'); return }
    const seq = parseSeq.current
    const live = () => seq === parseSeq.current   // กล่องที่สั่งยังเปิดอยู่
    setQtBusy(true); setQtMsg('ส่งคำขอให้บอทเครื่องร้าน…')
    try {
      const { data: req, error: e1 } = await supabase.from('flow_requests').insert({ kind: 'qt', doc_no: no }).select('id').single()
      if (e1 || !req) throw new Error(e1?.message || 'ส่งคำขอไม่สำเร็จ')
      if (!live()) return
      setQtMsg('รอบอทดึงข้อมูลจาก FlowAccount… (ไม่เกินราว 1 นาที)')
      type FlowRes = { status: string; result: { text?: string } | null; error: string | null }
      let row: FlowRes | null = null as FlowRes | null
      for (let i = 0; i < 90; i++) {   // รอสูงสุด ~3 นาที
        await new Promise(r => setTimeout(r, 2000))
        if (!live()) return   // ปิดกล่องแล้ว → เลิกรอ
        const { data } = await supabase.from('flow_requests').select('status, result, error').eq('id', (req as { id: string }).id).maybeSingle()
        if (data && data.status !== 'pending') { row = data as FlowRes; break }
      }
      if (!live()) return
      if (!row) throw new Error('บอทยังไม่ตอบ — เครื่องร้านอาจปิดอยู่ หรือ extension ไม่ได้เปิด')
      if (row.status === 'error' || !row.result?.text) throw new Error(row.error || 'ไม่พบใบเสนอราคานี้ใน FlowAccount')
      setQtMsg('ได้ข้อมูลแล้ว กำลังแปลงรายการ…')
      setOrderParseError('')
      const ok = await parseOrderText(row.result.text, seq)
      if (!live()) return
      if (!ok) throw new Error('แปลงรายการไม่สำเร็จ — ลองดึงใหม่ หรืออัปโหลดไฟล์ PDF แทน')
      setQtMsg(`ดึงรายการจาก ${no} แล้ว — ตรวจรายการก่อนบันทึก`)
    } catch (e) {
      if (live()) setQtMsg('ดึงไม่สำเร็จ: ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      if (live()) setQtBusy(false)
    }
  }

  // ดรอปไฟล์ PDF ใบเสนอราคา (งานนอก/งานติดตั้ง) → ดึงข้อความออกมาใส่ช่องวางข้อความ แล้วแปลงกรอกฟอร์มให้เลย
  const handleQuotePdf = async (file: File) => {
    if (!/\.pdf$/i.test(file.name)) { setOrderParseError('รองรับเฉพาะไฟล์ .pdf'); return }
    const seq = parseSeq.current
    const live = () => seq === parseSeq.current   // ปิดกล่องระหว่างอ่าน → ไม่กรอกผลใส่กล่องใบอื่น
    setOrderParsing(true); setOrderParseError('')
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch('/api/parse-pdf', { method: 'POST', body: fd })
      const data = await res.json()
      if (!live()) return
      if (!res.ok || data.error) throw new Error(data.error || 'อ่านไฟล์ไม่สำเร็จ')
      // ใบเสนอราคา FlowAccount มีเลข QT ในไฟล์ → ใส่ช่องเลขใบเสนอราคาให้ (ออเดอร์ IN)
      const qt = String(data.text ?? '').match(/QT\d{6,}/)?.[0]
      if (qt) set('quotation_no', qt)
      if ((await parseOrderText(data.text, seq)) && qt && live()) setQtMsg(`อ่านไฟล์ ${file.name} แล้ว — ตรวจรายการก่อนบันทึก`)
    } catch (e: unknown) {
      if (live()) setOrderParseError(e instanceof Error ? e.message : 'เกิดข้อผิดพลาด')
    } finally {
      if (live()) setOrderParsing(false)
    }
  }

  const handleFormParseItems = async () => {
    if (!itemsPasteText.trim()) return
    setFormParseLoading(true)
    setFormParseError('')
    try {
      const res = await fetch('/api/parse-items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: itemsPasteText }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'แปลงไม่สำเร็จ')
      setModalItems(data.items)
    } catch (e: unknown) {
      setFormParseError(e instanceof Error ? e.message : 'เกิดข้อผิดพลาด')
    } finally {
      setFormParseLoading(false)
    }
  }

  // เปิดป๊อปอัปรายการสินค้า — ถ้าออเดอร์นี้เป็นงานติดตั้ง ดึงรูปหน้างานของแถวในปฏิทินติดตั้งมาแก้ในแผงรูปได้เลย
  // ใบที่กำลังเปิดดูรูปอยู่ — งานอ่านรูปที่ตอบกลับช้าของใบก่อนหน้าห้ามมาทับรูปของใบที่เปิดอยู่ (ปิดหน้าต่างแล้วล้างทิ้ง)
  const photoReqRef = useRef('')
  // id ออเดอร์ที่ยังอ่านรูปหน้างานเดิมไม่สำเร็จ (กำลังโหลด/โหลดพลาด) → ห้ามเขียนรายการรูปของใบนั้นทับ
  const photoLoadPendingRef = useRef<string | null>(null)
  useEffect(() => { if (!modal && !itemsModal) photoReqRef.current = '' }, [modal, itemsModal])

  const openItemsModal = async (r: Entry) => {
    photoReqRef.current = `items:${r.id}`
    const f = feeOf(r)
    const fv = f?.amount != null ? String(f.amount) : ''
    setItemsCardAll([])
    setItemsModal({ id: r.id, items: Array.isArray(r.items) ? r.items : [], instId: null, isInst: !!r.is_installation,
      fee: f ? { key: r.is_installation ? 'install_fee' : 'ship_fee', label: f.label, val: fv, orig: fv } : null,
      disc: f ? { val: r.discount != null ? String(r.discount) : '', orig: r.discount != null ? String(r.discount) : '' } : null })
    setItemsModalPasteText('')
    ph.begin([], null)
    if (!r.is_installation) return
    const { data } = await supabase.from('installations').select('id').eq('source_order_id', r.id).maybeSingle()
    if (!data || photoReqRef.current !== `items:${r.id}`) return
    // ‼️ อ่านรูปเดิมไม่สำเร็จ = ไม่เปิดช่องรูป (instId ว่าง → กดบันทึกไม่แตะรูป) — เดิมถือว่า "ยังไม่มีรูป" แล้วบันทึกทับจนรูปเดิมหาย
    const { data: pRow, error: pErr } = await supabase.from('installations').select('photos').eq('id', data.id).maybeSingle()
    if (pErr || photoReqRef.current !== `items:${r.id}`) return
    ph.begin(Array.isArray(pRow?.photos) ? pRow.photos : [], data.id)
    setItemsModal(m => m && m.id === r.id ? { ...m, instId: data.id } : m)
  }

  const closeItemsModal = () => { setItemsModal(null); setItemsModalError(''); ph.cancel() }

  // เปิดฟอร์มแก้ไขออเดอร์ → ถ้าเป็นงานติดตั้ง ดึงรูปหน้างานของแถวในปฏิทินติดตั้งมาให้แก้ได้เลย
  const loadOrderPhotos = async (r: Entry) => {
    photoReqRef.current = `edit:${r.id}`
    ph.begin([], null)
    if (!r.is_installation) return
    photoLoadPendingRef.current = r.id
    const { data, error: pErr } = await supabase.from('installations').select('id, photos').eq('source_order_id', r.id).maybeSingle()
    if (pErr || photoReqRef.current !== `edit:${r.id}`) return
    if (data) ph.begin(Array.isArray(data.photos) ? data.photos : [], data.id)
    if (photoLoadPendingRef.current === r.id) photoLoadPendingRef.current = null
  }

  // บันทึกรูปหน้างานลงแถวงานติดตั้งที่ผูกกับออเดอร์ (syncInstallation สร้าง/อัปเดตแถวให้ก่อนหน้านี้แล้ว)
  const saveOrderPhotos = async (orderId: string) => {
    // ไม่ได้แตะรูปในหน้าต่างนี้ → ไม่เขียนรายการรูป (เดิมเขียนทุกครั้ง: กดบันทึกก่อนรูปเดิมโหลดเสร็จ/โหลดพลาด = รูปหน้างานหายหมด
    // และรูปที่ช่างเพิ่มจากหน้าปฏิทินระหว่างเปิดฟอร์มค้างไว้ก็โดนทับ)
    if (!ph.isDirty()) { ph.commit(); return }
    if (photoLoadPendingRef.current === orderId) { ph.cancel(); throw new Error('รูปหน้างานเดิมโหลดไม่สำเร็จ จึงยังไม่ได้บันทึกรูปที่เพิ่ม/ลบ — เปิดแก้ใหม่แล้วลองอีกครั้ง') }
    const { data } = await supabase.from('installations').select('id').eq('source_order_id', orderId).maybeSingle()
    if (!data) return
    const { error: pErr } = await instUpdate({ photos: ph.photos, updated_at: new Date().toISOString() }).eq('id', data.id)
    if (pErr) setError(photoSaveError(pErr.message))   // ออเดอร์บันทึกไปแล้ว บอกเฉพาะส่วนรูปที่พลาด
    else ph.commit()
  }

  const handleParseItems = async () => {
    if (!itemsModalPasteText.trim()) return
    setItemsModalLoading(true)
    setItemsModalError('')
    try {
      const res = await fetch('/api/parse-items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: itemsModalPasteText }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'แปลงไม่สำเร็จ')
      setItemsModal(m => m ? { ...m, items: data.items } : null)
    } catch (e: unknown) {
      setItemsModalError(e instanceof Error ? e.message : 'เกิดข้อผิดพลาด')
    } finally {
      setItemsModalLoading(false)
    }
  }

  // บันทึกวัน/เวลาต้องส่งจากการจิ้มแก้ในคอลัมน์ — ค่าที่ผู้ใช้ตั้ง = วันส่งจริงที่โชว์
  // dropoff โชว์ +2 วันจากค่าดิบ จึงแปลงกลับ -2 ก่อนเก็บ ให้โชว์ตรงกับที่ตั้งไว้
  const saveShipDt = async (r: Entry, dateStr: string, timeStr: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return
    const [y, mo, da] = dateStr.split('-').map(Number)
    const d = new Date(y, mo - 1, da)
    if (r.is_dropoff) d.setDate(d.getDate() - 2)
    const [h, mi] = timeStr.split(':')
    const raw = `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()},${h.padStart(2, '0')}:${mi}:00`
    const now = new Date().toISOString()
    const { error: err } = await oeUpdate({ shipping_datetime: raw, updated_at: now }).eq('id', r.id)
    if (!err) setRows(prev => prev.map(x => x.id === r.id ? { ...x, shipping_datetime: raw, updated_at: now } : x))
  }

  // คอลัมน์ต้องส่งภายใน: จิ้มแล้วโผล่ [เลือกวัน][เลือกเวลา]✓ แบบเดียวกับนัดหมายในปฏิทินงานติดตั้ง บันทึกทันทีที่เลือก
  const shipDtCell = (r: Entry, eff: string | null) => {
    const editing = shipDtEdit?.id === r.id ? shipDtEdit : null
    const m = (eff || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}),(\d{1,2}):(\d{2})/)
    if (editing) {
      const timeOpts = TIMES.includes(editing.time) ? TIMES : [editing.time, ...TIMES]
      return (
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="date" autoFocus value={/^\d{4}-\d{2}-\d{2}$/.test(editing.date) ? editing.date : ''}
            onChange={e => { if (e.target.value) { setShipDtEdit({ ...editing, date: e.target.value }); saveShipDt(r, e.target.value, editing.time) } }}
            onMouseDown={e => { e.preventDefault(); try { (e.target as HTMLInputElement).showPicker() } catch {} }}
            style={{ border: '1px solid var(--blue)', borderRadius: 6, padding: '4px 7px', fontSize: 11, outline: 'none' }} />
          <select value={editing.time}
            onChange={e => { setShipDtEdit({ ...editing, time: e.target.value }); saveShipDt(r, editing.date, e.target.value) }}
            style={{ border: '1px solid var(--blue)', borderRadius: 6, padding: '4px 7px', fontSize: 11, outline: 'none' }}>
            {timeOpts.map(t => <option key={t}>{t}</option>)}
          </select>
          <button onClick={() => setShipDtEdit(null)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', fontSize: 14 }}>✓</button>
        </div>
      )
    }
    const open = () => setShipDtEdit({
      id: r.id,
      date: m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : '',
      time: m ? `${parseInt(m[4])}:${m[5]}` : '13:00',
    })
    if (!m) return (
      <span onClick={open} title="จิ้มเพื่อตั้งวันส่ง" style={{ color: 'var(--ink-4)', fontWeight: 400, cursor: 'pointer' }}>รอกำหนด</span>
    )
    return <span onClick={open} title="จิ้มเพื่อแก้วันเวลาส่ง" style={{ cursor: 'pointer' }}>{eff}</span>
  }

  const saveTextCell = async (id: string, field: string, val: string) => {
    const now = new Date().toISOString()
    const row = rows.find(r => r.id === id)
    const oldVal = row ? (row as any)[field] ?? null : null
    // แถวเคลม: บันทึกลงตาราง claims เฉพาะช่องที่มีจริง (ช่องอื่นบอกให้ไปแก้ที่หน้าเคลม)
    if (row && isClaimEntry(row)) {
      const patch = claimFieldPatch(field, val || null)
      if (!patch) { setError('ช่องนี้ของงานเคลมแก้ได้ที่หน้าเคลม'); setEditCell(null); return }
      const { error: cErr } = await claimUpdate({ ...patch, updated_at: now }).eq('id', id)
      if (cErr) setError(`บันทึกงานเคลมไม่สำเร็จ: ${cErr.message}`)
      else setRows(prev => prev.map(r => r.id === id ? { ...r, [field]: val || null, updated_at: now } as Entry : r))
      setEditCell(null)
      return
    }
    const { error: err } = await oeUpdate({ [field]: val || null, updated_at: now }).eq('id', id)
    if (!err) {
      const sy = window.scrollY
      flushSync(() => setRows(prev => prev.map(r => r.id === id ? { ...r, [field]: val || null, updated_at: now } as Entry : r)))
      window.scrollTo(window.scrollX, sy)
      await pushToInstall(row, { [field]: val || null })
      if ((oldVal ?? '') !== (val || '')) trackOrderField(id, { [field]: val || null, updated_at: now }, { [field]: oldVal, updated_at: row?.updated_at ?? null }, `แก้ข้อมูล ${row?.order_number || row?.customer_name || ''}`)
    }
    setEditCell(null)
  }

  // คอลัมน์วันที่ติดตั้ง: บันทึกวันนัด (deadline) + เวลานัด (install_time) จากการจิ้มแก้ในตาราง
  const saveInstallDt = async (id: string, dateStr: string, timeStr: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return
    const now = new Date().toISOString()
    const row = rows.find(r => r.id === id)
    const updates = { deadline: dateStr, install_time: timeStr, updated_at: now }
    const { error: err } = await oeUpdate(updates).eq('id', id)
    if (!err) {
      setRows(prev => prev.map(r => r.id === id ? { ...r, ...updates } as Entry : r))
      await pushToInstall(row, updates)   // ‼️ ย้ายวันนัดในตาราง = ต้องย้ายในปฏิทินด้วย
      if (row) trackOrderField(id, updates, prevOf(row, updates), `แก้วันติดตั้ง ${row.order_number || row.customer_name || ''}`)
    }
  }

  // ล้างวันนัด → ช่องวันที่นัดหมายกลับไปขึ้น "รอนัดหมาย" (ตัวเลือกในกล่องแก้วันนัด)
  const clearInstallDt = async (id: string) => {
    const now = new Date().toISOString()
    const row = rows.find(r => r.id === id)
    const updates: Record<string, unknown> = { deadline: null, installation_date: null, install_time: null, updated_at: now }
    const { error: err } = await oeUpdate(updates).eq('id', id)
    if (!err) {
      setRows(prev => prev.map(r => r.id === id ? { ...r, ...updates } as Entry : r))
      await pushToInstall(row, updates)   // ‼️ ล้างวันนัดในตาราง = ล้างในปฏิทินด้วย
      if (row) trackOrderField(id, updates, prevOf(row, updates), `ยกเลิกวันนัดติดตั้ง ${row.order_number || row.customer_name || ''}`)
    }
    setInstallDtEdit(null)
  }

  // dropdown ติดตั้ง: ติดตั้งแล้ว / ติดตั้ง50% — เลือก 50% จะล้างวันนัดเดิมให้ขึ้น "รอนัดหมาย" รอนัดใหม่
  // is_dropoff คงไว้เป็นธง "ติดตั้งแล้ว" เพื่อให้ filter/จอเดิมทำงานเหมือนเดิม
  const handleInstallStatus = async (r: Entry, val: string) => {
    const now = new Date().toISOString()
    const updates: Record<string, unknown> = { install_status: val || null, is_dropoff: val === 'ติดตั้งแล้ว', updated_at: now }
    if (val === 'ติดตั้ง50%') updates.deadline = null
    // ติดตั้งแล้ว = ถือว่างานเสร็จ (สถานะงานเปลี่ยนเป็น "ติดตั้งแล้ว" ต่อด้านล่างผ่าน applyField ให้ลงประวัติ/กระดานงาน)
    if (val === 'ติดตั้งแล้ว') { updates.is_urgent = true; updates.done_at = r.done_at || now }
    const { error: err } = await oeUpdate(updates).eq('id', r.id)
    if (!err) {
      if (val === 'ติดตั้งแล้ว' && r.order_status !== 'จัดส่งแล้ว') await applyField(r.id, 'order_status', 'จัดส่งแล้ว')
      const sy = window.scrollY
      flushSync(() => setRows(prev => prev.map(row => row.id === r.id ? { ...row, ...updates } as Entry : row)))
      window.scrollTo(window.scrollX, sy)
      await pushToInstall(r, updates)
      trackOrderField(r.id, updates, prevOf(r, updates), `แก้สถานะติดตั้ง ${r.order_number || r.customer_name || ''}`)
    }
  }

  // แก้ "งาน"/"สถานะ" ในแท็บงานติดตั้ง → เขียนกลับตาราง installations แล้ว sync ค่าที่ใบออเดอร์ใช้ร่วมกัน
  const saveInstMeta = async (orderId: string, patch: Partial<InstMeta>) => {
    const cur = instMeta[orderId]
    if (!cur) return
    const now = new Date().toISOString()
    const { error: err } = await instUpdate({ ...patch, updated_at: now }).eq('id', cur.id)
    if (err) { setError(`บันทึกไม่สำเร็จ: ${err.message}`); return }
    const merged = { ...cur, ...patch }
    setInstMeta(prev => ({ ...prev, [orderId]: merged }))
    // งานที่ไม่ใช่ "งานติดตั้ง" ไม่โชว์ในหมวดออเดอร์ (แถวจะหายไปอยู่ในปฏิทินอย่างเดียว)
    setNonOrderIds(prev => {
      const next = new Set(prev)
      if (merged.work_type !== 'งานติดตั้ง') next.add(orderId); else next.delete(orderId)
      return next
    })
    const orderPatch = orderPatchFromInstall(patch as Record<string, unknown>, { ...merged, id: cur.id })
    if (Object.keys(orderPatch).length) {
      orderPatch.updated_at = now
      const { error: e2 } = await oeUpdate(orderPatch).eq('id', orderId)
      if (!e2) {
        const sy = window.scrollY
        flushSync(() => setRows(prev => prev.map(row => row.id === orderId ? { ...row, ...orderPatch } as Entry : row)))
        window.scrollTo(window.scrollX, sy)
      }
    }
  }

  // เปลี่ยนคอลัมน์ "งาน" — ไม่ใช่งานติดตั้งแล้ว แถวจะหายจากหมวดออเดอร์ (ไปอยู่ในปฏิทินติดตั้งอย่างเดียว) จึงถามก่อน
  const changeInstWork = async (orderId: string, val: string) => {
    const cur = instMeta[orderId]
    if (!cur || val === cur.work_type) return
    if (val !== 'งานติดตั้ง' && !(await ask(`เปลี่ยนเป็น "${val}"?
แถวนี้จะหายจากหมวดออเดอร์ ไปดูต่อได้ที่ปฏิทินงานติดตั้ง`, { okText: 'เปลี่ยน' }))) return
    // สถานะเดิมอาจไม่มีในลิสต์ของงานใหม่ → ปรับให้เป็นตัวแรกของงานนั้น
    const opts = statusOptions(val)
    const patch: Partial<InstMeta> = { work_type: val }
    if (!opts.includes(normStatus(cur.installation_status))) patch.installation_status = opts[0]
    await saveInstMeta(orderId, patch)
  }

  // ทำซ้ำ (duplicate) — เปิดกล่องเพิ่มรายการที่กรอกค่าจากใบเดิมไว้ให้แล้ว ตรวจ/แก้ก่อนกดบันทึกเป็นใบใหม่
  // ‼️ ไม่ก๊อป: เลขคำสั่งซื้อ · สถานะงาน/วันที่เสร็จ-จัดส่ง · เลขพัสดุ · เวลาปริ้น · ยอดที่ชำระแล้ว (ของใบเดิมทั้งนั้น)
  const duplicateRow = (r: Entry) => {
    setOpenAction(null); setActionRect(null)
    const type = r.is_installation ? 'install'
      : OUTSIDE_PLATFORMS.includes(r.platform ?? '') ? 'outside' : 'platform'
    setAddType(type)
    setModalTab('form')
    setModal({ mode: 'add', data: {
      ...r,
      id: undefined,
      order_number: '',
      entry_date: todayYmd(),
      order_status: 'รอดำเนินการ',
      status: 'อยู่ในกำหนด',
      order_assigned: 'รออัพเดท',
      is_urgent: false,
      payment_status: 'ยังไม่ชำระ',
      paid_amount: null, deposit: null,
      printed_at: null, shipments: null, done_at: null, shipped_at: null, shipping_datetime: '',
      rail_packed: false, rail_packed_at: null, install_status: undefined, status_history: null,
      created_at: undefined, updated_at: undefined,
    } as Partial<Entry> })
    ph.begin([], null)
    setModalItems(Array.isArray(r.items) ? (r.items as Item[]).map(it => ({ ...it })) : [])
    setItemsPasteText('')
    setOrderParseError('')
  }

  // ทะเบียนลูกค้าจากออเดอร์ที่มีอยู่ (ตรรกะการค้นอยู่ที่ lib/customerBook.ts)
  const customerBook = useMemo(
    () => buildCustomerBook(rows.map(r => ({ name: r.customer_name, phone: r.phone, order_number: r.order_number, date: r.entry_date }))),
    [rows])

  // ได้ชื่อลูกค้าแล้ว → เปิดฟอร์มกรอกออเดอร์ตามปกติ (เบอร์เดิมเติมให้ แก้ทับได้)
  const openAddFormFor = (type: 'platform' | 'outside' | 'install' | 'claim', extra: object, name: string, phone: string) => {
    setAddType(type)
    setModalTab('form')
    setModal({ mode: 'add', data: { ...emptyForm(), shipping_datetime: '', ...extra, ...(name ? { customer_name: name } : {}), ...(phone ? { phone } : {}) } })
    ph.begin([], null)
    setModalItems([])
    setItemsPasteText('')
    setOrderParseError('')
    setCustStep(null)
    setQtMsg('')
  }
  // แท็บไหนติดไฟอยู่ — หน้า "วาง Copy" ไม่มีปุ่มแล้ว แต่เป็นหน้าที่โชว์ผลหลังวางไฟล์ จึงนับเป็นแท็บ Drop ไฟล์
  const tabOn = (t: 'form' | 'paste' | 'file') => modalTab === t || (t === 'form' && (addType === 'install' || addType === 'outside')) || (t === 'file' && modalTab === 'paste')

  const openAddForm = (name: string, phone: string) => {
    if (!custStep) return
    // เข้ามาทางแท็บ Drop ไฟล์ แล้วขอไปกรอกฟอร์ม → เติมชื่อลงกล่องที่เปิดค้างอยู่ ไม่เปิดใหม่ทับของที่กรอกไว้
    if (custStep.keepModal) {
      setModal(m => m ? { ...m, data: { ...m.data, customer_name: name, ...(phone && !m.data.phone ? { phone } : {}) } } : m)
      setModalTab('form')
      setCustStep(null)
      return
    }
    openAddFormFor(custStep.type, custStep.extra, name, phone)
  }

  // ช่องเลือกในแถวตาราง (แอดมิน / ช่าง / ลงออเดอร์) — ใช้ CreamSelect ให้เมนูคลี่ลงแบบมีอนิเมชั่นและเป็นโทนครีม
  const rowSelect = (value: string, opts: string[], onPick: (v: string) => void,
    o: { maxWidth?: number; title?: string; blank?: boolean; dim?: boolean; bold?: boolean; tech?: boolean } = {}) => (
    <CreamSelect value={value} onChange={onPick} className={`cs-inline${o.tech ? techClass(value) : ''}`} title={o.title} menuMinWidth={140}
      style={{ border: 'none', background: 'transparent', fontSize: 12, cursor: 'pointer', outline: 'none',
        color: o.dim ? 'var(--ink-4)' : 'var(--ink)', fontWeight: o.bold ? 600 : 400, padding: 0, maxWidth: o.maxWidth,
        display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: 'inherit' }}
      options={[...(o.blank ? [{ value: '', label: '—' }] : []), ...Array.from(new Set([...opts, value].filter(Boolean))).map(x => ({ value: x, label: x, color: o.tech ? techColor(x) : undefined }))]}
      renderValue={c => (<>
        <span className="cs-value" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{c?.label ?? '—'}</span>
        <svg className="cs-chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
      </>)} />
  )

  // ช่องเลือกโซน/ช่าง ในแท็บงานติดตั้ง (ค่าอยู่ตาราง installations)
  const instSelectCell = (orderId: string, ins: InstMeta | undefined, field: 'install_zone' | 'technician_type', opts: string[]) => {
    if (!ins) return <span style={{ color: 'var(--ink-4)' }}>—</span>
    const val = ins[field] ?? ''
    return (
      <CreamSelect value={val} onChange={v => {
        const patch: Partial<InstMeta> = { [field]: v || null }
        saveInstMeta(orderId, patch)
      }} className="cs-inline" menuMinWidth={150}
        style={{ border: 'none', background: 'transparent', fontSize: 12, cursor: 'pointer', outline: 'none', fontWeight: val ? 600 : 400, color: val ? 'var(--ink-2)' : 'var(--ink-4)', padding: 0, display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: 'inherit' }}
        options={[{ value: '', label: '—' }, ...Array.from(new Set([...opts, val].filter(Boolean))).map(o => ({ value: o, label: o }))]}
        renderValue={o => (<>
          <span className="cs-value">{o?.label ?? '—'}</span>
          <svg className="cs-chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
        </>)} />
    )
  }

  // แก้ช่องไหนในหมวดออเดอร์ → แก้ช่องเดียวกันในแถวปฏิทินงานติดตั้งที่ผูกกันไว้ (sync สองทาง)
  // ‼️ ต้องเรียกทุกทางที่เขียน order_entries ของงานติดตั้ง ไม่ใช่แค่ตอนบันทึกจากกล่องแก้ออเดอร์
  //    (เดิมแก้วันนัด/ลูกค้า/เบอร์/จังหวัด/Maps/หมายเหตุ/แพลตฟอร์ม ตรงตาราง แล้วปฏิทินไม่ขยับตาม)
  // กติกาแปลงช่องอยู่ที่ lib/installOrderSync.ts (installPatchFromOrder) — ทางกลับคือ orderPatchFromInstall
  const pushToInstall = async (row: Entry | undefined, patch: Record<string, unknown>) => {
    if (!row?.is_installation || row.appointment_id) return   // IN จากนัดหมาย AP ไม่ใช้ปฏิทินเก่า (เหมือน syncInstallation)
    const instPatch = installPatchFromOrder(patch, { ...row, ...patch } as Record<string, unknown>)
    if (!Object.keys(instPatch).length) return
    instPatch.updated_at = new Date().toISOString()
    const { error: err } = await instUpdate(instPatch).eq('source_order_id', row.id)
    if (err) setError(`อัพเดทปฏิทินงานติดตั้งไม่สำเร็จ: ${err.message}`)
    else setInstMeta(prev => {
      const cur = prev[row.id]
      // สถานะติดตั้งเปลี่ยน → คอลัมน์ "สถานะ" ในแท็บนี้ต้องขยับตามทันที ไม่ต้องรอรีเฟรช
      return cur && typeof instPatch.installation_status === 'string'
        ? { ...prev, [row.id]: { ...cur, installation_status: instPatch.installation_status as string } }
        : prev
    })
  }

  const handlePaymentStatus = async (r: Entry, val: string) => {
    const now = new Date().toISOString()
    const updates: Record<string, unknown> = { payment_status: val, updated_at: now }
    // มัดจำ50% → ลงยอดชำระแล้ว + ยอดที่เหลือให้เลย (ครึ่งหนึ่งของยอดทั้งหมด) · มัดจำธรรมดา = รอกรอกยอดเอง
    if (val === 'มัดจำ50%' && r.price) { updates.deposit = r.price / 2; updates.paid_amount = r.price / 2 }
    else if (val === 'มัดจำ') { updates.deposit = null; updates.paid_amount = null }
    else if (val === 'ชำระครบ' && r.price) { updates.deposit = null; updates.paid_amount = r.price }
    else if (val === 'ยังไม่ชำระ') { updates.deposit = null; updates.paid_amount = null }
    const { error: err } = await oeUpdate(updates).eq('id', r.id)
    if (!err) {
      const sy = window.scrollY
      flushSync(() => setRows(prev => prev.map(row => row.id === r.id ? { ...row, ...updates, updated_at: now } as Entry : row)))
      window.scrollTo(window.scrollX, sy)
      await pushToInstall(r, updates)
      trackOrderField(r.id, updates, prevOf(r, updates), `แก้การชำระ ${r.order_number || r.customer_name || ''}`)
    }
  }

  const saveNumericCell = async (id: string, field: string, val: string) => {
    const num = parseMoney(val)
    if (num === undefined) return   // อ่านไม่ออก (พิมพ์อะไรที่ไม่ใช่ตัวเลข) → ไม่บันทึก ปล่อยยอดเดิมไว้
    const now = new Date().toISOString()
    const row = rows.find(r => r.id === id)
    const oldVal = row ? (row as any)[field] ?? null : null
    // กรอก "ชำระแล้ว" → คำนวณยอดที่เหลือ (ชำระก่อนจัดส่ง/หลังติดตั้ง) ให้เลย
    const extra = field === 'paid_amount' && row?.price != null && num != null
      ? { deposit: Math.max(0, Number(row.price) - num) } : {}
    const { error: err } = await oeUpdate({ [field]: num, ...extra, updated_at: now }).eq('id', id)
    if (!err) {
      const sy = window.scrollY
      flushSync(() => setRows(prev => prev.map(r => r.id === id ? { ...r, [field]: num, ...extra, updated_at: now } as Entry : r)))
      window.scrollTo(window.scrollX, sy)
      await pushToInstall(row, { [field]: num, ...extra })
      if (oldVal !== num) trackOrderField(id, { [field]: num, updated_at: now }, { [field]: oldVal, updated_at: row?.updated_at ?? null }, `แก้ข้อมูล ${row?.order_number || row?.customer_name || ''}`)
    }
    setEditCell(null)
  }

  function getPrintRows(maxDays: number) {
    // ปริ้นต้องดูค่าสด ไม่ใช่ค่าตอนโหลดหน้า — ติ๊กงานเสร็จแล้วต้องไม่ติดมาในใบปริ้น
    return scopedRows.map(live).filter(r => {
      if (isClaimEntry(r)) return false   // ใบงานเคลมปริ้นที่หน้าเคลม (ฟอร์มคนละแบบ)
      if (r.is_urgent) return false
      const es = effShipping(r)
      const d = es ? daysRemaining(es) : null
      return d !== null && d < maxDays
    }).sort((a, b) => {
      const parseD = (r: Entry) => {
        const es = effShipping(r)
        if (!es || es === '-') return null
        const m = es.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/)
        return m ? new Date(parseInt(m[3]), parseInt(m[2]) - 1, parseInt(m[1])) : null
      }
      const da = parseD(a), db = parseD(b)
      if (!da && !db) return 0
      if (!da) return 1
      if (!db) return -1
      return da.getTime() - db.getTime()
    })
  }

  // คอลัมน์ของใบปริ้นแบบตาราง — ชุดเดียวกับคอลัมน์บนหน้าจอของแท็บนั้น (COLUMN_DEFS) ติ๊กเลือกได้ในป๊อปอัปปริ้น
  const printColDefs = (): PrintCol<Entry>[] => {
    const esc = (v: unknown) => String(v ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!))
    const dOnly = (v?: string | null) => v ? new Date(v).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: 'numeric' }) : ''
    const stamp = (v?: string | null) => v
      ? `${new Date(v).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })} ${new Date(v).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}`
      : ''
    const money = (v: number | null | undefined) => v != null ? Number(v).toLocaleString('th-TH') : '-'
    // วันกำหนดที่แท็บนั้นยึด — แพลตฟอร์ม=วันต้องส่ง · ทั้งหมด=effectiveDueDate · งานนอก/ติดตั้ง=deadline
    const effOf = (r: Entry) => colTabKey === 'platform' ? effShipping(r)
      : colTabKey === 'all' ? effectiveDueDate(r)
      : (r.deadline || '')
    const daysOf = (r: Entry) => { const d = effOf(r); return d ? daysRemaining(d) : null }

    const cellById: Record<string, (r: Entry) => string> = {
      days: r => {
        if (r.order_status === 'ยกเลิก') return 'ยกเลิก'
        if (r.order_status === 'จัดส่งแล้ว') return 'งานเสร็จแล้ว'
        if (r.is_urgent) return 'งานเสร็จ'
        if (r.order_status === 'เสร็จสิ้น') return 'เสร็จสิ้น'
        const d = daysOf(r)
        if (d === null) return 'รอกำหนด'
        // IN ของนัด AP: deadline = วันที่ออเดอร์ต้องเสร็จ แยกจากวันนัดติดตั้ง (user 13ธ.ค.69 ไม่ให้รวมกัน)
        return d === 0 && r.appointment_id ? 'ต้องเสร็จวันนี้' : d === 0 && colTabKey === 'install' ? 'ต้องติดตั้งวันนี้' : daysLabel(d)
      },
      serial: r => esc(instMeta[r.id]?.serial_no || '-'),
      deadline: r => {
        if (r.order_status === 'จัดส่งแล้ว') return 'จัดส่งแล้ว'
        if (colTabKey === 'install') {
          if (installStatusOf(r) === 'ติดตั้งแล้ว') return 'ติดตั้งแล้ว'
          if (!r.deadline) return 'รอนัดหมาย'
          return esc(`${dOnly(r.deadline)}${r.install_time ? ` ${r.install_time} น.` : ''}`)
        }
        if (colTabKey === 'all' && !(OUTSIDE_PLATFORMS.includes(r.platform ?? '') || r.is_installation)) return esc(effShipping(r) || 'รอกำหนด')
        return esc(dOnly(r.deadline) || 'รอกำหนด')
      },
      shipping: r => r.order_status === 'จัดส่งแล้ว' ? 'จัดส่งแล้ว' : esc(effShipping(r) || '-'),
      work: r => esc(instMeta[r.id]?.work_type || '-'),
      order_number: r => esc(r.order_number || '-'),
      customer: r => esc(r.customer_name || '-'),
      platform: r => esc(r.platform || '-'),
      courier: r => r.is_installation && colTabKey === 'all' ? 'งานติดตั้ง' : esc(r.courier || '-'),
      price: r => r.price ? esc(`${money(r.price)} ฿${r.net_income != null ? ` (รับจริง ${money(r.net_income)})` : ''}`) : '-',
      total: r => money(r.price),
      items: r => [...formatItemLines(r.items ?? []), ...(feeText(r) ? [`+ ${feeText(r)}`] : [])].map(l => esc(l)).join('<br>') || '-',
      payment: r => esc(r.payment_status || 'ยังไม่ชำระ'),
      paid: r => (!r.payment_status || r.payment_status === 'ยังไม่ชำระ') ? '-'
        : r.payment_status === 'ชำระครบ' && r.paid_amount == null ? money(r.price)
        : money(r.paid_amount),
      paybefore: r => {
        if (r.payment_status === 'ชำระครบ' || !r.payment_status || r.payment_status === 'ยังไม่ชำระ') return '-'
        const auto = r.paid_amount != null && r.price != null ? Math.max(0, Number(r.price) - Number(r.paid_amount))
          : r.payment_status === 'มัดจำ50%' && r.price ? r.price / 2 : null
        return auto != null ? money(auto) : money(r.deposit)
      },
      assigned: r => esc(assignedOf(r.order_assigned)),
      admin: r => esc(r.admin_name || '-'),
      tech: r => esc(r.technician || '-'),
      status: r => esc(r.order_status || '-'),
      dropoff: r => r.is_dropoff ? '✓' : '-',
      done: r => r.is_urgent ? esc(`✓ ${stamp(r.done_at)}`.trim()) : '-',
      shipped: r => r.order_status === 'จัดส่งแล้ว' ? esc(`✓ ${stamp(r.shipped_at)}`.trim()) : '-',
      installed: r => esc(installStatusOf(r) || '-'),
      inststatus: r => { const ins = instMeta[r.id]; return ins ? esc(statusLabel(normStatus(ins.installation_status), ins.work_type)) : '-' },
      rail: r => !hasRail(r) ? '-' : r.rail_packed ? esc(`✓ ${stamp(r.rail_packed_at)}`.trim()) : 'ยังไม่แพ็ค',
      created: r => esc(dOnly(r.entry_date) || '-'),
      outsource: r => esc(r.outsource || '-'),
      province: r => esc(r.province || '-'),
      zone: r => esc(instMeta[r.id]?.install_zone || '-'),
      insttech: r => esc(instMeta[r.id]?.technician_type || '-'),
      address: r => esc(r.address || '-'),
      ship_address: r => esc(r.address || '-'),
      phone: r => esc(r.phone || '-'),
      maps: r => esc(r.location_link || '-'),
      pay_date: r => esc(dOnly(r.entry_date) || 'ยังไม่ชำระ'),
      ship_date: r => esc(dOnly(r.deadline) || '-'),
      notes: r => esc(r.notes || '-'),
      updated: r => esc(stamp(r.updated_at) || '-'),
    }

    // คอลัมน์ที่ติ๊กมาให้ตั้งแต่แรก = ชุดเดิมของใบปริ้นตาราง ที่เหลือเลือกเพิ่มเองได้
    const DEFAULT_ON = ['days', 'deadline', 'shipping', 'order_number', 'customer', 'tech', 'platform', 'status', 'courier']
    // คอลัมน์ "ปริ้น" เป็นปุ่มบนหน้าจอ ไม่มีความหมายบนกระดาษ
    return (COLUMN_DEFS[colTabKey] ?? []).filter(c => c.id !== 'print' && cellById[c.id]).map(c => ({
      key: c.id,
      label: c.label,
      off: !DEFAULT_ON.includes(c.id),
      cell: cellById[c.id],
      cls: c.id === 'days' ? (r: Entry) => { const d = daysOf(r); return d === null ? '' : d <= 0 ? 'dr' : d <= 10 ? 'do' : 'dg' } : undefined,
    }))
  }
  const printColsOn = printColDefs().filter(c => printCols.isOn(c)).length   // ติ๊กไว้กี่คอลัมน์ (0 = ห้ามปริ้น ใบจะว่าง)


  async function openPrintWindow(toPrint: Entry[], title: string, mode: 'auto' | 'table' | 'form' = 'auto') {
    const escHtml = (v: unknown) => String(v ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!))

    // auto: 1 รายการ = ฟอร์ม, หลายรายการ = ตาราง · form: ฟอร์มทุกใบ (แบ่งหน้า) · table: ตารางเสมอ
    const asForm = mode === 'form' || (mode === 'auto' && toPrint.length === 1)

    // เปิดหน้าต่างทันที (กัน popup block) แล้วค่อยใส่เนื้อหาหลังสร้าง QR เสร็จ
    const win = window.open('', '_blank', 'width=1200,height=750')
    if (!win) { alert('เบราว์เซอร์บล็อก popup — โปรดอนุญาต popup เพื่อปริ้น'); return }
    win.document.write('<!DOCTYPE html><meta charset="UTF-8"><body style="font-family:sans-serif;padding:24px;color:#666">กำลังเตรียมเอกสาร…</body>')

    // จำเวลาปริ้นล่าสุดต่อใบ → โชว์ข้างปุ่มปริ้นในเมนู ··· (ไม่แตะ updated_at เพราะไม่ใช่การแก้ข้อมูล)
    const printedNow = new Date().toISOString()
    const printedIds = toPrint.map(r => r.id)
    // แถวงานเคลมอยู่ตาราง claims (id ไม่มีใน order_entries) → บันทึกเวลาปริ้นแยกตาราง
    const claimIds = toPrint.filter(isClaimEntry).map(r => r.id)
    const orderIds = printedIds.filter(id => !claimIds.includes(id))
    const markPrinted = (ids: string[]) => (res: { error: { message: string } | null }) => {
      if (!res.error) setRows(p => p.map(x => ids.includes(x.id) ? { ...x, printed_at: printedNow } : x))
    }
    if (orderIds.length) oeUpdate({ printed_at: printedNow }).in('id', orderIds).then(markPrinted(orderIds))
    if (claimIds.length) claimUpdate({ printed_at: printedNow }).in('id', claimIds).then(markPrinted(claimIds))

    // ฟอร์ม → สร้าง QR ต่อออเดอร์ (ชี้ไปหน้า /scan บนโดเมนเดียวกับที่เปิดอยู่)
    let qrs: string[] = []
    if (asForm) {
      const origin = window.location.origin
      // ‼️ งานเคลม = QR ของงานเคลมเอง (?c=<id งานเคลม> แบบเดียวกับใบที่ปริ้นจากหน้าเคลม)
      //    เดิมใช้ QR แบบออเดอร์ที่ฝังเลขออเดอร์เดิม → สแกนแล้วไปเดินสถานะ/อัพรูปของออเดอร์แรก
      qrs = await Promise.all(toPrint.map(r => qrDataUrl(isClaimEntry(r)
        ? `${origin}/scan?c=${r.claim_id}`
        : `${origin}/scan?id=${r.id}&o=${encodeURIComponent(r.order_number || '')}`)))
    }

    const body = asForm
      ? toPrint.map((r, i) => `<div class="order"><pre class="copy" contenteditable="true" spellcheck="false" data-id="${r.id}">${formatOrderHtml(withPrintSerial(r), { cut: true })}</pre>${qrs[i] ? `<div class="qr-box"><img class="qr" src="${qrs[i]}"/></div>` : ''}</div>`).join('')
      : `<h2>${escHtml(title)} (${toPrint.length} รายการ)</h2>
${printTableHtml(toPrint, printCols.pick(printColDefs()))}`

    const html = `<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="UTF-8">
<title>ปริ้นออเดอร์</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: 'Sarabun', 'Noto Sans Thai', sans-serif; font-size: 12px; color: #000; margin: 0; padding: 16px; }
  h2 { font-size: 14px; margin-bottom: 10px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #aaa; padding: 5px 8px; text-align: left; vertical-align: middle; }
  th { background: #f0f0f0; font-weight: 700; white-space: nowrap; }
  .dr { color: #c00; font-weight: 700; }
  .do { color: #b05000; font-weight: 700; }
  .dg { color: #006000; font-weight: 700; }
  pre.copy { font-family: 'Sarabun', 'Noto Sans Thai', sans-serif; font-size: 16px; line-height: 1.7; white-space: pre-wrap; word-break: break-word; margin: 0; }
  pre.copy .rail { color: #c00; }
  pre.copy .cut { font-size: 13px; }
  /* ต้องเป็น block — break-inside: avoid ไม่ทำงานบน flex container (Chromium) ทำให้ออเดอร์โดนตัดข้ามหน้า
     avoid = ออเดอร์ไหนไม่พอที่ท้ายหน้า ยกไปขึ้นหน้าใหม่ทั้งใบ */
  .order { display: block; break-inside: avoid; page-break-inside: avoid; padding-bottom: 28px; margin-bottom: 28px; border-bottom: 1px dashed #b0b0b0; }
  .order:last-child { padding-bottom: 0; margin-bottom: 0; border-bottom: none; }
  .qr-box { display: inline-block; text-align: center; margin-top: 14px; }
  .qr { width: 120px; height: 120px; display: block; }
  .qr-cap { font-size: 11px; color: #555; margin-top: 4px; }
  /* margin:0 กันเบราว์เซอร์พิมพ์หัว/ท้ายกระดาษ — ไม่ fix ขนาด ใช้กระดาษที่เลือกใน dialog */
  @page { margin: 0; }
  @media print { body { padding: 14mm; } .toolbar { display: none !important; } pre.copy { outline: none !important; background: transparent !important; } }
  /* แก้ข้อความในใบได้ก่อนปริ้น */
  pre.copy[contenteditable]:hover { outline: 1.5px dashed #c0c0c0; outline-offset: 4px; }
  pre.copy[contenteditable]:focus { outline: 1.5px solid #2563eb; outline-offset: 4px; background: #fafcff; }
  .toolbar { position: fixed; top: 10px; right: 10px; background: #fff; border: 1px solid #ddd; border-radius: 10px; padding: 8px 10px; box-shadow: 0 4px 16px rgba(0,0,0,0.18); display: flex; gap: 10px; align-items: center; z-index: 99; }
  .toolbar .hint { font-size: 12px; color: #888; }
  .toolbar button.go { padding: 8px 20px; border-radius: 8px; border: none; background: #1a1a1a; color: #fff; cursor: pointer; font-size: 14px; font-weight: 700; font-family: inherit; }
</style>
</head>
<body>
<div class="toolbar">
  <span class="hint">แตะข้อความเพื่อแก้ไขได้ก่อนปริ้น</span>
  <button class="go">🖨 ปริ้น</button>
</div>
${body}
<script>
  // จำข้อความเดิมไว้ กดปริ้นแล้วอันไหนถูกแก้ → ส่งกลับไปให้หน้าหลักบันทึกลงออเดอร์
  var orig = {};
  document.querySelectorAll('pre.copy[data-id]').forEach(function (p) { orig[p.dataset.id] = p.innerText; });
  document.querySelector('.toolbar .go').onclick = function () {
    document.querySelectorAll('pre.copy[data-id]').forEach(function (p) {
      if (p.innerText !== orig[p.dataset.id] && window.opener) {
        window.opener.postMessage({ type: 'donna-print-edited', id: p.dataset.id, text: p.innerText }, '*');
        orig[p.dataset.id] = p.innerText;
      }
    });
    window.print();
  };
</script>
</body>
</html>`
    win.document.open(); win.document.write(html); win.document.close(); win.focus()
    // ไม่เปิด dialog ปริ้นอัตโนมัติ — ให้แก้ข้อความก่อนได้ แล้วกดปุ่ม 🖨 ปริ้น ในหน้านั้น
  }

  // รับข้อความจากหน้าต่างปริ้น: แก้ในใบแล้วกดปริ้น → parse รายการกลับมาบันทึกลงออเดอร์
  useEffect(() => {
    const onMsg = async (e: MessageEvent) => {
      // รับเฉพาะจากหน้าต่างปริ้นของเว็บเราเอง (เว็บอื่นที่ถือหน้าต่างนี้อยู่ ส่งข้อความมาแก้รายการออเดอร์ไม่ได้)
      if (e.origin !== window.location.origin) return
      const d = e.data
      if (!d || d.type !== 'donna-print-edited' || !d.id || typeof d.text !== 'string') return
      try {
        const res = await fetch('/api/parse-order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: d.text }) })
        const data = await res.json()
        if (!res.ok || data.error) throw new Error(data.error || 'แปลงไม่สำเร็จ')
        const o = data.order || {}
        if (!Array.isArray(o.items) || o.items.length === 0) throw new Error('อ่านรายการจากข้อความที่แก้ไม่ได้')
        // ใบปริ้นไม่มีราคารายการ → แปลงกลับมาราคาจะหาย · ยกราคาเดิมมาให้รายการที่ลำดับ+ชนิด+ความกว้างตรงกับของเดิม
        // ‼️ อ่านของเดิมไม่สำเร็จต้องหยุด — เดิมถือว่า "ไม่มีของเดิม" แล้วบันทึกทับ = ราคารายการหายทั้งใบ
        const { data: prev, error: prevErr } = await supabase.from('order_entries').select('items').eq('id', d.id).maybeSingle()
        if (prevErr) throw new Error(prevErr.message)
        const oldItems: Item[] = Array.isArray(prev?.items) ? prev.items : []
        const items = (o.items as Item[]).map((it, i) => {
          const old = oldItems[i]
          return it.price == null && old?.price != null && old.type === it.type && String(old.width) === String(it.width)
            ? { ...it, price: old.price } : it
        })
        const now = new Date().toISOString()
        const updates = { items, updated_at: now }
        const { error: err } = await oeUpdate(updates).eq('id', d.id)
        if (err) throw new Error(err.message)
        setRows(prev => prev.map(r => r.id === d.id ? { ...r, ...updates } as Entry : r))
      } catch (err) {
        setError(`บันทึกรายการที่แก้จากใบปริ้นไม่สำเร็จ: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const printTitle = (list: Entry[]) => `ออเดอร์ที่เลือก ${list.length} รายการ — ${new Date().toLocaleDateString('th-TH-u-ca-gregory', { day: 'numeric', month: 'short', year: 'numeric' })}`

  // ปริ้น: 1 รายการ → ฟอร์มทันที / หลายรายการ → ถามก่อนว่าตารางหรือฟอร์ม
  const requestPrint = (list: Entry[]) => {
    if (list.length === 0) return
    if (list.length === 1) { openPrintWindow(list, printTitle(list)); return }
    setPrintColStep(false)
    setPrintAsk(list)
  }

  // ชื่อแท็บที่เปิดอยู่ — ใช้เป็นหัวใบปริ้นตาราง
  const tabLabel = ({ all: 'ทั้งหมด', platform: 'งานแพลตฟอร์ม', outside: 'งานนอก', install: 'งานติดตั้ง', claim: 'งานเคลม', shipped: 'จัดส่งแล้ว', cancelled: 'ยกเลิก' } as Record<string, string>)[quickFilter] || 'ทั้งหมด'

  function doPrint() {
    const today = new Date().toLocaleDateString('th-TH-u-ca-gregory', { day: 'numeric', month: 'short', year: 'numeric' })
    if (printScope === 'tab') {
      // ปริ้นตารางตามแท็บ + ตัวกรองที่เปิดอยู่ตอนนี้ (เห็นอะไรบนจอ ได้อย่างนั้น)
      if (activeDisplayed.length === 0) return
      const monthPart = month === 'all' ? '' : ` · ${monthLabel(month)}`
      openPrintWindow(activeDisplayed, `ตารางออเดอร์ — ${tabLabel}${monthPart} (${activeDisplayed.length} รายการ) — ${today}`, 'table')
    } else {
      openPrintWindow(getPrintRows(printMaxDays), `ออเดอร์ที่ต้องส่งใน ${printMaxDays} วัน — ${today}`)
    }
    setPrintModal(false)
  }

  const inp = (label: string, key: string, type = 'text') => {
    const rawVal = String(modal?.data[key as keyof typeof modal.data] ?? '')
    const miss = !rawVal.trim()   // ยังไม่ได้กรอก → ไฮไลต์น้ำตาล ([data-missing] / MISSING_STYLE)
    return (
      <div style={{ marginBottom: 14 }}>
        <label style={{ fontSize: 12, color: 'var(--ink)', fontWeight: 700, display: 'block', marginBottom: 5 }}>{label}</label>
        {type === 'date' ? (
          /* ❗ ใช้ปฏิทินของเราเอง (CreamDate) — ปฏิทินของ input[type=date] เป็น UI ของเบราว์เซอร์ แต่งสีไม่ได้เลย */
          <CreamDate value={rawVal} onChange={v => set(key, v)}
            style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, background: 'var(--cream-2)',
              border: '1px solid var(--border-2)', borderRadius: 12, padding: '9px 12px', fontSize: 13,
              cursor: 'pointer', fontFamily: 'inherit', boxSizing: 'border-box', ...(miss ? MISSING_STYLE : {}) }} />
        ) : (
          <input type="text" value={rawVal} onChange={e => set(key, e.target.value)} data-missing={miss ? '' : undefined}
            style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 6, padding: '8px 12px', fontSize: 13, outline: 'none', boxSizing: 'border-box' }} />
        )}
      </div>
    )
  }

  // หัวฟอร์ม = ไอคอน + ชื่อประเภทงาน (ชุดเดียวกับกล่อง "เพิ่มรายการ → เลือกประเภทงาน") user 11ธ.ค.69
  const formKind: 'platform' | 'outside' | 'install' | null = !modal ? null
    : modal.mode === 'add' ? (addType === 'platform' || addType === 'outside' || addType === 'install' ? addType : null)
    : modal.data.is_installation ? 'install' : OUTSIDE_PLATFORMS.includes(modal.data.platform ?? '') ? 'outside' : 'platform'
  const kindLabel = (k: typeof formKind, iconColor: string, size = 18) => {
    if (!k) return null
    const [label, path] = TYPE_META[k]
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={iconColor} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><path d={path} /></svg>
        {label}
      </span>
    )
  }

  // หัวหมวดในฟอร์มงานติดตั้ง IN (หน้าตาเดียวกับฟอร์มนัดหมาย)
  const isInstallForm = !!modal && (modal.mode === 'add' ? addType === 'install' : !!modal.data.is_installation)
  // ฟอร์มจัดหมวด (ลูกค้า/จัดส่ง/กำหนดงาน/รายการ/ยอดเงิน/อื่นๆ) — งานแพลตฟอร์ม/งานนอก/งานติดตั้ง · เคลมยังแบบเดิม (user 11ธ.ค.69)
  const secForm = isInstallForm || formKind === 'platform' || formKind === 'outside'
  const secLbl: React.CSSProperties = secForm ? { fontSize: 11, color: 'var(--ink-3)', display: 'block', marginBottom: 4 } : { fontSize: 12, color: 'var(--ink)', fontWeight: 700, display: 'block', marginBottom: 5 }
  const formHead = (t: string, inline = false) => (
    <div style={{ fontSize: 12.5, fontWeight: 700, color: '#8A5C3A', margin: inline ? 0 : '6px 0 8px', gridColumn: '1 / -1' }}>{t}</div>
  )

  // ช่องกรอกงานติดตั้ง IN — ถอดแบบจากฟอร์มนัดหมาย (app/(admin)/appointments/page.tsx: fld/inp/sel) ให้หน้าตาเหมือนกันทุกจุด
  const apFld = (label: string, node: React.ReactNode, full = false) => (
    <div style={{ marginBottom: 12, ...(full ? { gridColumn: '1 / -1' } : {}) }}>
      <label style={{ fontSize: 11, color: 'var(--ink-3)', display: 'block', marginBottom: 4 }}>{label}</label>
      {node}
    </div>
  )
  const apInpStyle: React.CSSProperties = { width: '100%', border: '1px solid var(--border)', borderRadius: 7, padding: '7px 10px', fontSize: 13, outline: 'none', boxSizing: 'border-box' }
  const apVal = (key: string) => String(modal?.data[key as keyof typeof modal.data] ?? '')
  const apInp = (label: string, key: string, type = 'text', full = false, optional = false) => apFld(label,
    <input type={type} value={apVal(key)} onChange={e => set(key, e.target.value)} style={apInpStyle}
      data-missing={optional || apVal(key).trim() ? undefined : ''} />, full)
  const apSel = (label: string, key: string, opts: string[], optional = false, emptyLabel = '— เลือก —') => apFld(label,
    <select value={apVal(key)} onChange={e => set(key, e.target.value)} style={apInpStyle}
      data-missing={optional || apVal(key).trim() ? undefined : ''}>
      {emptyLabel && <option value="">{emptyLabel}</option>}
      {apVal(key) && !opts.includes(apVal(key)) && <option>{apVal(key)}</option>}
      {opts.map(o => <option key={o}>{o}</option>)}
    </select>)

  const sel = (label: string, key: string, options: string[], optional = false) => (
    <div style={{ marginBottom: 14 }}>
      <label style={{ fontSize: 12, color: 'var(--ink)', fontWeight: 700, display: 'block', marginBottom: 5 }}>{label}</label>
      {/* ❗ CreamSelect — เมนูของ <select> เป็นของระบบปฏิบัติการ แต่งสี/ใส่อนิเมชั่นไม่ได้ */}
      <CreamSelect value={String(modal?.data[key as keyof typeof modal.data] ?? '')} onChange={v => set(key, v)}
        options={[{ value: '', label: '— เลือก —' }, ...options.map(o => ({ value: o, label: o }))]}
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, background: 'var(--cream-2)',
          border: '1px solid var(--border-2)', borderRadius: 12, padding: '9px 12px', fontSize: 13,
          cursor: 'pointer', fontFamily: 'inherit', boxSizing: 'border-box', textAlign: 'left',
          ...(optional || String(modal?.data[key as keyof typeof modal.data] ?? '').trim() ? {} : MISSING_STYLE) }}
        renderValue={o => (<>
          <span className="cs-value" style={{ flex: 1, color: o?.value ? 'var(--ink)' : 'var(--ink-4)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {o?.label ?? '— เลือก —'}
          </span>
          <svg className="cs-chev" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--brand)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
        </>)} />
    </div>
  )

  const openOutFilter = (e: React.MouseEvent, key: typeof openFilter) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const cardR = tableCardRef.current?.getBoundingClientRect()
    if (openFilter === key) { setOpenFilter(null); setOutFilterPos(null) }
    else { setOpenFilter(key); setOutFilterPos(cardR ? { top: r.bottom - cardR.top, left: r.left - cardR.left } : { top: r.bottom, left: r.left }) }
  }

  return (
    <div>
      {(openFilter || openAction || rowPlatformDropdown || openAllFilter) && <div onClick={() => { setOpenFilter(null); setOutFilterPos(null); setOpenAction(null); setActionRect(null); setRowPlatformDropdown(null); setOpenAllFilter(null) }} style={{ position: 'fixed', inset: 0, zIndex: 150 }} />}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28 }}>
        <div>
          <h1 style={{ fontSize: 32, fontWeight: 700, color: '#4A3122', letterSpacing: '-0.5px' }}>{scope === 'claims' ? 'งานเคลม' : 'ออเดอร์'}</h1>
          <p style={{ fontSize: 15, color: 'var(--ink-2)', marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>
            {month === 'all'
              ? `${scopedRows.length} รายการ`
              : `${scopedRows.filter(r => monthKey(r) === month).length} รายการ · ${monthLabel(month)} (ทั้งหมด ${scopedRows.length})`}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <NotifyBell />
          {selectedIds.size > 0 && (
            <button onClick={bulkDelete}
              style={{ background: 'var(--red-bg)', color: 'var(--red)', border: '1px solid var(--red)', borderRadius: 12, padding: '10px 18px', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
              ลบที่เลือก ({selectedIds.size})
            </button>
          )}
          <button onClick={() => {
              if (selectedIds.size > 0) {
                requestPrint(rows.filter(r => selectedIds.has(r.id)))
              } else { setPrintModalCols(false); setPrintModal(true) }
            }}
            style={{ background: 'var(--surface)', color: 'var(--brand)', border: '1px solid var(--border)', borderRadius: 999, height: 46, padding: '0 20px', fontSize: 14, fontWeight: 600, cursor: 'pointer', boxShadow: 'var(--shadow)' }}>
            🖨️ ปริ้น{selectedIds.size > 0 ? ` (${selectedIds.size})` : ''}
          </button>
          <button onClick={() => { if (scope === 'claims') { setAddType('claim'); setModalTab('form'); setModal({ mode: 'add', data: { ...emptyForm(), shipping_datetime: '' } }); ph.begin([], null); setModalItems([]); setItemsPasteText('') } else setAddTypeModal(true) }}
            style={{ background: 'var(--brand)', color: '#FFF8F0', border: 'none', borderRadius: 999, height: 46, padding: '0 26px', fontSize: 14.5, fontWeight: 600, cursor: 'pointer', boxShadow: '0 3px 10px rgba(158,106,73,0.35)' }}>
            ＋ เพิ่มรายการ
          </button>
        </div>
      </div>

      {error && (
        <div style={{ background: '#ff375f11', border: '1px solid #ff375f44', borderRadius: 10, padding: '12px 16px', marginBottom: 16, color: 'var(--red)', fontSize: 13, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          {error}
          <button onClick={() => setError('')} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--red)', fontSize: 16 }}>✕</button>
        </div>
      )}

      <div style={{ display: 'flex', gap: 14, marginBottom: 18, flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: '1 1 260px', minWidth: 0 }}>
          <svg width="18" height="18" fill="none" stroke="#8B7460" strokeWidth="1.8" viewBox="0 0 24 24" style={{ position: 'absolute', left: 18, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}><circle cx="11" cy="11" r="7" /><path strokeLinecap="round" d="M20 20l-3.5-3.5" /></svg>
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="ค้นหา ชื่อลูกค้า / เลขคำสั่งซื้อ…" className="ow-field"
            style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 999, height: 46, padding: '0 16px 0 46px', paddingRight: search ? 40 : 16, fontSize: 13.5, outline: 'none', boxSizing: 'border-box', background: 'var(--surface)', color: 'var(--ink)', boxShadow: 'var(--shadow)' }} />
          {search && (
            <button onClick={() => setSearch('')}
              style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'var(--border)', color: 'var(--ink-3)', borderRadius: '50%', width: 20, height: 20, cursor: 'pointer', fontSize: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1, padding: 0 }}>
              ✕
            </button>
          )}
        </div>
        <CreamSelect value={month} onChange={setMonth} title="เดือนที่รับออเดอร์" className="ow-select" style={month !== 'all' ? { borderColor: 'var(--brand)' } : undefined}
          options={[{ value: 'all', label: 'ทุกเดือน' }, ...monthOptions.ym.map(k => ({ value: k, label: monthLabel(k) })), ...(monthOptions.hasNone ? [{ value: 'none', label: monthLabel('none') }] : [])]}
          renderValue={o => <>
            <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15" rx="2.5" /><path strokeLinecap="round" d="M3.5 10h17M8 3v4M16 3v4" /></svg>
            <span className="cs-value">{o?.label}</span>
            <svg className="cs-chev" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" /></svg>
          </>} />
        {/* เรียงตามวันที่สร้าง — ใช้ได้ทุกแท็บ (ทับการเรียงของหัวคอลัมน์เมื่อเลือกไว้) */}
        <CreamSelect value={createdSort ?? ''} onChange={v => { setCreatedSort((v || null) as 'asc' | 'desc' | null); setShipDateSort(null) }} title="เรียงตามวันที่สร้าง"
          className="ow-select" style={createdSort ? { borderColor: 'var(--brand)' } : undefined} menuMinWidth={240} align="right"
          options={[{ value: '', label: 'เรียงตามค่าเริ่มต้น' }, { value: 'desc', label: 'วันที่สร้าง: ใหม่สุด → เก่าสุด' }, { value: 'asc', label: 'วันที่สร้าง: เก่าสุด → ใหม่สุด' }]}
          renderValue={o => <>
            <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M7 4v16M3.5 16.5L7 20l3.5-3.5M14 6h7M14 11h5M14 16h3" /></svg>
            <span className="cs-value">{o?.label}</span>
            <svg className="cs-chev" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" /></svg>
          </>} />
      </div>

      <div style={{ display: 'flex', gap: 10, marginBottom: 18, alignItems: 'center', flexWrap: 'wrap' }}>
        {scope === 'orders' && ([['all', 'ทั้งหมด'], ['platform', 'งานแพลตฟอร์ม'], ['outside', 'งานนอก'], ['install', 'งานติดตั้ง'], ['claim', 'งานเคลม'], ['shipped', 'จัดส่งแล้ว'], ['cancelled', 'ยกเลิก']] as [typeof quickFilter, string][]).map(([val, label]) => {
          const on = quickFilter === val
          const n = scopedRows.filter(r => !nonOrderIds.has(r.id) && matchQuickTab(r, val as QuickTab, apDoneOf(r))).length   // ตรงกับจำนวนแถวในแท็บ (ทั้งหมด = ไม่รวมจัดส่งแล้ว/ยกเลิก) · ไม่นับใบที่ซ่อนเพราะเป็นงานวัดหน้างานในปฏิทิน (เดิมตัวเลขเกินแถวจริง)
          return (
            <button key={val} onClick={() => setQuickFilter(val)} className="ow-tab" data-active={on || undefined}>
              {label}
              <span className="ow-tab-n">{n.toLocaleString()}</span>
            </button>
          )
        })}
        {searching && (
          <span style={{ fontSize: 12, color: 'var(--ink-3)', whiteSpace: 'nowrap' }} title={quickFilter === 'all' ? 'ค้นทุกใบ รวมจัดส่งแล้ว/ยกเลิก' : `ค้นเฉพาะแท็บ "${tabLabel}" — อยากค้นทุกงานให้กดแท็บ "ทั้งหมด"`}>
            {quickFilter === 'all' ? 'ค้นทุกใบ (รวมจัดส่งแล้ว/ยกเลิก)' : <>ค้นในแท็บ “{tabLabel}”</>}
          </span>
        )}
        <div style={{ width: 1, height: 20, background: 'var(--border)', margin: '0 4px' }} />
        {(() => {
          const incompleteCount = scopedRows.filter(r => {
            const matchQ = matchQuickTab(r, quickFilter as QuickTab, apDoneOf(r))
            return matchQ && (!r.items || r.items.length === 0 || !r.deadline || r.price == null || !r.customer_name || (OUTSIDE_PLATFORMS.includes(r.platform ?? '') && assignedOf(r.order_assigned) === 'รออัพเดท') || ((OUTSIDE_PLATFORMS.includes(r.platform ?? '') || r.is_installation) && (!r.payment_status || r.payment_status === 'ยังไม่ชำระ')))
          }).length
          if (incompleteCount === 0) return null
          return (
            <button onClick={() => setIncompleteFilter(f => !f)}
              style={{ padding: '6px 14px', borderRadius: 20, border: incompleteFilter ? 'none' : '1px solid var(--border)', background: incompleteFilter ? '#C0563F' : 'var(--surface)', color: incompleteFilter ? '#fff' : '#C0563F', fontSize: 13, fontWeight: incompleteFilter ? 600 : 400, cursor: 'pointer', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 6 }}>
              ข้อมูลไม่ครบ
              <span style={{ background: incompleteFilter ? 'rgba(255,255,255,0.3)' : '#C0563F22', color: incompleteFilter ? '#fff' : '#C0563F', borderRadius: 10, padding: '1px 7px', fontSize: 11, fontWeight: 700 }}>
                {incompleteCount}
              </span>
            </button>
          )
        })()}
        {(() => {
          const unprintedCount = scopedRows.filter(r => matchQuickTab(r, quickFilter as QuickTab, apDoneOf(r)) && !r.printed_at).length
          if (unprintedCount === 0) return null
          return (
            <button onClick={() => { setUnprintedFilter(f => !f); setPrintedPendingFilter(false) }}
              style={{ padding: '6px 14px', borderRadius: 20, border: unprintedFilter ? 'none' : '1px solid var(--border)', background: unprintedFilter ? '#C79A4B' : 'var(--surface)', color: unprintedFilter ? '#fff' : '#C79A4B', fontSize: 13, fontWeight: unprintedFilter ? 600 : 400, cursor: 'pointer', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 6 }}>
              ยังไม่ปริ้น
              <span style={{ background: unprintedFilter ? 'rgba(255,255,255,0.3)' : '#C79A4B22', color: unprintedFilter ? '#fff' : '#C79A4B', borderRadius: 10, padding: '1px 7px', fontSize: 11, fontWeight: 700 }}>
                {unprintedCount}
              </span>
            </button>
          )
        })()}
        {(() => {
          const printedPendingCount = scopedRows.filter(r => matchQuickTab(r, quickFilter as QuickTab, apDoneOf(r)) && isPrintedPending(r)).length
          if (printedPendingCount === 0) return null
          return (
            <button onClick={() => { setPrintedPendingFilter(f => !f); setUnprintedFilter(false) }}
              title="ปริ้นใบงานไปเกิน 24 ชม. แล้ว แต่สถานะยังเป็น รอดำเนินการ"
              style={{ padding: '6px 14px', borderRadius: 20, border: printedPendingFilter ? 'none' : '1px solid var(--border)', background: printedPendingFilter ? '#6E8CA0' : 'var(--surface)', color: printedPendingFilter ? '#fff' : '#6E8CA0', fontSize: 13, fontWeight: printedPendingFilter ? 600 : 400, cursor: 'pointer', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 6 }}>
              ปริ้นแล้วแต่ยังไม่ดำเนินการ
              <span style={{ background: printedPendingFilter ? 'rgba(255,255,255,0.3)' : '#6E8CA022', color: printedPendingFilter ? '#fff' : '#6E8CA0', borderRadius: 10, padding: '1px 7px', fontSize: 11, fontWeight: 700 }}>
                {printedPendingCount}
              </span>
            </button>
          )
        })()}
        {(() => {
          const dropoffPendingCount = scopedRows.filter(r => matchQuickTab(r, quickFilter as QuickTab, apDoneOf(r)) && isDropoffPending(r)).length
          if (dropoffPendingCount === 0) return null
          return (
            <button onClick={() => setDropoffPendingFilter(f => !f)}
              title="กด Drop-off ไปเกิน 24 ชม. แล้ว แต่ยังไม่ได้ติ๊กจัดส่ง (รวมใบที่อัพเดท Drop จากไฟล์ Shopee)"
              style={{ padding: '6px 14px', borderRadius: 20, border: dropoffPendingFilter ? 'none' : '1px solid var(--border)', background: dropoffPendingFilter ? '#B5715A' : 'var(--surface)', color: dropoffPendingFilter ? '#fff' : '#B5715A', fontSize: 13, fontWeight: dropoffPendingFilter ? 600 : 400, cursor: 'pointer', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 6 }}>
              กด Drop-off แล้วแต่ยังไม่ได้ส่ง
              <span style={{ background: dropoffPendingFilter ? 'rgba(255,255,255,0.3)' : '#B5715A22', color: dropoffPendingFilter ? '#fff' : '#B5715A', borderRadius: 10, padding: '1px 7px', fontSize: 11, fontWeight: 700 }}>
                {dropoffPendingCount}
              </span>
            </button>
          )
        })()}
        {(() => {
          const statusStaleCount = scopedRows.filter(r => matchQuickTab(r, quickFilter as QuickTab, apDoneOf(r)) && isStatusStale(r)).length
          if (statusStaleCount === 0) return null
          return (
            <button onClick={() => setStatusStaleFilter(f => !f)}
              title="งานแพลตฟอร์มที่ค้างสถานะเดิมมาเกิน 24 ชม."
              style={{ padding: '6px 14px', borderRadius: 20, border: statusStaleFilter ? 'none' : '1px solid var(--border)', background: statusStaleFilter ? '#9A7BA0' : 'var(--surface)', color: statusStaleFilter ? '#fff' : '#9A7BA0', fontSize: 13, fontWeight: statusStaleFilter ? 600 : 400, cursor: 'pointer', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 6 }}>
              สถานะไม่อัพเดท
              <span style={{ background: statusStaleFilter ? 'rgba(255,255,255,0.3)' : '#9A7BA022', color: statusStaleFilter ? '#fff' : '#9A7BA0', borderRadius: 10, padding: '1px 7px', fontSize: 11, fontWeight: 700 }}>
                {statusStaleCount}
              </span>
            </button>
          )
        })()}
        {COLUMN_DEFS[colTabKey] && (
          <div style={{ position: 'relative', marginLeft: 'auto' }}>
            <button onClick={() => setOpenColMenu(v => !v)}
              style={{ padding: '6px 14px', borderRadius: 20, border: tabHidden.length ? 'none' : '1px solid var(--border)', background: tabHidden.length ? 'var(--blue)' : 'var(--surface)', color: tabHidden.length ? '#fff' : 'var(--ink-3)', fontSize: 13, fontWeight: tabHidden.length ? 600 : 400, cursor: 'pointer', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 6 }}>
              คอลัมน์{tabHidden.length > 0 && ` (ซ่อน ${tabHidden.length})`} <span style={{ fontSize: 9, opacity: 0.7 }}>▼</span>
            </button>
            {openColMenu && (
              <>
                <div onClick={() => setOpenColMenu(false)} style={{ position: 'fixed', inset: 0, zIndex: 150 }} />
                <div className="ow-drop" style={{ position: 'absolute', top: '100%', right: 0, marginTop: 4, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, padding: '6px 0', minWidth: 200, maxHeight: 360, overflowY: 'auto' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 12px 8px', borderBottom: '1px solid var(--border)', marginBottom: 4 }}>
                    <span style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 600 }}>ติ๊กออก = ซ่อน</span>
                    {tabHidden.length > 0 && (
                      <button onClick={() => setHiddenCols(prev => { const obj = { ...prev, [colTabKey]: [] }; try { localStorage.setItem(`ow_hidden_cols_${scope}`, JSON.stringify(obj)) } catch {}; return obj })}
                        style={{ border: 'none', background: 'transparent', color: 'var(--blue)', fontSize: 11, cursor: 'pointer', padding: 0 }}>โชว์ทั้งหมด</button>
                    )}
                  </div>
                  {COLUMN_DEFS[colTabKey].map(c => (
                    <label key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12, color: 'var(--ink)' }}>
                      <input type="checkbox" checked={showCol(c.id)} onChange={() => toggleCol(c.id)} style={{ cursor: 'pointer', accentColor: 'var(--blue)' }} />
                      {c.label}
                    </label>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <div ref={tableCardRef} className="ow-card" style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 20, boxShadow: '0 4px 16px rgba(120,86,58,0.10)', position: 'relative' }}>
        {outFilterPos && openFilter && (() => {
          const dropStyle = { position: 'absolute' as const, top: outFilterPos.top + 4, left: outFilterPos.left, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, padding: '6px 0' }
          if (openFilter === 'out-days') return (
            <div className="ow-drop" style={{ ...dropStyle, minWidth: 140 }}>
              {([['น้อยไปมาก', 'asc'], ['มากไปน้อย', 'desc']] as [string, 'asc'|'desc'][]).map(([label, val]) => (
                <div key={label} onClick={() => { setColorSort(null); setOutDaysSort(val); setOutUpdatedSort(null); setCreatedSort(null); setOpenFilter(null); setOutFilterPos(null) }}
                  style={{ padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: outDaysSort === val ? 600 : 400, color: outDaysSort === val ? 'var(--blue)' : 'var(--ink)', background: outDaysSort === val ? 'rgba(196,126,58,0.08)' : 'transparent' }}>
                  {label}
                </div>
              ))}
              {/* filter งานเสร็จ: กดเพื่อดูเฉพาะงานเสร็จ กดซ้ำเพื่อยกเลิก */}
              <div onClick={() => { setOutDoneFilter(outDoneFilter === true ? null : true); setOpenFilter(null); setOutFilterPos(null) }}
                style={{ padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: outDoneFilter === true ? 600 : 400, color: outDoneFilter === true ? '#6F8F6A' : 'var(--ink)', background: outDoneFilter === true ? 'rgba(34,197,94,0.08)' : 'transparent', borderTop: '1px solid var(--border)' }}>
                งานเสร็จ {outDoneFilter === true && '✓'}
              </div>
            </div>
          )
          if (openFilter === 'out-items') return (
            <div className="ow-drop" style={{ ...dropStyle, minWidth: 190 }}>
              {([['สีผ้า A→Z', 'asc'], ['สีผ้า Z→A', 'desc'], ['เรียงตามวันที่', null]] as [string, 'asc'|'desc'|null][]).map(([label, val]) => (
                        <div key={label} onClick={() => { setColorSort(val); setOpenFilter(null); setOutFilterPos(null) }}
                          style={{ padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: colorSort === val ? 600 : 400, color: colorSort === val ? 'var(--blue)' : 'var(--ink)', background: colorSort === val ? 'rgba(196,126,58,0.08)' : 'transparent', borderTop: val === null ? '1px solid var(--border)' : undefined }}>
                          {label}
                        </div>
                      ))}
            </div>
          )
          if (openFilter === 'out-deadline') return (
            <div className="ow-drop" style={{ ...dropStyle, padding: '12px 14px', minWidth: 220 }}>
              <div style={{ marginBottom: 8 }}>
                <label style={{ fontSize: 11, color: 'var(--ink-3)', display: 'block', marginBottom: 4 }}>ตั้งแต่</label>
                <input type="date" lang="en-GB" value={outDeadlineFrom} onChange={e => setOutDeadlineFrom(e.target.value)} style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 6, padding: '5px 8px', fontSize: 12, outline: 'none', boxSizing: 'border-box' }} />
              </div>
              <div style={{ marginBottom: 8 }}>
                <label style={{ fontSize: 11, color: 'var(--ink-3)', display: 'block', marginBottom: 4 }}>ถึงวันที่</label>
                <input type="date" lang="en-GB" value={outDeadlineTo} onChange={e => setOutDeadlineTo(e.target.value)} style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 6, padding: '5px 8px', fontSize: 12, outline: 'none', boxSizing: 'border-box' }} />
              </div>
              {(outDeadlineFrom || outDeadlineTo) && (
                <button onClick={() => { setOutDeadlineFrom(''); setOutDeadlineTo('') }} style={{ fontSize: 11, border: 'none', background: 'transparent', color: 'var(--ink-4)', cursor: 'pointer', padding: 0 }}>ล้าง</button>
              )}
            </div>
          )
          if (openFilter === 'out-platform') return (
            <div className="ow-drop" style={{ ...dropStyle, minWidth: 180, maxHeight: 260, overflowY: 'auto' }}>
              {OUTSIDE_PLATFORMS.map(p => (
                <label key={p} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12, background: outPlatformFilters.includes(p) ? 'var(--blue-bg)' : 'transparent' }}>
                  <input type="checkbox" checked={outPlatformFilters.includes(p)} onChange={() => setOutPlatformFilters(toggleArr(outPlatformFilters, p))} style={{ cursor: 'pointer', accentColor: 'var(--blue)' }} />
                  {p}
                </label>
              ))}
            </div>
          )
          if (openFilter === 'out-payment') return (
            <div className="ow-drop" style={{ ...dropStyle, minWidth: 150 }}>
              {PAYMENT_STATUSES.map(s => (
                <label key={s} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12, background: outPaymentFilters.includes(s) ? 'var(--blue-bg)' : 'transparent' }}>
                  <input type="checkbox" checked={outPaymentFilters.includes(s)} onChange={() => setOutPaymentFilters(toggleArr(outPaymentFilters, s))} style={{ cursor: 'pointer', accentColor: 'var(--blue)' }} />
                  <span style={{ fontWeight: 600, color: PAYMENT_STATUS_COLOR[s] }}>{s}</span>
                </label>
              ))}
            </div>
          )
          if (openFilter === 'out-assigned') return (
            <div className="ow-drop" style={{ ...dropStyle, minWidth: 160 }}>
              {ORDER_ASSIGNED.map(o => (
                <label key={o} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12, background: outAssignedFilters.includes(o) ? 'var(--blue-bg)' : 'transparent' }}>
                  <input type="checkbox" checked={outAssignedFilters.includes(o)} onChange={() => setOutAssignedFilters(toggleArr(outAssignedFilters, o))} style={{ cursor: 'pointer', accentColor: 'var(--blue)' }} />
                  {o}
                </label>
              ))}
            </div>
          )
          if (openFilter === 'out-admin') return (
            <div className="ow-drop" style={{ ...dropStyle, minWidth: 160 }}>
              {adminNames.map(a => (
                <label key={a} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12, background: outAdminFilters.includes(a) ? 'var(--blue-bg)' : 'transparent' }}>
                  <input type="checkbox" checked={outAdminFilters.includes(a)} onChange={() => setOutAdminFilters(toggleArr(outAdminFilters, a))} style={{ cursor: 'pointer', accentColor: 'var(--blue)' }} />
                  {a}
                </label>
              ))}
            </div>
          )
          if (openFilter === 'out-status') return (
            <div className="ow-drop" style={{ ...dropStyle, minWidth: 150 }}>
              {PROD_STATUSES.map(s => (
                <label key={s} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12, background: outStatusFilters.includes(s) ? 'var(--blue-bg)' : 'transparent' }}>
                  <input type="checkbox" checked={outStatusFilters.includes(s)} onChange={() => setOutStatusFilters(toggleArr(outStatusFilters, s))} style={{ cursor: 'pointer', accentColor: 'var(--blue)' }} />
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: PROD_STATUS_COLOR[s], flexShrink: 0, display: 'inline-block' }} />
                  {s}
                </label>
              ))}
            </div>
          )
          if (openFilter === 'out-done') return (
            <div className="ow-drop" style={{ ...dropStyle, minWidth: 150 }}>
              {([['ทั้งหมด', null], ['งานเสร็จเท่านั้น', true], ['ยังไม่เสร็จ', false]] as [string, boolean|null][]).map(([label, val]) => (
                <button key={String(label)} onClick={() => { setOutDoneFilter(val); setOpenFilter(null); setOutFilterPos(null) }}
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 12px', fontSize: 12, border: 'none', cursor: 'pointer', background: outDoneFilter === val ? 'var(--blue-bg)' : 'transparent', color: outDoneFilter === val ? 'var(--blue)' : 'var(--ink)', fontWeight: outDoneFilter === val ? 600 : 400 }}>
                  {label}
                </button>
              ))}
            </div>
          )
          if (openFilter === 'out-installed') return (
            <div className="ow-drop" style={{ ...dropStyle, minWidth: 150 }}>
              {([['ทั้งหมด', null], ['ติดตั้งแล้ว', true], ['ยังไม่ติดตั้ง', false]] as [string, boolean|null][]).map(([label, val]) => (
                <button key={String(label)} onClick={() => { setOutInstalledFilter(val); setOpenFilter(null); setOutFilterPos(null) }}
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 12px', fontSize: 12, border: 'none', cursor: 'pointer', background: outInstalledFilter === val ? 'var(--blue-bg)' : 'transparent', color: outInstalledFilter === val ? 'var(--blue)' : 'var(--ink)', fontWeight: outInstalledFilter === val ? 600 : 400 }}>
                  {label}
                </button>
              ))}
            </div>
          )
          if (openFilter === 'out-created') return (
            <div className="ow-drop" style={{ ...dropStyle, minWidth: 170 }}>
              {([['ใหม่สุด → เก่าสุด', 'desc'], ['เก่าสุด → ใหม่สุด', 'asc'], ['ไม่เรียง', null]] as [string, 'asc'|'desc'|null][]).map(([label, val]) => (
                <div key={label} onClick={() => { setColorSort(null); setCreatedSort(val); setShipDateSort(null); setOpenFilter(null); setOutFilterPos(null) }}
                  style={{ padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: createdSort === val ? 600 : 400, color: createdSort === val ? 'var(--blue)' : 'var(--ink)', background: createdSort === val ? 'rgba(196,126,58,0.08)' : 'transparent' }}>
                  {label}
                </div>
              ))}
            </div>
          )
          if (openFilter === 'out-updated') return (
            <div className="ow-drop" style={{ ...dropStyle, minWidth: 160 }}>
              {([['ใหม่สุด-เก่าสุด', 'desc'], ['เก่าสุด-ใหม่สุด', 'asc']] as [string, 'asc'|'desc'][]).map(([label, val]) => (
                <div key={label} onClick={() => { setOutUpdatedSort(val); setOutDaysSort(null); setCreatedSort(null); setOpenFilter(null); setOutFilterPos(null) }}
                  style={{ padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: outUpdatedSort === val ? 600 : 400, color: outUpdatedSort === val ? 'var(--blue)' : 'var(--ink)', background: outUpdatedSort === val ? 'rgba(196,126,58,0.08)' : 'transparent' }}>
                  {label}
                </div>
              ))}
            </div>
          )
          return null
        })()}
        {rowPlatformDropdown && (
          <div className="ow-drop" style={{ position: 'absolute', top: rowPlatformDropdown.pos.top + 4, left: rowPlatformDropdown.pos.left, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, minWidth: 160, maxHeight: 260, overflowY: 'auto', padding: '6px 0' }}>
            {OUTSIDE_PLATFORMS.map(p => (
              <div key={p} onClick={() => { updateField(rowPlatformDropdown.id, 'platform', p); setRowPlatformDropdown(null) }}
                style={{ padding: '7px 14px', cursor: 'pointer', fontSize: 12, color: 'var(--ink)', background: 'transparent' }}
                onMouseEnter={e => (e.currentTarget as HTMLElement).style.background = 'var(--blue-bg)'}
                onMouseLeave={e => (e.currentTarget as HTMLElement).style.background = 'transparent'}>
                {p}
              </div>
            ))}
          </div>
        )}
        <div style={{ overflowX: 'auto' }}>
        {loading ? (
          <div style={{ padding: 48, textAlign: 'center', color: 'var(--ink-3)' }}>กำลังโหลด…</div>
        ) : displayedFrozen.length === 0 ? (
          <div style={{ padding: 48, textAlign: 'center', color: 'var(--ink-3)' }}>
            <div style={{ fontSize: 36, marginBottom: 12 }}>📝</div>ยังไม่มีรายการ
          </div>
        ) : (quickFilter === 'outside' || quickFilter === 'install') ? (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)', background: 'transparent' }}>
                <th style={{ padding: '10px 14px', width: 36 }}>
                  <input type="checkbox" ref={selectAllRef}
                    checked={activeDisplayed.length > 0 && activeDisplayed.every(r => selectedIds.has(r.id))}
                    onChange={toggleSelectAll}
                    style={{ cursor: 'pointer', width: 14, height: 14, accentColor: 'var(--blue)' }} />
                </th>
                {showCol('days') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                  <button onClick={e => openOutFilter(e, 'out-days')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: outDaysSort ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    {quickFilter === 'install' ? 'วันที่เหลือ' : 'วันผลิตที่เหลือ'} <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                </th>
                )}
                {showCol('deadline') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                  <button onClick={e => openOutFilter(e, 'out-deadline')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: (outDeadlineFrom || outDeadlineTo) ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    {quickFilter === 'install' ? 'วันที่ต้องเสร็จ' : 'ต้องส่งภายใน'} <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                </th>
                )}
                {quickFilter === 'install' && showCol('work') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>งาน</th>
                )}
                {showCol('print') && printHeader()}
                {showCol('serial') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>Serial</th>
                )}
                {quickFilter === 'install' && showCol('ap') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>มาจาก AP</th>
                )}
                {showCol('customer') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>ลูกค้า</th>
                )}
                {showCol('platform') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                  <button onClick={e => openOutFilter(e, 'out-platform')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: outPlatformFilters.length ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    แพลตฟอร์ม{outPlatformFilters.length > 0 && ` (${outPlatformFilters.length})`} <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                </th>
                )}
                {showCol('items') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                  <button onClick={e => openOutFilter(e, 'out-items')} title="เรียงตามรหัสสีผ้า (ไม่สนวันที่ต้องส่ง)"
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: colorSort ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    รายการ <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                </th>
                )}
                {showCol('total') && (
                <th style={{ textAlign: 'right', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>ยอดทั้งหมด</th>
                )}
                {showCol('payment') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                  <button onClick={e => openOutFilter(e, 'out-payment')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: outPaymentFilters.length ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    ชำระ{outPaymentFilters.length > 0 && ` (${outPaymentFilters.length})`} <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                </th>
                )}
                {showCol('paid') && (
                <th style={{ textAlign: 'right', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>ชำระแล้ว</th>
                )}
                {showCol('paybefore') && (
                <th style={{ textAlign: 'right', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>{quickFilter === 'install' ? 'ยอดชำระหลังติดตั้ง' : 'ยอดชำระก่อนจัดส่ง'}</th>
                )}
                {showCol('assigned') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                  <button onClick={e => openOutFilter(e, 'out-assigned')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: outAssignedFilters.length ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    ลงออเดอร์{outAssignedFilters.length > 0 && ` (${outAssignedFilters.length})`} <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                </th>
                )}
                {quickFilter === 'install' && showCol('tech') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>ช่างเย็บ</th>
                )}
                {showCol('admin') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                  <button onClick={e => openOutFilter(e, 'out-admin')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: outAdminFilters.length ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    แอดมิน{outAdminFilters.length > 0 && ` (${outAdminFilters.length})`} <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                </th>
                )}
                {showCol('status') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                  <button onClick={e => openOutFilter(e, 'out-status')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: outStatusFilters.length ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    สถานะงาน{outStatusFilters.length > 0 && ` (${outStatusFilters.length})`} <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                </th>
                )}
                {showCol('done') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                  <button onClick={e => openOutFilter(e, 'out-done')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: outDoneFilter !== null ? '#6F8F6A' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    งานเสร็จ <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                </th>
                )}
                {quickFilter !== 'install' && showCol('shipped') && (
                  <th style={{ textAlign: 'center', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>จัดส่งแล้ว</th>
                )}
                {quickFilter === 'install' && showCol('installed') && (
                  <th style={{ textAlign: 'center', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                    <button onClick={e => openOutFilter(e, 'out-installed')}
                      style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: outInstalledFilter !== null ? '#6F8F6A' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                      ติดตั้ง <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                    </button>
                  </th>
                )}
                {quickFilter === 'install' && showCol('inststatus') && (
                  <th style={{ textAlign: 'center', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>สถานะ</th>
                )}
                {showCol('rail') && (
                <th style={{ textAlign: 'center', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>สถานะราง</th>
                )}
                {showCol('created') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                  <button onClick={e => openOutFilter(e, 'out-created')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: createdSort ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    วันที่สร้าง <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                </th>
                )}
                {showCol('outsource') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>สั่งนอก</th>
                )}
                {quickFilter === 'install' && showCol('province') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>จังหวัด</th>
                )}
                {quickFilter === 'install' && showCol('zone') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>โซน</th>
                )}
                {quickFilter === 'install' && showCol('insttech') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>ช่างติดตั้ง</th>
                )}
                {showCol('address') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>ที่อยู่</th>
                )}
                {showCol('phone') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>เบอร์โทร</th>
                )}
                {quickFilter === 'install' && showCol('maps') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>Maps</th>
                )}
                {showCol('taxinv') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>ใบกำกับภาษี</th>
                )}
                {showCol('notes') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>หมายเหตุ</th>
                )}
                {quickFilter === 'install' && showCol('export') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>ส่งออก</th>
                )}
                {showCol('updated') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                  <button onClick={e => openOutFilter(e, 'out-updated')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: outUpdatedSort ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    แก้ไขล่าสุด <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                </th>
                )}
                <th style={{ padding: '10px 14px' }} />
              </tr>
            </thead>
            <tbody>
              {pageSlice(displayedOut).map(r => {
                const isEditing = (f: string) => editCell?.id === r.id && editCell.field === f
                const numCell = (field: 'price' | 'deposit' | 'paid_amount') => {
                  const val = r[field]
                  return isEditing(field) ? (
                    <input type="text" inputMode="decimal" autoFocus value={editCell!.val}
                      onChange={e => setEditCell(ec => ec ? { ...ec, val: e.target.value } : null)}
                      onBlur={() => saveNumericCell(r.id, field, editCell!.val)}
                      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                      style={{ border: 'none', borderBottom: '1px solid var(--blue)', background: 'transparent', fontSize: 12, width: 90, outline: 'none', textAlign: 'right', padding: '2px 0' }} />
                  ) : (
                    <div onClick={() => setEditCell({ id: r.id, field, val: String(val ?? '') })}
                      style={{ cursor: 'text', textAlign: 'right', color: val != null ? 'var(--ink)' : 'var(--ink-4)', fontWeight: val != null ? 600 : 400 }}>
                      {val != null ? Number(val).toLocaleString('th-TH') : '—'}
                    </div>
                  )
                }
                const textCell = (field: 'customer_name' | 'notes' | 'address' | 'phone', placeholder = '—') => {
                  const val = r[field] ?? ''
                  return isEditing(field) ? (
                    <input type="text" autoFocus value={editCell!.val}
                      onChange={e => setEditCell(ec => ec ? { ...ec, val: e.target.value } : null)}
                      onBlur={() => saveTextCell(r.id, field, editCell!.val)}
                      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                      style={{ border: 'none', borderBottom: '1px solid var(--blue)', background: 'transparent', fontSize: 12, width: '100%', minWidth: 100, outline: 'none', padding: '2px 0' }} />
                  ) : (
                    <div onClick={() => setEditCell({ id: r.id, field, val })} title={val || undefined}
                      style={{ cursor: 'text', color: val ? (field === 'customer_name' ? 'var(--blue)' : 'var(--ink)') : 'var(--ink-4)', fontWeight: field === 'customer_name' && val ? 600 : undefined, maxWidth: field === 'notes' ? 160 : field === 'address' ? 180 : undefined, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {val || placeholder}
                    </div>
                  )
                }
                // จังหวัด: จิ้มแล้วเป็นช่องพิมพ์ค้นหา เลือกจากรายชื่อจังหวัดทั้งหมด (เชียงราย/เชียงใหม่/กทม อยู่บนสุด)
                const provinceCell = () => {
                  const val = r.province ?? ''
                  return isEditing('province') ? (
                    <ProvinceSelect value={val}
                      onPick={v => saveTextCell(r.id, 'province', v)}
                      onCancel={() => setEditCell(null)} />
                  ) : (
                    <div onClick={() => setEditCell({ id: r.id, field: 'province', val })}
                      style={{ cursor: 'pointer', color: val ? 'var(--ink)' : 'var(--ink-4)', whiteSpace: 'nowrap' }}>
                      {val || '—'}
                    </div>
                  )
                }
                const dateCell = (field: 'entry_date' | 'deadline') => {
                  const val = r[field] ?? ''
                  const display = val ? new Date(val).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'
                  return isEditing(field) ? (
                    <input type="date" autoFocus value={editCell!.val}
                      onChange={e => setEditCell(ec => ec ? { ...ec, val: e.target.value } : null)}
                      onBlur={() => saveTextCell(r.id, field, editCell!.val)}
                      style={{ border: 'none', borderBottom: '1px solid var(--blue)', background: 'transparent', fontSize: 12, outline: 'none', padding: '2px 0' }} />
                  ) : (
                    <div onClick={() => setEditCell({ id: r.id, field, val })}
                      style={{ cursor: 'text', whiteSpace: 'nowrap', color: field === 'deadline' ? (val ? '#9A7BA0' : 'var(--ink-4)') : (val ? 'var(--ink-3)' : 'var(--ink-4)') }}>
                      {display}
                    </div>
                  )
                }
                // maps: มีลิงก์ → จิ้มเปิดลิงก์เลย มีปุ่ม ✎ ไว้แก้ / ยังว่าง → จิ้มเพื่อกรอกเหมือนหมายเหตุ
                const mapsCell = () => {
                  const val = r.location_link ?? ''
                  return isEditing('location_link') ? (
                    <input type="text" autoFocus value={editCell!.val}
                      onChange={e => setEditCell(ec => ec ? { ...ec, val: e.target.value } : null)}
                      onBlur={() => saveTextCell(r.id, 'location_link', editCell!.val)}
                      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                      style={{ border: 'none', borderBottom: '1px solid var(--blue)', background: 'transparent', fontSize: 12, width: '100%', minWidth: 120, outline: 'none', padding: '2px 0' }} />
                  ) : val ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
                      <a href={linkHref(val)} target="_blank" rel="noreferrer" title={val}
                        style={{ color: 'var(--blue)', fontWeight: 600, textDecoration: 'none' }}>📍 เปิด Maps</a>
                      <button onClick={() => setEditCell({ id: r.id, field: 'location_link', val })} title="แก้ลิงก์"
                        style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ink-4)', fontSize: 11, padding: 0 }}>✎</button>
                    </div>
                  ) : (
                    <div onClick={() => setEditCell({ id: r.id, field: 'location_link', val: '' })}
                      style={{ cursor: 'text', color: 'var(--ink-4)', minWidth: 60 }}>—</div>
                  )
                }
                // สั่งนอก: แสดงอย่างเดียว — แก้ได้ที่ช่อง "สั่งนอก" ของรายการสินค้าเท่านั้น (user สั่ง 22ก.ย.69)
                const outsourceCell = () => {
                  const val = r.outsource ?? ''
                  return (
                    // แถวสูง 1 บรรทัด — วันเวลาที่ลงสั่งนอก ชี้เมาส์ดูในทูลทิป
                    <div style={{ minWidth: 60 }}
                      title={val ? `${val}${r.outsource_at ? ` · ลงเมื่อ ${new Date(r.outsource_at).toLocaleString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}` : undefined}>
                      <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 160, color: val ? 'var(--ink)' : 'var(--ink-4)' }}>{val || '—'}</div>
                    </div>
                  )
                }
                // วันที่ติดตั้ง: โชว์วัน+เวลานัด จิ้มแล้วเลือกวันและเวลาได้ / ยังไม่มีนัด (เช่น ติดตั้ง50%) → "รอนัดหมาย"
                const installDtCell = () => {
                  const editing = installDtEdit?.id === r.id ? installDtEdit : null
                  if (editing) {
                    const timeOpts = TIMES.includes(editing.time) ? TIMES : [editing.time, ...TIMES]
                    return (
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <input type="date" autoFocus value={/^\d{4}-\d{2}-\d{2}$/.test(editing.date) ? editing.date : ''}
                          onChange={e => { if (e.target.value) { setInstallDtEdit({ ...editing, date: e.target.value }); saveInstallDt(r.id, e.target.value, editing.time) } }}
                          onMouseDown={e => { e.preventDefault(); try { (e.target as HTMLInputElement).showPicker() } catch {} }}
                          style={{ border: '1px solid var(--blue)', borderRadius: 6, padding: '4px 7px', fontSize: 11, outline: 'none' }} />
                        <select value={editing.time}
                          onChange={e => { setInstallDtEdit({ ...editing, time: e.target.value }); saveInstallDt(r.id, editing.date, e.target.value) }}
                          style={{ border: '1px solid var(--blue)', borderRadius: 6, padding: '4px 7px', fontSize: 11, outline: 'none' }}>
                          {timeOpts.map(t => <option key={t}>{t}</option>)}
                        </select>
                        <button onClick={() => clearInstallDt(r.id)} title="ล้างวันนัด กลับไปเป็นรอนัดหมาย"
                          style={{ border: '1px solid #C79A4B', background: 'transparent', borderRadius: 6, padding: '3px 7px', fontSize: 11, cursor: 'pointer', color: '#C79A4B', fontWeight: 600, whiteSpace: 'nowrap' }}>รอนัดหมาย</button>
                        <button onClick={() => setInstallDtEdit(null)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', fontSize: 14 }}>✓</button>
                      </div>
                    )
                  }
                  const open = () => setInstallDtEdit({ id: r.id, date: (r.deadline || '').slice(0, 10), time: r.install_time || '9:00' })
                  if (!r.deadline) return (
                    <span onClick={open} title="จิ้มเพื่อนัดวันติดตั้ง" style={{ color: '#C79A4B', fontWeight: 600, cursor: 'pointer' }}>รอนัดหมาย</span>
                  )
                  return (
                    <span onClick={open} title="จิ้มเพื่อแก้วันเวลานัด" style={{ cursor: 'pointer', whiteSpace: 'nowrap', color: '#9A7BA0' }}>
                      {new Date(r.deadline).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: 'numeric' })}{r.install_time ? ` ${r.install_time}` : ''}
                    </span>
                  )
                }
                const instStatus = installStatusOf(r)
                const ins = instMeta[r.id]   // แถวปฏิทินติดตั้งที่ผูกกับใบนี้ (แท็บงานติดตั้ง)
                // ยอดที่ต้องชำระต่อ: กรอกช่อง "ชำระแล้ว" ไว้ → ยอดทั้งหมด − ยอดที่ชำระแล้ว · ไม่ได้กรอกและเป็นมัดจำ50% → ครึ่งหนึ่งเหมือนเดิม
                const autoDeposit = r.paid_amount != null && r.price != null
                  ? Math.max(0, Number(r.price) - Number(r.paid_amount))
                  : r.payment_status === 'มัดจำ50%' && r.price ? r.price / 2 : null
                const outDays = r.deadline ? daysRemaining(r.deadline) : null
                const isDone = r.order_status === 'เสร็จสิ้น'
                const isCancelled = r.order_status === 'ยกเลิก'
                return (
                  <tr key={r.id} className={r.pinned ? 'is-pinned' : undefined} style={{ borderBottom: '1px solid var(--border)', background: selectedIds.has(r.id) ? 'var(--blue-bg)' : r.pinned ? '#F7F0E8' : 'transparent' }}>
                    <td style={{ padding: '12px 14px' }}>
                      <input type="checkbox" checked={selectedIds.has(r.id)} onChange={() => toggleSelect(r.id)}
                        style={{ cursor: 'pointer', width: 14, height: 14, accentColor: 'var(--blue)' }} />
                    </td>
                    {showCol('days') && (
                    <td style={{ padding: '8px 14px', whiteSpace: 'nowrap' }}>
                      {isCancelled ? (
                        <span style={{ fontWeight: 700, color: '#C0563F' }}>ยกเลิก</span>
                      ) : r.is_urgent ? (
                        <span style={{ fontWeight: 700, color: '#6F8F6A' }}>งานเสร็จ</span>
                      ) : isDone ? (
                        <span style={{ fontWeight: 700, color: '#6F8F6A' }}>เสร็จสิ้น</span>
                      ) : outDays !== null ? (
                        <span style={{ fontWeight: 700, color: daysColor(outDays) }}>
                          {outDays === 0 && r.appointment_id ? 'ต้องเสร็จวันนี้' : outDays === 0 && quickFilter === 'install' ? 'ต้องติดตั้งวันนี้' : daysLabel(outDays)}
                        </span>
                      ) : <span style={{ color: 'var(--ink-4)' }}>รอกำหนด</span>}
                    </td>
                    )}
                    {showCol('deadline') && (
                    <td style={{ padding: '8px 14px' }}>
                      {isCancelled ? <span style={{ color: 'var(--ink-4)' }}>-</span>
                        : r.order_status === 'จัดส่งแล้ว' ? <span style={{ fontWeight: 700, color: '#6F8F6A' }}>จัดส่งแล้ว</span>
                        : (quickFilter === 'install' && instStatus === 'ติดตั้งแล้ว') ? <span style={{ fontWeight: 700, color: '#6F8F6A' }}>ติดตั้งแล้ว</span>
                        : quickFilter === 'install' && !r.appointment_id ? installDtCell()
                        : dateCell('deadline')}
                    </td>
                    )}
                    {quickFilter === 'install' && showCol('work') && (
                    <td style={{ padding: '8px 14px' }}>
                      {ins ? (
                        // ป้ายแบบหน้าภาพรวม (.dn-pill) — พื้นตามลักษณะงาน กดแล้วเลือกได้
                        <CreamSelect value={ins.work_type ?? ''} onChange={v => changeInstWork(r.id, v)}
                          className="dn-pill ow-pill" style={{ color: '#6B4326', background: WORK_PILL_BG[ins.work_type ?? ''] ?? '#EFE3D4' }} menuMinWidth={170}
                          options={Array.from(new Set([...WORK_TYPE_OPTIONS, ins.work_type].filter(Boolean))).map(w => ({ value: w as string, label: w as string }))}
                          renderValue={o => <span>{o?.label ?? '—'}</span>} />
                      ) : <span style={{ color: 'var(--ink-4)' }}>—</span>}
                    </td>
                    )}
                    {showCol('print') && printCell(r)}
                    {showCol('serial') && (
                    <td style={{ padding: '8px 14px', fontWeight: 700, color: 'var(--ink)', whiteSpace: 'nowrap' }}>
                      {(quickFilter === 'install' ? ((r.appointment_id && r.serial_no) || installSerial(ins?.serial_no)) : r.serial_no)
                        || <span style={{ color: 'var(--ink-4)', fontWeight: 400 }}>—</span>}
                    </td>
                    )}
                    {quickFilter === 'install' && showCol('ap') && (
                    <td style={{ padding: '8px 14px', whiteSpace: 'nowrap' }}>
                      {r.appointment_id
                        ? <Link href={`/appointments?ap=${r.appointment_id}`} style={{ color: 'var(--blue)', fontWeight: 600, textDecoration: 'none' }}>{apById.get(r.appointment_id)?.serial_no || 'AP'}</Link>
                        : <span style={{ color: 'var(--ink-4)' }}>—</span>}
                      {/* AP ถูกยกเลิกแต่ใบนี้ยังไม่ยกเลิก (เช่น ผลิตไปแล้ว) → ป้ายเตือน */}
                      {r.appointment_id && apById.get(r.appointment_id)?.box === 'cancelled' && r.order_status !== 'ยกเลิก' &&
                        <span style={{ marginLeft: 6, fontSize: 10.5, fontWeight: 700, color: '#C0564A', background: '#F9E4E1', borderRadius: 999, padding: '1px 7px' }}>AP ยกเลิกแล้ว</span>}
                    </td>
                    )}
                    {showCol('customer') && (
                    <td style={{ padding: '8px 14px', minWidth: 140 }}>
                      {r.customer_name
                        ? <Link href={`/customers?name=${encodeURIComponent(r.customer_name)}`} title={r.customer_name} style={{ color: 'var(--blue)', fontWeight: 600, textDecoration: 'none', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', wordBreak: 'break-word', maxWidth: 180 }}>{r.customer_name}</Link>
                        : <span style={{ color: 'var(--ink-4)' }}>—</span>}
                    </td>
                    )}
                    {showCol('platform') && (
                    <td style={{ padding: '8px 14px' }}>
                      <button onClick={e => {
                        const cardR = tableCardRef.current?.getBoundingClientRect()
                        const btnR = (e.currentTarget as HTMLElement).getBoundingClientRect()
                        const pos = { top: btnR.bottom - (cardR?.top ?? 0), left: btnR.left - (cardR?.left ?? 0) }
                        setRowPlatformDropdown(d => d?.id === r.id ? null : { id: r.id, pos })
                      }} style={{ border: 'none', background: 'transparent', fontSize: 12, cursor: 'pointer', outline: 'none', color: r.platform ? 'var(--ink-3)' : 'var(--ink-4)', padding: 0, maxWidth: 140, textAlign: 'left' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>{r.platform && <PlatformIcon name={r.platform} size={18} />}{r.platform || '—'}</span>
                      </button>
                    </td>
                    )}
                    {showCol('items') && (
                    <td style={{ padding: '6px 14px', maxWidth: 200 }}>
                      <button onClick={() => { openItemsModal(r) }}
                        style={{ border: 'none', background: 'transparent', fontSize: 11, cursor: 'pointer', padding: 0, color: r.items?.length ? 'var(--ink)' : 'var(--ink-4)', textAlign: 'left', display: 'block', width: '100%' }}>
                        {r.items?.length || feeText(r) ? (() => {
                          // แถวสูง 2 บรรทัด: พอ 2 บรรทัด = โชว์ครบ · เกิน = รายการแรก + "+ อีก N รายการ · ค่าส่ง 100" · ชี้เมาส์ดูครบทุกรายการ
                          // ค่าส่ง (งานนอก) / ค่าติดตั้ง (งานติดตั้ง) ต่อท้ายรายการ — lib/orderMoney.ts
                          const itemLines = formatItemLines(r.items ?? []), fee = feeText(r)
                          const pv = itemsPreview(itemLines, fee)
                          return (
                          <div title={[...itemLines, ...(fee ? [`+ ${fee}`] : [])].join('\n')} style={{ maxWidth: 190 }}>
                            {pv.lines.map((line, i) => (
                              <div key={i} style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: i === 0 && itemLines.length ? 'var(--ink)' : 'var(--ink-3)' }}>{line}</div>
                            ))}
                            {pv.more && <div style={{ fontSize: 10, color: 'var(--ink-4)', whiteSpace: 'nowrap' }}>{pv.more}</div>}
                          </div>
                          )
                        })() : <span style={{ color: 'var(--ink-4)' }}>—</span>}
                      </button>
                    </td>
                    )}
                    {showCol('total') && (
                    <td style={{ padding: '8px 14px' }}>{numCell('price')}</td>
                    )}
                    {showCol('payment') && (
                    <td style={{ padding: '8px 14px' }}>
                      <CreamSelect value={r.payment_status || 'ยังไม่ชำระ'} onChange={v => handlePaymentStatus(r, v)}
                        className="cs-inline" menuMinWidth={150}
                        style={{ border: 'none', background: 'transparent', fontSize: 12, cursor: 'pointer', outline: 'none', fontWeight: 600, color: PAYMENT_STATUS_COLOR[r.payment_status] ?? '#C79A4B', padding: 0, display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: 'inherit' }}
                        options={PAYMENT_STATUSES.map(st => ({ value: st, label: st, color: PAYMENT_STATUS_COLOR[st] }))}
                        renderValue={o => (<>
                          <span className="cs-value" style={{ color: 'inherit' }}>{o?.label ?? 'ยังไม่ชำระ'}</span>
                          <svg className="cs-chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
                        </>)} />
                    </td>
                    )}
                    {showCol('paid') && (
                    <td style={{ padding: '8px 14px' }}>
                      {(!r.payment_status || r.payment_status === 'ยังไม่ชำระ') ? (
                        <div style={{ textAlign: 'right', color: 'var(--ink-4)' }}>-</div>
                      ) : r.payment_status === 'ชำระครบ' && r.paid_amount == null ? (
                        <div style={{ textAlign: 'right', fontWeight: 600, color: '#6F8F6A' }}>{r.price != null ? Number(r.price).toLocaleString('th-TH') : '—'}</div>
                      ) : numCell('paid_amount')}
                    </td>
                    )}
                    {showCol('paybefore') && (
                    <td style={{ padding: '8px 14px' }}>
                      {(r.payment_status === 'ชำระครบ' || !r.payment_status || r.payment_status === 'ยังไม่ชำระ') ? (
                        <div style={{ textAlign: 'right', color: 'var(--ink-4)' }}>-</div>
                      ) : autoDeposit != null ? (
                        <div style={{ textAlign: 'right', fontWeight: 600, color: '#6E8CA0' }}>{autoDeposit.toLocaleString('th-TH')}</div>
                      ) : numCell('deposit')}
                    </td>
                    )}
                    {showCol('assigned') && (
                    <td style={{ padding: '8px 14px' }}>
                      {rowSelect(assignedOf(r.order_assigned), ORDER_ASSIGNED, v => updateField(r.id, 'order_assigned', v),
                        { dim: assignedOf(r.order_assigned) === 'รออัพเดท', bold: assignedOf(r.order_assigned) !== 'รออัพเดท' })}
                    </td>
                    )}
                    {quickFilter === 'install' && showCol('tech') && (
                    <td className={r.technician ? undefined : 'ow-empty'} style={{ padding: '8px 14px' }}>
                      {rowSelect(r.technician || '', TECHS, v => updateField(r.id, 'technician', v),
                        { blank: true, maxWidth: 140, dim: !r.technician, tech: true })}
                    </td>
                    )}
                    {/* แอดมิน — ช่องเดียวกับงานแพลตฟอร์ม (เลือกเองได้ · ระบบทับให้เมื่อแอดมินหลักแก้เนื้อออเดอร์) */}
                    {showCol('admin') && (
                    <td className={r.admin_name ? undefined : 'ow-empty'} style={{ padding: '8px 14px' }}>
                      {rowSelect(r.admin_name || '', ADMINS, v => updateField(r.id, 'admin_name', v),
                        { blank: true, maxWidth: 80, dim: !r.admin_name, title: 'เลือกเองได้ · ระบบจะเปลี่ยนให้เองเมื่อมีแอดมินหลักมาแก้เนื้อออเดอร์' })}
                    </td>
                    )}
                    {showCol('status') && statusCell(r)}
                    {showCol('done') && (
                    <td style={{ padding: '12px 14px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, whiteSpace: 'nowrap' }}>
                        <input type="checkbox" checked={tickVal(r.id, 'done', !!r.is_urgent)} onChange={e => DEMO_LOCAL_TICKS ? tickSet(r.id, 'done', e.target.checked) : toggleDone(r.id, e.target.checked)}
                          style={{ cursor: 'pointer', width: 15, height: 15, accentColor: '#6F8F6A' }} />
                        {timeStamp(r, 'done_at')}
                      </div>
                    </td>
                    )}
                    {quickFilter !== 'install' && showCol('shipped') && (
                      <td style={{ padding: '12px 14px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, whiteSpace: 'nowrap' }}>
                          <input type="checkbox" checked={tickVal(r.id, 'shipped', r.order_status === 'จัดส่งแล้ว')} onChange={e => DEMO_LOCAL_TICKS ? tickSet(r.id, 'shipped', e.target.checked) : toggleShipped(r.id, e.target.checked)}
                            style={{ cursor: 'pointer', width: 15, height: 15, accentColor: '#6F8F6A' }} />
                          {/* วันเวลาจัดส่ง + ปุ่มสถานะพัสดุ อยู่บรรทัดเดียวกัน (แถวสูง 2 บรรทัด) */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            {shippedStamp(r)}
                            {Array.isArray(r.shipments) && r.shipments.length > 0 && (
                            <button onClick={() => { setTrackModal(r.id); setTrackError('') }} title="ดูสถานะพัสดุ"
                              style={{ border: '1px solid var(--border)', background: 'var(--bg)', borderRadius: 6, padding: '0 6px', fontSize: 10, lineHeight: '13px', cursor: 'pointer', color: 'var(--ink-2)', maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              📦 {thaiTrackStatus(r.shipments[0].status) || `${r.shipments.length} เลขพัสดุ`}
                            </button>
                            )}
                          </div>
                        </div>
                      </td>
                    )}
                    {quickFilter === 'install' && showCol('installed') && (
                      <td style={{ padding: '12px 14px', textAlign: 'center' }}>
                        {r.appointment_id ? <span style={{ color: 'var(--ink-4)', fontSize: 11 }} title="ติดตั้งแล้วหรือยัง ดูที่นัดหมาย AP">ดูที่ AP</span> :
                        <CreamSelect value={instStatus} onChange={v => handleInstallStatus(r, v)}
                          className="cs-inline" menuMinWidth={140}
                          style={{ border: 'none', background: 'transparent', fontSize: 12, cursor: 'pointer', outline: 'none', fontWeight: 600, color: instStatus === 'ติดตั้งแล้ว' ? '#6F8F6A' : instStatus === 'ติดตั้ง50%' ? '#C79A4B' : 'var(--ink-4)', padding: 0, display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: 'inherit' }}
                          options={[{ value: '', label: '—' }, ...INSTALL_STATUS_OPTIONS.map(st => ({ value: st, label: st }))]}
                          renderValue={o => (<>
                            <span className="cs-value" style={{ color: 'inherit' }}>{o?.label ?? '—'}</span>
                            <svg className="cs-chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
                          </>)} />}
                      </td>
                    )}
                    {quickFilter === 'install' && showCol('inststatus') && (
                    <td style={{ padding: '12px 14px', textAlign: 'center' }}>
                      {ins ? (
                        <CreamSelect value={normStatus(ins.installation_status)} onChange={v => saveInstMeta(r.id, { installation_status: v })}
                          className="dn-pill ow-pill" style={{ color: '#6B4326', background: INST_PILL_BG[statusLabel(normStatus(ins.installation_status), ins.work_type)] ?? INST_PILL_BG[normStatus(ins.installation_status)] ?? '#EFE3D4' }} menuMinWidth={170}
                          options={Array.from(new Set([...statusOptions(ins.work_type), normStatus(ins.installation_status)])).filter(Boolean).map(st => ({ value: st, label: statusLabel(st, ins.work_type) }))}
                          renderValue={o => <span>{o?.label ?? '—'}</span>} />
                      ) : <span style={{ color: 'var(--ink-4)' }}>—</span>}
                    </td>
                    )}
                    {showCol('rail') && (
                    <td style={{ padding: '12px 14px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                      {hasRail(r) ? (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, whiteSpace: 'nowrap' }}>
                          <input type="checkbox" checked={tickVal(r.id, 'rail', !!r.rail_packed)} onChange={e => DEMO_LOCAL_TICKS ? tickSet(r.id, 'rail', e.target.checked) : toggleRailPacked(r.id, e.target.checked)}
                            style={{ cursor: 'pointer', width: 15, height: 15, accentColor: '#6F8F6A' }} />
                          {r.rail_packed && r.rail_packed_at && (
                            <span style={{ color: '#6F8F6A', fontSize: 10, lineHeight: 1.3 }}>
                              {new Date(r.rail_packed_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })}{' '}
                              {new Date(r.rail_packed_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          )}
                        </div>
                      ) : <span style={{ color: 'var(--ink-4)' }}>–</span>}
                    </td>
                    )}
                    {showCol('created') && (
                    <td style={{ padding: '8px 14px' }}>{dateCell('entry_date')}</td>
                    )}
                    {showCol('outsource') && (
                    <td style={{ padding: '8px 14px', minWidth: 100 }}>{outsourceCell()}</td>
                    )}
                    {quickFilter === 'install' && showCol('province') && (
                    <td style={{ padding: '8px 14px', minWidth: 100 }}>{provinceCell()}</td>
                    )}
                    {quickFilter === 'install' && showCol('zone') && (
                    <td style={{ padding: '8px 14px' }}>{instSelectCell(r.id, ins, 'install_zone', ZONES)}</td>
                    )}
                    {quickFilter === 'install' && showCol('insttech') && (
                    <td style={{ padding: '8px 14px' }}>{instSelectCell(r.id, ins, 'technician_type', INST_TECHS)}</td>
                    )}
                    {/* ช่างเย็บ = ช่อง technician ของใบออเดอร์ (ตัวเลือกชุดเดียวกับคอลัมน์ "ช่าง" ในงานแพลตฟอร์ม)
                        คนละช่องกับ "ช่างติดตั้ง" ที่อยู่ในตาราง installations */}
                    {showCol('address') && (
                    <td style={{ padding: '8px 14px', minWidth: 120, maxWidth: 180 }}>{textCell('address', '—')}</td>
                    )}
                    {showCol('phone') && (
                    <td style={{ padding: '8px 14px', minWidth: 90 }}>{textCell('phone', '—')}</td>
                    )}
                    {quickFilter === 'install' && showCol('maps') && (
                    <td style={{ padding: '8px 14px' }}>{mapsCell()}</td>
                    )}
                    {showCol('taxinv') && (
                    <td style={{ padding: '8px 14px' }}><TaxInvoiceCell value={r.tax_invoice} /></td>
                    )}
                    {showCol('notes') && (
                    <td style={{ padding: '8px 14px', minWidth: 120 }}>{textCell('notes', '—')}</td>
                    )}
                    {quickFilter === 'install' && showCol('export') && (
                    <td style={{ padding: '8px 14px' }}>
                      {/* ส่งออก: ส่งของไปที่อยู่ลูกค้า หรือส่งให้ช่าง (ที่อยู่ช่างเพิ่มทีหลัง) */}
                      {rowSelect(r.export_to || 'ลูกค้า', ['ลูกค้า', ...AP_TECHS], v => updateField(r.id, 'export_to', v), { bold: !!r.export_to && r.export_to !== 'ลูกค้า' })}
                    </td>
                    )}
                    {showCol('updated') && (
                    <td style={{ padding: '8px 14px', whiteSpace: 'nowrap', color: 'var(--ink-4)', fontSize: 11 }}>
                      {r.updated_at ? (
                        <div>
                          <div>{new Date(r.updated_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })}</div>
                          <div>{new Date(r.updated_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}</div>
                        </div>
                      ) : '-'}
                    </td>
                    )}
                    <td style={{ padding: '8px 14px' }}>
                      <button onClick={e => { const rect = (e.currentTarget as HTMLElement).getBoundingClientRect(); if (openAction === r.id) { setOpenAction(null); setActionRect(null) } else { setOpenAction(r.id); setActionRect(rect) } }}
                        style={{ width: 28, height: 28, borderRadius: 6, border: '1px solid var(--border)', background: openAction === r.id ? 'var(--bg)' : '#fff', cursor: 'pointer', fontSize: 16, color: 'var(--ink-3)', display: 'flex', alignItems: 'center', justifyContent: 'center', letterSpacing: 1 }}>
                        ···
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : (quickFilter === 'all' || quickFilter === 'claim' || quickFilter === 'shipped') ? (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)', background: 'transparent' }}>
                <th style={{ padding: '10px 14px', width: 36 }}>
                  <input type="checkbox" ref={selectAllRef}
                    checked={activeDisplayed.length > 0 && activeDisplayed.every(r => selectedIds.has(r.id))}
                    onChange={toggleSelectAll}
                    style={{ cursor: 'pointer', width: 14, height: 14, accentColor: 'var(--blue)' }} />
                </th>
                {showCol('days') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenAllFilter(openAllFilter === 'days' ? null : 'days')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: allDaysSort ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    วันผลิตที่เหลือ <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openAllFilter === 'days' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, padding: '6px 0', minWidth: 140 }}>
                      {([['น้อยไปมาก', 'asc'], ['มากไปน้อย', 'desc']] as [string, 'asc'|'desc'][]).map(([label, val]) => (
                        <div key={val} onClick={() => { setColorSort(null); setAllDaysSort(val); setAllUpdatedSort(null); setCreatedSort(null); setOpenAllFilter(null) }}
                          style={{ padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: allDaysSort === val ? 600 : 400, color: allDaysSort === val ? 'var(--blue)' : 'var(--ink)', background: allDaysSort === val ? 'rgba(196,126,58,0.08)' : 'transparent' }}>
                          {label}
                        </div>
                      ))}
                      {/* filter งานเสร็จ: กดเพื่อดูเฉพาะงานเสร็จ กดซ้ำเพื่อยกเลิก */}
                      <div onClick={() => { setAllDoneFilter(allDoneFilter === true ? null : true); setOpenAllFilter(null) }}
                        style={{ padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: allDoneFilter === true ? 600 : 400, color: allDoneFilter === true ? '#6F8F6A' : 'var(--ink)', background: allDoneFilter === true ? 'rgba(34,197,94,0.08)' : 'transparent', borderTop: '1px solid var(--border)' }}>
                        งานเสร็จ {allDoneFilter === true && '✓'}
                      </div>
                    </div>
                  )}
                </th>
                )}
                {showCol('deadline') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenAllFilter(openAllFilter === 'deadline' ? null : 'deadline')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: (allDeadlineFrom || allDeadlineTo) ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    ต้องส่งภายใน <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openAllFilter === 'deadline' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, padding: '12px 14px', minWidth: 220 }}>
                      <div style={{ marginBottom: 8 }}>
                        <label style={{ fontSize: 11, color: 'var(--ink-3)', display: 'block', marginBottom: 4 }}>ตั้งแต่</label>
                        <input type="date" value={allDeadlineFrom} onChange={e => setAllDeadlineFrom(e.target.value)} style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 6, padding: '5px 8px', fontSize: 12, outline: 'none', boxSizing: 'border-box' as const }} />
                      </div>
                      <div style={{ marginBottom: 8 }}>
                        <label style={{ fontSize: 11, color: 'var(--ink-3)', display: 'block', marginBottom: 4 }}>ถึงวันที่</label>
                        <input type="date" value={allDeadlineTo} onChange={e => setAllDeadlineTo(e.target.value)} style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 6, padding: '5px 8px', fontSize: 12, outline: 'none', boxSizing: 'border-box' as const }} />
                      </div>
                      {(allDeadlineFrom || allDeadlineTo) && (
                        <button onClick={() => { setAllDeadlineFrom(''); setAllDeadlineTo('') }} style={{ fontSize: 11, border: 'none', background: 'transparent', color: 'var(--ink-4)', cursor: 'pointer', padding: 0 }}>ล้าง</button>
                      )}
                    </div>
                  )}
                </th>
                )}
                {showCol('print') && printHeader()}
                {quickFilter === 'shipped' && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>เลขออเดอร์</th>
                )}
                {quickFilter === 'claim' && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>Serial</th>
                )}
                {showCol('customer') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>ลูกค้า</th>
                )}
                {showCol('platform') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenAllFilter(openAllFilter === 'platform' ? null : 'platform')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: allPlatformFilters.length ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    แพลตฟอร์ม{allPlatformFilters.length > 0 && ` (${allPlatformFilters.length})`} <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openAllFilter === 'platform' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, minWidth: 180, maxHeight: 280, overflowY: 'auto', padding: '6px 0' }}>
                      {PLATFORMS.concat(OUTSIDE_PLATFORMS.filter(p => !PLATFORMS.includes(p))).map(p => (
                        <label key={p} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12, background: allPlatformFilters.includes(p) ? 'var(--blue-bg)' : 'transparent' }}>
                          <input type="checkbox" checked={allPlatformFilters.includes(p)} onChange={() => setAllPlatformFilters(toggleArr(allPlatformFilters, p))} style={{ cursor: 'pointer', accentColor: 'var(--blue)' }} />
                          {p}
                        </label>
                      ))}
                    </div>
                  )}
                </th>
                )}
                {showCol('courier') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenAllFilter(openAllFilter === 'courier' ? null : 'courier')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: allCourierFilters.length ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    บริษัทจัดส่ง{allCourierFilters.length > 0 && ` (${allCourierFilters.length})`} <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openAllFilter === 'courier' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, minWidth: 200, maxHeight: 260, overflowY: 'auto', padding: '6px 0' }}>
                      {['งานติดตั้ง', ...new Set(rows.map(r => r.courier).filter(Boolean))].map(c => (
                        <label key={c} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12, background: allCourierFilters.includes(c!) ? 'var(--blue-bg)' : 'transparent' }}>
                          <input type="checkbox" checked={allCourierFilters.includes(c!)} onChange={() => setAllCourierFilters(toggleArr(allCourierFilters, c!))} style={{ cursor: 'pointer', accentColor: 'var(--blue)' }} />
                          <CourierIcon name={c === 'งานติดตั้ง' ? null : c!} install={c === 'งานติดตั้ง'} size={16} />
                          {c === 'งานติดตั้ง' ? <span style={{ color: '#B5715A', fontWeight: 600 }}>งานติดตั้ง</span> : c}
                        </label>
                      ))}
                    </div>
                  )}
                </th>
                )}
                {showCol('status') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenAllFilter(openAllFilter === 'status' ? null : 'status')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: allStatusFilters.length ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    สถานะงาน{allStatusFilters.length > 0 && ` (${allStatusFilters.length})`} <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openAllFilter === 'status' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, minWidth: 160, padding: '6px 0' }}>
                      {[...PROD_STATUSES, ...INSTALL_STATUSES.filter(s => !PROD_STATUSES.includes(s))].map(s => (
                        <label key={s} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12, background: allStatusFilters.includes(s) ? 'var(--blue-bg)' : 'transparent' }}>
                          <input type="checkbox" checked={allStatusFilters.includes(s)} onChange={() => setAllStatusFilters(toggleArr(allStatusFilters, s))} style={{ cursor: 'pointer', accentColor: 'var(--blue)' }} />
                          <span style={{ width: 8, height: 8, borderRadius: '50%', background: PROD_STATUS_COLOR[s] ?? '#ccc', flexShrink: 0, display: 'inline-block' }} />
                          {s}
                        </label>
                      ))}
                    </div>
                  )}
                </th>
                )}
                {showCol('done') && (
                <th style={{ textAlign: 'center', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenAllFilter(openAllFilter === 'done' ? null : 'done')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: allDoneFilter !== null ? '#6F8F6A' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    งานเสร็จ <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openAllFilter === 'done' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, minWidth: 150, padding: '6px 0' }}>
                      {([['ทั้งหมด', null], ['งานเสร็จเท่านั้น', true], ['ยังไม่เสร็จ', false]] as [string, boolean|null][]).map(([label, val]) => (
                        <button key={String(label)} onClick={() => { setAllDoneFilter(val); setOpenAllFilter(null) }}
                          style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 12px', fontSize: 12, border: 'none', cursor: 'pointer', background: allDoneFilter === val ? 'var(--blue-bg)' : 'transparent', color: allDoneFilter === val ? 'var(--blue)' : 'var(--ink)', fontWeight: allDoneFilter === val ? 600 : 400 }}>
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                </th>
                )}
                {showCol('shipped') && (
                <th style={{ textAlign: 'center', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>จัดส่งแล้ว</th>
                )}
                {showCol('rail') && (
                <th style={{ textAlign: 'center', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>สถานะราง</th>
                )}
                {showCol('notes') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>หมายเหตุ</th>
                )}
                {showCol('updated') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenAllFilter(openAllFilter === 'updated' ? null : 'updated')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: allUpdatedSort ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    แก้ไขล่าสุด <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openAllFilter === 'updated' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, padding: '6px 0', minWidth: 160 }}>
                      {([['ใหม่สุด-เก่าสุด', 'desc'], ['เก่าสุด-ใหม่สุด', 'asc']] as [string, 'asc'|'desc'][]).map(([label, val]) => (
                        <div key={val} onClick={() => { setAllUpdatedSort(val); setAllDaysSort(null); setCreatedSort(null); setOpenAllFilter(null) }}
                          style={{ padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: allUpdatedSort === val ? 600 : 400, color: allUpdatedSort === val ? 'var(--blue)' : 'var(--ink)', background: allUpdatedSort === val ? 'rgba(196,126,58,0.08)' : 'transparent' }}>
                          {label}
                        </div>
                      ))}
                    </div>
                  )}
                </th>
                )}
                <th style={{ padding: '10px 14px' }} />
              </tr>
            </thead>
            <tbody>
              {pageSlice(displayedAll).map(r => {
                const isOutsideRow = OUTSIDE_PLATFORMS.includes(r.platform ?? '') || r.is_installation
                const allEffective = effectiveDueDate(r)   // งานนอก/ติดตั้ง=deadline · แพลตฟอร์ม=effShipping (lib/orderTabs.ts)
                const allDays = allEffective ? daysRemaining(allEffective) : null
                return (
                  <tr key={r.id} className={r.pinned ? 'is-pinned' : undefined} style={{ borderBottom: '1px solid var(--border)', background: selectedIds.has(r.id) ? 'var(--blue-bg)' : r.pinned ? '#F7F0E8' : 'transparent' }}>
                    <td style={{ padding: '12px 14px' }}>
                      <input type="checkbox" checked={selectedIds.has(r.id)} onChange={() => toggleSelect(r.id)}
                        style={{ cursor: 'pointer', width: 14, height: 14, accentColor: 'var(--blue)' }} />
                    </td>
                    {showCol('days') && (
                    <td style={{ padding: '12px 14px', whiteSpace: 'nowrap' }}>
                      {r.order_status === 'จัดส่งแล้ว' ? (
                        <span style={{ fontWeight: 700, color: '#6F8F6A' }}>งานเสร็จแล้ว</span>
                      ) : r.is_urgent ? (
                        <span style={{ fontWeight: 700, color: '#6F8F6A' }}>งานเสร็จ</span>
                      ) : allDays !== null ? (
                        <span style={{ fontWeight: 700, color: daysColor(allDays) }}>
                          {daysLabel(allDays)}
                        </span>
                      ) : <span style={{ color: 'var(--ink-4)' }}>รอกำหนด</span>}
                    </td>
                    )}
                    {showCol('deadline') && (
                    <td style={{ padding: '12px 14px', whiteSpace: 'nowrap', fontWeight: 500, color: '#9A7BA0' }}>
                      {!isOutsideRow ? (
                        r.order_status === 'จัดส่งแล้ว' ? <span style={{ color: '#6F8F6A', fontWeight: 700 }}>จัดส่งแล้ว</span>
                        : shipDtCell(r, allEffective)
                      ) : (
                        r.order_status === 'จัดส่งแล้ว' ? <span style={{ color: '#6F8F6A', fontWeight: 700 }}>จัดส่งแล้ว</span>
                        : r.deadline ? new Date(r.deadline).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: 'numeric' }) : <span style={{ color: 'var(--ink-4)', fontWeight: 400 }}>รอกำหนด</span>
                      )}
                    </td>
                    )}
                    {showCol('print') && printCell(r)}
                    {quickFilter === 'shipped' && (
                    <td style={{ padding: '12px 14px', color: 'var(--ink)', fontWeight: 600, whiteSpace: 'nowrap' }}>{r.order_number || '-'}</td>
                    )}
                    {quickFilter === 'claim' && (
                    <td style={{ padding: '12px 14px', fontWeight: 700, color: 'var(--ink)', whiteSpace: 'nowrap' }}>
                      {r.serial_no || <span style={{ color: 'var(--ink-4)', fontWeight: 400 }}>—</span>}
                    </td>
                    )}
                    {showCol('customer') && (
                    <td style={{ padding: '12px 14px', minWidth: 140 }}>
                      {r.customer_name
                        ? <Link href={`/customers?name=${encodeURIComponent(r.customer_name)}`} title={r.customer_name} style={{ color: 'var(--blue)', fontWeight: 600, textDecoration: 'none', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', wordBreak: 'break-word', maxWidth: 180 }}>{r.customer_name}</Link>
                        : <span style={{ color: 'var(--ink-4)' }}>-</span>}
                    </td>
                    )}
                    {showCol('platform') && (
                    <td style={{ padding: '12px 14px', color: 'var(--ink-2)' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>{r.platform && <PlatformIcon name={r.platform} size={18} />}{r.platform || '-'}</span></td>
                    )}
                    {showCol('courier') && (
                    <td style={{ padding: '12px 14px', color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>
                      {r.is_installation
                        ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><CourierIcon name={null} install size={18} />งานติดตั้ง</span>
                        : r.courier
                          ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><CourierIcon name={r.courier} size={18} />{r.courier}</span>
                          : <span style={{ color: 'var(--ink-4)' }}>-</span>}
                    </td>
                    )}
                    {showCol('status') && statusCell(r)}
                    {showCol('done') && (
                    <td style={{ padding: '12px 14px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, whiteSpace: 'nowrap' }}>
                        <input type="checkbox" checked={tickVal(r.id, 'done', !!r.is_urgent)} onChange={e => DEMO_LOCAL_TICKS ? tickSet(r.id, 'done', e.target.checked) : toggleDone(r.id, e.target.checked)}
                          style={{ cursor: 'pointer', width: 15, height: 15, accentColor: '#6F8F6A' }} />
                        {timeStamp(r, 'done_at')}
                      </div>
                    </td>
                    )}
                    {showCol('shipped') && (
                    <td style={{ padding: '12px 14px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                      {r.is_installation ? (
                        <span style={{ color: 'var(--ink-4)' }}>-</span>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, whiteSpace: 'nowrap' }}>
                          <input type="checkbox" checked={tickVal(r.id, 'shipped', r.order_status === 'จัดส่งแล้ว')} onChange={e => DEMO_LOCAL_TICKS ? tickSet(r.id, 'shipped', e.target.checked) : toggleShipped(r.id, e.target.checked)}
                            style={{ cursor: 'pointer', width: 15, height: 15, accentColor: '#6F8F6A' }} />
                          {/* วันเวลาจัดส่ง + ปุ่มสถานะพัสดุ อยู่บรรทัดเดียวกัน (แถวสูง 2 บรรทัด) */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            {shippedStamp(r)}
                            {Array.isArray(r.shipments) && r.shipments.length > 0 && (
                            <button onClick={() => { setTrackModal(r.id); setTrackError('') }} title="ดูสถานะพัสดุ"
                              style={{ border: '1px solid var(--border)', background: 'var(--bg)', borderRadius: 6, padding: '0 6px', fontSize: 10, lineHeight: '13px', cursor: 'pointer', color: 'var(--ink-2)', maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              📦 {thaiTrackStatus(r.shipments[0].status) || `${r.shipments.length} เลขพัสดุ`}
                            </button>
                            )}
                          </div>
                        </div>
                      )}
                    </td>
                    )}
                    {showCol('rail') && (
                    <td style={{ padding: '12px 14px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                      {hasRail(r) ? (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, whiteSpace: 'nowrap' }}>
                          <input type="checkbox" checked={tickVal(r.id, 'rail', !!r.rail_packed)} onChange={e => DEMO_LOCAL_TICKS ? tickSet(r.id, 'rail', e.target.checked) : toggleRailPacked(r.id, e.target.checked)}
                            style={{ cursor: 'pointer', width: 15, height: 15, accentColor: '#6F8F6A' }} />
                          {r.rail_packed && r.rail_packed_at && (
                            <span style={{ color: '#6F8F6A', fontSize: 10, lineHeight: 1.3 }}>
                              {new Date(r.rail_packed_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })}{' '}
                              {new Date(r.rail_packed_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          )}
                        </div>
                      ) : <span style={{ color: 'var(--ink-4)' }}>–</span>}
                    </td>
                    )}
                    {showCol('notes') && (
                    <td style={{ padding: '8px 14px', maxWidth: 200 }}>
                      {editCell?.id === r.id && editCell.field === 'notes' ? (
                        <input type="text" autoFocus value={editCell.val}
                          onChange={e => setEditCell(ec => ec ? { ...ec, val: e.target.value } : null)}
                          onBlur={() => saveTextCell(r.id, 'notes', editCell.val)}
                          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                          style={{ border: 'none', borderBottom: '1px solid var(--blue)', background: 'transparent', fontSize: 12, width: '100%', outline: 'none', padding: '2px 0' }} />
                      ) : (
                        <div onClick={() => setEditCell({ id: r.id, field: 'notes', val: r.notes ?? '' })}
                          style={{ cursor: 'text', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: r.notes ? 'var(--ink-3)' : 'var(--ink-4)', minWidth: 60 }}>
                          {r.notes || '—'}
                        </div>
                      )}
                    </td>
                    )}
                    {showCol('updated') && (
                    <td style={{ padding: '12px 14px', whiteSpace: 'nowrap', color: 'var(--ink-4)', fontSize: 11 }}>
                      {r.updated_at ? (
                        <div>
                          <div>{new Date(r.updated_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })}</div>
                          <div>{new Date(r.updated_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}</div>
                        </div>
                      ) : '-'}
                    </td>
                    )}
                    <td style={{ padding: '8px 14px' }}>
                      <button onClick={e => { const rect = (e.currentTarget as HTMLElement).getBoundingClientRect(); if (openAction === r.id) { setOpenAction(null); setActionRect(null) } else { setOpenAction(r.id); setActionRect(rect) } }}
                        style={{ width: 28, height: 28, borderRadius: 6, border: '1px solid var(--border)', background: openAction === r.id ? 'var(--bg)' : '#fff', cursor: 'pointer', fontSize: 16, color: copiedId === r.id ? '#6F8F6A' : 'var(--ink-3)', display: 'flex', alignItems: 'center', justifyContent: 'center', letterSpacing: 1, transition: 'color 0.2s' }}>
                        {copiedId === r.id ? '✓' : '···'}
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)', background: 'transparent' }}>
                <th style={{ padding: '10px 14px', width: 36 }}>
                  <input type="checkbox"
                    ref={selectAllRef}
                    checked={activeDisplayed.length > 0 && activeDisplayed.every(r => selectedIds.has(r.id))}
                    onChange={toggleSelectAll}
                    style={{ cursor: 'pointer', width: 14, height: 14, accentColor: 'var(--blue)' }} />
                </th>
                {showCol('days') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenFilter(openFilter === 'days' ? null : 'days')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: daysSort ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    วันผลิตที่เหลือ <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openFilter === 'days' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, padding: '6px 0', minWidth: 140 }}>
                      {([['น้อยไปมาก', 'asc'], ['มากไปน้อย', 'desc']] as [string, 'asc' | 'desc'][]).map(([label, val]) => (
                        <div key={label} onClick={() => { setColorSort(null); setSortOrder(computeSortOrder(rows, val)); setDaysSort(val); setUpdatedSort(null); setCreatedSort(null); setShipDateSort(null); setOpenFilter(null) }}
                          style={{ padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: daysSort === val ? 600 : 400, color: daysSort === val ? 'var(--blue)' : 'var(--ink)', background: daysSort === val ? 'rgba(196,126,58,0.08)' : 'transparent' }}>
                          {label}
                        </div>
                      ))}
                      {/* filter งานเสร็จ: กดเพื่อดูเฉพาะงานเสร็จ กดซ้ำเพื่อยกเลิก */}
                      <div onClick={() => { setUrgentFilter(urgentFilter === true ? null : true); setOpenFilter(null) }}
                        style={{ padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: urgentFilter === true ? 600 : 400, color: urgentFilter === true ? '#6F8F6A' : 'var(--ink)', background: urgentFilter === true ? 'rgba(34,197,94,0.08)' : 'transparent', borderTop: '1px solid var(--border)' }}>
                        งานเสร็จ {urgentFilter === true && '✓'}
                      </div>
                    </div>
                  )}
                </th>
                )}
                {showCol('shipping') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenFilter(openFilter === 'shipping' ? null : 'shipping')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: (shippingDateFrom || shippingDateTo) ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    ต้องส่งภายใน <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openFilter === 'shipping' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, padding: '12px 14px', minWidth: 220 }}>
                      <div style={{ marginBottom: 10 }}>
                        <label style={{ fontSize: 11, color: 'var(--ink-3)', display: 'block', marginBottom: 4 }}>ตั้งแต่วันที่</label>
                        <input type="date" value={shippingDateFrom} onChange={e => setShippingDateFrom(e.target.value)}
                          style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 6, padding: '5px 8px', fontSize: 12, outline: 'none', boxSizing: 'border-box' }} />
                      </div>
                      <div style={{ marginBottom: 10 }}>
                        <label style={{ fontSize: 11, color: 'var(--ink-3)', display: 'block', marginBottom: 4 }}>ถึงวันที่</label>
                        <input type="date" value={shippingDateTo} onChange={e => setShippingDateTo(e.target.value)}
                          style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 6, padding: '5px 8px', fontSize: 12, outline: 'none', boxSizing: 'border-box' }} />
                      </div>
                      {(shippingDateFrom || shippingDateTo) && (
                        <button onClick={() => { setShippingDateFrom(''); setShippingDateTo('') }}
                          style={{ fontSize: 11, border: 'none', background: 'transparent', color: 'var(--ink-4)', cursor: 'pointer', padding: 0 }}>
                          ล้าง
                        </button>
                      )}
                    </div>
                  )}
                </th>
                )}
                {showCol('print') && printHeader()}
                {showCol('order_number') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>เลขคำสั่งซื้อ</th>
                )}
                {showCol('customer') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>ลูกค้า</th>
                )}
                {showCol('price') && (
                <th style={{ textAlign: 'right', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>ราคาสุทธิ</th>
                )}
                {showCol('items') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenFilter(openFilter === 'items' ? null : 'items')} title="เรียงตามรหัสสีผ้า (ไม่สนวันที่ต้องส่ง)"
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: colorSort ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    รายการ <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openFilter === 'items' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, minWidth: 190, padding: '6px 0' }}>
                      {([['สีผ้า A→Z', 'asc'], ['สีผ้า Z→A', 'desc'], ['เรียงตามวันที่', null]] as [string, 'asc'|'desc'|null][]).map(([label, val]) => (
                        <div key={label} onClick={() => { setColorSort(val); setOpenFilter(null) }}
                          style={{ padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: colorSort === val ? 600 : 400, color: colorSort === val ? 'var(--blue)' : 'var(--ink)', background: colorSort === val ? 'rgba(196,126,58,0.08)' : 'transparent', borderTop: val === null ? '1px solid var(--border)' : undefined }}>
                          {label}
                        </div>
                      ))}
                    </div>
                  )}
                </th>
                )}
                {showCol('platform') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenFilter(openFilter === 'platform' ? null : 'platform')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: platformFilters.length ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    แพลตฟอร์ม{platformFilters.length > 0 && ` (${platformFilters.length})`} <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openFilter === 'platform' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, minWidth: 180, maxHeight: 280, overflowY: 'auto', padding: '6px 0' }}>
                      {PLATFORMS.map(p => (
                        <label key={p} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12, color: 'var(--ink)', fontWeight: 400, background: platformFilters.includes(p) ? 'var(--blue-bg)' : 'transparent' }}>
                          <input type="checkbox" checked={platformFilters.includes(p)} onChange={() => setPlatformFilters(toggleArr(platformFilters, p))} style={{ cursor: 'pointer', accentColor: 'var(--blue)' }} />
                          {p}
                        </label>
                      ))}
                    </div>
                  )}
                </th>
                )}
                {showCol('courier') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenFilter(openFilter === 'courier' ? null : 'courier')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: courierFilters.length ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    บริษัทส่ง{courierFilters.length > 0 && ` (${courierFilters.length})`} <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openFilter === 'courier' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, minWidth: 260, maxHeight: 280, overflowY: 'auto', padding: '6px 0' }}>
                      {[...new Set([...rows.map(r => r.courier).filter(Boolean), 'Flash Express Bulky', 'LEX TH', 'J&T Express'])].sort().map(c => (
                        <label key={c} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12, color: 'var(--ink)', fontWeight: 400, background: courierFilters.includes(c!) ? 'var(--blue-bg)' : 'transparent' }}>
                          <input type="checkbox" checked={courierFilters.includes(c!)} onChange={() => setCourierFilters(toggleArr(courierFilters, c!))} style={{ cursor: 'pointer', accentColor: 'var(--blue)' }} />
                          <CourierIcon name={c!} size={16} />
                          {c}
                        </label>
                      ))}
                    </div>
                  )}
                </th>
                )}
                {showCol('pay_date') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenFilter(openFilter === 'pay-date' ? null : 'pay-date')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: createdSort ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    วันที่ชำระ <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openFilter === 'pay-date' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, padding: '6px 0', minWidth: 170 }}>
                      {([['ใหม่สุด → เก่าสุด', 'desc'], ['เก่าสุด → ใหม่สุด', 'asc'], ['ไม่เรียง', null]] as [string, 'asc'|'desc'|null][]).map(([label, val]) => (
                        <div key={label} onClick={() => { setColorSort(null); setCreatedSort(val); setShipDateSort(null); setOpenFilter(null) }}
                          style={{ padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: createdSort === val ? 600 : 400, color: createdSort === val ? 'var(--blue)' : 'var(--ink)', background: createdSort === val ? 'rgba(196,126,58,0.08)' : 'transparent' }}>
                          {label}
                        </div>
                      ))}
                    </div>
                  )}
                </th>
                )}
                {showCol('ship_date') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenFilter(openFilter === 'ship-date' ? null : 'ship-date')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: shipDateSort ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    วันที่ต้องส่ง <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openFilter === 'ship-date' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, padding: '6px 0', minWidth: 170 }}>
                      {([['ใหม่สุด → เก่าสุด', 'desc'], ['เก่าสุด → ใหม่สุด', 'asc'], ['ไม่เรียง', null]] as [string, 'asc'|'desc'|null][]).map(([label, val]) => (
                        <div key={label} onClick={() => { setColorSort(null); setShipDateSort(val); setCreatedSort(null); setOpenFilter(null) }}
                          style={{ padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: shipDateSort === val ? 600 : 400, color: shipDateSort === val ? 'var(--blue)' : 'var(--ink)', background: shipDateSort === val ? 'rgba(196,126,58,0.08)' : 'transparent' }}>
                          {label}
                        </div>
                      ))}
                    </div>
                  )}
                </th>
                )}
                {showCol('admin') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenFilter(openFilter === 'admin' ? null : 'admin')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: adminFilters.length ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    แอดมิน{adminFilters.length > 0 && ` (${adminFilters.length})`} <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openFilter === 'admin' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, minWidth: 140, padding: '6px 0' }}>
                      {adminNames.map(a => (
                        <label key={a} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12, color: 'var(--ink)', fontWeight: 400, background: adminFilters.includes(a) ? 'var(--blue-bg)' : 'transparent' }}>
                          <input type="checkbox" checked={adminFilters.includes(a)} onChange={() => setAdminFilters(toggleArr(adminFilters, a))} style={{ cursor: 'pointer', accentColor: 'var(--blue)' }} />
                          {a}
                        </label>
                      ))}
                    </div>
                  )}
                </th>
                )}
                {showCol('tech') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenFilter(openFilter === 'tech' ? null : 'tech')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: techFilters.length ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    ช่าง{techFilters.length > 0 && ` (${techFilters.length})`} <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openFilter === 'tech' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, minWidth: 160, padding: '6px 0' }}>
                      {TECHS.map(t => (
                        <label key={t} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12, color: 'var(--ink)', fontWeight: 400, background: techFilters.includes(t) ? 'var(--blue-bg)' : 'transparent' }}>
                          <input type="checkbox" checked={techFilters.includes(t)} onChange={() => setTechFilters(toggleArr(techFilters, t))} style={{ cursor: 'pointer', accentColor: 'var(--blue)' }} />
                          {t}
                        </label>
                      ))}
                    </div>
                  )}
                </th>
                )}
                {showCol('status') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenFilter(openFilter === 'status' ? null : 'status')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: statusFilters.length ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    สถานะงาน{statusFilters.length > 0 && ` (${statusFilters.length})`} <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openFilter === 'status' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, minWidth: 160, padding: '6px 0' }}>
                      {PROD_STATUSES.map(s => (
                        <label key={s} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12, color: 'var(--ink)', fontWeight: 400, background: statusFilters.includes(s) ? 'var(--blue-bg)' : 'transparent' }}>
                          <input type="checkbox" checked={statusFilters.includes(s)} onChange={() => setStatusFilters(toggleArr(statusFilters, s))} style={{ cursor: 'pointer', accentColor: 'var(--blue)' }} />
                          <span style={{ width: 8, height: 8, borderRadius: '50%', background: PROD_STATUS_COLOR[s], flexShrink: 0 }} />
                          {s}
                        </label>
                      ))}
                    </div>
                  )}
                </th>
                )}
                {showCol('dropoff') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>Drop-off</th>
                )}
                {showCol('done') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenFilter(openFilter === 'urgent' ? null : 'urgent')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: urgentFilter ? '#6F8F6A' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    งานเสร็จ <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openFilter === 'urgent' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, minWidth: 150, padding: '6px 0' }}>
                      {[['ทั้งหมด', null], ['งานเสร็จเท่านั้น', true], ['ยังไม่เสร็จ', false]].map(([label, val]) => (
                        <button key={String(label)} onClick={() => { setUrgentFilter(val as boolean); setOpenFilter(null) }}
                          style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 12px', fontSize: 12, border: 'none', cursor: 'pointer', background: urgentFilter === val ? 'var(--blue-bg)' : 'transparent', color: urgentFilter === val ? 'var(--blue)' : 'var(--ink)', fontWeight: urgentFilter === val ? 600 : 400 }}>
                          {label as string}
                        </button>
                      ))}
                    </div>
                  )}
                </th>
                )}
                {showCol('shipped') && (
                <th style={{ textAlign: 'center', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>จัดส่งแล้ว</th>
                )}
                {showCol('rail') && (
                <th style={{ textAlign: 'center', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>สถานะราง</th>
                )}
                {showCol('outsource') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>สั่งนอก</th>
                )}
                {showCol('ship_address') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>ที่อยู่จัดส่งแยก</th>
                )}
                {showCol('taxinv') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>ใบกำกับภาษี</th>
                )}
                {showCol('notes') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>หมายเหตุ</th>
                )}
                {showCol('updated') && (
                <th style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap', position: 'relative' }}>
                  <button onClick={() => setOpenFilter(openFilter === 'updated' ? null : 'updated')}
                    style={{ border: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: updatedSort ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3 }}>
                    เวลาที่แก้ไข <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                  {openFilter === 'updated' && (
                    <div className="ow-drop" style={{ position: 'absolute', top: '100%', left: 0, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, padding: '6px 0', minWidth: 150 }}>
                      {([['ใหม่สุด-เก่าสุด', 'desc'], ['เก่าสุด-ใหม่สุด', 'asc']] as [string, 'asc' | 'desc'][]).map(([label, val]) => (
                        <div key={label} onClick={() => { setUpdatedSort(val); setDaysSort(null); setCreatedSort(null); setShipDateSort(null); setOpenFilter(null) }}
                          style={{ padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: updatedSort === val ? 600 : 400, color: updatedSort === val ? 'var(--blue)' : 'var(--ink)', background: updatedSort === val ? 'rgba(196,126,58,0.08)' : 'transparent' }}>
                          {label}
                        </div>
                      ))}
                    </div>
                  )}
                </th>
                )}
                <th style={{ padding: '10px 14px' }}></th>
              </tr>
            </thead>
            <tbody>
              {pageSlice(displayed).map(r => {
                const effectiveShipping = effShipping(r)
                const days = effectiveShipping ? daysRemaining(effectiveShipping) : null
                return (
                  <tr key={r.id} className={r.pinned ? 'is-pinned' : undefined} style={{ borderBottom: '1px solid var(--border)', background: selectedIds.has(r.id) ? 'var(--blue-bg)' : r.pinned ? '#F7F0E8' : 'transparent' }}>
                    <td style={{ padding: '12px 14px' }}>
                      <input type="checkbox" checked={selectedIds.has(r.id)} onChange={() => toggleSelect(r.id)}
                        style={{ cursor: 'pointer', width: 14, height: 14, accentColor: 'var(--blue)' }} />
                    </td>
                    {showCol('days') && (
                    <td style={{ padding: '12px 14px', whiteSpace: 'nowrap' }}>
                      {r.order_status === 'จัดส่งแล้ว' ? (
                        <span style={{ fontWeight: 700, color: '#6F8F6A' }}>งานเสร็จแล้ว</span>
                      ) : r.is_urgent ? (
                        <span style={{ fontWeight: 700, color: '#6F8F6A' }}>งานเสร็จ</span>
                      ) : days !== null ? (
                        <span style={{ fontWeight: 700, color: daysColor(days) }}>
                          {daysLabel(days)}
                        </span>
                      ) : <span style={{ color: 'var(--ink-4)' }}>รอกำหนด</span>}
                    </td>
                    )}
                    {showCol('shipping') && (
                    <td style={{ padding: '12px 14px', whiteSpace: 'nowrap', fontWeight: 500, color: '#9A7BA0' }}>
                      {r.order_status === 'จัดส่งแล้ว' ? (
                        <span style={{ color: '#6F8F6A', fontWeight: 700 }}>จัดส่งแล้ว</span>
                      ) : shipDtCell(r, effectiveShipping)}
                    </td>
                    )}
                    {showCol('print') && printCell(r)}
                    {showCol('order_number') && (
                    <td style={{ padding: '12px 14px', color: 'var(--ink)', fontWeight: 600 }}>{r.order_number || '-'}</td>
                    )}
                    {showCol('customer') && (
                    <td style={{ padding: '12px 14px', minWidth: 140 }}>
                      {r.customer_name
                        ? <Link href={`/customers?name=${encodeURIComponent(r.customer_name)}`} title={r.customer_name} style={{ color: 'var(--blue)', fontWeight: 600, textDecoration: 'none', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', wordBreak: 'break-word', maxWidth: 180 }}>{r.customer_name}</Link>
                        : <span style={{ color: 'var(--ink-4)' }}>-</span>}
                    </td>
                    )}
                    {showCol('price') && (
                    <td style={{ padding: '12px 14px', textAlign: 'right', whiteSpace: 'nowrap', fontWeight: r.price ? 600 : 400, color: r.price ? 'var(--ink)' : 'var(--ink-4)' }}>
                      {r.price ? `${r.price.toLocaleString('th-TH')} ฿` : '-'}
                      {r.net_income != null && (
                        <div title={`ยอดโอนจริง (เงินเข้าร้านหลังหักค่าธรรมเนียม)${r.net_income_at ? ` · โอนเมื่อ ${r.net_income_at}` : ''}`}
                          style={{ fontSize: 11, fontWeight: 600, color: '#5F7F5A' }}>รับจริง {r.net_income.toLocaleString('th-TH')} ฿</div>
                      )}
                    </td>
                    )}
                    {showCol('items') && (
                    <td style={{ padding: '6px 14px', maxWidth: 240 }}>
                      <button onClick={() => { openItemsModal(r) }}
                        style={{ border: 'none', background: 'transparent', fontSize: 11, cursor: 'pointer', padding: 0, color: r.items?.length ? 'var(--ink)' : 'var(--ink-4)', textAlign: 'left', display: 'block', width: '100%' }}>
                        {r.items?.length ? (
                          // แถวสูง 2 บรรทัด: มี 2 รายการ = โชว์ครบ · เกิน = รายการแรก + "+ อีก N รายการ" · ชี้เมาส์ดูครบทุกรายการ
                          <div title={formatItemLines(r.items).join('\n')} style={{ maxWidth: 230 }}>
                            {formatItemLines(r.items).slice(0, formatItemLines(r.items).length > 2 ? 1 : 2).map((line, i) => (
                              <div key={i} style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: i === 0 ? 'var(--ink)' : 'var(--ink-3)' }}>{line}</div>
                            ))}
                            {formatItemLines(r.items).length > 2 && (
                              <div style={{ fontSize: 10, color: 'var(--ink-4)' }}>+ อีก {formatItemLines(r.items).length - 1} รายการ</div>
                            )}
                          </div>
                        ) : <span style={{ color: 'var(--ink-4)' }}>—</span>}
                      </button>
                    </td>
                    )}
                    {showCol('platform') && (
                    <td style={{ padding: '12px 14px', color: 'var(--ink-2)' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>{r.platform && <PlatformIcon name={r.platform} size={18} />}{r.platform || '-'}</span></td>
                    )}
                    {showCol('courier') && (
                    <td style={{ padding: '12px 14px', color: 'var(--ink-3)', maxWidth: 170 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        {r.courier && <CourierIcon name={r.courier} size={18} />}
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.courier || '-'}</span>
                      </div>
                    </td>
                    )}
                    {showCol('pay_date') && (
                    <td style={{ padding: '12px 14px', whiteSpace: 'nowrap', color: 'var(--ink-3)' }}>
                      {r.entry_date ? new Date(r.entry_date).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: 'numeric' }) : <span style={{ color: '#C79A4B', fontWeight: 500 }}>ยังไม่ชำระ</span>}
                    </td>
                    )}
                    {showCol('ship_date') && (
                    <td style={{ padding: '12px 14px', whiteSpace: 'nowrap', color: 'var(--ink-3)' }}>
                      {r.deadline ? new Date(r.deadline).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '-'}
                    </td>
                    )}
                    {showCol('admin') && (
                    // เลือกเองได้เหมือนเดิม + ระบบเปลี่ยนให้เองเมื่อมีแอดมินหลักมาแก้เนื้อออเดอร์ (lib/adminActor.ts)
                    // ยังไม่ได้ลงชื่อ = ไฮไลต์เหลืองให้เห็นว่าตกหล่น (user สั่ง 4 ส.ค. 69)
                    <td className={r.admin_name ? undefined : 'ow-empty'} style={{ padding: '8px 14px' }}>
                      {rowSelect(r.admin_name || '', ADMINS, v => updateField(r.id, 'admin_name', v),
                        { blank: true, maxWidth: 80, dim: !r.admin_name, title: 'เลือกเองได้ · ระบบจะเปลี่ยนให้เองเมื่อมีแอดมินหลักมาแก้เนื้อออเดอร์' })}
                    </td>
                    )}
                    {showCol('tech') && (
                    <td className={r.technician ? undefined : 'ow-empty'} style={{ padding: '8px 14px' }}>
                      {rowSelect(r.technician || '', TECHS, v => updateField(r.id, 'technician', v),
                        { blank: true, maxWidth: 140, dim: !r.technician, tech: true })}
                    </td>
                    )}
                    {showCol('status') && statusCell(r)}
                    {showCol('dropoff') && (
                    <td style={{ padding: '12px 14px', textAlign: 'center' }}>
                      <input type="checkbox" checked={tickVal(r.id, 'dropoff', !!r.is_dropoff)} onChange={e => DEMO_LOCAL_TICKS ? tickSet(r.id, 'dropoff', e.target.checked) : updateField(r.id, 'is_dropoff', e.target.checked)}
                        style={{ cursor: 'pointer', width: 15, height: 15, accentColor: '#7B7FA3' }} />
                    </td>
                    )}
                    {showCol('done') && (
                    <td style={{ padding: '12px 14px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, whiteSpace: 'nowrap' }}>
                        <input type="checkbox" checked={tickVal(r.id, 'done', !!r.is_urgent)} onChange={e => DEMO_LOCAL_TICKS ? tickSet(r.id, 'done', e.target.checked) : toggleDone(r.id, e.target.checked)}
                          style={{ cursor: 'pointer', width: 15, height: 15, accentColor: '#6F8F6A' }} />
                        {timeStamp(r, 'done_at')}
                      </div>
                    </td>
                    )}
                    {showCol('shipped') && (
                    <td style={{ padding: '12px 14px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, whiteSpace: 'nowrap' }}>
                        <input type="checkbox" checked={tickVal(r.id, 'shipped', r.order_status === 'จัดส่งแล้ว')} onChange={e => DEMO_LOCAL_TICKS ? tickSet(r.id, 'shipped', e.target.checked) : toggleShipped(r.id, e.target.checked)}
                          style={{ cursor: 'pointer', width: 15, height: 15, accentColor: '#6F8F6A' }} />
                        {/* วันเวลาจัดส่ง + ปุ่มสถานะพัสดุ อยู่บรรทัดเดียวกัน (แถวสูง 2 บรรทัด) */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          {shippedStamp(r)}
                          {Array.isArray(r.shipments) && r.shipments.length > 0 && (
                          <button onClick={() => { setTrackModal(r.id); setTrackError('') }} title="ดูสถานะพัสดุ"
                            style={{ border: '1px solid var(--border)', background: 'var(--bg)', borderRadius: 6, padding: '0 6px', fontSize: 10, lineHeight: '13px', cursor: 'pointer', color: 'var(--ink-2)', maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            📦 {thaiTrackStatus(r.shipments[0].status) || `${r.shipments.length} เลขพัสดุ`}
                          </button>
                          )}
                        </div>
                      </div>
                    </td>
                    )}
                    {showCol('rail') && (
                    <td style={{ padding: '12px 14px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                      {hasRail(r) ? (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, whiteSpace: 'nowrap' }}>
                          <input type="checkbox" checked={tickVal(r.id, 'rail', !!r.rail_packed)} onChange={e => DEMO_LOCAL_TICKS ? tickSet(r.id, 'rail', e.target.checked) : toggleRailPacked(r.id, e.target.checked)}
                            style={{ cursor: 'pointer', width: 15, height: 15, accentColor: '#6F8F6A' }} />
                          {r.rail_packed && r.rail_packed_at && (
                            <span style={{ color: '#6F8F6A', fontSize: 10, lineHeight: 1.3 }}>
                              {new Date(r.rail_packed_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })}{' '}
                              {new Date(r.rail_packed_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          )}
                        </div>
                      ) : <span style={{ color: 'var(--ink-4)' }}>–</span>}
                    </td>
                    )}
                    {showCol('outsource') && (
                    <td style={{ padding: '8px 14px', maxWidth: 160 }}>
                      {/* สั่งนอก: แสดงอย่างเดียว — แก้ได้ที่รายการสินค้าเท่านั้น */}
                      <div style={{ minWidth: 60 }}
                        title={r.outsource ? `${r.outsource}${r.outsource_at ? ` · ลงเมื่อ ${new Date(r.outsource_at).toLocaleString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}` : undefined}>
                        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: r.outsource ? 'var(--ink)' : 'var(--ink-4)' }}>{r.outsource || '—'}</div>
                      </div>
                    </td>
                    )}
                    {showCol('ship_address') && (
                    <td style={{ padding: '8px 14px', maxWidth: 180 }}>
                      {editCell?.id === r.id && editCell.field === 'address' ? (
                        <input type="text" autoFocus value={editCell.val}
                          onChange={e => setEditCell(ec => ec ? { ...ec, val: e.target.value } : null)}
                          onBlur={() => saveTextCell(r.id, 'address', editCell.val)}
                          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                          style={{ border: 'none', borderBottom: '1px solid var(--blue)', background: 'transparent', fontSize: 12, width: '100%', minWidth: 120, outline: 'none', padding: '2px 0' }} />
                      ) : (
                        <div onClick={() => setEditCell({ id: r.id, field: 'address', val: r.address ?? '' })} title={r.address || undefined}
                          style={{ cursor: 'text', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: r.address ? 'var(--ink)' : 'var(--ink-4)', minWidth: 60, maxWidth: 180 }}>
                          {r.address || '—'}
                        </div>
                      )}
                    </td>
                    )}
                    {showCol('taxinv') && (
                    <td style={{ padding: '8px 14px' }}><TaxInvoiceCell value={r.tax_invoice} /></td>
                    )}
                    {showCol('notes') && (
                    <td style={{ padding: '8px 14px', maxWidth: 200 }}>
                      {editCell?.id === r.id && editCell.field === 'notes' ? (
                        <input type="text" autoFocus value={editCell.val}
                          onChange={e => setEditCell(ec => ec ? { ...ec, val: e.target.value } : null)}
                          onBlur={() => saveTextCell(r.id, 'notes', editCell.val)}
                          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                          style={{ border: 'none', borderBottom: '1px solid var(--blue)', background: 'transparent', fontSize: 12, width: '100%', outline: 'none', padding: '2px 0' }} />
                      ) : (
                        <div onClick={() => setEditCell({ id: r.id, field: 'notes', val: r.notes ?? '' })}
                          style={{ cursor: 'text', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: r.notes ? 'var(--ink-3)' : 'var(--ink-4)', minWidth: 60 }}>
                          {r.notes || '—'}
                        </div>
                      )}
                    </td>
                    )}
                    {showCol('updated') && (
                    <td style={{ padding: '12px 14px', whiteSpace: 'nowrap', color: 'var(--ink-4)', fontSize: 11 }}>
                      {r.updated_at ? (
                        <div>
                          <div>{new Date(r.updated_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })}</div>
                          <div>{new Date(r.updated_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}</div>
                        </div>
                      ) : '-'}
                    </td>
                    )}
                    <td style={{ padding: '8px 14px' }}>
                      <button onClick={e => { const rect = (e.currentTarget as HTMLElement).getBoundingClientRect(); if (openAction === r.id) { setOpenAction(null); setActionRect(null) } else { setOpenAction(r.id); setActionRect(rect) } }}
                        style={{ width: 28, height: 28, borderRadius: 6, border: '1px solid var(--border)', background: openAction === r.id ? 'var(--bg)' : '#fff', cursor: 'pointer', fontSize: 16, color: copiedId === r.id ? '#6F8F6A' : 'var(--ink-3)', display: 'flex', alignItems: 'center', justifyContent: 'center', letterSpacing: 1, transition: 'color 0.2s' }}>
                        {copiedId === r.id ? '✓' : '···'}
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        </div>
        {!loading && activeDisplayed.length > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 22px', borderTop: '1px solid var(--hairline)', flexWrap: 'wrap', gap: 10 }}>
            <span style={{ fontSize: 12.5, color: 'var(--ink-3)', fontVariantNumeric: 'tabular-nums' }}>
              แสดง {((curPage - 1) * PAGE_SIZE + 1).toLocaleString()} - {Math.min(curPage * PAGE_SIZE, activeDisplayed.length).toLocaleString()} จากทั้งหมด {activeDisplayed.length.toLocaleString()} รายการ
            </span>
            {pageCount > 1 && (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <button className="pg-btn" disabled={curPage === 1} onClick={() => setPage(curPage - 1)} aria-label="หน้าก่อน">‹</button>
                {(() => {
                  // โชว์หน้าแรก/สุดท้าย + รอบหน้าปัจจุบัน ที่เว้นใส่ …
                  const nums = [...new Set([1, curPage - 1, curPage, curPage + 1, pageCount])].filter(n => n >= 1 && n <= pageCount).sort((a, b) => a - b)
                  const out: (number | '…')[] = []
                  nums.forEach((n, i) => { if (i && n - nums[i - 1] > 1) out.push('…'); out.push(n) })
                  return out.map((n, i) => n === '…'
                    ? <span key={`g${i}`} style={{ color: 'var(--ink-4)', padding: '0 2px' }}>…</span>
                    : <button key={n} className="pg-btn" data-active={n === curPage || undefined} onClick={() => setPage(n)}>{n}</button>)
                })()}
                <button className="pg-btn" disabled={curPage === pageCount} onClick={() => setPage(curPage + 1)} aria-label="หน้าถัดไป">›</button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Global action dropdown */}
      {openAction && actionRect && (() => {
        const r = rows.find(row => row.id === openAction)
        if (!r) return null
        return (
          <AnchoredMenu rect={actionRect} className="ow-drop">
            {/* ปักหมุด — ใบที่ปักไว้ลอยขึ้นบนสุดของแท็บ + พื้นหลังเทาจาง (เห็นตรงกันทั้งทีม) */}
            <button onClick={() => { setOpenAction(null); setActionRect(null); void togglePin(r.id) }}
              style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '8px 14px', fontSize: 13, border: 'none', background: 'transparent', cursor: 'pointer', color: r.pinned ? 'var(--red)' : 'var(--ink)' }}>
              <svg width="14" height="14" fill={r.pinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M5 21V4h12l-2.5 4L17 12H5"/></svg>
              {r.pinned ? 'เอาหมุดออก' : 'ปักหมุด'}
            </button>
            <button onClick={() => copyOrderText(r)}
              style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '8px 14px', fontSize: 13, border: 'none', background: 'transparent', cursor: 'pointer', color: copiedId === r.id ? '#6F8F6A' : 'var(--ink)' }}>
              <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>
              {copiedId === r.id ? 'คัดลอกแล้ว' : 'คัดลอก'}
            </button>
            {!isClaimEntry(r) && (
              <button onClick={() => copyTrackLink(r)} title="คัดลอกลิงก์ให้ลูกค้าเปิดดูว่าออเดอร์ถึงขั้นตอนไหนแล้ว (ดูได้อย่างเดียว)"
                style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '8px 14px', fontSize: 13, border: 'none', background: 'transparent', cursor: 'pointer', color: linkCopiedId === r.id ? '#6F8F6A' : 'var(--ink)' }}>
                <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m13.35-.622l1.757-1.757a4.5 4.5 0 00-6.364-6.364l-4.5 4.5a4.5 4.5 0 001.242 7.244"/></svg>
                {linkCopiedId === r.id ? 'คัดลอกลิงก์แล้ว' : 'ลิงก์เช็คสถานะ'}
              </button>
            )}
            <button onClick={() => { setOpenAction(null); setActionRect(null); requestPrint(selectedIds.size > 1 ? rows.filter(x => selectedIds.has(x.id)) : [r]) }}
              style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '8px 14px', fontSize: 13, border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ink)' }}>
              <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6.72 13.829c-.24.03-.48.062-.72.096m.72-.096a42.415 42.415 0 0110.56 0m-10.56 0L6.34 18m10.94-4.171c.24.03.48.062.72.096m-.72-.096L17.66 18m0 0l.229 2.523a1.125 1.125 0 01-1.12 1.227H7.231c-.662 0-1.18-.568-1.12-1.227L6.34 18m11.318 0h1.091A2.25 2.25 0 0021 15.75V9.456c0-1.081-.768-2.015-1.837-2.175a48.055 48.055 0 00-1.913-.247M6.34 18H5.25A2.25 2.25 0 013 15.75V9.456c0-1.081.768-2.015 1.837-2.175a48.041 48.041 0 011.913-.247m10.5 0a48.536 48.536 0 00-10.5 0m10.5 0V3.375c0-.621-.504-1.125-1.125-1.125h-8.25c-.621 0-1.125.504-1.125 1.125v3.659M18 10.5h.008v.008H18V10.5zm-3 0h.008v.008H15V10.5z"/></svg>
              ปริ้น
              {r.printed_at && (
                <span style={{ marginLeft: 'auto', fontSize: 10, color: '#C79A4B', fontWeight: 600, whiteSpace: 'nowrap' }}>
                  {new Date(r.printed_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })}{' '}
                  {new Date(r.printed_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </button>
            {hasRail(r) && (
              <button onClick={() => { setOpenAction(null); setActionRect(null); openRailCalc(r) }}
                style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '8px 14px', fontSize: 13, border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ink)' }}>
                <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M3 7h18M3 12h18M3 17h18M7 4v3m5-3v3m5-3v3"/></svg>
                ปริ้นอุปกรณ์ราง
              </button>
            )}
            <button onClick={() => {
              setOpenAction(null); setActionRect(null)
              if (apLocked(r)) { setError(AP_LOCK_MSG); return }
              const payload = { id: r.id, orig: (r.shipments || []).map(s => s.no), parcels: (r.shipments || []).map(s => ({ no: s.no, carrier: s.carrier, manual: true })).concat([{ no: '', carrier: '', manual: false }]) }
              // ยังไม่ติดตั้ง extension → ชวนติดตั้งก่อน (กดข้ามไปกรอกเลขได้ / กดไม่เตือนอีกได้)
              if (!extReady && localStorage.getItem('donna_track_ext_dismissed') !== '1') setExtPrompt(payload)
              else setShipModal(payload)
            }}
              style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '8px 14px', fontSize: 13, border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ink)' }}>
              <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M8.25 18.75a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h6m-9 0H3.375a1.125 1.125 0 01-1.125-1.125V14.25m17.25 4.5a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h1.125c.621 0 1.129-.504 1.09-1.124a17.902 17.902 0 00-3.213-9.193 2.056 2.056 0 00-1.58-.86H14.25M16.5 18.75h-2.25m0-11.177v-.958c0-.568-.422-1.048-.987-1.106a48.554 48.554 0 00-10.026 0 1.106 1.106 0 00-.987 1.106v7.635m12-6.677v6.677m0 4.5v-4.5m0 0h-12"/></svg>
              จัดส่งแล้ว
            </button>
            {Array.isArray(r.shipments) && r.shipments.length > 0 && (
              <button onClick={() => { setOpenAction(null); setActionRect(null); setTrackModal(r.id); setTrackError('') }}
                style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '8px 14px', fontSize: 13, border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ink)' }}>
                <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z"/><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z"/></svg>
                สถานะพัสดุ
              </button>
            )}
            {/* ทำซ้ำ — งานเคลมทำที่หน้าเคลม (แถวเคลมในหมวดออเดอร์เป็นข้อมูลจากตาราง claims) */}
            {!isClaimEntry(r) && (
              <button onClick={() => duplicateRow(r)}
                style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '8px 14px', fontSize: 13, border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ink)' }}>
                <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/><path strokeLinecap="round" d="M15.5 13v5M13 15.5h5"/></svg>
                ทำซ้ำ
              </button>
            )}
            {/* แถวงานเคลมเป็นข้อมูลจากตาราง claims (id คนละตาราง) — บันทึกผ่านฟอร์มออเดอร์ไม่ได้ ส่งไปแก้ที่หน้าเคลมแทน */}
            <button onClick={() => {
              setOpenAction(null); setActionRect(null)
              if (isClaimEntry(r)) { router.push(`/claims?claim=${r.claim_id}`); return }
              editOrigRef.current = r
              setModal({ mode: 'edit', data: { ...r, items: null } }); void loadOrderPhotos(r); setModalItems(Array.isArray(r.items) ? [...(r.items as Item[])] : []); setItemsPasteText('')
            }}
              style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '8px 14px', fontSize: 13, border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ink)' }}>
              <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931z"/></svg>
              {isClaimEntry(r) ? 'แก้ไข (ไปหน้าเคลม)' : 'แก้ไข'}
            </button>
            <div style={{ height: 1, background: 'var(--border)', margin: '4px 0' }} />
            {/* ยกเลิกออเดอร์ = เปลี่ยนสถานะเป็น "ยกเลิก" (ไปอยู่แท็บยกเลิก ไม่ลบทิ้ง) — กดซ้ำเอากลับมาได้
                งานเคลมไม่มีสถานะยกเลิก ให้ไปจัดการที่หน้าเคลม */}
            {!isClaimEntry(r) && (() => {
              const cancelled = r.order_status === 'ยกเลิก'
              return (
                <button onClick={async () => {
                  setOpenAction(null); setActionRect(null)
                  if (cancelled) {
                    // IN จากนัด: กลับตามขั้นงานจริง — ติ๊กงานเสร็จค้างไว้ = รอติดตั้ง (นัดติดตั้งเสร็จแล้ว = จัดส่งแล้ว) · ยังไม่เสร็จ = ขั้นผลิตก่อนยกเลิก
                    // (ไม่งั้นติ๊กงานเสร็จอยู่แต่สถานะเป็นรอดำเนินการ · นัดเสร็จแล้วใบค้างรอติดตั้งเปลี่ยนเองไม่ได้)
                    let back = 'รอดำเนินการ'
                    if (r.appointment_id) {
                      if (r.is_urgent) {
                        const { data: ap } = await supabase.from('appointments').select('box').eq('id', r.appointment_id).maybeSingle()
                        back = ap?.box === 'done' ? 'จัดส่งแล้ว' : 'รอติดตั้ง'
                      } else back = prevProdStatus(r.status_history)
                    }
                    await updateField(r.id, 'order_status', back)
                    if (back === 'จัดส่งแล้ว') await applyField(r.id, 'shipped_at', new Date().toISOString())
                    if (r.appointment_id) await askRestoreAp(r.appointment_id)
                    return
                  }
                  if (!(await ask(`ยกเลิกออเดอร์ ${r.order_number || r.customer_name || ''}?\n(ย้ายไปแท็บยกเลิก ไม่ได้ลบทิ้ง)`, { okText: 'ยกเลิกออเดอร์', cancelText: 'ไม่ใช่', danger: true }))) return
                  await updateField(r.id, 'order_status', 'ยกเลิก')
                  if (r.appointment_id) await askCancelEmptyAp(r.appointment_id)
                }}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '8px 14px', fontSize: 13, border: 'none', background: 'transparent', cursor: 'pointer', color: cancelled ? 'var(--ink)' : 'var(--red)' }}>
                  <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24">
                    {cancelled
                      ? <path strokeLinecap="round" strokeLinejoin="round" d="M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3" />
                      : <><circle cx="12" cy="12" r="9" /><path strokeLinecap="round" d="M5.6 5.6l12.8 12.8" /></>}
                  </svg>
                  {cancelled ? 'เอากลับจากยกเลิก' : 'ยกเลิกออเดอร์'}
                </button>
              )
            })()}
            <button onClick={() => { setOpenAction(null); setActionRect(null); del(r.id) }}
              style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '8px 14px', fontSize: 13, border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--red)' }}>
              <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0"/></svg>
              ลบ
            </button>
          </AnchoredMenu>
        )
      })()}

      {/* Popup ชวนติดตั้ง extension "Donna Track" (เด้งตอนกดจัดส่งแล้ว ถ้ายังไม่ติดตั้ง) */}
      {extPrompt && (
        <div {...backdropClose(() => setExtPrompt(null))} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000, padding: 24 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, boxShadow: 'var(--shadow-md)', padding: 24, width: '100%', maxWidth: 420 }}>
            <h3 style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)', marginBottom: 6 }}>🧩 ยังไม่ได้ติดตั้ง extension &quot;Donna Track&quot;</h3>
            <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 14, lineHeight: 1.6 }}>
              บันทึกเลขพัสดุได้ตามปกติ แต่เครื่องนี้จะกด <b>เช็คสถานะ Flash อัตโนมัติ</b> ไม่ได้จนกว่าจะติดตั้ง (ทำครั้งเดียวต่อเครื่อง)
            </p>
            <ol style={{ fontSize: 13, color: 'var(--ink)', lineHeight: 1.9, paddingLeft: 20, marginBottom: 6 }}>
              <li>เปิด Chrome ไปที่ <b style={{ fontFamily: 'monospace' }}>chrome://extensions</b></li>
              <li>เปิดสวิตช์ <b>Developer mode</b> (มุมขวาบน)</li>
              <li>กด <b>Load unpacked</b> → เลือกโฟลเดอร์ <b style={{ fontFamily: 'monospace' }}>donnaweb\extension</b>{' '}
                <button onClick={e => { navigator.clipboard.writeText('C:\\Users\\Com\\donnaweb\\extension'); (e.currentTarget as HTMLButtonElement).textContent = 'คัดลอกแล้ว ✓' }}
                  style={{ fontSize: 11, padding: '2px 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg)', cursor: 'pointer', color: 'var(--ink-2)' }}>คัดลอก path</button>
              </li>
              <li>เสร็จแล้ว<b>รีเฟรชหน้าเว็บนี้</b> 1 ครั้ง</li>
            </ol>
            <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
              <button onClick={() => setExtPrompt(null)}
                style={{ flex: 1, padding: '9px', borderRadius: 10, border: '1px solid var(--border)', background: 'transparent', cursor: 'pointer', fontSize: 13, color: 'var(--ink-3)' }}>ปิด</button>
              <button onClick={() => { setShipModal(extPrompt); setExtPrompt(null) }}
                style={{ flex: 2, padding: '9px', borderRadius: 10, border: 'none', background: 'var(--blue)', cursor: 'pointer', fontSize: 13, fontWeight: 700, color: '#fff' }}>ข้ามไป — กรอกเลขพัสดุ</button>
            </div>
            <button onClick={() => { localStorage.setItem('donna_track_ext_dismissed', '1'); setShipModal(extPrompt); setExtPrompt(null) }}
              style={{ width: '100%', marginTop: 10, padding: '6px', borderRadius: 8, border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 12, color: 'var(--ink-3)', textDecoration: 'underline' }}>
              ไม่ต้องเตือนเครื่องนี้อีก
            </button>
          </div>
        </div>
      )}

      {/* Popup จัดส่งแล้ว — กรอกเลขพัสดุ (เพิ่มได้หลายเลข) */}
      {shipModal && (
        <div {...backdropClose(() => setShipModal(null))} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000, padding: 24 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, boxShadow: 'var(--shadow-md)', padding: 24, width: '100%', maxWidth: 400 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)' }}>จัดส่งแล้ว — กรอกเลขพัสดุ</h3>
              <button onClick={() => setShipModal(m => m ? { ...m, parcels: [...m.parcels, { no: '', carrier: '', manual: false }] } : m)} title="เพิ่มเลขพัสดุ"
                style={{ width: 26, height: 26, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', cursor: 'pointer', fontSize: 16, color: 'var(--ink-2)', display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1 }}>+</button>
            </div>
            <p style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 14 }}>ระบบเดาเจ้าขนส่งให้ — เดาผิดกดเปลี่ยนที่ dropdown ได้เลย, มีหลายกล่องกด + เพิ่มเลข</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 300, overflowY: 'auto' }}>
              {(() => {
                const ord = rows.find(row => row.id === shipModal.id)
                return shipModal.parcels.map((p, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input value={p.no} autoFocus={i === shipModal.parcels.length - 1}
                      placeholder="เช่น TH0118ABCDE1F"
                      onChange={e => setShipModal(m => m ? { ...m, parcels: m.parcels.map((x, j) => j === i ? { ...x, no: e.target.value, carrier: x.manual ? x.carrier : detectCarrier(e.target.value, ord?.courier) } : x) } : m)}
                      onKeyDown={e => { if (e.key === 'Enter') saveShipments() }}
                      style={{ flex: 1, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13, background: 'var(--bg)', color: 'var(--ink)', outline: 'none' }} />
                    <select value={p.carrier || ''}
                      onChange={e => setShipModal(m => m ? { ...m, parcels: m.parcels.map((x, j) => j === i ? { ...x, carrier: e.target.value, manual: true } : x) } : m)}
                      style={{ width: 110, padding: '7px 4px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 11, background: 'var(--bg)', color: p.carrier ? 'var(--ink)' : 'var(--ink-3)', outline: 'none', cursor: 'pointer' }}>
                      <option value="">เจ้าขนส่ง?</option>
                      {CARRIER_OPTIONS.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                    {shipModal.parcels.length > 1 && (
                      <button onClick={() => setShipModal(m => m ? { ...m, parcels: m.parcels.filter((_, j) => j !== i) } : m)}
                        style={{ width: 22, height: 22, borderRadius: 6, border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ink-3)', fontSize: 14, lineHeight: 1 }}>×</button>
                    )}
                  </div>
                ))
              })()}
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
              <button onClick={() => setShipModal(null)}
                style={{ flex: 1, padding: '9px', borderRadius: 10, border: '1px solid var(--border)', background: 'transparent', cursor: 'pointer', fontSize: 13, color: 'var(--ink-3)' }}>ยกเลิก</button>
              <button onClick={saveShipments} disabled={shipSaving}
                style={{ flex: 2, padding: '9px', borderRadius: 10, border: 'none', background: 'var(--blue)', cursor: 'pointer', fontSize: 13, fontWeight: 700, color: '#fff', opacity: shipSaving ? 0.6 : 1 }}>
                {shipSaving ? 'กำลังบันทึก…' : 'ยืนยันจัดส่งแล้ว'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Popup สถานะพัสดุ — timeline ส่งถึงไหนแล้ว */}
      {trackModal && (() => {
        const r = rows.find(row => row.id === trackModal)
        if (!r) return null
        const shipments = Array.isArray(r.shipments) ? r.shipments : []
        const hasAuto = shipments.some(s => isAutoCarrier(s.carrier))
        const hasExtCarrier = shipments.some(s => EXT_CARRIERS.includes(s.carrier))
        return (
          <div {...backdropClose(() => setTrackModal(null))} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000, padding: 24 }}>
            <div onClick={e => e.stopPropagation()} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, boxShadow: 'var(--shadow-md)', padding: 24, width: '100%', maxWidth: 440, maxHeight: '80vh', display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                <h3 style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)' }}>📦 สถานะพัสดุ</h3>
                {hasAuto && (
                  <button onClick={() => checkTracking(r.id, Array.isArray(r.shipments) ? r.shipments : [])} disabled={trackChecking === r.id}
                    style={{ padding: '5px 12px', borderRadius: 8, border: 'none', background: 'var(--blue)', cursor: 'pointer', fontSize: 12, fontWeight: 700, color: '#fff', opacity: trackChecking === r.id ? 0.6 : 1 }}>
                    {trackChecking === r.id ? 'กำลังเช็ค…' : 'เช็คสถานะ'}
                  </button>
                )}
              </div>
              <p style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 12 }}>
                {r.customer_name || r.order_number || ''}
                {hasExtCarrier && !extReady && ' · เช็คอัตโนมัติต้องติดตั้ง extension "Donna Track" ใน Chrome'}
              </p>
              {trackChecking === r.id && shipments.some(s => s.carrier === 'J&T Express') && (
                <p style={{ fontSize: 12, color: 'var(--blue)', marginBottom: 10 }}>J&T จะเปิดแท็บขึ้นมาให้เลื่อนแถบยืนยัน 1 ครั้ง — เลื่อนเสร็จแท็บจะปิดเองแล้วสถานะขึ้นที่นี่</p>
              )}
              {trackError && <p style={{ fontSize: 12, color: 'var(--red)', marginBottom: 10 }}>{trackError}</p>}
              <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
                {shipments.map((s, i) => (
                  <div key={i} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)', fontFamily: 'monospace' }}>{s.no}</span>
                        <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--ink-2)', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 4, padding: '1px 6px' }}>{s.carrier}</span>
                      </div>
                      <a href={carrierTrackUrl(s)} target="_blank" rel="noreferrer" style={{ fontSize: 11, color: 'var(--blue)' }}>เปิดเว็บขนส่ง ↗</a>
                    </div>
                    {s.status && (
                      <div style={{ marginTop: 8, fontSize: 13, fontWeight: 700, color: /เซ็นรับ|สำเร็จ|ถึงมือ|delivered/i.test(s.status) ? 'var(--green)' : 'var(--ink)' }}>{thaiTrackStatus(s.status)}</div>
                    )}
                    {s.checked_at && (
                      <div style={{ fontSize: 10, color: 'var(--ink-3)', marginTop: 2 }}>
                        เช็คล่าสุด {new Date(s.checked_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit' })} {new Date(s.checked_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    )}
                    {Array.isArray(s.events) && s.events.length > 0 && (
                      <div style={{ marginTop: 10, borderTop: '1px solid var(--border)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 180, overflowY: 'auto' }}>
                        {s.events.map((ev, j) => (
                          <div key={j} style={{ display: 'flex', gap: 8, fontSize: 11, opacity: j === 0 ? 1 : 0.65 }}>
                            <span style={{ color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>{ev.time}</span>
                            <span style={{ color: 'var(--ink)' }}>{ev.desc}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {!s.status && !s.events?.length && (
                      <div style={{ marginTop: 8, fontSize: 11, color: 'var(--ink-3)' }}>ยังไม่เคยเช็คสถานะ{isAutoCarrier(s.carrier) ? ' — กดปุ่ม "เช็คสถานะ" ด้านบน' : ' — เจ้านี้ยังเช็คอัตโนมัติไม่ได้ กดเปิดเว็บขนส่ง'}</div>
                    )}
                  </div>
                ))}
                {shipments.length === 0 && <p style={{ fontSize: 13, color: 'var(--ink-3)' }}>ยังไม่มีเลขพัสดุ — กดเมนู ··· → จัดส่งแล้ว เพื่อกรอก</p>}
              </div>
              <button onClick={() => setTrackModal(null)}
                style={{ width: '100%', marginTop: 14, padding: '9px', borderRadius: 10, border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 13, color: 'var(--ink-3)' }}>ปิด</button>
            </div>
          </div>
        )
      })()}

      {/* ถามรูปแบบการปริ้น เมื่อเลือกหลายรายการ */}
      {printAsk && (
        <div {...backdropClose(() => { setPrintAsk(null); setPrintColStep(false) })} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000, padding: 24 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, boxShadow: 'var(--shadow-md)', padding: 24, width: '100%', maxWidth: printColStep ? 460 : 380 }}>
            <h3 style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)', marginBottom: 6 }}>ปริ้น {printAsk.length} รายการ</h3>
            {printColStep ? (
              /* ขั้นที่ 2 (เลือกตารางแล้ว) — เลือกคอลัมน์ที่จะเอาลงใบ */
              <>
                <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 14 }}>เลือกคอลัมน์ที่จะเอาลงตาราง</p>
                <PrintColumnPicker cols={printColDefs()} state={printCols} />
                <div style={{ display: 'flex', gap: 10 }}>
                  <button onClick={() => setPrintColStep(false)}
                    style={{ flex: 1, padding: '10px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg)', cursor: 'pointer', fontSize: 14, color: 'var(--ink-3)' }}>ย้อนกลับ</button>
                  <button disabled={printColsOn === 0} onClick={() => { const l = printAsk; setPrintAsk(null); setPrintColStep(false); openPrintWindow(l, printTitle(l), 'table') }}
                    style={{ flex: 2, padding: '10px', borderRadius: 10, border: 'none', background: printColsOn === 0 ? 'var(--border)' : 'var(--blue)', color: '#fff', cursor: printColsOn === 0 ? 'not-allowed' : 'pointer', fontSize: 14, fontWeight: 600 }}>🖨️ ปริ้นตาราง</button>
                </div>
              </>
            ) : (
              <>
                <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 20 }}>เลือกรูปแบบการปริ้น</p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <button onClick={() => setPrintColStep(true)}
                    style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg)', cursor: 'pointer', fontSize: 14, fontWeight: 600, color: 'var(--ink)', textAlign: 'left' }}>
                    📋 ปริ้นแบบตาราง<span style={{ fontWeight: 400, color: 'var(--ink-3)', fontSize: 12 }}>— สรุปรวมในหน้าเดียว</span>
                  </button>
                  <button onClick={() => { const l = printAsk; setPrintAsk(null); openPrintWindow(l, printTitle(l), 'form') }}
                    style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg)', cursor: 'pointer', fontSize: 14, fontWeight: 600, color: 'var(--ink)', textAlign: 'left' }}>
                    🧾 ปริ้นแบบออเดอร์<span style={{ fontWeight: 400, color: 'var(--ink-3)', fontSize: 12 }}>— ฟอร์มแยกใบ/แผ่น</span>
                  </button>
                </div>
                <button onClick={() => setPrintAsk(null)}
                  style={{ width: '100%', marginTop: 16, padding: '9px', borderRadius: 10, border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 13, color: 'var(--ink-3)' }}>ยกเลิก</button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Modal form */}
      {modal && (
        <div
          onMouseDown={e => { modalDownOnBackdrop.current = e.target === e.currentTarget }}
          onClick={e => { if (e.target === e.currentTarget && modalDownOnBackdrop.current) { setModal(null); ph.cancel() } }}
          style={{ position: 'fixed', inset: 0, background: 'rgba(61,43,31,0.42)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16, zIndex: 1000, padding: 24 }}>
          {/* ธีมแบรนด์: การ์ดมุมมน 24 · ช่องกรอกทั้งฟอร์มได้หน้าตาครีมจาก .sc-fields (ไม่ใช้ .sc-modal เพราะฟอร์มจัด padding เองอยู่แล้ว) */}
          <div onClick={e => e.stopPropagation()} className="sc-fields" style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 24, boxShadow: '0 24px 60px rgba(61,43,31,0.22)', width: '100%', maxWidth: 680, maxHeight: '90vh', overflowY: 'auto' }}>

            {/* Tabs (add) / Title (edit) */}
            {modal.mode === 'edit' ? (
              /* แก้ไข: หัวเป็นชื่อเรื่อง · ตอนเพิ่มทุกประเภท (รวมงานติดตั้ง ที่มีแค่แท็บฟอร์ม ไม่มี Drop ไฟล์) ใช้แถบแคปซูลเดียวกัน user 11ธ.ค.69 */
              <div style={{ padding: '24px 32px 0' }}>
                <h2 className="sc-mtitle" style={{ fontSize: 19, marginBottom: 24, display: 'flex', alignItems: 'center', gap: 8 }}>
                  {modal.mode === 'edit' && 'แก้ไข ·'}{kindLabel(formKind, 'var(--brand)', 20) ?? 'แก้ไขออเดอร์'}
                </h2>
              </div>
            ) : (
              /* แท็บเป็นปุ่มแคปซูลในแถบครีม (ชุดเดียวกับ .sc-seg ของปฏิทิน) แทนขีดเส้นใต้แบบเดิม */
              <div style={{ display: 'flex', gap: 4, margin: '20px 32px 0', padding: 4, background: 'var(--cream-2)', border: '1px solid var(--border)', borderRadius: 999 }}>
                {/* งานแพลตฟอร์ม: วาง Copy + Drop ไฟล์ (xlsx/csv) · งานนอก: Drop ไฟล์ = PDF ใบเสนอราคา */}
                {/* ‼️ ไม่มีปุ่มแท็บ "วาง Copy" แล้ว — แต่หน้านั้นยังใช้อยู่ ระบบสลับไปเองเพื่อโชว์ผลหลังวางไฟล์ (ดู setModalTab('paste'))
                    งานแพลตฟอร์ม: ใส่ชื่อลูกค้าแล้ว = ลงทีละใบ จึงไม่มีแท็บ Drop ไฟล์ (ไฟล์เป็นการลงทีเดียวหลายใบ ชื่อมาจากไฟล์) */}
                {(['form', ...(addType === 'platform'
                  ? ((modal.data.customer_name ?? '').trim() ? [] : ['file'])
                  : [])] as ('form'|'paste'|'file')[]).map(t => (   /* งานนอก/งานติดตั้ง: ไม่มีแท็บ Drop ไฟล์ — ดึง QT / อัปโหลด PDF อยู่ในหมวดรายการสินค้า (user 11ธ.ค.69) */
                  <button key={t} onClick={() => {
                    // ‼️ เข้าแท็บกรอกฟอร์มต้องมีชื่อลูกค้าก่อนเสมอ (เข้ามาทาง Drop ไฟล์จะยังไม่มี) — ถามชื่อก่อน
                    if (t === 'form' && modal.mode === 'add' && !(modal.data.customer_name ?? '').trim() && addType) {
                      setCustStep({ type: addType, extra: {}, keepModal: true })
                      return
                    }
                    setModalTab(t); setPasteRows([]); setIncomeRows([]); setFileParseError('')
                  }}
                    style={{ flex: 1, padding: '10px 0', fontSize: 14, fontWeight: tabOn(t) ? 600 : 500, border: 'none', borderRadius: 999, background: tabOn(t) ? 'var(--brand)' : 'transparent', cursor: 'pointer', color: tabOn(t) ? '#FFF8F0' : 'var(--ink-2)', transition: 'all 0.15s', fontFamily: 'inherit', boxShadow: tabOn(t) ? '0 3px 10px rgba(158,106,73,0.25)' : 'none' }}>
                    {t === 'form' ? (kindLabel(formKind, tabOn(t) ? '#FFF8F0' : 'var(--brand)', 17) ?? 'กรอกฟอร์ม') : 'Drop ไฟล์'}
                  </button>
                ))}
              </div>
            )}

            <div style={{ padding: '24px 32px 32px' }}>

            {/* ---- File drop tab ---- */}
            {modal.mode === 'add' && modalTab === 'file' && incomeRows.length > 0 && (
              <div>
                {(() => {
                  const matchNew = incomeRows.filter(r => r.matchedId && !r.hasIncome).length
                  const matchOld = incomeRows.filter(r => r.matchedId && r.hasIncome).length
                  const noMatch = incomeRows.filter(r => !r.matchedId).length
                  return (
                    <p style={{ fontSize: 13, marginBottom: 10 }}>
                      <strong style={{ color: 'var(--blue)' }}>ตรวจพบไฟล์รายรับ (Income)</strong> — {incomeRows.length} ออเดอร์ · ลงยอดใหม่ <strong>{matchNew}</strong>{matchOld > 0 && <> · ทับยอดเดิม <strong style={{ color: '#C79A4B' }}>{matchOld}</strong></>}{noMatch > 0 && <> · ไม่พบในระบบ <strong style={{ color: 'var(--red)' }}>{noMatch}</strong></>}
                    </p>
                  )
                })()}
                <div style={{ border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden', marginBottom: 16, maxHeight: 300, overflowY: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                    <thead>
                      <tr style={{ background: 'var(--bg)', borderBottom: '1px solid var(--border)' }}>
                        {['สถานะ', 'เลขออเดอร์', 'ยอดโอนจริง', 'วันที่โอน'].map(h => (
                          <th key={h} style={{ padding: '8px 10px', textAlign: h === 'ยอดโอนจริง' ? 'right' : 'left', fontWeight: 500, color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {incomeRows.map((r, i) => (
                        <tr key={i} style={{ borderBottom: '1px solid var(--border)', opacity: r.matchedId ? 1 : 0.55 }}>
                          <td style={{ padding: '7px 10px', whiteSpace: 'nowrap' }}>
                            {!r.matchedId ? (
                              <span style={{ fontSize: 10, fontWeight: 600, color: '#C0563F', background: '#fee2e2', borderRadius: 4, padding: '2px 6px' }}>ไม่พบในระบบ</span>
                            ) : r.hasIncome ? (
                              <span style={{ fontSize: 10, fontWeight: 600, color: '#C79A4B', background: '#fef3c7', borderRadius: 4, padding: '2px 6px' }}>ทับยอดเดิม</span>
                            ) : (
                              <span style={{ fontSize: 10, fontWeight: 600, color: '#6F8F6A', background: '#dcfce7', borderRadius: 4, padding: '2px 6px' }}>ลงยอดใหม่</span>
                            )}
                          </td>
                          <td style={{ padding: '7px 10px', fontWeight: 600, color: 'var(--blue)' }}>{r.orderNumber}</td>
                          <td style={{ padding: '7px 10px', textAlign: 'right', fontWeight: 600 }}>{r.amount.toLocaleString('th-TH')} ฿</td>
                          <td style={{ padding: '7px 10px' }}>{r.payoutDate || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div style={{ display: 'flex', gap: 10 }}>
                  <button onClick={() => setIncomeRows([])}
                    style={{ flex: 1, padding: '10px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg)', cursor: 'pointer', fontSize: 14 }}>ยกเลิก</button>
                  <button onClick={saveIncomeRows} disabled={pasteSaving || incomeRows.every(r => !r.matchedId)}
                    style={{ flex: 2, padding: '10px', borderRadius: 10, border: 'none', background: 'var(--blue)', color: '#fff', cursor: 'pointer', fontSize: 14, fontWeight: 600, opacity: incomeRows.every(r => !r.matchedId) ? 0.5 : 1 }}>
                    {pasteSaving ? 'กำลังบันทึก…' : `บันทึกยอดโอนจริง ${incomeRows.filter(r => r.matchedId).length} ออเดอร์`}
                  </button>
                </div>
              </div>
            )}

            {/* งานนอก/งานติดตั้ง: แท็บ Drop ไฟล์ = PDF ใบเสนอราคา (อ่านแล้วกรอกฟอร์มให้ตรวจก่อนบันทึก) */}
            {modal.mode === 'add' && modalTab === 'file' && addType === 'outside' && (
              <div>
                <div
                  onDragOver={e => { e.preventDefault(); setQuoteDragOver(true) }}
                  onDragLeave={() => setQuoteDragOver(false)}
                  onDrop={e => {
                    e.preventDefault(); setQuoteDragOver(false)
                    const file = e.dataTransfer.files[0]
                    if (file) { handleQuotePdf(file); setModalTab('form') }
                  }}
                  style={{ border: `2px dashed ${quoteDragOver ? 'var(--brand)' : 'var(--border-2)'}`, borderRadius: 20, padding: '44px 24px', textAlign: 'center', background: quoteDragOver ? 'var(--cream)' : 'var(--cream-2)', transition: 'all 0.15s', marginBottom: 16 }}>
                  <span style={{ width: 56, height: 56, borderRadius: 18, background: 'var(--brand)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 14, boxShadow: '0 6px 16px rgba(158,106,73,0.25)' }}>
                    <svg width={28} height={28} viewBox="0 0 24 24" fill="none" stroke="#FFF8F0" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
                      <path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z" /><path d="M14 3v5h5" /><path d="M9 13h6M9 17h4" />
                    </svg>
                  </span>
                  <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--ink)', marginBottom: 6 }}>{orderParsing ? 'กำลังอ่านใบเสนอราคา… รอสักครู่' : 'วางไฟล์ใบเสนอราคาที่นี่'}</div>
                  <div style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 20 }}>รองรับ .pdf</div>
                  <label data-btn style={{ display: 'inline-block', padding: '10px 26px', borderRadius: 999, border: 'none', fontSize: 13, fontWeight: 600, cursor: 'pointer', background: 'var(--brand)', color: '#FFF8F0', boxShadow: '0 6px 16px rgba(158,106,73,0.25)' }}>
                    เลือกไฟล์
                    <input type="file" accept=".pdf" style={{ display: 'none' }} onChange={e => {
                      const file = e.target.files?.[0]
                      if (file) { handleQuotePdf(file); setModalTab('form') }
                      e.target.value = ''
                    }} />
                  </label>
                </div>
                {orderParseError && <div style={{ fontSize: 12, color: 'var(--red)', marginBottom: 10 }}>{orderParseError}</div>}
                <div style={{ fontSize: 12, color: 'var(--ink-3)', background: 'var(--cream-2)', border: '1px solid var(--border)', borderRadius: 14, padding: '12px 16px', lineHeight: 1.7 }}>
                  ระบบอ่านชื่อลูกค้า ที่อยู่ เบอร์ ยอดรวม และรายการทุกจุดติดตั้งมากรอกในแท็บ “กรอกฟอร์ม” ให้ตรวจก่อนกดบันทึก
                </div>
              </div>
            )}

            {modal.mode === 'add' && modalTab === 'file' && addType !== 'outside' && addType !== 'install' && incomeRows.length === 0 && (
              <div>
                <div
                  onDragOver={e => { e.preventDefault(); setFileDragOver(true) }}
                  onDragLeave={() => setFileDragOver(false)}
                  onDrop={e => {
                    e.preventDefault(); setFileDragOver(false)
                    const file = e.dataTransfer.files[0]
                    if (file) handleFile(file)
                  }}
                  style={{ border: `2px dashed ${fileDragOver ? 'var(--brand)' : 'var(--border-2)'}`, borderRadius: 20, padding: '44px 24px', textAlign: 'center', background: fileDragOver ? 'var(--cream)' : 'var(--cream-2)', transition: 'all 0.15s', marginBottom: 16 }}>
                  <span style={{ width: 56, height: 56, borderRadius: 18, background: 'var(--brand)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 14, boxShadow: '0 6px 16px rgba(158,106,73,0.25)' }}>
                    <svg width={28} height={28} viewBox="0 0 24 24" fill="none" stroke="#FFF8F0" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 16V7m0 0l-3.2 3.2M12 7l3.2 3.2" /><path d="M4 15v2.5A2.5 2.5 0 006.5 20h11a2.5 2.5 0 002.5-2.5V15" />
                    </svg>
                  </span>
                  <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--ink)', marginBottom: 6 }}>{fileReading ? 'กำลังอ่านไฟล์… รอสักครู่' : 'วางไฟล์ที่นี่'}</div>
                  <div style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 20 }}>รองรับ .xlsx, .csv, .txt</div>
                  {fileReading && <div style={{ maxWidth: 360, margin: '0 auto 16px', textAlign: 'left' }}><ReadingNotice text="กำลังอ่านไฟล์…" sub="ไฟล์ใหญ่อาจใช้เวลาสักครู่ อย่าเพิ่งปิดหน้าต่าง" /></div>}
                  <label data-btn style={{ display: 'inline-block', padding: '10px 26px', borderRadius: 999, border: 'none', fontSize: 13, fontWeight: 600, cursor: 'pointer', background: 'var(--brand)', color: '#FFF8F0', boxShadow: '0 6px 16px rgba(158,106,73,0.25)' }}>
                    เลือกไฟล์
                    <input type="file" accept=".xlsx,.xls,.xlsm,.csv,.txt,.tsv" style={{ display: 'none' }} onChange={e => {
                      const file = e.target.files?.[0]
                      if (file) handleFile(file)
                      e.target.value = ''
                    }} />
                  </label>
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-3)', background: 'var(--cream-2)', border: '1px solid var(--border)', borderRadius: 14, padding: '12px 16px', lineHeight: 1.7 }}>
                  <strong>ลำดับคอลัมน์ที่รองรับ:</strong> เลขออเดอร์ · ชื่อลูกค้า · วันชำระ · บริษัทขนส่ง · วันต้องส่ง · ราคา · สถานะ · Drop-off<br />
                  <strong>ไฟล์รายรับ Shopee (Income):</strong> วางไฟล์เดียวกันได้เลย ระบบแยกอัตโนมัติ → ลงยอดโอนจริงให้ออเดอร์ที่มีอยู่
                </div>
                {fileParseError && <div style={{ marginTop: 12, fontSize: 13, color: 'var(--red)' }}>{fileParseError}</div>}
              </div>
            )}

            {/* ---- Paste tab ---- */}
            {modal.mode === 'add' && modalTab === 'paste' && (
              <div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
                  {([
                    ['เลขออเดอร์ลูกค้า', pasteCol1, setPasteCol1],
                    ['สถานะการสั่งซื้อ', pasteCol7, setPasteCol7],
                    ['ชื่อลูกค้า', pasteCol2, setPasteCol2],
                    ['เวลาชำระสินค้า', pasteCol3, setPasteCol3],
                    ['ตัวเลือกการจัดส่ง', pasteCol4, setPasteCol4],
                    ['วันที่คาดว่าจะจัดส่ง', pasteCol5, setPasteCol5],
                    ['ราคาสุทธิ', pasteCol6, setPasteCol6],
                    ['Drop-off', pasteCol8, setPasteCol8],
                    ['เวลาส่งสินค้า', pasteCol9, setPasteCol9],
                  ] as [string, string, (v: string) => void][]).map(([label, val, setter]) => (
                    <div key={label}>
                      <label style={{ fontSize: 12, color: 'var(--ink)', fontWeight: 700, display: 'block', marginBottom: 5 }}>{label}</label>
                      <textarea value={val} onChange={e => { setter(e.target.value); setPasteRows([]) }} rows={8}
                        style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 6, padding: '8px 10px', fontSize: 12, outline: 'none', resize: 'vertical', boxSizing: 'border-box', fontFamily: 'monospace' }} />
                    </div>
                  ))}
                </div>

                <button onClick={parsePasteData}
                  style={{ width: '100%', padding: '10px', borderRadius: 8, border: 'none', background: 'var(--border)', cursor: 'pointer', fontSize: 13, fontWeight: 600, marginBottom: 16 }}>
                  ประมวลผล
                </button>

                {pasteRows.length > 0 && (
                  <div>
                    {(() => {
                      const saveCount = pasteRows.filter(isPasteRowSaveable).length
                      const dropoffCount = pasteRows.filter(r => r.isDuplicate && r.isDropoff && !rows.find(row => row.order_number?.trim() === r.orderNumber)?.is_dropoff).length
                      const shippedCount = pasteRows.filter(r => r.isDuplicate && isDeliveredStatus(r.orderStatus) && rows.find(row => row.order_number?.trim() === r.orderNumber)?.order_status !== 'จัดส่งแล้ว' && rows.some(row => row.order_number?.trim() === r.orderNumber)).length
                      const cancelCount = pasteRows.filter(r => r.orderStatus.includes('ยกเลิก') && r.isDuplicate && (() => { const ex = rows.find(row => row.order_number?.trim() === r.orderNumber); return ex && ex.order_status !== 'ยกเลิก' })()).length
                      const skipCount = pasteRows.length - saveCount - dropoffCount - shippedCount - cancelCount
                      return (
                        <p style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 8 }}>
                          พบ {pasteRows.length} ออเดอร์ — บันทึกใหม่ <strong style={{ color: 'var(--ink)' }}>{saveCount}</strong>{shippedCount > 0 && <> · จัดส่งแล้ว <strong style={{ color: '#6F8F6A' }}>{shippedCount}</strong></>}{cancelCount > 0 && <> · ย้ายไปหมวดยกเลิก <strong style={{ color: 'var(--red)' }}>{cancelCount}</strong></>}{dropoffCount > 0 && <> · อัพเดท Drop-off <strong style={{ color: '#7B7FA3' }}>{dropoffCount}</strong></>}{skipCount > 0 && <> · ข้าม <strong style={{ color: 'var(--red)' }}>{skipCount}</strong></>} รายการ
                        </p>
                      )
                    })()}
                    <div style={{ border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden', marginBottom: 16, maxHeight: 260, overflowY: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                        <thead>
                          <tr style={{ background: 'var(--bg)', borderBottom: '1px solid var(--border)' }}>
                            {['สถานะ', 'วันชำระ', 'วันต้องส่ง', 'เลขออเดอร์', 'ราคาสุทธิ', 'ชื่อลูกค้า', 'การจัดส่ง'].map(h => (
                              <th key={h} style={{ padding: '10px 12px', textAlign: 'left', fontWeight: 600, color: '#8A6142', whiteSpace: 'nowrap' }}>{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {pasteRows.map((r, i) => {
                            const isCancelled = r.orderStatus.includes('ยกเลิก')
                            const saveable = isPasteRowSaveable(r)
                            const existingRow = rows.find(row => row.order_number?.trim() === r.orderNumber)
                            const isDropoffUpdate = r.isDuplicate && r.isDropoff && existingRow && !existingRow.is_dropoff
                            const isCancelDelete = isCancelled && r.isDuplicate && !!existingRow && existingRow.order_status !== 'ยกเลิก'
                            // ติ๊กจัดส่งไปแล้ว → ข้าม ไม่อัพเดทซ้ำ
                            const isShippedRow = isDeliveredStatus(r.orderStatus) && (!r.isDuplicate || (existingRow && existingRow.order_status !== 'จัดส่งแล้ว'))
                            return (
                              <tr key={i} style={{ borderBottom: '1px solid var(--border)', opacity: (saveable || isDropoffUpdate || isShippedRow || isCancelDelete) ? 1 : 0.55 }}>
                                <td style={{ padding: '7px 10px', whiteSpace: 'nowrap' }}>
                                  {isShippedRow ? (
                                    <span style={{ fontSize: 10, fontWeight: 600, color: '#6F8F6A', background: '#dcfce7', borderRadius: 4, padding: '2px 6px' }}>จัดส่งแล้ว{r.shippedDate ? ` · ${r.shippedDate}` : ''}</span>
                                  ) : isCancelDelete ? (
                                    <span style={{ fontSize: 10, fontWeight: 600, color: '#C0563F', background: '#fee2e2', borderRadius: 4, padding: '2px 6px' }}>ย้ายไปหมวดยกเลิก</span>
                                  ) : isDropoffUpdate ? (
                                    <span style={{ fontSize: 10, fontWeight: 600, color: '#7B7FA3', background: '#ede9fe', borderRadius: 4, padding: '2px 6px' }}>อัพเดท Drop-off</span>
                                  ) : r.isDuplicate ? (
                                    <span style={{ fontSize: 10, fontWeight: 600, color: '#C79A4B', background: '#fef3c7', borderRadius: 4, padding: '2px 6px' }}>มีออเดอร์นี้แล้ว</span>
                                  ) : isCancelled ? (
                                    <span style={{ fontSize: 10, fontWeight: 600, color: '#C0563F', background: '#fee2e2', borderRadius: 4, padding: '2px 6px' }}>ยกเลิก</span>
                                  ) : r.orderStatus ? (
                                    <span style={{ fontSize: 10, fontWeight: 600, color: '#6F8F6A', background: '#dcfce7', borderRadius: 4, padding: '2px 6px' }}>{r.orderStatus}</span>
                                  ) : <span style={{ color: 'var(--ink-4)' }}>—</span>}
                                </td>
                                <td style={{ padding: '7px 10px', color: (!r.paymentDate || r.paymentDate === '-') ? '#C79A4B' : undefined, fontWeight: (!r.paymentDate || r.paymentDate === '-') ? 500 : undefined }}>
                                  {(!r.paymentDate || r.paymentDate === '-') ? 'ยังไม่ชำระ' : r.paymentDate}
                                </td>
                                <td style={{ padding: '7px 10px' }}>{r.deadline || '-'}</td>
                                <td style={{ padding: '7px 10px', fontWeight: 600, color: 'var(--blue)' }}>{r.orderNumber}</td>
                                <td style={{ padding: '7px 10px', fontWeight: 600 }}>{r.price.toLocaleString()} บาท</td>
                                <td style={{ padding: '7px 10px' }}>{r.customerName || '-'}</td>
                                <td style={{ padding: '7px 10px', color: 'var(--ink-3)', fontSize: 11 }}>{r.courier || '-'}</td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                    <div style={{ display: 'flex', gap: 10 }}>
                      <button onClick={() => setModal(null)}
                        style={{ flex: 1, padding: '10px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg)', cursor: 'pointer', fontSize: 14 }}>ยกเลิก</button>
                      <button onClick={savePasteRows} disabled={pasteSaving}
                        style={{ flex: 2, padding: '10px', borderRadius: 10, border: 'none', background: 'var(--blue)', color: '#fff', cursor: 'pointer', fontSize: 14, fontWeight: 600 }}>
                        {pasteSaving ? 'กำลังบันทึก…' : (() => {
                          const n = pasteRows.filter(isPasteRowSaveable).length
                          const d = pasteRows.filter(r => r.isDuplicate && r.isDropoff && !rows.find(row => row.order_number?.trim() === r.orderNumber)?.is_dropoff).length
                          const s = pasteRows.filter(r => r.isDuplicate && isDeliveredStatus(r.orderStatus) && rows.find(row => row.order_number?.trim() === r.orderNumber)?.order_status !== 'จัดส่งแล้ว' && rows.some(row => row.order_number?.trim() === r.orderNumber)).length
                          const c = pasteRows.filter(r => r.orderStatus.includes('ยกเลิก') && r.isDuplicate && (() => { const ex = rows.find(row => row.order_number?.trim() === r.orderNumber); return ex && ex.order_status !== 'ยกเลิก' })()).length
                          const parts: string[] = []
                          if (n > 0) parts.push(`บันทึก ${n} ใหม่`)
                          if (s > 0) parts.push(`จัดส่งแล้ว ${s}`)
                          if (c > 0) parts.push(`ยกเลิก ${c}`)
                          if (d > 0) parts.push(`Drop-off ${d}`)
                          return parts.length ? parts.join(' · ') : 'บันทึก 0 รายการ'
                        })()}
                      </button>
                    </div>
                  </div>
                )}

                {pasteRows.length === 0 && (
                  <button onClick={() => setModal(null)}
                    style={{ width: '100%', padding: '10px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg)', cursor: 'pointer', fontSize: 14 }}>ยกเลิก</button>
                )}
              </div>
            )}

            {/* ---- Form tab ---- */}
            {(modal.mode === 'edit' || modalTab === 'form' || addType === 'install') && (
            <div>
            {/* ดรอป PDF ใบเสนอราคาแล้วสลับมาแท็บฟอร์มทันที — บอกว่ากำลังอ่าน ไม่งั้นฟอร์มว่างเหมือนไม่มีอะไรเกิดขึ้น */}
            {orderParsing && <ReadingNotice text="กำลังอ่านข้อมูล…" sub="ใช้เวลาประมาณ 10-40 วินาที" />}
            {(modal.mode === 'add' ? addType === 'install' : !!modal.data.is_installation) && (() => {
              const ap = modal.data.appointment_id ? apById.get(String(modal.data.appointment_id)) : undefined
              return (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
                  {/* ที่มา: นัดหมาย AP — หน้าตาเดียวกับหมวดอื่นในฟอร์ม · ช่อง QT / PDF ย้ายไปอยู่หมวดรายการสินค้า (user 10ธ.ค.69) */}
                  {formHead('นัดหมาย')}
                  {apFld('มาจากนัดหมาย',
                    <div style={{ ...apInpStyle, display: 'flex', alignItems: 'center', gap: 8, background: 'var(--cream-2)', border: '1px solid var(--border-2)', borderRadius: 12, padding: '9px 12px' }}>
                      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: ap || modal.data.appointment_id ? 'var(--ink)' : 'var(--ink-4)' }}>
                        <b>{ap ? formatSerial('appointment', serialNum(ap.serial_no)) : modal.data.appointment_id ? '(AP)' : '— ยังไม่ได้เลือก —'}</b>
                        {ap && <span style={{ color: 'var(--ink-3)' }}> · {ap.customer_name || '-'} · {ap.work_type}</span>}
                      </span>
                      <button type="button" onClick={() => { setApQuery(''); setApPick(true) }}
                        style={{ border: 'none', background: 'transparent', color: 'var(--brand)', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', padding: 0, whiteSpace: 'nowrap' }}>{modal.data.appointment_id ? 'เปลี่ยน' : 'เลือก'}</button>
                    </div>)}
                </div>
              )
            })()}
            {(() => {
              const ft = modal.mode === 'add' ? addType
                : modal.data.is_installation ? 'install'
                : OUTSIDE_PLATFORMS.includes(modal.data.platform ?? '') ? 'outside' : 'platform'
              const isOutside = ft === 'outside' || ft === 'install' || ft === 'claim'
              const isInstall = ft === 'install'
              // งานติดตั้ง IN: จัดช่องเป็นหมวดตามลำดับที่กรอกจริง แบบเดียวกับฟอร์มนัดหมาย (user 10ธ.ค.69)
              if (isInstall) return (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
              {modal.data.appointment_id ? (() => {
                // IN จากนัดหมาย: ลูกค้า/ที่อยู่ ใช้ของ AP อย่างเดียว (แก้ที่ AP แล้ว IN อัปเดตตาม) — user 11ธ.ค.69
                const ap = apById.get(String(modal.data.appointment_id))
                const line = (k: string, v: string | null | undefined) => <div style={{ display: 'flex', gap: 10, fontSize: 13, padding: '3px 0' }}><span style={{ width: 84, flexShrink: 0, color: 'var(--ink-3)' }}>{k}</span><span style={{ flex: 1, minWidth: 0, wordBreak: 'break-word' }}>{v || '—'}</span></div>
                return (<>
                  {formHead('ลูกค้า / สถานที่ (จากนัดหมาย)')}
                  <div style={{ gridColumn: '1 / -1', background: 'var(--cream-2)', border: '1px solid var(--border)', borderRadius: 12, padding: '10px 14px', marginBottom: 14 }}>
                    {line('ลูกค้า', ap?.customer_name ?? modal.data.customer_name)}
                    {line('เบอร์โทร', ap?.phone ?? modal.data.phone)}
                    {line('แพลตฟอร์ม', ap?.platform ?? modal.data.platform)}
                    {line('จังหวัด', ap?.province ?? modal.data.province)}
                    {line('ที่อยู่', ap?.address ?? modal.data.address)}
                    {line('Maps', ap?.location_link ?? modal.data.location_link)}
                  </div>
                </>)
              })() : (<>
              {formHead('ลูกค้า')}
              {apInp('ชื่อลูกค้าซื้อ', 'customer_name')}
              {apInp('เบอร์โทร', 'phone')}
              {apSel('จากแพลตฟอร์ม', 'platform', OUTSIDE_PLATFORMS)}
              <div />
              {formHead('สถานที่')}
              {apInp('จังหวัด', 'province')}
              {apInp('ลิงก์โลเคชั่น', 'location_link')}
              {apInp('ที่อยู่หน้างาน', 'address', 'text', true)}
              </>)}
              {formHead('กำหนดงาน (เว้นไว้ได้)')}
              {apInp('วันที่สร้าง', 'entry_date', 'date')}
              {apInp(modal.data.appointment_id ? 'วันที่ต้องเสร็จ' : 'กำหนดติดตั้ง', 'deadline', 'date', false, true)}
              {!modal.data.appointment_id && apSel('เวลานัด', 'install_time', TIMES)}
              {apSel('ช่างที่รับผิดชอบ', 'technician', TECHS, true)}
              {apSel('แอดมิน', 'admin_name', ADMINS, true)}
              {apFld('สั่งนอก (แก้ที่รายการสินค้า)',
                <div style={{ fontSize: 13, color: (itemsOutsourceText(modalItems) || modal.data.outsource) ? 'var(--ink)' : 'var(--ink-4)', padding: '7px 0' }}>
                  {itemsOutsourceText(modalItems) || modal.data.outsource || '—'}
                </div>)}
            </div>
              )
              // งานแพลตฟอร์ม / งานนอก: จัดหมวดตามลำดับที่กรอกจริง แบบเดียวกับงานติดตั้ง (user 11ธ.ค.69)
              if (ft === 'platform' || ft === 'outside') {
                const plat = ft === 'platform'
                return (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
              {formHead('ลูกค้า')}
              {apInp('ชื่อลูกค้าซื้อ', 'customer_name')}
              {apSel('จากแพลตฟอร์ม', 'platform', plat ? PLATFORMS : OUTSIDE_PLATFORMS)}
              {plat && apInp('เลขคำสั่งซื้อ', 'order_number')}
              {!plat && apInp('เบอร์โทร', 'phone')}
              {!plat && <div />}
              {formHead('จัดส่ง')}
              {apSel('บริษัทจัดส่ง', 'courier', COURIERS, !plat)}
              {plat ? apFld('วันและเวลาที่ต้องส่ง',
                <div style={{ ...apInpStyle, background: 'var(--bg)', color: '#9A7BA0', fontWeight: 600 }}>
                  {modal.data.shipping_datetime || calcShipping(modal.data.deadline ?? '', modal.data.courier ?? '') || '— เลือกกำหนดส่ง + บริษัท'}
                </div>) : <div />}
              {/* ‼️ ชื่อช่องต้องตรงกับคอลัมน์ในตาราง: งานนอก = ที่อยู่ · งานแพลตฟอร์ม = ที่อยู่จัดส่งแยก */}
              {apInp(plat ? 'ที่อยู่จัดส่งแยก (ถ้ามี)' : 'ที่อยู่', 'address', 'text', true, plat)}
              {formHead('กำหนดงาน')}
              {apInp('วันที่สร้าง', 'entry_date', 'date')}
              {apInp('กำหนดส่งงาน', 'deadline', 'date')}
              {/* แอดมิน: เลือกเองได้ + ระบบทับให้เองเมื่อแอดมินหลักแก้เนื้อออเดอร์ */}
              {apSel('แอดมิน', 'admin_name', ADMINS, true)}
              {apSel('ช่างที่รับผิดชอบ', 'technician', TECHS, true)}
              {apFld('สั่งนอก (แก้ที่รายการสินค้า)',
                <div style={{ fontSize: 13, color: (itemsOutsourceText(modalItems) || modal.data.outsource) ? 'var(--ink)' : 'var(--ink-4)', padding: '7px 0' }}>
                  {itemsOutsourceText(modalItems) || modal.data.outsource || '—'}
                </div>)}
            </div>
                )
              }
              return (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
              {inp('ชื่อลูกค้าซื้อ', 'customer_name')}
              {sel('จากแพลตฟอร์ม', 'platform', isOutside ? OUTSIDE_PLATFORMS : PLATFORMS)}
              {!isOutside && inp('เลขคำสั่งซื้อ', 'order_number')}
              {inp('วันที่สร้าง', 'entry_date', 'date')}
              {inp(isInstall ? (modal.data.appointment_id ? 'วันที่ต้องเสร็จ' : 'กำหนดติดตั้ง') : 'กำหนดส่งงาน', 'deadline', 'date')}
              {isInstall && !modal.data.appointment_id && sel('เวลานัด', 'install_time', TIMES)}
              {isInstall && inp('จังหวัด', 'province')}
              {inp('เบอร์โทร', 'phone')}
              {isInstall && inp('ลิงก์โลเคชั่น', 'location_link')}
              {/* ที่อยู่ — เต็มบรรทัด (ยาวกว่าช่องอื่น) กรอกเองหรือให้ปุ่มแปลงข้อความเติมให้
                  ‼️ ชื่อช่องต้องตรงกับชื่อคอลัมน์ในตารางของแต่ละแท็บ (ดู COLUMN_DEFS):
                     งานติดตั้ง = ที่อยู่หน้างาน · งานนอก/เคลม = ที่อยู่ · งานแพลตฟอร์ม = ที่อยู่จัดส่งแยก */}
              <div style={{ gridColumn: '1 / -1' }}>
                {inp(isInstall ? 'ที่อยู่หน้างาน' : isOutside ? 'ที่อยู่' : 'ที่อยู่จัดส่งแยก', 'address')}
              </div>
              {!isInstall && !isOutside && (
                <div style={{ marginBottom: 14 }}>
                  <label style={{ fontSize: 12, color: 'var(--ink)', fontWeight: 700, display: 'block', marginBottom: 5 }}>วันและเวลาที่ต้องส่ง</label>
                  <div style={{ border: '1px solid var(--border)', borderRadius: 6, padding: '8px 12px', fontSize: 13, background: 'var(--bg)', color: '#9A7BA0', fontWeight: 600 }}>
                    {modal.data.shipping_datetime || calcShipping(modal.data.deadline ?? '', modal.data.courier ?? '') || '— เลือกกำหนดส่ง + บริษัท'}
                  </div>
                </div>
              )}
              {/* แอดมิน: เลือกเองได้ + ระบบทับให้เองเมื่อแอดมินหลักแก้เนื้อออเดอร์ */}
              {sel('แอดมิน', 'admin_name', ADMINS)}
              {sel('ช่างที่รับผิดชอบ', 'technician', TECHS)}
              {!isInstall && sel('บริษัทจัดส่ง', 'courier', COURIERS)}
              {/* สั่งนอก: แก้ที่ช่อง "สั่งนอก" ของรายการสินค้าเท่านั้น — ตรงนี้แสดงอย่างเดียว */}
              <div style={{ marginBottom: 14 }}>
                <label style={{ fontSize: 12, color: 'var(--ink)', fontWeight: 700, display: 'block', marginBottom: 5 }}>สั่งนอก <span style={{ fontWeight: 400, color: 'var(--ink-4)' }}>(แก้ที่รายการสินค้า)</span></label>
                <div style={{ fontSize: 13, color: (itemsOutsourceText(modalItems) || modal.data.outsource) ? 'var(--ink)' : 'var(--ink-4)', padding: '9px 0' }}>
                  {itemsOutsourceText(modalItems) || modal.data.outsource || '—'}
                </div>
              </div>
            </div>
              )
            })()}

            {/* ---- Items ---- */}
            <div style={{ marginBottom: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                {secForm ? formHead('รายการสินค้า', true) : <label style={{ fontSize: 12, color: 'var(--ink)', fontWeight: 700 }}>รายการสินค้า</label>}
                <button type="button" onClick={() => setModalItems(prev => [...prev, emptyItem()])}
                  style={{ fontSize: 12, padding: '5px 14px', border: '1px solid var(--border-2)', borderRadius: 999, color: 'var(--brand)', background: 'var(--cream-2)', cursor: 'pointer', fontWeight: 600, fontFamily: 'inherit' }}>
                  + เพิ่มรายการ
                </button>
              </div>
              {/* งานติดตั้ง: ดึงรายการจากใบเสนอราคา — ใส่เลข QT ให้บอทดึงจาก FlowAccount หรือโยน/เลือกไฟล์ PDF (ทั้งแถวลากไฟล์มาวางได้) user 10ธ.ค.69 */}
              {(isInstallForm || formKind === 'outside') && (
                <div
                  onDragOver={e => { e.preventDefault(); setQuoteDragOver(true) }}
                  onDragLeave={() => setQuoteDragOver(false)}
                  onDrop={e => { e.preventDefault(); setQuoteDragOver(false); const f = e.dataTransfer.files[0]; if (f && !qtBusy && !orderParsing) { setQtMsg(''); handleQuotePdf(f) } }}
                  style={{ border: `1.5px dashed ${quoteDragOver ? 'var(--brand)' : 'var(--border-2)'}`, borderRadius: 12, padding: '10px 12px', marginBottom: 10, background: quoteDragOver ? 'var(--cream)' : 'transparent' }}>
                  <div style={{ fontSize: 11, color: 'var(--ink-3)', marginBottom: 6 }}>ดึงรายการจากใบเสนอราคา — ใส่เลข QT หรือลากไฟล์ PDF มาวางในกรอบนี้</div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <input value={String(modal.data.quotation_no ?? '')} onChange={e => set('quotation_no', e.target.value)} disabled={qtBusy || orderParsing}
                      placeholder="เลข QT เช่น QT2026120019" style={{ ...apInpStyle, flex: 1, minWidth: 0 }}
                      data-missing={String(modal.data.quotation_no ?? '').trim() ? undefined : ''}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); fetchQuotation() } }} />
                    <button type="button" onClick={fetchQuotation} disabled={qtBusy || orderParsing || !String(modal.data.quotation_no ?? '').trim()}
                      style={{ alignSelf: 'stretch', border: 'none', borderRadius: 12, padding: '0 14px', fontSize: 12.5, fontWeight: 600, fontFamily: 'inherit', whiteSpace: 'nowrap',
                        background: qtBusy || !String(modal.data.quotation_no ?? '').trim() ? 'var(--cream)' : 'var(--brand)',
                        color: qtBusy || !String(modal.data.quotation_no ?? '').trim() ? 'var(--ink-3)' : '#FFF8F0', cursor: qtBusy ? 'default' : 'pointer' }}>
                      {qtBusy ? 'กำลังดึง…' : 'ดึงรายการ'}
                    </button>
                    <span style={{ fontSize: 12, color: 'var(--ink-4)' }}>หรือ</span>
                    <label data-btn="" style={{ alignSelf: 'stretch', display: 'inline-flex', alignItems: 'center', border: '1px solid var(--border-2)', borderRadius: 12, padding: '0 14px', fontSize: 12.5, fontWeight: 600,
                      color: 'var(--brand)', background: 'var(--cream-2)', cursor: qtBusy || orderParsing ? 'default' : 'pointer', whiteSpace: 'nowrap' }}>
                      {orderParsing ? 'กำลังอ่านไฟล์…' : 'อัปโหลด PDF'}
                      <input type="file" accept=".pdf" disabled={qtBusy || orderParsing} style={{ display: 'none' }}
                        onChange={e => { const f = e.target.files?.[0]; if (f) { setQtMsg(''); handleQuotePdf(f) }; e.target.value = '' }} />
                    </label>
                  </div>
                  {orderParseError && <div style={{ fontSize: 12, marginTop: 6, color: 'var(--red)' }}>{orderParseError}</div>}
                  {qtBusy && <div style={{ marginTop: 8 }}><ReadingNotice text="บอทกำลังดึงใบเสนอราคา…" sub="ห้ามบันทึกจนกว่าจะดึงเสร็จ" /></div>}
                  {qtMsg && !qtBusy && <div style={{ fontSize: 12, marginTop: 6, color: /ไม่สำเร็จ|ต้องเป็น/.test(qtMsg) ? 'var(--red)' : '#6F8F6A' }}>{qtMsg}</div>}
                </div>
              )}
              <textarea
                value={itemsPasteText}
                onChange={e => { setItemsPasteText(e.target.value); setFormParseError('') }}
                rows={6}
                placeholder={"วางข้อความรายการสินค้า — กด ✦ แปลงรายการ ให้ AI แปลงให้อัตโนมัติ"}
                data-missing={secForm && !itemsPasteText.trim() ? '' : undefined}
                style={{ width: '100%', border: '1px dashed var(--border-2)', borderRadius: 12, padding: '10px 12px', fontSize: 12, outline: 'none', resize: 'none', boxSizing: 'border-box', fontFamily: 'monospace', background: 'var(--cream-2)', color: 'var(--ink)', marginBottom: 6 }}
              />
              {formParseError && (
                <div style={{ fontSize: 12, color: 'var(--red)', marginBottom: 6 }}>{formParseError}</div>
              )}
              <button
                type="button"
                onClick={handleFormParseItems}
                disabled={!itemsPasteText.trim() || formParseLoading}
                style={{ marginBottom: 8, padding: '7px 18px', borderRadius: 999, border: 'none', background: formParseLoading || !itemsPasteText.trim() ? 'var(--border)' : 'var(--brand)', color: formParseLoading || !itemsPasteText.trim() ? 'var(--ink-3)' : '#FFF8F0', fontSize: 12, fontWeight: 600, cursor: formParseLoading || !itemsPasteText.trim() ? 'default' : 'pointer', fontFamily: 'inherit', boxShadow: formParseLoading || !itemsPasteText.trim() ? 'none' : '0 5px 14px rgba(158,106,73,0.25)' }}>
                {formParseLoading ? 'กำลังแปลง…' : '✦ แปลงรายการ'}
              </button>
              {formParseLoading && <ReadingNotice text="กำลังแปลงรายการ…" sub="ใช้เวลาประมาณ 10-40 วินาที" />}
              {modalItems.length === 0 && !itemsPasteText && (
                <div style={{ border: '1px dashed var(--border-2)', borderRadius: 14, padding: '14px', textAlign: 'center', color: 'var(--ink-4)', fontSize: 12 }}>
                  ยังไม่มีรายการ
                </div>
              )}
              {modalItems.map((item, idx) => {
                // โชว์เฉพาะช่องที่เกี่ยวกับสินค้าชนิดนี้ + ช่องที่มีข้อมูลอยู่ (กด "ทุกช่อง" ถ้าต้องกรอกช่องอื่น)
                const shown = shownFields(item)
                if (modal?.data?.is_installation) ITEM_INSTALL_FIELDS.forEach(k => shown.add(k))   // งานติดตั้ง: ช่องห้องขึ้นไว้เสมอ
                const fields = (formShowAll.includes(idx) ? ITEM_FIELDS : ITEM_FIELDS.filter(([, key]) => shown.has(key as string))).filter(([, key]) => !railNoField(item, key as string))
                const hidden = ITEM_FIELDS.length - fields.length
                return (
                <div key={idx} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '10px 12px', marginBottom: 8, background: 'var(--bg)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <span style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 500 }}>รายการที่ {idx + 1}</span>
                    <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                      <button type="button" onClick={() => setFormShowAll(prev => prev.includes(idx) ? prev.filter(i => i !== idx) : [...prev, idx])}
                        style={{ border: 'none', background: 'transparent', color: 'var(--ink-3)', cursor: 'pointer', fontSize: 11, padding: 0 }}>
                        {hidden > 0 ? `ทุกช่อง (+${hidden})` : 'โชว์เฉพาะช่องที่ใช้'}
                      </button>
                      <button type="button" onClick={() => setModalItems(prev => prev.filter((_, i) => i !== idx))}
                        style={{ border: 'none', background: 'transparent', color: 'var(--red)', cursor: 'pointer', fontSize: 12, padding: 0 }}>ลบ</button>
                    </div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: '6px 8px' }}>
                    {fields.map(([lbl, key, type]) => (
                      <div key={key} style={key === 'type' ? { gridColumn: 'span 2' } : undefined}>
                        <label style={{ fontSize: 11, color: 'var(--ink-4)', display: 'block', marginBottom: 2 }}>{lbl}</label>
                        {ITEM_FIELD_OPTIONS[key] ? (
                          <ThemedSelect value={String(item[key] ?? ITEM_FIELD_OPTIONS[key][0])} options={ITEM_FIELD_OPTIONS[key]}
                            onChange={v => setModalItems(prev => prev.map((it, i) => i === idx ? fillFabricOnEdit(it, key as string, v) : it))}
                            style={{ width: '100%' }} />
                        ) : (
                        <SuggestInput type={type} missing={itemFieldMissing(item, key as string)} step={type === 'number' ? (key === 'floors' ? '1' : '0.01') : undefined}
                          value={item[key] == null ? '' : String(item[key])} suggestions={itemSuggest[key as string]}
                          onChange={v => {
                            const val = itemInputValue(key, v)
                            // แก้รหัสสี/ชื่อสี → เติมอีกช่อง + ชนิดผ้าให้เอง (lib/fabrics.ts)
                            setModalItems(prev => prev.map((it, i) => i === idx ? fillFabricOnEdit(it, key as string, val) : it))
                          }}
                          style={{ width: '100%' }} />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
                )
              })}
              {/* + ค่าส่ง (งานนอก) / + ค่าติดตั้ง (งานติดตั้ง) ต่อท้ายรายการ — เก็บแยกคอลัมน์ ไม่ใส่ใน items (ใบงานช่าง/สต็อก/แพ็คไม่เห็น)
                  รวมอยู่ในยอดทั้งหมดแล้ว · รายการมีราคาครบ → บอกยอดรวมที่ควรเป็น + ปุ่มใช้ยอดนี้ */}
              {(() => {
                const ft = modal.mode === 'add' ? addType
                  : modal.data.is_installation ? 'install'
                  : OUTSIDE_PLATFORMS.includes(modal.data.platform ?? '') && !isClaimRow(modal.data.platform) ? 'outside' : null
                if (ft !== 'outside' && ft !== 'install') return null
                const k = ft === 'install' ? 'install_fee' : 'ship_fee'
                const label = ft === 'install' ? 'ค่าติดตั้ง' : 'ค่าส่ง'
                const feeRaw = modal.data[k]
                const fee = feeRaw != null && String(feeRaw) !== '' ? Number(feeRaw) : 0
                const discRaw = modal.data.discount
                const disc = discRaw != null && String(discRaw) !== '' ? Number(discRaw) : 0
                const priced = modalItems.length > 0 && modalItems.every(it => it.price != null && !isNaN(Number(it.price)))
                const goods = priced ? modalItems.reduce((t, it) => t + Number(it.price), 0) : null
                const sum = goods != null ? Math.round((goods + fee - disc) * 100) / 100 : null
                const cur = modal.data.price != null && String(modal.data.price) !== '' ? Number(modal.data.price) : null
                const numInp = { width: 110, border: '1px solid var(--border)', borderRadius: 6, padding: '6px 10px', fontSize: 13, outline: 'none', boxSizing: 'border-box' as const, textAlign: 'right' as const }
                return (
                  <div style={{ border: '1px dashed var(--border-2)', borderRadius: 8, padding: '8px 12px', background: 'var(--cream-2)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink)', whiteSpace: 'nowrap', width: 78 }}>+ {label}</span>
                      <input type="number" step="0.01" value={feeRaw ?? ''} onChange={e => set(k, e.target.value)} placeholder="0" style={numInp} />
                      <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>บาท</span>
                      <span style={{ fontSize: 11, color: 'var(--ink-4)', marginLeft: 'auto' }}>รวมอยู่ในยอดทั้งหมด</span>
                    </div>
                    {/* ส่วนลด — ยอดทั้งหมดต่ำกว่ารายการเพราะลดให้ลูกค้า จดไว้ตรงนี้ (Donna Shift หักก่อนเทียบยอด) */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6 }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink)', whiteSpace: 'nowrap', width: 78 }}>− ส่วนลด</span>
                      <input type="number" step="0.01" min="0" value={discRaw ?? ''} onChange={e => set('discount', e.target.value)} placeholder="0" style={numInp} />
                      <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>บาท</span>
                      {goods != null && goods > 0 && disc > 0 && (
                        <span style={{ fontSize: 11, color: 'var(--ink-4)' }}>({(Math.round(disc / (goods + fee) * 1000) / 10).toLocaleString('th-TH')}%)</span>
                      )}
                      {goods != null && cur != null && !disc && cur < goods + fee && (
                        <button type="button" onClick={() => set('discount', String(Math.round((goods + fee - cur) * 100) / 100))}
                          style={{ marginLeft: 'auto', border: 'none', background: 'transparent', color: 'var(--blue)', cursor: 'pointer', fontSize: 12, padding: 0, fontWeight: 600 }}>
                          ยอดทั้งหมดต่ำกว่ารายการ {(goods + fee - cur).toLocaleString('th-TH')} — ใส่เป็นส่วนลด
                        </button>
                      )}
                    </div>
                    {sum != null && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, fontSize: 12, color: 'var(--ink-3)' }}>
                        <span>รายการ {goods!.toLocaleString('th-TH')}{fee ? ` + ${label} ${fee.toLocaleString('th-TH')}` : ''}{disc ? ` − ส่วนลด ${disc.toLocaleString('th-TH')}` : ''} = <b style={{ color: 'var(--ink)' }}>{sum.toLocaleString('th-TH')}</b> บาท</span>
                        {cur !== sum && (
                          <button type="button" onClick={() => set('price', String(sum))}
                            style={{ border: 'none', background: 'transparent', color: 'var(--blue)', cursor: 'pointer', fontSize: 12, padding: 0, fontWeight: 600 }}>ใช้เป็นยอดทั้งหมด</button>
                        )}
                      </div>
                    )}
                  </div>
                )
              })()}
            </div>

            {(() => {
              const ft = modal.mode === 'add' ? addType
                : modal.data.is_installation ? 'install'
                : OUTSIDE_PLATFORMS.includes(modal.data.platform ?? '') ? 'outside' : 'platform'
              const isOutside = ft === 'outside' || ft === 'install' || ft === 'claim'
              if (isInstallForm) {
                const dep = modal.data.payment_status === 'มัดจำ' || modal.data.payment_status === 'มัดจำ50%'
                return (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
                  {formHead('ยอดเงิน')}
                  {apInp('ยอดทั้งหมด (บาท)', 'price', 'number')}
                  {apSel('ชำระ', 'payment_status', PAYMENT_STATUSES, true, '')}
                  {dep && apFld('ชำระแล้ว (บาท)',
                    <input type="number" step="0.01" style={apInpStyle}
                      value={modal.data.paid_amount ?? (modal.data.payment_status === 'มัดจำ50%' && modal.data.price ? Number(modal.data.price) / 2 : '')}
                      onChange={e => set('paid_amount', e.target.value)} />)}
                </div>)
              }
              return isOutside ? (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
                  {secForm && formHead('ยอดเงิน')}
                  <div style={{ marginBottom: 14 }}>
                    <label style={secLbl}>ยอดทั้งหมด (บาท)</label>
                    <input type="number" step="0.01" value={modal.data.price ?? ''} onChange={e => set('price', e.target.value)}
                      data-missing={String(modal.data.price ?? '').trim() ? undefined : ''}
                      style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 6, padding: '8px 12px', fontSize: 13, outline: 'none', boxSizing: 'border-box' }} />
                  </div>
                  <div style={{ marginBottom: 14 }}>
                    <label style={secLbl}>ชำระ</label>
                    <CreamSelect value={modal.data.payment_status || 'ยังไม่ชำระ'} onChange={v => set('payment_status', v)}
                      options={PAYMENT_STATUSES.map(st => ({ value: st, label: st, color: PAYMENT_STATUS_COLOR[st] }))}
                      style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, background: 'var(--cream-2)',
                        border: '1px solid var(--border-2)', borderRadius: 12, padding: '9px 12px', fontSize: 13, fontWeight: 600,
                        cursor: 'pointer', fontFamily: 'inherit', boxSizing: 'border-box', textAlign: 'left',
                        color: PAYMENT_STATUS_COLOR[modal.data.payment_status ?? ''] ?? '#C79A4B' }}
                      renderValue={o => (<>
                        <span className="cs-value" style={{ flex: 1, color: 'inherit' }}>{o?.label ?? 'ยังไม่ชำระ'}</span>
                        <svg className="cs-chev" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--brand)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
                      </>)} />
                  </div>
                  {(modal.data.payment_status === 'มัดจำ' || modal.data.payment_status === 'มัดจำ50%') && (
                    <div style={{ marginBottom: 14 }}>
                      <label style={secLbl}>ชำระแล้ว (บาท)</label>
                      <input type="number" step="0.01"
                        value={modal.data.paid_amount ?? (modal.data.payment_status === 'มัดจำ50%' && modal.data.price ? Number(modal.data.price) / 2 : '')}
                        onChange={e => set('paid_amount', e.target.value)}
                        style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 6, padding: '8px 12px', fontSize: 13, outline: 'none', boxSizing: 'border-box' }} />
                    </div>
                  )}
                  {(modal.data.payment_status === 'มัดจำ' || modal.data.payment_status === 'มัดจำ50%') && (() => {
                    // กรอก "ชำระแล้ว" ไว้ → ช่องนี้คิดให้เอง (ยอดทั้งหมด − ชำระแล้ว) แก้เองไม่ได้
                    const paid = modal.data.paid_amount ?? (modal.data.payment_status === 'มัดจำ50%' && modal.data.price ? Number(modal.data.price) / 2 : null)
                    const autoRemain = paid !== null && paid !== undefined && String(paid) !== '' && modal.data.price
                      ? Math.max(0, Number(modal.data.price) - Number(paid)) : null
                    return (
                    <div style={{ marginBottom: 14 }}>
                      <label style={secLbl}>ยอดชำระก่อนจัดส่ง (บาท)</label>
                      <input type="number" step="0.01" readOnly={autoRemain != null}
                        value={autoRemain ?? modal.data.deposit ?? (modal.data.payment_status === 'มัดจำ50%' && modal.data.price ? Number(modal.data.price) / 2 : '')}
                        onChange={e => set('deposit', e.target.value)}
                        style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 6, padding: '8px 12px', fontSize: 13, outline: 'none', boxSizing: 'border-box', background: autoRemain != null ? 'var(--bg)' : undefined, color: autoRemain != null ? 'var(--ink-3)' : undefined }} />
                    </div>
                    )
                  })()}
                </div>
              ) : (
                <div style={{ marginBottom: 14 }}>
                  {secForm && formHead('ยอดเงิน')}
                  <label style={secLbl}>ราคาสุทธิ (บาท)</label>
                  {['Shopee', 'Tiktok', 'Lazada'].includes(modal.data.platform ?? '') && !modal.data.is_installation && (   // IN งานติดตั้ง ราคามาจาก QT ไม่ใช่บอท
                    <div style={{ fontSize: 11, color: 'var(--ink-3)', marginBottom: 5 }}>เว้นว่างได้ — บอทลงเงินเข้าร้านจริง (หลังหักค่าธรรมเนียม) ให้เอง</div>
                  )}
                  <input type="number" step="0.01" value={modal.data.price ?? ''} onChange={e => set('price', e.target.value)}
                    data-missing={String(modal.data.price ?? '').trim() ? undefined : ''}
                    style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 6, padding: '8px 12px', fontSize: 13, outline: 'none', boxSizing: 'border-box' }} />
                </div>
              )
            })()}

            {secForm ? (<>
              {formHead('อื่นๆ')}
              {apFld('ใบกำกับภาษี', <textarea value={modal.data.tax_invoice ?? ''} onChange={e => set('tax_invoice', e.target.value)} rows={2}
                placeholder="ชื่อ / เลขผู้เสียภาษี / สาขา / ที่อยู่ / เบอร์" style={{ ...apInpStyle, resize: 'vertical' }} />)}
              {apFld('หมายเหตุ', <textarea value={modal.data.notes ?? ''} onChange={e => set('notes', e.target.value)} rows={2}
                style={{ ...apInpStyle, resize: 'vertical' }} />)}
            </>) : (
            <>
            <div style={{ marginBottom: 14 }}>
              <label style={{ fontSize: 12, color: 'var(--ink)', fontWeight: 700, display: 'block', marginBottom: 5 }}>ใบกำกับภาษี</label>
              <textarea value={modal.data.tax_invoice ?? ''} onChange={e => set('tax_invoice', e.target.value)} rows={2}
                placeholder="ชื่อ / เลขผู้เสียภาษี / สาขา / ที่อยู่ / เบอร์"
                style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 6, padding: '8px 12px', fontSize: 13, outline: 'none', resize: 'vertical', boxSizing: 'border-box' }} />
            </div>
            <div style={{ marginBottom: 14 }}>
              <label style={{ fontSize: 12, color: 'var(--ink)', fontWeight: 700, display: 'block', marginBottom: 5 }}>หมายเหตุ</label>
              <textarea value={modal.data.notes ?? ''} onChange={e => set('notes', e.target.value)} rows={2}
                style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 6, padding: '8px 12px', fontSize: 13, outline: 'none', resize: 'vertical', boxSizing: 'border-box' }} />
            </div>
            </>)}

            {/* รูปหน้างาน — เฉพาะงานติดตั้ง (เก็บที่แถวปฏิทินติดตั้งของออเดอร์นี้) วางไว้บรรทัดล่างสุดก่อนปุ่มบันทึก */}
            {/* IN จากนัดหมาย: ไม่มีแถวปฏิทินเก่าให้เก็บรูป (เดิมแนบแล้วหายเงียบ) → รูปหน้างานแนบที่นัดหมาย AP */}
            {isInstallForm && (modal.data.appointment_id
              ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 4 }}>📷 รูปหน้างาน แนบที่นัดหมาย (เปิดนัดหมาย → แก้ไข)</div>
              : ph.trigger())}


            <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
              <button onClick={() => { setModal(null); setAddType(null); ph.cancel() }}
                className="sc-mcancel" style={{ flex: 1, cursor: 'pointer', fontSize: 14, border: 'none' }}>ยกเลิก</button>
              <button onClick={save} disabled={saving} className="sc-msave"
                style={{ flex: 2, border: 'none', cursor: 'pointer', fontSize: 14, fontWeight: 600 }}>
                {saving ? 'กำลังบันทึก…' : 'บันทึก'}
              </button>
            </div>
            </div>
            )}
            </div>
          </div>
          {ph.open && ph.panel()}
        </div>
      )}

      {/* Add type picker */}
      {/* ขั้นที่ 2 ของเพิ่มรายการ: เลือกลูกค้าก่อนกรอกอย่างอื่น (งานแพลตฟอร์มข้ามขั้นนี้ — ชื่อมาจากไฟล์ที่นำเข้า) */}
      {custStep && (
        <CustomerPickStep book={customerBook}
          onPick={openAddForm}
          altLabel={custStep.type === 'platform' && !custStep.keepModal ? 'Drop ไฟล์' : undefined}
          onAlt={custStep.type === 'platform' && !custStep.keepModal
            ? () => { openAddFormFor('platform', custStep.extra, '', ''); setModalTab('file') }
            : undefined}
          onBack={custStep.keepModal ? undefined : () => { setCustStep(null); setAddTypeModal(true) }}
          onClose={() => setCustStep(null)} />
      )}

      {apPick && (() => {
        const q = apQuery.trim().toLowerCase()
        const list = apList.filter(a => a.box === 'active' && (!q || matchSerial(a.serial_no, q) ||
          [a.customer_name, a.phone, a.platform, a.province].some(v => (v ?? '').toLowerCase().includes(q)))).slice(0, 60)
        const pickAp = (a: ApLite) => {
          setApPick(false)
          if (modal) {   // เปลี่ยน AP ในกล่องที่เปิดอยู่
            setModal(m => m ? { ...m, data: { ...m.data, appointment_id: a.id, customer_name: a.customer_name ?? '', phone: a.phone ?? '', platform: a.platform ?? '', address: a.address ?? '', location_link: a.location_link ?? '', province: a.province ?? '' } } : m)
            return
          }
          openAddFormFor('install', { is_installation: true, appointment_id: a.id, platform: a.platform ?? '', address: a.address ?? '', location_link: a.location_link ?? '', province: a.province ?? '' },
            a.customer_name ?? '', a.phone ?? '')
        }
        return (
          // หน้าตาชุดเดียวกับ CustomerPickStep (กล่องเลือกชื่อลูกค้า) user 11ธ.ค.69
          <div {...backdropClose(() => setApPick(false))} style={{ position: 'fixed', inset: 0, background: 'rgba(61,43,31,0.42)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, padding: 24 }}>
            <div onClick={e => e.stopPropagation()} className="sc-modal" style={{ maxWidth: 460, display: 'flex', flexDirection: 'column', maxHeight: '80vh', overflowY: 'visible', padding: '26px 28px' }}>
              <h3 className="sc-mtitle" style={{ marginBottom: 16 }}>นัดหมาย (AP)</h3>
              <input autoFocus type="text" value={apQuery} onChange={e => setApQuery(e.target.value)} placeholder="AP / ชื่อลูกค้า / เบอร์โทร / จังหวัด…"
                style={{ width: '100%', fontSize: 14, outline: 'none', boxSizing: 'border-box', marginBottom: 12 }} />
              <div style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 600, marginBottom: 7 }}>
                {q ? `นัดหมายที่ตรงกับที่ค้น ${list.length} รายการ` : 'นัดหมายล่าสุด'}
              </div>
              <div style={{ flex: 1, overflowY: 'auto', minHeight: 0, marginBottom: 12, border: '1px solid var(--border-2)', borderRadius: 16, background: 'var(--cream-2)', overflowX: 'hidden' }}>
                {list.length === 0 ? (
                  <div style={{ padding: '22px 14px', textAlign: 'center', fontSize: 13, color: 'var(--ink-4)' }}>
                    ไม่เจอนัดหมาย — ออเดอร์งานติดตั้งต้องมาจากนัดหมาย กดปุ่มข้างล่างเพื่อสร้างก่อน
                  </div>
                ) : list.map((a, i) => (
                  <button key={a.id} type="button" onClick={() => pickAp(a)}
                    style={{ display: 'flex', width: '100%', gap: 10, alignItems: 'center', padding: '11px 14px', border: 'none', borderTop: i === 0 ? 'none' : '1px solid var(--hairline)', background: 'transparent', cursor: 'pointer', textAlign: 'left', fontSize: 13.5, color: 'var(--ink)', fontFamily: 'inherit' }}
                    onMouseEnter={e => (e.currentTarget.style.background = 'var(--cream)')}
                    onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
                    <b style={{ minWidth: 58, color: 'var(--brand)' }}>{formatSerial('appointment', serialNum(a.serial_no))}</b>
                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}>
                      {a.customer_name || '-'}
                      {(a.platform || a.province) && <span style={{ color: 'var(--ink-3)', fontSize: 12, fontWeight: 400 }}> · {[a.platform, a.province].filter(Boolean).join(' · ')}</span>}
                    </span>
                    <span style={{ fontSize: 11.5, color: a.box === 'done' ? '#6F8F6A' : 'var(--ink-3)', whiteSpace: 'nowrap' }}>{a.box === 'done' ? 'งานเสร็จ' : a.work_type}</span>
                  </button>
                ))}
              </div>
              <a href="/appointments" target="_blank" rel="noreferrer" className="sc-msave"
                style={{ display: 'block', textAlign: 'center', width: '100%', padding: '12px', borderRadius: 999, background: 'var(--brand)', color: '#FFF8F0', fontSize: 13.5, fontWeight: 600, textDecoration: 'none', boxSizing: 'border-box' }}>
                + สร้างนัดหมายใหม่ (ปฏิทินงานติดตั้ง)
              </a>
              <button type="button" onClick={() => { setApPick(false); if (!modal) setAddTypeModal(true) }}
                className="sc-mcancel" style={{ marginTop: 9, width: '100%', cursor: 'pointer', fontSize: 13, border: 'none' }}>
                {modal ? 'ยกเลิก' : '← ย้อนกลับ'}
              </button>
            </div>
          </div>
        )
      })()}

      {addTypeModal && (
        <div {...backdropClose(() => setAddTypeModal(false))} style={{ position: 'fixed', inset: 0, background: 'rgba(61,43,31,0.42)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 24 }}>
          <div onClick={e => e.stopPropagation()} className="sc-modal" style={{ maxWidth: 400, padding: '28px 32px' }}>
            <h3 className="sc-mtitle" style={{ marginBottom: 6 }}>เพิ่มรายการ</h3>
            <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 20 }}>เลือกประเภทงาน</p>
            {/* ‼️ ไอคอนเป็นเส้น SVG โทนแบรนด์ ไม่ใช้อีโมจิ — อีโมจิเป็นสีของระบบปฏิบัติการ คุมโทนไม่ได้
                และหน้าตาเพี้ยนไปคนละแบบระหว่าง Windows / iPhone / Android */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {([
                [...TYPE_META.platform, 'Shopee / Tiktok / Lazada', 'platform', {}],
                [...TYPE_META.outside, 'Facebook / Line / หน้าร้าน', 'outside', {}],
                [...TYPE_META.install, 'สั่งพร้อมติดตั้ง', 'install', { is_installation: true }],
              ] as [string, string, string, 'platform'|'outside'|'install'|'claim', object][]).map(([label, iconPath, desc, type, extra]) => (
                <button key={label} onClick={() => {
                  // ขั้นถัดไปคือถามชื่อลูกค้าก่อน (ดู custStep) ฟอร์มจะเปิดหลังได้ชื่อแล้ว
                  // งานแพลตฟอร์มมีทางเลือก "นำเข้าจากไฟล์" ในกล่องนั้นด้วย (ชื่อลูกค้าอยู่ในไฟล์อยู่แล้ว)
                  setAddTypeModal(false)
                  if (type === 'install') { setApQuery(''); setApPick(true); return }   // งานติดตั้งเลือกนัดหมาย AP แทนการเลือกลูกค้า
                  setCustStep({ type, extra })
                }}
                  style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '14px 16px', borderRadius: 18, border: '1px solid var(--border-2)', background: 'var(--cream-2)', cursor: 'pointer', textAlign: 'left', transition: 'border-color .15s, background .15s, box-shadow .15s, transform .15s', fontFamily: 'inherit' }}
                  onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--brand)'; e.currentTarget.style.background = 'var(--cream)'; e.currentTarget.style.boxShadow = '0 6px 16px rgba(158,106,73,0.16)'; e.currentTarget.style.transform = 'translateY(-1px)' }}
                  onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border-2)'; e.currentTarget.style.background = 'var(--cream-2)'; e.currentTarget.style.boxShadow = 'none'; e.currentTarget.style.transform = 'none' }}>
                  <span style={{ width: 40, height: 40, borderRadius: 14, background: 'var(--brand)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, boxShadow: '0 4px 10px rgba(158,106,73,0.25)' }}>
                    <svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="#FFF8F0" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
                      <path d={iconPath} />
                    </svg>
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--ink)' }}>{label}</div>
                    <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 2 }}>{desc}</div>
                  </div>
                  <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="var(--ink-4)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                    <path d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              ))}
            </div>
            <button onClick={() => setAddTypeModal(false)} className="sc-mcancel"
              style={{ marginTop: 16, width: '100%', cursor: 'pointer', fontSize: 14, border: 'none' }}>
              ยกเลิก
            </button>
          </div>
        </div>
      )}

      {/* Print modal */}
      {printModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(61,43,31,0.42)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 24 }}>
          {/* ธีมแบรนด์ — ชุดเดียวกับกล่องเพิ่มรายการ */}
          <div className="sc-fields" style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 24, boxShadow: '0 24px 60px rgba(61,43,31,0.22)', width: '100%', maxWidth: printModalCols ? 470 : 400, padding: '26px 30px' }}>
            <h3 className="sc-mtitle" style={{ marginBottom: 16 }}>ปริ้นออเดอร์{printModalCols ? ' — เลือกคอลัมน์' : ''}</h3>

            {printModalCols ? (
              /* ขั้นที่ 2 — เลือกคอลัมน์ที่จะเอาลงตาราง */
              <>
                <PrintColumnPicker cols={printColDefs()} state={printCols} />
                <div style={{ display: 'flex', gap: 10 }}>
                  <button onClick={() => setPrintModalCols(false)} className="sc-mcancel"
                    style={{ flex: 1, cursor: 'pointer', fontSize: 14, border: 'none' }}>← ย้อนกลับ</button>
                  <button disabled={printColsOn === 0} onClick={() => { setPrintModalCols(false); doPrint() }}
                    className={printColsOn === 0 ? undefined : 'sc-msave'}
                    style={{ flex: 2, padding: '12px', borderRadius: 999, border: 'none',
                      background: printColsOn === 0 ? 'var(--border)' : 'var(--brand)', color: printColsOn === 0 ? 'var(--ink-4)' : '#FFF8F0',
                      cursor: printColsOn === 0 ? 'not-allowed' : 'pointer', fontSize: 14, fontWeight: 600, fontFamily: 'inherit' }}>🖨️ ปริ้น</button>
                </div>
              </>
            ) : (
              <>
              {/* เลือกว่าจะปริ้นอะไร — ตั้งต้นคือตารางของแท็บที่เปิดอยู่ (ตัวเลือกชุดเดียวกับงานเคลม/ปฏิทินงานติดตั้ง) */}
              <PrintScopePicker scope={printScope} setScope={setPrintScope} maxDays={printMaxDays} setMaxDays={setPrintMaxDays}
                tabTitle={`ตารางที่เห็นอยู่ · ${tabLabel}`} tabSub={`${activeDisplayed.length} รายการ (ตามแท็บ + ตัวกรอง${month === 'all' ? '' : ` + ${monthLabel(month)}`})`}
                daysCount={getPrintRows(printMaxDays).length} />
                <div style={{ display: 'flex', gap: 10 }}>
                  <button onClick={() => { setPrintModal(false); setPrintModalCols(false) }} className="sc-mcancel"
                    style={{ flex: 1, cursor: 'pointer', fontSize: 14, border: 'none' }}>ยกเลิก</button>
                  <button onClick={() => setPrintModalCols(true)} className="sc-msave"
                    style={{ flex: 2, border: 'none', cursor: 'pointer', fontSize: 14, fontWeight: 600 }}>ถัดไป · เลือกคอลัมน์</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Items modal */}
      {itemsModal && (
        <div {...backdropClose(closeItemsModal)} style={{ position: 'fixed', inset: 0, background: 'rgba(61,43,31,0.42)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16, zIndex: 1000, padding: 24 }}>
          {/* ธีมแบรนด์: การ์ดมุมมน 24 · ช่องกรอกทั้งตารางได้หน้าตาครีมจาก .sc-fields */}
          <div onClick={e => e.stopPropagation()} className="sc-fields" style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 24, boxShadow: '0 24px 60px rgba(61,43,31,0.22)', width: '100%', maxWidth: 900, maxHeight: '90vh', overflowY: 'auto', padding: '26px 30px' }}>

            <h3 className="sc-mtitle" style={{ marginBottom: 14 }}>รายการสินค้า</h3>

            {/* AI Paste zone */}
            <div style={{ background: 'var(--cream-2)', border: '1px solid var(--border-2)', borderRadius: 18, padding: '14px 16px', marginBottom: 16 }}>
              <label style={{ fontSize: 12, color: 'var(--ink-3)', display: 'block', marginBottom: 6, fontWeight: 500 }}>วางข้อความรายการสินค้า — AI จะแปลงให้อัตโนมัติ</label>
              <textarea
                value={itemsModalPasteText}
                onChange={e => { setItemsModalPasteText(e.target.value); setItemsModalError('') }}
                rows={4}
                style={{ width: '100%', fontSize: 12, outline: 'none', resize: 'vertical', boxSizing: 'border-box', fontFamily: 'inherit' }}
              />
              {itemsModalError && (
                <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 6 }}>{itemsModalError}</div>
              )}
              <button
                onClick={handleParseItems}
                disabled={!itemsModalPasteText.trim() || itemsModalLoading}
                style={{ marginTop: 10, padding: '8px 20px', borderRadius: 999, border: 'none', background: itemsModalLoading || !itemsModalPasteText.trim() ? 'var(--border)' : 'var(--brand)', color: itemsModalLoading || !itemsModalPasteText.trim() ? 'var(--ink-3)' : '#FFF8F0', fontSize: 13, fontWeight: 600, cursor: itemsModalLoading || !itemsModalPasteText.trim() ? 'default' : 'pointer', fontFamily: 'inherit', boxShadow: itemsModalLoading || !itemsModalPasteText.trim() ? 'none' : '0 5px 14px rgba(158,106,73,0.25)' }}>
                {itemsModalLoading ? 'กำลังแปลง…' : '✦ แปลงรายการ'}
              </button>
              {itemsModalLoading && <div style={{ marginTop: 10 }}><ReadingNotice text="กำลังแปลงรายการ…" sub="ใช้เวลาประมาณ 10-40 วินาที" /></div>}
            </div>

            {/* 18ธ.ค.69 การ์ดทีละรายการ แบบเดียวกับฟอร์มลงออเดอร์ (เดิมเป็นตารางคอลัมน์) — โชว์เฉพาะช่องที่ใช้ กด "ทุกช่อง" ต่อการ์ด */}
            <div style={{ marginBottom: 14 }}>
              {itemsModal.items.length === 0 && (
                <div style={{ padding: 20, textAlign: 'center', color: 'var(--ink-4)', fontSize: 12, border: '1px solid var(--border-2)', borderRadius: 16 }}>
                  ยังไม่มีรายการ — วางข้อความด้านบนแล้วกดแปลง หรือกดเพิ่มแถว
                </div>
              )}
              {itemsModal.items.map((item, idx) => {
                const shown = shownFields(item)
                if (itemsModal.isInst) ITEM_INSTALL_FIELDS.forEach(k => shown.add(k))
                const fields = (itemsCardAll.includes(idx) ? ITEM_FIELDS : ITEM_FIELDS.filter(([, key]) => shown.has(key as string))).filter(([, key]) => !railNoField(item, key as string))
                const hidden = ITEM_FIELDS.length - fields.length
                const upd = (key: string, v: unknown) => setItemsModal(m => m ? { ...m, items: m.items.map((it, i) => i === idx ? fillFabricOnEdit(it, key, v) : it) } : null)
                return (
                <div key={idx} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '10px 12px', marginBottom: 8, background: 'var(--bg)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <span style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 500 }}>รายการที่ {idx + 1}</span>
                    <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                      <button type="button" onClick={() => setItemsCardAll(prev => prev.includes(idx) ? prev.filter(i => i !== idx) : [...prev, idx])}
                        style={{ border: 'none', background: 'transparent', color: 'var(--ink-3)', cursor: 'pointer', fontSize: 11, padding: 0 }}>
                        {hidden > 0 ? `ทุกช่อง (+${hidden})` : 'โชว์เฉพาะช่องที่ใช้'}
                      </button>
                      <button type="button" onClick={() => { setItemsModal(m => m ? { ...m, items: m.items.filter((_, i) => i !== idx) } : null); setItemsCardAll([]) }}
                        style={{ border: 'none', background: 'transparent', color: 'var(--red)', cursor: 'pointer', fontSize: 12, padding: 0 }}>ลบ</button>
                    </div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: '6px 8px' }}>
                    {fields.map(([lbl, key, type]) => (
                      <div key={key} style={key === 'type' ? { gridColumn: 'span 2' } : undefined}>
                        <label style={{ fontSize: 11, color: 'var(--ink-4)', display: 'block', marginBottom: 2 }}>{lbl}</label>
                        {ITEM_FIELD_OPTIONS[key] ? (
                          <ThemedSelect value={String(item[key] ?? ITEM_FIELD_OPTIONS[key][0])} options={ITEM_FIELD_OPTIONS[key]}
                            onChange={v => upd(key as string, v)} style={{ width: '100%' }} />
                        ) : (
                        <SuggestInput type={type} missing={itemFieldMissing(item, key as string)} step={type === 'number' ? (key === 'floors' ? '1' : '0.01') : undefined}
                          value={item[key] == null ? '' : String(item[key])} suggestions={itemSuggest[key as string]}
                          onChange={v => upd(key as string, itemInputValue(key, v))}
                          style={{ width: '100%' }} />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
                )
              })}
            </div>

            <button onClick={() => setItemsModal(m => m ? { ...m, items: [...m.items, emptyItem()] } : null)}
              style={{ fontSize: 12, padding: '6px 16px', border: '1px solid var(--border-2)', borderRadius: 999, color: 'var(--brand)', background: 'var(--cream-2)', cursor: 'pointer', marginBottom: 16, fontWeight: 600, fontFamily: 'inherit' }}>
              + เพิ่มแถว
            </button>

            {/* + ค่าส่ง (งานนอก) / + ค่าติดตั้ง (งานติดตั้ง) — รวมอยู่ในยอดทั้งหมดแล้ว ไม่บวกเพิ่ม (lib/orderMoney.ts) */}
            {itemsModal.fee && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, border: '1px dashed var(--border-2)', borderRadius: 8, padding: '8px 12px', background: 'var(--cream-2)', marginBottom: 16 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink)', whiteSpace: 'nowrap' }}>+ {itemsModal.fee.label}</span>
                <input type="number" step="0.01" value={itemsModal.fee.val} placeholder="0"
                  onChange={e => { const v = e.target.value; setItemsModal(m => m && m.fee ? { ...m, fee: { ...m.fee, val: v } } : m) }}
                  style={{ width: 110, border: '1px solid var(--border)', borderRadius: 6, padding: '6px 10px', fontSize: 13, outline: 'none', boxSizing: 'border-box', textAlign: 'right' }} />
                <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>บาท</span>
                <span style={{ fontSize: 11, color: 'var(--ink-4)', marginLeft: 'auto' }}>รวมอยู่ในยอดทั้งหมด</span>
              </div>
            )}
            {/* − ส่วนลด (บาท) — ยอดทั้งหมดหักแล้ว (sql/add_order_discount.sql) */}
            {itemsModal.disc && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, border: '1px dashed var(--border-2)', borderRadius: 8, padding: '8px 12px', background: 'var(--cream-2)', marginBottom: 16, marginTop: -8 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink)', whiteSpace: 'nowrap' }}>− ส่วนลด</span>
                <input type="number" step="0.01" min="0" value={itemsModal.disc.val} placeholder="0"
                  onChange={e => { const v = e.target.value; setItemsModal(m => m && m.disc ? { ...m, disc: { ...m.disc, val: v } } : m) }}
                  style={{ width: 110, border: '1px solid var(--border)', borderRadius: 6, padding: '6px 10px', fontSize: 13, outline: 'none', boxSizing: 'border-box', textAlign: 'right' }} />
                <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>บาท</span>
                <span style={{ fontSize: 11, color: 'var(--ink-4)', marginLeft: 'auto' }}>หักออกจากยอดทั้งหมดแล้ว</span>
              </div>
            )}

            {itemsModal.instId && ph.trigger()}

            <div style={{ display: 'flex', gap: 10 }}>
              <button onClick={closeItemsModal} className="sc-mcancel"
                style={{ flex: 1, cursor: 'pointer', fontSize: 14, border: 'none' }}>
                ยกเลิก
              </button>
              <button onClick={async () => {
                const newItems = itemsModal.items.length > 0 ? itemsModal.items.map(it => ({ ...it, width: fixHalfCm(it.width), height: fixHalfCm(it.height) })) : null
                const now = new Date().toISOString()
                // สั่งนอกในรายการ → ลงคอลัมน์สั่งนอกของออเดอร์ + ประทับเวลาเมื่อข้อความเปลี่ยน
                const itemsOut = itemsOutsourceText(itemsModal.items)
                const row = rows.find(r => r.id === itemsModal.id)
                const prevOut = row?.outsource ?? ''
                // ‼️ แถวงานเคลมที่โชว์ในหมวดออเดอร์ id อยู่ตาราง claims ไม่ใช่ order_entries
                //    เดิมยิง update เข้า order_entries เสมอ → ไม่โดนแถวไหนเลย รายการสินค้าเลยไม่ถูกบันทึก
                //    (ไม่ error ด้วย เลยดูเหมือนบันทึกได้ แต่พอรีเฟรชรายการหาย)
                const isClaim = !!row && isClaimEntry(row)
                const outPatch = itemsOut && itemsOut !== prevOut ? { outsource: itemsOut, outsource_at: now } : {}
                // ค่าส่ง/ค่าติดตั้ง — ส่งเฉพาะตอนแก้ (ยังไม่รัน sql/add_order_fees.sql ก็บันทึกรายการได้ปกติ)
                const fee = itemsModal.fee
                const feePatch = !isClaim && fee && fee.val.trim() !== fee.orig
                  ? { [fee.key]: fee.val.trim() === '' ? null : Number(fee.val) } : {}
                const disc = itemsModal.disc
                if (!isClaim && disc && disc.val.trim() !== disc.orig) feePatch.discount = disc.val.trim() === '' ? null : Number(disc.val)
                const updates = {
                  items: newItems,
                  updated_at: now,
                  // ตาราง claims ไม่มีช่องสั่งนอก — ใส่ไปจะ error ทั้งคำสั่ง
                  ...(isClaim ? {} : outPatch),
                  ...feePatch,
                }
                const res = isClaim
                  ? await claimUpdate(updates).eq('id', itemsModal.id).select('id').maybeSingle()
                  : await oeUpdate(updates).eq('id', itemsModal.id).select('id').maybeSingle()
                // ‼️ เดิมถ้าบันทึกไม่สำเร็จจะเงียบสนิท (ปุ่มเหมือนกดไม่ติด) — ตอนนี้ขึ้นข้อความบอกเสมอ
                if (res.error) { setItemsModalError(`บันทึกไม่สำเร็จ: ${res.error.message}`); return }
                if (!res.data) { setItemsModalError('บันทึกไม่สำเร็จ: ไม่พบใบนี้ในระบบแล้ว — รีเฟรชหน้าแล้วลองใหม่'); return }
                {
                  // สั่งนอกเปลี่ยน → sync ไปหมวดสั่งซื้อด้วย (งานเคลมไม่มีสั่งนอก)
                  if (!isClaim && itemsOut && itemsOut !== prevOut) {
                    await syncOutsourcePO(itemsModal.id, row?.customer_name, row?.order_number, itemsOut, itemsModal.items)
                  }
                  // รูปหน้างานเก็บที่แถวงานติดตั้ง (installations.photos) ไม่ใช่ที่ออเดอร์
                  if (itemsModal.instId && ph.isDirty()) {
                    const { error: pErr } = await instUpdate({ photos: ph.photos, updated_at: now }).eq('id', itemsModal.instId)
                    if (pErr) { setItemsModalError(photoSaveError(pErr.message)); return }
                  }
                  ph.commit()
                  setRows(prev => prev.map(r => r.id === itemsModal.id ? { ...r, ...updates } as Entry : r))
                  setItemsModal(null)
                  setItemsModalError('')
                }
              }}
                style={{ flex: 2, padding: '10px', borderRadius: 8, border: 'none', background: 'var(--blue)', color: '#fff', cursor: 'pointer', fontSize: 14, fontWeight: 600 }}>
                บันทึก
              </button>
            </div>
          </div>
          {ph.open && ph.panel()}
        </div>
      )}

      {/* กล่องยืนยัน (ลบ/ยกเลิกออเดอร์) — ต้องอยู่ท้ายสุดเพื่อทับทุกโมดัล */}
      {confirmDialog}
    </div>
  )
}
