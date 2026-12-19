# Sistem desain Dexa — ruang kerja

Dibuat di Sesi 6 dari temuan `UI_UX_AUDIT.md`. Sumber kebenarannya adalah `apps/frontend/src/app/globals.css` (token) dan `apps/frontend/src/components/ui/` (komponen). Dokumen ini menjelaskan cara memakainya. Bila dokumen dan kode berbeda, kode yang benar dan dokumen ini harus diperbarui.

Status: shell dan kedua dashboard sudah memakai sistem ini. Halaman lain menyusul setelah arah desain disetujui pemilik repo (checkpoint Sesi 6).

## 1. Prinsip

1. **Ruang kerja yang tenang dan padat.** Pekerjaan dosen adalah membaca jawaban dan memutuskan nilai, jadi layar menampilkan data, bukan dekorasi. Tidak ada gradien, ilustrasi, atau kartu yang hanya membungkus satu angka.
2. **Draf bukan keputusan.** Saran AI selalu tampil sebagai draf (amber, garis putus-putus, label "Draf AI"). Nilai yang sudah dirilis dosen selalu tampil hijau brand padat (label "Nilai"). Dua bentuk ini tidak dipakai untuk hal lain.
3. **Garis, bukan bayangan.** Panel dipisahkan oleh border 1 px. Bayangan hanya untuk lapisan yang melayang (drawer, dialog, menu).
4. **Jujur.** Tidak ada angka karangan, tombol yang tidak berfungsi, atau status yang tidak bisa diverifikasi. Bila data gagal dimuat, tampilkan galat. Jangan tampilkan daftar kosong seolah tidak ada data.

## 2. Token

### Warna (terang / gelap)

Pakai utilitas semantik (`bg-card`, `text-muted-foreground`, `border-border`, …), jangan warna Tailwind mentah.

| Token | Terang | Gelap | Untuk |
|---|---|---|---|
| `--background` | #f7f7f5 | #111815 | kanvas halaman |
| `--card` | #ffffff | #19231e | panel, tabel, dialog |
| `--foreground` | #111111 | #edf4ef | teks utama |
| `--muted` / `--muted-foreground` | #f0f0ed / #636360 | #243129 / #a5b5aa | latar sekunder / teks sekunder |
| `--primary` / `--primary-foreground` | #03633e / #fff | #5fdca5 / #06281a | aksi utama, tautan |
| `--border` | #e5e5e5 | #405047 | pemisah panel dan baris |
| `--border-strong` | #8a8a85 | #82988a | garis input (non-teks ≥ 3:1) |
| `--ring` | #008f4f | #5fdca5 | cincin fokus keyboard |
| `--sidebar` / `--sidebar-accent` | #ffffff / mint | gelap / #1d3a2b | navigasi, item aktif |
| `--draft-bg/-border/-fg` | #fbf3e1 / #a3761f / #6b4a0d | #352912 / #c9a54a / #f0d28c | **draf AI saja** |
| `--decision-bg/-fg` | #03633e / #fff | #5fdca5 / #06281a | **nilai dirilis saja** |
| `--success-*`, `--warning-*`, `--danger-*` | lihat globals.css | lihat globals.css | status |

Rasio kontras dihitung dengan rumus WCAG 2.1, dari nilai token di atas:

| Pasangan | Terang | Gelap |
|---|---|---|
| teks utama / kanvas | 17,60 | 16,12 |
| teks sekunder / kanvas | 5,62 | 8,40 |
| teks sekunder / panel | 6,03 | 7,53 |
| tombol utama | 7,35 | 9,25 |
| tautan brand / kanvas | 6,85 | 10,53 |
| nav aktif | 6,52 | 8,53 |
| teks draf AI | 7,28 | 9,68 |
| garis draf AI (non-teks) | 3,68 | 6,07 |
| badge keputusan | 7,35 | 9,25 |
| sukses / peringatan / bahaya | 7,16 / 6,56 / 7,10 | 8,74 / – / 8,06 |
| garis input (non-teks) | 3,47 | 5,23 |
| cincin fokus (non-teks) | 4,17 | 9,43 |

Semua teks ≥ 4,5:1 dan semua elemen non-teks ≥ 3:1 (WCAG AA).

### Tipe

Ruang kerja memakai Plus Jakarta Sans (dimuat lokal hanya di balik login). Skala didefinisikan sebagai `--text-*` di `@theme`, sehingga menjadi utilitas Tailwind:

| Utilitas | Ukuran / tinggi baris | Untuk |
|---|---|---|
| `text-caption` | 12 / 16 px | label tabel, metadata |
| `text-small` | 13 / 20 px | teks sekunder, tautan kecil, badge |
| `text-body` | 14 / 22 px | teks isi, sel tabel |
| `text-lead` | 16 / 24 px | deskripsi halaman |
| `text-section` | 18 / 26 px | judul panel besar |
| `text-page` | 24 / 32 px | h1 halaman |
| `text-display` | 30 / 38 px | angka ringkasan besar (jarang) |

Judul berbobot 700 dengan letter-spacing −0,01em. Label tidak memakai huruf kapital semua dan tidak ada "eyebrow" di atas judul.

`cn()` (`shared/utils/cn.ts`) mendaftarkan skala ini ke tailwind-merge. Tanpa itu, `text-small` akan dibuang bila digabung dengan `text-primary`; `tests/cn.test.ts` menjaga hal ini.

### Jarak, radius, bayangan

- Jarak mengikuti kelipatan 4 px. Antar-panel 20 px. Padding panel 16 px. Padding konten 20 / 24 / 28 px (mobile / tablet / desktop). Lebar konten maksimum 1360 px.
- `--radius: 0.5rem` di ruang kerja (`body:has([data-workspace])`). `rounded-md` = 6 px untuk kontrol, `rounded-lg` = 8 px untuk tombol dan input, `rounded-xl` = 12 px untuk panel. Badge tetap pil, karena bentuknya membawa arti status.
- `--shadow-overlay` hanya untuk drawer, dialog, dan menu. Panel tidak berbayang.

### Target sentuh

Di perangkat dengan pointer kasar, tombol, select, dan combobox di ruang kerja minimal 44 px (aturan global di `globals.css`). Komponen lokal memakai `pointer-coarse:min-h-11` atau media query `(pointer: coarse)`.

## 3. Komponen

| Komponen | Berkas | Catatan |
|---|---|---|
| Button | `ui/button.tsx` | varian yang sudah ada; satu aksi utama per area |
| Badge | `ui/badge.tsx` | varian baru `draft`, `decision`, `success`, `warning`, `danger`, `neutral` |
| ScoreBadge | `ui/score-badge.tsx` | `kind="draft"` → "Draf AI 8/10" amber putus-putus; `kind="decision"` → "Nilai 86,67/100" hijau padat. Angka diformat `formatScore` (maks. 2 desimal, format id-ID) |
| PageHeader | `ui/page-state.tsx` | h1 `text-page` + deskripsi + slot aksi |
| Panel | `ui/page-state.tsx` | `section` berborder, header 48 px dengan judul (`aria-labelledby`) dan aksi opsional |
| EmptyState | `ui/page-state.tsx` | ikon, judul, satu kalimat tentang langkah berikutnya, aksi opsional |
| ErrorState | `ui/page-state.tsx` | `role="alert"`, token bahaya, menjelaskan apa yang gagal dan apa yang bisa dilakukan |
| Skeleton | `ui/skeleton.tsx` | untuk bagian yang memuat di klien; halaman tidak punya `loading.tsx` global (lihat DESIGN.md) |
| Input, Select, Dialog, Sheet, Toast | `ui/` | komponen yang sudah ada; akan diselaraskan per halaman setelah checkpoint |
| Navigasi | `features/dashboard-sidebar.tsx`, `workspace-navigation.module.css` | sidebar berlabel 232 px (≥ 1280), rail ikon 80 px (1024–1279), drawer `<dialog>` (< 1024) |
| Topbar | `features/dashboard-topbar.tsx` | 56 px, breadcrumb dari `breadcrumbFor()` (`features/breadcrumb.ts`); crumb terakhir `aria-current="page"` |

### Pola tabel → kartu

Daftar data tampil sebagai `<table>` mulai 768 px dan sebagai `<ul>` kartu di bawahnya; keduanya dirender, CSS memilih yang tampil. Seluruh baris bisa diklik: tautan aksi di kolom terakhir memakai `::after { position:absolute; inset:0 }` dan baris `position: relative`. Dengan begitu pembaca layar hanya menemukan satu tautan per baris, dengan label lengkap (mis. "Tinjau jawaban Mahasiswa 1-056"). Kolom bertipe tetap (`table-layout: fixed`). Kolom badge diberi lebar yang cukup untuk label terpanjangnya agar tidak terpotong.

### Status tugas mahasiswa

| Status | Badge | Aksi |
|---|---|---|
| Belum dikumpulkan | `warning` | tombol "Kumpulkan" |
| Lewat tenggat | `danger` | "Buka" |
| Terkumpul | `success` | "Buka" |
| Dinilai | `decision` | "Lihat nilai" |

"Dinilai" diturunkan dari data nilai yang sudah dikirim API (`grades[].submission.assignment.id`). Tidak ada perubahan API.

## 4. Status halaman

Setiap halaman menampilkan tiga keadaan: memuat (render server atau skeleton lokal), kosong (`EmptyState`), dan galat (`ErrorState`). Kegagalan pengambilan data tidak boleh tampil sebagai daftar kosong.

## 5. Aksesibilitas

- HTML semantik: `main`, `nav` dengan `aria-label`, `ol` untuk breadcrumb, `table` dengan `th scope`, dan `dl` untuk ringkasan.
- Fokus terlihat (`--ring`, 2 px) pada semua kontrol, termasuk tautan baris.
- Progres AI dan OCR diumumkan dengan `aria-live="polite"` (diterapkan per halaman setelah checkpoint).
- Drawer dan dialog memakai `<dialog>` native: fokus terkurung dan Escape menutup.

## 6. Anti-slop: supaya tidak terlihat "dibuat AI"

Dicek di setiap kelompok halaman sebelum commit, termasuk landing dan Asisten Dexa.

### Yang dihindari (kecuali punya fungsi nyata)
- **Label kecil huruf kapital renggang** (`uppercase tracking-wider`, font mono 9–10 px) di atas atau di dalam konten. Gunakan kalimat biasa, ukuran `text-small`.
- **Gabungan meta dengan titik tengah** ("Kelas A · 38 mahasiswa · 3 tugas"). Pisahkan jadi kolom/label yang jelas, atau tulis kalimat.
- **Kartu seragam di mana-mana**: konten dipotong jadi kotak-kotak identik dengan radius dan bayangan sama. Kartu hanya untuk benda yang bisa diklik/dipilih; sisanya daftar, tabel, atau teks.
- **Gradien sebagai hiasan**, latar titik-titik, glow, blob. Gradien hanya boleh di logo (ikon aplikasi).
- **Tanda panah "→"** ditempel di setiap tombol/tautan. Label tombol sudah cukup.
- **Satu kata di judul diberi warna/italic/garis bawah** untuk "aksen".
- **Angka besar + label kecil** sebagai hiasan statistik; angka hanya jika data asli dan berguna.
- **Animasi masuk di setiap bagian** (fade/slide saat scroll), hover melayang di setiap kartu. Gerak hanya untuk menjawab aksi pengguna, plus satu momen di landing (burung hantu).
- **Emoji** sebagai ikon; pakai ikon garis yang sama di seluruh aplikasi.
- **Teks pemasaran kosong**: "revolusioner", "cerdas", "seamless", "0% halusinasi", angka yang dikarang.

### Yang menjadi ciri Dexa
- **Bahasa visual draf vs keputusan**: amber putus-putus = saran AI, hijau padat = keputusan dosen. Ini satu-satunya "warna berani" di halaman kerja.
- **Burung hantu** sebagai satu-satunya karakter. Muncul di landing, login, empty state, dan Asisten. Tidak ditiru dengan maskot lain.
- **Kutipan bukti** dari jawaban mahasiswa tampil sebagai kutipan sungguhan (dengan halaman/sumber), bukan ringkasan generik.
- **Tulisan langsung dan sopan**: kata kerja jelas ("Rilis nilai", "Gabung kelas"); nama tombol sama dengan nama hasilnya ("Rilis nilai" → "Nilai dirilis").
- Kepadatan informasi ala ruang kerja: tabel rapat dan rata kiri, bukan hero dan kartu besar di halaman kerja.

### Checklist per halaman
1. Ada label kapital renggang, titik tengah, atau "→"? Ganti.
2. Apakah setiap kartu/garis/nomor memberi informasi? Nomor hanya untuk urutan nyata.
3. Hanya satu elemen yang "berani" per layar.
4. Semua teks bisa dibaca orang awam tanpa istilah sistem.
5. Animasi hanya merespons aksi pengguna; `prefers-reduced-motion` dihormati.

### Temuan yang sudah ada (diperbaiki saat kelompok halamannya didesain ulang)
- Label mono kapital 9–10 px: `rubric-editor.tsx:616,668`, `rubric-management-view.tsx:400,419`, `assignments-view.tsx:225,402`, header tabel `admin-ai-settings.tsx:523`.
- Titik tengah di meta dashboard dosen: `dosen-dashboard.tsx:194,311`.
- Preview landing (17 Des 2026) masih memakai titik tengah di badge ("Draf AI · 32 / 40") dan kartu FAQ seragam; diperbaiki saat landing dibangun.
- Kode gabung kelas (`join-class-*.tsx`) tetap huruf kapital: itu fungsi (kode), bukan hiasan.
