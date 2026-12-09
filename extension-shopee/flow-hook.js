// FlowAccount (advance.flowaccount.com) — จำ header ที่หน้าเว็บใช้เรียก API (Authorization ฯลฯ) ไว้ให้ flow.js ยิงซ้ำได้
// แค่อ่าน ไม่แก้อะไรในบัญชี
(() => {
  if (window.__donnaFlow) return
  window.__donnaFlow = { hdr: {}, listUrl: '' }
  const API = /api-core[\w-]*\.flowaccount\.com\/api\//
  const oo = XMLHttpRequest.prototype.open, sh = XMLHttpRequest.prototype.setRequestHeader
  XMLHttpRequest.prototype.open = function (m, u) { this.__fu = String(u || ''); return oo.apply(this, arguments) }
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
    try {
      if (API.test(this.__fu) && !/^content-type$/i.test(k)) window.__donnaFlow.hdr[k] = v
      if (/\/api\/th\/quotations\?/.test(this.__fu)) window.__donnaFlow.listUrl = this.__fu
    } catch (_) {}
    return sh.apply(this, arguments)
  }
  const of = window.fetch
  window.fetch = function (input, init) {
    try {
      const u = typeof input === 'string' ? input : input && input.url
      if (API.test(String(u || '')) && init && init.headers) {
        const h = init.headers instanceof Headers ? Object.fromEntries(init.headers.entries()) : init.headers
        for (const [k, v] of Object.entries(h)) if (!/^content-type$/i.test(k)) window.__donnaFlow.hdr[k] = v
      }
    } catch (_) {}
    return of.apply(this, arguments)
  }
})()
