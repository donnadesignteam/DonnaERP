-- แก้ช่องสีที่หลุดผิดช่องในออเดอร์เก่า (กฎเดียวกับ cleanColorFields ใน lib/fabrics.ts) — 2026-12-08
begin;

-- ทุกข้อทำเฉพาะรายการที่เข้าเงื่อนไข รายการอื่นคงเดิม
create or replace function pg_temp.fix_item(it jsonb) returns jsonb language plpgsql as $$
declare
  code text := coalesce(it->>'color_code', '');
  name text := trim(coalesce(it->>'color_name', ''));
  t text;
  m text[];
begin
  if it->>'type' like '%วอลเปเปอร์%' then return it; end if;
  -- 1) สระ/วรรณยุกต์ที่ติดรหัส ("็HB87" → "HB87")
  if code ~ '[A-Za-z0-9]' then
    code := trim(regexp_replace(code, '(^|[^ก-ฮะ-๎])[ัิ-ฺ็-๎]+', '\1', 'g'));
  end if;
  -- 2) รหัสมีชื่อสีต่อท้าย ("HB26 ชินนาม่อน ·" → รหัส HB26 + ชื่อ ชินนาม่อน)
  m := regexp_match(code, '^([A-Za-z][A-Za-z. ]{0,6}[ -]?[0-9][A-Za-z0-9_/.-]*)[[:space:]]+(.*([ก-ฮ]|[A-Za-z]{2}).*)$');
  if m is not null then
    code := trim(m[1]);
    t := trim(regexp_replace(regexp_replace(m[2], '^สี', ''), '[[:space:]·,]+$', ''));
    if name = '' then name := t;
    elsif t <> '' and position(t in name) = 0 then
      it := it || jsonb_build_object('note', trim(coalesce(it->>'note', '') || ' ' || t));
    end if;
  end if;
  -- 3) ม่านตาไก่ที่ช่องสีเป็นแค่สีห่วง → ช่องสีตาไก่
  t := regexp_replace(name, '[[:space:]]', '', 'g');
  if code = '' and it->>'type' like '%ตาไก่%'
     and t ~ '^((สุ่ม)?(สี)?(ตาไก่)?(สุ่ม)?(สี)?(สัก|สีก|โอ๊ค|โอ๊ก)|(ตาไก่|สุ่ม)(สุ่ม)?(สี)?(ขาว|ดำ|เงิน))$' then
    if trim(coalesce(it->>'eyelet_color', '')) = '' then
      it := it || jsonb_build_object('eyelet_color', case
        when t ~ 'สัก|สีก' then 'สีสัก' when t ~ 'โอ๊' then 'สีโอ๊ค'
        when t ~ 'ขาว' then 'สีขาว' when t ~ 'ดำ' then 'สีดำ' else 'สีเงิน' end);
    end if;
    name := '';
  end if;
  -- 4) ช่องสีเหลือแค่ "สูงพิเศษ" → หมายเหตุ
  if code = '' and t = 'สูงพิเศษ' then
    it := it || jsonb_build_object('note', trim(coalesce(it->>'note', '') || ' สูงพิเศษ'));
    name := '';
  end if;
  if trim(code) is distinct from trim(coalesce(it->>'color_code', '')) then it := it || jsonb_build_object('color_code', code); end if;
  if name is distinct from trim(coalesce(it->>'color_name', '')) then it := it || jsonb_build_object('color_name', name); end if;
  return it;
end $$;

update order_entries o
set items = (select jsonb_agg(pg_temp.fix_item(e.it) order by e.ord) from jsonb_array_elements(o.items) with ordinality e(it, ord))
where jsonb_typeof(o.items) = 'array'
  and exists (select 1 from jsonb_array_elements(o.items) e(it) where pg_temp.fix_item(e.it) <> e.it);

commit;
