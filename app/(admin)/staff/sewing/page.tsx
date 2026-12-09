'use client'

// ── ยอดเย็บผ้า: ใครเย็บไปกี่เมตร + รวมทั้งร้านกี่เมตร (user 7ธ.ค.69) ─────────────
// แถวสแกนของแผนกเย็บ (production_scans.stage = 'เย็บ') ไม่ได้เก็บเมตรไว้ → คิดตอนเปิดหน้า:
//   เมตรทั้งใบ = สูตรตัวคูณของร้าน (lib/fabricUsage.ts) จากรายการสินค้าตรงๆ (ยอดตัดใช้สูตรผ้าจริงแยกต่างหาก)
//   แล้วหารเท่ากันตามจำนวนช่างที่สแกนเย็บใบนั้น (แบบเดียวกับยอดตัด)

import NotifyBell from '@/components/NotifyBell'
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetchAll'
import { setPageCache, peekPageCache, useRestorePageCache } from '@/lib/pageCache'
import { fmtMeters, round2, cutMeters } from '@/lib/fabricUsage'
import { fetchByIds } from '@/lib/fetchByIds'
import StaffTabs from '@/components/StaffTabs'
import MeterTarget from '@/components/MeterTarget'
import { todayYmd, ymLocal, ymdLocal } from '@/lib/thaiDate'

type Scan = { id: number; order_number: string; tech_code: string | null; tech_name: string | null; scanned_at: string; is_helper: boolean }
// แถวที่โชว์: เมตรต่อคน (null = คิดไม่ได้) + เมตรทั้งใบ + จำนวนคนที่ช่วยกันเย็บ + ชนิดที่เย็บ
type SewRow = Scan & { meters: number | null; total: number; people: number; types: string; src: 'cut' | 'items' | 'none' }

const th: React.CSSProperties = { padding: '9px 12px', textAlign: 'left', fontSize: 11, fontWeight: 600, color: 'var(--ink-3)', whiteSpace: 'nowrap', borderBottom: '1px solid var(--border)' }
const td: React.CSSProperties = { padding: '9px 12px', fontSize: 13, color: 'var(--ink)', borderBottom: '1px solid var(--border)' }

function Tile({ label, value, sub, color }: { label: string; value: string; sub?: string; color: string }) {
  return (
    <div style={{ flex: '1 1 190px', minWidth: 190, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, boxShadow: 'var(--shadow)', padding: '16px 18px' }}>
      <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 500 }}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 800, color, lineHeight: 1.25, marginTop: 3 }}>{value}</div>
      {sub && <div style={{ fontSize: 11.5, color: 'var(--ink-4)', marginTop: 3 }}>{sub}</div>}
    </div>
  )
}

function Bar({ label, value, max, valueText, sub }: { label: string; value: number; max: number; valueText: string; sub?: string }) {
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '5px 0' }}>
      <div style={{ width: 110, fontSize: 12.5, color: 'var(--ink-2)', fontWeight: 500, flexShrink: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</div>
      <div style={{ flex: 1, height: 18, background: 'var(--bg)', borderRadius: 4, overflow: 'hidden' }}>
        <div style={{ width: `${pct}%`, height: '100%', background: '#0f766e', borderRadius: 4 }} />
      </div>
      <div style={{ width: 130, fontSize: 12.5, fontWeight: 700, color: 'var(--ink)', flexShrink: 0, textAlign: 'right' }}>
        {valueText}{sub && <span style={{ fontWeight: 400, color: 'var(--ink-4)', fontSize: 11 }}> · {sub}</span>}
      </div>
    </div>
  )
}

const thisMonth = () => todayYmd().slice(0, 7)
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('th-TH', { day: '2-digit', month: 'short' })

async function loadSewing(): Promise<{ rows: SewRow[]; error: string }> {
  const { data: scans, error } = await fetchAllRows<Scan>(() => supabase
    .from('production_scans')
    .select('id, order_number, tech_code, tech_name, scanned_at, is_helper')
    .eq('stage', 'เย็บ')
    .order('id', { ascending: false }))
  if (error) return { rows: [], error: error.message }
  const nos = [...new Set(scans.map(s => s.order_number).filter(Boolean))]

  // ยอดเย็บ = สูตรตัวคูณของร้าน (lib/fabricUsage.ts) คิดจากรายการในออเดอร์/ใบเคลมตรงๆ — ไม่อิงยอดตัด (user 7-8 ธ.ค. 69)
  const ordNos = nos.filter(n => !n.startsWith('claim:') && !n.startsWith('id:'))
  const claimIds = nos.filter(n => n.startsWith('claim:')).map(n => n.slice(6))
  // ใบที่ไม่มีเลขคำสั่งซื้อ (ใบ DR ลงเอง) สแกนเป็น id:<uuid> — เดิมไม่ได้ดึงมา ยอดเลยหาย (พบ 9 ธ.ค. 69)
  const entryIds = nos.filter(n => n.startsWith('id:')).map(n => n.slice(3))
  const [ord, cl, ent] = await Promise.all([
    fetchByIds<{ order_number: string; items: unknown }>(ordNos, c => supabase.from('order_entries').select('order_number, items').in('order_number', c)),
    fetchByIds<{ id: string; items: unknown }>(claimIds, c => supabase.from('claims').select('id, items').in('id', c)),
    fetchByIds<{ id: string; items: unknown }>(entryIds, c => supabase.from('order_entries').select('id, items').in('id', c)),
  ])
  const itemTotal = new Map<string, { m: number; types: string }>()
  const put = (no: string, items: unknown, isClaim: boolean) => {
    if (itemTotal.has(no)) return
    const c = cutMeters(items, { isClaim })
    if (c.total > 0) itemTotal.set(no, { m: c.total, types: c.lines.filter(l => l.meters > 0).map(l => l.type).join(', ') })
  }
  for (const o of ord.data) put(o.order_number, o.items, false)
  for (const c of cl.data) put(`claim:${c.id}`, c.items, true)
  for (const e of ent.data) put(`id:${e.id}`, e.items, false)

  // หารตามจำนวนช่างที่สแกนเย็บใบนั้น (นับคนไม่ซ้ำ)
  const people = new Map<string, Set<string>>()
  for (const s of scans) {
    const set = people.get(s.order_number) ?? new Set<string>()
    set.add(s.tech_code || s.tech_name || String(s.id)); people.set(s.order_number, set)
  }
  const rows: SewRow[] = scans.map(s => {
    const t = itemTotal.get(s.order_number)
    const n = people.get(s.order_number)?.size || 1
    return { ...s, total: t?.m ?? 0, people: n, meters: t ? round2(t.m / n) : null, types: t?.types ?? '',
      src: t ? 'items' : 'none' }
  })
  return { rows, error: ord.error?.message || cl.error?.message || ent.error?.message || '' }
}

export default function SewingPage() {
  const cached = peekPageCache<SewRow[]>('staff:sewing')
  const [rows, setRows] = useState<SewRow[]>(cached ?? [])
  const [loading, setLoading] = useState(!cached)
  useRestorePageCache<SewRow[]>(cached ? null : 'staff:sewing', c => { setRows(c); setLoading(false) })
  const [error, setError] = useState('')
  const [month, setMonth] = useState(thisMonth())

  useEffect(() => {
    ;(async () => {
      const r = await loadSewing()
      if (r.error && !r.rows.length) setError(r.error)
      else { setRows(r.rows); setPageCache('staff:sewing', r.rows); if (r.error) setError('โหลดเมตรบางใบไม่สำเร็จ: ' + r.error) }
      setLoading(false)
    })()
  }, [])

  const months = useMemo(() => {
    const s = new Set<string>()
    rows.forEach(r => r.scanned_at && s.add(ymLocal(r.scanned_at)))
    s.add(thisMonth())
    return [...s].sort().reverse()
  }, [rows])

  const view = useMemo(() => {
    const inRange = rows.filter(r => !month || (!!r.scanned_at && ymLocal(r.scanned_at) === month))
    const total = round2(inRange.reduce((s, r) => s + (r.meters ?? 0), 0))
    const today = todayYmd()
    const todayTotal = round2(rows.filter(r => !!r.scanned_at && ymdLocal(r.scanned_at) === today).reduce((s, r) => s + (r.meters ?? 0), 0))
    const orders = new Set(inRange.filter(r => (r.meters ?? 0) > 0).map(r => r.order_number)).size
    const byTech = new Map<string, { name: string; meters: number; orders: Set<string> }>()
    for (const r of inRange) {
      const key = r.tech_code || r.tech_name || '—'
      let e = byTech.get(key)
      if (!e) { e = { name: r.tech_name || key, meters: 0, orders: new Set() }; byTech.set(key, e) }
      if (r.meters != null) e.meters = round2(e.meters + r.meters)
      e.orders.add(r.order_number)
    }
    const techs = [...byTech.values()].sort((a, b) => b.meters - a.meters)
    const noMeters = inRange.filter(r => r.meters == null)
    return { inRange, total, todayTotal, orders, techs, noMeters }
  }, [rows, month])

  const maxMeters = Math.max(...view.techs.map(t => t.meters), 1)

  return (
    <div>
      <div style={{ float: 'right', marginLeft: 12 }}><NotifyBell /></div>
      <h1 style={{ fontSize: 28, fontWeight: 700, color: 'var(--ink)', marginBottom: 4, letterSpacing: '-0.5px' }}>ยอดเย็บผ้า</h1>
      <p style={{ color: 'var(--ink-3)', marginBottom: 16, fontSize: 14 }}>
        นับจากการสแกนของแผนกเย็บ — เมตรใช้ตัวเลขเดียวกับที่แผนกตัดของใบนั้น ช่วยกันเย็บหารเท่ากันตามจำนวนคน
      </p>

      <StaffTabs />

      <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' }}>
        <select value={month} onChange={e => setMonth(e.target.value)}
          style={{ padding: '9px 13px', border: '1px solid var(--border-2)', borderRadius: 9, fontSize: 14, background: 'var(--surface)', color: 'var(--ink)', outline: 'none' }}>
          <option value="">ทุกเดือน</option>
          {months.map(m => <option key={m} value={m}>{new Date(m + '-01').toLocaleDateString('th-TH', { month: 'long', year: 'numeric' })}</option>)}
        </select>
        {loading && <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>กำลังโหลด…</span>}
      </div>

      {error && <div style={{ color: 'var(--red)', background: 'var(--red-bg)', border: '1px solid var(--red)', borderRadius: 8, padding: '12px 16px', marginBottom: 16 }}>{error}</div>}

      <MeterTarget kind="sew" verb="เย็บ" month={month} monthTotal={view.total} today={view.todayTotal} isThisMonth={month === thisMonth()} />

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 18 }}>
        <Tile label="เย็บไปทั้งหมด" value={fmtMeters(view.total)} sub={month ? 'เฉพาะเดือนที่เลือก' : 'ทุกเดือนรวมกัน'} color="#0f766e" />
        <Tile label="จำนวนออเดอร์ที่เย็บ" value={String(view.orders)} sub={`${view.inRange.length} ครั้งที่สแกน`} color="var(--ink)" />
        <Tile label="ช่างที่เย็บเดือนนี้" value={String(view.techs.filter(t => t.meters > 0).length)} sub="คน" color="var(--blue)" />
        <Tile label="เฉลี่ยต่อออเดอร์" value={view.orders ? fmtMeters(view.total / view.orders) : '—'} color="var(--ink)" />
      </div>

      <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, boxShadow: 'var(--shadow)', padding: '18px 20px', marginBottom: 18 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--ink)', marginBottom: 12 }}>ใครเย็บไปกี่เมตร</div>
        {view.techs.length === 0 && <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>ยังไม่มีการสแกนของแผนกเย็บในเดือนนี้</div>}
        {view.techs.map(t => (
          <Bar key={t.name} label={t.name} value={t.meters} max={maxMeters}
            valueText={fmtMeters(t.meters)} sub={`${t.orders.size} ออเดอร์`} />
        ))}
      </div>

      {view.noMeters.length > 0 && (
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, boxShadow: 'var(--shadow)', padding: '14px 18px', marginBottom: 18, fontSize: 13, color: 'var(--ink-2)' }}>
          มีการสแกนขั้นเย็บ <b>{view.noMeters.length}</b> ครั้งที่คิดเมตรไม่ได้ — ใบนั้นไม่มีเมตรจากแผนกตัดและไม่มีรายการสินค้า (หรือเป็นงานเคลม)
        </div>
      )}

      <div className="dn-list-card" style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, boxShadow: 'var(--shadow)', overflow: 'auto' }}>
        <table className="dn-list" style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
          <thead>
            <tr>
              <th style={th}>วันที่</th>
              <th style={th}>ออเดอร์</th>
              <th style={th}>ช่าง</th>
              <th style={{ ...th, textAlign: 'right' }}>เมตร</th>
              <th style={th}>รายการที่เย็บ</th>
            </tr>
          </thead>
          <tbody>
            {view.inRange.slice(0, 200).map(r => (
              <tr key={r.id}>
                <td style={{ ...td, whiteSpace: 'nowrap', color: 'var(--ink-3)' }}>{fmtDate(r.scanned_at)}</td>
                <td style={{ ...td, whiteSpace: 'nowrap' }}>{r.order_number.startsWith('claim:') ? 'งานเคลม' : r.order_number.startsWith('id:') ? 'ใบไม่มีเลขออเดอร์' : r.order_number}</td>
                <td style={{ ...td, whiteSpace: 'nowrap' }}>{r.tech_name || '—'}{r.is_helper && <span style={{ color: 'var(--ink-4)', fontSize: 11 }}> (ช่วย)</span>}</td>
                <td style={{ ...td, textAlign: 'right', fontWeight: 700, color: r.meters == null ? 'var(--ink-4)' : '#0f766e', whiteSpace: 'nowrap' }}>
                  {r.meters == null ? '—' : fmtMeters(r.meters)}
                  {r.people > 1 && r.meters != null && (
                    <div style={{ fontSize: 10.5, fontWeight: 400, color: 'var(--ink-4)' }}>{fmtMeters(r.total)} ÷ {r.people} คน</div>
                  )}
                </td>
                <td style={{ ...td, fontSize: 11.5, color: 'var(--ink-3)' }}>
                  {r.types || '—'}
                </td>
              </tr>
            ))}
            {view.inRange.length === 0 && !loading && (
              <tr><td colSpan={5} style={{ ...td, textAlign: 'center', color: 'var(--ink-3)', padding: 32 }}>ยังไม่มีข้อมูล</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {view.inRange.length > 200 && (
        <div style={{ fontSize: 12, color: 'var(--ink-4)', marginTop: 8 }}>โชว์ 200 แถวล่าสุดจาก {view.inRange.length} แถว</div>
      )}
    </div>
  )
}
