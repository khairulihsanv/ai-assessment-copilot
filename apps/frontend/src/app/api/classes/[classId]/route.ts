import { NextResponse } from "next/server";
import { auth } from "@/server/auth/auth";
import { forwardToBackend, signInternalToken } from "@/server/auth/internal";
import { getErrorMessage } from "@/shared/utils/api-error";

const BACKEND_URL = process.env.BACKEND_URL || "http://localhost:3001";

// GET /api/classes/[classId]
export async function GET(_request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { classId } = await params;
  const token = signInternalToken(session.user);

  const res = await forwardToBackend(`${BACKEND_URL}/classes/${encodeURIComponent(classId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  const data = (await res.json()) as unknown;
  if (!res.ok)
    return NextResponse.json(
      { error: getErrorMessage(data, "Failed to fetch class") },
      { status: res.status },
    );
  return NextResponse.json(data);
}

// PATCH /api/classes/[classId]
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ classId: string }> },
) {
  const session = await auth();
  if (!session?.user || session.user.role !== "DOSEN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { classId } = await params;
  const token = signInternalToken(session.user);
  const body = await request.text();

  const res = await forwardToBackend(`${BACKEND_URL}/classes/${encodeURIComponent(classId)}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body,
  });

  const data = (await res.json()) as unknown;
  if (!res.ok)
    return NextResponse.json(
      { error: getErrorMessage(data, "Failed to update class") },
      { status: res.status },
    );
  return NextResponse.json(data);
}

// DELETE /api/classes/[classId]
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ classId: string }> },
) {
  const session = await auth();
  if (!session?.user || session.user.role !== "DOSEN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { classId } = await params;
  const token = signInternalToken(session.user);

  const res = await forwardToBackend(`${BACKEND_URL}/classes/${encodeURIComponent(classId)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });

  const data = (await res.json()) as unknown;
  if (!res.ok)
    return NextResponse.json(
      { error: getErrorMessage(data, "Failed to delete class") },
      { status: res.status },
    );
  return NextResponse.json(data);
}
