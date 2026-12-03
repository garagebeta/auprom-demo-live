import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { QcBadge } from "@/components/status-badge";
import { StaffPicker } from "@/components/staff-list";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { QC_RESULT_LABEL } from "@/lib/constants";
import { todayIso } from "@/lib/format";
import { jobQcItems, nextQcFromAction, qcDoneCount, qcFailCount, isOtherQcLabel } from "@/lib/qc";
import { startPendingQc } from "@/lib/qc-start";
import { useGarage } from "@/lib/store";
import type { Job, QcItem, QcItemResult } from "@/lib/types";
import { cn, createId } from "@/lib/utils";

export function JobQc({
  job,
  onPatch,
}: {
  job: Job;
  onPatch: (patch: Partial<Job>) => void;
}) {
  const live = useGarage((s) => s.jobs.find((j) => j.id === job.id)) ?? job;
  const inspectors = useGarage((s) => s.shop.qcInspectors) ?? [];
  const items = jobQcItems(live);
  const done = qcDoneCount(items);
  const failed = qcFailCount(items);
  const closed = live.status === "cancelled" || live.status === "queued";
  const checker = live.qcBy || live.advisor || inspectors[0] || "";
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function openFromHash() {
      const hash = window.location.hash;
      if (hash !== "#qc-check" && hash !== "#qc-start") return;
      setOpen(true);
      window.setTimeout(() => document.getElementById("qc-check")?.scrollIntoView({ block: "start" }), 40);
      if (hash === "#qc-start") startPendingQc(job.id);
    }
    openFromHash();
    window.addEventListener("hashchange", openFromHash);
    return () => window.removeEventListener("hashchange", openFromHash);
  }, [job.id]);

  function persistItems(next: QcItem[]) {
    const fail = qcFailCount(next);
    const patch: Partial<Job> = { qcItems: next };
    if (live.qcStatus === "passed" && fail > 0) patch.qcStatus = "checking";
    onPatch(patch);
  }

  function setResult(id: string, result: QcItemResult) {
    const current = useGarage.getState().jobs.find((j) => j.id === job.id) ?? live;
    persistItems(jobQcItems(current).map((i) => (i.id === id ? { ...i, result } : i)));
  }

  function run(action: "start" | "pass" | "rework") {
    const current = useGarage.getState().jobs.find((j) => j.id === job.id) ?? live;
    const currentItems = jobQcItems(current);
    const fail = qcFailCount(currentItems);
    if (action === "pass" && fail > 0) {
      toast.error("ยังมีจุดที่ไม่ผ่าน — ส่งกลับแก้ก่อน หรือแก้ผลตรวจ");
      return;
    }
    const next = nextQcFromAction(action, todayIso(), checker);
    const skipStatus = current.status === "delivered" || current.status === "cancelled";
    onPatch({
      ...(skipStatus ? { qcStatus: next.qcStatus, qcBy: next.qcBy, qcAt: next.qcAt } : next),
      qcItems: currentItems,
      qcBy: checker,
    });
    if (action === "start") toast.message("เริ่มตรวจ QC แล้ว");
    if (action === "pass") toast.success("QC ผ่าน — งานพร้อมส่ง");
    if (action === "rework") toast.message("QC ไม่ผ่าน — ส่งกลับช่างแก้");
  }

  function setLabel(id: string, label: string) {
    const current = useGarage.getState().jobs.find((j) => j.id === job.id) ?? live;
    persistItems(jobQcItems(current).map((item) => (item.id === id ? { ...item, label } : item)));
  }

  function setNote(id: string, note: string) {
    const current = useGarage.getState().jobs.find((j) => j.id === job.id) ?? live;
    persistItems(jobQcItems(current).map((item) => (item.id === id ? { ...item, note } : item)));
  }

  function addItem(label = "") {
    const current = useGarage.getState().jobs.find((j) => j.id === job.id) ?? live;
    persistItems([...jobQcItems(current), { id: createId(), label, result: "pending", note: "" }]);
  }

  return (
    <Card id="qc-check" className="grid scroll-mt-24 gap-4 p-5">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-start justify-between gap-3 text-left"
        aria-expanded={open}
      >
        <div>
          <h2 className="font-display font-semibold">QC งานซ่อม</h2>
          <p className="mt-1 text-sm text-muted">
            {open
              ? "หลังรับรถแล้ว เพิ่มหรือลบรายการในใบนี้ได้ ช่องอื่นๆ พิมพ์รายละเอียดเอง"
              : `ตรวจแล้ว ${done}/${items.length}${failed > 0 ? ` · ไม่ผ่าน ${failed}` : ""} · กดเพื่อเปิด`}
          </p>
        </div>
        <span className="flex items-center gap-2">
          <QcBadge status={live.qcStatus} />
          <ChevronDown className={cn("size-5 text-muted transition", open && "rotate-180")} />
        </span>
      </button>

      {open ? (
        <>
      <StaffPicker
        label="ผู้ตรวจ QC"
        value={live.qcBy}
        names={inspectors}
        onChange={(qcBy) => onPatch({ qcBy })}
        allowEmpty
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">
          {closed
            ? "รถยังไม่เข้าอู่ — เพิ่ม ลบ และพิมพ์รายการได้แล้ว ปุ่มผ่านใช้หลังรับรถ"
            : "แก้รายการในใบนี้ได้เลย ไม่ต้องกลับไปตั้งค่าอู่"}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => addItem("")}>
            <Plus className="size-4" />
            เพิ่มรายการ
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => addItem("อื่นๆ")}>
            <Plus className="size-4" />
            เพิ่มอื่นๆ
          </Button>
        </div>
      </div>

      <ul className="grid gap-2">
        {items.map((item) => (
          <li key={item.id} className="grid gap-2 rounded-xl bg-surface-2 p-3">
            <div className="grid gap-2">
              <div className="flex items-center gap-2">
                <Input
                  value={item.label}
                  onChange={(e) => setLabel(item.id, e.target.value)}
                  placeholder="พิมพ์รายการ เช่น อื่นๆ"
                  aria-label="ชื่อรายการ QC"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="shrink-0 text-danger"
                  aria-label="ลบรายการ"
                  onClick={() => {
                    const current = useGarage.getState().jobs.find((j) => j.id === job.id) ?? live;
                    const next = jobQcItems(current).filter((row) => row.id !== item.id);
                    persistItems(
                      next.length
                        ? next
                        : [{ id: createId(), label: "", result: "pending", note: "" }],
                    );
                  }}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
              {isOtherQcLabel(item.label) || item.note ? (
                <Input
                  value={item.note}
                  onChange={(e) => setNote(item.id, e.target.value)}
                  placeholder="พิมพ์รายละเอียดอื่นๆ"
                  aria-label="รายละเอียดอื่นๆ"
                />
              ) : null}
            </div>
            <div className="grid grid-cols-3 gap-1">
              {(["pending", "ok", "fail"] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  disabled={closed}
                  onClick={() => setResult(item.id, r)}
                  className={cn(
                    "h-10 rounded-lg text-xs font-medium shadow-border",
                    item.result === r
                      ? r === "ok"
                        ? "bg-ok text-primary-foreground"
                        : r === "fail"
                          ? "bg-danger text-primary-foreground"
                          : "bg-primary text-primary-foreground"
                      : "bg-surface text-muted",
                  )}
                >
                  {QC_RESULT_LABEL[r]}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>

      <Field label="หมายเหตุ QC">
        <Textarea
          value={live.qcNotes}
          onChange={(e) => onPatch({ qcNotes: e.target.value })}
          rows={2}
          placeholder="จุดที่ต้องแก้ หรือหมายเหตุก่อนส่ง"
        />
      </Field>

      {closed ? (
        <p className="text-sm text-muted">เปิดงานรับรถแล้วจึงเริ่มตรวจ QC งานซ่อมได้</p>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row">
          {live.qcStatus === "pending" ? (
            <Button type="button" onClick={() => run("start")}>
              เริ่มตรวจ QC
            </Button>
          ) : null}
          <Button type="button" variant={live.qcStatus === "pending" ? "secondary" : "default"} onClick={() => run("pass")}>
            ผ่าน QC — พร้อมส่ง
          </Button>
          <Button type="button" variant="outline" onClick={() => run("rework")}>
            ไม่ผ่าน — ส่งกลับช่าง
          </Button>
        </div>
      )}
        </>
      ) : null}
    </Card>
  );
}
