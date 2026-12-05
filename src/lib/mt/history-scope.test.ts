import assert from "node:assert/strict";
import { test } from "node:test";
import { historyScope, runHistoryScope, setHistoryActorHint } from "./history-scope.ts";

test("นอก scope: ตั้งผู้แก้ไม่มีผล และไม่ error", () => {
  setHistoryActorHint({ staffName: "ก" });
  assert.equal(historyScope(), undefined);
});

test("ใน scope: handler ตั้งผู้แก้ แล้ว writeBlob (ที่เรียกลึกลงไปแบบ async) อ่านได้", async () => {
  const got = await runHistoryScope(async () => {
    await Promise.resolve();
    setHistoryActorHint({ staffName: "ช่างสมชาย", deviceLabel: "แท็บเล็ต" });
    await new Promise((r) => setTimeout(r, 5));
    return historyScope()?.actorHint;
  });
  assert.deepEqual(got, { staffName: "ช่างสมชาย", deviceLabel: "แท็บเล็ต" });
});

test("สอง scope พร้อมกันไม่ปนกัน", async () => {
  const run = (name: string, ms: number) =>
    runHistoryScope(async () => {
      setHistoryActorHint({ staffName: name });
      await new Promise((r) => setTimeout(r, ms));
      return historyScope()?.actorHint?.staffName;
    });
  const [a, b] = await Promise.all([run("A", 20), run("B", 5)]);
  assert.deepEqual([a, b], ["A", "B"]);
});
