import { useEffect, useState } from "react";
import { getPhotoLimitsFn, setPhotoLimitsFn } from "@/lib/garage";
import { DEFAULT_PHOTO_LIMITS, normalizeLimits, type PhotoLimits } from "@/lib/photo-limits";

export type PhotoLimitsInfo = PhotoLimits & { canEdit: boolean };

let current: PhotoLimitsInfo = { ...DEFAULT_PHOTO_LIMITS, canEdit: false };
let loaded: Promise<void> | null = null;
const listeners = new Set<() => void>();

function publish(next: PhotoLimitsInfo) {
  current = next;
  for (const fn of listeners) fn();
}

/** โหลดจำนวนรูปสูงสุดของอู่ที่ใช้อยู่ครั้งเดียวต่อการเปิดแอป (ล้มเหลว = ใช้ค่าเริ่มต้น 20/40 ; เซิร์ฟเวอร์บังคับซ้ำอยู่แล้ว) */
export function refreshPhotoLimits(): Promise<void> {
  loaded = getPhotoLimitsFn()
    .then((row) => publish({ ...normalizeLimits(row), canEdit: row.canEdit === true }))
    .catch(() => undefined);
  return loaded;
}

export function usePhotoLimits(): PhotoLimitsInfo {
  const [, tick] = useState(0);
  useEffect(() => {
    const fn = () => tick((n) => n + 1);
    listeners.add(fn);
    if (!loaded) void refreshPhotoLimits();
    return () => {
      listeners.delete(fn);
    };
  }, []);
  return current;
}

export async function savePhotoLimits(doc: number, damage: number): Promise<PhotoLimitsInfo> {
  const row = await setPhotoLimitsFn({ data: { doc, damage } });
  publish({ ...normalizeLimits(row), canEdit: true });
  return current;
}

/** ใช้ตอนสลับอู่ */
export function resetPhotoLimits() {
  loaded = null;
}
