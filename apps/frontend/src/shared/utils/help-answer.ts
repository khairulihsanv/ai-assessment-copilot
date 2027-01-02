/*
 * Asisten Dexa: answers "how do I use Dexa" questions from the static guide, in the browser.
 * The order of the rules is the privacy rule: grade questions and account questions are caught by
 * these word lists before anything else, so they never reach a guide answer (or, later, a model).
 * The assistant never sees user data.
 */

export type HelpAnswer =
  | { kind: "grade"; text: string }
  | { kind: "account"; text: string }
  | { kind: "guide"; text: string; source: string }
  | { kind: "unknown"; text: string };

type GuideEntry = { keywords: string[]; text: string; source: string };

export const GRADE_REPLY =
  "Pertanyaan tentang nilai hanya bisa dijawab oleh dosen pengampu. Silakan hubungi dosen pengampu mata kuliah Anda.";

const ACCOUNT_REPLY =
  "Masalah akun perlu dicek admin sistem. Hubungi admin lewat tombol di bawah, pesannya sudah terisi.";

const UNKNOWN_REPLY = "Belum ada di panduan. Admin sistem bisa membantu.";

const GRADE_WORDS = ["nilai", "skor", "grade", "banding", "keberatan"];
const ACCOUNT_WORDS = [
  "sandi",
  "password",
  "akun",
  "login",
  "log in",
  "tidak bisa masuk",
  "gagal masuk",
  "terkunci",
  "email",
  "error",
];

// Kept short and literal: every answer names a button or menu exactly as the app shows it.
const GUIDE: GuideEntry[] = [
  {
    keywords: ["gabung", "kode", "join"],
    text: "Di menu Kelas, isi kode dari dosen di kolom “Gabung kelas baru”, lalu klik “Gabung”. Kelas langsung muncul di daftar Anda.",
    source: "Panduan › Mahasiswa › Gabung kelas",
  },
  {
    keywords: ["scan", "foto", "kamera", "tulisan tangan"],
    text: "Di halaman tugas pilih “Foto jawaban”, foto tiap halaman, lalu periksa teks hasil bacaannya sebelum mengumpulkan. Teks yang Anda periksa itulah yang dinilai.",
    source: "Panduan › Mahasiswa › Kumpulkan jawaban",
  },
  {
    keywords: ["upload", "unggah", "format", "pdf", "docx", "file", "kumpul"],
    text: "Ikuti format yang diminta dosen. Anda bisa mengetik jawaban, memotret lembar jawaban, atau mengunggah dokumen (PDF, DOCX, PPTX). Lalu klik “Kumpulkan Tugas”.",
    source: "Panduan › Mahasiswa › Kumpulkan jawaban",
  },
  {
    keywords: ["draf", "ai", "otomatis", "jalankan"],
    text: "Draf AI adalah saran skor per kriteria lengkap dengan kutipan dari jawaban. Dosen menjalankannya lewat “Jalankan AI”, memeriksa tiap saran, lalu merilis nilai.",
    source: "Panduan › Dosen › Tinjau draf AI",
  },
  {
    keywords: ["tenggat", "deadline", "terlambat", "telat"],
    text: "Tenggat tertera di halaman tugas. Setelah lewat, pengumpulan hanya bisa jika dosen mengizinkan pengumpulan terlambat.",
    source: "Panduan › Mahasiswa › Buka tugas",
  },
  {
    keywords: ["rubrik", "kriteria", "bobot"],
    text: "Rubrik berisi kriteria, bobot, dan kunci jawaban. Dosen menyusunnya di menu Rubrik dengan “Tambah Kriteria Penilaian”.",
    source: "Panduan › Dosen › Susun rubrik",
  },
  {
    keywords: ["kelas baru", "buat kelas", "bikin kelas"],
    text: "Di menu Kelas klik “Buat Kelas Baru”, isi nama mata kuliah, lalu bagikan kode gabung yang muncul ke mahasiswa.",
    source: "Panduan › Dosen › Buat kelas",
  },
  {
    keywords: ["model", "provider", "token", "koneksi"],
    text: "Admin sistem mengatur model per kegunaan di menu Pengaturan AI, lalu mengeceknya dengan “Tes koneksi”.",
    source: "Panduan › Admin sistem › Pilih model",
  },
];

// A word matches at the start of a word, so "kumpul" finds "kumpulkan" but "ai" does not find "pakai".
const includesAny = (text: string, words: string[]) =>
  words.some((w) => new RegExp(`(^|[^a-z0-9])${w}`).test(text));

export function answerHelpQuestion(question: string): HelpAnswer {
  const q = question.toLowerCase();
  if (includesAny(q, GRADE_WORDS)) return { kind: "grade", text: GRADE_REPLY };
  if (includesAny(q, ACCOUNT_WORDS)) return { kind: "account", text: ACCOUNT_REPLY };
  const hit = GUIDE.find((entry) => includesAny(q, entry.keywords));
  if (hit) return { kind: "guide", text: hit.text, source: hit.source };
  return { kind: "unknown", text: UNKNOWN_REPLY };
}
