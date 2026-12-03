import { DAMAGE_AREAS } from "./constants";
import type { Damage, DamageSeverity, JobType } from "./types";

const LEGACY_SEVERITY: Record<string, DamageSeverity> = {
  A: "A",
  B: "B",
  C: "C",
  D: "D",
  minor: "A",
  moderate: "B",
  major: "C",
};

export function normalizeSeverity(value: unknown): DamageSeverity {
  if (typeof value === "string" && value in LEGACY_SEVERITY) return LEGACY_SEVERITY[value];
  return "B";
}

export function damageAreaLabel(d: { area?: string; areaCustom?: string }): string {
  const area = (d.area ?? "").trim();
  if (area === "อื่นๆ") return (d.areaCustom ?? "").trim() || "อื่นๆ";
  return area || "—";
}

export function supplyLabel(d: { supplyShop?: boolean; supplyInsurance?: boolean }): string {
  const bits: string[] = [];
  if (d.supplyShop) bits.push("อู่จัด");
  if (d.supplyInsurance) bits.push("ประกันจัด");
  return bits.length ? bits.join(" · ") : "ยังไม่ระบุผู้จัด";
}

export type DamageDraft = Omit<Damage, "id">;

export function emptyDamage(jobType: JobType = "cash"): DamageDraft {
  return {
    area: "",
    areaCustom: "",
    description: "",
    severity: "B",
    photos: [],
    supplyShop: jobType !== "insurance",
    supplyInsurance: jobType === "insurance",
    partCost: 0,
  };
}

export function damagePartOptions(extra: string[] = []): string[] {
  const base = DAMAGE_AREAS.filter((name) => name !== "อื่นๆ");
  for (const raw of extra) {
    const name = raw.trim();
    if (!name || name === "อื่นๆ" || base.includes(name)) continue;
    base.push(name);
  }
  return base;
}

export function normalizeDamage(raw: unknown, jobType: JobType = "cash"): Damage {
  const d = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const area = typeof d.area === "string" ? d.area.trim() : "";
  return {
    id: typeof d.id === "string" ? d.id : "",
    area: area || "อื่นๆ",
    areaCustom: typeof d.areaCustom === "string" ? d.areaCustom : "",
    description: typeof d.description === "string" ? d.description : "",
    severity: normalizeSeverity(d.severity),
    photos: Array.isArray(d.photos) ? d.photos.filter((p): p is string => typeof p === "string") : [],
    supplyShop: typeof d.supplyShop === "boolean" ? d.supplyShop : jobType !== "insurance",
    supplyInsurance: typeof d.supplyInsurance === "boolean" ? d.supplyInsurance : jobType === "insurance",
    partCost: Number(d.partCost) || 0,
    claimId: typeof d.claimId === "string" ? d.claimId : "",
  };
}
