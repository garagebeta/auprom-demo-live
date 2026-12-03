const MAX_EDGE = 1600;
const JPEG_QUALITY = 0.72;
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

async function compressLoaded(img: HTMLImageElement): Promise<{ dataUrl: string; thumb: string }> {
  let dataUrl = paint(img, MAX_EDGE, JPEG_QUALITY);
  if (dataUrl.length > MAX_DATA_URL) dataUrl = paint(img, 1280, 0.66);
  if (dataUrl.length > MAX_DATA_URL) dataUrl = paint(img, 960, 0.58);
  const thumb = paint(img, 192, 0.55);
  return { dataUrl, thumb };
}

export function compressImageFile(file: File, maxEdge = MAX_EDGE, quality = JPEG_QUALITY): Promise<string> {
  return oneAtATime(async () => {
    const { img, url } = await loadFile(file);
    try {
      if (maxEdge === MAX_EDGE && quality === JPEG_QUALITY) return (await compressLoaded(img)).dataUrl;
      let dataUrl = paint(img, maxEdge, quality);
      if (dataUrl.length > MAX_DATA_URL) dataUrl = paint(img, Math.min(maxEdge, 1280), Math.min(quality, 0.66));
      if (dataUrl.length > MAX_DATA_URL) dataUrl = paint(img, 960, 0.58);
      return dataUrl;
    } finally {
      URL.revokeObjectURL(url);
    }
  });
}

/** ถอดรหัสทีละไฟล์ แล้วคืนรูปสำหรับอัป (ด้านยาวไม่เกิน 1600) พร้อมภาพตัวอย่างเล็ก */
export function compressForUpload(file: File): Promise<{ dataUrl: string; thumb: string }> {
  return oneAtATime(async () => {
    const { img, url } = await loadFile(file);
    try {
      return await compressLoaded(img);
    } finally {
      URL.revokeObjectURL(url);
    }
  });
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
  if (current.startsWith("data:image/") && current.length >= 80 && current.length <= 1_600_000) return current;
  throw new Error("รูปใหญ่เกินไป อัปขึ้นที่เก็บของอู่ไม่ได้");
}