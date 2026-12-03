import type { Job, StockItem, StockMove, StockMoveKind } from "@/lib/types";

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export function stockItemsOf(shop: { stockItems?: StockItem[] }): StockItem[] {
  return shop.stockItems ?? [];
}

export function stockMovesOf(shop: { stockMoves?: StockMove[] }): StockMove[] {
  return shop.stockMoves ?? [];
}

export function stockValue(items: StockItem[]): number {
  return r2(items.reduce((sum, item) => sum + item.qty * item.cost, 0));
}

export function isLowStock(item: StockItem): boolean {
  return item.qty <= item.minQty;
}

export function stockItemById(items: StockItem[], id: string): StockItem | undefined {
  return items.find((item) => item.id === id);
}

export type StockDraft = {
  kind: StockMoveKind;
  itemId: string;
  qty: number;
  unitCost?: number;
  jobId?: string;
  plate?: string;
  note?: string;
  at?: string;
  id?: string;
};

export function applyStockMove(
  items: StockItem[],
  moves: StockMove[],
  draft: StockDraft,
): { items: StockItem[]; moves: StockMove[]; error?: string } {
  const item = items.find((row) => row.id === draft.itemId);
  if (!item) return { items, moves, error: "ไม่พบอะไหล่ในคลัง" };
  const qty = r2(draft.qty);
  if (draft.kind === "adjust" ? qty < 0 : !(qty > 0)) return { items, moves, error: "ใส่จำนวนมากกว่า 0" };
  let nextQty = item.qty;
  let nextCost = item.cost;
  if (draft.kind === "in") {
    const cost = r2(draft.unitCost ?? item.cost);
    const total = item.qty * item.cost + qty * cost;
    nextQty = r2(item.qty + qty);
    nextCost = nextQty > 0 ? r2(total / nextQty) : cost;
  } else if (draft.kind === "out") {
    if (qty - item.qty > 0.001) return { items, moves, error: `คงเหลือ ${item.qty} ${item.unit} ไม่พอตัด` };
    nextQty = r2(item.qty - qty);
  } else {
    nextQty = qty;
    if (draft.unitCost !== undefined && draft.unitCost >= 0) nextCost = r2(draft.unitCost);
  }
  const move: StockMove = {
    id: draft.id || "",
    itemId: item.id,
    kind: draft.kind,
    qty,
    unitCost: draft.kind === "out" ? item.cost : r2(draft.unitCost ?? nextCost),
    jobId: draft.jobId || "",
    plate: draft.plate || "",
    note: (draft.note || "").trim(),
    at: draft.at || new Date().toISOString(),
  };
  return {
    items: items.map((row) => (row.id === item.id ? { ...row, qty: nextQty, cost: nextCost } : row)),
    moves: [move, ...moves].slice(0, 500),
  };
}

export function removeStockItem(items: StockItem[], moves: StockMove[], id: string): { items: StockItem[]; moves: StockMove[] } {
  return {
    items: items.filter((item) => item.id !== id),
    moves: moves.filter((move) => move.itemId !== id),
  };
}

export type StockReport = {
  skuCount: number;
  qty: number;
  value: number;
  low: StockItem[];
  monthInQty: number;
  monthInValue: number;
  monthOutQty: number;
  monthOutValue: number;
  byItem: Array<{ item: StockItem; outQty: number; outValue: number }>;
};

export function stockReport(items: StockItem[], moves: StockMove[], monthKey: string): StockReport {
  const month = moves.filter((move) => move.at.slice(0, 7) === monthKey);
  let monthInQty = 0;
  let monthInValue = 0;
  let monthOutQty = 0;
  let monthOutValue = 0;
  const out = new Map<string, { qty: number; value: number }>();
  for (const move of month) {
    const value = move.qty * move.unitCost;
    if (move.kind === "in") {
      monthInQty += move.qty;
      monthInValue += value;
    } else if (move.kind === "out") {
      monthOutQty += move.qty;
      monthOutValue += value;
      const row = out.get(move.itemId) ?? { qty: 0, value: 0 };
      row.qty += move.qty;
      row.value += value;
      out.set(move.itemId, row);
    }
  }
  const byItem = [...out.entries()]
    .map(([id, row]) => {
      const item = items.find((entry) => entry.id === id);
      return item ? { item, outQty: r2(row.qty), outValue: r2(row.value) } : null;
    })
    .filter((row): row is { item: StockItem; outQty: number; outValue: number } => Boolean(row))
    .sort((a, b) => b.outQty - a.outQty);
  return {
    skuCount: items.length,
    qty: r2(items.reduce((sum, item) => sum + item.qty, 0)),
    value: stockValue(items),
    low: items.filter(isLowStock).sort((a, b) => a.qty - b.qty),
    monthInQty: r2(monthInQty),
    monthInValue: r2(monthInValue),
    monthOutQty: r2(monthOutQty),
    monthOutValue: r2(monthOutValue),
    byItem,
  };
}

/** ชื่ออะไหล่ที่ใบงานใช้ แต่ยังไม่มีในคลัง */
export function partsMissingFromStock(jobs: Job[], items: StockItem[]): string[] {
  const have = new Set(items.map((item) => item.name.trim().toLowerCase()));
  const names = new Set<string>();
  for (const job of jobs) {
    for (const line of [...(job.partLines ?? []), ...(job.cashLines ?? [])]) {
      const name = line.name.trim();
      if (!name || line.kind === "labor") continue;
      if (!have.has(name.toLowerCase())) names.add(name);
    }
  }
  return [...names].slice(0, 12);
}
