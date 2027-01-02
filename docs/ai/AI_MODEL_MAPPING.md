# Pemetaan use case → model

> **Belum diverifikasi ke dokumentasi resmi hari ini.** Sandbox kerja memblokir akses ke situs Groq, Google, dan Ollama
> (percobaan `curl` mengembalikan kode 000), jadi ketersediaan, batas laju, dan harga model di bawah **tidak** dicek langsung.
> Status: **NOT TESTED / BLOCKED**. Angka dan nama berasal dari konfigurasi bawaan repo dan laporan benchmark internal
> (riwayat Git `b6f1bc5:docs/archive/ollama_benchmark_report.md`). Sebelum memakai, cek halaman model dan harga resmi setiap provider. Model yang sudah
> dipensiunkan akan menghasilkan pesan "model tidak tersedia", bukan skor palsu; ganti dari halaman `/admin/ai`.

## Draf penilaian (GRADING): JSON terstruktur

| Opsi | Bawaan repo | Alasan | Catatan |
|---|---|---|---|
| Ollama lokal | `qwen2.5:7b` | data tidak keluar server; mendukung bahasa Indonesia dan keluaran JSON dengan skema (`format`) | di CPU lambat (benchmark internal qwen3:4b: ±7,7 token/s pada satu mesin); butuh RAM cukup; `OLLAMA_NUM_CTX` 8192 membatasi prompt |
| Groq (gratis) | `openai/gpt-oss-120b`, reasoning `low` | cepat; JSON mode; `low` hemat token | kuota gratis ±8000 token/menit termasuk jawaban, jadi prompt dibatasi ±5000 token dan jawaban panjang dibaca bertahap (nilai ini ada di kode, belum dicek ulang ke dokumen Groq) |
| Gemini | `gemini-2.0-flash` | konteks panjang; `responseMimeType: application/json` | verifikasi apakah model ini masih ditawarkan dan batas gratisnya |

Jawaban dikirim **setelah penyamaran identitas** (nama, NIM, e-mail, telepon). Provider eksternal tetap menerima isi jawaban.

## OCR_VISION: foto halaman → teks

| Opsi | Bawaan repo | Alasan |
|---|---|---|
| Ollama lokal | `qwen2.5vl:7b` | foto tetap di server; baik untuk tulisan tangan dibanding mesin OCR cetak |
| Groq | `meta-llama/llama-4-scout-17b-16e-instruct` | tulisan tangan jauh lebih baik dari RapidOCR; gambar diperkecil ke 1600 px sebelum dikirim |

**Foto dikirim apa adanya ke provider eksternal; identitas di kertas tidak dapat disamarkan.** Akurasi OCR tulisan tangan belum diukur (NOT TESTED, dataset `data-uji/ocr/` tidak ada di repo ini).

## EMBEDDING: pencarian bukti

| Opsi | Bawaan repo | Alasan |
|---|---|---|
| Ollama lokal | `nomic-embed-text` (768 dimensi) | cocok dengan kolom pgvector 768; ringan |

Hanya Ollama: dimensi vektor terikat pada skema database. Model lain harus berdimensi 768 atau butuh migrasi.

## Cara memilih

1. Mulai dari Ollama lokal bila server punya sumber daya: privasi paling kuat.
2. Pakai Groq/Gemini hanya sebagai keputusan eksplisit admin, setelah kunci dipasang di env dan peringatan privasi dibaca.
3. Setelah mengganti model, jalankan `scripts/eval_ai_accuracy.py` pada data uji (lihat `AI_COST_OPTIMIZATION.md`/laporan sesi) sebelum dipakai dosen.
