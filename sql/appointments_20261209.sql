-- ════════════════════════════════════════════════════════════════════
-- DonnaERP — ระบบนัดหมายงานติดตั้ง (AP0001) แยกจากออเดอร์ (2026-12-09)
-- รันใน Supabase → SQL Editor → กด Run  (รันซ้ำได้ ไม่พัง · เพิ่มอย่างเดียว ไม่ลบ/แก้ของเดิม)
--
-- appointments   = นัดหมาย (หน้าปฏิทินงานติดตั้งใหม่) · งาน: วัดหน้างาน / ติดตั้ง / รอนัดหมาย
--                  สถานะ: รอดำเนินการ / เสร็จ / เสร็จ50% / รอแก้ · กล่อง: active / done (งานเสร็จ) / cancelled
-- order_entries  + appointment_id (ออเดอร์ IN มาจาก AP ไหน · 1 AP มีหลาย IN) + quotation_no (เลข QT ของ Flow)
-- flow_requests  = คิวให้บอทเครื่องร้าน (extension) ไปดึง FlowAccount: ใบเสนอราคา (qt) / ใบเสร็จ (receipt)
-- ════════════════════════════════════════════════════════════════════

create table if not exists public.appointments (
  id                   uuid primary key default gen_random_uuid(),
  serial_no            text unique,
  appointment_datetime timestamptz,
  work_type            text not null default 'รอนัดหมาย',
  status               text not null default 'รอดำเนินการ',
  box                  text not null default 'active',
  customer_name        text,
  platform             text,
  measure_fee          numeric,
  payment_status       text not null default 'ยังไม่ชำระ',
  receipt_no           text,
  receipt_checked_at   timestamptz,
  receipt_note         text,
  province             text,
  install_zone         text,
  technician           text,
  address              text,
  phone                text,
  location_link        text,
  notes                text,
  status_history       jsonb not null default '[]'::jsonb,
  legacy_installation_id uuid,
  done_at              timestamptz,
  cancelled_at         timestamptz,
  actor_code           text,
  actor_name           text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index if not exists appointments_box_idx on public.appointments(box);
create index if not exists appointments_dt_idx on public.appointments(appointment_datetime);
alter table public.appointments enable row level security;
drop policy if exists appointments_all on public.appointments;
create policy appointments_all on public.appointments for all using (true) with check (true);

alter table public.order_entries add column if not exists appointment_id uuid references public.appointments(id) on delete set null;
alter table public.order_entries add column if not exists quotation_no text;
alter table public.order_entries add column if not exists export_to text;   -- ส่งออก: 'ลูกค้า' หรือชื่อช่าง
create index if not exists order_entries_appointment_idx on public.order_entries(appointment_id);

create table if not exists public.flow_requests (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null,            -- qt / receipt
  doc_no     text not null,            -- QT2026120019 / RE2026120005
  ref_id     uuid,                     -- receipt → appointments.id
  status     text not null default 'pending',   -- pending / done / error
  result     jsonb,
  error      text,
  created_at timestamptz not null default now(),
  done_at    timestamptz
);
create index if not exists flow_requests_pending_idx on public.flow_requests(status, created_at);
alter table public.flow_requests enable row level security;
drop policy if exists flow_requests_all on public.flow_requests;
create policy flow_requests_all on public.flow_requests for all using (true) with check (true);

-- เว็บรอผลดึง QT แบบสด (หมุนรอ)
do $$ begin
  begin alter publication supabase_realtime add table public.flow_requests; exception when others then null; end;
  begin alter publication supabase_realtime add table public.appointments; exception when others then null; end;
end $$;

-- ตรวจหลังรัน
select 'appointments' t, count(*) from public.appointments
union all select 'flow_requests', count(*) from public.flow_requests;
