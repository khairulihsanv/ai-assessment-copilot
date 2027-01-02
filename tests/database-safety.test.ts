import { describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "@/server/config/database-url";
import { releasedGrade } from "@/shared/utils/submission-state";

describe("Disposable test database guard", () => {
  it("accepts the explicit local CI database", () => {
    const url = "postgresql://test_user:test_password@localhost:5432/test_db?schema=public";
    expect(requireTestDatabaseUrl(url)).toBe(url);
  });
  it.each([
    undefined,
    "invalid",
    "postgresql://owner:pass@db.example.com/test_db",
    "postgresql://test_user:pass@localhost/neondb",
    "postgresql://owner:pass@localhost/test_db",
    "postgresql://test_user:pass@localhost/test_db?host=db.example.com",
    "postgresql://test_user:pass@localhost/test_db?schema=other",
  ])("rejects an unapproved or missing target (%s)", (url) => {
    expect(() => requireTestDatabaseUrl(url)).toThrow();
  });
});

describe("Released grade visibility", () => {
  it("hides RELEASED rows when no pointer is published", () => {
    expect(
      releasedGrade({ releasedGradeId: null, grades: [{ id: "g", status: "RELEASED" }] }),
    ).toBeUndefined();
  });
  it("hides withdrawn grade even when the pointer still exists", () => {
    expect(
      releasedGrade({ releasedGradeId: "g", grades: [{ id: "g", status: "WITHDRAWN" }] }),
    ).toBeUndefined();
  });
});
