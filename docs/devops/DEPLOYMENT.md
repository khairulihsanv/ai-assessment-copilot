# Deployment

Status: **PASS** = diverifikasi, **BLOCKED** = butuh akses akun pemilik, **NOT TESTED** = belum dijalankan.
Dokumen ini **tidak** menyatakan aplikasi sudah ter-deploy. Tidak ada deploy yang dijalankan dari sesi kerja ini.

## Arsitektur deploy

```
Browser ──► Vercel (Next.js, BFF)  ──► Backend FastAPI ──► PostgreSQL + pgvector
   │                                      ▲   │
   └── unggah berkas besar langsung ──────┘   └─► penyimpanan berkas (disk atau S3/R2)
       (token 5 menit dari BFF)
```

Frontend dan backend dideploy terpisah. Berkas jawaban besar tidak lewat Vercel (batas body ±4,5 MB):
BFF menerbitkan tiket unggah, lalu browser mengirim berkas langsung ke `BACKEND_PUBLIC_URL`.

## Lingkungan

| Lingkungan | Tempat | Catatan |
|---|---|---|
| dev | laptop / `docker compose up` | database, backend, frontend lokal; `.env` dari `.env.example` |
| prod | Vercel (frontend) + Render atau laptop+Tailscale (backend) | rahasia hanya di env platform |
| staging frontend | Vercel Preview (otomatis per branch/PR) | **memakai backend produksi yang sama** |

Tidak ada staging backend berbayar. Akibatnya preview Vercel menulis ke data produksi. Jangan uji fitur
destruktif di preview; uji di dev lokal. Semua rahasia hanya di env platform atau GitHub Secrets, tidak di repo.

## Variabel lingkungan per layanan

### Backend (Render atau Docker)

| Variabel | Wajib | Keterangan |
|---|---|---|
| `DATABASE_URL` | ya | Render mengisi dari `dexa-db` |
| `INTERNAL_API_SECRET` | ya | ≥ 32 karakter, **sama persis** dengan Vercel. Backend menolak start tanpanya |
| `CORS_ORIGINS` | ya | JSON list, hanya domain frontend, mis. `["https://dexa-assessment.vercel.app"]` |
| `BACKEND_ENV` / `NODE_ENV` | disarankan | `production` menyembunyikan detail error dan `/docs` |
| `LLM_PROVIDER` | ya | `groq`, `gemini` atau `ollama` |
| `GROQ_API_KEY` / `GEMINI_API_KEY` / `OLLAMA_BASE_URL` | sesuai provider | |
| `STORAGE_BACKEND` | tidak | `local` (default) atau `s3` |
| `STORAGE_DIR` | local | mis. `/var/data/storage` (mount disk) |
| `S3_BUCKET`, `S3_ENDPOINT_URL`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_KEY_PREFIX` | bila `s3` | R2: endpoint `https://<account-id>.r2.cloudflarestorage.com`, region `auto`. Backend gagal start bila ada yang kosong |
| `MAX_FILE_SIZE_MB` | tidak | batas satu dokumen, default 25 |
| `LOG_FORMAT`, `LOG_LEVEL` | tidak | `json`/`text`, `INFO` |
| `SEED_DEMO` | tidak | `false` di produksi |

### Frontend (Vercel → Project Settings → Environment Variables)

| Variabel | Wajib | Keterangan |
|---|---|---|
| `BACKEND_URL` | ya | URL https backend |
| `BACKEND_PUBLIC_URL` | disarankan | URL yang dapat dijangkau browser, untuk unggah langsung. Kosong = unggah lewat BFF (batas ±4,5 MB di Vercel) |
| `INTERNAL_API_SECRET` | ya | sama dengan backend |
| `COOKIE_SECURE` | ya | `true` di produksi |

### GitHub Secrets (opsional, untuk CD)

`RENDER_DEPLOY_HOOK_URL`, `BACKEND_PUBLIC_URL`. Tanpa keduanya CD dilewati dengan pesan jelas.

## Opsi A: Vercel + Render

1. **Database:** Render Blueprint (`render.yaml`) membuat `dexa-db` (Postgres 16). Ekstensi pgvector dibuat oleh migrasi. BLOCKED/NOT TESTED.
2. **Backend:** Render → New → Blueprint → pilih repo. Isi variabel `sync: false`. `autoDeploy: false`, jadi deploy lewat
   workflow `deploy-backend.yml` atau Manual Deploy. Entrypoint menjalankan `alembic upgrade head` lalu uvicorn
   dengan `--timeout-graceful-shutdown 30`. BLOCKED/NOT TESTED.
3. **Frontend:** Vercel → Import repo, (pengaturan build mengikuti `vercel.json` di root repo; periksa Root Directory di dashboard), isi env di atas. BLOCKED/NOT TESTED.
4. **CORS:** isi `CORS_ORIGINS` backend dengan domain produksi Vercel. Domain preview tidak diizinkan langsung; unggah langsung dari preview akan ditolak browser, dan
   BFF tetap bekerja untuk berkas kecil. Tambahkan domain preview tertentu hanya bila perlu.

### Risiko: disk gratis Render hilang saat restart

Disk lokal pada instance gratis/ephemeral Render **hilang** saat restart, redeploy atau sleep. Berkas jawaban dan scan
yang tersimpan di `STORAGE_DIR` ikut hilang, sedangkan baris database tetap ada (berkas "yatim"). Pilihan:
- Plan berbayar dengan persistent disk (yang dipakai `render.yaml`, 1 GB di `/var/data`), atau
- **`STORAGE_BACKEND=s3` dengan Cloudflare R2** (tanpa disk). Adaptor S3 ada di kode dan diuji dengan klien palsu (PASS);
  R2 sungguhan **NOT TESTED**.

Catatan lain: job penilaian AI berjalan di memori satu proses. Saat shutdown terkendali (deploy/restart) job
yang berjalan ditandai gagal dengan pesan jelas dan dilaporkan sekali ke dosen. Bila proses mati mendadak (OOM, `kill -9`) tidak ada catatan; dosen cukup menjalankan ulang.

## Opsi B: laptop + Tailscale

Untuk demo atau pemakaian internal tanpa biaya. Detail perintah ada di `README`/`docker-compose.yml`.
1. Salin `.env.example` ke `.env`, isi `INTERNAL_API_SECRET` dan `TS_AUTHKEY`.
2. `docker compose --profile tunnel up -d` memberi URL HTTPS publik lewat Tailscale Funnel.
3. Isi `BACKEND_URL` dan `BACKEND_PUBLIC_URL` di Vercel dengan URL itu dan `CORS_ORIGINS` dengan domain Vercel.
Konsekuensi: backend mati bila laptop mati atau tidur. Status: NOT TESTED (tanpa Docker di sandbox).

## Membuat admin pertama (Sesi 3)

Halaman `/admin/ai` hanya untuk role ADMIN, dan akun ADMIN tidak bisa dibuat lewat form register. Setelah migrasi `f6a7b8c9d0e1` berjalan,
buat satu akun lewat shell backend (Render → Shell, atau `docker compose exec backend`):

```bash
python -m app.cli create-admin --email admin@kampus.ac.id --name "Nama Admin"
```

Kata sandi (min. 12 karakter) diminta lewat prompt; untuk skrip, isi variabel `ADMIN_PASSWORD` sementara. Status: PASS di lokal, BLOCKED/NOT TESTED di Render.

## Verifikasi setelah deploy

Jalankan berurutan; catat hasilnya:
1. `curl -fsS $BACKEND/health` → 200 `{"status":"ok"}`.
2. `curl -fsS $BACKEND/ready` → 200 dengan `database` dan `migrations` ok. 503 berarti database atau migrasi belum siap. Status `ai` hanya informasi dan tidak menjatuhkan `/ready`.
3. Buka frontend, login sebagai dosen, lalu mahasiswa.
4. Unggah PDF > 4,5 MB sebagai mahasiswa. Pastikan permintaan menuju `BACKEND_PUBLIC_URL` (tab Network) dan berhasil.
5. Dosen membuat draf AI; pastikan selesai atau gagal dengan pesan jelas.
6. Log backend berformat JSON dan tidak memuat isi jawaban mahasiswa.

Semua langkah di bagian ini: **BLOCKED** (butuh deploy nyata oleh pemilik) dan **NOT TESTED**.
Yang PASS: tes backend (152), `/health` dan `/ready` diuji dengan Postgres lokal, tes tiket unggah (kedaluwarsa,
user lain, assignment lain, purpose salah, berkas melebihi `MAX_FILE_SIZE_MB`).

## Pengaman produksi yang sudah ada (PASS di tes)

- Batas laju login (10 percobaan per menit per IP+email), CORS dari env dengan method/header terbatas.
- Log JSON terstruktur tanpa body dan tanpa jawaban mahasiswa; `x-request-id` per permintaan.
- Timeout: LLM `LLM_TIMEOUT_SECONDS`/`LLM_TOTAL_TIMEOUT_SECONDS`, keep-alive 65 s, graceful shutdown 30 s.
