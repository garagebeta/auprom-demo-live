/**
 * ERP 1.04: แปลงแผ่นเอกสาร A4 (.print-sheet) ที่แสดงอยู่บนหน้าจอ เป็นไฟล์ PDF ในเครื่องผู้ใช้
 * - ให้เบราว์เซอร์วาดเอง (SVG foreignObject ผ่าน html-to-image) → ภาษาไทย/สระ/วรรณยุกต์ถูกต้องเหมือนบนจอ
 * - ฝังฟอนต์ Sarabun/Prompt ที่หน้าเว็บใช้อยู่ (โหลดจาก Google Fonts ไม่กิน Egress ของแอป)
 * - ห่อรูป JPEG หน้าละรูปเป็น PDF A4 ด้วยตัวเขียน PDF เล็ก ๆ ในไฟล์นี้ (ไม่ต้องใช้ jsPDF)
 * ไม่มีการส่งไฟล์ขึ้นเซิร์ฟเวอร์
 */

const A4_W_PT = 595.28;
const A4_H_PT = 841.89;
/** ความกว้างรูปต่อหน้า (px) ≈ 150 dpi: ตัวหนังสือ 9 pt ยังคม ไฟล์ ~150–300 KB ต่อหน้า */
const TARGET_PX = 1240;
const JPEG_QUALITY = 0.86;

export type PdfPage = { jpeg: Uint8Array; width: number; height: number };

let fontCssCache: Promise<string> | null = null;

function isWebKitOnly(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /AppleWebKit/.test(ua) && !/Chrome|Chromium|Android|CriOS|EdgiOS|FxiOS/.test(ua);
}

async function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
  if (!blob) throw new Error("แปลงภาพเอกสารไม่สำเร็จ");
  return new Uint8Array(await blob.arrayBuffer());
}

/** ส่วนที่เหลือของแผ่นเป็นสีขาวล้วน (ไม่ต้องขึ้นหน้าใหม่) */
function isBlank(c: HTMLCanvasElement, y: number, h: number): boolean {
  const g = c.getContext("2d");
  if (!g || h <= 0) return true;
  const d = g.getImageData(0, y, c.width, h).data;
  for (let i = 0; i < d.length; i += 4 * 7) if (d[i] < 235 || d[i + 1] < 235 || d[i + 2] < 235) return false;
  return true;
}

/** วาดแผ่นเอกสารหนึ่งแผ่นเป็นรูป A4 (แผ่นที่ยาวเกิน 1 หน้า ตัดเป็นหลายหน้า) */
async function sheetToPages(sheet: HTMLElement, fontEmbedCSS: string): Promise<PdfPage[]> {
  const { toCanvas } = await import("html-to-image");
  const width = sheet.offsetWidth;
  const height = Math.max(sheet.scrollHeight, Math.round((width * 297) / 210));
  const pixelRatio = TARGET_PX / width;
  const opts = { pixelRatio, width, height, backgroundColor: "#ffffff", fontEmbedCSS, cacheBust: false, style: { boxShadow: "none", margin: "0" } };
  // Safari วาด foreignObject รอบแรกบางครั้งยังไม่มีฟอนต์/รูป: วาดซ้ำหนึ่งครั้ง
  if (isWebKitOnly()) await toCanvas(sheet, opts);
  const full = await toCanvas(sheet, opts);
  const pageH = Math.round((full.width * 297) / 210);
  const pages: PdfPage[] = [];
  // เกิน A4 เล็กน้อย (ปัดเศษ/ขอบ) = หน้าเดียว ย่อให้พอดี ไม่ให้มีหน้าว่างต่อท้าย
  if (full.height <= pageH * 1.04) {
    const one = document.createElement("canvas");
    one.width = full.width;
    one.height = pageH;
    const g = one.getContext("2d");
    if (!g) throw new Error("เครื่องนี้สร้างรูปเอกสารไม่ได้");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, one.width, one.height);
    const k = Math.min(1, pageH / full.height);
    g.drawImage(full, 0, 0, full.width, full.height, (full.width - full.width * k) / 2, 0, full.width * k, full.height * k);
    return [{ jpeg: await canvasToJpeg(one), width: one.width, height: one.height }];
  }
  for (let y = 0; y < full.height - 4; y += pageH) {
    if (y > 0 && isBlank(full, y, Math.min(pageH, full.height - y))) break;
    const part = document.createElement("canvas");
    part.width = full.width;
    part.height = pageH;
    const g = part.getContext("2d");
    if (!g) throw new Error("เครื่องนี้สร้างรูปเอกสารไม่ได้");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, part.width, part.height);
    g.drawImage(full, 0, y, full.width, Math.min(pageH, full.height - y), 0, 0, full.width, Math.min(pageH, full.height - y));
    pages.push({ jpeg: await canvasToJpeg(part), width: part.width, height: part.height });
  }
  return pages;
}

/** แผ่นเอกสารทั้งหมดใน container → PDF Blob */
export async function sheetsToPdf(sheets: HTMLElement[], title: string): Promise<Blob> {
  if (!sheets.length) throw new Error("ไม่พบหน้าเอกสาร");
  if (typeof document !== "undefined" && document.fonts?.ready) await document.fonts.ready;
  const { getFontEmbedCSS } = await import("html-to-image");
  fontCssCache ??= getFontEmbedCSS(sheets[0], { preferredFontFormat: "woff2" }).catch(() => "");
  const fontEmbedCSS = await fontCssCache;
  // สถิติฟอนต์ที่ฝังในภาพ (ไว้ตรวจว่า Sarabun/Prompt ถูกฝังจริง)
  (window as Window & { __pdfFontInfo?: { faces: number; bytes: number } }).__pdfFontInfo = { faces: (fontEmbedCSS?.match(/@font-face/g) ?? []).length, bytes: fontEmbedCSS?.length ?? 0 };
  const root = sheets[0].closest(".print-docs-root");
  root?.classList.add("pdf-capture");
  try {
    const pages: PdfPage[] = [];
    for (const s of sheets) pages.push(...(await sheetToPages(s, fontEmbedCSS ?? "")));
    return new Blob([buildPdf(pages, title)], { type: "application/pdf" });
  } finally {
    root?.classList.remove("pdf-capture");
  }
}

// ---------- ตัวเขียน PDF ขนาดเล็ก: หน้าละ 1 รูป JPEG เต็มหน้า A4 ----------
function utf16Hex(s: string): string {
  let out = "FEFF";
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp > 0xffff) {
      const v = cp - 0x10000;
      out += (0xd800 + (v >> 10)).toString(16).padStart(4, "0") + (0xdc00 + (v & 0x3ff)).toString(16).padStart(4, "0");
    } else out += cp.toString(16).padStart(4, "0");
  }
  return `<${out.toUpperCase()}>`;
}

export function buildPdf(pages: PdfPage[], title: string): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let size = 0;
  const push = (b: Uint8Array | string) => { const u = typeof b === "string" ? enc.encode(b) : b; chunks.push(u); size += u.length; };
  const obj = (n: number, body: () => void) => { offsets[n] = size; push(`${n} 0 obj\n`); body(); push("\nendobj\n"); };
  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const n = pages.length;
  // 1 catalog, 2 pages, 3 info, แล้วต่อหน้า: page, content, image
  const pageObj = (i: number) => 4 + i * 3;
  obj(1, () => push("<< /Type /Catalog /Pages 2 0 R >>"));
  obj(2, () => push(`<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(" ")}] >>`));
  obj(3, () => push(`<< /Title ${utf16Hex(title)} /Producer (Auprom ERP) /CreationDate (D:${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}Z) >>`));
  pages.forEach((p, i) => {
    const po = pageObj(i);
    const content = `q ${A4_W_PT} 0 0 ${A4_H_PT} 0 0 cm /Im0 Do Q`;
    obj(po, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4_W_PT} ${A4_H_PT}] /Resources << /XObject << /Im0 ${po + 2} 0 R >> >> /Contents ${po + 1} 0 R >>`));
    obj(po + 1, () => { push(`<< /Length ${content.length} >>\nstream\n`); push(content); push("\nendstream"); });
    obj(po + 2, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
      push(p.jpeg);
      push("\nendstream");
    });
  });
  const total = 4 + n * 3;
  const xref = size;
  let table = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) table += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  push(table);
  push(`trailer\n<< /Size ${total} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** ชื่อไฟล์ปลอดภัยสำหรับแชร์ (เก็บภาษาไทยไว้ ตัดอักขระที่ระบบไฟล์ไม่รับ) */
export function pdfFileName(base: string): string {
  return `${base.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim() || "document"}.pdf`;
}

export type PdfShareResult = "share" | "download" | "cancel";

/**
 * ส่งไฟล์ PDF: มือถือที่แชร์ไฟล์ได้ → แผ่นแชร์ของระบบ (LINE ขึ้นในรายการ)
 * ถ้าแชร์ไฟล์ไม่ได้ → ดาวน์โหลดไฟล์แทน
 * โยน NotAllowedError ต่อเมื่อเบราว์เซอร์ต้องการให้กดใหม่ (หมดเวลาการกด) — ให้ผู้เรียกแสดงปุ่ม "ส่งไฟล์" อีกครั้ง
 */
export async function sharePdfFile(blob: Blob, fileName: string, title: string): Promise<PdfShareResult> {
  const file = new File([blob], fileName, { type: "application/pdf" });
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  if (nav && typeof nav.share === "function" && typeof nav.canShare === "function" && nav.canShare({ files: [file] })) {
    try {
      await nav.share({ files: [file], title });
      return "share";
    } catch (e) {
      const name = (e as Error)?.name;
      if (name === "AbortError") return "cancel";
      if (name === "NotAllowedError") throw e;
      // แชร์ไม่สำเร็จด้วยเหตุอื่น: ดาวน์โหลดแทน
    }
  }
  downloadBlob(blob, fileName);
  return "download";
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
