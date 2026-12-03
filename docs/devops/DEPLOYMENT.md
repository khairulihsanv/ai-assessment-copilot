# Deployment Dexa Assessment

Frontend (Next.js + BFF) dan backend (FastAPI) di-deploy terpisah. Dokumen ini menjelaskan
langkah per platform, variabel lingkungan per layanan, dan verifikasi setelah deploy.

> Status: dokumen ini menyiapkan konfigurasi dan langkah. **Deploy ke Render belum pernah dijalankan
> (BLOCKED: butuh akun pemilik).** Produksi saat ini: frontend Vercel, backend laptop + Tailscale Funnel.

## 1. Lingkungan

| Lingkungan | Frontend | Backend | Data |
|---|---|---|---|
| Development | `npm run dev -w apps/frontend` atau `docker compose up` | `uvicorn` lokal atau kontainer `backend` | Postgres lokal/kontainer, `SEED_DEMO=true` boleh |
| Staging (frontend saja) | **Vercel Preview** untuk tiap PR | tidak ada backend staging (sengaja, tanpa biaya) | lihat catatan di bawah |
| Production | Vercel Production (`master`) | Render **atau** laptop + Tailscale Funnel | Postgres produksi, `SEED_DEMO=false` |

**Vercel Preview sebagai staging frontend.** Preview membaca variabel lingkungan "Preview" di Vercel. Ada dua pilihan:
- *Aman (disarankan)*: jangan isi `BACKEND_URL` untuk Preview. Halaman tampil, tetapi panggilan ke backend menampilkan pesan "backend tidak dapat dihubungi". Cukup untuk meninjau UI.
- *Fungsional*: isi `BACKEND_URL` Preview dengan backend produksi. **Preview lalu memakai data produksi.** Hanya untuk perubahan tampilan yang sudah ditinjau. Jangan isi `BACKEND_PUBLIC_URL` untuk Preview: domain preview tidak ada di `CORS_ORIGINS`, sehingga unggahan tetap lewat BFF (batas ±4,5 MB).

Semua secret disimpan di pengaturan platform (Vercel Environment Variables, Render Environment, GitHub Secrets), tidak pernah di repo. File `*.env.example` hanya berisi nama variabel.

## 2. Variabel lingkungan per layanan

### Backend (FastAPI)

| Variabel | Wajib | Keterangan |
|---|---|---|
| `DATABASE_URL` | ya | `postgresql://…` (Render mengisi dari database Blueprint) |
| `INTERNAL_API_SECRET` | ya | ≥32 karakter, **sama persis** dengan frontend. Backend menolak start bila kosong/pendek. |
| `NODE_ENV` | ya | `production` (menyembunyikan `/docs` dan detail error) |
| `CORS_ORIGINS` | ya | JSON list origin frontend, mis. `["https://dexa-assessment-project.vercel.app"]`. Dibutuhkan untuk unggahan langsung dari browser. |
| `SEED_DEMO` | ya | `false` di produksi (akun demo berkata sandi publik, SEC-03) |
| `LOG_FORMAT` / `LOG_LEVEL` | tidak | `json` / `INFO` di produksi. Isi jawaban dan body request tidak pernah di-log. |
| `DB_STATEMENT_TIMEOUT_MS` | tidak | bawaan 30000 |
| `LLM_PROVIDER` + `GROQ_API_KEY` / `OLLAMA_BASE_URL` / `GEMINI_API_KEY` | ya untuk draf AI | tanpa model, draf gagal dan dosen menilai manual |
| `LLM_MAX_READ_PASSES`, `LLM_TOKENS_PER_MINUTE`, `OCR_*` | tidak | lihat `apps/backend/.env.example` |
| `STORAGE_BACKEND` | ya | `local` (disk, bawaan) atau `s3` |
| `STORAGE_DIR` | bila `local` | harus di volume/disk persisten |
| `S3_ENDPOINT_URL`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION`, `S3_PREFIX` | bila `s3` | Cloudflare R2: endpoint `https://<account-id>.r2.cloudflarestorage.com`, region `auto` |
| `MAX_FILE_SIZE_MB`, `SCAN_MAX_PAGES`, `SCAN_MAX_IMAGE_MB` | tidak | batas unggah (25 / 40 / 10) |

### Frontend (Vercel)

| Variabel | Wajib | Keterangan |
|---|---|---|
| `BACKEND_URL` | ya | URL backend yang dipanggil BFF dari server Vercel |
| `BACKEND_PUBLIC_URL` | produksi | URL publik backend untuk **unggahan langsung dari browser** (lihat §5). Kosongkan di lokal/Docker. |
| `INTERNAL_API_SECRET` | ya | sama dengan backend |
| `COOKIE_SECURE` | ya | `true` di produksi |

### GitHub (CD opsional)
Secret `RENDER_DEPLOY_HOOK_URL`, variable `BACKEND_HEALTH_URL` (lihat `docs/devops/CICD.md` §4).

## 3. Frontend di Vercel

1. Vercel → Add New → Project → impor repo. **Root Directory**: `apps/frontend`. Perintah install/build dan region (`sin1`) sudah ada di `apps/frontend/vercel.json`.
2. Isi variabel di §2 untuk **Production**. Untuk **Preview**, lihat §1.
3. Deploy terjadi otomatis: setiap PR mendapat Preview, setiap merge ke `master` men-deploy Production.

Status: PASS untuk Production saat ini. Deploy `6d40020` sukses pada 27 Nov 2026 (status deployment GitHub `success`). `BACKEND_PUBLIC_URL` sudah diisi pemilik repo pada 26 Nov 2026.

## 4. Backend

### 4a. Render (Blueprint) — BLOCKED (butuh akun pemilik)

1. Render → New → **Blueprint** → pilih repo. `render.yaml` membuat:
   - web service `dexa-backend` (Docker, `apps/backend`, region Singapura, **plan free**, `healthCheckPath: /health`, `autoDeploy: false`);
   - database `dexa-db` (Postgres 16, **plan free**).
2. Isi variabel bertanda `sync: false`: `INTERNAL_API_SECRET`, `CORS_ORIGINS`, `GROQ_API_KEY`, dan `S3_*`.
3. **Penyimpanan berkas di Render gratis.** Web service gratis **tidak punya disk persisten**: isi `STORAGE_DIR` hilang setiap restart, redeploy, atau saat instance tidur. Tanpa bucket, jawaban mahasiswa, scan, dan dokumen acuan akan hilang. Karena itu `render.yaml` memakai `STORAGE_BACKEND=s3`:
   - Cloudflare R2 (tier gratis 10 GB): buat bucket, lalu buat API token "Object Read & Write" khusus bucket itu. Isi `S3_ENDPOINT_URL`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION=auto`.
   - Alternatif berbayar: `plan: starter` + disk (komentar di `render.yaml`) dan `STORAGE_BACKEND=local`.
4. Risiko lain di plan gratis: instance tidur setelah ±15 menit tanpa trafik (permintaan pertama ±1 menit), dan **database gratis kedaluwarsa setelah 30 hari** kecuali di-upgrade. Buat backup rutin (`docs/devops/ROLLBACK.md` §4).
5. Migrasi berjalan otomatis saat start (`docker-entrypoint.sh`: tunggu DB → `alembic upgrade head` → uvicorn 1 worker).
6. CD: isi `RENDER_DEPLOY_HOOK_URL` di GitHub agar deploy berjalan setelah CI hijau. Atau ubah `autoDeploy` menjadi `true`.

### 4b. Laptop + Docker + Tailscale Funnel (produksi saat ini)

Langkah lengkap ada di `README.md` bagian "Backend gratis dari komputer sendiri". Ringkasnya:
```bash
cp .env.example .env    # isi INTERNAL_API_SECRET, LLM_PROVIDER, GROQ_API_KEY, TS_AUTHKEY, CORS_ORIGINS, SEED_DEMO=false
docker compose --profile tunnel up -d --build backend tunnel
docker compose exec tunnel tailscale funnel status   # URL publik
```
Catatan:
- Backend hanya hidup selama laptop dan Docker Desktop menyala (OPS-01).
- Volume `backend_storage` menyimpan berkas (`STORAGE_BACKEND=local`).
- Port Postgres dipublikasikan ke semua antarmuka (SEC-11): bind ke `127.0.0.1` bila jaringan tidak tepercaya.

### 4c. Graceful shutdown
Saat backend dihentikan (`docker compose stop`, redeploy Render), uvicorn memberi waktu 20 detik (`--timeout-graceful-shutdown 20`). Draf AI yang sedang berjalan ditandai **gagal** dengan pesan "Server backend dihentikan saat draf AI sedang disusun…". Statusnya tercatat di tabel `jobs`. Draf yang terputus oleh crash ditandai gagal saat backend start lagi. Dosen melihat pesan itu saat membuka halaman review, lalu menjalankan ulang draf.

## 5. Unggahan langsung ke backend

Fungsi Vercel menolak body di atas ±4,5 MB. Bila `BACKEND_PUBLIC_URL` terisi:
1. Browser meminta tiket ke BFF: `POST /api/upload-ticket { classId, assignmentId, purpose }`. Nilai `purpose`: `submission` (mahasiswa, PDF/DOCX/teks/scan akhir), `scan-page` (mahasiswa, OCR per halaman), atau `reference-document` (dosen, dokumen acuan).
2. BFF menandatangani JWT dengan `INTERNAL_API_SECRET`, berlaku **5 menit**, dan terikat ke user, tujuan, `assignmentId`, serta path backend yang persis.
3. Browser mengirim berkas langsung ke `BACKEND_PUBLIC_URL` dengan `Authorization: Bearer <tiket>`. Backend memeriksa tanda tangan, umur (maks 5 menit + 60 detik toleransi jam), tujuan, path, `assignmentId`, lalu hak akses biasa (keanggotaan kelas, peran). `Content-Length` di atas batas ditolak **413** sebelum body dibaca.
4. Tanpa `BACKEND_PUBLIC_URL` (lokal), unggahan tetap lewat route BFF seperti sebelumnya.

Kode: `apps/frontend/src/app/api/upload-ticket/route.ts`, `src/server/auth/internal.ts` (`signUploadTicket`), `src/shared/utils/upload-ticket.ts`, `apps/backend/app/security/dependencies.py` (`upload_user`, `max_body_bytes`).
Catatan: UI untuk dokumen acuan dosen belum ada (UX-02). Backend dan tiketnya sudah siap.

## 6. Verifikasi setelah deploy

| Langkah | Perintah / tindakan | Harapan |
|---|---|---|
| Liveness | `curl -fsS https://<backend>/health` | `{"status":"ok",…}` |
| Readiness | `curl -sS https://<backend>/ready` | HTTP 200, `status` `ready` (atau `degraded` bila hanya model AI tidak tersedia). HTTP 503 = database tidak terhubung atau migrasi tertinggal. |
| CORS | `curl -si -X OPTIONS https://<backend>/classes/x/assignments/y/submissions -H "Origin: https://<frontend>" -H "Access-Control-Request-Method: POST" -H "Access-Control-Request-Headers: authorization"` | `Access-Control-Allow-Origin: https://<frontend>` |
| Frontend | buka `https://<frontend>/login` | halaman login tampil |
| Login | masuk dengan akun dosen | dashboard tampil |
| Unggah besar | sebagai mahasiswa, kumpulkan PDF 10–20 MB | berhasil. Di DevTools, request menuju `BACKEND_PUBLIC_URL`, bukan `/api/...` |
| Draf AI | jalankan draf pada satu jawaban | progres tampil, draf tersimpan |
| Log | `docker compose logs backend` / Render Logs | baris JSON `dexa.request` berisi method, path, status, `duration_ms`. Tanpa isi jawaban. |

Status: langkah ini **NOT TESTED** pada deploy baru di Sesi 2 (tidak ada deploy yang dilakukan sesi ini).
