-- auprom_dev v2 ขั้น 2/4: VALIDATE FK ที่เพิ่มแบบ NOT VALID (ไม่รันอัตโนมัติ)
-- รันหลัง backfill (ขั้น 1) VALIDATE ใช้ล็อก SHARE UPDATE EXCLUSIVE ไม่บล็อกการอ่าน/เขียนปกติ
-- สร้างจาก supabase/templates ด้วย scripts/gen-schema-v2.sh (อย่าแก้ตรง ๆ)
-- ไม่ครอบ transaction เดียวโดยเจตนา: แต่ละคำสั่ง commit เอง ถ้าตารางใหญ่ไม่ต้องถือล็อกต่อเนื่อง
set lock_timeout = '5s';
set statement_timeout = '600s';

alter table auprom_dev.jobs validate constraint jobs_branch_fk;
alter table auprom_dev.job_counters validate constraint job_counters_branch_fk;
