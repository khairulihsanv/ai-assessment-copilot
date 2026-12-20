import { NextResponse } from "next/server";
import { auth } from "@/server/auth/auth";
import { forwardToBackend, signInternalToken } from "@/server/auth/internal";
import { getErrorMessage } from "@/shared/utils/api-error";

const BACKEND_URL = process.env.BACKEND_URL || "http://localhost:3001";

// POST /api/classes/[classId]/rubrics/draft — criteria proposed by the AI; nothing is saved.
export async function POST(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const session = await auth();
  if (!session?.user || session.user.role !== "DOSEN") {
    return NextResponse.json({ error: "Hanya dosen yang dapat menyusun rubrik" }, { status: 403 });
  }

  const { classId } = await params;
  const token = signInternalToken(session.user);

  const res = await forwardToBackend(
    `${BACKEND_URL}/classes/${encodeURIComponent(classId)}/rubrics/draft`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: await request.text(),
    },
  );

  const data = await res.json();
  if (!res.ok)
    return NextResponse.json(
      { error: getErrorMessage(data, "AI tidak dapat menyusun rubrik") },
      { status: res.status },
    );
  return NextResponse.json(data);
}
