import { Camera, ImagePlus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PhotoUploadPanel, type PhotoUploadSlot } from "@/components/photo-upload-panel";
import { compressForUpload, MAX_PHOTOS_PER_DAMAGE } from "@/lib/photos";
import { beginPhotoUpload, endPhotoUpload, mapPool } from "@/lib/photo-upload-busy";
import { ResolvedImage } from "@/components/resolved-image";
import { cn } from "@/lib/utils";

export function PhotoPicker({
  photos,
  onChange,
  max = MAX_PHOTOS_PER_DAMAGE,
  className,
}: {
  photos: string[];
  onChange: (photos: string[]) => void;
  max?: number;
  className?: string;
}) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const photosRef = useRef(photos);
  const filesRef = useRef(new Map<string, File>());
  const queueRef = useRef<PhotoUploadSlot[]>([]);
  photosRef.current = photos;
  const [busy, setBusy] = useState(false);
  const [queue, setQueue] = useState<PhotoUploadSlot[]>([]);
  queueRef.current = queue;

  useEffect(() => () => {
    for (const slot of queueRef.current) if (slot.preview.startsWith("blob:")) URL.revokeObjectURL(slot.preview);
  }, []);

  function mark(key: string, status: PhotoUploadSlot["status"]) {
    setQueue((rows) => rows.map((row) => (row.key === key ? { ...row, status } : row)));
  }

  async function compressOne(file: File, key: string): Promise<string | null> {
    mark(key, "up");
    try {
      const prepared = await compressForUpload(file);
      setQueue((rows) => rows.map((row) => (row.key === key ? { ...row, preview: prepared.thumb, status: "ok" } : row)));
      filesRef.current.delete(key);
      return prepared.dataUrl;
    } catch {
      mark(key, "fail");
      return null;
    }
  }

  async function runSlots(slots: PhotoUploadSlot[]) {
    const next: string[] = [];
    const urls = await mapPool(slots, 3, async (slot) => {
      const file = filesRef.current.get(slot.key);
      return file ? compressOne(file, slot.key) : null;
    });
    for (const url of urls) if (url) next.push(url);
    if (next.length) onChange([...photosRef.current, ...next]);
    return { added: next.length, missed: slots.length - next.length };
  }

  async function addFiles(files: FileList | null) {
    if (!files?.length || busy) return;
    const room = max - photosRef.current.length;
    if (room <= 0) {
      toast.message("ครบจำนวนแล้ว — เพิ่มรูปไม่ได้ (รูปเดิมยังอยู่ครบ)");
      return;
    }
    const list = Array.from(files).slice(0, room);
    for (const slot of queueRef.current) if (slot.preview.startsWith("blob:")) URL.revokeObjectURL(slot.preview);
    filesRef.current.clear();
    const slots: PhotoUploadSlot[] = list.map((file) => {
      const key = `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2, 8)}`;
      filesRef.current.set(key, file);
      return { key, preview: "", status: "wait" as const };
    });
    setQueue(slots);
    setBusy(true);
    beginPhotoUpload();
    try {
      const { added, missed } = await runSlots(slots);
      if (missed > 0) toast.error(`เตรียมรูปไม่สำเร็จ ${missed} รูป`);
      else if (added > 0) toast.success("อัปโหลดครบแล้ว");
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
      const { missed, added } = await runSlots(pending);
      if (missed > 0) toast.error(`ยังไม่สำเร็จ ${missed} รูป`);
      else if (added > 0) toast.success("อัปโหลดครบแล้ว");
    } finally {
      endPhotoUpload();
      setBusy(false);
    }
  }

  return (
    <div className={cn("grid gap-2", className)}>
      <PhotoUploadPanel slots={queue} onRetry={() => void retryRest()} onRetryRest={() => void retryRest()} />
      <div className="flex flex-wrap gap-2">
        {photos.map((src, i) => (
          <div
            key={`${i}-${src.slice(-12)}`}
            className="relative size-20 overflow-hidden rounded-lg bg-surface-2 shadow-border"
          >
            <ResolvedImage
              src={src}
              alt={`รูปความเสียหาย ${i + 1}`}
              className="size-full object-cover outline outline-1 -outline-offset-1 outline-fg/10"
            />
            <button
              type="button"
              className="absolute top-1 right-1 rounded-full bg-primary/80 p-1 text-primary-foreground"
              onClick={() => onChange(photos.filter((_, idx) => idx !== i))}
              aria-label="ลบรูป"
            >
              <X className="size-3" />
            </button>
          </div>
        ))}
        {photos.length < max ? (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => cameraRef.current?.click()}
              className="flex size-20 flex-col items-center justify-center gap-1 rounded-lg bg-surface-2 text-muted shadow-border hover:text-foreground"
            >
              <Camera className="size-5" />
              <span className="text-[11px]">ถ่ายรูป</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
              className="flex size-20 flex-col items-center justify-center gap-1 rounded-lg bg-surface-2 text-muted shadow-border hover:text-foreground"
            >
              <ImagePlus className="size-5" />
              <span className="text-[11px]">คลังรูป</span>
            </button>
          </>
        ) : null}
      </div>
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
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
