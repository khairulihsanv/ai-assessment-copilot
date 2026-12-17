import Link from "next/link";
import { cn, formatDate, formatRelativeTime } from "@/shared/utils";

export interface TimelineTask {
  id: string;
  title: string;
  dueDate: string | Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Percent position of `time` between `start` and `end`, kept inside the track. */
function positionOf(time: number, start: number, end: number): number {
  return Math.min(100, Math.max(0, ((time - start) / (end - start)) * 100));
}

/**
 * The class's deadlines on one line with today marked, so the lecturer sees at a glance what
 * has passed and what is close. Wide screens get the track; narrow screens get the same
 * deadlines as a plain list (only one of the two is ever displayed, so nothing is read twice).
 */
export function DeadlineTimeline({
  classId,
  tasks,
  now = new Date(),
}: {
  classId: string;
  tasks: TimelineTask[];
  now?: Date;
}) {
  if (tasks.length === 0) return null;

  const today = now.getTime();
  const sorted = tasks
    .map((t) => ({ ...t, time: new Date(t.dueDate).getTime() }))
    .sort((a, b) => a.time - b.time);
  const first = sorted[0]?.time ?? today;
  const last = sorted.at(-1)?.time ?? today;
  // A day of air on each side keeps the first and last labels off the edge.
  const start = Math.min(first, today) - DAY_MS;
  const end = Math.max(last, today) + DAY_MS;
  const todayAt = positionOf(today, start, end);

  return (
    <section
      aria-labelledby="deadline-heading"
      className="rounded-xl border border-border bg-card px-5 py-4 md:px-7"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="deadline-heading" className="font-heading text-lead font-semibold">
          Tenggat tugas
        </h2>
        <span className="text-small text-muted-foreground">Hari ini {formatDate(now)}</span>
      </div>

      {/* One list for every width: stacked rows on phones, markers on a track from 768 px. */}
      <div className="relative mt-3 md:mt-4 md:h-28">
        <div className="max-md:hidden" aria-hidden="true">
          <span className="absolute inset-x-0 top-[54px] h-0.5 bg-border" />
          <span
            className="absolute left-0 top-[54px] h-0.5 bg-foreground"
            style={{ width: `${todayAt}%` }}
          />
          <span
            className="absolute top-[42px] h-7 w-0.5 -translate-x-1/2 bg-foreground"
            style={{ left: `${todayAt}%` }}
          />
          <span
            className="absolute top-[78px] -translate-x-1/2 text-small font-semibold"
            style={{ left: `${todayAt}%` }}
          >
            hari ini
          </span>
        </div>
        <ol className="space-y-2 md:space-y-0">
          {sorted.map((t, i) => {
            const late = t.time < today;
            // Alternate labels above and below the line so close deadlines don't overlap.
            const above = i % 2 === 0;
            return (
              <li
                key={t.id}
                className={cn(
                  "flex items-center gap-3 md:absolute md:block md:w-48 md:-translate-x-1/2 md:text-center",
                  above ? "md:top-0" : "md:top-[72px]",
                )}
                style={{ left: `${positionOf(t.time, start, end)}%` }}
              >
                <span
                  className={cn(
                    "size-3.5 shrink-0 rounded-full border-[3px] bg-card md:absolute md:left-1/2 md:-translate-x-1/2",
                    above ? "md:top-12" : "md:-top-6",
                    late ? "border-danger-fg" : "border-primary",
                  )}
                  aria-hidden="true"
                />
                <Link
                  href={`/classes/${classId}/assignments/${t.id}`}
                  className="flex min-w-0 flex-1 items-baseline justify-between gap-3 hover:underline md:block"
                >
                  <span className="truncate text-body font-medium text-foreground md:block md:text-small md:font-semibold">
                    {t.title}
                  </span>
                  <span
                    className={cn(
                      "shrink-0 text-small md:block md:text-caption",
                      late ? "text-danger-fg" : "text-muted-foreground",
                    )}
                  >
                    {formatRelativeTime(t.dueDate)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
