import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { resolveAuthSecret } from "@/shared/utils/auth-secret";

async function isTokenValid(token: string | undefined): Promise<boolean> {
  // INTERNAL_API_SECRET → SECRET_KEY → AUTH_SECRET → NEXTAUTH_SECRET (see resolveAuthSecret)
  const SECRET = resolveAuthSecret();
  if (!token || !SECRET) return false;
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return false;
    const [headerB64, payloadB64, sigB64] = parts;
    if (!headerB64 || !payloadB64 || !sigB64) return false;

    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf-8"));
    if (!payload.sub) return false;
    // Same claims the backend requires (SEC-10): issuer, audience and expiry must be present.
    if (typeof payload.exp !== "number" || payload.exp * 1000 < Date.now()) return false;
    if (payload.iss !== "dexa-backend" || payload.aud !== "dexa-client") return false;
    // An upload ticket opens one upload, never a page session.
    if (payload.scope !== undefined) return false;

    const enc = new TextEncoder();
    const data = enc.encode(`${headerB64}.${payloadB64}`);
    const sigBin = Buffer.from(sigB64, "base64url");

    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify("HMAC", key, sigBin, data);
  } catch {
    return false;
  }
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF guard for the BFF (second layer; the session cookie is already SameSite=Lax).
 * A request that changes data must come from this site: the browser's Origin (or Sec-Fetch-Site)
 * says where the page that sent it lives. Requests without either header (server-to-server,
 * old clients) pass; they carry no ambient cookie from another site.
 */
export function isCrossSiteMutation(input: {
  method: string;
  pathname: string;
  origin: string | null;
  host: string | null;
  secFetchSite: string | null;
  referer?: string | null;
}): boolean {
  if (!input.pathname.startsWith("/api/") || SAFE_METHODS.has(input.method.toUpperCase()))
    return false;
  if (input.secFetchSite === "cross-site") return true;
  if (input.origin === "null") return true;
  if (input.origin) {
    try {
      return new URL(input.origin).host !== input.host;
    } catch {
      return true;
    }
  }
  // Fallback for older clients that omit Origin and Sec-Fetch-Site but send Referer.
  if (input.referer) {
    try {
      return new URL(input.referer).host !== input.host;
    } catch {
      return true;
    }
  }
  return false;
}

export async function proxy(request: NextRequest) {
  const { nextUrl } = request;

  if (
    isCrossSiteMutation({
      method: request.method,
      pathname: nextUrl.pathname,
      origin: request.headers.get("origin"),
      host: request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? nextUrl.host,
      secFetchSite: request.headers.get("sec-fetch-site"),
      referer: request.headers.get("referer"),
    })
  ) {
    return NextResponse.json({ error: "Permintaan lintas situs ditolak" }, { status: 403 });
  }
  if (nextUrl.pathname.startsWith("/api/")) return NextResponse.next();

  const token = request.cookies.get("dexa_session")?.value;
  const loggedIn = await isTokenValid(token);

  const pathname = nextUrl.pathname;
  const isAuthRoute = pathname.startsWith("/login") || pathname.startsWith("/register");
  const isProtectedRoute =
    pathname.startsWith("/dashboard") ||
    pathname.startsWith("/classes") ||
    pathname.startsWith("/assignments") ||
    pathname.startsWith("/grading") ||
    pathname.startsWith("/rubrics") ||
    pathname.startsWith("/analytics") ||
    pathname.startsWith("/settings") ||
    pathname.startsWith("/grades") ||
    pathname.startsWith("/copilot") ||
    pathname.startsWith("/admin");

  if (isProtectedRoute && !loggedIn) {
    const loginUrl = new URL("/login", nextUrl);
    loginUrl.searchParams.set("callbackUrl", pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (isAuthRoute && loggedIn) {
    if (nextUrl.searchParams.has("reason") || nextUrl.searchParams.has("registered")) {
      return NextResponse.next();
    }
    return NextResponse.redirect(new URL("/dashboard", nextUrl));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/classes/:path*",
    "/assignments/:path*",
    "/grading/:path*",
    "/rubrics/:path*",
    "/analytics/:path*",
    "/settings/:path*",
    "/grades/:path*",
    "/copilot/:path*",
    "/admin/:path*",
    "/login",
    "/register",
    "/api/:path*",
  ],
};
