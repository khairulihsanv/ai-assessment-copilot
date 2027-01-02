import { redirect } from "next/navigation";
import { AdminShell } from "@/components/admin-shell";
import { ADMIN_FRONTEND_URL, adminAuth } from "@/server/auth";

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const session = await adminAuth();
  if (!session) {
    redirect("/login");
  }

  return (
    <AdminShell
      user={{ name: session.user.name, email: session.user.email }}
      frontendUrl={ADMIN_FRONTEND_URL}
    >
      {children}
    </AdminShell>
  );
}
