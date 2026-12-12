import { test } from "node:test";
import assert from "node:assert/strict";
import { seesJobCost } from "../access.ts";
import {
  assertCan,
  canWriteGarage,
  canSaveJob,
  assertCanAddStaff,
  assertCanStock,
  assertPlatformAdmin,
  assertSameGarage,
  garageCookieSetting,
  isPlatformAdmin,
  keepStoredStock,
  normalizeEmail,
  normalizeSlug,
  parsePlatformAdmins,
  redactStock,
  stockAccess,
  acctAccess,
  booksAccess,
  storageFolderFor,
  withGarageMembership,
  can,
  canReadJob,
  dbSessionSettings,
  garageIdFromOwnerKey,
  garageStorageFolder,
  isCrewOnly,
  parseDirectory,
  requestedGarageFrom,
  resolveActiveGarage,
  ROLE_GROUPS,
  scopeOwnerToGarage,
  selectableGarages,
  TenantError,
  tenantOwnerKey,
  type Role,
  type TenantDirectory,
} from "./tenant.ts";

const GA = "11111111-1111-4111-8111-111111111111";
const GB = "22222222-2222-4222-8222-222222222222";
const GC = "33333333-3333-4333-8333-333333333333";
const B1 = "aaaaaaaa-0000-4000-8000-00000000000a";
const B2 = "bbbbbbbb-0000-4000-8000-00000000000b";
const ME = "cccccccc-0000-4000-8000-00000000000c";

function headers(map: Record<string, string>) {
  return { get: (name: string) => map[name.toLowerCase()] ?? null };
}

const multi: TenantDirectory = {
  memberships: [
    { garageId: GA, branchId: null, role: "advisor", active: true },
    { garageId: GB, branchId: null, role: "owner", active: true },
  ],
  garages: [
    { garageId: GA, slug: "a", name: "อู่ ก", status: "active" },
    { garageId: GB, slug: "b", name: "อู่ ข", status: "active" },
  ],
};

test("one owner, several garages: each request picks exactly one garage the user belongs to", () => {
  assert.deepEqual(resolveActiveGarage(multi, GA), { ok: true, garageId: GA, source: "requested" });
  assert.deepEqual(resolveActiveGarage(multi, GB), { ok: true, garageId: GB, source: "requested" });
  const none = resolveActiveGarage(multi);
  assert.equal(none.ok, false);
  assert.equal(!none.ok && none.reason, "choose");
  assert.deepEqual(selectableGarages(multi).map((g) => g.slug), ["a", "b"]);
});

test("a requested garage the user is not a member of is refused, never swapped for another", () => {
  const r = resolveActiveGarage(multi, GC, GA);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.reason, "not-member");
  assert.equal(resolveActiveGarage(multi, "not-a-uuid").ok, false);
});

test("remembered garage is used only while still a member; single garage is picked automatically", () => {
  assert.deepEqual(resolveActiveGarage(multi, null, GB), { ok: true, garageId: GB, source: "remembered" });
  assert.equal(resolveActiveGarage(multi, null, GC).ok, false);
  const one: TenantDirectory = { memberships: [multi.memberships[0]], garages: [] };
  assert.deepEqual(resolveActiveGarage(one), { ok: true, garageId: GA, source: "only" });
  assert.equal(resolveActiveGarage({ memberships: [], garages: [] }).ok, false);
});

test("suspended garages and inactive memberships are not selectable", () => {
  const dir: TenantDirectory = {
    memberships: [
      { garageId: GA, branchId: null, role: "owner", active: true },
      { garageId: GB, branchId: null, role: "owner", active: false },
    ],
    garages: [{ garageId: GA, slug: "a", name: "a", status: "suspended" }],
  };
  assert.equal(resolveActiveGarage(dir, GA).ok, false);
  assert.equal(resolveActiveGarage(dir, GB).ok, false);
  assert.equal(can(dir, GA, null, "read"), false);
});

test("role groups match the database policies", () => {
  assert.equal(can(multi, GA, null, "read"), true);
  assert.equal(can(multi, GA, null, "write"), true);
  assert.equal(can(multi, GA, null, "money"), false, "advisor cannot record money");
  assert.equal(can(multi, GA, null, "money_read"), true);
  assert.equal(can(multi, GA, null, "admin"), false);
  assert.equal(can(multi, GB, null, "owner"), true);
  assert.equal(can(multi, GC, null, "read"), false, "no access to a garage without membership");
  assert.deepEqual([...ROLE_GROUPS.write].sort(), ["accountant", "advisor", "creator", "manager", "owner"]);
});

test("viewer is truly read-only", () => {
  const dir: TenantDirectory = { memberships: [{ garageId: GA, branchId: null, role: "viewer", active: true }], garages: [] };
  assert.equal(can(dir, GA, null, "read"), true);
  for (const action of ["write", "qc", "money", "admin", "owner"] as const) assert.equal(can(dir, GA, null, action), false, action);
  assert.throws(() => assertCan(dir, GA, null, "write"), (e) => e instanceof TenantError && e.code === "forbidden");
});

test("branch-limited membership only covers its own branch, garage-wide data is shared", () => {
  const dir: TenantDirectory = { memberships: [{ garageId: GA, branchId: B2, role: "manager", active: true }], garages: [] };
  assert.equal(can(dir, GA, B2, "write"), true);
  assert.equal(can(dir, GA, B1, "write"), false);
  assert.equal(can(dir, GA, B1, "read"), false);
  assert.equal(can(dir, GA, null, "read"), true, "customers are garage-wide");
});

test("mechanics only read jobs assigned to them", () => {
  const dir: TenantDirectory = { memberships: [{ garageId: GA, branchId: null, role: "mechanic", active: true }], garages: [] };
  assert.equal(isCrewOnly(dir, GA), true);
  assert.equal(canReadJob(dir, ME, { garageId: GA, branchId: B1, assignedUserIds: [ME] }), true);
  assert.equal(canReadJob(dir, ME, { garageId: GA, branchId: B1, assignedUserIds: [] }), false);
  assert.equal(canReadJob(dir, ME, { garageId: GB, branchId: B1, assignedUserIds: [ME] }), false, "never across garages");
  assert.equal(can(dir, GA, null, "write"), false);
  const both: TenantDirectory = { memberships: [...dir.memberships, { garageId: GA, branchId: null, role: "advisor", active: true }], garages: [] };
  assert.equal(isCrewOnly(both, GA), false);
  assert.equal(canReadJob(both, ME, { garageId: GA, branchId: B1, assignedUserIds: [] }), true);
});

test("assertSameGarage rejects any row from another garage", () => {
  assert.doesNotThrow(() => assertSameGarage([{ garageId: GA }, { garageId: GA }], GA));
  assert.throws(() => assertSameGarage([{ garageId: GA }, { garageId: GB }], GA), (e) => e instanceof TenantError && e.code === "cross-tenant");
  assert.throws(() => assertSameGarage([{ garageId: null }], GA));
});

test("parseDirectory drops malformed or over-privileged rows", () => {
  const dir = parseDirectory({
    memberships: [
      { garageId: GA, role: "owner" },
      { garageId: GA, role: "owner", branchId: B1 },
      { garageId: GA, role: "superadmin" },
      { garageId: "x", role: "viewer" },
      { garageId: GB, role: "viewer", branchId: "bad" },
      { garageId: GB, role: "viewer", active: false },
    ],
    garages: [{ garageId: GA, slug: "a", name: "A", status: "weird" }],
  });
  assert.ok(dir);
  assert.deepEqual(dir.memberships, [
    { garageId: GA, branchId: null, role: "owner", active: true },
    { garageId: GB, branchId: null, role: "viewer", active: false },
  ]);
  assert.equal(dir.garages[0].status, "active");
  assert.equal(parseDirectory(null), null);
  assert.equal(parseDirectory({}), null);
});

test("owner key and storage folder are per garage", () => {
  assert.equal(tenantOwnerKey(GA), `garage:${GA}`);
  assert.equal(garageIdFromOwnerKey(`garage:${GA}`), GA);
  assert.equal(garageIdFromOwnerKey("email:a@b.c"), null);
  assert.equal(garageStorageFolder(GA), `garages/${GA}`);
  assert.throws(() => garageStorageFolder("../other"));
  assert.throws(() => tenantOwnerKey("x"));
});

test("dbSessionSettings scopes a server transaction to one user and one garage", () => {
  const s = dbSessionSettings(ME, GA);
  assert.match(s.sql, /set_config\('request\.jwt\.claims', \$1, true\)/);
  assert.match(s.sql, /set_config\('app\.garage_id', \$2, true\)/);
  assert.deepEqual(JSON.parse(s.params[0]), { sub: ME, role: "authenticated" });
  assert.equal(s.params[1], GA);
  assert.throws(() => dbSessionSettings(ME, "'; drop table x; --"));
});

test("requested garage comes from the header first, then the cookie", () => {
  assert.deepEqual(requestedGarageFrom(headers({ "x-garage-id": GA, cookie: `a=1; auprom_garage=${GB}` })), { requested: GA, remembered: GB });
  assert.deepEqual(requestedGarageFrom(headers({ cookie: `auprom_garage=${GB}` })), { requested: null, remembered: GB });
  assert.deepEqual(requestedGarageFrom(headers({})), { requested: null, remembered: null });
});

test("scopeOwnerToGarage: legacy owners unchanged, tenant owners get a per-garage key, outsiders refused", () => {
  const base = { ownerKey: "email:owner@example.test", userId: "u1", email: "owner@example.test" };
  assert.equal(scopeOwnerToGarage(base, null, headers({ "x-garage-id": GA })), base);
  const scoped = scopeOwnerToGarage(base, multi, headers({ "x-garage-id": GB }));
  assert.equal(scoped.ownerKey, `garage:${GB}`);
  assert.equal(scoped.garageId, GB);
  assert.throws(() => scopeOwnerToGarage(base, multi, headers({ "x-garage-id": GC })), (e) => e instanceof TenantError && e.code === "choose-garage");
  assert.throws(() => scopeOwnerToGarage(base, multi, null), /เลือกอู่/);
  assert.throws(() => scopeOwnerToGarage(base, { memberships: [], garages: [] }, null), /ไม่มีสิทธิ์/);
});

// ───────── สต็อก: ช่างห้ามแตะเด็ดขาด (อ่านและเขียน) ─────────
const dirOf = (role: Role): TenantDirectory => ({
  memberships: [{ garageId: GA, branchId: null, role, active: true }],
  garages: [{ garageId: GA, slug: "a", name: "อู่ ก", status: "active" }],
});

test("stock: owner, manager and advisor (clerk) read+write; viewer, creator, accountant, QC read only; mechanics/contractors nothing", () => {
  const expected: Record<string, [boolean, boolean]> = {
    owner: [true, true],
    manager: [true, true],
    advisor: [true, true],
    viewer: [true, false],
    mechanic: [false, false],
    contractor: [false, false],
    creator: [true, false],
    accountant: [true, false],
    qc_inspector: [true, false],
  };
  for (const [role, [r, w]] of Object.entries(expected)) {
    const a = stockAccess(dirOf(role as never), GA);
    assert.deepEqual([role, a.read, a.write], [role, r, w]);
  }
});

test("stock: legacy mode (no permission file) keeps everything as before", () => {
  assert.deepEqual(stockAccess(null, null), { read: true, write: true });
  assert.deepEqual(stockAccess(null, GA), { read: true, write: true });
  assertCanStock(null, null, "write");
});

test("stock: a mechanic with no other role is refused on read and write; a mechanic who is also a clerk is allowed", () => {
  const mech = dirOf("mechanic");
  assert.throws(() => assertCanStock(mech, GA, "read"), TenantError);
  assert.throws(() => assertCanStock(mech, GA, "write"), TenantError);
  const both: TenantDirectory = {
    ...mech,
    memberships: [...mech.memberships, { garageId: GA, branchId: null, role: "advisor", active: true }],
  };
  assertCanStock(both, GA, "write");
  // สิทธิ์ในอู่อื่นไม่ช่วยอู่นี้
  const other: TenantDirectory = { ...mech, memberships: [{ garageId: GB, branchId: null, role: "owner", active: true }] };
  assert.throws(() => assertCanStock(other, GA, "read"), TenantError);
});

test("stock: redaction removes items and moves for a mechanic; keeps them for stock roles", () => {
  const shop = { name: "x", stockItems: [{ id: "i1" }], stockMoves: [{ id: "m1" }] };
  const none = redactStock(shop, stockAccess(dirOf("mechanic"), GA));
  assert.deepEqual([none.stockItems, none.stockMoves], [[], []]);
  assert.equal(none.name, "x");
  assert.equal(redactStock(shop, stockAccess(dirOf("advisor"), GA)), shop);
  assert.equal(redactStock(shop, stockAccess(dirOf("viewer"), GA)), shop);
  for (const role of ["creator", "accountant", "qc_inspector"] as const) assert.equal(redactStock(shop, stockAccess(dirOf(role), GA)), shop, role);
  assert.deepEqual(redactStock(shop, stockAccess(dirOf("contractor"), GA)).stockItems, []);
});

test("stock: a writer without stock rights (e.g. accountant) can never change or wipe the stored stock", () => {
  const stored = { stockItems: [{ id: "i1" }], stockMoves: [{ id: "m1" }] };
  const attempts = [
    { name: "n", stockItems: [], stockMoves: [] },
    { name: "n", stockItems: [{ id: "evil" }], stockMoves: [{ id: "evil" }] },
    { name: "n" },
  ];
  for (const role of ["accountant", "creator", "qc_inspector", "mechanic", "viewer"] as const) {
    for (const next of attempts) {
      const out = keepStoredStock(next, stored, stockAccess(dirOf(role), GA));
      assert.deepEqual(out.stockItems, stored.stockItems, role);
      assert.deepEqual(out.stockMoves, stored.stockMoves, role);
      assert.equal(out.name, "n");
    }
  }
  // ผู้มีสิทธิ์เขียนสต็อกบันทึกได้ตามที่ส่งมา
  const w = { name: "n", stockItems: [{ id: "new" }], stockMoves: [] };
  assert.equal(keepStoredStock(w, stored, stockAccess(dirOf("advisor"), GA)), w);
  // ไม่มีของเดิมเลย = ไม่ให้ผู้ไม่มีสิทธิ์สร้างสต็อกขึ้นมาเอง
  const fresh = keepStoredStock({ name: "n", stockItems: [{ id: "evil" }] }, undefined, stockAccess(dirOf("mechanic"), GA));
  assert.equal(fresh.stockItems, undefined);
});

test("stock: ROLE_GROUPS stock groups match the database role lists", () => {
  assert.deepEqual([...ROLE_GROUPS.stock], ["owner", "manager", "advisor"]);
  assert.deepEqual([...ROLE_GROUPS.stock_read], ["owner", "manager", "advisor", "viewer", "creator", "accountant", "qc_inspector"]);
});

// ───────── ผู้ดูแลแพลตฟอร์ม: เฉพาะเจ้าของระบบและพีทสร้างอู่ได้ ─────────
test("platform admins: parse is strict and fail-closed", () => {
  assert.deepEqual(parsePlatformAdmins({ emails: ["Owner@Example.test", "peer@example.test", "bad", 5, "owner@example.test"] }), [
    "owner@example.test",
    "peer@example.test",
  ]);
  assert.deepEqual(parsePlatformAdmins(["a@b.co"]), ["a@b.co"]);
  assert.deepEqual(parsePlatformAdmins(null), []);
  assert.deepEqual(parsePlatformAdmins("owner@example.test"), []);
  assert.deepEqual(parsePlatformAdmins({ emails: "x" }), []);
});

test("platform admins: only listed emails may create garages; everyone else, including garage owners, is refused", () => {
  const admins = ["owner@example.test", "peer@example.test"];
  assert.equal(isPlatformAdmin(admins, " OWNER@example.test "), true);
  assert.equal(isPlatformAdmin(admins, "garage-owner@example.test"), false);
  assert.equal(isPlatformAdmin(admins, null), false);
  assert.equal(isPlatformAdmin([], "owner@example.test"), false);
  assertPlatformAdmin(admins, "peer@example.test");
  assert.throws(() => assertPlatformAdmin(admins, "garage-owner@example.test"), TenantError);
  assert.throws(() => assertPlatformAdmin(admins, undefined), TenantError);
});

test("garage creation input is normalised: slug and email", () => {
  assert.equal(normalizeSlug("My-Garage-1"), "my-garage-1");
  for (const bad of ["", "-a", "a-", "a b", "a/b", "../x", "x".repeat(41), 7]) assert.equal(normalizeSlug(bad), null, String(bad));
  assert.equal(normalizeEmail(" A@B.CO "), "a@b.co");
  assert.equal(normalizeEmail("nope"), null);
});

test("owners add staff only in their own garage and cannot mint owners; other roles cannot add anyone", () => {
  assertCanAddStaff(dirOf("owner"), GA, "mechanic");
  assert.throws(() => assertCanAddStaff(dirOf("owner"), GA, "owner"), TenantError);
  assert.throws(() => assertCanAddStaff(dirOf("owner"), GB, "mechanic"), TenantError);
  for (const role of ["manager", "creator", "advisor", "mechanic", "viewer", "accountant"] as const) {
    assert.throws(() => assertCanAddStaff(dirOf(role), GA, "viewer"), TenantError, role);
  }
});

test("withGarageMembership adds a garage and an owner membership without duplicating or touching others", () => {
  const ref = { garageId: GC, slug: "c", name: "อู่ ค", status: "active" as const };
  const first = withGarageMembership(null, ref, { branchId: null, role: "owner", active: true });
  assert.equal(first.garages.length, 1);
  const again = withGarageMembership(first, { ...ref, name: "อู่ ค ใหม่" }, { branchId: null, role: "owner", active: true });
  assert.equal(again.memberships.length, 1);
  assert.equal(again.garages[0].name, "อู่ ค ใหม่");
  const more = withGarageMembership(multi, ref, { branchId: null, role: "mechanic", active: true });
  assert.equal(more.memberships.length, 3);
  assert.deepEqual(more.memberships.slice(0, 2), multi.memberships);
  // รายชื่อที่สร้างต้องอ่านกลับผ่าน parseDirectory ได้
  assert.deepEqual(parseDirectory(JSON.parse(JSON.stringify(more))), more);
});

// ───────── เลือกอู่หลังล็อกอิน (โดเมนเดียว) และที่เก็บไฟล์ ─────────
test("garage picker: cookie is HttpOnly/Secure, only for a valid garage id, and never grants access by itself", () => {
  const c = garageCookieSetting(GA);
  assert.equal(c.name, "auprom_garage");
  assert.equal(c.value, GA);
  assert.equal(c.options.httpOnly, true);
  assert.equal(c.options.secure, true);
  assert.throws(() => garageCookieSetting("not-a-uuid"), TenantError);
  // cookie ของอู่ที่ไม่ได้เป็นสมาชิก (ปลอมมา) ถูกข้าม ไม่ได้สิทธิ์
  assert.equal(resolveActiveGarage(multi, null, GC).ok, false);
  const h = requestedGarageFrom(headers({ cookie: `a=1; auprom_garage=${GC}; b=2` }));
  assert.deepEqual(h, { requested: null, remembered: GC });
});

test("storage folder: multi-garage keys map to garages/<id> (where the media copy script puts files); legacy keys stay", () => {
  const legacy = (k: string) => `shops/${k}`;
  assert.equal(storageFolderFor(tenantOwnerKey(GA), legacy), `garages/${GA}`);
  assert.equal(storageFolderFor("email:x@y.z", legacy), "shops/email:x@y.z");
  assert.equal(storageFolderFor("garage:not-a-uuid", legacy), "shops/garage:not-a-uuid");
});

test("canWriteGarage: เจ้าของ/เสมียน/QC บันทึกได้ ; ช่าง ผู้รับเหมา ผู้ชมบันทึกไม่ได้", () => {
  const roles = ["owner", "manager", "creator", "accountant", "advisor", "qc_inspector"] as const;
  for (const role of roles) assert.equal(canWriteGarage(dirOf(role), GA), true, role);
  for (const role of ["mechanic", "contractor", "viewer"] as const) {
    assert.equal(canWriteGarage(dirOf(role), GA), false, role);
    assert.throws(() => assertCan(dirOf(role), GA, null, "write"));
  }
});

test("canSaveJob: ทุกบทบาทรวมช่าง/ผู้รับเหมาบันทึกใบงานได้ ; viewer ไม่ได้ ; ช่าง/ผู้รับเหมายังไม่เห็นสต็อก", () => {
  for (const role of ["owner", "manager", "creator", "accountant", "advisor", "qc_inspector", "mechanic", "contractor"] as const) {
    assert.equal(canSaveJob(dirOf(role), GA), true, role);
  }
  assert.equal(canSaveJob(dirOf("viewer"), GA), false);
  assert.throws(() => assertCan(dirOf("viewer"), GA, null, "job_save"));
  for (const role of ["mechanic", "contractor"] as const) {
    assert.deepEqual(stockAccess(dirOf(role), GA), { read: false, write: false }, role);
    assert.equal(canWriteGarage(dirOf(role), GA), false, role);
  }
  assert.deepEqual(stockAccess(dirOf("viewer"), GA), { read: true, write: false });
});

test("acctAccess: ช่าง/ผู้รับเหมา/ผู้ตรวจ QC ไม่เห็นบัญชี ; viewer อ่านอย่างเดียว ; ตั้งค่าภาษีเฉพาะเจ้าของ ; โหมดเดิมปิด", () => {
  const exp: Record<string, [boolean, boolean, boolean]> = {
    owner: [true, true, true],
    manager: [true, true, false],
    creator: [true, true, false],
    accountant: [true, true, false],
    advisor: [true, true, false],
    viewer: [true, false, false],
    qc_inspector: [false, false, false],
    mechanic: [false, false, false],
    contractor: [false, false, false],
  };
  for (const [role, [read, issue, owner]] of Object.entries(exp)) {
    assert.deepEqual(acctAccess(dirOf(role as never), GA), { read, issue, owner }, role);
  }
  assert.deepEqual(acctAccess(null, GA), { read: false, issue: false, owner: false });
  assert.deepEqual(acctAccess(dirOf("owner"), null), { read: false, issue: false, owner: false });
});

test("booksAccess: สมุดบัญชีเห็นได้เฉพาะเจ้าของ ผู้จัดการ และบัญชี ; โหมดเดิมเห็นได้", () => {
  for (const role of ["owner", "manager", "accountant"] as const) assert.equal(booksAccess(dirOf(role), GA), true, role);
  for (const role of ["creator", "advisor", "viewer", "qc_inspector", "mechanic", "contractor"] as const) {
    assert.equal(booksAccess(dirOf(role), GA), false, role);
  }
  assert.equal(booksAccess(null, GA), true);
  assert.equal(booksAccess(dirOf("owner"), null), true);
});

test("seesJobCost: ต้นทุนบนใบงานใช้สิทธิ์สมุดบัญชีในโหมดหลายอู่ และโหมดเดิมเห็นได้", () => {
  assert.equal(seesJobCost({ tenant: true, booksRead: true }), true);
  assert.equal(seesJobCost({ tenant: true, booksRead: false }), false);
  assert.equal(seesJobCost({ tenant: true }), false);
  assert.equal(seesJobCost({ tenant: false, booksRead: false }), true);
  assert.equal(seesJobCost({ tenant: false }), true);
});
