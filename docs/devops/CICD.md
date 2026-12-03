# CI/CD Dexa Assessment

Workflow: `.github/workflows/ci.yml` (CI) dan `.github/workflows/deploy-backend.yml` (CD backend, opsional).
Diperbarui di Sesi 2 (branch `devops/sesi-2`).

## 1. Pemicu

| Workflow | Kapan jalan |
|---|---|
| CI | setiap `pull_request` ke branch mana pun, `push` ke `master`, dan manual (`workflow_dispatch`) |
| Deploy backend | setelah run CI **selesai hijau** untuk `push` ke `master` (`workflow_run`), atau manual |

`concurrency`: satu run CI per PR. Push baru ke PR yang sama membatalkan run lama (`cancel-in-progress` hanya untuk `pull_request`). Run di `master` tidak pernah dibatalkan. Deploy memakai grup `deploy-backend` tanpa pembatalan, jadi deploy berjalan berurutan.

## 2. Job CI

| Job | Isi | Jalan bila |
|---|---|---|
| `changes` | `dorny/paths-filter` menentukan bagian yang berubah | selalu |
| `frontend` | `npm ci` → `prisma generate` → build `packages/contracts` → **Biome lint** (`npx biome lint apps/frontend packages/contracts`) → typecheck contracts + frontend → `npx vitest run` → `next build` | ada perubahan di `apps/frontend`, `packages`, `tests`, `prisma`, `package*.json`, `tsconfig.json`, `biome.json`, `vitest*.ts`, atau `ci.yml` |
| `backend` | Postgres `pgvector/pgvector:pg16` sebagai *service*, `pip install -r requirements.txt mypy`, `pytest -q`, `mypy app` | ada perubahan di `apps/backend` atau `ci.yml` |
| `docker` | `docker build` `apps/backend/Dockerfile` dan `apps/frontend/Dockerfile` (konteks root), **tanpa push**, cache GitHub Actions | frontend atau backend berubah |
| `security` | `npm audit --omit=dev --audit-level=high` (bila frontend berubah), `pip-audit -r apps/backend/requirements.txt` (bila backend berubah), **gitleaks** atas working tree dan atas commit baru di PR/push (selalu) | selalu |
| `ci-status` | gagal bila salah satu job di atas `failure`/`cancelled`; job yang dilewati dianggap lulus | selalu |

Perubahan yang hanya menyentuh `docs/` atau file `.md` di root hanya menjalankan `changes`, `security` (gitleaks), dan `ci-status`.

Cache: npm (`actions/setup-node` dengan `cache: npm`), pip (`actions/setup-python` dengan `cache: pip` pada `apps/backend/requirements.txt`), layer Docker (`cache-from/to: type=gha`).

Pipeline **gagal** bila: lint Biome punya *error* (peringatan tidak menggagalkan), typecheck/tes/build gagal, pytest atau mypy gagal, image Docker tidak bisa dibangun, `npm audit` menemukan kerentanan **high** atau **critical** di dependensi produksi, `pip-audit` menemukan kerentanan, atau gitleaks menemukan secret.

### Catatan desain
- **Format Biome tidak dicek**, hanya aturan lint. Checkout Windows memakai CRLF, sehingga `biome check` gagal pada format untuk hampir semua file (DEBT-05 di `docs/audit/INITIAL_AUDIT.md`). Aktifkan `biome check` setelah line ending diseragamkan.
- **gitleaks tidak memindai seluruh riwayat.** Riwayat lama memuat kredensial Neon yang sudah tercatat sebagai SEC-01. Penanganannya adalah rotasi password, bukan menyembunyikan temuan. Yang dipindai: semua file di commit yang diuji, ditambah commit baru di rentang PR (`base..head`) atau push (`before..sha`). Konfigurasi ada di `.gitleaks.toml` (aturan bawaan, plus allowlist untuk baris `answerKey` rubrik yang terbaca sebagai kunci API, `package-lock.json`, `node_modules/`, `.next/`).
- **Tiga tes vitest lama dikeluarkan** (`tests/access-control.test.ts`, `tests/read-queries-contracts.test.ts`, `apps/backend/tests/classes.test.ts`). Ketiganya menguji backend TypeScript lama di `apps/backend/src` yang tidak di-deploy, dan dependensinya (Hono) hanya terpasang kebetulan lewat CLI `shadcn` (DEBT-01). Kontrol akses backend yang sebenarnya diuji di `apps/backend/tests/test_access_control.py` dan `test_submissions_upload.py`.
- `prisma generate` masih dibutuhkan karena beberapa tes unit meng-import tipe Prisma (DEBT-02).

## 3. Cara membaca hasil

1. Buka tab **Checks** di PR. Ringkasan cepat ada di **CI status**: hijau berarti semua job yang relevan lulus.
2. Job abu-abu "skipped" berarti bagian itu tidak berubah. Itu normal, misalnya `backend` dilewati pada PR yang hanya mengubah frontend.
3. Bila **frontend** merah, lihat langkah yang gagal:
   - *Lint (Biome)*: daftar error ada di log beserta file:baris.
   - *Typecheck*: error `tsc`.
   - *Unit tests*: nama tes yang gagal.
   - *Production build*: error webpack. Contoh nyata sebelumnya: `next/font` gagal mengunduh Google Fonts; font kini disimpan di repo, `apps/frontend/src/app/fonts`.
4. Bila **backend** merah: cari `FAILED tests/...` di log pytest, atau `error:` dari mypy.
5. Bila **security** merah:
   - *npm audit*: nama paket dan versi perbaikan. Jalankan `npm audit fix --package-lock-only`, lalu `npm ci`.
   - *pip-audit*: paket dan versi aman.
   - *gitleaks*: aturan dan `file:baris` (nilai disamarkan dengan `--redact`). **Jangan** menambahkan allowlist untuk secret asli. Cabut/rotasi secret-nya, lalu hapus dari kode.
6. Bila **docker** merah: biasanya `npm ci`/`pip install` di dalam image, atau file yang tidak ikut ter-copy.
7. Menjalankan ulang: tombol *Re-run failed jobs* di halaman run. Gunakan untuk kegagalan jaringan sesaat (unduhan paket), bukan untuk menutupi tes yang *flaky*.

### Menjalankan pemeriksaan yang sama secara lokal
```bash
npm ci && npx prisma generate && npm run build -w packages/contracts
npx biome lint apps/frontend packages/contracts
npm run typecheck -w packages/contracts -w apps/frontend
npx vitest run
npm run build -w apps/frontend
npm audit --omit=dev --audit-level=high

# Backend (butuh Postgres dengan nama database berakhiran _test)
cd apps/backend
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/ai_assessment_test \
INTERNAL_API_SECRET=<min-32-karakter> python -m pytest -q
python -m mypy app --config-file mypy.ini
pip-audit -r requirements.txt

# Secret
docker run --rm -v "$PWD:/repo:ro" zricethezav/gitleaks:v8.21.2 dir /repo --config /repo/.gitleaks.toml --redact
```

## 4. CD backend (opsional)

`deploy-backend.yml` memicu *Deploy Hook* Render setelah CI hijau di `master`, lalu melakukan *smoke test*:
`GET /health` harus `{"status":"ok"}`, lalu `GET /ready` harus HTTP 200 (status `ready`, atau `degraded` bila hanya model AI yang tidak tersedia). Workflow menunggu 90 detik, lalu mencoba ulang tiap 20 detik hingga ±12 menit.

| Pengaturan | Tempat | Isi |
|---|---|---|
| `RENDER_DEPLOY_HOOK_URL` | Secret repository | Render → service → Settings → Deploy Hook |
| `BACKEND_HEALTH_URL` | Variable repository | URL dasar backend, mis. `https://dexa-backend.onrender.com` |

Bila secret belum diset, job selesai **hijau** dengan anotasi "Deploy skipped", jadi tidak gagal. Bila variable belum diset, deploy tetap dipicu dan smoke test dilewati.

Keterbatasan: smoke test tidak bisa membedakan instance lama dan baru bila Render belum selesai mengganti instance. Karena itu ada jeda 90 detik di awal. Untuk kepastian, cek commit yang aktif di dashboard Render.

Frontend tidak punya workflow deploy: Vercel men-deploy sendiri dari integrasi Git (Preview untuk tiap PR, Production untuk `master`).

## 5. Status verifikasi (Sesi 2)

| Item | Status | Bukti |
|---|---|---|
| Job frontend (lint, typecheck, vitest, build) | PASS lokal dan CI (PR #9, run #61) | `npx biome lint` 0 error / 35 peringatan; typecheck lulus; vitest 7 file, 43 tes lulus; `next build` lulus |
| Job backend (pytest, mypy) | PASS lokal (kontainer Python 3.12 + pgvector) dan CI (PR #9, run #61) | `139 passed`; mypy 0 issue di 43 file |
| `npm audit --omit=dev --audit-level=high` | PASS lokal | `found 0 vulnerabilities` setelah `next` 16.5.0, `zod` 4.6.7, `shadcn` pindah ke devDependencies, `npm audit fix` (dompurify, source-map-js) |
| gitleaks working tree | PASS lokal untuk file ter-track | `gitleaks dir` (v8.21.2) hanya menemukan `.env` lokal yang tidak ter-track; `scratch/` (berisi SEC-01) dihapus |
| Job docker, pip-audit, gitleaks di CI | PASS (PR #9, run #61) | https://github.com/khairulihsanv/ai-assessment-copilot/actions/runs/47019789016 — semua job `success` |
| CD backend ke Render | BLOCKED | butuh akun Render dan secret `RENDER_DEPLOY_HOOK_URL` dari pemilik repo |
