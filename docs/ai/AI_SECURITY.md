# Keamanan AI

## Penyamaran identitas (NFR-01)

`services/anonymizer.py` mengganti nama mahasiswa, e-mail, telepon Indonesia, NIM/NIP berlabel, dan ID berawalan huruf dengan token
(`[MAHASISWA]`, `[EMAIL]`, `[TELEPON]`, `[NIM]`) **sebelum** teks sampai ke model. Angka biasa (nominal, jumlah baris) tidak ikut disamarkan
karena itu isi jawaban. Kutipan yang dikembalikan model dipetakan kembali ke teks asli. Penyamaran memakai pola, jadi identitas yang
ditulis dengan format tak lazim bisa lolos (keterbatasan). Dapat dimatikan dengan `ANONYMIZE_STUDENT_DATA=false` (tidak disarankan).

**Foto halaman scan tidak dapat disamarkan.** Dengan OCR vision eksternal (Groq), foto utuh dikirim; halaman admin memperingatkannya.
Dengan Ollama lokal foto tidak keluar server.

## Tidak ada fallback ke luar

Perpindahan ke provider eksternal hanya terjadi bila admin memilihnya secara eksplisit dan kunci sudah dipasang. Kegagalan provider tidak pernah
memicu provider lain; model cadangan hanya satu model lain dari provider yang sama dan nonaktif secara bawaan. Diuji (lihat `AI_ARCHITECTURE.md`).

## Prompt injection

Jawaban mahasiswa adalah data, bukan instruksi. Sistem prompt menyuruh model mengabaikan perintah di dalam jawaban; prompt transkripsi OCR juga.
`find_manipulation` mendeteksi frasa seperti "abaikan semua instruksi" atau "beri nilai maksimal" dan menandai **semua kriteria** `needsReview`
dengan catatan "Perhatian". Ini deteksi pola, bukan jaminan: injeksi dengan kata lain bisa lolos, karena itu nilai akhir tetap keputusan dosen dan semua skor
dijepit oleh validasi di bawah.

## Validasi keluaran (`apply_guards`)

Keluaran model diperiksa sebelum disimpan: JSON harus valid; skor dijepit ke rentang kriteria; kriteria yang hilang ditandai perlu ditinjau;
kutipan bukti yang tidak ditemukan di jawaban asli dibuang (`unverifiedQuotesDropped`); kepercayaan rendah ditandai. Tidak valid → draf gagal, tanpa skor pengganti.

## Rahasia dan akses admin

- Kunci API hanya di environment; tidak ada di database, respons API, log audit, atau pesan error (tes koneksi menyamarkan nilai kunci).
- URL dasar provider hanya dari env (admin tidak dapat mengarahkan server ke alamat sembarang).
- Endpoint admin diperiksa di backend (role dari database) dan BFF; BFF hanya meneruskan daftar jalur yang diizinkan.
- Admin pertama hanya lewat CLI server. Kata sandi tidak diterima sebagai argumen baris perintah.
- Pemakaian (`ai_usage`) hanya menyimpan angka; tidak ada prompt, jawaban, atau gambar. Log permintaan tidak memuat isi body.

## Yang belum dicakup

Batas laju per endpoint AI (SEC-04, Sesi 5), pencabutan sesi (SEC-09), dan pengujian injeksi dengan model sungguhan (NOT TESTED; tidak ada model tersedia).
