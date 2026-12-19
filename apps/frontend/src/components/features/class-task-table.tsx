import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { cn, formatDateTime, formatRelativeTime, formatScore } from "@/shared/utils";

export interface ClassTask {
  id: string;
  title: string;
  submissionType: "TEXT" | "PDF" | "DOCX" | "ANY";
  dueDate: string | Date;
  maxScore: number;
  submissions: {
    userId: string;
    activeVersionId: string | null;
    releasedGradeId: string | null;
    grades?: { finalScore: number }[];
  }[];
}

const FORMAT_LABEL: Record<ClassTask["submissionType"], string> = {
  ANY: "Teks atau file",
  TEXT: "Teks",
  PDF: "PDF",
  DOCX: "Word",
};

const actionLink =
  "inline-flex min-h-9 items-center rounded-md border border-border bg-card px-3 text-small font-semibold whitespace-nowrap text-foreground hover:bg-muted pointer-coarse:min-h-11";

/** The student's own state for one task, in the workspace's status vocabulary. */
function StudentStatus({ task, userId, late }: { task: ClassTask; userId: string; late: boolean }) {
  const mine = task.submissions.find((s) => s.userId === userId);
  if (!mine?.activeVersionId) {
    return late ? (
      <Badge variant="danger">Terlewat</Badge>
    ) : (
      <Badge variant="warning">Belum dikumpulkan</Badge>
    );
  }
  const released = mine.releasedGradeId ? mine.grades?.[0] : undefined;
  if (released) {
    return (
      <Badge variant="decision">
        Nilai {formatScore(released.finalScore)} / {task.maxScore}
      </Badge>
    );
  }
  return <Badge variant="neutral">Menunggu keputusan dosen</Badge>;
}

/**
 * A class's tasks as a table: title and format, deadline with how far away it is, and either
 * how many students have submitted (lecturer) or the student's own status. Rows stack below
 * 768 px.
 */
export function ClassTaskTable({
  classId,
  tasks,
  isDosen,
  userId,
  studentCount,
  now = new Date(),
}: {
  classId: string;
  tasks: ClassTask[];
  isDosen: boolean;
  userId: string;
  studentCount: number;
  now?: Date;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <table className="w-full border-collapse text-body max-md:block">
        <caption className="sr-only">Tugas di kelas ini</caption>
        <thead className="max-md:hidden">
          <tr className="border-b border-border text-left text-small text-muted-foreground">
            <th scope="col" className="w-[38%] px-4 py-3 font-medium">
              Tugas
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              Tenggat
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {isDosen ? "Sudah mengumpulkan" : "Status"}
            </th>
            <th scope="col" className="px-4 py-3">
              <span className="sr-only">Aksi</span>
            </th>
          </tr>
        </thead>
        <tbody className="max-md:block">
          {tasks.map((task) => {
            const href = `/classes/${classId}/assignments/${task.id}`;
            const late = new Date(task.dueDate).getTime() < now.getTime();
            const submitted = task.submissions.length;
            const share = studentCount > 0 ? Math.round((submitted / studentCount) * 100) : 0;
            return (
              <tr
                key={task.id}
                className="border-b border-border last:border-b-0 hover:bg-muted/50 max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-4 max-md:gap-y-2 max-md:px-4 max-md:py-3"
              >
                <td className="px-4 py-3 max-md:w-full max-md:p-0">
                  <Link
                    href={href}
                    className="text-lead font-semibold text-foreground hover:underline"
                  >
                    {task.title}
                  </Link>
                  <span className="block text-small text-muted-foreground">
                    {FORMAT_LABEL[task.submissionType]}, maks. {task.maxScore} poin
                  </span>
                </td>
                <td className="px-4 py-3 tabular-nums max-md:p-0">
                  <span className="block">{formatDateTime(task.dueDate)}</span>
                  <span
                    className={cn(
                      "block text-small",
                      late ? "text-danger-fg" : "text-muted-foreground",
                    )}
                  >
                    {formatRelativeTime(task.dueDate)}
                  </span>
                </td>
                <td className="px-4 py-3 max-md:p-0">
                  {isDosen ? (
                    <>
                      <span className="block tabular-nums">
                        {submitted}{" "}
                        <span className="text-muted-foreground">dari {studentCount}</span>
                      </span>
                      <span
                        role="img"
                        aria-label={`${submitted} dari ${studentCount} mahasiswa mengumpulkan`}
                        className="mt-1.5 block h-1.5 w-36 overflow-hidden rounded-full bg-muted"
                      >
                        <span
                          className="block h-full bg-foreground"
                          style={{ width: `${share}%` }}
                        />
                      </span>
                    </>
                  ) : (
                    <StudentStatus task={task} userId={userId} late={late} />
                  )}
                </td>
                <td className="px-4 py-3 text-right max-md:ml-auto max-md:p-0">
                  <Link
                    href={href}
                    aria-label={`${isDosen ? "Tinjau jawaban" : "Buka tugas"} ${task.title}`}
                    className={actionLink}
                  >
                    {isDosen ? "Tinjau jawaban" : "Buka tugas"}
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
