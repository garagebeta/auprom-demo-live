import { useSyncExternalStore } from "react";

let depth = 0;
const listeners = new Set<() => void>();
let onIdle: (() => void) | null = null;

function emit() {
  listeners.forEach((fn) => fn());
}

export function onPhotoUploadIdle(fn: () => void) {
  onIdle = fn;
}

export function beginPhotoUpload() {
  depth += 1;
  emit();
}

export function endPhotoUpload() {
  depth = Math.max(0, depth - 1);
  emit();
  if (depth === 0) onIdle?.();
}

export function photoUploadBusy() {
  return depth > 0;
}

export function usePhotoUploadBusy() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    photoUploadBusy,
    () => false,
  );
}

/** ทำงานพร้อมกันไม่เกิน limit งาน คงลำดับผลลัพธ์ */
export async function mapPool<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const size = Math.max(1, Math.min(limit, items.length));
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const index = next;
        next += 1;
        out[index] = await fn(items[index], index);
      }
    }),
  );
  return out;
}
