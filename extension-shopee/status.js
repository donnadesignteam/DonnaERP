// หน้าสถานะบอท (popup ของ extension) — อ่าน plats ที่ background.js บันทึกไว้แต่ละรอบ
const SITES = {
  'Shopee': { on: c => c.shopee !== false, url: 'https://seller.shopee.co.th/portal/sale/order' },
  'TikTok': { on: c => !!c.tiktok, url: 'https://seller-th.tiktok.com/order' },
  'Lazada': { on: c => !!c.lazada, url: 'https://sellercenter.lazada.co.th/apps/order/list' },
  'LINE OA': { on: c => !!c.line, url: 'https://chat.line.biz/' },
  'FlowAccount': { on: c => !!c.flow, url: 'https://advance.flowaccount.com/' },
}
const ST = { ok: 'ปกติ', down: 'หลุดล็อกอิน', warn: 'มีปัญหา', none: 'ยังไม่มีข้อมูล' }
const esc = s => String(s || '').replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]))
function ago(iso) {
  if (!iso) return ''
  const m = Math.round((Date.now() - new Date(iso)) / 60000)
  const t = new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
  return `เช็กล่าสุด ${t} น. (${m < 1 ? 'เมื่อกี้' : m < 60 ? m + ' นาทีก่อน' : Math.floor(m / 60) + ' ชม.ก่อน'})`
}

async function render() {
  const c = await chrome.storage.local.get(null)
  const plats = c.plats || {}
  const list = Object.entries(SITES).filter(([, s]) => s.on(c))
  let down = 0, warn = 0
  document.getElementById('cards').innerHTML = list.map(([name, s]) => {
    const p = plats[name] || {}
    let state = p.state || 'none'
    // ไม่ได้เช็กนานเกิน 45 นาที = น่าสงสัย (บอทไม่ได้รัน / Chrome ปิด)
    if (state === 'ok' && p.at && Date.now() - new Date(p.at) > 45 * 60000) state = 'warn'
    if (state === 'down') down++; else if (state === 'warn') warn++
    const stale = state === 'warn' && p.state === 'ok' ? 'ไม่ได้เช็กนานเกิน 45 นาที (บอทอาจไม่ได้ทำงาน)' : ''
    return `<div class="card ${state}"><div class="head"><span class="dot"></span><span class="name">${esc(name)}</span><span class="st">${ST[state]}</span></div>
      <div class="msg">${esc(stale || p.msg)}</div><div class="when">${ago(p.at)}</div>
      ${state === 'down' ? `<button class="red" data-url="${s.url}">เปิดหน้าล็อกอิน ${esc(name)}</button>` : ''}</div>`
  }).join('') || '<div class="card none">ยังไม่ได้เปิดใช้บอทเจ้าไหน — กด "ตั้งค่า"</div>'
  const sum = document.getElementById('sum')
  sum.className = 'sum ' + (down ? 'bad' : warn ? 'warn' : 'ok')
  sum.textContent = down ? `🔴 หลุดล็อกอิน ${down} เจ้า — กดปุ่มแดงแล้วล็อกอินให้หน่อย` : warn ? `🟡 มีปัญหา ${warn} เจ้า` : '🟢 ทุกอย่างปกติ'
  document.getElementById('run').textContent = c.syncRunning && Date.now() - c.syncRunning < 15 * 60000 ? '⏳ บอทกำลังดึงออเดอร์อยู่…' : ''
  document.querySelectorAll('button[data-url]').forEach(b => b.onclick = () => chrome.tabs.create({ url: b.dataset.url }))
}

// ── สรุปรายวัน ──
const KIND = { new: 'ออเดอร์ใหม่', shipped: 'จัดส่งแล้ว', cancelled: 'ยกเลิก', dropoff: 'drop-off', line: 'แจ้งยกเลิกเข้า LINE' }
let pick = null
function dayLabel(k, i) {
  if (i === 0 && k === todayKey()) return 'วันนี้'
  const d = new Date(k + 'T00:00'); return d.toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short' })
}
function todayKey() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
async function renderDays() {
  const { days = {} } = await chrome.storage.local.get('days')
  const keys = [...new Set([todayKey(), ...Object.keys(days)])].sort().reverse()
  if (!pick || !keys.includes(pick)) pick = keys[0]
  const chips = document.getElementById('chips')
  chips.innerHTML = keys.map((k, i) => `<button class="chip${k === pick ? ' on' : ''}" data-k="${k}">${dayLabel(k, i)}</button>`).join('')
  chips.querySelectorAll('button').forEach(b => b.onclick = () => { pick = b.dataset.k; renderDays() })
  const d = days[pick] || {}
  const rows = Object.entries(d).map(([name, kinds]) => {
    const parts = Object.entries(KIND).filter(([k]) => kinds[k]?.length)
    return `<div class="drow"><b>${esc(name)}</b>${parts.map(([k, l]) => `<span class="num">${l} <b style="min-width:0">${kinds[k].length}</b></span>`).join('')}
      <details><summary>ดูเลขออเดอร์</summary>${parts.map(([k, l]) => `${l}: ${kinds[k].map(esc).join(', ')}`).join('<br>')}</details></div>`
  })
  document.getElementById('day').innerHTML = rows.join('') || '<div class="drow" style="color:#a3a3a3">ยังไม่มีอะไรอัปเดต</div>'
}
chrome.storage.onChanged.addListener(renderDays)
renderDays()

document.getElementById('opt').onclick = () => chrome.runtime.openOptionsPage()
document.getElementById('full').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('status.html?full=1') })
document.getElementById('now').onclick = async (e) => {
  e.target.disabled = true; e.target.textContent = 'สั่งดึงแล้ว…'
  await chrome.runtime.sendMessage({ type: 'sync-now' }).catch(() => {})
  setTimeout(() => { e.target.disabled = false; e.target.textContent = 'ดึงเดี๋ยวนี้' }, 3000)
}
if (location.search.includes('full')) { document.body.classList.add('full'); document.getElementById('full').style.display = 'none' }
chrome.storage.onChanged.addListener(render)
setInterval(render, 30000)
render()

// เลขเวอร์ชันข้างหัวข้อ — ดูได้เลยว่าเครื่องร้านลงตัวไหนอยู่
{ const v = document.getElementById('ver'); if (v) v.textContent = 'v' + chrome.runtime.getManifest().version }
