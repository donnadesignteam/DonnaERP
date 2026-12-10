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
  await flowEnsureLogin(t.id)
  return t
}

// ── กันหลุดล็อกอิน ──
// ทุก 20 นาทีรีโหลดแท็บ FlowAccount ที่ปักหมุด (ระบบเห็นว่ายังใช้งาน → ต่ออายุ session)
// ถ้าเจอหน้าล็อกอิน → กรอกอีเมล/รหัสจากหน้าตั้งค่าแล้วกดเข้าสู่ระบบ (เว้น 2 นาทีต่อครั้ง) · ไม่ผ่าน = เด้งเตือนให้คนล็อกอินเอง
const isFlowLogin = (u) => !/advance\.flowaccount\.com\/[^/]+\/business/.test(u || '') || /login|signin|auth/i.test(u || '')
function flowFillLogin(user, pass) {   // รันในหน้าล็อกอิน
  const vis = (e) => !!(e && e.offsetParent)
  const pw = [...document.querySelectorAll('input[type=password]')].find(vis)
  const id = [...document.querySelectorAll('input[type=email], input[name*=mail i], input[autocomplete=username], input[type=text]')].find(vis)
  if (!pw || !id) return 'no-form'
  const set = (el, v) => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; el.focus(); s.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })) }
  set(id, user); set(pw, pass)
  setTimeout(() => {
    const bs = [...document.querySelectorAll('button, input[type=submit]')].filter(b => vis(b) && !b.disabled && !/google|facebook|line|apple|otp|สมัคร|sign ?up/i.test(b.textContent || b.value || ''))
    const b = bs.find(b => b.type === 'submit') || bs.find(b => /เข้าสู่ระบบ|log ?in|sign ?in/i.test(b.textContent || b.value || ''))
    if (b) b.click(); else pw.form && pw.form.requestSubmit && pw.form.requestSubmit()
  }, 800)
  return 'clicked'
}
async function flowEnsureLogin(tabId) {
  const t = await chrome.tabs.get(tabId).catch(() => null)
  if (!t || !isFlowLogin(t.url)) { chrome.notifications.clear('flow-login'); await loginAlert(await cfg(), 'FlowAccount', false); await plat('FlowAccount', 'ok', 'ล็อกอินอยู่'); return true }
  const s = await chrome.storage.local.get(['flowUser', 'flowPass', 'flowLoginTry'])
  if (s.flowUser && s.flowPass && Date.now() - (s.flowLoginTry || 0) > 2 * 60_000) {
    await chrome.storage.local.set({ flowLoginTry: Date.now() })
    await chrome.scripting.executeScript({ target: { tabId }, func: flowFillLogin, args: [s.flowUser, s.flowPass] }).catch(() => null)
    for (let i = 0; i < 15; i++) {   // รอเข้าระบบสูงสุด ~45 วิ
      await sleep(3000)
      const u = (await chrome.tabs.get(tabId).catch(() => ({}))).url
      if (u && !isFlowLogin(u)) {
        chrome.notifications.clear('flow-login'); await loginAlert(await cfg(), 'FlowAccount', false); await plat('FlowAccount', 'ok', 'บอทล็อกอินใหม่ให้แล้ว')
        if (!/\/business\/quotations/.test(u)) { await chrome.tabs.update(tabId, { url: FLOW_HOME }); await waitLoaded(tabId) }
        await sleep(8000)
        return true
      }
    }
  }
  await loginAlert(await cfg(), 'FlowAccount', true, s.flowUser && s.flowPass ? 'บอทลองล็อกอินเองแล้วไม่ผ่าน (อาจติดยืนยันตัวตน)' : 'ยังไม่ได้ใส่อีเมล/รหัส FlowAccount ในหน้าตั้งค่าบอท', 1)
  await plat('FlowAccount', 'down', s.flowUser && s.flowPass ? 'หลุดล็อกอิน — บอทลองเข้าเองแล้วไม่ผ่าน (อาจติดยืนยันตัวตน)' : 'หลุดล็อกอิน — ยังไม่ได้ใส่อีเมล/รหัสในหน้าตั้งค่า')
  notify('flow-login', 'FlowAccount หลุดล็อกอิน', s.flowUser && s.flowPass
    ? 'บอทลองล็อกอินเองแล้วไม่ผ่าน (อาจติดยืนยันตัวตน) — เปิดแท็บ FlowAccount ที่ปักหมุดไว้แล้วล็อกอินให้หน่อย'
    : 'เปิดแท็บ FlowAccount ที่ปักหมุดไว้แล้วล็อกอินให้หน่อย (หรือใส่อีเมล/รหัสในหน้าตั้งค่า บอทจะล็อกอินเอง)')
  return false
}
async function flowKeepAlive() {
  const c = await cfg()
  if (!c.flow || flowBusy) return
  flowBusy = true
  try {
    const tab = await flowTab()
    await chrome.tabs.reload(tab.id); await waitLoaded(tab.id); await sleep(8000)
    if (!await flowEnsureLogin(tab.id)) chrome.alarms.create('flow-keep-retry', { delayInMinutes: 3 })   // หลุด → ลองใหม่ใน 3 นาที
  } catch (_) {} finally { flowBusy = false }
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
  // ทดสอบ 9ธ.ค.69: ?searchString= ใช้ได้ทุกชนิดเอกสาร (ค้นแบบคลุมๆ → เลือกเลขที่ตรงตัว) · id ของเอกสาร = recordId
  const search = async (path) => listOf(await get(`${path}?searchString=${encodeURIComponent(docNo)}&currentPage=1&pageSize=20`))
    .find(x => String(x.documentSerial || '').toUpperCase() === docNo && !/void|cancel/i.test(String(x.statusString || '')))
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
    // ใบเสร็จ: ลองเอกสารรับเงินทุกชนิดที่ร้านใช้ (RE ใบเสร็จ · CA ขายเงินสด · INV ใบกำกับ/ใบเสร็จ) — เจอเลขนี้ (ไม่ถูกยกเลิก) = ชำระแล้ว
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
      if (out && /หลุดล็อกอิน|header/.test(out.error || '') && await flowEnsureLogin(tab.id)) {   // ล็อกอินใหม่ได้ → ลองคำขอนี้อีกรอบ
        const [again] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: flowFetchInPage, args: [r.kind, String(r.doc_no).trim().toUpperCase()] }).catch(() => [null])
        if (again && again.result) out = again.result
      }
      await fetch(srv + '/api/flow-sync', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-sync-key': c.key },
        body: JSON.stringify({ id: r.id, ...(out || { ok: false, error: 'ไม่มีผลจากหน้า FlowAccount' }) }) }).catch(() => {})
    }
  } catch (_) { /* รอบหน้าลองใหม่ */ } finally { flowBusy = false }
}
chrome.alarms.create('flow', { periodInMinutes: 1, delayInMinutes: 1 })
chrome.alarms.create('flow-keep', { periodInMinutes: 20, delayInMinutes: 2 })
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'flow') runFlow(); else if (a.name === 'flow-keep' || a.name === 'flow-keep-retry') flowKeepAlive() })
