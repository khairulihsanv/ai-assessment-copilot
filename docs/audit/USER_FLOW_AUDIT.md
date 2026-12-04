# Audit Alur Pengguna (Sesi 1)

Dasar: pembacaan kode FE → BFF → router BE → service → DB pada commit `6d40020`, ditambah hasil `pytest` (121 lulus) dan `vitest` (61 lulus) dari sandbox ini.

**Batasan jujur:** UI tidak dijalankan di browser dan situs Vercel tidak bisa dijangkau dari sandbox (proxy 403), sehingga **tidak ada alur yang berstatus PASS di tingkat UI**. Tes Playwright (`tests/e2e/*.spec.ts`, 5 berkas) tidak dijalankan karena butuh harness Postgres/Docker. Status di bawah menilai lapisan backend/API (yang diuji pytest) dan hasil membaca kode.

Legenda: **PASS** = ada tes yang lulus atau perintah yang saya jalankan; **PARTIAL** = sebagian terbukti; **FAIL** = ada bukti kegagalan; **NOT TESTED** = hanya dibaca atau tidak ada tes.

## Ringkasan

| # | Alur | Backend/API | UI |
|---|---|---|---|
| 1 | Login → dashboard → logout (dosen & mahasiswa) | PARTIAL | NOT TESTED |
| 2 | Dosen: kelas → rubrik → tugas → publikasi | PARTIAL | NOT TESTED |
| 3 | Mahasiswa: gabung kelas → kumpulkan (teks/PDF/DOCX/scan) | PASS | NOT TESTED |
| 4 | Dosen: draf AI → review → ubah nilai → rilis → tarik rilis | PASS (dengan model tiruan) | NOT TESTED |
| 5 | Analytics dan halaman nilai mahasiswa | PARTIAL | NOT TESTED |

## 1. Login → dashboard → logout

| Langkah | Status | Bukti |
|---|---|---|
| Registrasi dosen / mahasiswa | PASS | `tests/test_auth.py::test_register_dosen`, `test_register_mahasiswa`, `test_register_duplicate_email_fails` |
| Login benar / salah | PASS | `test_login_success`, `test_login_wrong_password`; `test_valid_login_and_role_access_control` |
| Token palsu, kedaluwarsa, iss/aud salah, user tak ada ditolak | PASS | `tests/test_auth_security.py` (9 tes) |
| `GET /auth/me` | PASS | `test_me_endpoint` |
| BFF login menyetel cookie HttpOnly | NOT TESTED | Dibaca: `apps/frontend/src/app/api/auth/login/route.ts:64-76` (`httpOnly`, `sameSite: "lax"`, `secure` bila produksi + https) |
| Proteksi halaman tanpa login | NOT TESTED | Dibaca: `src/proxy.ts:44-66` (redirect ke `/login?callbackUrl=…`); `tests/e2e/01-auth-flow.spec.ts` ada tetapi tidak dijalankan |
| Dashboard dosen (draf menunggu, per kelas) | PASS (API) | `test_dashboard_reports_pending_per_class_drafts_and_recent` |
| Dashboard mahasiswa | NOT TESTED | Endpoint `routers/dashboard.py`; tidak ada tes khusus peran mahasiswa |
| Logout | PARTIAL | Endpoint `POST /auth/logout` hanya menghapus cookie (`routers/auth.py:169-172`); token tetap sah sampai kedaluwarsa 12 jam (SEC-09). Tidak ada tes. UI: `dashboard-sidebar.tsx:148-158` memanggil `/api/auth/logout`, lalu menuju `/login` |
| Batas laju login | PASS | `test_login_limit_ignores_email_case`, `test_rate_limiter_forgets_idle_keys` |

Temuan alur: registrasi dan join kelas tidak punya pembatas laju (SEC-04); pesan "Email sudah terdaftar" memungkinkan enumerasi (SEC-12).

## 2. Dosen: buat kelas → rubrik → tugas → publikasi

| Langkah | Status | Bukti |
|---|---|---|
| Buat dan daftar kelas | PASS | `tests/test_classes.py::test_create_and_list_classes`; mahasiswa tidak boleh membuat kelas: `test_student_cannot_create_class` |
| Kode kelas hanya terlihat dosen/asisten | PASS (dibaca) | `routers/classes.py:72-73`, `:341-342`; tes `test_rubric_public_fields_isolation` mencakup isolasi field rubrik |
| Buat rubrik; bobot divalidasi; urutan kriteria dijaga | PASS | `test_rubric_weight_validation`, `test_rubric_criteria_keep_the_order_they_were_written_in` |
| Dua tugas dengan rubrik berbeda di satu kelas | PASS | `test_two_assignments_with_different_rubrics_in_same_class` |
| Buat tugas dan menetapkan tenggat | PARTIAL | Dipakai sebagai setup tes (mis. `test_past_due_date_rejected`, `test_due_date_with_timezone_is_enforced_in_utc`); tidak ada tes khusus validasi pembuatan |
| Publikasi (DRAFT → PUBLISHED) via `PATCH …/assignments/{id}` | NOT TESTED | Kode: `routers/assignments.py:527-592`; daftar pengumpulan untuk mahasiswa menolak tugas DRAFT dengan 404 (`routers/submissions.py:114-115`) |
| Dokumen acuan dosen: unggah → persetujuan → pengindeksan | PASS (API) | `test_reference_document_approval_indexing_and_evidence_usage`, `test_document_indexing_failure_recovery_and_retry` |
| Hapus tugas/rubrik/kelas | NOT TESTED | `assignments.py:595`, `rubrics.py:236`, `classes.py:385`; dampak ke data turunan tidak diperiksa |

Temuan alur: unggah dokumen acuan dosen masih melewati BFF (batas ±4,5 MB Vercel) — ARCH-03 untuk Sesi 2. Halaman `/settings` hanya berisi profil dan tampilan (`apps/frontend/src/app/(dashboard)/settings/page.tsx`), belum ada pengaturan AI.

## 3. Mahasiswa: gabung kelas → kumpulkan

| Langkah | Status | Bukti |
|---|---|---|
| Gabung kelas dengan kode | PASS (sebagai setup tes) | `test_classes.py:38`, `test_evaluation_and_grading.py:35`; kode `routers/classes.py:121-166`. Tidak ada tes negatif (kode salah, kelas diarsipkan, sudah terdaftar) dan tidak ada batas laju (SEC-05) |
| Kumpulkan teks | PASS | `test_valid_text_submission` |
| Kumpulkan PDF | PASS | `test_valid_pdf_upload` |
| Kumpulkan DOCX | PASS | `test_valid_docx_upload` |
| Penolakan: file kosong, rusak, tanpa teks, terlalu besar, format tidak cocok, lewat tenggat | PASS | `test_empty_file_rejected`, `test_corrupt_file_rejected`, `test_blank_document_without_text_rejected`, `test_file_too_large_rejected`, `test_format_mismatch_rejected`, `test_past_due_date_rejected` |
| Mahasiswa non-anggota tidak bisa mengumpulkan | PASS | `test_unauthorized_student_cannot_submit` |
| Tiket unggah hanya untuk path-nya | PASS | `test_upload_ticket_opens_only_its_own_path` |
| Scan: pratinjau OCR, koreksi mahasiswa, simpan teks asli + terkoreksi | PASS | `test_ocr_scan_preview_endpoint`, `test_submit_scan_with_student_correction_preserves_both_texts`, `test_scan_submit_with_page_refs_reuses_preview_images` |
| Scan: validasi gambar, batas ukuran/halaman, tugas melarang scan | PASS | `test_invalid_image_upload_rejected`, `test_oversized_file_rejected`, `test_max_page_limit_enforced`, `test_ocr_scan_forbidden_when_assignment_disallows_scan` |
| Scan: halaman milik mahasiswa lain ditolak | PASS | `test_page_ref_is_bound_to_student_and_assignment`, `test_scan_submit_rejects_page_ref_of_another_student` |
| OCR tulisan tangan akurat | NOT TESTED | Tidak ada dataset (`data-uji/ocr/` tidak ada); tes OCR memakai gambar/mesin tiruan dan satu pembacaan RapidOCR nyata (`test_real_ocr_engine_extract_image`) |
| Pengumpulan ulang setelah nilai dirilis dikunci sampai ditarik | PASS | `test_released_grade_locks_resubmission_until_withdrawn` |

Temuan alur: bom dekompresi DOCX/gambar tidak diuji (SEC-07). Berkas dibaca ke memori sebelum ukuran diperiksa (SEC-06).

## 4. Dosen: draf AI → review → ubah nilai → rilis → tarik rilis

| Langkah | Status | Bukti |
|---|---|---|
| Hanya dosen pemilik kelas yang bisa menjalankan draf, status job, membatalkan | PASS | `test_job_endpoints_are_for_the_class_lecturer_only`, `test_student_cannot_access_stream_or_ai_drafts` |
| Draf dibuat, kutipan terverifikasi, kutipan halusinasi dibuang, total berbobot dihitung server | PASS (model tiruan) | `test_mock_draft_has_verified_evidence_and_snapshot`, `test_hallucinated_quotes_dropped_and_weighted_total`, `test_missing_criterion_scored_zero_and_flagged` |
| Model gagal → tidak ada skor pengganti, tidak ada yang tersimpan | PASS | `test_llm_offline_fails_cleanly`, `test_grade_endpoint_returns_503_and_stores_nothing_when_offline`, `test_stream_emits_error_and_stores_nothing_when_offline` |
| Streaming SSE dan simpan draf | PASS | `test_ai_grading_stream_contract_and_draft_persistence`, `test_ollama_stream_joins_tokens_and_reports_progress` |
| Satu job per submission, satu job per waktu, bisa dibatalkan | PASS | `test_job_runs_once_per_submission_and_keeps_its_result`, `test_model_works_on_one_job_at_a_time`, `test_job_can_be_cancelled_and_reports_failures` |
| Jawaban panjang dibaca bertahap, batas token Groq | PASS | `tests/test_read_passes.py` (5), `test_long_answer_is_cut_to_the_prompt_budget`, `test_rate_limited_call_waits_for_retry_after` |
| Deteksi manipulasi prompt | PASS | `test_manipulation_attempt_flags_every_criterion`, `test_plain_answer_is_not_flagged_as_manipulation` (cakupan serangan baru: Sesi 5) |
| Anonimisasi identitas sebelum ke model | PASS | `test_anonymizer_masks_identity_data`, `test_anonymizer_masks_bare_nim_and_short_name_parts` |
| Dosen ubah skor per kriteria dan rilis; konkurensi optimistik | PASS | `test_finalize_with_per_criterion_recomputes_weighted_total`, `test_finalize_grade_and_concurrency`; kode `routers/submissions.py:1361-1493` (409 bila versi/nilai berubah) |
| Mahasiswa tidak bisa merilis | PASS | `test_student_cannot_finalize`, `test_student_cannot_finalize_grade` |
| Tarik rilis (`revert-finalize`) | PARTIAL | Dipakai dalam `test_released_grade_locks_resubmission_until_withdrawn`; kode `submissions.py:1495-1525` menandai nilai `WITHDRAWN` dan mengosongkan `releasedGradeId`, tetapi tidak mengembalikan `submission.status` dan hanya menyimpan alasan bila diisi |
| Model nyata (Ollama/Groq/Gemini) berfungsi | NOT TESTED | Tes memakai mock; `npm run verify:real-ai` tidak dijalankan |
| Perilaku jika backend restart saat job berjalan | NOT TESTED | Job di memori hilang (ARCH-01); desain: dosen menjalankan ulang |

## 5. Analytics dan halaman nilai mahasiswa

| Langkah | Status | Bukti |
|---|---|---|
| `GET /grades` untuk mahasiswa menampilkan hanya nilai `RELEASED` aktif | PARTIAL | Kode `routers/grades.py:12-52` benar; tidak ada tes khusus endpoint ini |
| Detail submission untuk mahasiswa tanpa draf AI dan tanpa nilai yang ditarik | PARTIAL | Kode `routers/submissions.py` ~880-925; tes terkait `test_student_cannot_access_stream_or_ai_drafts` |
| `GET /analytics` hanya untuk dosen, memakai data nyata (distribusi skor, deviasi AI vs akhir, keputusan diterima/diubah/ditolak) | PARTIAL | Kode `routers/analytics.py:52-…`: 403 untuk non-dosen, agregasi dari DB, tanpa data dummy; tidak ada tes |
| `GET /grading-hub`, `GET /rubrics-hub`, `GET /assignments-overview` | NOT TESTED | Endpoint ada; tes terkait: `test_dashboard_reports_pending_per_class_drafts_and_recent` hanya mencakup dashboard |

## 6. Pencarian cacat UX/kode (hasil sapuan)

| Cari | Hasil | Bukti |
|---|---|---|
| Tombol tanpa fungsi / navigasi buntu | Tidak ditemukan pola `href="#"`, `onClick={() => {}}`, TODO/FIXME di `apps/frontend/src`. `/copilot` mengalihkan ke dashboard (fitur chat memang tidak dibangun) | `grep` di `apps/frontend/src` |
| BFF memanggil endpoint yang tidak ada di backend | Tidak ada pada route BFF yang meneruskan ke backend (daftar URL target dicocokkan manual dengan endpoint FastAPI, termasuk `/ocr/config`); route `auth/session` dan `auth/[...nextauth]` tidak memanggil backend; `/classes/{id}/enroll` BFF meneruskan ke `/classes/join` (parameter `classId` tidak dipakai) | Perbandingan daftar BFF vs `§2.2` INITIAL_AUDIT |
| Error ditelan diam-diam | Ditemukan 19 pola `catch` kosong/`.catch(() => …)`; yang saya buka (`regenerate-key-button.tsx:46`, `ai-review-panel.tsx:428`, `dashboard-sidebar.tsx:154`, `scan-submission-panel.tsx:94`, `class-card.tsx:47`) semuanya menampilkan pesan atau punya alasan wajar (logout tetap jalan, fallback ke file asli) | Pembacaan langsung |
| Data dummy di jalur produksi | Tidak ditemukan pada router/handler yang dibaca. Data demo ada di `app/seed_demo.py`, aktif hanya bila `SEED_DEMO=true`; `render.yaml` menyetel `false` tetapi `docker-compose.yml` default `true` | `docker-entrypoint.sh`, `render.yaml`, `docker-compose.yml` |
| Penggunaan `alert()` bawaan browser | Ada (mis. `regenerate-key-button.tsx:44`, `:47`) — UX, untuk Sesi 6 | Pembacaan langsung |
| Loading/empty/error state | NOT TESTED di UI; tidak diaudit per halaman (butuh browser) | — |
| Logika bisnis ganda FE/BE | Peran dari klaim token (FE) vs DB (BE); selain itu pembobotan dan validasi nilai dihitung di server | `server/auth/auth.ts:72`, `security/dependencies.py:140` |
| Penggunaan `Math.random()` untuk ID | Hanya ID sementara halaman di browser (`scan-submission-panel.tsx:253`, `:325`), bukan ID keamanan | `grep` |
| Penanda keadaan di localStorage | `dashboard-sidebar.tsx:150-151` menghapus `dexa_session_active`/`dexa_remember_me`; fitur "ingat saya" tampak sisa lama | Pembacaan langsung |

## 7. Yang belum bisa dinilai sampai ada akses

- Seluruh UI di browser dan situs Vercel (BLOCKED: proxy 403 dari sandbox).
- Tes Playwright dan tes integrasi (butuh Docker/Postgres harness).
- Model AI sungguhan dan akurasi OCR tulisan tangan.
