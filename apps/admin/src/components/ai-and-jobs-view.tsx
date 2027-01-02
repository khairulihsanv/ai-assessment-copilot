"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Loader2,
  RefreshCw,
  Trash2,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import { apiFetch, formatDateTimeWIB, formatNumber, statusBadgeClass } from "@/lib/format";
import type { AiAuditEntry, AiUsageRow, AiUseCaseSettings, JobsResponse } from "@/lib/types";

type TabId = "ai" | "jobs" | "maintenance";

interface TestResult {
  ok: boolean;
  latencyMs: number | null;
  error: string | null;
  provider: string;
  model: string;
}

const textOrNull = (v: string) => (v.trim() === "" ? null : v.trim());
const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v));

function UseCaseCard({ item, onSaved }: { item: AiUseCaseSettings; onSaved: () => void }) {
  const [provider, setProvider] = useState(item.overrides.provider ?? "");
  const [model, setModel] = useState(item.overrides.model ?? "");
  const [timeoutSec, setTimeoutSec] = useState(
    item.overrides.timeout_seconds !== null ? String(item.overrides.timeout_seconds) : "",
  );
  const [enabled, setEnabled] = useState(
    item.overrides.enabled === null ? "" : item.overrides.enabled ? "true" : "false",
  );
  const [fallbackModel, setFallbackModel] = useState(item.overrides.fallback_model ?? "");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  const activeProviderMeta = item.providers.find(
    (p) => p.id === (provider || item.effective.provider),
  );

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      await apiFetch(`/api/admin/ai/settings/${item.useCase}`, {
        method: "PUT",
        body: JSON.stringify({
          provider: textOrNull(provider),
          model: textOrNull(model),
          timeout_seconds: numOrNull(timeoutSec),
          enabled: enabled === "" ? null : enabled === "true",
          fallback_model: item.supportsFallback ? textOrNull(fallbackModel) : null,
        }),
      });
      setMessage({ kind: "ok", text: "Tersimpan. Berlaku tanpa restart server." });
      onSaved();
    } catch (e) {
      setMessage({ kind: "err", text: e instanceof Error ? e.message : "Gagal menyimpan." });
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    setSaving(true);
    setMessage(null);
    try {
      await apiFetch(`/api/admin/ai/settings/${item.useCase}`, { method: "DELETE" });
      setProvider("");
      setModel("");
      setTimeoutSec("");
      setEnabled("");
      setFallbackModel("");
      setMessage({ kind: "ok", text: "Override dihapus. Kembali ke bawaan environment." });
      onSaved();
    } catch (e) {
      setMessage({ kind: "err", text: e instanceof Error ? e.message : "Gagal mereset." });
    } finally {
      setSaving(false);
    }
  };

  const testConn = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiFetch<TestResult>(`/api/admin/ai/settings/${item.useCase}/test`, {
        method: "POST",
      });
      setTestResult(res);
    } catch (e) {
      setTestResult({
        ok: false,
        latencyMs: null,
        error: e instanceof Error ? e.message : "Tes koneksi gagal.",
        provider: item.effective.provider,
        model: item.effective.model,
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{item.label}</h3>
          <p className="mt-0.5 font-mono text-xs text-slate-500">
            Aktif: {item.effective.provider} · {item.effective.model}
          </p>
        </div>
        <span
          className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
            item.effective.enabled
              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
              : "border-slate-200 bg-slate-100 text-slate-600"
          }`}
        >
          {item.effective.enabled ? "Aktif" : "Nonaktif"}
        </span>
      </div>

      {activeProviderMeta?.external && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>{item.externalWarning}</span>
        </div>
      )}

      {activeProviderMeta && !activeProviderMeta.keyInstalled && activeProviderMeta.external && (
        <div className="mt-2 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          <KeyRound size={14} />
          <span>Kunci API untuk provider ini belum terpasang di environment server.</span>
        </div>
      )}

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">Provider</label>
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
            className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm outline-none focus:border-emerald-500"
          >
            <option value="">Bawaan env ({item.environment.provider})</option>
            {item.providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id} {p.external ? "(eksternal)" : "(lokal)"}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">Model</label>
          <input
            type="text"
            placeholder={`Bawaan: ${item.environment.model}`}
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-sm outline-none focus:border-emerald-500"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">Timeout (detik)</label>
          <input
            type="number"
            min={5}
            max={1800}
            placeholder={`Bawaan: ${item.environment.timeoutSeconds}`}
            value={timeoutSec}
            onChange={(e) => setTimeoutSec(e.target.value)}
            className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-sm outline-none focus:border-emerald-500"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">Status</label>
          <select
            value={enabled}
            onChange={(e) => setEnabled(e.target.value)}
            className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm outline-none focus:border-emerald-500"
          >
            <option value="">Bawaan env ({item.environment.enabled ? "Aktif" : "Nonaktif"})</option>
            <option value="true">Aktif</option>
            <option value="false">Nonaktif</option>
          </select>
        </div>
        {item.supportsFallback && (
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Model Cadangan (provider yang sama)
            </label>
            <input
              type="text"
              placeholder="Kosongkan untuk tanpa cadangan"
              value={fallbackModel}
              onChange={(e) => setFallbackModel(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-sm outline-none focus:border-emerald-500"
            />
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => void save()}
          className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
        >
          {saving ? "Menyimpan..." : "Simpan"}
        </button>
        <button
          type="button"
          disabled={testing}
          onClick={() => void testConn()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
        >
          {testing && <Loader2 size={13} className="animate-spin" />}
          Tes Koneksi
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => void reset()}
          className="ml-auto text-xs font-medium text-slate-500 hover:text-slate-800 hover:underline"
        >
          Reset ke env
        </button>
      </div>

      {message && (
        <p
          className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
            message.kind === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          {message.text}
        </p>
      )}
      {testResult && (
        <div
          className={`mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
            testResult.ok
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          {testResult.ok ? (
            <CheckCircle2 size={14} className="mt-0.5 shrink-0" />
          ) : (
            <XCircle size={14} className="mt-0.5 shrink-0" />
          )}
          <span>
            {testResult.ok
              ? `Terhubung ke ${testResult.provider}/${testResult.model} (${testResult.latencyMs ?? 0} ms).`
              : `Gagal: ${testResult.error || "Koneksi tidak tersedia"}`}
          </span>
        </div>
      )}
    </div>
  );
}

export function AiAndJobsView() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<TabId>("ai");
  const [jobStatusFilter, setJobStatusFilter] = useState("");
  const [retentionDays, setRetentionDays] = useState(60);
  const [pruneResult, setPruneResult] = useState<Record<string, number> | null>(null);

  const settingsQuery = useQuery({
    queryKey: ["admin-ai-settings"],
    queryFn: () => apiFetch<{ useCases: AiUseCaseSettings[] }>("/api/admin/ai/settings"),
    enabled: tab === "ai",
  });

  const usageQuery = useQuery({
    queryKey: ["admin-ai-usage"],
    queryFn: () => apiFetch<{ days: number; rows: AiUsageRow[] }>("/api/admin/ai/usage?days=30"),
    enabled: tab === "ai",
  });

  const auditQuery = useQuery({
    queryKey: ["admin-ai-audit"],
    queryFn: () => apiFetch<{ entries: AiAuditEntry[] }>("/api/admin/ai/audit?limit=25"),
    enabled: tab === "ai",
  });

  const jobsQuery = useQuery({
    queryKey: ["admin-jobs", jobStatusFilter],
    queryFn: () =>
      apiFetch<JobsResponse>(
        `/api/admin/jobs${jobStatusFilter ? `?status=${encodeURIComponent(jobStatusFilter)}` : ""}`,
      ),
    enabled: tab === "jobs",
  });

  const pruneMut = useMutation({
    mutationFn: () =>
      apiFetch<{ retentionDays: number; deleted: Record<string, number> }>(
        "/api/admin/maintenance/prune",
        {
          method: "POST",
          body: JSON.stringify({ retentionDays }),
        },
      ),
    onSuccess: (res) => {
      setPruneResult(res.deleted);
      void queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
    },
  });

  return (
    <div className="space-y-5">
      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {(
          [
            { id: "ai", label: "Pengaturan AI" },
            { id: "jobs", label: "Antrean Job & Evaluasi" },
            { id: "maintenance", label: "Pemeliharaan Log" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
              tab === t.id
                ? "bg-slate-900 text-white"
                : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "ai" && (
        <div className="space-y-6">
          {settingsQuery.isLoading && (
            <p className="py-10 text-center text-sm text-slate-500">Memuat pengaturan AI...</p>
          )}
          {settingsQuery.isError && (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
              {settingsQuery.error instanceof Error
                ? settingsQuery.error.message
                : "Gagal memuat pengaturan AI."}
            </p>
          )}
          <div className="grid gap-5 lg:grid-cols-2">
            {settingsQuery.data?.useCases.map((uc) => (
              <UseCaseCard
                key={uc.useCase}
                item={uc}
                onSaved={() => {
                  void queryClient.invalidateQueries({ queryKey: ["admin-ai-settings"] });
                  void queryClient.invalidateQueries({ queryKey: ["admin-ai-audit"] });
                }}
              />
            ))}
          </div>

          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="text-sm font-semibold text-slate-900">Pemakaian AI 30 Hari</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Use Case</th>
                    <th className="px-4 py-2.5">Provider / Model</th>
                    <th className="px-4 py-2.5 text-right">Calls</th>
                    <th className="px-4 py-2.5 text-right">Gagal</th>
                    <th className="px-4 py-2.5 text-right">Prompt / Output Tokens</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(usageQuery.data?.rows ?? []).length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                        Belum ada pemakaian AI dalam 30 hari terakhir.
                      </td>
                    </tr>
                  )}
                  {(usageQuery.data?.rows ?? []).map((row) => (
                    <tr key={`${row.useCase}-${row.provider}-${row.model}`}>
                      <td className="px-4 py-2.5 font-semibold text-slate-900">{row.useCase}</td>
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-600">
                        {row.provider} · {row.model}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {formatNumber(row.calls)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-rose-700">
                        {formatNumber(row.failedCalls)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-600">
                        {formatNumber(row.promptTokens)} / {formatNumber(row.completionTokens)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="text-sm font-semibold text-slate-900">Riwayat Perubahan AI</h2>
            </div>
            <div className="divide-y divide-slate-100">
              {(auditQuery.data?.entries ?? []).length === 0 && (
                <p className="px-5 py-8 text-center text-sm text-slate-500">
                  Belum ada perubahan pengaturan AI.
                </p>
              )}
              {(auditQuery.data?.entries ?? []).map((entry) => (
                <div key={entry.id} className="px-5 py-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {entry.useCase} · {entry.changedBy}
                    </span>
                    <span className="text-slate-500">{formatDateTimeWIB(entry.changedAt)}</span>
                  </div>
                  <code className="mt-1 block overflow-x-auto rounded bg-slate-50 px-2 py-1 text-[11px] text-slate-700">
                    {JSON.stringify(entry.changes)}
                  </code>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {tab === "jobs" && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Filter status job"
              value={jobStatusFilter}
              onChange={(e) => setJobStatusFilter(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium outline-none"
            >
              <option value="">Semua Status Job</option>
              <option value="QUEUED">QUEUED</option>
              <option value="RUNNING">RUNNING</option>
              <option value="SUCCEEDED">SUCCEEDED</option>
              <option value="FAILED">FAILED</option>
            </select>
            <button
              type="button"
              onClick={() => void jobsQuery.refetch()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw size={13} className={jobsQuery.isFetching ? "animate-spin" : ""} />
              Muat Ulang
            </button>
          </div>

          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="text-sm font-semibold text-slate-900">50 Antrean Job Terbaru</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[740px] text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Tipe</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Attempts</th>
                    <th className="px-4 py-2.5">Dibuat</th>
                    <th className="px-4 py-2.5">Error</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(jobsQuery.data?.jobs ?? []).length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                        Tidak ada job tercatat.
                      </td>
                    </tr>
                  )}
                  {(jobsQuery.data?.jobs ?? []).map((j) => (
                    <tr key={j.id}>
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-900">{j.type}</td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${statusBadgeClass(j.status)}`}
                        >
                          {j.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-xs tabular-nums">
                        {j.attempts}/{j.maxAttempts}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">
                        {formatDateTimeWIB(j.createdAt)}
                      </td>
                      <td className="max-w-xs truncate px-4 py-2.5 text-xs text-rose-700">
                        {j.errorMessage || j.errorCode || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="text-sm font-semibold text-slate-900">50 Evaluation Runs Terbaru</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Submission ID</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Provider / Model</th>
                    <th className="px-4 py-2.5">Waktu</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(jobsQuery.data?.evaluationRuns ?? []).length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                        Belum ada evaluasi AI tercatat.
                      </td>
                    </tr>
                  )}
                  {(jobsQuery.data?.evaluationRuns ?? []).map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-900">
                        {r.submissionId}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${statusBadgeClass(r.status)}`}
                        >
                          {r.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-600">
                        {r.provider || "—"} · {r.model || "—"}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">
                        {formatDateTimeWIB(r.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {tab === "maintenance" && (
        <section className="max-w-xl rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-base font-semibold text-slate-900">Bersihkan Log Lama</h2>
          <p className="mt-1 text-sm text-slate-600">
            Menghapus log aktivitas lama, error yang sudah berstatus <code>RESOLVED</code> melewati
            masa retensi, serta metrik per jam yang berusia lebih dari 1 tahun. Data akademik dan
            nilai mahasiswa tidak tersentuh.
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <select
              aria-label="Retensi log"
              value={retentionDays}
              onChange={(e) => setRetentionDays(Number(e.target.value))}
              className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none"
            >
              <option value={30}>Simpan 30 hari terakhir</option>
              <option value={60}>Simpan 60 hari terakhir</option>
              <option value={90}>Simpan 90 hari terakhir</option>
              <option value={180}>Simpan 180 hari terakhir</option>
            </select>

            <button
              type="button"
              disabled={pruneMut.isPending}
              onClick={() => {
                if (
                  window.confirm(
                    `Hapus permanen log aktivitas dan error RESOLVED yang lebih tua dari ${retentionDays} hari?`,
                  )
                ) {
                  pruneMut.mutate();
                }
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-60"
            >
              <Trash2 size={15} />
              {pruneMut.isPending ? "Membersihkan..." : "Jalankan Pembersihan"}
            </button>
          </div>

          {pruneMut.isError && (
            <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {pruneMut.error instanceof Error ? pruneMut.error.message : "Gagal membersihkan log."}
            </p>
          )}
          {pruneResult && (
            <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
              <p className="font-semibold">Pembersihan selesai:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 tabular-nums">
                <li>Log aktivitas dihapus: {formatNumber(pruneResult.activityLogs)}</li>
                <li>Error event dihapus: {formatNumber(pruneResult.errorEvents)}</li>
                <li>Metrik HTTP per jam dihapus: {formatNumber(pruneResult.httpMetricsHourly)}</li>
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
