# Audit Performa — Sesi 5

Tanggal: 2026-12-13 · Cabang `claude/beautiful-thompson-zphnym`.
Semua angka di sini diukur di sandbox Linux tanpa GPU, terhadap build produksi lokal (`next build` + `next start`) dan backend `uvicorn` dengan Postgres 16 lokal. Ini **bukan** angka Vercel/Render: jaringan, TLS, cold start dan tunnel tidak ikut. Gunakan untuk membandingkan sebelum/sesudah, bukan sebagai janji waktu muat di produksi.

## Ringkasan

| Area | Temuan | Tindakan | Status |
|---|---|---|---|
| Backend N+1 | Detail kelas 232 query, daftar tugas 148, detail tugas 181, detail tugas versi mahasiswa 90 (semuanya bertambah per baris) | `selectinload` per relasi, satu query hitung per kelompok | **PASS** — 13 / 9 / 13 / 13 query, konstan. Ada tes regresi |
| Payload | Detail tugas untuk dosen mengirim teks jawaban semua mahasiswa (153 KB untuk 31 jawaban) yang tidak ditampilkan | Teks jawaban hanya untuk mahasiswa pemiliknya; halaman review tetap memuatnya | **PASS** — 48 KB |
| Indeks | 17 foreign key tanpa indeks (Postgres tidak membuatnya otomatis) | Migrasi `c9d0e1f2a3b4`: 12 indeks pada kolom yang difilter/di-cascade | **PASS** (efek belum terukur pada ~200 baris, lihat bawah) |
| Pagination | grading-hub dan daftar submission selalu mengirim semua baris | `?limit=&offset=` + header `X-Total-Count`; tanpa `limit` tetap semua baris | **PARTIAL** — API siap, UI belum memakai halaman |
| Login/register | Form tidak ada di HTML statis (`useSearchParams` di bawah `Suspense fallback={null}`); kartu kosong lalu membesar setelah JS | Baca query string setelah mount (`useQueryParams`) sehingga form ikut di-prerender | **PASS** — Lighthouse mobile login 74 → 91, CLS 0,286 → 0 |
| Landing | Penghitung skor mockup merender ulang seluruh halaman (±400 elemen) tiap frame selama 900 ms; progres alur kerja merender ulang tiap frame scroll | Penghitung dipisah ke `<ScoreCounter>`; progres dibulatkan ke persen bulat | Diterapkan; **tidak ada perubahan terukur** di Lighthouse (lihat catatan) |
| Bundle | Tidak ada pustaka server-only di bundle klien | — | PASS |

Target Lighthouse: landing/login ≥ 90, dan halaman ber-login dinilai dari Performance + Accessibility.
Semua halaman sekarang ≥ 90 (median 3 run) di mobile dan desktop. Login mobile sebelumnya 74.

## Metode

### Data uji (sintetis, tanpa data mahasiswa asli)

`apps/backend/scripts/seed_perf.py`:
- Isi: 1 dosen, 3 kelas × 80 mahasiswa, 6 tugas terbit, **204 submission** (sebagian dengan 2 versi), ~70% punya draf AI, ~35% sudah dirilis.
- Waktu kumpul disebar (bukan satu timestamp), supaya urutan "terbaru" deterministik.
- Skrip menolak jalan bila nama database tidak memuat `perf` atau `test`.

### Backend

`apps/backend/scripts/bench_api.py`:
- Menjalankan FastAPI TestClient di dalam proses, tanpa jaringan.
- 1 pemanasan + 30 request per endpoint; mencatat p50/p95, jumlah query SQL (event `before_cursor_execute`) dan ukuran respons.
- `--dump` menyimpan semua body respons. Respons sebelum/sesudah dibandingkan: **identik byte demi byte** untuk semua endpoint, kecuali satu perbedaan yang disengaja: detail tugas versi dosen tanpa `content`.
- "Sebelum" diukur dengan kode lama (`git stash` pada router) di database yang sama sebelum migrasi indeks. "Sesudah" diukur setelah `alembic upgrade head` + `ANALYZE`.

```
cd apps/backend
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/ai_assessment_perf alembic upgrade head
DATABASE_URL=... python scripts/seed_perf.py
DATABASE_URL=... INTERNAL_API_SECRET=<32+ karakter> python scripts/bench_api.py --runs 30 --json hasil.json
```

### Lighthouse

- Lighthouse 12 (CLI, throttling simulasi bawaan) dan Chromium 1243 headless.
- Preset mobile bawaan dan `--preset=desktop`.
- Kategori: performance, accessibility, best-practices, seo.
- Halaman publik dibuka di Chrome baru tiap run.
- Halaman ber-login (dashboard, review submission ber-draf AI) dibuka di Chrome yang sudah login (cookie `dexa_session` + `dexa_remember_me=true`) dengan `--port --disable-storage-reset`. **Cache HTTP dikosongkan lewat CDP sebelum tiap run**, jadi angkanya cold cache. Tanpa pengosongan, transfer turun ke 30–50 KB dan skor naik palsu.
- Catatan: `SessionGuard` me-logout tab baru jika "Ingat saya" tidak dicentang. Sejak Sesi 5 logout juga mencabut token, jadi run tanpa `dexa_remember_me` mengukur halaman login, bukan dashboard.
- Tiap halaman diukur **3 kali**; yang dilaporkan median. "Sebelum" diukur dari build frontend lama (`git stash` + `next build`), "sesudah" dari build baru. Backend sama untuk keduanya.

## Hasil backend (p50/p95 dari 30 request, 204 submission)

| Peran | Endpoint | p50 sebelum | p50 sesudah | p95 sebelum | p95 sesudah | Query sebelum → sesudah | Ukuran sebelum → sesudah |
|---|---|---|---|---|---|---|---|
| dosen | `/dashboard` | 33.3 ms | 35.1 ms | 40.5 ms | 40.0 ms | 25 → 25 | 3.6 → 3.6 KB |
| dosen | `/classes` | 14.5 ms | 12.9 ms | 15.4 ms | 14.8 ms | 8 → 8 | 0.9 → 0.9 KB |
| dosen | `/classes/{class}` | 152.1 ms | **33.5 ms** | 189.5 ms | 38.7 ms | **232 → 13** | 60.8 → 60.8 KB |
| dosen | `/classes/{class}/assignments` | 102.7 ms | **25.7 ms** | 126.9 ms | 28.4 ms | **148 → 9** | 38.5 → 38.5 KB |
| dosen | `/classes/{class}/assignments/{task}` | 122.3 ms | **31.8 ms** | 145.6 ms | 38.6 ms | **181 → 13** | **153.0 → 48.4 KB** |
| dosen | `/classes/{class}/assignments/{task}/submissions` | 23.2 ms | 22.8 ms | 27.5 ms | 26.9 ms | 8 → 8 | 31.8 → 31.8 KB |
| dosen | `/assignments-overview` | 29.5 ms | 28.5 ms | 33.2 ms | 33.3 ms | 21 → 21 | 7.6 → 7.6 KB |
| dosen | `/grading-hub` | 60.4 ms | 63.2 ms | 68.5 ms | 68.5 ms | 5 → 5 | 151.1 → 151.1 KB |
| dosen | `/analytics` | 35.8 ms | 34.2 ms | 41.9 ms | 42.6 ms | 10 → 10 | 2.9 → 2.9 KB |
| dosen | `/rubrics-hub` | 15.1 ms | 16.4 ms | 17.8 ms | 19.7 ms | 11 → 11 | 2.2 → 2.2 KB |
| dosen | `/submissions/{sub}` (halaman review) | 18.2 ms | 19.2 ms | 20.6 ms | 21.2 ms | 13 → 13 | 11.5 → 11.5 KB |
| mhs | `/dashboard` | 14.0 ms | 13.9 ms | 15.5 ms | 18.0 ms | 7 → 7 | 0.6 → 0.6 KB |
| mhs | `/grades` | 8.7 ms | 7.4 ms | 9.6 ms | 8.9 ms | 2 → 2 | 0.0 → 0.0 KB |
| mhs | `/classes/{class}/assignments/{task}` | 61.4 ms | **24.3 ms** | 79.8 ms | 26.5 ms | **90 → 13** | 22.8 → 22.8 KB |

Selisih di bawah ±3 ms pada endpoint yang tidak diubah adalah noise pengukuran.

**Kenapa ini penting di produksi:** di Render/Neon setiap query adalah perjalanan jaringan (umumnya 1–5 ms, lebih saat Neon bangun). 232 query berarti ratusan ms sampai beberapa detik untuk membuka satu kelas, dan angkanya tumbuh linear dengan jumlah mahasiswa. Sekarang 13 query berapa pun ukuran kelasnya.

### Indeks (migrasi `c9d0e1f2a3b4`)

- Indeks baru: `classes.dosenId`, `assignments.classId`, `assignments.rubricId`, `rubrics.classId`, `rubric_criteria.rubricId`, `enrollments.mahasiswaId`, `submissions.mahasiswaId`, `evaluation_runs.submissionId`, `grade_revisions.submissionId`, `grade_revisions.versionId`, `documents.assignmentId`, `reference_set_documents.documentVersionId`.
- Migrasi hanya menambah indeks, memakai `IF NOT EXISTS`. Downgrade menghapusnya.
- Dicek pada DB kosong: upgrade → downgrade ke `a7b8c9d0e1f2` → upgrade.
- Dengan ~200 submission, Postgres sudah memakai indeks untuk submission per mahasiswa (`Index Scan using "submissions_mahasiswaId_idx"`), tetapi waktunya sama (~0,1 ms), karena tabel sekecil ini muat di satu halaman.
- Manfaat indeks muncul saat tabel tumbuh (ribuan submission, banyak semester) dan saat menghapus kelas/user (cascade). Ini **belum diukur**; tidak diklaim sebagai percepatan.
- FK yang sengaja tidak diindeks: `approvedById`, `gradedById`, `ownerId`, `createdById`. Hanya dipakai saat menghapus user, yang jarang terjadi; menambah indeks berarti beban tulis.

### Pagination

- Endpoint `GET /grading-hub` dan `GET /classes/{c}/assignments/{a}/submissions` menerima:
  - `limit` (1–500)
  - `offset` (≥ 0)
- Header `X-Total-Count` berisi total baris.
- Urutan stabil: `createdAt desc, id`.
- Tanpa `limit`, perilaku lama dipertahankan (semua baris), jadi frontend saat ini tidak berubah.
- **UI belum memakai halaman.** Grading hub 151 KB untuk 204 submission (±0,75 KB/baris), atau sekitar 1,5 MB untuk 2000 submission (sudah di-gzip backend, ~85% lebih kecil di kabel). Langkah berikut: grading list memuat 50 baris + "muat lagi", dengan filter dipindah ke server.
- `/analytics` adalah agregat (3 KB), sehingga tidak butuh pagination.

## Hasil Lighthouse (median 3 run, build produksi lokal)

| Halaman | Perangkat | Performance sebelum (3 run) | Performance sesudah (3 run) | A11y | BP | SEO | LCP sebelum → sesudah | TBT sebelum → sesudah | CLS sebelum → sesudah | Transfer |
|---|---|---|---|---|---|---|---|---|---|---|
| landing | mobile | **90** [89, 90, 91] | **90** [90, 90, 93] | 98 → 98 | 100 → 100 | 100 → 100 | 3.0 → 3.0 s | 221 → 235 ms | 0 → 0 | 321 KB |
| landing | desktop | **100** | **100** | 98 → 98 | 100 → 100 | 100 → 100 | 0.7 → 0.7 s | 36 → 24 ms | 0 → 0 | 329 KB |
| login | mobile | **74** [74, 73, 74] | **91** [80, 91, 92] | 100 → 100 | 100 → 100 | 100 → 100 | 3.2 → 2.9 s | 244 → 203 ms | 0.286 [semua run] → 0 [0.205, 0, 0] | 326 KB |
| login | desktop | **99** | **100** | 100 → 100 | 100 → 100 | 100 → 100 | 0.6 → 0.6 s | 17 → 17 ms | 0.057 → 0.041 | 326 KB |
| dashboard dosen | mobile | **91** [96, 91, 91] | **91** [94, 91, 91] | 100 → 100 | 100 → 100 | 100 → 100 | 3.3 → 3.3 s | 165 → 128 ms | 0 → 0 | 350 KB |
| dashboard dosen | desktop | **100** | **100** | 100 → 100 | 100 → 100 | 100 → 100 | 0.7 → 0.7 s | 3 → 0 ms | 0 → 0 | 372 KB |
| review submission | mobile | **95** [96, 90, 95] | **93** [94, 92, 93] | 100 → 100 | 100 → 100 | 100 → 100 | 2.6 → 3.1 s | 159 → 125 ms | 0 → 0 | 347 KB |
| review submission | desktop | **98** | **98** | 100 → 100 | 100 → 100 | 100 → 100 | 0.6 → 0.7 s | 0 → 2 ms | 0.086 → 0.086 | 361 KB |

Catatan jujur:

- **Login** adalah satu-satunya perbaikan frontend yang terukur.
  - Sebelum: HTML statis berisi kartu kosong, dan form baru muncul setelah hidrasi. Hasilnya CLS 0,286 di setiap run, dan form tidak bisa dipakai sebelum JS selesai.
  - Sesudah: form ada di HTML.
  - Satu dari tiga run "sesudah" masih mencatat CLS 0,205 pada kartu login. Shift ini tidak bisa direproduksi dalam 8 run Lighthouse berikutnya maupun probe Playwright (termasuk dengan font diperlambat 800 ms). Diperlakukan sebagai risiko sisa yang perlu dipantau di Vercel Speed Insights.
- **Landing**: angka 80 dari run pertama saya ternyata outlier (run pertama setelah server start). Median sebelum dan sesudah sama-sama 90. Perbaikan render ulang tetap dipertahankan karena mengurangi kerja main thread di HP saat animasi berjalan, tetapi **tidak diklaim** menaikkan skor.
- **Dashboard dan review** tidak diubah di frontend. Perbedaannya noise (rentang run 90–96). Percepatan backend tidak terlihat di Lighthouse lokal karena backend lokal sudah cepat; di produksi efeknya di TTFB.
- **LCP mobile ~3 detik di semua halaman adalah hasil simulasi Lantern.** LCP yang benar-benar teramati 120–300 ms: elemen LCP ada di HTML server sejak paint pertama. Lantern menghitung ±330 KB JS framework (React/Next, sama di semua halaman) sebagai prasyarat. Satu-satunya cara menurunkannya adalah mengirim lebih sedikit JS, misalnya mengubah landing (1238 baris, satu client component) menjadi server component dengan pulau interaktif kecil. Itu perubahan besar dan masuk saran berikutnya.
- Tidak ada trik Lighthouse: tidak ada deteksi user-agent, tidak ada konten yang disembunyikan sampai interaksi, tidak ada penundaan skrip khusus lab.

## Bundle

- Chunk klien: 92 berkas, 2,1 MB tak terkompresi untuk semua rute.
- JS bersama setiap halaman: `87c73c54` (React DOM, 62 KB gzip), `1968` (runtime Next, 66 KB gzip), `framework` (58 KB), `main` (40 KB). `polyfills` (38 KB) hanya diunduh browser lama (`nomodule`).
- Chunk per halaman terbesar: detail tugas 11 KB gzip, landing 9 KB, review 10 KB.
- `grep` pada `.next/static/chunks`: tidak ada `mammoth`, `jszip`, `pdf.js`, `bcrypt`, `prisma`, `next-auth`, `react-query`. Pustaka itu hanya di server.
- `lucide-react` ter-tree-shake (6 chunk berisi ikon yang dipakai).
- Dependensi yang tidak dipakai kode aplikasi (`next-auth`, `jszip`, `pdf-parse`, `cn`, `@prisma/client`/`prisma`) tidak masuk bundle, tetapi memperlambat `npm ci` dan memperluas permukaan audit. Dibahas di `docs/maintenance/REPOSITORY_CLEANUP.md`.
- Lighthouse "unused JavaScript" ±50 KB berasal dari chunk framework yang sama di semua halaman. Tidak bisa dipangkas tanpa mengurangi jumlah client component.

## Tes regresi

`apps/backend/tests/test_performance_session5.py` berisi 13 tes, semua lulus:
- Jumlah query untuk kelas 1 tugas × 2 mahasiswa harus **sama** dengan kelas 3 tugas × 6 mahasiswa. Dicek untuk detail kelas, daftar tugas, detail tugas (dosen dan mahasiswa), daftar submission, dan grading hub.
- Tes ini **gagal pada kode lama** (dicek dengan `git stash`: 5 gagal), jadi benar-benar menjaga N+1.
- Pagination: halaman, `X-Total-Count`, urutan sama dengan daftar penuh, parameter tidak valid → 422.
- Detail tugas: dosen tanpa teks jawaban, mahasiswa menerima teks jawabannya sendiri.

## Saran berikutnya (belum dikerjakan)

1. Landing → server component dengan pulau klien kecil (menu, demo interaktif, animasi). Ini satu-satunya jalan nyata menurunkan LCP/TBT mobile simulasi.
2. Grading list memakai `limit/offset` dengan filter di server begitu jumlah submission > ~500.
3. `/dashboard` dosen masih 25 query, karena pending/released dihitung per kelas. Bisa jadi 1 query `GROUP BY`; tidak mendesak (35 ms).
4. Pantau CLS login di produksi (Vercel Speed Insights / CrUX) untuk memastikan shift 0,205 yang sesekali tidak terjadi pada pengguna.
