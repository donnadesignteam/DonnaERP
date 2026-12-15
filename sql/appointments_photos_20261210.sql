-- รูปแนบนัดหมาย (หน้าปฏิทินนัดหมาย → กล่องเพิ่ม/แก้ไข → หลังหมายเหตุ) — 10 ธ.ค. 69
-- เพิ่มคอลัมน์อย่างเดียว ไม่แตะข้อมูลเดิม · รันซ้ำได้
alter table public.appointments add column if not exists photos jsonb not null default '[]'::jsonb;

-- สถานะ "เสร็จ" ของงานวัดหน้างาน → "วัดหน้างานเสร็จ" (แยกคำจาก "เสร็จ" ที่แปลว่าติดตั้งสำเร็จ) — 10 ธ.ค. 69
-- เฉพาะนัดที่ยังอยู่ในรายการปกติ (box active) · นัดที่ติดตั้งเสร็จอยู่กล่องงานเสร็จ (box done) คงคำว่า "เสร็จ"
update public.appointments set status = 'วัดหน้างานเสร็จ' where status = 'เสร็จ' and coalesce(box, 'active') = 'active';

-- สถานะ "เสร็จ" ที่เหลือ (ติดตั้งสำเร็จ อยู่กล่องงานเสร็จ) → "ติดตั้งเสร็จ" — 10 ธ.ค. 69
update public.appointments set status = 'ติดตั้งเสร็จ' where status = 'เสร็จ';
