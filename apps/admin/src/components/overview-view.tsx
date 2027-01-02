"use client";

import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Database,
  Globe,
  RefreshCw,
  Server,
  Users,
  Workflow,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import {
  apiFetch,
  formatDateTimeWIB,
  formatMs,
  formatNumber,
  formatRelativeTime,
  roleBadgeClass,
  sourceBadgeClass,
  statusBadgeClass,
} from "@/lib/format";
import type { HealthProbeResponse, OverviewResponse } from "@/lib/types";

function StatusPill({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
        ok
          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
          : "border-rose-200 bg-rose-50 text-rose-700"
      }`}
    >
      {ok ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
      {label}
    </span>
  );
}

function aiStateReady(ai: unknown): boolean {
  if (typeof ai === "string") return ai.toLowerCase() === "ready";
  if (ai && typeof ai === "object") {
    const vals = Object.values(ai as Record<string, unknown>);
    return vals.length > 0 && vals.some((v) => String(v).toLowerCase() === "ready");
  }
  return false;
}

export function OverviewView() {
  const [autoRefresh, setAutoRefresh] = useState(true);
  const refetchInterval = autoRefresh ? 30_000 : false;

  const probe = useQuery({
    queryKey: ["health-probe"],
    queryFn: () => apiFetch<HealthProbeResponse>("/api/health-probe"),
    refetchInterval,
  });

  const overview = useQuery({
    queryKey: ["admin-overview"],
    queryFn: () => apiFetch<OverviewResponse>("/api/admin/overview"),
    refetchInterval,
  });

  const handleRefresh = () => {
    void probe.refetch();
    void overview.refetch();
  };

  const kpis = overview.data?.kpis;
  const be = probe.data?.backend;
  const fe = probe.data?.frontend;
  const dbOk = overview.data?.system.database === "connected" || be?.database === "connected";
  const migOk = overview.data?.system.migrations === "current" || be?.migrations === "current";
  const aiOk = aiStateReady(be?.ai ?? overview.data?.system.ai);

  return (
    <div className="space-y-6">
      {/* Header action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm text-slate-600">
            Pantauan langsung Frontend Utama, Backend API, Database, Error, dan aktivitas pengguna.
          </p>
          {probe.data?.checkedAt && (
            <p className="mt-0.5 text-xs text-slate-500">
              Terakhir diperiksa: {formatDateTimeWIB(probe.data.checkedAt)}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-emerald-600"
            />
            Auto 30 dtk
          </label>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={probe.isFetching || overview.isFetching}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
          >
            <RefreshCw
              size={14}
              className={probe.isFetching || overview.isFetching ? "animate-spin" : ""}
            />
            Refresh
          </button>
        </div>
      </div>

      {/* Live system probes */}
      <section aria-label="Status live sistem" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <Globe size={15} className="text-sky-600" />
              Frontend (Vercel)
            </span>
            <StatusPill ok={Boolean(fe?.ok)} label={fe?.ok ? "Online" : "Gangguan"} />
          </div>
          <p className="mt-3 text-lg font-semibold text-slate-900 tabular-nums">
            {fe ? formatMs(fe.latencyMs) : "—"}
          </p>
          <p className="mt-1 truncate text-xs text-slate-500">
            {fe ? `HTTP ${fe.httpStatus ?? "ERR"} · ${fe.url}` : "Memeriksa status..."}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <Server size={15} className="text-emerald-600" />
              Backend (FastAPI)
            </span>
            <StatusPill ok={Boolean(be?.ok)} label={be?.ok ? "Online" : "Offline"} />
          </div>
          <p className="mt-3 text-lg font-semibold text-slate-900 tabular-nums">
            {be ? formatMs(be.latencyMs) : "—"}
          </p>
          <p className="mt-1 truncate text-xs text-slate-500">
            {be ? `HTTP ${be.httpStatus ?? "ERR"} · ${be.url}` : "Memeriksa status..."}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <Database size={15} className="text-indigo-600" />
              Database & Migrasi
            </span>
            <StatusPill
              ok={dbOk && migOk}
              label={dbOk ? (migOk ? "Siap" : "Perlu Migrasi") : "Putus"}
            />
          </div>
          <p className="mt-3 text-lg font-semibold text-slate-900 capitalize">
            {overview.data?.system.database ?? be?.database ?? "—"}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Migrasi: {overview.data?.system.migrations ?? be?.migrations ?? "—"}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <Bot size={15} className="text-violet-600" />
              Model AI
            </span>
            <StatusPill ok={aiOk} label={aiOk ? "Ready" : "Tidak Siap"} />
          </div>
          <p className="mt-3 text-lg font-semibold text-slate-900 tabular-nums">
            {kpis ? `${formatNumber(kpis.aiCalls24h)} panggilan` : "—"}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {kpis
              ? `${formatNumber(kpis.aiTokens24h)} token (24j) · ${formatNumber(kpis.aiFailed24h)} gagal`
              : "Memuat pemakaian AI..."}
          </p>
        </div>
      </section>

      {overview.isError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          Gagal memuat data ringkasan admin:{" "}
          {overview.error instanceof Error ? overview.error.message : "Backend tidak terjangkau."}
        </div>
      )}

      {/* 6 KPI cards */}
      <section aria-label="KPI 24 jam" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">Pengguna</span>
            <Users size={16} />
          </div>
          <p className="mt-2 text-3xl font-bold text-slate-900 tabular-nums">
            {kpis ? formatNumber(kpis.totalUsers) : "—"}
          </p>
          <p className="mt-2 text-xs text-slate-600">
            {kpis
              ? `Aktif 24j: ${formatNumber(kpis.activeUsers24h)} · 7h: ${formatNumber(kpis.activeUsers7d)} · Nonaktif: ${formatNumber(kpis.inactiveUsersCount)}`
              : "Memuat..."}
          </p>
          {kpis && (
            <p className="mt-1 text-xs text-slate-500">
              Dosen {formatNumber(kpis.usersByRole.DOSEN)} · Mahasiswa{" "}
              {formatNumber(kpis.usersByRole.MAHASISWA)} · Admin{" "}
              {formatNumber(kpis.usersByRole.ADMIN)}
            </p>
          )}
        </div>

        <Link
          href="/errors"
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-rose-300"
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">Error Aktif</span>
            <AlertTriangle
              size={16}
              className={kpis && kpis.openErrors > 0 ? "text-rose-600" : ""}
            />
          </div>
          <p className="mt-2 text-3xl font-bold text-slate-900 tabular-nums">
            {kpis ? formatNumber(kpis.openErrors) : "—"}
          </p>
          <p className="mt-2 text-xs text-slate-600">
            {kpis
              ? `24j terakhir: ${formatNumber(kpis.errorsLast24h)} (FE ${formatNumber(kpis.frontendErrors24h)} · BE ${formatNumber(kpis.backendErrors24h)})`
              : "Memuat..."}
          </p>
          <p className="mt-1 text-xs font-medium text-emerald-700">Buka Error Monitor →</p>
        </Link>

        <Link
          href="/traffic"
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-emerald-300"
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">Trafik API (24j)</span>
            <Activity size={16} />
          </div>
          <p className="mt-2 text-3xl font-bold text-slate-900 tabular-nums">
            {kpis ? formatNumber(kpis.requestsLast24h) : "—"}
          </p>
          <p className="mt-2 text-xs text-slate-600">
            Rata-rata latensi: {kpis ? formatMs(kpis.avgLatencyMs24h) : "—"}
          </p>
          <p className="mt-1 text-xs font-medium text-emerald-700">Lihat Arus User & Funnel →</p>
        </Link>

        <Link
          href="/ai"
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-amber-300"
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">Antrean Job</span>
            <Workflow size={16} />
          </div>
          <p className="mt-2 text-3xl font-bold text-slate-900 tabular-nums">
            {kpis ? formatNumber(kpis.runningJobs) : "—"}
          </p>
          <p className="mt-2 text-xs text-slate-600">
            {kpis ? `Gagal 24j terakhir: ${formatNumber(kpis.failedJobs24h)}` : "Memuat..."}
          </p>
          <p className="mt-1 text-xs font-medium text-emerald-700">Pantau Job & AI →</p>
        </Link>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">AI & Token (24j)</span>
            <Bot size={16} />
          </div>
          <p className="mt-2 text-3xl font-bold text-slate-900 tabular-nums">
            {kpis ? formatNumber(kpis.aiTokens24h) : "—"}
          </p>
          <p className="mt-2 text-xs text-slate-600">
            {kpis
              ? `${formatNumber(kpis.aiCalls24h)} panggilan · ${formatNumber(kpis.aiFailed24h)} gagal`
              : "Memuat..."}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">Data Akademik</span>
            <Database size={16} />
          </div>
          <p className="mt-2 text-3xl font-bold text-slate-900 tabular-nums">
            {kpis ? formatNumber(kpis.totalSubmissions) : "—"}
          </p>
          <p className="mt-2 text-xs text-slate-600">
            {kpis
              ? `Kelas ${formatNumber(kpis.totalClasses)} · Tugas ${formatNumber(kpis.totalAssignments)} · Nilai rilis ${formatNumber(kpis.releasedGrades)}`
              : "Memuat..."}
          </p>
        </div>
      </section>

      {/* Bottom 2 columns */}
      <section className="grid gap-6 xl:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900">Error Aktif Terbaru</h2>
            <Link href="/errors" className="text-xs font-medium text-emerald-700 hover:underline">
              Lihat semua
            </Link>
          </div>
          <div className="divide-y divide-slate-100">
            {overview.data?.recentErrors.length === 0 && (
              <p className="px-5 py-8 text-center text-sm text-slate-500">
                Tidak ada error aktif saat ini.
              </p>
            )}
            {overview.data?.recentErrors.map((err) => (
              <Link
                key={err.id}
                href={`/errors?open=${encodeURIComponent(err.id)}`}
                className="block px-5 py-3.5 transition hover:bg-slate-50"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${sourceBadgeClass(err.source)}`}
                  >
                    {err.source}
                  </span>
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${statusBadgeClass(err.severity)}`}
                  >
                    {err.severity}
                  </span>
                  <span className="ml-auto text-xs text-slate-500 tabular-nums">
                    ×{formatNumber(err.occurrences)} · {formatRelativeTime(err.lastSeenAt)}
                  </span>
                </div>
                <p className="mt-1.5 line-clamp-1 text-sm font-medium text-slate-900">
                  {err.message || err.errorType || "Error tanpa pesan"}
                </p>
                <p className="mt-0.5 truncate font-mono text-xs text-slate-500">
                  {err.route || "—"} {err.requestId ? `· req:${err.requestId}` : ""}
                </p>
              </Link>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900">Log Book Terbaru</h2>
            <Link href="/activity" className="text-xs font-medium text-emerald-700 hover:underline">
              Lihat semua
            </Link>
          </div>
          <div className="divide-y divide-slate-100">
            {overview.data?.recentActivities.length === 0 && (
              <p className="px-5 py-8 text-center text-sm text-slate-500">
                Belum ada aktivitas tercatat.
              </p>
            )}
            {overview.data?.recentActivities.map((act) => (
              <div key={act.id} className="flex items-start justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-900">
                      {act.action}
                    </span>
                    {act.actorRole && (
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${roleBadgeClass(act.actorRole)}`}
                      >
                        {act.actorRole}
                      </span>
                    )}
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${statusBadgeClass(act.status)}`}
                    >
                      {act.status}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-slate-500">
                    {act.actorName || "Sistem"}
                    {act.targetType ? ` · ${act.targetType}` : ""}
                    {act.targetId ? ` (${act.targetId.slice(0, 12)})` : ""}
                  </p>
                </div>
                <span className="shrink-0 text-xs text-slate-500">
                  {formatRelativeTime(act.createdAt)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
