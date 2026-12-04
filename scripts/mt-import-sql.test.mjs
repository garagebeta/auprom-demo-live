import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildImportSql, dollarQuote } from "./mt-import-sql.mjs";

const doc = JSON.parse(readFileSync(new URL("../supabase/tests/fixtures/garage-a.json", import.meta.url), "utf8"));

test("emits one transaction calling import_garage_json on the chosen multi-tenant schema", () => {
  const sql = buildImportSql({ doc, slug: "garage-a", ownerEmail: "owner-a@example.test" });
  assert.match(sql, /^-- import garage\.json → auprom_mt_dev/);
  assert.match(sql, /\nbegin;\nselect auprom_mt_dev\.import_garage_json\(\$j[0-9a-f]{12}\$/);
  assert.match(sql, /'garage-a', 'owner-a@example\.test', \$j/);
  assert.match(sql, /\ncommit;\n$/);
});

test("dollar quoting survives content that contains dollar tags and quotes", () => {
  const tricky = "a $j000000000000$ b ' c $$ d";
  const quoted = dollarQuote(tricky);
  const tag = quoted.slice(0, quoted.indexOf("$", 1) + 1);
  assert.ok(quoted.startsWith(tag) && quoted.endsWith(tag));
  assert.equal(quoted.slice(tag.length, -tag.length), tricky);
  assert.ok(!tricky.includes(tag));
});

test("refuses forbidden schemas, bad slugs, bad emails and non garage.json input", () => {
  for (const schema of ["public", "auprom", "auprom_dev", "auth", "storage", "auprom_mt; drop"]) {
    assert.throws(() => buildImportSql({ doc, slug: "x1", schema }), /schema/);
  }
  assert.throws(() => buildImportSql({ doc, slug: "Bad Slug" }), /slug/);
  assert.throws(() => buildImportSql({ doc, slug: "ok-1", ownerEmail: "nope" }), /email/);
  assert.throws(() => buildImportSql({ doc: [1], slug: "ok-1" }), /garage\.json/);
  assert.throws(() => buildImportSql({ doc: { jobs: [] }, slug: "ok-1" }), /garage\.json/);
});

test("owner email with a quote is escaped, never breaks out of the string", () => {
  const sql = buildImportSql({ doc, slug: "ok-1", ownerEmail: "o'neil@example.test" });
  assert.match(sql, /'o''neil@example\.test'/);
});
