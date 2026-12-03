import { createId } from "./utils";

export type CashInstallmentLike = {
  id?: string;
  amount: number;
  dueAt?: string;
  paidAt: string;
  note?: string;
};

export function cashPaidTotal(job: {
  paidAmount?: number;
  installments?: CashInstallmentLike[];
}): number {
  const list = job.installments ?? [];
  if (list.length === 0) return job.paidAmount || 0;
  return list.reduce((s, i) => s + (i.paidAt ? i.amount || 0 : 0), 0);
}

export function cashPlanCount(job: { installments?: CashInstallmentLike[] }): number {
  return job.installments?.length ?? 0;
}

export function splitInstallments(
  total: number,
  count: number,
  firstDue: string,
  prev: CashInstallmentLike[] = [],
): CashInstallmentLike[] {
  const n = Math.max(1, Math.min(24, Math.round(count) || 1));
  const cents = Math.round(Math.max(0, total) * 100);
  const base = Math.floor(cents / n);
  const remainder = cents - base * n;
  return Array.from({ length: n }, (_, i) => {
    const old = prev[i];
    const due = old?.dueAt || shiftMonth(firstDue, i);
    return {
      id: old?.id || createId(),
      amount: (i === n - 1 ? base + remainder : base) / 100,
      dueAt: due,
      paidAt: old?.paidAt || "",
      note: old?.note || "",
    };
  });
}

function shiftMonth(iso: string, add: number): string {
  const day = (iso || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || add === 0) return day;
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + add, d));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function emptyInstallment(partial: Partial<CashInstallmentLike> = {}): CashInstallmentLike {
  return {
    id: partial.id || createId(),
    amount: partial.amount ?? 0,
    dueAt: partial.dueAt ?? "",
    paidAt: partial.paidAt ?? "",
    note: partial.note ?? "",
  };
}
