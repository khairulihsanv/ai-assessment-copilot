import { ChevronLeft, Plus } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ClassMark } from "@/components/features/class-mark";
import { type ClassTask, ClassTaskTable } from "@/components/features/class-task-table";
import { buttonVariants } from "@/components/ui/button";
import { fetchFromBackend } from "@/server/api/backend-client";
import { auth } from "@/server/auth/auth";
import { cn } from "@/shared/utils";

interface ClassAssignmentsPageProps {
  params: Promise<{ classId: string }>;
}

interface ClassAssignments {
  id: string;
  name: string;
  dosenId: string;
  assignments: ClassTask[];
  _count: { enrollments: number };
}

export const metadata = {
  title: "Tugas kelas — Dexa Assessment",
};

export default async function ClassAssignmentsPage({ params }: ClassAssignmentsPageProps) {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const { classId } = await params;
  const res = await fetchFromBackend<ClassAssignments>(`/classes/${classId}`, {
    userId: session.user.id,
    role: session.user.role,
  });
  if (!res.ok) notFound();

  const cls = await res.json();
  const isDosen = session.user.role === "DOSEN" && cls.dosenId === session.user.id;
  const assignments: ClassTask[] = cls.assignments;

  return (
    <div className="space-y-6 pb-12">
      <Link
        href={`/classes/${classId}`}
        className="inline-flex items-center gap-1 text-small text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft size={16} aria-hidden="true" />
        {cls.name}
      </Link>

      <header className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <ClassMark classId={cls.id} name={cls.name} size="md" />
        <div className="min-w-0 flex-1 basis-56">
          <h1 className="text-page text-foreground">Tugas {cls.name}</h1>
          <p className="mt-0.5 text-body text-muted-foreground">
            {assignments.length} tugas untuk {cls._count.enrollments} mahasiswa.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/classes/${classId}/rubrics`}
            className={buttonVariants({ variant: "outline" })}
          >
            Rubrik kelas
          </Link>
          {isDosen && (
            <Link href={`/classes/${classId}/assignments/new`} className={buttonVariants()}>
              <Plus size={18} aria-hidden="true" />
              Buat tugas
            </Link>
          )}
        </div>
      </header>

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
              href={`/classes/${classId}/assignments/new`}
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
          studentCount={cls._count.enrollments}
        />
      )}
    </div>
  );
}
