// Frontend modules import CSS modules; next declares their types (apps/frontend gets them from next-env.d.ts).
/// <reference types="next" />
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));

import {
  CreateAssignmentForm,
  rubricSelectItems,
  SUBMISSION_TYPE_ITEMS,
} from "@/components/features/create-assignment-form";
import { Select, SelectTrigger, SelectValue } from "@/components/ui/select";

const rubrics = [
  {
    id: "ce3c98adf48414c33acf8b7ef",
    title: "Rubrik Esai Argumentatif",
    criteria: [
      { id: "k1", label: "Argumen", weight: 60, maxScore: 100 },
      { id: "k2", label: "Bahasa", weight: 40, maxScore: 100 },
    ],
  },
];

/** Text shown inside each Select trigger, in document order. */
function triggerValues(html: string): string[] {
  return [...html.matchAll(/data-slot="select-value"[^>]*>(.*?)<\/span>/g)].map((m) =>
    m[1].replace(/<[^>]+>/g, "").replace(/<!-- -->/g, ""),
  );
}

describe("CreateAssignmentForm select triggers", () => {
  it("shows labels instead of raw values", () => {
    const html = renderToStaticMarkup(
      createElement(CreateAssignmentForm, { classId: "c1", className: "Kelas A", rubrics }),
    );
    expect(triggerValues(html)).toEqual(["Teks atau file", "Tanpa rubrik"]);
    expect(html).not.toMatch(/data-slot="select-value"[^>]*>(ANY|none)</);
  });

  it("maps every submission type to a readable label", () => {
    expect(SUBMISSION_TYPE_ITEMS).toEqual([
      { value: "ANY", label: "Teks atau file" },
      { value: "PDF", label: "PDF (.pdf)" },
      { value: "DOCX", label: "Word (.docx)" },
      { value: "TEXT", label: "Teks langsung" },
    ]);
  });

  it("labels a chosen rubric by its title, never by its id", () => {
    expect(rubricSelectItems(rubrics)).toEqual([
      { value: "none", label: "Tanpa rubrik" },
      { value: "ce3c98adf48414c33acf8b7ef", label: "Rubrik Esai Argumentatif (2 kriteria)" },
    ]);
  });

  it("renders the chosen rubric's title in the trigger", () => {
    const html = renderToStaticMarkup(
      createElement(
        Select,
        { items: rubricSelectItems(rubrics), value: "ce3c98adf48414c33acf8b7ef" },
        createElement(SelectTrigger, null, createElement(SelectValue)),
      ),
    );
    expect(triggerValues(html)).toEqual(["Rubrik Esai Argumentatif (2 kriteria)"]);
  });
});
