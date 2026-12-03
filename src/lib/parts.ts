import { damageAreaLabel } from "./damage";
import type { PartLine } from "./types";

type LegacyDamage = {
  id?: string;
  area?: string;
  areaCustom?: string;
  partCost?: number;
};

export function partProfit(line: { approved?: number; bought?: number }): number {
  return (Number(line.approved) || 0) - (Number(line.bought) || 0);
}

export function partBoughtTotal(lines: Array<{ bought?: number }> | undefined): number {
  return (lines ?? []).reduce((sum, line) => sum + (Number(line.bought) || 0), 0);
}

export function partApprovedTotal(lines: Array<{ approved?: number }> | undefined): number {
  return (lines ?? []).reduce((sum, line) => sum + (Number(line.approved) || 0), 0);
}

export function emptyPartLine(id: string): PartLine {
  return { id, name: "", approved: 0, bought: 0 };
}

export function normalizePartLines(raw: unknown): PartLine[] | undefined {
  if (raw == null) return undefined;
  if (!Array.isArray(raw)) return [];
  return raw.map((item, index) => {
    const row = item && typeof item === "object" ? (item as Partial<PartLine>) : {};
    return {
      id: typeof row.id === "string" && row.id ? row.id : `part-${index}`,
      name: typeof row.name === "string" ? row.name : "",
      approved: Number(row.approved) || 0,
      bought: Number(row.bought) || 0,
      ...(row.kind === "labor" || row.kind === "part" ? { kind: row.kind } : {}),
    };
  });
}

const LABOR_NAME = /ซ่อม|ค่าแรง|เคาะ|โป๊ว|พ่น|ขัด|ทำสี|ประกอบ|ถอด|ศูนย์/;

export function guessBillKind(name: string): "labor" | "part" {
  return LABOR_NAME.test(name) ? "labor" : "part";
}

export function samePartLines(a: PartLine[], b: PartLine[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((line, index) => {
    const other = b[index];
    return line.id === other.id && line.name === other.name && line.kind === other.kind && line.approved === other.approved && line.bought === other.bought;
  });
}

/** งานเงินสด: ดึงชื่อจากตารางความเสียหายเข้าตารางราคา โดยไม่ทับราคาที่กรอกไว้ */
export function mergeCashPartLines(
  damages: Array<{ id?: string; area?: string; areaCustom?: string; partCost?: number; billKind?: "labor" | "part" }>,
  lines: PartLine[],
): PartLine[] {
  const manual = lines.filter((line) => !line.id.startsWith("dmg:"));
  const prev = new Map(lines.filter((line) => line.id.startsWith("dmg:")).map((line) => [line.id, line]));
  const synced: PartLine[] = [];
  for (const row of damages) {
    const name = damageAreaLabel(row);
    if (!row.id || !name || name === "—") continue;
    const id = `dmg:${row.id}`;
    const old = prev.get(id);
    const kind = row.billKind === "labor" || row.billKind === "part" ? row.billKind : old?.kind === "labor" || old?.kind === "part" ? old.kind : guessBillKind(name);
    synced.push({ id, name, kind, approved: old?.approved ?? 0, bought: old?.bought || row.partCost || 0 });
  }
  return [...synced, ...manual];
}

/** งานเก่าที่ยังไม่มีตาราง ย้ายต้นทุนอะไหล่เดิมมาเป็นแถวเดียว ไม่สร้างแถวว่างซ้ำ */
export function partLinesFromLegacy(
  damages: LegacyDamage[] | undefined,
  costParts: number,
  manual = false,
): PartLine[] {
  if (manual && (costParts || 0) > 0) return [{ id: "legacy-parts", name: "", approved: 0, bought: costParts }];
  const priced = (damages ?? []).filter((row) => (row.partCost || 0) > 0);
  if (priced.length > 0) {
    return priced.map((row) => ({
      id: row.id || `part-${damageAreaLabel(row)}`,
      name: damageAreaLabel(row) === "—" ? "" : damageAreaLabel(row),
      approved: 0,
      bought: row.partCost || 0,
    }));
  }
  if ((costParts || 0) > 0) return [{ id: "legacy-parts", name: "", approved: 0, bought: costParts }];
  return [];
}
