/**
 * รหัสปลดล็อกเมนู Developer / ช่อง "รหัสผู้สร้าง"
 * - ถ้าตั้ง DEV_PASSWORD ไว้ ใช้ค่านั้นเท่านั้น (พฤติกรรมเดิม, เปรียบเทียบแบบ timing-safe)
 * - ในโหมดฐานข้อมูลหรือเว็บทดลองที่ล็อก ถ้าไม่ได้ตั้ง DEV_PASSWORD ให้เทียบกับรหัสล็อกอิน
 *   Better Auth ของผู้ใช้ที่ล็อกอินอยู่ — เฉพาะผู้ดูแลแพลตฟอร์มหรือเจ้าของอู่ที่ใช้งานอยู่
 * ไม่บันทึกและไม่พิมพ์รหัสที่กรอก
 */
import { timingSafeEqual } from "node:crypto";
import { verifyPassword } from "better-auth/crypto";

export function devUnlockUsesLoginPassword(env: Record<string, string | undefined>): boolean {
  if (env.DEV_PASSWORD?.trim()) return false;
  return env.DEMO_LOCKED?.trim() === "1" || Boolean(env.MT_SCHEMA?.trim());
}

export function mayUnlockWithLoginPassword(opts: { isPlatformAdmin: boolean; isActiveGarageOwner: boolean }): boolean {
  return Boolean(opts.isPlatformAdmin || opts.isActiveGarageOwner);
}

/** เปรียบเทียบรหัสที่กรอกกับ DEV_PASSWORD ที่ตั้งไว้ — ความยาวไม่เท่ากันต้องไม่ผ่าน และไม่ใช้ == */
export function envDevPasswordOk(configured: string, entered: string): boolean {
  if (!configured) return false;
  const a = Buffer.from(entered);
  const b = Buffer.from(configured);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export type DevUnlockDecision = "env-ok" | "login-eligible" | "reject";

export function devUnlockDecision(input: {
  devPassword: string;
  entered: string;
  usesLoginFallback: boolean;
  isPlatformAdmin: boolean;
  isActiveGarageOwner: boolean;
}): DevUnlockDecision {
  if (input.devPassword) return envDevPasswordOk(input.devPassword, input.entered) ? "env-ok" : "reject";
  if (!input.usesLoginFallback) return "reject";
  if (!mayUnlockWithLoginPassword(input)) return "reject";
  return "login-eligible";
}

/** เทียบรหัสที่กรอกกับ hash ของ credential Better Auth — ไม่โยนและไม่บันทึกรหัส */
export async function credentialPasswordMatches(hash: string | null | undefined, password: string): Promise<boolean> {
  if (!hash || !password) return false;
  try {
    return await verifyPassword({ hash, password });
  } catch {
    return false;
  }
}
