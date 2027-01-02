import { NextResponse } from "next/server";
import { ADMIN_BACKEND_URL, ADMIN_FRONTEND_URL, adminAuth } from "../../../server/auth";

const PROBE_TIMEOUT_MS = 5_000;

async function probeBackend() {
  const started = performance.now();
  try {
    let res = await fetch(`${ADMIN_BACKEND_URL}/ready`, {
      cache: "no-store",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    let fallbackHealth = false;
    if (res.status === 404) {
      fallbackHealth = true;
      res = await fetch(`${ADMIN_BACKEND_URL}/health`, {
        cache: "no-store",
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
    }
    const latencyMs = Math.round(performance.now() - started);
    const body = (await res.json().catch(() => ({}))) as {
      status?: string;
      database?: string;
      migrations?: string;
      ai?: Record<string, unknown> | string;
    };
    return {
      url: ADMIN_BACKEND_URL,
      ok: res.ok,
      httpStatus: res.status,
      latencyMs,
      database: fallbackHealth ? "unknown" : (body.database ?? "unknown"),
      migrations: fallbackHealth ? "unknown" : (body.migrations ?? "unknown"),
      ai: body.ai ?? null,
    };
  } catch (err) {
    return {
      url: ADMIN_BACKEND_URL,
      ok: false,
      httpStatus: null,
      latencyMs: Math.round(performance.now() - started),
      database: "disconnected",
      migrations: "unknown",
      ai: null,
      error: err instanceof Error ? err.message : "Gagal menghubungi backend",
    };
  }
}

async function probeFrontend() {
  const started = performance.now();
  try {
    const res = await fetch(`${ADMIN_FRONTEND_URL}/`, {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    const latencyMs = Math.round(performance.now() - started);
    return {
      url: ADMIN_FRONTEND_URL,
      ok: res.status < 500,
      httpStatus: res.status,
      latencyMs,
    };
  } catch (err) {
    return {
      url: ADMIN_FRONTEND_URL,
      ok: false,
      httpStatus: null,
      latencyMs: Math.round(performance.now() - started),
      error: err instanceof Error ? err.message : "Gagal menghubungi frontend",
    };
  }
}

export async function GET() {
  const session = await adminAuth();
  if (!session) {
    return NextResponse.json({ error: "Akses ditolak." }, { status: 403 });
  }

  const [backend, frontend] = await Promise.all([probeBackend(), probeFrontend()]);
  return NextResponse.json({
    checkedAt: new Date().toISOString(),
    backend,
    frontend,
  });
}
