/** ใบงาน → เอกสารขาย/ลายเซ็นรับรถ-ส่งมอบ/กำไรขั้นต้น (เฉพาะบทบาทที่เห็นเงิน ; กำไรต้องเห็นต้นทุนสต็อกด้วย) */
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { JobSignBox, SIGN_NOTE } from "@/components/acct/signature-pad";
import { acctDocumentsFn } from "@/lib/acct/acct.functions";
import { money } from "@/lib/acct/client";
import { jobMargin } from "@/lib/acct/reports";
import { DOC_TYPE_LABEL, PAY_STATUS_LABEL, type AcctDoc } from "@/lib/acct/types";
import { jobActualRevenue, jobCost } from "@/lib/format";
import { stockMovesOf } from "@/lib/stock";
import { customerOf, useGarage } from "@/lib/store";
import type { Job } from "@/lib/types";

export function JobAcctPanel({ job }: { job: Job }) {
  const access = useGarage((s) => s.access);
  if (!access.acctRead) return null;
  return <Panel job={job} canIssue={Boolean(access.acctIssue)} showMargin={access.stockRead} />;
}

function Panel({ job, canIssue, showMargin }: { job: Job; canIssue: boolean; showMargin: boolean }) {
  const shop = useGarage((s) => s.shop);
  const customers = useGarage((s) => s.customers);
  const [docs, setDocs] = useState<AcctDoc[] | null>(null);
  useEffect(() => {
    acctDocumentsFn({ data: { jobRef: job.id } }).then(setDocs).catch(() => setDocs([]));
  }, [job.id]);
  const margin = useMemo(
    () => (showMargin && docs ? jobMargin({ jobId: job.id, docs, moves: stockMovesOf(shop), jobCost: jobCost(job), fallbackRevenue: jobActualRevenue(job) }) : null),
    [showMargin, docs, job, shop],
  );
  const customerName = customerOf(job, customers)?.name ?? "";

  return (
    <Card className="grid gap-3 p-4" data-testid="job-acct-panel">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display font-semibold">เอกสารขาย-ภาษี และลายเซ็น</h2>
        {canIssue ? (
          <div className="ml-auto flex flex-wrap gap-2">
            <Button asChild size="sm" variant="secondary"><Link to="/billing" search={{ job: job.id, type: "quotation" }} data-testid="job-new-quote">ออกใบเสนอราคา</Link></Button>
            <Button asChild size="sm" variant="secondary"><Link to="/billing" search={{ job: job.id, type: "invoice" }}>ออกใบแจ้งหนี้</Link></Button>
          </div>
        ) : null}
      </div>
      {docs === null ? <p className="text-sm text-muted">กำลังโหลด…</p> : null}
      {docs?.length ? (
        <ul className="grid gap-1 text-sm">
          {docs.map((d) => (
            <li key={d.docId} className={d.status === "cancelled" ? "text-muted line-through" : ""}>
              <Link to="/print/acct/$docId" params={{ docId: d.docId }} className="text-accent underline">{d.docNo}</Link> · {DOC_TYPE_LABEL[d.docType]} · {money(d.total)} · {PAY_STATUS_LABEL[d.payStatus] || (d.status === "cancelled" ? "ยกเลิก" : "")}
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
    </Card>
  );
}
