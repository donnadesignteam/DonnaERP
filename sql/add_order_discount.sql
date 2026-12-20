-- ส่วนลดของใบออเดอร์ (บาท) — งานนอก/งานติดตั้ง
-- ยอดทั้งหมด (price) = รายการรวม + ค่าส่ง/ค่าติดตั้ง − ส่วนลด · price ยังเป็นยอดที่ลูกค้าจ่ายจริงเหมือนเดิม
alter table order_entries add column if not exists discount numeric;
