import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/drive/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const code = url.searchParams.get("code") || "";
        const state = url.searchParams.get("state") || "";
        const origin = `${url.protocol}//${url.host}`;
        try {
          const { finishDriveConnect } = await import("@/lib/drive.server");
          const originBack = await finishDriveConnect(code, state);
          return Response.redirect(`${originBack}/settings?drive=connected`, 302);
        } catch {
          return Response.redirect(`${origin}/settings?drive=error`, 302);
        }
      },
    },
  },
});
