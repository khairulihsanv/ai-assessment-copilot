# Arsitektur Sistem Dexa Assessment

Kondisi per 2 Desember 2026 (`master` @ `6d40020`). Disusun dari kode, bukan dari rencana. Bila dokumen
lama (PRD, BRD/SRS, `docs/implementation/*`) berbeda, dokumen ini mengikuti kode.

## 1. Komponen

```mermaid
flowchart LR
  subgraph Browser
    UI["Next.js UI<br/>(React, App Router)"]
  end

  subgraph Vercel["Vercel · region sin1"]
    BFF["BFF Next.js<br/>apps/frontend/src/app/api/*<br/>proxy.ts (cek JWT halaman)"]
  end

  subgraph Laptop["Laptop pemilik · Docker Desktop"]
    TS["Tailscale Funnel<br/>(HTTPS publik)"]
    BE["FastAPI backend<br/>apps/backend/app<br/>1 worker uvicorn"]
    PG[("PostgreSQL 16<br/>+ pgvector")]
    FS[("Volume storage<br/>berkas & gambar")]
    OL["Ollama (host)<br/>nomic-embed-text"]
  end

  GROQ["Groq API<br/>gpt-oss-120b<br/>(+ vision opsional)"]

  UI -- "cookie dexa_session" --> BFF
  BFF -- "Bearer JWT internal (HS256)" --> TS --> BE
  UI -. "unggah berkas besar<br/>token unggah 10 menit" .-> TS
  BE --> PG
  BE --> FS
  BE -- embedding --> OL
  BE -- "draf AI (teks disamarkan)" --> GROQ
```

| Komponen | Kode | Catatan |
|---|---|---|
| UI | `apps/frontend/src/app/(dashboard)`, `(auth)`, `(marketing)`, `components/features/*` | Server Components mengambil data lewat `fetchFromBackend` (`src/server/api/backend-client.ts`); komponen klien memanggil `/api/*`. |
| BFF | `apps/frontend/src/app/api/**/route.ts` (34 file route; termasuk 2 route warisan tanpa pemanggil: `auth/[...nextauth]` dan `classes/[classId]/enroll`) | Memverifikasi cookie, menandatangani token internal 1 jam (`src/server/auth/internal.ts`), meneruskan ke backend. Tidak menyimpan data. |
| Proxy halaman | `apps/frontend/src/proxy.ts` | Mengalihkan ke `/login` bila JWT cookie tidak valid. |
| Backend | `apps/backend/app/main.py`, 12 router, 13 modul service | Semua aturan bisnis dan otorisasi. Gzip untuk respons ≥1 KB. |
| Job AI | `app/services/grading_jobs.py` | Task asyncio di memori, satu antrean (`Semaphore(1)`), hilang saat restart. |
| Database | `app/models/models.py` (20 tabel), Alembic 6 migrasi | Semua waktu disimpan UTC (`UTCDateTime`). |
| Storage | `app/services/storage_service.py` | Disk lokal `STORAGE_DIR`, nama file UUID. |

## 2. Batas tanggung jawab

| Lapisan | Bertanggung jawab atas | Tidak boleh |
|---|---|---|
| UI | Tampilan, validasi ringan (ukuran/format berkas, pratinjau total nilai), kompresi foto scan di browser | Memutuskan hak akses atau menghitung nilai final |
| BFF | Sesi cookie HttpOnly, penandatanganan token internal, penerusan request, menerbitkan token unggah (`/api/upload-ticket`) | Menyimpan data, aturan bisnis. Catatan: ada sisa modul Prisma (`src/server/db`, `src/server/config`, `src/server/storage`) yang tidak dipakai (DEBT-02). |
| Backend | Otorisasi per peran & keanggotaan kelas, validasi, ekstraksi dokumen, OCR, pipeline AI, total berbobot (otoritatif), rilis nilai | Mempercayai skor/total dari klien (finalize menghitung ulang, `submissions.py` `finalize_grade`) |
| Model AI | Menyusun draf skor + kutipan per kriteria | Menjadi nilai akhir (selalu lewat keputusan dosen) |

Autentikasi: backend menerbitkan JWT (HS256, `iss=dexa-backend`, `aud=dexa-client`, 12 jam) saat login. BFF menyimpannya di cookie `dexa_session`, lalu untuk tiap panggilan backend menandatangani token internal 1 jam dengan `INTERNAL_API_SECRET` yang sama. Backend menerima selisih jam 60 detik (`app/security/tokens.py`). Token unggah (`scope: upload`, `path`) hanya berlaku untuk `POST` pengumpulan pada path yang sama (`app/security/dependencies.py` `get_upload_user`).

## 3. Alur data: draf AI

```mermaid
sequenceDiagram
  autonumber
  participant D as Dosen (browser)
  participant B as BFF /api/submissions/{id}/grade/stream
  participant API as FastAPI
  participant J as grading_jobs (memori)
  participant R as evidence_service + embedding
  participant L as LLM (Groq)
  participant DB as PostgreSQL

  D->>B: EventSource (SSE)
  B->>API: GET /submissions/{id}/grade/stream (Bearer)
  API->>DB: cek dosen kelas, versi aktif, rubrik
  API->>J: start(job) — satu job per submission
  API-->>D: event: status (tiap 2 s)
  J->>R: pecah jawaban jadi passage, buang sampul/daftar isi/pustaka, ranking per kriteria (embedding + BM25)
  J->>R: cari dokumen acuan dosen (APPROVED) dengan teks rubrik
  loop putaran 1..N (LLM_MAX_READ_PASSES, default 8)
    J->>J: tunggu kuota token/menit (TokenPacer, Groq 8000)
    J->>L: rubrik + passage tersamar (+ draf sementara di putaran ≥2)
    L-->>J: JSON skor, alasan, kutipan
    J->>J: verifikasi kutipan ke teks asli, skor hanya naik antar-putaran
  end
  J->>J: total berbobot dihitung server, tandai "perlu dicek"
  J->>DB: simpan EvaluationRun (draf), bukan nilai
  API-->>D: event: done {aiEvaluation}
  Note over D,API: Koneksi putus (mis. batas 300 s Vercel) → browser menyambung lagi dengan ?attach=1, tidak memulai draf baru
  D->>B: POST /api/submissions/{id}/finalize (keputusan per kriteria)
  B->>API: POST /submissions/{id}/finalize
  API->>DB: GradeRevision RELEASED (total dihitung ulang server)
```

Prinsip yang ditegakkan kode:
- Identitas (nama, NIM, email, telepon) disamarkan sebelum dikirim (`app/services/anonymizer.py`), termasuk kutipan draf yang dibawa ke putaran berikutnya.
- Model gagal → `EvaluationFailedError`, tidak ada skor pengganti (`app/services/evaluator_service.py`).
- Kalimat yang mencoba mengarahkan penilai membuat semua kriteria "perlu dicek".

## 4. Alur data: scan OCR

```mermaid
sequenceDiagram
  autonumber
  participant M as Mahasiswa (browser)
  participant B as BFF
  participant API as FastAPI
  participant O as scan_pipeline
  participant V as Model vision (opsional)
  participant FS as Storage

  M->>M: foto/berkas gambar diperkecil ke sisi 2000 px (scan-submission-panel.tsx)
  loop per halaman
    M->>B: POST …/submissions/ocr-scan (1 halaman)
    B->>API: teruskan multipart
    API->>O: RapidOCR (lokal)
    alt keyakinan < OCR_VISION_MIN_CONFIDENCE dan OCR_VISION_PROVIDER ≠ none
      O->>V: gambar diperkecil (OCR_VISION_MAX_SIDE)
      V-->>O: teks
    end
    API->>FS: simpan gambar halaman
    API-->>M: teks + pageRef bertanda tangan HMAC (terikat mahasiswa + tugas)
  end
  M->>M: periksa dan koreksi teks
  M->>B: POST …/submissions (pages_meta + page_ref_N)
  B->>API: teruskan
  API->>FS: ambil gambar via pageRef, gabung jadi PDF arsip
  API->>API: SubmissionVersion (SCAN) + SubmissionPage per halaman
```

PDF yang dikumpulkan lewat unggah berkas biasa juga melalui OCR untuk halaman tanpa lapisan teks (`submissions.py` `_ocr_image_pages_of_text_pdf`). Draf AI hanya membaca teks, bukan gambar.

## 5. Model data utama

```mermaid
erDiagram
  users ||--o{ classes : "dosenId"
  users ||--o{ enrollments : "mahasiswaId"
  classes ||--o{ enrollments : ""
  classes ||--o{ rubrics : ""
  rubrics ||--o{ rubric_criteria : ""
  classes ||--o{ assignments : ""
  rubrics |o--o{ assignments : "rubricId (SET NULL)"
  assignments ||--o{ submissions : ""
  users ||--o{ submissions : "mahasiswaId"
  submissions ||--o{ submission_versions : ""
  submission_versions ||--o{ submission_pages : ""
  submissions ||--o{ evaluation_runs : "draf AI"
  submission_versions ||--o{ evaluation_runs : "versionId"
  submissions ||--o{ grade_revisions : "nilai"
  evaluation_runs |o--o{ grade_revisions : "evaluationRunId"
  assignments ||--o{ documents : "dokumen acuan"
  documents ||--o{ document_versions : ""
  document_versions ||--o{ document_chunks : ""
  document_chunks ||--o{ chunk_embeddings : "pgvector"
  assignments ||--o{ reference_set_versions : ""
  reference_set_versions ||--o{ reference_set_documents : ""
```

| Tabel | Isi penting | Catatan |
|---|---|---|
| `submissions` | satu baris per mahasiswa per tugas (unique `assignmentId, mahasiswaId`), `activeVersionId`, `releasedGradeId` | |
| `submission_versions` | `content` (teks yang dinilai), `rawOcrText`, `fileUrl`, `type` TEXT/PDF/DOCX/SCAN | Riwayat versi tidak dihapus |
| `evaluation_runs` | draf AI: `perCriterionScore`, `suggestedTotalScore`, `evaluatorConfig` (putaran, token, bagian yang dibaca), `rawModelOutput` | Tidak pernah menjadi nilai sendiri |
| `grade_revisions` | status DRAFT/RELEASED/SUPERSEDED/WITHDRAWN, `perCriterionFinal`, `changeReason`, `gradedById` | Riwayat nilai; rilis tidak atomik (BUG-03) |
| `rubric_criteria` | `label`, `maxScore`, `weight`, `answerKey`, `material`, `position` | ID berganti saat rubrik diedit (BUG-04) |
| `chunk_embeddings` | vektor pgvector + `model`, `dimension`, `state` | Hanya dari dokumen acuan berstatus APPROVED |
| `jobs`, `embedding_cache`, `evaluator_config_versions` | ada di skema | Belum dipakai jalur utama (job AI di memori) |

Migrasi Alembic: `8ccc2844ad01_baseline_schema`, `a1b2c3d4e5f6_verify_pgvector_and_constraints`, `b2c3d4e5f6a7_strict_schema_validation`, `c3d4e5f6a7b8_add_submission_scan_and_pages`, `d4e5f6a7b8c9_grade_revision_ai_review`, `e5f6a7b8c9d0_rubric_criterion_position`. Folder `prisma/` adalah skema lama yang tidak dipakai backend.

## 6. Endpoint backend (52)

| Metode | Path | Lokasi |
|---|---|---|
| POST | `/auth/login`, `/auth/register`, `/auth/logout` · GET `/auth/me` | `routers/auth.py` |
| GET/POST | `/classes` · POST `/classes/join` · GET/PATCH/DELETE `/classes/{id}` · POST `/classes/{id}/regenerate-key` | `routers/classes.py` |
| GET/POST | `/classes/{id}/rubrics` · GET/PATCH/DELETE `/classes/{id}/rubrics/{rid}` · GET `/rubrics-hub` | `routers/rubrics.py` |
| GET/POST | `/classes/{id}/assignments` · GET/PATCH/DELETE `…/{aid}` · GET `…/{aid}/result` · POST `…/{aid}/reference-documents`, `…/{aid}/reference-sets` · GET `/assignments-overview` | `routers/assignments.py` |
| GET/POST | `…/{aid}/submissions` · POST `…/{aid}/submissions/ocr-scan` · GET `/ocr/config` | `routers/submissions.py` |
| GET | `/submissions/{sid}`, `…/file`, `…/pages/{n}/image`, `…/grade/stream`, `…/grade/job` | `routers/submissions.py` |
| POST | `/submissions/{sid}/grade`, `…/grade/cancel`, `…/finalize`, `…/revert-finalize` | `routers/submissions.py` |
| GET | `/grades`, `/grading-hub` | `routers/grades.py` |
| GET | `/dashboard` · `/analytics` | `routers/dashboard.py`, `routers/analytics.py` |
| GET/POST | `/document-versions/{id}`, `…/download`, `…/approve` · POST `/reference-sets/{id}/approve` | `routers/documents.py`, `routers/reference_sets.py` |
| POST | `/ai/extract-text`, `/ai/test` · GET `/ai/status` | `routers/ai.py` |
| GET | `/health`, `/health/ready` | `routers/health.py` |

Endpoint tanpa pemanggil di UI: `PATCH/DELETE /classes/{id}`, `PATCH/DELETE …/assignments/{aid}`, `POST …/revert-finalize` (tanpa route BFF), seluruh dokumen acuan & reference set, `POST /submissions/{sid}/grade` (versi sinkron lama), `/auth/me`. Route BFF warisan tanpa pemanggil di UI: `/api/auth/[...nextauth]` dan `/api/classes/[classId]/enroll` (DEBT-11). Ketidakcocokan metode: UI/BFF memakai `PUT` untuk edit rubrik, backend hanya `PATCH` (BUG-01).

## 7. Konfigurasi dan deploy

| Berkas | Fungsi |
|---|---|
| `docker-compose.yml` | Postgres, backend, frontend, profil `ollama` dan `tunnel` (Tailscale Funnel) |
| `apps/backend/Dockerfile`, `docker-entrypoint.sh` | Tunggu DB → `alembic upgrade head` → seed demo (bila `SEED_DEMO=true`) → uvicorn 1 worker |
| `apps/frontend/Dockerfile` | Build Next.js dari root monorepo |
| `apps/frontend/vercel.json` | Deploy Vercel `sin1`, install & build dari root |
| `render.yaml` | Blueprint Render (tidak dipakai produksi saat ini) |
| `deploy/tailscale/serve.json` | Funnel `:443` → `http://backend:3001` |
| `.github/workflows/ci.yml` | Frontend: `npm ci`, `prisma generate`, typecheck, vitest, build. Backend: pytest (pgvector service), mypy |

Variabel lingkungan backend (dari `app/config.py`): `DATABASE_URL`, `INTERNAL_API_SECRET` (wajib ≥32), `NODE_ENV`, `CORS_ORIGINS`, `STORAGE_DIR`, `MAX_FILE_SIZE_MB`, `SCAN_MAX_PAGES`, `SCAN_MAX_IMAGE_MB`, `LLM_PROVIDER`, `LLM_*` (timeout, temperatur, seed, retry, `LLM_MAX_PROMPT_TOKENS`, `LLM_MAX_READ_PASSES`, `LLM_TOKENS_PER_MINUTE`), `OLLAMA_*`, `GROQ_*`, `GEMINI_*`, `OCR_*`, `EVIDENCE_TOP_K`, `STUDENT_TEXT_MAX_CHARS`, `CLEAN_REPORT_BOILERPLATE`, `ANONYMIZE_STUDENT_DATA`, `SEED_DEMO` (entrypoint).
Frontend: `BACKEND_URL`, `BACKEND_PUBLIC_URL`, `INTERNAL_API_SECRET`, `COOKIE_SECURE`. Variabel lain yang dibaca frontend (`GROQ_*`, `EMBEDDING_*`, `RAG_MIN_SIMILARITY`, `LLM_*`) hanya dipakai modul sisa yang tidak aktif (DEBT-02).
