const SECTION_LABELS: Record<string, string> = {
  dashboard: "Beranda",
  classes: "Kelas",
  assignments: "Tugas",
  grading: "Koreksi",
  rubrics: "Rubrik",
  analytics: "Analitik",
  grades: "Nilai",
  settings: "Pengaturan",
  admin: "Administrasi",
  copilot: "Copilot",
  docs: "Dokumen",
};

type Crumb = { label: string; href?: string };

/** Breadcrumb from the URL alone; ids are never shown, only what the page is. */
export function breadcrumbFor(pathname: string): Crumb[] {
  const path = pathname.split("/").filter(Boolean);
  const [section = "dashboard", classId, sub, assignmentId, leaf] = path;
  const crumbs: Crumb[] = [
    { label: SECTION_LABELS[section] ?? "Ruang kerja", href: `/${section}` },
  ];

  if (section === "admin") {
    crumbs[0] = { label: "Administrasi" };
    if (classId === "ai") crumbs.push({ label: "Pengaturan AI" });
  } else if (section === "classes" && classId) {
    crumbs.push({ label: "Detail kelas", href: `/classes/${classId}` });
    if (sub === "rubrics") crumbs.push({ label: "Rubrik kelas" });
    if (sub === "assignments" && assignmentId === "new") crumbs.push({ label: "Tugas baru" });
    else if (sub === "assignments" && assignmentId) {
      const taskHref = `/classes/${classId}/assignments/${assignmentId}`;
      crumbs.push({ label: "Tugas", href: taskHref });
      if (leaf === "submissions") crumbs.push({ label: "Tinjau jawaban" });
      if (leaf === "result") crumbs.push({ label: "Hasil" });
    }
  }
  // The last crumb is the current page and is not a link.
  return crumbs.map((crumb, index) =>
    index === crumbs.length - 1 ? { label: crumb.label } : crumb,
  );
}
