/** เอกสารขาย-ภาษี-รับชำระ (เฉพาะโหมดหลายอู่ ; ช่าง/ผู้รับเหมา/ผู้ตรวจ QC เข้าไม่ได้ — ฐานข้อมูลตรวจสิทธิ์ซ้ำทุกคำขอ) */
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { DocsTab } from "@/components/acct/docs-tab";
import { IssueForm } from "@/components/acct/issue-form";
import { PaymentsTab } from "@/components/acct/payments-tab";
import { PurchasesTab } from "@/components/acct/purchases-tab";
import { ReportsTab } from "@/components/acct/reports-tab";
import { PartiesTab } from "@/components/acct/parties-tab";
import { SettingsTab } from "@/components/acct/settings-tab";
import { VouchersTab } from "@/components/acct/vouchers-tab";
import { acctPartiesFn, acctSettingsFn } from "@/lib/acct/acct.functions";
import { errText } from "@/lib/acct/client";
import type { AcctCtx } from "@/components/acct/ctx";
import type { AcctSettings, DocType, Party } from "@/lib/acct/types";
import { useGarage } from "@/lib/store";
import { cn } from "@/lib/utils";

const TABS = [
  { id: "docs", label: "เอกสาร" },
  { id: "issue", label: "ออกเอกสาร" },
  { id: "pay", label: "รับชำระ / ลูกหนี้" },
  { id: "purchase", label: "ภาษีซื้อ" },
  { id: "voucher", label: "ใบสำคัญจ่าย" },
  { id: "report", label: "รายงาน / ส่งออก" },
  { id: "party", label: "ลูกค้า / ประกัน" },
  { id: "settings", label: "ตั้งค่าภาษี" },
] as const;
type Tab = (typeof TABS)[number]["id"];

type Search = { tab?: Tab; job?: string; type?: DocType; ref?: string; deposit?: string; replace?: string; purchase?: string };
export const Route = createFileRoute("/billing")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    ...(typeof s.tab === "string" && TABS.some((t) => t.id === s.tab) ? { tab: s.tab as Tab } : {}),
    ...(typeof s.job === "string" && s.job ? { job: s.job } : {}),
    ...(typeof s.type === "string" && s.type ? { type: s.type as DocType } : {}),
    ...(typeof s.ref === "string" && s.ref ? { ref: s.ref } : {}),
    ...(typeof s.deposit === "string" && s.deposit ? { deposit: s.deposit } : {}),
    ...(typeof s.replace === "string" && s.replace ? { replace: s.replace } : {}),
    ...(typeof s.purchase === "string" && s.purchase ? { purchase: s.purchase } : {}),
  }),
  component: BillingPage,
});

function BillingPage() {
  const access = useGarage((s) => s.access);
  if (!access.acctRead) {
    return (
      <Card className="grid gap-2 p-6" data-testid="acct-blocked">
        <h1 className="font-display text-2xl font-semibold">ไม่มีสิทธิ์ใช้เอกสารขาย-ภาษี</h1>
        <p className="text-sm text-muted">ใช้ได้เฉพาะอู่ในระบบหลายอู่ และบทบาทที่เห็นข้อมูลเงิน (ช่าง ผู้รับเหมา และผู้ตรวจ QC เข้าไม่ได้)</p>
      </Card>
    );
  }
  return <BillingBody />;
}

function BillingBody() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/billing" });
  const tab: Tab = search.tab ?? (search.job || search.ref || search.replace ? "issue" : "docs");
  const [settings, setSettings] = useState<AcctSettings | null>(null);
  const [parties, setParties] = useState<Party[]>([]);
  const [error, setError] = useState("");
  const reload = useCallback(() => {
    acctSettingsFn().then(setSettings).catch((e) => setError(errText(e)));
    acctPartiesFn().then(setParties).catch(() => undefined);
  }, []);
  useEffect(reload, [reload]);
  const go = (t: Tab, extra: Omit<Search, "tab"> = {}) => void navigate({ search: { tab: t, ...extra } });

  if (error) return <Card className="p-6 text-danger">{error}</Card>;
  if (!settings) return <Card className="p-6 text-muted">กำลังโหลด…</Card>;
  const ctx: AcctCtx = { settings, parties, reload };

  return (
    <div className="grid gap-4" data-testid="billing-page">
      <div className="flex flex-wrap items-end gap-3">
        <h1 className="font-display text-2xl font-semibold">เอกสารขาย-ภาษี</h1>
        <span className="text-sm text-muted">
          {settings.vatRegistered ? `จด VAT ${settings.vatRate}% · ${settings.pricesIncludeVat ? "ราคารวม VAT" : "ราคาไม่รวม VAT"}` : "ไม่ได้จด VAT (ออกใบกำกับภาษีไม่ได้)"}
        </span>
      </div>
      {!settings.configured ? (
        <Card className="p-4 text-sm" data-testid="acct-setup-note">
          ยังไม่ได้ตั้งค่าภาษีของอู่ — {settings.canEdit ? "ไปที่แท็บ \"ตั้งค่าภาษี\" ก่อนออกเอกสาร" : "ให้เจ้าของอู่ตั้งค่าก่อน"}
        </Card>
      ) : null}
      <div className="no-print flex flex-wrap gap-1 rounded-xl bg-surface-2 p-1" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            data-testid={`tab-${t.id}`}
            onClick={() => go(t.id)}
            className={cn("h-9 rounded-lg px-3 text-sm", tab === t.id ? "bg-surface font-semibold shadow-border" : "text-muted hover:text-foreground")}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === "docs" ? <DocsTab ctx={ctx} onNew={(type, ref) => go("issue", { type, ref })} onReplace={(docId) => go("issue", { type: "tax_invoice", replace: docId })} /> : null}
      {tab === "issue" ? <IssueForm key={`${search.job ?? ""}|${search.type ?? ""}|${search.ref ?? ""}|${search.deposit ?? ""}|${search.replace ?? ""}`} ctx={ctx} jobId={search.job} initialType={search.type} refDocId={search.ref} depositId={search.deposit} replaceDocId={search.replace} /> : null}
      {tab === "pay" ? <PaymentsTab ctx={ctx} /> : null}
      {tab === "purchase" ? <PurchasesTab ctx={ctx} onVoucher={(purchaseId) => go("voucher", { purchase: purchaseId })} /> : null}
      {tab === "voucher" ? <VouchersTab key={search.purchase ?? ""} ctx={ctx} fromPurchase={search.purchase} /> : null}
      {tab === "report" ? <ReportsTab ctx={ctx} /> : null}
      {tab === "party" ? <PartiesTab ctx={ctx} /> : null}
      {tab === "settings" ? <SettingsTab ctx={ctx} /> : null}
    </div>
  );
}
