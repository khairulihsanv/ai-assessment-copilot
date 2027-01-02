import { NextResponse } from "next/server";
import { adminAuth } from "../../../../server/auth";

export async function GET() {
  const session = await adminAuth();
  if (!session) {
    return NextResponse.json({ error: "Tidak terautentikasi." }, { status: 401 });
  }
  return NextResponse.json({ user: session.user });
}
