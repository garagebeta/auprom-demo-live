-- auprom_dev v2 ขั้น 4/4: สลับ unique ของ job_counters จาก (shop_id, legacy_id) เป็นแยกตามสาขา (ไม่รันอัตโนมัติ)
-- สร้างจาก supabase/templates ด้วย scripts/gen-schema-v2.sh (อย่าแก้ตรง ๆ)
--
-- ทำไมต้องสลับ: ตัวนับเลขงานรูปแบบ OP-YYMM-NNN ใช้ legacy_id เป็นคีย์รายเดือน (เช่น 'OP-2612-')
-- unique เดิม (shop_id, legacy_id) ทำให้สองสาขาในเดือนเดียวกันมีตัวนับของตัวเองไม่ได้
-- unique ใหม่ auprom_dev_job_counters_branch_uniq (shop_id, สาขา, legacy_id) ถูกสร้างไว้แล้วใน migration
-- จึงสลับได้โดยไม่มีช่วงที่ไม่มี unique คุมอยู่ (สร้างใหม่ก่อน ลบเก่าทีหลัง)
--
-- เงื่อนไขก่อนรัน:
--   1) backfill (ขั้น 1) เสร็จและ set not null (ขั้น 3) แล้ว
--   2) โค้ดแอป/สคริปต์ที่ใช้ ON CONFLICT (shop_id, legacy_id) ของ job_counters (เช่น scripts/auprom-tables/emit-sql.mjs)
--      ต้องแก้เป็น ON CONFLICT (shop_id, branch_id, legacy_id) ก่อน ไม่งั้น insert จะ error
--   3) การย้อนกลับ (rollback) หลังสลับ: จะคืน unique เดิมให้ ถ้ามีตัวนับหลายสาขา legacy_id ซ้ำ ต้องรวมให้เหลือหนึ่งแถวก่อน
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $sw$
begin
  if not exists (select 1 from pg_class where relname = 'auprom_dev_job_counters_branch_uniq' and relnamespace = 'auprom_dev'::regnamespace) then
    raise exception 'ไม่พบ unique ใหม่ ให้รัน migration v2 ก่อน';
  end if;
  if exists (select 1 from pg_attribute where attrelid = 'auprom_dev.job_counters'::regclass and attname = 'branch_id' and not attnotnull) then
    raise exception 'job_counters.branch_id ยังไม่ not null ให้รันขั้น 3 ก่อน';
  end if;
end
$sw$;

alter table auprom_dev.job_counters drop constraint if exists job_counters_shop_id_legacy_id_key;

commit;
