// คอนโซลผู้ดูแลแพลตฟอร์ม (เว็บ Developer แยกจากแอปอู่) — ฟังก์ชันล้วน ไม่มี I/O (ทดสอบด้วย node --test)
export const ROLES = [
  "owner",
  "manager",
  "creator",
  "accountant",
  "advisor",
  "qc_inspector",
  "mechanic",
  "contractor",
  "viewer",
];
export const GARAGE_STATUSES = ["active", "suspended", "closed"];
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;

/** รายชื่ออีเมลที่เข้าคอนโซลได้ (env CONSOLE_ADMIN_EMAILS คั่นด้วย , ) — ว่าง = ไม่มีใครเข้าได้ (fail-closed) */
export function parseAdminEmails(raw) {
  return [
    ...new Set(
      String(raw || "")
        .split(/[,\s]+/)
        .map((e) => e.trim().toLowerCase())
        .filter((e) => EMAIL_RE.test(e)),
    ),
  ];
}

export function emailAllowed(list, email) {
  const e = String(email || "")
    .trim()
    .toLowerCase();
  return Boolean(e) && list.includes(e);
}

export function cleanEmail(value) {
  const e = String(value ?? "")
    .trim()
    .toLowerCase();
  if (!EMAIL_RE.test(e) || e.length > 200) throw new InputError("อีเมลไม่ถูกต้อง");
  return e;
}

export class InputError extends Error {}

function str(value, max, label, { required = false } = {}) {
  const s = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (required && !s) throw new InputError(`ต้องกรอก${label}`);
  if (s.length > max) throw new InputError(`${label}ยาวเกินไป`);
  return s;
}

function uuid(value, label = "รหัส") {
  const s = String(value ?? "").trim();
  if (!UUID_RE.test(s)) throw new InputError(`${label}ไม่ถูกต้อง`);
  return s.toLowerCase();
}

function slug(value) {
  const s = String(value ?? "")
    .trim()
    .toLowerCase();
  if (!SLUG_RE.test(s)) throw new InputError("ชื่อย่อ (slug) ต้องเป็น a-z 0-9 และ - ยาว 2-41 ตัว");
  return s;
}

function intRange(value, min, max, label) {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isInteger(n) || n < min || n > max)
    throw new InputError(`${label}ต้องเป็นเลข ${min}–${max}`);
  return n;
}

function isoDate(value, label) {
  const s = String(value ?? "").trim();
  const t = Date.parse(s);
  if (!s || Number.isNaN(t)) throw new InputError(`${label}ไม่ถูกต้อง`);
  return new Date(t).toISOString();
}

/**
 * ตรวจ/แปลง input ของแต่ละ action — action ที่ไม่รู้จัก = ปฏิเสธ
 * destructive: ต้องส่ง confirm ตรงกับ slug (ตรวจซ้ำในฐานข้อมูล)
 */
export const ACTIONS = {
  "garages.list": () => ({}),
  "garage.create": (b) => ({
    slug: slug(b.slug),
    name: str(b.name, 120, "ชื่ออู่", { required: true }),
    ownerEmail: cleanEmail(b.ownerEmail),
  }),
  "garage.update": (b) => ({
    garageId: uuid(b.garageId, "อู่"),
    name: str(b.name, 120, "ชื่ออู่", { required: true }),
    slug: slug(b.slug),
    phone: str(b.phone, 60, "เบอร์โทร"),
    address: str(b.address, 400, "ที่อยู่"),
    taxId: str(b.taxId, 40, "เลขภาษี"),
  }),
  "garage.status": (b) => {
    const status = String(b.status ?? "");
    if (!GARAGE_STATUSES.includes(status)) throw new InputError("สถานะไม่ถูกต้อง");
    return { garageId: uuid(b.garageId, "อู่"), status };
  },
  "garage.delete": (b) => ({
    garageId: uuid(b.garageId, "อู่"),
    confirm: str(b.confirm, 60, "คำยืนยัน", { required: true }),
  }),
  "garage.detail": (b) => ({ garageId: uuid(b.garageId, "อู่") }),
  "garage.export": (b) => ({ garageId: uuid(b.garageId, "อู่") }),
  "members.set": (b) => {
    const role = String(b.role ?? "");
    if (!ROLES.includes(role)) throw new InputError("บทบาทไม่ถูกต้อง");
    return {
      garageId: uuid(b.garageId, "อู่"),
      email: cleanEmail(b.email),
      role,
      branchId: b.branchId ? uuid(b.branchId, "สาขา") : null,
      active: b.active !== false,
    };
  },
  "members.remove": (b) => ({ garageId: uuid(b.garageId, "อู่"), email: cleanEmail(b.email) }),
  "members.reset": (b) => ({ garageId: uuid(b.garageId, "อู่"), email: cleanEmail(b.email) }),
  "history.read": (b) => {
    const from = isoDate(b.from, "วันเริ่ม");
    const to = isoDate(b.to, "วันสิ้นสุด");
    if (Date.parse(to) <= Date.parse(from)) throw new InputError("ช่วงวันไม่ถูกต้อง");
    if (Date.parse(to) - Date.parse(from) > 400 * 86400000)
      throw new InputError("เลือกช่วงไม่เกิน 400 วัน");
    return { garageId: uuid(b.garageId, "อู่"), from, to };
  },
  "audit.read": (b) => ({ garageId: b.garageId ? uuid(b.garageId, "อู่") : null }),
  "snapshots.list": (b) => ({ garageId: uuid(b.garageId, "อู่") }),
  "snapshots.create": (b) => ({
    garageId: uuid(b.garageId, "อู่"),
    note: str(b.note, 160, "หมายเหตุ"),
  }),
  "snapshots.photos": (b) => ({
    garageId: uuid(b.garageId, "อู่"),
    snapshotId: uuid(b.snapshotId, "ชุดสำรอง"),
  }),
  "limits.get": (b) => ({ garageId: uuid(b.garageId, "อู่") }),
  "limits.set": (b) => ({
    garageId: uuid(b.garageId, "อู่"),
    doc: intRange(b.doc, 1, 500, "จำนวนรูปเอกสาร"),
    damage: intRange(b.damage, 1, 500, "จำนวนรูปความเสียหาย"),
  }),
  "snapshots.download": (b) => ({
    garageId: uuid(b.garageId, "อู่"),
    snapshotId: uuid(b.snapshotId, "ชุดสำรอง"),
  }),
  "snapshots.restore": (b) => ({
    garageId: uuid(b.garageId, "อู่"),
    snapshotId: uuid(b.snapshotId, "ชุดสำรอง"),
    confirm: str(b.confirm, 60, "คำยืนยัน", { required: true }),
  }),
  "devices.list": (b) => ({ garageId: uuid(b.garageId, "อู่") }),
  "devices.assign": (b) => ({
    garageId: uuid(b.garageId, "อู่"),
    ip: str(b.ip, 64, "IP", { required: true }),
    deviceId: str(b.deviceId, 80, "รหัสเครื่อง"),
    name: str(b.name, 80, "ชื่อพนักงาน", { required: true }),
    nick: str(b.nick, 80, "ชื่อเล่นเครื่อง"),
  }),
  "advice.list": (b) => ({ garageId: uuid(b.garageId, "อู่") }),
  "advice.decide": (b) => {
    const status = String(b.status ?? "");
    if (status !== "approved" && status !== "rejected") throw new InputError("สถานะไม่ถูกต้อง");
    return {
      garageId: uuid(b.garageId, "อู่"),
      text: str(b.text, 400, "ข้อความ", { required: true }),
      status,
    };
  },
  "advice.ask": (b) => ({ garageId: uuid(b.garageId, "อู่") }),
  "signups.list": () => ({}),
  "admins.list": () => ({}),
};

/** ป้องกัน CSRF: คำขอเปลี่ยนข้อมูลต้องมาจาก origin ของคอนโซลเอง */
export function sameOrigin(originHeader, refererHeader, consoleOrigin) {
  const want = String(consoleOrigin || "").replace(/\/+$/, "");
  if (!want) return false;
  if (originHeader) return originHeader.replace(/\/+$/, "") === want;
  if (refererHeader) {
    try {
      return new URL(refererHeader).origin === want;
    } catch {
      return false;
    }
  }
  return false;
}

export function securityHeaders() {
  return {
    "x-robots-tag": "noindex, nofollow, noarchive",
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cache-control": "no-store",
    "permissions-policy": "camera=(), microphone=(), geolocation=()",
    "content-security-policy":
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    "strict-transport-security": "max-age=31536000",
  };
}

/** ไฟล์ข้างอู่ (เก็บใน demo_objects) — garages/<id>/<name> เท่านั้น ห้ามหลุดโฟลเดอร์ */
export function garageSidePath(garageId, name) {
  const id = uuid(garageId, "อู่");
  if (!/^[a-z0-9-]+\.json$/.test(name)) throw new InputError("ชื่อไฟล์ไม่ถูกต้อง");
  return `garages/${id}/${name}`;
}

export function garagePrefix(garageId) {
  return `garages/${uuid(garageId, "อู่")}/`;
}

/** แก้ชื่อเครื่องตาม IP/รหัสเครื่อง (พอร์ตจากเมนู Developer เดิม) */
export function reassignSeat(seats, access, input, allowedNames, now = new Date().toISOString()) {
  const staff = input.name.trim();
  if (!allowedNames.has(staff)) throw new InputError("ไม่มีชื่อนี้ในรายชื่ออู่");
  const mark = input.deviceId.trim();
  const host = input.ip.trim();
  const label = input.nick.trim();
  let found = false;
  const next = seats.map((row) => {
    const same = mark ? row.deviceId === mark : row.ip === host;
    if (!same) return row;
    found = true;
    return {
      ...row,
      ip: host || row.ip,
      deviceId: mark || row.deviceId,
      name: staff,
      nick: label,
      at: now,
    };
  });
  const outSeats = found
    ? next
    : [
        { ip: host, deviceId: mark || `ip:${host}`, name: staff, nick: label, at: now },
        ...seats,
      ].slice(0, 200);
  const who = label ? `${staff} (${label})` : staff;
  let hit = false;
  const patched = access.map((row) => {
    const same =
      (mark && row.deviceId === mark) ||
      (row.ip === host && (!mark || !row.deviceId || row.deviceId === mark));
    if (!same) return row;
    hit = true;
    return { ...row, who, ip: host, deviceId: mark || row.deviceId, at: now };
  });
  const outAccess = (
    hit ? patched : [{ ip: host, at: now, who, ...(mark ? { deviceId: mark } : {}) }, ...access]
  ).slice(0, 200);
  return { seats: outSeats, access: outAccess, who };
}

export function adviceKey(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** ชื่อไฟล์ดาวน์โหลดที่ปลอดภัย */
export function downloadName(slugValue, kind, at = new Date()) {
  const s =
    String(slugValue || "garage")
      .replace(/[^a-z0-9-]/g, "")
      .slice(0, 41) || "garage";
  const stamp = at.toISOString().slice(0, 19).replace(/[-:T]/g, "");
  return `${s}-${kind}-${stamp}.json`;
}
