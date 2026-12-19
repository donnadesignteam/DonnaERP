const F = ['server', 'key', 'every', 'user', 'pass', 'ttUser', 'ttPass', 'lzUser', 'lzPass', 'flowUser', 'flowPass', 'lineUrl']
const $ = (id) => document.getElementById(id)
// ช่องตั้งค่าโหลดครั้งเดียวตอนเปิด — ถ้าโหลดซ้ำทุกครั้งที่บอทเขียนสถานะ ค่าที่ติ๊กแต่ยังไม่กดบันทึกจะเด้งกลับ (บั๊ก 8 ธ.ค. 69)
async function loadForm() {
  const s = await chrome.storage.local.get([...F, 'dry', 'tiktok', 'ttDry', 'lazada', 'lzDry', 'line', 'flow', 'shopee'])
  $('server').value = s.server || 'https://donna-erp.vercel.app'
  $('key').value = s.key || ''
  $('every').value = s.every || 15
  $('user').value = s.user || ''
  $('pass').value = s.pass || ''
  for (const k of ['ttUser', 'ttPass', 'lzUser', 'lzPass', 'flowUser', 'flowPass']) $(k).value = s[k] || ''
  $('dry').checked = s.dry !== false
  $('shopee').checked = s.shopee !== false
  $('tiktok').checked = !!s.tiktok
  $('ttDry').checked = s.ttDry !== false
  $('lazada').checked = !!s.lazada
  $('flow').checked = !!s.flow
  $('lzDry').checked = s.lzDry !== false
  $('line').checked = !!s.line
  $('lineUrl').value = s.lineUrl || ''
  $('lineAdminUrls').value = s.lineAdminUrls || ''
}
// สถานะ/รายงาน/ข้อมูลดิบ อัปเดตตามบอทได้ตลอด
async function loadStatus() {
  const s = await chrome.storage.local.get(['status', 'raws', 'report'])
  const st = s.status
  if (st) {
    $('status').textContent = `${new Date(st.at).toLocaleString('th-TH')}\n${st.msg}`
    $('status').className = st.ok ? 'ok' : 'bad'
    $('sample').textContent = JSON.stringify(st.sample || [], null, 1)
  }
  if (s.report) $('report').textContent = `รายงานรายวัน (เที่ยงคืน): ${new Date(s.report.at).toLocaleString('th-TH')}
${s.report.msg}`
  $('raw').textContent = Object.entries(s.raws || {}).map(([u, r]) => `${u} [${r.tab}] อ่านได้ ${r.count} ใบ\n${r.raw.slice(0, 3000)}`).join('\n\n')
}
$('save').onclick = async () => {
  await chrome.storage.local.set({
    server: $('server').value.trim(), key: $('key').value.trim(), every: Number($('every').value) || 15,
    user: $('user').value.trim(), pass: $('pass').value, dry: $('dry').checked, tiktok: $('tiktok').checked, ttDry: $('ttDry').checked, lazada: $('lazada').checked, lzDry: $('lzDry').checked, lastLoginTry: 0,
    ttUser: $('ttUser').value.trim(), ttPass: $('ttPass').value, lzUser: $('lzUser').value.trim(), lzPass: $('lzPass').value, ttLoginTry: 0, lzLoginTry: 0,
    flowUser: $('flowUser').value.trim(), flowPass: $('flowPass').value, flowLoginTry: 0,
    flow: $('flow').checked, shopee: $('shopee').checked, line: $('line').checked, lineUrl: $('lineUrl').value.trim(), lineAdminUrls: $('lineAdminUrls').value.trim(),
  })
  await chrome.runtime.sendMessage({ type: 'reschedule' })
  $('save').textContent = 'บันทึกแล้ว ✓'; setTimeout(() => ($('save').textContent = 'บันทึก'), 1500)
}
$('now').onclick = async () => { await chrome.runtime.sendMessage({ type: 'sync-now' }); $('status').textContent = 'กำลังดึง… (ประมาณ 1 นาที)' }
$('reportNow').onclick = async () => { await chrome.runtime.sendMessage({ type: 'report-now' }); $('report').textContent = 'กำลังโหลดรายงาน… (1–3 นาที)' }
chrome.storage.onChanged.addListener(loadStatus)
loadForm(); loadStatus()

// เลขเวอร์ชันข้างหัวข้อ — ดูได้เลยว่าเครื่องร้านลงตัวไหนอยู่
{ const v = document.getElementById('ver'); if (v) v.textContent = 'v' + chrome.runtime.getManifest().version }
