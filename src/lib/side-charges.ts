import type { MoneyNote } from "./types";

export const SIDE_CHARGE_LABELS = [
  "ค่า EX",
  "แผลเก่า",
  "ค่าแล็คเกอร์",
  "ค่าขัดสี",
  "ค่าเคลือบแก้ว",
  "ค่าพ่นสี",
] as const;

export type SideChargeLabel = (typeof SIDE_CHARGE_LABELS)[number];

const LABEL_SET = new Set<string>(SIDE_CHARGE_LABELS);

type ChargeLine = {
  id?: string;
  label?: string;
  amount?: number;
  collectedAt?: string;
};

export function chargeRows(source: {
  extras?: ChargeLine[];
  oldDamages?: ChargeLine[];
  charges?: ChargeLine[];
}): MoneyNote[] {
  const rows: MoneyNote[] = SIDE_CHARGE_LABELS.map((label) => ({
    id: `side-${label}`,
    label,
    amount: 0,
    collectedAt: "",
  }));
  const index = new Map(SIDE_CHARGE_LABELS.map((label, i) => [label, i]));
  const saved = source.charges ?? [];
  const incoming =
    saved.length > 0
      ? saved
      : [
          ...(source.extras ?? []).map((line) => ({
            ...line,
            label: line.label && LABEL_SET.has(line.label) ? line.label : "ค่า EX",
          })),
          ...(source.oldDamages ?? []).map((line) => ({
            ...line,
            label: line.label && LABEL_SET.has(line.label) ? line.label : "แผลเก่า",
          })),
        ];
  for (const line of incoming) {
    const slot = index.get(line.label as SideChargeLabel);
    if (slot == null) continue;
    const row = rows[slot];
    rows[slot] = {
      id: row.amount ? row.id : line.id || row.id,
      label: row.label,
      amount: row.amount + (Number(line.amount) || 0),
      collectedAt: line.collectedAt || row.collectedAt,
    };
  }
  return rows;
}

export function chargeTotal(lines: MoneyNote[]): number {
  return lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0);
}
