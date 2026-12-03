import {
  addMonths,
  addWeeks,
  eachDayOfInterval,
  eachMonthOfInterval,
  endOfISOWeek,
  endOfMonth,
  endOfQuarter,
  endOfYear,
  format,
  getISOWeek,
  getQuarter,
  isValid,
  parseISO,
  startOfISOWeek,
  startOfMonth,
  startOfQuarter,
  startOfYear,
} from "date-fns";
import { th } from "date-fns/locale";

export type PeriodKind = "week" | "month" | "quarter" | "year";

export const PERIOD_LABEL: Record<PeriodKind, string> = {
  week: "รายสัปดาห์",
  month: "รายเดือน",
  quarter: "รายไตรมาส",
  year: "รายปี",
};

export const PERIOD_SHORT: Record<PeriodKind, string> = {
  week: "สัปดาห์",
  month: "เดือน",
  quarter: "ไตรมาส",
  year: "ปี",
};

export function periodKey(kind: PeriodKind, date = new Date()): string {
  if (kind === "week") return format(startOfISOWeek(date), "yyyy-MM-dd");
  if (kind === "month") return format(date, "yyyy-MM");
  if (kind === "quarter") return `${date.getFullYear()}-Q${getQuarter(date)}`;
  return String(date.getFullYear());
}

export function periodRange(kind: PeriodKind, key: string): { start: Date; end: Date } {
  if (kind === "week") {
    const start = startOfISOWeek(parseISO(key));
    return { start, end: endOfISOWeek(start) };
  }
  if (kind === "month") {
    const start = startOfMonth(parseISO(`${key}-01`));
    return { start, end: endOfMonth(start) };
  }
  if (kind === "quarter") {
    const [year, q] = key.split("-Q");
    const start = startOfQuarter(new Date(Number(year), (Number(q) - 1) * 3, 1));
    return { start, end: endOfQuarter(start) };
  }
  const start = startOfYear(new Date(Number(key), 0, 1));
  return { start, end: endOfYear(start) };
}

export function periodTitle(kind: PeriodKind, key: string): string {
  const { start, end } = periodRange(kind, key);
  const be = (d: Date) => d.getFullYear() + 543;
  if (kind === "week") {
    return `สัปดาห์ ${getISOWeek(start)} · ${format(start, "d MMM", { locale: th })}–${format(end, "d MMM", { locale: th })} ${be(end)}`;
  }
  if (kind === "month") return `${format(start, "MMMM", { locale: th })} ${be(start)}`;
  if (kind === "quarter") return `ไตรมาส ${key.slice(-1)} ปี ${be(start)}`;
  return `ปี ${be(start)}`;
}

export function listPeriodOptions(kind: PeriodKind, now = new Date()): { key: string; label: string }[] {
  const out: { key: string; label: string }[] = [];
  const n = kind === "week" ? 16 : kind === "month" ? 18 : kind === "quarter" ? 8 : 6;
  for (let i = 0; i < n; i += 1) {
    const d =
      kind === "week"
        ? addWeeks(now, -i)
        : kind === "year"
          ? new Date(now.getFullYear() - i, 0, 1)
          : addMonths(now, kind === "quarter" ? -i * 3 : -i);
    const key = periodKey(kind, d);
    out.push({ key, label: periodTitle(kind, key) });
  }
  return out;
}

function dayStamp(iso: string): Date | null {
  if (!iso) return null;
  const d = parseISO(iso.slice(0, 10));
  return isValid(d) ? d : null;
}

export function inPeriod(iso: string, kind: PeriodKind, key: string): boolean {
  const d = dayStamp(iso);
  if (!d) return false;
  const { start, end } = periodRange(kind, key);
  return d >= start && d <= end;
}

export function inYearToDate(iso: string, kind: PeriodKind, key: string): boolean {
  const d = dayStamp(iso);
  if (!d) return false;
  const { end } = periodRange(kind, key);
  const start = startOfYear(end);
  return d >= start && d <= end;
}

export type ChartBucket = { key: string; label: string; revenue: number; cost: number; profit: number };

export function emptyBuckets(kind: PeriodKind, key: string): ChartBucket[] {
  const { start, end } = periodRange(kind, key);
  if (kind === "week") {
    return eachDayOfInterval({ start, end }).map((d) => ({
      key: format(d, "yyyy-MM-dd"),
      label: format(d, "EEE d", { locale: th }),
      revenue: 0,
      cost: 0,
      profit: 0,
    }));
  }
  if (kind === "month") {
    const days = eachDayOfInterval({ start, end });
    const seen = new Set<string>();
    const buckets: ChartBucket[] = [];
    for (const d of days) {
      const k = format(startOfISOWeek(d), "yyyy-MM-dd");
      if (seen.has(k)) continue;
      seen.add(k);
      buckets.push({
        key: k,
        label: `สัปดาห์ ${getISOWeek(d)}`,
        revenue: 0,
        cost: 0,
        profit: 0,
      });
    }
    return buckets;
  }
  return eachMonthOfInterval({ start, end }).map((d) => ({
    key: format(d, "yyyy-MM"),
    label: `${format(d, "MMM", { locale: th })} ${d.getFullYear() + 543}`,
    revenue: 0,
    cost: 0,
    profit: 0,
  }));
}

export function bucketKey(iso: string, kind: PeriodKind): string {
  const d = dayStamp(iso);
  if (!d) return "";
  if (kind === "week") return format(d, "yyyy-MM-dd");
  if (kind === "month") return format(startOfISOWeek(d), "yyyy-MM-dd");
  return format(d, "yyyy-MM");
}
