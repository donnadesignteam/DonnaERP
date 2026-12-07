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
    return oo.apply(this, arguments)
  }
})()
