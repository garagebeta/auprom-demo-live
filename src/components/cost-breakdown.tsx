import { useEffect, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { baht } from "@/lib/format";
import { laborTotal, normalizeLaborLines } from "@/lib/labor";
import { LABOR_DEPT_LABEL } from "@/lib/constants";
import { emptyPartLine, partApprovedTotal, partBoughtTotal, mergeCashPartLines, partLinesFromLegacy, partProfit, samePartLines } from "@/lib/parts";
import { MoneyInput } from "@/components/money-input";
import type { Job, LaborDept, PartLine } from "@/lib/types";
import { createId, cn } from "@/lib/utils";

function moneyInput(value: number, onChange: (n: number) => void) {
  return <MoneyInput value={value} onChange={onChange} className="h-10" />;
}

function DaysField({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(value ? String(value) : "");
  const focused = useRef(false);

  useEffect(() => {
    if (focused.current) return;
    setText(value ? String(value) : "");
  }, [value]);

  return (
    <Input
      inputMode="decimal"
      step="0.5"
      className="h-10"
      value={text}
      placeholder="0.5"
      aria-label="จำนวนวัน"
      onFocus={() => {
        focused.current = true;
      }}
      onBlur={() => {
        focused.current = false;
        const n = Number(text);
        const days = Number.isFinite(n) ? n : 0;
        setText(days ? String(days) : "");
        onChange(days);
      }}
      onChange={(e) => {
        const cleaned = e.target.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1");
        setText(cleaned);
        if (cleaned === "" || cleaned === "." || cleaned.endsWith(".")) return;
        const n = Number(cleaned);
        if (Number.isFinite(n)) onChange(n);
      }}
    />
  );
}

export function PartsCost({
  job,
  onChange,
  showCost = true,
}: {
  job: Job;
  onChange: (patch: Partial<Job>) => void;
  /** ปิดแล้วไม่แสดงคอลัมน์อู่ซื้อและกำไร */
  showCost?: boolean;
}) {
  const cash = job.jobType === "cash";
  const stored = job.partLines ?? (cash ? [] : partLinesFromLegacy(job.damages, job.costParts || 0, job.costPartsManual === true));
  const lines = cash ? mergeCashPartLines(job.damages, stored) : stored;
  const bought = partBoughtTotal(lines);
  const approved = partApprovedTotal(lines);
  const profit = approved - bought;
  const damageKey = (job.damages ?? []).map((row) => `${row.id}|${row.area}|${row.areaCustom}|${row.billKind ?? ""}|${row.partCost}`).join(";");
  const lineKey = (job.partLines ?? []).map((row) => `${row.id}|${row.name}|${row.kind ?? ""}|${row.approved}|${row.bought}`).join(";");

  useEffect(() => {
    if (!cash) return;
    const next = mergeCashPartLines(job.damages, job.partLines ?? []);
    if (samePartLines(job.partLines ?? [], next)) return;
    onChange({ partLines: next, costParts: partBoughtTotal(next), costPartsManual: false });
  }, [cash, damageKey, lineKey]); // eslint-disable-line react-hooks/exhaustive-deps

  function save(next: PartLine[]) {
    onChange({ partLines: next, costParts: partBoughtTotal(next), costPartsManual: false });
  }

  function patchLine(id: string, patch: Partial<PartLine>) {
    const line = lines.find((row) => row.id === id);
    const next = lines.map((row) => (row.id === id ? { ...row, ...patch } : row));
    if (cash && line?.id.startsWith("dmg:")) {
      const damageId = line.id.slice(4);
      onChange({
        partLines: next,
        costParts: partBoughtTotal(next),
        costPartsManual: false,
        damages: job.damages.map((row) =>
          row.id === damageId
            ? { ...row, ...(patch.name !== undefined ? { area: patch.name, areaCustom: "" } : {}), ...(patch.kind ? { billKind: patch.kind } : {}) }
            : row,
        ),
      });
      return;
    }
    save(next);
  }

  function removeLine(id: string) {
    const next = lines.filter((row) => row.id !== id);
    if (cash && id.startsWith("dmg:")) {
      const damageId = id.slice(4);
      onChange({
        partLines: next,
        costParts: partBoughtTotal(next),
        costPartsManual: false,
        damages: job.damages.filter((row) => row.id !== damageId),
      });
      return;
    }
    save(next);
  }

  return (
    <Card className="grid min-w-0 gap-3 p-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h3 className="font-display font-semibold">{cash ? "รายการและราคา" : showCost ? "ต้นทุนอะไหล่" : "รายการอะไหล่"}</h3>
          <p className="text-sm text-muted">
            {cash
              ? "รายการจากความเสียหายมาให้อัตโนมัติ ใส่ราคาได้เลย ไม่ต้องพิมพ์ชื่อซ้ำ ใบแจ้งหนี้แยกค่าแรงซ้าย อะไหล่ขวา"
              : showCost
                ? "พิมพ์รายการและราคาในตาราง กำไรคิดจากประกันอนุมัติลบอู่ซื้อ"
                : "พิมพ์รายการและยอดที่ประกันอนุมัติ"}
          </p>
          {cash ? (
            <p className="mt-1 flex flex-wrap gap-3 text-xs">
              <span className="kind-key labor">ค่าแรง พื้นฟ้า</span>
              <span className="kind-key part">อะไหล่ พื้นเหลือง</span>
            </p>
          ) : null}
        </div>
        <Button type="button" size="sm" variant="secondary" onClick={() => save([...lines, emptyPartLine(createId())])}>
          <Plus className="size-4" />
          เพิ่มรายการ
        </Button>
      </div>
      <div className="overflow-x-auto rounded-xl bg-surface shadow-border">
        <table className="fit-table price-table">
          <colgroup>
            <col className="c-idx" />
            <col />
            {cash ? <col className="c-kind" /> : null}
            <col className="c-money" />
            {showCost ? <col className="c-money" /> : null}
            {showCost ? <col className="c-profit" /> : null}
            <col className="c-act" />
          </colgroup>
          <thead>
            <tr className="border-b border-border">
              <th>ลำดับ</th>
              <th>รายการ{cash ? "" : "อะไหล่"}</th>
              {cash ? <th>ประเภท</th> : null}
              <th>{cash ? "ราคาลูกค้า" : "ประกันอนุมัติ"}</th>
              {showCost ? <th>อู่ซื้อ{cash ? "" : "อะไหล่"}</th> : null}
              {showCost ? <th>กำไร</th> : null}
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 ? (
              <tr>
                <td colSpan={(cash ? 5 : 4) + (showCost ? 2 : 0)} className="text-muted">
                  ยังไม่มีรายการ {cash ? "เพิ่มที่ตารางความเสียหาย หรือกดเพิ่มรายการ" : "กดเพิ่มรายการแล้วพิมพ์ชื่อกับราคา"}
                </td>
              </tr>
            ) : (
              lines.map((line, index) => {
                const rowProfit = partProfit(line);
                return (
                  <tr key={line.id} className={cn("border-b border-border", cash && ((line.kind ?? "part") === "labor" ? "row-labor" : "row-part"))}>
                    <td className="tabular font-semibold">{index + 1}</td>
                    <td>
                      <Input
                        value={line.name}
                        placeholder={cash ? "เช่น ไฟหน้า" : "เช่น กันชนหน้า"}
                        aria-label={cash ? "รายการ" : "รายการอะไหล่"}
                        className="h-11"
                        onChange={(e) => patchLine(line.id, { name: e.target.value })}
                      />
                    </td>
                    {cash ? (
                      <td>
                        <span className="kind-switch">
                          {(["labor", "part"] as const).map((kind) => (
                            <button
                              key={kind}
                              type="button"
                              className={cn("kind-opt", kind === "part" && "kind-part", (line.kind ?? "part") === kind && "is-on")}
                              onClick={() => patchLine(line.id, { kind })}
                            >
                              {kind === "labor" ? "ค่าแรง" : "อะไหล่"}
                            </button>
                          ))}
                        </span>
                      </td>
                    ) : null}
                    <td>{moneyInput(line.approved, (approvedAmount) => patchLine(line.id, { approved: approvedAmount }))}</td>
                    {showCost ? <td>{moneyInput(line.bought, (boughtAmount) => patchLine(line.id, { bought: boughtAmount }))}</td> : null}
                    {showCost ? (
                    <td className={cn("tabular font-semibold", rowProfit > 0 ? "text-ok" : rowProfit < 0 ? "text-danger" : "text-muted")}>
                      {baht(rowProfit)}
                    </td>
                    ) : null}
                    <td>
                      <Button type="button" size="icon-sm" variant="ghost" aria-label="ลบรายการ" onClick={() => removeLine(line.id)}>
                        <Trash2 className="size-4" />
                      </Button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          <tfoot>
            <tr className="border-t border-border font-semibold">
              <td />
              <td>รวม</td>
              {cash ? <td /> : null}
              <td className="tabular">{baht(approved)}</td>
              {showCost ? <td className="tabular">{baht(bought)}</td> : null}
              {showCost ? <td className={cn("tabular", profit > 0 ? "text-ok" : profit < 0 ? "text-danger" : "")}>{baht(profit)}</td> : null}
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  );
}

export function CashWork({
  job,
  onChange,
  showCost = true,
}: {
  job: Job;
  onChange: (patch: Partial<Job>) => void;
  showCost?: boolean;
}) {
  const lines = job.cashLines ?? [];
  const bought = partBoughtTotal(lines);
  const approved = partApprovedTotal(lines);
  const profit = approved - bought;

  function save(next: PartLine[]) {
    onChange({ cashLines: next });
  }

  if (lines.length === 0) return null;

  function patchLine(id: string, patch: Partial<PartLine>) {
    save(lines.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }

  return (
    <Card className="grid min-w-0 gap-3 p-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h3 className="font-display font-semibold">งานเงินสดในใบประกัน</h3>
          <p className="text-sm text-muted">{showCost ? "ราคาลูกค้าบวกรับเงิน ต้นทุนบวกรวมต้นทุน กำไรทั้งคันรวมกับเคลม" : "ราคาลูกค้าบวกรับเงิน"}</p>
          <p className="mt-1 flex flex-wrap gap-3 text-xs">
            <span className="kind-key labor">ค่าแรง พื้นฟ้า</span>
            <span className="kind-key part">อะไหล่ พื้นเหลือง</span>
          </p>
        </div>
        <Button type="button" size="sm" variant="secondary" onClick={() => save([...lines, emptyPartLine(createId())])}>
          <Plus className="size-4" />
          เพิ่มรายการ
        </Button>
      </div>
      <div className="overflow-x-auto rounded-xl bg-surface shadow-border">
        <table className="fit-table price-table">
          <colgroup>
            <col className="c-idx" />
            <col />
            <col className="c-kind" />
            <col className="c-money" />
            {showCost ? <col className="c-money" /> : null}
            {showCost ? <col className="c-profit" /> : null}
            <col className="c-act" />
          </colgroup>
          <thead>
            <tr className="border-b border-border">
              <th>ลำดับ</th>
              <th>รายการ</th>
              <th>ประเภท</th>
              <th>ราคาลูกค้า</th>
              {showCost ? <th>อู่ซื้อ</th> : null}
              {showCost ? <th>กำไร</th> : null}
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => {
              const rowProfit = partProfit(line);
              return (
                <tr key={line.id} className={cn("border-b border-border", (line.kind ?? "part") === "labor" ? "row-labor" : "row-part")}>
                  <td className="tabular font-semibold">{index + 1}</td>
                  <td>
                    <Input value={line.name} placeholder="เช่น เปลี่ยนโช้ค" aria-label="รายการเงินสด" className="h-11" onChange={(e) => patchLine(line.id, { name: e.target.value })} />
                  </td>
                  <td>
                    <span className="kind-switch">
                      {(["labor", "part"] as const).map((kind) => (
                        <button key={kind} type="button" className={cn("kind-opt", kind === "part" && "kind-part", (line.kind ?? "part") === kind && "is-on")} onClick={() => patchLine(line.id, { kind })}>
                          {kind === "labor" ? "ค่าแรง" : "อะไหล่"}
                        </button>
                      ))}
                    </span>
                  </td>
                  <td>{moneyInput(line.approved, (amount) => patchLine(line.id, { approved: amount }))}</td>
                  {showCost ? <td>{moneyInput(line.bought, (amount) => patchLine(line.id, { bought: amount }))}</td> : null}
                  {showCost ? <td className={cn("tabular font-semibold", rowProfit > 0 ? "text-ok" : rowProfit < 0 ? "text-danger" : "text-muted")}>{baht(rowProfit)}</td> : null}
                  <td>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label="ลบรายการ" onClick={() => save(lines.filter((row) => row.id !== line.id))}>
                      <Trash2 className="size-4" />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-border font-semibold">
              <td />
              <td>รวม</td>
              <td />
              <td className="tabular">{baht(approved)}</td>
              {showCost ? <td className="tabular">{baht(bought)}</td> : null}
              {showCost ? <td className={cn("tabular", profit > 0 ? "text-ok" : profit < 0 ? "text-danger" : "")}>{baht(profit)}</td> : null}
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  );
}

export function LaborCost({
  job,
  onChange,
}: {
  job: Job;
  onChange: (patch: Partial<Job>) => void;
}) {
  const lines = normalizeLaborLines(job.laborLines);
  const total = laborTotal(lines);
  const manual = job.costLaborManual === true;
  const shown = manual ? job.costLabor || 0 : total > 0 ? total : job.costLabor || 0;

  function setLine(dept: LaborDept, patch: { amount?: number; days?: number }) {
    const next = lines.map((line) => (line.dept === dept ? { ...line, ...patch } : line));
    onChange({ laborLines: next, costLabor: laborTotal(next), costLaborManual: false });
  }

  return (
    <Card className="grid h-full min-w-0 gap-3 p-4">
      <div>
        <h3 className="font-display font-semibold">ต้นทุนค่าแรง</h3>
        <p className="text-sm text-muted">รวมช่างทุกแผนก หรือแก้ยอดรวมด้านล่างได้ · จำนวนวันใส่ 0.5 เป็นครึ่งวันได้</p>
      </div>
      <div className="grid gap-2">
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(4.5rem,7rem)_minmax(3.5rem,5.5rem)] gap-2 text-xs text-muted">
          <span>แผนก</span>
          <span>ค่าแรง</span>
          <span>จำนวนวัน</span>
        </div>
        {lines.map((line) => (
          <div key={line.dept} className="grid grid-cols-[minmax(0,1fr)_minmax(4.5rem,7rem)_minmax(3.5rem,5.5rem)] items-center gap-2">
            <p className="text-sm font-medium">{LABOR_DEPT_LABEL[line.dept]}</p>
            {moneyInput(line.amount, (amount) => setLine(line.dept, { amount }))}
            <DaysField value={line.days} onChange={(days) => setLine(line.dept, { days })} />
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">ยอดรวม</p>
          <p className="text-xs text-muted">
            {manual && total > 0 && total !== shown
              ? `แผนก รวม ${baht(total)} · ใช้ยอดที่แก้ไว้`
              : "รวมทุกแผนกอัตโนมัติ หรือพิมพ์เอง"}
          </p>
        </div>
        <div className="w-36 shrink-0">{moneyInput(shown, (costLabor) => onChange({ costLabor, costLaborManual: true }))}</div>
      </div>
    </Card>
  );
}
