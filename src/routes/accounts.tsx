import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState, type ReactNode } from "react";
import { Input, NativeSelect } from "@/components/ui/input";
import {
  baht,
  cashReceivable,
  formatDate,
  jobActualRevenue,
  jobCost,
  jobMoneyPayStatus,
  jobOutstanding,
  jobProfit,
  MONEY_PAY_OPTIONS,
} from "@/lib/format";
import { CLAIM_PAYMENT_LABEL, STATUS_LABEL } from "@/lib/constants";
import { jobClaims } from "@/lib/claims";
import { insuranceReceivable } from "@/lib/claims";
import { inPeriod, listPeriodOptions, PERIOD_SHORT, periodKey, periodTitle, type PeriodKind } from "@/lib/period";
import { customerOf, searchJobs, useGarage } from "@/lib/store";
import type { ClaimPaymentStatus, Job, JobStatus, JobType } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/accounts")({ component: AccountsPage });

type Focus =
  | { id: "income" }
  | { id: "cost" }
  | { id: "profit" }
  | { id: "due" }
  | { id: "car"; status: JobStatus }
  | { id: "money"; status: ReturnType<typeof jobMoneyPayStatus> };

function AccountsPage() {
  const access = useGarage((s) => s.access);
  const jobs = useGarage((s) => s.jobs);
  const customers = useGarage((s) => s.customers);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<PeriodKind | "all">("month");
  const [key, setKey] = useState(() => periodKey("month"));
  const [focus, setFocus] = useState<Focus>({ id: "income" });
  const options = useMemo(() => (kind === "all" ? [] : listPeriodOptions(kind)), [kind]);
  const rows = useMemo(() => {
    const period = jobs.filter(
      (job) =>
        job.status !== "cancelled" &&
        job.status !== "queued" &&
        (kind === "all" || inPeriod(job.receivedAt, kind, key)),
    );
    return searchJobs(period, customers, q);
  }, [jobs, customers, kind, key, q]);
  const income = rows.reduce((sum, job) => sum + jobActualRevenue(job), 0);
  const cost = rows.reduce((sum, job) => sum + jobCost(job), 0);
  const profit = rows.reduce((sum, job) => sum + jobProfit(job), 0);
  const receivable = cashReceivable(rows) + insuranceReceivable(rows);
  const shown = rows.filter((job) => {
    if (focus.id === "due") return jobOutstanding(job) > 0;
    if (focus.id === "profit" && job.status === "recovered") return false;
    if (focus.id === "car") return job.status === focus.status;
    if (focus.id === "money") return jobMoneyPayStatus(job) === focus.status;
    return true;
  });
  const title =
    focus.id === "income"
      ? "รายรับ"
      : focus.id === "cost"
        ? "ต้นทุน"
        : focus.id === "profit"
          ? "กำไร/ขาดทุน · ไม่รวมรถคืนทุน"
          : focus.id === "due"
            ? "ลูกหนี้"
            : focus.id === "car"
              ? `สถานะรถ · ${STATUS_LABEL[focus.status]}`
              : `การเงิน · ${moneyLabel(focus.status)}`;

  if (access.tenant && access.booksRead !== true) {
    return (
      <div className="grid gap-2 rounded-2xl border border-border bg-surface p-6" data-testid="books-blocked">
        <h1 className="font-display text-2xl font-semibold">ไม่มีสิทธิ์ใช้เมนูบัญชี</h1>
        <p className="text-sm text-muted">สมุดบัญชีเห็นได้เฉพาะเจ้าของ ผู้จัดการ และบัญชี</p>
      </div>
    );
  }

  return (
    <div className="grid gap-5">
      <header className="text-center">
        <h1 className="font-display text-3xl font-semibold tracking-tight">บัญชี</h1>
        <p className="mt-1 text-base text-muted">
          {kind === "all" ? "ทุกช่วงเวลา" : periodTitle(kind, key)} · กดการ์ดเพื่อดูตาราง
        </p>
      </header>

      <div className="grid grid-cols-5 gap-1 rounded-xl bg-surface-2 p-1">
        {(["all", "week", "month", "quarter", "year"] as const).map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => {
              setKind(item);
              if (item !== "all") setKey(periodKey(item));
            }}
            className={cn(
              "h-11 rounded-lg text-sm font-medium",
              kind === item ? "bg-surface text-foreground shadow-border" : "text-muted",
            )}
          >
            {item === "all" ? "ทั้งหมด" : PERIOD_SHORT[item]}
          </button>
        ))}
      </div>
      {kind !== "all" ? (
        <NativeSelect value={key} onChange={(e) => setKey(e.target.value)} aria-label="เลือกช่วง">
          {options.map((item) => (
            <option key={item.key} value={item.key}>
              {item.label}
            </option>
          ))}
        </NativeSelect>
      ) : null}
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาทะเบียน ลูกค้า เลขงาน" aria-label="ค้นหาในบัญชี" />

      <div className="account-stats">
        <StatCard tone="income" label="รายรับ" value={baht(income)} on={focus.id === "income"} onClick={() => setFocus({ id: "income" })} />
        <StatCard tone="cost" label="ต้นทุน" value={baht(cost)} on={focus.id === "cost"} onClick={() => setFocus({ id: "cost" })} />
        <StatCard tone={profit >= 0 ? "profit" : "loss"} label="กำไร/ขาดทุน" value={baht(profit)} on={focus.id === "profit"} onClick={() => setFocus({ id: "profit" })} />
        <StatCard tone="due" label="ลูกหนี้" value={baht(receivable)} on={focus.id === "due"} onClick={() => setFocus({ id: "due" })} />
      </div>
      <StatusBoard rows={rows} focus={focus} onFocus={setFocus} />

      <section className="grid gap-3">
        <h2 className="text-center font-display text-2xl font-semibold">{title}</h2>
        <JobBooks rows={shown} customers={customers} empty="ไม่มีรายการในการ์ดนี้" />
      </section>
    </div>
  );
}

function StatCard({
  tone,
  label,
  value,
  on,
  onClick,
}: {
  tone: string;
  label: string;
  value: string;
  on: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" data-tone={tone} className={cn("account-stat", on && "is-on")} onClick={onClick}>
      <span>{label}</span>
      <strong>{value}</strong>
    </button>
  );
}

function carText(job: Job): string {
  return [job.brand, job.model, job.year, job.color].map((part) => part.trim()).filter(Boolean).join(" ") || "—";
}

function moneyLabel(status: ReturnType<typeof jobMoneyPayStatus>): string {
  return MONEY_PAY_OPTIONS.find((item) => item.id === status)?.label ?? "ค้างชำระ";
}

function StatusBoard({ rows, focus, onFocus }: { rows: Job[]; focus: Focus; onFocus: (focus: Focus) => void }) {
  const cars = (Object.keys(STATUS_LABEL) as JobStatus[])
    .filter((status) => status !== "cancelled" && status !== "queued")
    .map((status) => ({ status, count: rows.filter((job) => job.status === status).length }));
  const money = MONEY_PAY_OPTIONS.map((item) => ({
    ...item,
    count: rows.filter((job) => jobMoneyPayStatus(job) === item.id).length,
    amount: rows.filter((job) => jobMoneyPayStatus(job) === item.id).reduce((sum, job) => sum + jobOutstanding(job), 0),
  }));
  return (
    <div className="grid gap-3">
      <div className="account-stats">
        {cars.map((item) => (
          <button
            key={item.status}
            type="button"
            className={cn("account-stat", focus.id === "car" && focus.status === item.status && "is-on")}
            data-car={item.status}
            onClick={() => onFocus({ id: "car", status: item.status })}
          >
            <span>{STATUS_LABEL[item.status]}</span>
            <strong>{item.count} คัน</strong>
          </button>
        ))}
      </div>
      <div className="account-stats">
        {money.map((item) => (
          <button
            key={item.id}
            type="button"
            className={cn("account-stat", focus.id === "money" && focus.status === item.id && "is-on")}
            data-money={item.id}
            onClick={() => onFocus({ id: "money", status: item.id })}
          >
            <span>{item.label}</span>
            <strong>{item.count} งาน · {item.id === "paid" ? "ปิดยอด" : baht(item.amount)}</strong>
          </button>
        ))}
      </div>
    </div>
  );
}

function companiesOf(job: Job): string[] {
  const names = jobClaims(job).map((claim) => claim.insuranceCompany.trim()).filter(Boolean);
  if (names.length > 0) return [...new Set(names)];
  return job.insuranceCompany.trim() ? [job.insuranceCompany.trim()] : [];
}

function billStatuses(job: Job): ClaimPaymentStatus[] {
  if (job.jobType !== "insurance") return [];
  const claims = jobClaims(job);
  if (claims.length === 0) return ["priced"];
  return [...new Set(claims.map((claim) => claim.paymentStatus))];
}

function billText(job: Job): string {
  const statuses = billStatuses(job);
  if (statuses.length === 0) return "—";
  return statuses.map((status) => CLAIM_PAYMENT_LABEL[status]).join(", ");
}

function JobBooks({ rows, customers, empty }: { rows: Job[]; customers: CustomerList; empty?: string }) {
  const cash = rows.filter((job) => job.jobType === "cash");
  const insurance = rows.filter((job) => job.jobType === "insurance");
  if (cash.length === 0 && insurance.length === 0) {
    return <AccountTable rows={[]} columns={bookColumns("cash", customers)} empty={empty} />;
  }
  return (
    <div className="book-split">
      <section className="grid gap-2">
        <h2 className="book-head" data-kind="cash">เงินสด · {cash.length} งาน</h2>
        <AccountTable rows={cash} columns={bookColumns("cash", customers)} empty="ไม่มีงานเงินสด" />
      </section>
      <section className="grid gap-2">
        <h2 className="book-head" data-kind="insurance">ประกัน · {insurance.length} งาน</h2>
        <AccountTable rows={insurance} columns={bookColumns("insurance", customers)} empty="ไม่มีงานประกัน" />
      </section>
    </div>
  );
}

function bookColumns(kind: JobType, customers: CustomerList): Col<Job>[] {
  const shared: Col<Job>[] = [
    dateCol(),
    plateCol(),
    nameCol(customers),
    { key: "car", label: "รถ", sort: (job) => `${job.brand} ${job.model}`, text: (job) => carText(job) },
    {
      key: "vstatus",
      label: "สถานะรถ",
      sort: (job) => STATUS_LABEL[job.status],
      text: (job) => STATUS_LABEL[job.status],
      node: (job) => <span className="account-badge" data-car={job.status}>{STATUS_LABEL[job.status]}</span>,
    },
  ];
  const money: Col<Job> = {
    key: "money",
    label: "การเงิน",
    sort: (job) => jobMoneyPayStatus(job),
    text: (job) => moneyLabel(jobMoneyPayStatus(job)),
    node: (job) => {
      const status = jobMoneyPayStatus(job);
      return <span className="account-badge" data-money={status}>{moneyLabel(status)}</span>;
    },
  };
  const figures: Col<Job>[] = [
    numCol("cost", "ต้นทุน", jobCost),
    numCol("price", kind === "cash" ? "รับจริง" : "อนุมัติ", jobActualRevenue),
    numCol("due", "คงเหลือ", jobOutstanding),
    {
      key: "profit",
      label: "กำไร",
      align: "right" as const,
      sort: (job: Job) => jobProfit(job),
      text: (job: Job) => (job.status === "recovered" ? "ไม่คิด" : baht(jobProfit(job))),
    },
  ];
  if (kind === "cash") return [...shared, money, ...figures];
  return [
    ...shared,
    { key: "company", label: "บริษัท", sort: (job) => companiesOf(job).join(" "), text: (job) => companiesOf(job).join(", ") || "—" },
    { key: "bill", label: "สถานะประกัน", sort: (job) => billText(job), text: billText },
    ...figures,
  ];
}

type CustomerList = ReturnType<typeof useGarage.getState>["customers"];

type Col<T> = {
  key: string;
  label: string;
  align?: "left" | "right";
  sort: (row: T) => string | number;
  text: (row: T) => string;
  node?: (row: T) => ReactNode;
};

function dateCol(): Col<Job> {
  return { key: "date", label: "วันที่", sort: (job) => Date.parse(job.receivedAt) || 0, text: (job) => formatDate(job.receivedAt) };
}

function nameCol(customers: CustomerList): Col<Job> {
  return {
    key: "name",
    label: "ชื่อ",
    sort: (job) => customerOf(job, customers)?.name || "",
    text: (job) => customerOf(job, customers)?.name || "—",
  };
}

function plateCol(): Col<Job> {
  return { key: "plate", label: "ทะเบียน", sort: (job) => job.plate, text: (job) => job.plate || "—" };
}

function numCol(key: string, label: string, value: (job: Job) => number): Col<Job> {
  return { key, label, align: "right", sort: value, text: (job) => baht(value(job)) };
}

function AccountTable<T extends { id: string }>({
  rows,
  columns,
  empty = "ไม่มีรายการในช่วงนี้",
}: {
  rows: T[];
  columns: Col<T>[];
  empty?: string;
}) {
  const [sortKey, setSortKey] = useState(columns[0]?.key ?? "");
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [pageSize, setPageSize] = useState(50);
  const [page, setPage] = useState(0);
  const sorted = useMemo(() => {
    const col = columns.find((item) => item.key === sortKey) ?? columns[0];
    if (!col) return rows;
    const next = [...rows].sort((a, b) => {
      const av = col.sort(a);
      const bv = col.sort(b);
      const cmp = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv), "th");
      return dir === "asc" ? cmp : -cmp;
    });
    return next;
  }, [rows, columns, sortKey, dir]);
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, pages - 1);
  const visible = sorted.slice(safePage * pageSize, safePage * pageSize + pageSize);

  function onSort(key: string) {
    setPage(0);
    if (sortKey === key) setDir((current) => (current === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setDir(key === "name" || key === "plate" || key === "text" ? "asc" : "desc");
    }
  }

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-base">
        <p className="text-muted">
          {sorted.length} รายการ · แสดง {visible.length === 0 ? 0 : safePage * pageSize + 1}–{safePage * pageSize + visible.length}
        </p>
        <label className="flex items-center gap-2">
          แสดงทีละ
          <NativeSelect
            value={String(pageSize)}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(0);
            }}
          >
            <option value="50">50</option>
            <option value="100">100</option>
            <option value="200">200</option>
          </NativeSelect>
        </label>
      </div>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="account-sheet">
          <thead>
            <tr>
              <th>ลำดับ</th>
              {columns.map((col) => (
                <th key={col.key} className={col.align === "right" ? "num" : undefined}>
                  <button type="button" onClick={() => onSort(col.key)}>
                    {col.label}
                    <span aria-hidden="true">{sortKey === col.key ? (dir === "asc" ? "↑" : "↓") : ""}</span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, index) => (
              <tr key={row.id}>
                <td className="num">{safePage * pageSize + index + 1}</td>
                {columns.map((col) => (
                  <td key={col.key} className={col.align === "right" ? "num tabular" : undefined}>
                    {col.node ? col.node(row) : col.text(row)}
                  </td>
                ))}
              </tr>
            ))}
            {visible.length > 0 ? (
              <tr className="account-total">
                <td>รวม</td>
                {columns.map((col) => (
                  <td key={col.key} className={col.align === "right" ? "num tabular" : undefined}>
                    {col.align === "right" ? baht(sorted.reduce((sum, row) => sum + Number(col.sort(row)) || 0, 0)) : ""}
                  </td>
                ))}
              </tr>
            ) : null}
            {visible.length === 0 ? (
              <tr>
                <td colSpan={columns.length + 1} className="text-muted">
                  {empty}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {pages > 1 ? (
        <div className="flex justify-end gap-2">
          <button type="button" className="h-10 rounded-lg bg-surface-2 px-3 text-base" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
            ก่อนหน้า
          </button>
          <button
            type="button"
            className="h-10 rounded-lg bg-surface-2 px-3 text-base"
            disabled={safePage >= pages - 1}
            onClick={() => setPage(safePage + 1)}
          >
            ถัดไป
          </button>
        </div>
      ) : null}
    </div>
  );
}
