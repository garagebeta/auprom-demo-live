-- auprom_dev v2 ขั้น 3/4: บังคับ branch_id not null บน jobs และ job_counters (ไม่รันอัตโนมัติ)
-- รันหลังขั้น 1 และ 2 ผ่านแล้ว และแอปทุกตัวที่เขียน jobs/job_counters ส่ง branch_id แล้ว
-- (ไม่งั้น insert ของแอปเก่าจะ error) ใช้ check constraint ที่ validate แล้วเพื่อให้ set not null ไม่ต้องสแกนตารางซ้ำ
-- สร้างจาก supabase/templates ด้วย scripts/gen-schema-v2.sh (อย่าแก้ตรง ๆ)
begin;
set local lock_timeout = '5s';
set local statement_timeout = '600s';

do $nn$
declare
  n bigint;
begin
  select count(*) into n from auprom_dev.jobs where branch_id is null;
  if n > 0 then raise exception 'jobs ยังมี branch_id ว่าง % แถว รัน backfill ก่อน', n; end if;
  select count(*) into n from auprom_dev.job_counters where branch_id is null;
  if n > 0 then raise exception 'job_counters ยังมี branch_id ว่าง % แถว รัน backfill ก่อน', n; end if;
end
$nn$;

alter table auprom_dev.jobs add constraint jobs_branch_required check (branch_id is not null) not valid;
alter table auprom_dev.jobs validate constraint jobs_branch_required;
alter table auprom_dev.jobs alter column branch_id set not null;
alter table auprom_dev.jobs drop constraint jobs_branch_required;

alter table auprom_dev.job_counters add constraint job_counters_branch_required check (branch_id is not null) not valid;
alter table auprom_dev.job_counters validate constraint job_counters_branch_required;
alter table auprom_dev.job_counters alter column branch_id set not null;
alter table auprom_dev.job_counters drop constraint job_counters_branch_required;

-- unique บางส่วนสำหรับ branch ว่าง หมดความหมายแล้ว (ไม่มีแถวว่างอีก) ลบได้
drop index if exists auprom_dev.auprom_dev_jobs_no_null_branch;

commit;
