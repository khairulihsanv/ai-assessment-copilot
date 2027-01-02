"use client";

import Link from "next/link";
import { useEffect } from "react";
import { reportClientError } from "@/shared/utils/telemetry";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    reportClientError({
      route: typeof window !== "undefined" ? window.location.pathname : "/",
      errorType: error.name || "AppError",
      message: error.message || "Terjadi kesalahan saat memuat halaman.",
      severity: "ERROR",
      meta: {
        component: "app/error.tsx",
        ...(error.digest ? { digest: error.digest } : {}),
      },
    });
  }, [error]);

  return (
    <main className="flex min-h-[70vh] flex-col items-center justify-center px-6 py-16 text-center">
      <div className="max-w-md space-y-4 rounded-xl border border-border bg-card p-8 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">
          Dexa Assessment
        </p>
        <h1 className="text-xl font-semibold text-foreground">
          Terjadi kendala saat memuat halaman
        </h1>
        <p className="text-sm text-muted-foreground">
          Laporan teknis ringan telah dikirim otomatis agar tim dapat segera meninjau. Silakan coba
          muat ulang halaman ini.
        </p>
        {error.digest && (
          <p className="font-mono text-xs text-muted-foreground">Kode: {error.digest}</p>
        )}
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => reset()}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:opacity-90"
          >
            Coba lagi
          </button>
          <Link
            href="/"
            className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:bg-muted"
          >
            Kembali ke beranda
          </Link>
        </div>
      </div>
    </main>
  );
}
