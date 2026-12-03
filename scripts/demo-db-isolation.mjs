// DEMO (auprom-demo-live): keep the demo's data apart from whatever else lives in the Postgres instance that
// DATABASE_URL points to. Pure helpers (no I/O) so they can be tested; scripts/start-demo.mjs does the I/O.
//
// Preferred: a SEPARATE DATABASE (auprom_demo_live) in the same instance.
// Fallback (no CREATEDB right): a SEPARATE SCHEMA (demo_live) with search_path set to ONLY that schema, so every
// unqualified table (app tables, Better Auth tables, _migrations) is created and read there and never in public.
// Nothing here ever drops or alters anything; it only creates the two new names above.

export const DEMO_DB_NAME = "auprom_demo_live";
export const DEMO_SCHEMA = "demo_live";

/** Name of the database in a postgres:// URL. */
export function databaseNameOf(url) {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
}

/** Same server and credentials, pointing at the demo's own database. Refuses to return the original database. */
export function urlForDemoDatabase(baseUrl, dbName = DEMO_DB_NAME) {
  if (!/^[a-z_][a-z0-9_]*$/.test(dbName)) throw new Error("unsafe database name");
  if (databaseNameOf(baseUrl) === dbName) return baseUrl;
  const u = new URL(baseUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
}

/** Same database, but search_path is ONLY the demo schema (public is deliberately not on it). */
export function urlForDemoSchema(baseUrl, schema = DEMO_SCHEMA) {
  if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error("unsafe schema name");
  if (["public", "pg_catalog", "information_schema"].includes(schema))
    throw new Error("refusing to use a shared schema");
  const u = new URL(baseUrl);
  u.searchParams.set("options", `-c search_path=${schema}`);
  return u.toString();
}

/** True when the URL's database is already the demo's own (nothing to isolate). */
export function isDemoDatabase(url, dbName = DEMO_DB_NAME) {
  return databaseNameOf(url) === dbName;
}
