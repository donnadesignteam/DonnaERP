-- สัญญาณ "ยังทำงานอยู่" ของบอทเครื่องร้าน (extension-shopee ส่งทุกจบรอบ ~15 นาที) — donna-shift อ่านไปโชว์ไฟสถานะ
create table if not exists public.bot_heartbeat (
  bot text primary key,
  at timestamptz not null default now(),
  version text,
  ok boolean default true,
  msg text
);
alter table public.bot_heartbeat enable row level security;
grant select, insert, update on public.bot_heartbeat to authenticated, service_role;
drop policy if exists bot_heartbeat_rw on public.bot_heartbeat;
create policy bot_heartbeat_rw on public.bot_heartbeat for all to authenticated using (true) with check (true);
