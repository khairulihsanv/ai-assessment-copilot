# Evaluasi OCR

## Status: **BLOCKED** — tidak ada dataset tulisan tangan

`data-uji/ocr/` tidak berisi pasangan foto + transkrip (folder hanya berisi README format). Model vision juga tidak ada di
sandbox pengembangan (Ollama tidak berjalan, tidak ada `GROQ_API_KEY`). Akibatnya:

- **Tidak ada angka CER/WER, akurasi pemisahan soal, atau kalibrasi keyakinan untuk tulisan tangan.**
- Gambar sintetis (teks cetak yang digambar oleh tes) hanya dipakai di tes unit dan diberi label "sintetis"; mereka
  membuktikan kode berjalan, bukan seberapa akurat OCR pada tulisan mahasiswa.
- Untuk memastikan skrip itu sendiri bekerja, ia pernah dijalankan pada satu halaman teks cetak sintetis di luar repo
  (RapidOCR saja, vision dilewati): selesai tanpa galat. Angkanya sengaja tidak dicatat di sini karena bukan bukti apa pun.

## Hasil

| Konfigurasi | Halaman | CER | WER | Akurasi pemisahan soal | detik/halaman | token/halaman |
|---|---|---|---|---|---|---|
| rapidocr | – | BLOCKED | BLOCKED | BLOCKED | BLOCKED | 0 |
| rapidocr + deskew,clahe,perspective | – | BLOCKED | BLOCKED | BLOCKED | BLOCKED | 0 |
| vision groq | – | BLOCKED | BLOCKED | BLOCKED | BLOCKED | BLOCKED |
| vision groq + preprocessing | – | BLOCKED | BLOCKED | BLOCKED | BLOCKED | BLOCKED |
| vision ollama | – | BLOCKED | BLOCKED | BLOCKED | BLOCKED | BLOCKED |
| vision ollama + preprocessing | – | BLOCKED | BLOCKED | BLOCKED | BLOCKED | BLOCKED |

Ukuran dataset: **0 halaman**. Kalibrasi keyakinan (apakah halaman berkeyakinan rendah memang yang salah) hanya bisa diukur
untuk RapidOCR karena model vision tidak memberi keyakinan; juga BLOCKED.

## Cara menghasilkan angka

1. Siapkan dataset sesuai [`data-uji/ocr/README.md`](../../data-uji/ocr/README.md): foto halaman + transkrip `.txt`
   (tanpa nama/NIM; foto asli tidak di-commit — sudah di `.gitignore`). Disarankan ≥ 30 halaman dari beberapa penulis dan kondisi foto.
2. Di mesin yang punya engine yang diuji (Ollama dengan model vision dan/atau `GROQ_API_KEY`), dengan lingkungan Python backend:

   ```bash
   python scripts/eval_ocr.py --out docs/ai/ocr_eval_results.json
   ```

   Konfigurasi yang engine-nya tidak tersedia dilaporkan `SKIPPED` dengan alasannya, tidak dihitung nol. Folder kosong → `STATUS: BLOCKED`, exit 3.
3. Salin tabel ke dokumen ini dan isi bagian rekomendasi di bawah.

Metrik: CER dan WER (setelah NFKC, huruf kecil, spasi dirapikan; rata-rata dan median per halaman), akurasi pemisahan soal
(urutan label soal terdeteksi vs transkrip, dibagi yang lebih panjang), detik/halaman, token/halaman, dan kalibrasi
(untuk halaman berkeyakinan < 0,85 dan ≥ 0,85: berapa persen yang CER ≥ 0,15).

## Batas hasil nanti

- Dataset kecil → angka indikasi saja; laporkan jumlah halaman dan jumlah penulis di samping angka.
- Pemisahan soal diukur hanya pada halaman yang transkripnya memang memuat nomor soal.
- Waktu/halaman bergantung mesin dan jaringan; bandingkan konfigurasi pada mesin yang sama.
- `orient` tidak ikut di tabel otomatis; ukur terpisah (`OCR_PREPROCESS=orient`).
- Cek kualitas (retake) dimatikan saat evaluasi supaya setiap halaman terukur; ketepatan ambangnya perlu validasi terpisah
  (berapa foto layak yang salah ditolak, berapa foto buruk yang lolos).

## Rekomendasi `OCR_ENGINE` bawaan

**Belum bisa didasarkan pada angka.** Sementara, bawaan tetap `auto` (RapidOCR dulu, model vision hanya untuk halaman
berkeyakinan < 0,85) karena alasan desain, bukan hasil ukur: tidak membayar token untuk halaman cetak yang sudah jelas, dan
tetap menyiapkan jalur bagi tulisan tangan. Aturan keputusan setelah ada angka:

- Bila CER vision jauh lebih rendah daripada RapidOCR pada tulisan tangan dan kalibrasi RapidOCR baik (halaman berkeyakinan
  rendah memang yang salah) → pertahankan `auto`.
- Bila kalibrasi RapidOCR buruk (halaman salah tetap berkeyakinan tinggi) → `vision` untuk semua halaman, jika biaya token diterima.
- Bila CER keduanya sama → `rapidocr` (tanpa token).
- Langkah preprocessing diaktifkan bawaan **hanya** bila menurunkan CER dan WER pada dataset nyata.
- Ambang `OCR_VISION_MIN_CONFIDENCE` disetel dari kurva kalibrasi, bukan ditebak.
