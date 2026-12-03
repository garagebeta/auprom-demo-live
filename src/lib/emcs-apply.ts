/**
 * ERP 1.04: วาง EMCS ลงเคลมที่เลือก (หลายเคลมต่อคัน) + ย้อนกลับรายเคลม
 * ฟังก์ชันล้วน ไม่แตะ store — ทดสอบได้ใน node
 */
import { EMCS_CLAIM_KEYS as EMCS_CLAIM_KEYS_ALL, emptyClaim, jobClaims } from "./claims";
import { claimTotals } from "./claim-totals";
import { type EmcsClaim, emcsClaimFields, normPlate } from "./emcs";
import { normalizePlate } from "./format";
import { chargeRows } from "./side-charges";
import { mergeTombstones } from "./emcs-tombstones";
import type { EmcsImportRecord, EmcsTombstone, InsuranceClaim, Job, PartLine } from "./types";
import { createId } from "./utils";

const money = (n: number) => n.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const r2 = (n: number) => Math.round(n * 100) / 100;

/** "new" = เพิ่มเคลมใหม่ / claimId = วางลงเคลมนั้น */
export type EmcsTarget = "new" | string;

const sameNo = (a?: string, b?: string) => Boolean(a && b && a.trim().toUpperCase() === b.trim().toUpperCase());

/** เคลมนี้ยังว่าง (ไม่มีเลขเคลม ไม่มีรายการ EMCS ไม่มียอด) — ใช้เป็นที่วางได้โดยไม่ต้องสร้างใหม่ */
export function isBlankClaim(c: InsuranceClaim): boolean {
  return !c.claimNumber?.trim() && !c.eclaimNo && !(c.lines ?? []).length && !(c.paidAmount || 0) && !(c.quotedPrice || 0) && c.source !== "emcs";
}

/** เลือกเคลมให้อัตโนมัติ: เลขเคลม/E-Claim ตรง → เคลมนั้น; ไม่ตรงเลย → เคลมว่างใบแรก; ไม่มี → เคลมใหม่ */
export function autoTarget(job: Job, c: EmcsClaim): { target: EmcsTarget; why: "match" | "blank" | "new" } {
  const claims = jobClaims(job);
  const hit = claims.find((x) => sameNo(x.eclaimNo, c.eclaim) || sameNo(x.claimNumber, c.claimNo));
  if (hit) return { target: hit.id, why: "match" };
  const blank = claims.find(isBlankClaim);
  if (blank) return { target: blank.id, why: "blank" };
  return { target: "new", why: "new" };
}

/** ช่องที่ไม่ตรงก่อนกรอก: ทะเบียน (เทียบกับใบงาน) และเลขเคลม (เทียบกับเคลมปลายทางเท่านั้น) */
export function emcsMismatch(job: Job, c: EmcsClaim, target: EmcsTarget): string[] {
  const out: string[] = [];
  if (job.plate && c.plate && normPlate(job.plate) !== normPlate(c.plate)) out.push("ทะเบียน");
  if (target !== "new") {
    const claims = jobClaims(job);
    const t = claims.find((x) => x.id === target);
    // เคลมแรกของงานเก่าอาจมีเลขเคลมเก็บที่ระดับใบงาน
    const no = t?.claimNumber || (claims[0]?.id === target ? job.claimNumber : "") || "";
    if (no && c.claimNo && no.trim() !== c.claimNo.trim()) out.push("เลขเคลม");
    if (t?.eclaimNo && c.eclaim && t.eclaimNo !== c.eclaim) out.push("E-Claim");
  }
  return out;
}

type PrevSnapshot = {
  v: 2;
  claimId: string;
  /** เคลมก่อนวาง; null = เคลมนี้สร้างใหม่ตอนวาง (ย้อนกลับ = ลบเคลม) */
  claim: InsuranceClaim | null;
  job: Partial<Record<keyof Job, unknown>>;
  intakeKeys: string[];
  intakeBefore: Record<string, unknown>;
  partLinesRemoved: PartLine[];
};

function claimsPaidSum(claims: InsuranceClaim[]): number {
  return r2(claims.reduce((s, c) => s + (Number(c.paidAmount) || 0), 0));
}

export function buildEmcsPatch(job: Job, c: EmcsClaim, target: EmcsTarget, now = new Date().toISOString()): {
  patch: Partial<Job>;
  filled: string[];
  claimId: string;
  record: EmcsImportRecord;
} {
  const filled: string[] = [];
  const patch: Partial<Job> = {};
  const prevJob: PrevSnapshot["job"] = {};
  const claims = jobClaims(job);
  const idx = target === "new" ? -1 : claims.findIndex((x) => x.id === target);
  const base = idx >= 0 ? claims[idx] : emptyClaim({ title: claims.length === 0 ? "เคลมรถประกัน" : `เคลมที่ ${claims.length + 1}`, insuranceCompany: "" });
  const primary = idx === 0 || claims.length === 0; // เคลมแรกของคัน: ข้อมูลระดับใบงาน (เลขเคลม/บริษัท) ตามเคลมนี้ เหมือน 1.03
  const fields = emcsClaimFields(c);

  const set = <K extends keyof Job>(k: K, v: Job[K], label: string, onlyIfEmpty = false) => {
    if (v === undefined || v === "" || v === job[k]) return;
    if (onlyIfEmpty && job[k] !== undefined && job[k] !== "" && job[k] !== null) return;
    prevJob[k] = job[k] ?? "";
    patch[k] = v;
    filled.push(label);
  };
  // ข้อมูลรถ: เคลมแรกทับได้ (เหมือน 1.03) เคลมถัดไปเติมเฉพาะช่องที่ว่าง
  set("plate", normalizePlate(c.plate), "ทะเบียน", !primary);
  set("brand", c.brand, "ยี่ห้อ", !primary);
  set("model", c.model, "รุ่น", !primary);
  set("variant", c.variant, "แบบ", !primary);
  set("vin", c.vin, "เลขตัวถัง", !primary);
  set("jobType", "insurance", "ประเภทงาน (ประกัน)");
  if (primary) {
    set("insuranceCompany", fields.insuranceCompany ?? "", "บริษัทประกัน");
    set("claimNumber", c.claimNo, "เลขเคลม");
  }
  if (!job.promisedAt && fields.pickupAt) set("promisedAt", fields.pickupAt, "วันนัดส่งรถ (จากวันอู่นัดรับรถ)");

  // ใบรับรถ: จังหวัดทะเบียน (ครั้งเดียวต่อคัน) + เลขใบรับรถ EMCS (เก็บรายเคลม; เคลมแรกเก็บที่ใบงานด้วยเพื่อให้ 1.03 อ่านได้)
  const intakeRef = (c.header["เคลมที่สร้างจากใบรับรถ"] ?? "").trim();
  const intakeBefore = (job.intake ?? {}) as Record<string, unknown>;
  const intakeAdd: Record<string, unknown> = {};
  if (c.province && !job.intake?.plateProvince) intakeAdd.plateProvince = c.province;
  if (primary && intakeRef && !job.intake?.emcsIntakeNo) intakeAdd.emcsIntakeNo = intakeRef;
  if (Object.keys(intakeAdd).length) {
    patch.intake = { ...(job.intake ?? {}), ...intakeAdd } as Job["intake"];
    filled.push("ใบรับรถ: จังหวัดทะเบียน / เลขใบรับรถ EMCS");
  }

  const merged: InsuranceClaim = { ...base, ...fields, damageLevel: base.damageLevel ?? "", ...(intakeRef ? { emcsIntakeNo: intakeRef } : {}) };
  delete merged.emcsImport;
  const tot = claimTotals(merged);
  const ded = merged.deductibleCollected ? (merged.deductible?.insurer || merged.deductible?.garage || 0) : 0;
  if (ded) {
    merged.charges = chargeRows(base).map((r) => (r.label === "ค่า EX" ? { ...r, amount: ded } : r));
    merged.extras = [];
    merged.oldDamages = [];
    filled.push(`ค่าเสียหายส่วนแรก (ค่า EX) เรียกเก็บลูกค้า ${money(ded)} บาท`);
  }
  merged.quotedPrice = tot.garage.net;
  merged.paidAmount = tot.insurer.net;
  const nextClaims = idx >= 0 ? claims.map((x, i) => (i === idx ? merged : x)) : [...claims, merged];

  // ยอดอนุมัติทั้งคัน = รวมยอดอนุมัติทุกเคลม — ปรับเฉพาะเมื่อยังว่างหรือยังเท่ากับยอดรวมเดิม (ไม่ทับยอดที่กรอกเอง)
  const before = Number(job.approvedAmount) || 0;
  const autoBefore = before === 0 || Math.abs(before - claimsPaidSum(claims)) < 0.005;
  const sum = claimsPaidSum(nextClaims);
  if (autoBefore && Math.abs(sum - before) >= 0.005) {
    prevJob.approvedAmount = before;
    patch.approvedAmount = sum;
  } else if (!autoBefore) {
    filled.push(`ยอดอนุมัติทั้งคันกรอกเองไว้ ${money(before)} — ไม่ได้เปลี่ยน (รวมทุกเคลม ${money(sum)})`);
  }
  filled.push(
    "ใบเคลม: เลขเคลม · บริษัท · E-Claim · เลขรับแจ้ง · กรมธรรม์ · ผู้เอาประกัน · สาขาประกัน · สถานะ EMCS · วันที่ติดต่อ/รับรถ/นัดรับ/จำนวนวัน · ค่าเสียหายส่วนแรก · ราคาอู่เสนอ · ประกันอนุมัติ · ความคิดเห็น · ลักษณะความเสียหาย",
    `รายการ ${fields.lines?.length ?? 0} บรรทัด (ค่าแรง ${c.labor.length} · อะไหล่ ${c.parts.length} · อื่นๆ ${c.other.length})`,
  );

  // ตารางอะไหล่ของใบงาน: เพิ่มเฉพาะของเคลมนี้; วางซ้ำเคลมเดิมจะแทนแถวที่วางครั้งก่อนของเคลมนี้เท่านั้น
  const owned = new Set(base.emcsImport?.partLineIds ?? []);
  const legacyOwned = primary && claims.length <= 1 && job.emcsImport && !base.emcsImport; // 1.03 วางครั้งเดียวแทนทั้งตาราง
  const current = job.partLines ?? [];
  const removed = current.filter((p) => owned.has(p.id) || legacyOwned);
  const kept = current.filter((p) => !(owned.has(p.id) || legacyOwned));
  const multi = nextClaims.length > 1;
  const tag = multi ? ` · เคลม ${c.claimNo || c.eclaim}` : "";
  const added: PartLine[] = c.parts.map((p) => ({ id: createId(), name: `${p.item}${p.partNo ? ` (${p.partNo})` : ""}${tag}`, approved: p.approved, bought: 0 }));
  if (added.length || removed.length) {
    patch.partLines = [...kept, ...added];
    if (added.length) filled.push(`ตารางอะไหล่ของใบงาน ${added.length} รายการ`);
  }

  const snapshot: PrevSnapshot = {
    v: 2,
    claimId: merged.id,
    claim: idx >= 0 ? stripImport(base) : null,
    job: prevJob,
    intakeKeys: Object.keys(intakeAdd),
    intakeBefore,
    partLinesRemoved: removed,
  };
  const record: EmcsImportRecord = { importedAt: now, source: c.source, filled, prev: JSON.stringify(snapshot), partLineIds: added.map((p) => p.id), afterSig: manualSig(merged) };
  merged.emcsImport = record;
  patch.claims = nextClaims;
  // งานที่ 1.03 วางไว้ (job.emcsImport) แล้ววางทับเคลมเดียวกัน: ย้ายมาเก็บรายเคลม
  if (job.emcsImport && legacyOwned) patch.emcsImport = undefined;
  return { patch, filled, claimId: merged.id, record };
}

function stripImport(c: InsuranceClaim): InsuranceClaim {
  const o = { ...c };
  delete o.emcsImport;
  return o;
}

/** ย้อนกลับการวาง EMCS ของเคลมนี้ — แตะเฉพาะเคลมนี้ ช่องที่การวางเปลี่ยน และแถวอะไหล่ที่การวางเพิ่ม */
export function undoEmcsPatch(job: Job, claimId: string): Partial<Job> | null {
  const claims = jobClaims(job);
  const claim = claims.find((c) => c.id === claimId);
  const rec = claim?.emcsImport;
  if (!claim || !rec) return null;
  let snap: PrevSnapshot;
  try { snap = JSON.parse(rec.prev) as PrevSnapshot; } catch { return null; }
  const patch: Partial<Job> = {};
  for (const [k, v] of Object.entries(snap.job ?? {})) (patch as Record<string, unknown>)[k] = v;
  const restored = snap.claim ? { ...snap.claim, damageLevel: claim.damageLevel ?? snap.claim.damageLevel } : null;
  const nextClaims = restored ? claims.map((c) => (c.id === claimId ? restored : c)) : claims.filter((c) => c.id !== claimId);
  patch.claims = nextClaims;
  if (snap.intakeKeys?.length) {
    const now: Record<string, unknown> = { ...(job.intake ?? {}) };
    for (const key of snap.intakeKeys) {
      if (snap.intakeBefore?.[key] === undefined) delete now[key];
      else now[key] = snap.intakeBefore[key];
    }
    patch.intake = Object.keys(now).length ? (now as Job["intake"]) : undefined;
  }
  const ids = new Set(rec.partLineIds ?? []);
  const lines = job.partLines ?? [];
  if (ids.size || snap.partLinesRemoved?.length) patch.partLines = [...lines.filter((p) => !ids.has(p.id)), ...(snap.partLinesRemoved ?? [])];
  patch.emcsTombstones = withTomb(job, {
    claimId, importedAt: claim.importedAt || rec.importedAt, claimRemoved: !restored,
    lineIds: (claim.lines ?? []).map((l) => l.id).filter((id) => !(restored?.lines ?? []).some((l) => l.id === id)),
    partLineIds: [...ids].filter((id) => !(snap.partLinesRemoved ?? []).some((p) => p.id === id)),
  });
  // ยอดอนุมัติทั้งคัน: ถ้ายังเป็นยอดรวมอัตโนมัติ ให้คำนวณใหม่จากเคลมที่เหลือ
  if ("approvedAmount" in (snap.job ?? {})) {
    const cur = Number(job.approvedAmount) || 0;
    const wasZero = (Number(snap.job.approvedAmount) || 0) === 0;
    if (Math.abs(cur - claimsPaidSum(claims)) < 0.005) patch.approvedAmount = remainingApproved(nextClaims, wasZero ? 0 : Number(snap.job.approvedAmount) || 0);
    else delete patch.approvedAmount; // มีคนแก้ยอดทั้งคันเองหลังวาง: ไม่แตะ
  }
  return patch;
}

/** ย้อนกลับของเดิมที่ ERP 1.03 วางไว้ (job.emcsImport, ลงเคลมแรก) โดยไม่ลบเคลมอื่นที่เพิ่มทีหลัง */
export function undoLegacyEmcs(job: Job): Partial<Job> | null {
  const record = job.emcsImport;
  if (!record) return null;
  let prev: Record<string, unknown> & { __intakeKeys?: string[] } = {};
  try { prev = JSON.parse(record.prev); } catch { prev = {}; }
  const restore: Record<string, unknown> = { ...prev };
  const intakeKeys = restore.__intakeKeys as string[] | undefined;
  delete restore.__intakeKeys;
  if ("intake" in restore) {
    const before = (restore.intake && typeof restore.intake === "object" ? restore.intake : {}) as Record<string, unknown>;
    if (Array.isArray(intakeKeys)) {
      const now: Record<string, unknown> = { ...(job.intake ?? {}) };
      for (const key of intakeKeys) {
        if (before[key] === undefined) delete now[key];
        else now[key] = before[key];
      }
      restore.intake = Object.keys(now).length ? now : undefined;
    } else restore.intake = Object.keys(before).length ? before : undefined;
  }
  if (Array.isArray(restore.claims)) {
    // 1.03 วางลงเคลมแรกเสมอ: คืนเฉพาะเคลมนั้น เคลมอื่นคงไว้
    const prevClaims = restore.claims as InsuranceClaim[];
    const claims = jobClaims(job);
    const firstId = claims[0]?.id;
    const old = prevClaims.find((c) => c.id === firstId);
    restore.claims = old ? claims.map((c) => (c.id === firstId ? old : c)) : claims.slice(1);
  }
  // ยอดอนุมัติทั้งคัน: ถ้ายังเป็นยอดรวมอัตโนมัติ และยังมีเคลม EMCS อื่นเหลือ ให้เป็นยอดของเคลมที่เหลือ
  if ("approvedAmount" in restore && Array.isArray(restore.claims)) {
    const cur = Number(job.approvedAmount) || 0;
    if (Math.abs(cur - claimsPaidSum(jobClaims(job))) < 0.005) restore.approvedAmount = remainingApproved(restore.claims as InsuranceClaim[], Number(restore.approvedAmount) || 0);
    else delete restore.approvedAmount;
  }
  // ร่องรอย: แถวที่การวาง 1.03 เพิ่ม และข้อมูล EMCS ของเคลมแรกชุดนี้ ห้ามฟื้น
  const claims = jobClaims(job);
  const first = claims[0];
  const restoredFirst = Array.isArray(restore.claims) ? (restore.claims as InsuranceClaim[]).find((c) => c.id === first?.id) : first;
  const prevParts = Array.isArray(prev.partLines) ? (prev.partLines as PartLine[]).map((p) => p.id) : [];
  const tomb = first ? withTomb(job, {
    claimId: first.id, importedAt: first.importedAt || "", claimRemoved: !restoredFirst,
    lineIds: (first.lines ?? []).map((l) => l.id).filter((id) => !(restoredFirst?.lines ?? []).some((l) => l.id === id)),
    partLineIds: Array.isArray(prev.partLines) ? (job.partLines ?? []).map((p) => p.id).filter((id) => !prevParts.includes(id)) : [],
  }, { claimId: first.id, importedAt: record.importedAt, claimRemoved: false, lineIds: [], partLineIds: [], legacy: true }) : job.emcsTombstones;
  return { ...(restore as Partial<Job>), emcsImport: undefined, emcsTombstones: tomb };
}

/** ช่องของเคลมที่การวาง EMCS ไม่ได้เป็นคนกรอก (หรือกรอกเฉพาะตอนวาง) — ถ้าเปลี่ยนหลังวาง = มีข้อมูลที่พนักงานกรอกเอง */
function manualSig(c: InsuranceClaim): string {
  return JSON.stringify({
    title: c.title ?? "", notes: c.notes ?? "", extras: c.extras ?? [], oldDamages: c.oldDamages ?? [], charges: c.charges ?? [],
    damages: c.damages ?? [], album: c.album ?? [], paymentStatus: c.paymentStatus ?? "priced", paymentDueAt: c.paymentDueAt ?? "",
    paidAt: c.paidAt ?? "", approvedAt: c.approvedAt ?? "", costOtherNote: c.costOtherNote ?? "",
  });
}

/** เคลมนี้มีข้อมูลที่พนักงานกรอกเองนอกเหนือจากที่การวางใส่ให้ไหม */
export function claimHasManualData(c: InsuranceClaim, record?: EmcsImportRecord): boolean {
  if (record?.afterSig) return manualSig(c) !== record.afterSig;
  // บันทึกเก่าที่ไม่มีลายเซ็น: ดูช่องที่การวางไม่เคยกรอก
  return Boolean(
    c.notes?.trim() || (c.extras ?? []).some((x) => x.amount) || (c.oldDamages ?? []).some((x) => x.amount) || (c.damages ?? []).length ||
    (c.album ?? []).length || (c.paymentStatus && c.paymentStatus !== "priced") || c.paymentDueAt || c.paidAt || c.approvedAt || c.costOtherNote?.trim(),
  );
}

function withTomb(job: Job, ...t: Array<Omit<EmcsTombstone, "at">>): EmcsTombstone[] {
  const at = new Date().toISOString();
  return mergeTombstones(job.emcsTombstones, t.map((x) => ({ ...x, at })));
}

/** สิ่งที่การลบจะทำ (แสดงในกล่องยืนยัน) */
export type EmcsDeletePlan = {
  claimId: string;
  index: number;
  removeClaim: boolean;
  reason: "created-untouched" | "created-with-manual" | "existing";
  lineCount: number;
  partRows: number;
  paidAmount: number;
  approvedAfter: number | null;
};

/**
 * ลบข้อมูล EMCS ของเคลมนี้ (ไม่ใช่ "ย้อนกลับ"):
 * - ลบรายการ EMCS ของเคลม + แถวในตารางอะไหล่ที่การวางเคลมนี้เพิ่ม + ยอดเงินที่มาจาก EMCS
 * - เคลมที่สร้างจากการวาง และยังไม่มีข้อมูลที่กรอกเอง → ลบทั้งเคลม; ไม่งั้นเก็บเคลมไว้ (เลขเคลม/บริษัท/ระดับความเสียหาย/ข้อมูลที่กรอกเองอยู่ครบ)
 * - ไม่แตะข้อมูลรถ/ใบรับรถของใบงาน และไม่แตะเคลมอื่น
 * - ยอดอนุมัติทั้งคัน (ถ้ายังเป็นยอดรวมอัตโนมัติ) = รวมยอดเคลม EMCS ที่เหลือ หรือค่าก่อนวางถ้าไม่เหลือ
 */
export function deleteEmcsPatch(job: Job, claimId: string): { patch: Partial<Job>; plan: EmcsDeletePlan } | null {
  const claims = jobClaims(job);
  const index = claims.findIndex((c) => c.id === claimId);
  const claim = claims[index];
  if (!claim || claim.source !== "emcs") return null;
  const legacy = !claim.emcsImport && index === 0 && !!job.emcsImport;
  const rec = claim.emcsImport ?? (legacy ? job.emcsImport : undefined);

  // ก่อนวาง: เคลมนี้มีอยู่แล้วไหม + ค่าเงินก่อนวาง + ยอดอนุมัติก่อนวาง
  let before: InsuranceClaim | null | undefined;
  let approvedBefore = 0;
  let addedParts: string[] = [];
  if (rec && !legacy) {
    try {
      const snap = JSON.parse(rec.prev) as PrevSnapshot;
      before = snap.claim;
      approvedBefore = Number(snap.job?.approvedAmount) || 0;
    } catch { before = undefined; }
    addedParts = rec.partLineIds ?? [];
  } else if (rec && legacy) {
    try {
      const prev = JSON.parse(rec.prev) as Record<string, unknown>;
      const prevClaims = Array.isArray(prev.claims) ? (prev.claims as InsuranceClaim[]) : [];
      before = prevClaims.find((c) => c.id === claim.id) ?? null;
      approvedBefore = Number(prev.approvedAmount) || 0;
      const prevParts = Array.isArray(prev.partLines) ? (prev.partLines as PartLine[]).map((p) => p.id) : null;
      addedParts = prevParts ? (job.partLines ?? []).map((p) => p.id).filter((id) => !prevParts.includes(id)) : [];
    } catch { before = undefined; }
  }
  const created = before === null;
  const manual = claimHasManualData(claim, rec);
  const removeClaim = created && !manual;

  let nextClaims: InsuranceClaim[];
  if (removeClaim) nextClaims = claims.filter((c) => c.id !== claimId);
  else {
    const kept: Record<string, unknown> = { ...claim };
    for (const k of EMCS_CLAIM_KEYS_ALL) if (k !== "damageLevel") delete kept[k];
    // ยอดเงินที่การวางตั้ง: กลับเป็นค่าก่อนวาง (เคลมเดิม) หรือ 0 (เคลมที่สร้างจากการวาง)
    for (const k of ["costParts", "costLabor", "costOther", "quotedPrice", "discount", "paidAmount"] as const) kept[k] = before ? before[k] ?? 0 : 0;
    // เคลมที่มีอยู่ก่อนวาง: เลขเคลม/บริษัทที่การวางเขียนทับ กลับเป็นของเดิม
    if (before) for (const k of ["claimNumber", "insuranceCompany", "title"] as const) kept[k] = before[k] ?? kept[k];
    // ค่า EX ที่การวางใส่ให้ (ถ้ายังไม่มีใครแก้) กลับเป็นค่าก่อนวาง
    if (rec?.afterSig) {
      const sig = JSON.parse(rec.afterSig) as { charges: unknown; extras: unknown; oldDamages: unknown };
      if (JSON.stringify(claim.charges ?? []) === JSON.stringify(sig.charges)) kept.charges = before?.charges ?? [];
      if (JSON.stringify(claim.extras ?? []) === JSON.stringify(sig.extras)) kept.extras = before?.extras ?? [];
      if (JSON.stringify(claim.oldDamages ?? []) === JSON.stringify(sig.oldDamages)) kept.oldDamages = before?.oldDamages ?? [];
    }
    nextClaims = claims.map((c) => (c.id === claimId ? (kept as InsuranceClaim) : c));
  }

  const patch: Partial<Job> = { claims: nextClaims };
  const dead = new Set(addedParts);
  const partRows = (job.partLines ?? []).filter((p) => dead.has(p.id)).length;
  if (partRows) patch.partLines = (job.partLines ?? []).filter((p) => !dead.has(p.id));
  if (legacy) patch.emcsImport = undefined;
  if (removeClaim && job.invoiceDocs?.[`insurer:${claimId}`]) {
    const docs = { ...job.invoiceDocs };
    delete docs[`insurer:${claimId}`];
    patch.invoiceDocs = docs;
  }
  let approvedAfter: number | null = null;
  const cur = Number(job.approvedAmount) || 0;
  if (Math.abs(cur - claimsPaidSum(claims)) < 0.005 || cur === 0) {
    approvedAfter = remainingApproved(nextClaims, approvedBefore);
    patch.approvedAmount = approvedAfter;
  }
  const tombs: Array<Omit<EmcsTombstone, "at">> = [{
    claimId, importedAt: claim.importedAt || rec?.importedAt || "", claimRemoved: removeClaim,
    lineIds: (claim.lines ?? []).map((l) => l.id), partLineIds: [...dead],
  }];
  if (legacy && rec) tombs.push({ claimId, importedAt: rec.importedAt, claimRemoved: false, lineIds: [], partLineIds: [], legacy: true });
  patch.emcsTombstones = withTomb(job, ...tombs);
  return {
    patch,
    plan: { claimId, index, removeClaim, reason: removeClaim ? "created-untouched" : created ? "created-with-manual" : "existing", lineCount: (claim.lines ?? []).length, partRows, paidAmount: Number(claim.paidAmount) || 0, approvedAfter },
  };
}

/** ยอดอนุมัติทั้งคันหลังย้อนกลับ/ลบ = รวมยอดอนุมัติของทุกเคลมที่เหลือ (ไม่เหลือเคลมเลย = ค่าก่อนวาง) */
function remainingApproved(claims: InsuranceClaim[], before: number): number {
  return claims.length ? claimsPaidSum(claims) : before;
}

/** เคลมที่มีข้อมูล EMCS + บันทึกการวาง (ของใหม่รายเคลม หรือของเดิม 1.03 ที่ผูกกับเคลมแรก) */
export function emcsClaimRecords(job: Job): Array<{ claim: InsuranceClaim; index: number; record?: EmcsImportRecord; legacy: boolean }> {
  const claims = jobClaims(job);
  return claims
    .map((claim, index) => {
      if (claim.emcsImport) return { claim, index, record: claim.emcsImport, legacy: false };
      if (index === 0 && job.emcsImport && claim.source === "emcs") return { claim, index, record: job.emcsImport, legacy: true };
      return { claim, index, record: undefined, legacy: false };
    })
    .filter((x) => x.claim.source === "emcs");
}

export function claimLabel(c: InsuranceClaim, index: number): string {
  return [`เคลม ${index + 1}`, c.insuranceCompany, c.claimNumber].filter(Boolean).join(" · ");
}
