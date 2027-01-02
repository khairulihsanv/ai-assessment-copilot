"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, ExternalLink, RefreshCw, Search, X } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  apiFetch,
  formatDateTimeWIB,
  formatNumber,
  roleBadgeClass,
  sourceBadgeClass,
  statusBadgeClass,
} from "@/lib/format";
import type { ErrorDetailResponse, ErrorsListResponse } from "@/lib/types";

const SOURCES = ["", "BACKEND", "FRONTEND_CLIENT", "FRONTEND_BFF", "AI_PIPELINE", "OCR_PIPELINE"];
const STATUSES = ["", "OPEN", "ACKNOWLEDGED", "RESOLVED"];
const SEVERITIES = ["", "CRITICAL", "ERROR", "WARNING"];

export function ErrorsView() {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const [source, setSource] = useState("");
  const [status, setStatus] = useState("");
  const [severity, setSeverity] = useState("");
  const [days, setDays] = useState(30);
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get("open"));
  const [copiedReq, setCopiedReq] = useState(false);
  const limit = 30;

  useEffect(() => {
    const paramOpen = searchParams.get("open");
    if (paramOpen) setSelectedId(paramOpen);
  }, [searchParams]);

  const queryString = new URLSearchParams({
    days: String(days),
    limit: String(limit),
    offset: String(offset),
    ...(source ? { source } : {}),
    ...(status ? { status } : {}),
    ...(severity ? { severity } : {}),
    ...(search.trim() ? { search: search.trim() } : {}),
  }).toString();

  const list = useQuery({
    queryKey: ["admin-errors", queryString],
    queryFn: () => apiFetch<ErrorsListResponse>(`/api/admin/errors?${queryString}`),
  });

  const detail = useQuery({
    queryKey: ["admin-error-detail", selectedId],
    queryFn: () => apiFetch<ErrorDetailResponse>(`/api/admin/errors/${selectedId}`),
    enabled: Boolean(selectedId),
  });

  const updateStatus = useMutation({
    mutationFn: ({
      id,
      nextStatus,
    }: {
      id: string;
      nextStatus: "OPEN" | "ACKNOWLEDGED" | "RESOLVED";
    }) =>
      apiFetch<ErrorDetailResponse>(`/api/admin/errors/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-errors"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-error-detail", selectedId] });
      void queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
    },
  });

  const copyRequestId = async (reqId: string) => {
    try {
      await navigator.clipboard.writeText(reqId);
      setCopiedReq(true);
      setTimeout(() => setCopiedReq(false), 1500);
    } catch {
      // Clipboard may be unavailable on non-HTTPS dev origins.
    }
  };

  const summary = list.data?.summary;

  return (
    <div className="space-y-5">
      {/* Status summary strip */}
      <div className="flex flex-wrap items-center gap-2">
        {(["OPEN", "ACKNOWLEDGED", "RESOLVED"] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => {
              setStatus(status === s ? "" : s);
              setOffset(0);
            }}
            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              status === s
                ? "border-slate-900 bg-slate-900 text-white"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            <span>{s}</span>
            <span className="tabular-nums opacity-80">
              {formatNumber(summary?.byStatus[s] ?? 0)}
            </span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => void list.refetch()}
          className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw size={13} className={list.isFetching ? "animate-spin" : ""} />
          Muat Ulang
        </button>
      </div>

      {/* Filters */}
      <div className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative lg:col-span-2">
          <Search size={15} className="absolute top-3 left-3 text-slate-400" />
          <input
            type="text"
            placeholder="Cari pesan, route, error type, request_id..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setOffset(0);
            }}
            className="h-10 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-sm outline-none focus:border-emerald-500"
          />
        </div>
        <select
          aria-label="Filter sumber error"
          value={source}
          onChange={(e) => {
            setSource(e.target.value);
            setOffset(0);
          }}
          className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-emerald-500"
        >
          {SOURCES.map((s) => (
            <option key={s || "all"} value={s}>
              {s || "Semua Sumber"}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter severity"
          value={severity}
          onChange={(e) => {
            setSeverity(e.target.value);
            setOffset(0);
          }}
          className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-emerald-500"
        >
          {SEVERITIES.map((s) => (
            <option key={s || "all"} value={s}>
              {s || "Semua Level"}
            </option>
          ))}
        </select>
        <select
          aria-label="Rentang waktu"
          value={days}
          onChange={(e) => {
            setDays(Number(e.target.value));
            setOffset(0);
          }}
          className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-emerald-500"
        >
          <option value={7}>7 hari terakhir</option>
          <option value={30}>30 hari terakhir</option>
          <option value={90}>90 hari terakhir</option>
        </select>
      </div>

      {/* Status filter pills fallback when reset */}
      {STATUSES.length > 0 && status && (
        <div className="text-xs text-slate-600">
          Filter status aktif: <span className="font-semibold">{status}</span>{" "}
          <button
            type="button"
            onClick={() => setStatus("")}
            className="ml-1 font-medium text-emerald-700 underline"
          >
            Hapus
          </button>
        </div>
      )}

      {/* Error table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Sumber / Level</th>
                <th className="px-4 py-3">Pesan & Route</th>
                <th className="px-4 py-3 text-right">Kejadian</th>
                <th className="px-4 py-3">Terakhir</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.isLoading && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                    Memuat daftar error...
                  </td>
                </tr>
              )}
              {list.isError && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-rose-700">
                    {list.error instanceof Error ? list.error.message : "Gagal memuat error."}
                  </td>
                </tr>
              )}
              {!list.isLoading && list.data?.items.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                    Tidak ada error yang cocok dengan filter ini.
                  </td>
                </tr>
              )}
              {list.data?.items.map((item) => (
                <tr
                  key={item.id}
                  onClick={() => setSelectedId(item.id)}
                  className="cursor-pointer transition hover:bg-slate-50"
                >
                  <td className="px-4 py-3 align-top">
                    <div className="flex flex-col items-start gap-1">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${sourceBadgeClass(item.source)}`}
                      >
                        {item.source}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${statusBadgeClass(item.severity)}`}
                      >
                        {item.severity}
                      </span>
                    </div>
                  </td>
                  <td className="max-w-md px-4 py-3 align-top">
                    <p className="line-clamp-2 font-medium text-slate-900">
                      {item.message || item.errorType || "Error tanpa pesan"}
                    </p>
                    <p className="mt-0.5 truncate font-mono text-xs text-slate-500">
                      {item.method ? `${item.method} ` : ""}
                      {item.route || "—"}
                      {item.httpStatus ? ` · HTTP ${item.httpStatus}` : ""}
                      {item.requestId ? ` · req:${item.requestId}` : ""}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-right align-top font-semibold text-slate-900 tabular-nums">
                    ×{formatNumber(item.occurrences)}
                  </td>
                  <td className="px-4 py-3 align-top text-xs text-slate-600">
                    {formatDateTimeWIB(item.lastSeenAt)}
                  </td>
                  <td className="px-4 py-3 align-top">
                    <span
                      className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(item.status)}`}
                    >
                      {item.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {list.data && list.data.total > limit && (
          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
            <span>
              Menampilkan {offset + 1}–{Math.min(offset + limit, list.data.total)} dari{" "}
              {formatNumber(list.data.total)}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - limit))}
                className="rounded border border-slate-200 px-3 py-1 font-medium disabled:opacity-50"
              >
                Sebelumnya
              </button>
              <button
                type="button"
                disabled={offset + limit >= list.data.total}
                onClick={() => setOffset(offset + limit)}
                className="rounded border border-slate-200 px-3 py-1 font-medium disabled:opacity-50"
              >
                Berikutnya
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Error detail modal / drawer */}
      {selectedId && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50">
          <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h2 className="text-base font-semibold text-slate-900">Detail Error & Korelasi</h2>
              <button
                type="button"
                aria-label="Tutup detail error"
                onClick={() => setSelectedId(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5">
              {detail.isLoading && (
                <p className="py-8 text-center text-sm text-slate-500">Memuat detail error...</p>
              )}
              {detail.isError && (
                <p className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
                  {detail.error instanceof Error ? detail.error.message : "Gagal memuat detail."}
                </p>
              )}
              {detail.data && (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded border px-2 py-0.5 text-xs font-semibold ${sourceBadgeClass(detail.data.source)}`}
                    >
                      {detail.data.source}
                    </span>
                    <span
                      className={`rounded border px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(detail.data.severity)}`}
                    >
                      {detail.data.severity}
                    </span>
                    <span
                      className={`rounded border px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(detail.data.status)}`}
                    >
                      {detail.data.status}
                    </span>
                    <span className="ml-auto text-xs font-medium text-slate-600 tabular-nums">
                      ×{formatNumber(detail.data.occurrences)} kejadian
                    </span>
                  </div>

                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      {detail.data.errorType || "Error"}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm font-medium text-slate-900">
                      {detail.data.message || "—"}
                    </p>
                  </div>

                  <dl className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs">
                    <div>
                      <dt className="text-slate-500">Route</dt>
                      <dd className="mt-0.5 font-mono text-slate-900">
                        {detail.data.method ? `${detail.data.method} ` : ""}
                        {detail.data.route || "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">HTTP Status</dt>
                      <dd className="mt-0.5 font-mono text-slate-900">
                        {detail.data.httpStatus ?? "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Pertama Muncul</dt>
                      <dd className="mt-0.5 text-slate-900">
                        {formatDateTimeWIB(detail.data.firstSeenAt)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Terakhir Muncul</dt>
                      <dd className="mt-0.5 text-slate-900">
                        {formatDateTimeWIB(detail.data.lastSeenAt)}
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-slate-500">Request ID (Benang Merah FE ↔ BE)</dt>
                      <dd className="mt-1 flex flex-wrap items-center gap-2">
                        <span className="rounded bg-white px-2 py-1 font-mono text-slate-900 ring-1 ring-slate-200">
                          {detail.data.requestId || "tidak tersedia"}
                        </span>
                        {detail.data.requestId && (
                          <>
                            <button
                              type="button"
                              onClick={() => void copyRequestId(detail.data!.requestId!)}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                            >
                              {copiedReq ? <Check size={12} /> : <Copy size={12} />}
                              {copiedReq ? "Disalin" : "Salin"}
                            </button>
                            <Link
                              href={`/activity?requestId=${encodeURIComponent(detail.data.requestId)}`}
                              className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100"
                            >
                              Lihat di Log Book
                              <ExternalLink size={11} />
                            </Link>
                          </>
                        )}
                      </dd>
                    </div>
                  </dl>

                  {/* Resolution actions */}
                  <div className="flex flex-wrap gap-2">
                    {(["OPEN", "ACKNOWLEDGED", "RESOLVED"] as const).map((nextStatus) => (
                      <button
                        key={nextStatus}
                        type="button"
                        disabled={detail.data?.status === nextStatus || updateStatus.isPending}
                        onClick={() => updateStatus.mutate({ id: detail.data!.id, nextStatus })}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                          nextStatus === "RESOLVED"
                            ? "border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-500"
                            : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        Tandai {nextStatus}
                      </button>
                    ))}
                  </div>

                  {/* Correlated errors */}
                  {detail.data.correlatedErrors.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Error Terkait (Request ID sama)
                      </h3>
                      <div className="space-y-2">
                        {detail.data.correlatedErrors.map((ce) => (
                          <button
                            key={ce.id}
                            type="button"
                            onClick={() => setSelectedId(ce.id)}
                            className="block w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-left transition hover:border-emerald-400"
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${sourceBadgeClass(ce.source)}`}
                              >
                                {ce.source}
                              </span>
                              <span className="font-mono text-xs text-slate-600">
                                {ce.route || "—"}
                              </span>
                            </div>
                            <p className="mt-1 text-xs font-medium text-slate-900">
                              {ce.message || ce.errorType}
                            </p>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Correlated activities */}
                  {detail.data.correlatedActivities.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Jejak Aktivitas (Request ID sama)
                      </h3>
                      <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                        {detail.data.correlatedActivities.map((act) => (
                          <div
                            key={act.id}
                            className="flex items-center justify-between px-3 py-2 text-xs"
                          >
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-semibold text-slate-900">
                                {act.action}
                              </span>
                              {act.actorRole && (
                                <span
                                  className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${roleBadgeClass(act.actorRole)}`}
                                >
                                  {act.actorRole}
                                </span>
                              )}
                            </div>
                            <span className="text-slate-500">
                              {formatDateTimeWIB(act.createdAt)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {detail.data.stackTrace && (
                    <div className="space-y-1.5">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Stack Trace
                      </h3>
                      <pre className="max-h-72 overflow-auto rounded-lg bg-slate-950 p-3.5 text-xs leading-relaxed text-slate-100">
                        {detail.data.stackTrace}
                      </pre>
                    </div>
                  )}

                  {detail.data.meta && (
                    <div className="space-y-1.5">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Metadata Tersanitasi
                      </h3>
                      <pre className="overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-800">
                        {JSON.stringify(detail.data.meta, null, 2)}
                      </pre>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
