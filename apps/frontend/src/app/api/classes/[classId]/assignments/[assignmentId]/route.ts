import { NextResponse } from "next/server";
import { auth } from "@/server/auth/auth";
import { forwardToBackend, signInternalToken } from "@/server/auth/internal";
import { getErrorMessage } from "@/shared/utils/api-error";

const BACKEND_URL = process.env.BACKEND_URL || "http://localhost:3001";

// GET /api/classes/[classId]/assignments/[assignmentId]
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ classId: string; assignmentId: string }> },
) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { classId, assignmentId } = await params;
  const token = signInternalToken(session.user);

  const res = await forwardToBackend(
    `${BACKEND_URL}/classes/${encodeURIComponent(classId)}/assignments/${encodeURIComponent(assignmentId)}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );

  const data = await res.json();
  if (!res.ok)
    return NextResponse.json(
      { error: getErrorMessage(data, "Failed to fetch assignment") },
      { status: res.status },
    );
  return NextResponse.json(data);
}

// DELETE /api/classes/[classId]/assignments/[assignmentId]
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ classId: string; assignmentId: string }> },
) {
  const session = await auth();
  if (!session?.user || session.user.role !== "DOSEN") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { classId, assignmentId } = await params;
  const token = signInternalToken(session.user);

  const res = await forwardToBackend(
    `${BACKEND_URL}/classes/${encodeURIComponent(classId)}/assignments/${encodeURIComponent(assignmentId)}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    },
  );

  const data = await res.json();
  if (!res.ok)
    return NextResponse.json(
      { error: getErrorMessage(data, "Failed to delete assignment") },
      { status: res.status },
    );
  return NextResponse.json(data);
}

// PATCH /api/classes/[classId]/assignments/[assignmentId]
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ classId: string; assignmentId: string }> },
) {
  const session = await auth();
  if (!session?.user || session.user.role !== "DOSEN") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { classId, assignmentId } = await params;
  const token = signInternalToken(session.user);
  const body = await request.text();

  const res = await forwardToBackend(
    `${BACKEND_URL}/classes/${encodeURIComponent(classId)}/assignments/${encodeURIComponent(assignmentId)}`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body,
    },
  );

  const data = await res.json();
  if (!res.ok)
    return NextResponse.json(
      { error: getErrorMessage(data, "Failed to update assignment") },
      { status: res.status },
    );
  return NextResponse.json(data);
}
