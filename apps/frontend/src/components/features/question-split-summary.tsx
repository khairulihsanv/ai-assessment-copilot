"use client";

import { AlertTriangle, ListOrdered } from "lucide-react";
import { useEffect, useState } from "react";

interface Segment {
  label: string;
  text: string;
  pages: number[];
}
interface SplitIssue {
  type: string;
  detail: string;
}
interface Split {
  segments: Segment[];
  issues: SplitIssue[];
}

interface QuestionSplitSummaryProps {
  pages: { pageNumber: number; text: string }[];
}

/**
 * How the answer reads per question number, so the student can see that "no. 3" really is on page 2.
 * The split is a reading of the text, not a grade; gaps and blank pages are shown, never hidden.
 */
export function QuestionSplitSummary({ pages }: QuestionSplitSummaryProps) {
  const [split, setSplit] = useState<Split | null>(null);
  const key = JSON.stringify(pages);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch("/api/ocr/segment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pages: JSON.parse(key) }),
          signal: controller.signal,
        });
        if (res.ok) setSplit(await res.json());
      } catch {
        // The summary is a convenience; the student can still submit without it.
      }
    }, 500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key]);

  if (!split) return null;

  return (
    <div className="p-3.5 rounded-xl border border-border bg-card space-y-2.5 text-xs">
      <div className="flex items-center gap-2 font-bold text-foreground">
        <ListOrdered className="w-4 h-4 text-primary" />
        <span>Pembagian jawaban per nomor soal</span>
      </div>
      {split.segments.length === 0 ? (
        <p className="text-muted-foreground">
          Tidak ditemukan nomor soal di teks (mis. &quot;1.&quot;, &quot;Soal 2&quot;). Jawaban
          diperlakukan sebagai satu bagian.
        </p>
      ) : (
        <ol className="space-y-1">
          {split.segments.map((s) => (
            <li key={`${s.label}|${s.pages.join(",")}|${s.text}`} className="flex gap-2">
              <span className="font-mono font-bold text-primary min-w-8">{s.label}</span>
              <span className="text-muted-foreground truncate flex-1">{s.text || "(kosong)"}</span>
              <span className="text-muted-foreground/70 whitespace-nowrap">
                hal. {s.pages.join(", ")}
              </span>
            </li>
          ))}
        </ol>
      )}
      {split.issues.length > 0 && (
        <ul className="space-y-1 text-warning-fg">
          {split.issues.map((issue) => (
            <li key={issue.detail} className="flex gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-px" />
              <span>{issue.detail}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
