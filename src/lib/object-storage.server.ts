/**
 * DEMO object storage (auprom-demo-live): same function names the live app uses for its file storage, backed by the
 * app's own database (embedded PGlite, or DATABASE_URL Postgres). There is deliberately NO external storage client —
 * the demo has no path to the live data. Server-only.
 */
import { getSql } from "@/lib/db";
import { createObjectStorage, type QueryFn } from "@/lib/object-storage-core";

export const GARAGE_BUCKET = "demo-garage";

const store = createObjectStorage(async () => {
  if (typeof window !== "undefined") throw new Error("object-storage is server-only");
  const sql = await getSql();
  return ((text: string, params?: unknown[]) => sql.query(text, params)) as QueryFn;
});

export const {
  ensureGarageBucket,
  storageDownload,
  storageStamp,
  storageUpload,
  storageCreate,
  storageRemove,
  storageListMeta,
  storageList,
} = store;

/** Server-side signing key for short-lived links (from env, never a built-in value). */
export function signingSecret(): string {
  const value = process.env.DEMO_SIGNING_SECRET?.trim() || process.env.BETTER_AUTH_SECRET?.trim();
  if (!value) throw new Error("ยังไม่ได้ตั้งค่า DEMO_SIGNING_SECRET");
  return value;
}
