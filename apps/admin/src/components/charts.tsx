"use client";

import { formatNumber } from "@/lib/format";

export interface BarDatum {
  label: string;
  value: number;
  secondary?: number;
  tooltip?: string;
}

export function BarTrendChart({
  data,
  primaryLabel,
  secondaryLabel,
  primaryColor = "bg-emerald-600",
  secondaryColor = "bg-rose-500",
  emptyMessage = "Belum ada data pada rentang ini.",
}: {
  data: BarDatum[];
  primaryLabel: string;
  secondaryLabel?: string;
  primaryColor?: string;
  secondaryColor?: string;
  emptyMessage?: string;
}) {
  if (data.length === 0) {
    return <p className="py-10 text-center text-sm text-slate-500">{emptyMessage}</p>;
  }

  const maxVal = Math.max(1, ...data.map((d) => Math.max(d.value, d.secondary ?? 0)));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <span className={`inline-block h-2.5 w-2.5 rounded-sm ${primaryColor}`} />
          {primaryLabel}
        </span>
        {secondaryLabel && (
          <span className="inline-flex items-center gap-1.5">
            <span className={`inline-block h-2.5 w-2.5 rounded-sm ${secondaryColor}`} />
            {secondaryLabel}
          </span>
        )}
      </div>

      <div className="overflow-x-auto pb-2">
        <div
          className="flex h-44 items-end gap-1.5 border-b border-slate-200 px-1 pt-4"
          style={{ minWidth: `${Math.max(data.length * 30, 320)}px` }}
        >
          {data.map((item) => {
            const h1 = Math.max(item.value > 0 ? 4 : 0, Math.round((item.value / maxVal) * 140));
            const h2 =
              item.secondary !== undefined
                ? Math.max(item.secondary > 0 ? 4 : 0, Math.round((item.secondary / maxVal) * 140))
                : 0;
            return (
              <div
                key={`${item.label}-${item.tooltip ?? ""}`}
                className="group flex flex-1 flex-col items-center justify-end gap-1"
                title={item.tooltip ?? `${item.label}: ${formatNumber(item.value)}`}
              >
                <div className="flex h-36 items-end justify-center gap-0.5">
                  <div
                    className={`w-3 rounded-t-sm transition-opacity group-hover:opacity-80 ${primaryColor}`}
                    style={{ height: `${h1}px` }}
                  />
                  {secondaryLabel && (
                    <div
                      className={`w-2.5 rounded-t-sm transition-opacity group-hover:opacity-80 ${secondaryColor}`}
                      style={{ height: `${h2}px` }}
                    />
                  )}
                </div>
                <span className="max-w-[54px] truncate text-[10px] text-slate-500">
                  {item.label}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export interface FunnelStep {
  label: string;
  value: number;
  hint?: string;
}

export function FunnelChart({ steps }: { steps: FunnelStep[] }) {
  const maxVal = Math.max(1, ...steps.map((s) => s.value));
  const base = Math.max(1, steps[0]?.value ?? 1);

  return (
    <div className="space-y-3">
      {steps.map((step, idx) => {
        const widthPct = step.value > 0 ? Math.max(4, (step.value / maxVal) * 100) : 0;
        const convPct = idx === 0 ? 100 : Math.round((step.value / base) * 100);
        return (
          <div key={step.label} className="space-y-1">
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <div className="flex items-baseline gap-2">
                <span className="font-medium text-slate-800">{step.label}</span>
                {step.hint && <span className="text-xs text-slate-500">{step.hint}</span>}
              </div>
              <div className="flex items-baseline gap-2 tabular-nums">
                <span className="font-semibold text-slate-900">{formatNumber(step.value)}</span>
                <span className="w-10 text-right text-xs text-slate-500">{convPct}%</span>
              </div>
            </div>
            <div className="h-3 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                style={{ width: `${widthPct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
