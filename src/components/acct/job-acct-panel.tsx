/** ใบงาน → เอกสารขาย/ลายเซ็นรับรถ-ส่งมอบ/กำไรขั้นต้น (เฉพาะบทบาทที่เห็นเงิน ; กำไรต้องเห็นต้นทุนสต็อกด้วย) */
import { Link } from "@tanstack/react-router";
import { Printer, Share2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { IssueForm } from "@/components/acct/issue-form";
import { JobSignBox, SIGN_NOTE } from "@/components/acct/signature-pad";
import type { AcctCtx } from "@/components/acct/ctx";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { acctCancelFn, acctDocumentsFn, acctPartiesFn, acctSettingsFn } from "@/lib/acct/acct.functions";
import { errText, money } from "@/lib/acct/client";
import { jobMargin } from "@/lib/acct/reports";
import { DOC_TYPE_LABEL, PAY_STATUS_LABEL, type AcctDoc, type DocType } from "@/lib/acct/types";
import { seesJobCost } from "@/lib/access";
import { jobActualRevenue, jobCost } from "@/lib/format";
import { stockMovesOf } from "@/lib/stock";
import { customerOf, useGarage } from "@/lib/store";
import { cn } from "@/lib/utils";
import type { Job } from "@/lib/types";

export function JobAcctPanel({ job }: { job: Job }) {
  const access = useGarage((s) => s.access);
  if (!access.acctRead) return null;
  return <Panel job={job} canIssue={Boolean(access.acctIssue)} showMargin={access.stockRead && seesJobCost(access)} />;
}

function Panel({ job, canIssue, showMargin }: { job: Job; canIssue: boolean; showMargin: boolean }) {
  const shop = useGarage((s) => s.shop);
  const customers = useGarage((s) => s.customers);
  const [docs, setDocs] = useState<AcctDoc[] | null>(null);
  const [composer, setComposer] = useState<null | { type?: DocType; replace?: string }>(null);
  const [ctx, setCtx] = useState<AcctCtx | null>(null);
  const [ctxError, setCtxError] = useState("");
  const reload = useCallback(() => {
    acctDocumentsFn({ data: { jobRef: job.id } }).then(setDocs).catch(() => setDocs([]));
  }, [job.id]);
  useEffect(() => {
    reload();
  }, [reload]);
  const margin = useMemo(
    () => (showMargin && docs ? jobMargin({ jobId: job.id, docs, moves: stockMovesOf(shop), jobCost: jobCost(job), fallbackRevenue: jobActualRevenue(job) }) : null),
    [showMargin, docs, job, shop],
  );
  const customerName = customerOf(job, customers)?.name ?? "";

  function openComposer(next: { type?: DocType; replace?: string }) {
    setComposer(next);
    setCtxError("");
    if (ctx) return;
    Promise.all([acctSettingsFn(), acctPartiesFn()])
      .then(([settings, parties]) => setCtx({ settings, parties, reload }))
      .catch((e) => setCtxError(errText(e)));
  }

  async function shareDoc(doc: AcctDoc) {
    const url = `${window.location.origin}/print/acct/${doc.docId}`;
    const title = `${DOC_TYPE_LABEL[doc.docType]} ${doc.docNo}`;
    try {
      if (navigator.share) {
        await navigator.share({ title, text: title, url });
        return;
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(`${title}\n${url}`);
      toast.success("คัดลอกลิงก์สำหรับแชร์แล้ว");
    } catch {
      toast.message(url);
    }
  }

  async function cancel(doc: AcctDoc) {
    const reason = window.prompt(`เหตุผลที่ยกเลิก ${doc.docNo} (เลขนี้จะไม่ถูกใช้ซ้ำ)`);
    if (!reason?.trim()) return;
    try {
      await acctCancelFn({ data: { docId: doc.docId, reason: reason.trim() } });
      toast.success(`ยกเลิก ${doc.docNo} แล้ว`);
      reload();
    } catch (error) {
      toast.error(errText(error));
    }
  }

  return (
    <Card className="grid gap-3 p-4" data-testid="job-acct-panel">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display font-semibold">เอกสารขาย-ภาษี และลายเซ็น</h2>
        {canIssue ? (
          <div className="ml-auto flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="secondary" data-testid="job-new-quote" onClick={() => openComposer({ type: "quotation" })}>ออกใบเสนอราคา</Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => openComposer({ type: "invoice" })}>ออกใบแจ้งหนี้</Button>
          </div>
        ) : null}
      </div>
      {docs === null ? <p className="text-sm text-muted">กำลังโหลด…</p> : null}
      {docs?.length ? (
        <ul className="grid gap-2 text-sm">
          {docs.map((d) => (
            <li key={d.docId} className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-2 px-3 py-2" data-testid="job-acct-doc">
              <p className={cn("min-w-0 flex-1", d.status === "cancelled" && "text-muted line-through")}>
                <span className="font-medium">{d.docNo}</span>
                {` · ${DOC_TYPE_LABEL[d.docType]} · ${money(d.total)}`}
                {d.status === "cancelled" ? " · ยกเลิก" : PAY_STATUS_LABEL[d.payStatus] ? ` · ${PAY_STATUS_LABEL[d.payStatus]}` : ""}
              </p>
              <Button asChild size="sm" variant="outline">
                <Link to="/print/acct/$docId" params={{ docId: d.docId }}><Printer className="size-4" />พิมพ์</Link>
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => void shareDoc(d)}><Share2 className="size-4" />แชร์</Button>
              {canIssue && d.status === "issued" && d.docType === "tax_invoice" && !d.depositTaxInvoice ? (
                <Button type="button" size="sm" variant="outline" onClick={() => openComposer({ replace: d.docId })}>แก้ไข</Button>
              ) : null}
              {canIssue && d.status === "issued" ? (
                <Button type="button" size="sm" variant="ghost" className="text-danger" onClick={() => void cancel(d)}>ยกเลิก</Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : docs ? <p className="text-sm text-muted">ยังไม่มีเอกสารขายของใบงานนี้</p> : null}
      {margin ? (
        <p className="rounded-lg bg-surface-2 p-2 text-sm" data-testid="job-margin">
          กำไรขั้นต้น <b>{money(margin.gross)}</b> บาท{margin.marginPct !== null ? ` (${margin.marginPct}%)` : ""} · รายได้ก่อน VAT {money(margin.revenue)}{margin.revenueFromDocs ? " (จากเอกสาร)" : " (จากใบงาน — ยังไม่ออกเอกสาร)"} · อะไหล่จากสต็อก (ต้นทุนถัวเฉลี่ย) {money(margin.stockParts)} · ต้นทุนในใบงาน {money(margin.jobCost)}
        </p>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2">
        <JobSignBox target={{ kind: "job_intake", id: job.id }} title="เซ็นรับรถ" customerName={customerName} canSign={canIssue} />
        <JobSignBox target={{ kind: "job_handover", id: job.id }} title="เซ็นส่งมอบรถ" customerName={customerName} canSign={canIssue} />
      </div>
      <p className="text-xs text-muted">{SIGN_NOTE} · แก้ข้อมูลใบงาน (รถ ลูกค้า ความเสียหาย งาน/อะไหล่) หลังเซ็น = ต้องเซ็นใหม่</p>
      <Dialog open={composer !== null} onOpenChange={(open) => { if (!open) setComposer(null); }}>
        <DialogContent
          title={composer?.replace ? "แก้ไขใบกำกับภาษี" : "ออกเอกสารของใบงานนี้"}
          className="max-h-[85dvh] w-[min(calc(100%-1.5rem),56rem)] overflow-y-auto"
        >
          {ctxError ? <p className="text-sm text-danger">{ctxError}</p> : null}
          {!ctx && !ctxError ? <p className="text-sm text-muted">กำลังโหลดแบบฟอร์ม…</p> : null}
          {ctx && composer ? (
            <IssueForm
              key={`${composer.type ?? ""}|${composer.replace ?? ""}`}
              ctx={ctx}
              jobId={job.id}
              initialType={composer.type}
              replaceDocId={composer.replace}
            />
          ) : null}
          {composer?.replace ? <p className="mt-2 text-xs text-muted">ใบกำกับภาษีที่ออกแล้วแก้โดยยกเลิกใบเดิมแล้วออกใบใหม่ เลขเดิมไม่ถูกใช้ซ้ำ</p> : null}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
