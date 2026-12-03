import { compressImageFile } from "./photos";
import type { DocKind, Job, JobDocument } from "./types";
import { createId } from "./utils";

export const MAX_DOCS_PER_KIND = 40;
export const MAX_PDF_BYTES = 4_500_000;

export function jobDocs(job: Job): JobDocument[] {
  return Array.isArray(job.docs) ? job.docs : [];
}

export function docsOfKind(job: Job, kind: DocKind): JobDocument[] {
  return jobDocs(job).filter((d) => d.kind === kind);
}

export function isImageDoc(doc: JobDocument): boolean {
  return doc.mime.startsWith("image/");
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("อ่านไฟล์ไม่ได้"));
    reader.readAsDataURL(file);
  });
}

export async function encodeDocFile(file: File): Promise<Pick<JobDocument, "name" | "dataUrl" | "mime">> {
  const mime = file.type || "application/octet-stream";
  if (mime.startsWith("image/")) {
    const dataUrl = await compressImageFile(file);
    return { name: file.name || "รูปเอกสาร", dataUrl, mime: "image/jpeg" };
  }
  if (mime === "application/pdf") {
    if (file.size > MAX_PDF_BYTES) {
      throw new Error("ไฟล์ PDF ใหญ่เกิน 4.5 MB");
    }
    const dataUrl = await readAsDataUrl(file);
    return { name: file.name || "เอกสาร.pdf", dataUrl, mime };
  }
  throw new Error("แนบได้เฉพาะรูปหรือไฟล์ PDF");
}

export function makeJobDoc(
  kind: DocKind,
  encoded: Pick<JobDocument, "name" | "dataUrl" | "mime">,
  createdAt: string,
): JobDocument {
  return {
    id: createId(),
    kind,
    name: encoded.name,
    dataUrl: encoded.dataUrl,
    mime: encoded.mime,
    createdAt,
  };
}