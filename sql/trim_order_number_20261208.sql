-- เลขออเดอร์มีช่องว่างหน้า/หลัง (เช่น " 2610107PKFEX54") → นำเข้าไฟล์/บอท Shopee เช็กซ้ำไม่เจอ แล้วสร้างใบใหม่ซ้ำ
-- พบ 68 ใบ (8 ธ.ค. 69) · แก้: ตัดช่องว่างทุกตารางที่มีคอลัมน์ order_number + trigger ตัดให้เองทุกครั้งที่บันทึก
-- รันใน Supabase → SQL Editor

do $$
declare t record;
begin
  for t in
    select table_name from information_schema.columns
    where table_schema = 'public' and column_name = 'order_number' and data_type = 'text'
      and table_name in (select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE')
  loop
    execute format('update public.%I set order_number = btrim(order_number) where order_number <> btrim(order_number)', t.table_name);
  end loop;
end $$;

create or replace function public.trim_order_number() returns trigger language plpgsql as $$
begin
  if new.order_number is not null then new.order_number := nullif(btrim(new.order_number), ''); end if;
  return new;
end $$;

drop trigger if exists trim_order_number on public.order_entries;
create trigger trim_order_number before insert or update of order_number on public.order_entries
  for each row execute function public.trim_order_number();

-- ตรวจ: ต้องได้ 0
select count(*) as spaced from public.order_entries where order_number <> btrim(order_number);
