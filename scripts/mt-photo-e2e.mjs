#!/usr/bin/env node
// ตรวจด้วยเบราว์เซอร์จริงว่ารูปในใบงานแสดงได้ (โหมดฐานข้อมูล) — อ่านอย่างเดียว ไม่แก้ข้อมูล
// ใช้: E2E_EMAIL=<อีเมล> E2E_PASSWORD_FILE=<ไฟล์ 600> E2E_GARAGE=<ชื่ออู่> E2E_JOBS=<id1,id2,...> [E2E_SHOTS=<โฟลเดอร์>] node scripts/mt-photo-e2e.mjs <url>
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";

const base = (process.argv[2] || "http://localhost:4123").replace(/\/$/, "");
const email = process.env.E2E_EMAIL;
const password = readFileSync(process.env.E2E_PASSWORD_FILE, "utf8").trim();
const garage = process.env.E2E_GARAGE;
const jobs = (process.env.E2E_JOBS || "").split(",").filter(Boolean);
const shots = process.env.E2E_SHOTS || "";
if (shots) mkdirSync(shots, { recursive: true, mode: 0o700 });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ locale: "th-TH", viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 200)));
page.on("response", (r) => {
  if (r.status() >= 500) errors.push(`${r.status()} ${new URL(r.url()).pathname}`);
});
const dismiss = async () => {
  for (const name of ["ไว้ทีหลัง", "ปิด"]) {
    const b = page.getByRole("button", { name, exact: true });
    if (await b.first().isVisible().catch(() => false)) await b.first().click().catch(() => undefined);
  }
};
const settle = async () => {
  await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
  await dismiss();
};
let fail = 0;
try {
  await page.goto(`${base}/login`);
  await settle();
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 }).catch(() => undefined);
  await settle();
  if (new URL(page.url()).pathname.startsWith("/garages") || garage) {
    await page.goto(`${base}/garages`);
    await settle();
    const card = page.locator("div", { hasText: garage }).filter({ has: page.getByRole("button", { name: "เข้าอู่นี้" }) }).last();
    await card.getByRole("button", { name: "เข้าอู่นี้" }).first().click().catch(() => undefined);
    await page.waitForURL((u) => !u.pathname.startsWith("/garages"), { timeout: 30_000 }).catch(() => undefined);
    await settle();
  }
  let totalOk = 0;
  let totalBad = 0;
  for (const [i, id] of jobs.entries()) {
    await page.goto(`${base}/jobs/${id}`);
    await settle();
    for (let y = 0; y < 12; y += 1) {
      await page.mouse.wheel(0, 900);
      await page.waitForTimeout(400);
    }
    await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => undefined);
    await page.waitForTimeout(2000);
    const r = await page.evaluate(() => {
      const imgs = [...document.querySelectorAll("img")].filter((im) => (im.currentSrc || im.src).startsWith("data:image/") || (im.currentSrc || im.src).startsWith("blob:"));
      return { loaded: imgs.filter((im) => im.complete && im.naturalWidth > 0).length, broken: imgs.filter((im) => im.complete && im.naturalWidth === 0).length };
    });
    totalOk += r.loaded;
    totalBad += r.broken;
    if (shots) await page.screenshot({ path: `${shots}/photo-job-${i + 1}.png` });
    const ok = r.loaded > 0 && r.broken === 0;
    if (!ok) fail += 1;
    console.log(`${ok ? "ok  " : "FAIL"} ใบงาน ${i + 1}: รูปแสดง ${r.loaded} เสีย ${r.broken}`);
  }
  console.log(`รวมรูปที่แสดงจริง ${totalOk} เสีย ${totalBad} ; error ${errors.length}${errors.length ? ` (${errors.slice(0, 3).join(" | ")})` : ""}`);
  if (errors.length) fail += 1;
} finally {
  await browser.close();
}
process.exit(fail ? 1 : 0);
