# ออกแบบฐานข้อมูลหลายอู่ (multi-tenant) — อู่พร้อม

สถานะ: **ร่างพร้อมทดสอบ อยู่บน branch `feature/multi-tenant-schema` ของ repo demo เท่านั้น**
ไม่ได้ merge ไม่ได้ deploy ไม่ได้แตะระบบจริง (garage.json, Storage, schema `auprom` / `auprom_dev` / `public`)

## สรุปสั้น (ภาษาไทย)

- ทุกตารางมีคอลัมน์ **`garage_id`** (รหัสอู่) — ข้อมูลของแต่ละอู่แยกขาดกัน ทั้ง 10 เมนู ใบงาน สาขา พนักงาน สต็อก ลูกค้า รถ เงิน เอกสารพิมพ์ ตั้งค่า ประวัติ
  ยกเว้นตารางเดียวคือ `app_users` (ตัวตนของคน) เพราะคนหนึ่งคนอยู่ได้หลายอู่
- ตารางที่ผูกสาขามี **`branch_id`** เพิ่ม: ใบงานและทุกอย่างในใบงาน เงิน ปิดยอด สต็อก ตัวนับเลขเอกสาร
- **อ้างข้ามอู่ไม่ได้ด้วยโครงสร้าง**: กุญแจทุกเส้นเป็นแบบผสม `(garage_id, …)` เช่น ใบงานอู่ A ชี้ลูกค้าอู่ B ไม่ได้ ฐานข้อมูลปฏิเสธเอง
  รายการในใบงานต้องอยู่สาขาเดียวกับใบงาน และห้ามย้ายแถวข้ามอู่ (มี trigger กัน)
- **เลขงาน/เลขเอกสารห้ามซ้ำในสาขาเดียวกัน** แต่ต่างสาขาหรือต่างอู่ใช้เลขเดียวกันได้ ออกเลขด้วย `next_doc_no()` (ไม่ซ้ำแม้กดพร้อมกัน)
- **เจ้าของคนเดียวมีหลายอู่ได้ อู่มีหลายสาขาได้ พนักงานมีบัญชีของตัวเอง** และมีสิทธิ์ต่ออู่/ต่อสาขา (ตาราง `memberships`)
  มีบทบาท **viewer = อ่านอย่างเดียวจริง** และ **ช่าง/ผู้รับเหมาเห็นเฉพาะใบงานที่มีชื่อตัวเอง** — บังคับที่ฐานข้อมูล (RLS) ไม่ใช่แค่ซ่อนในหน้าจอ
- **เว็บ .com เดียวทุกอู่ใช้ร่วมกัน**: ผู้ใช้ล็อกอินครั้งเดียว แล้วเลือกอู่ที่ตัวเองเป็นสมาชิก ระบบส่งรหัสอู่ที่เลือกไปกับทุกคำขอ
  ฐานข้อมูลตรวจซ้ำทุกครั้งว่าเป็นสมาชิกจริง ไม่ได้เลือกอู่ = ไม่เห็นข้อมูลอู่ไหนเลย
- **ย้ายข้อมูลจาก garage.json** ได้ด้วยฟังก์ชัน `import_garage_json()` (หนึ่งไฟล์ = หนึ่งอู่ + สาขาหลัก) และย้อนได้ด้วย `undo_import()`
  มี rollback ลบทั้ง schema (หยุดเองถ้ามีข้อมูล)
- **ผลทดสอบ**: ฐาน Postgres ในเครื่อง 158/158 ผ่าน, ตัวช่วยฝั่งแอป 14/14, สคริปต์ import 4/4, ชุดเดิมทั้งหมดยังผ่าน
  และทดสอบบน Supabase จริงใน schema แยก `auprom_mt_test` (เจ้าของอนุมัติ) 21/21 ผ่าน แล้วลบข้อมูลทดสอบออกหมด
- **ต้องให้เจ้าของตัดสินใจ** อยู่หัวข้อ 10 (แต่ละข้อเลือกค่าเริ่มต้นที่ปลอดภัยไว้แล้ว)

## 1. ระบบจริงตอนนี้ (จาก ZIP 4 ธ.ค. — `/workspace/live-map-20261204/report.md`)

- ข้อมูลหนึ่งอู่ = ไฟล์ JSON เดียว `shops/<ownerKey>/garage.json` (`ownerKey = email:<อีเมลตัวเล็ก>`) มี `shop`, `customers[]`, `jobs[]`, `blacklist[]`
- ไม่มีแถวไหนมีรหัสอู่หรือรหัสสาขา แยกกันด้วย "ไฟล์" เท่านั้น ไม่มีสาขาจริง (มีแค่ข้อความ "สาขา" บนเอกสารภาษี) หนึ่งอีเมล = หนึ่งอู่
- พนักงานเป็นรายชื่อใน `shop` ไม่ใช่บัญชี ข้อจำกัดของช่างเป็นแค่การซ่อนในหน้าจอ
- เมนูในแถบล่าง 10 เมนู: หน้าหลัก, งานซ่อม, นัดคิว, อัลบั้ม, รับรถ, ชีต, รายงาน, ประวัติการแก้ไข, บัญชี, ตัดสต็อก-อะไหล่
  และหน้าในหัวจอ: ลูกค้า, ตั้งค่าอู่, Developer
- ใบงานมีเอกสารพิมพ์ 4 แบบ: ใบรับรถ, ใบแจ้งหนี้, ใบเสนอราคา, ใบ Job

### เมนู → ตารางใหม่ (ทุกตารางมี garage_id)

| เมนู | ตารางที่ใช้ |
|---|---|
| หน้าหลัก / งานซ่อม / ชีต | `jobs`, `customers`, `vehicles`, `job_assignments` |
| นัดคิว | `jobs` (appointment_at, promised_at, status), `notification_settings` |
| อัลบั้ม | `job_photos`, `media` |
| รับรถ | `jobs`, `customers`, `vehicles`, `job_print_docs` (ใบรับรถ), `job_counters` |
| รายงาน / บัญชี | `jobs`, `claims`, `job_installments`, `job_money_notes`, `payments`, `cash_closings` |
| ประวัติการแก้ไข | `job_history`, `audit_log` |
| ตัดสต็อก-อะไหล่ | `stock_items`, `stock_moves` |
| ลูกค้า | `customers`, `vehicles`, `blacklist_entries` |
| ตั้งค่าอู่ | `garages`, `branches`, `staff`, `memberships`, `garage_settings`, `notification_settings`, `insurers`, `car_brands`, `part_catalog` |
| Developer | `device_seats`, `import_batches`, `audit_log` |
| ใบงาน (หน้า /jobs/…) และเอกสารพิมพ์ 4 แบบ | `jobs` + `job_work_lines`, `job_damages`, `claims`, `claim_lines`, `job_labor_lines`, `job_part_lines`, `job_qc_items`, `job_installments`, `job_money_notes`, `job_photos`, `job_documents`, `job_print_docs` |

## 2. รายการตาราง (schema `auprom_mt` / `auprom_mt_dev` / `auprom_mt_test`)

ขอบเขต: **อู่** = garage_id อย่างเดียว (ใช้ร่วมทุกสาขา) · **สาขา** = garage_id + branch_id · **ตัวตน** = ไม่มี garage_id

| ตาราง | คอลัมน์ tenant | ขอบเขต | ห้ามซ้ำ (scoped unique) | มาจาก garage.json |
|---|---|---|---|---|
| `app_users` | — | ตัวตน | email (ตัวเล็ก) | อีเมลเจ้าของตอน import |
| `garages` | garage_id (PK) | อู่ | slug, legacy_owner_key | `shop` name/phone/address, `ownerKey` |
| `branches` | garage_id, branch_id | สาขา | (garage, code), สาขาหลัก 1 ต่ออู่ | `shop.docs.branch` → สาขาหลัก |
| `memberships` | garage_id, branch_id (ว่าง = ทั้งอู่) | อู่/สาขา | (garage, user, role, branch) | เจ้าของจาก import |
| `staff` | garage_id, branch_id | อู่/สาขา | (garage, ชื่อ), (garage, user) | owners/managers/creators/accountants/advisors/mechanics/contractors/qcInspectors |
| `garage_settings` | garage_id | อู่ | 1 แถวต่ออู่ | `shop.docs` (ยกเว้น branch), repairQc, preQc |
| `notification_settings` | garage_id (+user_id) | อู่/รายคน | (garage, user) | alertLeadDays, browserNotify, showQcBell, dismissedAlerts |
| `insurers` | garage_id | อู่ | (garage, ชื่อ) | `shop.insurers` |
| `car_brands` | garage_id | อู่ | (garage, ชื่อ) | `shop.brands` |
| `part_catalog` | garage_id | อู่ | (garage, ชื่อ) | `shop.parts` |
| `customers` | garage_id | อู่ | (garage, legacy_id) | `customers[]` |
| `vehicles` | garage_id | อู่ | (garage, ทะเบียนแบบตัดช่องว่าง/ขีด) | ทะเบียน/ยี่ห้อ/รุ่น/VIN จาก `jobs[]` |
| `blacklist_entries` | garage_id | อู่ | — | `blacklist[]` |
| `job_counters` | garage_id, branch_id | สาขา | PK (garage, branch, doc_type, prefix) | เลขสูงสุดเดิมของแต่ละ prefix |
| `jobs` | garage_id, branch_id | สาขา | (garage, branch, job_no) ยกเว้นแถวติด duplicate_flag; (garage, legacy_id) | `jobs[]` |
| `job_assignments` | garage_id, branch_id | สาขา | (garage, job, staff, duty) | advisor, mechanic, qcBy, laborLines[].names |
| `job_work_lines` | garage_id, branch_id | สาขา | — | `workLines` |
| `claims` | garage_id, branch_id | สาขา | — | `claims[]` (EMCS อยู่คอลัมน์ emcs) |
| `claim_lines` | garage_id, branch_id | สาขา | — | `claims[].lines` |
| `job_damages` | garage_id, branch_id | สาขา | — | `damages[]` |
| `job_labor_lines` | garage_id, branch_id | สาขา | — | `laborLines` |
| `job_part_lines` | garage_id, branch_id | สาขา | — | `partLines` (list=part), `cashLines` (list=cash) |
| `job_qc_items` | garage_id, branch_id | สาขา | — | `qcItems` (repair), `preQcItems` (pre) |
| `job_installments` | garage_id, branch_id | สาขา | — | `installments` |
| `job_money_notes` | garage_id, branch_id | สาขา | — | `charges` ของงาน/เคลม, `extras`, `oldDamages` |
| `job_photos` | garage_id, branch_id | สาขา | — | album, afterAlbum, partsAlbum, damages[].photos, claims[].album |
| `job_documents` | garage_id, branch_id | สาขา | — | `docs[]` |
| `job_print_docs` | garage_id, branch_id | สาขา | (garage, branch, doc_type, doc_no); (garage, job, doc_type, doc_key) | ใบรับรถ (intake), ใบ Job, ใบแจ้งหนี้ (invoiceDoc/invoiceDocs/extraInvoices/invoiceSkip), ใบเสนอราคา (quote/quotes/extraQuotes/quoteHidden) |
| `payments` | garage_id, branch_id | สาขา | — | (ใหม่ — สมุดรับ/จ่ายเงิน) |
| `cash_closings` | garage_id, branch_id | สาขา | (garage, branch, day) | (ใหม่ — ปิดยอดรายวัน) |
| `stock_items` | garage_id, branch_id | สาขา | (garage, branch, sku); (garage, legacy_id) | `shop.stockItems` |
| `stock_moves` | garage_id, branch_id | สาขา | — | `shop.stockMoves` |
| `media` | garage_id | อู่ | (garage, legacy_ref); path ต้องขึ้นต้น `garages/<garage_id>/` | `media:<id>` |
| `job_history` | garage_id (+branch_id) | อู่/สาขา | — | `history/<เดือน>/*.json` |
| `audit_log` | garage_id | อู่ | — | (ใหม่ — trigger บันทึกทุกการแก้) |
| `device_seats` | garage_id | อู่ | (garage, device_id) | `device-seats.json` |
| `import_batches` | garage_id | อู่ | batch_id | บันทึกการ import |

รวม 37 ตาราง: 36 ตารางมี `garage_id not null` (เทสต์ตรวจอัตโนมัติ) + `app_users`
ฟิลด์เดิมที่ยังไม่มีคอลัมน์ (เช่น driveFolderId, emcsImport, emcsTombstones) เก็บใน `jobs.extra` (jsonb) ไม่หาย

## 3. การป้องกันข้อมูลข้ามอู่ (ชั้นฐานข้อมูล)

1. **PK ผสม** `(garage_id, <id>)` ทุกตาราง และ **FK ผสม** ทุกเส้น — เทสต์ตรวจว่าไม่มี FK ไหนขาด garage_id
2. **FK ผสมกับสาขา** `(garage_id, branch_id, job_id)` ในรายการของใบงาน — ย้ายใบงานข้ามสาขา รายการลูกย้ายตาม (on update cascade)
   ยกเว้น `stock_moves.job_id` ที่ชี้ใบงานในสาขาอื่นของอู่เดียวกันได้ (ยืมอะไหล่ข้ามสาขา)
3. **trigger `forbid_garage_change`** ทุกตาราง: แก้ garage_id ไม่ได้
4. **check** `media_path_in_garage`: ไฟล์ต้องอยู่ใต้ `garages/<garage_id>/` และห้าม `..`
5. **unique ต่ออู่/สาขา** ตามตารางด้านบน
6. **RLS เปิดทุกตาราง** (เทสต์ตรวจ) มี policy select/insert/update/delete ครบ
7. **audit_log** บันทึกการแก้ (ใคร ตารางไหน ช่องไหน) ของตารางหลัก — การ import ไม่บันทึก

## 4. เลือกอู่บนเว็บ .com เดียว (active garage)

- ผู้ใช้ล็อกอินครั้งเดียว (Supabase Auth หรือระบบเดิม) → `app_users` ผูกด้วย `auth_user_id` (ฟังก์ชัน `ensure_app_user` ฝั่งเซิร์ฟเวอร์)
- หน้าเลือกอู่: อ่าน `garages` + `memberships` ของตัวเองได้แม้ยังไม่เลือกอู่
- เลือกแล้ว แอปส่ง **header `x-garage-id`** ทุกคำขอ และจำไว้ใน cookie `auprom_garage`
- ฐานข้อมูลหา "อู่ที่เลือก" จาก `app.garage_id` (เซิร์ฟเวอร์ตั้งใน transaction) หรือ header `x-garage-id` (ผ่าน PostgREST)
  แล้ว **ทุก policy ตรวจว่า (1) เป็นสมาชิกที่ใช้งานได้ของอู่นั้น (2) อู่ไม่ถูกระงับ (3) บทบาทพอ (4) ครอบคลุมสาขาของแถว**
- header ปลอมไม่มีผล: เลือกอู่ที่ไม่ใช่สมาชิก = เห็น 0 แถว เขียนไม่ได้ (เทสต์ครอบคลุม)
- ไม่ได้เลือกอู่ = ไม่เห็นข้อมูลอู่ใดเลย (fail-closed)
- ไม่ใช้ subdomain เป็นตัวแยกหลัก (ถ้าอยากมี `<slug>.auprom.com` ภายหลัง ให้แปลง slug → garage_id แล้วผ่านกติกาเดิม)

## 5. บทบาทและสิทธิ์ (RLS + เซิร์ฟเวอร์ใช้ชุดเดียวกัน)

| กลุ่ม | บทบาท | ใช้กับ |
|---|---|---|
| READ | ทุกบทบาท | อ่านข้อมูลทั่วไป |
| WRITE | owner manager creator accountant advisor | ใบงาน ลูกค้า รถ สต็อก รูป เอกสาร |
| QC | WRITE + qc_inspector | รายการ QC, ประวัติ |
| MONEY | owner manager creator accountant | บันทึกรับ/จ่ายเงิน ปิดยอด (อ่าน: + advisor, viewer) |
| ADMIN | owner manager creator | ตั้งค่าอู่ สาขา พนักงาน รายการประกัน/ยี่ห้อ/อะไหล่ ดู audit |
| OWNER | owner | เพิ่ม/แก้สิทธิ์สมาชิก แก้ข้อมูลอู่ |

- **viewer**: อ่านได้ทุกอย่างรวมเงิน เขียนไม่ได้เลย
- **mechanic / contractor**: อ่านเฉพาะใบงานที่ `job_assignments` ผูก staff ที่เป็นบัญชีตัวเอง (และรายการในใบงานนั้น) เขียนไม่ได้ ไม่เห็นเงิน
- สิทธิ์ผูกสาขา (`branch_id` ไม่ว่าง) เห็น/แก้เฉพาะสาขานั้น แต่ข้อมูลระดับอู่ (ลูกค้า รถ ตั้งค่า) เห็นร่วม
- owner ต้องเป็นสิทธิ์ทั้งอู่ และอู่ต้องมี owner อย่างน้อย 1 คนเสมอ (trigger)
- สร้างอู่ใหม่ผ่าน `create_garage()` เท่านั้น (ผู้สร้างเป็น owner + สาขาหลัก) ลบอู่ผ่าน API ไม่ได้ (ใช้ status)
- `anon` ไม่มีสิทธิ์ใน schema เลย, `import_garage_json` / `undo_import` / `ensure_app_user` เรียกได้เฉพาะ service role

## 6. ฝั่งแอป (เซิร์ฟเวอร์)

- `src/lib/tenant/tenant.ts`: กติกาเดียวกับ RLS — `resolveActiveGarage`, `can`, `canReadJob`, `isCrewOnly`, `assertCan`, `assertSameGarage`,
  `dbSessionSettings` (ตั้ง `request.jwt.claims` + `app.garage_id` ใน transaction), `requestedGarageFrom` (header ก่อน แล้ว cookie), `scopeOwnerToGarage`
- `src/lib/garage-cloud.server.ts` (ชั้นข้อมูลของ demo ที่ยังเก็บเป็น garage.json):
  - `ownerFromAuth` อ่านไฟล์สิทธิ์ `tenancy/users/<อีเมล>.json` ถ้ามี → เลือกอู่ตาม header/cookie → ownerKey กลายเป็น `garage:<garage_id>`
    ไฟล์/รูป/สำรองข้อมูลทั้งหมดจึงแยกโฟลเดอร์ตามอู่โดยอัตโนมัติ ไม่ใช่สมาชิก = ปฏิเสธ
  - ไม่มีไฟล์สิทธิ์ = ทำงานแบบเดิมทุกอย่าง (เทสต์เดิมผ่านครบ)
  - อู่แบบใหม่ไม่ไปหยิบไฟล์ของอีเมล/alias อื่นมาแทน (ปิดช่องโหว่ "หยิบไฟล์ที่หนักที่สุด" ของระบบเดิม)
  - ทุกทางเขียน (`writeBlob`, `writeMedia`, สำรองข้อมูล) เรียก `assertOwnerCanWrite` → viewer/ช่าง เขียนไม่ได้ที่เซิร์ฟเวอร์
- กติกาสำหรับโค้ดที่จะต่อตารางจริงในอนาคต:
  1. ทุก query ต้องอยู่ใน transaction ที่ตั้ง `dbSessionSettings(authUserId, garageId)` ก่อน และใช้ role `authenticated` (ไม่ใช้ service role ในคำขอของผู้ใช้)
  2. ห้ามรับ `garage_id` จากตัวข้อมูลที่ client ส่งมาแบบเชื่อเลย ให้ใช้อู่ที่ resolve แล้ว และ `assertSameGarage` ก่อนเขียน
  3. service role ใช้ได้เฉพาะงานระบบ (import, ensure_app_user) ที่ไม่มีข้อมูลจากผู้ใช้ปะปน

## 7. ย้ายข้อมูลจาก garage.json และการย้อนกลับ

1. dump ฐานก่อนเสมอ
2. ติดตั้ง schema: `supabase/migrations/20261205090000_auprom_mt_dev.sql` (หรือ `_test` / prod) — รันซ้ำได้ ทั้งไฟล์เป็น transaction เดียว
3. สร้าง SQL import จากไฟล์: `node scripts/mt-import-sql.mjs --doc garage.json --slug <ชื่อย่ออู่> --owner-email <อีเมล> [--side side.json] [--schema auprom_mt_dev] > import.sql`
   (สคริปต์ไม่ต่อฐานใด ๆ แค่พิมพ์ SQL) แล้วตรวจและรันเอง ได้ `batch_id`
4. ตรวจ `import_batches.counts` (จำนวนแต่ละตาราง, `duplicate_job_no`, `skipped`)
5. ย้อนหนึ่งอู่: `select <schema>.undo_import('<batch_id>');` (ลบอู่และข้อมูลทั้งหมดของอู่นั้น ไม่ลบ app_users)
6. ย้อนทั้ง schema: `supabase/rollbacks/20261205090000_auprom_mt*.sql` — หยุดเองถ้ามีข้อมูล ต้องแก้ `'no'` เป็น `'yes'` หลัง dump

กติกาการแปลง: สถานะ/ประเภทที่ไม่รู้จัก → ค่าเริ่มต้น (received / cash), วันที่เสีย → ว่าง, เงินที่เป็นข้อความตัวเลข → ตัวเลข,
เลขงานซ้ำในไฟล์ → ติด `duplicate_flag` (ไม่ชน unique), เลขเอกสารซ้ำ → เก็บเลขไว้ใน data พร้อม `duplicateDocNo`,
การเคลื่อนไหวสต็อกที่ชี้สินค้าที่ไม่มีแล้ว → ข้ามและนับใน `skipped`, ไฟล์ `media:<id>` → แถว `media` ที่ path `garages/<garage_id>/media/<id>.txt`
(การคัดลอกตัวไฟล์จริงจาก `shops/<ownerKey>/media/` เป็นงานฝั่งแอป ยังไม่ทำ)

## 8. การทดสอบ

| ชุด | คำสั่ง | ผล |
|---|---|---|
| schema หลายอู่ (Postgres ชั่วคราวในเครื่อง) | `bash scripts/test-schema-mt.sh` | 158/158 |
| schema v2 เดิม | `bash scripts/test-schema-v2.sh` | 160/160 |
| ทั้งสองชุด | `npm run test:schema` | ผ่าน |
| unit (รวม tenant 14 ข้อ และ mt-import-sql 4 ข้อ) | `npm test` | ผ่านทั้งหมด |
| typecheck / lint / build | `npm run typecheck`, `npm run lint`, `npm run build` | ผ่าน (lint มีแต่ warning เดิม) |
| Supabase จริง schema `auprom_mt_test` | `supabase/tests/remote_smoke_auprom_mt_test.sql` (สร้างด้วย `scripts/gen-remote-test-mt.py`) | 21/21 แล้วลบข้อมูลทดสอบหมด |

ชุดในเครื่องครอบคลุม: garage_id ทุกตาราง, PK/FK ผสมครบ, RLS ครบ, import 2 อู่ที่เลขงาน/ทะเบียน/รหัสลูกค้าซ้ำกัน,
FK ข้ามอู่/ข้ามสาขาถูกปฏิเสธ, unique ต่ออู่/สาขา, RLS (เจ้าของ, ผู้ใช้หลายอู่, header, header ปลอม, ไม่เลือกอู่, viewer, ช่าง,
ผู้จัดการสาขา, advisor/accountant กับเงิน, owner กับสิทธิ์, อู่ถูกระงับ, ผู้ใช้ถูกปิด, anon), เลขเอกสารต่อสาขา, audit,
undo_import, rollback, ติดตั้งใหม่, import ผ่าน CLI

## 9. สิ่งที่สร้างบนโปรเจกต์ Supabase ข้อมูลจริงของเจ้าของ (เพื่อลบภายหลัง)

เจ้าของอนุมัติให้ทดสอบใน schema ใหม่แยกเท่านั้น (4 ธ.ค. 2026):

- สร้าง **schema `auprom_mt_test`** เพียงอย่างเดียว: 37 ตาราง, 21 ฟังก์ชัน, policy/trigger/index ของตารางเหล่านั้น
  และ grant ให้ `authenticated` / `service_role` บน schema นี้ (ไม่ได้เปิด Exposed schemas จึงเรียกผ่าน API ไม่ได้)
- ข้อมูลทดสอบ (อู่สมมติ 2 อู่ + ผู้ใช้สมมติ 5 คน `@example.test`) ถูกลบแล้ว: garages 0, app_users 0, audit_log 0
- ไม่ได้แตะ `auprom`, `auprom_dev`, `public`, Storage, auth users, การตั้งค่าโปรเจกต์ ไม่ได้บันทึกลงประวัติ migration ของโปรเจกต์
- **ลบทิ้ง**: รัน `supabase/rollbacks/20261205090000_auprom_mt_test.sql` (หรือ `drop schema auprom_mt_test cascade;`)

## 10. สิ่งที่ตัดสินใจแล้ว (ค่าเริ่มต้น) และคำถามถึงเจ้าของ

ตัดสินใจไว้ก่อน (เปลี่ยนได้):

1. ลูกค้า รถ บัญชีดำ รายการประกัน/ยี่ห้อ/อะไหล่ ใช้ร่วมทุกสาขาของอู่เดียวกัน (ไม่ร่วมข้ามอู่)
2. เลขงาน/เลขเอกสารไม่ซ้ำ "ต่อสาขา" (prefix ควรมีรหัสสาขา เช่น OP-HQ-2612-001)
3. สต็อกแยกต่อสาขา ตัดสต็อกให้ใบงานสาขาอื่นในอู่เดียวกันได้
4. import หนึ่งไฟล์ = หนึ่งอู่ + สาขาหลัก `HQ` ชื่อจาก `shop.docs.branch` (ไม่มีก็ "สำนักงานใหญ่")
5. ไม่ได้เลือกอู่ = ไม่เห็นอะไร (fail-closed) แม้มีอู่เดียว แอปต้องส่ง `x-garage-id` เสมอ (ฝั่งแอปเลือกให้อัตโนมัติถ้ามีอู่เดียว)
6. ช่าง/ผู้รับเหมาอ่านอย่างเดียว เห็นเฉพาะงานตัวเอง ไม่เห็นเงิน แต่เห็นข้อมูลลูกค้า (ชื่อ/เบอร์) เพื่อทำงาน
7. ผู้ใช้ทุกคนที่มี `app_users` สร้างอู่ใหม่ได้เอง (`create_garage`) — app_users สร้างโดยเซิร์ฟเวอร์หลังผ่านการอนุมัติสมัคร
8. ลบอู่ผ่าน API ไม่ได้ ใช้ status `suspended` / `closed`
9. เงินเข้า: deposit, installment, full, claim_payout / เงินออก: refund, expense (ตามที่เสนอในรอบ v2)

คำถามที่ต้องให้เจ้าของตอบ:

1. ข้อ 1–9 ด้านบนตกลงไหม โดยเฉพาะ (2) เลขงานต่อสาขา หรืออยากให้ไม่ซ้ำทั้งอู่
2. ช่างควรตัดสต็อก/บันทึกค่าแรงเองได้ไหม (ตอนนี้ไม่ได้) และควรเห็นเบอร์ลูกค้าไหม
3. ใครสร้างอู่ใหม่บน .com ได้ — ทุกคนที่สมัครผ่าน, หรือเฉพาะที่ผู้พัฒนาอนุมัติ, หรือมีแพ็กเกจ/ค่าบริการ
4. ชื่อโดเมนและรูปแบบ URL: ใช้ `auprom.com/<slug>` / ตัวเลือกอู่อย่างเดียว / หรืออยากได้ subdomain ด้วย
5. จะย้ายระบบจริงเข้าตารางเมื่อไร และจะย้ายรูป (`media`) จาก `shops/<ownerKey>/` ไป `garages/<garage_id>/` ตอนไหน
6. schema `auprom_mt_test` บนโปรเจกต์ Supabase ของเจ้าของ เก็บไว้ทดสอบต่อ หรือให้ลบเลย
7. การขยายขอบเขต demo-guard ให้ไฟล์ schema ใหม่ (`scripts/gen|test-schema-mt.sh`, `scripts/mt-import-sql*.mjs`) เอ่ยชื่อผู้ให้บริการฐานข้อมูลได้ (เหมือนที่อนุญาต v2) ตกลงไหม
