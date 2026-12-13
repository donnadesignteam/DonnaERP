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
  // ── รายรับรายออเดอร์ (ยอดเงินที่ร้านได้จริงหลังหักค่าธรรมเนียม) — content.js สั่งผ่าน postMessage ──
  // ยิงในหน้าเว็บเอง (MAIN world) เพราะ TikTok ต้องใช้ fetch ที่หน้าเว็บเติมลายเซ็นให้ · Lazada ใช้ lib.mtop ของหน้า
  // คืน rows: [{ orderNumber, amount, released, at }] · released=false = ยอดประมาณ (ยังไม่โอน)
  const pad = (n) => String(n).padStart(2, '0')
  const ymdL = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const tsDate = (v) => { const n = Number(v); if (!n) return ''; const d = new Date(n > 1e12 ? n : n * 1000); return isNaN(d) ? '' : ymdL(d) }
  const wait = (ms) => new Promise(r => setTimeout(r, ms))
  // ช่วง = ย้อนหลัง from..to วันจากวันนี้ (บอทย้อนหลังทีละช่วง กันรอบเดียวนานเกิน)
  async function shopeeIncome(from, to) {
    const cds = (document.cookie.match(/(?:^|; )SPC_CDS=([^;]+)/) || [])[1]
    if (!cds) throw new Error('ไม่เจอ SPC_CDS (หลุดล็อกอิน?)')
    const q = `SPC_CDS=${cds}&SPC_CDS_VER=2`
    const start = ymdL(new Date(Date.now() - to * 86400_000)), end = ymdL(new Date(Date.now() - from * 86400_000))
    const rows = []
    // category 1 = ยังไม่โอน (income_amount = ยอดประมาณ) · 2 = โอนแล้ว (net_income_amount รวมปรับปรุง) · ×100000 · ช่วงวันกรองตามวันโอน
    for (const cat of [1, 2]) {
      let cursor
      for (let page = 0; page < 400; page++) {
        const body = { source_type: 0, income_category: cat, pagination_info: { direction: 0, limit: 50, ...(cursor ? { cursor } : {}) }, local_query_condition: { start_date: start, end_date: end } }
        const j = await window.fetch('/api/v4/accounting/pc/seller_income/income_overview/get_income_detail?' + q, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json())
        if (!j || j.code !== 0) throw new Error('Shopee ตอบ ' + (j && (j.message || j.code)))
        const list = (j.data && j.data.list) || []
        for (const it of list) {
          const d = it.local_income_detail || {}, o = d.order_income_info || {}
          const released = cat === 2
          const amt = Number(released ? d.net_income_amount : d.income_amount) / 100000
          if (o.order_sn && isFinite(amt)) rows.push({ orderNumber: o.order_sn, amount: Math.round(amt * 100) / 100, released, at: released ? tsDate(d.income_released_time) : '' })
        }
        cursor = j.data && j.data.next_page && j.data.next_page.cursor
        if (list.length < 50 || !cursor) break
        await wait(300)
      }
    }
    return rows
  }
  async function tiktokIncome(from, to) {
    // settlement_status 1 = รอชำระ (ยอดประมาณ) · 2 = ชำระแล้ว · เรียงใหม่→เก่า · from = offset
    const cutoff = Date.now() - to * 86400_000, newest = Date.now() - from * 86400_000
    const by = new Map()
    for (const st of [1, 2]) {
      for (let from = 0; from < 20000; from += 100) {
        const j = await window.fetch(`/api/v1/pay/statement/order/list?page_type=6&pagination_type=1&size=100&from=${from}&terminal_type=1&settlement_status=${st}&no_need_sku_record=true&need_total_amount=false`, { credentials: 'include' }).then(r => r.json())
        if (!j || j.code !== 0) throw new Error('TikTok ตอบ ' + (j && (j.message || j.code)))
        const list = (j.data && j.data.order_records) || []
        let old = false
        for (const x of list) {
          const no = String(x.trade_order_id || x.reference_id || '')
          if (!/^\d{10,20}$/.test(no)) continue
          if (Number(x.placed_time) < cutoff) { old = true; continue }
          if (Number(x.placed_time) > newest) continue
          const amt = Number((x.settlement_amount || {}).amount || 0)
          const r = by.get(no) || { orderNumber: no, amount: 0, released: st === 2, at: '' }
          r.amount += amt
          if (st === 2) { r.released = true; r.at = r.at || tsDate(x.settlement_time) }
          by.set(no, r)
        }
        if (list.length < 100 || old) break
        await wait(400)
      }
    }
    return [...by.values()].map(r => ({ ...r, amount: Math.round(r.amount * 100) / 100 }))
  }
  async function lazadaIncome(from, to) {
    // เฉพาะที่โอนแล้ว · แต่ละออเดอร์มีหลายบรรทัด (ค่าสินค้า + ค่าธรรมเนียมติดลบ) ต่อสินค้า → รวมทุกบรรทัด = เงินเข้าร้าน · ไล่ทีละ 30 วัน
    const mtop = window.lib && window.lib.mtop
    if (!mtop) throw new Error('หน้า Lazada ยังไม่พร้อม (ไม่มี lib.mtop)')
    const by = new Map()
    const mon = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 }
    const lzDate = (s) => { const m = /^(\d{1,2}) (\w{3}) (\d{4})/.exec(String(s || '')); return m && mon[m[2]] ? `${m[3]}-${pad(mon[m[2]])}-${pad(m[1])}` : '' }
    for (let back = from; back < to; back += 30) {
      const end = new Date(Date.now() - back * 86400_000), start = new Date(Date.now() - Math.min(to, back + 29) * 86400_000)
      for (let page = 1; page < 100; page++) {
        const res = await mtop.request({ api: 'mtop.lazada.finance.sellerfund3.release.queryPageIncomeDetail', v: '1.0', type: 'GET', dataType: 'json', ecode: 0, data: { _timezone: -7, currentPage: page, pageSize: 100, startDate: ymdL(start), endDate: ymdL(end), itemList: '[]' } })
        const d = res && res.data && res.data.data
        if (!d) throw new Error('Lazada ตอบไม่ครบ')
        let n = 0
        for (const g of d.dataSource || []) for (const x of g.detailList || []) {
          n++
          const no = String(x.tradeOrderId ?? '')
          if (!/^\d{10,20}$/.test(no)) continue
          const r = by.get(no) || { orderNumber: no, amount: 0, released: true, at: '' }
          r.amount += Number(String(x.totalAmount || '0').replace(/,/g, '')) || 0
          const at = lzDate(x.transactionDate); if (at > r.at) r.at = at
          by.set(no, r)
        }
        const pi = d.pageInfo || {}
        if (!n || page * 100 >= Number(pi.total || 0)) break
        await wait(400)
      }
    }
    return [...by.values()].map(r => ({ ...r, amount: Math.round(r.amount * 100) / 100 }))
  }
  window.addEventListener('message', async (e) => {
    if (e.source !== window || !e.data || e.data.__donnaIncome !== 1) return
    const { id, from = 0, to = 30 } = e.data
    const h = location.hostname
    try {
      const rows = /tiktok/.test(h) ? await tiktokIncome(from, to) : /lazada/.test(h) ? await lazadaIncome(from, to) : await shopeeIncome(from, to)
      window.postMessage({ __donnaIncome: 2, id, rows }, location.origin)
    } catch (err) {
      window.postMessage({ __donnaIncome: 2, id, error: String(err && err.message || err) }, location.origin)
    }
  })
})()
