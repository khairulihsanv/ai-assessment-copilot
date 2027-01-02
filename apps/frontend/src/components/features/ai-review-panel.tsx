"use client";

import { Loader2, Lock } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAIGradingStream } from "@/hooks/useAIGradingStream";
import { cn } from "@/shared/utils";
import { getErrorMessage } from "@/shared/utils/api-error";
import { AnswerViewer, type EvidenceSpan, type SubmissionPageItem } from "./review/answer-viewer";

export type { SubmissionPageItem };

// ─── Types ────────────────────────────────────────────────────────────────

type Confidence = "high" | "medium" | "low";
type Decision = "accepted" | "edited" | "rejected" | "manual";

interface Evidence {
  start: number;
  end: number;
  quote: string;
  passageId?: string | null;
  relevance?: string;
}

interface AICriterion {
  criterionId: string;
  score: number;
  confidence?: Confidence;
  reasoning?: string;
  feedback?: string;
  evidence?: Evidence[];
  needsReview?: boolean;
}

interface RubricCriterion {
  id: string;
  label: string;
  description?: string | null;
  maxScore: number;
  weight: number;
}

interface EvaluatorConfig {
  provider?: string;
  model?: string;
  anonymized?: boolean;
  retrievalMode?: string;
  unverifiedQuotesDropped?: number;
  missingCriteria?: string[];
  passagesSent?: number;
  passagesTotal?: number;
  readPasses?: number;
  readError?: string | null;
  suspectedManipulation?: string[];
}

export interface AIEvaluation {
  id?: string;
  suggestedTotalScore: number | null;
  suggestedFeedback: string;
  perCriterionScore: AICriterion[] | unknown;
  evaluatorConfig?: EvaluatorConfig | null;
  createdAt?: string | null;
}

interface CriterionFinal {
  criterionId: string;
  aiScore?: number | null;
  finalScore: number;
  decision: Decision;
  aiFeedback?: string | null;
  finalFeedback?: string | null;
}

interface AIStatus {
  ready?: boolean;
  reachable?: boolean;
  model?: string;
  local?: boolean;
  anonymized?: boolean;
  message?: string;
}

interface CriterionState {
  decision: Decision | null;
  score: string;
  feedback: string;
}

interface AIReviewPanelProps {
  submissionId: string;
  submissionVersionId: string;
  releasedGradeId: string | null;
  classId: string;
  assignmentId: string;
  assignmentTitle: string;
  maxScore: number;
  studentName: string;
  submissionType: string;
  submissionContent?: string | null;
  fileName?: string | null;
  fileUrl?: string | null;
  rawOcrText?: string | null;
  isEdited?: boolean | null;
  ocrStatus?: string | null;
  pageCount?: number | null;
  pages?: SubmissionPageItem[];
  rubricCriteria?: RubricCriterion[];
  /** The AI drafted this rubric because the assignment had none; the lecturer has not edited it yet. */
  rubricAIGenerated?: boolean;
  initialAIEvaluation?: AIEvaluation | null;
  initialGrade?: {
    finalScore: number;
    finalFeedback: string;
    isAIAssisted: boolean;
    editedFromAI: boolean;
    createdAt: Date | string;
    perCriterionFinal?: CriterionFinal[] | null;
  } | null;
}

// ─── Helpers ──────────────────────────────────────────────────────────────

const numberFormat = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });
const fmt = (n: number) => numberFormat.format(n);

const confidenceLabel: Record<Confidence, string> = {
  high: "Yakin",
  medium: "Cukup yakin",
  low: "Kurang yakin",
};
const confidenceClass: Record<Confidence, string> = {
  high: "border-success-border bg-success-bg text-success-fg",
  medium: "border-border bg-muted text-muted-foreground",
  low: "border-warning-border bg-warning-bg text-warning-fg",
};

const decisionOptions: { value: Exclude<Decision, "manual">; label: string }[] = [
  { value: "accepted", label: "Terima" },
  { value: "edited", label: "Ubah" },
  { value: "rejected", label: "Tolak" },
];

function parseAI(evaluation: AIEvaluation | null | undefined): Map<string, AICriterion> {
  const list = Array.isArray(evaluation?.perCriterionScore)
    ? (evaluation?.perCriterionScore as AICriterion[])
    : [];
  return new Map(list.map((c) => [c.criterionId, c]));
}

function toNumber(value: string): number | null {
  if (value.trim() === "") return null;
  const n = Number(value.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

function weightedTotal(
  criteria: RubricCriterion[],
  scores: Map<string, number>,
  maxScore: number,
): number {
  const totalWeight = criteria.reduce((sum, c) => sum + Math.max(0, c.weight), 0);
  let total = 0;
  for (const c of criteria) {
    if (c.maxScore <= 0) continue;
    const share = totalWeight > 0 ? Math.max(0, c.weight) / totalWeight : 1 / criteria.length;
    total += share * (Math.min(scores.get(c.id) ?? 0, c.maxScore) / c.maxScore) * maxScore;
  }
  return Math.round(total * 100) / 100;
}

function initialStates(
  criteria: RubricCriterion[],
  ai: Map<string, AICriterion>,
  previous?: CriterionFinal[] | null,
): Record<string, CriterionState> {
  const prev = new Map((previous ?? []).map((p) => [p.criterionId, p]));
  const out: Record<string, CriterionState> = {};
  for (const c of criteria) {
    const p = prev.get(c.id);
    if (p) {
      out[c.id] = {
        decision: p.decision,
        score: String(p.finalScore),
        feedback: p.finalFeedback ?? "",
      };
    } else {
      out[c.id] = { decision: ai.has(c.id) ? null : "manual", score: "", feedback: "" };
    }
  }
  return out;
}

function scrollBehavior(): ScrollBehavior {
  if (typeof window === "undefined") return "auto";
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}

// ─── Component ────────────────────────────────────────────────────────────

function formatElapsed(seconds?: number): string {
  if (!seconds) return "";
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return minutes ? `${minutes} mnt ${rest} dtk berjalan. ` : `${rest} dtk berjalan. `;
}

export function AIReviewPanel({
  submissionId,
  submissionVersionId,
  releasedGradeId,
  classId,
  assignmentId,
  maxScore,
  studentName,
  submissionType,
  submissionContent,
  fileName,
  fileUrl,
  rawOcrText,
  isEdited = false,
  pages = [],
  rubricCriteria = [],
  rubricAIGenerated = false,
  initialAIEvaluation,
  initialGrade,
}: AIReviewPanelProps) {
  const router = useRouter();
  const {
    grading,
    currentStep,
    error: streamError,
    startGrading,
    checkRunningJob,
    cancelGrading,
  } = useAIGradingStream();

  const content = submissionContent ?? "";
  const hasRubric = rubricCriteria.length > 0;

  const [evaluation, setEvaluation] = useState<AIEvaluation | null>(initialAIEvaluation ?? null);
  const ai = useMemo(() => parseAI(evaluation), [evaluation]);
  const [states, setStates] = useState<Record<string, CriterionState>>(() =>
    initialStates(rubricCriteria, parseAI(initialAIEvaluation), initialGrade?.perCriterionFinal),
  );
  const [manualTotal, setManualTotal] = useState<string>(
    initialGrade && !hasRubric ? String(initialGrade.finalScore) : "",
  );
  const [finalFeedback, setFinalFeedback] = useState(initialGrade?.finalFeedback ?? "");
  const [expectedReleasedGradeId, setExpectedReleasedGradeId] = useState(releasedGradeId);
  const [isReleased, setIsReleased] = useState(Boolean(initialGrade));
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [status, setStatus] = useState<AIStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/ai/status", { cache: "no-store" })
      .then((r) => r.json().catch(() => ({})))
      .then((data: AIStatus) => {
        if (!cancelled) setStatus(data);
      })
      .catch(() => {
        if (!cancelled)
          setStatus({ ready: false, message: "Status layanan AI tidak dapat dibaca." });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Evidence spans for highlighting (only quotes that really match the current text).
  const spans: EvidenceSpan[] = useMemo(() => {
    const out: EvidenceSpan[] = [];
    rubricCriteria.forEach((c, idx) => {
      (ai.get(c.id)?.evidence ?? []).forEach((ev, j) => {
        if (content.slice(ev.start, ev.end) === ev.quote) {
          out.push({ key: `c${idx + 1}-${j}`, start: ev.start, end: ev.end, criterion: idx + 1 });
        }
      });
    });
    return out;
  }, [ai, content, rubricCriteria]);

  const focusEvidence = useCallback((key: string) => {
    setActiveKey(key);
    document
      .querySelector(`[data-evidence-keys~="${key}"]`)
      ?.scrollIntoView({ block: "center", behavior: scrollBehavior() });
  }, []);

  const onMarkClick = useCallback((key: string, criterion: number) => {
    setActiveKey(key);
    document
      .getElementById(`criterion-${criterion}`)
      ?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
  }, []);

  // ─── Scores ─────────────────────────────────────────────────────────────
  const finalScores = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of rubricCriteria) {
      const n = toNumber(states[c.id]?.score ?? "");
      if (n !== null) m.set(c.id, n);
    }
    return m;
  }, [rubricCriteria, states]);

  const total = hasRubric
    ? weightedTotal(rubricCriteria, finalScores, maxScore)
    : (toNumber(manualTotal) ?? 0);
  const aiTotal = evaluation?.suggestedTotalScore ?? null;
  // Every criterion at 0 with nothing quoted: the answer is most likely not about this task.
  const offTopic =
    ai.size > 0 &&
    [...ai.values()].every((s) => Number(s.score) === 0 && (s.evidence?.length ?? 0) === 0);
  const delta = aiTotal !== null && hasRubric ? Math.round((total - aiTotal) * 100) / 100 : null;

  const undecided = rubricCriteria.filter((c) => {
    const s = states[c.id];
    return !s || s.decision === null || toNumber(s.score) === null;
  });
  // Until the lecturer decides at least one criterion there is no total to compare yet.
  const nothingDecided = hasRubric && undecided.length === rubricCriteria.length;
  const outOfRange = rubricCriteria.filter((c) => {
    const n = finalScores.get(c.id);
    return n !== undefined && (n < 0 || n > c.maxScore);
  });

  const setCriterion = (id: string, patch: Partial<CriterionState>) =>
    setStates((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? { decision: null, score: "", feedback: "" }), ...patch },
    }));

  const choose = (c: RubricCriterion, decision: Exclude<Decision, "manual">) => {
    const suggestion = ai.get(c.id);
    const current = states[c.id];
    if (decision === "accepted" && suggestion) {
      setCriterion(c.id, {
        decision,
        score: String(suggestion.score),
        feedback: current?.feedback || suggestion.feedback || "",
      });
    } else if (decision === "rejected") {
      setCriterion(c.id, { decision, score: "" });
    } else {
      setCriterion(c.id, {
        decision,
        score: current?.score || (suggestion ? String(suggestion.score) : ""),
        feedback: current?.feedback || suggestion?.feedback || "",
      });
    }
  };

  const onScoreChange = (c: RubricCriterion, value: string) => {
    const suggestion = ai.get(c.id);
    let decision = states[c.id]?.decision ?? (suggestion ? null : "manual");
    if (suggestion && (decision === "accepted" || decision === null) && value.trim() !== "") {
      decision = toNumber(value) === suggestion.score ? "accepted" : "edited";
    }
    setCriterion(c.id, { score: value, decision });
  };

  const acceptAll = () => {
    setStates((prev) => {
      const next = { ...prev };
      for (const c of rubricCriteria) {
        const s = ai.get(c.id);
        if (!s) continue;
        next[c.id] = {
          decision: "accepted",
          score: String(s.score),
          feedback: prev[c.id]?.feedback || s.feedback || "",
        };
      }
      return next;
    });
  };

  const composeFeedback = () => {
    const lines = rubricCriteria
      .map((c) => {
        const text = (states[c.id]?.feedback || "").trim();
        return text ? `${c.label}: ${text}` : null;
      })
      .filter(Boolean);
    const intro = evaluation?.suggestedFeedback?.trim();
    setFinalFeedback([intro, ...lines].filter(Boolean).join("\n\n"));
  };

  // ─── AI run ─────────────────────────────────────────────────────────────
  const shownDraftId = useRef(initialAIEvaluation?.id ?? null);
  const applyDraft = (draft: AIEvaluation) => {
    shownDraftId.current = draft.id ?? null;
    setEvaluation(draft);
    // Scores the lecturer typed themselves (edited/rejected/manual) are kept. "Accepted" meant
    // "take the old draft's value", so those criteria wait for a new decision on the new draft.
    const fresh = parseAI(draft);
    setStates((prev) => {
      const next = { ...prev };
      for (const c of rubricCriteria) {
        const s = next[c.id];
        if (
          !s ||
          s.decision === null ||
          s.decision === "accepted" ||
          (s.decision === "manual" && s.score === "")
        ) {
          next[c.id] = { decision: fresh.has(c.id) ? null : "manual", score: "", feedback: "" };
        }
      }
      return next;
    });
  };

  const runAI = async (options?: { attach?: boolean }) => {
    setSaveSuccess(false);
    try {
      const result = (await startGrading(submissionId, options)) as {
        aiEvaluation?: AIEvaluation;
      } | null;
      // Without a draft in the answer we followed a run that had already finished: the
      // refresh below brings its saved draft, and the effect underneath shows it.
      if (result?.aiEvaluation) applyDraft(result.aiEvaluation);
      router.refresh();
    } catch {
      // the hook exposes the error message
    }
  };

  // A newer draft from the server (after a refresh) replaces the one on screen.
  const applyDraftRef = useRef(applyDraft);
  applyDraftRef.current = applyDraft;
  useEffect(() => {
    if (initialAIEvaluation?.id && initialAIEvaluation.id !== shownDraftId.current) {
      applyDraftRef.current(initialAIEvaluation);
    }
  }, [initialAIEvaluation]);

  // A draft started earlier keeps running on the server: pick it up when the page reopens.
  const resumeDraft = useRef(() => {});
  resumeDraft.current = () => {
    void checkRunningJob(submissionId).then((running) => {
      if (running) void runAI({ attach: true });
    });
  };
  useEffect(() => {
    resumeDraft.current();
  }, []);

  // ─── Release ────────────────────────────────────────────────────────────
  const validate = (): string | null => {
    if (hasRubric) {
      if (undecided.length > 0)
        return `Lengkapi skor final untuk: ${undecided.map((c) => c.label).join(", ")}.`;
      if (outOfRange.length > 0) {
        return `Skor di luar rentang untuk: ${outOfRange.map((c) => `${c.label} (0–${c.maxScore})`).join(", ")}.`;
      }
    } else {
      const n = toNumber(manualTotal);
      if (n === null || n < 0 || n > maxScore) return `Nilai harus antara 0 dan ${maxScore}.`;
    }
    if (finalFeedback.trim().length < 3)
      return "Tulis umpan balik untuk mahasiswa (minimal 3 karakter).";
    return null;
  };

  const requestRelease = () => {
    if (isReleased) return;
    setSaveSuccess(false);
    const problem = validate();
    setSaveError(problem);
    if (!problem) setConfirming(true);
  };

  const release = async () => {
    if (isReleased) return;
    setSaving(true);
    setSaveError(null);
    const perCriterion = hasRubric
      ? rubricCriteria.map((c) => {
          const s = states[c.id];
          const suggestion = ai.get(c.id);
          return {
            criterionId: c.id,
            aiScore: suggestion?.score ?? null,
            finalScore: finalScores.get(c.id) ?? 0,
            decision: (s?.decision ?? "manual") as Decision,
            aiFeedback: suggestion?.feedback ?? null,
            finalFeedback: s?.feedback?.trim() || null,
          };
        })
      : undefined;
    // "Edited from AI" means the lecturer changed or rejected at least one suggested score.
    // Rewording the feedback is normal editing work and does not count.
    const editedFromAI = Boolean(
      perCriterion?.some((p) => p.decision === "edited" || p.decision === "rejected"),
    );

    try {
      const res = await fetch(`/api/submissions/${submissionId}/finalize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedSubmissionVersionId: submissionVersionId,
          expectedReleasedGradeId,
          finalScore: total,
          finalFeedback: finalFeedback.trim(),
          isAIAssisted: Boolean(evaluation),
          editedFromAI,
          evaluationRunId: evaluation?.id ?? null,
          perCriterion,
          changeReason: null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(getErrorMessage(data, "Nilai gagal dirilis."));
      setExpectedReleasedGradeId(data.grade.id);
      setIsReleased(true);
      setSaveSuccess(true);
      setConfirming(false);
      router.refresh();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Nilai gagal dirilis.");
      setConfirming(false);
    } finally {
      setSaving(false);
    }
  };

  // ─── Render ─────────────────────────────────────────────────────────────
  const config = evaluation?.evaluatorConfig ?? null;
  const modelName = config?.model || status?.model;
  const provider = config?.provider;
  const isLocal =
    provider === "ollama"
      ? true
      : provider === "groq" || provider === "gemini"
        ? false
        : provider
          ? undefined
          : status?.local;
  const anonymized = config?.anonymized ?? status?.anonymized;
  const progress =
    currentStep?.progress ?? (currentStep ? (currentStep.step / currentStep.totalSteps) * 100 : 0);
  const aiCount = rubricCriteria.filter((c) => ai.has(c.id)).length;
  const modelLine = [
    modelName,
    isLocal === undefined ? null : isLocal ? "lokal" : "cloud",
    anonymized ? "identitas disamarkan" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:gap-6">
      <div className="lg:sticky lg:top-[72px] lg:flex lg:max-h-[calc(100dvh-88px)] lg:flex-col">
        <AnswerViewer
          submissionId={submissionId}
          versionId={submissionVersionId}
          studentName={studentName}
          submissionType={submissionType}
          content={content}
          rawOcrText={rawOcrText}
          isEdited={Boolean(isEdited)}
          pages={pages}
          fileName={fileName}
          hasFile={Boolean(fileUrl)}
          spans={spans}
          activeKey={activeKey}
          onMarkClick={onMarkClick}
        />
      </div>

      <div className="min-w-0 space-y-4">
        {/* AI draft bar */}
        <section
          aria-labelledby="ai-draft-heading"
          className="rounded-xl border border-border bg-card p-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id="ai-draft-heading" className="text-base font-semibold">
                Draf AI
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {modelLine || "Model belum diketahui"}
              </p>
              {!grading && status && (
                <p
                  className={cn(
                    "mt-1 text-xs",
                    status.ready ? "text-success-fg" : "text-warning-fg",
                  )}
                >
                  {status.ready ? "Layanan AI siap" : status.message || "Layanan AI belum siap"}
                </p>
              )}
            </div>
            {grading ? (
              <button
                type="button"
                onClick={cancelGrading}
                className="min-h-10 rounded-lg border border-border px-4 text-sm font-medium hover:bg-muted"
              >
                Batalkan
              </button>
            ) : (
              <button
                type="button"
                onClick={() => runAI()}
                className={cn(
                  "min-h-10 rounded-lg px-4 text-sm font-semibold",
                  evaluation
                    ? "border border-border hover:bg-muted"
                    : "bg-primary text-primary-foreground hover:bg-primary/90",
                )}
              >
                {evaluation ? "Jalankan ulang AI" : "Jalankan AI"}
              </button>
            )}
          </div>

          {grading && currentStep && (
            <div className="mt-3" role="status" aria-live="polite">
              <div className="flex items-center gap-2 text-sm">
                <Loader2
                  size={15}
                  className="animate-spin text-muted-foreground"
                  aria-hidden="true"
                />
                <span>{currentStep.message}</span>
              </div>
              <div className="mt-2 h-1.5 rounded-full bg-muted" aria-hidden="true">
                <div
                  className="h-1.5 rounded-full bg-primary transition-[width] duration-500"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                {formatElapsed(currentStep.elapsedSeconds)}
                Biasanya selesai dalam hitungan detik; model lokal bisa butuh beberapa menit.
                Halaman ini boleh ditutup, draf tetap diproses dan tersimpan.
              </p>
            </div>
          )}

          {streamError && !grading && (
            <div
              role="alert"
              className="mt-3 rounded-lg border border-danger-border bg-danger-bg px-3 py-2.5 text-sm text-danger-fg"
            >
              <p>{streamError}</p>
              <p className="mt-1 text-xs">Anda tetap dapat menilai secara manual di bawah.</p>
            </div>
          )}

          {evaluation && !grading && (
            <p className="mt-3 text-xs text-muted-foreground">
              Saran AI untuk {aiCount} dari {rubricCriteria.length} kriteria
              {aiTotal !== null && (
                <>
                  {" "}
                  · total saran <span className="tabular">{fmt(aiTotal)}</span>/{maxScore}
                </>
              )}
              {config?.unverifiedQuotesDropped
                ? ` · ${config.unverifiedQuotesDropped} kutipan tidak ditemukan di jawaban dan dibuang`
                : ""}
              {config?.retrievalMode === "lexical" ? " · pencarian bukti mode leksikal" : ""}
              {(config?.readPasses ?? 1) > 1
                ? ` · jawaban panjang dibaca dalam ${config?.readPasses} putaran`
                : ""}
            </p>
          )}

          {evaluation && !grading && offTopic && (
            <div
              role="status"
              className="mt-3 rounded-lg border border-warning-border bg-warning-bg px-3 py-2.5 text-sm text-warning-fg"
            >
              <p className="font-medium">AI tidak menemukan bagian jawaban yang membahas rubrik.</p>
              <p className="mt-1 text-xs">
                Semua kriteria mendapat saran 0 tanpa kutipan bukti. Periksa apakah berkas yang
                dikumpulkan memang jawaban untuk tugas ini.
              </p>
            </div>
          )}

          {evaluation && !grading && evaluation.suggestedFeedback?.trim() && (
            <div className="mt-3 rounded-lg bg-muted px-3 py-2.5 text-sm">
              <p className="text-xs font-medium text-muted-foreground">Ringkasan AI</p>
              <p className="mt-1 whitespace-pre-line">{evaluation.suggestedFeedback.trim()}</p>
            </div>
          )}

          {evaluation && !grading && (config?.suspectedManipulation?.length ?? 0) > 0 && (
            <div
              role="alert"
              className="mt-3 rounded-lg border border-warning-border bg-warning-bg px-3 py-2.5 text-sm text-warning-fg"
            >
              <p className="font-medium">
                Jawaban berisi kalimat yang mencoba mengarahkan penilai AI.
              </p>
              <p className="mt-1 text-xs">
                Contoh: “{config?.suspectedManipulation?.[0]}”. Semua kriteria ditandai perlu dicek.
              </p>
            </div>
          )}

          {evaluation &&
            !grading &&
            config?.passagesSent !== undefined &&
            config.passagesTotal !== undefined &&
            config.passagesSent < config.passagesTotal && (
              <div className="mt-3 rounded-lg border border-warning-border bg-warning-bg px-3 py-2.5 text-sm text-warning-fg">
                <p className="font-medium">Jawaban panjang, AI belum membaca seluruh bagian.</p>
                <p className="mt-1 text-xs">
                  {config.passagesSent} dari {config.passagesTotal} bagian dibaca
                  {config.readError
                    ? " karena layanan AI berhenti di tengah pembacaan (jalankan ulang untuk mencoba lagi)"
                    : ""}
                  . Periksa sisanya secara manual.
                </p>
              </div>
            )}
        </section>

        {/* Criteria */}
        {hasRubric ? (
          <section
            aria-labelledby="criteria-heading"
            className="rounded-xl border border-border bg-card"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
              <h2 id="criteria-heading" className="text-base font-semibold">
                Penilaian per kriteria
              </h2>
              {rubricAIGenerated && (
                <p className="w-full text-xs text-muted-foreground sm:order-last">
                  Rubrik disusun AI dari instruksi tugas karena tugas belum punya rubrik. Semua
                  mahasiswa dinilai dengan kriteria yang sama.{" "}
                  <a
                    href={`/classes/${classId}/rubrics`}
                    className="font-medium text-primary underline-offset-4 hover:underline"
                  >
                    Periksa atau ubah rubrik
                  </a>
                </p>
              )}
              {aiCount > 0 && (
                <button
                  type="button"
                  onClick={acceptAll}
                  className="min-h-9 rounded-lg border border-border px-3 text-sm font-medium hover:bg-muted"
                >
                  Terima semua saran
                </button>
              )}
            </div>

            <ol className="divide-y divide-border">
              {rubricCriteria.map((c, idx) => {
                const n = idx + 1;
                const suggestion = ai.get(c.id);
                const state = states[c.id] ?? { decision: null, score: "", feedback: "" };
                const scoreValue = toNumber(state.score);
                const invalid = scoreValue !== null && (scoreValue < 0 || scoreValue > c.maxScore);
                const evidence = (suggestion?.evidence ?? [])
                  .map((ev, j) => ({ ev, key: `c${n}-${j}` }))
                  .filter(({ ev }) => content.slice(ev.start, ev.end) === ev.quote);
                return (
                  <li key={c.id} id={`criterion-${n}`} className="scroll-mt-20 space-y-3 px-4 py-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold">
                          <span className="tabular mr-1 text-muted-foreground">{n}.</span>
                          {c.label}
                        </h3>
                        <p className="text-xs text-muted-foreground">
                          Bobot {fmt(c.weight)} · maks {fmt(c.maxScore)}
                          {c.description ? ` · ${c.description}` : ""}
                        </p>
                      </div>
                      {suggestion && (
                        <div className="shrink-0 text-right">
                          <p className="text-xs text-muted-foreground">Saran AI</p>
                          <p className="tabular text-base font-semibold">
                            {fmt(suggestion.score)}
                            <span className="text-sm font-normal text-muted-foreground">
                              /{fmt(c.maxScore)}
                            </span>
                          </p>
                        </div>
                      )}
                    </div>

                    {suggestion && (suggestion.confidence || suggestion.needsReview) && (
                      <div className="flex flex-wrap gap-1.5">
                        {suggestion.confidence && (
                          <span
                            className={cn(
                              "rounded-md border px-2 py-0.5 text-xs",
                              confidenceClass[suggestion.confidence],
                            )}
                          >
                            {confidenceLabel[suggestion.confidence]}
                          </span>
                        )}
                        {suggestion.needsReview && (
                          <span className="rounded-md border border-warning-border bg-warning-bg px-2 py-0.5 text-xs text-warning-fg">
                            {evidence.length === 0
                              ? "Tanpa bukti, periksa manual"
                              : "Perlu ditinjau"}
                          </span>
                        )}
                      </div>
                    )}

                    {evidence.length > 0 && (
                      <ul className="space-y-1.5" aria-label={`Kutipan bukti kriteria ${n}`}>
                        {evidence.map(({ ev, key }) => (
                          <li key={key}>
                            <button
                              type="button"
                              onClick={() => focusEvidence(key)}
                              aria-pressed={activeKey === key}
                              className={cn(
                                "w-full rounded-md border-l-2 border-evidence-strong px-3 py-1.5 text-left text-sm",
                                activeKey === key
                                  ? "bg-evidence-active"
                                  : "bg-evidence hover:bg-evidence-active",
                              )}
                            >
                              “{ev.quote}”
                              {ev.relevance && (
                                <span className="mt-0.5 block text-xs text-muted-foreground">
                                  {ev.relevance}
                                </span>
                              )}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}

                    {suggestion && evidence.length === 0 && suggestion.reasoning && (
                      // Nothing quoted: the reason is the only thing to go on, so show it right away.
                      <p className="rounded-md bg-muted px-3 py-2 text-sm">
                        {suggestion.reasoning}
                      </p>
                    )}

                    {suggestion && (suggestion.reasoning || suggestion.feedback) && (
                      <details className="text-sm">
                        <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">
                          Lihat alasan AI
                        </summary>
                        <div className="mt-2 space-y-2 rounded-md bg-muted px-3 py-2 text-sm">
                          {suggestion.reasoning && <p>{suggestion.reasoning}</p>}
                          {suggestion.feedback && (
                            <p className="text-muted-foreground">
                              <span className="font-medium text-foreground">
                                Saran umpan balik:{" "}
                              </span>
                              {suggestion.feedback}
                            </p>
                          )}
                        </div>
                      </details>
                    )}

                    <div className="flex flex-wrap items-end gap-3">
                      {suggestion && (
                        <fieldset className="inline-flex rounded-lg border border-border p-0.5">
                          <legend className="sr-only">Keputusan untuk {c.label}</legend>
                          {decisionOptions.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => choose(c, opt.value)}
                              aria-pressed={state.decision === opt.value}
                              className={cn(
                                "min-h-9 rounded-md px-3 text-sm",
                                state.decision === opt.value
                                  ? "bg-primary font-medium text-primary-foreground"
                                  : "text-muted-foreground hover:text-foreground",
                              )}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </fieldset>
                      )}
                      <div className="space-y-1">
                        <label
                          htmlFor={`score-${c.id}`}
                          className="block text-xs text-muted-foreground"
                        >
                          Skor final
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            id={`score-${c.id}`}
                            type="number"
                            inputMode="decimal"
                            min={0}
                            max={c.maxScore}
                            step="any"
                            value={state.score}
                            onChange={(e) => onScoreChange(c, e.target.value)}
                            aria-invalid={invalid || undefined}
                            className={cn(
                              "tabular h-10 w-20 rounded-lg border bg-card px-2 text-right text-sm",
                              invalid ? "border-danger-fg" : "border-input",
                            )}
                          />
                          <span className="tabular text-sm text-muted-foreground">
                            / {fmt(c.maxScore)}
                          </span>
                        </div>
                      </div>
                    </div>
                    {invalid && (
                      <p className="text-xs text-danger-fg">
                        Skor harus antara 0 dan {fmt(c.maxScore)}.
                      </p>
                    )}

                    <div className="space-y-1">
                      <label
                        htmlFor={`feedback-${c.id}`}
                        className="block text-xs text-muted-foreground"
                      >
                        Catatan untuk mahasiswa (opsional)
                      </label>
                      <textarea
                        id={`feedback-${c.id}`}
                        rows={2}
                        value={state.feedback}
                        onChange={(e) => setCriterion(c.id, { feedback: e.target.value })}
                        className="w-full rounded-lg border border-input bg-card px-3 py-2 text-sm"
                      />
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        ) : (
          <section className="rounded-xl border border-warning-border bg-warning-bg p-4 text-sm text-warning-fg">
            <p className="font-medium">Tugas ini belum memakai rubrik.</p>
            <p className="mt-1">
              Jalankan AI: AI menyusun draf rubrik dari instruksi tugas lalu menilai dengan rubrik
              itu. Agar hasil lebih konsisten, isi kunci jawaban dan rubrik di{" "}
              <a href={`/classes/${classId}/rubrics`} className="underline underline-offset-4">
                rubrik kelas
              </a>
              . Anda juga dapat memberi nilai total secara manual.
            </p>
          </section>
        )}

        {/* Decision */}
        <section
          aria-labelledby="decision-heading"
          className="rounded-xl border border-border bg-card p-4"
        >
          <h2 id="decision-heading" className="text-base font-semibold">
            Nilai akhir
          </h2>

          {hasRubric ? (
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm text-muted-foreground">Total berbobot</p>
              <p className="tabular text-2xl font-semibold" aria-live="polite">
                {nothingDecided ? "—" : fmt(total)}
                <span className="text-base font-normal text-muted-foreground"> / {maxScore}</span>
              </p>
              {nothingDecided && (
                <p className="w-full text-xs text-muted-foreground">
                  Belum ada skor final. Terima, ubah, atau tolak saran di tiap kriteria
                  {aiTotal !== null ? ` (saran AI: ${fmt(aiTotal)})` : ""}.
                </p>
              )}
              {!nothingDecided && delta !== null && (
                <p className="tabular w-full text-right text-xs text-muted-foreground">
                  {delta === 0
                    ? "Sama dengan saran AI"
                    : `${delta > 0 ? "+" : "−"}${fmt(Math.abs(delta))} dari saran AI (${fmt(aiTotal ?? 0)})`}
                </p>
              )}
              {!nothingDecided && undecided.length > 0 && (
                <p className="w-full text-xs text-muted-foreground">
                  {undecided.length} kriteria belum punya skor final.
                </p>
              )}
            </div>
          ) : (
            <div className="mt-3 space-y-1">
              <label htmlFor="final-score" className="block text-sm font-medium">
                Nilai total
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="final-score"
                  type="number"
                  min={0}
                  max={maxScore}
                  step="any"
                  disabled={isReleased}
                  value={manualTotal}
                  onChange={(e) => setManualTotal(e.target.value)}
                  className="tabular h-11 w-28 rounded-lg border border-input bg-card px-3 text-right disabled:cursor-not-allowed disabled:opacity-60"
                />
                <span className="tabular text-sm text-muted-foreground">/ {maxScore}</span>
              </div>
            </div>
          )}

          <div className="mt-4 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="final-feedback" className="text-sm font-medium">
                Umpan balik untuk mahasiswa
              </label>
              {hasRubric && !isReleased && (
                <button
                  type="button"
                  onClick={composeFeedback}
                  className="text-xs font-medium text-primary underline underline-offset-4"
                >
                  Susun dari saran per kriteria
                </button>
              )}
            </div>
            <textarea
              id="final-feedback"
              rows={6}
              disabled={isReleased}
              value={finalFeedback}
              onChange={(e) => setFinalFeedback(e.target.value)}
              className="w-full rounded-lg border border-input bg-card px-3 py-2 text-sm leading-relaxed disabled:cursor-not-allowed disabled:opacity-60"
            />
            <p className="text-xs text-muted-foreground">
              {isReleased
                ? "Nilai sudah dirilis dan bersifat final sehingga tidak dapat diubah lagi."
                : "Mahasiswa hanya melihat nilai dan umpan balik yang Anda rilis."}
            </p>
          </div>

          {saveError && (
            <p
              role="alert"
              className="mt-3 rounded-lg border border-danger-border bg-danger-bg px-3 py-2 text-sm text-danger-fg"
            >
              {saveError}
            </p>
          )}
          {saveSuccess && (
            <div
              role="status"
              className="mt-3 space-y-3 rounded-lg border border-success-border bg-success-bg px-3 py-3 text-sm text-success-fg"
            >
              <p>Nilai final berhasil dirilis dan sekarang terlihat oleh mahasiswa.</p>
              <Link
                href={`/classes/${classId}/assignments/${assignmentId}`}
                className="inline-flex min-h-10 items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
              >
                Kembali ke daftar jawaban
              </Link>
            </div>
          )}

          {isReleased ? (
            !saveSuccess && (
              <div className="mt-4 inline-flex items-center gap-2 rounded-lg border border-success-border bg-success-bg px-3.5 py-2.5 text-sm font-medium text-success-fg">
                <Lock size={15} aria-hidden="true" />
                <span>Nilai sudah dirilis (final)</span>
              </div>
            )
          ) : confirming ? (
            <div className="mt-4 rounded-lg border border-border bg-muted p-3">
              <p className="text-sm">
                Rilis nilai <span className="tabular font-semibold">{fmt(total)}</span>/{maxScore}{" "}
                untuk {studentName}? Nilai bersifat final dan tidak dapat diubah setelah dirilis.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={release}
                  disabled={saving}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                >
                  {saving && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
                  Ya, rilis
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming(false)}
                  disabled={saving}
                  className="min-h-11 rounded-lg border border-border bg-card px-4 text-sm"
                >
                  Batal
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={requestRelease}
              className="mt-4 min-h-11 w-full rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 sm:w-auto"
            >
              Rilis nilai ke mahasiswa
            </button>
          )}
        </section>
      </div>
    </div>
  );
}
