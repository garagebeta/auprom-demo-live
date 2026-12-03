/** ใบเสนอราคา: ค่าแรงซ้าย อะไหล่ขวา แก้รายการ ราคา และช่องหัวกระดาษได้ */
import { getRouteApi, Link } from "@tanstack/react-router";
import { Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { MoneyInput } from "@/components/money-input";
import { FitSheets, PrintToolbar, ShopHead, SignGrid, thaiDateTime } from "@/components/print-sheet";
import { PdfShareButton } from "@/components/share-doc";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { pdfFileName, sheetsToPdf } from "@/lib/doc-pdf";
import { bahtText, defaultQuote, money2, quoteLineTotal } from "@/lib/print-docs";
import { customerOf, useGarage } from "@/lib/store";
import type { JobQuote, QuoteLine } from "@/lib/types";
import { createId } from "@/lib/utils";

const route = getRouteApi("/print/invoice/$jobId");

export function blankQuoteLine(): QuoteLine {
  return { id: createId(), name: "", qty: 1, unit: "รายการ", price: 0 };
}

function sumLines(lines: QuoteLine[]): number {
  return lines.reduce((sum, line) => sum + quoteLineTotal(line), 0);
}

export function QuotePrintPage() {
  const { jobId } = route.useParams();
  const { share: wantShare, q } = route.useSearch();
  const sheetsRef = useRef<HTMLDivElement>(null);
  const job = useGarage((s) => s.jobs.find((row) => row.id === jobId));
  const customers = useGarage((s) => s.customers);
  const shop = useGarage((s) => s.shop);
  const hydrated = useGarage((s) => s.hydrated);
  const updateJob = useGarage((s) => s.updateJob);
  const customer = job ? customerOf(job, customers) : undefined;
  const [quote, setQuote] = useState<JobQuote | null>(null);
  const [docOwner, setDocOwner] = useState("");
  const [dirty, setDirty] = useState(false);
  const docTitle = quote && job ? `ใบเสนอราคา ${quote.docNo} ${quote.plate || job.plate}` : "";
  const makePdf = useCallback(() => sheetsToPdf([...(sheetsRef.current?.querySelectorAll<HTMLElement>(".print-sheet") ?? [])], docTitle), [docTitle]);

  useEffect(() => {
    if (!job || dirty) return;
    const saved = q ? job.quotes?.[q] : job.quote;
    const base = defaultQuote(job, customer);
    setQuote(saved ?? (q ? { ...base, docNo: `${base.docNo}-${q.slice(0, 4)}`, labor: [], parts: [], note: "" } : base));
  }, [job, customer, dirty, q]);

  if (!job || !quote) {
    return (
      <div className="grid gap-3">
        <h1 className="font-display text-2xl font-semibold">{hydrated ? "ไม่พบใบงาน" : "กำลังโหลดใบงาน…"}</h1>
        <Button asChild variant="secondary"><Link to="/board">กลับกระดานงาน</Link></Button>
      </div>
    );
  }

  const current = job;
  const form = quote;
  const laborTotal = sumLines(form.labor);
  const partsTotal = sumLines(form.parts);
  const net = laborTotal + partsTotal;

  function edit(patch: Partial<JobQuote>) {
    setDirty(true);
    setQuote((prev) => (prev ? { ...prev, ...patch } : prev));
  }
  function setSide(side: "labor" | "parts", lines: QuoteLine[]) {
    edit({ [side]: lines });
  }
  function patchLine(side: "labor" | "parts", id: string, patch: Partial<QuoteLine>) {
    setSide(side, form[side].map((line) => (line.id === id ? { ...line, ...patch } : line)));
  }
  function save(quiet = false) {
    if (q) updateJob(current.id, { quotes: { ...(current.quotes ?? {}), [q]: form } });
    else updateJob(current.id, { quote: form });
    setDirty(false);
    if (!quiet) toast.success("บันทึกใบเสนอราคาแล้ว");
  }

  return (
    <div className="print-docs-root grid gap-4">
      <FitSheets />
      <PrintToolbar jobId={current.id} title="ใบเสนอราคา" fileTitle={docTitle} onBeforePrint={() => save(true)}
        actions={<PdfShareButton onBefore={() => save(true)} makePdf={makePdf} fileName={pdfFileName(docTitle)} title={docTitle} autoPrepare={wantShare === 1}
          docKey={JSON.stringify(quote)}
          getText={() => ({
            title: docTitle,
            text: [`ใบเสนอราคา ${quote.docNo}`, shop.name, `ทะเบียน ${quote.plate}`, `ค่าแรง ${money2(laborTotal)} บาท`, `อะไหล่ ${money2(partsTotal)} บาท`, `ยอดสุทธิ ${money2(net)} บาท`].join("\n"),
            url: `${window.location.origin}/print/invoice/${current.id}?doc=quote`,
          })} />}>
        <Card className="grid gap-3 p-4" data-testid="quote-form">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="เลขที่"><Input value={quote.docNo} onChange={(e) => edit({ docNo: e.target.value })} /></Field>
            <Field label="วันที่"><Input type="date" value={quote.issuedAt} onChange={(e) => edit({ issuedAt: e.target.value })} /></Field>
            <Field label="ยืนราคาถึง"><Input type="date" value={quote.validUntil} onChange={(e) => edit({ validUntil: e.target.value })} /></Field>
            <Field label="ลูกค้า"><Input value={quote.customerName} onChange={(e) => edit({ customerName: e.target.value })} /></Field>
            <Field label="โทร"><Input value={quote.phone} onChange={(e) => edit({ phone: e.target.value })} /></Field>
            <Field label="ทะเบียน"><Input value={quote.plate} onChange={(e) => edit({ plate: e.target.value })} /></Field>
            <Field label="ที่อยู่" className="sm:col-span-2"><Input value={quote.address} onChange={(e) => edit({ address: e.target.value })} /></Field>
            <Field label="รถ"><Input value={quote.vehicle} onChange={(e) => edit({ vehicle: e.target.value })} /></Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <QuoteEditor title="ค่าแรง" lines={quote.labor} onChange={(lines) => setSide("labor", lines)} onPatch={(id, patch) => patchLine("labor", id, patch)} />
            <QuoteEditor title="อะไหล่" lines={quote.parts} onChange={(lines) => setSide("parts", lines)} onPatch={(id, patch) => patchLine("parts", id, patch)} />
          </div>
          <Field label="หมายเหตุ"><Textarea rows={2} value={quote.note} onChange={(e) => edit({ note: e.target.value })} placeholder="เช่น ราคายังไม่รวม VAT / ยืนราคา 15 วัน" /></Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" onClick={() => save()}>บันทึกใบเสนอราคา</Button>
            <Button type="button" variant="outline" onClick={() => { setDirty(true); setQuote(defaultQuote(current, customer)); }}>ดึงรายการจากใบงานใหม่</Button>
            <p className="text-sm text-muted">ค่าแรง {money2(laborTotal)} · อะไหล่ {money2(partsTotal)} · รวม {money2(net)} บาท</p>
          </div>
        </Card>
      </PrintToolbar>

      <div className="print-sheets" ref={sheetsRef}>
        <section className="print-sheet pd-fill" data-testid="quote-page">
          <ShopHead shop={shop} title="ใบเสนอราคา" subtitle="QUOTATION" right={<>
            <p>เลขที่ <b>{quote.docNo}</b></p>
            <p>วันที่ <b>{thaiDateTime(quote.issuedAt)}</b></p>
            <p>ยืนราคาถึง <b>{thaiDateTime(quote.validUntil)}</b></p>
          </>} />
          <div className="pd-grid2">
            <div className="pd-box">
              <p className="pd-box-title">ลูกค้า</p>
              <p className="pd-text"><b>{quote.customerName || "—"}</b></p>
              <p className="pd-text">{quote.address || "—"}</p>
              <p className="pd-text">{quote.phone ? `โทร ${quote.phone}` : "—"}</p>
            </div>
            <div className="pd-box">
              <p className="pd-box-title">รถ / ใบงาน</p>
              <p className="pd-text">ทะเบียน <b>{quote.plate || current.plate}</b></p>
              <p className="pd-text">{quote.vehicle || "—"}</p>
              <p className="pd-text">ใบงาน {current.jobNumber}</p>
            </div>
          </div>
          <div className="pd-split" data-testid="quote-split">
            <QuoteTable title="ค่าแรง" lines={quote.labor} />
            <QuoteTable title="อะไหล่" lines={quote.parts} />
          </div>
          <div className="pd-sum">
            <div className="pd-sum-left">
              <p className="pd-bahttext">({bahtText(net)})</p>
              <div className="pd-box"><p className="pd-box-title">หมายเหตุ</p><p className="pd-text">{quote.note || "—"}</p></div>
            </div>
            <table className="pd-totals">
              <tbody>
                <tr><td>รวมค่าแรง</td><td className="text-right">{money2(laborTotal)}</td></tr>
                <tr><td>รวมอะไหล่</td><td className="text-right">{money2(partsTotal)}</td></tr>
                <tr className="pd-net"><td>ยอดสุทธิ</td><td className="text-right">{money2(net)}</td></tr>
              </tbody>
            </table>
          </div>
          <div className="pd-spacer" />
          <SignGrid date={thaiDateTime(quote.issuedAt)} owner={docOwner} onOwner={setDocOwner} customer={quote.customerName} />
          <p className="pd-foot">{quote.docNo} · {current.jobNumber} · {quote.plate || current.plate}</p>
        </section>
      </div>
    </div>
  );
}

export function QuoteEditor({ title, lines, onChange, onPatch }: { title: string; lines: QuoteLine[]; onChange: (lines: QuoteLine[]) => void; onPatch: (id: string, patch: Partial<QuoteLine>) => void }) {
  return (
    <div className="grid gap-2 rounded-xl bg-surface-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium">{title}</p>
        <Button type="button" size="sm" variant="outline" onClick={() => onChange([...lines, blankQuoteLine()])}><Plus className="size-4" />เพิ่ม</Button>
      </div>
      {lines.length === 0 ? <p className="text-sm text-muted">ยังไม่มีรายการ</p> : lines.map((line) => (
        <div key={line.id} className="quote-line">
          <Input className="quote-name" value={line.name} aria-label={`${title} รายการ`} placeholder="รายการ" onChange={(e) => onPatch(line.id, { name: e.target.value })} />
          <Input className="quote-qty" value={String(line.qty || "")} inputMode="decimal" aria-label="จำนวน" placeholder="จำนวน" onChange={(e) => onPatch(line.id, { qty: Number(e.target.value.replace(/[^\d.]/g, "")) || 0 })} />
          <Input className="quote-unit" value={line.unit} aria-label="หน่วย" placeholder="หน่วย" onChange={(e) => onPatch(line.id, { unit: e.target.value })} />
          <MoneyInput className="quote-price" value={line.price} aria-label="ราคา" onChange={(price) => onPatch(line.id, { price })} />
          <Button type="button" className="quote-del" size="icon-sm" variant="ghost" aria-label="ลบรายการ" onClick={() => onChange(lines.filter((row) => row.id !== line.id))}><Trash2 className="size-4" /></Button>
        </div>
      ))}
      <p className="text-right text-sm font-medium tabular">รวม {money2(sumLines(lines))}</p>
    </div>
  );
}

function QuoteTable({ title, lines }: { title: string; lines: QuoteLine[] }) {
  const total = sumLines(lines);
  return (
    <table className="pd-table">
      <colgroup>
        <col />
        <col className="pd-col-qty" />
        <col className="pd-col-amt" />
      </colgroup>
      <thead>
        <tr><th colSpan={3}>{title}</th></tr>
        <tr><th>รายการ</th><th className="text-right">จำนวน</th><th className="text-right">จำนวนเงิน</th></tr>
      </thead>
      <tbody>
        {lines.length === 0 ? <tr><td colSpan={3}>—</td></tr> : lines.map((line, index) => (
          <tr key={line.id}>
            <td>{index + 1}. {line.name || "—"}</td>
            <td className="text-right">{line.qty || 0} {line.unit}</td>
            <td className="text-right">{money2(quoteLineTotal(line))}</td>
          </tr>
        ))}
      </tbody>
      <tfoot><tr><td colSpan={2}>รวม{title}</td><td className="text-right">{money2(total)}</td></tr></tfoot>
    </table>
  );
}
