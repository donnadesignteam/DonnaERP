-- นัดหมาย AP ที่ย้ายมาจากปฏิทินเก่า: จังหวัดสะกดไม่ตรงรายการ + โซนว่าง — 11 ธ.ค. 69
-- แก้เฉพาะตาราง appointments ช่อง province / install_zone · ไม่แตะช่องอื่น · รันซ้ำได้

-- 0) ตัดช่องว่างหน้า/หลังชื่อจังหวัด (เดิมมี "กทม " กับ "กทม" นับแยกกัน)
update public.appointments set province = trim(province) where province <> trim(province);

-- 1) กรุงเทพ (สะกดหลายแบบ) → กทม (ชื่อเดียวกับตัวเลือกจังหวัดในเว็บ)
update public.appointments set province = 'กทม'
where trim(lower(province)) in ('กรุงเทพ', 'กรุงเทพฯ', 'กรุงเทพมหานคร', 'กรุงเทพ ฯ', 'bangkok', 'bkk');

-- 2) โซนว่าง → เติมจากจังหวัด (จังหวัดอื่นปล่อยว่างไว้ให้แอดมินเลือกเอง)
update public.appointments set install_zone = case
    when trim(province) = 'เชียงราย' then 'เชียงราย'
    when trim(province) = 'เชียงใหม่' then 'เชียงใหม่'
    when trim(province) in ('กทม', 'นนทบุรี', 'ปทุมธานี', 'สมุทรปราการ') then 'กทม'
  end
where coalesce(install_zone, '') = ''
  and trim(province) in ('เชียงราย', 'เชียงใหม่', 'กทม', 'นนทบุรี', 'ปทุมธานี', 'สมุทรปราการ');

-- ตรวจหลังรัน: จังหวัด / โซน / จำนวน
select coalesce(province, '(ว่าง)') as province, coalesce(install_zone, '(ว่าง)') as zone, count(*)
from public.appointments group by 1, 2 order by 3 desc;
