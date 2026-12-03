import { createFileRoute, Link } from "@tanstack/react-router";
import { Ban, Phone, Plus, Search, Trash2 } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { BlacklistAlert } from "@/components/blacklist-alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { hitBlacklist, searchBlacklist, type BlacklistHit } from "@/lib/blacklist";
import { useGarage } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/customers")({ component: CustomersPage });

function CustomersPage() {
  const customers = useGarage((s) => s.customers);
  const jobs = useGarage((s) => s.jobs);
  const blacklist = useGarage((s) => s.blacklist);
  const addCustomer = useGarage((s) => s.addCustomer);
  const updateCustomer = useGarage((s) => s.updateCustomer);
  const addBlacklist = useGarage((s) => s.addBlacklist);
  const removeBlacklist = useGarage((s) => s.removeBlacklist);
  const [tab, setTab] = useState<"customers" | "blacklist">("customers");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [lineId, setLineId] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [blName, setBlName] = useState("");
  const [blPhone, setBlPhone] = useState("");
  const [blPlate, setBlPlate] = useState("");
  const [blNotes, setBlNotes] = useState("");
  const [blForm, setBlForm] = useState(false);
  const [alertHits, setAlertHits] = useState<BlacklistHit[]>([]);
  const [dismissedQuery, setDismissedQuery] = useState("");

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return customers
      .filter((c) => {
        if (!needle) return true;
        const plates = jobs
          .filter((j) => j.customerId === c.id)
          .map((j) => j.plate)
          .join(" ");
        return [c.name, c.phone, c.lineId, c.email, plates].join(" ").toLowerCase().includes(needle);
      })
      .sort((a, b) => a.name.localeCompare(b.name, "th"));
  }, [customers, jobs, q]);

  const blList = useMemo(() => {
    const needle = q.trim();
    const rows = needle.length >= 2 ? searchBlacklist(blacklist, needle) : blacklist;
    return [...rows].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  }, [blacklist, q]);

  function runSearchAlert(query: string) {
    const hits = searchBlacklist(blacklist, query).map((e) => ({
      ...e,
      reasons: hitBlacklist([e], { name: query, phone: query, plate: query })[0]?.reasons ?? ["ค้นหา"],
    }));
    if (!hits.length) {
      setAlertHits([]);
      return;
    }
    if (query.trim() === dismissedQuery) return;
    setAlertHits(hits);
  }

  function startNew() {
    setEditing(null);
    setName("");
    setPhone("");
    setLineId("");
    setEmail("");
    setAddress("");
    setNotes("");
    setOpen(true);
  }

  function startEdit(id: string) {
    const c = customers.find((x) => x.id === id);
    if (!c) return;
    setEditing(id);
    setName(c.name);
    setPhone(c.phone);
    setLineId(c.lineId);
    setEmail(c.email);
    setAddress(c.address);
    setNotes(c.notes);
    setOpen(true);
  }

  function save(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || !phone.trim()) {
      toast.error("กรอกชื่อและเบอร์โทร");
      return;
    }
    if (editing) {
      updateCustomer(editing, { name, phone, lineId, email, address, notes });
      toast.success("บันทึกลูกค้าแล้ว");
    } else {
      addCustomer({ name, phone, lineId, email, address, notes });
      toast.success("เพิ่มลูกค้าแล้ว");
    }
    setOpen(false);
  }

  function saveBlacklist(e: FormEvent) {
    e.preventDefault();
    if (!blName.trim() && !blPhone.trim() && !blPlate.trim()) {
      toast.error("กรอกอย่างน้อยชื่อ เบอร์ หรือทะเบียน");
      return;
    }
    addBlacklist({ name: blName, phone: blPhone, plate: blPlate, notes: blNotes });
    toast.success("ใส่แบล็คลิสแล้ว");
    setBlName("");
    setBlPhone("");
    setBlPlate("");
    setBlNotes("");
    setBlForm(false);
  }

  function addCustomerToBlacklist(id: string) {
    const c = customers.find((x) => x.id === id);
    if (!c) return;
    const plate = jobs.find((j) => j.customerId === c.id)?.plate ?? "";
    addBlacklist({ name: c.name, phone: c.phone, plate, notes: c.notes });
    toast.success(`ใส่ ${c.name} ในแบล็คลิสแล้ว`);
    setTab("blacklist");
  }

  const blacklistedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const c of customers) {
      if (hitBlacklist(blacklist, { name: c.name, phone: c.phone }).length) ids.add(c.id);
    }
    return ids;
  }, [customers, blacklist]);

  return (
    <div className="grid gap-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">ลูกค้า</h1>
          <p className="mt-1 text-sm text-muted">
            {customers.length} รายชื่อ · แบล็คลิส {blacklist.length} คน · ค้นจากชื่อ เบอร์ หรือทะเบียน
          </p>
        </div>
        {tab === "customers" ? (
          <Button onClick={startNew}>เพิ่มลูกค้า</Button>
        ) : (
          <Button onClick={() => setBlForm(true)}>
            <Plus className="size-4" />
            ใส่แบล็คลิส
          </Button>
        )}
      </header>

      <div className="grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1">
        <button
          type="button"
          onClick={() => setTab("customers")}
          className={cn(
            "h-11 rounded-lg text-sm font-medium",
            tab === "customers" ? "bg-surface text-foreground shadow-border" : "text-muted",
          )}
        >
          รายชื่อลูกค้า
        </button>
        <button
          type="button"
          onClick={() => setTab("blacklist")}
          className={cn(
            "h-11 rounded-lg text-sm font-medium",
            tab === "blacklist" ? "bg-surface text-foreground shadow-border" : "text-muted",
          )}
        >
          แบล็คลิส {blacklist.length ? `(${blacklist.length})` : ""}
        </button>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
        <Input
          value={q}
          onChange={(e) => {
            const next = e.target.value;
            setQ(next);
            if (next.trim() !== dismissedQuery) setDismissedQuery("");
            runSearchAlert(next);
          }}
          placeholder="ค้นหาชื่อ เบอร์โทร ทะเบียนรถ"
          className="pl-9"
        />
      </div>

      {tab === "customers" ? (
        <>
          {open ? (
            <Card className="p-5">
              <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
                <h2 className="font-display font-semibold sm:col-span-2">
                  {editing ? "แก้ไขลูกค้า" : "ลูกค้าใหม่"}
                </h2>
                <Field label="ชื่อ">
                  <Input value={name} onChange={(e) => setName(e.target.value)} required />
                </Field>
                <Field label="เบอร์โทร">
                  <Input value={phone} onChange={(e) => setPhone(e.target.value)} required />
                </Field>
                <Field label="LINE ID">
                  <Input value={lineId} onChange={(e) => setLineId(e.target.value)} />
                </Field>
                <Field label="อีเมล">
                  <Input value={email} onChange={(e) => setEmail(e.target.value)} />
                </Field>
                <Field label="ที่อยู่" className="sm:col-span-2">
                  <Input value={address} onChange={(e) => setAddress(e.target.value)} />
                </Field>
                <Field label="หมายเหตุ" className="sm:col-span-2">
                  <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
                </Field>
                <div className="flex gap-2 sm:col-span-2">
                  <Button type="submit">บันทึก</Button>
                  <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                    ยกเลิก
                  </Button>
                </div>
              </form>
            </Card>
          ) : null}

          <div className="grid gap-2">
            {list.map((c) => {
              const theirs = jobs.filter((j) => j.customerId === c.id);
              const openJobs = theirs.filter(
                (j) => j.status !== "delivered" && j.status !== "cancelled",
              );
              const banned = blacklistedIds.has(c.id);
              return (
                <Card key={c.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {c.name}
                      {banned ? (
                        <span className="ml-2 align-middle text-xs font-medium text-danger">แบล็คลิส</span>
                      ) : null}
                    </p>
                    <p className="text-sm text-muted">
                      {c.phone}
                      {c.lineId ? ` · LINE ${c.lineId}` : ""}
                    </p>
                    <p className="text-xs text-subtle">
                      งานทั้งหมด {theirs.length}
                      {openJobs.length ? ` · ค้าง ${openJobs.length}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button asChild variant="secondary" size="sm">
                      <a href={`tel:${c.phone.replace(/\s/g, "")}`}>
                        <Phone className="size-4" />
                        โทร
                      </a>
                    </Button>
                    {openJobs[0] ? (
                      <Button asChild variant="outline" size="sm">
                        <Link to="/jobs/$jobId" params={{ jobId: openJobs[0].id }}>
                          เปิดงาน
                        </Link>
                      </Button>
                    ) : null}
                    <Button variant="ghost" size="sm" onClick={() => startEdit(c.id)}>
                      แก้ไข
                    </Button>
                    {banned ? null : (
                      <Button variant="ghost" size="sm" onClick={() => addCustomerToBlacklist(c.id)}>
                        <Ban className="size-4" />
                        แบล็คลิส
                      </Button>
                    )}
                  </div>
                </Card>
              );
            })}
            {list.length === 0 ? (
              <p className={cn("rounded-xl bg-surface p-8 text-center text-sm text-muted shadow-border")}>
                ไม่พบลูกค้า
              </p>
            ) : null}
          </div>
        </>
      ) : (
        <div className="grid gap-4">
          {blForm ? (
            <Card className="p-5">
              <form onSubmit={saveBlacklist} className="grid gap-3 sm:grid-cols-2">
                <h2 className="font-display font-semibold sm:col-span-2">ใส่แบล็คลิส</h2>
                <Field label="ชื่อ">
                  <Input value={blName} onChange={(e) => setBlName(e.target.value)} placeholder="ชื่อลูกค้า" />
                </Field>
                <Field label="เบอร์โทร">
                  <Input value={blPhone} onChange={(e) => setBlPhone(e.target.value)} placeholder="081-xxx-xxxx" />
                </Field>
                <Field label="ทะเบียนรถ" className="sm:col-span-2">
                  <Input value={blPlate} onChange={(e) => setBlPlate(e.target.value)} placeholder="กข 1234" className="plate" />
                </Field>
                <Field label="หมายเหตุ" className="sm:col-span-2">
                  <Textarea
                    value={blNotes}
                    onChange={(e) => setBlNotes(e.target.value)}
                    rows={2}
                    placeholder="เหตุผล เช่น ค้างชำระ / เคยมีปัญหา"
                  />
                </Field>
                <div className="flex gap-2 sm:col-span-2">
                  <Button type="submit">บันทึกแบล็คลิส</Button>
                  <Button type="button" variant="ghost" onClick={() => setBlForm(false)}>
                    ยกเลิก
                  </Button>
                </div>
              </form>
            </Card>
          ) : null}

          <div className="grid gap-2">
            {blList.map((e) => (
              <Card key={e.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{e.name || "ไม่ระบุชื่อ"}</p>
                  <p className="text-sm text-muted">
                    {[e.phone, e.plate].filter(Boolean).join(" · ") || "ไม่มีเบอร์หรือทะเบียน"}
                  </p>
                  {e.notes ? <p className="mt-1 text-sm">{e.notes}</p> : null}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`ลบ ${e.name || e.plate || "รายการ"}`}
                  onClick={() => {
                    removeBlacklist(e.id);
                    toast.message("ลบออกจากแบล็คลิสแล้ว");
                  }}
                >
                  <Trash2 className="size-4" />
                  ลบ
                </Button>
              </Card>
            ))}
            {blList.length === 0 ? (
              <p className="rounded-xl bg-surface p-8 text-center text-sm text-muted shadow-border">
                {q.trim() ? "ไม่พบในแบล็คลิส" : "ยังไม่มีใครในแบล็คลิส"}
              </p>
            ) : null}
          </div>
        </div>
      )}

      <BlacklistAlert
        hits={alertHits}
        onClose={() => {
          setDismissedQuery(q.trim());
          setAlertHits([]);
        }}
      />
    </div>
  );
}
