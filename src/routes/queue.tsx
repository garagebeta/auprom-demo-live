import { createFileRoute, Link } from "@tanstack/react-router";
import { addDays, format, isToday, parseISO, startOfISOWeek } from "date-fns";
import { th } from "date-fns/locale";
import { ChevronLeft, ChevronRight, Phone, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ArriveDialog } from "@/components/arrive-dialog";
import { StatusBadge, TypeBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { TIME_SLOTS } from "@/lib/constants";
import { appointmentDay, appointmentTime, todayIso } from "@/lib/format";
import { deriveQueueAlerts, visibleAlerts } from "@/lib/alerts";
import { customerOf, useGarage } from "@/lib/store";
import type { Customer, Job } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/queue")({ component: QueuePage });

type QueueKind = "in" | "out";

function QueuePage() {
  const jobs = useGarage((s) => s.jobs);
  const customers = useGarage((s) => s.customers);
  const shop = useGarage((s) => s.shop);
  const setJobStatus = useGarage((s) => s.setJobStatus);
  const [day, setDay] = useState(todayIso());
  const [arriveId, setArriveId] = useState("");
  const weekStart = startOfISOWeek(parseISO(day));
  const days = Array.from({ length: 7 }, (_, i) => format(addDays(weekStart, i), "yyyy-MM-dd"));
  const urgent = useMemo(
    () => visibleAlerts(deriveQueueAlerts(jobs, customers, shop), shop.dismissedAlerts).filter((a) => a.urgent),
    [jobs, customers, shop],
  );

  const incoming = useMemo(
    () =>
      jobs
        .filter((j) => j.status === "queued" && appointmentDay(j.appointmentAt) === day)
        .sort((a, b) => a.appointmentAt.localeCompare(b.appointmentAt)),
    [jobs, day],
  );

  const pickup = useMemo(
    () =>
      jobs
        .filter(
          (j) =>
            j.status === "ready" &&
            (appointmentDay(j.appointmentAt) === day || (!j.appointmentAt && j.promisedAt === day)),
        )
        .sort((a, b) => (a.appointmentAt || a.promisedAt).localeCompare(b.appointmentAt || b.promisedAt)),
    [jobs, day],
  );

  function rowsFor(kind: QueueKind, list: Job[]) {
    return TIME_SLOTS.map((slot) => ({
      slot,
      jobs: list.filter((j) => (appointmentTime(j.appointmentAt) || (kind === "out" ? "16:00" : "")) === slot),
    }));
  }

  const untimedPickup = pickup.filter((j) => !appointmentTime(j.appointmentAt));

  return (
    <div className="grid gap-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">ตารางนัดคิว</h1>
          <p className="mt-1 text-sm text-muted">นัดรถเข้าจอด และนัดลูกค้ารับรถ</p>
        </div>
        <Button asChild>
          <Link to="/intake" search={{ mode: "queue", date: day }}>
            <Plus className="size-4" />
            นัดคิวใหม่
          </Link>
        </Button>
      </header>

      {urgent.length > 0 ? (
        <Card className="flex flex-col gap-1 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-display font-semibold text-danger">คิวที่ต้องดู {urgent.length} รายการ</p>
            <p className="text-sm text-muted">
              {urgent[0].title} · {urgent[0].plate}
              {urgent.length > 1 ? ` และอีก ${urgent.length - 1} คัน` : ""}
            </p>
          </div>
          <p className="text-xs text-subtle">ระบบเตือนอัตโนมัติจากตารางนัด</p>
        </Card>
      ) : null}

      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="icon-sm"
          aria-label="สัปดาห์ก่อน"
          onClick={() => setDay(format(addDays(parseISO(day), -7), "yyyy-MM-dd"))}
        >
          <ChevronLeft className="size-4" />
        </Button>
        <p className="min-w-0 flex-1 text-center text-sm font-medium">
          {format(weekStart, "d MMM", { locale: th })} –{" "}
          {format(addDays(weekStart, 6), "d MMM yy", { locale: th })}
        </p>
        <Button type="button" variant="ghost" size="sm" onClick={() => setDay(todayIso())}>
          วันนี้
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="icon-sm"
          aria-label="สัปดาห์ถัดไป"
          onClick={() => setDay(format(addDays(parseISO(day), 7), "yyyy-MM-dd"))}
        >
          <ChevronRight className="size-4" />
        </Button>
      </div>

      <div className="flex gap-1 overflow-x-auto pb-1">
        {days.map((d) => {
          const n =
            jobs.filter(
              (j) =>
                (j.status === "queued" && appointmentDay(j.appointmentAt) === d) ||
                (j.status === "ready" && (appointmentDay(j.appointmentAt) === d || j.promisedAt === d)),
            ).length;
          const active = d === day;
          const date = parseISO(d);
          return (
            <button
              key={d}
              type="button"
              onClick={() => setDay(d)}
              className={cn(
                "flex min-w-14 shrink-0 flex-col items-center rounded-xl px-2.5 py-2 shadow-border",
                active ? "bg-primary text-primary-foreground" : "bg-surface text-muted",
              )}
            >
              <span className="text-[11px]">{format(date, "EEE", { locale: th })}</span>
              <span className="font-display text-lg font-semibold tabular leading-none">
                {format(date, "d")}
              </span>
              <span className={cn("mt-1 text-[11px]", active ? "opacity-80" : "text-subtle")}>
                {isToday(date) ? "วันนี้" : `${n} คิว`}
              </span>
            </button>
          );
        })}
      </div>

      <section className="grid gap-3">
        <div className="flex items-end justify-between">
          <h2 className="font-display text-lg font-semibold">รอเข้าจอด {incoming.length}</h2>
          <Link
            to="/intake"
            search={{ mode: "queue", date: day }}
            className="text-sm font-medium text-accent"
          >
            เพิ่มนัดเข้า
          </Link>
        </div>
        <QueueTable
          showEmpty
          slots={rowsFor("in", incoming)}
          customers={customers}
          empty="ยังไม่มีคิวเข้าจอดวันนี้"
          onArrive={(id) => setArriveId(id)}
        />
      </section>

      <section className="grid gap-3">
        <h2 className="font-display text-lg font-semibold">นัดรับรถ {pickup.length}</h2>
        {untimedPickup.length > 0 ? (
          <div className="grid gap-2">
            {untimedPickup.map((job) => (
              <QueueRow
                key={job.id}
                job={job}
                customer={customerOf(job, customers)}
                slot="ทั้งวัน"
                actionLabel="ส่งแล้ว"
                onAction={() => {
                  if (!setJobStatus(job.id, "delivered")) return;
                  toast.success("ส่งรถแล้ว");
                }}
              />
            ))}
          </div>
        ) : null}
        <QueueTable
          showEmpty={false}
          slots={rowsFor("out", pickup.filter((j) => appointmentTime(j.appointmentAt)))}
          customers={customers}
          empty={untimedPickup.length ? "" : "ยังไม่มีนัดรับรถวันนี้"}
          onArrive={(id) => {
            if (!setJobStatus(id, "delivered")) return;
            toast.success("ส่งรถแล้ว");
          }}
          actionLabel="ส่งแล้ว"
        />
      </section>
      <ArriveDialog
        job={jobs.find((job) => job.id === arriveId) ?? null}
        open={Boolean(arriveId)}
        onClose={() => setArriveId("")}
      />
    </div>
  );
}

function QueueTable({
  slots,
  customers,
  empty,
  onArrive,
  actionLabel = "รถเข้าแล้ว",
  showEmpty,
}: {
  showEmpty: boolean;
  slots: Array<{ slot: string; jobs: Job[] }>;
  customers: Customer[];
  empty: string;
  onArrive: (id: string) => void;
  actionLabel?: string;
}) {
  const any = slots.some((s) => s.jobs.length > 0);
  if (!any) {
    return empty ? (
      <Card className="p-8 text-center text-sm text-muted">{empty}</Card>
    ) : null;
  }
  return (
    <div className="overflow-x-auto rounded-xl bg-surface shadow-border">
      <table className="fit-table">
        <colgroup>
          <col style={{ width: "8%" }} />
          <col style={{ width: "14%" }} />
          <col style={{ width: "18%" }} />
          <col style={{ width: "16%" }} />
          <col style={{ width: "12%" }} />
          <col style={{ width: "12%" }} />
          <col style={{ width: "20%" }} />
        </colgroup>
        <thead>
          <tr className="border-b border-border">
            {["เวลา", "ทะเบียน", "รถ", "ลูกค้า", "ประเภท", "สถานะ", ""].map((label) => (
              <th key={label || "action"}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {slots.flatMap(({ slot, jobs: list }) =>
            list.length === 0
              ? showEmpty
                ? [
                    <tr key={slot} className="border-b border-border text-muted">
                      <td className="tabular">{slot}</td>
                      <td colSpan={6}>ว่าง</td>
                    </tr>,
                  ]
                : []
              : list.map((job) => {
                  const customer = customerOf(job, customers);
                  return (
                    <tr key={job.id} className="border-b border-border last:border-0">
                      <td className="tabular font-semibold">{slot}</td>
                      <td>
                        <Link to="/jobs/$jobId" params={{ jobId: job.id }} className="plate text-lg hover:underline">
                          {job.plate}
                        </Link>
                      </td>
                      <td>{[job.brand, job.model].filter(Boolean).join(" ") || "—"}</td>
                      <td>{customer?.name || "—"}</td>
                      <td><TypeBadge type={job.jobType} /></td>
                      <td><StatusBadge status={job.status} /></td>
                      <td>
                        <div className="flex items-center justify-center gap-2">
                          {customer?.phone ? (
                            <Button asChild variant="ghost" size="icon-sm" aria-label="โทร">
                              <a href={`tel:${customer.phone.replace(/\s/g, "")}`}>
                                <Phone className="size-4" />
                              </a>
                            </Button>
                          ) : null}
                          <Button size="sm" onClick={() => onArrive(job.id)}>
                            {actionLabel}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                }),
          )}
        </tbody>
      </table>
    </div>
  );
}

function QueueRow({
  job,
  customer,
  slot,
  actionLabel,
  onAction,
}: {
  job: Job;
  customer: Customer | undefined;
  slot: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <Card className="flex flex-wrap items-center gap-3 p-3 sm:flex-nowrap">
      <p className="tabular w-12 shrink-0 text-sm font-semibold">{slot}</p>
      <div className="min-w-0 flex-1">
        <Link
          to="/jobs/$jobId"
          params={{ jobId: job.id }}
          className="plate text-lg hover:underline"
        >
          {job.plate}
        </Link>
        <p className="truncate text-sm text-muted">
          {job.brand} {job.model} · {customer?.name ?? "—"}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <TypeBadge type={job.jobType} />
        <StatusBadge status={job.status} />
        {customer?.phone ? (
          <Button asChild variant="ghost" size="icon-sm" aria-label="โทร">
            <a href={`tel:${customer.phone.replace(/\s/g, "")}`}>
              <Phone className="size-4" />
            </a>
          </Button>
        ) : null}
        <Button size="sm" onClick={onAction}>
          {actionLabel}
        </Button>
      </div>
    </Card>
  );
}
