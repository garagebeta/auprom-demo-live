/**
 * โหมดฐานข้อมูล: ตัดสินว่าการบันทึกครั้งนี้ "แก้เฉพาะใบงาน" หรือไม่
 * ถ้าใช่ → ส่งทีละใบผ่าน app_save_job (ไม่ลบ/ไม่ทับใบที่ผู้ใช้มองไม่เห็น ทุกบทบาทยกเว้น viewer ใช้ได้)
 * ถ้าไม่ใช่ (แก้ตั้งค่าอู่ ลูกค้า บัญชีดำ หรือมีใบงานถูกลบ) → ใช้ app_save_garage แบบเดิม (เฉพาะบทบาทที่บันทึกทั้งอู่ได้)
 */
export type JobLike = { id: string } & Record<string, unknown>;
export type BlobLike = {
  shop: unknown;
  customers: readonly unknown[];
  blacklist?: readonly unknown[];
  jobs: readonly JobLike[];
};

/** JSON ที่เรียง key คงที่ (ใช้เทียบค่าข้อมูล ไม่สนลำดับ key) */
export function stableJson(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map((v) => (v === undefined ? "null" : stableJson(v))).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`).join(",")}}`;
}

/**
 * คืนรายการใบงานที่ต้องบันทึก (ใหม่หรือเปลี่ยน) เมื่อการเปลี่ยนแปลงมีแต่ใบงาน ; คืน null เมื่อต้องบันทึกทั้งอู่
 * `existingShop` / `nextShop` ต้องผ่านการจัดรูปเดียวกันก่อน (เช่น emptyShop) จึงเทียบได้ตรง
 */
export function planJobOnlySave(
  existing: BlobLike | null | undefined,
  next: BlobLike,
  existingShop: unknown,
  nextShop: unknown,
): JobLike[] | null {
  if (!existing) return null;
  if (stableJson(existingShop) !== stableJson(nextShop)) return null;
  if (stableJson(existing.customers) !== stableJson(next.customers)) return null;
  if (stableJson(existing.blacklist ?? []) !== stableJson(next.blacklist ?? [])) return null;
  const nextIds = new Set(next.jobs.map((j) => j.id));
  if (existing.jobs.some((j) => !nextIds.has(j.id))) return null; // มีใบงานถูกลบ
  if (nextIds.size !== next.jobs.length) return null; // id ซ้ำ
  const before = new Map(existing.jobs.map((j) => [j.id, stableJson(j)]));
  return next.jobs.filter((j) => before.get(j.id) !== stableJson(j));
}
