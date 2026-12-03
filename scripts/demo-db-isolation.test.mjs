import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEMO_DB_NAME,
  DEMO_SCHEMA,
  databaseNameOf,
  isDemoDatabase,
  urlForDemoDatabase,
  urlForDemoSchema,
} from "./demo-db-isolation.mjs";

const BASE = "postgresql://some_user:p%40ss%2Fw0rd@dpg-example-a/other_app_db";

test("demo database URL keeps host and credentials but points at its own database", () => {
  const url = urlForDemoDatabase(BASE);
  assert.equal(databaseNameOf(url), DEMO_DB_NAME);
  assert.notEqual(databaseNameOf(url), databaseNameOf(BASE));
  const a = new URL(BASE);
  const b = new URL(url);
  assert.equal(b.host, a.host);
  assert.equal(b.username, a.username);
  assert.equal(b.password, a.password);
});

test("demo schema URL pins search_path to the demo schema only (never public)", () => {
  const url = urlForDemoSchema(BASE);
  const options = new URL(url).searchParams.get("options");
  assert.equal(options, `-c search_path=${DEMO_SCHEMA}`);
  assert.doesNotMatch(options, /public/);
  assert.equal(databaseNameOf(url), "other_app_db");
});

test("unsafe or shared names are refused", () => {
  assert.throws(() => urlForDemoDatabase(BASE, "x; DROP DATABASE other_app_db"));
  assert.throws(() => urlForDemoSchema(BASE, "public"));
  assert.throws(() => urlForDemoSchema(BASE, "a b"));
});

test("already-isolated URLs are recognised", () => {
  assert.equal(isDemoDatabase(urlForDemoDatabase(BASE)), true);
  assert.equal(isDemoDatabase(BASE), false);
});

test("start wrapper only ever creates the two demo names (no drop/alter/truncate)", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("./start-demo.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\b(DROP\s|ALTER\s|TRUNCATE\s|DELETE\s+FROM)/i);
  assert.match(src, /CREATE DATABASE \$\{DEMO_DB_NAME\}/);
  assert.match(src, /CREATE SCHEMA IF NOT EXISTS \$\{DEMO_SCHEMA\}/);
});
