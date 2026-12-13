import jwt from "jsonwebtoken";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "ci-only-secret-0123456789-abcdefghijklmnop";

const session = vi.hoisted(() => ({
  value: null as null | { user: { id: string; role: string } },
}));
vi.mock("@/server/auth/auth", () => ({ auth: async () => session.value }));

async function callRoute(body: unknown) {
  vi.resetModules();
  const { POST } = await import("@/app/api/upload-ticket/route");
  const res = await POST(
    new Request("http://localhost/api/upload-ticket", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, data: (await res.json()) as Record<string, any> };
}

describe("/api/upload-ticket", () => {
  beforeEach(() => {
    vi.stubEnv("INTERNAL_API_SECRET", SECRET);
    vi.stubEnv("BACKEND_PUBLIC_URL", "https://backend.example.test/");
    session.value = { user: { id: "mhs-1", role: "MAHASISWA" } };
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("signs a 5-minute ticket bound to the user, the assignment path and the purpose", async () => {
    const { status, data } = await callRoute({ classId: "c1", assignmentId: "a1" });
    expect(status).toBe(200);
    expect(data.url).toBe("https://backend.example.test/classes/c1/assignments/a1/submissions");
    const claims = jwt.verify(data.token, SECRET, {
      algorithms: ["HS256"],
      issuer: "dexa-backend",
      audience: "dexa-client",
    }) as jwt.JwtPayload;
    expect(claims).toMatchObject({
      sub: "mhs-1",
      scope: "upload",
      purpose: "submission",
      path: "/classes/c1/assignments/a1/submissions",
    });
    expect((claims.exp ?? 0) - (claims.iat ?? 0)).toBe(300);
  });

  it("opens the scan endpoint only for the scan-page purpose", async () => {
    const { data } = await callRoute({ classId: "c1", assignmentId: "a1", purpose: "scan-page" });
    expect(data.url).toBe(
      "https://backend.example.test/classes/c1/assignments/a1/submissions/ocr-scan",
    );
    expect(jwt.decode(data.token)).toMatchObject({ purpose: "scan-page" });
  });

  it("gives reference-document tickets to lecturers only", async () => {
    const asStudent = await callRoute({
      classId: "c1",
      assignmentId: "a1",
      purpose: "reference-document",
    });
    expect(asStudent.status).toBe(403);

    session.value = { user: { id: "dosen-1", role: "DOSEN" } };
    const asLecturer = await callRoute({
      classId: "c1",
      assignmentId: "a1",
      purpose: "reference-document",
    });
    expect(asLecturer.status).toBe(200);
    expect(jwt.decode(asLecturer.data.token)).toMatchObject({
      sub: "dosen-1",
      purpose: "reference-document",
    });

    const submissionAsLecturer = await callRoute({ classId: "c1", assignmentId: "a1" });
    expect(submissionAsLecturer.status).toBe(403);
  });

  it("refuses unknown purposes, odd ids and missing sessions", async () => {
    expect((await callRoute({ classId: "c1", assignmentId: "a1", purpose: "admin" })).status).toBe(
      400,
    );
    expect((await callRoute({ classId: "../x", assignmentId: "a1" })).status).toBe(400);
    session.value = null;
    expect((await callRoute({ classId: "c1", assignmentId: "a1" })).status).toBe(401);
  });

  it("falls back to the /api route when no public backend URL is set", async () => {
    vi.stubEnv("BACKEND_PUBLIC_URL", "");
    const { status, data } = await callRoute({ classId: "c1", assignmentId: "a1" });
    expect(status).toBe(200);
    expect(data).toEqual({ url: null });
  });
});
