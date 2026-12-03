import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  ClipboardList,
  Plus,
  Search,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { JobCard } from "@/components/job-card";
import { ClaimPaymentBadge, StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ACTIVE_STATUSES, STATUS_HINT, STATUS_LABEL, jobTypeLabel } from "@/lib/constants";
import {
  claimOutstanding,
  claimTitleLabel,
  insuranceReceivable,
  paymentDueClaims,
} from "@/lib/claims";
import { appointmentDay, baht, formatDate, jobActualRevenue, jobProfit, parseDayInput, todayIso } from "@/lib/format";
import { deriveQueueAlerts, visibleAlerts } from "@/lib/alerts";
import { customerOf, searchJobs, useGarage } from "@/lib/store";
import type { Customer, Job, JobStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

const SUMMARY_STATUSES = [...ACTIVE_STATUSES, "delivered"] as const;

function parseHomeSearch(search: Record<string, unknown>): { status?: JobStatus } {
  const status = typeof search.status === "string" ? search.status : "";
  if ((SUMMARY_STATUSES as readonly string[]).includes(status)) return { status: status as JobStatus };
  return {};
}

export const Route = createFileRoute("/")({
  validateSearch: parseHomeSearch,
  component: Home,
});

function Home() {
  const jobs = useGarage((s) => s.jobs);
  const customers = useGarage((s) => s.customers);
  const shop = useGarage((s) => s.shop);
  const cloudNote = useGarage((s) => s.cloudNote);
  const [q, setQ] = useState("");
  const [list, setList] = useState<"inShop" | "overdue" | null>(null);
  const { status: statusView } = Route.useSearch();

  const today = todayIso();
  const month = today.slice(0, 7);

  const stats = useMemo(() => {
    const inShop = jobs.filter((j) => ACTIVE_STATUSES.includes(j.status) && j.status !== "queued");
    const overdue = inShop.filter((j) => j.promisedAt && j.promisedAt < today);
    const ready = jobs.filter((j) => j.status === "ready");
    const queued = jobs.filter((j) => j.status === "queued");
    const queuedToday = queued.filter((j) => appointmentDay(j.appointmentAt) === today);
    const monthJobs = jobs.filter(
      (j) =>
        j.status !== "queued" &&
        j.status !== "cancelled" &&
        j.receivedAt.startsWith(month),
    );
    const profit = monthJobs.reduce((s, j) => s + jobProfit(j), 0);
    const revenue = monthJobs.reduce((s, j) => s + jobActualRevenue(j), 0);
    const openJobs = jobs.filter((j) => j.status !== "cancelled" && j.status !== "queued");
    return {
      inShop: inShop.length,
      overdue: overdue.length,
      ready: ready.length,
      queued: queued.length,
      queuedToday: queuedToday.length,
      profit,
      revenue,
      receivable: insuranceReceivable(openJobs),
    };
  }, [jobs, month, today]);

  const queuedTodayJobs = useMemo(
    () =>
      jobs
        .filter((j) => j.status === "queued" && appointmentDay(j.appointmentAt) === today)
        .sort((a, b) => a.appointmentAt.localeCompare(b.appointmentAt)),
    [jobs, today],
  );

  const dueSoon = useMemo(() => {
    return jobs
      .filter((j) => ACTIVE_STATUSES.includes(j.status) && j.status !== "queued")
      .sort((a, b) => (a.promisedAt || "9").localeCompare(b.promisedAt || "9"))
      .slice(0, 6);
  }, [jobs]);

  const payoutDue = useMemo(() => paymentDueClaims(jobs, today).slice(0, 5), [jobs, today]);

  const hits = q.trim() ? searchJobs(jobs, customers, q).slice(0, 8) : [];
  const urgent = useMemo(
    () => visibleAlerts(deriveQueueAlerts(jobs, customers, shop), shop.dismissedAlerts).filter((a) => a.urgent),
    [jobs, customers, shop],
  );

  if (statusView) {
    return <StatusSheet status={statusView} jobs={jobs.filter((job) => job.status === statusView)} customers={customers} />;
  }

  return (
    <div className="grid gap-6">
      <header className="flex flex-col gap-1">
        <p className="text-sm text-muted">{shop.name}</p>
        <h1 className="font-display text-3xl font-semibold tracking-tight">งานวันนี้</h1>
        <p className="text-sm text-muted">บัญชีนี้ใช้ร่วมกันได้ทุกเครื่องในอู่</p>
      </header>

      <form
        className="relative"
        onSubmit={(e) => e.preventDefault()}
      >
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="ค้นหาทะเบียน ชื่อลูกค้า เลขงาน"
          className="h-12 pl-10"
          aria-label="ค้นหางาน"
        />
      </form>

      {hits.length > 0 ? (
        <section className="grid gap-2">
          <p className="text-xs font-medium tracking-wide text-muted uppercase">
            ผลการค้นหา {hits.length} งาน
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {hits.map((job) => (
              <JobCard key={job.id} job={job} customer={customerOf(job, customers)} />
            ))}
          </div>
        </section>
      ) : null}

      {urgent.length > 0 ? (
        <Card className="flex flex-col gap-2 p-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-display font-semibold text-danger">แจ้งเตือน {urgent.length} รายการ</p>
              <p className="text-sm text-muted">
                {urgent[0].title} · {urgent[0].plate}
                {urgent.length > 1 ? ` และอีก ${urgent.length - 1} รายการ` : ""}
              </p>
            </div>
            <Button asChild variant="secondary" size="sm">
              <Link to={urgent[0].kind.endsWith("_pay") ? "/reports" : "/queue"}>
                {urgent[0].kind.endsWith("_pay") ? "ดูนัดรับเงิน" : "เปิดตารางนัดคิว"}
                <ArrowRight className="size-4" />
              </Link>
            </Button>
          </div>
          <ul className="grid gap-1">
            {urgent.slice(0, 4).map((a) => (
              <li key={a.key} className="flex items-baseline justify-between gap-3 text-sm">
                <span className="plate">{a.plate}</span>
                <span className="truncate text-muted">
                  {a.title}
                  {a.detail ? ` · ${a.detail.split(" · ").pop()}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          label="งานค้างในอู่"
          value={String(stats.inShop)}
          hint={list === "inShop" ? "กำลังดูรายละเอียด" : "กดดูรายละเอียด · ยังไม่ส่งรถ"}
          icon={ClipboardList}
          active={list === "inShop"}
          onClick={() => setList((current) => (current === "inShop" ? null : "inShop"))}
        />
        <Kpi
          label="เลยนัดส่ง"
          value={String(stats.overdue)}
          hint={list === "overdue" ? "กำลังดูรายละเอียด" : "กดดูรายละเอียด · ต้องโทรนัดใหม่"}
          icon={AlertTriangle}
          warn={stats.overdue > 0}
          active={list === "overdue"}
          onClick={() => setList((current) => (current === "overdue" ? null : "overdue"))}
        />
        <Kpi
          label="รายได้เดือนนี้"
          value={baht(stats.revenue)}
          hint="จ่ายจริง / ประกันอนุมัติ"
          icon={Wallet}
        />
        <Kpi
          label="กำไรเดือนนี้"
          value={baht(stats.profit)}
          hint="จ่ายจริงหรืออนุมัติ − ต้นทุน"
          icon={TrendingUp}
        />
      </section>

      {list ? (
        <ShopListTable
          title={list === "inShop" ? "งานค้างในอู่" : "เลยนัดส่ง"}
          note={list === "inShop" ? "รถที่รับเข้าแล้วและยังไม่ส่ง" : "เลยวันนัดส่งแล้ว ยังอยู่ในอู่"}
          jobs={
            list === "inShop"
              ? jobs
                  .filter((job) => ACTIVE_STATUSES.includes(job.status) && job.status !== "queued")
                  .sort((a, b) => (a.promisedAt || "9").localeCompare(b.promisedAt || "9"))
              : jobs
                  .filter((job) => ACTIVE_STATUSES.includes(job.status) && job.status !== "queued" && job.promisedAt && job.promisedAt < today)
                  .sort((a, b) => a.promisedAt.localeCompare(b.promisedAt))
          }
          customers={customers}
          today={today}
          lateOnly={list === "overdue"}
        />
      ) : null}

      {stats.receivable > 0 || payoutDue.length > 0 ? (
        <Card className="grid gap-3 p-4">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="font-display font-semibold">เงินประกันค้างรับ {baht(stats.receivable)}</p>
              <p className="text-sm text-muted">นัดรับเงินจากประกัน — แยกตามใบเคลม</p>
            </div>
            <Button asChild variant="ghost" size="sm">
              <Link to="/reports">ดูรายงาน</Link>
            </Button>
          </div>
          {payoutDue.length > 0 ? (
            <ul className="grid gap-2">
              {payoutDue.map(({ job, claim }) => (
                <li key={`${job.id}-${claim.id}`}>
                  <Link
                    to="/jobs/$jobId"
                    params={{ jobId: job.id }}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg px-1 py-1 hover:bg-surface-2"
                  >
                    <span className="plate">{job.plate}</span>
                    <span className="min-w-0 flex-1 truncate text-sm text-muted">
                      {claimTitleLabel(claim.title)}
                      {claim.claimNumber ? ` · ${claim.claimNumber}` : ""}
                    </span>
                    <ClaimPaymentBadge status={claim.paymentStatus} />
                    <span
                      className={cn(
                        "text-sm tabular",
                        claim.paymentDueAt < today ? "font-medium text-danger" : "text-muted",
                      )}
                    >
                      {claim.paymentDueAt === today ? "วันนี้" : claim.paymentDueAt}
                      {` · ${baht(claimOutstanding(claim))}`}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button asChild size="lg">
          <Link to="/intake">
            <Plus className="size-4" />
            รับรถเข้าอู่
          </Link>
        </Button>
        <Button asChild variant="secondary" size="lg">
          <Link to="/intake" search={{ mode: "queue" }}>
            นัดคิวรอเข้าจอด
          </Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/queue">ตารางนัดคิว</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/board">กระดานงาน</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/reports">รายงานเจ้านาย</Link>
        </Button>
      </div>

      {jobs.length === 0 ? (
        <Card className="p-5">
          <p className="font-display font-semibold">
            {cloudNote ? "ยังดึงใบงานจากคลาวด์ไม่ได้" : "ยังไม่มีงานในบัญชีนี้"}
          </p>
          <p className="mt-1 text-sm text-muted">
            {cloudNote || "กดรับรถเข้าอู่เพื่อเริ่มใบงานแรก"}
          </p>
        </Card>
      ) : null}

      {queuedTodayJobs.length > 0 ? (
        <section className="grid gap-3">
          <div className="flex items-end justify-between">
            <h2 className="font-display text-lg font-semibold">
              รอเข้าจอดวันนี้ {queuedTodayJobs.length}
            </h2>
            <Link to="/queue" className="text-sm font-medium text-accent">
              ตารางนัดคิว
            </Link>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {queuedTodayJobs.map((job) => (
              <JobCard key={job.id} job={job} customer={customerOf(job, customers)} />
            ))}
          </div>
        </section>
      ) : null}

      {dueSoon.length > 0 ? (
        <section className="grid gap-3">
          <div className="flex items-end justify-between">
            <h2 className="font-display text-lg font-semibold">คิวส่งใกล้สุด</h2>
            <Link to="/board" className="text-sm font-medium text-accent">
              ดูทั้งหมด
            </Link>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {dueSoon.map((job) => (
              <JobCard key={job.id} job={job} customer={customerOf(job, customers)} />
            ))}
          </div>
        </section>
      ) : null}

      {jobs.length > 0 ? (
        <section className="grid gap-3">
          <h2 className="font-display text-lg font-semibold">สรุปสถานะ</h2>
          <p className="text-center text-sm text-muted">กดการ์ดเพื่อเปิดตารางของสถานะนั้นในแท็บใหม่</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {SUMMARY_STATUSES.map((st) => {
              const n = jobs.filter((j) => j.status === st).length;
              return (
                <Link
                  key={st}
                  to="/"
                  search={{ status: st }}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-xl bg-surface p-4 text-center shadow-border transition-colors hover:bg-surface-2"
                >
                  <p className="text-base font-medium">{STATUS_LABEL[st]}</p>
                  <p className="font-display mt-1 text-3xl font-semibold tabular">{n}</p>
                  <p className="mt-1 text-sm text-muted">เปิดตาราง</p>
                </Link>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function StatusSheet({ status, jobs, customers }: { status: JobStatus; jobs: Job[]; customers: Customer[] }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "received", dir: "desc" });
  const rows = useMemo(() => {
    const list = [...jobs];
    list.sort((a, b) => {
      const av = sortValue(a, customers, sort.key);
      const bv = sortValue(b, customers, sort.key);
      const emptyA = !av;
      const emptyB = !bv;
      if (emptyA !== emptyB) return emptyA ? 1 : -1;
      const cmp = av.localeCompare(bv, "th", { numeric: true });
      return sort.dir === "asc" ? cmp : -cmp;
    });
    return list;
  }, [jobs, customers, sort]);
  const columns: Array<{ key: SortKey; label: string; width: string }> = [
    { key: "index", label: "ลำดับ", width: "6%" },
    { key: "plate", label: "ทะเบียน", width: "13%" },
    { key: "name", label: "ลูกค้า", width: "15%" },
    { key: "brand", label: "รถ", width: "15%" },
    { key: "type", label: "ประเภท", width: "13%" },
    { key: "status", label: "สถานะ", width: "10%" },
    { key: "received", label: "รับเข้า", width: "11%" },
    { key: "promised", label: "นัดส่ง", width: "11%" },
    { key: "mechanic", label: "ช่าง", width: "6%" },
  ];
  const sorts: Array<{ key: SortKey; dir: "asc" | "desc"; label: string }> = [
    { key: "name", dir: "asc", label: "ชื่อ" },
    { key: "brand", dir: "asc", label: "ยี่ห้อรถ" },
    { key: "type", dir: "asc", label: "เงินสด" },
    { key: "type", dir: "desc", label: "ประกัน" },
    { key: "received", dir: "desc", label: "รับเข้า" },
    { key: "promised", dir: "asc", label: "นัดส่ง" },
  ];

  function pickSort(key: SortKey, dir: "asc" | "desc" = "asc") {
    setSort((current) => (current.key === key && current.dir === dir ? { key, dir: dir === "asc" ? "desc" : "asc" } : { key, dir }));
  }

  return (
    <section className="full-sheet grid gap-4 px-3 md:px-6">
      <div className="text-center">
        <h1 className="font-display text-3xl font-semibold">{STATUS_LABEL[status]}</h1>
        <p className="mt-1 text-lg text-muted">{rows.length} คัน · {STATUS_HINT[status]} · กดหัวคอลัมน์หรือปุ่มด้านล่างเพื่อเรียง</p>
        <Link to="/" className="mt-2 inline-block text-base font-medium text-accent">กลับหน้าหลัก</Link>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {sorts.map((item) => {
          const on = sort.key === item.key && sort.dir === item.dir;
          return (
            <button
              key={item.label}
              type="button"
              onClick={() => pickSort(item.key, item.dir)}
              className={cn(
                "min-h-11 rounded-xl px-4 text-base font-semibold",
                on ? "bg-primary text-primary-foreground" : "bg-surface shadow-border",
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      <div className="overflow-x-auto rounded-xl bg-surface shadow-border">
        <table className="fit-table">
          <colgroup>
            {columns.map((column) => (
              <col key={column.key} style={{ width: column.width }} />
            ))}
          </colgroup>
          <thead>
            <tr className="border-b border-border bg-surface-2 text-base text-black">
              {columns.map((column) => (
                <th key={column.key} className="px-2 py-2 font-semibold">
                  <button type="button" className="w-full cursor-pointer py-1" onClick={() => pickSort(column.key, column.key === "received" ? "desc" : "asc")}>
                    {column.label}
                    {sort.key === column.key ? (sort.dir === "asc" ? " ↑" : " ↓") : ""}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((job, index) => {
              const customer = customerOf(job, customers);
              return (
                <tr key={job.id} className="border-b border-border align-middle last:border-0">
                  <td className="px-3 py-4 tabular">{index + 1}</td>
                  <td className="px-3 py-4 break-words">
                    <Link to="/jobs/$jobId" params={{ jobId: job.id }} className="plate text-xl hover:underline">{job.plate}</Link>
                    <span className="mt-1 block text-sm">{job.jobNumber}</span>
                  </td>
                  <td className="px-3 py-4 break-words">
                    <span className="block">{customer?.name || "—"}</span>
                    {customer?.phone ? <span className="mt-1 block text-sm">{customer.phone}</span> : null}
                  </td>
                  <td className="px-3 py-4 break-words">{[job.brand, job.model, job.year].filter(Boolean).join(" ") || "—"}</td>
                  <td className="px-3 py-4 break-words">{jobTypeLabel(job)}</td>
                  <td className="px-3 py-4"><StatusBadge status={job.status} /></td>
                  <td className="px-3 py-4">{job.receivedAt ? formatDate(job.receivedAt) : "—"}</td>
                  <td className="px-3 py-4">{job.promisedAt ? formatDate(job.promisedAt) : "—"}</td>
                  <td className="px-3 py-4 break-words">{job.mechanic || "—"}</td>
                </tr>
              );
            })}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-3 py-10 text-center text-muted">ไม่มีรถในสถานะนี้</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type SortKey = "index" | "plate" | "name" | "brand" | "type" | "status" | "received" | "promised" | "mechanic";

function sortValue(job: Job, customers: Customer[], key: SortKey): string {
  const customer = customerOf(job, customers);
  if (key === "plate") return job.plate || "";
  if (key === "name") return customer?.name || "";
  if (key === "brand") return [job.brand, job.model, job.year].filter(Boolean).join(" ");
  if (key === "type") return job.jobType === "cash" ? "เงินสด" : "ประกัน";
  if (key === "status") return STATUS_LABEL[job.status];
  if (key === "received") return job.receivedAt || "";
  if (key === "promised") return job.promisedAt || "";
  if (key === "mechanic") return job.mechanic || "";
  return job.jobNumber || "";
}

function Kpi({
  label,
  value,
  hint,
  icon: Icon,
  warn,
  active,
  onClick,
}: {
  label: string;
  value: string;
  hint: string;
  icon: typeof ClipboardList;
  warn?: boolean;
  active?: boolean;
  onClick?: () => void;
}) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs text-muted">{label}</p>
        <Icon className={cn("size-4", warn ? "text-danger" : "text-subtle")} />
      </div>
      <p className={cn("font-display mt-2 text-2xl font-semibold tabular", warn && "text-danger")}>{value}</p>
      <p className="mt-1 text-xs text-subtle">{hint}</p>
    </>
  );
  if (!onClick) return <Card className="p-4">{body}</Card>;
  return (
    <Card className={cn("p-4 text-left", active && "ring-2 ring-primary")}>
      <button type="button" className="w-full cursor-pointer text-left" onClick={onClick}>
        {body}
      </button>
    </Card>
  );
}

function dayGap(from: string, to: string): number {
  if (!from || !to) return 0;
  const start = new Date(`${from.slice(0, 10)}T12:00:00+07:00`).getTime();
  const end = new Date(`${to.slice(0, 10)}T12:00:00+07:00`).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.round((end - start) / 86_400_000);
}

function ShopListTable({
  title,
  note,
  jobs,
  customers,
  today,
  lateOnly,
}: {
  title: string;
  note: string;
  jobs: Job[];
  customers: Customer[];
  today: string;
  lateOnly: boolean;
}) {
  const updateJob = useGarage((s) => s.updateJob);
  const columns = [
    { label: "ลำดับ", width: "5%" },
    { label: "ทะเบียน", width: "11%" },
    { label: "ลูกค้า", width: "13%" },
    { label: "รถ", width: "12%" },
    { label: "ประเภท", width: "11%" },
    { label: "สถานะ", width: "9%" },
    { label: "รับเข้า", width: "14%" },
    { label: "นัดส่ง", width: "14%" },
    { label: lateOnly ? "เลยนัด" : "อยู่ในอู่", width: "6%" },
    { label: "ช่าง", width: "5%" },
  ];
  return (
    <section className="full-sheet grid gap-3 px-2 md:px-4">
      <div className="text-center">
        <h2 className="font-display text-2xl font-semibold">{title}</h2>
        <p className="text-base text-muted">{jobs.length} คัน · {note}</p>
      </div>
      <div className="overflow-x-auto rounded-xl bg-surface shadow-border">
        <table className="fit-table">
          <colgroup>
            {columns.map((column) => (
              <col key={column.label} style={{ width: column.width }} />
            ))}
          </colgroup>
          <thead className="text-sm text-black">
            <tr className="border-b border-border">
              {columns.map((column) => (
                <th key={column.label} className="px-1 py-2 text-center font-semibold">{column.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {jobs.map((job, index) => {
              const customer = customerOf(job, customers);
              const late = job.promisedAt && job.promisedAt < today ? dayGap(job.promisedAt, today) : 0;
              const stayed = dayGap(job.receivedAt, today);
              return (
                <tr key={job.id} className="border-b border-border align-middle last:border-0">
                  <td className="px-1 py-2 tabular">{index + 1}</td>
                  <td className="px-1 py-2 break-words">
                    <Link to="/jobs/$jobId" params={{ jobId: job.id }} className="plate text-lg hover:underline">{job.plate}</Link>
                    <span className="mt-1 block text-sm">{job.jobNumber}</span>
                  </td>
                  <td className="px-1 py-2 break-words">
                    <span className="block">{customer?.name || "—"}</span>
                    {customer?.phone ? <span className="mt-1 block text-sm">{customer.phone}</span> : null}
                  </td>
                  <td className="px-1 py-2 break-words">{[job.brand, job.model].filter(Boolean).join(" ") || "—"}</td>
                  <td className="px-1 py-2 break-words">{jobTypeLabel(job)}</td>
                  <td className="px-1 py-2"><StatusBadge status={job.status} /></td>
                  <td className="px-1 py-2">
                    <DayEdit
                      value={job.receivedAt}
                      onChange={(day) => updateJob(job.id, { receivedAt: withDay(job.receivedAt, day) })}
                    />
                  </td>
                  <td className="px-1 py-2">
                    <DayEdit
                      value={job.promisedAt}
                      onChange={(day) => updateJob(job.id, { promisedAt: day })}
                    />
                  </td>
                  <td className={cn("px-1 py-2 font-semibold", late > 0 && "text-[#c4121a]")}>
                    {lateOnly ? (late > 0 ? `${late} วัน` : "—") : stayed > 0 ? `${stayed} วัน` : "วันนี้"}
                  </td>
                  <td className="px-1 py-2 break-words">{job.mechanic || "—"}</td>
                </tr>
              );
            })}
            {jobs.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-3 py-8 text-center text-muted">ไม่มีรายการในหัวข้อนี้</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function withDay(current: string, day: string): string {
  if (!day) return "";
  const time = current.length >= 16 ? current.slice(11, 16) : "";
  return time ? `${day}T${time}` : day;
}

function DayEdit({ value, onChange }: { value: string; onChange: (isoDay: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(() => (value ? formatDate(value) : ""));
  const day = /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : "";

  useEffect(() => {
    setText(value ? formatDate(value) : "");
  }, [value]);

  function commit() {
    if (!text.trim()) {
      onChange("");
      return;
    }
    const iso = parseDayInput(text);
    if (!iso) {
      setText(value ? formatDate(value) : "");
      return;
    }
    onChange(iso);
    setText(formatDate(iso));
  }

  return (
    <div className="relative mx-auto w-full">
      <Input
        inputMode="numeric"
        placeholder="วว/ดด/ปป"
        value={text}
        aria-label="วันที่"
        className="h-11 w-full px-2 pr-12 text-center text-base"
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          }
        }}
      />
      <button
        type="button"
        className="absolute inset-y-0.5 right-0.5 flex w-11 items-center justify-center rounded-lg text-foreground"
        aria-label="เปิดปฏิทิน"
        onClick={() => setOpen(true)}
      >
        <Calendar className="size-5" />
      </button>
      {open ? (
        <DayCalendar
          value={day}
          onClose={() => setOpen(false)}
          onPick={(next) => {
            onChange(next);
            setText(next ? formatDate(next) : "");
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

const TH_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const TH_DAYS = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];

function DayCalendar({
  value,
  onPick,
  onClose,
}: {
  value: string;
  onPick: (isoDay: string) => void;
  onClose: () => void;
}) {
  const today = todayIso();
  const base = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : today;
  const [cursor, setCursor] = useState(() => base.slice(0, 7));
  const year = Number(cursor.slice(0, 4));
  const month = Number(cursor.slice(5, 7));
  const first = new Date(year, month - 1, 1).getDay();
  const count = new Date(year, month, 0).getDate();
  const cells: Array<number | null> = Array.from({ length: first }, () => null);
  for (let day = 1; day <= count; day += 1) cells.push(day);
  while (cells.length % 7) cells.push(null);

  function shift(by: number) {
    const next = new Date(year, month - 1 + by, 1);
    setCursor(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-2xl bg-surface p-4 shadow-border"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <button type="button" className="flex size-12 items-center justify-center rounded-xl text-2xl" aria-label="เดือนก่อน" onClick={() => shift(-1)}>
            ‹
          </button>
          <p className="text-center text-xl font-semibold">{TH_MONTHS[month - 1]} {year + 543}</p>
          <button type="button" className="flex size-12 items-center justify-center rounded-xl text-2xl" aria-label="เดือนถัดไป" onClick={() => shift(1)}>
            ›
          </button>
        </div>
        <div className="grid grid-cols-7 text-center text-base font-semibold text-muted">
          {TH_DAYS.map((label) => (
            <div key={label} className="py-2">{label}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {cells.map((day, index) => {
            if (!day) return <div key={`x-${index}`} />;
            const iso = `${cursor}-${String(day).padStart(2, "0")}`;
            const selected = iso === value;
            const isToday = iso === today;
            return (
              <button
                key={iso}
                type="button"
                className={cn(
                  "flex h-12 items-center justify-center rounded-xl text-lg font-semibold",
                  selected ? "bg-primary text-primary-foreground" : "hover:bg-surface-2",
                  isToday && !selected && "ring-2 ring-primary",
                )}
                onClick={() => onPick(iso)}
              >
                {day}
              </button>
            );
          })}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button type="button" className="h-12 rounded-xl bg-surface-2 text-base font-semibold" onClick={() => onPick(today)}>
            วันนี้
          </button>
          <button type="button" className="h-12 rounded-xl bg-surface-2 text-base font-semibold" onClick={onClose}>
            ปิด
          </button>
        </div>
      </div>
    </div>
  );
}
