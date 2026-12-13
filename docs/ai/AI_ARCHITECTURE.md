# Arsitektur AI

Status: **PASS** = diverifikasi dengan perintah yang dijalankan, **NOT TESTED** = belum dijalankan, **BLOCKED** = butuh akses/data yang tidak ada.

Prinsip yang tidak berubah: AI hanya menyusun **draf**; nilai akhir selalu keputusan dosen. Model gagal → draf gagal,
tidak ada skor pengganti (NFR-04). Tidak ada fallback otomatis ke provider di luar server.

## Alur

```
Permintaan (draf / OCR / pencarian bukti)
        │
        ▼
 Pemilih use case ─────────►  ai/config.py : resolve(UseCase)
   GRADING | OCR_VISION | EMBEDDING            1. nilai bawaan dari environment (dibaca saat dipanggil)
        │                                       2. ditimpa baris `ai_settings` bila admin mengisinya
        │                                       3. cache 15 detik, dibuang saat admin menyimpan
        ▼
 Adapter provider  ai/providers/{ollama,groq,gemini}.py   (HTTP saja, tanpa keputusan)
        │
        ▼
 Validasi output   parse_json_object  →  apply_guards (evaluator_service)  →  simpan
        │
        ▼
 Catat pemakaian   ai_usage (angka saja: use case, provider, model, token, hasil, latensi)
```

| Use case | Provider yang boleh | Fungsi |
|---|---|---|
| `GRADING` | ollama, groq, gemini | JSON terstruktur: skor, alasan, kutipan bukti per kriteria |
| `OCR_VISION` | ollama, groq | foto halaman → teks (mahasiswa memeriksanya sebelum mengumpulkan) |
| `EMBEDDING` | ollama | teks → vektor 768 dimensi untuk pencarian bukti; nonaktif → mode leksikal |

Pengaturan per use case: provider, model, timeout, batas token prompt, ulang maksimal (backoff bertahap, dibatasi), reasoning effort
(hanya model Groq yang mendukung), aktif/nonaktif, model cadangan (opsional), tarif untuk perkiraan biaya.

## Modul

| Berkas | Peran |
|---|---|
| `services/ai/config.py` | `UseCase`, `AIConfig`, default env, override DB + cache, `key_installed()` |
| `services/ai/common.py` | `LLMUnavailableError`, `LLMResult`, `parse_json_object`, `status_error`, tipe vision |
| `services/ai/providers/*.py` | satu adapter per provider (chat, dan vision untuk ollama/groq) |
| `services/ai/usage.py` | catat dan ringkas pemakaian |
| `services/ai/admin.py` | validasi, simpan + audit, deskripsi halaman, tes koneksi |
| `services/llm_client.py` | `chat_json`: pilih config, ulang, model cadangan, catat pemakaian |
| `services/vision_ocr.py`, `embedding_service.py`, `evaluator_service.py` | memakai config yang sama |
| `routers/admin_ai.py` | API admin; `app/cli.py` membuat admin pertama |

Logika provider dipindah dari `llm_client.py` dan `vision_ocr.py` ke adapter; tidak ada duplikasi. `llm_client` tetap
mengekspor nama lama sehingga seluruh tes lama lulus tanpa diubah.

## Penyimpanan pengaturan

Migrasi `f6a7b8c9d0e1` (tidak destruktif): tabel `ai_settings` (kolom kosong = pakai env), `ai_settings_audit` (siapa, kapan, nilai lama → baru),
`ai_usage`, dan nilai `ADMIN` pada enum `Role`. Downgrade menghapus tiga tabel; nilai enum tetap (PostgreSQL tidak bisa menghapusnya).
**Kunci API tidak pernah disimpan di database**: halaman admin hanya menampilkan "kunci terpasang: ya/tidak". URL dasar provider
(Ollama, Groq, Gemini) juga tetap di env supaya admin tidak dapat mengarahkan server ke alamat sembarang.

## Admin

- Halaman `/admin/ai` hanya untuk role ADMIN; BFF `/api/admin/ai/*` dan backend `/admin/ai/*` memeriksa role sendiri-sendiri (backend dari database, bukan dari klaim token).
- Admin pertama dibuat dengan `python -m app.cli create-admin --email … --name …` (kata sandi lewat prompt atau `ADMIN_PASSWORD`, min. 12 karakter). Form register publik menolak role ADMIN.
- Tes koneksi memanggil model dengan prompt tetap yang kecil (tanpa data mahasiswa) dan menampilkan latensi atau pesan error (kunci disamarkan).
- Memilih provider eksternal ditolak bila kunci belum terpasang, dan UI menampilkan peringatan bahwa jawaban (sudah disamarkan) atau foto halaman (tidak bisa disamarkan) dikirim ke layanan luar.

## Aturan yang dijaga (dengan tes)

| Aturan | Bukti |
|---|---|
| Tidak ada fallback otomatis ke provider luar, walau kunci Groq/Gemini ada | `test_a_failing_provider_never_falls_back_to_an_external_one` PASS |
| Model cadangan hanya satu model lain dari provider yang sama, hanya bila diaktifkan | `test_fallback_uses_another_model_of_the_same_provider_only_when_enabled` PASS |
| Draf gagal → tidak ada skor pengganti; use case nonaktif → draf gagal dengan pesan jelas | `test_disabled_grading_fails_the_draft_with_a_clear_message` PASS |
| `PROMPT_VERSION` dan model dicatat di `evaluatorConfig` setiap EvaluationRun; keluaran divalidasi (skor dijepit, kutipan palsu dibuang) | `test_evaluation_records_prompt_version_provider_model_and_guards_output` PASS |
| Perubahan berlaku tanpa restart; cache dibuang saat simpan | `test_saved_override_applies_without_restart_and_is_audited`, `test_cache_holds_until_invalidated_or_expired` PASS |
| Hanya ADMIN; dosen, mahasiswa, anonim ditolak di semua endpoint | `test_admin_endpoints_refuse_anonymous_dosen_and_mahasiswa` PASS (6 endpoint x 3 peran) |
| Register publik tidak bisa membuat ADMIN | `test_public_register_cannot_create_an_admin` PASS |
| Audit: siapa, kapan, lama → baru | PASS |
| Nilai kunci tidak pernah muncul di respons | `test_settings_show_defaults_and_never_a_key_value` PASS |

## Keterbatasan

- Pemakaian token hanya tercatat untuk panggilan sejak migrasi ini; tidak ada data historis.
- Perkiraan biaya memakai satu tarif per use case untuk semua model use case itu (bukan per model).
- Embedding hanya mendukung Ollama (dimensi 768 terikat pada kolom pgvector); mengganti model embedding ke dimensi lain butuh migrasi dan embed ulang.
- Cache 15 detik per proses; dengan banyak worker, perubahan sampai ke worker lain paling lama 15 detik. Deploy saat ini satu worker.

## Future Enhancements (tidak dibangun)

Generate soal, chat assistant, dan insight analytics hanya dicatat di sini sebagai ide. Tidak ada kode, tabel, atau use case untuk ketiganya.
