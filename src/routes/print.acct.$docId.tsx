/** พิมพ์เอกสารขาย (A4 ภาษาไทย): ใบเสนอราคา / ใบแจ้งหนี้ / ใบกำกับภาษี (มาตรา 86/4, 86/6) / ใบเสร็จ / ใบลด-เพิ่มหนี้ (86/9, 86/10) */
import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronLeft, FileDown, PenLine, Printer } from "lucide-react";
import QRCode from "qrcode";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FitSheets, printNow, thaiDateTime } from "@/components/print-sheet";
import { SIGN_NOTE, SignDialog, SignatureList } from "@/components/acct/signature-pad";
import { acctDocumentFn } from "@/lib/acct/acct.functions";
import { errText, money } from "@/lib/acct/client";
import { promptPayPayload } from "@/lib/acct/promptpay";
import { branchLabel, docTitle, LINE_KIND_LABEL, PAY_METHOD_LABEL, PAY_STATUS_LABEL, type AcctDocDetail, type DocLine } from "@/lib/acct/types";
import { bahtText } from "@/lib/print-docs";
import { useGarage } from "@/lib/store";

export const Route = createFileRoute("/print/acct/$docId")({ component: AcctPrintPage });

const SUBTITLE: Record<string, string> = {
  quotation: "QUOTATION",
  invoice: "INVOICE / DELIVERY NOTE",
  tax_invoice_abb: "ABBREVIATED TAX INVOICE",
  tax_invoice: "TAX INVOICE",
  receipt: "RECEIPT",
  credit_note: "CREDIT NOTE",
  debit_note: "DEBIT NOTE",
};

function AcctPrintPage() {
  const { docId } = Route.useParams();
  const access = useGarage((s) => s.access);
  const [doc, setDoc] = useState<AcctDocDetail | null>(null);
  const [error, setError] = useState("");
  const [copy, setCopy] = useState(false);
  const [signOpen, setSignOpen] = useState(false);
  const [qr, setQr] = useState("");
  const load = useCallback(() => {
    acctDocumentFn({ data: { docId } }).then(setDoc).catch((e) => setError(errText(e)));
  }, [docId]);
  useEffect(load, [load]);

  const outstanding = doc?.balance?.outstanding ?? 0;
  const showQr = Boolean(doc && doc.status === "issued" && doc.promptpayId && outstanding > 0 && doc.docType !== "quotation" && doc.docType !== "credit_note");
  useEffect(() => {
    if (!showQr || !doc?.promptpayId) return setQr("");
    try {
      QRCode.toDataURL(promptPayPayload(doc.promptpayId, outstanding), { margin: 1, width: 240, errorCorrectionLevel: "M" }).then(setQr).catch(() => setQr(""));
    } catch {
      setQr("");
    }
  }, [showQr, doc?.promptpayId, outstanding]);

  if (!access.acctRead) return <Card className="p-6">ไม่มีสิทธิ์ดูเอกสารบัญชี</Card>;
  if (error) return <Card className="p-6 text-danger">{error}</Card>;
  if (!doc) return <Card className="p-6 text-muted">กำลังโหลด…</Card>;

  const title = docTitle(doc);
  const isNote = doc.docType === "credit_note" || doc.docType === "debit_note";
  const fullTax = doc.docType === "tax_invoice" || isNote;
  const groups: Array<[string, DocLine[]]> = (["labor", "part", "other"] as const)
    .map((k) => [LINE_KIND_LABEL[k], doc.lines.filter((l) => l.kind === k)] as [string, DocLine[]])
    .filter(([, rows]) => rows.length > 0);
  const parts = doc.lines.filter((l) => l.kind === "part");
  const customerSigs = doc.signatures.filter((s) => s.signerRole === "customer");
  const staffSigs = doc.signatures.filter((s) => s.signerRole === "staff");
  const fileTitle = `${doc.docNo} ${title}`;
  let no = 0;

  return (
    <div className="print-docs-root grid gap-4">
      <div className="no-print grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="ghost" size="icon-sm" aria-label="กลับ">
            <Link to="/billing"><ChevronLeft className="size-5" /></Link>
          </Button>
          <h1 className="font-display text-2xl font-semibold">{title} {doc.docNo}</h1>
          <div className="ml-auto flex flex-wrap gap-2">
            <Button type="button" variant="ghost" onClick={() => setCopy((v) => !v)}>{copy ? "พิมพ์เป็นต้นฉบับ" : "พิมพ์เป็นสำเนา"}</Button>
            {access.acctIssue && doc.status === "issued" ? (
              <Button type="button" variant="secondary" onClick={() => setSignOpen(true)} data-testid="doc-sign-btn">
                <PenLine className="size-4" /> เซ็น
              </Button>
            ) : null}
            <Button type="button" variant="secondary" onClick={() => printNow(fileTitle)} data-testid="print-btn"><Printer className="size-4" /> พิมพ์</Button>
            <Button type="button" onClick={() => printNow(fileTitle)}><FileDown className="size-4" /> บันทึก PDF</Button>
          </div>
        </div>
        <p className="text-sm text-muted">
          เอกสารที่ออกแล้วแก้ไขไม่ได้ ถ้าผิดให้ยกเลิก (พร้อมเหตุผล) หรือออกใบลดหนี้/ใบเพิ่มหนี้ · พิมพ์ซ้ำ = สำเนา (เลขที่ วันที่ รายการ ยอด ตรงกับต้นฉบับ) · สถานะชำระ: <b data-testid="pay-status">{PAY_STATUS_LABEL[doc.payStatus] || "—"}</b>
          {doc.balance ? <> · ค้างชำระ <b data-testid="outstanding">{money(outstanding)}</b> บาท</> : null}
        </p>
        {doc.signatures.length ? <SignatureList signatures={doc.signatures} /> : null}
      </div>

      <div className="print-sheets">
        <div className="print-sheet" data-testid="acct-sheet" style={{ position: "relative" }}>
          {doc.status === "cancelled" ? (
            <div aria-hidden style={{ position: "absolute", inset: "35% 0 auto 0", textAlign: "center", fontSize: "64pt", color: "rgba(160,30,30,0.18)", transform: "rotate(-18deg)", fontWeight: 700 }}>ยกเลิก</div>
          ) : null}
          {copy ? (
            <div aria-hidden data-testid="copy-mark" style={{ position: "absolute", inset: "55% 0 auto 0", textAlign: "center", fontSize: "56pt", color: "rgba(60,60,60,0.12)", transform: "rotate(-18deg)", fontWeight: 700, pointerEvents: "none" }}>สำเนา</div>
          ) : null}
          <div className="pd-head">
            <div className="pd-shop">
              <p className="pd-shop-name">{doc.seller.name}</p>
              {doc.seller.address ? <p>{doc.seller.address}</p> : null}
              {doc.seller.phone ? <p>โทร {doc.seller.phone}</p> : null}
              {doc.seller.taxId ? <p>เลขประจำตัวผู้เสียภาษีอากร {doc.seller.taxId} · {branchLabel(doc.seller)}</p> : null}
            </div>
            <div className="pd-title">
              <p className="pd-title-main" data-testid="doc-title">{title}</p>
              <p className="pd-title-sub">{SUBTITLE[doc.docType]} · {copy ? "สำเนา" : "ต้นฉบับ"}</p>
              {doc.depositTaxInvoice ? <p className="pd-title-sub" data-testid="deposit-tax-label">ค่ามัดจำ</p> : null}
              {doc.replacesDocNo ? <p className="pd-title-sub" data-testid="replaces-label">ออกแทนใบเลขที่ {doc.replacesDocNo}</p> : null}
              <div className="pd-title-meta">
                <p>เลขที่ <b data-testid="doc-no">{doc.docNo}</b></p>
                <p>วันที่ {thaiDateTime(doc.issueDate)}</p>
                {doc.dueDate ? <p>ครบกำหนด {thaiDateTime(doc.dueDate)}</p> : null}
                {doc.jobNo ? <p>ใบงาน {doc.jobNo}</p> : null}
              </div>
            </div>
          </div>

          <div className="pd-grid2">
            <div className="pd-box">
              <p className="pd-box-title">{doc.partyKind === "insurer" ? "ผู้ซื้อ / บริษัทประกัน" : "ผู้ซื้อ / ลูกค้า"}</p>
              <p className="pd-text"><b>{doc.buyer.name || (doc.docType === "tax_invoice_abb" ? "เงินสด" : "")}</b></p>
              {doc.buyer.address ? <p className="pd-text">{doc.buyer.address}</p> : null}
              {doc.buyer.taxId ? <p className="pd-text">เลขประจำตัวผู้เสียภาษีอากร {doc.buyer.taxId} · {branchLabel(doc.buyer)}</p> : null}
              {doc.buyer.phone ? <p className="pd-text">โทร {doc.buyer.phone}</p> : null}
            </div>
            <div className="pd-box">
              <p className="pd-box-title">รถ</p>
              <p className="pd-text">ทะเบียน <b data-testid="doc-plate">{doc.vehicle.plate || "—"}</b> {doc.vehicle.province || ""}</p>
              <p className="pd-text">{[doc.vehicle.brand, doc.vehicle.model].filter(Boolean).join(" ") || "—"}</p>
              <p className="pd-text">เลขตัวถัง {doc.vehicle.vin || "—"}</p>
              <p className="pd-text">เลขไมล์ {doc.vehicle.mileage || "—"}</p>
            </div>
          </div>

          {isNote ? (
            <div className="pd-box">
              <p className="pd-box-title">อ้างอิงใบกำกับภาษีเดิม</p>
              <p className="pd-text">เลขที่ {doc.refDoc.docNo} ลงวันที่ {thaiDateTime(doc.refDoc.issueDate ?? "")} · มูลค่าเดิม {money(doc.refDoc.base)} บาท</p>
              <p className="pd-text">มูลค่าที่ถูกต้อง {money((doc.refDoc.base ?? 0) + (doc.docType === "credit_note" ? -doc.base : doc.base))} บาท · ผลต่าง {money(doc.base)} บาท</p>
              <p className="pd-text">เหตุผล: {doc.reason}</p>
            </div>
          ) : doc.refDoc.docNo ? (
            <p className="pd-text">อ้างอิง {doc.refDoc.docNo}</p>
          ) : null}

          <table className="pd-table">
            <thead>
              <tr>
                <th style={{ width: "9mm" }}>ที่</th>
                <th>รายการ</th>
                <th className="pd-col-qty text-right">จำนวน</th>
                <th style={{ width: "14mm" }}>หน่วย</th>
                <th className="pd-col-amt text-right">ราคา/หน่วย</th>
                <th className="pd-col-amt text-right">จำนวนเงิน</th>
              </tr>
            </thead>
            <tbody>
              {groups.map(([label, rows]) => [
                <tr key={`g-${label}`} className="pd-group"><td colSpan={6}>{label}</td></tr>,
                ...rows.map((l, i) => {
                  no += 1;
                  return (
                    <tr key={`${label}-${i}`}>
                      <td>{no}</td>
                      <td>{l.name}</td>
                      <td className="text-right">{l.qty}</td>
                      <td>{l.unit}</td>
                      <td className="text-right">{money(l.unitPrice)}</td>
                      <td className="text-right">{money(l.amount)}</td>
                    </tr>
                  );
                }),
              ])}
            </tbody>
          </table>

          <div className="pd-split">
            <div className="grid gap-1">
              <p className="pd-text">({bahtText(doc.total)})</p>
              {doc.vatRegistered && doc.pricesIncludeVat ? <p className="pd-text">ราคาสินค้า/บริการรวมภาษีมูลค่าเพิ่มแล้ว</p> : null}
              {!doc.vatRegistered ? <p className="pd-text">ผู้ขายไม่ได้จดทะเบียนภาษีมูลค่าเพิ่ม</p> : null}
              {doc.note ? <p className="pd-text">หมายเหตุ: {doc.note}</p> : null}
              {doc.status === "cancelled" ? <p className="pd-text" style={{ color: "#a01e1e" }}>ยกเลิกเมื่อ {thaiDateTime(doc.cancelledAt ?? "")} โดย {doc.cancelledByEmail} — {doc.cancelReason}{doc.replacedByDocNo ? ` · ออกแทนด้วยใบเลขที่ ${doc.replacedByDocNo}` : ""}</p> : null}
            </div>
            <table className="pd-table">
              <tbody>
                <tr><td>รวมค่าแรง</td><td className="text-right">{money(doc.sumLabor)}</td></tr>
                <tr><td>รวมค่าอะไหล่</td><td className="text-right">{money(doc.sumParts)}</td></tr>
                {doc.sumOther ? <tr><td>อื่น ๆ</td><td className="text-right">{money(doc.sumOther)}</td></tr> : null}
                {doc.discount ? <tr><td>ส่วนลด</td><td className="text-right">-{money(doc.discount)}</td></tr> : null}
                {doc.vatRegistered ? (
                  <>
                    <tr><td>มูลค่า{isNote ? "ที่ลด/เพิ่ม" : "สินค้า/บริการ"} (ก่อนภาษี)</td><td className="text-right" data-testid="doc-base">{money(doc.base)}</td></tr>
                    <tr><td>ภาษีมูลค่าเพิ่ม {doc.vatRate}%</td><td className="text-right" data-testid="doc-vat">{money(doc.vat)}</td></tr>
                  </>
                ) : null}
                <tr><td><b>รวมทั้งสิ้น</b></td><td className="text-right"><b data-testid="doc-total">{money(doc.total)}</b></td></tr>
                {(doc.depositOffsets ?? []).map((o) => (
                  <tr key={o.docId} data-testid="deposit-offset"><td>หัก มัดจำที่ออกใบกำกับภาษี {o.docNo} แล้ว (ฐาน {money(o.base)} + VAT {money(o.vat)})</td><td className="text-right">-{money(o.total)}</td></tr>
                ))}
                {(doc.depositOffsets ?? []).length ? (
                  <tr><td><b>คงเหลือส่วนที่ยังไม่ได้ออกใบกำกับภาษี</b></td><td className="text-right"><b>{money(doc.total - (doc.depositOffsets ?? []).reduce((x, o) => x + o.total, 0))}</b></td></tr>
                ) : null}
              </tbody>
            </table>
          </div>

          {(doc.docType === "receipt" || doc.combinedReceipt) && !(doc.status === "cancelled" && doc.replacedByDocNo) ? (
            <div className="pd-box" data-testid="payment-block">
              <p className="pd-box-title">การชำระเงิน</p>
              {doc.payments.filter((p) => !p.voidedAt).length === 0 ? <p className="pd-text">—</p> : null}
              {doc.payments.filter((p) => !p.voidedAt).map((p) => (
                <p key={p.paymentId} className="pd-text">
                  {thaiDateTime(p.paidOn)} · {PAY_METHOD_LABEL[p.method]} {money(p.amount)} บาท
                  {p.whtAmount ? ` · หัก ณ ที่จ่าย ${p.whtRate}% ${money(p.whtAmount)} บาท (ฐาน ${money(p.whtBase)}${p.whtCertNo ? ` · 50 ทวิ ${p.whtCertNo}` : ""})` : ""}
                  {p.reference ? ` · ${p.reference}` : ""}
                </p>
              ))}
            </div>
          ) : null}

          {doc.docType === "receipt" && doc.jobRef ? (
            <div className="pd-box" data-testid="ocpb-box">
              <p className="pd-box-title">อะไหล่ที่เปลี่ยน และการรับประกัน</p>
              <p className="pd-text">{parts.length ? parts.map((l) => `${l.name} × ${l.qty}${l.unit ? ` ${l.unit}` : ""}`).join(", ") : "ไม่มีการเปลี่ยนอะไหล่"}</p>
              <p className="pd-text">การรับประกัน: {doc.warranty || "—"}</p>
            </div>
          ) : doc.warranty ? (
            <p className="pd-text">การรับประกัน: {doc.warranty}</p>
          ) : null}

          {showQr && qr ? (
            <div className="pd-box" style={{ display: "flex", gap: "4mm", alignItems: "center" }} data-testid="promptpay-box">
              <img src={qr} alt="QR พร้อมเพย์" style={{ width: "30mm", height: "30mm" }} data-testid="promptpay-qr" />
              <div>
                <p className="pd-text"><b>ชำระด้วยพร้อมเพย์</b> ยอด {money(outstanding)} บาท</p>
                <p className="pd-text">พร้อมเพย์ {doc.promptpayId}</p>
                <p className="pd-text">โอนแล้วแจ้งพนักงาน — พนักงานยืนยันยอดก่อนออกใบเสร็จ</p>
              </div>
            </div>
          ) : null}

          <div className="pd-spacer" />
          <div className="pd-signs pd-signs-2">
            <SignSlot role={doc.docType === "quotation" ? "ผู้อนุมัติ / ลูกค้า" : "ผู้รับสินค้า/บริการ"} sigs={customerSigs} />
            <SignSlot role={fullTax || doc.docType === "receipt" ? "ผู้รับเงิน / ผู้มีอำนาจลงนาม" : "ผู้ออกเอกสาร"} sigs={staffSigs} />
          </div>
          {doc.signatures.length ? <p style={{ fontSize: "7pt", color: "#666", margin: 0 }}>{SIGN_NOTE} · sha256 เนื้อหา {doc.contentHash.slice(0, 24)}…</p> : null}
        </div>
      </div>
      <FitSheets />
      <SignDialog target={{ kind: "document", id: doc.docId }} open={signOpen} onOpenChange={setSignOpen} defaultName={doc.buyer.name} onSigned={load} />
    </div>
  );
}

function SignSlot({ role, sigs }: { role: string; sigs: AcctDocDetail["signatures"] }) {
  const s = [...sigs].reverse().find((x) => x.valid);
  return (
    <div className="pd-sign">
      {s ? <img src={s.imageData} alt="" style={{ height: "14mm", margin: "0 auto", display: "block" }} data-testid="printed-sign" /> : <div className="pd-sign-line" />}
      <p className="pd-sign-name">{s ? `( ${s.signerName} )` : "(.................................................)"}</p>
      <p className="pd-sign-role">{role}</p>
      <p className="pd-sign-date">{s ? `เซ็นเมื่อ ${new Date(s.signedAt).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })}` : "วันที่ ......../......../............"}</p>
    </div>
  );
}
