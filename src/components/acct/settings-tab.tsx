import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, NativeSelect } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import type { AcctCtx } from "@/components/acct/ctx";
import { acctSaveSettingsFn } from "@/lib/acct/acct.functions";
import { errText } from "@/lib/acct/client";
import { normalizePromptPayId } from "@/lib/acct/promptpay";
import { DOC_TYPE_LABEL, DOC_TYPES, isValidTaxId, type AcctSettings, type DocFormat } from "@/lib/acct/types";

export function SettingsTab({ ctx }: { ctx: AcctCtx }) {
  const [s, setS] = useState<AcctSettings>(ctx.settings);
  const [busy, setBusy] = useState(false);
  const ro = !ctx.settings.canEdit;
  const taxBad = s.taxId.trim() !== "" && !isValidTaxId(s.taxId);
  const ppBad = s.promptpayId.trim() !== "" && !normalizePromptPayId(s.promptpayId);
  type FmtKey = (typeof DOC_TYPES)[number] | "payment_voucher";
  const FMT_KEYS: FmtKey[] = [...DOC_TYPES, "payment_voucher"];
  const fmtLabel = (t: FmtKey) => (t === "payment_voucher" ? "ใบสำคัญจ่าย" : DOC_TYPE_LABEL[t]);
  const fmtOf = (t: FmtKey): DocFormat => s.docFormats[t] ?? { prefix: "PV", period: "month" };
  const fmt = (t: FmtKey, patch: Partial<DocFormat>) => setS({ ...s, docFormats: { ...s.docFormats, [t]: { ...fmtOf(t), ...patch } } });
  const sample = (t: FmtKey) => {
    const f = fmtOf(t);
    const now = new Date();
    const y = s.docFormats.yearStyle === "be" ? now.getFullYear() + 543 : now.getFullYear();
    const key = f.period === "month" ? `${String(y).slice(2)}${String(now.getMonth() + 1).padStart(2, "0")}` : f.period === "year" ? String(y) : "";
    return `${f.prefix}${key}-${"1".padStart(s.docFormats.width, "0")}`;
  };

  async function save() {
    setBusy(true);
    try {
      await acctSaveSettingsFn({ data: { ...s } });
      toast.success("บันทึกตั้งค่าภาษีแล้ว");
      ctx.reload();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3" data-testid="settings-tab">
      {ro ? <Card className="p-3 text-sm text-muted">แก้ได้เฉพาะเจ้าของอู่</Card> : null}
      <fieldset disabled={ro} className="grid gap-3">
        <Card className="grid gap-3 p-4 md:grid-cols-3">
          <h2 className="font-semibold md:col-span-3">ข้อมูลผู้ขาย (หัวใบกำกับภาษี)</h2>
          <Field label="ชื่อตามทะเบียน"><Input value={s.legalName} onChange={(e) => setS({ ...s, legalName: e.target.value })} data-testid="set-legal" /></Field>
          <Field label="เลขประจำตัวผู้เสียภาษี" hint={taxBad ? <span className="text-danger">เลขไม่ถูกต้อง</span> : "13 หลัก"}>
            <Input value={s.taxId} inputMode="numeric" onChange={(e) => setS({ ...s, taxId: e.target.value })} data-testid="set-tax" />
          </Field>
          <Field label="สาขา">
            <div className="flex gap-2">
              <NativeSelect value={s.branchKind} onChange={(e) => setS({ ...s, branchKind: e.target.value as "hq" | "branch" })}>
                <option value="hq">สำนักงานใหญ่</option><option value="branch">สาขา</option>
              </NativeSelect>
              {s.branchKind === "branch" ? <Input value={s.branchNo} placeholder="00001" onChange={(e) => setS({ ...s, branchNo: e.target.value })} /> : null}
            </div>
          </Field>
          <Field label="ที่อยู่" className="md:col-span-2"><Input value={s.address} onChange={(e) => setS({ ...s, address: e.target.value })} data-testid="set-address" /></Field>
          <Field label="โทร"><Input value={s.phone} onChange={(e) => setS({ ...s, phone: e.target.value })} /></Field>
        </Card>
        <Card className="grid gap-3 p-4 md:grid-cols-3">
          <h2 className="font-semibold md:col-span-3">ภาษี</h2>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.vatRegistered} onChange={(e) => setS({ ...s, vatRegistered: e.target.checked })} data-testid="set-vat" /> จดทะเบียนภาษีมูลค่าเพิ่ม</label>
          <Field label="อัตรา VAT (%)"><Input value={String(s.vatRate)} inputMode="decimal" onChange={(e) => setS({ ...s, vatRate: Number(e.target.value) || 0 })} data-testid="set-rate" /></Field>
          <Field label="ราคาที่ใส่ในเอกสาร">
            <NativeSelect value={s.pricesIncludeVat ? "incl" : "excl"} onChange={(e) => setS({ ...s, pricesIncludeVat: e.target.value === "incl" })} data-testid="set-incl">
              <option value="excl">ไม่รวม VAT (บวก VAT เพิ่ม)</option><option value="incl">รวม VAT แล้ว (ถอด VAT ออก)</option>
            </NativeSelect>
          </Field>
          <Field label="หัก ณ ที่จ่าย ค่าเริ่มต้น (%)" hint="คิดจากฐานก่อน VAT · แก้ได้ทุกครั้งที่รับเงิน"><Input value={String(s.whtDefaultRate)} inputMode="decimal" onChange={(e) => setS({ ...s, whtDefaultRate: Number(e.target.value) || 0 })} /></Field>
          <Field label="พร้อมเพย์ (เบอร์มือถือ / เลขผู้เสียภาษี / e-Wallet)" hint={ppBad ? <span className="text-danger">รูปแบบไม่ถูกต้อง</span> : "ใช้สร้าง QR บนใบแจ้งหนี้"}>
            <Input value={s.promptpayId} onChange={(e) => setS({ ...s, promptpayId: e.target.value })} data-testid="set-pp" />
          </Field>
          <div className="md:col-span-3 grid gap-1">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={Boolean(s.cnAllowAbbreviated)} onChange={(e) => setS({ ...s, cnAllowAbbreviated: e.target.checked })} data-testid="set-cn-abb" />
              ใบลดหนี้อ้างใบกำกับภาษีอย่างย่อได้
            </label>
            <p className="text-xs text-muted">ค่าเริ่มต้น: ปิด (ออกใบลดหนี้อ้างใบกำกับภาษีอย่างย่อไม่ได้) · เปิดเมื่ออู่ต้องการออกใบลดหนี้จากใบกำกับภาษีอย่างย่อ · ใบเพิ่มหนี้ไม่เกี่ยวกับค่านี้</p>
          </div>
          <Field label="ข้อความรับประกัน (พิมพ์บนใบเสร็จงานซ่อม)"><Input value={s.warrantyText} onChange={(e) => setS({ ...s, warrantyText: e.target.value })} data-testid="set-warranty" /></Field>
        </Card>
        <Card className="grid gap-3 p-4">
          <h2 className="font-semibold">รูปแบบเลขที่เอกสาร</h2>
          <div className="grid gap-2 md:grid-cols-3">
            <Field label="ปีในเลขที่เอกสาร">
              <NativeSelect value={s.docFormats.yearStyle} onChange={(e) => setS({ ...s, docFormats: { ...s.docFormats, yearStyle: e.target.value as "ce" | "be" } })} data-testid="set-year-style">
                <option value="ce">ค.ศ. (เช่น 2026 → 26)</option><option value="be">พ.ศ. (เช่น 2569 → 69)</option>
              </NativeSelect>
            </Field>
            <Field label="จำนวนหลักเลขรัน"><Input value={String(s.docFormats.width)} inputMode="numeric" onChange={(e) => setS({ ...s, docFormats: { ...s.docFormats, width: Number(e.target.value) || 4 } })} /></Field>
          </div>
          {FMT_KEYS.map((t) => (
            <div key={t} className="grid grid-cols-[10rem_6rem_10rem_1fr] items-center gap-2 text-sm">
              <span>{fmtLabel(t)}</span>
              <Input value={fmtOf(t).prefix} onChange={(e) => fmt(t, { prefix: e.target.value.toUpperCase() })} />
              <NativeSelect value={fmtOf(t).period} onChange={(e) => fmt(t, { period: e.target.value as DocFormat["period"] })}>
                <option value="month">เริ่มใหม่ทุกเดือน</option><option value="year">เริ่มใหม่ทุกปี</option><option value="none">รันต่อเนื่อง</option>
              </NativeSelect>
              <span className="font-mono text-muted">{sample(t)}</span>
            </div>
          ))}
          <div className="rounded-md bg-surface-2 p-3 text-sm" data-testid="set-number-preview">
            <b>ตัวอย่างเลขถัดไป (เลขรัน 0001):</b>{" "}
            {FMT_KEYS.map((t) => `${fmtLabel(t)} ${sample(t)}`).join(" · ")}
          </div>
          <p className="text-xs text-muted">เปลี่ยนรูปแบบได้ แต่เอกสารที่ออกแล้วใช้เลขเดิม · เลขรันแยกต่ออู่/ประเภท/งวด ไม่ข้ามไม่ซ้ำ</p>
          <p className="text-xs text-muted">
            เปลี่ยนปี ค.ศ./พ.ศ. กลางเดือน: เลขใหม่ใช้ปีแบบใหม่ (เช่น TX2612-0005 → TX6912-0001) ชุดเลขของปีแบบใหม่เริ่มที่ 0001
            แต่ไม่ซ้ำกับเลขเดิมเพราะตัวเลขปีต่างกัน · ถ้าเปลี่ยนกลับ ชุดเลขเดิมจะวิ่งต่อจากเลขล่าสุด · ระบบกันเลขซ้ำในฐานข้อมูล
            (ถ้าตั้งงวดเป็น "รันต่อเนื่อง" เลขไม่มีปี จึงวิ่งต่อเนื่องตามเดิม)
          </p>
        </Card>
      </fieldset>
      {!ro ? <Button type="button" className="justify-self-end" disabled={busy || taxBad || ppBad} onClick={() => void save()} data-testid="set-save">บันทึกตั้งค่าภาษี</Button> : null}
    </div>
  );
}
