import { expect, test } from "vitest";
import { DOCUMENT_FORMATS, documentExtensions } from "./submission-format";

test("format bebas menerima ketiga dokumen, sedangkan tugas khusus hanya menerima satu", () => {
  expect(documentExtensions("ANY")).toEqual([".pdf", ".docx", ".pptx"]);
  for (const kind of DOCUMENT_FORMATS)
    expect(documentExtensions(kind)).toEqual([`.${kind.toLowerCase()}`]);
  expect(documentExtensions("TEXT")).toEqual([]);
  expect(documentExtensions("SCAN")).toEqual([]);
});
