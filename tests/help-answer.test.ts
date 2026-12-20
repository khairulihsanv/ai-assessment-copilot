import { describe, expect, it } from "vitest";
import { answerHelpQuestion, GRADE_REPLY } from "@/shared/utils";

describe("answerHelpQuestion", () => {
  it("sends every grade question to the lecturer, before any guide answer", () => {
    for (const q of [
      "Kenapa nilai saya 60?",
      "Skor rubrik saya salah",
      "mau banding nilai draf AI",
    ]) {
      expect(answerHelpQuestion(q)).toEqual({ kind: "grade", text: GRADE_REPLY });
    }
  });

  it("sends account problems to the system admin", () => {
    expect(answerHelpQuestion("Lupa kata sandi").kind).toBe("account");
    expect(answerHelpQuestion("Akun saya terkunci").kind).toBe("account");
    expect(answerHelpQuestion("saya tidak bisa masuk").kind).toBe("account");
  });

  it("answers usage questions from the guide with their source", () => {
    const answer = answerHelpQuestion("Cara gabung kelas");
    expect(answer.kind).toBe("guide");
    if (answer.kind === "guide") expect(answer.source).toBe("Panduan › Mahasiswa › Gabung kelas");
    expect(answerHelpQuestion("Kumpulkan lewat foto").kind).toBe("guide");
  });

  it("matches keywords at word starts only", () => {
    // "pakai" contains "ai" but is not a question about the AI draft.
    expect(answerHelpQuestion("cara pakai sampai selesai")).toMatchObject({ kind: "unknown" });
    expect(answerHelpQuestion("bagaimana menjalankan AI?")).toMatchObject({ kind: "guide" });
  });

  it("says when the guide has no answer", () => {
    expect(answerHelpQuestion("Apakah ada mode gelap untuk printer?").kind).toBe("unknown");
  });
});
