// ดักคำตอบ API ออเดอร์ที่หน้า Seller Center โหลดเอง (ไม่ยิงเพิ่ม) แล้วส่งต่อให้ content.js
(() => {
  // Shopee: /api/vN/order/... · TikTok: /api/fulfillment/order/list · Lazada: mtop.lazada.seller.order.query.list
  const want = (u) => /\/api\/v\d+\/order\/|\/api\/fulfillment\/order\/list|mtop\.lazada\.seller\.order\.query\.list/.test(String(u || ''))
  // TikTok แสดงหน้าละ 20 ใบ → ขอหน้าละ 100 (แค่อ่าน ไม่ได้แก้อะไรในร้าน) ให้เห็นทุกใบที่ต้องจัดส่งในหน้าแรก
  const TT_LIST = /\/api\/fulfillment\/order\/list/
  const bigPage = (body) => {
    try { const j = JSON.parse(body); if (j && typeof j.count === 'number' && j.count < 100 && !j.offset) { j.count = 100; return JSON.stringify(j) } } catch (_) {}
    return body
  }
  const send = (url, text) => {
    try {
      let t = String(text || '').trim()
      const m = t.match(/^[\w$.]+\(([\s\S]*)\)\s*;?$/)   // mtop ของ Lazada บางครั้งตอบแบบ JSONP
      if (m) t = m[1]
      window.postMessage({ __donnaShopee: 1, url: String(url).split('?')[0], data: JSON.parse(t) }, location.origin)
    } catch (_) {}
  }
  const of = window.fetch
  window.fetch = async function (input, init) {
    try {
      const u = typeof input === 'string' ? input : input && input.url
      if (TT_LIST.test(String(u || '')) && init && typeof init.body === 'string') arguments[1] = { ...init, body: bigPage(init.body) }
    } catch (_) {}
    const res = await of.apply(this, arguments)
    try {
      const url = typeof input === 'string' ? input : input && input.url
      if (want(url)) res.clone().text().then(t => send(url, t)).catch(() => {})
    } catch (_) {}
    return res
  }
  const oo = XMLHttpRequest.prototype.open
  const os = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.send = function (body) {
    if (this.__ttList && typeof body === 'string') arguments[0] = bigPage(body)
    return os.apply(this, arguments)
  }
  XMLHttpRequest.prototype.open = function (m, url) {
    this.__ttList = TT_LIST.test(String(url || ''))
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
