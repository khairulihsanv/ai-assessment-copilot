import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  type CriterionResult,
  CriterionResults,
  ResultSheet,
} from "@/components/features/result-sheet";
import { fetchFromBackend } from "@/server/api/backend-client";
import { auth } from "@/server/auth/auth";

interface ResultPageProps {
  params: Promise<{ classId: string; assignmentId: string }>;
}

interface PublicCriterion {
  id: string;
  label: string;
  description?: string | null;
  maxScore: number;
  weight: number;
}

interface FinalCriterion {
  criterionId: string;
  finalScore: number | null;
  finalFeedback?: string | null;
}

interface AssignmentResult {
  submission: {
    assignment: {
      title: string;
      maxScore: number;
      class: { name: string; dosen: { name: string } };
      rubric: { criteria: PublicCriterion[] } | null;
    };
  } | null;
  grade: {
    criteria: FinalCriterion[] | null;
    finalScore: number;
    finalFeedback: string | null;
    createdAt: string;
    isAIAssisted: boolean;
  } | null;
}

export const metadata = { title: "Hasil penilaian" };

export default async function AssignmentResultPage({ params }: ResultPageProps) {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const { classId, assignmentId } = await params;
  const res = await fetchFromBackend<AssignmentResult>(
    `/classes/${classId}/assignments/${assignmentId}/result`,
    {
      userId: session.user.id,
      role: session.user.role,
    },
  );
  if (res.status === 403) notFound();
  if (!res.ok) redirect(`/classes/${classId}/assignments/${assignmentId}`);

  const { submission, grade } = await res.json();
  if (!submission || !grade) redirect(`/classes/${classId}/assignments/${assignmentId}`);

  const assignment = submission.assignment;
  const rubricCriteria: PublicCriterion[] = assignment.rubric?.criteria ?? [];
  const finalById = new Map<string, FinalCriterion>(
    (grade.criteria ?? []).map((c) => [c.criterionId, c]),
  );
  const rows: CriterionResult[] = rubricCriteria.flatMap((c) => {
    const final = finalById.get(c.id);
    if (final?.finalScore === null || final?.finalScore === undefined) return [];
    return [{ ...c, score: final.finalScore, feedback: final.finalFeedback }];
  });

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-12">
      <Link
        href={`/classes/${classId}/assignments/${assignmentId}`}
        className="inline-flex items-center gap-1 text-small text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft size={16} aria-hidden="true" />
        Kembali ke tugas
      </Link>

      <header>
        <h1 className="text-page text-foreground">{assignment.title}</h1>
        <p className="mt-0.5 text-body text-muted-foreground">
          {assignment.class.name}, dosen pengampu {assignment.class.dosen.name}.
        </p>
      </header>

      <ResultSheet
        score={grade.finalScore}
        maxScore={assignment.maxScore}
        feedback={grade.finalFeedback}
        dosenName={assignment.class.dosen.name}
        releasedAt={grade.createdAt}
        isAIAssisted={grade.isAIAssisted}
      >
        {rows.length > 0 && (
          <>
            <h3 className="sr-only">Rincian per kriteria</h3>
            <CriterionResults rows={rows} />
          </>
        )}
      </ResultSheet>
    </div>
  );
}
