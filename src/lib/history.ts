import type { ShopInfo } from "@/lib/types";

export type HistoryKind = "create" | "status" | "money" | "photo" | "qc" | "vehicle" | "other" | "delete";

export type HistoryChange = {
  field: string;
  label: string;
  from: string;
  to: string;
  kind: HistoryKind;
};

export type HistoryActor = {
  email: string;
  staffName: string;
  role: string;
  deviceLabel: string;
  ip?: string;
};

export type HistoryEntry = {
  id: string;
  at: string;
  jobId: string;
  jobNumber: string;
  plate: string;
  advisor: string;
  crew: string[];
  createdByName: string;
  actor: HistoryActor;
  action: HistoryKind;
  changes: HistoryChange[];
};

export const HISTORY_KIND_LABEL: Record<HistoryKind, string> = {
  create: "สร้างใบงาน",
  status: "เปลี่ยนสถานะ",
  money: "แก้ราคาหรือค่าใช้จ่าย",
  photo: "รูปภาพ",
  qc: "QC",
  vehicle: "ข้อมูลรถหรือลูกค้า",
  other: "อื่นๆ",
  delete: "ลบใบงาน",
};

export const ROLE_LABEL: Record<string, string> = {
  owner: "เจ้าของ",
  accountant: "บัญชี",
  clerk: "เสมียน",
  mechanic: "ช่าง",
  creator: "ผู้สร้าง",
  manager: "ผู้จัดการ",
};

export function cloudMoveCount(prevRefs: string[], nextRefs: string[]): number {
  const nextLocal = new Set(nextRefs.filter((src) => src.startsWith("local:")));
  let gone = 0;
  for (const src of prevRefs) {
    if (src.startsWith("local:") && !nextLocal.has(src)) gone += 1;
  }
  const gained =
    nextRefs.filter((src) => src.startsWith("media:")).length - prevRefs.filter((src) => src.startsWith("media:")).length;
  if (gone <= 0 || gained <= 0) return 0;
  return Math.min(gone, gained);
}

export function bangkokMonth(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
  }).format(date);
  return parts.slice(0, 7);
}

export function shiftMonth(month: string, delta: number): string {
  const [year, mon] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year || 2026, (mon || 1) - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function monthsCovered(month: string, from: string, to: string): { months: string[]; truncated: boolean } {
  if (!from && !to) return { months: [month], truncated: false };
  const start = /^\d{4}-\d{2}/.test(from) ? from.slice(0, 7) : /^\d{4}-\d{2}/.test(to) ? to.slice(0, 7) : month;
  const end = /^\d{4}-\d{2}/.test(to) ? to.slice(0, 7) : month;
  let cursor = start <= end ? start : end;
  const last = start <= end ? end : start;
  const months: string[] = [];
  let truncated = false;
  while (cursor <= last) {
    if (months.length >= 6) {
      truncated = true;
      break;
    }
    months.push(cursor);
    const next = shiftMonth(cursor, 1);
    if (next <= cursor) break;
    cursor = next;
  }
  return { months, truncated };
}

export function bangkokDay(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}
export function formatHistoryWhen(iso: string): string {
  if (!iso) return "ไม่มีข้อมูล";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "ไม่มีข้อมูล";
  return date.toLocaleString("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function listed(names: string[] | undefined, name: string): boolean {
  return (names ?? []).some((item) => item.trim() === name);
}

export function roleOfName(shop: Pick<ShopInfo, "creators" | "owners" | "managers" | "accountants" | "advisors" | "mechanics" | "contractors" | "qcInspectors">, name: string): string {
  const who = name.trim();
  if (!who) return "";
  if (listed(shop.creators, who)) return "creator";
  if (listed(shop.owners, who)) return "owner";
  if (listed(shop.managers, who)) return "manager";
  if (listed(shop.accountants, who)) return "accountant";
  if (listed(shop.advisors, who)) return "clerk";
  if (listed(shop.mechanics, who) || listed(shop.contractors, who) || listed(shop.qcInspectors, who)) return "mechanic";
  return "";
}

export function actorName(actor: Partial<HistoryActor> | undefined, showEmail: boolean): string {
  const staff = actor?.staffName?.trim() || "";
  if (staff) return staff;
  const device = actor?.deviceLabel?.trim() || "";
  if (device) return device;
  if (showEmail && actor?.email?.trim()) return actor.email.trim();
  return "ไม่มีข้อมูล";
}

export function actorIp(actor: Partial<HistoryActor> | undefined): string {
  return actor?.ip?.trim() || "ไม่มีบันทึก";
}
