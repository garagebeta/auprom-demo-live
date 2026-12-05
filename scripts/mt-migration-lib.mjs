// เครื่องมือย้ายข้อมูลระบบจริง (garage.json + ไฟล์ข้างเคียง + รูป) เข้าโครงสร้างหลายอู่ — เขียนให้ทดสอบได้โดยไม่แตะระบบจริง
//  * ทุกฟังก์ชันรับ "storage" เป็นพารามิเตอร์ (download/upload/list) ไม่ผูกกับที่เก็บไฟล์ใดโดยตรง
//    - dirStorage(root)   : โฟลเดอร์ในเครื่อง (ซ้อมกับสำเนาที่ดาวน์โหลดมา)
//    - memoryStorage()    : ใช้ในเทสต์
//    - appStorage(fns)    : ห่อฟังก์ชัน storageDownload/storageUpload/storageList ของแอปเดิม (ชื่อเดียวกัน) เมื่อต้องรันกับที่เก็บจริง
//  * การคัดลอกรูปเป็น "คัดลอกเท่านั้น": ไม่มีการลบ/ย้าย/เขียนทับไฟล์ต้นทางเด็ดขาด (ไม่มีคำสั่งลบอยู่ในไลบรารีนี้)
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// ── ชื่อ path: ต้องเหมือน pathSafe / mediaObjectPath ใน src/lib/garage-cloud.server.ts ทุกตัวอักษร ──
export function pathSafe(value) {
  const trimmed = String(value).trim().toLowerCase();
  const safe = trimmed.replace(/[^a-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return (safe || "shop").slice(0, 120);
}

export function shopFolder(ownerKey) {
  return `shops/${pathSafe(ownerKey)}`;
}

export function sourceMediaPath(ownerKey, id) {
  return `${shopFolder(ownerKey)}/media/${pathSafe(id)}.txt`;
}

export function mediaIdOf(ref) {
  return String(ref).slice("media:".length);
}

/** path ปลายทางต้องตรงกับที่ import_garage_json เขียนลงตาราง media (storage_path) */
export function destMediaPath(garageId, ref) {
  const id = mediaIdOf(ref).toLowerCase().replace(/[^a-z0-9._-]/g, "_");
  return `garages/${garageId}/media/${id}.txt`;
}

export function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

// ── อ่านข้อมูลต้นทาง ──
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === "string" || typeof v === "number" ? String(v) : "");

/** ใบงานที่ import เก็บจริง: ข้ามใบที่ id ซ้ำกับใบก่อนหน้า (กติกาเดียวกับ import_garage_json) */
export function keptJobs(doc) {
  const seen = new Set();
  const out = [];
  for (const job of arr(doc?.jobs)) {
    if (!isObj(job)) continue;
    const id = str(job.id);
    if (id !== "") {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    out.push(job);
  }
  return out;
}

function strList(v) {
  return arr(v)
    .filter((x) => typeof x === "string" || typeof x === "number")
    .map((x) => String(x).trim())
    .filter(Boolean);
}

/** ทุก ref แบบ media:<id> ที่ใบงานอ้าง (รูปทุกอัลบั้ม รูปเคลม รูปความเสียหาย เอกสารแนบ) เรียงและไม่ซ้ำ */
export function collectMediaRefs(doc) {
  const refs = new Set();
  const add = (r) => {
    if (/^media:.+/.test(r)) refs.add(r);
  };
  for (const job of keptJobs(doc)) {
    for (const key of ["album", "afterAlbum", "partsAlbum"]) strList(job[key]).forEach(add);
    for (const claim of arr(job.claims)) if (isObj(claim)) strList(claim.album).forEach(add);
    for (const damage of arr(job.damages)) if (isObj(damage)) strList(damage.photos).forEach(add);
    for (const d of arr(job.docs)) if (isObj(d)) add(str(d.dataUrl));
  }
  return [...refs].sort();
}

// ── storage adapters ──
export function memoryStorage(initial = {}) {
  const files = new Map(Object.entries(initial));
  return {
    files,
    async download(path) {
      return files.has(path) ? files.get(path) : null;
    },
    async upload(path, body) {
      files.set(path, body);
    },
    async list(prefix) {
      const p = prefix.replace(/\/+$/, "") + "/";
      const names = new Set();
      for (const key of files.keys()) if (key.startsWith(p)) names.add(key.slice(p.length).split("/")[0]);
      return [...names].sort();
    },
  };
}

export function dirStorage(root) {
  return {
    async download(path) {
      const file = join(root, path);
      return existsSync(file) ? readFileSync(file, "utf8") : null;
    },
    async upload(path, body) {
      const file = join(root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, body);
    },
    async list(prefix) {
      const dir = join(root, prefix);
      return existsSync(dir) ? readdirSync(dir).sort() : [];
    },
  };
}

/** ห่อฟังก์ชันของแอปเดิม: storageDownload(path), storageUpload(path, body, contentType), storageList(prefix, limit, offset) */
export function appStorage({ storageDownload, storageUpload, storageList }) {
  return {
    download: (path) => storageDownload(path),
    upload: (path, body, contentType = "text/plain") => storageUpload(path, body, contentType),
    async list(prefix) {
      const out = [];
      for (let offset = 0; ; offset += 1000) {
        const page = await storageList(prefix, 1000, offset);
        out.push(...page);
        if (page.length < 1000) return out;
      }
    },
  };
}

// ── รวมไฟล์ของร้านเดียวให้เป็น (doc, side) ที่ import_garage_json ใช้ ──
export async function exportShop({ storage, ownerKey }) {
  const folder = shopFolder(ownerKey);
  const raw = await storage.download(`${folder}/garage.json`);
  if (!raw) throw new Error(`ไม่พบ ${folder}/garage.json`);
  const doc = JSON.parse(raw);
  const history = [];
  const months = (await storage.list(`${folder}/history`)).filter((n) => /^\d{4}-\d{2}$/.test(n));
  for (const month of months) {
    for (const name of (await storage.list(`${folder}/history/${month}`)).filter((n) => n.endsWith(".json"))) {
      const text = await storage.download(`${folder}/history/${month}/${name}`);
      if (!text) continue;
      try {
        const entry = JSON.parse(text);
        if (isObj(entry) && typeof entry.id === "string" && typeof entry.jobId === "string" && Array.isArray(entry.changes)) history.push(entry);
      } catch {
        /* ไฟล์ประวัติเสียหนึ่งไฟล์ไม่ทำให้ทั้งการย้ายล้ม แต่ถูกนับไว้ในรายงาน */
        history.skipped = (history.skipped ?? 0) + 1;
      }
    }
  }
  let deviceSeats = [];
  const seatsRaw = await storage.download(`${folder}/device-seats.json`);
  if (seatsRaw) {
    try {
      const parsed = JSON.parse(seatsRaw);
      if (Array.isArray(parsed)) deviceSeats = parsed;
    } catch {
      /* ไฟล์เครื่องเสีย = ข้าม */
    }
  }
  return { doc, side: { history, deviceSeats }, skippedHistoryFiles: history.skipped ?? 0 };
}

// ── แผนและการคัดลอกรูป ──
/**
 * วางแผนคัดลอกรูป shops/<ownerKey>/media/<id>.txt → garages/<garageId>/media/<id>.txt
 * สถานะต่อรูป: copy | same (ปลายทางมีและเหมือนเดิม) | conflict (ปลายทางมีแต่ต่างจากต้นทาง — ไม่เขียนทับ) | missing-source
 * ต้นทางหาในโฟลเดอร์ของ ownerKey ก่อน แล้วค่อยหาในคีย์เก่า (legacyKeys) เหมือน readMedia ของแอป
 */
export async function planMediaCopy({ doc, ownerKey, legacyKeys = [], garageId, storage }) {
  if (!/^[0-9a-f-]{36}$/.test(garageId ?? "")) throw new Error("garageId ไม่ถูกต้อง");
  const items = [];
  for (const ref of collectMediaRefs(doc)) {
    const id = mediaIdOf(ref);
    const dest = destMediaPath(garageId, ref);
    let source = null;
    let body = null;
    for (const key of [ownerKey, ...legacyKeys]) {
      const candidate = sourceMediaPath(key, id);
      body = await storage.download(candidate);
      if (body !== null) {
        source = candidate;
        break;
      }
    }
    if (source === null) {
      items.push({ ref, source: null, dest, status: "missing-source", bytes: 0, sha256: "" });
      continue;
    }
    const existing = await storage.download(dest);
    const status = existing === null ? "copy" : existing === body ? "same" : "conflict";
    items.push({ ref, source, dest, status, bytes: Buffer.byteLength(body), sha256: sha256(body) });
  }
  return items;
}

export function summarizePlan(items) {
  const count = (s) => items.filter((i) => i.status === s).length;
  return {
    total: items.length,
    toCopy: count("copy"),
    alreadySame: count("same"),
    conflicts: count("conflict"),
    missingSource: count("missing-source"),
    bytesToCopy: items.filter((i) => i.status === "copy").reduce((n, i) => n + i.bytes, 0),
  };
}

/**
 * ทำตามแผน: dryRun = true (ค่าเริ่มต้น) ไม่เขียนอะไรเลย
 * ไม่ทับไฟล์ปลายทางที่ต่างกัน (conflict) และไม่มีการลบ/ย้ายต้นทาง ; หลังเขียนอ่านกลับมาเทียบ sha256 ทุกไฟล์
 */
export async function copyMedia({ items, storage, dryRun = true }) {
  const report = { dryRun, copied: 0, verified: 0, skippedSame: 0, conflicts: [], missing: [], failed: [] };
  for (const item of items) {
    if (item.status === "missing-source") report.missing.push(item.ref);
    else if (item.status === "conflict") report.conflicts.push(item.ref);
    else if (item.status === "same") report.skippedSame += 1;
    else if (!dryRun) {
      const body = await storage.download(item.source);
      if (body === null || sha256(body) !== item.sha256) {
        report.failed.push({ ref: item.ref, reason: "ต้นทางเปลี่ยนระหว่างคัดลอก" });
        continue;
      }
      await storage.upload(item.dest, body, "text/plain");
      report.copied += 1;
      const back = await storage.download(item.dest);
      if (back !== null && sha256(back) === item.sha256) report.verified += 1;
      else report.failed.push({ ref: item.ref, reason: "อ่านกลับมาไม่ตรง" });
    }
  }
  report.ok = report.conflicts.length === 0 && report.missing.length === 0 && report.failed.length === 0;
  return report;
}

/**
 * ตรวจหลังคัดลอก: ทุกแถวตาราง media (legacy_ref, storage_path) ต้องมีไฟล์ปลายทางที่เนื้อหาเหมือนต้นทางทุกไบต์
 * dbRows = ผลของ  select legacy_ref, storage_path from <schema>.media where garage_id = '<id>'
 */
export async function verifyMedia({ doc, ownerKey, legacyKeys = [], garageId, storage, dbRows }) {
  const problems = [];
  const plan = await planMediaCopy({ doc, ownerKey, legacyKeys, garageId, storage });
  const byRef = new Map(dbRows.map((r) => [r.legacy_ref, r.storage_path]));
  for (const item of plan) {
    const dbPath = byRef.get(item.ref);
    if (dbPath === undefined) problems.push(`${item.ref}: ไม่มีแถวในตาราง media`);
    else if (dbPath !== item.dest) problems.push(`${item.ref}: path ในตาราง (${dbPath}) ไม่ตรงที่คำนวณ (${item.dest})`);
    if (item.status === "missing-source") problems.push(`${item.ref}: ไม่พบไฟล์ต้นทาง`);
    else if (item.status === "copy") problems.push(`${item.ref}: ยังไม่มีไฟล์ปลายทาง ${item.dest}`);
    else if (item.status === "conflict") problems.push(`${item.ref}: ไฟล์ปลายทางต่างจากต้นทาง`);
  }
  for (const [ref] of byRef) if (!plan.some((p) => p.ref === ref)) problems.push(`${ref}: อยู่ในตาราง media แต่ไม่มีใน garage.json`);
  return { ok: problems.length === 0, checked: plan.length, problems };
}
