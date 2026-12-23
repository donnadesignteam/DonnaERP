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

const cancelWho = (s) => /ผู้ซื้อ|buyer/i.test(s) ? 'buyer' : /ระบบ|อัตโนมัติ|system/i.test(s) ? 'system' : ''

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
      // ใบยกเลิก: description_value = "ยกเลิกโดยผู้ซื้อ" / "คำขอยกเลิกของผู้ซื้อได้รับการอนุมัติ" / "ยกเลิกอัตโนมัติโดยระบบของ Shopee"
      cancelBy: tab === 'all' ? cancelWho(String(pick(card, ['description_value'], v => typeof v === 'string' && /ยกเลิก/.test(v)) || '')) : '',
    }
    const had = seen.get(sn)
    // การ์ดเดียวกันอาจมาจากหลาย API — เก็บตัวที่มีข้อมูลครบกว่า
    if (!had || Object.values(row).filter(Boolean).length > Object.values(had).filter(Boolean).length) seen.set(sn, row)
  }
  return [...seen.values()]
}

// ── TikTok Shop (seller-th.tiktok.com/order?tab=...) — /api/fulfillment/order/list ──
// ช่องที่เทียบกับออเดอร์ที่แอดมินลงแล้ว (8 ธ.ค. 69): main_order_id = เลขออเดอร์ · create_time = วันชำระ
// latest_rts_time = กำหนดส่ง (deadline) · payment_total/grand_total = ราคา · shipment_provider_info.name = ขนส่ง
const IS_TT = location.hostname === 'seller-th.tiktok.com'
const TT_STATUS = { to_ship: 'ที่ต้องจัดส่ง', shipped: 'จัดส่งแล้ว (กำลังส่ง)', completed: 'สำเร็จแล้ว', cancellation: 'ยกเลิกแล้ว' }
const TT_CODE = { 101: TT_STATUS.to_ship, 102: TT_STATUS.shipped, 103: TT_STATUS.completed, 104: TT_STATUS.cancellation }
function ttCourier(s) {
  const t = String(s || '').trim()
  if (/^j\W*t\b/i.test(t)) return 'J&T Express'
  if (/flash/i.test(t)) return /bulky/i.test(t) ? 'Flash Express Bulky' : 'Flash Express'
  if (/spx|shopee/i.test(t)) return 'SPX Express'
  return t
}
function ttRows(data) {
  const tab = new URLSearchParams(location.search).get('tab') || ''
  if (!TT_STATUS[tab] || !/^\/order\/?$/.test(location.pathname)) return []
  const list = data && data.data && Array.isArray(data.data.main_orders) ? data.data.main_orders : []
  const old = Date.now() - 7 * 86400_000
  const out = []
  for (const o of list) {
    const tr = o.trade_order_module || {}
    const sn = String(o.main_order_id || tr.main_order_id || '')
    if (!/^\d{10,20}$/.test(sn)) continue
    // ‼️ สถานะเอาจากตัวออเดอร์เอง ไม่เอาจากชื่อแท็บใน URL — 12-19 ธ.ค. 69 คำตอบรายการแท็บอื่นมาถึงตอน URL เป็น cancellation
    // บอทเลยยกเลิกใบที่ต้องจัดส่งผิด 45 ใบ · 101 ต้องจัดส่ง / 102 ส่งแล้ว / 103 สำเร็จ / 104 ยกเลิก · ค่าอื่นข้าม
    const st = TT_CODE[Number(((o.order_status_module || [])[0] || {}).main_order_status)]
    if (!st) continue
    const dv = (o.delivery_module || [])[0] || {}
    const created = toDate(tr.create_time)
    // ใบยกเลิก: reverse_from 1 = ผู้ซื้อกดยกเลิก (เหตุผล "ไม่ต้องการแล้ว/มีราคาที่ดีกว่า" ฯลฯ) · เหตุผลมีคำว่าระบบ/อัตโนมัติ = ระบบยกเลิก
    const rv = (o.reverse_module || [])[0] || {}
    const ttBy = st !== 'ยกเลิกแล้ว' ? '' : /ระบบ|อัตโนมัติ|หมดเวลา|เกินกำหนด/.test(String(rv.reverse_reason || '')) ? 'system' : rv.reverse_from === 1 ? 'buyer' : ''
    out.push({
      orderNumber: sn,
      cancelBy: ttBy,
      // ชื่อผู้ซื้อในหน้ารายการถูกปิดบัง (เช่น "5**********y") → เว้นว่างให้แอดมินเติม ไม่ใส่ชื่อปิดบังลงระบบ
      customerName: /\*/.test(String((o.buyer_info_module || {}).buyer_nickname || '')) ? '' : String((o.buyer_info_module || {}).buyer_nickname || ''),
      paymentDate: ymd(created),
      deadline: ymd(toDate(tr.latest_rts_time)),
      price: Number((dv.payment_total || {}).price_val || ((o.price_module || {}).grand_total || {}).price_val || 0) || 0,
      courier: ttCourier((dv.shipment_provider_info || {}).name),
      orderStatus: st,
      isDropoff: false,
      shippedDate: '',
      // แท็บที่ต้องจัดส่ง = ลงใบใหม่ได้ · แท็บอื่นลงใหม่เฉพาะใบไม่เกิน 7 วัน (กันใบเก่าก่อนมีระบบเข้ามาเป็นกอง)
      noInsert: tab !== 'to_ship' && !(created && created.getTime() > old),
    })
  }
  return out
}

// ── Lazada (sellercenter.lazada.co.th/apps/order/list?status=...) — mtop.lazada.seller.order.query.list ──
// เทียบกับออเดอร์ที่แอดมินลง (8 ธ.ค. 69): orderNumber · buyerName · creationTime = วันชำระ · ffrTtsSla = กำหนดส่ง
// totalRetailPrice = ราคา · ขนส่ง: แอดมินลง "LEX TH" ทุกใบ ยกเว้นของใหญ่ (Flash Bulky)
const IS_LZ = location.hostname === 'sellercenter.lazada.co.th'
const LZ_STATUS = { topack: 'ที่ต้องจัดส่ง', shipping: 'จัดส่งแล้ว (กำลังส่ง)', deliveryAll: 'สำเร็จแล้ว' }
function lzRows(data) {
  const tab = new URLSearchParams(location.search).get('status') || ''
  if (!(tab in LZ_STATUS || tab === 'all') || !/^\/apps\/order\/list/.test(location.pathname)) return []
  const d = data && data.data && data.data.data
  const list = d && Array.isArray(d.dataSource) ? d.dataSource : []
  const old = Date.now() - 7 * 86400_000
  const out = []
  for (const o of list) {
    const sn = String(o.orderNumber || '')
    if (!/^\d{10,20}$/.test(sn)) continue
    // แท็บทั้งหมด = เก็บเฉพาะใบที่ยกเลิกแล้ว
    const st = tab === 'all' ? (/cancel/i.test(String(o.tabStatus || '')) ? 'ยกเลิกแล้ว' : '') : LZ_STATUS[tab]
    if (!st) continue
    const pk = (o.packages || [])[0] || {}
    const created = toDate(o.creationTime)
    // ใบยกเลิก: เหตุผลขึ้นต้น [Buyer] / [Seller] / [System]
    let why = ''
    if (st === 'ยกเลิกแล้ว') JSON.stringify(o, (k, v) => { if (!why && typeof v === 'string' && /^\s*\[(buyer|seller|system)\]/i.test(v)) why = v; return v })
    out.push({
      orderNumber: sn,
      cancelBy: /^\s*\[buyer\]/i.test(why) ? 'buyer' : /^\s*\[system\]/i.test(why) ? 'system' : '',
      customerName: String(o.buyerName || ''),
      paymentDate: ymd(created),
      deadline: ymd(toDate(o.ffrTtsSla)),
      price: parseFloat(String(o.totalRetailPrice || '0').replace(/,/g, '')) || 0,
      courier: /bulky/i.test(String(pk.shipmentProviderName || '')) ? 'Flash Express Bulky' : 'LEX TH',
      orderStatus: st,
      isDropoff: false,
      shippedDate: '',
      // ลงใหม่เฉพาะใบไม่เกิน 7 วันทุกแท็บ — ใบค้างนานใน "ที่ต้องจัดส่ง" ให้คนตัดสินเอง (8 ธ.ค. 69 มี 2 ใบตกหล่นที่ร้านจะขอยกเลิก)
      noInsert: !(created && created.getTime() > old),
    })
  }
  return out
}

window.addEventListener('message', (e) => {
  if (e.source !== window || !e.data || e.data.__donnaShopee !== 1) return
  if (!chrome.runtime?.id) return   // รีโหลด/อัปเดต extension แล้ว แท็บเก่ายังค้าง → เงียบไว้ (ไม่งั้นขึ้น "Extension context invalidated")
  const rows = IS_TT ? ttRows(e.data.data) : IS_LZ ? lzRows(e.data.data) : toRows(e.data.data)
  const raw = JSON.stringify(e.data.data).slice(0, 30000)
  chrome.runtime.sendMessage({ type: 'orders', platform: IS_TT ? 'Tiktok' : IS_LZ ? 'Lazada' : 'Shopee', url: e.data.url, tab: new URLSearchParams(location.search).get(IS_TT ? 'tab' : IS_LZ ? 'status' : 'type') || '', rows, raw }).catch(() => {})
})

// ── หลุดล็อกอิน → กรอกรหัสที่ตั้งไว้ในหน้าตั้งค่า extension แล้วกดเข้าสู่ระบบ (เว้นอย่างน้อย 2 นาทีต่อครั้ง) ──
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
  // รหัสแยกแต่ละเจ้า (หน้าตั้งค่า extension) · เว้น 2 นาทีต่อครั้งต่อเจ้า (กันกดรัวจนโดนล็อกบัญชี)
  const h = location.hostname
  const [uk, pk, tk] = /tiktok/.test(h) ? ['ttUser', 'ttPass', 'ttLoginTry'] : /lazada/.test(h) ? ['lzUser', 'lzPass', 'lzLoginTry'] : ['user', 'pass', 'lastLoginTry']
  const st = await chrome.storage.local.get([uk, pk, tk])
  const user = st[uk], pass = st[pk], lastTry = st[tk] || 0
  if (!user || !pass || Date.now() - lastTry < 2 * 60_000) return
  for (let i = 0; i < 20; i++) {
    const pw = document.querySelector('input[type=password]')
    const id = document.querySelector('input[name=loginKey], input#account, input[autocomplete=username], input[type=text], input[type=email], input[type=tel]')
    if (pw && id) {
      await chrome.storage.local.set({ [tk]: Date.now() })
      setVal(id, user); setVal(pw, pass)
      await new Promise(r => setTimeout(r, 800))
      // Lazada มีปุ่ม "เข้าสู่ระบบด้วย OTP" ด้วย → เลือกปุ่ม submit / ข้อความตรงตัวก่อน
      const bs = [...document.querySelectorAll('button')].filter(b => !b.disabled && !/OTP/i.test(b.textContent || ''))
      const btn = bs.find(b => b.type === 'submit' && /เข้าสู่ระบบ|log ?in/i.test(b.textContent || '')) || bs.find(b => /^\s*(เข้าสู่ระบบ|log ?in)\s*$/i.test(b.textContent || '')) || bs.find(b => /เข้าสู่ระบบ|log ?in/i.test(b.textContent || ''))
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

// ── TikTok: กดลูกตาดูชื่อผู้ซื้อ เฉพาะใบใหม่ที่ background ส่งมา (ไม่กดทุกใบ — TikTok นับจำนวนครั้งที่ดูข้อมูลผู้ซื้อ) ──
async function ttReveal(nos) {
  const names = {}
  for (const no of nos) {
    const link = [...document.querySelectorAll('a')].find(a => a.textContent.trim() === no)
    if (!link) continue
    let row = link
    for (let i = 0; i < 15 && row; i++) { row = row.parentElement; if (row && row.querySelector('svg[class*="eye_invisible"]')) break }
    const eye = row && row.querySelector('svg[class*="eye_invisible"]')
    if (!eye) continue
    const nameEl = eye.closest('div.flex')?.querySelector('.line-clamp-2') || null
    // ต้องกดที่ไอคอนลูกตาเอง (กดที่กล่องครอบไม่ทำงาน — ทดสอบ 8 ธ.ค. 69)
    eye.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    for (let i = 0; i < 20; i++) {
      await sleep(250)
      const t = (nameEl?.textContent || '').trim()
      if (t && !t.includes('*')) { names[no] = t; break }
    }
    await sleep(800)
  }
  return names
}
// ── รายรับรายออเดอร์ (ทั้ง 3 เจ้า) — ให้ hook.js (MAIN world) ยิง API ของหน้าเว็บ แล้วรอคำตอบ ──
function pageIncome(from, to) {
  const id = Math.random().toString(36).slice(2)
  return new Promise((resolve) => {
    const t = setTimeout(() => { window.removeEventListener('message', on); resolve({ error: 'รออ่านรายรับนานเกิน 4 นาที' }) }, 4 * 60_000)
    function on(e) {
      if (e.source !== window || !e.data || e.data.__donnaIncome !== 2 || e.data.id !== id) return
      clearTimeout(t); window.removeEventListener('message', on)
      resolve(e.data.error ? { error: e.data.error } : { rows: e.data.rows || [] })
    }
    window.addEventListener('message', on)
    window.postMessage({ __donnaIncome: 1, id, from, to }, location.origin)
  })
}

// ── Shopee ใบกำกับภาษี (v1.13.0 · 18ธ.ค.69) ──
// ข้อมูลใบกำกับของผู้ซื้อไม่มีใน JSON (get_one_order ปิดบัง/เข้ารหัส) → โผล่เฉพาะหน้ารายละเอียดออเดอร์ หัวข้อ "ใบกำกับภาษี"
// ทดสอบกับ 261209F54R33D2: บรรทัด หัวข้อ → Details/Copy → ป้าย/ค่า สลับกัน (ชื่อ-นามสกุล, ที่อยู่, ประเภทสาขา, หมายเลขประจำตัวผู้เสียภาษี, Phone, อีเมล)
// เลขคำสั่งซื้อ → order_id (ไว้เปิดหน้ารายละเอียด) ผ่าน API ค้นหาเดียวกับหน้ารายการ
async function shOrderId(sn) {
  const cds = (document.cookie.match(/(?:^|; )SPC_CDS=([^;]+)/) || [])[1]
  if (!cds) return null
  const r = await fetch(`/api/v3/order/search_order_list_index?SPC_CDS=${cds}&SPC_CDS_VER=2`, {
    method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ order_list_tab: 100, entity_type: 1, pagination: { from_page_number: 1, page_number: 1, page_size: 40 }, filter: { fulfillment_type: 0, is_drop_off: 0, fulfillment_source: 0 }, sort: { sort_type: 3, ascending: false }, search_param: { keyword: sn, category: 1 } }),
  }).then(x => x.json()).catch(() => null)
  const id = r && r.data && r.data.index_list && r.data.index_list[0] && r.data.index_list[0].order_id
  return id ? String(id) : null
}
const SH_TAX_LABELS = [
  [/^ชื่อ/, 'ชื่อ'], [/^หมายเลขประจำตัวผู้เสียภาษี|^เลขประจำตัวผู้เสียภาษี/, 'เลขผู้เสียภาษี'],
  [/สาขา/, 'สาขา'], [/^ที่อยู่/, 'ที่อยู่'], [/^phone$|^เบอร์|^โทรศัพท์|^หมายเลขโทรศัพท์/i, 'เบอร์'],
]
const SH_TAX_ORDER = ['ชื่อ', 'เลขผู้เสียภาษี', 'สาขา', 'ที่อยู่', 'เบอร์']
// อ่านหัวข้อ "ใบกำกับภาษี" ในหน้ารายละเอียด → ข้อความหลายบรรทัด · ไม่มีหัวข้อ = ลูกค้าไม่ได้ขอ ('')
function shTaxFromPage() {
  const lines = (document.body.innerText || '').split('\n').map(s => s.trim()).filter(Boolean)
  const start = lines.indexOf('ใบกำกับภาษี')
  if (start < 0) return ''
  const got = {}
  for (let i = start + 1; i < Math.min(lines.length - 1, start + 30); i++) {
    const l = lines[i]
    if (/^อีเมล|^email|^รายละเอียดการชำระเงิน|^แชท/i.test(l)) break
    const hit = SH_TAX_LABELS.find(([re]) => re.test(l))
    if (hit && !got[hit[1]]) { got[hit[1]] = lines[i + 1]; i++ }
  }
  return SH_TAX_ORDER.filter(k => got[k]).map(k => `${k}: ${got[k]}`).join('\n')
}

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m && m.type === 'sh-order-id' && !IS_TT && !IS_LZ) { shOrderId(m.sn).then(id => reply({ id })); return true }
  if (m && m.type === 'sh-tax' && !IS_TT && !IS_LZ) { reply({ found: (document.body.innerText || '').includes('ใบกำกับภาษี'), text: shTaxFromPage() }); return }
  if (m && m.type === 'income') { pageIncome(m.from || 0, m.to || 30).then(reply); return true }
  if (m && m.type === 'do-report') doReport()
  // Shopee: กดหน้าถัดไป (ใบพร้อมส่งกำหนดส่งสั้น ตกไปหน้าท้ายๆ) → hook ดักคำตอบหน้าใหม่เอง
  if (m && m.type === 'next-page' && !IS_TT && !IS_LZ) {
    const b = document.querySelector('.eds-pager__button-next')
    const ok = !!b && !b.disabled && !/disabled/.test(b.className)
    if (ok) b.click()
    reply({ ok })
  }
  // TikTok: ปุ่มหน้าถัดไปกดไม่ได้ชั่วคราวระหว่างโหลด → รอสูงสุด 8 วิ (ยังกดไม่ได้ = หน้าสุดท้าย)
  if (m && m.type === 'next-page' && IS_TT) {
    (async () => {
      for (let i = 0; i < 8; i++) {
        const b = document.querySelector('[class*=pagination-item-next]')
        if (b && !/disabled/.test(b.className) && b.getAttribute('aria-disabled') !== 'true') { b.click(); return reply({ ok: true }) }
        await sleep(1000)
      }
      reply({ ok: false })
    })()
    return true
  }
  if (m && m.type === 'tt-reveal' && IS_TT) { ttReveal(m.nos || []).then(names => reply({ names })); return true }
})
window.addEventListener('message', (e) => {
  if (e.source !== window || !e.data || e.data.__donnaShopee !== 2) return
  chrome.runtime.sendMessage({ type: 'report-file', b64: e.data.b64, size: e.data.size }).catch(() => {})
})
