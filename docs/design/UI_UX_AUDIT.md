# Audit UI/UX — Sesi 6

Ditulis sebelum kode diubah. Bukti utama adalah screenshot di `docs/design/screenshots/before/` (1440×900 dan 390×844, viewport saja), diambil dari build produksi lokal dengan data sintetis `scripts/seed_perf.py`:

- 3 kelas, masing-masing 80 mahasiswa; 204 pengumpulan.
- Semua nama adalah "Mahasiswa n-nnn"; tidak ada data mahasiswa asli.
- Saat screenshot diambil, tidak ada halaman yang overflow horizontal di kedua lebar.

Nama berkas: `<peran>-<halaman>-<lebar>.jpg`. Skrip: `shots.js` di scratchpad sesi; daftar halamannya tercantum di §5.

## 1. Arah yang diminta dan posisi saat ini

DESIGN.md (4 November 2026) menetapkan ruang kerja "ramah dan membulat": kartu lembut, ilustrasi di setiap beranda, kelas sebagai buku di rak. Brief Sesi 6 meminta **ruang kerja dosen yang tenang dan padat informasi**, tanpa kartu yang tidak berfungsi. Yang **dipertahankan**: nama Dexa, logo burung hantu "Mata Centang", warna hijau brand, dan bahasa Indonesia.

Keputusan: palet, logo, dan font workspace (Plus Jakarta Sans) tetap. Yang berubah adalah **struktur dan bentuk**: radius lebih kecil, kartu diganti daftar/tabel bila isinya data, ilustrasi dekoratif dilepas dari halaman kerja, dan navigasi berlabel.

## 2. Temuan

Severity: **TINGGI** (salah informasi atau menghambat tugas utama), **SEDANG** (memperlambat atau membingungkan), **RENDAH** (konsistensi).

### Lintas halaman

| ID | Sev | Temuan | Bukti |
|---|---|---|---|
| UX-01 | TINGGI | Skor desimal tampil mentah ("86.66666666666667", "83.33333333333333"). Di beranda mahasiswa angkanya keluar dari kotak dan menimpa judul tugas. | `mahasiswa-dashboard-1440`, `mahasiswa-nilai-1440`, `mahasiswa-tugas-390`, `dosen-tugas-detail-1440` |
| UX-02 | SEDANG | Rail kiri 86 px memakai kartu putih untuk setiap ikon. Lima kotak putih bersaing dengan isi halaman, dan label panjang terpotong ("Pengaturan AI" pecah dua baris dan menyentuh tepi). | `admin-admin-ai-1440` |
| UX-03 | SEDANG | Breadcrumb salah untuk admin: "Ruang kerja › Ruang kerja › Detail", karena `admin` tidak ada di peta label. | `admin-admin-ai-1440` |
| UX-04 | SEDANG | Bentuk tidak menyampaikan hierarki: hampir semua elemen membulat penuh (tombol pil, kartu 24–28 px, bingkai luar 28 px), jadi baris data, tombol, dan panel terlihat setara. | semua `*-1440` |
| UX-05 | RENDAH | Label huruf kapital berjarak ("ADMINISTRASI", "UMPAN BALIK DOSEN PENGAJAR:") dan lencana eyebrow ("Ruang perkuliahan", "Nilai tugas") di atas judul tidak menambah informasi. | `admin-admin-ai-1440`, `mahasiswa-tugas-390`, `dosen-kelas-1440`, `mahasiswa-nilai-1440` |
| UX-06 | RENDAH | Bingkai workspace bulat di dalam kanvas abu memakan 14 px di setiap sisi dan menambah satu lapis visual tanpa fungsi. | semua `*-1440` |

### Dosen

| ID | Sev | Temuan | Bukti |
|---|---|---|---|
| UX-10 | SEDANG | Beranda mendahulukan rak buku kelas (3 sampul 150×200 px) di atas antrean koreksi. Di 390 px, antrean baru muncul setelah sekitar 1,5 layar scroll. Target "≤ 2 klik ke jawaban yang perlu dinilai" terpenuhi (beranda → baris antrean → review), tetapi baris antrean tidak terlihat tanpa scroll di ponsel. | `dosen-dashboard-1440`, `dosen-dashboard-390` |
| UX-11 | SEDANG | Antrean hanya menampilkan nama, judul tugas, dan "draf AI siap/belum". Kelas dan waktu masuk hilang, sehingga dosen tidak bisa memprioritaskan dari beranda. Panel "Pengumpulan terbaru" mengulang informasi yang sama dengan warna selang-seling tanpa makna. | `dosen-dashboard-1440` |
| UX-12 | SEDANG | Daftar Koreksi berbentuk kartu baris dengan kolom yang tidak sejajar (nama tugas bergeser mengikuti lebar lencana). Tidak ada tampilan tabel walau isinya tabel (mahasiswa, tugas, kelas, waktu, status draf). | `dosen-koreksi-1440` |
| UX-13 | SEDANG | Halaman review: panel kanan sticky dengan scroll sendiri (`ai-review-panel.tsx:558`). Di 1440×900 hanya kriteria 1 yang terlihat utuh. "Saran AI 8/10" dan "Skor final" berada di baris berbeda dengan bobot visual yang mirip, sehingga mana usulan AI dan mana keputusan dosen hanya dibedakan oleh label kecil. | `dosen-review-1440` |
| UX-14 | RENDAH | Kartu statistik detail tugas (Mahasiswa / Jawaban masuk / Menunggu nilai / Nilai dirilis) memakai 4 kartu besar untuk 4 angka. | `dosen-tugas-detail-1440` |

### Mahasiswa

| ID | Sev | Temuan | Bukti |
|---|---|---|---|
| UX-20 | TINGGI | Status tugas (belum dikumpulkan / terkumpul / dinilai) tidak terlihat di beranda. Kalender mingguan hanya menulis "Sudah dikumpulkan" di sel hari, tugas di luar minggu ini tidak tampil, dan tugas yang sudah dinilai tidak dibedakan. | `mahasiswa-dashboard-1440` |
| UX-21 | SEDANG | Ilustrasi rumah dan bukit (`deadline-scene.tsx`) memakai sekitar 290 px tinggi untuk satu kalimat "Tidak ada tugas yang menunggu". | `mahasiswa-dashboard-1440`, `mahasiswa-dashboard-390` |
| UX-22 | SEDANG | Di 390 px kalender mingguan menjadi strip horizontal 840 px yang harus digeser; hanya 3 hari terlihat. | `mahasiswa-dashboard-390` |
| UX-23 | SEDANG | Bila `/dashboard` gagal dimuat, beranda mahasiswa diam-diam menampilkan data kosong ("0 tugas menunggu"), padahal beranda dosen punya pesan error. Ini silent failure. | `app/(dashboard)/dashboard/page.tsx` (fallback `{ enrollments: [], tasks: [], grades: [] }`) |
| UX-24 | RENDAH | Alur scan di ponsel belum diaudit di browser (perlu kamera/berkas gambar). Ditinjau di tahap "pengumpulan". | NOT TESTED |

### Admin

| ID | Sev | Temuan | Bukti |
|---|---|---|---|
| UX-30 | SEDANG | Halaman Pengaturan AI memakai `select` dan input bawaan browser dengan radius dan tinggi berbeda dari form lain, plus eyebrow kapital. Breadcrumb salah (UX-03), label rail terpotong (UX-02). | `admin-admin-ai-1440` |

## 3. Keputusan desain

Dicatat di sini agar mudah direvisi pada titik periksa.

1. **Tata bahasa "draf vs keputusan".** Ini satu-satunya elemen yang diberi penekanan visual:
   - Usulan AI selalu tampil sebagai lencana **amber bergaris putus-putus** ("Draf AI 83,33").
   - Keputusan dosen yang dirilis selalu tampil **hijau brand, solid** ("Nilai 70").
   - Aturan ini berlaku di antrean, daftar koreksi, detail tugas, review, dan halaman nilai, sehingga dosen dan mahasiswa tidak perlu membaca label untuk tahu status sebuah angka. Amber sudah ada di token sebagai `--warning-*` dan kini dipakai khusus untuk draf AI.
2. **Navigasi berlabel.**
   - ≥ 1280 px: sidebar 232 px, putih dengan garis kanan, berisi logo, peran, menu berlabel, dan akun di bawah.
   - 1024–1279 px: rail 72 px dengan ikon dan label kecil, tanpa kotak per item.
   - < 1024 px: drawer seperti sekarang.
   - Bingkai bulat luar dihapus.
3. **Topbar 56 px** dengan garis bawah. Breadcrumb mengenal semua rute (termasuk admin dan "Rubrik kelas").
4. **Radius bertingkat**, dari `--radius: 0.5rem`:
   - kontrol 6–8 px;
   - panel 11–14 px;
   - dialog 16 px;
   - pil hanya untuk lencana status.
   Karena utilitas `rounded-*` dihitung dari `--radius`, halaman yang belum disentuh ikut lebih tenang tanpa perubahan per berkas.
5. **Tanpa bayangan pada panel.** Pemisahan memakai garis 1 px `--border`; bayangan hanya untuk lapisan mengambang (menu, dialog, toast).
6. **Data berbentuk tabel di desktop, kartu di ponsel.** Antrean beranda dan daftar koreksi memakai `<table>` semantik di ≥ 768 px, dan daftar kartu di bawahnya.
7. **Beranda dosen dimulai dari pekerjaan**:
   - ringkasan angka nyata dari API (menunggu nilai, dirilis, kelas, mahasiswa);
   - lalu tabel "Perlu dinilai" (mahasiswa, tugas, kelas, waktu masuk, status draf);
   - lalu daftar kelas ringkas dan status layanan AI.
   Sampul buku kelas tetap dipakai di halaman Kelas, bukan di beranda.
8. **Beranda mahasiswa dimulai dari status**:
   - daftar tugas urut tenggat, dengan lencana "Belum dikumpulkan / Terkumpul / Dinilai" dan tenggat relatif;
   - lalu nilai terbaru (format desimal Indonesia, maksimal 2 angka) dan kode gabung kelas.
   Status "Dinilai" diturunkan dari data yang sudah dikirim API (`grades[].submission.assignment.id`), tanpa mengubah API. Ilustrasi `DeadlineScene` dan kalender mingguan dilepas dari beranda.
9. **Angka** memakai `formatScore` (pembulatan 2 desimal, koma desimal, `tabular-nums`) di semua tempat yang disentuh. Halaman lain diperbaiki saat gilirannya.
10. **Huruf kapital berjarak dan eyebrow** dihapus dari halaman yang disentuh.

## 4. Urutan implementasi

Sesuai brief, satu commit per kelompok:

1. shell
2. beranda dosen dan mahasiswa — **titik periksa: berhenti, kirim screenshot sebelum/sesudah ke pemilik**
3. kelas dan tugas
4. editor rubrik
5. pengumpulan (teks, berkas, scan)
6. review dan panel AI
7. daftar koreksi dan analitik
8. nilai mahasiswa dan pengaturan
9. admin AI
10. login, register, landing

## 5. Halaman yang di-screenshot

- **Publik:** `/`, `/login`, `/register`
- **Dosen:** beranda, kelas, detail kelas, detail tugas, tugas baru, rubrik kelas, review jawaban, koreksi, analitik, pengaturan
- **Mahasiswa:** beranda, kelas, detail kelas, tugas (form kumpul), hasil, nilai
- **Admin:** pengaturan AI
