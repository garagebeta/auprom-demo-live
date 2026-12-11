import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { PackagePlus, Minus, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input, NativeSelect } from "@/components/ui/input";
import { baht } from "@/lib/format";
import {
  applyStockMove,
  isLowStock,
  partsMissingFromStock,
  removeStockItem,
  stockItemById,
  stockReport,
  stockItemsOf,
  stockMovesOf,
} from "@/lib/stock";
import { useGarage } from "@/lib/store";
import type { StockItem, StockMoveKind } from "@/lib/types";
import { createId, cn } from "@/lib/utils";

export const Route = createFileRoute("/stock")({ component: StockPage });

const TABS = [
  { id: "shelf", label: "คลังอะไหล่" },
  { id: "move", label: "รับเข้า / ตัดสต็อก" },
  { id: "report", label: "รายงาน" },
] as const;

type Tab = (typeof TABS)[number]["id"];

/** ช่าง/ผู้รับเหมาและบทบาทนอกกลุ่มสต็อกเข้าหน้านี้ไม่ได้ (ฝั่งเซิร์ฟเวอร์ก็ไม่ส่งสต็อกให้อยู่แล้ว) */
function StockPage() {
  const access = useGarage((s) => s.access);
  if (!access.stockRead) {
    return (
      <div className="stock-page grid gap-4">
        <Card className="grid gap-2 p-6" data-testid="stock-blocked">
          <h1 className="font-display text-2xl font-semibold">ไม่มีสิทธิ์ใช้สต็อก</h1>
          <p className="text-sm text-muted">สต็อกอะไหล่ ช่างและผู้รับเหมาเข้าไม่ได้ (แก้ได้เฉพาะเจ้าของ ผู้จัดการ และเสมียน)</p>
        </Card>
      </div>
    );
  }
  return <StockBody canWrite={access.stockWrite} />;
}

function StockBody({ canWrite }: { canWrite: boolean }) {
  const shop = useGarage((s) => s.shop);
  const jobs = useGarage((s) => s.jobs);
  const setShop = useGarage((s) => s.setShop);
  const items = stockItemsOf(shop);
  const moves = stockMovesOf(shop);
  const [tab, setTab] = useState<Tab>("shelf");
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");
  const [sku, setSku] = useState("");
  const [unit, setUnit] = useState("ชิ้น");
  const [minQty, setMinQty] = useState("1");
  const [location, setLocation] = useState("");
  const [kind, setKind] = useState<StockMoveKind>("out");
  const [itemId, setItemId] = useState("");
  const [qty, setQty] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [jobId, setJobId] = useState("");
  const [note, setNote] = useState("");
  const monthKey = new Date().toISOString().slice(0, 7);
  const report = useMemo(() => stockReport(items, moves, monthKey), [items, moves, monthKey]);
  const missing = useMemo(() => partsMissingFromStock(jobs, items), [jobs, items]);
  const shown = items.filter((item) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return `${item.name} ${item.sku} ${item.location}`.toLowerCase().includes(q);
  });
  const openJobs = jobs.filter((job) => job.status !== "cancelled" && job.status !== "delivered");

  function saveItems(nextItems: StockItem[], nextMoves = moves) {
    setShop({ stockItems: nextItems, stockMoves: nextMoves });
  }

  function addItem(event: FormEvent) {
    event.preventDefault();
    const title = name.trim();
    if (!title) {
      toast.error("ใส่ชื่ออะไหล่");
      return;
    }
    const item: StockItem = {
      id: createId(),
      name: title,
      sku: sku.trim(),
      unit: unit.trim() || "ชิ้น",
      qty: 0,
      minQty: Number(minQty) || 0,
      cost: 0,
      location: location.trim(),
    };
    saveItems([item, ...items]);
    setName("");
    setSku("");
    setLocation("");
    setItemId(item.id);
    setTab("move");
    toast.success("เพิ่มอะไหล่ในคลังแล้ว รับเข้าจำนวนได้ที่แท็บถัดไป");
  }

  function postMove(event: FormEvent) {
    event.preventDefault();
    const job = jobs.find((row) => row.id === jobId);
    const result = applyStockMove(items, moves, {
      id: createId(),
      kind,
      itemId,
      qty: Number(qty),
      unitCost: unitCost === "" ? undefined : Number(unitCost),
      jobId: kind === "out" ? jobId : "",
      plate: kind === "out" ? job?.plate || "" : "",
      note,
      at: new Date().toISOString(),
    });
    if (result.error || !result.moves[0]) {
      toast.error(result.error || "บันทึกไม่สำเร็จ");
      return;
    }
    const stamped = { ...result.moves[0], id: result.moves[0].id || createId() };
    saveItems(result.items, [stamped, ...result.moves.slice(1)]);
    setQty("");
    setNote("");
    toast.success(kind === "in" ? "รับเข้าสต็อกแล้ว" : kind === "out" ? "ตัดสต็อกแล้ว" : "ปรับยอดคงเหลือแล้ว");
  }

  const picked = stockItemById(items, itemId);

  return (
    <div className="stock-page grid gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold">ตัดสต็อก · อะไหล่</h1>
          <p className="mt-1 text-sm text-muted">คลังของอู่ รับเข้า ตัดออกผูกใบงาน และรายงานมูลค่าคงเหลือ</p>
        </div>
        <p className="stock-pill">มูลค่าคงเหลือ {baht(report.value)}</p>
      </header>

      <div className="stock-stats">
        <Stat label="รายการ" value={String(report.skuCount)} />
        <Stat label="จำนวนคงเหลือ" value={String(report.qty)} />
        <Stat label="ต่ำกว่าขั้นต่ำ" value={String(report.low.length)} warn={report.low.length > 0} />
        <Stat label="ตัดเดือนนี้" value={baht(report.monthOutValue)} />
      </div>

      <div className="stock-tabs" role="tablist">
        {TABS.filter((item) => canWrite || item.id !== "move").map((item) => (
          <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={cn(tab === item.id && "is-on")} onClick={() => setTab(item.id)}>
            {item.label}
          </button>
        ))}
      </div>

      {tab === "shelf" ? (
        <div className="grid gap-3">
          {canWrite ? <Card className="grid gap-3 p-4">
            <form className="grid gap-3 sm:grid-cols-5" onSubmit={addItem}>
              <Field label="ชื่ออะไหล่"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="เช่น โช้คอัพหน้า" list="stock-name-hints" /></Field>
              <Field label="รหัส"><Input value={sku} onChange={(e) => setSku(e.target.value)} placeholder="เช่น SK-01" /></Field>
              <Field label="หน่วย"><Input value={unit} onChange={(e) => setUnit(e.target.value)} /></Field>
              <Field label="ขั้นต่ำ"><Input inputMode="decimal" value={minQty} onChange={(e) => setMinQty(e.target.value)} /></Field>
              <Field label="ที่เก็บ"><Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="เช่น ชั้น A" /></Field>
              <div className="sm:col-span-5"><Button type="submit"><PackagePlus className="size-4" />เพิ่มในคลัง</Button></div>
            </form>
            <datalist id="stock-name-hints">
              {shop.parts.map((part) => <option key={part} value={part} />)}
              {missing.map((part) => <option key={part} value={part} />)}
            </datalist>
            {missing.length ? <p className="text-sm text-muted">ใบงานเคยใช้แต่ยังไม่มีในคลัง: {missing.join(" · ")}</p> : null}
          </Card> : <p className="text-sm text-muted">ดูอย่างเดียว — บทบาทนี้แก้สต็อกไม่ได้</p>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Input className="max-w-xs" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ค้นชื่อ รหัส หรือที่เก็บ" aria-label="ค้นอะไหล่" />
            <p className="text-sm text-muted">{shown.length} รายการ</p>
          </div>
          <div className="overflow-x-auto rounded-xl bg-surface shadow-border">
            <table className="stock-table">
              <thead>
                <tr>
                  <th>อะไหล่</th>
                  <th>รหัส</th>
                  <th>ที่เก็บ</th>
                  <th className="num">คงเหลือ</th>
                  <th className="num">ขั้นต่ำ</th>
                  <th className="num">ทุน/หน่วย</th>
                  <th className="num">มูลค่า</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 ? (
                  <tr><td colSpan={8} className="empty">ยังไม่มีอะไหล่ในคลัง</td></tr>
                ) : shown.map((item) => (
                  <tr key={item.id} className={isLowStock(item) ? "is-low" : ""}>
                    <td>
                      <p className="font-semibold">{item.name}</p>
                      {isLowStock(item) ? <p className="text-xs">ต่ำกว่าขั้นต่ำ</p> : null}
                    </td>
                    <td>{item.sku || "—"}</td>
                    <td>{item.location || "—"}</td>
                    <td className="num">{item.qty} {item.unit}</td>
                    <td className="num">{item.minQty}</td>
                    <td className="num">{baht(item.cost)}</td>
                    <td className="num">{baht(item.qty * item.cost)}</td>
                    <td className="row-actions">
                      {canWrite ? <>
                      <button type="button" aria-label="รับเข้า" onClick={() => { setItemId(item.id); setKind("in"); setTab("move"); }}>รับเข้า</button>
                      <button type="button" aria-label="ตัดสต็อก" onClick={() => { setItemId(item.id); setKind("out"); setTab("move"); }}>ตัด</button>
                      <button type="button" aria-label="ลบออกจากคลัง" onClick={() => { if (!window.confirm(`ลบ ${item.name} ออกจากคลัง?`)) return; const next = removeStockItem(items, moves, item.id); saveItems(next.items, next.moves); }}>ลบ</button>
                      </> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {tab === "move" && canWrite ? (
        <Card className="grid gap-4 p-4">
          <div className="stock-kind" role="tablist">
            <button type="button" className={cn(kind === "in" && "is-on")} onClick={() => setKind("in")}><PackagePlus className="size-4" />รับเข้า</button>
            <button type="button" className={cn(kind === "out" && "is-on")} onClick={() => setKind("out")}><Minus className="size-4" />ตัดสต็อก</button>
            <button type="button" className={cn(kind === "adjust" && "is-on")} onClick={() => setKind("adjust")}><SlidersHorizontal className="size-4" />ปรับยอด</button>
          </div>
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={postMove}>
            <Field label="อะไหล่">
              <NativeSelect value={itemId} onChange={(e) => setItemId(e.target.value)} required>
                <option value="">เลือกอะไหล่</option>
                {items.map((item) => <option key={item.id} value={item.id}>{item.name} · เหลือ {item.qty} {item.unit}</option>)}
              </NativeSelect>
            </Field>
            <Field label={kind === "adjust" ? "ยอดคงเหลือใหม่" : "จำนวน"}>
              <Input inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} required />
            </Field>
            {kind !== "out" ? (
              <Field label={kind === "in" ? "ราคาทุน/หน่วย" : "ราคาทุนใหม่ (ว่าง = คงเดิม)"}>
                <Input inputMode="decimal" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} placeholder={picked ? String(picked.cost) : "0"} />
              </Field>
            ) : (
              <Field label="ตัดให้ใบงาน">
                <NativeSelect value={jobId} onChange={(e) => setJobId(e.target.value)}>
                  <option value="">ไม่ผูกใบงาน</option>
                  {openJobs.map((job) => <option key={job.id} value={job.id}>{job.plate} · {job.jobNumber}</option>)}
                </NativeSelect>
              </Field>
            )}
            <Field label="หมายเหตุ"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={kind === "out" ? "เช่น เปลี่ยนโช้คหน้า" : "เช่น ซื้อจากร้านประจำ"} /></Field>
            <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={!items.length}>{kind === "in" ? "บันทึกรับเข้า" : kind === "out" ? "ตัดสต็อก" : "ปรับยอด"}</Button>
              {picked ? <p className="text-sm text-muted">ตอนนี้เหลือ {picked.qty} {picked.unit} ทุน {baht(picked.cost)}</p> : null}
            </div>
          </form>
          <p className="text-xs text-muted">ตัดสต็อกไม่ไปแก้ต้นทุนในใบงานเอง ยอดทุนอยู่ที่รายงานคลัง ถ้าจำนวนไม่พอระบบไม่ให้ตัด</p>
          <p className="text-xs text-muted" data-testid="stock-avg-note">ต้นทุนคลังคิดแบบถัวเฉลี่ยถ่วงน้ำหนัก: รับเข้าแต่ละครั้งเฉลี่ยกับของเดิม ((จำนวนเดิม×ทุนเดิม + จำนวนรับ×ทุนรับ) ÷ จำนวนรวม) · ตัดเข้างานใช้ทุนเฉลี่ย ณ ตอนตัด → ใช้คิดกำไรขั้นต้นต่อใบงานและรายงานสินค้าในหน้าเอกสารขาย-ภาษี</p>
        </Card>
      ) : null}

      {tab === "report" ? (
        <div className="grid gap-3">
          <div className="stock-stats">
            <Stat label="รับเข้าเดือนนี้" value={`${report.monthInQty} · ${baht(report.monthInValue)}`} />
            <Stat label="ตัดออกเดือนนี้" value={`${report.monthOutQty} · ${baht(report.monthOutValue)}`} />
            <Stat label="รายการต่ำกว่าขั้นต่ำ" value={String(report.low.length)} warn={report.low.length > 0} />
          </div>
          <Card className="grid gap-2 p-4">
            <h2 className="font-display font-semibold">อะไหล่ที่ตัดมากสุดเดือนนี้</h2>
            {report.byItem.length === 0 ? <p className="text-sm text-muted">เดือนนี้ยังไม่มีการตัดสต็อก</p> : (
              <ul className="grid gap-1">
                {report.byItem.map((row) => (
                  <li key={row.item.id} className="flex justify-between gap-3 text-sm">
                    <span>{row.item.name}</span>
                    <span className="tabular">{row.outQty} {row.item.unit} · {baht(row.outValue)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <div className="overflow-x-auto rounded-xl bg-surface shadow-border">
            <table className="stock-table">
              <thead>
                <tr>
                  <th>วันเวลา</th>
                  <th>รายการ</th>
                  <th>ประเภท</th>
                  <th className="num">จำนวน</th>
                  <th className="num">ทุน</th>
                  <th>ใบงาน</th>
                  <th>หมายเหตุ</th>
                </tr>
              </thead>
              <tbody>
                {moves.length === 0 ? <tr><td colSpan={7} className="empty">ยังไม่มีความเคลื่อนไหว</td></tr> : moves.slice(0, 80).map((move) => {
                  const item = stockItemById(items, move.itemId);
                  return (
                    <tr key={move.id}>
                      <td>{move.at.slice(0, 16).replace("T", " ")}</td>
                      <td>{item?.name || "ลบออกจากคลังแล้ว"}</td>
                      <td><span className={cn("move-tag", `move-${move.kind}`)}>{move.kind === "in" ? "รับเข้า" : move.kind === "out" ? "ตัดออก" : "ปรับยอด"}</span></td>
                      <td className="num">{move.qty}</td>
                      <td className="num">{baht(move.unitCost)}</td>
                      <td>{move.jobId ? <Link to="/jobs/$jobId" params={{ jobId: move.jobId }} className="font-medium text-accent">{move.plate || "เปิดใบงาน"}</Link> : "—"}</td>
                      <td>{move.note || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className={cn("stock-stat", warn && "is-warn")}>
      <p>{label}</p>
      <strong>{value}</strong>
    </div>
  );
}
