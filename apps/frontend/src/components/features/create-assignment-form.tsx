"use client";

import { AlertCircle, ChevronLeft, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { dateTimeLocalToISO, toDateTimeLocalValue } from "@/shared/utils";
import { getErrorMessage } from "@/shared/utils/api-error";
import { DOCUMENT_FORMATS, FORMAT_LABEL } from "@/shared/utils/submission-format";

interface RubricItem {
  id: string;
  title: string;
  criteria: Array<{
    id: string;
    label: string;
    weight: number;
    maxScore: number;
  }>;
}

interface CreateAssignmentFormProps {
  classId: string;
  className: string;
  rubrics: RubricItem[];
}

export function CreateAssignmentForm({
  classId,
  className,
  rubrics: initialRubrics,
}: CreateAssignmentFormProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rubrics, setRubrics] = useState<RubricItem[]>(initialRubrics);

  const refreshRubrics = useCallback(async () => {
    try {
      const res = await fetch(`/api/classes/${classId}/rubrics`, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data)) setRubrics(data);
    } catch {
      /* Biarkan daftar rubrik yang ada jika jaringan sementara bermasalah. */
    }
  }, [classId]);

  useEffect(() => {
    const onFocus = () => {
      void refreshRubrics();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshRubrics]);

  // Set default due date to 7 days in future at 23:59
  const defaultDueDate = new Date();
  defaultDueDate.setDate(defaultDueDate.getDate() + 7);
  defaultDueDate.setHours(23, 59, 0, 0);
  const formattedDefaultDue = toDateTimeLocalValue(defaultDueDate);

  const [formData, setFormData] = useState({
    title: "",
    instructions: "",
    submissionType: "ANY",
    dueDate: formattedDefaultDue,
    maxScore: 100,
    allowLateSubmission: false,
    rubricId: "",
    status: "PUBLISHED",
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!formData.title.trim()) {
      setError("Judul tugas wajib diisi");
      return;
    }

    if (!formData.instructions.trim() || formData.instructions.trim().length < 10) {
      setError("Instruksi tugas minimal 10 karakter");
      return;
    }

    if (new Date(formData.dueDate) <= new Date()) {
      setError("Tenggat waktu harus berada di masa mendatang");
      return;
    }

    setLoading(true);

    try {
      const res = await fetch(`/api/classes/${classId}/assignments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...formData,
          dueDate: dateTimeLocalToISO(formData.dueDate),
          maxScore: Number(formData.maxScore),
          rubricId: formData.rubricId || undefined,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(getErrorMessage(data, "Gagal membuat tugas"));
      }

      router.push(`/classes/${classId}/assignments/${data.id}`);
      router.refresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Terjadi kesalahan server");
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6 pb-12">
      <Link
        href={`/classes/${classId}`}
        className="inline-flex items-center gap-1 text-small text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft size={16} aria-hidden="true" />
        {className}
      </Link>

      <header>
        <h1 className="text-page text-foreground">Buat tugas</h1>
        <p className="mt-0.5 text-body text-muted-foreground">
          Tugas langsung terlihat oleh mahasiswa {className} setelah diterbitkan.
        </p>
      </header>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-danger-border bg-danger-bg p-3.5 text-small font-medium text-danger-fg"
        >
          <AlertCircle size={16} className="shrink-0" aria-hidden="true" />
          {error}
        </div>
      )}

      <div className="space-y-6 rounded-xl border border-border bg-card p-5 sm:p-7">
        <div className="space-y-1.5">
          <Label htmlFor="title">Judul</Label>
          <Input
            id="title"
            placeholder="Contoh: Esai 1, normalisasi basis data"
            value={formData.title}
            onChange={(e) => setFormData({ ...formData, title: e.target.value })}
            required
            disabled={loading}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="instructions">Instruksi</Label>
          <Textarea
            id="instructions"
            aria-describedby="instructions-hint"
            placeholder="Pertanyaan atau studi kasus, format jawaban yang diharapkan, dan referensi yang boleh dipakai."
            rows={7}
            value={formData.instructions}
            onChange={(e) => setFormData({ ...formData, instructions: e.target.value })}
            required
            disabled={loading}
          />
          <p id="instructions-hint" className="text-small text-muted-foreground">
            AI membaca instruksi ini saat menyusun draf nilai.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="submissionType">Format jawaban</Label>
            <Select
              value={formData.submissionType}
              onValueChange={(val) => setFormData({ ...formData, submissionType: val ?? "ANY" })}
            >
              <SelectTrigger id="submissionType" className="w-full">
                <SelectValue placeholder="Pilih format" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ANY">Teks atau file</SelectItem>
                {DOCUMENT_FORMATS.map((kind) => (
                  <SelectItem key={kind} value={kind}>
                    {FORMAT_LABEL[kind]} (.{kind.toLowerCase()})
                  </SelectItem>
                ))}
                <SelectItem value="TEXT">Teks langsung</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="dueDate">Tenggat</Label>
            <Input
              id="dueDate"
              type="datetime-local"
              value={formData.dueDate}
              onChange={(e) => setFormData({ ...formData, dueDate: e.target.value })}
              required
              disabled={loading}
              className="tabular-nums"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="maxScore">Skor maksimal</Label>
            <Input
              id="maxScore"
              type="number"
              min="1"
              max="1000"
              value={formData.maxScore}
              onChange={(e) =>
                setFormData({ ...formData, maxScore: Number(e.target.value) || 100 })
              }
              required
              disabled={loading}
              className="tabular-nums"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <Label htmlFor="rubricSelect">Rubrik</Label>
              <Link
                href={`/classes/${classId}/rubrics`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-small font-medium text-primary hover:underline"
              >
                Kelola rubrik (tab baru)
              </Link>
            </div>
            <Select
              value={formData.rubricId || "none"}
              onValueChange={(val) =>
                setFormData({ ...formData, rubricId: val === "none" ? "" : (val ?? "") })
              }
            >
              <SelectTrigger id="rubricSelect" aria-describedby="rubric-hint" className="w-full">
                <SelectValue placeholder="Pilih rubrik" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Tanpa rubrik</SelectItem>
                {rubrics.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.title} ({r.criteria.length} kriteria)
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p id="rubric-hint" className="text-small text-muted-foreground">
              Opsional. Tanpa rubrik, AI menyusun draf rubrik dari instruksi tugas saat menilai.
              Link Kelola rubrik terbuka di tab baru agar isian tugas tidak hilang, dan daftar
              rubrik otomatis diperbarui saat Anda kembali.
            </p>
          </div>
        </div>

        <div className="flex items-start gap-3 border-t border-border pt-5">
          <input
            type="checkbox"
            id="allowLate"
            checked={formData.allowLateSubmission}
            onChange={(e) => setFormData({ ...formData, allowLateSubmission: e.target.checked })}
            className="mt-0.5 size-4 cursor-pointer rounded accent-primary"
          />
          <Label htmlFor="allowLate" className="cursor-pointer font-normal text-muted-foreground">
            Terima jawaban setelah tenggat. Jawaban itu ditandai terlambat.
          </Label>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3">
        <Button type="button" variant="outline" onClick={() => router.back()} disabled={loading}>
          Batal
        </Button>
        <Button type="submit" disabled={loading}>
          {loading && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
          Terbitkan tugas
        </Button>
      </div>
    </form>
  );
}
