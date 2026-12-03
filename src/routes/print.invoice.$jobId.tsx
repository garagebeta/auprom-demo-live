/** ใบแจ้งหนี้ / ใบวางบิล (แผ่นเดียวกัน, A4). ยอดเงินใช้ตรรกะเดิมของแอป */
import { DOC_FEATURES_ON } from "@/lib/doc-features";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { FitSheets, KV, PrintToolbar, ShopHead, SignGrid, thaiDateTime, WriteLines } from "@/components/print-sheet";
import { QuoteEditor, QuotePrintPage } from "@/components/quote-print";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, NativeSelect } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { jobClaims } from "@/lib/claims";
import { markInvoiceDone } from "@/lib/invoice-done";
import { invoiceShareData, PdfShareButton } from "@/components/share-doc";
import { pdfFileName, sheetsToPdf } from "@/lib/doc-pdf";
import { todayIso } from "@/lib/format";
import { bahtText, billFromQuoteLines, billOptions, buildBill, defaultInvoiceNo, docCustomerName, invoiceLinesFromBill, invoiceTargets, money2, savedInvoiceDoc, shopDocs, type InvoiceBill } from "@/lib/print-docs";
import { customerOf, useGarage } from "@/lib/store";
import type { Customer, Job, JobInvoiceDoc, QuoteLine, ShopInfo } from "@/lib/types";

type InvoiceSearch = { bill?: string; share?: 1; doc?: "quote"; q?: string };
export const Route = createFileRoute("/print/invoice/$jobId")({
  // ?bill=insurer:<claimId> | customer | all — all = พิมพ์ทุกใบต่อกัน
  // ?doc=quote = ใบเสนอราคา
  // ?share=1 = เปิดมาจากปุ่ม "แชร์ PDF" บนหน้าใบงาน: เตรียมไฟล์ไว้ก่อน กดแล้วส่งได้ทันที
  validateSearch: (search: Record<string, unknown>): InvoiceSearch => ({
    ...(typeof search.bill === "string" && search.bill ? { bill: search.bill } : {}),
    ...(search.share === 1 || search.share === "1" ? { share: 1 as const } : {}),
    ...(search.doc === "quote" ? { doc: "quote" as const } : {}),
    ...(typeof search.q === "string" && search.q ? { q: search.q } : {}),
  }),
  component: InvoicePrintPageGate,
});

function plusDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00+07:00`);
  d.setDate(d.getDate() + days);
  return todayIso(d);
}

function sheetHeader(job: Job, billTo: string, draft?: JobInvoiceDoc | null): JobInvoiceDoc {
  if (draft && draft.billTo === billTo) return { ...draft, billTo };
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

function InvoicePrintPageGate() {
  const { doc } = Route.useSearch();
  if (!DOC_FEATURES_ON) {
    return (
      <main className="mx-auto max-w-xl p-6 text-center">
        <p className="text-lg font-semibold">ปิดใช้งานเอกสารพิมพ์ชั่วคราว</p>
        <Link to="/" className="mt-3 inline-block text-accent hover:underline">กลับหน้าแรก</Link>
      </main>
    );
  }
  return doc === "quote" ? <QuotePrintPage /> : <InvoicePrintPage />;
}

function InvoicePrintPage() {
  const { jobId } = Route.useParams();
  const { bill: wantBill, share: wantShare } = Route.useSearch();
  const navigate = useNavigate();
  const sheetsRef = useRef<HTMLDivElement>(null);
  const job = useGarage((s) => s.jobs.find((j) => j.id === jobId));
  const customers = useGarage((s) => s.customers);
  const shop = useGarage((s) => s.shop);
  const hydrated = useGarage((s) => s.hydrated);
  const updateJob = useGarage((s) => s.updateJob);
  const customer = job ? customerOf(job, customers) : undefined;
  const [doc, setDoc] = useState<JobInvoiceDoc | null>(null);
  const [docOwner, setDocOwner] = useState("");
  const allWanted = wantBill === "all";
  const docTitleNow = job && allWanted ? `ใบแจ้งหนี้ทุกใบ ${job.plate}` : doc && job ? `ใบแจ้งหนี้-ใบวางบิล ${doc.docNo} ${job.plate}` : "";
  const makePdf = useCallback(() => sheetsToPdf([...(sheetsRef.current?.querySelectorAll<HTMLElement>(".print-sheet") ?? [])], docTitleNow), [docTitleNow]);

  useEffect(() => {
    if (!job || doc) return;
    const opts = billOptions(job, jobClaims(job));
    const first = opts[0]?.value ?? "customer";
    const last = job.invoiceDoc?.billTo && opts.some((o) => o.value === job.invoiceDoc?.billTo) ? job.invoiceDoc.billTo : "";
    const billTo = wantBill && wantBill !== "all" && opts.some((o) => o.value === wantBill) ? wantBill : last || first;
    setDoc(sheetHeader(job, billTo));
  }, [job, doc, wantBill]);

  if (!job || !doc) {
    return (
      <div className="grid gap-3">
        <h1 className="font-display text-2xl font-semibold">{hydrated ? "ไม่พบใบงาน" : "กำลังโหลดใบงาน…"}</h1>
        <Button asChild variant="secondary"><Link to="/board">กลับกระดานงาน</Link></Button>
      </div>
    );
  }
  const current = job;
  const claims = jobClaims(current);
  const skipped = new Set(current.invoiceSkip ?? []);
  const options = billOptions(current, claims).filter((o) => !skipped.has(o.value));
  const targets = invoiceTargets(current);
  const all = allWanted && targets.length > 0;
  const rawBill = buildBill(current, claims, doc.billTo);
  const bill = doc.linesEdited ? billFromQuoteLines(rawBill, doc.labor ?? [], doc.parts ?? []) : rawBill;
  const head = doc;
  const editedLines = head.linesEdited ? { labor: head.labor ?? [], parts: head.parts ?? [] } : invoiceLinesFromBill(rawBill);
  function changeSide(side: "labor" | "parts", lines: QuoteLine[]) {
    const base = head.linesEdited ? { labor: head.labor ?? [], parts: head.parts ?? [] } : invoiceLinesFromBill(rawBill);
    setDoc({ ...head, ...base, [side]: lines, linesEdited: true });
  }
  function openBill(billTo: string) {
    if (!doc) return;
    const keepShare = wantShare === 1 ? { share: 1 as const } : {};
    if (billTo === "all") {
      save(true);
      void navigate({ to: "/print/invoice/$jobId", params: { jobId: current.id }, search: { bill: "all", ...keepShare }, replace: true });
      return;
    }
    const today = todayIso();
    const keep = savedInvoiceDoc(current, billTo);
    setDoc(keep ? { ...keep, billTo } : { docNo: defaultInvoiceNo(current, billTo), issuedAt: doc.issuedAt || today, dueAt: doc.dueAt || plusDays(today, 30), billTo, note: "", warranty: "" });
    void navigate({ to: "/print/invoice/$jobId", params: { jobId: current.id }, search: { bill: billTo, ...keepShare }, replace: true });
  }
  function save(quiet = false) {
    if (!doc) return;
    const list: JobInvoiceDoc[] = all ? targets.map((t) => sheetHeader(current, t.value, doc)) : [{ ...doc, billTo: bill.billTo }];
    if (!list.length) return;
    const invoiceDocs = { ...(current.invoiceDocs ?? {}) };
    for (const row of list) invoiceDocs[row.billTo] = row;
    updateJob(current.id, { invoiceDocs, invoiceDoc: list[list.length - 1] });
    if (!quiet) toast.success(all ? "บันทึกทุกใบแล้ว" : "บันทึกใบแจ้งหนี้แล้ว");
  }
  function markAll(how: "print" | "share" | "copy" | "line") {
    const ids = all ? targets.map((t) => t.value) : [bill.billTo];
    for (const id of ids) markInvoiceDone(current.id, id, how);
  }
  const sheets = all
    ? targets.map((t) => ({ key: t.value, bill: t.bill, doc: sheetHeader(current, t.value, doc) }))
    : [{ key: bill.billTo, bill, doc }];
  const docTitle = all ? `ใบแจ้งหนี้ทุกใบ ${current.plate}` : `ใบแจ้งหนี้-ใบวางบิล ${doc.docNo} ${current.plate}`;
  const shareTarget = targets.find((t) => t.value === bill.billTo) ?? { value: bill.billTo, label: "", bill };

  return (
    <div className="print-docs-root grid gap-4">
      <FitSheets />
      <PrintToolbar jobId={current.id} title={all ? "ใบแจ้งหนี้ทุกใบ" : "ใบแจ้งหนี้ / ใบวางบิล"} fileTitle={docTitle} onBeforePrint={() => { save(true); markAll("print"); }}
        actions={<PdfShareButton onBefore={() => save(true)} makePdf={makePdf} fileName={pdfFileName(docTitle)} title={docTitle} autoPrepare={wantShare === 1}
          docKey={JSON.stringify([doc, sheets.map((s) => [s.key, s.doc, s.bill.net]), shop])}
          getText={() => all
            ? { title: docTitle, text: targets.map((t) => invoiceShareData(current, t, shop).text).join("\n\n"), url: `${window.location.origin}/print/invoice/${current.id}?bill=all` }
            : invoiceShareData(current, shareTarget, shop)}
          onShared={(how) => markAll(how === "download" ? "share" : how)} />}>
        <Card className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="invoice-form">
          {targets.length > 1 ? (
            <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4" data-testid="invoice-print-mode">
              <Button type="button" variant={all ? "outline" : "default"} onClick={() => openBill(doc.billTo)}>พิมพ์ทีละใบ</Button>
              <Button type="button" variant={all ? "default" : "outline"} data-testid="invoice-print-all" onClick={() => openBill("all")}>พิมพ์ทุกใบพร้อมกัน ({targets.length})</Button>
            </div>
          ) : null}
          {all ? (
            <div className="grid gap-2 sm:col-span-2 lg:col-span-4" data-testid="invoice-all-list">
              <p className="text-sm">พิมพ์ {targets.length} ใบต่อกัน คนละแผ่น กดพิมพ์ครั้งเดียวได้ครบ</p>
              <ul className="grid gap-1 text-sm">
                {targets.map((t) => {
                  const head = sheetHeader(current, t.value, doc);
                  const who = t.bill.kind === "insurer" ? t.label.replace("บริษัทประกัน — ", "ประกัน ") : "ลูกค้า";
                  return <li key={t.value} className="flex flex-wrap justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2"><span>{who}</span><span className="tabular">{head.docNo} · {money2(t.bill.net)} บาท</span></li>;
                })}
              </ul>
              <p className="text-xs text-muted">หัวเอกสารใช้เลขที่ วันที่ และหมายเหตุที่บันทึกไว้ของแต่ละใบ ถ้าจะแก้ ให้กดพิมพ์ทีละใบก่อน</p>
            </div>
          ) : (
            <>
          <Field label="ผู้รับวางบิล" className="sm:col-span-2">
            <NativeSelect value={bill.billTo} onChange={(e) => openBill(e.target.value)} data-testid="invoice-billto">
              {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </NativeSelect>
          </Field>
          <Field label="เลขที่เอกสาร"><Input value={doc.docNo} onChange={(e) => setDoc({ ...doc, docNo: e.target.value })} /></Field>
          <Field label="วันที่ออกเอกสาร"><Input type="date" value={doc.issuedAt} onChange={(e) => setDoc({ ...doc, issuedAt: e.target.value })} /></Field>
          <Field label="ครบกำหนดชำระ"><Input type="date" value={doc.dueAt} onChange={(e) => setDoc({ ...doc, dueAt: e.target.value })} /></Field>
          <div className="grid gap-3 sm:col-span-2 lg:col-span-4 sm:grid-cols-2">
          <Field label="การรับประกัน" hint="พนักงานกรอกเอง · เว้นว่าง = พิมพ์เส้นให้เขียนมือ"><Textarea rows={2} data-testid="invoice-warranty" value={doc.warranty ?? ""} placeholder="เช่น รับประกันงานสี 1 ปี" onChange={(e) => setDoc({ ...doc, warranty: e.target.value })} /></Field>
          <Field label="หมายเหตุ" hint="พนักงานกรอกเอง · เว้นว่าง = พิมพ์เส้นให้เขียนมือ"><Textarea rows={2} data-testid="invoice-note" value={doc.note} onChange={(e) => setDoc({ ...doc, note: e.target.value })} /></Field>
          </div>
          <div className="grid gap-3 sm:col-span-2 lg:col-span-4 sm:grid-cols-2" data-testid="invoice-lines-editor">
            <QuoteEditor title="ค่าแรง" lines={editedLines.labor} onChange={(lines) => changeSide("labor", lines)} onPatch={(id, patch) => changeSide("labor", editedLines.labor.map((line) => (line.id === id ? { ...line, ...patch } : line)))} />
            <QuoteEditor title="อะไหล่" lines={editedLines.parts} onChange={(lines) => changeSide("parts", lines)} onPatch={(id, patch) => changeSide("parts", editedLines.parts.map((line) => (line.id === id ? { ...line, ...patch } : line)))} />
          </div>
          <p className="text-xs text-muted sm:col-span-2 lg:col-span-4">เพิ่มหรือลบรายการได้ทั้งค่าแรงและอะไหล่{doc.linesEdited ? " · แผ่นด้านล่างใช้รายการที่แก้ ไม่ทับยอดในหน้าเคลม" : " · ยังไม่แก้ แผ่นด้านล่างใช้ยอดจากใบงาน"}</p>
          <p className="text-xs text-muted sm:col-span-2 lg:col-span-4">ที่มาของยอด: {bill.source}</p>
            </>
          )}
          <div className="flex flex-wrap items-end gap-2 sm:col-span-2 lg:col-span-4">
            {all ? null : <Button type="button" variant="secondary" onClick={() => save()}>บันทึกใบแจ้งหนี้</Button>}
            {all || !doc.linesEdited ? null : <Button type="button" variant="outline" onClick={() => setDoc({ ...doc, linesEdited: false, labor: undefined, parts: undefined })}>ใช้รายการจากใบงาน</Button>}
            <Link to="/settings" className="text-sm font-medium text-accent hover:underline">แก้บัญชีรับเงิน / หัวเอกสาร ที่ตั้งค่าอู่</Link>
          </div>
        </Card>
      </PrintToolbar>

      <div className="print-sheets" ref={sheetsRef}>
        {sheets.map((sheet) => (
          <InvoiceSheet key={sheet.key} job={current} shop={shop} customer={customer} bill={sheet.bill} doc={sheet.doc} docOwner={docOwner} onDocOwner={setDocOwner} />
        ))}
      </div>
    </div>
  );
}

function SplitCol({ title, rows, priced }: { title: string; rows: Array<{ no: number; description: string; total: number }>; priced: boolean }) {
  const sum = rows.reduce((total, row) => total + row.total, 0);
  return (
    <table className="pd-table">
      <colgroup>
        <col />
        {priced ? <col className="pd-col-amt" /> : null}
      </colgroup>
      <thead>
        <tr><th colSpan={priced ? 2 : 1}>{title}</th></tr>
      </thead>
      <tbody>
        {rows.length === 0 ? <tr><td colSpan={priced ? 2 : 1}>ไม่มีรายการ</td></tr> : rows.map((row) => (
          <tr key={`${title}-${row.no}`}>
            <td>{row.no}. {row.description}</td>
            {priced ? <td className="text-right">{money2(row.total)}</td> : null}
          </tr>
        ))}
      </tbody>
      {priced ? <tfoot><tr><td>รวม{title}</td><td className="text-right">{money2(sum)}</td></tr></tfoot> : null}
    </table>
  );
}

function InvoiceSheet({ job, shop, customer, bill, doc, docOwner, onDocOwner }: { job: Job; shop: ShopInfo; customer: Customer | undefined; bill: InvoiceBill; doc: JobInvoiceDoc; docOwner: string; onDocOwner: (name: string) => void }) {
  const claims = jobClaims(job);
  const claim = bill.claim;
  const banks = shopDocs(shop).bankAccounts.split("\n").map((s) => s.trim()).filter(Boolean);
  const custName = docCustomerName(customer?.name, claims);
  let lastGroup = "";
  const rowCount = bill.lines.length + new Set(bill.lines.map((l) => l.group).filter(Boolean)).size;
  const density = rowCount > 31 ? "pd-multi pd-compact" : rowCount > 14 ? "pd-compact" : "";
  return (
    <section className={`print-sheet pd-fill pd-invoice ${density}`} data-testid="invoice-page">
      <ShopHead
        shop={shop}
        title="ใบแจ้งหนี้ / ใบวางบิล"
        subtitle="INVOICE / BILLING NOTE"
        right={<>
          <p>เลขที่ <b>{doc.docNo}</b></p>
          <p>วันที่ <b>{thaiDateTime(doc.issuedAt)}</b></p>
          <p>ครบกำหนดชำระ <b>{thaiDateTime(doc.dueAt)}</b></p>
        </>}
      />
      <div className="pd-grid2">
        <div className="pd-box">
          <p className="pd-box-title">{bill.kind === "insurer" ? "ผู้รับวางบิล (บริษัทประกัน)" : "ลูกค้า / ผู้รับวางบิล"}</p>
          {bill.kind === "insurer" ? (
            <>
              <KV k="บริษัท" v={claim?.insuranceCompany || job.insuranceCompany} />
              <KV k="สาขา / ทีม" v={claim?.insurerBranch} />
              <KV k="เลขเคลม" v={claim?.claimNumber || job.claimNumber} />
              <KV k="E-Claim / รับแจ้ง" v={[claim?.eclaimNo, claim?.notifyNo].filter(Boolean).join(" / ")} />
              <KV k="กรมธรรม์" v={claim?.policyNo} />
              <KV k="ผู้เอาประกัน" v={claim?.insuredName || custName.name} />
            </>
          ) : (
            <>
              <KV k="ชื่อ" v={custName.name} />
              <KV k="ที่อยู่" v={customer?.address} />
              <KV k="โทรศัพท์" v={customer?.phone} />
              <KV k="เลขผู้เสียภาษี" v={customer?.taxId} />
            </>
          )}
        </div>
        <div className="pd-box">
          <p className="pd-box-title">ข้อมูลรถ / ใบงาน</p>
          <KV k="ทะเบียน" v={[job.plate, job.intake?.plateProvince].filter(Boolean).join(" ")} />
          <KV k="ยี่ห้อ / รุ่น" v={[job.brand, job.model, job.year].filter(Boolean).join(" ")} />
          <KV k="เลขตัวถัง" v={job.vin} />
          <KV k="เลขที่ใบงาน" v={job.jobNumber} />
          <KV k="เลขไมล์" v={job.mileage ? `${job.mileage} กม.` : ""} />
          <KV k="วันที่รับรถ" v={thaiDateTime(job.receivedAt)} />
        </div>
      </div>
      {bill.columns ? (
        <>
          <div className="pd-split" data-testid="invoice-split">
            <SplitCol title="ค่าแรง" rows={bill.columns.labor} priced={bill.columns.priced} />
            <SplitCol title="อะไหล่" rows={bill.columns.parts} priced={bill.columns.priced} />
          </div>
          {bill.lines.some((l) => l.group === "ค่าใช้จ่ายเสริม") ? (
            <table className="pd-table" data-testid="invoice-extras">
              <thead><tr><th>ค่าใช้จ่ายเสริม</th><th className="w-24 text-right">จำนวนเงิน</th></tr></thead>
              <tbody>
                {bill.lines.filter((l) => l.group === "ค่าใช้จ่ายเสริม").map((l) => (
                  <tr key={l.description}><td>{l.description}</td><td className="text-right">{money2(l.total)}</td></tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </>
      ) : (
      <table className="pd-table" data-testid="invoice-lines">
        <thead>
          <tr><th className="w-8">#</th><th className="w-24">รหัส</th><th>รายการ</th><th className="w-12 text-right">จำนวน</th><th className="w-12">หน่วย</th><th className="w-24 text-right">ราคา/หน่วย</th><th className="w-24 text-right">จำนวนเงิน</th></tr>
        </thead>
        <tbody>
          {bill.lines.length === 0 ? <tr><td colSpan={7} className="text-center">ยังไม่มีรายการในใบงานนี้</td></tr> : null}
          {bill.lines.map((l) => {
            const head = l.group && l.group !== lastGroup ? l.group : "";
            if (l.group) lastGroup = l.group;
            return (
              <Fragment key={`${doc.billTo}-${l.no}`}>
                {head ? <tr className="pd-group"><td colSpan={7}>{head}</td></tr> : null}
                <tr>
                  <td>{l.no}</td><td>{l.code}</td><td>{l.description}</td><td className="text-right">{l.qty}</td><td>{l.unit}</td><td className="text-right">{money2(l.price)}</td><td className="text-right">{money2(l.total)}</td>
                </tr>
              </Fragment>
            );
          })}
        </tbody>
      </table>
      )}
      <div className="pd-sum">
        <div className="pd-sum-left">
          <p className="pd-bahttext">({bahtText(bill.net)})</p>
          <div className="pd-box" data-testid="invoice-warranty-box"><p className="pd-box-title">การรับประกัน</p><WriteLines text={doc.warranty} lines={2} /></div>
          <div className="pd-box" data-testid="invoice-note-box"><p className="pd-box-title">หมายเหตุ</p><WriteLines text={doc.note} lines={2} /></div>
          <div className="pd-box">
            <p className="pd-box-title">ชำระเงินโดยโอนเข้าบัญชี</p>
            {banks.length ? banks.map((b, i) => <p key={i} className="pd-text">{b}</p>) : <p className="pd-text pd-v-blank">ยังไม่ได้ตั้งบัญชีรับเงิน (ตั้งค่าอู่ → เอกสารพิมพ์)</p>}
          </div>
        </div>
        <table className="pd-totals" data-testid="invoice-totals">
          <tbody>
            {bill.totals.map((t, i) => <tr key={i} className={t.strong ? "pd-net" : ""}><td>{t.label}</td><td className="text-right">{money2(t.amount)}</td></tr>)}
            {bill.totals.some((t) => t.strong) ? null : <tr className="pd-net"><td>ยอดสุทธิที่ต้องชำระ</td><td className="text-right">{money2(bill.net)}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="pd-spacer" />
      <SignGrid date={thaiDateTime(doc.issuedAt)} owner={docOwner} onOwner={onDocOwner} customer={bill.kind === "insurer" ? claim?.insuredName || custName.name : custName.name} />
      <p className="pd-foot">{doc.docNo} · {job.jobNumber} · {job.plate}</p>
    </section>
  );
}