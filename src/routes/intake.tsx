import { flagIntakePrompt } from "@/lib/intake-prompt";
import { createFileRoute, Link, useBlocker, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { DateField } from "@/components/date-field";
import { DamageTable, JobAlbum } from "@/components/damage-fields";
import { InsurerPicker } from "@/components/insurer-picker";
import { BlacklistAlert } from "@/components/blacklist-alert";
import { PreQcEditor } from "@/components/pre-qc";
import { StaffPicker } from "@/components/staff-list";
import { DeptCrewEditor } from "@/components/dept-crew";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input, NativeSelect } from "@/components/ui/input";
import {
  IN_NETWORK_INSURERS,
  TIME_SLOTS,
} from "@/lib/constants";
import { damagePartOptions, emptyDamage, type DamageDraft } from "@/lib/damage";
import { joinAppointment, todayIso } from "@/lib/format";
import { hitBlacklist, type BlacklistHit } from "@/lib/blacklist";
import { preQcItemsFromLabels, shopPreQc } from "@/lib/qc";
import { crewSummary, emptyLaborLines } from "@/lib/labor";
import { PhotoUploadPanel, type PhotoUploadSlot, type PhotoUploadStatus } from "@/components/photo-upload-panel";
import { publishDataUrl } from "@/lib/publish-photo";
import { beginPhotoUpload, endPhotoUpload, mapPool, usePhotoUploadBusy } from "@/lib/photo-upload-busy";
import { MAX_JOB_PHOTOS } from "@/lib/photos";
import { clerkNames, useGarage } from "@/lib/store";
import type { JobType, LaborLine, QcItem } from "@/lib/types";
import { cn } from "@/lib/utils";

type IntakeSearch = {
  mode?: "queue";
  date?: string;
  time?: string;
};

function parseIntakeSearch(search: Record<string, unknown>): IntakeSearch {
  return {
    mode: search.mode === "queue" ? "queue" : undefined,
    date: typeof search.date === "string" ? search.date : undefined,
    time: typeof search.time === "string" ? search.time : undefined,
  };
}

export const Route = createFileRoute("/intake")({
  validateSearch: parseIntakeSearch,
  component: IntakePage,
});

type DraftDamage = DamageDraft;

function playSaveAlert() {
  const AudioCtx = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  const ctx = new AudioCtx();
  const tone = (freq: number, at: number) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime + at);
    gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime + at);
    osc.stop(ctx.currentTime + at + 0.24);
  };
  void ctx.resume().then(() => {
    tone(880, 0);
    tone(660, 0.2);
  }).catch(() => undefined);
}

function IntakePage() {
  const search = Route.useSearch();
  const addJob = useGarage((s) => s.addJob);
  const updateJob = useGarage((s) => s.updateJob);
  const customers = useGarage((s) => s.customers);
  const shop = useGarage((s) => s.shop);
  const blacklist = useGarage((s) => s.blacklist);
  const navigate = useNavigate();

  const [arrival, setArrival] = useState<"now" | "queue">(search.mode === "queue" ? "queue" : "now");
  const [apptDate, setApptDate] = useState(search.date || todayIso());
  const [apptTime, setApptTime] = useState(
    search.time && (TIME_SLOTS as readonly string[]).includes(search.time) ? search.time : "09:00",
  );
  const [plate, setPlate] = useState("");
  const brands = shop.brands ?? [];
  const [brand, setBrand] = useState(brands[0] ?? "");
  useEffect(() => {
    if (brand && brands.includes(brand)) return;
    if (brands[0]) setBrand(brands[0]);
  }, [brand, brands]);
  const [model, setModel] = useState("");
  const [year, setYear] = useState("");
  const [color, setColor] = useState("");
  const [mileage, setMileage] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [lineId, setLineId] = useState("");
  const [jobType, setJobType] = useState<JobType>("cash");
  const [insuranceCompany, setInsuranceCompany] = useState<string>(IN_NETWORK_INSURERS[0]);
  const [claimNumber, setClaimNumber] = useState("");
  const [receivedAt, setReceivedAt] = useState(todayIso());
  const [advisor, setAdvisor] = useState("");
  const [laborLines, setLaborLines] = useState<LaborLine[]>(() => emptyLaborLines());
  const [notes, setNotes] = useState("");
  const [damages, setDamages] = useState<DraftDamage[]>([emptyDamage("cash")]);
  const [album, setAlbum] = useState<string[]>([]);
  const [preQcItems, setPreQcItems] = useState<QcItem[]>(() => preQcItemsFromLabels(shopPreQc(shop)));
  const [preQcTouched, setPreQcTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploads, setUploads] = useState<PhotoUploadSlot[]>([]);
  const photoBusy = usePhotoUploadBusy();
  const [blHits, setBlHits] = useState<BlacklistHit[]>([]);
  const [blDismissed, setBlDismissed] = useState("");
  const [askSave, setAskSave] = useState(false);
  const leaveRef = useRef(false);

  const dirty = useMemo(() => {
    if (plate.trim() || model.trim() || year.trim() || color.trim() || mileage.trim()) return true;
    if (customerName.trim() || phone.trim() || lineId.trim() || claimNumber.trim() || notes.trim()) return true;
    if (album.length > 0) return true;
    if (jobType !== "cash") return true;
    if (damages.some((row) => row.area.trim() || row.areaCustom.trim() || (row.photos?.length ?? 0) > 0)) return true;
    if (laborLines.some((line) => line.amount > 0 || line.days > 0 || (line.names?.length ?? 0) > 0)) return true;
    return preQcTouched;
  }, [album.length, claimNumber, color, customerName, damages, jobType, laborLines, lineId, mileage, model, notes, phone, plate, preQcTouched, year]);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const shouldBlockFn = useCallback(() => {
    if (!dirtyRef.current || leaveRef.current) return false;
    playSaveAlert();
    return true;
  }, []);
  const enableBeforeUnload = useCallback(() => dirtyRef.current && !leaveRef.current, []);
  const blocker = useBlocker({
    shouldBlockFn,
    enableBeforeUnload,
    withResolver: true,
  });
  const promptOpen = askSave || blocker.status === "blocked";

  useEffect(() => {
    setAdvisor((prev) => prev || clerkNames(shop)[0] || "");
  }, [shop]);

  useEffect(() => {
    if (preQcTouched) return;
    setPreQcItems(preQcItemsFromLabels(shopPreQc(shop)));
  }, [shop, preQcTouched]);

  useEffect(() => {
    if (search.mode === "queue") setArrival("queue");
    if (search.date) setApptDate(search.date);
    if (search.time && (TIME_SLOTS as readonly string[]).includes(search.time)) setApptTime(search.time);
  }, [search.mode, search.date, search.time]);

  const suggestions = useMemo(() => {
    const q = customerName.trim().toLowerCase();
    if (q.length < 1) return [];
    return customers
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.phone.replace(/\D/g, "").includes(q.replace(/\D/g, "")),
      )
      .slice(0, 4);
  }, [customerName, customers]);

  const intakeHits = useMemo(
    () => hitBlacklist(blacklist, { name: customerName, phone, plate }),
    [blacklist, customerName, phone, plate],
  );

  const intakeKey = intakeHits.map((h) => h.id).join(",");

  useEffect(() => {
    if (!intakeHits.length) {
      setBlHits([]);
      return;
    }
    if (intakeKey === blDismissed) return;
    setBlHits(intakeHits);
  }, [intakeHits, intakeKey, blDismissed]);

  async function persist(): Promise<{ queue: boolean; jobId: string } | null> {
    if (!plate.trim() || !model.trim() || !customerName.trim() || !phone.trim()) {
      toast.error("กรอกทะเบียน รุ่นรถ ชื่อลูกค้า และเบอร์โทร");
      return null;
    }
    if (arrival === "queue" && !apptDate) {
      toast.error("เลือกวันและเวลานัดเข้าจอด");
      return null;
    }
    if (jobType === "insurance" && !insuranceCompany.trim()) {
      toast.error("เลือกบริษัทในเครือ หรือพิมพ์ชื่อบริษัทนอกเครือ");
      return null;
    }
    if (intakeHits.length && intakeKey !== blDismissed) {
      setBlHits(intakeHits);
      toast.error("พบในแบล็คลิส — อ่านหมายเหตุแล้วปิดหน้าต่างก่อนรับงาน");
      return null;
    }
    setSubmitting(true);
    try {
      const photos = album.filter((src) => src.startsWith("data:") || src.startsWith("drive:") || src.startsWith("media:"));
      const keptDamages = damages.filter((d) => d.area.trim() || d.areaCustom.trim());
      const planned: PhotoUploadSlot[] = [
        ...photos.map((src, i) => ({ key: `a${i}`, preview: src.startsWith("data:") ? src : "", status: "wait" as const })),
        ...keptDamages.flatMap((row, d) => (row.photos ?? []).filter(Boolean).map((src, i) => ({ key: `d${d}-${i}`, preview: src.startsWith("data:") ? src : "", status: "wait" as const }))),
      ];
      setUploads(planned);
      const job = addJob({
        plate,
        brand,
        model,
        year,
        color,
        mileage,
        customerName,
        phone,
        lineId,
        jobType,
        insuranceCompany: jobType === "insurance" ? insuranceCompany.trim() : "",
        claimNumber,
        promisedAt: "",
        receivedAt: arrival === "now" ? receivedAt || todayIso() : undefined,
        appointmentAt: arrival === "queue" ? joinAppointment(apptDate, apptTime) : "",
        arrival,
        advisor,
        mechanic: crewSummary(laborLines),
        laborLines,
        notes,
        album: [],
        damages: keptDamages.map((row) => ({ ...row, photos: [] })),
        preQcItems,
      });
      let folder = job.driveFolderId || "";
      const target = {
        id: job.id,
        jobNumber: job.jobNumber,
        plate: job.plate,
        receivedAt: job.receivedAt,
        appointmentAt: job.appointmentAt,
        createdAt: job.createdAt,
        status: job.status,
        driveFolderId: folder,
      };
      const nextAlbum: string[] = [];
      const nextDamages: Array<(typeof job.damages)[number]> = job.damages.map((row) => ({ ...row, photos: [] as string[] }));
      let missed = 0;
      const mark = (key: string, status: PhotoUploadStatus) => setUploads((rows) => rows.map((row) => (row.key === key ? { ...row, status } : row)));
      const tasks: Array<{ key: string; dataUrl: string; album: boolean; damageIndex: number }> = [
        ...photos.map((dataUrl, i) => ({ key: `a${i}`, dataUrl, album: true, damageIndex: -1 })),
        ...keptDamages.flatMap((row, d) => (row.photos ?? []).filter(Boolean).map((dataUrl, i) => ({ key: `d${d}-${i}`, dataUrl, album: false, damageIndex: d }))),
      ];
      beginPhotoUpload();
      try {
        const saved = await mapPool(tasks, 3, async (task) => {
          mark(task.key, "up");
          try {
            const up = await publishDataUrl(task.dataUrl, { ...target, driveFolderId: folder }, `${job.jobNumber}-${task.key}`);
            folder = up.driveFolderId || folder;
            if (up.ref.startsWith("media:") || up.ref.startsWith("drive:")) {
              mark(task.key, "ok");
              return up.ref;
            }
          } catch {
            /* รูปนี้ยังไม่ถูกบันทึก */
          }
          missed += 1;
          mark(task.key, "fail");
          return "";
        });
        saved.forEach((ref, index) => {
          if (!ref) return;
          const task = tasks[index];
          if (task.album) nextAlbum.push(ref);
          else nextDamages[task.damageIndex]?.photos.push(ref);
        });
        if (nextAlbum.length || nextDamages.some((row) => row.photos.length) || folder) {
          updateJob(job.id, {
            album: nextAlbum.slice(0, MAX_JOB_PHOTOS),
            damages: nextDamages,
            driveFolderId: folder || undefined,
          });
        }
      } finally {
        endPhotoUpload();
      }
      const photoNote = missed > 0
        ? ` อัปรูปไม่สำเร็จ ${missed} รูป ยังไม่ได้บันทึกในใบงาน`
        : nextAlbum.length || nextDamages.some((row) => row.photos.length)
          ? " อัปโหลดครบแล้ว"
          : "";
      flagIntakePrompt(job.id, "created");
      if (arrival === "queue") toast.success(`นัดคิว ${job.plate} แล้ว · ${job.jobNumber}${photoNote}`);
      else toast.success(`รับรถ ${job.plate} แล้ว · ${job.jobNumber}${photoNote}`);
      return { queue: arrival === "queue", jobId: job.id };
    } finally {
      setSubmitting(false);
    }
  }

  function leaveTo(dest: { queue: boolean; jobId: string }) {
    leaveRef.current = true;
    if (dest.queue) void navigate({ to: "/queue" });
    else void navigate({ to: "/jobs/$jobId", params: { jobId: dest.jobId } });
  }

  function stayHere() {
    if (blocker.status === "blocked") blocker.reset();
    setAskSave(false);
  }

  async function saveFromPrompt() {
    const dest = await persist();
    if (!dest) {
      stayHere();
      return;
    }
    if (blocker.status === "blocked") blocker.reset();
    setAskSave(false);
    leaveTo(dest);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const dest = await persist();
    if (!dest) return;
    leaveTo(dest);
  }

  return (
    <>
    <form onSubmit={submit} className="grid gap-6">
      <header>
        <h1 className="font-display text-3xl font-semibold tracking-tight">
          {arrival === "queue" ? "นัดคิวรอเข้าจอด" : "รับรถเข้าอู่"}
        </h1>
        <p className="mt-1 text-sm text-muted">
          {arrival === "queue"
            ? "จองวันเวลาก่อนรถเข้า — กดรับเข้าจอดได้ตอนรถมาถึง"
            : "กรอกสั้นๆ ได้ — รายละเอียดเพิ่มทีหลังในใบงาน"}
        </p>
      </header>

      <Card className="grid gap-4 p-5">
        <h2 className="font-display text-base font-semibold">รูปแบบ</h2>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              ["now", "รับเข้าอู่"],
              ["queue", "นัดคิวรอเข้าจอด"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setArrival(value)}
              className={cn(
                "h-12 rounded-lg text-sm font-medium shadow-border",
                arrival === value
                  ? "bg-primary text-primary-foreground"
                  : "bg-surface text-muted",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {arrival === "queue" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <DateField
              label="วันนัดเข้าจอด"
              value={apptDate}
              onChange={setApptDate}
              required
            />
            <Field label="เวลา">
              <NativeSelect value={apptTime} onChange={(e) => setApptTime(e.target.value)}>
                {TIME_SLOTS.map((slot) => (
                  <option key={slot} value={slot}>
                    {slot}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
        ) : (
          <div className="grid gap-1">
            <DateField label="วันที่รับรถ" value={receivedAt} onChange={setReceivedAt} />
            <p className="text-xs text-muted">ระบุวันได้เลย ถ้าล้างช่องไว้ ระบบใช้วันนี้</p>
          </div>
        )}
      </Card>

      <Card className="grid gap-4 p-5">
        <h2 className="font-display text-base font-semibold">รถ</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="ป้ายทะเบียน" className="sm:col-span-2">
            <Input
              value={plate}
              onChange={(e) => setPlate(e.target.value)}
              placeholder="กข 1234"
              className="plate h-14 text-2xl"
              autoComplete="off"
              required
            />
          </Field>
          <Field label="ยี่ห้อ">
            <NativeSelect value={brand} onChange={(e) => setBrand(e.target.value)}>
              {brands.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="รุ่น">
            <Input
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="Camry / Civic / D-Max"
              required
            />
          </Field>
          <Field label="ปี">
            <Input
              value={year}
              onChange={(e) => setYear(e.target.value)}
              placeholder="2022"
              inputMode="numeric"
            />
          </Field>
          <Field label="สี">
            <Input value={color} onChange={(e) => setColor(e.target.value)} placeholder="ขาว" />
          </Field>
          <Field label="เลขไมล์">
            <Input
              value={mileage}
              onChange={(e) => setMileage(e.target.value)}
              placeholder="45200"
              inputMode="numeric"
            />
          </Field>
        </div>
      </Card>

      <Card className="grid gap-4 p-5">
        <h2 className="font-display text-base font-semibold">ลูกค้า</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="ชื่อลูกค้า" className="sm:col-span-2">
            <Input
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="ชื่อ-นามสกุล หรือชื่อบริษัท"
              required
            />
            {suggestions.length > 0 ? (
              <ul className="mt-1 overflow-hidden rounded-lg bg-surface-2">
                {suggestions.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between px-3 py-2.5 text-left text-sm hover:bg-surface"
                      onClick={() => {
                        setCustomerName(c.name);
                        setPhone(c.phone);
                        setLineId(c.lineId);
                      }}
                    >
                      <span>{c.name}</span>
                      <span className="text-muted">{c.phone}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </Field>
          <Field label="เบอร์โทร">
            <Input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="08x-xxx-xxxx"
              inputMode="tel"
              required
            />
          </Field>
          <Field label="LINE ID">
            <Input
              value={lineId}
              onChange={(e) => setLineId(e.target.value)}
              placeholder="ไม่บังคับ"
            />
          </Field>
        </div>
      </Card>

      <Card className="grid gap-4 p-5">
        <h2 className="font-display text-base font-semibold">ประเภทงาน</h2>
        <div className="grid grid-cols-2 gap-2">
          {(["cash", "insurance"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setJobType(t);
                setDamages((prev) =>
                  prev.map((d) => {
                    const untouched = !d.area.trim() && !d.areaCustom.trim();
                    if (!untouched) return d;
                    return {
                      ...d,
                      supplyShop: t !== "insurance",
                      supplyInsurance: t === "insurance",
                    };
                  }),
                );
              }}
              className={cn(
                "h-12 rounded-lg text-sm font-medium shadow-border",
                jobType === t
                  ? "bg-primary text-primary-foreground"
                  : "bg-surface text-muted",
              )}
            >
              {t === "cash" ? "เงินสด" : "ประกัน"}
            </button>
          ))}
        </div>
        {jobType === "insurance" ? (
          <div className="grid gap-4">
            <InsurerPicker
              value={insuranceCompany}
              onChange={setInsuranceCompany}
              suggestions={shop.insurers}
            />
            <Field label="เลขเคลม">
              <Input
                value={claimNumber}
                onChange={(e) => setClaimNumber(e.target.value)}
                placeholder="เลขที่กรมธรรม์ / เคลมแรก"
              />
            </Field>
            <p className="text-sm text-muted">
              ในเครือเลือกได้เลย นอกเครือพิมพ์ชื่อบริษัท รับรถแล้วเพิ่มใบเคลมอื่นได้ในใบงาน
            </p>
          </div>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <StaffPicker
            label="ที่ปรึกษา"
            value={clerkNames(shop).includes(advisor) ? advisor : ""}
            names={clerkNames(shop)}
            onlyListed
            onChange={setAdvisor}
          />
          <div className="sm:col-span-2">
            <DeptCrewEditor lines={laborLines} mechanics={shop.mechanics} contractors={shop.contractors} onChange={setLaborLines} />
          </div>
          <p className="text-xs text-muted sm:col-span-2">
            อยากเปลี่ยนรายชื่อทีมงาน ไปที่หน้า{" "}
            <Link to="/settings" className="font-medium text-accent hover:underline">
              ตั้งค่าอู่
            </Link>
          </p>
        </div>
      </Card>

      <PreQcEditor
        items={preQcItems}
        onChange={(items) => {
          setPreQcTouched(true);
          setPreQcItems(items);
        }}
      />

      <Card className="grid gap-3 p-4">
        <h2 className="font-display text-base font-semibold">ความเสียหาย</h2>
        <DamageTable
          rows={damages}
          partOptions={damagePartOptions(shop.parts)}
          jobType={jobType}
          notes={notes}
          onNotes={setNotes}
          onChange={setDamages}
        />
        <JobAlbum photos={album} onChange={setAlbum} />
        <PhotoUploadPanel slots={uploads} />
      </Card>

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="submit" size="lg" disabled={submitting || photoBusy} className="sm:min-w-48">
          {arrival === "queue" ? "บันทึกนัดคิว" : "บันทึกรับรถ"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            if (!dirty) {
              leaveRef.current = true;
              void navigate({ to: arrival === "queue" ? "/queue" : "/" });
              return;
            }
            playSaveAlert();
            setAskSave(true);
          }}
        >
          ยกเลิก
        </Button>
      </div>
    </form>
    <Dialog open={promptOpen} onOpenChange={(open) => { if (!open) stayHere(); }}>
      <DialogContent
        title="ยังไม่ได้บันทึก"
        onPointerDownOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => event.preventDefault()}
      >
        <p className="text-base font-medium">คีย์งานค้างอยู่ ถ้าออกตอนนี้ข้อมูลจะไม่ถูกบันทึก</p>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <Button type="button" size="lg" disabled={submitting || photoBusy} onClick={() => void saveFromPrompt()}>
            ต้องการบันทึก
          </Button>
          <Button type="button" size="lg" variant="ghost" disabled={submitting} onClick={stayHere}>
            ยกเลิก
          </Button>
        </div>
      </DialogContent>
    </Dialog>
    <BlacklistAlert
      hits={blHits}
      onClose={() => {
        setBlDismissed(intakeKey);
        setBlHits([]);
      }}
    />
    </>
  );
}
