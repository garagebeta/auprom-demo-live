import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";

export const SHOP_DRIVE_EMAIL = "drive.demo@test.invalid";

export type DriveFile = {
  fileId: string;
  name: string;
  mime: string;
  at: string;
};

export function isDriveRef(value: string): boolean {
  return value.startsWith("drive:");
}

export function driveIdOf(value: string): string {
  return value.startsWith("drive:") ? value.slice(6) : value;
}

type AuthContext = { userId: string; bearerToken?: string };

function ctx(context: unknown): AuthContext {
  const value = context as AuthContext;
  return { userId: value.userId, bearerToken: value.bearerToken };
}

export const driveStatusFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { ownerFromAuth } = await import("@/lib/garage-cloud.server");
    const { driveStatus } = await import("@/lib/drive.server");
    return driveStatus(await ownerFromAuth(ctx(context)));
  });

export const driveConnectUrlFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => z.object({ origin: z.string().url() }).parse(data))
  .handler(async ({ context, data }) => {
    const { ownerFromAuth } = await import("@/lib/garage-cloud.server");
    const { driveAuthUrl } = await import("@/lib/drive.server");
    const url = driveAuthUrl(await ownerFromAuth(ctx(context)), data.origin);
    return { url };
  });

export const driveDisconnectFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { ownerFromAuth } = await import("@/lib/garage-cloud.server");
    const { disconnectDrive } = await import("@/lib/drive.server");
    await disconnectDrive(await ownerFromAuth(ctx(context)));
    return { ok: true };
  });

const uploadSchema = z.object({
  jobNumber: z.string().min(1).max(40),
  plate: z.string().min(1).max(40),
  receivedAt: z.string().max(40),
  appointmentAt: z.string().max(40).optional(),
  createdAt: z.string().max(40).optional(),
  status: z.string().max(40),
  driveFolderId: z.string().max(120).optional(),
  otherFolderIds: z.array(z.string().max(120)).max(400).optional(),
  name: z.string().max(120),
  dataUrl: z.string().min(32).max(1_800_000),
});

export const uploadDrivePhotoFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => uploadSchema.parse(data))
  .handler(async ({ context, data }) => {
    const { ownerFromAuth } = await import("@/lib/garage-cloud.server");
    const { uploadJobPhoto } = await import("@/lib/drive.server");
    const saved = await uploadJobPhoto(
      await ownerFromAuth(ctx(context)),
      data,
      data.name,
      data.dataUrl,
      data.otherFolderIds,
    );
    return { ref: `drive:${saved.fileId}`, driveFolderId: saved.driveFolderId, file: saved };
  });

export const loadDriveThumbsFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => z.object({ ids: z.array(z.string().min(8).max(120)).max(24) }).parse(data))
  .handler(async ({ context, data }) => {
    const { ownerFromAuth } = await import("@/lib/garage-cloud.server");
    const { driveThumbLinks } = await import("@/lib/drive.server");
    return driveThumbLinks(await ownerFromAuth(ctx(context)), data.ids);
  });

export const loadDriveFilesFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => z.object({ ids: z.array(z.string().min(8).max(120)).max(20) }).parse(data))
  .handler(async ({ context, data }) => {
    const { ownerFromAuth } = await import("@/lib/garage-cloud.server");
    const { downloadDriveFile } = await import("@/lib/drive.server");
    const owner = await ownerFromAuth(ctx(context));
    const found: Record<string, string> = {};
    for (const id of data.ids) {
      found[id] = await downloadDriveFile(owner, id);
    }
    return found;
  });
