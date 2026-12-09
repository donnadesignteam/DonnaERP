'use client'

// หน้าปฏิทินงานติดตั้ง (ระบบใหม่) — ดูแลเฉพาะ "นัดหมาย" (ตาราง appointments · เลข AP0001)
// รายการสินค้า/ยอด/ผลิต อยู่ที่ออเดอร์ IN ในหมวดออเดอร์ (order_entries.appointment_id ชี้มาที่นี่ · 1 AP มีหลาย IN)
// กติกางาน/สถานะ/สแกน: lib/appointmentMeta.ts · flowchart: docs/install-flow.html
import { useState, useEffect, useMemo } from 'react'
import { supabase } from '@/lib/supabase'
import { HOLIDAYS } from '@/lib/holidays'
import AnchoredMenu from '@/components/AnchoredMenu'
import CreamSelect from '@/components/CreamSelect'
import ProvinceSelect from '@/components/ProvinceSelect'
import { PlatformIcon } from '@/components/BrandMark'
import { useConfirm } from '@/components/ConfirmDialog'
import { useColumnFilters, useHiddenColumns, ColumnPicker, SearchPill, MonthSelect, SortSelect, Tab, type FilterDef } from '@/components/ListFilters'
import { stampActor } from '@/lib/adminActor'
import { readStaffSession } from '@/lib/staffSession'
import { takeSerialNumber } from '@/lib/serialCounter'
import { formatSerial, matchSerial } from '@/lib/serialNo'
import { qrDataUrl } from '@/lib/qr'
import { linesToHtml, openFormPrintWindow, type PrintLine } from '@/lib/orderPrint'
import { ymdLocal } from '@/lib/thaiDate'
import {
  type Appointment, AP_WORKS, AP_STATUSES, AP_TECHS, AP_ZONES, AP_PAYMENTS, AP_PLATFORMS,
  AP_WORK_BG, AP_STATUS_BG, AP_PAY_INK, apDot, workPatch, datePatch, withHistory,
} from '@/lib/appointmentMeta'

const DAYS = ['จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'อา.']
const TH_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม']
const TIMES = ['8:00', '9:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00']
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
const AP_SERIAL = (s: string | null) => (s ? formatSerial('appointment', Number(s.replace(/\D/g, '')) || 0) : '')

// ลำดับคอลัมน์ตามการใช้งาน: นัดเมื่อไหร่ → งานอะไร/ถึงไหน → ใคร → ช่าง/ที่ไหน → ติดต่อ → เงิน → อื่นๆ
const COLS = [
  { id: 'date', label: 'วันที่นัดหมาย' }, { id: 'work', label: 'งาน' }, { id: 'status', label: 'สถานะ' },
  { id: 'serial', label: 'Serial' }, { id: 'customer', label: 'ลูกค้า' },
  { id: 'tech', label: 'ช่าง' }, { id: 'zone', label: 'โซน' }, { id: 'province', label: 'จังหวัด' },
  { id: 'phone', label: 'เบอร์โทร' }, { id: 'address', label: 'ที่อยู่' }, { id: 'maps', label: 'Maps' },
  { id: 'platform', label: 'แพลตฟอร์ม' }, { id: 'fee', label: 'ค่าวัดหน้างาน' }, { id: 'pay', label: 'ชำระ' }, { id: 'receipt', label: 'เลขใบเสร็จ' },
  { id: 'notes', label: 'หมายเหตุ' }, { id: 'created', label: 'วันที่สร้าง' }, { id: 'updated', label: 'แก้ไขล่าสุด' },
]

const emptyAp = (): Partial<Appointment> => ({ work_type: 'รอนัดหมาย', status: 'รอดำเนินการ', payment_status: 'ยังไม่ชำระ', platform: '', customer_name: '' })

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
  const [editDate, setEditDate] = useState<{ id: string; date: string; time: string } | null>(null)
  const [editProv, setEditProv] = useState<string | null>(null)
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

  // แก้แถวเดียว: อัปเดตจอทันที แล้วบันทึก (พลาด = โหลดใหม่ + โชว์ข้อผิดพลาด)
  const patchAp = async (a: Appointment, p: Record<string, unknown>) => {
    const full = stampActor({ ...withHistory(a, p, by()), updated_at: new Date().toISOString() })
    setAps(prev => prev.map(x => (x.id === a.id ? { ...x, ...full } as Appointment : x)))
    const { error: err } = await supabase.from('appointments').update(full).eq('id', a.id)
    if (err) { setError('บันทึกไม่สำเร็จ: ' + err.message); load() }
    // ใส่เลขใบเสร็จ → ส่งคิวให้บอทเครื่องร้านไปเช็คใน FlowAccount ว่าชำระแล้วหรือยัง
    if (!err && typeof p.receipt_no === 'string' && p.receipt_no && a.payment_status !== 'ชำระแล้ว')
      await supabase.from('flow_requests').insert({ kind: 'receipt', doc_no: p.receipt_no, ref_id: a.id })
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

  const inBox = aps.filter(a => (a.box || 'active') === box)
  const byZone = zones.length ? inBox.filter(a => zones.includes(a.install_zone ?? '')) : inBox
  const byMonth = month === 'all' ? byZone : byZone.filter(a => apYmd(a.appointment_datetime).startsWith(month))
  const q = search.trim().toLowerCase()
  const filtered = !q ? byMonth : byMonth.filter(a => matchSerial(a.serial_no, q) ||
    [a.customer_name, a.platform, a.province, a.install_zone, a.phone, a.address, a.notes, a.receipt_no, a.technician].some(v => (v ?? '').toLowerCase().includes(q)))
  // ตั้งต้น: มีวันนัดเรียงใกล้→ไกล แล้วรอนัดหมายต่อท้าย (ใหม่ก่อน)
  const displayed = cf.apply([...filtered].sort((a, b) =>
    (a.appointment_datetime ? 0 : 1) - (b.appointment_datetime ? 0 : 1) ||
    String(a.appointment_datetime ?? '').localeCompare(String(b.appointment_datetime ?? '')) ||
    b.created_at.localeCompare(a.created_at)))
  const calAps = aps.filter(a => a.box !== 'cancelled' && a.appointment_datetime && (!zones.length || zones.includes(a.install_zone ?? '')))
  const months = useMemo(() => [...new Set(aps.map(a => apYmd(a.appointment_datetime).slice(0, 7)).filter(Boolean))].sort().reverse(), [aps])
  const count = (b: string) => aps.filter(a => (a.box || 'active') === b).length

  const shiftCal = (n: number) => {
    if (calView === 'month') { const d = new Date(calY, calM + n, 1); setCalY(d.getFullYear()); setCalM(d.getMonth()) }
    else { const d = new Date(calY, calM, selDay + n * (calView === 'week' ? 7 : 1)); setCalY(d.getFullYear()); setCalM(d.getMonth()); setSelDay(d.getDate()) }
  }
  const calTitle = `${TH_MONTHS[calM]} ${calY + 543}`

  // ── เพิ่ม/แก้ในกล่อง ──
  const openAdd = (ymd = '') => setModal({ data: emptyAp(), date: ymd, time: '9:00' })
  const openEdit = (a: Appointment) => setModal({ data: { ...a }, date: apYmd(a.appointment_datetime), time: apTime(a.appointment_datetime) })
  const setF = (k: keyof Appointment, v: unknown) => setModal(m => (m ? { ...m, data: { ...m.data, [k]: v } } : m))
  const saveModal = async () => {
    if (!modal) return
    const d = modal.data
    if (!String(d.customer_name ?? '').trim()) { setError('ใส่ชื่อลูกค้าก่อน'); return }
    setSaving(true); setError('')
    const iso = modal.date ? toIso(modal.date, modal.time) : null
    const row: Record<string, unknown> = {
      customer_name: String(d.customer_name ?? '').trim() || null, platform: d.platform || null,
      measure_fee: d.measure_fee === null || d.measure_fee === undefined || String(d.measure_fee) === '' ? null : Number(d.measure_fee),
      payment_status: d.payment_status || 'ยังไม่ชำระ', receipt_no: d.receipt_no || null,
      province: d.province || null, install_zone: d.install_zone || null, technician: d.technician || null,
      address: d.address || null, phone: d.phone || null, location_link: d.location_link || null, notes: d.notes || null,
      appointment_datetime: iso,
      work_type: iso ? (d.work_type === 'รอนัดหมาย' ? 'วัดหน้างาน' : d.work_type) : 'รอนัดหมาย',
      status: d.status || 'รอดำเนินการ',
    }
    try {
      if (d.id) {
        const orig = aps.find(a => a.id === d.id)!
        await patchAp(orig, row)
      } else {
        const n = await takeSerialNumber('appointment', aps.map(a => a.serial_no))
        const ins = stampActor({ ...row, serial_no: formatSerial('appointment', n), status_history: [{ status: row.status, work: row.work_type, at: new Date().toISOString(), by: by() }] })
        const { data, error: err } = await supabase.from('appointments').insert(ins).select().single()
        if (err) throw err
        setAps(prev => [...prev, data as Appointment])
        if (row.receipt_no) await supabase.from('flow_requests').insert({ kind: 'receipt', doc_no: row.receipt_no, ref_id: (data as Appointment).id })
      }
      setModal(null)
    } catch (e) { setError('บันทึกไม่สำเร็จ: ' + ((e as Error).message ?? e)) }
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

  const cancelAp = async (a: Appointment) => {
    if (!(await ask(`ยกเลิกนัดหมาย ${AP_SERIAL(a.serial_no)} ${a.customer_name ?? ''}?`))) return
    await patchAp(a, { box: 'cancelled', cancelled_at: new Date().toISOString() })
  }
  const restoreAp = (a: Appointment) => patchAp(a, { box: 'active', cancelled_at: null, done_at: null })
  const deleteAp = async (a: Appointment) => {
    if (!(await ask(`ลบ ${AP_SERIAL(a.serial_no)} ${a.customer_name ?? ''} ทิ้งถาวร?\n(ออเดอร์ IN ที่ผูกไว้จะไม่ถูกลบ แค่หลุดจาก AP นี้)`, { danger: true, okText: 'ลบ' }))) return
    const { error: err } = await supabase.from('appointments').delete().eq('id', a.id)
    if (err) setError('ลบไม่สำเร็จ: ' + err.message); else setAps(prev => prev.filter(x => x.id !== a.id))
  }

  const fld = (label: string, node: React.ReactNode) => (
    <div style={{ marginBottom: 12 }}>
      <label style={{ fontSize: 11, color: 'var(--ink-3)', display: 'block', marginBottom: 4 }}>{label}</label>
      {node}
    </div>
  )
  const inpStyle: React.CSSProperties = { width: '100%', border: '1px solid var(--border)', borderRadius: 7, padding: '7px 10px', fontSize: 13, outline: 'none', boxSizing: 'border-box' }
  const inp = (label: string, k: keyof Appointment, type = 'text') => fld(label,
    <input type={type} value={String(modal?.data[k] ?? '')} onChange={e => setF(k, e.target.value)} style={inpStyle} />)
  const sel = (label: string, k: keyof Appointment, opts: string[]) => fld(label,
    <select value={String(modal?.data[k] ?? '')} onChange={e => setF(k, e.target.value)} style={inpStyle}>
      <option value="">— เลือก —</option>{opts.map(o => <option key={o}>{o}</option>)}
    </select>)

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28 }}>
        <div>
          <h1 style={{ fontSize: 32, fontWeight: 700, color: '#4A3122', letterSpacing: '-0.5px' }}>นัดหมายงานติดตั้ง</h1>
          <p style={{ fontSize: 15, color: 'var(--ink-2)', marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>{aps.filter(a => (a.box || 'active') === 'active').length} นัดหมาย · วัดหน้างาน / ติดตั้ง (เลข AP)</p>
        </div>
        <button onClick={() => openAdd()}
          style={{ background: 'var(--brand)', color: '#FFF8F0', border: 'none', borderRadius: 999, height: 46, padding: '0 26px', fontSize: 14.5, fontWeight: 600, cursor: 'pointer', boxShadow: '0 3px 10px rgba(158,106,73,0.35)' }}>＋ เพิ่มนัดหมาย</button>
      </div>

      {error && (
        <div style={{ background: '#ff375f11', border: '1px solid #ff375f44', borderRadius: 10, padding: '12px 16px', marginBottom: 16, color: 'var(--red)', fontSize: 13, display: 'flex', justifyContent: 'space-between' }}>
          {error}<button onClick={() => setError('')} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--red)' }}>✕</button>
        </div>
      )}

      <div className="sc-card">
        <div className="sc-toolbar">
          <div className="sc-seg">
            {([['month', 'เดือน'], ['week', 'สัปดาห์'], ['day', 'วัน']] as const).map(([k, l]) => (
              <button key={k} className={calView === k ? 'on' : ''} onClick={() => setCalView(k)}>{l}</button>
            ))}
          </div>
          <div className="sc-nav">
            <button className="sc-circle" onClick={() => shiftCal(-1)} aria-label="ก่อนหน้า">‹</button>
            <h2 className="sc-month">{calTitle}</h2>
            <button className="sc-circle" onClick={() => shiftCal(1)} aria-label="ถัดไป">›</button>
            <button className="sc-pill" onClick={() => { const d = new Date(); setCalY(d.getFullYear()); setCalM(d.getMonth()); setSelDay(d.getDate()) }}>วันนี้</button>
          </div>
          <div className="sc-legend">
            {[['#5ac8fa', 'วัดหน้างาน'], ['#C79A4B', 'ติดตั้ง'], ['#C0564A', 'รอแก้'], ['#9A7BA0', 'เสร็จ50%'], ['#9A9AA6', 'ร้านปิด (อา.)']].map(([c, l]) => (
              <span key={l}><i style={{ background: c }} />{l}</span>
            ))}
          </div>
        </div>
        <Calendar year={calY} month={calM} selDay={selDay} view={calView} aps={calAps} onOpen={openEdit}
          onDayClick={(y, m, d) => { setSelDay(d); setDayModal({ ymd: ymdOf(y, m, d) }) }} />
      </div>

      <div style={{ display: 'flex', gap: 14, marginBottom: 18, flexWrap: 'wrap' }}>
        <SearchPill value={search} onChange={setSearch} placeholder="ค้นหา ลูกค้า / เบอร์ / ที่อยู่ / AP / เลขใบเสร็จ…" />
        <MonthSelect value={month} onChange={setMonthFilter} months={months} title="เดือนที่นัดหมาย" />
        <SortSelect cf={cf} defs={filterDefs} presets={[['date', 'asc'], ['date', 'desc'], ['created', 'desc'], ['updated', 'desc']]} />
      </div>
      <div style={{ display: 'flex', gap: 10, marginBottom: 18, alignItems: 'center', flexWrap: 'wrap' }}>
        <Tab active={box === 'active' && !zones.length} count={count('active')} onClick={() => { setBox('active'); setZones([]); cf.clearFilters() }}>ทั้งหมด</Tab>
        {AP_ZONES.map(z => {
          const on = box === 'active' && zones.includes(z)
          return <Tab key={z} active={on} count={aps.filter(a => (a.box || 'active') === 'active' && a.install_zone === z).length}
            onClick={() => { setBox('active'); setZones(p => (on ? p.filter(v => v !== z) : [...p, z])) }}>{z}</Tab>
        })}
        <Tab active={box === 'done'} count={count('done')} onClick={() => { setBox('done'); setZones([]) }}>งานเสร็จ</Tab>
        <Tab active={box === 'cancelled'} count={count('cancelled')} onClick={() => { setBox('cancelled'); setZones([]) }}>ยกเลิก</Tab>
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
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input type="date" autoFocus value={editDate.date} onChange={e => setEditDate({ ...editDate, date: e.target.value })}
                        style={{ border: '1px solid var(--blue)', borderRadius: 6, padding: '4px 7px', fontSize: 11 }} />
                      <select value={editDate.time} onChange={e => setEditDate({ ...editDate, time: e.target.value })}
                        style={{ border: '1px solid var(--blue)', borderRadius: 6, padding: '4px 7px', fontSize: 11 }}>
                        {TIMES.map(t => <option key={t}>{t}</option>)}
                      </select>
                      <button onClick={() => { if (editDate.date) patchAp(a, datePatch(a, toIso(editDate.date, editDate.time))); setEditDate(null) }}
                        style={{ border: 'none', background: 'var(--brand)', color: '#fff', borderRadius: 6, padding: '4px 9px', fontSize: 11, cursor: 'pointer' }}>บันทึก</button>
                      <button onClick={() => { patchAp(a, datePatch(a, null)); setEditDate(null) }} title="ล้างวันนัด → งานกลับเป็นรอนัดหมาย"
                        style={{ border: '1px solid #C79A4B', background: 'transparent', borderRadius: 6, padding: '3px 7px', fontSize: 11, cursor: 'pointer', color: '#C79A4B' }}>ล้าง</button>
                      <button onClick={() => setEditDate(null)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)' }}>✕</button>
                    </div>
                  ) : (
                    <span onClick={() => setEditDate({ id: a.id, date: apYmd(a.appointment_datetime), time: apTime(a.appointment_datetime) })}
                      style={{ cursor: 'pointer', whiteSpace: 'nowrap', fontWeight: a.appointment_datetime ? 400 : 600, color: a.appointment_datetime ? '#9A7BA0' : '#C79A4B' }}>
                      {a.appointment_datetime ? thDate(a.appointment_datetime) : 'รอนัดหมาย'}
                    </span>
                  ),
                  work: pick(a.work_type, AP_WORKS, AP_WORK_BG, v => patchAp(a, workPatch(a, v))),
                  serial: <span style={{ fontWeight: 700 }}>{AP_SERIAL(a.serial_no)}</span>,
                  customer: <EditCell value={a.customer_name} bold onSave={v => patchAp(a, { customer_name: v || null })} />,
                  platform: pick(a.platform ?? '', AP_PLATFORMS, null, v => patchAp(a, { platform: v || null }), { icon: v => <PlatformIcon name={v} size={18} /> }),
                  fee: <EditCell value={a.measure_fee} numeric width={80} onSave={v => patchAp(a, { measure_fee: v === '' ? null : Number(v.replace(/,/g, '')) || 0 })} />,
                  pay: pick(a.payment_status, AP_PAYMENTS, null, v => patchAp(a, { payment_status: v }), { inks: AP_PAY_INK }),
                  receipt: (
                    <div title={a.receipt_note ?? (a.receipt_no && a.payment_status !== 'ชำระแล้ว' ? 'รอบอทเช็คใน FlowAccount' : '')}>
                      <EditCell value={a.receipt_no} width={110} placeholder="ใส่เลขใบเสร็จ" onSave={v => patchAp(a, { receipt_no: v || null, receipt_note: null })} />
                      {a.receipt_note && <div style={{ fontSize: 10.5, color: 'var(--red)' }}>{a.receipt_note}</div>}
                    </div>
                  ),
                  status: pick(a.status, AP_STATUSES, AP_STATUS_BG, v => patchAp(a, { status: v })),
                  created: <span style={{ color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>{thDate(a.created_at, false)}</span>,
                  province: editProv === a.id
                    ? <ProvinceSelect value={a.province ?? ''} onPick={v => { patchAp(a, { province: v || null }); setEditProv(null) }} onCancel={() => setEditProv(null)} />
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
              {item('แก้ไขทั้งหมด', () => openEdit(a))}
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
            {calAps.filter(a => apYmd(a.appointment_datetime) === dayModal.ymd).map(a => (
              <div key={a.id} onClick={() => { setDayModal(null); openEdit(a) }} style={{ padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 10, marginBottom: 6, cursor: 'pointer', fontSize: 13 }}>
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
        <div onClick={() => !saving && setModal(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.25)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div className="sc-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 620 }}>
            <h3 style={{ margin: '0 0 14px', fontSize: 17 }}>{modal.data.id ? `แก้ไข ${AP_SERIAL(modal.data.serial_no ?? null)}` : 'เพิ่มนัดหมาย'}</h3>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 14px' }}>
              {inp('ชื่อลูกค้า *', 'customer_name')}
              {sel('แพลตฟอร์ม', 'platform', AP_PLATFORMS)}
              {fld('วันที่นัดหมาย (เว้นว่าง = รอนัดหมาย)',
                <div style={{ display: 'flex', gap: 6 }}>
                  <input type="date" value={modal.date} onChange={e => setModal({ ...modal, date: e.target.value })} style={inpStyle} />
                  <select value={modal.time} onChange={e => setModal({ ...modal, time: e.target.value })} style={{ ...inpStyle, width: 90 }}>{TIMES.map(t => <option key={t}>{t}</option>)}</select>
                </div>)}
              {sel('งาน', 'work_type', AP_WORKS)}
              {inp('ค่าวัดหน้างาน', 'measure_fee', 'number')}
              {sel('ชำระ', 'payment_status', AP_PAYMENTS)}
              {inp('เลขใบเสร็จ (FlowAccount)', 'receipt_no')}
              {sel('สถานะ', 'status', AP_STATUSES)}
              {inp('เบอร์โทร', 'phone')}
              {sel('ช่าง', 'technician', AP_TECHS)}
              {inp('จังหวัด', 'province')}
              {sel('โซน', 'install_zone', AP_ZONES)}
            </div>
            {inp('ที่อยู่', 'address')}
            {inp('ลิงก์ Maps', 'location_link')}
            {inp('หมายเหตุ', 'notes')}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
              <button onClick={() => setModal(null)} disabled={saving} style={{ border: '1px solid var(--border)', background: 'var(--surface)', borderRadius: 999, padding: '8px 18px', fontSize: 13, cursor: 'pointer' }}>ยกเลิก</button>
              <button onClick={saveModal} disabled={saving} style={{ border: 'none', background: 'var(--brand)', color: '#fff', borderRadius: 999, padding: '8px 22px', fontSize: 13, fontWeight: 600, cursor: 'pointer', opacity: saving ? 0.6 : 1 }}>{saving ? 'กำลังบันทึก…' : 'บันทึก'}</button>
            </div>
          </div>
        </div>
      )}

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
