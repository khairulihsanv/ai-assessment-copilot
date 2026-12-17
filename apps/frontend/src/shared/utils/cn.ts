import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Skala tipe kustom dari globals.css (--text-*). Tanpa ini tailwind-merge
// menganggap `text-small` sebagai warna dan membuangnya bila ada `text-primary`.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["caption", "small", "body", "lead", "section", "page", "display"],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
