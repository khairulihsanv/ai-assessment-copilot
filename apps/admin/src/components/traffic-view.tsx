"use client";

import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { BarTrendChart, FunnelChart } from "@/components/charts";
import { apiFetch, formatMs, formatNumber, formatShortDate, statusBadgeClass } from "@/lib/format";
import type { TrafficResponse } from "@/lib/types";

export function TrafficView() {
  const [days, setDays] = useState(14);

  const query = useQuery({
    queryKey: ["admin-traffic", days],
    queryFn: () => apiFetch<TrafficResponse>(`/api/admin/traffic?days=${days}`),
  });

  const data = query.data;
  const funnelSteps = data
    ? [
        { label: "Pengguna Terdaftar", value: data.funnel.registeredUsers },
        { label: "Mahasiswa Masuk Kelas", value: data.funnel.enrolledStudents },
        { label: "Kelas Aktif", value: data.funnel.activeClasses },
        { label: "Tugas Dipublikasi", value: data.funnel.publishedAssignments },
        { label: "Total Pengumpulan", value: data.funnel.totalSubmissions },
        { label: "Pengumpulan via Scan/OCR", value: data.funnel.scannedSubmissions },
        { label: "Draf AI Dibuat", value: data.funnel.aiDraftedSubmissions },
        { label: "Nilai Dirilis Dosen", value: data.funnel.releasedGrades },
      ]
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600">
          Arus penggunaan harian, funnel alur akademik Dexa, trafik API per jam, serta statistik OCR
          dan model AI.
        </p>
        <div className="flex items-center gap-2">
          <div className="flex overflow-hidden rounded-lg border border-slate-200 bg-white">
            {[7, 14, 30, 90].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`px-3 py-1.5 text-xs font-semibold transition ${
                  days === d ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-50"
                }`}
              >
                {d}h
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw size={13} className={query.isFetching ? "animate-spin" : ""} />
            Muat Ulang
          </button>
        </div>
      </div>

      {query.isError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {query.error instanceof Error ? query.error.message : "Gagal memuat data arus user."}
        </div>
      )}

      {/* Funnel & daily DAU */}
      <div className="grid gap-6 xl:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="text-sm font-semibold text-slate-900">Funnel Alur Utama Dexa</h2>
          <p className="mt-0.5 mb-4 text-xs text-slate-500">
            Rasio total kumulatif dari pengguna terdaftar hingga nilai akhir dirilis.
          </p>
          {query.isLoading ? (
            <p className="py-10 text-center text-sm text-slate-500">Memuat funnel...</p>
          ) : (
            <FunnelChart steps={funnelSteps} />
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="text-sm font-semibold text-slate-900">Aktivitas Pengguna Harian</h2>
          <p className="mt-0.5 mb-4 text-xs text-slate-500">
            Jumlah pengguna aktif unik per hari vs pengumpulan tugas ({days} hari).
          </p>
          {query.isLoading ? (
            <p className="py-10 text-center text-sm text-slate-500">Memuat grafik...</p>
          ) : (
            <BarTrendChart
              primaryLabel="Pengguna Aktif"
              secondaryLabel="Pengumpulan Tugas"
              primaryColor="bg-emerald-600"
              secondaryColor="bg-sky-500"
              data={(data?.dailyActivity ?? []).map((d) => {
                const activeTotal = d.activeDosen + d.activeMahasiswa + d.activeAdmin;
                return {
                  label: formatShortDate(d.date),
                  value: activeTotal,
                  secondary: d.submissionsCount,
                  tooltip: `${d.date} · Aktif ${activeTotal} (D:${d.activeDosen} M:${d.activeMahasiswa} A:${d.activeAdmin}) · Baru:${d.newUsers} · Kumpul:${d.submissionsCount}`,
                };
              })}
            />
          )}
        </section>
      </div>

      {/* Hourly HTTP traffic */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="text-sm font-semibold text-slate-900">Trafik HTTP & Error Per Jam</h2>
        <p className="mt-0.5 mb-4 text-xs text-slate-500">
          Agregasi dari buffer metrik backend (`http_metrics_hourly`).
        </p>
        {query.isLoading ? (
          <p className="py-10 text-center text-sm text-slate-500">Memuat trafik HTTP...</p>
        ) : (
          <BarTrendChart
            primaryLabel="Total Request"
            secondaryLabel="Error (4xx + 5xx)"
            primaryColor="bg-slate-800"
            secondaryColor="bg-rose-500"
            data={(data?.hourlyTraffic ?? []).slice(-48).map((h) => {
              const dt = new Date(h.bucketStart);
              const label = Number.isNaN(dt.getTime())
                ? h.bucketStart
                : new Intl.DateTimeFormat("id-ID", {
                    timeZone: "Asia/Jakarta",
                    day: "2-digit",
                    hour: "2-digit",
                  }).format(dt);
              const errTotal = h.error4xxCount + h.error5xxCount;
              return {
                label,
                value: h.totalCount,
                secondary: errTotal,
                tooltip: `${label} · Req:${h.totalCount} · 4xx:${h.error4xxCount} · 5xx:${h.error5xxCount} · Avg:${h.avgDurationMs}ms · Max:${h.maxDurationMs}ms`,
              };
            })}
          />
        )}
      </section>

      {/* Top routes */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Top 15 Endpoint Backend</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Method & Route</th>
                <th className="px-4 py-3 text-right">Requests</th>
                <th className="px-4 py-3 text-right">Error Rate</th>
                <th className="px-4 py-3 text-right">Avg Latensi</th>
                <th className="px-4 py-3 text-right">Max Latensi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.topRoutes ?? []).length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    Belum ada metrik endpoint pada rentang ini.
                  </td>
                </tr>
              )}
              {(data?.topRoutes ?? []).map((r) => (
                <tr key={`${r.method}-${r.route}`} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-900">
                    <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                      {r.method}
                    </span>
                    {r.route}
                  </td>
                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                    {formatNumber(r.totalCount)}
                  </td>
                  <td
                    className={`px-4 py-2.5 text-right tabular-nums ${
                      r.errorRate >= 0.05 ? "font-semibold text-rose-700" : "text-slate-600"
                    }`}
                  >
                    {(r.errorRate * 100).toFixed(1)}%
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-slate-600">
                    {formatMs(r.avgDurationMs)}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-slate-600">
                    {formatMs(r.maxDurationMs)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* OCR & AI stats */}
      <div className="grid gap-6 xl:grid-cols-2">
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="border-b border-slate-100 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900">Statistik OCR ({days} hari)</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Engine</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Halaman</th>
                  <th className="px-4 py-2.5 text-right">Avg Conf.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.ocrStats ?? []).length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                      Belum ada data halaman scan.
                    </td>
                  </tr>
                )}
                {(data?.ocrStats ?? []).map((o) => (
                  <tr key={`${o.engine}-${o.status}`}>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-900">{o.engine}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${statusBadgeClass(o.status)}`}
                      >
                        {o.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                      {formatNumber(o.count)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-600">
                      {o.avgConfidence !== null ? `${Math.round(o.avgConfidence * 100)}%` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="border-b border-slate-100 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Pemakaian Model AI ({days} hari)
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Use Case / Model</th>
                  <th className="px-4 py-2.5 text-right">Calls</th>
                  <th className="px-4 py-2.5 text-right">Gagal</th>
                  <th className="px-4 py-2.5 text-right">Tokens</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.aiStats ?? []).length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                      Belum ada pemakaian AI tercatat.
                    </td>
                  </tr>
                )}
                {(data?.aiStats ?? []).map((a) => (
                  <tr key={`${a.useCase}-${a.provider}-${a.model}`}>
                    <td className="px-4 py-2.5">
                      <p className="text-xs font-semibold text-slate-900">{a.useCase}</p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {a.provider} · {a.model}
                      </p>
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                      {formatNumber(a.calls)}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right tabular-nums ${
                        a.failedCalls > 0 ? "font-semibold text-rose-700" : "text-slate-600"
                      }`}
                    >
                      {formatNumber(a.failedCalls)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-600">
                      {formatNumber(a.promptTokens + a.completionTokens)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
