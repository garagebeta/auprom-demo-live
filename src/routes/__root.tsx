import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { AuthProvider } from "@/lib/auth/provider";
import { PreviewHostBridge } from "@/components/preview-host-bridge";
import { AuthFrame } from "@/components/auth-frame";
import { AppErrorComponent } from "@/lib/error-component";
import { Toaster } from "sonner";
import { VersionWatch } from "@/components/version-watch";
import appCss from "../styles.css?url";

const APP_NAME = "อู่พร้อม";

export const Route = createRootRoute({
  errorComponent: AppErrorComponent,
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: APP_NAME },
      { name: "theme-color", content: "#243038" },
      // เว็บสาธิต: ห้ามเครื่องมือค้นหาเก็บ
      { name: "robots", content: "noindex, nofollow, noarchive" },
      {
        name: "description",
        content: "ระบบรับรถ ติดตามงานซ่อม ส่งรถ และรายงานกำไรสำหรับอู่ซ่อมรถยนต์",
      },
    ],
    links: [
      { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      {
        rel: "preconnect",
        href: "https://fonts.gstatic.com",
        crossOrigin: "anonymous",
      },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Prompt:wght@400;500;600;700&family=Sarabun:wght@400;500;600;700&display=swap",
      },
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/__grok/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/__grok/icon-180.png" },
    ],
  }),
  component: RootLayout,
});

function RootLayout() {
  return (
    <html lang="th" className="antialiased" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        <PreviewHostBridge />
        <AuthProvider>
          <AuthFrame>
            <Outlet />
          </AuthFrame>
          <VersionWatch />
          <Toaster
            position="top-center"
            toastOptions={{
              className: "font-sans",
            }}
          />
        </AuthProvider>
        <Scripts />
      </body>
    </html>
  );
}
