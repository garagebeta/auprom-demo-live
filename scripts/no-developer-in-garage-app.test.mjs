// แอปอู่ต้องไม่มีเมนู/หน้า/endpoint Developer อีกต่อไป — ย้ายไปคอนโซลแยก (console/) ที่เข้าได้เฉพาะผู้ดูแลแพลตฟอร์ม
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;
function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (/\.(tsx?|mjs|js)$/.test(name)) yield path;
  }
}

test("no Developer route, page or unlock in the garage app", () => {
  for (const f of [
    "src/routes/dev.tsx",
    "src/routes/sample.tsx",
    "src/lib/dev.ts",
    "src/lib/dev.server.ts",
    "src/lib/dev-unlock.ts",
    "src/components/dev-subnav.tsx",
    "src/lib/dev-log.ts",
  ]) {
    assert.equal(existsSync(join(root, f)), false, `${f} must not exist`);
  }
  const tree = readFileSync(join(root, "src/routeTree.gen.ts"), "utf8");
  assert.doesNotMatch(tree, /['"]\/dev['"]|['"]\/sample['"]/);
});

test("no garage-app source references developer functions", () => {
  const hits = [];
  for (const path of walk(join(root, "src"))) {
    const rel = relative(root, path);
    if (rel === "src/routeTree.gen.ts") continue;
    const text = readFileSync(path, "utf8");
    for (const re of [
      /devUnlock|DEV_PASSWORD|unlockDev|assertDev|devInspect|devPublishVersion|devRestoreVersion|devAdvise|devSetDevice/,
      /@\/lib\/dev(\.server|-unlock|-log)?["']/,
      /to=["']\/dev["']|to: ["']\/dev["']/,
      /createBackupFn|restoreBackupFn|downloadBackupFn|createGarageFn/, /เมนู Developer/,
      /from ["'][./]*console\//,
    ]) {
      if (re.test(text)) hits.push(`${rel}: ${re}`);
    }
  }
  assert.deepEqual(hits, []);
});

test("the console is a separate server that the garage app never bundles", () => {
  const server = readFileSync(join(root, "console/server.mjs"), "utf8");
  assert.match(server, /disableSignUp: true/);
  assert.match(server, /platform_garage_stats|is_platform_admin/);
  assert.match(server, /sameOrigin\(/);
  const vite = readFileSync(join(root, "vite.config.ts"), "utf8");
  assert.doesNotMatch(vite, /console\//);
});
