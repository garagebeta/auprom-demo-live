# อู่พร้อม — demo built from the live code (auprom-demo-live)

Source: the live Grok Build project export of 2 Dec 2026, sanitized for a public demo.

- **No path to live data.** The live app's external file storage was replaced by `src/lib/object-storage*.ts`,
  which keeps files as rows of `demo_objects` in the app's own database (embedded PGlite, or `DATABASE_URL`).
  `scripts/demo-guard.test.mjs` fails the test run if any live storage URL/key/project id, real address, or
  real name comes back.
- **Synthetic data only.** Seed customers use `*@test.invalid` and `000-000-NNNN` phones.
- **Email login** (`AUPROM_DEMO_EMAIL_AUTH=1`): sign-up needs a 6-digit OTP. In the demo nothing is e-mailed; with
  `DEMO_TEST_CODES=1` the code is shown on screen for `*.invalid` addresses only.

## Run on Render (free)

- Build: `npm ci && npm run build` with env `NITRO_PRESET=node-server`
- Start: `npm start`
- Env: `NITRO_PRESET=node-server`, `AUPROM_DEMO_EMAIL_AUTH=1`, `DEMO_TEST_CODES=1`,
  `BETTER_AUTH_URL=https://<service>.onrender.com`, `NODE_VERSION=22`.
  Optional: `BETTER_AUTH_SECRET` (otherwise generated per boot),
  `DATABASE_URL` (otherwise ephemeral PGlite — data resets on each deploy/restart).

## คอนโซล Developer (เว็บแยก `console/`)

แอปอู่**ไม่มี**เมนู/หน้า/endpoint Developer และไม่มีรหัสปลดล็อกแล้ว (`scripts/no-developer-in-garage-app.test.mjs` คุมไว้)
งานผู้ดูแลทั้งหมดย้ายไปเว็บแยก `console/server.mjs` (Node http + Better Auth ล้วน ไม่ผ่าน Vite) — deploy เป็นบริการแยกบน Render (free)

- Build: `npm ci` · Start: `npm run console:start`
- Env: `NODE_VERSION=22`, `DATABASE_URL` (ฐานเดียวกับเว็บสาธิต), `BETTER_AUTH_SECRET` (≥32 ตัว, **คนละค่า**กับเว็บอู่),
  `BETTER_AUTH_URL=https://<console>.onrender.com`, `MT_SCHEMA`, `MT_RLS_ROLE`, `DEMO_APP_SCHEMA`,
  `CONSOLE_ADMIN_EMAILS` (อีเมลที่อนุญาต คั่นด้วยช่องว่าง/จุลภาค ; ว่าง = ไม่มีใครเข้าได้), ไม่บังคับ `XAI_API_KEY` (คำแนะนำ AI)
- เข้าได้เมื่อ **ทั้ง** อยู่ใน `CONSOLE_ADMIN_EMAILS` **และ** เป็น `platform_admins` ในฐานข้อมูล — ตรวจทั้งตอนสร้าง session, ทุกคำขอ,
  และในฟังก์ชัน `platform_*` ทุกตัว (SECURITY DEFINER + `_platform_guard`) ; สมัครบัญชีใหม่ไม่ได้ ; ล็อกอินผิดจำกัด 5 ครั้ง/5 นาที
- ทุกคำสั่งบันทึกลง `platform_audit` (อยู่ต่อแม้ลบอู่) ; ล็อกอินพลาดเก็บใน `console/login-failures.json` (อีเมลถูกปิดบางส่วน)
- คุมทุกอู่: สถิติ, สร้างอู่, แก้ชื่อ/slug/ข้อมูล, ระงับ/เปิดใช้, สมาชิก+บทบาท+สาขา, รีเซ็ตการเข้าใช้, ประวัติการแก้ไข,
  สำรอง (snapshot ล่าสุด 20 ชุด) / ดาวน์โหลด / กู้คืน (สำรองอัตโนมัติก่อนกู้), ส่งออก JSON, เครื่อง/การเข้าใช้, คำขอสมัคร,
  ลบอู่ (ต้องระงับก่อน + พิมพ์ slug ; อู่ที่ย้ายจากระบบเดิมลบไม่ได้)
- ทดสอบครบวงจร: `CONSOLE_URL=… SMOKE_ADMIN_EMAIL=… SMOKE_PW_FILE=<600 file> node scripts/console-smoke.mjs`
  (สร้างอู่ทดลอง → แก้ → ระงับ → เปิด → สมาชิก → สำรอง → ส่งออก → ลบทิ้ง)

### สำรองรูปแบบเพิ่มทีละส่วน + จำนวนรูปต่อใบงาน + ย่อรูปตอนอัปโหลด

- **สำรองรูป** (`console/photo-backup.mjs`, migration `0008_console_photo_backup.sql`): รูปแต่ละไฟล์ (ชื่อ = sha256) เก็บในตาราง `console_media_blobs`
  **ครั้งเดียวต่ออู่** ; แต่ละชุดสำรองมี manifest (`console_snapshot_media`) อ้างรหัสรูป → รอบถัดไปที่ไม่มีรูปใหม่เพิ่มพื้นที่ ≈ 0 ไบต์ ;
  เก็บเป็น bytea (ถอด base64 แล้ว เล็กลง ~25%) ตรวจย้อนกลับได้ตรงทุกไบต์ ไม่ตรงก็เก็บเป็นข้อความ ;
  สำรองเบื้องหลัง (ไม่ติดเวลาคำขอ 100 วิของ Render) สถานะ `running/done/failed/interrupted` และกด "สำรองรูปต่อ" ได้
- **กู้คืน**: นำรูปที่หายกลับเข้าที่เก็บของอู่ก่อน (รูปที่ยังอยู่ไม่แตะ) แล้วจึงกู้ข้อมูลใบงาน ; ชุดสำรองอัตโนมัติก่อนกู้ก็สำรองรูปด้วย
- **ตัดชุดเก่า** (เก็บล่าสุด 20): ลบเฉพาะรูปที่ไม่มีชุดที่เหลืออ้างอิง ; รูปที่ใช้ร่วมกันอยู่ครบ
- ชุดสำรองที่ทำก่อนมีฟีเจอร์นี้กู้ได้เฉพาะข้อมูล (ไม่มีรูปในชุดนั้น) ; ลบอู่ = ลบชุดสำรองรูปของอู่นั้นด้วย
- ทดสอบ: `console/photo-backup.test.mjs` (Postgres ชั่วคราวบนเครื่อง ตั้ง `PGBIN` ถ้าหาไม่เจอ) + `scripts/console-smoke.mjs`
- **จำนวนรูปต่อใบงาน** (ไม่ใช่ต่อทะเบียน): รูปเอกสาร 20 / รูปความเสียหาย 40 (ตั้งต่ออู่ใน `garages.photo_limit_doc/_damage`, ช่วง 1–500) ;
  เจ้าของอู่แก้ได้ที่ตั้งค่า (`app_set_photo_limits` เฉพาะ owner), คอนโซลดู/แก้ได้ ; หน้าอัปโหลดเตือนเมื่อเหลือ ≤5 และขึ้น "ครบจำนวนแล้ว" ;
  เซิร์ฟเวอร์บังคับใน `saveJobFn` (ปฏิเสธเฉพาะการ **เพิ่ม** เกินกำหนด — ใบงานที่เกินอยู่แล้วคงรูปเดิมทั้งหมด)
- **ย่อรูปตอนอัปโหลด (ฝั่งเครื่องผู้ใช้)**: เฉพาะรูปใหม่ ด้านยาว ≤1600px, JPEG 0.82, ไม่ขยาย, ข้ามรูปที่เล็กอยู่แล้ว ;
  อ่าน EXIF DateTimeOriginal ก่อนย่อและเขียนกลับในไฟล์ JPEG (แอปไม่มีช่อง metadata แยก) ; ย่อไม่สำเร็จ = ส่งไฟล์ต้นฉบับ (≤8 MB) ;
  ไม่แตะรูปที่เก็บไว้แล้ว ไฟล์ที่ไม่ใช่รูป (PDF) ไม่แตะ

## Checks

`npm run typecheck && npm run lint && npm test`, then
`SMOKE_EMAIL=x@test.invalid SMOKE_PASSWORD_FILE=<600 file> node scripts/demo-email-login-smoke.mjs <url>`.

## อัปเดต schema ของเว็บสาธิต (auprom_mt_demo)
ไฟล์ migration `20261205090000_auprom_mt_demo.sql` (โฟลเดอร์ migrations ของ schema) รันซ้ำได้ แต่ท้ายไฟล์มีการเพิกถอนสิทธิ์ฟังก์ชันทั้งหมดก่อนให้สิทธิ์ใหม่
→ **หลังรันซ้ำต้องรัน `auprom_mt_demo_setup.sql` (โฟลเดอร์ demo ของ schema ; หรืออย่างน้อยบรรทัด `grant execute on function auprom_mt_demo.ensure_app_user(uuid, text, text) to auprom_demo_rls`) ตามทุกครั้ง**
ไม่เช่นนั้นเว็บจะขึ้น "ยังอ่านข้อมูลอู่จากคลาวด์ไม่ได้" (ผูกบัญชีผู้ล็อกอินกับ app_users ไม่ได้). เกิดแล้วครั้งหนึ่งตอนเพิ่มฟังก์ชันประวัติ 5 ธ.ค. 2026 (แก้แล้ว)
