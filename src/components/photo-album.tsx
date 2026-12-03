import { Download, Images, Share2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PhotoLightbox, openStoredInNewTab } from "@/components/photo-lightbox";
import {
  albumFolderName,
  canShareFiles,
  collectAllPhotos,
  collectPlatePhotos,
  downloadAlbumZip,
  shareAlbum,
  type AlbumPhoto,
} from "@/lib/album";
import { ResolvedImage } from "@/components/resolved-image";
import { resolveMedia } from "@/lib/media";
import { downloadBlob, dataUrlMime, dataUrlToBytes, mimeToExt } from "@/lib/zip";
import type { Job } from "@/lib/types";
import { cn } from "@/lib/utils";

async function runExport(photos: AlbumPhoto[], plate: string, mode: "share" | "zip") {
  if (photos.length === 0) {
    toast.message("ยังไม่มีรูปในทะเบียนนี้");
    return;
  }
  const title = `อัลบั้มรูป ทะเบียน ${plate}`;
  if (mode === "share") {
    const result = await shareAlbum(photos, title);
    if (result === "shared") toast.success("เปิดหน้าต่างแชร์แล้ว — บันทึกลงรูปภาพหรือส่งไลน์ได้");
    else if (result === "cancel") return;
    else {
      downloadAlbumZip(photos, `${albumFolderName(plate)}.zip`);
      toast.success("เครื่องนี้แชร์รูปตรงไม่ได้ — โหลดเป็นโฟลเดอร์ ZIP ให้แล้ว");
    }
    return;
  }
  downloadAlbumZip(photos, `${albumFolderName(plate)}.zip`);
  toast.success("เซฟอัลบั้มลงเครื่องแล้ว");
}

export function PlateAlbum({
  jobs,
  plate,
  className,
  scope = "plate",
}: {
  jobs: Job[];
  plate: string;
  className?: string;
  scope?: "plate" | "job";
}) {
  const photos = useMemo(() => collectPlatePhotos(jobs, plate), [jobs, plate]);
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const shareOk = canShareFiles();
  const jobCount = new Set(photos.map((p) => p.jobId)).size;

  async function go(mode: "share" | "zip") {
    setBusy(true);
    try {
      await runExport(photos, plate, mode);
    } finally {
      setBusy(false);
    }
  }

  const current = open != null ? photos[open] : undefined;

  return (
    <Card className={cn("grid gap-3 p-4", className)}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="flex items-center gap-2 font-display font-semibold">
            <Images className="size-4" />
            {scope === "job" ? "อัลบั้มรูปใบงานนี้" : "อัลบั้มรูปทะเบียนนี้"}
          </p>
          <p className="mt-1 text-sm text-muted">
            {photos.length === 0
              ? scope === "job"
                ? "รูปของใบงานนี้เท่านั้น ไม่รวมใบงานอื่นแม้ทะเบียนหรือลูกค้าเดียวกัน"
                : "ถ่ายรูปจุดเสียหายด้านล่าง แล้วส่งออกเป็นอัลบั้มได้"
              : scope === "job"
                ? `${photos.length} รูปในใบงานนี้ · ไม่ปนกับใบงานอื่น`
                : `${photos.length} รูป · ${jobCount} ใบงาน · แชร์หรือเซฟลงเครื่องได้`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy || photos.length === 0} onClick={() => void go("share")}>
            <Share2 className="size-3.5" />
            {shareOk ? "แชร์อัลบั้ม" : "แชร์ / เซฟ"}
          </Button>
          <Button size="sm" variant="secondary" disabled={busy || photos.length === 0} onClick={() => void go("zip")}>
            <Download className="size-3.5" />
            เซฟลงเครื่อง
          </Button>
        </div>
      </div>
      {photos.length > 0 ? (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-8">
          {photos.map((p, i) => (
            <li key={`${p.jobId}-${p.area}-${i}`} className="relative">
              <button
                type="button"
                onClick={() => setOpen(i)}
                className="block aspect-square w-full overflow-hidden rounded-lg bg-surface-2 shadow-border"
                aria-label={`ดูรูป ${p.area}`}
              >
                <ResolvedImage src={p.src} alt={`${p.area} ${p.index}`} className="size-full object-cover object-center" />
              </button>
              <button
                type="button"
                className="absolute bottom-1 left-1 rounded bg-primary/80 px-1.5 py-0.5 text-[10px] text-primary-foreground"
                onClick={() => openStoredInNewTab(p.src)}
              >
                แท็บใหม่
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <PhotoLightbox
        open={current != null}
        src={current?.src ?? ""}
        alt={current ? `${plate} · ${current.area}` : "รูป"}
        onClose={() => setOpen(null)}
      >
        {current ? (
          <>
            <Button
              size="sm"
              onClick={() => {
                void resolveMedia(current.src).then((src) =>
                  shareAlbum([{ ...current, src }], `รูป ${plate} ${current.area}`).then((r) => {
                    if (r === "shared") toast.success("เปิดหน้าต่างแชร์แล้ว");
                    else if (r === "fallback") {
                      const mime = dataUrlMime(src);
                      downloadBlob(
                        `${albumFolderName(plate)}_${current.area}.${mimeToExt(mime)}`,
                        new Blob([dataUrlToBytes(src)], { type: mime }),
                      );
                      toast.success("บันทึกรูปแล้ว");
                    }
                  }),
                );
              }}
            >
              <Share2 className="size-3.5" />
              แชร์รูปนี้
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                void resolveMedia(current.src).then((src) => {
                  const mime = dataUrlMime(src);
                  downloadBlob(
                    `${albumFolderName(plate)}_${current.area}.${mimeToExt(mime)}`,
                    new Blob([dataUrlToBytes(src)], { type: mime }),
                  );
                  toast.success("บันทึกรูปแล้ว");
                });
              }}
            >
              <Download className="size-3.5" />
              เซฟรูปนี้
            </Button>
          </>
        ) : null}
      </PhotoLightbox>
    </Card>
  );
}

export function exportAllAlbums(jobs: Job[]) {
  const photos = collectAllPhotos(jobs);
  if (photos.length === 0) {
    toast.message("ยังไม่มีรูปในงาน");
    return;
  }
  downloadAlbumZip(photos, `อัลบั้มรูปอู่พร้อม.zip`, true);
  toast.success("ดาวน์โหลดอัลบั้มทุกทะเบียนแล้ว — แตก ZIP จะได้โฟลเดอร์ตามป้าย");
}
