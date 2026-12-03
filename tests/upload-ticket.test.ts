import jwt from "jsonwebtoken";
import { beforeAll, describe, expect, it } from "vitest";

const SECRET = "vitest-upload-ticket-secret-0123456789abcdef";

describe("signUploadTicket", () => {
  beforeAll(() => {
    process.env.INTERNAL_API_SECRET = SECRET;
  });

  it("binds the ticket to user, purpose, assignment and backend path for 5 minutes", async () => {
    const { signUploadTicket, UPLOAD_TICKET_SECONDS } = await import("@/server/auth/internal");
    const token = signUploadTicket(
      { id: "user-1", role: "MAHASISWA" },
      { purpose: "scan-page", classId: "class-1", assignmentId: "asg-1" },
    );
    const claims = jwt.verify(token, SECRET, {
      algorithms: ["HS256"],
      issuer: "dexa-backend",
      audience: "dexa-client",
    }) as Record<string, unknown>;

    expect(UPLOAD_TICKET_SECONDS).toBe(300);
    expect(claims).toMatchObject({
      sub: "user-1",
      scope: "upload",
      purpose: "scan-page",
      classId: "class-1",
      assignmentId: "asg-1",
      path: "/classes/class-1/assignments/asg-1/submissions/ocr-scan",
    });
    expect((claims.exp as number) - (claims.iat as number)).toBe(300);
  });

  it("maps every purpose to its backend upload endpoint", async () => {
    const { uploadPath } = await import("@/server/auth/internal");
    expect(uploadPath("submission", "c", "a")).toBe("/classes/c/assignments/a/submissions");
    expect(uploadPath("reference-document", "c", "a")).toBe(
      "/classes/c/assignments/a/reference-documents",
    );
  });
});
