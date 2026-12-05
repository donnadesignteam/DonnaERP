'use client'

import { fabricStatus } from '@/lib/fabricStatus'
import NotifyBell from '@/components/NotifyBell'
import StockReceive from '@/components/StockReceive'
import { useState, useEffect, useRef } from 'react'
import AnchoredMenu from '@/components/AnchoredMenu'
import { supabase } from '@/lib/supabase'
import { setPageCache, peekPageCache, useRestorePageCache } from '@/lib/pageCache'
import { fetchAllRows } from '@/lib/fetchAll'
import { tInsert, tUpdate, tDelete, prevOf } from '@/lib/trackedDb'
import { FABRIC_LOOKUP } from '@/lib/fabrics'
import { useStableView } from '@/lib/useStableView'
import { useConfirm } from '@/components/ConfirmDialog'
import { StockTabBar, StockOverview, StockItemsTab, STOCK_TABS, type StockTab } from '@/components/StockSections'


const SHOP_LOOKUP: Record<string, { fabric_code: string; color_name: string; fabric_width: number; fabric_type: string; shop_name: string }> =
  Object.fromEntries(
    Object.entries(FABRIC_LOOKUP)
      .filter(([, v]) => v.shop_code && v.shop_code !== '-')
      .map(([k, v]) => [v.shop_code.toUpperCase(), {
        fabric_code: k, color_name: v.color_name,
        fabric_width: v.fabric_width, fabric_type: v.fabric_type, shop_name: v.shop_name,
      }])
  )

type StockItem = {
  id: string
  fabric_code: string
  color_name: string
  fabric_width: number | null
  fabric_type: string
  shop_code: string
  shop_name: string
  suppliers?: Supplier[] | null   // ซัพพลายเออร์ทั้งหมดของรหัสนี้ (ตัวแรก = shop_code/shop_name) — sql/stock_merge_suppliers.sql
  roll_count: number
  unused_rolls: number
  in_use_rolls: number
  remaining_meters: number | null
  status: string
  ordered_at: string | null
  notes: string | null
  updated_at: string
}

type Supplier = { shop_code: string; shop_name: string }

// ผ้ารหัสเดียวกันซื้อได้หลายร้าน → 1 แถวต่อรหัส เก็บร้านทั้งหมดใน suppliers
// แถวที่ยังไม่มี suppliers (ก่อนรัน SQL) ใช้ shop_code/shop_name เดิมเป็นร้านเดียว
const suppliersOf = (i: Pick<StockItem, 'shop_code' | 'shop_name' | 'suppliers'>): Supplier[] =>
  i.suppliers?.length ? i.suppliers
    : (i.shop_code || i.shop_name) ? [{ shop_code: i.shop_code ?? '', shop_name: i.shop_name ?? '' }] : []

// สถานะคิดจากความยาวคงเหลือ (หลา) — กติกาอยู่ที่ lib/fabricStatus.ts
const getStatus = (meters: number | null | undefined) => fabricStatus(meters)

// ป้ายสถานะ — พื้นพาสเทลชุดเดียวกับหน้าออเดอร์ (PILL_BG) · ตัวอักษรน้ำตาลเข้ม #6B4326 เหมือนกันทุกป้าย
const PILL_INK = '#6B4326'
const statusStyle = (s: string): React.CSSProperties => {
  if (s === 'ของหมด') return { background: '#F0C0B7', color: PILL_INK }
  if (s === 'ควรสั่ง') return { background: '#F9E0C3', color: PILL_INK }
  if (s === 'ของเหลือน้อย') return { background: '#FBEEDC', color: PILL_INK }
  return { background: '#E3F3E0', color: PILL_INK }
}

const empty = (): Omit<StockItem, 'id' | 'updated_at'> => ({
  fabric_code: '', color_name: '', fabric_width: null, fabric_type: '',
  shop_code: '', shop_name: '', roll_count: 0, unused_rolls: 0, in_use_rolls: 0, remaining_meters: null, status: 'ปกติ', ordered_at: null, notes: '',
})

const MENU_BTN: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '8px 14px', fontSize: 13, border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit' }

const cardStyle: React.CSSProperties = {
  background: 'var(--surface)',
  border: '1px solid var(--border)',
  borderRadius: 10,
  boxShadow: 'var(--shadow)',
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  border: '1px solid var(--border)',
  borderRadius: 8,
  padding: '10px 13px',
  fontSize: 14,
  outline: 'none',
  boxSizing: 'border-box',
  background: 'var(--surface)',
  fontFamily: 'inherit',
  transition: 'border 0.15s, box-shadow 0.15s',
}

const autoInputStyle: React.CSSProperties = {
  ...inputStyle,
  background: 'rgba(52,199,89,0.06)',
  border: '1px solid rgba(52,199,89,0.35)',
  color: 'var(--ink)',
}

// หมวดสต็อกแบ่งแท็บ — จำแท็บไว้ใน URL (#rail ฯลฯ) รีเฟรช/กดย้อนกลับแล้วอยู่แท็บเดิม
export default function StockPage() {
  const [tab, setTab] = useState<StockTab>('overview')
  useEffect(() => {
    const read = () => { const h = window.location.hash.slice(1); setTab(STOCK_TABS.some(t => t.id === h) ? h as StockTab : 'overview') }
    read(); window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])
  const go = (t: StockTab) => { window.location.hash = t; setTab(t) }
  // รับของเข้า (+ เพิ่มรายการแบบหลายหมวด) เฉพาะหน้าภาพรวม · แท็บอื่นใช้ปุ่มเพิ่มของแท็บตัวเองเหมือนเดิม · บันทึกแล้ว rev+1 → โหลดใหม่
  const [receive, setReceive] = useState(false)
  const [rev, setRev] = useState(0)
  // แท็บอุปกรณ์ราง/สำนักงาน/งานนอก/ยกเลิก-ตีกลับ: ปุ่มอยู่หัวหน้าตำแหน่งเดียวกับทุกแท็บ → ส่งสัญญาณให้แท็บเปิดฟอร์มเพิ่มของตัวเอง
  const [addReq, setAddReq] = useState(0)
  const receiveBtn = (
    <button onClick={() => (tab === 'overview' ? setReceive(true) : setAddReq(n => n + 1))}
      style={{ background: 'var(--brand)', color: '#FFF8F0', border: 'none', borderRadius: 999, height: 46, padding: '0 26px', fontSize: 14.5, fontWeight: 600, cursor: 'pointer', boxShadow: '0 3px 10px rgba(158,106,73,0.35)', fontFamily: 'inherit' }}>
      ＋ เพิ่มรายการ
    </button>
  )
  return (
    <div>
      {tab !== 'fabric' && (
        // หัวหน้า — ชุดเดียวกับหน้าออเดอร์/งานเคลม/พัสดุส่งกลับ: ชื่อหมวด + แท็บที่เปิด · กระดิ่ง / เพิ่มรายการ มุมขวา
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 28 }}>
          <div>
            <h1 style={{ fontSize: 32, fontWeight: 700, color: '#4A3122', letterSpacing: '-0.5px' }}>สต็อก</h1>
            <p style={{ fontSize: 15, color: 'var(--ink-2)', marginTop: 2 }}>{STOCK_TABS.find(t => t.id === tab)?.label}</p>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <NotifyBell />
            {receiveBtn}
          </div>
        </div>
      )}
      {/* สต็อกผ้า: แถบแท็บอยู่ใต้หัวหน้าของตัวเอง (หัวข้อ+ปุ่ม) */}
      {tab !== 'fabric' && <StockTabBar tab={tab} onChange={go} />}
      {tab === 'overview' && <StockOverview key={rev} onOpen={go} />}
      {tab === 'fabric' && <FabricStock key={rev} tabBar={<StockTabBar tab={tab} onChange={go} />} />}
      {(tab === 'rail' || tab === 'office' || tab === 'outsource' || tab === 'returned') && <StockItemsTab key={`${tab}:${rev}`} category={tab} addReq={addReq} />}
      {receive && <StockReceive onClose={() => setReceive(false)} onSaved={() => setRev(r => r + 1)} />}
    </div>
  )
}

function FabricStock({ tabBar }: { tabBar: React.ReactNode }) {
  // เปิดหน้าซ้ำ → โชว์ข้อมูลรอบก่อนทันที แล้ว load() ดึงของใหม่เบื้องหลัง (stale-while-revalidate)
  const cached = peekPageCache<StockItem[]>('stock')
  const [items, setItems] = useState<StockItem[]>(cached ?? [])
  // แถวไม่เด้งออกจากตัวกรองตอนติ๊กรอของ/บันทึกของเข้า — กรองด้วย stable() แสดงผลด้วย live() (ดู lib/useStableView.ts)
  const { snapshot, stable, live } = useStableView<StockItem>(items)
  const [loading, setLoading] = useState(!cached)
  useRestorePageCache<StockItem[]>(cached ? null : 'stock', c => { setItems(c); setLoading(false) })   // แคชใน localStorage เติมหลัง mount (lib/pageCache.ts)
  const [modal, setModal] = useState<{ mode: 'add' | 'edit'; data: Partial<StockItem> } | null>(null)
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  // กล่องยืนยันของเว็บเอง (ไม่ใช้ window.confirm — ดูเหตุผลใน components/ConfirmDialog.tsx)
  const { ask, confirmDialog } = useConfirm()
  const [autoFilled, setAutoFilled] = useState(false)
  const [extraSup, setExtraSup] = useState<Supplier[]>([])   // ซัพพลายเออร์ตัวที่ 2 เป็นต้นไป (ตัวแรกอยู่ในช่องรหัสร้าน/ร้านเดิม)
  const [menuOpen, setMenuOpen] = useState<string | null>(null)
  const [menuRect, setMenuRect] = useState<DOMRect | null>(null)
  const [inlineEdit, setInlineEdit] = useState<{ id: string; field: 'unused_rolls' | 'in_use_rolls' | 'remaining_meters' | 'notes'; val: string } | null>(null)
  const [widthFilters, setWidthFilters] = useState<string[]>([])
  const [typeFilters, setTypeFilters] = useState<string[]>([])
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [updatedSort, setUpdatedSort] = useState<'asc' | 'desc' | null>(null)
  const [quickFilter, setQuickFilter] = useState<'all' | 'waiting'>('all')
  const [adjustModal, setAdjustModal] = useState<{ item: StockItem; val: string; unit: 'm' | 'yd'; sup: string | null } | null>(null)   // sup = ร้านที่ของมา (หลายร้าน = ต้องเลือกก่อน)
  const [arrivalModal, setArrivalModal] = useState<{ item: StockItem; rolls: string; meters: string } | null>(null)
  const [openFilter, setOpenFilter] = useState<'width' | 'type' | 'status' | 'updated' | null>(null)
  const [filterPos, setFilterPos] = useState<{ top: number; left: number } | null>(null)
  const tableCardRef = useRef<HTMLDivElement>(null)

  const load = async () => {
    const { data, error: err } = await fetchAllRows<StockItem>(() =>
      supabase.from('stock').select('*').order('sort_order', { ascending: true, nullsFirst: false }).order('fabric_code').order('id', { ascending: true }))
    if (err) { setError(`โหลดข้อมูลไม่ได้: ${err.message}`); setLoading(false); return }   // โหลดพลาด = คงตารางเดิมไว้ (เดิมทับด้วยข้อมูลครึ่งๆ กลางๆ/ว่าง แล้วจำลงแคชด้วย)
    const rows = (data ?? []) as StockItem[]
    setPageCache('stock', rows)
    setItems(rows)
    snapshot(rows)   // ตั้งจุดอ้างอิงใหม่ → แถวที่ของเข้าแล้วค้างไว้ หายออกจาก "รอของเข้า" ตอนนี้
    setLoading(false)
  }

  useEffect(() => { load() }, [])

  const openAdd = () => {
    setAutoFilled(false)
    setExtraSup([])
    setModal({ mode: 'add', data: empty() })
  }

  const openEdit = (item: StockItem) => {
    setAutoFilled(false)
    const sup = suppliersOf(item)
    setExtraSup(sup.slice(1))
    setModal({ mode: 'edit', data: { ...item, shop_code: sup[0]?.shop_code ?? '', shop_name: sup[0]?.shop_name ?? '' } })
  }

  // ทำซ้ำ — เปิดกล่องเพิ่มรายการที่กรอกค่าจากรายการเดิมไว้ให้ ตรวจ/แก้ก่อนกดบันทึกเป็นรายการใหม่
  const duplicate = (item: StockItem) => {
    setAutoFilled(false)
    setExtraSup(suppliersOf(item).slice(1))
    setModal({ mode: 'add', data: { ...item, id: undefined } })
  }

  const handleShopCode = (code: string) => {
    const info = SHOP_LOOKUP[code.trim().toUpperCase()]
    if (info) {
      setAutoFilled(true)
      setModal(m => m ? { ...m, data: { ...m.data, shop_code: code, ...info } } : null)
    } else {
      setAutoFilled(false)
      setModal(m => m ? { ...m, data: { ...m.data, shop_code: code } } : null)
    }
  }

  const save = async () => {
    if (!modal) return
    setSaving(true)
    setError('')
    const { fabric_code, color_name, fabric_width, fabric_type, shop_code, shop_name, roll_count, unused_rolls, in_use_rolls, notes } = modal.data
    const payload = {
      fabric_code, color_name, fabric_width: fabric_width ?? null,
      fabric_type, shop_code, shop_name,
      suppliers: [{ shop_code: String(shop_code ?? '').trim(), shop_name: String(shop_name ?? '').trim() }, ...extraSup.map(x => ({ shop_code: x.shop_code.trim(), shop_name: x.shop_name.trim() }))]
        .filter(x => x.shop_code || x.shop_name),
      notes: (notes ?? '').trim() || null,
      roll_count: Number(roll_count),
      unused_rolls: Number(unused_rolls ?? 0),
      in_use_rolls: Number(in_use_rolls ?? 0),
      status: getStatus(modal.data.remaining_meters),
      updated_at: new Date().toISOString(),
    }
    const name = (payload.color_name || payload.fabric_code || '').toString().trim()
    let err: { message: string } | null = null
    const write = async (p: Partial<typeof payload>) => {
      if (modal.mode === 'add') {
        const saved = await tInsert('stock', p, `เพิ่มสต็อก ${name}`, load)
        setItems(prev => [...prev, saved as StockItem])
      } else {
        await tUpdate('stock', modal.data.id as string, p, prevOf(modal.data, p), `แก้สต็อก ${name}`, load)
        setItems(prev => prev.map(i => i.id === modal.data.id ? { ...i, ...p } as StockItem : i))
      }
    }
    try {
      try { await write(payload) } catch (e: any) {
        // ยังไม่ได้รัน sql/stock_merge_suppliers.sql (ไม่มีคอลัมน์ suppliers) → บันทึกแบบเดิมไปก่อน
        if (!/suppliers/.test(e?.message || '')) throw e
        const { suppliers: _s, ...rest } = payload
        await write(rest)
      }
    } catch (e: any) { err = { message: e?.message || String(e) } }
    setSaving(false)
    if (err) {
      setError(`บันทึกไม่สำเร็จ: ${err.message}`)
    } else {
      setModal(null)
    }
  }

  const saveInline = async () => {
    if (!inlineEdit) return
    const val = inlineEdit.field === 'notes'
      ? (inlineEdit.val.trim() || null)
      : (inlineEdit.val === '' ? null : Number(inlineEdit.val))
    const { id, field } = inlineEdit
    const old = items.find(i => i.id === id)
    try {
      await tUpdate('stock', id, { [field]: val }, { [field]: old ? (old as any)[field] ?? null : null }, `แก้สต็อก ${old?.color_name || old?.fabric_code || ''}`, load)
      setItems(prev => prev.map(i => i.id === id ? { ...i, [field]: val } : i))
    } catch (err: any) { setError(`บันทึกไม่สำเร็จ: ${err?.message || err}`) }
    setInlineEdit(null)
  }

  const del = async (id: string) => {
    if (!(await ask('ลบรายการนี้?', { okText: 'ลบ', danger: true }))) return
    const row = items.find(i => i.id === id)
    if (!row) return
    try {
      await tDelete('stock', row, `ลบสต็อก ${row.color_name || row.fabric_code || ''}`, load)
      setItems(prev => prev.filter(i => i.id !== id))
    } catch (err: any) { setError(`ลบไม่สำเร็จ: ${err?.message || err}`) }
  }

  // ติ๊ก/ยกเลิก "รอของเข้า"
  const toggleOrdered = async (item: StockItem) => {
    const newVal = item.ordered_at ? null : new Date().toISOString()
    const { error: err } = await supabase.from('stock').update({ ordered_at: newVal }).eq('id', item.id)
    if (err) setError(`บันทึกไม่สำเร็จ: ${err.message}`)
    else setItems(prev => prev.map(i => i.id === item.id ? { ...i, ordered_at: newVal } : i))
  }

  // ของเข้า: เพิ่มจำนวนม้วน + ความยาวเมตร + เอาออกจากรายการรอของเข้า
  const saveArrival = async () => {
    if (!arrivalModal) return
    const n = Number(arrivalModal.rolls) || 0
    const m = Number(arrivalModal.meters) || 0
    if (n <= 0 && m <= 0) return
    const item = arrivalModal.item
    const newRollCount = item.roll_count + n
    const payload = {
      roll_count: newRollCount,
      unused_rolls: (item.unused_rolls ?? 0) + n,
      remaining_meters: (item.remaining_meters ?? 0) + m,
      status: getStatus((item.remaining_meters ?? 0) + m),
      ordered_at: null,
      updated_at: new Date().toISOString(),
    }
    const { error: err } = await supabase.from('stock').update(payload).eq('id', item.id)
    if (err) setError(`บันทึกไม่สำเร็จ: ${err.message}`)
    else setItems(prev => prev.map(i => i.id === item.id ? { ...i, ...payload } : i))
    setArrivalModal(null)
  }

  // ปรับสต็อก: ใส่ความยาวคงเหลือใหม่เป็นเมตรหรือหลา (หลา → เมตร × 0.9144) · ตารางโชว์เป็นเมตรเสมอ
  const saveAdjust = async () => {
    if (!adjustModal || adjustModal.val.trim() === '') return
    const v = Number(adjustModal.val)
    if (!isFinite(v) || v < 0) return
    const meters = Math.round((adjustModal.unit === 'yd' ? v * 0.9144 : v) * 100) / 100
    const item = adjustModal.item
    if (suppliersOf(item).length > 1 && !adjustModal.sup) return
    const payload = { remaining_meters: meters, status: getStatus(meters), updated_at: new Date().toISOString() }
    try {
      // ร้านที่ของมาจดไว้ในประวัติการแก้ (สต็อกยังเป็นยอดรวมของทุกร้าน)
      await tUpdate('stock', item.id, payload, prevOf({ ...item }, payload), `ปรับสต็อก ${item.color_name || item.fabric_code || ''}${adjustModal.sup ? ` (จาก ${adjustModal.sup})` : ''} → ${meters} ม.`, load)
      setItems(prev => prev.map(i => i.id === item.id ? { ...i, ...payload } : i))
      setAdjustModal(null)
    } catch (err: any) { setError(`บันทึกไม่สำเร็จ: ${err?.message || err}`) }
  }

  const toggleArr = (arr: string[], val: string): string[] =>
    arr.includes(val) ? arr.filter(x => x !== val) : [...arr, val]

  const openFilterDropdown = (e: React.MouseEvent, key: typeof openFilter) => {
    e.stopPropagation()
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const cardR = tableCardRef.current?.getBoundingClientRect()
    if (openFilter === key) { setOpenFilter(null); setFilterPos(null) }
    else { setOpenFilter(key); setFilterPos(cardR ? { top: r.bottom - cardR.top, left: r.left - cardR.left } : { top: r.bottom, left: r.left }) }
  }

  const closeFilter = () => { setOpenFilter(null); setFilterPos(null) }

  // ตัวเลือก filter จากข้อมูลจริง
  const widthOptions = [...new Set(items.map(i => i.fabric_width).filter((v): v is number => v != null))].sort((a, b) => a - b)
  const typeOptions = [...new Set(items.map(i => i.fabric_type).filter(Boolean))]
  const STATUS_OPTIONS = ['ปกติ', 'ของเหลือน้อย', 'ควรสั่ง', 'ของหมด']

  // กรอง/เรียงบนค่า "ตอนโหลดหน้า" (stable) แล้วคืนค่าสด (live) ก่อนวาด
  let filtered = items.map(stable).filter(i =>
    i.fabric_code?.toLowerCase().includes(search.toLowerCase()) ||
    i.color_name?.toLowerCase().includes(search.toLowerCase()) ||
    suppliersOf(i).some(x => `${x.shop_code} ${x.shop_name}`.toLowerCase().includes(search.toLowerCase())) ||
    i.fabric_type?.toLowerCase().includes(search.toLowerCase())
  )
  if (quickFilter === 'waiting') filtered = filtered.filter(i => i.ordered_at)
  if (widthFilters.length) filtered = filtered.filter(i => widthFilters.includes(String(i.fabric_width ?? '-')))
  if (typeFilters.length) filtered = filtered.filter(i => typeFilters.includes(i.fabric_type ?? ''))
  if (statusFilters.length) filtered = filtered.filter(i => statusFilters.includes(getStatus(i.remaining_meters)))
  if (updatedSort) filtered = [...filtered].sort((a, b) => {
    const ta = a.updated_at ? new Date(a.updated_at).getTime() : 0
    const tb = b.updated_at ? new Date(b.updated_at).getTime() : 0
    return updatedSort === 'desc' ? tb - ta : ta - tb
  })
  filtered = filtered.map(live)

  const set = (k: string, v: string | number | null) =>
    setModal(m => m ? { ...m, data: { ...m.data, [k]: v } } : null)

  const closeMenu = () => { setMenuOpen(null); setMenuRect(null) }

  return (
    <div>
      {(menuOpen || openFilter) && <div onClick={() => { closeMenu(); closeFilter() }} style={{ position: 'fixed', inset: 0, zIndex: 150 }} />}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 28 }}>
        <div>
          <h1 style={{ fontSize: 32, fontWeight: 700, color: '#4A3122', letterSpacing: '-0.5px', fontFamily: 'inherit' }}>สต็อก</h1>
          <p style={{ fontSize: 15, color: 'var(--ink-2)', marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>สต็อกผ้า · {items.length} รายการ</p>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <NotifyBell />
          <button onClick={openAdd}
            style={{ background: 'var(--brand)', color: '#FFF8F0', border: 'none', borderRadius: 999, height: 46, padding: '0 26px', fontSize: 14.5, fontWeight: 600, cursor: 'pointer', boxShadow: '0 3px 10px rgba(158,106,73,0.35)', fontFamily: 'inherit' }}>
            ＋ เพิ่มรายการ
          </button>
        </div>
      </div>
      {tabBar}

      {error && (
        <div style={{ background: 'rgba(220,38,38,0.06)', border: '1px solid rgba(255,59,48,0.25)', borderRadius: 12, padding: '12px 16px', marginBottom: 16, color: 'var(--red)', fontSize: 13, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          {error}
          <button onClick={() => setError('')} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--red)', fontSize: 16 }}>✕</button>
        </div>
      )}

      {/* กล่องสรุป ควรสั่ง / ของหมด (สไตล์เดียวกับสถานะงานแผนกในหน้าภาพรวม) */}
      {!loading && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 16 }}>
          {([
            { status: 'ควรสั่ง', color: '#d97706', bg: 'rgba(217,119,6,0.06)', border: 'rgba(217,119,6,0.18)',
              icon: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M2.25 3h1.386c.51 0 .955.343 1.087.835l.383 1.437M7.5 14.25a3 3 0 00-3 3h15.75m-12.75-3h11.218c1.121-2.3 2.1-4.684 2.924-7.138a60.114 60.114 0 00-16.536-1.84M7.5 14.25L5.106 5.272M6 20.25a.75.75 0 11-1.5 0 .75.75 0 011.5 0zm12.75 0a.75.75 0 11-1.5 0 .75.75 0 011.5 0z"/></svg> },
            { status: 'ของหมด', color: '#C0563F', bg: 'rgba(239,68,68,0.06)', border: 'rgba(239,68,68,0.18)',
              icon: <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5m8.25 3v6.75m0 0l-3-3m3 3l3-3M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z"/></svg> },
          ]).map(({ status, color, bg, border, icon }) => {
            const list = items.filter(i => getStatus(i.remaining_meters) === status)
            const active = statusFilters.length === 1 && statusFilters[0] === status
            return (
              <div key={status}
                onClick={() => setStatusFilters(active ? [] : [status])}
                style={{
                  background: 'var(--surface)',
                  border: `1px solid ${active ? color : border}`,
                  borderRadius: 20,
                  boxShadow: `0 4px 20px ${color}0a, 0 1px 4px rgba(0,0,0,0.04)`,
                  overflow: 'hidden',
                  cursor: 'pointer',
                }}>
                {/* Card header */}
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  padding: '14px 20px',
                  background: bg,
                  borderBottom: `1px solid ${border}`,
                }}>
                  <div style={{
                    width: 32, height: 32, borderRadius: 9,
                    background: `${color}18`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    color,
                  }}>
                    {icon}
                  </div>
                  <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)', flex: 1 }}>{status}</span>
                  <span style={{
                    fontSize: 12, fontWeight: 700,
                    color,
                    background: `${color}18`,
                    borderRadius: 20, padding: '3px 10px',
                    border: `1px solid ${color}25`,
                  }}>
                    {list.length} รายการ
                  </span>
                </div>

                {/* Card body */}
                <div style={{ padding: '10px 20px 16px' }}>
                  {list.length === 0 ? (
                    <p style={{ fontSize: 13, color: 'var(--ink-4)', padding: '12px 0', textAlign: 'center' }}>ไม่มีรายการ</p>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      {list.slice(0, 5).map((i, idx) => (
                        <div key={i.id} style={{
                          display: 'flex', alignItems: 'center', gap: 10,
                          padding: '8px 0',
                          borderBottom: idx < Math.min(list.length, 5) - 1 ? '1px solid var(--border)' : 'none',
                        }}>
                          <span style={{ fontWeight: 600, color: 'var(--blue)', fontSize: 12, minWidth: 80 }}>{i.fabric_code}</span>
                          <span style={{ color: 'var(--ink)', fontSize: 12, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.color_name || '-'}</span>
                          {i.ordered_at && (
                            <span style={{ fontSize: 10, fontWeight: 600, color: '#1a7f37', background: 'rgba(52,199,89,0.12)', border: '1px solid rgba(52,199,89,0.3)', borderRadius: 20, padding: '2px 8px', whiteSpace: 'nowrap', flexShrink: 0 }}>
                              รอของเข้า
                            </span>
                          )}
                          <span style={{ fontSize: 11, color: color, fontWeight: 600, whiteSpace: 'nowrap', flexShrink: 0 }}>{i.roll_count ?? 0} ม้วน</span>
                        </div>
                      ))}
                      {list.length > 5 && (
                        <p style={{ fontSize: 11, color: 'var(--ink-4)', textAlign: 'right', paddingTop: 6 }}>+{list.length - 5} รายการเพิ่มเติม</p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Quick filter tabs: ทั้งหมด / รอของเข้า */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {([['all', 'ทั้งหมด'], ['waiting', 'รอของเข้า']] as ['all' | 'waiting', string][]).map(([val, label]) => {
          const count = val === 'waiting' ? items.filter(i => i.ordered_at).length : items.length
          return (
            <button key={val} onClick={() => setQuickFilter(val)}
              style={{ padding: '6px 16px', borderRadius: 20, border: quickFilter === val ? 'none' : '1px solid var(--border)', background: quickFilter === val ? 'var(--blue)' : 'var(--surface)', color: quickFilter === val ? '#fff' : 'var(--ink-3)', fontSize: 13, fontWeight: quickFilter === val ? 600 : 400, cursor: 'pointer', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 6 }}>
              {label}
              <span style={{ background: quickFilter === val ? 'rgba(255,255,255,0.3)' : 'rgba(142,142,147,0.15)', borderRadius: 10, padding: '1px 7px', fontSize: 11, fontWeight: 700 }}>
                {count}
              </span>
            </button>
          )
        })}
      </div>

      <input value={search} onChange={e => setSearch(e.target.value)} placeholder="ค้นหา รหัสผ้า / ชื่อสี / รหัสร้าน / ร้าน / ลักษณะผ้า…"
        style={{ ...inputStyle, marginBottom: 16 }} />

      <div className="dn-list-card" ref={tableCardRef} style={{ ...cardStyle, position: 'relative' }}>
        <div style={{ overflowX: 'auto' }}>
        {loading ? (
          <div style={{ padding: 48, textAlign: 'center', color: 'var(--ink-3)' }}>กำลังโหลด…</div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: 48, textAlign: 'center', color: 'var(--ink-3)' }}>
            <div style={{ fontSize: 36, marginBottom: 12 }}>🧵</div>
            ไม่มีข้อมูลสต็อก
          </div>
        ) : (
          <table className="dn-list dn-rows" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)', background: '#FAFAFA' }}>
                {(['รหัสผ้า', 'ชื่อสี'] as const).map(h => (
                  <th key={h} style={{ textAlign: 'left', padding: '13px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>{h}</th>
                ))}
                {([
                  ['หน้าผ้า', 'width', widthFilters.length],
                  ['ลักษณะผ้า', 'type', typeFilters.length],
                ] as const).map(([label, key, count]) => (
                  <th key={key} style={{ textAlign: 'left', padding: '13px 14px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                    <button onClick={e => openFilterDropdown(e, key)}
                      style={{ border: 'none', background: 'transparent', fontSize: 13, fontWeight: 500, color: count ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3, fontFamily: 'inherit' }}>
                      {label}{count > 0 && ` (${count})`} <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                    </button>
                  </th>
                ))}
                {(quickFilter === 'waiting'
                  ? (['รหัสร้าน', 'ร้าน'] as const)
                  : (['รหัสร้าน', 'ร้าน', 'จำนวนทั้งหมด', 'จำนวนที่เหลือ (ม.)'] as const)
                ).map(h => (
                  <th key={h} style={{ textAlign: 'left', padding: '13px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>{h}</th>
                ))}
                <th style={{ textAlign: 'center', padding: '13px 14px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                  <button onClick={e => openFilterDropdown(e, 'status')}
                    style={{ border: 'none', background: 'transparent', fontSize: 13, fontWeight: 500, color: statusFilters.length ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'inline-flex', alignItems: 'center', gap: 3, fontFamily: 'inherit' }}>
                    สถานะ{statusFilters.length > 0 && ` (${statusFilters.length})`} <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                </th>
                <th style={{ textAlign: 'left', padding: '13px 14px', color: 'var(--ink-3)', fontWeight: 500, whiteSpace: 'nowrap' }}>หมายเหตุ</th>
                <th style={{ textAlign: 'left', padding: '13px 14px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                  <button onClick={e => openFilterDropdown(e, 'updated')}
                    style={{ border: 'none', background: 'transparent', fontSize: 13, fontWeight: 500, color: updatedSort ? 'var(--blue)' : 'var(--ink-3)', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: 3, fontFamily: 'inherit' }}>
                    วันอัพเดต <span style={{ fontSize: 9, opacity: 0.6 }}>▼</span>
                  </button>
                </th>
                <th style={{ padding: '13px 14px' }} />
              </tr>
            </thead>
            <tbody>
              {filtered.map(item => (
                <tr key={item.id} style={{ borderBottom: '1px solid var(--border)' }}>
                  <td style={{ padding: '12px 14px', fontWeight: 600, color: 'var(--ink)', whiteSpace: 'nowrap' }}>{item.fabric_code}</td>
                  <td style={{ padding: '12px 14px', color: 'var(--ink)' }}>{item.color_name || '-'}</td>
                  <td style={{ padding: '12px 14px', color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>
                    {item.fabric_width != null ? `${item.fabric_width} ม.` : '-'}
                  </td>
                  <td title={item.fabric_type || undefined} style={{ padding: '12px 14px', color: 'var(--ink-3)', maxWidth: 180, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.fabric_type || '-'}</td>
                  {/* หลายร้าน = บรรทัดละร้าน (รหัสร้านกับชื่อร้านอยู่บรรทัดเดียวกัน) */}
                  <td style={{ padding: '12px 14px', color: 'var(--ink-3)', whiteSpace: 'nowrap' }}>
                    {suppliersOf(item).length ? suppliersOf(item).map((x, k) => <div key={k}>{x.shop_code || '-'}</div>) : '-'}
                  </td>
                  <td style={{ padding: '12px 14px', color: 'var(--ink)' }}>
                    {suppliersOf(item).length ? suppliersOf(item).map((x, k) => <div key={k} style={{ whiteSpace: 'nowrap' }}>{x.shop_name || '-'}</div>) : '-'}
                  </td>
                  {quickFilter !== 'waiting' && (
                    <td style={{ padding: '12px 14px', textAlign: 'center' }}>
                      <span style={{ fontWeight: 700, color: item.roll_count <= 2 ? 'var(--red)' : 'var(--ink)' }}>{item.roll_count}</span>
                    </td>
                  )}
                  {quickFilter !== 'waiting' && (['remaining_meters'] as const).map(field => (
                    <td key={field} style={{ padding: '8px 14px', textAlign: 'center' }}>
                      {inlineEdit?.id === item.id && inlineEdit.field === field ? (
                        <input
                          type="number"
                          autoFocus
                          value={inlineEdit.val}
                          onChange={e => setInlineEdit(prev => prev ? { ...prev, val: e.target.value } : null)}
                          onBlur={saveInline}
                          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                          style={{ border: 'none', borderBottom: '1px solid var(--blue)', background: 'transparent', fontSize: 13, width: 48, outline: 'none', textAlign: 'center', padding: '2px 0', fontFamily: 'inherit' }}
                        />
                      ) : (
                        <div
                          onClick={e => { e.stopPropagation(); setInlineEdit({ id: item.id, field, val: String(item[field] ?? 0) }) }}
                          style={{ cursor: 'text', color: 'var(--ink)', minHeight: 20 }}
                        >
                          {field === 'remaining_meters' ? (item[field] ?? '-') : (item[field] ?? 0)}
                        </div>
                      )}
                    </td>
                  ))}
                  <td style={{ padding: '12px 14px', whiteSpace: 'nowrap', textAlign: 'center' }}>
                    <span style={{ fontSize: 12, borderRadius: 999, padding: '4px 12px', fontWeight: 600, whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 96, boxSizing: 'border-box', ...statusStyle(getStatus(item.remaining_meters)) }}>
                      {getStatus(item.remaining_meters)}
                    </span>
                    {item.ordered_at && (
                      <div style={{ fontSize: 10, fontWeight: 600, color: '#1a7f37', marginTop: 4 }}>
                        รอของเข้า
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '8px 14px', minWidth: 120, maxWidth: 200 }}>
                    {inlineEdit?.id === item.id && inlineEdit.field === 'notes' ? (
                      <input
                        type="text"
                        autoFocus
                        value={inlineEdit.val}
                        onChange={e => setInlineEdit(prev => prev ? { ...prev, val: e.target.value } : null)}
                        onBlur={saveInline}
                        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                        style={{ border: 'none', borderBottom: '1px solid var(--blue)', background: 'transparent', fontSize: 12, width: '100%', outline: 'none', padding: '2px 0', fontFamily: 'inherit' }}
                      />
                    ) : (
                      <div
                        onClick={e => { e.stopPropagation(); setInlineEdit({ id: item.id, field: 'notes', val: item.notes ?? '' }) }}
                        style={{ cursor: 'text', color: item.notes ? '#b45309' : 'var(--ink-4)', minHeight: 20, fontSize: 12, fontWeight: item.notes ? 500 : 400 }}
                      >
                        {item.notes || '-'}
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '8px 14px', whiteSpace: 'nowrap', color: 'var(--ink-4)', fontSize: 11 }}>
                    {item.updated_at ? (
                      <span>{new Date(item.updated_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })}{' '}{new Date(item.updated_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}</span>
                    ) : '-'}
                  </td>
                  <td style={{ padding: '12px 14px' }}>
                    <button
                      onClick={e => { e.stopPropagation(); const rect = (e.currentTarget as HTMLElement).getBoundingClientRect(); if (menuOpen === item.id) { closeMenu() } else { setMenuOpen(item.id); setMenuRect(rect) } }}
                      style={{ width: 28, height: 28, borderRadius: 6, border: '1px solid var(--border)', background: menuOpen === item.id ? 'var(--bg)' : 'transparent', cursor: 'pointer', fontSize: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-3)', letterSpacing: 1 }}>
                      ···
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        </div>

        {/* Filter dropdowns */}
        {filterPos && openFilter && (() => {
          const dropStyle: React.CSSProperties = { position: 'absolute', top: filterPos.top + 4, left: filterPos.left, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: '0 4px 16px rgba(0,0,0,0.12)', zIndex: 200, padding: '6px 0' }
          if (openFilter === 'width') return (
            <div style={{ ...dropStyle, minWidth: 120 }}>
              {widthOptions.map(w => (
                <label key={w} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12, background: widthFilters.includes(String(w)) ? 'rgba(196,126,58,0.08)' : 'transparent' }}>
                  <input type="checkbox" checked={widthFilters.includes(String(w))} onChange={() => setWidthFilters(toggleArr(widthFilters, String(w)))} style={{ cursor: 'pointer', accentColor: 'var(--blue)' }} />
                  {w.toFixed(2)} ม.
                </label>
              ))}
            </div>
          )
          if (openFilter === 'type') return (
            <div style={{ ...dropStyle, minWidth: 220, maxHeight: 280, overflowY: 'auto' }}>
              {typeOptions.map(t => (
                <label key={t} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12, background: typeFilters.includes(t) ? 'rgba(196,126,58,0.08)' : 'transparent' }}>
                  <input type="checkbox" checked={typeFilters.includes(t)} onChange={() => setTypeFilters(toggleArr(typeFilters, t))} style={{ cursor: 'pointer', accentColor: 'var(--blue)' }} />
                  {t}
                </label>
              ))}
            </div>
          )
          if (openFilter === 'status') return (
            <div style={{ ...dropStyle, minWidth: 160 }}>
              {STATUS_OPTIONS.map(s => (
                <label key={s} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', fontSize: 12, background: statusFilters.includes(s) ? 'rgba(196,126,58,0.08)' : 'transparent' }}>
                  <input type="checkbox" checked={statusFilters.includes(s)} onChange={() => setStatusFilters(toggleArr(statusFilters, s))} style={{ cursor: 'pointer', accentColor: 'var(--blue)' }} />
                  <span style={{ fontSize: 11, borderRadius: 20, padding: '2px 8px', fontWeight: 500, ...statusStyle(s) }}>{s}</span>
                </label>
              ))}
            </div>
          )
          if (openFilter === 'updated') return (
            <div style={{ ...dropStyle, minWidth: 180 }}>
              {([['ลำดับเดิม (ตาม Sheet)', null], ['ใหม่สุด → เก่าสุด', 'desc'], ['เก่าสุด → ใหม่สุด', 'asc']] as [string, 'asc' | 'desc' | null][]).map(([label, val]) => (
                <div key={label} onClick={() => { setUpdatedSort(val); closeFilter() }}
                  style={{ padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: updatedSort === val ? 600 : 400, color: updatedSort === val ? 'var(--blue)' : 'var(--ink)', background: updatedSort === val ? 'rgba(196,126,58,0.08)' : 'transparent' }}>
                  {label}
                </div>
              ))}
            </div>
          )
          return null
        })()}
      </div>

      {/* Global 3-dot dropdown — หน้าตาเดียวกับเมนู ··· หมวดออเดอร์ (.ow-drop: ครีม มุมมน · ชี้แล้วพื้นเทาอ่อน) */}
      {menuOpen && menuRect && (() => {
        const item = filtered.find(i => i.id === menuOpen)
        if (!item) return null
        return (
          <AnchoredMenu rect={menuRect} className="ow-drop">
            {quickFilter === 'waiting' ? (
              <>
                <button onClick={() => { setArrivalModal({ item, rolls: '', meters: '' }); closeMenu() }} style={{ ...MENU_BTN, color: 'var(--ink)' }}>
                  <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v11m0 0l-4-4m4 4l4-4M4 20h16"/></svg>
                  ของเข้า
                </button>
                <button onClick={() => { toggleOrdered(item); closeMenu() }} style={{ ...MENU_BTN, color: 'var(--red)' }}>
                  <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path strokeLinecap="round" d="M6 6l12 12M18 6L6 18"/></svg>
                  ยกเลิกรอของเข้า
                </button>
              </>
            ) : (
              <>
                <button onClick={() => { setAdjustModal({ item, val: item.remaining_meters != null ? String(Math.round(item.remaining_meters / 0.9144 * 100) / 100) : '', unit: 'yd', sup: suppliersOf(item).length > 1 ? null : (suppliersOf(item)[0]?.shop_name || null) }); closeMenu() }} style={{ ...MENU_BTN, color: 'var(--ink)' }}>
                  <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path strokeLinecap="round" d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>
                  ปรับสต็อก
                </button>
                <button onClick={() => { toggleOrdered(item); closeMenu() }} style={{ ...MENU_BTN, color: 'var(--ink)' }}>
                  <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path strokeLinecap="round" d="M12 7v5l3 2"/></svg>
                  {item.ordered_at ? 'ยกเลิกรอของเข้า' : 'รอของเข้า'}
                </button>
                <button onClick={() => { openEdit(item); closeMenu() }} style={{ ...MENU_BTN, color: 'var(--ink)' }}>
                  <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M16.9 4.6l2.5 2.5L8 18.5 4.5 19.5l1-3.5L16.9 4.6z"/></svg>
                  แก้ไข
                </button>
                <button onClick={() => { duplicate(item); closeMenu() }} style={{ ...MENU_BTN, color: 'var(--ink)' }}>
                  <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>
                  ทำซ้ำ
                </button>
                <button onClick={() => { del(item.id); closeMenu() }} style={{ ...MENU_BTN, color: 'var(--red)' }}>
                  <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M4 7h16M9 7V4h6v3m-8 0l1 13h8l1-13"/></svg>
                  ลบ
                </button>
              </>
            )}
          </AnchoredMenu>
        )
      })()}

      {/* Modal */}
      {modal && (
        <div onMouseDown={e => { if (e.target === e.currentTarget) setModal(null) }} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 24 }}>
          <div onClick={e => e.stopPropagation()} style={{ ...cardStyle, padding: 32, width: '100%', maxWidth: 520, maxHeight: '90vh', overflowY: 'auto' }}>
            <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 24, fontFamily: 'inherit', color: 'var(--ink)' }}>
              {modal.mode === 'add' ? '+ เพิ่มรายการสต็อก' : 'แก้ไขสต็อก'}
            </h2>

            {/* ข้อมูลผ้าอยู่บนสุด: รหัสผ้า → ชื่อสี + หน้าผ้า → ลักษณะผ้า */}
            <div style={{ marginBottom: 16 }}>
              <label style={{ fontSize: 12, color: 'var(--ink-3)', display: 'block', marginBottom: 6 }}>รหัสผ้า</label>
              <input type="text" value={String(modal.data.fabric_code ?? '')} autoFocus
                onChange={e => { setAutoFilled(false); set('fabric_code', e.target.value) }}
                style={autoFilled ? autoInputStyle : inputStyle} />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
              <div>
                <label style={{ fontSize: 12, color: 'var(--ink-3)', display: 'block', marginBottom: 6 }}>ชื่อสี</label>
                <input type="text" value={String(modal.data.color_name ?? '')}
                  onChange={e => { setAutoFilled(false); set('color_name', e.target.value) }}
                  style={autoFilled ? autoInputStyle : inputStyle} />
              </div>
              <div>
                <label style={{ fontSize: 12, color: 'var(--ink-3)', display: 'block', marginBottom: 6 }}>หน้าผ้า (ม.)</label>
                <select value={String(modal.data.fabric_width ?? '')}
                  onChange={e => { setAutoFilled(false); set('fabric_width', e.target.value ? Number(e.target.value) : null) }}
                  style={autoFilled ? { ...autoInputStyle, appearance: 'auto' } : { ...inputStyle, appearance: 'auto' }}>
                  <option value="">-</option>
                  <option value="2.8">2.80</option>
                  <option value="3.2">3.20</option>
                  <option value="3.4">3.40</option>
                </select>
              </div>
            </div>

            <div style={{ marginBottom: 16 }}>
              <label style={{ fontSize: 12, color: 'var(--ink-3)', display: 'block', marginBottom: 6 }}>ลักษณะผ้า</label>
              <input type="text" value={String(modal.data.fabric_type ?? '')}
                onChange={e => { setAutoFilled(false); set('fabric_type', e.target.value) }}
                style={autoFilled ? autoInputStyle : inputStyle} />
            </div>

            {/* ซัพพลายเออร์: ร้านละ 1 แถว (ร้าน/บริษัทที่ N | รหัสผ้าร้านที่ N) — ร้านที่ 1 เก็บใน shop_name/shop_code เดิม
                ใส่รหัสผ้าร้านที่ 1 ที่รู้จัก → เติมข้อมูลผ้าด้านบนให้เอง (SHOP_LOOKUP) */}
            <div style={{ marginBottom: 16 }}>
              {[{ shop_name: String(modal.data.shop_name ?? ''), shop_code: String(modal.data.shop_code ?? '') }, ...extraSup].map((x, k) => (
                <div key={k} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 36px', gap: 8, marginBottom: 10, alignItems: 'end' }}>
                  <div>
                    <label style={{ fontSize: 12, color: 'var(--ink-3)', display: 'block', marginBottom: 6 }}>ร้าน/บริษัทที่ {k + 1}</label>
                    <input type="text" value={x.shop_name}
                      onChange={e => k === 0 ? (setAutoFilled(false), set('shop_name', e.target.value)) : setExtraSup(l => l.map((y, j) => j === k - 1 ? { ...y, shop_name: e.target.value } : y))}
                      style={k === 0 && autoFilled ? autoInputStyle : inputStyle} />
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                      <label style={{ fontSize: 12, color: 'var(--ink-3)' }}>รหัสผ้าร้านที่ {k + 1}</label>
                      {k === 0 && autoFilled && (
                        <span style={{ fontSize: 11, background: 'rgba(52,199,89,0.12)', color: '#1a7f37', border: '1px solid rgba(52,199,89,0.35)', borderRadius: 20, padding: '1px 7px', fontWeight: 500 }}>เติมอัตโนมัติ ✓</span>
                      )}
                    </div>
                    <input type="text" value={x.shop_code}
                      onChange={e => k === 0 ? handleShopCode(e.target.value) : setExtraSup(l => l.map((y, j) => j === k - 1 ? { ...y, shop_code: e.target.value } : y))}
                      style={inputStyle} />
                  </div>
                  {k > 0 ? (
                    <button type="button" onClick={() => setExtraSup(l => l.filter((_, j) => j !== k - 1))}
                      style={{ border: 'none', background: 'transparent', color: 'var(--red)', cursor: 'pointer', fontSize: 13, padding: '10px 0', fontFamily: 'inherit' }}>ลบ</button>
                  ) : <span />}
                </div>
              ))}
              <button type="button" onClick={() => setExtraSup(l => [...l, { shop_code: '', shop_name: '' }])}
                style={{ fontSize: 12, padding: '6px 14px', border: '1px solid var(--border-2)', borderRadius: 999, color: 'var(--brand)', background: 'var(--cream-2)', cursor: 'pointer', fontWeight: 600, fontFamily: 'inherit' }}>
                + เพิ่มซัพพลายเออร์
              </button>
            </div>

            {/* 3 cols: จำนวนทั้งหมด + ยังไม่ได้เปิดใช้ + เปิดใช้ */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12, marginBottom: 16 }}>
              <div>
                <label style={{ fontSize: 12, color: 'var(--ink-3)', display: 'block', marginBottom: 6 }}>จำนวนทั้งหมด</label>
                <input type="number" value={String(modal.data.roll_count ?? 0)}
                  onChange={e => set('roll_count', Number(e.target.value))}
                  style={inputStyle} />
              </div>
              <div>
                <label style={{ fontSize: 12, color: 'var(--ink-3)', display: 'block', marginBottom: 6 }}>ยังไม่ได้เปิดใช้</label>
                <input type="number" value={String(modal.data.unused_rolls ?? 0)}
                  onChange={e => set('unused_rolls', Number(e.target.value))}
                  style={inputStyle} />
              </div>
              <div>
                <label style={{ fontSize: 12, color: 'var(--ink-3)', display: 'block', marginBottom: 6 }}>เปิดใช้</label>
                <input type="number" value={String(modal.data.in_use_rolls ?? 0)}
                  onChange={e => set('in_use_rolls', Number(e.target.value))}
                  style={inputStyle} />
              </div>
            </div>

            {/* หมายเหตุ */}
            <div style={{ marginBottom: 16 }}>
              <label style={{ fontSize: 12, color: 'var(--ink-3)', display: 'block', marginBottom: 6 }}>หมายเหตุ</label>
              <input type="text" value={String(modal.data.notes ?? '')}
                onChange={e => set('notes', e.target.value)}
                style={inputStyle} />
            </div>

            {/* สถานะ (computed) */}
            <div style={{ marginBottom: 24 }}>
              <label style={{ fontSize: 12, color: 'var(--ink-3)', display: 'block', marginBottom: 6 }}>สถานะ</label>
              <div style={{ padding: '10px 13px', borderRadius: 8, border: '1px solid var(--border)', background: 'rgba(142,142,147,0.06)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 13, borderRadius: 20, padding: '3px 10px', fontWeight: 500, ...statusStyle(getStatus(modal.data.remaining_meters)) }}>
                  {getStatus(modal.data.remaining_meters)}
                </span>
                <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>คำนวณจากความยาวคงเหลือ (≤210 หลา ควรสั่ง · ≤400 หลา ของเหลือน้อย)</span>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10 }}>
              <button onClick={() => setModal(null)}
                style={{ flex: 1, padding: '10px', borderRadius: 12, border: '1px solid var(--border)', background: 'rgba(142,142,147,0.08)', cursor: 'pointer', fontSize: 14, fontFamily: 'inherit' }}>
                ยกเลิก
              </button>
              <button onClick={save} disabled={saving}
                style={{ flex: 2, padding: '10px', borderRadius: 12, border: 'none', background: 'var(--blue)', color: '#fff', cursor: 'pointer', fontSize: 14, fontWeight: 600, boxShadow: '0 1px 3px rgba(0,122,255,0.3)', fontFamily: 'inherit', opacity: saving ? 0.7 : 1 }}>
                {saving ? 'กำลังบันทึก…' : 'บันทึก'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal ของเข้า */}
      {arrivalModal && (
        <div onMouseDown={e => { if (e.target === e.currentTarget) setArrivalModal(null) }} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 24 }}>
          <div style={{ ...cardStyle, padding: 32, width: '100%', maxWidth: 380 }}>
            <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 6, fontFamily: 'inherit', color: 'var(--ink)' }}>ของเข้า</h2>
            <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 20 }}>
              {arrivalModal.item.fabric_code} {arrivalModal.item.color_name || ''} (ตอนนี้มี {arrivalModal.item.roll_count} ม้วน)
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 24 }}>
              <div>
                <label style={{ fontSize: 12, color: 'var(--ink-3)', display: 'block', marginBottom: 6 }}>จำนวนม้วนที่เข้า</label>
                <input type="number" autoFocus min={0} value={arrivalModal.rolls}
                  onChange={e => setArrivalModal(m => m ? { ...m, rolls: e.target.value } : null)}
                  onKeyDown={e => { if (e.key === 'Enter') saveArrival() }}
                  style={inputStyle} />
              </div>
              <div>
                <label style={{ fontSize: 12, color: 'var(--ink-3)', display: 'block', marginBottom: 6 }}>ความยาว (เมตร)</label>
                <input type="number" min={0} value={arrivalModal.meters}
                  onChange={e => setArrivalModal(m => m ? { ...m, meters: e.target.value } : null)}
                  onKeyDown={e => { if (e.key === 'Enter') saveArrival() }}
                  style={inputStyle} />
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button onClick={() => setArrivalModal(null)}
                style={{ flex: 1, padding: '10px', borderRadius: 12, border: '1px solid var(--border)', background: 'rgba(142,142,147,0.08)', cursor: 'pointer', fontSize: 14, fontFamily: 'inherit' }}>
                ยกเลิก
              </button>
              <button onClick={saveArrival} disabled={!(Number(arrivalModal.rolls) > 0 || Number(arrivalModal.meters) > 0)}
                style={{ flex: 2, padding: '10px', borderRadius: 12, border: 'none', background: 'var(--blue)', color: '#fff', cursor: 'pointer', fontSize: 14, fontWeight: 600, boxShadow: '0 1px 3px rgba(0,122,255,0.3)', fontFamily: 'inherit', opacity: (Number(arrivalModal.rolls) > 0 || Number(arrivalModal.meters) > 0) ? 1 : 0.5 }}>
                บันทึก
              </button>
            </div>
          </div>
        </div>
      )}

      {adjustModal && (
        <div onMouseDown={e => { if (e.target === e.currentTarget) setAdjustModal(null) }} style={{ position: 'fixed', inset: 0, background: 'rgba(40,28,20,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 300, padding: 16 }}>
          {/* ธีมครีม-น้ำตาลชุดเดียวกับหน้าต่างอื่น (.sc-modal) */}
          <div className="sc-modal" style={{ width: '100%', maxWidth: 400 }}>
            <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 6, fontFamily: 'inherit', color: 'var(--ink)' }}>ปรับสต็อก</h2>
            <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 20 }}>
              {adjustModal.item.fabric_code} {adjustModal.item.color_name || ''} (ตอนนี้เหลือ {adjustModal.item.remaining_meters ?? 0} ม.)
            </p>
            {/* ผ้ารหัสนี้มีหลายร้าน → ถามก่อนว่าของมาจากร้านไหน แล้วค่อยกรอกเมตร */}
            {suppliersOf(adjustModal.item).length > 1 && !adjustModal.sup ? (<>
              <label style={{ fontSize: 12, color: 'var(--ink-3)', display: 'block', marginBottom: 8 }}>ของมาจากร้านไหน</label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 20 }}>
                {suppliersOf(adjustModal.item).map((x, k) => (
                  <button key={k} onClick={() => setAdjustModal(m => m ? { ...m, sup: x.shop_name || x.shop_code } : null)}
                    style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 14px', borderRadius: 14, border: '1px solid var(--border-2)', background: 'var(--cream-2)', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' }}>
                    <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>{x.shop_name || '-'}</span>
                    <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{x.shop_code}</span>
                  </button>
                ))}
              </div>
              <button onClick={() => setAdjustModal(null)}
                style={{ width: '100%', padding: '10px', borderRadius: 12, border: '1px solid var(--border)', background: '#FFFFFF', color: '#6B4326', cursor: 'pointer', fontSize: 14, fontWeight: 600, fontFamily: 'inherit' }}>
                ยกเลิก
              </button>
            </>) : (<>
            {suppliersOf(adjustModal.item).length > 1 && (
              <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: '-12px 0 16px' }}>
                จากร้าน <b>{adjustModal.sup}</b>{' '}
                <button onClick={() => setAdjustModal(m => m ? { ...m, sup: null } : null)}
                  style={{ border: 'none', background: 'none', color: 'var(--brand)', cursor: 'pointer', fontSize: 12, padding: 0, fontFamily: 'inherit', textDecoration: 'underline' }}>เปลี่ยน</button>
              </p>
            )}
            <label style={{ fontSize: 12, color: 'var(--ink-3)', display: 'block', marginBottom: 6 }}>ความยาวคงเหลือ</label>
            <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
              <input type="number" autoFocus min={0} step="0.01" value={adjustModal.val}
                onChange={e => setAdjustModal(m => m ? { ...m, val: e.target.value } : null)}
                onKeyDown={e => { if (e.key === 'Enter') saveAdjust() }}
                style={{ ...inputStyle, flex: 1, borderRadius: 10, background: 'var(--cream-2)', border: '1px solid var(--border)' }} />
              {(['m', 'yd'] as const).map(u => (
                <button key={u} onClick={() => setAdjustModal(m => m ? { ...m, unit: u } : null)}
                  style={{ padding: '0 14px', borderRadius: 10, fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                           border: adjustModal.unit === u ? 'none' : '1px solid var(--border)', background: adjustModal.unit === u ? 'var(--brand)' : 'var(--surface)', color: adjustModal.unit === u ? '#FFF8F0' : 'var(--ink-2)' }}>
                  {u === 'm' ? 'เมตร' : 'หลา'}
                </button>
              ))}
            </div>
            <p style={{ fontSize: 12, color: 'var(--ink-3)', minHeight: 18, marginBottom: 20 }}>
              {adjustModal.unit === 'yd' && adjustModal.val.trim() !== '' && isFinite(Number(adjustModal.val))
                ? `= ${Math.round(Number(adjustModal.val) * 0.9144 * 100) / 100} เมตร` : ''}
            </p>
            <div style={{ display: 'flex', gap: 10 }}>
              <button onClick={() => setAdjustModal(null)}
                style={{ flex: 1, padding: '10px', borderRadius: 12, border: '1px solid var(--border)', background: '#FFFFFF', color: '#6B4326', cursor: 'pointer', fontSize: 14, fontWeight: 600, fontFamily: 'inherit' }}>
                ยกเลิก
              </button>
              <button onClick={saveAdjust} disabled={adjustModal.val.trim() === '' || !(Number(adjustModal.val) >= 0)}
                style={{ flex: 2, padding: '10px', borderRadius: 12, border: 'none', background: 'var(--brand)', color: '#FFF8F0', cursor: 'pointer', fontSize: 14, fontWeight: 600, fontFamily: 'inherit' }}>
                บันทึก
              </button>
            </div>
            </>)}
          </div>
        </div>
      )}

      {/* กล่องยืนยัน (ลบรายการสต็อก) — ต้องอยู่ท้ายสุดเพื่อทับทุกโมดัล */}
      {confirmDialog}
    </div>
  )
}
