import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { getRequest } from "@tanstack/react-start/server";
import { storageDownload, storageUpload } from "@/lib/object-storage.server";
import { demoLockFrom, emailAllowed } from "@/lib/demo-lock";

const LOCKED_MESSAGE = "เว็บนี้ปิดรับสมัครสมาชิก เข้าได้เฉพาะบัญชีที่ได้รับอนุญาต";

/** DEMO: the developer (creator) address comes from the environment; synthetic default. */
export const DEVELOPER_EMAIL = (process.env.DEMO_DEVELOPER_EMAIL?.trim() || "creator@test.invalid").toLowerCase();

const GATE_PATH = "auth/signup-gate.json";
const OTP_MS = 10 * 60 * 1000;
const GRANT_MS = 30 * 60 * 1000;
const MAX_TRIES = 5;

type OtpRow = {
  email: string;
  name: string;
  code: string;
  hash: string;
  exp: number;
  tries: number;
  sent: boolean;
  ip: string;
};

type Grant = { email: string; exp: number };

type GateFile = { otps: OtpRow[]; grants: Grant[] };

function clientIp(): string {
  const request = getRequest();
  const header =
    request?.headers.get("cf-connecting-ip") ||
    request?.headers.get("x-real-ip") ||
    request?.headers.get("x-forwarded-for") ||
    "";
  return header.split(",")[0]?.trim().slice(0, 64) || "ไม่ทราบ";
}

function cleanEmail(value: string): string {
  return value.trim().toLowerCase();
}

function hashCode(email: string, code: string): string {
  return createHash("sha256").update(`${email}:${code}`).digest("hex");
}

function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

async function readGate(): Promise<GateFile> {
  const raw = await storageDownload(GATE_PATH);
  if (!raw) return { otps: [], grants: [] };
  try {
    const parsed = JSON.parse(raw) as GateFile;
    return {
      otps: Array.isArray(parsed.otps) ? parsed.otps : [],
      grants: Array.isArray(parsed.grants) ? parsed.grants : [],
    };
  } catch {
    return { otps: [], grants: [] };
  }
}

async function writeGate(file: GateFile): Promise<void> {
  const now = Date.now();
  const next: GateFile = {
    otps: file.otps.filter((row) => row.exp > now).slice(0, 20),
    grants: file.grants.filter((row) => row.exp > now).slice(0, 40),
  };
  await storageUpload(GATE_PATH, JSON.stringify(next));
}

// DEMO: never e-mails anyone (the live app posts the code to an outside form-mail service). The code is kept for the
// developer page as in the live app, and — only for synthetic *.invalid addresses with DEMO_TEST_CODES=1 — returned
// to the screen so a test sign-up can be completed.
async function mailDeveloper(_email: string, _name: string, _code: string): Promise<boolean> {
  return false;
}

function demoTestCode(email: string, code: string): string | undefined {
  return process.env.DEMO_TEST_CODES === "1" && email.endsWith(".invalid") ? code : undefined;
}

export async function requestSignupOtp(emailRaw: string, nameRaw: string) {
  if (demoLockFrom(process.env).locked) throw new Error(LOCKED_MESSAGE);
  const email = cleanEmail(emailRaw);
  if (!email.includes("@") || email.length > 120) throw new Error("อีเมลไม่ถูกต้อง");
  const name = nameRaw.replace(/\s+/g, " ").trim().slice(0, 80);
  const gate = await readGate();
  const now = Date.now();
  const ip = clientIp();
  const recent = gate.otps.filter((row) => row.email === email && row.exp - OTP_MS > now - 60_000);
  if (recent.length > 0) throw new Error("เพิ่งส่งรหัสไปแล้ว รอสักครู่แล้วขอใหม่");
  const burst = gate.otps.filter((row) => row.ip === ip && row.exp - OTP_MS > now - 15 * 60 * 1000);
  if (burst.length >= 5) throw new Error("ขอรหัสบ่อยเกินไป ลองใหม่ภายหลัง");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const sent = await mailDeveloper(email, name, code);
  const row: OtpRow = {
    email,
    name,
    code,
    hash: hashCode(email, code),
    exp: now + OTP_MS,
    tries: 0,
    sent,
    ip,
  };
  await writeGate({ ...gate, otps: [row, ...gate.otps.filter((item) => item.email !== email)] });
  return { ok: true as const, sent, testCode: demoTestCode(email, code) };
}

export async function verifySignupOtp(emailRaw: string, codeRaw: string) {
  const email = cleanEmail(emailRaw);
  const code = codeRaw.replace(/\D/g, "").slice(0, 6);
  if (code.length !== 6) throw new Error("กรอกรหัส 6 หลัก");
  const gate = await readGate();
  const row = gate.otps.find((item) => item.email === email);
  if (!row || row.exp < Date.now()) throw new Error("รหัสหมดอายุ ขอใหม่");
  if (row.tries >= MAX_TRIES) throw new Error("กรอกผิดหลายครั้ง ขอรหัสใหม่");
  if (!sameHash(row.hash, hashCode(email, code))) {
    row.tries += 1;
    await writeGate(gate);
    throw new Error("รหัสไม่ตรง");
  }
  const grant: Grant = { email, exp: Date.now() + GRANT_MS };
  await writeGate({
    otps: gate.otps.filter((item) => item.email !== email),
    grants: [grant, ...gate.grants.filter((item) => item.email !== email)],
  });
  return { ok: true as const };
}

export async function assertSignupAllowed(emailRaw: string | null | undefined) {
  const email = cleanEmail(emailRaw || "");
  // เว็บล็อก: ไม่มีการสมัครผ่านหน้าเว็บเลย (บัญชีที่อนุญาตถูกสร้างตอนเริ่มเซิร์ฟเวอร์จาก ENV)
  if (demoLockFrom(process.env).locked) throw new Error(LOCKED_MESSAGE);
  if (!email.includes("@")) throw new Error("สมัครสมาชิกต้องได้รับอนุญาตจาก Developer ก่อน");
  const gate = await readGate();
  const grant = gate.grants.find((item) => item.email === email && item.exp > Date.now());
  if (!grant) throw new Error("สมัครสมาชิกต้องกรอก OTP ที่ส่งให้ Developer ให้ตรงก่อน");
}

export async function listSignupRequests() {
  const gate = await readGate();
  const now = Date.now();
  return gate.otps
    .filter((row) => row.exp > now)
    .map((row) => ({
      email: row.email,
      name: row.name,
      code: row.code,
      exp: row.exp,
      sent: row.sent,
    }));
}

/** ทุกการเข้าสู่ระบบ (ทุกวิธี) — เว็บล็อกแล้วต้องเป็นอีเมลที่อนุญาตเท่านั้น */
export async function assertSignInAllowed(userId: string) {
  const lock = demoLockFrom(process.env);
  if (!lock.locked) return;
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  const rows = await sql<{ email: string }>`select email from "user" where id = ${userId} limit 1`;
  if (!emailAllowed(lock, rows[0]?.email)) throw new Error("บัญชีนี้ไม่ได้รับอนุญาตให้เข้าเว็บนี้");
}
