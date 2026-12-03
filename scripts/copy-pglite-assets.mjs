#!/usr/bin/env node
// DEMO (auprom-demo-live): the node-server build bundles PGlite's JS into .output/server/_libs but not its
// wasm/data files, which it loads from next to the bundle. Copy them there. No-op for other build outputs.
import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const libs = ".output/server/_libs";
const src = "node_modules/@electric-sql/pglite/dist";
if (!existsSync(join(libs, "electric-sql__pglite.mjs"))) {
  console.log("[pglite-assets] no bundled PGlite in .output/server/_libs — nothing to copy");
} else {
  for (const file of ["pglite.data", "pglite.wasm", "initdb.wasm"]) {
    if (existsSync(join(src, file))) copyFileSync(join(src, file), join(libs, file));
  }
  console.log("[pglite-assets] copied PGlite wasm/data next to the server bundle");
}
