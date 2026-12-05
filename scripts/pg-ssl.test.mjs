import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BUNDLED_CA_PATH, BUNDLED_CA_PEM, hardenedDatabaseUrl, isLocalDbHost, pgConnectOptions, pgSslFor } from "./pg-ssl.mjs";

test("โฮสต์เครื่องตัวเองไม่บังคับ TLS", () => {
  assert.equal(isLocalDbHost("localhost"), true);
  assert.equal(isLocalDbHost("127.0.0.1"), true);
  assert.equal(isLocalDbHost("", "/tmp/pg"), true);
  assert.equal(isLocalDbHost("db.example.com"), false);
  assert.equal(pgSslFor("postgres://u:secret@localhost:5432/postgres"), undefined);
  assert.equal(pgSslFor("postgres://u:secret@/postgres?host=/tmp/pg"), undefined);
});

test("โฮสต์ระยะไกลตรวจสอบใบรับรอง แม้ URL จะขอ no-verify", () => {
  const url = "postgres://u:s3cret-pass@db.example.com:5432/postgres?sslmode=no-verify";
  const ssl = pgSslFor(url);
  assert.equal(ssl.rejectUnauthorized, true);
  assert.ok(Array.isArray(ssl.ca) && ssl.ca.length > 0);
  assert.equal(ssl.servername, "db.example.com");
  const hard = hardenedDatabaseUrl(url);
  assert.match(hard, /sslmode=verify-full/);
  assert.doesNotMatch(hard, /no-verify/);
  assert.equal(hard.includes("s3cret-pass"), true); // รหัสยังอยู่ใน URL ที่ส่งให้ไดรเวอร์ แต่ทดสอบด้านล่างว่า error ไม่รั่ว
});

test("ใบ CA ที่มาพร้อมแอปมีอยู่ และ error ของ URL เสียไม่รั่วรหัส", () => {
  assert.equal(existsSync(BUNDLED_CA_PATH), true);
  const pem = readFileSync(BUNDLED_CA_PATH, "utf8");
  assert.match(pem, /BEGIN CERTIFICATE/);
  assert.throws(() => pgSslFor("not a url"), /DATABASE_URL ไม่ถูกต้อง/);
  try {
    pgSslFor("not-a-url://x:super-secret@h/db");
  } catch (err) {
    assert.equal(String(err.message).includes("super-secret"), false);
  }
});

test("PGSSLROOTCERT เพิ่มใบที่ระบุ", () => {
  const dir = mkdtempSync(join(tmpdir(), "ca-"));
  const p = join(dir, "extra.crt");
  writeFileSync(
    p,
    "-----BEGIN CERTIFICATE-----\nTUlJCg==\n-----END CERTIFICATE-----\n",
  );
  const ssl = pgSslFor("postgres://u:p@db.example.com:5432/db", { PGSSLROOTCERT: p });
  assert.ok(ssl.ca.some((c) => c.includes("TUlJCg==")));
});

test("ใบที่ฝังในโค้ดตรงกับไฟล์ และ pgConnectOptions ส่ง ssl พร้อม CA", () => {
  assert.equal(BUNDLED_CA_PEM.trim(), readFileSync(BUNDLED_CA_PATH, "utf8").trim());
  const opt = pgConnectOptions("postgres://u:p@db.example.com:5432/db?sslmode=no-verify");
  assert.equal(opt.ssl.rejectUnauthorized, true);
  assert.ok(opt.ssl.ca.some((c) => c.includes(BUNDLED_CA_PEM.slice(0, 40))));
  assert.doesNotMatch(opt.connectionString, /sslmode/);
});
