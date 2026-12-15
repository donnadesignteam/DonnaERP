-- ════════════════════════════════════════════════════════════════
-- สแกน QR ออเดอร์ (scan_advance) × งานติดตั้ง IN — 12ธ.ค.69 · ต่อจาก sql/scan_guard_20261011.sql (แก้แค่ 2 จุด)
--
--  1) ใบงานติดตั้งที่ติ๊กงานเสร็จแล้ว (รอติดตั้ง) ถูกสแกนตัด/เย็บ/แพ็คทีหลัง → เดิมสถานะถอยกลับเป็นขั้นนั้น
--     (รอติดตั้งไม่อยู่ใน flow) · ตอนนี้ถือเป็นขั้นเดียวกับรอจัดส่ง → ตอบ "สแกนไปแล้ว" ไม่ถอย
--     → ใบงานติดตั้งเดิมบนเว็บจริงได้ผลทันทีด้วย
--  2) ออเดอร์ IN ที่ผูกนัดหมาย AP สแกน "จัดส่งแล้ว" ไม่ได้ (ติดตั้งเสร็จต้องสแกน QR ของ AP) ยกเว้นนัดถูกยกเลิก
--     → ยังไม่มีผลกับเว็บจริงจนกว่าระบบนัดหมายขึ้น (ตอนนี้มีแต่ใบทดสอบที่ผูก AP)
--
-- ‼️ รันใน Supabase → SQL Editor (รันซ้ำได้ ปลอดภัย) · ต้องรัน sql/appointments_20261209.sql ไปก่อนแล้ว (ใช้คอลัมน์ appointment_id)
-- ════════════════════════════════════════════════════════════════

create or replace function public.scan_advance(
  p_order_id     uuid,
  p_stage_key    text,
  p_tech_code    text,
  p_tech_name    text,
  p_scanned_term text default ''
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  -- ‼️ ต้องตรงกับ PROD_STATUS_FLOW ใน lib/staff.ts
  flow constant text[] := array['รอดำเนินการ','ตัดผ้าแล้ว','เย็บแล้ว','ตรวจสอบแล้ว','รีดแล้ว','แพ็คแล้ว','รอจัดส่ง','จัดส่งแล้ว'];
  v_label  text;
  v_status text;
  o        record;
  v_now    timestamptz := now();
  v_iso    text;
  v_scan_no text;
  v_hist   jsonb;
  v_people jsonb;
begin
  select m.l, m.s into v_label, v_status from (values
    ('cut','ตัด','ตัดผ้าแล้ว'),
    ('sew','เย็บ','เย็บแล้ว'),
    ('assist','ผู้ช่วยช่าง','ตรวจสอบแล้ว'),
    ('iron','รีด','รีดแล้ว'),
    ('pack','แพ็ค','แพ็คแล้ว'),
    ('rail_pack','แพ็คราง','แพ็คราง'),
    ('shipped','จัดส่งแล้ว','จัดส่งแล้ว')
  ) as m(k, l, s) where m.k = p_stage_key;
  if v_status is null then
    return jsonb_build_object('ok', false, 'result', 'bad_stage');
  end if;

  select * into o from order_entries where id = p_order_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'result', 'not_found');
  end if;

  -- (2) ใบยกเลิก → ไม่เดินสถานะ
  if o.order_status = 'ยกเลิก' then
    return jsonb_build_object('ok', false, 'result', 'cancelled', 'current_status', o.order_status);
  end if;

  v_iso := to_char(v_now at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_scan_no := coalesce(nullif(o.order_number, ''), nullif(p_scanned_term, ''), 'id:' || o.id::text);

  if p_stage_key = 'rail_pack' then
    update order_entries set rail_packed = true, rail_packed_at = v_now, updated_at = v_now where id = o.id;
    insert into production_scans (order_number, stage, status, tech_code, tech_name, scanned_at)
      values (v_scan_no, v_label, v_status, p_tech_code, p_tech_name, v_now);
    return jsonb_build_object('ok', true, 'result', 'done', 'status', v_status, 'at', v_iso);
  end if;

  -- (1) จัดส่งแล้วซ้ำ → ไม่แตะอะไร (ไม่ทับวันที่จัดส่ง ไม่นับผลงานซ้ำ) แต่ตอบ ok ให้หน้าสแกนไปต่อหน้าใส่เลขพัสดุได้เหมือนเดิม
  -- ออเดอร์ IN ของนัดหมาย AP: ติดตั้งแล้ว = นัดติดตั้งเสร็จ (สแกน QR ของ AP) ห้ามสแกนจัดส่งที่ใบ IN · นัดถูกยกเลิก (ส่งของแทน) สแกนได้
  if p_stage_key = 'shipped' and o.appointment_id is not null
     and exists (select 1 from appointments a where a.id = o.appointment_id and coalesce(a.box, 'active') <> 'cancelled') then
    return jsonb_build_object('ok', false, 'result', 'ap_install', 'current_status', o.order_status);
  end if;
  if p_stage_key = 'shipped' and o.order_status = 'จัดส่งแล้ว' then
    return jsonb_build_object('ok', true, 'result', 'already_shipped', 'status', o.order_status);
  end if;

  -- ด่านกันข้ามขั้น: เดินหน้าได้อย่างเดียว
  -- ‼️ รอติดตั้ง (งานติดตั้งผลิตเสร็จ) = ขั้นเดียวกับรอจัดส่ง — เดิมไม่อยู่ใน flow สแกนตัด/แพ็คทีหลังแล้วสถานะถอยกลับ
  if p_stage_key <> 'shipped' and coalesce(array_position(flow, case when o.order_status = 'รอติดตั้ง' then 'รอจัดส่ง' else o.order_status end), 0) >= array_position(flow, v_status) then
    select coalesce(jsonb_agg(t.tech_name order by t.scanned_at), '[]'::jsonb) into v_people
      from production_scans t where t.order_number = v_scan_no and t.stage = v_label;
    return jsonb_build_object('ok', false, 'result', 'already',
      'current_status', coalesce(nullif(o.order_status, ''), 'รอดำเนินการ'),
      'stage', v_label,
      'people', v_people,
      'mine', exists (
        select 1 from production_scans t
         where t.order_number = v_scan_no and t.stage = v_label and t.tech_code = p_tech_code));
  end if;

  if p_stage_key = 'shipped' then
    update order_entries
      set order_status = v_status, shipped_at = v_now, is_urgent = true, updated_at = v_now
      where id = o.id;
  else
    update order_entries set order_status = v_status, updated_at = v_now where id = o.id;
  end if;

  update work_status set status = v_status, status_updated_at = v_now
    where lower(order_number) = lower(coalesce(nullif(o.order_number, ''), '~ไม่มี~'))
       or lower(order_number) = lower(coalesce(nullif(o.customer_name, ''), '~ไม่มี~'));

  insert into production_scans (order_number, stage, status, tech_code, tech_name, scanned_at)
    values (v_scan_no, v_label, v_status, p_tech_code, p_tech_name, v_now);

  v_hist := coalesce(o.status_history, '[]'::jsonb);
  if jsonb_typeof(v_hist) <> 'array' then v_hist := '[]'::jsonb; end if;
  if (v_hist -> -1 ->> 'status') is distinct from v_status then
    update order_entries
      set status_history = v_hist || jsonb_build_object('status', v_status, 'at', v_iso, 'by', p_tech_name)
      where id = o.id;
  end if;

  return jsonb_build_object('ok', true, 'result', 'done', 'status', v_status, 'at', v_iso);
end;
$$;

grant execute on function public.scan_advance(uuid, text, text, text, text) to anon, authenticated;
