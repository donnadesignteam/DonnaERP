-- 2ธ.ค.69 ปรับรายชื่อพนักงาน
-- 1) เพิ่มรหัสฝึกงาน DN0X2-DN0X4 (DN0X2 เดิมเป็นของติว ปิดไว้แล้ว → เปิดใช้ใหม่เป็นฝึกงาน2)
-- 2) เพิ่ม DN041 ยี่ รหัสผ่าน 2011 (ยังไม่มีวันเริ่มงาน — กรอกเพิ่มได้ที่หน้าพนักงาน)
-- 3) ลบ (ปิดใช้งาน) แลง/ที/พงศ์/บาส/บอย/มาร์ท — ล็อกอินไม่ได้ ประวัติยังอยู่ และรหัสนี้จะไม่ถูกใช้ซ้ำ
insert into staff (code, name, nickname, position, division, start_date, active, login_pass,
                   sick_avail, sick_used, sick_left,
                   personal_avail, personal_full, personal_half, personal_left,
                   vacation_avail, vacation_used, vacation_left,
                   wop_full, wop_half, wop_hours, late)
values
  ('DN0X2', null, 'ฝึกงาน2', 'นักศึกษาฝึกงาน', null, null, true, '222', 0,0,0, 0,0,0,0, 0,0,0, 0,0,0,0),
  ('DN0X3', null, 'ฝึกงาน3', 'นักศึกษาฝึกงาน', null, null, true, '333', 0,0,0, 0,0,0,0, 0,0,0, 0,0,0,0),
  ('DN0X4', null, 'ฝึกงาน4', 'นักศึกษาฝึกงาน', null, null, true, '444', 0,0,0, 0,0,0,0, 0,0,0, 0,0,0,0),
  ('DN041', null, 'ยี่',      null,            null, null, true, '2011', 30,0,30, 1,0,0,1, 0,0,0, 0,0,0,0)
on conflict (code) do update
  set name = excluded.name, nickname = excluded.nickname, position = excluded.position,
      division = excluded.division, start_date = excluded.start_date,
      login_pass = excluded.login_pass, active = true;

update staff set active = false
where code in ('DN032', 'DN033', 'DN034', 'DN037', 'DN018', 'DN009');

select code, nickname, active, login_pass from staff
where code in ('DN0X2','DN0X3','DN0X4','DN041','DN032','DN033','DN034','DN037','DN018','DN009') order by code;
