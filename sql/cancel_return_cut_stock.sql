-- ออเดอร์ถูกยกเลิกหลังตัดผ้าแล้วแต่ยังไม่เย็บ → คืนผ้าที่ตัดสต็อกไป (stock_cuts) กลับเข้าสต็อก — user สั่ง 8 ธ.ค. 69
--   ยอดตัด/ยอดเย็บของช่างยังนับเหมือนเดิม (ไม่แตะ production_scans)
--   เย็บแล้วค่อยยกเลิก = ไม่คืนผ้า → ม่านไปอยู่หมวดสต็อก แท็บ "งานยกเลิก-ตีกลับ" ให้ช่างสแกนใช้ (lib/cancelledReturns.ts มีอยู่แล้ว)
--   ‼️ มีผลเมื่อเปิดตัดสต็อกอัตโนมัติแล้ว (STOCK_CUT_ON ใน app/scan/page.tsx) — ตอนนี้ยังไม่มี stock_cuts ให้คืน
-- รันใน Supabase → SQL Editor · รันซ้ำได้

create or replace function public.return_cut_stock_on_cancel() returns trigger language plpgsql as $$
declare
  c record;
  sewn boolean;
begin
  if new.order_status is distinct from 'ยกเลิก' or old.order_status is not distinct from 'ยกเลิก' then return new; end if;
  if coalesce(btrim(new.order_number), '') = '' then return new; end if;

  -- เย็บแล้วหรือเลยขั้นเย็บไปแล้ว (ดูทั้งสแกนเย็บ และประวัติสถานะ)
  sewn := exists (select 1 from production_scans where order_number = new.order_number and stage = 'เย็บ')
       or exists (
            select 1 from jsonb_array_elements(case when jsonb_typeof(new.status_history::jsonb) = 'array' then new.status_history::jsonb else '[]'::jsonb end) h
            where h->>'status' in ('เย็บแล้ว', 'ตรวจสอบแล้ว', 'รีดแล้ว', 'แพ็คแล้ว', 'รอจัดส่ง', 'รอติดตั้ง', 'จัดส่งแล้ว', 'งานเสร็จ'));
  if sewn then return new; end if;

  perform pg_advisory_xact_lock(hashtext('stock_cut:' || new.order_number));
  for c in select * from stock_cuts where scan_no = new.order_number for update loop
    if c.deducted > 0 then
      update stock set remaining_meters = coalesce(remaining_meters, 0) + c.deducted, updated_at = now() where id::text = c.stock_id;
    end if;
    delete from stock_cuts where scan_no = c.scan_no and stock_id = c.stock_id;
  end loop;
  return new;
exception when others then
  return new;   -- คืนสต็อกพลาดต้องไม่ทำให้กดยกเลิกออเดอร์ไม่ได้
end $$;

drop trigger if exists return_cut_stock_on_cancel on public.order_entries;
create trigger return_cut_stock_on_cancel after update of order_status on public.order_entries
  for each row execute function public.return_cut_stock_on_cancel();

-- ตรวจ
select tgname from pg_trigger where tgname = 'return_cut_stock_on_cancel';
