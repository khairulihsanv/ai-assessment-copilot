import { NextResponse } from "next/server";
import { auth } from "@/server/auth/auth";
import {
  signUploadTicket,
  UPLOAD_TICKET_SECONDS,
  type UploadPurpose,
} from "@/server/auth/internal";

// The backend's public https URL (e.g. the Tailscale Funnel address). Unset in local and
// Docker setups, where the frontend can pass any file size through to the backend itself.
const BACKEND_PUBLIC_URL = process.env.BACKEND_PUBLIC_URL?.replace(/\/+$/, "") || "";

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

// Who may ask for a ticket, and which backend path it opens. Must mirror the upload endpoints.
const PURPOSES: Record<
  UploadPurpose,
  {
    role: "MAHASISWA" | "DOSEN";
    path: (classId: string, assignmentId: string) => string;
    denied: string;
  }
> = {
  submission: {
    role: "MAHASISWA",
    path: (c, a) => `/classes/${c}/assignments/${a}/submissions`,
    denied: "Hanya mahasiswa yang dapat mengumpulkan tugas",
  },
  "scan-page": {
    role: "MAHASISWA",
    path: (c, a) => `/classes/${c}/assignments/${a}/submissions/ocr-scan`,
    denied: "Hanya mahasiswa yang dapat melakukan scan tugas",
  },
  "reference-document": {
    role: "DOSEN",
    path: (c, a) => `/classes/${c}/assignments/${a}/reference-documents`,
    denied: "Hanya dosen yang dapat mengunggah dokumen acuan",
  },
};

function isPurpose(value: unknown): value is UploadPurpose {
  return typeof value === "string" && Object.hasOwn(PURPOSES, value);
}

// POST /api/upload-ticket { classId, assignmentId, purpose? }   (purpose defaults to "submission")
// → { url, token, expiresIn } to upload straight to the backend, or { url: null } to use the
//   regular /api route. Large files cannot pass through a Vercel function (~4.5 MB limit).
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Silakan masuk terlebih dahulu" }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    classId?: unknown;
    assignmentId?: unknown;
    purpose?: unknown;
  };
  const { classId, assignmentId } = body;
  const purpose = body.purpose ?? "submission";
  if (!isPurpose(purpose)) {
    return NextResponse.json({ error: "Tujuan unggahan tidak dikenal" }, { status: 400 });
  }

  const rule = PURPOSES[purpose];
  if (session.user.role !== rule.role) {
    return NextResponse.json({ error: rule.denied }, { status: 403 });
  }

  if (
    typeof classId !== "string" ||
    typeof assignmentId !== "string" ||
    !ID_RE.test(classId) ||
    !ID_RE.test(assignmentId)
  ) {
    return NextResponse.json({ error: "Kelas atau tugas tidak valid" }, { status: 400 });
  }

  if (!BACKEND_PUBLIC_URL) {
    return NextResponse.json({ url: null });
  }

  const path = rule.path(classId, assignmentId);
  const token = signUploadTicket({ id: session.user.id, role: session.user.role }, path, purpose);
  return NextResponse.json(
    { url: `${BACKEND_PUBLIC_URL}${path}`, token, expiresIn: UPLOAD_TICKET_SECONDS },
    { headers: { "Cache-Control": "no-store" } },
  );
}
