import jwt from "jsonwebtoken";
import { cookies } from "next/headers";

export const ADMIN_COOKIE_NAME = "dexa_admin_session";
export const ADMIN_BACKEND_URL = (process.env.BACKEND_URL || "http://127.0.0.1:3001").replace(
  /\/+$/,
  "",
);
export const ADMIN_FRONTEND_URL = (
  process.env.FRONTEND_URL || "https://dexa-assessment-project.vercel.app"
).replace(/\/+$/, "");

export interface AdminSessionUser {
  id: string;
  name: string;
  email: string;
  role: "ADMIN";
  tv: number;
}

export interface AdminSession {
  user: AdminSessionUser;
  token: string;
}

export function resolveAdminAuthSecret(): string {
  return (
    process.env.INTERNAL_API_SECRET ||
    process.env.SECRET_KEY ||
    process.env.AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    ""
  );
}

export async function getAdminToken(): Promise<string | undefined> {
  try {
    const cookieStore = await cookies();
    return cookieStore.get(ADMIN_COOKIE_NAME)?.value;
  } catch {
    return undefined;
  }
}

export async function adminAuth(): Promise<AdminSession | null> {
  const token = await getAdminToken();
  if (!token) return null;

  const secret = resolveAdminAuthSecret();
  if (!secret) {
    return null;
  }

  try {
    const decoded = jwt.verify(token, secret, {
      algorithms: ["HS256"],
      issuer: "dexa-backend",
      audience: "dexa-client",
    }) as {
      sub?: string;
      id?: string;
      email?: string;
      name?: string;
      role?: string;
      exp?: number;
      tv?: number;
      scope?: string;
    };

    if (decoded.scope !== undefined) return null;
    if (decoded.role !== "ADMIN") return null;

    const userId = decoded.sub || decoded.id;
    if (!userId) return null;

    if (typeof decoded.exp === "number" && decoded.exp * 1000 < Date.now()) {
      return null;
    }

    return {
      token,
      user: {
        id: String(userId),
        name: decoded.name || decoded.email?.split("@")[0] || "Admin",
        email: decoded.email || "",
        role: "ADMIN",
        tv: typeof decoded.tv === "number" ? decoded.tv : 0,
      },
    };
  } catch {
    return null;
  }
}

export function createRequestId(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 16);
}

export async function forwardAdminToBackend(
  path: string,
  init: RequestInit = {},
  token?: string,
): Promise<Response> {
  const headers = new Headers(init.headers || {});
  const requestId = headers.get("x-request-id")?.trim() || createRequestId();
  headers.set("x-request-id", requestId);

  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  try {
    const res = await fetch(`${ADMIN_BACKEND_URL}${normalizedPath}`, {
      ...init,
      headers,
      cache: "no-store",
    });
    const isJson = res.headers.get("content-type")?.includes("application/json") ?? false;
    if ((res.status === 502 || res.status === 503 || res.status === 504) && !isJson) {
      return new Response(
        JSON.stringify({
          error: "Backend sedang tidak dapat dijangkau. Periksa server API.",
          code: "BACKEND_OFFLINE",
          requestId,
        }),
        {
          status: 503,
          headers: { "Content-Type": "application/json", "x-request-id": requestId },
        },
      );
    }
    return res;
  } catch {
    return new Response(
      JSON.stringify({
        error: "Backend sedang tidak dapat dijangkau. Periksa server API.",
        code: "BACKEND_OFFLINE",
        requestId,
      }),
      {
        status: 503,
        headers: { "Content-Type": "application/json", "x-request-id": requestId },
      },
    );
  }
}

export function extractErrorMessage(data: unknown, fallback: string): string {
  if (!data || typeof data !== "object") return fallback;
  const record = data as Record<string, unknown>;
  if (typeof record.error === "string" && record.error.trim()) return record.error;
  if (typeof record.detail === "string" && record.detail.trim()) return record.detail;
  if (Array.isArray(record.detail) && record.detail.length > 0) {
    const first = record.detail[0] as Record<string, unknown> | undefined;
    if (first && typeof first.msg === "string") return first.msg;
  }
  if (typeof record.message === "string" && record.message.trim()) return record.message;
  return fallback;
}
