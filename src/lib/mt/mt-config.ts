/**
 * โหมด "แอปใช้ฐานข้อมูลหลายอู่โดยตรง" (แทนไฟล์ garage.json) — เปิดเมื่อตั้ง MT_SCHEMA
 * ไฟล์นี้ไม่มี I/O (ทดสอบได้ด้วย node --test)
 */
import { createHash } from "node:crypto";

const SCHEMA_RE = /^auprom_mt_[a-z0-9_]{1,40}$/;
const ROLE_RE = /^[a-z_][a-z0-9_]{0,62}$/;
/** schema ที่ห้ามแอปชี้ไปเด็ดขาด (ของจริง/ของคนอื่น) */
const FORBIDDEN = new Set(["auprom_mt", "public", "auprom", "auprom_dev", "auth", "storage"]);

export type MtConfig = { schema: string; role: string };

export function mtConfigFrom(env: Record<string, string | undefined>): MtConfig | null {
  const schema = env.MT_SCHEMA?.trim();
  if (!schema) return null;
  if (!SCHEMA_RE.test(schema) || FORBIDDEN.has(schema)) throw new Error(`MT_SCHEMA ไม่อนุญาต: ${schema}`);
  const role = env.MT_RLS_ROLE?.trim() || "auprom_demo_rls";
  // ต้องเป็น role เฉพาะของแอปนี้ (auprom_…) เท่านั้น — ไม่ใช่ role ระบบ/ผู้ดูแลของฐานข้อมูล
  if (!ROLE_RE.test(role) || !/^auprom_[a-z0-9_]+$/.test(role)) {
    throw new Error(`MT_RLS_ROLE ไม่อนุญาต: ${role}`);
  }
  return { schema, role };
}

/**
 * id ผู้ใช้ของ better-auth (ข้อความ) → uuid คงที่ สำหรับ request.jwt.claims.sub (ฐานข้อมูลต้องการ uuid)
 * ผูกกับ app_users.auth_user_id ครั้งแรกที่ล็อกอิน (ensure_app_user) — อีเมลต้องตรงกับที่ better-auth ยืนยันแล้ว
 */
export function authSubFor(userId: string): string {
  if (!userId) throw new Error("ไม่มีผู้ใช้");
  const h = createHash("sha256").update(`auprom-mt-sub:${userId}`).digest("hex");
  const v = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${v}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** claims ที่ส่งให้ฐานข้อมูล (current_user_id() อ่าน sub) */
export function claimsFor(userId: string, email: string | null): string {
  return JSON.stringify({ sub: authSubFor(userId), email: email ?? "", role: "app" });
}

/** ชื่อ schema/role ผ่านการตรวจแล้วเท่านั้นจึงใส่ลง SQL ได้ */
export function q(ident: string): string {
  if (!ROLE_RE.test(ident)) throw new Error("identifier ไม่ถูกต้อง");
  return `"${ident}"`;
}
