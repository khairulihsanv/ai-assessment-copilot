import type { ReactNode } from "react";
import { formatDateTime, formatScore } from "@/shared/utils";

/**
 * The student's released grade as one sheet: the score large, the lecturer's note beside it,
 * and a stamp that says who decided it. `children` holds the per-criterion breakdown, if any.
 */
export function ResultSheet({
  score,
  maxScore,
  feedback,
  dosenName,
  releasedAt,
  isAIAssisted,
  children,
}: {
  score: number;
  maxScore: number;
  feedback?: string | null;
  dosenName: string;
  releasedAt: string;
  isAIAssisted?: boolean;
  children?: ReactNode;
}) {
  return (
    <section
      aria-labelledby="final-heading"
      className="rounded-xl border border-border bg-card px-5 py-6 sm:px-8 sm:py-7"
    >
      <div className="flex flex-wrap items-end gap-x-8 gap-y-5">
        <div>
          <h2 id="final-heading" className="text-body text-muted-foreground">
            Nilai akhir
          </h2>
          <p className="font-display font-bold tabular-nums text-primary">
            <span className="text-[4.5rem] leading-none sm:text-[5.5rem]">
              {formatScore(score)}
            </span>
            <span className="text-lead font-medium text-muted-foreground"> / {maxScore}</span>
          </p>
        </div>
        {feedback && (
          <blockquote className="min-w-0 flex-1 basis-64">
            <p className="font-heading text-lead font-semibold whitespace-pre-wrap text-foreground">
              {feedback}
            </p>
            <footer className="mt-2 text-small text-muted-foreground">
              {dosenName}, dirilis {formatDateTime(releasedAt)}
            </footer>
          </blockquote>
        )}
        <div
          role="img"
          aria-label="Nilai ditetapkan dan dirilis oleh dosen"
          className="flex size-24 shrink-0 -rotate-12 items-center justify-center rounded-full border-[3px] border-primary text-center text-small leading-tight font-bold text-primary shadow-[inset_0_0_0_4px_var(--card),inset_0_0_0_5px_var(--primary)] max-sm:hidden"
        >
          Dirilis
          <br />
          dosen
        </div>
      </div>
      {children && <div className="mt-6 border-t border-border pt-2">{children}</div>}
      <p className="mt-5 text-small text-muted-foreground">
        Nilai ini ditetapkan oleh dosen pengampu
        {isAIAssisted ? " dengan bantuan draf AI yang sudah ditinjau." : "."} Ada pertanyaan soal
        nilai? Hubungi dosen pengampu.
      </p>
    </section>
  );
}

export interface CriterionResult {
  id: string;
  label: string;
  weight: number;
  maxScore: number;
  score: number;
  feedback?: string | null;
}

/** Per-criterion scores under the sheet, each with its bar and the lecturer's note. */
export function CriterionResults({ rows }: { rows: CriterionResult[] }) {
  return (
    <ul className="divide-y divide-border">
      {rows.map((row) => {
        const pct = row.maxScore > 0 ? Math.min(100, (row.score / row.maxScore) * 100) : 0;
        return (
          <li key={row.id} className="grid gap-x-6 gap-y-2 py-4 sm:grid-cols-[minmax(0,1fr)_14rem]">
            <div className="min-w-0">
              <span className="text-body font-medium">{row.label}</span>
              <span className="text-small text-muted-foreground"> bobot {row.weight}%</span>
              {row.feedback && (
                <p className="mt-1 text-small whitespace-pre-wrap text-muted-foreground">
                  {row.feedback}
                </p>
              )}
            </div>
            <div className="flex items-center gap-3 sm:justify-end">
              <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <span
                  className="block h-full rounded-full bg-primary"
                  style={{ width: `${pct}%` }}
                />
              </span>
              <span className="shrink-0 text-body tabular-nums">
                <span className="font-semibold">{formatScore(row.score)}</span>
                <span className="text-muted-foreground"> / {row.maxScore}</span>
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
