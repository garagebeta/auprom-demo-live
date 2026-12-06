import { createFileRoute, Link } from "@tanstack/react-router";
import { FileText, Images, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { AlbumManager } from "@/components/album-manager";
import { damageAlbum } from "@/components/damage-fields";
import { PhotoLightbox, openStoredInNewTab } from "@/components/photo-lightbox";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ResolvedImage } from "@/components/resolved-image";
import { isImageDoc, jobDocs } from "@/lib/docs";
import { useGarage } from "@/lib/store";
import type { JobDocument } from "@/lib/types";
import { cn } from "@/lib/utils";
import { MAX_JOB_PHOTOS } from "@/lib/photos";
import { damagePhotoCount } from "@/lib/photo-limits";

export const Route = createFileRoute("/albums")({ component: AlbumsPage });

function DocAlbum({ docs }: { docs: JobDocument[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const images = docs.filter(isImageDoc);
  const current = images.find((doc) => doc.id === openId) ?? null;
  const index = current ? images.findIndex((doc) => doc.id === current.id) : -1;

  return (
    <div className="grid gap-2">
      <p className="font-medium">เอกสารทะเบียน</p>
      {docs.length === 0 ? (
        <p className="text-sm text-muted">ยังไม่มีเอกสารในใบงานนี้</p>
      ) : (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-8">
          {docs.map((doc) => (
            <li key={doc.id}>
              <button
                type="button"
                className="block aspect-square w-full overflow-hidden rounded-lg bg-surface-2 shadow-border"
                aria-label={`ดู ${doc.name}`}
                onClick={() => {
                  if (isImageDoc(doc)) {
                    setOpenId(doc.id);
                    return;
                  }
                  void openStoredInNewTab(doc.dataUrl);
                }}
              >
                {isImageDoc(doc) ? (
                  <ResolvedImage src={doc.dataUrl} alt={doc.name} className="size-full object-cover object-center" />
                ) : (
                  <span className="grid size-full place-items-center text-muted">
                    <FileText className="size-5" />
                  </span>
                )}
              </button>
              <p className="mt-1 truncate text-xs text-muted">{doc.name}</p>
              <button
                type="button"
                className="text-xs font-medium text-accent"
                onClick={() => openStoredInNewTab(doc.dataUrl)}
              >
                เปิดแท็บใหม่
              </button>
            </li>
          ))}
        </ul>
      )}
      <PhotoLightbox
        open={current != null}
        src={current?.dataUrl ?? ""}
        alt={current?.name ?? "เอกสาร"}
        onClose={() => setOpenId(null)}
      >
        {current && index >= 0 ? (
          <>
            <Button type="button" size="sm" variant="secondary" onClick={() => setOpenId(images[(index + images.length - 1) % images.length]?.id ?? null)}>
              ก่อนหน้า
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => setOpenId(images[(index + 1) % images.length]?.id ?? null)}>
              ถัดไป
            </Button>
          </>
        ) : null}
      </PhotoLightbox>
    </div>
  );
}

function AlbumsPage() {
  const jobs = useGarage((s) => s.jobs);
  const customers = useGarage((s) => s.customers);
  const updateJob = useGarage((s) => s.updateJob);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState("");

  const rows = useMemo(() => {
    const query = q.trim().toLowerCase();
    return jobs
      .map((job) => {
        const customer = customers.find((row) => row.id === job.customerId);
        const photos = damageAlbum(job);
        const docs = jobDocs(job);
        return { job, customer, photos, docs };
      })
      .filter((row) => {
        if (!query) return true;
        const hay = [row.job.plate, row.job.jobNumber, row.job.brand, row.job.model, row.customer?.name, row.customer?.phone, ...row.docs.map((doc) => doc.name)]
          .join(" ")
          .toLowerCase();
        return hay.includes(query);
      })
      .sort((a, b) => (b.job.updatedAt || "").localeCompare(a.job.updatedAt || ""));
  }, [jobs, customers, q]);

  const current = rows.find((row) => row.job.id === selected) ?? rows[0];

  return (
    <div className="grid gap-4">
      <div>
        <h1 className="font-display text-2xl font-semibold">อัลบั้มภาพ</h1>
        <p className="mt-1 text-sm text-muted">แต่ละใบงานมีอัลบั้มของตัวเอง แม้ทะเบียนหรือลูกค้าเดียวกันก็ไม่ปนกัน สูงสุด 50 รูป</p>
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="ค้นหาทะเบียน เลขใบงาน หรือชื่อลูกค้า"
          className="pl-9"
        />
      </div>
      {rows.length === 0 ? (
        <Card className="p-6 text-center text-sm text-muted">ไม่พบใบงาน</Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
          <ul className="grid max-h-[70vh] content-start gap-2 overflow-auto">
            {rows.map((row) => (
              <li key={row.job.id}>
                <button
                  type="button"
                  onClick={() => setSelected(row.job.id)}
                  className={cn(
                    "grid w-full grid-cols-[3.25rem_minmax(0,1fr)] gap-2 rounded-xl p-2 text-left shadow-border",
                    current?.job.id === row.job.id ? "bg-primary text-primary-foreground" : "bg-surface",
                  )}
                >
                  <span className="grid size-12 place-items-center overflow-hidden rounded-lg bg-surface-2">
                    {row.photos[0] ? (
                      <ResolvedImage src={row.photos[0]} alt="" className="size-full object-cover object-center" />
                    ) : (
                      <Images className="size-4 text-muted" />
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{row.job.plate || "ไม่มีทะเบียน"}</span>
                    <span className={cn("block truncate text-xs", current?.job.id === row.job.id ? "text-primary-foreground/80" : "text-muted")}>
                      {row.job.jobNumber} · {row.photos.length} รูป · {row.docs.length} เอกสาร
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {current ? (
            <Card className="grid gap-3 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <p className="font-display text-lg font-semibold">{current.job.plate}</p>
                  <p className="text-sm text-muted">
                    {current.job.jobNumber}
                    {current.customer ? ` · ${current.customer.name}` : ""}
                    {` · ${current.job.brand} ${current.job.model}`.trim()}
                  </p>
                </div>
                <Link to="/jobs/$jobId" params={{ jobId: current.job.id }} className="text-sm font-medium text-accent hover:underline">
                  เปิดใบงาน
                </Link>
              </div>
              <AlbumManager
                group="damage"
                groupUsed={damagePhotoCount(current.job)}
                photos={current.photos}
                plate={current.job.plate}
                jobNumber={current.job.jobNumber}
                target={{
                  id: current.job.id,
                  jobNumber: current.job.jobNumber,
                  plate: current.job.plate,
                  receivedAt: current.job.receivedAt,
                  appointmentAt: current.job.appointmentAt,
                  createdAt: current.job.createdAt,
                  status: current.job.status,
                  driveFolderId: current.job.driveFolderId,
                }}
                onChange={(photos, driveFolderId) =>
                  updateJob(current.job.id, {
                    album: photos.slice(0, MAX_JOB_PHOTOS),
                    driveFolderId: driveFolderId || current.job.driveFolderId,
                    damages: current.job.damages.map((row) => ({ ...row, photos: [] })),
                  })
                }
              />
              <DocAlbum docs={current.docs} />
            </Card>
          ) : null}
        </div>
      )}
    </div>
  );
}
