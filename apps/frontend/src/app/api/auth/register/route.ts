import { NextResponse } from "next/server";
import {
  AUTH_REQUEST_TIMEOUT_MS,
  backendOfflineBody,
  isGatewayFailure,
} from "@/server/api/backend-offline";

const BACKEND_URL = process.env.BACKEND_URL || "http://localhost:3001";

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => null)) as {
      name?: unknown;
      email?: unknown;
      password?: unknown;
      role?: unknown;
    } | null;
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const role = typeof body?.role === "string" ? body.role : "MAHASISWA";

    if (!name || !email || !password) {
      return NextResponse.json(
        { success: false, error: "Nama, email, dan kata sandi wajib diisi" },
        { status: 400 },
      );
    }

    const backendRes = await fetch(`${BACKEND_URL}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(AUTH_REQUEST_TIMEOUT_MS),
      body: JSON.stringify({
        name,
        email,
        password,
        role,
      }),
    });

    const data = await backendRes.json().catch(() => ({}));

    if (isGatewayFailure(backendRes.status, data)) {
      return NextResponse.json(backendOfflineBody(), { status: 503 });
    }

    if (!backendRes.ok) {
      let errorMsg = "Gagal mendaftarkan akun. Silakan coba lagi.";
      if (typeof data.detail === "string") {
        errorMsg = data.detail;
      } else if (Array.isArray(data.detail) && data.detail.length > 0) {
        errorMsg =
          typeof data.detail[0]?.msg === "string"
            ? data.detail[0].msg
            : "Format input tidak valid.";
      } else if (typeof data.error === "string") {
        errorMsg = data.error;
      }

      return NextResponse.json(
        {
          success: false,
          error: errorMsg,
        },
        { status: backendRes.status },
      );
    }

    return NextResponse.json(
      {
        success: true,
        user: data.user,
      },
      { status: 201 },
    );
  } catch (error) {
    console.error("[Register BFF Error]:", error);
    return NextResponse.json(backendOfflineBody(), { status: 503 });
  }
}
