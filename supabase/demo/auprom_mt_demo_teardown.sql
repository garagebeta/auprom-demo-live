-- ลบเว็บสาธิตออกจากฐานข้อมูลทั้งหมด (ข้อมูลทดลองย้าย + บัญชีเว็บ) — ไม่แตะ schema อื่น
begin;
drop schema if exists auprom_mt_demo_app cascade;
drop schema if exists auprom_mt_demo cascade;
drop role if exists auprom_demo_app;
drop role if exists auprom_demo_rls;
commit;
