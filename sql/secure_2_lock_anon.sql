-- ล็อกฐานข้อมูล ขั้น 2/2 — ตัด anon ออก: คนที่มีแค่ anon key (ใครก็ได้ที่เปิดดูโค้ดหน้าเว็บ) อ่าน/เขียนอะไรไม่ได้อีก
-- ‼️ รันหลังจากครบทุกข้อเท่านั้น ไม่งั้นเว็บอ่านข้อมูลไม่ได้ทั้งร้าน
--    (1) รัน secure_1_allow_authenticated.sql แล้ว
--    (2) ตั้ง SUPABASE_JWT_SECRET ใน Vercel (DonnaERP) + deploy แล้ว และเช็กแล้วว่าเว็บใช้บัตรผ่านได้
--    (3) donna-rail เปลี่ยน SUPABASE_KEY เป็น service key แล้ว (ระบบนั้นอ่านออเดอร์ด้วย anon key)
-- ย้อนกลับทันทีถ้ามีอะไรพัง: sql/secure_rollback.sql
-- ✅ รันแล้ว 5 ธ.ค. 69 (หลังจากนี้เข้าฐานได้แค่บัตรผ่านของคนที่ล็อกอิน / service_role — สคริปต์ใน scripts/ ต้องใช้ service key)

begin;

-- ที่เก็บสิทธิ์เดิมไว้ย้อนกลับ (schema private ไม่ถูกเปิดผ่าน API)
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table if not exists private.rls_backup (
  kind text not null,              -- policy | rls_was_off | grant
  schemaname name, tablename name, policyname name, roles name[], privilege text,
  saved_at timestamptz not null default now()
);
alter table private.rls_backup enable row level security;   -- ไม่มีนโยบาย = เข้าได้แค่เจ้าของ (postgres)
delete from private.rls_backup;    -- เก็บเฉพาะของรอบล่าสุด

insert into private.rls_backup (kind, schemaname, tablename, policyname, roles)
select 'policy', schemaname, tablename, policyname, roles
from pg_policies
where schemaname in ('public', 'storage') and roles && array['anon', 'public']::name[];

insert into private.rls_backup (kind, schemaname, tablename, privilege)
select 'grant', 'public', c.relname, p.priv
from pg_class c join pg_namespace n on n.oid = c.relnamespace
cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p(priv)
where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
  and has_table_privilege('anon', c.oid, p.priv);

-- 1) นโยบายที่มี anon/public → เหลือ authenticated (ส่วนอื่นของนโยบายเหมือนเดิมทุกอย่าง)
do $$
declare r record; newroles name[];
begin
  for r in
    select schemaname, tablename, policyname, roles from pg_policies
    where schemaname in ('public', 'storage') and roles && array['anon', 'public']::name[]
  loop
    newroles := array(select x from unnest(r.roles) x where x not in ('anon', 'public'));
    if not ('authenticated' = any(newroles)) then newroles := array_append(newroles, 'authenticated'::name); end if;
    begin
      execute format('alter policy %I on %I.%I to %s', r.policyname, r.schemaname, r.tablename,
        (select string_agg(quote_ident(x), ', ') from unnest(newroles) x));
    exception when others then
      if r.schemaname = 'storage' then
        raise notice 'ข้ามนโยบาย storage % (%)', r.policyname, sqlerrm;   -- รูปเก่าบน Supabase Storage เท่านั้น
      else
        raise;
      end if;
    end;
  end loop;
end $$;

-- 2) ตารางที่ยังไม่เปิด RLS (ใครมี key ก็ทำได้ทุกอย่าง) → เปิด + ให้ authenticated ใช้ได้ทั้งหมดเหมือนเดิม
do $$
declare t record;
begin
  for t in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity
  loop
    insert into private.rls_backup (kind, schemaname, tablename, policyname) values ('rls_was_off', 'public', t.relname, 'authenticated_all');
    execute format('alter table public.%I enable row level security', t.relname);
    execute format('create policy authenticated_all on public.%I for all to authenticated using (true) with check (true)', t.relname);
  end loop;
end $$;

-- 3) ถอนสิทธิ์ anon ทั้งหมด (ตาราง/วิว/เลขลำดับ/ฟังก์ชัน RPC) + ของที่สร้างใหม่ในอนาคต
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on all functions in schema public from anon, public;
grant execute on all functions in schema public to authenticated, service_role;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke execute on functions from anon, public;
alter default privileges in schema public grant execute on functions to authenticated, service_role;

commit;

-- เช็กผล: ควรได้ 0 แถว (ไม่มีตาราง/วิวไหนที่ anon ยังอ่านได้)
select c.relname as table_name
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
  and has_table_privilege('anon', c.oid, 'SELECT');
