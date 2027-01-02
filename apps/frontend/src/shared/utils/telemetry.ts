export interface ClientErrorReport {
  route: string;
  errorType: string;
  message: string;
  requestId?: string;
  severity?: "WARNING" | "ERROR" | "CRITICAL";
  httpStatus?: number;
  source?: "FRONTEND_CLIENT" | "FRONTEND_BFF";
  meta?: {
    browser?: string;
    viewport?: string;
    component?: string;
    digest?: string;
    backendStatus?: number;
    method?: string;
  };
}

const reportedKeys = new Set<string>();
const MAX_REPORTED_KEYS = 50;

/**
 * Sends a sanitized client error report to the backend via the BFF.
 * Fire-and-forget: never throws and deduplicates repeats within the same browser session.
 */
export function reportClientError(report: ClientErrorReport): void {
  if (typeof window === "undefined") return;
  const route = (report.route || window.location.pathname || "/").slice(0, 256);
  const errorType = (report.errorType || "ClientError").slice(0, 120);
  const message = (report.message || "Terjadi kesalahan tidak terduga.").slice(0, 1000);
  const dedupKey = `${report.source ?? "FRONTEND_CLIENT"}|${route}|${errorType}|${message}`;

  if (reportedKeys.has(dedupKey)) return;
  if (reportedKeys.size >= MAX_REPORTED_KEYS) {
    reportedKeys.clear();
  }
  reportedKeys.add(dedupKey);

  const payload: ClientErrorReport = {
    source: report.source ?? "FRONTEND_CLIENT",
    severity: report.severity ?? "ERROR",
    requestId: report.requestId,
    route,
    httpStatus: report.httpStatus,
    errorType,
    message,
    meta: {
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      browser: navigator.userAgent.slice(0, 180),
      ...report.meta,
    },
  };

  void fetch("/api/telemetry/client-error", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {
    // Telemetry must never break the error screen.
  });
}
