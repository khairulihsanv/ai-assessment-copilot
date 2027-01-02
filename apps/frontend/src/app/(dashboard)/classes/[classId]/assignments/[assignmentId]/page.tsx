import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ClassMark } from "@/components/features/class-mark";
import { ResultSheet } from "@/components/features/result-sheet";
import { type MapStudent, SubmissionMap } from "@/components/features/submission-map";
import { SubmissionUploader } from "@/components/features/submission-uploader";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { fetchFromBackend } from "@/server/api/backend-client";
import { auth } from "@/server/auth/auth";
import {
  cn,
  formatDeadline,
  formatRelativeTime,
  formatScore,
  oldestPending,
  type ReviewableSubmission,
  submissionState,
} from "@/shared/utils";
import { FORMAT_LABEL, type SubmissionFormat } from "@/shared/utils/submission-format";
import { releasedGrade } from "@/shared/utils/submission-state";

interface AssignmentDetailPageProps {
  params: Promise<{ classId: string; assignmentId: string }>;
}

interface Grade {
  id: string;
  status: string;
  finalScore: number;
  finalFeedback: string | null;
  isAIAssisted: boolean;
  createdAt: string;
}

interface Submission extends ReviewableSubmission {
  id: string;
  userId: string;
  user: { id: string; name: string | null; email: string } | null;
  grades: Grade[];
  versions: {
    id: string;
    type: string;
    fileName: string | null;
    content?: string | null;
    submittedAt: string;
  }[];
  evaluations: { versionId: string; suggestedTotalScore: number | null }[];
}

interface Criterion {
  id: string;
  label: string;
  description?: string | null;
  weight: number;
  maxScore: number;
}

interface AssignmentDetail {
  title: string;
  instructions: string;
  dueDate: string;
  maxScore: number;
  submissionType: SubmissionFormat;
  allowScan?: boolean;
  class: {
    name: string;
    dosenId: string;
    dosen: { name: string };
    enrollments?: { user?: { id: string; name: string | null; email: string } }[];
  };
  submissions: Submission[];
  rubric: { title: string; criteria: Criterion[] } | null;
}

export const metadata = {
  title: "Detail tugas — Dexa Assessment",
};

function StatusBadge({ sub }: { sub: Submission }) {
  const state = submissionState(sub);
  if (state === "released") {
    const grade = releasedGrade(sub);
    return <Badge variant="decision">Nilai {formatScore(grade?.finalScore)}</Badge>;
  }
  if (state === "draft") {
    const activeId = sub.activeVersionId ?? sub.versions[0]?.id;
    const draft = sub.evaluations.find((e) => e.versionId === activeId);
    return <Badge variant="draft">Draf AI {formatScore(draft?.suggestedTotalScore)}</Badge>;
  }
  return <Badge variant="neutral">Belum ada draf</Badge>;
}

export default async function AssignmentDetailPage({ params }: AssignmentDetailPageProps) {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const { classId, assignmentId } = await params;
  const res = await fetchFromBackend<AssignmentDetail>(
    `/classes/${classId}/assignments/${assignmentId}`,
    {
      userId: session.user.id,
      role: session.user.role,
    },
  );

  if (res.status === 404) notFound();
  if (res.status === 403) redirect("/classes");
  if (!res.ok) notFound();

  const assignment = await res.json();
  const enrollments: { user?: { id: string; name: string | null; email: string } }[] =
    assignment.class?.enrollments ?? [];
  const isDosen = assignment.class?.dosenId === session.user.id;
  if (!isDosen && !enrollments.some((e) => e.user?.id === session.user.id)) {
    redirect("/classes");
  }

  const submissions: Submission[] = assignment.submissions;
  const criteria: Criterion[] = assignment.rubric?.criteria ?? [];
  const due = new Date(assignment.dueDate);
  const reviewHref = (subId: string) =>
    `/classes/${classId}/assignments/${assignmentId}/submissions/${subId}`;

  return (
    <div className="space-y-6 pb-12">
      <Link
        href={`/classes/${classId}`}
        className="inline-flex items-center gap-1 text-small text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft size={16} aria-hidden="true" />
        {assignment.class.name}
      </Link>

      <header className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <ClassMark classId={classId} name={assignment.class.name} size="md" />
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-page text-foreground">{assignment.title}</h1>
          <p className="mt-0.5 text-body text-muted-foreground">
            Tenggat {formatDeadline(due)}.{" "}
            {FORMAT_LABEL[assignment.submissionType] ?? "Teks atau file"}, maks.{" "}
            {assignment.maxScore} poin.
            {!isDosen && ` Dosen pengampu ${assignment.class.dosen.name}.`}
          </p>
        </div>
        {isDosen && (
          <Link
            href={`/classes/${classId}/rubrics`}
            className={buttonVariants({ variant: "outline" })}
          >
            Rubrik kelas
          </Link>
        )}
      </header>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0 space-y-6">
          {isDosen ? (
            <DosenWork
              submissions={submissions}
              enrollments={enrollments}
              due={due}
              reviewHref={reviewHref}
            />
          ) : (
            <StudentWork
              submission={submissions.find((s) => s.userId === session.user.id)}
              assignment={assignment}
              classId={classId}
              assignmentId={assignmentId}
            />
          )}
        </div>

        <aside className="space-y-4">
          <section className="rounded-xl border border-border bg-card p-5">
            <h2 className="font-heading text-body font-semibold">Instruksi</h2>
            <p className="mt-2 text-body whitespace-pre-wrap text-foreground">
              {assignment.instructions}
            </p>
          </section>
          <section className="rounded-xl border border-border bg-card p-5">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-heading text-body font-semibold">
                {assignment.rubric ? assignment.rubric.title : "Rubrik"}
              </h2>
              {criteria.length > 0 && (
                <span className="text-small text-muted-foreground">{criteria.length} kriteria</span>
              )}
            </div>
            {criteria.length > 0 ? (
              <ul className="mt-2 divide-y divide-border">
                {criteria.map((crit) => (
                  <li key={crit.id} className="py-2.5">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-body font-medium">{crit.label}</span>
                      <span className="shrink-0 text-small tabular-nums text-muted-foreground">
                        {crit.weight}%
                      </span>
                    </div>
                    {crit.description && (
                      <p className="mt-0.5 text-small text-muted-foreground">{crit.description}</p>
                    )}
                    <p className="mt-0.5 text-caption text-muted-foreground">
                      maks. {crit.maxScore} poin
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-small text-muted-foreground">
                Tugas ini dinilai dari instruksinya, tanpa rubrik kelas.
              </p>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

function DosenWork({
  submissions,
  enrollments,
  due,
  reviewHref,
}: {
  submissions: Submission[];
  enrollments: { user?: { id: string; name: string | null; email: string } }[];
  due: Date;
  reviewHref: (subId: string) => string;
}) {
  const byStudent = new Map(submissions.map((s) => [s.userId, s]));
  const students: MapStudent[] = enrollments.flatMap((e) => {
    if (!e.user) return [];
    const sub = byStudent.get(e.user.id);
    return [
      {
        id: e.user.id,
        name: e.user.name || e.user.email,
        state: sub ? submissionState(sub) : "missing",
        href: sub ? reviewHref(sub.id) : undefined,
      },
    ];
  });
  const pending = submissions.filter((s) => submissionState(s) !== "released");
  const oldest = oldestPending(submissions);
  // Waiting answers first and oldest first, then the released ones.
  const rows = [...submissions].sort((a, b) => {
    const aDone = a.releasedGradeId ? 1 : 0;
    const bDone = b.releasedGradeId ? 1 : 0;
    return aDone - bDone || Date.parse(a.createdAt) - Date.parse(b.createdAt);
  });

  return (
    <>
      <section
        aria-labelledby="map-heading"
        className="rounded-xl border border-border bg-card p-5 sm:p-6"
      >
        <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 basis-64">
            <h2 id="map-heading" className="font-heading text-section text-foreground">
              {pending.length === 0
                ? "Tidak ada jawaban yang menunggu"
                : `${pending.length} jawaban menunggu keputusan Anda`}
            </h2>
            <p className="mt-1 text-body text-muted-foreground">
              Satu kotak satu mahasiswa. Pilih kotak untuk membuka jawabannya.
            </p>
          </div>
          {oldest && (
            <Link href={reviewHref(oldest.id)} className={buttonVariants()}>
              Mulai dari yang terlama
            </Link>
          )}
        </div>
        {students.length === 0 ? (
          <p className="text-body text-muted-foreground">Belum ada mahasiswa di kelas ini.</p>
        ) : (
          <SubmissionMap students={students} />
        )}
      </section>

      <section aria-labelledby="answers-heading" className="space-y-3">
        <h2 id="answers-heading" className="font-heading text-lead font-semibold">
          Jawaban masuk{" "}
          <span className="tabular-nums text-muted-foreground">{submissions.length}</span>
        </h2>
        {rows.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-5 py-8 text-body text-muted-foreground">
            Belum ada mahasiswa yang mengumpulkan tugas ini.
          </p>
        ) : (
          <div className="overflow-hidden rounded-xl border border-border bg-card">
            <table className="w-full border-collapse text-body max-md:block">
              <caption className="sr-only">
                Jawaban masuk, yang menunggu paling lama di atas
              </caption>
              <thead className="max-md:hidden">
                <tr className="border-b border-border text-left text-small text-muted-foreground">
                  <th scope="col" className="px-4 py-3 font-medium">
                    Mahasiswa
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Format
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Masuk
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3">
                    <span className="sr-only">Aksi</span>
                  </th>
                </tr>
              </thead>
              <tbody className="max-md:block">
                {rows.map((sub) => {
                  const name = sub.user?.name || sub.user?.email || "Mahasiswa";
                  const version =
                    sub.versions.find((v) => v.id === sub.activeVersionId) ?? sub.versions[0];
                  const late = Date.parse(sub.createdAt) > due.getTime();
                  const released = Boolean(sub.releasedGradeId);
                  return (
                    <tr
                      key={sub.id}
                      className="border-b border-border last:border-b-0 hover:bg-muted/50 max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-4 max-md:gap-y-1.5 max-md:px-4 max-md:py-3"
                    >
                      <td className="px-4 py-3 font-medium max-md:w-full max-md:p-0">{name}</td>
                      <td className="max-w-[220px] px-4 py-3 text-muted-foreground sm:max-w-[260px] max-md:max-w-[65%] max-md:p-0">
                        <span
                          className="block truncate"
                          title={
                            version?.type === "TEXT" || !version?.fileName
                              ? "Teks"
                              : version.fileName
                          }
                        >
                          {version?.type === "TEXT" || !version?.fileName
                            ? "Teks"
                            : version.fileName}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums max-md:p-0">
                        {formatRelativeTime(sub.createdAt)}
                        {late && <span className="block text-small text-danger-fg">terlambat</span>}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 max-md:p-0">
                        <StatusBadge sub={sub} />
                      </td>
                      <td className="w-px whitespace-nowrap px-4 py-3 text-right max-md:ml-auto max-md:w-auto max-md:shrink-0 max-md:p-0">
                        <Link
                          href={reviewHref(sub.id)}
                          aria-label={`${released ? "Lihat nilai" : "Tinjau jawaban"} ${name}`}
                          className={cn(
                            buttonVariants({ variant: "outline", size: "sm" }),
                            "shrink-0 whitespace-nowrap pointer-coarse:h-11",
                          )}
                        >
                          {released ? "Lihat nilai" : "Tinjau"}
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function StudentWork({
  submission,
  assignment,
  classId,
  assignmentId,
}: {
  submission: Submission | undefined;
  assignment: AssignmentDetail;
  classId: string;
  assignmentId: string;
}) {
  const released = releasedGrade(submission);

  if (released) {
    return (
      <ResultSheet
        score={released.finalScore}
        maxScore={assignment.maxScore}
        feedback={released.finalFeedback}
        dosenName={assignment.class.dosen.name}
        releasedAt={released.createdAt}
        isAIAssisted={released.isAIAssisted}
      >
        <Link
          href={`/classes/${classId}/assignments/${assignmentId}/result`}
          className="mt-3 inline-flex text-body font-medium text-primary underline underline-offset-4"
        >
          Lihat rincian per kriteria
        </Link>
      </ResultSheet>
    );
  }

  return (
    <SubmissionUploader
      classId={classId}
      assignmentId={assignmentId}
      allowedType={assignment.submissionType}
      allowScan={assignment.allowScan ?? true}
      existingSubmission={
        submission?.versions.find((v) => v.id === submission.activeVersionId) ??
        submission?.versions[0] ??
        null
      }
    />
  );
}
