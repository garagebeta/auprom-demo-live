/**
 * บัญชี — server functions (ทุกตัว: ต้องล็อกอิน + อู่ที่เลือก ; สิทธิ์บทบาทตรวจในฐานข้อมูล _acct_guard ทุกครั้ง)
 * อ่าน: owner/manager/creator/accountant/advisor/viewer ; ออกเอกสาร/รับเงิน/เซ็น: owner/manager/creator/accountant/advisor ; ตั้งค่าภาษี: owner
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import type { AcctOp } from "@/lib/acct/acct-db.server";
import type { AcctDoc, AcctDocDetail, AcctPayment, AcctSettings, Party, Purchase, Receivable, Signature, Voucher, VoucherDetail, VoucherSignature } from "@/lib/acct/types";

type AuthContext = { userId: string; bearerToken?: string };

async function run<T>(context: unknown, op: AcctOp, ...args: unknown[]): Promise<T> {
  const c = context as AuthContext;
  const { ownerFromAuth } = await import("@/lib/garage-cloud.server");
  const owner = await ownerFromAuth({ userId: c.userId, bearerToken: c.bearerToken });
  const { acctRpc } = await import("@/lib/acct/acct-db.server");
  return acctRpc<T>(owner, op, ...args);
}

const uuid = z.string().uuid();
const reason = z.string().trim().min(1, "ใส่เหตุผล").max(500);
const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
/** ข้อมูลที่ส่งเข้าฐานข้อมูลเป็น jsonb (ฐานข้อมูลตรวจรายละเอียดเอง) — จำกัดขนาด */
const obj = (max: number) =>
  z.record(z.string(), z.unknown()).refine((v) => JSON.stringify(v).length <= max, "ข้อมูลใหญ่เกิน");

export const acctSettingsFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => run<AcctSettings>(context, "settings"));

export const acctSaveSettingsFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) => obj(20_000).parse(d))
  .handler(async ({ context, data }) => run<AcctSettings>(context, "setSettings", data));

export const acctPartiesFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => run<Party[]>(context, "parties"));

export const acctSavePartyFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) => obj(20_000).parse(d))
  .handler(async ({ context, data }) => run<Party>(context, "saveParty", data));

export const acctIssueFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) =>
    obj(200_000)
      .and(z.object({ lines: z.array(z.unknown()).max(300) }).partial())
      .parse(d),
  )
  .handler(async ({ context, data }) => run<AcctDoc>(context, "issue", data));

export const acctCancelFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) => z.object({ docId: uuid, reason }).parse(d))
  .handler(async ({ context, data }) => run<AcctDoc>(context, "cancel", data.docId, data.reason));

/** ใบกำกับภาษีเต็มรูป: ยกเลิก (เก็บใบเดิม + เหตุผล) แล้วออกใบใหม่ในธุรกรรมเดียว ; doc ไม่ใส่ = เนื้อหาเดิม */
export const acctVoidReissueFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) => z.object({ docId: uuid, reason, doc: obj(200_000).optional() }).parse(d))
  .handler(async ({ context, data }) => run<AcctDoc>(context, "voidReissue", data));

export const acctDocumentsFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) =>
    z.object({ period: period.optional(), jobRef: z.string().max(200).optional(), docType: z.string().max(40).optional(), limit: z.number().int().min(1).max(5000).optional() }).parse(d ?? {}),
  )
  .handler(async ({ context, data }) => run<AcctDoc[]>(context, "documents", data));

export const acctDocumentFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) => z.object({ docId: uuid }).parse(d))
  .handler(async ({ context, data }) => run<AcctDocDetail>(context, "document", data.docId));

export const acctRecordPaymentFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) => obj(10_000).parse(d))
  .handler(async ({ context, data }) => run<AcctPayment>(context, "recordPayment", data));

export const acctVoidPaymentFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) => z.object({ paymentId: uuid, reason }).parse(d))
  .handler(async ({ context, data }) => run<AcctPayment>(context, "voidPayment", data.paymentId, data.reason));

export const acctApplyDepositFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) => z.object({ paymentId: uuid, docId: uuid }).parse(d))
  .handler(async ({ context, data }) => run<AcctPayment>(context, "applyDeposit", data.paymentId, data.docId));

export const acctPaymentsFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) => z.object({ period: period.optional(), jobRef: z.string().max(200).optional(), unappliedDeposits: z.boolean().optional() }).parse(d ?? {}))
  .handler(async ({ context, data }) => run<AcctPayment[]>(context, "payments", data));

export const acctReceivablesFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) => z.object({ asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(d ?? {}))
  .handler(async ({ context, data }) => run<Receivable[]>(context, "receivables", data.asOf));

export const acctAddPurchaseFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) => obj(10_000).parse(d))
  .handler(async ({ context, data }) => run<Purchase>(context, "addPurchase", data));

export const acctVoidPurchaseFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) => z.object({ purchaseId: uuid, reason }).parse(d))
  .handler(async ({ context, data }) => run<Purchase>(context, "voidPurchase", data.purchaseId, data.reason));

export const acctPurchasesFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) => z.object({ period: period.optional() }).parse(d ?? {}))
  .handler(async ({ context, data }) => run<Purchase[]>(context, "purchases", data.period));

export const acctSignFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) =>
    z
      .object({
        targetKind: z.enum(["document", "job_intake", "job_handover"]),
        targetId: z.string().min(1).max(200),
        signerRole: z.enum(["customer", "staff"]),
        signerName: z.string().trim().min(1).max(200),
        imageData: z.string().max(400_000).refine((v) => v === "" || v.startsWith("data:image/png;base64,"), "รูปลายเซ็นไม่ถูกต้อง"),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => run<Signature>(context, "sign", data));

export const acctSignaturesFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) => z.object({ targetKind: z.enum(["document", "job_intake", "job_handover"]), targetId: z.string().min(1).max(200) }).parse(d))
  .handler(async ({ context, data }) => run<Signature[]>(context, "signatures", data.targetKind, data.targetId));

// ── ใบสำคัญจ่าย ──
export const acctIssueVoucherFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) => obj(100_000).parse(d))
  .handler(async ({ context, data }) => run<Voucher>(context, "issueVoucher", data));

export const acctVoidVoucherFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) => z.object({ voucherId: uuid, reason }).parse(d))
  .handler(async ({ context, data }) => run<Voucher>(context, "voidVoucher", data.voucherId, data.reason));

export const acctVouchersFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) => z.object({ period: period.optional() }).parse(d ?? {}))
  .handler(async ({ context, data }) => run<Voucher[]>(context, "vouchers", data.period));

export const acctVoucherFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) => z.object({ voucherId: uuid }).parse(d))
  .handler(async ({ context, data }) => run<VoucherDetail>(context, "voucher", data.voucherId));

export const acctSignVoucherFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((d: unknown) =>
    z
      .object({
        voucherId: uuid,
        signerRole: z.enum(["payer", "payee", "approver"]),
        signerName: z.string().trim().min(1).max(200),
        imageData: z.string().max(400_000).refine((v) => v === "" || v.startsWith("data:image/png;base64,"), "รูปลายเซ็นไม่ถูกต้อง"),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => run<VoucherSignature>(context, "signVoucher", data));
