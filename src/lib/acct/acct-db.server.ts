/**
 * บัญชี — เรียกฟังก์ชัน app_acct_* ในฐานข้อมูล (server-only, เฉพาะโหมดหลายอู่)
 * สิทธิ์ตรวจซ้ำในฐานข้อมูลทุกครั้ง (_acct_guard: สมาชิกอู่ที่เลือก + บทบาท) และ RLS ของตาราง acct_* เปิดอ่านได้เฉพาะบทบาทที่เห็นเงิน
 */
import type { ShopOwner } from "@/lib/garage-cloud.server";

/** ฟังก์ชันที่อนุญาต และชนิดพารามิเตอร์ (ชื่อฟังก์ชันจากรายการนี้เท่านั้น — ไม่รับชื่อจากผู้ใช้) */
const RPC = {
  settings: { fn: "app_acct_settings", args: [] },
  setSettings: { fn: "app_acct_set_settings", args: ["jsonb"] },
  parties: { fn: "app_acct_parties", args: [] },
  saveParty: { fn: "app_acct_save_party", args: ["jsonb"] },
  issue: { fn: "app_acct_issue", args: ["jsonb"] },
  cancel: { fn: "app_acct_cancel", args: ["uuid", "text"] },
  documents: { fn: "app_acct_documents", args: ["jsonb"] },
  document: { fn: "app_acct_document", args: ["uuid"] },
  recordPayment: { fn: "app_acct_record_payment", args: ["jsonb"] },
  voidPayment: { fn: "app_acct_void_payment", args: ["uuid", "text"] },
  applyDeposit: { fn: "app_acct_apply_deposit", args: ["uuid", "uuid"] },
  payments: { fn: "app_acct_payments", args: ["jsonb"] },
  receivables: { fn: "app_acct_receivables", args: ["date"] },
  addPurchase: { fn: "app_acct_add_purchase", args: ["jsonb"] },
  voidPurchase: { fn: "app_acct_void_purchase", args: ["uuid", "text"] },
  purchases: { fn: "app_acct_purchases", args: ["text"] },
  sign: { fn: "app_acct_sign", args: ["jsonb"] },
  signatures: { fn: "app_acct_signatures", args: ["text", "text"] },
  voidReissue: { fn: "app_acct_void_reissue", args: ["jsonb"] },
  issueVoucher: { fn: "app_acct_issue_voucher", args: ["jsonb"] },
  voidVoucher: { fn: "app_acct_void_voucher", args: ["uuid", "text"] },
  vouchers: { fn: "app_acct_vouchers", args: ["text"] },
  voucher: { fn: "app_acct_voucher", args: ["uuid"] },
  signVoucher: { fn: "app_acct_sign_voucher", args: ["jsonb"] },
} as const;
export type AcctOp = keyof typeof RPC;

export async function acctRpc<T = unknown>(owner: ShopOwner, op: AcctOp, ...params: unknown[]): Promise<T> {
  const { mtEnabled, asUser } = await import("@/lib/mt/mt-db.server");
  if (!mtEnabled() || !owner.garageId) throw new Error("ระบบบัญชีใช้ได้เฉพาะโหมดหลายอู่ (เลือกอู่ก่อน)");
  const spec = RPC[op];
  if (params.length !== spec.args.length) throw new Error("พารามิเตอร์ไม่ครบ");
  const values = params.map((v, i) => (spec.args[i] === "jsonb" ? JSON.stringify(v ?? {}) : v === undefined || v === "" ? null : v));
  const placeholders = spec.args.map((t, i) => `$${i + 1}::${t}`).join(", ");
  return asUser({ userId: owner.userId, email: owner.email }, owner.garageId, async (query, s) => {
    const rows = await query<{ r: T }>(`select ${s}.${spec.fn}(${placeholders}) as r`, values);
    return rows[0]?.r as T;
  });
}
