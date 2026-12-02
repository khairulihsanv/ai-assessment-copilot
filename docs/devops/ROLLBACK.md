# Rollback Dexa Assessment

Urutan aman: **backup data dulu → kembalikan aplikasi → baru (bila perlu) turunkan skema database.**
Rollback aplikasi tidak pernah membutuhkan downgrade database, selama migrasi baru hanya menambah
kolom atau tabel.

> Status: prosedur ini belum pernah dijalankan di produksi (**NOT TESTED**). Langkah Render **BLOCKED**
> karena butuh akses akun pemilik.

## 1. Frontend (Vercel)

1. Vercel → Project `dexa-assessment` → **Deployments**.
2. Cari deployment Production terakhir yang sehat (lihat commit dan waktunya).
3. Menu `⋯` → **Promote to Production** (di Vercel versi lama: **Instant Rollback**). Perubahannya langsung, tanpa build ulang.
4. Verifikasi: buka `/login`, masuk, buka satu halaman tugas.
5. Perbaiki di branch baru, lalu merge. Deploy berikutnya menggantikan hasil rollback.

Catatan: rollback frontend tidak mengubah variabel lingkungan. Bila masalahnya ada di env var (mis. `BACKEND_PUBLIC_URL` salah), perbaiki variabelnya lalu **Redeploy** deployment yang sama.

## 2. Backend

### Render
1. Render → service `dexa-backend` → **Events** / **Deploys**.
2. Pilih deploy sukses sebelumnya → **Rollback to this deploy** (atau *Manual Deploy* → *Deploy a specific commit*).
3. Bila CD aktif (`deploy-backend.yml`), jangan merge apa pun ke `master` sampai perbaikannya siap. Bisa juga matikan sementara workflow-nya (Actions → Deploy backend → Disable workflow).

### Laptop + Docker (produksi saat ini)
```bash
git fetch origin
git switch --detach <commit-sehat>          # mis. hash merge PR sebelumnya
docker compose --profile tunnel up -d --build backend tunnel
curl -fsS https://<url-funnel>/health && curl -sS https://<url-funnel>/ready
git switch master                            # setelah perbaikan di-merge
```
Draf AI yang sedang berjalan saat restart ditandai gagal dengan pesan jelas (lihat DEPLOYMENT.md §4c). Tidak ada data nilai yang hilang.

## 3. Database (Alembic)

Downgrade hanya dilakukan bila versi aplikasi lama **tidak bisa** berjalan dengan skema baru. Itu jarang terjadi, karena migrasi di repo ini hanya menambah. Selalu **backup dulu** (§4).

| Revisi | Isi | Downgrade |
|---|---|---|
| `e5f6a7b8c9d0` rubric_criterion_position | tambah kolom `rubric_criteria.position` | ada (`drop_column`). Data urutan kriteria **hilang**. |
| `d4e5f6a7b8c9` grade_revision_ai_review | indeks + FK `grade_revisions.evaluationRunId`, kolom terkait | ada. Kolom yang di-drop **menghapus data**. |
| `c3d4e5f6a7b8` add_submission_scan_and_pages | tabel `submission_pages`, kolom `ocrStatus`, `pageCount` | ada. **Menghapus semua data halaman scan.** |
| `b2c3d4e5f6a7`, `a1b2c3d4e5f6`, `8ccc2844ad01` (baseline) | validasi/constraint/skema awal | `pass`: **tidak bisa** di-downgrade |

Langkah (di lingkungan backend, mis. `docker compose exec backend sh`):
```bash
alembic current                # catat revisi sekarang
alembic downgrade -1           # SATU langkah, hanya untuk revisi yang tabelnya bilang "ada"
alembic current
```
Lalu deploy versi aplikasi yang cocok dengan revisi itu. Jangan menjalankan `alembic downgrade base`. Migrasi destruktif hanya boleh dengan izin pemilik data.

## 4. Backup dan restore Postgres

Backup (laptop/Docker):
```bash
docker compose exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc > backup-$(date +%Y%m%d-%H%M).dump
```
Render: Dashboard → database → **Backups** (plan berbayar), atau `pg_dump` dengan *External Database URL*:
```bash
pg_dump "<external-database-url>" -Fc > backup.dump
```
Restore ke database **kosong/baru** (jangan menimpa produksi tanpa izin):
```bash
pg_restore --no-owner --clean --if-exists -d "<database-url-tujuan>" backup.dump
```
Berkas unggahan disimpan terpisah dari database:
- `STORAGE_BACKEND=local`: backup volume `backend_storage`, mis. `docker run --rm -v dexa-assessment_backend_storage:/data -v "$PWD":/out alpine tar czf /out/storage.tgz -C /data .`
- `STORAGE_BACKEND=s3`: aktifkan *object versioning* atau salin bucket (`rclone sync`).

Status backup produksi saat ini: tidak ada jadwal backup di repo (OPS-02, **NOT VERIFIED**).

## 5. Setelah rollback
- Catat di `docs/audit/EXECUTION_PROGRESS.md`: apa yang di-rollback, ke commit mana, dan alasannya.
- Buat PR perbaikan dengan tes yang mereproduksi masalahnya. CI harus hijau sebelum merge.
