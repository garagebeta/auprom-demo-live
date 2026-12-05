#!/usr/bin/env node
// สร้างข้อมูลสมมติ "รูปร่างเดียวกับ garage.json ของระบบจริง" (ทุกชนิดรายการที่ระบบจริงมี) ในปริมาณใกล้เคียงอู่จริง
// ใช้ซ้อมการย้ายข้อมูล (import → reconcile → คัดลอกรูป) โดยไม่มีข้อมูลจริงแม้แต่ชิ้นเดียว: ชื่อ/เบอร์/ทะเบียนเป็นของปลอมทั้งหมด
// กำหนดค่าเริ่มต้นด้วย seed → ผลซ้ำได้ทุกครั้ง
// ใช้: node scripts/gen-shaped-fixture.mjs --out ./.shaped --owner-key email:shaped-owner@example.test [--jobs 80] [--seed 7]
//  ผลลัพธ์เป็นโฟลเดอร์หน้าตาเหมือนที่เก็บไฟล์: shops/<ownerKey>/garage.json, history/<เดือน>/<id>.json, device-seats.json, media/<id>.txt
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirStorage, shopFolder, sourceMediaPath } from "./mt-migration-lib.mjs";

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildShapedFixture({ seed = 7, jobs: jobCount = 80, customers: custCount = 60, stockItems: itemCount = 40, ownerKey = "email:shaped-owner@example.test" } = {}) {
  const rand = rng(seed);
  const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
  const pick = (list) => list[int(0, list.length - 1)];
  const pad = (n, w = 3) => String(n).padStart(w, "0");
  const iso = (day, hour = 9) => new Date(Date.UTC(2026, 10, 1 + (day % 28), hour - 7, int(0, 59))).toISOString();
  const media = {}; // id → dataUrl
  const legacyMedia = {}; // id → dataUrl (อยู่ในคีย์เก่า)
  const mediaRef = (legacy = false) => {
    const body = `data:image/jpeg;base64,${Buffer.from(`synthetic-photo-${seed}-${Object.keys(media).length + Object.keys(legacyMedia).length}-${Math.floor(rand() * 1e9)}`.repeat(4)).toString("base64")}`;
    const id = createHash("sha256").update(body).digest("hex").slice(0, 20);
    (legacy ? legacyMedia : media)[id] = body;
    return `media:${id}`;
  };
  const sharedRefs = [mediaRef(), mediaRef()];

  const staff = {
    owners: ["เจ้าของตัวอย่าง"],
    managers: ["ผู้จัดการตัวอย่าง"],
    creators: ["ผู้สร้างตัวอย่าง 1", "ผู้สร้างตัวอย่าง 2"],
    accountants: ["บัญชีตัวอย่าง"],
    advisors: ["เสมียนตัวอย่าง ก", "เสมียนตัวอย่าง ข", "เสมียนตัวอย่าง ค"],
    qcInspectors: ["ตรวจ QC ตัวอย่าง"],
    mechanics: ["ช่างตัวอย่าง 1", "ช่างตัวอย่าง 2", "ช่างตัวอย่าง 3", "ช่างตัวอย่าง 4"],
    contractors: ["ผู้รับเหมาตัวอย่าง 1", "ผู้รับเหมาตัวอย่าง 2"],
  };
  const insurers = ["ประกันตัวอย่าง A", "ประกันตัวอย่าง B", "ประกันตัวอย่าง C", "ประกันตัวอย่าง D"];
  const customers = Array.from({ length: custCount }, (_, i) => ({
    id: `cu_${pad(i, 4)}`,
    name: `ลูกค้าตัวอย่าง ${pad(i + 1)}`,
    phone: `08${pad(int(10000000, 99999999), 8)}`,
    lineId: i % 3 === 0 ? `line_sample_${i}` : "",
    email: i % 5 === 0 ? `cust${i}@example.test` : "",
    address: i % 2 === 0 ? `${int(1, 200)} หมู่ ${int(1, 9)} ถนนตัวอย่าง (ข้อมูลสมมติ)` : "",
    notes: i % 7 === 0 ? "หมายเหตุตัวอย่าง" : "",
    createdAt: iso(i),
    ...(i % 4 === 0 ? { taxId: `0000000${pad(i, 6)}` } : {}),
  }));
  const stockItems = Array.from({ length: itemCount }, (_, i) => ({
    id: `si_${pad(i, 3)}`,
    name: `อะไหล่ตัวอย่าง ${pad(i + 1)}`,
    sku: i % 6 === 5 ? "" : `SKU-${pad(i, 3)}`,
    unit: pick(["ชิ้น", "ชุด", "ลิตร", "กระป๋อง"]),
    qty: int(0, 40),
    minQty: int(0, 5),
    cost: int(20, 4000),
    location: `ชั้น ${pick(["A", "B", "C"])}${int(1, 5)}`,
  }));

  const jobs = [];
  const stockMoves = [];
  let moveNo = 0;
  const damageAreas = ["กันชนหน้า", "ฝากระโปรง", "ประตูซ้าย", "ประตูขวา", "บังโคลนหลัง", "ไฟท้าย"];
  for (let i = 0; i < jobCount; i += 1) {
    const insurance = i % 3 !== 0;
    const id = `jb_${pad(i, 4)}`;
    const claims = insurance
      ? Array.from({ length: i % 5 === 0 ? 2 : 1 }, (_, k) => ({
          id: `cl_${pad(i, 4)}_${k}`,
          title: `เคลม ${k + 1}`,
          claimNumber: `CLM-${pad(i, 4)}-${k}`,
          insuranceCompany: insurers[i % insurers.length],
          costParts: int(0, 30000),
          costLabor: int(0, 15000),
          costOther: int(0, 2000),
          costOtherNote: k === 0 ? "ค่าอื่น ๆ" : "",
          quotedPrice: int(5000, 90000),
          discount: int(0, 1000),
          paidAmount: i % 4 === 0 ? int(5000, 90000) : 0,
          paymentStatus: pick(["priced", "claimed", "paid"]),
          paymentDueAt: i % 2 ? "2026-12-20" : "",
          paidAt: i % 4 === 0 ? "2026-12-02" : "",
          approvedAt: "2026-11-25",
          notes: "",
          extras: i % 3 === 1 ? [{ label: "ค่าเพิ่ม", amount: int(100, 900), collectedAt: "" }] : [],
          oldDamages: i % 6 === 1 ? [{ label: "ความเสียหายเดิม", amount: int(100, 900), collectedAt: "" }] : [],
          charges: i % 4 === 1 ? [{ label: "ค่าส่วนต่าง", amount: int(100, 900), collectedAt: "2026-12-01" }] : [],
          damages: [{ id: `cp_${i}_${k}`, name: "ชิ้นส่วนตัวอย่าง", price: int(100, 5000) }],
          album: k === 0 && i % 4 === 0 ? [mediaRef(), sharedRefs[0]] : [],
          damageLevel: pick(["", "A", "B", "C", "D"]),
          source: i % 2 === 0 ? "emcs" : "",
          ...(i % 2 === 0
            ? {
                eclaimNo: `EC${pad(i, 6)}`,
                notifyNo: `NT${pad(i, 6)}`,
                policyNo: `PL${pad(i, 6)}`,
                insuredName: `ผู้เอาประกันตัวอย่าง ${i}`,
                emcsStatus: "อนุมัติ",
                deductible: { garage: 1000, insurer: 500 },
                repairDays: int(2, 20),
                lumps: { garage: { labor: 0, parts: 0, other: 0 }, insurer: { labor: 0, parts: 0, other: 0 } },
                importedAt: iso(i),
              }
            : {}),
          lines: Array.from({ length: int(2, 7) }, (_, n) => ({
            id: `ln_${i}_${k}_${n}`,
            no: n + 1,
            kind: pick(["labor", "part", "other"]),
            partNo: n % 2 ? `P-${int(1000, 9999)}` : "",
            item: `รายการเคลมตัวอย่าง ${n + 1}`,
            qty: int(1, 4),
            fullPrice: int(100, 8000),
            quotedGrade: pick(["", "OEM", "AFT"]),
            quoted: int(100, 8000),
            approvedGrade: pick(["", "OEM", "AFT"]),
            approved: int(100, 8000),
            discountPct: pick([0, 5, 10]),
            supplier: pick(["", "ร้านอะไหล่ตัวอย่าง"]),
            round: "1",
            status: pick(["", "approved"]),
          })),
          comments: i % 5 === 0 ? [{ at: iso(i), by: "เสมียนตัวอย่าง ก", text: "บันทึกตัวอย่าง" }] : [],
        }))
      : [];
    const job = {
      id,
      jobNumber: i === 7 ? `OP-2611-${pad(6, 3)}` : `OP-2611-${pad(i + 1, 3)}`, // ใบที่ 7 ซ้ำเลขกับใบที่ 6 (ข้อมูลจริงมีเลขซ้ำได้)
      plate: `${pick(["กก", "ขข", "คค", "งง"])} ${pad(1000 + i, 4)}`,
      brand: pick(["Toyota", "Honda", "Isuzu", "Mazda"]),
      model: `รุ่นตัวอย่าง ${i % 9}`,
      year: String(2015 + (i % 11)),
      color: pick(["ขาว", "ดำ", "เทา", "แดง"]),
      mileage: String(int(10000, 220000)),
      customerId: i % 17 === 16 ? "" : customers[i % customers.length].id,
      jobType: insurance ? "insurance" : "cash",
      insuranceCompany: insurance ? insurers[i % insurers.length] : "",
      claimNumber: insurance ? `CLM-${pad(i, 4)}-0` : "",
      status: pick(["queued", "received", "inspecting", "waiting_parts", "repairing", "qc", "ready", "delivered", "delivered", "recovered", "cancelled"]),
      receivedAt: iso(i),
      appointmentAt: i % 3 ? "2026-12-10" : "",
      promisedAt: "2026-12-15",
      deliveredAt: i % 4 === 0 ? "2026-12-03" : "",
      advisor: pick(staff.advisors),
      mechanic: pick(staff.mechanics),
      notes: i % 5 === 0 ? "หมายเหตุใบงานตัวอย่าง" : "",
      workLines: Array.from({ length: int(0, 4) }, (_, n) => ({ id: `wl_${i}_${n}`, text: `งานตัวอย่าง ${n + 1}` })),
      damages: Array.from({ length: int(1, 3) }, (_, n) => ({
        id: `dm_${i}_${n}`,
        area: pick(damageAreas),
        areaCustom: "",
        description: `รอยตัวอย่าง ${n + 1}`,
        severity: pick(["A", "B", "C", "D"]),
        supplyShop: n % 2 === 0,
        supplyInsurance: n % 2 === 1,
        partCost: int(0, 6000),
        billKind: pick(["", "labor", "part"]),
        photos: n === 0 && i % 3 === 0 ? [mediaRef(), sharedRefs[1]] : [],
        ...(claims[0] && n === 0 ? { claimId: claims[0].id } : {}),
      })),
      album: i % 2 === 0 ? [mediaRef(), mediaRef(i % 10 === 0), sharedRefs[0]] : [],
      afterAlbum: i % 4 === 0 ? [mediaRef()] : [],
      partsAlbum: i % 6 === 0 ? [mediaRef()] : [],
      driveFolderId: i % 9 === 0 ? `fake-folder-${i}` : undefined,
      claims,
      docs: i % 5 === 0 ? [{ id: `dc_${i}`, kind: pick(["registration", "insurance_policy", "price_sheet", "other"]), name: "เอกสารตัวอย่าง.jpg", mime: "image/jpeg", dataUrl: mediaRef(), createdAt: iso(i) }] : [],
      qcStatus: pick(["pending", "checking", "passed", "rework"]),
      qcBy: i % 3 === 0 ? staff.qcInspectors[0] : "",
      qcAt: i % 3 === 0 ? "2026-12-02" : "",
      qcNotes: "",
      qcItems: [
        { id: `q1_${i}`, label: "สีเรียบ", result: pick(["pending", "ok", "fail"]), note: "" },
        { id: `q2_${i}`, label: "ช่องว่างชิ้นงาน", result: pick(["pending", "ok", "fail"]), note: i % 4 === 0 ? "แก้ซ้ำ" : "" },
      ],
      preQcItems: [{ id: `pq_${i}`, label: "รอยเดิม", result: "ok", note: "" }],
      laborLines: ["knock", "putty", "paint", "polish"].slice(0, int(1, 4)).map((dept) => ({
        dept,
        amount: int(500, 6000),
        days: int(1, 5),
        names: [pick(staff.mechanics), pick(staff.contractors)],
      })),
      partLines: Array.from({ length: int(0, 4) }, (_, n) => ({ id: `pt_${i}_${n}`, name: `อะไหล่ในใบงาน ${n + 1}`, approved: int(100, 5000), bought: int(0, 5000), kind: pick(["", "labor", "part"]) })),
      cashLines: !insurance && i % 2 ? [{ id: `cs_${i}`, name: "งานเงินสดเพิ่ม", approved: int(100, 3000), bought: 0, kind: "" }] : [],
      costParts: int(0, 30000),
      costLabor: int(0, 20000),
      costOther: int(0, 3000),
      costOtherNote: "",
      quotedPrice: int(1000, 90000),
      discount: int(0, 2000),
      paidAmount: i % 3 === 0 ? int(1000, 60000) : 0,
      approvedAmount: insurance ? int(5000, 80000) : 0,
      paidAt: i % 3 === 0 ? "2026-12-02" : "",
      approvedAt: insurance ? "2026-11-26" : "",
      installments: !insurance && i % 4 === 1 ? [{ amount: 3000, dueAt: "2026-12-12", paidAt: "2026-12-12", note: "งวด 1" }, { amount: 3000, dueAt: "2027-01-12", paidAt: "", note: "งวด 2" }] : [],
      charges: i % 8 === 2 ? [{ label: "ค่าลากรถ", amount: 800, collectedAt: "" }] : [],
      moneyPayStatus: pick(["", "due", "paid", "partial"]),
      moneyNote: "",
      createdAt: iso(i),
      updatedAt: iso(i + 1),
      createdBy: { email: "creator@example.test", staffName: staff.creators[0], role: "creator", deviceLabel: "เครื่องตัวอย่าง" },
      vin: i % 10 === 0 ? `VIN${pad(i, 14)}` : "",
      intake: { plateProvince: "กรุงเทพมหานคร", engineNo: `EN${pad(i, 8)}`, signDate: "2026-11-10", fuel: "1/2", belongings: "ไม่มี" },
      invoiceDocs: insurance
        ? { [`insurer:${claims[0].id}`]: { docNo: `INV-${pad(i, 4)}`, title: "ใบแจ้งหนี้ประกัน", billTo: `insurer:${claims[0].id}`, issuedAt: "2026-12-01" } }
        : { customer: { docNo: i % 2 ? `INV-${pad(i, 4)}` : "", title: "ใบแจ้งหนี้ลูกค้า", billTo: "customer", issuedAt: "2026-12-01" } },
      invoiceSkip: i % 11 === 0 ? ["customer"] : [],
      extraInvoices: i % 13 === 0 ? [{ id: `xi_${i}`, title: "ใบแจ้งหนี้เพิ่ม" }] : [],
      quoteHidden: i % 12 === 0,
      quote: i % 2 ? { docNo: `QT-${pad(i, 4)}`, issuedAt: "2026-11-12" } : undefined,
      extraQuotes: i % 7 === 0 ? [{ id: `xq_${i}`, title: "ใบเสนอราคาเพิ่ม" }] : [],
      quotes: i % 7 === 0 ? { [`xq_${i}`]: { docNo: `QX-${pad(i, 4)}` } } : undefined,
    };
    jobs.push(job);
    // สต็อก: รับเข้า/ตัดเข้าใบงาน/ปรับยอด
    if (i % 2 === 0) {
      const item = stockItems[i % stockItems.length];
      stockMoves.push({ id: `mv_${pad(moveNo++, 4)}`, itemId: item.id, kind: "out", qty: int(1, 3), unitCost: item.cost, jobId: id, plate: job.plate, note: "ตัดเข้าใบงาน", at: iso(i, 11) });
    }
  }
  for (const [n, item] of stockItems.entries()) {
    stockMoves.push({ id: `mv_${pad(moveNo++, 4)}`, itemId: item.id, kind: "in", qty: int(5, 30), unitCost: item.cost, jobId: "", plate: "", note: "รับเข้า", at: iso(n) });
    if (n % 5 === 0) stockMoves.push({ id: `mv_${pad(moveNo++, 4)}`, itemId: item.id, kind: "adjust", qty: item.qty, unitCost: item.cost, jobId: "", plate: "", note: "นับสต็อก", at: iso(n, 16) });
  }

  const doc = {
    v: 1,
    ownerKey,
    shop: {
      name: "อู่ตัวอย่างรูปร่างเหมือนระบบจริง",
      phone: "02-000-0000",
      address: "99 ถนนตัวอย่าง (ข้อมูลสมมติ)",
      ...staff,
      insurers,
      brands: ["Toyota", "Honda", "Isuzu", "Mazda", "Nissan"],
      parts: ["กันชนหน้า", "กันชนหลัง", "ไฟหน้า", "ไฟท้าย", "กระจังหน้า"],
      repairQc: ["สีเรียบ", "ช่องว่างชิ้นงาน", "ล้างรถแล้ว"],
      preQc: ["รอยเดิม", "ของมีค่าในรถ"],
      alertLeadDays: 2,
      browserNotify: true,
      showQcBell: true,
      dismissedAlerts: ["a1", "a2"],
      docs: { taxId: "0000000000000", branch: "สำนักงานใหญ่", lineId: "@sample", email: "shop@example.test", bankAccounts: "ธนาคารตัวอย่าง 000-0-00000-0", intakeTerms: "เงื่อนไขตัวอย่าง" },
      stockItems,
      stockMoves,
    },
    customers,
    jobs,
    blacklist: Array.from({ length: 5 }, (_, i) => ({ id: `bl_${i}`, name: `บัญชีดำตัวอย่าง ${i + 1}`, phone: `09${pad(i, 8)}`, plate: `ซซ ${pad(i, 4)}`, notes: "เหตุผลตัวอย่าง", createdAt: iso(i) })),
    savedAt: "2026-12-04T10:00:00.000Z",
  };
  const history = jobs.slice(0, Math.min(jobs.length, 30)).map((job, i) => ({
    id: `h${pad(i, 5)}`,
    at: iso(i, 14),
    jobId: job.id,
    jobNumber: job.jobNumber,
    plate: job.plate,
    advisor: job.advisor,
    crew: [job.mechanic],
    createdByName: staff.creators[0],
    actor: { email: "creator@example.test", staffName: staff.creators[0], role: "creator", deviceLabel: "เครื่องตัวอย่าง", ip: "10.0.0.1" },
    action: pick(["create", "update", "status"]),
    changes: [{ field: "status", label: "สถานะ", from: "queued", to: job.status, kind: "status" }],
  }));
  const deviceSeats = [
    { ip: "10.0.0.1", deviceId: "dev-sample-1", name: staff.creators[0], nick: "เครื่องหน้าร้าน", at: iso(1) },
    { ip: "10.0.0.2", deviceId: "dev-sample-2", name: staff.advisors[0], nick: "แท็บเล็ต", at: iso(2) },
  ];
  return { ownerKey, doc, side: { history, deviceSeats }, media, legacyMedia };
}

/** เขียนเป็นโฟลเดอร์รูปแบบที่เก็บไฟล์จริง (shops/<ownerKey>/...) ; legacyKey = คีย์เก่าที่เก็บรูปบางส่วนไว้ */
export async function writeShapedStorage(root, fixture, { legacyKey = "user:legacy-sample-user" } = {}) {
  const st = dirStorage(root);
  const folder = shopFolder(fixture.ownerKey);
  await st.upload(`${folder}/garage.json`, JSON.stringify(fixture.doc));
  for (const entry of fixture.side.history) {
    const month = entry.at.slice(0, 7);
    await st.upload(`${folder}/history/${month}/${entry.id}.json`, JSON.stringify(entry));
  }
  await st.upload(`${folder}/device-seats.json`, JSON.stringify(fixture.side.deviceSeats));
  for (const [id, body] of Object.entries(fixture.media)) await st.upload(sourceMediaPath(fixture.ownerKey, id), body);
  for (const [id, body] of Object.entries(fixture.legacyMedia)) await st.upload(sourceMediaPath(legacyKey, id), body);
  return { legacyKey };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = {};
  for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
  if (!args.out) {
    console.error("ต้องมี --out <โฟลเดอร์>");
    process.exit(1);
  }
  const fixture = buildShapedFixture({ seed: Number(args.seed ?? 7), jobs: Number(args.jobs ?? 80), ownerKey: args["owner-key"] ?? "email:shaped-owner@example.test" });
  const info = await writeShapedStorage(args.out, fixture);
  console.log(JSON.stringify({ out: args.out, ownerKey: fixture.ownerKey, legacyKey: info.legacyKey, jobs: fixture.doc.jobs.length, media: Object.keys(fixture.media).length, legacyMedia: Object.keys(fixture.legacyMedia).length }));
}
