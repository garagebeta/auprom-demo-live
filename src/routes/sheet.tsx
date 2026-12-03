import { createFileRoute, Link } from "@tanstack/react-router";
import { Download, Images } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { StatusBadge, TypeBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, NativeSelect } from "@/components/ui/input";
import { exportAllAlbums } from "@/components/photo-album";
import { jobClaims } from "@/lib/claims";
import { claimsToCsv, customersToCsv, downloadCsv, jobsToCsv } from "@/lib/csv";
import {
  baht,
  formatAppointment,
  formatDate,
  jobActualRevenue,
  jobCharge,
  jobCost,
  jobProfit,
} from "@/lib/format";
import { jobTypeLabel, CLAIM_PAYMENT_LABEL, TYPE_LABEL } from "@/lib/constants";
import {
  inPeriod,
  listPeriodOptions,
  PERIOD_LABEL,
  PERIOD_SHORT,
  periodKey,
  periodTitle,
  type PeriodKind,
} from "@/lib/period";
import { cashPlanCount } from "@/lib/installments";
import { customerOf, searchJobs, useGarage } from "@/lib/store";
import type { Job, JobStatus, JobType } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/sheet")({ component: SheetPage });

type SortKey = "date" | "customer" | "type" | "thai" | "az" | "num";

const SORT_LABEL: Record<SortKey, string> = {
  date: "วันที่",
  customer: "รายชื่อลูกค้า",
  type: "ประเภท",
  thai: "ก–ฮ",
  az: "A–Z",
  num: "0–9",
};

const SHEET_COLS = [
  { label: "เลขงาน", rem: 8.5 },
  { label: "วันที่รับ", rem: 7.5 },
  { label: "ทะเบียน", rem: 8.2 },
  { label: "รถ", rem: 10 },
  { label: "ลูกค้า", rem: 12 },
  { label: "ประเภท", rem: 11 },
  { label: "สถานะ", rem: 7.5 },
  { label: "ต้นทุน", rem: 8, align: "right" as const, money: "cost" as const },
  { label: "ราคาเสนอ", rem: 8.5, align: "right" as const, money: "quote" as const },
  { label: "จ่ายจริง/อนุมัติ", rem: 9.5, align: "right" as const, money: "paid" as const },
  { label: "กำไร", rem: 8, align: "right" as const, money: "profit" as const },
];
const sheetWidth = SHEET_COLS.reduce((sum, column) => sum + column.rem, 0);
type SheetMoney = "cost" | "quote" | "paid" | "profit";
type MoneySort = { key: SheetMoney; dir: "asc" | "desc" };

function sheetMoney(job: Job, key: SheetMoney): number {
  if (key === "cost") return jobCost(job);
  if (key === "quote") return jobCharge(job);
  if (key === "paid") return jobActualRevenue(job);
  return jobProfit(job);
}

function toggleMoney(current: MoneySort | null, key: SheetMoney): MoneySort {
  if (current?.key === key) return { key, dir: current.dir === "desc" ? "asc" : "desc" };
  return { key, dir: "desc" };
}

function SheetPage() {
  const jobs = useGarage((s) => s.jobs);
  const customers = useGarage((s) => s.customers);
  const [q, setQ] = useState("");
  const [type, setType] = useState<"all" | JobType>("all");
  const [insurer, setInsurer] = useState("all");
  const [kind, setKind] = useState<PeriodKind | "all">("month");
  const [key, setKey] = useState(() => periodKey("month"));
  const [sort, setSort] = useState<SortKey>("date");
  const [moneySort, setMoneySort] = useState<MoneySort | null>(null);

  const options = useMemo(() => (kind === "all" ? [] : listPeriodOptions(kind)), [kind]);

  const insurers = useMemo(() => {
    const set = new Set<string>();
    for (const j of jobs) {
      if (j.jobType === "insurance" && j.insuranceCompany) set.add(j.insuranceCompany);
    }
    return [...set].sort((a, b) => a.localeCompare(b, "th"));
  }, [jobs]);

  const rows = useMemo(() => {
    let list = searchJobs(jobs, customers, q).filter((j) => j.status !== "cancelled" && j.status !== "queued");
    if (type !== "all") list = list.filter((j) => j.jobType === type);
    if (insurer !== "all") list = list.filter((j) => j.insuranceCompany === insurer);
    if (kind !== "all") list = list.filter((j) => inPeriod(j.receivedAt, kind, key));
    const sorted = [...list];
    if (moneySort) {
      const sign = moneySort.dir === "asc" ? 1 : -1;
      sorted.sort((a, b) => (sheetMoney(a, moneySort.key) - sheetMoney(b, moneySort.key)) * sign);
      return sorted;
    }
    return sorted.sort((a, b) => compareJobs(a, b, sort, customers));
  }, [jobs, customers, q, type, insurer, kind, key, sort, moneySort]);

  const totals = useMemo(() => {
    return rows.reduce(
      (acc, j) => {
        acc.recognized += jobActualRevenue(j);
        acc.cost += jobCost(j);
        acc.profit += jobProfit(j);
        return acc;
      },
      { recognized: 0, cost: 0, profit: 0 },
    );
  }, [rows]);

  function exportJobs() {
    downloadCsv(`ou-prom-jobs-${new Date().toISOString().slice(0, 10)}.csv`, jobsToCsv(jobs, customers));
    toast.success("ดาวน์โหลดไฟล์งานแล้ว — เปิดด้วย Google Sheets ได้เลย");
  }

  function exportClaims() {
    downloadCsv(
      `ou-prom-claims-${new Date().toISOString().slice(0, 10)}.csv`,
      claimsToCsv(jobs, customers),
    );
    toast.success("ดาวน์โหลดใบเคลมแล้ว — แยกกำไรแต่ละใบ");
  }

  function exportCustomers() {
    downloadCsv(
      `ou-prom-customers-${new Date().toISOString().slice(0, 10)}.csv`,
      customersToCsv(customers),
    );
    toast.success("ดาวน์โหลดรายชื่อลูกค้าแล้ว");
  }

  return (
    <div className="ink-read grid gap-5">
      <Input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="ค้นหาป้ายทะเบียน ชื่อ หรือเบอร์โทร"
        aria-label="ค้นหาป้ายทะเบียน ชื่อ หรือเบอร์โทร"
        className="h-12 text-base"
      />
      <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">ชีตงานอู่</h1>
          <p className="mt-1 max-w-xl text-sm text-muted">
            {kind === "all" ? "ทุกช่วงเวลา" : periodTitle(kind, key)} · {rows.length} แถว · ยอดเดียวกับรายงานเจ้านาย
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={exportJobs}>
            <Download className="size-4" />
            ส่งออกงาน
          </Button>
          <Button variant="secondary" onClick={exportClaims}>
            <Download className="size-4" />
            ส่งออกใบเคลม
          </Button>
          <Button variant="secondary" onClick={exportCustomers}>
            ส่งออกลูกค้า
          </Button>
          <Button variant="secondary" onClick={() => exportAllAlbums(jobs)}>
            <Images className="size-4" />
            ส่งออกรูปอัลบั้ม
          </Button>
        </div>
      </header>

      <div className="grid grid-cols-5 gap-1 rounded-xl bg-surface-2 p-1">
        {(["all", "week", "month", "quarter", "year"] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => {
              setKind(k);
              if (k !== "all") setKey(periodKey(k));
            }}
            className={cn(
              "h-11 rounded-lg text-xs font-medium sm:text-sm",
              kind === k ? "bg-surface text-foreground shadow-border" : "text-muted",
            )}
          >
            {k === "all" ? "ทั้งหมด" : PERIOD_SHORT[k]}
          </button>
        ))}
      </div>
      {kind !== "all" ? (
        <NativeSelect value={key} onChange={(e) => setKey(e.target.value)} aria-label="เลือกช่วง">
          {options.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
        </NativeSelect>
      ) : null}

      <Card className="grid gap-3 p-4 sm:grid-cols-3">
        <div className="min-w-0">
          <p className="text-sm text-muted">รายได้</p>
          <p className="font-display text-xl font-semibold tracking-tight tabular">{baht(totals.recognized)}</p>
        </div>
        <div className="min-w-0">
          <p className="text-sm text-muted">ต้นทุน</p>
          <p className="font-display text-xl font-semibold tracking-tight tabular">{baht(totals.cost)}</p>
        </div>
        <div className="min-w-0 rounded-xl bg-surface-2 p-3 sm:p-0 sm:bg-transparent">
          <p className="text-sm text-muted">กำไร/ขาดทุน</p>
          <p className={cn("font-display text-2xl font-semibold tracking-tight tabular sm:text-3xl", totals.profit >= 0 ? "text-ok" : "text-danger")}>
            {baht(totals.profit)}
          </p>
        </div>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <NativeSelect
          value={type}
          onChange={(e) => {
            setType(e.target.value as "all" | JobType);
            if (e.target.value !== "insurance") setInsurer("all");
          }}
          aria-label="กรองประเภท"
        >
          <option value="all">ทุกประเภท</option>
          <option value="cash">{TYPE_LABEL.cash}</option>
          <option value="insurance">{TYPE_LABEL.insurance}</option>
        </NativeSelect>
        <NativeSelect
          value={insurer}
          onChange={(e) => setInsurer(e.target.value)}
          aria-label="กรองบริษัทประกัน"
        >
          <option value="all">ทุกบริษัทประกัน</option>
          {insurers.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect value={sort} onChange={(e) => { setMoneySort(null); setSort(e.target.value as SortKey); }} aria-label="จัดเรียง">
          {(Object.keys(SORT_LABEL) as SortKey[]).map((s) => (
            <option key={s} value={s}>
              เรียงตาม {SORT_LABEL[s]}
            </option>
          ))}
        </NativeSelect>
      </div>

      <div className="overflow-x-auto rounded-xl bg-surface shadow-border">
        <table className="fit-table">
          <colgroup>
            {SHEET_COLS.map((column) => (
              <col key={column.label} style={{ width: `${(column.rem / sheetWidth) * 100}%` }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {SHEET_COLS.map((column) => (
                <th
                  key={column.label}
                  className={cn(
                    "sticky top-0 border-b border-border bg-bg px-3 py-3 font-semibold whitespace-nowrap text-black",
                    column.align === "right" && "text-right",
                  )}
                >
                  {column.money ? (
                    <AmountSort
                      label={column.label}
                      active={moneySort?.key === column.money}
                      dir={moneySort?.key === column.money ? moneySort.dir : "desc"}
                      onClick={() => setMoneySort((current) => toggleMoney(current, column.money!))}
                    />
                  ) : (
                    column.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((j) => {
              const c = customerOf(j, customers);
              const profit = jobProfit(j);
              const nClaims = j.jobType === "insurance" ? jobClaims(j).length : 0;
              const plan = cashPlanCount(j);
              return (
                <tr key={j.id} className="bg-surface hover:bg-surface-2/60">
                  <td className="border-b border-border px-3 py-2.5 text-muted">{j.jobNumber}</td>
                  <td className="border-b border-border px-3 py-2.5 whitespace-nowrap text-muted">
                    {j.status === "queued" ? formatAppointment(j.appointmentAt) : formatDate(j.receivedAt)}
                  </td>
                  <td className="border-b border-border px-3 py-2.5">
                    <Link
                      to="/jobs/$jobId"
                      params={{ jobId: j.id }}
                      className="plate text-base hover:underline"
                    >
                      {j.plate}
                    </Link>
                  </td>
                  <td className="border-b border-border px-3 py-2.5">
                    {j.brand} {j.model}
                  </td>
                  <td className="border-b border-border px-3 py-2.5">{c?.name}</td>
                  <td className="border-b border-border px-3 py-2.5">
                    <div className="flex flex-col items-start gap-1">
                      <TypeBadge type={j.jobType} company={j.insuranceCompany} />
                      {nClaims > 0 ? (
                        <span className="text-xs text-muted">
                          {nClaims} ใบเคลม
                          {" · "}
                          {[...new Set(jobClaims(j).map((claim) => CLAIM_PAYMENT_LABEL[claim.paymentStatus]))].join(", ")}
                        </span>
                      ) : plan > 0 ? (
                        <span className="text-xs text-muted">ผ่อน {plan} งวด</span>
                      ) : null}
                    </div>
                  </td>
                  <td className="border-b border-border px-3 py-2.5">
                    <StatusBadge status={j.status} className={sheetStatusClass(j.status)} />
                  </td>
                  <td className="tabular border-b border-border px-3 py-2.5 text-right">{baht(jobCost(j))}</td>
                  <td className="tabular border-b border-border px-3 py-2.5 text-right">{baht(jobCharge(j))}</td>
                  <td className="tabular border-b border-border px-3 py-2.5 text-right">{baht(jobActualRevenue(j))}</td>
                  <td
                    className={`tabular border-b border-border px-3 py-2.5 text-right font-medium ${profit >= 0 ? "text-ok" : "text-danger"}`}
                  >
                    {baht(profit)}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={11} className="bg-surface px-3 py-10 text-center text-muted">
                  ไม่พบงานในช่วงนี้
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <p className="sr-only">{jobTypeLabel({ jobType: "cash" })} {PERIOD_LABEL.week}</p>

      <Card className="p-4">
        <p className="text-sm text-muted">
          ประเภทเงินสดหรือประกันบริษัท เรียงได้ตามวันที่ ชื่อ ก–ฮ A–Z และเลขทะเบียน วันที่เป็น วว/ดด/ปป พ.ศ.
        </p>
      </Card>
    </div>
  );
}

function AmountSort({
  label,
  active,
  dir,
  onClick,
}: {
  label: string;
  active: boolean;
  dir: "asc" | "desc";
  onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center justify-end gap-1 font-semibold text-black">
      {label}
      <span aria-hidden className="inline-flex flex-col text-[8px] leading-[8px]">
        <span className={active && dir === "asc" ? "text-black" : "opacity-35"}>▲</span>
        <span className={active && dir === "desc" ? "text-black" : "opacity-35"}>▼</span>
      </span>
    </button>
  );
}

function sheetStatusClass(status: JobStatus) {
  return cn("sheet-status", `sheet-${status}`);
}

function compareJobs(
  a: Job,
  b: Job,
  sort: SortKey,
  customers: ReturnType<typeof useGarage.getState>["customers"],
): number {
  const name = (j: Job) => customerOf(j, customers)?.name ?? "";
  if (sort === "date") return (b.receivedAt || "").localeCompare(a.receivedAt || "");
  if (sort === "customer" || sort === "thai") return name(a).localeCompare(name(b), "th");
  if (sort === "type") {
    const ta = jobTypeLabel(a);
    const tb = jobTypeLabel(b);
    const c = ta.localeCompare(tb, "th");
    return c || (b.receivedAt || "").localeCompare(a.receivedAt || "");
  }
  if (sort === "az") {
    const c = name(a).localeCompare(name(b), "en");
    return c || a.plate.localeCompare(b.plate, "en");
  }
  const da = a.plate.replace(/\D/g, "") || a.jobNumber.replace(/\D/g, "");
  const db = b.plate.replace(/\D/g, "") || b.jobNumber.replace(/\D/g, "");
  return da.localeCompare(db, undefined, { numeric: true });
}
