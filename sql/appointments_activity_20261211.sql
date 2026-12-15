-- ประวัติการแก้ไข (Activity Log) ของนัดหมาย AP — 11ธ.ค.69
-- ‼️ รันวันขึ้นเว็บจริง (รันก่อน = การแก้นัดตอนทดสอบบน localhost ไปโผล่ในหน้าประวัติของเว็บจริง)
-- ‼️ ไม่แตะ log_activity() ตัวเดิม (ใช้ร่วมหลายตาราง) — ทำตัวแยกของ appointments:
--    หมวด "นัดหมาย" · ป้าย = เลข AP + ชื่อลูกค้า · คนทำ = actor_code/actor_name ที่หน้าเว็บติดให้ทุกครั้ง (stampActor)
--    ไม่นับ status_history (ซ้ำกับช่องสถานะ) · photos (JSON ยาว) · box (ซ้ำกับสถานะ/เสร็จเมื่อ/ยกเลิกเมื่อ)

create or replace function public.log_activity_ap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  rec  jsonb;
  oldj jsonb;
  newj jsonb;
  lbl  text;
  diff jsonb;
begin
  if tg_op = 'DELETE' then rec := to_jsonb(old); else rec := to_jsonb(new); end if;
  lbl := nullif(concat_ws(' ', rec->>'serial_no', rec->>'customer_name'), '');

  if tg_op = 'UPDATE' then
    oldj := to_jsonb(old);
    newj := to_jsonb(new);
    select jsonb_object_agg(key, jsonb_build_object('from', oldj->key, 'to', newj->key))
      into diff
      from jsonb_object_keys(newj) as k(key)
     where (newj->key) is distinct from (oldj->key)
       and key not in ('updated_at', 'created_at', 'actor_code', 'actor_name', 'status_history', 'photos', 'box');
    if diff is null then return new; end if;   -- เปลี่ยนแค่ช่องที่ไม่นับ → ไม่บันทึก
    insert into activity_logs(table_name, category, action, row_id, label, changes, actor_code, actor_name)
    values (tg_table_name, 'นัดหมาย', 'update', rec->>'id', lbl, diff, rec->>'actor_code', rec->>'actor_name');
    return new;
  elsif tg_op = 'INSERT' then
    insert into activity_logs(table_name, category, action, row_id, label, changes, actor_code, actor_name)
    values (tg_table_name, 'นัดหมาย', 'insert', rec->>'id', lbl, null, rec->>'actor_code', rec->>'actor_name');
    return new;
  else
    insert into activity_logs(table_name, category, action, row_id, label, changes, actor_code, actor_name)
    values (tg_table_name, 'นัดหมาย', 'delete', rec->>'id', lbl, null, rec->>'actor_code', rec->>'actor_name');
    return old;
  end if;
end;
$$;

drop trigger if exists trg_log_appointments on public.appointments;
create trigger trg_log_appointments
  after insert or update or delete on public.appointments
  for each row execute function public.log_activity_ap();
