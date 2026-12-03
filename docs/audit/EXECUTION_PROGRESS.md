# Progres Eksekusi Audit

## Sesi 1 — Audit awal, arsitektur, dan alur pengguna

- Tanggal: 2 Desember 2026
- Branch: `audit/sesi-1` (dari `master` @ `6d40020`)
- Status: **SELESAI** (dokumen ditulis; kode aplikasi tidak diubah)

### File yang diubah
- `docs/audit/INITIAL_AUDIT.md` (baru)
- `docs/architecture/SYSTEM_ARCHITECTURE.md` (baru)
- `docs/audit/USER_FLOW_AUDIT.md` (baru)
- `docs/audit/EXECUTION_PROGRESS.md` (baru)

### Perintah yang dijalankan dan hasilnya

| Perintah | Hasil |
|---|---|
| `python -m pytest -q -p no:cacheprovider` (kontainer `dexa-pytest`, Postgres uji sementara) | PASS — 121 passed |
| `python -m mypy app --config-file mypy.ini` | PASS — 0 issue, 42 file |
| `python -m ruff check app --ignore B008,BLE001,S110 --statistics` | FAIL — 60 temuan (42 EXE002) |
| `pip-audit -r requirements.txt` | PASS — tidak ada kerentanan |
| `npm run build -w packages/contracts` | PASS |
| `npm run typecheck -w apps/frontend` | PASS |
| `npx vitest run` | PASS — 61 tes (sebagian menguji kode mati, DEBT-01) |
| `npx biome check apps/frontend` | FAIL — 87 error, 34 warning (88 format/CRLF) |
| `npm audit --omit=dev` | FAIL — 19 kerentanan (2 critical, 10 high) |
| `npm run build -w apps/frontend` (bersih) | PASS |
| Ukuran bundle dari `.next/static` | 1.471 KB JS mentah, chunk terbesar 66 KB gzip |
| Pemindaian secret seluruh riwayat git (`git rev-list --all \| xargs git grep -E …`) | Ditemukan kredensial Neon (SEC-01) dan 3 fallback secret lama (SEC-02) |
| `TestClient(app).put("/classes/x/rubrics/y")` di kontainer backend | 405 (bukti BUG-01) |
| `bcrypt.hashpw(b"a"*80, …)` di kontainer backend | ValueError (bukti BUG-05) |
| Skrip pencocokan route BFF ↔ router backend, link ↔ halaman | 1 ketidakcocokan (BUG-01), 0 navigasi buntu |

Catatan lingkungan: Python native diblokir Application Control Windows, jadi semua pemeriksaan Python berjalan di Docker. Docker Desktop dinyalakan untuk sesi ini; kontainer produksi (`dexa-assessment-*`) dan kontainer checkout lain (`dexa_backend`, `dexa_postgres`) ikut menyala otomatis. Database produksi tidak disentuh (tes memakai kontainer `pgvector/pgvector:pg16` sementara di jaringan `dexa-test`).

### Temuan yang belum selesai
Semua temuan di `INITIAL_AUDIT.md` masih terbuka: 1 CRITICAL, 6 HIGH, 22 MEDIUM, 22 LOW, 1 INFO. Yang paling mendesak:
1. **SEC-01 (CRITICAL)** kredensial Neon di repo publik — butuh tindakan pemilik repo hari ini.
2. **SEC-02** fallback secret lama — pastikan semua deployment memakai secret sendiri.
3. **BUG-01** edit rubrik 405, **BUG-02** tarik rilis tanpa UI, **UX-01** kelas/tugas tidak bisa diubah dari UI.
4. **SEC-10** `npm audit` critical (`next` 16.3.5).

### BLOCKED / NOT TESTED
- **BLOCKED**: reset password Neon dan pembersihan riwayat git (butuh akses akun Neon dan keputusan force push oleh pemilik).
- **NOT TESTED**: alur UI di browser (agen tidak login ke produksi), Playwright E2E (bergantung seed Prisma lama), akurasi draf AI vs penilaian manusia (`data-uji/` lokal), akurasi OCR tulisan tangan, keberadaan backup database produksi.
- `CLAUDE.md` berisi "Konteks Proyek" hanya ada di working copy lokal (belum di-commit), dan `AGENTS.md` tidak memuat bagian "Konteks Bersama" yang dirujuk prompt sesi. Sesi ini tidak meng-commit `CLAUDE.md` karena aturan sesi hanya mengizinkan `docs/`. Pemilik repo sebaiknya meng-commit-nya atau memindahkannya ke `AGENTS.md`.

### Langkah pertama sesi berikutnya (Sesi 2 — keamanan)
1. Konfirmasi ke pemilik repo bahwa password Neon sudah di-reset (SEC-01). Bila belum, tandai BLOCKED dan lanjutkan item lain.
2. Hapus `scratch/` dari repo dan tambahkan pemindaian secret (mis. gitleaks) di CI.
3. Kerjakan SEC-03 … SEC-09, SEC-12, SEC-13 sesuai urutan di `INITIAL_AUDIT.md` §6.

---

## Sesi 2 — CI/CD dan deployment frontend/backend terpisah

- Tanggal: 3 Desember 2026
- Branch: `devops/sesi-2` (dibuat dari `audit/sesi-1`, karena PR #8 belum di-merge)
- Status: **SELESAI** — PR #9, CI hijau (run #61). Belum di-merge.
- Catatan urutan: prompt Sesi 2 ternyata berfokus DevOps, bukan keamanan seperti usulan di `INITIAL_AUDIT.md` §6. Item keamanan yang tumpang tindih dikerjakan: `scratch/` dihapus (SEC-01 di kode), gitleaks di CI, SEC-10 (`npm audit`), BUG-08 (batas dokumen acuan), PERF-03 (cek ukuran sebelum dibaca, untuk endpoint unggah).

### File yang diubah
- CI/CD: `.github/workflows/ci.yml` (dirombak), `.github/workflows/deploy-backend.yml` (baru), `.gitleaks.toml` (baru), `vitest.config.ts`
- Dependensi: `apps/frontend/package.json`, `packages/contracts/package.json`, `package-lock.json`
- Backend: `app/security/dependencies.py` (tiket unggah per tujuan, `max_body_bytes`), `app/routers/submissions.py`, `app/routers/assignments.py`, `app/routers/health.py` (`/ready`), `app/services/grading_jobs.py` (catatan job, shutdown, recovery), `app/services/storage_service.py` (adapter S3), `app/logging_config.py` (baru), `app/main.py`, `app/config.py`, `app/database.py`, `docker-entrypoint.sh`, `Procfile`, `requirements.txt` (`boto3`), `.env.example`
- Frontend: `src/app/api/upload-ticket/route.ts`, `src/server/auth/internal.ts`, `src/shared/utils/upload-ticket.ts` (baru), `components/features/submission-uploader.tsx`, `components/features/scan-submission-panel.tsx`, `.env.example`
- Tes: `apps/backend/tests/test_submissions_upload.py`, `apps/backend/tests/test_ops_readiness.py` (baru), `tests/upload-ticket.test.ts` (baru)
- Deploy & dokumen: `render.yaml`, `README.md`, `docs/devops/CICD.md`, `docs/devops/DEPLOYMENT.md`, `docs/devops/ROLLBACK.md` (baru)
- Dihapus: `scratch/` (7 file, termasuk kredensial SEC-01)

### Perintah yang dijalankan dan hasilnya

| Perintah | Hasil |
|---|---|
| `python -m pytest -q -p no:cacheprovider` (kontainer Python 3.12 + `pgvector/pgvector:pg16` sementara) | PASS — `139 passed` (sebelumnya 121; +18 tes baru) |
| `python -m mypy app --config-file mypy.ini` | PASS — 0 issue, 43 file |
| `npm run build -w packages/contracts` (zod 4) | PASS |
| `npm run typecheck -w packages/contracts -w apps/frontend` | PASS |
| `npx vitest run` | PASS — 7 file, 43 tes (3 file tes backend TS lama dikeluarkan, lihat DEBT-01) |
| `npx biome lint apps/frontend packages/contracts` | PASS — 0 error, 35 peringatan |
| `npm run build -w apps/frontend` (bersih) | PASS |
| `npm audit --omit=dev --audit-level=high` | PASS — 0 kerentanan (sebelumnya 2 critical, 10 high) |
| `gitleaks dir` v8.21.2 (Docker) dengan `.gitleaks.toml` | PASS untuk file ter-track; 2 temuan hanya di `.env` lokal (tidak ter-track, berisi secret sungguhan, tidak ada di CI) |
| CI GitHub Actions di PR #9 (run #61, commit `84c90ad`, https://github.com/khairulihsanv/ai-assessment-copilot/actions/runs/47019789016) | PASS — Detect changes, Frontend, Backend, Security (npm audit, pip-audit, gitleaks), Docker images, CI status: semua `success`, tidak ada langkah yang dilewati. Durasi ±6,5 menit (Docker paling lama) |
| Deploy ke Render / smoke test CD | **BLOCKED** — butuh akun Render dan secret `RENDER_DEPLOY_HOOK_URL` |

Tes unggah langsung yang ditambahkan (semua lulus): tiket valid, tiket kedaluwarsa, tiket berumur terlalu panjang, tiket milik user lain (tidak terdaftar → 403), tiket untuk assignment lain (401), tujuan salah (401), tiket dokumen acuan untuk dosen (202) vs mahasiswa (403), berkas di atas `MAX_FILE_SIZE_MB` (413 sebelum dibaca, 400 bila lolos cek Content-Length).

### Temuan yang belum selesai
- Semua temuan `INITIAL_AUDIT.md` di luar cakupan sesi ini masih terbuka, termasuk SEC-01 (rotasi password Neon oleh pemilik), BUG-01 (edit rubrik 405), BUG-02 (tarik rilis tanpa UI), UX-01.
- UI dokumen acuan dosen belum ada (UX-02). Backend dan tiket unggahnya sudah siap.
- Biome *format* belum dicek di CI (CRLF, DEBT-05). `apps/backend/src` dan sisa Prisma masih ada (DEBT-01/02).
- Smoke test CD tidak bisa memastikan instance baru sudah aktif (keterbatasan Deploy Hook Render).

### BLOCKED / NOT TESTED
- **BLOCKED**: deploy ke Render, CD otomatis, bucket R2 (butuh akun pemilik). Rotasi password Neon (SEC-01).
- **NOT TESTED**: unggah langsung ke backend produksi dari browser dengan tiket baru (belum di-deploy), adapter S3 terhadap bucket sungguhan (diuji dengan klien palsu), graceful shutdown pada kontainer sungguhan (diuji di level fungsi/pytest).

### Langkah pertama sesi berikutnya (Sesi 3)
1. Merge PR #8 lalu PR #9 (CI PR #9 sudah hijau). Bila ada commit baru, tunggu CI hijau lagi.
2. Setelah merge, rebuild backend produksi dan isi env baru bila perlu (`LOG_FORMAT=json`, `SEED_DEMO=false`). Frontend lama dan backend baru tidak cocok untuk unggahan langsung (tiket lama tanpa `purpose` ditolak), jadi deploy frontend dan backend berdekatan.
3. Lanjutkan sesuai prompt Sesi 3.
