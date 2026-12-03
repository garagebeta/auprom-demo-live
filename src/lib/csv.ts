import { CLAIM_PAYMENT_LABEL, jobTypeLabel, QC_STATUS_LABEL, STATUS_LABEL, TYPE_LABEL } from "./constants";
import {
  claimCharge,
  claimCost,
  claimOutstanding,
  claimProfit,
  flattenClaims,
  jobClaims,
} from "./claims";
import { formatDate, jobActualRevenue, jobCharge, jobCost, jobOutstanding, jobPaid, jobProfit } from "./format";
import { cashPlanCount } from "./installments";
import type { Customer, Job } from "./types";

function cell(value: string | number): string {
  const s = String(value ?? "");
  if (/[",\n]/.test(s)) return `"${s.replaceAll('"', '""')}"`;
  return s;
}

function row(values: Array<string | number>): string {
  return values.map(cell).join(",");
}

function csv(headers: string[], lines: Array<Array<string | number>>): string {
  const body = [row(headers), ...lines.map((l) => row(l))].join("\n");
  return `\uFEFF${body}`;
}

export function jobsToCsv(jobs: Job[], customers: Customer[]): string {
  const byId = new Map(customers.map((c) => [c.id, c]));
  const headers = [
    "เลขงาน",
    "วันที่รับ",
    "วันนัดคิว",
    "วันที่นัดส่ง",
    "วันที่ส่ง",
    "สถานะ",
    "ประเภทงาน",
    "บริษัทประกัน",
    "เลขเคลม",
    "จำนวนใบเคลม",
    "ทะเบียน",
    "ยี่ห้อ",
    "รุ่น",
    "ปี",
    "สี",
    "เลขไมล์",
    "ชื่อลูกค้า",
    "เบอร์โทร",
    "LINE",
    "ที่ปรึกษา",
    "ช่าง",
    "สถานะ QC",
    "ผู้ตรวจ QC",
    "ต้นทุนอะไหล่",
    "ต้นทุนค่าแรง",
    "ต้นทุนอื่น",
    "ต้นทุนรวม",
    "ราคาเสนอ",
    "ส่วนลด",
    "ยอดเรียกเก็บ",
    "จ่ายจริง/อนุมัติ",
    "คงเหลือ",
    "จำนวนงวด",
    "กำไร",
    "ความเสียหาย",
    "หมายเหตุ",
  ];
  const lines = jobs.map((j) => {
    const c = byId.get(j.customerId);
    const damage = j.damages
      .map((d) => `${d.area}: ${d.description}`)
      .join(" | ");
    return [
      j.jobNumber,
      j.status === "queued" ? "" : formatDate(j.receivedAt),
      formatDate(j.appointmentAt),
      formatDate(j.promisedAt),
      formatDate(j.deliveredAt),
      STATUS_LABEL[j.status],
      jobTypeLabel(j),
      j.insuranceCompany,
      j.claimNumber,
      j.jobType === "insurance" ? jobClaims(j).length : 0,
      j.plate,
      j.brand,
      j.model,
      j.year,
      j.color,
      j.mileage,
      c?.name ?? "",
      c?.phone ?? "",
      c?.lineId ?? "",
      j.advisor,
      j.mechanic,
      QC_STATUS_LABEL[j.qcStatus ?? "pending"],
      j.qcBy ?? "",
      j.costParts,
      j.costLabor,
      j.costOther,
      jobCost(j),
      j.quotedPrice,
      j.discount,
      jobCharge(j),
      jobActualRevenue(j),
      jobOutstanding(j),
      j.jobType === "cash" ? cashPlanCount(j) : "",
      jobProfit(j),
      damage,
      j.notes,
    ];
  });
  return csv(headers, lines);
}

export function claimsToCsv(jobs: Job[], customers: Customer[]): string {
  const byId = new Map(customers.map((c) => [c.id, c]));
  const headers = [
    "เลขงาน",
    "ทะเบียน",
    "ลูกค้า",
    "ชื่อใบเคลม",
    "เลขเคลม",
    "บริษัทประกัน",
    "สถานะเงิน",
    "วันนัดรับเงิน",
    "ต้นทุนอะไหล่",
    "ต้นทุนค่าแรง",
    "ต้นทุนอื่น",
    "หมายเหตุต้นทุนอื่น",
    "ต้นทุนรวม",
    "ราคาเสนอ",
    "ส่วนลด",
    "ยอดเรียกเก็บ",
    "รับแล้ว",
    "กำไร",
    "ค้างรับ",
    "หมายเหตุใบเคลม",
  ];
  const lines = flattenClaims(jobs).map(({ job, claim }) => {
    const c = byId.get(job.customerId);
    return [
      job.jobNumber,
      job.plate,
      c?.name ?? "",
      claim.title,
      claim.claimNumber,
      claim.insuranceCompany,
      CLAIM_PAYMENT_LABEL[claim.paymentStatus],
      claim.paymentDueAt,
      claim.costParts,
      claim.costLabor,
      claim.costOther,
      claim.costOtherNote || "",
      claimCost(claim),
      claim.quotedPrice,
      claim.discount,
      claimCharge(claim),
      claim.paidAmount,
      claimProfit(claim),
      claimOutstanding(claim),
      claim.notes,
    ];
  });
  return csv(headers, lines);
}

export function customersToCsv(customers: Customer[]): string {
  const headers = [
    "ชื่อ",
    "เบอร์โทร",
    "LINE",
    "อีเมล",
    "ที่อยู่",
    "หมายเหตุ",
    "วันที่เพิ่ม",
  ];
  const lines = customers.map((c) => [
    c.name,
    c.phone,
    c.lineId,
    c.email,
    c.address,
    c.notes,
    c.createdAt.slice(0, 10),
  ]);
  return csv(headers, lines);
}

export function downloadCsv(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
