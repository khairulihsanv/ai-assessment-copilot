# CI/CD

Status per langkah: **PASS** = sudah diverifikasi (lokal atau di CI), **BLOCKED** = butuh akses akun pemilik,
**NOT TESTED** = ditulis tetapi belum pernah dijalankan.

## Ringkasan

| Berkas | Fungsi |
|---|---|
| `.github/workflows/ci.yml` | CI: lint, tes, build, Docker build, pemindaian keamanan |
| `.github/workflows/deploy-backend.yml` | CD opsional: deploy backend ke Render setelah CI hijau di master |
| `.gitleaks.toml` | Aturan dan satu pengecualian untuk pemindaian secret |

Frontend tidak punya workflow deploy: Vercel membangun dan men-deploy dari Git sendiri.

## CI (`ci.yml`)

Berjalan di setiap pull request (ke branch mana pun), setiap push ke `main`/`master`, dan manual (`workflow_dispatch`).

| Job | Isi | Gagal bila |
|---|---|---|
| `changes` | Menentukan apakah ada perubahan selain `docs/**` dan `*.md` | tidak pernah gagal |
| `frontend` | `biome check` (lint + format), typecheck, `vitest`, `next build` | salah satu langkah gagal |
| `backend` | `ruff check`, `pytest` dengan service Postgres + pgvector, `mypy` | tes atau tipe gagal |
| `docker` | Build image backend dan frontend (tanpa push) | Dockerfile rusak |
| `security` | gitleaks (seluruh history), `npm audit --omit=dev --audit-level=high`, `pip-audit` | secret bocor, atau kerentanan HIGH/CRITICAL |
| `ci-ok` ("CI lulus") | Agregat semua job di atas | ada job gagal atau dibatalkan |

Perilaku penting:

- **Docs saja:** bila perubahan hanya menyentuh `docs/` atau `*.md`, job `frontend`, `backend`, `docker`
  dilewati, begitu juga audit dependensi dilewati. gitleaks tetap jalan karena dokumen pun bisa berisi secret.
  Job yang dilewati dihitung lolos oleh `ci-ok`.
- **Concurrency:** run baru pada PR yang sama membatalkan run lama; push ke master tidak dibatalkan.
- **Cache:** npm (`setup-node`), pip (`setup-python`), layer Docker (`type=gha`).
- **Required check:** jadikan hanya **`CI lulus`** sebagai required status check di
  Settings → Branches → branch protection. Satu nama itu tetap benar walau job dilewati.
- **gitleaks** dipasang dari rilis resmi (v8.30.0) dengan checksum SHA-256 yang dipin, tanpa action pihak ketiga.
- **Nilai rahasia di CI** (`INTERNAL_API_SECRET`) hanya string khusus tes, bukan rahasia nyata.

### Pengecualian gitleaks (SEC-01)

`.gitleaks.toml` mengecualikan dua path (`scratch/test-speed.js`, `lib/db/prisma.ts`) karena kata sandi
database Neon lama ada di history git repo publik ini (temuan SEC-01). Pemilik mereset kata sandi itu
pada 14 Desember 2026, sehingga nilai di history sudah tidak berlaku. Kedua berkas sudah tidak ada di tree.
Pengecualian **tetap dipertahankan**: CI memindai seluruh history, dan history tidak boleh ditulis ulang,
jadi tanpa blok ini job gitleaks akan selalu gagal. Blok ini hanya mencakup dua path itu; kredensial
baru di path lain tetap membuat CI merah.

### Status verifikasi CI

| Item | Status |
|---|---|
| Sintaks YAML kedua workflow valid, job dan trigger terbaca | PASS (parser YAML lokal) |
| Langkah frontend setara secara lokal: `npx biome check`, typecheck, `vitest`, `next build` | PASS |
| Langkah backend setara secara lokal: `pytest` (152 lulus) dan `mypy` pada Postgres 16 + pgvector | PASS |
| `npm audit --omit=dev --audit-level=high` | PASS (0 kerentanan) |
| `pip-audit -r requirements.txt` (termasuk boto3) | PASS (tidak ada kerentanan diketahui) |
| Job `docker` (build image backend dan frontend) | PASS (run PR #10) |
| gitleaks seluruh history | PASS di run PR #10, setelah dua false positive di berkas tes diizinkan (lihat `.gitleaks.toml`) |
| Run GitHub Actions hijau di PR (semua job + `CI lulus`) | PASS (PR #10, commit setelah perbaikan gitleaks) |
| Run pertama sempat merah di job keamanan | gitleaks menandai 2 string rekaan di tes; diperbaiki dengan allowlist sempit |

## CD backend (`deploy-backend.yml`)

Pemicu: CI selesai **sukses untuk push** ke `main`/`master`, atau manual. Langkah:
1. Periksa secret. Bila `RENDER_DEPLOY_HOOK_URL` kosong, cetak pesan dan **lewati** (job tetap hijau).
2. Panggil deploy hook Render (`POST`).
3. Smoke test: tunggu 90 detik, lalu cek `GET /health` dan `GET /ready` hingga keduanya 200 (maks. sekitar 5 menit).
   Dilewati dengan pesan bila `BACKEND_PUBLIC_URL` kosong. Gagal (merah) bila tidak sehat sehingga terlihat.

Secret GitHub (Settings → Secrets and variables → Actions):

| Secret | Isi |
|---|---|
| `RENDER_DEPLOY_HOOK_URL` | Render → service `dexa-backend` → Settings → Deploy Hook |
| `BACKEND_PUBLIC_URL` | mis. `https://dexa-backend.onrender.com` |

`render.yaml` memakai `autoDeploy: false`, jadi backend hanya ter-deploy lewat workflow ini atau tombol
Manual Deploy. Status: **BLOCKED** (butuh akun Render dan secret dari pemilik) dan **NOT TESTED**.
Frontend: Vercel mem-build tiap push; preview URL = staging frontend (lihat `DEPLOYMENT.md`).
