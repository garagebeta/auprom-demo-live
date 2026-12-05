# ทดสอบ schema หลายอู่

- `fixtures/garage-a.json`, `garage-b.json`, `side-a.json` — garage.json สมมติ (ข้อมูลไม่จริงทั้งหมด) อู่ A มีเลขงานซ้ำ 1 ใบ
- `remote_smoke_auprom_mt_test.sql` — ชุดทดสอบสั้นสำหรับ schema `auprom_mt_test` บนฐานทดสอบที่เจ้าของอนุมัติ
  สร้างใหม่ด้วย `python3 scripts/gen-remote-test-mt.py` ล้างข้อมูลทดสอบทั้งหมดก่อนจบ
- ชุดหลักรันในเครื่อง: `bash scripts/test-schema-mt.sh` (ดู docs/multi-tenant-design.md)
- ชุดสั้นบนฐานทดสอบรอบล่าสุด: 34/34 (รวมช่างห้ามแตะสต็อก, ผู้ที่ไม่ใช่ผู้ดูแลแพลตฟอร์มสร้างอู่ไม่ได้, ตรวจเทียบ garage.json กับแถวที่ import) แล้วลบข้อมูลทดสอบหมด
- ชุดหลักมีหมวด 9 ซ้อมย้ายด้วยข้อมูลสังเคราะห์รูปร่างระบบจริง (`scripts/gen-shaped-fixture.mjs`) — ขั้นตอนจริงอยู่ `docs/multi-tenant-migration-runbook.md`
