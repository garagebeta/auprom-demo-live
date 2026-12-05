import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

export const requestSignupOtpFn = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z.object({ email: z.string().min(3).max(120), name: z.string().max(80).catch("") }).parse(data),
  )
  .handler(async ({ data }) => {
    const { assertSameSiteRequest } = await import("@/lib/auth/isolation.server");
    assertSameSiteRequest();
    const { requestSignupOtp } = await import("@/lib/signup-gate.server");
    return requestSignupOtp(data.email, data.name);
  });

export const verifySignupOtpFn = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z.object({ email: z.string().min(3).max(120), code: z.string().min(4).max(12) }).parse(data),
  )
  .handler(async ({ data }) => {
    const { assertSameSiteRequest } = await import("@/lib/auth/isolation.server");
    assertSameSiteRequest();
    const { verifySignupOtp } = await import("@/lib/signup-gate.server");
    return verifySignupOtp(data.email, data.code);
  });

export const loginOptionsFn = createServerFn({ method: "GET" }).handler(async () => {
  const { demoLockFrom } = await import("@/lib/demo-lock");
  return { locked: demoLockFrom(process.env).locked };
});

