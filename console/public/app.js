// คอนโซลผู้ดูแลระบบ อู่พร้อม — หน้าเว็บ (ไม่มี innerHTML กับข้อมูล: ใช้ textContent เสมอ)
"use strict";
const ROLE_LABEL = {
  owner: "เจ้าของ",
  manager: "ผู้จัดการ",
  creator: "ผู้สร้าง",
  accountant: "บัญชี",
  advisor: "ที่ปรึกษาบริการ/เสมียน",
  qc_inspector: "QC",
  mechanic: "ช่าง",
  contractor: "ผู้รับเหมา",
  viewer: "ดูอย่างเดียว",
};
const STATUS_LABEL = { active: "เปิดใช้งาน", suspended: "ระงับ", closed: "ปิดถาวร" };
const app = document.getElementById("app");
const whoEl = document.getElementById("who");
let me = null;
let tab = "garages";
let currentGarage = null;

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

function toast(msg, err = false) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.className = `toast show${err ? " err" : ""}`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.className = "toast"), err ? 6000 : 3000);
}

const fmtDate = (v) =>
  v
    ? new Date(v).toLocaleString("th-TH", {
        timeZone: "Asia/Bangkok",
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "-";
const fmtBytes = (n) => {
  const v = Number(n) || 0;
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)} GB`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)} MB`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(0)} KB`;
  return `${v} B`;
};
const badge = (s) => h("span", { class: `badge ${s}` }, STATUS_LABEL[s] || s);

async function api(action, data = {}) {
  const r = await fetch("/api/action", {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ action, ...data }),
  });
  const body = await r.json().catch(() => ({}));
  if (r.status === 401) {
    me = null;
    render();
    throw new Error("หมดเวลา กรุณาล็อกอินใหม่");
  }
  if (!r.ok) throw new Error(body.error || "ทำรายการไม่สำเร็จ");
  return body;
}

async function run(btn, fn, okMsg) {
  if (btn) btn.disabled = true;
  try {
    const out = await fn();
    if (okMsg) toast(okMsg);
    return out;
  } catch (e) {
    toast(e.message || "ผิดพลาด", true);
    return undefined;
  } finally {
    if (btn) btn.disabled = false;
  }
}

function download(filename, doc) {
  const blob = new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" });
  const a = h("a", { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

function form(fields, onSubmit, submitLabel, cls = "primary") {
  const inputs = {};
  const btn = h("button", { type: "submit", class: cls }, submitLabel);
  const el = h(
    "form",
    {
      class: "grid g2",
      onsubmit: (e) => {
        e.preventDefault();
        const values = Object.fromEntries(
          Object.entries(inputs).map(([k, i]) => [k, i.type === "checkbox" ? i.checked : i.value]),
        );
        onSubmit(values, btn);
      },
    },
    fields.map((f) => {
      let input;
      if (f.options)
        input = h(
          "select",
          { name: f.name },
          f.options.map(([v, l]) => h("option", { value: v, selected: v === f.value }, l)),
        );
      else
        input = h("input", {
          name: f.name,
          type: f.type || "text",
          value: f.value ?? "",
          required: f.required,
          placeholder: f.placeholder,
          autocomplete: f.autocomplete || "off",
        });
      inputs[f.name] = input;
      return h("label", {}, f.label, input);
    }),
    h("div", { class: "row" }, btn),
  );
  return el;
}

// ───────── ล็อกอิน ─────────
function renderLogin() {
  whoEl.replaceChildren();
  app.replaceChildren(
    h(
      "div",
      { class: "card login" },
      h("h2", {}, "เข้าสู่คอนโซลผู้ดูแลระบบ"),
      h(
        "p",
        { class: "muted small" },
        "เฉพาะผู้ดูแลแพลตฟอร์มเท่านั้น ใช้อีเมลและรหัสผ่านเดียวกับที่ล็อกอินแอปอู่",
      ),
      form(
        [
          {
            name: "email",
            label: "อีเมล",
            type: "email",
            required: true,
            autocomplete: "username",
          },
          {
            name: "password",
            label: "รหัสผ่าน",
            type: "password",
            required: true,
            autocomplete: "current-password",
          },
        ],
        (v, btn) =>
          run(btn, async () => {
            const r = await fetch("/api/auth/sign-in/email", {
              method: "POST",
              headers: { "content-type": "application/json" },
              credentials: "same-origin",
              body: JSON.stringify({ email: v.email, password: v.password }),
            });
            const body = await r.json().catch(() => ({}));
            if (!r.ok)
              throw new Error(
                r.status === 429
                  ? "ลองผิดหลายครั้ง รอสักครู่แล้วลองใหม่"
                  : body.message || "เข้าสู่ระบบไม่สำเร็จ",
              );
            await boot();
          }),
        "เข้าสู่ระบบ",
      ),
    ),
  );
}

async function logout() {
  await fetch("/api/auth/sign-out", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: "{}",
  }).catch(() => undefined);
  me = null;
  render();
}

// ───────── หน้าหลัก ─────────
function render() {
  if (!me) return renderLogin();
  whoEl.replaceChildren(h("span", {}, me.email), h("button", { onclick: logout }, "ออกจากระบบ"));
  const tabs = [
    ["garages", "อู่ทั้งหมด"],
    ["audit", "บันทึกการทำงาน"],
    ["signups", "คำขอสมัคร"],
    ["admins", "ผู้ดูแลระบบ"],
  ];
  const body = h("div", {});
  app.replaceChildren(
    h(
      "nav",
      { class: "tabs" },
      tabs.map(([k, l]) =>
        h(
          "button",
          {
            class: tab === k && !currentGarage ? "on" : "",
            onclick: () => {
              tab = k;
              currentGarage = null;
              render();
            },
          },
          l,
        ),
      ),
    ),
    body,
  );
  if (currentGarage) return renderGarage(body, currentGarage);
  if (tab === "garages") return renderGarages(body);
  if (tab === "audit") return renderAudit(body, null);
  if (tab === "signups") return renderSignups(body);
  if (tab === "admins") return renderAdmins(body);
}

async function renderGarages(body) {
  body.replaceChildren(h("p", { class: "muted" }, "กำลังโหลดรายชื่ออู่…"));
  const out = await run(null, () => api("garages.list"));
  if (!out) return;
  const rows = out.data || [];
  const sum = (k) => rows.reduce((a, r) => a + Number(r[k] || 0), 0);
  body.replaceChildren(
    h(
      "div",
      { class: "card" },
      h("h2", {}, `อู่ทั้งหมด (${rows.length})`),
      h(
        "p",
        { class: "muted small" },
        `รวม ใบงาน ${sum("jobs")} · ลูกค้า ${sum("customers")} · รูป ${sum("photos")} · ที่เก็บไฟล์ ${fmtBytes(rows.reduce((a, r) => a + Number(r.storage?.bytes || 0), 0))} · รูปสำรอง ${fmtBytes(rows.reduce((a, r) => a + Number(r.photoBackup?.bytes || 0), 0))}`,
      ),
      h(
        "div",
        { class: "scroll" },
        h(
          "table",
          {},
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              [
                "อู่",
                "สถานะ",
                "ใบงาน",
                "ลูกค้า",
                "พนักงาน",
                "บัญชีผู้ใช้",
                "รูป",
                "ที่เก็บไฟล์",
                "รูปสำรอง",
                "ประวัติ",
                "ใช้งานล่าสุด",
                "",
              ].map((t) => h("th", {}, t)),
            ),
          ),
          h(
            "tbody",
            {},
            rows.map((r) =>
              h(
                "tr",
                {},
                h(
                  "td",
                  {},
                  h("strong", {}, r.name),
                  h(
                    "div",
                    { class: "muted small" },
                    `${r.slug}${r.from_legacy ? " · ย้ายจากระบบเดิม" : ""}`,
                  ),
                ),
                h("td", {}, badge(r.status)),
                h("td", { class: "num" }, r.jobs),
                h("td", { class: "num" }, r.customers),
                h("td", { class: "num" }, r.staff),
                h("td", { class: "num" }, r.members),
                h("td", { class: "num" }, r.photos),
                h("td", { class: "num" }, fmtBytes(r.storage?.bytes)),
                h("td", { class: "num" }, fmtBytes(r.photoBackup?.bytes)),
                h("td", { class: "num" }, r.history),
                h("td", { class: "small" }, fmtDate(r.last_activity)),
                h(
                  "td",
                  {},
                  h(
                    "button",
                    {
                      class: "primary",
                      onclick: () => {
                        currentGarage = r.garage_id;
                        render();
                      },
                    },
                    "จัดการ",
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
    h(
      "div",
      { class: "card" },
      h("h2", {}, "สร้างอู่ใหม่"),
      h(
        "p",
        { class: "muted small" },
        "ผู้ดูแลไม่ได้สิทธิ์ในอู่ที่สร้างให้คนอื่น เจ้าของอู่คืออีเมลที่ระบุ (ใช้ล็อกอินแอปอู่)",
      ),
      form(
        [
          { name: "name", label: "ชื่ออู่", required: true },
          { name: "slug", label: "ชื่อย่อ (a-z 0-9 -)", required: true },
          { name: "ownerEmail", label: "อีเมลเจ้าของอู่", type: "email", required: true },
        ],
        (v, btn) =>
          run(
            btn,
            async () => {
              await api("garage.create", v);
              render();
            },
            "สร้างอู่แล้ว",
          ),
        "สร้างอู่",
      ),
    ),
  );
}

// สถานะ/ขนาดการสำรองรูปของชุดสำรองหนึ่งชุด (รูปใหม่ที่เพิ่มรอบนี้ / ใช้ร่วมกับรอบก่อน)
let pollTimer = null;
function photoCell(s, garageId, run, api, reload) {
  const p = s.photos;
  if (!p) {
    return h("span", { class: "muted" }, "ไม่มีรูปสำรอง (สำรองก่อนเริ่มสำรองรูป)");
  }
  if (p.status === "running") {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      if (currentGarage === garageId) reload();
    }, 3000);
    return h("span", {}, `กำลังสำรองรูป… (${p.refs} รูป)`);
  }
  if (p.status === "done") {
    return h(
      "span",
      {},
      `รูปทั้งหมด ${p.refs} · ใหม่ ${p.newFiles} (+${fmtBytes(p.newBytes)}) · ใช้ร่วม ${p.reusedFiles}${p.missing ? ` · หาไม่พบ ${p.missing}` : ""}`,
    );
  }
  return h(
    "span",
    {},
    h(
      "span",
      { class: "muted" },
      p.status === "failed" ? `ไม่สำเร็จ${p.error ? `: ${p.error}` : ""} ` : "ถูกขัดจังหวะ ",
    ),
    h(
      "button",
      {
        class: "link",
        onclick: (e) =>
          run(
            e.target,
            async () => {
              await api("snapshots.photos", { garageId, snapshotId: s.snapshot_id });
              reload();
            },
            "เริ่มสำรองรูปต่อแล้ว",
          ),
      },
      "สำรองรูปต่อ",
    ),
  );
}

async function renderGarage(body, garageId) {
  clearTimeout(pollTimer);
  body.replaceChildren(h("p", { class: "muted" }, "กำลังโหลดข้อมูลอู่…"));
  const d = await run(null, () => api("garage.detail", { garageId }));
  if (!d) return;
  const g = d.garage;
  const reload = () => renderGarage(body, garageId);
  const branchOptions = [
    ["", "ทุกสาขา"],
    ...d.branches.map((b) => [b.branch_id, `${b.code} ${b.name}`]),
  ];
  const roleOptions = Object.entries(ROLE_LABEL);

  const membersTable = h(
    "table",
    {},
    h(
      "thead",
      {},
      h(
        "tr",
        {},
        ["อีเมล", "บทบาท", "สาขา", "สถานะ", "ผูกบัญชี", ""].map((t) => h("th", {}, t)),
      ),
    ),
    h(
      "tbody",
      {},
      d.members.map((m) => {
        const roleSel = h(
          "select",
          {},
          roleOptions.map(([v, l]) => h("option", { value: v, selected: v === m.role }, l)),
        );
        const brSel = h(
          "select",
          {},
          branchOptions.map(([v, l]) =>
            h("option", { value: v, selected: (m.branch_id || "") === v }, l),
          ),
        );
        return h(
          "tr",
          {},
          h(
            "td",
            {},
            m.email,
            m.display_name ? h("div", { class: "muted small" }, m.display_name) : null,
          ),
          h("td", {}, roleSel),
          h("td", {}, brSel),
          h("td", {}, m.active ? "ใช้งาน" : "ปิด"),
          h("td", { class: "small" }, m.has_login ? "ผูกแล้ว" : "ยังไม่เคยล็อกอิน"),
          h(
            "td",
            {},
            h(
              "button",
              {
                class: "link",
                onclick: (e) =>
                  run(
                    e.target,
                    async () => {
                      await api("members.set", {
                        garageId,
                        email: m.email,
                        role: roleSel.value,
                        branchId: brSel.value || null,
                        active: m.active,
                      });
                      reload();
                    },
                    "บันทึกสิทธิ์แล้ว",
                  ),
              },
              "บันทึก",
            ),
            h(
              "button",
              {
                class: "link",
                onclick: (e) =>
                  run(
                    e.target,
                    async () => {
                      await api("members.set", {
                        garageId,
                        email: m.email,
                        role: m.role,
                        branchId: m.branch_id,
                        active: !m.active,
                      });
                      reload();
                    },
                    m.active ? "ปิดการเข้าใช้แล้ว" : "เปิดการเข้าใช้แล้ว",
                  ),
              },
              m.active ? "ปิดการเข้าใช้" : "เปิดการเข้าใช้",
            ),
            h(
              "button",
              {
                class: "link",
                onclick: (e) =>
                  confirm(
                    `รีเซ็ตการเข้าใช้ของ ${m.email}?\nระบบจะออกจากระบบทุกเครื่อง และผูกบัญชีใหม่ตอนล็อกอินครั้งถัดไป (ไม่เปลี่ยนรหัสผ่าน)`,
                  ) &&
                  run(
                    e.target,
                    async () => {
                      await api("members.reset", { garageId, email: m.email });
                      reload();
                    },
                    "รีเซ็ตการเข้าใช้แล้ว",
                  ),
              },
              "รีเซ็ตการเข้าใช้",
            ),
            h(
              "button",
              {
                class: "link",
                onclick: (e) =>
                  confirm(`เอา ${m.email} ออกจากอู่นี้?`) &&
                  run(
                    e.target,
                    async () => {
                      await api("members.remove", { garageId, email: m.email });
                      reload();
                    },
                    "เอาออกแล้ว",
                  ),
              },
              "เอาออก",
            ),
          ),
        );
      }),
    ),
  );

  const historyBox = h("div", {});
  const today = new Date();
  const ymd = (dt) => dt.toISOString().slice(0, 10);
  const histForm = form(
    [
      {
        name: "from",
        label: "ตั้งแต่",
        type: "date",
        value: ymd(new Date(today.getTime() - 7 * 86400000)),
        required: true,
      },
      { name: "to", label: "ถึง (รวมวันนี้)", type: "date", value: ymd(today), required: true },
    ],
    (v, btn) =>
      run(btn, async () => {
        const from = new Date(`${v.from}T00:00:00+07:00`).toISOString();
        const to = new Date(new Date(`${v.to}T00:00:00+07:00`).getTime() + 86400000).toISOString();
        const out = await api("history.read", { garageId, from, to });
        historyBox.replaceChildren(
          out.entries.length
            ? h(
                "div",
                { class: "scroll" },
                h(
                  "table",
                  {},
                  h(
                    "thead",
                    {},
                    h(
                      "tr",
                      {},
                      ["เวลา", "ใบงาน", "ทะเบียน", "การกระทำ", "ผู้แก้", "รายละเอียด"].map((t) =>
                        h("th", {}, t),
                      ),
                    ),
                  ),
                  h(
                    "tbody",
                    {},
                    out.entries.map((e) =>
                      h(
                        "tr",
                        {},
                        h("td", { class: "small" }, fmtDate(e.at)),
                        h("td", {}, e.jobNo || "-"),
                        h("td", {}, e.plate || "-"),
                        h("td", {}, e.action || "-"),
                        h(
                          "td",
                          { class: "small" },
                          [e.actor?.staffName, e.actor?.email].filter(Boolean).join(" · ") || "-",
                        ),
                        h(
                          "td",
                          {},
                          h(
                            "details",
                            {},
                            h("summary", {}, `${(e.changes || []).length} รายการ`),
                            h("pre", {}, JSON.stringify(e.changes || [], null, 1)),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              )
            : h("p", { class: "muted" }, "ไม่มีประวัติในช่วงนี้"),
        );
      }),
    "ดูประวัติ",
  );

  const snapTable = h(
    "table",
    {},
    h(
      "thead",
      {},
      h(
        "tr",
        {},
        [
          "เวอร์ชัน",
          "หมายเหตุ",
          "ใบงาน",
          "ลูกค้า",
          "ขนาดข้อมูล",
          "รูปสำรอง (รอบนี้)",
          "โดย",
          "เมื่อ",
          "",
        ].map((t) => h("th", {}, t)),
      ),
    ),
    h(
      "tbody",
      {},
      d.snapshots.map((s) =>
        h(
          "tr",
          {},
          h("td", {}, s.name),
          h("td", { class: "small" }, s.note || "-"),
          h("td", { class: "num" }, s.job_count),
          h("td", { class: "num" }, s.customer_count),
          h("td", { class: "num" }, fmtBytes(s.bytes)),
          h(
            "td",
            { class: "small" },
            photoCell(s, garageId, run, api, () => reload()),
          ),
          h("td", { class: "small" }, s.created_by_email),
          h("td", { class: "small" }, fmtDate(s.at)),
          h(
            "td",
            {},
            h(
              "button",
              {
                class: "link",
                onclick: (e) =>
                  run(e.target, async () => {
                    const out = await api("snapshots.download", {
                      garageId,
                      snapshotId: s.snapshot_id,
                    });
                    download(out.filename, out.doc);
                  }),
              },
              "ดาวน์โหลด",
            ),
            h(
              "button",
              {
                class: "link",
                onclick: (e) => {
                  const typed = prompt(
                    `กู้คืนอู่ ${g.name} เป็น ${s.name}?\nข้อมูลปัจจุบันจะถูกเขียนทับ (ระบบสำรองสถานะปัจจุบันให้อัตโนมัติก่อน)\nพิมพ์ชื่อย่อของอู่ "${g.slug}" เพื่อยืนยัน`,
                  );
                  if (typed === null) return;
                  run(
                    e.target,
                    async () => {
                      const out = await api("snapshots.restore", {
                        garageId,
                        snapshotId: s.snapshot_id,
                        confirm: typed,
                      });
                      const p = out.photos;
                      alert(
                        p?.hasBackup
                          ? `กู้คืนแล้ว · รูปที่กู้กลับเข้าที่เก็บ ${p.restored} รูป (มีอยู่แล้ว ${p.alreadyPresent} จากทั้งหมด ${p.total})`
                          : "กู้คืนข้อมูลแล้ว (ชุดนี้สำรองก่อนมีการสำรองรูป จึงไม่มีรูปให้กู้)",
                      );
                      reload();
                    },
                    "กู้คืนแล้ว",
                  );
                },
              },
              "กู้คืน",
            ),
          ),
        ),
      ),
    ),
  );

  const devBox = h("div", {});
  const loadDevices = async () => {
    const out = await api("devices.list", { garageId });
    devBox.replaceChildren(
      h("h3", {}, `ชื่อเครื่องที่ผูกไว้ (${out.seats.length})`),
      h(
        "div",
        { class: "scroll" },
        h(
          "table",
          {},
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              ["ชื่อ", "ชื่อเล่นเครื่อง", "IP", "รหัสเครื่อง", "เมื่อ"].map((t) => h("th", {}, t)),
            ),
          ),
          h(
            "tbody",
            {},
            out.seats.map((s) =>
              h(
                "tr",
                {},
                h("td", {}, s.name),
                h("td", {}, s.nick || "-"),
                h("td", {}, s.ip),
                h("td", { class: "small" }, s.deviceId),
                h("td", { class: "small" }, fmtDate(s.at)),
              ),
            ),
          ),
        ),
      ),
      h("h3", {}, "ผูกชื่อพนักงานกับเครื่อง/IP"),
      form(
        [
          { name: "name", label: "ชื่อพนักงาน (ต้องมีในรายชื่ออู่)", required: true },
          { name: "nick", label: "ชื่อเล่นเครื่อง" },
          { name: "ip", label: "IP", required: true },
          { name: "deviceId", label: "รหัสเครื่อง (ถ้ามี)" },
        ],
        (v, btn) =>
          run(
            btn,
            async () => {
              await api("devices.assign", { garageId, ...v });
              await loadDevices();
            },
            "ผูกชื่อเครื่องแล้ว",
          ),
        "บันทึก",
      ),
      h("h3", {}, `การเข้าใช้ล่าสุด (${out.access.length})`),
      h(
        "div",
        { class: "scroll" },
        h(
          "table",
          {},
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              ["เมื่อ", "ใคร", "IP", "รหัสเครื่อง"].map((t) => h("th", {}, t)),
            ),
          ),
          h(
            "tbody",
            {},
            out.access.map((a) =>
              h(
                "tr",
                {},
                h("td", { class: "small" }, fmtDate(a.at)),
                h("td", {}, a.who),
                h("td", {}, a.ip),
                h("td", { class: "small" }, a.deviceId || "-"),
              ),
            ),
          ),
        ),
      ),
    );
  };
  devBox.append(
    h("button", { onclick: (e) => run(e.target, loadDevices) }, "โหลดข้อมูลเครื่องและการเข้าใช้"),
  );

  const adviceBox = h("div", {});
  const loadAdvice = async () => {
    const out = await api("advice.list", { garageId });
    adviceBox.replaceChildren(
      out.learning.length
        ? h(
            "table",
            {},
            h(
              "tbody",
              {},
              out.learning.map((r) =>
                h(
                  "tr",
                  {},
                  h("td", {}, r.text),
                  h(
                    "td",
                    { class: "small" },
                    r.status === "approved"
                      ? "อนุมัติ"
                      : r.status === "rejected"
                        ? "ไม่อนุมัติ"
                        : "เสนอแล้ว",
                  ),
                  h(
                    "td",
                    {},
                    h(
                      "button",
                      {
                        class: "link",
                        onclick: (e) =>
                          run(e.target, async () => {
                            await api("advice.decide", {
                              garageId,
                              text: r.text,
                              status: "approved",
                            });
                            await loadAdvice();
                          }),
                      },
                      "อนุมัติ",
                    ),
                    h(
                      "button",
                      {
                        class: "link",
                        onclick: (e) =>
                          run(e.target, async () => {
                            await api("advice.decide", {
                              garageId,
                              text: r.text,
                              status: "rejected",
                            });
                            await loadAdvice();
                          }),
                      },
                      "ไม่อนุมัติ",
                    ),
                  ),
                ),
              ),
            ),
          )
        : h("p", { class: "muted" }, "ยังไม่มีข้อเสนอแนะ"),
    );
  };

  body.replaceChildren(
    h(
      "div",
      { class: "row" },
      h(
        "button",
        {
          onclick: () => {
            currentGarage = null;
            render();
          },
        },
        "← กลับไปรายชื่ออู่",
      ),
    ),
    h(
      "div",
      { class: "card" },
      h("h2", {}, g.name, " ", badge(g.status)),
      h(
        "p",
        { class: "muted small" },
        `${g.slug} · สร้าง ${fmtDate(g.created_at)} · เจ้าของ ${g.owner_email || "-"}${g.from_legacy ? " · ย้ายจากระบบเดิม" : ""}`,
      ),
      h(
        "p",
        { class: "small" },
        `ใบงาน ${g.jobs} · ลูกค้า ${g.customers} · พนักงาน ${g.staff} · บัญชีผู้ใช้ ${g.members} · สาขา ${g.branches} · รูป ${g.photos} · ไฟล์ ${g.storage.files} (${fmtBytes(g.storage.bytes)}) · ประวัติ ${g.history} · ใช้งานล่าสุด ${fmtDate(g.last_activity)}`,
      ),
    ),
    h(
      "div",
      { class: "card" },
      h("h2", {}, "ข้อมูลอู่"),
      form(
        [
          { name: "name", label: "ชื่ออู่", value: g.name, required: true },
          { name: "slug", label: "ชื่อย่อ (slug)", value: g.slug, required: true },
          { name: "phone", label: "เบอร์โทร", value: g.phone },
          { name: "address", label: "ที่อยู่", value: g.address },
          { name: "taxId", label: "เลขประจำตัวผู้เสียภาษี", value: g.tax_id },
        ],
        (v, btn) =>
          run(
            btn,
            async () => {
              await api("garage.update", { garageId, ...v });
              reload();
            },
            "บันทึกข้อมูลอู่แล้ว",
          ),
        "บันทึก",
      ),
    ),
    h(
      "div",
      { class: "card" },
      h("h2", {}, "สถานะอู่"),
      h(
        "p",
        { class: "muted small" },
        "ระงับ = ทุกคนในอู่ (รวมเจ้าของ) เข้าใช้ไม่ได้ชั่วคราว ข้อมูลไม่หาย เปิดกลับได้ทุกเมื่อ",
      ),
      h(
        "div",
        { class: "row" },
        g.status !== "active"
          ? h(
              "button",
              {
                class: "primary",
                onclick: (e) =>
                  run(
                    e.target,
                    async () => {
                      await api("garage.status", { garageId, status: "active" });
                      reload();
                    },
                    "เปิดใช้งานอู่แล้ว",
                  ),
              },
              "เปิดใช้งาน",
            )
          : null,
        g.status === "active"
          ? h(
              "button",
              {
                onclick: (e) =>
                  confirm(`ระงับอู่ ${g.name}? ทุกคนในอู่จะเข้าใช้ไม่ได้จนกว่าจะเปิดกลับ`) &&
                  run(
                    e.target,
                    async () => {
                      await api("garage.status", { garageId, status: "suspended" });
                      reload();
                    },
                    "ระงับอู่แล้ว",
                  ),
              },
              "ระงับอู่",
            )
          : null,
      ),
    ),
    h(
      "div",
      { class: "card" },
      h("h2", {}, `สมาชิกและสิทธิ์ (${d.members.length})`),
      h("div", { class: "scroll" }, membersTable),
      h("h3", {}, "เพิ่ม/เปลี่ยนสิทธิ์สมาชิก"),
      form(
        [
          { name: "email", label: "อีเมล", type: "email", required: true },
          { name: "role", label: "บทบาท", options: roleOptions, value: "advisor" },
          { name: "branchId", label: "สาขา", options: branchOptions, value: "" },
        ],
        (v, btn) =>
          run(
            btn,
            async () => {
              await api("members.set", {
                garageId,
                email: v.email,
                role: v.role,
                branchId: v.branchId || null,
                active: true,
              });
              reload();
            },
            "บันทึกสมาชิกแล้ว",
          ),
        "บันทึกสมาชิก",
      ),
      h(
        "p",
        { class: "muted small" },
        "หนึ่งบัญชีมีหนึ่งบทบาทต่ออู่ ช่างไม่เห็นสต็อก อู่ต้องมีเจ้าของอย่างน้อยหนึ่งคน",
      ),
    ),
    h("div", { class: "card" }, h("h2", {}, "ประวัติการแก้ไข"), histForm, historyBox),
    h(
      "div",
      { class: "card" },
      h("h2", {}, "จำนวนรูปสูงสุดต่อใบงาน"),
      h(
        "p",
        { class: "muted small" },
        "นับต่อใบงาน (ไม่ใช่ต่อทะเบียน) · เจ้าของอู่แก้เองได้ที่หน้าตั้งค่าของอู่ · จำกัดเฉพาะการเพิ่มรูป ไม่ลบรูปเดิมของใบงานที่เกินอยู่แล้ว",
      ),
      form(
        [
          {
            name: "doc",
            label: "รูปเอกสาร (ค่าเริ่มต้น 20)",
            type: "number",
            value: String(d.limits?.doc ?? 20),
            required: true,
          },
          {
            name: "damage",
            label: "รูปความเสียหาย (ค่าเริ่มต้น 40)",
            type: "number",
            value: String(d.limits?.damage ?? 40),
            required: true,
          },
        ],
        (v, btn) =>
          run(
            btn,
            async () => {
              await api("limits.set", { garageId, doc: Number(v.doc), damage: Number(v.damage) });
              reload();
            },
            "บันทึกจำนวนรูปแล้ว",
          ),
        "บันทึกจำนวนรูป",
      ),
    ),
    h(
      "div",
      { class: "card" },
      h("h2", {}, "สำรองข้อมูลและเวอร์ชัน"),
      form(
        [{ name: "note", label: "หมายเหตุ (ไม่บังคับ)" }],
        (v, btn) =>
          run(
            btn,
            async () => {
              await api("snapshots.create", { garageId, note: v.note });
              reload();
            },
            "สำรองข้อมูลแล้ว — กำลังสำรองรูปเบื้องหลัง",
          ),
        "สำรองตอนนี้",
      ),
      h("div", { class: "scroll" }, snapTable),
      h(
        "p",
        { class: "small" },
        `พื้นที่รูปสำรองของอู่นี้: ${fmtBytes(d.photoStore?.bytes)} (${d.photoStore?.files ?? 0} ไฟล์) — เก็บรูปละ 1 ชุด ไม่ว่าจะสำรองกี่รอบ`,
      ),
      h(
        "p",
        { class: "muted small" },
        "เก็บล่าสุด 20 ชุดต่ออู่ · แต่ละรอบเก็บเฉพาะรูปใหม่ที่ยังไม่เคยสำรอง · ลบชุดเก่าแล้วรูปที่ชุดอื่นยังใช้อยู่จะไม่ถูกลบ · กู้คืนจะนำรูปที่หายกลับมาครบ",
      ),
    ),
    h(
      "div",
      { class: "card" },
      h("h2", {}, "ส่งออกข้อมูลทั้งอู่"),
      h(
        "p",
        { class: "muted small" },
        "ไฟล์ JSON รูปแบบเดียวกับข้อมูลอู่เดิม (มีข้อมูลลูกค้า เก็บให้ปลอดภัย) — บันทึกในบันทึกการทำงานทุกครั้ง",
      ),
      h(
        "button",
        {
          onclick: (e) =>
            run(
              e.target,
              async () => {
                const out = await api("garage.export", { garageId });
                download(out.filename, out.doc);
              },
              "ส่งออกแล้ว",
            ),
        },
        "ดาวน์โหลด JSON",
      ),
    ),
    h("div", { class: "card" }, h("h2", {}, "อุปกรณ์และการเข้าใช้"), devBox),
    h(
      "div",
      { class: "card" },
      h("h2", {}, "ข้อเสนอแนะ AI"),
      h(
        "div",
        { class: "row" },
        h(
          "button",
          {
            onclick: (e) =>
              run(
                e.target,
                async () => {
                  const out = await api("advice.ask", { garageId });
                  if (!out.ok)
                    throw new Error(
                      out.reason === "no-key"
                        ? "ยังไม่ได้ตั้งคีย์ AI ของคอนโซล"
                        : "ขอคำแนะนำไม่สำเร็จ",
                    );
                  await loadAdvice();
                },
                "ได้ข้อเสนอแนะแล้ว",
              ),
          },
          "ขอข้อเสนอแนะ",
        ),
        h("button", { onclick: (e) => run(e.target, loadAdvice) }, "ดูรายการ"),
      ),
      adviceBox,
    ),
    h("div", { class: "card", id: "garage-audit" }, h("h2", {}, "บันทึกการทำงานของอู่นี้")),
    h(
      "div",
      { class: "card danger-zone" },
      h("h2", {}, "โซนอันตราย: ลบอู่ถาวร"),
      h(
        "p",
        { class: "muted small" },
        "แนะนำให้ระงับแทนการลบ ลบได้เฉพาะอู่ที่ระงับแล้วและไม่ได้ย้ายมาจากระบบเดิม ข้อมูลและไฟล์ของอู่จะหายถาวร",
      ),
      h(
        "button",
        {
          class: "danger",
          disabled: g.status === "active" || g.from_legacy,
          onclick: (e) => {
            const typed = prompt(
              `ลบอู่ ${g.name} ถาวร? กู้คืนไม่ได้\nพิมพ์ชื่อย่อของอู่ "${g.slug}" เพื่อยืนยัน`,
            );
            if (typed === null) return;
            run(
              e.target,
              async () => {
                await api("garage.delete", { garageId, confirm: typed });
                currentGarage = null;
                render();
              },
              "ลบอู่แล้ว",
            );
          },
        },
        "ลบอู่นี้",
      ),
    ),
  );
  renderAudit(document.getElementById("garage-audit"), garageId, true);
}

async function renderAudit(container, garageId, keepTitle = false) {
  const box = h("div", {}, h("p", { class: "muted" }, "กำลังโหลด…"));
  if (keepTitle) container.append(box);
  else
    container.replaceChildren(
      h("div", { class: "card" }, h("h2", {}, "บันทึกการทำงานของผู้ดูแล (ทุกอู่)"), box),
    );
  const out = await run(null, () => api("audit.read", { garageId }));
  if (!out) return;
  box.replaceChildren(
    out.entries.length
      ? h(
          "div",
          { class: "scroll" },
          h(
            "table",
            {},
            h(
              "thead",
              {},
              h(
                "tr",
                {},
                ["เวลา", "ผู้ทำ", "การกระทำ", "อู่", "IP", "รายละเอียด"].map((t) => h("th", {}, t)),
              ),
            ),
            h(
              "tbody",
              {},
              out.entries.map((a) =>
                h(
                  "tr",
                  {},
                  h("td", { class: "small" }, fmtDate(a.at)),
                  h("td", { class: "small" }, a.actor),
                  h("td", {}, a.action),
                  h("td", { class: "small" }, a.garageSlug || "-"),
                  h("td", { class: "small" }, a.ip || "-"),
                  h(
                    "td",
                    {},
                    h(
                      "details",
                      {},
                      h("summary", {}, "ดู"),
                      h("pre", {}, JSON.stringify(a.detail, null, 1)),
                    ),
                  ),
                ),
              ),
            ),
          ),
        )
      : h("p", { class: "muted" }, "ยังไม่มีบันทึก"),
    !garageId && out.loginFailures.length
      ? h(
          "div",
          {},
          h("h3", {}, "ล็อกอินคอนโซลไม่สำเร็จล่าสุด"),
          h(
            "table",
            {},
            h(
              "tbody",
              {},
              out.loginFailures.map((f) =>
                h(
                  "tr",
                  {},
                  h("td", { class: "small" }, fmtDate(f.at)),
                  h("td", {}, f.email),
                  h("td", {}, f.ip),
                  h("td", {}, f.status),
                ),
              ),
            ),
          ),
        )
      : null,
  );
}

async function renderSignups(body) {
  const out = await run(null, () => api("signups.list"));
  if (!out) return;
  body.replaceChildren(
    h(
      "div",
      { class: "card" },
      h("h2", {}, "คำขอสมัครสมาชิกที่ยังไม่หมดอายุ"),
      out.requests.length
        ? h(
            "table",
            {},
            h(
              "thead",
              {},
              h(
                "tr",
                {},
                ["อีเมล", "ชื่อ", "OTP", "หมดอายุ"].map((t) => h("th", {}, t)),
              ),
            ),
            h(
              "tbody",
              {},
              out.requests.map((r) =>
                h(
                  "tr",
                  {},
                  h("td", {}, r.email),
                  h("td", {}, r.name),
                  h("td", {}, r.code),
                  h("td", { class: "small" }, fmtDate(r.exp)),
                ),
              ),
            ),
          )
        : h("p", { class: "muted" }, "ไม่มีคำขอ"),
    ),
  );
}

async function renderAdmins(body) {
  const out = await run(null, () => api("admins.list"));
  if (!out) return;
  body.replaceChildren(
    h(
      "div",
      { class: "card" },
      h("h2", {}, "ผู้ดูแลแพลตฟอร์ม"),
      h(
        "table",
        {},
        h(
          "thead",
          {},
          h(
            "tr",
            {},
            ["อีเมล", "หมายเหตุ", "ตั้งเมื่อ", "เคยล็อกอิน", "อยู่ในรายชื่อเข้าคอนโซล"].map((t) =>
              h("th", {}, t),
            ),
          ),
        ),
        h(
          "tbody",
          {},
          out.admins.map((a) =>
            h(
              "tr",
              {},
              h("td", {}, a.email),
              h("td", {}, a.note || "-"),
              h("td", { class: "small" }, fmtDate(a.granted_at)),
              h("td", {}, a.has_login ? "ใช่" : "ยัง"),
              h("td", {}, out.allowlist.includes(a.email) ? "ใช่" : "ไม่"),
            ),
          ),
        ),
      ),
      h(
        "p",
        { class: "muted small" },
        "เพิ่ม/ถอนผู้ดูแลแพลตฟอร์มทำได้ฝั่งเซิร์ฟเวอร์เท่านั้น (ไม่มีปุ่มในเว็บ) เพื่อความปลอดภัย",
      ),
    ),
  );
}

async function boot() {
  const r = await fetch("/api/me", { credentials: "same-origin" }).catch(() => null);
  me = r && r.ok ? await r.json() : null;
  if (r && r.status === 403) toast("บัญชีนี้ไม่มีสิทธิ์เข้าคอนโซล", true);
  render();
}

boot();
