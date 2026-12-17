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

## B. Usulan — MENUNGGU PERSETUJUAN PEMILIK sebelum dihapus

Folder besar dan dokumen tidak dihapus tanpa izin. Urutan di bawah aman dikerjakan satu per satu, masing-masing satu PR.

### B1. Backend TypeScript lama `apps/backend/src/` (32 berkas, 260 KB)

- **Status:** backend produksi adalah FastAPI (`apps/backend/app`). `apps/backend/package.json` hanya menjalankan Python.
- **Masih dirujuk oleh:**
  - `tests/access-control.test.ts` dan `tests/read-queries-contracts.test.ts`. Keduanya menguji backend lama ini, bukan yang berjalan. Aturan akses yang sebenarnya sudah dites di `apps/backend/tests/test_security_session5.py` (36 rute) dan `test_access_control.py`.
  - `scripts/test-ai-grading.ts`
  - alias `@huggingface/transformers` di `vitest.config.ts`
  - baris `src/` di `apps/backend/.dockerignore`
  - pengecualian `apps/backend/**` di `.dockerignore` root
- **Usulan:** hapus `apps/backend/src/`, kedua tes lama, `scripts/test-ai-grading.ts`, alias vitest dan baris `.dockerignore` terkait dalam satu PR. Jumlah tes vitest akan turun; itu bukan regresi karena yang dihapus menguji kode mati.

### B2. Prisma: `prisma/`, `@prisma/client`, `prisma`, `bcryptjs`

- **Status:** skema database dikelola Alembic. Prisma hanya dipakai untuk:
  - mengisi data E2E: `scripts/run-e2e-harness.ts` → `scripts/e2e-seed.ts`, dipakai `tests/e2e/*`
  - `tests/authorization.integration.test.ts`
  - skrip `verify-db-access.ts`, `verify-real-ai.ts`
  - langkah CI `npx prisma generate`
- **Risiko kalau langsung dihapus:** E2E dan tes integrasi berhenti jalan.
- **Usulan:**
  1. Pindahkan seed E2E ke Python. `apps/backend/seed_e2e_fixtures.py` sudah ada tetapi belum dipakai dan belum mencakup semua fixture `e2e-seed.ts`.
  2. Harness memanggil `python seed_e2e_fixtures.py`.
  3. Hapus `prisma/`, dependensi Prisma/`bcryptjs`, langkah CI dan skrip yang memakai Prisma.
  4. Kemudian hapus `seed_e2e_fixtures.py` lama atau ganti dengan versi baru.

### B3. Ekstraksi teks di frontend: `apps/frontend/src/server/ai/extract-text.ts` + `mammoth`, `pdf-parse`

- Route `/api/extract-text` sudah meneruskan ke backend (`forwardToBackend`). Berkas ini hanya diimpor oleh `tests/pdf-extraction.test.ts`.
- **Usulan:** hapus berkas, tesnya (ekstraksi PDF/DOCX sudah dites di backend), `mammoth`, `pdf-parse`, `@types/pdf-parse`, dan entri `pdf-parse`/`@napi-rs/canvas` di `serverExternalPackages`.

### B4. Skrip lain di `scripts/`

| Skrip | Status | Usulan |
|---|---|---|
| `benchmark_ollama.js`, `diagnosis.js`, `ollama-smoke.ts` | Hanya dirujuk `docs/ollama_benchmark_report.md` dan dokumen implementasi lama | Pindah ke `docs/archive/` atau hapus bersama laporan benchmark |
| `setup-wsl-postgres.sh`, `wsl-pg-proxy.ts`, `test-db-server.ts`, `test-protocol-filter.ts` | Alat dev WSL lama; disebut dokumen, tidak dipakai CI/`package.json` | Tanya pemilik: masih dipakai di Windows? |
| `verify_persistence.py`, `verify_restore.py` | Bukti backup/restore dan persistensi volume (bernilai untuk ops). Memakai `psycopg2` dengan URL lokal | **Pertahankan**; pindah ke `deploy/` dan rujuk dari `docs/devops/ROLLBACK.md` |
| `smoke-flow.mjs` | Dirujuk README | Pertahankan |

### B5. Dokumen yang tumpang-tindih

| Dokumen | Masalah | Usulan |
|---|---|---|
| `PRD.md` (root, "Fully Implemented & Deployed") vs `docs/02_PRD_Dexa_Assessment` (PRD revisi 1 Okt 2026) | Dua PRD dengan status berbeda; root mengklaim semua selesai | Jadikan `docs/02_PRD…` satu-satunya PRD; `PRD.md` diganti tautan atau dihapus |
| `docs/01_…`, `02_…`, `03_…` tanpa ekstensi | Markdown tanpa `.md`, tidak dirender GitHub | Ganti nama ke `.md` (`git mv`) |
| `docs/04_Panduan_Agent_Antigravity…`, `05_Prompt_Implementasi_Antigravity…` | Instruksi agent untuk tahap lama | Pindah ke `docs/archive/` |
| `docs/implementation/*` (11 berkas: status, rencana, catatan migrasi, hygiene lama) | Catatan sejarah; `repository-hygiene.md` dan `code-cleanup.md` digantikan dokumen ini | Pindah ke `docs/archive/implementation/` |
| `docs/dokumen-final/*.docx` + 11 PNG (3,7 MB) | Dokumen akademik final (BRD/SRS); biner besar | Pertahankan jika masih jadi acuan sidang; pertimbangkan Git LFS untuk versi berikutnya (tanpa menulis ulang history) |
| `PRODUCT.md`, `DESIGN.md` | Ringkasan produk/desain, masih dirujuk README | Pertahankan |

### B6. Kerentanan dependensi dev

- `npm audit` (termasuk dev) melaporkan HIGH pada `@hono/node-server` dan `@modelcontextprotocol/sdk` (transitif dari CLI `shadcn`), serta `@vitest/mocker`. Sudah ada sebelum sesi ini.
- Tidak masuk produksi (`npm audit --omit=dev` = 0).
- **Usulan:** `npm audit fix` dalam PR terpisah, lalu jalankan ulang vitest dan E2E.

### B7. Setelah SEC-01 ditutup (kata sandi Neon sudah direset)

~~Hapus blok allowlist SEC-01 di `.gitleaks.toml`.~~ **Dibatalkan.** CI memindai seluruh history, yang tidak boleh ditulis ulang, jadi menghapus blok itu membuat job gitleaks selalu gagal. Setelah reset kata sandi (14 Desember 2026), blok itu dipertahankan dan keterangannya diperbarui.

## Cara menyetujui

Balas dengan nomor usulan yang disetujui, misalnya "B1 dan B3 boleh". Setiap usulan dikerjakan sebagai PR terpisah dengan bukti tes.
