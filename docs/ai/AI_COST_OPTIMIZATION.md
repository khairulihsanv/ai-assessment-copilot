# Penghematan token dan biaya

Angka di bawah adalah **konstanta yang ada di kode** atau batas konfigurasi, bukan hasil pengukuran. Penghematan nyata
(persen token yang berkurang pada data sungguhan) **belum diukur** (NOT TESTED): tidak ada model tersedia di sandbox dan
`data-uji/` tidak ada di repo. Halaman `/admin/ai` kini mencatat token per use case dan model sehingga pengukuran bisa dilakukan setelah dipakai.

| Penghemat | Cara kerja | Angka di kode |
|---|---|---|
| Penyamaran + pembersihan laporan | sampul, kata pengantar, daftar isi, daftar pustaka, dan header halaman berulang dibuang sebelum dinilai (`CLEAN_REPORT_BOILERPLATE`) | bagian ini tidak mengandung bukti rubrik |
| Pengambilan bukti per kriteria | hanya kutipan paling relevan per kriteria yang dikirim, bukan seluruh jawaban (`EVIDENCE_TOP_K` = 3) | maks. 3 bukti per kriteria |
| Anggaran prompt | prompt dibatasi per provider; Groq ±5000 token, Ollama = `num_ctx` dikurangi cadangan jawaban (600 + 350 per kriteria, min. 1500) | `GROQ_DEFAULT_PROMPT_TOKENS = 5000` |
| Baca bertahap | jawaban panjang dibaca dalam beberapa putaran dalam anggaran, dengan jeda mengikuti kuota per menit | `LLM_MAX_READ_PASSES` = 8; Groq gratis 8000 token/menit |
| Reasoning effort | model penalar Groq memakai `low` | `GROQ_REASONING_EFFORT=low`; dapat diubah per use case dari halaman admin |
| Suhu 0 + seed tetap | draf berulang tidak perlu dibuat ulang untuk jawaban yang sama | `LLM_TEMPERATURE=0`, `LLM_SEED=42` |
| OCR vision sekali per halaman | foto dibaca saat mahasiswa memindai; sesudahnya draf membaca teks, bukan gambar; gambar diperkecil | sisi terpanjang 1600 px |
| OCR campuran (`auto`) | RapidOCR lokal dulu; hanya halaman berkeyakinan rendah ke model vision | ambang 0,85 |
| Embedding batch | teks dikirim per 64, dipotong 4000 karakter | `EMBED_BATCH_SIZE = 64` |
| Tanpa ulang berlebihan | timeout Ollama tidak diulang; 429 dengan Retry-After ditunggu maks. 60 detik | `LLM_MAX_RETRIES` bawaan 1 |

## Memantau biaya

Halaman `/admin/ai` → "Pemakaian 30 hari terakhir": panggilan, gagal, token input/output per use case dan model. Isi tarif per 1 juta token
(satuan bebas) untuk melihat perkiraan biaya. Perkiraan memakai satu tarif per use case, jadi ganti tarif bila model diganti.
Token Ollama berasal dari hitungan model sendiri (tanpa biaya uang). Embedding hanya dihitung jumlah panggilannya.
