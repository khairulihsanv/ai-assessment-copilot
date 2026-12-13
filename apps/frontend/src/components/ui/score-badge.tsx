import { Sparkles } from "lucide-react";
import { cn, formatScore } from "@/shared/utils";
import { Badge } from "./badge";

/**
 * One score with its provenance. kind="draft" is an AI suggestion (amber, dashed), kind="decision"
 * is the lecturer's released or final score (solid brand green). The label is always written out,
 * so the meaning does not rest on colour alone.
 */
export function ScoreBadge({
  kind,
  value,
  max,
  className,
}: {
  kind: "draft" | "decision";
  value: number | null | undefined;
  max?: number;
  className?: string;
}) {
  return (
    <Badge
      variant={kind}
      className={cn("h-6 gap-1.5 px-2.5 text-xs font-semibold tabular-nums", className)}
    >
      {kind === "draft" && <Sparkles aria-hidden="true" />}
      <span>{kind === "draft" ? "Draf AI" : "Nilai"}</span>
      <span className="font-bold">
        {formatScore(value)}
        {max !== undefined && <span className="font-medium opacity-80">/{formatScore(max)}</span>}
      </span>
    </Badge>
  );
}
