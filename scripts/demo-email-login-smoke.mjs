#!/usr/bin/env node
// DEMO smoke (auprom-demo-live): sign up a synthetic *.invalid account with e-mail + password (demo OTP shown on
// screen only when DEMO_TEST_CODES=1), sign out, then sign in again in a fresh browser.
// Usage: SMOKE_EMAIL=x@test.invalid SMOKE_PASSWORD_FILE=/path/600-file node scripts/demo-email-login-smoke.mjs <baseUrl>
// The password is read from the file and never printed.
import { readFileSync } from "node:fs";
import { chromium } from "playwright";

const base = (process.argv[2] || "http://localhost:3999").replace(/\/$/, "");
const email = process.env.SMOKE_EMAIL;
const password = readFileSync(process.env.SMOKE_PASSWORD_FILE, "utf8").trim();
if (!email?.endsWith(".invalid"))
  throw new Error("SMOKE_EMAIL must be a synthetic *.invalid address");

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome",
  args: ["--no-sandbox"],
});

async function sessionEmail(page) {
  // The page may still be navigating right after sign-in; retry until the session endpoint answers.
  for (let i = 0; i < 10; i += 1) {
    try {
      await page.waitForLoadState("load", { timeout: 30_000 });
      return await page.evaluate(
        async () =>
          (await (await fetch("/api/auth/get-session", { credentials: "include" })).json())?.user
            ?.email ?? null,
      );
    } catch {
      await page.waitForTimeout(1000);
    }
  }
  return null;
}
const step = (s) => console.log(`[smoke] ${s}`);
try {
  // 1) sign up
  let ctx = await browser.newContext({ locale: "th-TH" });
  let page = await ctx.newPage();
  await page.goto(`${base}/login`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  const toggle = page.getByRole("button", { name: /ยังไม่มีบัญชี/ });
  await toggle.waitFor({ state: "visible", timeout: 90_000 });
  await page.waitForTimeout(1500);
  await toggle.click();
  const nameField = page.getByPlaceholder("อู่พร้อม");
  try {
    await nameField.waitFor({ state: "visible", timeout: 10_000 });
  } catch {
    await toggle.click();
    await nameField.waitFor({ state: "visible", timeout: 20_000 });
  }
  await nameField.fill("อู่ทดสอบสังเคราะห์");
  await page.getByPlaceholder("garage@email.com").fill(email);
  await page.getByRole("button", { name: "ส่ง OTP ให้ Developer" }).click();
  const toast = page.getByText(/รหัสทดสอบ \(เดโม\): \d{6}/);
  await toast.waitFor({ timeout: 60_000 });
  const code = (await toast.innerText()).match(/\d{6}/)[0];
  step("demo OTP shown on screen (synthetic address only)");
  await page.getByPlaceholder("6 หลัก").fill(code);
  await page
    .getByRole("button", { name: /ยืนยัน/ })
    .first()
    .click();
  await page.getByText("ยืนยันแล้ว สมัครรหัสผ่านใหม่ได้ภายใน 30 นาที").waitFor({ timeout: 60_000 });
  step("OTP verified");
  await page.getByPlaceholder("อย่างน้อย 8 ตัว").fill(password);
  await page.getByRole("button", { name: "สมัครบัญชีอู่" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });
  const session1 = await sessionEmail(page);
  step(`signed up; session user = ${session1}; landed on ${new URL(page.url()).pathname}`);
  if (session1 !== email) throw new Error("session after sign-up does not match");
  await ctx.close();

  // 2) fresh browser: sign in
  ctx = await browser.newContext({ locale: "th-TH" });
  page = await ctx.newPage();
  await page.goto(`${base}/login`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await page.getByPlaceholder("garage@email.com").waitFor({ state: "visible", timeout: 90_000 });
  await page.waitForTimeout(1000);
  await page.getByPlaceholder("garage@email.com").fill(email);
  await page.getByPlaceholder("อย่างน้อย 8 ตัว").fill(password);
  await page.getByRole("button", { name: "เข้าสู่ระบบด้วยอีเมล" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });
  const session2 = await sessionEmail(page);
  step(
    `signed in again in a fresh browser; session user = ${session2}; landed on ${new URL(page.url()).pathname}`,
  );
  if (session2 !== email) throw new Error("session after sign-in does not match");

  // 3) wrong password is refused
  const ctx3 = await browser.newContext();
  const p3 = await ctx3.newPage();
  await p3.goto(`${base}/login`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await p3.getByPlaceholder("garage@email.com").waitFor({ state: "visible", timeout: 90_000 });
  await p3.waitForTimeout(1000);
  await p3.getByPlaceholder("garage@email.com").fill(email);
  await p3.getByPlaceholder("อย่างน้อย 8 ตัว").fill("wrong-password-123");
  await p3.getByRole("button", { name: "เข้าสู่ระบบด้วยอีเมล" }).click();
  await p3.waitForTimeout(4000);
  if (!new URL(p3.url()).pathname.startsWith("/login"))
    throw new Error("wrong password was accepted");
  step("wrong password refused");
  await page.screenshot({ path: process.env.SMOKE_SHOT || "/tmp/demo-live-smoke.png" });
  console.log("[smoke] PASS");
} catch (err) {
  // Never let a Playwright call log echo the password.
  const msg = String(err?.message ?? err)
    .split(password)
    .join("[redacted]")
    .split("\n")
    .slice(0, 3)
    .join(" | ");
  console.error(`[smoke] FAIL: ${msg}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
