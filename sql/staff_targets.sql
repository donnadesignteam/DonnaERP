-- เป้ายอดตัดผ้า/ยอดเย็บผ้ารายเดือน (หน้า /staff/cutting, /staff/sewing) — 8 ธ.ค. 69
-- 1 แถว = เป้าของ 1 แผนก 1 เดือน · เดือนที่ไม่มีแถว = ใช้เป้าของเดือนล่าสุดก่อนหน้า (ไม่มีเลย = 6,500 ม.)
-- รันใน Supabase → SQL Editor

create table if not exists public.staff_targets (
  kind        text not null,                -- 'cut' = ยอดตัด · 'sew' = ยอดเย็บ
  month       text not null,                -- 'YYYY-MM'
  meters      numeric not null,
  updated_by  text,
  updated_at  timestamptz not null default now(),
  primary key (kind, month)
);

alter table public.staff_targets enable row level security;

drop policy if exists staff_targets_all on public.staff_targets;
create policy staff_targets_all on public.staff_targets
  for all using (true) with check (true);

-- ตรวจหลังรัน
select * from public.staff_targets order by kind, month;
