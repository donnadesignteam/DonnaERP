-- ลบข้อมูลทดสอบระบบนัดหมาย AP / ออเดอร์ IN — รันตอนขึ้นเว็บจริง "ก่อน" appointments_migrate_20261209.sql
-- ลบเฉพาะเลขที่ระบุ + ชื่อลูกค้าขึ้นต้นด้วย "ทดสอบ" เท่านั้น (กันพลาดโดนของจริง)
--   AP0067 AP0068 + IN0239 = ทดสอบรอบ 9 ธ.ค. · AP0069 AP0070 + IN9001-IN9005 = ทดสอบรอบ 12 ธ.ค. · AP0073-AP0075 + IN9006-IN9010 = ทดสอบรอบ 13 ธ.ค. (ยกเลิกไว้แล้ว)
begin;

delete from public.order_entries
 where serial_no in ('IN0239', 'IN9001', 'IN9002', 'IN9003', 'IN9004', 'IN9005', 'IN9006', 'IN9007', 'IN9008', 'IN9009', 'IN9010')
   and customer_name like 'ทดสอบ%';

delete from public.appointments
 where serial_no in ('AP0067', 'AP0068', 'AP0069', 'AP0070', 'AP0073', 'AP0074', 'AP0075')
   and customer_name like 'ทดสอบ%';

commit;

-- ตรวจหลังรัน: สองบรรทัดนี้ต้องไม่เหลือแถว
select serial_no, customer_name from public.appointments where customer_name like 'ทดสอบ%';
select serial_no, customer_name from public.order_entries where is_installation and customer_name like 'ทดสอบ%';
