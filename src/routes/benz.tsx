import { createFileRoute } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";

export const Route = createFileRoute("/benz")({
  head: () => ({
    meta: [
      { title: "อู่สาธิต (เดโม) · บริการ Mercedes-Benz" },
      {
        name: "description",
        content: "เว็บไซต์ลูกค้าของอู่สาธิต (เดโม) สำหรับนัดบริการรถ Mercedes-Benz เท่านั้น",
      },
    ],
  }),
  component: BenzSite,
});

const SHOP = {
  company: "บริษัท อู่สาธิต จำกัด (เดโม)",
  name: "DEMO SERVICE",
  phone: "000-000-0000",
  phoneHref: "0000000000",
  address: "ที่อยู่สาธิต (ข้อมูลสังเคราะห์)",
  hours: "ทุกวัน 08:30–17:30",
};

const SERVICES = [
  { title: "บำรุงตามระยะ", text: "ถ่ายน้ำมันเครื่อง ไส้กรอง เบรก และเช็กตามสมุดประจำรถ Benz" },
  { title: "ตัวถังและสี", text: "เก็บรอย ทำสี และจัดระเบียบชิ้นส่วนให้เข้ากับสีเดิม" },
  { title: "ช่วงล่างและเบรก", text: "ตรวจบุช โช้ก จานเบรก และระบบช่วยทรงตัว" },
  { title: "ระบบไฟฟ้า", text: "แบตเตอรี่ เซนเซอร์ ไฟ และชุดควบคุมที่ขึ้นเตือนบนหน้าปัด" },
  { title: "แอร์และห้องโดยสาร", text: "น้ำยา ไส้กรองแอร์ กลิ่นอับ และระบบความเย็น" },
  { title: "ตรวจก่อนรับมอบ", text: "เช็กสภาพรถ Benz มือสองก่อนตัดสินใจ โดยไม่เปิดข้อมูลคันอื่น" },
];

const MODELS = ["A-Class", "CLA", "C-Class", "E-Class", "S-Class", "GLA", "GLC", "GLE", "GLS", "V-Class"];

const STEPS = [
  { n: "01", title: "บอกอาการ", text: "เลือกรุ่น Benz และงานที่ต้องการ จากนั้นโทรนัดเอง" },
  { n: "02", title: "เข้าอู่", text: "เจ้าหน้าที่รับรถที่อู่ ไม่ต้องเข้าสู่ระบบพนักงาน" },
  { n: "03", title: "รับรถคืน", text: "ตรวจงานกับที่ปรึกษา แล้วรับรถกลับ" },
];

export function BenzSite() {
  const [model, setModel] = useState("E-Class");
  const [service, setService] = useState(SERVICES[0].title);
  const [when, setWhen] = useState("");
  const [note, setNote] = useState("");
  const [ready, setReady] = useState("");

  function prepare(e: FormEvent) {
    e.preventDefault();
    const lines = [
      "นัดบริการ Mercedes-Benz",
      `รุ่น: ${model}`,
      `งาน: ${service}`,
      when ? `วันที่สะดวก: ${when}` : "",
      note.trim() ? `อาการ: ${note.trim()}` : "",
    ].filter(Boolean);
    setReady(lines.join("\n"));
  }

  return (
    <main className="min-h-dvh bg-[#0c0e11] text-[#f4efe6]">
      <header className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-5">
        <a href="/benz" className="font-display text-sm tracking-[0.22em]">
          DEMO
        </a>
        <nav className="flex items-center gap-4 text-sm text-[#c8c0b2]">
          <a href="#services" className="hover:text-white">
            บริการ
          </a>
          <a href="#models" className="hover:text-white">
            รุ่น Benz
          </a>
          <a href="#visit" className="rounded-full bg-[#d6b36a] px-3 py-1.5 font-medium text-[#1a1408] hover:bg-[#e4c98a]">
            นัดเข้าอู่
          </a>
        </nav>
      </header>

      <section className="mx-auto grid max-w-5xl gap-8 px-5 pb-16 pt-8 md:grid-cols-[1.3fr_0.7fr] md:items-end">
        <div>
          <p className="text-xs tracking-[0.28em] text-[#d6b36a]">MERCEDES-BENZ ONLY</p>
          <h1 className="font-display mt-3 text-4xl font-semibold leading-tight md:text-6xl">
            บริการรถ Benz
            <span className="mt-1 block text-[#f4efe6]/90">ที่อู่สาธิต</span>
          </h1>
          <p className="mt-5 max-w-xl text-base leading-relaxed text-[#c8c0b2]">
            เว็บนี้สำหรับลูกค้าที่ต้องการนัดตรวจและซ่อม Mercedes-Benz เท่านั้น
            ไม่ใช่หน้าทำงานของพนักงาน และไม่แสดงชื่อ เบอร์ ทะเบียน หรือใบงานของใคร
          </p>
        </div>
        <aside className="rounded-3xl border border-white/10 bg-white/[0.03] p-5">
          <p className="text-xs tracking-widest text-[#d6b36a]">{SHOP.company}</p>
          <p className="font-display mt-2 text-2xl">{SHOP.name}</p>
          <dl className="mt-4 grid gap-2 text-sm text-[#c8c0b2]">
            <div>
              <dt className="text-[#8d867a]">โทร</dt>
              <dd>
                <a className="text-white underline-offset-4 hover:underline" href={`tel:${SHOP.phoneHref}`}>
                  {SHOP.phone}
                </a>
              </dd>
            </div>
            <div>
              <dt className="text-[#8d867a]">ที่อยู่</dt>
              <dd>{SHOP.address}</dd>
            </div>
            <div>
              <dt className="text-[#8d867a]">เวลา</dt>
              <dd>{SHOP.hours}</dd>
            </div>
          </dl>
        </aside>
      </section>

      <section id="services" className="border-y border-white/10 bg-[#12161b]">
        <div className="mx-auto grid max-w-5xl gap-4 px-5 py-14 sm:grid-cols-2 lg:grid-cols-3">
          {SERVICES.map((item) => (
            <article key={item.title} className="rounded-2xl border border-white/10 p-5">
              <h2 className="font-display text-xl">{item.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-[#c8c0b2]">{item.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section id="models" className="mx-auto max-w-5xl px-5 py-14">
        <h2 className="font-display text-3xl">รับเฉพาะ Mercedes-Benz</h2>
        <p className="mt-2 max-w-2xl text-sm text-[#c8c0b2]">
          ไม่ว่ารุ่นเก๋งหรือ SUV หากไม่ใช่ Benz หน้านี้ไม่เปิดงานให้ ระบบอู่ของพนักงานอยู่คนละส่วนและลูกค้าเข้าไม่ถึง
        </p>
        <ul className="mt-6 flex flex-wrap gap-2">
          {MODELS.map((name) => (
            <li key={name} className="rounded-full border border-[#d6b36a]/40 px-3 py-1.5 text-sm text-[#f4efe6]">
              {name}
            </li>
          ))}
        </ul>
        <ol className="mt-10 grid gap-4 md:grid-cols-3">
          {STEPS.map((step) => (
            <li key={step.n} className="border-t border-[#d6b36a]/50 pt-4">
              <p className="text-xs tracking-widest text-[#d6b36a]">{step.n}</p>
              <p className="font-display mt-1 text-xl">{step.title}</p>
              <p className="mt-1 text-sm text-[#c8c0b2]">{step.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section id="visit" className="border-t border-white/10 bg-[#12161b]">
        <div className="mx-auto grid max-w-5xl gap-8 px-5 py-14 md:grid-cols-2">
          <div>
            <h2 className="font-display text-3xl">เตรียมข้อความนัด</h2>
            <p className="mt-2 text-sm leading-relaxed text-[#c8c0b2]">
              แบบฟอร์มนี้ไม่ถูกบันทึกลงระบบอู่ ไม่สร้างใบงาน และไม่เก็บชื่อลูกค้าไว้บนเซิร์ฟเวอร์
              ใช้เพื่อจัดข้อความ แล้วโทรหาอู่เอง
            </p>
          </div>
          <form onSubmit={prepare} className="grid gap-3">
            <label className="grid gap-1 text-sm">
              รุ่น Benz
              <select
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="rounded-xl border border-white/15 bg-[#0c0e11] px-3 py-2"
              >
                {MODELS.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              งานที่ต้องการ
              <select
                value={service}
                onChange={(e) => setService(e.target.value)}
                className="rounded-xl border border-white/15 bg-[#0c0e11] px-3 py-2"
              >
                {SERVICES.map((item) => (
                  <option key={item.title}>{item.title}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              วันที่สะดวก
              <input
                type="date"
                value={when}
                onChange={(e) => setWhen(e.target.value)}
                className="rounded-xl border border-white/15 bg-[#0c0e11] px-3 py-2"
              />
            </label>
            <label className="grid gap-1 text-sm">
              อาการสั้น ๆ
              <textarea
                value={note}
                maxLength={180}
                onChange={(e) => setNote(e.target.value)}
                className="min-h-24 rounded-xl border border-white/15 bg-[#0c0e11] px-3 py-2"
                placeholder="เช่น ไฟเตือนเครื่อง เสียงช่วงล่าง"
              />
            </label>
            <button type="submit" className="rounded-full bg-[#d6b36a] px-4 py-2.5 font-medium text-[#1a1408]">
              จัดข้อความ
            </button>
            {ready ? (
              <div className="rounded-2xl border border-white/10 p-4 text-sm">
                <pre className="whitespace-pre-wrap font-sans text-[#f4efe6]">{ready}</pre>
                <a
                  href={`tel:${SHOP.phoneHref}`}
                  className="mt-3 inline-block font-medium text-[#d6b36a] underline-offset-4 hover:underline"
                >
                  โทร {SHOP.phone}
                </a>
              </div>
            ) : null}
          </form>
        </div>
      </section>

      <footer className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-5 py-8 text-xs text-[#8d867a]">
        <p>{SHOP.company} · บริการ Mercedes-Benz</p>
        <a href="/login" className="hover:text-white">
          พนักงานเข้าสู่ระบบอู่
        </a>
      </footer>
    </main>
  );
}
