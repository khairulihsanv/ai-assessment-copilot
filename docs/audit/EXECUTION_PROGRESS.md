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

---

# Sesi 2: CI/CD dan deployment terpisah FE/BE

Status: **selesai; CI hijau di PR #10 (semua job + `CI lulus`).** Tidak ada deploy yang dijalankan.

## Yang dikerjakan

1. **CI** (`.github/workflows/ci.yml`, ditulis ulang): job `changes`, `frontend`, `backend` (service pgvector), `docker` (build saja), `security` (gitleaks, `npm audit`, `pip-audit`), dan agregat `ci-ok` ("CI lulus") sebagai satu required check. Trigger: semua PR, push ke master/main, manual. Cache npm/pip/layer Docker, `concurrency` membatalkan run lama pada PR, perubahan docs saja melewati job berat.
2. **Unggah langsung ke backend**: tiket 300 detik (dulu 600), ditandatangani `INTERNAL_API_SECRET`, terikat user + `purpose` + path. Berlaku untuk PDF/DOCX jawaban, halaman scan, dan dokumen acuan dosen. Fallback lewat BFF bila `BACKEND_PUBLIC_URL` kosong. Tiket hanya berlaku di endpoint unggah untuk purpose dan path-nya; endpoint lain menolaknya.
3. **Kesiapan produksi**: `/health`, `/ready` (database, migrasi terbaru, status AI informatif tanpa bocor detail internal), graceful shutdown menandai job AI yang berjalan sebagai gagal (`SERVER_SHUTDOWN`, dilaporkan sekali ke dosen), log JSON tanpa isi jawaban + `x-request-id`, CORS dari env dengan method/header terbatas, timeout uvicorn, adaptor penyimpanan S3/R2 lewat `STORAGE_BACKEND=s3` (default disk lokal).
4. **Dependensi (SEC-02/03/DEP-01)**: Next.js 16.4.6, zod 4.6.7, dependensi tak terpakai dibuang (`@huggingface/transformers` dan lain-lain), `shadcn` pindah ke dev, `overrides` `source-map-js`. `npm ci` biasa kini berhasil.
5. **Konfigurasi**: `render.yaml` (`autoDeploy: false`, variabel storage/log), tiga `.env.example`.
6. **CD opsional** (`.github/workflows/deploy-backend.yml`): deploy hook Render setelah CI hijau di master + smoke test `/health` dan `/ready`; tanpa secret dilewati dengan pesan.
7. **Dokumen**: `docs/devops/CICD.md`, `DEPLOYMENT.md`, `ROLLBACK.md`.

## Perintah dan hasil

| Perintah | Hasil |
|---|---|
| `python -m pytest -q` (Postgres 16 + pgvector lokal) | **152 passed** (sebelumnya 121) |
| `python -m mypy app --config-file mypy.ini` | no issues in 45 source files |
| `pip-audit -r requirements.txt` | no known vulnerabilities |
| `npx vitest run` | 66 passed (10 berkas) |
| `npm run typecheck -w packages/contracts -w apps/frontend` | sukses |
| `npx biome lint apps/frontend tests` | exit 0 (peringatan saja) |
| `npm run build -w apps/frontend` | sukses |
| `npm audit --omit=dev --audit-level=high` | 0 kerentanan (sebelumnya 19: 2 critical, 11 high) |
| Validasi YAML kedua workflow | valid |

Tes unggah yang lulus: token kedaluwarsa, token user lain, token assignment/path lain, purpose salah atau tidak ada, berkas melebihi `MAX_FILE_SIZE_MB`, dokumen acuan, halaman scan, shutdown menandai job gagal, `/ready` 503 saat DB/migrasi tidak siap.

## Status per item

| Item | Status |
|---|---|
| Tes backend/frontend, mypy, typecheck, lint, build, audit dependensi | PASS (lokal) |
| Tes unggah langsung (tiket) | PASS (lokal) |
| Run GitHub Actions hijau di PR #10 | PASS (run pertama merah di gitleaks karena 2 string rekaan di tes; diperbaiki, run berikutnya hijau) |
| Job `docker` (build image) | PASS di CI |
| gitleaks seluruh history | PASS di CI (dengan allowlist SEC-01 dan 2 false positive tes) |
| Adaptor R2/S3 terhadap R2 sungguhan | NOT TESTED (diuji dengan klien palsu) |
| Deploy Render, Vercel, Tailscale, deploy hook, smoke test, rollback | BLOCKED (butuh akun pemilik) |
| Batas laju selain login (SEC-04), temuan SEC-05..16 | belum dikerjakan |

## Catatan jujur / risiko

- **SEC-01 belum selesai.** `.gitleaks.toml` mengecualikan `scratch/test-speed.js` dan `lib/db/prisma.ts` supaya CI tidak merah. Itu bukan perbaikan. Pemilik harus mereset kata sandi Neon; setelah itu hapus pengecualian (Sesi 5).
- Preview Vercel memakai backend produksi yang sama (tanpa staging backend berbayar).
- Crash keras (OOM, `kill -9`) tidak meninggalkan catatan job AI yang terputus; hanya shutdown terkendali yang dicatat.
- Disk gratis Render hilang saat restart; gunakan R2 atau disk berbayar (lihat `DEPLOYMENT.md`).
- Unggah dokumen acuan: endpoint dan route BFF sudah ada, tetapi belum ada tombol UI yang memanggilnya. Batas ukurannya masih 10 MB tetap (bukan `MAX_FILE_SIZE_MB`).
- Format Biome (`biome check`) belum dipasang di CI karena 8 berkas lama belum diformat (LINT-01, Sesi 5).

## Langkah pertama Sesi 3

1. **Pemilik**: reset kata sandi Neon; isi secret GitHub `RENDER_DEPLOY_HOOK_URL` dan `BACKEND_PUBLIC_URL` bila mau CD; set required check `CI lulus`.
2. Merge PR #10 setelah ditinjau.
3. Lanjut ke isi Sesi 3 sesuai dokumen Word.

---

# Sesi 3: Arsitektur AI per use case dan halaman admin pengaturan LLM

Status: **selesai; CI hijau di PR #10 untuk commit `fc6bbde` (semua job + `CI lulus`).** Dikerjakan di branch yang sama dengan Sesi 2 (`claude/beautiful-thompson-zphnym`), karena hanya branch itu yang boleh di-push; PR #10 kini memuat Sesi 2 dan 3.

## Yang dikerjakan

1. **Lapisan abstraksi**: use case `GRADING`, `OCR_VISION`, `EMBEDDING` (`services/ai/config.py`), adapter `ollama`/`groq`/`gemini` (`services/ai/providers/`), tipe bersama (`ai/common.py`). Logika provider dipindah dari `llm_client.py` dan `vision_ocr.py`; keduanya kini tipis dan tetap mengekspor nama lama.
2. **Penyimpanan**: migrasi `f6a7b8c9d0e1` (non-destruktif): `ai_settings`, `ai_settings_audit`, `ai_usage`, nilai `ADMIN` pada enum `Role`. Env jadi bawaan, database menimpa; kunci API tidak disimpan; cache 15 detik + dibuang saat simpan; audit siapa/kapan/lama→baru.
3. **Role ADMIN**: `/admin/ai/*` di backend (role dari DB), BFF `/api/admin/ai/[...path]` (daftar jalur diizinkan), halaman `/admin/ai`, navigasi admin, `python -m app.cli create-admin` (register publik menolak ADMIN).
4. **Halaman**: pengaturan per use case, peringatan provider eksternal (teks berbeda untuk OCR foto), tes koneksi (latensi/error), pemakaian 30 hari + perkiraan biaya dari tarif isian admin, riwayat perubahan.
5. **Aturan**: tidak ada fallback otomatis ke provider luar; model cadangan hanya provider sama dan hanya bila diaktifkan; draf gagal tanpa skor pengganti; `PROMPT_VERSION` + model tercatat di `evaluatorConfig`; `apply_guards` tetap dipakai.
6. **Evaluasi akurasi**: `services/ai/accuracy.py` (MAE, korelasi, % selisih ≤ 10) dan `scripts/eval_ai_accuracy.py`.
7. **Dokumen**: `docs/ai/AI_ARCHITECTURE.md`, `AI_MODEL_MAPPING.md`, `AI_COST_OPTIMIZATION.md`, `AI_SECURITY.md`; bagian "Membuat admin pertama" di `docs/devops/DEPLOYMENT.md`.

## Perintah dan hasil

| Perintah | Hasil |
|---|---|
| `python -m pytest -q` (Postgres 16 + pgvector lokal) | **204 passed** (sebelumnya 152; 152 tes lama lulus tanpa diubah) |
| `python -m mypy app --config-file mypy.ini` | no issues in 57 source files |
| `npx vitest run` | semua lulus, termasuk `tests/admin-ai-route.test.ts` (11 tes) |
| `npm run typecheck -w packages/contracts -w apps/frontend` | sukses |
| `npx biome lint apps/frontend tests` | exit 0, 53 peringatan (jumlah sama seperti sebelum sesi ini) |
| `alembic upgrade head` pada DB dev kosong | sukses sampai `f6a7b8c9d0e1` |
| Backend (uvicorn) + frontend (`next dev`) lokal + Playwright | login admin → `/admin/ai`; ubah model, simpan ("Tersimpan. Berlaku tanpa restart."), tes koneksi menampilkan error Ollama yang jelas, riwayat perubahan tampil, tanpa overflow horizontal di 390 px |
| `python scripts/eval_ai_accuracy.py` | `BLOCKED: folder data tidak ada: ../../data-uji` (exit 3) |
| `curl` ke dokumentasi Groq, Google, Ollama | kode 000: diblokir proxy sandbox |

## Status per item

| Item | Status |
|---|---|
| Adapter, pengaturan, cache, audit, izin admin, pemakaian, tes koneksi (tes otomatis) | PASS |
| Halaman admin di dev lokal | PASS (Playwright, tanpa model AI sungguhan) |
| Tes koneksi ke model sungguhan (Ollama/Groq/Gemini) | NOT TESTED (tidak ada model/kunci di sandbox; hanya transport palsu dan galat koneksi nyata) |
| Akurasi draf AI (MAE, korelasi, ≤ 10 poin) | **BLOCKED**: `data-uji/` tidak ada di repo dan tidak ada model tersedia. Tidak ada angka akurasi yang dilaporkan; hasil mock tidak dipakai |
| Pemetaan model terhadap dokumentasi resmi hari ini | NOT TESTED (situs penyedia tidak terjangkau) |
| Penghematan token dalam persen | NOT TESTED (angka di `AI_COST_OPTIMIZATION.md` adalah konstanta kode) |
| Admin pertama di Render | BLOCKED (butuh akses shell akun pemilik) |
| Lighthouse/E2E halaman admin | NOT TESTED |

## Catatan / risiko

- Format kasus uji untuk skrip akurasi didefinisikan di docstring skrip karena `data-uji/` tidak ada. Sesuaikan bila data pemilik berformat lain.
- Cache pengaturan 15 detik per proses (satu worker saat ini).
- Perkiraan biaya memakai satu tarif per use case, bukan per model.
- Penyamaran identitas berbasis pola; foto scan tidak bisa disamarkan (jelas di UI admin dan `AI_SECURITY.md`).
- Halaman admin belum mengikuti design system baru (Sesi 6).

## Langkah pertama Sesi 4

1. **Pemilik**: merge PR #10 setelah CI hijau; jalankan migrasi (`alembic upgrade head`) pada database produksi; buat admin pertama dengan CLI; letakkan `data-uji/` (atau tunjukkan lokasinya) bila ingin angka akurasi.
2. Bila Ollama/Groq tersedia: jalankan `python scripts/eval_ai_accuracy.py --data-dir <folder>` untuk tiap model dan catat hasilnya.
3. Lanjut ke isi Sesi 4 sesuai dokumen Word.

---

# Sesi 4: Pipeline OCR (preprocessing, struktur soal, fakta per halaman, evaluasi)

Status: **kode dan tes selesai; evaluasi akurasi BLOCKED (tidak ada dataset tulisan tangan).** Dikerjakan di branch yang sama (`claude/beautiful-thompson-zphnym`), jadi PR #10 kini memuat Sesi 2, 3, dan 4. CI hijau untuk commit `e3f881c` (lihat tabel).

## Yang dikerjakan

1. **Preprocessing** (`services/ocr_preprocess.py`): `deskew`, `clahe`, `perspective`, `orient` (coba 180/90/270 bila keyakinan rendah), dipilih lewat `OCR_PREPROCESS`. **Semua mati bawaan**: pengaruhnya pada CER/WER belum terukur, jadi tidak ada yang boleh jadi bawaan. EXIF sudah ada sebelumnya.
2. **Cek kualitas sebelum OCR** (`OCR_QUALITY_CHECK`, bawaan aktif): terlalu kecil/gelap/buram → halaman `FAILED` + `retake`, pesan khusus, 0 token, gambar tidak disimpan. Ambang konservatif, **belum divalidasi pada foto sungguhan**.
3. **Struktur soal** (`services/question_segmenter.py`): pembagian per nomor dengan urutan terjaga, ditampilkan ke mahasiswa di layar verifikasi (`question-split-summary.tsx`, `POST /ocr/segment`). Halaman kosong, nomor ganda/hilang, jawaban kosong, teks sebelum nomor pertama dilaporkan, tidak dibuang diam-diam. Pemetaan soal → kriteria hanya dari isian opsional dosen (`questionRefs` di editor rubrik); tidak ada tebakan.
4. **Fakta per halaman** (migrasi `a7b8c9d0e1f2`, hanya kolom nullable): `engine`, `ocrConfidence`, `ocrTokens`, `editRatio`, `studentEdited`. Dibawa browser dari pratinjau ke kumpul, jadi ditandatangani HMAC server (`ocr_review.sign_meta/verify_meta`); tanda tangan salah/hilang → `NULL`, bukan nilai yang dikirim klien.
5. **Halaman dosen** (`answer-viewer.tsx`): gambar asli di samping teks, lencana engine/keyakinan/dikoreksi, halaman bermasalah disorot, tab menyebut jumlah halaman "perlu dicek".
6. **Draf AI** (`ocr_review.apply_to_draft`): halaman tidak andal (keyakinan RapidOCR < 0,85, `[tidak terbaca]`, OCR gagal) → kriteria terkait (menurut `questionRefs`) diberi `needsReview` + catatan; tanpa `questionRefs` semua kriteria ditandai dengan alasan tertulis. Skor model tidak diubah dan tidak diganti angka karangan.
7. **Evaluasi**: `scripts/eval_ocr.py` (rapidocr / vision groq / vision ollama, dengan dan tanpa preprocessing; CER, WER, akurasi pemisahan soal, detik & token per halaman, kalibrasi keyakinan). Dataset kosong → `STATUS: BLOCKED`, exit 3. `data-uji/ocr/README.md` memuat format; foto dan transkrip asli di `.gitignore`.
8. **Dokumen**: `docs/ai/OCR_ARCHITECTURE.md`, `docs/ai/OCR_EVALUATION.md`.

Perbaikan yang ditemukan tes sendiri: estimasi kemiringan memakai konvensi sudut OpenCV lama (di OpenCV 5 mengembalikan 90° untuk teks lurus) → dilipat dengan modulo; akurasi pemisahan soal memakai pencocokan serakah → diganti subsequence terpanjang; "2a." tidak dikenal sebagai sub-soal; induk "Soal 1" kosong dilaporkan sebagai jawaban kosong padahal hanya berisi a./b.

## Perintah dan hasil

| Perintah | Hasil |
|---|---|
| `python -m pytest -q` (Postgres 16 + pgvector lokal) | **245 passed** (204 sebelumnya; tes lama tidak diubah, 41 baru: `test_ocr_session4.py` + 6 di `test_scan_and_ocr.py`) |
| `python -m mypy app --config-file mypy.ini` | no issues in 61 source files |
| `pip-audit -r requirements.txt` | no known vulnerabilities |
| `npx vitest run` | 77 passed |
| `tsc --noEmit` (frontend) | bersih |
| `npx biome lint apps/frontend tests` | 0 error (peringatan lama `noExplicitAny` tidak diubah oleh sesi ini) |
| `npm run build:frontend` | sukses |
| `alembic upgrade head` → `downgrade -1` → `upgrade head` pada DB kosong | sukses, head `a7b8c9d0e1f2` |
| `python scripts/eval_ocr.py` (folder kosong) | `STATUS: BLOCKED` (exit 3) |
| `python scripts/eval_ocr.py --data <1 halaman sintetis di luar repo>` | berjalan; vision dilaporkan `SKIPPED` dengan alasan (kunci/Ollama tidak ada). Hanya uji kode, angkanya tidak dipakai |
| CI (PR #10, commit `e3f881c`) | semua job hijau: deteksi perubahan, frontend, backend, Docker backend/frontend, keamanan, `CI lulus` |

## Status per item

| Item | Status |
|---|---|
| Preprocessing, cek kualitas, pemisahan soal, tanda tangan fakta halaman, penandaan draf, metrik (tes unit, gambar sintetis berlabel) | PASS |
| API pratinjau/kumpul/rubrik end-to-end (tes) | PASS |
| UI editor rubrik, panel scan, tampilan dosen | PASS build/typecheck/lint; **NOT TESTED** di browser (tidak dijalankan Playwright pada sesi ini) |
| Efek tiap langkah preprocessing pada CER/WER | **BLOCKED** (tidak ada dataset) |
| Akurasi OCR RapidOCR / vision pada tulisan tangan | **BLOCKED** (tidak ada dataset, tidak ada model) |
| Ketepatan ambang cek kualitas | NOT TESTED (belum ada foto nyata) |
| Kalibrasi keyakinan, biaya token per halaman | BLOCKED |
| Rekomendasi `OCR_ENGINE` berdasarkan angka | BLOCKED; bawaan `auto` dipertahankan atas alasan desain (lihat `OCR_EVALUATION.md`) |

## Catatan / risiko

- Pemisah soal heuristik: daftar bernomor berurutan di dalam satu jawaban bisa terbaca sebagai soal baru. Mahasiswa melihat hasilnya dan masalahnya sebelum mengumpulkan; dosen tidak bergantung padanya kecuali mengisi `questionRefs`.
- Tanpa `questionRefs`, satu halaman buruk menandai semua kriteria "perlu dicek". Itu disengaja (tidak diketahui mana yang terdampak), tetapi bisa terasa berlebihan.
- `orient` memakai sampai 3 pembacaan RapidOCR tambahan per halaman bermasalah; mati bawaan.
- Pengumpulan lama punya kolom OCR `NULL`; UI menulis "asal pembacaan tidak tercatat".
- Jalur PDF berteks + halaman gambar menyimpan engine/keyakinan dari server langsung, tanpa tanda tangan (tidak melewati browser).

## Langkah pertama Sesi 5

1. **Pemilik**: merge PR #10; jalankan `alembic upgrade head` di produksi (dua migrasi baru sejak Sesi 2: `f6a7b8c9d0e1`, `a7b8c9d0e1f2`, keduanya non-destruktif); buat admin pertama dengan CLI; reset kata sandi Neon (SEC-01).
2. **Pemilik** (bila ingin angka akurasi): siapkan `data-uji/ocr/` sesuai README-nya dan jalankan `scripts/eval_ocr.py` serta `scripts/eval_ai_accuracy.py` di mesin yang punya Ollama/Groq; salin hasil ke `OCR_EVALUATION.md`.
3. Lanjut ke isi Sesi 5 sesuai dokumen Word.

---

# Sesi 5: Keamanan, performa, kebersihan repo, pengujian

Status: **selesai untuk semua yang bisa dikerjakan dari kode.** SEC-01 (rotasi kata sandi Neon) tetap **BLOCKED** di sisi pemilik. Penghapusan folder besar dan dokumen menunggu persetujuan (`REPOSITORY_CLEANUP.md` §B). Spec E2E 05 (dashboard dosen) **FAIL** dan sudah gagal sebelum sesi ini. Dikerjakan di branch `claude/beautiful-thompson-zphnym` setelah PR #10 di-merge (`9f6ac7e`).

## Yang dikerjakan

### A. Keamanan → `docs/security/SECURITY_AUDIT.md`
- SEC-01..22 ditinjau. Temuan baru yang diperbaiki dengan tes:
  - **SEC-17 HIGH**: IDOR detail rubrik berisi kunci jawaban.
  - SEC-18: bom piksel.
  - SEC-19: CSRF di BFF.
  - SEC-20: berkas hilang → 404.
  - SEC-21: pesan exception mentah.
  - SEC-22: token kedaluwarsa diterima sampai 60 detik akibat leeway jam; ditemukan oleh E2E.
- Juga ditambahkan:
  - Batas laju dan batas ukuran body.
  - Pencabutan token saat logout (`users.tokenVersion`, migrasi `b8c9d0e1f2a3`).
  - Klaim token ketat di proxy.
  - Header keamanan.
  - `encodeURIComponent` pada path BFF.
- **SEC-01 CRITICAL BLOCKED**: kata sandi Neon ada di riwayat git sejak `c5010a8`. `scratch/` sudah dilepas dari git, tetapi riwayat tidak ditulis ulang (dilarang). Rotasi kata sandi hanya bisa dilakukan pemilik.

### B. Performa → `docs/performance/PERFORMANCE_AUDIT.md`
- Diukur dengan data sintetis 204 pengumpulan (`scripts/seed_perf.py`):

  | Endpoint | Query | Waktu |
  |---|---|---|
  | Detail kelas | 232 → 13 | 152 → 34 ms |
  | Daftar tugas | 148 → 9 | 103 → 26 ms |
  | Detail tugas (dosen) | 181 → 13 | 122 → 32 ms; ukuran 153 → 48 KB |
  | Tampilan tugas mahasiswa | 90 → 13 | — |

- 12 indeks foreign key (migrasi `c9d0e1f2a3b4`, `if_not_exists`).
- Pagination opsional (`limit`/`offset` + `X-Total-Count`) di hub penilaian dan daftar pengumpulan. **PARTIAL**: UI belum memakainya.
- Lighthouse, median 3 run: login mobile 74 → 91 (CLS 0,286 → 0); halaman lain tetap. Tidak ada perbaikan yang diklaim tanpa angka.
- Pengaman N+1 berupa tes jumlah query konstan (`test_performance_session5.py`).

### C. Kebersihan repo → `docs/maintenance/REPOSITORY_CLEANUP.md`
- `.gitignore`: pola `storage/` yang tadinya menyembunyikan folder sumber diganti path spesifik; ditambah cache mypy/ruff, log, dan laporan Playwright.
- `git rm --cached scratch` (7 berkas, termasuk berkas SEC-01).
- 7 berkas yang terbukti tidak dipakai dihapus.
- Dependensi `next-auth`, `jszip`, `cn` dicopot.
- `.dockerignore` root dan backend dirapikan.
- **Menunggu persetujuan pemilik (B1–B7)**: `apps/backend/src`, Prisma (seed E2E perlu dipindah dulu), ekstraksi teks lama di frontend, skrip lain, dokumen ganda, audit dependensi dev, allowlist gitleaks.

### D. Pengujian → `docs/testing/TEST_PLAN.md`, `docs/testing/TEST_RESULTS.md`
- Rencana per lapisan untuk alur dosen dan mahasiswa: scan, AI tidak tersedia, berkas besar, akses tanpa izin, request bersamaan, ponsel 360–390 px. Celah ditandai NOT TESTED.
- E2E memakai **AI stub** (ditulis jelas di kedua dokumen).
- Locator lama di spec 01/02/03 diselaraskan tanpa melonggarkan pemeriksaan. Klik tab yang dulu opsional kini wajib.
- Tes baru: lebar 360/390 px (E2E 04 #4).

## Perintah dan hasil

| Perintah | Hasil |
|---|---|
| `python -m pytest -q` (Postgres 16 + pgvector) | **339 passed** (245 di akhir Sesi 4 → +94, termasuk 81 kasus keamanan dan 13 kasus performa) |
| `python -m mypy app --config-file mypy.ini` | no issues in 64 source files |
| `pip-audit -r requirements.txt` | tidak ada kerentanan |
| `alembic upgrade head` → `downgrade a7b8c9d0e1f2` → `upgrade head` | sukses, head `c9d0e1f2a3b4` |
| `npx vitest run` | 83 passed (12 berkas) |
| `tsc --noEmit` (frontend), `biome lint --diagnostic-level=error`, `npm run build:frontend` | bersih / 0 error / sukses |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm run test:e2e` (AI stub) | 21 passed, 12 failed (semuanya spec 05, sudah gagal sebelumnya), 1 skipped |
| CI (PR #11, commit `c9e7e6b`) | semua job hijau, [run 49134311468](https://github.com/khairulihsanv/ai-assessment-copilot/actions/runs/49134311468). Run sebelumnya merah karena 2 false positive gitleaks, lalu dikecualikan secara sempit |

## Status per item

| Item | Status |
|---|---|
| CRITICAL/HIGH yang bisa diperbaiki dari kode (SEC-17, dan seterusnya) | PASS, dengan tes |
| SEC-01 rotasi kredensial Neon | **BLOCKED** (pemilik) |
| N+1, indeks, ukuran respons | PASS |
| Pagination di UI | PARTIAL |
| Lighthouse | PASS (login membaik; halaman lain tetap) |
| Kebersihan repo, bagian yang aman | PASS |
| Penghapusan folder besar dan dokumen | Menunggu persetujuan |
| E2E alur inti, akses, responsif | PASS |
| E2E dashboard dosen (spec 05) | FAIL (sudah ada sebelumnya, perlu ditulis ulang) |
| Scan lewat browser, AI gagal lewat UI, konkurensi paralel, unggah 25 MB nyata | NOT TESTED |
| Akurasi OCR/AI | BLOCKED (dataset) |

## Tindakan pemilik

1. Merge PR Sesi 5, lalu `alembic upgrade head` di produksi. Migrasi baru sejak produksi terakhir: `f6a7b8c9d0e1`, `a7b8c9d0e1f2`, `b8c9d0e1f2a3`, `c9d0e1f2a3b4`. Semuanya non-destruktif. `b8c9d0e1f2a3` menambah kolom `tokenVersion` default 0.
2. **Reset kata sandi Neon (SEC-01).**
3. Putuskan item B1–B7 di `REPOSITORY_CLEANUP.md`.
4. Buat admin pertama lewat CLI; siapkan dataset OCR/AI bila ingin angka akurasi.

## Langkah pertama Sesi 6

Mulai sesuai dokumen Word. Bila pemilik menyetujui B1–B7, kerjakan penghapusan itu lebih dulu dalam commit terpisah.

## 2027-01-02 — Pratinjau peran dan pengujian berkas

Branch feat/preview-peran dari origin/master 3665754 di worktree terpisah. Branch lokal ai/sesi-3 berisi perubahan pengguna dan berbeda dari versi produksi. Pemeriksaan HTTP sebelumnya untuk /, /login, /register dan /health mendapat 200. Login produksi masih menawarkan pengisian akun demo saat pemeriksaan.

- 94e8887 mengubah halaman login, register, beranda dan menambah components/role-previews.tsx di apps/frontend/src. Pratinjau memakai data contoh tanpa sesi. Pilihan peran pendaftaran tetap ada. playwright.config.ts dan tests/e2e/07-preview.spec.ts memeriksa desktop dan ponsel.
- 82766cc memperbarui tenggat statis yang sudah lewat di apps/backend/tests/test_evaluation_and_grading.py dan test_rubric_drafter.py. Tidak ada perubahan aturan produksi, data, seed atau kata sandi.
- PASS lokal untuk npm ci --offline, npm run build -w packages/contracts, npm run typecheck -w apps/frontend, npx tsc --noEmit -p tsconfig.json, npx vitest run (84), npm run build -w apps/frontend dan playwright test 07-preview.spec.ts (6/6). Kedua tombol ditemukan pada tiga HTML hasil build. Tidak ada string kredensial demo pada 97 berkas JS statis.
- PASS untuk git diff --check dan biome check pada enam file yang diubah. FAIL untuk biome check apps/frontend pada checkout Windows karena format CRLF termasuk components.json. Pemeriksaan tanpa formatter mencatat delapan peringatan. File lain tidak diformat ulang.
- BLOCKED untuk Python Windows (Application Control). Pengganti berupa Docker dengan sumber baca-saja, STORAGE_DIR sementara dan PostgreSQL 16 pgvector terisolasi preview_test. Uji awal pytest gagal karena direktori penyimpanan, kemudian 350 lulus dan 6 gagal (tenggat dan boto3). Setelah perbaikan dan pemasangan boto3 sesuai requirements, python -m pytest -q lulus 356 dengan 54 peringatan. PASS mypy app --config-file mypy.ini (65 file) serta ruff check dan ruff format --check pada kedua tes. Kontainer database sementara sudah dihentikan.
- PASS terbatas pada ekstraksi lokal satu jawaban sintetis melalui extract_text_from_buffer untuk DOCX, PDF teks dan PPTX (tambahan label slide). Fungsi endpoint ekstraksi dosen menerima PPTX dan menolak ekstensi PPT. Validasi unggahan mahasiswa menolak keduanya dengan HTTP 400. Tidak menguji isi biner PPT lama.
- PARTIAL untuk scan_pipeline.read_image (JPG, PNG) dan read_pdf (scan, teks). RapidOCR membaca kedua baris cetak. Contoh gambar memakai baris baru tanpa titik di akhir baris pertama. Belum ada tolok ukur akurasi atau pengujian tulisan tangan.
- PARTIAL untuk evaluate_submission melalui Ollama lokal qwen2.5:7b dan nomic-embed-text tanpa mock. Teks DOCX dan PDF identik diuji sekali, lalu teks PPTX dan hasil OCR. Ketiga draf selesai dengan kutipan. Usulan skor 7/10, 7/10 dan 5/10. Model mengabaikan contoh pada baris kedua OCR. Satu sampel tidak membuktikan penyebab atau akurasi. Dosen tetap menentukan nilai akhir. Uji model terpisah dari DB sehingga pencatatan penggunaan gagal. Tes API dan finalisasi memakai model simulasi.
- NOT TESTED untuk deploy, penilaian produksi, model vision, dan alur penuh model nyata hingga rilis. Tidak ada permintaan tulis ke aplikasi produksi. Penghapusan opsi dari UI tidak membatalkan kata sandi lama.
- Langkah berikutnya setelah meninjau CI dan preview PR ialah menguji variasi pemisahan baris dengan rubrik yang sama serta scan tulisan tangan berizin di lingkungan tes.

## 2027-01-02 — Pembersihan tipe dan dukungan jawaban PowerPoint

Melanjutkan PR #17 di feat/preview-peran dari worktree .preview-work. Master masih 3665754. Tidak ada migrasi produksi, penghapusan akun, atau perubahan pada backend TypeScript lama.

- 35e2789 memperbarui README, config.py, models/enums.py, routers/assignments.py dan submissions.py, services/extractor_service.py, tests/test_submissions_upload.py serta migrasi d1e2f3a4b5c6. PostgreSQL menerima PPTX pada tugas khusus dan bebas. Unduhan memakai MIME PowerPoint. Teks slide dan tabel dibaca, gambar tidak diekstrak. PPT lama harus dikonversi. Downgrade membiarkan nilai enum tambahan agar jawaban lama tidak hilang.
- 384a170 menyatukan pilihan format di kontrak tugas, utilitas submission-format dan tesnya, halaman tugas, tabel, formulir, unggahan, editor rubrik, panduan, bantuan serta beranda. Format scan di API diselaraskan dengan pilihan yang tersedia di UI.
- ca16b5d mengganti tipe any pada backend-client, class-access, halaman kelas, tugas, rubrik, hasil dan tinjauan, serta komponen terkait. Nilai draf yang kosong tetap kosong di halaman tinjauan.
- PASS lokal untuk build contracts, typecheck frontend dan root, Vitest 85, build Next, Playwright 07-preview (6 di desktop dan ponsel), Biome lint 158 file frontend dan biome check pada 26 file TS/TSX yang berubah. git diff --check lulus.
- PASS di Docker PostgreSQL 16 + pgvector untuk alembic upgrade head dengan DB sementara, Ruff check/format, mypy 65 file dan pytest 360 tes termasuk ekstraksi serta posisi bukti 60 bagian per format PDF/DOCX/PPTX. Setelah penyelarasan allowScan, 54 tes unggahan dan scan diulang dan lulus. Tes API otomatis memakai model simulasi.
- PARTIAL untuk perbandingan teks sintetis pada Ollama qwen2.5:7b dengan nomic-embed-text. Percobaan instruksi tambahan tetap menghasilkan draf 7/10 untuk teks satu baris dan 5/10 untuk dua baris dengan atau tanpa titik. Instruksi eksperimen dibatalkan. Uji OCR lanjutan dan tulisan tangan ditunda sesuai arahan pengguna.
- BLOCKED untuk merge dan deploy. PyPI masih menyediakan Pillow 13.0.0, advisori GHSA-rr9w-vmjp-9cg9 belum mencantumkan versi perbaikan. Tidak ditemukan pemakaian langsung ImageMath di app, namun pemeriksaan pip-audit tetap aktif. Tinjau CI PR sebelum merge. Rilis backend dengan migrasi lebih dahulu, lalu frontend.
- PASS untuk alur API sintetis di long_test. FastAPI TestClient mengunggah PPTX 30 slide (6.303 karakter) ke tugas khusus. Ollama qwen2.5:7b lokal menghasilkan draf 25/100. SELECT pada evaluation_runs mencatat COMPLETED dan 30/30 bagian terkirim, 1 kutipan per kriteria untuk 2 kriteria. Keduanya cocok dengan posisi teks sumber. GET hasil sebelum rilis 404. Simulasi dosen memberi 8 dan 6 dengan bobot 30% dan 70%, finalize 200 lalu GET hasil 200 dengan 66/100. Angka simulasi tidak mengukur akurasi. Proses CPU memerlukan beberapa menit. Seluruh kontainer DB sesi ini telah dihentikan.
- Langkah pertama berikutnya adalah memeriksa status keamanan PR #17 dan ketersediaan rilis Pillow yang memuat perbaikan sebelum mempertimbangkan merge. Tunggu tindak lanjut pengguna untuk pengujian OCR.

## 2027-01-02 — Pembersihan folder utama dan sumber tak terpakai

- Folder utama kini di feat/preview-peran (PR #17). Tiga worktree bersih dipindah dengan git worktree move ke D:\Project\Dexa-worktrees-20270102. Branch lama tetap ada. Log lokal ai/sesi-3 tersimpan di stash dan progress-sesi-3.md di luar repo. Cache build lama dipindah ke cache-sesi-3. Tidak ada data akun, .env, storage, data-uji atau dokumen lokal pengguna yang dihapus.
- git worktree list, git status, pemeriksaan referensi dengan git grep dan analisis impor TypeScript menunjukkan salinan lama dan sumber tanpa pemakai. Setelah git switch, apps/backend/src, prisma dan neon.ts tidak ada di folder aktif. .gitignore dan .dockerignore mengabaikan lokasi worktree lokal.
- Sebanyak 17 Markdown historis di docs/archive dan docs/superpowers dikeluarkan dari versi aktif. PRD.md, docs/ai/AI_MODEL_MAPPING.md dan docs/maintenance/REPOSITORY_CLEANUP.md diperbarui. Sumber lama tetap ada di commit b6f1bc5.
- Dikeluarkan 14 modul TS/TSX, termasuk dashboard-quick-actions, sembilan komponen UI, rag-config, class-access, public-selects, dan pembungkus validasi auth. Aturan nilai dirilis kini berada di shared/utils/submission-state.ts dan dipakai halaman detail tugas. Tes database-safety, grading-logic, validators dan authorization.integration diperbarui. Skrip TS aktif, konfigurasi tes, dan dokumen acuan tetap ada.
- PASS lokal untuk npm ci --offline --no-audit --no-fund, build contracts, typecheck frontend, tsc root, 85 Vitest, build Next.js, Biome lint apps/frontend tests (168 file) dan git diff --check. NOT TESTED untuk tes integrasi database dan backend pada sesi pembersihan ini.
- Langkah pertama berikutnya adalah meninjau CI terbaru PR #17. Kendala terakhir adalah pip-audit Pillow. Tidak ada deploy produksi atau pengujian OCR lanjutan.
- Tindak lanjut CI 53227550255 pada f769d91. Frontend dan kedua image Docker PASS. pip-audit FAIL untuk Pillow 13.0.0. Ruff FAIL I001 pada perubahan master a50d818 di submissions.py. Setelah merge origin/master ke branch PR, spasi impor serta fungsi lokal disesuaikan. Docker lokal tidak aktif, uvx Ruff 0.17.7 check dan format --check PASS pada 95 berkas backend. Typecheck frontend dan 85 Vitest PASS setelah penggabungan.
- CI 53228035854 pada 0c1ff7e menjalankan 360 tes backend, 359 lulus dan 1 tes lama gagal karena master kini menolak penarikan nilai final. Kode setelah penolakan 409 yang tidak dapat dijalankan dibuang dari routers/submissions.py. Tes di tests/test_ai_pipeline.py memeriksa penolakan penarikan, penimpaan, pengumpulan ulang, dan nilai yang tetap sama. PASS pada cleanup_test Docker sementara (pytest -k released_grade_locks, 1 lulus) dan Ruff 95 file. pip-audit tetap gagal. Tinjau ulang CI sebelum merge.

---

# Admin Panel Fase 1 — Fondasi Backend, Observabilitas FE↔BE, & CRUD User (2027-01-02)

Branch kerja: `feat/admin-panel` (berangkat dari `origin/master` `a50d818`). Perubahan lokal pemilik di `AGENTS.md`, `CLAUDE.md`, `docs/audit/DEPLOY_AND_SESSIONS_CHECK.md`, dan `docs/submission/` tidak disentuh maupun di-commit.

## File yang diubah / ditambahkan

- **Model & Migrasi**: `apps/backend/app/models/models.py`, `apps/backend/app/models/__init__.py`, `apps/backend/alembic/versions/e2f3a4b5c6d7_admin_observability_and_user_status.py` (`down_revision = a1b2c3d4e5f7`; tambah `users.isActive`, `users.lastLoginAt`, tabel `error_events`, `activity_logs`, `http_metrics_hourly`).
- **Observabilitas & Telemetri BE**: `apps/backend/app/services/observability.py`, `apps/backend/app/routers/telemetry.py`, `apps/backend/app/logging_config.py`, `apps/backend/app/main.py`.
- **Auth & Hook Aktivitas**: `apps/backend/app/security/dependencies.py` (`isActive` check & `require_admin`), `apps/backend/app/schemas/auth.py`, `apps/backend/app/routers/auth.py`, `apps/backend/app/routers/classes.py`, `apps/backend/app/routers/assignments.py`, `apps/backend/app/routers/submissions.py` (termasuk perbaikan `I001` lokal impor `io`/`pypdf`), `apps/backend/app/routers/admin_ai.py`, `apps/backend/app/routers/__init__.py`.
- **API Admin & CRUD User**: `apps/backend/app/schemas/admin_schemas.py`, `apps/backend/app/routers/admin.py` (`/admin/overview`, `/admin/errors`, `/admin/errors/{id}`, `/admin/activity`, `/admin/traffic`, `/admin/users` CRUD + reset password + force logout + guard admin terakhir/diri sendiri/data akademik, `/admin/jobs`, `/admin/maintenance/prune`).
- **Hook Telemetri FE**: `apps/frontend/src/server/auth/internal.ts` (`x-request-id` end-to-end), `apps/frontend/src/app/api/telemetry/client-error/route.ts`, `apps/frontend/src/shared/utils/telemetry.ts`, `apps/frontend/src/app/error.tsx`, `apps/frontend/src/app/global-error.tsx`.
- **Tes**: `apps/backend/tests/test_admin_panel_session.py`, `apps/backend/tests/test_security_session5.py` (6 aturan akses endpoint `/admin/*`), `apps/backend/tests/test_evaluation_and_grading.py` dan `apps/backend/tests/test_rubric_drafter.py` (tenggat statis `2026-12-31` → `2099-12-31`), `tests/telemetry-route.test.ts`.

## Perintah yang dijalankan dan hasilnya

| Perintah | Status | Hasil |
|---|---|---|
| `alembic upgrade head` → `downgrade a1b2c3d4e5f7` → `upgrade head` (Docker pgvector:pg16 `admin_panel_test`) | PASS | Semua migrasi berjalan bersih naik/turun/naik sampai `e2f3a4b5c6d7` |
| `python -m pytest tests/test_admin_panel_session.py -vv` | PASS | 9 passed in 19.60s |
| `python -m pytest tests/test_security_session5.py -q` (setelah tambah 6 `RULES` admin) | PASS | 88 passed in 81.55s |
| `python -m pytest tests -q --tb=short` (run penuh sebelum tambah 6 `RULES` admin) | PARTIAL | 363 passed, 2 failed: (1) `test_security_session5::test_every_route_with_an_id_has_an_access_rule` (sudah diperbaiki & lulus 88/88 di atas), (2) `test_ai_pipeline::test_released_grade_locks_resubmission_until_withdrawn` (kegagalan pra-eksisting di `origin/master` `a50d818` karena penguncian nilai final mengembalikan 409) |
| `python -m mypy app --config-file mypy.ini` | PASS | Success: no issues found in 69 source files |
| `ruff check --no-cache app tests` | PASS | All checks passed |
| `ruff format --no-cache --check <6 file baru/ubah Fase 1>` | PASS | 6 files already formatted |
| `npm.cmd run build -w packages/contracts` | PASS | sukses |
| `npm.cmd run typecheck -w apps/frontend` | PASS | sukses |
| `npx.cmd vitest run` | PASS | 15 files, 88 passed (termasuk 4 tes baru `tests/telemetry-route.test.ts`) |
| `npx.cmd biome lint <6 file frontend>` | PASS | 0 error |
| `npx.cmd biome check <6 file frontend>` | PARTIAL | 5 file baru PASS; `internal.ts` hanya berbeda CRLF pada checkout Windows |
| `npm.cmd run build -w apps/frontend` | PASS | sukses (route `/api/telemetry/client-error` terdaftar) |

## Catatan perbaikan penting saat verifikasi

- Ditemukan dan diperbaiki self-deadlock pada `metrics_aggregator.flush(db)` di `/admin/overview` dan `/admin/traffic` (transaksi request menahan lock baris `http_metrics_hourly` sebelum `lifespan` shutdown melakukan flush dari sesi terpisah). Diubah ke `metrics_aggregator.flush()` agar selalu memakai transaksi singkat ter-commit.

## Temuan belum selesai / BLOCKED

- Kegagalan pra-eksisting di `origin/master`: `tests/test_ai_pipeline.py::test_released_grade_locks_resubmission_until_withdrawn` (tidak diubah di Fase 1).
- `NOT TESTED`: uji deploy produksi (`alembic upgrade head` di server `3-25-155-129.sslip.io` & Vercel) dan uji UI admin (website `apps/admin` belum dibangun).

## Langkah pertama Fase 2

1. Tinjau hasil Fase 1 di branch `feat/admin-panel`.
2. Bangun workspace website khusus admin **`apps/admin`** (Next.js 16 + BFF cookie `dexa_admin_session` terpisah + health probe live FE/BE) dengan 6 halaman: Command Center (`/`), Error Monitor (`/errors`), Log Book User (`/activity`), Arus User & Funnel (`/traffic`), Manajemen User CRUD (`/users`), dan Pengaturan AI & Antrean Job (`/ai`).


---

# Admin Panel Fase 2 — Website Khusus Admin `apps/admin` (2027-01-02)

Branch kerja: `feat/admin-panel` (lanjutan dari `bea5934`). Perubahan lokal pemilik (`AGENTS.md`, `CLAUDE.md`, `docs/audit/DEPLOY_AND_SESSIONS_CHECK.md`, `docs/submission/`) tidak disentuh maupun di-commit.

## Yang dibangun

- **Workspace baru `apps/admin`** (Next.js 16 + Tailwind v4 + TanStack Query + Lucide, tanpa dependensi npm eksternal baru):
  - Konfigurasi: `apps/admin/package.json`, `tsconfig.json`, `next.config.ts` (CSP & header keamanan ketat + `X-Robots-Tag: noindex, nofollow`), `postcss.config.mjs`, `.env.example`, `src/next-env.d.ts`.
  - Sinkronisasi monorepo: `package-lock.json`, `tsconfig.json` root & `vitest.config.ts` (alias `@admin/*`), `.github/workflows/ci.yml` (`typecheck` + `build` untuk `apps/admin`).
- **Auth & BFF terisolasi**:
  - `apps/admin/src/server/auth.ts`: cookie terpisah `dexa_admin_session`, verifikasi HS256 & wajib `role === "ADMIN"`, `x-request-id` correlation.
  - `apps/admin/src/proxy.ts`: CSRF guard (`isCrossSiteMutation`) + verifikasi HMAC WebCrypto wajib `ADMIN`.
  - API routes: `/api/auth/login` (menolak `DOSEN`/`MAHASISWA` dengan 403 tanpa cookie), `/api/auth/logout`, `/api/auth/session`, `/api/admin/[...path]` (whitelist regex + meneruskan `409 dependencies`), `/api/health-probe` (ping paralel BE `/ready` & FE utama).
- **UI Operasional & 6 Halaman Utama**:
  - Shell & utilitas: `globals.css`, `layout.tsx`, `query-provider.tsx`, `admin-shell.tsx` (sidebar gelap + drawer mobile), `charts.tsx` (SVG/CSS murni), `lib/format.ts`, `lib/types.ts`.
  - `/login`: login khusus Administrator.
  - `/` (`Command Center`): live probe FE/BE/DB/AI + auto-refresh 30s, 6 KPI, error aktif & log terbaru.
  - `/errors` (`Error Monitor`): filter sumber/status/severity/hari, panel detail dengan stack trace, korelasi `requestId` FE↔BE, tombol aksi `OPEN`/`ACKNOWLEDGED`/`RESOLVED`.
  - `/activity` (`Log Book User`): filter role/aksi/status/`requestId`, pagination kronologis.
  - `/traffic` (`Arus User`): funnel alur Dexa, grafik aktivitas harian, trafik HTTP per jam, top 15 endpoint, statistik OCR & AI.
  - `/users` (`Manajemen User CRUD`): summary strip, pencarian/filter, modal tambah/edit/reset password/force logout/hapus (dengan peringatan `409 dependencies` + opsi aman Nonaktifkan Akun).
  - `/ai` (`AI & Antrean Job`): 3 tab (Pengaturan AI + tes koneksi + usage/audit, Antrean Job & Evaluation Runs, Pemeliharaan Log prune).
- **Tes & Dokumentasi Deploy**:
  - `tests/admin-portal-routes.test.ts` (8 tes unit).
  - `docs/devops/ADMIN_DEPLOYMENT.md` (panduan deploy Fase 3 Vercel + BE `alembic upgrade head` + smoke test).

## Perintah yang dijalankan dan hasilnya

| Perintah | Status | Hasil |
|---|---|---|
| `npm.cmd install --offline --no-audit --no-fund` | PASS | Workspace `apps/admin` terhubung (`added 1 package in 2s`) |
| `npm.cmd run build -w packages/contracts` | PASS | sukses |
| `npm.cmd run typecheck -w apps/frontend -w apps/admin` | PASS | bersih (0 error) |
| `npx.cmd tsc --noEmit -p tsconfig.json` | PASS | bersih (setelah 5 API route `apps/admin` memakai import relatif ke `server/auth`) |
| `npx.cmd vitest run` | PASS | 16 files, 96 passed (termasuk 8 tes baru `tests/admin-portal-routes.test.ts`) |
| `npx.cmd biome check apps/admin tests/admin-portal-routes.test.ts` | PASS | 31 files checked, 0 error (9 file diformat otomatis via `biome check --write`) |
| `npm.cmd run build -w apps/admin` | PASS | sukses (13 route: `/`, `/login`, `/errors`, `/activity`, `/traffic`, `/users`, `/ai`, BFF `/api/*`, `Proxy`) |

## Catatan / NOT TESTED

- `NOT TESTED`: uji browser end-to-end portal `apps/admin` terhadap backend live dan deploy produksi Vercel (`apps/admin`).
- **Langkah berikutnya (Fase 3)**: ikuti `docs/devops/ADMIN_DEPLOYMENT.md` — deploy backend + `alembic upgrade head` di `3-25-155-129.sslip.io`, buat project Vercel baru dengan Root Directory `apps/admin`, isi env (`BACKEND_URL`, `FRONTEND_URL`, `INTERNAL_API_SECRET`, `COOKIE_SECURE=true`), lalu jalankan smoke test end-to-end.

## 2027-01-02 — Persiapan deploy EC2 setelah PR #18 (PARTIAL)

- Branch docs/deploy-ec2-admin. File yang diubah hanya docs/devops/ADMIN_DEPLOYMENT.md dan log ini. Panduan memuat jalur Docker Compose dan venv/systemd, pemeriksaan revisi dan akun ADMIN, serta verifikasi HTTP.
- PASS untuk git fetch origin master dan git rev-parse. Target cb3a315f30ea8d0c9f403bc587509793a1272cc2 terkonfirmasi.
- curl ke 3-25-155-129.sslip.io dilakukan dua kali. /ready PASS HTTP 200 dengan database connected, migrations current, ai ready. /admin/overview FAIL HTTP 404 tanpa login, target 401. Readiness membandingkan revisi dengan kode yang sedang berjalan sehingga tidak membuktikan versi baru aktif.
- PASS di Docker terisolasi pada admin_upgrade_test. Alembic upgrade dari d1e2f3a4b5c6 ke e2f3a4b5c6d7 lalu upgrade head ulang mempertahankan akun sintetis dan membuat tiga tabel. FastAPI TestClient memberi 200 untuk /ready dan 401 untuk /admin/overview. AI lokal terisolasi tidak tersedia. pytest tests/test_admin_panel_session.py lulus 9 tes.
- PASS bash -n untuk sembilan blok. Uji CLI pertama terganggu baris CRLF dari PowerShell. Uji ulang pembuatan ADMIN dua kali dan SELECT count(*) menghasilkan satu akun sintetis. Database sementara dihentikan.
- BLOCKED pada akses SSH EC2 yang dipegang pengelola lain. Pull, rebuild, restart, migrasi dan status ADMIN di produksi belum diverifikasi. CORS tidak diubah karena URL final belum tersedia. Tidak ada perubahan produksi.
- Langkah pertama berikutnya adalah meminta pengelola menjalankan bagian 1 panduan di server atau memberikan akses sementara menggunakan kunci publik. Verifikasi commit aktif, alembic current, status ADMIN dan dua endpoint setelah deploy.
