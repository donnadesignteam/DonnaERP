// อ่านออเดอร์จากคำตอบ API ที่ hook.js ดักมา → แปลงเป็นแถวแบบเดียวกับ excel → ส่งให้ background.js
// ‼️ โครงข้อมูลภายในของ Shopee ไม่มีเอกสาร — หา "การ์ด" = ก้อนที่มี order_sn ตัวเดียว แล้วไล่หาช่องจากชื่อที่เป็นไปได้
//    ถ้าวันหลัง Shopee เปลี่ยนชื่อช่อง ให้เติมชื่อใหม่ใน KEYS (ดูข้อมูลดิบล่าสุดได้ที่หน้าตั้งค่า extension)

const KEYS = {
  customer: ['buyer_username', 'username', 'user_name', 'buyer_name', 'nickname'],
  payTime: ['pay_time', 'payment_time', 'paid_time', 'pay_date'],
  deadline: ['ship_by_date', 'ship_by_deadline', 'days_to_ship_deadline', 'ship_out_deadline', 'arrange_shipment_deadline', 'ship_deadline', 'deadline'],
  price: ['total_price', 'order_total', 'order_total_price', 'buyer_total_amount', 'total_amount', 'final_total'],
  status: ['status_text', 'order_status_text', 'status_description', 'status_desc', 'display_status', 'status_name', 'status'],
  courier: ['fulfillment_channel_name', 'fulfilment_channel_name', 'shipping_channel_name', 'channel_name', 'carrier_name', 'logistics_channel_name', 'shipping_carrier'],
  delivered: ['delivery_time', 'delivered_time', 'buyer_received_time', 'complete_time', 'order_complete_time'],
}
// แท็บที่ background เปิด → สถานะแบบเดียวกับคำใน excel (ใช้ก่อน เพราะแน่นอนกว่าข้อความในข้อมูล)
// type=cancelled ของ Shopee เด้งไปหน้า "คำขอยกเลิก" (ยังไม่ยกเลิกจริง) → ใช้แท็บทั้งหมด (all) แล้วเก็บเฉพาะใบที่สถานะ "ยกเลิกแล้ว"
const TAB_STATUS = { toship: 'ที่ต้องจัดส่ง', shipping: 'จัดส่งแล้ว (กำลังส่ง)', completed: 'สำเร็จแล้ว' }

const isObj = (v) => v && typeof v === 'object'
function sns(v, out = new Set(), depth = 0) {
  if (!isObj(v) || depth > 12) return out
  if (!Array.isArray(v) && typeof v.order_sn === 'string') out.add(v.order_sn)
  for (const k in v) if (isObj(v[k])) sns(v[k], out, depth + 1)
  return out
}
function cards(v, out = [], depth = 0) {
  if (!isObj(v) || depth > 12) return out
  const items = Array.isArray(v) ? v : Object.values(v)
  for (const it of items) {
    if (!isObj(it)) continue
    const s = sns(it)
    if (s.size === 1 && Array.isArray(v)) out.push({ sn: [...s][0], card: it })
    else if (s.size >= 1) cards(it, out, depth + 1)
  }
  return out
}
// หาค่าจากชื่อช่อง (ตื้นก่อนลึก)
function pick(card, names, ok = () => true) {
  let level = [card]
  for (let d = 0; d < 8 && level.length; d++) {
    const next = []
    for (const n of names) for (const o of level) if (!Array.isArray(o) && o[n] != null && o[n] !== '' && ok(o[n])) return o[n]
    for (const o of level) for (const k in o) if (isObj(o[k])) next.push(o[k])
    level = next
  }
  return null
}
const toDate = (v) => {
  if (v == null || v === '' || v === 0) return null
  if (typeof v === 'number' || /^\d+$/.test(String(v))) {
    const n = Number(v); if (!n) return null
    const d = new Date(n > 1e12 ? n : n * 1000)
    return isNaN(d) ? null : d
  }
  const d = new Date(v); return isNaN(d) ? null : d
}
const ymd = (d) => d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : ''
const toPrice = (v) => {
  if (v == null) return 0
  let n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[^\d.]/g, ''))
  if (!isFinite(n)) return 0
  if (Number.isInteger(n) && n >= 1e6) n = n / 100000   // ราคาภายใน Shopee เก็บ ×100000
  return Math.round(n * 100) / 100
}
// drop-off: dropoff_b2c=true หรือ ship_out_mode เป็น "Drop off" ล้วน
// (ใบที่ยังไม่เลือกวิธีส่งขึ้น "Drop off / Pickup" ทุกใบ ห้ามนับ · ใบที่ส่งแล้วไม่มีช่องนี้)
function hasDropoff(v, depth = 0) {
  if (!isObj(v) || depth > 12) return false
  for (const k in v) {
    const x = v[k]
    if (/^dropoff|drop_off/i.test(k) && x === true) return true
    if (k === 'ship_out_mode' && typeof x === 'string' && /^\s*drop[\s-]?off\s*$/i.test(x)) return true
    if (isObj(x) && hasDropoff(x, depth + 1)) return true
  }
  return false
}

function toRows(data) {
  const tab = new URLSearchParams(location.search).get('type') || ''
  if (!/^\/portal\/sale\/order\/?$/.test(location.pathname) || !(tab in TAB_STATUS || tab === 'all')) return []
  const seen = new Map()
  for (const { sn, card } of cards(data)) {
    if (!/^[0-9A-Z]{10,20}$/.test(sn)) continue
    const st = TAB_STATUS[tab] || String(pick(card, KEYS.status, v => typeof v === 'string' && /[ก-๙a-z]/i.test(v)) || '')
    if (tab === 'all' && !/^ยกเลิกแล้ว/.test(st.trim())) continue
    const row = {
      orderNumber: sn,
      customerName: String(pick(card, KEYS.customer, v => typeof v === 'string') || ''),
      paymentDate: ymd(toDate(pick(card, KEYS.payTime))),
      deadline: ymd(toDate(pick(card, KEYS.deadline))),
      price: toPrice(pick(card, KEYS.price)),
      courier: String(pick(card, KEYS.courier, v => typeof v === 'string') || ''),
      orderStatus: st,
      isDropoff: hasDropoff(card),
      shippedDate: TAB_STATUS[tab] === 'สำเร็จแล้ว' ? (toDate(pick(card, KEYS.delivered))?.toISOString() || '') : '',
    }
    const had = seen.get(sn)
    // การ์ดเดียวกันอาจมาจากหลาย API — เก็บตัวที่มีข้อมูลครบกว่า
    if (!had || Object.values(row).filter(Boolean).length > Object.values(had).filter(Boolean).length) seen.set(sn, row)
  }
  return [...seen.values()]
}

window.addEventListener('message', (e) => {
  if (e.source !== window || !e.data || e.data.__donnaShopee !== 1) return
  const rows = toRows(e.data.data)
  const raw = JSON.stringify(e.data.data).slice(0, 30000)
  chrome.runtime.sendMessage({ type: 'orders', url: e.data.url, tab: new URLSearchParams(location.search).get('type') || '', rows, raw }).catch(() => {})
})

// ── หลุดล็อกอิน → กรอกรหัสที่ตั้งไว้ในหน้าตั้งค่า extension แล้วกดเข้าสู่ระบบ (ครั้งเดียวต่อ 30 นาที) ──
// เจอ OTP / จิ๊กซอว์ = บอทไม่ทำต่อ แจ้งเตือนให้คนที่ร้านทำเอง
function setVal(el, v) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  el.focus(); setter.call(el, v)
  el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }))
}
async function tryLogin() {
  const isLogin = /signin|login/i.test(location.pathname) || location.hostname.startsWith('accounts.')
  if (!isLogin) return
  chrome.runtime.sendMessage({ type: 'login-page', url: location.origin + location.pathname }).catch(() => {})
  const { user, pass, lastLoginTry = 0 } = await chrome.storage.local.get(['user', 'pass', 'lastLoginTry'])
  if (!user || !pass || Date.now() - lastLoginTry < 30 * 60_000) return
  for (let i = 0; i < 20; i++) {
    const pw = document.querySelector('input[type=password]')
    const id = document.querySelector('input[name=loginKey], input[autocomplete=username], input[type=text], input[type=email], input[type=tel]')
    if (pw && id) {
      await chrome.storage.local.set({ lastLoginTry: Date.now() })
      setVal(id, user); setVal(pw, pass)
      await new Promise(r => setTimeout(r, 800))
      const btn = [...document.querySelectorAll('button')].find(b => /เข้าสู่ระบบ|log ?in/i.test(b.textContent || '') && !b.disabled)
      if (btn) btn.click()
      chrome.runtime.sendMessage({ type: 'login-tried' }).catch(() => {})
      return
    }
    await new Promise(r => setTimeout(r, 1000))
  }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tryLogin); else tryLogin()

// แท็บ "ที่ต้องจัดส่ง" Shopee บังคับกรอง "ต้องส่งภายในวันนี้" ไว้ → กด "ทั้งหมด" ทุกแถวตัวกรอง ให้ได้ทุกใบ (เรียงจากใหม่สุดตาม URL)
async function showAllToShip() {
  if (new URLSearchParams(location.search).get('type') !== 'toship') return
  for (let i = 0; i < 20; i++) {
    const b = [...document.querySelectorAll('label.eds-radio-button:not(.checked)')].find(l => l.textContent.trim() === 'ทั้งหมด')
    if (b) { b.click(); await new Promise(r => setTimeout(r, 2500)); continue }
    if (document.querySelector('label.eds-radio-button.checked')) return
    await new Promise(r => setTimeout(r, 1000))
  }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showAllToShip); else showAllToShip()

// ── รายงานรายวัน: กด "ดาวน์โหลด" (ช่วง 30 วันตามค่าตั้งต้น Shopee) → รอไฟล์พร้อม → กดโหลดในประวัติ ──
// ไฟล์ถูกดักโดย hook.js (ไม่เซฟลงเครื่อง) แล้วส่งต่อให้ background ส่งเข้า donnaweb
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const visible = (el) => !!(el && el.offsetParent)
const btnText = (b) => (b.textContent || '').trim()
function reportStatus(msg) { chrome.runtime.sendMessage({ type: 'report-status', msg }).catch(() => {}) }
async function doReport() {
  window.postMessage({ __donnaQuietDl: 1 }, location.origin)
  let top = null
  for (let i = 0; i < 30 && !top; i++) {
    top = [...document.querySelectorAll('button')].find(b => btnText(b) === 'ดาวน์โหลด' && visible(b) && !b.closest('.eds-modal, [class*=popover], [class*=popper]'))
    if (!top) await sleep(1000)
  }
  if (!top) return reportStatus('ไม่เจอปุ่มดาวน์โหลดในหน้าคำสั่งซื้อ')
  top.click()
  let ok = false
  for (let i = 0; i < 10 && !ok; i++) {
    await sleep(1000)
    const modal = [...document.querySelectorAll('.eds-modal, [class*=modal]')].find(m => visible(m) && /ดาวน์โหลดคำสั่งซื้อ/.test(m.textContent || ''))
    const b = modal && [...modal.querySelectorAll('button')].find(x => btnText(x) === 'ดาวน์โหลด' && !x.disabled)
    if (b) { b.click(); ok = true }
  }
  if (!ok) return reportStatus('ไม่เจอหน้าต่างเลือกช่วงเวลาดาวน์โหลด')
  const d = new Date()
  const today = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  for (let i = 0; i < 60; i++) {   // รอสูงสุด ~5 นาที (ปกติ ~30 วิ)
    await sleep(5000)
    const names = [...document.querySelectorAll('*')].filter(e => e.children.length === 0 && visible(e) && new RegExp(`^Order\\.all\\.\\d{8}_${today}\\.xlsx$`).test((e.textContent || '').trim()))
    if (!names.length) {
      const h = [...document.querySelectorAll('button')].find(b => btnText(b) === 'ประวัติการดาวน์โหลด' && visible(b))
      if (h) h.click()
      continue
    }
    // ไล่ขึ้นเฉพาะในแถวของไฟล์นี้ (หยุดเมื่อกล่องครอบไฟล์อื่นด้วย) — กันไปกดโหลดรายงานเก่าที่พร้อมแล้ว
    for (let el = names[0], up = 0; el && up < 8; el = el.parentElement, up++) {
      if (el.contains(top) || ((el.textContent || '').match(/Order\.\w+\.\d{8}_\d{8}\.xlsx/g) || []).length > 1) break
      const b = [...el.querySelectorAll('button')].find(x => btnText(x) === 'ดาวน์โหลด' && !x.disabled && visible(x))
      if (b) { b.click(); return reportStatus('กดโหลดไฟล์รายงานแล้ว') }
    }
  }
  reportStatus('รอไฟล์รายงานนานเกิน 5 นาที')
}
chrome.runtime.onMessage.addListener((m) => { if (m && m.type === 'do-report') doReport() })
window.addEventListener('message', (e) => {
  if (e.source !== window || !e.data || e.data.__donnaShopee !== 2) return
  chrome.runtime.sendMessage({ type: 'report-file', b64: e.data.b64, size: e.data.size }).catch(() => {})
})
