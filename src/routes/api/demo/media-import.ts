import { createFileRoute } from "@tanstack/react-router";

// เว็บสาธิตโหมดฐานข้อมูลเท่านั้น: เจ้าของอู่ส่งรูปที่คัดลอกจากระบบจริง (ตรวจ sha256 ทุกไฟล์ก่อนเขียน) — ดู importVerifiedMedia
export const Route = createFileRoute("/api/demo/media-import")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const { getSessionUser } = await import("@/lib/auth/verify.server");
          const user = await getSessionUser();
          if (!user?.id) return Response.json({ error: "ต้องล็อกอิน" }, { status: 401 });
          const { ownerFromAuth, importVerifiedMedia } = await import("@/lib/garage-cloud.server");
          const owner = await ownerFromAuth({ userId: user.id });
          const body = (await request.json()) as { items?: unknown[] };
          const result = await importVerifiedMedia(owner, body.items ?? []);
          return Response.json(result);
        } catch (err) {
          const message = err instanceof Error ? err.message : "นำเข้าไม่สำเร็จ";
          return Response.json({ error: message.slice(0, 200) }, { status: 403 });
        }
      },
    },
  },
});
