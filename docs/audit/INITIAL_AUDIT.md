# Audit Awal Dexa Assessment (Sesi 1)

Tanggal: 2026-12-04 · Commit dasar: `6d40020` (master + merge PR #7) · Sesi 1 hanya membaca dan menjalankan pemeriksaan; kode aplikasi tidak diubah.

Status bukti memakai: PASS / FAIL / PARTIAL / NOT TESTED / BLOCKED. Setiap temuan menyebut file:baris atau output perintah.

---

## ⚠️ PERLU TINDAKAN SEGERA (pemilik repo)

**SEC-01 — CRITICAL — Kata sandi database Neon ada di repo publik, termasuk di versi terbaru.**

- Bukti: `scratch/test-speed.js:7` (masih ada di HEAD) berisi URL `postgresql://neondb_owner:<kata-sandi>@ep-…neon.tech/…`. Pola yang sama ada di history: commit `2c07527`, `c5010a8` (`lib/db/prisma.ts`, `scratch/test-speed.js`) dan `db44c9f` (`scratch/test-speed.js`). Pemindaian regex atas seluruh `git log --all -p` hanya menemukan kredensial Neon ini; tidak ada kunci Groq/Gemini/Tailscale/GitHub/PEM yang cocok.
- `gh api repos/khairulihsanv/ai-assessment-copilot` mengembalikan `{"private":false}`: repository **publik**, jadi kredensial itu bisa dibaca siapa saja.
- Nilai kata sandi sengaja **tidak** disalin ke dokumen ini.
- Yang harus dilakukan pemilik repo (tidak dilakukan di sesi ini, sesuai aturan: jangan tulis ulang history):
  1. Di dashboard Neon: reset kata sandi role `neondb_owner` (atau hapus project/branch bila database itu sudah tidak dipakai). Anggap data di sana sudah terbaca pihak lain.
  2. Perbarui `DATABASE_URL` di Vercel/Render/`.env` lokal bila database itu masih dipakai.
  3. Setelah kredensial diganti, hapus `scratch/` dari tracking di Sesi 5 (usulan: `git rm -r --cached scratch`; `.gitignore` sudah memuat `scratch/` tetapi file lama tetap ter-track). Membersihkan history (BFG/filter-repo) hanya setelah persetujuan pemilik, karena mengubah semua hash.
  4. Aktifkan GitHub secret scanning + push protection pada repo.

---

## 1. Ringkasan

| Area | Kondisi (bukti) |
|---|---|
| Backend (FastAPI) | `pytest`: 121 lulus. `mypy`: tidak ada masalah di 42 file. `pip-audit`: tidak ada kerentanan. |
| Frontend (Next.js 16.3.5) | `tsc` lulus, `vitest` 61 tes lulus, `next build` berhasil. `biome check`: **8 error (format) + 34 peringatan**. `npm audit --omit=dev`: **19 kerentanan (2 critical, 11 high, 6 moderate)**. |
| Keamanan | 1 CRITICAL (kredensial bocor), 1 CRITICAL dependensi (Next.js), beberapa HIGH/MEDIUM (lihat §4). Kontrol akses per-endpoint yang saya baca konsisten; belum diuji dinamis lintas peran. |
| CI | Hanya 2 job (frontend, backend). Tidak ada lint, audit dependensi, gitleaks, atau build Docker. Hanya berjalan untuk PR ke `main`/`master`. |
| Deploy | Frontend Vercel; backend Render/Docker + Tailscale. Situs Vercel tidak bisa dijangkau dari sandbox ini (proxy 403): **NOT TESTED**. |
| Repo | 385 file ter-track, 5,7 MB, `.git` 13 MB. Tidak ada file `.env` asli di git. Tidak ada artefak build ter-track. |

## 2. Inventaris repository

### 2.1 Struktur dan teknologi

- `apps/backend` (FastAPI, SQLAlchemy, Alembic): `app/routers` 12 router, `app/services` 13 modul, `app/models/models.py` 20 tabel, 6 migrasi Alembic. Python 3.12 di Dockerfile dan CI.
- `apps/frontend` (Next.js 16.3.5, React 19.2.8, Tailwind 4): 159 file ter-track; 34 route handler BFF di `src/app/api`, 20 halaman (`page.tsx`).
- `packages/contracts`: skema Zod bersama.
- Dokumentasi: `PRD.md`, `PRODUCT.md`, `DESIGN.md`, `README.md`, `docs/*`.
- Dependensi runtime backend (`apps/backend/requirements.txt`) memakai batas bawah `>=` tanpa pin dan tanpa lockfile → build tidak reproduktif (lihat DEP-04).

### 2.2 Endpoint backend (dari `apps/backend/app/routers`)

Semua kecuali `/health*`, `/auth/login`, `/auth/register` memakai `Depends(get_current_user)` (atau `get_upload_user` untuk unggah). Pemeriksaan peran/kepemilikan dilakukan di dalam handler.

| Router | Endpoint |
|---|---|
| health | `GET /health`, `GET /health/ready` |
| auth | `POST /auth/login`, `POST /auth/register`, `GET /auth/me`, `POST /auth/logout` |
| classes | `GET/POST /classes`, `POST /classes/join`, `GET/PATCH/DELETE /classes/{id}`, `POST /classes/{id}/regenerate-key` |
| rubrics | `GET/POST /classes/{id}/rubrics`, `GET/PATCH/DELETE /classes/{id}/rubrics/{rid}`, `GET /rubrics-hub` |
| assignments | `GET/POST /classes/{id}/assignments`, `GET/PATCH/DELETE …/{aid}`, `GET …/{aid}/result`, `POST …/{aid}/reference-documents`, `POST …/{aid}/reference-sets`, `GET /assignments-overview` |
| submissions | `GET/POST …/{aid}/submissions`, `POST …/{aid}/submissions/ocr-scan`, `GET /ocr/config`, `GET /submissions/{id}`, `POST /submissions/{id}/grade`, `GET …/grade/stream`, `GET …/grade/job`, `POST …/grade/cancel`, `POST …/finalize`, `POST …/revert-finalize`, `GET …/file`, `GET …/pages/{n}/image` |
| documents | `GET /document-versions/{id}`, `GET …/download`, `POST …/approve` |
| reference-sets | `POST /reference-sets/{id}/approve` |
| dashboard / analytics / grades | `GET /dashboard`, `GET /analytics`, `GET /grades`, `GET /grading-hub` |
| ai | `POST /ai/extract-text`, `GET /ai/status`, `POST /ai/test` |

### 2.3 Model data (`apps/backend/app/models/models.py`)

`users`, `classes`, `enrollments`, `rubrics`, `rubric_criteria`, `assignments`, `submissions`, `submission_versions`, `submission_pages`, `evaluation_runs`, `grade_revisions`, `documents`, `document_versions`, `document_chunks`, `chunk_embeddings`, `embedding_cache`, `jobs`, `reference_set_versions`, `reference_set_documents`, `evaluator_config_versions`. Migrasi: `8ccc2844ad01` (baseline) → `a1b2c3d4e5f6` → `b2c3d4e5f6a7` → `c3d4e5f6a7b8` (scan + halaman) → `d4e5f6a7b8c9` (revisi nilai) → `e5f6a7b8c9d0` (posisi kriteria).

### 2.4 Variabel lingkungan

Contoh ada di `.env.example`, `apps/backend/.env.example`, `apps/frontend/.env.example`. Wajib: `INTERNAL_API_SECRET` (≥32 karakter; backend gagal start bila kosong, `apps/backend/app/config.py`). Penting: `DATABASE_URL`, `CORS_ORIGINS`, `LLM_PROVIDER`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `OCR_ENGINE`, `OCR_VISION_PROVIDER`, `BACKEND_URL`, `BACKEND_PUBLIC_URL`, `COOKIE_SECURE`, `TS_AUTHKEY`. Berkas `.env*` selain contoh di-ignore (`.gitignore`) dan tidak ada yang ter-track.

### 2.5 Ukuran repo dan berkas besar

`git ls-files` + `du`: total 5,7 MB. Terbesar: `docs/dokumen-final/Dexa_Assessment_BRD_SRS.docx` (1,5 MB), `package-lock.json` (313 KB), 11 diagram PNG di `docs/dokumen-final/diagram/` (110–235 KB). Tidak ada `node_modules`, `.next`, `dist`, `__pycache__`, atau `.venv` yang ter-track.

### 2.6 Kode mati dan kandidat pembersihan (sudah dicari referensinya)

| Item | Referensi yang ditemukan | Kesimpulan |
|---|---|---|
| `apps/backend/src/` (32 file TS lama) | README menyebut tidak dipakai. Tetapi `tests/access-control.test.ts:15-17`, `tests/read-queries-contracts.test.ts:14-16`, dan `scripts/test-ai-grading.ts:2` mengimpornya, dan `npx vitest run` (langkah CI) menjalankan tes itu. | **Tidak dipakai produksi, tapi masih dipakai tes.** Menghapus tanpa memindahkan/menghapus tes itu merusak CI. Lihat DEAD-01. |
| `prisma/`, `neon.ts`, `@prisma/client`, `prisma` (frontend) | Tidak ada import `@prisma/client` di `apps/frontend/src`. Dipakai oleh `tests/authorization.integration.test.ts`, `prisma/seed.ts`, `apps/backend/src/db/prisma.ts`, dan langkah `npx prisma generate` di CI. | Hanya dipakai tes/skrip lama. Lihat DEAD-01. |
| `scratch/` (7 file) | `.gitignore` memuat `scratch/`, tetapi 7 file masih ter-track; tidak ada referensi dari kode aplikasi. Salah satunya memuat kredensial (SEC-01). | Aman dihapus dari tracking setelah kredensial diganti. |
| `scripts/` | `test-ai-grading.ts` (memakai backend lama), `benchmark_ollama.js`, `diagnosis.js`, `ai-stub-server.ts`, `test-db-server.ts`, `test-protocol-filter.ts`, `e2e-seed.ts`, `run-e2e-harness.ts`, `verify-real-ai.ts`. `package.json` hanya memanggil `run-e2e-harness.ts` dan `verify-real-ai.ts`. | Sebagian dipakai, sebagian kandidat hapus; putuskan di Sesi 5. |
| Dependensi frontend tanpa import di `apps/frontend/src`: `next-auth`, `@huggingface/transformers`, `jszip`, `bcryptjs`, `dompurify`, `@prisma/client`, `server-only`, `zod` (dipakai via `@dexa/contracts`) | `grep` di `apps/frontend/src`: 0 file. Referensi lain hanya di backend TS lama, skrip, dan `tsconfig.tsbuildinfo`. | Lihat DEP-01. |
| `/copilot` | `apps/frontend/src/app/(dashboard)/copilot/page.tsx` hanya `redirect("/dashboard")`; komentar: chat belum pernah dibuat. | Aman, sesuai prinsip "tidak ada chat assistant". |

## 3. Baseline pemeriksaan (perintah dan hasil apa adanya)

Lingkungan: sandbox Linux, Python 3.13, Node 22. Docker **tidak tersedia**; Postgres 16 + pgvector dipasang lewat apt untuk menjalankan tes. Hasil ini bukan hasil CI GitHub.

| Perintah | Hasil | Status |
|---|---|---|
| `cd apps/backend && python -m pytest -q` (Postgres lokal, `TEST_DATABASE_URL=…/ai_assessment_test`) | `121 passed, 21 warnings in 28.78s` (peringatan: `datetime.utcnow()` di tes, `HTTP_422_UNPROCESSABLE_ENTITY` deprecated, alembic `path_separator`) | PASS |
| `python -m mypy app --config-file mypy.ini` | `Success: no issues found in 42 source files` | PASS |
| `pip-audit -r requirements.txt` | `No known vulnerabilities found` (requirements tidak di-pin, jadi hasil berlaku untuk versi terbaru hari ini) | PASS |
| `npm ci` | **GAGAL**: `onnxruntime-node` postinstall `read ECONNRESET` (unduh binary diblokir proxy sandbox) | FAIL (lingkungan; lihat DEP-01) |
| `npm ci --ignore-scripts --no-audit --no-fund` | `added 519 packages` | PASS |
| `npx prisma generate` | exit 0 | PASS |
| `npm run build -w packages/contracts` | exit 0 | PASS |
| `npm run typecheck -w packages/contracts -w apps/frontend` | exit 0 | PASS |
| `npx vitest run` (root) | `Test Files 9 passed (9), Tests 61 passed (61)` | PASS |
| `cd apps/frontend && npm run build` (`next build --webpack`) | Compiled in 18,9 s, 28 halaman statis, semua route tercetak | PASS |
| `npx biome check apps/frontend` | `Found 8 errors. Found 34 warnings.` Delapan "error" adalah berkas yang perlu diformat (`internal.ts`, `scan-submission-panel.tsx`, `submission-uploader.tsx`, `student-dashboard.tsx`, `assignment-card.tsx`, `(marketing)/page.tsx`, `assignments/[assignmentId]/page.tsx`, `apps/frontend/vercel.json`). Peringatan: 29× `noExplicitAny`, 2× `noUnusedImports`, 1× `noUnusedVariables`, 1× `noUnusedFunctionParameters`, 1× suppression tak terpakai | FAIL |
| `npm audit --omit=dev` | `19 vulnerabilities (6 moderate, 11 high, 2 critical)` | FAIL |
| `npm run test:integration`, `npm run test:e2e` (Playwright) | Tidak dijalankan: butuh Postgres/Docker harness | NOT TESTED |
| Ukuran bundle | Next 16 tidak mencetak ukuran per route. `apps/frontend/.next/static` = 2,3 MB; chunk JS terbesar 241 KB (`1968-….js`), `framework` 190 KB, `polyfills` 113 KB | Dicatat |
| `docker build` backend/frontend | Docker tidak ada di sandbox | BLOCKED |
| Akses situs Vercel `dexa-assessment-8uqxuxklq-nebulateam.vercel.app` | `curl`: `403 Forbidden (agent proxy…)` | BLOCKED |

Rincian `npm audit` (paket langsung = dependensi yang kita deklarasikan):

- CRITICAL: `next` 16.0.0–16.4.4 (langsung; di antaranya RCE di `next/og` ImageResponse, kebocoran `use cache`); `cross-spawn` (transitif).
- HIGH langsung: `dompurify`, `zod`, `shadcn`. HIGH transitif: `@hono/node-server`, `@modelcontextprotocol/sdk`, `body-parser`, `hono`, `sharp`, `source-map-js`, `systeminformation`, `undici`.
- Banyak paket HIGH berasal dari `shadcn` (alat CLI yang dipasang sebagai dependensi runtime) dan `@huggingface/transformers`, bukan dari kode aplikasi.

## 4. Temuan

Format: **ID — Severity** · lokasi · bukti · dampak · usulan · sesi perbaikan.

### 4.1 Keamanan

**SEC-01** — lihat bagian "PERLU TINDAKAN SEGERA". Sesi: tindakan manual pemilik sekarang; pembersihan file di Sesi 5.

**SEC-02 — CRITICAL** · `apps/frontend/package.json:25` (`"next": "16.3.5"`) · `npm audit`: rentang rentan `16.0.0–16.4.4`, fix tersedia (`next`). Dampak: RCE `next/og` hanya relevan bila `ImageResponse` dipakai (tidak ada di `src`, NOT VERIFIED di runtime), namun advisory lain (kebocoran `use cache`, dll.) berlaku pada versi yang sama dan frontend ini dipublikasikan di internet. Usulan: naikkan Next ke versi ter-patch terbaru, jalankan build + tes, cek `node_modules/next/dist/docs` untuk perubahan. Sesi 5 (bila ingin lebih cepat, bisa di Sesi 2 bersama CI).

**SEC-03 — HIGH** · `apps/frontend/package.json:21` (`dompurify`), `zod`, `shadcn` · audit HIGH. `dompurify` tidak diimpor di `apps/frontend/src` (0 file), jadi hanya menambah permukaan serangan. Usulan: hapus `dompurify` bila memang tidak dipakai; naikkan `zod` ke ≥4.6.7; pindahkan `shadcn` ke devDependencies/jalankan via `npx`. Sesi 5.

**SEC-04 — HIGH** · Tidak ada pembatasan laju selain login: `grep` pembatas (`RateLimiter`) hanya dipakai di `app/routers/auth.py:25`. `POST /auth/register`, `POST /classes/join` (`classes.py:121`), `POST /ai/extract-text`, `POST /ai/test`, `POST …/grade`, unggah, dan `ocr-scan` tidak dibatasi. Pembatas login sendiri disimpan di memori proses (`security/dependencies.py:44`; hilang saat restart, kunci `ip:email`, IP yang terlihat backend adalah IP BFF/tunnel). Dampak: spam registrasi, brute force kode kelas, penyalahgunaan token AI (Groq berbayar/kuota), pemrosesan OCR berat. Usulan: pembatas per user dan per endpoint (mis. `slowapi` atau tabel/Redis), batas harian untuk endpoint AI. Sesi 5.

**SEC-05 — MEDIUM** · Kode kelas 6 karakter dibuat dengan `random.choices` (`apps/backend/app/routers/classes.py:28-30`), bukan generator kriptografis, ruang 36⁶ ≈ 2,2 miliar; digabung dengan SEC-04 (tanpa batas laju pada `/classes/join`). Dampak: pihak luar yang punya akun mahasiswa bisa menebak dan masuk kelas. Usulan: `secrets.choice`, batas laju, dan kode lebih panjang/berkedaluwarsa. Sesi 5.

**SEC-06 — MEDIUM** · Unggahan dibaca penuh ke memori sebelum ukuran diperiksa: `routers/ai.py:37`, `routers/assignments.py:655`, `routers/submissions.py:284`. Tidak ada batas ukuran body di tingkat server/ASGI. Dampak: memori habis (Render starter 512 MB) oleh satu permintaan besar. Usulan: batas `Content-Length` + baca bertahap. Sesi 2/5.

**SEC-07 — MEDIUM** · Bom dekompresi: DOCX diparse langsung dengan `python-docx` tanpa batas ukuran hasil ekstraksi/anggota zip (`services/extractor_service.py:79-93`); gambar memakai batas piksel bawaan Pillow tanpa `MAX_IMAGE_PIXELS` eksplisit (`services/ocr_service.py:87`, hanya `MAX_IMAGE_DIMENSION = 4096` setelah dibuka). Dampak: DOS memori/CPU. Usulan: periksa total ukuran terdekompresi zip dan set `Image.MAX_IMAGE_PIXELS`. Sesi 5. (Tes OCR/upload yang ada lulus; kasus bom tidak ada di tes: NOT TESTED.)

**SEC-08 — MEDIUM** · `POST /ai/test` mengembalikan `ollama_url` dan status kunci Groq ke **semua** pengguna login, termasuk mahasiswa (`routers/ai.py:60-67`); `POST /ai/extract-text` tersedia untuk semua peran dan mengembalikan pesan pengecualian mentah (`ai.py:49-50`, juga `submissions.py:690`). Dampak: kebocoran konfigurasi internal; penggunaan sumber daya oleh peran yang tidak perlu. Usulan: batasi ke dosen (atau admin), samarkan pesan error. Sesi 3 (halaman admin) / Sesi 5.

**SEC-09 — MEDIUM** · Sesi tanpa pencabutan: JWT 12 jam (`config.py` `ACCESS_TOKEN_EXPIRE_MINUTES`), logout hanya menghapus cookie (`routers/auth.py:169-172`). Token yang dicuri tetap sah sampai kedaluwarsa. Peran selalu diambil dari DB di backend (`security/dependencies.py:140`, bagus), tetapi UI frontend memakai klaim `role` dari token (`server/auth/auth.ts:72`). Usulan: masa berlaku lebih pendek + refresh atau versi token per user. Sesi 5.

**SEC-10 — LOW** · `apps/frontend/src/proxy.ts:20-25`: `iss`/`aud` hanya diperiksa bila ada (`payload.iss && …`). Token upload (`scope: upload`) juga diterima sebagai `dexa_session` oleh proxy karena tidak ada pemeriksaan `scope`; backend menolaknya untuk endpoint lain (`dependencies.py:121-127`), jadi dampak terbatas pada akses halaman. Usulan: wajibkan `iss`/`aud`, tolak token ber-`scope`. Sesi 5.

**SEC-11 — LOW** · Cookie backend `secure=False` (`routers/auth.py:67`, `:137`). Browser tidak pernah menerima cookie ini karena BFF yang menyetel cookie (`apps/frontend/src/app/api/auth/login/route.ts:64-76`, `Secure` bila produksi + https), jadi aman di praktik; hapus `Set-Cookie` backend agar tidak membingungkan. Sesi 5.

**SEC-12 — LOW** · Privasi/enumerasi: email gagal login dicatat di log INFO (`auth.py:42`); registrasi membedakan "Email sudah terdaftar" (`auth.py:99-104`); kata sandi minimal 6 karakter (`schemas/auth.py:27`), bcrypt cost 10 (`security/passwords.py:22`). Sesi 5.

**SEC-13 — LOW** · Parameter path dari BFF disisipkan ke URL backend tanpa `encodeURIComponent` (mis. `apps/frontend/src/app/api/classes/[classId]/route.ts:18`). Hanya mengarah ke endpoint backend yang sama dengan token milik pengguna sendiri, dan backend memeriksa kepemilikan, sehingga dampak kecil. Sesi 5.

**SEC-14 — LOW** · `apps/frontend/next.config.ts` tidak menyetel header keamanan (CSP, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`); `vercel.json` juga tidak. Backend produksi menyembunyikan `/docs` (`main.py:47-49`) dan detail error (`main.py:73`), bagus. Sesi 5.

**SEC-15 — LOW** · Image backend berjalan sebagai root (tidak ada `USER` di `apps/backend/Dockerfile`); CORS `allow_methods=["*"]`, `allow_headers=["*"]` dengan `allow_credentials=True` (`main.py:57-59`) dan asal dibatasi `CORS_ORIGINS`. Sesi 2/5.

**SEC-16 — LOW** · Penyimpanan: ekstensi berkas pengguna dipakai apa adanya pada nama berkas tersimpan (`services/storage_service.py:30`), nama panjang bisa menyebabkan error 500; path traversal dicegah lewat `Path(object_key).name` (`:26`). Sesi 5.

**Hal yang diperiksa dan tampak baik (dari membaca kode, belum diuji dinamis):**
- JWT: HS256 dipaksa, `iss`/`aud`/`exp`/`sub` wajib (`security/tokens.py`), pengguna diverifikasi ke DB di setiap permintaan.
- Tiket unggah terikat ke path persis dan ditolak di endpoint lain (`dependencies.py:121-127`).
- IDOR: `submissions.py` (`list`, `detail`, `file`, `pages/image`, `grade`, `finalize`, `revert-finalize`) memeriksa kepemilikan/peran/kelas; mahasiswa hanya melihat nilai berstatus `RELEASED` dan tidak melihat draf AI (`submissions.py:~880-925`).
- Kunci pendaftaran kelas hanya dikirim ke dosen/asisten (`classes.py:72-73`, `:341-342`).
- Validasi magic bytes PDF/DOCX/gambar ada (`extractor_service.py`, `ocr_service.py`).

### 4.2 Dependensi, kode mati, dan CI

**DEP-01 — HIGH (stabilitas build)** · `apps/frontend/package.json:15` memuat `@huggingface/transformers` yang menarik `onnxruntime-node`; postinstall-nya mengunduh binary dan **menggagalkan `npm ci`** di sandbox ini (`ECONNRESET`). Tidak ada import di `apps/frontend/src` (hanya `apps/backend/src/ai/embedding-local.ts`, backend lama). Dampak: install CI/Vercel rapuh dan lambat. Usulan: hapus bersama `next-auth`, `jszip`, `bcryptjs`, `@prisma/client`, `prisma`, `server-only` bila memang tidak dipakai (verifikasi ulang tes/skrip dulu). Sesi 5 (rencana), CI Sesi 2.

**DEAD-01 — MEDIUM** · Backend TS lama (`apps/backend/src`), `prisma/`, `neon.ts`, dan `scratch/` masih ter-track; tes root `tests/access-control.test.ts`, `tests/read-queries-contracts.test.ts`, `tests/authorization.integration.test.ts` menguji backend lama, bukan FastAPI, sehingga 18 dari 61 tes vitest (`access-control` dan `read-queries-contracts`, dijalankan terpisah: `Tests 18 passed`) memberi rasa aman terhadap backend yang tidak dipakai produksi, bukan FastAPI. Kontrol akses FastAPI diuji oleh pytest (`apps/backend/tests/test_access_control.py`). Usulan: tulis ulang cakupan penting ke pytest (sebagian sudah ada: `apps/backend/tests/test_access_control.py`), lalu hapus dengan persetujuan pemilik. Sesi 5.

**CI-01 — MEDIUM** · `.github/workflows/ci.yml`: trigger hanya PR ke `main`/`master` (sesuai prompt Sesi 2: semua branch), tidak ada `biome`, `npm audit`, `pip-audit`, gitleaks, build Docker, `concurrency`, filter path; backend CI memakai Python 3.12 sedangkan saya menjalankan 3.13; `npx prisma generate` masih diperlukan hanya karena tes lama. Sesi 2.

**DEP-04 — LOW** · `apps/backend/requirements.txt` tanpa pin versi atau lockfile; `pip-audit` hasilnya berubah-ubah menurut waktu. Sesi 2/5.

**LINT-01 — LOW** · `biome check` gagal (8 format + 34 peringatan); CI tidak menjalankannya sehingga tidak ketahuan. Sesi 5.

### 4.3 Arsitektur dan deploy

**ARCH-01 — MEDIUM** · Job draf AI hanya di memori proses (`services/grading_jobs.py` docstring; `docker-entrypoint.sh` memaksa `--workers 1`). Restart/redeploy menghilangkan job yang berjalan; skala horizontal tidak mungkin. Dicatat sebagai batasan, bukan bug. Sesi 3/5.

**ARCH-02 — MEDIUM** · Penyimpanan berkas di disk lokal (`STORAGE_DIR`); di Render diperlukan disk persisten (`render.yaml`, 1 GB). Tidak ada backup atau object storage. Sesi 2.

**ARCH-03 — MEDIUM** · Upload langsung ke backend (melewati batas 4,5 MB Vercel) **sudah ada sebagian**: tiket 600 detik terikat user + path (`apps/frontend/src/server/auth/internal.ts:43-73`, `src/app/api/upload-ticket/route.ts`, `backend get_upload_user`), tetapi hanya untuk `POST …/submissions`. `ocr-scan` dan unggah dokumen acuan dosen masih lewat BFF (`submissions/ocr-scan/route.ts`, `reference-documents/route.ts`), dan masa berlaku 10 menit, bukan 5 menit seperti rencana Sesi 2. Sesi 2: perluas, jangan buat ulang.

**DOC-01 — LOW** · Konteks Bersama menyebut "role ADMIN ada di enum". Pada kode: enum backend hanya `DOSEN`, `MAHASISWA` (`apps/backend/app/models/enums.py`), `register` menolak role lain (`auth.py:92-96`); `ADMIN` hanya ada pada tipe TypeScript frontend (`server/auth/auth.ts:5`). Halaman admin Sesi 3 butuh migrasi enum + cara membuat admin pertama. Sesi 3.

**PRIV-01 — nilai positif/dicatat** · Anonimisasi (`services/anonymizer.py`, `ANONYMIZE_STUDENT_DATA`), tidak ada skor pengganti saat model gagal (`llm_client.py` docstring baris 6; NFR-04), `suspectedManipulation` dipakai (`evaluator_service.py:546`, `:900`). Provider default Ollama lokal; Groq/Gemini hanya bila dikonfigurasi. Belum diuji dengan tes prompt injection baru (Sesi 5).

## 5. Fitur belum selesai / catatan produk

- Role ADMIN dan halaman admin belum ada (Sesi 3).
- Halaman `/settings` hanya berisi profil akun dan preferensi tampilan (`apps/frontend/src/app/(dashboard)/settings/page.tsx`); belum ada pengaturan AI. Halaman `/docs` ("Cara kerja AI") ada dan tidak termasuk matcher `proxy.ts`.
- Analytics dan ekspor: lihat `docs/audit/USER_FLOW_AUDIT.md`.
- Pemetaan nomor soal → kriteria rubrik belum ada (Sesi 4).
- Evaluasi akurasi OCR belum ada dataset (`data-uji/ocr/` tidak ada) → BLOCKED sampai pemilik menyediakan 20–30 foto + transkrip.

## 6. Prioritas perbaikan

| Urutan | Item | Sesi |
|---|---|---|
| 0 | SEC-01 (reset kata sandi Neon, secret scanning) | pemilik, sekarang |
| 1 | SEC-02, SEC-03, DEP-01 (naikkan Next, rapikan dependensi) + CI-01 (job audit/lint/gitleaks) | 2 (CI) lalu 5 |
| 2 | SEC-04, SEC-05, SEC-06, SEC-07, SEC-08 | 5 (SEC-08 sebagian di 3) |
| 3 | ARCH-03 (perluas upload langsung), ARCH-02 | 2 |
| 4 | DOC-01 + halaman admin + pengaturan AI | 3 |
| 5 | OCR (preprocessing, struktur jawaban, evaluasi) | 4 (evaluasi BLOCKED tanpa data uji) |
| 6 | DEAD-01, LINT-01, SEC-09–16, DEP-04, ARCH-01 | 5 |
| 7 | UI/UX | 6 |
| 8 | SRS/SKPL dan laporan akhir | 7 |
