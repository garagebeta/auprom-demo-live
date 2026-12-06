/**
 * จำนวนรูปสูงสุดต่อ "ใบงาน" (ไม่ใช่ต่อทะเบียน) — ตั้งค่าได้รายอู่ (เฉพาะเจ้าของอู่ / คอนโซลผู้ดูแลระบบ)
 *   รูปเอกสาร  = รูปในอัลบั้มเอกสารของใบงาน (job.docs ที่เป็นรูป) + รูปเอกสารอะไหล่ (partsAlbum)
 *   รูปความเสียหาย = รูปก่อนซ่อม (album + damages[].photos) + รูปหลังซ่อม (afterAlbum)
 * กติกาสำคัญ: จำกัดเฉพาะ "การเพิ่ม" — ใบงานที่มีรูปเกินอยู่แล้วเก็บไว้ครบทุกรูป ไม่ลบ ไม่ซ่อน แค่เพิ่มไม่ได้
 */
export const DEFAULT_DOC_PHOTO_LIMIT = 20;
export const DEFAULT_DAMAGE_PHOTO_LIMIT = 40;
export const MAX_CONFIGURABLE_PHOTO_LIMIT = 500;

export type PhotoLimits = { doc: number; damage: number };
export const DEFAULT_PHOTO_LIMITS: PhotoLimits = { doc: DEFAULT_DOC_PHOTO_LIMIT, damage: DEFAULT_DAMAGE_PHOTO_LIMIT };

export type PhotoGroup = "doc" | "damage";
export const PHOTO_GROUP_LABEL: Record<PhotoGroup, string> = { doc: "รูปเอกสาร", damage: "รูปความเสียหาย" };

export type JobPhotoShape = {
  album?: readonly string[] | null;
  afterAlbum?: readonly string[] | null;
  partsAlbum?: readonly string[] | null;
  damages?: ReadonlyArray<{ photos?: readonly string[] | null }> | null;
  docs?: ReadonlyArray<{ mime?: string | null; dataUrl?: string | null }> | null;
};

function uniqueRefs(lists: Array<readonly string[] | null | undefined>): number {
  const seen = new Set<string>();
  for (const list of lists) for (const ref of list ?? []) if (ref) seen.add(ref);
  return seen.size;
}

function imageDocCount(job: JobPhotoShape): number {
  return (job.docs ?? []).filter((d) => (d?.mime || "").startsWith("image/") || (d?.dataUrl || "").startsWith("data:image/")).length;
}

export function damagePhotoCount(job: JobPhotoShape): number {
  return uniqueRefs([job.album, job.afterAlbum, ...(job.damages ?? []).map((d) => d?.photos)]);
}

export function docPhotoCount(job: JobPhotoShape): number {
  return imageDocCount(job) + uniqueRefs([job.partsAlbum]);
}

export function photoCount(job: JobPhotoShape, group: PhotoGroup): number {
  return group === "doc" ? docPhotoCount(job) : damagePhotoCount(job);
}

export function normalizeLimit(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(n) || n < 1 || n > MAX_CONFIGURABLE_PHOTO_LIMIT) return fallback;
  return n;
}

export function normalizeLimits(value: Partial<Record<keyof PhotoLimits, unknown>> | null | undefined): PhotoLimits {
  return { doc: normalizeLimit(value?.doc, DEFAULT_DOC_PHOTO_LIMIT), damage: normalizeLimit(value?.damage, DEFAULT_DAMAGE_PHOTO_LIMIT) };
}

export type LimitState = { used: number; limit: number; left: number; level: "ok" | "warn" | "full" | "over" };

/** เหลือ ≤ 5 = เตือน ; เต็ม = ห้ามเพิ่ม ; เกินอยู่แล้ว (ใบงานเก่า) = over (ยังเห็น/ใช้รูปเดิมครบ แต่เพิ่มไม่ได้) */
export function limitState(used: number, limit: number): LimitState {
  const left = Math.max(0, limit - used);
  const level = used > limit ? "over" : used === limit ? "full" : limit - used <= 5 ? "warn" : "ok";
  return { used, limit, left, level };
}

export function limitMessage(group: PhotoGroup, state: LimitState): string {
  const label = PHOTO_GROUP_LABEL[group];
  if (state.level === "full" || state.level === "over") return `${label}ครบจำนวนแล้ว (${state.used}/${state.limit} รูปต่อใบงาน) — เพิ่มรูปไม่ได้ รูปเดิมยังอยู่ครบ`;
  if (state.level === "warn") return `${label}เหลืออีก ${state.left} รูป (${state.used}/${state.limit} รูปต่อใบงาน)`;
  return "";
}

/** รูปที่ยังเพิ่มได้อีกกี่รูป (0 = เพิ่มไม่ได้) */
export function roomFor(used: number, limit: number): number {
  return Math.max(0, limit - used);
}

export class PhotoLimitError extends Error {
  group: PhotoGroup;
  limit: number;
  used: number;
  constructor(group: PhotoGroup, used: number, limit: number) {
    super(`${PHOTO_GROUP_LABEL[group]}ครบจำนวนแล้ว (${used}/${limit} รูปต่อใบงาน) — บันทึกรูปเพิ่มไม่ได้`);
    this.name = "PhotoLimitError";
    this.group = group;
    this.used = used;
    this.limit = limit;
  }
}

/**
 * ฝั่งเซิร์ฟเวอร์: ตรวจตอนบันทึกใบงาน — ถ้าจำนวนรูปกลุ่มใด "เพิ่มขึ้น" และเกินเพดาน → ปฏิเสธ
 * ใบงานเดิมที่เกินเพดานอยู่แล้วบันทึกต่อได้ตราบที่ไม่เพิ่มรูป (ไม่ลบรูปใดเลย) ; ใบงานใหม่ถูกตรวจกับ 0
 */
export function checkPhotoLimits(prev: JobPhotoShape | null | undefined, next: JobPhotoShape, limits: PhotoLimits): PhotoLimitError | null {
  for (const group of ["damage", "doc"] as const) {
    const before = prev ? photoCount(prev, group) : 0;
    const after = photoCount(next, group);
    if (after > before && after > limits[group]) return new PhotoLimitError(group, after, limits[group]);
  }
  return null;
}
