# auprom schema v2 — สาขา ผู้ใช้/สิทธิ์ เคลม เงินสด สต๊อก

> โครงสร้างหลายอู่ (garage_id ทุกตาราง) อยู่ที่ `docs/multi-tenant-design.md` — schema ใหม่ `auprom_mt*` แยกจาก v2

ไฟล์ทั้งหมดอยู่ใต้ `supabase/` และ **ไม่ถูกโหลดโดยแอป** (แอปยังอ่านเขียน `garage.json`) ห้ามรันกับฐานจริงจนกว่าเจ้าของอนุมัติ

## ไฟล์

| ไฟล์ | หน้าที่ |
|---|---|
| `supabase/migrations/20261118071000_auprom.sql` / `_dev.sql` | base (shops, jobs, job_counters ฯลฯ) ต้องมีก่อน v2 |
| `supabase/migrations/20261204090000_auprom_v2.sql` / `_dev.sql` | v2 (schema `auprom` / `auprom_dev`) |
| `supabase/rollbacks/20261204090000_auprom_v2.sql` / `_dev.sql` | ย้อน v2 |
| `supabase/manual/auprom_v2_1_backfill*.sql` | ขั้น 1: สาขาหลักของทุกร้าน + ใส่ `branch_id` (หยุดถ้าเลขงานซ้ำ) |
| `supabase/manual/auprom_v2_2_validate_fks*.sql` | ขั้น 2: VALIDATE FK ที่เพิ่มแบบ NOT VALID |
| `supabase/manual/auprom_v2_3_set_not_null*.sql` | ขั้น 3: `branch_id` not null |
| `supabase/manual/auprom_v2_4_swap_counter_unique*.sql` | ขั้น 4: สลับ unique ตัวนับเลขงานเป็นแยกสาขา |
| `supabase/templates/*.tpl` | ต้นฉบับเดียว — ไฟล์ prod/dev สร้างด้วย `scripts/gen-schema-v2.sh` (ต่างกันที่ชื่อ schema เท่านั้น) |
| `scripts/test-schema-v2.sh` | ทดสอบทั้งชุดบน Postgres ชั่วคราวในเครื่อง |

ห้ามแก้ไฟล์ `.sql` ตรง ๆ ให้แก้ template แล้วรัน `scripts/gen-schema-v2.sh` (เทสต์ตรวจว่าตรงกัน)

## ลำดับใช้งาน (หลังเจ้าของอนุมัติ ทีละ schema เริ่มที่ dev)

1. **dump ฐานก่อนเสมอ** แล้วเก็บไว้นอก repo เช่น `supabase db dump --linked -f <ไฟล์>.sql` (ห้าม commit)
2. รัน base (ถ้ายังไม่มี) แล้วรัน v2 migration — รันซ้ำได้ ทั้งไฟล์เป็น transaction เดียว มี guard ตรวจ base ครบและเลขงานซ้ำ
3. ตรวจผล แล้วค่อยรันขั้น manual 1 → 2 → 3 → 4 ตามลำดับ (แต่ละขั้นมีคำอธิบายเงื่อนไขในหัวไฟล์)
   - ขั้น 4 ต้องแก้ `ON CONFLICT (shop_id, legacy_id)` ของ job_counters ในสคริปต์ import (`scripts/auprom-tables/emit-sql.mjs` ถ้ามี) เป็น `(shop_id, branch_id, legacy_id)` ก่อน
4. ย้อนกลับ: รัน rollback ของ schema นั้น ถ้ามีข้อมูลไฟล์จะหยุดเอง ให้ dump แล้วแก้บรรทัด `set_config('auprom.rollback_confirm', 'no', true)` เป็น `'yes'`
   - rollback หลังขั้น 4 จะคืน unique (shop_id, legacy_id) ของ job_counters ถ้ามีตัวนับหลายสาขา legacy_id เดียวกันจะ error และย้อนทั้งหมด ให้รวมตัวนับก่อน
   - หลัง rollback `branch_id` หาย เลขงานของคนละสาขาที่ซ้ำกันจะชนกันเมื่อรัน v2 ใหม่ (guard จะหยุดและบอก) ต้องแก้หรือติด `duplicate_flag` ก่อน

## แนวทางที่ใช้ (และเหตุผล)

- **Transaction + timeout:** ทุกไฟล์ `begin … commit` และ `set local lock_timeout='5s'`, `statement_timeout` กันล็อกตารางค้าง และไม่เหลือสถานะครึ่งทาง
- **Index:** สร้างแบบปกติใน transaction (ตารางใหม่ว่าง ส่วน `jobs`/`job_counters` ล็อกสั้นครั้งเดียว) `CREATE INDEX CONCURRENTLY` รันใน transaction ไม่ได้ ถ้า `jobs` เกินราว 100,000 แถว ให้สร้าง index ของ `jobs` ที่ชื่อเดียวกันด้วย CONCURRENTLY ด้วยมือก่อน แล้วรัน migration (`if not exists` จะข้าม)
- **FK บนตารางเดิม** (`jobs`, `job_counters`): `NOT VALID` ใน migration แล้ว VALIDATE ในขั้น 2 (ไม่บล็อกการเขียน)
- **`branch_id` ว่างระหว่างย้ายข้อมูล:** FK แบบ MATCH SIMPLE ข้ามแถวที่ว่าง จึงมี unique บางส่วนกันเลขงานซ้ำระดับร้านระหว่างนั้น และมีขั้น 3 บังคับ not null
- **Trigger `touch_row`:** อัปเดต `updated_at` และ `version = version + 1` อัตโนมัติ (เฉพาะเมื่อค่าเปลี่ยนจริง) บนตารางใหม่ทั้ง 10 ตาราง
- **RLS:** `enable` + `force` + นโยบายปฏิเสธ `anon`/`authenticated` + `revoke` + `grant` เฉพาะ `service_role` (ฟังก์ชัน `touch_row` ก็ revoke จาก `anon`/`authenticated`)
- **กติกาข้อมูลที่ฐานบังคับ:** อีเมลตัวพิมพ์เล็กและ unique, ยอดเงิน/จำนวนไม่ติดลบ, `discount_pct` 0–100, `payments.direction` สอดคล้องกับ `kind` (refund/expense = out), payment ที่ผูก claim ต้องเป็นงานเดียวกัน, สต๊อกเคลื่อนไหวต้องสาขาตรงกับสินค้า
- **ยังไม่บังคับที่ฐาน (ตัดสินใจภายหลัง):** `claims.branch_id` ต้องตรงกับ `jobs.branch_id` (ต้องใช้ trigger หลัง not null), จำนวนสาขาไม่เกิน `shop_plans.branch_quota`

## ทดสอบ

```sh
PGBIN=/path/to/postgres/bin scripts/test-schema-v2.sh
```

สร้าง Postgres ชั่วคราว (ไม่ต่อฐานจริง) ลำดับ base → v2 → v2 ซ้ำ → backfill → validate → not null → swap → rollback → rollback ซ้ำ → v2 อีกรอบ พร้อมเทสต์ลบ (เลขงานซ้ำ, อีเมลตัวพิมพ์ใหญ่, ยอดติดลบ, สต๊อกข้ามสาขา, สิทธิ์ anon/authenticated ฯลฯ) ออกรหัส 0 เมื่อผ่านทั้งหมด

## ข้อควรรู้เรื่อง RLS

ตารางในไฟล์นี้ `force row level security` ดังนั้นต้องเชื่อมต่อด้วย role ที่มี `BYPASSRLS` (เช่น `service_role`/`postgres`) เท่านั้น role ธรรมดาที่ไม่มีนโยบายอนุญาตจะอ่านไม่ได้
