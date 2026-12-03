import { saveMediaFn } from "@/lib/garage";
import { rememberPhotoPreview } from "@/lib/media";
import { compressImageFile, fitPhotoDataUrl } from "@/lib/photos";

export type PhotoTarget = {
  id?: string;
  jobNumber: string;
  plate: string;
  receivedAt?: string;
  appointmentAt?: string;
  createdAt?: string;
  status?: string;
  driveFolderId?: string;
};

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function uploadPhotoDataUrl(dataUrl: string): Promise<string> {
  const body = await fitPhotoDataUrl(dataUrl);
  let last: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const saved = await saveMediaFn({ data: { dataUrl: body } });
      if (!saved?.ref?.startsWith("media:")) throw new Error("ที่เก็บของอู่ไม่รับรูป");
      rememberPhotoPreview(saved.ref, body);
      return saved.ref;
    } catch (err) {
      last = err;
      if (attempt === 0) await wait(600);
    }
  }
  const message = last instanceof Error ? last.message.trim() : "";
  throw new Error(message && message.length < 140 ? message : "อัปรูปขึ้นที่เก็บของอู่ไม่สำเร็จ");
}

export async function publishPhoto(
  file: File,
  job: PhotoTarget | null,
  _fileName?: string,
): Promise<{ ref: string; driveFolderId: string }> {
  const dataUrl = await compressImageFile(file);
  const ref = await uploadPhotoDataUrl(dataUrl);
  return { ref, driveFolderId: job?.driveFolderId || "" };
}

export async function publishDataUrl(dataUrl: string, job: PhotoTarget, _name: string): Promise<{ ref: string; driveFolderId: string }> {
  const folder = job.driveFolderId || "";
  if (dataUrl.startsWith("media:") || dataUrl.startsWith("drive:")) return { ref: dataUrl, driveFolderId: folder };
  if (!dataUrl.startsWith("data:image/")) throw new Error("ไฟล์รูปไม่ถูกต้อง");
  const ref = await uploadPhotoDataUrl(dataUrl);
  return { ref, driveFolderId: folder };
}
