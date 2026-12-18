-- 18ธ.ค.69 (user สั่ง) — ล็อก 2 ชั้นที่ฐานข้อมูล
-- 1) หน้าเว็บเวอร์ชันเก่าที่เปิดค้าง บันทึกอะไรไม่ได้ (ทุก deploy ทุกคนต้องใช้เวอร์ชันใหม่เท่านั้น)
--    หน้าเว็บแนบ header x-app-build (lib/supabase.ts) · เว็บจริงลงทะเบียนเลขของ deploy ล่าสุดในตาราง app_build เอง (lib/registerBuild.ts)
--    บังคับเฉพาะบัตรของ donnaweb (iss=donnaweb, role=authenticated) — service_role / บอท / SQL Editor ไม่โดน
--    ตาราง app_build ยังว่าง = ยังไม่บังคับ (รัน SQL นี้ก่อน push ได้ ไม่มีใครโดนบล็อก)
--    localhost (เลข dev-…) ผ่านเสมอ — ไว้ทดสอบกับฐานจริง
-- 2) ออเดอร์งานติดตั้งใหม่ต้องผูกนัดหมาย AP (ใบของ 珍 17ธ.ค. หลุดมาจากหน้าเก่า)
-- ‼️ ตารางที่สร้างใหม่ทีหลังไม่มีด่าน 1 อัตโนมัติ — รันบล็อก "ติดด่าน" ด้านล่างซ้ำ

create table if not exists public.app_build (
  id int primary key default 1 check (id = 1),
  version text not null,
  updated_at timestamptz not null default now()
);
alter table public.app_build enable row level security;
revoke all on public.app_build from anon, authenticated;
grant select, insert, update on public.app_build to service_role;

create or replace function public.guard_app_build() returns trigger
language plpgsql security definer set search_path = public as $$
declare claims json; hdr text; cur text;
begin
  begin claims := nullif(current_setting('request.jwt.claims', true), '')::json;
  exception when others then claims := null; end;
  if claims is null or claims->>'role' is distinct from 'authenticated' or claims->>'iss' is distinct from 'donnaweb' then
    return null;
  end if;
  select version into cur from public.app_build where id = 1;
  if cur is null then return null; end if;
  begin hdr := nullif(current_setting('request.headers', true), '')::json->>'x-app-build';
  exception when others then hdr := null; end;
  if hdr = cur or hdr like 'dev-%' then return null; end if;
  raise exception 'เว็บเวอร์ชันเก่า บันทึกไม่ได้ — กด Ctrl+F5 (มือถือ: ปิดแอปแล้วเปิดใหม่) แล้วทำอีกครั้ง [APP_OUTDATED]'
    using hint = 'APP_OUTDATED';
end $$;

-- ติดด่าน (ระดับคำสั่ง = เช็กครั้งเดียวต่อคำสั่ง ไม่ใช่ทุกแถว)
do $$ declare t record; begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename not in ('app_build', 'client_versions') loop
    execute format('drop trigger if exists zz_guard_app_build on public.%I', t.tablename);
    execute format('create trigger zz_guard_app_build before insert or update or delete on public.%I for each statement execute function public.guard_app_build()', t.tablename);
  end loop;
end $$;

-- 2) งานติดตั้งต้องมี AP — ใบเก่าก่อนขึ้นระบบนัดหมาย (created_at ก่อน 17ธ.ค. 00:30) ใส่กลับได้ (ปุ่มย้อน ↶ หลังลบ)
create or replace function public.guard_install_needs_ap() returns trigger
language plpgsql as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), ''), '') = '' then return new; end if;   -- SQL Editor / cron
  if new.is_installation and new.appointment_id is null
     and (tg_op = 'INSERT' or not coalesce(old.is_installation, false))
     and coalesce(new.created_at, now()) >= '2026-12-16 17:30:00+00' then
    raise exception 'งานติดตั้งต้องเลือกนัดหมาย AP ก่อน — เพิ่มรายการ → สั่งพร้อมติดตั้ง → เลือก AP';
  end if;
  return new;
end $$;

drop trigger if exists guard_install_needs_ap on public.order_entries;
create trigger guard_install_needs_ap before insert or update of is_installation, appointment_id on public.order_entries
  for each row execute function public.guard_install_needs_ap();

-- เช็กหลังรัน: จำนวนตารางที่ติดด่าน
select count(*) as tables_guarded from pg_trigger where tgname = 'zz_guard_app_build';
