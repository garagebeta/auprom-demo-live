/** แก้หัวเอกสารบนหน้าใบงาน: ใบรับรถ ใบเสนอราคา ใบแจ้งหนี้ ไม่เปิดหน้าพิมพ์ */
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { QuoteEditor } from "@/components/quote-print";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input, NativeSelect } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { jobClaims } from "@/lib/claims";
import { todayIso } from "@/lib/format";
import {
  billFromQuoteLines,
  buildBill,
  defaultInvoiceNo,
  defaultQuote,
  intakeDefaults,
  invoiceLinesFromBill,
  money2,
  quoteLineTotal,
  savedInvoiceDoc,
  type IntakeDraft,
  type IntakeField,
} from "@/lib/print-docs";
import { customerOf, useGarage } from "@/lib/store";
import type { Job, JobInvoiceDoc, JobQuote, QuoteLine } from "@/lib/types";
import { FUEL_LEVELS } from "@/lib/types";

export type DocEdit =
  | { kind: "intake" }
  | { kind: "quote"; quoteId?: string }
  | { kind: "invoice"; billTo: string };

export function JobDocEditor({ job, target, onClose }: { job: Job; target: DocEdit; onClose: () => void }) {
  const title = target.kind === "intake" ? "แก้ไขใบรับรถ" : target.kind === "quote" ? "แก้ไขใบเสนอราคา" : "แก้ไขใบแจ้งหนี้";
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent title={title} className="max-h-[85dvh] w-[min(calc(100%-1.5rem),56rem)] overflow-y-auto" data-testid="job-doc-editor">
        {target.kind === "intake" ? <IntakeEditor job={job} onDone={onClose} /> : null}
        {target.kind === "quote" ? <QuoteDocEditor job={job} quoteId={target.quoteId} onDone={onClose} /> : null}
        {target.kind === "invoice" ? <InvoiceDocEditor job={job} billTo={target.billTo} onDone={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function IntakeEditor({ job, onDone }: { job: Job; onDone: () => void }) {
  const customers = useGarage((s) => s.customers);
  const shop = useGarage((s) => s.shop);
  const updateJob = useGarage((s) => s.updateJob);
  const updateCustomer = useGarage((s) => s.updateCustomer);
  const customer = customerOf(job, customers);
  const claims = jobClaims(job);
  const insurance = job.jobType === "insurance";
  const seeded = intakeDefaults(job, claims);
  const [draft, setDraft] = useState<IntakeDraft>(seeded.draft);
  const [extra, setExtra] = useState({ mileage: job.mileage || "", color: job.color || "", address: customer?.address || "", taxId: customer?.taxId || "" });
  const [signDate, setSignDate] = useState((job.intake?.signDate || job.receivedAt || job.createdAt || "").slice(0, 10));
  const heads = [...new Set(shop.mechanics ?? [])];
  const set = (key: IntakeField, value: string) => setDraft((prev) => ({ ...prev, [key]: value }));
  function hint(key: IntakeField) {
    const src = seeded.sources[key];
    const differs = draft[key] !== seeded.auto[key] && seeded.auto[key];
    if (!src && !differs) return undefined;
    return (
      <span className="flex flex-wrap items-center gap-2">
        {src ? <span>ดึงจาก: {src}</span> : null}
        {differs ? <button type="button" className="inline-flex items-center gap-1 font-medium text-accent" onClick={() => set(key, seeded.auto[key] as string)}><RotateCcw className="size-3" /> ใช้ค่าจากระบบ</button> : null}
      </span>
    );
  }
  function save() {
    const { showEstimate, ...rest } = draft;
    updateJob(job.id, {
      intake: { ...rest, signDate, ...(insurance ? {} : { showEstimate }) },
      mileage: extra.mileage.trim(),
      color: extra.color.trim(),
    });
    if (customer && (extra.address !== (customer.address || "") || extra.taxId !== (customer.taxId || ""))) {
      updateCustomer(customer.id, { address: extra.address.trim(), taxId: extra.taxId.trim() });
    }
    toast.success("บันทึกข้อมูลใบรับรถแล้ว");
    onDone();
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <p className="text-sm text-muted sm:col-span-2">ทะเบียน ลูกค้า และวันรับรถแก้ที่ใบงาน ช่องด้านล่างคือหัวใบรับรถที่ใช้ตอนพิมพ์</p>
      <Field label="วันที่บนเอกสาร" hint="ใช้วันเดียวกันทุกจุดเซ็น"><Input type="date" value={signDate} onChange={(e) => setSignDate(e.target.value)} /></Field>
      <Field label="เลขเครื่องยนต์"><Input value={draft.engineNo} onChange={(e) => set("engineNo", e.target.value)} /></Field>
      <Field label="เลขไมล์ (กม.)"><Input inputMode="numeric" value={extra.mileage} onChange={(e) => setExtra({ ...extra, mileage: e.target.value })} /></Field>
      <Field label="ระดับน้ำมัน">
        <NativeSelect value={draft.fuelLevel} onChange={(e) => set("fuelLevel", e.target.value)}>
          <option value="">— ไม่ระบุ —</option>
          {FUEL_LEVELS.map((level) => <option key={level} value={level}>{level}</option>)}
        </NativeSelect>
      </Field>
      <Field label="สีรถ"><Input value={extra.color} onChange={(e) => setExtra({ ...extra, color: e.target.value })} /></Field>
      <Field label="หัวหน้าช่าง">
        <NativeSelect value={draft.headTech} onChange={(e) => set("headTech", e.target.value)}>
          <option value="">— ไม่ระบุ —</option>
          {heads.map((name) => <option key={name} value={name}>{name}</option>)}
          {draft.headTech && !heads.includes(draft.headTech) ? <option value={draft.headTech}>{draft.headTech}</option> : null}
        </NativeSelect>
      </Field>
      <Field label="ที่อยู่ลูกค้า"><Input value={extra.address} onChange={(e) => setExtra({ ...extra, address: e.target.value })} /></Field>
      <Field label="เลขผู้เสียภาษีลูกค้า"><Input value={extra.taxId} onChange={(e) => setExtra({ ...extra, taxId: e.target.value })} /></Field>
      <Field label={insurance ? "รถเป็นอะไรมา" : "รถเป็นอะไรมา / ลูกค้าต้องการให้ทำอะไร"} className="sm:col-span-2" hint={hint("complaint")}>
        <Textarea rows={3} value={draft.complaint} onChange={(e) => set("complaint", e.target.value)} />
      </Field>
      <Field label="สภาพตอนรับรถ (บรรทัดละ 1 จุด)" className="sm:col-span-2" hint={hint("condition")}>
        <Textarea rows={3} value={draft.condition} onChange={(e) => set("condition", e.target.value)} />
      </Field>
      <Field label="ทรัพย์สินมีค่าในรถ" className="sm:col-span-2"><Textarea rows={2} value={draft.valuables} onChange={(e) => set("valuables", e.target.value)} /></Field>
      <Field label="หมายเหตุ" className="sm:col-span-2"><Textarea rows={2} value={draft.remarks} onChange={(e) => set("remarks", e.target.value)} /></Field>
      {!insurance ? (
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={draft.showEstimate} onChange={(e) => setDraft({ ...draft, showEstimate: e.target.checked })} />
          พิมพ์ราคาประเมินเบื้องต้นบนใบรับรถ
        </label>
      ) : <p className="text-xs text-muted sm:col-span-2">งานประกัน: ใบรับรถไม่พิมพ์จำนวนเงิน</p>}
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="button" data-testid="job-intake-save" onClick={save}>บันทึกใบรับรถ</Button>
        <Link to="/settings" className="text-sm font-medium text-accent hover:underline">หัวกระดาษและข้อตกลงของอู่ อยู่ที่ตั้งค่า</Link>
      </div>
    </div>
  );
}

function QuoteDocEditor({ job, quoteId, onDone }: { job: Job; quoteId?: string; onDone: () => void }) {
  const customers = useGarage((s) => s.customers);
  const updateJob = useGarage((s) => s.updateJob);
  const customer = customerOf(job, customers);
  const [quote, setQuote] = useState<JobQuote>(() => {
    const saved = quoteId ? job.quotes?.[quoteId] : job.quote;
    const base = defaultQuote(job, customer);
    return saved ?? (quoteId ? { ...base, docNo: `${base.docNo}-${quoteId.slice(0, 4)}`, labor: [], parts: [], note: "" } : base);
  });
  const laborTotal = quote.labor.reduce((sum, line) => sum + quoteLineTotal(line), 0);
  const partsTotal = quote.parts.reduce((sum, line) => sum + quoteLineTotal(line), 0);
  function edit(patch: Partial<JobQuote>) {
    setQuote((prev) => ({ ...prev, ...patch }));
  }
  function setSide(side: "labor" | "parts", lines: QuoteLine[]) {
    edit({ [side]: lines });
  }
  function save() {
    if (quoteId) updateJob(job.id, { quotes: { ...(job.quotes ?? {}), [quoteId]: quote } });
    else updateJob(job.id, { quote });
    toast.success("บันทึกใบเสนอราคาแล้ว");
    onDone();
  }
  return (
    <div className="grid gap-3">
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
        <QuoteEditor title="ค่าแรง" lines={quote.labor} onChange={(lines) => setSide("labor", lines)} onPatch={(id, patch) => setSide("labor", quote.labor.map((line) => (line.id === id ? { ...line, ...patch } : line)))} />
        <QuoteEditor title="อะไหล่" lines={quote.parts} onChange={(lines) => setSide("parts", lines)} onPatch={(id, patch) => setSide("parts", quote.parts.map((line) => (line.id === id ? { ...line, ...patch } : line)))} />
      </div>
      <Field label="หมายเหตุ"><Textarea rows={2} value={quote.note} onChange={(e) => edit({ note: e.target.value })} /></Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" data-testid="job-quote-save" onClick={save}>บันทึกใบเสนอราคา</Button>
        <Button type="button" variant="outline" onClick={() => setQuote(defaultQuote(job, customer))}>ดึงรายการจากใบงานใหม่</Button>
        <p className="text-sm text-muted">ค่าแรง {money2(laborTotal)} · อะไหล่ {money2(partsTotal)} · รวม {money2(laborTotal + partsTotal)} บาท</p>
      </div>
    </div>
  );
}

function plusDays(iso: string, days: number): string {
  const date = new Date(`${iso}T12:00:00+07:00`);
  date.setDate(date.getDate() + days);
  return todayIso(date);
}

function invoiceSeed(job: Job, billTo: string): JobInvoiceDoc {
  const same = savedInvoiceDoc(job, billTo);
  const today = todayIso();
  return {
    docNo: same?.docNo || defaultInvoiceNo(job, billTo),
    issuedAt: same?.issuedAt || today,
    dueAt: same?.dueAt || plusDays(same?.issuedAt || today, 30),
    billTo,
    note: same?.note ?? "",
    warranty: same?.warranty ?? "",
    ...(same?.linesEdited ? { linesEdited: true, labor: same.labor ?? [], parts: same.parts ?? [] } : {}),
  };
}

function InvoiceDocEditor({ job, billTo, onDone }: { job: Job; billTo: string; onDone: () => void }) {
  const updateJob = useGarage((s) => s.updateJob);
  const [doc, setDoc] = useState<JobInvoiceDoc>(() => invoiceSeed(job, billTo));
  const rawBill = buildBill(job, jobClaims(job), doc.billTo);
  const edited = doc.linesEdited ? { labor: doc.labor ?? [], parts: doc.parts ?? [] } : invoiceLinesFromBill(rawBill);
  const bill = doc.linesEdited ? billFromQuoteLines(rawBill, edited.labor, edited.parts) : rawBill;
  function changeSide(side: "labor" | "parts", lines: QuoteLine[]) {
    const base = doc.linesEdited ? { labor: doc.labor ?? [], parts: doc.parts ?? [] } : invoiceLinesFromBill(rawBill);
    setDoc({ ...doc, ...base, [side]: lines, linesEdited: true });
  }
  function save() {
    const row = { ...doc, billTo };
    updateJob(job.id, { invoiceDocs: { ...(job.invoiceDocs ?? {}), [billTo]: row }, invoiceDoc: row });
    toast.success("บันทึกใบแจ้งหนี้แล้ว");
    onDone();
  }
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="เลขที่เอกสาร"><Input value={doc.docNo} onChange={(e) => setDoc({ ...doc, docNo: e.target.value })} /></Field>
        <Field label="วันที่ออกเอกสาร"><Input type="date" value={doc.issuedAt} onChange={(e) => setDoc({ ...doc, issuedAt: e.target.value })} /></Field>
        <Field label="ครบกำหนดชำระ"><Input type="date" value={doc.dueAt} onChange={(e) => setDoc({ ...doc, dueAt: e.target.value })} /></Field>
        <p className="self-end text-sm text-muted">ยอดสุทธิ {money2(bill.net)} บาท · {bill.source}</p>
        <Field label="การรับประกัน"><Textarea rows={2} value={doc.warranty ?? ""} onChange={(e) => setDoc({ ...doc, warranty: e.target.value })} /></Field>
        <Field label="หมายเหตุ"><Textarea rows={2} value={doc.note} onChange={(e) => setDoc({ ...doc, note: e.target.value })} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <QuoteEditor title="ค่าแรง" lines={edited.labor} onChange={(lines) => changeSide("labor", lines)} onPatch={(id, patch) => changeSide("labor", edited.labor.map((line) => (line.id === id ? { ...line, ...patch } : line)))} />
        <QuoteEditor title="อะไหล่" lines={edited.parts} onChange={(lines) => changeSide("parts", lines)} onPatch={(id, patch) => changeSide("parts", edited.parts.map((line) => (line.id === id ? { ...line, ...patch } : line)))} />
      </div>
      <p className="text-xs text-muted">{doc.linesEdited ? "แผ่นพิมพ์ใช้รายการที่แก้ ไม่ทับยอดในหน้าเคลม" : "ยังไม่แก้รายการ แผ่นพิมพ์ใช้ยอดจากใบงาน"}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" data-testid="job-invoice-save" onClick={save}>บันทึกใบแจ้งหนี้</Button>
        {doc.linesEdited ? <Button type="button" variant="outline" onClick={() => setDoc({ ...doc, linesEdited: false, labor: undefined, parts: undefined })}>ใช้รายการจากใบงาน</Button> : null}
        <Link to="/settings" className="text-sm font-medium text-accent hover:underline">บัญชีรับเงินและหัวกระดาษของอู่ อยู่ที่ตั้งค่า</Link>
      </div>
    </div>
  );
}
