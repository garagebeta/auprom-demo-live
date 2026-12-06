/**
 * เตรียมรูปก่อนอัป (ฝั่งเครื่องผู้ใช้) — ส่วนที่ไม่ผูกกับเบราว์เซอร์ ทดสอบได้ใน node
 *  - ย่อเฉพาะเมื่อด้านยาว > 1600 px (ไม่ขยาย ไม่ย่อรูปเล็ก) , JPEG คุณภาพ ~0.82
 *  - เก็บเวลาถ่าย (EXIF DateTimeOriginal) : อ่านจากไฟล์ต้นฉบับก่อนย่อ แล้วฝังกลับในไฟล์ JPEG ที่ย่อแล้ว
 *    (ใบงานเก็บรูปเป็นแค่รหัสรูป ไม่มีช่องเก็บเวลาถ่ายแยก — ไฟล์รูปจึงเป็นที่เก็บเวลาถ่าย)
 */
export const RESIZE_MAX_EDGE = 1600;
export const RESIZE_JPEG_QUALITY = 0.82;
/** ไฟล์ต้นฉบับที่ยอมอัปเมื่อย่อไม่สำเร็จ (ตัวอักษรของ data URL) — รูปไม่หาย แม้ใหญ่กว่าปกติ */
export const ORIGINAL_FALLBACK_MAX_CHARS = 8_000_000;

export type ResizePlan = { resize: boolean; width: number; height: number };

/** ย่อเมื่อด้านยาวเกิน maxEdge เท่านั้น ; ไม่ขยายรูปเล็ก */
export function planResize(width: number, height: number, maxEdge = RESIZE_MAX_EDGE): ResizePlan {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const long = Math.max(w, h);
  if (!(long > maxEdge)) return { resize: false, width: w, height: h };
  const scale = maxEdge / long;
  return { resize: true, width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

const EXIF_DT = /^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/;

function u16(b: Uint8Array, o: number, le: boolean): number {
  return le ? b[o]! | (b[o + 1]! << 8) : (b[o]! << 8) | b[o + 1]!;
}
function u32(b: Uint8Array, o: number, le: boolean): number {
  return le
    ? (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0
    : ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
}
function ascii(b: Uint8Array, o: number, n: number): string {
  let s = "";
  for (let i = 0; i < n && o + i < b.length; i += 1) {
    const c = b[o + i]!;
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}

/** เวลาถ่ายจาก EXIF ของ JPEG ("YYYY:MM:DD HH:MM:SS") ; ไม่มี/อ่านไม่ได้ = null (ไม่ throw) */
export function readExifDateTimeOriginal(bytes: Uint8Array): string | null {
  try {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    let pos = 2;
    while (pos + 4 <= bytes.length) {
      if (bytes[pos] !== 0xff) return null;
      const marker = bytes[pos + 1]!;
      if (marker === 0xda || marker === 0xd9) return null;
      const len = (bytes[pos + 2]! << 8) | bytes[pos + 3]!;
      if (marker === 0xe1 && ascii(bytes, pos + 4, 4) === "Exif") {
        const t = pos + 10; // เริ่ม TIFF header
        const le = bytes[t] === 0x49;
        if (!(bytes[t] === 0x49 || bytes[t] === 0x4d) || u16(bytes, t + 2, le) !== 42) return null;
        const readIfd = (ifd: number, want: number[]): Map<number, number> => {
          const found = new Map<number, number>();
          const count = u16(bytes, t + ifd, le);
          for (let i = 0; i < count && i < 200; i += 1) {
            const e = t + ifd + 2 + i * 12;
            if (e + 12 > bytes.length) break;
            const tag = u16(bytes, e, le);
            if (want.includes(tag)) found.set(tag, e);
          }
          return found;
        };
        const readDate = (e: number): string | null => {
          const type = u16(bytes, e + 2, le);
          const n = u32(bytes, e + 4, le);
          if (type !== 2 || n < 19 || n > 40) return null;
          const off = n > 4 ? t + u32(bytes, e + 8, le) : e + 8;
          const s = ascii(bytes, off, n);
          return EXIF_DT.test(s) && !s.startsWith("0000") ? s : null;
        };
        const ifd0 = readIfd(u32(bytes, t + 4, le), [0x8769, 0x0132]);
        const exifPtr = ifd0.get(0x8769);
        if (exifPtr != null) {
          const sub = readIfd(u32(bytes, exifPtr + 8, le), [0x9003, 0x9004]);
          for (const tag of [0x9003, 0x9004]) {
            const e = sub.get(tag);
            const v = e != null ? readDate(e) : null;
            if (v) return v;
          }
        }
        const plain = ifd0.get(0x0132);
        return plain != null ? readDate(plain) : null;
      }
      pos += 2 + len;
    }
  } catch {
    /* ไฟล์ EXIF เสีย = ถือว่าไม่มี */
  }
  return null;
}

/** ส่วน APP1/EXIF เล็กสุด ที่มีเฉพาะ DateTimeOriginal (ไม่ใส่ orientation เพราะ canvas หมุนรูปให้ตรงแล้ว) */
export function buildExifSegment(dateTimeOriginal: string): Uint8Array {
  if (!EXIF_DT.test(dateTimeOriginal)) throw new Error("รูปแบบเวลาไม่ถูกต้อง");
  const tiff = new Uint8Array(64);
  const dv = new DataView(tiff.buffer);
  tiff[0] = 0x4d;
  tiff[1] = 0x4d; // MM (big-endian)
  dv.setUint16(2, 42);
  dv.setUint32(4, 8);
  // IFD0 @8: 1 entry → ExifIFD pointer
  dv.setUint16(8, 1);
  dv.setUint16(10, 0x8769);
  dv.setUint16(12, 4);
  dv.setUint32(14, 1);
  dv.setUint32(18, 26);
  dv.setUint32(22, 0);
  // ExifIFD @26: 1 entry → DateTimeOriginal (ASCII, 20 bytes @44)
  dv.setUint16(26, 1);
  dv.setUint16(28, 0x9003);
  dv.setUint16(30, 2);
  dv.setUint32(32, 20);
  dv.setUint32(36, 44);
  dv.setUint32(40, 0);
  for (let i = 0; i < 19; i += 1) tiff[44 + i] = dateTimeOriginal.charCodeAt(i);
  const payload = 6 + tiff.length;
  const seg = new Uint8Array(4 + payload);
  seg[0] = 0xff;
  seg[1] = 0xe1;
  seg[2] = (payload + 2) >> 8;
  seg[3] = (payload + 2) & 0xff;
  seg.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4);
  seg.set(tiff, 10);
  return seg;
}

/** ฝัง EXIF (เวลาถ่าย) ลง JPEG ที่ยังไม่มี EXIF ; ไม่ใช่ JPEG/มี EXIF แล้ว = คืนค่าเดิม */
export function injectExifDateTime(jpeg: Uint8Array, dateTimeOriginal: string): Uint8Array {
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg;
  let at = 2;
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0) at = 4 + ((jpeg[4]! << 8) | jpeg[5]!) - 2 + 2; // ต่อท้าย APP0 (JFIF)
  if (at > jpeg.length) return jpeg;
  if (jpeg[at] === 0xff && jpeg[at + 1] === 0xe1 && ascii(jpeg, at + 4, 4) === "Exif") return jpeg;
  const seg = buildExifSegment(dateTimeOriginal);
  const out = new Uint8Array(jpeg.length + seg.length);
  out.set(jpeg.subarray(0, at), 0);
  out.set(seg, at);
  out.set(jpeg.subarray(at), at + seg.length);
  return out;
}

export function dataUrlToBytesLocal(dataUrl: string): Uint8Array | null {
  const i = dataUrl.indexOf(",");
  if (i < 0 || !dataUrl.slice(0, i).includes(";base64")) return null;
  const bin = atob(dataUrl.slice(i + 1));
  const out = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k += 1) out[k] = bin.charCodeAt(k);
  return out;
}

export function bytesToJpegDataUrl(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return `data:image/jpeg;base64,${btoa(bin)}`;
}

/** เลือกไฟล์ที่ส่งขึ้น: ถ้าไฟล์ย่อไม่เล็กกว่าต้นฉบับ (และต้นฉบับอยู่ในเพดาน) ใช้ต้นฉบับ — ย่อแล้วต้องไม่ทำให้ใหญ่ขึ้น */
export function pickSmaller(resizedChars: number, originalChars: number, cap: number): "resized" | "original" {
  if (originalChars <= cap && originalChars <= resizedChars) return "original";
  return "resized";
}
