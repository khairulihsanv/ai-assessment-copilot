import { ChevronLeft, Plus } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ClassMark } from "@/components/features/class-mark";
import { type ClassTask, ClassTaskTable } from "@/components/features/class-task-table";
import { DeadlineTimeline } from "@/components/features/deadline-timeline";
import { RegenerateKeyButton } from "@/components/features/regenerate-key-button";
import { buttonVariants } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fetchFromBackend } from "@/server/api/backend-client";
import { auth } from "@/server/auth/auth";
import { cn, formatDate, getInitials } from "@/shared/utils";

interface ClassDetailPageProps {
  params: Promise<{ classId: string }>;
}

interface ClassDetail {
  id: string;
  name: string;
  description: string | null;
  subject: string | null;
  isArchived: boolean;
  enrollmentKey: string;
  dosenId: string;
  dosen: { name: string };
  assignments: ClassTask[];
  rubrics: Rubric[];
  enrollments: Enrollment[];
}

interface Rubric {
  id: string;
  title: string;
  createdAt: string;
  _count: { assignments: number };
  criteria: {
    id: string;
    label: string;
    description?: string | null;
    weight: number;
    maxScore: number;
  }[];
}

interface Enrollment {
  id: string;
  userId: string;
  joinedAt: string;
  user: { name: string | null; email: string };
}

function AccessDenied() {
  return (
    <div className="mx-auto max-w-md space-y-3 py-20 text-center">
      <h1 className="text-section text-foreground">Anda belum terdaftar di kelas ini</h1>
      <p className="text-body text-muted-foreground">
        Minta kode gabung ke dosen pengampu, lalu masukkan di halaman Kelas.
      </p>
      <Link href="/classes" className={buttonVariants()}>
        Kembali ke Kelas
      </Link>
    </div>
  );
}

const tabTrigger = "flex-none px-1 pb-2.5 text-body data-active:text-foreground";

export default async function ClassDetailPage({ params }: ClassDetailPageProps) {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const { classId } = await params;
  const res = await fetchFromBackend<ClassDetail>(`/classes/${classId}`, {
    userId: session.user.id,
    role: session.user.role,
  });

  if (res.status === 404) notFound();
  if (res.status === 403) return <AccessDenied />;
  if (!res.ok) notFound();

  const cls = await res.json();
  const isDosen = session.user.id === cls.dosenId;
  const enrollments: Enrollment[] = cls.enrollments;
  const assignments: ClassTask[] = cls.assignments;
  const rubrics: Rubric[] = cls.rubrics;
  if (!isDosen && !enrollments.some((e) => e.userId === session.user.id)) {
    return <AccessDenied />;
  }

  const now = new Date();
  const studentCount = enrollments.length;

  return (
    <div className="space-y-6 pb-12">
      <Link
        href="/classes"
        className="inline-flex items-center gap-1 text-small text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft size={16} aria-hidden="true" />
        Semua kelas
      </Link>

      <header className="flex flex-wrap items-center gap-x-5 gap-y-4">
        <ClassMark classId={cls.id} name={cls.name} size="lg" />
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-page text-foreground">{cls.name}</h1>
          <p className="mt-0.5 text-body text-muted-foreground">
            {cls.subject || "Mata kuliah"}, {studentCount} mahasiswa terdaftar.
            {!isDosen && ` Dosen pengampu ${cls.dosen.name}.`}
            {cls.isArchived && " Kelas ini sudah diarsipkan."}
          </p>
        </div>
        {isDosen && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <div>
              <span className="block text-small text-muted-foreground">Kode gabung</span>
              <RegenerateKeyButton classId={cls.id} initialKey={cls.enrollmentKey} />
            </div>
            <Link href={`/classes/${cls.id}/assignments/new`} className={buttonVariants()}>
              <Plus size={18} aria-hidden="true" />
              Buat tugas
            </Link>
          </div>
        )}
      </header>

      {cls.description && (
        <p className="max-w-prose text-body text-muted-foreground">{cls.description}</p>
      )}

      {isDosen && <DeadlineTimeline classId={cls.id} tasks={assignments} now={now} />}

      <Tabs defaultValue="assignments" className="gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border">
          <TabsList variant="line" className="h-auto gap-6 p-0">
            <TabsTrigger value="assignments" className={tabTrigger}>
              Tugas <span className="tabular-nums text-muted-foreground">{assignments.length}</span>
            </TabsTrigger>
            <TabsTrigger value="rubrics" className={tabTrigger}>
              Rubrik <span className="tabular-nums text-muted-foreground">{rubrics.length}</span>
            </TabsTrigger>
            <TabsTrigger value="members" className={tabTrigger}>
              Mahasiswa <span className="tabular-nums text-muted-foreground">{studentCount}</span>
            </TabsTrigger>
          </TabsList>
          {isDosen && (
            <Link
              href={`/classes/${cls.id}/rubrics`}
              className={cn(
                buttonVariants({ variant: "ghost", size: "sm" }),
                "mb-1.5 text-primary",
              )}
            >
              Kelola rubrik
            </Link>
          )}
        </div>

        <TabsContent value="assignments">
          {assignments.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border px-5 py-8">
              <h2 className="text-body font-semibold">Belum ada tugas</h2>
              <p className="mt-1 max-w-prose text-small text-muted-foreground">
                {isDosen
                  ? "Buat tugas pertama dan pilih rubrik yang dipakai untuk menilainya."
                  : "Dosen pengampu belum memberikan tugas di kelas ini."}
              </p>
              {isDosen && (
                <Link
                  href={`/classes/${cls.id}/assignments/new`}
                  className={cn(buttonVariants(), "mt-4")}
                >
                  Buat tugas pertama
                </Link>
              )}
            </div>
          ) : (
            <ClassTaskTable
              classId={cls.id}
              tasks={assignments}
              isDosen={isDosen}
              userId={session.user.id}
              studentCount={studentCount}
              now={now}
            />
          )}
        </TabsContent>

        <TabsContent value="rubrics">
          {rubrics.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border px-5 py-8">
              <h2 className="text-body font-semibold">Belum ada rubrik</h2>
              <p className="mt-1 max-w-prose text-small text-muted-foreground">
                Rubrik berisi kriteria berbobot yang dipakai AI untuk menyusun draf nilai dan dosen
                untuk memutuskan nilai akhir.
              </p>
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {rubrics.map((rubric) => (
                <li key={rubric.id} className="rounded-xl border border-border bg-card p-5">
                  <h2 className="font-heading text-lead font-semibold">{rubric.title}</h2>
                  <p className="mt-0.5 text-small text-muted-foreground">
                    {rubric.criteria.length} kriteria, dipakai di {rubric._count.assignments} tugas.
                    Dibuat {formatDate(rubric.createdAt)}.
                  </p>
                  <ul className="mt-3 divide-y divide-border border-t border-border">
                    {rubric.criteria.map((crit) => (
                      <li key={crit.id} className="flex items-start justify-between gap-4 py-2.5">
                        <div className="min-w-0">
                          <span className="text-body font-medium">{crit.label}</span>
                          {crit.description && (
                            <p className="line-clamp-1 text-small text-muted-foreground">
                              {crit.description}
                            </p>
                          )}
                        </div>
                        <span className="shrink-0 text-small tabular-nums text-muted-foreground">
                          bobot {crit.weight}%, maks. {crit.maxScore}
                        </span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>

        <TabsContent value="members">
          {studentCount === 0 ? (
            <div className="rounded-xl border border-dashed border-border px-5 py-8">
              <h2 className="text-body font-semibold">Belum ada mahasiswa</h2>
              {isDosen && (
                <p className="mt-1 max-w-prose text-small text-muted-foreground">
                  Bagikan kode gabung{" "}
                  <span className="font-mono text-foreground">{cls.enrollmentKey}</span> agar
                  mahasiswa bisa masuk.
                </p>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
              {enrollments.map((enr) => (
                <li key={enr.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
                  <span
                    className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-small font-semibold text-muted-foreground"
                    aria-hidden="true"
                  >
                    {getInitials(enr.user.name || enr.user.email)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-body font-medium">
                      {enr.user.name || enr.user.email}
                    </p>
                    <p className="truncate text-small text-muted-foreground">{enr.user.email}</p>
                  </div>
                  <span className="text-small text-muted-foreground">
                    Bergabung {formatDate(enr.joinedAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
