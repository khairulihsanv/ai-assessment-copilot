import { NextResponse } from "next/server";
import { ADMIN_BACKEND_URL, ADMIN_COOKIE_NAME, extractErrorMessage } from "../../../../server/auth";

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => null)) as {
      email?: string;
      password?: string;
    } | null;
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";

    if (!email || !password) {
      return NextResponse.json({ error: "Email dan kata sandi wajib diisi." }, { status: 400 });
    }

    const res = await fetch(`${ADMIN_BACKEND_URL}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });

    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      user?: { id?: string; name?: string; email?: string; role?: string };
    };

    if (!res.ok) {
      return NextResponse.json(
        { error: extractErrorMessage(data, "Email atau kata sandi tidak cocok.") },
        { status: res.status },
      );
    }

    if (data.user?.role !== "ADMIN" || !data.access_token) {
      return NextResponse.json(
        { error: "Akses ditolak: portal ini khusus untuk akun administrator." },
        { status: 403 },
      );
    }

    const response = NextResponse.json({
      success: true,
      user: data.user,
    });

    const isSecure =
      process.env.COOKIE_SECURE !== "false" &&
      process.env.NODE_ENV === "production" &&
      (request.url.startsWith("https:") || request.headers.get("x-forwarded-proto") === "https");

    response.cookies.set(ADMIN_COOKIE_NAME, data.access_token, {
      httpOnly: true,
      secure: isSecure,
      sameSite: "lax",
      path: "/",
      maxAge: 12 * 60 * 60,
    });

    return response;
  } catch {
    return NextResponse.json(
      { error: "Backend tidak dapat dijangkau saat login." },
      { status: 503 },
    );
  }
}
