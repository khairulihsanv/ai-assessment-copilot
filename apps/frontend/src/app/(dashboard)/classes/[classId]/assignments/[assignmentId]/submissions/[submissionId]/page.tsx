import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AIReviewPanel } from "@/components/features/ai-review-panel";
import { fetchFromBackend } from "@/server/api/backend-client";
import { auth } from "@/server/auth/auth";

interface SubmissionReviewPageProps {
  params: Promise<{
    classId: string;
    assignmentId: string;
    submissionId: string;
  }>;
}

type ReviewProps = React.ComponentProps<typeof AIReviewPanel>;
interface SubmissionDetail {
  id: string;
  assignmentId: string;
  user: { name: string };
  activeVersionId: string | null;
  releasedGradeId: string | null;
  assignment: {
    title: string;
    maxScore: number;
    classId: string;
    class: { dosenId: string };
    rubric: { id: string; criteria: ReviewProps["rubricCriteria"]; aiGenerated: boolean } | null;
  };
  versions: (Pick<
    ReviewProps,
    "fileName" | "fileUrl" | "rawOcrText" | "isEdited" | "ocrStatus" | "pageCount" | "pages"
  > & { id: string; versionNumber: number; type: string; content: string | null })[];
  evaluations: (NonNullable<ReviewProps["initialAIEvaluation"]> & { versionId: string })[];
  grades: (NonNullable<ReviewProps["initialGrade"]> & {
    id: string;
    versionId: string;
    status: string;
  })[];
}

export const metadata = { title: "Tinjau jawaban" };

export default async function SubmissionReviewPage({ params }: SubmissionReviewPageProps) {
  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }

  const { classId, assignmentId, submissionId } = await params;

  const res = await fetchFromBackend<SubmissionDetail>(`/submissions/${submissionId}`, {
    userId: session.user.id,
    role: session.user.role,
  });

  if (res.status === 404) notFound();
  if (res.status === 403) {
    redirect(`/classes/${classId}/assignments/${assignmentId}`);
  }
  if (!res.ok) notFound();

  const submission = await res.json();

  if (
    !submission ||
    submission.assignmentId !== assignmentId ||
    submission.assignment.classId !== classId
  ) {
    notFound();
  }

  // Dosen verification
  if (submission.assignment.class.dosenId !== session.user.id) {
    redirect(`/classes/${classId}/assignments/${assignmentId}`);
  }

  const activeVersion = submission.versions.find((v) => v.id === submission.activeVersionId);
  if (!activeVersion) notFound();
  const initialAIEvaluation = submission.evaluations.find((e) => e.versionId === activeVersion.id);
  const initialGrade = submission.grades.find(
    (g) =>
      g.id === submission.releasedGradeId &&
      g.versionId === activeVersion.id &&
      g.status === "RELEASED",
  );

  // Prepare text content
  const displayContent = activeVersion.content || "";

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <Link
          href={`/classes/${classId}/assignments/${assignmentId}`}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          {submission.assignment.title}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">
          {submission.user.name}
        </h1>
        <p className="text-sm text-muted-foreground">
          Skor maksimal {submission.assignment.maxScore}
          {activeVersion.versionNumber > 1 ? ` · versi ke-${activeVersion.versionNumber}` : ""}
        </p>
      </div>

      <AIReviewPanel
        // A rubric the AI drafted during the first run arrives with the refresh: start over with it.
        key={`${activeVersion.id}:${submission.assignment.rubric?.id ?? "no-rubric"}`}
        submissionId={submission.id}
        submissionVersionId={activeVersion.id}
        releasedGradeId={submission.releasedGradeId}
        classId={classId}
        assignmentId={assignmentId}
        assignmentTitle={submission.assignment.title}
        maxScore={submission.assignment.maxScore}
        studentName={submission.user.name}
        submissionType={activeVersion.type || "ANY"}
        submissionContent={displayContent}
        fileName={activeVersion.fileName || ""}
        fileUrl={activeVersion.fileUrl || ""}
        rawOcrText={activeVersion.rawOcrText || null}
        isEdited={Boolean(activeVersion.isEdited)}
        ocrStatus={activeVersion.ocrStatus || null}
        pageCount={activeVersion.pageCount || activeVersion.pages?.length || 0}
        pages={activeVersion.pages || []}
        rubricCriteria={submission.assignment.rubric?.criteria}
        rubricAIGenerated={Boolean(submission.assignment.rubric?.aiGenerated)}
        initialAIEvaluation={initialAIEvaluation ?? null}
        initialGrade={initialGrade || null}
      />
    </div>
  );
}
