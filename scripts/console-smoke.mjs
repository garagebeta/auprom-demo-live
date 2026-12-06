#!/usr/bin/env node
// ทดสอบคอนโซล Developer แบบครบวงจร (ใช้ได้ทั้งเครื่องและเว็บจริง) — ไม่พิมพ์รหัสผ่าน
//   CONSOLE_URL  SMOKE_ADMIN_EMAIL  SMOKE_PW_FILE  [SMOKE_OTHER_EMAIL SMOKE_OTHER_PW_FILE]  [SMOKE_EXPECT_GARAGE=ชื่อย่ออู่ที่ต้องเห็น]
// สร้างอู่ทดลอง (scratch) → แก้ชื่อ → ระงับ → เปิดใหม่ → เพิ่ม/เปลี่ยน/ลบสมาชิก → สำรอง → ส่งออก → ระงับ → ลบ (เก็บกวาด)
import { readFileSync } from "node:fs";
const base = (process.env.CONSOLE_URL || "").replace(/\/$/, "");
const adminEmail = process.env.SMOKE_ADMIN_EMAIL;
const pw = readFileSync(process.env.SMOKE_PW_FILE, "utf8").trim();
let ok = 0,
  bad = 0;
const check = (name, cond, extra = "") => {
  if (cond) {
    ok++;
    console.log(`  ✔ ${name}`);
  } else {
    bad++;
    console.log(`  ✘ ${name} ${extra}`);
  }
};

async function login(email, password) {
  const r = await fetch(`${base}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ email, password }),
  });
  const cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]).join("; ");
  return { status: r.status, cookie };
}
async function act(cookie, action, data = {}, origin = base) {
  const r = await fetch(`${base}/api/action`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie },
    body: JSON.stringify({ action, ...data }),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

const home = await fetch(`${base}/`);
check("หน้าแรก noindex", /noindex/.test(home.headers.get("x-robots-tag") || ""));
check("robots.txt Disallow", /Disallow: \//.test(await (await fetch(`${base}/robots.txt`)).text()));
check("ไม่มี session → 401", (await act("", "garages.list")).status === 401);
check(
  "รหัสผิด → ไม่ได้ session",
  (await login(adminEmail, "wrong-password-xyz")).cookie.includes("session_token") === false,
);
const signup = await fetch(`${base}/api/auth/sign-up/email`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: base },
  body: JSON.stringify({ email: "x@example.test", password: "x".repeat(20), name: "x" }),
});
check("สมัครบัญชีใหม่ไม่ได้", signup.status >= 400, String(signup.status));

if (process.env.SMOKE_OTHER_EMAIL) {
  const other = await login(
    process.env.SMOKE_OTHER_EMAIL,
    readFileSync(process.env.SMOKE_OTHER_PW_FILE, "utf8").trim(),
  );
  const tried = await act(other.cookie, "garages.list");
  check(
    "บัญชีที่ไม่ใช่ผู้ดูแลแพลตฟอร์มถูกปฏิเสธ",
    tried.status === 401 || tried.status === 403,
    `login=${other.status} act=${tried.status}`,
  );
}

const { status, cookie } = await login(adminEmail, pw);
check("ผู้ดูแลล็อกอินได้", status === 200 && cookie.includes("session_token"), String(status));
const me = await fetch(`${base}/api/me`, { headers: { cookie } }).then((r) => r.json());
check("/api/me = ผู้ดูแล", me?.email === adminEmail.toLowerCase());
check(
  "POST ข้ามโดเมน → 403",
  (await act(cookie, "garages.list", {}, "https://evil.example")).status === 403,
);
const list = await act(cookie, "garages.list");
check(
  "รายการอู่",
  list.status === 200 && Array.isArray(list.body.data),
  JSON.stringify(list.body).slice(0, 200),
);
const garages = Array.isArray(list.body.data) ? list.body.data : [];
console.log(
  `  อู่ทั้งหมด ${garages.length}: ${garages.map((g) => `${g.slug}(${g.status}, ใบงาน ${g.jobs})`).join(", ")}`,
);
if (process.env.SMOKE_EXPECT_GARAGE)
  check(
    `เห็นอู่ ${process.env.SMOKE_EXPECT_GARAGE}`,
    garages.some((g) => g.slug === process.env.SMOKE_EXPECT_GARAGE),
  );

const slug = `scratch-${Date.now().toString(36)}`;
const created = await act(cookie, "garage.create", {
  slug,
  name: "อู่ทดลองคอนโซล",
  ownerEmail: "scratch-owner@example.test",
});
const garageId = created.body.garageId;
check("สร้างอู่ทดลอง", created.status === 200 && garageId, JSON.stringify(created.body));
try {
  check(
    "แก้ชื่ออู่",
    (
      await act(cookie, "garage.update", {
        garageId,
        name: "อู่ทดลองคอนโซล (แก้)",
        slug,
        phone: "000",
        address: "",
        taxId: "",
      })
    ).status === 200,
  );
  check(
    "ระงับอู่",
    (await act(cookie, "garage.status", { garageId, status: "suspended" })).status === 200,
  );
  let d = await act(cookie, "garage.detail", { garageId });
  check("สถานะ = suspended", d.body?.garage?.status === "suspended");
  check(
    "เปิดใช้งานอีกครั้ง",
    (await act(cookie, "garage.status", { garageId, status: "active" })).status === 200,
  );
  check(
    "ลบอู่ที่ active ไม่ได้",
    (await act(cookie, "garage.delete", { garageId, confirm: slug })).status === 400,
  );
  check(
    "เพิ่มสมาชิก",
    (
      await act(cookie, "members.set", {
        garageId,
        email: "scratch-mech@example.test",
        role: "mechanic",
        branchId: d.body.branches?.[0]?.branch_id ?? null,
        active: true,
      })
    ).status === 200,
  );
  check(
    "เปลี่ยนบทบาท",
    (
      await act(cookie, "members.set", {
        garageId,
        email: "scratch-mech@example.test",
        role: "advisor",
        branchId: d.body.branches?.[0]?.branch_id ?? null,
        active: true,
      })
    ).status === 200,
  );
  d = await act(cookie, "garage.detail", { garageId });
  const m = (d.body.members || []).find((x) => x.email === "scratch-mech@example.test");
  check("บทบาทใหม่ = advisor", m?.role === "advisor", JSON.stringify(d.body.members));
  const reset = await act(cookie, "members.reset", {
    garageId,
    email: "scratch-mech@example.test",
  });
  check("รีเซ็ตการเข้าถึง", reset.status === 200, JSON.stringify(reset));
  check(
    "ลบสมาชิก",
    (await act(cookie, "members.remove", { garageId, email: "scratch-mech@example.test" }))
      .status === 200,
  );
  const snap = await act(cookie, "snapshots.create", { garageId, note: "smoke" });
  check("สำรองข้อมูล", snap.status === 200 && snap.body.snapshotId);
  // สำรองรูปเบื้องหลัง: ชุดแรกเสร็จ (อู่ใหม่ไม่มีรูป) และชุดที่สองไม่เพิ่มพื้นที่
  const waitPhotos = async (snapshotId) => {
    for (let i = 0; i < 40; i += 1) {
      const l = await act(cookie, "snapshots.list", { garageId });
      const row = (l.body.snapshots || []).find((x) => x.snapshot_id === snapshotId);
      if (row?.photos && row.photos.status !== "running") return { row, store: l.body.photoStore };
      await new Promise((r) => setTimeout(r, 500));
    }
    return {};
  };
  const p1 = await waitPhotos(snap.body.snapshotId);
  check("สำรองรูปชุดแรกเสร็จ", p1.row?.photos?.status === "done", JSON.stringify(p1.row?.photos));
  const snap2 = await act(cookie, "snapshots.create", { garageId, note: "smoke-2" });
  const p2 = await waitPhotos(snap2.body.snapshotId);
  check("สำรองรูปรอบสองไม่เพิ่มรูปใหม่", p2.row?.photos?.newFiles === 0 && p2.row?.photos?.newBytes === 0, JSON.stringify(p2.row?.photos));
  check("คอนโซลแสดงพื้นที่รูปสำรอง", typeof p2.store?.bytes === "number" && typeof p2.store?.files === "number", JSON.stringify(p2.store));
  check("สำรองรูปต่ออีกครั้งได้", (await act(cookie, "snapshots.photos", { garageId, snapshotId: snap.body.snapshotId })).status === 200);
  check("ชุดสำรองที่ไม่มีอยู่สำรองรูปไม่ได้", (await act(cookie, "snapshots.photos", { garageId, snapshotId: "00000000-0000-4000-8000-000000000000" })).status === 400);
  const rs = await act(cookie, "snapshots.restore", { garageId, snapshotId: snap2.body.snapshotId, confirm: slug });
  check("กู้คืนพร้อมรูป", rs.status === 200 && rs.body.photos?.hasBackup === true, JSON.stringify(rs.body));
  check("กู้คืนต้องพิมพ์ slug ให้ตรง", (await act(cookie, "snapshots.restore", { garageId, snapshotId: snap2.body.snapshotId, confirm: "wrong" })).status === 400);
  // จำนวนรูปสูงสุดต่อใบงาน
  const lim0 = await act(cookie, "limits.get", { garageId });
  check("จำนวนรูปเริ่มต้น 20/40", lim0.body.limits?.doc === 20 && lim0.body.limits?.damage === 40, JSON.stringify(lim0.body));
  const lim1 = await act(cookie, "limits.set", { garageId, doc: 25, damage: 60 });
  check("คอนโซลตั้งจำนวนรูป", lim1.status === 200 && lim1.body.limits?.doc === 25 && lim1.body.limits?.damage === 60, JSON.stringify(lim1.body));
  check("จำนวนรูป 0 ไม่ผ่าน", (await act(cookie, "limits.set", { garageId, doc: 0, damage: 10 })).status === 400);
  check("จำนวนรูป 501 ไม่ผ่าน", (await act(cookie, "limits.set", { garageId, doc: 10, damage: 501 })).status === 400);
  d = await act(cookie, "garage.detail", { garageId });
  check("รายละเอียดอู่แสดงจำนวนรูป", d.body.limits?.doc === 25 && d.body.photoStore, JSON.stringify(d.body.limits));
  const exp = await act(cookie, "garage.export", { garageId });
  check("ส่งออก JSON", exp.status === 200 && exp.body.doc && exp.body.filename?.startsWith(slug));
  check(
    "อ่านประวัติ",
    (
      await act(cookie, "history.read", {
        garageId,
        from: new Date(Date.now() - 86400000).toISOString(),
        to: new Date(Date.now() + 60000).toISOString(),
      })
    ).status === 200,
  );
} finally {
  await act(cookie, "garage.status", { garageId, status: "suspended" });
  check(
    "ต้องพิมพ์ชื่อย่อให้ตรงก่อนลบ",
    (await act(cookie, "garage.delete", { garageId, confirm: "wrong" })).status === 400,
  );
  const del = await act(cookie, "garage.delete", { garageId, confirm: slug });
  check("ลบอู่ทดลอง (เก็บกวาด)", del.status === 200, JSON.stringify(del.body));
}
const after = await act(cookie, "garages.list");
check("อู่ทดลองหายแล้ว", !after.body.data.some((g) => g.garage_id === garageId));
check("จำนวนอู่เท่าเดิม", after.body.data.length === garages.length);
const audit = await act(cookie, "audit.read", {});
const actions = (audit.body.entries || [])
  .filter((e) => e.garageId === garageId || e.garageSlug === slug)
  .map((e) => e.action);
console.log(`  audit: ${[...new Set(actions)].join(", ")}`);
check(
  "audit ครบ",
  [
    "garage.create",
    "garage.update",
    "garage.status",
    "member.set",
    "member.remove",
    "snapshot.create",
    "garage.photo_limits",
    "garage.export",
    "garage.delete",
  ].every((a) => actions.includes(a)),
  JSON.stringify(actions),
);
check(
  "audit บันทึกการล็อกอิน",
  (audit.body.entries || []).some((e) => e.action === "console.login"),
);
console.log(`ผล: ผ่าน ${ok} ไม่ผ่าน ${bad}`);
process.exit(bad ? 1 : 0);
