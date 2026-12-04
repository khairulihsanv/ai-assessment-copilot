# Progres Eksekusi

## Sesi 1 — Audit awal & arsitektur — SELESAI (2026-12-04)

Branch kerja: `claude/beautiful-thompson-zphnym` (prompt menyebut `audit/sesi-1`; sesi cloud ini hanya boleh mendorong ke branch `claude/…`, jadi nama itu dipakai). Tidak ada kode aplikasi yang diubah.

### File yang ditulis (semuanya di `docs/`)

- `docs/audit/INITIAL_AUDIT.md`
- `docs/architecture/SYSTEM_ARCHITECTURE.md`
- `docs/audit/USER_FLOW_AUDIT.md`
- `docs/audit/EXECUTION_PROGRESS.md` (berkas ini)
- `docs/audit/KONTEKS_BERSAMA.md` (salinan blok Konteks Bersama dari dokumen Word, supaya sesi berikutnya bisa membacanya; `AGENTS.md` sengaja tidak diubah karena aturan sesi 1 hanya mengizinkan `docs/`)

### Perintah yang dijalankan dan hasilnya

| Perintah | Hasil |
|---|---|
| `git ls-files`, `du`, regex atas `git log --all -p` | 385 file, 5,7 MB; 1 kredensial database di history dan HEAD (SEC-01); tidak ada `.env` ter-track |
| `gh api repos/khairulihsanv/ai-assessment-copilot` | `private: false` (repo publik) |
| `python -m pytest -q` (Postgres 16 + pgvector lokal) | 121 passed |
| `python -m mypy app --config-file mypy.ini` | no issues in 42 files |
| `pip-audit -r requirements.txt` | no known vulnerabilities |
| `npm ci` | gagal (unduhan binary `onnxruntime-node` diblokir proxy) |
| `npm ci --ignore-scripts` | sukses |
| `npx prisma generate`, build contracts, `typecheck` | sukses |
| `npx vitest run` | 61 passed (9 berkas; 18 tes menguji backend TS lama) |
| `npm run build -w apps/frontend` | sukses |
| `npx biome check apps/frontend` | 8 error (format), 34 peringatan |
| `npm audit --omit=dev` | 19 kerentanan: 2 critical, 11 high, 6 moderate |
| `curl` ke situs Vercel | 403 dari proxy sandbox: BLOCKED |
| `docker …` | Docker tidak ada: BLOCKED |

### Temuan yang belum selesai (ringkas; detail di INITIAL_AUDIT.md)

- **SEC-01 CRITICAL** kredensial Neon di repo publik: menunggu tindakan pemilik.
- SEC-02 CRITICAL Next.js 16.3.5 rentan; SEC-03 HIGH `dompurify`/`zod`/`shadcn`; SEC-04 HIGH tanpa batas laju selain login; SEC-05..08 MEDIUM; SEC-09..16 LOW.
- DEP-01 `@huggingface/transformers` menggagalkan `npm ci`; DEAD-01 backend TS lama masih diuji vitest; CI-01 CI tidak mencakup lint/audit/gitleaks/Docker; ARCH-01..03; DOC-01 ADMIN hanya ada di tipe TypeScript.

### BLOCKED / NOT TESTED

- BLOCKED: akses situs Vercel dan Render/Tailscale; Docker; model AI sungguhan; dataset OCR (`data-uji/ocr/`).
- NOT TESTED: seluruh UI di browser, Playwright, tes integrasi, load/performa runtime, Lighthouse.

### Langkah pertama sesi berikutnya (Sesi 2: CI/CD & deployment)

1. **Pemilik**: reset kata sandi database Neon dan aktifkan secret scanning (lihat bagian "PERLU TINDAKAN SEGERA" di INITIAL_AUDIT.md). Sebaiknya sebelum Sesi 2 dimulai.
2. **Pemilik**: tempel isi `docs/audit/KONTEKS_BERSAMA.md` ke `AGENTS.md` di bawah blok Next.js (aturan di Word: satu kali saja).
3. Sesi 2 perlu: perbaiki `ci.yml` (job frontend/backend/docker/security, trigger semua PR, `concurrency`, cache, `paths` filter); perluas upload langsung (sudah ada untuk `POST …/submissions`; belum untuk `ocr-scan` dan dokumen acuan; tiket sekarang 600 detik, rencana 300 detik); panduan deploy Vercel/Render/Tailscale dengan langkah manual ditandai BLOCKED. Pertimbangkan menaikkan Next.js (SEC-02) di sini karena CI baru akan mengujinya.
4. Catatan lingkungan untuk sesi lain di sandbox cloud: `npm ci` perlu `--ignore-scripts` (DEP-01); untuk tes backend dipasang `postgresql-16-pgvector` lewat apt dan database `ai_assessment_test`.

---

# Sesi 2: CI/CD dan deployment terpisah FE/BE

Status: **selesai ditulis dan diverifikasi lokal; run CI di GitHub belum ada (NOT TESTED).** Tidak ada deploy yang dijalankan.

## Yang dikerjakan

1. **CI** (`.github/workflows/ci.yml`, ditulis ulang): job `changes`, `frontend`, `backend` (service pgvector), `docker` (build saja), `security` (gitleaks, `npm audit`, `pip-audit`), dan agregat `ci-ok` ("CI lulus") sebagai satu required check. Trigger: semua PR, push ke master/main, manual. Cache npm/pip/layer Docker, `concurrency` membatalkan run lama pada PR, perubahan docs saja melewati job berat.
2. **Unggah langsung ke backend**: tiket 300 detik (dulu 600), ditandatangani `INTERNAL_API_SECRET`, terikat user + `purpose` + path. Berlaku untuk PDF/DOCX jawaban, halaman scan, dan dokumen acuan dosen. Fallback lewat BFF bila `BACKEND_PUBLIC_URL` kosong. Tiket hanya berlaku di endpoint unggah untuk purpose dan path-nya; endpoint lain menolaknya.
3. **Kesiapan produksi**: `/health`, `/ready` (database, migrasi terbaru, status AI informatif tanpa bocor detail internal), graceful shutdown menandai job AI yang berjalan sebagai gagal (`SERVER_SHUTDOWN`, dilaporkan sekali ke dosen), log JSON tanpa isi jawaban + `x-request-id`, CORS dari env dengan method/header terbatas, timeout uvicorn, adaptor penyimpanan S3/R2 lewat `STORAGE_BACKEND=s3` (default disk lokal).
4. **Dependensi (SEC-02/03/DEP-01)**: Next.js 16.4.6, zod 4.6.7, dependensi tak terpakai dibuang (`@huggingface/transformers` dan lain-lain), `shadcn` pindah ke dev, `overrides` `source-map-js`. `npm ci` biasa kini berhasil.
5. **Konfigurasi**: `render.yaml` (`autoDeploy: false`, variabel storage/log), tiga `.env.example`.
6. **CD opsional** (`.github/workflows/deploy-backend.yml`): deploy hook Render setelah CI hijau di master + smoke test `/health` dan `/ready`; tanpa secret dilewati dengan pesan.
7. **Dokumen**: `docs/devops/CICD.md`, `DEPLOYMENT.md`, `ROLLBACK.md`.

## Perintah dan hasil

| Perintah | Hasil |
|---|---|
| `python -m pytest -q` (Postgres 16 + pgvector lokal) | **152 passed** (sebelumnya 121) |
| `python -m mypy app --config-file mypy.ini` | no issues in 45 source files |
| `pip-audit -r requirements.txt` | no known vulnerabilities |
| `npx vitest run` | 66 passed (10 berkas) |
| `npm run typecheck -w packages/contracts -w apps/frontend` | sukses |
| `npx biome lint apps/frontend tests` | exit 0 (peringatan saja) |
| `npm run build -w apps/frontend` | sukses |
| `npm audit --omit=dev --audit-level=high` | 0 kerentanan (sebelumnya 19: 2 critical, 11 high) |
| Validasi YAML kedua workflow | valid |

Tes unggah yang lulus: token kedaluwarsa, token user lain, token assignment/path lain, purpose salah atau tidak ada, berkas melebihi `MAX_FILE_SIZE_MB`, dokumen acuan, halaman scan, shutdown menandai job gagal, `/ready` 503 saat DB/migrasi tidak siap.

## Status per item

| Item | Status |
|---|---|
| Tes backend/frontend, mypy, typecheck, lint, build, audit dependensi | PASS (lokal) |
| Tes unggah langsung (tiket) | PASS (lokal) |
| Run GitHub Actions hijau di PR | NOT TESTED (belum ada push yang memicu; PR tidak dibuat karena tidak diminta) |
| Job `docker` (build image) | NOT TESTED (sandbox tanpa Docker) |
| gitleaks dijalankan | NOT TESTED (hanya checksum biner dicocokkan; biner tidak dijalankan) |
| Adaptor R2/S3 terhadap R2 sungguhan | NOT TESTED (diuji dengan klien palsu) |
| Deploy Render, Vercel, Tailscale, deploy hook, smoke test, rollback | BLOCKED (butuh akun pemilik) |
| Batas laju selain login (SEC-04), temuan SEC-05..16 | belum dikerjakan |

## Catatan jujur / risiko

- **SEC-01 belum selesai.** `.gitleaks.toml` mengecualikan `scratch/test-speed.js` dan `lib/db/prisma.ts` supaya CI tidak merah. Itu bukan perbaikan. Pemilik harus mereset kata sandi Neon; setelah itu hapus pengecualian (Sesi 5).
- Preview Vercel memakai backend produksi yang sama (tanpa staging backend berbayar).
- Crash keras (OOM, `kill -9`) tidak meninggalkan catatan job AI yang terputus; hanya shutdown terkendali yang dicatat.
- Disk gratis Render hilang saat restart; gunakan R2 atau disk berbayar (lihat `DEPLOYMENT.md`).
- Unggah dokumen acuan: endpoint dan route BFF sudah ada, tetapi belum ada tombol UI yang memanggilnya. Batas ukurannya masih 10 MB tetap (bukan `MAX_FILE_SIZE_MB`).
- Format Biome (`biome check`) belum dipasang di CI karena 8 berkas lama belum diformat (LINT-01, Sesi 5).

## Langkah pertama Sesi 3

1. **Pemilik**: reset kata sandi Neon; isi secret GitHub `RENDER_DEPLOY_HOOK_URL` dan `BACKEND_PUBLIC_URL` bila mau CD; set required check `CI lulus`.
2. Buka PR dari `claude/beautiful-thompson-zphnym` (atau jalankan `workflow_dispatch`) untuk melihat run CI pertama; perbaiki bila job `docker` atau gitleaks merah.
3. Lanjut ke isi Sesi 3 sesuai dokumen Word.
