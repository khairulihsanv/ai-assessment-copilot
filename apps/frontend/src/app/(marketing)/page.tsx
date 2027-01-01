import Link from "next/link";
import { Brand } from "@/components/brand";
import { DexaAssistant, type SupportContact } from "@/components/landing/dexa-assistant";
import { GuidePanel } from "@/components/landing/guide-panel";
import { RolePreviews } from "@/components/role-previews";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/shared/utils";
import "./landing.css";

/*
 * Landing: what Dexa is (hero), how to use it per role (panduan) and short answers (FAQ),
 * with Asisten Dexa in the corner. Server-rendered; the guide, previews and assistant are
 * client islands, and none calls the server.
 */

const FAQ = [
  {
    q: "Apakah AI yang memberi nilai?",
    a: "Tidak. AI hanya membuat draf. Nilai resmi selalu dari dosen setelah dosen memeriksa dan merilisnya.",
  },
  {
    q: "Format jawaban apa yang diterima?",
    a: "Dosen menentukan format tugas. Pilihannya meliputi teks langsung, foto lembar jawaban, dan dokumen PDF, DOCX, atau PPTX.",
  },
  {
    q: "Kalau draf AI gagal?",
    a: "Tidak ada skor pengganti. Dosen menilai secara manual seperti biasa.",
  },
  {
    q: "Siapa yang bisa melihat nilai saya?",
    a: "Anda dan dosen pengampu. Nilai baru terlihat oleh Anda setelah dosen merilisnya.",
  },
];

/* Support contacts come from server env (SUPPORT_WHATSAPP, SUPPORT_EMAIL), never from code.
 * Read at build time: changing them needs a redeploy. Unset means the assistant shows no button. */
function supportContact(): SupportContact {
  const whatsapp = process.env.SUPPORT_WHATSAPP?.replace(/\D/g, "") || undefined;
  const email = process.env.SUPPORT_EMAIL?.trim() || undefined;
  return { whatsapp, email: email?.includes("@") ? email : undefined };
}

export default function LandingPage() {
  return (
    <div className="landing flex min-h-dvh flex-col bg-background text-foreground">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3 sm:px-8">
          <Link href="/" aria-label="Dexa Assessment, beranda" className="rounded-lg">
            <Brand size={34} />
          </Link>
          <nav aria-label="Utama" className="hidden flex-1 gap-1 sm:flex">
            <a href="#panduan" className="landing-navlink">
              Panduan
            </a>
            <a href="#pertanyaan-umum" className="landing-navlink">
              Pertanyaan umum
            </a>
          </nav>
          <Link href="/login" className={cn(buttonVariants(), "ml-auto min-h-11 px-5")}>
            Masuk
          </Link>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
        <section className="mx-auto grid max-w-6xl items-center gap-12 px-5 pt-16 pb-10 sm:px-8 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:pt-20">
          <div>
            <h1 className="landing-hero font-display font-bold">
              <span className="block">Draf penilaian dari AI.</span>
              <span className="block">Keputusan nilai dari dosen.</span>
            </h1>
            <p className="mt-5 max-w-xl text-lead leading-relaxed text-muted-foreground">
              Dexa membaca jawaban mahasiswa, menyarankan skor per kriteria rubrik lengkap dengan
              kutipan buktinya, lalu menunggu dosen memeriksa, mengubah, dan merilis nilai.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href="/login" className={cn(buttonVariants({ size: "lg" }), "min-h-12 px-6")}>
                Masuk ke Dexa
              </Link>
              <a
                href="#panduan"
                className={cn(buttonVariants({ variant: "outline", size: "lg" }), "min-h-12 px-6")}
              >
                Lihat panduan
              </a>
            </div>
          </div>
          <CriterionExample />
        </section>

        <section
          id="panduan"
          aria-labelledby="panduan-judul"
          className="mx-auto max-w-6xl scroll-mt-4 px-5 pt-10 pb-16 sm:px-8"
        >
          <h2 id="panduan-judul" className="font-heading text-page font-bold">
            Panduan pemakaian
          </h2>
          <p className="mt-2 mb-6 text-body text-muted-foreground">
            Pilih peran Anda. Setiap langkah menunjukkan tombol yang perlu diklik di Dexa.
          </p>
          <GuidePanel />
          <div className="mx-auto mt-8 max-w-md">
            <RolePreviews />
          </div>
        </section>

        <section
          id="pertanyaan-umum"
          aria-labelledby="faq-judul"
          className="scroll-mt-4 border-t border-border bg-card"
        >
          <div className="mx-auto max-w-6xl px-5 pt-12 pb-36 sm:px-8">
            <h2 id="faq-judul" className="mb-5 font-heading text-page font-bold">
              Pertanyaan umum
            </h2>
            <dl className="grid gap-4 sm:grid-cols-2">
              {FAQ.map((item) => (
                <div key={item.q} className="rounded-xl border border-border p-5">
                  <dt className="font-semibold">{item.q}</dt>
                  <dd className="mt-1.5 leading-relaxed text-muted-foreground">{item.a}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-6 text-small text-muted-foreground">
              Pertanyaan lain soal cara pakai? Tanyakan ke Asisten Dexa di pojok kanan bawah.
            </p>
          </div>
        </section>
      </main>

      <DexaAssistant contact={supportContact()} />
    </div>
  );
}

/** One rubric criterion, showing the two states Dexa always keeps apart. */
function CriterionExample() {
  return (
    <figure className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="font-semibold">Kriteria: ketepatan konsep</span>
          <span className="rounded-full border border-dashed border-draft-border bg-draft-bg px-2.5 py-1 text-small text-draft-fg">
            Draf AI <span className="tabular-nums">32/40</span>
          </span>
        </div>
        <blockquote className="rounded-lg bg-muted px-3 py-2.5 text-small leading-relaxed">
          “…tabel dipecah sampai tidak ada ketergantungan transitif…”
          <footer className="mt-1 text-muted-foreground">Kutipan dari jawaban, halaman 2</footer>
        </blockquote>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-small text-muted-foreground">Keputusan dosen</span>
          <span className="rounded-full bg-primary px-2.5 py-1 text-small text-primary-foreground">
            Dirilis <span className="tabular-nums">35/40</span>
          </span>
        </div>
      </div>
      <figcaption className="text-small text-muted-foreground">
        Amber putus-putus selalu berarti saran AI. Hijau padat selalu berarti nilai yang dirilis
        dosen.
      </figcaption>
    </figure>
  );
}
