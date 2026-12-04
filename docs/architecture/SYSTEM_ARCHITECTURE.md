# Arsitektur Sistem Dexa Assessment

Dibuat di Sesi 1 dari pembacaan kode pada commit `6d40020`. Setiap klaim menyebut file sumbernya. Bagian yang tidak bisa diverifikasi ditandai NOT TESTED / BLOCKED.

## 1. Komponen

```mermaid
flowchart LR
  subgraph Browser
    UI["Next.js UI<br/>(React 19, Tailwind 4)"]
  end

  subgraph Vercel["Frontend (Vercel) — apps/frontend"]
    PROXY["proxy.ts<br/>cek cookie dexa_session untuk halaman"]
    SSR["Halaman server<br/>(fetchFromBackend)"]
    BFF["BFF route handler<br/>src/app/api/** (34 route)"]
    TICKET["/api/upload-ticket<br/>tiket JWT 600 detik"]
  end

  subgraph Backend["Backend (Render atau laptop+Docker) — apps/backend/app"]
    API["FastAPI routers (12)"]
    SEC["security/: JWT HS256, iss/aud/exp,<br/>pengguna dicek ke DB"]
    SVC["services/: evaluator, evidence,<br/>scan_pipeline, ocr, vision_ocr,<br/>embedding, extractor, report_cleaner,<br/>grading_jobs (in-memory)"]
    STORE[("Disk lokal<br/>STORAGE_DIR")]
  end

  DB[("PostgreSQL 16 + pgvector<br/>20 tabel, Alembic")]
  LLM["Provider AI:<br/>Ollama (default) / Groq / Gemini"]
  VIS["Model vision:<br/>Groq atau Ollama (opsional)"]
  TS["Tailscale Funnel<br/>(opsional, jika backend di laptop)"]

  UI -->|"cookie HttpOnly"| PROXY --> SSR
  UI -->|"fetch /api/*"| BFF
  UI -->|"unggah besar + tiket"| API
  UI --> TICKET
  SSR -->|"Bearer token sesi"| API
  BFF -->|"Bearer token sesi"| API
  API --> SEC
  API --> SVC
  SVC --> DB
  SVC --> STORE
  SVC --> LLM
  SVC --> VIS
  API --> DB
  TS -. "tunnel publik" .- API
```

Catatan fakta:

- Browser tidak pernah memegang token backend. Cookie `dexa_session` (HttpOnly, Secure di produksi) menyimpan JWT yang sama yang dikirim BFF ke backend sebagai `Authorization: Bearer` (`apps/frontend/src/app/api/auth/login/route.ts:64-76`, `src/server/auth/internal.ts:80-97`).
- Pengecualian: tiket unggah. Browser mengirim berkas langsung ke `BACKEND_PUBLIC_URL` dengan JWT berumur 600 detik, `scope: upload`, terikat ke satu `path` (`internal.ts:43-73`; backend `get_upload_user`, `security/dependencies.py:85-127`). Hanya endpoint `POST …/submissions` yang memakai `get_upload_user` (`routers/submissions.py:392`).
- Backend menjalankan **satu worker** (`apps/backend/docker-entrypoint.sh`) karena job draf AI hidup di memori proses (`services/grading_jobs.py`).
- `apps/backend/src` (TypeScript lama) tidak berjalan di produksi.

## 2. Batas tanggung jawab

| Lapisan | Bertanggung jawab atas | Tidak boleh |
|---|---|---|
| Frontend UI (`components/`, `app/(dashboard)`) | Tampilan, validasi ringan, state UI (zustand/react-query) | Menghitung nilai, menyimpan rahasia |
| BFF (`src/app/api/**`, `server/api`, `server/auth`) | Membaca cookie sesi, meneruskan permintaan ke backend, menandatangani tiket unggah, mengubah kegagalan gateway menjadi `BACKEND_OFFLINE` | Menjadi sumber kebenaran otorisasi (backend yang memutuskan) |
| `proxy.ts` | Mengalihkan halaman terproteksi ke `/login` bila JWT tidak valid | Otorisasi per-peran (tidak ada pemeriksaan peran di sini) |
| Backend routers | Autentikasi (`get_current_user`), otorisasi per sumber daya (dosen pemilik kelas, mahasiswa terdaftar, asisten), validasi input, orkestrasi | Menyerahkan keputusan nilai akhir ke AI |
| Backend services | Ekstraksi teks, OCR, retrieval bukti, pemanggilan LLM, verifikasi kutipan, penghitungan skor terbobot | Memberi skor pengganti ketika model gagal (NFR-04) |
| Database | Sumber kebenaran data dan versi (jawaban, draf, revisi nilai) | — |

Duplikasi logika FE/BE yang terlihat: peran pengguna dibaca dari klaim token di frontend (`server/auth/auth.ts:72`) dan dari DB di backend (`security/dependencies.py:140`). Backend yang menentukan; frontend hanya untuk tampilan.

## 3. Alur data

### 3.1 Draf penilaian AI

```mermaid
sequenceDiagram
  autonumber
  actor D as Dosen
  participant FE as Frontend + BFF
  participant BE as FastAPI /submissions/{id}/grade
  participant JOB as grading_jobs (memori)
  participant EV as evaluator_service
  participant EVD as evidence_service
  participant LLM as Provider AI
  participant DB as PostgreSQL

  D->>FE: Klik "Jalankan draf AI"
  FE->>BE: POST /grade (atau GET /grade/stream untuk SSE)
  BE->>BE: _load_owned_submission: wajib DOSEN pemilik kelas
  BE->>JOB: buat job (satu per submission, model satu per waktu)
  JOB->>EV: evaluate(teks versi aktif, rubrik)
  EV->>EVD: pecah jawaban jadi passage + offset, rangking per kriteria<br/>(0,7 cosine embedding + 0,3 BM25; BM25 saja bila embedding mati)
  EV->>EV: bersihkan boilerplate laporan panjang, anonimkan nama/NIM/email/telepon
  EV->>LLM: skor per kriteria + 1–3 kutipan (JSON terstruktur)
  LLM-->>EV: jawaban model
  EV->>EV: validasi: kutipan harus ada di teks asli (yang tidak cocok dibuang),<br/>skor di-clamp, kriteria hilang = 0 + ditandai, total berbobot dihitung server
  EV->>DB: simpan EvaluationRun (draf), tidak ada nilai rilis
  BE-->>FE: progres SSE / hasil draf
  D->>FE: ubah skor/umpan balik per kriteria
  D->>FE: Rilis nilai
  FE->>BE: POST /finalize (dengan expectedSubmissionVersionId + expectedReleasedGradeId)
  BE->>DB: GradeRevision RELEASED; submission.releasedGradeId diubah
```

Bukti: `services/evaluator_service.py` (docstring baris 1-14, `find_manipulation` baris 546), `services/evidence_service.py` (docstring), `services/grading_jobs.py`, `routers/submissions.py:1096-1125`, `:1361-1400`. Saat model gagal, evaluasi gagal dan tidak ada skor yang disimpan (tes: `test_llm_offline_fails_cleanly`, `test_grade_endpoint_returns_503_and_stores_nothing_when_offline`).

Mahasiswa tidak pernah melihat draf AI, hanya nilai berstatus `RELEASED` yang sedang aktif (`routers/submissions.py` ~880-925; `routers/grades.py:12-52`).

### 3.2 Scan OCR (mahasiswa)

```mermaid
flowchart TD
  A["Mahasiswa memotret/memindai halaman<br/>scan-submission-panel.tsx (kompres JPEG di browser)"] --> B["POST …/submissions/ocr-scan<br/>(lewat BFF)"]
  B --> C{"Validasi: ukuran ≤ SCAN_MAX_IMAGE_MB,<br/>magic bytes JPEG/PNG/WEBP/PDF,<br/>halaman ≤ SCAN_MAX_PAGES,<br/>tugas mengizinkan scan"}
  C -- gagal --> X["400 + pesan; berkas tidak dikirim ke model vision"]
  C -- lolos --> D{"PDF punya teks digital?"}
  D -- ya --> T["Pakai teks apa adanya (tanpa OCR, tanpa token)"]
  D -- tidak --> E["RapidOCR lokal (thread worker)"]
  E --> F{"OCR_ENGINE=auto dan<br/>keyakinan rata-rata < 0,85?"}
  F -- tidak --> T2["Teks RapidOCR"]
  F -- ya --> G["Model vision (Groq/Ollama), gambar diperkecil ke ≤1600 px"]
  G -- gagal --> T2
  G -- berhasil --> T3["Teks vision"]
  T --> H
  T2 --> H
  T3 --> H["Pratinjau: halaman + teks → mahasiswa memeriksa dan mengoreksi"]
  H --> I["POST …/submissions (type SCAN, page refs terikat ke mahasiswa+tugas)"]
  I --> J["Simpan SubmissionVersion (content = teks terkoreksi, rawOcrText = teks OCR) + SubmissionPage + gambar di STORAGE_DIR"]
  J --> K["Draf AI membaca teks saja, bukan gambar"]
```

Bukti: `services/scan_pipeline.py` (docstring), `routers/submissions.py:219-340` (`ocr-scan`), tes `test_scan_and_ocr.py` (16 tes lulus, termasuk `test_vision_failure_falls_back_to_rapidocr_text`, `test_rejected_file_is_never_sent_to_vision_model`, `test_scan_submit_rejects_page_ref_of_another_student`). Fallback ke RapidOCR adalah mesin lokal, bukan provider luar, jadi tidak melanggar prinsip privasi. Akurasi OCR pada tulisan tangan: NOT TESTED (tidak ada dataset di `data-uji/ocr/`).

### 3.3 Unggah berkas besar

```mermaid
sequenceDiagram
  participant B as Browser (mahasiswa)
  participant F as /api/upload-ticket
  participant S as FastAPI POST …/submissions
  B->>F: {classId, assignmentId}
  F-->>B: {url: BACKEND_PUBLIC_URL + path, token (600 dtk, scope upload, path)}
  B->>S: multipart + Authorization: Bearer token
  S->>S: get_upload_user: token hanya sah untuk path yang sama
  S-->>B: 201
```

Bila `BACKEND_PUBLIC_URL` kosong, `/api/upload-ticket` mengembalikan `{url: null}` dan unggahan lewat BFF seperti biasa (`apps/frontend/src/app/api/upload-ticket/route.ts:120-122`).

## 4. Model data utama

```mermaid
erDiagram
  users ||--o{ classes : "dosenId"
  users ||--o{ enrollments : "mahasiswaId"
  classes ||--o{ enrollments : ""
  classes ||--o{ rubrics : ""
  rubrics ||--o{ rubric_criteria : ""
  classes ||--o{ assignments : ""
  rubrics ||--o{ assignments : ""
  assignments ||--o{ submissions : ""
  users ||--o{ submissions : "mahasiswaId"
  submissions ||--o{ submission_versions : ""
  submission_versions ||--o{ submission_pages : ""
  submissions ||--o{ evaluation_runs : "draf AI"
  submissions ||--o{ grade_revisions : "nilai (RELEASED / WITHDRAWN / ...)"
  assignments ||--o{ documents : "dokumen acuan"
  documents ||--o{ document_versions : ""
  document_versions ||--o{ document_chunks : ""
  document_chunks ||--o{ chunk_embeddings : "pgvector"
  assignments ||--o{ reference_set_versions : ""
  reference_set_versions ||--o{ reference_set_documents : ""
```

Sumber: `apps/backend/app/models/models.py` (kelas `User` baris 72, … `EvaluatorConfigVersion` baris 514). Tabel pendukung: `embedding_cache`, `jobs`, `evaluator_config_versions`. Enum penting: `Role` (DOSEN, MAHASISWA), `ClassRole` (STUDENT, ASSISTANT), `SubmissionType` (TEXT, PDF, DOCX, ANY, SCAN), `SubmissionStatus` (SUBMITTED, AI_PROCESSING, AI_REVIEWED, GRADED), `AssignmentStatus` (DRAFT, PUBLISHED, CLOSED) di `app/models/enums.py`. Relasi di diagram diturunkan dari nama kolom dan relasi SQLAlchemy yang saya baca; detail kunci asing per tabel tidak diverifikasi satu per satu.

## 5. Deploy

| Komponen | Cara | Bukti | Status |
|---|---|---|---|
| Frontend | Vercel (`vercel.json`, `apps/frontend/Dockerfile` untuk compose) | `README.md`, `vercel.json` | Tidak dapat dijangkau dari sandbox: NOT TESTED |
| Backend | Render Blueprint (`render.yaml`, region singapore, disk 1 GB) atau Docker Compose + Tailscale Funnel (`deploy/tailscale/serve.json`) | `render.yaml`, `docker-compose.yml` | NOT TESTED (Docker tidak ada di sandbox) |
| Database | Postgres 16 + pgvector (Render `dexa-db`, atau container `pgvector/pgvector:pg16`) | `render.yaml`, `docker-compose.yml:14` | Postgres 16 + pgvector lokal dipakai untuk tes: PASS |
| Migrasi | `alembic upgrade head` pada start container (`docker-entrypoint.sh`) | `docker-entrypoint.sh` | Dijalankan lewat tes: PASS |
| AI | Ollama (default), Groq (`GROQ_API_KEY`), Gemini; vision opsional | `config.py`, `.env.example` | Tes memakai mock; model sungguhan NOT TESTED |
