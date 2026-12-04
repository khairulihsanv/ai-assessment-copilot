import { NextResponse } from "next/server";
import { auth } from "@/server/auth/auth";
import { forwardToBackend, signInternalToken } from "@/server/auth/internal";
import { getErrorMessage } from "@/shared/utils/api-error";

const BACKEND_URL = process.env.BACKEND_URL || "http://localhost:3001";

// Only these backend paths are reachable through this route: the page needs nothing else.
const ALLOWED = [
  /^settings$/,
  /^settings\/(GRADING|OCR_VISION|EMBEDDING)$/,
  /^settings\/(GRADING|OCR_VISION|EMBEDDING)\/test$/,
  /^usage$/,
  /^audit$/,
];

async function relay(request: Request, params: Promise<{ path: string[] }>) {
  const session = await auth();
  if (!session?.user || session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "Hanya admin yang dapat mengatur AI" }, { status: 403 });
  }

  const path = (await params).path.join("/");
  if (!ALLOWED.some((rule) => rule.test(path))) {
    return NextResponse.json({ error: "Tidak ditemukan" }, { status: 404 });
  }

  const search = new URL(request.url).search;
  const hasBody = request.method === "PUT";
  const token = signInternalToken({ id: session.user.id, role: session.user.role });
  const res = await forwardToBackend(`${BACKEND_URL}/admin/ai/${path}${search}`, {
    method: request.method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(hasBody ? { "Content-Type": "application/json" } : {}),
    },
    body: hasBody ? await request.text() : undefined,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return NextResponse.json(
      { error: getErrorMessage(data, "Permintaan ke pengaturan AI gagal") },
      { status: res.status },
    );
  }
  return NextResponse.json(data);
}

type Ctx = { params: Promise<{ path: string[] }> };

export const GET = (request: Request, { params }: Ctx) => relay(request, params);
export const PUT = (request: Request, { params }: Ctx) => relay(request, params);
export const POST = (request: Request, { params }: Ctx) => relay(request, params);
export const DELETE = (request: Request, { params }: Ctx) => relay(request, params);
