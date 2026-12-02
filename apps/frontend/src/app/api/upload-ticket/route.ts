import { NextResponse } from "next/server";
import { auth } from "@/server/auth/auth";
import {
  signUploadTicket,
  UPLOAD_PURPOSES,
  UPLOAD_TICKET_SECONDS,
  type UploadPurpose,
  uploadPath,
} from "@/server/auth/internal";

// The backend's public https URL (Render, or the Tailscale Funnel address). Unset in local and
// Docker setups, where the frontend can pass any file size through to the backend itself.
const BACKEND_PUBLIC_URL = process.env.BACKEND_PUBLIC_URL?.replace(/\/+$/, "") || "";

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

// POST /api/upload-ticket { classId, assignmentId, purpose? }
// purpose: "submission" (default) | "scan-page" | "reference-document"
// → { url, token, expiresIn } to upload straight to the backend, or { url: null } to use the
//   regular /api route. Large files cannot pass through a Vercel function (~4.5 MB limit).
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    classId?: unknown;
    assignmentId?: unknown;
    purpose?: unknown;
  };
  const { classId, assignmentId } = body;
  const purpose = (body.purpose ?? "submission") as UploadPurpose;
  if (
    typeof classId !== "string" ||
    typeof assignmentId !== "string" ||
    !ID_RE.test(classId) ||
    !ID_RE.test(assignmentId) ||
    !Object.prototype.hasOwnProperty.call(UPLOAD_PURPOSES, purpose)
  ) {
    return NextResponse.json({ error: "Permintaan unggah tidak valid" }, { status: 400 });
  }

  // The backend checks class membership; this only keeps obviously wrong roles out early.
  if (session.user.role !== UPLOAD_PURPOSES[purpose].role) {
    return NextResponse.json({ error: "Peran Anda tidak dapat mengunggah berkas ini" }, { status: 403 });
  }

  if (!BACKEND_PUBLIC_URL) {
    return NextResponse.json({ url: null });
  }

  const token = signUploadTicket(
    { id: session.user.id, role: session.user.role },
    { purpose, classId, assignmentId },
  );
  return NextResponse.json(
    {
      url: `${BACKEND_PUBLIC_URL}${uploadPath(purpose, classId, assignmentId)}`,
      token,
      expiresIn: UPLOAD_TICKET_SECONDS,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
