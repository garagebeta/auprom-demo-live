import { claimDueAmount, todayIso } from "./format";
import { laborTotal } from "./labor";
import { partBoughtTotal } from "./parts";
import { chargeRows, chargeTotal } from "./side-charges";
import { normalizeSeverity } from "./damage";
import type { ClaimPart, ClaimPaymentStatus, InsuranceClaim, Job, MoneyNote } from "./types";
import { CLAIM_PAYMENT_STATUSES } from "./types";
import { createId } from "./utils";

export { CLAIM_PAYMENT_STATUSES };

export function normalizeMoneyNotes(raw: unknown): MoneyNote[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, index) => {
    const row = item && typeof item === "object" ? (item as Partial<MoneyNote>) : {};
    return {
      id: typeof row.id === "string" && row.id ? row.id : `note-${index}`,
      label: typeof row.label === "string" ? row.label : "",
      amount: Number(row.amount) || 0,
      collectedAt: typeof row.collectedAt === "string" ? row.collectedAt : "",
    };
  });
}

export function normalizeClaimParts(raw: unknown): ClaimPart[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, index) => {
    const row = item && typeof item === "object" ? (item as Partial<ClaimPart>) : {};
    return {
      id: typeof row.id === "string" && row.id ? row.id : `part-${index}`,
      area: typeof row.area === "string" ? row.area : "",
      severity: normalizeSeverity(row.severity),
    };
  });
}

export function notesTotal(lines: MoneyNote[] | undefined): number {
  return (lines ?? []).reduce((sum, line) => sum + (Number(line.amount) || 0), 0);
}

export function emptyClaim(partial: Partial<InsuranceClaim> = {}): InsuranceClaim {
  return {
    id: partial.id ?? createId(),
    title: partial.title ?? "เคลมรถประกัน",
    claimNumber: partial.claimNumber ?? "",
    insuranceCompany: partial.insuranceCompany ?? "",
    costParts: partial.costParts ?? 0,
    costLabor: partial.costLabor ?? 0,
    costOther: partial.costOther ?? 0,
    costOtherNote: partial.costOtherNote ?? "",
    quotedPrice: partial.quotedPrice ?? 0,
    discount: partial.discount ?? 0,
    paidAmount: partial.paidAmount ?? 0,
    paymentStatus: partial.paymentStatus ?? "priced",
    paymentDueAt: partial.paymentDueAt ?? "",
    paidAt: partial.paidAt ?? "",
    approvedAt: partial.approvedAt ?? "",
    notes: partial.notes ?? "",
    extras: normalizeMoneyNotes(partial.extras),
    oldDamages: normalizeMoneyNotes(partial.oldDamages),
    charges: normalizeMoneyNotes(partial.charges),
    damages: normalizeClaimParts(partial.damages),
    album: (partial.album ?? []).filter((src) => src.length > 0 && !src.startsWith("data:")),
    ...emcsFieldsOf(partial),
  };
}

/** ช่องรายเคลมที่ ERP 1.03 เพิ่ม (docsSchema 1) */
export const EMCS_CLAIM_KEYS_V1 = [
  "damageLevel", "source", "eclaimNo", "notifyNo", "policyNo", "insuredName", "insurerBranch", "emcsStatus",
  "emcsCreatedAt", "emcsQuotedAt", "contactAt", "carInAt", "pickupAt", "repairDays", "deductible",
  "deductibleCollected", "lines", "lumps", "printedTotals", "comments", "damageNotes", "importedAt",
] as const;
/** ช่องรายเคลมที่ ERP 1.04 เพิ่ม (docsSchema 2): หลายเคลมต่อคัน */
export const EMCS_CLAIM_KEYS_V2 = ["emcsIntakeNo", "emcsImport"] as const;
export const EMCS_CLAIM_KEYS = [...EMCS_CLAIM_KEYS_V1, ...EMCS_CLAIM_KEYS_V2] as const;

function emcsFieldsOf(partial: Partial<InsuranceClaim>): Partial<InsuranceClaim> {
  const out: Partial<InsuranceClaim> = {};
  for (const k of EMCS_CLAIM_KEYS) if (partial[k] !== undefined) (out as Record<string, unknown>)[k] = partial[k];
  return out;
}

export function claimCost(
  claim: Pick<InsuranceClaim, "costParts" | "costLabor" | "costOther">,
): number {
  return (claim.costParts || 0) + (claim.costLabor || 0) + (claim.costOther || 0);
}

export function claimSideIncome(
  claim: Pick<InsuranceClaim, "extras" | "oldDamages" | "charges">,
): number {
  return chargeTotal(chargeRows(claim));
}

export function claimCharge(claim: Pick<InsuranceClaim, "quotedPrice" | "discount">): number {
  return Math.max(0, (claim.quotedPrice || 0) - (claim.discount || 0));
}

export function claimProfit(claim: InsuranceClaim): number {
  return (claim.paidAmount || 0) + claimSideIncome(claim) - claimCost(claim);
}

export function claimTitleLabel(title: string): string {
  const name = title.trim();
  if (name === "เคลมรถเรา" || name === "เคลมรถประกัน") return "เคลมรถประกัน";
  if (name === "เคลมคู่กรณี" || name === "เคลมรถคู่กรณี") return "เคลมรถคู่กรณี";
  return name || "ใบเคลม";
}

export function claimPaymentStatus(value: unknown): ClaimPaymentStatus {
  if (value === "paid") return "paid";
  if (value === "claimed" || value === "billed" || value === "approved" || value === "scheduled") return "claimed";
  return "priced";
}

export function claimOutstanding(claim: InsuranceClaim): number {
  return claimDueAmount(claim);
}

export function isClaimReceivable(claim: InsuranceClaim): boolean {
  return claim.paymentStatus === "claimed";
}

export function rollupClaims(claims: InsuranceClaim[]): Pick<
  Job,
  "costParts" | "costLabor" | "costOther" | "quotedPrice" | "discount" | "paidAmount" | "claimNumber" | "insuranceCompany"
> {
  const numbers = [...new Set(claims.map((c) => c.claimNumber.trim()).filter(Boolean))];
  const companies = [...new Set(claims.map((c) => c.insuranceCompany.trim()).filter(Boolean))];
  return {
    costParts: claims.reduce((s, c) => s + (c.costParts || 0), 0),
    costLabor: claims.reduce((s, c) => s + (c.costLabor || 0), 0),
    costOther: claims.reduce((s, c) => s + (c.costOther || 0), 0),
    quotedPrice: claims.reduce((s, c) => s + (c.quotedPrice || 0), 0),
    discount: claims.reduce((s, c) => s + (c.discount || 0), 0),
    paidAmount: claims.reduce((s, c) => s + (c.paidAmount || 0), 0),
    claimNumber: numbers.join(", "),
    insuranceCompany: companies[0] ?? "",
  };
}

export function applyClaims(job: Job, claims: InsuranceClaim[]): Job {
  if (job.jobType !== "insurance") return { ...job, claims: [] };
  if (claims.length === 0) return { ...job, claims: [] };
  const rolled = rollupClaims(claims);
  const fromLines = Array.isArray(job.partLines) ? partBoughtTotal(job.partLines) : null;
  const partsFromDamage = (job.damages ?? []).reduce((sum, d) => sum + (d.partCost || 0), 0);
  const laborFromDept = laborTotal(job.laborLines);
  return {
    ...job,
    claims,
    ...rolled,
    costParts:
      fromLines != null
        ? fromLines
        : job.costPartsManual
          ? job.costParts
          : partsFromDamage > 0
            ? partsFromDamage
            : rolled.costParts,
    costLabor: job.costLaborManual ? job.costLabor : laborFromDept > 0 ? laborFromDept : rolled.costLabor,
  };
}

export function jobClaims(job: Job): InsuranceClaim[] {
  return Array.isArray(job.claims) ? job.claims : [];
}

export type ClaimRow = { job: Job; claim: InsuranceClaim };

export function flattenClaims(jobs: Job[]): ClaimRow[] {
  const out: ClaimRow[] = [];
  for (const job of jobs) {
    if (job.jobType !== "insurance") continue;
    for (const claim of jobClaims(job)) out.push({ job, claim });
  }
  return out;
}

export function insuranceReceivable(jobs: Job[]): number {
  return flattenClaims(jobs).reduce((s, r) => s + claimOutstanding(r.claim), 0);
}

export function paymentDueClaims(jobs: Job[], today = todayIso()): ClaimRow[] {
  return flattenClaims(jobs)
    .filter((r) => r.claim.paymentDueAt && isClaimReceivable(r.claim))
    .sort((a, b) => {
      const ao = a.claim.paymentDueAt < today ? 0 : 1;
      const bo = b.claim.paymentDueAt < today ? 0 : 1;
      if (ao !== bo) return ao - bo;
      return a.claim.paymentDueAt.localeCompare(b.claim.paymentDueAt);
    });
}

export function patchClaimStatus(claim: InsuranceClaim, status: ClaimPaymentStatus): InsuranceClaim {
  return { ...claim, paymentStatus: status };
}
