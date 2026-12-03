import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { QC_RESULT_LABEL } from "@/lib/constants";
import { isOtherQcLabel } from "@/lib/qc";
import { createId } from "@/lib/utils";
import type { QcItem, QcItemResult } from "@/lib/types";
import { cn } from "@/lib/utils";

export function PreQcEditor({
  items,
  onChange,
  framed = true,
  defaultOpen = false,
}: {
  items: QcItem[];
  onChange: (items: QcItem[]) => void;
  framed?: boolean;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  function patch(id: string, next: Partial<QcItem>) {
    onChange(items.map((item) => (item.id === id ? { ...item, ...next } : item)));
  }

  const done = items.filter((item) => item.result !== "pending").length;
  const failed = items.filter((item) => item.result === "fail").length;

  const body = (
    <>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-start justify-between gap-3 text-left"
        aria-expanded={open}
      >
        <div>
          <h2 className="font-display font-semibold">QC ก่อนรับรถ</h2>
          <p className="mt-1 text-sm text-muted">
            {open
              ? "เพิ่มหรือลบรายการได้ รายการอื่นๆ พิมพ์รายละเอียดเอง"
              : `ตรวจแล้ว ${done}/${items.length}${failed ? ` · ไม่ผ่าน ${failed}` : ""} · กดเพื่อเปิด`}
          </p>
        </div>
        <ChevronDown className={cn("mt-1 size-5 shrink-0 text-muted transition", open && "rotate-180")} />
      </button>
      {open ? (
        <>
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              onChange([...items, { id: createId(), label: "", result: "pending", note: "" }])
            }
          >
            <Plus className="size-4" />
            เพิ่มรายการ
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() =>
              onChange([...items, { id: createId(), label: "อื่นๆ", result: "pending", note: "" }])
            }
          >
            <Plus className="size-4" />
            เพิ่มอื่นๆ
          </Button>
        </div>
      {items.length === 0 ? (
        <p className="rounded-lg bg-surface-2 px-3 py-4 text-sm text-muted">ยังไม่มีรายการ QC ก่อนรับรถ</p>
      ) : (
        <ul className="grid gap-2">
          {items.map((item) => (
            <li key={item.id} className="grid gap-2 rounded-xl bg-surface-2 p-3">
              <div className="grid gap-2">
                <div className="flex items-center gap-2">
                  <Input
                    value={item.label}
                    onChange={(e) => patch(item.id, { label: e.target.value })}
                    placeholder="พิมพ์รายการ เช่น อื่นๆ"
                    aria-label="ชื่อรายการ QC"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="shrink-0 text-danger"
                    aria-label="ลบรายการ"
                    onClick={() => onChange(items.filter((row) => row.id !== item.id))}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
                {isOtherQcLabel(item.label) || item.note ? (
                  <Input
                    value={item.note}
                    onChange={(e) => patch(item.id, { note: e.target.value })}
                    placeholder="พิมพ์รายละเอียดอื่นๆ"
                    aria-label="รายละเอียดอื่นๆ"
                  />
                ) : null}
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(["pending", "ok", "fail"] as const).map((result) => (
                  <button
                    key={result}
                    type="button"
                    onClick={() => patch(item.id, { result: result as QcItemResult })}
                    className={cn(
                      "h-10 rounded-lg text-xs font-medium shadow-border",
                      item.result === result
                        ? result === "ok"
                          ? "bg-ok text-primary-foreground"
                          : result === "fail"
                            ? "bg-danger text-primary-foreground"
                            : "bg-primary text-primary-foreground"
                        : "bg-surface text-muted",
                    )}
                  >
                    {QC_RESULT_LABEL[result]}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
        </>
      ) : null}
    </>
  );

  if (!framed) return <div className="grid gap-3">{body}</div>;
  return <Card className="grid gap-4 p-5">{body}</Card>;
}
