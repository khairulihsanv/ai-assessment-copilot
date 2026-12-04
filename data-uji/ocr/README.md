# Dataset uji OCR (tulisan tangan)

Folder ini dipakai `scripts/eval_ocr.py`. Isinya **tidak** dimasukkan ke git (lihat `.gitignore`), kecuali
README ini. Foto lembar jawaban asli mahasiswa tidak boleh di-commit.

## Format

Satu halaman = dua berkas dengan nama sama:

```
data-uji/ocr/
  001.jpg     foto satu halaman jawaban (.jpg, .jpeg, atau .png)
  001.txt     transkrip yang benar, diketik manual oleh manusia
  002.jpg
  002.txt
```

Aturan transkrip:

- Ketik persis apa yang tertulis, termasuk nomor soal (`1.`, `2a.`, `Soal 3`) di awal baris seperti di kertas.
  Nomor-nomor ini dipakai untuk mengukur akurasi pemisahan per soal.
- Huruf besar/kecil dan spasi ganda tidak dihitung salah. Salah eja, coretan yang terbaca, dan angka dihitung.
- Bagian yang benar-benar tidak terbaca oleh manusia: tulis `[tidak terbaca]` dan sebaiknya jangan pakai halaman itu.
- Sebisa mungkin 30 halaman atau lebih, dari beberapa penulis dan kondisi foto (terang, redup, miring).
  Dengan halaman sedikit, angka hanya indikasi.

## Privasi

Jangan ada nama, NIM, atau identitas lain pada foto maupun transkrip. Potong atau tutup bagian identitas
sebelum menyimpan. Minta izin penulisnya.

## Menjalankan

```bash
python scripts/eval_ocr.py --out docs/ai/ocr_eval_results.json
```

Jalankan di mesin yang punya engine yang ingin diuji: Ollama aktif dengan model vision
(`OLLAMA_VISION_MODEL`, bawaan `qwen2.5vl:7b`) dan/atau `GROQ_API_KEY` terisi. Konfigurasi yang engine-nya
tidak tersedia dilaporkan `SKIPPED`, bukan nol. Jika folder ini kosong, skrip mencetak `STATUS: BLOCKED`.
