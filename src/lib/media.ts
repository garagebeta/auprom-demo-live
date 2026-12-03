import { driveIdOf, isDriveRef, loadDriveFilesFn, loadDriveThumbsFn } from "@/lib/drive";
import { isLocalRef, loadLocalPhoto } from "@/lib/local-photos";

const cache = new Map<string, string>();
const waiters = new Map<string, Array<(value: string) => void>>();
const pending = new Set<string>();
let timer: number | undefined;

export function rememberPhotoPreview(ref: string, dataUrl: string) {
  if (!dataUrl.startsWith("data:image/")) return;
  if (ref.startsWith("media:")) cache.set(mediaIdOf(ref), dataUrl);
  else if (ref.startsWith("drive:") || ref.startsWith("local:")) cache.set(ref, dataUrl);
}

export function forgetPhotoPreview(ref: string) {
  cache.delete(ref);
  if (ref.startsWith("media:")) cache.delete(ref.slice(6));
}

export function isMediaRef(value: string): boolean {
  return value.startsWith("media:");
}

export function mediaIdOf(value: string): string {
  return value.startsWith("media:") ? value.slice(6) : value;
}

async function flush() {
  timer = undefined;
  const ids = [...pending];
  pending.clear();
  const queued = new Map<string, Array<(value: string) => void>>();
  for (const id of ids) {
    queued.set(id, waiters.get(id) ?? []);
    waiters.delete(id);
  }
  if (ids.length === 0) return;
  for (let i = 0; i < ids.length; i += 3) {
    const chunk = ids.slice(i, i + 3);
    let found: Record<string, string> = {};
    try {
      const { loadMediaFn } = await import("@/lib/garage");
      found = await loadMediaFn({ data: { ids: chunk } });
    } catch {
      found = {};
      for (const id of chunk) {
        try {
          const { loadMediaFn } = await import("@/lib/garage");
          const one = await loadMediaFn({ data: { ids: [id] } });
          if (one[id]) found[id] = one[id];
        } catch {
          /* รูปนี้ไม่ขึ้น รูปอื่นในชุดยังโหลดต่อ */
        }
      }
    }
    for (const id of chunk) {
      let value = found[id] || "";
      if (!value.startsWith("data:image/")) {
        try {
          const { loadMediaFn } = await import("@/lib/garage");
          const one = await loadMediaFn({ data: { ids: [id] } });
          value = one[id] || "";
        } catch {
          value = "";
        }
      }
      if (value.startsWith("data:image/")) cache.set(id, value);
      else value = "";
      for (const resolve of queued.get(id) ?? []) resolve(value);
    }
  }
}

const drivePending = new Set<string>();
let driveTimer: number | undefined;

async function flushDrive() {
  driveTimer = undefined;
  const ids = [...drivePending];
  drivePending.clear();
  const queued = new Map<string, Array<(value: string) => void>>();
  for (const id of ids) {
    const key = `drive:${id}`;
    queued.set(key, waiters.get(key) ?? []);
    waiters.delete(key);
  }
  if (ids.length === 0) return;
  const found: Record<string, string> = {};
  for (let i = 0; i < ids.length; i += 12) {
    const chunk = ids.slice(i, i + 12);
    try {
      const part = await loadDriveThumbsFn({ data: { ids: chunk } });
      Object.assign(found, part);
    } catch {
      for (const id of chunk) {
        try {
          const part = await loadDriveThumbsFn({ data: { ids: [id] } });
          if (part[id]) found[id] = part[id];
        } catch {
          /* รูปนี้ไม่ขึ้น รูปอื่นในชุดยังโหลดต่อ */
        }
      }
    }
  }
  for (const id of ids) {
    const key = `drive:${id}`;
    const value = found[id] || "";
    if (value) cache.set(key, value);
    for (const resolve of queued.get(key) ?? []) resolve(value);
  }
}

export async function resolveFullPhoto(src: string): Promise<string> {
  if (!src || src.startsWith("data:")) return src;
  if (isDriveRef(src)) {
    const found = await loadDriveFilesFn({ data: { ids: [driveIdOf(src)] } });
    return found[driveIdOf(src)] || src;
  }
  if (!isMediaRef(src)) return src;
  const id = mediaIdOf(src);
  const hit = cache.get(id);
  if (hit?.startsWith("data:")) return hit;
  const { loadMediaFn } = await import("@/lib/garage");
  const found = await loadMediaFn({ data: { ids: [id] } });
  return found[id] || src;
}

export function resolveMedia(src: string): Promise<string> {
  if (!src) return Promise.resolve(src);
  if (isLocalRef(src)) {
    const hit = cache.get(src);
    if (hit) return Promise.resolve(hit);
    return loadLocalPhoto(src)
      .then((value) => {
        if (value) cache.set(src, value);
        return value;
      })
      .catch(() => "");
  }
  if (isDriveRef(src)) {
    const hit = cache.get(src);
    if (hit) return Promise.resolve(hit);
    const id = driveIdOf(src);
    return new Promise((resolve) => {
      const list = waiters.get(src) ?? [];
      list.push(resolve);
      waiters.set(src, list);
      drivePending.add(id);
      if (driveTimer === undefined) driveTimer = window.setTimeout(() => void flushDrive(), 40);
    });
  }
  if (!isMediaRef(src)) return Promise.resolve(src);
  const id = mediaIdOf(src);
  const hit = cache.get(id);
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve) => {
    const list = waiters.get(id) ?? [];
    list.push(resolve);
    waiters.set(id, list);
    pending.add(id);
    if (timer === undefined) timer = window.setTimeout(() => void flush(), 40);
  });
}
