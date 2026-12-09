'use client'

// สแกน QR ของนัดหมาย AP (/scan?ap=<id>) — ช่างกดผลงานหน้างาน
//   งานวัดหน้างาน → "วัดเสร็จ"   ·   งานติดตั้ง → "ติดตั้งสำเร็จ" / "ไม่สำเร็จ" (เลือก รอแก้ / เสร็จ50%)
// กติกาเปลี่ยนสถานะ: lib/appointmentMeta.ts (scanPatch) · QR ของออเดอร์ IN สแกนได้แค่ขั้นผลิต (ตัด/เย็บ/งานเสร็จ)
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { stampActor } from '@/lib/adminActor'
import { readStaffSession } from '@/lib/staffSession'
import { formatSerial } from '@/lib/serialNo'
import { type Appointment, type ApScanAction, scanActions, scanPatch } from '@/lib/appointmentMeta'

const wrap: React.CSSProperties = { minHeight: '100dvh', background: '#0b1220', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24, fontFamily: 'Sarabun, -apple-system, "Segoe UI", sans-serif', textAlign: 'center' }
const card: React.CSSProperties = { background: '#fff', color: '#1a1a1a', borderRadius: 18, padding: 24, width: '100%', maxWidth: 440, boxShadow: '0 10px 40px rgba(0,0,0,0.4)' }
const btn = (bg: string): React.CSSProperties => ({ width: '100%', border: 'none', borderRadius: 14, padding: '15px 0', fontSize: 17, fontWeight: 800, color: '#fff', background: bg, cursor: 'pointer', marginTop: 10 })
const LABEL: Record<ApScanAction, string> = { measure_done: 'วัดหน้างานสำเร็จ', measure_fix: 'วัดไม่สำเร็จ · รอแก้', measure_half: 'วัดไม่สำเร็จ · เสร็จ50%', install_ok: 'ติดตั้งสำเร็จ', install_fix: 'ไม่สำเร็จ · รอแก้', install_half: 'ไม่สำเร็จ · เสร็จ50%' }

export default function ApScan({ id }: { id: string }) {
  const [ap, setAp] = useState<Appointment | null>(null)
  const [err, setErr] = useState('')
  const [failPick, setFailPick] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<ApScanAction | null>(null)

  useEffect(() => {
    supabase.from('appointments').select('*').eq('id', id).maybeSingle().then(({ data, error }) => {
      if (error) setErr(error.message)
      else if (!data) setErr('ไม่พบนัดหมายนี้ (อาจถูกลบไปแล้ว)')
      else setAp(data as Appointment)
    })
  }, [id])

  const run = async (action: ApScanAction) => {
    if (!ap || busy) return
    setBusy(true)
    const s = readStaffSession()
    const patch = stampActor(scanPatch(ap, action, s?.nickname || s?.code || null))
    // ‼️ กันสแกนซ้อน: อัปเดตเฉพาะเมื่องาน/สถานะยังเหมือนตอนเปิดหน้า
    const { data, error } = await supabase.from('appointments').update(patch)
      .eq('id', ap.id).eq('work_type', ap.work_type).eq('status', ap.status).eq('box', ap.box).select('id')
    setBusy(false)
    if (error) { setErr(error.message); return }
    if (!data?.length) { setErr('นัดหมายนี้ถูกเปลี่ยนไปแล้ว (มีคนสแกน/แก้ก่อนหน้า) — โหลดใหม่แล้วลองอีกครั้ง'); return }
    try { navigator.vibrate?.(150) } catch {}
    setDone(action)
  }

  const head = ap && (
    <>
      <div style={{ fontSize: 13, color: '#8A6142', fontWeight: 700 }}>{formatSerial('appointment', Number((ap.serial_no ?? '').replace(/\D/g, '')) || 0)}</div>
      <h1 style={{ fontSize: 21, fontWeight: 800, margin: '4px 0' }}>{ap.customer_name || '-'}</h1>
      <div style={{ fontSize: 13, color: '#666' }}>
        {[ap.work_type, ap.status !== 'รอดำเนินการ' ? ap.status : '', ap.technician, ap.province].filter(Boolean).join(' · ')}
      </div>
      {ap.appointment_datetime && <div style={{ fontSize: 13, color: '#666', marginTop: 2 }}>นัด {new Date(ap.appointment_datetime).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })}</div>}
    </>
  )

  return (
    <div style={wrap}>
      <div style={card}>
        {err ? (
          <><div style={{ fontSize: 48 }}>⚠️</div><p style={{ color: '#C0563F', fontWeight: 700 }}>{err}</p></>
        ) : !ap ? (
          <div style={{ color: '#888' }}>กำลังโหลด…</div>
        ) : done ? (
          <>
            <div style={{ fontSize: 52 }}>{done === 'install_ok' || done === 'measure_done' ? '✅' : '🛠️'}</div>
            {head}
            <p style={{ fontSize: 17, fontWeight: 800, marginTop: 14 }}>บันทึกแล้ว: {LABEL[done]}</p>
            {done !== 'install_ok' && <p style={{ fontSize: 13, color: '#666' }}>งานกลับเป็น "รอนัดหมาย" — แอดมินจะนัดวันใหม่</p>}
          </>
        ) : (
          <>
            {head}
            {(() => {
              const acts = scanActions(ap)
              if (!acts.length) return (
                <p style={{ marginTop: 16, fontSize: 14, color: '#C0563F', fontWeight: 700 }}>
                  {ap.box === 'done' ? 'งานนี้ติดตั้งเสร็จแล้ว' : ap.box === 'cancelled' ? 'นัดหมายนี้ถูกยกเลิกแล้ว' : 'ยังไม่ได้นัดงาน (รอนัดหมาย) — ให้แอดมินตั้งงานและวันนัดก่อน'}
                </p>
              )
              // วัดหน้างาน / ติดตั้ง ใช้ปุ่มชุดเดียวกัน: สำเร็จ · ไม่สำเร็จ → รอแก้ / เสร็จ50%
              const m = acts[0] === 'measure_done'
              const word = m ? 'วัดหน้างาน' : 'ติดตั้ง'
              return !failPick ? (
                <>
                  <button style={btn('#2F7D5B')} disabled={busy} onClick={() => run(m ? 'measure_done' : 'install_ok')}>{busy ? 'กำลังบันทึก…' : `${word}สำเร็จ`}</button>
                  <button style={btn('#C0563F')} disabled={busy} onClick={() => setFailPick(true)}>{word}ไม่สำเร็จ</button>
                </>
              ) : (
                <>
                  <p style={{ marginTop: 14, fontWeight: 700 }}>ไม่สำเร็จเพราะ…</p>
                  <button style={btn('#C0563F')} disabled={busy} onClick={() => run(m ? 'measure_fix' : 'install_fix')}>รอแก้</button>
                  <button style={btn('#9A7BA0')} disabled={busy} onClick={() => run(m ? 'measure_half' : 'install_half')}>เสร็จ50%</button>
                  <button style={{ ...btn('#999'), background: 'transparent', color: '#666', fontWeight: 600 }} onClick={() => setFailPick(false)}>ย้อนกลับ</button>
                </>
              )
            })()}
          </>
        )}
      </div>
      <a href="/scan" style={{ marginTop: 18, color: '#9fb3d1', fontSize: 14 }}>← สแกนใบอื่น</a>
    </div>
  )
}
