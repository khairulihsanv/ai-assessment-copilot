import type { CreateAssignmentInput } from "@dexa/contracts";

export type SubmissionFormat = CreateAssignmentInput["submissionType"];

export const FORMAT_LABEL: Record<SubmissionFormat, string> = {
  ANY: "Teks atau file",
  TEXT: "Teks",
  PDF: "PDF",
  DOCX: "Word",
  PPTX: "PowerPoint",
  SCAN: "Scan atau foto",
};

export const DOCUMENT_FORMATS = [
  "PDF",
  "DOCX",
  "PPTX",
] as const satisfies readonly SubmissionFormat[];

export function documentExtensions(format: SubmissionFormat) {
  return DOCUMENT_FORMATS.filter((kind) => format === "ANY" || format === kind).map(
    (kind) => `.${kind.toLowerCase()}`,
  );
}
