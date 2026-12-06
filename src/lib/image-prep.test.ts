import { test } from "node:test";
import assert from "node:assert/strict";
import { buildExifSegment, injectExifDateTime, pickSmaller, planResize, readExifDateTimeOriginal } from "./image-prep.ts";

// JPEG ขั้นต่ำ (SOI + APP0 JFIF + EOI) แบบที่ canvas.toDataURL สร้าง
const jfif = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9]);

test("resize plan: only shrink photos whose long side is over 1600, never upscale", () => {
  assert.deepEqual(planResize(4000, 3000), { resize: true, width: 1600, height: 1200 });
  assert.deepEqual(planResize(3000, 4000), { resize: true, width: 1200, height: 1600 });
  assert.deepEqual(planResize(1600, 1200), { resize: false, width: 1600, height: 1200 });
  assert.deepEqual(planResize(960, 720), { resize: false, width: 960, height: 720 });
  assert.deepEqual(planResize(100, 80), { resize: false, width: 100, height: 80 });
  assert.equal(planResize(1601, 10).resize, true);
});

test("capture time survives: written into the resized JPEG and read back", () => {
  const out = injectExifDateTime(jfif, "2026:12:05 14:03:09");
  assert.ok(out.length > jfif.length);
  assert.equal(out[0], 0xff);
  assert.equal(out[1], 0xd8);
  assert.equal(readExifDateTimeOriginal(out), "2026:12:05 14:03:09");
  assert.equal(readExifDateTimeOriginal(jfif), null);
  assert.equal(injectExifDateTime(out, "2000:01:01 00:00:00"), out, "an existing EXIF block is not overwritten");
});

test("reads DateTimeOriginal from a camera-style little-endian EXIF block", () => {
  // TIFF little-endian: IFD0 {Make? skip, ExifIFD ptr}, ExifIFD {DateTimeOriginal}
  const date = "2025:11:30 08:15:42\0";
  const tiff: number[] = [0x49, 0x49, 42, 0, 8, 0, 0, 0];
  tiff.push(1, 0, 0x69, 0x87, 4, 0, 1, 0, 0, 0, 26, 0, 0, 0, 0, 0, 0, 0); // IFD0 @8 (ends @26)
  tiff.push(1, 0, 0x03, 0x90, 2, 0, 20, 0, 0, 0, 44, 0, 0, 0, 0, 0, 0, 0); // ExifIFD @26
  for (const ch of date) tiff.push(ch.charCodeAt(0));
  const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const len = payload.length + 2;
  const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255, ...payload, 0xff, 0xd9]);
  assert.equal(readExifDateTimeOriginal(jpg), "2025:11:30 08:15:42");
});

test("broken or non-JPEG input never throws and yields no capture time", () => {
  assert.equal(readExifDateTimeOriginal(new Uint8Array()), null);
  assert.equal(readExifDateTimeOriginal(Uint8Array.from([0x89, 0x50, 0x4e, 0x47])), null);
  assert.equal(readExifDateTimeOriginal(Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0, 0])), null);
  assert.throws(() => buildExifSegment("not a date"));
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  assert.equal(injectExifDateTime(png, "2026:12:05 14:03:09"), png, "non-JPEG is left untouched");
});

test("a resized file is never bigger than the original that already fits", () => {
  assert.equal(pickSmaller(500, 300, 1_500_000), "original");
  assert.equal(pickSmaller(300, 500, 1_500_000), "resized");
  assert.equal(pickSmaller(5_000, 4_000_000, 1_500_000), "resized", "original over the cap cannot be used");
});
