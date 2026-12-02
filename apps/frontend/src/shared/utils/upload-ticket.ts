import { getErrorMessage } from "./api-error";

export type UploadPurpose = "submission" | "scan-page" | "reference-document";

export interface UploadTarget {
  /** Where to POST: the backend itself (production) or the regular /api route (local). */
  url: string;
  /** Extra request headers (the upload ticket), empty when going through /api. */
  headers: Record<string, string>;
}

interface Ticket {
  url: string;
  token: string;
  expiresAt: number;
}

// Reused while still comfortably valid: a scan of many pages asks the BFF only once.
const REUSE_MARGIN_MS = 60_000;
const cache = new Map<string, Ticket>();

/**
 * Where the browser should send an upload.
 *
 * In production a Vercel function only accepts a request body of about 4.5 MB, so the BFF
 * issues a 5-minute ticket and the browser uploads straight to the backend. Without
 * BACKEND_PUBLIC_URL (local development, Docker) the BFF answers `url: null` and the upload
 * goes through `fallbackUrl` as before.
 */
export async function resolveUploadTarget(
  classId: string,
  assignmentId: string,
  purpose: UploadPurpose,
  fallbackUrl: string,
): Promise<UploadTarget> {
  const key = `${purpose}:${classId}:${assignmentId}`;
  const cached = cache.get(key);
  if (cached && cached.expiresAt - Date.now() > REUSE_MARGIN_MS) {
    return { url: cached.url, headers: { Authorization: `Bearer ${cached.token}` } };
  }

  const res = await fetch("/api/upload-ticket", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ classId, assignmentId, purpose }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(getErrorMessage(data, "Gagal menyiapkan unggahan"));
  }
  if (typeof data.url !== "string" || typeof data.token !== "string") {
    return { url: fallbackUrl, headers: {} };
  }
  const expiresIn = typeof data.expiresIn === "number" ? data.expiresIn : 300;
  cache.set(key, { url: data.url, token: data.token, expiresAt: Date.now() + expiresIn * 1000 });
  return { url: data.url, headers: { Authorization: `Bearer ${data.token}` } };
}

/** Forget a ticket the backend refused (expired, clock skew), so the next call asks again. */
export function forgetUploadTicket(classId: string, assignmentId: string, purpose: UploadPurpose) {
  cache.delete(`${purpose}:${classId}:${assignmentId}`);
}
