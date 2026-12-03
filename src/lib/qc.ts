import { PRE_QC_DEFAULTS, QC_CHECKLIST } from "./constants";
import type { Job, QcItem, ShopInfo } from "./types";
import { createId } from "./utils";

export function isOtherQcLabel(label: string): boolean {
  const compact = label.replace(/\s+/g, "");
  return compact === "อื่นๆ" || compact === "อื่น";
}

export function shopRepairQc(shop: Pick<ShopInfo, "repairQc"> | undefined): string[] {
  const list = (shop?.repairQc ?? []).map((label) => label.trim()).filter(Boolean);
  return list.length ? list : [...QC_CHECKLIST];
}

export function qcItemsFromLabels(labels: string[]): QcItem[] {
  const source = labels.map((label) => label.trim()).filter(Boolean);
  const rows = source.length ? source : [...QC_CHECKLIST];
  return rows.map((label) => ({
    id: createId(),
    label,
    result: "pending" as const,
    note: "",
  }));
}

export function emptyQcItems(): QcItem[] {
  return QC_CHECKLIST.map((label, index) => ({
    id: `qc-${index}`,
    label,
    result: "pending",
    note: "",
  }));
}

export function shopPreQc(shop: Pick<ShopInfo, "preQc"> | undefined): string[] {
  const list = (shop?.preQc ?? []).map((label) => label.trim()).filter(Boolean);
  return list.length ? list : [...PRE_QC_DEFAULTS];
}

export function preQcItemsFromLabels(labels: string[]): QcItem[] {
  const source = labels.map((label) => label.trim()).filter(Boolean);
  const rows = source.length ? source : [...PRE_QC_DEFAULTS];
  return rows.map((label) => ({
    id: createId(),
    label,
    result: "pending" as const,
    note: "",
  }));
}

export function emptyPreQcItems(): QcItem[] {
  return PRE_QC_DEFAULTS.map((label) => ({
    id: createId(),
    label,
    result: "pending" as const,
    note: "",
  }));
}

export function jobPreQcItems(job: Pick<Job, "preQcItems">): QcItem[] {
  return Array.isArray(job.preQcItems) ? job.preQcItems : emptyPreQcItems();
}

export function jobQcItems(job: Job): QcItem[] {
  return Array.isArray(job.qcItems) && job.qcItems.length > 0 ? job.qcItems : emptyQcItems();
}

export function qcFailCount(items: QcItem[]): number {
  return items.filter((i) => i.result === "fail").length;
}

export function qcDoneCount(items: QcItem[]): number {
  return items.filter((i) => i.result !== "pending").length;
}

export function qcIsClear(job: Pick<Job, "qcStatus">): boolean {
  return job.qcStatus === "passed";
}

export function nextQcFromAction(
  action: "start" | "pass" | "rework",
  today: string,
  checker: string,
): Pick<Job, "qcStatus" | "qcBy" | "qcAt" | "status"> {
  if (action === "start") {
    return { qcStatus: "checking", qcBy: checker, qcAt: "", status: "qc" };
  }
  if (action === "pass") {
    return { qcStatus: "passed", qcBy: checker, qcAt: today, status: "ready" };
  }
  return { qcStatus: "rework", qcBy: checker, qcAt: today, status: "repairing" };
}

export function emptyQcFields(): Pick<Job, "qcStatus" | "qcBy" | "qcAt" | "qcNotes" | "qcItems" | "preQcItems"> {
  return {
    qcStatus: "pending",
    qcBy: "",
    qcAt: "",
    qcNotes: "",
    qcItems: emptyQcItems(),
    preQcItems: emptyPreQcItems(),
  };
}
