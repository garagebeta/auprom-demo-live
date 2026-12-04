import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assertCan,
  assertSameGarage,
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
