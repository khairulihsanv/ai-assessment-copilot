# Panduan Deploy Admin Panel (`apps/admin`) — Fase 3

Portal khusus admin berada di workspace **`apps/admin`** (Next.js 16) dan terpisah dari frontend Dosen/Mahasiswa (`apps/frontend`). Semua data monitoring, error FE/BE, log book, arus user, manajemen akun, dan pengaturan AI tetap terpusat di backend FastAPI.

## 1. Perbarui Backend (`https://3-25-155-129.sslip.io`)

1. Pull / deploy commit branch `feat/admin-panel` (atau `master` setelah PR di-merge).
2. Jalankan migrasi database non-destruktif:
   ```bash
   cd apps/backend
   alembic upgrade head
   ```
   Migrasi baru yang masuk: `d1e2f3a4b5c6` (dukungan PPTX dari `master`) → `e2f3a4b5c6d7` (menambah `users.isActive`, `users.lastLoginAt`, serta tabel `error_events`, `activity_logs`, `http_metrics_hourly`).
3. Tambahkan domain Vercel admin (mis. `https://dexa-admin.vercel.app`) ke environment variable `CORS_ORIGINS` backend jika suatu saat ada request langsung dari browser admin.
4. Pastikan sudah ada minimal 1 akun `ADMIN` (dibuat lewat CLI, bukan form register publik):
   ```bash
   python -m app.cli create-admin --email admin@kampus.ac.id --name "Nama Admin"
   ```
5. Restart service backend lalu cek `/ready` mengembalikan `database: "connected"` dan `migrations: "current"`.

## 2. Deploy Website Admin (`apps/admin`) di Vercel

1. Buat **project Vercel baru** dari repositori GitHub yang sama (`khairulihsanv/ai-assessment-copilot`).
2. Atur **Root Directory** = `apps/admin`.
3. Isi **Environment Variables** (Production):
   - `BACKEND_URL` = `https://3-25-155-129.sslip.io`
   - `FRONTEND_URL` = `https://dexa-assessment-project.vercel.app`
   - `INTERNAL_API_SECRET` = *(nilai sama persis dengan backend dan FE utama, min. 32 karakter)*
   - `COOKIE_SECURE` = `true`
4. Biarkan Framework Preset = **Next.js** dan Build Command bawaan (`next build --webpack` dari `apps/admin/package.json`).
5. Jalankan Deploy.

> **Penting:** Portal admin memakai cookie sesi terpisah (`dexa_admin_session`) dan menolak login akun `DOSEN` atau `MAHASISWA` dengan HTTP `403`.

## 3. Perbarui Frontend Utama (`apps/frontend`)

Pastikan merge/deploy terbaru juga diterapkan di project Vercel `dexa-assessment-project.vercel.app` agar korelasi `x-request-id` dan endpoint BFF `/api/telemetry/client-error` aktif.

## 4. Checklist Smoke Test End-to-End

- [ ] Buka URL Admin Vercel → redirect otomatis ke `/login`.
- [ ] Coba login memakai akun `DOSEN` atau `MAHASISWA` → ditolak (`403`, tidak mendapat cookie).
- [ ] Login memakai akun `ADMIN` → masuk ke **Command Center** (`/`).
- [ ] Kartu **Frontend (Vercel)**, **Backend (FastAPI)**, **Database & Migrasi** semuanya hijau (Online / Siap).
- [ ] Buka `/users` → buat akun uji, edit, reset password, force logout, nonaktifkan, lalu hapus.
- [ ] Buka `/activity` → pastikan seluruh aksi login dan manajemen user tercatat lengkap.
- [ ] Buka `/errors` → pastikan error dari FE (`FRONTEND_CLIENT`) dan BE (`BACKEND`) tampil dan berkorelasi lewat `requestId`.
- [ ] Buka `/traffic` → funnel alur akademik, aktivitas harian, dan grafik trafik HTTP tampil.
- [ ] Buka `/ai` → tab Pengaturan AI, Antrean Job, dan Pemeliharaan Log berjalan normal.
