// ดักคำตอบ API ออเดอร์ที่หน้า Seller Center โหลดเอง (ไม่ยิงเพิ่ม) แล้วส่งต่อให้ content.js
(() => {
  const want = (u) => /\/api\/v\d+\/order\//.test(String(u || ''))
  const send = (url, text) => {
    try { window.postMessage({ __donnaShopee: 1, url: String(url).split('?')[0], data: JSON.parse(text) }, location.origin) } catch (_) {}
  }
  const of = window.fetch
  window.fetch = async function (input, init) {
    const res = await of.apply(this, arguments)
    try {
      const url = typeof input === 'string' ? input : input && input.url
      if (want(url)) res.clone().text().then(t => send(url, t)).catch(() => {})
    } catch (_) {}
    return res
  }
  const oo = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function (m, url) {
    if (want(url)) this.addEventListener('load', () => { try { send(url, this.responseText) } catch (_) {} })
    // รายงานรายวัน: ไฟล์ xlsx ที่หน้าเว็บโหลดตอนกด "ดาวน์โหลด" ในประวัติการดาวน์โหลด → ส่งเป็น base64 ให้ content.js
    if (/\/api\/v\d+\/settings\/download_report/.test(String(url || ''))) {
      this.addEventListener('load', () => {
        try {
          const r = this.response
          const blob = r instanceof Blob ? r : new Blob([r instanceof ArrayBuffer ? r : String(this.responseText || '')])
          const fr = new FileReader()
          fr.onload = () => window.postMessage({ __donnaShopee: 2, b64: String(fr.result).split(',')[1] || '', size: blob.size }, location.origin)
          fr.readAsDataURL(blob)
        } catch (_) {}
      })
    }
    return oo.apply(this, arguments)
  }
  // ตอนบอทโหลดรายงาน ไม่ต้องเซฟไฟล์ลงเครื่องร้านทุกวัน (content.js เปิดธงนี้ชั่วคราว)
  let quiet = 0
  window.addEventListener('message', (e) => { if (e.source === window && e.data && e.data.__donnaQuietDl) quiet = Date.now() + 5 * 60_000 })
  const ac = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function () {
    if (Date.now() < quiet && /^blob:/.test(this.href) && /\.xlsx$/i.test(this.download || '')) return
    return ac.apply(this, arguments)
  }
})()
