import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as getSubmissions } from "@/app/api/classes/[classId]/assignments/[assignmentId]/submissions/route";
import { GET as getClassDetails } from "@/app/api/classes/[classId]/route";
import { POST as finalizeGrade } from "@/app/api/submissions/[submissionId]/finalize/route";
import { requireTestDatabaseUrl } from "@/server/config/database-url";
import { createRows, deleteRows, selectRows, updateRows } from "../scripts/test-fixtures";

// Checked again here for accidental invocation outside the integration config.
const testUrl = requireTestDatabaseUrl(
  process.env.TEST_DATABASE_URL ||
    "postgresql://postgres:password@127.0.0.1:5432/ai_assessment_test",
);
process.env.DATABASE_URL = testUrl;

/** The submission's current version and released grade, as the release form sends them. */
function submissionState(id: string) {
  const [row] = selectRows<{ activeVersionId: string | null; releasedGradeId: string | null }>(
    "Submission",
    { id },
    ["activeVersionId", "releasedGradeId"],
  );
  if (!row) throw new Error(`submission ${id} tidak ditemukan`);
  return row;
}
const gradeCount = (submissionId: string) =>
  selectRows("GradeRevision", { submissionId }, ["id"]).length;
const runId = randomUUID();
const fixtureUsers: string[] = [];

const { authMock } = vi.hoisted(() => ({ authMock: vi.fn() }));
vi.mock("@/server/auth/auth", () => ({
  auth: authMock,
}));

describe("Integration Test: API Authorization (PostgreSQL Asli)", () => {
  let dosenId: string;
  let asistenId: string;
  let mahasiswa1Id: string;
  let mahasiswa2Id: string;
  let classId: string;
  let assignmentId: string;
  let submission1Id: string;

  beforeAll(() => {
    const users = [
      ["dosen", "Dosen Asli", `dosen-${runId}@example.invalid`, "DOSEN"],
      ["asisten", "Asisten", `asisten-${runId}@example.invalid`, "MAHASISWA"],
      ["mahasiswa1", "Mahasiswa 1", `mhs1-${runId}@example.invalid`, "MAHASISWA"],
      ["mahasiswa2", "Mahasiswa 2", `mhs2-${runId}@example.invalid`, "MAHASISWA"],
    ] as const;
    const ids = createRows([
      ...users.map(([ref, name, email, role]) => ({
        ref,
        model: "User",
        values: { name, email, role, passwordHash: "hash" },
      })),
      {
        ref: "class",
        model: "Class",
        values: {
          name: "Kelas Rahasia",
          enrollmentKey: `SECRET-KEY-${runId}`,
          dosenId: "$ref:dosen",
        },
      },
      ...(
        [
          ["asisten", "ASSISTANT"],
          ["mahasiswa1", "STUDENT"],
          ["mahasiswa2", "STUDENT"],
        ] as const
      ).map(([user, role]) => ({
        model: "Enrollment",
        values: { classId: "$ref:class", mahasiswaId: `$ref:${user}`, role },
      })),
      {
        ref: "rubric",
        model: "Rubric",
        values: { title: "Rubrik Ujian", classId: "$ref:class", createdById: "$ref:dosen" },
      },
      {
        model: "RubricCriterion",
        values: {
          rubricId: "$ref:rubric",
          label: "Akurasi",
          maxScore: 100,
          weight: 100,
          answerKey: "KUNCI RAHASIA: 42",
          material: "Materi privat",
          expectedAnswer: "PRIVATE LEGACY KEY",
          answerKeyEmbedding: [0.1],
          materialEmbedding: [0.2],
        },
      },
      {
        ref: "assignment",
        model: "Assignment",
        values: {
          title: "Tugas 1",
          status: "PUBLISHED",
          instructions: "Kerjakan",
          dueDate: new Date().toISOString(),
          classId: "$ref:class",
          rubricId: "$ref:rubric",
        },
      },
      ...[1, 2].flatMap((n) => [
        {
          ref: `submission${n}`,
          model: "Submission",
          values: { assignmentId: "$ref:assignment", mahasiswaId: `$ref:mahasiswa${n}` },
        },
        {
          ref: `version${n}`,
          model: "SubmissionVersion",
          values: {
            submissionId: `$ref:submission${n}`,
            versionNumber: 1,
            type: "TEXT",
            content: `Jawaban MHS ${n}`,
          },
        },
      ]),
    ]);
    for (const n of [1, 2]) {
      updateRows(
        "Submission",
        { id: ids[`submission${n}`] },
        { activeVersionId: ids[`version${n}`] },
      );
    }
    fixtureUsers.push(...users.map(([ref]) => ids[ref] as string));
    dosenId = ids.dosen as string;
    asistenId = ids.asisten as string;
    mahasiswa1Id = ids.mahasiswa1 as string;
    mahasiswa2Id = ids.mahasiswa2 as string;
    classId = ids.class as string;
    assignmentId = ids.assignment as string;
    submission1Id = ids.submission1 as string;
  });

  afterAll(() => {
    // The class and everything under it belong to the lecturer and go with the users.
    if (fixtureUsers.length) deleteRows("User", { id: fixtureUsers });
  });

  it("1. menolak akses tanpa sesi", async () => {
    authMock.mockResolvedValue(null);
    const req = new Request(`http://localhost/api/classes/${classId}`);
    const res = await getClassDetails(req, { params: Promise.resolve({ classId }) });
    expect(res.status).toBe(401);
  });

  it("2. menolak mahasiswa lintas kelas / tidak terdaftar", async () => {
    const { spy } = createRows([
      {
        ref: "spy",
        model: "User",
        values: {
          name: "Spy",
          email: `spy-${runId}@example.invalid`,
          passwordHash: "hash",
          role: "MAHASISWA",
        },
      },
    ]);
    fixtureUsers.push(spy as string);
    authMock.mockResolvedValue({ user: { id: spy, role: "MAHASISWA" } });
    const req = new Request(`http://localhost/api/classes/${classId}`);
    const res = await getClassDetails(req, { params: Promise.resolve({ classId }) });
    expect(res.status).toBe(403);
  });

  it("3. mahasiswa tidak melihat sumber privat (answerKey, material, enrollmentKey)", async () => {
    authMock.mockResolvedValue({ user: { id: mahasiswa1Id, role: "MAHASISWA" } });
    const req = new Request(`http://localhost/api/classes/${classId}`);
    const res = await getClassDetails(req, { params: Promise.resolve({ classId }) });
    expect(res.status).toBe(200);
    const data = (await res.json()) as any;
    expect(data.enrollmentKey).toBeUndefined();
    for (const field of [
      "answerKey",
      "material",
      "expectedAnswer",
      "answerKeyEmbedding",
      "materialEmbedding",
    ]) {
      expect(data.rubrics[0].criteria[0]).not.toHaveProperty(field);
    }
  });

  it("4. dosen pengampu melihat answerKey dan data sensitif secara utuh", async () => {
    authMock.mockResolvedValue({ user: { id: dosenId, role: "DOSEN" } });
    const req = new Request(`http://localhost/api/classes/${classId}`);
    const res = await getClassDetails(req, { params: Promise.resolve({ classId }) });
    expect(res.status).toBe(200);
    const data = (await res.json()) as any;
    expect(data.enrollmentKey).toBe(`SECRET-KEY-${runId}`);
    expect(data.rubrics[0].criteria[0].answerKey).toBe("KUNCI RAHASIA: 42");
  });

  it("5. mahasiswa hanya melihat submisi miliknya sendiri", async () => {
    authMock.mockResolvedValue({ user: { id: mahasiswa1Id, role: "MAHASISWA" } });
    const req = new Request(
      `http://localhost/api/classes/${classId}/assignments/${assignmentId}/submissions`,
    );
    const res = await getSubmissions(req, { params: Promise.resolve({ classId, assignmentId }) });
    expect(res.status).toBe(200);
    const data = (await res.json()) as any;
    expect(data.length).toBe(1);
    expect(data[0].userId).toBe(mahasiswa1Id);
  });

  it("6. dosen dan asisten melihat semua submisi", async () => {
    authMock.mockResolvedValue({ user: { id: asistenId, role: "MAHASISWA" } });
    const req = new Request(
      `http://localhost/api/classes/${classId}/assignments/${assignmentId}/submissions`,
    );
    const res = await getSubmissions(req, { params: Promise.resolve({ classId, assignmentId }) });
    expect(res.status).toBe(200);
    const data = (await res.json()) as any;
    expect(data.length).toBe(2);
  });

  it("7. asisten tidak dapat memfinalisasi nilai", async () => {
    authMock.mockResolvedValue({ user: { id: asistenId, role: "MAHASISWA" } });
    const body = JSON.stringify({ finalScore: 100, finalFeedback: "Bagus" });
    const req = new Request(`http://localhost/api/submissions/${submission1Id}/finalize`, {
      method: "POST",
      body,
    });
    const res = await finalizeGrade(req, {
      params: Promise.resolve({ submissionId: submission1Id }),
    });
    expect(res.status).toBe(403);
  });

  it("8. dosen pengampu dapat memfinalisasi nilai", async () => {
    authMock.mockResolvedValue({ user: { id: dosenId, role: "DOSEN" } });
    const current = submissionState(submission1Id);
    const body = JSON.stringify({
      expectedSubmissionVersionId: current.activeVersionId,
      expectedReleasedGradeId: current.releasedGradeId,
      finalScore: 90,
      finalFeedback: "Sangat Baik",
      isAIAssisted: false,
      editedFromAI: false,
    });
    const req = new Request(`http://localhost/api/submissions/${submission1Id}/finalize`, {
      method: "POST",
      body,
    });
    const res = await finalizeGrade(req, {
      params: Promise.resolve({ submissionId: submission1Id }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as any;
    expect(data.success).toBe(true);
  });

  it("9. mahasiswa tidak menerima nilai/draf evaluasi AI yang belum dirilis", async () => {
    // Sisipkan AI evaluation (draft)
    createRows([
      {
        model: "EvaluationRun",
        values: {
          submissionId: submission1Id,
          versionId: submissionState(submission1Id).activeVersionId,
          rawModelOutput: { foo: "bar" },
          perCriterionScore: [],
          suggestedTotalScore: 85,
          suggestedFeedback: "Draft AI feedback",
          status: "COMPLETED",
        },
      },
    ]);

    authMock.mockResolvedValue({ user: { id: mahasiswa1Id, role: "MAHASISWA" } });
    const req = new Request(
      `http://localhost/api/classes/${classId}/assignments/${assignmentId}/submissions`,
    );
    const res = await getSubmissions(req, { params: Promise.resolve({ classId, assignmentId }) });
    expect(res.status).toBe(200);
    const data = (await res.json()) as any;

    // Mahasiswa harusnya tidak menerima field evaluations karena isPrivileged = false
    expect(data[0]).not.toHaveProperty("evaluations");

    // Dosen harus menerimanya
    authMock.mockResolvedValue({ user: { id: dosenId, role: "DOSEN" } });
    const reqDosen = new Request(
      `http://localhost/api/classes/${classId}/assignments/${assignmentId}/submissions`,
    );
    const resDosen = await getSubmissions(reqDosen, {
      params: Promise.resolve({ classId, assignmentId }),
    });
    const dataDosen = (await resDosen.json()) as any;
    const reviewed = dataDosen.find((item: { id: string }) => item.id === submission1Id);
    expect(reviewed).toHaveProperty("evaluations");
    expect(
      reviewed.evaluations.some(
        (item: { suggestedTotalScore: number }) => item.suggestedTotalScore === 85,
      ),
    ).toBe(true);
  });
  it("10. hides all unpublished grade revisions and non-active releases", async () => {
    const current = submissionState(submission1Id);
    createRows(
      ["DRAFT", "APPROVED", "WITHDRAWN", "SUPERSEDED", "RELEASED"].map((status) => ({
        model: "GradeRevision",
        values: {
          submissionId: submission1Id,
          versionId: current.activeVersionId,
          status,
          finalScore: 1,
          finalFeedback: "PRIVATE DRAFT",
          gradedById: dosenId,
        },
      })),
    );
    authMock.mockResolvedValue({ user: { id: mahasiswa1Id, role: "MAHASISWA" } });
    const res = await getSubmissions(new Request("http://localhost/api/test"), {
      params: Promise.resolve({ classId, assignmentId }),
    });
    const data = (await res.json()) as any;
    expect(res.status).toBe(200);
    expect(data[0].grades.map((grade: { id: string }) => grade.id)).toEqual(
      current.releasedGradeId ? [current.releasedGradeId] : [],
    );
    expect(JSON.stringify(data)).not.toContain("PRIVATE DRAFT");
  });

  it("11. rejects stale release tokens without creating another grade", async () => {
    const current = submissionState(submission1Id);
    const count = gradeCount(submission1Id);
    authMock.mockResolvedValue({ user: { id: dosenId, role: "DOSEN" } });
    const request = new Request("http://localhost/api/test", {
      method: "POST",
      body: JSON.stringify({
        finalScore: 80,
        finalFeedback: "Stale tab",
        expectedSubmissionVersionId: current.activeVersionId,
        expectedReleasedGradeId: "outdated-grade",
      }),
    });
    expect(
      (await finalizeGrade(request, { params: Promise.resolve({ submissionId: submission1Id }) }))
        .status,
    ).toBe(409);
    expect(gradeCount(submission1Id)).toBe(count);
  });

  it("12. allows only one of two simultaneous releases from the same snapshot", async () => {
    const current = submissionState(submission1Id);
    authMock.mockResolvedValue({ user: { id: dosenId, role: "DOSEN" } });
    const release = () =>
      finalizeGrade(
        new Request("http://localhost/api/test", {
          method: "POST",
          body: JSON.stringify({
            finalScore: 75,
            finalFeedback: "Concurrent review",
            expectedSubmissionVersionId: current.activeVersionId,
            expectedReleasedGradeId: current.releasedGradeId,
          }),
        }),
        { params: Promise.resolve({ submissionId: submission1Id }) },
      );
    const count = gradeCount(submission1Id);
    const results = await Promise.all([release(), release()]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(gradeCount(submission1Id)).toBe(count + 1);
  });
});
