import { describe, expect, it } from "vitest";
import { isCrossSiteMutation } from "../apps/frontend/src/proxy";

const base = { pathname: "/api/classes", host: "dexa.example.com", secFetchSite: null };

describe("CSRF guard on BFF routes", () => {
  it("lets same-site mutations through", () => {
    expect(
      isCrossSiteMutation({ ...base, method: "POST", origin: "https://dexa.example.com" }),
    ).toBe(false);
  });
  it("refuses a mutation sent from another site", () => {
    expect(isCrossSiteMutation({ ...base, method: "POST", origin: "https://evil.example" })).toBe(
      true,
    );
    expect(
      isCrossSiteMutation({
        ...base,
        method: "DELETE",
        origin: "https://dexa.example.com.evil.example",
      }),
    ).toBe(true);
  });
  it("refuses when the browser says cross-site even without Origin", () => {
    expect(
      isCrossSiteMutation({ ...base, method: "POST", origin: null, secFetchSite: "cross-site" }),
    ).toBe(true);
  });
  it("refuses an opaque origin (sandboxed iframe, file://)", () => {
    expect(isCrossSiteMutation({ ...base, method: "POST", origin: "null" })).toBe(true);
  });
  it("does not touch reads or non-API pages", () => {
    expect(isCrossSiteMutation({ ...base, method: "GET", origin: "https://evil.example" })).toBe(
      false,
    );
    expect(
      isCrossSiteMutation({
        ...base,
        pathname: "/dashboard",
        method: "POST",
        origin: "https://evil.example",
      }),
    ).toBe(false);
  });
  it("lets server-to-server calls without browser headers through", () => {
    expect(isCrossSiteMutation({ ...base, method: "POST", origin: null })).toBe(false);
  });
  it("falls back to Referer when Origin and Sec-Fetch-Site are absent", () => {
    expect(
      isCrossSiteMutation({
        ...base,
        method: "POST",
        origin: null,
        referer: "https://dexa.example.com/classes/1",
      }),
    ).toBe(false);
    expect(
      isCrossSiteMutation({
        ...base,
        method: "POST",
        origin: null,
        referer: "https://untrusted.example/page",
      }),
    ).toBe(true);
    expect(
      isCrossSiteMutation({
        ...base,
        method: "POST",
        origin: null,
        referer: "https://dexa.example.com.untrusted.example/page",
      }),
    ).toBe(true);
    expect(
      isCrossSiteMutation({
        ...base,
        method: "POST",
        origin: null,
        referer: "not-a-valid-url",
      }),
    ).toBe(true);
  });
});
