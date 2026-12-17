import { describe, expect, it } from "vitest";
import { formatScore } from "@/shared/utils";

describe("formatScore", () => {
  it("rounds to two decimals with an Indonesian decimal comma", () => {
    expect(formatScore(86.66666666666667)).toBe("86,67");
    expect(formatScore(83.33333333333333)).toBe("83,33");
    expect(formatScore(7.5)).toBe("7,5");
  });

  it("keeps whole numbers and zero as they are", () => {
    expect(formatScore(70)).toBe("70");
    expect(formatScore(0)).toBe("0");
  });

  it("shows a dash for a missing score instead of 0 or NaN", () => {
    expect(formatScore(null)).toBe("–");
    expect(formatScore(undefined)).toBe("–");
    expect(formatScore(Number.NaN)).toBe("–");
  });
});
