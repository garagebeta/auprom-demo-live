import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, NativeSelect } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { AcctCtx } from "@/components/acct/ctx";
import { acctSavePartyFn } from "@/lib/acct/acct.functions";
import { errText } from "@/lib/acct/client";
import { branchLabel, isValidTaxId, PARTY_KIND_LABEL, type Party, type PartyKind } from "@/lib/acct/types";
import { useGarage } from "@/lib/store";

const INSURER_DOCS = ["ใบเคลม / ใบสั่งซ่อม", "ใบเสนอราคาที่อนุมัติ", "รูปก่อนซ่อม-หลังซ่อม", "ใบแจ้งหนี้", "ใบกำกับภาษี", "ใบรับรถคืนที่ลูกค้าเซ็น"];
type Draft = Omit<Party, "partyId" | "creditDays"> & { partyId?: string; creditDays: string; docsText: string };
const blank = (kind: PartyKind = "person"): Draft => ({
  kind, ref: "", name: "", taxId: "", branchKind: "hq", branchNo: "", address: "", phone: "", email: "", creditDays: kind === "insurer" ? "30" : "0",
  requiredDocs: [], active: true, docsText: kind === "insurer" ? INSURER_DOCS.join("\n") : "",
});

export function PartiesTab({ ctx }: { ctx: AcctCtx }) {
  const customers = useGarage((s) => s.customers);
  const [d, setD] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const canEdit = ctx.settings.canIssue;
  const taxBad = Boolean(d && d.taxId.trim() && !isValidTaxId(d.taxId));

  async function save() {
    if (!d) return;
    setBusy(true);
    try {
      await acctSavePartyFn({ data: { ...d, creditDays: Number(d.creditDays) || 0, requiredDocs: d.docsText.split("\n").map((x) => x.trim()).filter(Boolean) } });
      toast.success("บันทึกแล้ว");
      setD(null);
      ctx.reload();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3">
      {canEdit ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => setD(blank("person"))}>เพิ่มลูกค้า</Button>
          <Button type="button" variant="secondary" onClick={() => setD(blank("company"))}>เพิ่มนิติบุคคล</Button>
          <Button type="button" variant="secondary" onClick={() => setD(blank("insurer"))} data-testid="party-new-insurer">เพิ่มบริษัทประกัน</Button>
        </div>
      ) : null}
      {d ? (
        <Card className="grid gap-3 p-4 md:grid-cols-3" data-testid="party-form">
          <Field label="ประเภท">
            <NativeSelect value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value as PartyKind })}>
              {(Object.keys(PARTY_KIND_LABEL) as PartyKind[]).map((k) => <option key={k} value={k}>{PARTY_KIND_LABEL[k]}</option>)}
            </NativeSelect>
          </Field>
          <Field label="ชื่อ (ตามทะเบียน)"><Input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} data-testid="party-name" /></Field>
          {d.kind !== "insurer" ? (
            <Field label="ผูกกับลูกค้าในแอป">
              <NativeSelect value={d.ref} onChange={(e) => {
                const c = customers.find((x) => x.id === e.target.value);
                setD({ ...d, ref: e.target.value, ...(c && !d.name ? { name: c.name, phone: c.phone, address: c.address, taxId: c.taxId ?? "" } : {}) });
              }}>
                <option value="">— ไม่ผูก —</option>
                {customers.slice(0, 500).map((c) => <option key={c.id} value={c.id}>{c.name} {c.phone}</option>)}
              </NativeSelect>
            </Field>
          ) : <div />}
          <Field label="เลขประจำตัวผู้เสียภาษี" hint={taxBad ? <span className="text-danger">เลขไม่ถูกต้อง (ตรวจหลักสุดท้าย)</span> : "13 หลัก"}>
            <Input value={d.taxId} inputMode="numeric" onChange={(e) => setD({ ...d, taxId: e.target.value })} data-testid="party-tax" />
          </Field>
          <Field label="สาขา">
            <div className="flex gap-2">
              <NativeSelect value={d.branchKind} onChange={(e) => setD({ ...d, branchKind: e.target.value as "hq" | "branch" })}>
                <option value="hq">สำนักงานใหญ่</option><option value="branch">สาขา</option>
              </NativeSelect>
              {d.branchKind === "branch" ? <Input value={d.branchNo} placeholder="00001" onChange={(e) => setD({ ...d, branchNo: e.target.value })} /> : null}
            </div>
          </Field>
          <Field label="เครดิต (วัน)"><Input value={d.creditDays} inputMode="numeric" onChange={(e) => setD({ ...d, creditDays: e.target.value })} /></Field>
          <Field label="ที่อยู่สำหรับออกบิล" className="md:col-span-2"><Input value={d.address} onChange={(e) => setD({ ...d, address: e.target.value })} data-testid="party-address" /></Field>
          <Field label="โทร"><Input value={d.phone} onChange={(e) => setD({ ...d, phone: e.target.value })} /></Field>
          {d.kind === "insurer" ? (
            <Field label="เอกสารที่ต้องใช้ (บรรทัดละ 1 รายการ)" className="md:col-span-3">
              <Textarea rows={5} value={d.docsText} onChange={(e) => setD({ ...d, docsText: e.target.value })} data-testid="party-docs" />
            </Field>
          ) : null}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={d.active} onChange={(e) => setD({ ...d, active: e.target.checked })} /> ใช้งาน</label>
          <div className="flex justify-end gap-2 md:col-span-2">
            <Button type="button" variant="ghost" onClick={() => setD(null)}>ยกเลิก</Button>
            <Button type="button" disabled={busy || taxBad} onClick={() => void save()} data-testid="party-save">บันทึก</Button>
          </div>
        </Card>
      ) : null}
      <Card className="overflow-x-auto p-0">
        <table className="w-full min-w-[760px] text-sm" data-testid="parties-table">
          <thead className="bg-surface-2 text-left"><tr><th className="p-2">ประเภท</th><th className="p-2">ชื่อ</th><th className="p-2">เลขผู้เสียภาษี / สาขา</th><th className="p-2">ที่อยู่</th><th className="p-2">เครดิต</th><th className="p-2">เอกสารที่ต้องใช้</th><th /></tr></thead>
          <tbody>
            {ctx.parties.map((p) => (
              <tr key={p.partyId} className={p.active ? "border-t border-border" : "border-t border-border text-muted"}>
                <td className="p-2">{PARTY_KIND_LABEL[p.kind]}</td><td className="p-2">{p.name}</td>
                <td className="p-2">{p.taxId ? `${p.taxId} · ${branchLabel(p)}` : "—"}</td><td className="p-2">{p.address}</td>
                <td className="p-2">{p.creditDays ? `${p.creditDays} วัน` : ""}</td><td className="p-2 text-xs">{p.requiredDocs.join(", ")}</td>
                <td className="p-2">{canEdit ? <Button type="button" size="sm" variant="ghost" onClick={() => setD({ ...p, creditDays: String(p.creditDays), docsText: p.requiredDocs.join("\n") })}>แก้</Button> : null}</td>
              </tr>
            ))}
            {!ctx.parties.length ? <tr><td colSpan={7} className="p-4 text-center text-muted">ยังไม่มี — ใบงานที่ไม่มีข้อมูลภาษีของลูกค้าจะใช้ชื่อ/ที่อยู่จากลูกค้าในแอป</td></tr> : null}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
