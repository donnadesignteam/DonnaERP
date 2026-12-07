// ทุก 15 นาที: เปิดแท็บ Seller Center (ปักหมุดไว้) วน 4 แท็บสถานะ → content.js อ่านออเดอร์ → ส่งเข้า donnaweb /api/shopee-sync
const TABS = ['toship', 'shipping', 'completed', 'all']   // all = หาใบที่ "ยกเลิกแล้ว" (type=cancelled ของ Shopee คือหน้าคำขอยกเลิก ห้ามใช้)
const ORDER_URL = (t) => `https://seller.shopee.co.th/portal/sale/order?type=${t}` + (t === 'toship' ? '&sort_by=ship_by_date_desc' : '')
const DEFAULTS = { server: 'https://donna-erp.vercel.app', key: '', dry: true, every: 15 }

let buffer = new Map()     // orderNumber → row (รอบปัจจุบัน)
let running = false
let sawLogin = false
let reportFile = null      // base64 ไฟล์รายงานที่ content.js ส่งมา
const REPORT_HOUR = 0      // โหลดรายงานรายวันหลังเที่ยงคืน (รอบแรกของวันใหม่) (วันละครั้ง ลองซ้ำได้อีก 1 ครั้งถ้าพลาด)

const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const cfg = async () => ({ ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) })
async function setStatus(patch) {
  const { status = {} } = await chrome.storage.local.get('status')
  await chrome.storage.local.set({ status: { ...status, ...patch, at: new Date().toISOString() } })
}
function badge(text, color) { chrome.action.setBadgeText({ text }); chrome.action.setBadgeBackgroundColor({ color }) }
function notify(id, title, message) {
  chrome.notifications.create(id, { type: 'basic', iconUrl: 'icon.png', title, message, priority: 2, requireInteraction: true })
}

async function schedule() {
  const { every } = await cfg()
  chrome.alarms.create('sync', { periodInMinutes: Math.max(5, Number(every) || 15), delayInMinutes: 1 })
}
chrome.runtime.onInstalled.addListener(schedule)
chrome.runtime.onStartup.addListener(schedule)
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'sync') runSync() })

async function getTab() {
  const { tabId } = await chrome.storage.local.get('tabId')
  if (tabId) { try { return await chrome.tabs.get(tabId) } catch (_) { /* ปิดไปแล้ว */ } }
  const t = await chrome.tabs.create({ url: ORDER_URL(TABS[0]), active: false, pinned: true })
  await chrome.storage.local.set({ tabId: t.id })
  return t
}
function waitLoaded(tabId, timeout = 45000) {
  return new Promise(resolve => {
    const done = () => { chrome.tabs.onUpdated.removeListener(fn); clearTimeout(tm); resolve() }
    const fn = (id, info) => { if (id === tabId && info.status === 'complete') done() }
    const tm = setTimeout(done, timeout)
    chrome.tabs.onUpdated.addListener(fn)
  })
}

async function runSync() {
  if (running) return
  running = true; buffer = new Map(); sawLogin = false
  try {
    const c = await cfg()
    if (!c.key) { badge('!', '#d97706'); await setStatus({ ok: false, msg: 'ยังไม่ได้ใส่กุญแจ (SHOPEE_SYNC_KEY) ในหน้าตั้งค่า' }); return }
    const tab = await getTab()
    for (const t of TABS) {
      await chrome.tabs.update(tab.id, { url: ORDER_URL(t) })
      await waitLoaded(tab.id)
      await sleep(t === 'toship' ? 20000 : 10000)   // ให้หน้าโหลดรายการ (toship ต้องรอกดตัวกรอง "ทั้งหมด" ด้วย)
      if (sawLogin) break
    }
    if (sawLogin) {
      badge('ล็อก', '#dc2626')
      await setStatus({ ok: false, msg: 'Shopee หลุดล็อกอิน — บอทลองเข้าเองแล้ว ถ้ามี OTP/จิ๊กซอว์ ต้องให้คนกดเอง' })
      notify('login', 'Shopee หลุดล็อกอิน', 'เปิดแท็บ Shopee ที่ปักหมุดไว้ แล้วล็อกอิน/ลากจิ๊กซอว์ให้หน่อย บอทจะทำงานต่อเอง')
      return
    }
    const rows = [...buffer.values()]
    if (!rows.length) {
      badge('0', '#d97706')
      await setStatus({ ok: false, msg: 'ไม่เจอออเดอร์ในหน้า Seller Center (หน้าอาจโหลดไม่ทัน หรือ Shopee เปลี่ยนรูปแบบข้อมูล)' })
      return
    }
    const res = await fetch(c.server.replace(/\/$/, '') + '/api/shopee-sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-sync-key': c.key },
      body: JSON.stringify({ rows, dry: !!c.dry }),
    })
    const j = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(j.error || `เว็บตอบ ${res.status}`)
    const n = (j.inserted?.length || 0) + (j.shipped?.length || 0) + (j.cancelled?.length || 0) + (j.dropoff?.length || 0)
    badge(c.dry ? 'ทด' : (n ? String(n) : ''), c.dry ? '#6b7280' : '#16a34a')
    await setStatus({ ok: true, dry: !!c.dry, seen: rows.length, result: j, sample: rows.slice(0, 5), msg: `${c.dry ? '[ทดลอง ไม่ได้บันทึก] ' : ''}อ่าน ${rows.length} ใบ · ใหม่ ${j.inserted?.length || 0} · จัดส่งแล้ว ${j.shipped?.length || 0} · ยกเลิก ${j.cancelled?.length || 0} · drop-off ${j.dropoff?.length || 0}` })
    chrome.notifications.clear('login')
    await maybeReport(c, tab, false)
  } catch (e) {
    badge('ERR', '#dc2626')
    await setStatus({ ok: false, msg: 'ส่งเข้า donnaweb ไม่สำเร็จ: ' + (e && e.message || e) })
  } finally {
    running = false
  }
}

const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
async function setReport(msg) { await chrome.storage.local.set({ report: { msg, at: new Date().toISOString() } }) }

// รายงาน "คำสั่งซื้อทั้งหมด" 30 วัน → donnaweb (เก็บตกยกเลิก/drop-off/วันส่งถึง + แก้วันชำระจริง)
async function maybeReport(c, tab, force) {
  const today = localDay()
  const { reportTry = {} } = await chrome.storage.local.get('reportTry')
  if (!force) {
    if (new Date().getHours() < REPORT_HOUR) return
    if (reportTry.date === today && (reportTry.done || reportTry.n >= 2)) return
  }
  await chrome.storage.local.set({ reportTry: { date: today, n: (reportTry.date === today ? reportTry.n || 0 : 0) + 1, done: false } })
  reportFile = null
  await setReport('กำลังโหลดรายงาน…')
  await chrome.tabs.update(tab.id, { url: ORDER_URL('all') })
  await waitLoaded(tab.id)
  await sleep(8000)
  if (sawLogin) return setReport('Shopee หลุดล็อกอิน — ยังโหลดรายงานไม่ได้')
  await chrome.tabs.sendMessage(tab.id, { type: 'do-report' }).catch(() => {})
  for (let i = 0; i < 80 && !reportFile; i++) await sleep(5000)   // รอสูงสุด ~6–7 นาที
  if (!reportFile) return setReport('ไม่ได้ไฟล์รายงาน (Shopee สร้างไม่ทันหรือหน้าเปลี่ยน) จะลองใหม่รอบหน้า')
  try {
    const res = await fetch(c.server.replace(/\/$/, '') + '/api/shopee-sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-sync-key': c.key },
      body: JSON.stringify({ xlsx: reportFile, dry: !!c.dry }),
    })
    const j = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(j.error || `เว็บตอบ ${res.status}`)
    await chrome.storage.local.set({ reportTry: { date: today, n: 9, done: true } })
    await setReport(`${c.dry ? '[ทดลอง ไม่ได้บันทึก] ' : ''}อ่าน ${j.seen || 0} ใบ · ใหม่ ${j.inserted?.length || 0} · จัดส่งแล้ว ${j.shipped?.length || 0} · ยกเลิก ${j.cancelled?.length || 0} · drop-off ${j.dropoff?.length || 0} · แก้วันชำระ ${j.dated?.length || 0}`)
  } catch (e) {
    await setReport('ส่งรายงานเข้า donnaweb ไม่สำเร็จ: ' + (e && e.message || e))
  }
}

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m.type === 'orders') {
    for (const r of m.rows || []) buffer.set(r.orderNumber, r)
    // เก็บข้อมูลดิบล่าสุดแยกตาม API (ไว้ดูตอนต้องแก้ตัวอ่าน) — สูงสุด 8 ตัว
    chrome.storage.local.get('raws').then(({ raws = {} }) => {
      raws[m.url] = { tab: m.tab, at: new Date().toISOString(), count: (m.rows || []).length, raw: m.raw }
      const keep = Object.entries(raws).sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, 8)
      chrome.storage.local.set({ raws: Object.fromEntries(keep) })
    })
  } else if (m.type === 'login-page') {
    sawLogin = true
  } else if (m.type === 'sync-now') {
    runSync(); reply({ ok: true })
  } else if (m.type === 'report-file') {
    reportFile = m.b64 || null
  } else if (m.type === 'report-status') {
    setReport(m.msg)
  } else if (m.type === 'report-now') {
    (async () => {
      if (running) return setReport('บอทกำลังดึงรอบปกติอยู่ ลองใหม่อีก 1–2 นาที')
      running = true; sawLogin = false
      try { const c = await cfg(); if (c.key) await maybeReport(c, await getTab(), true); else await setReport('ยังไม่ได้ใส่กุญแจ') }
      finally { running = false }
    })()
    reply({ ok: true })
  } else if (m.type === 'reschedule') {
    schedule(); reply({ ok: true })
  }
})
