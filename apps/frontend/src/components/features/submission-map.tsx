import Link from "next/link";
import type { SubmissionState } from "@/shared/utils";
import { cn } from "@/shared/utils";

type MapState = SubmissionState | "missing";

export interface MapStudent {
  id: string;
  name: string;
  state: MapState;
  /** The review page of this student's answer; absent when nothing was submitted. */
  href?: string;
}

const SQUARE: Record<MapState, string> = {
  draft: "border-2 border-dashed border-draft-border bg-draft-bg",
  none: "border-2 border-dashed border-muted-foreground/60 bg-card",
  released: "bg-decision-bg",
  missing: "bg-muted",
};

const LABEL: Record<MapState, string> = {
  draft: "Draf AI siap",
  none: "Belum ada draf",
  released: "Nilai dirilis",
  missing: "Belum mengumpulkan",
};

// Waiting answers first, so the squares that need the lecturer sit together at the start.
const ORDER: MapState[] = ["draft", "none", "released", "missing"];

/**
 * One square per student in the class, coloured by where their answer stands. A square with an
 * answer opens it; the legend carries the counts, so the map is never the only place they live.
 */
export function SubmissionMap({ students }: { students: MapStudent[] }) {
  const sorted = [...students].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  const count = (state: MapState) => students.filter((s) => s.state === state).length;

  return (
    <div>
      <ul className="flex flex-wrap gap-1.5" aria-label="Jawaban per mahasiswa">
        {sorted.map((s) => {
          const label = `${s.name}: ${LABEL[s.state].toLowerCase()}`;
          const square = cn("block size-6 rounded-[5px] pointer-coarse:size-8", SQUARE[s.state]);
          return (
            <li key={s.id}>
              {s.href ? (
                <Link
                  href={s.href}
                  aria-label={label}
                  title={label}
                  className={cn(square, "hover:ring-2 hover:ring-foreground/40")}
                />
              ) : (
                <span role="img" aria-label={label} title={label} className={square} />
              )}
            </li>
          );
        })}
      </ul>
      <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-small text-muted-foreground">
        {ORDER.map((state) => (
          <div key={state} className="flex items-center gap-2">
            <span className={cn("size-4 rounded", SQUARE[state])} aria-hidden="true" />
            <dt>{LABEL[state]}</dt>
            <dd className="font-semibold tabular-nums text-foreground">{count(state)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
