/**
 * PromptPay QR (มาตรฐาน EMVCo / Thai QR Payment) แบบระบุยอด — เงินเข้าบัญชีอู่โดยตรง พนักงานยืนยันรับเงินเอง (ไม่มี gateway)
 * ID: เบอร์มือถือ 10 หลัก (แปลงเป็น 0066xxxxxxxxx) / เลขผู้เสียภาษีหรือบัตรประชาชน 13 หลัก / e-Wallet 15 หลัก
 */
const AID_PROMPTPAY = "A000000677010111";

function tlv(id: string, value: string): string {
  return id + String(value.length).padStart(2, "0") + value;
}

/** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) ตามมาตรฐาน EMVCo */
export function crc16(data: string): string {
  let crc = 0xffff;
  const bytes = new TextEncoder().encode(data);
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export function normalizePromptPayId(id: string): { tag: "01" | "02" | "03"; value: string } | null {
  const v = (id || "").replace(/[^0-9]/g, "");
  if (v.length === 10 && v.startsWith("0")) return { tag: "01", value: `0066${v.slice(1)}` };
  if (v.length === 13) return { tag: "02", value: v };
  if (v.length === 15) return { tag: "03", value: v };
  return null;
}

export function promptPayPayload(id: string, amount?: number): string {
  const target = normalizePromptPayId(id);
  if (!target) throw new Error("พร้อมเพย์ต้องเป็นเบอร์มือถือ 10 หลัก เลข 13 หลัก หรือ e-Wallet 15 หลัก");
  const hasAmount = typeof amount === "number" && amount > 0;
  const parts = [
    tlv("00", "01"),
    tlv("01", hasAmount ? "12" : "11"),
    tlv("29", tlv("00", AID_PROMPTPAY) + tlv(target.tag, target.value)),
    tlv("53", "764"),
    ...(hasAmount ? [tlv("54", amount.toFixed(2))] : []),
    tlv("58", "TH"),
  ];
  const body = parts.join("") + "6304";
  return body + crc16(body);
}
