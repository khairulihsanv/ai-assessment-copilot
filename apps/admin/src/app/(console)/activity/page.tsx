import { Suspense } from "react";
import { ActivityView } from "@/components/activity-view";

export const metadata = { title: "Log Book User" };

export default function ActivityPage() {
  return (
    <Suspense fallback={<p className="py-10 text-center text-sm text-slate-500">Memuat...</p>}>
      <ActivityView />
    </Suspense>
  );
}
