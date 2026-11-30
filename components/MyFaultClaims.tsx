'use client'

import { Fragment, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { compressImage, uploadPackingFile } from '@/lib/packingPhotos'
import { fetchMyFaultClaims, claimCost, claimShare, faultShareCount, CLAIM_PENDING, CLAIM_REVIEW_COLOR, type ClaimFault } from '@/lib/claimFault'

// งานที่ทำผิด (เคสเคลมที่ช่อง "ผิดโดย" เป็นชื่อคนนี้) บนคอม — หน้า /staff/[code]
// canAppeal = เจ้าของบัญชีเปิดดูหน้าของตัวเอง → กดยื่นอุทธรณ์ได้ (ตรรกะเดียวกับแอปมือถือ MobileMe)

const th: React.CSSProperties = { padding: '9px 12px', textAlign: 'left', fontSize: 11, fontWeight: 600, color: 'var(--ink-3)', whiteSpace: 'nowrap', borderBottom: '1px solid var(--border)' }
const td: React.CSSProperties = { padding: '9px 12px', fontSize: 13, color: 'var(--ink)', borderBottom: '1px solid var(--border)', verticalAlign: 'top' }
const baht = (v: number) => (v ? '฿' + Math.round(v).toLocaleString('th-TH') : '—')
const fmtDate = (d: string | null) => d ? new Date(d).toLocaleDateString('th-TH', { day: '2-digit', month: 'short', year: '2-digit' }) : '—'

export default function MyFaultClaims({ names, by, canAppeal }: { names: string[]; by: string; canAppeal: boolean }) {
  const [claims, setClaims] = useState<ClaimFault[] | null>(null)
  const [appeal, setAppeal] = useState<{ id: string; text: string; photos: string[] } | null>(null)
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')
  const key = names.join('|')

  useEffect(() => {
    let alive = true
    fetchMyFaultClaims(key ? key.split('|') : []).then(c => { if (alive) setClaims(c) })
    return () => { alive = false }
  }, [key])

  const addPhotos = async (files: FileList | null) => {
    if (!files?.length || !appeal) return
    setUploading(true); setErr('')
    const urls: string[] = []
    try {
      for (const file of Array.from(files)) {
        const small = await compressImage(file)
        urls.push(await uploadPackingFile(small, `claims/appeal/${appeal.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`))
      }
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    if (urls.length) setAppeal(a => a ? { ...a, photos: [...a.photos, ...urls] } : null)
    setUploading(false)
  }

  const send = async () => {
    if (!appeal) return
    const text = appeal.text.trim()
    if (!text) { setErr('พิมพ์เหตุผลก่อนส่ง'); return }
    setSaving(true); setErr('')
    const at = new Date().toISOString()
    const base = { fault_appeal: text, fault_appeal_at: at, fault_appeal_by: by }
    let { error } = await supabase.from('claims').update({ ...base, fault_appeal_photos: appeal.photos }).eq('id', appeal.id)
    let photoWarn = false
    if (error && /fault_appeal_photos/.test(error.message)) {
      photoWarn = true
      ;({ error } = await supabase.from('claims').update(base).eq('id', appeal.id))
    }
    setSaving(false)
    if (error) { setErr(/fault_appeal/.test(error.message) ? 'ยังไม่ได้รัน sql/add_claim_fault_appeal.sql — บอกแอดมินให้รันก่อน' : `ส่งไม่สำเร็จ: ${error.message}`); return }
    const id = appeal.id, photos = appeal.photos
    setClaims(prev => (prev ?? []).map(c => c.id === id ? { ...c, fault_appeal: text, fault_appeal_at: at, fault_appeal_photos: photoWarn ? c.fault_appeal_photos : photos } : c))
    setAppeal(null)
    if (photoWarn && photos.length) alert('ส่งข้อความอุทธรณ์แล้ว แต่รูปยังไม่ถูกบันทึก — บอกแอดมินให้รัน sql/add_claim_appeal_photos.sql ก่อน')
  }

  if (!claims || !claims.length) return null
  const total = claims.reduce((s, c) => s + claimShare(c), 0)
  const pending = claims.filter(c => !c.fault_review || c.fault_review === CLAIM_PENDING).length
  const btn: React.CSSProperties = { padding: '6px 14px', borderRadius: 999, border: '1px solid var(--blue)', background: 'transparent', color: 'var(--blue)', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }

  return (
    <>
      <h2 style={{ fontSize: 17, fontWeight: 700, color: 'var(--ink)', marginBottom: 12 }}>
        งานที่ทำผิด · {claims.length} เคส{total ? ` · ${baht(total)}` : ''}{pending ? ` · รอตรวจสอบ ${pending}` : ''}
      </h2>
      <div className="dn-list-card" style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, overflow: 'auto', boxShadow: 'var(--shadow)', marginBottom: 26 }}>
        <table className="dn-list" style={{ width: '100%', borderCollapse: 'collapse', minWidth: 760 }}>
          <thead><tr>
            <th style={th}>วันที่แจ้ง</th><th style={th}>ออเดอร์เดิม</th><th style={th}>ลูกค้า</th><th style={th}>ประเภท / สาเหตุ</th>
            <th style={th}>มูลค่า</th><th style={th}>ผลตรวจสอบ</th><th style={th}>อุทธรณ์</th>
          </tr></thead>
          <tbody>
            {claims.map(c => {
              const cur = c.fault_review || CLAIM_PENDING
              const editing = appeal?.id === c.id
              return (
                <Fragment key={c.id}>
                  <tr>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>{fmtDate(c.claim_date)}</td>
                    <td style={{ ...td, whiteSpace: 'nowrap', fontWeight: 600 }}>{c.original_order_number || '—'}</td>
                    <td style={td}>{c.customer_username || '—'}</td>
                    <td style={td}>
                      <div>{c.claim_type || '—'}</div>
                      {c.fault && <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{c.fault}</div>}
                    </td>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>
                      {baht(claimShare(c))}
                      {faultShareCount(c.fault_by) > 1 && claimCost(c) > 0 && <div style={{ fontSize: 11, color: 'var(--ink-3)' }}>ผิดร่วม {faultShareCount(c.fault_by)} คน</div>}
                    </td>
                    <td style={{ ...td, whiteSpace: 'nowrap', fontWeight: 700, color: CLAIM_REVIEW_COLOR[cur] ?? 'var(--ink-3)' }}>{cur}</td>
                    <td style={{ ...td, minWidth: 180 }}>
                      {c.fault_appeal && (
                        <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginBottom: 6 }}>
                          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--blue)' }}>ยื่นแล้ว{c.fault_appeal_at ? ` · ${fmtDate(c.fault_appeal_at)}` : ''}</div>
                          {c.fault_appeal}
                          {!!c.fault_appeal_photos?.length && (
                            <div style={{ display: 'flex', gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
                              {c.fault_appeal_photos.map(u => <a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} alt="" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 6 }} /></a>)}
                            </div>
                          )}
                        </div>
                      )}
                      {canAppeal && !editing && (
                        <button style={btn} onClick={() => { setErr(''); setAppeal({ id: c.id, text: c.fault_appeal ?? '', photos: c.fault_appeal_photos ?? [] }) }}>
                          {c.fault_appeal ? 'แก้อุทธรณ์' : 'ยื่นอุทธรณ์'}
                        </button>
                      )}
                      {!canAppeal && !c.fault_appeal && <span style={{ color: 'var(--ink-4)' }}>—</span>}
                    </td>
                  </tr>
                  {editing && appeal && (
                    <tr>
                      <td colSpan={7} style={{ ...td, background: 'var(--cream-2)' }}>
                        <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--blue)', marginBottom: 6 }}>ยื่นอุทธรณ์ · {c.original_order_number || c.customer_username || ''}</div>
                        <textarea autoFocus value={appeal.text} onChange={e => setAppeal({ ...appeal, text: e.target.value })} rows={3}
                          placeholder="เหตุผลที่คิดว่าไม่ใช่ความผิดของเรา ให้ผู้จัดการตรวจซ้ำ"
                          style={{ width: '100%', boxSizing: 'border-box', padding: 10, borderRadius: 10, border: '1px solid var(--border-2)', fontFamily: 'inherit', fontSize: 13.5, resize: 'vertical' }} />
                        {!!appeal.photos.length && (
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                            {appeal.photos.map(u => (
                              <div key={u} style={{ position: 'relative' }}>
                                <img src={u} alt="" style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 8 }} />
                                <button onClick={() => setAppeal({ ...appeal, photos: appeal.photos.filter(x => x !== u) })} title="ลบรูป"
                                  style={{ position: 'absolute', top: -6, right: -6, width: 20, height: 20, borderRadius: '50%', border: 'none', background: 'var(--red)', color: '#fff', cursor: 'pointer', fontSize: 12, lineHeight: '20px', padding: 0 }}>×</button>
                              </div>
                            ))}
                          </div>
                        )}
                        {err && <div style={{ color: 'var(--red)', fontSize: 12.5, marginTop: 6 }}>{err}</div>}
                        <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center' }}>
                          <label style={{ ...btn, borderColor: 'var(--border-2)', color: 'var(--ink-2)', opacity: uploading ? 0.6 : 1 }}>
                            {uploading ? 'กำลังอัปรูป…' : 'แนบรูป'}
                            <input type="file" accept="image/*" multiple hidden disabled={uploading} onChange={e => { addPhotos(e.target.files); e.target.value = '' }} />
                          </label>
                          <span style={{ flex: 1 }} />
                          <button style={{ ...btn, borderColor: 'var(--border-2)', color: 'var(--ink-3)' }} onClick={() => setAppeal(null)}>ยกเลิก</button>
                          <button style={{ ...btn, background: 'var(--blue)', color: '#fff', opacity: saving || uploading ? 0.6 : 1 }} disabled={saving || uploading} onClick={send}>
                            {saving ? 'กำลังส่ง…' : 'ส่งอุทธรณ์'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}
