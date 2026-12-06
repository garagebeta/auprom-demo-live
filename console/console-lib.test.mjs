import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACTIONS,
  InputError,
  downloadName,
  emailAllowed,
  garagePrefix,
  garageSidePath,
  parseAdminEmails,
  reassignSeat,
  sameOrigin,
  securityHeaders,
} from "./console-lib.mjs";

const G = "2fb81131-caaa-42a2-a47b-7c71590a8951";

test("allowlist: parsed lower-case, invalid dropped, empty = nobody", () => {
  const list = parseAdminEmails(" A@x.test, bad, b@y.test  a@x.test");
  assert.deepEqual(list, ["a@x.test", "b@y.test"]);
  assert.equal(emailAllowed(list, "A@X.TEST"), true);
  assert.equal(emailAllowed(list, "c@x.test"), false);
  assert.equal(emailAllowed(parseAdminEmails(""), "a@x.test"), false);
  assert.equal(emailAllowed(list, ""), false);
});

test("unknown actions are not in the table; prototype keys are not actions", () => {
  assert.equal(Object.hasOwn(ACTIONS, "toString"), false);
  assert.equal(Object.hasOwn(ACTIONS, "__proto__"), false);
  assert.equal(Object.hasOwn(ACTIONS, "garage.create"), true);
});

test("inputs are validated", () => {
  assert.throws(
    () => ACTIONS["garage.create"]({ slug: "Bad Slug", name: "x", ownerEmail: "a@x.test" }),
    InputError,
  );
  assert.throws(
    () => ACTIONS["garage.create"]({ slug: "ok-slug", name: "", ownerEmail: "a@x.test" }),
    InputError,
  );
  assert.throws(
    () => ACTIONS["garage.create"]({ slug: "ok-slug", name: "x", ownerEmail: "nope" }),
    InputError,
  );
  assert.deepEqual(
    ACTIONS["garage.create"]({ slug: "OK-Slug", name: " อู่  ทดสอบ ", ownerEmail: "A@X.test" }),
    { slug: "ok-slug", name: "อู่ ทดสอบ", ownerEmail: "a@x.test" },
  );
  assert.throws(() => ACTIONS["garage.status"]({ garageId: G, status: "deleted" }), InputError);
  assert.throws(
    () => ACTIONS["members.set"]({ garageId: G, email: "a@x.test", role: "boss" }),
    InputError,
  );
  assert.throws(
    () => ACTIONS["members.set"]({ garageId: "x'; drop table", email: "a@x.test", role: "owner" }),
    InputError,
  );
  assert.equal(
    ACTIONS["members.set"]({ garageId: G, email: "a@x.test", role: "mechanic" }).active,
    true,
  );
  assert.throws(() => ACTIONS["garage.delete"]({ garageId: G, confirm: "" }), InputError);
  assert.throws(
    () => ACTIONS["history.read"]({ garageId: G, from: "2026-12-05", to: "2026-12-01" }),
    InputError,
  );
  assert.throws(
    () => ACTIONS["history.read"]({ garageId: G, from: "2024-01-01", to: "2026-12-01" }),
    InputError,
  );
  assert.equal(ACTIONS["audit.read"]({}).garageId, null);
});

test("CSRF: only the console origin may change things", () => {
  const o = "https://console.example.test";
  assert.equal(sameOrigin(o, undefined, o), true);
  assert.equal(sameOrigin("https://evil.test", undefined, o), false);
  assert.equal(sameOrigin(undefined, `${o}/x`, o), true);
  assert.equal(sameOrigin(undefined, "https://evil.test/x", o), false);
  assert.equal(sameOrigin(undefined, undefined, o), false);
  assert.equal(sameOrigin(o, undefined, ""), false);
});

test("headers keep the console out of search engines and frames", () => {
  const hdr = securityHeaders();
  assert.match(hdr["x-robots-tag"], /noindex/);
  assert.equal(hdr["x-frame-options"], "DENY");
  assert.match(hdr["content-security-policy"], /frame-ancestors 'none'/);
  assert.doesNotMatch(hdr["content-security-policy"], /unsafe-inline/);
});

test("garage side files stay inside the garage folder", () => {
  assert.equal(garageSidePath(G, "device-seats.json"), `garages/${G}/device-seats.json`);
  assert.throws(() => garageSidePath(G, "../x.json"), InputError);
  assert.throws(() => garageSidePath("../../etc", "a.json"), InputError);
  assert.equal(garagePrefix(G.toUpperCase()), `garages/${G}/`);
});

test("device seat reassignment (ported from the old Developer page)", () => {
  const seats = [{ ip: "1.1.1.1", deviceId: "d1", name: "เก่า", nick: "", at: "x" }];
  const access = [{ ip: "1.1.1.1", at: "x", who: "เก่า", deviceId: "d1" }];
  const out = reassignSeat(
    seats,
    access,
    { ip: "1.1.1.1", deviceId: "d1", name: "ช่างเอ", nick: "แท็บเล็ต" },
    new Set(["ช่างเอ"]),
    "now",
  );
  assert.equal(out.seats.length, 1);
  assert.equal(out.seats[0].name, "ช่างเอ");
  assert.equal(out.access[0].who, "ช่างเอ (แท็บเล็ต)");
  assert.throws(
    () =>
      reassignSeat(
        seats,
        access,
        { ip: "1.1.1.1", deviceId: "", name: "คนนอก", nick: "" },
        new Set(["ช่างเอ"]),
      ),
    InputError,
  );
  const added = reassignSeat(
    [],
    [],
    { ip: "2.2.2.2", deviceId: "", name: "ช่างเอ", nick: "" },
    new Set(["ช่างเอ"]),
    "now",
  );
  assert.equal(added.seats[0].deviceId, "ip:2.2.2.2");
});

test("download names are safe", () => {
  assert.equal(
    downloadName("demo-garage/../x", "export", new Date("2026-12-06T01:02:03Z")),
    "demo-garagex-export-20261206010203.json",
  );
  assert.equal(
    downloadName("", "snapshot", new Date("2026-12-06T01:02:03Z")),
    "garage-snapshot-20261206010203.json",
  );
});

test("photo backup and photo limit actions validate their input", () => {
  for (const a of ["snapshots.photos", "limits.get", "limits.set"]) assert.equal(Object.hasOwn(ACTIONS, a), true, a);
  assert.deepEqual(ACTIONS["limits.set"]({ garageId: G, doc: "20", damage: 40 }), { garageId: G, doc: 20, damage: 40 });
  for (const bad of [0, 501, -1, 1.5, "x", null]) {
    assert.throws(() => ACTIONS["limits.set"]({ garageId: G, doc: bad, damage: 40 }), InputError, String(bad));
    assert.throws(() => ACTIONS["limits.set"]({ garageId: G, doc: 20, damage: bad }), InputError, String(bad));
  }
  assert.throws(() => ACTIONS["limits.get"]({ garageId: "nope" }), InputError);
  assert.throws(() => ACTIONS["snapshots.photos"]({ garageId: G, snapshotId: "nope" }), InputError);
  assert.equal(ACTIONS["snapshots.photos"]({ garageId: G, snapshotId: G }).snapshotId, G);
});
