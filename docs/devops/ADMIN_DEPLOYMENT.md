# Panduan Deploy Admin Panel (`apps/admin`) — Fase 3

Portal khusus admin berada di workspace **`apps/admin`** (Next.js 16) dan terpisah dari frontend Dosen/Mahasiswa (`apps/frontend`). Semua data monitoring, error FE/BE, log book, arus user, manajemen akun, dan pengaturan AI tetap terpusat di backend FastAPI.

## 1. Perbarui backend EC2 untuk PR #18

Pengelola EC2 menjalankan langkah ini di server yang melayani `https://3-25-155-129.sslip.io`. Gunakan akun SSH yang sudah memiliki akses. Tidak perlu mengirim file PEM, isi `.env`, token, atau kata sandi. Untuk mendelegasikan pekerjaan, pengelola dapat memberikan akses sementara melalui kunci publik SSH milik operator lalu mencabutnya setelah selesai.

### A. Pastikan target

Masuk ke direktori utama repo produksi. Pastikan cadangan database tersedia dan tidak ada proses deploy lain. Pertahankan konfigurasi produksi, termasuk nama proyek Compose, berkas override, volume unggahan, dan database yang selama ini digunakan. Jalankan perintah berikut di Bash. Jika ada yang gagal, berhenti dan periksa penyebabnya.

```bash
git status --short
git rev-parse HEAD
git fetch origin master
git rev-parse origin/master
```

Catat commit lama. Jika ada perubahan lokal, amankan bersama pemilik sebelum beralih branch. Target rilis ini adalah `cb3a315f30ea8d0c9f403bc587509793a1272cc2`. Bila master sudah lebih baru, tinjau perubahannya sebelum deploy.

```bash
git checkout master &&
git pull --ff-only origin master &&
git rev-parse HEAD
```

Pastikan HEAD sesuai target. Pilih **satu** jalur di bawah ini. Migrasi `e2f3a4b5c6d7` menambahkan `users.isActive` dengan nilai awal aktif, `users.lastLoginAt` yang boleh kosong, serta tabel `error_events`, `activity_logs`, dan `http_metrics_hourly`. Revisi awal yang diharapkan adalah `d1e2f3a4b5c6`. Bila sudah di `e2f3a4b5c6d7`, perintah upgrade tidak mengulang pembuatan tabel. Jika berbeda, periksa rantai migrasi sebelum melanjutkan.

### B1. Docker Compose

Pastikan `docker compose ps backend` menunjukkan layanan produksi yang benar. Bila biasanya memakai opsi `-f`, `-p`, atau `--env-file`, gunakan opsi yang sama pada semua perintah. Periksa bahwa `SEED_DEMO=false` untuk produksi agar startup tidak menambahkan data demo. Akun lama tetap ada.

```bash
docker compose ps backend
docker compose exec -T backend alembic current
```

Setelah revisi awal dikonfirmasi, perbarui backend saja. Database yang sedang berjalan tetap digunakan. Entrypoint image menjalankan migrasi sebelum Uvicorn. Tunggu sampai layanan sehat sebelum menjalankan pemeriksaan berikutnya.

```bash
docker compose up -d --build --no-deps --wait backend &&
docker compose exec -T backend alembic upgrade head &&
docker compose exec -T backend alembic current
```

Jika startup gagal, periksa `docker compose logs --tail 80 backend` di server. Jangan membagikan log mentah atau menghapus volume. Setelah berhasil, siapkan perintah untuk bagian C di sesi Bash yang sama.

```bash
db_python=(docker compose exec -T backend python)
admin_python=(docker compose exec backend python)
```

### B2. Virtualenv dan systemd

Aktifkan virtualenv yang dipakai layanan dan muat environment produksi dengan cara yang biasa dipakai operator. Pastikan koneksi mengarah ke database layanan. Isi nama unit systemd sebenarnya saat diminta.

```bash
cd apps/backend
read -r -p 'Nama unit systemd backend: ' unit
systemctl is-active "$unit"
python -m pip install -r requirements.txt
python -m alembic current
```

Sesudah memeriksa revisi awal, jalankan perintah berikut.

```bash
python -m alembic upgrade head &&
python -m alembic current &&
sudo systemctl restart "$unit" &&
systemctl is-active "$unit"
db_python=(python)
admin_python=(python)
```

### C. Cek ADMIN dan buat hanya bila belum ada

Pastikan `alembic current` menunjukkan `e2f3a4b5c6d7`. Jalankan blok berikut dalam sesi Bash yang sama dengan B1 atau B2. Pemeriksaan menghitung semua akun ADMIN, termasuk yang dinonaktifkan. Jika sudah ada, pembuatan dilewati. Jika pemeriksaan gagal, jangan lanjutkan pembuatan secara manual sebelum penyebabnya diketahui.

```bash
if jumlah=$("${db_python[@]}" - <<'PY'
from sqlalchemy import text
from app.database import SessionLocal
with SessionLocal() as db:
    print(db.scalar(text("SELECT count(*) FROM users WHERE role = 'ADMIN'")))
PY
); then
  case "$jumlah" in
    0) "${admin_python[@]}" -m app.cli create-admin --email admin@kampus.ac.id --name "Admin Dexa" ;;
    ''|*[!0-9]*) echo "Hasil pemeriksaan tidak valid. Pembuatan dilewati." >&2 ;;
    *) echo "ADMIN sudah ada. Tidak ada perubahan akun." ;;
  esac
else
  echo "Pemeriksaan ADMIN gagal. Pembuatan dilewati." >&2
fi
```

Untuk akun pertama, pastikan `ADMIN_PASSWORD` tidak disetel agar CLI meminta kata sandi langsung di terminal. Gunakan minimal 12 karakter. Simpan di pengelola kata sandi dan bagikan akses hanya kepada pemilik yang berwenang. Jika email sudah terdaftar dengan peran berbeda, CLI akan berhenti tanpa mengubah akun tersebut.

### D. Verifikasi dari luar server

```bash
curl -sS --max-time 15 -w '\nHTTP %{http_code}\n' https://3-25-155-129.sslip.io/ready
curl -sS --max-time 15 -o /dev/null -w 'HTTP %{http_code}\n' https://3-25-155-129.sslip.io/admin/overview
```

Kirim kembali hanya commit aktif, revisi Alembic, status pembuatan ADMIN, hasil `/ready`, dan kode HTTP overview. Harapannya adalah HTTP 200 dengan `database: connected` dan `migrations: current` serta **401** untuk overview tanpa autentikasi. Status `current` mengacu pada versi aplikasi yang sedang berjalan. Jika overview masih 404, periksa image aktif dan tujuan reverse proxy. Jika mendapat 200 tanpa autentikasi, hentikan peluncuran dan periksa proteksi rute.

Tambahkan origin Vercel Admin yang tepat ke `CORS_ORIGINS` hanya jika browser perlu mengakses backend langsung. Tunggu URL final, pertahankan daftar origin lama, lalu buat ulang kontainer backend atau restart unit agar konfigurasi baru terbaca.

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
