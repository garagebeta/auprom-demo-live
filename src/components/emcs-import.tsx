/** paste the EMCS print page into a job. */
import { flagIntakePrompt } from "@/lib/intake-prompt";
import { DOC_FEATURES_ON } from "@/lib/doc-features";
import { useEffect, useState } from "react";
import { Check, ChevronDown, Circle, ClipboardPaste, Loader2, Plus, Trash2, Undo2, X, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { jobClaims } from "@/lib/claims";
import { autoTarget, buildEmcsPatch, claimLabel, deleteEmcsPatch, emcsClaimRecords, emcsMismatch, undoEmcsPatch, undoLegacyEmcs, type EmcsDeletePlan, type EmcsTarget } from "@/lib/emcs-apply";
import { claimTotals, TOTAL_ROWS } from "@/lib/claim-totals";
import { isInNetworkInsurer } from "@/lib/constants";
import { type EmcsClaim, parseEmcsClipboard } from "@/lib/emcs";
import { formatDate, jobApproved } from "@/lib/format";
import { useGarage } from "@/lib/store";
import type { EmcsImportRecord, InsuranceClaim, Job } from "@/lib/types";
import { cn } from "@/lib/utils";

const money = (n: number) => (Number.isFinite(n) ? n.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—");
const sameSatang = (a: number, b: number) => Math.round(a * 100) === Math.round(b * 100);

const EMCS_STEPS = ["รับข้อมูลจากคลิปบอร์ด", "อ่านรายการ", "ตรวจยอดกับ EMCS", "บันทึกลงใบงาน", "เสร็จ"] as const;

type EmcsProgress = {
  step: number;
  status: "running" | "done" | "error";
  message: string;
  realMs: number;
  parseMs: number;
  saveMs: number;
};

type LiveProgress = { jobId: string; value: EmcsProgress | null };
let liveProgress: LiveProgress | null = null;
const liveListeners = new Set<(p: LiveProgress | null) => void>();
const PROGRESS_KEY = "emcs-progress-ui";
function readStoredProgress(): LiveProgress | null {
  if (typeof sessionStorage === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(PROGRESS_KEY);
    return raw ? (JSON.parse(raw) as LiveProgress) : null;
  } catch {
    return null;
  }
}
function publishProgress(jobId: string, next: EmcsProgress | null) {
  liveProgress = { jobId, value: next };
  if (typeof sessionStorage !== "undefined") {
    if (next && next.status === "running") sessionStorage.setItem(PROGRESS_KEY, JSON.stringify(liveProgress));
    else if (next?.status === "done" || next?.status === "error" || !next) sessionStorage.removeItem(PROGRESS_KEY);
  }
  liveListeners.forEach((fn) => fn(liveProgress));
}
async function resumeVisualSteps(jobId: string, from: EmcsProgress) {
  const { realMs, parseMs, saveMs, message } = from;
  if (from.status === "error") {
    publishProgress(jobId, from);
    return;
  }
  for (let step = from.step; step < 4; step++) {
    publishProgress(jobId, { step, status: "running", message: "", realMs, parseMs, saveMs });
    await sleep(minStepMs());
  }
  publishProgress(jobId, { step: 4, status: "done", message: message || "", realMs, parseMs, saveMs });
}

function minStepMs() {
  if (typeof window === "undefined") return 300;
  const v = (window as Window & { __EMCS_MIN_STEP_MS?: number }).__EMCS_MIN_STEP_MS;
  return typeof v === "number" && v >= 0 ? v : 300;
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function formatMs(ms: number) {
  if (!Number.isFinite(ms)) return "—";
  if (ms < 1) return "น้อยกว่า 1 มิลลิวินาที";
  if (ms < 1000) return `${Math.round(ms)} มิลลิวินาที`;
  return `${(ms / 1000).toFixed(2)} วินาที`;
}

function stopwatch() {
  let total = 0;
  let last = 0;
  return {
    run<T>(fn: () => T): T {
      const t0 = performance.now();
      const value = fn();
      last = performance.now() - t0;
      total += last;
      return value;
    },
    last: () => last,
    total: () => total,
  };
}

function EmcsProgressPanel({ progress }: { progress: EmcsProgress }) {
  const { step, status, message, realMs, parseMs, saveMs } = progress;
  const pct = status === "done" ? 100 : Math.min(100, Math.round(((step + (status === "error" ? 1 : 0.5)) / EMCS_STEPS.length) * 100));
  return (
    <Card
      className={cn(
        "grid gap-3 p-4",
        status === "error" ? "border-2 border-danger" : status === "done" ? "border border-ok/40" : "border-2 border-dashed border-accent",
      )}
      data-testid="emcs-progress"
      data-status={status}
      data-step={String(step)}
      data-real-ms={String(Math.round(realMs * 10) / 10)}
      data-parse-ms={String(Math.round(parseMs * 10) / 10)}
      data-save-ms={String(Math.round(saveMs * 10) / 10)}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display font-semibold">
          {status === "done" ? "วางข้อมูลจาก EMCS เสร็จแล้ว" : status === "error" ? "วางข้อมูลจาก EMCS ไม่สำเร็จ" : "กำลังวางข้อมูลจาก EMCS"}
        </h2>
        {status === "running" ? <span className="text-xs text-muted">{step + 1}/{EMCS_STEPS.length}</span> : null}
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <div className={cn("h-full transition-[width] duration-300", status === "error" ? "bg-danger" : "bg-primary")} style={{ width: `${pct}%` }} />
      </div>
      <ol className="grid gap-1.5">
        {EMCS_STEPS.map((label, i) => {
          const done = status === "done" || i < step;
          const current = i === step && status === "running";
          const failed = status === "error" && i === step;
          return (
            <li
              key={label}
              className={cn("flex items-center gap-2 text-sm", failed ? "font-medium text-danger" : done ? "text-ok" : current ? "font-medium text-foreground" : "text-muted")}
              data-testid={current || failed ? "emcs-progress-current" : undefined}
            >
              {failed ? <XCircle className="size-4 shrink-0" /> : done ? <Check className="size-4 shrink-0" /> : current ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <Circle className="size-4 shrink-0" />}
              {label}
            </li>
          );
        })}
      </ol>
      {status === "error" && message ? <p className="text-sm text-danger" data-testid="emcs-progress-error">{message}</p> : null}
      {status === "running" ? (
        <p className="text-xs text-muted">กำลังทำงาน — แถบสถานะแสดงทีละขั้นให้อ่านทัน เวลาจริงจะขึ้นเมื่อเสร็จ</p>
      ) : (
        <p className="text-sm" data-testid="emcs-progress-real">
          ใช้เวลาจริง {formatMs(realMs)}
          {parseMs || (saveMs && status !== "error") ? (
            <span className="text-muted">
              {" "}(อ่านรายการ {formatMs(parseMs)}{status !== "error" ? ` · กรอกลงใบงาน ${formatMs(saveMs)}` : ""})
            </span>
          ) : null}
        </p>
      )}
    </Card>
  );
}


/** Staff-chosen damage level for a claim. Empty by default; never auto-filled. */
export function EmcsImportCard({ job }: { job: Job }) {
  return DOC_FEATURES_ON ? <EmcsImportCardInner job={job} /> : null;
}

function EmcsImportCardInner({ job }: { job: Job }) {
  const updateJob = useGarage((s) => s.updateJob);
  const updateClaim = useGarage((s) => s.updateClaim);
  const claims = jobClaims(job);
  const records = emcsClaimRecords(job);
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<"auto" | EmcsTarget>("auto");
  const [pending, setPending] = useState<{ claim: EmcsClaim; diff: string[]; parseMs: number; prefixMs: number; target: EmcsTarget } | null>(null);
  const [error, setError] = useState("");
  const liveForJob = liveProgress?.jobId === job.id ? liveProgress.value : null;
  const [progress, setProgressState] = useState<EmcsProgress | null>(liveForJob);
  const [workTiming, setWorkTiming] = useState<{ realMs: number; parseMs: number; saveMs: number; error?: string } | null>(null);
  useEffect(() => {
    const fn = (next: LiveProgress | null) => setProgressState(next?.jobId === job.id ? next.value : null);
    liveListeners.add(fn);
    setProgressState(liveProgress?.jobId === job.id ? liveProgress.value : null);
    const stored = readStoredProgress();
    if (stored?.jobId === job.id && stored.value?.status === "running" && liveProgress?.jobId !== job.id) {
      void resumeVisualSteps(job.id, stored.value);
    }
    return () => { liveListeners.delete(fn); };
  }, [job.id]);
  const setProgress = (next: EmcsProgress | null | ((prev: EmcsProgress | null) => EmcsProgress | null)) => {
    const prev = liveProgress?.jobId === job.id ? liveProgress.value : null;
    const value = typeof next === "function" ? next(prev) : next;
    publishProgress(job.id, value);
  };
  const resolveTarget = (c: EmcsClaim): EmcsTarget => (choice === "auto" || (choice !== "new" && !claims.some((x) => x.id === choice)) ? autoTarget(job, c).target : choice);

  const finishApply = async (c: EmcsClaim, parseMs: number, prefixMs: number, target: EmcsTarget) => {
    const tSave0 = performance.now();
    const { patch, filled, claimId, record } = buildEmcsPatch(job, c, target);
    updateJob(job.id, patch);
    const saveMs = performance.now() - tSave0;
    const realMs = prefixMs + saveMs;
    // เวลาจริงเก็บหลังกรอกในหน่วยความจำ; บันทึกไฟล์ตามรอบปกติของ store (ไม่ flush เพราะจะรีโหลดหน้า)
    updateClaim(job.id, claimId, { emcsImport: { ...record, parseMs, saveMs, realMs } });
    setPending(null);
    setOpen(false);
    setChoice("auto");
    const idx = (patch.claims ?? []).findIndex((x) => x.id === claimId);
    toast.success(`กรอกจาก EMCS ลงเคลม ${idx + 1} แล้ว ${filled.length} กลุ่มช่อง`);
    flagIntakePrompt(job.id, "emcs");
    const timing = { saveMs, realMs, parseMs };
    (window as Window & { __EMCS_LAST_TIMING?: typeof timing }).__EMCS_LAST_TIMING = timing;
    setWorkTiming(timing);
    return timing;
  };

  const onPaste = async (e: React.ClipboardEvent) => {
    e.preventDefault();
    const clock = stopwatch();
    const html = clock.run(() => e.clipboardData.getData("text/html"));
    const text = clock.run(() => e.clipboardData.getData("text/plain"));
    const c = clock.run(() => parseEmcsClipboard(html, text));
    const parseMs = clock.last();
    setError("");
    setPending(null);

    if (!c) {
      const message = "ไม่พบข้อมูล EMCS ในสิ่งที่วาง — เปิดหน้าพิมพ์สรุปค่าใช้จ่าย กด Ctrl+A แล้ว Ctrl+C ก่อน";
      const realMs = clock.total();
      const timing = { saveMs: 0, realMs, parseMs, error: message };
      (window as Window & { __EMCS_LAST_TIMING?: typeof timing }).__EMCS_LAST_TIMING = timing;
      setWorkTiming(timing);
      setProgress({ step: 0, status: "running", message: "", realMs, parseMs, saveMs: 0 });
      await sleep(minStepMs());
      setProgress({ step: 1, status: "error", message, realMs, parseMs, saveMs: 0 });
      setError(message);
      return;
    }

    const target = resolveTarget(c);
    const diff = clock.run(() => emcsMismatch(job, c, target));
    if (diff.length) {
      setProgress({ step: 0, status: "running", message: "", realMs: clock.total(), parseMs, saveMs: 0 });
      await sleep(minStepMs());
      setProgress({ step: 1, status: "running", message: "", realMs: clock.total(), parseMs, saveMs: 0 });
      await sleep(minStepMs());
      setProgress({ step: 2, status: "running", message: "", realMs: clock.total(), parseMs, saveMs: 0 });
      setPending({ claim: c, diff, parseMs, prefixMs: clock.total(), target });
      return;
    }

    setProgress({ step: 0, status: "running", message: "", realMs: clock.total(), parseMs, saveMs: 0 });
    const { saveMs, realMs } = await finishApply(c, parseMs, clock.total(), target);
    for (let step = 0; step < 4; step++) {
      setProgress({ step, status: "running", message: "", realMs, parseMs, saveMs });
      await sleep(minStepMs());
    }
    setProgress({ step: 4, status: "done", message: "", realMs, parseMs, saveMs });
  };

  const confirmPending = async (target: EmcsTarget) => {
    if (!pending) return;
    setProgress({ step: 3, status: "running", message: "", realMs: pending.prefixMs, parseMs: pending.parseMs, saveMs: 0 });
    const { saveMs, realMs } = await finishApply(pending.claim, pending.parseMs, pending.prefixMs, target);
    await sleep(minStepMs());
    setProgress({ step: 4, status: "done", message: "", realMs, parseMs: pending.parseMs, saveMs });
  };

  const [delAsk, setDelAsk] = useState<EmcsDeletePlan | null>(null);
  const askDelete = (claimId: string) => {
    const r = deleteEmcsPatch(job, claimId);
    if (r) setDelAsk(r.plan);
  };
  const doDelete = () => {
    if (!delAsk) return;
    const r = deleteEmcsPatch(job, delAsk.claimId);
    setDelAsk(null);
    if (!r) return;
    updateJob(job.id, r.patch);
    setProgress(null);
    setWorkTiming(null);
    toast.success(r.plan.removeClaim ? `ลบเคลม ${r.plan.index + 1} (ข้อมูล EMCS) แล้ว` : `ลบข้อมูล EMCS ของเคลม ${r.plan.index + 1} แล้ว — เก็บเคลมไว้`);
  };
  const undo = (claimId: string, legacy: boolean) => {
    const patch = legacy ? undoLegacyEmcs(job) : undoEmcsPatch(job, claimId);
    if (!patch) return;
    updateJob(job.id, patch);
    setProgress(null);
    setWorkTiming(null);
    toast.message("ย้อนการกรอกจาก EMCS ของเคลมนี้แล้ว");
  };

  const pendingTarget = pending ? claims.find((x) => x.id === pending.target) : undefined;
  const pendingIdx = pending && pending.target !== "new" ? claims.findIndex((x) => x.id === pending.target) : -1;
  const showPaste = open && displayedStatus(progress) !== "running" && !pending;
  return (
    <>
      {!open ? (
        <div className="flex flex-wrap gap-2">
          {records.length ? (
            <Button type="button" data-testid="emcs-add" onClick={() => { setChoice("new"); setOpen(true); setProgress(null); setWorkTiming(null); setError(""); }}>
              <Plus className="size-4" /> เพิ่มเคลมจาก EMCS อีกใบ
            </Button>
          ) : null}
          <Button type="button" variant="outline" data-testid="emcs-open" onClick={() => { setChoice("auto"); setOpen(true); setProgress(null); setWorkTiming(null); setError(""); }}>
            <ClipboardPaste className="size-4" /> {records.length ? "วางทับ / เลือกเคลมเอง" : "วางข้อมูลจาก EMCS"}
          </Button>
        </div>
      ) : null}
      {progress ? <EmcsProgressPanel progress={progress} /> : null}
      {workTiming ? (
        <span hidden data-testid="emcs-timing" data-real-ms={String(workTiming.realMs)} data-parse-ms={String(workTiming.parseMs)} data-save-ms={String(workTiming.saveMs)} data-error={workTiming.error ? "1" : "0"} />
      ) : null}
      {showPaste ? (
        <Card className="grid gap-3 border-2 border-dashed border-accent p-4" data-testid="emcs-paste-card">
          <div className="flex items-center justify-between">
            <h2 className="font-display font-semibold">วางข้อมูลจาก EMCS</h2>
            <Button type="button" size="icon-sm" variant="ghost" aria-label="ปิด" onClick={() => { setOpen(false); setProgress(null); setChoice("auto"); }}><X className="size-4" /></Button>
          </div>
          {claims.length ? (
            <fieldset className="grid gap-1.5" data-testid="emcs-target">
              <legend className="mb-1 text-sm font-medium">ใส่ลงเคลมไหน</legend>
              <TargetOption id="auto" choice={choice} onPick={setChoice} title="อัตโนมัติ" sub="เลขเคลมตรงกับเคลมไหนใส่เคลมนั้น ถ้าไม่ตรงเลยจะเพิ่มเคลมใหม่" />
              {claims.map((c, i) => (
                <TargetOption key={c.id} id={c.id} choice={choice} onPick={setChoice} title={claimLabel(c, i)} sub={c.source === "emcs" ? `มีข้อมูล EMCS แล้ว (${c.eclaimNo || "-"}) · วางใหม่จะแทนของเคลมนี้` : "ยังไม่มีข้อมูล EMCS"} />
              ))}
              <TargetOption id="new" choice={choice} onPick={setChoice} title="เพิ่มเป็นเคลมใหม่" sub={`จะเป็นเคลม ${claims.length + 1} ของรถคันนี้`} />
            </fieldset>
          ) : null}
          <div data-testid="emcs-paste" tabIndex={0} onPaste={onPaste}
            className="grid min-h-28 place-items-center rounded-lg bg-surface-2 p-4 text-center text-sm text-muted outline-none focus:ring-2 focus:ring-accent">
            คลิกที่นี่แล้วกด Ctrl+V<br />(ใน EMCS เปิดหน้าพิมพ์สรุปค่าใช้จ่าย → Ctrl+A → Ctrl+C)
          </div>
          {error && !progress ? <p className="text-sm text-danger">{error}</p> : null}
        </Card>
      ) : null}
      {pending ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" data-testid="emcs-mismatch">
          <Card className="grid w-full max-w-md gap-3 p-5">
            <h2 className="font-display text-lg font-semibold">{pending.diff.join(" และ ")} ไม่ตรงกับ{pendingTarget ? `เคลม ${pendingIdx + 1}` : "ใบงานนี้"}</h2>
            <p className="text-sm">ระบบยังไม่กรอกข้อมูล เพื่อกันกรอกผิดคันหรือผิดเคลม ตรวจให้แน่ใจก่อน</p>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div className="rounded-lg bg-surface-2 p-3"><p className="text-xs text-muted">{pendingTarget ? `เคลม ${pendingIdx + 1} ในใบงาน` : "ใบงานที่เปิดอยู่"}</p><p className="plate text-lg">{job.plate || "—"}</p><p className="break-words">เลขเคลม {pendingTarget?.claimNumber || (pendingIdx === 0 ? job.claimNumber : "") || "—"}</p></div>
              <div className="rounded-lg border border-danger bg-danger/10 p-3"><p className="text-xs text-muted">ข้อมูลที่วางมา (EMCS)</p><p className="plate text-lg">{pending.claim.plate}</p><p className="break-words">เลขเคลม {pending.claim.claimNo}</p></div>
            </div>
            {pending.target !== "new" && pending.diff.some((d) => d !== "ทะเบียน") ? (
              <Button type="button" data-testid="emcs-as-new" onClick={() => void confirmPending("new")}>เพิ่มเป็นเคลมใหม่ของรถคันนี้ (แนะนำ)</Button>
            ) : null}
            <Button type="button" variant="outline" data-testid="emcs-confirm" onClick={() => void confirmPending(pending.target)}>
              {pending.target === "new" ? "ยืนยันว่าคันเดียวกัน เพิ่มเป็นเคลมใหม่" : `ยืนยัน กรอกทับเคลม ${pendingIdx + 1}`}
            </Button>
            <Button type="button" variant="ghost" onClick={() => { setPending(null); setProgress(null); }}>ยกเลิก ไม่กรอก</Button>
          </Card>
        </div>
      ) : null}
      {delAsk ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" data-testid="emcs-delete-confirm">
          <Card className="grid w-full max-w-md gap-3 p-5">
            <h2 className="font-display text-lg font-semibold">ลบข้อมูล EMCS ของเคลม {delAsk.index + 1}?</h2>
            <ul className="grid list-disc gap-1 pl-5 text-sm">
              <li>รายการจาก EMCS {delAsk.lineCount} บรรทัด และยอดเงินของเคลมนี้ ({money(delAsk.paidAmount)} บาท)</li>
              {delAsk.partRows ? <li>แถวในตารางอะไหล่ของใบงาน {delAsk.partRows} แถว (เฉพาะที่มาจากเคลมนี้)</li> : null}
              {delAsk.approvedAfter != null ? <li>ยอดอนุมัติทั้งคันจะเป็น {money(delAsk.approvedAfter)} บาท</li> : <li>ยอดอนุมัติทั้งคันกรอกเองไว้ — ไม่เปลี่ยน</li>}
              <li data-testid="emcs-delete-fate">{delAsk.removeClaim ? "เคลมนี้สร้างจากการวาง และยังไม่มีข้อมูลที่กรอกเอง → ลบทั้งเคลม" : delAsk.reason === "created-with-manual" ? "เคลมนี้มีข้อมูลที่กรอกเองเพิ่ม → เก็บเคลมไว้ ลบเฉพาะข้อมูล EMCS" : "เคลมนี้มีอยู่ก่อนวาง → เก็บเคลมไว้ ลบเฉพาะข้อมูล EMCS"}</li>
              <li>เคลมอื่น ข้อมูลรถ และใบรับรถ ไม่เปลี่ยน</li>
            </ul>
            <p className="text-xs text-muted">ลบแล้วย้อนกลับไม่ได้ ถ้าต้องการข้อมูลอีกครั้ง ให้วางจาก EMCS ใหม่</p>
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="ghost" data-testid="emcs-delete-no" onClick={() => setDelAsk(null)}>ยกเลิก</Button>
              <Button type="button" className="bg-danger text-white" data-testid="emcs-delete-yes" onClick={doDelete}><Trash2 className="size-4" /> ลบ</Button>
            </div>
          </Card>
        </div>
      ) : null}
      {records.map(({ claim, index, record, legacy }) => (
        <EmcsClaimView key={claim.id} job={job} claim={claim} index={index} count={claims.length} record={record}
          onUndo={record ? () => undo(claim.id, legacy) : undefined}
          onDelete={() => askDelete(claim.id)} />
      ))}
    </>
  );
}

function displayedStatus(p: EmcsProgress | null) { return p?.status; }

function TargetOption({ id, choice, onPick, title, sub }: { id: string; choice: string; onPick: (v: string) => void; title: string; sub: string }) {
  const on = choice === id;
  return (
    <label className={cn("flex cursor-pointer items-start gap-2 rounded-lg p-2 text-sm shadow-border", on ? "bg-primary/10 ring-2 ring-primary" : "bg-surface")} data-testid={`emcs-target-${id}`}>
      <input type="radio" name="emcs-target" className="mt-1" checked={on} onChange={() => onPick(id)} />
      <span className="min-w-0"><span className="block font-medium break-words">{title}</span><span className="block text-xs text-muted break-words">{sub}</span></span>
    </label>
  );
}

export function EmcsClaimView({ job, claim, index = 0, count = 1, record, onUndo, onDelete }: { job: Job; claim: InsuranceClaim; index?: number; count?: number; record?: EmcsImportRecord; onUndo?: () => void; onDelete?: () => void }) {
  const tot = claimTotals(claim);
  const printed = claim.printedTotals;
  const lines = claim.lines ?? [];
  const labor = lines.filter((l) => l.kind === "labor");
  const parts = lines.filter((l) => l.kind === "part");
  const other = lines.filter((l) => l.kind === "other");
  const rowsOk = printed ? TOTAL_ROWS.every(([k]) => sameSatang(tot.garage[k], printed.garage[k]) && sameSatang(tot.insurer[k], printed.insurer[k])) : false;
  const allClaims = jobClaims(job);
  const jobSum = allClaims.reduce((s, c) => s + (Number(c.paidAmount) || 0), 0);
  const carApproved = jobApproved(job);
  const storedOk = sameSatang(Number(claim.paidAmount) || 0, tot.insurer.net) && (count > 1 || sameSatang(job.approvedAmount || 0, tot.insurer.net));
  const [open, setOpen] = useState(false);
  return (
    <Card className="grid gap-4 border border-ok/40 p-4" data-testid="emcs-result" data-claim-id={claim.id} data-open={open ? "1" : "0"}>
      <button
        type="button"
        className="flex w-full items-start justify-between gap-2 text-left"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <div className="min-w-0 grid gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display font-semibold break-words">{count > 1 ? `เคลม ${index + 1}/${count} · ` : ""}ใบเคลมจาก EMCS · {claim.eclaimNo}</h2>
            <Badge tone="ok">กรอกจาก EMCS</Badge>
            <Badge tone={isInNetworkInsurer(claim.insuranceCompany) ? "info" : "muted"}>{isInNetworkInsurer(claim.insuranceCompany) ? "ในเครือ" : "นอกเครือ"} · {claim.insuranceCompany}</Badge>
            <Badge tone={rowsOk && storedOk ? "ok" : "danger"} data-testid="emcs-match">{rowsOk && storedOk ? "ยอดตรง EMCS ทุกช่อง" : "ยอดไม่ตรง EMCS"}</Badge>
          </div>
          {open ? null : (
            <p className="text-sm text-muted">เลขเคลม {claim.claimNumber || "—"} · ประกันอนุมัติ {money(claim.paidAmount)} · กดเพื่อเปิด</p>
          )}
        </div>
        <ChevronDown className={cn("mt-0.5 size-5 shrink-0 text-muted transition", open && "rotate-180")} />
      </button>
      {open ? (
      <>
      {record ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-ok/10 p-3" data-testid="emcs-summary">
          <span className="text-sm">กรอกแล้ว {record.filled.length} กลุ่มช่อง · อ่านจาก {record.source === "html" ? "HTML" : "ข้อความ"} · {formatDate(record.importedAt)}{typeof record.realMs === "number" ? ` · ใช้เวลาจริง ${formatMs(record.realMs)}` : ""}</span>
          <span className="ml-auto flex flex-wrap gap-2">
            {onUndo ? <Button type="button" size="sm" variant="secondary" data-testid="emcs-undo" onClick={onUndo}><Undo2 className="size-4" /> ย้อนกลับเคลมนี้</Button> : null}
            {onDelete ? <Button type="button" size="sm" variant="outline" className="text-danger" data-testid="emcs-delete" onClick={onDelete}><Trash2 className="size-4" /> ลบข้อมูล EMCS</Button> : null}
          </span>
          <p className="w-full text-xs text-muted">{record.filled.join(" · ")}</p>
        </div>
      ) : null}

      <div className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3" data-testid="emcs-fields">
        {[
          ["เลขเคลม", claim.claimNumber], ["E-Claim", claim.eclaimNo], ["เลขรับแจ้ง", claim.notifyNo], ["กรมธรรม์", claim.policyNo],
          ["ผู้เอาประกัน", claim.insuredName], ["สาขาประกัน", claim.insurerBranch], ["ทะเบียน", job.plate], ["ยี่ห้อ/รุ่น", `${job.brand} ${job.model}`],
          ["แบบ", job.variant], ["เลขตัวถัง", job.vin], ["ใบรับรถ EMCS", claim.emcsIntakeNo], ["สร้างเคลม", claim.emcsCreatedAt], ["เสนอราคา", claim.emcsQuotedAt], ["สถานะ EMCS", claim.emcsStatus],
          ["วันติดต่อเข้าซ่อม", formatDate(claim.contactAt || "")], ["วันรับรถเข้าซ่อม", formatDate(claim.carInAt || "")], ["วันอู่นัดรับรถ", formatDate(claim.pickupAt || "")],
          ["จำนวนวันซ่อม", claim.repairDays ? `${claim.repairDays} วัน` : ""], ["วันอนุมัติ", claim.approvedAt ? formatDate(claim.approvedAt) : "EMCS ไม่แสดง"],
        ].map(([k, v]) => <p key={k} className="break-words"><span className="text-muted">{k}: </span>{v || "—"}</p>)}
      </div>

      <CompareTable title="ค่าแรง อู่เสนอ vs ประกันอนุมัติ" rows={labor} kind="labor" testId="cmp-labor" />
      <CompareTable title="อะไหล่ อู่เสนอ vs ประกันอนุมัติ" rows={parts} kind="part" testId="cmp-part" />
      {other.length ? <CompareTable title="ค่าใช้จ่ายอื่นๆ อู่เสนอ vs ประกันอนุมัติ" rows={other} kind="other" testId="cmp-other" /> : null}

      <section data-testid="emcs-totals">
        <h3 className="mb-1 font-semibold">สรุปยอด (อู่พร้อมคำนวณเอง เทียบกับ EMCS)</h3>
        <table className="cmp-table cmp-totals">
          <colgroup><col /><col className="c-amt" /><col className="c-amt" /><col className="c-chk" /></colgroup>
          <thead><tr><th>รายการ</th><th className="num">อู่เสนอ</th><th className="num">ประกันอนุมัติ</th><th className="num">ตรง EMCS</th></tr></thead>
          <tbody>
            {TOTAL_ROWS.map(([k, label]) => {
              const ok = printed ? sameSatang(tot.garage[k], printed.garage[k]) && sameSatang(tot.insurer[k], printed.insurer[k]) : false;
              return (
                <tr key={k} className={cn(k === "net" && "cmp-strong")}>
                  <td>{label}{k === "deductible" ? (claim.deductibleCollected ? " (เรียกเก็บ)" : " (ไม่เรียกเก็บ)") : ""}</td>
                  <td className="num">{money(tot.garage[k])}</td>
                  <td className="num">{money(tot.insurer[k])}</td>
                  <td className={cn("num", ok ? "text-ok" : "text-danger")}>{ok ? "✓" : <span className="cmp-wrap">✗ EMCS {money(printed?.garage[k] ?? NaN)} / {money(printed?.insurer[k] ?? NaN)}</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className={cn("mt-1 text-xs", storedOk ? "text-ok" : "text-danger")}>
          {claim.deductibleCollected && (claim.deductible?.insurer || claim.deductible?.garage) ? <span className="mr-2 font-semibold text-warn" data-testid="emcs-ded">ค่าเสียหายส่วนแรก อู่เรียกเก็บจากลูกค้า {money(claim.deductible?.insurer || claim.deductible?.garage || 0)} (บันทึกเป็นค่า EX) ·</span> : null}
          ประกันอนุมัติเคลมนี้ {money(claim.paidAmount)} · ราคาอู่เสนอ {money(claim.quotedPrice)} · ยอดอนุมัติทั้งคันในสรุป {money(carApproved)}{count > 1 ? ` (รวม ${count} เคลม)` : ""}
        </p>
      </section>

      {claim.comments?.length ? (
        <section>
          <h3 className="mb-1 font-semibold">ความคิดเห็นจากประกัน ({claim.comments.length})</h3>
          <ul className="grid gap-1 text-sm">{claim.comments.map((m, i) => <li key={i} className="break-words"><span className="text-muted">{m.at} · {m.by}: </span>{m.text}</li>)}</ul>
        </section>
      ) : null}
      {claim.damageNotes ? (
        <section>
          <h3 className="mb-1 font-semibold">ลักษณะความเสียหาย</h3>
          <p className="whitespace-pre-line break-words text-sm">{claim.damageNotes}</p>
        </section>
      ) : null}
      </>
      ) : null}
    </Card>
  );
}

/**
 * ตารางเทียบ อู่เสนอ vs ประกันอนุมัติ (ERP 1.04)
 * คอลัมน์: # · รายการ · (อะไหล่: จำนวน) · อู่เสนอ · ประกันอนุมัติ
 * ตัดคอลัมน์ ต่าง / ครั้ง / สถานะ ออก — เลขอะไหล่ ผู้จัด หัก % เกรด แสดงเป็นบรรทัดเล็กในช่องเดียวกัน
 * ยอดอนุมัติที่น้อยกว่าที่เสนอ เป็นสีส้ม ไม่ต้องมีคอลัมน์ "ต่าง"
 */
function CompareTable({ title, rows, kind, testId }: { title: string; rows: NonNullable<InsuranceClaim["lines"]>; kind: "labor" | "part" | "other"; testId: string }) {
  const sumQ = rows.reduce((s, l) => s + (l.quoted || 0), 0);
  const sumA = rows.reduce((s, l) => s + (l.approved || 0), 0);
  const part = kind === "part";
  return (
    <section data-testid={testId}>
      <h3 className="mb-1 font-semibold">{title} <span className="text-xs font-normal text-muted">({rows.length} รายการ)</span></h3>
      {rows.length === 0 ? <p className="text-sm text-muted">ไม่มีรายการ</p> : (
        <table className="cmp-table">
          <colgroup><col className="c-no" /><col />{part ? <col className="c-qty q-col" /> : null}<col className="c-amt" /><col className="c-amt" /></colgroup>
          <thead>
            <tr><th className="num c-no-h">ลำดับที่</th><th>รายการ</th>{part ? <th className="num c-no-h q-col">จำนวน</th> : null}<th className="num">อู่เสนอ</th><th className="num">ประกันอนุมัติ</th></tr>
          </thead>
          <tbody>
            {rows.map((l, i) => {
              const cut = l.approved < l.quoted;
              const sub = [part && l.partNo ? `เลขอะไหล่ ${l.partNo}` : "", part && l.supplier ? `ผู้จัด ${l.supplier}` : ""].filter(Boolean).join(" · ");
              return (
                <tr key={l.id}>
                  <td className="num cmp-muted">{i + 1}</td>
                  <td><span className="cmp-item">{l.item}</span>{part ? <span className="cmp-sub q-sub">จำนวน {l.qty}</span> : null}{sub ? <span className="cmp-sub">{sub}</span> : null}</td>
                  {part ? <td className="num q-col">{l.qty}</td> : null}
                  <td className="num">{money(l.quoted)}{l.quotedGrade || (part && l.discountPct) ? <span className="cmp-sub">{[l.quotedGrade ? `เกรด ${l.quotedGrade}` : "", part && l.discountPct ? `หัก ${money(l.discountPct)}%` : ""].filter(Boolean).join(" · ")}</span> : null}</td>
                  <td className={cn("num", cut && "text-warn")}>{money(l.approved)}{l.approvedGrade ? <span className={cn("cmp-sub", l.approvedGrade !== l.quotedGrade && "text-warn")}>เกรด {l.approvedGrade}</span> : null}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr><td /><td>รวม {rows.length} รายการ</td>{part ? <td className="q-col" /> : null}<td className="num">{money(sumQ)}</td><td className={cn("num", sumA < sumQ && "text-warn")}>{money(sumA)}</td></tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}
