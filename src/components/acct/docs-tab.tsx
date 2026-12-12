import { Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, NativeSelect } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import type { AcctCtx } from "@/components/acct/ctx";
import { acctCancelFn, acctDocumentsFn } from "@/lib/acct/acct.functions";
import { errText, money, monthNow } from "@/lib/acct/client";
import { activeFinalTaxInvoice, DOC_TYPE_LABEL, DOC_TYPES, PAY_STATUS_LABEL, TAX_DOC_TYPES, type AcctDoc, type DocType } from "@/lib/acct/types";

/** เอกสารต่อไปที่ออกจากเอกสารนี้ได้ */
function nextTypes(doc: AcctDoc, vat: boolean, cnAbb: boolean, hasFinal: boolean): DocType[] {
  if (doc.status !== "issued") return [];
  const t = doc.docType;
  const out: DocType[] = [];
  if (t === "quotation") out.push("invoice", "receipt", "tax_invoice", "tax_invoice_abb");
  if (t === "invoice") out.push("receipt", "tax_invoice", "tax_invoice_abb");
  if (t === "tax_invoice") out.push("receipt", "credit_note", "debit_note");
  // ใบกำกับภาษีอย่างย่อ: มีใบลดหนี้เฉพาะเมื่อเจ้าของเปิดในการตั้งค่าภาษี (ค่าเริ่มต้น = ไม่มี)
  if (t === "tax_invoice_abb") out.push("receipt", ...(cnAbb ? (["credit_note"] as DocType[]) : []), "debit_note");
  // ใบกำกับภาษีเต็มรูปใบสุดท้าย: มีที่ใช้งานอยู่แล้ว (ใบงาน/ใบแจ้งหนี้เดียวกัน) = ไม่เสนอให้ออกใบที่สอง (เซิร์ฟเวอร์ตรวจซ้ำ)
  return out.filter((x) => (vat || !TAX_DOC_TYPES.includes(x)) && !(x === "tax_invoice" && hasFinal));
}

export function DocsTab({ ctx, onNew, onReplace }: { ctx: AcctCtx; onNew: (type?: DocType, ref?: string) => void; onReplace: (docId: string) => void }) {
  const [period, setPeriod] = useState(monthNow());
  const [type, setType] = useState<"" | DocType>("");
  const [docs, setDocs] = useState<AcctDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(() => {
    setLoading(true);
    acctDocumentsFn({ data: { period: period || undefined, docType: type || undefined } })
      .then(setDocs)
      .catch((e) => toast.error(errText(e)))
      .finally(() => setLoading(false));
  }, [period, type]);
  useEffect(load, [load]);

  async function cancel(doc: AcctDoc) {
    const reason = window.prompt(`เหตุผลที่ยกเลิก ${doc.docNo} (เลขนี้จะไม่ถูกใช้ซ้ำ)`);
    if (!reason?.trim()) return;
    try {
      await acctCancelFn({ data: { docId: doc.docId, reason: reason.trim() } });
      toast.success(`ยกเลิก ${doc.docNo} แล้ว`);
      load();
    } catch (e) {
      toast.error(errText(e));
    }
  }

  return (
    <div className="grid gap-3">
      <Card className="flex flex-wrap items-end gap-3 p-3">
        <Field label="งวด (เดือน)">
          <Input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} data-testid="docs-period" />
        </Field>
        <Field label="ประเภท">
          <NativeSelect value={type} onChange={(e) => setType(e.target.value as DocType | "")}>
            <option value="">ทั้งหมด</option>
            {DOC_TYPES.map((t) => <option key={t} value={t}>{DOC_TYPE_LABEL[t]}</option>)}
          </NativeSelect>
        </Field>
        {ctx.settings.canIssue ? <Button type="button" className="ml-auto" onClick={() => onNew()} data-testid="docs-new">ออกเอกสารใหม่</Button> : null}
      </Card>
      <Card className="overflow-x-auto p-0">
        <table className="w-full min-w-[860px] text-sm" data-testid="docs-table">
          <thead className="bg-surface-2 text-left">
            <tr>
              <th className="p-2">วันที่</th><th className="p-2">เลขที่</th><th className="p-2">ประเภท</th><th className="p-2">ลูกค้า</th>
              <th className="p-2">ใบงาน/ทะเบียน</th><th className="p-2 text-right">ยอดรวม</th><th className="p-2">สถานะ</th><th className="p-2" />
            </tr>
          </thead>
          <tbody>
            {docs.map((d) => (
              <tr key={d.docId} className="border-t border-border align-top" data-testid="doc-row" data-docno={d.docNo}>
                <td className="p-2 whitespace-nowrap">{d.issueDate}</td>
                <td className="p-2 font-mono"><Link to="/print/acct/$docId" params={{ docId: d.docId }} className="text-accent underline">{d.docNo}</Link></td>
                <td className="p-2">{DOC_TYPE_LABEL[d.docType]}{d.combinedReceipt ? "/ใบเสร็จ" : ""}{d.depositTaxInvoice ? " (ค่ามัดจำ)" : ""}</td>
                <td className="p-2">{d.buyer.name || "เงินสด"}</td>
                <td className="p-2">{[d.jobNo, d.vehicle.plate].filter(Boolean).join(" · ")}</td>
                <td className="p-2 text-right">{money(d.total)}</td>
                <td className="p-2">
                  {d.status === "cancelled" ? (
                    <span className="text-danger" data-testid="doc-cancelled">
                      ยกเลิก — {d.cancelReason}
                      {d.replacedByDocNo ? <> · <span data-testid="doc-replaced-by">ออกแทนด้วย {d.replacedByDocNo}</span></> : null}
                    </span>
                  ) : (
                    <>
                      {PAY_STATUS_LABEL[d.payStatus] || "ออกแล้ว"}
                      {d.replacesDocNo ? <span className="block text-xs text-muted" data-testid="doc-replaces">ออกแทนใบเลขที่ {d.replacesDocNo}</span> : null}
                    </>
                  )}
                </td>
                <td className="p-2">
                  <div className="flex flex-wrap justify-end gap-1">
                    {ctx.settings.canIssue
                      ? nextTypes(d, ctx.settings.vatRegistered, Boolean(ctx.settings.cnAllowAbbreviated), Boolean(activeFinalTaxInvoice(docs, d.jobRef, d.rootDocId))).map((t) => (
                          <Button key={t} type="button" size="sm" variant="ghost" onClick={() => onNew(t, d.docId)} data-testid={`next-${t}`}>
                            → {DOC_TYPE_LABEL[t]}
                          </Button>
                        ))
                      : null}
                    {ctx.settings.canIssue && d.status === "issued" && d.docType === "tax_invoice" && !d.depositTaxInvoice ? (
                      <Button type="button" size="sm" variant="ghost" onClick={() => onReplace(d.docId)} data-testid="void-reissue">ยกเลิกแล้วออกใบใหม่</Button>
                    ) : null}
                    {ctx.settings.canIssue && d.status === "issued" ? (
                      <Button type="button" size="sm" variant="ghost" className="text-danger" onClick={() => void cancel(d)}>ยกเลิก</Button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
            {!docs.length ? (
              <tr><td colSpan={8} className="p-4 text-center text-muted">{loading ? "กำลังโหลด…" : "ไม่มีเอกสารในงวดนี้"}</td></tr>
            ) : null}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
