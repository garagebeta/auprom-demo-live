import { SEV_CLASS } from "@/lib/severity";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/money-input";
import { notesTotal } from "@/lib/claims";
import { chargeRows, chargeTotal, SIDE_CHARGE_LABELS } from "@/lib/side-charges";
import { baht } from "@/lib/format";
import type { ClaimPart, MoneyNote } from "@/lib/types";
import { DAMAGE_SEVERITIES } from "@/lib/types";
import { createId, cn } from "@/lib/utils";

// ERP 1.04: สีระดับเดียวกันทั้งแอป (เขียว/เหลือง/ส้ม/แดง) — ปุ่มมีตัวอักษรระดับเสมอ
const TONE: Record<(typeof DAMAGE_SEVERITIES)[number], string> = SEV_CLASS;

export function SideChargeTable({
  lines,
  onChange,
}: {
  lines: { extras?: MoneyNote[]; oldDamages?: MoneyNote[]; charges?: MoneyNote[] };
  onChange: (charges: MoneyNote[]) => void;
}) {
  const rows = chargeRows(lines);

  function patch(label: string, next: Partial<MoneyNote>) {
    onChange(rows.map((row) => (row.label === label ? { ...row, ...next } : row)));
  }

  return (
    <div className="grid gap-2">
      <div className="charge-grid text-xs text-muted">
        <span>รายการ</span>
        <span>ราคา</span>
        <span className="charge-date">วันที่เก็บ</span>
      </div>
      {rows.map((row) => (
        <div key={row.label} className="charge-grid">
          <p className="text-sm font-medium">{row.label}</p>
          <MoneyInput
            className="h-10"
            value={row.amount || 0}
            placeholder="0"
            aria-label={`ราคา ${row.label}`}
            onChange={(amount) => patch(row.label, { amount })}
          />
          <Input
            className="charge-date h-10"
            value={row.collectedAt || ""}
            placeholder="เช่น 23/09/2569"
            aria-label={`วันที่เก็บ ${row.label}`}
            onChange={(e) => patch(row.label, { collectedAt: e.target.value })}
          />
        </div>
      ))}
      <div className="flex items-center justify-between border-t border-border pt-2">
        <p className="text-sm text-muted">รวมค่าเพิ่ม ไม่รวมในต้นทุน</p>
        <p className="tabular text-sm font-semibold">{baht(chargeTotal(rows))}</p>
      </div>
      <p className="sr-only">{SIDE_CHARGE_LABELS.join(" ")}</p>
    </div>
  );
}

export function MoneyNoteList({
  title,
  hint,
  addLabel,
  totalLabel,
  lines,
  onChange,
}: {
  title: string;
  hint: string;
  addLabel: string;
  totalLabel: string;
  lines: MoneyNote[];
  onChange: (lines: MoneyNote[]) => void;
}) {
  const total = notesTotal(lines);

  function patch(id: string, next: Partial<MoneyNote>) {
    onChange(lines.map((line) => (line.id === id ? { ...line, ...next } : line)));
  }

  return (
    <div className="grid gap-2 border-t border-border pt-4">
      <div className="flex items-end justify-between gap-2">
        <div>
          <p className="text-sm font-medium">{title}</p>
          <p className="text-xs text-muted">{hint}</p>
        </div>
        <p className="tabular text-sm font-medium">{totalLabel} {baht(total)}</p>
      </div>
      {lines.length === 0 ? (
        <p className="rounded-lg bg-surface-2 px-3 py-3 text-sm text-muted">ยังไม่มีรายการ</p>
      ) : (
        <ul className="grid gap-2">
          {lines.map((line, index) => (
            <li key={line.id} className="grid gap-2 rounded-xl bg-surface-2 p-3">
              <div className="flex items-center gap-2">
                <Input
                  value={line.label}
                  onChange={(e) => patch(line.id, { label: e.target.value })}
                  placeholder={`รายการที่ ${index + 1}`}
                  aria-label={`${title} รายการที่ ${index + 1}`}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="shrink-0 text-danger"
                  aria-label={`ลบ${title} ${index + 1}`}
                  onClick={() => onChange(lines.filter((row) => row.id !== line.id))}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <MoneyInput
                  value={line.amount || 0}
                  placeholder="จำนวนเงิน"
                  aria-label={`จำนวนเงิน ${title} ${index + 1}`}
                  onChange={(amount) => patch(line.id, { amount })}
                />
                <Input
                  value={line.collectedAt || ""}
                  placeholder="วันที่เก็บ เช่น 23/09/2569"
                  aria-label={`วันที่เก็บ ${title} ${index + 1}`}
                  onChange={(e) => patch(line.id, { collectedAt: e.target.value })}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="justify-self-start"
        onClick={() => onChange([...lines, { id: createId(), label: "", amount: 0, collectedAt: "" }])}
      >
        <Plus className="size-4" />
        {addLabel}
      </Button>
    </div>
  );
}

export function ClaimDamageList({
  parts,
  onChange,
}: {
  parts: ClaimPart[];
  onChange: (parts: ClaimPart[]) => void;
}) {
  function patch(id: string, next: Partial<ClaimPart>) {
    onChange(parts.map((part) => (part.id === id ? { ...part, ...next } : part)));
  }

  return (
    <div className="grid gap-2 border-t border-border pt-4">
      <div>
        <p className="text-sm font-medium">ความเสียหายในใบเคลมนี้</p>
        <p className="text-xs text-muted">พิมพ์ชื่ออะไหล่เอง แล้วเลือกระดับ A–D แยกแต่ละรายการ</p>
      </div>
      {parts.length === 0 ? (
        <p className="rounded-lg bg-surface-2 px-3 py-3 text-sm text-muted">ยังไม่พิมพ์ความเสียหายในใบนี้</p>
      ) : (
        <ul className="grid gap-3">
          {parts.map((part, index) => (
            <li key={part.id} className="grid gap-2 rounded-xl bg-surface-2 p-3">
              <div className="flex items-center gap-2">
                <Input
                  value={part.area}
                  onChange={(e) => patch(part.id, { area: e.target.value })}
                  placeholder="พิมพ์ชื่ออะไหล่ เช่น กันชนหน้า"
                  aria-label={`อะไหล่ใบเคลม ${index + 1}`}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="shrink-0 text-danger"
                  aria-label={`ลบอะไหล่ ${index + 1}`}
                  onClick={() => onChange(parts.filter((row) => row.id !== part.id))}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {DAMAGE_SEVERITIES.map((level) => (
                  <button
                    key={level}
                    type="button"
                    onClick={() => patch(part.id, { severity: level })}
                    className={cn(
                      "flex h-11 flex-col items-center justify-center rounded-lg shadow-border",
                      part.severity === level ? TONE[level] : "bg-surface text-muted",
                    )}
                  >
                    <span className="font-display text-lg font-bold leading-none" aria-label={`ระดับ ${level}`}>{level}</span>
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="justify-self-start"
        onClick={() => onChange([...parts, { id: createId(), area: "", severity: "B" }])}
      >
        <Plus className="size-4" />
        เพิ่มอะไหล่
      </Button>
    </div>
  );
}
