'use client'

// เป้ายอดเมตรรายเดือน (+ รายวันถ้ามี) ของหน้า ยอดตัดผ้า / ยอดเย็บผ้า — user สั่ง 8 ธ.ค. 69
// เป้าเดือนกดแก้ได้ เก็บใน staff_targets (sql/staff_targets.sql) แยกต่อเดือน
//   เดือนที่ยังไม่ได้ตั้ง = ใช้เป้าของเดือนล่าสุดก่อนหน้า · ไม่มีเลย = DEFAULT_MONTH
//   ยังไม่ได้รัน SQL = เก็บในเครื่องนี้ (localStorage) ไปก่อน

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { fmtMeters } from '@/lib/fabricUsage'

const DEFAULT_MONTH = 6500
type Row = { month: string; meters: number }
const lsKey = (kind: string) => `staff_targets:${kind}`
const readLs = (kind: string): Row[] => { try { return JSON.parse(localStorage.getItem(lsKey(kind)) || '[]') } catch { return [] } }

function pick(rows: Row[], month: string) {
  const prior = rows.filter(r => r.month <= month).sort((a, b) => b.month.localeCompare(a.month))
  return prior[0]?.meters ?? DEFAULT_MONTH
}

function Card({ title, done, target, sub, children }: { title: string; done: number; target: number | null; sub?: string; children?: React.ReactNode }) {
  const pct = target ? Math.round((done / target) * 100) : null
  const hit = pct != null && pct >= 100
  return (
    <div style={{ flex: '1 1 280px', minWidth: 260, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, boxShadow: 'var(--shadow)', padding: '16px 18px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--ink-3)', fontWeight: 500 }}>
        <span style={{ flex: 1 }}>{title}</span>{children}
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginTop: 3 }}>
        <span style={{ fontSize: 24, fontWeight: 800, color: hit ? '#0f766e' : 'var(--ink)', lineHeight: 1.25 }}>{fmtMeters(done)}</span>
        {target != null && <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>/ {fmtMeters(target)}</span>}
        {pct != null && <span style={{ marginLeft: 'auto', fontSize: 13, fontWeight: 700, color: hit ? '#0f766e' : 'var(--ink-2)' }}>{pct}%</span>}
      </div>
      {target != null && (
        <div style={{ height: 8, background: 'var(--bg)', borderRadius: 4, overflow: 'hidden', marginTop: 8 }}>
          <div style={{ width: `${Math.min(100, pct ?? 0)}%`, height: '100%', background: hit ? '#0f766e' : '#C79A4B', borderRadius: 4 }} />
        </div>
      )}
      {sub && <div style={{ fontSize: 11.5, color: 'var(--ink-4)', marginTop: 6 }}>{sub}</div>}
    </div>
  )
}

export default function MeterTarget({ kind, verb, month, monthTotal, today, isThisMonth, daily }: {
  kind: 'cut' | 'sew'
  verb: string              // 'ตัด' | 'เย็บ'
  month: string             // 'YYYY-MM' ('' = ทุกเดือน → ไม่โชว์เป้าเดือน)
  monthTotal: number
  today: number
  isThisMonth: boolean
  daily?: number            // เป้ารายวัน (ไม่ส่ง = ไม่มีเป้าวัน โชว์แค่ยอดวันนี้)
}) {
  const [rows, setRows] = useState<Row[]>([])
  const [local, setLocal] = useState(false)
  const [edit, setEdit] = useState<string | null>(null)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    supabase.from('staff_targets').select('month, meters').eq('kind', kind).then(({ data, error }) => {
      if (error) { setLocal(true); setRows(readLs(kind)) }
      else setRows((data ?? []).map(r => ({ month: r.month, meters: Number(r.meters) })))
    })
  }, [kind])

  const target = month ? pick(rows, month) : null

  const save = async () => {
    const v = Math.round(Number(String(edit ?? '').replace(/,/g, '')))
    if (!month || !(v > 0)) { setMsg('ใส่ตัวเลขมากกว่า 0'); return }
    const next = [...rows.filter(r => r.month !== month), { month, meters: v }]
    if (local) localStorage.setItem(lsKey(kind), JSON.stringify(next))
    else {
      const { error } = await supabase.from('staff_targets').upsert({ kind, month, meters: v, updated_at: new Date().toISOString() })
      if (error) { setMsg('บันทึกไม่สำเร็จ: ' + error.message); return }
    }
    setRows(next); setEdit(null); setMsg('')
  }

  if (!month) return null
  const monthName = new Date(month + '-01').toLocaleDateString('th-TH', { month: 'long', year: 'numeric' })
  const btn: React.CSSProperties = { border: '1px solid var(--border-2)', background: 'var(--surface)', color: 'var(--ink-2)', borderRadius: 7, fontSize: 12, padding: '3px 9px', cursor: 'pointer' }

  return (
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 18 }}>
      <Card title={`เป้า${verb}เดือน${monthName}`} done={monthTotal} target={target}
        sub={target != null ? (monthTotal >= target ? 'ถึงเป้าแล้ว' : `ขาดอีก ${fmtMeters(target - monthTotal)}`) + (local ? ' · เป้าเก็บในเครื่องนี้ (ยังไม่ได้รัน sql/staff_targets.sql)' : '') : undefined}>
        {edit == null
          ? <button style={btn} onClick={() => { setEdit(String(target ?? DEFAULT_MONTH)); setMsg('') }}>แก้เป้า</button>
          : <>
              <input autoFocus value={edit} onChange={e => setEdit(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEdit(null) }}
                inputMode="numeric" style={{ width: 80, padding: '3px 7px', border: '1px solid var(--border-2)', borderRadius: 7, fontSize: 13, background: 'var(--surface)', color: 'var(--ink)' }} />
              <span>ม.</span>
              <button style={{ ...btn, background: '#0f766e', color: '#fff', borderColor: '#0f766e' }} onClick={save}>บันทึก</button>
              <button style={btn} onClick={() => setEdit(null)}>ยกเลิก</button>
            </>}
      </Card>
      {isThisMonth && (
        <Card title={`วันนี้${verb}ไป${daily ? ` · เป้าวันละ ${fmtMeters(daily)}` : ''}`} done={today} target={daily ?? null}
          sub={daily ? (today >= daily ? 'ถึงเป้าวันนี้แล้ว' : `ขาดอีก ${fmtMeters(daily - today)}`) : undefined} />
      )}
      {msg && <div style={{ width: '100%', fontSize: 12.5, color: 'var(--red)' }}>{msg}</div>}
    </div>
  )
}
