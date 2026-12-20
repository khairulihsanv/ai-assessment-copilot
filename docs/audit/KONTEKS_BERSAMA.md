<!-- Salinan Konteks Bersama dari dokumen 'Prompt Agent Dexa Assessment — 7 Sesi'. Tempel juga ke AGENTS.md (di bawah blok Next.js) agar terbaca semua agent. -->

# KONTEKS PROYEK DEXA ASSESSMENT (wajib dibaca sebelum bekerja)

## Apa itu Dexa
- Platform tugas & penilaian untuk DOSEN dan MAHASISWA. Role ADMIN ada di enum,
  tetapi belum punya halaman.
- AI hanya menyusun DRAF nilai per kriteria rubrik beserta kutipan bukti dari
  jawaban mahasiswa. Nilai akhir SELALU keputusan dosen (Human-in-the-Loop).
  Prinsip ini tidak boleh diubah.
- Istilah: "assessment" = Tugas (Assignment) + Rubrik (kriteria berbobot).
  TIDAK ADA bank soal, AI pembuat soal, atau chat assistant. Use case AI yang ada:
  (1) draf penilaian, (2) OCR/model vision untuk scan, (3) embedding untuk retrieval.
  Use case lain hanya boleh dicatat sebagai "future enhancement", JANGAN dibangun.
- Scan kertas: mahasiswa memotret/memindai jawabannya sendiri, memeriksa teks OCR,
  lalu mengumpulkan (apps/frontend/src/components/features/scan-submission-panel.tsx).

## Stack (verifikasi sendiri, jangan berasumsi)
- Frontend: Next.js 16 di apps/frontend (BFF ke backend, sesi cookie HttpOnly).
  Baca node_modules/next/dist/docs sebelum menulis kode Next.js.
- Backend: FastAPI + SQLAlchemy + Alembic di apps/backend/app.
  apps/backend/src = backend TypeScript lama yang TIDAK dipakai.
- Database: PostgreSQL 16 + pgvector. Model AI: Ollama lokal, Groq, atau Gemini.
- Deploy saat ini: frontend di Vercel; backend direncanakan di Render atau laptop
  via Docker + Tailscale Funnel (lihat README dan render.yaml).
- Pekerjaan sebelumnya (branch feat/ocr-laporan-performa, sudah di-merge):
  pipeline OCR RapidOCR -> model vision (scan_pipeline.py, vision_ocr.py),
  report_cleaner.py untuk laporan panjang, budget token per provider, perbaikan
  event loop dan N+1. LANJUTKAN pekerjaan ini, jangan tulis ulang.

## Dokumen yang sudah ada (perbarui, jangan duplikasi)
PRODUCT.md, DESIGN.md, README.md, docs/02_PRD_Dexa_Assessment.md (PRD yang berlaku),
docs/03_Spesifikasi_UI_UX_Dexa_Assessment.md, docs/dokumen-final/Dexa_Assessment_BRD_SRS.docx,
data-uji/ (perbandingan nilai AI vs manusia).

## Prinsip yang tidak boleh dilanggar
- Privasi: tidak ada fallback OTOMATIS ke provider AI di luar server. Pindah
  provider hanya lewat konfigurasi eksplisit. Identitas mahasiswa disamarkan
  sebelum dikirim ke model.
- Kalau model AI gagal: draf gagal dan dosen menilai manual. Tidak ada skor
  pengganti (NFR-04).
- Jangan klaim PASS, deploy berhasil, atau OCR akurat tanpa bukti dari perintah
  yang benar-benar dijalankan. Gunakan status PASS / FAIL / PARTIAL / NOT TESTED / BLOCKED.
- Butuh kredensial, akses hosting, atau data yang tidak ada: jangan mengarang.
  Siapkan konfigurasinya, tandai BLOCKED, lanjutkan pekerjaan lain.
- Jangan hardcode secret. Jangan jalankan migrasi destruktif atau hapus data tanpa izin.

## Aturan git
- Satu branch per sesi (nama ditentukan di prompt sesi), commit kecil dengan pesan
  jelas berbahasa Indonesia, lalu buka PR ke master. Jangan push langsung ke master.
- Commit atas nama pemilik repo. JANGAN menambahkan trailer "Co-Authored-By",
  "Generated with", atau atribusi AI apa pun di commit maupun deskripsi PR.
- Jangan force push, jangan hapus branch remote, jangan tulis ulang history.
- Repo dikerjakan di Windows (CRLF). Jangan ubah line ending file yang tidak disentuh.

## Cara menjalankan pemeriksaan
- Database tes: docker compose up -d postgres (TEST_DATABASE_URL harus berakhiran _test).
- Backend: cd apps/backend && python -m pytest -q && python -m mypy app --config-file mypy.ini
- Frontend: npm ci; npm run build -w packages/contracts; npm run typecheck -w apps/frontend;
  npx vitest run; npm run build -w apps/frontend; npx biome check apps/frontend
- CI: .github/workflows/ci.yml. Hasil CI di PR adalah bukti utama.

## Akhir setiap sesi (wajib)
Perbarui docs/audit/EXECUTION_PROGRESS.md: sesi yang selesai, file yang diubah,
perintah yang dijalankan beserta hasilnya, temuan yang belum selesai, hal yang
BLOCKED, dan langkah pertama sesi berikutnya. Lalu BERHENTI. Jangan lanjut ke sesi lain.
