import { ArrowRight, BookOpen, ChevronRight, ClipboardList, GraduationCap } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { EmptyState, ErrorState, PageHeader, Panel } from "@/components/ui/page-state";
import { ScoreBadge } from "@/components/ui/score-badge";
import { cn, formatRelativeTime } from "@/shared/utils";
import { JoinClassInline } from "./join-class-inline";

export interface StudentDashboardData {
  enrollments: Array<{ id: string; class: { id: string; name: string } }>;
  tasks: Array<{
    id: string;
    title: string;
    dueDate: string | Date;
    classId: string;
    class: { name: string };
    submissions: Array<{ id: string }>;
  }>;
  grades: Array<{
    id: string;
    finalScore: number;
    status: string;
    createdAt: string | Date;
    submission: {
      releasedGradeId: string | null;
      assignment: { id: string; classId: string; title: string; maxScore: number };
    };
  }>;
}

type Task = StudentDashboardData["tasks"][number];
type TaskState = "graded" | "submitted" | "late" | "open";

const TIME_ZONE = "Asia/Jakarta";
const DAY_MS = 24 * 60 * 60 * 1000;

const STATE_LABEL: Record<TaskState, string> = {
  open: "Belum dikumpulkan",
  late: "Lewat tenggat",
  submitted: "Terkumpul",
  graded: "Dinilai",
};
const STATE_VARIANT = {
  open: "warning",
  late: "danger",
  submitted: "success",
  graded: "decision",
} as const;

const formatDue = (date: Date) =>
  new Intl.DateTimeFormat("id-ID", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: TIME_ZONE,
  }).format(date);

/** "2 hari lagi", "besok", "3 jam lagi", "lewat 1 hari": the part people actually plan by. */
function dueIn(due: Date, now: Date) {
  const diff = due.getTime() - now.getTime();
  const hours = Math.round(Math.abs(diff) / (60 * 60 * 1000));
  const days = Math.round(Math.abs(diff) / DAY_MS);
  if (diff < 0) return days >= 1 ? `lewat ${days} hari` : `lewat ${Math.max(hours, 1)} jam`;
  if (hours < 24) return `${Math.max(hours, 1)} jam lagi`;
  return days === 1 ? "besok" : `${days} hari lagi`;
}

const taskPath = (task: Task) => `/classes/${task.classId}/assignments/${task.id}`;

function taskState(task: Task, gradedAssignments: Set<string>, now: Date): TaskState {
  if (gradedAssignments.has(task.id)) return "graded";
  if (task.submissions.length > 0) return "submitted";
  return new Date(task.dueDate) < now ? "late" : "open";
}

function TaskAction({ task, state }: { task: Task; state: TaskState }) {
  const href = state === "graded" ? `${taskPath(task)}/result` : taskPath(task);
  const label = state === "open" ? "Kumpulkan" : state === "graded" ? "Lihat nilai" : "Buka";
  return (
    <Link
      href={href}
      aria-label={`${label}: ${task.title}`}
      className={cn(
        "inline-flex min-h-9 items-center gap-1 rounded-md px-3 text-small font-semibold whitespace-nowrap after:absolute after:inset-0 pointer-coarse:min-h-11",
        state === "open"
          ? "bg-primary text-primary-foreground hover:bg-primary/90"
          : "text-primary hover:underline",
      )}
    >
      {label}
      {state !== "open" && <ChevronRight size={15} aria-hidden="true" />}
    </Link>
  );
}

function TaskList({
  tasks,
  grades,
  now,
}: {
  tasks: Task[];
  grades: StudentDashboardData["grades"];
  now: Date;
}) {
  const graded = new Set(grades.map((g) => g.submission.assignment.id));
  return (
    <ul className="divide-y divide-border">
      {tasks.map((task) => {
        const state = taskState(task, graded, now);
        const due = new Date(task.dueDate);
        return (
          <li
            key={task.id}
            className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 hover:bg-muted md:grid-cols-[minmax(0,1fr)_150px_150px_auto]"
          >
            <div className="min-w-0">
              <p className="truncate text-body font-semibold text-foreground">{task.title}</p>
              <p className="truncate text-caption text-muted-foreground">{task.class.name}</p>
            </div>
            <p className="order-3 col-span-2 text-small text-muted-foreground md:order-none md:col-span-1">
              <span
                className={cn(
                  "font-semibold",
                  state === "late" ? "text-danger-fg" : state === "open" ? "text-foreground" : "",
                )}
              >
                {dueIn(due, now)}
              </span>
              <span className="block text-caption">{formatDue(due)}</span>
            </p>
            <div className="order-4 md:order-none">
              <Badge variant={STATE_VARIANT[state]} className="h-6 px-2.5">
                {STATE_LABEL[state]}
              </Badge>
            </div>
            <div className="order-2 justify-self-end md:order-none">
              <TaskAction task={task} state={state} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function StudentDashboard({
  name,
  greeting,
  data,
  unavailable = false,
}: {
  name: string;
  greeting: string;
  data: StudentDashboardData;
  unavailable?: boolean;
}) {
  const { enrollments, tasks, grades } = data;
  const now = new Date();
  const graded = new Set(grades.map((g) => g.submission.assignment.id));
  const waiting = tasks.filter((t) => taskState(t, graded, now) === "open");

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={`${greeting}, ${name}`}
        description={
          unavailable
            ? undefined
            : waiting.length > 0
              ? `${waiting.length} tugas belum dikumpulkan. Yang paling dekat tenggatnya ada di urutan teratas.`
              : enrollments.length > 0
                ? "Semua tugas yang terbuka sudah Anda kumpulkan."
                : "Gabung ke kelas dengan kode dari dosen Anda untuk mulai."
        }
      />

      {unavailable ? (
        <ErrorState
          title="Beranda belum dapat dimuat"
          action={
            <a
              href="/dashboard"
              className="inline-flex min-h-10 items-center rounded-md border border-[var(--border-strong)] bg-card px-4 text-body font-semibold text-foreground hover:bg-muted"
            >
              Muat ulang
            </a>
          }
        >
          Tugas dan nilai tidak dapat diambil dari server. Data Anda tidak hilang; coba muat ulang
          halaman.
        </ErrorState>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
          <Panel
            title="Tugas"
            titleId="tasks-heading"
            action={
              <Link
                href="/assignments"
                className="inline-flex min-h-9 items-center gap-1 rounded-md px-1 text-small font-semibold text-primary hover:underline"
              >
                Semua tugas
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
            }
          >
            {tasks.length > 0 ? (
              <TaskList tasks={tasks} grades={grades} now={now} />
            ) : (
              <EmptyState icon={ClipboardList} title="Belum ada tugas">
                {enrollments.length > 0
                  ? "Tugas baru dari dosen akan muncul di sini, diurutkan dari tenggat terdekat."
                  : "Setelah Anda bergabung ke kelas, tugasnya muncul di sini."}
              </EmptyState>
            )}
          </Panel>

          <div className="grid min-w-0 gap-5">
            <Panel
              title="Nilai terbaru"
              titleId="grades-heading"
              action={
                <Link
                  href="/grades"
                  className="inline-flex min-h-9 items-center gap-1 rounded-md px-1 text-small font-semibold text-primary hover:underline"
                >
                  Semua
                  <ArrowRight size={15} aria-hidden="true" />
                </Link>
              }
            >
              {grades.length > 0 ? (
                <ul className="divide-y divide-border">
                  {grades.slice(0, 4).map((grade) => {
                    const assignment = grade.submission.assignment;
                    return (
                      <li key={grade.id}>
                        <Link
                          href={`/classes/${assignment.classId}/assignments/${assignment.id}/result`}
                          className="flex items-center gap-3 px-4 py-3 hover:bg-muted"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-body font-semibold text-foreground">
                              {assignment.title}
                            </span>
                            <span className="block text-caption text-muted-foreground">
                              Dirilis {formatRelativeTime(grade.createdAt).toLowerCase()}
                            </span>
                          </span>
                          <ScoreBadge
                            kind="decision"
                            value={grade.finalScore}
                            max={assignment.maxScore}
                          />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <EmptyState icon={GraduationCap} title="Belum ada nilai">
                  Nilai dan umpan balik tampil di sini setelah dosen merilisnya.
                </EmptyState>
              )}
            </Panel>

            <Panel title="Kelas saya" titleId="classes-heading">
              {enrollments.length > 0 && (
                <ul className="divide-y divide-border border-b border-border">
                  {enrollments.map((item) => (
                    <li key={item.id}>
                      <Link
                        href={`/classes/${item.class.id}`}
                        className="flex min-h-11 items-center gap-3 px-4 py-2.5 text-body text-foreground hover:bg-muted"
                      >
                        <BookOpen
                          size={16}
                          className="shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1 truncate">{item.class.name}</span>
                        <ChevronRight
                          size={15}
                          className="shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              <div className="px-4 py-3.5">
                <JoinClassInline />
              </div>
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
