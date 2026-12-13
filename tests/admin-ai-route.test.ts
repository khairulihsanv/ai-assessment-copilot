import jwt from "jsonwebtoken";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "ci-only-secret-0123456789-abcdefghijklmnop";

const session = vi.hoisted(() => ({
  value: null as null | { user: { id: string; role: string } },
}));
vi.mock("@/server/auth/auth", () => ({
  auth: async () => session.value,
  getSessionToken: async () => undefined,
}));

type Ctx = { params: Promise<{ path: string[] }> };
const ctx = (path: string): Ctx => ({ params: Promise.resolve({ path: path.split("/") }) });

describe("/api/admin/ai/[...path]", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubEnv("INTERNAL_API_SECRET", SECRET);
    vi.stubEnv("BACKEND_URL", "http://backend.test");
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    session.value = { user: { id: "adm-1", role: "ADMIN" } };
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function route() {
    vi.resetModules();
    return import("@/app/api/admin/ai/[...path]/route");
  }

  it.each(["DOSEN", "MAHASISWA"])("refuses %s without calling the backend", async (role) => {
    session.value = { user: { id: "u1", role } };
    const { GET } = await route();
    const res = await GET(new Request("http://localhost/api/admin/ai/settings"), ctx("settings"));
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a visitor who is not signed in", async () => {
    session.value = null;
    const { PUT } = await route();
    const res = await PUT(
      new Request("http://localhost/api/admin/ai/settings/GRADING", { method: "PUT", body: "{}" }),
      ctx("settings/GRADING"),
    );
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards an admin request with a signed internal token for that admin", async () => {
    const { GET } = await route();
    const res = await GET(new Request("http://localhost/api/admin/ai/usage?days=7"), ctx("usage"));
    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://backend.test/admin/ai/usage?days=7");
    const bearer = new Headers(init.headers).get("Authorization") ?? "";
    const claims = jwt.verify(bearer.replace("Bearer ", ""), SECRET, {
      algorithms: ["HS256"],
      issuer: "dexa-backend",
      audience: "dexa-client",
    }) as { sub: string; role: string };
    expect(claims.sub).toBe("adm-1");
  });

  it("sends the body of a PUT to the matching use case", async () => {
    const { PUT } = await route();
    await PUT(
      new Request("http://localhost/api/admin/ai/settings/GRADING", {
        method: "PUT",
        body: JSON.stringify({ model: "m" }),
      }),
      ctx("settings/GRADING"),
    );
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://backend.test/admin/ai/settings/GRADING");
    expect(init.method).toBe("PUT");
    expect(init.body).toBe('{"model":"m"}');
  });

  it.each([
    "settings/CHAT",
    "settings/GRADING/../../auth/me",
    "settings/GRADING/test/extra",
    "../auth/me",
    "documents",
  ])("does not reach other backend paths (%s)", async (path) => {
    const { GET } = await route();
    const res = await GET(new Request("http://localhost/api/admin/ai/x"), ctx(path));
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("passes the backend's error message on", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ detail: "API key groq belum terpasang" }), {
        status: 422,
        headers: { "content-type": "application/json" },
      }),
    );
    const { PUT } = await route();
    const res = await PUT(
      new Request("http://localhost/api/admin/ai/settings/GRADING", { method: "PUT", body: "{}" }),
      ctx("settings/GRADING"),
    );
    expect(res.status).toBe(422);
    expect((await res.json()).error).toContain("belum terpasang");
  });
});
