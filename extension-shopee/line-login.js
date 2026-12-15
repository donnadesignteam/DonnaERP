// LINE OA หลุดล็อกอิน → กดเข้าเอง (ไลน์จำล็อกอินไว้แล้ว ไม่ต้องใส่รหัส) — user 11ธ.ค.69
// account.line.biz/login: กด "LINE account" → access.line.me: กด "เข้าสู่ระบบ/Log in" (บัญชีที่จำไว้)
// ‼️ หน้าไหนขอรหัส (ช่องรหัสว่าง) / OTP → ไม่ทำอะไร ให้คนล็อกอินเอง (บอทแจ้ง Telegram) · เว้น 2 นาทีต่อครั้งกันกดรัว
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const vis = (e) => !!e && e.getBoundingClientRect().width > 0
const txt = (e) => (e.innerText || e.value || e.textContent || '').trim()

async function lineAutoLogin() {
  const { lnLoginTry = 0 } = await chrome.storage.local.get('lnLoginTry')
  if (Date.now() - lnLoginTry < 2 * 60_000) return
  for (let i = 0; i < 20; i++) {
    await sleep(1000)
    const btns = [...document.querySelectorAll('button, a, input[type=submit]')].filter(b => vis(b) && !b.disabled)
    if (location.hostname === 'account.line.biz') {
      if (!/login/.test(location.pathname)) return
      // หน้าใหม่ (12ธ.ค.69) ตัวหนังสือปุ่มอยู่ใน <i18n-message> (shadow DOM) innerText ว่าง → หาจาก key ก่อน
      const k = document.querySelector('i18n-message[key="login.button.loginWithLine"]')
      const b = (k && k.closest('button, a')) || btns.find(b => /^(LINE account|บัญชี LINE|เข้าสู่ระบบด้วยบัญชี LINE)$/i.test(txt(b)))
      if (b) { b.click(); return }   // ไม่ตั้ง lnLoginTry — ขั้นถัดไปอยู่อีกหน้า
    } else if (location.hostname === 'access.line.me') {
      const pw = [...document.querySelectorAll('input[type=password]')].find(vis)
      if (pw && !pw.value) return   // ขอรหัส → ให้คนทำ
      if (document.querySelector('input[autocomplete=one-time-code], input[name*=pin i], input[name*=code i]')) return   // OTP
      if ([...document.querySelectorAll('img[src*=captcha i], [class*=captcha i], [id*=captcha i]')].some(vis)) return   // CAPTCHA → ให้คนทำ
      const b = btns.find(b => /^(log in|เข้าสู่ระบบ|ログイン)$/i.test(txt(b)))
      if (b) { await chrome.storage.local.set({ lnLoginTry: Date.now() }); b.click(); return }
    }
  }
}
lineAutoLogin()
