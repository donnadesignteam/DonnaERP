// หน้าแชท LINE OA (chat.line.biz) — ตอบกลับโพสต์ออเดอร์ในกลุ่มเมื่อบอทเจอใบยกเลิก
// ขั้นตอน (ทดลองกับหน้าจริง 9 ธ.ค. 69): ปุ่ม "ค้นหา" หัวห้อง → พิมพ์เลขออเดอร์ → รายการผล (ใหม่ → เก่า)
//   → กดผลเก่าสุดที่ไม่ใช่ข้อความยกเลิก (= โพสต์ออเดอร์ต้นฉบับ) → ห้องเลื่อนไปที่ข้อความ
//   → ชี้ข้อความ → ปุ่ม … → "ตอบกลับ" → ใส่ข้อความในช่องพิมพ์ (textarea ใน shadow ของ <textarea-ex>) → ปุ่ม "ส่ง"
// ข้อความแจ้งยกเลิกของใบนี้มีอยู่แล้ว (แอดมินแจ้งเอง/บอทเคยแจ้ง) → ไม่ส่งซ้ำ
// หาโพสต์ต้นฉบับไม่เจอ → ส่งเป็นข้อความธรรมดา (ไม่ตอบกลับ)
// plain = กลุ่มแอดมิน (10ธ.ค.69): ส่งข้อความธรรมดาเลย ไม่ตอบกลับโพสต์ (ยังค้นเลขออเดอร์กันส่งซ้ำ)
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const vis = (e) => !!e && e.getBoundingClientRect().width > 0
async function waitFor(fn, ms = 8000) {
  for (let t = 0; t < ms; t += 250) { const v = fn(); if (v) return v; await sleep(250) }
  return null
}
const bubbleText = (b) => (b.querySelector('.chat-item-text') || {}).innerText || ''
function setText(el, v) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v)
  el.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
}
function enter(el) {
  for (const type of ['keydown', 'keypress', 'keyup']) el.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }))
}

async function lineReply({ no, text, dry, plain }) {
  const box = await waitFor(() => { const t = document.querySelector('textarea-ex'); return t && t.shadowRoot && t.shadowRoot.querySelector('textarea') }, 15000)
  if (!box) return { ok: false, err: 'ไม่เจอช่องพิมพ์ (หลุดล็อกอิน LINE OA หรือลิงก์ห้องแชทผิด)' }

  // 1) ค้นเลขออเดอร์ในห้อง
  const link = [...document.querySelectorAll('a')].find(a => a.textContent.trim() === 'ค้นหา')
  if (link) link.click()
  const q = await waitFor(() => document.querySelector('input[placeholder="ค้นหาข้อความ"]'))
  if (!q) return { ok: false, err: 'ไม่เจอช่องค้นหาข้อความ' }
  q.focus(); setText(q, no); await sleep(300); enter(q)
  const items = (await waitFor(() => { const l = [...document.querySelectorAll('.sub-header .list-group a.list-group-item')]; return l.length ? l : null }, 6000)) || []
  if (items.some(a => /ยกเลิก/.test(a.innerText) && a.innerText.includes(no))) return { ok: true, skipped: 'มีคนแจ้งยกเลิกใบนี้ในกลุ่มแล้ว' }

  // 2) ไปที่โพสต์ต้นฉบับ แล้วกดตอบกลับ
  let replied = false
  const orig = plain ? null : items.filter(a => a.innerText.includes(no) && !/ยกเลิก/.test(a.innerText)).pop()
  if (orig) {
    orig.click()
    const b = await waitFor(() => [...document.querySelectorAll('.chat-body')].find(x => bubbleText(x).includes(no) && !/ยกเลิก/.test(bubbleText(x))), 8000)
    if (b) {
      b.scrollIntoView({ block: 'center' }); await sleep(400)
      for (const t of ['mouseenter', 'mouseover', 'mousemove']) for (const el of [b, b.querySelector('.chat-main')]) el && el.dispatchEvent(new MouseEvent(t, { bubbles: t !== 'mouseenter' }))
      await sleep(300)
      const tog = b.querySelector('.chat-sub .dropdown-toggle')
      if (tog) {
        tog.click()
        const it = await waitFor(() => [...document.querySelectorAll('.dropdown-menu.show a.dropdown-item')].find(a => a.textContent.trim() === 'ตอบกลับ'), 3000)
        if (it) { it.click(); replied = !!(await waitFor(() => { const r = document.querySelector('.chat-reply'); return r && r.innerText.includes(no) }, 3000)) }
      }
    }
  }

  // 3) พิมพ์แล้วส่ง
  box.focus(); setText(box, text); await sleep(400)
  if (dry) {   // ทดสอบ: ไม่ส่ง ล้างทิ้ง
    setText(box, '')
    const x = document.querySelector('.chat-reply a.btn'); if (x) x.click()
    return { ok: true, dry: true, replied, found: !!orig }
  }
  const send = [...document.querySelectorAll('input.btn-primary, button.btn-primary')].find(e => (e.value || e.textContent || '').trim() === 'ส่ง' && vis(e))
  if (send) send.click(); else enter(box)
  const sent = await waitFor(() => box.value === '', 5000)
  return sent ? { ok: true, replied } : { ok: false, err: 'กดส่งแล้วข้อความไม่ออก' }
}

chrome.runtime.onMessage.addListener((m, _s, reply) => {
  if (m.type === 'line-ping') {   // แวะหน้าแชทกันหลุดล็อกอิน: ยังล็อกอินอยู่ไหม (มีช่องพิมพ์ในห้อง)
    waitFor(() => { const t = document.querySelector('textarea-ex'); return t && t.shadowRoot && t.shadowRoot.querySelector('textarea') }, 15000).then(b => reply({ ok: !!b }))
    return true
  }
  if (m.type !== 'line-reply') return
  lineReply(m).then(reply, e => reply({ ok: false, err: String(e && e.message || e) }))
  return true
})
