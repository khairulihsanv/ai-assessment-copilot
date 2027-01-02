import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

const ADMIN_COOKIE_NAME = "dexa_admin_session";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function resolveSecret(): string {
  return (
    process.env.INTERNAL_API_SECRET ||
    process.env.SECRET_KEY ||
    process.env.AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    ""
  );
}

async function isAdminTokenValid(token: string | undefined): Promise<boolean> {
  const secret = resolveSecret();
  if (!token || !secret) return false;
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return false;
    const [headerB64, payloadB64, sigB64] = parts;
    if (!headerB64 || !payloadB64 || !sigB64) return false;

    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf-8")) as {
      sub?: string;
      exp?: number;
      iss?: string;
      aud?: string;
      scope?: string;
      role?: string;
    };
    if (!payload.sub) return false;
    if (typeof payload.exp !== "number" || payload.exp * 1000 < Date.now()) return false;
    if (payload.iss !== "dexa-backend" || payload.aud !== "dexa-client") return false;
    if (payload.scope !== undefined) return false;
    if (payload.role !== "ADMIN") return false;

    const enc = new TextEncoder();
    const data = enc.encode(`${headerB64}.${payloadB64}`);
    const sigBin = Buffer.from(sigB64, "base64url");

    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify("HMAC", key, sigBin, data);
  } catch {
    return false;
  }
}

export function isCrossSiteMutation(input: {
  method: string;
  pathname: string;
  origin: string | null;
  host: string | null;
  secFetchSite: string | null;
}): boolean {
  if (!input.pathname.startsWith("/api/") || SAFE_METHODS.has(input.method.toUpperCase())) {
    return false;
  }
  if (input.secFetchSite === "cross-site") return true;
  if (!input.origin || input.origin === "null") return input.origin === "null";
  try {
    return new URL(input.origin).host !== input.host;
  } catch {
    return true;
  }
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
    })
  ) {
    return NextResponse.json({ error: "Permintaan lintas situs ditolak." }, { status: 403 });
  }

  if (nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.next();
  }

  const token = request.cookies.get(ADMIN_COOKIE_NAME)?.value;
  const loggedIn = await isAdminTokenValid(token);
  const isLoginPage = nextUrl.pathname === "/login";

  if (!isLoginPage && !loggedIn) {
    const loginUrl = new URL("/login", nextUrl);
    if (nextUrl.pathname !== "/") {
      loginUrl.searchParams.set("callbackUrl", nextUrl.pathname);
    }
    return NextResponse.redirect(loginUrl);
  }

  if (isLoginPage && loggedIn) {
    return NextResponse.redirect(new URL("/", nextUrl));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|webp|woff2)$).*)"],
};
