"use client";

import { AlertTriangle, CheckCircle2, KeyRound, Loader2, ShieldAlert, XCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getErrorMessage } from "@/shared/utils/api-error";

type Effective = {
  provider: string;
  model: string;
  timeoutSeconds: number;
  maxPromptTokens: number | null;
  maxRetries: number;
  reasoningEffort: string;
  enabled: boolean;
  fallbackEnabled: boolean;
  fallbackModel: string;
  inputCostPerMtok: number | null;
  outputCostPerMtok: number | null;
  external: boolean;
};

type Overrides = {
  provider: string | null;
  model: string | null;
  timeout_seconds: number | null;
  max_prompt_tokens: number | null;
  max_retries: number | null;
  reasoning_effort: string | null;
  enabled: boolean | null;
  fallback_enabled: boolean | null;
  fallback_model: string | null;
  input_cost_per_mtok: number | null;
  output_cost_per_mtok: number | null;
};

type UseCaseSettings = {
  useCase: string;
  label: string;
  providers: { id: string; external: boolean; keyInstalled: boolean }[];
  externalWarning: string;
  effective: Effective;
  environment: Effective;
  overrides: Overrides;
  supportsReasoningEffort: boolean;
  supportsFallback: boolean;
  anonymizesStudentData: boolean;
};

type UsageRow = {
  useCase: string;
  provider: string;
  model: string;
  calls: number;
  failedCalls: number;
  promptTokens: number;
  completionTokens: number;
  estimatedCost: number | null;
};

type AuditEntry = {
  id: string;
  useCase: string;
  changedBy: string;
  changedAt: string;
  changes: Record<string, { old: unknown; new: unknown }>;
};

type TestResult = {
  ok: boolean;
  latencyMs: number | null;
  error: string | null;
  provider: string;
  model: string;
};

const API = "/api/admin/ai";
const fieldClass =
  "h-10 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

const numberOrNull = (value: string) => (value.trim() === "" ? null : Number(value));
const textOrNull = (value: string) => (value.trim() === "" ? null : value.trim());
const show = (value: unknown) =>
  value === null || value === undefined ? "bawaan env" : String(value);

export function AdminAiSettings() {
  const [settings, setSettings] = useState<UseCaseSettings[] | null>(null);
  const [usage, setUsage] = useState<UsageRow[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, u, a] = await Promise.all([
        fetch(`${API}/settings`, { cache: "no-store" }),
        fetch(`${API}/usage?days=30`, { cache: "no-store" }),
        fetch(`${API}/audit?limit=30`, { cache: "no-store" }),
      ]);
      const sData = await s.json();
      if (!s.ok) throw new Error(getErrorMessage(sData, "Pengaturan AI tidak dapat dimuat."));
      setSettings(sData.useCases);
      if (u.ok) setUsage((await u.json()).rows);
      if (a.ok) setAudit((await a.json()).entries);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Pengaturan AI tidak dapat dimuat.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (error && !settings) {
    return (
      <p
        role="alert"
        className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm"
      >
        {error}
      </p>
    );
  }
  if (!settings) {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="animate-spin" size={16} aria-hidden="true" /> Memuat pengaturan…
      </p>
    );
  }

  return (
    <div className="space-y-8">
      {settings.map((uc) => (
        <UseCaseCard key={uc.useCase} data={uc} onSaved={load} />
      ))}
      <UsageSection rows={usage} />
      <AuditSection entries={audit} />
    </div>
  );
}

function UseCaseCard({ data, onSaved }: { data: UseCaseSettings; onSaved: () => Promise<void> }) {
  const o = data.overrides;
  const [provider, setProvider] = useState(o.provider ?? "");
  const [model, setModel] = useState(o.model ?? "");
  const [timeout, setTimeoutValue] = useState(o.timeout_seconds?.toString() ?? "");
  const [maxTokens, setMaxTokens] = useState(o.max_prompt_tokens?.toString() ?? "");
  const [retries, setRetries] = useState(o.max_retries?.toString() ?? "");
  const [effort, setEffort] = useState(o.reasoning_effort ?? "");
  const [enabled, setEnabled] = useState(o.enabled === null ? "" : o.enabled ? "on" : "off");
  const [fallbackOn, setFallbackOn] = useState(o.fallback_enabled === true);
  const [fallbackModel, setFallbackModel] = useState(o.fallback_model ?? "");
  const [inCost, setInCost] = useState(o.input_cost_per_mtok?.toString() ?? "");
  const [outCost, setOutCost] = useState(o.output_cost_per_mtok?.toString() ?? "");
  const [busy, setBusy] = useState<"save" | "reset" | "test" | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [test, setTest] = useState<TestResult | null>(null);

  const id = (name: string) => `${data.useCase}-${name}`;
  const chosenProvider = provider || data.environment.provider;
  const external = data.providers.find((p) => p.id === chosenProvider)?.external ?? false;
  const env = data.environment;

  async function save() {
    setBusy("save");
    setMessage(null);
    const res = await fetch(`${API}/settings/${data.useCase}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: textOrNull(provider),
        model: textOrNull(model),
        timeout_seconds: numberOrNull(timeout),
        max_prompt_tokens: numberOrNull(maxTokens),
        max_retries: numberOrNull(retries),
        reasoning_effort: effort === "" ? null : effort === "none" ? "" : effort,
        enabled: enabled === "" ? null : enabled === "on",
        fallback_enabled: data.supportsFallback && fallbackOn ? true : null,
        fallback_model: data.supportsFallback ? textOrNull(fallbackModel) : null,
        input_cost_per_mtok: numberOrNull(inCost),
        output_cost_per_mtok: numberOrNull(outCost),
      }),
    }).catch(() => null);
    const body = await res?.json().catch(() => ({}));
    if (res?.ok) {
      setMessage({
        kind: "ok",
        text: body.changed?.length ? "Tersimpan. Berlaku tanpa restart." : "Tidak ada perubahan.",
      });
      await onSaved();
    } else {
      setMessage({ kind: "error", text: getErrorMessage(body, "Gagal menyimpan.") });
    }
    setBusy(null);
  }

  async function reset() {
    if (!confirm("Kembalikan semua pengaturan use case ini ke nilai bawaan environment?")) return;
    setBusy("reset");
    const res = await fetch(`${API}/settings/${data.useCase}`, { method: "DELETE" }).catch(
      () => null,
    );
    if (res?.ok) {
      setProvider("");
      setModel("");
      setTimeoutValue("");
      setMaxTokens("");
      setRetries("");
      setEffort("");
      setEnabled("");
      setFallbackOn(false);
      setFallbackModel("");
      setInCost("");
      setOutCost("");
      setMessage({ kind: "ok", text: "Dikembalikan ke bawaan environment." });
      await onSaved();
    } else {
      setMessage({ kind: "error", text: "Gagal mengembalikan pengaturan." });
    }
    setBusy(null);
  }

  async function runTest() {
    setBusy("test");
    setTest(null);
    const res = await fetch(`${API}/settings/${data.useCase}/test`, { method: "POST" }).catch(
      () => null,
    );
    const body = await res?.json().catch(() => null);
    setTest(
      res?.ok && body
        ? body
        : {
            ok: false,
            latencyMs: null,
            error: getErrorMessage(body, "Tes koneksi gagal dijalankan."),
            provider: data.effective.provider,
            model: data.effective.model,
          },
    );
    setBusy(null);
  }

  return (
    <section
      aria-labelledby={id("title")}
      className="space-y-5 rounded-xl border border-border bg-card p-5 sm:p-6"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id={id("title")} className="text-lg font-semibold text-foreground">
            {data.label}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Berlaku sekarang: <strong>{data.effective.provider}</strong> / {data.effective.model}
            {data.effective.enabled ? "" : " (dinonaktifkan)"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {data.providers.map((p) => (
            <Badge key={p.id} variant={p.keyInstalled ? "secondary" : "outline"}>
              <KeyRound size={12} aria-hidden="true" />
              {p.id}:{" "}
              {p.id === "ollama"
                ? "lokal"
                : p.keyInstalled
                  ? "kunci terpasang: ya"
                  : "kunci terpasang: tidak"}
            </Badge>
          ))}
        </div>
      </header>

      {external && (
        <div
          role="alert"
          className="flex gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
        >
          <ShieldAlert className="mt-0.5 shrink-0" size={18} aria-hidden="true" />
          <p>
            <strong>Provider di luar server.</strong> {data.externalWarning}
          </p>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={id("provider")}>Provider</Label>
          <select
            id={id("provider")}
            className={fieldClass}
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
          >
            <option value="">Bawaan env ({env.provider})</option>
            {data.providers.map((p) => (
              <option key={p.id} value={p.id} disabled={p.external && !p.keyInstalled}>
                {p.id}
                {p.external ? " (di luar server)" : " (lokal)"}
                {p.external && !p.keyInstalled ? " — kunci belum terpasang" : ""}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id("model")}>Model</Label>
          <Input
            id={id("model")}
            value={model}
            placeholder={`Bawaan env: ${env.model}`}
            onChange={(e) => setModel(e.target.value)}
            autoComplete="off"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id("enabled")}>Status</Label>
          <select
            id={id("enabled")}
            className={fieldClass}
            value={enabled}
            onChange={(e) => setEnabled(e.target.value)}
          >
            <option value="">Bawaan env ({env.enabled ? "aktif" : "nonaktif"})</option>
            <option value="on">Aktif</option>
            <option value="off">Nonaktif</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id("timeout")}>Timeout (detik)</Label>
          <Input
            id={id("timeout")}
            type="number"
            min={5}
            max={3600}
            value={timeout}
            placeholder={`Bawaan env: ${env.timeoutSeconds}`}
            onChange={(e) => setTimeoutValue(e.target.value)}
          />
        </div>
        {data.useCase === "GRADING" && (
          <div className="space-y-1.5">
            <Label htmlFor={id("tokens")}>Batas token prompt (0 = tanpa batas)</Label>
            <Input
              id={id("tokens")}
              type="number"
              min={0}
              value={maxTokens}
              placeholder={`Bawaan: ${env.maxPromptTokens ?? "otomatis per provider"}`}
              onChange={(e) => setMaxTokens(e.target.value)}
            />
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor={id("retries")}>Ulang maksimal saat gagal</Label>
          <Input
            id={id("retries")}
            type="number"
            min={0}
            max={5}
            value={retries}
            placeholder={`Bawaan env: ${env.maxRetries}`}
            onChange={(e) => setRetries(e.target.value)}
          />
        </div>
        {data.supportsReasoningEffort && (
          <div className="space-y-1.5">
            <Label htmlFor={id("effort")}>Reasoning effort (Groq)</Label>
            <select
              id={id("effort")}
              className={fieldClass}
              value={effort}
              onChange={(e) => setEffort(e.target.value)}
            >
              <option value="">Bawaan env ({env.reasoningEffort || "kosong"})</option>
              <option value="none">Tidak dikirim</option>
              <option value="low">low</option>
              <option value="medium">medium</option>
              <option value="high">high</option>
            </select>
          </div>
        )}
      </div>

      {data.supportsFallback && (
        <fieldset className="space-y-3 rounded-lg border border-border p-4">
          <legend className="px-1 text-sm font-medium">Model cadangan (provider yang sama)</legend>
          <p className="text-xs text-muted-foreground">
            Bila model utama gagal, satu kali percobaan dengan model lain dari provider yang sama.
            Tidak pernah berpindah ke provider lain. Nonaktif kecuali Anda mengaktifkannya.
          </p>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={fallbackOn}
              onChange={(e) => setFallbackOn(e.target.checked)}
              className="h-4 w-4"
            />
            Aktifkan model cadangan
          </label>
          <div className="space-y-1.5">
            <Label htmlFor={id("fallback")}>Nama model cadangan</Label>
            <Input
              id={id("fallback")}
              value={fallbackModel}
              disabled={!fallbackOn}
              onChange={(e) => setFallbackModel(e.target.value)}
              autoComplete="off"
            />
          </div>
        </fieldset>
      )}

      <fieldset className="space-y-3 rounded-lg border border-border p-4">
        <legend className="px-1 text-sm font-medium">Tarif untuk perkiraan biaya (opsional)</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={id("incost")}>Harga input per 1 juta token</Label>
            <Input
              id={id("incost")}
              type="number"
              min={0}
              step="any"
              value={inCost}
              onChange={(e) => setInCost(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={id("outcost")}>Harga output per 1 juta token</Label>
            <Input
              id={id("outcost")}
              type="number"
              min={0}
              step="any"
              value={outCost}
              onChange={(e) => setOutCost(e.target.value)}
            />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Satuan mata uang bebas (isi sesuai tarif provider). Angka ini hanya perkiraan dan dipakai
          untuk seluruh model use case ini.
        </p>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={save} disabled={busy !== null} className="min-h-11">
          {busy === "save" ? (
            <Loader2 className="animate-spin" size={16} aria-hidden="true" />
          ) : null}
          Simpan
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={runTest}
          disabled={busy !== null}
          className="min-h-11"
        >
          {busy === "test" ? (
            <Loader2 className="animate-spin" size={16} aria-hidden="true" />
          ) : null}
          Tes koneksi
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={reset}
          disabled={busy !== null}
          className="min-h-11"
        >
          Kembalikan ke bawaan
        </Button>
      </div>

      <div aria-live="polite" className="space-y-2 text-sm">
        {message && (
          <p
            className={message.kind === "ok" ? "text-foreground" : "text-destructive"}
            role={message.kind === "error" ? "alert" : undefined}
          >
            {message.text}
          </p>
        )}
        {test && (
          <p
            className={`flex items-start gap-2 rounded-lg border p-3 ${test.ok ? "border-emerald-500/40 bg-emerald-500/10" : "border-destructive/40 bg-destructive/10"}`}
          >
            {test.ok ? (
              <CheckCircle2 className="mt-0.5 shrink-0" size={16} aria-hidden="true" />
            ) : (
              <XCircle className="mt-0.5 shrink-0" size={16} aria-hidden="true" />
            )}
            <span>
              {test.provider} / {test.model}:{" "}
              {test.ok ? `berhasil dalam ${test.latencyMs} ms` : `gagal. ${test.error ?? ""}`}
            </span>
          </p>
        )}
      </div>
    </section>
  );
}

function UsageSection({ rows }: { rows: UsageRow[] }) {
  return (
    <section
      aria-labelledby="usage-title"
      className="space-y-3 rounded-xl border border-border bg-card p-5 sm:p-6"
    >
      <h2 id="usage-title" className="text-lg font-semibold">
        Pemakaian 30 hari terakhir
      </h2>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada pemakaian AI tercatat.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <caption className="sr-only">Jumlah panggilan dan token per use case dan model</caption>
            <thead className="text-xs uppercase text-muted-foreground">
              <tr>
                <th scope="col" className="py-2 pr-3">
                  Use case
                </th>
                <th scope="col" className="py-2 pr-3">
                  Model
                </th>
                <th scope="col" className="py-2 pr-3 text-right">
                  Panggilan
                </th>
                <th scope="col" className="py-2 pr-3 text-right">
                  Gagal
                </th>
                <th scope="col" className="py-2 pr-3 text-right">
                  Token input
                </th>
                <th scope="col" className="py-2 pr-3 text-right">
                  Token output
                </th>
                <th scope="col" className="py-2 text-right">
                  Perkiraan biaya
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={`${r.useCase}-${r.provider}-${r.model}`}
                  className="border-t border-border"
                >
                  <td className="py-2 pr-3">{r.useCase}</td>
                  <td className="py-2 pr-3">
                    {r.provider} / {r.model}
                  </td>
                  <td className="py-2 pr-3 text-right">{r.calls}</td>
                  <td className="py-2 pr-3 text-right">{r.failedCalls}</td>
                  <td className="py-2 pr-3 text-right">{r.promptTokens.toLocaleString("id-ID")}</td>
                  <td className="py-2 pr-3 text-right">
                    {r.completionTokens.toLocaleString("id-ID")}
                  </td>
                  <td className="py-2 text-right">
                    {r.estimatedCost === null
                      ? "tarif belum diisi"
                      : r.estimatedCost.toLocaleString("id-ID")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
        Ollama lokal melaporkan token dari model; embedding hanya dihitung jumlah panggilannya.
      </p>
    </section>
  );
}

function AuditSection({ entries }: { entries: AuditEntry[] }) {
  return (
    <section
      aria-labelledby="audit-title"
      className="space-y-3 rounded-xl border border-border bg-card p-5 sm:p-6"
    >
      <h2 id="audit-title" className="text-lg font-semibold">
        Riwayat perubahan
      </h2>
      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada perubahan.</p>
      ) : (
        <ul className="space-y-3 text-sm">
          {entries.map((entry) => (
            <li key={entry.id} className="border-t border-border pt-3 first:border-t-0 first:pt-0">
              <p>
                <strong>{entry.changedBy}</strong> mengubah {entry.useCase} pada{" "}
                <time dateTime={entry.changedAt}>
                  {new Date(entry.changedAt).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}
                </time>
              </p>
              <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                {Object.entries(entry.changes).map(([field, change]) => (
                  <li key={field}>
                    {field}: {show(change.old)} → {show(change.new)}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
