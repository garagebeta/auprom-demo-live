import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/money-input";
import { cashPaidTotal, splitInstallments, emptyInstallment } from "@/lib/installments";
import { DateField } from "@/components/date-field";
import { baht, jobCharge, jobOutstanding, todayIso } from "@/lib/format";
import type { CashInstallment, Job } from "@/lib/types";
import { cn } from "@/lib/utils";

export function CashPlan({
  job,
  onChange,
  title = "ผ่อนชำระเงินสด",
  detail,
  total,
}: {
  job: Job;
  onChange: (patch: Pick<Job, "installments" | "paidAmount">) => void;
  title?: string;
  detail?: string;
  total?: number;
}) {
  const charge = total ?? jobCharge(job);
  const list = job.installments ?? [];
  const paid = cashPaidTotal(job);
  const due = jobOutstanding(job);

  function setList(next: CashInstallment[]) {
    onChange({ installments: next, paidAmount: cashPaidTotal({ installments: next, paidAmount: 0 }) });
  }

  function setCount(count: number) {
    const n = Math.max(1, Math.min(24, count || 1));
    setList(splitInstallments(charge, n, todayIso(), list) as CashInstallment[]);
  }

  return (
    <Card className="col-span-full grid gap-4 p-5">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h3 className="font-display font-semibold">{title}</h3>
          <p className="text-sm text-muted">
            {detail ? `${detail} · ` : ""}
            จ่ายจริง {baht(paid)} · คงเหลือ {baht(due)} · {list.length || 1} งวด
          </p>
        </div>
        <Field label="จำนวนงวด" className="sm:w-36">
          <Input
            inputMode="numeric"
            value={list.length || ""}
            onChange={(e) => setCount(Number(e.target.value.replace(/\D/g, "")) || 0)}
            placeholder="1"
          />
        </Field>
      </div>

      <div className="overflow-x-auto rounded-xl bg-surface-2">
        <table className="w-full min-w-[36rem] text-sm">
          <thead className="text-left text-xs text-muted">
            <tr className="border-b border-border">
              <th className="px-3 py-2 font-medium">งวด</th>
              <th className="px-3 py-2 font-medium">ยอด</th>
              <th className="px-3 py-2 font-medium">กำหนดชำระ</th>
              <th className="px-3 py-2 font-medium">วันที่จ่าย</th>
              <th className="px-3 py-2 font-medium">หมายเหตุ</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {(list.length ? list : []).map((row, i) => (
              <tr key={row.id} className="border-b border-border last:border-0">
                <td className="px-3 py-2 text-muted">{i + 1}</td>
                <td className="px-3 py-2">
                  <MoneyInput
                    className="h-10"
                    value={row.amount || 0}
                    onChange={(amount) => setList(list.map((x) => (x.id === row.id ? { ...x, amount } : x)))}
                  />
                </td>
                <td className="px-3 py-2">
                  <DateField
                    bare
                    value={row.dueAt}
                    onChange={(dueAt) => setList(list.map((x) => (x.id === row.id ? { ...x, dueAt } : x)))}
                  />
                </td>
                <td className="px-3 py-2">
                  <DateField
                    bare
                    value={row.paidAt}
                    onChange={(paidAt) => setList(list.map((x) => (x.id === row.id ? { ...x, paidAt } : x)))}
                  />
                </td>
                <td className="px-3 py-2">
                  <Input
                    className="h-10"
                    value={row.note}
                    onChange={(e) => setList(list.map((x) => (x.id === row.id ? { ...x, note: e.target.value } : x)))}
                  />
                </td>
                <td className="px-3 py-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`ลบงวดที่ ${i + 1}`}
                    onClick={() => setList(list.filter((x) => x.id !== row.id))}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </td>
              </tr>
            ))}
            {list.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted">
                  ยังไม่แบ่งงวด — ใส่จำนวนงวดด้านบน หรือกดเพิ่มงวด
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() =>
            setList([
              ...list,
              emptyInstallment({
                amount: Math.max(0, due),
                dueAt: todayIso(),
              }) as CashInstallment,
            ])
          }
        >
          <Plus className="size-4" />
          เพิ่มงวด
        </Button>
        <p className={cn("text-sm", due > 0 ? "text-warn" : "text-ok")}>
          {due > 0 ? `คงเหลืออีก ${baht(due)}` : "ชำระครบแล้ว"}
        </p>
      </div>
    </Card>
  );
}
