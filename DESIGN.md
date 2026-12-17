# Dexa Assessment — design

Updated 13 December 2026 (Session 6). This replaces the "warm, illustrated workspace" direction from 4 November 2026. The PRD remains the functional baseline. Tokens and components are documented in `docs/design/DESIGN_SYSTEM.md`. The audit behind this change is in `docs/design/UI_UX_AUDIT.md`.

## Direction
Behind login, Dexa is a calm, information-dense workspace for lecturers who grade many answers a day, and for students who mostly need to know what is due and what was graded. The data is the interface: tables, clear status and short labels. There are no illustrations, gradients or decorative cards. Panels are separated by 1 px borders. Shadows are reserved for floating layers. The Dexa name, the "Mata Centang" owl mark, the brand greens and Indonesian copy stay.

## Draft versus decision
This is the most important visual rule. An AI suggestion is a draft: amber, dashed border, labelled "Draf AI". A grade the lecturer released is a decision: solid brand green, labelled "Nilai". Neither style is used for anything else, so the two can never be confused. Scores are formatted with `formatScore` (at most two decimals, Indonesian format). Raw floats are never shown.

## One palette
Landing, auth and workspace share one palette. `app/globals.css` owns the tokens for light and dark. Use the semantic utilities, never raw Tailwind colours. The brand green is #03633e. Bright green #00c86d is for highlights only, because it fails contrast as text. Status colours (`success`, `warning`, `danger`) and the `draft`/`decision` pair carry meaning only. Every text pair meets 4.5:1 and every non-text pair meets 3:1 in both themes (table in DESIGN_SYSTEM.md). Keyboard focus is a 2 px green ring (`--ring`).

Plus Jakarta Sans is the workspace face, loaded only behind login. The type scale is `text-caption` … `text-display`. The workspace radius is `--radius: 0.5rem`, with panels at 12 px. Labels are sentence case, with no all-caps eyebrows.

## Navigation and behavior
Every role gets the same frame:
- At 1280 px and wider: a labelled 232 px sidebar, with the account and logout at the bottom.
- At 1024–1279 px: an 80 px icon rail with captions.
- Below 1024 px: a native `<dialog>` drawer.

A 56 px top bar holds a breadcrumb that knows every route, the theme toggle and (below 1280 px) the account. Only the menu items differ by role. There are no pretend search or notification actions. The default theme is light, and a saved preference is respected.

Moving between pages must feel immediate: the pressed menu item reacts at once (`useLinkStatus`). There is deliberately no route-level `loading.tsx`, because React holds a skeleton for at least 300 ms. Target under 200 ms normally and under 1 s on a slow phone connection. AI drafts run in the background with visible, announced progress.

## Home pages
- **Lecturer:** a summary strip, then a "Perlu dinilai" table (student, task and class, time, draft state, review action). The class list and AI service status sit alongside. An answer to grade is one click from home.
- **Student:** a task list with an explicit status for each task (Belum dikumpulkan / Lewat tenggat / Terkumpul / Dinilai) and its deadline, then recent released grades and the student's classes with the join-class form. On a phone the list reads top to bottom with one action per task.

## Public and auth screens
These keep their own layout by request of the product owner, on the same palette. The landing page keeps its expressive design (`landing.css`). Login and register are locked to the viewport on desktop, with the Dexa owl mascot (`components/auth/auth-illustration.tsx`). Restyling them comes last in the Session 6 order, after approval. Honesty rules below still apply.

## Honesty and content
Public workflow examples must be labelled as illustrations. AI suggestions are drafts; only lecturer-released grades are final. If the AI model fails, the draft fails and the lecturer grades manually. There is no substitute score. Never imply RAG is fully implemented or promise zero hallucinations. Empty states name the next real action. A failed data fetch shows an error, never an empty list. There are no placeholder SSO buttons or nonfunctional controls.

## Responsive and accessibility
Layouts are checked at 1920, 1440, 1366, 1180, 768, 390 and 360 px with no horizontal overflow. Data lists are tables from 768 px and cards below. Touch targets are at least 44 px on coarse pointers. Use semantic `main`, `nav`, `table` and forms, persistent labels, visible focus, `aria-live` for AI and OCR progress, and reduced-motion support. Before/after screenshots are in `docs/design/screenshots/`.
