import { describe, expect, it } from "vitest";
import { oldestPending, type ReviewableSubmission, submissionState } from "@/shared/utils";

function sub(overrides: Partial<ReviewableSubmission> = {}): ReviewableSubmission {
  return {
    activeVersionId: "v2",
    releasedGradeId: null,
    createdAt: "2026-12-01T08:00:00Z",
    versions: [{ id: "v2" }, { id: "v1" }],
    evaluations: [],
    ...overrides,
  };
}

describe("submissionState", () => {
  it("is released once the lecturer's grade is out, whatever the drafts", () => {
    expect(submissionState(sub({ releasedGradeId: "g1" }))).toBe("released");
  });

  it("counts a draft only when it belongs to the answer submitted last", () => {
    expect(submissionState(sub({ evaluations: [{ versionId: "v2" }] }))).toBe("draft");
    expect(submissionState(sub({ evaluations: [{ versionId: "v1" }] }))).toBe("none");
  });

  it("falls back to the newest version when no active version is set", () => {
    const s = sub({ activeVersionId: null, evaluations: [{ versionId: "v2" }] });
    expect(submissionState(s)).toBe("draft");
  });
});

describe("oldestPending", () => {
  it("picks the longest-waiting submission that has no released grade", () => {
    const old = sub({ createdAt: "2026-11-01T08:00:00Z", releasedGradeId: "g" });
    const mid = sub({ createdAt: "2026-11-05T08:00:00Z" });
    const recent = sub({ createdAt: "2026-11-09T08:00:00Z" });
    expect(oldestPending([recent, old, mid])).toBe(mid);
  });

  it("is undefined when everything is released", () => {
    expect(oldestPending([sub({ releasedGradeId: "g" })])).toBeUndefined();
  });
});
