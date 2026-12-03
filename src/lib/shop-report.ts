import { allocateJobNumber } from "@/lib/job-number";

export type PhotoJob = {
  id: string;
  jobNumber?: string;
  plate?: string;
  album?: string[];
  afterAlbum?: string[];
  partsAlbum?: string[];
  damages?: Array<{ photos?: string[] }>;
  claims?: Array<{ album?: string[] }>;
  docs?: Array<{ dataUrl?: string }>;
};

export function photoRefsOf(job: PhotoJob): string[] {
  const refs: string[] = [];
  const push = (list?: string[]) => {
    for (const src of list ?? []) if (src) refs.push(src);
  };
  push(job.album);
  push(job.afterAlbum);
  push(job.partsAlbum);
  for (const row of job.damages ?? []) push(row.photos);
  for (const claim of job.claims ?? []) push(claim.album);
  for (const doc of job.docs ?? []) if (doc.dataUrl) refs.push(doc.dataUrl);
  return refs;
}

export function duplicateJobPairs(jobs: PhotoJob[]): Array<{ number: string; plates: string[] }> {
  const groups = new Map<string, { ids: string[]; plates: string[] }>();
  for (const job of jobs) {
    const number = (job.jobNumber || "").trim();
    if (!number) continue;
    const row = groups.get(number) ?? { ids: [], plates: [] };
    if (row.ids.includes(job.id)) continue;
    row.ids.push(job.id);
    row.plates.push((job.plate || "").trim() || "ไม่มีทะเบียน");
    groups.set(number, row);
  }
  return [...groups.entries()]
    .filter(([, row]) => row.ids.length > 1)
    .map(([number, row]) => ({ number, plates: row.plates }));
}

export function crossJobPhotos(jobs: PhotoJob[]): Array<{ label: string; count: number }> {
  const where = new Map<string, Set<string>>();
  for (const job of jobs) {
    const seen = new Set<string>();
    const label = (job.jobNumber || "").trim() || job.id;
    for (const src of photoRefsOf(job)) {
      if (!src.startsWith("media:") || seen.has(src)) continue;
      seen.add(src);
      const set = where.get(src) ?? new Set<string>();
      set.add(label);
      where.set(src, set);
    }
  }
  const groups = new Map<string, number>();
  for (const set of where.values()) {
    if (set.size < 2) continue;
    const key = [...set].sort().join(" · ");
    groups.set(key, (groups.get(key) || 0) + 1);
  }
  return [...groups.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function planPhotoBatches<T>(items: T[], size = 5): T[][] {
  const out: T[][] = [];
  const step = Math.max(1, size);
  for (let i = 0; i < items.length; i += step) out.push(items.slice(i, i + step));
  return out;
}

export function foreignMedia(jobs: PhotoJob[], selfId: string): Set<string> {
  const foreign = new Set<string>();
  for (const job of jobs) {
    if (job.id === selfId) continue;
    for (const src of photoRefsOf(job)) if (src.startsWith("media:")) foreign.add(src);
  }
  return foreign;
}

export function dropForeignMedia(list: string[] | undefined, foreign: Set<string>): string[] {
  const out: string[] = [];
  for (const src of list ?? []) {
    if (!src || out.includes(src)) continue;
    if (src.startsWith("media:") && foreign.has(src)) continue;
    out.push(src);
  }
  return out;
}

export function dropForeignDocs<T extends { dataUrl?: string }>(docs: T[] | undefined, foreign: Set<string>): T[] {
  const out: T[] = [];
  for (const doc of docs ?? []) {
    const src = doc.dataUrl || "";
    if (src.startsWith("media:") && foreign.has(src)) continue;
    out.push(doc);
  }
  return out;
}

function byAge<T extends PhotoJob & { createdAt?: string }>(a: T, b: T): number {
  const created = (a.createdAt || "9999").localeCompare(b.createdAt || "9999");
  if (created) return created;
  const number = (a.jobNumber || "").localeCompare(b.jobNumber || "");
  if (number) return number;
  return a.id.localeCompare(b.id);
}

export function repairDuplicateJobs<T extends PhotoJob & { createdAt?: string; docs?: Array<{ dataUrl?: string }> }>(
  jobs: T[],
  now = new Date(),
): { jobs: T[]; photoDrops: number; renames: Array<{ id: string; from: string; to: string; drops: number }> } {
  const ownerOf = new Map<string, string>();
  for (const job of [...jobs].sort(byAge)) {
    for (const src of photoRefsOf(job)) {
      if (src.startsWith("media:") && !ownerOf.has(src)) ownerOf.set(src, job.id);
    }
  }
  let photoDrops = 0;
  const dropsOf = new Map<string, number>();
  const stripped = jobs.map((job) => {
    let drops = 0;
    const list = (values?: string[]) => {
      const out: string[] = [];
      for (const src of values ?? []) {
        if (!src) continue;
        if (src.startsWith("media:") && ownerOf.get(src) !== job.id) {
          drops += 1;
          continue;
        }
        if (out.includes(src)) continue;
        out.push(src);
      }
      return out;
    };
    const docs = (job.docs ?? []).filter((doc) => {
      const src = doc.dataUrl || "";
      if (src.startsWith("media:") && ownerOf.get(src) !== job.id) {
        drops += 1;
        return false;
      }
      return true;
    });
    photoDrops += drops;
    dropsOf.set(job.id, drops);
    return { ...job, album: list(job.album), afterAlbum: list(job.afterAlbum), partsAlbum: list(job.partsAlbum), damages: (job.damages ?? []).map((row) => ({ ...row, photos: list(row.photos) })), claims: (job.claims ?? []).map((row) => ({ ...row, album: list(row.album) })), docs };
  });
  const renamed = new Map<string, string>();
  const renames: Array<{ id: string; from: string; to: string; drops: number }> = [];
  const kept = new Set<string>();
  for (const job of [...stripped].sort(byAge)) {
    const number = (job.jobNumber || "").trim();
    if (!number || !kept.has(number)) {
      if (number) kept.add(number);
      continue;
    }
    const pool = stripped.map((item) => ({ id: item.id, jobNumber: renamed.get(item.id) || item.jobNumber }));
    const next = allocateJobNumber(pool, number, job.id, now);
    renamed.set(job.id, next);
    kept.add(next);
    renames.push({ id: job.id, from: number, to: next, drops: dropsOf.get(job.id) || 0 });
  }
  return {
    jobs: stripped.map((job) => (renamed.has(job.id) ? { ...job, jobNumber: renamed.get(job.id)! } : job)),
    photoDrops,
    renames,
  };
}
