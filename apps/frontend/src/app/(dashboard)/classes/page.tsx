import { FolderKanban } from "lucide-react";
import { redirect } from "next/navigation";
import { ClassList, type ClassListItem } from "@/components/features/class-list";
import { CreateClassModal } from "@/components/features/create-class-modal";
import { JoinClassModal } from "@/components/features/join-class-modal";
import { EmptyState, PageHeader } from "@/components/ui/page-state";
import { fetchFromBackend } from "@/server/api/backend-client";
import { auth } from "@/server/auth/auth";

export const metadata = {
  title: "Daftar Kelas — Dexa Assessment",
};

function summary(classes: ClassListItem[], isDosen: boolean) {
  if (classes.length === 0) return undefined;
  if (!isDosen) return `Anda terdaftar di ${classes.length} kelas.`;
  const students = classes.reduce((sum, c) => sum + c._count.enrollments, 0);
  return `${classes.length} kelas, ${students} mahasiswa terdaftar. Bagikan kode gabung agar mahasiswa bisa masuk.`;
}

export default async function ClassesPage() {
  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }

  const isDosen = session.user.role === "DOSEN";
  const { data } = await fetchFromBackend<ClassListItem[]>("/classes");
  const classes = data || [];
  const primaryAction = isDosen ? <CreateClassModal /> : <JoinClassModal />;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Kelas" description={summary(classes, isDosen)} actions={primaryAction} />

      {classes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card">
          <EmptyState
            icon={FolderKanban}
            title={isDosen ? "Belum ada kelas" : "Belum mengikuti kelas"}
            action={primaryAction}
          >
            {isDosen
              ? "Buat kelas pertama, lalu bagikan kode gabungnya ke mahasiswa."
              : "Masukkan kode kelas dari dosen untuk mulai mengikuti kelas dan mengerjakan tugas."}
          </EmptyState>
        </div>
      ) : (
        <ClassList classes={classes} isDosen={isDosen} />
      )}
    </div>
  );
}
