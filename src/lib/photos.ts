import {
  ORIGINAL_FALLBACK_MAX_CHARS,
  RESIZE_JPEG_QUALITY,
  RESIZE_MAX_EDGE,
  bytesToJpegDataUrl,
  dataUrlToBytesLocal,
  injectExifDateTime,
  pickSmaller,
  planResize,
  readExifDateTimeOriginal,
} from "@/lib/image-prep";

const MAX_EDGE = RESIZE_MAX_EDGE;
const JPEG_QUALITY = RESIZE_JPEG_QUALITY;
const MAX_PHOTOS_PER_DAMAGE = 4;
const MAX_JOB_PHOTOS = 2000;
const PHOTO_REF_QUOTA = 100_000;
const MAX_DATA_URL = 1_500_000;

export { MAX_PHOTOS_PER_DAMAGE, MAX_JOB_PHOTOS, PHOTO_REF_QUOTA };

let compressTail: Promise<unknown> = Promise.resolve();

function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  const run = compressTail.then(fn, fn);
  compressTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function paint(img: HTMLImageElement, maxEdge: number, quality: number): string {
  const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.fillStyle = "#ece8df";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const encoded = canvas.toDataURL("image/jpeg", quality);
  canvas.width = 0;
  canvas.height = 0;
  if (!encoded.startsWith("data:image/") || encoded.length < 80) throw new Error("อ่านรูปไม่ได้");
  return encoded;
}

function loadFile(file: File): Promise<{ img: HTMLImageElement; url: string }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("อ่านรูปไม่ได้"));
    };
    img.src = url;
  });
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("อ่านไฟล์ไม่ได้"));
    reader.onload = () => resolve(String(reader.result || ""));
    reader.readAsDataURL(file);
  });
}

async function readHead(file: File): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await file.slice(0, 262_144).arrayBuffer());
  } catch {
    return null;
  }
}

export type PreparedPhoto = {
  dataUrl: string;
  thumb: string;
  /** true = ถูกย่อ/เข้ารหัสใหม่ ; false = ส่งไฟล์ต้นฉบับตามเดิม */
  resized: boolean;
  /** เวลาถ่ายจาก EXIF ต้นฉบับ ("YYYY:MM:DD HH:MM:SS") ; ถูกฝังไว้ในไฟล์ JPEG ที่ย่อแล้วด้วย */
  capturedAt: string | null;
};

/** ย่อไม่สำเร็จด้วยเหตุใดก็ตาม → ส่งไฟล์ต้นฉบับ (รูปไม่หาย) */
async function originalFallback(file: File, capturedAt: string | null): Promise<PreparedPhoto> {
  const dataUrl = await readAsDataUrl(file);
  if (!dataUrl.startsWith("data:image/") || dataUrl.length > ORIGINAL_FALLBACK_MAX_CHARS) throw new Error("อ่านรูปไม่ได้");
  return { dataUrl, thumb: URL.createObjectURL(file), resized: false, capturedAt };
}

async function prepareOne(file: File): Promise<PreparedPhoto> {
  const head = (file.type || "").includes("jpeg") || (file.type || "").includes("jpg") ? await readHead(file) : null;
  const capturedAt = head ? readExifDateTimeOriginal(head) : null;
  let loaded: { img: HTMLImageElement; url: string };
  try {
    loaded = await loadFile(file);
  } catch {
    return originalFallback(file, capturedAt);
  }
  const { img, url } = loaded;
  try {
    const plan = planResize(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const thumb = paint(img, 192, 0.55);
    // รูปที่ไม่ใหญ่เกินเกณฑ์: ส่งไฟล์เดิมโดยไม่เข้ารหัสซ้ำ (ไม่ขยาย ไม่ลดคุณภาพ ไม่ทำเวลาถ่ายหาย)
    const original = file.size * 1.4 <= MAX_DATA_URL * 1.05 ? await readAsDataUrl(file) : null;
    if (!plan.resize && original && original.startsWith("data:image/") && original.length <= MAX_DATA_URL) {
      return { dataUrl: original, thumb, resized: false, capturedAt };
    }
    let dataUrl = paint(img, MAX_EDGE, JPEG_QUALITY);
    if (capturedAt) {
      const bytes = dataUrlToBytesLocal(dataUrl);
      if (bytes) dataUrl = bytesToJpegDataUrl(injectExifDateTime(bytes, capturedAt));
    }
    if (dataUrl.length > MAX_DATA_URL) dataUrl = paint(img, 1280, 0.66);
    if (dataUrl.length > MAX_DATA_URL) dataUrl = paint(img, 960, 0.58);
    if (original && original.startsWith("data:image/") && pickSmaller(dataUrl.length, original.length, MAX_DATA_URL) === "original") {
      return { dataUrl: original, thumb, resized: false, capturedAt };
    }
    return { dataUrl, thumb, resized: true, capturedAt };
  } catch {
    return originalFallback(file, capturedAt);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** อัปโหลดรูปใหม่เท่านั้น (ไม่แตะรูปที่เก็บไว้แล้ว): ย่อที่เครื่องผู้ใช้เมื่อด้านยาว > 1600 px */
export function compressImageFile(file: File, maxEdge = MAX_EDGE, quality = JPEG_QUALITY): Promise<string> {
  if (maxEdge === MAX_EDGE && quality === JPEG_QUALITY) return compressForUpload(file).then((r) => r.dataUrl);
  return oneAtATime(async () => {
    const { img, url } = await loadFile(file);
    try {
      let dataUrl = paint(img, maxEdge, quality);
      if (dataUrl.length > MAX_DATA_URL) dataUrl = paint(img, Math.min(maxEdge, 1280), Math.min(quality, 0.66));
      if (dataUrl.length > MAX_DATA_URL) dataUrl = paint(img, 960, 0.58);
      return dataUrl;
    } finally {
      URL.revokeObjectURL(url);
    }
  });
}

/** ถอดรหัสทีละไฟล์ แล้วคืนรูปสำหรับอัป พร้อมภาพตัวอย่างเล็ก (ย่อเฉพาะรูปที่ใหญ่เกิน 1600 px ; ย่อไม่ได้ = ส่งต้นฉบับ) */
export function compressForUpload(file: File): Promise<PreparedPhoto> {
  return oneAtATime(() => prepareOne(file));
}

export function compressDataUrl(dataUrl: string, maxEdge = 960, quality = 0.62): Promise<string> {
  if (!dataUrl.startsWith("data:image/")) return Promise.resolve(dataUrl);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.fillStyle = "#ece8df";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export async function fitPhotoDataUrl(dataUrl: string): Promise<string> {
  if (!dataUrl.startsWith("data:image/")) throw new Error("ไฟล์รูปไม่ถูกต้อง");
  if (dataUrl.length >= 80 && dataUrl.length <= MAX_DATA_URL) return dataUrl;
  let current = dataUrl;
  const steps: Array<[number, number]> = [
    [1600, 0.72],
    [1280, 0.66],
    [960, 0.58],
  ];
  for (const [edge, quality] of steps) {
    const next = await compressDataUrl(current, edge, quality);
    if (next.startsWith("data:image/") && next.length >= 80 && next.length < current.length) current = next;
    if (current.length <= MAX_DATA_URL) return current;
  }
  // ย่อไม่สำเร็จ: ส่งต้นฉบับขึ้นไปแทนการทิ้งรูป (ถ้าไม่เกินเพดานต้นฉบับ)
  if (current.startsWith("data:image/") && current.length >= 80 && current.length <= ORIGINAL_FALLBACK_MAX_CHARS) return current;
  throw new Error("รูปใหญ่เกินไป อัปขึ้นที่เก็บของอู่ไม่ได้");
}