"use client";

import { useEffect, useRef } from "react";

export type OwlMood = "idle" | "thinking" | "pointing";

/*
 * The landing's owl, built from CSS 3D layers (no WebGL, no download): head and eyes turn
 * toward the pointer, it blinks, rocks while "thinking" and raises a wing when it points the
 * reader to the admin. Pointer tracking is skipped under prefers-reduced-motion and on touch
 * screens, and writes transforms directly (one rAF per frame) instead of re-rendering React.
 */
export function OwlMascot({ mood }: { mood: OwlMood }) {
  const turnRef = useRef<HTMLSpanElement>(null);
  const pupilsRef = useRef<(HTMLSpanElement | null)[]>([]);

  useEffect(() => {
    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!finePointer || reduced) return;

    let frame = 0;
    let last: PointerEvent | null = null;
    const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));

    const apply = () => {
      frame = 0;
      const turn = turnRef.current;
      if (!turn || !last) return;
      const box = turn.getBoundingClientRect();
      const dx = last.clientX - (box.left + box.width / 2);
      const dy = last.clientY - (box.top + box.height / 2);
      turn.style.transform = `rotateY(${clamp(dx / 18, 38)}deg) rotateX(${clamp(-dy / 22, 22)}deg)`;
      const pupil = `translate(${clamp(dx / 70, 5)}px, ${clamp(dy / 70, 5)}px)`;
      for (const p of pupilsRef.current) if (p) p.style.transform = pupil;
    };
    const onMove = (event: PointerEvent) => {
      last = event;
      if (!frame) frame = requestAnimationFrame(apply);
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <span aria-hidden="true" className={`owl owl--${mood}`}>
      <span ref={turnRef} className="owl-turn">
        <span className="owl-pose">
          <span className="owl-tuft owl-tuft--l" />
          <span className="owl-tuft owl-tuft--r" />
          <span className="owl-body" />
          <span className="owl-wing owl-wing--l" />
          <span className="owl-wing owl-wing--r" />
          <span className="owl-belly" />
          <span className="owl-face">
            {[0, 1].map((i) => (
              <span key={i} className="owl-eye">
                <span
                  ref={(el) => {
                    pupilsRef.current[i] = el;
                  }}
                  className="owl-pupil"
                />
                <span className="owl-lid" />
              </span>
            ))}
          </span>
          <span className="owl-beak" />
        </span>
      </span>
    </span>
  );
}
