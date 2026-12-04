import { getErrorMessage } from "@/shared/utils/api-error";

export type UploadPurpose = "submission" | "scan-page" | "reference-document";

/**
 * Where to upload a file directly (backend URL + short-lived ticket), or null to go through
 * the regular /api route (local and Docker setups, where BACKEND_PUBLIC_URL is not set).
 */
export async function getUploadTicket(
  classId: string,
  assignmentId: string,
  purpose: UploadPurpose = "submission",
): Promise<{ url: string; token: string } | null> {
  const res = await fetch("/api/upload-ticket", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ classId, assignmentId, purpose }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(getErrorMessage(data, "Gagal menyiapkan unggahan"));
  }
  return typeof data.url === "string" && typeof data.token === "string"
    ? { url: data.url, token: data.token }
    : null;
}
