import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";

type AuthContext = { userId: string; bearerToken?: string };

function ctx(context: unknown): AuthContext {
  const c = context as AuthContext;
  return { userId: c.userId, bearerToken: c.bearerToken };
}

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
    const { recordAccess } = await import("@/lib/device-seats.server");
    const auth = ctx(context);
    return recordAccess(auth.userId, auth.bearerToken, data.who || "", data.deviceId || "");
  });

export const loadDeviceSeatFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => z.object({ deviceId: z.string().max(80) }).parse(data))
  .handler(async ({ context, data }) => {
    const { loadDeviceSeat } = await import("@/lib/device-seats.server");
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
      })
      .parse(data),
  )
  .handler(async ({ context, data }) => {
    const { saveDeviceSeat } = await import("@/lib/device-seats.server");
    const auth = ctx(context);
    return saveDeviceSeat(auth.userId, auth.bearerToken, data.deviceId, data.name, data.nick || "");
  });
