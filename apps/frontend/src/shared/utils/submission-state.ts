/** The fields of a submission that decide where it stands in the lecturer's review. */
export interface ReviewableSubmission {
  activeVersionId: string | null;
  releasedGradeId: string | null;
  createdAt: string;
  versions: { id: string }[];
  evaluations: { versionId: string }[];
}

/**
 * released: the lecturer's grade is out. draft: an AI draft exists for the answer the student
 * submitted last. none: no draft yet (still running, failed, or AI is off), so the lecturer
 * grades it by hand.
 */
export type SubmissionState = "released" | "draft" | "none";

export function submissionState(sub: ReviewableSubmission): SubmissionState {
  if (sub.releasedGradeId) return "released";
  const activeId = sub.activeVersionId ?? sub.versions[0]?.id;
  return sub.evaluations.some((e) => e.versionId === activeId) ? "draft" : "none";
}

/** The submission that has waited longest for a decision, or undefined when none waits. */
export function oldestPending<T extends ReviewableSubmission>(subs: T[]): T | undefined {
  return subs
    .filter((s) => submissionState(s) !== "released")
    .reduce<T | undefined>(
      (oldest, s) =>
        !oldest || Date.parse(s.createdAt) < Date.parse(oldest.createdAt) ? s : oldest,
      undefined,
    );
}

/** A withdrawn or superseded revision must not appear as the published grade. */
export function releasedGrade<T extends { id: string; status: string }>(
  submission:
    | {
        releasedGradeId: string | null;
        grades: T[];
      }
    | undefined,
): T | undefined {
  return submission?.grades.find(
    (grade) => grade.id === submission.releasedGradeId && grade.status === "RELEASED",
  );
}
