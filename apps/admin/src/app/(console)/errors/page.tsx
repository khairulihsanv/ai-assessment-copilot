import { Suspense } from "react";
import { ErrorsView } from "@/components/errors-view";

export const metadata = { title: "Error Monitor" };

export default function ErrorsPage() {
  return (
    <Suspense fallback={<p className="py-10 text-center text-sm text-slate-500">Memuat...</p>}>
      <ErrorsView />
    </Suspense>
  );
}
