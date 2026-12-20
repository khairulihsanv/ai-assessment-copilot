import { expect, test } from "@playwright/test";
import { requireTestDatabaseUrl } from "../../apps/frontend/src/server/config/database-url";
import { createRows, deleteRows, FIXTURE_PASSWORD, updateRows } from "../../scripts/test-fixtures";

// The lecturer left the rubric empty: running the AI drafts a rubric first, then grades with it.
test.describe("Rubrik opsional: AI menyusun draf rubrik", () => {
  const stamp = Date.now();
  const teacherEmail = `rubrik-ai-dosen-${stamp}@test.local`;
  const createdUsers: string[] = [];
  let reviewPath = "";

  test.beforeAll(() => {
    requireTestDatabaseUrl(process.env.TEST_DATABASE_URL);
    const ids = createRows([
      {
        ref: "teacher",
        model: "User",
        values: {
          email: teacherEmail,
          role: "DOSEN",
          name: "Dosen Rubrik AI",
          password: FIXTURE_PASSWORD,
        },
      },
      {
        ref: "student",
        model: "User",
        values: {
          email: `rubrik-ai-mhs-${stamp}@test.local`,
          role: "MAHASISWA",
          name: "Dewi Lestari",
          password: FIXTURE_PASSWORD,
        },
      },
      {
        ref: "class",
        model: "Class",
        values: {
          name: "Basis Data",
          dosenId: "$ref:teacher",
          enrollmentKey: `RAI-${stamp.toString(36)}`,
        },
      },
      { model: "Enrollment", values: { classId: "$ref:class", mahasiswaId: "$ref:student" } },
      {
        ref: "task",
        model: "Assignment",
        values: {
          title: "Normalisasi Basis Data",
          instructions: "Jelaskan tujuan normalisasi dan terapkan bentuk normal kedua.",
          classId: "$ref:class",
          status: "PUBLISHED",
          submissionType: "TEXT",
          dueDate: new Date(Date.now() + 604800000).toISOString(),
        },
      },
      {
        ref: "submission",
        model: "Submission",
        values: { assignmentId: "$ref:task", mahasiswaId: "$ref:student" },
      },
      {
        ref: "version",
        model: "SubmissionVersion",
        values: {
          submissionId: "$ref:submission",
          versionNumber: 1,
          type: "TEXT",
          content:
            "Normalisasi mengurangi redundansi data. Bentuk normal kedua menghapus ketergantungan parsial.",
        },
      },
    ]);
    updateRows("Submission", { id: ids.submission }, { activeVersionId: ids.version });
    createdUsers.push(ids.teacher as string, ids.student as string);
    reviewPath = `/classes/${ids.class}/assignments/${ids.task}/submissions/${ids.submission}`;
  });

  test.afterAll(() => {
    if (createdUsers.length) deleteRows("User", { id: createdUsers });
  });

  test("tugas tanpa rubrik tetap bisa dinilai AI dengan rubrik yang disusun AI", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.locator("#email").fill(teacherEmail);
    await page.locator("#password").fill(FIXTURE_PASSWORD);
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.goto(reviewPath);
    await expect(page.getByText("Tugas ini belum memakai rubrik.")).toBeVisible();
    await page.getByRole("button", { name: "Jalankan AI", exact: true }).click();

    await expect(page.getByRole("heading", { name: "Penilaian per kriteria" })).toBeVisible({
      timeout: 30000,
    });
    await expect(page.getByText(/Rubrik disusun AI dari instruksi tugas/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Periksa atau ubah rubrik" })).toBeVisible();
    await expect(page.getByRole("group", { name: "Keputusan untuk Ketepatan isi" })).toBeVisible();
  });
});
