"use client";

import { useEffect } from "react";
import { reportClientError } from "@/shared/utils/telemetry";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    reportClientError({
      route: typeof window !== "undefined" ? window.location.pathname : "/",
      errorType: error.name || "GlobalError",
      message: error.message || "Terjadi kesalahan fatal pada aplikasi.",
      severity: "CRITICAL",
      meta: {
        component: "app/global-error.tsx",
        ...(error.digest ? { digest: error.digest } : {}),
      },
    });
  }, [error]);

  return (
    <html lang="id">
      <body className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-6 text-center text-slate-900">
        <div className="max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
          <h1 className="text-xl font-semibold">Terjadi kendala saat memuat halaman</h1>
          <p className="text-sm text-slate-600">
            Aplikasi mengalami gangguan tak terduga. Laporan teknis ringan telah dikirim otomatis.
          </p>
          {error.digest && <p className="font-mono text-xs text-slate-500">Kode: {error.digest}</p>}
          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => reset()}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              Coba lagi
            </button>
            <a
              href="/"
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              Kembali ke beranda
            </a>
          </div>
        </div>
      </body>
    </html>
  );
}
