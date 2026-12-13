# Rollback

Semua prosedur di sini **NOT TESTED**: belum pernah dijalankan terhadap deploy nyata dan butuh akses
akun Vercel/Render pemilik (**BLOCKED** untuk sesi kerja ini). Lakukan latihan sekali di lingkungan aman sebelum mengandalkannya.

## Urutan keputusan

1. Tentukan yang rusak: frontend, backend, atau migrasi database.
2. Bila ada migrasi baru di rilis itu, **jangan** rollback kode saja tanpa memeriksa kompatibilitas skema (lihat bawah).
3. Setelah rollback, jalankan "Verifikasi setelah deploy" di `DEPLOYMENT.md`.

## Frontend (Vercel)

1. Vercel → Project → Deployments.
2. Pilih deployment produksi terakhir yang baik → menu **⋯ → Promote to Production** (atau **Instant Rollback**).
3. Tidak perlu rebuild; domain langsung menunjuk ke deployment lama.
4. Perbaiki di branch, tunggu CI hijau, merge lagi.

Env var tidak ikut di-rollback: bila penyebabnya env, ubah env lalu redeploy.

## Backend (Render)

1. Temukan commit terakhir yang baik: `git log --oneline master`.
2. Cara cepat: Render → service `dexa-backend` → **Events/Deploys** → deploy lama yang baik → **Rollback**.
3. Alternatif lewat Git: `git revert <commit-buruk>` pada master (jangan force-push), tunggu CI hijau,
   workflow `deploy-backend.yml` akan men-deploy ulang; atau jalankan manual (`workflow_dispatch`).
4. Cek `/health` dan `/ready`.

Job penilaian AI yang berjalan saat deploy ditandai gagal (`SERVER_SHUTDOWN`); dosen menjalankannya ulang.

## Database (Alembic)

**Backup dulu, selalu.** Render → `dexa-db` → Backups (atau `pg_dump`) sebelum perintah apa pun di bawah.

```bash
alembic current        # revisi yang sedang aktif
alembic history -v     # revisi sebelumnya
alembic downgrade -1   # mundur satu revisi
```

- `downgrade` hanya aman untuk migrasi yang **reversible**: memeriksa fungsi `downgrade()` di berkas
  `apps/backend/alembic/versions/*.py` yang bersangkutan. Migrasi yang menghapus kolom/tabel atau mengubah data
  tidak mengembalikan data yang sudah hilang.
- Bila `downgrade()` kosong atau menghapus data, **pulihkan dari backup** alih-alih downgrade.
- Urutan bila rilis memuat migrasi: (1) backup, (2) `alembic downgrade -1`, (3) baru deploy kode lama.
  Kode lama dengan skema baru, atau sebaliknya, bisa gagal; `/ready` akan 503 bila skema tidak sesuai kepala migrasi.
- Disarankan menulis migrasi dengan pola expand/contract (tambah dulu, hapus rilis berikutnya) agar rollback kode aman.

## Berkas unggahan

Rollback kode tidak memulihkan berkas. Dengan `STORAGE_BACKEND=local` di disk sementara, berkas bisa hilang
(lihat risiko di `DEPLOYMENT.md`). Dengan R2, aktifkan versioning bucket bila perlu pemulihan.

## Rahasia bocor

Rollback tidak menghapus rahasia dari history Git. Ganti (rotate) kredensial yang bocor di penyedia layanannya
(contoh nyata: SEC-01, kata sandi Neon lama) dan perbarui env di Vercel/Render.
