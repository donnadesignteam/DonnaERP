// บอทดึง FlowAccount — background.js เรียกทุก 1 นาที
//   ถาม donnaweb /api/flow-sync ว่ามีคำขอไหม → เปิด/ใช้แท็บ FlowAccount ที่ปักหมุด → ยิง API ด้วย header ที่ flow-hook.js จำไว้ → ส่งผลกลับ
//   qt      : ใบเสนอราคา → ข้อความ (ชื่อ/รายการ/ยอด) ให้หน้าเว็บแปลงเป็นรายการ
//   receipt : เลขใบเสร็จ → เจอในเอกสารรับเงิน = ชำระแล้ว
// ‼️ ต้องล็อกอิน FlowAccount ในเครื่องร้านไว้ · แค่อ่าน ไม่สร้าง/แก้เอกสาร
const FLOW_HOME = 'https://advance.flowaccount.com/N320455/business/quotations'

async function flowTab() {
  const { flowTabId } = await chrome.storage.local.get('flowTabId')
  if (flowTabId) { try { const t = await chrome.tabs.get(flowTabId); if (/flowaccount\.com/.test(t.url || '')) return t } catch (_) {} }
  const t = await chrome.tabs.create({ url: FLOW_HOME, active: false, pinned: true })
  await chrome.storage.local.set({ flowTabId: t.id })
  await waitLoaded(t.id)
  await sleep(8000)   // ให้หน้าเว็บยิง API เองก่อน flow-hook จะได้จำ header
  return t
}

// รันในหน้า FlowAccount (MAIN world) — ใช้ header ที่หน้าเว็บใช้อยู่
async function flowFetchInPage(kind, docNo) {
  const st = window.__donnaFlow
  if (!st || !Object.keys(st.hdr).length) return { ok: false, retry: true, error: 'ยังไม่ได้ header จากหน้า FlowAccount (หลุดล็อกอิน?)' }
  const base = 'https://api-core-canary.flowaccount.com/api/th/'
  const get = async (path) => {
    const r = await fetch(base + path, { headers: st.hdr, credentials: 'include' })
    if (r.status === 401 || r.status === 403) throw new Error('FlowAccount หลุดล็อกอิน')
    if (!r.ok) throw new Error('FlowAccount ตอบ ' + r.status + ' (' + path.split('?')[0] + ')')
    return r.json()
  }
  const listOf = (j) => { const d = j && (j.data || j); return (d && (d.list || d.items || d.data)) || (Array.isArray(d) ? d : []) }
  const idOf = (x) => x.recordId ?? x.id ?? x.documentId
  const search = async (path) => {
    const tpl = path === 'quotations' && st.listUrl ? new URL(st.listUrl) : null
    const u = tpl ? tpl.pathname.replace(/^\/api\/th\//, '') + '?' + (() => { tpl.searchParams.set('searchString', docNo); tpl.searchParams.set('currentPage', '1'); return tpl.searchParams.toString() })()
      : `${path}?searchString=${encodeURIComponent(docNo)}&currentPage=1&pageSize=20`
    return listOf(await get(u)).find(x => String(x.documentSerial || '').toUpperCase() === docNo)
  }
  try {
    if (kind === 'qt') {
      const hit = await search('quotations')
      if (!hit) return { ok: false, error: 'ไม่พบ ' + docNo + ' ใน FlowAccount' }
      const d = listOf(await get('quotations/' + idOf(hit)))[0] || hit
      const items = (d.productItems || d.items || []).map((i, n) => `${n + 1}. ${[i.name, i.description].filter(Boolean).join(' ')} จำนวน ${i.quantity ?? ''} ${i.unitName ?? ''} ราคา/หน่วย ${i.pricePerUnit ?? ''} รวม ${i.total ?? ''}`)
      const text = [`ใบเสนอราคา ${d.documentSerial || docNo}`, d.name ? `ชื่องาน: ${d.name}` : '', d.contactName ? `ลูกค้า: ${d.contactName}` : '',
        d.publishedOn ? `วันที่: ${String(d.publishedOn).slice(0, 10)}` : '', 'รายการ:', ...items,
        `ยอดรวมทั้งสิ้น ${d.grandTotal ?? d.total ?? ''} บาท`, d.remarks ? `หมายเหตุ: ${d.remarks}` : ''].filter(Boolean).join('\n')
      return { ok: true, text }
    }
    // ใบเสร็จ: ลองเอกสารรับเงินทุกชนิดที่ร้านอาจใช้
    for (const path of ['receipts', 'cash-invoices', 'tax-invoices']) {
      try { const hit = await search(path); if (hit) return { ok: true, paid: true, text: path + ' ' + (hit.documentSerial || '') } } catch (e) { if (/หลุดล็อกอิน/.test(String(e.message))) throw e }
    }
    return { ok: true, paid: false }
  } catch (e) { return { ok: false, error: String(e && e.message || e) } }
}

let flowBusy = false
async function runFlow() {
  if (flowBusy) return
  const c = await cfg()
  if (!c.flow || !c.key) return
  flowBusy = true
  try {
    const srv = c.server.replace(/\/$/, '')
    const res = await fetch(srv + '/api/flow-sync', { headers: { 'x-sync-key': c.key } })
    const j = await res.json().catch(() => ({}))
    const reqs = j.requests || []
    if (!reqs.length) return
    const tab = await flowTab()
    for (const r of reqs) {
      let out = null
      for (let i = 0; i < 2; i++) {   // ยังไม่ได้ header → รีโหลดหน้าแล้วลองอีกรอบ
        const [ret] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: flowFetchInPage, args: [r.kind, String(r.doc_no).trim().toUpperCase()] }).catch(e => [{ result: { ok: false, error: String(e && e.message || e) } }])
        out = ret && ret.result
        if (!(out && out.retry)) break
        await chrome.tabs.reload(tab.id); await waitLoaded(tab.id); await sleep(8000)
      }
      if (out && /หลุดล็อกอิน/.test(out.error || '')) notify('flow-login', 'FlowAccount หลุดล็อกอิน', 'เปิดแท็บ FlowAccount ที่ปักหมุดไว้แล้วล็อกอินให้หน่อย (บอทดึงใบเสนอราคา/เช็กใบเสร็จไม่ได้)')
      await fetch(srv + '/api/flow-sync', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-sync-key': c.key },
        body: JSON.stringify({ id: r.id, ...(out || { ok: false, error: 'ไม่มีผลจากหน้า FlowAccount' }) }) }).catch(() => {})
    }
  } catch (_) { /* รอบหน้าลองใหม่ */ } finally { flowBusy = false }
}
chrome.alarms.create('flow', { periodInMinutes: 1, delayInMinutes: 1 })
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'flow') runFlow() })
