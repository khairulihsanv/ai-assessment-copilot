import { NextResponse } from "next/server";
import { forwardToBackend } from "@/server/auth/internal";

const BACKEND_URL = process.env.BACKEND_URL || "http://127.0.0.1:3001";
const MAX_BODY_BYTES = 8 * 1024;
const ALLOWED_SOURCES = new Set(["FRONTEND_CLIENT", "FRONTEND_BFF"]);
const ALLOWED_SEVERITIES = new Set(["WARNING", "ERROR", "CRITICAL"]);
const ALLOWED_META_KEYS = new Set([
  "browser",
  "viewport",
  "component",
  "digest",
  "backendStatus",
  "method",
]);

function cleanMeta(raw: unknown): Record<string, string | number | boolean> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const result: Record<string, string | number | boolean> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!ALLOWED_META_KEYS.has(key)) continue;
    if (typeof val === "boolean" || typeof val === "number") {
      result[key] = val;
    } else if (typeof val === "string") {
      result[key] = val.slice(0, 200);
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

export async function POST(request: Request) {
  const rawText = await request.text().catch(() => "");
  if (!rawText) {
    return NextResponse.json({ error: "Payload kosong." }, { status: 400 });
  }
  if (Buffer.byteLength(rawText, "utf-8") > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Payload terlalu besar." }, { status: 413 });
  }

  let parsed: Record<string, unknown>;
  try {
    const json = JSON.parse(rawText);
    if (!json || typeof json !== "object" || Array.isArray(json)) {
      return NextResponse.json({ error: "Format payload tidak valid." }, { status: 400 });
    }
    parsed = json as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "JSON tidak valid." }, { status: 400 });
  }

  const route = typeof parsed.route === "string" ? parsed.route.trim().slice(0, 256) : "";
  const message = typeof parsed.message === "string" ? parsed.message.trim().slice(0, 1000) : "";
  if (!route || !message) {
    return NextResponse.json({ error: "route dan message wajib diisi." }, { status: 400 });
  }

  const source =
    typeof parsed.source === "string" && ALLOWED_SOURCES.has(parsed.source)
      ? parsed.source
      : "FRONTEND_CLIENT";
  const severity =
    typeof parsed.severity === "string" && ALLOWED_SEVERITIES.has(parsed.severity)
      ? parsed.severity
      : "ERROR";
  const errorType =
    typeof parsed.errorType === "string" && parsed.errorType.trim()
      ? parsed.errorType.trim().slice(0, 120)
      : "ClientError";
  const requestId =
    typeof parsed.requestId === "string" && parsed.requestId.trim()
      ? parsed.requestId.trim().slice(0, 64)
      : request.headers.get("x-request-id")?.trim().slice(0, 64) || undefined;
  const httpStatus =
    typeof parsed.httpStatus === "number" &&
    Number.isInteger(parsed.httpStatus) &&
    parsed.httpStatus >= 100 &&
    parsed.httpStatus <= 599
      ? parsed.httpStatus
      : undefined;

  const payload = {
    source,
    severity,
    requestId,
    route,
    httpStatus,
    errorType,
    message,
    meta: cleanMeta(parsed.meta),
  };

  try {
    const res = await forwardToBackend(`${BACKEND_URL}/telemetry/client-error`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(requestId ? { "x-request-id": requestId } : {}),
      },
      body: JSON.stringify(payload),
      cache: "no-store",
    });
    if (!res.ok) {
      return NextResponse.json({ recorded: false }, { status: 202 });
    }
    const data = await res.json().catch(() => ({ recorded: true }));
    return NextResponse.json(data, { status: 201 });
  } catch {
    return NextResponse.json({ recorded: false }, { status: 202 });
  }
}
