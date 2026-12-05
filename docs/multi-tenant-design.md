# ออกแบบฐานข้อมูลหลายอู่ (multi-tenant) — อู่พร้อม

สถานะ: **ร่างพร้อมทดสอบ อยู่บน branch `feature/multi-tenant-schema` ของ repo demo เท่านั้น**
ไม่ได้ merge ไม่ได้ deploy ไม่ได้แตะระบบจริง (garage.json, Storage, schema `auprom` / `auprom_dev` / `public`)
เจ้าของตอบคำถามครบ 7 ข้อแล้ว — ผลสรุปอยู่หัวข้อ 10 (ตัดสินใจแล้ว), คำแนะนำโดเมน/Render อยู่หัวข้อ 12, ขั้นตอนย้ายระบบจริงอยู่ `docs/multi-tenant-migration-runbook.md`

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
- **สต็อก ช่างห้ามแตะเด็ดขาด (อ่านและเขียน)**: เขียนได้เฉพาะเจ้าของ ผู้จัดการ และเสมียน (advisor) ; viewer, creator, accountant, qc_inspector ดูได้อย่างเดียว (เจ้าของตอบ "เห็นได้" 5 ธ.ค.) — บังคับใน RLS, ที่เซิร์ฟเวอร์ (ตัดสต็อกออกตอนอ่าน คงของเดิมตอนเขียน) และซ่อนเมนูในหน้าจอ
- **สร้างอู่ใหม่ได้เฉพาะผู้ดูแลแพลตฟอร์ม (เจ้าของระบบและพีท)** ตาราง `platform_admins` ไม่ผูกอู่ใด ; เจ้าของอู่ยังเพิ่มสาขาและพนักงานในอู่ตัวเองได้
- **ย้ายข้อมูลจาก garage.json** ได้ด้วยฟังก์ชัน `import_garage_json()` (หนึ่งไฟล์ = หนึ่งอู่ + สาขาหลัก) และย้อนได้ด้วย `undo_import()`
  มี rollback ลบทั้ง schema (หยุดเองถ้ามีข้อมูล)
- **ย้ายระบบจริงแบบพิสูจน์ได้**: มีโหมดซ้อม (dry-run), ตรวจเทียบทุกรายการ (จำนวน + checksum) ก่อน commit, คัดลอกรูปแบบไม่ย้าย/ไม่ลบต้นทาง และขั้นตอนย้อนกลับ (หัวข้อ 7)
- **ผลทดสอบ**: ฐาน Postgres ในเครื่อง 158/158 ผ่าน, ตัวช่วยฝั่งแอป 14/14, สคริปต์ import 4/4, ชุดเดิมทั้งหมดยังผ่าน
  และทดสอบบน Supabase จริงใน schema แยก `auprom_mt_test` (เจ้าของอนุมัติ) 21/21 ผ่าน แล้วลบข้อมูลทดสอบออกหมด
- **ตัดสินใจแล้วทั้งหมด** (หัวข้อ 10) ไม่มีเรื่องค้างรอเจ้าของ เหลือเพียงงานที่ต้องขออนุมัติตอนลงมือจริง (ซื้อโดเมน, deploy, ย้ายข้อมูลระบบจริง)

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
| `job_history` | garage_id (+branch_id) | อู่/สาขา | (garage, legacy_id) | `history/<เดือน>/*.json` |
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
| WRITE | owner manager creator accountant advisor | ใบงาน ลูกค้า รถ รูป เอกสาร (ไม่รวมสต็อก) |
| STOCK | owner manager advisor (เขียน) ; + viewer creator accountant qc_inspector (อ่านอย่างเดียว) | `stock_items`, `stock_moves`, ตัดสต็อกจากใบงาน, รายงานสต็อก — **บทบาทอื่นอ่านไม่ได้ เขียนไม่ได้** |
| QC | WRITE + qc_inspector | รายการ QC, ประวัติ |
| MONEY | owner manager creator accountant | บันทึกรับ/จ่ายเงิน ปิดยอด (อ่าน: + advisor, viewer) |
| ADMIN | owner manager creator | ตั้งค่าอู่ สาขา พนักงาน รายการประกัน/ยี่ห้อ/อะไหล่ ดู audit |
| OWNER | owner | เพิ่ม/แก้สิทธิ์สมาชิก แก้ข้อมูลอู่ |

- **viewer**: อ่านได้ทุกอย่างรวมเงิน เขียนไม่ได้เลย
- **mechanic / contractor**: **ห้ามแตะสต็อกทั้งอ่านและเขียน** (RLS ไม่คืนแถวสต็อกเลย) อ่านเฉพาะใบงานที่ `job_assignments` ผูก staff ที่เป็นบัญชีตัวเอง (และรายการในใบงานนั้น) เขียนไม่ได้ ไม่เห็นเงิน
- สิทธิ์ผูกสาขา (`branch_id` ไม่ว่าง) เห็น/แก้เฉพาะสาขานั้น แต่ข้อมูลระดับอู่ (ลูกค้า รถ ตั้งค่า) เห็นร่วม
- owner ต้องเป็นสิทธิ์ทั้งอู่ และอู่ต้องมี owner อย่างน้อย 1 คนเสมอ (trigger)
- สร้างอู่ใหม่ผ่าน `create_garage()` เท่านั้น และ **เรียกได้เฉพาะผู้ดูแลแพลตฟอร์ม** (ตาราง `platform_admins`; เจ้าของอู่ธรรมดาเรียกแล้วถูกปฏิเสธ) ผู้สร้างระบุเจ้าของอู่และได้สาขาหลัก ลบอู่ผ่าน API ไม่ได้ (ใช้ status)
- `platform_admins` ไม่มี `garage_id` (เป็นตัวตนระดับแพลตฟอร์ม) เพิ่ม/ถอนผ่าน `grant_platform_admin` / `revoke_platform_admin` ทาง service role เท่านั้น และถอนคนสุดท้ายไม่ได้
- เจ้าของอู่ (owner) เพิ่มสาขาและสิทธิ์พนักงานในอู่ตัวเองได้ตามเดิม แต่ข้ามอู่ไม่ได้ และตั้ง owner เพิ่มผ่านหน้าแอปไม่ได้ (ทำโดยผู้ดูแลแพลตฟอร์ม)
- เปลี่ยน 5 ธ.ค. 2026 (เจ้าของตอบ "เห็นได้"): creator / accountant / qc_inspector **ดูสต็อกได้อย่างเดียว** (`r_stock_r` ใน template, `stock_read` ใน `tenant.ts`) — เขียนไม่ได้ทั้งใน RLS และเซิร์ฟเวอร์ ; ช่าง/ผู้รับเหมายังห้ามทั้งอ่านและเขียน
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
  - **สต็อก (โหมดไฟล์ สต็อกอยู่ใน `shop.stockItems/stockMoves`)**: ทางอ่านทุกทาง (`loadGarageBlob`, `loadGarageBackup`, ผลของ `restore`/`patch`) ผ่าน `blobForOwner`
    ซึ่งตัดสต็อกออกให้ผู้ที่ไม่มีสิทธิ์อ่าน ; ทางเขียนเดียว `writeBlob` ใช้ `keepStoredStock` — ผู้ที่เขียนสต็อกไม่ได้ ส่งอะไรมาก็ใช้สต็อกเดิมที่เก็บไว้ (กันทั้งแก้ ลบ ล้าง และสร้างขึ้นเอง)
    การอ่านภายในเพื่อเขียนกลับใช้สำเนาเต็ม (`loadGarageBlobRaw`, ไม่ export) จึงไม่ทำสต็อกหายเมื่อคนที่เห็นสต็อกไม่ครบเซฟงาน
  - **ที่เก็บไฟล์**: อู่หลายอู่ใช้ `garages/<garage_id>/…` (ตรงกับที่สคริปต์คัดลอกรูปวางไว้และ check `media_path_in_garage`) ; โหมดเดิมยังเป็น `shops/<key>/…`
  - โหมดเดิม (ไม่มีไฟล์สิทธิ์) ทุกอย่างทำงานเหมือนเดิม รวมสต็อกที่เห็น/แก้ได้เต็ม
- `src/lib/tenant-admin.server.ts` + `src/lib/tenant-fns.ts` + หน้า `/garages`: **เลือกอู่หลังล็อกอิน** (`listMyGaragesFn`, `chooseGarageFn` ตั้ง cookie `auprom_garage` แบบ HttpOnly/Secure),
  **สร้างอู่ใหม่** (`createGarageFn` — `assertPlatformAdmin` ทำงานก่อนเขียนอะไร; ผู้ดูแลระบบมาจาก `PLATFORM_ADMIN_EMAILS` + ไฟล์ `tenancy/platform-admins.json`), **เพิ่มพนักงาน** (`addStaffFn` — เจ้าของอู่เท่านั้น ในอู่ตัวเอง ห้ามตั้ง owner)
  ถ้าบัญชีมีหลายอู่แต่ยังไม่เลือก เซิร์ฟเวอร์ปฏิเสธและแอปพาไป `/garages` อัตโนมัติ
- หน้าจอ: `loadGarage` ส่ง `access` (`stockRead`, `stockWrite`) → ช่างไม่เห็นเมนูสต็อก เข้าหน้า `/stock` ตรง ๆ เจอข้อความไม่มีสิทธิ์ (และเซิร์ฟเวอร์ไม่ส่งสต็อกให้อยู่แล้ว) ; viewer ดูสต็อกได้ ปุ่มเพิ่ม/รับเข้า/ตัด/ลบถูกซ่อน ; เมนู "สลับอู่" ขึ้นเฉพาะบัญชีหลายอู่
- กติกาสำหรับโค้ดที่จะต่อตารางจริงในอนาคต:
  1. ทุก query ต้องอยู่ใน transaction ที่ตั้ง `dbSessionSettings(authUserId, garageId)` ก่อน และใช้ role `authenticated` (ไม่ใช้ service role ในคำขอของผู้ใช้)
  2. ห้ามรับ `garage_id` จากตัวข้อมูลที่ client ส่งมาแบบเชื่อเลย ให้ใช้อู่ที่ resolve แล้ว และ `assertSameGarage` ก่อนเขียน
  3. service role ใช้ได้เฉพาะงานระบบ (import, ensure_app_user) ที่ไม่มีข้อมูลจากผู้ใช้ปะปน

## 7. ย้ายข้อมูลจาก garage.json และการย้อนกลับ

ขั้นตอนเต็ม (เลขลำดับ ไม่มีวันที่ รวมซ้อม ตรวจ คัดลอกรูป ตรวจรับ และย้อนกลับ) อยู่ที่ **`docs/multi-tenant-migration-runbook.md`**

เครื่องมือที่สร้างไว้ (ยังไม่ได้รันกับระบบจริง ทดสอบด้วยข้อมูลสังเคราะห์รูปร่างเดียวกับ `/workspace/live-map-20261204` เท่านั้น):

- `scripts/mt-migrate.mjs export | sql | media | media-verify` — ทำงานกับ "สำเนาโฟลเดอร์ของที่เก็บไฟล์" ไม่ต่อระบบจริง
- **โหมด dry-run**: `sql --mode dry-run` import + ตรวจครบทุกข้อ แล้ว ROLLBACK เสมอ ; `media` ค่าเริ่มต้นไม่เขียนอะไร (ต้องใส่ `--execute yes`)
- **ย้ายจริงแบบตรวจก่อน commit**: `sql --mode import` ทำ import + `reconcile_garage_json` ใน transaction เดียว ไม่ตรงข้อใด = ยกเลิกทั้งหมด (ไม่มีอู่ค้าง)
- **คัดลอกรูป** `shops/<ownerKey>/media/` → `garages/<garage_id>/media/`: คัดลอกเท่านั้น ไม่ย้าย/ไม่ลบต้นทาง, ตรวจ sha256 อ่านกลับทุกไฟล์, ไม่ทับไฟล์ปลายทางที่ต่างกัน, รายงานไฟล์ต้นทางที่หายหรือเปลี่ยนระหว่างทำ, หาไฟล์จากคีย์เก่า (`email:`/`user:`/alias) ได้เหมือนที่แอปปัจจุบันทำ
- **ตรวจเทียบเต็ม** `reconcile_garage_json(doc, garage_id, side, accept_skips)`: เทียบ garage.json กับแถวที่ import ทั้ง "จำนวน" และ "checksum" ของ ลูกค้า, ใบงาน, ทุกประเภทรายการในใบงาน (ความเสียหาย ค่าแรง อะไหล่ รายการเคลม งวดผ่อน ค่าใช้จ่าย QC รูป เอกสารพิมพ์), การจ่ายเงิน, ยอดเงินรวม, สต็อก (รายการ + การเคลื่อนไหว), บัญชีดำ, พนักงาน + บทบาท, ตั้งค่า, ประวัติ, เครื่อง, path รูป — รายงานทุกข้อที่ไม่ตรง
  สิ่งที่ตัวแปลงข้ามโดยตั้งใจ (เช่น การเคลื่อนไหวสต็อกที่ชี้สินค้าที่ไม่มีแล้ว) ต้องเจ้าของรับรู้ก่อนด้วย `--accept-skips yes`
- ย้อนหนึ่งอู่: `select <schema>.undo_import('<batch_id>');` ย้อนทั้ง schema: `supabase/rollbacks/20261205090000_auprom_mt*.sql` (หยุดเองถ้ามีข้อมูล)

กติกาการแปลง: สถานะ/ประเภทที่ไม่รู้จัก → ค่าเริ่มต้น (received / cash), วันที่เสีย → ว่าง, เงินที่เป็นข้อความตัวเลข → ตัวเลข,
เลขงานซ้ำในไฟล์ → ติด `duplicate_flag` (ไม่ชน unique), เลขเอกสารซ้ำ → เก็บเลขไว้ใน data พร้อม `duplicateDocNo`,
การเคลื่อนไหวสต็อกที่ชี้สินค้าที่ไม่มีแล้ว → ข้ามและนับใน `skipped`, ไฟล์ `media:<id>` → แถว `media` ที่ path `garages/<garage_id>/media/<id>.txt`

ข้อจำกัดที่ต้องรู้: การดาวน์โหลดสำเนาจากที่เก็บไฟล์จริงต้องใช้ตัวเชื่อมของ repo ระบบจริง (demo ไม่มีตัวเชื่อมภายนอกโดยตั้งใจ — `appStorage` ใน `scripts/mt-migration-lib.mjs` เป็นตัวต่อให้ทำได้ตรงนั้น) และยังไม่มีเครื่องมือส่งออกย้อนทางจากเว็บใหม่กลับระบบเดิม (ดู R6 ใน runbook)

## 8. การทดสอบ

| ชุด | คำสั่ง | ผล |
|---|---|---|
| schema หลายอู่ (Postgres ชั่วคราวในเครื่อง) | `bash scripts/test-schema-mt.sh` | 313/313 |
| schema v2 เดิม | `bash scripts/test-schema-v2.sh` | 160/160 |
| ทั้งสองชุด | `npm run test:schema` | ผ่าน |
| unit + สคริปต์ (`node --test scripts/**` : 224 ข้อ ผ่าน 211 ข้ามเดิม 13) | `npm test` | ผ่านทั้งหมด |
| ฝั่งแอป `src/lib/**` (รวม tenant 27 ข้อ) | `npm test` (ส่วนที่สอง) | 85/85 |
| typecheck / lint / build | `npm run typecheck`, `npm run lint`, `npm run build` | ผ่าน (lint มีแต่ warning เดิม) |
| Supabase จริง schema `auprom_mt_test` | `supabase/tests/remote_smoke_auprom_mt_test.sql` (สร้างด้วย `scripts/gen-remote-test-mt.py`) | 34/34 แล้วลบข้อมูลทดสอบหมด |

ชุดในเครื่องครอบคลุม: garage_id ทุกตาราง, PK/FK ผสมครบ, RLS ครบ, import 2 อู่ที่เลขงาน/ทะเบียน/รหัสลูกค้าซ้ำกัน,
FK ข้ามอู่/ข้ามสาขาถูกปฏิเสธ, unique ต่ออู่/สาขา, RLS (เจ้าของ, ผู้ใช้หลายอู่, header, header ปลอม, ไม่เลือกอู่, viewer, ช่าง,
ผู้จัดการสาขา, advisor/accountant กับเงิน, owner กับสิทธิ์, อู่ถูกระงับ, ผู้ใช้ถูกปิด, anon), เลขเอกสารต่อสาขา, audit,
undo_import, rollback, ติดตั้งใหม่, import ผ่าน CLI และที่เพิ่มรอบนี้:

- **สต็อก**: ช่าง ผู้รับเหมา อ่านสต็อกได้ 0 แถว ; บัญชี QC creator viewer อ่านได้ครบ ; ทุกบทบาทนอก owner/manager/advisor insert/update/delete ไม่ได้ ; owner/manager/advisor อ่านเขียนได้ ; ข้ามอู่/ข้ามสาขาไม่ได้
- **ผู้ดูแลแพลตฟอร์ม**: คนที่ไม่ใช่ผู้ดูแลสร้างอู่ไม่ได้ (รวมเจ้าของอู่), ผู้ดูแลสร้างได้, ถอนผู้ดูแลคนสุดท้ายไม่ได้, `platform_admins` ซ่อนจากคนทั่วไป, เจ้าของอู่ยังเพิ่มสาขา/พนักงานในอู่ตัวเองได้ แต่ข้ามอู่ไม่ได้
- **ตรวจเทียบ (reconcile)**: ข้อมูลสังเคราะห์รูปร่างระบบจริง ~80 ใบงาน — dry-run ไม่ทิ้งข้อมูล, import ผ่านตรวจครบ 71 ข้อ, จงใจทำให้ข้อมูลเพี้ยนทีละจุด (เคลมหาย ยอดเงิน +1 บาท ตัดสต็อกหาย EMCS รูป เอกสารพิมพ์ พนักงาน) ทุกจุดถูกจับ,
  คัดลอกรูปแล้ว verify ตรงทุกไฟล์ ต้นทางไม่ถูกแตะ คัดลอกซ้ำไม่ทำอะไร ไฟล์ต้นทางหายถูกรายงาน ใบงาน id ซ้ำทำให้ import ล้มทั้งหมดโดยไม่มีอะไรค้าง และ `undo_import` ย้อนได้
- **ฝั่งแอป** (`tenant.test.ts`, `stock-guard-wiring.test.mjs`): ตารางสิทธิ์สต็อกครบทุกบทบาท, ตัดสต็อกตอนอ่าน, คงสต็อกเดิมตอนเขียน (บัญชี/ช่าง/viewer ส่งอะไรมาก็แก้/ล้างไม่ได้), โหมดเดิมไม่เปลี่ยน,
  ผู้ดูแลแพลตฟอร์ม (อ่านข้อมูลเสีย = ไม่มีใครเป็น), เจ้าของอู่เพิ่มพนักงานได้เฉพาะอู่ตัวเอง ห้ามตั้ง owner, cookie เลือกอู่ปลอมไม่ได้สิทธิ์, โฟลเดอร์ไฟล์ `garages/<id>`,
  และตรวจว่าเส้นทางอ่าน/เขียนทุกทางผ่านตัวป้องกันสต็อกจริง

## 9. สิ่งที่สร้างบนโปรเจกต์ Supabase ข้อมูลจริงของเจ้าของ (เพื่อลบภายหลัง)

เจ้าของอนุมัติให้ทดสอบใน schema ใหม่แยกเท่านั้น (4 ธ.ค. 2026):

- สร้าง **schema `auprom_mt_test`** เพียงอย่างเดียว: ตอนนี้ 38 ตาราง, 27 ฟังก์ชัน (รอบแรก 37/21; รอบนี้รัน migration ที่อัปเดตซ้ำบน schema นี้เท่านั้น เพิ่ม `platform_admins`, ฟังก์ชันตรวจเทียบ และ policy สต็อก), policy/trigger/index ของตารางเหล่านั้น
  และ grant ให้ `authenticated` / `service_role` บน schema นี้ (ไม่ได้เปิด Exposed schemas จึงเรียกผ่าน API ไม่ได้)
- ข้อมูลทดสอบ (อู่สมมติ 2 อู่ + ผู้ใช้สมมติ 5 คน `@example.test`) ถูกลบแล้วทุกรอบ ตรวจล่าสุด: garages 0, app_users 0, platform_admins 0, audit_log 0, stock_items 0
- เจ้าของตอบ "เก็บไว้ก่อน" (ข้อ 6): คง schema `auprom_mt_test` ไว้ตามเดิม ไม่ลบ
- ไม่ได้แตะ `auprom`, `auprom_dev`, `public`, Storage, auth users, การตั้งค่าโปรเจกต์ ไม่ได้บันทึกลงประวัติ migration ของโปรเจกต์
- **ลบทิ้ง**: รัน `supabase/rollbacks/20261205090000_auprom_mt_test.sql` (หรือ `drop schema auprom_mt_test cascade;`)

## 10. ตัดสินใจแล้ว (เจ้าของตอบครบ 7 ข้อ — ล็อกแล้ว ไม่มีข้อค้าง)

ค่าเริ่มต้นที่เจ้าของรับรอง ("ตกลง") และข้อกำหนดเพิ่มเติม:

1. **ตกลงค่าเริ่มต้นทั้งชุด** ลูกค้า รถ บัญชีดำ รายการประกัน/ยี่ห้อ/อะไหล่ ใช้ร่วมทุกสาขาของอู่เดียวกัน (ไม่ร่วมข้ามอู่) ;
   เลขงาน/เลขเอกสารไม่ซ้ำ "ต่อสาขา" (prefix ควรมีรหัสสาขา เช่น OP-HQ-2612-001) ;
   สต็อกแยกต่อสาขา ตัดสต็อกให้ใบงานสาขาอื่นในอู่เดียวกันได้ ;
   import หนึ่งไฟล์ = หนึ่งอู่ + สาขาหลัก `HQ` ชื่อจาก `shop.docs.branch` (ไม่มีก็ "สำนักงานใหญ่") ;
   ไม่ได้เลือกอู่ = ไม่เห็นอะไร (fail-closed) แอปส่ง `x-garage-id` เสมอ (เลือกให้อัตโนมัติถ้ามีอู่เดียว) ;
   ลบอู่ผ่าน API ไม่ได้ ใช้ status `suspended` / `closed` ;
   เงินเข้า: deposit, installment, full, claim_payout / เงินออก: refund, expense
2. **ช่างห้ามแตะสต็อกเด็ดขาด** (อ่านและเขียน) สต็อก = เจ้าของ ผู้จัดการ เสมียน (advisor) ; viewer อ่านอย่างเดียว (ต่อมา 5 ธ.ค. เพิ่ม creator/accountant/qc_inspector อ่านอย่างเดียว) ; ช่างอื่น ๆ ตามเดิม (เห็นเฉพาะงานตัวเอง อ่านอย่างเดียว ไม่เห็นเงิน เห็นชื่อ/เบอร์ลูกค้าเพื่อทำงาน)
   — บังคับที่ RLS, เซิร์ฟเวอร์ และซ่อนในหน้าจอ พร้อมเทสต์ (หัวข้อ 5, 6, 8)
3. **เฉพาะผู้ดูแลแพลตฟอร์ม (เจ้าของระบบและพีท) สร้างอู่ใหม่ได้** ; เจ้าของอู่เพิ่มสาขา/พนักงานในอู่ตัวเองได้ (หัวข้อ 5, 6)
4. **ใช้ Render ได้ และต้องการ .com** — คำแนะนำพร้อมราคาและแหล่งอ้างอิงอยู่หัวข้อ 12
5. **ย้ายระบบจริงเมื่อทุกอย่างเสร็จ และต้องยืนยันว่าร้านของเจ้าของทำงานบนเว็บใหม่เหมือนเดิม ข้อมูลไม่หาย** — เครื่องมือ ตัวตรวจเทียบ และ runbook พร้อม (หัวข้อ 7) ; การรันกับระบบจริงต้องขออนุมัติตอนถึงขั้นนั้น
6. **เก็บ schema `auprom_mt_test` ไว้ก่อน** (หัวข้อ 9)
7. **อนุมัติขยายขอบเขต demo-guard** (หัวข้อ 11)

## 11. บันทึกการอนุมัติ: ขยายขอบเขต demo-guard

เจ้าของอนุมัติ ("โอเค") การขยายขอบเขต demo-guard ที่ทำไว้แล้วใน `scripts/demo-guard.test.mjs` (`SCHEMA_PATHS`): ไฟล์ schema/ทดสอบหลายอู่ต่อไปนี้ เอ่ยชื่อผู้ให้บริการฐานข้อมูลได้
เช่นเดียวกับที่เคยอนุญาตให้ชุด v2 — `supabase/**`, `docs/**`, `scripts/gen-schema-(v2|mt).sh`, `scripts/test-schema-(v2|mt).sh`, `scripts/mt-import-sql*.mjs`
ส่วนอื่นเข้มเท่าเดิม: ห้ามรหัสโปรเจกต์จริง, ห้ามชื่อบริษัท/พนักงานจริง, ห้ามความลับ, และโค้ดแอปใน `src/` ไม่มีตัวเชื่อมที่เก็บไฟล์ภายนอก
เครื่องมือย้ายที่เพิ่มรอบนี้ (`scripts/mt-migrate*.mjs`, `scripts/mt-migration*.mjs`, `scripts/gen-shaped-fixture.mjs`) **ไม่ต้องใช้ข้อยกเว้นนี้** — ไม่มีคำต้องห้ามเลย และผ่านกฎเข้มเต็มรูปแบบ

## 12. โดเมน .com และ Render — คำแนะนำ

### สรุปภาษาไทย (สำหรับเจ้าของ)

- **ใช้ Render ได้** รองรับโดเมนของตัวเองพร้อมใบรับรอง HTTPS ฟรี ต่ออายุให้อัตโนมัติ ทั้งโดเมนหลัก (เช่น `ชื่อ.com`), `www` และแบบ wildcard (`*.ชื่อ.com`)
- **แนะนำรูปแบบลิงก์: โดเมนเดียว แล้วเลือกอู่หลังล็อกอิน** เช่น `https://ชื่อ.com` → ล็อกอิน → หน้า "เลือกอู่" (ไม่ต้องใช้ wildcard ตั้งค่าง่าย ถูก เสี่ยงน้อย) ส่วนลิงก์แบบ `ชื่ออู่.ชื่อ.com` ค่อยเพิ่มทีหลังได้โดยไม่ต้องรื้อ
- **ใช้งานจริงห้ามใช้แผนฟรี**: Render บอกเองว่าแผนฟรี "ไม่ควรใช้กับงานจริง" (เว็บหลับเมื่อไม่มีคนใช้ 15 นาที ตื่นช้าราว 1 นาที, ไฟล์ในเครื่องหายทุกครั้งที่รีสตาร์ท) — แนะนำ **Hobby ($0/เดือน) + เว็บแบบเสียเงินเล็กสุด $7/เดือน** (ราว 250 บาท/เดือน)
  ถ้าร้านใช้รูปเยอะ แผน Hobby รวมแบนด์วิดท์ 5 GB/เดือน เกินแล้วคิดเพิ่ม ให้ดูการใช้งานเดือนแรก ถ้าเกินบ่อยค่อยพิจารณา Pro ($25/เดือน รวม 25 GB)
- **ซื้อ .com ที่ไหน**: Cloudflare Registrar ราว **$11.17 ต่อปี** (ราว 400 บาท; ราคาเท่ากันทั้งปีแรกและต่ออายุ ไม่บวกกำไร) หรือ Porkbun **$11.81 ต่อปี** ; Namecheap แพงกว่าเมื่อต่ออายุ ($19.98/ปี ไม่รวมค่า ICANN) — ราคา .com มีแนวโน้มขึ้นราว 7% ต่อปี
- ซื้อ/ตั้ง DNS/ชี้โดเมน/deploy ทั้งหมด **ยังไม่ได้ทำ** รอเจ้าของสั่งเป็นรายข้อ

### รายละเอียดและแหล่งอ้างอิง (ตรวจเมื่อ 5 ธ.ค. 2026)

**Render — โดเมนของตัวเอง** ([Custom Domains](https://render.com/docs/custom-domains))
- ใช้ได้กับ web service และ static site ; Render ออกและต่ออายุใบรับรอง TLS ให้อัตโนมัติ **รวมโดเมน wildcard** และเปลี่ยน HTTP เป็น HTTPS ให้ทั้งหมด
- โดเมนที่รวมในแผน: Hobby 2, Pro 15, Scale 25 ; เกินคิด $0.25/เดือนต่อโดเมน (เอกสารไม่ได้ระบุว่าแผนใดมีหรือไม่มี wildcard — ใช้ได้ทุกแผนตามที่เอกสารเขียน และถือว่า wildcard นับเป็น 1 โดเมน — **ข้อสันนิษฐานของเรา ควรยืนยันตอนตั้งค่า**)
- Apex กับ www: เพิ่ม `www.ชื่อ.com` Render เพิ่มโดเมนหลักให้และ redirect ไป www ; เพิ่มโดเมนหลัก Render เพิ่ม www และ redirect ไปโดเมนหลักให้ (เลือกได้ทางใดทางหนึ่ง) — **แนะนำใช้โดเมนหลักเป็นตัวจริง** แล้วให้ www redirect เข้า (2 โดเมน พอดีโควต้า Hobby)
- DNS: ต้องลบ `AAAA` ออก (Render ใช้ IPv4) ; ถ้าใช้ Cloudflare DNS แบบ proxy (ส้ม) มีข้อควรระวังเพิ่ม — **แนะนำตั้งเป็น DNS only (เทา) ตอนเริ่ม**
- wildcard ต้องตั้ง CNAME 3 ตัว (`*`, `_acme-challenge`, `_cf-custom-hostname`) และ **โดเมนหลักต้องชี้มาที่ Render ด้วย** ; ถ้ามี CAA ต้องอนุญาต `letsencrypt.org` และ `pki.goog` (รวม `issuewild`)
- ปิดที่อยู่ `onrender.com` ได้เมื่อมีโดเมนของตัวเองแล้ว (`renderSubdomainPolicy: disabled`)

**Render — แผนฟรี vs แผนเสียเงิน** ([Deploy for Free](https://render.com/docs/free), [Pricing](https://render.com/pricing))
- แผนฟรีใช้โดเมนของตัวเองและ TLS ได้ แต่: เว็บหลับเมื่อไม่มีทราฟฟิก 15 นาที ตื่นราว 1 นาที, ระบบไฟล์หายทุก redeploy/restart/หลับ, Render รีสตาร์ทได้ทุกเมื่อ, 750 ชั่วโมงต่อเดือน, **"Do not use them for production applications"**, Postgres ฟรีหมดอายุ 30 วันและไม่มีสำรอง
- ราคา: Hobby $0/เดือน + ค่าเครื่อง (แบนด์วิดท์ 5 GB), Pro $25/เดือน + ค่าเครื่อง (25 GB, ผู้ใช้/บริการไม่จำกัด), เครื่องเว็บเล็กสุดแบบเสียเงิน $7/เดือน (0.5 CPU, 512 MB), $25/เดือน (1 CPU, 2 GB)
- ข้อมูลของอู่อยู่ในฐานข้อมูลภายนอก ไม่ได้อยู่ในดิสก์ของ Render จึงไม่ต้องซื้อดิสก์ ; ควรเลือกภูมิภาคที่ใกล้ฐานข้อมูลและผู้ใช้ (ตรวจรายชื่อภูมิภาคในแดชบอร์ด)

**ราคา .com ต่อปี** (เก็บเมื่อ พ.ย.–ธ.ค. 2026 หลัง Verisign ขึ้นราคา 1 พ.ย. 2026)

| ที่ซื้อ | ซื้อ/ต่ออายุ | หมายเหตุ | แหล่ง |
|---|---|---|---|
| Cloudflare Registrar | $11.17 / $11.17 | ราคาทุน ไม่บวกเพิ่ม, WHOIS privacy รวม, **ต้องใช้ DNS ของ Cloudflare** | [Cloudflare Registrar](https://www.cloudflare.com/products/registrar/), [tld.reviews](https://tld.reviews/prices/history) |
| Porkbun | $11.81 / $11.81 | ไม่บังคับ DNS, WHOIS privacy ฟรี | [Porkbun KB](https://kb.porkbun.com/article/201-why-did-com-prices-go-up-and-how-high-will-they-go), [tld.reviews](https://tld.reviews/prices/history) |
| Namecheap | $15.98 / $19.98 (ก่อนค่า ICANN) | โปรโมชั่นปีแรกมีบ่อย แต่ต่ออายุแพง | [Namecheap](https://www.namecheap.com/support/knowledgebase/article.aspx/10840/2201/com-price-change-november-1-2026/) |

- ราคานับเป็นดอลลาร์ ตัวเลขรวมค่า ICANN ตามแหล่งที่อ้าง ภาษี/ค่าธรรมเนียมบัตรอาจต่างตอนจ่ายจริง ; Verisign ขึ้นราคา .com ได้ราว 7% ต่อปี ([Porkbun KB](https://kb.porkbun.com/article/201-why-did-com-prices-go-up-and-how-high-will-they-go))
- **คำแนะนำ**: ซื้อที่ Cloudflare Registrar (ถูกสุดแบบไม่มีราคาล่อ) ใช้ Cloudflare DNS ชี้มา Render — ถ้าไม่อยากผูกกับ Cloudflare DNS ใช้ Porkbun ต่างกันราว $0.64/ปี

### รูปแบบลิงก์ที่เลือก และเส้นทางโค้ดที่ทำครบแล้ว

**เลือก: โดเมนเดียว + เลือกอู่หลังล็อกอิน** (ไม่ต้องมี wildcard, ใช้โดเมนหลักตัวเดียว, ใบรับรอง/DNS น้อยจุดเสีย) ส่วนลิงก์ `<slug>.ชื่อ.com` เป็นตัวเลือกทีหลัง

เส้นทางโค้ด (ทำครบและทดสอบแล้ว):
1. ผู้ใช้เข้า `https://ชื่อ.com` ล็อกอินตามเดิม
2. เรียกข้อมูลอู่ → ถ้ามีไฟล์สิทธิ์หลายอู่และยังไม่เลือก เซิร์ฟเวอร์ตอบ "กรุณาเลือกอู่ก่อน" (fail-closed) → แอปพาไปหน้า `/garages`
3. หน้า `/garages` (`listMyGaragesFn`) แสดงเฉพาะอู่ที่เป็นสมาชิกและไม่ถูกระงับ ; กด "เข้าอู่นี้" → `chooseGarageFn` ตรวจสมาชิกซ้ำ แล้วตั้ง cookie `auprom_garage` (HttpOnly, Secure, SameSite=Lax) → ล้างแคชเครื่อง → เข้าหน้าหลัก
4. ทุกคำขอต่อไป เซิร์ฟเวอร์อ่านอู่จาก header `x-garage-id` ก่อน แล้ว cookie และ **ตรวจสมาชิกใหม่ทุกครั้ง** (cookie ที่ปลอมเป็นอู่อื่น = ไม่ได้สิทธิ์) ; ownerKey กลายเป็น `garage:<id>` → ไฟล์/รูป/สำรองอยู่ `garages/<id>/…`
5. เมนู "สลับอู่" ในแถบบนกลับไปหน้า `/garages` ; ผู้ดูแลแพลตฟอร์มเห็นฟอร์ม "สร้างอู่ใหม่" ; เจ้าของอู่เห็นฟอร์ม "เพิ่มพนักงาน"

ถ้าภายหลังอยากได้ `<slug>.ชื่อ.com`: เพิ่ม wildcard ใน Render (ข้อกำหนดด้านบน) แล้วเพิ่มขั้นแปลง slug → `garage_id` ที่ต้นทางของคำขอ ผ่านกติกาสมาชิกเดิม — ไม่ต้องแก้ schema

## 13. แอปใช้ฐานข้อมูลหลายอู่โดยตรง (โหมด DB) และเว็บสาธิต

เปิดเมื่อตั้ง env `MT_SCHEMA` (เช่น `auprom_mt_demo`) — ไม่ตั้ง = โหมดไฟล์เดิมทุกอย่าง

- **อ่าน**: `app_export_garage()` (SECURITY INVOKER → RLS กรองตามบทบาท) สร้าง GarageBlob เต็มรูปจากตาราง หน้าจอทุกเมนูใช้โค้ดเดิมได้ทันที
  (ช่างได้เฉพาะงานที่ผูก ไม่มีสต็อก ; บทบาทที่ไม่เห็นสต็อกได้สต็อกว่าง)
- **เขียน**: ทางเขียนทุกทางของแอป (แก้เฉพาะใบงาน → `app_save_job` ทีละใบ ดูด้านล่าง ; อย่างอื่น `saveShopFn`, `saveCustomerFn`, `saveBlacklistFn`, `deleteJobFn`, `replaceGarageFn`, restore สำรอง) ไปจบที่ `writeBlob` → `app_save_garage(doc, savedAt)`
  (SECURITY DEFINER: ตรวจอู่ที่เลือก + บทบาท owner/manager/creator/accountant/advisor/qc_inspector ; ไม่มีสิทธิ์สต็อก = สต็อกเดิมไม่ถูกแตะ ;
  ล็อกชนกันด้วย savedAt (errcode 40001 → แอปตอบ CONFLICT) ; คงรหัสใบงานเดิม คงการจ่ายเงิน/การเคลื่อนไหวสต็อก ; ใบงานที่มีการจ่ายเงินลบผ่านทางนี้ไม่ได้)
- **ทุกคำขอ = ธุรกรรมเดียว**: `set local role <MT_RLS_ROLE>` + `request.jwt.claims.sub` (uuid ที่คำนวณจาก id บัญชีล็อกอิน) + `app.garage_id` ; ผูกบัญชีครั้งแรกด้วย `ensure_app_user` ;
  สิทธิ์อู่มาจากตาราง `memberships` เท่านั้น ; ผู้ดูแลระบบจาก `is_platform_admin()`
- **พนักงาน/สาขา** (หน้า /garages): `app_set_member` (เจ้าของเท่านั้น ตั้งเจ้าของเพิ่มไม่ได้ แก้สิทธิ์เจ้าของไม่ได้) ; เพิ่มสาขาผ่าน RLS
- ยังอยู่ในที่เก็บไฟล์ของแอป (ตาราง `demo_objects` ใน schema ของแอป): รูป/สื่อ, ชุดสำรอง, ตัวนับ rev (ประวัติการแก้ไขย้ายมาอยู่ใน `job_history` แล้ว — ดูหัวข้อถัดไป)
- **บันทึกทีละใบงาน `app_save_job(job)` — เจ้าของอนุมัติ 5 ธ.ค. 2026 ("ทุกคนสามารถทำได้"):** ทุกบทบาทยกเว้นผู้ชมบันทึกใบงานได้
  (ใบเดิม: ต้องเห็นใบนั้นอยู่ตาม `has_job_read` → ช่าง/ผู้รับเหมาเฉพาะใบที่มอบหมาย ; ใบใหม่: เฉพาะบทบาทที่บันทึกทั้งอู่ได้ ; ผู้ชมอ่านอย่างเดียว)
  เขียนเฉพาะใบนั้น (ใช้ `_import_into` โหมด `jobsOnly`) ไม่ลบ/ไม่ทับใบอื่น ตั้งค่าอู่ ลูกค้า หรือสต็อก ; คง job_id เดิม การรับเงิน (ผูกเคลมกลับด้วย legacy id)
  ประวัติ การตัดสต็อกที่ผูกใบงาน และการมอบหมายของช่างผู้บันทึก (บันทึกแล้วยังเห็นใบนั้น)

### ประวัติการแก้ไข (history) ในโหมดฐานข้อมูล — แก้ 5 ธ.ค. 2026
**สาเหตุเดิม:** โหมดฐานข้อมูลยังเก็บประวัติเป็นไฟล์ JSON ในที่เก็บไฟล์ของแอป (ไม่ใช่ตาราง `job_history` ที่มี garage_id + RLS) และเขียนเฉพาะตอนแก้ใบงานทีละใบ (`saveJobFn`) หรือลบใบงาน ;
การบันทึกทั้งอู่ (ตั้งค่า ลูกค้า คืนค่า ฯลฯ) ไม่เขียนอะไรเลย และประวัติเดิมของระบบจริง (`history/` ใน Storage) ไม่เคยถูก import เพราะคัดลอกมาเฉพาะ garage.json + รูป.
**ตอนนี้:**
- ทุกการบันทึกที่สำเร็จ (`writeBlob`: เจ้าของ/ผู้จัดการ/ธุรการ/QC บันทึกทั้งอู่, ช่าง/ผู้รับเหมาบันทึกทีละใบ) เทียบใบงานก่อน/หลัง แล้วเขียนรายการ สร้าง/แก้/ลบ ลง `job_history` ด้วย `app_append_history(entry)` —
  ใคร (อีเมลที่ฐานข้อมูลตั้งจากบัญชีที่ล็อกอิน ปลอมไม่ได้ + ชื่อช่าง/เครื่องที่เลือกในแอป), เมื่อไร, แก้อะไร (ป้ายภาษาไทย ก่อน→หลัง ไม่เกิน 8 รายการ) ; เขียนไม่ได้ → จดช่องว่าง ไม่ทำให้การบันทึกงานล้ม
- `app_read_history(from, to)` อ่านตามเดือน (เวลาไทย) เฉพาะอู่ที่เลือก ; บทบาททั่วไปเห็นทั้งอู่ ช่าง/ผู้รับเหมาเห็นเฉพาะใบที่มอบหมาย (`has_job_read`) ; ตาราง `job_history` ยังมี RLS (อ่านตรงได้เฉพาะบทบาทอ่านทั้งอู่)
- รายการประวัติเดิมในไฟล์ (ก่อนการแก้ไข) ยังแสดงรวมในหน้า "ประวัติการแก้ไข" ; ประวัติที่ import (`side.history`) เก็บ `job_legacy_id` ไว้ ใบที่ถูกลบแล้วยังบอกได้ว่าเป็นใบไหน
- id รายการซ้ำในอู่เดียวกัน = ไม่เพิ่มซ้ำ (unique `(garage_id, legacy_id)`) ; ไม่มีทางอ่าน/เขียนข้ามอู่
  ฝั่งแอป `writeBlob` ใช้ `planJobOnlySave` — ถ้าการเปลี่ยนแปลงมีแต่ใบงาน (ไม่มีใบถูกลบ) ส่งทีละใบผ่าน `app_save_job` ; อย่างอื่นใช้ `app_save_garage` (ช่าง/ผู้ชมถูกปฏิเสธ)
  **ช่าง/ผู้รับเหมายังห้ามแตะสต็อกทั้งอ่านและเขียน** (RLS + แอป) ; ยอดเงินบนใบงานไม่ล็อก คงพฤติกรรมเดิม (เจ้าของตอบ "ไม่ต้อง")
  ทดสอบ: `scripts/test-schema-mt.sh` หมวด 10b, `supabase/tests/remote_smoke_auprom_mt_test.sql`, `scripts/mt-crew-e2e.mjs` (เบราว์เซอร์: ช่างแก้ใบงานแล้วอ่านกลับได้ + หน้าสต็อกขึ้น "ไม่มีสิทธิ์ใช้สต็อก")
- ผู้ตรวจ QC บันทึกได้ (รายการ QC) คู่กับ `app_save_garage` ; งานใหม่จากหน้าจอเข้าสาขาหลัก ;
  เมนูนักพัฒนาแสดงขนาด garage.json เป็น 0 (ไม่มีไฟล์นี้ในโหมด DB)

### เว็บสาธิต (schema `auprom_mt_demo`)

- สร้างจาก template เดียวกัน แต่ policy ผูก role `auprom_demo_rls` แทน `authenticated` → **ไม่เปิดผ่าน Data API** ; ชุดทดสอบตรวจว่าต่างจาก prod แค่ชื่อ schema/role
- role ล็อกอินของแอป `auprom_demo_app` (NOINHERIT, เป็นสมาชิก `auprom_demo_rls`) เป็นเจ้าของ schema `auprom_mt_demo_app` (ตารางล็อกอิน + `demo_objects`) เท่านั้น — ตั้งค่าด้วย `supabase/demo/auprom_mt_demo_setup.sql`, ถอดด้วย `auprom_mt_demo_teardown.sql`
- ล็อกเว็บ: `DEMO_LOCKED=1` + `DEMO_ALLOWED_EMAILS` (ว่าง = ไม่มีใครเข้าได้) ; ปิดสมัครสมาชิกทั้งหมด ; ตรวจซ้ำตอนสร้าง session ; บัญชีเจ้าของสร้างจาก env ตอนเริ่มเซิร์ฟเวอร์ครั้งแรกเท่านั้น (`scripts/bootstrap-owner.mjs` ใช้ `DEMO_OWNER_PASSWORD` เมื่อบัญชียังไม่มี — บัญชีที่มีรหัสแล้วจะไม่ถูกเขียนทับและไม่ถูกเพิกถอน session) ; `noindex` + `robots.txt`
- รหัสผู้สร้าง / เมนู Developer: ถ้าตั้ง `DEV_PASSWORD` ใช้ค่านั้นตามเดิม ; ถ้าไม่ตั้ง ในโหมดฐานข้อมูลหรือเว็บล็อก ให้เทียบกับรหัสล็อกอิน Better Auth ของผู้ใช้ที่ล็อกอินอยู่ (hash ของ credential, `verifyPassword`) — เฉพาะผู้ดูแลแพลตฟอร์มหรือเจ้าของอู่ที่กำลังใช้งาน ; คนอื่นถูกปฏิเสธ
- รหัสผ่าน/คีย์อยู่ใน env ของ Render เท่านั้น (ไม่อยู่ใน repo)
- ทดสอบเครื่อง: `scripts/local-mt-demo.sh` (PostgreSQL ชั่วคราว + อู่สังเคราะห์) แล้ว `scripts/mt-demo-e2e.mjs <url>` (ล็อกอิน → เลือกอู่ → ทุกเมนู → หน้าใบงาน + ใบพิมพ์ → `E2E_WRITE=1` แก้ตั้งค่าแล้วอ่านกลับ)

