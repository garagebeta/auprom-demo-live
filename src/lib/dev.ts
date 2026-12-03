import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";

type AuthContext = { userId: string; bearerToken?: string };

function ctx(context: unknown): AuthContext {
  const c = context as AuthContext;
  return { userId: c.userId, bearerToken: c.bearerToken };
}

export const devUnlockFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => z.object({ password: z.string().min(1).max(80) }).parse(data))
  .handler(async ({ context, data }) => {
    const { unlockDev } = await import("@/lib/dev.server");
    const auth = ctx(context);
    return unlockDev(auth.userId, auth.bearerToken, data.password);
  });

export const devInspectFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => z.object({ token: z.string().min(8).max(200) }).parse(data))
  .handler(async ({ context, data }) => {
    const { inspectDev } = await import("@/lib/dev.server");
    const auth = ctx(context);
    return inspectDev(auth.userId, auth.bearerToken, data.token);
  });

export const recordAccessFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) =>
    z
      .object({
        who: z.string().max(80).optional().catch(""),
        deviceId: z.string().max(80).optional().catch(""),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ context, data }) => {
    const { recordAccess } = await import("@/lib/dev.server");
    const auth = ctx(context);
    return recordAccess(auth.userId, auth.bearerToken, data.who || "", data.deviceId || "");
  });

export const loadDeviceSeatFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => z.object({ deviceId: z.string().max(80) }).parse(data))
  .handler(async ({ context, data }) => {
    const { loadDeviceSeat } = await import("@/lib/dev.server");
    const auth = ctx(context);
    return loadDeviceSeat(auth.userId, auth.bearerToken, data.deviceId);
  });

export const saveDeviceSeatFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) =>
    z
      .object({
        deviceId: z.string().max(80),
        name: z.string().max(80),
        nick: z.string().max(80).optional().catch(""),
        password: z.string().max(80).optional().catch(""),
      })
      .parse(data),
  )
  .handler(async ({ context, data }) => {
    const { saveDeviceSeat } = await import("@/lib/dev.server");
    const auth = ctx(context);
    return saveDeviceSeat(auth.userId, auth.bearerToken, data.deviceId, data.name, data.nick || "", data.password || "");
  });

export const devSetDeviceFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) =>
    z
      .object({
        token: z.string().min(8).max(200),
        ip: z.string().max(64),
        deviceId: z.string().max(80).optional().catch(""),
        name: z.string().min(1).max(80),
        nick: z.string().max(80).optional().catch(""),
      })
      .parse(data),
  )
  .handler(async ({ context, data }) => {
    const { reassignDeviceSeat } = await import("@/lib/dev.server");
    const auth = ctx(context);
    return reassignDeviceSeat(auth.userId, auth.bearerToken, data.token, data.ip, data.deviceId || "", data.name, data.nick || "");
  });

export const devDecideFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) =>
    z
      .object({
        token: z.string().min(8).max(200),
        text: z.string().min(1).max(400),
        status: z.enum(["approved", "rejected"]),
      })
      .parse(data),
  )
  .handler(async ({ context, data }) => {
    const { saveDecision } = await import("@/lib/dev.server");
    const auth = ctx(context);
    return saveDecision(auth.userId, auth.bearerToken, data.token, data.text, data.status);
  });

export const devRememberFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) =>
    z
      .object({
        token: z.string().min(8).max(200),
        lines: z.array(z.string().min(1).max(400)).max(12),
      })
      .parse(data),
  )
  .handler(async ({ context, data }) => {
    const { rememberAdvice } = await import("@/lib/dev.server");
    const auth = ctx(context);
    return rememberAdvice(auth.userId, auth.bearerToken, data.token, data.lines);
  });

export const devPublishVersionFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) =>
    z.object({ token: z.string().min(8).max(200), note: z.string().max(160).catch("") }).parse(data),
  )
  .handler(async ({ context, data }) => {
    const { publishVersion } = await import("@/lib/dev.server");
    const auth = ctx(context);
    return publishVersion(auth.userId, auth.bearerToken, data.token, data.note);
  });

export const devRestoreVersionFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) =>
    z
      .object({
        token: z.string().min(8).max(200),
        id: z.string().min(3).max(80),
        confirm: z.string().min(1).max(40),
      })
      .parse(data),
  )
  .handler(async ({ context, data }) => {
    const { restoreVersion } = await import("@/lib/dev.server");
    const auth = ctx(context);
    return restoreVersion(auth.userId, auth.bearerToken, data.token, data.id, data.confirm);
  });

export const devAdviseFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) =>
    z.object({ token: z.string().min(8).max(200), summary: z.string().max(4000) }).parse(data),
  )
  .handler(async ({ context, data }) => {
    const { adviseDev } = await import("@/lib/dev.server");
    const auth = ctx(context);
    return adviseDev(auth.userId, auth.bearerToken, data.token, data.summary);
  });
