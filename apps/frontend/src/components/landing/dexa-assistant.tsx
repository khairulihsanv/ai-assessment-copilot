"use client";

import { X } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { answerHelpQuestion, cn } from "@/shared/utils";
import { OwlMascot, type OwlMood } from "./owl-mascot";

export type SupportContact = { whatsapp?: string; email?: string };

type Message =
  | { id: number; from: "me"; text: string }
  | { id: number; from: "bot"; text: string; source?: string; contactAdmin?: string };

const QUICK_TOPICS = [
  "Cara gabung kelas",
  "Kumpulkan lewat foto",
  "Apa itu draf AI?",
  "Kenapa nilai saya 60?",
  "Lupa kata sandi",
];

const GREETING: Message = {
  id: 0,
  from: "bot",
  text: "Halo, saya Asisten Dexa. Tanyakan cara memakai Dexa. Soal nilai, hubungi dosen pengampu. Soal akun, saya sambungkan ke admin sistem.",
};

// Short pause before a guide answer, so the reader sees the question land first. Grade and
// account replies are immediate: they are fixed messages.
const THINK_MS = 450;

/*
 * Asisten Dexa: a "Tanya aku" bubble next to the owl; clicking either opens the chat above it.
 * Answers come from the static guide in the browser (no server call, no user data).
 */
export function DexaAssistant({ contact }: { contact: SupportContact }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([GREETING]);
  const [draft, setDraft] = useState("");
  const [thinking, setThinking] = useState(false);
  const [mood, setMood] = useState<OwlMood>("idle");
  const nextId = useRef(1);
  const timer = useRef<number | undefined>(undefined);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const owlButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll whenever the log grows
  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages, thinking]);

  const close = () => {
    setOpen(false);
    owlButtonRef.current?.focus();
  };

  const ask = (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    const answer = answerHelpQuestion(text);
    const id = () => nextId.current++;
    window.clearTimeout(timer.current);
    setDraft("");
    setMessages((m) => [...m, { id: id(), from: "me", text }]);

    if (answer.kind === "grade") {
      setThinking(false);
      setMood("idle");
      setMessages((m) => [...m, { id: id(), from: "bot", text: answer.text }]);
      return;
    }
    if (answer.kind === "account") {
      setThinking(false);
      setMood("pointing");
      setMessages((m) => [...m, { id: id(), from: "bot", text: answer.text, contactAdmin: text }]);
      return;
    }

    setThinking(true);
    setMood("thinking");
    timer.current = window.setTimeout(() => {
      setThinking(false);
      if (answer.kind === "guide") {
        setMood("idle");
        setMessages((m) => [
          ...m,
          { id: id(), from: "bot", text: answer.text, source: answer.source },
        ]);
      } else {
        setMood("pointing");
        setMessages((m) => [
          ...m,
          { id: id(), from: "bot", text: answer.text, contactAdmin: text },
        ]);
      }
    }, THINK_MS);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    ask(draft);
  };

  const moodText =
    mood === "thinking"
      ? "Sedang mencari di panduan…"
      : mood === "pointing"
        ? "Saya arahkan ke admin sistem"
        : "Siap membantu";

  return (
    <>
      {open && (
        <section
          id="asisten-dexa"
          aria-label="Asisten Dexa"
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
          }}
          className="assistant-pop fixed right-4 bottom-24 sm:bottom-36 z-40 flex max-h-[calc(100dvh-11rem)] w-[22.5rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xl"
        >
          <header className="flex items-center gap-3 border-b border-primary/15 bg-primary/[0.07] py-2 pr-2 pl-4">
            <div className="min-w-0 flex-1">
              <h2 className="font-heading font-bold">Asisten Dexa</h2>
              <p className="text-small text-muted-foreground">{moodText}</p>
            </div>
            <button
              type="button"
              onClick={close}
              aria-label="Tutup Asisten Dexa"
              className="flex size-11 items-center justify-center rounded-lg hover:bg-muted"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </header>

          <div
            ref={logRef}
            role="log"
            aria-live="polite"
            className="flex min-h-20 flex-1 flex-col gap-2.5 overflow-y-auto p-3"
          >
            {messages.map((m) => (
              <div
                key={m.id}
                className={cn(
                  "flex flex-col gap-1.5",
                  m.from === "me" ? "items-end" : "items-start",
                )}
              >
                <p
                  className={cn(
                    "max-w-[85%] rounded-xl px-3 py-2.5 text-small leading-relaxed",
                    m.from === "me" ? "bg-primary text-primary-foreground" : "bg-muted",
                  )}
                >
                  {m.text}
                </p>
                {m.from === "bot" && m.source && (
                  <span className="text-caption text-muted-foreground">Sumber: {m.source}</span>
                )}
                {m.from === "bot" && m.contactAdmin !== undefined && (
                  <ContactAdmin contact={contact} question={m.contactAdmin} />
                )}
              </div>
            ))}
            {thinking && (
              <div className="assistant-dots self-start rounded-xl bg-muted px-3.5 py-2">
                <span className="sr-only">Asisten sedang mencari jawaban</span>
                <span aria-hidden="true">•</span>
                <span aria-hidden="true">•</span>
                <span aria-hidden="true">•</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5 px-3 pb-2">
            {QUICK_TOPICS.map((topic) => (
              <button
                key={topic}
                type="button"
                onClick={() => ask(topic)}
                className="min-h-9 rounded-full border border-border bg-card px-3 text-caption hover:border-primary hover:text-primary"
              >
                {topic}
              </button>
            ))}
          </div>
          <form onSubmit={onSubmit} className="flex gap-2 border-t border-border p-3">
            <label htmlFor="tanya-dexa" className="sr-only">
              Tulis pertanyaan
            </label>
            <input
              ref={inputRef}
              id="tanya-dexa"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Tulis pertanyaan…"
              autoComplete="off"
              maxLength={300}
              className="min-h-11 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-body"
            />
            <button
              type="submit"
              className="min-h-11 rounded-lg bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary/90"
            >
              Kirim
            </button>
          </form>
        </section>
      )}

      <div className="fixed right-4 bottom-4 z-40 flex items-end gap-1.5">
        {!open && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="assistant-pop assistant-bubble relative mb-16 hidden sm:flex min-h-11 flex-col rounded-2xl border border-primary/20 bg-card px-3.5 py-2.5 text-left shadow-lg"
          >
            <span className="font-heading font-bold text-primary">Tanya aku</span>
            <span className="text-caption text-muted-foreground">Soal cara pakai Dexa</span>
          </button>
        )}
        <button
          ref={owlButtonRef}
          type="button"
          onClick={() => (open ? close() : setOpen(true))}
          aria-label={open ? "Tutup Asisten Dexa" : "Buka Asisten Dexa"}
          aria-expanded={open}
          aria-controls={open ? "asisten-dexa" : undefined}
          className="assistant-owl flex size-20 items-center justify-center rounded-full sm:size-28"
        >
          <OwlMascot mood={mood} />
        </button>
      </div>
    </>
  );
}

function ContactAdmin({ contact, question }: { contact: SupportContact; question: string }) {
  const message = `Halo admin Dexa, saya butuh bantuan: ${question}`;
  const links = [
    contact.whatsapp && {
      label: "Hubungi admin lewat WhatsApp",
      href: `https://wa.me/${contact.whatsapp}?text=${encodeURIComponent(message)}`,
    },
    contact.email && {
      label: "Kirim email ke admin",
      href: `mailto:${contact.email}?subject=${encodeURIComponent("Bantuan Dexa")}&body=${encodeURIComponent(message)}`,
    },
  ].filter((link): link is { label: string; href: string } => Boolean(link));

  if (links.length === 0) {
    return (
      <span className="text-caption text-muted-foreground">Hubungi admin sistem kampus Anda.</span>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      {links.map((link) => (
        <a
          key={link.href}
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          className="flex min-h-11 items-center rounded-lg bg-primary px-3.5 text-small font-semibold text-primary-foreground hover:bg-primary/90"
        >
          {link.label}
        </a>
      ))}
    </div>
  );
}
