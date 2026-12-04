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
