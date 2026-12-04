# แผนย้ายล็อกอินจาก Grok auth broker ไป Supabase Auth

สถานะ: **แผน ยังไม่ได้แก้โค้ดแอป** (เอกสารนี้ปรับจากแผนเดิมของเจ้าของ ตามผลรีวิว 4 ธ.ค. 2026)
ต้นฉบับแผนยังไม่ได้ทดสอบ build/typecheck เพราะสภาพแวดล้อมที่เขียนแผนติดตั้งแพ็กเกจไม่ได้
ข้อกำหนดความปลอดภัยในหัวข้อ 7 เป็นเงื่อนไขบังคับก่อนสลับ `AUTH_PROVIDER` เป็น `supabase` ทุกอู่

## 1. สิ่งที่ตรวจพบในโค้ดปัจจุบัน

- `src/lib/auth/server.ts` รัน Better Auth ในแอปเอง แล้วต่อ Google และ X ผ่าน Grok auth broker (`GROK_AUTH_ISSUER`, `GROK_AUTH_CLIENT_*`) รายการผู้ให้บริการอยู่ใน `src/lib/auth/providers.ts`
- หน้า `src/routes/login.tsx` รองรับสองทาง: อีเมล/รหัสผ่านของ Better Auth (`authClient.signUp.email`, `signIn.email`) และปุ่ม Google/X ผ่าน broker
- จุดตรวจผู้ใช้ฝั่งเซิร์ฟเวอร์แคบมาก มีทางเดียวคือ `getSessionUser` และ `requireUserId` ใน `src/lib/auth/verify.server.ts` ซึ่งถูกเรียกผ่าน `authMiddleware` (`src/lib/auth/middleware.ts`) และ `ownerFromAuth` (`src/lib/garage-cloud.server.ts`)
- `authMiddleware` เรียก `assertSameSiteRequest` (`src/lib/auth/isolation.server.ts`) ก่อนเสมอ เพื่อกันคำขอสคริปต์จากเว็บพี่น้องบน `*.grok.me` (ใช้ Sec-Fetch-Site)
- ฝั่งเบราว์เซอร์ใช้ `client.ts`, `use-current-user.ts`, `gates.tsx`, `provider.tsx`, `login.tsx`, `app-shell.tsx`, `device-name-gate.tsx`
- ตัวแปรสภาพแวดล้อมที่ผูกกับ Grok: `GROK_AUTH_*`, `GROK_CONNECTORS_URL`, `GROK_GATE_ORIGIN`, `GROK_PROJECT_ID` และโค้ด `gate-identity`, `gate-session`, `popup`, `preview` (ส่วนใหญ่มีไว้ให้ใช้ใน iframe พรีวิวของ Grok)
- การสมัครสมาชิกของระบบจริงถูกคุมด้วย signup gate: `databaseHooks.user.create.before` เรียก `assertSignupAllowed` (OTP ส่งหาผู้พัฒนาแล้วอนุมัติ) — Supabase Auth ไม่มีตัวนี้ในตัว จึงต้องออกแบบทดแทน (หัวข้อ 7.1)
- **`extensions.js` ไม่ใช่ไฟล์ในโปรเจกต์** เป็นสคริปต์ภายนอกของ Grok (`https://grok.com/grok-app-builder/extensions.js`, ป้าย "Created with Grok") ที่ถูกฉีดเข้าทุกหน้าโดย `scripts/grok-pwa-shared.mjs` (ค่าคงที่ `GROK_EXTENSIONS_SCRIPT_SRC`), `scripts/grok-pwa-plugin.mjs` และ `server/middleware/grok-pwa.ts` ห้ามตัดออกหรือใส่ CSP ที่บล็อก grok.com ตราบที่ยัง deploy บน Grok (AGENTS.md) การเอาออกทำได้เมื่อย้ายออกจากแพลตฟอร์มแล้วเท่านั้น และเป็นงานแยกต่างหาก ไม่รวมในแผนนี้

## 2. ข้อสังเกตสำคัญ: เจ้าของอู่ถูกระบุด้วยอีเมล ไม่ใช่ user id

`ownerFromAuth` สร้าง `ownerKey = "email:<อีเมลตัวพิมพ์เล็ก>"` แล้วอ่านข้อมูลจาก `shops/<ownerKey>/garage.json`
ถ้าผู้ใช้เดิมล็อกอิน Supabase Auth ด้วยอีเมลเดิม จะได้ ownerKey เดิม และเห็นข้อมูลเดิมทันที ไม่ต้องย้ายไฟล์

**อีเมลคือกุญแจเข้าข้อมูลทั้งอู่** ข้อกำหนดที่ห้ามพลาด:

1. ต้องเปิดยืนยันอีเมล (Confirm email) และฝั่งเซิร์ฟเวอร์ต้องตรวจ `email_confirmed_at` ก่อนคำนวณ ownerKey ทุกครั้ง
2. อีเมลที่ใช้ตัดสินสิทธิ์ต้องมาจากโทเค็นที่ Supabase ออกให้และตรวจที่เซิร์ฟเวอร์เท่านั้น ไม่รับจาก client
3. ระยะยาวเลิกใช้อีเมลเป็นกุญแจ ไปใช้ `shop_id` + `memberships` (schema v2, ดู `docs/schema-v2.md`) โดยจับคู่ `shops.owner_email` กับผู้ใช้ตอนย้าย และผูกด้วย `auth.users.id` (คงที่) ไม่ใช่อีเมลที่เปลี่ยนได้

## 3. สิ่งที่ย้ายตรง ๆ ไม่ได้

- รหัสผ่านของ Better Auth ย้ายเข้า Supabase ไม่ได้ (ต่างรูปแบบแฮช) ผู้ใช้ที่ใช้อีเมล/รหัสผ่านต้องตั้งรหัสใหม่ผ่านลิงก์รีเซ็ตหรือ magic link
- ผู้ใช้ที่เข้าด้วย Google ต้องเปิด Google provider ใน Supabase ด้วยบัญชีอีเมลเดิม
- ปุ่ม X ยังไม่มีใน Supabase แบบเดียวกัน ให้ตัดออก หรือเปิดผู้ให้บริการอื่นภายหลัง (และห้ามลิงก์ตัวตนจาก X เข้าบัญชีเดิม ดูหัวข้อ 7.4)

## 4. ขั้นตอน

**ขั้น 0: ตั้งค่า Supabase (ทำใน dashboard ของโปรเจกต์ staging ก่อน ห้ามลองกับ prod)**
- Authentication: เปิด Email, **เปิด Confirm email**, **เปิด Secure email change**, **ปิดการสมัครสาธารณะ (invite-only)** (หัวข้อ 7.1)
- ตั้ง Site URL และ Redirect URLs เป็นรายการเฉพาะของเว็บจริงและเว็บทดสอบ ห้ามใช้ wildcard
- ตั้ง JWT expiry สั้น (เช่น 900 วินาที) เปิด refresh token rotation
- เปิด Google provider (ใช้ OAuth client ของเราเอง) ตรวจว่าไม่เปิดการลิงก์ตัวตนอัตโนมัติจากผู้ให้บริการที่ไม่ยืนยันอีเมล

**ขั้น 1: ทำสวิตช์ `AUTH_PROVIDER=grok|supabase`**
- ค่าเริ่มต้นเป็น `grok` ระบบที่อู่ใช้อยู่จึงไม่เปลี่ยน ค่าที่ไม่รู้จักต้อง **ล้มเหลวแบบปิด** (ปฏิเสธทุกคำขอ) ไม่ใช่ตกไปใช้ค่าเริ่มต้นเงียบ ๆ
- ที่ `verify.server.ts`: ถ้าเป็น `supabase` ให้ตรวจโทเค็นจาก Supabase แทน `auth.api.getSession`

  แนวทาง (ร่าง ยังไม่ได้ทดสอบ): อ่าน access token จาก cookie (HttpOnly) หรือ header แล้วตรวจฝั่งเซิร์ฟเวอร์ด้วย `GET {SUPABASE_URL}/auth/v1/user` (หัว `apikey` และ `Authorization: Bearer <token>`) หรือตรวจลายเซ็น JWT ด้วย JWKS พร้อมเช็ก `iss`, `aud`, `exp` ได้ id และ email ที่ยืนยันแล้วกลับมา ต้องมี `email_confirmed_at` (หัวข้อ 7.2, 7.5)
- ที่ `ownerFromAuth`: ใช้อีเมลจากโทเค็นโดยตรง **ลบส่วน fallback ที่ query ตาราง Better Auth (`select email from "user"`) และ fallback เป็น `user:<id>` ออก** ถ้าไม่มีอีเมลที่ยืนยันแล้วให้ throw `Unauthorized` (หัวข้อ 7.3)

**ขั้น 2: ฝั่งเบราว์เซอร์**
- ใช้ `@supabase/supabase-js` (ต้องเพิ่มใน `package.json`) แทน `authClient`
- แก้ `client.ts`, `use-current-user.ts`, `provider.tsx`, `gates.tsx`, `login.tsx`
- เพิ่มหน้าลืมรหัสผ่านและหน้ารับ callback และหน้ารับคำเชิญ
- ตัดโค้ด bearer สำหรับ iframe พรีวิวของ Grok (`getBearerToken`, `persistBearerToken`) เมื่อไม่ใช้แล้ว (ระหว่างนี้ต้องคงไว้ให้ทางเลือก `grok` ทำงานได้)

**ขั้น 3: เชื่อมกับตาราง v2**
- ตอนล็อกอินครั้งแรกสร้างแถว `app_users` (`auth_issuer = 'supabase'`, `auth_subject = auth.users.id`, อีเมลตัวพิมพ์เล็ก — schema บังคับ `email = lower(btrim(email))` และ unique)
- จับคู่ `shops.owner_email` เพื่อสร้าง `memberships` role `owner`
- เปลี่ยน `access.ts` จากการเทียบชื่ออุปกรณ์เป็นการอ่านสิทธิ์จาก `memberships`

**ขั้น 4: สลับและล้างของเดิม**
- ทดสอบกับ staging แล้วสลับ prod ทีละอู่ (เริ่มจากบัญชีเจ้าของคนเดียวเป็น canary) ถ้ามีปัญหาให้ย้อน `AUTH_PROVIDER=grok` (ดูแผนย้อนกลับในหัวข้อ 6)
- หลังใช้งานนิ่งและตัดสินใจย้ายออกจาก Grok แล้วเท่านั้น: ลบ `GROK_*`, `.grok/`, `gate-*`, `popup.server.ts`, `preview.ts`, `routes/api/auth/$.ts`, ตารางและ dependency ของ Better Auth
  ส่วนสคริปต์ภายนอก `extensions.js` และปลั๊กอิน/สคริปต์ Grok PWA ให้คงไว้จนกว่าจะออกจากแพลตฟอร์ม (หัวข้อ 1)

## 5. รายการทดสอบก่อนสลับ prod

- สมัครด้วยอีเมลใหม่โดยไม่มีคำเชิญ ต้องถูกปฏิเสธ (ทั้งผ่านหน้าเว็บและเรียก `/auth/v1/signup` ตรงด้วย anon key)
- ผู้ถูกเชิญ: ต้องยืนยันอีเมลก่อนเข้าได้
- ล็อกอินด้วยอีเมลของอู่เดิม เห็นข้อมูลเดิมครบ (จำนวนงานและลูกค้าตรง)
- ล็อกอินอีเมลที่ยังไม่ยืนยัน ต้องถูกปฏิเสธที่ `ownerFromAuth` (ไม่ใช่แค่หน้าเว็บ)
- ผู้ใช้ A เปลี่ยนอีเมลเป็นของ B: ต้องยืนยันทั้งอีเมลเก่าและใหม่ และ A ห้ามเห็นข้อมูลของ B
- ผู้ให้บริการที่อีเมลไม่ยืนยัน (หรืออีเมลสังเคราะห์) ห้ามผูกเข้าบัญชีที่มีอยู่
- คำขอที่ไม่มีโทเค็นหรือโทเค็นหมดอายุ/ถูกปลอม/คนละ `iss` หรือ `aud` ได้ `Unauthorized` (401)
- `AUTH_PROVIDER` ค่าแปลก ๆ → ปฏิเสธทุกคำขอ
- คำขอ cross-site แบบสคริปต์ ต้องถูกปฏิเสธโดย `assertSameSiteRequest` เหมือนเดิม
- ถอดสิทธิ์พนักงาน/ออกจากระบบแล้ว สิทธิ์หมดภายในเวลาที่ยอมรับได้ (ดูหัวข้อ 7.6)
- ผู้ใช้ A ห้ามเห็นข้อมูลอู่ของ B
- ออกจากระบบแล้วเรียก server function ไม่ได้
- เทสต์ใน `scripts/` และ `src/lib` ที่เกี่ยวกับ auth (`gate-identity.test.ts`, `sign-in-gate.test.ts`, `check-auth-invariant`) ต้องผ่านทั้งโหมด `grok` และ `supabase`

## 6. ความเสี่ยงและการย้อนกลับ

- ล็อกอินพังจะกระทบทุกอู่ จึงต้องมีสวิตช์ย้อนกลับและทดสอบบน staging ก่อนเสมอ
- ก่อนสลับต้อง backup `garage.json` ของทุกอู่ (ระบบมีสำเนา `backups/` อยู่แล้ว แต่ควร dump เพิ่ม) และ dump ฐานข้อมูลตาม `docs/schema-v2.md`
- อีเมลที่สะกดต่างกันหรือตัวพิมพ์ต่างกันจะได้ ownerKey คนละตัว โค้ดเดิมแปลงเป็นตัวพิมพ์เล็กอยู่แล้ว ให้คงไว้ และทำ normalize ที่จุดเดียว (ฟังก์ชันเดียวกับ `ownerFromAuth`)
- **ย้อนกลับเป็น Grok หลังมีผู้ใช้ตั้งรหัสผ่านใหม่ใน Supabase แล้ว** รหัสผ่านใหม่ไม่อยู่ใน Better Auth (ใช้แฮชต่างกัน) ผู้ใช้เหล่านั้นล็อกอินด้วยรหัสผ่านเดิมไม่ได้ ต้องวางแผนไว้ล่วงหน้า:
  1. ช่วงทดลองให้ใช้ magic link / Google เป็นหลัก ลดการตั้งรหัสผ่านใหม่ใน Supabase
  2. บันทึกรายชื่อผู้ใช้ที่ตั้ง/รีเซ็ตรหัสผ่านใน Supabase (เวลา อีเมล) เพื่อรู้ว่าใครได้รับผลเมื่อย้อนกลับ
  3. เมื่อย้อนกลับ ให้ผู้ใช้กลุ่มนั้นใช้ "ลืมรหัสผ่าน"/OTP ของระบบ Grok เดิม หรือ Google ทันที พร้อมแจ้งล่วงหน้า
  4. ห้ามลบบัญชี Better Auth เดิมจนกว่าจะผ่านช่วงทดลองครบ และ ownerKey ที่อิงอีเมลไม่เปลี่ยน ข้อมูลอู่จึงไม่หาย
  5. เก็บเอกสารขั้นตอนย้อนกลับนี้ไว้ใน runbook ก่อนสลับ prod

## 7. ข้อกำหนดความปลอดภัย (ผลรีวิว — บังคับก่อนสลับ)

ข้อมูลอู่ผูกกับอีเมล จึงทุกข้อด้านล่างมีผลโดยตรงต่อข้อมูลอู่

1. **ปิดการสมัครสาธารณะ (invite-only)** — ตอนนี้ `assertSignupAllowed` กันการสมัครไว้ แต่ Supabase เปิดให้เรียก `/auth/v1/signup` ด้วย anon key ตรง ๆ ได้ ข้ามหน้าเว็บและ gate ทั้งหมด ต้องปิด signup ในโปรเจกต์ (Allow new users to sign up = off) แล้วสร้างผู้ใช้ผ่าน admin API/คำเชิญหลังเจ้าของอนุมัติ หรือใช้ Auth Hook "before user created" ตรวจรายชื่ออนุมัติ
2. **ยืนยันอีเมล** — เปิด Confirm email และฝั่งเซิร์ฟเวอร์ตรวจ `email_confirmed_at` ทุกครั้ง ห้ามเชื่ออีเมลที่ยังไม่ยืนยัน (Better Auth ปัจจุบันไม่ได้บังคับ แต่มี signup gate กันอยู่ ซึ่งจะหายไปถ้าไม่ทำข้อ 1)
3. **`ownerFromAuth` ต้องล้มเหลวแบบปิด** — ห้าม fallback เงียบ ๆ เป็น `user:<uuid>` (จะได้ข้อมูลก้อนใหม่ว่าง และ `loadGarageBlobFresh` อาจเลือกก้อนผิดจากคีย์หลายตัว) และห้ามอ่านตาราง Better Auth `"user"` เมื่อใช้ Supabase ไม่มีอีเมลที่ยืนยันแล้ว = `Unauthorized`
4. **เปลี่ยนอีเมล/ลิงก์ตัวตน** — เปิด Secure email change (ยืนยันทั้งอีเมลเก่าและใหม่) หรือไม่ให้ client เปลี่ยนอีเมลเอง ห้ามลิงก์ตัวตนจากผู้ให้บริการที่อีเมลไม่ยืนยันหรือเป็นอีเมลสังเคราะห์ (เช่น X) เข้ากับบัญชีที่มีอยู่ (ตอนนี้ Better Auth ใช้ `trustedProviders` + `requireLocalEmailVerified: false` เพราะ X) Google ที่อีเมลตรงกับบัญชีรหัสผ่านให้ได้ข้อมูลชุดเดียวกันได้ ต่อเมื่อ `email_verified` ของ identity เป็นจริงทั้งสองทาง
5. **โทเค็นจาก cookie กับ header** — คงการกัน CSRF/ข้ามเว็บเดิม: `authMiddleware` เรียก `assertSameSiteRequest` ก่อน `requireUserId` เสมอ ห้ามถอด ถ้าใช้ cookie ให้ HttpOnly + Secure + `__Host-` ห้ามเก็บ token ใน localStorage ตรวจ JWT ที่เซิร์ฟเวอร์เสมอ (JWKS หรือ `auth/v1/user`) ตรวจ `iss`, `aud`, `exp` ห้าม decode เฉย ๆ และ header `x-grok-identity` ต้องเชื่อได้เฉพาะโหมด `grok` เท่านั้น ห้ามรับในโหมด `supabase`
6. **แคช** — ตอนนี้มี cookie cache ของ session 5 นาทีและ `blobCache` 3 วินาที (คีย์ด้วย ownerKey) การถอดสิทธิ์จึงมีช่วงหน่วง ถ้าแคชผลตรวจโทเค็นให้อายุสั้น (ไม่เกิน 60 วินาที) คีย์ด้วย hash ของโทเค็น และห้ามแคชผลปฏิเสธนาน JWT อายุ ≤ 15 นาที ตรวจ `memberships.active` ในฐานก่อนเขียนข้อมูลสำคัญ
7. **ตัวพิมพ์เล็กใหญ่** — normalize `trim().toLowerCase()` ที่จุดเดียว ใช้ค่าเดียวกันทั้ง ownerKey และ `app_users.email` (schema บังคับ lowercase และ unique)
8. **Rate limit / OTP** — ตั้ง rate limit ของ Supabase ให้เหมาะสม และย้าย OTP ของ signup gate (ปัจจุบันเป็นไฟล์ JSON เดียวใน storage เสี่ยงเขียนทับกัน) ไปตารางที่มี unique/ลบตามเวลา เมื่อทำจริง
9. **ย้อนกลับ** — ตามหัวข้อ 6 (ผู้ใช้ที่ตั้งรหัสผ่านใหม่ใน Supabase ล็อกอินกลับ Grok ด้วยรหัสนั้นไม่ได้)
10. **แพลตฟอร์ม** — `server.ts` ระบุว่า pre-wired และ Grok ฉีด `GROK_AUTH_*`/`BETTER_AUTH_*`/`DATABASE_URL` เอง ต้องทดสอบบนสำเนาก่อนว่าการแยกออกไม่ขัดกับการ publish
11. **ความสัมพันธ์กับ schema v2** — `app_users` ปัจจุบัน 1 แถวต่อ 1 identity (`auth_issuer`, `auth_subject`) ถ้าคนเดียวใช้ Google และรหัสผ่านจะได้สองแถว ต้องตัดสินใจเรื่องตาราง identities หรือรวมด้วย `auth.users.id` (Supabase รวม identity ให้เป็น user เดียวเมื่ออีเมลยืนยันตรงกัน)

## 8. สิ่งที่ยังต้องให้เจ้าของตัดสินใจ

- จะใช้โปรเจกต์ staging ไหนเป็นที่ทดลอง (ห้ามใช้ฐานที่มีข้อมูลจริง)
- จะเลือกวิธี invite-only แบบไหน (admin API ผ่านเจ้าของ หรือ Auth Hook + รายชื่ออนุมัติ)
- จะเก็บ/ตัดปุ่ม X
- เวลาที่ยอมรับได้สำหรับการถอดสิทธิ์พนักงาน (กำหนดอายุ JWT และแคช)
