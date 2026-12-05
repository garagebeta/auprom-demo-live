#!/usr/bin/env node
// ส่งไฟล์สื่อ (<id>.txt ที่เนื้อหาเป็น data URL) เข้าเว็บสาธิตโหมดฐานข้อมูลผ่าน /api/demo/media-import (เจ้าของอู่เท่านั้น)
// เซิร์ฟเวอร์ตรวจ id = sha256(เนื้อหา) 20 ตัวแรก ทุกไฟล์ก่อนเขียน
// ใช้: E2E_EMAIL=<อีเมล> E2E_PASSWORD_FILE=<ไฟล์ 600> GARAGE_ID=<uuid> MEDIA_DIR=<โฟลเดอร์ media> node scripts/mt-push-media.mjs <url>
// ไม่พิมพ์รหัสผ่าน/คุกกี้
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const base = (process.argv[2] || "http://localhost:4123").replace(/\/$/, "");
const email = process.env.E2E_EMAIL;
const password = readFileSync(process.env.E2E_PASSWORD_FILE, "utf8").trim();
const garageId = process.env.GARAGE_ID;
const dir = process.env.MEDIA_DIR;
const batchSize = Number(process.env.BATCH || 20);

const login = await fetch(`${base}/api/auth/sign-in/email`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: base },
  body: JSON.stringify({ email, password }),
});
if (!login.ok) throw new Error(`ล็อกอินไม่สำเร็จ HTTP ${login.status}`);
const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
const files = readdirSync(dir).filter((f) => /^[0-9a-f]{20}\.txt$/.test(f)).sort();
let saved = 0;
const rejected = [];
for (let i = 0; i < files.length; i += batchSize) {
  const items = files.slice(i, i + batchSize).map((f) => ({ id: f.slice(0, -4), body: readFileSync(join(dir, f), "utf8") }));
  for (let attempt = 1; ; attempt += 1) {
    const r = await fetch(`${base}/api/demo/media-import`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, "x-garage-id": garageId, origin: base },
      body: JSON.stringify({ items }),
    });
    const out = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    if (r.ok) {
      saved += out.saved;
      rejected.push(...out.rejected);
      break;
    }
    if (attempt >= 4 || r.status < 500) throw new Error(`ชุดที่ ${i / batchSize + 1}: ${out.error}`);
    await new Promise((res) => setTimeout(res, 2000 * attempt));
  }
  if ((i / batchSize) % 10 === 0) console.log(`ส่งแล้ว ${Math.min(i + batchSize, files.length)}/${files.length}`);
}
console.log(JSON.stringify({ files: files.length, saved, rejected: rejected.length, rejectedSample: rejected.slice(0, 5) }));
process.exit(rejected.length ? 1 : 0);
