# Arsitektur OCR lembar jawaban

Status akurasi: **belum diukur pada tulisan tangan sungguhan** (lihat [OCR_EVALUATION.md](OCR_EVALUATION.md)).
Dokumen ini menjelaskan alurnya, bukan seberapa akurat alur itu.

## Alur

```
foto / PDF dari mahasiswa
        │
        ▼
 validasi berkas (format, ukuran, jumlah halaman)
        │
        ▼
 CEK KUALITAS (OCR_QUALITY_CHECK, bawaan aktif)  ── terlalu kecil / gelap / buram ──► status FAILED, retake=true,
        │ lolos                                                                          pesan khusus ("foto ulang ..."),
        ▼                                                                                0 token, gambar tidak disimpan
 PREPROCESSING OPSIONAL (OCR_PREPROCESS, bawaan KOSONG = tidak ada langkah)
   deskew · clahe · perspective · orient
        │
        ▼
 RapidOCR (lokal, tanpa token) ──► teks + keyakinan 0–1
        │
        ├─ OCR_ENGINE=rapidocr ─────────────────────────────► selesai
        ├─ OCR_ENGINE=auto: keyakinan < OCR_VISION_MIN_CONFIDENCE (0,85) atau gagal ─► model vision
        └─ OCR_ENGINE=vision ──────────────────────────────► model vision langsung
                                                                (gagal → RapidOCR, bukan halaman kosong)
        │
        ▼
 simpan gambar halaman + FAKTA HALAMAN yang ditandatangani server (engine, keyakinan, token, hash teks)
        │
        ▼
 mahasiswa memeriksa/mengoreksi per halaman; layar menampilkan pembagian per nomor soal beserta masalahnya
        │
        ▼
 kumpul: server memverifikasi tanda tangan → simpan per halaman
   engine, ocrConfidence, ocrTokens, editRatio, studentEdited
        │
        ▼
 draf AI membaca TEKS terkonfirmasi (bukan gambar) ──► kriteria yang berkaitan dengan halaman bermasalah
                                                       diberi "perlu dicek"; skor tidak diganti/dikarang
        │
        ▼
 dosen: gambar asli di samping teks, lencana engine/keyakinan/koreksi, halaman bermasalah disorot
```

## Kapan tiap engine dipakai

| Engine | Dipakai saat | Token | Catatan |
|---|---|---|---|
| `pdf-text` | PDF punya lapisan teks | 0 | halaman gambar di PDF yang sama tetap lewat RapidOCR/vision |
| `rapidocr` | selalu dulu (`auto`/`rapidocr`) | 0 | dilatih untuk cetak; tulisan tangan sering berantakan |
| `vision:<model>` | `auto`: keyakinan < 0,85 atau gagal; `vision`: semua halaman | dibayar **sekali per halaman**, saat scan | gambar diperkecil ke sisi terpanjang 1600 px; model vision tidak memberi keyakinan, disimpan 0 dan dibaca sebagai "tidak diketahui", bukan "rendah" |

Biaya token: dihitung per halaman dari respons provider dan disimpan di `submission_pages.ocrTokens` dan tabel
`ai_usage` (hanya hitungan, tanpa isi). Draf AI sesudahnya membaca teks sehingga tidak mengulang biaya gambar.
Rata-rata token per halaman **belum diukur**; skrip evaluasi melaporkannya per konfigurasi. Foto yang gagal cek kualitas
tidak memakai token sama sekali.

## Preprocessing (semua bawaan MATI)

`OCR_PREPROCESS` berisi daftar dipisah koma. Langkah dijalankan dalam urutan tetap.

| Langkah | Fungsi | Risiko |
|---|---|---|
| (EXIF) | rotasi dari metadata kamera | sudah ada sebelum sesi ini |
| `deskew` | luruskan kemiringan ≤ 15° (sudut dari kotak minimum piksel teks) | kertas bergaris/tabel bisa salah dibaca sebagai miring |
| `clahe` | ratakan kontras lokal | bisa menaikkan derau pada foto yang sudah bagus |
| `perspective` | luruskan lembar dari 4 sudut (hanya bila terdeteksi 40–98% area) | salah potong bila latar mirip kertas |
| `orient` | coba 180°/90°/270° bila keyakinan rendah; dipakai hanya bila lebih baik ≥ 0,10 | sampai 3 pembacaan RapidOCR tambahan per halaman bermasalah |

**Aturan keputusan:** langkah yang tidak menurunkan CER/WER pada dataset nyata tidak boleh jadi bawaan. Karena
belum ada angka, tidak ada langkah yang aktif bawaan. Pengaruh tiap langkah diukur `scripts/eval_ocr.py` (konfigurasi dengan
dan tanpa `deskew,clahe,perspective`; `orient` perlu dijalankan terpisah dengan `OCR_PREPROCESS=orient`).

## Cek kualitas sebelum OCR

Berjalan pada gambar yang sudah divalidasi, sebelum RapidOCR dan sebelum token vision:

| Masalah | Kriteria (env) | Pesan ke mahasiswa |
|---|---|---|
| terlalu kecil | sisi terpendek < `OCR_MIN_SIDE_PX` (400) | dekatkan kamera / resolusi lebih tinggi |
| terlalu gelap | rata-rata kecerahan < `OCR_MIN_BRIGHTNESS` (40) | cari cahaya lebih terang |
| buram | ketajaman (variansi Laplacian pada salinan ≤ 1000 px) < `OCR_MIN_SHARPNESS` (12); dilewati bila kontras < 8 supaya kertas kosong tidak dituduh buram | tahan ponsel stabil, fokus |

**Ambang ini konservatif tetapi BELUM divalidasi pada foto sungguhan.** Bila terlalu ketat/longgar, ubah lewat env;
`OCR_QUALITY_CHECK=false` mematikan seluruh cek. Mahasiswa tetap boleh mengetik halaman itu manual.

## Struktur soal

`services/question_segmenter.py` membaca teks (bukan gambar): `Soal 2` / `No. 2` selalu memulai soal baru; `2.` atau `2)`
hanya bila melanjutkan urutan (berikutnya, maksimal loncat 2); `a.` `b.` sub-soal; `2a.` sub-soal nomor 2.
Urutan dipertahankan dan ditampilkan ke mahasiswa. Dilaporkan, tidak diperbaiki diam-diam:
halaman kosong, nomor ganda, nomor hilang, jawaban kosong, teks sebelum nomor pertama.
Batas: daftar bernomor di dalam satu jawaban yang kebetulan berurutan (mis. "1. ... 2. ...") bisa terbaca sebagai soal baru.

**Soal → kriteria hanya dari isian dosen** (`rubric_criteria.questionRefs`, opsional, mis. `1, 2a`). Sistem tidak menebak.

## Fakta halaman dan anti-pemalsuan

Mahasiswa membawa hasil OCR dari langkah pratinjau ke langkah kumpul. Agar engine, keyakinan, dan "sudah dikoreksi"
tidak bisa diubah dari browser, server menandatangani (HMAC, terikat ke mahasiswa + tugas + nomor halaman) paket
`engine, confidence, tokens, status, hash(teks OCR asli)` saat pratinjau dan memverifikasinya saat kumpul. Tanda tangan
salah atau hilang → kolom disimpan `NULL` ("tidak diketahui"). `editRatio` dihitung hanya bila teks asli yang dikirim cocok
dengan hash; bila tidak, `NULL`, bukan 0.

## Draf AI dan halaman sulit dibaca

Halaman "tidak andal" = keyakinan RapidOCR < 0,85, ada penanda `[tidak terbaca]`, atau OCR gagal. Halaman yang banyak
dikoreksi mahasiswa (≥ 25% berubah) hanya disorot untuk dosen, tidak membuat skor tidak andal (koreksi mahasiswa terlihat,
bukan kerusakan).

- Kriteria dengan `questionRefs` ditandai `needsReview` hanya bila nomor soalnya ada di halaman tidak andal.
- Kriteria tanpa `questionRefs`: tidak diketahui apakah terdampak, jadi **semua** kriteria ditandai, dengan alasan tertulis.
- Skor dari model tidak diubah dan tidak diganti angka baru; catatan ditambahkan ke alasan dan ringkasannya disimpan di
  `evaluatorConfig.ocrReview`. Dosen yang memutuskan.

## Konfigurasi

| Env | Bawaan | Arti |
|---|---|---|
| `OCR_ENGINE` | `auto` | `rapidocr` / `vision` / `auto` |
| `OCR_VISION_PROVIDER` | `none` | `groq` / `ollama` (bisa diubah di `/admin/ai`) |
| `OCR_VISION_MIN_CONFIDENCE` | 0,85 | ambang `auto` dan penanda "keyakinan rendah" |
| `OCR_VISION_MAX_SIDE` | 1600 | sisi terpanjang gambar ke model vision |
| `OCR_PREPROCESS` | kosong | `deskew,clahe,perspective,orient` |
| `OCR_QUALITY_CHECK` | `true` | cek kualitas sebelum OCR |
| `OCR_MIN_SIDE_PX` / `OCR_MIN_BRIGHTNESS` / `OCR_MIN_SHARPNESS` | 400 / 40 / 12 | ambang cek kualitas |

Migrasi `a7b8c9d0e1f2` hanya menambah kolom nullable (`submission_pages.engine/ocrConfidence/ocrTokens/editRatio/studentEdited`,
`rubric_criteria.questionRefs`). Pengumpulan lama berisi `NULL` dan ditampilkan "asal pembacaan tidak tercatat".
