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
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 20_000 });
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

if (base) {
  const { mode, url } = await isolate(base);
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
}

await import(pathToFileURL(join(here, "..", ".output", "server", "index.mjs")).href);
