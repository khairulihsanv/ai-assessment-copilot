"use client";

import { type KeyboardEvent, useRef, useState } from "react";
import { cn } from "@/shared/utils";
import { GUIDE, type GuideRole, type GuideStep } from "./guide-content";

/*
 * Role tabs + numbered steps + a sample Dexa screen. Everything is local state: a click
 * re-renders in the same frame, with no request. The highlighted button and the cursor glide
 * to their new place (CSS transition, off under prefers-reduced-motion).
 */
export function GuidePanel() {
  const [roleIndex, setRoleIndex] = useState(0);
  const [stepIndex, setStepIndex] = useState(0);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // Indexes only ever come from these arrays, so the casts cannot point past the end.
  const role = GUIDE[roleIndex] as GuideRole;
  const step = role.steps[stepIndex] as GuideStep;

  const pickRole = (index: number) => {
    setRoleIndex(index);
    setStepIndex(0);
  };

  // Arrow keys move between tabs (WAI-ARIA tabs pattern, automatic activation).
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const delta = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!delta) return;
    event.preventDefault();
    const next = (roleIndex + delta + GUIDE.length) % GUIDE.length;
    pickRole(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <div>
      <div
        role="tablist"
        aria-label="Peran"
        className="inline-flex flex-wrap gap-1 rounded-xl bg-muted p-1"
      >
        {GUIDE.map((r, i) => (
          <button
            key={r.id}
            ref={(el) => {
              tabRefs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`peran-${r.id}`}
            aria-selected={i === roleIndex}
            aria-controls="panduan-panel"
            tabIndex={i === roleIndex ? 0 : -1}
            onClick={() => pickRole(i)}
            onKeyDown={onTabKey}
            className={cn(
              "min-h-11 rounded-lg px-5 text-body font-semibold transition-colors",
              i === roleIndex
                ? "bg-card text-primary shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {r.label}
          </button>
        ))}
      </div>

      <div
        id="panduan-panel"
        role="tabpanel"
        aria-labelledby={`peran-${role.id}`}
        className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
      >
        <ol className="flex flex-col gap-1.5">
          {role.steps.map((s, i) => {
            const current = i === stepIndex;
            return (
              <li key={s.title}>
                <button
                  type="button"
                  onClick={() => setStepIndex(i)}
                  aria-current={current ? "step" : undefined}
                  className={cn(
                    "flex min-h-14 w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors",
                    current
                      ? "border-primary bg-primary/[0.07]"
                      : "border-border bg-card hover:border-foreground/25",
                  )}
                >
                  <span
                    className={cn(
                      "flex size-7 shrink-0 items-center justify-center rounded-full text-small font-bold tabular-nums",
                      current ? "bg-primary text-primary-foreground" : "bg-muted text-foreground",
                    )}
                  >
                    {i + 1}
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="font-semibold">{s.title}</span>
                    <span className="text-small text-muted-foreground">{s.hint}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>

        <div className="flex min-w-0 flex-col gap-3">
          <SampleScreen nav={role.nav} step={step} />
          <p aria-live="polite" className="text-body leading-relaxed">
            <strong>Langkah {stepIndex + 1}.</strong> {step.caption}
          </p>
        </div>
      </div>
    </div>
  );
}

function SampleScreen({ nav, step }: { nav: string[]; step: GuideStep }) {
  const place = { left: `${step.x}%`, top: `${step.y}%`, transform: `translateX(-${step.x}%)` };
  return (
    <figure
      aria-label={`Contoh layar Dexa: ${step.screen}`}
      className="relative flex min-h-[22rem] overflow-hidden rounded-2xl border border-border bg-card"
    >
      <div
        aria-hidden="true"
        className="hidden w-40 shrink-0 flex-col gap-1 border-r border-border bg-muted/40 px-2.5 py-3.5 sm:flex"
      >
        {nav.map((item) => (
          <span
            key={item}
            className={cn(
              "rounded-md px-2.5 py-2 text-small",
              item === step.nav
                ? "bg-primary/10 font-semibold text-primary"
                : "text-muted-foreground",
            )}
          >
            {item}
          </span>
        ))}
      </div>
      <div aria-hidden="true" className="relative min-w-0 flex-1 px-5 py-5">
        <div className="text-small text-muted-foreground">{step.crumb}</div>
        <div className="mt-1 font-heading text-lead font-bold">{step.screen}</div>
        <div className="mt-4 flex max-w-full flex-col sm:max-w-[70%] gap-2.5">
          {step.rows.map((row, i) => (
            <div
              key={row}
              className="flex items-center gap-2.5 rounded-lg border border-border px-3 py-2.5"
            >
              <span
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  ["bg-primary", "bg-draft-border", "bg-muted-foreground/50"][i % 3],
                )}
              />
              <span className="truncate text-small">{row}</span>
            </div>
          ))}
        </div>
        {/* Shifted left by its own x%, so a button near the right edge stays inside the screen. */}
        <span className="guide-target absolute" style={place}>
          <span className="guide-button block whitespace-nowrap rounded-lg bg-primary px-3.5 py-2 text-small font-semibold text-primary-foreground">
            {step.target}
          </span>
          <svg
            aria-hidden="true"
            className="guide-cursor pointer-events-none absolute -bottom-5 left-1/2"
            width="22"
            height="26"
            viewBox="0 0 22 26"
          >
            <path
              d="M2 2l17 11-8 1.5L7 23z"
              fill="currentColor"
              stroke="white"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </div>
    </figure>
  );
}
