# Kebersihan Repository — Sesi 5

Tanggal: 2026-12-13. History tidak ditulis ulang. Berkas yang dihapus dari tree tetap ada di history git.

Bukti "tidak dipakai" untuk setiap kandidat:
- `grep -rlw <nama>` di seluruh repo, kecuali `node_modules`, `.next`, `.git`.
- Untuk dependensi, pola `import ... from "<paket>"`, `require("<paket>")` dan `import("<paket>")` di `apps/frontend/src`, `tests`, `scripts`, `lib` dan `packages`.

## A. Sudah dikerjakan di sesi ini

| Item | Bukti | Tindakan |
|---|---|---|
| `.gitignore` memuat pola `storage/` tanpa jangkar | `git ls-files -ci --exclude-standard` menunjukkan `apps/frontend/src/server/storage/storage.ts` dan `apps/backend/src/storage/storage.ts` ter-track **tetapi diabaikan**: suntingan di folder kode bernama `storage/` tidak muncul di `git status` | Diganti `/storage/`, `apps/backend/storage/`, `apps/frontend/storage/` (folder data unggahan saja). Ditambah `.mypy_cache/`, `.ruff_cache/`, `*.log`, `/blob-report/`, `/playwright/.cache/` |
| `scratch/` (7 berkas, 40 KB) | Sudah ada di `.gitignore`, tetapi masih ter-track. Tidak ada kode yang merujuk (hanya `.gitleaks.toml` dan dokumen sejarah). **`scratch/test-speed.js` berisi kata sandi Neon (SEC-01)** | `git rm -r --cached scratch` — berkas lokal pemilik tetap ada di disk |
| `neon.ts` (root) | Mengimpor `@neon/config/v1`, yang tidak ada di `package.json` maupun `node_modules`; tidak dirujuk berkas lain | Dihapus |
| `apps/frontend/src/server/storage/storage.ts` | Tidak diimpor di mana pun (`grep "server/storage"` kosong). Penyimpanan berkas sekarang di backend | Dihapus |
| Dependensi frontend `next-auth`, `jszip`, `cn` | Tidak ada import di kode, tes atau skrip. `api/auth/[...nextauth]/route.ts` tidak memakai next-auth, hanya `@/server/auth/auth`. Tidak ada di bundle klien | `npm uninstall -w apps/frontend` (lockfile ikut diperbarui; `cn` tetap ada sebagai dependensi transitif `shadcn`) |
| 5 skrip diagnosis sekali pakai: `scripts/diagnosis_part2.js`, `inspect_enums.py`, `inspect_models.py`, `test-db-probe.ts`, `test-prisma-single.ts` | Tidak dirujuk kode, `package.json`, CI maupun dokumen. Isinya probe lokal dengan URL `localhost` atau dump enum | Dihapus |
| `.dockerignore` (konteks image frontend) | Image frontend tidak butuh `scratch/`, `prisma/`, `storage/`, log | Ditambahkan |
| `apps/backend/.dockerignore` | `tests/` dan berkas coverage ikut tersalin oleh `COPY . .` | `tests/`, `.coverage`, `htmlcov/`, `*.log` dikecualikan |

Pemeriksaan setelahnya:
- `npm audit --omit=dev`: 0 kerentanan.
- `tsc --noEmit`, biome, vitest, dan `next build` lulus (lihat `docs/testing/TEST_RESULTS.md`).

## Pembaruan 2026-12-20: B1–B5 selesai (disetujui pemilik)

### B1. Backend TypeScript lama — selesai

Dihapus: `apps/backend/src/` (32 berkas), `apps/backend/tsconfig.json`, `apps/backend/tests/classes.test.ts`, `tests/access-control.test.ts`, `tests/read-queries-contracts.test.ts`, `tests/mocks/empty.ts`, `scripts/test-ai-grading.ts`, alias `@huggingface/transformers` di `vitest.config.ts`, dan baris `.dockerignore` terkait. Vitest turun dari 106 ke 86 tes; yang hilang menguji kode mati. Aturan akses backend yang berjalan tetap dites di pytest.

### B2. Prisma — selesai

Prisma ternyata masih dipakai untuk data uji, jadi tidak bisa langsung dihapus. Penggantinya:
- `apps/backend/scripts/test_fixtures.py`: CLI kecil (`create`, `select`, `update`, `delete`, input JSON lewat stdin) di atas model SQLAlchemy backend. Hanya jalan pada `TEST_DATABASE_URL` lokal (host `localhost`/`127.0.0.1`/`postgres`) yang nama databasenya mengandung `test`.
- `scripts/test-fixtures.ts`: pembungkus TypeScript (`createRows`, `selectRows`, `updateRows`, `deleteRows`).
- Dipakai oleh `scripts/e2e-seed.ts`, `tests/e2e/05-dosen-dashboard.spec.ts`, `tests/authorization.integration.test.ts`, dan `scripts/verify-real-ai.ts`.

Dihapus: `prisma/` (skema, migrasi lama, seed), `scripts/verify-db-access.ts`, `scripts/test-db-server.ts`, `scripts/test-protocol-filter.ts`, `apps/backend/seed_e2e_fixtures.py`, dependensi `@prisma/client`, `prisma`, `bcryptjs`, `@types/bcryptjs`, `@electric-sql/pglite*`, dan langkah CI `npx prisma generate`.

Temuan saat port: tes integrasi otorisasi menangkap race condition pada rilis nilai. Dua `POST /submissions/{id}/finalize` bersamaan bisa menghasilkan dua GradeRevision RELEASED. Diperbaiki dengan mengunci baris submission (`SELECT … FOR UPDATE`) di `finalize_grade` dan `revert_finalize_grade`.

Bukti: pytest 343 lulus, mypy bersih, vitest 86 lulus, tes integrasi 12/12 (5 kali berturut-turut), `verify-real-ai --contract-only` PASS, E2E 31 lulus + 2 gagal yang sudah ada sebelumnya (tema pengaturan dan angka nol analitik di `05-dosen-dashboard.spec.ts`).

### B3. Ekstraksi teks dobel di frontend — selesai

`apps/frontend/src/server/ai/extract-text.ts` hanya diimpor oleh `tests/pdf-extraction.test.ts`; route `/api/extract-text` sudah meneruskan ke backend. Dihapus bersama tesnya, dependensi `mammoth`, `pdf-parse`, `@types/pdf-parse`, dan `serverExternalPackages` di `next.config.ts`. Ekstraksi PDF/DOCX tetap dites di pytest.

### B4. Skrip lama — selesai

Dicek dengan `grep` di seluruh repo: tujuh skrip berikut hanya disebut di dokumen lama, tidak di kode, `package.json`, maupun CI. Dihapus: `benchmark_ollama.js`, `diagnosis.js`, `ollama-smoke.ts`, `setup-wsl-postgres.sh`, `wsl-pg-proxy.ts`, `verify_persistence.py`, `verify_restore.py`. Yang tersisa di `scripts/` semuanya dipakai: harness E2E (`run-e2e-harness.ts`, `e2e-seed.ts`, `ai-stub-server.ts`, `test-fixtures.ts`), `verify-real-ai.ts`, `eval_ocr.py`, dan `smoke-flow.mjs`.

### B5. Dokumen — selesai

- `docs/01_…`, `02_…`, `03_…` diberi ekstensi `.md`.
- `PRD.md` lama dipindah ke `docs/archive/PRD_lama.md`; `PRD.md` di root kini hanya menunjuk ke `docs/02_PRD_Dexa_Assessment.md`.
- `docs/04_…`, `docs/05_…`, `docs/implementation/`, dan `docs/ollama_benchmark_report.md` dipindah ke `docs/archive/` (lihat `docs/archive/README.md`).
- `docs/dokumen-final/`, `PRODUCT.md`, dan `DESIGN.md` dipertahankan.

### Pemeriksaan CI diperluas

- Python di-format dengan `ruff format`; CI menjalankan `ruff check .` dan `ruff format --check .` untuk seluruh backend (kecuali `alembic/versions`) serta skrip Python di root.
- Biome memeriksa seluruh repo (`biome check .`, mengikuti `.gitignore`), dan `tsconfig.json` root (skrip + tes) ikut di-typecheck.

## B. Usulan — MENUNGGU PERSETUJUAN PEMILIK sebelum dihapus

Folder besar dan dokumen tidak dihapus tanpa izin. Urutan di bawah aman dikerjakan satu per satu, masing-masing satu PR.

### B6. Kerentanan dependensi dev

- `npm audit` (termasuk dev) melaporkan HIGH pada `@hono/node-server` dan `@modelcontextprotocol/sdk` (transitif dari CLI `shadcn`), serta `@vitest/mocker`. Sudah ada sebelum sesi ini.
- Tidak masuk produksi (`npm audit --omit=dev` = 0).
- **Usulan:** `npm audit fix` dalam PR terpisah, lalu jalankan ulang vitest dan E2E.

### B7. Setelah SEC-01 ditutup (kata sandi Neon sudah direset)

~~Hapus blok allowlist SEC-01 di `.gitleaks.toml`.~~ **Dibatalkan.** CI memindai seluruh history, yang tidak boleh ditulis ulang, jadi menghapus blok itu membuat job gitleaks selalu gagal. Setelah reset kata sandi (14 Desember 2026), blok itu dipertahankan dan keterangannya diperbarui.

## Cara menyetujui

Balas dengan nomor usulan yang disetujui, misalnya "B1 dan B3 boleh". Setiap usulan dikerjakan sebagai PR terpisah dengan bukti tes.

## 2027-01-02 - Pembersihan folder kerja

Gunakan folder di luar direktori proyek untuk worktree tambahan. Periksa `git worktree list` dan `git status -sb` sebelum membandingkan isi folder dengan branch PR.

Arsip implementasi lama dan spesifikasi landing awal dapat dibaca dengan `git show b6f1bc5:docs/archive/README.md` dan `git ls-tree -r --name-only b6f1bc5 docs/superpowers`. File sumber TypeScript yang tidak lagi diimpor dikeluarkan dari frontend. Validator tes menggunakan kontrak aplikasi dan aturan visibilitas nilai diuji melalui fungsi yang dipakai halaman tugas.
