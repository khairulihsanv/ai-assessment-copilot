# Audit Awal Dexa Assessment (Sesi 1)

Tanggal audit: 2 Desember 2026 (diverifikasi ulang dan dilengkapi: 9 Desember 2026). Basis kode: `master` @ `6d40020` (branch kerja `audit/sesi-1`).
Peran: principal architect + QA lead, *production readiness review*. Sesi ini tidak mengubah kode aplikasi.

Status yang dipakai: **PASS / FAIL / PARTIAL / NOT TESTED / BLOCKED**. Setiap klaim merujuk ke
`file:baris` atau ke keluaran perintah di bagian [Baseline](#2-baseline-pemeriksaan-otomatis).

---

## PERLU TINDAKAN SEGERA

### SEC-01 · CRITICAL · Kredensial database Neon (role owner) ada di repo publik

| | |
|---|---|
| Lokasi | `scratch/test-speed.js:7` (masih ada di `HEAD`), riwayat `lib/db/prisma.ts` (commit `6f32972`, `db44c9f`), file scratch masuk di commit `c5010a8` |
| Bukti | `git grep -nE 'npg_[A-Za-z0-9]{8,}' HEAD` menemukan URL `postgresql://neondb_owner:<REDACTED>@ep-…-pooler.c-4.ap-southeast-1.aws.neon.tech/neondb`. API GitHub untuk `khairulihsanv/ai-assessment-copilot` menjawab `private: false, visibility: public`. Commit tersebut ada di semua branch remote, termasuk `origin/master`. |
| Dampak | Siapa pun yang membaca repo bisa terhubung ke database Neon sebagai pemilik: membaca/mengubah/menghapus semua data di sana (akun, hash kata sandi, jawaban mahasiswa, nilai) bila database itu masih hidup. |
| Langkah pemilik repo (sekarang, sebelum sesi 2) | 1. Masuk ke konsol Neon, **reset password role `neondb_owner`** (atau hapus project bila sudah tidak dipakai; produksi sekarang memakai Postgres di laptop). 2. Periksa log akses/branch Neon sejak 28 Sep 2026 untuk koneksi asing. 3. Bila data asli pernah ada di Neon: anggap bocor, beri tahu pihak terkait sesuai kebijakan kampus. 4. Aktifkan *Secret scanning* dan *Push protection* di Settings → Code security GitHub. 5. Menghapus dari riwayat git butuh *rewrite history* + force push; aturan sesi melarang agen melakukannya, jadi itu keputusan pemilik. Rotasi password (langkah 1) sudah cukup untuk menutup akses. |
| Perbaikan kode | Sesi 2: hapus `scratch/` dari repo dan tambahkan pemeriksaan secret (mis. gitleaks) di CI. |

### SEC-02 · HIGH · Secret JWT *fallback* pernah di-hardcode di riwayat git

| | |
|---|---|
| Bukti | Pencarian di seluruh riwayat (`git rev-list --all \| xargs git grep -nhE '(SECRET\|secret)… \|\| "<literal>"'`) menemukan 3 nilai literal untuk `AUTH_SECRET` / `INTERNAL_API_SECRET` (mis. commit `6f32972`: `secret: process.env.AUTH_SECRET \|\| "<REDACTED>"`). Kode sekarang menolak start tanpa secret (`apps/backend/app/config.py`, blok `if not settings.SECRET_KEY or len(...) < 32: raise RuntimeError`). Nilai `INTERNAL_API_SECRET` produksi di `.env` lokal dibandingkan secara lokal: **0 dari 3 cocok** (panjang 64 karakter). |
| Dampak | Lingkungan lama mana pun yang pernah berjalan tanpa env var (Vercel preview lama, Render, checkout lain `dexa_backend`) menerima token palsu yang ditandatangani dengan nilai publik itu. |
| Langkah pemilik repo | Pastikan setiap deployment yang masih hidup (Vercel Production *dan* Preview, kontainer `dexa_backend` dari checkout lain) memakai `INTERNAL_API_SECRET` sendiri yang panjang. Jangan pernah memakai ketiga nilai lama itu. |

---

## 1. Ringkasan

Dexa Assessment adalah monorepo dengan frontend Next.js 16 (BFF) di Vercel dan backend FastAPI + PostgreSQL/pgvector yang saat ini berjalan di laptop lewat Docker + Tailscale Funnel. Inti produk (kelas, rubrik, tugas, pengumpulan teks/PDF/DOCX/scan, draf AI dengan bukti, rilis nilai) **berfungsi di backend dan tertutup tes** (121 tes pytest lulus). Masalah utama ada di empat area:

1. **Keamanan repo**: kredensial database di repo publik (SEC-01).
2. **Alur dosen yang belum lengkap di UI**: edit rubrik selalu gagal (BUG-01), tarik rilis nilai tidak ada di UI (BUG-02), tidak ada UI untuk mengubah/menghapus kelas dan tugas atau menyimpan tugas sebagai draf (UX-01).
3. **Integritas data**: rilis nilai tidak atomik (BUG-03), edit rubrik mengganti ID kriteria (BUG-04).
4. **Operasional**: backend produksi bergantung pada laptop yang menyala (OPS-01), dependensi frontend punya 2 kerentanan kritis dari `npm audit` (SEC-10), banyak kode mati yang masih diuji CI (DEBT-01/02).

| Severity | Jumlah |
|---|---|
| CRITICAL | 1 (SEC-01) |
| HIGH | 6 (SEC-02, SEC-10, BUG-01, BUG-02, UX-01, OPS-01) |
| MEDIUM | 25 |
| LOW | 23 |
| INFO | 1 (PERF-04) |

Usulan pembagian sesi (asumsi, karena prompt sesi 2–7 belum ada di repo):
**Sesi 2** keamanan & secret · **Sesi 3** integritas data & alur nilai (backend) · **Sesi 4** frontend & kelengkapan alur UI · **Sesi 5** AI/RAG/OCR · **Sesi 6** performa, infrastruktur & deploy · **Sesi 7** kebersihan kode, CI, dependensi, dokumentasi.

---

## 2. Baseline pemeriksaan otomatis

Dijalankan 2 Des 2026 di laptop Windows. Python dan Docker Desktop tidak tersedia secara native untuk tes (Application Control memblokir DLL Python), jadi backend diuji di kontainer `dexa-pytest` (Python 3.12) dengan Postgres uji sementara `pgvector/pgvector:pg16` (database `ai_assessment_test`, tmpfs, dihapus setelahnya). Database produksi tidak disentuh.

| Pemeriksaan | Perintah | Hasil |
|---|---|---|
| Backend tes | `python -m pytest -q -p no:cacheprovider` | **PASS** — `121 passed, 21 warnings in 29.72s` |
| Backend tipe | `python -m mypy app --config-file mypy.ini` | **PASS** — `Success: no issues found in 42 source files` |
| Backend lint | `python -m ruff check app --ignore B008,BLE001,S110 --statistics` | **FAIL** — 60 temuan: 42 `EXE002` (mode file Windows), 13 `FURB167`, 3 `I001`, 1 `SIM102`, 1 `F401` |
| Audit Python | `pip-audit -r requirements.txt` | **PASS** — `No known vulnerabilities found` (versi terpasang: fastapi 0.162.0, starlette 1.10.0, SQLAlchemy 2.1.6, PyJWT 2.15.1, bcrypt 5.0.0, pypdf 6.21.4, python-multipart 0.0.33, pillow 13.0.0) |
| Frontend tipe | `npm run typecheck -w apps/frontend` | **PASS** — `tsc --noEmit` exit 0 |
| Unit tes | `npx vitest run` | **PASS** — `9 files, 61 tests passed` (lihat DEBT-01: sebagian menguji kode mati) |
| Lint frontend | `npx biome check apps/frontend` | **FAIL** — 87 error, 34 warning: 88 `format` (CRLF vs LF), 29 `noExplicitAny`, 2 `noUnusedImports`, 1 `useTemplate`, 1 `noUnusedVariables`, 1 `noUnusedFunctionParameters` |
| Build | `npm run build -w apps/frontend` (setelah `rm -rf apps/frontend/.next`) | **PASS** — semua route terdaftar, 3 file font lokal |
| Audit npm | `npm audit --omit=dev` | **FAIL** — 19 kerentanan: 2 critical, 10 high, 6 moderate, 1 low (SEC-10) |
| E2E Playwright | `tests/e2e/*.spec.ts` | **NOT TESTED** — tidak ada di CI, bergantung pada seed Prisma lama (`scripts/e2e-seed.ts`), DEBT-06 |
| Bukti tambahan | `TestClient(app).put("/classes/x/rubrics/y")` di kontainer backend | `405 {'detail': 'Method Not Allowed'}` (BUG-01) |
| Bukti tambahan | `bcrypt.hashpw(b"a"*80, gensalt())` di kontainer backend | `ValueError: password cannot be longer than 72 bytes` (BUG-05) |

**Ukuran bundle frontend** (dari `.next/static` setelah build; Next 16 tidak lagi mencetak tabel ukuran):
total JS klien 1.471 KB mentah di 93 file. Chunk terbesar: 236 KB (66 KB gzip), 196 KB (62 KB gzip), `framework` 185 KB (58 KB gzip), `main` 133 KB (38 KB gzip), `polyfills` 110 KB (39 KB gzip). CSS terbesar 104 KB.

**Ukuran repo**: 385 file ter-track, 5,8 MB di working tree; pack git 9,46 MiB. File terbesar: `docs/dokumen-final/Dexa_Assessment_BRD_SRS.docx` (1,5 MB), 11 PNG diagram (113–235 KB). Tidak ada artefak build/cache yang ter-commit (`git ls-files | grep -E "__pycache__|\.pyc$|\.next/|/dist/|tsbuildinfo|node_modules"` kosong). File `.env` yang ter-track hanya `*.env.example` (tiga file, tidak berisi nilai rahasia). Riwayat menyimpan blob besar yang sudah dihapus: `.agents/skills/impeccable/…` (1,1 MB) dan screenshot `stitch_modern_lms_collaboration_hub/` (330–847 KB).

---

## 3. Arsitektur dan teknologi (ringkas)

Detail dan diagram: [`docs/architecture/SYSTEM_ARCHITECTURE.md`](../architecture/SYSTEM_ARCHITECTURE.md).

| Lapisan | Teknologi | Lokasi |
|---|---|---|
| Frontend + BFF | Next.js 16.3.5 (webpack build), React, Tailwind, Base UI, sesi cookie HttpOnly `dexa_session` | `apps/frontend` → Vercel `sin1` |
| Backend | FastAPI 0.162, SQLAlchemy 2.1, Alembic, Pydantic 2, PyJWT, bcrypt | `apps/backend/app` → Docker di laptop + Tailscale Funnel |
| Database | PostgreSQL 16 + pgvector (20 tabel, 6 migrasi Alembic) | `apps/backend/app/models/models.py`, `apps/backend/alembic/versions/` |
| AI | Groq `openai/gpt-oss-120b` (produksi), Ollama, Gemini; embedding `nomic-embed-text` via Ollama | `app/services/llm_client.py`, `embedding_service.py` |
| OCR | RapidOCR lokal → model vision opsional (Groq Llama 4 Scout / Ollama qwen2.5vl) | `app/services/scan_pipeline.py`, `ocr_service.py`, `vision_ocr.py` |
| Kontrak | Zod schema bersama | `packages/contracts` |
| CI | GitHub Actions: frontend (typecheck, vitest, build) + backend (pytest, mypy) | `.github/workflows/ci.yml` |

Endpoint backend: 52 (daftar lengkap di dokumen arsitektur). File route BFF: 34 (termasuk 2 route warisan tanpa pemanggil, DEBT-11), berisi 47 panggilan ke backend. Semua panggilan cocok dengan endpoint yang ada **kecuali satu**: `PUT /classes/{id}/rubrics/{id}` (BUG-01).

**Inventaris struktur folder & dependensi utama:**
- Struktur root: `apps/frontend` (Next.js 16 + BFF), `apps/backend/app` (FastAPI aktif), `apps/backend/src` (backend TS lama, DEBT-09), `packages/contracts` (skema Zod bersama), `prisma/` (skema lama tidak dipakai backend, DEBT-02), `tests/` (unit Vitest + Playwright E2E), `scripts/`, `scratch/` (DEBT-03), `deploy/` (Tailscale), `docs/`.
- Dependensi frontend (`apps/frontend/package.json`): runtime aktif `next` 16.3.5, `react`/`react-dom` 19.2.8, `@base-ui/react`, `class-variance-authority`, `jsonwebtoken`, `server-only`, `tw-animate-css`, `zod`, `zustand`, `@dexa/contracts`, plus `lucide-react`/`clsx`/`tailwind-merge` (keliru ditaruh di `devDependencies`). Dependensi tidak terpakai/mati di `dependencies`: `@huggingface/transformers`, `@prisma/client`, `@tanstack/react-query`, `bcryptjs`, `cn`, `dompurify`, `jszip`, `mammoth`, `next-auth`, `pdf-parse`, `shadcn` (DEBT-02/08/10, SEC-10).
- Dependensi backend (`apps/backend/requirements.txt`): `fastapi`, `uvicorn[standard]`, `pydantic`, `pydantic-settings`, `pyjwt`, `bcrypt`, `python-multipart`, `psycopg[binary]`, `alembic`, `pgvector`, `httpx`, `pypdf`, `python-docx`, `python-pptx`, `rapidocr-onnxruntime`, `pypdfium2`, serta paket tidak dipakai/tes di produksi (`psycopg2-binary`, `passlib`, `pytest`, `pytest-asyncio`, OPS-05). Paket yang di-import langsung di kode tetapi belum dicantumkan eksplisit: `sqlalchemy` dan `pillow` (DEBT-10).

---

## 4. Daftar temuan

Format: **ID · severity · judul** — lokasi · bukti · dampak · usulan · sesi.

### 4.1 Keamanan

**SEC-01 · CRITICAL** — lihat bagian paling atas.

**SEC-02 · HIGH** — lihat bagian paling atas.

**SEC-03 · MEDIUM · Akun demo berkata sandi publik aktif di produksi**
- Lokasi: `docker-compose.yml:77` (`SEED_DEMO: ${SEED_DEMO:-true}`), `.env.example:57`, `apps/backend/app/seed_demo.py:7-8`, `README.md:68-69`, tombol isi otomatis di `apps/frontend/src/app/(auth)/login/page.tsx:11-12`, kartu kredensial di `apps/frontend/src/app/(marketing)/page.tsx:1290-1334`.
- Bukti: log backend produksi 26 Nov 2026 menunjukkan `Demo data ready: dosen.demo@example.com / mahasiswa.demo@example.com, class key DEMO01` saat start.
- Dampak: siapa pun bisa masuk sebagai dosen demo, menjalankan draf AI (memakan kuota Groq harian), dan melihat data kelas demo. Keputusan produk "pendaftaran dosen terbuka untuk demo" membuat risiko ini diterima sebagian; biaya kuota AI tetap terbuka.
- Usulan: matikan `SEED_DEMO` di produksi atau batasi akun demo (tanpa AI / kuota per hari). Sesi 2.

**SEC-04 · MEDIUM · Mahasiswa melihat email semua teman sekelas**
- Lokasi: `apps/backend/app/routers/classes.py:208` (`"email": e.user.email` untuk semua enrollment, tanpa cek peran).
- Dampak: kebocoran data pribadi antar-mahasiswa.
- Usulan: kirim email hanya ke dosen/asisten. Sesi 2.

**SEC-05 · MEDIUM · Kode kelas memakai `random`, endpoint gabung tanpa batas percobaan**
- Lokasi: `apps/backend/app/routers/classes.py:30` (`random.choices(chars, k=6)`), `classes.py:122` (`join_class` tanpa rate limit).
- Dampak: 36⁶ ≈ 2,2 miliar kombinasi, tetapi tanpa batas percobaan kode bisa ditebak secara otomatis.
- Usulan: `secrets.choice`, rate limit per pengguna. Sesi 2.

**SEC-06 · LOW · Detail rubrik bisa dibaca bukan anggota kelas**
- Lokasi: `apps/backend/app/routers/rubrics.py:133` (`get_rubric_detail`: tidak ada `403` bila bukan dosen/anggota). Kunci jawaban tetap disembunyikan untuk non-privileged.
- Usulan: cek keanggotaan. Sesi 2.

**SEC-07 · LOW · `/ai/test` membuka konfigurasi ke semua pengguna** — `apps/backend/app/routers/ai.py:66` mengembalikan `OLLAMA_BASE_URL` ke siapa pun yang login, termasuk mahasiswa. Usulan: khusus dosen atau hapus. Sesi 2.

**SEC-08 · LOW · Cookie backend `secure=False`** — `apps/backend/app/routers/auth.py:67` dan `:137`. BFF memakai cookie sendiri yang sudah benar, tetapi backend publik lewat HTTPS Funnel tetap menyetel cookie tanpa `Secure`. Sesi 2.

**SEC-09 · LOW · Enumerasi email** — pesan "Email sudah terdaftar" (`auth.py:103`) dan login yang langsung `401` tanpa bcrypt bila email tidak ada (`auth.py:41`) membedakan email terdaftar. Sesi 2.

**SEC-10 · HIGH · `npm audit`: 2 critical, 10 high**
- Bukti (`npm audit --omit=dev --json`): `next` 16.3.5 **critical** ("Remote Code Execution in next/og ImageResponse", perbaikan `next@16.5.0`); `cross-spawn` critical; high: `zod` (langsung, perbaikan major 4.6.7), `undici`, `sharp`, `body-parser`, `hono`, `@hono/node-server`, `@modelcontextprotocol/sdk`, `source-map-js`, `systeminformation`, `shadcn` (langsung).
- Konteks: `next/og` tidak dipakai (`grep -rn "next/og\|ImageResponse" apps/frontend/src` kosong), jadi jalur RCE yang dilaporkan tidak terjangkau, tetapi versi tetap harus naik. `shadcn` ada di `dependencies` (`apps/frontend/package.json:31`) padahal itu CLI; ia membawa `hono`, `@modelcontextprotocol/sdk`, dsb. ke produksi.
- Usulan: naikkan `next` ke ≥16.5.0, pindahkan `shadcn` ke `devDependencies`, `npm audit fix`. Sesi 7 (atau sesi 2 bila ingin cepat).

**SEC-11 · MEDIUM · Postgres dan backend dipublikasikan ke semua antarmuka, kontainer berjalan sebagai root**
- Lokasi: `docker-compose.yml:21` (`"${POSTGRES_PORT:-5432}:5432"`), `:82`, `:117`; tidak ada direktif `USER` di `apps/backend/Dockerfile` maupun `apps/frontend/Dockerfile`.
- Dampak: Postgres produksi terbuka ke jaringan lokal (Wi-Fi kampus/kos) dengan kata sandi dari `.env`.
- Usulan: bind `127.0.0.1:`, tambah pengguna non-root. Sesi 6.

**SEC-12 · LOW · Rate limit login di memori dan per IP BFF** — `apps/backend/app/security/dependencies.py:44`, kunci `IP:email` di `auth.py:22`. Di balik Vercel, IP adalah egress Vercel, dan batas hilang saat restart. Sesi 2.

**SEC-13 · LOW · Detail exception bocor bila `NODE_ENV` bukan `production`** — `apps/backend/app/main.py:73`. Compose memakai `production`, tetapi deploy lain (Render, run manual) bisa lupa. Sesi 2.

### 4.2 Bug fungsional dan integritas data

**BUG-01 · HIGH · Edit rubrik selalu gagal (405)**
- Lokasi: `apps/frontend/src/components/features/rubric-editor.tsx:315` (`method = initialData?.id ? "PUT" : "POST"`) → BFF `apps/frontend/src/app/api/classes/[classId]/rubrics/[rubricId]/route.ts:60` (`export async function PUT`, meneruskan `method: "PUT"`) → backend hanya `@rubrics_router.patch` di `apps/backend/app/routers/rubrics.py:182`.
- Bukti: `TestClient(app).put("/classes/x/rubrics/y")` → `405 Method Not Allowed`.
- Dampak: dosen tidak bisa memperbaiki rubrik; satu-satunya jalan hapus lalu buat ulang.
- Usulan: BFF meneruskan `PATCH`. **Perbaiki bersama BUG-04**, karena begitu edit berfungsi, ID kriteria berganti. Sesi 3.

**BUG-02 · HIGH · Tarik rilis nilai tidak bisa dilakukan dari aplikasi**
- Lokasi: backend `POST /submissions/{id}/revert-finalize` di `apps/backend/app/routers/submissions.py:1496`; tidak ada route BFF (`apps/frontend/src/app/api/submissions/[submissionId]/` hanya punya `file`, `finalize`, `grade/*`, `pages`) dan tidak ada pemanggil di UI (`grep -rniE "revert|withdraw|tarik" components app` tidak menemukan tombol).
- Dampak: setelah nilai dirilis, mahasiswa ditolak mengumpulkan ulang dengan pesan "Hubungi dosen bila perlu dibuka kembali" (`submissions.py:435`), tetapi dosen tidak punya tombol untuk membukanya. Rilis ulang (koreksi nilai) tetap bisa lewat finalize dengan `expectedReleasedGradeId`.
- Usulan: route BFF + tombol "Tarik rilis" dengan alasan. Sesi 4.

**BUG-03 · MEDIUM · Rilis nilai tidak atomik**
- Lokasi: `apps/backend/app/routers/submissions.py:1468-1473` (`db.add(new_grade); db.commit()` lalu `sub.releasedGradeId = new_grade.id; db.commit()`), pemeriksaan "optimistic" tanpa kunci baris.
- Dampak: dua rilis bersamaan bisa menghasilkan dua `GradeRevision` berstatus `RELEASED`; kegagalan di antara dua commit meninggalkan nilai `RELEASED` tanpa penunjuk.
- Usulan: satu transaksi + `SELECT … FOR UPDATE` atau update bersyarat. Sesi 3.

**BUG-04 · MEDIUM · Edit rubrik mengganti semua ID kriteria**
- Lokasi: `apps/backend/app/routers/rubrics.py:205` (`# Replace criteria` → delete lalu insert).
- Dampak: `GradeRevision.perCriterionFinal` dan draf AI lama merujuk `criterionId` yang sudah hilang, sehingga rincian nilai mahasiswa (`assignments.py` endpoint `/result`) tidak lagi cocok dengan kriteria.
- Usulan: update di tempat berdasarkan `id`, atau versi rubrik; tolak edit struktur bila sudah ada nilai rilis. Sesi 3.

**BUG-05 · MEDIUM · Daftar dengan kata sandi >72 byte → 500**
- Lokasi: `apps/backend/app/schemas/auth.py:27` (`password: str = Field(min_length=6)` tanpa `max_length`), `app/security/passwords.py` memanggil `bcrypt.hashpw`.
- Bukti: bcrypt 5.0.0 terpasang; `hashpw(b"a"*80)` → `ValueError`.
- Usulan: `max_length=72` (byte) di skema register dan login. Sesi 3.

**BUG-06 · MEDIUM · `pages_meta` tidak divalidasi → 500**
- Lokasi: `apps/backend/app/routers/submissions.py:563` (`int(x.get("pageNumber", 0))`), `:596` (`p.get("confirmedText", "").strip()` gagal untuk `null`).
- Usulan: skema Pydantic untuk metadata scan. Sesi 3.

**BUG-07 · LOW · Label "Terlambat" memakai waktu pengumpulan pertama**
- Lokasi: `apps/frontend/src/app/(dashboard)/classes/[classId]/assignments/[assignmentId]/page.tsx:275` (`new Date(sub.createdAt)`); versi baru yang dikirim lewat tenggat tidak ditandai.
- Usulan: pakai `submittedAt` versi aktif, hitung di backend. Sesi 4.

**BUG-08 · LOW · Batas ukuran tidak konsisten** — hardcode 10 MB di `apps/backend/app/routers/ai.py:38`, `assignments.py:656`, `submissions.py:739`, sedangkan `MAX_FILE_SIZE_MB` = 25. Sesi 3.

**BUG-09 · LOW · Error parsing form ditelan** — `apps/backend/app/routers/submissions.py:521` hanya `logger.warning`, lalu alur lanjut seolah tidak ada berkas dan menampilkan "Harap unggah file". Sesi 3.

**BUG-10 · MEDIUM · Approve dokumen acuan bisa berbarengan dengan ekstraksi latar** — `apps/backend/app/routers/documents.py:118` mengizinkan status `UPLOADED` sementara task latar (`assignments.py` `process_document_version_background`) masih membuat chunk → chunk ganda. Sesi 5.

**BUG-11 · LOW · Retrieval dokumen acuan memakai semua versi yang pernah disetujui; Reference Set tidak dipakai** — query di `apps/backend/app/routers/submissions.py:1031` hanya menyaring `extractionStatus = 'APPROVED'`; `ReferenceSetVersion` tidak dirujuk di layanan penilaian. Sesi 5.

**BUG-12 · MEDIUM · Ekstraksi dokumen acuan `.txt`/`.pptx` rusak dan unggah tanpa validasi tipe berkas**
- Lokasi: `apps/backend/app/routers/assignments.py:63` (`ext = "PDF" if version.mimeType == "application/pdf" or version.originalName.endswith(".pdf") else "DOCX"` — case-sensitive dan rawan `AttributeError` bila `originalName` `None`), `assignments.py:655-660` (tidak memvalidasi ekstensi/MIME sebelum menyimpan ke storage), dan `apps/backend/app/routers/documents.py:134-139` (`approve_document_version` hanya mengenali `.pdf`/`.docx` lalu jatuh ke `"TEXT"` untuk `.pptx`).
- Dampak: materi acuan `.txt` atau `.pptx` gagal diekstrak dengan benar meskipun `extractor_service.py` mendukung keduanya, dan berkas bertipe sembarang bisa tersimpan ke disk.
- Usulan: validasi ekstensi yang diizinkan (`.pdf`, `.docx`, `.txt`, `.pptx`) di `upload_reference_document` dan gunakan fungsi deteksi tipe berkas yang seragam. Sesi 5.

**DATA-01 · MEDIUM · Tenggat tugas lama tersimpan dalam jam WIB**
- Konteks: sejak PR #4 (26 Nov 2026) kolom waktu disimpan sebagai UTC (`UTCDateTime` di `apps/backend/app/models/models.py`). Tugas yang dibuat sebelumnya lewat form lama tersimpan dengan jam WIB tanpa zona waktu, sehingga sekarang tampil +7 jam.
- Usulan: daftar tugas yang dibuat sebelum 26 Nov dan minta dosen menyimpan ulang tenggatnya, atau migrasi data satu kali setelah persetujuan pemilik. **Tidak boleh dijalankan tanpa izin** (data produksi). Sesi 3.

### 4.3 Fitur belum selesai / UX

**UX-01 · HIGH · Tidak ada UI untuk mengelola kelas dan tugas setelah dibuat**
- Bukti: backend punya `PATCH/DELETE /classes/{id}` dan `PATCH/DELETE /classes/{id}/assignments/{id}`, dan BFF-nya ada (`apps/frontend/src/app/api/classes/[classId]/route.ts`, `…/assignments/[assignmentId]/route.ts`), tetapi tidak ada pemanggil di komponen (`grep -rnE 'method: "(PATCH|DELETE|PUT)"' components app` hanya menemukan hapus rubrik dan edit rubrik).
- Dampak: dosen tidak bisa mengubah judul, instruksi, tenggat, rubrik, atau status tugas; tidak bisa mengarsipkan atau menghapus kelas. Tugas selalu dibuat `PUBLISHED` (`create-assignment-form.tsx:56`, `assignments-view.tsx:170`), jadi status `DRAFT` tidak pernah dipakai.
- Usulan: halaman edit tugas & kelas, simpan sebagai draf. Sesi 4.

**UX-02 · MEDIUM · Dokumen acuan dan Reference Set hanya ada di backend** — endpoint `POST …/reference-documents`, `…/reference-sets`, `/document-versions/*`, `/reference-sets/{id}/approve` dan route BFF-nya ada, tetapi tidak ada komponen yang memanggilnya. Dosen tidak bisa mengunggah materi acuan untuk RAG. Sesi 5.

**UX-03 · LOW · Peran ADMIN tanpa halaman** — ada di enum, tanpa UI (sesuai konteks proyek). Catat sebagai *future enhancement*.

**UX-04 · LOW · Rubrik tidak bisa diedit setelah tugas dinilai tanpa peringatan** — terkait BUG-04; UI tidak memberi tahu bahwa mengubah rubrik memengaruhi nilai yang sudah dirilis. Sesi 4.

**UX-05 · MEDIUM · Tidak ada `error.tsx` / `not-found.tsx` dan kegagalan backend tampil sebagai state kosong atau 404 palsu**
- Lokasi: tidak ada berkas `error.tsx` maupun `not-found.tsx` di seluruh `apps/frontend/src/app/`; `apps/frontend/src/app/(dashboard)/assignments/page.tsx:20` (`throw new Error("Gagal memuat ringkasan tugas dari server")`); `classes/page.tsx:21-22`, `grading/page.tsx:13,23`, `rubrics/page.tsx:21-27`, `dashboard/page.tsx:46-50` (`StudentDashboard` tidak menerima prop `unavailable`) mengabaikan status `ok=false`; `classes/[classId]/page.tsx:48-50` (dan halaman detail dinamis lain) memanggil `notFound()` untuk semua `!res.ok` termasuk 503 backend offline.
- Dampak: saat backend mati/error, `/assignments` jatuh ke layar error generik Next.js, `/classes` menampilkan "Belum Ada Kelas", `/rubrics` menampilkan "Belum Ada Kelas Kuliah", `/grading` dan beranda mahasiswa kosong tanpa pemberitahuan gangguan, serta halaman detail menampilkan 404 palsu.
- Usulan: tambahkan `app/(dashboard)/error.tsx` dan `app/not-found.tsx`, tampilkan banner gangguan pada semua halaman daftar dan `StudentDashboard` saat `!ok`, dan bedakan `404` dari `5xx`. Sesi 4.

### 4.4 Performa

**PERF-01 · MEDIUM · Kerja sinkron di route `async`** — `apps/backend/app/routers/documents.py:102` (`async def approve_document_version`) mengekstrak teks secara sinkron (`:140`) dan membuat embedding satu per satu per chunk (`:172`); `submissions.py:616` dan `:709` serta `assignments.py:660` (`async def upload_reference_document`) memanggil `storage.save_sync` langsung di route `async`; `rubrics.py:75` (`create_rubric`) dan `:183` (`update_rubric`) memakai `async def` dengan `db: Session` sinkron serta pemanggilan `generate_embedding` berurutan per kriteria. Dengan satu worker uvicorn, ini menahan permintaan lain. Sesi 6.

**PERF-02 · MEDIUM · Gambar scan yang tidak jadi dikumpulkan tidak pernah dihapus** — `apps/backend/app/routers/submissions.py:330` menyimpan setiap halaman yang dipindai ke storage; tidak ada pembersihan. Mahasiswa bisa memenuhi disk laptop produksi. Sesi 6.

**PERF-03 · MEDIUM · Unggahan dibaca utuh sebelum cek ukuran** — `submissions.py:284` (`await up_file.read()` untuk hingga 40 file), `assignments.py:655`. Sesi 6.

**PERF-04 · INFO · Latensi jaringan mendominasi** — diukur 26 Nov 2026: handler backend 10–40 ms (TestClient in-process, 19 endpoint), tetapi satu panggilan Vercel → Funnel → laptop ±280 ms (hangat) dan >1 s (dingin). Mitigasi sudah masuk di PR #7 (gzip, `staleTimes.dynamic=30`, payload daftar tanpa `rawModelOutput`). Sisa perbaikan hanya dengan memindahkan backend ke server yang dekat dengan Vercel. Sesi 6.

**PERF-05 · LOW · Satu antrean AI global** — `apps/backend/app/services/grading_jobs.py:94` (`asyncio.Semaphore(1)`): draf panjang satu dosen (bisa >3 menit dengan baca bertahap) menahan draf dosen lain. Disengaja untuk satu worker; perlu dicatat untuk skala. Sesi 5/6.

### 4.5 AI dan OCR

Kondisi (dari kode dan uji nyata 26 Nov 2026): draf dibaca bertahap sampai habis (`LLM_MAX_READ_PASSES`, `LLM_TOKENS_PER_MINUTE`), identitas disamarkan (`app/services/anonymizer.py`), kutipan diverifikasi ke teks asli, total dihitung server (`evaluator_service.py:399`), tidak ada skor pengganti bila model gagal. Uji nyata Groq: 237/237 bagian dibaca dalam 3 putaran, 164 detik, ±12.600 token. OCR: RapidOCR → vision opsional, terkonfigurasi `OCR_VISION_PROVIDER=none` secara bawaan.

Temuan:
- **AI-01 · MEDIUM · Akurasi draf AI belum diukur terhadap penilaian manusia.** `data-uji/hasil_ai_vs_manusia.csv` ada secara lokal (tidak ter-track, `.git/info/exclude`), tetapi tidak ada laporan perbandingan terbaru setelah prompt `rubric-grounded-v5`. **NOT TESTED** di sesi ini. Sesi 5.
- **AI-02 · LOW · Kuota Groq gratis menjadi batas throughput** — 8.000 token/menit; baca bertahap menaikkan pemakaian ±2,4× untuk laporan panjang. Sesi 5.
- **AI-03 · LOW · Akurasi OCR tulisan tangan belum diverifikasi** dengan data nyata. **NOT TESTED**. Sesi 5.
- BUG-10, BUG-11, UX-02 (di atas).

### 4.6 CI, deploy, operasional

**OPS-01 · HIGH · Backend produksi bergantung pada laptop dan Docker Desktop**
- Bukti: 2 Des 2026 Docker Desktop mati (`docker info` gagal), sehingga backend produksi tidak dapat dijangkau sampai Docker dinyalakan; setelah dinyalakan `docker ps` menunjukkan `dexa-assessment-backend-1 Up (healthy)`. Satu worker, job AI di memori (hilang saat restart).
- Usulan: jadwal uptime / server tetap; minimal *runbook* dan pemantauan `/health`. Sesi 6.

**OPS-02 · MEDIUM · Tidak ada cadangan database produksi yang terdokumentasi** — tidak ditemukan skrip/cron backup untuk volume `postgres_data` di repo (`docker-compose.yml`, `scripts/`). Status **NOT VERIFIED** (bisa saja dilakukan manual di luar repo). Sesi 6.

**OPS-03 · MEDIUM · Kontainer checkout lain ikut menyala** — `dexa_backend` dan `dexa_postgres` (proyek compose `ai-assessment-copilot`) otomatis hidup bersama produksi saat Docker dinyalakan (`docker ps`, 2 Des 2026). Membingungkan dan memakan port/RAM. Sesi 6.

**OPS-04 · MEDIUM · CI tidak menjalankan lint, audit, atau E2E** — `.github/workflows/ci.yml` tidak memuat `biome`, `ruff`, `npm audit`, `pip-audit`, atau Playwright (0 kemunculan `biome|ruff`). Sesi 7.

**OPS-05 · MEDIUM · Dependensi Python tidak dipatok** — `apps/backend/requirements.txt` memakai `>=` untuk semua paket. Insiden 26 Nov 2026: rebuild memasang PyJWT 2.15.1 yang menolak token dengan `iat` 1 detik di masa depan, sehingga draf AI gagal 401 sampai PR #5. `pytest`, `passlib`, `psycopg2-binary` juga ikut ke image produksi padahal tidak dipakai aplikasi. Sesi 7.

**OPS-06 · LOW · Konfigurasi deploy usang** — `vercel.json` (root) menonaktifkan branch `feat/paket-a-auth` yang sudah tidak relevan; `render.yaml` menjelaskan Render berbayar (`plan: starter`, disk) padahal produksi di laptop. Sesi 6/7.

### 4.7 Technical debt dan kode mati

**DEBT-01 · MEDIUM · Unit tes root menguji backend TypeScript lama** — `tests/access-control.test.ts` dan `tests/read-queries-contracts.test.ts` meng-import `../apps/backend/src/app.js`. CI menjalankan tes ini (`npx vitest run`), sehingga 61 tes "lulus" memberi rasa aman palsu untuk kontrol akses. Sesi 7.

**DEBT-02 · MEDIUM · Sisa Prisma** — `prisma/` (schema, migrasi, seed), `@prisma/client` dan `prisma` di `apps/frontend/package.json:16,52`, `npx prisma generate` di CI. Modul frontend `server/db/public-selects`, `server/config/database-url`, `server/config/rag-config`, `server/storage/storage`, `server/ai/extract-text`, `server/auth/class-access`, `lib/validators/auth` **tidak di-import oleh kode aplikasi** (0 importer di `apps/frontend/src`), hanya oleh tes root. Sesi 7.

**DEBT-03 · MEDIUM · `scratch/` ter-track** — 7 file, termasuk kredensial SEC-01; hanya dirujuk dokumen lama (`docs/implementation/00-status.md`, `repository-hygiene.md`). Sesi 2 (hapus) / 7.

**DEBT-04 · LOW · `scripts/` sebagian besar tidak dirujuk** — tanpa rujukan di package.json/CI/README/docs: `diagnosis.js`, `diagnosis_part2.js`, `e2e-seed.ts`, `inspect_enums.py`, `inspect_models.py`, `test-ai-grading.ts`, `test-db-probe.ts`, `test-prisma-single.ts`, `test-protocol-filter.ts`, `verify_persistence.py`, `verify_restore.py`. Sisanya dirujuk satu kali (README/dokumen). Sesi 7.

**DEBT-05 · LOW · Lint gagal** — Biome 87 error (88 diagnosa format karena CRLF), Ruff 60 (42 `EXE002` karena mode file Windows). Perlu konfigurasi line ending/aturan sebelum lint dimasukkan ke CI. Sesi 7.

**DEBT-06 · LOW · Playwright E2E usang** — `tests/e2e/*.spec.ts` (5 file) bergantung pada `scripts/e2e-seed.ts` yang memakai Prisma. Sesi 7.

**DEBT-07 · LOW · Logika total berbobot ada dua** — frontend `apps/frontend/src/components/features/ai-review-panel.tsx:156` dan backend `apps/backend/app/services/evaluator_service.py:399`. Backend tetap otoritatif (finalize menghitung ulang), FE hanya pratinjau. Catat agar rumusnya tetap sama. Sesi 7.

**DEBT-08 · LOW · React Query terpasang tanpa pemakaian** — `QueryClientProvider` di `apps/frontend/src/components/query-provider.tsx:3`, tetapi tidak ada `useQuery`/`useMutation` di seluruh `apps/frontend/src`. Sesi 7.

**DEBT-09 · LOW · `print` dan legacy TS backend** — `apps/backend/app/routers/assignments.py:90` memakai `print` untuk error; `apps/backend/src/` (TS lama) masih ter-track dan dirujuk oleh `scripts/test-ai-grading.ts` serta dua tes root. Sesi 7.

**DEBT-10 · MEDIUM · Banyak dependensi produksi frontend tidak dipakai dan dependensi langsung backend tidak dideklarasikan**
- Lokasi: `apps/frontend/package.json:15-34` mencantumkan `@huggingface/transformers`, `next-auth` (`^5.0.0-beta.32`), `bcryptjs`, `dompurify`, `jszip`, `cn` (0 import di `apps/frontend/src`), serta `mammoth` dan `pdf-parse` (hanya dipakai modul mati `src/server/ai/extract-text.ts`); sementara `lucide-react`, `clsx`, dan `tailwind-merge` berada di `devDependencies` bukan `dependencies`. Di backend, `apps/backend/requirements.txt` tidak mencantumkan `sqlalchemy` dan `pillow` meski keduanya di-import langsung di kode aplikasi (hanya terpasang transitif).
- Dampak: memperbesar `node_modules`, memperluas permukaan kerentanan `npm audit`, dan membuat instalasi backend bergantung pada dependensi transitif.
- Usulan: hapus paket tidak terpakai di frontend, rapikan klasifikasi `dependencies`/`devDependencies`, dan deklarasikan `sqlalchemy` serta `pillow` di `requirements.txt`. Sesi 7.

**DEBT-11 · LOW · Dua route BFF warisan tanpa pemanggil**
- Lokasi: `apps/frontend/src/app/api/auth/[...nextauth]/route.ts` (stub NextAuth lama, 0 pemanggil) dan `apps/frontend/src/app/api/classes/[classId]/enroll/route.ts` (duplikat `/api/classes/join` yang mengabaikan parameter `classId`, 0 pemanggil).
- Usulan: hapus kedua route saat pembersihan kode mati. Sesi 7.

---

## 5. Sudah diperbaiki sebelum sesi ini (rujukan)

| Temuan audit 26 Nov | Status | Bukti |
|---|---|---|
| IDOR unduh berkas/gambar lewat `versionId` | Diperbaiki | PR #4, tes `test_file_download_refuses_version_of_another_submission` |
| Unggahan >4,5 MB gagal di Vercel | Diperbaiki (unggah langsung ke backend dengan token terbatas) | PR #4, `apps/backend/app/security/dependencies.py:85` (`get_upload_user`) |
| Tenggat bergeser 7 jam | Diperbaiki untuk data baru; data lama lihat DATA-01 | PR #4, `UTCDateTime` |
| Nama file non-Latin-1 → 500 | Diperbaiki | PR #4 |
| Token Vercel ditolak karena selisih jam | Diperbaiki (leeway 60 s) | PR #5 |
| Jawaban panjang hanya dibaca sebagian | Diperbaiki (baca bertahap) | PR #6 |
| Draf AI tidak terlihat, payload besar | Diperbaiki | PR #7 |

---

## 6. Prioritas perbaikan

1. **Hari ini, oleh pemilik repo**: SEC-01 (reset password Neon), SEC-02 (pastikan semua deployment memakai secret sendiri).
2. **Sesi 2 (keamanan)**: hapus `scratch/`, secret scanning di CI, SEC-03 … SEC-09, SEC-12, SEC-13.
3. **Sesi 3 (integritas data & alur nilai)**: BUG-01 + BUG-04 bersamaan, BUG-03, BUG-05, BUG-06, BUG-08, BUG-09, DATA-01 (dengan izin).
4. **Sesi 4 (frontend & alur UI)**: BUG-02, UX-01, UX-05, BUG-07, UX-04.
5. **Sesi 5 (AI/RAG/OCR)**: AI-01 (ukur akurasi), UX-02, BUG-10, BUG-11, BUG-12, AI-02, AI-03.
6. **Sesi 6 (performa, infra, deploy)**: OPS-01, OPS-02, OPS-03, SEC-11, PERF-01 … PERF-03, PERF-05, OPS-06.
7. **Sesi 7 (kebersihan, CI, dependensi)**: SEC-10, OPS-04, OPS-05, DEBT-01 … DEBT-11.
