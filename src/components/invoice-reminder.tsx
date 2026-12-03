import { Link } from "@tanstack/react-router";
import { DOC_FEATURES_ON } from "@/lib/doc-features";
import { Check, Printer, ReceiptText, Share2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { invoiceDone, subscribeInvoiceDone } from "@/lib/invoice-done";
import { invoiceReady, invoiceTargets, money2 } from "@/lib/print-docs";
import type { Job } from "@/lib/types";
import { cn } from "@/lib/utils";

/** สถานะ "พิมพ์/แชร์แล้ว" ของใบแจ้งหนี้แต่ละใบของใบงาน (อัปเดตทันทีเมื่อมีการพิมพ์/แชร์) */
export function useInvoiceRows(job: Job) {
  const [tick, setTick] = useState(0);
  useEffect(() => subscribeInvoiceDone(() => setTick((n) => n + 1)), []);
  const targets = useMemo(() => invoiceTargets(job), [job]);
  return useMemo(() => targets.map((t) => ({ ...t, done: invoiceDone(job.id, t.value) })), [targets, job.id, tick]); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * ป็อปอัพเตือนพิมพ์ใบแจ้งหนี้ เมื่อสถานะ "พร้อมส่ง" ขึ้นไป และยังมีใบที่ยังไม่พิมพ์/แชร์
 * ปิด = ซ่อนเฉพาะรอบนี้ (เปิดใบงานใหม่จะเตือนอีกจนกว่าจะพิมพ์หรือแชร์)
 */
export function InvoiceReminderPopup({ job }: { job: Job }) {
  return DOC_FEATURES_ON ? <InvoiceReminderPopupInner job={job} /> : null;
}

function InvoiceReminderPopupInner({ job }: { job: Job }) {
  const [hidden, setHidden] = useState(false);
  const [pick, setPick] = useState("");
  const rows = useInvoiceRows(job);
  const pending = rows.filter((r) => !r.done);
  if (hidden || !invoiceReady(job.status) || pending.length === 0) return null;
  const selected = rows.find((r) => r.value === pick) ?? pending[0];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 p-3 sm:items-center" data-testid="invoice-reminder" role="dialog" aria-modal="true" aria-label="เตือนพิมพ์ใบแจ้งหนี้">
      <section className="grid w-full max-w-md gap-3 rounded-2xl bg-surface p-4 shadow-border">
        <div className="flex items-start justify-between gap-2">
          <p className="flex items-center gap-2 font-display text-lg font-semibold">
            <ReceiptText className="size-5" />
            รถพร้อมส่ง — พิมพ์ใบแจ้งหนี้
          </p>
          <button type="button" className="flex size-9 items-center justify-center rounded-lg hover:bg-surface-2" aria-label="ปิดป็อปอัพ" data-testid="invoice-reminder-close" onClick={() => setHidden(true)}>
            <X className="size-4" />
          </button>
        </div>
        <p className="text-sm">{job.jobNumber} · <span className="plate">{job.plate}</span> · {job.brand} {job.model}</p>
        {rows.length > 1 ? (
          <div className="grid gap-1.5" data-testid="invoice-reminder-choices">
            <p className="text-xs font-medium text-muted">เลือกใบแจ้งหนี้</p>
            {rows.map((r) => (
              <label key={r.value} className={cn("flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm", selected.value === r.value ? "border-primary bg-surface-2" : "border-border")}>
                <input type="radio" name="inv-pick" checked={selected.value === r.value} onChange={() => setPick(r.value)} />
                <span className="min-w-0 flex-1">{r.bill.kind === "insurer" ? r.label : "ลูกค้า — ค่าเสียหายส่วนแรก / ค่าใช้จ่ายส่วนลูกค้า"}</span>
                <span className="tabular font-medium">{money2(r.bill.net)}</span>
                {r.done ? <span className="flex items-center gap-0.5 text-xs text-ok"><Check className="size-3.5" />ส่งแล้ว</span> : null}
              </label>
            ))}
          </div>
        ) : (
          <p className="rounded-xl bg-surface-2 px-3 py-2 text-sm">{selected.bill.kind === "insurer" ? selected.label : "ลูกค้า"} · ยอดสุทธิ <span className="tabular font-semibold">{money2(selected.bill.net)}</span> บาท</p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button asChild size="lg" data-testid="invoice-reminder-print">
            <Link to="/print/invoice/$jobId" params={{ jobId: job.id }} search={{ bill: selected.value }}>
              <Printer className="size-5" /> พิมพ์
            </Link>
          </Button>
          <Button asChild size="lg" variant="secondary" data-testid="invoice-reminder-share">
            <Link to="/print/invoice/$jobId" params={{ jobId: job.id }} search={{ bill: selected.value, share: 1 }}>
              <Share2 className="size-5" /> แชร์ PDF
            </Link>
          </Button>
          {rows.length > 1 ? (
            <Button asChild size="lg" variant="outline" className="col-span-2" data-testid="invoice-reminder-print-all">
              <Link to="/print/invoice/$jobId" params={{ jobId: job.id }} search={{ bill: "all" }}>
                <Printer className="size-5" /> พิมพ์ทุกใบพร้อมกัน ({rows.length})
              </Link>
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-muted">ปิดแล้วจะเตือนอีกเมื่อเปิดใบงานนี้ จนกว่าจะพิมพ์หรือแชร์ใบแจ้งหนี้</p>
      </section>
    </div>
  );
}
