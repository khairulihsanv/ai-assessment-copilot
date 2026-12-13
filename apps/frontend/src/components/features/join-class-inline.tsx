"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { getErrorMessage } from "@/shared/utils/api-error";

/** Compact "join with a class code" form for the student home page. */
export function JoinClassInline() {
  const router = useRouter();
  const [key, setKey] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!key.trim()) return;
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/classes/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enrollmentKey: key.trim().toUpperCase() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(getErrorMessage(data, "Gagal bergabung ke kelas"));
      router.push(`/classes/${data.classId}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Terjadi kesalahan");
      setLoading(false);
    }
  };

  return (
    <div>
      <form onSubmit={submit} className="flex flex-col gap-1.5">
        <label htmlFor="join-class-code" className="text-small font-semibold text-foreground">
          Gabung kelas baru
        </label>
        <div className="flex gap-2">
          <input
            id="join-class-code"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            placeholder="Kode dari dosen"
            autoComplete="off"
            aria-describedby={error ? "join-class-error" : undefined}
            aria-invalid={error ? true : undefined}
            className="min-h-10 min-w-0 flex-1 rounded-md border border-input bg-card px-3 text-body uppercase placeholder:normal-case placeholder:text-muted-foreground pointer-coarse:min-h-11"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-md bg-primary px-4 text-body font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60 pointer-coarse:min-h-11"
          >
            {loading && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
            Gabung
          </button>
        </div>
      </form>
      {error && (
        <p
          id="join-class-error"
          role="alert"
          className="mt-2 text-small font-medium text-danger-fg"
        >
          {error}
        </p>
      )}
    </div>
  );
}
