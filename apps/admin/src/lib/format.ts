export function formatNumber(value: number | null | undefined): string {
  return new Intl.NumberFormat("id-ID").format(value ?? 0);
}

export function formatMs(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 }).format(value)} ms`;
}

export function formatDateTimeWIB(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(date)} WIB`;
}

export function formatShortDate(dateStr: string): string {
  const date = new Date(dateStr.includes("T") ? dateStr : `${dateStr}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return dateStr;
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
  }).format(date);
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "Belum pernah";
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.round((Date.now() - ts) / 1000);
  if (diffSec < 60) return "Baru saja";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} menit lalu`;
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)} jam lalu`;
  return `${Math.floor(diffSec / 86_400)} hari lalu`;
}

export function statusBadgeClass(status: string): string {
  switch (status.toUpperCase()) {
    case "OPEN":
    case "FAILED":
    case "CRITICAL":
      return "bg-rose-100 text-rose-800 border-rose-200";
    case "ACKNOWLEDGED":
    case "WARNING":
    case "QUEUED":
    case "RUNNING":
      return "bg-amber-100 text-amber-800 border-amber-200";
    case "RESOLVED":
    case "SUCCESS":
    case "COMPLETED":
    case "READY":
    case "CONNECTED":
    case "CURRENT":
      return "bg-emerald-100 text-emerald-800 border-emerald-200";
    default:
      return "bg-slate-100 text-slate-700 border-slate-200";
  }
}

export function roleBadgeClass(role: string | null | undefined): string {
  switch ((role || "").toUpperCase()) {
    case "ADMIN":
      return "bg-violet-100 text-violet-800 border-violet-200";
    case "DOSEN":
      return "bg-sky-100 text-sky-800 border-sky-200";
    case "MAHASISWA":
      return "bg-emerald-100 text-emerald-800 border-emerald-200";
    default:
      return "bg-slate-100 text-slate-600 border-slate-200";
  }
}

export function sourceBadgeClass(source: string): string {
  switch (source.toUpperCase()) {
    case "FRONTEND_CLIENT":
    case "FRONTEND_BFF":
      return "bg-sky-100 text-sky-800 border-sky-200";
    case "BACKEND":
      return "bg-rose-100 text-rose-800 border-rose-200";
    case "AI_PIPELINE":
      return "bg-violet-100 text-violet-800 border-violet-200";
    case "OCR_PIPELINE":
      return "bg-amber-100 text-amber-800 border-amber-200";
    default:
      return "bg-slate-100 text-slate-700 border-slate-200";
  }
}

export class ApiClientError extends Error {
  status: number;
  body: Record<string, unknown>;

  constructor(message: string, status: number, body: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg =
      typeof data.error === "string"
        ? data.error
        : typeof data.detail === "string"
          ? data.detail
          : `Permintaan gagal (HTTP ${res.status})`;
    throw new ApiClientError(msg, res.status, data);
  }
  return data as T;
}
