import { shopFolder, type ShopOwner } from "@/lib/garage-cloud.server";
import { QC_STATUS_LABEL, STATUS_LABEL, TYPE_LABEL } from "@/lib/constants";
import { clientIp } from "@/lib/client-ip.server";
import { baht } from "@/lib/format";
import {
  bangkokMonth,
  cloudMoveCount,
  type HistoryActor,
  type HistoryChange,
  type HistoryEntry,
  type HistoryKind,
  roleOfName,
} from "@/lib/history";
import { storageCreate, storageDownload, storageList } from "@/lib/object-storage.server";
import { mtAppendHistory, mtEnabled, mtReadHistory } from "@/lib/mt/mt-db.server";
import { monthRangeBangkok, planHistoryEntries } from "@/lib/mt/history-plan";
import { historyScope } from "@/lib/mt/history-scope";
import type { Customer, Job, ShopInfo } from "@/lib/types";
import type { GarageBlob } from "@/lib/garage-cloud.server";

const MONEY_PAY_LABEL: Record<string, string> = {
  due: "ค้างชำระ",
  paid: "ชำระแล้ว",
  partial: "ชำระไม่ครบ",
};

export function resolveActor(shop: ShopInfo, hint: { staffName?: string; deviceLabel?: string }, email: string | null): HistoryActor {
  const staffName = (hint.staffName || "").trim().slice(0, 80);
  const role = roleOfName(shop, staffName);
  return {
    email: (email || "").slice(0, 120),
    staffName,
    role,
    deviceLabel: (hint.deviceLabel || "").trim().slice(0, 80),
    ip: clientIp(),
  };
}

export function jobActor(actor: HistoryActor): { email: string; staffName: string; role: string; deviceLabel: string } {
  return {
    email: actor.email,
    staffName: actor.staffName,
    role: actor.role,
    deviceLabel: actor.deviceLabel,
  };
}

function crewOf(job: Job): string[] {
  const names = new Set<string>();
  if (job.mechanic?.trim()) names.add(job.mechanic.trim());
  if (job.qcBy?.trim()) names.add(job.qcBy.trim());
  for (const line of job.laborLines ?? []) {
    for (const name of line.names ?? []) {
      if (name.trim()) names.add(name.trim());
    }
  }
  return [...names].slice(0, 20);
}

function photoSignature(job: Job): string {
  const refs: string[] = [];
  const push = (list?: string[]) => {
    for (const src of list ?? []) if (src) refs.push(src);
  };
  push(job.album);
  push(job.afterAlbum);
  push(job.partsAlbum);
  for (const row of job.damages ?? []) push(row.photos);
  for (const claim of job.claims ?? []) push(claim.album);
  for (const doc of job.docs ?? []) if (doc.dataUrl) refs.push(doc.dataUrl);
  return refs.join("\n");
}

function refsOf(job: Job): string[] {
  return photoSignature(job).split("\n").filter(Boolean);
}

function photoCount(job: Job): number {
  let count = (job.album?.length ?? 0) + (job.afterAlbum?.length ?? 0) + (job.partsAlbum?.length ?? 0);
  for (const row of job.damages ?? []) count += row.photos?.length ?? 0;
  for (const claim of job.claims ?? []) count += claim.album?.length ?? 0;
  for (const doc of job.docs ?? []) if (doc.dataUrl) count += 1;
  return count;
}

function qcDigest(job: Job): string {
  const items = job.qcItems ?? [];
  const pass = items.filter((item) => item.result === "ok").length;
  const fail = items.filter((item) => item.result === "fail").length;
  return `${QC_STATUS_LABEL[job.qcStatus] || job.qcStatus} · ผ่าน ${pass} ไม่ผ่าน ${fail}`;
}

function money(value: number): string {
  return baht(Number.isFinite(value) ? value : 0);
}

function clip(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 80);
}

function entryId(): string {
  return `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function pushChange(changes: HistoryChange[], field: string, label: string, from: string, to: string, kind: HistoryKind) {
  if (from === to) return;
  changes.push({ field, label, from: clip(from), to: clip(to), kind });
}

export function diffJob(prev: Job, next: Job, customers: Customer[]): HistoryChange[] {
  const changes: HistoryChange[] = [];
  const customer = (id: string) => customers.find((item) => item.id === id)?.name || (id ? "ลูกค้า" : "");
  pushChange(changes, "status", "สถานะ", STATUS_LABEL[prev.status] || prev.status, STATUS_LABEL[next.status] || next.status, "status");
  pushChange(changes, "plate", "ทะเบียน", prev.plate, next.plate, "vehicle");
  pushChange(changes, "brand", "ยี่ห้อ", prev.brand, next.brand, "vehicle");
  pushChange(changes, "model", "รุ่น", prev.model, next.model, "vehicle");
  pushChange(changes, "year", "ปี", prev.year, next.year, "vehicle");
  pushChange(changes, "color", "สี", prev.color, next.color, "vehicle");
  pushChange(changes, "mileage", "เลขไมล์", prev.mileage, next.mileage, "vehicle");
  pushChange(changes, "customer", "ลูกค้า", customer(prev.customerId), customer(next.customerId), "vehicle");
  pushChange(changes, "jobType", "ประเภทงาน", TYPE_LABEL[prev.jobType] || prev.jobType, TYPE_LABEL[next.jobType] || next.jobType, "vehicle");
  pushChange(changes, "insurance", "บริษัทประกัน", prev.insuranceCompany, next.insuranceCompany, "vehicle");
  pushChange(changes, "advisor", "ที่ปรึกษา", prev.advisor, next.advisor, "vehicle");
  pushChange(changes, "mechanic", "ช่าง", prev.mechanic, next.mechanic, "vehicle");
  pushChange(changes, "quoted", "ราคาเสนอ", money(prev.quotedPrice), money(next.quotedPrice), "money");
  pushChange(changes, "discount", "ส่วนลด", money(prev.discount), money(next.discount), "money");
  pushChange(changes, "paid", "รับเงิน", money(prev.paidAmount), money(next.paidAmount), "money");
  pushChange(changes, "approved", "ยอดอนุมัติ", money(prev.approvedAmount), money(next.approvedAmount), "money");
  pushChange(changes, "costParts", "ต้นทุนอะไหล่", money(prev.costParts), money(next.costParts), "money");
  pushChange(changes, "costLabor", "ค่าแรง", money(prev.costLabor), money(next.costLabor), "money");
  pushChange(changes, "costOther", "ต้นทุนอื่น", money(prev.costOther), money(next.costOther), "money");
  pushChange(changes, "pay", "สถานะการเงิน", MONEY_PAY_LABEL[prev.moneyPayStatus || ""] || "", MONEY_PAY_LABEL[next.moneyPayStatus || ""] || "", "money");
  pushChange(changes, "qc", "QC", qcDigest(prev), qcDigest(next), "qc");
  pushChange(changes, "qcBy", "ผู้ตรวจ", prev.qcBy, next.qcBy, "qc");
  pushChange(changes, "notes", "หมายเหตุ", prev.notes || "", next.notes || "", "other");
  pushChange(changes, "crew", "ทีมช่าง", crewOf(prev).join(", "), crewOf(next).join(", "), "other");
  const photosBefore = photoCount(prev);
  const photosAfter = photoCount(next);
  const moved = cloudMoveCount(refsOf(prev), refsOf(next));
  if (moved > 0 && photosAfter <= photosBefore) {
    changes.push({
      field: "photos",
      label: "รูปภาพ",
      from: `${photosBefore} รูป`,
      to: `ย้ายรูปขึ้นคลาวด์ ${moved} รูป`,
      kind: "photo",
    });
  } else if (photosBefore !== photosAfter) {
    const delta = photosAfter - photosBefore;
    changes.push({
      field: "photos",
      label: "รูปภาพ",
      from: `${photosBefore} รูป`,
      to: delta > 0 ? `เพิ่มรูป ${delta} รูป` : `ลบรูป ${Math.abs(delta)} รูป`,
      kind: "photo",
    });
  } else if (photoSignature(prev) !== photoSignature(next)) {
    changes.push({
      field: "photos",
      label: "รูปภาพ",
      from: `${photosBefore} รูป`,
      to: "เปลี่ยนรูป",
      kind: "photo",
    });
  }
  if ((prev.damages?.length ?? 0) !== (next.damages?.length ?? 0)) {
    pushChange(changes, "damages", "จุดเสียหาย", `${prev.damages?.length ?? 0} จุด`, `${next.damages?.length ?? 0} จุด`, "other");
  }
  const photos = changes.filter((change) => change.kind === "photo");
  const rest = changes.filter((change) => change.kind !== "photo");
  return [...photos, ...rest].slice(0, 8);
}

export function historyEntry(job: Job, actor: HistoryActor, action: HistoryKind, changes: HistoryChange[]): HistoryEntry {
  return {
    id: entryId(),
    at: new Date().toISOString(),
    jobId: job.id,
    jobNumber: job.jobNumber || "",
    plate: job.plate || "",
    advisor: job.advisor || "",
    crew: crewOf(job),
    createdByName: job.createdBy?.staffName || "",
    actor,
    action,
    changes,
  };
}

export function createEntry(job: Job, actor: HistoryActor): HistoryEntry {
  return historyEntry(job, actor, "create", [
    { field: "job", label: "ใบงาน", from: "", to: clip(`${job.jobNumber} ${job.plate}`), kind: "create" },
  ]);
}

export function deleteEntry(job: Job, actor: HistoryActor): HistoryEntry {
  return historyEntry(job, actor, "delete", [
    { field: "job", label: "ใบงาน", from: clip(`${job.jobNumber} ${job.plate}`), to: "ลบใบงาน", kind: "delete" },
  ]);
}

function monthFolder(ownerKey: string, month: string): string {
  return `${shopFolder(ownerKey)}/history/${month}`;
}

/** โหมดฐานข้อมูล (หลายอู่): ประวัติเก็บในตาราง job_history (มี garage_id + RLS) แทนไฟล์ในที่เก็บ */
export function historyInDb(owner: ShopOwner): boolean {
  return mtEnabled() && !!owner.garageId;
}

export async function appendHistory(owner: ShopOwner, entry: HistoryEntry): Promise<void> {
  if (historyInDb(owner)) {
    await mtAppendHistory({ userId: owner.userId, email: owner.email }, owner.garageId!, entry);
    return;
  }
  // ไฟล์ละรายการ: Storage ไม่เคารพ If-Match ถ้าเขียนไฟล์เดือนทับกัน รายการที่มาก่อนจะหาย
  const folder = monthFolder(owner.ownerKey, bangkokMonth(new Date(entry.at)));
  let next = entry;
  let last = "เขียนประวัติไม่สำเร็จ";
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await storageCreate(`${folder}/${next.id}.json`, JSON.stringify(next));
      return;
    } catch (err) {
      last = err instanceof Error ? err.message : last;
      next = { ...next, id: entryId() };
    }
  }
  throw new Error(last);
}

export async function noteHistoryGap(owner: ShopOwner, jobId: string, message: string): Promise<void> {
  try {
    const id = entryId();
    await storageCreate(
      `${shopFolder(owner.ownerKey)}/history/gaps/${id}.json`,
      JSON.stringify({ id, at: new Date().toISOString(), jobId, message: message.slice(0, 180) }),
    );
  } catch (err) {
    console.error("history gap", jobId, err);
  }
}

function clipIp(value: unknown): string {
  if (typeof value !== "string") return "";
  const ip = value.trim().slice(0, 64);
  if (ip === "ไม่ทราบ") return ip;
  return /^[0-9a-fA-F:.]+$/.test(ip) ? ip : "";
}

function parseEntry(raw: string): HistoryEntry | null {
  try {
    const value = JSON.parse(raw) as HistoryEntry;
    if (!value || typeof value.id !== "string" || typeof value.jobId !== "string" || !Array.isArray(value.changes)) return null;
    const actor = value.actor ?? { email: "", staffName: "", role: "", deviceLabel: "" };
    return {
      ...value,
      advisor: value.advisor || "",
      crew: Array.isArray(value.crew) ? value.crew.filter((name) => typeof name === "string").slice(0, 20) : [],
      createdByName: typeof value.createdByName === "string" ? value.createdByName : "",
      actor: {
        email: String(actor.email || "").slice(0, 120),
        staffName: String(actor.staffName || "").slice(0, 80),
        role: String(actor.role || "").slice(0, 40),
        deviceLabel: String(actor.deviceLabel || "").slice(0, 80),
        ip: clipIp(actor.ip),
      },
      changes: value.changes.slice(0, 8).map((change) => ({
        field: String(change.field || "").slice(0, 40),
        label: String(change.label || "").slice(0, 40),
        from: String(change.from || "").slice(0, 80),
        to: String(change.to || "").slice(0, 80),
        kind: change.kind,
      })),
    };
  } catch {
    return null;
  }
}

export async function readHistoryMonth(owner: ShopOwner, month: string): Promise<HistoryEntry[]> {
  if (!/^\d{4}-\d{2}$/.test(month)) return [];
  if (!historyInDb(owner)) return readHistoryFiles(owner, month);
  const range = monthRangeBangkok(month);
  if (!range) return [];
  const rows = await mtReadHistory({ userId: owner.userId, email: owner.email }, owner.garageId!, range.from, range.to);
  const byId = new Map<string, HistoryEntry>();
  for (const row of rows) {
    const entry = parseEntry(JSON.stringify(row));
    if (entry) byId.set(entry.id, entry);
  }
  // รายการเก่าที่เคยเก็บเป็นไฟล์ (ก่อนย้ายมาเก็บในฐานข้อมูล) ยังแสดงต่อ — หน้าจอยังกรองตามบทบาท/ชื่อช่างเหมือนเดิม (canSeeHistory)
  try {
    for (const entry of await readHistoryFiles(owner, month)) if (!byId.has(entry.id)) byId.set(entry.id, entry);
  } catch (err) {
    console.error("history legacy files", err);
  }
  return [...byId.values()].sort((a, b) => b.at.localeCompare(a.at));
}

/**
 * โหมดฐานข้อมูล: บันทึกประวัติของ "ทุกการบันทึก" จากใบงานก่อน/หลัง (เรียกจาก writeBlob หลังบันทึกสำเร็จ)
 * ใหม่ = สร้าง, ต่าง = แก้ (เฉพาะที่ diffJob เห็น), หาย = ลบ ; ผู้แก้ = บัญชีที่ล็อกอิน (+ ชื่อช่าง/เครื่องที่ handler ส่งมา)
 * ไม่ throw: เขียนประวัติไม่ได้ต้องไม่ทำให้การบันทึกงานล้ม → จดช่องว่างไว้
 */
export async function recordSaveHistory(owner: ShopOwner, existing: GarageBlob | null | undefined, next: GarageBlob): Promise<number> {
  if (!historyInDb(owner) || !existing) return 0;
  let written = 0;
  try {
    const hint = historyScope()?.actorHint ?? {};
    const actor = resolveActor(existing.shop, hint, owner.email);
    const { entries, skipped } = planHistoryEntries(existing.jobs, next.jobs, {
      created: (job) => createEntry(job, actor),
      deleted: (job) => deleteEntry(job, actor),
      changed: (prev, job) => {
        const changes = diffJob(prev, job, next.customers);
        if (changes.length === 0) return null;
        const kind = changes.every((change) => change.kind === changes[0]?.kind) ? changes[0]!.kind : "other";
        return historyEntry(job, actor, kind, changes);
      },
    });
    for (const entry of entries) {
      try {
        await appendHistory(owner, entry);
        written += 1;
      } catch (err) {
        await noteHistoryGap(owner, entry.jobId, err instanceof Error ? err.message : "ประวัติไม่ถูกบันทึก");
      }
    }
    if (skipped > 0) await noteHistoryGap(owner, "", `บันทึกครั้งเดียวมีใบงานเปลี่ยนมาก: ข้ามประวัติ ${skipped} รายการ`);
  } catch (err) {
    console.error("history record", err);
    await noteHistoryGap(owner, "", err instanceof Error ? err.message : "ประวัติไม่ถูกบันทึก");
  }
  return written;
}

async function readHistoryFiles(owner: ShopOwner, month: string): Promise<HistoryEntry[]> {
  const prefix = `${monthFolder(owner.ownerKey, month)}/`;
  const names: string[] = [];
  for (let offset = 0; offset < 5000; offset += 1000) {
    const page = await storageList(prefix, 1000, offset);
    names.push(...page);
    if (page.length < 1000) break;
  }
  const files = names.map((name) => name.split("/").pop() || name).filter((name) => name.endsWith(".json"));
  const entries: HistoryEntry[] = [];
  let cursor = 0;
  async function worker() {
    while (cursor < files.length) {
      const name = files[cursor];
      cursor += 1;
      if (!name) continue;
      const raw = await storageDownload(`${prefix}${name}`);
      if (!raw) continue;
      const entry = parseEntry(raw);
      if (entry) entries.push(entry);
    }
  }
  await Promise.all(Array.from({ length: 6 }, () => worker()));
  return entries.sort((a, b) => b.at.localeCompare(a.at));
}

export function canSeeHistory(role: string, name: string, job: Job | undefined, entry: HistoryEntry): boolean {
  if (role === "shared" || role === "owner" || role === "creator" || role === "accountant" || role === "manager" || role === "clerk") return true;
  if (role === "mechanic") {
    if (job) return job.mechanic === name || job.qcBy === name || (job.laborLines ?? []).some((line) => (line.names ?? []).includes(name));
    return entry.crew.includes(name);
  }
  return false;
}

export function publicEntry(entry: HistoryEntry, showEmail: boolean): HistoryEntry {
  if (showEmail) return entry;
  return { ...entry, actor: { ...entry.actor, email: "" } };
}
