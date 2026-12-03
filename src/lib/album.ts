import { normalizePlate } from "./format";
import { resolveFullPhoto } from "./media";
import type { Job } from "./types";
import {
  dataUrlMime,
  dataUrlToBlob,
  dataUrlToBytes,
  downloadBlob,
  makeZip,
  mimeToExt,
} from "./zip";

export type AlbumPhoto = {
  src: string;
  plate: string;
  jobId: string;
  jobNumber: string;
  area: string;
  index: number;
};

export function jobPhotoCount(job: Job): number {
  return (job.album?.length ?? 0) + job.damages.reduce((n, d) => n + (d.photos?.length ?? 0), 0);
}

export function collectJobPhotos(job: Job): AlbumPhoto[] {
  const out: AlbumPhoto[] = [];
  const push = (src: string, area: string) => {
    if (!src) return;
    out.push({
      src,
      plate: job.plate,
      jobId: job.id,
      jobNumber: job.jobNumber,
      area,
      index: out.length + 1,
    });
  };
  for (const src of job.album ?? []) push(src, "อัลบั้ม");
  for (const d of job.damages) {
    for (const src of d.photos ?? []) push(src, d.area || "รูป");
  }
  return out;
}

export function collectPlatePhotos(jobs: Job[], plate: string): AlbumPhoto[] {
  const key = normalizePlate(plate);
  return jobs
    .filter((j) => normalizePlate(j.plate) === key)
    .flatMap(collectJobPhotos);
}

export function collectAllPhotos(jobs: Job[]): AlbumPhoto[] {
  return jobs.flatMap(collectJobPhotos);
}

export function albumFolderName(plate: string): string {
  const clean = plate.replace(/\s+/g, "-").replace(/[\\/:*?"<>|]/g, "").trim();
  return clean || "ไม่ระบุทะเบียน";
}

function safePart(value: string): string {
  return value.replace(/\s+/g, "-").replace(/[\\/:*?"<>|]/g, "").slice(0, 40) || "รูป";
}

export function albumFileName(photo: AlbumPhoto, i: number, withJob: boolean): string {
  const ext = mimeToExt(dataUrlMime(photo.src));
  const n = String(i + 1).padStart(2, "0");
  const job = withJob && photo.jobNumber ? `${safePart(photo.jobNumber)}_` : "";
  return `${n}_${job}${safePart(photo.area)}.${ext}`;
}

async function materialize(photos: AlbumPhoto[]): Promise<AlbumPhoto[]> {
  return Promise.all(
    photos.map(async (photo) => {
      if (!photo.src.startsWith("drive:") && !photo.src.startsWith("media:")) return photo;
      const src = await resolveFullPhoto(photo.src);
      return { ...photo, src: src || photo.src };
    }),
  );
}

export function photosToFiles(photos: AlbumPhoto[], withJob = false): File[] {
  return photos.map((p, i) => {
    const mime = dataUrlMime(p.src);
    const blob = dataUrlToBlob(p.src);
    return new File([blob], albumFileName(p, i, withJob), { type: mime });
  });
}

export function albumZip(photos: AlbumPhoto[], opts: { nestByPlate?: boolean } = {}): Blob {
  const nest = opts.nestByPlate ?? false;
  const byPlate = new Map<string, AlbumPhoto[]>();
  for (const p of photos) {
    const key = albumFolderName(p.plate);
    const list = byPlate.get(key) ?? [];
    list.push(p);
    byPlate.set(key, list);
  }
  const entries: { name: string; data: Uint8Array<ArrayBuffer> }[] = [];
  for (const [folder, list] of byPlate) {
    list.forEach((p, i) => {
      const name = nest || byPlate.size > 1 ? `${folder}/${albumFileName(p, i, true)}` : `${folder}/${albumFileName(p, i, false)}`;
      entries.push({ name, data: dataUrlToBytes(p.src) });
    });
  }
  return makeZip(entries);
}

export async function downloadAlbumZip(photos: AlbumPhoto[], filename: string, nestByPlate = false) {
  downloadBlob(filename, albumZip(await materialize(photos), { nestByPlate }));
}

export function canShareFiles(): boolean {
  if (typeof navigator === "undefined" || typeof File === "undefined") return false;
  if (typeof navigator.share !== "function") return false;
  try {
    const probe = new File([new Uint8Array([0xff, 0xd8])], "p.jpg", { type: "image/jpeg" });
    if (typeof navigator.canShare === "function") return navigator.canShare({ files: [probe] });
    return true;
  } catch {
    return false;
  }
}

export async function shareAlbum(photos: AlbumPhoto[], title: string): Promise<"shared" | "cancel" | "fallback"> {
  const ready = await materialize(photos);
  const files = photosToFiles(ready, ready.length > 4);
  if (files.length === 0) return "fallback";
  if (canShareFiles()) {
    try {
      await navigator.share({ title, text: title, files });
      return "shared";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return "cancel";
    }
  }
  const zipName = `${albumFolderName(photos[0]?.plate ?? "album")}.zip`;
  try {
    const zip = new File([albumZip(ready, { nestByPlate: true })], zipName, { type: "application/zip" });
    if (typeof navigator.share === "function" && (!navigator.canShare || navigator.canShare({ files: [zip] }))) {
      await navigator.share({ title, text: title, files: [zip] });
      return "shared";
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return "cancel";
  }
  return "fallback";
}

export const SAMPLE_DAMAGE_PHOTOS = {
  front:
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAUAAAAC0CAIAAABqhmJGAAABk0lEQVR42u3TAQkAAAzDsKm6hgu/sOsYBKKg0NwOUCoSgIEBAwMGBgMDBgYMDBgYDAwYGDAwGBgwMGBgwMBgYMDAgIEBA4OBAQMDBgYDAwYGDAwYGAwMGBgwMGBgMDBgYMDAYGDAwICBAQODgQEDAwYGA6sABgYMDBgYDAwYGDAwYGAwMGBgwMBgYMDAgIEBA4OBAQMDBgYMDAYGDAwYGAwMGBgwMGBgMDBgYMDAgIHBwICBAQODgQEDAwYGDAwGBgwMGBgMDBgYMDBgYDAwYGDAwICBwcCAgQEDg4EBAwMGBgwMBgYMDBgYMDAYGDAwYGAwMGBgwMCAgcHAgIEBAwMGBgMDBgYMDAYGDAwYGDAwGBgwMGBgMDBgYMDAgIHBwICBAQMDBgYDAwYGDAwGBgwMGBgwMBgYMDBgYMDAYGDAwICBwcCAgQEDAwYGAwMGBgwMBlYBDAwYGDAwGBgwMGBgwMBgYMDAgIHBwICBAQMDBgYDAwYGDAwYGAwMGBgwMBgYMDBgYMDAYGDAwICBAQNDtwfg8BKWOS8ZYQAAAABJRU5ErkJggg==",
  side: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAUAAAAC0CAIAAABqhmJGAAABk0lEQVR42u3TAQkAAAzDsCm7kku66OsYBKKg0MweUCoSgIEBAwMGBgMDBgYMDBgYDAwYGDAwGBgwMGBgwMBgYMDAgIEBA4OBAQMDBgYDAwYGDAwYGAwMGBgwMGBgMDBgYMDAYGDAwICBAQODgQEDAwYGA6sABgYMDBgYDAwYGDAwYGAwMGBgwMBgYMDAgIEBA4OBAQMDBgYMDAYGDAwYGAwMGBgwMGBgMDBgYMDAgIHBwICBAQODgQEDAwYGDAwGBgwMGBgMDBgYMDBgYDAwYGDAwICBwcCAgQEDg4EBAwMGBgwMBgYMDBgYMDAYGDAwYGAwMGBgwMCAgcHAgIEBAwMGBgMDBgYMDAYGDAwYGDAwGBgwMGBgMDBgYMDAgIHBwICBAQMDBgYDAwYGDAwGBgwMGBgwMBgYMDBgYMDAYGDAwICBwcCAgQEDAwYGAwMGBgwMBlYBDAwYGDAwGBgwMGBgwMBgYMDAgIHBwICBAQMDBgYDAwYGDAwYGAwMGBgwMBgYMDBgYMDAYGDAwICBAQNDtwdaWXUfbRysgQAAAABJRU5ErkJggg==",
  rear: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAUAAAAC0CAIAAABqhmJGAAABk0lEQVR42u3TAQkAAAzDsKm7iMu58usYBKKg0MwtUCoSgIEBAwMGBgMDBgYMDBgYDAwYGDAwGBgwMGBgwMBgYMDAgIEBA4OBAQMDBgYDAwYGDAwYGAwMGBgwMGBgMDBgYMDAYGDAwICBAQODgQEDAwYGA6sABgYMDBgYDAwYGDAwYGAwMGBgwMBgYMDAgIEBA4OBAQMDBgYMDAYGDAwYGAwMGBgwMGBgMDBgYMDAgIHBwICBAQODgQEDAwYGDAwGBgwMGBgMDBgYMDBgYDAwYGDAwICBwcCAgQEDg4EBAwMGBgwMBgYMDBgYMDAYGDAwYGAwMGBgwMCAgcHAgIEBAwMGBgMDBgYMDAYGDAwYGDAwGBgwMGBgMDBgYMDAgIHBwICBAQMDBgYDAwYGDAwGBgwMGBgwMBgYMDBgYMDAYGDAwICBwcCAgQEDAwYGAwMGBgwMBlYBDAwYGDAwGBgwMGBgwMBgYMDAgIHBwICBAQMDBgYDAwYGDAwYGAwMGBgwMBgYMDBgYMDAYGDAwICBAQNDtwdS3vDj5gHXOwAAAABJRU5ErkJggg==",
} as const;
