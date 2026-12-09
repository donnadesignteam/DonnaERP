-- 9 ธ.ค. 69: ช่างสแกนตัด/เย็บ/ผู้ช่วย/รีด ใบราง 26120303TRC8EE แทนใบผ้าม่าน 26120303TRC8ED (user สั่งย้าย)
-- แพ็คราง/จัดส่ง คงไว้ที่ใบราง
update production_scans set order_number = '26120303TRC8ED'
 where order_number = '26120303TRC8EE' and id in (21959, 22023, 22030, 22047, 22069, 22080, 22141)
returning id, stage, tech_name, order_number;
