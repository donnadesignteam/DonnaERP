-- ลบบันทึกสแกนทดสอบของ Claude (15ธ.ค.69 ทดสอบสแกนแพ็คหลังนัดติดตั้งเสร็จ)
-- ช่างปลอม DN999 "ClaudeTest" — 2 แถว ไม่ให้ไปนับยอดแผนกแพ็ค · ออเดอร์ทดสอบลบไปแล้ว
delete from public.production_scans where tech_code = 'DN999' and tech_name = 'ClaudeTest (DN999)';
