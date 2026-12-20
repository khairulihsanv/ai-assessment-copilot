import { createRows, deleteRows, FIXTURE_PASSWORD } from "./test-fixtures.js";

export { FIXTURE_PASSWORD };

const USERS = [
  ["dosenA", "dosen_a@test.local", "Dr. Dosen A, M.Kom.", "DOSEN"],
  ["dosenB", "dosen_b@test.local", "Prof. Dosen B, Ph.D.", "DOSEN"],
  ["mahasiswaA", "mhs_a@test.local", "Mahasiswa A Pratama", "MAHASISWA"],
  ["mahasiswaB", "mhs_b@test.local", "Mahasiswa B Santoso", "MAHASISWA"],
  ["asistenA", "asisten_a@test.local", "Asisten A Wijaya", "MAHASISWA"],
] as const;

/**
 * Deterministic accounts, classes and one published assignment for the E2E specs.
 * Earlier fixture users are removed first; their classes and work go with them (cascade).
 */
export function seedE2EFixtures(): void {
  deleteRows("User", { email: USERS.map(([, email]) => email) });

  const dueDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  createRows([
    ...USERS.map(([ref, email, name, role]) => ({
      ref,
      model: "User",
      values: { email, name, role, password: FIXTURE_PASSWORD },
    })),
    {
      ref: "classA",
      model: "Class",
      values: {
        name: "Rekayasa Perangkat Lunak A",
        subject: "RPL-2026",
        description: "Kelas RPL Tahun Ajaran 2026/2027",
        enrollmentKey: "KEY-RPLA",
        dosenId: "$ref:dosenA",
      },
    },
    {
      ref: "classB",
      model: "Class",
      values: {
        name: "Basis Data B",
        subject: "BD-2026",
        description: "Kelas Basis Data Lanjut",
        enrollmentKey: "KEY-BDB",
        dosenId: "$ref:dosenB",
      },
    },
    {
      model: "Enrollment",
      values: { classId: "$ref:classA", mahasiswaId: "$ref:mahasiswaA", role: "STUDENT" },
    },
    {
      model: "Enrollment",
      values: { classId: "$ref:classA", mahasiswaId: "$ref:asistenA", role: "ASSISTANT" },
    },
    {
      model: "Enrollment",
      values: { classId: "$ref:classB", mahasiswaId: "$ref:mahasiswaB", role: "STUDENT" },
    },
    {
      ref: "rubricA",
      model: "Rubric",
      values: {
        title: "Rubrik Penilaian Analisis Perangkat Lunak",
        classId: "$ref:classA",
        createdById: "$ref:dosenA",
      },
    },
    {
      model: "RubricCriterion",
      values: {
        rubricId: "$ref:rubricA",
        label: "Ketepatan Analisis",
        description: "Analisis use-case dan kebutuhan sistem lengkap",
        maxScore: 60,
        weight: 60,
        answerKey:
          "Sistem harus memuat identifikasi aktor, functional requirement, dan use case diagram.",
      },
    },
    {
      model: "RubricCriterion",
      values: {
        rubricId: "$ref:rubricA",
        label: "Kualitas Penjelasan",
        description: "Bahasa terstruktur dan disertai contoh kasus nyata",
        maxScore: 40,
        weight: 40,
        material: "Gunakan pedoman penulisan dokumen SRS IEEE 830.",
      },
    },
    {
      model: "Assignment",
      values: {
        title: "Tugas 1: Spesifikasi Kebutuhan Perangkat Lunak",
        instructions: "Uraikan kebutuhan fungsional dan non-fungsional aplikasi web e-learning.",
        submissionType: "ANY",
        dueDate,
        maxScore: 100,
        status: "PUBLISHED",
        classId: "$ref:classA",
        rubricId: "$ref:rubricA",
      },
    },
  ]);
}
