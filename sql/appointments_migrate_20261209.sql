-- ════════════════════════════════════════════════════════════════════
-- DonnaERP — ย้ายงานที่ยังไม่เสร็จจากปฏิทินเก่า (installations) → นัดหมาย AP (2026-12-09)
-- รันหลัง appointments_20261209.sql · รันซ้ำได้: ลบแถวที่เคยย้ายมาแล้วออกก่อน แล้วย้ายใหม่ (เลข AP เริ่ม AP0001 ใหม่)
-- ‼️ รันซ้ำตอนขึ้นเว็บจริงอีกรอบ (ระหว่างนี้แอดมินยังแก้ที่ปฏิทินเก่า) — ถ้ามี AP ที่ลงใหม่เองแล้ว ห้ามรันซ้ำ
--
-- แปลงให้เข้ารูปแบบใหม่:
--   ติดตั้งเสร็จ                    → ไม่ย้าย (งานจบแล้ว)
--   วัดหน้างานแล้ว                  → งาน รอนัดหมาย · สถานะ เสร็จ · ล้างวันนัด
--   รอแก้ / ติดตั้ง50%              → สถานะ รอแก้ / เสร็จ50% · นัดวันใหม่ไว้แล้ว = งาน ติดตั้ง · ไม่งั้น รอนัดหมาย ล้างวันนัด
--   ที่เหลือ (รอนัดหมาย/ติดตั้ง/…)   → สถานะ รอดำเนินการ · มีวันนัด = งาน ตามเดิม (วัดหน้างาน/ติดตั้ง) · ไม่มี = รอนัดหมาย
--   ช่างที่ไม่อยู่ในรายชื่อใหม่ (ช่างนอก/ช่างกทม) → เว้นว่าง · ค่าวัดหน้างาน = ราคาของงานวัด
--   ออเดอร์ที่ผูกอยู่ (source_order_id) → order_entries.appointment_id ชี้มาที่ AP ใหม่
-- ════════════════════════════════════════════════════════════════════

begin;

update public.order_entries set appointment_id = null
 where appointment_id in (select id from public.appointments where legacy_installation_id is not null);
delete from public.appointments where legacy_installation_id is not null;

with src as (
  select i.*,
         coalesce(nullif(i.installation_status, ''), 'รอนัดหมาย') as st,
         (i.appointment_datetime is not null and i.appointment_datetime >= now()) as future
    from public.installations i
   where coalesce(i.installation_status, '') <> 'ติดตั้งเสร็จ'
), mapped as (
  select s.*,
    case
      when s.st = 'วัดหน้างานแล้ว' then 'วัดหน้างานเสร็จ'
      when s.st = 'รอแก้' then 'รอแก้'
      when s.st = 'ติดตั้ง50%' then 'เสร็จ50%'
      else 'รอดำเนินการ' end as new_status,
    case
      when s.st = 'วัดหน้างานแล้ว' then null
      when s.st in ('รอแก้', 'ติดตั้ง50%') then case when s.future then s.appointment_datetime end
      else s.appointment_datetime end as new_dt
  from src s
), numbered as (
  select m.*, row_number() over (order by m.new_dt nulls last, m.created_at, m.id) as rn from mapped m
)
insert into public.appointments (serial_no, appointment_datetime, work_type, status, box, customer_name, platform,
  measure_fee, payment_status, province, install_zone, technician, address, phone, location_link, notes,
  status_history, legacy_installation_id, created_at, updated_at)
select 'AP' || lpad(rn::text, 4, '0'),
       new_dt,
       case when new_dt is null then 'รอนัดหมาย'
            when work_type = 'งานวัดหน้างาน' then 'วัดหน้างาน' else 'ติดตั้ง' end,
       new_status, 'active',
       nullif(coalesce(nullif(customer_real_name, ''), customer_id), ''),
       nullif(platform, ''),
       case when work_type = 'งานวัดหน้างาน' then nullif(price, 0) end,
       case when payment_status in ('ชำระครบ', 'ชำระแล้ว') then 'ชำระแล้ว' else 'ยังไม่ชำระ' end,
       nullif(province, ''), nullif(install_zone, ''),
       case when technician_type in ('ช่างร้าน', 'ช่างเหน่ง', 'ช่างบูม', 'ช่างเอ็ม', 'ช่างเบิ่ม') then technician_type end,
       nullif(address, ''), nullif(phone, ''), nullif(location_link, ''),
       nullif(concat_ws(' · ', nullif(work_details, ''), nullif(notes, ''), 'ย้ายจาก ' || serial_no), ''),
       -- จดงานเดิม (work) ไว้ในประวัติ → ใส่วันให้ AP ที่ย้ายมาแบบไม่มีวัน ระบบเดางานถูก (guessWork) ไม่กลายเป็นวัดหน้างาน (15ธ.ค.69)
       jsonb_build_array(jsonb_build_object('status', new_status, 'at', now(), 'by', 'ย้ายจากปฏิทินเก่า',
         'work', case when work_type = 'งานวัดหน้างาน' then 'วัดหน้างาน' else 'ติดตั้ง' end)),
       id, created_at, now()
  from numbered;

-- เฉพาะแถวที่เป็น "งานติดตั้ง" — ใบที่ผูกกับงานวัดหน้างาน/งานแก้ เป็นใบเงาที่ปฏิทินสร้าง (ราคา 0 · หมวดออเดอร์ซ่อนอยู่แล้ว)
-- ไม่ใช่ออเดอร์ IN จริง (ผูกเข้าไปแล้วขึ้นเป็น IN "(ไม่มีเลข)" ใต้ AP + เตือนผลิตไม่เสร็จตอนกดติดตั้งเสร็จ)
update public.order_entries o set appointment_id = a.id
  from public.appointments a join public.installations i on i.id = a.legacy_installation_id
 where i.source_order_id::text = o.id::text
   and i.work_type = 'งานติดตั้ง';

-- ออเดอร์ที่ผูกแล้วยังไม่มีเลข IN (ระบบเก่าเก็บเลขไว้ที่ปฏิทิน ไม่ใช่ที่ออเดอร์) → ใช้เลข IN เดิมจากปฏิทินเก่า (15ธ.ค.69)
--   ใส่เฉพาะช่องว่าง ไม่ทับของเดิม · ข้ามเลขที่มีออเดอร์อื่นใช้อยู่แล้ว (ตัวนับ install ตั้งต้นจากเลขปฏิทินเก่า เลขใหม่เลยไม่ชน)
update public.order_entries o set serial_no = 'IN' || lpad(regexp_replace(i.serial_no, '\D', '', 'g'), 4, '0')
  from public.installations i
 where i.source_order_id::text = o.id::text
   and i.work_type = 'งานติดตั้ง'
   and coalesce(o.serial_no, '') = ''
   and regexp_replace(coalesce(i.serial_no, ''), '\D', '', 'g') <> ''
   and not exists (select 1 from public.order_entries x
                    where x.serial_no = 'IN' || lpad(regexp_replace(i.serial_no, '\D', '', 'g'), 4, '0'));

-- ตัวนับเลข IN: ตั้งใหม่จากเลขจริงสูงสุด (ปฏิทินเก่า + ออเดอร์ IN) — ช่วงทดสอบมี IN9001-IN9010/IN9901 ตัวนับอาจโดดไป 9000+
--   ‼️ รันหลัง cleanup_test_data_20261212.sql (ลบ IN ทดสอบแล้ว) · ตั้งตรงๆ ไม่ใช้ greatest เพื่อดึงตัวนับที่โดดลงมา
insert into public.serial_counters(kind, last_no)
select 'install', greatest(
  coalesce((select max(nullif(regexp_replace(serial_no, '\D', '', 'g'), '')::int) from public.installations), 0),
  coalesce((select max(nullif(regexp_replace(serial_no, '\D', '', 'g'), '')::int) from public.order_entries
             where serial_no like 'IN%' and coalesce(customer_name, '') not like 'ทดสอบ%'), 0))
on conflict (kind) do update set last_no = excluded.last_no;

-- ตัวนับเลข AP ต่อจากที่ย้ายมา
insert into public.serial_counters(kind, last_no)
select 'appointment', coalesce(max(nullif(regexp_replace(serial_no, '\D', '', 'g'), '')::int), 0) from public.appointments
 where coalesce(customer_name, '') not like 'ทดสอบ%'
on conflict (kind) do update set last_no = excluded.last_no;

commit;

-- ตรวจหลังรัน
select kind, last_no from public.serial_counters where kind in ('install', 'appointment');
select work_type, status, count(*) from public.appointments group by 1, 2 order by 1, 2;
