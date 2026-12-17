import { describe, expect, it } from "vitest";
import { breadcrumbFor } from "@/components/features/breadcrumb";

const labels = (path: string) => breadcrumbFor(path).map((c) => c.label);

describe("breadcrumbFor", () => {
  it("names a top-level page and does not link to itself", () => {
    expect(breadcrumbFor("/grading")).toEqual([{ label: "Koreksi" }]);
  });

  it("names the admin page instead of repeating 'Ruang kerja'", () => {
    expect(labels("/admin/ai")).toEqual(["Administrasi", "Pengaturan AI"]);
  });

  it("walks class, task and review without showing ids", () => {
    const crumbs = breadcrumbFor("/classes/c1/assignments/a1/submissions/s1");
    expect(crumbs.map((c) => c.label)).toEqual([
      "Kelas",
      "Detail kelas",
      "Tugas",
      "Tinjau jawaban",
    ]);
    expect(crumbs[1].href).toBe("/classes/c1");
    expect(crumbs[2].href).toBe("/classes/c1/assignments/a1");
    expect(crumbs[3].href).toBeUndefined();
  });

  it("knows the new-task, result and class rubric pages", () => {
    expect(labels("/classes/c1/assignments/new")).toEqual(["Kelas", "Detail kelas", "Tugas baru"]);
    expect(labels("/classes/c1/assignments/a1/result")).toEqual([
      "Kelas",
      "Detail kelas",
      "Tugas",
      "Hasil",
    ]);
    expect(labels("/classes/c1/rubrics")).toEqual(["Kelas", "Detail kelas", "Rubrik kelas"]);
  });
});
