import { NextResponse } from "next/server";
import { auth } from "@/server/auth/auth";
import { forwardToBackend, signInternalToken } from "@/server/auth/internal";
import { getErrorMessage } from "@/shared/utils/api-error";

// On Vercel a function stops after this many seconds. The draft keeps running on the backend
// and the review page reattaches, so a cut stream only costs a reload.
export const maxDuration = 300;

const BACKEND_URL = process.env.BACKEND_URL || "http://localhost:3001";

// POST /api/submissions/[submissionId]/grade/stream — Start AI draft job (CSRF-protected mutation)
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ submissionId: string }> },
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json(
      { error: "Sesi Anda berakhir. Silakan masuk kembali." },
      { status: 401 },
    );
  }
  if (session.user.role !== "DOSEN") {
    return NextResponse.json(
      { error: "Hanya dosen yang dapat memulai penilaian AI" },
      { status: 403 },
    );
  }

  const { submissionId } = await params;
  const token = signInternalToken(session.user);
  const res = await forwardToBackend(
    `${BACKEND_URL}/submissions/${encodeURIComponent(submissionId)}/grade/stream`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    },
  );

  const data = (await res.json().catch(() => ({}))) as unknown;
  if (!res.ok) {
    return NextResponse.json(
      { error: getErrorMessage(data, `Layanan AI menolak permintaan (HTTP ${res.status}).`) },
      { status: res.status },
    );
  }
  return NextResponse.json(data, { status: res.status });
}

// GET /api/submissions/[submissionId]/grade/stream — Read-only SSE progress stream (never starts a job)
export async function GET(
  request: Request,
  { params }: { params: Promise<{ submissionId: string }> },
) {
  const session = await auth();
  if (!session?.user || session.user.role !== "DOSEN") {
    return new Response("Unauthorized", { status: 401 });
  }

  const { submissionId } = await params;
  const token = signInternalToken(session.user);

  const res = await forwardToBackend(
    `${BACKEND_URL}/submissions/${encodeURIComponent(submissionId)}/grade/stream?attach=1`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "text/event-stream",
      },
      signal: request.signal,
    },
  );

  return new Response(res.body, {
    status: res.status,
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
