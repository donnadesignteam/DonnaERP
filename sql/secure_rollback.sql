-- ย้อนการล็อกฐาน (secure_2_lock_anon.sql) — คืนสิทธิ์ anon แบบก่อนล็อก
-- ใช้ตอนล็อกแล้วมีอะไรพัง ต้องรีบให้ร้านใช้งานได้ก่อน (แก้เสร็จค่อยรัน secure_2 ใหม่)

begin;

-- คืนสิทธิ์ตาราง/วิวของ anon ตามที่เก็บไว้ทีละรายการ
do $$
declare r record;
begin
  for r in select distinct tablename, privilege from private.rls_backup where kind = 'grant'
  loop
    begin
      execute format('grant %s on public.%I to anon', r.privilege, r.tablename);
    exception when others then
      raise notice 'ข้ามสิทธิ์ % บน % (%)', r.privilege, r.tablename, sqlerrm;
    end;
  end loop;
end $$;

grant usage, select, update on all sequences in schema public to anon;
grant execute on all functions in schema public to anon, public;
alter default privileges in schema public grant all on tables to anon;
alter default privileges in schema public grant all on sequences to anon;
alter default privileges in schema public grant execute on functions to anon, public;

-- คืนรายชื่อ role เดิมของนโยบาย + ปิด RLS ตารางที่เดิมไม่ได้เปิด
do $$
declare r record;
begin
  for r in select schemaname, tablename, policyname, roles from private.rls_backup where kind = 'policy'
  loop
    begin
      execute format('alter policy %I on %I.%I to %s', r.policyname, r.schemaname, r.tablename,
        (select string_agg(quote_ident(x), ', ') from unnest(r.roles) x));
    exception when others then
      raise notice 'ข้ามนโยบาย %.% / % (%)', r.schemaname, r.tablename, r.policyname, sqlerrm;
    end;
  end loop;
  for r in select distinct tablename from private.rls_backup where kind = 'rls_was_off'
  loop
    execute format('drop policy if exists authenticated_all on public.%I', r.tablename);
    execute format('alter table public.%I disable row level security', r.tablename);
  end loop;
end $$;

delete from private.rls_backup;

commit;
