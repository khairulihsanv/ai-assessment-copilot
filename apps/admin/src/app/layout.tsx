import type { Metadata } from "next";
import { QueryProvider } from "@/components/query-provider";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Dexa Admin — Pusat Kendali & Monitoring",
    template: "%s | Dexa Admin",
  },
  description:
    "Portal administrasi terisolasi untuk memantau error FE/BE, log book aktivitas, arus user, akun, dan pengaturan AI Dexa Assessment.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <body className="min-h-screen antialiased">
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
