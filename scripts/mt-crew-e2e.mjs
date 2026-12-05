#!/usr/bin/env node
// ทดสอบด้วยเบราว์เซอร์จริงว่า "ช่าง" บันทึกใบงานที่ได้รับมอบหมายได้ แต่เข้าสต็อกไม่ได้ (โหมดฐานข้อมูล)
// ใช้: E2E_EMAIL=<อีเมล> E2E_PASSWORD_FILE=<ไฟล์ 600> E2E_GARAGE=<ชื่ออู่ที่บัญชีนี้เป็นช่าง> E2E_JOB=<id ใบงานเงินสดที่มอบหมาย>
//      [E2E_SHOTS=<โฟลเดอร์>] node scripts/mt-crew-e2e.mjs <url>
// ไม่พิมพ์รหัสผ่าน ; แก้เฉพาะช่องหมายเหตุของใบงานนั้น (ข้อมูลสังเคราะห์)
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";

const base = (process.argv[2] || "http://localhost:4123").replace(/\/$/, "");
const email = process.env.E2E_EMAIL;
const password = readFileSync(process.env.E2E_PASSWORD_FILE, "utf8").trim();
const garage = process.env.E2E_GARAGE;
const jobId = process.env.E2E_JOB;
const shots = process.env.E2E_SHOTS || "";
if (shots) mkdirSync(shots, { recursive: true, mode: 0o700 });
const results = [];
const log = (ok, name, info = "") => {
  results.push({ ok, name, info });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${info ? ` — ${info}` : ""}`);
};
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ locale: "th-TH", viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 200)));
page.on("response", (r) => {
  if (r.status() >= 500) errors.push(`${r.status()} ${new URL(r.url()).pathname}`);
});
const shot = async (name) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: false });
};
const dismiss = async () => {
  for (const name of ["ไว้ทีหลัง", "ปิด"]) {
    const b = page.getByRole("button", { name, exact: true });
    if (await b.first().isVisible().catch(() => false)) await b.first().click().catch(() => undefined);
  }
};
const settle = async () => {
  await page.waitForLoadState("networkidle", { timeout: 45_000 }).catch(() => undefined);
  await page.waitForTimeout(800);
  await dismiss();
};
const bodyText = async () => (await page.locator("body").innerText()).replace(/\s+/g, " ");

try {
  await page.goto(`${base}/login`);
  await settle();
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  const signedIn = page.waitForResponse((r) => r.url().includes("/api/auth/sign-in/"), { timeout: 60_000 }).catch(() => null);
  await page.locator('form button[type="submit"]').click();
  await signedIn;
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 }).catch(() => undefined);
  await settle();
  const session = await page.evaluate(async () => (await (await fetch("/api/auth/get-session")).json())?.user?.email ?? null);
  log(session === email.toLowerCase(), "ล็อกอิน");

  await page.goto(`${base}/garages`);
  await settle();
  const card = page.locator("div", { hasText: garage }).filter({ has: page.getByRole("button", { name: "เข้าอู่นี้" }) }).last();
  await card.getByRole("button", { name: "เข้าอู่นี้" }).first().click();
  await page.waitForURL((u) => !u.pathname.startsWith("/garages"), { timeout: 30_000 }).catch(() => undefined);
  await settle();
  await shot("crew-00-home");

  // สต็อก: ต้องเข้าไม่ได้
  await page.goto(`${base}/stock`);
  await settle();
  const blocked = await page.getByTestId("stock-blocked").isVisible().catch(() => false);
  log(blocked, "ช่างเปิดหน้าสต็อกแล้วเจอ 'ไม่มีสิทธิ์ใช้สต็อก'");
  await shot("crew-01-stock");

  // ใบงานที่ได้รับมอบหมาย: แก้หมายเหตุ → บันทึกอัตโนมัติ → รีโหลดแล้วยังอยู่
  await page.goto(`${base}/jobs/${jobId}`);
  await settle();
  const notes = page.getByPlaceholder("ของมีค่าในรถ / คำขอพิเศษ / รอยที่ไม่รับซ่อม");
  await notes.waitFor({ timeout: 30_000 });
  const mark = `ช่างบันทึก-${Date.now().toString(36)}`;
  const saved = page
    .waitForResponse((r) => r.request().method() === "POST" && r.url().includes("_serverFn") && (r.request().postData() || "").includes(mark), { timeout: 30_000 })
    .then(async (r) => ({ status: r.status(), body: (await r.text().catch(() => "")).slice(0, 400) }))
    .catch(() => ({ status: 0, body: "" }));
  await notes.fill(mark);
  const res = await saved;
  const bad = res.body.includes("$TSR/Error");
  log(res.status === 200 && !bad, "ช่างกดแก้ใบงาน → เซิร์ฟเวอร์รับบันทึก", res.status === 200 && !bad ? "" : `${res.status} ${res.body}`);
  await page.waitForTimeout(2500);
  await page.reload();
  await settle();
  await page.waitForTimeout(2000);
  const after = await page.getByPlaceholder("ของมีค่าในรถ / คำขอพิเศษ / รอยที่ไม่รับซ่อม").inputValue().catch(() => "");
  log(after === mark, "รีโหลดแล้วหมายเหตุที่ช่างบันทึกยังอยู่ (อยู่ในฐานข้อมูลจริง)", after === mark ? "" : `ได้ '${after}'`);
  await shot("crew-02-job-saved");
  const text = await bodyText();
  log(errors.length === 0, "ไม่มี error ฝั่งหน้าเว็บ/500", errors.join("; "));
  console.log(`E2E_MARK=${mark} len=${text.length}`);
} catch (err) {
  log(false, "สคริปต์หยุดกลางทาง", String(err?.message ?? err).slice(0, 300));
} finally {
  await browser.close();
}
const fail = results.filter((r) => !r.ok).length;
console.log(`สรุป E2E ช่าง: ผ่าน ${results.length - fail} ไม่ผ่าน ${fail}`);
process.exit(fail ? 1 : 0);
