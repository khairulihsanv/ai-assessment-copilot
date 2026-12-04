import { redirect } from "next/navigation";
import { AdminAiSettings } from "@/components/features/admin-ai-settings";
import { auth } from "@/server/auth/auth";

export const metadata = { title: "Pengaturan AI — Dexa Assessment" };

export default async function AdminAiPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  // The backend refuses every non-admin too; this only keeps other roles off an empty page.
  if (session.user.role !== "ADMIN") redirect("/dashboard");

  return (
    <div className="max-w-5xl space-y-6 pb-12">
      <div className="border-b border-border pb-6">
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">Administrasi</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Pengaturan AI
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Pilih provider dan model untuk setiap kebutuhan AI. Perubahan berlaku beberapa detik
          setelah disimpan, tanpa memulai ulang server. Kunci API tidak dapat diubah dari sini: kunci
          dipasang di environment server.
        </p>
      </div>
      <AdminAiSettings />
    </div>
  );
}
