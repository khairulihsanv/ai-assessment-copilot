# Hasil Pengujian — Sesi 5

Dijalankan di sandbox Linux (Postgres 16 + pgvector lokal, Python 3 venv, Node, Chromium Playwright) pada branch `claude/beautiful-thompson-zphnym`. Status: **PASS / FAIL / PARTIAL / NOT TESTED / BLOCKED**. Tes yang tidak dijalankan ditulis NOT TESTED, bukan PASS.

Variabel yang dipakai (nilai tes, bukan rahasia produksi):

```
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/ai_assessment_test
INTERNAL_API_SECRET=test-secret-test-secret-test-secret-123
```

## 1. Ringkasan

| Pemeriksaan | Perintah | Hasil | Status |
|---|---|---|---|
| Backend unit + integrasi | `cd apps/backend && python -m pytest -q` | **339 passed**, 0 failed | PASS |
| Tes keamanan Sesi 5 | `python -m pytest tests/test_security_session5.py -q` | 81 passed | PASS |
| Tes performa Sesi 5 | `python -m pytest tests/test_performance_session5.py -q` | 13 passed | PASS |
| mypy | `python -m mypy app --config-file mypy.ini` | no issues in 64 source files | PASS |
| pip-audit | `pip-audit -r requirements.txt` | no known vulnerabilities | PASS |
| Migrasi | `alembic upgrade head` → `downgrade a7b8c9d0e1f2` → `upgrade head` pada DB kosong | sukses, head `c9d0e1f2a3b4` | PASS |
| vitest | `npx vitest run` | 12 berkas, **83 passed** | PASS |
| TypeScript frontend | `cd apps/frontend && npx tsc --noEmit` | bersih | PASS |
| TypeScript tes/skrip | `npx tsc -p tsconfig.json --noEmit` | 1 baris error, sama dengan sebelum Sesi 5 (tidak dari berkas yang diubah) | PASS (tanpa regresi) |
| Lint | `npx biome lint apps/frontend tests --diagnostic-level=error` | 0 error | PASS |
| Build | `npm run build:frontend` | sukses | PASS |
| npm audit produksi | `npm audit --omit=dev` | 0 vulnerabilities | PASS |
| npm audit dev | `npm audit` | ada temuan dev-only (lihat `REPOSITORY_CLEANUP.md` B6) | PARTIAL |
| E2E (AI **stub**) | lihat §2 | 21 passed, 12 failed, 1 skipped | PARTIAL |
| CI GitHub Actions | PR #11 ke master | semua job hijau pada `c9e7e6b` | PASS |

## 2. E2E Playwright (AI stub)

```
PATH=<venv>/bin:$PATH \
INTERNAL_API_SECRET=test-secret-test-secret-test-secret-123 \
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/ai_assessment_test \
PLAYWRIGHT_CHANNEL=chromium npm run test:e2e
```

Harness menyalakan backend dengan **AI stub** (model tiruan yang deterministik). Hasil E2E membuktikan alur dan hak akses, **bukan mutu penilaian AI**.

### Hasil run terakhir: 21 passed, 12 failed, 1 skipped (3,0 menit)

| Spec | Tes | Hasil |
|---|---|---|
| 01-auth-flow | #1 landing → login, #2 sandi salah, #3 dosen login + logout, #4 mahasiswa login | 4/4 PASS |
| 02-core-user-flows | Flow A dosen membuat kelas/rubrik/tugas; Flow B mahasiswa gabung + kumpul teks; Flow C dosen jalankan AI (stub), draf privat, rilis nilai, nilai 0 tetap 0; Flow D unggah PDF → teks terekstrak → AI (stub) | 4/4 PASS |
| 03-access-control | #1 tanpa sesi 401, #2 IDOR mahasiswa, #3 IDOR dosen, #4 kunci jawaban tidak bocor, #5 header palsu, #6 token palsu (signature, iss/aud, alg none, tanpa exp, kedaluwarsa, pengguna tak dikenal) | 6/6 PASS |
| 04-ui-responsiveness | #1–#3 pada 1280 px dan 375 px; #4 (baru) 360 + 390 px | 7/7 PASS, 1 skipped (#4 sengaja hanya jalan sekali, lebar diatur di dalam tes) |
| 05-dosen-dashboard | 12 tes tampilan dashboard | **0/12, FAIL** |

### Perkembangan selama Sesi 5

| Run | Hasil | Perubahan |
|---|---|---|
| 1 (awal) | 03 #6 gagal: token `exp` −10 detik **diterima** | Temuan nyata → **SEC-22**, diperbaiki di `tokens.py` + tes backend |
| 2 | 15 passed, 14 failed, 3 skipped | 01 #3/#4 dan Flow A gagal karena locator lama; Flow B–D tidak jalan (serial) |
| 3 | 17 passed, 13 failed | Locator 01 dan Flow A diperbarui. 03 #6 kini gagal di kontrol positif: token buatan tes tidak membawa klaim `tv`, padahal logout di 01 #3 sudah menaikkan `tokenVersion`. Ini perilaku produk yang benar; yang salah tesnya. |
| 4 | 20 passed, 12 failed | 03 #6 membaca `tv` dari cookie sesi; tombol "Tulis jawaban"/"Unggah dokumen" dan tautan review diperbarui |
| 5 (terakhir) | 21 passed, 12 failed, 1 skipped | Tes 360/390 px ditambahkan |

Perbaikan tes **tidak melonggarkan** pemeriksaan. Klik tab yang dulu dibungkus `if (await btn.isVisible())` sekarang wajib, sehingga perubahan teks tombol membuat tes gagal dan tidak lagi lolos diam-diam.

### Mengapa spec 05 gagal (sudah gagal sebelum Sesi 5)

Teks dan warna yang diharapkan sudah tidak ada di UI, dan juga tidak ada di master `9f6ac7e`. Contoh dari log:

| Tes (baris) | Ekspektasi lama | Keadaan sekarang |
|---|---|---|
| 191 | heading "Halo, Mahasiswa A Pratama." | sapaan berbeda |
| 344 | menu sidebar "Riwayat Nilai" | menu bernama "Nilai" |
| 362, 494 | warna h1 `rgb(17, 24, 39)` / `rgb(241, 245, 249)` | palet tema baru |
| 402 | latar dialog `rgb(21, 34, 56)` | palet tema baru |
| 453 | teks "Pengaturan berikut belum tersedia untuk diubah." | tidak ada |
| 473 | angka `[data-metric-value]` | jumlah/isi metrik berbeda |
| 302 | link drawer "Dashboard" dengan `aria-current="page"` | menu bernama "Beranda" |
| 205 | `boundingBox` elemen brand | struktur sidebar berubah |
| 118, 140, 155 | login ke `/dashboard` | ditolak **rate limit login** ("Terlalu banyak percobaan login"). Spec 01–04 sudah login sebagai `dosen_a` dalam menit yang sama, dan setiap kegagalan me-restart worker sehingga cache sesi spec ini hilang. Pada run 2, tes 118 sudah lolos login tetapi gagal karena heading data contoh "Nadia Putri" tidak ditemukan. |

Status: **FAIL (sudah ada sebelumnya)**. Perlu penulisan ulang spec 05 mengikuti UI saat ini dengan sesi tersimpan (`storageState`). Ini dicatat di `TEST_PLAN.md` §6 dan **tidak dikerjakan di Sesi 5**, karena menulis ulang 12 tes tampilan adalah pekerjaan UI, bukan perbaikan keamanan/performa.

## 3. Status per skenario wajib

| Skenario | Status | Bukti |
|---|---|---|
| Alur dosen (kelas → rubrik → tugas → review → rilis) | PASS | E2E 02 Flow A + C, pytest |
| Alur mahasiswa (daftar → gabung → kumpul teks/PDF → lihat nilai) | PASS | E2E 01 #4, 02 Flow B + D, pytest |
| Scan/OCR (API) | PASS | `test_scan_and_ocr.py`, `test_ocr_session4.py` |
| Scan lewat browser/kamera | NOT TESTED | tidak ada E2E |
| Akurasi OCR/AI | BLOCKED | tidak ada dataset dan model (Sesi 3/4) |
| AI tidak tersedia → gagal tanpa skor (NFR-04) | PASS (API) | `test_ai_pipeline.py` offline tests, `backend-offline.test.ts` |
| AI tidak tersedia → dosen menilai manual (UI) | NOT TESTED | tidak ada E2E dengan stub yang dipaksa gagal |
| Berkas besar/berbahaya | PASS | `test_submissions_upload.py`, `test_scan_and_ocr.py`, `test_security_session5.py` (SEC-18) |
| Unggah 25 MB nyata lewat browser | NOT TESTED | batas diuji dengan monkeypatch |
| Akses tanpa izin | PASS | pytest keamanan, vitest otorisasi/CSRF, E2E 03 (6/6) |
| Request bersamaan: konflik versi (409) | PARTIAL | diuji berurutan, bukan paralel |
| Request bersamaan: paralel/beban | NOT TESTED | — |
| Ponsel 360–390 px (halaman utama) | PASS | E2E 04 #4 |
| Ponsel: halaman review dosen, form kumpul | NOT TESTED | — |
| Dashboard dosen (spec 05) | FAIL | §2 |

## 4. CI

CI berjalan pada pull request ke `master`.

| Commit | Run | Hasil |
|---|---|---|
| `a7801ac` | [run 49133645954](https://github.com/khairulihsanv/ai-assessment-copilot/actions/runs/49133645954) | FAIL: job "Keamanan" (gitleaks menemukan 2 false positive baru dari sesi ini). Job lain hijau. |
| `c9e7e6b` | [run 49134311468](https://github.com/khairulihsanv/ai-assessment-copilot/actions/runs/49134311468) | **PASS**: deteksi perubahan, frontend (lint, typecheck, tes, build), backend (pytest, mypy), Docker backend/frontend, keamanan, `CI lulus` |

PR: [khairulihsanv/ai-assessment-copilot#11](https://github.com/khairulihsanv/ai-assessment-copilot/pull/11). Commit sesudah `c9e7e6b` hanya mengubah dokumen ini dan `EXECUTION_PROGRESS.md`.
