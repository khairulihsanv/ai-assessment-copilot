import { describe, expect, it } from "vitest";
import { cn } from "@/shared/utils/cn";

describe("cn", () => {
  it("mempertahankan ukuran teks kustom di samping warna teks", () => {
    expect(cn("text-small", "text-primary")).toBe("text-small text-primary");
  });

  it("tetap menggabungkan ukuran teks yang bertabrakan", () => {
    expect(cn("text-small", "text-page")).toBe("text-page");
  });
});
