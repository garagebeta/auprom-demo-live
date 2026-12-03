/**
 * ERP 1.04: ร่องรอยการลบ/ย้อนกลับข้อมูล EMCS (tombstones)
 * เซิร์ฟเวอร์เรียกทุกครั้งที่บันทึกใบงาน — ไม่ว่าเครื่องรุ่นไหน — เพื่อไม่ให้ข้อมูลที่ลบไปแล้วฟื้นกลับมา
 * เช่น เครื่อง 1.02/1.03 ที่เปิดหน้าใบงานค้างไว้ก่อนลบ แล้วกดบันทึกด้วยข้อมูลชุดเก่า
 * ฟังก์ชันล้วน ไม่แตะ store — ทดสอบได้ใน node
 */
import { applyClaims, EMCS_CLAIM_KEYS } from "./claims";
import type { EmcsTombstone, InsuranceClaim, Job } from "./types";

export const TOMBSTONE_LIMIT = 40;

/** ช่องเงินของเคลมที่การวาง EMCS ตั้งค่าให้ (ข้อมูลค้างจากเครื่องเก่าต้องไม่ทับค่าหลังลบ) */
const CLAIM_MONEY_KEYS = ["costParts", "costLabor", "costOther", "quotedPrice", "discount", "paidAmount", "charges", "extras", "oldDamages"] as const;

const tombKey = (t: EmcsTombstone) => `${t.claimId}|${t.importedAt}|${t.legacy ? 1 : 0}`;

export function mergeTombstones(a?: EmcsTombstone[], b?: EmcsTombstone[]): EmcsTombstone[] {
  const map = new Map<string, EmcsTombstone>();
  for (const t of [...(a ?? []), ...(b ?? [])]) {
    if (!t || !t.claimId) continue;
    const k = tombKey(t);
    const old = map.get(k);
    map.set(k, old ? { ...old, claimRemoved: old.claimRemoved || t.claimRemoved, lineIds: [...new Set([...old.lineIds, ...t.lineIds])], partLineIds: [...new Set([...old.partLineIds, ...t.partLineIds])] } : t);
  }
  return [...map.values()].sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0)).slice(-TOMBSTONE_LIMIT);
}

type JobLike = Pick<Job, "claims" | "partLines" | "emcsImport" | "invoiceDocs" | "emcsTombstones" | "approvedAmount" | "jobType"> & Record<string, unknown>;

/** ตัดข้อมูลที่ถูกลบออกจากใบงานที่กำลังจะบันทึก; prev = ใบงานที่เก็บอยู่บนเซิร์ฟเวอร์ (ถ้ามี) */
export function applyEmcsTombstones<T extends JobLike>(next: T, prev?: JobLike): { job: T; changed: string[] } {
  const tombs = mergeTombstones(prev?.emcsTombstones, next.emcsTombstones);
  if (!tombs.length) return { job: next, changed: [] };
  const changed: string[] = [];
  const removedClaims = new Set(tombs.filter((t) => t.claimRemoved).map((t) => t.claimId));
  const deadParts = new Set(tombs.flatMap((t) => t.partLineIds));
  const out: Record<string, unknown> = { ...next, emcsTombstones: tombs };

  const claims: InsuranceClaim[] = [];
  for (const c of next.claims ?? []) {
    if (removedClaims.has(c.id)) { changed.push(`claim ${c.id}`); continue; }
    let claim = c;
    // id รายการ EMCS ซ้ำกันได้ระหว่างการวาง (emcs-l1 …) จึงไม่ตัดตาม id
    // ตัดเฉพาะเมื่อเคลมที่ส่งมายังเป็นข้อมูลชุดที่ลบไปแล้ว (importedAt เดียวกัน) — ดูด้านล่าง
    // เคลมที่เก็บไว้ แต่เครื่องที่ส่งมายังถือข้อมูล EMCS ชุดที่ลบไปแล้ว: ใช้ค่าหลังลบที่อยู่บนเซิร์ฟเวอร์
    const stale = tombs.find((t) => !t.legacy && !t.claimRemoved && t.claimId === c.id && t.importedAt && c.importedAt === t.importedAt);
    if (stale) {
      const old = prev?.claims?.find((x) => x.id === c.id);
      if (!old || old.importedAt !== stale.importedAt) {
        const fixed: Record<string, unknown> = { ...claim };
        for (const k of [...EMCS_CLAIM_KEYS, ...CLAIM_MONEY_KEYS]) {
          if (k === "damageLevel") continue;
          if (old && (old as Record<string, unknown>)[k] !== undefined) fixed[k] = (old as Record<string, unknown>)[k];
          else if ((EMCS_CLAIM_KEYS as readonly string[]).includes(k)) delete fixed[k];
        }
        claim = fixed as InsuranceClaim;
        changed.push(`stale emcs ${c.id}`);
      }
    }
    claims.push(claim);
  }
  out.claims = claims;

  const parts = next.partLines ?? [];
  if (parts.some((p) => deadParts.has(p.id))) {
    out.partLines = parts.filter((p) => !deadParts.has(p.id));
    changed.push("partLines");
  }
  if (next.emcsImport && tombs.some((t) => t.legacy && t.importedAt === next.emcsImport?.importedAt)) {
    out.emcsImport = undefined;
    changed.push("legacy emcsImport");
  }
  if (next.invoiceDocs) {
    const docs = { ...next.invoiceDocs };
    let cut = false;
    for (const id of removedClaims) if (docs[`insurer:${id}`]) { delete docs[`insurer:${id}`]; cut = true; }
    if (cut) { out.invoiceDocs = docs; changed.push("invoiceDocs"); }
  }
  if (!changed.length) return { job: out as T, changed };
  // ยอดรวมของใบงานคำนวณใหม่จากเคลมที่เหลือ; ยอดอนุมัติทั้งคันใช้ค่าหลังลบที่อยู่บนเซิร์ฟเวอร์
  let job = out as unknown as Job;
  if (job.jobType === "insurance" && claims.length) job = applyClaims(job, claims);
  if (prev && typeof prev.approvedAmount === "number") job = { ...job, approvedAmount: prev.approvedAmount };
  return { job: job as unknown as T, changed };
}
