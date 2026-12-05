// DEMO GUARD (auprom-demo-live): the demo must have NO path to the live system's data or accounts.
// Fails if any external-storage URL/key, live project id, service-role reference, hard-coded live secret or real
// address of the live system appears anywhere in the repository (generated/vendor folders excluded).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { execSync } from "node:child_process";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const SKIP = new Set([
  "node_modules",
  ".git",
  ".output",
  ".vercel",
  ".tanstack",
  ".nitro",
  "dist",
  ".data",
]);
const TEXT =
  /\.(m?[jt]sx?|json|sql|md|css|html|ya?ml|toml|sh|txt|svg)$|^[^.]+$|^\.[a-z]+rc$|^\.gitignore$/i;

function* files(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (TEXT.test(name)) yield path;
  }
}

// Built from pieces so this file does not match itself.
const j = (...p) => p.join("");
// Schema/migration SQL, its docs and its two helper scripts legitimately name the database vendor and the
// service role (they describe grants). Only those two generic words are allowed there; project ids, keys,
// real addresses and names stay forbidden everywhere.
const SCHEMA_PATHS = /^(supabase|docs)\/|^scripts\/(gen|test)-schema-(v2|mt)\.sh$|^scripts\/mt-import-sql(\.test)?\.mjs$|^scripts\/local-mt-demo\.sh$/;
const SCHEMA_WORDS = new Set([j("supa", "base"), j("service", "_role")]);
const FORBIDDEN = [
  [j("supa", "base"), "i", "external storage provider reference"],
  [j("sb_", "secret_"), "", "secret API key"],
  [j("sb_", "publishable_"), "", "publishable API key"],
  [j("service", "_role"), "i", "service-role reference"],
  [j("bqolodviwj", "lfdnpwrglb"), "i", "live data project id"],
  [j("eqprcsxrnb", "rqluwomlye"), "i", "other project id"],
  [j("uprom", "-garage"), "i", "live storage bucket name"],
  [j("form", "submit\\.co"), "i", "outside form-mail service"],
  [j("nonglove", "ice@"), "i", "real e-mail address"],
  [j("carprovider", "7@"), "i", "real e-mail address"],
  [j("euro", "pa"), "i", "real company name"],
  [j("ยูโร", "ป้า"), "", "real company name"],
  [j("โห", "น่ง"), "", "real staff name"],
  [j("พี่", "บัง"), "", "real staff name"],
  [j("อั๋", "น"), "", "real staff name"],
  [j("eyJ[A-Za-z0-9_-]{10,}\\.", "eyJ[A-Za-z0-9_-]{10,}\\."), "", "JWT"],
  [j("-----BEGIN ", "[A-Z ]*PRIVATE KEY"), "", "private key"],
];

test("no reference to the live system's storage, projects, keys or real addresses", () => {
  const hits = [];
  for (const path of files(root)) {
    const rel = relative(root, path);
    if (rel === "package-lock.json" || rel === "scripts/demo-guard.test.mjs") continue;
    const text = readFileSync(path, "utf8");
    for (const [pattern, flags, what] of FORBIDDEN) {
      if (SCHEMA_PATHS.test(rel) && SCHEMA_WORDS.has(pattern)) continue;
      if (new RegExp(pattern, flags).test(text)) hits.push(`${rel}: ${what}`);
    }
  }
  assert.deepEqual(hits, []);
});

test("no live data or secrets files are committed", () => {
  // Local runs create .data/ (PGlite + auth secret); it must stay ignored, never tracked.
  const ignore = readFileSync(join(root, ".gitignore"), "utf8").split("\n");
  for (const name of [
    ".data/",
    "backup/",
    "artifacts/",
    "screenshots/",
    "attachments/",
    ".env",
    "garage*.json",
  ]) {
    assert.ok(ignore.includes(name), `.gitignore must list ${name}`);
  }
  let tracked = [];
  try {
    tracked = execSync("git ls-files", { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
  } catch {
    tracked = [...files(root)].map((p) => relative(root, p));
  }
  const bad = tracked.filter((p) =>
    /^(\.data|backup|artifacts|screenshots|attachments|\.vercel)\/|(^|\/)\.env(\.|$)|garage[^/]*\.json$|auth-secret/i.test(
      p,
    ),
  );
  assert.deepEqual(bad, []);
});

test("object storage is the database adapter (no network client)", () => {
  const core = readFileSync(join(root, "src/lib/object-storage-core.ts"), "utf8");
  const server = readFileSync(join(root, "src/lib/object-storage.server.ts"), "utf8");
  for (const text of [core, server]) {
    assert.doesNotMatch(text, /\bfetch\s*\(|https?:\/\//);
  }
  assert.match(core, /demo_objects/);
});

test("the developer page password and preview client secret are not built in", () => {
  const dev = readFileSync(join(root, "src/lib/dev.server.ts"), "utf8");
  assert.match(dev, /const DEV_PASSWORD = process\.env\.DEV_PASSWORD/);
  const preview = readFileSync(join(root, "src/lib/auth/preview.ts"), "utf8");
  assert.match(preview, /PREVIEW_CLIENT_SECRET = process\.env\./);
});
