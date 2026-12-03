import { Badge } from "@/components/ui/badge";
import { CLAIM_PAYMENT_LABEL, jobTypeLabel, QC_STATUS_LABEL, STATUS_LABEL } from "@/lib/constants";
import type { ClaimPaymentStatus, JobStatus, JobType, QcStatus } from "@/lib/types";

const STATUS_TONE: Record<
  JobStatus,
  "muted" | "info" | "warn" | "ok" | "danger" | "primary"
> = {
  queued: "info",
  received: "muted",
  inspecting: "info",
  waiting_parts: "warn",
  repairing: "warn",
  qc: "info",
  ready: "ok",
  delivered: "ok",
  recovered: "info",
  cancelled: "danger",
};

const PAYMENT_TONE: Record<
  ClaimPaymentStatus,
  "muted" | "info" | "warn" | "ok" | "danger" | "primary"
> = {
  priced: "muted",
  claimed: "warn",
  paid: "ok",
};

export function StatusBadge({ status, className }: { status: JobStatus; className?: string }) {
  return (
    <Badge tone={STATUS_TONE[status]} className={className}>
      {STATUS_LABEL[status]}
    </Badge>
  );
}

export function TypeBadge({ type, company }: { type: JobType; company?: string }) {
  return (
    <Badge tone={type === "insurance" ? "info" : "default"}>
      {jobTypeLabel({ jobType: type, insuranceCompany: company })}
    </Badge>
  );
}

export function ClaimPaymentBadge({ status }: { status: ClaimPaymentStatus }) {
  return <Badge tone={PAYMENT_TONE[status]}>{CLAIM_PAYMENT_LABEL[status]}</Badge>;
}

const QC_TONE: Record<QcStatus, "muted" | "info" | "warn" | "ok" | "danger" | "primary"> = {
  pending: "muted",
  checking: "info",
  passed: "ok",
  rework: "danger",
};

export function QcBadge({ status }: { status: QcStatus }) {
  return <Badge tone={QC_TONE[status]}>{QC_STATUS_LABEL[status]}</Badge>;
}
