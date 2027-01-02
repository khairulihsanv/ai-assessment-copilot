import { NextResponse } from "next/server";
import { adminAuth, extractErrorMessage, forwardAdminToBackend } from "../../../../server/auth";

const ALLOWED_PATHS = [
  /^overview$/,
  /^errors$/,
  /^errors\/[A-Za-z0-9_-]+$/,
  /^activity$/,
  /^traffic$/,
  /^users$/,
  /^users\/[A-Za-z0-9_-]+$/,
  /^users\/[A-Za-z0-9_-]+\/(reset-password|force-logout)$/,
  /^jobs$/,
  /^maintenance\/prune$/,
  /^ai\/settings$/,
  /^ai\/settings\/(GRADING|OCR_VISION|EMBEDDING)$/,
  /^ai\/settings\/(GRADING|OCR_VISION|EMBEDDING)\/test$/,
  /^ai\/usage$/,
  /^ai\/audit$/,
];

async function relay(request: Request, params: Promise<{ path: string[] }>) {
  const session = await adminAuth();
  if (!session) {
    return NextResponse.json(
      { error: "Akses ditolak: hanya administrator yang diizinkan." },
      { status: 403 },
    );
  }

  const path = (await params).path.join("/");
  if (!ALLOWED_PATHS.some((rule) => rule.test(path))) {
    return NextResponse.json({ error: "Endpoint admin tidak ditemukan." }, { status: 404 });
  }

  const method = request.method.toUpperCase();
  const hasBody = method === "POST" || method === "PUT" || method === "PATCH";
  const search = new URL(request.url).search;
  const incomingReqId = request.headers.get("x-request-id")?.trim();

  const headers: Record<string, string> = {};
  if (hasBody) headers["Content-Type"] = "application/json";
  if (incomingReqId) headers["x-request-id"] = incomingReqId;

  const body = hasBody ? await request.text() : undefined;
  const res = await forwardAdminToBackend(
    `/admin/${path}${search}`,
    {
      method,
      headers,
      body: body && body.length > 0 ? body : undefined,
    },
    session.token,
  );

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const reqIdHeader = res.headers.get("x-request-id");
  const respHeaders: Record<string, string> = {};
  if (reqIdHeader) respHeaders["x-request-id"] = reqIdHeader;

  if (!res.ok) {
    return NextResponse.json(
      {
        ...data,
        error: extractErrorMessage(data, "Permintaan ke backend admin gagal."),
      },
      { status: res.status, headers: respHeaders },
    );
  }

  return NextResponse.json(data, { status: res.status, headers: respHeaders });
}

type RouteContext = { params: Promise<{ path: string[] }> };

export const GET = (request: Request, { params }: RouteContext) => relay(request, params);
export const POST = (request: Request, { params }: RouteContext) => relay(request, params);
export const PUT = (request: Request, { params }: RouteContext) => relay(request, params);
export const PATCH = (request: Request, { params }: RouteContext) => relay(request, params);
export const DELETE = (request: Request, { params }: RouteContext) => relay(request, params);
