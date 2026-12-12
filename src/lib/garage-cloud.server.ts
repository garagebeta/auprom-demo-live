import { createHash } from "node:crypto";
import { getRequest } from "@tanstack/react-start/server";
import { getSessionUser } from "@/lib/auth/verify.server";
import { SEED_SHOP } from "@/lib/seed";
import {
  ensureGarageBucket,
  storageCreate,
  storageDownload,
  storageList,
  storageRemove,
  storageStamp,
  storageUpload,
} from "@/lib/object-storage.server";
import {
  assertCan,
  canWriteGarage,
  canSaveJob,
  keepStoredStock,
  parseDirectory,
  redactStock,
  scopeOwnerToGarage,
  stockAccess,
  acctAccess,
  booksAccess,
  storageFolderFor,
  type TenantDirectory,
} from "@/lib/tenant/tenant";
import type { BlacklistEntry, Customer, Job, ShopInfo } from "@/lib/types";
import { loadMtDirectory, mtEnabled, mtExport, mtSave, mtSaveJob, MtConflictError } from "@/lib/mt/mt-db.server";
import { planJobOnlySave } from "@/lib/mt/job-save-plan";
import { emptyShop } from "@/lib/types";

export type GarageBlob = {
  v: 1;
  ownerKey: string;
  shop: ShopInfo;
  customers: Customer[];
  jobs: Job[];
  blacklist: BlacklistEntry[];
  savedAt: string;
};

export type BackupSummary = {
  id: string;
  savedAt: string;
  jobCount: number;
  customerCount: number;
};

export type ShopOwner = {
  ownerKey: string;
  userId: string;
  email: string | null;
  /** ตั้งเมื่อผู้ใช้มีสิทธิ์รายอู่ (multi-tenant): ownerKey จะเป็น garage:<garageId> */
  garageId?: string;
  tenant?: TenantDirectory;
};

const MAX_BACKUPS = 8;
const writeChains = new Map<string, Promise<unknown>>();

function serializeWrite<T>(ownerKey: string, work: () => Promise<T>): Promise<T> {
  const run = (writeChains.get(ownerKey) ?? Promise.resolve())
    .catch(() => undefined)
    .then(work);
  writeChains.set(ownerKey, run);
  return run;
}

const LOCK_MS = 45_000;

function lockPath(ownerKey: string): string {
  return `${shopFolder(ownerKey)}/garage.lock`;
}

async function withShopLock<T>(ownerKey: string, work: () => Promise<T>): Promise<T> {
  const path = lockPath(ownerKey);
  const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let held = false;
  for (let attempt = 0; attempt < 25 && !held; attempt += 1) {
    try {
      await storageCreate(path, token, "text/plain");
      held = true;
    } catch {
      const current = (await storageDownload(path).catch(() => null))?.trim() || "";
      const started = Number(current.split("-")[0]);
      if (!current || (Number.isFinite(started) && Date.now() - started > LOCK_MS)) {
        await storageRemove(path).catch(() => undefined);
        continue;
      }
      await new Promise((resolve) => setTimeout(resolve, 160 + attempt * 40));
    }
  }
  if (!held) throw new Error("มีเครื่องอื่นกำลังบันทึกอยู่ ลองอีกครั้ง");
  try {
    return await work();
  } finally {
    const current = (await storageDownload(path).catch(() => null))?.trim() || "";
    if (current === token) await storageRemove(path).catch(() => undefined);
  }
}

function pathSafe(value: string): string {
  const trimmed = value.trim().toLowerCase();
  const safe = trimmed.replace(/[^a-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return (safe || "shop").slice(0, 120);
}

/** โหมดเดิม: shops/<key> ; อู่หลายอู่ (garage:<id>): garages/<id> — ที่เดียวกับที่สคริปต์ย้ายคัดลอกรูปไปวาง */
export function shopFolder(ownerKey: string): string {
  return storageFolderFor(ownerKey, (key) => `shops/${pathSafe(key)}`);
}

export function garageObjectPath(ownerKey: string): string {
  return `${shopFolder(ownerKey)}/garage.json`;
}

export function garageRevPath(ownerKey: string): string {
  return `${shopFolder(ownerKey)}/garage.rev`;
}

/** รายชื่ออู่/สิทธิ์ของผู้ใช้ (ไฟล์ demo ก่อนย้ายไปตาราง memberships) */
export function tenantDirectoryPath(email: string): string {
  return `tenancy/users/${pathSafe(email)}.json`;
}

/** ไม่มีไฟล์สิทธิ์ = โหมดเดิม (หนึ่งอีเมลหนึ่งอู่) ; มี = ต้องเลือกอู่ที่เป็นสมาชิกเท่านั้น
 *  โหมดฐานข้อมูลหลายอู่ (MT_SCHEMA): สิทธิ์มาจากตาราง memberships เสมอ ไม่มีโหมดเดิม (ไม่มีสิทธิ์ = ว่าง) */
export async function loadTenantDirectory(email: string | null, userId?: string): Promise<TenantDirectory | null> {
  if (mtEnabled()) {
    if (!userId || !email) return { memberships: [], garages: [] };
    return loadMtDirectory({ userId, email });
  }
  if (!email) return null;
  const raw = await storageDownload(tenantDirectoryPath(email)).catch(() => null);
  if (!raw) return null;
  try {
    return parseDirectory(JSON.parse(raw));
  } catch {
    // ไฟล์สิทธิ์เสีย = ไม่ให้สิทธิ์ใดเลย (ไม่ย้อนไปโหมดเดิม)
    return { memberships: [], garages: [] };
  }
}

function requestHeaders(): { get(name: string): string | null } | null {
  try {
    return getRequest().headers;
  } catch {
    return null;
  }
}

/** ใช้อู่ที่ผู้ใช้เลือก (header x-garage-id / cookie) ถ้ามีไฟล์สิทธิ์ — ไม่ใช่สมาชิก = ปฏิเสธ */
export function applyTenant(
  base: ShopOwner,
  dir: TenantDirectory | null,
  headers: { get(name: string): string | null } | null,
): ShopOwner {
  return scopeOwnerToGarage(base, dir, headers);
}

/** บังคับสิทธิ์เขียนฝั่งเซิร์ฟเวอร์ (viewer/ช่าง เขียนไม่ได้; ผู้ตรวจ QC บันทึกรายการ QC ได้) — โหมดเดิมไม่มีผล */
export function assertOwnerCanWrite(owner: ShopOwner): void {
  if (owner.garageId && owner.tenant && !canWriteGarage(owner.tenant, owner.garageId, null)) {
    assertCan(owner.tenant, owner.garageId, null, "write");
  }
}

/** บันทึกใบงานทีละใบ / อัปรูป: ทุกบทบาทยกเว้น viewer — โหมดเดิมไม่มีผล */
export function assertOwnerCanSaveJob(owner: ShopOwner): void {
  if (owner.garageId && owner.tenant && !canSaveJob(owner.tenant, owner.garageId, null)) {
    assertCan(owner.tenant, owner.garageId, null, "job_save");
  }
}

export function aliasObjectPath(userId: string): string {
  return `aliases/${pathSafe(`user:${userId}`)}.txt`;
}

function backupIndexPath(ownerKey: string): string {
  return `${shopFolder(ownerKey)}/backups.json`;
}

function backupObjectPath(ownerKey: string, id: string): string {
  const safeId = pathSafe(id) || "backup";
  return `${shopFolder(ownerKey)}/backups/${safeId}.json`;
}

function mediaObjectPath(ownerKey: string, id: string): string {
  return `${shopFolder(ownerKey)}/media/${pathSafe(id)}.txt`;
}

function mediaId(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 20);
}

export async function writeMedia(owner: ShopOwner, dataUrl: string): Promise<string> {
  assertOwnerCanSaveJob(owner);
  if (!dataUrl.startsWith("data:image/") || dataUrl.length < 80 || dataUrl.length > 8_000_000) {
    throw new Error("รูปไม่พร้อมอัปขึ้นที่เก็บกลาง");
  }
  const id = mediaId(dataUrl);
  await storageUpload(mediaObjectPath(owner.ownerKey, id), dataUrl, "text/plain");
  return `media:${id}`;
}

/**
 * เว็บสาธิตโหมดฐานข้อมูล: นำเข้ารูปที่คัดลอกจากระบบจริง (เจ้าของอู่เท่านั้น) — เขียนลงที่เก็บไฟล์ของแอปใต้โฟลเดอร์อู่
 * ทุกไฟล์ต้องผ่าน rejectMediaItem (id = sha256 ของเนื้อหา) ; ไม่ใช่โหมดฐานข้อมูล = ปฏิเสธ
 */
export async function importVerifiedMedia(owner: ShopOwner, items: unknown[]): Promise<{ saved: number; rejected: { id: string; reason: string }[] }> {
  if (!mtEnabled()) throw new Error("ใช้ได้เฉพาะเว็บสาธิตโหมดฐานข้อมูล");
  if (!owner.garageId || !owner.tenant) throw new Error("กรุณาเลือกอู่ก่อน");
  assertCan(owner.tenant, owner.garageId, null, "owner");
  const { rejectMediaItem, MEDIA_IMPORT_MAX_ITEMS } = await import("@/lib/mt/media-import");
  if (!Array.isArray(items) || items.length > MEDIA_IMPORT_MAX_ITEMS) throw new Error(`ส่งได้ครั้งละไม่เกิน ${MEDIA_IMPORT_MAX_ITEMS} ไฟล์`);
  const rejected: { id: string; reason: string }[] = [];
  let saved = 0;
  for (const item of items) {
    const reason = rejectMediaItem(item);
    const { id, body } = (item ?? {}) as { id?: unknown; body?: unknown };
    if (reason) {
      rejected.push({ id: typeof id === "string" ? id.slice(0, 40) : "", reason });
      continue;
    }
    await storageUpload(mediaObjectPath(owner.ownerKey, id as string), body as string, "text/plain");
    saved += 1;
  }
  return { saved, rejected };
}

function blobWeight(blob: GarageBlob): number {
  return blob.jobs.length * 1000 + blob.customers.length;
}

function takeMedia(value: string, files: Map<string, string>): string {
  if (!value.startsWith("data:") || value.length < 80) return value;
  if (value.startsWith("data:image/") && value.length > 1_200_000) return "";
  const id = mediaId(value);
  if (!files.has(id)) files.set(id, value);
  return `media:${id}`;
}

function photoRef(value: string, files: Map<string, string>): string {
  if (!value) return "";
  if (value.startsWith("data:image/")) {
    const next = takeMedia(value, files);
    return next.startsWith("media:") ? next : "";
  }
  if (value.startsWith("data:")) return "";
  return value;
}

function photoRefs(list: string[] | undefined, files: Map<string, string>): string[] {
  const out: string[] = [];
  for (const value of list ?? []) {
    const next = photoRef(value, files);
    if (next && !out.includes(next)) out.push(next);
  }
  return out.slice(0, 2000);
}

function externalizeBlob(blob: GarageBlob): { blob: GarageBlob; files: Map<string, string> } {
  const files = new Map<string, string>();
  const jobs = blob.jobs.map((job) => ({
    ...job,
    damages: (job.damages ?? []).map((damage) => ({
      ...damage,
      photos: photoRefs(damage.photos, files),
    })),
    album: photoRefs(job.album, files),
    afterAlbum: photoRefs(job.afterAlbum, files),
    partsAlbum: photoRefs(job.partsAlbum, files),
    claims: (job.claims ?? []).map((claim) => ({
      ...claim,
      album: photoRefs(claim.album, files),
    })),
    docs: (job.docs ?? []).map((doc) => ({
      ...doc,
      dataUrl: doc.dataUrl?.startsWith("data:") ? takeMedia(doc.dataUrl, files) : doc.dataUrl,
    })),
  }));
  return { blob: { ...blob, jobs }, files };
}

export type AuthIdentity = { userId: string; email: string | null; ownerKey: string };

/** ตัวตนผู้ใช้ก่อนเลือกอู่ (ใช้ในหน้าเลือกอู่ ซึ่งยังไม่มีอู่ที่ใช้งาน) */
export async function identityFromAuth(context: {
  userId: string;
  bearerToken?: string;
}): Promise<AuthIdentity> {
  let session = context.bearerToken ? await getSessionUser(context.bearerToken) : null;
  if (!session) session = await getSessionUser();
  let email = session?.email?.trim().toLowerCase() || null;
  const userId = session?.id || context.userId;
  if (!email && userId) {
    try {
      const { getSql } = await import("@/lib/db");
      const sql = await getSql();
      const rows = await sql<{ email: string }>`select email from "user" where id = ${userId} limit 1`;
      email = rows[0]?.email?.trim().toLowerCase() || null;
    } catch {
      email = null;
    }
  }
  const ownerKey = email && email.includes("@") ? `email:${email}` : `user:${userId}`;
  return { userId, email, ownerKey };
}

export async function ownerFromAuth(context: {
  userId: string;
  bearerToken?: string;
}): Promise<ShopOwner> {
  const base: ShopOwner = await identityFromAuth(context);
  return applyTenant(base, await loadTenantDirectory(base.email, base.userId), requestHeaders());
}

function backupId(): string {
  return `b-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function emptyGarageBlob(ownerKey: string): GarageBlob {
  return {
    v: 1,
    ownerKey,
    shop: emptyShop({ name: SEED_SHOP.name }),
    customers: [],
    jobs: [],
    blacklist: [],
    savedAt: new Date().toISOString(),
  };
}

function parseBlob(raw: string, fallbackKey: string): GarageBlob | null {
  try {
    const parsed = JSON.parse(raw) as Partial<GarageBlob>;
    if (!parsed || typeof parsed !== "object") return null;
    const shop = emptyShop(parsed.shop ?? {});
    const customers = Array.isArray(parsed.customers) ? parsed.customers : [];
    const jobs = Array.isArray(parsed.jobs) ? parsed.jobs : [];
    const blacklist = Array.isArray(parsed.blacklist) ? parsed.blacklist : [];
    return {
      v: 1,
      ownerKey: typeof parsed.ownerKey === "string" ? parsed.ownerKey : fallbackKey,
      shop,
      customers,
      jobs,
      blacklist,
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

async function readBlobAt(path: string, ownerKey: string): Promise<GarageBlob | null> {
  const raw = await storageDownload(path);
  if (!raw) return null;
  return parseBlob(raw, ownerKey);
}

/** สต็อกที่ผู้ใช้คนนี้ "เห็น/แก้ได้" — โหมดเดิมได้ทั้งหมด ; ช่าง/ผู้รับเหมา/บทบาทอื่นนอกกลุ่มสต็อก ไม่ได้ */
export function stockAccessOf(owner: ShopOwner) {
  return stockAccess(owner.tenant ?? null, owner.garageId);
}

function acctFlags(owner: ShopOwner) {
  const a = acctAccess(owner.tenant ?? null, owner.garageId);
  // ระบบบัญชีอยู่ในฐานข้อมูลหลายอู่เท่านั้น
  const on = mtEnabled() && Boolean(owner.garageId);
  return { acctRead: on && a.read, acctIssue: on && a.issue, acctOwner: on && a.owner };
}

/** สิทธิ์ที่ส่งให้หน้าจอซ่อนเมนู/ปุ่ม (ไม่ใช่ตัวบังคับ — ตัวบังคับคือ blobForOwner / writeBlob) */
export function accessOf(owner: ShopOwner) {
  const a = stockAccessOf(owner);
  return {
    tenant: Boolean(owner.garageId),
    garageId: owner.garageId ?? null,
    stockRead: a.read,
    stockWrite: a.write,
    booksRead: booksAccess(owner.tenant ?? null, owner.garageId),
    ...acctFlags(owner),
  };
}

/** ตัดสต็อกออกก่อนส่งให้ผู้ใช้ที่ไม่มีสิทธิ์อ่าน */
export function blobForOwner(owner: ShopOwner, blob: GarageBlob): GarageBlob {
  const access = stockAccessOf(owner);
  return access.read ? blob : { ...blob, shop: redactStock(blob.shop, access) };
}

/** ทุกทางอ่านที่ออกไปหาผู้ใช้ต้องผ่านตัวนี้ (ข้างในไฟล์ใช้ loadGarageBlobRaw เพื่อเขียนกลับโดยไม่ทำสต็อกหาย) */
export async function loadGarageBlob(owner: ShopOwner, fresh = false): Promise<GarageBlob | null> {
  const blob = await loadGarageBlobRaw(owner, fresh);
  return blob ? blobForOwner(owner, blob) : null;
}

async function loadGarageBlobRaw(owner: ShopOwner, fresh = false): Promise<GarageBlob | null> {
  // โหมดฐานข้อมูล: ผลขึ้นกับสิทธิ์ของผู้ใช้แต่ละคน (RLS) จึงไม่ใช้ cache ร่วม
  if (mtEnabled()) return loadMtBlob(owner);
  if (!fresh) {
    const cached = blobCache.get(owner.ownerKey);
    if (cached && Date.now() - cached.at < BLOB_CACHE_MS) return cached.blob;
  }
  const blob = await loadGarageBlobFresh(owner);
  rememberBlob(owner.ownerKey, blob);
  return blob;
}

/** อ่านทั้งอู่จากฐานข้อมูล (ต้องเลือกอู่แล้ว — ไม่มีโหมดเดิม) */
async function loadMtBlob(owner: ShopOwner): Promise<GarageBlob | null> {
  if (!owner.garageId) throw new Error("กรุณาเลือกอู่ก่อน");
  const doc = await mtExport({ userId: owner.userId, email: owner.email }, owner.garageId);
  const blob = parseBlob(JSON.stringify(doc), owner.ownerKey);
  return blob ? { ...blob, ownerKey: owner.ownerKey } : null;
}

async function loadGarageBlobFresh(owner: ShopOwner): Promise<GarageBlob | null> {
  await ensureGarageBucket();
  const keys: string[] = [];
  const add = (key: string | null | undefined) => {
    const next = key?.trim();
    if (next && !keys.includes(next)) keys.push(next);
  };
  add(owner.ownerKey);
  const primary = await readBlobAt(garageObjectPath(owner.ownerKey), owner.ownerKey);
  if (primary && (primary.jobs.length > 0 || primary.customers.length > 0)) {
    return { ...primary, ownerKey: owner.ownerKey };
  }
  // อู่แบบ multi-tenant: ห้ามไปหยิบไฟล์ของ key อื่น (อีเมล/alias) มาแทน
  if (owner.garageId) return primary ? { ...primary, ownerKey: owner.ownerKey } : null;
  if (owner.email) add(`email:${owner.email}`);
  add(`user:${owner.userId}`);
  const aliasRaw = await storageDownload(aliasObjectPath(owner.userId));
  add(aliasRaw?.trim());

  let best: GarageBlob | null = null;
  let bestWeight = -1;
  for (const key of keys) {
    const blob = await readBlobAt(garageObjectPath(key), key);
    if (!blob) continue;
    const weight = blobWeight(blob);
    if (weight > bestWeight) {
      best = blob;
      bestWeight = weight;
    }
  }
  if (!best) return null;
  return { ...best, ownerKey: owner.ownerKey };
}

const legacyMediaKeys = new Map<string, string[]>();
const blobCache = new Map<string, { at: number; blob: GarageBlob | null }>();
const BLOB_CACHE_MS = 3000;

function rememberBlob(ownerKey: string, blob: GarageBlob | null) {
  blobCache.set(ownerKey, { at: Date.now(), blob });
}

function forgetBlob(ownerKey: string) {
  blobCache.delete(ownerKey);
}

export async function readGarageRev(owner: ShopOwner): Promise<string> {
  const raw = await storageDownload(garageRevPath(owner.ownerKey));
  return raw?.trim() || "";
}

export async function ensureGarageRev(owner: ShopOwner, savedAt: string): Promise<void> {
  const stamp = savedAt.trim();
  if (!stamp) return;
  try {
    const current = await readGarageRev(owner);
    if (current === stamp) return;
    await storageUpload(garageRevPath(owner.ownerKey), stamp, "text/plain");
  } catch (err) {
    console.error("garage rev", err);
  }
}

async function legacyKeysFor(owner: ShopOwner): Promise<string[]> {
  if (owner.garageId) return [];
  const known = legacyMediaKeys.get(owner.ownerKey);
  if (known) return known;
  const candidates: string[] = [];
  const add = (key?: string | null) => {
    const next = key?.trim();
    if (next && next !== owner.ownerKey && !candidates.includes(next)) candidates.push(next);
  };
  if (owner.email) add(`email:${owner.email}`);
  add(`user:${owner.userId}`);
  const aliasRaw = await storageDownload(aliasObjectPath(owner.userId));
  add(aliasRaw);
  const found: string[] = [];
  for (const key of candidates) {
    const names = await storageList(`shops/${pathSafe(key)}/media`, 1).catch(() => []);
    if (names.length > 0) found.push(key);
  }
  legacyMediaKeys.set(owner.ownerKey, found);
  return found;
}

export async function readMedia(owner: ShopOwner, id: string): Promise<string | null> {
  const own = await storageDownload(mediaObjectPath(owner.ownerKey, id));
  if (own) return own;
  for (const key of await legacyKeysFor(owner)) {
    const raw = await storageDownload(mediaObjectPath(key, id));
    if (raw) return raw;
  }
  return null;
}

async function readBackupIndex(owner: ShopOwner): Promise<BackupSummary[]> {
  const raw = await storageDownload(backupIndexPath(owner.ownerKey));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { backups?: BackupSummary[] };
    if (!Array.isArray(parsed?.backups)) return [];
    return parsed.backups.filter((b) => b && typeof b.id === "string" && typeof b.savedAt === "string");
  } catch {
    return [];
  }
}

async function writeBackupIndex(owner: ShopOwner, backups: BackupSummary[]): Promise<void> {
  await storageUpload(backupIndexPath(owner.ownerKey), JSON.stringify({ backups }));
}

async function snapshotBlob(owner: ShopOwner, blob: GarageBlob): Promise<BackupSummary> {
  const id = backupId();
  const at = new Date().toISOString();
  const summary: BackupSummary = {
    id,
    savedAt: at,
    jobCount: blob.jobs.length,
    customerCount: blob.customers.length,
  };
  await storageUpload(backupObjectPath(owner.ownerKey, id), JSON.stringify({ ...blob, savedAt: at }));
  const prev = await readBackupIndex(owner);
  const next = [summary, ...prev.filter((b) => b.id !== id)].slice(0, MAX_BACKUPS);
  const dropped = prev.filter((b) => !next.some((x) => x.id === b.id));
  for (const old of dropped) {
    await storageRemove(backupObjectPath(owner.ownerKey, old.id)).catch(() => undefined);
  }
  await writeBackupIndex(owner, next);
  return summary;
}

const snapshotDay = new Map<string, string>();

async function maybeDailySnapshot(owner: ShopOwner, blob: GarageBlob): Promise<void> {
  if (blob.jobs.length === 0 && blob.customers.length === 0) return;
  const day = new Date().toISOString().slice(0, 10);
  if (snapshotDay.get(owner.ownerKey) === day) return;
  const list = await readBackupIndex(owner);
  if (list.some((b) => b.savedAt.slice(0, 10) === day)) {
    snapshotDay.set(owner.ownerKey, day);
    return;
  }
  await snapshotBlob(owner, blob);
  snapshotDay.set(owner.ownerKey, day);
}

export async function listGarageBackups(owner: ShopOwner): Promise<BackupSummary[]> {
  await ensureGarageBucket();
  return readBackupIndex(owner);
}

export async function createGarageBackup(owner: ShopOwner): Promise<BackupSummary[]> {
  assertOwnerCanWrite(owner);
  return serializeWrite(owner.ownerKey, async () => {
    const current = (await loadGarageBlobRaw(owner)) ?? emptyGarageBlob(owner.ownerKey);
    await snapshotBlob(owner, current);
    return readBackupIndex(owner);
  });
}

export async function loadGarageBackup(owner: ShopOwner, id: string): Promise<GarageBlob> {
  return blobForOwner(owner, await loadGarageBackupRaw(owner, id));
}

async function loadGarageBackupRaw(owner: ShopOwner, id: string): Promise<GarageBlob> {
  await ensureGarageBucket();
  const raw = await storageDownload(backupObjectPath(owner.ownerKey, id));
  const parsed = raw ? parseBlob(raw, owner.ownerKey) : null;
  if (!parsed) throw new Error("ไม่พบชุดสำรองนี้");
  return parsed;
}

export async function restoreGarageBackup(owner: ShopOwner, id: string): Promise<GarageBlob> {
  return serializeWrite(owner.ownerKey, async () => {
    const parsed = await loadGarageBackupRaw(owner, id);
    const current = await loadGarageBlobRaw(owner);
    if (current && (current.jobs.length > 0 || current.customers.length > 0)) {
      await snapshotBlob(owner, current);
    }
    return blobForOwner(owner, await writeBlob(owner, parsed, "never", true));
  });
}

export async function saveGarageBlob(owner: ShopOwner, blob: GarageBlob): Promise<void> {
  await serializeWrite(owner.ownerKey, async () => {
    await withShopLock(owner.ownerKey, async () => {
      await writeBlob(owner, blob, "auto");
    });
  });
}

export async function replaceGarageBlob(owner: ShopOwner, blob: GarageBlob): Promise<void> {
  await serializeWrite(owner.ownerKey, async () => {
    await withShopLock(owner.ownerKey, async () => {
      const current = await loadGarageBlobRaw(owner);
      if (current && (current.jobs.length > 0 || current.customers.length > 0)) {
        await snapshotBlob(owner, current);
      }
      await writeBlob(owner, blob, "never", true);
    });
  });
}

async function writeBlob(
  owner: ShopOwner,
  blob: GarageBlob,
  backup: "auto" | "never",
  allowShrink = false,
  known?: GarageBlob | null,
  expectedEtag?: string | null,
): Promise<GarageBlob> {
  if (mtEnabled()) assertOwnerCanSaveJob(owner);
  else assertOwnerCanWrite(owner);
  await ensureGarageBucket();
  const extracted = externalizeBlob(blob);
  for (const [id, body] of extracted.files) {
    await storageUpload(mediaObjectPath(owner.ownerKey, id), body, "text/plain");
  }
  const path = garageObjectPath(owner.ownerKey);
  if (expectedEtag !== undefined && !mtEnabled()) {
    const stamp = await storageStamp(path).catch(() => null);
    const live = stamp?.etag || "";
    if (live !== (expectedEtag || "")) throw new Error("CONFLICT");
  }
  const existing = known !== undefined ? known : mtEnabled() ? await loadMtBlob(owner) : await readBlobAt(path, owner.ownerKey);
  if (
    !allowShrink &&
    existing &&
    existing.jobs.length + existing.customers.length > 0 &&
    extracted.blob.jobs.length + extracted.blob.customers.length === 0
  ) {
    throw new Error("ไม่เขียนทับข้อมูลอู่ด้วยชุดว่าง");
  }
  // สต็อก: ผู้ที่เขียนสต็อกไม่ได้ (ช่าง/ผู้ชม/บทบาทนอกกลุ่ม) ใช้ของเดิมที่เก็บไว้เสมอ ไม่ว่าเครื่องส่งอะไรมา
  const stockSafeShop = keepStoredStock(extracted.blob.shop, existing?.shop, stockAccessOf(owner));
  const next: GarageBlob = {
    ...extracted.blob,
    v: 1,
    ownerKey: owner.ownerKey,
    shop: emptyShop(stockSafeShop),
    savedAt: new Date().toISOString(),
  };
  if (mtEnabled()) {
    if (!owner.garageId) throw new Error("กรุณาเลือกอู่ก่อน");
    const who = { userId: owner.userId, email: owner.email };
    // แก้เฉพาะใบงาน → บันทึกทีละใบ (ไม่ลบ/ไม่ทับใบที่ผู้ใช้มองไม่เห็น ; ช่าง/ผู้รับเหมาเฉพาะใบที่มอบหมาย)
    const plan = existing
      ? planJobOnlySave(existing, next, emptyShop(keepStoredStock(existing.shop, existing.shop, stockAccessOf(owner))), next.shop)
      : null;
    if (plan) {
      next.savedAt = existing?.savedAt || next.savedAt;
      for (const job of plan) next.savedAt = await mtSaveJob(who, owner.garageId, job);
      await recordHistoryAfterSave(owner, existing, next);
      forgetBlob(owner.ownerKey);
      if (plan.length && backup === "auto") await maybeDailySnapshot(owner, next);
      return next;
    }
    // อย่างอื่น (ตั้งค่าอู่ ลูกค้า ลบใบงาน ฯลฯ) = บันทึกทั้งอู่ เฉพาะบทบาทที่บันทึกทั้งอู่ได้
    if (process.env.MT_SAVE_DEBUG === "1" && existing) {
      const { stableJson } = await import("@/lib/mt/job-save-plan");
      const a = emptyShop(keepStoredStock(existing.shop, existing.shop, stockAccessOf(owner))) as unknown as Record<string, unknown>;
      const b = next.shop as unknown as Record<string, unknown>;
      const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => stableJson(a[k]) !== stableJson(b[k]));
      console.warn("[mt-save] whole-garage save:", { shopKeys: keys, customers: stableJson(existing.customers) !== stableJson(next.customers), blacklist: stableJson(existing.blacklist ?? []) !== stableJson(next.blacklist ?? []), jobs: [existing.jobs.length, next.jobs.length] });
    }
    assertOwnerCanWrite(owner);
    // ตรวจชนกันด้วยเวลาบันทึกของอู่ในฐานข้อมูล (แทน etag ของไฟล์)
    const expected = expectedEtag !== undefined ? (known?.savedAt ?? null) : null;
    try {
      next.savedAt = await mtSave(who, owner.garageId, next, expected);
    } catch (err) {
      if (err instanceof MtConflictError) throw new Error("CONFLICT");
      throw err;
    }
    await recordHistoryAfterSave(owner, existing, next);
  } else {
    await storageUpload(path, JSON.stringify(next));
  }
  if (!owner.garageId) await storageUpload(aliasObjectPath(owner.userId), owner.ownerKey, "text/plain");
  try {
    await storageUpload(garageRevPath(owner.ownerKey), next.savedAt, "text/plain");
  } catch (err) {
    console.error("garage rev", err);
  }
  forgetBlob(owner.ownerKey);
  if (backup === "auto") await maybeDailySnapshot(owner, next);
  return next;
}

/** โหมดฐานข้อมูล: ทุกการบันทึกที่สำเร็จเขียนประวัติ (ใคร/เมื่อไร/อะไร) ลง job_history ของอู่นั้น — ไม่ throw */
async function recordHistoryAfterSave(owner: ShopOwner, existing: GarageBlob | null, next: GarageBlob): Promise<void> {
  try {
    const { recordSaveHistory } = await import("@/lib/history.server");
    await recordSaveHistory(owner, existing, next);
  } catch (err) {
    console.error("history after save", err);
  }
}

export async function patchGarageBlob(
  owner: ShopOwner,
  patch: (current: GarageBlob) => GarageBlob | Promise<GarageBlob>,
): Promise<GarageBlob> {
  return serializeWrite(owner.ownerKey, async () => {
    return withShopLock(owner.ownerKey, async () => {
      let last: unknown = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        forgetBlob(owner.ownerKey);
        const path = garageObjectPath(owner.ownerKey);
        const stamp = mtEnabled() ? null : await storageStamp(path).catch(() => null);
        // โหมดฐานข้อมูล: "" = ให้ writeBlob ตรวจชนกันด้วย savedAt ของข้อมูลที่อ่านมา
        const expectedEtag = mtEnabled() ? "" : stamp ? stamp.etag : undefined;
        const current = (await loadGarageBlobRaw(owner, true)) ?? emptyGarageBlob(owner.ownerKey);
        const next = await patch(current);
        try {
          return blobForOwner(owner, await writeBlob(owner, next, "auto", false, current, expectedEtag));
        } catch (err) {
          last = err;
          if (!(err instanceof Error) || err.message !== "CONFLICT" || attempt === 2) throw err;
        }
      }
      throw last instanceof Error ? last : new Error("บันทึกใบงานไม่สำเร็จ");
    });
  });
}
