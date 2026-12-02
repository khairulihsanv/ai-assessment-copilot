# Progres Eksekusi Audit

## Sesi 1 — Audit awal, arsitektur, dan alur pengguna

- Tanggal: 2 Desember 2026
- Branch: `audit/sesi-1` (dari `master` @ `6d40020`)
- Status: **SELESAI** (dokumen ditulis; kode aplikasi tidak diubah)

### File yang diubah
- `docs/audit/INITIAL_AUDIT.md` (baru)
- `docs/architecture/SYSTEM_ARCHITECTURE.md` (baru)
- `docs/audit/USER_FLOW_AUDIT.md` (baru)
- `docs/audit/EXECUTION_PROGRESS.md` (baru)

### Perintah yang dijalankan dan hasilnya

| Perintah | Hasil |
|---|---|
| `python -m pytest -q -p no:cacheprovider` (kontainer `dexa-pytest`, Postgres uji sementara) | PASS — 121 passed |
| `python -m mypy app --config-file mypy.ini` | PASS — 0 issue, 42 file |
| `python -m ruff check app --ignore B008,BLE001,S110 --statistics` | FAIL — 60 temuan (42 EXE002) |
| `pip-audit -r requirements.txt` | PASS — tidak ada kerentanan |
| `npm run build -w packages/contracts` | PASS |
| `npm run typecheck -w apps/frontend` | PASS |
| `npx vitest run` | PASS — 61 tes (sebagian menguji kode mati, DEBT-01) |
| `npx biome check apps/frontend` | FAIL — 87 error, 34 warning (88 format/CRLF) |
| `npm audit --omit=dev` | FAIL — 19 kerentanan (2 critical, 10 high) |
| `npm run build -w apps/frontend` (bersih) | PASS |
| Ukuran bundle dari `.next/static` | 1.471 KB JS mentah, chunk terbesar 66 KB gzip |
| Pemindaian secret seluruh riwayat git (`git rev-list --all \| xargs git grep -E …`) | Ditemukan kredensial Neon (SEC-01) dan 3 fallback secret lama (SEC-02) |
| `TestClient(app).put("/classes/x/rubrics/y")` di kontainer backend | 405 (bukti BUG-01) |
| `bcrypt.hashpw(b"a"*80, …)` di kontainer backend | ValueError (bukti BUG-05) |
| Skrip pencocokan route BFF ↔ router backend, link ↔ halaman | 1 ketidakcocokan (BUG-01), 0 navigasi buntu |

Catatan lingkungan: Python native diblokir Application Control Windows, jadi semua pemeriksaan Python berjalan di Docker. Docker Desktop dinyalakan untuk sesi ini; kontainer produksi (`dexa-assessment-*`) dan kontainer checkout lain (`dexa_backend`, `dexa_postgres`) ikut menyala otomatis. Database produksi tidak disentuh (tes memakai kontainer `pgvector/pgvector:pg16` sementara di jaringan `dexa-test`).

### Temuan yang belum selesai
Semua temuan di `INITIAL_AUDIT.md` masih terbuka: 1 CRITICAL, 6 HIGH, 22 MEDIUM, 22 LOW, 1 INFO. Yang paling mendesak:
1. **SEC-01 (CRITICAL)** kredensial Neon di repo publik — butuh tindakan pemilik repo hari ini.
2. **SEC-02** fallback secret lama — pastikan semua deployment memakai secret sendiri.
3. **BUG-01** edit rubrik 405, **BUG-02** tarik rilis tanpa UI, **UX-01** kelas/tugas tidak bisa diubah dari UI.
4. **SEC-10** `npm audit` critical (`next` 16.3.5).

### BLOCKED / NOT TESTED
- **BLOCKED**: reset password Neon dan pembersihan riwayat git (butuh akses akun Neon dan keputusan force push oleh pemilik).
- **NOT TESTED**: alur UI di browser (agen tidak login ke produksi), Playwright E2E (bergantung seed Prisma lama), akurasi draf AI vs penilaian manusia (`data-uji/` lokal), akurasi OCR tulisan tangan, keberadaan backup database produksi.
- `CLAUDE.md` berisi "Konteks Proyek" hanya ada di working copy lokal (belum di-commit), dan `AGENTS.md` tidak memuat bagian "Konteks Bersama" yang dirujuk prompt sesi. Sesi ini tidak meng-commit `CLAUDE.md` karena aturan sesi hanya mengizinkan `docs/`. Pemilik repo sebaiknya meng-commit-nya atau memindahkannya ke `AGENTS.md`.

### Langkah pertama sesi berikutnya (Sesi 2 — keamanan)
1. Konfirmasi ke pemilik repo bahwa password Neon sudah di-reset (SEC-01). Bila belum, tandai BLOCKED dan lanjutkan item lain.
2. Hapus `scratch/` dari repo dan tambahkan pemindaian secret (mis. gitleaks) di CI.
3. Kerjakan SEC-03 … SEC-09, SEC-12, SEC-13 sesuai urutan di `INITIAL_AUDIT.md` §6.
