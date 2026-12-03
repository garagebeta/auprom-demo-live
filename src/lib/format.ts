import { format, isValid, parseISO } from "date-fns";
import { th } from "date-fns/locale";
import { claimTotals } from "./claim-totals";
import { cashPaidTotal } from "./installments";
import { mergeCashPartLines, partApprovedTotal, partBoughtTotal } from "./parts";
import { chargeRows, SIDE_CHARGE_LABELS } from "./side-charges";
import type { InsuranceClaim, PartLine } from "./types";

export function baht(value: number): string {
  const n = Number.isFinite(value) ? value : 0;
  const cents = Math.round(Math.abs(n) * 100) % 100;
  return new Intl.NumberFormat("th-TH", {
    style: "currency",
    currency: "THB",
    minimumFractionDigits: cents ? 2 : 0,
    maximumFractionDigits: cents ? 2 : 0,
  }).format(n);
}

export function compactBaht(value: number): string {
  const n = Number.isFinite(value) ? value : 0;
  if (Math.abs(n) >= 1_000_000) {
    return `฿${(n / 1_000_000).toFixed(1)} ล.`;
  }
  if (Math.abs(n) >= 1000) {
    return `฿${Math.round(n / 1000)} พัน`;
  }
  return baht(n);
}

function bangkokDate(iso: string): Date | null {
  if (!iso) return null;
  const day = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    const d = parseISO(iso);
    return isValid(d) ? d : null;
  }
  const d = parseISO(`${day}T12:00:00+07:00`);
  return isValid(d) ? d : null;
}

export function beYear(isoOrDate: string | Date | number): number {
  if (typeof isoOrDate === "number") return isoOrDate + 543;
  const d = isoOrDate instanceof Date ? isoOrDate : bangkokDate(isoOrDate);
  if (!d) return 0;
  return d.getFullYear() + 543;
}

export function formatDate(iso: string, pattern?: string): string {
  if (!iso) return "—";
  const d = bangkokDate(iso);
  if (!d) return "—";
  const be = String(d.getFullYear() + 543);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  if (!pattern) return `${dd}/${mm}/${be.slice(-2)}`;
  const safe = pattern.replaceAll("yyyy", `'${be}'`).replaceAll("yy", `'${be.slice(-2)}'`);
  return format(d, safe, { locale: th });
}

export function formatDateCe(iso: string): string {
  const d = bangkokDate(iso);
  if (!d) return "";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${String(d.getFullYear()).slice(-2)}`;
}

/** วว/ดด/ปป — ปี 2 หลักตั้งแต่ 43 เป็น พ.ศ. 25xx, ต่ำกว่านั้นเป็น ค.ศ. 20xx. ปี 4 หลักตั้งแต่ 2400 เป็น พ.ศ. */
export function parseDayInput(raw: string): string {
  const text = raw.trim();
  if (!text) return "";
  const match = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (!match) return "";
  const day = Number(match[1]);
  const month = Number(match[2]);
  const token = match[3];
  let year = Number(token);
  if (token.length === 2) year = year >= 43 ? 2500 + year - 543 : 2000 + year;
  else if (year >= 2400) year -= 543;
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > 2200) return "";
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return "";
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function formatDateLong(iso: string): string {
  return formatDate(iso, "d MMMM yyyy");
}

export function appointmentDay(iso: string): string {
  return iso ? iso.slice(0, 10) : "";
}

export function appointmentTime(iso: string): string {
  if (!iso || iso.length < 16) return "";
  return iso.slice(11, 16);
}

export function joinAppointment(date: string, time: string): string {
  if (!date) return "";
  if (!time) return date;
  return `${date}T${time}`;
}

export function formatAppointment(iso: string): string {
  if (!iso) return "—";
  const day = formatDate(iso);
  const time = appointmentTime(iso);
  return time ? `${day} · ${time}` : day;
}

export function toDateInput(iso: string): string {
  if (!iso) return "";
  return iso.slice(0, 10);
}

export function todayIso(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function normalizePlate(plate: string): string {
  return plate.replace(/\s+/g, " ").trim().toUpperCase();
}

export function partsCostOf(job: {
  costParts: number;
  costPartsManual?: boolean;
  damages?: Array<{ partCost?: number }>;
  partLines?: Array<{ bought?: number }>;
}): number {
  if (Array.isArray(job.partLines)) return partBoughtTotal(job.partLines);
  const sum = (job.damages ?? []).reduce((total, row) => total + (row.partCost || 0), 0);
  if (job.costPartsManual) return job.costParts || 0;
  return sum > 0 ? sum : job.costParts || 0;
}

export function laborCostOf(job: {
  costLabor: number;
  costLaborManual?: boolean;
  laborLines?: Array<{ amount?: number }>;
}): number {
  const sum = (job.laborLines ?? []).reduce((total, row) => total + (row.amount || 0), 0);
  if (job.costLaborManual) return job.costLabor || 0;
  return sum > 0 ? sum : job.costLabor || 0;
}

export function sideIncomeOf(job: {
  jobType?: string;
  charges?: Array<{ id?: string; label?: string; amount?: number; collectedAt?: string }>;
  claims?: Array<{
    extras?: Array<{ id?: string; label?: string; amount?: number; collectedAt?: string }>;
    oldDamages?: Array<{ id?: string; label?: string; amount?: number; collectedAt?: string }>;
    charges?: Array<{ id?: string; label?: string; amount?: number; collectedAt?: string }>;
    deductible?: { garage?: number; insurer?: number };
    deductibleCollected?: boolean;
  }>;
}): { rows: Array<{ label: string; amount: number }>; extras: number; oldDamages: number; total: number } {
  const lines =
    job.jobType === "insurance" && (job.claims?.length ?? 0) > 0
      ? (job.claims ?? []).flatMap((claim) => {
          const rows = chargeRows(claim);
          const ded = claim.deductibleCollected ? Number(claim.deductible?.insurer || claim.deductible?.garage || 0) : 0;
          const ex = rows.find((row) => row.label === "ค่า EX");
          if (ded > 0 && ex && !(ex.amount > 0)) {
            return rows.map((row) => (row.label === "ค่า EX" ? { ...row, amount: ded } : row));
          }
          return rows;
        })
      : chargeRows({ charges: job.charges });
  const rows = SIDE_CHARGE_LABELS.map((label) => ({
    label,
    amount: lines.filter((line) => line.label === label).reduce((sum, line) => sum + (line.amount || 0), 0),
  }));
  return {
    rows,
    extras: rows.find((row) => row.label === "ค่า EX")?.amount ?? 0,
    oldDamages: rows.find((row) => row.label === "แผลเก่า")?.amount ?? 0,
    total: rows.reduce((sum, row) => sum + row.amount, 0),
  };
}

export function otherCostOf(job: {
  jobType?: string;
  costOther: number;
  claims?: Array<{ costOther?: number }>;
}): number {
  if (job.jobType === "insurance" && (job.claims?.length ?? 0) > 0) {
    return (job.claims ?? []).reduce((total, claim) => total + (claim.costOther || 0), 0);
  }
  return job.costOther || 0;
}

export function jobCost(job: {
  jobType?: string;
  costParts: number;
  costLabor: number;
  costOther: number;
  costPartsManual?: boolean;
  costLaborManual?: boolean;
  damages?: Array<{ partCost?: number }>;
  laborLines?: Array<{ amount?: number }>;
  claims?: Array<{ costOther?: number }>;
  cashLines?: Array<{ bought?: number; kind?: "labor" | "part" }>;
}): number {
  return partsCostOf(job) + laborCostOf(job) + otherCostOf(job) + cashAddonOf(job).cost;
}

/** ตั้งเบิก = ยังค้างจ่าย ทั้งก้อนที่อนุมัติ หรือราคาที่เรียก ถ้ายังไม่มียอดอนุมัติ */
export function claimDueAmount(claim: {
  paymentStatus?: string;
  paidAmount?: number;
  quotedPrice?: number;
  discount?: number;
}): number {
  if (claim.paymentStatus !== "claimed") return 0;
  const approved = claim.paidAmount || 0;
  if (approved > 0) return approved;
  return Math.max(0, (claim.quotedPrice || 0) - (claim.discount || 0));
}

export function jobCharge(job: { quotedPrice: number; discount: number }): number {
  return Math.max(0, (job.quotedPrice || 0) - (job.discount || 0));
}

const satang = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export function cashAddonOf(job: { cashLines?: Array<{ approved?: number; bought?: number; kind?: "labor" | "part" }> }): { sell: number; cost: number; parts: number; labor: number } {
  let sell = 0;
  let parts = 0;
  let labor = 0;
  for (const line of job.cashLines ?? []) {
    sell += Number(line.approved) || 0;
    const bought = Number(line.bought) || 0;
    if (line.kind === "labor") labor += bought;
    else parts += bought;
  }
  return { sell: satang(sell), cost: satang(parts + labor), parts: satang(parts), labor: satang(labor) };
}

type CashPriceJob = {
  jobType?: string;
  quotedPrice?: number;
  discount?: number;
  paidAmount?: number;
  moneyPayStatus?: string;
  installments?: Array<{ amount: number; paidAt: string }>;
  damages?: Array<{ id?: string; area?: string; areaCustom?: string; partCost?: number; billKind?: "labor" | "part" }>;
  partLines?: PartLine[];
  charges?: Array<{ label?: string; amount?: number }>;
  claims?: Array<{ extras?: Array<{ amount?: number }>; oldDamages?: Array<{ amount?: number }> }>;
};

/** ราคารวมฝั่งลูกค้าจากตารางรายการ ถ้ายังไม่ใส่ราคาในตารางจะได้ 0 */
export function cashCustomerLinesNet(job: CashPriceJob): number {
  if (job.jobType === "insurance") return 0;
  const lines = mergeCashPartLines(job.damages ?? [], job.partLines ?? []);
  if (!lines.some((line) => (Number(line.approved) || 0) > 0)) return 0;
  return satang(partApprovedTotal(lines));
}

/**
 * ยอดที่ถือว่ารับจากลูกค้า.
 * ถ้าตารางรายการมีราคาแล้ว แต่ช่องจ่ายจริงยังเท่ากับราคาเสนอทั้งก้อนเดิม ให้ใช้ยอดตาราง
 * เพื่อไม่ให้กำไรไปคิดจากราคาเสนอที่ไม่ได้ใช้บนใบแจ้งหนี้.
 */
export function jobCashTaken(job: CashPriceJob): number {
  const paid = jobPaid({ paidAmount: job.paidAmount || 0, installments: job.installments });
  const lines = cashCustomerLinesNet(job);
  if (lines <= 0) return paid;
  const bill = satang(Math.max(0, lines - (job.discount || 0)));
  const lump = satang(Math.max(0, (job.quotedPrice || 0) - (job.discount || 0)));
  const quote = satang(job.quotedPrice || 0);
  if (paid <= 0) return job.moneyPayStatus === "paid" ? bill : paid;
  if (Math.abs(paid - lump) < 0.009 || Math.abs(paid - quote) < 0.009) return bill;
  return paid;
}

export function jobPaid(job: {
  jobType?: string;
  paidAmount: number;
  installments?: Array<{ amount: number; paidAt: string }>;
}): number {
  const list = job.installments ?? [];
  if (list.length > 0) return cashPaidTotal(job);
  return job.paidAmount || 0;
}

type ClaimNetSource = {
  paidAmount?: number;
  lines?: InsuranceClaim["lines"];
  lumps?: InsuranceClaim["lumps"];
  deductible?: InsuranceClaim["deductible"];
  deductibleCollected?: InsuranceClaim["deductibleCollected"];
  printedTotals?: InsuranceClaim["printedTotals"];
};

/** ยอดประกันอนุมัติของหนึ่งเคลม ให้ตรง EMCS: ยอดสุทธิที่พิมพ์ไว้ ถ้าไม่มีจึงคำนวณจากรายการ แล้วจึงช่องที่กรอก */
export function claimInsurerNet(claim: ClaimNetSource): number {
  const printed = claim.printedTotals?.insurer?.net;
  // 0 ที่เก็บไว้มักมาจากช่องที่อ่านไม่ได้ (NaN ถูกปัดเป็น 0) อย่าให้ทับยอดจริงของใบนั้น
  if (typeof printed === "number" && Number.isFinite(printed) && printed > 0) return satang(printed);
  if ((claim.lines?.length ?? 0) > 0) {
    const net = claimTotals(claim).insurer.net;
    if (net > 0) return net;
  }
  const paid = Number(claim.paidAmount) || 0;
  if (paid > 0) return paid;
  return typeof printed === "number" && Number.isFinite(printed) ? satang(printed) : 0;
}

export function claimsApprovedSum(job: { claims?: Array<ClaimNetSource> }): number {
  return satang((job.claims ?? []).reduce((total, claim) => total + claimInsurerNet(claim), 0));
}

export function jobApproved(job: {
  approvedAmount?: number;
  claims?: Array<ClaimNetSource>;
}): number {
  const sum = claimsApprovedSum(job);
  const manual = job.approvedAmount || 0;
  // หลายเคลม: สรุปทั้งคันต้องเท่ากับยอด EMCS ของทุกใบ ไม่ใช้ยอดทั้งคันที่ค้างจากเคลมเดียว
  if ((job.claims?.length ?? 0) > 1 && sum > 0) return sum;
  if (manual > 0) return manual;
  return sum;
}

export function jobActualRevenue(job: CashPriceJob & {
  jobType?: string;
  paidAmount: number;
  approvedAmount?: number;
  installments?: Array<{ amount: number; paidAt: string }>;
  claims?: Array<{
    paidAmount?: number;
    extras?: Array<{ amount?: number }>;
    oldDamages?: Array<{ amount?: number }>;
    lines?: InsuranceClaim["lines"];
    lumps?: InsuranceClaim["lumps"];
    deductible?: InsuranceClaim["deductible"];
    deductibleCollected?: InsuranceClaim["deductibleCollected"];
    printedTotals?: InsuranceClaim["printedTotals"];
  }>;
  cashLines?: Array<{ approved?: number; bought?: number; kind?: "labor" | "part" }>;
}): number {
  const base = job.jobType === "insurance" ? jobApproved(job) + cashAddonOf(job).sell : jobCashTaken(job);
  return base + sideIncomeOf(job).total;
}

export function jobProfit(job: {
  jobType?: string;
  costParts: number;
  costLabor: number;
  costOther: number;
  costPartsManual?: boolean;
  costLaborManual?: boolean;
  damages?: Array<{ partCost?: number }>;
  laborLines?: Array<{ amount?: number }>;
  paidAmount: number;
  approvedAmount?: number;
  installments?: Array<{ amount: number; paidAt: string }>;
  claims?: Array<{
    paidAmount?: number;
    costOther?: number;
    extras?: Array<{ amount?: number }>;
    oldDamages?: Array<{ amount?: number }>;
  }>;
  status?: string;
}): number {
  if (job.status === "recovered") return 0;
  return jobActualRevenue(job) - jobCost(job);
}

export function jobAgreedProfit(job: {
  costParts: number;
  costLabor: number;
  costOther: number;
  costPartsManual?: boolean;
  costLaborManual?: boolean;
  damages?: Array<{ partCost?: number }>;
  laborLines?: Array<{ amount?: number }>;
  quotedPrice: number;
  discount: number;
}): number {
  return jobCharge(job) - jobCost(job);
}

export type MoneyPayStatus = "due" | "paid" | "partial";

export const MONEY_PAY_OPTIONS: Array<{ id: MoneyPayStatus; label: string }> = [
  { id: "due", label: "ค้างชำระ" },
  { id: "paid", label: "ชำระแล้ว" },
  { id: "partial", label: "ชำระไม่ครบ" },
];

export function jobMoneyPayStatus(job: {
  jobType?: string;
  moneyPayStatus?: string;
  quotedPrice: number;
  discount: number;
  paidAmount: number;
  approvedAmount?: number;
  installments?: Array<{ amount: number; paidAt: string }>;
  claims?: Array<{ paymentStatus?: string; paidAmount?: number }>;
}): MoneyPayStatus {
  const claims = job.jobType === "insurance" ? job.claims ?? [] : [];
  if (claims.length > 0) {
    const claimed = claims.some((claim) => claim.paymentStatus === "claimed");
    const paid = claims.some((claim) => claim.paymentStatus === "paid");
    if (claimed && paid) return "partial";
    if (claimed) return "due";
    if (claims.every((claim) => claim.paymentStatus === "paid")) return "paid";
  }
  const set = job.moneyPayStatus;
  if (set === "due" || set === "paid" || set === "partial") return set;
  const bill = job.jobType === "insurance" ? jobApproved(job) || jobCharge(job) : jobCharge(job);
  const paid = job.jobType === "insurance" ? 0 : jobPaid(job);
  const left = jobOutstanding(job);
  if (left > 0 && paid > 0) return "partial";
  if (left > 0) return "due";
  if (bill > 0 && paid > 0 && paid < bill) return "partial";
  if (bill > 0 && paid >= bill) return "paid";
  if (paid > 0) return "paid";
  return "due";
}

export function jobOutstanding(job: {
  jobType?: string;
  paidAmount: number;
  approvedAmount?: number;
  quotedPrice?: number;
  discount?: number;
  claims?: Array<{ paymentStatus?: string; paidAmount?: number; quotedPrice?: number; discount?: number }>;
  installments?: Array<{ amount: number; paidAt: string }>;
}): number {
  const claims = job.jobType === "insurance" ? job.claims ?? [] : [];
  if (claims.length > 0) return claims.reduce((total, claim) => total + claimDueAmount(claim), 0);
  const list = job.installments ?? [];
  if (list.length === 0) return 0;
  if (job.jobType === "insurance") return Math.max(0, jobApproved(job) - cashPaidTotal(job));
  return list.reduce((total, row) => total + (row.paidAt ? 0 : row.amount || 0), 0);
}

/** ยอดที่ยังเก็บไม่ครบ: มีงวดใช้ยอดงวดที่ยังไม่จ่าย ไม่มีงวดใช้ราคาลบยอดที่ได้รับแล้ว */
export function jobBalance(job: {
  jobType?: string;
  quotedPrice: number;
  discount: number;
  paidAmount: number;
  approvedAmount?: number;
  installments?: Array<{ amount: number; paidAt: string }>;
  claims?: Array<{ paymentStatus?: string; paidAmount?: number; quotedPrice?: number; discount?: number }>;
}): number {
  if (job.jobType === "insurance" && (job.claims?.length ?? 0) > 0) return jobOutstanding(job);
  if ((job.installments?.length ?? 0) > 0) return jobOutstanding(job);
  const bill = job.jobType === "insurance" ? jobApproved(job) || jobCharge(job) : jobCharge(job);
  return Math.max(0, bill - jobPaid(job));
}

const CASH_AR_RANK: Record<string, number> = {
  delivered: 0,
  ready: 1,
  qc: 2,
  repairing: 3,
  waiting_parts: 4,
  inspecting: 5,
  received: 6,
};

export function isUnpaidCash(job: {
  jobType: string;
  status: string;
  paidAmount: number;
  installments?: Array<{ amount: number; paidAt: string }>;
}): boolean {
  return (
    job.jobType === "cash" &&
    job.status !== "cancelled" &&
    job.status !== "queued" &&
    jobOutstanding(job) > 0
  );
}

export function cashReceivable(
  jobs: Array<{
    jobType: string;
    status: string;
    quotedPrice: number;
    discount: number;
    paidAmount: number;
    installments?: Array<{ amount: number; paidAt: string }>;
  }>,
): number {
  return jobs.reduce((s, j) => s + (isUnpaidCash(j) ? jobOutstanding(j) : 0), 0);
}

export function unpaidCashJobs<
  T extends {
    jobType: string;
    status: string;
    quotedPrice: number;
    discount: number;
    paidAmount: number;
    installments?: Array<{ amount: number; paidAt: string }>;
  },
>(jobs: T[]): T[] {
  return jobs
    .filter(isUnpaidCash)
    .sort((a, b) => {
      const ra = CASH_AR_RANK[a.status] ?? 9;
      const rb = CASH_AR_RANK[b.status] ?? 9;
      if (ra !== rb) return ra - rb;
      return jobOutstanding(b) - jobOutstanding(a);
    });
}
