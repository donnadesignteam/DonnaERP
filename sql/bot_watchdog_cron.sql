-- ตัวเฝ้าบอทเครื่องร้าน: ทุก 10 นาที ให้ Supabase เรียก /api/bot-watchdog
-- (บอทเงียบเกิน 45 นาที → แจ้ง Telegram · เตือนซ้ำทุก 3 ชม. · กลับมาแล้วแจ้ง ✅)
-- รันครั้งเดียวใน Supabase → SQL Editor · รันซ้ำได้ (ลบงานเดิมก่อน)
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('bot-watchdog') where exists (select 1 from cron.job where jobname = 'bot-watchdog');

select cron.schedule(
  'bot-watchdog',
  '*/10 * * * *',
  $$ select net.http_get(url := 'https://donna-erp.vercel.app/api/bot-watchdog', timeout_milliseconds := 20000) $$
);

-- เช็กว่าตั้งแล้ว: select jobname, schedule, active from cron.job;
-- ดูผลรอบล่าสุด: select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
-- ปิดตัวเฝ้า:    select cron.unschedule('bot-watchdog');
