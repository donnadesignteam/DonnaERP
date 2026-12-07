# Donna Shopee Sync — ลงเครื่องที่ร้าน

1. Chrome → `chrome://extensions` → เปิด Developer mode → Load unpacked → เลือกโฟลเดอร์ `extension-shopee`
2. ล็อกอิน Shopee Seller Center ใน Chrome โปรไฟล์นั้น (แนะนำบัญชีย่อยที่ดูออเดอร์ได้อย่างเดียว)
3. กดไอคอน D → ใส่กุญแจ (ค่า `SHOPEE_SYNC_KEY` ใน `.env.local`) → บันทึก → ดึงเดี๋ยวนี้
4. โหมดทดลองเปิดไว้ก่อน ดูผลว่าเลขออเดอร์/ชื่อ/ราคา/วันส่งถูก แล้วค่อยเอาติ๊กออก
5. คอม: Power → ไม่ sleep · Chrome → Settings → System → "Continue running background apps" เปิดไว้ · ห้ามปิดแท็บ Shopee ที่ปักหมุด

ป้ายบนไอคอน: ทด = โหมดทดลอง · ตัวเลข = รอบนี้อัปเดตกี่ใบ · ล็อก = หลุดล็อกอิน (มีแจ้งเตือน Windows) · 0 = อ่านออเดอร์ไม่ได้ · ERR = ส่งเข้าเว็บไม่ได้
