import jwt from "jsonwebtoken";
import { cookies } from "next/headers";
import { BACKEND_OFFLINE_MESSAGE } from "@/server/api/backend-offline";
import { resolveAuthSecret } from "@/shared/utils/auth-secret";

export async function getSessionToken(): Promise<string | undefined> {
  try {
    const cookieStore = await cookies();
    return cookieStore.get("dexa_session")?.value;
  } catch {
    return undefined;
  }
}

/**
 * Signs a valid internal JWT token for backend authentication from server-side handlers
 * or when proxying with an authenticated session.
 */
export function signInternalToken(user?: { id?: string; role?: string; tv?: number }): string {
  if (!user || !user.id) return "";
  // INTERNAL_API_SECRET → SECRET_KEY → AUTH_SECRET → NEXTAUTH_SECRET (see resolveAuthSecret)
  const secret = resolveAuthSecret();
  if (!secret) {
    throw new Error(
      "INTERNAL_API_SECRET belum dikonfigurasi; tidak dapat menandatangani token internal.",
    );
  }
  const now = Math.floor(Date.now() / 1000);
  return jwt.sign(
    {
      sub: String(user.id),
      id: String(user.id),
      role: user.role,
      // Carries the session's token version so the backend can refuse it after logout.
      tv: user.tv ?? 0,
      iat: now,
      exp: now + 3600,
      iss: "dexa-backend",
      aud: "dexa-client",
    },
    secret,
    { algorithm: "HS256" },
  );
}

/** How long an upload ticket stays valid. It is checked when the upload starts, not when it ends. */
export const UPLOAD_TICKET_SECONDS = 300;

/** What a ticket may be used for. The backend accepts a ticket only on the endpoint of its purpose. */
export type UploadPurpose = "submission" | "scan-page" | "reference-document";

/**
 * A short-lived token that lets the browser POST to exactly one backend path, for one purpose.
 *
 * Vercel caps a request body that passes through a function at about 4.5 MB, so large
 * documents go straight to the backend. The ticket is bound to the user (`sub`), to the
 * assignment (inside `path`) and to the purpose; the browser never sees the session token.
 * The backend accepts it only on `path` for `purpose` (see `upload_user` in the backend)
 * and refuses it everywhere else.
 */
export function signUploadTicket(
  user: { id: string; role?: string; tv?: number },
  path: string,
  purpose: UploadPurpose,
): string {
  const secret = resolveAuthSecret();
  if (!secret) {
    throw new Error(
      "INTERNAL_API_SECRET belum dikonfigurasi; tidak dapat menandatangani token unggah.",
    );
  }
  const now = Math.floor(Date.now() / 1000);
  return jwt.sign(
    {
      sub: String(user.id),
      id: String(user.id),
      role: user.role,
      tv: user.tv ?? 0,
      scope: "upload",
      purpose,
      path,
      iat: now,
      exp: now + UPLOAD_TICKET_SECONDS,
      iss: "dexa-backend",
      aud: "dexa-client",
    },
    secret,
    { algorithm: "HS256" },
  );
}

function createRequestId(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 16);
}

/**
 * Forwards requests to the FastAPI backend.
 * Automatically injects the user's authentic dexa_session cookie as Bearer token
 * if no Authorization header was explicitly provided.
 */
export async function forwardToBackend(url: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers || {});
  const requestId = headers.get("x-request-id")?.trim() || createRequestId();
  headers.set("x-request-id", requestId);
  const isTelemetry = url.includes("/telemetry/");

  try {
    const authHeader = headers.get("Authorization");

    // Inject authentic session token if no auth header, or if it is empty/falsy
    if (
      !authHeader ||
      authHeader.trim() === "Bearer" ||
      authHeader.trim() === "Bearer undefined" ||
      authHeader.trim() === "Bearer null" ||
      authHeader.trim() === "Bearer "
    ) {
      const token = await getSessionToken();
      if (token) {
        headers.set("Authorization", `Bearer ${token}`);
      }
    }
    const res = await fetch(url, {
      ...init,
      headers,
    });
    // A gateway error (tunnel up, backend down) has no JSON body from FastAPI.
    const isJson = res.headers.get("content-type")?.includes("application/json") ?? false;
    if ((res.status === 502 || res.status === 503 || res.status === 504) && !isJson) {
      if (!isTelemetry) {
        console.error(`[Backend Gateway Error] request_id=${requestId} status=${res.status}`);
      }
      return backendOffline(requestId);
    }
    return res;
  } catch (error) {
    if (!isTelemetry) {
      console.error(`[Backend Proxy Error] request_id=${requestId}:`, error);
    }
    return backendOffline(requestId);
  }
}

function backendOffline(requestId?: string): Response {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (requestId) {
    headers["x-request-id"] = requestId;
  }
  return new Response(
    JSON.stringify({
      error: BACKEND_OFFLINE_MESSAGE,
      code: "BACKEND_OFFLINE",
      requestId,
    }),
    {
      status: 503,
      headers,
    },
  );
}
