// สำรองรูปแบบเพิ่มทีละส่วนของคอนโซล: รูปที่ชื่อ = sha256 เก็บครั้งเดียวต่ออู่ ; แต่ละ snapshot มีแค่รายการอ้างอิง
// ตารางและฟังก์ชันอยู่ใน migrations/0008_console_photo_backup.sql (schema ของแอป) — เรียกผ่านบัญชีฐานข้อมูลของเซิร์ฟเวอร์คอนโซลเท่านั้น
const running = new Map();

const key = (garageId, snapshotId) => `${garageId}:${snapshotId}`;

export function isRunning(garageId, snapshotId) {
  return running.has(key(garageId, snapshotId));
}

function cleanError(err) {
  return String(err?.message || err || "ผิดพลาด")
    .replace(/postgres(ql)?:\/\/\S+/gi, "<db>")
    .slice(0, 300);
}

/**
 * สำรองรูปของ snapshot หนึ่งชุด (รอจนเสร็จ) — รูปที่มีในที่เก็บแล้วไม่ถูกเก็บซ้ำ ;
 * จากนั้นตัดรายการอ้างอิงของ snapshot ที่ไม่อยู่ใน keep แล้วลบเฉพาะรูปที่ไม่มีใครอ้างอิง
 */
export async function runPhotoBackup(pool, { garageId, snapshotId, refs, keep }) {
  const client = await pool.connect();
  try {
    await client.query(
      `insert into console_photo_backups (garage_id, snapshot_id, status, refs) values ($1, $2, 'running', $3)
       on conflict (garage_id, snapshot_id) do update set status = 'running', refs = excluded.refs, error = null, started_at = now(), finished_at = null`,
      [garageId, snapshotId, refs.length],
    );
    try {
      await client.query("begin");
      const { rows } = await client.query(
        "select * from console_backup_media($1, $2, $3::text[])",
        [garageId, snapshotId, refs],
      );
      const r = rows[0];
      await client.query(
        `update console_photo_backups set status = 'done', new_files = $3, new_bytes = $4, reused_files = $5, missing = $6, finished_at = now()
          where garage_id = $1 and snapshot_id = $2`,
        [garageId, snapshotId, r.new_files, r.new_bytes, r.reused_files, r.missing],
      );
      await client.query("commit");
    } catch (err) {
      await client.query("rollback").catch(() => {});
      await client.query(
        "update console_photo_backups set status = 'failed', error = $3, finished_at = now() where garage_id = $1 and snapshot_id = $2",
        [garageId, snapshotId, cleanError(err)],
      );
      throw err;
    }
    // ตัดชุดเก่า (เก็บล่าสุด 20 ตามฟังก์ชัน snapshot) → ลบเฉพาะรูปที่ไม่มีชุดใดอ้างอิงแล้ว
    await client.query("begin");
    const gc = (
      await client.query("select * from console_gc_media($1, $2::uuid[])", [garageId, keep])
    ).rows[0];
    await client.query("commit");
    return { gc };
  } finally {
    client.release();
  }
}

/** เริ่มสำรองรูปแบบเบื้องหลัง (ไม่ให้คำขอเว็บค้างนาน) — คืน promise ที่ไม่ reject */
export function startPhotoBackup(pool, args) {
  const k = key(args.garageId, args.snapshotId);
  if (running.has(k)) return running.get(k);
  const job = runPhotoBackup(pool, args)
    .catch((err) => {
      console.error("[console] photo backup failed:", cleanError(err));
    })
    .finally(() => running.delete(k));
  running.set(k, job);
  return job;
}

const num = (v) => Number(v ?? 0);

export async function photoStats(pool, garageId) {
  const total = (
    await pool.query(
      "select count(*)::int files, coalesce(sum(size), 0)::bigint bytes from console_media_blobs where garage_id = $1",
      [garageId],
    )
  ).rows[0];
  const rows = (
    await pool.query(
      `select snapshot_id::text, status, refs, new_files, new_bytes, reused_files, missing, error, started_at, finished_at
         from console_photo_backups where garage_id = $1`,
      [garageId],
    )
  ).rows;
  const bySnapshot = new Map();
  for (const r of rows) {
    // งานที่ค้างว่า running แต่ไม่มีงานในหน่วยความจำ (เซิร์ฟเวอร์รีสตาร์ต) = ถูกขัดจังหวะ
    const interrupted = r.status === "running" && !isRunning(garageId, r.snapshot_id);
    bySnapshot.set(r.snapshot_id, {
      status: interrupted ? "interrupted" : r.status,
      refs: r.refs,
      newFiles: r.new_files,
      newBytes: num(r.new_bytes),
      reusedFiles: r.reused_files,
      missing: r.missing,
      error: r.error,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
    });
  }
  return { files: total.files, bytes: num(total.bytes), bySnapshot };
}

export async function allPhotoBytes(pool) {
  const rows = (
    await pool.query(
      "select garage_id::text, count(*)::int files, coalesce(sum(size), 0)::bigint bytes from console_media_blobs group by 1",
    )
  ).rows;
  return new Map(rows.map((r) => [r.garage_id, { files: r.files, bytes: num(r.bytes) }]));
}

/**
 * กู้รูปของ snapshot กลับที่เก็บ (เฉพาะรูปที่หายไป) — ต้องเรียกก่อนกู้ข้อมูลใบงาน
 * hasBackup=false = ชุดนี้สำรองก่อนมีการสำรองรูป (กู้ได้เฉพาะข้อมูล)
 */
export async function restorePhotos(pool, garageId, snapshotId) {
  const meta = (
    await pool.query(
      "select status from console_photo_backups where garage_id = $1 and snapshot_id = $2",
      [garageId, snapshotId],
    )
  ).rows[0];
  if (!meta) return { hasBackup: false, restored: 0, alreadyPresent: 0, total: 0 };
  if (meta.status !== "done") {
    const err = new Error("การสำรองรูปของชุดนี้ยังไม่เสร็จหรือไม่สำเร็จ — กดสำรองรูปต่อก่อนกู้คืน");
    err.code = "P0001";
    throw err;
  }
  const client = await pool.connect();
  try {
    await client.query("begin");
    const r = (
      await client.query("select * from console_restore_media($1, $2)", [garageId, snapshotId])
    ).rows[0];
    await client.query("commit");
    return {
      hasBackup: true,
      restored: r.restored,
      alreadyPresent: r.already_present,
      total: r.total,
    };
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** ลบที่เก็บสำรองรูปทั้งหมดของอู่ (ใช้ตอนลบอู่ ซึ่งลบ snapshot ทั้งหมดไปด้วย) */
export async function wipePhotoBackups(pool, garageId) {
  for (const t of ["console_snapshot_media", "console_photo_backups", "console_media_blobs"]) {
    await pool.query(`delete from ${t} where garage_id = $1`, [garageId]);
  }
}
