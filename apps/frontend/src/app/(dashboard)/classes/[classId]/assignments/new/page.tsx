import { notFound, redirect } from "next/navigation";
import { CreateAssignmentForm } from "@/components/features/create-assignment-form";
import { fetchFromBackend } from "@/server/api/backend-client";
import { auth } from "@/server/auth/auth";

interface NewAssignmentPageProps {
  params: Promise<{ classId: string }>;
}

interface AssignmentClass {
  id: string;
  name: string;
  dosenId: string;
  rubrics: React.ComponentProps<typeof CreateAssignmentForm>["rubrics"];
}

export const metadata = {
  title: "Buat tugas — Dexa Assessment",
};

export default async function NewAssignmentPage({ params }: NewAssignmentPageProps) {
  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }

  const { classId } = await params;

  const res = await fetchFromBackend<AssignmentClass>(`/classes/${classId}`, {
    userId: session.user.id,
    role: session.user.role,
  });

  if (res.status === 404 || res.status === 403) {
    notFound();
  }

  if (!res.ok) {
    notFound();
  }

  const cls = await res.json();

  if (cls.dosenId !== session.user.id) {
    redirect(`/classes/${classId}`);
  }

  return (
    <div className="mx-auto max-w-3xl">
      <CreateAssignmentForm classId={cls.id} className={cls.name} rubrics={cls.rubrics} />
    </div>
  );
}
