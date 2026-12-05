#!/usr/bin/env node
// ตรวจด้วยเบราว์เซอร์จริง: แก้หมายเหตุใบงาน → ต้องขึ้นในหน้า "ประวัติ" → แล้วย้อนค่ากลับ (ไม่พิมพ์รหัสผ่าน)
// ใช้: E2E_EMAIL E2E_PASSWORD_FILE E2E_GARAGE=<ชื่ออู่> E2E_JOB=<id ใบงาน> E2E_JOBNO=<เลขใบงาน> [E2E_SHOTS] [E2E_REVERT=1 (ค่าเริ่ม)] node scripts/mt-history-e2e.mjs <url>
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";

const base = (process.argv[2] || "http://localhost:4123").replace(/\/$/, "");
const email = process.env.E2E_EMAIL;
const password = readFileSync(process.env.E2E_PASSWORD_FILE, "utf8").trim();
const garage = process.env.E2E_GARAGE;
const jobId = process.env.E2E_JOB;
const jobNo = process.env.E2E_JOBNO;
const shots = process.env.E2E_SHOTS || "";
if (shots) mkdirSync(shots, { recursive: true, mode: 0o700 });
const NOTES = "ของมีค่าในรถ / คำขอพิเศษ / รอยที่ไม่รับซ่อม";
let failed = 0;
const log = (ok, name, info = "") => {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${info ? ` — ${info}` : ""}`);
};
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ locale: "th-TH", viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const serverFnStatuses = [];
page.on("response", (r) => {
  if (r.request().method() === "POST" && r.url().includes("_serverFn")) serverFnStatuses.push(r.status());
});
const dismiss = async () => {
  for (const name of ["ไว้ทีหลัง", "ปิด"]) {
    const b = page.getByRole("button", { name, exact: true });
    if (await b.first().isVisible().catch(() => false)) await b.first().click().catch(() => undefined);
  }
};
const settle = async () => {
  await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => undefined);
  await page.waitForTimeout(1000);
  await dismiss();
};
const shot = async (n) => shots && (await page.screenshot({ path: `${shots}/${n}.png` }));
const bodyText = async () => (await page.locator("body").innerText()).replace(/\s+/g, " ");
async function editNotes(value) {
  await page.goto(`${base}/jobs/${jobId}`);
  await settle();
  const notes = page.getByPlaceholder(NOTES);
  await notes.waitFor({ timeout: 45_000 });
  const before = serverFnStatuses.length;
  await notes.fill(value);
  await notes.blur();
  const t0 = Date.now();
  while (serverFnStatuses.length === before && Date.now() - t0 < 30_000) await page.waitForTimeout(500);
  await page.waitForTimeout(2500);
  return serverFnStatuses.slice(before);
}
try {
  await page.goto(`${base}/login`);
  await settle();
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 }).catch(() => undefined);
  await settle();
  await page.goto(`${base}/garages`);
  await settle();
  if (shots) await page.screenshot({ path: `${shots}/00-garages.png` });
  // อู่เดียวอาจถูกเลือกให้อัตโนมัติ (ไม่มีปุ่ม "เข้าอู่นี้") — ถ้ามีปุ่มก็กดตามชื่ออู่
  const card = page.locator("div", { hasText: garage }).filter({ has: page.getByRole("button", { name: "เข้าอู่นี้" }) }).last();
  const enter = card.getByRole("button", { name: "เข้าอู่นี้" }).first();
  if (await enter.waitFor({ timeout: 10_000 }).then(() => true).catch(() => false)) {
    await enter.click();
    await page.waitForURL((u) => !u.pathname.startsWith("/garages"), { timeout: 30_000 }).catch(() => undefined);
  }
  await settle();
  const mark = `ทดสอบประวัติ-${Date.now().toString(36)}`;
  const st1 = await editNotes(mark);
  log(st1.length > 0 && st1.every((s) => s < 400), "แก้หมายเหตุแล้วเซิร์ฟเวอร์รับบันทึก", `HTTP ${st1.join(",") || "ไม่มีการเรียก"}`);
  await page.reload();
  await settle();
  const kept = (await page.getByPlaceholder(NOTES).inputValue().catch(() => "")) === mark;
  log(kept, "รีโหลดแล้วหมายเหตุยังอยู่");
  await page.goto(`${base}/history`);
  await settle();
  await page.waitForTimeout(2500);
  await shot("history-after-edit");
  const t = await bodyText();
  log(t.includes(jobNo), "หน้าประวัติแสดงรายการของใบงานที่แก้", `พบเลขใบงาน ${jobNo}: ${t.includes(jobNo)}`);
  if (process.env.E2E_REVERT !== "0") {
    const st2 = await editNotes("");
    log(st2.length > 0 && st2.every((s) => s < 400), "ย้อนหมายเหตุกลับเป็นว่าง", `HTTP ${st2.join(",") || "ไม่มีการเรียก"}`);
  }
} finally {
  await browser.close();
}
console.log(`สรุป: ไม่ผ่าน ${failed}`);
process.exit(failed ? 1 : 0);
