import { describe, expect, it } from "vitest";
import { releasedGrade } from "@/shared/utils/submission-state";

type TestSubmission = {
  releasedGradeId: string | null;
  grades: { id: string; status: string; finalScore: number }[];
};

describe("releasedGrade", () => {
  it("should return undefined if there are no grades", () => {
    const submission: TestSubmission = { releasedGradeId: null, grades: [] };
    const result = releasedGrade(submission);
    expect(result).toBeUndefined();
  });

  it("should return undefined if grade is a draft", () => {
    const submission: TestSubmission = {
      releasedGradeId: null,
      grades: [{ id: "g1", status: "DRAFT", finalScore: 100 }],
    };
    const result = releasedGrade(submission);
    expect(result).toBeUndefined();
  });

  it("should return the grade if it is released and matches releasedGradeId", () => {
    const submission: TestSubmission = {
      releasedGradeId: "g1",
      grades: [
        { id: "g1", status: "RELEASED", finalScore: 80 },
        { id: "g2", status: "DRAFT", finalScore: 90 },
      ],
    };
    const result = releasedGrade(submission);
    expect(result?.id).toBe("g1");
  });

  it("should return undefined if releasedGradeId does not match the released grade", () => {
    const submission: TestSubmission = {
      releasedGradeId: "g2",
      grades: [{ id: "g1", status: "RELEASED", finalScore: 80 }],
    };
    const result = releasedGrade(submission);
    expect(result).toBeUndefined();
  });

  it("should return the grade even if the score is 0", () => {
    const submission: TestSubmission = {
      releasedGradeId: "g1",
      grades: [{ id: "g1", status: "RELEASED", finalScore: 0 }],
    };
    const result = releasedGrade(submission);
    expect(result?.finalScore).toBe(0);
  });
});
