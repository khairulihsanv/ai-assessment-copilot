import { NextResponse } from "next/server";
import { ADMIN_COOKIE_NAME, forwardAdminToBackend, getAdminToken } from "../../../../server/auth";

export async function POST() {
  const token = await getAdminToken();
  if (token) {
    await forwardAdminToBackend("/auth/logout", { method: "POST" }, token).catch(() => null);
  }

  const response = NextResponse.json({ success: true });
  response.cookies.set(ADMIN_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return response;
}
