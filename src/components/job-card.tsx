import { Link } from "@tanstack/react-router";
import { Clock3, Wrench } from "lucide-react";
import { QcBadge, StatusBadge, TypeBadge } from "@/components/status-badge";
import { jobClaims } from "@/lib/claims";
import { formatAppointment, formatDate } from "@/lib/format";
import { jobPhotoCount } from "@/lib/album";
import { crewDetail, normalizeLaborLines, withLegacyCrew } from "@/lib/labor";
import { jobDocs } from "@/lib/docs";
import type { Customer, Job } from "@/lib/types";
import { cn } from "@/lib/utils";

export function JobCard({
  job,
  customer,
  className,
}: {
  job: Job;
  customer?: Customer;
  className?: string;
}) {
  const overdue =
    job.status !== "delivered" &&
    job.status !== "cancelled" &&
    job.status !== "queued" &&
    job.promisedAt &&
    job.promisedAt < new Date().toISOString().slice(0, 10);
  const nClaims = job.jobType === "insurance" ? jobClaims(job).length : 0;
  const nPhotos = jobPhotoCount(job);
  const crew =
    crewDetail(withLegacyCrew(normalizeLaborLines(job.laborLines), job.mechanic)) || job.mechanic;
  const nDocs = jobDocs(job).length;

  return (
    <Link
      to="/jobs/$jobId"
      params={{ jobId: job.id }}
      className={cn(
        "block min-w-0 overflow-hidden rounded-xl bg-surface p-3.5 text-foreground shadow-border transition-[box-shadow,transform] duration-[var(--motion-quick)] ease-[var(--ease-out)] hover:shadow-border-hover active:scale-[0.99]",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="plate text-lg leading-tight">{job.plate}</p>
        <StatusBadge status={job.status} />
      </div>
      <p className="mt-1 truncate text-sm text-muted">
        {job.brand} {job.model}
        {job.year ? ` · ${job.year}` : ""}
      </p>
      <div className="mt-2 flex items-center gap-2">
        <Wrench className="size-3.5 shrink-0 text-subtle" />
        <p className={cn("truncate text-sm font-medium", crew ? "" : "text-warn")}>
          {crew || "ยังไม่ระบุช่าง"}
        </p>
      </div>
      <div className="mt-2">
        <QcBadge status={job.qcStatus ?? "pending"} />
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <p className="truncate text-sm font-medium">{customer?.name ?? "ไม่ระบุลูกค้า"}</p>
        <TypeBadge type={job.jobType} />
      </div>
      <div className="mt-2 flex items-center gap-1.5 text-xs text-subtle">
        <Clock3 className="size-3.5" />
        {job.status === "queued" ? (
          <span>นัดเข้า {formatAppointment(job.appointmentAt)}</span>
        ) : (
          <>
            <span>นัดส่ง {formatDate(job.promisedAt)}</span>
            {overdue ? <span className="font-medium text-danger">เลยนัด</span> : null}
          </>
        )}
        {nClaims > 0 ? <span>· {nClaims} ใบเคลม</span> : null}
        {nPhotos > 0 ? <span>· {nPhotos} รูป</span> : null}
        {nDocs > 0 ? <span>· {nDocs} เอกสาร</span> : null}
      </div>
    </Link>
  );
}
