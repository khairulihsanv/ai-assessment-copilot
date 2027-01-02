import { NextResponse } from "next/server";
import { auth } from "@/server/auth/auth";
import { forwardToBackend, signInternalToken } from "@/server/auth/internal";

const BACKEND_URL = process.env.BACKEND_URL || "http://localhost:3001";

export async function POST(request: Request) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (session.user.role !== "DOSEN" && session.user.role !== "ADMIN") {
      return NextResponse.json(
        { error: "Hanya dosen atau admin yang dapat mengekstrak teks" },
        { status: 403 },
      );
    }

    const token = signInternalToken(session.user);
    const contentType = request.headers.get("content-type") || "";
    const body = await request.arrayBuffer();

    const res = await forwardToBackend(`${BACKEND_URL}/ai/extract-text`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": contentType,
      },
      body,
      // @ts-expect-error
      duplex: "half",
    });

    const data = await res.json();
    if (!res.ok) return NextResponse.json(data, { status: res.status });
    return NextResponse.json(data);
  } catch (error) {
    console.error("Error extracting text:", error);
    return NextResponse.json(
      { error: "Gagal mengekstrak teks dari file." },
      { status: 500 },
    );
  }
}
