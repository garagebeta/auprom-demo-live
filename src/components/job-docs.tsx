import { Camera, ChevronLeft, ChevronRight, Download, FileText, ImagePlus, Paperclip, Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ResolvedImage } from "@/components/resolved-image";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { PhotoLightbox, openStoredInNewTab } from "@/components/photo-lightbox";
import { PhotoUploadPanel, type PhotoUploadSlot } from "@/components/photo-upload-panel";
import { albumFolderName, downloadAlbumZip, shareAlbum, type AlbumPhoto } from "@/lib/album";
import {
  encodeDocFile,
  isImageDoc,
  jobDocs,
  makeJobDoc,
} from "@/lib/docs";
import { todayIso } from "@/lib/format";
import { PhotoLimitNotice } from "@/components/photo-limit-notice";
import { compressForUpload } from "@/lib/photos";
import { docPhotoCount, roomFor } from "@/lib/photo-limits";
import { usePhotoLimits } from "@/lib/use-photo-limits";
import { beginPhotoUpload, endPhotoUpload, mapPool } from "@/lib/photo-upload-busy";
import { uploadPhotoDataUrl } from "@/lib/publish-photo";
import type { Job, JobDocument } from "@/lib/types";

function toAlbum(docs: JobDocument[], plate: string, jobNumber: string): AlbumPhoto[] {
  return docs.filter(isImageDoc).map((doc, index) => ({
    src: doc.dataUrl,
    plate,
    jobId: "",
    jobNumber,
    area: doc.name.replace(/\.[^.]+$/, "") || doc.name,
    index: index + 1,
  }));
}

export function JobDocs({
  job,
  onChange,
  onNote,
}: {
  job: Job;
  onChange: (docs: JobDocument[], driveFolderId?: string) => void;
  onNote?: (docsNote: string) => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [queue, setQueue] = useState<PhotoUploadSlot[]>([]);
  const cameraRef = useRef<HTMLInputElement>(null);
  const imageRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const filesRef = useRef(new Map<string, File>());
  const docsRef = useRef(job.docs ?? []);
  const queueRef = useRef(queue);
  docsRef.current = job.docs ?? [];
  queueRef.current = queue;
  const all = jobDocs(job);
  const limits = usePhotoLimits();
  const docUsed = docPhotoCount(job);
  const docRoom = roomFor(docUsed, limits.doc);
  const docRoomRef = useRef(docRoom);
  docRoomRef.current = docRoom;

  useEffect(() => () => {
    for (const slot of queueRef.current) if (slot.preview.startsWith("blob:")) URL.revokeObjectURL(slot.preview);
  }, []);

  function mark(key: string, status: PhotoUploadSlot["status"]) {
    setQueue((rows) => rows.map((row) => (row.key === key ? { ...row, status } : row)));
  }

  async function storeFile(file: File, key: string): Promise<JobDocument | null> {
    mark(key, "up");
    try {
      if ((file.type || "").startsWith("image/")) {
        const prepared = await compressForUpload(file);
        mark(key, "up");
        setQueue((rows) => rows.map((row) => (row.key === key ? { ...row, preview: prepared.thumb } : row)));
        const ref = await uploadPhotoDataUrl(prepared.dataUrl);
        if (!ref.startsWith("media:") && !ref.startsWith("drive:")) throw new Error("อัปรูปขึ้นที่เก็บของอู่ไม่สำเร็จ");
        mark(key, "ok");
        filesRef.current.delete(key);
        return makeJobDoc("other", { name: file.name || "รูปเอกสาร", dataUrl: ref, mime: "image/jpeg" }, todayIso());
      }
      const encoded = await encodeDocFile(file);
      mark(key, "ok");
      filesRef.current.delete(key);
      return makeJobDoc("other", encoded, todayIso());
    } catch {
      mark(key, "fail");
      return null;
    }
  }

  async function runSlots(slots: PhotoUploadSlot[]) {
    const next: JobDocument[] = [];
    const savedRows = await mapPool(slots, 3, async (slot) => {
      const file = filesRef.current.get(slot.key);
      return file ? storeFile(file, slot.key) : null;
    });
    for (const saved of savedRows) if (saved) next.push(saved);
    if (next.length) onChange([...(docsRef.current ?? []), ...next], job.driveFolderId || undefined);
    return { added: next.length, missed: slots.length - next.length };
  }

  async function addFiles(files: FileList | null) {
    if (!files?.length || busy) return;
    const room = 80 - all.length;
    if (room <= 0) {
      toast.message("อัลบั้มเอกสารครบ 80 ไฟล์แล้ว");
      return;
    }
    // จำนวนรูปเอกสารสูงสุดต่อใบงานใช้กับ "รูป" เท่านั้น (PDF ไม่นับ) — รูปที่เกินจะไม่ถูกอัป ส่วนรูปเดิมไม่ถูกแตะ
    const picked = Array.from(files);
    const isPic = (f: File) => (f.type || "").startsWith("image/");
    const pics = picked.filter(isPic);
    const others = picked.filter((f) => !isPic(f));
    const allowedPics = pics.slice(0, docRoomRef.current);
    if (pics.length > 0 && allowedPics.length === 0 && others.length === 0) {
      toast.message(`ครบจำนวนแล้ว — รูปเอกสารสูงสุด ${limits.doc} รูปต่อใบงาน (รูปเดิมยังอยู่ครบ)`);
      return;
    }
    if (pics.length > allowedPics.length) toast.message(`เพิ่มได้อีก ${allowedPics.length} รูป สูงสุด ${limits.doc} รูปต่อใบงาน — รูปที่เกินไม่ได้อัป`);
    const list = [...allowedPics, ...others].slice(0, room);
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
      if (missed > 0) toast.error(`อัปไม่สำเร็จ ${missed} ไฟล์ ไฟล์ที่สำเร็จถูกบันทึกแล้ว กดอัปต่อที่เหลือได้`);
      else if (added > 0) toast.success("อัปโหลดครบแล้ว");
      if (picked.length > list.length && room < picked.length) toast.message(`เพิ่มได้อีก ${room} ไฟล์`);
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
      if (missed > 0) toast.error(`ยังอัปไม่สำเร็จ ${missed} ไฟล์`);
      else if (added > 0) toast.success("อัปโหลดครบแล้ว");
    } finally {
      endPhotoUpload();
      setBusy(false);
    }
  }

  function renameAt(index: number, name: string) {
    const trimmed = name.trim();
    const currentDoc = all[index];
    if (!currentDoc || !trimmed || trimmed === currentDoc.name) return;
    onChange(all.map((doc, i) => (i === index ? { ...doc, name: trimmed } : doc)));
    toast.success("แก้ชื่อเอกสารแล้ว");
  }

  function removeAt(index: number) {
    const next = all.filter((_, i) => i !== index);
    onChange(next);
    setOpen((value) => {
      if (value == null) return null;
      if (next.length === 0) return null;
      return Math.min(value, next.length - 1);
    });
  }

  const current = open != null ? all[open] : undefined;
  const pictures = toAlbum(all, job.plate, job.jobNumber);

  return (
    <Card className="grid gap-4 p-5">
      <div>
        <h2 className="font-display font-semibold">เอกสารทะเบียน {job.plate}</h2>
        <p className="mt-1 text-sm text-muted">
          รวมทุกรายการเป็นอัลบั้มเดียว แชร์ได้ รูปถูกบันทึกกับใบงานในที่เก็บของอู่
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="secondary" disabled={pictures.length === 0} onClick={() => {
          void shareAlbum(pictures, `เอกสาร ${job.plate}`).then((result) => {
            if (result === "shared") toast.success("เปิดหน้าต่างแชร์แล้ว");
            else if (result === "fallback") {
              downloadAlbumZip(pictures, `${albumFolderName(job.plate)}_เอกสาร.zip`);
              toast.success("โหลดอัลบั้มเอกสารแล้ว");
            }
          });
        }}>
          <Share2 className="size-3.5" />
          แชร์อัลบั้ม
        </Button>
        <Button type="button" size="sm" variant="secondary" disabled={pictures.length === 0} onClick={() => {
          downloadAlbumZip(pictures, `${albumFolderName(job.plate)}_เอกสาร_${job.jobNumber}.zip`);
          toast.success("เซฟอัลบั้มลงเครื่องแล้ว");
        }}>
          <Download className="size-3.5" />
          เซฟลงเครื่อง
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" size="sm" disabled={busy || all.length >= 80 || docRoom <= 0} onClick={() => cameraRef.current?.click()}>
          <Camera className="size-4" />
          ถ่ายเอกสาร
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={busy || all.length >= 80 || docRoom <= 0} onClick={() => imageRef.current?.click()}>
          <ImagePlus className="size-4" />
          คลังรูป
        </Button>
        <Button type="button" variant="secondary" size="sm" disabled={busy || all.length >= 80} onClick={() => fileRef.current?.click()}>
          <Paperclip className="size-4" />
          อัปโหลดเอกสาร
        </Button>
      </div>
      <p className="text-xs text-muted" data-photo-count="doc">
        รูปเอกสารของใบงานนี้ {docUsed}/{limits.doc} รูป (รวมรูปเอกสารอะไหล่ · PDF ไม่นับ)
      </p>
      <PhotoLimitNotice group="doc" used={docUsed} limit={limits.doc} />
      <PhotoUploadPanel slots={queue} onRetry={() => void retryRest()} onRetryRest={() => void retryRest()} />

      {all.length === 0 ? (
        <p className="rounded-lg bg-surface-2 px-3 py-6 text-center text-sm text-muted">ยังไม่มีเอกสาร ถ่ายหรือเลือกหลายไฟล์พร้อมกันได้</p>
      ) : (
        <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6">
          {all.map((doc, index) => (
            <li key={doc.id} className="relative">
              <button
                type="button"
                className="block aspect-square w-full overflow-hidden rounded-lg bg-surface-2 shadow-border"
                onClick={() => setOpen(index)}
                aria-label={`ดู ${doc.name}`}
              >
                {isImageDoc(doc) ? (
                  <ResolvedImage src={doc.dataUrl} alt={doc.name} className="size-full object-cover object-center" />
                ) : (
                  <span className="grid size-full place-items-center text-muted">
                    <FileText className="size-5" />
                  </span>
                )}
              </button>
              <button
                type="button"
                className="absolute top-1 left-1 rounded bg-primary/80 px-1.5 py-0.5 text-[10px] text-primary-foreground"
                onClick={() => openStoredInNewTab(doc.dataUrl)}
              >
                แท็บใหม่
              </button>
              <p className="mt-1 truncate text-xs text-muted">{doc.name}</p>
            </li>
          ))}
        </ul>
      )}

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
        ref={imageRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          void addFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={fileRef}
        type="file"
        accept="image/*,application/pdf,.pdf"
        multiple
        className="hidden"
        onChange={(e) => {
          void addFiles(e.target.files);
          e.target.value = "";
        }}
      />

      <PhotoLightbox
        open={current != null && isImageDoc(current)}
        src={current?.dataUrl ?? ""}
        alt={current?.name ?? "เอกสาร"}
        onClose={() => setOpen(null)}
      >
        {current && open != null && isImageDoc(current) ? (
          <>
            <Button type="button" size="sm" variant="secondary" onClick={() => setOpen((open + all.length - 1) % all.length)}>
              <ChevronLeft className="size-3.5" />
              ก่อนหน้า
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => setOpen((open + 1) % all.length)}>
              ถัดไป
              <ChevronRight className="size-3.5" />
            </Button>
            <NameField name={current.name} onSave={(name) => renameAt(open, name)} />
            <Button type="button" size="sm" variant="ghost" className="text-danger" onClick={() => removeAt(open)}>
              ลบรูปนี้
            </Button>
          </>
        ) : null}
      </PhotoLightbox>
      <Dialog open={current != null && !isImageDoc(current)} onOpenChange={(v) => !v && setOpen(null)}>
        <DialogContent title={current ? current.name : "เอกสาร"} className="w-[min(calc(100%-1.5rem),32rem)]">
          {current && open != null && !isImageDoc(current) ? (
            <div className="grid gap-3">
              <p className="rounded-lg bg-surface-2 px-3 py-8 text-center text-sm">{current.name}</p>
              <NameField name={current.name} onSave={(name) => renameAt(open, name)} />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => openStoredInNewTab(current.dataUrl)}
                >
                  เปิดแท็บใหม่
                </Button>
                <Button type="button" size="sm" variant="ghost" className="text-danger" onClick={() => removeAt(open)}>
                  ลบเอกสารนี้
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
      <label className="grid gap-2">
        <span className="text-lg font-semibold text-black">หมายเหตุเอกสารทะเบียน</span>
        <textarea
          value={job.docsNote || ""}
          rows={3}
          onChange={(event) => onNote?.(event.target.value)}
          placeholder="พิมพ์หมายเหตุเอกสาร"
          className="min-h-24 w-full rounded-lg border border-black bg-white px-3 py-2 text-xl leading-snug font-semibold text-black"
        />
      </label>
    </Card>
  );
}

function NameField({ name, onSave }: { name: string; onSave: (name: string) => void }) {
  const [text, setText] = useState(name);
  useEffect(() => setText(name), [name]);
  return (
    <form
      className="flex min-w-0 flex-1 items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(text);
      }}
    >
      <Input value={text} onChange={(event) => setText(event.target.value)} aria-label="ชื่อเอกสาร" />
      <Button type="submit" size="sm" variant="secondary">แก้ชื่อ</Button>
    </form>
  );
}