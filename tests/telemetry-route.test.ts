import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/auth/auth", () => ({
  getSessionToken: async () => undefined,
}));

describe("/api/telemetry/client-error", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubEnv("BACKEND_URL", "http://backend.test");
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ recorded: true, id: "err-1" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function route() {
    vi.resetModules();
    return import("@/app/api/telemetry/client-error/route");
  }

  it("rejects empty payload with 400", async () => {
    const { POST } = await route();
    const res = await POST(
      new Request("http://localhost/api/telemetry/client-error", {
        method: "POST",
        body: "",
      }),
    );
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects oversized payload with 413", async () => {
    const { POST } = await route();
    const res = await POST(
      new Request("http://localhost/api/telemetry/client-error", {
        method: "POST",
        body: JSON.stringify({ route: "/dashboard", message: "x".repeat(9000) }),
      }),
    );
    expect(res.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards sanitized error report with x-request-id header", async () => {
    const { POST } = await route();
    const res = await POST(
      new Request("http://localhost/api/telemetry/client-error", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-request-id": "req-abc12345",
        },
        body: JSON.stringify({
          route: "/classes/123",
          message: "Boom",
          errorType: "TypeError",
          severity: "CRITICAL",
          meta: {
            component: "app/error.tsx",
            password: "should-be-dropped",
          },
        }),
      }),
    );
    expect(res.status).toBe(201);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://backend.test/telemetry/client-error");
    const headers = new Headers(init.headers);
    expect(headers.get("x-request-id")).toBe("req-abc12345");
    const sent = JSON.parse(String(init.body));
    expect(sent.requestId).toBe("req-abc12345");
    expect(sent.severity).toBe("CRITICAL");
    expect(sent.meta).toEqual({ component: "app/error.tsx" });
  });

  it("returns 202 gracefully when backend is offline", async () => {
    fetchMock.mockRejectedValue(new Error("ECONNREFUSED"));
    const { POST } = await route();
    const res = await POST(
      new Request("http://localhost/api/telemetry/client-error", {
        method: "POST",
        body: JSON.stringify({ route: "/login", message: "Oops" }),
      }),
    );
    expect(res.status).toBe(202);
    const data = await res.json();
    expect(data.recorded).toBe(false);
  });
});
