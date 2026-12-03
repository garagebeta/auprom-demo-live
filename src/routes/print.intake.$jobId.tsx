/**
 * ใบรับรถสำหรับลูกค้า + ข้อตกลงการรับ-ส่งมอบรถ (A4 2 หน้า)
 * - ไม่มีส่วนรูปถ่าย
 * - ไม่พิมพ์จำนวนเงินใด ๆ (งานประกันไม่มีเลย; งานเงินสดพิมพ์ราคาเสนอเบื้องต้นได้เฉพาะเมื่อติ๊กเลือก)
 * - ช่องที่ใบงาน/EMCS มีอยู่แล้ว แสดงจากใบงานโดยตรง ไม่ถามซ้ำ
 */
import { createFileRoute, Link } from "@tanstack/react-router";
import { DOC_FEATURES_ON } from "@/lib/doc-features";
import { RotateCcw } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { SeverityBadge } from "@/components/severity-badge";
import { intakeShareData, PdfShareButton } from "@/components/share-doc";
import { pdfFileName, sheetsToPdf } from "@/lib/doc-pdf";
import { FitSheets, KV, PrintToolbar, ShopHead, SignGrid, thaiDateTime, WriteLines } from "@/components/print-sheet";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, NativeSelect } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { jobClaims } from "@/lib/claims";
import { docCustomerName, intakeClaimSummary, intakeDefaults, intakeTerms, jobHasEmcs, money2, type IntakeDraft, type IntakeField } from "@/lib/print-docs";
import { customerOf, useGarage } from "@/lib/store";
import { FUEL_LEVELS } from "@/lib/types";

type IntakeSearch = { share?: 1 };
export const Route = createFileRoute("/print/intake/$jobId")({
  validateSearch: (search: Record<string, unknown>): IntakeSearch => (search.share === 1 || search.share === "1" ? { share: 1 } : {}),
  component: IntakePrintPageGate,
});

const FUEL_LABEL: Record<string, string> = { E: "E", "1/4": "¼", "1/2": "½", "3/4": "¾", F: "F" };

function Info({ k, v, src }: { k: string; v?: ReactNode; src: string }) {
  return (
    <div className="rounded-lg bg-surface-2 px-3 py-2">
      <p className="text-xs text-muted">{k} <span className="text-subtle">· {src}</span></p>
      <p className="font-medium break-words">{v || "—"}</p>
    </div>
  );
}

function IntakePrintPageGate() {
  if (!DOC_FEATURES_ON) {
    return (
      <main className="mx-auto max-w-xl p-6 text-center">
        <p className="text-lg font-semibold">ปิดใช้งานเอกสารพิมพ์ชั่วคราว</p>
        <Link to="/" className="mt-3 inline-block text-accent hover:underline">กลับหน้าแรก</Link>
      </main>
    );
  }
  return <IntakePrintPage />;
}

function IntakePrintPage() {
  const { jobId } = Route.useParams();
  const { share: wantShare } = Route.useSearch();
  const sheetsRef = useRef<HTMLDivElement>(null);
  const job = useGarage((s) => s.jobs.find((j) => j.id === jobId));
  const customers = useGarage((s) => s.customers);
  const shop = useGarage((s) => s.shop);
  const hydrated = useGarage((s) => s.hydrated);
  const updateJob = useGarage((s) => s.updateJob);
  const updateCustomer = useGarage((s) => s.updateCustomer);
  const customer = job ? customerOf(job, customers) : undefined;

  const [draft, setDraftRaw] = useState<IntakeDraft | null>(null);
  const [extra, setExtraRaw] = useState({ mileage: "", color: "", address: "", taxId: "" });
  const [signDate, setSignDate] = useState("");
  const [docOwner, setDocOwner] = useState("");
  const [dirty, setDirty] = useState(false);
  const setDraft: typeof setDraftRaw = (v) => { setDirty(true); setDraftRaw(v); };
  const setExtra: typeof setExtraRaw = (v) => { setDirty(true); setExtraRaw(v); };
  // โหลดใหม่จากใบงานทุกครั้งที่ข้อมูลในใบงานเปลี่ยน (เช่น ซิงก์จากคลาวด์) ถ้ายังไม่ได้แก้ค้างไว้
  const sourceKey = job ? JSON.stringify([job.intake, job.mileage, job.color, job.damages, job.claims?.map((c) => [c.damageNotes, c.lines?.length]), customer?.address, customer?.taxId]) : "";
  useEffect(() => {
    if (!job || dirty) return;
    setDraftRaw(intakeDefaults(job, jobClaims(job)).draft);
    setExtraRaw({ mileage: job.mileage || "", color: job.color || "", address: customer?.address || "", taxId: customer?.taxId || "" });
    setSignDate((job.intake?.signDate || job.receivedAt || job.createdAt || "").slice(0, 10));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey, dirty]);

  if (!job || !draft) {
    return (
      <div className="grid gap-3">
        <h1 className="font-display text-2xl font-semibold">{hydrated ? "ไม่พบใบงาน" : "กำลังโหลดใบงาน…"}</h1>
        <Button asChild variant="secondary"><Link to="/board">กลับกระดานงาน</Link></Button>
      </div>
    );
  }
  const current = job;
  const insurance = current.jobType === "insurance";
  const claims = jobClaims(current);
  const claim = claims[0];
  const { auto, sources } = intakeDefaults(current, claims);
  const set = (k: IntakeField, v: string) => setDraft((d) => (d ? { ...d, [k]: v } : d));
  function save(quiet = false) {
    if (!draft) return;
    const { showEstimate, ...rest } = draft;
    updateJob(current.id, { intake: { ...rest, signDate, ...(insurance ? {} : { showEstimate }) }, mileage: extra.mileage.trim(), color: extra.color.trim() });
    if (customer && (extra.address !== (customer.address || "") || extra.taxId !== (customer.taxId || ""))) {
      updateCustomer(customer.id, { address: extra.address.trim(), taxId: extra.taxId.trim() });
    }
    setDirty(false);
    if (!quiet) toast.success("บันทึกข้อมูลใบรับรถแล้ว");
  }
  const autoHint = (k: IntakeField) => {
    const src = sources[k];
    const differs = draft[k] !== auto[k] && auto[k];
    if (!src && !differs) return undefined;
    return (
      <span className="flex flex-wrap items-center gap-2">
        {src ? <span>ดึงจาก: {src}</span> : null}
        {differs ? <button type="button" className="inline-flex items-center gap-1 font-medium text-accent" onClick={() => set(k, auto[k] as string)}><RotateCcw className="size-3" /> ใช้ค่าจากระบบ</button> : null}
      </span>
    );
  };

  const custName = docCustomerName(customer?.name, claims);
  const terms = intakeTerms(shop);
  const heads = [...new Set(shop.mechanics ?? [])];
  const plate = [current.plate, draft.plateProvince].filter(Boolean).join(" ");
  const vehicle = [current.brand, current.model].filter(Boolean).join(" ");
  const allCondition = draft.condition.split("\n").map((l) => l.trim()).filter(Boolean);
  const MAX_COND = 18;
  const conditionLines = allCondition.length > MAX_COND ? [...allCondition.slice(0, MAX_COND - 1), `และอีก ${allCondition.length - MAX_COND + 1} จุด (ดูในใบงาน)`] : allCondition;
  const insurer = [claim?.insuranceCompany || current.insuranceCompany, claim?.insurerBranch].filter(Boolean).join(" · ");
  // หลายเคลมต่อคัน: วันนัดรับ = วันที่ช้าสุด, วันรถเข้า = วันแรก, ระยะซ่อม = นานสุด, เลขใบรับรถ EMCS ทุกเคลม
  const sum = intakeClaimSummary(current, claims);
  const multi = insurance && claims.length > 1;
  const pickup = sum.pickup;
  const emcsCarIn = sum.carIn && sum.carIn !== (current.receivedAt || "").slice(0, 10) ? sum.carIn : "";
  const emcsTag = jobHasEmcs(current);
  const intakeNos = sum.intakeNos.length ? sum.intakeNos : draft.emcsIntakeNo ? [draft.emcsIntakeNo] : [];
  const estimate = !insurance && draft.showEstimate && (current.quotedPrice || 0) > 0 ? current.quotedPrice : 0;
  const docTitle = `ใบรับรถ ${current.jobNumber} ${current.plate}`;
  const metaRight = (
    <>
      <p>เลขที่ใบงาน <b>{current.jobNumber || "—"}</b></p>
      <p>วันที่รับรถ <b>{thaiDateTime(signDate || current.receivedAt || current.createdAt)}</b></p>
      {intakeNos.length ? <p>ใบรับรถ EMCS <b>{intakeNos.join(", ")}</b></p> : null}
      {multi ? <p>จำนวนเคลม <b>{claims.length}</b></p> : null}
    </>
  );

  return (
    <div className="print-docs-root grid gap-4">
      <FitSheets />
      <PrintToolbar jobId={current.id} title={`ใบรับรถ + ข้อตกลง (2 หน้า) · ${insurance ? "งานประกัน" : "งานเงินสด"}`} fileTitle={docTitle} onBeforePrint={() => save(true)}
        actions={<PdfShareButton onBefore={() => { if (dirty) save(true); }} makePdf={() => sheetsToPdf([...(sheetsRef.current?.querySelectorAll<HTMLElement>(".print-sheet") ?? [])], docTitle)}
          fileName={pdfFileName(docTitle)} title={docTitle} autoPrepare={wantShare === 1}
          docKey={JSON.stringify([draft, extra, { ...current, intake: null, updatedAt: null, updatedBy: null }, customer, shop])}
          getText={() => intakeShareData(current, customer, shop)} />}>
        <Card className="grid gap-3 p-4" data-testid="intake-from-job">
          <p className="text-sm font-semibold">ข้อมูลจากใบงาน{emcsTag ? " / EMCS" : ""} (แก้ที่ใบงาน ไม่ต้องกรอกซ้ำ)</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <Info k="ทะเบียน" v={current.plate} src={emcsTag ? "EMCS" : "ใบงาน"} />
            <Info k="ยี่ห้อ / รุ่น / ปี" v={[current.brand, current.model, current.year].filter(Boolean).join(" / ")} src={emcsTag ? "EMCS" : "ใบงาน"} />
            <Info k="แบบ" v={current.variant} src="EMCS" />
            <Info k="เลขตัวถัง" v={current.vin} src={emcsTag ? "EMCS" : "ใบงาน"} />
            <Info k="ลูกค้า" v={[custName.name, customer?.phone].filter(Boolean).join(" · ")} src={custName.fromInsured ? "ผู้เอาประกัน (EMCS) — ข้อมูลลูกค้ายังไม่มีชื่อ" : "ข้อมูลลูกค้า"} />
            {insurance && !multi ? <Info k="บริษัทประกัน / สาขา" v={insurer} src="ใบเคลม" /> : null}
            {insurance && !multi ? <Info k="เลขเคลม / E-Claim / รับแจ้ง" v={[claim?.claimNumber || current.claimNumber, claim?.eclaimNo, claim?.notifyNo].filter(Boolean).join(" / ")} src="ใบเคลม" /> : null}
            {insurance && !multi ? <Info k="กรมธรรม์ / ผู้เอาประกัน" v={[claim?.policyNo, claim?.insuredName].filter(Boolean).join(" / ")} src="ใบเคลม" /> : null}
            {multi ? claims.map((c, i) => (
              <Info key={c.id} k={`เคลม ${i + 1} · ${c.insuranceCompany || current.insuranceCompany || "บริษัทประกัน"}`} v={[c.claimNumber || (i === 0 ? current.claimNumber : ""), c.eclaimNo, c.notifyNo].filter(Boolean).join(" / ")} src="ใบเคลม" />
            )) : null}
            <Info k="วันรับรถ / วันนัดรับรถ" v={`${thaiDateTime(current.receivedAt) || "—"} / ${thaiDateTime(pickup) || "—"}`} src={sum.pickupFromEmcs ? "ใบงาน + EMCS" : "ใบงาน"} />
            <Info k="ที่ปรึกษา / ช่างผู้รับผิดชอบ" v={[current.advisor, current.mechanic].filter(Boolean).join(" / ")} src="ใบงาน" />
          </div>
        </Card>
        <Card className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="intake-form">
          <Field label="วันที่บนเอกสาร" hint="ใช้วันเดียวกันทุกจุดเซ็น มุมขวาบน"><Input type="date" value={signDate} onChange={(e) => { setDirty(true); setSignDate(e.target.value); }} /></Field>
          <Field label="เลขเครื่องยนต์"><Input value={draft.engineNo} onChange={(e) => set("engineNo", e.target.value)} /></Field>
          <Field label="เลขไมล์ (กม.)"><Input inputMode="numeric" value={extra.mileage} onChange={(e) => setExtra({ ...extra, mileage: e.target.value })} /></Field>
          <Field label="ระดับน้ำมัน">
            <NativeSelect value={draft.fuelLevel} onChange={(e) => set("fuelLevel", e.target.value)}>
              <option value="">— ไม่ระบุ —</option>
              {FUEL_LEVELS.map((f) => <option key={f} value={f}>{f}</option>)}
            </NativeSelect>
          </Field>
          <Field label="สีรถ"><Input value={extra.color} onChange={(e) => setExtra({ ...extra, color: e.target.value })} /></Field>
          <Field label="หัวหน้าช่าง">
            <NativeSelect value={draft.headTech} onChange={(e) => set("headTech", e.target.value)}>
              <option value="">— ไม่ระบุ —</option>
              {heads.map((n) => <option key={n} value={n}>{n}</option>)}
              {draft.headTech && !heads.includes(draft.headTech) ? <option value={draft.headTech}>{draft.headTech}</option> : null}
            </NativeSelect>
          </Field>
          <Field label="ที่อยู่ลูกค้า"><Input value={extra.address} onChange={(e) => setExtra({ ...extra, address: e.target.value })} /></Field>
          <Field label="เลขผู้เสียภาษีลูกค้า"><Input value={extra.taxId} onChange={(e) => setExtra({ ...extra, taxId: e.target.value })} /></Field>
          <Field label={insurance ? "รถเป็นอะไรมา" : "รถเป็นอะไรมา / ลูกค้าต้องการให้ทำอะไร"} className="sm:col-span-2" hint={autoHint("complaint")}><Textarea rows={3} value={draft.complaint} onChange={(e) => set("complaint", e.target.value)} placeholder={insurance ? "เช่น ถูกชนท้าย / เฉี่ยวเสาด้านซ้าย" : "เช่น ทำสีกันชนหน้า เปลี่ยนไฟหน้าซ้าย"} /></Field>
          <Field label="สภาพตอนรับรถ (บรรทัดละ 1 จุด)" className="sm:col-span-2" hint={autoHint("condition")}><Textarea rows={3} value={draft.condition} onChange={(e) => set("condition", e.target.value)} placeholder="เช่น กันชนหลังขวา : รอยขีดข่วนเดิม" /></Field>
          <Field label="ทรัพย์สินมีค่าในรถ" className="sm:col-span-2"><Textarea rows={2} value={draft.valuables} onChange={(e) => set("valuables", e.target.value)} placeholder="พนักงานกรอกเอง (เว้นว่าง = พิมพ์เส้นให้เขียนมือ)" /></Field>
          <Field label="หมายเหตุ" className="sm:col-span-2"><Textarea rows={2} placeholder="พนักงานกรอกเอง (เว้นว่าง = พิมพ์เส้นให้เขียนมือ)" value={draft.remarks} onChange={(e) => set("remarks", e.target.value)} /></Field>
          {!insurance ? (
            <label className="flex items-center gap-2 text-sm sm:col-span-2 lg:col-span-4">
              <input type="checkbox" data-testid="intake-show-estimate" checked={draft.showEstimate} onChange={(e) => setDraft({ ...draft, showEstimate: e.target.checked })} />
              พิมพ์ "ราคาประเมินเบื้องต้น" ({(current.quotedPrice || 0) > 0 ? `${money2(current.quotedPrice)} บาท จากราคาเสนอลูกค้าในใบงาน` : "ยังไม่ได้ใส่ราคาเสนอลูกค้าในใบงาน"}) — ค่าเริ่มต้นไม่พิมพ์
            </label>
          ) : (
            <p className="text-xs text-muted sm:col-span-2 lg:col-span-4">งานประกัน: ใบรับรถไม่พิมพ์จำนวนเงินใด ๆ (ไม่มีราคาเสนอ ยอดอนุมัติ หรือค่าเสียหายส่วนแรก)</p>
          )}
          <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-4">
            <Button type="button" variant="secondary" data-testid="intake-save" onClick={() => save()}>บันทึกข้อมูลใบรับรถ</Button>
            <Link to="/settings" className="text-sm font-medium text-accent hover:underline">แก้หัวเอกสาร / ข้อตกลง ที่ตั้งค่าอู่</Link>
          </div>
        </Card>
      </PrintToolbar>

      <div className="print-sheets" ref={sheetsRef}>
        <section className={`print-sheet pd-fill pd-intake${conditionLines.length > 8 ? " pd-compact" : ""}`} data-testid="intake-page-1">
          <ShopHead shop={shop} title="ใบรับรถ" subtitle={insurance ? "สำหรับลูกค้า · งานเคลมประกัน" : "สำหรับลูกค้า · งานซ่อมเงินสด"} right={metaRight} />
          <div className="pd-grid2">
            <div className="pd-box">
              <p className="pd-box-title">ข้อมูลลูกค้า</p>
              <KV k="ชื่อลูกค้า" v={custName.name} />
              <KV k="โทรศัพท์" v={customer?.phone} />
              <KV k="LINE" v={customer?.lineId} />
              <KV k="ที่อยู่" v={extra.address} />
              <KV k="เลขผู้เสียภาษี" v={extra.taxId} />
            </div>
            <div className="pd-box">
              <p className="pd-box-title">ข้อมูลรถ</p>
              <KV k="ทะเบียน" v={plate} />
              <KV k="ยี่ห้อ / รุ่น" v={vehicle} />
              {current.variant ? <KV k="แบบ" v={current.variant} /> : <KV k="ปี" v={current.year} />}
              <KV k="สี" v={extra.color} />
              <KV k="เลขตัวถัง" v={current.vin} />
              <KV k="เลขเครื่องยนต์" v={draft.engineNo} />
              <KV k="เลขไมล์" v={extra.mileage ? `${extra.mileage} กม.` : ""} />
              <div className="pd-kv">
                <span className="pd-k">ระดับน้ำมัน</span>
                <span className="pd-fuel">{FUEL_LEVELS.map((f) => <span key={f} className={draft.fuelLevel === f ? "pd-fuel-on" : ""}>{FUEL_LABEL[f]}</span>)}</span>
              </div>
            </div>
          </div>
          {multi ? (
            <div className="pd-box" data-testid="intake-insurance">
              <p className="pd-box-title">ข้อมูลประกันภัย ({claims.length} เคลม)</p>
              <table className="pd-table pd-claims" data-testid="intake-claims">
                <thead><tr><th className="pd-nw" style={{ width: "14mm" }}>ลำดับที่</th><th>บริษัทประกัน</th><th style={{ width: "27mm" }}>เลขเคลม</th><th>E-Claim / รับแจ้ง</th><th>กรมธรรม์</th><th>ผู้เอาประกัน</th>{claims.some((c) => c.damageLevel) ? <th style={{ width: "24mm" }}>ระดับความเสียหาย</th> : null}</tr></thead>
                <tbody>
                  {claims.map((c, i) => (
                    <tr key={c.id}><td>{i + 1}</td><td>{[c.insuranceCompany || (i === 0 ? current.insuranceCompany : ""), c.insurerBranch].filter(Boolean).join(" · ")}</td><td className="pd-nw">{c.claimNumber || (i === 0 ? current.claimNumber : "")}</td><td>{[c.eclaimNo, c.notifyNo].filter(Boolean).join(" / ")}</td><td>{c.policyNo}</td><td>{c.insuredName}</td>{claims.some((x) => x.damageLevel) ? <td>{c.damageLevel ? <SeverityBadge level={c.damageLevel} /> : "-"}</td> : null}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : insurance ? (
            <div className="pd-box" data-testid="intake-insurance">
              <p className="pd-box-title">ข้อมูลประกันภัย</p>
              <div className="pd-grid2 pd-grid-tight">
                <KV k="บริษัทประกัน" v={insurer} />
                <KV k="เลขเคลม" v={claim?.claimNumber || current.claimNumber} />
                <KV k="E-Claim" v={claim?.eclaimNo} />
                <KV k="เลขรับแจ้ง" v={claim?.notifyNo} />
                <KV k="กรมธรรม์" v={claim?.policyNo} />
                <KV k="ผู้เอาประกัน" v={claim?.insuredName} />
                {claim?.damageLevel ? <KV k="ระดับความเสียหาย" v={<SeverityBadge level={claim.damageLevel} testId="intake-sev" />} /> : null}
              </div>
            </div>
          ) : null}
          <div className="pd-box"><p className="pd-box-title">{insurance ? "รถเป็นอะไรมา" : "รถเป็นอะไรมา / ลูกค้าต้องการให้ทำอะไร"}</p><WriteLines text={draft.complaint} lines={2} /></div>
          <div className="pd-box">
            <p className="pd-box-title">สภาพตอนรับรถ / ความเสียหายที่พบ</p>
            {conditionLines.length ? (
              <ul className={conditionLines.length > 5 ? "pd-cond pd-cond-2" : "pd-cond"}>{conditionLines.map((l, i) => <li key={i}>{l}</li>)}</ul>
            ) : <WriteLines lines={3} />}
          </div>
          <div className="pd-grid2">
            <div className="pd-box"><p className="pd-box-title">ทรัพย์สินมีค่าในรถ</p><WriteLines text={draft.valuables} lines={2} /></div>
            <div className="pd-box"><p className="pd-box-title">หมายเหตุ</p><WriteLines text={draft.remarks} lines={2} /></div>
          </div>
          <div className="pd-box">
            <p className="pd-box-title">รายละเอียดการบริการ</p>
            <div className="pd-grid2 pd-grid-tight">
              <KV k="วัน-เวลารับรถ" v={thaiDateTime(current.receivedAt || current.createdAt)} />
              <KV k="วันนัดรับรถ" v={thaiDateTime(pickup)} />
              {insurance && emcsCarIn ? <KV k="วันรถเข้า (EMCS)" v={thaiDateTime(emcsCarIn)} /> : <KV k="วันนัดเข้าจอด" v={thaiDateTime(current.appointmentAt)} />}
              <KV k="ที่ปรึกษางานบริการ" v={current.advisor} />
              <KV k="หัวหน้าช่าง" v={draft.headTech} />
              <KV k="ช่างผู้รับผิดชอบ" v={current.mechanic} />
              {estimate ? <KV k="ราคาประเมินเบื้องต้น" v={`${money2(estimate)} บาท (อาจเปลี่ยนแปลง)`} /> : <span />}
            </div>
          </div>
          <div className="pd-spacer" />
          <SignGrid date={thaiDateTime(signDate)} owner={docOwner} onOwner={setDocOwner} customer={custName.name} />
          <p className="pd-foot">หน้า 1/2 · {current.jobNumber} · {current.plate}</p>
        </section>

        <section className="print-sheet pd-fill" data-testid="intake-page-2">
          <ShopHead shop={shop} title="ข้อตกลงการรับ-ส่งมอบรถ" subtitle="โปรดอ่านก่อนลงนาม" right={metaRight} />
          <div className="pd-box">
            <div className="pd-grid3">
              <KV k="ลูกค้า" v={custName.name} />
              <KV k="ทะเบียน" v={plate} />
              <KV k={insurance ? "เลขเคลม" : "ยี่ห้อ / รุ่น"} v={insurance ? sum.claimNos.join(", ") || current.claimNumber : vehicle} />
            </div>
          </div>
          <div className="pd-box">
            <p className="pd-box-title">ข้อตกลงและเงื่อนไข</p>
            <ol className="pd-terms">{terms.map((t, i) => <li key={i}>{t}</li>)}</ol>
          </div>
          <p className="pd-accept">ข้าพเจ้าได้อ่านและเข้าใจข้อตกลงข้างต้นแล้ว ยินยอมส่งรถเข้าซ่อมและรับรองว่าข้อมูลในใบรับรถถูกต้อง</p>
          <div className="pd-spacer" />
          <div className="pd-box">
            <p className="pd-box-title">ส่งรถเข้าซ่อม</p>
            <SignGrid date={thaiDateTime(signDate)} owner={docOwner} onOwner={setDocOwner} customer={custName.name} />
          </div>
          <div className="pd-box">
            <p className="pd-box-title">รับรถคืน (เมื่อซ่อมเสร็จ)</p>
            <p className="pd-small">ลูกค้าได้ตรวจสอบสภาพรถและรับรถคืนเรียบร้อยแล้ว เลขไมล์ขณะรับรถ ..................... กม.</p>
            <SignGrid date={thaiDateTime(signDate)} owner={docOwner} onOwner={setDocOwner} customer={custName.name} />
          </div>
          <p className="pd-foot">หน้า 2/2 · {current.jobNumber} · {current.plate}</p>
        </section>
      </div>
    </div>
  );
}
