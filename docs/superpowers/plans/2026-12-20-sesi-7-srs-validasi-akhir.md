# Sesi 7: SRS/SKPL, traceability, dan validasi akhir — Rencana Implementasi

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Kebutuhan Dexa dibukukan dalam bentuk SRS, SKPL, use case, user story, acceptance criteria, dan traceability matrix sesuai implementasi akhir. Seluruh pemeriksaan dijalankan ulang dari instalasi bersih, lalu ditutup dengan laporan audit akhir yang jujur.

**Architecture:** Hanya dokumen dan satu skrip pemeriksa. Kode aplikasi tidak diubah, kecuali perbaikan kecil yang ditemukan validasi; perbaikan itu masuk commit terpisah dan dicatat. Sumber kebenaran urutannya: kode + tes → keputusan Sesi 1–6 (`EXECUTION_PROGRESS.md`) → BRD/SRS 1.0 (`docs/dokumen-final/Dexa_Assessment_BRD_SRS.docx`) → PRD. Traceability matrix diperiksa mesin supaya setiap path yang dikutip benar-benar ada.

**Tech Stack:** Markdown + Mermaid, pandoc 3 (sudah terpasang di `/usr/bin/pandoc`), Python 3 (skrip pemeriksa), alat yang sudah ada (pytest, vitest, Playwright, Lighthouse, gitleaks, pip-audit, npm audit, Alembic, Docker).

**Spec:** Dokumen Word, prompt "SESI 7 — SRS/SKPL, TRACEABILITY, DAN VALIDASI AKHIR" (salinan teks: `prompt.txt` baris 65, di luar repo). Bagian A, B, dan C prompt itu dipetakan ke Task 1–4, Task 5, dan Task 6.

**Prasyarat:** PR Sesi 6 sudah di-merge. Sesi 7 sengaja dikerjakan terakhir supaya dokumen sesuai implementasi akhir.

## Global Constraints

- Branch dan aturan git sama dengan Sesi 6: `claude/beautiful-thompson-zphnym` di-fast-forward ke master terbaru, commit atas nama `khairulihsanv <adingtc061@gmail.com>`, **tanpa atribusi AI** di commit maupun PR, tanpa force push, tanpa menulis ulang history, line ending berkas yang tidak disentuh tidak berubah, PR ke master.
- "Jangan membuat kebutuhan baru yang tidak ada di dokumen, kode, atau keputusan sesi 1-6."
- Status kebutuhan hanya: `IMPLEMENTED` (ada kode + tes), `PARTIAL`, `MISSING` (ada di PRD tapi belum dibangun), `PROPOSED` (usulan dari audit), `FUTURE`.
- ID lama dipertahankan: BR01–BR14, FR1, FR3, FR5, FR6a, FR7a, FR7b, FR9–FR24, NFR-01–NFR-14. Celah nomor (FR2, FR4, FR6, FR8) **tidak** diisi ulang. ID baru melanjutkan dari `BR15`, `FR25`, `NFR-15`, `UC-xx`/`US-xx` berurutan.
- Kebutuhan dari Sesi 1–6 yang belum ada di BRD/SRS 1.0 mendapat ID baru dengan rujukan sumber: pengaturan AI admin (Sesi 3), OCR review dosen dan fakta per halaman (Sesi 4), unggah langsung ke backend (Sesi 2), pencabutan token/CSRF/rate limit (Sesi 5), rubrik opsional + draf rubrik AI dan rubrik bertingkat untuk laporan panjang (PR #16), Asisten Dexa di landing (PR #15).
- Batas lingkup tetap: TIDAK ADA bank soal, AI pembuat soal, atau chat assistant di aplikasi. Bila ditemukan di PRD lama, ditulis `FUTURE` dan tidak dibangun. Asisten Dexa di landing adalah panduan berbasis aturan (lihat `docs/superpowers/specs/2026-12-17-landing-panduan-asisten-design.md`); periksa kodenya sebelum memberi label.
- Prinsip yang muncul di SRS sebagai NFR (sudah ada): HITL (nilai akhir = dosen), NFR-04 (AI gagal → tanpa skor pengganti), tanpa fallback otomatis ke provider luar, identitas mahasiswa disamarkan.
- Traceability: sel tanpa bukti ditulis `-`, bukan ditebak.
- Status validasi hanya PASS / FAIL / PARTIAL / NOT TESTED / BLOCKED. Tanpa bukti berupa perintah + output ringkas, link run CI, atau `file:baris`, statusnya bukan PASS.
- Kredensial (Neon, Groq, Gemini, Vercel, Render) tidak tersedia di sesi → langkah yang membutuhkannya `BLOCKED`. Jangan mengarang.
- Berkas `.docx` lama tidak ditimpa. Ekspor baru diberi akhiran versi (`_v2`).
- Readiness probe backend berada di `/health/ready` (bukan `/ready`), lihat `apps/backend/app/routers/health.py:18`.

## Review Focus

1. **Status `IMPLEMENTED` tanpa tes.** Kebutuhan ditandai IMPLEMENTED padahal kolom tes di matriks `-`. Yang diharapkan: otomatis turun ke `PARTIAL`. Tes: `check_traceability.py` gagal bila IMPLEMENTED tidak punya path tes (Task 1).
2. **Path atau endpoint basi** di matriks: berkas yang sudah dihapus di B1–B5 (`apps/backend/src`, Prisma, `extract-text.ts`) atau rute yang salah ketik. Tes: skrip memeriksa setiap path ada dan setiap endpoint cocok dengan dekorator router FastAPI (Task 1).
3. **ID ganda atau ID lama yang hilang** setelah penyusunan ulang. Yang diharapkan: setiap ID BRD/SRS 1.0 muncul tepat sekali di SRS.md. Tes: skrip membandingkan dengan daftar ID hasil ekstraksi pandoc (Task 1).
4. **Validasi akhir memakai cache atau state lama** (node_modules, venv, DB tes berisi data) sehingga "instalasi bersih" tidak bersih. Yang diharapkan: direktori kerja baru dari `git clone` dan DB kosong. Tes: perintah Task 5 dijalankan di clone baru, dan log mencantumkan path clone-nya.
5. **Laporan akhir lebih optimis dari bukti**, misalnya "siap produksi" sementara backend belum terdeploy dan SEC-01 belum dirotasi. Yang diharapkan: bagian 18 menilai siap/tidak per komponen, dan bagian 17 berisi checklist pemilik. Tes: Task 6 Step 2 mencocokkan setiap PASS di laporan dengan baris log Task 5.

---

### Task 1: Ekstraksi kebutuhan lama dan skrip pemeriksa traceability

**Files:**
- Create: `scripts/check_traceability.py`
- Create: `docs/requirements/_source/brd_srs_v1_ids.txt` (daftar ID hasil ekstraksi; teks lengkap `.docx` tidak di-commit)
- Test: `apps/backend/tests/test_check_traceability.py` (ikut pytest yang sudah berjalan di CI; tanpa DB)

**Interfaces:**
- Produces: `python scripts/check_traceability.py [--root .]`, exit 0 bila bersih, 1 bila ada pelanggaran, dengan satu baris per pelanggaran. Aturan:
  1. Setiap ID di `brd_srs_v1_ids.txt` muncul sebagai judul kebutuhan tepat sekali di `docs/requirements/SRS.md`.
  2. Setiap ID di SRS.md punya baris di `TRACEABILITY_MATRIX.md`.
  3. Setiap sel path di matriks (modul, halaman UI, tes) yang bukan `-` menunjuk berkas yang ada.
  4. Setiap sel endpoint `METHOD /path` cocok dengan dekorator di `apps/backend/app/routers/*.py`, dengan prefix router diperhitungkan.
  5. Baris berstatus `IMPLEMENTED` wajib punya sel tes yang bukan `-`.
- Format baris matriks (dikunci di sini, dipakai Task 3): `| ID | Status | Modul | Endpoint | Tabel DB | Halaman UI | Tes |`. Beberapa nilai dalam satu sel dipisah `<br>`.

- [ ] **Step 1:** `pandoc docs/dokumen-final/Dexa_Assessment_BRD_SRS.docx -t plain`, lalu ekstrak dengan regex `\b(BR\d{2}|FR\d+[a-z]?|NFR-\d{2})\b`, unik dan urut, ke `brd_srs_v1_ids.txt`. Hasil yang diharapkan: 14 BR, 22 FR (FR1, FR3, FR5, FR6a, FR7a, FR7b, FR9–FR24), 14 NFR.
- [ ] **Step 2: Tes gagal.** `test_check_traceability.py` memakai `tmp_path` berisi SRS/matriks/router mini, dengan satu kasus per aturan 1–5: ID hilang, ID tanpa baris matriks, path tidak ada, endpoint tidak ada, IMPLEMENTED tanpa tes. Masing-masing harus menghasilkan exit 1 dengan pesan yang menyebut ID-nya, ditambah satu kasus bersih yang menghasilkan exit 0. Jalankan `pytest tests/test_check_traceability.py -q`: FAIL (skrip belum ada).
- [ ] **Step 3:** Implementasikan `check_traceability.py` (stdlib saja). Parsing router dilakukan dengan regex `@\w+\.(get|post|put|patch|delete)\("([^"]+)"` + `APIRouter(prefix="...")`.
- [ ] **Step 4:** Jalankan tes. Harus PASS. Lalu jalankan `ruff check scripts && ruff format --check scripts`.
- [ ] **Step 5:** Commit: `Skrip pemeriksa traceability kebutuhan`.

### Task 2: SRS.md dan SKPL.md

**Files:**
- Create: `docs/requirements/SRS.md`, `docs/requirements/SKPL.md`
- Modify: `PRD.md` (penunjuk ke SRS.md)

**Interfaces:**
- Produces: setiap kebutuhan sebagai judul `#### <ID> — <nama>` diikuti baris `Status: <STATUS>` dan `Sumber: <BRD/SRS 1.0 §x | Sesi n | PR #n>`. Task 3 dan 4 merujuk ID ini.

- [ ] **Step 1:** Susun SRS.md dengan struktur ISO/IEC/IEEE 29148 (pendahuluan, deskripsi umum, kebutuhan fungsional, non-fungsional, antarmuka eksternal, data, batasan) dalam bahasa Indonesia. Cakupan: peran & izin (dosen, mahasiswa, admin, asisten; asisten diberi status sesuai kode), autentikasi, kelas & keanggotaan, tugas & rubrik, pengumpulan teks/PDF/DOCX/scan, OCR & verifikasi, draf AI & review dosen, nilai & rilis, analitik, ekspor (periksa ada atau tidak), pengaturan AI. NFR mencakup keamanan, privasi, performa (angka dari `PERFORMANCE_AUDIT.md`), ketersediaan, skalabilitas, aksesibilitas, dan responsif.
- [ ] **Step 2:** Beri status setiap kebutuhan dengan memeriksa kode dan tes, bukan memindahkan teks PRD.
- [ ] **Step 3:** Susun SKPL.md dalam format SKPL kampus (identifikasi, gambaran sistem, kebutuhan antarmuka, kebutuhan fungsional, kebutuhan non-fungsional, lampiran). Untuk isi yang sama dengan SRS, rujuk `SRS.md#<id>` tanpa menyalin ulang.
- [ ] **Step 4:** Jalankan `python scripts/check_traceability.py`. Yang diharapkan: hanya pelanggaran aturan 2 (matriks belum ada). Aturan 1 harus bersih.
- [ ] **Step 5:** Commit: `SRS dan SKPL sesuai implementasi akhir`.

### Task 3: Traceability matrix

**Files:**
- Create: `docs/requirements/TRACEABILITY_MATRIX.md`
- Modify: `docs/archive/README.md` (satu baris: `implementation/01-traceability.md` digantikan `docs/requirements/TRACEABILITY_MATRIX.md`; berkas arsip tidak diubah)
- Modify: `.github/workflows/ci.yml`

- [ ] **Step 1:** Isi satu baris per ID SRS dengan format kolom dari Task 1. Telusuri modul (router/service), endpoint, tabel (`app/models/models.py`), halaman (`apps/frontend/src/app/**/page.tsx`), dan tes (pytest/vitest/E2E dengan nama tesnya). Yang tidak ditemukan ditulis `-`.
- [ ] **Step 2:** Jalankan `python scripts/check_traceability.py`. Harus exit 0. Bila IMPLEMENTED tanpa tes, turunkan statusnya ke PARTIAL di SRS.md. Jangan menulis tes palsu.
- [ ] **Step 3:** Tambah langkah CI `python scripts/check_traceability.py` di job backend `.github/workflows/ci.yml`, di bawah langkah ruff skrip. Nama job tidak diubah (dipakai branch protection).
- [ ] **Step 4:** Commit: `Traceability matrix kebutuhan ke kode, API, DB, UI, dan tes`.

### Task 4: Use case, user story, acceptance criteria

**Files:**
- Create: `docs/requirements/USE_CASE.md`, `docs/requirements/USER_STORIES.md`, `docs/requirements/ACCEPTANCE_CRITERIA.md`

- [ ] **Step 1:** USE_CASE.md: satu diagram Mermaid `flowchart` per aktor (dosen, mahasiswa, admin), lalu `UC-01…` dengan aktor, prasyarat, skenario utama, skenario alternatif (termasuk AI gagal → menilai manual, OCR `retake`, rubrik kosong → draf rubrik AI), dan daftar ID FR yang dipenuhi.
- [ ] **Step 2:** USER_STORIES.md: `US-01…` dengan format "Sebagai <peran>, saya ingin <tujuan>, agar <manfaat>", masing-masing dengan rujukan UC dan FR.
- [ ] **Step 3:** ACCEPTANCE_CRITERIA.md: per FR berstatus IMPLEMENTED/PARTIAL, minimal satu Given/When/Then yang bisa diuji, ditambah nama tes yang membuktikannya bila ada (sama dengan kolom tes di matriks). Untuk PARTIAL, tulis kriteria yang belum terpenuhi.
- [ ] **Step 4:** Periksa Mermaid dengan `npx -y @mermaid-js/mermaid-cli -i docs/requirements/USE_CASE.md -o <scratchpad>/uc.svg`. Harus berhasil tanpa error parse. Bila CLI tidak bisa dipasang (jaringan), tandai NOT TESTED.
- [ ] **Step 5:** Commit: `Use case, user story, dan acceptance criteria`.

### Task 5: Validasi akhir dari instalasi bersih

**Files:**
- Create: `docs/audit/final-validation.log.md` (perintah + output ringkas apa adanya)

- [ ] **Step 1:** Siapkan clone baru di scratchpad: `git clone <repo> && git checkout <head>`. Buat DB kosong `ai_assessment_final_test`.
- [ ] **Step 2:** Jalankan dan catat setiap perintah berikut, masing-masing dengan exit code dan ringkasan:
  - `npm ci`, `pip install -r apps/backend/requirements.txt` (venv baru);
  - `npx biome check .`, `ruff check . && ruff format --check .`;
  - `npm run typecheck -w apps/frontend`, `tsc -p tsconfig.json`, `mypy app --config-file mypy.ini`;
  - `npx vitest run`, `pytest -q`, `npm run test:integration`, E2E penuh (stub, `--trace off`);
  - `npm run build -w apps/frontend`, `docker build apps/backend`, `docker build -f apps/frontend/Dockerfile .` (bila Docker tidak tersedia di container: BLOCKED, dan rujuk job Docker di CI sebagai bukti);
  - `npm audit --omit=dev`, `pip-audit -r requirements.txt`, `gitleaks detect` (seluruh history; SEC-01 diharapkan muncul dan tercatat, bukan disembunyikan);
  - `alembic upgrade head` → `alembic downgrade -1` → `alembic upgrade head` pada DB kosong;
  - Lighthouse halaman utama dengan skrip yang dipakai Sesi 5/6, `npm run screenshots -- --widths 1440,768,390`;
  - `curl -s localhost:8000/health` dan `curl -s localhost:8000/health/ready`.
- [ ] **Step 3:** Bandingkan setiap angka dengan baseline di `docs/audit/INITIAL_AUDIT.md` dalam tabel sebelum → sesudah di log.
- [ ] **Step 4:** Perintah yang gagal karena bug produk diperbaiki di commit terpisah (`Perbaiki <x> yang ditemukan validasi akhir`), lalu dijalankan ulang. Kedua hasil dicatat. Kegagalan karena kredensial atau akses ditandai BLOCKED.
- [ ] **Step 5:** Commit: `Log validasi akhir dari instalasi bersih`.

### Task 6: Laporan audit akhir dan penutupan

**Files:**
- Create: `docs/audit/FINAL_AUDIT_REPORT.md`
- Modify: `docs/audit/EXECUTION_PROGRESS.md` (bagian "Sesi 7" + penanda "semua sesi selesai"), `README.md` (tautan ke `docs/requirements/`)
- Create (opsional, bila pemilik butuh Word): `docs/dokumen-final/Dexa_Assessment_SRS_v2.docx`, `docs/dokumen-final/Dexa_Assessment_SKPL_v2.docx`

- [ ] **Step 1:** Tulis FINAL_AUDIT_REPORT.md dengan 18 bagian persis seperti di prompt: 1 ringkasan eksekutif, 2 kondisi awal, 3 temuan, 4 yang diperbaiki, 5 arsitektur, 6 CI/CD, 7 kesiapan deploy, 8 AI, 9 OCR, 10 keamanan, 11 performa, 12 kualitas kode, 13 kebersihan repo, 14 UI/UX, 15 hasil tes, 16 masalah tersisa, 17 konfigurasi manual pemilik, 18 penilaian kesiapan produksi. Setiap baris punya status dan bukti (baris log Task 5, link run CI, atau `file:baris`).
- [ ] **Step 2:** Pastikan setiap PASS di laporan cocok dengan baris log Task 5 atau link CI. Lalu pastikan bagian 16 memuat semua BLOCKED yang diketahui: SEC-01 rotasi Neon, backend belum terdeploy di Render, `alembic upgrade head` di produksi, admin pertama via CLI, dataset OCR/AI untuk akurasi, dan B6/B7 cleanup.
- [ ] **Step 3:** Bagian 17 berupa checklist konkret per platform: env var di Vercel (`BACKEND_URL`, `BACKEND_PUBLIC_URL`, `INTERNAL_API_SECRET`, …) dan di Render (`DATABASE_URL`, `LLM_PROVIDER`, kunci provider, `CORS_ORIGINS`, …). Ambil dari `.env.example` dan `render.yaml`, bukan dari ingatan.
- [ ] **Step 4 (opsional):** `pandoc docs/requirements/SRS.md -o docs/dokumen-final/Dexa_Assessment_SRS_v2.docx` (begitu pula untuk SKPL). Jangan menimpa berkas lama.
- [ ] **Step 5:** Jalankan `python scripts/check_traceability.py` (harus exit 0), lalu `npx biome check .`.
- [ ] **Step 6:** Commit `Laporan audit akhir; semua sesi selesai`, push, buka PR ke master tanpa atribusi AI, tunggu CI hijau, lalu BERHENTI.
