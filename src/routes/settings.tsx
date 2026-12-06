import { createFileRoute } from "@tanstack/react-router";
import { DOC_FEATURES_ON } from "@/lib/doc-features";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, NativeSelect } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { StaffListEditor } from "@/components/staff-list";
import { PhotoLimitsCard } from "@/components/photo-limits-card";
import { ALERT_LEAD_OPTIONS, requestBrowserNotify } from "@/lib/alerts";
import { IN_NETWORK_INSURERS, isInNetworkInsurer } from "@/lib/constants";
import { shopPreQc, shopRepairQc } from "@/lib/qc";
import { cloudStatusFn } from "@/lib/garage";
import { formatDate } from "@/lib/format";
import { DEFAULT_INTAKE_TERMS, shopDocs } from "@/lib/print-docs";
import { Textarea } from "@/components/ui/textarea";
import { useGarage } from "@/lib/store";

export const Route = createFileRoute("/settings")({ component: SettingsPage });

function formatWhen(iso: string) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
  return `${formatDate(iso)} ${time}`;
}

function clerkStatus(): string {
  return "เสมียน";
}

function SettingsPage() {
  const shop = useGarage((s) => s.shop);
  const setShop = useGarage((s) => s.setShop);
  const lastSyncedAt = useGarage((s) => s.lastSyncedAt);
  const [shopName, setShopName] = useState(shop.name);
  const [shopPhone, setShopPhone] = useState(shop.phone);
  const [shopAddress, setShopAddress] = useState(shop.address);
  const [advisors, setAdvisors] = useState(shop.advisors);
  const [mechanics, setMechanics] = useState(shop.mechanics);
  const [contractors, setContractors] = useState(shop.contractors ?? []);
  const [qcInspectors, setQcInspectors] = useState(shop.qcInspectors ?? []);
  const [owners, setOwners] = useState(shop.owners ?? []);
  const [managers, setManagers] = useState(shop.managers ?? []);
  const [creators, setCreators] = useState(shop.creators ?? []);
  const [accountants, setAccountants] = useState(shop.accountants ?? []);
  const [insurers, setInsurers] = useState(shop.insurers ?? []);
  const [parts, setParts] = useState(shop.parts ?? []);
  const [brands, setBrands] = useState(shop.brands ?? []);
  const [repairQc, setRepairQc] = useState(() => shopRepairQc(shop));
  const [preQc, setPreQc] = useState(() => shopPreQc(shop));
  const [docs, setDocs] = useState(() => shopDocs(shop));
  const [cloudOk, setCloudOk] = useState<boolean | null>(null);
  const [cloudMeta, setCloudMeta] = useState("");

  const refreshCloud = useCallback(() => {
    void cloudStatusFn()
      .then((status) => {
        setCloudOk(status.ok);
        const when = status.savedAt || lastSyncedAt;
        const time = when ? formatWhen(when) : "";
        setCloudMeta(
          time
            ? `ชุดล่าสุดบนคลาวด์ ${time} · งาน ${status.jobCount} ใบ · ลูกค้า ${status.customerCount} คน`
            : `งาน ${status.jobCount} ใบ · ลูกค้า ${status.customerCount} คน`,
        );
      })
      .catch(() => setCloudOk(false));
  }, [lastSyncedAt]);

  useEffect(() => {
    refreshCloud();
  }, [refreshCloud]);

  useEffect(() => {
    setAdvisors(shop.advisors);
    setMechanics(shop.mechanics);
    setContractors(shop.contractors ?? []);
    setQcInspectors(shop.qcInspectors ?? []);
    setOwners(shop.owners ?? []);
    setManagers(shop.managers ?? []);
    setCreators(shop.creators ?? []);
    setAccountants(shop.accountants ?? []);
    setInsurers((shop.insurers ?? []).filter((name) => !isInNetworkInsurer(name)));
    setParts(shop.parts ?? []);
    setBrands(shop.brands ?? []);
    setRepairQc(shopRepairQc(shop));
    setPreQc(shopPreQc(shop));
  }, [shop.advisors, shop.mechanics, shop.contractors, shop.qcInspectors, shop.owners, shop.managers, shop.creators, shop.accountants, shop.insurers, shop.parts, shop.brands, shop.repairQc, shop.preQc]);

  function saveShop(e: FormEvent) {
    e.preventDefault();
    const name = shopName.trim() || "อู่พร้อม";
    const nextAdvisors = [...new Set(advisors.map((n) => n.trim()).filter(Boolean))];
    const nextMechanics = [...new Set(mechanics.map((n) => n.trim()).filter(Boolean))];
    const nextContractors = [...new Set(contractors.map((n) => n.trim()).filter(Boolean))];
    const nextQc = [...new Set(qcInspectors.map((n) => n.trim()).filter(Boolean))];
    const nextOwners = [...new Set(owners.map((n) => n.trim()).filter(Boolean))];
    const nextManagers = [...new Set(managers.map((n) => n.trim()).filter(Boolean))];
    const nextCreators = [...new Set(creators.map((n) => n.trim()).filter(Boolean))];
    const nextAccountants = [...new Set(accountants.map((n) => n.trim()).filter(Boolean))];
    const nextInsurers = [...new Set(insurers.map((n) => n.trim()).filter((n) => n && !isInNetworkInsurer(n)))];
    const nextParts = [...new Set(parts.map((n) => n.trim()).filter(Boolean))];
    const nextBrands = [...new Set(brands.map((n) => n.trim()).filter(Boolean))];
    const nextRepair = [...new Set(repairQc.map((n) => n.trim()).filter(Boolean))];
    const nextPre = [...new Set(preQc.map((n) => n.trim()).filter(Boolean))];
    setAdvisors(nextAdvisors);
    setMechanics(nextMechanics);
    setContractors(nextContractors);
    setQcInspectors(nextQc);
    setOwners(nextOwners);
    setManagers(nextManagers);
    setCreators(nextCreators);
    setAccountants(nextAccountants);
    setInsurers(nextInsurers);
    setParts(nextParts);
    setBrands(nextBrands);
    setRepairQc(nextRepair);
    setPreQc(nextPre);
    setShop({
      name,
      phone: shopPhone.trim(),
      address: shopAddress.trim(),
      advisors: nextAdvisors,
      mechanics: nextMechanics,
      contractors: nextContractors,
      qcInspectors: nextQc,
      owners: nextOwners,
      managers: nextManagers,
      creators: nextCreators,
      accountants: nextAccountants,
      insurers: nextInsurers,
      parts: nextParts,
      brands: nextBrands,
      repairQc: nextRepair,
      preQc: nextPre,
    });
    toast.success("บันทึกตั้งค่าอู่แล้ว — ใช้ได้ทุกเครื่องในบัญชีนี้");
  }

  return (
    <div className="grid gap-5">
      <header>
        <h1 className="font-display text-3xl font-semibold tracking-tight">ตั้งค่าอู่</h1>
        <p className="mt-1 max-w-xl text-sm text-muted">
          ชื่ออู่ รายชื่อที่ปรึกษา ช่าง ผู้ตรวจ QC และแจ้งเตือนคิว — ใช้ร่วมกันทุกเครื่องที่ล็อกอินบัญชีนี้
        </p>
      </header>

      <Card className="grid gap-2 p-5">
        <h2 className="font-display font-semibold">รูปใบงาน</h2>
        <p className="text-sm text-muted">
          ไม่ส่งรูปขึ้น Google Drive แล้ว รูปใหม่อยู่กับใบงานในอัลบั้ม กดเซฟลงเครื่องหรือแชร์เมื่อต้องการเก็บไฟล์
        </p>
        <PhotoLimitsCard />
      </Card>

      <Card className="grid gap-2 p-5">
        <h2 className="font-display font-semibold">สำรองข้อมูล</h2>
        <p className="text-sm text-muted">
          {cloudOk === false
            ? "ยังเชื่อมคลาวด์ไม่สำเร็จ"
            : "งานถูกเซฟบนคลาวด์อัตโนมัติ การสำรองและกู้คืนทำได้จากคอนโซลผู้ดูแลระบบ (เว็บแยก) เท่านั้น"}
        </p>
        {cloudMeta ? <p className="text-xs text-muted">{cloudMeta}</p> : null}
      </Card>

      {DOC_FEATURES_ON ? (
      <Card className="grid gap-3 p-5" data-testid="print-docs-settings">
        <div>
          <h2 className="font-display font-semibold">เอกสารพิมพ์ (ใบรับรถ / ใบแจ้งหนี้-ใบวางบิล)</h2>
          <p className="text-sm text-muted">ใช้ชื่ออู่ ที่อยู่ และเบอร์โทรจากด้านล่าง ข้อมูลนี้พิมพ์บนหัวเอกสารและท้ายใบแจ้งหนี้</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="เลขประจำตัวผู้เสียภาษี"><Input value={docs.taxId} onChange={(e) => setDocs({ ...docs, taxId: e.target.value })} /></Field>
          <Field label="สาขา"><Input value={docs.branch} placeholder="เช่น สำนักงานใหญ่" onChange={(e) => setDocs({ ...docs, branch: e.target.value })} /></Field>
          <Field label="LINE อู่"><Input value={docs.lineId} onChange={(e) => setDocs({ ...docs, lineId: e.target.value })} /></Field>
          <Field label="อีเมลอู่"><Input value={docs.email} onChange={(e) => setDocs({ ...docs, email: e.target.value })} /></Field>
          <Field label="บัญชีรับเงิน (บรรทัดละ 1 บัญชี)" className="sm:col-span-2"><Textarea rows={2} value={docs.bankAccounts} placeholder="เช่น ธนาคาร... เลขที่บัญชี ... ชื่อบัญชี ..." onChange={(e) => setDocs({ ...docs, bankAccounts: e.target.value })} /></Field>
          <Field label="ข้อตกลงการรับ-ส่งมอบรถ (บรรทัดละ 1 ข้อ · เว้นว่าง = ใช้ข้อความมาตรฐาน)" className="sm:col-span-2"><Textarea rows={6} value={docs.intakeTerms} placeholder={DEFAULT_INTAKE_TERMS} onChange={(e) => setDocs({ ...docs, intakeTerms: e.target.value })} /></Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" data-testid="print-docs-save" onClick={() => { setShop({ docs: { ...docs, intakeTerms: docs.intakeTerms.trim() } }); toast.success("บันทึกหัวเอกสารแล้ว"); }}>บันทึกเอกสารพิมพ์</Button>
          <Button type="button" variant="secondary" onClick={() => setDocs({ ...docs, intakeTerms: DEFAULT_INTAKE_TERMS })}>ใส่ข้อตกลงมาตรฐานเพื่อแก้</Button>
        </div>
      </Card>
      ) : null}

      <Card className="p-5">
        <form onSubmit={saveShop} className="grid gap-3 sm:grid-cols-2">
          <Field label="ชื่ออู่">
            <Input value={shopName} onChange={(e) => setShopName(e.target.value)} />
          </Field>
          <Field label="โทรศัพท์อู่">
            <Input value={shopPhone} onChange={(e) => setShopPhone(e.target.value)} />
          </Field>
          <Field label="ที่อยู่" className="sm:col-span-2">
            <Input value={shopAddress} onChange={(e) => setShopAddress(e.target.value)} />
          </Field>
          <div className="grid gap-5 border-t border-border pt-4 sm:col-span-2 sm:grid-cols-2">
            <StaffListEditor
              title="ผู้สร้าง"
              placeholder="เช่น ผู้สร้างเอ"
              names={creators}
              onChange={setCreators}
              statusOf={() => "ผู้สร้าง"}
              hint="ผู้สร้างเอ และผู้สร้างบี เป็นผู้สร้างระบบ ชื่อนี้ผูกกับเครื่องได้เฉพาะบัญชีผู้ดูแลแพลตฟอร์ม"
            />
            <StaffListEditor
              title="เจ้าของ"
              placeholder="เช่น เจ้าของเดโม"
              names={owners}
              onChange={setOwners}
              statusOf={() => "เจ้าของ"}
              hint="สถานะเจ้าของ ยังไม่จำกัดสิทธิ์ — มีเจ้าของเดโม"
            />
            <StaffListEditor
              title="ผู้จัดการ"
              placeholder="เช่น ผู้จัดการเดโม"
              names={managers}
              onChange={setManagers}
              statusOf={() => "ผู้จัดการ"}
              hint="สถานะผู้จัดการ ยังไม่จำกัดสิทธิ์ — มีผู้จัดการเดโม"
            />
            <StaffListEditor
              title="บัญชี"
              placeholder="เช่น คุณเอ"
              names={accountants}
              onChange={setAccountants}
              statusOf={() => "บัญชี"}
              hint="สถานะบัญชี ยังไม่จำกัดสิทธิ์"
            />
            <StaffListEditor
              title="ที่ปรึกษา"
              placeholder="เช่น นิด ที่ปรึกษา"
              names={advisors}
              onChange={setAdvisors}
              statusOf={clerkStatus}
              hint="สถานะเสมียน ยังไม่จำกัดสิทธิ์"
            />
            <StaffListEditor
              title="ช่าง"
              placeholder="เช่น ช่างโจ"
              names={mechanics}
              onChange={setMechanics}
              statusOf={() => "ช่าง"}
              hint="สถานะช่าง ยังไม่จำกัดสิทธิ์การใช้งาน"
            />
            <StaffListEditor
              title="ช่างรับเหมา"
              placeholder="เช่น ร้านสมชาย"
              addLabel="เพิ่มช่างรับเหมา"
              names={contractors}
              onChange={setContractors}
              hint="ใช้เป็นชื่อผู้รับผิดชอบเท่านั้น ไม่มีผลต่อระบบ"
            />
            <div id="qc-staff" className="grid scroll-mt-24 gap-2 sm:col-span-2">
              <StaffListEditor
                title="ผู้ตรวจ QC"
                placeholder="เช่น นิด QC"
                addLabel="เพิ่มผู้ QC"
                names={qcInspectors}
                onChange={setQcInspectors}
                statusOf={() => "เสมียน"}
                hint="สถานะเสมียน ยังไม่จำกัดสิทธิ์ — รายชื่อนี้ขึ้นในใบงานตอนตรวจคุณภาพ"
              />
            </div>
            <div className="grid gap-2 sm:col-span-2">
              <p className="text-sm font-medium">บริษัทประกันในเครือ</p>
              <div className="flex flex-wrap gap-2">
                {IN_NETWORK_INSURERS.map((name) => (
                  <span key={name} className="rounded-lg bg-surface-2 px-3 py-2 text-sm">
                    {name}
                  </span>
                ))}
              </div>
              <p className="text-sm text-muted">สี่บริษัทนี้เลือกได้ตอนรับรถ ไม่ต้องเพิ่มในรายการ</p>
            </div>
            <div className="grid gap-2">
              <StaffListEditor
                title="บริษัทนอกเครือที่ใช้บ่อย"
                placeholder="เช่น วิริยะประกันภัย"
                addLabel="เพิ่มบริษัท"
                names={insurers}
                onChange={setInsurers}
              />
              <p className="text-sm text-muted">นอกเครือพิมพ์ชื่อเองตอนรับรถได้เสมอ รายการนี้เป็นทางลัด</p>
            </div>
            <div id="pre-qc" className="grid scroll-mt-24 gap-2 sm:col-span-2">
              <StaffListEditor
                title="รายการ QC ก่อนรับรถ"
                placeholder="เช่น ของมีค่าในรถ"
                addLabel="เพิ่มรายการ QC"
                names={preQc}
                onChange={setPreQc}
              />
              <p className="text-sm text-muted">
                รายการตั้งต้นตอนรับรถ เพิ่มหรือลบได้ที่นี่ ใบงานที่รับแล้วแก้ในใบนั้นได้โดยตรง
              </p>
            </div>
            <div id="repair-qc" className="grid scroll-mt-24 gap-2 sm:col-span-2">
              <StaffListEditor
                title="รายการ QC งานซ่อม"
                placeholder="เช่น อื่นๆ หรือ ทดลองขับ"
                addLabel="เพิ่มรายการ QC"
                names={repairQc}
                onChange={setRepairQc}
              />
              <p className="text-sm text-muted">
                รายการตั้งต้นของใบงานใหม่ หลังรับรถแล้วเพิ่ม ลบ และพิมพ์อื่นๆ ในใบงานนั้นได้โดยตรง
              </p>
            </div>
            <StaffListEditor
              title="ยี่ห้อรถ"
              placeholder="เช่น Toyota"
              addLabel="เพิ่มยี่ห้อ"
              names={brands}
              onChange={setBrands}
            />
            <StaffListEditor
              title="อะไหล่"
              placeholder="เช่น กันชนหน้า"
              addLabel="เพิ่มอะไหล่"
              names={parts}
              onChange={setParts}
            />
          </div>
          <div className="sm:col-span-2">
            <Button type="submit">บันทึกตั้งค่าอู่</Button>
          </div>
        </form>
      </Card>

      <Card className="grid gap-4 p-5">
        <div>
          <h2 className="font-display font-semibold">แจ้งเตือนอัตโนมัติ</h2>
          <p className="mt-1 text-sm text-muted">
            ระบบดูตารางนัดคิวและวันนัดรับเงินจากประกันเอง แล้วเตือนที่กระดิ่งเมื่อใกล้ถึง เลยกำหนด
            หรือนัดรับเงินวันนี้
          </p>
        </div>
        <Field label="เตือนก่อนถึงวัน">
          <NativeSelect
            value={shop.alertLeadDays ?? shop.alertLeadMinutes}
            onChange={(e) => {
              const n = Number(e.target.value);
              setShop({ alertLeadDays: n, alertLeadMinutes: n });
            }}
          >
            {ALERT_LEAD_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n} วัน
              </option>
            ))}
          </NativeSelect>
        </Field>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm">แสดงงานรอ QC บนกระดิ่ง</p>
          <Button
            type="button"
            variant={shop.showQcBell === false ? "secondary" : "default"}
            onClick={() => setShop({ showQcBell: shop.showQcBell === false })}
          >
            {shop.showQcBell === false ? "ปิดอยู่" : "เปิดอยู่"}
          </Button>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted">
            {shop.browserNotify
              ? "แจ้งเตือนบนเครื่องนี้เปิดอยู่ — แม้สลับแท็บก็ยังเตือนได้"
              : "เปิดแจ้งเตือนของเบราว์เซอร์บนเครื่องนี้ ถ้าไม่อยากพลาดคิวหรือนัดรับเงินประกัน"}
          </p>
          <Button
            type="button"
            variant={shop.browserNotify ? "secondary" : "default"}
            onClick={() => {
              void requestBrowserNotify().then((ok) => {
                setShop({ browserNotify: ok });
                if (ok) toast.success("เปิดแจ้งเตือนบนเครื่องนี้แล้ว");
                else toast.message("เบราว์เซอร์ยังไม่อนุญาตการแจ้งเตือน");
              });
            }}
          >
            {shop.browserNotify ? "เปิดอยู่" : "เปิดแจ้งเตือนบนเครื่องนี้"}
          </Button>
        </div>
      </Card>
      <Card className="grid gap-2 p-5">
        <h2 className="font-display font-semibold">ชื่อบนเครื่องนี้</h2>
        <p className="text-sm text-muted">ชื่อที่บันทึกแล้วล็อกกับ IP ของเครื่องนั้น พนักงานเปลี่ยนเองไม่ได้</p>
      </Card>
    </div>
  );
}
