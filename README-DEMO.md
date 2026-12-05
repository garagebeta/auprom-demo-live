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
  Optional: `BETTER_AUTH_SECRET` (otherwise generated per boot), `DEV_PASSWORD` (Developer / รหัสผู้สร้าง; ถ้าตั้งไว้ใช้ค่านั้น. ในโหมด DB หรือเว็บล็อกถ้าไม่ตั้ง จะเทียบกับรหัสล็อกอินของเจ้าของอู่หรือผู้ดูแลแพลตฟอร์ม),
  `DATABASE_URL` (otherwise ephemeral PGlite — data resets on each deploy/restart).

## Checks

`npm run typecheck && npm run lint && npm test`, then
`SMOKE_EMAIL=x@test.invalid SMOKE_PASSWORD_FILE=<600 file> node scripts/demo-email-login-smoke.mjs <url>`.
