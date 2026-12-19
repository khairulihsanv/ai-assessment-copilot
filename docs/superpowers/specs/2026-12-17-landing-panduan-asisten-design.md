# Desain: landing + panduan pemakaian + Asisten Dexa

Tanggal: 17 Desember 2026 · Status: menunggu persetujuan pemilik repo
Preview yang disetujui arahnya: https://claude.ai/artifact/AApzBfHEQRyHLwhnek6JYe (dummy, bukan kode produksi)

## 1. Maksud dan alasan

Landing page dijadikan "branding fungsional": selain memperkenalkan Dexa, halaman ini menjadi
**panduan pemakaian** untuk tiga peran (dosen, mahasiswa, admin sistem). Ditambah **Asisten Dexa**,
agent tanya-jawab bermaskot burung hantu 3D, supaya pertanyaan umum terjawab sendiri dan CS tidak
kewalahan saat banyak pengguna bertanya.

Fokus pertama: **website desktop**. Versi HP sudah ada terpisah; di layar kecil halaman tidak boleh
rusak, cukup memakai versi cadangan (tanpa 3D).

## 2. Tujuan, bukan tujuan, anti-tujuan

**Tujuan**
- Pengguna baru paham alur perannya dari landing, tanpa bertanya ke CS.
- Pertanyaan umum dijawab agent; hanya yang butuh manusia diteruskan.
- Terasa instan: klik tab, langkah, atau tombol berpindah tanpa menunggu server.

**Bukan tujuan (sekarang)**
- Versi HP yang dioptimalkan khusus.
- Kotak masuk tiket di dalam Dexa, notifikasi, atau riwayat percakapan CS.
- Mengirim pertanyaan nilai ke email/WhatsApp dosen.

**Anti-tujuan (gagal walau "jalan")**
- Halaman tersendat atau menampilkan layar loading karena 3D.
- Agent berkomentar tentang nilai, atau melihat data pribadi pengguna.
- Agent mengarang jawaban di luar panduan.
- Klaim pemasaran yang tidak jujur (mis. "0% halusinasi").

## 3. Batasan

- Identitas tetap: nama Dexa, logo burung hantu, hijau brand `#03633e`, bahasa Indonesia, token dari
  `apps/frontend/src/app/globals.css` dan `docs/design/DESIGN_SYSTEM.md`.
- Lighthouse landing/login ≥ 90 (Sesi 5); Accessibility ≥ 90; target sentuh ≥ 44 px; `prefers-reduced-motion` dihormati.
- Privasi: model AI agent berjalan di server sendiri; **tidak ada fallback otomatis ke provider luar**.
- Sesi 6 tidak boleh mengubah API atau aturan bisnis. Karena itu **agent (bagian C) adalah penambahan
  scope** di luar Sesi 6 dan dikerjakan sebagai pekerjaan tersendiri. Dokumen Word Sesi 3 menaruh
  "chat assistant" di Future Enhancements; pemilik repo memutuskan untuk membangunnya.
- Commit atas nama pemilik repo, tanpa atribusi AI; tidak push ke master.

## 4. Pendekatan yang dipertimbangkan

| Pilihan | Untung | Rugi |
|---|---|---|
| A. Video hasil render Blender | Ringan, mulus | Tidak interaktif |
| B. 3D real-time di browser | Interaktif, paling "wah" | Berat, risiko lag dan skor Lighthouse |
| C. Animasi layar Dexa asli | Paling berguna sebagai panduan, paling ringan | Kurang "wah" |

**Dipilih pemilik repo:** tutorial memakai **A + C** (video pembuka per peran + animasi layar asli per
langkah); **3D real-time hanya untuk maskot Asisten** (burung hantu), dengan aturan responsivitas di §5.4.

Jalur penerusan ke manusia: dipilih **"buka WhatsApp/email pengguna dengan pesan terisi"** (tanpa server
pengirim pesan), bukan kotak masuk di dalam Dexa.

## 5. Desain yang diputuskan

### 5.1 Landing

```
Header: logo · Panduan · Pertanyaan umum ·············· [Masuk]
Hero:   "Draf penilaian dari AI. Keputusan nilai dari dosen."  | contoh kartu kriteria
        [Masuk ke Dexa] [Lihat panduan]                          | (amber putus-putus = draf AI,
                                                                 |  hijau padat = dirilis dosen)
Panduan: tab [Dosen][Mahasiswa][Admin]
        kiri: video pembuka (A) + daftar langkah bernomor
        kanan: layar Dexa contoh, tombol target disorot, kursor bergerak (C) + teks langkah (aria-live)
Pertanyaan umum: 3–6 kartu jawaban singkat
Pojok kanan bawah: burung hantu 3D + gelembung "Tanya aku"
```

Langkah per peran (isi awal, mengikuti preview):
- **Dosen:** buat kelas → susun rubrik → terbitkan tugas → tinjau draf AI → rilis nilai.
- **Mahasiswa:** gabung kelas → buka tugas → kumpulkan (teks/PDF/DOCX/scan) → lihat nilai.
- **Admin sistem:** buka pengaturan AI → pilih model per kegunaan → tes koneksi → pantau pemakaian token.

Isi langkah harus cocok dengan UI sungguhan saat dirilis (nama tombol, menu).

### 5.2 Asisten Dexa (tampilan)

- Bawaan **tertutup**: hanya burung hantu 3D + gelembung "Tanya aku – Soal cara pakai Dexa".
- Klik burung hantu atau gelembung → ruang chat muncul di atas burung hantu; klik lagi atau ✕ → tutup.
- Burung hantu: kepala/mata mengikuti mouse; animasi "berpikir" saat menunggu jawaban; "menunjuk" saat
  mengarahkan ke admin.
- Ruang chat: topik cepat, kolom ketik, jawaban dengan baris "Sumber: Panduan › …".
- Di halaman fitur (setelah login): peluncur berupa ikon burung hantu 2D kecil; 3D hanya di landing,
  supaya halaman kerja harian tetap ringan.

### 5.3 Asisten Dexa (perilaku)

| Jenis pertanyaan | Dijawab oleh | Cara |
|---|---|---|
| Umum (cara pakai, format file, draf AI, tenggat) | Agent | Jawaban dari isi panduan + sumbernya |
| Nilai (nilai saya, skor, keberatan) | Dosen pengampu | Pesan tetap, langsung, tanpa AI: *"Pertanyaan tentang nilai hanya bisa dijawab oleh dosen pengampu. Silakan hubungi dosen pengampu mata kuliah Anda."* |
| Akun & sistem (sandi, akun terkunci, error) | Admin sistem | Pesan + tombol buka WhatsApp/email CS dengan teks terisi |
| Tidak ditemukan di panduan | Admin sistem | "Belum ada di panduan" + tombol hubungi admin |

Aturan:
- Agent **tidak punya akses** ke data pengguna (nilai, jawaban, akun). Ia hanya membaca isi panduan.
- Deteksi pertanyaan nilai dan akun dilakukan **dengan aturan di kode sebelum model AI dipanggil**,
  sehingga jawabannya konsisten dan model tidak pernah membahas nilai.
- Model hanya boleh menjawab dari potongan panduan yang diberikan; bila tidak cukup, bilang tidak tahu.
- Kontak CS/admin (nomor WhatsApp, email) dari pengaturan server (env), tidak di-hardcode.
- Batas pertanyaan per menit per IP/pengguna; log tanpa isi pertanyaan yang bisa memuat data pribadi.
- Jawaban dialirkan kata per kata; pertanyaan nilai/akun tidak menunggu model sama sekali.

### 5.4 Responsivitas (syarat utama pemilik repo)

- Ganti tab, langkah tutorial, buka/tutup chat: **tanpa permintaan ke server**, semua data sudah di halaman.
- Respons klik di frame berikutnya (~16 ms); transisi ≤ 400 ms dan bisa dipotong klik berikutnya.
- Mesin 3D dan model dimuat **setelah halaman bisa dipakai** (idle), tidak pernah memblokir teks atau tombol.
- Halaman login di-prefetch agar klik "Masuk" langsung pindah.
- Video pembuka dimuat malas (saat terlihat), dengan poster gambar.
- Cadangan: tanpa WebGL, `prefers-reduced-motion`, atau layar kecil → burung hantu gambar diam, video jadi poster.
- Satu-satunya tunggu yang sah: jawaban model AI untuk pertanyaan umum, ditutupi animasi "berpikir".

## 6. Pembagian pekerjaan dan urutan

Ini tiga pekerjaan terpisah:

1. **Landing + panduan** (frontend, kelompok terakhir Sesi 6). Termasuk peluncur Asisten dengan
   jawaban dari daftar FAQ statis dulu, sehingga bisa rilis tanpa backend agent.
2. **Maskot 3D** (aset Blender → glTF terkompresi, dimuat malas). Versi awal model low-poly buatan
   sendiri; bisa diganti model seniman 3D tanpa mengubah halaman. Video pembuka per peran dirender
   dari Blender yang sama.
3. **Agent QnA** (backend + AI): kegunaan AI baru di pengaturan admin (mis. `HELP_QNA`), endpoint tanya
   publik dengan rate limit, pencarian potongan panduan, aturan nilai/akun di kode, streaming.

Urutan usulan: kelompok halaman Sesi 6 lain sesuai dokumen Word → (1) → (2) → (3).

## 7. Keputusan yang diambil pembuat dokumen (bisa dikoreksi)

- Isi panduan punya **satu sumber kebenaran** yang dipakai landing dan agent; letak dan formatnya
  diputuskan saat rencana teknis (backend dan frontend dibuild dari konteks Docker berbeda).
- Agent tersedia di landing (tanpa login) dan di halaman fitur (setelah login), dengan perilaku sama.
- Library 3D (three.js atau setara) hanya dimuat di landing.

## 8. Diserahkan ke pembuat

Kata-kata akhir tiap langkah, pilihan model AI untuk agent (sesuai `docs/ai/AI_MODEL_MAPPING.md`),
anggaran ukuran file glTF dan video, serta daftar kata kunci awal untuk deteksi pertanyaan nilai/akun.
