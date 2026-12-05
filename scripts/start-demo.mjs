#!/usr/bin/env node
// DEMO start (auprom-demo-live): isolate -> migrate -> serve. Never prints the connection string.
//
// With DATABASE_URL set (Render Postgres, possibly shared with another app):
//   1. try CREATE DATABASE auprom_demo_live in that instance and use it;
//   2. otherwise CREATE SCHEMA demo_live and use it with search_path pinned to it.
//   Only those two NEW names are ever created. Nothing existing is dropped or altered.
// Then pending migrations/*.sql (app tables + Better Auth tables + _migrations) are applied inside that
// database/schema, and the server starts with DATABASE_URL pointing at it.
// Without DATABASE_URL the server starts as-is (embedded PGlite).
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import pg from "pg";
import { pgConnectOptions } from "./pg-ssl.mjs";
import {
  DEMO_DB_NAME,
  DEMO_SCHEMA,
  databaseNameOf,
  isDemoDatabase,
  urlForDemoDatabase,
  urlForDemoSchema,
} from "./demo-db-isolation.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const base = process.env.DATABASE_URL?.trim();

async function withClient(url, fn) {
  const client = new pg.Client(pgConnectOptions(url, { connectionTimeoutMillis: 20_000 }));
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function isolate(baseUrl) {
  if (isDemoDatabase(baseUrl)) return { mode: "own-database", url: baseUrl };
  // 1) separate database
  try {
    await withClient(baseUrl, async (c) => {
      const has = await c.query("select 1 from pg_database where datname = $1", [DEMO_DB_NAME]);
      if (has.rowCount === 0) await c.query(`CREATE DATABASE ${DEMO_DB_NAME}`);
    });
    const url = urlForDemoDatabase(baseUrl);
    await withClient(url, (c) => c.query("select 1")); // prove we can really use it
    return { mode: "separate-database", url };
  } catch (err) {
    console.log(
      `[demo-db] separate database not available (${err?.code ?? "error"}); using a separate schema`,
    );
  }
  // 2) separate schema
  await withClient(baseUrl, (c) => c.query(`CREATE SCHEMA IF NOT EXISTS ${DEMO_SCHEMA}`));
  const url = urlForDemoSchema(baseUrl);
  await withClient(url, async (c) => {
    const r = await c.query("show search_path");
    if (String(r.rows[0].search_path).replace(/\s/g, "") !== DEMO_SCHEMA)
      throw new Error("search_path was not applied");
  });
  return { mode: "separate-schema", url };
}

// โหมดฐานข้อมูลหลายอู่ (DEMO_APP_SCHEMA): ตาราง login/ไฟล์ของแอปอยู่ใน schema ที่ role ของแอปเป็นเจ้าของอยู่แล้ว
// (search_path ตั้งที่ role ในฐานข้อมูล) — ไม่สร้างฐาน/สคีมาใหม่ แค่ตรวจว่าใช้ schema นั้นจริง
async function applyOwnSchema(baseUrl, schema) {
  if (!/^[a-z_][a-z0-9_]*$/.test(schema) || ["public", "pg_catalog", "information_schema", "auth", "storage"].includes(schema))
    throw new Error("DEMO_APP_SCHEMA ไม่อนุญาต");
  await withClient(baseUrl, async (c) => {
    const r = await c.query("select current_schema() as s, current_user as u");
    if (r.rows[0].s !== schema) throw new Error(`current_schema ไม่ใช่ ${schema} (ตั้ง search_path ที่ role ก่อน)`);
    const mt = process.env.MT_SCHEMA?.trim();
    if (mt) {
      const rls = process.env.MT_RLS_ROLE?.trim() || "auprom_demo_rls";
      const ok = await c.query(
        "select pg_has_role(current_user, $1, 'MEMBER') and has_schema_privilege($1, $2, 'USAGE') as ok",
        [rls, mt],
      );
      if (!ok.rows[0].ok) throw new Error("role ของแอปสลับไปใช้ MT_SCHEMA ไม่ได้");
    }
  });
  return { mode: "own-schema", url: baseUrl };
}

if (base) {
  const appSchema = process.env.DEMO_APP_SCHEMA?.trim();
  const { mode, url } = appSchema ? await applyOwnSchema(base, appSchema) : await isolate(base);
  console.log(
    `[demo-db] isolation: ${mode} (original database name not shown; demo database=${DEMO_DB_NAME}, schema=${DEMO_SCHEMA})`,
  );
  if (mode === "separate-database" && databaseNameOf(url) !== DEMO_DB_NAME)
    throw new Error("isolation check failed");
  process.env.DATABASE_URL = url;
  const migrate = spawnSync(process.execPath, [join(here, "migrate.mjs")], {
    stdio: "inherit",
    env: process.env,
  });
  if (migrate.status !== 0) {
    console.error("[demo-db] migrations failed — not starting the server");
    process.exit(migrate.status ?? 1);
  }
  const boot = spawnSync(process.execPath, [join(here, "bootstrap-owner.mjs")], { stdio: "inherit", env: process.env });
  if (boot.status !== 0) {
    console.error("[demo-db] owner bootstrap failed — not starting the server");
    process.exit(boot.status ?? 1);
  }
}

await import(pathToFileURL(join(here, "..", ".output", "server", "index.mjs")).href);
