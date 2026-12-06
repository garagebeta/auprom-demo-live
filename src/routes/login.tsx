import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import {
  GROK_PROVIDERS,
  authClient,
  authEnabled,
  persistBearerToken,
  signIn,
} from "@/lib/auth/client";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { loginOptionsFn, requestSignupOtpFn, verifySignupOtpFn } from "@/lib/signup-gate";

export const Route = createFileRoute("/login")({
  loader: () => loginOptionsFn(),
  component: Login,
});

const LAST_EMAIL_KEY = "ou-prom.last-email";

function Login() {
  const { locked } = Route.useLoaderData();
  const { user, isPending } = useCurrentUserState();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState(() => {
    if (typeof window === "undefined") return "";
    try {
      return window.localStorage.getItem(LAST_EMAIL_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [otpOk, setOtpOk] = useState(false);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/" />;

  async function sendOtp() {
    setBusy(true);
    try {
      const result = await requestSignupOtpFn({ data: { email: email.trim(), name: name.trim() } });
      setOtpOk(false);
      toast.success(result.sent ? "ส่ง OTP ไปที่อีเมล Developer แล้ว" : "ส่งคำขอแล้ว ถ้าอีเมลยังไม่เข้า ให้ Developer เปิดดูในคอนโซลผู้ดูแลระบบ (เว็บแยก)");
      // DEMO (synthetic *.invalid only): show the test code on screen
      if (result.testCode) toast.message(`รหัสทดสอบ (เดโม): ${result.testCode}`, { duration: 60_000 });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "ส่ง OTP ไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  async function confirmOtp() {
    setBusy(true);
    try {
      await verifySignupOtpFn({ data: { email: email.trim(), code: otp } });
      setOtpOk(true);
      toast.success("OTP ตรงแล้ว สมัครรหัสผ่านใหม่ได้");
    } catch (err) {
      setOtpOk(false);
      toast.error(err instanceof Error ? err.message : "รหัสไม่ตรง");
    } finally {
      setBusy(false);
    }
  }

  async function onEmail(e: FormEvent) {
    e.preventDefault();
    if (!email.trim() || password.length < 8) {
      toast.error("ใส่อีเมล และรหัสผ่านอย่างน้อย 8 ตัว");
      return;
    }
    if (mode === "signup" && !otpOk) {
      toast.error("ต้องกรอก OTP ที่ Developer ได้รับทางอีเมลให้ตรงก่อน");
      return;
    }
    setBusy(true);
    try {
      if (mode === "signup") {
        const { data, error } = await authClient.signUp.email({
          email: email.trim(),
          password,
          name: name.trim() || email.trim(),
          callbackURL: "/",
        });
        if (error) throw new Error(error.message ?? "สมัครไม่สำเร็จ");
        persistBearerToken(data?.token);
      } else {
        const { data, error } = await authClient.signIn.email({
          email: email.trim(),
          password,
          callbackURL: "/",
          rememberMe: true,
        });
        if (error) throw new Error(error.message ?? "เข้าสู่ระบบไม่สำเร็จ");
        persistBearerToken(data?.token);
      }
      try {
        window.localStorage.setItem(LAST_EMAIL_KEY, email.trim());
      } catch {
        /* ignore */
      }
      await authClient.getSession();
      window.location.assign("/");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "เข้าสู่ระบบไม่สำเร็จ");
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-bg px-4 py-10 text-foreground">
      <Card className="w-full max-w-sm p-6">
        <p className="text-xs font-medium tracking-wide text-muted">อู่พร้อม</p>
        <h1 className="font-display mt-1 text-2xl font-semibold tracking-tight">
          เข้าสู่ระบบอู่
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          ใช้ อีเมลเดียวกัน ทุกเครื่อง ข้อมูลอู่ผูกกับอีเมล ไม่ผูกกับมือถือหรือคอม
          เครื่องนี้จำการเข้าสู่ระบบไว้จนกว่าจะกดออกจากระบบ
          {isPending ? " ถ้าเคยเข้าไว้ ระบบจะพาเข้าอู่ให้เอง" : ""}
        </p>

        {authEnabled && !locked ? (
          <div className="mt-5 grid gap-2">
            {GROK_PROVIDERS.map((p) => (
              <Button
                key={p.providerId}
                type="button"
                variant="secondary"
                className="w-full"
                onClick={() => signIn(p.providerId, { callbackURL: "/" })}
              >
                เข้าสู่ระบบด้วย {p.label}
              </Button>
            ))}
          </div>
        ) : authEnabled ? null : (
          <p className="mt-5 text-sm text-muted">ระบบล็อกอินยังไม่เปิด</p>
        )}

        {locked ? (
          <div className="mt-5" />
        ) : (
          <div className="my-5 flex items-center gap-3 text-xs text-subtle">
            <span className="h-px flex-1 bg-border" />
            หรือใช้อีเมลของอู่
            <span className="h-px flex-1 bg-border" />
          </div>
        )}

        <form onSubmit={onEmail} className="grid gap-3">
          {mode === "signup" ? (
            <Field label="ชื่ออู่ / ชื่อผู้ใช้">
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="อู่พร้อม"
              />
            </Field>
          ) : null}
          <Field label="อีเมล">
            <Input
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setOtpOk(false);
              }}
              placeholder="garage@email.com"
              autoComplete="email"
              required
            />
          </Field>
          <Field label="รหัสผ่าน">
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="อย่างน้อย 8 ตัว"
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              required
              disabled={mode === "signup" && !otpOk}
            />
          </Field>
          {mode === "signup" ? (
            <div className="grid gap-2 rounded-lg bg-surface-2 p-3">
              <p className="text-sm text-muted">
                สมัครสมาชิกใหม่ใช้ไม่ได้จนกว่า Developer จะอนุญาต ระบบส่ง OTP ไปที่อีเมลผู้ดูแลก่อน
              </p>
              <Button
                type="button"
                variant="secondary"
                disabled={busy || !email.trim()}
                onClick={() => void sendOtp()}
              >
                ส่ง OTP ให้ Developer
              </Button>
              <Field label="รหัส OTP">
                <Input
                  inputMode="numeric"
                  value={otp}
                  onChange={(e) => {
                    setOtp(e.target.value);
                    setOtpOk(false);
                  }}
                  placeholder="6 หลัก"
                  autoComplete="one-time-code"
                />
              </Field>
              <Button type="button" variant="secondary" disabled={busy || otp.replace(/\D/g, "").length !== 6} onClick={() => void confirmOtp()}>
                ยืนยัน OTP
              </Button>
              {otpOk ? <p className="text-sm">ยืนยันแล้ว สมัครรหัสผ่านใหม่ได้ภายใน 30 นาที</p> : null}
            </div>
          ) : null}
          <Button type="submit" disabled={busy || (mode === "signup" && !otpOk)} className="mt-1 w-full">
            {mode === "signup" ? "สมัครบัญชีอู่" : "เข้าสู่ระบบด้วยอีเมล"}
          </Button>
        </form>
        <p className="mt-6 text-center text-sm text-muted">
          ลูกค้าไม่ต้องเข้าสู่ระบบ{" "}
          <a href="/benz" className="font-medium text-accent hover:underline">
            เว็บนัดบริการ Benz
          </a>
        </p>

        {locked ? null : (
          <button
            type="button"
            className="mt-4 w-full text-center text-sm text-accent hover:underline"
            onClick={() => setMode(mode === "signup" ? "signin" : "signup")}
          >
            {mode === "signup" ? "มีบัญชีแล้ว — เข้าสู่ระบบ" : "ยังไม่มีบัญชี — สมัครให้อู่"}
          </button>
        )}
      </Card>
    </main>
  );
}
