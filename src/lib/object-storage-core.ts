/**
 * DEMO object storage core (auprom-demo-live): files as rows of `demo_objects` (migration 0007) in the app's own
 * database. No network client of any kind. Pure module (only node:crypto) so it can be tested on PGlite directly.
 */
import { createHash } from "node:crypto";

export type QueryFn = <T = Record<string, unknown>>(
  text: string,
  params?: unknown[],
) => Promise<T[]>;

export function createObjectStorage(q: () => Promise<QueryFn>) {
  function assertServer() {
    if (typeof window !== "undefined") throw new Error("object-storage is server-only");
  }

  function cleanPath(path: string): string {
    return path.split("/").filter(Boolean).join("/");
  }

  function etagOf(body: string): string {
    return createHash("sha256").update(body).digest("hex").slice(0, 32);
  }

  /** Kept for call-site compatibility: the table is created by migration 0007. */
  async function ensureGarageBucket(): Promise<void> {
    assertServer();
  }

  async function storageDownload(path: string): Promise<string | null> {
    assertServer();
    const sql = { query: await q() };
    const rows = await sql.query<{ body: string }>(
      "select body from demo_objects where path = $1",
      [cleanPath(path)],
    );
    return rows[0]?.body ?? null;
  }

  async function storageStamp(path: string): Promise<{ etag: string } | null> {
    assertServer();
    const sql = { query: await q() };
    const rows = await sql.query<{ etag: string }>(
      "select etag from demo_objects where path = $1",
      [cleanPath(path)],
    );
    return rows[0] ? { etag: rows[0].etag } : null;
  }

  /** Create or replace. */
  async function storageUpload(
    path: string,
    body: string,
    contentType = "application/json",
  ): Promise<void> {
    assertServer();
    const sql = { query: await q() };
    await sql.query(
      `insert into demo_objects(path, body, content_type, etag, updated_at) values ($1, $2, $3, $4, now())
     on conflict (path) do update set body = excluded.body, content_type = excluded.content_type,
       etag = excluded.etag, updated_at = now()`,
      [cleanPath(path), body, contentType, etagOf(body)],
    );
  }

  /** Create only; fails when the file already exists (used for locks and append-only history). */
  async function storageCreate(
    path: string,
    body: string,
    contentType = "application/json",
  ): Promise<void> {
    assertServer();
    const sql = { query: await q() };
    const rows = await sql.query<{ path: string }>(
      `insert into demo_objects(path, body, content_type, etag) values ($1, $2, $3, $4)
     on conflict (path) do nothing returning path`,
      [cleanPath(path), body, contentType, etagOf(body)],
    );
    if (!rows.length) throw new Error("สร้างไฟล์ไม่สำเร็จ (มีไฟล์นี้อยู่แล้ว)");
  }

  async function storageRemove(path: string): Promise<void> {
    assertServer();
    const sql = { query: await q() };
    await sql.query("delete from demo_objects where path = $1", [cleanPath(path)]);
  }

  /** Direct children of a folder (files and sub-folder names), sorted by name, like a folder listing. */
  async function storageListMeta(
    prefix: string,
    limit = 1000,
    offset = 0,
  ): Promise<Array<{ name: string; size: number }>> {
    assertServer();
    const folder = cleanPath(prefix);
    const base = folder ? `${folder}/` : "";
    const sql = { query: await q() };
    const rows = await sql.query<{ name: string; size: number | string }>(
      `select split_part(substr(path, $2::int + 1), '/', 1) as name,
            sum(case when position('/' in substr(path, $2::int + 1)) = 0 then octet_length(body) else 0 end) as size
       from demo_objects where left(path, $2::int) = $1
      group by 1 order by 1 limit $3 offset $4`,
      [base, base.length, limit, offset],
    );
    return rows.map((r) => ({ name: r.name, size: Number(r.size) || 0 }));
  }

  async function storageList(prefix: string, limit = 1000, offset = 0): Promise<string[]> {
    return (await storageListMeta(prefix, limit, offset)).map((r) => r.name);
  }

  return {
    ensureGarageBucket,
    storageDownload,
    storageStamp,
    storageUpload,
    storageCreate,
    storageRemove,
    storageListMeta,
    storageList,
  };
}
