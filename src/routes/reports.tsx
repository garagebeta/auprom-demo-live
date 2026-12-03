import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { MoneyPayEditor } from "@/components/money-pay";
import { ClaimPaymentBadge, StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NativeSelect, Input } from "@/components/ui/input";
import { isInNetworkInsurer, jobTypeLabel, STATUS_LABEL } from "@/lib/constants";
import {
  flattenClaims,
  paymentDueClaims,
  claimOutstanding,
  claimTitleLabel,
} from "@/lib/claims";
import {
  baht,
  formatDate,
  jobActualRevenue,
  jobCharge,
  jobCost,
  jobBalance,
  jobPaid,
  jobProfit,
  jobMoneyPayStatus,
  jobOutstanding,
  MONEY_PAY_OPTIONS,
  todayIso,
} from "@/lib/format";
import { cashPlanCount } from "@/lib/installments";
import {
  inPeriod,
  inYearToDate,
  listPeriodOptions,
  PERIOD_LABEL,
  PERIOD_SHORT,
  periodKey,
  periodTitle,
  type PeriodKind,
} from "@/lib/period";
import { customerOf, searchJobs, useGarage } from "@/lib/store";
import type { Customer, Job } from "@/lib/types";
import { Field } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/reports")({ component: ReportsPage });

function arrangeTable<T extends { label: string; rem: number }>(columns: readonly T[]) {
  const rem = columns.reduce((sum, column) => sum + column.rem, 0);
  return { minWidth: `${rem}rem`, columns };
}

type ReportSortKey = "customer" | "status" | "received" | "revenue" | "profit" | "charge" | "paid" | "balance" | "due";
type ReportSort = { key: ReportSortKey; dir: "asc" | "desc" };
const MONEY_SORT = new Set<ReportSortKey>(["revenue", "profit", "charge", "paid", "balance", "due"]);

function toggleSort(current: ReportSort | null, key: ReportSortKey): ReportSort {
  if (current?.key === key) return { key, dir: current.dir === "desc" ? "asc" : "desc" };
  return { key, dir: MONEY_SORT.has(key) ? "desc" : "asc" };
}

function reportMoney(job: Job, key: ReportSortKey): number | null {
  if (key === "revenue") return jobActualRevenue(job);
  if (key === "profit") return jobProfit(job);
  if (key === "charge") return jobCharge(job);
  if (key === "paid") return jobPaid(job);
  if (key === "balance" || key === "due") return jobBalance(job);
  return null;
}

function compareReport(a: Job, b: Job, sort: ReportSort, customers: Customer[]) {
  const sign = sort.dir === "asc" ? 1 : -1;
  const money = reportMoney(a, sort.key);
  if (money !== null) return (money - (reportMoney(b, sort.key) ?? 0)) * sign;
  if (sort.key === "customer") {
    const left = customerOf(a, customers)?.name || "";
    const right = customerOf(b, customers)?.name || "";
    return left.localeCompare(right, "th", { numeric: true, sensitivity: "base" }) * sign;
  }
  if (sort.key === "status") {
    return STATUS_LABEL[a.status].localeCompare(STATUS_LABEL[b.status], "th", { numeric: true }) * sign;
  }
  return (a.receivedAt || "").localeCompare(b.receivedAt || "") * sign;
}

function SortButton({
  label,
  sortKey,
  sort,
  onSort,
  align = "left",
}: {
  label: string;
  sortKey: ReportSortKey;
  sort: ReportSort | null;
  onSort: (key: ReportSortKey) => void;
  align?: "left" | "right";
}) {
  const on = sort?.key === sortKey;
  return (
    <button
      type="button"
      className={cn("inline-flex items-center gap-1 font-semibold text-black", align === "right" && "justify-end")}
      onClick={() => onSort(sortKey)}
    >
      {label}
      <span aria-hidden className="inline-flex flex-col text-[8px] leading-[8px]">
        <span className={on && sort.dir === "asc" ? "text-black" : "opacity-35"}>▲</span>
        <span className={on && sort.dir === "desc" ? "text-black" : "opacity-35"}>▼</span>
      </span>
    </button>
  );
}

const REPORT_STATUS = "min-h-10 px-4 py-2 text-lg font-semibold";

function ReportsPage() {
  const jobs = useGarage((s) => s.jobs);
  const customers = useGarage((s) => s.customers);
  const shop = useGarage((s) => s.shop);
  const updateJob = useGarage((s) => s.updateJob);
  const [kind, setKind] = useState<PeriodKind>("month");
  const [key, setKey] = useState(() => periodKey("month"));
  const [payFilter, setPayFilter] = useState<"all" | "cash" | "insurance" | "partial">("all");
  const [netFilter, setNetFilter] = useState<"all" | "in" | "out">("all");
  const [company, setCompany] = useState("");
  const [query, setQuery] = useState("");
  const [summary, setSummary] = useState<SummaryId | null>(null);
  const [bookSort, setBookSort] = useState<ReportSort | null>(null);
  const [cashSort, setCashSort] = useState<ReportSort | null>(null);
  const [claimSort, setClaimSort] = useState<ReportSort | null>(null);
  const summaryRef = useRef<HTMLElement>(null);

  const options = useMemo(() => listPeriodOptions(kind), [kind]);
  const today = todayIso();

  const scoped = useMemo(
    () =>
      jobs.filter(
        (j) =>
          j.status !== "cancelled" &&
          j.status !== "queued" &&
          inPeriod(j.receivedAt, kind, key),
      ),
    [jobs, kind, key],
  );

  const totals = useMemo(() => {
    const revenue = scoped.reduce((s, j) => s + jobActualRevenue(j), 0);
    const cost = scoped.reduce((s, j) => s + jobCost(j), 0);
    const profit = scoped.reduce((s, j) => s + jobProfit(j), 0);
    const cash = scoped.filter((j) => j.jobType === "cash");
    const ins = scoped.filter((j) => j.jobType === "insurance");
    const delivered = scoped.filter((j) => j.status === "delivered");
    const claimRows = flattenClaims(ins);
    return {
      revenue,
      cost,
      profit,
      margin: revenue ? (profit / revenue) * 100 : 0,
      count: scoped.length,
      cashCount: cash.length,
      insCount: ins.length,
      claimCount: claimRows.length,
      cashRev: cash.reduce((s, j) => s + jobActualRevenue(j), 0),
      insRev: ins.reduce((s, j) => s + jobActualRevenue(j), 0),
      cashProfit: cash.reduce((s, j) => s + jobProfit(j), 0),
      insProfit: ins.reduce((s, j) => s + jobProfit(j), 0),
      delivered: delivered.length,
    };
  }, [scoped]);

  const deliveredDue = useMemo(
    () => jobs.filter((job) => job.status === "delivered" && jobMoneyPayStatus(job) !== "paid"),
    [jobs],
  );
  const deliveredDueTotal = useMemo(
    () => deliveredDue.reduce((sum, job) => sum + Math.max(jobOutstanding(job), jobBalance(job)), 0),
    [deliveredDue],
  );
  const dueClaims = useMemo(() => paymentDueClaims(scoped, today), [scoped, today]);
  const openJobs = useMemo(
    () => jobs.filter((job) => job.status !== "cancelled" && job.status !== "queued"),
    [jobs],
  );
  const cashDue = useMemo(
    () =>
      openJobs.filter(
        (job) =>
          job.jobType === "cash" &&
          jobMoneyPayStatus(job) === "due" &&
          inYearToDate(job.receivedAt, kind, key),
      ),
    [openJobs, kind, key],
  );
  const insDueJobs = useMemo(
    () =>
      openJobs.filter(
        (job) =>
          job.jobType === "insurance" &&
          jobMoneyPayStatus(job) === "due" &&
          inYearToDate(job.receivedAt, kind, key),
      ),
    [openJobs, kind, key],
  );
  const cashDueTotal = useMemo(() => cashDue.reduce((sum, job) => sum + jobBalance(job), 0), [cashDue]);
  const insDueTotal = useMemo(
    () => insDueJobs.reduce((sum, job) => sum + jobActualRevenue(job), 0),
    [insDueJobs],
  );
  const insurers = useMemo(() => {
    const names = new Set<string>();
    for (const job of scoped) {
      if (job.jobType !== "insurance") continue;
      const name = job.insuranceCompany.trim();
      if (!name) continue;
      if (netFilter === "in" && !isInNetworkInsurer(name)) continue;
      if (netFilter === "out" && isInNetworkInsurer(name)) continue;
      names.add(name);
    }
    return [...names].sort((a, b) => a.localeCompare(b, "th"));
  }, [scoped, netFilter]);
  const bookRows = useMemo(() => {
    return scoped
      .filter((job) => {
        if (payFilter === "cash" && job.jobType !== "cash") return false;
        if (payFilter === "insurance" && job.jobType !== "insurance") return false;
        if (payFilter === "partial" && jobMoneyPayStatus(job) !== "partial") return false;
        if (payFilter === "insurance") {
          const name = job.insuranceCompany.trim();
          if (netFilter === "in" && !isInNetworkInsurer(name)) return false;
          if (netFilter === "out" && (isInNetworkInsurer(name) || !name)) return false;
          if (company && name !== company) return false;
        }
        return true;
      })
      .filter((job) => {
        const q = query.trim().toLowerCase();
        if (!q) return true;
        if (searchJobs([job], customers, q).length > 0) return true;
        return (job.moneyNote || "").toLowerCase().includes(q);
      })
      .sort((a, b) =>
        bookSort ? compareReport(a, b, bookSort, customers) : (b.receivedAt || "").localeCompare(a.receivedAt || ""),
      );
  }, [scoped, payFilter, netFilter, company, query, customers, bookSort]);
  const cashRows = useMemo(() => {
    const found = query.trim() ? searchJobs(cashDue, customers, query) : cashDue;
    return cashSort ? [...found].sort((a, b) => compareReport(a, b, cashSort, customers)) : found;
  }, [cashDue, cashSort, customers, query]);
  const claimRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const found = q
      ? dueClaims.filter(({ job }) => searchJobs([job], customers, query).length > 0)
      : dueClaims;
    if (!claimSort) return found;
    const sign = claimSort.dir === "asc" ? 1 : -1;
    return [...found].sort((a, b) => (claimOutstanding(a.claim) - claimOutstanding(b.claim)) * sign);
  }, [dueClaims, claimSort, customers, query]);
  const bookLayout = arrangeTable([
    { label: "ลำดับ", rem: 4.5 },
    { label: "ทะเบียน", rem: 9 },
    { label: "สถานะรถ", rem: 11 },
    { label: "ลูกค้า", rem: 13 },
    { label: "ประเภท", rem: 12 },
    { label: "ยอด", rem: 11 },
    { label: "กำไร", rem: 8.5 },
    { label: "สถานะการเงิน", rem: 18 },
  ]);

  function openSummary(id: SummaryId) {
    setSummary(id);
    window.setTimeout(() => summaryRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 40);
  }

  function showAll() {
    setSummary(null);
  }

  return (
    <div className="grid gap-6">
      <Input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="ค้นหาป้ายทะเบียน ชื่อ หรือเบอร์โทร"
        aria-label="ค้นหาป้ายทะเบียน ชื่อ หรือเบอร์โทร"
        className="h-12 text-base"
      />
      <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-base text-muted">รายงานเจ้านาย · {shop.name}</p>
          <h1 className="font-display text-3xl font-semibold tracking-tight">สรุปผลประกอบการ</h1>
          <p className="mt-1 text-base text-muted">{periodTitle(kind, key)}</p>
        </div>
        <div className="flex flex-col gap-2 sm:items-end">
          <div className="grid grid-cols-4 gap-1 rounded-xl bg-surface-2 p-1">
            {(Object.keys(PERIOD_LABEL) as PeriodKind[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setKind(k);
                  setKey(periodKey(k));
                }}
                className={cn(
                  "h-11 min-w-16 rounded-lg px-2 text-xs font-medium sm:text-sm",
                  kind === k ? "bg-surface text-foreground shadow-border" : "text-muted",
                )}
              >
                {PERIOD_SHORT[k]}
              </button>
            ))}
          </div>
          <Field label="เลือกช่วง" className="sm:w-72">
            <NativeSelect value={key} onChange={(e) => setKey(e.target.value)}>
              {options.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </div>
      </header>

      <section className="grid gap-3 lg:grid-cols-4">
        <Card className={cn("p-5 text-left lg:col-span-2", summary === null && "ring-2 ring-primary")}>
          <button type="button" className="w-full cursor-pointer text-left" onClick={showAll}>
            <p className="text-base text-muted">กำไร/ขาดทุน</p>
            <p
              className={cn(
                "font-display mt-1 text-3xl font-semibold tracking-tight tabular sm:text-4xl",
                totals.profit >= 0 ? "text-ok" : "text-danger",
              )}
            >
              {baht(totals.profit)}
            </p>
            <p className="mt-2 text-sm text-muted">
              มาร์จิน {totals.margin.toFixed(0)}% · ต้นทุน {baht(totals.cost)}
            </p>
            <p className="mt-1 text-sm font-medium">{summary === null ? "กำลังดูข้อมูลทั้งหมด" : "กดเพื่อดูข้อมูลทั้งหมด"}</p>
          </button>
        </Card>
        <Stat
          label="รายได้"
          value={baht(totals.revenue)}
          hint={summary === null ? "กำลังดูข้อมูลทั้งหมด" : "กดเพื่อดูข้อมูลทั้งหมด"}
          active={summary === null}
          onClick={showAll}
        />
        <Stat label="ต้นทุน" value={baht(totals.cost)} hint="อะไหล่ + ค่าแรง + อื่น" />
        <Stat
          label="งานเข้าอู่"
          value={String(totals.count)}
          hint={`ส่งแล้ว ${totals.delivered} · ไม่นับคิวรอเข้า`}
          active={summary === "intake"}
          onClick={() => openSummary("intake")}
        />
        <Stat
          label="งานเงินสด"
          value={baht(totals.cashProfit)}
          hint={`${totals.cashCount} งาน · รายได้ ${baht(totals.cashRev)}`}
          good={totals.cashProfit >= 0}
          active={summary === "cash"}
          onClick={() => openSummary("cash")}
        />
        <Stat
          label="งานประกัน"
          value={baht(totals.insProfit)}
          hint={`${totals.insCount} คัน · ${totals.claimCount} ใบเคลม`}
          good={totals.insProfit >= 0}
          active={summary === "insurance"}
          onClick={() => openSummary("insurance")}
        />
        <Stat
          label="ค้างชำระเงินสด"
          value={baht(cashDueTotal)}
          hint={`${cashDue.length} งาน · ยกยอดในปีนี้ เมื่อชำระแล้วหักออก`}
          warn={cashDue.length > 0}
          active={summary === "cashDue"}
          onClick={() => openSummary("cashDue")}
        />
        <Stat
          label="ค้างชำระจากประกัน"
          value={baht(insDueTotal)}
          hint={`${insDueJobs.length} งาน · ยกยอดในปีนี้ เมื่อประกันจ่ายแล้วหักออก`}
          warn={insDueJobs.length > 0}
          active={summary === "insDue"}
          onClick={() => openSummary("insDue")}
        />
        <Stat
          label="ส่งแล้ว-ค้างจ่าย"
          value={baht(deliveredDueTotal)}
          hint={`${deliveredDue.length} คัน · ส่งรถแล้ว แต่ยังค้างจ่าย`}
          warn={deliveredDue.length > 0}
          active={summary === "sentDue"}
          onClick={() => openSummary("sentDue")}
        />
        <Stat
          label="แผนภูมิ"
          value="กราฟ · วงกลม"
          hint="กดดูยอดสรุปทั้งหมด"
          active={summary === "charts"}
          onClick={() => openSummary("charts")}
        />
      </section>

      {summary === "charts" ? (
        <ChartBoard
          sectionRef={summaryRef}
          revenue={totals.revenue}
          cost={totals.cost}
          profit={totals.profit}
          cashRev={totals.cashRev}
          insRev={totals.insRev}
          cashDue={cashDueTotal}
          insDue={insDueTotal}
        />
      ) : summary === "sentDue" ? (
        <DeliveredDueTable sectionRef={summaryRef} jobs={searchJobs(deliveredDue, customers, query)} customers={customers} />
      ) : summary ? (
        <BossSummary
          sectionRef={summaryRef}
          kind={summary}
          jobs={searchJobs(
            summary === "intake"
              ? scoped
              : summary === "cash"
                ? scoped.filter((job) => job.jobType === "cash")
                : summary === "cashDue"
                  ? cashDue
                  : summary === "insDue"
                    ? insDueJobs
                    : scoped.filter((job) => job.jobType === "insurance"),
            customers,
            query,
          )}
          claims={[]}
          customers={customers}
        />
      ) : null}

      {summary === null ? (
      <>
      <section className="grid gap-3">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="font-display font-semibold">ค้างชำระเงินสด</h2>
            <p className="text-base text-muted">ยกยอดค้างจากทุกเดือนในปีนี้จนถึงช่วงที่เลือก เมื่อลูกค้าชำระแล้วหักออก ไม่ข้ามปี</p>
          </div>
          {cashDue.length > 0 ? (
            <p className="text-sm tabular text-muted">
              รวม {cashDue.length} คัน · {baht(cashDueTotal)}
            </p>
          ) : null}
        </div>
        <div className="overflow-x-auto rounded-xl bg-surface shadow-border">
          <table className="w-full min-w-[76rem] text-lg">
            <thead className="text-left text-base text-muted">
              <tr className="border-b border-border">
                <th className="w-14 px-4 py-3 font-medium">ลำดับ</th>
                <th className="px-4 py-3 font-medium">ทะเบียน</th>
                <th className="px-4 py-3 font-medium">
                  <SortButton label="ลูกค้า" sortKey="customer" sort={cashSort} onSort={(key) => setCashSort((current) => toggleSort(current, key))} />
                </th>
                <th className="px-4 py-3 font-medium">
                  <SortButton label="สถานะ" sortKey="status" sort={cashSort} onSort={(key) => setCashSort((current) => toggleSort(current, key))} />
                </th>
                <th className="px-4 py-3 font-medium">
                  <SortButton label="รับเข้า" sortKey="received" sort={cashSort} onSort={(key) => setCashSort((current) => toggleSort(current, key))} />
                </th>
                <th className="px-4 py-3 text-right font-medium">
                  <SortButton label="ยอดเรียกเก็บ" sortKey="charge" sort={cashSort} align="right" onSort={(key) => setCashSort((current) => toggleSort(current, key))} />
                </th>
                <th className="px-4 py-3 text-right font-medium">
                  <SortButton label="จ่ายจริง" sortKey="paid" sort={cashSort} align="right" onSort={(key) => setCashSort((current) => toggleSort(current, key))} />
                </th>
                <th className="px-4 py-3 font-medium">งวด</th>
                <th className="px-4 py-3 text-right font-medium">
                  <SortButton label="คงเหลือ" sortKey="balance" sort={cashSort} align="right" onSort={(key) => setCashSort((current) => toggleSort(current, key))} />
                </th>
                <th className="px-4 py-3 font-medium">สถานะการเงิน</th>
              </tr>
            </thead>
            <tbody>
              {cashRows.map((j, index) => {
                const c = customerOf(j, customers);
                const due = jobBalance(j);
                return (
                  <tr key={j.id} className="border-b border-border last:border-0">
                    <td className="tabular px-4 py-3 text-muted">{index + 1}</td>
                    <td className="px-4 py-3">
                      <Link to="/jobs/$jobId" params={{ jobId: j.id }} className="plate hover:underline">
                        {j.plate}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      {c?.name || "—"}
                      {c?.phone ? (
                        <a href={`tel:${c.phone}`} className="block text-xs text-muted hover:underline">
                          {c.phone}
                        </a>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={j.status} className={REPORT_STATUS} />
                    </td>
                    <td className="px-4 py-3 text-muted">{formatDate(j.receivedAt)}</td>
                    <td className="tabular px-4 py-3 text-right">{baht(jobCharge(j))}</td>
                    <td className="tabular px-4 py-3 text-right">{baht(jobPaid(j))}</td>
                    <td className="px-4 py-3 text-muted">
                      {cashPlanCount(j) ? `${(j.installments ?? []).filter((x) => x.paidAt).length}/${cashPlanCount(j)}` : "—"}
                    </td>
                    <td className="tabular px-4 py-3 text-right font-medium text-warn">{baht(due)}</td>
                    <td className="px-4 py-3">
                      <MoneyPayEditor prominent job={j} onChange={(patch) => updateJob(j.id, patch)} />
                    </td>
                  </tr>
                );
              })}
              {cashRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-muted">
                    {cashDue.length === 0 ? "ไม่มีค้างชำระเงินสด" : "ไม่พบจากคำค้น"}
                  </td>
                </tr>
              ) : (
                <tr className="bg-surface-2">
                  <td colSpan={8} className="px-4 py-3 text-sm font-medium">
                    รวมค้างชำระ
                  </td>
                  <td className="tabular px-4 py-3 text-right font-semibold text-warn">
                    {baht(cashDueTotal)}
                  </td>
                  <td />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {dueClaims.length > 0 ? (
        <section className="grid gap-3">
          <h2 className="font-display font-semibold">นัดรับเงินจากประกัน</h2>
          <div className="overflow-x-auto rounded-xl bg-surface shadow-border">
            <table className="w-full min-w-[68rem] text-lg">
              <thead className="text-left text-base text-muted">
                <tr className="border-b border-border">
                  <th className="w-14 px-4 py-3 font-medium">ลำดับ</th>
                  <th className="px-4 py-3 font-medium">ทะเบียน</th>
                  <th className="px-4 py-3 font-medium">สถานะรถ</th>
                  <th className="px-4 py-3 font-medium">ใบเคลม</th>
                  <th className="px-4 py-3 font-medium">สถานะเงิน</th>
                  <th className="px-4 py-3 font-medium">นัดรับเงิน</th>
                  <th className="px-4 py-3 text-right font-medium">
                    <SortButton label="ค้างรับ" sortKey="due" sort={claimSort} align="right" onSort={(key) => setClaimSort((current) => toggleSort(current, key))} />
                  </th>
                </tr>
              </thead>
              <tbody>
                {claimRows.map(({ job, claim }, index) => (
                  <tr key={`${job.id}-${claim.id}`} className="border-b border-border last:border-0">
                    <td className="tabular px-4 py-3 text-muted">{index + 1}</td>
                    <td className="px-4 py-3">
                      <Link to="/jobs/$jobId" params={{ jobId: job.id }} className="plate hover:underline">
                        {job.plate}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={job.status} className={REPORT_STATUS} />
                    </td>
                    <td className="px-4 py-3">
                      {claimTitleLabel(claim.title)}
                      {claim.claimNumber ? <span className="block text-xs text-muted">{claim.claimNumber}</span> : null}
                    </td>
                    <td className="px-4 py-3">
                      <ClaimPaymentBadge status={claim.paymentStatus} />
                    </td>
                    <td className={cn("px-4 py-3", claim.paymentDueAt < today ? "font-medium text-danger" : "text-muted")}>
                      {formatDate(claim.paymentDueAt)}
                      {claim.paymentDueAt < today ? " · เลยกำหนด" : claim.paymentDueAt === today ? " · วันนี้" : ""}
                    </td>
                    <td className="tabular px-4 py-3 text-right">{baht(claimOutstanding(claim))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="grid gap-3">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <h2 className="font-display font-semibold">สมุดบัญชีรถแต่ละคัน</h2>
            <p className="text-base text-muted">{bookRows.length} รายการ</p>
          </div>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1 sm:grid-cols-4">
            {(
              [
                ["all", "ทั้งหมด"],
                ["cash", "เงินสด"],
                ["insurance", "งานประกัน"],
                ["partial", "ชำระไม่ครบ"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setPayFilter(id);
                  if (id !== "insurance") {
                    setNetFilter("all");
                    setCompany("");
                  }
                }}
                className={cn(
                  "h-11 rounded-lg text-sm font-medium",
                  payFilter === id ? "bg-surface text-foreground shadow-border" : "text-muted",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {payFilter === "insurance" ? (
            <div className="grid gap-2 sm:grid-cols-[auto_minmax(0,16rem)] sm:items-end">
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-surface-2 p-1">
                {(
                  [
                    ["all", "ทุกบริษัท"],
                    ["in", "ในเครือ"],
                    ["out", "นอกเครือ"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setNetFilter(id);
                      setCompany("");
                    }}
                    className={cn(
                      "h-10 rounded-lg px-2 text-sm font-medium",
                      netFilter === id ? "bg-surface text-foreground shadow-border" : "text-muted",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <Field label="บริษัทประกัน">
                <NativeSelect value={company} onChange={(event) => setCompany(event.target.value)}>
                  <option value="">ทุกบริษัทในช่วงนี้</option>
                  {insurers.map((name) => (
                    <option key={name} value={name}>
                      {isInNetworkInsurer(name) ? `ในเครือ · ${name}` : `นอกเครือ · ${name}`}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </div>
          ) : null}
        </div>
        <div className="overflow-x-auto rounded-xl bg-surface shadow-border">
          <table className="w-full table-fixed text-lg" style={{ minWidth: bookLayout.minWidth }}>
            <colgroup>
              {bookLayout.columns.map((column) => (
                <col key={column.label} style={{ width: `${column.rem}rem` }} />
              ))}
            </colgroup>
            <thead className="text-left text-base text-muted">
              <tr className="border-b border-border">
                {bookLayout.columns.map((column) => {
                  const sortKey = column.label === "ลูกค้า" ? "customer" : column.label === "สถานะรถ" ? "status" : null;
                  return (
                    <th
                      key={column.label}
                      className={cn(
                        "px-3 py-3 font-medium",
                        column.label === "ยอด" || column.label === "กำไร" ? "text-right" : "",
                      )}
                    >
                      {column.label === "ยอด" ? (
                        <SortButton label="ยอด" sortKey="revenue" sort={bookSort} align="right" onSort={(key) => setBookSort((current) => toggleSort(current, key))} />
                      ) : column.label === "กำไร" ? (
                        <SortButton label="กำไร" sortKey="profit" sort={bookSort} align="right" onSort={(key) => setBookSort((current) => toggleSort(current, key))} />
                      ) : sortKey ? (
                        <SortButton
                          label={column.label}
                          sortKey={sortKey}
                          sort={bookSort}
                          onSort={(key) => setBookSort((current) => toggleSort(current, key))}
                        />
                      ) : column.label === "ทะเบียน" ? (
                        <span className="grid">
                          <span>ทะเบียน</span>
                          <SortButton
                            label="รับเข้า"
                            sortKey="received"
                            sort={bookSort}
                            onSort={(key) => setBookSort((current) => toggleSort(current, key))}
                          />
                        </span>
                      ) : (
                        column.label
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {bookRows.map((j, index) => {
                const c = customerOf(j, customers);
                const profit = jobProfit(j);
                const due = jobBalance(j);
                return (
                  <tr key={j.id} className="border-b border-border align-top last:border-0">
                    <td className="tabular px-3 py-3 text-muted">{index + 1}</td>
                    <td className="px-3 py-3">
                      <Link to="/jobs/$jobId" params={{ jobId: j.id }} className="plate hover:underline">
                        {j.plate}
                      </Link>
                      <span className="mt-0.5 block text-base text-muted">{formatDate(j.receivedAt)}</span>
                    </td>
                    <td className="px-3 py-3">
                      <StatusBadge status={j.status} className={REPORT_STATUS} />
                    </td>
                    <td className="px-3 py-3">{c?.name || "—"}</td>
                    <td className="px-3 py-3">{jobTypeLabel(j)}</td>
                    <td className="px-3 py-3 text-right leading-7">
                      <span className="block text-muted">ทุน {baht(jobCost(j))}</span>
                      <span className="block">จ่าย {baht(jobActualRevenue(j))}</span>
                      <span className={cn("block", due > 0 && "font-medium text-warn")}>คงเหลือ {baht(due)}</span>
                    </td>
                    <td className={cn("tabular px-3 py-3 text-right font-medium", profit >= 0 ? "text-ok" : "text-danger")}>
                      {baht(profit)}
                    </td>
                    <td className="px-3 py-3">
                      <MoneyPayEditor prominent dense job={j} onChange={(patch) => updateJob(j.id, patch)} />
                    </td>
                  </tr>
                );
              })}
              {bookRows.length === 0 ? (
                <tr>
                  <td colSpan={bookLayout.columns.length} className="px-3 py-8 text-center text-base text-muted">
                    ไม่มีรายการในตัวกรองนี้
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
      </>
      ) : null}
      <Card className="no-print flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="font-display font-semibold">ตั้งค่าอู่</p>
          <p className="mt-1 text-sm text-muted">แก้ชื่ออู่ ที่ปรึกษา และช่าง</p>
        </div>
        <Button asChild variant="secondary">
          <Link to="/settings">ไปตั้งค่าอู่</Link>
        </Button>
      </Card>
      <div className="no-print flex flex-col items-stretch gap-2 sm:items-end">
        <Button
          type="button"
          onClick={() => {
            const previous = document.title;
            document.title = `รายงาน ${periodTitle(kind, key)}`;
            window.addEventListener(
              "afterprint",
              () => {
                document.title = previous;
              },
              { once: true },
            );
            window.print();
          }}
        >
          ส่งออก PDF
        </Button>
        <p className="text-sm text-muted">เลือกบันทึกเป็น PDF แล้วเซฟลงเครื่อง ไฟล์จะเป็นรายงานที่เปิดอยู่ตอนนี้</p>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  good,
  warn,
  active,
  onClick,
}: {
  label: string;
  value: string;
  hint: string;
  good?: boolean;
  warn?: boolean;
  active?: boolean;
  onClick?: () => void;
}) {
  const body = (
    <>
      <p className="text-base text-muted">{label}</p>
      <p
        className={cn(
          "font-display mt-1 text-2xl font-semibold leading-tight tracking-tight tabular",
          good && "text-ok",
          warn && "text-warn",
          good === false && "text-danger",
        )}
      >
        {value}
      </p>
      <p className="mt-1 text-base text-muted">{hint}</p>
    </>
  );
  if (!onClick) return <Card className="min-w-0 p-4">{body}</Card>;
  return (
    <Card className={cn("min-w-0 p-4 text-left", active && "ring-2 ring-primary")}>
      <button type="button" className="w-full cursor-pointer text-left" onClick={onClick}>
        {body}
      </button>
    </Card>
  );
}

type SummaryId = "intake" | "cash" | "insurance" | "cashDue" | "insDue" | "sentDue" | "charts";

const SUMMARY_TITLE: Record<Exclude<SummaryId, "charts" | "sentDue">, string> = {
  intake: "สรุปงานเข้าอู่",
  cash: "สรุปงานเงินสด",
  insurance: "สรุปงานประกัน",
  cashDue: "สรุปค้างชำระเงินสด",
  insDue: "สรุปค้างชำระจากประกัน",
};

const JOB_SUMMARY_COLUMNS = arrangeTable([
  { label: "ลำดับ", rem: 4.5 },
  { label: "รถ", rem: 13 },
  { label: "ลูกค้า", rem: 14 },
  { label: "ประเภท", rem: 12 },
  { label: "สรุปยอด", rem: 13 },
  { label: "การเงิน", rem: 16 },
]);

const CLAIM_SUMMARY_COLUMNS = arrangeTable([
  { label: "ลำดับ", rem: 4.5 },
  { label: "รถ", rem: 12 },
  { label: "ลูกค้า", rem: 13 },
  { label: "บริษัท", rem: 12 },
  { label: "ใบเคลม", rem: 16 },
  { label: "ค้างรับ", rem: 8 },
]);

function DeliveredDueTable({
  sectionRef,
  jobs,
  customers,
}: {
  sectionRef: { current: HTMLElement | null };
  jobs: Job[];
  customers: Customer[];
}) {
  const due = jobs.reduce((sum, job) => sum + Math.max(jobOutstanding(job), jobBalance(job)), 0);
  const [amountSort, setAmountSort] = useState<ReportSort | null>(null);
  const rows = amountSort
    ? [...jobs].sort((a, b) => {
        const sign = amountSort.dir === "asc" ? 1 : -1;
        const left = Math.max(jobOutstanding(a), jobBalance(a));
        const right = Math.max(jobOutstanding(b), jobBalance(b));
        return (left - right) * sign;
      })
    : jobs;
  return (
    <section ref={sectionRef} className="grid scroll-mt-4 gap-3">
      <div>
        <h2 className="font-display text-2xl font-semibold">ส่งแล้ว-ค้างจ่าย</h2>
        <p className="text-lg text-muted">{jobs.length} คัน ส่งรถแล้ว แต่ยังค้างจ่าย · รวมคงเหลือ {baht(due)}</p>
      </div>
      <div className="overflow-x-auto rounded-xl bg-surface shadow-border">
        <table className="w-full table-fixed text-lg" style={{ minWidth: "72rem" }}>
          <colgroup>
            <col style={{ width: "4.5rem" }} />
            <col style={{ width: "13rem" }} />
            <col style={{ width: "14rem" }} />
            <col style={{ width: "12rem" }} />
            <col style={{ width: "13rem" }} />
            <col style={{ width: "16rem" }} />
          </colgroup>
          <thead className="text-left text-base text-black">
            <tr className="border-b border-border">
              {["ลำดับ", "รถ", "ลูกค้า", "ประเภท", "สรุปยอด", "การเงิน"].map((label) => (
                <th key={label} className="px-3 py-3 font-semibold">
                  {label === "สรุปยอด" ? (
                    <SortButton label="สรุปยอด" sortKey="balance" sort={amountSort} onSort={(key) => setAmountSort((current) => toggleSort(current, key))} />
                  ) : (
                    label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const customer = customerOf(row, customers);
              const pay = jobMoneyPayStatus(row);
              const balance = Math.max(jobOutstanding(row), jobBalance(row));
              return (
                <tr key={row.id} className="border-b border-border align-top last:border-0">
                  <td className="tabular px-3 py-3">{index + 1}</td>
                  <td className="px-3 py-3">
                    <Link to="/jobs/$jobId" params={{ jobId: row.id }} className="plate text-xl hover:underline">{row.plate}</Link>
                    <span className="mt-1 block text-base">{row.jobNumber}</span>
                    <span className="mt-1 block text-base">{formatDate(row.deliveredAt || row.receivedAt)}</span>
                    <span className="mt-1 block"><StatusBadge status={row.status} className={REPORT_STATUS} /></span>
                  </td>
                  <td className="px-3 py-3">
                    <span className="block">{customer?.name || "—"}</span>
                    {customer?.phone ? <span className="mt-1 block text-base">{customer.phone}</span> : null}
                  </td>
                  <td className="px-3 py-3">{jobTypeLabel(row)}</td>
                  <td className="px-3 py-3 leading-7">
                    <span className="block">ต้นทุน {baht(jobCost(row))}</span>
                    <span className="block">เสนอ {baht(jobCharge(row))}</span>
                    <span className="block">อนุมัติ {baht(jobActualRevenue(row))}</span>
                    <span className="block font-semibold text-[#c4121a]">คงเหลือ {baht(balance)}</span>
                  </td>
                  <td className="px-3 py-3">
                    <span className={cn("block text-lg font-semibold", pay === "due" && "text-[#c4121a]", pay === "partial" && "text-[#8a6a00]")}>
                      {moneyStatusLabel(pay)}
                    </span>
                    <span className="mt-1 block text-lg leading-snug font-semibold text-black">{row.moneyNote || "ไม่มีหมายเหตุ"}</span>
                  </td>
                </tr>
              );
            })}
            {jobs.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-muted">ไม่มีรถที่ส่งแล้วแต่ยังค้างจ่าย</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function moneyStatusLabel(status: string) {
  return MONEY_PAY_OPTIONS.find((option) => option.id === status)?.label ?? status;
}

const CHART_ROWS = [
  { key: "revenue", name: "รายได้", fill: "#243038" },
  { key: "cost", name: "ต้นทุน", fill: "#6e6a60" },
  { key: "profit", name: "กำไร", fill: "#1f7a3a" },
  { key: "cash", name: "งานเงินสด", fill: "#2f4a56" },
  { key: "insurance", name: "งานประกัน", fill: "#35586e" },
  { key: "cashDue", name: "ค้างชำระเงินสด", fill: "#c4121a" },
  { key: "insDue", name: "ค้างชำระจากประกัน", fill: "#d4a200" },
] as const;

function ChartBoard({
  sectionRef,
  revenue,
  cost,
  profit,
  cashRev,
  insRev,
  cashDue,
  insDue,
}: {
  sectionRef: { current: HTMLElement | null };
  revenue: number;
  cost: number;
  profit: number;
  cashRev: number;
  insRev: number;
  cashDue: number;
  insDue: number;
}) {
  const amounts: Record<(typeof CHART_ROWS)[number]["key"], number> = {
    revenue,
    cost,
    profit: Math.abs(profit),
    cash: cashRev,
    insurance: insRev,
    cashDue,
    insDue,
  };
  const rows = CHART_ROWS.map((row) => ({
    ...row,
    name: row.key === "profit" && profit < 0 ? "ขาดทุน" : row.name,
    fill: row.key === "profit" && profit < 0 ? "#c4121a" : row.fill,
    value: amounts[row.key],
  }));
  const pieRows = rows.filter((row) => row.value > 0);
  return (
    <section ref={sectionRef} className="grid scroll-mt-4 gap-4">
      <div>
        <h2 className="font-display text-2xl font-semibold">แผนภูมิยอดสรุปทั้งหมด</h2>
        <p className="text-lg text-black">กราฟแท่งเทียบยอดแต่ละการ์ด และวงกลมแสดงสัดส่วนของยอดเดียวกัน</p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="grid gap-2 p-4">
          <p className="text-xl font-semibold text-black">กราฟ</p>
          <div className="h-[28rem]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 128, top: 8, bottom: 8 }}>
                <XAxis type="number" hide />
                <YAxis type="category" dataKey="name" width={168} tick={{ fill: "#1c1914", fontSize: 16 }} axisLine={false} tickLine={false} />
                <Tooltip formatter={(value) => baht(Number(value))} />
                <Bar
                  dataKey="value"
                  radius={[0, 8, 8, 0]}
                  barSize={22}
                  label={(props) => {
                    const row = props as { x?: number; y?: number; width?: number; height?: number; value?: number };
                    const x = (row.x ?? 0) + (row.width ?? 0) + 8;
                    const y = (row.y ?? 0) + (row.height ?? 0) / 2;
                    return (
                      <text x={x} y={y} fill="#1c1914" fontSize={16} fontWeight={700} dominantBaseline="middle">
                        {baht(Number(row.value ?? 0))}
                      </text>
                    );
                  }}
                >
                  {rows.map((row) => (
                    <Cell key={row.key} fill={row.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card className="grid gap-2 p-4">
          <p className="text-xl font-semibold text-black">วงกลม</p>
          <div className="h-[28rem]">
            {pieRows.length === 0 ? (
              <p className="grid h-full place-items-center text-lg text-black">ยังไม่มียอดในช่วงนี้</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart margin={{ top: 28, right: 36, bottom: 28, left: 36 }}>
                  <Pie
                    data={pieRows}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={58}
                    outerRadius={108}
                    paddingAngle={2}
                    labelLine={{ stroke: "#1c1914", strokeWidth: 1 }}
                    label={({ name, value, x, y, textAnchor }) => (
                      <text x={x} y={y} textAnchor={textAnchor} fill="#1c1914" fontSize={16} fontWeight={700}>
                        <tspan x={x} dy="-0.2em">{name}</tspan>
                        <tspan x={x} dy="1.25em">{baht(Number(value ?? 0))}</tspan>
                      </text>
                    )}
                  >
                    {pieRows.map((row) => (
                      <Cell key={row.key} fill={row.fill} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(value) => baht(Number(value))} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {rows.map((row) => (
          <li key={row.key} className="flex items-center justify-between gap-3 rounded-xl bg-surface px-4 py-3 text-xl font-semibold text-black shadow-border">
            <span className="flex items-center gap-2">
              <span className="size-4 rounded-full" style={{ background: row.fill }} />
              {row.name}
            </span>
            <span className="tabular">{baht(row.value)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function BossSummary({
  sectionRef,
  kind,
  jobs,
  claims,
  customers,
}: {
  sectionRef: { current: HTMLElement | null };
  kind: Exclude<SummaryId, "charts" | "sentDue">;
  jobs: ReturnType<typeof useGarage.getState>["jobs"];
  claims: ReturnType<typeof flattenClaims>;
  customers: ReturnType<typeof useGarage.getState>["customers"];
}) {
  const claimMode = kind === "insDue" && claims.length > 0;
  const [amountSort, setAmountSort] = useState<ReportSort | null>(null);
  const layout = claimMode ? CLAIM_SUMMARY_COLUMNS : JOB_SUMMARY_COLUMNS;
  const columns = layout.columns;
  const totals = jobs.reduce(
    (sum, job) => {
      sum.cost += jobCost(job);
      sum.charge += jobCharge(job);
      sum.received += jobActualRevenue(job);
      sum.balance += jobBalance(job);
      sum.profit += jobProfit(job);
      return sum;
    },
    { cost: 0, charge: 0, received: 0, balance: 0, profit: 0 },
  );
  const claimTotal = claims.reduce((sum, row) => sum + claimOutstanding(row.claim), 0);
  const sortedJobs = amountSort
    ? [...jobs].sort((a, b) => compareReport(a, b, amountSort, customers))
    : jobs;
  const sortedClaims = amountSort
    ? [...claims].sort((a, b) => {
        const sign = amountSort.dir === "asc" ? 1 : -1;
        return (claimOutstanding(a.claim) - claimOutstanding(b.claim)) * sign;
      })
    : claims;
  const dueFromReceived =
    kind === "insDue" ? jobs.reduce((sum, job) => sum + (jobMoneyPayStatus(job) === "due" ? jobActualRevenue(job) : 0), 0) : 0;
  return (
    <section ref={sectionRef} className="grid scroll-mt-4 gap-3">
      <div>
        <h2 className="font-display text-2xl font-semibold">{SUMMARY_TITLE[kind]}</h2>
        <p className="text-lg text-muted">
          {kind === "insDue"
            ? `${jobs.length} รายการ · ค้างชำระจากประกัน ${baht(dueFromReceived)} จากยอดอนุมัติ · ยกยอดในปีนี้ ไม่ข้ามปี เมื่อจ่ายแล้วหักออก`
            : kind === "cashDue"
            ? `${jobs.length} รายการ · ยกยอดในปีนี้ ไม่ข้ามปี เมื่อลูกค้าชำระแล้วหักออก`
            : claimMode
            ? `${claims.length} ใบเคลม · ค้างรับ ${baht(claimTotal)}`
            : `${jobs.length} รายการ · กำไร ${baht(totals.profit)} · คงเหลือ ${baht(totals.balance)}`}
        </p>
      </div>
      <div className="overflow-x-auto rounded-xl bg-surface shadow-border">
        <table className="w-full table-fixed text-lg" style={{ minWidth: layout.minWidth }}>
          <colgroup>
            {columns.map((column) => (
              <col key={column.label} style={{ width: `${column.rem}rem` }} />
            ))}
          </colgroup>
          <thead className="text-left text-base text-muted">
            <tr className="border-b border-border">
              {columns.map((column) => (
                <th key={column.label} className={cn("px-3 py-3 font-medium", (column.label === "ค้างรับ" || column.label === "สรุปยอด") && "text-right")}>
                  {column.label === "สรุปยอด" ? (
                    <SortButton label="สรุปยอด" sortKey="revenue" sort={amountSort} align="right" onSort={(key) => setAmountSort((current) => toggleSort(current, key))} />
                  ) : column.label === "ค้างรับ" ? (
                    <SortButton label="ค้างรับ" sortKey="due" sort={amountSort} align="right" onSort={(key) => setAmountSort((current) => toggleSort(current, key))} />
                  ) : (
                    column.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {claimMode
              ? sortedClaims.map((row, index) => {
                  const customer = customerOf(row.job, customers);
                  const company = row.claim.insuranceCompany || row.job.insuranceCompany;
                  return (
                    <tr key={`${row.job.id}-${row.claim.id}`} className="border-b border-border align-top last:border-0">
                      <td className="tabular px-3 py-3 text-muted">{index + 1}</td>
                      <td className="px-3 py-3">
                        <Link to="/jobs/$jobId" params={{ jobId: row.job.id }} className="plate hover:underline">
                          {row.job.plate}
                        </Link>
                        <span className="mt-1 block text-base text-muted">{row.job.jobNumber}</span>
                        <span className="mt-1 block"><StatusBadge status={row.job.status} className={REPORT_STATUS} /></span>
                      </td>
                      <td className="px-3 py-3">
                        <span className="block">{customer?.name || "—"}</span>
                        {customer?.phone ? <span className="mt-1 block text-base text-muted">{customer.phone}</span> : null}
                      </td>
                      <td className="px-3 py-3">
                        <span className="block">{company || "—"}</span>
                        <span className="mt-1 block text-base text-muted">
                          {company && isInNetworkInsurer(company) ? "ในเครือ" : "นอกเครือ"}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <span className="block">{claimTitleLabel(row.claim.title)}</span>
                        <span className="mt-1 block text-base text-muted">{row.claim.claimNumber || "ยังไม่มีเลขเคลม"}</span>
                        <span className="mt-1 block"><ClaimPaymentBadge status={row.claim.paymentStatus} /></span>
                        {row.claim.paymentDueAt ? (
                          <span className="mt-1 block text-base text-muted">นัด {formatDate(row.claim.paymentDueAt)}</span>
                        ) : null}
                      </td>
                      <td className="tabular px-3 py-3 text-right font-medium text-warn">{baht(claimOutstanding(row.claim))}</td>
                    </tr>
                  );
                })
              : sortedJobs.map((job, index) => {
                  const customer = customerOf(job, customers);
                  const profit = jobProfit(job);
                  const balance = jobBalance(job);
                  return (
                    <tr key={job.id} className="border-b border-border align-top last:border-0">
                      <td className="tabular px-3 py-3 text-muted">{index + 1}</td>
                      <td className="px-3 py-3">
                        <Link to="/jobs/$jobId" params={{ jobId: job.id }} className="plate hover:underline">
                          {job.plate}
                        </Link>
                        <span className="mt-1 block text-base text-muted">{job.jobNumber}</span>
                        <span className="mt-1 block text-base text-muted">{formatDate(job.receivedAt)}</span>
                        <span className="mt-1 block"><StatusBadge status={job.status} className={REPORT_STATUS} /></span>
                      </td>
                      <td className="px-3 py-3">
                        <span className="block">{customer?.name || "—"}</span>
                        {customer?.phone ? <span className="mt-1 block text-base text-muted">{customer.phone}</span> : null}
                      </td>
                      <td className="px-3 py-3">{jobTypeLabel(job)}</td>
                      <td className="px-3 py-3 leading-7">
                        <span className="block">ต้นทุน {baht(jobCost(job))}</span>
                        <span className="block">เสนอ {baht(jobCharge(job))}</span>
                        <span className="block">อนุมัติ {baht(jobActualRevenue(job))}</span>
                  {kind === "insDue" && jobMoneyPayStatus(job) === "due" ? (
                    <span className="block font-medium text-warn">ยกไปค้างชำระ {baht(jobActualRevenue(job))}</span>
                  ) : null}
                        <span className={cn("block", balance > 0 && "font-medium text-warn")}>คงเหลือ {baht(balance)}</span>
                        <span className={cn("block font-medium", profit >= 0 ? "text-ok" : "text-danger")}>กำไร {baht(profit)}</span>
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={cn(
                            "block text-lg font-semibold",
                            jobMoneyPayStatus(job) === "due" && "text-[#c4121a]",
                            jobMoneyPayStatus(job) === "paid" && "text-[#1f7a3a]",
                            jobMoneyPayStatus(job) === "partial" && "text-[#8a6a00]",
                          )}
                        >
                          {moneyStatusLabel(jobMoneyPayStatus(job))}
                        </span>
                        <span className={cn("mt-1 block text-xl leading-snug font-semibold text-black", !job.moneyNote && "font-normal text-black/70")}>
                          {job.moneyNote || "ไม่มีหมายเหตุ"}
                        </span>
                      </td>
                    </tr>
                  );
                })}
            {(claimMode ? claims.length : jobs.length) === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-3 py-8 text-center text-muted">
                  ไม่มีรายการในหัวข้อนี้
                </td>
              </tr>
            ) : claimMode ? (
              <tr className="bg-surface-2">
                <td colSpan={5} className="px-3 py-3 font-medium">รวมค้างรับ</td>
                <td className="tabular px-3 py-3 text-right font-semibold text-warn">{baht(claimTotal)}</td>
              </tr>
            ) : (
              <tr className="bg-surface-2">
                <td colSpan={4} className="px-3 py-3 font-medium">รวม {jobs.length} รายการ</td>
                <td className="px-3 py-3 leading-7">
                  <span className="block">ต้นทุน {baht(totals.cost)}</span>
                  <span className="block">เสนอ {baht(totals.charge)}</span>
                  <span className="block">อนุมัติ {baht(totals.received)}</span>
                  {kind === "insDue" ? <span className="block font-medium text-warn">ค้างชำระจากประกัน {baht(dueFromReceived)}</span> : null}
                  <span className="block text-warn">คงเหลือ {baht(totals.balance)}</span>
                  <span className={cn("block font-medium", totals.profit >= 0 ? "text-ok" : "text-danger")}>กำไร {baht(totals.profit)}</span>
                </td>
                <td />
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
