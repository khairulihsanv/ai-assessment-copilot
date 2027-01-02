import { NextResponse } from "next/server";
import { auth } from "@/server/auth/auth";
import { forwardToBackend, signInternalToken } from "@/server/auth/internal";

const BACKEND_URL = process.env.BACKEND_URL || "http://localhost:3001";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const token = signInternalToken(session.user);

  const res = await forwardToBackend(
    `${BACKEND_URL}/document-versions/${encodeURIComponent(id)}/download`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );

  if (!res.ok) {
    const data = await res.json().catch(() => ({ error: "Download failed" }));
    return NextResponse.json(data, { status: res.status });
  }

  const safeId = id.replace(/[^A-Za-z0-9._-]/g, "_") || "document";
  const buffer = await res.arrayBuffer();
  return new Response(buffer, {
    status: 200,
    headers: {
      "Content-Type": res.headers.get("Content-Type") || "application/octet-stream",
      "Content-Disposition":
        res.headers.get("Content-Disposition") || `attachment; filename="${safeId}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
