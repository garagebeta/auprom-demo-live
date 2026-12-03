import type { DamageSeverity } from "./types";

/** ERP 1.04: class สีของระดับความเสียหาย (เขียว/เหลือง/ส้ม/แดง) — ดู .sev-* ใน styles.css */
export const SEV_CLASS: Record<DamageSeverity, string> = { A: "sev sev-A", B: "sev sev-B", C: "sev sev-C", D: "sev sev-D" };
