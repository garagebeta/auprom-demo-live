/**
 * นำเข้ารูป/สื่อที่คัดลอกจากระบบจริงเข้าเว็บสาธิต (โหมดฐานข้อมูล) — ตรวจความถูกต้องก่อนเขียนทุกไฟล์
 * ระบบจริงตั้งชื่อไฟล์สื่อ = sha256(เนื้อหา data URL) 20 ตัวแรก (ดู mediaId ใน garage-cloud.server.ts)
 * จึงตรวจได้ว่าเนื้อหาไม่เพี้ยน: id ต้องเท่ากับ sha256(body) 20 ตัวแรกเสมอ
 */
import { createHash } from "node:crypto";

export const MEDIA_IMPORT_MAX_ITEMS = 40;
export const MEDIA_IMPORT_MAX_BODY = 1_600_000;

export type MediaImportItem = { id: string; body: string };

export function mediaIdOf(body: string): string {
  return createHash("sha256").update(body).digest("hex").slice(0, 20);
}

/** คืนเหตุผลที่ปฏิเสธ หรือ null เมื่อใช้ได้ */
export function rejectMediaItem(item: unknown): string | null {
  if (!item || typeof item !== "object") return "รูปแบบไม่ถูกต้อง";
  const { id, body } = item as Partial<MediaImportItem>;
  if (typeof id !== "string" || !/^[0-9a-f]{20}$/.test(id)) return "id ไม่ถูกต้อง";
  if (typeof body !== "string" || !body.startsWith("data:image/") || body.length < 80) return "ไม่ใช่รูป (data:image/)";
  if (body.length > MEDIA_IMPORT_MAX_BODY) return "ไฟล์ใหญ่เกิน";
  if (mediaIdOf(body) !== id) return "sha256 ไม่ตรงกับ id (เนื้อหาเพี้ยน)";
  return null;
}
