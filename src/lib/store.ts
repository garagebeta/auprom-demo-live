import { create } from "zustand";
import { toast } from "sonner";
import { applyClaims, emptyClaim, jobClaims } from "./claims";
import { crewSummary, emptyLaborLines, normalizeLaborLines } from "./labor";
import { emptyPreQcItems, emptyQcFields, preQcItemsFromLabels, qcItemsFromLabels, shopPreQc, shopRepairQc } from "./qc";
import { SEED_BLACKLIST, SEED_CUSTOMERS, SEED_JOBS, SEED_SHOP } from "./seed";
import type { BlacklistEntry, Customer, Damage, InsuranceClaim, Job, JobStatus, ShopInfo } from "./types";
import { emptyShop } from "./types";
import { LEGACY_ACCESS, readCachedAccess, writeCachedAccess, type GarageAccess } from "./access";
import { MAX_JOB_PHOTOS } from "./photos";
import { loadLocalPhoto } from "./local-photos";
import { uploadPhotoDataUrl } from "./publish-photo";
import { createId } from "./utils";
import { normalizePlate } from "./format";
import { currentActorHint } from "./device-label";
import { nextJobNumber as makeJobNumber } from "./job-number";
import { onPhotoUploadIdle, photoUploadBusy } from "@/lib/photo-upload-busy";
import { planPhotoBatches, photoRefsOf } from "./shop-report";
import {
  deleteJobFn,
  loadGarage,
  peekGarageFn,
  replaceGarageFn,
  saveBlacklistFn,
  saveCustomerFn,
  saveJobFn,
  DOCS_SCHEMA,
  saveShopFn,
} from "./garage";

export type NewJobInput = {
  plate: string;
  brand: string;
  model: string;
  year: string;
  color: string;
  mileage: string;
  customerName: string;
  phone: string;
  lineId: string;
  jobType: Job["jobType"];
  insuranceCompany: string;
  claimNumber: string;
  promisedAt: string;
  receivedAt?: string;
  appointmentAt?: string;
  arrival?: "now" | "queue";
  advisor: string;
  mechanic: string;
  notes: string;
  damages: Array<Omit<Damage, "id">>;
  album?: string[];
  driveFolderId?: string;
  driveFiles?: Job["driveFiles"];
  preQcItems?: Job["preQcItems"];
  laborLines?: Job["laborLines"];
};

type GarageStore = {
  shop: ShopInfo;
  customers: Customer[];
  jobs: Job[];
  blacklist: BlacklistEntry[];
  hydrated: boolean;
  loading: boolean;
  syncing: boolean;
  lastSyncedAt: string;
  cloudNote: string;
  /** สิทธิ์ของผู้ใช้ในอู่ที่ใช้งานอยู่ (โหมดเดิม = ทำได้ทุกอย่างเหมือนก่อน) */
  access: GarageAccess;
  setHydrated: (v: boolean) => void;
  hydrateFromServer: (opts?: { force?: boolean }) => Promise<void>;
  setShop: (shop: Partial<ShopInfo>) => void;
  addCustomer: (input: Omit<Customer, "id" | "createdAt">) => Customer;
  updateCustomer: (id: string, patch: Partial<Customer>) => void;
  upsertCustomerByContact: (name: string, phone: string, lineId: string) => Customer;
  addBlacklist: (input: Omit<BlacklistEntry, "id" | "createdAt">) => BlacklistEntry;
  updateBlacklist: (id: string, patch: Partial<BlacklistEntry>) => void;
  removeBlacklist: (id: string) => void;
  addJob: (input: NewJobInput) => Job;
  updateJob: (id: string, patch: Partial<Job>) => void;
  setJobStatus: (id: string, status: JobStatus) => boolean;
  deleteJob: (id: string) => void;
  addDamage: (jobId: string, damage: Omit<Damage, "id">) => void;
  updateDamage: (jobId: string, damageId: string, patch: Partial<Damage>) => void;
  removeDamage: (jobId: string, damageId: string) => void;
  addClaim: (jobId: string) => void;
  updateClaim: (jobId: string, claimId: string, patch: Partial<InsuranceClaim>) => void;
  removeClaim: (jobId: string, claimId: string) => void;
  resetDemo: () => void;
  applyGarage: (data: {
    shop: ShopInfo;
    customers: Customer[];
    jobs: Job[];
    blacklist?: BlacklistEntry[];
    savedAt?: string;
  }) => void;
  dismissAlert: (key: string) => void;
};

function nextJobNumber(jobs: Job[]): string {
  return makeJobNumber(jobs);
}

export function previewNextJobNumber(jobs: Job[]): string {
  return nextJobNumber(jobs);
}

function stamp(): string {
  return new Date().toISOString();
}

/** ข้อความของ TenantError("choose-garage") ที่เซิร์ฟเวอร์ส่งมา (tenant.ts → scopeOwnerToGarage) */
export function needsGaragePick(err: unknown): boolean {
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return /กรุณาเลือกอู่ก่อน|ไม่มีสิทธิ์ในอู่ที่เลือก/.test(message);
}

const CACHE_KEY = "ouprom-demo-cache-v1";

function readGarageCache(): {
  shop: ShopInfo;
  customers: Customer[];
  jobs: Job[];
  blacklist: BlacklistEntry[];
  savedAt: string;
} | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      shop?: ShopInfo;
      customers?: Customer[];
      jobs?: Job[];
      blacklist?: BlacklistEntry[];
      savedAt?: string;
    };
    if (!parsed.shop || !Array.isArray(parsed.jobs) || parsed.jobs.length === 0) return null;
    return {
      shop: emptyShop(parsed.shop),
      customers: Array.isArray(parsed.customers) ? parsed.customers : [],
      jobs: parsed.jobs,
      blacklist: Array.isArray(parsed.blacklist) ? parsed.blacklist : [],
      savedAt: parsed.savedAt || "",
    };
  } catch {
    return null;
  }
}

function writeGarageCache(data: {
  shop: ShopInfo;
  customers: Customer[];
  jobs: Job[];
  blacklist: BlacklistEntry[];
  savedAt: string;
}) {
  if (typeof window === "undefined") return;
  try {
    const jobs = data.jobs.map((job) => ({
      ...job,
      album: (job.album ?? []).filter((src) => !src.startsWith("data:")),
      afterAlbum: (job.afterAlbum ?? []).filter((src) => !src.startsWith("data:")),
      partsAlbum: (job.partsAlbum ?? []).filter((src) => !src.startsWith("data:")),
      claims: (job.claims ?? []).map((claim) => ({
        ...claim,
        album: (claim.album ?? []).filter((src) => !src.startsWith("data:")),
      })),
      damages: job.damages.map((damage) => ({
        ...damage,
        photos: (damage.photos ?? []).filter((src) => !src.startsWith("data:")),
      })),
      docs: (job.docs ?? []).map((doc) => ({
        ...doc,
        dataUrl: (doc.dataUrl || "").startsWith("data:") ? "" : doc.dataUrl,
      })),
    }));
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ ...data, jobs }),
    );
  } catch {
    /* เครื่องเต็มก็ยังใช้ชุดบนคลาวด์ได้ */
  }
}

function cloudFailureNote(err: unknown): string {
  const message = err instanceof Error ? err.message : "";
  if (/egress|quota|402|restricted|โควต้า/i.test(message)) {
    return "ที่เก็บคลาวด์เต็มโควต้าการรับส่งข้อมูล ใบงานไม่ได้ถูกลบ แต่ตอนนี้ยังดึงกลับมาไม่ได้";
  }
  return "ยังอ่านข้อมูลอู่จากคลาวด์ไม่ได้ ใบงานไม่ได้ถูกลบ";
}

const cachedGarage = readGarageCache();

let lastMutAt = 0;
const jobTimers = new Map<string, ReturnType<typeof setTimeout>>();
let persistInFlight = 0;
let retryTimer = 0;
const DIRTY_MS = 8000;
const LOAD_MS = 20000;

function touch() {
  lastMutAt = Date.now();
}

function isDirty() {
  return persistInFlight > 0 || jobTimers.size > 0 || Date.now() - lastMutAt < DIRTY_MS;
}

function cloudFail(err?: unknown) {
  const message = err instanceof Error ? err.message.trim() : "";
  toast.error(message && message.length < 180 ? message : "เซฟขึ้นคลาวด์ไม่สำเร็จ — ตรวจเน็ตแล้วลองอีกครั้ง");
}

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function withRetry<T>(work: () => Promise<T>, tries = 3): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await work();
    } catch (err) {
      last = err;
      if (i < tries - 1) await wait(400 * (i + 1) * (i + 1));
    }
  }
  throw last;
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("timeout")), ms);
    work.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

let persistChain: Promise<unknown> = Promise.resolve();

function enqueuePersist(work: () => Promise<unknown>) {
  persistChain = persistChain.catch(() => undefined).then(async () => {
    persistInFlight += 1;
    try {
      return await work();
    } finally {
      persistInFlight -= 1;
    }
  });
  return persistChain;
}

function hasInlinePhoto(job: Job): boolean {
  const lists = [
    job.album,
    job.afterAlbum,
    job.partsAlbum,
    ...job.damages.map((damage) => damage.photos),
    ...(job.claims ?? []).map((claim) => claim.album),
    (job.docs ?? []).map((doc) => doc.dataUrl),
  ];
  return lists.some((list) => (list ?? []).some((src) => src.startsWith("data:image/")));
}

async function sharePhoto(src: string): Promise<string> {
  if (!src.startsWith("data:image/")) return src;
  return uploadPhotoDataUrl(src);
}

async function pinList(list: string[] | undefined, map: Map<string, string>): Promise<string[]> {
  const out: string[] = [];
  for (const src of list ?? []) {
    if (!src) continue;
    let next = src;
    if (src.startsWith("data:image/")) {
      next = map.get(src) || "";
      if (!next) {
        try {
          next = await sharePhoto(src);
          map.set(src, next);
        } catch (err) {
          const message = err instanceof Error ? err.message : "";
          if (/ไม่พร้อม|ใหญ่เกิน|ไม่ถูกต้อง|อ่านรูป/.test(message)) next = "";
          else next = src;
        }
      }
    } else if (src.startsWith("data:")) {
      continue;
    }
    if (next && !out.includes(next)) out.push(next);
  }
  return out.slice(0, MAX_JOB_PHOTOS);
}

function swapPinned(list: string[] | undefined, map: Map<string, string>): string[] {
  const out: string[] = [];
  for (const src of list ?? []) {
    const next = (src && map.get(src)) || src;
    if (!next || out.includes(next)) continue;
    out.push(next);
  }
  return out.slice(0, MAX_JOB_PHOTOS);
}

async function pinInlinePhotos(job: Job): Promise<Job> {
  const docHasImage = (job.docs ?? []).some((doc) => (doc.dataUrl || "").startsWith("data:image/"));
  if (!hasInlinePhoto(job) && !docHasImage) return job;
  const map = new Map<string, string>();
  const next: Job = {
    ...job,
    album: await pinList(job.album, map),
    afterAlbum: await pinList(job.afterAlbum, map),
    partsAlbum: await pinList(job.partsAlbum, map),
    damages: await Promise.all(job.damages.map(async (row) => ({ ...row, photos: await pinList(row.photos, map) }))),
    claims: await Promise.all((job.claims ?? []).map(async (claim) => ({ ...claim, album: await pinList(claim.album, map) }))),
    docs: await Promise.all(
      (job.docs ?? []).map(async (doc) => {
        if (!doc.dataUrl?.startsWith("data:image/")) return doc;
        const pinned = (await pinList([doc.dataUrl], map))[0] || "";
        return pinned ? { ...doc, dataUrl: pinned } : doc;
      }),
    ),
  };
  if (map.size > 0) {
    const state = useGarage.getState();
    useGarage.setState({
      jobs: state.jobs.map((row) => {
        if (row.id !== job.id) return row;
        return {
          ...row,
          album: swapPinned(row.album, map),
          afterAlbum: swapPinned(row.afterAlbum, map),
          partsAlbum: swapPinned(row.partsAlbum, map),
          damages: row.damages.map((damage) => ({ ...damage, photos: swapPinned(damage.photos, map) })),
          claims: (row.claims ?? []).map((claim) => ({ ...claim, album: swapPinned(claim.album, map) })),
          docs: (row.docs ?? []).map((doc) => {
            const pinned = doc.dataUrl ? map.get(doc.dataUrl) : "";
            return pinned ? { ...doc, dataUrl: pinned } : doc;
          }),
        };
      }),
    });
  }
  return next;
}

function leanList(list: string[] | undefined): string[] {
  return photoRefs(list);
}

function leanJob(job: Job): Job {
  if (!hasInlinePhoto(job)) return job;
  return {
    ...job,
    album: leanList(job.album),
    afterAlbum: leanList(job.afterAlbum),
    partsAlbum: leanList(job.partsAlbum),
    damages: job.damages.map((row) => ({ ...row, photos: leanList(row.photos) })),
    claims: (job.claims ?? []).map((claim) => ({ ...claim, album: leanList(claim.album) })),
  };
}

function applySavedJob(sent: Job, saved: { driveFolderId?: string; job?: Job; savedAt?: string }) {
  if (saved.savedAt) {
    seenGarageAt = saved.savedAt;
    if (jobTimers.size === 0) useGarage.setState({ lastSyncedAt: saved.savedAt });
  }
  const state = useGarage.getState();
  const current = state.jobs.find((j) => j.id === sent.id);
  if (!current) return;
  if (saved.job) {
    if (saved.job.jobNumber && saved.job.jobNumber !== current.jobNumber) {
      toast.message(`เลขงานถูกเปลี่ยนเป็น ${saved.job.jobNumber}`);
    }
    useGarage.setState({
      jobs: state.jobs.map((j) =>
        j.id === sent.id
          ? {
              ...j,
              jobNumber: saved.job?.jobNumber || j.jobNumber,
              createdAt: saved.job?.createdAt || j.createdAt,
              createdBy: saved.job?.createdBy ?? j.createdBy,
              updatedBy: saved.job?.updatedBy ?? j.updatedBy,
            }
          : j,
      ),
    });
  }
  if (saved.job && current.updatedAt === sent.updatedAt && hasInlinePhoto(sent)) {
    useGarage.setState({
      jobs: state.jobs.map((j) => (j.id === sent.id ? { ...saved.job!, updatedAt: current.updatedAt } : j)),
    });
    return;
  }
  const folder = saved.driveFolderId || "";
  if (folder && current.driveFolderId !== folder) {
    useGarage.setState({
      jobs: state.jobs.map((j) => (j.id === sent.id ? { ...j, driveFolderId: folder } : j)),
    });
  }
}

const photoHeld = new Set<string>();

function flushHeldPhotoSaves() {
  if (photoUploadBusy() || photoHeld.size === 0) return;
  const ids = [...photoHeld];
  photoHeld.clear();
  const jobs = useGarage.getState().jobs;
  for (const id of ids) {
    const job = jobs.find((row) => row.id === id);
    if (job) persistJob(job, true);
  }
}

onPhotoUploadIdle(flushHeldPhotoSaves);

function persistJob(job: Job, immediate = false) {
  if (photoUploadBusy()) {
    photoHeld.add(job.id);
    return;
  }
  const prev = jobTimers.get(job.id);
  if (prev) clearTimeout(prev);
  const run = () => {
    jobTimers.delete(job.id);
    if (photoUploadBusy()) {
      photoHeld.add(job.id);
      return;
    }
    void enqueuePersist(() =>
      commitJob(job).catch((err) => {
        console.error("save job failed", err);
        cloudFail(err);
      }),
    );
  };
  if (immediate) {
    run();
    return;
  }
  jobTimers.set(job.id, setTimeout(run, 400));
}

let photoHoldNotified = false;

async function commitJob(job: Job) {
  if (photoUploadBusy()) {
    photoHeld.add(job.id);
    return;
  }
  const latest = useGarage.getState().jobs.find((row) => row.id === job.id) ?? job;
  const pinned = await pinInlinePhotos(latest);
  if (hasInlinePhoto(pinned)) {
    touch();
    if (!photoHoldNotified) {
      photoHoldNotified = true;
      toast.error("รูปยังขึ้นที่เก็บของอู่ไม่ได้ จึงยังไม่บันทึกใบงาน");
    }
    const pending = jobTimers.get(job.id);
    if (pending) clearTimeout(pending);
    jobTimers.set(
      job.id,
      setTimeout(() => {
        jobTimers.delete(job.id);
        void enqueuePersist(() => commitJob(job).catch((err) => {
          console.error("save job failed", err);
          cloudFail(err);
        }));
      }, 5000),
    );
    return;
  }
  photoHoldNotified = false;
  const saved = await withRetry(() =>
    saveJobFn({
      data: { ...leanJob(pinned), actor: currentActorHint(), seenSavedAt: seenGarageAt || useGarage.getState().lastSyncedAt, docsSchema: DOCS_SCHEMA },
    }),
  );
  applySavedJob(pinned, saved);
}

function persistCustomer(customer: Customer) {
  void enqueuePersist(() =>
    withRetry(() => saveCustomerFn({ data: customer })).catch((err) => {
      console.error("save customer failed", err);
      cloudFail();
    }),
  );
}

function persistBlacklist(list: BlacklistEntry[]) {
  void enqueuePersist(() =>
    withRetry(() => saveBlacklistFn({ data: list })).catch((err) => {
      console.error("save blacklist failed", err);
      cloudFail();
    }),
  );
}

export function flushPendingSaves() {
  for (const [id, timer] of jobTimers) {
    clearTimeout(timer);
    jobTimers.delete(id);
    const job = useGarage.getState().jobs.find((row) => row.id === id);
    if (job) {
      void enqueuePersist(() =>
        commitJob(job).catch((err) => {
          console.error("save job failed", err);
          cloudFail(err);
        }),
      );
    }
  }
  return persistChain;
}

const shareFailed = new Set<string>();
const shareMissing = new Set<string>();
let sharing = false;
let migratedThisSession = false;
let shareAgain = false;
let seenGarageAt = cachedGarage?.savedAt ?? "";

function replacePhotoRefs(job: Job, moved: Map<string, string>): Job {
  if (moved.size === 0) return job;
  const swap = (list?: string[]) => (list ?? []).map((src) => moved.get(src) || src);
  const next: Job = {
    ...job,
    album: swap(job.album),
    afterAlbum: swap(job.afterAlbum),
    partsAlbum: swap(job.partsAlbum),
    damages: job.damages.map((row) => ({ ...row, photos: swap(row.photos) })),
    claims: (job.claims ?? []).map((claim) => ({ ...claim, album: swap(claim.album) })),
    docs: (job.docs ?? []).map((doc) => {
      const nextUrl = doc.dataUrl ? moved.get(doc.dataUrl) : "";
      return nextUrl ? { ...doc, dataUrl: nextUrl } : doc;
    }),
  };
  const before = photoRefsOf(job).join("\0");
  const after = photoRefsOf(next).join("\0");
  return before === after ? job : next;
}

export function retryShareLocalPhotos() {
  shareFailed.clear();
  shareAgain = true;
  if (sharing) return;
  migratedThisSession = false;
  void shareLocalPhotos();
}

async function shareLocalPhotos() {
  if (sharing || migratedThisSession) return;
  migratedThisSession = true;
  const unique = [
    ...new Set(
      useGarage
        .getState()
        .jobs.flatMap((job) => photoRefsOf(job))
        .filter((src) => src.startsWith("local:") && !shareFailed.has(src) && !shareMissing.has(src)),
    ),
  ];
  if (unique.length === 0) return;
  sharing = true;
  try {
    for (const batch of planPhotoBatches(unique, 5)) {
      const moved = new Map<string, string>();
      for (const src of batch) {
        const dataUrl = await loadLocalPhoto(src).catch(() => "");
        if (!dataUrl.startsWith("data:image/")) {
          shareMissing.add(src);
          continue;
        }
        try {
          moved.set(src, await sharePhoto(dataUrl));
        } catch {
          shareFailed.add(src);
        }
      }
      if (moved.size === 0) continue;
      const touched: string[] = [];
      useGarage.setState({
        jobs: useGarage.getState().jobs.map((job) => {
          const next = replacePhotoRefs(job, moved);
          if (next !== job) touched.push(job.id);
          return next;
        }),
      });
      for (const id of touched) {
        const job = useGarage.getState().jobs.find((row) => row.id === id);
        if (job) persistJob(job, true);
      }
      await flushPendingSaves();
    }
  } finally {
    sharing = false;
    if (shareAgain) {
      shareAgain = false;
      shareFailed.clear();
      migratedThisSession = false;
      void shareLocalPhotos();
    }
  }
}

function preferStoredRefs(newer?: string[], older?: string[]): string[] {
  const next = (newer ?? []).filter(Boolean);
  const prev = (older ?? []).filter((src) => src.startsWith("media:") || src.startsWith("drive:"));
  if (next.some((src) => src.startsWith("media:") || src.startsWith("drive:")) || prev.length === 0) return next;
  const out = [...next];
  for (const src of prev) if (!out.includes(src)) out.push(src);
  return out;
}

function storedDocUrl(url: string): boolean {
  return url.startsWith("media:") || url.startsWith("drive:");
}

function mergeDocList(newer: Job["docs"], older: Job["docs"]): Job["docs"] {
  const prev = new Map((older ?? []).map((doc) => [doc.id, doc]));
  const seen = new Set<string>();
  const out = (newer ?? []).map((doc) => {
    seen.add(doc.id);
    const oldUrl = prev.get(doc.id)?.dataUrl || "";
    const url = doc.dataUrl || "";
    if (!storedDocUrl(url) && storedDocUrl(oldUrl)) return { ...doc, dataUrl: oldUrl };
    return doc;
  });
  for (const doc of older ?? []) {
    if (!seen.has(doc.id) && storedDocUrl(doc.dataUrl || "")) out.push(doc);
  }
  return out;
}

function newerIso(a: string, b: string): boolean {
  return (a || "") > (b || "");
}

function photoRefs(list: string[] | undefined): string[] {
  const out: string[] = [];
  for (const src of list ?? []) {
    if (!src || src.startsWith("data:") || out.includes(src)) continue;
    out.push(src);
  }
  return out.slice(0, MAX_JOB_PHOTOS);
}

function mergeJobs(local: Job[], remote: Job[]): Job[] {
  const byId = new Map(remote.map((job) => [job.id, job]));
  for (const job of local) {
    const cloud = byId.get(job.id);
    if (!cloud) {
      byId.set(job.id, job);
      continue;
    }
    const newer = newerIso(job.updatedAt, cloud.updatedAt) ? job : cloud;
    const older = newer === job ? cloud : job;
    byId.set(job.id, {
      ...older,
      ...newer,
      driveFolderId: job.driveFolderId || cloud.driveFolderId || "",
      album: preferStoredRefs(newer.album, older.album),
      afterAlbum: preferStoredRefs(newer.afterAlbum, older.afterAlbum),
      partsAlbum: preferStoredRefs(newer.partsAlbum, older.partsAlbum),
      damages: newer.damages ?? [],
      claims: (newer.claims ?? older.claims ?? []).map((claim) => {
        const prev = (older.claims ?? []).find((row) => row.id === claim.id);
        return { ...claim, album: preferStoredRefs(claim.album, prev?.album) };
      }),
      docs: mergeDocList(newer.docs, older.docs),
    });
  }
  return [...byId.values()].sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
}

function keepUnsent<T extends { id: string; createdAt: string }>(local: T[], remote: T[], syncedAt: string): T[] {
  const ids = new Set(remote.map((row) => row.id));
  const extra = local.filter((row) => !ids.has(row.id) && (row.createdAt || "") > (syncedAt || ""));
  return extra.length ? [...extra, ...remote] : remote;
}

function staffOptions(list: string[], current?: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [current ?? "", ...list]) {
    const n = raw.trim();
    if (!n || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out;
}

export function clerkNames(shop: Pick<ShopInfo, "advisors" | "qcInspectors" | "creators" | "owners" | "managers" | "accountants">): string[] {
  const blocked = new Set(
    [shop.creators, shop.owners, shop.managers, shop.accountants]
      .flatMap((list) => list ?? [])
      .map((name) => name.trim())
      .filter(Boolean),
  );
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...(shop.advisors ?? []), ...(shop.qcInspectors ?? [])]) {
    const name = raw.trim();
    if (!name || seen.has(name) || blocked.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

export { staffOptions };

export const useGarage = create<GarageStore>()((set, get) => ({
  shop: cachedGarage?.shop ?? emptyShop(),
  customers: cachedGarage?.customers ?? [],
  jobs: cachedGarage?.jobs ?? [],
  blacklist: cachedGarage?.blacklist ?? [],
  hydrated: Boolean(cachedGarage && cachedGarage.jobs.length > 0),
  loading: false,
  syncing: false,
  lastSyncedAt: cachedGarage?.savedAt ?? "",
  cloudNote: "",
  access: readCachedAccess(),
  setHydrated: (v) => set({ hydrated: v }),
  hydrateFromServer: async (opts) => {
    const first = !get().hydrated;
    const force = Boolean(opts?.force);
    if (!first && !force && (isDirty() || get().syncing)) return;
    if (force) await flushPendingSaves();
    if (!first && !force && isDirty()) return;
    if (!first && !force) {
      try {
        const peek = await withTimeout(peekGarageFn(), 8000);
        if (peek.savedAt && peek.savedAt === get().lastSyncedAt) {
          if (!migratedThisSession) void shareLocalPhotos();
          return;
        }
      } catch {
        /* เช็กแบบเบาไม่ผ่าน ค่อยโหลดทั้งไฟล์ */
      }
    }
    set(first ? { loading: true, syncing: true } : { syncing: true });
    try {
      const data = await withTimeout(loadGarage(), first ? LOAD_MS : 12000);
      if (!first && !force && isDirty()) {
        set({ loading: false, syncing: false });
        return;
      }
      const local = get();
      const syncedAt = seenGarageAt || local.lastSyncedAt;
      const pending = local.jobs.filter((job) => (job.updatedAt || "") > syncedAt);
      set({
        shop: Date.now() - lastMutAt < DIRTY_MS ? local.shop : data.shop,
        customers: keepUnsent(local.customers, data.customers, syncedAt),
        jobs: pending.length ? mergeJobs(pending, data.jobs) : data.jobs,
        blacklist: keepUnsent(local.blacklist, data.blacklist ?? [], syncedAt),
        hydrated: true,
        loading: false,
        syncing: false,
        lastSyncedAt: data.savedAt || stamp(),
        cloudNote: "",
        access: data.access ?? LEGACY_ACCESS,
      });
      seenGarageAt = data.savedAt || seenGarageAt;
      writeCachedAccess(data.access ?? LEGACY_ACCESS);
      if (get().jobs.length > 0) {
        writeGarageCache({
          shop: get().shop,
          customers: get().customers,
          jobs: get().jobs,
          blacklist: get().blacklist,
          savedAt: get().lastSyncedAt,
        });
      }
      if (!migratedThisSession) void shareLocalPhotos();
    } catch (err) {
      // หลายอู่แต่ยังไม่ได้เลือกอู่ (หรืออู่ที่จำไว้ใช้ไม่ได้แล้ว): พาไปหน้าเลือกอู่ ไม่วนโหลดซ้ำ
      if (needsGaragePick(err)) {
        set({ loading: false, syncing: false, hydrated: true, cloudNote: "" });
        if (typeof window !== "undefined" && window.location.pathname !== "/garages") window.location.assign("/garages");
        return;
      }
      const note = cloudFailureNote(err);
      if (get().cloudNote !== note) toast.message(note);
      set({ loading: false, syncing: false, hydrated: true, cloudNote: note });
      if (retryTimer) window.clearTimeout(retryTimer);
      const waitMs = /โควต้า/.test(note) ? 60000 : 8000;
      retryTimer = window.setTimeout(() => {
        retryTimer = 0;
        void get().hydrateFromServer();
      }, waitMs);
    }
  },
  setShop: (shop) => {
    touch();
    const next = { ...get().shop, ...shop };
    set({ shop: next });
    void enqueuePersist(() => withRetry(() => saveShopFn({ data: next })).catch(() => cloudFail()));
  },
  addCustomer: (input) => {
    touch();
    const customer: Customer = {
      ...input,
      id: createId(),
      createdAt: stamp(),
    };
    set({ customers: [customer, ...get().customers] });
    persistCustomer(customer);
    return customer;
  },
  updateCustomer: (id, patch) => {
    touch();
    let next: Customer | undefined;
    set({
      customers: get().customers.map((c) => {
        if (c.id !== id) return c;
        next = { ...c, ...patch };
        return next;
      }),
    });
    if (next) persistCustomer(next);
  },
  upsertCustomerByContact: (name, phone, lineId) => {
    const digits = phone.replace(/\D/g, "");
    const existing = get().customers.find((c) => {
      const cd = c.phone.replace(/\D/g, "");
      return digits && cd === digits;
    });
    if (existing) {
      get().updateCustomer(existing.id, {
        name: name || existing.name,
        phone: phone || existing.phone,
        lineId: lineId || existing.lineId,
      });
      return {
        ...existing,
        name: name || existing.name,
        phone: phone || existing.phone,
        lineId: lineId || existing.lineId,
      };
    }
    return get().addCustomer({
      name,
      phone,
      lineId,
      email: "",
      address: "",
      notes: "",
    });
  },
  addBlacklist: (input) => {
    touch();
    const entry: BlacklistEntry = {
      name: input.name.trim(),
      phone: input.phone.trim(),
      plate: normalizePlate(input.plate),
      notes: input.notes.trim(),
      id: createId(),
      createdAt: stamp(),
    };
    const next = [entry, ...get().blacklist];
    set({ blacklist: next });
    persistBlacklist(next);
    return entry;
  },
  updateBlacklist: (id, patch) => {
    touch();
    const next = get().blacklist.map((e) => {
      if (e.id !== id) return e;
      return {
        ...e,
        ...patch,
        plate: patch.plate !== undefined ? normalizePlate(patch.plate) : e.plate,
      };
    });
    set({ blacklist: next });
    persistBlacklist(next);
  },
  removeBlacklist: (id) => {
    touch();
    const next = get().blacklist.filter((e) => e.id !== id);
    set({ blacklist: next });
    persistBlacklist(next);
  },
  addJob: (input) => {
    touch();
    const customer = get().upsertCustomerByContact(
      input.customerName.trim(),
      input.phone.trim(),
      input.lineId.trim(),
    );
    const now = stamp();
    const queued = input.arrival === "queue";
    const insurance = input.jobType === "insurance";
    const claims = insurance
      ? [
          emptyClaim({
            title: "เคลมรถประกัน",
            claimNumber: input.claimNumber.trim(),
            insuranceCompany: input.insuranceCompany,
          }),
        ]
      : [];
    const drafted = normalizeLaborLines(input.laborLines ?? emptyLaborLines());
    const laborLines = drafted.some((line) => line.names.some((name) => name.trim())) || !input.mechanic.trim()
      ? drafted
      : drafted.map((line) => (line.dept === "knock" ? { ...line, names: [input.mechanic.trim()] } : line));
    let job: Job = {
      id: createId(),
      jobNumber: nextJobNumber(get().jobs),
      plate: normalizePlate(input.plate),
      brand: input.brand.trim(),
      model: input.model.trim(),
      year: input.year.trim(),
      color: input.color.trim(),
      mileage: input.mileage.trim(),
      customerId: customer.id,
      jobType: input.jobType,
      insuranceCompany: insurance ? input.insuranceCompany : "",
      claimNumber: insurance ? input.claimNumber.trim() : "",
      status: queued ? "queued" : "received",
      receivedAt: queued ? now : input.receivedAt || now,
      appointmentAt: input.appointmentAt ?? "",
      promisedAt: input.promisedAt || "",
      deliveredAt: "",
      advisor: input.advisor,
      mechanic: crewSummary(laborLines) || input.mechanic.trim(),
      notes: input.notes.trim(),
      damages: input.damages.map((d) => ({ ...d, id: createId() })),
      album: (input.album ?? []).slice(0, MAX_JOB_PHOTOS),
      afterAlbum: [],
      partsAlbum: [],
      driveFolderId: input.driveFolderId || "",
      driveFiles: input.driveFiles ?? [],
      claims,
      docs: [],
      docsNote: "",
      ...emptyQcFields(),
      preQcItems: input.preQcItems ?? preQcItemsFromLabels(shopPreQc(get().shop)),
      qcItems: qcItemsFromLabels(shopRepairQc(get().shop)),
      laborLines,
      partLines: [],
      costParts: 0,
      costLabor: 0,
      costOther: 0,
      costOtherNote: "",
      costPartsManual: false,
      costLaborManual: false,
      quotedPrice: 0,
      discount: 0,
      paidAmount: 0,
      approvedAmount: 0,
      paidAt: "",
      approvedAt: "",
      installments: [],
      charges: [],
      moneyPayStatus: "",
      moneyNote: "",
      createdAt: now,
      updatedAt: now,
    };
    job = applyClaims(job, claims);
    set({ jobs: [job, ...get().jobs] });
    persistJob(job, true);
    return job;
  },
  updateJob: (id, patch) => {
    touch();
    let next: Job | undefined;
    let blocked = false;
    set({
      jobs: get().jobs.map((j) => {
        if (j.id !== id) return j;
        const requestedStatus = patch.status ?? j.status;
        const requestedQc = patch.qcStatus ?? j.qcStatus;
        if (
          (requestedStatus === "ready" || requestedStatus === "delivered") &&
          j.status === "qc" &&
          requestedQc !== "passed"
        ) {
          blocked = true;
          return j;
        }
        next = { ...j, ...patch, updatedAt: stamp() };
        if (j.status !== "qc" && next.status === "qc") {
          next = { ...next, qcEnteredAt: stamp() };
        }
        if (patch.claims) {
          const keepPaid = (next.installments?.length ?? 0) > 0;
          const paidAmount = next.paidAmount;
          next = applyClaims(next, patch.claims);
          if (keepPaid) next = { ...next, paidAmount };
        } else if (
          next.jobType === "insurance" &&
          next.claims.length > 0 &&
          (patch.damages !== undefined || patch.laborLines !== undefined)
        ) {
          const company = next.insuranceCompany;
          const paidAmount = next.paidAmount;
          next = applyClaims(next, next.claims);
          next = { ...next, insuranceCompany: company || next.insuranceCompany, paidAmount };
        }
        return next;
      }),
    });
    if (blocked) {
      toast.error("ยังส่งมอบไม่ได้จนกว่า QC ผ่าน");
      return;
    }
    if (next) persistJob(next);
  },
  setJobStatus: (id, status) => {
    const current = get().jobs.find((j) => j.id === id);
    const patch: Partial<Job> = { status };
    if (status === "delivered") patch.deliveredAt = stamp();
    if (status !== "delivered" && current?.status === "delivered") patch.deliveredAt = "";
    if (status === "received" && current?.status === "queued") patch.receivedAt = stamp();
    get().updateJob(id, patch);
    return get().jobs.find((j) => j.id === id)?.status === status;
  },
  deleteJob: (id) => {
    touch();
    const pending = jobTimers.get(id);
    if (pending) clearTimeout(pending);
    jobTimers.delete(id);
    set({ jobs: get().jobs.filter((j) => j.id !== id) });
    void enqueuePersist(() =>
      withRetry(() => deleteJobFn({ data: { id, actor: currentActorHint() } })).catch(() => cloudFail()),
    );
  },
  addDamage: (jobId, damage) => {
    const job = get().jobs.find((j) => j.id === jobId);
    if (!job) return;
    get().updateJob(jobId, {
      damages: [...job.damages, { ...damage, id: createId() }],
    });
  },
  updateDamage: (jobId, damageId, patch) => {
    const job = get().jobs.find((j) => j.id === jobId);
    if (!job) return;
    get().updateJob(jobId, {
      damages: job.damages.map((d) =>
        d.id === damageId ? { ...d, ...patch } : d,
      ),
    });
  },
  removeDamage: (jobId, damageId) => {
    const job = get().jobs.find((j) => j.id === jobId);
    if (!job) return;
    get().updateJob(jobId, {
      damages: job.damages.filter((d) => d.id !== damageId),
    });
  },
  addClaim: (jobId) => {
    const job = get().jobs.find((j) => j.id === jobId);
    if (!job || job.jobType !== "insurance") return;
    const existing = jobClaims(job);
    const first = existing.length === 0;
    const claim = emptyClaim({
      title: first ? "เคลมรถประกัน" : existing.length === 1 ? "เคลมรถคู่กรณี" : "",
      insuranceCompany: job.insuranceCompany,
      claimNumber: first ? job.claimNumber : "",
      costParts: first ? job.costParts : 0,
      costLabor: first ? job.costLabor : 0,
      costOther: first ? job.costOther : 0,
      quotedPrice: first ? job.quotedPrice : 0,
      discount: first ? job.discount : 0,
      paidAmount: first ? job.paidAmount : 0,
    });
    get().updateJob(jobId, { claims: [...existing, claim] });
  },
  updateClaim: (jobId, claimId, patch) => {
    const job = get().jobs.find((j) => j.id === jobId);
    if (!job) return;
    const claims = jobClaims(job).map((c) => (c.id === claimId ? { ...c, ...patch } : c));
    get().updateJob(jobId, { claims });
  },
  removeClaim: (jobId, claimId) => {
    const job = get().jobs.find((j) => j.id === jobId);
    if (!job) return;
    const claim = jobClaims(job).find((c) => c.id === claimId);
    const bill = `insurer:${claimId}`;
    const invoiceDocs = { ...(job.invoiceDocs ?? {}) };
    delete invoiceDocs[bill];
    const tombs = [...(job.emcsTombstones ?? [])];
    if (claim && (claim.source === "emcs" || claim.importedAt || claim.emcsImport)) {
      tombs.push({
        at: stamp(),
        claimId,
        importedAt: claim.importedAt || claim.emcsImport?.importedAt || "",
        claimRemoved: true,
        lineIds: [],
        partLineIds: claim.emcsImport?.partLineIds ?? [],
      });
    }
    get().updateJob(jobId, {
      claims: jobClaims(job).filter((c) => c.id !== claimId),
      invoiceSkip: (job.invoiceSkip ?? []).filter((id) => id !== bill),
      invoiceDocs,
      damages: job.damages.filter((row) => row.claimId !== claimId),
      ...(tombs.length ? { emcsTombstones: tombs } : {}),
    });
  },
  resetDemo: () => {
    touch();
    set({
      shop: SEED_SHOP,
      customers: SEED_CUSTOMERS,
      jobs: SEED_JOBS,
      blacklist: SEED_BLACKLIST,
    });
    void enqueuePersist(() =>
      withRetry(() =>
        replaceGarageFn({
          data: {
            shop: SEED_SHOP,
            customers: SEED_CUSTOMERS,
            jobs: SEED_JOBS,
            blacklist: SEED_BLACKLIST,
          },
        }),
      ).catch(() => cloudFail()),
    );
  },
  applyGarage: (data) => {
    lastMutAt = 0;
    set({
      shop: data.shop,
      customers: data.customers,
      jobs: data.jobs,
      blacklist: data.blacklist ?? [],
      hydrated: true,
      loading: false,
      syncing: false,
      lastSyncedAt: data.savedAt || stamp(),
    });
  },
  dismissAlert: (key) => {
    const shop = get().shop;
    const prev = shop.dismissedAlerts ?? [];
    if (prev.includes(key)) return;
    get().setShop({
      dismissedAlerts: [...prev, key].slice(-150),
    });
  },
}));

export function customerOf(job: Job, customers: Customer[]): Customer | undefined {
  return customers.find((c) => c.id === job.customerId);
}

export function searchJobs(
  jobs: Job[],
  customers: Customer[],
  query: string,
): Job[] {
  const q = query.trim().toLowerCase();
  if (!q) return jobs;
  return jobs.filter((j) => {
    const c = customerOf(j, customers);
    const claimHay = jobClaims(j)
      .flatMap((cl) => [cl.claimNumber, cl.title, cl.insuranceCompany])
      .join(" ");
    const hay = [
      j.plate,
      j.brand,
      j.model,
      j.jobNumber,
      j.claimNumber,
      j.insuranceCompany,
      claimHay,
      c?.name,
      c?.phone,
      c?.lineId,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    if (hay.includes(q)) return true;
    const compact = q.replace(/[\s-]/g, "");
    if (compact && hay.replace(/[\s-]/g, "").includes(compact)) return true;
    const digits = q.replace(/\D/g, "");
    const phone = (c?.phone || "").replace(/\D/g, "");
    return digits.length >= 3 && phone.includes(digits);
  });
}
