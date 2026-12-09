# Audit Alur Pengguna (Sesi 1)

Tanggal: 2 Desember 2026 · `master` @ `6d40020`.

## Metode dan arti status

Setiap alur ditelusuri dari kode: komponen UI → route BFF (`apps/frontend/src/app/api`) → router backend (`apps/backend/app/routers`) → service → tabel. Bukti runtime diambil dari:
- **pytest backend** (121 tes lulus pada 2 Des 2026, lihat `INITIAL_AUDIT.md` §2), yang menguji endpoint lewat `TestClient` dengan database uji;
- **pemeriksaan langsung** di kontainer backend produksi tanpa mengubah data (`TestClient` untuk metode yang ditolak);
- **log produksi** 26 Nov 2026 yang tercatat saat pemilik repo memakai aplikasi.

UI di browser **tidak** dijalankan di sesi ini: agen tidak login ke situs produksi, dan Playwright E2E di `tests/e2e` bergantung pada seed Prisma lama (DEBT-06).

| Status | Arti |
|---|---|
| PASS | Jalur kode lengkap FE→BFF→BE dan backend tertutup tes yang lulus atau bukti runtime |
| PARTIAL | Sebagian langkah berfungsi, ada langkah yang hilang atau belum terbukti |
| FAIL | Ada langkah yang terbukti tidak bisa dilakukan |
| NOT TESTED | Tidak ada bukti runtime; hanya penelusuran kode |

## Ringkasan

| # | Alur | Status |
|---|---|---|
| 1 | Login → dashboard → logout (dosen & mahasiswa) | PASS (UI browser NOT TESTED) |
| 2a | Dosen: buat kelas | PASS |
| 2b | Dosen: buat rubrik | PASS |
| 2c | Dosen: **edit** rubrik | **FAIL** |
| 2d | Dosen: buat tugas → publikasi | PARTIAL |
| 3a | Mahasiswa: gabung kelas | PASS |
| 3b | Mahasiswa: kumpulkan teks / PDF / DOCX | PASS |
| 3c | Mahasiswa: kumpulkan scan | PASS (akurasi OCR NOT TESTED) |
| 4a | Dosen: jalankan draf AI | PASS |
| 4b | Dosen: review → ubah nilai → rilis | PASS |
| 4c | Dosen: tarik rilis | **FAIL** |
| 5a | Dosen: analitik | PARTIAL |
| 5b | Mahasiswa: halaman nilai & hasil | PASS (UI browser NOT TESTED) |

---

## 1. Login → dashboard → logout (dosen & mahasiswa) — PASS

| Langkah | Jalur | Bukti |
|---|---|---|
| Form login | `apps/frontend/src/app/(auth)/login/page.tsx:49` → `fetch("/api/auth/login")` | kode |
| BFF login | `apps/frontend/src/app/api/auth/login/route.ts` → `POST /auth/login`, set cookie `dexa_session` (HttpOnly, SameSite=Lax, Secure bila HTTPS produksi) | kode |
| Backend | `apps/backend/app/routers/auth.py:20` (rate limit 10/menit per IP+email, bcrypt) | `tests/test_auth.py::test_login_success`, `::test_login_wrong_password`, `tests/test_auth_security.py::test_valid_login_and_role_access_control` PASS |
| Proteksi halaman | `apps/frontend/src/proxy.ts:51` memverifikasi HMAC JWT cookie, alihkan ke `/login?callbackUrl=` | kode |
| Dashboard | `app/(dashboard)/layout.tsx` (`auth()`), `dashboard/page.tsx` → `GET /dashboard` (`routers/dashboard.py:28`) | `tests/test_ai_pipeline.py::test_dashboard_reports_pending_per_class_drafts_and_recent` PASS |
| Logout | `components/features/dashboard-sidebar.tsx:153` → `/api/auth/logout` (hapus cookie) → `POST /auth/logout` | log produksi 26 Nov: `POST /auth/logout 200`, lalu `POST /auth/login 200` |
| Registrasi | `app/(auth)/register/page.tsx` → server action `src/server/services/auth-actions.ts:25` → `POST /auth/register` | `tests/test_auth.py::test_register_dosen`, `::test_register_mahasiswa`, `::test_register_duplicate_email_fails` PASS |

Catatan:
- Token tidak dicabut saat logout (stateless, keputusan produk "token revocation deferred"); cookie dihapus.
- `SessionGuard` (`components/features/session-guard.tsx`) mengeluarkan pengguna yang tidak memilih "Ingat saya" saat semua tab ditutup.
- Kata sandi >72 byte saat registrasi → 500 (BUG-05).
- Akun demo dengan kata sandi publik bisa dipakai di produksi (SEC-03).

## 2. Dosen: kelas, rubrik, tugas

### 2a. Buat kelas — PASS
`components/features/create-class-modal.tsx:44` → `POST /api/classes` (`app/api/classes/route.ts:44`) → `POST /classes` (`routers/classes.py:81`, kode kelas 6 karakter, `random.choices`, SEC-05). Bukti: `tests/test_classes.py::test_create_and_list_classes`, `tests/test_access_control.py::test_student_cannot_create_class` PASS.
Celah: tidak ada UI untuk mengubah, mengarsipkan, atau menghapus kelas, padahal endpoint dan BFF-nya ada (UX-01).

### 2b. Buat rubrik — PASS
`components/features/rubric-editor.tsx:315` (`POST` bila baru) → `app/api/classes/[classId]/rubrics/route.ts:43` → `POST /classes/{id}/rubrics` (`routers/rubrics.py:75`; total bobot wajib 100). Bukti: `tests/test_migration_regression.py::test_rubric_weight_validation`, `tests/test_ai_pipeline.py::test_rubric_criteria_keep_the_order_they_were_written_in` PASS.

### 2c. Edit rubrik — FAIL
`rubric-editor.tsx:315` memilih `PUT` → BFF `app/api/classes/[classId]/rubrics/[rubricId]/route.ts:60` meneruskan `PUT` → backend hanya punya `PATCH` (`routers/rubrics.py:182`).
Bukti: `TestClient(app).put("/classes/x/rubrics/y")` di kontainer backend → `405 {'detail': 'Method Not Allowed'}`. Pengguna melihat pesan gagal. (BUG-01; perbaikan harus bersama BUG-04 karena backend mengganti semua ID kriteria saat edit.)
Hapus rubrik: `components/features/rubric-management-view.tsx:81` (`DELETE`) → BFF → `DELETE /classes/{id}/rubrics/{rid}` — jalur cocok, **NOT TESTED** (tidak ada tes khusus).

### 2d. Buat tugas → publikasi — PARTIAL
- Buat: `components/features/create-assignment-form.tsx:81` (atau modal di `assignments-view.tsx:161`) → `POST /api/classes/{id}/assignments` → `POST /classes/{id}/assignments` (`routers/assignments.py:214`). Tenggat dikirim sebagai ISO UTC sejak PR #4. Bukti backend: tugas dibuat di fixture tes dan dipakai di 40+ tes pengumpulan/penilaian (PASS), tetapi tidak ada tes khusus untuk `POST` tugas.
- Publikasi: form selalu mengirim `status: "PUBLISHED"` (`create-assignment-form.tsx:56`, `assignments-view.tsx:170`). Tidak ada pilihan simpan sebagai draf dan tidak ada UI untuk mengubah status, judul, instruksi, tenggat, atau rubrik setelah dibuat, walaupun `PATCH /classes/{id}/assignments/{aid}` (`routers/assignments.py:528`) dan BFF-nya ada (UX-01).
- Data lama: tenggat tugas yang dibuat sebelum 26 Nov tersimpan dalam jam WIB (DATA-01).

## 3. Mahasiswa: gabung kelas dan mengumpulkan

### 3a. Gabung kelas — PASS
`components/features/join-class-modal.tsx:38` (juga `join-class-inline.tsx`) → `POST /api/classes/join` → `POST /classes/join` (`routers/classes.py:122`). Bukti: dipakai di fixture `tests/test_access_control.py`, `tests/test_classes.py`, `tests/test_evaluation_and_grading.py` (PASS). Celah: tanpa rate limit (SEC-05).

### 3b. Kumpulkan teks / PDF / DOCX — PASS
- Teks: `components/features/submission-uploader.tsx` → `POST /api/classes/{id}/assignments/{aid}/submissions` (JSON) → `POST …/submissions` (`routers/submissions.py:387`).
- Berkas: `submission-uploader.tsx:155` meminta `/api/upload-ticket`; bila `BACKEND_PUBLIC_URL` terisi (produksi), berkas langsung dikirim ke backend dengan token unggah 10 menit, selain itu lewat BFF.
- Backend: validasi format vs `submissionType`, ekstraksi teks, OCR untuk halaman PDF tanpa teks, tenggat (UTC), tolak bila nilai sudah dirilis (`submissions.py:435`).
- Bukti: `tests/test_submissions_upload.py::test_valid_pdf_upload`, `::test_valid_docx_upload`, `::test_valid_text_submission`, `::test_past_due_date_rejected`, `::test_upload_ticket_opens_only_its_own_path`, `::test_due_date_with_timezone_is_enforced_in_utc` PASS. Unggahan >4,5 MB lewat produksi: **NOT TESTED** di browser (diuji di level backend).

### 3c. Kumpulkan scan — PASS (akurasi OCR NOT TESTED)
`components/features/scan-submission-panel.tsx`: foto diperkecil, tiap halaman `POST …/submissions/ocr-scan`, mahasiswa mengoreksi teks, lalu `scan-submission-panel.tsx:543` mengirim `pages_meta` + `page_ref_N`. Backend `routers/submissions.py:220` (preview) dan `:387` (simpan, gabung PDF arsip).
Bukti: `tests/test_scan_and_ocr.py` (16 tes, termasuk `test_scan_submit_with_page_refs_reuses_preview_images`, `test_scan_submit_rejects_page_ref_of_another_student`, `test_real_ocr_engine_extract_image`) PASS.
Celah: `pages_meta` tidak divalidasi (BUG-06), gambar halaman yang tidak jadi dikumpulkan tidak dibersihkan (PERF-02). Akurasi tulisan tangan tidak diukur (AI-03).

## 4. Dosen: draf AI, review, rilis

### 4a. Jalankan draf AI — PASS
`components/features/ai-review-panel.tsx:418` (`runAI`) → hook `src/hooks/useAIGradingStream.ts` (EventSource, sambung ulang otomatis dengan `?attach=1`) → BFF `app/api/submissions/[submissionId]/grade/stream/route.ts:24` → `GET /submissions/{sid}/grade/stream` (`routers/submissions.py:1268`) → `grading_jobs` → `evaluator_service`.
Bukti: `tests/test_ai_pipeline.py` (39 tes), `tests/test_read_passes.py` (5), `tests/test_stream_and_evidence.py` (4) PASS. Uji nyata Groq 26 Nov 2026: 237/237 bagian dibaca dalam 3 putaran, 164 s; dua draf produksi tersimpan `COMPLETED` (query `evaluation_runs`, 26 Nov).
Catatan: model gagal → pesan error, dosen menilai manual (tes `test_stream_emits_error_and_stores_nothing_when_offline` PASS).

### 4b. Review → ubah nilai → rilis — PASS
Panel per kriteria (terima/ubah/tolak, `ai-review-panel.tsx`), total pratinjau di FE (`:156`), rilis `ai-review-panel.tsx:501` → `POST /api/submissions/{sid}/finalize` → `POST /submissions/{sid}/finalize` (`routers/submissions.py:1362`, total dihitung ulang server, cek versi & rilis sebelumnya).
Bukti: `tests/test_ai_pipeline.py::test_finalize_with_per_criterion_recomputes_weighted_total`, `tests/test_evaluation_and_grading.py::test_finalize_grade_and_concurrency`, `::test_student_cannot_finalize` PASS. Rilis ulang (koreksi nilai) memakai endpoint yang sama dengan `expectedReleasedGradeId`.
Risiko: rilis tidak atomik (BUG-03).

### 4c. Tarik rilis — FAIL
Backend ada: `POST /submissions/{sid}/revert-finalize` (`routers/submissions.py:1496`), teruji `tests/test_ai_pipeline.py::test_released_grade_locks_resubmission_until_withdrawn` (PASS).
Tetapi tidak ada route BFF (`app/api/submissions/[submissionId]/` hanya `file`, `finalize`, `grade/*`, `pages`) dan tidak ada tombol di UI. Mahasiswa yang nilainya sudah dirilis diminta "Hubungi dosen bila perlu dibuka kembali" (`submissions.py:435`), tetapi dosen tidak punya cara melakukannya dari aplikasi (BUG-02).

## 5. Analitik dan nilai

### 5a. Analitik dosen — PARTIAL
`app/(dashboard)/analytics/page.tsx:111` → `GET /analytics` (`routers/analytics.py:53`). Data berasal dari backend, tidak ditemukan data dummy (`grep -nE "Math.random|dummy|mock"` kosong). Bukti runtime: `TestClient` in-process 26 Nov (`/analytics` 200, 23,6 ms). Tidak ada tes backend khusus untuk isi angka analitik → kebenaran perhitungan **NOT TESTED**.

### 5b. Nilai mahasiswa — PASS (UI browser NOT TESTED)
- Daftar nilai: `app/(dashboard)/grades/page.tsx:25` → `GET /grades` (`routers/grades.py:13`, hanya nilai `RELEASED` milik sendiri).
- Hasil per tugas: `app/(dashboard)/classes/[classId]/assignments/[assignmentId]/result/page.tsx` → `GET …/result` (`routers/assignments.py:437`, hanya keputusan dosen per kriteria, tanpa skor/umpan balik AI).
- Bukti: `tests/test_evaluation_and_grading.py` dan `tests/test_ai_pipeline.py` memanggil `/result` (PASS); `tests/test_access_control.py::test_rubric_public_fields_isolation` (kunci jawaban tidak bocor) PASS.
- Celah: bila rubrik diubah setelah rilis, rincian per kriteria tidak cocok lagi (BUG-04); label "Terlambat" di halaman tugas dosen memakai waktu pengumpulan pertama (BUG-07).

## Temuan lintas alur

| Pemeriksaan | Hasil |
|---|---|
| BFF memanggil endpoint yang tidak ada | 1: `PUT /classes/{id}/rubrics/{rid}` (BUG-01). 46 panggilan lain cocok (skrip pencocokan route BFF ↔ router backend). |
| Navigasi buntu | Tidak ada. Semua `href`/`router.push` menuju halaman yang ada; `/copilot` sengaja dialihkan ke `/dashboard` (`app/(dashboard)/copilot/page.tsx`). |
| Tombol tanpa fungsi | Tidak ditemukan `href="#"` atau handler kosong. Yang ada justru kebalikannya: endpoint tanpa tombol (UX-01, UX-02, BUG-02). |
| Error yang ditelan | Frontend: `catch` pada komponen klien menampilkan pesan (`alert`/state), tetapi 4 halaman server (`classes/page.tsx:21`, `grading/page.tsx:13`, `rubrics/page.tsx:21`, `dashboard/page.tsx:46` untuk mahasiswa) mengabaikan `ok=false` dari `fetchFromBackend` dan menampilkannya sebagai daftar kosong (UX-05). Backend: `submissions.py:521` menelan error parsing form (BUG-09). |
| Data dummy di jalur produksi | Tidak ada, kecuali akun & kelas demo dari `seed_demo.py` (SEC-03). |
| State loading/empty/error | `loading.tsx` ada untuk `(dashboard)` dan `(auth)`. **Celah**: tidak ada `error.tsx` maupun `not-found.tsx` di seluruh `apps/frontend/src/app/`; `/assignments` melempar `throw new Error(...)` tanpa boundary (`assignments/page.tsx:20`), 4 halaman daftar/mahasiswa menampilkan state kosong saat backend mati, dan halaman detail dinamis (`classes/[classId]/page.tsx:48`, dll.) memanggil `notFound()` untuk semua `!res.ok` termasuk 503 (UX-05). Hanya `/dashboard` (dosen), `/analytics`, dan `/grades` yang menampilkan banner gangguan saat `!ok`. Tidak diperiksa di browser (NOT TESTED). |
| Logika bisnis ganda FE/BE | Total berbobot di `ai-review-panel.tsx:156` dan `evaluator_service.py:399`; backend otoritatif (DEBT-07). |
