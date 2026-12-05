#!/usr/bin/env node
// ทดสอบเว็บสาธิตหลายอู่ทั้งเส้นทางด้วยเบราว์เซอร์จริง: ล็อกอิน → เลือกอู่ → เปิดทุกเมนู/หน้างาน/ใบพิมพ์ → แก้ตั้งค่าแล้วบันทึก
// ใช้: E2E_EMAIL=<อีเมล> E2E_PASSWORD_FILE=<ไฟล์ 600> [E2E_SHOTS=<โฟลเดอร์>] [E2E_WRITE=1] node scripts/mt-demo-e2e.mjs <url>
// ไม่พิมพ์รหัสผ่าน ; E2E_WRITE=1 เท่านั้นจึงแก้ข้อมูล (ช่อง LINE อู่ — แล้วคืนค่าเดิม)
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";

const base = (process.argv[2] || "http://localhost:4123").replace(/\/$/, "");
const email = process.env.E2E_EMAIL;
const password = readFileSync(process.env.E2E_PASSWORD_FILE, "utf8").trim();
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
const settle = async () => {
  await page.waitForLoadState("networkidle", { timeout: 45_000 }).catch(() => undefined);
  await page.waitForTimeout(800);
  await dismiss();
};
// ปิดหน้าต่างที่แอปเด้งขึ้นเอง (ถามชื่อเครื่อง / แจ้งเตือนรถรอตรวจ QC) ไม่ให้บังการคลิก
const dismiss = async () => {
  for (const name of ["ไว้ทีหลัง", "ปิด"]) {
    const b = page.getByRole("button", { name, exact: true });
    if (await b.first().isVisible().catch(() => false)) await b.first().click().catch(() => undefined);
  }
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
  log(session === email.toLowerCase(), "ล็อกอินด้วยบัญชีเจ้าของ");

  await page.goto(`${base}/garages`);
  await settle();
  const enter = page.getByRole("button", { name: "เข้าอู่นี้" });
  await enter.first().waitFor({ timeout: 30_000 }).catch(() => undefined);
  const n = await enter.count();
  log(n >= 1, "หน้าเลือกอู่แสดงอู่ที่เป็นสมาชิก", `${n} อู่`);
  await shot("00-garages");
  await enter.first().click();
  await page.waitForURL((u) => !u.pathname.startsWith("/garages"), { timeout: 30_000 }).catch(() => undefined);
  await settle();

  const routes = [
    ["/", "หน้าหลัก"], ["/board", "งานซ่อม"], ["/queue", "นัดคิว"], ["/albums", "อัลบั้ม"], ["/intake", "รับรถ"],
    ["/sheet", "ชีต"], ["/reports", "รายงาน"], ["/history", "ประวัติการแก้ไข"], ["/accounts", "บัญชี"],
    ["/stock", "ตัดสต็อก-อะไหล่"], ["/customers", "ลูกค้า"], ["/settings", "ตั้งค่าอู่"], ["/garages", "สลับอู่/ทีม/สาขา"],
  ];
  let i = 1;
  for (const [path, label] of routes) {
    const before = errors.length;
    await page.goto(`${base}${path}`);
    await settle();
    const text = await bodyText();
    const broken = /เกิดข้อผิดพลาด|Something went wrong|Application error/i.test(text);
    const onLogin = new URL(page.url()).pathname.startsWith("/login");
    log(!broken && !onLogin && errors.length === before && text.length > 40, `เมนู ${label} (${path})`, broken ? "หน้า error" : onLogin ? "เด้งไปหน้า login" : errors.slice(before).join("; "));
    await shot(`${String(i++).padStart(2, "0")}-${path.replace(/\//g, "_") || "home"}`);
  }

  // หน้างานซ่อมหนึ่งใบ + ใบพิมพ์
  await page.goto(`${base}/board`);
  await settle();
  const jobHref = await page.locator('a[href^="/jobs/"]').first().getAttribute("href").catch(() => null);
  log(Boolean(jobHref), "งานซ่อมมีลิงก์ไปหน้าใบงาน", jobHref ?? "ไม่พบ");
  if (jobHref) {
    const jobId = jobHref.split("/")[2];
    for (const [path, label] of [[jobHref, "หน้าใบงาน /jobs/$jobId"], [`/print/intake/${jobId}`, "ใบรับรถ (พิมพ์)"], [`/print/invoice/${jobId}`, "ใบแจ้งหนี้ (พิมพ์)"]]) {
      const before = errors.length;
      await page.goto(`${base}${path}`);
      await settle();
      const text = await bodyText();
      log(!/เกิดข้อผิดพลาด|ไม่พบใบงาน/.test(text) && errors.length === before && text.length > 40, label, errors.slice(before).join("; "));
      await shot(`job-${label.split(" ")[0]}`);
    }
    await page.goto(`${base}${jobHref}`);
    await settle();
    const text = await bodyText();
    log(/ใบเสนอราคา/.test(text) && /ใบ ?Job|ใบงาน/.test(text), "หน้าใบงานมีปุ่ม/ส่วน ใบเสนอราคา และ ใบ Job");
  }

  if (process.env.E2E_WRITE === "1") {
    await page.goto(`${base}/settings`);
    await settle();
    const lineField = () =>
      page.locator("xpath=//div[contains(@class,'gap-1.5')][./*[normalize-space(.)='LINE อู่']]//input").first();
    const field = lineField();
    const old = await field.inputValue();
    const mark = `e2e-${Date.now().toString(36)}`;
    await field.fill(mark);
    const saved = page
      .waitForResponse((r) => r.request().method() === "POST" && r.url().includes("_serverFn") && (r.request().postData() || "").includes(mark), { timeout: 30_000 })
      .then(async (r) => {
        const body = await r.text().catch(() => "");
        return /"error",\{|"t":10[^]*"message"/.test(body) && body.includes("Error") ? `${r.status()} ${body.slice(0, 300)}` : r.status();
      })
      .catch(() => 0);
    await page.getByTestId("print-docs-save").click();
    const st = await saved;
    log(st === 200, "ส่งคำสั่งบันทึกตั้งค่าไปเซิร์ฟเวอร์", st === 200 ? "" : `ผล ${st}`);
    await page.waitForTimeout(1500);
    // หน้าตั้งค่าอ่านค่าเริ่มต้นครั้งเดียวตอนเปิดหน้า (เหมือนเว็บจริง) — รอโหลดจากเซิร์ฟเวอร์ก่อน แล้วเปิดหน้าใหม่
    await page.reload();
    await settle();
    await page.waitForTimeout(3000);
    await page.goto(`${base}/settings`);
    await settle();
    await page.waitForTimeout(1500);
    const after = await lineField().inputValue();
    log(after === mark, "แก้ตั้งค่า (LINE อู่) แล้วบันทึกลงฐานข้อมูล อ่านกลับได้หลังรีโหลด", after === mark ? "" : `ก่อน=${old} หลัง=${after}`);
    await lineField().fill(old);
    await page.getByTestId("print-docs-save").click();
    await page.waitForTimeout(6000);
    console.log(`E2E_MARK=${mark}`);
  }
} catch (err) {
  log(false, "สคริปต์หยุดกลางทาง", String(err?.message ?? err).slice(0, 300));
} finally {
  await browser.close();
}
const fail = results.filter((r) => !r.ok).length;
console.log(`สรุป E2E: ผ่าน ${results.length - fail} ไม่ผ่าน ${fail}`);
process.exit(fail ? 1 : 0);
