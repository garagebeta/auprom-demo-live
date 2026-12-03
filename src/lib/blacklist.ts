import { normalizePlate } from "./format";
import type { BlacklistEntry } from "./types";

export function phoneDigits(phone: string): string {
  return (phone || "").replace(/\D/g, "");
}

export function plateKey(plate: string): string {
  return normalizePlate(plate || "").replace(/\s+/g, "");
}

export function nameKey(name: string): string {
  return (name || "").trim().toLowerCase().replace(/\s+/g, " ");
}

export function matchQuery(entry: BlacklistEntry, query: string): boolean {
  const raw = query.trim();
  if (raw.length < 2) return false;
  const n = nameKey(raw);
  const d = phoneDigits(raw);
  const p = plateKey(raw);
  if (n && nameKey(entry.name).includes(n)) return true;
  if (d.length >= 3 && phoneDigits(entry.phone).includes(d)) return true;
  if (p.length >= 2 && plateKey(entry.plate).includes(p)) return true;
  return false;
}

export function searchBlacklist(list: BlacklistEntry[], query: string): BlacklistEntry[] {
  return list.filter((e) => matchQuery(e, query));
}

function overlapName(a: string, b: string): boolean {
  const x = nameKey(a);
  const y = nameKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.length >= 4 && y.includes(x)) return true;
  if (y.length >= 4 && x.includes(y)) return true;
  return false;
}

function overlapPhone(a: string, b: string): boolean {
  const x = phoneDigits(a);
  const y = phoneDigits(b);
  if (x.length < 8 || y.length < 8) return false;
  return x === y || x.endsWith(y.slice(-9)) || y.endsWith(x.slice(-9));
}

function overlapPlate(a: string, b: string): boolean {
  const x = plateKey(a);
  const y = plateKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.length >= 4 && y.includes(x)) return true;
  if (y.length >= 4 && x.includes(y)) return true;
  return false;
}

export type BlacklistHit = BlacklistEntry & { reasons: string[] };

export function hitBlacklist(
  list: BlacklistEntry[],
  fields: { name?: string; phone?: string; plate?: string },
): BlacklistHit[] {
  const hits: BlacklistHit[] = [];
  for (const entry of list) {
    const reasons: string[] = [];
    if (overlapName(entry.name, fields.name || "")) reasons.push("ชื่อ");
    if (overlapPhone(entry.phone, fields.phone || "")) reasons.push("เบอร์โทร");
    if (overlapPlate(entry.plate, fields.plate || "")) reasons.push("ทะเบียน");
    if (reasons.length) hits.push({ ...entry, reasons });
  }
  return hits;
}
