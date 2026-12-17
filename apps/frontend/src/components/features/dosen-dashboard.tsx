"use client";

import { BookOpen, Check, ChevronRight, Plus, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { EmptyState, ErrorState, Panel } from "@/components/ui/page-state";
import { classColor, cn, formatRelativeTime } from "@/shared/utils";
import { ClassMark } from "./class-mark";
import styles from "./dosen-dashboard.module.css";

interface SubmissionItem {
  id: string;
  createdAt: string | Date;
  user: { name: string };
  assignment: { id: string; title: string; classId: string; class: { name: string } };
}

export interface DosenDashboardData {
  classes: Array<{
    id: string;
    name: string;
    subject: string | null;
    createdAt: string | Date;
    pending?: number;
    _count: { enrollments: number; assignments: number };
  }>;
  pending: number;
  released: number;
  queue: Array<SubmissionItem & { hasDraft?: boolean }>;
  recent?: Array<SubmissionItem & { released?: boolean }>;
}

function reviewPath(item: SubmissionItem) {
  return `/classes/${item.assignment.classId}/assignments/${item.assignment.id}/submissions/${item.id}`;
}

function DraftState({ ready }: { ready?: boolean }) {
  return ready ? (
    <Badge variant="draft" className="h-6 px-2.5">
      <Sparkles aria-hidden="true" />
      Draf AI siap
    </Badge>
  ) : (
    <Badge variant="neutral" className="h-6 px-2.5">
      Belum ada draf
    </Badge>
  );
}

/** Real availability of the model, so "siap" is never a decoration. */
function AIStatusNote() {
  const [status, setStatus] = useState<{
    ready?: boolean;
    model?: string;
    message?: string;
  } | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/ai/status", { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled) setStatus(data);
      })
      .catch(() => {
        if (!cancelled) setStatus({ ready: false, message: "Status AI tidak dapat dibaca." });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="flex items-start gap-3 px-4 py-3.5" role="status">
      <span
        aria-hidden="true"
        className={cn(
          "mt-1.5 size-2 shrink-0 rounded-full",
          !status && "bg-[var(--border-strong)]",
          status?.ready && "bg-primary",
          status && !status.ready && "bg-warning-fg",
        )}
      />
      <p className="min-w-0 text-small text-muted-foreground">
        {!status && "Memeriksa layanan AI…"}
        {status?.ready && (
          <>
            <span className="font-semibold text-foreground">Layanan AI siap.</span>{" "}
            <span className="break-words">Model {status.model}.</span>
          </>
        )}
        {status && !status.ready && (
          <>
            <span className="font-semibold text-foreground">Layanan AI belum siap.</span>{" "}
            <span className="break-words">{status.message} Anda tetap bisa menilai manual.</span>
          </>
        )}
      </p>
    </div>
  );
}

/**
 * Where the waiting answers are: one bar split by class colour, with each class named below.
 * The counts live in the legend, so the bar is never the only place they can be read.
 */
function PendingByClass({ classes }: { classes: DosenDashboardData["classes"] }) {
  const waiting = classes.filter((c) => (c.pending ?? 0) > 0);
  const total = waiting.reduce((sum, c) => sum + (c.pending ?? 0), 0);
  if (total === 0) return null;
  return (
    <div className="max-w-3xl">
      <div className="flex h-3 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        {waiting.map((c) => (
          <span
            key={c.id}
            className="h-full border-r-2 border-background last:border-r-0"
            style={{ width: `${((c.pending ?? 0) / total) * 100}%`, background: classColor(c.id) }}
          />
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-small">
        {waiting.map((c) => (
          <li key={c.id}>
            <Link
              href={`/classes/${c.id}`}
              className="inline-flex items-center gap-2 hover:underline"
            >
              <ClassMark classId={c.id} name={c.name} size="sm" />
              <span className="text-foreground">{c.name}</span>
              <span className="font-semibold tabular-nums text-foreground">{c.pending}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Table on wide screens, a list of tappable rows on phones. One link per row. */
function ReviewQueue({ queue }: { queue: DosenDashboardData["queue"] }) {
  if (queue.length === 0) {
    return (
      <EmptyState icon={Check} title="Belum ada jawaban yang perlu dinilai">
        Pengumpulan baru dari mahasiswa akan muncul di sini.
      </EmptyState>
    );
  }
  return (
    <>
      <table className={styles.queueTable}>
        <caption className="sr-only">Jawaban terbaru yang menunggu keputusan Anda</caption>
        <thead>
          <tr>
            <th scope="col">Mahasiswa</th>
            <th scope="col">Tugas</th>
            <th scope="col">Masuk</th>
            <th scope="col">Draf</th>
            <th scope="col">
              <span className="sr-only">Aksi</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {queue.map((item) => (
            <tr key={item.id}>
              <td className="font-semibold text-foreground">{item.user.name || "Mahasiswa"}</td>
              <td>
                <span className="block truncate text-foreground">{item.assignment.title}</span>
                <span className="flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground">
                  <ClassMark
                    classId={item.assignment.classId}
                    name={item.assignment.class.name}
                    size="sm"
                  />
                  <span className="truncate">{item.assignment.class.name}</span>
                </span>
              </td>
              <td className="whitespace-nowrap text-muted-foreground">
                {formatRelativeTime(item.createdAt).toLowerCase()}
              </td>
              <td>
                <DraftState ready={item.hasDraft} />
              </td>
              <td className="text-right">
                <Link
                  href={reviewPath(item)}
                  className={styles.rowLink}
                  aria-label={`Tinjau jawaban ${item.user.name || "mahasiswa"} untuk ${item.assignment.title}`}
                >
                  Tinjau
                  <ChevronRight size={16} aria-hidden="true" />
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <ul className={styles.queueList}>
        {queue.map((item) => (
          <li key={item.id}>
            <Link href={reviewPath(item)} className={styles.queueCard}>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-semibold text-foreground">
                  <span className="sr-only">Tinjau jawaban </span>
                  {item.user.name || "Mahasiswa"}
                </span>
                <span className="block truncate text-small text-muted-foreground">
                  {item.assignment.title}, {item.assignment.class.name}
                </span>
                <span className="mt-2 flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
                  <DraftState ready={item.hasDraft} />
                  masuk {formatRelativeTime(item.createdAt).toLowerCase()}
                </span>
              </span>
              <ChevronRight
                size={18}
                className="shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

export function DosenDashboard({
  name,
  data,
  greeting,
  unavailable = false,
}: {
  name: string;
  data: DosenDashboardData;
  greeting: string;
  unavailable?: boolean;
}) {
  const taskDialog = useRef<HTMLDialogElement>(null);
  const { classes, pending, released, queue } = data;
  const headline =
    pending > 0 ? `${pending} jawaban menunggu keputusan Anda` : "Tidak ada jawaban yang menunggu";

  const createTask = unavailable ? null : classes.length > 1 ? (
    <button
      type="button"
      className={styles.primaryAction}
      onClick={() => taskDialog.current?.showModal()}
    >
      <Plus size={16} aria-hidden="true" />
      Buat tugas
    </button>
  ) : (
    <Link
      className={styles.primaryAction}
      href={classes[0] ? `/classes/${classes[0].id}/assignments/new` : "/classes"}
    >
      <Plus size={16} aria-hidden="true" />
      {classes[0] ? "Buat tugas" : "Buat kelas pertama"}
    </Link>
  );

  return (
    <div className={styles.dashboard} data-dosen-dashboard>
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 max-w-4xl">
          <h1 className="text-foreground">
            <span className="block text-body font-normal text-muted-foreground">
              {greeting}, {name}
            </span>
            {!unavailable && (
              <span className="mt-1 block font-display text-display font-bold tracking-tight text-balance lg:text-hero">
                {headline}
              </span>
            )}
          </h1>
          {!unavailable && (
            <p className="mt-2 text-body text-muted-foreground">
              {released} nilai sudah dirilis. Draf AI hanya usulan; mahasiswa melihat nilai setelah
              Anda merilisnya.
            </p>
          )}
        </div>
        {createTask}
      </header>

      {unavailable ? (
        <ErrorState
          title="Beranda belum dapat dimuat"
          action={
            <a className={styles.secondaryAction} href="/dashboard">
              Muat ulang
            </a>
          }
        >
          Data kelas dan pengumpulan tidak dapat diambil dari server. Coba muat ulang halaman.
        </ErrorState>
      ) : (
        <>
          <PendingByClass classes={classes} />

          <div className={styles.columns}>
            <Panel
              title="Perlu dinilai"
              titleId="queue-heading"
              action={
                <Link href="/grading" className={styles.textLink}>
                  Semua koreksi{pending > 0 ? ` (${pending})` : ""}
                </Link>
              }
            >
              <ReviewQueue queue={queue} />
            </Panel>

            <div className={styles.aside}>
              <Panel
                title="Kelas"
                titleId="classes-heading"
                action={
                  <Link href="/classes" className={styles.textLink}>
                    Kelola
                  </Link>
                }
              >
                {classes.length > 0 ? (
                  <ul className="divide-y divide-border">
                    {classes.slice(0, 6).map((item) => (
                      <li key={item.id}>
                        <Link href={`/classes/${item.id}`} className={styles.classRow}>
                          <ClassMark classId={item.id} name={item.name} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-body font-semibold text-foreground">
                              {item.name}
                            </span>
                            <span className="block text-caption text-muted-foreground">
                              {item._count.enrollments} mahasiswa, {item._count.assignments} tugas
                            </span>
                          </span>
                          {item.pending ? (
                            <Badge variant="warning" className="h-6 px-2.5 tabular-nums">
                              {item.pending} menunggu
                            </Badge>
                          ) : (
                            <span className="text-caption text-muted-foreground">
                              Tidak ada antrean
                            </span>
                          )}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState
                    icon={BookOpen}
                    title="Belum ada kelas"
                    action={
                      <Link href="/classes" className={styles.secondaryAction}>
                        Buat kelas
                      </Link>
                    }
                  >
                    Buat kelas untuk membagikan tugas dan menerima jawaban mahasiswa.
                  </EmptyState>
                )}
              </Panel>

              <Panel title="Layanan AI" titleId="ai-heading">
                <AIStatusNote />
              </Panel>
            </div>
          </div>
        </>
      )}

      <dialog ref={taskDialog} className={styles.taskDialog} aria-labelledby="task-dialog-title">
        <div className={styles.dialogHeading}>
          <div>
            <h2 id="task-dialog-title">Buat tugas untuk kelas mana?</h2>
            <p>Pilih kelas tujuan untuk melanjutkan.</p>
          </div>
          <button
            type="button"
            aria-label="Tutup pilihan kelas"
            onClick={() => taskDialog.current?.close()}
          >
            <X size={20} />
          </button>
        </div>
        <ul>
          {classes.map((item) => (
            <li key={item.id}>
              <Link
                href={`/classes/${item.id}/assignments/new`}
                onClick={() => taskDialog.current?.close()}
              >
                <ClassMark classId={item.id} name={item.name} size="sm" />
                <span>{item.name}</span>
                <ChevronRight size={17} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      </dialog>
    </div>
  );
}
