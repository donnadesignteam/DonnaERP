-- ปรับสต็อกให้ตรงกระดานหน้าร้าน (8 ธ.ค. 69) — รันใน Supabase SQL Editor ครั้งเดียว
create table if not exists stock_backup_20261208 as select * from stock;

begin;

-- หน้าผ้าที่ยังว่าง / ไม่ถูก
update stock set fabric_width = 3.20, updated_at = now() where upper(btrim(fabric_code)) in ('HB93','HB94','HB95','HB96');
update stock set fabric_width = 3.20, updated_at = now() where upper(btrim(fabric_code)) in ('DS13','DS14');   -- เรียบนวล / เรียบสว่าง

-- ผ้าที่มีบนกระดานแต่ยังไม่มีในสต็อก (เพิ่มเฉพาะที่ยังไม่มี)
insert into stock (fabric_code, color_name, fabric_width, fabric_type, shop_code, shop_name, sort_order, roll_count, unused_rolls, in_use_rolls, remaining_meters, status, updated_at)
select v.code, v.name, v.w, v.ftype, v.shop, v.shop_name, (select coalesce(max(sort_order), 0) from stock) + v.ord, 0, 0, 0, 0, 'ของหมด', now()
from (values
  (1, 'HB23',     'White Beige',  3.20, 'BLACKOUT สูงพิเศษ หน้าหลังเหมือนกัน', 'AF23-23', 'Asia fabric'),
  (2, 'HB516',    'Linen Oat',    3.20, 'BLACKOUT สูงพิเศษ',                  '',        ''),
  (3, 'HB23-13',  '',             2.80, '',                                   '',        ''),
  (4, 'M79',      'เทากลาง',       2.80, '',                                   '',        ''),
  (5, 'Y310-01',  '',             2.80, '',                                   '',        ''),
  (6, 'CT29',     '',             3.20, '',                                   '',        ''),
  (7, 'S01 (280)','ครีมมินิมอล',    2.80, 'DIMOUT สูงปกติ',                       '',        '')
) as v(ord, code, name, w, ftype, shop, shop_name)
where not exists (select 1 from stock s where upper(btrim(s.fabric_code)) = upper(v.code));

commit;

-- ตรวจ: select fabric_code, color_name, fabric_width from stock where fabric_code in ('HB93','HB94','HB95','HB96','DS13','DS14','HB23','HB516','HB23-13','M79','Y310-01','CT29','S01 (280)');
-- ย้อนกลับ: begin; delete from stock; insert into stock select * from stock_backup_20261208; commit;
