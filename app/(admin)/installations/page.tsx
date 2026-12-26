'use client'

import { statusScanAt } from '@/lib/statusScanAt'
import NotifyBell from '@/components/NotifyBell'
import { useState, useEffect, useRef, useMemo } from 'react'
import AnchoredMenu from '@/components/AnchoredMenu'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { useInstallPhotos, photoSaveError, type InstallPhoto } from '@/components/InstallPhotos'
import { fetchAllRows } from '@/lib/fetchAll'
import { setPageCache, peekPageCache, useRestorePageCache } from '@/lib/pageCache'
import { HOLIDAYS } from '@/lib/holidays'
import OrderDetailModal from '@/components/OrderDetailModal'
import { ThemedSelect, SuggestInput } from '@/components/ItemInputs'
import ReadingNotice from '@/components/ReadingNotice'
import { formatItemLines, autoTapeHooks, ITEM_FIELDS, ITEM_FIELD_OPTIONS, visibleItemCols, ITEM_INSTALL_FIELDS, railNoField, itemFieldMissing, itemInputValue, buildItemSuggestions, emptyItem, type RawItem } from '@/lib/itemFormat'
import { syncOutsourcePO } from '@/lib/outsourceSync'
import { recordAction } from '@/lib/history'
import { opUpdate, opInsert, opDelete } from '@/lib/historyOps'
import { prevOf } from '@/lib/trackedDb'
import { useStableView } from '@/lib/useStableView'
import { oeUpdate, instUpdate, instInsert } from '@/lib/adminActor'
import { useConfirm } from '@/components/ConfirmDialog'
import { installSerial, matchSerial } from '@/lib/serialNo'
import { usePrintColumns, PrintColumnPicker, PrintScopePicker, printTableHtml, type PrintCol } from '@/components/PrintColumnPicker'
import { createOrderForInstall, orderPatchFromInstall, installPatchFromOrder } from '@/lib/installOrderSync'
import { PROD_STATUS_COLOR, INSTALL_STATUSES, daysRemaining, daysLabel, cmpDaysSort, cmpDeadlineSort } from '@/lib/orderTabs'
import { TECH_OPTIONS, techClass, techColor } from '@/lib/techs'
import { syncWorkStatus } from '@/lib/workStatusSync'
import ProvinceSelect from '@/components/ProvinceSelect'
import { formatOrderLines, linesToHtml, openFormPrintWindow, escPrintHtml, type PrintLine, type PrintableOrder } from '@/lib/orderPrint'
import { feeText, itemsPreview } from '@/lib/orderMoney'
import { takeSerialNumber } from '@/lib/serialCounter'
import { PlatformIcon } from '@/components/BrandMark'
import CreamSelect from '@/components/CreamSelect'
import { pillBg, pillInk } from '@/components/OrderDetailModal'
import { useColumnFilters, SearchPill, MonthSelect, SortSelect, Tab, type FilterDef } from '@/components/ListFilters'
import { parseMoney } from '@/lib/money'
import { WORK_PILL_BG, INST_PILL_BG, WORK_TYPES, WORK_TYPE_OPTIONS, ZONES, TECHS,
  normStatus, statusLabel, statusOptions, rowColor, INSTALL_COLUMNS } from '@/lib/installMeta'
import { backdropClose } from '@/lib/backdrop'
import { useResync, resyncOnReconnect } from '@/lib/useResync'
import { changedOnly } from '@/lib/changedOnly'
import { qrDataUrl } from '@/lib/qr'
import { ymdLocal } from '@/lib/thaiDate'
import { fetchByIds } from '@/lib/fetchByIds'

// วันที่ (YYYY-MM-DD) ของวันนัดตามเวลาไทย — ‼️ ห้ามตัด appointment_datetime ด้วย .slice(0, 10)/.split('T')[0]
// ฐานคืนเวลาเป็น UTC: นัดก่อน 07:00 (เช่น 06:30) จะได้ "เมื่อวาน" → เปิดฟอร์มแก้แล้วกดบันทึก วันนัดเลื่อนถอยไป 1 วัน
const apptYmd = (s: string | null | undefined): string => (s ? ymdLocal(s) : '')


type Installation = {
  id: string
  serial_no: string
  appointment_datetime: string
  installed_at?: string | null   // เวลาที่เปลี่ยนเป็น ติดตั้งเสร็จ — trigger ในฐานประทับให้ (sql/add_installed_at_20261029.sql)
  work_type: string
  platform: string
  customer_id: string
  customer_real_name: string
  province: string
  install_zone: string
  technician_type: string   // ช่างร้าน / ช่างนอก — โซนกทมเติม "ช่างนอก" ให้เอง
  phone: string
  work_details: string
  location_link: string
  address?: string | null   // ที่อยู่หน้างาน (sql/add_installation_address_20261103.sql) — งานติดตั้งส่งต่อไปช่องที่อยู่ของใบออเดอร์
  price: number
  notes: string
  payment_status: string
  appointment_status: string
  production_status: string
  send_to_technician: string
  installation_status: string
  entered_by: string
  created_at: string
  updated_at: string
  source_order_id?: string | null   // ผูกกับ order_entries ถ้าแถวนี้ sync มาจากหมวดออเดอร์
  photos?: InstallPhoto[]           // รูปหน้างาน (ยังไม่ได้รัน migrations/add_installation_photos.sql = ไม่มีคอลัมน์นี้)
}

// ช่องของออเดอร์ต้นทางที่เอามาโชว์/แก้ในตารางรายการ (คอลัมน์ชุดเดียวกับแท็บงานติดตั้งในหมวดออเดอร์)
// ‼️ แก้ช่องพวกนี้ในหน้านี้ = เขียนลง order_entries ตรงๆ (แก้ได้ทั้ง 2 ฝั่ง) ดู saveOrder()
type OrderMeta = {
  id: string
  order_number: string | null
  customer_name: string | null
  items: RawItem[] | null
  price: number | null
  install_fee?: number | null   // ค่าติดตั้ง (รวมอยู่ใน price แล้ว) — มีเมื่อรัน sql/add_order_fees.sql
  discount?: number | null      // ส่วนลด (price หักแล้ว) — sql/add_order_discount.sql
  payment_status: string | null
  paid_amount: number | null
  deposit: number | null
  order_assigned: string | null
  admin_name: string | null
  order_status: string | null
  status_history: { status: string; at: string }[] | null
  is_urgent: boolean | null
  done_at: string | null
  install_status: string | null
  is_dropoff: boolean | null
  rail_packed: boolean | null
  rail_packed_at: string | null
  entry_date: string | null
  shipping_datetime: string | null
  created_at: string | null
  deadline: string | null
  printed_at: string | null
  outsource: string | null
  outsource_at: string | null
  technician: string | null
  address: string | null
}

const ORDER_META_COLS = 'id, order_number, customer_name, items, price, payment_status, paid_amount, deposit, order_assigned, admin_name, order_status, status_history, is_urgent, done_at, install_status, is_dropoff, rail_packed, rail_packed_at, entry_date, shipping_datetime, created_at, deadline, printed_at, outsource, outsource_at, technician, address'

// ตัวเลือกของคอลัมน์ที่เป็นข้อมูลใบออเดอร์ — ชุดเดียวกับหมวดออเดอร์ (components/OrderWorkspace.tsx)
const PAYMENT_STATUSES = ['ยังไม่ชำระ', 'มัดจำ', 'มัดจำ50%', 'ชำระครบ']
const PAYMENT_STATUS_COLOR: Record<string, string> = {
  'ยังไม่ชำระ': '#C79A4B', 'มัดจำ': '#9A7BA0', 'มัดจำ50%': '#6E8CA0', 'ชำระครบ': '#6F8F6A',
}
const ORDER_ASSIGNED = ['รออัพเดท', 'แจ้งลงหน้าร้าน', 'พี่ฟอง', 'ช่างเชียงใหม่']
const ADMINS = ['กาย', 'แพท', 'หนูนา', 'ติว', 'ยุน', 'ส้ม', 'เก๋', 'ช่างแพ็ค']

// ช่องเลือกในแถวตาราง — CreamSelect เพื่อให้เมนูคลี่ลงมีอนิเมชั่นและเป็นโทนครีมเหมือนทั้งเว็บ
function RowSelect({ value, opts, onPick, blank, maxWidth, bold, color, tech }: {
  value: string; opts: (string | null | undefined)[]; onPick: (v: string) => void
  blank?: boolean; maxWidth?: number | string; bold?: boolean; color?: string; tech?: boolean
}) {
  return (
    <CreamSelect value={value} onChange={onPick} className={`cs-inline${tech ? techClass(value) : ''}`} menuMinWidth={150}
      style={{ border: 'none', background: 'transparent', fontSize: 12, cursor: 'pointer', outline: 'none',
        fontWeight: bold ? 600 : 400, color: color ?? 'var(--ink)', padding: 0, maxWidth,
        display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: 'inherit' }}
      options={[...(blank ? [{ value: '', label: '—' }] : []), ...Array.from(new Set([...opts, value].filter(Boolean) as string[])).map(o => ({ value: o, label: o, color: tech ? techColor(o) : undefined }))]}
      renderValue={o => (<>
        <span className="cs-value" style={{ color: 'inherit', overflow: 'hidden', textOverflow: 'ellipsis' }}>{o?.label ?? '—'}</span>
        <svg className="cs-chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
      </>)} />
  )
}

const INSTALL_STATUS_OPTIONS = ['ติดตั้งแล้ว', 'ติดตั้ง50%']
const daysColor = (d: number) => d <= 0 ? 'var(--red)' : d <= 10 ? '#C79A4B' : '#6F8F6A'

// ลำดับแถวชุดเดียวกับตารางงานติดตั้งในหมวดออเดอร์ — 3 ชั้น ต้องครบทั้ง 3 ถึงจะตรงกัน
//   1) ฐานที่หมวดออเดอร์โหลดมา = วันที่สร้างใบ (entry_date) ใหม่→เก่า · วันเท่ากันตัดสินด้วย id ของใบออเดอร์
//   2) cmpDaysSort (ชั้นของ "ทั้งหมด") — งานเสร็จไปท้าย
//   3) cmpDeadlineSort — เรียงตามวันนัดติดตั้ง น้อย→มาก งานเสร็จอยู่ล่างสุด ‼️ ชั้นนี้คือชั้นที่เห็นบนจอ
// แถวที่ไม่มีใบออเดอร์ (เช่น งานวัดหน้างาน) ใช้วันที่สร้าง/วันนัดของแถวปฏิทินแทน
const computeRowOrder = (rows: Installation[], meta: Record<string, OrderMeta>): string[] => {
  const oeOf = (r: Installation) => (r.source_order_id ? meta[r.source_order_id] : undefined)
  const entryMs = (r: Installation) => {
    const v = oeOf(r)?.entry_date ?? r.created_at
    const t = v ? new Date(v).getTime() : NaN
    return isNaN(t) ? null : t
  }
  // ‼️ วันเท่ากันต้องตัดสินด้วย id ของ "ใบออเดอร์" (ไม่ใช่ id ของแถวปฏิทิน) — หมวดออเดอร์เรียง order_entries.id
  //    ใช้ id ของแถวปฏิทินแล้วลำดับของวันเดียวกันจะสลับกันคนละแบบกับหมวดออเดอร์
  const base = [...rows].sort((a, b) => {
    const da = entryMs(a), db = entryMs(b)
    const ia = oeOf(a)?.id ?? a.id, ib = oeOf(b)?.id ?? b.id
    const byId = ia < ib ? -1 : ia > ib ? 1 : 0   // เทียบดิบๆ ให้ตรงกับลำดับ id ที่ฐานส่งมา
    if (da === null && db === null) return byId
    if (da === null) return 1
    if (db === null) return -1
    return db - da || byId
  })
  const frozen = base.sort((a, b) => cmpDaysSort(oeOf(a) ?? {}, oeOf(b) ?? {}, 'asc'))
  // ‼️ แถวที่มีใบออเดอร์ ต้องอ่านวันกำหนด/งานเสร็จ จากใบออเดอร์อย่างเดียว (ห้าม fallback ไปวันนัดในปฏิทิน)
  //    ไม่งั้นใบที่วันกำหนดว่างจะไปแทรกกลางตาราง แทนที่จะตกท้ายเหมือนหมวดออเดอร์
  //    ส่วนแถวที่ไม่มีใบออเดอร์ (งานวัดหน้างาน/งานที่ลงในปฏิทินเอง) ใช้วันนัด + ถือว่างานที่ทำเสร็จแล้ว = งานเสร็จ
  const DONE_INST_STATUS = ['ติดตั้งเสร็จ', 'วัดหน้างานแล้ว']
  const dl = (r: Installation) => {
    const oe = oeOf(r)
    return oe
      ? { is_urgent: oe.is_urgent, deadline: oe.deadline }
      : { is_urgent: DONE_INST_STATUS.includes(r.installation_status), deadline: r.appointment_datetime ? apptYmd(r.appointment_datetime) : null }
  }
  return frozen.sort((a, b) => cmpDeadlineSort(dl(a), dl(b), 'asc')).map(r => r.id)
}

const PLATFORMS = ['Tiktok','Tiktok-Chat','Shopee','Shopee-Chat','Lazada','Facebook','LineOA',
  'Lineส่วนตัวยุน','Lineส่วนตัวสู้','Lineส่วนตัวเฟิร์น','Lineส่วนตัวน็อต','หน้าร้าน',
  'เคลม:Shopee','เคลม:Lazada','เคลม:Tiktok','เคลม:Facebook','เคลม:หน้าร้าน',
  'เคลม:LineOA','เคลม:Lineส่วนตัวยุน','เคลม:Lineส่วนตัวสู้','เคลม:Lineส่วนตัวเฟิร์น','เคลม:Lineส่วนตัวน็อต']
const TIMES = ['8:00','9:00','10:00','11:00','12:00','13:00','14:00','15:00','16:00','17:00','18:00']
const ENTERED_BY = ['เก๋','หนูนา','สู้','ยุน']

// สถานะตั้งต้นตามลักษณะงาน (ช่องสถานะถูกเอาออกจากฟอร์ม จึงกำหนดอัตโนมัติ)
const STATUS_BY_TYPE: Record<string, string> = {
  'งานติดตั้ง': 'รอนัดหมาย',
  'งานวัดหน้างาน': 'รอนัดหมาย',
  'งานแก้': 'รอแก้',
}
const INITIAL_STATUSES = ['ติดตั้ง', 'วัดหน้างาน', 'รอนัดหมาย', 'รอแก้']


// เติมกระดูมม่านลอนเทปที่ยังว่างให้อัตโนมัติ — ใช้ตอนเปิดโมดัล (ออเดอร์เก่าที่บันทึกกระดูมว่างไว้ก็โชว์ให้)
const withAutoHooks = (items: RawItem[]): RawItem[] =>
  items.map(it => (it.hooks ?? '').trim() ? it : { ...it, hooks: autoTapeHooks(it) })

// รวมข้อความสั่งนอกจากทุกรายการ → ไว้ลงคอลัมน์สั่งนอกของออเดอร์ต้นทาง
const itemsOutsourceText = (items: RawItem[]): string =>
  items.map(it => (it.outsource ?? '').trim()).filter(Boolean).join(', ')

// คอลัมน์ของตารางในหน้านี้ = ชุด/ลำดับกลางชุดเดียวกับแท็บงานติดตั้งในหมวดออเดอร์ (INSTALL_COLUMNS ครบทุกคอลัมน์)
const COLS = INSTALL_COLUMNS

// การจัดวางของแต่ละคอลัมน์ในตารางรายการ (ยอดเงินชิดขวา · ติ๊ก/ปุ่มอยู่กลาง)
const COL_ALIGN: Record<string, 'left' | 'right' | 'center'> = {
  total: 'right', paid: 'right', paybefore: 'right',
  print: 'center', done: 'center', installed: 'center', rail: 'center',
}

// ความกว้างคงที่ของคอลัมน์ที่เป็นข้อความยาว — ข้อความยาวแค่ไหนคอลัมน์ก็ไม่ยืด (ตัดท้ายด้วย … เอาเมาส์ชี้ดูเต็ม)
const COL_W: Record<string, number> = {
  customer: 150, items: 200, assigned: 100, admin: 90, outsource: 140,
  province: 90, tech: 100, address: 170, phone: 110, notes: 190,
}
// คอลัมน์ที่ตัดบรรทัดเดียว (คอลัมน์รายการเป็นหลายบรรทัด จัดการความกว้างในตัวเอง)
const CLIP_ONE_LINE = (id: string) => id !== 'items' && COL_W[id] != null
const shortDate = (v?: string | null) => v ? new Date(v).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '-'
// ISO → ค่าที่ช่อง datetime-local รับได้ (เวลาเครื่อง)
const toLocalInput = (iso: string) => {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

const DAYS = ['จ.','อ.','พ.','พฤ.','ศ.','ส.','อา.']
const TH_MONTHS = ['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม']

function pad(n: number) { return String(n).padStart(4, '0') }

// สีพื้นการ์ดพาสเทลตามสีประจำงาน (rowColor) — ดีไซน์ปฏิทินชุดเดียวกับปฏิทินร้าน (คลาส .sc-* ใน globals.css)
const CHIP_BG: Record<string, string> = {
  '#5ac8fa': '#E3EEF2', '#30b0c7': '#DFEDEF', '#C79A4B': '#FBEAD7', '#6F8F6A': '#E6EEE3',
  '#9A7BA0': '#EFE6EF', 'var(--red)': '#F9E4E1', '#8e8e93': '#ECE9E7',
}
const ymdOf = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`

function Calendar({ year, month, selDay, view, installs, onDayClick, onOpen }: {
  year: number; month: number; selDay: number; view: 'month' | 'week' | 'day'; installs: Installation[]
  onDayClick: (y: number, m: number, d: number) => void
  onOpen: (ins: Installation) => void   // กดการ์ดนัดหมาย → เปิดออเดอร์ของงานนั้น
}) {
  const dim = new Date(year, month + 1, 0).getDate()
  const first = (new Date(year, month, 1).getDay() + 6) % 7
  const weekStart = new Date(year, month, selDay - ((new Date(year, month, selDay).getDay() + 6) % 7))
  const cells: ({ y: number; m: number; d: number } | null)[] = view === 'week'
    ? Array.from({ length: 7 }, (_, i) => { const dt = new Date(weekStart); dt.setDate(dt.getDate() + i); return { y: dt.getFullYear(), m: dt.getMonth(), d: dt.getDate() } })
    : Array.from({ length: Math.ceil((first + dim) / 7) * 7 }, (_, i) => { const d = i - first + 1; return d > 0 && d <= dim ? { y: year, m: month, d } : null })

  // การ์ดของวัน: วันหยุด · ร้านปิด · นัดหมาย (เรียงตามเวลา)
  const itemsOf = (y: number, m: number, d: number, big = false) => {
    const holiday = HOLIDAYS[ymdOf(y, m, d)]
    const isSunday = new Date(y, m, d).getDay() === 0
    const list = installs.filter(ins => {
      const dt = new Date(ins.appointment_datetime)
      return dt.getDate() === d && dt.getMonth() === m && dt.getFullYear() === y
    }).sort((a, b) => a.appointment_datetime.localeCompare(b.appointment_datetime))
    const out: React.ReactNode[] = []
    if (holiday) out.push(<Chip key="h" bg="#F9E4E1" dot="#C0564A" title={holiday} sub="วันหยุดร้าน" big={big} />)
    if (isSunday) out.push(<Chip key="s" bg="#ECE9E7" dot="#9A9AA6" title="ร้านปิด" sub="วันอาทิตย์" big={big} />)
    list.forEach(ins => {
      const c = rowColor(ins)
      const t = new Date(ins.appointment_datetime).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
      out.push(<Chip key={ins.id} bg={CHIP_BG[c] ?? '#F1E4D8'} dot={c} big={big} onClick={() => onOpen(ins)}
        title={ins.customer_real_name || ins.customer_id || '-'}
        sub={[t, (ins.work_type || '').replace(/^งาน/, ''), big ? ins.province : ''].filter(Boolean).join(' · ')} />)
    })
    return out
  }

  if (view === 'day') {
    const items = itemsOf(year, month, selDay, true)
    return (
      <div className="sc-dayview" onClick={() => onDayClick(year, month, selDay)} style={{ cursor: 'pointer' }}>
        <div className="sc-dayview-head">{DAYS[(new Date(year, month, selDay).getDay() + 6) % 7]} {selDay} {TH_MONTHS[month]} {year + 543}</div>
        {items.length === 0 ? <div className="sc-empty">ไม่มีนัดหมายในวันนี้</div> : items}
      </div>
    )
  }

  const todayKey = ymdOf(new Date().getFullYear(), new Date().getMonth(), new Date().getDate())
  return (
    <div className="sc-grid">
      {DAYS.map(d => <div key={d} className="sc-dow">{d}</div>)}
      {cells.map((c, i) => {
        if (!c) return <div key={i} className="sc-cell sc-out" />
        const items = itemsOf(c.y, c.m, c.d)
        const max = view === 'week' ? 99 : 3
        return (
          <div key={i} onClick={() => onDayClick(c.y, c.m, c.d)}
            className={`sc-cell${view === 'week' ? ' sc-tall' : ''}${ymdOf(c.y, c.m, c.d) === todayKey ? ' sc-today' : ''}${c.m !== month ? ' sc-dim' : ''}`}>
            <div className="sc-num">{c.d}</div>
            {items.slice(0, max)}
            {items.length > max && <div className="sc-more">+{items.length - max} รายการ</div>}
          </div>
        )
      })}
    </div>
  )
}

function Chip({ bg, dot, title, sub, big, onClick }: { bg: string; dot: string; title: string; sub?: string; big?: boolean; onClick?: () => void }) {
  return (
    <div className={`sc-chip${big ? ' sc-big' : ''}${onClick ? ' sc-link' : ''}`} style={{ background: bg }}
      title={onClick ? `${[title, sub].filter(Boolean).join(' · ')} — กดเพื่อเปิดออเดอร์` : [title, sub].filter(Boolean).join(' · ')}
      onClick={onClick ? e => { e.stopPropagation(); onClick() } : undefined}>
      <i className="sc-dot" style={{ background: dot }} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="sc-chip-title">{title}</div>
        {sub && <div className="sc-chip-sub">{sub}</div>}
      </div>
      <svg className="sc-chev" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18l6-6-6-6" /></svg>
    </div>
  )
}

const emptyForm = (): Omit<Installation, 'id' | 'created_at' | 'updated_at' | 'serial_no'> => ({
  appointment_datetime: '', work_type: 'งานวัดหน้างาน', platform: '', customer_id: '',
  customer_real_name: '', province: '', install_zone: '', technician_type: '', phone: '', work_details: '', location_link: '', address: '',
  price: 0, notes: '', payment_status: 'รอมัดจำ', appointment_status: 'นัดหมายแล้ว',
  production_status: 'กำลังผลิต', send_to_technician: 'หน้าร้าน',
  installation_status: 'รอนัดหมาย', entered_by: '', photos: [],
})

export default function InstallationsPage() {
  // เปิดหน้าซ้ำ → โชว์ข้อมูลรอบก่อนทันที แล้ว load() ดึงของใหม่เบื้องหลัง (stale-while-revalidate)
  const cached = peekPageCache<Installation[]>('installations')
  const [installs, setInstalls] = useState<Installation[]>(cached ?? [])
  // งานไม่หายจากปฏิทิน/รายการทันทีตอนเปลี่ยนสถานะ — กรองด้วย stable() แสดงผลด้วย live() (ดู lib/useStableView.ts)
  const { snapshot, stable, live } = useStableView<Installation>(installs)
  const [loading, setLoading] = useState(!cached)
  useRestorePageCache<Installation[]>(cached ? null : 'installations', c => { setInstalls(c); setLoading(false) })   // แคชใน localStorage เติมหลัง mount (lib/pageCache.ts)
  const [fetched, setFetched] = useState(false)   // load() รอบแรกจบแล้ว (ตอนยังมีแค่แคช งานที่เพิ่งลงจากบอทอาจยังไม่อยู่ในรายการ)
  const [year, setYear] = useState(new Date().getFullYear())
  const [month, setMonth] = useState(new Date().getMonth())
  const [modal, setModal] = useState<{ mode: 'add' | 'edit'; data: Partial<Installation>; orig?: Installation } | null>(null)   // orig = ค่าตอนเปิดกล่องแก้ (lib/changedOnly)
  const [dayModal, setDayModal] = useState<{ day: number; items: Installation[] } | null>(null)
  const [calView, setCalView] = useState<'month' | 'week' | 'day'>('month')
  const [orderDetail, setOrderDetail] = useState<string | null>(null)   // กดการ์ดนัดหมาย → รายละเอียดออเดอร์ (ป๊อปอัปชุดเดียวกับหน้าภาพรวม)
  const [selDay, setSelDay] = useState(new Date().getDate())   // วันที่ยึดของมุมมองสัปดาห์/วัน
  const [saving, setSaving] = useState(false)
  const [apptDate, setApptDate] = useState('')
  const [apptTime, setApptTime] = useState('9:00')
  const [listFilter, setListFilter] = useState<'all' | string>('all')
  const [zoneFilter, setZoneFilter] = useState<string[]>([])  // โซนติดตั้ง — ชิปชุดเดียวคุมทั้งปฏิทินและรายการด้านล่าง (กดได้หลายโซน · [] = ทุกโซน)
  const [bonusZones, setBonusZones] = useState<string[]>([])      // filter ยอดติดตั้งตามโซน — เลือกพร้อมกันได้หลายโซน ([] = ทุกโซน)
  const [bonusTech, setBonusTech] = useState<string | null>(null)  // filter ยอดติดตั้งตามชนิดช่าง (null = ทุกช่าง)
  const [search, setSearch] = useState('')
  const [nameSugOpen, setNameSugOpen] = useState(false)   // เปิดรายการเดาชื่อลูกค้าในกล่องเพิ่มรายการ
  const [error, setError] = useState('')
  // กล่องยืนยันของเว็บเอง (ไม่ใช้ window.confirm — ดูเหตุผลใน components/ConfirmDialog.tsx)
  const { ask, confirmDialog } = useConfirm()
  const [parsing, setParsing] = useState(false)
  const [printAsk, setPrintAsk] = useState(false)   // ป๊อปอัปถามก่อนปริ้น: ตารางรายการ / ปฏิทิน
  const printCols = usePrintColumns('installations-v2')   // เลือกคอลัมน์ที่จะเอาลงใบปริ้นตารางรายการ
  const [printColStep, setPrintColStep] = useState(false)   // กดตารางรายการแล้ว → ขั้นถัดไปคือเลือกคอลัมน์
  // ตารางรายการที่เห็นอยู่ / เฉพาะงานที่ใกล้ถึงกำหนด (เหลือน้อยกว่า N วัน) — แบบเดียวกับหมวดออเดอร์
  const [printScope, setPrintScope] = useState<'tab' | 'days'>('tab')
  const [printMaxDays, setPrintMaxDays] = useState(3)
  const [quoteDragOver, setQuoteDragOver] = useState(false)   // ลาก PDF ใบเสนอราคามาวางในกล่องเพิ่มรายการติดตั้ง
  const [parseError, setParseError] = useState('')
  const [actionMenu, setActionMenu] = useState<{ id: string; rect: DOMRect } | null>(null)   // rect ของปุ่ม ··· (AnchoredMenu พลิกขึ้นเองถ้าชิดขอบล่าง)
  const [editNote, setEditNote] = useState<{ id: string; value: string } | null>(null)
  const [editAppt, setEditAppt] = useState<{ id: string; date: string; time: string } | null>(null)
  // รายการสินค้าของออเดอร์ต้นทาง (เฉพาะแถวที่ sync มาจากหมวดออเดอร์) — key = source_order_id
  const [orderItems, setOrderItems] = useState<Record<string, RawItem[]>>({})
  // ข้อมูลอื่นของออเดอร์ต้นทาง (ยอด/ชำระ/แอดมิน/สถานะ...) — โชว์อย่างเดียว แก้ที่หมวดออเดอร์
  const [orderMeta, setOrderMeta] = useState<Record<string, OrderMeta>>({})
  // ปุ่ม "คอลัมน์" — ชุดคอลัมน์/ลำดับเดียวกับแท็บงานติดตั้งในหมวดออเดอร์ (INSTALL_COLUMNS)
  const [hiddenCols, setHiddenCols] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('inst_hidden_cols') ?? '[]') } catch { return [] }
  })
  const [openColMenu, setOpenColMenu] = useState(false)
  const showCol = (id: string) => !hiddenCols.includes(id)
  const toggleCol = (id: string) => setHiddenCols(prev => {
    const next = prev.includes(id) ? prev.filter(v => v !== id) : [...prev, id]
    try { localStorage.setItem('inst_hidden_cols', JSON.stringify(next)) } catch {}
    return next
  })
  // ตัวกรอง/เรียงที่หัวคอลัมน์ — แบบเดียวกับหมวดออเดอร์ (components/ListFilters.tsx)
  const oeOfRow = (ins: Installation) => (ins.source_order_id ? orderMeta[ins.source_order_id] : undefined)
  const filterDefs: FilterDef<Installation>[] = [
    { id: 'days', label: 'วันผลิตที่เหลือ', kind: 'date', get: ins => oeOfRow(ins)?.deadline ?? apptYmd(ins.appointment_datetime) },
    { id: 'deadline', label: 'วันที่นัดหมาย', kind: 'date', get: ins => ins.appointment_datetime },
    { id: 'work', label: 'งาน', kind: 'pick', get: ins => ins.work_type },
    { id: 'print', label: 'ปริ้น', kind: 'bool', get: ins => oeOfRow(ins)?.printed_at, yes: 'ปริ้นแล้ว', no: 'ยังไม่ปริ้น' },
    { id: 'serial', label: 'Serial', kind: 'text', get: ins => ins.serial_no },
    { id: 'customer', label: 'ลูกค้า', kind: 'text', get: ins => ins.customer_real_name || ins.customer_id },
    { id: 'platform', label: 'แพลตฟอร์ม', kind: 'pick', get: ins => ins.platform },
    { id: 'total', label: 'ยอดทั้งหมด', kind: 'num', get: ins => oeOfRow(ins)?.price },
    { id: 'payment', label: 'ชำระ', kind: 'pick', get: ins => oeOfRow(ins)?.payment_status },
    { id: 'paid', label: 'ชำระแล้ว', kind: 'num', get: ins => oeOfRow(ins)?.paid_amount },
    { id: 'assigned', label: 'ลงออเดอร์', kind: 'pick', get: ins => oeOfRow(ins)?.order_assigned },
    { id: 'admin', label: 'แอดมิน', kind: 'pick', get: ins => oeOfRow(ins)?.admin_name || ins.entered_by },
    { id: 'status', label: 'สถานะงาน', kind: 'pick', get: ins => oeOfRow(ins)?.order_status },
    { id: 'done', label: 'งานเสร็จ', kind: 'bool', get: ins => oeOfRow(ins)?.is_urgent, yes: 'งานเสร็จ', no: 'ยังไม่เสร็จ' },
    { id: 'installed', label: 'ติดตั้ง', kind: 'pick', get: ins => { const oe = oeOfRow(ins); return oe ? (oe.install_status || (oe.is_dropoff ? 'ติดตั้งแล้ว' : '')) : '' } },
    { id: 'inststatus', label: 'สถานะ', kind: 'pick', get: ins => ins.installation_status },
    { id: 'created', label: 'วันที่สร้าง', kind: 'date', get: ins => oeOfRow(ins)?.entry_date ?? oeOfRow(ins)?.created_at ?? ins.created_at },
    { id: 'province', label: 'จังหวัด', kind: 'pick', get: ins => ins.province },
    { id: 'zone', label: 'โซน', kind: 'pick', get: ins => ins.install_zone },
    { id: 'insttech', label: 'ช่างติดตั้ง', kind: 'pick', get: ins => ins.technician_type },
    { id: 'tech', label: 'ช่างเย็บ', kind: 'pick', get: ins => oeOfRow(ins)?.technician },
    { id: 'updated', label: 'แก้ไขล่าสุด', kind: 'date', get: ins => ins.updated_at },
  ]
  const cf = useColumnFilters(filterDefs)
  // popup แก้รายการสินค้า (แบบเดียวกับหมวดออเดอร์) — บันทึกกลับไปที่ order_entries ต้นทาง
  // fee = แถว "+ ค่าติดตั้ง" ท้ายรายการ (ช่อง install_fee ของออเดอร์ต้นทาง) — orig ไว้เทียบว่าแก้ไหม
  const [itemsModal, setItemsModal] = useState<{ orderId: string; items: RawItem[]; instId: string; fee?: { val: string; orig: string }; disc?: { val: string; orig: string }; inline?: boolean } | null>(null)
  // คำแนะนำในช่องรายการสินค้า = คำที่เคยลงในออเดอร์ที่โหลดอยู่ (ไม่ดึงฐานเพิ่ม)
  const itemSuggest = useMemo(() => buildItemSuggestions(Object.values(orderItems)), [orderItems])
  const [itemsPasteText, setItemsPasteText] = useState('')
  const [itemsParsing, setItemsParsing] = useState(false)
  const [itemsError, setItemsError] = useState('')
  const [itemsShowAll, setItemsShowAll] = useState(false)   // ปุ่ม "ทุกช่อง" ในป๊อปอัปรายการ (แบบเดียวกับหมวดออเดอร์)
  const [editWork, setEditWork] = useState<{ id: string; value: string } | null>(null)  // แก้รายละเอียดงานของแถวที่เพิ่มเอง
  // แก้ช่องของ "ใบออเดอร์ต้นทาง" ตรงตาราง (id = source_order_id) — คู่กับ saveOrder()
  const [oeEdit, setOeEdit] = useState<{ id: string; field: string; val: string } | null>(null)
  const [editDoneAt, setEditDoneAt] = useState<string | null>(null)   // จิ้มแก้วัน-เวลางานเสร็จ (order id)
  // ลำดับแถวของตารางรายการ — คำนวณตอนโหลดแล้วตรึงไว้ (เหมือนหมวดออเดอร์ แถวจะได้ไม่กระโดดตอนติ๊กงานเสร็จ)
  const [sortOrder, setSortOrder] = useState<string[]>([])
  // หน้ายอดติดตั้ง — สรุปยอด+โบนัสช่างรายเดือน (สูตรเดียวกับชีท "ยอดติดตั้ง")
  const [bonusModal, setBonusModal] = useState(false)
  const [bonusMonth, setBonusMonth] = useState(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })
  const [techCount, setTechCount] = useState(3)
  useEffect(() => {
    const saved = parseInt(localStorage.getItem('install_tech_count') ?? '', 10)
    if (saved > 0) setTechCount(saved)
  }, [])
  // สรุปงานติดตั้ง — ข้อความอัพเดตงานล่วงหน้าไว้ส่งไลน์ทีมช่าง (แก้ในกล่องก่อนคัดลอกได้)
  const [summaryModal, setSummaryModal] = useState(false)
  const [summaryZone, setSummaryZone] = useState<string[]>([])
  const [summaryText, setSummaryText] = useState('')
  const [summaryCopied, setSummaryCopied] = useState(false)

  const load = async () => {
    const { data, error: err } = await fetchAllRows<Installation>(() =>
      supabase.from('installations').select('*')
        .order('appointment_datetime', { ascending: false, nullsFirst: false })   // ‼️ ยังไม่ได้นัดวัน = ท้ายรายการ (ไม่ใช่บนสุด)
        .order('id', { ascending: true }))
    if (err) { setError(`โหลดข้อมูลไม่ได้: ${err.message}`); setLoading(false); setFetched(true); return }   // โหลดพลาด = คงตารางเดิมไว้ (เดิมทับด้วยข้อมูลครึ่งๆ กลางๆ/ว่าง แล้วจำลงแคชด้วย)
    let rows = data
    // งานวัดหน้างานที่เลยวันนัดไปแล้ว → เลื่อนสถานะเป็น "วัดหน้างานแล้ว" อัตโนมัติ
    const now = Date.now()
    const overdue = rows.filter(r =>
      (r.installation_status === 'วัดหน้างาน' ||
        (r.work_type === 'งานวัดหน้างาน' && ['รอนัดหมาย', 'นัดหมายแล้ว'].includes(r.installation_status)))
      && r.appointment_datetime && new Date(r.appointment_datetime).getTime() < now)
    if (overdue.length) {
      const ids = overdue.map(r => r.id)
      await instUpdate({ installation_status: 'วัดหน้างานแล้ว' }).in('id', ids)
      rows = rows.map(r => ids.includes(r.id) ? { ...r, installation_status: 'วัดหน้างานแล้ว' } : r)
    }
    setPageCache('installations', rows)
    setInstalls(rows)
    snapshot(rows)   // ตั้งจุดอ้างอิงใหม่ → งานที่เพิ่งเปลี่ยนสถานะค้างไว้ ออกจากปฏิทิน/รายการตอนนี้
    setLoading(false)
    setFetched(true)
    // ดึงรายการสินค้าจากออเดอร์ต้นทางมาโชว์ในคอลัมน์ "รายการ"
    const orderIds = rows.map(r => r.source_order_id).filter((v): v is string => !!v)
    if (orderIds.length) {
      // ทีละก้อน (lib/fetchByIds.ts) — เดิมขอ id ทุกใบในคำขอเดียว งานสะสมเยอะแล้ว URL ยาวเกิน คำขอพังเงียบ
      // ยังไม่รัน sql/add_order_discount.sql → ดึงแบบไม่มีส่วนลด
      let withFee = await fetchByIds<OrderMeta>(orderIds, ids => supabase.from('order_entries')
        .select(`${ORDER_META_COLS}, install_fee, discount`).in('id', ids))
      if (withFee.error) withFee = await fetchByIds<OrderMeta>(orderIds, ids => supabase.from('order_entries')
        .select(`${ORDER_META_COLS}, install_fee`).in('id', ids))
      // ยังไม่ได้รัน sql/add_order_fees.sql (ไม่มีคอลัมน์ install_fee) → ดึงแบบเดิม
      const oes: unknown[] | null = withFee.error
        ? (await fetchByIds<OrderMeta>(orderIds, ids => supabase.from('order_entries').select(ORDER_META_COLS).in('id', ids))).data
        : withFee.data
      const map: Record<string, RawItem[]> = {}
      const metaMap: Record<string, OrderMeta> = {}
      for (const oe of (oes ?? []) as OrderMeta[]) {
        if (Array.isArray(oe.items) && oe.items.length) map[oe.id] = oe.items
        metaMap[oe.id] = oe
      }
      setOrderItems(map)
      setOrderMeta(metaMap)
      setSortOrder(computeRowOrder(rows, metaMap))
    } else {
      setSortOrder(computeRowOrder(rows, {}))
    }
  }


  useEffect(() => { load() }, [])
  const resync = useResync(load)   // เปิดค้าง/คอมพัก/เน็ตหลุด → ดึงส่วนที่พลาดกลับมา (lib/useResync.ts)

  // มาจากลิงก์ที่บอทไลน์ส่งหลังลงนัด /installations?focus=<id> → ล้างตัวกรองให้แถวโผล่ เลื่อนไปหาแล้วกระพริบแถวนั้น (แบบเดียวกับ /claims?focus=)
  const [flashId, setFlashId] = useState<string | null>(null)
  const refocus = useRef<string | null>(null)   // งานที่ต้องเลื่อนตามอีกรอบหลังโหลดครบ
  // ดึงเฉพาะงานที่ลิงก์ชี้มาก่อนเลย ไม่รอ load() ทั้งตาราง — เดิมต้องรอโหลดทุกงานเสร็จถึงจะเลื่อน (user บอกช้า 13ต.ค.69)
  useEffect(() => {
    const want = new URLSearchParams(window.location.search).get('focus')
    if (!want) return
    supabase.from('installations').select('*').eq('id', want).maybeSingle().then(({ data }) => {
      if (data) setInstalls(prev => prev.some(i => i.id === data.id) ? prev : [data as Installation, ...prev])
    })
  }, [])
  useEffect(() => {
    const want = new URLSearchParams(window.location.search).get('focus')
    if (!want) return
    if (!installs.some(r => r.id === want)) {
      if (!fetched) return
      window.history.replaceState(null, '', window.location.pathname)
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setError('ไม่พบงานติดตั้งใบนี้ (อาจถูกลบไปแล้ว)')
      return
    }
    window.history.replaceState(null, '', window.location.pathname)
    setListFilter('all'); setZoneFilter([]); setSearch(''); cf.clearFilters()
    if (!(fetched && sortOrder.length)) refocus.current = want   // ตารางยังโหลด/จัดลำดับไม่จบ → จบแล้วต้องตามไปอีกรอบ (effect ถัดไป)
    setFlashId(want)
  }, [fetched, installs])   // eslint-disable-line react-hooks/exhaustive-deps
  // โหลดทั้งตารางเสร็จและจัดลำดับแล้ว → แถวอยู่ที่จริงของมัน เลื่อนไปหาและกระพริบใหม่อีกรอบ
  useEffect(() => {
    const id = refocus.current
    if (!id || !fetched || !sortOrder.length) return
    refocus.current = null
    setFlashId(null)
    setTimeout(() => setFlashId(id), 80)
  }, [fetched, sortOrder])
  useEffect(() => {
    if (!flashId) return
    // ‼️ แถว/การ์ดอาจย้ายที่หลังเลื่อนไปแล้ว (ตารางโหลดครบ → จัดลำดับ/ตัวกรองทำงาน) จนหลุดนอกจอ (user เจอ 13ต.ค.69)
    //    → ตามไปตลอดช่วงที่กระพริบ: หลุดจากกลางจอเมื่อไหร่ เลื่อนกลับเข้ามาใหม่
    let first = true
    const follow = () => {
      const el = document.querySelector(`[data-inst-row="${flashId}"]`)
      if (!el) return
      const r = el.getBoundingClientRect()
      if (first || r.top < 70 || r.bottom > window.innerHeight - 50) el.scrollIntoView({ behavior: first ? 'smooth' : 'auto', block: 'center' })
      first = false
    }
    const t0 = setTimeout(follow, 50)
    const iv = setInterval(follow, 400)
    const t1 = setTimeout(() => setFlashId(null), 3600)
    return () => { clearTimeout(t0); clearInterval(iv); clearTimeout(t1) }
  }, [flashId])

  // แก้ที่หมวดออเดอร์ → ตารางในหน้านี้ขยับตามทันที (sync สองทางแบบเห็นผลเลย ไม่ต้องรีเฟรช)
  useEffect(() => {
    const ch = supabase
      .channel('installations_order_live')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'order_entries' }, payload => {
        const row = payload.new as OrderMeta & { items?: RawItem[] | null }
        setOrderMeta(m => (m[row.id] ? { ...m, [row.id]: { ...m[row.id], ...row } } : m))
        if (Array.isArray(row.items)) setOrderItems(m => (m[row.id] ? { ...m, [row.id]: row.items as RawItem[] } : m))
      })
      // แถวปฏิทินถูกแก้จากที่อื่น (เช่น หมวดออเดอร์เปลี่ยนโซน/ช่าง) → กลืนค่าใหม่เข้าตาราง
      // ‼️ merge อย่างเดียว ไม่ load() ใหม่ ไม่งั้นการแก้ในหน้านี้เองจะรีโหลดวนและแถวกระโดดออกจากรายการ
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'installations' }, payload => {
        const row = payload.new as Installation
        setInstalls(prev => prev.map(i => i.id === row.id ? { ...i, ...row } : i))
      })
      // ‼️ 11ต.ค.69 เดิมฟังแค่ UPDATE → งานที่เครื่องอื่น/บอทไลน์เพิ่มหรือลบ ไม่ขึ้น/ไม่หายจนกว่าจะรีเฟรช
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'installations' }, payload => {
        const row = payload.new as Installation
        setInstalls(prev => prev.some(i => i.id === row.id) ? prev : [row, ...prev])
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'installations' }, payload => {
        const gone = (payload.old as { id?: string }).id
        if (gone) setInstalls(prev => prev.filter(i => i.id !== gone))
      })
      .subscribe(resyncOnReconnect(resync))
    return () => { supabase.removeChannel(ch) }
  }, [])

  // รัน serial จากตัวนับกลาง (lib/serialCounter.ts) — ใบที่ลบไปแล้วเลขไม่ถูกใช้ซ้ำ · ถามเลขจากฐานตอนกดบันทึก (กันชนกับเลขที่ sync มาจากออเดอร์)
  const nextSerial = async () => {
    const { data } = await supabase.from('installations').select('serial_no')
    return pad(await takeSerialNumber('install', [...installs, ...((data ?? []) as { serial_no: string }[])].map(r => r.serial_no)))
  }

  const openAdd = () => {
    setApptDate('')
    setApptTime('9:00')
    setParseError('')
    setNameSugOpen(false)
    ph.begin([], null)
    setModal({ mode: 'add', data: emptyForm() })
  }

  // ทำซ้ำ — เปิดกล่องเพิ่มรายการที่กรอกค่าจากงานเดิมไว้ให้ ตรวจ/แก้ก่อนกดบันทึกเป็นงานใหม่
  // ‼️ ไม่ก๊อป: Serial (รันใหม่ตอนบันทึก) · ใบออเดอร์ที่ผูกไว้ (source_order_id) · รูปหน้างาน
  const duplicateInstall = (ins: Installation) => {
    setActionMenu(null)
    setApptDate(apptYmd(ins.appointment_datetime))
    setApptTime(ins.appointment_datetime ? new Date(ins.appointment_datetime).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : '9:00')
    setParseError('')
    setNameSugOpen(false)
    ph.begin([], null)
    // ตัด id/serial/เวลาสร้างของงานเดิมออก (payload ตอนบันทึกใช้ spread ทั้งก้อน)
    const { id: _id, serial_no: _s, created_at: _c, updated_at: _u, ...rest } = ins
    setModal({ mode: 'add', data: { ...emptyForm(), ...rest, source_order_id: null, photos: [], installation_status: STATUS_BY_TYPE[ins.work_type] ?? 'รอนัดหมาย' } })
  }

  const set = (k: string, v: string | number) => setModal(m => {
    if (!m) return null
    return { ...m, data: { ...m.data, [k]: v } }
  })

  // ‼️ ช่อง "ชื่อลูกค้า" มีช่องเดียว แต่ในฐานมี 2 คอลัมน์ (customer_id = ชื่อไลน์/บัญชี · customer_real_name = ชื่อจริง)
  //    ทุกที่ที่แสดงผลและ sync ไปใบออเดอร์อ่าน customer_real_name ก่อนเสมอ
  //    เดิมช่องนี้เขียนแค่ customer_id → แถวที่มีชื่อจริงอยู่แล้ว แก้ชื่อแล้วไม่ขึ้นที่ไหนเลย (ทั้งปฏิทินและใบออเดอร์)
  //    แก้เป็น: โชว์/แก้ "ชื่อที่ใช้จริง" — มีชื่อจริงอยู่ก็เขียนทับชื่อจริง ไม่มีค่อยเขียน customer_id (ชื่อไลน์ไม่โดนทับ)
  const customerNameKey = (d: Record<string, unknown>) =>
    String(d.customer_real_name ?? '').trim() ? 'customer_real_name' : 'customer_id'
  const setCustomerName = (v: string) => setModal(m => m ? { ...m, data: { ...m.data, [customerNameKey(m.data)]: v } } : m)

  // รูปหน้างาน — ตรรกะทั้งหมดอยู่ในคอมโพเนนต์กลาง components/InstallPhotos.tsx (ใช้ร่วมกับหมวดออเดอร์)
  const ph = useInstallPhotos()

  const closeModal = () => { setModal(null); ph.cancel() }

  // กล่องเพิ่ม/แก้ไข ลักษณะงาน = งานติดตั้ง → ฝังช่องรายการสินค้า (หน้าตาเดียวกับแท็บงานติดตั้งในหมวดออเดอร์) · งานอื่น/ปิดกล่อง → เอาออก
  const modalOpen = !!modal
  const modalWorkType = modal?.data.work_type
  const modalInstId = modal?.data.id
  useEffect(() => {
    if (!modal || modal.data.work_type !== 'งานติดตั้ง') { setItemsModal(m => (m?.inline ? null : m)); return }
    setItemsModal(m => {
      if (m?.inline) return m
      const oid = modal.data.source_order_id || ''
      const fee = oid && orderMeta[oid]?.install_fee != null ? String(orderMeta[oid].install_fee) : ''
      const dc = oid && orderMeta[oid]?.discount != null ? String(orderMeta[oid].discount) : ''
      return { orderId: oid, instId: String(modal.data.id ?? ''), items: oid ? withAutoHooks(orderItems[oid] ?? []) : [], fee: { val: fee, orig: fee }, disc: { val: dc, orig: dc }, inline: true }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modalOpen, modalWorkType, modalInstId])
  const closeItemsModal = () => { setItemsModal(null); setItemsError(''); ph.cancel() }

  // ดรอป PDF ใบเสนอราคา → ดึงข้อความแล้วแปลงกรอกฟอร์มให้เลย (ช่องวางข้อความจากไลน์เอาออกแล้ว 3พ.ย.69)
  const handleQuotePdf = async (file: File) => {
    if (!/\.pdf$/i.test(file.name)) { setParseError('รองรับเฉพาะไฟล์ .pdf'); return }
    setParsing(true)
    setParseError('')
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch('/api/parse-pdf', { method: 'POST', body: fd })
      const json = await res.json()
      if (!res.ok || json.error) throw new Error(json.error || 'อ่านไฟล์ไม่สำเร็จ')
      await parseText(json.text)
    } catch (e) {
      setParseError(e instanceof Error ? e.message : 'อ่านไฟล์ไม่สำเร็จ')
    } finally {
      setParsing(false)
    }
  }

  const parseText = async (text: string) => {
    try {
      const res = await fetch('/api/parse-installation', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'แปลงข้อมูลไม่สำเร็จ')
      const inst = json.inst as Record<string, string | null>
      setModal(m => {
        if (!m) return m
        const next = { ...m.data }
        const fields = ['work_type', 'platform', 'customer_id', 'customer_real_name', 'province', 'phone', 'location_link', 'work_details', 'notes'] as const
        for (const f of fields) {
          if (inst[f]) next[f] = inst[f] as string
        }
        return { ...m, data: next }
      })
      if (inst.appointment_date && /^\d{4}-\d{2}-\d{2}$/.test(inst.appointment_date)) setApptDate(inst.appointment_date)
      if (inst.appointment_time && TIMES.includes(inst.appointment_time)) setApptTime(inst.appointment_time)
    } catch (e) {
      setParseError(e instanceof Error ? e.message : 'แปลงข้อมูลไม่สำเร็จ')
    }
  }

  // บันทึกการแก้ช่องเดียวของงานติดตั้งเข้ากองประวัติ (undo/redo → reload)
  const trackInst = (id: string, patch: Record<string, any>, prev: Record<string, any>, label: string) => {
    recordAction({
      label,
      undo: async () => { await instUpdate(prev).eq('id', id); await load() },
      redo: async () => { await instUpdate(patch).eq('id', id); await load() },
      undoOps: [opUpdate('installations', id, prev)],
      redoOps: [opUpdate('installations', id, patch)],
    })
  }

  const save = async (): Promise<string | null> => {
    if (!modal) return null
    setSaving(true)
    setError('')
    const dt = apptDate && apptTime ? `${apptDate}T${apptTime.padStart(5, '0')}:00+07:00` : modal.data.appointment_datetime
    const d = modal.data
    // ‼️ 3พ.ย.69 เดิมสถานะตั้งต้นตามลักษณะงานอย่างเดียว → เลือก "นัดหมายแล้ว" ในฟอร์มแต่ตารางขึ้น "รอนัดหมาย"
    const baseStatus = d.appointment_status === 'นัดหมายแล้ว' && statusOptions(d.work_type).includes('นัดหมายแล้ว')
      ? 'นัดหมายแล้ว'
      : (STATUS_BY_TYPE[d.work_type ?? ''] ?? d.installation_status)
    const instStatus = (modal.mode === 'add' || INITIAL_STATUSES.includes(d.installation_status ?? '') || normStatus(d.installation_status) === 'นัดหมายแล้ว')
      ? baseStatus
      : d.installation_status
    const payload: Partial<Installation> = { ...d, appointment_datetime: dt, installation_status: instStatus, serial_no: modal.mode === 'add' ? await nextSerial() : d.serial_no, updated_at: new Date().toISOString(), photos: ph.photos }
    // ยังไม่เคยใช้รูปกับรายการนี้ → ไม่ต้องส่งคอลัมน์ photos (เว็บทำงานได้ตามปกติแม้ยังไม่ได้รัน SQL เพิ่มคอลัมน์)
    const hadPhotos = !!installs.find(i => i.id === d.id)?.photos?.length
    if (!ph.photos.length && !hadPhotos) delete payload.photos
    if (!payload.address && !installs.find(i => i.id === d.id)?.address) delete payload.address   // ว่าง → ไม่ส่ง (ยังไม่รัน SQL ก็บันทึกได้)
    const name = (d.customer_real_name || d.customer_id || d.serial_no || '').toString()
    let err
    let savedRow: Installation | null = null
    // แก้: ส่งเฉพาะช่องที่ต่างจากตอนเปิดกล่อง — ไม่ทับสถานะ/วันนัดที่เครื่องอื่น(หรือบอทไลน์)เพิ่งแก้
    const origInst = modal.orig ?? installs.find(i => i.id === d.id)
    const editPatch = modal.mode === 'edit' ? changedOnly(payload, origInst) : payload
    if (modal.mode === 'add') {
      const res = await instInsert(payload).select().single()
      err = res.error
      if (!err && res.data) {
        const saved = res.data
        savedRow = saved as Installation
        recordAction({
          label: `เพิ่มงานติดตั้ง ${name}`,
          undo: async () => { await supabase.from('installations').delete().eq('id', saved.id); await load() },
          redo: async () => { await instInsert(saved); await load() },
          undoOps: [opDelete('installations', saved.id)],
          redoOps: [opInsert('installations', saved)],
        })
      }
    } else {
      const res = await instUpdate(editPatch).eq('id', d.id)
      err = res.error
      if (!err) {
        const orig = installs.find(i => i.id === d.id)
        savedRow = { ...(orig ?? {}), ...editPatch } as Installation
        trackInst(d.id as string, editPatch, prevOf(origInst ?? {}, editPatch), `แก้งานติดตั้ง ${name}`)
      }
    }
    setSaving(false)
    if (err) {
      setError(/photos/.test(err.message) ? photoSaveError(err.message)
        : /address/.test(err.message) ? 'บันทึกที่อยู่ไม่ได้ — ต้องรัน SQL เพิ่มคอลัมน์ก่อน: C:\\Users\\Com\\donnaweb\\sql\\add_installation_address_20261103.sql'
        : `บันทึกไม่สำเร็จ: ${err.message}`)
    } else {
      ph.commit()   // บันทึกผ่านแล้วค่อยลบไฟล์ของรูปที่กดเอาออก (กดยกเลิกกลางทางรูปเดิมจะไม่หาย)
      setModal(null)
      if (savedRow) await linkOrder(savedRow)   // งานติดตั้ง → สร้างใบออเดอร์ให้ฝ่ายผลิต
      if (modal.mode === 'edit' && d.id) await pushToOrder(d.id, editPatch)   // แก้ในปฏิทิน → sync ไปใบออเดอร์
      // งานติดตั้ง: รายการสินค้าที่กรอกในกล่อง → ใบออเดอร์ที่ผูกกัน (งานใหม่เพิ่งได้ใบตอน linkOrder ข้างบน)
      if (savedRow && itemsModal?.inline && savedRow.work_type === 'งานติดตั้ง') {
        const { data: cur } = await supabase.from('installations').select('source_order_id').eq('id', savedRow.id).maybeSingle()
        const oid = cur?.source_order_id as string | undefined
        if (oid) await saveItems({ orderId: oid, instId: savedRow.id })
        else if (itemsModal.items.length) setError('บันทึกงานแล้ว แต่ยังไม่มีใบออเดอร์ให้ลงรายการสินค้า — กดแก้ไขแล้วบันทึกอีกครั้ง')
      }
      load()
      return savedRow?.id ?? null
    }
    return null
  }

  // เปิด popup รายการสินค้าของใบออเดอร์ที่ผูกกับงานติดตั้ง (ช่องรายการในตาราง + ปุ่มในกล่องแก้ไข)
  const openItems = (ins: Installation, orderId: string) => {
    const oe = orderMeta[orderId]
    const fee = oe?.install_fee != null ? String(oe.install_fee) : ''
    ph.begin(ins.photos, ins.id)
    const dc = oe?.discount != null ? String(oe.discount) : ''
    setItemsModal({ orderId, items: withAutoHooks(orderItems[orderId] ?? []), instId: ins.id, fee: { val: fee, orig: fee }, disc: { val: dc, orig: dc } })
    setItemsPasteText('')
    setItemsError('')
  }


  const saveAppt = async (id: string, date: string, time: string) => {
    if (!date) return
    const dt = `${date}T${time.padStart(5, '0')}:00+07:00`
    const now = new Date().toISOString()
    const old = installs.find(i => i.id === id)
    setInstalls(prev => prev.map(i => i.id === id ? { ...i, appointment_datetime: dt, updated_at: now } : i))
    const { error: err } = await instUpdate({ appointment_datetime: dt, updated_at: now }).eq('id', id)
    if (err) { setError(`บันทึกวันนัดไม่สำเร็จ: ${err.message}`); load() }
    else trackInst(id, { appointment_datetime: dt, updated_at: now }, { appointment_datetime: old?.appointment_datetime ?? null, updated_at: old?.updated_at ?? null }, `แก้วันนัดติดตั้ง ${old?.customer_real_name || ''}`)
    if (!err) await pushToOrder(id, { appointment_datetime: dt })   // sync ไปใบออเดอร์ที่ผูกไว้
  }

  // ล้างวันนัด → ช่องวันที่นัดหมายกลับไปขึ้น "รอนัดหมาย" (ตัวเลือกในกล่องแก้วันนัด)
  const clearAppt = async (id: string) => {
    const now = new Date().toISOString()
    const old = installs.find(i => i.id === id)
    setEditAppt(null)
    setInstalls(prev => prev.map(i => i.id === id ? { ...i, appointment_datetime: null, updated_at: now } as unknown as Installation : i))
    const { error: err } = await instUpdate({ appointment_datetime: null, updated_at: now }).eq('id', id)
    if (err) { setError(`ล้างวันนัดไม่สำเร็จ: ${err.message}`); load(); return }
    trackInst(id, { appointment_datetime: null, updated_at: now }, { appointment_datetime: old?.appointment_datetime ?? null, updated_at: old?.updated_at ?? null }, `ยกเลิกวันนัดติดตั้ง ${old?.customer_real_name || ''}`)
    await pushToOrder(id, { appointment_datetime: null })   // sync ไปใบออเดอร์ที่ผูกไว้
  }

  // แปลงข้อความที่วางเป็นรายการสินค้าด้วย AI (endpoint เดียวกับหมวดออเดอร์)
  const parseItems = async () => {
    if (!itemsPasteText.trim()) return
    setItemsParsing(true)
    setItemsError('')
    try {
      const res = await fetch('/api/parse-items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: itemsPasteText }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'แปลงไม่สำเร็จ')
      setItemsModal(m => m ? { ...m, items: data.items } : null)
    } catch (e: unknown) {
      setItemsError(e instanceof Error ? e.message : 'เกิดข้อผิดพลาด')
    } finally {
      setItemsParsing(false)
    }
  }

  const saveItems = async (target?: { orderId: string; instId: string }): Promise<boolean> => {
    if (!itemsModal) return false
    const orderId = target?.orderId ?? itemsModal.orderId
    const instId = target?.instId ?? itemsModal.instId
    // เก็บกระดูมที่คำนวณได้ (ม่านลอนเทป) ลงฐานด้วย ให้ตรงกับที่โชว์ในตาราง
    const newItems = itemsModal.items.length > 0 ? withAutoHooks(itemsModal.items) : null
    const now = new Date().toISOString()
    // สั่งนอกในรายการ → ลงคอลัมน์สั่งนอกของออเดอร์ต้นทาง + ประทับเวลาเมื่อข้อความเปลี่ยน
    const itemsOut = itemsOutsourceText(itemsModal.items)
    let outUpdates = {}
    let outChanged = false
    if (itemsOut) {
      const { data: cur } = await supabase.from('order_entries').select('outsource').eq('id', orderId).single()
      if (itemsOut !== (cur?.outsource ?? '')) { outUpdates = { outsource: itemsOut, outsource_at: now }; outChanged = true }
    }
    // ค่าติดตั้ง — ส่งเฉพาะตอนแก้ (ยังไม่รัน sql/add_order_fees.sql ก็บันทึกรายการได้ปกติ)
    const fee = itemsModal.fee
    const feePatch: { install_fee?: number | null; discount?: number | null } = fee && fee.val.trim() !== fee.orig ? { install_fee: fee.val.trim() === '' ? null : Number(fee.val) } : {}
    const disc = itemsModal.disc
    if (disc && disc.val.trim() !== disc.orig) feePatch.discount = disc.val.trim() === '' ? null : Number(disc.val)
    const { error: err } = await oeUpdate({ items: newItems, updated_at: now, ...outUpdates, ...feePatch }).eq('id', orderId)
    if (err) { setError(`บันทึกรายการไม่สำเร็จ: ${err.message}`); return false }
    if (Object.keys(feePatch).length) setOrderMeta(prev => prev[orderId] ? { ...prev, [orderId]: { ...prev[orderId], ...feePatch } } : prev)
    // รูปหน้างานผูกกับแถวงานติดตั้ง (ตาราง installations) ไม่ใช่ตัวออเดอร์ — บันทึกพร้อมกันตอนกดบันทึกรายการ
    // (ช่องรายการในกล่องเพิ่ม/แก้ไข — รูปบันทึกไปกับ save() แล้ว)
    if (!itemsModal.inline) {
      const hadPhotos = !!installs.find(i => i.id === instId)?.photos?.length
      // ไม่ได้แตะรูป → ไม่เขียนทับ (รูปที่เครื่องอื่นเพิ่มระหว่างเปิดหน้าต่างค้างไว้จะไม่หาย)
      if (ph.isDirty() && (ph.photos.length || hadPhotos)) {
        const { error: pErr } = await instUpdate({ photos: ph.photos, updated_at: now }).eq('id', instId)
        if (pErr) { setError(photoSaveError(pErr.message)); return false }
        setInstalls(prev => prev.map(i => i.id === instId ? { ...i, photos: ph.photos } : i))
      }
      ph.commit()   // ลบไฟล์ของรูปที่เอาออก หลังบันทึกผ่านแล้ว
    }
    // สั่งนอกเปลี่ยน → sync ไปหมวดสั่งซื้อด้วย
    if (outChanged) {
      const { data: oe } = await supabase.from('order_entries').select('customer_name, order_number').eq('id', orderId).single()
      await syncOutsourcePO(orderId, oe?.customer_name, oe?.order_number, itemsOut, itemsModal.items)
    }
    setOrderItems(prev => {
      const next = { ...prev }
      if (newItems) next[orderId] = newItems
      else delete next[orderId]
      return next
    })
    setItemsModal(null)
    setItemsError('')
    return true
  }

  // แถวที่เพิ่มเองไม่มีออเดอร์ต้นทาง → แก้รายละเอียดงานตรงคอลัมน์รายการ
  const saveWork = async (id: string, value: string) => {
    setEditWork(null)
    const now = new Date().toISOString()
    const old = installs.find(i => i.id === id)
    setInstalls(prev => prev.map(i => i.id === id ? { ...i, work_details: value, updated_at: now } : i))
    const { error: err } = await instUpdate({ work_details: value, updated_at: now }).eq('id', id)
    if (err) { setError(`บันทึกรายละเอียดงานไม่สำเร็จ: ${err.message}`); load() }
    else trackInst(id, { work_details: value, updated_at: now }, { work_details: old?.work_details ?? null, updated_at: old?.updated_at ?? null }, `แก้รายละเอียดงานติดตั้ง ${old?.customer_real_name || ''}`)
    if (!err) await pushToOrder(id, { work_details: value })   // sync ไปใบออเดอร์ที่ผูกไว้
  }

  const saveNote = async (id: string, value: string) => {
    setEditNote(null)
    const now = new Date().toISOString()
    const old = installs.find(i => i.id === id)
    setInstalls(prev => prev.map(i => i.id === id ? { ...i, notes: value, updated_at: now } : i))
    const { error: err } = await instUpdate({ notes: value, updated_at: now }).eq('id', id)
    if (err) { setError(`บันทึกหมายเหตุไม่สำเร็จ: ${err.message}`); load() }
    else trackInst(id, { notes: value, updated_at: now }, { notes: old?.notes ?? null, updated_at: old?.updated_at ?? null }, `แก้หมายเหตุติดตั้ง ${old?.customer_real_name || ''}`)
    if (!err) await pushToOrder(id, { notes: value })   // sync ไปใบออเดอร์ที่ผูกไว้
  }

  const updateStatus = async (id: string, status: string) => {
    const now = new Date().toISOString()
    const old = installs.find(i => i.id === id)
    setInstalls(prev => prev.map(i => i.id === id ? { ...i, installation_status: status, updated_at: now } : i))
    const { error: err } = await instUpdate({ installation_status: status, updated_at: now }).eq('id', id)
    if (err) { setError(`อัพเดทสถานะไม่สำเร็จ: ${err.message}`); load() }
    else trackInst(id, { installation_status: status, updated_at: now }, { installation_status: old?.installation_status ?? null, updated_at: old?.updated_at ?? null }, `แก้สถานะติดตั้ง ${old?.customer_real_name || ''}`)
    if (!err) await pushToOrder(id, { installation_status: status })   // sync ไปใบออเดอร์ที่ผูกไว้
  }

  // คอลัมน์ "งาน" — เปลี่ยนลักษณะงานตรงตาราง สถานะที่ใช้ไม่ได้กับงานใหม่จะรีเซ็ตให้เป็นสถานะตั้งต้น
  const updateWorkType = async (id: string, wt: string) => {
    const now = new Date().toISOString()
    const old = installs.find(i => i.id === id)
    const cur = normStatus(old?.installation_status)
    const patch: { work_type: string; updated_at: string; installation_status?: string } = { work_type: wt, updated_at: now }
    if (!statusOptions(wt).includes(cur)) patch.installation_status = STATUS_BY_TYPE[wt] ?? 'รอนัดหมาย'
    setInstalls(prev => prev.map(i => i.id === id ? { ...i, ...patch } : i))
    const { error: err } = await instUpdate(patch).eq('id', id)
    if (err) { setError(`อัพเดทลักษณะงานไม่สำเร็จ: ${err.message}`); load(); return }
    trackInst(id, patch, prevOf(old ?? {}, patch), `แก้ลักษณะงานติดตั้ง ${old?.customer_real_name || old?.customer_id || ''}`)
    if (old) await linkOrder({ ...old, ...patch })
  }

  // แก้ช่องไหนในปฏิทิน → แก้ช่องเดียวกันในใบออเดอร์ที่ผูกกันไว้ (sync สองทาง)
  const pushToOrder = async (id: string, patch: Record<string, unknown>) => {
    const row = installs.find(i => i.id === id)
    if (!row?.source_order_id) return
    const orderPatch = orderPatchFromInstall(patch, { ...row, ...patch } as Installation)
    if (!Object.keys(orderPatch).length) return
    const { error: err } = await oeUpdate({ ...orderPatch, updated_at: new Date().toISOString() }).eq('id', row.source_order_id)
    if (err) setError(`อัพเดทใบออเดอร์ที่ผูกไว้ไม่สำเร็จ: ${err.message}`)
  }

  // ===== แก้ช่องที่เป็นข้อมูลของใบออเดอร์ (order_entries) ตรงตารางในหน้านี้ =====
  // ‼️ คอลัมน์พวกนี้เดิมโชว์อย่างเดียว ตอนนี้แก้ได้เหมือนแท็บงานติดตั้งในหมวดออเดอร์ (ตรรกะเดียวกับ OrderWorkspace)
  //    ช่องที่ปฏิทินก็มีของตัวเอง (ยอด/ชำระ/แอดมิน) เขียนลง installations ให้ด้วย ไม่งั้น 2 ฝั่งโชว์คนละค่า
  const INST_MIRROR: Record<string, string> = { price: 'price', payment_status: 'payment_status', admin_name: 'entered_by' }

  const saveOrder = async (orderId: string, patch: Record<string, unknown>, label: string) => {
    setOeEdit(null)
    const oe = orderMeta[orderId]
    const now = new Date().toISOString()
    const full = { ...patch, updated_at: now }
    const prev = prevOf((oe ?? {}) as Record<string, unknown>, patch)   // ค่าเดิมเฉพาะช่องที่แก้ (ไม่แตะ updated_at ตอนย้อน)
    setOrderMeta(m => (m[orderId] ? { ...m, [orderId]: { ...m[orderId], ...full } as OrderMeta } : m))
    const { error: err } = await oeUpdate(full).eq('id', orderId)
    if (err) { setError(`บันทึกใบออเดอร์ไม่สำเร็จ: ${err.message}`); load(); return false }

    // สถานะงาน → sync กระดานงาน + เก็บประวัติสถานะ (เหมือนหมวดออเดอร์)
    if (typeof patch.order_status === 'string' && patch.order_status) {
      if (patch.order_status !== 'รอดำเนินการ') await syncWorkStatus(oe?.order_number, oe?.customer_name, patch.order_status, now)
      const hist = Array.isArray(oe?.status_history) ? oe!.status_history! : []
      if (!hist.length || hist[hist.length - 1]?.status !== patch.order_status) {
        const next = [...hist, { status: patch.order_status, at: now }]
        const { error: hErr } = await oeUpdate({ status_history: next }).eq('id', orderId)
        if (!hErr) setOrderMeta(m => (m[orderId] ? { ...m, [orderId]: { ...m[orderId], status_history: next } } : m))
      }
    }

    // ช่องที่ปฏิทินเก็บของตัวเองไว้ด้วย → เขียนให้ตรงกัน
    const inst = installs.find(i => i.source_order_id === orderId)
    const instPatch: Record<string, unknown> = {}
    for (const [oKey, iKey] of Object.entries(INST_MIRROR)) {
      if (Object.prototype.hasOwnProperty.call(patch, oKey)) instPatch[iKey] = patch[oKey] ?? ''
    }
    // คอลัมน์ติดตั้ง → สถานะในปฏิทิน (ติดตั้งแล้ว = ติดตั้งเสร็จ ถึงจะนับในยอดติดตั้ง)
    if (Object.prototype.hasOwnProperty.call(patch, 'install_status'))
      Object.assign(instPatch, installPatchFromOrder({ install_status: patch.install_status }, { install_status: patch.install_status as string | null }))
    if (inst && Object.keys(instPatch).length) {
      instPatch.updated_at = now
      setInstalls(p => p.map(i => i.id === inst.id ? { ...i, ...instPatch } as Installation : i))
      await instUpdate(instPatch).eq('id', inst.id)
    }

    recordAction({
      label,
      undo: async () => { await oeUpdate(prev).eq('id', orderId); await load() },
      redo: async () => { await oeUpdate(full).eq('id', orderId); await load() },
      undoOps: [opUpdate('order_entries', orderId, prev)],
      redoOps: [opUpdate('order_entries', orderId, full)],
    })
    return true
  }

  // ช่องตัวเลข/ข้อความของใบออเดอร์ (จิ้มแล้วพิมพ์ทับ)
  const saveOrderNum = async (orderId: string, field: 'price' | 'paid_amount' | 'deposit', val: string) => {
    const num = parseMoney(val)
    if (num === undefined) return   // อ่านไม่ออก (พิมพ์อะไรที่ไม่ใช่ตัวเลข) → ไม่บันทึก ปล่อยยอดเดิมไว้
    const oe = orderMeta[orderId]
    // กรอก "ชำระแล้ว" → คำนวณยอดที่เหลือ (ชำระหลังติดตั้ง) ให้เลย — กติกาเดียวกับหมวดออเดอร์
    const extra = field === 'paid_amount' && oe?.price != null && num != null
      ? { deposit: Math.max(0, Number(oe.price) - num) } : {}
    await saveOrder(orderId, { [field]: num, ...extra }, `แก้ยอดออเดอร์ ${oe?.customer_name || ''}`)
  }
  const saveOrderText = async (orderId: string, field: 'address' | 'entry_date', val: string) =>
    saveOrder(orderId, { [field]: val || null }, `แก้ข้อมูลออเดอร์ ${orderMeta[orderId]?.customer_name || ''}`)

  // ชำระ — มัดจำ50%/ชำระครบ ลงยอดให้เลย (กติกาเดียวกับหมวดออเดอร์)
  const saveOrderPayment = async (orderId: string, val: string) => {
    const oe = orderMeta[orderId]
    const patch: Record<string, unknown> = { payment_status: val }
    if (val === 'มัดจำ50%' && oe?.price) { patch.deposit = oe.price / 2; patch.paid_amount = oe.price / 2 }
    else if (val === 'มัดจำ') { patch.deposit = null; patch.paid_amount = null }
    else if (val === 'ชำระครบ' && oe?.price) { patch.deposit = null; patch.paid_amount = oe.price }
    else if (val === 'ยังไม่ชำระ') { patch.deposit = null; patch.paid_amount = null }
    await saveOrder(orderId, patch, `แก้การชำระ ${oe?.customer_name || ''}`)
  }

  // งานเสร็จ (ติ๊ก) — งานติดตั้งเสร็จแล้วสถานะไป "รอติดตั้ง"
  const toggleOrderDone = async (orderId: string, checked: boolean) => {
    const now = new Date().toISOString()
    await saveOrder(orderId, checked
      ? { is_urgent: true, order_status: 'รอติดตั้ง', done_at: now }
      : { is_urgent: false, order_status: 'รอดำเนินการ', done_at: null },
      `${checked ? 'ติ๊ก' : 'เอาติ๊กออก'}งานเสร็จ ${orderMeta[orderId]?.customer_name || ''}`)
  }

  // คอลัมน์ "ติดตั้ง" — ติดตั้งแล้ว/ติดตั้ง50% (50% = ล้างวันนัดรอนัดใหม่ เหมือนหมวดออเดอร์)
  // ติดตั้งแล้ว = สถานะงานไป "ติดตั้งแล้ว" (เก็บเป็น จัดส่งแล้ว) + ถือว่างานเสร็จ ไปด้วยกันทั้งสองช่อง
  const installedPatch = (orderId: string): Record<string, unknown> => {
    const oe = orderMeta[orderId]
    return { install_status: 'ติดตั้งแล้ว', is_dropoff: true, order_status: 'จัดส่งแล้ว', is_urgent: true, done_at: oe?.done_at || new Date().toISOString() }
  }
  const saveOrderInstallStatus = async (orderId: string, val: string) => {
    const patch: Record<string, unknown> = val === 'ติดตั้งแล้ว' ? installedPatch(orderId) : { install_status: val || null, is_dropoff: false }
    if (val === 'ติดตั้ง50%') patch.deadline = null
    await saveOrder(orderId, patch, `แก้สถานะติดตั้ง ${orderMeta[orderId]?.customer_name || ''}`)
  }

  const toggleOrderRail = async (orderId: string, checked: boolean) => {
    const now = new Date().toISOString()
    await saveOrder(orderId, { rail_packed: checked, rail_packed_at: checked ? now : null },
      `${checked ? 'ติ๊ก' : 'เอาติ๊กออก'}สถานะราง ${orderMeta[orderId]?.customer_name || ''}`)
  }

  // แก้วัน-เวลา "งานเสร็จ" ที่ประทับไว้
  const saveDoneAt = async (orderId: string, local: string) => {
    setEditDoneAt(null)
    if (!local) return
    const iso = new Date(local).toISOString()
    await saveOrder(orderId, { done_at: iso }, `แก้เวลางานเสร็จ ${orderMeta[orderId]?.customer_name || ''}`)
  }

  // ช่องของแถวปฏิทินเอง (เบอร์/จังหวัด/ลิงก์แผนที่/แพลตฟอร์ม) — บันทึกแล้ว sync ไปใบออเดอร์
  const saveInstField = async (id: string, field: keyof Installation, value: string) => {
    setOeEdit(null)
    const now = new Date().toISOString()
    const old = installs.find(i => i.id === id)
    const patch = { [field]: value, updated_at: now } as Partial<Installation>
    setInstalls(prev => prev.map(i => i.id === id ? { ...i, ...patch } : i))
    const { error: err } = await instUpdate(patch).eq('id', id)
    if (err) { setError(`บันทึกไม่สำเร็จ: ${err.message}`); load(); return }
    trackInst(id, patch, prevOf(old ?? {}, patch), `แก้ข้อมูลงานติดตั้ง ${old?.customer_real_name || ''}`)
    await pushToOrder(id, { [field]: value })
  }

  // ติ๊กช่องปริ้นเอง — ไม่แตะ updated_at (ไม่ใช่การแก้เนื้อออเดอร์) เหมือนหมวดออเดอร์
  const togglePrinted = async (orderId: string, printed: boolean) => {
    const val = printed ? new Date().toISOString() : null
    setOrderMeta(m => (m[orderId] ? { ...m, [orderId]: { ...m[orderId], printed_at: val } } : m))
    const { error: err } = await oeUpdate({ printed_at: val }).eq('id', orderId)
    if (err) { setError(`บันทึกสถานะปริ้นไม่สำเร็จ: ${err.message}`); load() }
  }

  // ‼️ ยอดเงิน/สถานะชำระของงานที่มีใบออเดอร์ ให้ยึดใบออเดอร์เป็นหลักเสมอ
  //    (ช่อง price/payment_status ในตาราง installations เป็นสำเนาเก่า ไม่ได้อัปเดตทุกครั้งที่แก้ในหมวดออเดอร์
  //     — ตรวจแล้วเพี้ยน 47 จาก 72 แถว ทำให้หน้า "ยอดติดตั้ง" กับตารางรายการโชว์คนละค่า)
  const priceOf = (ins: Installation) => {
    const oe = ins.source_order_id ? orderMeta[ins.source_order_id] : undefined
    return Number(oe?.price ?? ins.price ?? 0)
  }
  const payOf = (ins: Installation) => {
    const oe = ins.source_order_id ? orderMeta[ins.source_order_id] : undefined
    return oe?.payment_status || ins.payment_status || ''
  }

  const hasRailItems = (orderId?: string | null) =>
    !!orderId && (orderItems[orderId] ?? []).some(it => typeof it.type === 'string' && it.type.startsWith('ราง'))

  // เปลี่ยนเป็น "งานติดตั้ง" แล้วยังไม่มีใบออเดอร์ → สร้างใบให้ ฝ่ายผลิตถึงจะเห็นในหมวดออเดอร์
  const linkOrder = async (ins: Installation) => {
    if (ins.work_type !== 'งานติดตั้ง' || ins.source_order_id) return
    const { orderId, error: oErr } = await createOrderForInstall(ins)
    if (oErr) { setError(`สร้างใบออเดอร์ให้งานติดตั้งไม่สำเร็จ: ${oErr}`); return }
    if (!orderId) return
    const { error: lErr } = await instUpdate({ source_order_id: orderId }).eq('id', ins.id)
    if (lErr) { setError(`ผูกใบออเดอร์กับงานติดตั้งไม่สำเร็จ: ${lErr.message}`); return }
    setInstalls(prev => prev.map(i => i.id === ins.id ? { ...i, source_order_id: orderId } : i))
  }

  const updateZone = async (id: string, zone: string) => {
    const now = new Date().toISOString()
    const old = installs.find(i => i.id === id)
    const patch = { install_zone: zone, updated_at: now }
    setInstalls(prev => prev.map(i => i.id === id ? { ...i, ...patch } : i))
    const { error: err } = await instUpdate(patch).eq('id', id)
    if (err) { setError(`อัพเดทโซนไม่สำเร็จ: ${err.message}`); load() }
    else trackInst(id, patch, { install_zone: old?.install_zone ?? null, updated_at: old?.updated_at ?? null }, `แก้โซนติดตั้ง ${old?.customer_real_name || ''}`)
  }

  const updateTech = async (id: string, tech: string) => {
    const now = new Date().toISOString()
    const old = installs.find(i => i.id === id)
    setInstalls(prev => prev.map(i => i.id === id ? { ...i, technician_type: tech, updated_at: now } : i))
    const { error: err } = await instUpdate({ technician_type: tech, updated_at: now }).eq('id', id)
    if (err) { setError(`อัพเดทช่างไม่สำเร็จ: ${err.message}`); load() }
    else trackInst(id, { technician_type: tech, updated_at: now }, { technician_type: old?.technician_type ?? null, updated_at: old?.updated_at ?? null }, `แก้ช่าง ${old?.customer_real_name || ''}`)
  }

  const del = async (id: string) => {
    if (!(await ask('ลบรายการนี้?', { okText: 'ลบ', danger: true }))) return
    const row = installs.find(i => i.id === id)
    setError('')
    try {
      // แปะชื่อคนลบก่อน (trigger ประวัติอ่านชื่อจากแถวที่กำลังถูกลบ) — แก้แค่ updated_at ไม่ขึ้นเป็นรายการแก้ในประวัติ
      await instUpdate({ updated_at: new Date().toISOString() }).eq('id', id)
      // ‼️ ลบไม่สำเร็จต้องฟ้องเสมอ ห้ามเงียบ (เดิมไม่ได้เช็ค error เลยดูเหมือนกดปุ่มไม่ติด)
      const { error: err } = await supabase.from('installations').delete().eq('id', id)
      if (err) { setError(`ลบไม่สำเร็จ: ${err.message}`); return }
      if (row) recordAction({
        label: `ลบงานติดตั้ง ${row.customer_real_name || row.serial_no || ''}`,
        // ‼️ เช็ค error ด้วย — เดิมย้อนพลาดแล้วเงียบ (เคสลบงานติดตั้ง MIL 15ก.ย.69)
        undo: async () => { const { error: e } = await instInsert(row); if (e) throw e; await load() },
        redo: async () => { const { error: e } = await supabase.from('installations').delete().eq('id', id); if (e) throw e; await load() },
        undoOps: [opInsert('installations', row)],
        redoOps: [opDelete('installations', id)],
      })
      load()
    } catch (e) {
      setError(`ลบไม่สำเร็จ: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // ปริ้นตารางรายการ (แบบเดียวกับปุ่มปริ้น "ตารางที่เห็นอยู่" ในหมวดออเดอร์) — ตามเดือน/โซน/คำค้นที่กรองอยู่
  // คอลัมน์ของใบปริ้นตารางรายการ — ชุดเดียวกับคอลัมน์บนหน้าจอ (off: true = ไม่ติ๊กมาให้ตั้งแต่แรก)
  // คอลัมน์ใบปริ้นแบบตาราง = ชุด/ลำดับเดียวกับคอลัมน์บนหน้าจอ (INSTALL_COLUMNS) เหมือนหมวดออเดอร์
  const printColDefs = (): PrintCol<Installation>[] => {
    const esc = (v: unknown) => escPrintHtml(String(v ?? ''))
    const oeOf = (r: Installation) => r.source_order_id ? orderMeta[r.source_order_id] : undefined
    const num = (v: number | null | undefined) => v == null ? '-' : esc(Number(v).toLocaleString('th-TH'))
    const cellById: Record<string, (r: Installation) => string> = {
      days: r => {
        const oe = oeOf(r)
        if (oe?.order_status === 'ยกเลิก') return 'ยกเลิก'
        if (oe?.is_urgent) return 'งานเสร็จ'
        const due = oe?.deadline ?? (r.appointment_datetime ? apptYmd(r.appointment_datetime) : null)
        const d = due ? daysRemaining(due) : null
        return d === null ? 'รอกำหนด' : esc(d === 0 ? 'ต้องติดตั้งวันนี้' : daysLabel(d))
      },
      serial: r => esc(installSerial(r.serial_no)),
      deadline: r => {
        const dt = r.appointment_datetime ? new Date(r.appointment_datetime) : null
        return dt && !isNaN(dt.getTime())
          ? esc(`${String(dt.getDate()).padStart(2, '0')}/${dt.getMonth() + 1}/${dt.getFullYear()} ${dt.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}`)
          : '-'
      },
      work: r => esc(r.work_type),
      customer: r => esc(r.customer_real_name || r.customer_id),
      platform: r => esc(r.platform),
      items: r => {
        const fee = feeText({ ...oeOf(r), is_installation: true })
        return [...formatItemLines(r.source_order_id ? (orderItems[r.source_order_id] ?? []) : []), ...(fee ? [`+ ${fee}`] : [])].join('<br>') || esc(r.work_details) || '-'
      },
      total: r => num(oeOf(r)?.price ?? (r.price || null)),
      payment: r => esc(oeOf(r)?.payment_status || r.payment_status),
      paid: r => num(oeOf(r)?.paid_amount),
      paybefore: r => {
        const oe = oeOf(r)
        if (!oe?.payment_status || oe.payment_status === 'ชำระครบ' || oe.payment_status === 'ยังไม่ชำระ') return '-'
        const auto = oe.paid_amount != null && oe.price != null
          ? Math.max(0, Number(oe.price) - Number(oe.paid_amount))
          : oe.payment_status === 'มัดจำ50%' && oe.price ? Number(oe.price) / 2 : null
        return num(auto ?? oe.deposit)
      },
      assigned: r => esc(oeOf(r)?.order_assigned),
      admin: r => esc(oeOf(r)?.admin_name || r.entered_by),
      status: r => esc(oeOf(r)?.order_status),
      done: r => oeOf(r)?.done_at ? '✓' : '-',
      installed: r => esc(oeOf(r)?.install_status || (oeOf(r)?.is_dropoff ? 'ติดตั้งแล้ว' : '')),
      inststatus: r => esc(statusLabel(normStatus(r.installation_status), r.work_type)),
      rail: r => oeOf(r)?.rail_packed ? '✓' : '-',
      created: r => esc(shortDate(oeOf(r)?.entry_date ?? oeOf(r)?.created_at ?? r.created_at)),
      outsource: r => esc(oeOf(r)?.outsource),
      province: r => esc(r.province),
      zone: r => esc(r.install_zone),
      insttech: r => esc(r.technician_type),
      tech: r => esc(oeOf(r)?.technician),
      address: r => esc(oeOf(r)?.address || r.address),
      phone: r => esc(r.phone),
      maps: r => esc(r.location_link),
      notes: r => esc(r.notes),
      updated: r => r.updated_at
        ? esc(`${new Date(r.updated_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })} ${new Date(r.updated_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}`)
        : '-',
    }
    return COLS.filter(c => c.id !== 'print' && cellById[c.id])
      .map(c => ({ key: c.id, label: c.label, cell: cellById[c.id] }))
  }

  const printColsOn = printColDefs().filter(c => printCols.isOn(c)).length   // ติ๊กไว้กี่คอลัมน์ (0 = ห้ามปริ้น ใบจะว่าง)

  // งานที่ใกล้ถึงกำหนด — นับวันจากวันนัดของใบออเดอร์ (deadline) เหมือนคอลัมน์ "วันผลิตที่เหลือ"
  // ไม่นับงานเสร็จ/ยกเลิก/ติดตั้งเสร็จแล้ว · ไม่สนเดือน/คำค้น (เหมือนหมวดออเดอร์) แต่ยึดโซนที่เลือกไว้
  // ‼️ ดูค่าสด (live) — ติ๊กงานเสร็จแล้วต้องไม่ติดมาในใบปริ้น
  const dueOf = (r: Installation) => {
    const oe = r.source_order_id ? orderMeta[r.source_order_id] : undefined
    return oe?.deadline ?? (r.appointment_datetime ? apptYmd(r.appointment_datetime) : null)
  }
  const getPrintRows = (maxDays: number) => installs.map(live).filter(r => {
    if (zoneFilter.length && !zoneFilter.includes(r.install_zone)) return false
    const oe = r.source_order_id ? orderMeta[r.source_order_id] : undefined
    if (oe?.order_status === 'ยกเลิก' || oe?.order_status === 'เสร็จสิ้น' || oe?.is_urgent) return false
    if (normStatus(r.installation_status) === 'ติดตั้งเสร็จ') return false
    const due = dueOf(r)
    const d = due ? daysRemaining(due) : null
    return d !== null && d < maxDays
  }).sort((a, b) => (dueOf(a) ?? '').localeCompare(dueOf(b) ?? ''))

  const printTable = () => {
    const toPrint = printScope === 'days' ? getPrintRows(printMaxDays) : displayed
    if (toPrint.length === 0) { setError('ไม่มีรายการให้ปริ้น'); return }
    const win = window.open('', '_blank', 'width=1200,height=750')
    if (!win) { setError('เบราว์เซอร์บล็อก popup — โปรดอนุญาต popup เพื่อปริ้น'); return }
    const esc = (v: unknown) => escPrintHtml(String(v ?? ''))
    const monthTitle = listFilter === 'all' ? 'ทุกเดือน' : listFilter
    const zonePart = zoneFilter.length ? ` · โซน${zoneFilter.join(' + ')}` : ''
    const title = printScope === 'days'
      ? `งานติดตั้งที่ต้องทำใน ${printMaxDays} วัน${zonePart} — ${new Date().toLocaleDateString('th-TH-u-ca-gregory', { day: 'numeric', month: 'short', year: 'numeric' })}`
      : `งานติดตั้ง — ${monthTitle}${zonePart}`
    const tableHtml = printTableHtml(toPrint, printCols.pick(printColDefs()))
    win.document.write(`<!DOCTYPE html><html lang="th"><head><meta charset="UTF-8"><title>ปริ้นงานติดตั้ง</title><style>
      * { box-sizing: border-box; }
      body { font-family: 'Sarabun', 'Noto Sans Thai', sans-serif; font-size: 12px; color: #000; margin: 0; padding: 16px; }
      h2 { font-size: 14px; margin-bottom: 10px; }
      table { width: 100%; border-collapse: collapse; }
      th, td { border: 1px solid #aaa; padding: 5px 8px; text-align: left; vertical-align: top; }
      th { background: #f0f0f0; font-weight: 700; white-space: nowrap; }
      @page { margin: 0; }
      @media print { body { padding: 10mm; } .toolbar { display: none !important; } }
      .toolbar { position: fixed; top: 10px; right: 10px; background: #fff; border: 1px solid #ddd; border-radius: 10px; padding: 8px 10px; box-shadow: 0 4px 16px rgba(0,0,0,0.18); z-index: 99; }
      .toolbar button { padding: 8px 20px; border-radius: 8px; border: none; background: #1a1a1a; color: #fff; cursor: pointer; font-size: 14px; font-weight: 700; font-family: inherit; }
    </style></head><body>
    <div class="toolbar"><button onclick="window.print()">ปริ้น</button></div>
    <h2>${esc(title)} (${toPrint.length} รายการ)</h2>
    ${tableHtml}</body></html>`)
    win.document.close()
  }

  // ปริ้นใบงาน 1 ใบ (เมนู ··· → ปริ้น) — ใช้ฟอร์มหน้าตาเดียวกับใบปริ้นในหมวดออเดอร์
  // มีออเดอร์ต้นทาง = ปริ้นใบออเดอร์นั้นตรงๆ (พร้อม QR สแกน) แล้วเติมบรรทัดนัดหมาย/ช่างไว้หัวใบ
  const printInstall = async (ins: Installation) => {
    // เปิดหน้าต่างทันทีตอนกดปุ่ม (กัน popup blocker) แล้วค่อยเติมเนื้อหาหลังโหลดออเดอร์เสร็จ
    const win = window.open('', '_blank', 'width=1200,height=750')
    if (!win) { setError('เบราว์เซอร์บล็อก popup — โปรดอนุญาต popup เพื่อปริ้น'); return }
    win.document.write('<!DOCTYPE html><meta charset="UTF-8"><body style="font-family:sans-serif;padding:24px;color:#666">กำลังเตรียมเอกสาร…</body>')

    const dt = ins.appointment_datetime ? new Date(ins.appointment_datetime) : null
    const apptText = dt
      ? `${DAYS[(dt.getDay() + 6) % 7]} ${dt.getDate()} ${TH_MONTHS[dt.getMonth()]} ${dt.getFullYear() + 543} ${dt.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.`
      : 'ยังไม่ได้นัดหมาย'

    const head: PrintLine[] = [{ t: `${ins.work_type || 'งานติดตั้ง'}${ins.serial_no ? ` ${installSerial(ins.serial_no)}` : ''} · ${apptText}` }]
    const techLine = [ins.technician_type, ins.install_zone, ins.province].filter(Boolean).join(' · ')
    if (techLine) head.push({ t: techLine })
    head.push({ t: '' })

    let body: PrintLine[] = []
    let qr: string | undefined

    try {
      if (ins.source_order_id) {
        const { data } = await supabase.from('order_entries').select('*').eq('id', ins.source_order_id).maybeSingle()
        if (data) {
          body = formatOrderLines(data as PrintableOrder, { cut: true })
          qr = (await qrDataUrl(`${window.location.origin}/scan?id=${data.id}&o=${encodeURIComponent(data.order_number || '')}`)) || undefined
        }
      }
    } catch { /* โหลดออเดอร์ต้นทางไม่ได้ → ใช้ข้อมูลในแถวงานติดตั้งแทน */ }

    // ไม่มีออเดอร์ต้นทาง (หรือโหลดไม่ได้) → ประกอบใบจากข้อมูลในแถวงานติดตั้งเอง หน้าตาเดียวกัน
    if (body.length === 0) {
      const push = (t: string) => body.push({ t })
      const cust = [ins.platform, ins.customer_real_name || ins.customer_id].filter(Boolean).join(': ')
      if (cust) push(cust)
      if (ins.phone) push(ins.phone)
      push('')
      const items = ins.source_order_id ? (orderItems[ins.source_order_id] ?? []) : []
      formatItemLines(items).forEach(l => push(l))
      if (items.length) push('')
      if (ins.work_details) push(ins.work_details)
      if (ins.location_link) push(ins.location_link)
      if (priceOf(ins)) push(`ราคา ${priceOf(ins).toLocaleString('th-TH')} บาท${payOf(ins) ? ` (${payOf(ins)})` : ''}`)
      // บรรทัดวันนัด — แบบเดียวกับใบออเดอร์งานติดตั้ง ("ติดตั้ง <วัน> <เวลา> น." แทน "ส่งก่อน")
      if (dt) push(`ติดตั้ง ${dt.getDate()}/${dt.getMonth() + 1}/${dt.getFullYear()} ${dt.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.`)
      if (ins.notes) push(`หมายเหตุ: ${ins.notes}`)
      if (ins.entered_by) { push(''); push(`แอดมิน: ${ins.entered_by}`) }
    }

    openFormPrintWindow(
      [{ html: linesToHtml([...head, ...body]), qr }],
      `${ins.work_type || 'งานติดตั้ง'} ${ins.customer_real_name || ins.customer_id || ''}`,
      win,
    )
  }

  // กดการ์ดนัดหมาย: งานที่มาจากหมวดออเดอร์ → เปิดรายละเอียดออเดอร์ · งานที่ลงเองในหน้านี้ (ไม่มีออเดอร์) → เปิดฟอร์มแก้ไข
  const openInstall = (ins: Installation) => {
    setDayModal(null)
    if (ins.source_order_id) { setOrderDetail(ins.source_order_id); return }
    ph.begin(ins.photos, ins.id)
    setModal({ mode: 'edit', data: { ...ins }, orig: ins })
    setApptDate(apptYmd(ins.appointment_datetime))
    setApptTime(ins.appointment_datetime ? new Date(ins.appointment_datetime).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : '9:00')
  }
  // ── ปฏิทิน: เลื่อนตามมุมมอง (เดือน/สัปดาห์/วัน) ──
  const goToDate = (dt: Date) => { setYear(dt.getFullYear()); setMonth(dt.getMonth()); setSelDay(dt.getDate()) }
  const shiftCal = (dir: number) => {
    if (calView === 'month') goToDate(new Date(year, month + dir, 1))
    else goToDate(new Date(year, month, selDay + dir * (calView === 'week' ? 7 : 1)))
  }
  const calTitle = (() => {
    if (calView === 'day') return `${selDay} ${TH_MONTHS[month]} ${year + 543}`
    if (calView === 'month') return `${TH_MONTHS[month]} ${year + 543}`
    const st = new Date(year, month, selDay - ((new Date(year, month, selDay).getDay() + 6) % 7))
    const en = new Date(st); en.setDate(en.getDate() + 6)
    return st.getMonth() === en.getMonth()
      ? `${st.getDate()}–${en.getDate()} ${TH_MONTHS[en.getMonth()]} ${en.getFullYear() + 543}`
      : `${st.getDate()} ${TH_MONTHS[st.getMonth()].slice(0, 3)}. – ${en.getDate()} ${TH_MONTHS[en.getMonth()].slice(0, 3)}. ${en.getFullYear() + 543}`
  })()

  // ── สรุปงานติดตั้ง: รวมงานที่ยังไม่เสร็จตั้งแต่วันนี้เป็นต้นไป จัดกลุ่มรายวัน ตามฟอร์แมตที่ทีมใช้ส่งไลน์ ──
  const buildInstallSummary = (zones: string[]): string => {
    const TH_DAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์']
    const DIVIDER = '______________________________________________'
    const today = new Date(); today.setHours(0, 0, 0, 0)
    const upcoming = installs
      .filter(ins => {
        if (!ins.appointment_datetime) return false
        if (ins.installation_status === 'ติดตั้งเสร็จ' || ins.installation_status === 'วัดหน้างานแล้ว') return false
        if (zones.length && !zones.includes(ins.install_zone)) return false
        return new Date(ins.appointment_datetime) >= today
      })
      .sort((a, b) => new Date(a.appointment_datetime).getTime() - new Date(b.appointment_datetime).getTime())

    const lines: string[] = ['🔥อัพเดตงานติดตั้ง+วัดหน้างาน🔥', `           #${zones.length ? zones.join(' #') : 'ทุกโซน'}`]
    let curDay = ''
    upcoming.forEach(ins => {
      const d = new Date(ins.appointment_datetime)
      const dayKey = d.toDateString()
      if (dayKey !== curDay) {
        curDay = dayKey
        lines.push(DIVIDER)
        lines.push(`📍วัน${TH_DAYS[d.getDay()]} ที่ ${String(d.getDate()).padStart(2, '0')}/${d.getMonth() + 1}/${d.getFullYear()} `)
      } else {
        lines.push('')
        lines.push('ต่อด้วย')
        lines.push('')
      }
      const time = d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
      const workLabel = (ins.work_type || '').replace(/^งาน(?!แก้)/, '') || 'ติดตั้ง'   // งานติดตั้ง→ติดตั้ง แต่ "งานแก้" คงคำว่างานไว้
      const details = (ins.work_details || '').trim()
      lines.push(`- ${time} น. ${workLabel}${details ? ' ' + details : ''}`)
      const who = [ins.platform, [ins.customer_real_name || ins.customer_id, ins.province ? `(${ins.province})` : ''].filter(Boolean).join(' ')].filter(Boolean)
      if (who.length) lines.push(who.join(': '))
      if ((ins.phone ?? '').trim()) lines.push(`เบอร์ : ${ins.phone.trim()}`)
      if ((ins.notes ?? '').trim()) lines.push(ins.notes.trim())
      if ((ins.location_link ?? '').trim()) { lines.push('พิกัด'); lines.push(ins.location_link.trim()) }
    })
    if (upcoming.length === 0) lines.push(DIVIDER, '— ไม่มีงานค้างตั้งแต่วันนี้เป็นต้นไป —')
    lines.push(DIVIDER)
    return lines.join('\n')
  }

  const openSummary = () => {
    setSummaryZone(zoneFilter)
    setSummaryText(buildInstallSummary(zoneFilter))
    setSummaryCopied(false)
    setSummaryModal(true)
  }

  // กรองบนค่า "ตอนโหลดหน้า" (stable) แล้วคืนค่าสด (live) ก่อนวาด
  const stableInstalls = installs.map(stable)
  const byMonth = listFilter === 'all' ? stableInstalls : stableInstalls.filter(ins => {
    const d = new Date(ins.appointment_datetime)
    return d.getMonth() === Number(listFilter.split('-')[1]) - 1 && d.getFullYear() === Number(listFilter.split('-')[0])
  })
  const byZone = zoneFilter.length ? byMonth.filter(ins => zoneFilter.includes(ins.install_zone)) : byMonth
  const q = search.trim().toLowerCase()
  const filtered = !q ? byZone : byZone.filter(ins => matchSerial(installSerial(ins.serial_no), q) ||
    [ins.customer_real_name, ins.customer_id, ins.platform, ins.province, ins.install_zone, ins.phone, ins.installation_status, ins.notes]
      .some(v => (v ?? '').toLowerCase().includes(q))
  )
  // เรียงตามลำดับที่ตรึงไว้ตอนโหลด (ชุดเดียวกับหมวดออเดอร์) — แถวที่เพิ่งเพิ่มยังไม่มีในลำดับ ไปต่อท้าย
  const orderMap = new Map(sortOrder.map((id, i) => [id, i]))
  // เลือกเรียง/กรองที่หัวคอลัมน์ไว้ → ทับลำดับตั้งต้น
  const displayed = cf.apply(orderMap.size
    ? [...filtered].sort((a, b) => (orderMap.get(a.id) ?? 999999) - (orderMap.get(b.id) ?? 999999))
    : filtered).map(live)

  // ปฏิทินไม่แสดงงานที่ติดตั้งเสร็จแล้ว + filter ตามโซนที่เลือก
  const calendarInstalls = stableInstalls.filter(ins =>
    ins.installation_status !== 'ติดตั้งเสร็จ' && (!zoneFilter.length || zoneFilter.includes(ins.install_zone))).map(live)

  // รายชื่อลูกค้าที่เคยมีในระบบ — ใช้เดาชื่อตอนพิมพ์ในกล่องเพิ่มรายการ
  const customerNames = Array.from(new Set(
    installs.flatMap(i => [i.customer_id, i.customer_real_name]).map(v => (v ?? '').trim()).filter(Boolean)
  )).sort((a, b) => a.localeCompare(b, 'th'))

  // ช่องที่ยังไม่กรอกในกล่องเพิ่ม/แก้รายการ → ไฮไลต์น้ำตาลแบบหมวดออเดอร์ ([data-missing] ใน globals.css — inline style แพ้ !important ของธีม .sc-modal)
  const missAttr = (empty: boolean) => (empty ? '' : undefined)
  const isBlank = (v: unknown) => v == null || String(v).trim() === ''

  const sel = (label: string, key: string, options: string[]) => (
    <div style={{ marginBottom: 12 }}>
      <label style={{ fontSize: 11, color: 'var(--ink-3)', display: 'block', marginBottom: 4 }}>{label}</label>
      <select value={String(modal?.data[key as keyof typeof modal.data] ?? '')} onChange={e => set(key, e.target.value)}
        style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 7, padding: '7px 10px', fontSize: 13, outline: 'none' }} data-missing={missAttr(isBlank(modal?.data[key as keyof typeof modal.data]))}>
        <option value="">— เลือก —</option>
        {options.map(o => <option key={o}>{o}</option>)}
      </select>
    </div>
  )

  const inp = (label: string, key: string, type = 'text') => (
    <div style={{ marginBottom: 12 }}>
      <label style={{ fontSize: 11, color: 'var(--ink-3)', display: 'block', marginBottom: 4 }}>{label}</label>
      <input type={type} value={String(modal?.data[key as keyof typeof modal.data] ?? '')} onChange={e => set(key, type === 'number' ? Number(e.target.value) : e.target.value)}
        style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 7, padding: '7px 10px', fontSize: 13, outline: 'none', boxSizing: 'border-box' }} data-missing={missAttr(isBlank(modal?.data[key as keyof typeof modal.data]))} />
    </div>
  )

  // ช่องรายการสินค้า (วางข้อความ→แปลง · ตารางรายการ · ค่าติดตั้ง) — ใช้ทั้ง popup จากคอลัมน์รายการ และฝังในกล่องเพิ่ม/แก้ไขงานติดตั้ง
  const itemsEditor = () => {
    if (!itemsModal) return null
    return (
          <>
            {/* AI Paste zone */}
            <div style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 8, padding: '12px 14px', marginBottom: 16 }}>
              <label style={{ fontSize: 12, color: 'var(--ink-3)', display: 'block', marginBottom: 6, fontWeight: 500 }}>วางข้อความรายการสินค้า — AI จะแปลงให้อัตโนมัติ</label>
              <textarea
                value={itemsPasteText}
                onChange={e => { setItemsPasteText(e.target.value); setItemsError('') }}
                rows={4}
                style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 6, padding: '8px 10px', fontSize: 12, outline: 'none', resize: 'vertical', boxSizing: 'border-box', fontFamily: 'inherit', background: '#fff' }}
              />
              {itemsError && (
                <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 6 }}>{itemsError}</div>
              )}
              <button
                onClick={parseItems}
                disabled={!itemsPasteText.trim() || itemsParsing}
                style={{ marginTop: 8, padding: '7px 18px', borderRadius: 7, border: 'none', background: itemsParsing || !itemsPasteText.trim() ? 'var(--border)' : 'var(--blue)', color: itemsParsing || !itemsPasteText.trim() ? 'var(--ink-3)' : '#fff', fontSize: 13, fontWeight: 600, cursor: itemsParsing || !itemsPasteText.trim() ? 'default' : 'pointer' }}>
                {itemsParsing ? 'กำลังแปลง…' : '✦ แปลงรายการ'}
              </button>
              {itemsParsing && <div style={{ marginTop: 10 }}><ReadingNotice text="กำลังแปลงรายการ…" sub="ใช้เวลาประมาณ 10-40 วินาที" /></div>}
            </div>

            {/* ตารางแก้รายการ — ชุดคอลัมน์/ลำดับเดียวกับหมวดออเดอร์ (ITEM_FIELDS ใน lib/itemFormat.ts) */}
            {(() => {
            const cols = visibleItemCols(itemsModal.items, itemsShowAll, ITEM_INSTALL_FIELDS)
            return (
            <>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>
              <button onClick={() => setItemsShowAll(v => !v)}
                style={{ fontSize: 11, padding: '3px 10px', border: '1px solid var(--border)', borderRadius: 6, background: itemsShowAll ? 'var(--blue-bg)' : 'var(--bg)', color: itemsShowAll ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer' }}>
                {itemsShowAll ? 'โชว์เฉพาะช่องที่ใช้' : `ทุกช่อง (${ITEM_FIELDS.length - cols.length} ช่องที่ซ่อนอยู่)`}
              </button>
            </div>
            <div style={{ border: '1px solid var(--border)', borderRadius: 8, overflow: 'auto', marginBottom: 14 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr style={{ background: '#FAFAFA', borderBottom: '1px solid var(--border)' }}>
                    {['#', ...cols.map(([lbl]) => lbl)].map(h => (
                      <th key={h} style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 500, color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>{h}</th>
                    ))}
                    <th style={{ padding: '8px 10px', position: 'sticky', right: 0, background: '#FAFAFA', zIndex: 1 }} />
                  </tr>
                </thead>
                <tbody>
                  {itemsModal.items.map((item, idx) => (
                    <tr key={idx} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '6px 10px', color: 'var(--ink-4)', fontWeight: 500, width: 28 }}>{idx + 1}</td>
                      {cols.map(([, key, type, w]) => (
                        <td key={key} style={{ padding: '4px 6px' }}>
                          {railNoField(item, key) ? <span style={{ display: 'inline-block', width: w, color: 'var(--ink-4)', fontSize: 12, textAlign: 'center' }}>—</span> : ITEM_FIELD_OPTIONS[key] ? (
                            <ThemedSelect value={String(item[key] ?? ITEM_FIELD_OPTIONS[key][0])} options={ITEM_FIELD_OPTIONS[key]}
                              onChange={v => setItemsModal(m => m ? { ...m, items: m.items.map((it, i) => i === idx ? { ...it, [key]: v } : it) } : null)}
                              style={{ width: w, borderRadius: 4, padding: '4px 6px' }} />
                          ) : (
                          <SuggestInput
                            type={type} missing={itemFieldMissing(item, key as string)}
                            step={type === 'number' ? '0.01' : undefined}
                            value={key === 'hooks' && !(item.hooks ?? '').toString().trim()
                              ? autoTapeHooks(item)                                  /* ว่าง → โชว์กระดูมที่คำนวณจากม่านลอนเทป (พิมพ์ทับได้) */
                              : (item[key] == null ? '' : String(item[key]))}
                            suggestions={itemSuggest[key as string]}
                            onChange={v => {
                              const val = itemInputValue(key, v)
                              setItemsModal(m => m ? { ...m, items: m.items.map((it, i) => i === idx ? { ...it, [key]: val } : it) } : null)
                            }}
                            style={{ width: w, border: '1px solid var(--border)', borderRadius: 4, padding: '4px 6px', fontSize: 12, outline: 'none', boxSizing: 'border-box' }}
                          />
                          )}
                        </td>
                      ))}
                      <td style={{ padding: '4px 8px', position: 'sticky', right: 0, background: 'var(--surface)', boxShadow: '-2px 0 4px rgba(0,0,0,0.04)' }}>
                        <button onClick={() => setItemsModal(m => m ? { ...m, items: m.items.filter((_, i) => i !== idx) } : null)}
                          style={{ border: 'none', background: 'transparent', color: 'var(--red)', cursor: 'pointer', fontSize: 13, padding: '2px 4px', whiteSpace: 'nowrap' }}>ลบ</button>
                      </td>
                    </tr>
                  ))}
                  {itemsModal.items.length === 0 && (
                    <tr>
                      <td colSpan={cols.length + 2} style={{ padding: '20px', textAlign: 'center', color: 'var(--ink-4)', fontSize: 12 }}>
                        ยังไม่มีรายการ — วางข้อความด้านบนแล้วกดแปลง หรือกดเพิ่มแถว
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            </>
            )
            })()}

            <button onClick={() => setItemsModal(m => m ? { ...m, items: [...m.items, emptyItem()] } : null)}
              style={{ fontSize: 12, padding: '4px 12px', border: '1px solid var(--blue)', borderRadius: 6, color: 'var(--blue)', background: 'var(--blue-bg)', cursor: 'pointer', marginBottom: 16 }}>
              + เพิ่มแถว
            </button>

            {/* + ค่าติดตั้ง — รวมอยู่ในยอดทั้งหมดแล้ว ไม่บวกเพิ่ม (lib/orderMoney.ts) */}
            {itemsModal.fee && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, border: '1px dashed var(--border-2)', borderRadius: 8, padding: '8px 12px', background: 'var(--cream-2)', marginBottom: 16 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink)', whiteSpace: 'nowrap' }}>+ ค่าติดตั้ง</span>
                <input type="number" step="0.01" value={itemsModal.fee.val} placeholder="0"
                  onChange={e => { const v = e.target.value; setItemsModal(m => m && m.fee ? { ...m, fee: { ...m.fee, val: v } } : m) }}
                  style={{ width: 110, border: '1px solid var(--border)', borderRadius: 6, padding: '6px 10px', fontSize: 13, outline: 'none', boxSizing: 'border-box', textAlign: 'right' }} />
                <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>บาท</span>
                <span style={{ fontSize: 11, color: 'var(--ink-4)', marginLeft: 'auto' }}>รวมอยู่ในยอดทั้งหมด</span>
              </div>
            )}
            {/* − ส่วนลด — ยอดทั้งหมดหักแล้ว (sql/add_order_discount.sql) */}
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
          </>
    )
  }

  return (
    <div>
      <div className="sc-head">
        <div>
          <h1 className="sc-title">งานติดตั้ง</h1>
          <p className="sc-sub">นัดวัดหน้างาน ติดตั้ง และงานแก้ของทีมช่าง ในที่เดียว</p>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <NotifyBell />
          <button className="sc-btn-ghost" onClick={() => setBonusModal(true)}>ยอดติดตั้ง</button>
          <button className="sc-btn-ghost" onClick={openSummary}>สรุปงานติดตั้ง</button>
          <button className="sc-btn-ghost" onClick={() => { setPrintColStep(false); setPrintAsk(true) }}>🖨️ ปริ้น</button>
        </div>
      </div>

      {error && (
        <div style={{ background: '#ff375f11', border: '1px solid #ff375f44', borderRadius: 10, padding: '12px 16px', marginBottom: 16, color: 'var(--red)', fontSize: 13, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          {error}
          <button onClick={() => setError('')} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--red)', fontSize: 16 }}>✕</button>
        </div>
      )}

      {/* Calendar — ดีไซน์ชุดเดียวกับปฏิทินร้าน: แท็บ เดือน/สัปดาห์/วัน · การ์ดพาสเทลมีจุดสี */}
      <div className="print-area sc-card">
        <div className="sc-toolbar">
          <div className="sc-seg no-print">
            {([['month', 'เดือน'], ['week', 'สัปดาห์'], ['day', 'วัน']] as const).map(([k, l]) => (
              <button key={k} className={calView === k ? 'on' : ''} onClick={() => setCalView(k)}>{l}</button>
            ))}
          </div>
          <div className="sc-nav">
            <button className="sc-circle no-print" onClick={() => shiftCal(-1)} aria-label="ก่อนหน้า">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
            </button>
            <h2 className="sc-month">{calTitle}</h2>
            <button className="sc-circle no-print" onClick={() => shiftCal(1)} aria-label="ถัดไป">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18l6-6-6-6" /></svg>
            </button>
            <label className="sc-circle no-print" title="เลือกเดือน" style={{ position: 'relative' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="16" rx="2.5" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
              <input type="month" value={`${year}-${String(month + 1).padStart(2, '0')}`}
                onChange={e => { const [y, m] = e.target.value.split('-').map(Number); if (y && m) goToDate(new Date(y, m - 1, 1)) }}
                style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }} />
            </label>
            <button className="sc-pill no-print" onClick={() => goToDate(new Date())}>วันนี้</button>
          </div>
          <div className="sc-legend">
            {[['#5ac8fa', 'วัดหน้างาน'], ['#C79A4B', 'ติดตั้ง'], ['#C0564A', 'รอแก้'], ['#C0564A', 'วันหยุด'], ['#9A9AA6', 'ร้านปิด (อา.)']].map(([c, l]) => (
              <span key={l}><i style={{ background: c }} />{l}</span>
            ))}
          </div>
        </div>
        <Calendar year={year} month={month} selDay={selDay} view={calView} installs={calendarInstalls} onOpen={openInstall} onDayClick={(y, m, d) => {
          const items = calendarInstalls.filter(ins => {
            const dt = new Date(ins.appointment_datetime)
            return dt.getDate() === d && dt.getMonth() === m && dt.getFullYear() === y
          })
          if (y !== year || m !== month) { setYear(y); setMonth(m) }
          setDayModal({ day: d, items })
        }} />
      </div>

      {/* List — แถบเครื่องมือชุดเดียวกับหมวดออเดอร์: ค้นหา + เดือน + เรียง · แท็บโซน + ปุ่มคอลัมน์ชิดขวา */}
      <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--ink)', marginBottom: 12 }}>รายการทั้งหมด</h2>
      <div className="no-print" style={{ display: 'flex', gap: 14, marginBottom: 18, flexWrap: 'wrap' }}>
        <SearchPill value={search} onChange={setSearch} placeholder="ค้นหา ชื่อลูกค้า / แพลตฟอร์ม / จังหวัด / เบอร์ / Serial…" />
        <MonthSelect value={listFilter} onChange={setListFilter} title="เดือนที่นัดหมาย"
          months={Array.from(new Set(installs.map(ins => {
            const d = new Date(ins.appointment_datetime)
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
          }))).filter(m => !m.includes('NaN')).sort().reverse()} />
        <SortSelect cf={cf} defs={filterDefs} presets={[['deadline', 'asc'], ['deadline', 'desc'], ['created', 'desc'], ['created', 'asc'], ['updated', 'desc']]} />
      </div>
      <div className="no-print" style={{ display: 'flex', gap: 10, marginBottom: 18, alignItems: 'center', flexWrap: 'wrap' }}>
        {/* เลือกโซนติดตั้ง — ชุดเดียวคุมทั้งปฏิทินด้านบนและตารางรายการ · กดได้หลายโซน (กดซ้ำเพื่อเอาออก) · ทั้งหมด = ทุกโซน + ล้างตัวกรองคอลัมน์ */}
        <Tab active={zoneFilter.length === 0} count={byMonth.length} onClick={() => { setZoneFilter([]); cf.clearFilters() }}
          title={cf.anyFilter ? 'กดเพื่อดูทุกโซน + ล้างตัวกรองคอลัมน์' : undefined}>ทั้งหมด</Tab>
        {ZONES.map(z => {
          const on = zoneFilter.includes(z)
          return (
            <Tab key={z} active={on} count={byMonth.filter(i => i.install_zone === z).length}
              onClick={() => setZoneFilter(prev => on ? prev.filter(v => v !== z) : [...prev, z])}>{z}</Tab>
          )
        })}
        {/* ปุ่มคอลัมน์ — ชุด/ลำดับเดียวกับแท็บงานติดตั้งในหมวดออเดอร์ ติ๊กออกเพื่อซ่อน (จำไว้ในเครื่อง) */}
        <div className="no-print" style={{ position: 'relative', marginLeft: 'auto' }}>
          <button onClick={() => setOpenColMenu(v => !v)}
            style={{ padding: '6px 14px', borderRadius: 20, border: hiddenCols.length ? 'none' : '1px solid var(--border)', background: hiddenCols.length ? 'var(--blue)' : 'var(--surface)', color: hiddenCols.length ? '#fff' : 'var(--ink-3)', fontSize: 13, fontWeight: hiddenCols.length ? 600 : 400, cursor: 'pointer', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 6 }}>
            คอลัมน์{hiddenCols.length > 0 && ` (ซ่อน ${hiddenCols.length})`} <span style={{ fontSize: 9, opacity: 0.7 }}>▼</span>
          </button>
          {openColMenu && (
            <>
              <div onClick={() => setOpenColMenu(false)} style={{ position: 'fixed', inset: 0, zIndex: 150 }} />
              <div style={{ position: 'absolute', top: '100%', right: 0, marginTop: 4, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: 'var(--shadow-md)', zIndex: 200, padding: '6px 0', minWidth: 200, maxHeight: 360, overflowY: 'auto' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 12px 8px', borderBottom: '1px solid var(--border)', marginBottom: 4 }}>
                  <span style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 600 }}>ติ๊กออก = ซ่อน</span>
                  {hiddenCols.length > 0 && (
                    <button onClick={() => { setHiddenCols([]); try { localStorage.setItem('inst_hidden_cols', '[]') } catch {} }}
                      style={{ border: 'none', background: 'transparent', color: 'var(--blue)', fontSize: 11, cursor: 'pointer', padding: 0 }}>โชว์ทั้งหมด</button>
                  )}
                </div>
                {COLS.map(c => (
                  <label key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12, color: 'var(--ink)' }}>
                    <input type="checkbox" checked={showCol(c.id)} onChange={() => toggleCol(c.id)} style={{ cursor: 'pointer', accentColor: 'var(--blue)' }} />
                    {c.label}
                  </label>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {cf.renderMenu(byZone)}
      <div className="dn-list-card" style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, boxShadow: 'var(--shadow)', overflowX: 'auto' }}>
        {loading ? (
          <div style={{ padding: 48, textAlign: 'center', color: 'var(--ink-3)' }}>กำลังโหลด…</div>
        ) : displayed.length === 0 ? (
          <div style={{ padding: 48, textAlign: 'center', color: 'var(--ink-3)' }}>
            {cf.anyFilter ? 'ไม่มีรายการที่ตรงกับตัวกรองคอลัมน์' : 'ไม่มีรายการ'}
            {cf.anyFilter && <div><button onClick={cf.clearFilters} style={{ marginTop: 10, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--brand)', borderRadius: 999, padding: '6px 16px', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>ล้างตัวกรองคอลัมน์</button></div>}
          </div>
        ) : (
          <table className="dn-list dn-rows" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)', background: '#FAFAFA' }}>
                {/* หัวตาราง = COLS (ชุด/ลำดับเดียวกับแท็บงานติดตั้งในหมวดออเดอร์ ยกเว้นวันผลิตที่เหลือ) */}
                {COLS.filter(c => showCol(c.id)).map(c => (
                  <th key={c.id} style={{ textAlign: COL_ALIGN[c.id] ?? 'left', padding: '12px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>{cf.head(c.id, c.label)}</th>
                ))}
                <th style={{ padding: '12px 14px' }} />
              </tr>
            </thead>
            <tbody>
              {displayed.map(ins => {
                const oe = ins.source_order_id ? orderMeta[ins.source_order_id] : undefined
                // ยอดที่ต้องชำระหลังติดตั้ง — สูตรเดียวกับหมวดออเดอร์
                const autoDeposit = oe && oe.paid_amount != null && oe.price != null
                  ? Math.max(0, Number(oe.price) - Number(oe.paid_amount))
                  : oe?.payment_status === 'มัดจำ50%' && oe.price ? Number(oe.price) / 2 : null
                const oid = ins.source_order_id || null
                const noOrder = <span style={{ color: 'var(--ink-4)' }}>—</span>
                // จิ้มแก้ช่องไหนอยู่ — ช่องของใบออเดอร์คีย์ด้วย order id · ช่องของแถวปฏิทินคีย์ด้วย install id
                const isOe = (f: string) => !!oid && oeEdit?.id === oid && oeEdit.field === f
                const isInst = (f: string) => oeEdit?.id === ins.id && oeEdit.field === f
                // ช่องตัวเลขของใบออเดอร์ (จิ้มแล้วพิมพ์ทับ) — หน้าตาเดียวกับหมวดออเดอร์
                const oeNumCell = (field: 'price' | 'paid_amount' | 'deposit') => {
                  const val = oe ? oe[field] : null
                  return isOe(field) ? (
                    <input type="text" inputMode="decimal" autoFocus value={oeEdit!.val}
                      onChange={e => setOeEdit(ec => ec ? { ...ec, val: e.target.value } : null)}
                      onBlur={() => saveOrderNum(oid!, field, oeEdit!.val)}
                      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setOeEdit(null) }}
                      style={{ border: 'none', borderBottom: '1px solid var(--blue)', background: 'transparent', fontSize: 12, width: 90, outline: 'none', textAlign: 'right', padding: '2px 0' }} />
                  ) : (
                    <div onClick={() => setOeEdit({ id: oid!, field, val: String(val ?? '') })}
                      style={{ cursor: 'text', textAlign: 'right', color: val != null ? 'var(--ink)' : 'var(--ink-4)', fontWeight: val != null ? 600 : 400 }}>
                      {val != null ? Number(val).toLocaleString('th-TH') : '—'}
                    </div>
                  )
                }
                // สถานะติดตั้งของใบออเดอร์ — ใบเก่าที่ติ๊ก is_dropoff ไว้ ถือว่า "ติดตั้งแล้ว"
                const instStatusOfOrder = oe?.install_status || (oe?.is_dropoff ? 'ติดตั้งแล้ว' : '')
                // วันผลิตที่เหลือ — นับจากวันนัดของใบออเดอร์ (deadline) เหมือนแท็บงานติดตั้งในหมวดออเดอร์
                const dueDate = oe?.deadline ?? (ins.appointment_datetime ? apptYmd(ins.appointment_datetime) : null)
                const outDays = dueDate ? daysRemaining(dueDate) : null
                const cells: Record<string, React.ReactNode> = {
                  days: oe?.order_status === 'ยกเลิก' ? <span style={{ fontWeight: 700, color: '#C0563F' }}>ยกเลิก</span>
                    : oe?.is_urgent ? <span style={{ fontWeight: 700, color: '#6F8F6A' }}>งานเสร็จ</span>
                    : oe?.order_status === 'เสร็จสิ้น' ? <span style={{ fontWeight: 700, color: '#6F8F6A' }}>เสร็จสิ้น</span>
                    : outDays !== null ? (
                      <span style={{ fontWeight: 700, color: daysColor(outDays) }}>
                        {outDays === 0 ? 'ต้องติดตั้งวันนี้' : daysLabel(outDays)}
                      </span>
                    ) : <span style={{ color: 'var(--ink-4)' }}>รอกำหนด</span>,
                  serial: <span style={{ fontWeight: 700, color: 'var(--ink)' }}>{installSerial(ins.serial_no)}</span>,
                  deadline: editAppt?.id === ins.id ? (
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input type="date" autoFocus value={/^\d{4}-\d{2}-\d{2}$/.test(editAppt.date) ? editAppt.date : ''}
                        onChange={e => { if (e.target.value) { setEditAppt({ ...editAppt, date: e.target.value }); saveAppt(ins.id, e.target.value, editAppt.time) } }}
                        onMouseDown={e => { e.preventDefault(); try { (e.target as HTMLInputElement).showPicker() } catch {} }}
                        style={{ border: '1px solid var(--blue)', borderRadius: 6, padding: '4px 7px', fontSize: 11, outline: 'none' }} />
                      <select value={editAppt.time}
                        onChange={e => { setEditAppt({ ...editAppt, time: e.target.value }); saveAppt(ins.id, editAppt.date, e.target.value) }}
                        style={{ border: '1px solid var(--blue)', borderRadius: 6, padding: '4px 7px', fontSize: 11, outline: 'none' }}>
                        {TIMES.map(t => <option key={t}>{t}</option>)}
                      </select>
                      <button onClick={() => clearAppt(ins.id)} title="ล้างวันนัด กลับไปเป็นรอนัดหมาย"
                        style={{ border: '1px solid #C79A4B', background: 'transparent', borderRadius: 6, padding: '3px 7px', fontSize: 11, cursor: 'pointer', color: '#C79A4B', fontWeight: 600, whiteSpace: 'nowrap' }}>รอนัดหมาย</button>
                      <button onClick={() => setEditAppt(null)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', fontSize: 14 }}>✓</button>
                    </div>
                  ) : (
                    <span onClick={() => {
                      const d = ins.appointment_datetime ? new Date(ins.appointment_datetime) : null
                      setEditAppt({
                        id: ins.id,
                        date: apptYmd(ins.appointment_datetime),
                        time: d ? `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}` : '9:00',
                      })
                    }} style={{ cursor: 'pointer' }}>
                      {/* ข้อความ/สีชุดเดียวกับหมวดออเดอร์: ติดตั้งแล้ว = เขียว · ยังไม่ได้นัด = รอนัดหมาย(ส้ม) · นัดแล้ว = ม่วง */}
                      {instStatusOfOrder === 'ติดตั้งแล้ว' ? (
                        <span style={{ fontWeight: 700, color: '#6F8F6A' }}>ติดตั้งแล้ว</span>
                      ) : ins.appointment_datetime ? (
                        <span style={{ color: '#9A7BA0', whiteSpace: 'nowrap' }}>
                          {new Date(ins.appointment_datetime).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: 'numeric' })}
                          {' '}
                          {new Date(ins.appointment_datetime).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      ) : <span style={{ color: '#C79A4B', fontWeight: 600 }}>รอนัดหมาย</span>}
                    </span>
                  ),
                  work: (
                    /* งาน — ป้าย .dn-pill ชุดเดียวกับแท็บงานติดตั้งในหมวดออเดอร์ (พื้นตามลักษณะงาน กดแล้วเลือกได้) */
                    <CreamSelect value={ins.work_type ?? ''} onChange={v => updateWorkType(ins.id, v)}
                      className="dn-pill ow-pill" style={{ color: '#6B4326', background: WORK_PILL_BG[ins.work_type ?? ''] ?? '#EFE3D4' }} menuMinWidth={170}
                      options={Array.from(new Set([...WORK_TYPE_OPTIONS, ins.work_type].filter(Boolean))).map(w => ({ value: w as string, label: w as string }))}
                      renderValue={o => <span>{o?.label ?? '—'}</span>} />
                  ),
                  /* ปริ้น = ติ๊กว่าปริ้นใบงานนี้แล้ว (ช่องเดียวกับหมวดออเดอร์ = order_entries.printed_at)
                     ปุ่มสั่งปริ้นจริงอยู่ในเมนู ··· ท้ายแถว */
                  print: oid ? (
                    <>
                      <input type="checkbox" checked={!!oe?.printed_at} onChange={e => togglePrinted(oid, e.target.checked)}
                        style={{ cursor: 'pointer' }} />
                      {/* ‼️ บรรทัดวันที่มีเสมอ (ยังไม่ปริ้น = บรรทัดเปล่า) ช่องติ๊กทุกแถวจะได้อยู่ระดับเดียวกัน */}
                      <div aria-hidden={!oe?.printed_at} style={{ fontSize: 10, color: '#A8744F', fontWeight: 600, marginTop: 3, whiteSpace: 'nowrap', visibility: oe?.printed_at ? 'visible' : 'hidden' }}>
                        {oe?.printed_at
                          ? `${new Date(oe.printed_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })} ${new Date(oe.printed_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}`
                          : ' '}
                      </div>
                    </>
                  ) : noOrder,
                  customer: (
                    <>
                      {(ins.customer_real_name || ins.customer_id)
                        ? <Link href={`/customers?name=${encodeURIComponent(ins.customer_real_name || ins.customer_id!)}`} title="เปิดโฟลเดอร์ออเดอร์" style={{ color: 'var(--blue)', fontWeight: 600, textDecoration: 'none' }}>{ins.customer_real_name || ins.customer_id}</Link>
                        : '-'}
                      {/* มีรูปหน้างานกี่รูป — เปิดดู/แก้ได้ในเมนู "แก้ไข" ของแถวนี้ */}
                      {!!ins.photos?.length && (
                        <span title={`มีรูปหน้างาน ${ins.photos.length} รูป`} style={{ marginLeft: 6, fontSize: 11, color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>📷 {ins.photos.length}</span>
                      )}
                    </>
                  ),
                  platform: (
                    // ไอคอนแพลตฟอร์มหน้าชื่อ — ชุดเดียวกับหมวดออเดอร์
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>
                      {ins.platform && <PlatformIcon name={ins.platform} size={18} />}
                      <RowSelect value={ins.platform || ''} opts={PLATFORMS} onPick={v => saveInstField(ins.id, 'platform', v)}
                        blank maxWidth={140} color={ins.platform ? 'var(--ink-2)' : 'var(--ink-4)'} />
                    </span>
                  ),
                  items: ins.source_order_id ? (
                    // มาจากหมวดออเดอร์ → จิ้มเปิด popup แก้รายการ บันทึกกลับไปที่ออเดอร์ต้นทาง
                    <div onClick={() => openItems(ins, ins.source_order_id!)}
                      style={{ cursor: 'pointer' }} title="จิ้มเพื่อแก้รายการ">
                      {orderItems[ins.source_order_id]?.length ? (
                        // โชว์แบบเดียวกับคอลัมน์รายการในหมวดออเดอร์: บรรทัดสั้น 1 บรรทัด/ชิ้น ตัดท้ายด้วย …
                        (() => {
                          const lines = formatItemLines(orderItems[ins.source_order_id!])
                          // ค่าติดตั้งต่อท้ายรายการ (lib/orderMoney.ts)
                          const fee = feeText({ ...oe, is_installation: true })
                          const pv = itemsPreview(lines, fee)
                          return (
                            // แถวสูง 2 บรรทัด (แบบหมวดออเดอร์): พอ 2 บรรทัด = ครบ · เกิน = รายการแรก + "+ อีก N รายการ · ค่าติดตั้ง …" · ชี้ดูครบ
                            <div title={[...lines, ...(fee ? [`+ ${fee}`] : [])].join('\n')} style={{ maxWidth: COL_W.items }}>
                              {pv.lines.map((line, k) => (
                                <div key={k} style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: 11, color: k === 0 ? 'var(--ink)' : 'var(--ink-3)' }}>{line}</div>
                              ))}
                              {pv.more && <div style={{ fontSize: 10, color: 'var(--ink-4)', whiteSpace: 'nowrap' }}>{pv.more}</div>}
                            </div>
                          )
                        })()
                      ) : <span style={{ color: 'var(--ink-4)' }}>+ เพิ่มรายการ</span>}
                    </div>
                  ) : editWork?.id === ins.id ? (
                    <textarea autoFocus value={editWork.value} rows={2}
                      onChange={e => setEditWork(ew => ew ? { ...ew, value: e.target.value } : null)}
                      onBlur={() => saveWork(ins.id, editWork.value)}
                      onKeyDown={e => { if (e.key === 'Escape') setEditWork(null) }}
                      style={{ border: '1px solid var(--blue)', borderRadius: 6, background: 'transparent', fontSize: 11, width: '100%', outline: 'none', padding: '4px 6px', resize: 'vertical', boxSizing: 'border-box', fontFamily: 'inherit' }} />
                  ) : (
                    // แถวที่เพิ่มเองในหน้านี้ → จิ้มแก้รายละเอียดงานตรงนี้ได้เลย
                    <div onClick={() => setEditWork({ id: ins.id, value: ins.work_details ?? '' })} title={ins.work_details || undefined}
                      style={{ cursor: 'text', fontSize: 11, whiteSpace: 'pre-line', color: ins.work_details ? 'var(--ink-3)' : 'var(--ink-4)', minWidth: 60,
                        display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                      {ins.work_details || '—'}
                    </div>
                  ),
                  /* ตั้งแต่นี่ลงไป = ข้อมูลของใบออเดอร์ต้นทาง — แก้ตรงนี้ได้เลย (เขียนลง order_entries) */
                  total: oid ? oeNumCell('price') : noOrder,
                  payment: oid ? (
                    <RowSelect value={oe?.payment_status || 'ยังไม่ชำระ'} opts={PAYMENT_STATUSES} onPick={v => saveOrderPayment(oid, v)}
                      bold color={PAYMENT_STATUS_COLOR[oe?.payment_status ?? ''] ?? '#C79A4B'} />
                  ) : noOrder,
                  paid: !oid ? noOrder
                    : (!oe?.payment_status || oe.payment_status === 'ยังไม่ชำระ') ? <div style={{ textAlign: 'right', color: 'var(--ink-4)' }}>-</div>
                    : oe.payment_status === 'ชำระครบ' && oe.paid_amount == null
                      ? <div style={{ textAlign: 'right', fontWeight: 600, color: '#6F8F6A' }}>{oe.price != null ? Number(oe.price).toLocaleString('th-TH') : '—'}</div>
                      : oeNumCell('paid_amount'),
                  paybefore: !oid ? noOrder
                    : (oe?.payment_status === 'ชำระครบ' || !oe?.payment_status || oe?.payment_status === 'ยังไม่ชำระ')
                      ? <div style={{ textAlign: 'right', color: 'var(--ink-4)' }}>-</div>
                      : autoDeposit != null
                        ? <div style={{ textAlign: 'right', fontWeight: 600, color: '#6E8CA0' }}>{autoDeposit.toLocaleString('th-TH')}</div>
                        : oeNumCell('deposit'),
                  assigned: oid ? (
                    <RowSelect value={oe?.order_assigned || 'รออัพเดท'} opts={ORDER_ASSIGNED} onPick={v => saveOrder(oid, { order_assigned: v }, 'แก้ลงออเดอร์ ' + (oe?.customer_name || ''))}
                      bold={!!oe?.order_assigned && oe.order_assigned !== 'รออัพเดท'}
                      color={oe?.order_assigned && oe.order_assigned !== 'รออัพเดท' ? 'var(--ink)' : 'var(--ink-4)'} />
                  ) : noOrder,
                  admin: oid ? (
                    <RowSelect value={oe?.admin_name || ins.entered_by || ''} opts={[...ADMINS, ...ENTERED_BY, ins.entered_by]}
                      onPick={v => saveOrder(oid, { admin_name: v || null }, 'แก้แอดมิน ' + (oe?.customer_name || ''))}
                      blank maxWidth={80} color={(oe?.admin_name || ins.entered_by) ? 'var(--ink)' : 'var(--ink-4)'} />
                  ) : <span style={{ color: 'var(--ink-3)' }}>{ins.entered_by || '-'}</span>,
                  status: oid ? (
                    /* สถานะงาน — ป้าย .dn-pill ชุดเดียวกับหมวดออเดอร์ (statusCell) · จัดส่งแล้ว = ติดตั้งแล้ว */
                    <div style={{ display: 'inline-block' }}>
                    <CreamSelect value={oe?.order_status || ''} onChange={v => saveOrder(oid, v === 'จัดส่งแล้ว' ? installedPatch(oid) : { order_status: v }, 'แก้สถานะงาน ' + (oe?.customer_name || ''))}
                      className="dn-pill ow-pill" style={{ color: pillInk(oe?.order_status || ''), background: pillBg(oe?.order_status || '') }} menuMinWidth={170}
                      options={INSTALL_STATUSES.map(st => ({ value: st, label: st === 'จัดส่งแล้ว' ? 'ติดตั้งแล้ว' : st, color: PROD_STATUS_COLOR[st] }))}
                      renderValue={o => <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>{o?.label ?? ((oe?.order_status === 'จัดส่งแล้ว' ? 'ติดตั้งแล้ว' : oe?.order_status) || '—')}</span>} />
                      {/* วันเวลาที่สแกนเข้าสถานะนี้ — เหมือนหมวดออเดอร์ */}
                      <div style={{ fontSize: 10, color: '#A8744F', fontWeight: 600, marginTop: 2, whiteSpace: 'nowrap', textAlign: 'center', visibility: statusScanAt(oe?.order_status, oe?.status_history) ? 'visible' : 'hidden' }}>
                        {statusScanAt(oe?.order_status, oe?.status_history) || ' '}
                      </div>
                    </div>
                  ) : noOrder,
                  done: oid ? (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                      <input type="checkbox" checked={!!oe?.is_urgent} onChange={e => toggleOrderDone(oid, e.target.checked)}
                        style={{ cursor: 'pointer', width: 15, height: 15, accentColor: '#6F8F6A' }} />
                      {oe?.is_urgent && oe.done_at && (editDoneAt === oid ? (
                        <input type="datetime-local" autoFocus defaultValue={toLocalInput(oe.done_at)}
                          onBlur={e => saveDoneAt(oid, e.target.value)}
                          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEditDoneAt(null) }}
                          style={{ fontSize: 10, padding: '1px 4px', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--ink)', background: 'var(--bg)' }} />
                      ) : (
                        <span onClick={() => setEditDoneAt(oid)} title="กดเพื่อแก้วัน-เวลางานเสร็จ"
                          style={{ color: '#6F8F6A', fontSize: 10, lineHeight: 1.3, cursor: 'pointer', textDecoration: 'underline dotted' }}>
                          {new Date(oe.done_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })}{' '}
                          {new Date(oe.done_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      ))}
                    </div>
                  ) : noOrder,
                  installed: oid ? (
                    <RowSelect value={instStatusOfOrder} opts={INSTALL_STATUS_OPTIONS} onPick={v => saveOrderInstallStatus(oid, v)}
                      blank bold color={instStatusOfOrder === 'ติดตั้งแล้ว' ? '#6F8F6A' : instStatusOfOrder === 'ติดตั้ง50%' ? '#C79A4B' : 'var(--ink-4)'} />
                  ) : noOrder,
                  inststatus: (
                    /* สถานะ — ป้าย .dn-pill ชุดเดียวกับแท็บงานติดตั้งในหมวดออเดอร์ */
                    <CreamSelect value={normStatus(ins.installation_status)} onChange={v => updateStatus(ins.id, v)}
                      className="dn-pill ow-pill" style={{ color: '#6B4326', background: INST_PILL_BG[statusLabel(normStatus(ins.installation_status), ins.work_type)] ?? INST_PILL_BG[normStatus(ins.installation_status)] ?? '#EFE3D4' }} menuMinWidth={170}
                      options={Array.from(new Set([...statusOptions(ins.work_type), normStatus(ins.installation_status)])).filter(Boolean).map(st => ({ value: st, label: statusLabel(st, ins.work_type) }))}
                      renderValue={o => <span>{o?.label ?? '—'}</span>} />
                  ),
                  rail: !oid ? noOrder : hasRailItems(oid) ? (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                      <input type="checkbox" checked={!!oe?.rail_packed} onChange={e => toggleOrderRail(oid, e.target.checked)}
                        style={{ cursor: 'pointer', width: 15, height: 15, accentColor: '#6F8F6A' }} />
                      {oe?.rail_packed && oe.rail_packed_at && (
                        <span style={{ color: '#6F8F6A', fontSize: 10, lineHeight: 1.3 }}>
                          {new Date(oe.rail_packed_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })}{' '}
                          {new Date(oe.rail_packed_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      )}
                    </div>
                  ) : <span style={{ color: 'var(--ink-4)' }}>–</span>,
                  created: oid ? (
                    isOe('entry_date') ? (
                      <input type="date" autoFocus value={oeEdit!.val}
                        onChange={e => setOeEdit(ec => ec ? { ...ec, val: e.target.value } : null)}
                        onBlur={() => saveOrderText(oid, 'entry_date', oeEdit!.val)}
                        style={{ border: 'none', borderBottom: '1px solid var(--blue)', background: 'transparent', fontSize: 12, outline: 'none', padding: '2px 0' }} />
                    ) : (
                      <div onClick={() => setOeEdit({ id: oid, field: 'entry_date', val: (oe?.entry_date ?? '').slice(0, 10) })}
                        style={{ cursor: 'text', whiteSpace: 'nowrap', fontSize: 11, color: oe?.entry_date ? 'var(--ink-3)' : 'var(--ink-4)' }}>
                        {shortDate(oe?.entry_date ?? oe?.created_at ?? ins.created_at)}
                      </div>
                    )
                  ) : <span style={{ color: 'var(--ink-4)', fontSize: 11, whiteSpace: 'nowrap' }}>{shortDate(ins.created_at)}</span>,
                  outsource: oid ? (
                    // สั่งนอก: แสดงอย่างเดียว — แก้ได้ที่รายการสินค้าของใบออเดอร์เท่านั้น (เหมือนหมวดออเดอร์)
                    (
                      <div style={{ minWidth: 60 }}>
                        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 11, color: oe?.outsource ? 'var(--ink)' : 'var(--ink-4)' }}>{oe?.outsource || '—'}</div>
                        {oe?.outsource && oe.outsource_at && (
                          <div style={{ color: 'var(--ink-4)', fontSize: 10, lineHeight: 1.3 }}>
                            {new Date(oe.outsource_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })}{' '}
                            {new Date(oe.outsource_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}
                          </div>
                        )}
                      </div>
                    )
                  ) : noOrder,
                  province: isInst('province') ? (
                    <ProvinceSelect value={ins.province ?? ''}
                      onPick={v => saveInstField(ins.id, 'province', v)}
                      onCancel={() => setOeEdit(null)} />
                  ) : (
                    <div onClick={() => setOeEdit({ id: ins.id, field: 'province', val: ins.province ?? '' })}
                      style={{ cursor: 'pointer', whiteSpace: 'nowrap', color: ins.province ? 'var(--ink)' : 'var(--ink-4)' }}>
                      {ins.province || '—'}
                    </div>
                  ),
                  zone: (
                    <RowSelect value={ins.install_zone || ''} opts={ZONES} onPick={v => updateZone(ins.id, v)}
                      blank bold={!!ins.install_zone} color={ins.install_zone ? 'var(--ink-2)' : 'var(--ink-4)'} />
                  ),
                  insttech: (
                    <RowSelect value={ins.technician_type || ''} opts={TECHS} onPick={v => updateTech(ins.id, v)}
                      blank bold={!!ins.technician_type} color={ins.technician_type ? 'var(--ink-2)' : 'var(--ink-4)'} />
                  ),
                  tech: oid ? (
                    <RowSelect value={oe?.technician || ''} opts={TECH_OPTIONS} onPick={v => saveOrder(oid, { technician: v || null }, 'แก้ช่างเย็บ ' + (oe?.customer_name || ''))}
                      blank tech maxWidth="100%" color={oe?.technician ? 'var(--ink)' : 'var(--ink-4)'} />
                  ) : noOrder,
                  address: oid ? (
                    isOe('address') ? (
                      <input type="text" autoFocus value={oeEdit!.val}
                        onChange={e => setOeEdit(ec => ec ? { ...ec, val: e.target.value } : null)}
                        onBlur={() => saveOrderText(oid, 'address', oeEdit!.val)}
                        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setOeEdit(null) }}
                        style={{ border: 'none', borderBottom: '1px solid var(--blue)', background: 'transparent', fontSize: 12, width: '100%', outline: 'none', padding: '2px 0' }} />
                    ) : (
                      <div onClick={() => setOeEdit({ id: oid, field: 'address', val: oe?.address ?? '' })} title={oe?.address || undefined}
                        style={{ cursor: 'text', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: oe?.address ? 'var(--ink)' : 'var(--ink-4)' }}>
                        {oe?.address || '—'}
                      </div>
                    )
                  ) : ins.address ? <span title={ins.address} style={{ fontSize: 11, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ins.address}</span> : noOrder,
                  phone: isInst('phone') ? (
                    <input type="text" autoFocus value={oeEdit!.val}
                      onChange={e => setOeEdit(ec => ec ? { ...ec, val: e.target.value } : null)}
                      onBlur={() => saveInstField(ins.id, 'phone', oeEdit!.val)}
                      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setOeEdit(null) }}
                      style={{ border: 'none', borderBottom: '1px solid var(--blue)', background: 'transparent', fontSize: 12, width: '100%', outline: 'none', padding: '2px 0' }} />
                  ) : (
                    <div onClick={() => setOeEdit({ id: ins.id, field: 'phone', val: ins.phone ?? '' })}
                      style={{ cursor: 'text', color: ins.phone ? 'var(--ink)' : 'var(--ink-4)' }}>{ins.phone || '—'}</div>
                  ),
                  maps: isInst('location_link') ? (
                    <input type="text" autoFocus value={oeEdit!.val}
                      onChange={e => setOeEdit(ec => ec ? { ...ec, val: e.target.value } : null)}
                      onBlur={() => saveInstField(ins.id, 'location_link', oeEdit!.val)}
                      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setOeEdit(null) }}
                      style={{ border: 'none', borderBottom: '1px solid var(--blue)', background: 'transparent', fontSize: 12, width: '100%', minWidth: 120, outline: 'none', padding: '2px 0' }} />
                  ) : ins.location_link ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
                      <a href={/^https?:\/\//i.test(ins.location_link) ? ins.location_link : `https://${ins.location_link}`} target="_blank" rel="noreferrer" title={ins.location_link}
                        style={{ color: 'var(--blue)', fontWeight: 600, textDecoration: 'none' }}>📍 เปิด Maps</a>
                      <button onClick={() => setOeEdit({ id: ins.id, field: 'location_link', val: ins.location_link })} title="แก้ลิงก์"
                        style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ink-4)', fontSize: 11, padding: 0 }}>✎</button>
                    </div>
                  ) : (
                    <div onClick={() => setOeEdit({ id: ins.id, field: 'location_link', val: '' })}
                      style={{ cursor: 'text', color: 'var(--ink-4)', minWidth: 60 }}>—</div>
                  ),
                  notes: editNote?.id === ins.id ? (
                    <input type="text" autoFocus value={editNote.value}
                      onChange={e => setEditNote(en => en ? { ...en, value: e.target.value } : null)}
                      onBlur={() => saveNote(ins.id, editNote.value)}
                      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEditNote(null) }}
                      style={{ border: 'none', borderBottom: '1px solid var(--blue)', background: 'transparent', fontSize: 11, width: '100%', outline: 'none', padding: '2px 0' }} />
                  ) : (
                    <div onClick={() => setEditNote({ id: ins.id, value: ins.notes ?? '' })}
                      style={{ cursor: 'text', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: ins.notes ? 'var(--ink-3)' : 'var(--ink-4)', minWidth: 60, fontSize: 11 }}>
                      {ins.notes || '—'}
                    </div>
                  ),
                  updated: ins.updated_at ? (
                    <div style={{ whiteSpace: 'nowrap', color: 'var(--ink-4)', fontSize: 11 }}>
                      <div>{new Date(ins.updated_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })}</div>
                      <div>{new Date(ins.updated_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}</div>
                    </div>
                  ) : <span style={{ color: 'var(--ink-4)' }}>-</span>,
                }
                // ช่องแอดมิน/ช่างเย็บที่ยังไม่เลือกชื่อ → ป้ายพีชครีมมุมมน (คลาส .ow-empty ชุดเดียวกับหมวดออเดอร์)
                const cellEmpty: Record<string, boolean> = {
                  admin: !!oid && !(oe?.admin_name || ins.entered_by),
                  tech: !!oid && !oe?.technician,
                }
                // ข้อความเต็มของคอลัมน์ที่ถูกตัดท้าย — เอาเมาส์ชี้แล้วอ่านได้
                const titles: Record<string, string> = {
                  customer: ins.customer_real_name || ins.customer_id || '',
                  assigned: oe?.order_assigned || '',
                  admin: oe?.admin_name || ins.entered_by || '',
                  outsource: oe?.outsource || '',
                  province: ins.province || '',
                  tech: oe?.technician || '',
                  address: oe?.address || '',
                  phone: ins.phone || '',
                  notes: ins.notes || '',
                }
                return (
                  <tr key={ins.id} data-inst-row={ins.id} className={flashId === ins.id ? 'row-flash' : undefined} style={{ borderBottom: '1px solid var(--border)' }}>
                    {COLS.filter(c => showCol(c.id)).map(c => (
                      <td key={c.id} className={cellEmpty[c.id] ? 'ow-empty' : undefined} style={{
                        padding: c.id === 'items' ? '6px 14px' : '12px 14px',
                        textAlign: COL_ALIGN[c.id] ?? 'left',
                        // ความกว้างช่อง = ความกว้างเนื้อหา + padding ซ้ายขวา 28 (box-sizing: border-box) ไม่งั้นเนื้อหาล้นทับช่องถัดไป
                        ...(COL_W[c.id] != null ? { width: COL_W[c.id] + 28, minWidth: COL_W[c.id] + 28, maxWidth: COL_W[c.id] + 28 } : {}),
                      }}>
                        {COL_W[c.id] != null ? (
                          <div title={titles[c.id] || undefined} style={{ width: COL_W[c.id], overflow: 'hidden', ...(CLIP_ONE_LINE(c.id) ? { whiteSpace: 'nowrap' as const, textOverflow: 'ellipsis' } : {}) }}>{cells[c.id]}</div>
                        ) : cells[c.id]}
                      </td>
                    ))}
                    <td style={{ padding: '12px 14px' }}>
                      <button onClick={e => {
                        const r = (e.currentTarget as HTMLButtonElement).getBoundingClientRect()
                        setActionMenu(actionMenu?.id === ins.id ? null : { id: ins.id, rect: r })
                      }}
                        style={{ width: 28, height: 28, borderRadius: 6, border: '1px solid var(--border)', background: '#fff', cursor: 'pointer', fontSize: 16, lineHeight: 1, color: 'var(--ink-3)' }}>⋯</button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* ปริ้น — เลือกก่อนว่าจะเอาตารางรายการหรือปฏิทิน */}
      {printAsk && (
        <div {...backdropClose(() => { setPrintAsk(false); setPrintColStep(false) })} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000, padding: 24 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, boxShadow: 'var(--shadow-md)', padding: 26, width: '100%', maxWidth: printColStep ? 460 : 380 }}>
            {printColStep ? (
              /* ขั้นที่ 2 (เลือกตารางรายการแล้ว) — เลือกคอลัมน์ที่จะเอาลงตาราง */
              <>
                <h3 style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)', marginBottom: 14 }}>เลือกคอลัมน์ที่จะเอาลงตาราง</h3>
                <PrintColumnPicker cols={printColDefs()} state={printCols} />
                <div style={{ display: 'flex', gap: 10 }}>
                  <button onClick={() => setPrintColStep(false)}
                    style={{ flex: 1, padding: '10px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg)', cursor: 'pointer', fontSize: 14, color: 'var(--ink-3)' }}>ย้อนกลับ</button>
                  <button disabled={printColsOn === 0} onClick={() => { setPrintAsk(false); setPrintColStep(false); printTable() }}
                    style={{ flex: 2, padding: '10px', borderRadius: 10, border: 'none', background: printColsOn === 0 ? 'var(--border)' : 'var(--blue)', color: '#fff', cursor: printColsOn === 0 ? 'not-allowed' : 'pointer', fontSize: 14, fontWeight: 600 }}>🖨 ปริ้นตาราง</button>
                </div>
              </>
            ) : (
              <>
                <h3 style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)', marginBottom: 14 }}>ปริ้นอะไร</h3>
                {/* ตารางรายการ — ตัวเลือกชุดเดียวกับหมวดออเดอร์/งานเคลม (ที่เห็นอยู่ / ใกล้ถึงกำหนด) */}
                <PrintScopePicker scope={printScope} setScope={setPrintScope} maxDays={printMaxDays} setMaxDays={setPrintMaxDays}
                  tabTitle="ตารางรายการที่เห็นอยู่"
                  tabSub={`${displayed.length} รายการ (ตามเดือน${zoneFilter.length ? ` + โซน${zoneFilter.join(' + ')}` : ''}${search.trim() ? ' + คำค้น' : ''})`}
                  daysCount={getPrintRows(printMaxDays).length} />
                <div style={{ display: 'flex', gap: 10 }}>
                  <button onClick={() => setPrintAsk(false)}
                    style={{ flex: 1, padding: '10px', borderRadius: 10, border: '1px solid var(--border)', background: 'transparent', cursor: 'pointer', fontSize: 14, color: 'var(--ink-3)' }}>ยกเลิก</button>
                  <button onClick={() => setPrintColStep(true)}
                    style={{ flex: 2, padding: '10px', borderRadius: 10, border: 'none', background: 'var(--brand)', color: '#FFF8F0', cursor: 'pointer', fontSize: 14, fontWeight: 600 }}>ถัดไป · เลือกคอลัมน์</button>
                </div>
                <button onClick={() => { setPrintAsk(false); setTimeout(() => window.print(), 50) }}
                  style={{ display: 'block', width: '100%', textAlign: 'left', border: '1px solid var(--border)', borderRadius: 10, padding: '12px 14px', background: 'var(--bg)', cursor: 'pointer', marginTop: 14 }}>
                  <span style={{ display: 'block', fontSize: 13.5, fontWeight: 600, color: 'var(--ink)' }}>ปริ้นปฏิทินแทน</span>
                  <span style={{ display: 'block', fontSize: 12, color: 'var(--ink-3)', marginTop: 3 }}>ปฏิทินเดือนที่เปิดอยู่บนหน้าจอ</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Action menu (···) */}
      {actionMenu && (() => {
        const ins = installs.find(i => i.id === actionMenu.id)
        if (!ins) return null
        return (
          <>
            <div onMouseDown={() => setActionMenu(null)} style={{ position: 'fixed', inset: 0, zIndex: 1500 }} />
            {/* ‼️ เดิมวางใต้ปุ่มตายตัว แถวล่างสุดของจอเมนูตกขอบ เห็นตัวเลือกไม่ครบ → AnchoredMenu พลิกขึ้นด้านบนให้เอง */}
            <AnchoredMenu rect={actionMenu.rect} minWidth={120} style={{ width: 120, background: '#fff', borderRadius: 8, boxShadow: '0 4px 16px rgba(0,0,0,0.12)', padding: 0, overflow: 'hidden' }}>
              <button onClick={() => {
                ph.begin(ins.photos, ins.id)
                setModal({ mode: 'edit', data: { ...ins }, orig: ins })
                setApptDate(apptYmd(ins.appointment_datetime))
                setApptTime(ins.appointment_datetime ? new Date(ins.appointment_datetime).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : '9:00')
                setActionMenu(null)
              }}
                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 14px', border: 'none', background: '#fff', cursor: 'pointer', fontSize: 13, color: 'var(--ink)' }}>แก้ไข</button>
              <button onClick={() => duplicateInstall(ins)}
                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 14px', border: 'none', borderTop: '1px solid var(--border)', background: '#fff', cursor: 'pointer', fontSize: 13, color: 'var(--ink)' }}>ทำซ้ำ</button>
              <button onClick={() => { setActionMenu(null); printInstall(ins) }}
                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 14px', border: 'none', borderTop: '1px solid var(--border)', background: '#fff', cursor: 'pointer', fontSize: 13, color: 'var(--ink)' }}>ปริ้น</button>
              <button onClick={() => { setActionMenu(null); del(ins.id) }}
                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 14px', border: 'none', borderTop: '1px solid var(--border)', background: '#fff', cursor: 'pointer', fontSize: 13, color: 'var(--red)' }}>ลบ</button>
            </AnchoredMenu>
          </>
        )
      })()}

      {/* Items modal — แก้รายการสินค้าของออเดอร์ต้นทาง (หน้าตา/พฤติกรรมเดียวกับหมวดออเดอร์) */}
      {itemsModal && !itemsModal.inline && (
        <div {...backdropClose(closeItemsModal)} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16, zIndex: 1000, padding: 24 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, boxShadow: 'var(--shadow-md)', width: '100%', maxWidth: 900, maxHeight: '90vh', overflowY: 'auto', padding: '24px 28px' }}>

            <h3 style={{ fontSize: 15, fontWeight: 700, color: 'var(--ink)', marginBottom: 14 }}>รายการสินค้า</h3>

            {itemsEditor()}

            {ph.trigger()}

            <div style={{ display: 'flex', gap: 10 }}>
              <button onClick={closeItemsModal}
                style={{ flex: 1, padding: '10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', cursor: 'pointer', fontSize: 14 }}>
                ยกเลิก
              </button>
              <button onClick={() => { saveItems() }}
                style={{ flex: 2, padding: '10px', borderRadius: 8, border: 'none', background: 'var(--blue)', color: '#fff', cursor: 'pointer', fontSize: 14, fontWeight: 600 }}>
                บันทึก
              </button>
            </div>
          </div>
          {ph.open && ph.panel()}
        </div>
      )}

      {/* Day modal */}
      {orderDetail && <OrderDetailModal id={orderDetail} onClose={() => setOrderDetail(null)} />}

      {dayModal && (
        <div className="sc-mback" {...backdropClose(() => setDayModal(null))}>
          <div className="sc-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 560 }}>
            <div className="sc-mhead">
              <div className="sc-mdate">
                <div className="sc-mday">{dayModal.day}</div>
                <div>
                  <div className="sc-mdow">{['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'][new Date(year, month, dayModal.day).getDay()]}</div>
                  <div className="sc-mmon">{TH_MONTHS[month]} {year + 543}</div>
                </div>
              </div>
              <button className="sc-mclose" onClick={() => setDayModal(null)} aria-label="ปิด">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </div>

            {(() => {
              const h = HOLIDAYS[`${year}-${String(month + 1).padStart(2, '0')}-${String(dayModal.day).padStart(2, '0')}`]
              const sun = new Date(year, month, dayModal.day).getDay() === 0
              return (h || sun) ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {sun && <div className="sc-chip" style={{ background: '#ECE9E7', padding: '10px 14px' }}><i className="sc-dot" style={{ background: '#9A9AA6' }} /><div className="sc-chip-title" style={{ fontSize: 13, flex: 1 }}>ร้านปิด</div><div className="sc-chip-sub" style={{ marginTop: 0, fontSize: 12 }}>วันอาทิตย์</div></div>}
                  {h && <div className="sc-chip" style={{ background: '#F9E4E1', padding: '10px 14px' }}><i className="sc-dot" style={{ background: '#C0564A' }} /><div className="sc-chip-title" style={{ fontSize: 13, flex: 1 }}>{h}</div><div className="sc-chip-sub" style={{ marginTop: 0, fontSize: 12 }}>วันหยุดร้าน</div></div>}
                </div>
              ) : null
            })()}

            <div className="sc-msec">นัดหมาย <span>{dayModal.items.length}</span></div>
            {dayModal.items.length === 0 ? (
              <div className="sc-mempty">ไม่มีนัดหมาย</div>
            ) : [...dayModal.items].sort((x, y) => x.appointment_datetime.localeCompare(y.appointment_datetime)).map(ins => {
              const bg = rowColor(ins)
              return (
                <div key={ins.id} className="sc-mitem sc-link" style={{ background: CHIP_BG[bg] ?? 'var(--cream-2)' }}
                  title={ins.source_order_id ? 'กดเพื่อเปิดออเดอร์' : 'กดเพื่อแก้ไขรายการ'}
                  onClick={e => { if ((e.target as HTMLElement).closest('a')) return; openInstall(ins) }}>
                  <i className="sc-dot" style={{ background: bg }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                      <span className="sc-mname">{ins.customer_real_name || ins.customer_id} <small>{installSerial(ins.serial_no)}</small></span>
                      <span className="sc-mtime">{ins.appointment_datetime ? new Date(ins.appointment_datetime).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.' : ''}</span>
                    </div>
                    <div className="sc-mnote" style={{ marginTop: 3 }}>{[ins.work_type, ins.province, ins.install_zone].filter(Boolean).join(' · ')}</div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 }}>
                      <span className="sc-mpill" style={{ color: bg, background: 'rgba(255,255,255,0.65)' }}>{statusLabel(normStatus(ins.installation_status), ins.work_type)}</span>
                      {ins.phone && <a href={`tel:${ins.phone}`} className="sc-mpill" style={{ textDecoration: 'none', background: 'rgba(255,255,255,0.65)' }}>📞 {ins.phone}</a>}
                      {ins.location_link && <a href={ins.location_link} target="_blank" rel="noreferrer" className="sc-mpill" style={{ textDecoration: 'none', background: 'rgba(255,255,255,0.65)' }}>📍 ดูแผนที่</a>}
                    </div>
                  </div>
                </div>
              )
            })}
            <button className="sc-madd" onClick={() => {
              const d = `${year}-${String(month + 1).padStart(2, '0')}-${String(dayModal.day).padStart(2, '0')}`
              setDayModal(null)
              openAdd()
              setApptDate(d)
            }}>
              + เพิ่มรายการวันนี้
            </button>
          </div>
        </div>
      )}

      {/* สรุปงานติดตั้ง — ข้อความอัพเดตงานล่วงหน้ารายวัน แยกโซนได้ แก้ในกล่องก่อนคัดลอกส่งไลน์ */}
      {summaryModal && (
        <div {...backdropClose(() => setSummaryModal(false))} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 24 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, boxShadow: 'var(--shadow-md)', padding: 28, width: '100%', maxWidth: 620, maxHeight: '88vh', display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
              <h2 style={{ fontSize: 17, fontWeight: 700 }}>สรุปงานติดตั้ง</h2>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button onClick={() => { setSummaryZone([]); setSummaryText(buildInstallSummary([])); setSummaryCopied(false) }}
                  style={{ padding: '5px 12px', borderRadius: 980, border: summaryZone.length === 0 ? 'none' : '1px solid var(--border)', background: summaryZone.length === 0 ? 'var(--blue)' : '#fff', color: summaryZone.length === 0 ? '#fff' : 'var(--ink-3)', fontSize: 12, fontWeight: summaryZone.length === 0 ? 600 : 400, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                  ทุกโซน
                </button>
                {ZONES.map(z => {
                  const on = summaryZone.includes(z)
                  return (
                    <button key={z} onClick={() => {
                      const next = on ? summaryZone.filter(v => v !== z) : [...summaryZone, z]
                      setSummaryZone(next); setSummaryText(buildInstallSummary(next)); setSummaryCopied(false)
                    }}
                      style={{ padding: '5px 12px', borderRadius: 980, border: on ? 'none' : '1px solid var(--border)', background: on ? 'var(--blue)' : '#fff', color: on ? '#fff' : 'var(--ink-3)', fontSize: 12, fontWeight: on ? 600 : 400, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                      {on ? '✓ ' : ''}{z}
                    </button>
                  )
                })}
              </div>
            </div>
            <p style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 10 }}>รวมงานที่ยังไม่เสร็จตั้งแต่วันนี้เป็นต้นไป — แก้ข้อความในกล่องได้ก่อนกดคัดลอก</p>
            <textarea value={summaryText} onChange={e => { setSummaryText(e.target.value); setSummaryCopied(false) }}
              style={{ flex: 1, minHeight: 320, width: '100%', border: '1px solid var(--border)', borderRadius: 10, padding: '12px 14px', fontSize: 13, lineHeight: 1.55, outline: 'none', resize: 'vertical', boxSizing: 'border-box', fontFamily: 'inherit', whiteSpace: 'pre' }} />
            <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
              <button onClick={() => setSummaryModal(false)}
                style={{ flex: 1, padding: '10px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg)', cursor: 'pointer', fontSize: 14 }}>ปิด</button>
              <button onClick={async () => { await navigator.clipboard.writeText(summaryText); setSummaryCopied(true); setTimeout(() => setSummaryCopied(false), 2000) }}
                style={{ flex: 2, padding: '10px', borderRadius: 10, border: 'none', background: summaryCopied ? '#6F8F6A' : 'var(--blue)', color: '#fff', cursor: 'pointer', fontSize: 14, fontWeight: 600, transition: 'background 0.15s' }}>
                {summaryCopied ? '✓ คัดลอกแล้ว' : 'คัดลอกข้อความ'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ยอดติดตั้ง — สรุปยอดติดตั้งสำเร็จ+โบนัสช่างรายเดือน (สูตรตามชีท: ทุน 80% / กำไร 20% / โบนัสรวม 1% ของยอด / หารตามจำนวนช่าง) */}
      {bonusModal && (() => {
        const [by, bm] = bonusMonth.split('-').map(Number)
        // ‼️ นับเข้าเดือนที่ "ติดตั้งเสร็จ" (installed_at) ไม่ใช่เดือนวันนัด — ลงงานกันยา เสร็จตุลา = ยอดตุลา (user สั่ง 29ต.ค.69)
        //    แถวเก่าที่ยังไม่มี installed_at ใช้วันนัดแทน
        const doneAt = (ins: Installation) => ins.installed_at || ins.appointment_datetime
        const done = installs.filter(ins => {
          if (ins.installation_status !== 'ติดตั้งเสร็จ') return false
          const v = doneAt(ins)
          if (!v) return false
          const d = new Date(v)
          if (bonusZones.length && !bonusZones.includes(ins.install_zone)) return false
          if (bonusTech && ins.technician_type !== bonusTech) return false
          return d.getFullYear() === by && d.getMonth() === bm - 1
        })
        const noPrice = done.filter(ins => !(priceOf(ins) > 0))
        const total = done.reduce((s, ins) => s + Math.max(0, priceOf(ins)), 0)
        const cost = total * 0.8
        const profit = total * 0.2
        const bonusTotal = total * 0.01
        const bonusEach = techCount > 0 ? Math.round(bonusTotal / techCount) : 0
        const fmtB = (n: number) => '฿' + n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        const monthOptions = Array.from(new Set(installs.filter(i => doneAt(i)).map(ins => {
          const d = new Date(doneAt(ins)!)
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
        }).concat([bonusMonth]))).sort().reverse()
        const card = (label: string, value: string, color: string) => (
          <div key={label} style={{ flex: 1, minWidth: 140, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 12, padding: '14px 16px' }}>
            <div style={{ fontSize: 11, color: 'var(--ink-3)', fontWeight: 500, marginBottom: 6, whiteSpace: 'nowrap' }}>{label}</div>
            <div style={{ fontSize: 20, fontWeight: 800, color, whiteSpace: 'nowrap' }}>{value}</div>
          </div>
        )
        return (
          <div {...backdropClose(() => setBonusModal(false))} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 24 }}>
            <div onClick={e => e.stopPropagation()} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, boxShadow: 'var(--shadow-md)', padding: 28, width: '100%', maxWidth: 860, maxHeight: '88vh', overflowY: 'auto' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, flexWrap: 'wrap', gap: 10 }}>
                <h2 style={{ fontSize: 17, fontWeight: 700 }}>ยอดติดตั้ง{(bonusZones.length || bonusTech) ? <span style={{ fontSize: 13, fontWeight: 400, color: 'var(--ink-3)' }}> — {[bonusZones.length ? `โซน${bonusZones.join(' + ')}` : '', bonusTech || ''].filter(Boolean).join(' · ')}</span> : null}</h2>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  {/* เลือกโซน — กดได้หลายโซนพร้อมกัน (กดซ้ำเพื่อเอาออก) · ไม่เลือกเลย = ทุกโซน */}
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button onClick={() => setBonusZones([])}
                      style={{ padding: '5px 12px', borderRadius: 980, border: bonusZones.length === 0 ? 'none' : '1px solid var(--border)', background: bonusZones.length === 0 ? 'var(--blue)' : '#fff', color: bonusZones.length === 0 ? '#fff' : 'var(--ink-3)', fontSize: 12, fontWeight: bonusZones.length === 0 ? 600 : 400, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                      ทุกโซน
                    </button>
                    {ZONES.map(z => {
                      const on = bonusZones.includes(z)
                      return (
                        <button key={z} onClick={() => setBonusZones(prev => on ? prev.filter(v => v !== z) : [...prev, z])}
                          style={{ padding: '5px 12px', borderRadius: 980, border: on ? 'none' : '1px solid var(--border)', background: on ? 'var(--blue)' : '#fff', color: on ? '#fff' : 'var(--ink-3)', fontSize: 12, fontWeight: on ? 600 : 400, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                          {on ? '✓ ' : ''}{z}
                        </button>
                      )
                    })}
                  </div>
                  {/* เลือกชนิดช่าง */}
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {([['ทุกช่าง', null], ...TECHS.map(t => [t, t] as [string, string])] as [string, string | null][]).map(([label, val]) => (
                      <button key={label} onClick={() => setBonusTech(val)}
                        style={{ padding: '5px 12px', borderRadius: 980, border: bonusTech === val ? 'none' : '1px solid var(--border)', background: bonusTech === val ? '#C79A4B' : '#fff', color: bonusTech === val ? '#fff' : 'var(--ink-3)', fontSize: 12, fontWeight: bonusTech === val ? 600 : 400, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                        {label}
                      </button>
                    ))}
                  </div>
                  <select value={bonusMonth} onChange={e => setBonusMonth(e.target.value)}
                    style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '6px 12px', fontSize: 13, outline: 'none' }}>
                    {monthOptions.map(m => (
                      <option key={m} value={m}>{TH_MONTHS[Number(m.split('-')[1]) - 1]} {Number(m.split('-')[0]) + 543}</option>
                    ))}
                  </select>
                  <label style={{ fontSize: 12, color: 'var(--ink-3)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    จำนวนช่าง
                    <input type="number" min={1} value={techCount}
                      onChange={e => { const n = Math.max(1, Number(e.target.value) || 1); setTechCount(n); localStorage.setItem('install_tech_count', String(n)) }}
                      style={{ width: 52, border: '1px solid var(--border)', borderRadius: 8, padding: '6px 8px', fontSize: 13, outline: 'none', textAlign: 'center' }} />
                    คน
                  </label>
                  <button onClick={() => setBonusModal(false)} style={{ border: 'none', background: 'rgba(0,0,0,0.10)', borderRadius: 8, padding: '6px 12px', cursor: 'pointer' }}>✕</button>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 12, marginBottom: 20, marginTop: 14, flexWrap: 'wrap' }}>
                {card('งานติดตั้งเสร็จ', `${done.length} งาน`, 'var(--ink)')}
                {card('รวมยอดติดตั้งสำเร็จ', fmtB(total), 'var(--blue)')}
                {card('ทุน 80%', fmtB(cost), 'var(--ink-2)')}
                {card('กำไร 20%', fmtB(profit), '#6F8F6A')}
                {card('โบนัสรวม 1%', fmtB(bonusTotal), '#C79A4B')}
                {card(`โบนัสต่อคน (${techCount} คน)`, '฿' + bonusEach.toLocaleString('th-TH'), 'var(--red)')}
              </div>
              {noPrice.length > 0 && (
                <div style={{ background: '#fff9e6', border: '1px solid #f0d98c', borderRadius: 10, padding: '10px 14px', marginBottom: 16, color: '#b45309', fontSize: 12, fontWeight: 600 }}>
                  ⚠️ งานติดตั้งเสร็จ {noPrice.length} งานยังไม่ลงราคา — ยอดรวมยังไม่นับงานพวกนี้ ({noPrice.map(i => installSerial(i.serial_no)).join(', ')})
                </div>
              )}
              {done.length === 0 ? (
                <p style={{ color: 'var(--ink-3)', textAlign: 'center', padding: 24, fontSize: 13 }}>ยังไม่มีงานติดตั้งเสร็จในเดือนนี้{bonusZones.length ? ` (โซน${bonusZones.join(' + ')})` : ''}{bonusTech ? ` (${bonusTech})` : ''}</p>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border)', background: '#FAFAFA' }}>
                      {['Serial', 'ลูกค้า', 'วันติดตั้งเสร็จ', 'แพลตฟอร์ม', 'โซน', 'ช่าง', 'สถานะชำระ', 'ราคา'].map(h => (
                        <th key={h} style={{ textAlign: h === 'ราคา' ? 'right' : 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {done.map(ins => (
                      <tr key={ins.id} style={{ borderBottom: '1px solid var(--border)' }}>
                        <td style={{ padding: '10px 14px', fontWeight: 700, color: 'var(--ink)' }}>{installSerial(ins.serial_no)}</td>
                        <td style={{ padding: '10px 14px' }}>
                          {(ins.customer_real_name || ins.customer_id)
                            ? <Link href={`/customers?name=${encodeURIComponent(ins.customer_real_name || ins.customer_id)}`} title="เปิดโฟลเดอร์ออเดอร์" style={{ color: 'var(--blue)', fontWeight: 600, textDecoration: 'none' }}>{ins.customer_real_name || ins.customer_id}</Link>
                            : '-'}
                        </td>
                        <td style={{ padding: '10px 14px', color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>
                          {doneAt(ins) ? new Date(doneAt(ins)!).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '-'}
                        </td>
                        <td style={{ padding: '10px 14px', color: 'var(--ink-3)' }}>{ins.platform || '-'}</td>
                        <td style={{ padding: '10px 14px', color: 'var(--ink-3)' }}>{ins.install_zone || '-'}</td>
                        <td style={{ padding: '10px 14px', color: 'var(--ink-3)' }}>{ins.technician_type || '-'}</td>
                        <td style={{ padding: '10px 14px', color: payOf(ins) === 'ชำระครบ' ? '#6F8F6A' : 'var(--ink-3)', fontWeight: payOf(ins) === 'ชำระครบ' ? 600 : 400 }}>{payOf(ins) || '-'}</td>
                        <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 600, color: priceOf(ins) > 0 ? 'var(--ink)' : '#b45309', whiteSpace: 'nowrap' }}>
                          {priceOf(ins) > 0 ? fmtB(priceOf(ins)) : 'ยังไม่ลงราคา'}
                        </td>
                      </tr>
                    ))}
                    <tr>
                      <td colSpan={7} style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 700 }}>รวม</td>
                      <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 800, color: 'var(--blue)', whiteSpace: 'nowrap' }}>{fmtB(total)}</td>
                    </tr>
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )
      })()}

      {/* Add/Edit modal */}
      {modal && (
        <div className="sc-mback" onMouseDown={e => { if (e.target === e.currentTarget) closeModal() }} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16, zIndex: 1000, padding: 24 }}>
          <div className="sc-modal" style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, boxShadow: 'var(--shadow-md)', padding: 28, width: '100%', maxWidth: modal.data.work_type === 'งานติดตั้ง' ? 900 : 680, maxHeight: '90vh', overflowY: 'auto' }}>
            <h2 className="sc-mtitle">
              {modal.mode === 'add' ? '+ เพิ่มรายการติดตั้ง' : 'แก้ไขรายการ'}
            </h2>
            {modal.mode === 'add' && (
              <div style={{ marginBottom: 20, padding: 14, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 10 }}>
                {/* ลากไฟล์ PDF ใบเสนอราคามาวาง → อ่านข้อความแล้วกรอกฟอร์มให้ตรวจก่อนบันทึก */}
                <div
                  onDragOver={e => { e.preventDefault(); setQuoteDragOver(true) }}
                  onDragLeave={() => setQuoteDragOver(false)}
                  onDrop={e => {
                    e.preventDefault(); setQuoteDragOver(false)
                    const f = e.dataTransfer.files[0]
                    if (f) handleQuotePdf(f)
                  }}
                  style={{ border: `2px dashed ${quoteDragOver ? 'var(--blue)' : 'var(--border)'}`, borderRadius: 10, padding: '22px 16px', textAlign: 'center', background: quoteDragOver ? 'var(--blue-bg)' : 'var(--surface)', transition: 'all 0.15s' }}>
                  <div style={{ fontSize: 26, marginBottom: 6 }}>📄</div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)', marginBottom: 4 }}>{parsing ? 'กำลังอ่านใบเสนอราคา…' : 'วางไฟล์ใบเสนอราคาที่นี่'}</div>
                  <div style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 12 }}>รองรับ .pdf</div>
                  <label style={{ display: 'inline-block', padding: '6px 16px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 12, cursor: 'pointer', background: 'var(--bg)', color: 'var(--ink)' }}>
                    เลือกไฟล์
                    <input type="file" accept=".pdf" style={{ display: 'none' }} onChange={e => {
                      const f = e.target.files?.[0]
                      if (f) handleQuotePdf(f)
                      e.target.value = ''
                    }} />
                  </label>
                </div>
                {parsing && <div style={{ marginTop: 10 }}><ReadingNotice text="กำลังอ่านข้อมูล…" sub="ใช้เวลาประมาณ 10-40 วินาที" /></div>}
                {parseError && <div style={{ marginTop: 6, fontSize: 12, color: 'var(--red)' }}>{parseError}</div>}
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
              <div style={{ marginBottom: 12 }}>
                <label style={{ fontSize: 11, color: 'var(--ink-3)', display: 'block', marginBottom: 4 }}>วันที่นัดหมาย</label>
                <div style={{ position: 'relative' }}>
                  <input
                    type="date"
                    value={/^\d{4}-\d{2}-\d{2}$/.test(apptDate) ? apptDate : ''}
                    onChange={e => { if (e.target.value) setApptDate(e.target.value) }}
                    onMouseDown={e => { e.preventDefault(); try { (e.target as HTMLInputElement).showPicker() } catch {} }}
                    style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 7, padding: '7px 10px', fontSize: 13, outline: 'none', boxSizing: 'border-box', color: apptDate ? 'transparent' : 'var(--ink-3)' }} data-missing={missAttr(!/^\d{4}-\d{2}-\d{2}$/.test(apptDate))}
                  />
                  {apptDate && (
                    <div style={{ position: 'absolute', top: 0, left: 0, bottom: 0, display: 'flex', alignItems: 'center', paddingLeft: 10, fontSize: 13, color: 'var(--ink)', pointerEvents: 'none' }}>
                      {apptDate.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1')}
                    </div>
                  )}
                </div>
              </div>
              <div style={{ marginBottom: 12 }}>
                <label style={{ fontSize: 11, color: 'var(--ink-3)', display: 'block', marginBottom: 4 }}>เวลานัด</label>
                <select value={apptTime} onChange={e => setApptTime(e.target.value)}
                  style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 7, padding: '7px 10px', fontSize: 13, outline: 'none' }}>
                  {TIMES.map(t => <option key={t}>{t}</option>)}
                </select>
              </div>
              {sel('ลักษณะงาน', 'work_type', WORK_TYPES)}
              {sel('จาก', 'platform', PLATFORMS)}
              {/* ชุดชื่อเดียวกับช่อง "แอดมิน" ของหมวดออเดอร์ (ชื่อเก่าที่ไม่อยู่ในชุดยังโชว์ให้ตอนแก้) */}
              {sel('ผู้ลงข้อมูล', 'entered_by', [...ADMINS, ...(modal.data.entered_by && !ADMINS.includes(modal.data.entered_by) ? [modal.data.entered_by] : [])])}
              {/* ชื่อลูกค้า — พิมพ์แล้วเดาชื่อจากลูกค้าที่เคยมีในระบบ (ไม่สนตัวพิมพ์เล็ก/ใหญ่) */}
              {(() => {
                const val = String(modal.data.customer_real_name || modal.data.customer_id || '')
                const key = val.trim().toLowerCase()
                const sugs = key
                  ? customerNames
                      .filter(n => n.toLowerCase().includes(key) && n.toLowerCase() !== key)
                      .sort((a, b) => Number(b.toLowerCase().startsWith(key)) - Number(a.toLowerCase().startsWith(key)))
                      .slice(0, 8)
                  : []
                return (
                  <div style={{ marginBottom: 12, position: 'relative' }}>
                    <label style={{ fontSize: 11, color: 'var(--ink-3)', display: 'block', marginBottom: 4 }}>ชื่อลูกค้า</label>
                    <input type="text" autoComplete="off" value={val}
                      onChange={e => { setCustomerName(e.target.value); setNameSugOpen(true) }}
                      onFocus={() => setNameSugOpen(true)}
                      onBlur={() => setTimeout(() => setNameSugOpen(false), 120)}
                      style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 7, padding: '7px 10px', fontSize: 13, outline: 'none', boxSizing: 'border-box' }} data-missing={missAttr(isBlank(val))} />
                    {nameSugOpen && sugs.length > 0 && (
                      <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: '#fff', border: '1px solid var(--border)', borderRadius: 7, boxShadow: '0 4px 16px rgba(0,0,0,0.14)', zIndex: 30, maxHeight: 190, overflowY: 'auto', marginTop: 2 }}>
                        {sugs.map(n => (
                          <div key={n} onMouseDown={e => { e.preventDefault(); setCustomerName(n); setNameSugOpen(false) }}
                            style={{ padding: '7px 10px', fontSize: 13, cursor: 'pointer', color: 'var(--ink)' }}
                            onMouseEnter={e => { (e.currentTarget as HTMLDivElement).style.background = 'var(--bg)' }}
                            onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.background = '#fff' }}>
                            {n}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })()}
              {inp('จังหวัด', 'province')}
              {sel('โซนติดตั้ง', 'install_zone', ZONES)}
              {sel('ช่าง', 'technician_type', TECHS)}
              {inp('เบอร์โทร', 'phone')}
              {sel('การนัดหมาย', 'appointment_status', ['รอนัดหมาย','นัดหมายแล้ว','จัดส่งตามที่อยู่'])}
            </div>
            {inp('ลิงค์โลเคชั่น', 'location_link')}
            <div style={{ marginBottom: 12 }}>
              <label style={{ fontSize: 11, color: 'var(--ink-3)', display: 'block', marginBottom: 4 }}>ที่อยู่</label>
              <textarea value={modal.data.address ?? ''} onChange={e => set('address', e.target.value)} rows={2}
                style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 7, padding: '7px 10px', fontSize: 13, outline: 'none', resize: 'vertical', boxSizing: 'border-box' }} data-missing={missAttr(isBlank(modal.data.address))} />
            </div>
            {/* ช่องรายละเอียดงานเอาออกจากกล่องแล้ว (3พ.ย.69) — งานติดตั้งกรอกรายการสินค้าแทน · งานเก่าที่มีรายละเอียดยังแก้ได้ที่ตาราง */}
            {modal.data.work_type === 'งานติดตั้ง' && itemsModal?.inline && (
              <div style={{ marginBottom: 12 }}>
                <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)', margin: '4px 0 10px' }}>รายการสินค้า</h3>
                {itemsEditor()}
              </div>
            )}
            <div style={{ marginBottom: 12 }}>
              <label style={{ fontSize: 11, color: 'var(--ink-3)', display: 'block', marginBottom: 4 }}>หมายเหตุ</label>
              <textarea value={modal.data.notes ?? ''} onChange={e => set('notes', e.target.value)} rows={2}
                style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 7, padding: '7px 10px', fontSize: 13, outline: 'none', resize: 'vertical', boxSizing: 'border-box' }} data-missing={missAttr(isBlank(modal.data.notes))} />
            </div>

            {ph.trigger()}

            <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
              <button className="sc-mcancel" onClick={closeModal}
                style={{ flex: 1, padding: '10px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg)', cursor: 'pointer', fontSize: 14 }}>ยกเลิก</button>
              <button className="sc-msave" onClick={() => { save() }} disabled={saving}
                style={{ flex: 2, padding: '10px', borderRadius: 10, border: 'none', background: 'var(--blue)', color: '#fff', cursor: 'pointer', fontSize: 14, fontWeight: 600 }}>
                {saving ? 'กำลังบันทึก…' : 'บันทึก'}
              </button>
            </div>
          </div>
          {ph.open && ph.panel()}
        </div>
      )}

      {/* กล่องยืนยัน (ลบรายการติดตั้ง) — ต้องอยู่ท้ายสุดเพื่อทับทุกโมดัล */}
      {confirmDialog}
    </div>
  )
}
