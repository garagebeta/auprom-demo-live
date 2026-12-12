import { createFileRoute, Link } from "@tanstack/react-router";
import { Check, ChevronDown, ChevronLeft, Phone, Plus, ReceiptText } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ClaimPaymentBadge, QcBadge, StatusBadge, TypeBadge } from "@/components/status-badge";
import { ClaimSheets } from "@/components/claim-editor";
import { EmcsImportCard } from "@/components/emcs-import";
import { IntakePrintPrompt } from "@/components/intake-print-prompt";
import { buildBill, invoiceReady, money2 } from "@/lib/print-docs";
import { InvoiceReminderPopup } from "@/components/invoice-reminder";
import { JobPaperwork } from "@/components/job-paperwork";
import { jobHasEmcs } from "@/lib/print-docs";
import { Badge } from "@/components/ui/badge";
import { DOC_FEATURES_ON } from "@/lib/doc-features";
import { SideChargeTable } from "@/components/claim-lines";
import { CashPlan } from "@/components/cash-plan";
import { LaborCost, PartsCost } from "@/components/cost-breakdown";
import { DateField } from "@/components/date-field";
import { DeptCrew } from "@/components/dept-crew";
import { AlbumManager } from "@/components/album-manager";
import { ArriveDialog } from "@/components/arrive-dialog";
import { DamageTable, damageAlbum } from "@/components/damage-fields";
import { InsurerPicker } from "@/components/insurer-picker";
import { MoneyPayEditor } from "@/components/money-pay";
import { JobQc } from "@/components/job-qc";
import { PreQcEditor } from "@/components/pre-qc";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input, NativeSelect } from "@/components/ui/input";
import { MoneyInput } from "@/components/money-input";
import { Textarea } from "@/components/ui/textarea";
import {
  JOB_STATUSES,
  STATUS_HINT,
  STATUS_LABEL,
  TIME_SLOTS,
  jobTypeLabel,
} from "@/lib/constants";
import { damagePartOptions, emptyDamage } from "@/lib/damage";
import { MAX_JOB_PHOTOS } from "@/lib/photos";
import { damagePhotoCount, docPhotoCount } from "@/lib/photo-limits";
import { jobClaims, claimTitleLabel } from "@/lib/claims";
import { chargeRows, chargeTotal } from "@/lib/side-charges";
import {
  appointmentDay,
  appointmentTime,
  baht,
  claimsApprovedSum,
  claimInsurerNet,
  formatAppointment,
  formatDate,
  joinAppointment,
  jobActualRevenue,
  jobApproved,
  jobCashTaken,
  cashCustomerLinesNet,
  jobMoneyPayStatus,
  MONEY_PAY_OPTIONS,
  jobCost,
  jobProfit,
  cashAddonOf,
  laborCostOf,
  otherCostOf,
  partsCostOf,
  sideIncomeOf,
  toDateInput,
} from "@/lib/format";
import { jobPreQcItems } from "@/lib/qc";
import { seesJobCost } from "@/lib/access";
import { clerkNames, customerOf, useGarage } from "@/lib/store";
import { usePhotoUploadBusy } from "@/lib/photo-upload-busy";
import type { Job, JobStatus, MoneyNote, ShopInfo } from "@/lib/types";
import { cn, createId } from "@/lib/utils";
import { StaffPicker } from "@/components/staff-list";
import { JobHistoryPanel } from "@/components/job-history";
import { currentActorHint, subscribeDeviceLabel } from "@/lib/device-label";
import { actorName, formatHistoryWhen, ROLE_LABEL, roleOfName } from "@/lib/history";

export const Route = createFileRoute("/jobs/$jobId")({ component: JobDetailPage });

function JobByline({ job, shop }: { job: Job; shop: ShopInfo }) {
  const [showEmail, setShowEmail] = useState(false);
  useEffect(() => {
    const sync = () => {
      const name = currentActorHint().staffName;
      const role = roleOfName(shop, name);
      setShowEmail(!name || role === "owner" || role === "creator");
    };
    sync();
    return subscribeDeviceLabel(sync);
  }, [shop]);
  const createdRole = ROLE_LABEL[job.createdBy?.role || ""];
  const created = job.createdBy?.staffName || (showEmail && job.createdBy?.email) ? `${actorName(job.createdBy, showEmail)}${createdRole ? ` (${createdRole})` : ""} · ${formatHistoryWhen(job.createdAt)}` : "ไม่มีข้อมูล";
  const updated = job.updatedBy?.staffName || (showEmail && job.updatedBy?.email) ? `${actorName(job.updatedBy, showEmail)} · ${formatHistoryWhen(job.updatedAt)}` : "ไม่มีข้อมูล";
  return (
    <p className="max-w-3xl text-sm leading-6 text-muted">
      สร้างโดย {created} · แก้ไขล่าสุดโดย {updated}
    </p>
  );
}

function JobDetailPage() {
  const { jobId } = Route.useParams();
  const jobs = useGarage((s) => s.jobs);
  const job = jobs.find((j) => j.id === jobId);
  const customers = useGarage((s) => s.customers);
  const shop = useGarage((s) => s.shop);
  const setJobStatus = useGarage((s) => s.setJobStatus);
  const updateJob = useGarage((s) => s.updateJob);
  const addDamage = useGarage((s) => s.addDamage);
  const updateDamage = useGarage((s) => s.updateDamage);
  const removeDamage = useGarage((s) => s.removeDamage);
  const addClaim = useGarage((s) => s.addClaim);
  const updateClaim = useGarage((s) => s.updateClaim);
  const removeClaim = useGarage((s) => s.removeClaim);
  const showCost = seesJobCost(useGarage((s) => s.access));
  const [historyOpen, setHistoryOpen] = useState(false);
  const [tab, setTab] = useState<"work" | "money">("work");
  const [claimView, setClaimView] = useState<"total" | "split">("split");
  const [arriveOpen, setArriveOpen] = useState(false);
  const [crewOpen, setCrewOpen] = useState(false);
  const photoBusy = usePhotoUploadBusy();

  if (!job) {
    return (
      <div className="grid gap-3">
        <h1 className="font-display text-2xl font-semibold">ไม่พบใบงาน</h1>
        <Button asChild variant="secondary">
          <Link to="/board">กลับกระดานงาน</Link>
        </Button>
      </div>
    );
  }

  const current = job;
  const customer = customerOf(current, customers);
  const claims = jobClaims(current);
  const hasClaims = current.jobType === "insurance" && claims.length > 0;

  return (
    <div className="ink-read grid gap-5">
      <div className="flex items-center gap-2">
        <Button asChild variant="ghost" size="icon-sm" aria-label="กลับ">
          <Link to="/board">
            <ChevronLeft className="size-5" />
          </Link>
        </Button>
        <p className="text-sm text-muted">{job.jobNumber}</p>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <label className="flex items-center gap-2 rounded-full bg-surface-2 px-3 py-1.5 text-sm shadow-border" data-testid="job-clerk">
            <span className="text-muted">เสมียนผู้รับผิดชอบงาน</span>
            <select
              className="h-8 max-w-40 bg-transparent pr-1 font-medium"
              value={clerkNames(shop).includes(job.advisor || "") ? job.advisor : ""}
              onChange={(event) => updateJob(job.id, { advisor: event.target.value })}
            >
              <option value="">ไม่ทราบ</option>
              {clerkNames(shop).map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </label>
          <TypeBadge type={job.jobType} company={job.insuranceCompany} />
          <StatusBadge status={job.status} />
          <QcBadge status={job.qcStatus ?? "pending"} />
        </div>
      </div>

      <header className="grid gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h1 className="plate flex min-w-0 items-center gap-2 text-3xl tracking-wide sm:text-4xl">{job.plate}{jobHasEmcs(job) ? <Badge tone="ok" className="font-sans text-xs tracking-normal">กรอกจาก EMCS</Badge> : null}</h1>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={() => setHistoryOpen(true)}>
              ดูประวัติ
            </Button>
            {job.jobType === "cash" ? (
              <Button
                variant="outline"
                onClick={() => {
                  addDamage(job.id, emptyDamage(job.jobType));
                  setTab("work");
                  toast.success("เพิ่มจุดเสียหายแล้ว แก้รายละเอียดด้านล่างได้");
                }}
              >
                <Plus className="size-4" />
                แนบความเสียหาย
              </Button>
            ) : null}
          </div>
        </div>
        <section className="overflow-x-auto">
          <ol className="flex min-w-max gap-1">
            {JOB_STATUSES.filter((s) => s !== "cancelled").map((st) => {
              const tone = statusTone(st, job.status);
              return (
                <li key={st}>
                  <button
                    type="button"
                    disabled={photoBusy}
                    onClick={() => {
                      if (st === "received" && !job.promisedAt) {
                        setArriveOpen(true);
                        return;
                      }
                      const moved = setJobStatus(job.id, st);
                      if (!moved) return;
                      if (st === "delivered") toast.success("บันทึกส่งรถแล้ว");
                      else toast.message(`สถานะ: ${STATUS_LABEL[st]}`);
                    }}
                    className={cn("status-chip", `status-${tone}`, photoBusy && "opacity-40")}
                    data-status={st}
                  >
                    {tone === "done" ? <Check className="size-3.5" /> : null}
                    {STATUS_LABEL[st]}
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="mt-2 text-xs text-subtle">{STATUS_HINT[job.status]}</p>
          {job.status === "queued" ? (
            <Link to="/queue" className="mt-2 inline-block text-sm font-medium text-accent">
              เปิดตารางนัดคิว
            </Link>
          ) : null}
        </section>
        <div className="grid min-w-0 gap-1">
          <p className="text-lg text-muted">
            {job.brand} {job.model}
            {job.year ? ` · ${job.year}` : ""}
            {job.color ? ` · ${job.color}` : ""}
          </p>
          {job.variant || job.vin ? (
            <p className="text-sm text-muted">{job.variant ? `แบบ ${job.variant}` : ""}{job.variant && job.vin ? " · " : ""}{job.vin ? `เลขตัวถัง ${job.vin}` : ""}</p>
          ) : null}
          {claims.some((c) => c.deductibleCollected && (c.deductible?.insurer || c.deductible?.garage)) ? (
            <div className="flex flex-wrap gap-1" data-testid="job-deductible">
              {claims.map((c) => c.deductibleCollected && (c.deductible?.insurer || c.deductible?.garage) ? (
                <Badge key={c.id} tone="danger">ค่าเสียหายส่วนแรก เก็บจากลูกค้า {baht(c.deductible?.insurer || c.deductible?.garage || 0)}</Badge>
              ) : null)}
            </div>
          ) : null}
          <JobByline job={job} shop={shop} />
        </div>
      </header>
      <JobPaperwork
        job={job}
        onDocs={(docs, driveFolderId) =>
          updateJob(job.id, {
            docs,
            driveFolderId: driveFolderId || job.driveFolderId,
          })
        }
        onNote={(docsNote) => updateJob(job.id, { docsNote })}
      />
      <IntakePrintPrompt jobId={job.id} />
      <InvoiceReminderPopup job={job} />
      <EmcsImportCard job={job} />
      {historyOpen ? (
        <JobHistoryPanel key={job.id} jobId={job.id} jobNumber={job.jobNumber} plate={job.plate} onClose={() => setHistoryOpen(false)} />
      ) : null}

      <Card className="grid gap-4 p-4">
        <button type="button" className="flex items-center justify-between gap-2 text-left" aria-expanded={crewOpen} onClick={() => setCrewOpen((value) => !value)}>
          <div>
            <h2 className="font-display font-semibold">ช่างผู้รับผิดชอบ</h2>
            <p className="text-sm text-muted">{crewOpen ? "กดเพื่อพับ" : job.mechanic || "กดเพื่อเปิด"}</p>
          </div>
          <ChevronDown className={cn("size-5 shrink-0 text-muted transition", crewOpen && "rotate-180")} />
        </button>
        {crewOpen ? (
          <DeptCrew
            job={job}
            mechanics={shop.mechanics}
            contractors={shop.contractors}
            onChange={(patch) => updateJob(job.id, patch)}
          />
        ) : null}
      </Card>

      <Card className="auto-grid grid gap-3 p-4">
        <div>
          <p className="text-xs text-muted">ลูกค้า</p>
          <p className="font-medium">{customer?.name ?? "—"}</p>
          <p className="text-sm text-muted">{customer?.phone}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          {customer?.phone ? (
            <Button asChild variant="secondary" size="sm">
              <a href={`tel:${customer.phone.replace(/\s/g, "")}`}>
                <Phone className="size-4" />
                โทร
              </a>
            </Button>
          ) : null}
          {job.status === "queued" ? (
            <Button size="sm" onClick={() => setArriveOpen(true)}>
              รถเข้าจอดแล้ว
            </Button>
          ) : job.status !== "delivered" && job.status !== "cancelled" ? (
            <Button
              size="sm"
              onClick={() => {
                if (!setJobStatus(job.id, "delivered")) return;
                toast.success("ส่งรถเรียบร้อย");
              }}
            >
              ส่งรถแล้ว
            </Button>
          ) : null}
        </div>
        <p className="col-span-full text-sm text-muted">
          {job.status === "queued"
            ? `นัดเข้าจอด ${formatAppointment(job.appointmentAt)}`
            : `รับเมื่อ ${formatDate(job.receivedAt)}`}
          {job.promisedAt ? ` · นัดส่ง ${formatDate(job.promisedAt)}` : job.status !== "queued" ? " · ยังไม่ใส่วันนัดส่ง" : ""}
          {job.deliveredAt ? ` · ส่งแล้ว ${formatDate(job.deliveredAt)}` : ""}
          {job.jobType === "insurance"
            ? ` · ${jobTypeLabel(job)}`
            : job.jobType === "cash"
              ? " · เงินสด"
              : ""}
          {job.jobType === "insurance"
            ? ` · ${claims.length} ใบเคลม`
            : job.claimNumber
              ? ` · เคลม ${job.claimNumber}`
              : ""}
        </p>
        {job.status !== "queued" && !job.promisedAt ? (
          <div className="col-span-full max-w-xs">
            <DateField
              label="วันนัดส่งรถ"
              value={toDateInput(job.promisedAt)}
              onChange={(promisedAt) => updateJob(job.id, { promisedAt })}
            />
          </div>
        ) : null}
      </Card>

      <Card className="grid gap-3 p-4">
        <AlbumManager
            title="รูปเอกสารอะไหล่"
            detail={`${(job.partsAlbum ?? []).length} รูปในอัลบั้มนี้ · เก็บกับใบงานในที่เก็บของอู่ ไม่ได้อยู่บน Google Drive`}
            group="doc"
            groupUsed={docPhotoCount(job)}
            area="อะไหล่"
            filePrefix="อะไหล่"
            driveOnly
            photos={job.partsAlbum ?? []}
            plate={job.plate}
            jobNumber={job.jobNumber}
            target={{
              id: job.id,
              jobNumber: job.jobNumber,
              plate: job.plate,
              receivedAt: job.receivedAt,
              appointmentAt: job.appointmentAt,
              createdAt: job.createdAt,
              status: job.status,
              driveFolderId: job.driveFolderId,
            }}
            onChange={(photos, driveFolderId) =>
              updateJob(job.id, {
                partsAlbum: photos.filter((src) => !src.startsWith("data:")).slice(0, MAX_JOB_PHOTOS),
                driveFolderId: driveFolderId || job.driveFolderId,
              })
            }
          />
      </Card>

      <div className="grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1">
        <button
          type="button"
          onClick={() => setTab("work")}
          className={cn(
            "h-10 rounded-lg text-sm font-medium",
            tab === "work" ? "bg-surface text-foreground shadow-border" : "text-muted",
          )}
        >
          งานซ่อม
        </button>
        <button
          type="button"
          onClick={() => setTab("money")}
          className={cn(
            "h-10 rounded-lg text-sm font-medium",
            tab === "money" ? "bg-surface text-foreground shadow-border" : "text-muted",
          )}
        >
          {job.jobType === "insurance" ? (showCost ? "เคลม / กำไร" : "เคลม / รับเงิน") : showCost ? "ต้นทุน / กำไร" : "รับเงิน"}
        </button>
      </div>

      {tab === "work" ? (
        <div className="grid gap-3">
          <PreQcEditor
            items={jobPreQcItems(job)}
            onChange={(preQcItems) => updateJob(job.id, { preQcItems })}
            defaultOpen={false}
          />
          <JobQc
            job={job}
            onPatch={(patch) => updateJob(job.id, patch)}
          />
          <Card className="grid gap-3 p-4">
            <h2 className="font-display font-semibold">รายละเอียดรถ</h2>
            <div className="auto-grid grid gap-3">
              <Field label="เลขไมล์">
                <Input
                  value={job.mileage}
                  onChange={(e) => updateJob(job.id, { mileage: e.target.value })}
                />
              </Field>
              <StaffPicker
                label="ที่ปรึกษา"
                value={clerkNames(shop).includes(job.advisor || "") ? job.advisor : ""}
                names={clerkNames(shop)}
                onlyListed
                onChange={(advisor) => updateJob(job.id, { advisor })}
              />
              <DateField
                label="วันที่รับรถ"
                value={toDateInput(job.receivedAt)}
                onChange={(day) => {
                  const time = job.receivedAt.includes("T") ? job.receivedAt.slice(10) : "T09:00:00.000Z";
                  updateJob(job.id, { receivedAt: day ? `${day}${time.startsWith("T") ? time : `T${time}`}` : day });
                }}
              />
              {job.status !== "queued" ? (
                <DateField
                  label="นัดส่ง"
                  value={toDateInput(job.promisedAt)}
                  onChange={(promisedAt) => updateJob(job.id, { promisedAt })}
                />
              ) : null}
              <DateField
                label={job.status === "queued" ? "วันนัดเข้าจอด" : "วันนัดรับรถ"}
                value={appointmentDay(job.appointmentAt)}
                onChange={(day) =>
                  updateJob(job.id, {
                    appointmentAt: joinAppointment(day, appointmentTime(job.appointmentAt)),
                  })
                }
              />
              <Field label="เวลา">
                <NativeSelect
                  value={appointmentTime(job.appointmentAt)}
                  onChange={(e) =>
                    updateJob(job.id, {
                      appointmentAt: joinAppointment(
                        appointmentDay(job.appointmentAt) || toDateInput(job.promisedAt),
                        e.target.value,
                      ),
                    })
                  }
                >
                  <option value="">ไม่ระบุเวลา</option>
                  {TIME_SLOTS.map((slot) => (
                    <option key={slot} value={slot}>
                      {slot}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </div>
            {job.jobType === "insurance" ? (
              <div className="grid gap-2 border-t border-border pt-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">ใบเคลมบนคันนี้</p>
                  <button
                    type="button"
                    className="text-sm font-medium text-accent"
                    onClick={() => setTab("money")}
                  >
                    จัดการใบเคลม
                  </button>
                </div>
                {claims.length === 0 ? (
                  <p className="text-sm text-muted">ยังไม่มีใบเคลม</p>
                ) : (
                  <ul className="grid gap-1.5">
                    {claims.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span>
                          {c.title}
                          {c.claimNumber ? ` · ${c.claimNumber}` : ""}
                        </span>
                        <ClaimPaymentBadge status={c.paymentStatus} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
            {job.jobType === "insurance" ? (
              <div className="grid gap-2 border-t border-border pt-4">
                <p className="text-sm font-medium">บริษัทประกัน</p>
                <InsurerPicker
                  value={job.insuranceCompany}
                  suggestions={shop.insurers}
                  onChange={(company) => {
                    const prev = job.insuranceCompany;
                    const claims = jobClaims(job).map((c) =>
                      !c.insuranceCompany.trim() || c.insuranceCompany === prev
                        ? { ...c, insuranceCompany: company }
                        : c,
                    );
                    updateJob(job.id, { insuranceCompany: company, claims });
                  }}
                />
              </div>
            ) : null}
          </Card>

          <Card className="grid gap-3 p-4">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                className={cn(
                  "rounded-xl px-3 py-4 text-left shadow-border",
                  job.jobType === "cash" ? "bg-[#fff3c4] text-black" : "bg-surface text-black",
                )}
                onClick={() => updateJob(job.id, { jobType: "cash" })}
              >
                <span className="block text-lg font-semibold">ลูกค้าเงินสด</span>
                <span className="mt-1 block text-sm">ตารางความเสียหายชุดเดียว</span>
              </button>
              <button
                type="button"
                className={cn(
                  "rounded-xl px-3 py-4 text-left shadow-border",
                  job.jobType === "insurance" ? "bg-[#fff3c4] text-black" : "bg-surface text-black",
                )}
                onClick={() => updateJob(job.id, { jobType: "insurance" })}
              >
                <span className="block text-lg font-semibold">ลูกค้าประกัน</span>
                <span className="mt-1 block text-sm">งานซ่อมเคลมประกัน</span>
              </button>
            </div>
            {job.jobType === "cash" ? (
              <>
                <h2 className="font-display font-semibold">ความเสียหาย</h2>
                <DamageTable
                  rows={job.damages}
                  partOptions={damagePartOptions(shop.parts)}
                  jobType={job.jobType}
                  notes={job.notes}
                  onNotes={(notes) => updateJob(job.id, { notes })}
                  onChange={(rows) =>
                    updateJob(job.id, {
                      damages: rows.map((row) => ({
                        ...row,
                        id: row.id || createId(),
                      })),
                    })
                  }
                />
              </>
            ) : null}
          </Card>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          <Card className="grid gap-3 p-4">
            <div>
              <h2 className="font-display font-semibold">สถานะการเงิน</h2>
              <p className="mt-1 text-sm text-muted">ติ๊กสถานะและใส่หมายเหตุ รายงานใช้ค่าเดียวกัน</p>
            </div>
            <MoneyPayEditor job={job} onChange={(patch) => updateJob(job.id, patch)} />
            <CustomerInvoiceBar job={job} />
          </Card>
          {job.jobType === "insurance" ? (
            <ClaimSheets
              job={job}
              view={claimView}
              onView={setClaimView}
              onAdd={() => {
                addClaim(job.id);
                setClaimView("split");
                toast.success("เพิ่มใบเคลมแล้ว");
              }}
              showCost={showCost}
              onUpdate={(claimId, patch) => updateClaim(job.id, claimId, patch)}
              onRemove={(claimId) => {
                removeClaim(job.id, claimId);
                toast.message("ลบใบเคลมแล้ว");
              }}
            />
          ) : null}

          {job.jobType === "cash" || !hasClaims ? (
            <Card className="auto-grid grid gap-3 p-4">
              {job.jobType === "insurance" ? (
                <p className="text-sm text-muted col-span-full">
                  ยังไม่มีใบเคลม — กรอกยอดรวมคันนี้ได้เลย หรือเพิ่มใบเคลมด้านบนเพื่อแยกแต่ละใบ
                </p>
              ) : null}
              {showCost ? (
                <>
              <Field label="ต้นทุนอื่น">
                <MoneyInput value={job.costOther || 0} onChange={(costOther) => updateJob(job.id, { costOther })} />
              </Field>
              <Field label="หมายเหตุต้นทุนอื่น" className="sm:col-span-2">
                <Input
                  value={job.costOtherNote || ""}
                  onChange={(event) => updateJob(job.id, { costOtherNote: event.target.value })}
                  placeholder="เช่น ค่าขนส่ง ค่าสี"
                />
              </Field>
                </>
              ) : null}
              <Field label={job.jobType === "insurance" ? "ราคาอู่เสนอ" : cashCustomerLinesNet(job) > 0 ? "ราคาตามรายการ" : "ราคาเสนอลูกค้า"} hint={job.jobType === "cash" ? (cashCustomerLinesNet(job) > 0 ? "ใช้ยอดจากตารางรายการและราคา ใบแจ้งหนี้และสรุปใช้ตัวเลขนี้" : "ใช้เมื่อยังไม่ใส่ราคารายการ ถ้าใส่ราคาลูกค้าในตารางแล้ว ใบแจ้งหนี้ใช้ราคารายการ") : showCost ? "บันทึกไว้ได้ แต่ไม่นำไปคิดกำไร" : undefined}>
                {job.jobType === "cash" && cashCustomerLinesNet(job) > 0 ? (
                  <Input readOnly value={String(cashCustomerLinesNet(job))} aria-label="ราคาตามรายการ" />
                ) : (
                  <MoneyInput value={job.quotedPrice || 0} onChange={(quotedPrice) => updateJob(job.id, { quotedPrice })} />
                )}
              </Field>
              <Field label="ส่วนลด">
                <MoneyInput value={job.discount || 0} onChange={(discount) => updateJob(job.id, { discount })} />
              </Field>
              {job.jobType === "insurance" ? (
                <>
                  <Field label="ประกันอนุมัติ">
                    <MoneyInput value={job.approvedAmount || 0} onChange={(approvedAmount) => updateJob(job.id, { approvedAmount })} />
                  </Field>
                  <DateField
                    label="วันที่ประกันอนุมัติ"
                    value={job.approvedAt || ""}
                    onChange={(approvedAt) => updateJob(job.id, { approvedAt })}
                  />
                </>
              ) : (job.installments?.length ?? 0) > 0 ? null : (
                <>
                  <Field label="ลูกค้าจ่ายจริง">
                    <MoneyInput value={jobCashTaken(job) || 0} onChange={(paidAmount) => updateJob(job.id, { paidAmount })} />
                  </Field>
                  <DateField
                    label="วันที่ลูกค้าจ่าย"
                    value={job.paidAt || ""}
                    onChange={(paidAt) => updateJob(job.id, { paidAt })}
                  />
                </>
              )}
            </Card>
          ) : (
            <Card className="auto-grid grid gap-3 p-4">
              <Field label="ประกันอนุมัติ">
                <MoneyInput value={job.approvedAmount || 0} onChange={(approvedAmount) => updateJob(job.id, { approvedAmount })} />
              </Field>
              <DateField
                label="วันที่ประกันอนุมัติ"
                value={job.approvedAt || ""}
                onChange={(approvedAt) => updateJob(job.id, { approvedAt })}
              />
              <p className="text-xs text-muted col-span-full">
                {claims.length > 1
                  ? `สรุปทั้งคันใช้รวมยอด EMCS จาก ${claims.length} เคลม (${baht(claimsApprovedSum(job))}) ไม่ใช้ตัวเลขในช่องนี้ถ้าไม่ตรงกับผลรวม`
                  : showCost
                    ? "ใช้ยอดนี้คิดกำไรทั้งคัน ถ้าว่างจะรวมประกันอนุมัติจากแต่ละใบเคลม ไม่ใช้ราคาอู่เสนอ"
                    : "ถ้าว่างจะรวมประกันอนุมัติจากแต่ละใบเคลม ไม่ใช้ราคาอู่เสนอ"}
              </p>
            </Card>
          )}

          {job.jobType === "cash" ? (
            <CashPlan
              job={job}
              onChange={(patch) => updateJob(job.id, patch)}
            />
          ) : (
            <CashPlan
              job={job}
              title="ผ่อนรับเงินจากประกัน"
              detail="ตามยอดประกันอนุมัติ"
              total={jobApproved(job)}
              onChange={(patch) => updateJob(job.id, patch)}
            />
          )}
          <PartsCost job={job} showCost={showCost} onChange={(patch) => updateJob(job.id, patch)} />
          {showCost ? (
          <div className="auto-grid auto-grid-lg grid min-w-0 gap-3">
            <LaborCost job={job} onChange={(patch) => updateJob(job.id, patch)} />
          </div>
          ) : null}
          {job.jobType === "cash" || !hasClaims ? (
            <ExtraCharges
              job={job}
              onChange={(charges) => updateJob(job.id, { charges })}
            />
          ) : null}
          <MoneySummary job={job} showCost={showCost} />
        </div>
      )}

      <ArriveDialog job={job} open={arriveOpen} onClose={() => setArriveOpen(false)} />
      <Card className="grid gap-3 p-4">
        <AlbumManager
          title="รูปก่อนซ่อม"
          detail="เก็บกับใบงานในที่เก็บของอู่ ไม่ได้อยู่บน Google Drive"
          area="ก่อนซ่อม"
          filePrefix="ก่อนซ่อม"
          group="damage"
          groupUsed={damagePhotoCount(job)}
          driveOnly
          photos={damageAlbum(job).filter((src) => !src.startsWith("data:"))}
          plate={job.plate}
          jobNumber={job.jobNumber}
          target={photoTarget(job)}
          onChange={(photos, driveFolderId) =>
            updateJob(job.id, {
              album: photos.filter((src) => !src.startsWith("data:")).slice(0, MAX_JOB_PHOTOS),
              driveFolderId: driveFolderId || job.driveFolderId,
              damages: job.damages.map((row) => ({ ...row, photos: [] })),
            })
          }
        />
      </Card>
      <Card className="grid gap-3 p-4">
        <AlbumManager
          title="รูปหลังซ่อม"
          detail="เก็บกับใบงานในที่เก็บของอู่ ไม่ได้อยู่บน Google Drive"
          area="หลังซ่อม"
          filePrefix="หลังซ่อม"
          group="damage"
          groupUsed={damagePhotoCount(job)}
          driveOnly
          photos={(job.afterAlbum ?? []).filter((src) => !src.startsWith("data:"))}
          plate={job.plate}
          jobNumber={job.jobNumber}
          target={photoTarget(job)}
          onChange={(photos, driveFolderId) =>
            updateJob(job.id, {
              afterAlbum: photos.filter((src) => !src.startsWith("data:")).slice(0, MAX_JOB_PHOTOS),
              driveFolderId: driveFolderId || job.driveFolderId,
            })
          }
        />
      </Card>
    </div>
  );
}

function photoTarget(job: Job) {
  return {
    id: job.id,
    jobNumber: job.jobNumber,
    plate: job.plate,
    receivedAt: job.receivedAt,
    appointmentAt: job.appointmentAt,
    createdAt: job.createdAt,
    status: job.status,
    driveFolderId: job.driveFolderId,
  };
}

function statusTone(status: JobStatus, current: JobStatus): "now" | "done" | "next" {
  if (status === current) return "now";
  if (current !== "cancelled" && JOB_STATUSES.indexOf(status) < JOB_STATUSES.indexOf(current)) return "done";
  return "next";
}

function ExtraCharges({ job, onChange }: { job: Job; onChange: (charges: MoneyNote[]) => void }) {
  const [open, setOpen] = useState(false);
  const rows = chargeRows({ charges: job.charges });
  const total = chargeTotal(rows);
  const ex = rows.find((row) => row.label === "ค่า EX")?.amount ?? 0;
  const folded =
    ex > 0 ? `ค่า EX ${baht(ex)}${total !== ex ? ` · รวม ${baht(total)}` : ""}` : total > 0 ? `รวม ${baht(total)}` : "พับอยู่";
  return (
    <Card className="grid gap-3 p-4">
      <button type="button" className="flex items-center justify-between gap-2 text-left" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <div>
          <h3 className="font-display font-semibold">ค่าเพิ่ม</h3>
          <p className="text-sm text-muted">
            {open ? "กรอกราคาได้ แก้ภายหลังได้ ไม่รวมในต้นทุน" : folded}
          </p>
        </div>
        {!open && ex > 0 ? <span className="tabular text-sm font-semibold">{baht(ex)}</span> : null}
        <ChevronDown className={cn("size-5 shrink-0 text-muted transition", open && "rotate-180")} />
      </button>
      {open ? <SideChargeTable lines={{ charges: job.charges }} onChange={onChange} /> : null}
    </Card>
  );
}

function MoneySummary({ job, showCost }: { job: Job; showCost: boolean }) {
  const [sideOpen, setSideOpen] = useState(false);
  const cashAddon = cashAddonOf(job);
  const parts = partsCostOf(job) + cashAddon.parts;
  const labor = laborCostOf(job) + cashAddon.labor;
  const other = otherCostOf(job);
  const cost = jobCost(job);
  const side = sideIncomeOf(job);
  const claims = job.jobType === "insurance" ? jobClaims(job) : [];
  const claimRows = claims.map((claim, index) => ({
    id: claim.id,
    label: `เคลม ${index + 1}${claim.claimNumber.trim() ? ` · ${claim.claimNumber.trim()}` : claim.title.trim() ? ` · ${claimTitleLabel(claim.title)}` : ""}`,
    amount: claimInsurerNet(claim),
  }));
  const claimSum = claimsApprovedSum(job);
  const received = job.jobType === "insurance" ? jobApproved(job) : jobCashTaken(job);
  const recognized = jobActualRevenue(job);
  const profit = jobProfit(job);
  const recognizedLabel = job.jobType === "insurance" ? "ประกันอนุมัติ" : "ลูกค้าจ่ายจริง";
  const manual = job.approvedAmount || 0;
  const split = claimRows.length > 1 && claimSum > 0;
  const ex = side.extras;
  const sideTotal = side.total;
  const sideHint =
    ex > 0 ? `ค่า EX ${baht(ex)}${sideTotal !== ex ? ` · รวม ${baht(sideTotal)}` : ""}` : sideTotal > 0 ? `รวม ${baht(sideTotal)}` : "";

  return (
    <Card className="grid gap-3 p-4">
      <div>
        <h3 className="font-display font-semibold">สรุปยอด</h3>
        <p className="text-sm text-muted">
          {split ? `รวมยอด EMCS จาก ${claimRows.length} เคลม${showCost ? " · ค่าเพิ่มบวกกำไร ไม่รวมในต้นทุน" : ""}` : showCost ? "ค่าเพิ่มบวกกำไร ไม่รวมในต้นทุน" : "ค่าเพิ่มคิดแยกจากยอดรับ"}
        </p>
      </div>
      <div className="auto-grid grid gap-3">
        <div className="rounded-xl bg-surface-2 p-3">
          <p className="text-xs font-medium text-muted">รับเงิน</p>
          <dl className="mt-2 grid gap-1.5">
            {split ? (
              <>
                {claimRows.map((row) => (
                  <SummaryLine key={row.id} label={row.label} value={baht(row.amount)} />
                ))}
                <SummaryLine label={recognizedLabel} value={baht(received)} strong />
              </>
            ) : (
              <SummaryLine label={recognizedLabel} value={baht(received)} />
            )}
            {job.jobType === "insurance" && cashAddon.sell > 0 ? <SummaryLine label="งานเงินสด" value={baht(cashAddon.sell)} /> : null}
            <div className="grid gap-1">
              <button
                type="button"
                className="flex items-center justify-between gap-2 text-left"
                aria-expanded={sideOpen}
                onClick={() => setSideOpen((value) => !value)}
              >
                <span className="text-sm text-muted">ค่าเพิ่ม</span>
                <span className="flex items-center gap-1.5">
                  {!sideOpen && sideHint ? <span className="tabular text-xs font-semibold text-foreground">{sideHint}</span> : null}
                  <ChevronDown className={cn("size-4 shrink-0 text-muted transition", sideOpen && "rotate-180")} />
                </span>
              </button>
              {sideOpen
                ? side.rows.map((row) => <SummaryLine key={row.label} label={row.label} value={baht(row.amount)} />)
                : null}
            </div>
            <SummaryLine label="รวมรับ" value={baht(recognized)} strong />
          </dl>
          {split && manual > 0 && Math.abs(manual - claimSum) >= 0.01 ? (
            <p className="mt-2 text-xs text-muted">ช่องทั้งคันกรอกไว้ {baht(manual)} — สรุปใช้ผลรวม {claimRows.length} เคลมให้ตรง EMCS</p>
          ) : null}
        </div>
        {showCost ? (
        <div className="rounded-xl bg-surface-2 p-3" data-testid="job-cost-summary">
          <p className="text-xs font-medium text-muted">ต้นทุน</p>
          <dl className="mt-2 grid gap-1.5">
            <SummaryLine label="อะไหล่" value={baht(parts)} />
            <SummaryLine label="ค่าแรง" value={baht(labor)} />
            <SummaryLine label="อื่น" value={baht(other)} />
            <SummaryLine label="รวมต้นทุน" value={baht(cost)} strong />
          </dl>
        </div>
        ) : null}
      </div>
      {showCost ? (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-3" data-testid="job-profit">
        <p className="text-sm font-medium">กำไร/ขาดทุน</p>
        <p className={cn("font-display tabular text-2xl font-semibold", job.status === "recovered" ? "text-muted" : profit >= 0 ? "text-ok" : "text-danger")}>
          {job.status === "recovered" ? "ไม่คิด" : baht(profit)}
        </p>
      </div>
      ) : null}
    </Card>
  );
}

/** ยอดที่ลูกค้าต้องจ่าย (ค่าเสียหายส่วนแรก / ค่าใช้จ่ายเสริม / งานเงินสด) + ปุ่มใบแจ้งหนี้ลูกค้า */
function CustomerInvoiceBar({ job }: { job: Job }) {
  const updateJob = useGarage((s) => s.updateJob);
  if (!DOC_FEATURES_ON) return null;
  const skipped = (job.invoiceSkip ?? []).includes("customer");
  const bill = buildBill(job, jobClaims(job), "customer");
  const pay = MONEY_PAY_OPTIONS.find((o) => o.id === jobMoneyPayStatus(job))?.label;
  const what = job.jobType === "insurance"
    ? bill.lines.length ? bill.lines.map((l) => l.description).slice(0, 3).join(" · ") : "ยังไม่มีค่าใช้จ่ายส่วนลูกค้า"
    : "ค่าซ่อมงานเงินสด (ราคาที่ตกลง + ค่าใช้จ่ายเสริม − ส่วนลด)";
  if (skipped) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border px-3 py-3" data-testid="customer-invoice-bar">
        <p className="text-sm text-muted">ใบแจ้งหนี้ลูกค้าถูกเอาออกจากเอกสาร</p>
        <Button type="button" variant="outline" onClick={() => updateJob(job.id, { invoiceSkip: (job.invoiceSkip ?? []).filter((row) => row !== "customer") })}>เพิ่มใบแจ้งหนี้ลูกค้า</Button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-info/40 bg-info/5 px-3 py-3" data-testid="customer-invoice-bar">
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted">ลูกค้าต้องจ่าย{pay ? ` · ${pay}` : ""}</p>
        <p className="font-display tabular text-2xl font-semibold">{money2(bill.net)} <span className="text-base font-normal text-muted">บาท</span></p>
        <p className="text-xs text-muted">{what}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {invoiceReady(job.status) ? (
          <Button asChild variant={bill.net > 0 ? "default" : "outline"} data-testid="customer-invoice-btn">
            <Link to="/print/invoice/$jobId" params={{ jobId: job.id }} search={{ bill: "customer" }}>
              <ReceiptText className="size-4" />
              ใบแจ้งหนี้ลูกค้า
            </Link>
          </Button>
        ) : (
          <p className="self-center text-xs text-muted" data-testid="customer-invoice-wait">พิมพ์ได้เมื่อสถานะพร้อมส่ง</p>
        )}
        <Button type="button" variant="ghost" className="text-danger" onClick={() => updateJob(job.id, { invoiceSkip: [...new Set([...(job.invoiceSkip ?? []), "customer"])] })}>ลบใบแจ้งหนี้</Button>
      </div>
    </div>
  );
}

function SummaryLine({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn("flex items-center justify-between gap-3", strong && "border-t border-border pt-1.5")}>
      <dt className={cn("text-sm", strong ? "font-medium text-foreground" : "text-muted")}>{label}</dt>
      <dd className={cn("tabular text-sm", strong && "font-semibold")}>{value}</dd>
    </div>
  );
}
