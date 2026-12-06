/** จำนวนรูปสูงสุดต่อใบงาน — ฝั่งเซิร์ฟเวอร์ (โหมดหลายอู่อ่านจากฐานข้อมูล ; โหมดอื่นใช้ค่าเริ่มต้น) */
import { DEFAULT_PHOTO_LIMITS, normalizeLimits, type PhotoLimits } from "@/lib/photo-limits";
import type { ShopOwner } from "@/lib/garage-cloud.server";

const CACHE_MS = 15_000;
const cache = new Map<string, { at: number; value: PhotoLimits & { canEdit: boolean } }>();

export function clearPhotoLimitsCache(garageId?: string) {
  if (garageId) cache.delete(garageId);
  else cache.clear();
}

export async function loadPhotoLimitsFor(owner: ShopOwner): Promise<PhotoLimits & { canEdit: boolean }> {
  const { mtEnabled, mtPhotoLimits } = await import("@/lib/mt/mt-db.server");
  if (!mtEnabled() || !owner.garageId) return { ...DEFAULT_PHOTO_LIMITS, canEdit: false };
  const hit = cache.get(owner.garageId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const row = await mtPhotoLimits({ userId: owner.userId, email: owner.email }, owner.garageId);
  const value = { ...normalizeLimits(row), canEdit: row.canEdit };
  cache.set(owner.garageId, { at: Date.now(), value });
  return value;
}

export async function savePhotoLimitsFor(owner: ShopOwner, doc: number, damage: number): Promise<PhotoLimits & { canEdit: boolean }> {
  const { mtEnabled, mtSetPhotoLimits } = await import("@/lib/mt/mt-db.server");
  if (!mtEnabled() || !owner.garageId) throw new Error("ตั้งจำนวนรูปได้เฉพาะโหมดหลายอู่");
  const row = await mtSetPhotoLimits({ userId: owner.userId, email: owner.email }, owner.garageId, doc, damage);
  clearPhotoLimitsCache(owner.garageId);
  return { ...normalizeLimits(row), canEdit: true };
}
