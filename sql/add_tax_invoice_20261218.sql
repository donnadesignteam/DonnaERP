-- 18ธ.ค.69 ใบกำกับภาษีที่ลูกค้าขอ — ข้อความอิสระช่องเดียวแบบหมายเหตุ (user สั่ง) · เพิ่มคอลัมน์อย่างเดียว ไม่แตะข้อมูลเดิม
alter table public.order_entries add column if not exists tax_invoice text;
-- (รอบแรกสร้างเป็น jsonb ยังไม่มีข้อมูล → เปลี่ยนเป็น text)
alter table public.order_entries alter column tax_invoice type text using tax_invoice::text;
