import type {
  ClaimPaymentStatus,
  DamageSeverity,
  DocKind,
  JobStatus,
  JobType,
  LaborDept,
  QcItemResult,
  QcStatus,
} from "./types";
import { DEFAULT_BRANDS, JOB_STATUSES } from "./types";

export { JOB_STATUSES, DEFAULT_BRANDS as CAR_BRANDS };

export const STATUS_LABEL: Record<JobStatus, string> = {
  queued: "รอเข้าจอด",
  received: "รับรถแล้ว",
  inspecting: "ตรวจสภาพ",
  waiting_parts: "รออะไหล่",
  repairing: "กำลังซ่อม",
  qc: "ตรวจคุณภาพ",
  ready: "พร้อมส่ง",
  delivered: "ส่งแล้ว",
  recovered: "คืนทุน",
  cancelled: "ยกเลิก",
};

export const STATUS_HINT: Record<JobStatus, string> = {
  queued: "นัดคิวแล้ว รถยังไม่เข้าอู่",
  received: "รถเข้าอู่แล้ว รอเปิดงาน",
  inspecting: "กำลังตรวจจุดเสียหาย",
  waiting_parts: "รออะไหล่ถึงอู่",
  repairing: "ช่างกำลังลงมือซ่อม",
  qc: "ตรวจงานก่อนส่ง",
  ready: "ซ่อมเสร็จ พร้อมนัดลูกค้า",
  delivered: "ส่งรถคืนลูกค้าแล้ว",
  recovered: "คืนทุนแล้ว ไม่นำไปคิดกำไรขาดทุน",
  cancelled: "งานถูกยกเลิก",
};

export const TYPE_LABEL: Record<JobType, string> = {
  cash: "เงินสด",
  insurance: "ประกัน",
};

export const IN_NETWORK_INSURERS = ["ทิพยประกันภัย", "เทเวศ", "อินชัวร์", "มิตรแท้"] as const;

export function isInNetworkInsurer(name: string): boolean {
  return (IN_NETWORK_INSURERS as readonly string[]).includes(name.trim());
}

export function jobTypeLabel(job: { jobType: JobType; insuranceCompany?: string }): string {
  if (job.jobType === "cash") return "เงินสด";
  const co = (job.insuranceCompany || "").trim();
  if (!co) return "ประกัน";
  return isInNetworkInsurer(co) ? `ในเครือ · ${co}` : `นอกเครือ · ${co}`;
}

export const SEVERITY_LABEL: Record<DamageSeverity, string> = {
  A: "A",
  B: "B",
  C: "C",
  D: "D",
};

export const SEVERITY_HINT: Record<DamageSeverity, string> = {
  A: "เล็ก",
  B: "กลาง",
  C: "หนัก",
  D: "เปลี่ยน",
};

export const CLAIM_PAYMENT_LABEL: Record<ClaimPaymentStatus, string> = {
  priced: "คุมราคา",
  claimed: "ตั้งเบิก",
  paid: "ประกันจ่ายแล้ว",
};

export const CLAIM_PAYMENT_HINT: Record<ClaimPaymentStatus, string> = {
  priced: "ยังคุมราคาอยู่ ยังไม่ตั้งเบิก",
  claimed: "ตั้งเบิกกับประกันแล้ว รอรับเงิน",
  paid: "ประกันจ่ายเงินเข้าอู่แล้ว",
};

export const QC_STATUS_LABEL: Record<QcStatus, string> = {
  pending: "รอตรวจ QC",
  checking: "กำลังตรวจ QC",
  passed: "QC ผ่าน",
  rework: "QC ไม่ผ่าน แก้ใหม่",
};

export const QC_STATUS_HINT: Record<QcStatus, string> = {
  pending: "ยังไม่ได้เริ่มตรวจงานซ่อม",
  checking: "กำลังไล่จุดตรวจก่อนส่งรถ",
  passed: "ผ่านทุกจุด พร้อมนัดส่ง",
  rework: "มีจุดที่ต้องแก้ ส่งกลับช่าง",
};

export const QC_RESULT_LABEL: Record<QcItemResult, string> = {
  pending: "ยังไม่ตรวจ",
  ok: "ผ่าน",
  fail: "ไม่ผ่าน",
};

export const PRE_QC_DEFAULTS = [
  "สภาพรถตรงตามที่แจ้ง",
  "ของมีค่าในรถ",
  "รอยเดิมที่ไม่รับซ่อม",
  "อื่นๆ",
] as const;

export const LABOR_DEPT_LABEL: Record<LaborDept, string> = {
  knock: "ช่างเคาะ",
  putty: "ช่างโป๊ว",
  paint: "ช่างสี",
  polish: "ช่างขัด",
  contract: "ช่างรับเหมา",
};

export const QC_CHECKLIST = [
  "งานสีเรียบ ไม่มีฝุ่น / ส้มผิว",
  "รอยต่อแผงและช่องไฟเท่ากัน",
  "ไฟ กระจก มือจับ ทำงานครบ",
  "ไม่มีรอยขีดข่วนหรือจุดที่หลงเหลือ",
  "ทำความสะอาดภายใน-ภายนอก",
  "ทดลองขับ / ฟังเสียงผิดปกติ",
  "อื่นๆ",
] as const;

export const DOC_KIND_LABEL: Record<DocKind, string> = {
  registration: "สำเนาเล่มทะเบียน",
  insurance_policy: "กรมธรรม์",
  price_sheet: "ใบคุมราคา",
  requisition: "ตั้งเบิก",
  parts_list: "รายการอะไหล่",
  damage_quote: "ความเสียหายและราคา",
  other: "เอกสารอื่น",
};

export const DOC_KIND_HINT: Record<DocKind, string> = {
  registration: "สำเนาเล่มทะเบียนรถ หรือหน้าข้อมูลรถ",
  insurance_policy: "กรมธรรม์หรือเอกสารประกันของคันนี้",
  price_sheet: "ใบคุมราคางานซ่อม",
  requisition: "ใบตั้งเบิกอะไหล่ / วัสดุ",
  parts_list: "รายการอะไหล่ที่ใช้จริง",
  damage_quote: "ใบประเมินความเสียหายและราคา",
  other: "เอกสารอื่นของใบงานนี้ ที่ไม่เข้าประเภทด้านบน",
};

export const CLAIM_TITLES = ["เคลมรถประกัน", "เคลมรถคู่กรณี"] as const;

export const ACTIVE_STATUSES: JobStatus[] = [
  "queued",
  "received",
  "inspecting",
  "waiting_parts",
  "repairing",
  "qc",
  "ready",
];

export const BOARD_COLUMNS: JobStatus[] = [
  "queued",
  "received",
  "inspecting",
  "waiting_parts",
  "repairing",
  "qc",
  "ready",
];

export const TIME_SLOTS = [
  "08:00",
  "09:00",
  "10:00",
  "11:00",
  "13:00",
  "14:00",
  "15:00",
  "16:00",
];

export const INSURERS = [
  "วิริยะประกันภัย",
  "กรุงเทพประกันภัย",
  "เมืองไทยประกันภัย",
  "สินมั่นคงประกันภัย",
  "ไทยวิวัฒน์ประกันภัย",
  "อาคเนย์ประกันภัย",
  "ธนชาตประกันภัย",
  "แอลเอ็มจีประกันภัย",
  "ชับบ์สามัคคีประกันภัย",
];

export function insurerOptions(list: string[] | undefined, extra = ""): string[] {
  const base = list && list.length ? [...list] : [...INSURERS];
  const cur = extra.trim();
  if (cur && !base.includes(cur)) base.unshift(cur);
  if (!base.includes("อื่นๆ")) base.push("อื่นๆ");
  return base;
}

export const DAMAGE_AREAS = [
  "กันชนหน้า",
  "กันชนหลัง",
  "ฝากระโปรงหน้า",
  "ฝากระโปรงท้าย",
  "ประตูหน้าซ้าย",
  "ประตูหน้าขวา",
  "ประตูหลังซ้าย",
  "ประตูหลังขวา",
  "บังโคลนหน้าซ้าย",
  "บังโคลนหน้าขวา",
  "หลังคา",
  "ไฟหน้าซ้าย",
  "ไฟหน้าขวา",
  "ไฟท้าย",
  "กระจกบังลม",
  "กระจกข้าง",
  "ล้อ / แม็ก",
  "ช่วงล่าง",
  "อื่นๆ",
];

export const ADVISORS = ["เอก ช่างใหญ่", "นิด ที่ปรึกษา", "โอ๋ ต้อนรับ"];
export const MECHANICS = ["ช่างโจ", "ช่างแบงค์", "ช่างมิก", "ช่างต้อม"];
export const QC_INSPECTORS = ["เอก ช่างใหญ่", "นิด ที่ปรึกษา"];
