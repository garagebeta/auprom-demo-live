export function monthPrefix(now = new Date()): string {
  const yy = String(now.getFullYear()).slice(2);
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  return `OP-${yy}${mm}-`;
}

export function nextJobNumber(jobs: Array<{ jobNumber?: string }>, now = new Date()): string {
  const prefix = monthPrefix(now);
  let max = 0;
  for (const job of jobs) {
    const number = job.jobNumber || "";
    if (!number.startsWith(prefix)) continue;
    const n = Number(number.slice(prefix.length));
    if (Number.isFinite(n) && n > max) max = n;
  }
  return `${prefix}${String(max + 1).padStart(3, "0")}`;
}

export function allocateJobNumber(
  jobs: Array<{ id: string; jobNumber?: string }>,
  requested: string,
  selfId: string,
  now = new Date(),
): string {
  const taken = (number: string) => jobs.some((job) => job.id !== selfId && (job.jobNumber || "") === number);
  const trimmed = requested.trim();
  if (trimmed && !taken(trimmed)) return trimmed;
  const prefix = /^OP-\d{4}-/.test(trimmed) ? trimmed.slice(0, 8) : monthPrefix(now);
  let max = 0;
  for (const job of jobs) {
    const number = job.jobNumber || "";
    if (!number.startsWith(prefix)) continue;
    const n = Number(number.slice(prefix.length));
    if (Number.isFinite(n) && n > max) max = n;
  }
  let candidate = max + 1;
  let number = `${prefix}${String(candidate).padStart(3, "0")}`;
  while (taken(number)) {
    candidate += 1;
    number = `${prefix}${String(candidate).padStart(3, "0")}`;
  }
  return number;
}
