"use client";

import { useQuery } from "@tanstack/react-query";
import { RefreshCw, Search } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  apiFetch,
  formatDateTimeWIB,
  formatNumber,
  roleBadgeClass,
  statusBadgeClass,
} from "@/lib/format";
import type { ActivityListResponse } from "@/lib/types";

export function ActivityView() {
  const searchParams = useSearchParams();
  const initialReqId = searchParams.get("requestId") || "";

  const [role, setRole] = useState("");
  const [action, setAction] = useState("");
  const [status, setStatus] = useState("");
  const [requestId, setRequestId] = useState(initialReqId);
  const [search, setSearch] = useState("");
  const [days, setDays] = useState(30);
  const [offset, setOffset] = useState(0);
  const limit = 50;

  useEffect(() => {
    const paramReq = searchParams.get("requestId") || "";
    if (paramReq) {
      setRequestId(paramReq);
      setOffset(0);
    }
  }, [searchParams]);

  const qs = new URLSearchParams({
    days: String(days),
    limit: String(limit),
    offset: String(offset),
    ...(role ? { role } : {}),
    ...(action ? { action } : {}),
    ...(status ? { status } : {}),
    ...(requestId.trim() ? { requestId: requestId.trim() } : {}),
    ...(search.trim() ? { search: search.trim() } : {}),
  }).toString();

  const query = useQuery({
    queryKey: ["admin-activity", qs],
    queryFn: () => apiFetch<ActivityListResponse>(`/api/admin/activity?${qs}`),
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600">
          Catatan kronologis aktivitas Dosen, Mahasiswa, dan Admin tanpa menyimpan isi jawaban atau
          kata sandi.
        </p>
        <button
          type="button"
          onClick={() => void query.refetch()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw size={13} className={query.isFetching ? "animate-spin" : ""} />
          Muat Ulang
        </button>
      </div>

      {/* Filters */}
      <div className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:grid-cols-2 lg:grid-cols-6">
        <div className="relative lg:col-span-2">
          <Search size={15} className="absolute top-3 left-3 text-slate-400" />
          <input
            type="text"
            placeholder="Cari nama, aksi, target ID..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setOffset(0);
            }}
            className="h-10 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-sm outline-none focus:border-emerald-500"
          />
        </div>
        <select
          aria-label="Filter role"
          value={role}
          onChange={(e) => {
            setRole(e.target.value);
            setOffset(0);
          }}
          className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-emerald-500"
        >
          <option value="">Semua Role</option>
          <option value="DOSEN">DOSEN</option>
          <option value="MAHASISWA">MAHASISWA</option>
          <option value="ADMIN">ADMIN</option>
        </select>
        <select
          aria-label="Filter aksi"
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            setOffset(0);
          }}
          className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-emerald-500"
        >
          <option value="">Semua Aksi</option>
          {query.data?.availableActions.map((act) => (
            <option key={act} value={act}>
              {act}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter status"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setOffset(0);
          }}
          className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-emerald-500"
        >
          <option value="">Semua Status</option>
          <option value="SUCCESS">SUCCESS</option>
          <option value="FAILED">FAILED</option>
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

      {requestId && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-900">
          <span>
            Filter Request ID: <strong className="font-mono">{requestId}</strong>
          </span>
          <button
            type="button"
            onClick={() => {
              setRequestId("");
              setOffset(0);
            }}
            className="ml-auto font-semibold text-emerald-700 underline"
          >
            Hapus filter
          </button>
        </div>
      )}

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Waktu (WIB)</th>
                <th className="px-4 py-3">Pelaku</th>
                <th className="px-4 py-3">Aksi & Target</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Request ID / IP</th>
                <th className="px-4 py-3">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {query.isLoading && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    Memuat log book aktivitas...
                  </td>
                </tr>
              )}
              {query.isError && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-rose-700">
                    {query.error instanceof Error ? query.error.message : "Gagal memuat log book."}
                  </td>
                </tr>
              )}
              {!query.isLoading && query.data?.items.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    Belum ada log aktivitas yang cocok dengan filter ini.
                  </td>
                </tr>
              )}
              {query.data?.items.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap px-4 py-3 align-top text-xs text-slate-600">
                    {formatDateTimeWIB(item.createdAt)}
                  </td>
                  <td className="px-4 py-3 align-top">
                    <p className="font-medium text-slate-900">{item.actorName || "Sistem"}</p>
                    {item.actorRole && (
                      <span
                        className={`mt-1 inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold ${roleBadgeClass(item.actorRole)}`}
                      >
                        {item.actorRole}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 align-top">
                    <p className="font-mono text-xs font-semibold text-slate-900">{item.action}</p>
                    {(item.targetType || item.targetId) && (
                      <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                        {item.targetType || ""} {item.targetId ? `· ${item.targetId}` : ""}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 align-top">
                    <span
                      className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(item.status)}`}
                    >
                      {item.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 align-top font-mono text-[11px] text-slate-600">
                    {item.requestId ? (
                      <button
                        type="button"
                        onClick={() => {
                          setRequestId(item.requestId || "");
                          setOffset(0);
                        }}
                        className="text-emerald-700 hover:underline"
                      >
                        {item.requestId}
                      </button>
                    ) : (
                      <span>—</span>
                    )}
                    {item.ipAddress && <p className="mt-0.5 text-slate-400">{item.ipAddress}</p>}
                  </td>
                  <td className="max-w-xs px-4 py-3 align-top">
                    {item.meta ? (
                      <code className="block truncate rounded bg-slate-100 px-2 py-1 text-[11px] text-slate-700">
                        {JSON.stringify(item.meta)}
                      </code>
                    ) : (
                      <span className="text-xs text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {query.data && query.data.total > limit && (
          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
            <span>
              Menampilkan {offset + 1}–{Math.min(offset + limit, query.data.total)} dari{" "}
              {formatNumber(query.data.total)}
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
                disabled={offset + limit >= query.data.total}
                onClick={() => setOffset(offset + limit)}
                className="rounded border border-slate-200 px-3 py-1 font-medium disabled:opacity-50"
              >
                Berikutnya
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
