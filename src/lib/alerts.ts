import { differenceInCalendarDays } from "date-fns";
import { claimOutstanding, claimTitleLabel, isClaimReceivable, jobClaims } from "./claims";
import {
  appointmentDay,
  baht,
  formatAppointment,
  todayIso,
} from "./format";
import type { Customer, InsuranceClaim, Job, ShopInfo } from "./types";
import { ALERT_LEAD_OPTIONS, DEFAULT_ALERT_LEAD } from "./types";

export { ALERT_LEAD_OPTIONS, DEFAULT_ALERT_LEAD };

export type AlertKind =
  | "overdue_in"
  | "due_in"
  | "soon_in"
  | "today_in"
  | "tomorrow_in"
  | "overdue_out"
  | "due_out"
  | "soon_out"
  | "today_out"
  | "overdue_pay"
  | "today_pay"
  | "soon_pay"
  | "tomorrow_pay"
  | "qc_pending";

export type QueueAlert = {
  key: string;
  kind: AlertKind;
  jobId: string;
  claimId?: string;
  plate: string;
  title: string;
  detail: string;
  urgent: boolean;
  minutes: number;
  jobNumber?: string;
  inspector?: string;
  overdue?: boolean;
  enteredAt?: string;
};

const KIND_ORDER: AlertKind[] = [
  "overdue_in",
  "due_in",
  "overdue_pay",
  "today_pay",
  "soon_pay",
  "overdue_out",
  "due_out",
  "soon_in",
  "soon_out",
  "today_in",
  "today_out",
  "tomorrow_in",
  "tomorrow_pay",
];

export function isPayoutKind(kind: AlertKind): boolean {
  return kind.endsWith("_pay");
}

export function appointmentLocalDate(iso: string): Date | null {
  const day = appointmentDay(iso);
  if (!day) return null;
  const dt = new Date(`${day}T12:00:00+07:00`);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

export function daysUntilDate(iso: string, now = new Date()): number | null {
  const day = appointmentDay(iso) || iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const today = todayIso(now);
  return differenceInCalendarDays(new Date(`${day}T12:00:00+07:00`), new Date(`${today}T12:00:00+07:00`));
}

function pickupAt(job: Job): string {
  return job.appointmentAt || job.promisedAt || "";
}

function remainingLabel(days: number): string {
  if (days < 0) {
    const late = Math.abs(days);
    return late === 0 ? "ถึงกำหนดแล้ว" : `เลยมา ${late} วัน`;
  }
  if (days === 0) return "วันนี้";
  if (days === 1) return "พรุ่งนี้";
  return `อีก ${days} วัน`;
}

function leadDaysOf(shop: ShopInfo): number {
  const n = shop.alertLeadDays ?? shop.alertLeadMinutes;
  return (ALERT_LEAD_OPTIONS as readonly number[]).includes(n) ? n : DEFAULT_ALERT_LEAD;
}

export function deriveQueueAlerts(
  jobs: Job[],
  customers: Customer[],
  shop: ShopInfo,
  now = new Date(),
): QueueAlert[] {
  const lead = leadDaysOf(shop);
  const byCustomer = new Map(customers.map((c) => [c.id, c]));
  const out: QueueAlert[] = [];

  function push(
    job: Job,
    kind: AlertKind,
    days: number,
    title: string,
    extra?: { claimId?: string; detail?: string; dueAt?: string },
  ) {
    const customer = byCustomer.get(job.customerId);
    out.push({
      key: extra?.claimId
        ? `${kind}:${job.id}:${extra.claimId}:${extra.dueAt ?? ""}`
        : `${kind}:${job.id}:${job.appointmentAt || job.promisedAt}`,
      kind,
      jobId: job.id,
      claimId: extra?.claimId,
      plate: job.plate,
      title,
      detail:
        extra?.detail ??
        [formatAppointment(job.appointmentAt || job.promisedAt), customer?.name, remainingLabel(days)]
          .filter(Boolean)
          .join(" · "),
      urgent: kind.startsWith("overdue") || kind.startsWith("due") || kind.startsWith("soon") || kind === "today_pay",
      minutes: days * 24 * 60,
    });
  }

  for (const job of jobs) {
    if (job.status === "queued") {
      const days = daysUntilDate(job.appointmentAt, now);
      if (days == null) continue;
      if (days < 0) {
        push(job, "overdue_in", days, "เลยวันนัดเข้าจอด");
      } else if (days === 0) {
        push(job, "due_in", days, "คิวเข้าจอดวันนี้");
      } else if (days === 1) {
        push(job, "tomorrow_in", days, "คิวเข้าจอดพรุ่งนี้");
      } else if (days <= lead) {
        push(job, "soon_in", days, "ใกล้ถึงคิวเข้าจอด");
      }
    } else if (job.status === "ready") {
      const slot = pickupAt(job);
      const days = daysUntilDate(slot, now);
      if (days == null) continue;
      if (days < 0) {
        push(job, "overdue_out", days, "เลยวันนัดรับรถ");
      } else if (days === 0) {
        push(job, "due_out", days, "นัดรับรถวันนี้");
      } else if (days <= lead) {
        push(job, days === 1 ? "today_out" : "soon_out", days, days === 1 ? "นัดรับรถพรุ่งนี้" : "ใกล้ถึงนัดรับรถ");
      }
    }

    if (job.jobType !== "insurance") continue;
    for (const claim of jobClaims(job)) {
      if (!claim.paymentDueAt || !isClaimReceivable(claim)) continue;
      const days = daysUntilDate(claim.paymentDueAt, now);
      if (days == null) continue;
      const due = baht(claimOutstanding(claim));
      const detail = [
        formatAppointment(claim.paymentDueAt),
        claim.title,
        claim.insuranceCompany,
        due,
        remainingLabel(days),
      ]
        .filter(Boolean)
        .join(" · ");
      const extra = { claimId: claim.id, detail, dueAt: claim.paymentDueAt };
      if (days < 0) {
        push(job, "overdue_pay", days, "เลยนัดรับเงินประกัน", extra);
      } else if (days === 0) {
        push(job, "today_pay", days, "นัดรับเงินประกันวันนี้", extra);
      } else if (days === 1) {
        push(job, "tomorrow_pay", days, "นัดรับเงินประกันพรุ่งนี้", extra);
      } else if (days <= lead) {
        push(job, "soon_pay", days, "ใกล้ถึงนัดรับเงินประกัน", extra);
      }
    }
  }

  return out.sort((a, b) => {
    const ka = KIND_ORDER.indexOf(a.kind);
    const kb = KIND_ORDER.indexOf(b.kind);
    if (ka !== kb) return ka - kb;
    return a.minutes - b.minutes;
  }).concat(qcAlerts(jobs, shop, now));
}

export function qcWaitLabel(minutes: number, overdue: boolean): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const waited =
    minutes >= 60
      ? rest > 0
        ? `รอมาแล้ว ${hours} ชั่วโมง ${rest} นาที`
        : `รอมาแล้ว ${hours} ชั่วโมง`
      : `รอมาแล้ว ${minutes} นาที`;
  return overdue ? `${waited} · เกิน 2 ชม.` : waited;
}

function qcAlerts(jobs: Job[], shop: ShopInfo, now: Date): QueueAlert[] {
  if (shop.showQcBell === false) return [];
  const rows: QueueAlert[] = [];
  for (const job of jobs) {
    if (job.status !== "qc") continue;
    const enteredAt = job.qcEnteredAt || job.updatedAt || "";
    const enteredMs = Date.parse(enteredAt);
    const minutes = Number.isFinite(enteredMs) ? Math.max(0, Math.floor((now.getTime() - enteredMs) / 60000)) : 0;
    const overdue = minutes >= 120;
    rows.push({
      key: `qc_pending:${job.id}:${enteredAt || "open"}:${overdue ? "late" : "wait"}`,
      kind: "qc_pending",
      jobId: job.id,
      plate: job.plate,
      title: "รอ QC",
      detail: [job.jobNumber, job.qcBy || "ยังไม่ระบุ", qcWaitLabel(minutes, overdue)].filter(Boolean).join(" · "),
      urgent: false,
      minutes,
      jobNumber: job.jobNumber,
      inspector: (job.qcBy || "").trim(),
      overdue,
      enteredAt,
    });
  }
  return rows.sort((a, b) => Number(b.overdue) - Number(a.overdue) || b.minutes - a.minutes);
}

export function visibleAlerts(alerts: QueueAlert[], dismissed: string[]): QueueAlert[] {
  const hide = new Set(dismissed);
  return alerts.filter((a) => a.kind === "qc_pending" || !hide.has(a.key));
}

export function queueReminderText(shop: ShopInfo, job: Job, customer: Customer | undefined, kind: AlertKind): string {
  const when = formatAppointment(job.appointmentAt || job.promisedAt);
  const who = customer?.name ? `คุณ${customer.name}` : "ลูกค้า";
  const phone = shop.phone ? `\nโทรอู่ ${shop.phone}` : "";
  if (kind.endsWith("_out")) {
    return `${shop.name} เรียน${who}\nรถทะเบียน ${job.plate} ซ่อมเสร็จ พร้อมรับแล้ว\nนัดรับ ${when}${phone}`;
  }
  return `${shop.name} เรียน${who}\nนัดนำรถเข้าซ่อม\nทะเบียน ${job.plate} ${job.brand} ${job.model}\nวันเวลา ${when}${phone}`;
}

export function payoutReminderText(shop: ShopInfo, job: Job, claim: InsuranceClaim): string {
  const when = formatAppointment(claim.paymentDueAt);
  const num = claim.claimNumber ? `\nเลขเคลม ${claim.claimNumber}` : "";
  const co = claim.insuranceCompany ? `\nบริษัท ${claim.insuranceCompany}` : "";
  return `${shop.name}\nนัดรับเงินจากประกัน ${when}\nทะเบียน ${job.plate} · ${claimTitleLabel(claim.title)}${num}${co}\nยอด ${baht(claimOutstanding(claim))}`;
}

export function lineShareUrl(text: string): string {
  return `https://line.me/R/msg/text/?${encodeURIComponent(text)}`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function requestBrowserNotify(): Promise<boolean> {
  if (typeof Notification === "undefined") return Promise.resolve(false);
  if (Notification.permission === "granted") return Promise.resolve(true);
  if (Notification.permission === "denied") return Promise.resolve(false);
  return Notification.requestPermission().then((p) => p === "granted");
}

export function fireBrowserNotify(title: string, body: string, tag: string) {
  if (typeof Notification === "undefined") return;
  if (Notification.permission !== "granted") return;
  try {
    new Notification(title, { body, tag, silent: false });
  } catch {
    /* preview hosts may block Notification */
  }
}
