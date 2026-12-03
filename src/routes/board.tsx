import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { JobCard } from "@/components/job-card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/input";
import { BOARD_COLUMNS, STATUS_LABEL, TYPE_LABEL } from "@/lib/constants";
import type { JobStatus, JobType } from "@/lib/types";
import { customerOf, searchJobs, useGarage } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/board")({ component: BoardPage });

function BoardPage() {
  const jobs = useGarage((s) => s.jobs);
  const customers = useGarage((s) => s.customers);
  const [q, setQ] = useState("");
  const [type, setType] = useState<"all" | JobType>("all");
  const [mobileStatus, setMobileStatus] = useState<JobStatus | "all">("all");

  const filtered = useMemo(() => {
    let list = searchJobs(jobs, customers, q);
    if (type !== "all") list = list.filter((j) => j.jobType === type);
    return list.filter((j) => j.status !== "cancelled" && j.status !== "delivered");
  }, [jobs, customers, q, type]);

  const mobileList =
    mobileStatus === "all"
      ? filtered
      : filtered.filter((j) => j.status === mobileStatus);

  return (
    <div className="grid gap-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">กระดานงาน</h1>
          <p className="mt-1 text-sm text-muted">ลากสายตาตามสถานะ — แตะการ์ดเพื่อเปิดใบงาน</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="ทะเบียน / ลูกค้า"
            className="sm:w-56"
          />
          <NativeSelect
            value={type}
            onChange={(e) => setType(e.target.value as "all" | JobType)}
            className="sm:w-40"
          >
            <option value="all">ทุกประเภท</option>
            <option value="cash">{TYPE_LABEL.cash}</option>
            <option value="insurance">{TYPE_LABEL.insurance}</option>
          </NativeSelect>
        </div>
      </header>

      <div className="flex gap-2 overflow-x-auto pb-1 md:hidden">
        <Chip
          active={mobileStatus === "all"}
          onClick={() => setMobileStatus("all")}
          label={`ทั้งหมด ${filtered.length}`}
        />
        {BOARD_COLUMNS.map((st) => {
          const n = filtered.filter((j) => j.status === st).length;
          return (
            <Chip
              key={st}
              active={mobileStatus === st}
              onClick={() => setMobileStatus(st)}
              label={`${STATUS_LABEL[st]} ${n}`}
            />
          );
        })}
      </div>

      <div className="grid gap-3 md:hidden">
        {mobileList.length === 0 ? (
          <p className="rounded-xl bg-surface p-8 text-center text-sm text-muted shadow-border">
            ไม่มีงานในสถานะนี้
          </p>
        ) : (
          mobileList.map((job) => (
            <JobCard key={job.id} job={job} customer={customerOf(job, customers)} />
          ))
        )}
      </div>

      <div className="fit-board hidden md:grid">
        {BOARD_COLUMNS.map((st) => {
          const col = filtered.filter((j) => j.status === st);
          return (
            <section
              key={st}
              className="flex min-w-0 flex-col gap-2 rounded-2xl bg-surface-2/60 p-2"
            >
              <header className="flex items-center justify-between px-2 py-1.5">
                <h2 className="text-sm font-medium">{STATUS_LABEL[st]}</h2>
                <span className="tabular text-xs text-muted">{col.length}</span>
              </header>
              <div className="grid min-w-0 gap-2">
                {col.map((job) => (
                  <JobCard key={job.id} job={job} customer={customerOf(job, customers)} />
                ))}
                {col.length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs text-subtle">ว่าง</p>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function Chip({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "h-10 shrink-0 rounded-full px-3.5 text-sm font-medium whitespace-nowrap shadow-border",
        active ? "bg-primary text-primary-foreground" : "bg-surface text-muted",
      )}
    >
      {label}
    </button>
  );
}
