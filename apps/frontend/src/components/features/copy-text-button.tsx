"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { cn } from "@/shared/utils";

/** Icon button that copies `text`. Says what it copied, and says so when the browser refuses. */
export function CopyTextButton({
  text,
  label,
  className,
}: {
  text: string;
  /** What is copied, for the accessible name: "kode kelas PERF0000". */
  label: string;
  className?: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
      setTimeout(() => setState("idle"), 2000);
    } catch {
      setState("failed");
    }
  };

  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        onClick={copy}
        aria-label={state === "copied" ? `${label} tersalin` : `Salin ${label}`}
        className={cn(
          "inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground pointer-coarse:size-11",
          className,
        )}
      >
        {state === "copied" ? (
          <Check size={16} className="text-success-fg" aria-hidden="true" />
        ) : (
          <Copy size={16} aria-hidden="true" />
        )}
      </button>
      {state === "failed" && (
        <span role="alert" className="text-caption text-danger-fg">
          Salin manual
        </span>
      )}
    </span>
  );
}
