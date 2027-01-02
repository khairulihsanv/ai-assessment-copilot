/*
 * Panduan steps for the landing page. Button and menu names are copied from the app itself
 * (sidebar, dialogs, forms), so a reader can find them on the real screen.
 * x/y place the highlighted button on the sample screen, in percent of its content area.
 */

export type GuideStep = {
  title: string;
  hint: string;
  /** Sidebar item that is active on the sample screen. */
  nav: string;
  crumb: string;
  screen: string;
  target: string;
  x: number;
  y: number;
  rows: string[];
  caption: string;
};

export type GuideRole = { id: string; label: string; nav: string[]; steps: GuideStep[] };

const DOSEN_NAV = ["Beranda", "Kelas", "Tugas", "Koreksi", "Rubrik"];

export const GUIDE: GuideRole[] = [
  {
    id: "dosen",
    label: "Dosen",
    nav: DOSEN_NAV,
    steps: [
      {
        title: "Buat kelas",
        hint: "Kode gabung dibuat otomatis",
        nav: "Kelas",
        crumb: "Kelas",
        screen: "Kelas",
        target: "Buat Kelas Baru",
        x: 62,
        y: 4,
        rows: [
          "Basis Data A, 38 mahasiswa",
          "Algoritma B, 41 mahasiswa",
          "Statistika, 29 mahasiswa",
        ],
        caption:
          "Klik “Buat Kelas Baru”, isi nama mata kuliah, lalu bagikan kode gabung ke mahasiswa.",
      },
      {
        title: "Susun rubrik",
        hint: "Kriteria, bobot, kunci jawaban",
        nav: "Rubrik",
        crumb: "Rubrik / Basis Data A",
        screen: "Rubrik normalisasi",
        target: "Tambah Kriteria Penilaian",
        x: 52,
        y: 80,
        rows: [
          "Ketepatan konsep, bobot 40",
          "Contoh tabel, bobot 35",
          "Kerapian penulisan, bobot 25",
        ],
        caption:
          "Klik “Tambah Kriteria Penilaian” untuk setiap kriteria, isi bobot dan kunci jawabannya. Draf AI menilai berdasarkan rubrik ini.",
      },
      {
        title: "Terbitkan tugas",
        hint: "Tenggat dan format jawaban",
        nav: "Tugas",
        crumb: "Kelas / Basis Data A / Tugas baru",
        screen: "Tugas 3: Normalisasi",
        target: "Terbitkan tugas",
        x: 64,
        y: 80,
        rows: [
          "Tenggat 20 Desember, 23.59",
          "Jawaban: tulis, PDF, DOCX, PPTX, foto",
          "Rubrik normalisasi",
        ],
        caption:
          "Isi judul, tenggat, dan rubrik, lalu klik “Terbitkan tugas”. Mahasiswa di kelas itu langsung melihatnya.",
      },
      {
        title: "Tinjau draf AI",
        hint: "Skor saran dan kutipan bukti",
        nav: "Koreksi",
        crumb: "Koreksi / Tugas 3",
        screen: "Jawaban Rani S.",
        target: "Jalankan AI",
        x: 70,
        y: 4,
        rows: ["Ketepatan konsep, draf 32/40", "Contoh tabel, draf 28/35", "Kerapian, draf 20/25"],
        caption:
          "Klik “Jalankan AI”. Periksa setiap skor saran beserta kutipannya dari jawaban, ubah bila perlu.",
      },
      {
        title: "Rilis nilai",
        hint: "Baru terlihat oleh mahasiswa",
        nav: "Koreksi",
        crumb: "Koreksi / Tugas 3",
        screen: "Jawaban Rani S.",
        target: "Rilis nilai ke mahasiswa",
        x: 48,
        y: 80,
        rows: ["Ketepatan konsep, 35/40", "Contoh tabel, 28/35", "Kerapian, 22/25"],
        caption:
          "Setelah yakin, klik “Rilis nilai ke mahasiswa”. Mahasiswa hanya melihat nilai yang Anda rilis.",
      },
    ],
  },
  {
    id: "mahasiswa",
    label: "Mahasiswa",
    nav: ["Beranda", "Kelas", "Tugas", "Nilai"],
    steps: [
      {
        title: "Gabung kelas",
        hint: "Pakai kode dari dosen",
        nav: "Kelas",
        crumb: "Kelas",
        screen: "Kelas",
        target: "Gabung",
        x: 78,
        y: 4,
        rows: ["Gabung kelas baru: isi kode dari dosen", "Belum ada kelas lain"],
        caption:
          "Isi kode dari dosen di kolom “Gabung kelas baru”, lalu klik “Gabung”. Kelas langsung muncul di daftar.",
      },
      {
        title: "Buka tugas",
        hint: "Status dan tenggat terlihat",
        nav: "Beranda",
        crumb: "Beranda",
        screen: "Tugas Anda",
        target: "Kumpulkan",
        x: 74,
        y: 26,
        rows: ["Normalisasi, tenggat 20 Desember", "Query join, terkumpul", "ERD, sudah dinilai"],
        caption:
          "Di beranda, setiap tugas punya status: belum dikumpulkan, terkumpul, atau sudah dinilai.",
      },
      {
        title: "Kumpulkan jawaban",
        hint: "Tulis, PDF, DOCX, PPTX, atau foto",
        nav: "Tugas",
        crumb: "Tugas / Normalisasi",
        screen: "Kumpulkan Jawaban Tugas",
        target: "Kumpulkan Tugas",
        x: 64,
        y: 80,
        rows: ["Tulis jawaban", "Unggah dokumen (PDF, DOCX, atau PPTX)", "Foto jawaban"],
        caption:
          "Pilih cara mengumpulkan. Untuk “Foto jawaban”, foto tiap halaman lalu periksa teks hasil bacaannya.",
      },
      {
        title: "Lihat nilai",
        hint: "Setelah dosen merilis",
        nav: "Nilai",
        crumb: "Nilai",
        screen: "Nilai",
        target: "Nilai akhir",
        x: 72,
        y: 26,
        rows: ["ERD, 86 dari 100", "Query join, menunggu dosen", "Normalisasi, menunggu dosen"],
        caption: "Nilai muncul setelah dosen merilisnya, lengkap dengan umpan balik per kriteria.",
      },
    ],
  },
  {
    id: "admin",
    label: "Admin sistem",
    nav: ["Beranda", "Pengaturan AI", "Pengaturan"],
    steps: [
      {
        title: "Buka Pengaturan AI",
        hint: "Khusus akun admin",
        nav: "Pengaturan AI",
        crumb: "Pengaturan AI",
        screen: "Pengaturan AI",
        target: "Pengaturan AI",
        x: 66,
        y: 4,
        rows: ["Penilaian", "Baca tulisan (OCR)", "Embedding"],
        caption:
          "Masuk dengan akun admin, lalu buka “Pengaturan AI”. Akun admin dibuat lewat server, bukan form daftar.",
      },
      {
        title: "Pilih model",
        hint: "Per kegunaan",
        nav: "Pengaturan AI",
        crumb: "Pengaturan AI / Penilaian",
        screen: "Model penilaian",
        target: "Simpan",
        x: 80,
        y: 80,
        rows: ["Penyedia: server sendiri", "Model yang dipakai", "Batas token per permintaan"],
        caption:
          "Atur penyedia dan model untuk tiap kegunaan, lalu klik “Simpan”. Perubahan berlaku tanpa restart dan tercatat di riwayat.",
      },
      {
        title: "Tes koneksi",
        hint: "Latensi dan pesan error",
        nav: "Pengaturan AI",
        crumb: "Pengaturan AI / Penilaian",
        screen: "Model penilaian",
        target: "Tes koneksi",
        x: 66,
        y: 80,
        rows: ["Status: belum dites", "Latensi", "Pesan error"],
        caption: "Klik “Tes koneksi” untuk memastikan model menjawab sebelum dosen memakainya.",
      },
      {
        title: "Pantau pemakaian",
        hint: "Token per kegunaan",
        nav: "Pengaturan AI",
        crumb: "Pengaturan AI / Pemakaian",
        screen: "Pemakaian",
        target: "Perkiraan biaya",
        x: 70,
        y: 4,
        rows: [
          "Penilaian: token input dan output",
          "OCR: token input dan output",
          "Embedding: jumlah panggilan",
        ],
        caption:
          "Lihat jumlah panggilan, yang gagal, dan token per kegunaan dan model untuk memperkirakan biaya.",
      },
    ],
  },
];
