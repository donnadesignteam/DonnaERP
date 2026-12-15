'use client'

// หน้าปฏิทินงานติดตั้ง (ระบบใหม่) — ดูแลเฉพาะ "นัดหมาย" (ตาราง appointments · เลข AP0001)
// รายการสินค้า/ยอด/ผลิต อยู่ที่ออเดอร์ IN ในหมวดออเดอร์ (order_entries.appointment_id ชี้มาที่นี่ · 1 AP มีหลาย IN)
// กติกางาน/สถานะ/สแกน: lib/appointmentMeta.ts · flowchart: docs/install-flow.html
import { useState, useEffect, useMemo } from 'react'
import { supabase } from '@/lib/supabase'
import { HOLIDAYS } from '@/lib/holidays'
import AnchoredMenu from '@/components/AnchoredMenu'
import NotifyBell from '@/components/NotifyBell'
import CreamSelect from '@/components/CreamSelect'
import ProvinceSelect from '@/components/ProvinceSelect'
import { PlatformIcon } from '@/components/BrandMark'
import { useConfirm } from '@/components/ConfirmDialog'
import { useInstallPhotos, photoSaveError } from '@/components/InstallPhotos'
import { useColumnFilters, useHiddenColumns, ColumnPicker, SearchPill, MonthSelect, SortSelect, Tab, type FilterDef } from '@/components/ListFilters'
import { stampActor, oeUpdate } from '@/lib/adminActor'
import { readStaffSession } from '@/lib/staffSession'
import { takeSerialNumber } from '@/lib/serialCounter'
import { formatSerial, matchSerial } from '@/lib/serialNo'
import { qrDataUrl } from '@/lib/qr'
import { linesToHtml, openFormPrintWindow, escPrintHtml, type PrintLine } from '@/lib/orderPrint'
import { usePrintColumns, PrintColumnPicker, PrintScopePicker, printTableHtml, type PrintCol } from '@/components/PrintColumnPicker'
import { backdropClose } from '@/lib/backdrop'
import { ymdLocal } from '@/lib/thaiDate'
import { recordAction, UNDO_SKIP, UNDO_RELOAD } from '@/lib/history'
import { runOps, opUpdate, opInsert, opDelete, type DbOp } from '@/lib/historyOps'
import { syncWorkStatus } from '@/lib/workStatusSync'
import { type InChange, type ApIn, type ApCancelLog, activeInsOf, unfinishedInsOf, inStarted, setInStatus, lastCancelledIns, syncInsWithAp, apDoneShift } from '@/lib/apCancel'
import {
  type Appointment, AP_WORKS, AP_STATUSES, AP_TECHS, AP_ZONES, AP_PAYMENTS, AP_PLATFORMS,
  AP_WORK_BG, AP_STATUS_BG, AP_PAY_INK, apDot, workPatch, datePatch, guessWork, statusPatch, failReset, withHistory,
} from '@/lib/appointmentMeta'

const DAYS = ['จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'อา.']
const TH_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม']
const TIMES = ['8:00', '9:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00']
// นัดเก่าที่เวลาไม่ตรงชั่วโมง (เช่น 9:30 จากปฏิทินเดิม) → แทรกเข้าตัวเลือก ไม่งั้นช่องโชว์ 8:00 หลอกตา
const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0) }
const timeOpts = (v: string) => (!v || TIMES.includes(v) ? TIMES : [...TIMES, v].sort((a, b) => toMin(a) - toMin(b)))
// จังหวัด → โซน (เติมให้เองตอนโซนยังว่าง · จังหวัดอื่นแอดมินเลือกเอง)
const ZONE_BY_PROVINCE: Record<string, string> = { 'เชียงราย': 'เชียงราย', 'เชียงใหม่': 'เชียงใหม่', 'กทม': 'กทม','นนทบุรี': 'กทม', 'ปทุมธานี': 'กทม', 'สมุทรปราการ': 'กทม' }
const CHIP_BG: Record<string, string> = { '#5ac8fa': '#E3EEF2', '#C79A4B': '#FBEAD7', '#C0564A': '#F9E4E1', '#9A7BA0': '#EFE6EF', '#8e8e93': '#ECE9E7' }
const ymdOf = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const apYmd = (s: string | null) => (s ? ymdLocal(s) : '')   // ‼️ ห้าม slice(0,10) — ฐานคืน UTC
const apTime = (s: string | null) => { if (!s) return '9:00'; const d = new Date(s); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}` }
const toIso = (ymd: string, time: string) => new Date(`${ymd}T${time.padStart(5, '0')}:00`).toISOString()
const thDate = (s: string | null, withTime = true) => {
  if (!s) return ''
  // รูปแบบเดียวกับหมวดออเดอร์: 04/12/2569 09:00
  const d = new Date(s)
  return `${d.toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: 'numeric' })}${withTime ? ` ${d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}` : ''}`
}
const by = () => readStaffSession()?.nickname ?? null
// วันที่เลือกเป็นวันร้านปิด (วันหยุดร้าน lib/holidays.ts / วันอาทิตย์) → ข้อความเตือน · ไม่บล็อก (user 10ธ.ค.69)
const closedNote = (ymd: string) => !ymd ? '' : HOLIDAYS[ymd] ? `⚠️ ${HOLIDAYS[ymd]} — วันหยุดร้าน` : new Date(`${ymd}T00:00:00`).getDay() === 0 ? '⚠️ วันอาทิตย์ — ร้านปิด' : ''
const ClosedWarn = ({ ymd }: { ymd: string }) => closedNote(ymd)
  ? <div style={{ fontSize: 11.5, color: '#C0564A', fontWeight: 600, marginTop: 4 }}>{closedNote(ymd)}</div> : null
const AP_SERIAL = (s: string | null) => (s ? formatSerial('appointment', Number(s.replace(/\D/g, '')) || 0) : '')
// ↶ ย้อนของหน้านี้: คำสั่งย้อน/ทำซ้ำของนัด + IN ที่สถานะเปลี่ยนตาม
type ApUndo = { label: string; undo: DbOp[]; redo: DbOp[]; ins: InChange[] }
const apLabel = (a: Appointment, p: Record<string, unknown>) => {
  const s = AP_SERIAL(a.serial_no)
  return p.box === 'cancelled' ? `ยกเลิก ${s}` : p.box === 'done' ? `ติดตั้งเสร็จ ${s}`
    : 'appointment_datetime' in p ? `วันนัด ${s}` : 'work_type' in p ? `งาน ${s} → ${p.work_type}`
    : p.box === 'active' ? `${a.box === 'cancelled' ? 'เอากลับ' : 'ย้ายกลับ'} ${s}` : 'status' in p ? `สถานะ ${s} → ${p.status}` : `แก้ ${s}`
}
let apPageOpen = false   // หน้านี้ยังเปิดอยู่ไหม (กด ↶ จากหน้าอื่น → ไม่มีจอนี้ให้โหลด)
const apGone = { table: 'order_entries', col: 'appointment_id' }   // มี IN ผูกแล้ว = ห้ามลบนัด (IN จะหลุด)
// คอลัมน์นัดที่หน้าออเดอร์จำไว้ (OrderWorkspace apList) — ย้อนช่องพวกนี้/IN จากหน้าอื่น ต้องโหลดหน้านั้นใหม่
const AP_SEEN = ['serial_no', 'customer_name', 'platform', 'address', 'phone', 'location_link', 'province', 'box', 'work_type', 'appointment_datetime']

// ลำดับคอลัมน์ตามการใช้งาน: นัดเมื่อไหร่ → งานอะไร/ถึงไหน → ใคร → ช่าง/ที่ไหน → ติดต่อ → เงิน → อื่นๆ
const COLS = [
  { id: 'date', label: 'วันที่นัดหมาย' }, { id: 'work', label: 'งาน' }, { id: 'status', label: 'สถานะ' },
  { id: 'serial', label: 'Serial' }, { id: 'customer', label: 'ลูกค้า' }, { id: 'platform', label: 'แพลตฟอร์ม' },
  { id: 'tech', label: 'ช่าง' }, { id: 'zone', label: 'โซน' }, { id: 'province', label: 'จังหวัด' },
  { id: 'phone', label: 'เบอร์โทร' }, { id: 'address', label: 'ที่อยู่' }, { id: 'maps', label: 'Maps' },
  { id: 'fee', label: 'ค่าวัดหน้างาน' }, { id: 'pay', label: 'ชำระ' }, { id: 'receipt', label: 'เลขใบเสร็จ' },
  { id: 'notes', label: 'หมายเหตุ' }, { id: 'created', label: 'วันที่สร้าง' }, { id: 'updated', label: 'แก้ไขล่าสุด' },
]

const emptyAp = (): Partial<Appointment> => ({ work_type: '', status: 'รอดำเนินการ', payment_status: 'ยังไม่ชำระ', platform: '', customer_name: '' })

// ── ปฏิทิน (คลาส .sc-* ชุดเดียวกับปฏิทินเดิมใน globals.css) ──
function Calendar({ year, month, selDay, view, aps, onDayClick, onOpen }: {
  year: number; month: number; selDay: number; view: 'month' | 'week' | 'day'; aps: Appointment[]
  onDayClick: (y: number, m: number, d: number) => void; onOpen: (a: Appointment) => void
}) {
  const dim = new Date(year, month + 1, 0).getDate()
  const first = (new Date(year, month, 1).getDay() + 6) % 7
  const weekStart = new Date(year, month, selDay - ((new Date(year, month, selDay).getDay() + 6) % 7))
  const cells: ({ y: number; m: number; d: number } | null)[] = view === 'week'
    ? Array.from({ length: 7 }, (_, i) => { const dt = new Date(weekStart); dt.setDate(dt.getDate() + i); return { y: dt.getFullYear(), m: dt.getMonth(), d: dt.getDate() } })
    : Array.from({ length: Math.ceil((first + dim) / 7) * 7 }, (_, i) => { const d = i - first + 1; return d > 0 && d <= dim ? { y: year, m: month, d } : null })
  const itemsOf = (y: number, m: number, d: number, big = false) => {
    const key = ymdOf(y, m, d)
    const out: React.ReactNode[] = []
    if (HOLIDAYS[key]) out.push(<Chip key="h" bg="#F9E4E1" dot="#C0564A" title={HOLIDAYS[key]} sub="วันหยุดร้าน" big={big} />)
    if (new Date(y, m, d).getDay() === 0) out.push(<Chip key="s" bg="#ECE9E7" dot="#9A9AA6" title="ร้านปิด" sub="วันอาทิตย์" big={big} />)
    aps.filter(a => apYmd(a.appointment_datetime) === key)
      .sort((a, b) => String(a.appointment_datetime).localeCompare(String(b.appointment_datetime)))
      .forEach(a => {
        const c = apDot(a)
        out.push(<Chip key={a.id} bg={CHIP_BG[c] ?? '#F1E4D8'} dot={c} big={big} onClick={() => onOpen(a)}
          title={a.customer_name || '-'}
          sub={[new Date(a.appointment_datetime!).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }), a.work_type, a.status !== 'รอดำเนินการ' ? a.status : '', big ? a.province : ''].filter(Boolean).join(' · ')} />)
      })
    return out
  }
  if (view === 'day') {
    const items = itemsOf(year, month, selDay, true)
    return (
      <div className="sc-dayview">
        <div className="sc-dayview-head">{DAYS[(new Date(year, month, selDay).getDay() + 6) % 7]} {selDay} {TH_MONTHS[month]} {year + 543}</div>
        {items.length === 0 ? <div className="sc-empty">ไม่มีนัดหมายในวันนี้</div> : items}
      </div>
    )
  }
  const todayKey = ymdLocal(new Date())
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
      title={[title, sub].filter(Boolean).join(' · ')} onClick={onClick ? e => { e.stopPropagation(); onClick() } : undefined}>
      <i className="sc-dot" style={{ background: dot }} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="sc-chip-title">{title}</div>
        {sub && <div className="sc-chip-sub">{sub}</div>}
      </div>
    </div>
  )
}

// ช่องจิ้มแก้ข้อความ/ตัวเลขในตาราง
function EditCell({ value, onSave, numeric, width = 140, placeholder = '—', bold }: {
  value: string | number | null; onSave: (v: string) => void; numeric?: boolean; width?: number; placeholder?: string; bold?: boolean
}) {
  const [edit, setEdit] = useState<string | null>(null)
  if (edit !== null) {
    return (
      <input autoFocus value={edit} inputMode={numeric ? 'decimal' : undefined}
        onChange={e => setEdit(e.target.value)}
        onBlur={() => { if (edit !== String(value ?? '')) onSave(edit.trim()); setEdit(null) }}
        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEdit(null) }}
        style={{ border: 'none', borderBottom: '1px solid var(--blue)', background: 'transparent', fontSize: 12, width, outline: 'none', textAlign: numeric ? 'right' : 'left', padding: '2px 0' }} />
    )
  }
  const has = value != null && String(value) !== ''
  return (
    <div onClick={() => setEdit(String(value ?? ''))} title="กดเพื่อแก้"
      style={{ cursor: 'text', minWidth: 30, maxWidth: width + 60, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: numeric ? 'right' : 'left', color: has ? 'var(--ink)' : 'var(--ink-4)', fontWeight: bold && has ? 600 : 400 }}>
      {has ? (numeric ? Number(value).toLocaleString('th-TH') : String(value)) : placeholder}
    </div>
  )
}

// ช่องเลือกในตาราง = หน้าตาเดียวกับหมวดออเดอร์ (OrderWorkspace)
//   มีสีพื้น (bgs) → ป้าย .dn-pill .ow-pill · ไม่มี → ตัวหนังสือ .cs-inline + ลูกศร · inks = สีตัวหนังสือ (เช่น ชำระ)
const CHEV = <svg className="cs-chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
const pick = (value: string, options: string[], bgs: Record<string, string> | null, onChange: (v: string) => void,
  o: { blank?: string; inks?: Record<string, string>; icon?: (v: string) => React.ReactNode } = {}) => {
  const opts = [...(o.blank !== undefined || (!bgs && !o.inks) ? [{ value: '', label: o.blank ?? '—' }] : []),
    ...[...(value && !options.includes(value) ? [value] : []), ...options].map(x => ({ value: x, label: x, ...(o.inks?.[x] ? { color: o.inks[x] } : {}) }))]
  if (bgs) return (
    <CreamSelect value={value} onChange={onChange} className="dn-pill ow-pill" menuMinWidth={160}
      style={{ color: '#6B4326', background: bgs[value] ?? '#EFE3D4' }}
      options={opts} renderValue={c => <span>{c?.label || o.blank || '—'}</span>} />
  )
  const ink = value ? (o.inks?.[value] ?? 'var(--ink)') : 'var(--ink-4)'
  return (
    <CreamSelect value={value} onChange={onChange} className="cs-inline" menuMinWidth={150}
      style={{ border: 'none', background: 'transparent', fontSize: 12, cursor: 'pointer', outline: 'none', padding: 0, color: ink, fontWeight: o.inks && value ? 600 : 400,
        display: 'inline-flex', alignItems: 'center', gap: 6, fontFamily: 'inherit' }}
      options={opts} renderValue={c => (<>
        {value && o.icon?.(value)}
        <span className="cs-value" style={{ color: 'inherit' }}>{c?.label || o.blank || '—'}</span>
        {CHEV}
      </>)} />
  )
}

export default function AppointmentsPage() {
  const [aps, setAps] = useState<Appointment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [box, setBox] = useState<'active' | 'done' | 'cancelled'>('active')
  const [zones, setZones] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [month, setMonthFilter] = useState('all')
  const [calY, setCalY] = useState(new Date().getFullYear())
  const [calM, setCalM] = useState(new Date().getMonth())
  const [selDay, setSelDay] = useState(new Date().getDate())
  const [calView, setCalView] = useState<'month' | 'week' | 'day'>('month')
  const [dayModal, setDayModal] = useState<{ ymd: string } | null>(null)
  const [modal, setModal] = useState<{ data: Partial<Appointment>; date: string; time: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [menu, setMenu] = useState<{ id: string; rect: DOMRect } | null>(null)
  const [editDate, setEditDate] = useState<{ id: string; date: string; time: string; work?: string } | null>(null)   // work = งานที่เลือกค้างไว้ รอใส่วัน
  const [editProv, setEditProv] = useState<string | null>(null)
  const [modalProv, setModalProv] = useState(false)
  const [waitOnly, setWaitOnly] = useState(false)   // แท็บ "รอนัดหมาย" = งานที่ยังไม่มีวันนัด
  const [qrShow, setQrShow] = useState<{ ap: Appointment; img: string } | null>(null)
  const { ask, confirmDialog } = useConfirm()
  const hc = useHiddenColumns('ap_hidden_cols')

  const load = async () => {
    const { data, error: err } = await supabase.from('appointments').select('*').order('appointment_datetime', { ascending: true, nullsFirst: false }).limit(5000)
    if (err) setError(/appointments/.test(err.message) ? 'ยังไม่มีตารางนัดหมาย — ต้องรัน sql/appointments_20261209.sql ก่อน' : err.message)
    else setAps((data ?? []) as Appointment[])
    setLoading(false)
  }
  useEffect(() => {
    load()
    const ch = supabase.channel('appointments-page')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'appointments' }, () => { load() })
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [])

  // ลงกอง ↶ — ย้อนนัดได้เฉพาะถ้ายังไม่มีใครแก้ต่อ (updated_at ยังเป็นของเรา) · IN ย้อนเฉพาะใบที่สถานะยังเป็นอย่างที่ตั้งไว้
  useEffect(() => { apPageOpen = true; return () => { apPageOpen = false } }, [])
  const recordAp = (u: ApUndo) => {
    const ops = (back: boolean): DbOp[] => [...(back ? u.undo : u.redo), ...u.ins.map(c => {
      const want = (back ? c.next : c.prev).order_status
      return opUpdate('order_entries', c.id, back ? c.prev : c.next, 'id', want == null ? undefined : { order_status: want })
    })]
    const go = (back: boolean) => async () => {
      if (!(await runOps(ops(back)))) return UNDO_SKIP
      const now = new Date().toISOString()
      for (const c of u.ins) {
        const st = String((back ? c.prev : c.next).order_status ?? '')
        if (st && st !== 'รอดำเนินการ') await syncWorkStatus(c.on, c.cn, st, now).catch(() => {})
      }
      // กดย้อนจากหน้าอื่น → โหลดหน้านั้นใหม่เฉพาะถ้าเปลี่ยนสิ่งที่หน้านั้นโชว์ (IN / ช่องนัดที่หน้าออเดอร์จำ) — หน้าออเดอร์โหลดหนัก
      if (!apPageOpen) return u.ins.length || u.undo.some(op => op.t !== 'update' || op.table !== 'appointments' || AP_SEEN.some(k => k in op.values)) ? UNDO_RELOAD : undefined
      await load()
    }
    recordAction({ label: u.label, undo: go(true), redo: go(false), undoOps: ops(true), redoOps: ops(false) })
  }
  // แก้แถวเดียว: อัปเดตจอทันที แล้วบันทึก (พลาด = โหลดใหม่ + โชว์ข้อผิดพลาด)
  //   ลงกอง ↶ ให้เอง · opt.ins = IN ที่เปลี่ยนไปก่อนเรียก (ย้อนพร้อมกัน) · hold = ส่งคืนให้ไปลงเองทีหลัง · skip = ไม่ลง
  const patchAp = async (a: Appointment, p0: Record<string, unknown>, opt: { label?: string; ins?: InChange[]; hold?: (u: ApUndo) => void; skip?: boolean } = {}) => {
    // สถานะเปลี่ยนแต่ไม่ได้บอกกล่อง (เปลี่ยนงาน/ใส่วันใหม่ให้นัดที่ติดตั้งเสร็จแล้ว → สถานะกลับรอดำเนินการ) → กล่องตามสถานะ แบบเดียวกับฟอร์มแก้ไข
    //   ไม่งั้นนัดค้างแท็บงานเสร็จทั้งที่สถานะรอดำเนินการ และ IN ค้าง "ติดตั้งแล้ว"
    const p = 'status' in p0 && !('box' in p0) ? { ...statusPatch(a, String(p0.status)), ...p0 } : p0
    const full = stampActor({ ...withHistory(a, p, by()), updated_at: new Date().toISOString() })
    setAps(prev => prev.map(x => (x.id === a.id ? { ...x, ...full } as Appointment : x)))
    const { error: err } = await supabase.from('appointments').update(full).eq('id', a.id)
    if (err) { setError(/photos/.test(err.message) ? photoSaveError(err.message, 'sql/appointments_photos_20261210.sql') : 'บันทึกไม่สำเร็จ: ' + err.message); load() }
    const u: ApUndo = { label: opt.label ?? apLabel(a, p), undo: [], redo: [], ins: [...(opt.ins ?? [])] }
    if (!err) {
      const after = Object.fromEntries(Object.entries(full).filter(([k]) => k !== 'actor_code' && k !== 'actor_name'))
      const before = Object.fromEntries(Object.keys(after).map(k => [k, (a as Record<string, unknown>)[k] ?? null]))
      u.undo.push(opUpdate('appointments', a.id, before, 'id', { updated_at: after.updated_at }, true))
      u.redo.push(opUpdate('appointments', a.id, after, 'id', { updated_at: a.updated_at }, true))
    }
    // แก้ลูกค้า/ที่อยู่ของ AP → ออเดอร์ IN ที่ผูกอัปเดตตาม (IN ไม่ให้แก้ช่องพวกนี้เอง — user 11ธ.ค.69)
    const SYNC = ['customer_name', 'phone', 'platform', 'address', 'location_link', 'province'] as const
    const inPatch = Object.fromEntries(SYNC.filter(k => k in p).map(k => [k, p[k] ?? (k === 'customer_name' ? '' : null)]))
    if (!err && Object.keys(inPatch).length) {
      const { error: e2 } = await oeUpdate({ ...inPatch, updated_at: new Date().toISOString() }).eq('appointment_id', a.id)
      if (e2) setError('บันทึกนัดแล้ว แต่อัปเดตออเดอร์ IN ไม่สำเร็จ: ' + e2.message)
      else {
        u.undo.push(opUpdate('order_entries', a.id, Object.fromEntries(Object.keys(inPatch).map(k => [k, (a as Record<string, unknown>)[k] ?? (k === 'customer_name' ? '' : null)])), 'appointment_id'))
        u.redo.push(opUpdate('order_entries', a.id, inPatch, 'appointment_id'))
      }
    }
    // ติดตั้งเสร็จ ↔ ย้ายกลับ → IN ที่ผูกเป็น จัดส่งแล้ว / รอติดตั้ง ตาม (ดู syncInsWithAp)
    const shift = 'box' in p ? apDoneShift(a.box, String(p.box)) : null
    if (!err && shift !== null) {
      try { u.ins.push(...await syncInsWithAp(a.id, shift, by())) }
      catch (e) { setError('บันทึกนัดแล้ว แต่อัปเดตสถานะออเดอร์ IN ไม่สำเร็จ: ' + (e as Error).message) }
    }
    // ใส่เลขใบเสร็จ → ส่งคิวให้บอทเครื่องร้านไปเช็คใน FlowAccount ว่าชำระแล้วหรือยัง
    if (!err && typeof p.receipt_no === 'string' && p.receipt_no && a.payment_status !== 'ชำระแล้ว')
      await supabase.from('flow_requests').insert({ kind: 'receipt', doc_no: p.receipt_no, ref_id: a.id })
    if (opt.hold) opt.hold(u)
    else if (!opt.skip && (u.undo.length || u.ins.length)) recordAp(u)
    return !err
  }
  const recheckReceipt = async (a: Appointment) => {
    if (!a.receipt_no) return
    const { error: err } = await supabase.from('flow_requests').insert({ kind: 'receipt', doc_no: a.receipt_no, ref_id: a.id })
    if (err) { setError('ส่งเช็กใบเสร็จไม่สำเร็จ: ' + err.message); return }
    patchAp(a, { receipt_note: 'รอบอทเช็ค…' }, { skip: true })
  }

  const filterDefs: FilterDef<Appointment>[] = [
    { id: 'date', label: 'วันที่นัดหมาย', kind: 'date', get: a => a.appointment_datetime },
    { id: 'work', label: 'งาน', kind: 'pick', get: a => a.work_type, options: AP_WORKS },
    { id: 'serial', label: 'Serial', kind: 'text', get: a => a.serial_no },
    { id: 'customer', label: 'ลูกค้า', kind: 'text', get: a => a.customer_name },
    { id: 'platform', label: 'แพลตฟอร์ม', kind: 'pick', get: a => a.platform },
    { id: 'fee', label: 'ค่าวัดหน้างาน', kind: 'num', get: a => a.measure_fee },
    { id: 'pay', label: 'ชำระ', kind: 'pick', get: a => a.payment_status, options: AP_PAYMENTS },
    { id: 'receipt', label: 'เลขใบเสร็จ', kind: 'text', get: a => a.receipt_no },
    { id: 'status', label: 'สถานะ', kind: 'pick', get: a => a.status, options: AP_STATUSES },
    { id: 'created', label: 'วันที่สร้าง', kind: 'date', get: a => a.created_at },
    { id: 'province', label: 'จังหวัด', kind: 'pick', get: a => a.province },
    { id: 'zone', label: 'โซน', kind: 'pick', get: a => a.install_zone },
    { id: 'tech', label: 'ช่าง', kind: 'pick', get: a => a.technician },
    { id: 'updated', label: 'แก้ไขล่าสุด', kind: 'date', get: a => a.updated_at },
  ]
  const cf = useColumnFilters(filterDefs)

  const inBox = aps.filter(a => (a.box || 'active') === box && (!waitOnly || box !== 'active' || a.work_type === 'รอนัดหมาย'))
  const byZone = zones.length ? inBox.filter(a => zones.includes(a.install_zone ?? '')) : inBox
  const byMonth = month === 'all' ? byZone : byZone.filter(a => apYmd(a.appointment_datetime).startsWith(month))
  const q = search.trim().toLowerCase()
  const filtered = !q ? byMonth : byMonth.filter(a => matchSerial(a.serial_no, q) ||
    [a.customer_name, a.platform, a.province, a.install_zone, a.phone, a.address, a.notes, a.receipt_no, a.technician].some(v => (v ?? '').toLowerCase().includes(q)))
  // ตั้งต้น: สร้างใหม่ไว้บนสุด (user 10ธ.ค.69) — เรียงแบบอื่นเลือกได้ที่ปุ่มเรียง
  const displayed = cf.apply([...filtered].sort((a, b) => b.created_at.localeCompare(a.created_at)))
  const calAps = aps.filter(a => a.box !== 'cancelled' && a.appointment_datetime && (!zones.length || zones.includes(a.install_zone ?? '')))
  const months = useMemo(() => [...new Set(aps.map(a => apYmd(a.appointment_datetime).slice(0, 7)).filter(Boolean))].sort().reverse(), [aps])
  const count = (b: string) => aps.filter(a => (a.box || 'active') === b).length

  const shiftCal = (n: number) => {
    if (calView === 'month') { const d = new Date(calY, calM + n, 1); setCalY(d.getFullYear()); setCalM(d.getMonth()) }
    else { const d = new Date(calY, calM, selDay + n * (calView === 'week' ? 7 : 1)); setCalY(d.getFullYear()); setCalM(d.getMonth()); setSelDay(d.getDate()) }
  }
  const calTitle = `${TH_MONTHS[calM]} ${calY + 543}`

  // ── เพิ่ม/แก้ในกล่อง ──
  // รูปแนบนัดหมาย (คอลัมน์ appointments.photos · ไฟล์บน R2 โฟลเดอร์ appointments/) — sql/appointments_photos_20261210.sql
  const ph = useInstallPhotos({ prefix: 'appointments', title: 'รูป' })
  const closeModal = () => { setModal(null); ph.cancel() }
  const openAdd = (ymd = '') => { ph.begin([], null); setModal({ data: emptyAp(), date: ymd, time: '9:00' }) }
  // กดชื่อลูกค้าบนปฏิทิน → ป๊อปอัปรายละเอียดนัดหมาย (กี่โมง งานอะไร ลูกค้า ที่อยู่ ช่าง ออเดอร์ IN ที่ผูก) — user 10ธ.ค.69
  type InRow = { id: string; serial_no: string | null; price: number | null; order_status: string | null }
  const [apView, setApView] = useState<{ ap: Appointment; ins: InRow[] | null } | null>(null)
  const openFromCal = async (a: Appointment) => {
    setDayModal(null)
    setApView({ ap: a, ins: null })
    const { data } = await supabase.from('order_entries').select('id, serial_no, price, order_status, created_at').eq('appointment_id', a.id).order('created_at', { ascending: true })
    setApView(v => (v && v.ap.id === a.id ? { ...v, ins: ((data ?? []) as InRow[]).filter(o => o.order_status !== 'ยกเลิก') } : v))
  }
  // ลิงก์ "มาจาก AP" ในหมวดออเดอร์ (/appointments?ap=<id>) → เปิดรายละเอียดนัดนั้นให้เลย (ครั้งเดียวหลังโหลดเสร็จ)
  const [deepDone, setDeepDone] = useState(false)
  useEffect(() => {
    if (deepDone || loading) return
    setDeepDone(true)
    const id = new URLSearchParams(window.location.search).get('ap')
    const a = id ? aps.find(x => x.id === id) : undefined
    if (a) { setBox(((a.box || 'active') as 'active' | 'done' | 'cancelled')); openFromCal(a) }
    else if (id) setError('ไม่พบนัดหมายนี้ (อาจถูกลบไปแล้ว)')
  }, [loading, aps, deepDone])   // eslint-disable-line react-hooks/exhaustive-deps
  const openEdit = (a: Appointment) => { ph.begin(a.photos, a.id); setModal({ data: { ...a }, date: apYmd(a.appointment_datetime), time: apTime(a.appointment_datetime) }) }
  const setF = (k: keyof Appointment, v: unknown) => setModal(m => (m ? { ...m, data: { ...m.data, [k]: v } } : m))
  const saveModal = async () => {
    if (!modal) return
    const d = modal.data
    if (!String(d.customer_name ?? '').trim()) { setError('ใส่ชื่อลูกค้าก่อน'); return }
    if (d.work_type && d.work_type !== 'รอนัดหมาย' && !modal.date) { setError(`งาน${d.work_type} ต้องใส่วันที่นัดหมาย — ยังไม่รู้วัน ให้เลือกงาน "รอนัดหมาย"`); return }
    setSaving(true); setError('')
    const iso = modal.date ? toIso(modal.date, modal.time) : null
    const row: Record<string, unknown> = {
      customer_name: String(d.customer_name ?? '').trim() || null, platform: d.platform || null,
      measure_fee: d.measure_fee === null || d.measure_fee === undefined || String(d.measure_fee) === '' ? null : Number(d.measure_fee),
      payment_status: d.payment_status || 'ยังไม่ชำระ', receipt_no: d.receipt_no || null,
      province: d.province || null, install_zone: d.install_zone || null, technician: d.technician || null,
      address: d.address || null, phone: d.phone || null, location_link: d.location_link || null, notes: d.notes || null,
      appointment_datetime: iso,
      // ใส่วันแต่งานยังรอนัดหมาย → เดางานแบบเดียวกับ datePatch (ยังไม่เคยวัด = วัดหน้างาน · วัดแล้ว/รอแก้/เสร็จ50% = ติดตั้ง)
      work_type: iso ? (!d.work_type || d.work_type === 'รอนัดหมาย' ? guessWork(d) : d.work_type) : 'รอนัดหมาย',
      status: d.status || 'รอดำเนินการ',
    }
    // แตะรูปเท่านั้นถึงส่งคอลัมน์ photos (ยังไม่ได้รัน SQL เพิ่มคอลัมน์ → ส่วนอื่นยังบันทึกได้)
    if (ph.isDirty()) row.photos = ph.photos
    try {
      if (d.id) {
        const orig = aps.find(a => a.id === d.id)!
        // ส่งเฉพาะช่องที่เปลี่ยน — กันประวัติสถานะงอกทุกครั้งที่กดบันทึก และกันเขียนทับช่องที่คนอื่นแก้ระหว่างเปิดกล่อง
        const same = (k: string) => k === 'appointment_datetime'
          ? (row[k] ? new Date(String(row[k])).getTime() : null) === (orig.appointment_datetime ? new Date(orig.appointment_datetime).getTime() : null)
          : JSON.stringify(row[k] ?? null) === JSON.stringify((orig as Record<string, unknown>)[k] ?? null)
        const diff: Record<string, unknown> = Object.fromEntries(Object.entries(row).filter(([k]) => !same(k)))
        // กติกาเดียวกับแก้ในตาราง: เปลี่ยนงานหลังงานก่อน "เสร็จ" → สถานะกลับรอดำเนินการ (ถ้าไม่ได้เลือกสถานะเอง) · ติดตั้งเสร็จ ↔ กล่องงานเสร็จ
        if ('work_type' in diff && !('status' in diff)) Object.assign(diff, workPatch(orig, String(diff.work_type)), { work_type: diff.work_type })
        if (diff.status === 'ติดตั้งเสร็จ' && (orig.box || 'active') === 'active' && !(await askInstallDone(orig))) { setSaving(false); return }
        if ('status' in diff) Object.assign(diff, statusPatch(orig, String(diff.status)))
        // เปลี่ยนเป็นรอแก้/เสร็จ50% แต่ไม่ได้แก้วันในกล่อง → ล้างวันเก่า (ใส่วันใหม่มาด้วย = ใช้วันใหม่)
        const reset = 'status' in diff && !('appointment_datetime' in diff) ? failReset(orig, String(diff.status)) : null
        if (reset) Object.assign(diff, reset)
        if (Object.keys(diff).length && !(await patchAp(orig, diff))) { setSaving(false); return }
      } else {
        const n = await takeSerialNumber('appointment', aps.map(a => a.serial_no))
        const ins = stampActor({ ...row, ...statusPatch({ box: 'active' }, String(row.status)), serial_no: formatSerial('appointment', n), status_history: [{ status: row.status, work: row.work_type, at: new Date().toISOString(), by: by() }] })
        const { data, error: err } = await supabase.from('appointments').insert(ins).select().single()
        if (err) throw err
        const nu = data as Appointment
        setAps(prev => [...prev, nu])
        recordAp({ label: `ลง ${AP_SERIAL(nu.serial_no)}`, undo: [opDelete('appointments', nu.id, 'id', { when: { updated_at: nu.updated_at }, unless: apGone })], redo: [opInsert('appointments', nu)], ins: [] })
        if (row.receipt_no) await supabase.from('flow_requests').insert({ kind: 'receipt', doc_no: row.receipt_no, ref_id: (data as Appointment).id })
      }
      ph.commit()
      setModal(null)
    } catch (e) { const m = String((e as Error).message ?? e); setError(/photos/.test(m) ? photoSaveError(m, 'sql/appointments_photos_20261210.sql') : 'บันทึกไม่สำเร็จ: ' + m) }
    setSaving(false)
  }

  // ── ปริ้นใบนัด + QR (สแกนแล้วไปหน้า /scan?ap=<id>) ──
  // บน localhost: QR ชี้ไป IP เครื่องในวง Wi-Fi แทน (มือถือเปิด localhost ไม่ได้) — /api/lan-origin
  const [lanOrigin, setLanOrigin] = useState<string | null>(null)
  useEffect(() => {
    if (!/^(localhost|127\.0\.0\.1)$/.test(window.location.hostname)) return
    fetch('/api/lan-origin').then(r => r.json()).then(j => setLanOrigin(j.origin ?? null)).catch(() => {})
  }, [])
  const scanUrl = (a: Appointment) => `${lanOrigin ?? window.location.origin}/scan?ap=${a.id}`
  const printAp = async (a: Appointment) => {
    const win = window.open('', '_blank', 'width=1200,height=750')
    if (!win) { setError('เบราว์เซอร์บล็อก popup — โปรดอนุญาต popup เพื่อปริ้น'); return }
    win.document.write('<!DOCTYPE html><meta charset="UTF-8"><body style="font-family:sans-serif;padding:24px;color:#666">กำลังเตรียมเอกสาร…</body>')
    const lines: PrintLine[] = []
    const push = (t: string) => lines.push({ t })
    push(`${a.work_type} ${AP_SERIAL(a.serial_no)} · ${a.appointment_datetime ? thDate(a.appointment_datetime) + ' น.' : 'ยังไม่ได้นัดหมาย'}`)
    const tl = [a.technician, a.install_zone, a.province].filter(Boolean).join(' · '); if (tl) push(tl)
    if (a.status !== 'รอดำเนินการ') push(`สถานะ: ${a.status}`)
    push('')
    push([a.platform, a.customer_name].filter(Boolean).join(': '))
    if (a.phone) push(a.phone)
    if (a.address) push(a.address)
    if (a.location_link) push(a.location_link)
    if (a.measure_fee) push(`ค่าวัดหน้างาน ${Number(a.measure_fee).toLocaleString('th-TH')} บาท (${a.payment_status})`)
    if (a.notes) push(`หมายเหตุ: ${a.notes}`)
    const qr = (await qrDataUrl(scanUrl(a))) || undefined
    openFormPrintWindow([{ html: linesToHtml(lines), qr }], `${AP_SERIAL(a.serial_no)} ${a.customer_name ?? ''}`, win)
  }
  const showQr = async (a: Appointment) => setQrShow({ ap: a, img: await qrDataUrl(scanUrl(a)) })

  // ยกเลิก AP — มี IN ผูกอยู่ → กล่องเลือกยกเลิก IN ทีละใบ (ยังไม่เริ่มผลิต = ติ๊กให้ · ตัดผ้าแล้ว = ไม่ติ๊ก ให้แอดมินตัดสิน) — lib/apCancel.ts
  const [cancelBox, setCancelBox] = useState<{ ap: Appointment; ins: ApIn[]; pick: string[]; busy: boolean } | null>(null)
  const cancelAp = async (a: Appointment) => {
    let ins: ApIn[]
    try { ins = await activeInsOf(a.id) } catch (e) { setError('โหลดออเดอร์ IN ไม่สำเร็จ: ' + (e as Error).message); return }
    if (ins.length) { setCancelBox({ ap: a, ins, pick: ins.filter(o => !inStarted(o.order_status)).map(o => o.id), busy: false }); return }
    if (!(await ask(`ยกเลิกนัดหมาย ${AP_SERIAL(a.serial_no)} ${a.customer_name ?? ''}?\n(ลูกค้าแค่เลื่อนวัน → ไม่ต้องยกเลิก ให้ล้างวันนัดแทน)`))) return
    await doCancelAp(a, [])
  }
  const doCancelAp = async (a: Appointment, cancelIns: ApIn[]) => {
    const now = new Date().toISOString()
    let ins: InChange[]
    try { ins = await setInStatus(cancelIns.map(o => ({ ...o, status: 'ยกเลิก' })), by()) } catch (e) { setError('ยกเลิกออเดอร์ IN ไม่สำเร็จ: ' + (e as Error).message); return false }
    const log: ApCancelLog = { status: 'ยกเลิก', at: now, by: by(), ins: cancelIns.map(o => ({ id: o.id, prev: o.order_status || 'รอดำเนินการ' })) }
    return patchAp(a, { box: 'cancelled', cancelled_at: now, status_history: [...(a.status_history ?? []), log] }, { ins })
  }
  // ถามก่อนย้าย AP เข้ากล่องงานเสร็จ · มี IN ยังไม่ติ๊กงานเสร็จ (ยังไม่ถึงรอติดตั้ง) → เตือนชื่อใบ (IN พวกนั้นจะยังค้างในรายการออเดอร์จนกว่าจะติ๊ก)
  const askInstallDone = async (a: Appointment) => {
    const left = await unfinishedInsOf(a.id).catch(() => [] as ApIn[])
    const warn = left.length ? `\n\n⚠️ ออเดอร์ IN ยังผลิตไม่เสร็จ ${left.length} ใบ: ${left.map(o => `${o.serial_no || '(ไม่มีเลข)'} (${o.order_status || 'รอดำเนินการ'})`).join(', ')}\nใบพวกนี้จะยังอยู่ในรายการออเดอร์จนกว่าจะติ๊กงานเสร็จ` : ''
    return ask(`${AP_SERIAL(a.serial_no)} ${a.customer_name ?? ''} ติดตั้งเสร็จแล้ว?\n(ย้ายไปแท็บงานเสร็จ)${warn}`, { okText: 'ติดตั้งเสร็จ', danger: !!left.length })
  }
  const restoreAp = async (a: Appointment) => {
    // ลงกอง ↶ ทีเดียวตอนจบ (รวม IN ที่เอากลับด้วย)
    const held: ApUndo[] = []
    const fin = () => held.filter(u => u.undo.length || u.ins.length).forEach(recordAp)
    const ok = await patchAp(a, { box: 'active', cancelled_at: null, done_at: null, ...(a.status === 'ติดตั้งเสร็จ' ? { status: 'รอดำเนินการ' } : {}) }, { hold: u => held.push(u) })
    if (!ok || a.box !== 'cancelled') return fin()
    // คืน IN ที่ยกเลิกไปพร้อม AP (เฉพาะใบที่ยังเป็นยกเลิกอยู่)
    const logged = lastCancelledIns(a.status_history as ApCancelLog[])
    if (!logged.length) return fin()
    const { data } = await supabase.from('order_entries').select('id, serial_no, order_number, customer_name, order_status').in('id', logged.map(l => l.id))
    const back = ((data ?? []) as ApIn[]).filter(o => o.order_status === 'ยกเลิก')
    if (!back.length || !(await ask(`เอาออเดอร์ IN ที่ยกเลิกไปพร้อมนัดนี้กลับมาด้วยไหม?\n${back.map(o => o.serial_no || '(ไม่มีเลข)').join(', ')}`, { okText: 'เอากลับมาด้วย', cancelText: 'ไม่ต้อง' }))) return fin()
    try { held[0]?.ins.push(...await setInStatus(back.map(o => ({ ...o, status: logged.find(l => l.id === o.id)?.prev || 'รอดำเนินการ' })), by())) }
    catch (e) { setError('คืนออเดอร์ IN ไม่สำเร็จ: ' + (e as Error).message) }
    fin()
  }
  const deleteAp = async (a: Appointment) => {
    // ‼️ มี IN ผูกอยู่ห้ามลบ — IN จะหลุดเป็นใบไม่มี AP แล้วตอนแก้ใบจะไปสร้างแถวในปฏิทินเก่า
    const { count: inCount, error: cErr } = await supabase.from('order_entries').select('id', { count: 'exact', head: true }).eq('appointment_id', a.id)
    if (cErr) { setError('เช็กออเดอร์ IN ไม่สำเร็จ: ' + cErr.message); return }
    if (inCount) { setError(`ลบ ${AP_SERIAL(a.serial_no)} ไม่ได้ — มีออเดอร์ IN ผูกอยู่ ${inCount} ใบ · ใช้ "ยกเลิก" แทน หรือเปลี่ยน AP ของออเดอร์ IN ก่อน`); return }
    if (!(await ask(`ลบ ${AP_SERIAL(a.serial_no)} ${a.customer_name ?? ''} ทิ้งถาวร?`, { danger: true, okText: 'ลบ' }))) return
    const { error: err } = await supabase.from('appointments').delete().eq('id', a.id)
    if (err) { setError('ลบไม่สำเร็จ: ' + err.message); return }
    setAps(prev => prev.filter(x => x.id !== a.id))
    recordAp({ label: `ลบ ${AP_SERIAL(a.serial_no)}`, undo: [opInsert('appointments', a)], redo: [opDelete('appointments', a.id, 'id', { when: { updated_at: a.updated_at }, unless: apGone })], ins: [] })
  }

  // ── ปุ่มหัวหน้า (เหมือนปฏิทินงานติดตั้งเดิม): ยอดติดตั้ง · สรุปงานติดตั้ง · ปริ้น ──
  const daysTo = (s: string | null) => {
    if (!s) return null
    const t = new Date(); t.setHours(0, 0, 0, 0)
    const d = new Date(s); d.setHours(0, 0, 0, 0)
    return Math.round((d.getTime() - t.getTime()) / 86400000)
  }

  // ปริ้นตาราง — "ตารางที่เห็นอยู่" หรือ "นัดหมายใน N วัน" แล้วเลือกคอลัมน์ · หรือปริ้นปฏิทิน
  const [printAsk, setPrintAsk] = useState(false)
  const [printColStep, setPrintColStep] = useState(false)
  const [printScope, setPrintScope] = useState<'tab' | 'days'>('tab')
  const [printMaxDays, setPrintMaxDays] = useState(3)
  const printCols = usePrintColumns('appointments-v1')
  const printColDefs = (): PrintCol<Appointment>[] => {
    const esc = (v: unknown) => escPrintHtml(String(v ?? ''))
    const cellById: Record<string, (a: Appointment) => string> = {
      date: a => a.appointment_datetime ? esc(thDate(a.appointment_datetime)) : 'รอนัดหมาย',
      work: a => esc(a.work_type), status: a => esc(a.status), serial: a => esc(AP_SERIAL(a.serial_no)),
      customer: a => esc(a.customer_name), tech: a => esc(a.technician), zone: a => esc(a.install_zone), province: a => esc(a.province),
      phone: a => esc(a.phone), address: a => esc(a.address), maps: a => esc(a.location_link), platform: a => esc(a.platform),
      fee: a => a.measure_fee == null ? '-' : esc(Number(a.measure_fee).toLocaleString('th-TH')),
      pay: a => esc(a.payment_status), receipt: a => esc(a.receipt_no), notes: a => esc(a.notes),
      created: a => esc(thDate(a.created_at, false)), updated: a => esc(a.updated_at ? thDate(a.updated_at) : ''),
    }
    return COLS.map(c => ({ key: c.id, label: c.label, cell: cellById[c.id], ...(['maps', 'created', 'updated', 'receipt'].includes(c.id) ? { off: true } : {}) }))
  }
  const printColsOn = printColDefs().filter(c => printCols.isOn(c)).length
  const getPrintRows = (maxDays: number) => aps.filter(a => (a.box || 'active') === 'active' && a.appointment_datetime &&
    (!zones.length || zones.includes(a.install_zone ?? ''))).filter(a => { const d = daysTo(a.appointment_datetime); return d !== null && d >= 0 && d < maxDays })
    .sort((a, b) => String(a.appointment_datetime).localeCompare(String(b.appointment_datetime)))
  const printTable = () => {
    const rows = printScope === 'days' ? getPrintRows(printMaxDays) : displayed
    if (!rows.length) { setError('ไม่มีรายการให้ปริ้น'); return }
    const win = window.open('', '_blank', 'width=1200,height=750')
    if (!win) { setError('เบราว์เซอร์บล็อก popup — โปรดอนุญาต popup เพื่อปริ้น'); return }
    const zonePart = zones.length ? ` · โซน${zones.join(' + ')}` : ''
    const title = printScope === 'days'
      ? `นัดหมายใน ${printMaxDays} วัน${zonePart} — ${new Date().toLocaleDateString('th-TH-u-ca-gregory', { day: 'numeric', month: 'short', year: 'numeric' })}`
      : `นัดหมาย — ${month === 'all' ? 'ทุกเดือน' : month}${zonePart}`
    win.document.write(`<!DOCTYPE html><html lang="th"><head><meta charset="UTF-8"><title>ปริ้นนัดหมาย</title><style>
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
    <h2>${escPrintHtml(title)} (${rows.length} รายการ)</h2>
    ${printTableHtml(rows, printCols.pick(printColDefs()))}</body></html>`)
    win.document.close()
  }

  // สรุปงานติดตั้ง — ข้อความส่งไลน์ ฟอร์แมตเดียวกับของเดิม: นัดหมายที่ยังไม่เสร็จตั้งแต่วันนี้ จัดกลุ่มรายวัน
  const [summaryModal, setSummaryModal] = useState(false)
  const [summaryZone, setSummaryZone] = useState<string[]>([])
  const [summaryText, setSummaryText] = useState('')
  const [summaryCopied, setSummaryCopied] = useState(false)
  const buildSummary = (zs: string[]): string => {
    const TH_DAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์']
    const DIVIDER = '______________________________________________'
    const up = aps.filter(a => (a.box || 'active') === 'active' && a.appointment_datetime && (daysTo(a.appointment_datetime) ?? -1) >= 0 &&
      (!zs.length || zs.includes(a.install_zone ?? '')))
      .sort((a, b) => String(a.appointment_datetime).localeCompare(String(b.appointment_datetime)))
    const lines: string[] = ['🔥อัพเดตงานติดตั้ง+วัดหน้างาน🔥', `           #${zs.length ? zs.join(' #') : 'ทุกโซน'}`]
    let cur = ''
    up.forEach(a => {
      const d = new Date(a.appointment_datetime!)
      if (d.toDateString() !== cur) {
        cur = d.toDateString()
        lines.push(DIVIDER, `📍วัน${TH_DAYS[d.getDay()]} ที่ ${String(d.getDate()).padStart(2, '0')}/${d.getMonth() + 1}/${d.getFullYear()} `)
      } else lines.push('', 'ต่อด้วย', '')
      const label = a.status === 'รอแก้' || a.status === 'เสร็จ50%' ? `${a.work_type} (${a.status})` : a.work_type
      lines.push(`- ${d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น. ${label}`)
      const who = [a.platform, [a.customer_name, a.province ? `(${a.province})` : ''].filter(Boolean).join(' ')].filter(Boolean)
      if (who.length) lines.push(who.join(': '))
      if ((a.phone ?? '').trim()) lines.push(`เบอร์ : ${a.phone!.trim()}`)
      if ((a.notes ?? '').trim()) lines.push(a.notes!.trim())
      if ((a.location_link ?? '').trim()) lines.push('พิกัด', a.location_link!.trim())
    })
    if (!up.length) lines.push(DIVIDER, '— ไม่มีงานค้างตั้งแต่วันนี้เป็นต้นไป —')
    lines.push(DIVIDER)
    return lines.join('\n')
  }
  const openSummary = () => { setSummaryZone(zones); setSummaryText(buildSummary(zones)); setSummaryCopied(false); setSummaryModal(true) }

  // ยอดติดตั้ง — นัดหมายที่ติดตั้งสำเร็จ (กล่องงานเสร็จ) ในเดือนที่เสร็จ · ยอด = ผลรวมออเดอร์ IN ที่ผูกกับ AP นั้น
  // สูตรเดิม (ชีท): ทุน 80% / กำไร 20% / โบนัสรวม 1% / หารจำนวนช่าง
  const [bonusModal, setBonusModal] = useState(false)
  const [bonusZones, setBonusZones] = useState<string[]>([])
  const [bonusTech, setBonusTech] = useState<string | null>(null)
  const [bonusMonth, setBonusMonth] = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` })
  const [techCount, setTechCount] = useState(3)
  const [inOrders, setInOrders] = useState<{ appointment_id: string; price: number | null; payment_status: string | null; order_status: string | null; serial_no: string | null }[] | null>(null)
  const openBonus = async () => {
    setBonusModal(true)
    const n = Number(localStorage.getItem('install_tech_count')); if (n > 0) setTechCount(n)   // จำนวนช่างที่ตั้งไว้ (ใช้ร่วมกับหน้าเดิม)
    const { data, error: err } = await supabase.from('order_entries').select('appointment_id, price, payment_status, order_status, serial_no').not('appointment_id', 'is', null).limit(5000)
    if (err) setError('โหลดออเดอร์ IN ไม่สำเร็จ: ' + err.message)
    setInOrders((data ?? []) as typeof inOrders)
  }

  const fld = (label: string, node: React.ReactNode) => (
    <div style={{ marginBottom: 12 }}>
      <label style={{ fontSize: 11, color: 'var(--ink-3)', display: 'block', marginBottom: 4 }}>{label}</label>
      {node}
    </div>
  )
  const inpStyle: React.CSSProperties = { width: '100%', border: '1px solid var(--border)', borderRadius: 7, padding: '7px 10px', fontSize: 13, outline: 'none', boxSizing: 'border-box' }
  const inp = (label: string, k: keyof Appointment, type = 'text') => fld(label,
    <input type={type} value={String(modal?.data[k] ?? '')} onChange={e => setF(k, e.target.value)} style={inpStyle}
      data-missing={String(modal?.data[k] ?? '').trim() ? undefined : ''} />)   // ยังไม่กรอก = พื้นเหลืองจาง เหมือนหมวดออเดอร์
  const sel = (label: string, k: keyof Appointment, opts: string[], optional = false) => fld(label,
    <select value={String(modal?.data[k] ?? '')} onChange={e => setF(k, e.target.value)} style={inpStyle}
      data-missing={optional || String(modal?.data[k] ?? '').trim() ? undefined : ''}>
      <option value="">— เลือก —</option>{opts.map(o => <option key={o}>{o}</option>)}
    </select>)

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28 }}>
        <div>
          <h1 style={{ fontSize: 32, fontWeight: 700, color: '#4A3122', letterSpacing: '-0.5px' }}>ปฏิทินนัดหมาย</h1>
          <p style={{ fontSize: 15, color: 'var(--ink-2)', marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>{aps.filter(a => (a.box || 'active') === 'active').length} นัดหมาย · วัดหน้างาน / ติดตั้ง (เลข AP)</p>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <NotifyBell />
          <button className="sc-btn-ghost" onClick={openBonus}>ยอดติดตั้ง</button>
          <button className="sc-btn-ghost" onClick={openSummary}>สรุปงานนัดหมาย</button>
          <button className="sc-btn-ghost" onClick={() => { setPrintColStep(false); setPrintAsk(true) }}>🖨️ ปริ้น</button>
          <button onClick={() => openAdd()}
            style={{ background: 'var(--brand)', color: '#FFF8F0', border: 'none', borderRadius: 999, height: 46, padding: '0 26px', fontSize: 14.5, fontWeight: 600, cursor: 'pointer', boxShadow: '0 3px 10px rgba(158,106,73,0.35)' }}>＋ เพิ่มนัดหมาย</button>
        </div>
      </div>

      {error && !modal && (
        <div style={{ background: '#ff375f11', border: '1px solid #ff375f44', borderRadius: 10, padding: '12px 16px', marginBottom: 16, color: 'var(--red)', fontSize: 13, display: 'flex', justifyContent: 'space-between' }}>
          {error}<button onClick={() => setError('')} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--red)' }}>✕</button>
        </div>
      )}

      <div className="sc-card print-area">
        <div className="sc-toolbar">
          <div className="sc-seg no-print">
            {([['month', 'เดือน'], ['week', 'สัปดาห์'], ['day', 'วัน']] as const).map(([k, l]) => (
              <button key={k} className={calView === k ? 'on' : ''} onClick={() => setCalView(k)}>{l}</button>
            ))}
          </div>
          <div className="sc-nav">
            <button className="sc-circle no-print" onClick={() => shiftCal(-1)} aria-label="ก่อนหน้า">‹</button>
            <h2 className="sc-month">{calTitle}</h2>
            <button className="sc-circle no-print" onClick={() => shiftCal(1)} aria-label="ถัดไป">›</button>
            <button className="sc-pill no-print" onClick={() => { const d = new Date(); setCalY(d.getFullYear()); setCalM(d.getMonth()); setSelDay(d.getDate()) }}>วันนี้</button>
          </div>
          <div className="sc-legend">
            {[['#5ac8fa', 'วัดหน้างาน'], ['#C79A4B', 'ติดตั้ง'], ['#C0564A', 'รอแก้'], ['#9A7BA0', 'เสร็จ50%'], ['#9A9AA6', 'ร้านปิด (อา.)']].map(([c, l]) => (
              <span key={l}><i style={{ background: c }} />{l}</span>
            ))}
          </div>
        </div>
        <Calendar year={calY} month={calM} selDay={selDay} view={calView} aps={calAps} onOpen={openFromCal}
          onDayClick={(y, m, d) => { setSelDay(d); setDayModal({ ymd: ymdOf(y, m, d) }) }} />
      </div>

      <div style={{ display: 'flex', gap: 14, marginBottom: 18, flexWrap: 'wrap' }}>
        <SearchPill value={search} onChange={setSearch} placeholder="ค้นหา ลูกค้า / เบอร์ / ที่อยู่ / AP / เลขใบเสร็จ…" />
        <MonthSelect value={month} onChange={setMonthFilter} months={months} title="เดือนที่นัดหมาย" />
        <SortSelect cf={cf} defs={filterDefs} presets={[['created', 'desc'], ['date', 'asc'], ['date', 'desc'], ['updated', 'desc']]} />
      </div>
      <div style={{ display: 'flex', gap: 10, marginBottom: 18, alignItems: 'center', flexWrap: 'wrap' }}>
        <Tab active={box === 'active' && !zones.length && !waitOnly} count={count('active')} onClick={() => { setBox('active'); setZones([]); setWaitOnly(false); cf.clearFilters() }}>ทั้งหมด</Tab>
        <Tab active={box === 'active' && waitOnly} count={aps.filter(a => (a.box || 'active') === 'active' && a.work_type === 'รอนัดหมาย').length}
          onClick={() => { setBox('active'); setWaitOnly(w => !(box === 'active' && w)) }}>รอนัดหมาย</Tab>
        {AP_ZONES.map(z => {
          const on = box === 'active' && zones.includes(z)
          return <Tab key={z} active={on} count={aps.filter(a => (a.box || 'active') === 'active' && a.install_zone === z).length}
            onClick={() => { setBox('active'); setZones(p => (on ? p.filter(v => v !== z) : [...p, z])) }}>{z}</Tab>
        })}
        <Tab active={box === 'done'} count={count('done')} onClick={() => { setBox('done'); setZones([]); setWaitOnly(false) }}>งานเสร็จ</Tab>
        <Tab active={box === 'cancelled'} count={count('cancelled')} onClick={() => { setBox('cancelled'); setZones([]); setWaitOnly(false) }}>ยกเลิก</Tab>
        <ColumnPicker cols={COLS} hc={hc} />
      </div>

      {cf.renderMenu(byMonth)}
      <div className="ow-card" style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 20, boxShadow: '0 4px 16px rgba(120,86,58,0.10)', position: 'relative' }}>
      <div style={{ overflowX: 'auto' }}>
        {loading ? <div style={{ padding: 48, textAlign: 'center', color: 'var(--ink-3)' }}>กำลังโหลด…</div>
          : displayed.length === 0 ? <div style={{ padding: 48, textAlign: 'center', color: 'var(--ink-3)' }}>ไม่มีรายการ</div>
          : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr>
                {COLS.filter(c => hc.show(c.id)).map(c => (
                  <th key={c.id} style={{ textAlign: c.id === 'fee' ? 'right' : 'left', padding: '10px 14px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                    {filterDefs.some(f => f.id === c.id) ? cf.head(c.id, c.label) : c.label}
                  </th>
                ))}
                <th style={{ padding: '10px 14px' }} />
              </tr>
            </thead>
            <tbody>
              {displayed.map(a => {
                const cells: Record<string, React.ReactNode> = {
                  date: editDate?.id === a.id ? (
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', maxWidth: 360 }}>
                      <input type="date" autoFocus value={editDate.date} onChange={e => setEditDate({ ...editDate, date: e.target.value })}
                        style={{ border: '1px solid var(--blue)', borderRadius: 6, padding: '4px 7px', fontSize: 11 }} />
                      <select value={editDate.time} onChange={e => setEditDate({ ...editDate, time: e.target.value })}
                        style={{ border: '1px solid var(--blue)', borderRadius: 6, padding: '4px 7px', fontSize: 11 }}>
                        {timeOpts(editDate.time).map(t => <option key={t}>{t}</option>)}
                      </select>
                      <button onClick={() => {
                        if (!editDate.date) { setError('เลือกวันนัดก่อน'); return }
                        patchAp(a, { ...datePatch(a, toIso(editDate.date, editDate.time)), ...(editDate.work ? workPatch(a, editDate.work) : {}) }); setEditDate(null)
                      }}
                        style={{ border: 'none', background: 'var(--brand)', color: '#fff', borderRadius: 6, padding: '4px 9px', fontSize: 11, cursor: 'pointer' }}>บันทึก</button>
                      <button onClick={() => { patchAp(a, datePatch(a, null)); setEditDate(null) }} title="ล้างวันนัด → งานกลับเป็นรอนัดหมาย"
                        style={{ border: '1px solid #C79A4B', background: 'transparent', borderRadius: 6, padding: '3px 7px', fontSize: 11, cursor: 'pointer', color: '#C79A4B' }}>ล้าง</button>
                      <button onClick={() => setEditDate(null)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)' }}>✕</button>
                      {editDate.work && <div style={{ flexBasis: '100%', fontSize: 11.5, color: '#C79A4B', fontWeight: 600 }}>งาน{editDate.work} — ใส่วันนัดแล้วกดบันทึก</div>}
                      {closedNote(editDate.date) && <div style={{ flexBasis: '100%' }}><ClosedWarn ymd={editDate.date} /></div>}
                    </div>
                  ) : (
                    <span onClick={() => setEditDate({ id: a.id, date: apYmd(a.appointment_datetime), time: apTime(a.appointment_datetime) })}
                      style={{ cursor: 'pointer', whiteSpace: 'nowrap', fontWeight: a.appointment_datetime ? 400 : 600, color: a.appointment_datetime ? '#9A7BA0' : '#C79A4B' }}>
                      {a.appointment_datetime ? thDate(a.appointment_datetime) : 'รอนัดหมาย'}
                    </span>
                  ),
                  // วัดหน้างาน/ติดตั้ง ต้องมีวันนัด (user 11ธ.ค.69) — ยังไม่มีวัน → เปิดช่องใส่วันก่อน แล้วค่อยบันทึกงาน+วันพร้อมกัน
                  work: pick(a.work_type, AP_WORKS, AP_WORK_BG, v => (v !== 'รอนัดหมาย' && !a.appointment_datetime
                    ? setEditDate({ id: a.id, date: '', time: '9:00', work: v }) : patchAp(a, workPatch(a, v)))),
                  serial: <span style={{ fontWeight: 700 }}>{AP_SERIAL(a.serial_no)}</span>,
                  customer: (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <EditCell value={a.customer_name} bold onSave={v => patchAp(a, { customer_name: v || null })} />
                      {!!a.photos?.length && <span title={`มีรูป ${a.photos.length} รูป`} style={{ fontSize: 11, color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>📷 {a.photos.length}</span>}
                    </div>),
                  platform: pick(a.platform ?? '', AP_PLATFORMS, null, v => patchAp(a, { platform: v || null }), { icon: v => <PlatformIcon name={v} size={18} /> }),
                  fee: <EditCell value={a.measure_fee} numeric width={80} onSave={v => patchAp(a, { measure_fee: v === '' ? null : Number(v.replace(/,/g, '')) || 0 })} />,
                  pay: pick(a.payment_status, AP_PAYMENTS, null, v => patchAp(a, { payment_status: v }), { inks: AP_PAY_INK }),
                  receipt: (
                    <div title={a.receipt_note ?? (a.receipt_no && a.payment_status !== 'ชำระแล้ว' ? 'รอบอทเช็คใน FlowAccount' : '')}>
                      <EditCell value={a.receipt_no} width={110} placeholder="ใส่เลขใบเสร็จ" onSave={v => patchAp(a, { receipt_no: v || null, receipt_note: null })} />
                      {a.receipt_note && <div style={{ fontSize: 10.5, color: a.receipt_note === 'พบใน FlowAccount' ? '#6F8F6A' : 'var(--red)' }}>{a.receipt_note}</div>}
                      {/* ยังไม่ชำระ → ส่งให้บอทเช็กใหม่ได้ (คำขอเดิมหมดอายุ 30 นาทีถ้าเครื่องร้านปิด) */}
                      {a.receipt_no && a.payment_status !== 'ชำระแล้ว' && (
                        <button onClick={() => recheckReceipt(a)} style={{ border: 'none', background: 'none', padding: 0, fontSize: 10.5, color: 'var(--blue)', cursor: 'pointer' }}>
                          {!a.receipt_note && Date.now() - new Date(a.updated_at).getTime() > 30 * 60000 ? 'บอทยังไม่เช็ก · ส่งเช็กใหม่' : 'เช็กอีกครั้ง'}
                        </button>
                      )}
                    </div>
                  ),
                  status: pick(a.status, AP_STATUSES, AP_STATUS_BG, async v => {
                    // ติดตั้งเสร็จ = ย้ายเข้ากล่องงานเสร็จ แถวหายจากรายการ → ถามก่อนกันกดพลาด
                    if (v === 'ติดตั้งเสร็จ' && (a.box || 'active') === 'active' && !(await askInstallDone(a))) return
                    // เปิดงานแก้จากกล่องงานเสร็จ (รอแก้/เสร็จ50%) → วันนัดเดิมคือวันที่ติดตั้งไปแล้ว ล้างทิ้ง งานกลับรอนัดหมาย
                    //   เหมือนช่างสแกนไม่สำเร็จ → ขึ้นแท็บรอนัดหมายรอใส่วันแก้ (เดิมค้างวันเก่าในปฏิทิน + ไม่อยู่แท็บรอนัดหมาย)
                    const reset = failReset(a, v)
                    if (reset) return patchAp(a, { ...statusPatch(a, v), ...reset }, { label: `สถานะ ${AP_SERIAL(a.serial_no)} → ${v}` })
                    patchAp(a, statusPatch(a, v))
                  }),
                  created: <span style={{ color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>{thDate(a.created_at, false)}</span>,
                  province: editProv === a.id
                    ? <ProvinceSelect value={a.province ?? ''} onPick={v => { patchAp(a, { province: v || null, ...(!a.install_zone && ZONE_BY_PROVINCE[v] ? { install_zone: ZONE_BY_PROVINCE[v] } : {}) }); setEditProv(null) }} onCancel={() => setEditProv(null)} />
                    : <span onClick={() => setEditProv(a.id)} style={{ cursor: 'pointer', color: a.province ? 'var(--ink)' : 'var(--ink-4)' }}>{a.province || '—'}</span>,
                  zone: pick(a.install_zone ?? '', AP_ZONES, null, v => patchAp(a, { install_zone: v || null })),
                  tech: pick(a.technician ?? '', AP_TECHS, null, v => patchAp(a, { technician: v || null })),
                  address: <EditCell value={a.address} width={180} onSave={v => patchAp(a, { address: v || null })} />,
                  phone: <EditCell value={a.phone} width={100} onSave={v => patchAp(a, { phone: v || null })} />,
                  maps: a.location_link
                    ? <a href={a.location_link} target="_blank" rel="noreferrer" style={{ color: 'var(--blue)' }}>เปิด</a>
                    : <EditCell value={a.location_link} width={120} placeholder="วางลิงก์" onSave={v => patchAp(a, { location_link: v || null })} />,
                  notes: <EditCell value={a.notes} width={180} onSave={v => patchAp(a, { notes: v || null })} />,
                  // แก้ไขล่าสุด = 2 บรรทัดแบบหมวดออเดอร์ (วันที่ / เวลา)
                  updated: a.updated_at ? (
                    <div style={{ whiteSpace: 'nowrap', color: 'var(--ink-4)', fontSize: 11 }} title={a.actor_name ? `แก้โดย ${a.actor_name}` : ''}>
                      <div>{new Date(a.updated_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })}</div>
                      <div>{new Date(a.updated_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}</div>
                    </div>
                  ) : <span style={{ color: 'var(--ink-4)' }}>—</span>,
                }
                return (
                  <tr key={a.id}>
                    {COLS.filter(c => hc.show(c.id)).map(c => <td key={c.id} style={{ padding: '8px 14px' }}>{cells[c.id]}</td>)}
                    <td style={{ padding: '6px 10px', textAlign: 'right' }}>
                      <button onClick={e => setMenu({ id: a.id, rect: (e.currentTarget as HTMLElement).getBoundingClientRect() })}
                        style={{ border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 16, color: 'var(--ink-3)', padding: '2px 8px' }}>⋯</button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
      </div>

      {/* เมนู ⋯ */}
      {menu && (() => {
        const a = aps.find(x => x.id === menu.id)
        if (!a) return null
        const item = (label: string, fn: () => void, danger = false) => (
          <button key={label} onClick={() => { setMenu(null); fn() }}
            style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', background: 'transparent', padding: '8px 14px', fontSize: 13, cursor: 'pointer', color: danger ? 'var(--red)' : 'var(--ink)' }}>{label}</button>
        )
        return (
          <>
            <div onClick={() => setMenu(null)} style={{ position: 'fixed', inset: 0, zIndex: 150 }} />
            <AnchoredMenu rect={menu.rect} minWidth={170} style={{ zIndex: 200 }}>
              {/* ป๊อปอัปรายละเอียด (ออเดอร์ IN ของนัด) เดิมเปิดได้แค่จากปฏิทิน → นัดที่ไม่มีวันดู IN ไม่ได้ */}
              {item('ดูรายละเอียด', () => openFromCal(a))}
              {item('แก้ไขทั้งหมด', () => openEdit(a))}
              {/* นัดไม่มีวัน (เช่น ช่างสแกนวัดเสร็จ → รอนัดหมาย) ไม่อยู่ในปฏิทิน = เปิดป๊อปอัปไม่ได้ → ต้องมีทางเปิด IN จากตารางด้วย */}
              {(a.box || 'active') === 'active' && item('＋ ออเดอร์ IN', () => { window.location.href = `/order-entry?newIn=${a.id}` })}
              {item('ปริ้น', () => printAp(a))}
              {item('QR', () => showQr(a))}
              {a.box === 'active' ? item('ยกเลิก', () => cancelAp(a)) : item('ย้ายกลับรายการปกติ', () => restoreAp(a))}
              {item('ลบ', () => deleteAp(a), true)}
            </AnchoredMenu>
          </>
        )
      })()}

      {/* นัดหมายของวัน */}
      {dayModal && (
        <div onClick={() => setDayModal(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.25)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div className="sc-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 440 }}>
            <h3 style={{ margin: '0 0 12px', fontSize: 16 }}>นัดหมายวันที่ {thDate(dayModal.ymd + 'T00:00:00', false)}</h3>
            {closedNote(dayModal.ymd) && (
              <div style={{ background: '#F9E4E1', border: '1px solid #F0C0B7', borderRadius: 10, padding: '8px 12px', marginBottom: 10, fontSize: 13, color: '#C0564A', fontWeight: 600 }}>{closedNote(dayModal.ymd)}</div>
            )}
            {calAps.filter(a => apYmd(a.appointment_datetime) === dayModal.ymd).map(a => (
              <div key={a.id} onClick={() => openFromCal(a)} style={{ padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 10, marginBottom: 6, cursor: 'pointer', fontSize: 13 }}>
                <b>{apTime(a.appointment_datetime)} · {a.work_type}</b> — {a.customer_name} <span style={{ color: 'var(--ink-3)' }}>{AP_SERIAL(a.serial_no)} {a.technician ?? ''}</span>
              </div>
            ))}
            <button onClick={() => { const d = dayModal.ymd; setDayModal(null); openAdd(d) }}
              style={{ marginTop: 6, border: 'none', background: 'var(--brand)', color: '#fff', borderRadius: 999, padding: '8px 16px', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>+ เพิ่มนัดหมายวันนี้</button>
          </div>
        </div>
      )}

      {/* เพิ่ม/แก้ไข */}
      {modal && (
        <div onClick={() => !saving && closeModal()} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.25)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16, padding: 20 }}>
          <div className="sc-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 620, maxHeight: '90vh', overflowY: 'auto' }}>
            <h3 style={{ margin: '0 0 14px', fontSize: 17 }}>{modal.data.id ? `แก้ไข ${AP_SERIAL(modal.data.serial_no ?? null)}` : 'เพิ่มนัดหมาย'}</h3>
            {/* เรียงตามลำดับที่ควรกรอก: ลูกค้า → สถานที่ → นัดหมาย → ค่าวัดหน้างาน → หมายเหตุ (user 10ธ.ค.69) */}
            {(() => {
              const head = (t: string) => <div style={{ fontSize: 12.5, fontWeight: 700, color: '#8A5C3A', margin: '6px 0 8px', gridColumn: '1 / -1' }}>{t}</div>
              const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 14px' }
              return (<>
                {head('ลูกค้า')}
                <div style={grid}>
                  {inp('ชื่อลูกค้า *', 'customer_name')}
                  {inp('เบอร์โทร', 'phone')}
                  {sel('แพลตฟอร์ม', 'platform', AP_PLATFORMS)}
                </div>
                {head('สถานที่')}
                <div style={grid}>
                  {/* ช่องเลือกจังหวัดชุดเดียวกับในตาราง · เลือกแล้วเติมโซนให้ (ถ้าโซนยังว่าง) */}
                  {fld('จังหวัด', modalProv
                    ? <ProvinceSelect value={String(modal.data.province ?? '')} onCancel={() => setModalProv(false)}
                        onPick={v => { setF('province', v); if (!modal.data.install_zone && ZONE_BY_PROVINCE[v]) setF('install_zone', ZONE_BY_PROVINCE[v]); setModalProv(false) }} />
                    : <div onClick={() => setModalProv(true)} data-missing={modal.data.province ? undefined : ''}
                        style={{ ...inpStyle, cursor: 'pointer', color: modal.data.province ? 'var(--ink)' : 'var(--ink-4)' }}>{modal.data.province || 'เลือกจังหวัด'}</div>)}
                  {sel('โซน', 'install_zone', AP_ZONES)}
                </div>
                {inp('ที่อยู่', 'address')}
                {inp('ลิงก์ Maps', 'location_link')}
                {head('นัดหมาย')}
                <div style={grid}>
                  {fld('วันที่นัดหมาย (เว้นว่าง = รอนัดหมาย)',
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input type="date" value={modal.date} onChange={e => setModal({ ...modal, date: e.target.value })} style={inpStyle} data-missing={modal.date ? undefined : ''} />
                      <select value={modal.time} onChange={e => setModal({ ...modal, time: e.target.value })} style={{ ...inpStyle, width: 90 }}>{timeOpts(modal.time).map(t => <option key={t}>{t}</option>)}</select>
                    </div>)}
                  {closedNote(modal.date) && <div style={{ gridColumn: '1 / -1', marginTop: -8, marginBottom: 10 }}><ClosedWarn ymd={modal.date} /></div>}
                  {sel('งาน', 'work_type', AP_WORKS)}
                  {sel('ช่าง (เว้นไว้ได้)', 'technician', AP_TECHS, true)}
                  {sel('สถานะ', 'status', AP_STATUSES)}
                </div>
                {head('ค่าวัดหน้างาน')}
                <div style={grid}>
                  {inp('ค่าวัดหน้างาน', 'measure_fee', 'number')}
                  {sel('ชำระ', 'payment_status', AP_PAYMENTS)}
                </div>
                {head('อื่นๆ')}
                {inp('หมายเหตุ', 'notes')}
                {ph.trigger()}
              </>)
            })()}
            {error && <div style={{ background: '#ff375f11', border: '1px solid #ff375f44', borderRadius: 10, padding: '10px 14px', marginBottom: 10, color: 'var(--red)', fontSize: 13 }}>{error}</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
              <button onClick={closeModal} disabled={saving} style={{ border: '1px solid var(--border)', background: 'var(--surface)', borderRadius: 999, padding: '8px 18px', fontSize: 13, cursor: 'pointer' }}>ยกเลิก</button>
              <button onClick={saveModal} disabled={saving || ph.busy} style={{ border: 'none', background: 'var(--brand)', color: '#fff', borderRadius: 999, padding: '8px 22px', fontSize: 13, fontWeight: 600, cursor: 'pointer', opacity: saving ? 0.6 : 1 }}>{saving ? 'กำลังบันทึก…' : 'บันทึก'}</button>
            </div>
          </div>
          {ph.open && ph.panel()}
        </div>
      )}

      {/* ปริ้น — ตารางรายการ (เลือกคอลัมน์) หรือปฏิทิน */}
      {printAsk && (
        <div {...backdropClose(() => { setPrintAsk(false); setPrintColStep(false) })} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000, padding: 24 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, boxShadow: 'var(--shadow-md)', padding: 26, width: '100%', maxWidth: printColStep ? 460 : 380 }}>
            {printColStep ? (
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
                <PrintScopePicker scope={printScope} setScope={setPrintScope} maxDays={printMaxDays} setMaxDays={setPrintMaxDays}
                  tabTitle="ตารางรายการที่เห็นอยู่"
                  tabSub={`${displayed.length} รายการ (ตามเดือน${zones.length ? ` + โซน${zones.join(' + ')}` : ''}${search.trim() ? ' + คำค้น' : ''})`}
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

      {/* สรุปงานติดตั้ง — แก้ข้อความได้ก่อนคัดลอกส่งไลน์ */}
      {summaryModal && (() => {
        const zoneBtn = (on: boolean) => ({ padding: '5px 12px', borderRadius: 980, border: on ? 'none' : '1px solid var(--border)', background: on ? 'var(--blue)' : '#fff', color: on ? '#fff' : 'var(--ink-3)', fontSize: 12, fontWeight: on ? 600 : 400, cursor: 'pointer', whiteSpace: 'nowrap' as const })
        const setZ = (next: string[]) => { setSummaryZone(next); setSummaryText(buildSummary(next)); setSummaryCopied(false) }
        return (
          <div {...backdropClose(() => setSummaryModal(false))} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 24 }}>
            <div onClick={e => e.stopPropagation()} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, boxShadow: 'var(--shadow-md)', padding: 28, width: '100%', maxWidth: 620, maxHeight: '88vh', display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
                <h2 style={{ fontSize: 17, fontWeight: 700 }}>สรุปงานนัดหมาย</h2>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button onClick={() => setZ([])} style={zoneBtn(summaryZone.length === 0)}>ทุกโซน</button>
                  {AP_ZONES.map(z => {
                    const on = summaryZone.includes(z)
                    return <button key={z} onClick={() => setZ(on ? summaryZone.filter(v => v !== z) : [...summaryZone, z])} style={zoneBtn(on)}>{on ? '✓ ' : ''}{z}</button>
                  })}
                </div>
              </div>
              <p style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 10 }}>รวมนัดหมายที่ยังไม่เสร็จตั้งแต่วันนี้เป็นต้นไป — แก้ข้อความในกล่องได้ก่อนกดคัดลอก</p>
              <textarea value={summaryText} onChange={e => { setSummaryText(e.target.value); setSummaryCopied(false) }}
                style={{ flex: 1, minHeight: 320, width: '100%', border: '1px solid var(--border)', borderRadius: 10, padding: '12px 14px', fontSize: 13, lineHeight: 1.55, outline: 'none', resize: 'vertical', boxSizing: 'border-box', fontFamily: 'inherit', whiteSpace: 'pre' }} />
              <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
                <button onClick={() => setSummaryModal(false)}
                  style={{ flex: 1, padding: '10px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg)', cursor: 'pointer', fontSize: 14 }}>ปิด</button>
                <button onClick={async () => { await navigator.clipboard.writeText(summaryText); setSummaryCopied(true); setTimeout(() => setSummaryCopied(false), 2000) }}
                  style={{ flex: 2, padding: '10px', borderRadius: 10, border: 'none', background: summaryCopied ? '#6F8F6A' : 'var(--blue)', color: '#fff', cursor: 'pointer', fontSize: 14, fontWeight: 600 }}>
                  {summaryCopied ? '✓ คัดลอกแล้ว' : 'คัดลอกข้อความ'}
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* ยอดติดตั้ง — นัดหมายที่ติดตั้งสำเร็จในเดือนนั้น + โบนัสช่าง */}
      {bonusModal && (() => {
        const [yy, mm] = bonusMonth.split('-').map(Number)
        const doneAt = (a: Appointment) => a.done_at || a.appointment_datetime
        const insOf = (a: Appointment) => (inOrders ?? []).filter(o => o.appointment_id === a.id && o.order_status !== 'ยกเลิก')
        const priceOf = (a: Appointment) => insOf(a).reduce((s, o) => s + (Number(o.price) || 0), 0)
        const payOf = (a: Appointment) => { const st = [...new Set(insOf(a).map(o => o.payment_status || 'ยังไม่ชำระ'))]; return st.length === 1 ? st[0] : st.length ? 'ชำระบางใบ' : '' }
        const done = aps.filter(a => {
          if (a.box !== 'done') return false
          const v = doneAt(a); if (!v) return false
          if (bonusZones.length && !bonusZones.includes(a.install_zone ?? '')) return false
          if (bonusTech && a.technician !== bonusTech) return false
          const d = new Date(v)
          return d.getFullYear() === yy && d.getMonth() === mm - 1
        }).sort((a, b) => String(doneAt(a)).localeCompare(String(doneAt(b))))
        const noPrice = done.filter(a => !(priceOf(a) > 0))
        const total = done.reduce((s, a) => s + priceOf(a), 0)
        const bonusTotal = total * 0.01
        const bonusEach = techCount > 0 ? Math.round(bonusTotal / techCount) : 0
        const fmtB = (n: number) => '฿' + n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        const monthOptions = [...new Set(aps.filter(a => a.box === 'done' && doneAt(a)).map(a => { const d = new Date(doneAt(a)!); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }).concat([bonusMonth]))].sort().reverse()
        const pill = (on: boolean, bg = 'var(--blue)') => ({ padding: '5px 12px', borderRadius: 980, border: on ? 'none' : '1px solid var(--border)', background: on ? bg : '#fff', color: on ? '#fff' : 'var(--ink-3)', fontSize: 12, fontWeight: on ? 600 : 400, cursor: 'pointer', whiteSpace: 'nowrap' as const })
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
                <h2 style={{ fontSize: 17, fontWeight: 700 }}>ยอดติดตั้ง</h2>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button onClick={() => setBonusZones([])} style={pill(bonusZones.length === 0)}>ทุกโซน</button>
                    {AP_ZONES.map(z => {
                      const on = bonusZones.includes(z)
                      return <button key={z} onClick={() => setBonusZones(p => on ? p.filter(v => v !== z) : [...p, z])} style={pill(on)}>{on ? '✓ ' : ''}{z}</button>
                    })}
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {([['ทุกช่าง', null], ...AP_TECHS.map(t => [t, t])] as [string, string | null][]).map(([label, val]) => (
                      <button key={label} onClick={() => setBonusTech(val)} style={pill(bonusTech === val, '#C79A4B')}>{label}</button>
                    ))}
                  </div>
                  <select value={bonusMonth} onChange={e => setBonusMonth(e.target.value)}
                    style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '6px 12px', fontSize: 13, outline: 'none' }}>
                    {monthOptions.map(m => <option key={m} value={m}>{TH_MONTHS[Number(m.split('-')[1]) - 1]} {Number(m.split('-')[0]) + 543}</option>)}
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
              {inOrders === null ? <p style={{ color: 'var(--ink-3)', textAlign: 'center', padding: 24, fontSize: 13 }}>กำลังโหลดยอดจากออเดอร์ IN…</p> : (<>
                <div style={{ display: 'flex', gap: 12, marginBottom: 20, marginTop: 14, flexWrap: 'wrap' }}>
                  {card('งานติดตั้งเสร็จ', `${done.length} งาน`, 'var(--ink)')}
                  {card('รวมยอดติดตั้งสำเร็จ', fmtB(total), 'var(--blue)')}
                  {card('ทุน 80%', fmtB(total * 0.8), 'var(--ink-2)')}
                  {card('กำไร 20%', fmtB(total * 0.2), '#6F8F6A')}
                  {card('โบนัสรวม 1%', fmtB(bonusTotal), '#C79A4B')}
                  {card(`โบนัสต่อคน (${techCount} คน)`, '฿' + bonusEach.toLocaleString('th-TH'), 'var(--red)')}
                </div>
                {noPrice.length > 0 && (
                  <div style={{ background: '#fff9e6', border: '1px solid #f0d98c', borderRadius: 10, padding: '10px 14px', marginBottom: 16, color: '#b45309', fontSize: 12, fontWeight: 600 }}>
                    ⚠️ {noPrice.length} นัดหมายยังไม่มีออเดอร์ IN ที่ลงยอด — ยอดรวมยังไม่นับ ({noPrice.map(a => AP_SERIAL(a.serial_no)).join(', ')})
                  </div>
                )}
                {done.length === 0 ? (
                  <p style={{ color: 'var(--ink-3)', textAlign: 'center', padding: 24, fontSize: 13 }}>ยังไม่มีงานติดตั้งเสร็จในเดือนนี้</p>
                ) : (
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border)', background: '#FAFAFA' }}>
                        {['Serial', 'ออเดอร์ IN', 'ลูกค้า', 'วันติดตั้งเสร็จ', 'แพลตฟอร์ม', 'โซน', 'ช่าง', 'สถานะชำระ', 'ยอด'].map(h => (
                          <th key={h} style={{ textAlign: h === 'ยอด' ? 'right' : 'left', padding: '10px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {done.map(a => (
                        <tr key={a.id} style={{ borderBottom: '1px solid var(--border)' }}>
                          <td style={{ padding: '10px 14px', fontWeight: 700 }}>{AP_SERIAL(a.serial_no)}</td>
                          <td style={{ padding: '10px 14px', color: 'var(--ink-3)' }}>{insOf(a).map(o => o.serial_no).filter(Boolean).join(', ') || '-'}</td>
                          <td style={{ padding: '10px 14px', fontWeight: 600 }}>{a.customer_name || '-'}</td>
                          <td style={{ padding: '10px 14px', color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>{thDate(doneAt(a), false)}</td>
                          <td style={{ padding: '10px 14px', color: 'var(--ink-3)' }}>{a.platform || '-'}</td>
                          <td style={{ padding: '10px 14px', color: 'var(--ink-3)' }}>{a.install_zone || '-'}</td>
                          <td style={{ padding: '10px 14px', color: 'var(--ink-3)' }}>{a.technician || '-'}</td>
                          <td style={{ padding: '10px 14px', color: payOf(a) === 'ชำระครบ' ? '#6F8F6A' : 'var(--ink-3)', fontWeight: payOf(a) === 'ชำระครบ' ? 600 : 400 }}>{payOf(a) || '-'}</td>
                          <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 600, color: priceOf(a) > 0 ? 'var(--ink)' : '#b45309', whiteSpace: 'nowrap' }}>{priceOf(a) > 0 ? fmtB(priceOf(a)) : 'ยังไม่ลงยอด'}</td>
                        </tr>
                      ))}
                      <tr>
                        <td colSpan={8} style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 700 }}>รวม</td>
                        <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 800, color: 'var(--blue)', whiteSpace: 'nowrap' }}>{fmtB(total)}</td>
                      </tr>
                    </tbody>
                  </table>
                )}
              </>)}
            </div>
          </div>
        )
      })()}

      {apView && (() => {
        const a = aps.find(x => x.id === apView.ap.id) ?? apView.ap
        const TH_DAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์']
        const dt = a.appointment_datetime ? new Date(a.appointment_datetime) : null
        const row = (label: string, v: React.ReactNode) => v ? (
          <div style={{ display: 'flex', gap: 12, padding: '7px 0', borderBottom: '1px solid var(--border)', fontSize: 13.5 }}>
            <span style={{ width: 96, flexShrink: 0, color: 'var(--ink-3)' }}>{label}</span><span style={{ flex: 1, minWidth: 0, wordBreak: 'break-word', whiteSpace: 'pre-line' }}>{v}</span>
          </div>) : null
        return (
          <div {...backdropClose(() => setApView(null))} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.25)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
            <div className="sc-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 480, width: '100%', maxHeight: '88vh', overflowY: 'auto' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 12 }}>
                <i style={{ width: 12, height: 12, borderRadius: '50%', background: apDot(a), marginTop: 7, flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 18, fontWeight: 700, color: '#4A3122' }}>{a.customer_name || '-'}</div>
                  <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{AP_SERIAL(a.serial_no)}</div>
                </div>
                <button onClick={() => setApView(null)} aria-label="ปิด" style={{ border: 'none', background: 'none', cursor: 'pointer', fontSize: 18, color: 'var(--ink-3)' }}>✕</button>
              </div>
              <div style={{ background: 'var(--cream-2)', border: '1px solid var(--border)', borderRadius: 12, padding: '12px 14px', marginBottom: 10 }}>
                <div style={{ fontSize: 22, fontWeight: 800, color: '#4A3122' }}>{dt ? `${dt.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.` : 'รอนัดหมาย'}</div>
                {dt && <div style={{ fontSize: 13, color: 'var(--ink-2)' }}>วัน{TH_DAYS[dt.getDay()]} ที่ {thDate(a.appointment_datetime, false)}</div>}
                <div style={{ marginTop: 6, fontSize: 13.5, fontWeight: 600 }}>{a.work_type}{a.status !== 'รอดำเนินการ' ? ` · ${a.status}` : ''}</div>
              </div>
              {row('ช่าง', a.technician)}
              {row('โซน / จังหวัด', [a.install_zone, a.province].filter(Boolean).join(' · '))}
              {row('แพลตฟอร์ม', a.platform ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><PlatformIcon name={a.platform} size={18} />{a.platform}</span> : null)}
              {row('เบอร์โทร', a.phone)}
              {row('ที่อยู่', a.address)}
              {row('Maps', a.location_link ? <a href={a.location_link} target="_blank" rel="noreferrer" style={{ color: 'var(--blue)' }}>เปิดแผนที่</a> : null)}
              {row('ค่าวัดหน้างาน', a.measure_fee != null ? `${Number(a.measure_fee).toLocaleString('th-TH')} บาท · ${a.payment_status}${a.receipt_no ? ` · ${a.receipt_no}` : ''}` : null)}
              {row('หมายเหตุ', a.notes)}
              {row('รูป', a.photos?.length ? (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {a.photos.map(p => (
                    <a key={p.url} href={p.url} target="_blank" rel="noreferrer" title={p.caption || 'เปิดรูปขนาดเต็ม'}>
                      <img src={p.url} alt={p.caption || 'รูป'} style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--border)', display: 'block' }} />
                    </a>
                  ))}
                </div>) : null)}
              {row('ออเดอร์ IN', apView.ins === null ? 'กำลังโหลด…' : apView.ins.length
                ? apView.ins.map(o => `${o.serial_no || '(ไม่มีเลข)'}${o.price != null ? ` · ${Number(o.price).toLocaleString('th-TH')} บาท` : ''}${o.order_status ? ` · ${o.order_status}` : ''}`).join(String.fromCharCode(10))
                : 'ยังไม่มี')}
              {/* ปุ่มลัด: โทร · ปริ้น · QR · เพิ่มออเดอร์ IN (ไปหมวดออเดอร์ เลือก AP นี้ให้เลย) */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
                {a.phone && <a href={`tel:${a.phone.replace(/[^\d+]/g, '')}`} className="sc-btn-ghost" style={{ textDecoration: 'none', padding: '8px 14px', fontSize: 13 }}>📞 โทร</a>}
                <button className="sc-btn-ghost" style={{ padding: '8px 14px', fontSize: 13 }} onClick={() => printAp(a)}>🖨️ ปริ้น</button>
                <button className="sc-btn-ghost" style={{ padding: '8px 14px', fontSize: 13 }} onClick={() => { setApView(null); showQr(a) }}>QR</button>
                {(a.box || 'active') === 'active' && <a href={`/order-entry?newIn=${a.id}`} className="sc-btn-ghost" style={{ textDecoration: 'none', padding: '8px 14px', fontSize: 13 }}>＋ ออเดอร์ IN</a>}
                <button onClick={() => { setApView(null); openEdit(a) }} style={{ border: 'none', background: 'var(--brand)', color: '#fff', borderRadius: 999, padding: '8px 20px', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>แก้ไข</button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* ยกเลิกนัดที่มีออเดอร์ IN ผูกอยู่ */}
      {cancelBox && (() => {
        const { ap: a, ins, pick, busy } = cancelBox
        const toggle = (id: string) => setCancelBox(c => c && { ...c, pick: c.pick.includes(id) ? c.pick.filter(x => x !== id) : [...c.pick, id] })
        const confirm = async () => {
          setCancelBox(c => c && { ...c, busy: true })
          const ok = await doCancelAp(a, ins.filter(o => pick.includes(o.id)))
          if (ok) setCancelBox(null); else setCancelBox(c => c && { ...c, busy: false })
        }
        return (
          <div {...backdropClose(() => !busy && setCancelBox(null))} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.25)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
            <div className="sc-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 460, width: '100%' }}>
              <h3 style={{ margin: '0 0 4px', fontSize: 16 }}>ยกเลิกนัดหมาย {AP_SERIAL(a.serial_no)} {a.customer_name ?? ''}</h3>
              <p style={{ fontSize: 12.5, color: 'var(--ink-3)', margin: '0 0 12px' }}>มีออเดอร์ IN ผูกอยู่ {ins.length} ใบ — ติ๊กใบที่จะยกเลิกไปพร้อมกัน</p>
              {ins.map(o => {
                const started = inStarted(o.order_status)
                return (
                  <label key={o.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', border: '1px solid var(--border)', borderRadius: 10, marginBottom: 6, cursor: 'pointer', fontSize: 13 }}>
                    <input type="checkbox" checked={pick.includes(o.id)} onChange={() => toggle(o.id)} disabled={busy} />
                    <b>{o.serial_no || '(ไม่มีเลข)'}</b>
                    {o.price != null && <span style={{ color: 'var(--ink-3)' }}>{Number(o.price).toLocaleString('th-TH')} บาท</span>}
                    <span style={{ marginLeft: 'auto', fontSize: 12, fontWeight: started ? 700 : 400, color: started ? '#C0564A' : 'var(--ink-3)' }}>
                      {started ? `⚠️ ${o.order_status}` : 'ยังไม่เริ่มผลิต'}
                    </span>
                  </label>
                )
              })}
              {ins.some(o => inStarted(o.order_status)) && <p style={{ fontSize: 12, color: '#C0564A', margin: '6px 0 0' }}>ใบที่ผลิตไปแล้วไม่ได้ติ๊กให้ — คุยกับลูกค้าเรื่องค่าใช้จ่ายก่อน แล้วค่อยตัดสินใจ</p>}
              <p style={{ fontSize: 12, color: 'var(--ink-3)', margin: '8px 0 0' }}>ลูกค้าแค่เลื่อนวัน → ไม่ต้องยกเลิก ให้ล้างวันนัดแทน</p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
                <button onClick={() => setCancelBox(null)} disabled={busy} style={{ border: '1px solid var(--border)', background: 'var(--surface)', borderRadius: 999, padding: '8px 18px', fontSize: 13, cursor: 'pointer' }}>ไม่ยกเลิก</button>
                <button onClick={confirm} disabled={busy} style={{ border: 'none', background: 'var(--red)', color: '#fff', borderRadius: 999, padding: '8px 20px', fontSize: 13, fontWeight: 600, cursor: 'pointer', opacity: busy ? 0.6 : 1 }}>
                  {busy ? 'กำลังยกเลิก…' : pick.length ? `ยกเลิกนัด + IN ${pick.length} ใบ` : 'ยกเลิกเฉพาะนัด'}
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* QR */}
      {qrShow && (
        <div onClick={() => setQrShow(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.25)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div className="sc-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 320, textAlign: 'center' }}>
            <div style={{ fontWeight: 700, fontSize: 16 }}>{AP_SERIAL(qrShow.ap.serial_no)}</div>
            <div style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 10 }}>{qrShow.ap.customer_name}</div>
            {qrShow.img ? <img src={qrShow.img} alt="QR" style={{ width: 240, height: 240 }} /> : 'สร้าง QR ไม่สำเร็จ'}
            <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 8 }}>ช่างสแกนเพื่อกด วัดเสร็จ / ติดตั้งสำเร็จ / ไม่สำเร็จ</div>
          </div>
        </div>
      )}
      {confirmDialog}
    </div>
  )
}
