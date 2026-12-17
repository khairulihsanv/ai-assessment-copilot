import { describe, expect, it } from "vitest";
import { classColor, classInitials } from "@/shared/utils";

describe("classInitials", () => {
  it("takes the first and last word so sibling classes differ", () => {
    expect(classInitials("Basis Data A")).toBe("BA");
    expect(classInitials("Basis Data B")).toBe("BB");
    expect(classInitials("Analisis dan Perancangan Sistem")).toBe("AS");
  });

  it("uses two letters of a single word and survives odd spacing", () => {
    expect(classInitials("Statistika")).toBe("ST");
    expect(classInitials("  basis   data  ")).toBe("BD");
    expect(classInitials("")).toBe("?");
  });
});

describe("classColor", () => {
  it("gives the same class the same colour every time", () => {
    expect(classColor("cls_123")).toBe(classColor("cls_123"));
  });

  it("always names one of the five class colour tokens", () => {
    for (const id of ["a", "cls_1", "cls_2", "8f1c2d", "a-very-long-class-identifier-0042"]) {
      expect(classColor(id)).toMatch(/^var\(--class-[1-5]\)$/);
    }
  });
});
