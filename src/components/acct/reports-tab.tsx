import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { FileSpreadsheet, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { AcctCtx } from "@/components/acct/ctx";
import { acctDocumentsFn, acctPaymentsFn, acctPurchasesFn } from "@/lib/acct/acct.functions";
import { download, errText, money, monthNow } from "@/lib/acct/client";
import { paymentsGeneric, purchasesGeneric, salesFlowAccount, salesGeneric, salesPeak, toCsv, type Table } from "@/lib/acct/export";
import { goodsReport, purchaseVatReport, salesVatReport } from "@/lib/acct/reports";
import type { AcctDoc, AcctPayment, Purchase } from "@/lib/acct/types";
import { round2 } from "@/lib/acct/vat";
import { buildXlsx, type Sheet } from "@/lib/acct/xlsx";
import { stockItemsOf, stockMovesOf } from "@/lib/stock";
import { useGarage } from "@/lib/store";

const CSV = "text/csv;charset=utf-8";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function ReportsTab({ ctx }: { ctx: AcctCtx }) {
  const access = useGarage((s) => s.access);
  const shop = useGarage((s) => s.shop);
  const [period, setPeriod] = useState(monthNow());
  const [docs, setDocs] = useState<AcctDoc[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [payments, setPayments] = useState<AcctPayment[]>([]);
  useEffect(() => {
    acctDocumentsFn({ data: { period, limit: 5000 } }).then(setDocs).catch((e) => toast.error(errText(e)));
    acctPurchasesFn({ data: { period } }).then(setPurchases).catch(() => setPurchases([]));
    acctPaymentsFn({ data: { period } }).then(setPayments).catch(() => setPayments([]));
  }, [period]);

  const sales = useMemo(() => salesVatReport(docs, period), [docs, period]);
  const input = useMemo(() => purchaseVatReport(purchases, period), [purchases, period]);
  const goods = useMemo(() => (access.stockRead ? goodsReport(stockItemsOf(shop), stockMovesOf(shop), period) : null), [access.stockRead, shop, period]);
  const seller = ctx.settings;
  const head = (title: string): Array<Array<string | number>> => [
    [title],
    [`ชื่อผู้ประกอบการ ${seller.legalName || seller.garageName}`, `เลขประจำตัวผู้เสียภาษี ${seller.taxId}`, seller.branchKind === "branch" ? `สาขาที่ ${seller.branchNo.padStart(5, "0")}` : "สำนักงานใหญ่"],
    [`เดือนภาษี ${period}`],
  ];

  const salesTable: Table = {
    headers: ["ลำดับ", "วันที่", "เลขที่", "ประเภท", "ชื่อผู้ซื้อ", "เลขประจำตัวผู้เสียภาษีผู้ซื้อ", "สถานประกอบการ", "มูลค่าสินค้า/บริการ", "ภาษีมูลค่าเพิ่ม", "รวม", "หมายเหตุ"],
    rows: [...sales.rows.map((r) => [r.no, r.date, r.docNo, r.docType, r.buyer, r.taxId, r.branch, r.base, r.vat, r.total, r.note]), ["", "", "", "", "รวม", "", "", sales.base, sales.vat, sales.total, ""]],
  };
  const inputTable: Table = {
    headers: ["ลำดับ", "วันที่", "เลขที่ใบกำกับ", "ชื่อผู้ขาย", "เลขประจำตัวผู้เสียภาษีผู้ขาย", "สถานประกอบการ", "มูลค่าสินค้า/บริการ", "ภาษีมูลค่าเพิ่ม", "รวม", "หมายเหตุ"],
    rows: [...input.rows.map((r) => [r.no, r.date, r.invoiceNo, r.supplier, r.taxId, r.branch, r.base, r.vat, r.total, r.note]),
      ...(input.lateCount ? [["", "", "", "", "", "", "", "", "", `⚠ ภาษีซื้อเกิน 6 เดือน ${input.lateCount} รายการ`]] : []), ["", "", "", "รวม", "", "", input.base, input.vat, input.total, ""]],
  };
  const goodsTable: Table | null = goods
    ? {
        headers: ["รหัส", "ชื่อสินค้า", "หน่วย", "ยกมา (จำนวน)", "ยกมา (มูลค่า)", "รับ (จำนวน)", "รับ (มูลค่า)", "จ่าย (จำนวน)", "จ่าย (มูลค่า)", "คงเหลือ (จำนวน)", "คงเหลือ (มูลค่า)", "หมายเหตุ"],
        rows: [
          ...goods.rows.map((r) => [r.sku, r.name, r.unit, r.openQty, r.openValue, r.inQty, r.inValue, r.outQty, r.outValue, r.closeQty, r.closeValue, r.adjusted ? "มีการปรับยอด" : ""]),
          ["", "รวม", "", "", "", "", goods.inValue, "", goods.outValue, "", goods.closeValue, ""],
        ],
      }
    : null;
  const sheet = (name: string, title: string, t: Table): Sheet => ({ name, rows: [...head(title), [], t.headers, ...t.rows] });
  const net = round2(sales.vat - input.vat);

  function xlsxAll() {
    const sheets = [sheet("ภาษีขาย", "รายงานภาษีขาย", salesTable), sheet("ภาษีซื้อ", "รายงานภาษีซื้อ", inputTable)];
    if (goodsTable) sheets.push(sheet("สินค้า", "รายงานสินค้าและวัตถุดิบ (ต้นทุนถัวเฉลี่ย)", goodsTable));
    download(`รายงานภาษี-${period}.xlsx`, buildXlsx(sheets), XLSX);
  }
  const csv = (name: string, t: Table) => download(`${name}-${period}.csv`, toCsv(t), CSV);

  return (
    <div className="grid gap-3">
      <Card className="flex flex-wrap items-end gap-3 p-3">
        <label className="grid gap-1 text-sm">เดือนภาษี<Input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} data-testid="report-period" /></label>
        <Button type="button" onClick={xlsxAll} data-testid="report-xlsx"><FileSpreadsheet className="size-4" /> Excel ทุกรายงาน (.xlsx)</Button>
        <Button type="button" variant="secondary" onClick={() => csv("ภาษีขาย", salesTable)} data-testid="report-csv-sales"><FileText className="size-4" /> CSV ภาษีขาย</Button>
        <Button type="button" variant="secondary" onClick={() => csv("ภาษีซื้อ", inputTable)}><FileText className="size-4" /> CSV ภาษีซื้อ</Button>
        {goodsTable ? <Button type="button" variant="secondary" onClick={() => csv("สินค้า", goodsTable)}><FileText className="size-4" /> CSV สินค้า</Button> : null}
      </Card>

      <Card className="grid gap-1 p-4 text-sm" data-testid="vat-summary">
        <b>สรุป ภ.พ.30 (ประมาณการ)</b>
        <span>ภาษีขาย {money(sales.vat)} (มูลค่า {money(sales.base)}) · ภาษีซื้อ {money(input.vat)} (มูลค่า {money(input.base)})</span>
        <span>{net >= 0 ? `ภาษีที่ต้องชำระ ${money(net)}` : `ภาษีชำระเกิน ${money(-net)}`} บาท — ให้ผู้ทำบัญชีตรวจก่อนยื่น</span>
        {input.lateCount ? <span className="text-danger" data-testid="vat-late-warning">⚠ มีภาษีซื้อ {input.lateCount} รายการที่งวดขอใช้เกิน 6 เดือนนับจากเดือนของใบกำกับภาษี (ดูเครื่องหมายในรายงานภาษีซื้อ)</span> : null}
      </Card>

      <ReportTable title={`รายงานภาษีขาย ${period}`} t={salesTable} testId="report-sales" />
      <ReportTable title={`รายงานภาษีซื้อ ${period}`} t={inputTable} testId="report-input" />
      {goodsTable ? (
        <ReportTable title={`รายงานสินค้าและวัตถุดิบ ${period} (แนวมาตรา 87 · ต้นทุนถัวเฉลี่ยถ่วงน้ำหนัก)`} t={goodsTable} testId="report-goods" />
      ) : (
        <Card className="p-4 text-sm text-muted">รายงานสินค้า: บทบาทนี้ไม่มีสิทธิ์ดูต้นทุนสต็อก</Card>
      )}

      <Card className="grid gap-3 p-4" data-testid="export-box">
        <h2 className="font-semibold">ส่งออก CSV สำหรับโปรแกรมบัญชี ({period})</h2>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => csv("เอกสารขาย", salesGeneric(docs))} data-testid="export-sales">เอกสารขาย (ทุกคอลัมน์)</Button>
          <Button type="button" variant="secondary" onClick={() => csv("เอกสารขาย-FlowAccount", salesFlowAccount(docs))} data-testid="export-flow">FlowAccount</Button>
          <Button type="button" variant="secondary" onClick={() => csv("เอกสารขาย-PEAK", salesPeak(docs))} data-testid="export-peak">PEAK</Button>
          <Button type="button" variant="secondary" onClick={() => csv("รับชำระ", paymentsGeneric(payments))} data-testid="export-payments">รับชำระ</Button>
          <Button type="button" variant="secondary" onClick={() => csv("ภาษีซื้อ", purchasesGeneric(purchases))} data-testid="export-purchases">ภาษีซื้อ</Button>
        </div>
        <ul className="list-disc pl-5 text-xs text-muted">
          <li>ไฟล์ CSV เป็น UTF-8 (มี BOM) เปิดใน Excel ภาษาไทยได้ · 1 แถว = 1 รายการในเอกสาร</li>
          <li>FlowAccount: ใช้ชื่อคอลัมน์ตามคู่มือ "นำเข้าเอกสารด้วยเทมเพลตที่กำหนดเอง" ของ FlowAccount (จับคู่คอลัมน์ตอนนำเข้า) · ส่งออกเฉพาะเอกสารขายที่ไม่ยกเลิก (ไม่รวมใบเสนอราคา/ใบลด-เพิ่มหนี้)</li>
          <li>PEAK: แบบฟอร์มนำเข้าจริงดาวน์โหลดได้หลังล็อกอิน PEAK เท่านั้น ไฟล์นี้เรียงช่องตามคู่มือสาธารณะของ PEAK — ตรวจลำดับคอลัมน์กับแบบฟอร์มที่ดาวน์โหลดจากในโปรแกรมก่อนนำเข้า</li>
        </ul>
      </Card>
    </div>
  );
}

function ReportTable({ title, t, testId }: { title: string; t: Table; testId: string }) {
  return (
    <Card className="grid gap-2 overflow-x-auto p-4" data-testid={testId}>
      <h2 className="font-semibold">{title}</h2>
      <table className="w-full min-w-[820px] text-xs">
        <thead className="text-left text-muted"><tr>{t.headers.map((h) => <th key={h} className="p-1">{h}</th>)}</tr></thead>
        <tbody>
          {t.rows.map((r, i) => (
            <tr key={i} className={i === t.rows.length - 1 ? "border-t border-border font-semibold" : "border-t border-border"}>
              {r.map((c, j) => <td key={j} className={typeof c === "number" ? "p-1 text-right" : "p-1"}>{typeof c === "number" && j > 2 ? money(c) : c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
