import { Camera, ChevronLeft, ChevronRight, Download, ImagePlus, Images, Share2, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { PhotoLightbox, openStoredInNewTab } from "@/components/photo-lightbox";
import { PhotoUploadPanel, type PhotoUploadSlot } from "@/components/photo-upload-panel";
import { ResolvedImage } from "@/components/resolved-image";
import { albumFolderName, downloadAlbumZip, shareAlbum, type AlbumPhoto } from "@/lib/album";
import { resolveMedia } from "@/lib/media";
import { PhotoLimitNotice } from "@/components/photo-limit-notice";
import { MAX_JOB_PHOTOS, compressForUpload } from "@/lib/photos";
import { roomFor, type PhotoGroup } from "@/lib/photo-limits";
import { usePhotoLimits } from "@/lib/use-photo-limits";
import { beginPhotoUpload, endPhotoUpload, mapPool } from "@/lib/photo-upload-busy";
import { uploadPhotoDataUrl, type PhotoTarget } from "@/lib/publish-photo";
import { dataUrlMime, dataUrlToBytes, downloadBlob, mimeToExt } from "@/lib/zip";
import { cn } from "@/lib/utils";

function toAlbum(photos: string[], plate: string, jobNumber: string, area: string): AlbumPhoto[] {
  return photos.map((src, index) => ({
    src,
    plate,
    jobId: "",
    jobNumber,
    area,
    index: index + 1,
  }));
}

export function AlbumManager({
  photos,
  plate,
  jobNumber,
  target,
  onChange,
  title = "อัลบั้มรูปใบงาน",
  detail,
  area = "อัลบั้ม",
  filePrefix: _filePrefix,
  driveOnly: _driveOnly = false,
  group = "damage",
  groupUsed,
}: {
  photos: string[];
  plate: string;
  jobNumber: string;
  target?: PhotoTarget | null;
  onChange: (photos: string[], driveFolderId?: string) => void;
  title?: string;
  detail?: string;
  area?: string;
  filePrefix?: string;
  driveOnly?: boolean;
  /** กลุ่มจำนวนรูปสูงสุดต่อใบงาน: damage = รูปความเสียหาย (ก่อน/หลังซ่อม) , doc = รูปเอกสาร (เอกสารอะไหล่) */
  group?: PhotoGroup;
  /** จำนวนรูปที่ใบงานนี้ใช้ไปแล้วในกลุ่มนี้ (ทุกอัลบั้มรวมกัน) — ไม่ส่ง = นับเฉพาะอัลบั้มนี้ */
  groupUsed?: number;
}) {
  const limits = usePhotoLimits();
  const groupLimit = limits[group];
  const used = groupUsed ?? photos.length;
  const usedRef = useRef(used);
  usedRef.current = used;
  const limitRef = useRef(groupLimit);
  limitRef.current = groupLimit;
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const photosRef = useRef(photos);
  const folderRef = useRef(target?.driveFolderId || "");
  const filesRef = useRef(new Map<string, File>());
  const queueRef = useRef<PhotoUploadSlot[]>([]);
  photosRef.current = photos;
  folderRef.current = target?.driveFolderId || folderRef.current;
  const [busy, setBusy] = useState(false);
  const [queue, setQueue] = useState<PhotoUploadSlot[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [shown, setShown] = useState(48);
  const current = open != null ? photos[open] : undefined;
  const visible = photos.slice(0, shown);
  queueRef.current = queue;

  useEffect(() => () => {
    for (const slot of queueRef.current) if (slot.preview.startsWith("blob:")) URL.revokeObjectURL(slot.preview);
  }, []);

  function mark(key: string, patch: Partial<PhotoUploadSlot>) {
    setQueue((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  async function uploadOne(file: File, key: string): Promise<string | null> {
    mark(key, { status: "up" });
    try {
      const prepared = await compressForUpload(file);
      mark(key, { preview: prepared.thumb });
      const ref = await uploadPhotoDataUrl(prepared.dataUrl);
      if (!ref.startsWith("media:") && !ref.startsWith("drive:")) throw new Error("ที่เก็บของอู่ไม่รับรูป");
      mark(key, { status: "ok" });
      filesRef.current.delete(key);
      return ref;
    } catch {
      mark(key, { status: "fail" });
      return null;
    }
  }

  async function runSlots(slots: PhotoUploadSlot[]) {
    const added: string[] = [];
    const refs = await mapPool(slots, 3, async (slot) => {
      const file = filesRef.current.get(slot.key);
      return file ? uploadOne(file, slot.key) : null;
    });
    for (const ref of refs) if (ref) added.push(ref);
    if (added.length > 0) onChange([...photosRef.current, ...added], folderRef.current || undefined);
    return { added: added.length, missed: slots.length - added.length };
  }

  async function addFiles(list: FileList | null) {
    if (!list?.length || busy) return;
    const room = Math.min(MAX_JOB_PHOTOS - photosRef.current.length, roomFor(usedRef.current, limitRef.current));
    if (room <= 0) {
      toast.message(`ครบจำนวนแล้ว — ${group === "doc" ? "รูปเอกสาร" : "รูปความเสียหาย"} สูงสุด ${limitRef.current} รูปต่อใบงาน (รูปเดิมยังอยู่ครบ)`);
      return;
    }
    const files = Array.from(list).slice(0, room);
    for (const slot of queueRef.current) if (slot.preview.startsWith("blob:")) URL.revokeObjectURL(slot.preview);
    filesRef.current.clear();
    const slots: PhotoUploadSlot[] = files.map((file) => {
      const key = `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2, 8)}`;
      filesRef.current.set(key, file);
      return { key, preview: "", status: "wait" as const };
    });
    setQueue(slots);
    setBusy(true);
    beginPhotoUpload();
    try {
      const { added, missed } = await runSlots(slots);
      if (missed > 0) toast.error(missed === files.length ? "อัปรูปขึ้นที่เก็บของอู่ไม่สำเร็จ รูปนี้ยังไม่ได้บันทึก" : `อัปไม่สำเร็จ ${missed} รูป รูปที่สำเร็จถูกบันทึกแล้ว กดอัปต่อที่เหลือได้`);
      else if (added > 0) toast.success("อัปโหลดครบแล้ว");
      if (list.length > room) toast.message(`เพิ่มได้อีก ${room} รูป สูงสุด ${limitRef.current} รูปต่อใบงาน — รูปที่เกินไม่ได้อัป`);
    } finally {
      endPhotoUpload();
      setBusy(false);
    }
  }

  async function retryRest() {
    const pending = queueRef.current.filter((slot) => slot.status === "fail" && filesRef.current.has(slot.key));
    if (!pending.length || busy) return;
    setBusy(true);
    beginPhotoUpload();
    try {
      const { added, missed } = await runSlots(pending);
      if (missed > 0) toast.error(`ยังอัปไม่สำเร็จ ${missed} รูป รูปที่สำเร็จถูกบันทึกแล้ว`);
      else if (added > 0) toast.success("อัปโหลดครบแล้ว");
    } finally {
      endPhotoUpload();
      setBusy(false);
    }
  }

  function removeAt(index: number) {
    const next = photos.filter((_, i) => i !== index);
    onChange(next);
    setOpen((value) => {
      if (value == null) return null;
      if (next.length === 0) return null;
      return Math.min(value, next.length - 1);
    });
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="flex items-center gap-2 font-display font-semibold">
            <Images className="size-4" />
            {title}
          </p>
          <p className="mt-1 text-sm text-muted">
            {detail ??
              `${photos.length} รูปในอัลบั้มนี้ · ${plate || "ยังไม่ระบุทะเบียน"}${jobNumber ? ` · ${jobNumber}` : ""} · เก็บกับใบงานในที่เก็บของอู่ ไม่ได้อยู่บน Google Drive`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" disabled={busy || photos.length >= MAX_JOB_PHOTOS || roomFor(used, groupLimit) <= 0} onClick={() => cameraRef.current?.click()}>
            <Camera className="size-3.5" />
            ถ่ายรูป
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={busy || photos.length >= MAX_JOB_PHOTOS || roomFor(used, groupLimit) <= 0} onClick={() => fileRef.current?.click()}>
            <ImagePlus className="size-3.5" />
            เพิ่มรูป
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={photos.length === 0 || busy}
            onClick={() => {
              void shareAlbum(toAlbum(photos, plate, jobNumber, area), `อัลบั้ม ${plate}`).then((result) => {
                if (result === "shared") toast.success("เปิดหน้าต่างแชร์แล้ว");
                else if (result === "fallback") {
                  downloadAlbumZip(toAlbum(photos, plate, jobNumber, area), `${albumFolderName(plate)}.zip`);
                  toast.success("โหลด ZIP ของใบงานนี้แล้ว");
                }
              });
            }}
          >
            <Share2 className="size-3.5" />
            แชร์
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={photos.length === 0 || busy}
            onClick={() => {
              downloadAlbumZip(toAlbum(photos, plate, jobNumber, area), `${albumFolderName(plate)}_${jobNumber || "job"}.zip`);
              toast.success("เซฟอัลบั้มลงเครื่องแล้ว");
            }}
          >
            <Download className="size-3.5" />
            เซฟลงเครื่อง
          </Button>
        </div>
      </div>

      <p className="text-xs text-muted" data-photo-count={group}>
        {group === "doc" ? "รูปเอกสาร" : "รูปความเสียหาย"}ของใบงานนี้ {used}/{groupLimit} รูป
      </p>
      <PhotoLimitNotice group={group} used={used} limit={groupLimit} />
      <PhotoUploadPanel slots={queue} onRetry={(key) => void retryRest()} onRetryRest={() => void retryRest()} />

      {photos.length === 0 ? (
        <p className="rounded-lg bg-surface-2 px-3 py-6 text-center text-sm text-muted">ยังไม่มีรูป ถ่ายหรือเลือกหลายรูปพร้อมกันได้</p>
      ) : (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-8">
          {visible.map((src, index) => (
            <li key={`${index}-${src.slice(-16)}`} className="relative">
              <button
                type="button"
                className="block aspect-square w-full overflow-hidden rounded-lg bg-surface-2 shadow-border"
                onClick={() => setOpen(index)}
                aria-label={`ดูรูป ${index + 1}`}
              >
                <ResolvedImage src={src} alt={`รูป ${index + 1}`} className="size-full object-cover object-center" />
              </button>
              <button
                type="button"
                className="absolute bottom-1 left-1 rounded bg-primary/80 px-1.5 py-0.5 text-[10px] text-primary-foreground"
                onClick={() => openStoredInNewTab(src)}
              >
                แท็บใหม่
              </button>
              <button
                type="button"
                className="absolute top-1 right-1 rounded-full bg-primary/80 p-1 text-primary-foreground"
                aria-label={`ลบรูป ${index + 1}`}
                onClick={() => removeAt(index)}
              >
                <Trash2 className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {photos.length > shown ? (
        <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => setShown((count) => count + 48)}>
          แสดงเพิ่ม ({photos.length - shown} รูป)
        </Button>
      ) : null}

      <PhotoLightbox
        open={current != null}
        src={current ?? ""}
        alt={current ? `${plate} · รูป ${(open ?? 0) + 1}/${photos.length}` : "รูป"}
        onClose={() => setOpen(null)}
      >
        {current && open != null ? (
          <>
            <Button type="button" size="sm" variant="secondary" onClick={() => setOpen((open + photos.length - 1) % photos.length)}>
              <ChevronLeft className="size-3.5" />
              ก่อนหน้า
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => setOpen((open + 1) % photos.length)}>
              ถัดไป
              <ChevronRight className="size-3.5" />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                void resolveMedia(current).then((src) => {
                  const mime = dataUrlMime(src);
                  downloadBlob(
                    `${albumFolderName(plate)}_${open + 1}.${mimeToExt(mime)}`,
                    new Blob([dataUrlToBytes(src)], { type: mime }),
                  );
                  toast.success("บันทึกรูปแล้ว");
                });
              }}
            >
              <Download className="size-3.5" />
              เซฟรูปนี้
            </Button>
            <Button type="button" size="sm" variant="ghost" className="text-danger" onClick={() => removeAt(open)}>
              <Trash2 className="size-3.5" />
              ลบรูปนี้
            </Button>
          </>
        ) : null}
      </PhotoLightbox>

      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className={cn("hidden")}
        onChange={(e) => {
          void addFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          void addFiles(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}
