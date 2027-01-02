import { isCrossSiteMutation } from "@admin/proxy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "ci-only-secret-0123456789-abcdefghijklmnop";

const adminSessionState = vi.hoisted(() => ({
  value: null as null | {
    token: string;
    user: { id: string; name: string; email: string; role: "ADMIN"; tv: number };
  },
}));

vi.mock("@admin/server/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@admin/server/auth")>();
  return {
    ...actual,
    adminAuth: async () => adminSessionState.value,
    getAdminToken: async () => adminSessionState.value?.token,
  };
});

type RouteCtx = { params: Promise<{ path: string[] }> };
const ctx = (path: string): RouteCtx => ({ params: Promise.resolve({ path: path.split("/") }) });

describe("apps/admin auth login route", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubEnv("INTERNAL_API_SECRET", SECRET);
    vi.stubEnv("BACKEND_URL", "http://backend.test");
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function loginRoute() {
    vi.resetModules();
    return import("@admin/app/api/auth/login/route");
  }

  it.each(["DOSEN", "MAHASISWA"])(
    "rejects %s account with 403 and sets no cookie",
    async (role) => {
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: "tok-non-admin",
            user: { id: "u1", name: "Budi", email: "budi@kampus.test", role },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
      const { POST } = await loginRoute();
      const res = await POST(
        new Request("http://localhost:3002/api/auth/login", {
          method: "POST",
          body: JSON.stringify({ email: "budi@kampus.test", password: "Password123!" }),
        }),
      );
      expect(res.status).toBe(403);
      expect(res.headers.get("set-cookie")).toBeNull();
    },
  );

  it("accepts ADMIN account and sets dexa_admin_session HttpOnly cookie", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          access_token: "tok-admin",
          user: { id: "a1", name: "Admin", email: "admin@kampus.test", role: "ADMIN" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const { POST } = await loginRoute();
    const res = await POST(
      new Request("http://localhost:3002/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: "admin@kampus.test", password: "AdminPassword123!" }),
      }),
    );
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("dexa_admin_session=tok-admin");
    expect(cookie.toLowerCase()).toContain("httponly");
  });
});

describe("apps/admin proxy & BFF routes", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubEnv("INTERNAL_API_SECRET", SECRET);
    vi.stubEnv("BACKEND_URL", "http://backend.test");
    vi.stubEnv("FRONTEND_URL", "http://frontend.test");
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    adminSessionState.value = {
      token: "admin-jwt",
      user: { id: "adm-1", name: "Admin", email: "admin@kampus.test", role: "ADMIN", tv: 0 },
    };
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("blocks cross-site mutations via CSRF helper", () => {
    expect(
      isCrossSiteMutation({
        method: "POST",
        pathname: "/api/admin/users",
        origin: "https://evil.example",
        host: "dexa-admin.vercel.app",
        secFetchSite: "cross-site",
      }),
    ).toBe(true);
    expect(
      isCrossSiteMutation({
        method: "POST",
        pathname: "/api/admin/users",
        origin: "https://dexa-admin.vercel.app",
        host: "dexa-admin.vercel.app",
        secFetchSite: "same-origin",
      }),
    ).toBe(false);
    expect(
      isCrossSiteMutation({
        method: "GET",
        pathname: "/api/admin/overview",
        origin: "https://evil.example",
        host: "dexa-admin.vercel.app",
        secFetchSite: "cross-site",
      }),
    ).toBe(false);
  });

  it("refuses unauthenticated /api/admin calls without contacting backend", async () => {
    adminSessionState.value = null;
    vi.resetModules();
    const { GET } = await import("@admin/app/api/admin/[...path]/route");
    const res = await GET(new Request("http://localhost:3002/api/admin/overview"), ctx("overview"));
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects non-whitelisted /api/admin paths with 404", async () => {
    vi.resetModules();
    const { GET } = await import("@admin/app/api/admin/[...path]/route");
    const res = await GET(
      new Request("http://localhost:3002/api/admin/secret/dump"),
      ctx("secret/dump"),
    );
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("relays allowed admin paths and preserves 409 dependencies on delete", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          detail: "Pengguna memiliki data akademik terkait.",
          dependencies: { ownedClasses: 2, submissions: 0, gradedRevisions: 1, enrollments: 0 },
        }),
        { status: 409, headers: { "content-type": "application/json" } },
      ),
    );
    vi.resetModules();
    const { DELETE } = await import("@admin/app/api/admin/[...path]/route");
    const res = await DELETE(
      new Request("http://localhost:3002/api/admin/users/u-123", { method: "DELETE" }),
      ctx("users/u-123"),
    );
    expect(res.status).toBe(409);
    const body = (await res.json()) as {
      error?: string;
      dependencies?: { ownedClasses: number };
    };
    expect(body.dependencies?.ownedClasses).toBe(2);
    expect(body.error).toContain("data akademik");
  });

  it("health-probe refuses non-admin and reports online/offline states", async () => {
    adminSessionState.value = null;
    vi.resetModules();
    const mod1 = await import("@admin/app/api/health-probe/route");
    const denied = await mod1.GET();
    expect(denied.status).toBe(403);

    adminSessionState.value = {
      token: "admin-jwt",
      user: { id: "adm-1", name: "Admin", email: "admin@kampus.test", role: "ADMIN", tv: 0 },
    };
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: "ready",
            database: "connected",
            migrations: "current",
            ai: { GRADING: "ready" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(new Response("<html></html>", { status: 200 }));

    vi.resetModules();
    const mod2 = await import("@admin/app/api/health-probe/route");
    const res = await mod2.GET();
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      backend: { ok: boolean; database: string; migrations: string };
      frontend: { ok: boolean; httpStatus: number };
    };
    expect(data.backend.ok).toBe(true);
    expect(data.backend.database).toBe("connected");
    expect(data.backend.migrations).toBe("current");
    expect(data.frontend.ok).toBe(true);
    expect(data.frontend.httpStatus).toBe(200);
  });
});
