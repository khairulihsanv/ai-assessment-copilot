"use client";

import { BookOpen, GraduationCap } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

const roles = [
  { label: "Dosen", icon: BookOpen },
  { label: "Mahasiswa", icon: GraduationCap },
] as const;

const rubric = [
  { name: "Ketepatan konsep", score: 54, weight: 60 },
  { name: "Contoh penerapan", score: 30, weight: 40 },
];

export function RolePreviews() {
  return (
    <div className="space-y-3 short:space-y-2">
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        Jelajahi Dexa
        <span className="h-px flex-1 bg-border" />
      </div>
      <div className="grid grid-cols-2 gap-2">
        {roles.map(({ label, icon: Icon }) => (
          <Dialog key={label}>
            <DialogTrigger
              type="button"
              className="flex min-h-11 flex-wrap items-center justify-center gap-1.5 rounded-xl border border-border px-1 py-2 text-sm font-medium hover:bg-muted"
            >
              <Icon size={16} aria-hidden="true" className="hidden text-primary sm:block" />
              Preview {label}
            </DialogTrigger>
            <DialogContent className="max-h-[90dvh] overflow-y-auto p-5 sm:max-w-lg">
              <div className="pr-8">
                <DialogTitle>Preview {label}</DialogTitle>
                <DialogDescription>Data contoh · Hanya untuk dilihat</DialogDescription>
              </div>
              <div className="rounded-xl bg-muted p-4">
                <p className="text-xs font-medium text-muted-foreground">Basis Data · Kelas A</p>
                <h3 className="mt-1 text-lg font-semibold">Tugas 2 · Normalisasi tabel</h3>
                {label === "Dosen" ? (
                  <p>24 dari 28 mahasiswa mengumpulkan · 6 perlu ditinjau</p>
                ) : (
                  <p>Jawaban.pdf · Dikumpulkan tepat waktu</p>
                )}
              </div>
              {label === "Dosen" ? <DraftExample /> : <ReleasedGrade />}
            </DialogContent>
          </Dialog>
        ))}
      </div>
    </div>
  );
}

function DraftExample() {
  return (
    <>
      <h3 className="font-semibold">Draf AI per kriteria rubrik</h3>
      {rubric.map(({ name, score, weight }) => (
        <div key={name}>
          <div className="mb-2 flex justify-between gap-2">
            <span>{name}</span>
            <span className="font-semibold tabular-nums">
              {score} / {weight}
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${(100 * score) / weight}%` }}
            />
          </div>
        </div>
      ))}
      <blockquote className="border-l-2 border-primary pl-3">
        <p className="mb-1 text-xs text-muted-foreground">Bukti untuk contoh penerapan</p>
        “Saya memisahkan data pelanggan dari tabel pesanan agar alamat cukup disimpan sekali.”
      </blockquote>
      <p className="text-muted-foreground">
        Dosen memeriksa bukti dan menentukan nilai akhir sebelum merilisnya.
      </p>
    </>
  );
}

function ReleasedGrade() {
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">Nilai dirilis oleh dosen</h3>
        <strong className="text-xl text-primary">88 / 100</strong>
      </div>
      <div className="rounded-xl border border-border p-4">
        <h3 className="mb-1 font-semibold">Umpan balik dosen</h3>
        <p>
          Pemisahan tabel pelanggan dan pesanan sudah tepat. Lengkapi diagram dengan kunci asing
          agar hubungan kedua tabel lebih jelas.
        </p>
      </div>
    </>
  );
}
