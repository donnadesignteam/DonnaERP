-- ล็อกฐานข้อมูล ขั้น 1/2 — ปลอดภัย รันเมื่อไหร่ก็ได้ (ไม่มีอะไรเปลี่ยนสำหรับคนใช้เว็บ)
-- ให้ role "authenticated" (บัตรผ่านที่เว็บออกให้คนที่ล็อกอินแล้ว · lib/sbJwt.ts) ใช้ได้ทุกอย่างที่ anon ใช้ได้อยู่ตอนนี้
-- + ตารางนับการลองรหัสผิด (กันสคริปต์ไล่เดารหัสพนักงาน · app/api/login/route.ts)
-- ลำดับถัดไป: ตั้ง SUPABASE_JWT_SECRET ใน Vercel → deploy → เช็กว่าเว็บใช้บัตรผ่านได้ → รัน secure_2_lock_anon.sql

-- 1) นโยบาย (policy) ที่เปิดให้ anon อย่างเดียว → เพิ่ม authenticated เข้าไปด้วย (anon ยังใช้ได้เหมือนเดิม)
do $$
declare r record;
begin
  for r in
    select schemaname, tablename, policyname, roles
    from pg_policies
    where schemaname in ('public', 'storage')
      and 'anon' = any(roles)
      and not ('authenticated' = any(roles))
      and not ('public' = any(roles))
  loop
    begin
      execute format('alter policy %I on %I.%I to %s', r.policyname, r.schemaname, r.tablename,
        (select string_agg(quote_ident(x), ', ') from unnest(array_append(r.roles, 'authenticated'::name)) x));
    exception when others then
      raise notice 'ข้ามนโยบาย %.% / % (%)', r.schemaname, r.tablename, r.policyname, sqlerrm;
    end;
  end loop;
end $$;

-- 2) สิทธิ์ระดับตาราง/เลขลำดับ: authenticated ต้องทำได้ทุกอย่างที่ anon ทำได้
--    (โปรเจกต์ Supabase ปกติให้มาแล้ว — กันตารางที่สร้างด้วยวิธีอื่นแล้วให้สิทธิ์แค่ anon)
do $$
declare r record;
begin
  for r in
    select c.oid::regclass as tbl, p.priv
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p(priv)
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and has_table_privilege('anon', c.oid, p.priv) and not has_table_privilege('authenticated', c.oid, p.priv)
  loop
    begin
      execute format('grant %s on %s to authenticated', r.priv, r.tbl);
    exception when others then
      raise notice 'ให้สิทธิ์ % บน % ไม่ได้ (%)', r.priv, r.tbl, sqlerrm;
    end;
  end loop;
  for r in
    select c.oid::regclass as seq
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'S'
      -- case = ให้กรอง relkind ก่อนเสมอ (ไม่งั้นฐานอาจเรียกกับ index แล้ว error "is not a sequence")
      and case when c.relkind = 'S' then has_sequence_privilege('anon', c.oid, 'USAGE') and not has_sequence_privilege('authenticated', c.oid, 'USAGE') else false end
  loop
    begin
      execute format('grant usage, select on sequence %s to authenticated', r.seq);
    exception when others then
      raise notice 'ข้ามเลขลำดับ % (%)', r.seq, sqlerrm;
    end;
  end loop;
end $$;

-- 3) ตารางนับการลองรหัสผิด — เปิด RLS แบบไม่มีนโยบาย = เข้าได้เฉพาะฝั่งเซิร์ฟเวอร์ (service_role) เท่านั้น
create table if not exists public.login_attempts (
  id bigint generated always as identity primary key,
  key text not null,
  at timestamptz not null default now()
);
create index if not exists login_attempts_key_at_idx on public.login_attempts (key, at desc);
alter table public.login_attempts enable row level security;
revoke all on public.login_attempts from anon, authenticated;

-- เช็กผล: ควรได้ 0 แถว (ยกเว้นนโยบาย storage ที่ข้ามไป) — ของที่ anon ใช้ได้แต่ authenticated ยังใช้ไม่ได้
select 'policy' as kind, schemaname || '.' || tablename || ' / ' || policyname as name
from pg_policies
where 'anon' = any(roles) and not ('authenticated' = any(roles)) and not ('public' = any(roles))
union all
select 'table', c.relname
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
  and has_table_privilege('anon', c.oid, 'SELECT') and not has_table_privilege('authenticated', c.oid, 'SELECT');
