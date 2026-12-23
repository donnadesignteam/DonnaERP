// ทุก 15 นาที: เปิดแท็บ Seller Center (ปักหมุดไว้) วน 4 แท็บสถานะ → content.js อ่านออเดอร์ → ส่งเข้า donnaweb /api/shopee-sync
const TABS = ['toship', 'shipping', 'completed', 'all']   // all = หาใบที่ "ยกเลิกแล้ว" (type=cancelled ของ Shopee คือหน้าคำขอยกเลิก ห้ามใช้)
const ORDER_URL = (t) => `https://seller.shopee.co.th/portal/sale/order?type=${t}` + (t === 'toship' ? '&sort_by=ship_by_date_desc' : '')
const DEFAULTS = { server: 'https://donna-erp.vercel.app', key: '', dry: true, every: 15, tiktok: false, ttDry: true, lazada: false, lzDry: true, line: false, lineUrl: '', lineAdminUrls: '', flow: false, shopee: true }
// TikTok Shop: วนแท็บเดียวกับ Shopee ต่อท้ายรอบ · โหมดทดลองแยกจาก Shopee (ttDry)
const TT_TABS = ['to_ship', 'shipped', 'completed', 'cancellation']
const TT_URL = (t) => `https://seller-th.tiktok.com/order?tab=${t}&selected_sort=6`
// Lazada: all = หาใบที่ยกเลิกแล้ว (แท็บ "การยกเลิก" ของ Lazada คือคำขอยกเลิก)
const LZ_TABS = ['topack', 'shipping', 'deliveryAll', 'all']
const LZ_URL = (t) => `https://sellercenter.lazada.co.th/apps/order/list?oldVersion=1&status=${t}`

// LINE: ใบที่บอทย้ายเป็นยกเลิก → ตอบกลับโพสต์ออเดอร์ในห้องแชทกลุ่ม (หน้าแชท LINE OA ที่ล็อกอินในเครื่องนี้ · ข้อความจากหน้าแชทไม่กินโควตา)
const TH_MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
function lineText(n) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(n.date || '')
  const head = m ? `${Number(m[3])} ${TH_MONTH[Number(m[2]) - 1]} ${m[1]}` : ''
  const word = n.by === 'buyer' ? 'ลูกค้ายกเลิกเองค่ะ' : n.by === 'system' ? 'ยกเลิกโดยระบบค่ะ' : 'ยกเลิกค่ะ'
  return [head, `${n.platform}: ${n.name || ''}`.trim(), n.no, '', `❌❌${word}❌❌`].filter((l, i) => i > 0 || l).join('\n')
}
async function queueLine(notes) {
  if (!notes || !notes.length) return
  const { lineQueue = [] } = await chrome.storage.local.get('lineQueue')
  for (const n of notes) if (!lineQueue.some(q => q.no === n.no)) lineQueue.push({ ...n, tries: 0 })
  await chrome.storage.local.set({ lineQueue })
}
let lineDown = false
async function runLine(c, tab, msgs) {
  const { lineQueue = [] } = await chrome.storage.local.get('lineQueue')
  if (!c.line) return false
  if (!/^https:\/\/chat\.line\.biz\/.+\/chat\/./.test(c.lineUrl || '')) { msgs.push('LINE: ยังไม่ได้ใส่ลิงก์ห้องแชทกลุ่มในหน้าตั้งค่า'); return false }
  // แวะเปิดหน้าแชททุกรอบ กันหลุดล็อกอิน + เช็กว่ายังล็อกอินอยู่ · หลุด → line-login.js กด "LINE account" → "เข้าสู่ระบบ" ให้เอง (ไลน์จำล็อกอินไว้)
  // ‼️ หลุดล็อกอิน = ไม่แตะคิว (ไม่นับเป็นรอบพลาด) — กลับมาเข้าได้แล้วส่งที่ค้างครบ (เดิมพลาด 3 รอบตัดทิ้ง หลุดนานใบยกเลิกหาย 11ธ.ค.69)
  const ping = async () => (await chrome.tabs.sendMessage(tab.id, { type: 'line-ping' }).catch(() => null))?.ok
  await chrome.tabs.update(tab.id, { url: c.lineUrl })
  await waitLoaded(tab.id)
  await sleep(5000)
  let ok = await ping()
  if (!ok) {   // รอบอทกดล็อกอิน (สูงสุด ~75 วิ) แล้วเปิดห้องใหม่
    for (let i = 0; i < 25 && !ok; i++) {
      await sleep(3000)
      const u = (await chrome.tabs.get(tab.id).catch(() => ({}))).url || ''
      if (/^https:\/\/chat\.line\.biz\//.test(u)) {
        if (u !== c.lineUrl) { await chrome.tabs.update(tab.id, { url: c.lineUrl }); await waitLoaded(tab.id); await sleep(5000) }
        ok = await ping()
        // ค้างหน้าแชท (หลุดแต่ไม่เด้งไปหน้าล็อกอิน) → รีเฟรชให้เหมือนคนกด F5 จะเด้งไปหน้าล็อกอิน (user 12ธ.ค.69)
        if (!ok && (i === 0 || i === 12)) { await chrome.tabs.reload(tab.id).catch(() => {}); await waitLoaded(tab.id); await sleep(3000) }
      }
    }
  }
  if (ok) { chrome.notifications.clear('line-login'); await loginAlert(c, 'LINE OA', false); await plat('LINE OA', 'ok', lineQueue.length ? `ล็อกอินอยู่ · กำลังส่งแจ้งยกเลิก ${lineQueue.length} ใบ` : 'ล็อกอินอยู่') }
  else {
    lineDown = true
    await loginAlert(c, 'LINE OA', true, `บอทกดเข้าเองไม่ผ่าน (อาจต้องใส่รหัส/OTP) ล็อกอิน chat.line.biz ให้หน่อย${lineQueue.length ? ` · ค้างแจ้งยกเลิก ${lineQueue.length} ใบ จะส่งให้เมื่อเข้าได้` : ''}`, 1)
    msgs.push(`LINE OA หลุดล็อกอิน — บอทกดเข้าเองไม่ผ่าน${lineQueue.length ? ` · ค้างแจ้งยกเลิก ${lineQueue.length} ใบ (ไม่หาย ส่งให้เมื่อเข้าได้)` : ''}`)
    await plat('LINE OA', 'down', `หลุดล็อกอิน — บอทกดเข้าเองไม่ผ่าน${lineQueue.length ? ` · ค้างแจ้งยกเลิก ${lineQueue.length} ใบ` : ''}`)
    notify('line-login', 'LINE OA หลุดล็อกอิน', 'เปิดแท็บที่ปักหมุดไว้ ไปที่ chat.line.biz แล้วล็อกอินให้หน่อย (แจ้งยกเลิกที่ค้างจะส่งให้หลังเข้าได้)')
    return true
  }
  if (!lineQueue.length) return true
  let sent = 0, skip = 0
  const left = []
  // กลุ่มหลัก = ตอบกลับโพสต์ออเดอร์ · กลุ่มแอดมิน (หน้าตั้งค่า ใส่ได้หลายลิงก์) = ส่งข้อความธรรมดา
  const admins = String(c.lineAdminUrls || '').split(/[\s,]+/).filter(u => /^https:\/\/chat\.line\.biz\/.+\/chat\/./.test(u))
  const targets = [{ url: c.lineUrl, plain: false }, ...admins.map(url => ({ url, plain: true }))]
  for (const n of lineQueue) {
    n.done = n.done || []
    let fail = null
    for (const tg of targets.filter(tg => !n.done.includes(tg.url))) {
      await chrome.tabs.update(tab.id, { url: tg.url })   // เปิดห้องใหม่ทุกครั้ง หน้าจะได้สะอาด
      await waitLoaded(tab.id)
      await sleep(5000)
      const r = await chrome.tabs.sendMessage(tab.id, { type: 'line-reply', no: n.no, text: lineText(n), plain: tg.plain }).catch(e => ({ ok: false, err: String(e && e.message || e) }))
      if (r && r.ok) { n.done.push(tg.url); if (!tg.plain) { if (r.skipped) skip++; else { sent++; await logDay('LINE OA', { line: [n.no] }) } } }
      else fail = `${tg.plain ? 'กลุ่มแอดมิน' : 'กลุ่มหลัก'}: ${(r && r.err) || 'ไม่ทราบสาเหตุ'}`
    }
    if (!fail) continue
    n.tries = (n.tries || 0) + 1
    if (n.tries < 3) left.push(n)
    msgs.push(`LINE: แจ้งยกเลิก ${n.no} ไม่สำเร็จ (${fail})${n.tries < 3 ? ' จะลองใหม่รอบหน้า' : ' เลิกลองแล้ว'}`)
  }
  await chrome.storage.local.set({ lineQueue: left })
  if (sent || skip) msgs.push(`LINE: แจ้งยกเลิก ${sent} ใบ${skip ? ` · มีคนแจ้งแล้ว ${skip} ใบ` : ''}`)
  return true
}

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
// แจ้งเตือน Telegram (ผ่าน donnaweb /api/bot-alert) — หลุดล็อกอินแล้วบอทเข้าเองไม่ได้ 2 รอบติด (~6 นาที) แจ้งครั้งเดียว · กลับเข้าได้แล้วแจ้งอีกครั้ง
async function loginAlert(c, name, down, detail, need = 2) {
  const { loginState = {} } = await chrome.storage.local.get('loginState')
  const s = loginState[name] || { fails: 0, alerted: false }
  let text = ''
  if (down) {
    s.fails++
    if (s.fails >= need && !s.alerted) { s.alerted = true; text = `⚠️ ${name} หลุดล็อกอิน — ${detail}
เข้าไปล็อกอินที่คอมร้านให้หน่อย` }
  } else {
    if (s.alerted) text = `✅ ${name} กลับมาล็อกอินได้แล้ว`
    s.fails = 0; s.alerted = false
  }
  loginState[name] = s
  await chrome.storage.local.set({ loginState })
  if (!text || !c.key) return
  await fetch(c.server.replace(/\/$/, '') + '/api/bot-alert', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-sync-key': c.key }, body: JSON.stringify({ text }),
  }).catch(() => {})
}
// สถานะรายเจ้าให้หน้า status.html · state: ok / down (หลุดล็อกอิน) / warn (ทำงานแต่มีปัญหา)
async function plat(name, state, msg) {
  const { plats = {} } = await chrome.storage.local.get('plats')
  plats[name] = { state, msg: String(msg || ''), at: new Date().toISOString() }
  await chrome.storage.local.set({ plats })
}
// สรุปรายวันให้หน้า status.html — days[YYYY-MM-DD][ชื่อเจ้า][ประเภท] = เลขออเดอร์ (ไม่ซ้ำ) · เก็บ 7 วัน
async function logDay(name, kinds) {
  if (!Object.values(kinds).some(a => a && a.length)) return
  const d = new Date(), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const { days = {} } = await chrome.storage.local.get('days')
  const p = ((days[day] ||= {})[name] ||= {})
  for (const [k, arr] of Object.entries(kinds)) for (const no of arr || []) { if (!(p[k] ||= []).includes(no)) p[k].push(no) }
  for (const k of Object.keys(days).sort().slice(0, -7)) delete days[k]
  await chrome.storage.local.set({ days })
}
const dayKinds = j => ({ new: j.inserted, shipped: j.shipped, cancelled: j.cancelled, dropoff: j.dropoff })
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
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'sync' || a.name === 'sync-retry') runSync() })

async function getTab() {
  const { tabId } = await chrome.storage.local.get('tabId')
  if (tabId) { try { return await chrome.tabs.get(tabId) } catch (_) { /* ปิดไปแล้ว */ } }
  const t = await chrome.tabs.create({ url: ORDER_URL(TABS[0]), active: false, pinned: true })
  await chrome.storage.local.set({ tabId: t.id })
  return t
}
// แท็บใหม่ = renderer ใหม่ (แท็บเดิมใช้ซ้ำทุก 15 นาทีมาหลายวันอาจค้าง)
async function freshTab(old) {
  if (old) await chrome.tabs.remove(old.id).catch(() => {})
  await chrome.storage.local.remove('tabId')
  return getTab()
}
// ล้างเฉพาะ service worker + cache storage ของ Shopee — คุกกี้ไม่แตะ (ล็อกอินไม่หลุด)
async function clearShopeeCache() {
  await chrome.browsingData.remove({ origins: ['https://seller.shopee.co.th', 'https://accounts.shopee.co.th', 'https://shopee.co.th'] },
    { serviceWorkers: true, cacheStorage: true }).catch(() => {})
}
// แจ้ง Telegram ครั้งเดียวตอนเริ่มค้าง · หายค้างแจ้งอีกครั้ง
async function stuckAlert(c, stuck) {
  const { shStuck = false } = await chrome.storage.local.get('shStuck')
  if (stuck === shStuck) return
  await chrome.storage.local.set({ shStuck: stuck })
  if (!stuck) chrome.notifications.clear('stuck')
  if (!c.key) return
  const text = stuck ? '⚠️ Shopee Seller Center ค้าง — บอทเปิดแท็บใหม่+ล้าง cache แล้วยังโหลดไม่ขึ้น\nปิด Chrome ทั้งหมดที่คอมร้านแล้วเปิดใหม่' : '✅ Shopee Seller Center กลับมาดึงออเดอร์ได้แล้ว'
  await fetch(c.server.replace(/\/$/, '') + '/api/bot-alert', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-sync-key': c.key }, body: JSON.stringify({ text }),
  }).catch(() => {})
}
function waitLoaded(tabId, timeout = 45000) {
  return new Promise(resolve => {
    const done = () => { chrome.tabs.onUpdated.removeListener(fn); clearTimeout(tm); resolve() }
    const fn = (id, info) => { if (id === tabId && info.status === 'complete') done() }
    const tm = setTimeout(done, timeout)
    chrome.tabs.onUpdated.addListener(fn)
  })
}

// หลุดล็อกอิน → content.js กรอกรหัส+กดเข้าสู่ระบบเอง · รอให้แท็บออกจากหน้าล็อกอิน (ไม่งั้นบอทเปิดหน้าอื่นทับระหว่างกำลังล็อกอิน)
// คืน true = เข้าได้แล้ว · false = ยังค้างหน้าล็อกอิน (ไม่มีรหัสในหน้าตั้งค่า / ติด OTP / สไลด์ยืนยัน / ลองไปแล้วไม่ถึง 2 นาที)
async function waitLeaveLogin(tabId, ms = 60000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    await sleep(3000)
    const t = await chrome.tabs.get(tabId).catch(() => null)
    if (t && t.status === 'complete' && !/signin|login|accounts\./i.test(t.url || '')) return true
  }
  return false
}

// ส่งแถวที่อ่านได้เข้า donnaweb → คืนข้อความสรุป
// เน็ตร้านสะดุดแวบเดียว (Failed to fetch) → ลองใหม่ 3 ครั้ง ห่าง 10 วิ ไม่ต้องรอรอบหน้า
async function fetchRetry(url, opt) {
  for (let i = 0; ; i++) {
    try { return await fetch(url, opt) } catch (e) { if (i >= 3) throw e; await sleep(10000) }
  }
}
async function postRows(c, platform, rows, dry) {
  const res = await fetchRetry(c.server.replace(/\/$/, '') + '/api/shopee-sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-sync-key': c.key },
    body: JSON.stringify({ rows, dry: !!dry, platform }),
  })
  const j = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`${platform}: ${j.error || `เว็บตอบ ${res.status}`}`)
  const n = (j.inserted?.length || 0) + (j.shipped?.length || 0) + (j.cancelled?.length || 0) + (j.dropoff?.length || 0)
  if (!dry) await logDay(platform === 'Tiktok' ? 'TikTok' : platform, dayKinds(j))
  return { n, j, msg: `${platform}${dry ? ' [ทดลอง ไม่ได้บันทึก]' : ''}: อ่าน ${rows.length} ใบ · ใหม่ ${j.inserted?.length || 0} · จัดส่งแล้ว ${j.shipped?.length || 0} · ยกเลิก ${j.cancelled?.length || 0} · drop-off ${j.dropoff?.length || 0}` }
}
// เปิดทีละแท็บสถานะ ให้ content.js อ่าน → คืนแถวทั้งหมด หรือ null ถ้าหลุดล็อกอิน
async function collect(tab, urls, waitMs) {
  buffer = new Map(); sawLogin = false; let loginHit = false
  for (const [url, ms] of urls.map(u => [u, waitMs(u)])) {
    await chrome.tabs.update(tab.id, { url })
    await waitLoaded(tab.id)
    await sleep(ms)
    // หน้าล็อกอินแวบเดียว (Shopee เด้งผ่าน accounts. ต่ออายุล็อกอินแล้วกลับเอง) ไม่นับว่าหลุด — ดูว่าแท็บยังค้างหน้าล็อกอินจริงไหม
    // ‼️ 16ธ.ค.69 เช็ก URL จริงด้วย: Shopee เด้งไปหน้าล็อกอินช้า (หลังเช็ก) → เดิมรีเซ็ต sawLogin ทิ้งทุกแท็บ แล้วรายงาน "ไม่เจอออเดอร์" แทน "หลุดล็อกอิน" (บอทเลยไม่รอล็อกอินเอง)
    const t = await chrome.tabs.get(tab.id).catch(() => null)
    if (!t || /signin|login|accounts\./i.test(t.url || '')) return null
    if (sawLogin && !buffer.size) loginHit = true
    sawLogin = false
    // Shopee "ที่ต้องจัดส่ง" อ่านครบทุกหน้า (หน้าละ 40)
    // ‼️ 20ธ.ค.69 "สำเร็จ"/"ทั้งหมด" เดิมอ่านแค่หน้าแรก (~1 วัน) → ใบที่ส่งถึง/ยกเลิกช้ากว่านั้นค้าง "รอดำเนินการ" ใน ERP → อ่าน 10 หน้า (~10 วัน)
    // ‼️ 24ธ.ค.69 TikTok "ยกเลิก"/"สำเร็จ" เดิมเห็นแค่ 20 ใบล่าสุด (เรียงตามวันสั่ง) → ใบเก่าที่เพิ่งโดนยกเลิกอัตโนมัติตกไป 4 ใบ → อ่านหลายหน้า (หน้าละ 20)
    const pages = /seller-th\.tiktok\.com.*tab=cancellation/.test(url) ? 10 : /seller-th\.tiktok\.com.*tab=completed/.test(url) ? 5 : /seller\.shopee\.co\.th.*type=toship/.test(url) ? 15 : /seller\.shopee\.co\.th.*type=(completed|all)\b/.test(url) ? 10 : 0
    if (pages) {
      for (let p = 0; p < pages; p++) {
        const r = await chrome.tabs.sendMessage(tab.id, { type: 'next-page' }).catch(() => null)
        if (!r || !r.ok) break
        await sleep(5000)
      }
    }
  }
  if (!buffer.size && (loginHit || sawLogin)) return null   // ไม่ได้ออเดอร์สักใบ + เคยเด้งหน้าล็อกอิน = หลุดล็อกอิน
  return [...buffer.values()]
}

// TikTok ปิดบังชื่อผู้ซื้อในรายการ → กดลูกตาเฉพาะใบใหม่ (ยังไม่มีใน donnaweb) ที่ต้องจัดส่ง แล้วจำชื่อไว้ ไม่กดซ้ำ
const TT_REVEAL_MAX = 10   // ต่อรอบ
async function fillTtNames(c, tab, rows) {
  const { ttNames = {} } = await chrome.storage.local.get('ttNames')
  for (const r of rows) if (!r.customerName && ttNames[r.orderNumber]) r.customerName = ttNames[r.orderNumber]
  const need = rows.filter(r => !r.customerName && !r.noInsert && r.orderStatus === 'ที่ต้องจัดส่ง')
  if (!need.length) return 0
  const chk = await postRows(c, 'Tiktok', need, true)   // ถามเว็บแบบทดลอง: ใบไหนยังไม่มี
  const nos = (chk.j.inserted || []).slice(0, TT_REVEAL_MAX)
  if (!nos.length) return 0
  await chrome.tabs.update(tab.id, { url: TT_URL('to_ship') })
  await waitLoaded(tab.id)
  await sleep(10000)
  const res = await chrome.tabs.sendMessage(tab.id, { type: 'tt-reveal', nos }).catch(() => null)
  const names = (res && res.names) || {}
  const keep = Object.entries({ ...ttNames, ...names }).slice(-300)
  await chrome.storage.local.set({ ttNames: Object.fromEntries(keep) })
  for (const r of rows) if (!r.customerName && names[r.orderNumber]) r.customerName = names[r.orderNumber]
  const got = Object.keys(names).length
  if (got < nos.length) await setStatus({ ttRevealMiss: nos.filter(n => !names[n]) })
  return got - nos.length   // ติดลบ = กดดูชื่อไม่สำเร็จบางใบ
}

// Shopee ใบกำกับภาษี: ข้อมูลอยู่แค่หน้ารายละเอียดออเดอร์ → เปิดดูใบที่ต้องจัดส่งทีละใบ (ใบละครั้ง จำผลไว้) ≤ SH_TAX_MAX ใบ/รอบ
// ผล: shTax[เลขคำสั่งซื้อ] = ข้อความ ('' = ไม่ได้ขอ) · ส่งไปกับแถวเป็น taxInvoice → donnaweb เติมช่องใบกำกับภาษีให้ (ไม่ทับที่แอดมินกรอก)
const SH_TAX_MAX = 10
async function fillShTax(tab, rows) {
  const { shTax = {} } = await chrome.storage.local.get('shTax')
  const need = rows.filter(r => /ต้องจัดส่ง/.test(r.orderStatus || '') && !(r.orderNumber in shTax)).slice(0, SH_TAX_MAX)
  for (const r of need) {
    const id = await chrome.tabs.sendMessage(tab.id, { type: 'sh-order-id', sn: r.orderNumber }).then(x => x && x.id).catch(() => null)
    if (!id) continue
    await chrome.tabs.update(tab.id, { url: `https://seller.shopee.co.th/portal/sale/order/${id}` })
    await waitLoaded(tab.id)
    let res = null
    for (let i = 0; i < 4; i++) {   // หน้ารายละเอียดเรนเดอร์ช้า รอจนหัวข้อออเดอร์ขึ้น
      await sleep(3000)
      res = await chrome.tabs.sendMessage(tab.id, { type: 'sh-tax' }).catch(() => null)
      if (res && (res.found || i >= 1)) break
    }
    if (res) shTax[r.orderNumber] = res.text || ''
  }
  const keep = Object.entries(shTax).slice(-1500)
  await chrome.storage.local.set({ shTax: Object.fromEntries(keep) })
  let n = 0
  for (const r of rows) if (shTax[r.orderNumber]) { r.taxInvoice = shTax[r.orderNumber]; n++ }
  return n
}

async function runSync() {
  if (running) return
  running = true
  const incomeJobs = []
  const alive = setInterval(() => chrome.runtime.getPlatformInfo(), 20000)   // กัน Chrome ปิด service worker ระหว่างรอนาน
  chrome.storage.local.set({ syncRunning: Date.now() })
  const msgs = []
  let bad = false, dryAny = false, total = 0, loggedOut = false
  try {
    const c = await cfg()
    if (!c.key) { badge('!', '#d97706'); await setStatus({ ok: false, msg: 'ยังไม่ได้ใส่กุญแจ (SHOPEE_SYNC_KEY) ในหน้าตั้งค่า' }); return }
    // เครื่อง/ชุดที่เปิดแค่บอท FlowAccount → ไม่ต้องเปิดแท็บ Seller Center เลย
    if (c.shopee === false && !c.tiktok && !c.lazada && !c.line) { await setStatus({ ok: true, msg: 'ปิดดึงออเดอร์ทุกเจ้า (ใช้แค่บอท FlowAccount)' }); return }
    let tab = await getTab()

    // ── Shopee ──
    const shUrls = TABS.map(ORDER_URL), shWait = u => (/type=toship/.test(u) ? 20000 : 10000)   // toship ต้องรอกดตัวกรอง "ทั้งหมด"
    // ปิดดึง Shopee ได้ในหน้าตั้งค่า (เครื่องทดสอบที่ใช้แค่บอท FlowAccount)
    let rows = c.shopee === false ? [] : await collect(tab, shUrls, shWait)
    // ‼️ 16ธ.ค.69 เปิด Chrome นานๆ แล้ว Seller Center ค้าง (โหลดไม่จบ ต้องปิดเปิด Chrome) → บอทแก้เอง
    //   ขั้น 1 ปิดแท็บเดิมเปิดแท็บใหม่ · ขั้น 2 ล้าง service worker/cache ของ Shopee (ไม่แตะคุกกี้ ล็อกอินยังอยู่) · ยังค้าง → แจ้ง Telegram
    let stuck = false
    if (c.shopee !== false && rows && !rows.length) {
      tab = await freshTab(tab); rows = await collect(tab, shUrls, shWait)
      if (rows && !rows.length) { await clearShopeeCache(); tab = await freshTab(tab); rows = await collect(tab, shUrls, shWait) }
      stuck = !!rows && !rows.length
    }
    await stuckAlert(c, stuck)
    if (rows === null && await waitLeaveLogin(tab.id)) rows = await collect(tab, shUrls, shWait)   // บอทล็อกอินผ่าน → อ่านใหม่รอบนี้เลย
    if (c.shopee === false) { /* ปิดไว้ */ } else if (rows === null) {
      bad = true; loggedOut = true; msgs.push('Shopee หลุดล็อกอิน — บอทลองเข้าเองแล้ว ถ้ามี OTP/จิ๊กซอว์ ต้องให้คนกดเอง')
      notify('login', 'Shopee หลุดล็อกอิน', 'เปิดแท็บ Shopee ที่ปักหมุดไว้ แล้วล็อกอิน/ลากจิ๊กซอว์ให้หน่อย บอทจะทำงานต่อเอง')
      await loginAlert(c, 'Shopee', true, 'บอทลองเข้าเองแล้วไม่ผ่าน (อาจติด OTP / จิ๊กซอว์ / รหัสผิด)')
      await plat('Shopee', 'down', 'หลุดล็อกอิน — บอทลองเข้าเองแล้วไม่ผ่าน (อาจติด OTP / จิ๊กซอว์ / รหัสผิด)')
    } else if (!rows.length) {
      await loginAlert(c, 'Shopee', false)
      if (stuck) notify('stuck', 'Shopee Seller Center ค้าง', 'บอทเปิดแท็บใหม่+ล้าง cache แล้วยังโหลดไม่ขึ้น — ปิด Chrome ทั้งหมดแล้วเปิดใหม่')
      bad = true; msgs.push('Shopee: ไม่เจอออเดอร์ในหน้า Seller Center (หน้าอาจโหลดไม่ทัน หรือ Shopee เปลี่ยนรูปแบบข้อมูล)')
      await plat('Shopee', 'warn', stuck ? 'Seller Center ค้าง — บอทเปิดแท็บใหม่+ล้าง cache แล้วยังไม่ขึ้น ต้องปิดเปิด Chrome' : 'ไม่เจอออเดอร์ในหน้า (หน้าอาจโหลดไม่ทัน)')
    } else {
      await loginAlert(c, 'Shopee', false)
      try {
        const taxN = await fillShTax(tab, rows).catch(() => 0)
        const r = await postRows(c, 'Shopee', rows, c.dry)
        if (taxN) r.msg += ` · ใบกำกับ ${r.j.taxed?.length || 0}`
        msgs.push(r.msg); total += r.n; dryAny = dryAny || !!c.dry
        await plat('Shopee', 'ok', r.msg.replace(/^Shopee:? ?/, ''))
        await queueLine(r.j.cancelNotes)
        chrome.notifications.clear('login')
        await setStatus({ sample: rows.slice(0, 5), result: r.j })
      } catch (e) { bad = true; msgs.push('ส่งเข้า donnaweb ไม่สำเร็จ: ' + (e && e.message || e)); await plat('Shopee', 'warn', 'ส่งเข้า donnaweb ไม่สำเร็จ: ' + (e && e.message || e)) }
      await maybeReport(c, tab, false)
      incomeJobs.push(['Shopee', c.dry])
    }

    // ── TikTok / Lazada (เปิดในหน้าตั้งค่า) ──
    const extra = [
      { on: c.tiktok, platform: 'Tiktok', label: 'TikTok', urls: TT_TABS.map(TT_URL), dry: c.ttDry, site: 'seller-th.tiktok.com' },
      { on: c.lazada, platform: 'Lazada', label: 'Lazada', urls: LZ_TABS.map(LZ_URL), dry: c.lzDry, site: 'sellercenter.lazada.co.th' },
    ]
    for (const x of extra.filter(x => x.on)) {
      let got = await collect(tab, x.urls, () => 12000)
      if (got === null && await waitLeaveLogin(tab.id)) got = await collect(tab, x.urls, () => 12000)   // บอทล็อกอินผ่าน → อ่านใหม่รอบนี้เลย
      const nid = `${x.platform}-login`
      if (got === null) {
        const pre = x.platform === 'Tiktok' ? 'tt' : 'lz'
        const cred = await chrome.storage.local.get([pre + 'User', pre + 'Pass'])
        bad = true; loggedOut = true; msgs.push(cred[pre + 'User'] && cred[pre + 'Pass']
          ? `${x.label} หลุดล็อกอิน — บอทลองเข้าเองแล้วไม่ผ่าน (ติด OTP / สไลด์ยืนยัน / รหัสผิด) ต้องให้คนล็อกอินเอง`
          : `${x.label} หลุดล็อกอิน — ยังไม่ได้ใส่อีเมล/รหัส ${x.label} ในหน้าตั้งค่า บอทเลยล็อกอินเองไม่ได้`)
        notify(nid, `${x.label} หลุดล็อกอิน`, `เปิดแท็บที่ปักหมุดไว้ ไปที่ ${x.site} แล้วล็อกอินให้หน่อย`)
        await loginAlert(c, x.label, true, cred[pre + 'User'] && cred[pre + 'Pass'] ? 'บอทลองเข้าเองแล้วไม่ผ่าน (อาจติด OTP / สไลด์ยืนยัน / รหัสผิด)' : 'ยังไม่ได้ใส่อีเมล/รหัสในหน้าตั้งค่าบอท')
        await plat(x.label, 'down', cred[pre + 'User'] && cred[pre + 'Pass'] ? 'หลุดล็อกอิน — บอทลองเข้าเองแล้วไม่ผ่าน (อาจติด OTP / สไลด์ยืนยัน / รหัสผิด)' : 'หลุดล็อกอิน — ยังไม่ได้ใส่อีเมล/รหัสในหน้าตั้งค่า')
        continue
      }
      chrome.notifications.clear(nid)
      await loginAlert(c, x.label, false)
      if (!got.length) { msgs.push(`${x.label}: ไม่เจอออเดอร์ในหน้า (ยังไม่มีออเดอร์ / หน้าโหลดไม่ทัน / เว็บเปลี่ยนรูปแบบข้อมูล)`); await plat(x.label, 'ok', 'ล็อกอินอยู่ · ไม่มีออเดอร์ในหน้า'); continue }
      try {
        if (x.platform === 'Tiktok') {
          const { ttNames: before = {} } = await chrome.storage.local.get('ttNames')
          const d = await fillTtNames(c, tab, got).catch(e => { msgs.push('TikTok: ดูชื่อผู้ซื้อสะดุด ' + (e && e.message || e)); return 0 })
          const { ttNames: after = {} } = await chrome.storage.local.get('ttNames')
          const n = Object.keys(after).length - Object.keys(before).length
          if (n > 0) msgs.push(`TikTok: ดูชื่อผู้ซื้อใบใหม่ ${n} ใบ`)
          if (d < 0) msgs.push(`TikTok: ดูชื่อไม่สำเร็จ ${-d} ใบ (เว้นชื่อว่าง)`)
        }
        const r = await postRows(c, x.platform, got, x.dry)
        msgs.push(r.msg); total += r.n; dryAny = dryAny || !!x.dry
        await plat(x.label, 'ok', r.msg.replace(/^\w+:? ?/, ''))
        await queueLine(r.j.cancelNotes)
        await setStatus({ [`sample_${x.platform}`]: got.slice(0, 5), [`result_${x.platform}`]: r.j })
        incomeJobs.push([x.platform, x.dry])
      } catch (e) { bad = true; msgs.push('ส่งเข้า donnaweb ไม่สำเร็จ: ' + (e && e.message || e)); await plat(x.label, 'warn', 'ส่งเข้า donnaweb ไม่สำเร็จ: ' + (e && e.message || e)) }
    }
    lineDown = false
    const lined = await runLine(c, tab, msgs).catch(e => { msgs.push('LINE สะดุด: ' + (e && e.message || e)); return true })
    // รายรับทำท้ายสุด — เดิมทำกลางรอบ ย้อนหลังนานจน Chrome ปิดบอทกลางทาง TikTok/Lazada/LINE ไม่ได้ทำ (14ธ.ค.69)
    await setStatus({ ok: !bad, dry: dryAny, msg: msgs.join('\n') + '\nกำลังอ่านรายรับ…' })
    for (const [pf, dry] of incomeJobs) {
      const inc = await maybeIncome(c, tab, pf, dry).catch(e => `${pf} รายรับสะดุด: ` + (e && e.message || e))
      if (inc) msgs.push(inc)
    }
    if (extra.some(x => x.on) || lined || incomeJobs.length) await chrome.tabs.update(tab.id, { url: ORDER_URL(TABS[0]) })   // กลับหน้า Shopee ไว้

    // หลุดล็อกอิน → ลองรอบใหม่ใน 3 นาที (ไม่ต้องรอรอบปกติ 15 นาที) จนกว่าจะเข้าได้
    if (lineDown) loggedOut = true
    if (loggedOut) { chrome.alarms.create('sync-retry', { delayInMinutes: 3 }); msgs.push('จะลองล็อกอินใหม่อีกใน 3 นาที') }
    badge(bad ? 'ERR' : (dryAny ? 'ทด' : (total ? String(total) : '')), bad ? '#dc2626' : (dryAny ? '#6b7280' : '#16a34a'))
    await setStatus({ ok: !bad, dry: dryAny, msg: msgs.join('\n') })
  } catch (e) {
    badge('ERR', '#dc2626')
    await setStatus({ ok: false, msg: 'บอทสะดุด: ' + (e && e.message || e) })
  } finally {
    running = false; clearInterval(alive)
    chrome.storage.local.remove('syncRunning')
    heartbeat()
  }
}
// ส่งสัญญาณ "ยังทำงานอยู่" ให้ donnaweb ทุกจบรอบ (ตาราง bot_heartbeat) → หน้าเว็บ donna-shift ใช้ดูว่าบอทเครื่องร้านยังเดินไหม
async function heartbeat() {
  try {
    const c = await cfg(), { status = {} } = await chrome.storage.local.get('status')
    if (!c.key || !c.server) return
    await fetch(c.server.replace(/\/$/, '') + '/api/shopee-sync', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-sync-key': c.key },
      body: JSON.stringify({ heartbeat: { bot: 'shopee-sync', version: chrome.runtime.getManifest().version, ok: status.ok !== false, msg: String(status.msg || '').slice(0, 500) } }),
    })
  } catch {}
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
    if (!c.dry) await logDay('Shopee', dayKinds(j))
    await queueLine(j.cancelNotes)   // ส่งเข้า LINE รอบ 15 นาทีถัดไป
    await setReport(`${c.dry ? '[ทดลอง ไม่ได้บันทึก] ' : ''}อ่าน ${j.seen || 0} ใบ · ใหม่ ${j.inserted?.length || 0} · จัดส่งแล้ว ${j.shipped?.length || 0} · ยกเลิก ${j.cancelled?.length || 0} · drop-off ${j.dropoff?.length || 0} · แก้วันชำระ ${j.dated?.length || 0}`)
  } catch (e) {
    await setReport('ส่งรายงานเข้า donnaweb ไม่สำเร็จ: ' + (e && e.message || e))
  }
}

// รายรับรายออเดอร์ → ราคาในออเดอร์ = เงินเข้าร้านจริง (หลังหักค่าธรรมเนียม) แทนให้แอดมินกรอก — ทั้ง Shopee / TikTok / Lazada
// แต่ละเจ้าชั่วโมงละครั้ง ย้อน 30 วัน · หลังอัปเดตใหม่: ย้อนหลังทีละ 60 วันทุกรอบ (15 นาที) จนครบ 400 วัน แล้วค่อยเป็นรายชั่วโมง
const INCOME_EVERY_MIN = 60, INCOME_BACK_DAYS = 400, INCOME_STEP = 20
const INCOME_HOME = { Shopee: () => ORDER_URL(TABS[0]), Tiktok: () => TT_URL(TT_TABS[0]), Lazada: () => LZ_URL(LZ_TABS[0]) }
const INCOME_HOST = { Shopee: /seller\.shopee\.co\.th/, Tiktok: /seller-th\.tiktok\.com/, Lazada: /sellercenter\.lazada\.co\.th/ }
async function maybeIncome(c, tab, platform, dry) {
  const kLast = 'incomeLast_' + platform, kBack = 'incomeBack_' + platform
  const st = await chrome.storage.local.get([kLast, kBack])
  const back = st[kBack] || 0   // ย้อนหลังไปแล้วกี่วัน
  const filling = back < INCOME_BACK_DAYS
  if (!filling && Date.now() - (st[kLast] || 0) < INCOME_EVERY_MIN * 60_000) return ''
  const from = filling ? back : 0, to = filling ? Math.min(INCOME_BACK_DAYS, back + INCOME_STEP) : 30
  const cur = (await chrome.tabs.get(tab.id)).url || ''
  if (!INCOME_HOST[platform].test(cur) || /login|signin|register/i.test(cur)) {
    await chrome.tabs.update(tab.id, { url: INCOME_HOME[platform]() }); await waitLoaded(tab.id); await sleep(8000)
  }
  const got = await chrome.tabs.sendMessage(tab.id, { type: 'income', from, to }).catch(e => ({ error: String(e && e.message || e) }))
  if (!got || got.error) return `${platform} รายรับ: ${(got && got.error) || 'ไม่ตอบ'}`
  const rows = got.rows || []
  let priced = 0, netted = 0
  for (let i = 0; i < rows.length; i += 300) {
    const res = await fetchRetry(c.server.replace(/\/$/, '') + '/api/shopee-sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-sync-key': c.key },
      body: JSON.stringify({ income: rows.slice(i, i + 300), platform, dry: !!dry }),
    })
    const j = await res.json().catch(() => ({}))
    if (!res.ok) return `${platform} รายรับ: ส่งเข้า donnaweb ไม่สำเร็จ ${j.error || res.status}`
    priced += j.priced || 0; netted += j.netted || 0
  }
  if (!dry) await chrome.storage.local.set({ [kLast]: Date.now(), ...(filling ? { [kBack]: to } : {}) })
  return `${platform} รายรับ${dry ? ' [ทดลอง]' : ''} (${filling ? `ย้อนหลัง ${from}–${to}` : `${to}`} วัน): อ่าน ${rows.length} · แก้ราคา ${priced} · ยอดโอนแล้ว ${netted}`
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
    // นับเฉพาะแท็บบอท — แท็บอื่นที่คนในร้านเปิด (Shopee/TikTok/Lazada) ไปหน้าล็อกอิน ไม่เกี่ยว
    chrome.storage.local.get('tabId').then(({ tabId }) => { if (!tabId || sender.tab?.id === tabId) sawLogin = true })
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


// FlowAccount: ดึงใบเสนอราคา/เช็กใบเสร็จ (flow.js)
importScripts('flow.js')
