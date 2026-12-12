/** พิมพ์ใบสำคัญจ่าย (A4 ภาษาไทย) — รูปแบบเดียวกับเอกสารขาย ; พิมพ์ซ้ำ = สำเนา เนื้อหาเดิมทุกอย่าง */
import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronLeft, FileDown, PenLine, Printer } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FitSheets, printNow, thaiDateTime } from "@/components/print-sheet";
import { VoucherSignDialog } from "@/components/acct/vouchers-tab";
import { SIGN_NOTE } from "@/components/acct/signature-pad";
import { acctVoucherFn } from "@/lib/acct/acct.functions";
import { errText, money } from "@/lib/acct/client";
import { branchLabel, VOUCHER_METHOD_LABEL, VOUCHER_ROLE_LABEL, type VoucherDetail, type VoucherRole } from "@/lib/acct/types";
import { bahtText } from "@/lib/print-docs";
import { useGarage } from "@/lib/store";

export const Route = createFileRoute("/print/voucher/$voucherId")({ component: VoucherPrintPage });

const ROLES: VoucherRole[] = ["payer", "payee", "approver"];

function VoucherPrintPage() {
  const { voucherId } = Route.useParams();
  const access = useGarage((s) => s.access);
  const [v, setV] = useState<VoucherDetail | null>(null);
  const [error, setError] = useState("");
  const [copy, setCopy] = useState(false);
  const [signRole, setSignRole] = useState<VoucherRole | null>(null);
  const load = useCallback(() => {
    acctVoucherFn({ data: { voucherId } }).then(setV).catch((e) => setError(errText(e)));
  }, [voucherId]);
  useEffect(load, [load]);

  if (!access.acctRead) return <Card className="p-6">ไม่มีสิทธิ์ดูเอกสารบัญชี</Card>;
  if (error) return <Card className="p-6 text-danger">{error}</Card>;
  if (!v) return <Card className="p-6 text-muted">กำลังโหลด…</Card>;
  const fileTitle = `${v.docNo} ใบสำคัญจ่าย`;
  const voided = v.status === "cancelled";

  return (
    <div className="print-docs-root grid gap-4">
      <div className="no-print grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="ghost" size="icon-sm" aria-label="กลับ">
            <Link to="/billing" search={{ tab: "voucher" }}><ChevronLeft className="size-5" /></Link>
          </Button>
          <h1 className="font-display text-2xl font-semibold">ใบสำคัญจ่าย {v.docNo}</h1>
          <div className="ml-auto flex flex-wrap gap-2">
            <Button type="button" variant="ghost" onClick={() => setCopy((x) => !x)} data-testid="vch-copy-toggle">{copy ? "พิมพ์เป็นต้นฉบับ" : "พิมพ์เป็นสำเนา"}</Button>
            <Button type="button" variant="secondary" onClick={() => printNow(fileTitle)} data-testid="print-btn"><Printer className="size-4" /> พิมพ์</Button>
            <Button type="button" onClick={() => printNow(fileTitle)}><FileDown className="size-4" /> บันทึก PDF</Button>
          </div>
        </div>
        {access.acctIssue && !voided ? (
          <div className="flex flex-wrap items-center gap-2" data-testid="vch-sign-buttons">
            <span className="text-sm text-muted">เซ็นบนจอ:</span>
            {ROLES.map((r) => (
              <Button key={r} type="button" size="sm" variant="secondary" onClick={() => setSignRole(r)} data-testid={`vch-sign-${r}`}>
                <PenLine className="size-4" /> {VOUCHER_ROLE_LABEL[r]}{v.signedRoles.includes(r) ? " ✓" : ""}
              </Button>
            ))}
          </div>
        ) : null}
        <p className="text-sm text-muted">ใบสำคัญจ่ายที่ออกแล้วแก้ไขไม่ได้ ถ้าผิดให้ยกเลิก (พร้อมเหตุผล) แล้วออกใหม่ · พิมพ์ซ้ำ = สำเนา (เลขที่ วันที่ รายการ ยอด ตรงกับต้นฉบับ)</p>
      </div>

      <div className="print-sheets">
        <div className="print-sheet" data-testid="voucher-sheet" style={{ position: "relative" }}>
          {voided ? (
            <div aria-hidden style={{ position: "absolute", inset: "35% 0 auto 0", textAlign: "center", fontSize: "64pt", color: "rgba(160,30,30,0.18)", transform: "rotate(-18deg)", fontWeight: 700 }}>ยกเลิก</div>
          ) : null}
          {copy ? (
            <div aria-hidden data-testid="copy-mark" style={{ position: "absolute", inset: "55% 0 auto 0", textAlign: "center", fontSize: "56pt", color: "rgba(60,60,60,0.12)", transform: "rotate(-18deg)", fontWeight: 700, pointerEvents: "none" }}>สำเนา</div>
          ) : null}
          <div className="pd-head">
            <div className="pd-shop">
              <p className="pd-shop-name">{v.payer.name}</p>
              {v.payer.address ? <p>{v.payer.address}</p> : null}
              {v.payer.phone ? <p>โทร {v.payer.phone}</p> : null}
              {v.payer.taxId ? <p>เลขประจำตัวผู้เสียภาษีอากร {v.payer.taxId} · {branchLabel(v.payer)}</p> : null}
            </div>
            <div className="pd-title">
              <p className="pd-title-main" data-testid="doc-title">ใบสำคัญจ่าย</p>
              <p className="pd-title-sub">PAYMENT VOUCHER · {copy ? "สำเนา" : "ต้นฉบับ"}</p>
              <div className="pd-title-meta">
                <p>เลขที่ <b data-testid="doc-no">{v.docNo}</b></p>
                <p>วันที่ {thaiDateTime(v.issueDate)}</p>
              </div>
            </div>
          </div>

          <div className="pd-box">
            <p className="pd-box-title">จ่ายให้ (ผู้รับเงิน)</p>
            <p className="pd-text"><b data-testid="voucher-payee">{v.payee.name}</b></p>
            {v.payee.address ? <p className="pd-text">{v.payee.address}</p> : null}
            {v.payee.taxId ? <p className="pd-text">เลขประจำตัวผู้เสียภาษีอากร {v.payee.taxId}</p> : null}
          </div>

          <table className="pd-table">
            <thead>
              <tr><th style={{ width: "9mm" }}>ที่</th><th>รายการ</th><th className="pd-col-amt text-right">จำนวนเงิน (บาท)</th></tr>
            </thead>
            <tbody>
              {v.lines.map((l, i) => (
                <tr key={i} data-testid="voucher-line"><td>{i + 1}</td><td>{l.name}</td><td className="text-right">{money(l.amount)}</td></tr>
              ))}
            </tbody>
          </table>

          <div className="pd-split">
            <div className="grid gap-1">
              <p className="pd-text" data-testid="voucher-words">จำนวนเงินรวม ({bahtText(v.total)})</p>
              {v.whtAmount > 0 ? <p className="pd-text">จ่ายสุทธิ ({bahtText(v.netPaid)})</p> : null}
              <p className="pd-text">
                วิธีจ่าย: <b data-testid="voucher-method">{VOUCHER_METHOD_LABEL[v.method]}</b>{v.reference ? ` · ${v.reference}` : ""}
              </p>
              {v.purchaseInvoiceNo ? <p className="pd-text">อ้างอิงใบกำกับภาษีซื้อเลขที่ {v.purchaseInvoiceNo}{v.purchaseSupplier ? ` (${v.purchaseSupplier})` : ""}</p> : null}
              {v.note ? <p className="pd-text">หมายเหตุ: {v.note}</p> : null}
              {voided ? <p className="pd-text" style={{ color: "#a01e1e" }}>ยกเลิกเมื่อ {thaiDateTime(v.voidedAt ?? "")} โดย {v.voidedByEmail} — {v.voidReason}</p> : null}
            </div>
            <table className="pd-table">
              <tbody>
                <tr><td><b>ยอดรวม</b></td><td className="text-right"><b data-testid="voucher-total">{money(v.total)}</b></td></tr>
                {v.vat > 0 ? <tr><td>ในนี้เป็นภาษีมูลค่าเพิ่ม</td><td className="text-right">{money(v.vat)}</td></tr> : null}
                {v.whtAmount > 0 ? (
                  <tr data-testid="voucher-wht"><td>หัก ณ ที่จ่าย {v.whtRate}% (ฐาน {money(v.whtBase)})</td><td className="text-right">-{money(v.whtAmount)}</td></tr>
                ) : null}
                <tr><td><b>จ่ายสุทธิ</b></td><td className="text-right"><b data-testid="voucher-net">{money(v.netPaid)}</b></td></tr>
              </tbody>
            </table>
          </div>

          <div className="pd-spacer" />
          <div className="pd-signs" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
            {ROLES.map((r) => {
              const s = [...v.signatures].reverse().find((x) => x.signerRole === r && x.valid);
              return (
                <div key={r} className="pd-sign" data-testid={`voucher-sign-${r}`}>
                  {s ? <img src={s.imageData} alt="" style={{ height: "14mm", margin: "0 auto", display: "block" }} data-testid="printed-sign" /> : <div className="pd-sign-line" />}
                  <p className="pd-sign-name">{s ? `( ${s.signerName} )` : "(.................................................)"}</p>
                  <p className="pd-sign-role">{VOUCHER_ROLE_LABEL[r]}</p>
                  <p className="pd-sign-date">{s ? `เซ็นเมื่อ ${new Date(s.signedAt).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })}` : "วันที่ ......../......../............"}</p>
                </div>
              );
            })}
          </div>
          {v.signatures.length ? <p style={{ fontSize: "7pt", color: "#666", margin: 0 }}>{SIGN_NOTE} · sha256 เนื้อหา {v.contentHash.slice(0, 24)}…</p> : null}
        </div>
      </div>
      <FitSheets />
      {signRole ? <VoucherSignDialog voucherId={v.voucherId} role={signRole} open onOpenChange={(o) => !o && setSignRole(null)} onSigned={load} /> : null}
    </div>
  );
}
