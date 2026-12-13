# Rencana Pengujian — Dexa Assessment

Sesi 5 (D). Dokumen ini memetakan apa yang diuji, di lapisan mana, dan dengan tes apa. Hasil eksekusi ada di `TEST_RESULTS.md`; status di sini hanya menyatakan **apakah ada tes**, bukan bahwa tes itu lulus.

Status cakupan: **ADA** (tes otomatis ada), **SEBAGIAN** (ada tes, tetapi tidak menutup seluruh skenario), **TIDAK ADA** (belum ada tes otomatis; dianggap NOT TESTED).

## 1. Lapisan dan alat

| Lapisan | Alat | Lokasi | Butuh |
|---|---|---|---|
| Unit + integrasi backend | pytest + TestClient FastAPI, Postgres 16 + pgvector sungguhan (bukan SQLite) | `apps/backend/tests/` (21 berkas) | `TEST_DATABASE_URL`, `INTERNAL_API_SECRET` |
| Statis backend | mypy, pip-audit | `apps/backend/mypy.ini` | — |
| Unit + integrasi BFF/frontend | vitest | `tests/*.test.ts` (12 berkas) | — |
| Statis frontend | `tsc --noEmit`, biome lint, `next build` | `apps/frontend` | — |
| E2E | Playwright (Chromium), harness `scripts/run-e2e-harness.ts` menyalakan Postgres-seed, FastAPI, dan Next | `tests/e2e/01..05` | DB bernama `ai_assessment_test`/`test_db`/`dexa_test` |
| Performa | `scripts/bench_api.py` (p50/p95 + jumlah query), Lighthouse 12 | `docs/performance/PERFORMANCE_AUDIT.md` | DB `ai_assessment_perf` + `scripts/seed_perf.py` |
| CI | GitHub Actions pada PR: changes / frontend / backend (pytest + mypy) / docker / security / `CI lulus` | `.github/workflows/` | — |

### AI pada E2E = STUB

Harness menjalankan backend dengan **AI stub** (jawaban model tiruan yang deterministik), bukan Ollama/Groq. Konsekuensinya:
- E2E membuktikan **alur** (tombol "Jalankan AI" → draf masuk → dosen menerima/mengubah → rilis → mahasiswa melihat), bukan **mutu** penilaian AI.
- Mutu dan akurasi model diukur terpisah oleh `scripts/eval_ai_accuracy.py`, yang **BLOCKED** tanpa dataset dan model (lihat Sesi 3/4).
- Tidak ada fallback otomatis ke provider di luar server, baik di stub maupun di produksi.

## 2. Alur dosen

| # | Skenario | Unit/Integrasi | E2E | Cakupan |
|---|---|---|---|---|
| D1 | Login, logout, sesi dicabut setelah logout | `test_auth.py`, `test_auth_security.py`, `test_security_session5.py` (tokenVersion) | 01 #3 | ADA |
| D2 | Buat kelas, kunci pendaftaran | `test_classes.py`, `test_access_control.py` | 02 Flow A | ADA |
| D3 | Buat rubrik (preset esai/coding), kunci jawaban privat | `test_security_session5.py` (SEC-17), `test_ai_settings.py` | 02 Flow A, 03 #4 | ADA |
| D4 | Terbitkan tugas dengan rubrik | `test_submissions_upload.py` (fixture), `test_evaluation_and_grading.py` | 02 Flow A | ADA |
| D5 | Daftar jawaban per tugas, buka review | `test_performance_session5.py` (bentuk respons, jumlah query) | 02 Flow C/D | ADA |
| D6 | Jalankan AI → draf privat, tidak terlihat mahasiswa | `test_ai_pipeline.py`, `test_stream_and_evidence.py` | 02 Flow C (stub) | ADA |
| D7 | Terima saran, ubah skor, rilis nilai; nilai 0 tetap 0 | `test_evaluation_and_grading.py` | 02 Flow C | ADA |
| D8 | Hub penilaian + pagination (`limit`/`offset`, `X-Total-Count`) | `test_performance_session5.py` | — | SEBAGIAN: UI belum memakai pagination |
| D9 | Dashboard dosen (antrean, filter, tema) | — | 05 (12 tes) | SEBAGIAN: spec 05 kedaluwarsa terhadap UI saat ini (lihat `TEST_RESULTS.md`) |

## 3. Alur mahasiswa

| # | Skenario | Unit/Integrasi | E2E | Cakupan |
|---|---|---|---|---|
| M1 | Daftar akun (role dari URL), login | `test_auth.py`, `test_security_session5.py` (ADMIN ditolak, sandi ≥ 8) | 01 #4 | ADA |
| M2 | Gabung kelas dengan kunci | `test_classes.py` | 02 Flow B | ADA |
| M3 | Kumpulkan jawaban teks, persisten setelah reload | `test_submissions_upload.py` | 02 Flow B | ADA |
| M4 | Unggah PDF/DOCX; teks diekstrak dan terlihat dosen | `test_submissions_upload.py`, `tests/pdf-extraction.test.ts` | 02 Flow D | ADA |
| M5 | Nilai hanya terlihat setelah dirilis | `test_evaluation_and_grading.py` | 02 Flow C | ADA |
| M6 | Tidak bisa melihat kunci jawaban/materi/kunci pendaftaran | `test_access_control.py`, `test_security_session5.py` | 03 #4 | ADA |

## 4. Skenario khusus

### 4.1 Scan / foto jawaban (OCR)
| Skenario | Tes | Cakupan |
|---|---|---|
| Pratinjau OCR, koreksi mahasiswa disimpan berdampingan dengan teks asli | `test_scan_and_ocr.py::test_ocr_scan_preview_endpoint`, `::test_submit_scan_with_student_correction_preserves_both_texts` | ADA |
| Tugas yang tidak mengizinkan scan menolak | `::test_ocr_scan_forbidden_when_assignment_disallows_scan` | ADA |
| Cek kualitas (gelap/buram/kecil) → `retake`, preprocessing, pemisahan soal, tanda tangan fakta halaman | `test_ocr_session4.py` (32) | ADA |
| Gambar halaman hanya untuk pemilik/dosen kelas | `::test_access_control_for_page_image_streaming` | ADA |
| Scan lewat browser (kamera, verifikasi) | — | **TIDAK ADA** E2E; komponen hanya lolos build/typecheck |
| Akurasi OCR tulisan tangan | `scripts/eval_ocr.py` | **BLOCKED** (tidak ada dataset) |

### 4.2 AI tidak tersedia (NFR-04)
| Skenario | Tes | Cakupan |
|---|---|---|
| Model offline → draf gagal, 503, **tidak ada skor yang disimpan** | `test_ai_pipeline.py::test_grade_endpoint_returns_503_and_stores_nothing_when_offline`, `::test_llm_offline_fails_cleanly` | ADA |
| Stream mengirim event error dan tidak menyimpan apa pun | `::test_stream_emits_error_and_stores_nothing_when_offline` | ADA |
| Job gagal dilaporkan sekali, bisa dibatalkan | `::test_failed_job_is_reported_once_after_the_stream`, `::test_job_can_be_cancelled_and_reports_failures` | ADA |
| Rate limit provider ditunggu dengan batas | `::test_rate_limited_call_waits_for_retry_after`, `::test_rate_limit_is_waited_out_several_times_but_not_forever` | ADA |
| BFF saat backend mati | `tests/backend-offline.test.ts` | ADA |
| Tidak ada fallback otomatis ke provider luar | `test_ai_settings.py::test_a_failing_provider_never_falls_back_to_an_external_one` | ADA |
| Dosen menilai manual saat AI gagal (UI) | — | **TIDAK ADA** E2E dengan stub yang dipaksa gagal |

### 4.3 Berkas besar dan berbahaya
| Skenario | Tes | Cakupan |
|---|---|---|
| Berkas > batas ditolak (juga dengan tiket unggah sah) | `test_submissions_upload.py::test_file_too_large_rejected`, `::test_file_over_the_limit_is_refused_even_with_a_valid_ticket` | ADA |
| Scan: berkas terlalu besar, jumlah halaman maksimum, batas piksel | `test_scan_and_ocr.py::test_oversized_file_rejected`, `::test_max_page_limit_enforced`, `::test_scan_page_over_the_image_limit_is_refused_with_a_ticket` | ADA |
| Bom piksel 9000×9000 (SEC-18), berkas kosong/korup/format palsu | `test_security_session5.py`, `test_submissions_upload.py` | ADA |
| Prompt terlalu besar untuk provider dipotong dan dicoba ulang | `test_ai_pipeline.py::test_prompt_too_large_for_provider_is_retried_shorter` | ADA |
| Unggah 25 MB nyata lewat browser | — | **TIDAK ADA** (hanya batas yang diturunkan lewat monkeypatch) |

### 4.4 Akses tanpa izin
| Skenario | Tes | Cakupan |
|---|---|---|
| Tanpa sesi → 401 | `test_access_control.py`, E2E 03 #1 | ADA |
| IDOR antar-mahasiswa, antar-dosen; rubrik (SEC-17) | `test_security_session5.py`, `tests/authorization.integration.test.ts`, E2E 03 #2/#3 | ADA |
| Token palsu: signature, iss/aud, `alg=none`, tanpa exp, kedaluwarsa (SEC-22), tiket unggah sebagai sesi, tokenVersion lama | `test_security_session5.py`, E2E 03 #6 | ADA |
| Header identitas palsu dari browser | E2E 03 #5 | ADA |
| CSRF lintas situs (SEC-19) | `tests/csrf-proxy.test.ts` | ADA |

### 4.5 Request bersamaan
| Skenario | Tes | Cakupan |
|---|---|---|
| Rilis nilai dengan versi basi → 409 (optimistic lock) | `test_evaluation_and_grading.py::test_finalize_grade_and_concurrency` | SEBAGIAN: konflik diuji berurutan, bukan dua request paralel |
| Model mengerjakan satu job sekaligus; job kedua antre | `test_ai_pipeline.py::test_model_works_on_one_job_at_a_time` | ADA |
| Dua request paralel ke DB (balapan transaksi) | — | **TIDAK ADA**: fixture tes berbagi satu sesi DB; butuh tes dengan koneksi terpisah |
| Beban (banyak pengguna serentak) | — | **TIDAK ADA**: `bench_api.py` mengukur satu request berurutan |

### 4.6 Ponsel 360–390 px
| Skenario | Tes | Cakupan |
|---|---|---|
| Login, daftar kelas, detail kelas pada 375 px | E2E 04 #1–#3 (proyek "Mobile Viewport") | ADA |
| Login, daftar, beranda/kelas/penilaian dosen, beranda/kelas/nilai/detail kelas mahasiswa pada **360 dan 390 px** tanpa overflow horizontal | E2E 04 #4 (baru, Sesi 5) | ADA |
| Halaman review dosen dan form kumpul jawaban pada 360 px | — | **TIDAK ADA** |
| Lighthouse mobile (emulasi Moto G Power 412 px) | `PERFORMANCE_AUDIT.md` | ADA (pengukuran manual) |

## 5. Tes yang ditambahkan untuk A/B (Sesi 5)

| Area | Berkas | Isi |
|---|---|---|
| Keamanan (A) | `apps/backend/tests/test_security_session5.py` (31 fungsi, 81 kasus dengan parametrize) | IDOR, JWT, tokenVersion, upload, XSS/SSRF, rate limit, kebocoran info, SEC-17..22 |
| Keamanan (A) | `tests/csrf-proxy.test.ts` (6) | CSRF di proxy BFF |
| Performa (B) | `apps/backend/tests/test_performance_session5.py` (6 fungsi, 13 kasus) | Jumlah query konstan (pengaman N+1), pagination, parameter salah → 422, konten versi tidak dikirim ke dosen |
| E2E | `tests/e2e/04-ui-responsiveness.spec.ts` #4 | Lebar 360/390 px |

## 6. Celah yang diketahui (prioritas)

1. Spec 05 dashboard dosen perlu ditulis ulang mengikuti tema/teks saat ini; sebaiknya juga memakai satu sesi tersimpan (`storageState`) agar tidak memicu rate limit login.
2. E2E "AI gagal → dosen menilai manual" dengan stub yang dipaksa offline.
3. E2E scan kamera dengan gambar sintetis.
4. Tes konkurensi dengan koneksi DB terpisah untuk rilis nilai dan pengumpulan ganda.
5. Pagination di UI hub penilaian, lalu E2E-nya.
