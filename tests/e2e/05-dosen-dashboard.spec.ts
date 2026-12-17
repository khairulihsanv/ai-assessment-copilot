import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { AssignmentStatus, PrismaClient, Role, SubmissionType } from "@prisma/client";
import { requireTestDatabaseUrl } from "../../apps/frontend/src/server/config/database-url";
import { FIXTURE_PASSWORD } from "../../scripts/e2e-seed";

test.describe("Dashboard dosen: alur dan isolasi tampilan", () => {
  let prisma: PrismaClient;
  const createdClasses: string[] = [];
  const createdUsers: string[] = [];
  let reviewPath = "";
  let newTaskPath = "";
  let openTaskTitle = "";
  const stamp = Date.now();
  // Akun khusus spec ini: batas login (10/menit per IP + email) tidak terpakai oleh spec lain.
  const teacherEmail = `ui-dosen-${stamp}@test.local`;
  const studentEmail = `ui-mhs-${stamp}@test.local`;
  const emptyTeacherEmail = `ui-empty-dosen-${stamp}@test.local`;
  const emptyStudentEmail = `ui-empty-student-${stamp}@test.local`;
  const authenticatedSessions = new Map<string, Awaited<ReturnType<BrowserContext["cookies"]>>>();

  async function login(page: Page, email = teacherEmail) {
    const cookies = authenticatedSessions.get(email);
    if (cookies) {
      // Reuse a real UI login for presentation tests without exhausting the login rate limit.
      await page.context().addCookies(cookies);
      await page.addInitScript(() => sessionStorage.setItem("dexa_session_active", "1"));
      await page.goto("/dashboard");
      await expect(page.locator("#main-content h1")).toBeVisible();
      return;
    }
    await page.goto("/login");
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(FIXTURE_PASSWORD);
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.locator("#main-content h1")).toBeVisible();
    authenticatedSessions.set(email, await page.context().cookies());
  }

  // Nilai token --foreground dan --card/--popover di globals.css (terang, gelap).
  const FOREGROUND = { light: "rgb(17, 17, 17)", dark: "rgb(237, 244, 239)" };
  const SURFACE = { light: "rgb(255, 255, 255)", dark: "rgb(25, 35, 30)" };

  const noOverflow = (page: Page) =>
    page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  test.beforeAll(async () => {
    const url = requireTestDatabaseUrl(process.env.TEST_DATABASE_URL);
    prisma = new PrismaClient({ datasources: { db: { url } } });
    const { passwordHash } = await prisma.user.findUniqueOrThrow({
      where: { email: "dosen_a@test.local" },
    });
    const ids: Record<string, string> = {};
    for (const [email, role, name] of [
      [teacherEmail, Role.DOSEN, "Dosen Tampilan"],
      [studentEmail, Role.MAHASISWA, "Sinta Maharani"],
      [emptyTeacherEmail, Role.DOSEN, "Pengguna Tanpa Data"],
      [emptyStudentEmail, Role.MAHASISWA, "Pengguna Tanpa Data"],
    ] as const) {
      const user = await prisma.user.create({ data: { email, role, name, passwordHash } });
      createdUsers.push(user.id);
      ids[email] = user.id;
    }
    const suffix = stamp.toString(36);
    for (const [index, className, studentName] of [
      [0, "Analisis dan Perancangan Sistem", "Nadia Putri"],
      [1, "Basis Data dan Manajemen Informasi", "Raka Pratama"],
    ] as const) {
      const cls = await prisma.class.create({
        data: {
          name: className,
          subject: index ? "Sistem Informasi · Kelas B" : "Rekayasa Perangkat Lunak · Kelas A",
          dosenId: ids[teacherEmail],
          enrollmentKey: `UI-${suffix}-${index}`,
        },
      });
      createdClasses.push(cls.id);
      const student = await prisma.user.create({
        data: {
          email: `dashboard-${suffix}-${index}@test.local`,
          name: studentName,
          role: Role.MAHASISWA,
          passwordHash,
        },
      });
      createdUsers.push(student.id);
      await prisma.enrollment.create({ data: { classId: cls.id, userId: student.id } });
      const assignment = await prisma.assignment.create({
        data: {
          title: index
            ? "Normalisasi dan Perancangan Basis Data"
            : "Analisis Kebutuhan Sistem Perpustakaan",
          instructions:
            "Uraikan analisis Anda dan sertakan alasan untuk setiap keputusan perancangan.",
          classId: cls.id,
          status: AssignmentStatus.PUBLISHED,
          submissionType: SubmissionType.TEXT,
          dueDate: new Date(Date.now() + 604800000),
        },
      });
      const submission = await prisma.submission.create({
        data: { assignmentId: assignment.id, userId: student.id },
      });
      const version = await prisma.submissionVersion.create({
        data: {
          submissionId: submission.id,
          versionNumber: 1,
          type: SubmissionType.TEXT,
          content:
            "Analisis kebutuhan sistem: pengelolaan koleksi, peminjaman, dan laporan transaksi.",
        },
      });
      await prisma.submission.update({
        where: { id: submission.id },
        data: { activeVersionId: version.id },
      });
      if (index === 0) {
        reviewPath = `/classes/${cls.id}/assignments/${assignment.id}/submissions/${submission.id}`;
        newTaskPath = `/classes/${cls.id}/assignments/new`;
        openTaskTitle = assignment.title;
        // Mahasiswa fixture terdaftar di kelas ini tetapi belum mengumpulkan.
        await prisma.enrollment.create({ data: { classId: cls.id, userId: ids[studentEmail] } });
      }
    }
  });

  test.afterAll(async () => {
    if (!prisma) return;
    try {
      await prisma.class.deleteMany({ where: { id: { in: createdClasses } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
    } finally {
      await prisma.$disconnect();
    }
  });

  test("antrean perlu dinilai membawa dosen ke review jawaban dalam satu klik", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page);
    const dashboard = page.locator("[data-dosen-dashboard]");
    await expect(dashboard.getByRole("heading", { name: "Perlu dinilai" })).toBeVisible();
    const queue = dashboard.getByRole("table");
    await expect(queue.getByRole("columnheader")).toHaveText([
      "Mahasiswa",
      "Tugas",
      "Masuk",
      "Draf",
      "Aksi",
    ]);
    await expect(queue.getByRole("row", { name: /Nadia Putri/ })).toContainText(
      "Analisis dan Perancangan Sistem",
    );
    await expect(queue.getByRole("row", { name: /Raka Pratama/ })).toBeVisible();
    await expect(queue.getByText("Belum ada draf").first()).toBeVisible();
    const review = queue.getByRole("link", {
      name: "Tinjau jawaban Nadia Putri untuk Analisis Kebutuhan Sistem Perpustakaan",
    });
    await expect(review).toHaveAttribute("href", reviewPath);
    await review.click();
    await expect(page).toHaveURL(new RegExp(`${reviewPath}$`));
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(
      "Tinjau jawaban",
    );
    expect(errors).toEqual([]);
  });

  test("buat tugas memilih kelas dan dialog dapat dibatalkan dengan keyboard", async ({ page }) => {
    await login(page);
    const trigger = page.getByRole("button", { name: "Buat tugas", exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Buat tugas untuk kelas mana?" });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await dialog.getByRole("link", { name: /Analisis dan Perancangan Sistem/ }).click();
    await expect(page).toHaveURL(new RegExp(`${newTaskPath}$`));
    await expect(page.locator("#main-content h1")).toBeVisible();
  });

  test("dashboard dosen tidak overflow dari 1440 sampai 360 px; antrean jadi kartu di ponsel", async ({
    page,
  }, testInfo) => {
    await login(page);
    const dashboard = page.locator("[data-dosen-dashboard]");
    for (const width of [1440, 1180, 768, 390, 360]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(dashboard.getByRole("heading", { name: "Perlu dinilai" })).toBeVisible();
      expect(await noOverflow(page), `Horizontal overflow pada ${width}px`).toBe(true);
      await expect(dashboard.getByRole("table")).toHaveCount(width >= 768 ? 1 : 0);
      await expect(
        dashboard.getByRole("link", { name: /Tinjau jawaban Nadia Putri/ }),
      ).toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath(`dashboard-${width}.png`),
        fullPage: true,
        animations: "disabled",
      });
    }
    await page.getByRole("button", { name: "Gunakan tema gelap" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await noOverflow(page)).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath("dashboard-dark-360.png"),
      fullPage: true,
      animations: "disabled",
    });
    await page.getByRole("button", { name: "Gunakan tema terang" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });

  test("dashboard mahasiswa menampilkan status dan tenggat setiap tugas", async ({ page }) => {
    await login(page, studentEmail);
    await expect(page.locator("#main-content h1")).toContainText("Sinta Maharani");
    await expect(page.locator("[data-dosen-dashboard]")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Buat tugas", exact: true })).toHaveCount(0);
    const tasks = page.getByRole("region", { name: "Tugas" });
    const task = tasks.getByRole("listitem").filter({ hasText: openTaskTitle });
    await expect(task).toContainText("Belum dikumpulkan");
    await expect(task).toContainText("hari lagi");
    await expect(task.getByRole("link", { name: `Kumpulkan: ${openTaskTitle}` })).toBeVisible();
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await noOverflow(page), `Horizontal overflow pada ${width}px`).toBe(true);
    }
    await task.getByRole("link", { name: `Kumpulkan: ${openTaskTitle}` }).click();
    await expect(page).toHaveURL(/\/classes\/[^/]+\/assignments\/[^/]+$/);
  });

  test("sidebar berlabel, rail ikon, dan breadcrumb mengikuti halaman dan tema", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page);
    const sidebar = page.locator("[data-workspace-sidebar]");
    await expect(sidebar.getByRole("link", { name: "Dexa Assessment — Beranda" })).toBeVisible();
    await expect(sidebar.getByRole("link", { name: "Beranda", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(sidebar.getByRole("button", { name: "Keluar dari akun" })).toBeVisible();

    await page.getByRole("button", { name: "Gunakan tema gelap" }).click();
    const darkSidebar = await sidebar.evaluate((element) => {
      const rgb = (value: string) => (value.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
      const luminance = (channels: number[]) =>
        channels
          .map((channel) => {
            const normalized = channel / 255;
            return normalized <= 0.04045
              ? normalized / 12.92
              : ((normalized + 0.055) / 1.055) ** 2.4;
          })
          .reduce(
            (result, channel, index) => result + channel * [0.2126, 0.7152, 0.0722][index],
            0,
          );
      const background = luminance(rgb(getComputedStyle(element).backgroundColor));
      const inactive = element.querySelector("a[href='/classes']");
      if (!inactive) throw new Error("Navigasi kelas tidak ditemukan");
      const foreground = luminance(rgb(getComputedStyle(inactive).color));
      return {
        background,
        contrast:
          (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05),
      };
    });
    expect(darkSidebar.background).toBeLessThan(0.1);
    expect(darkSidebar.contrast).toBeGreaterThanOrEqual(4.5);
    await page.screenshot({
      path: testInfo.outputPath("sidebar-dark-1440.png"),
      animations: "disabled",
    });

    // 1024–1279 px: rail ikon dengan keterangan; nama tautan tetap sama.
    await page.setViewportSize({ width: 1180, height: 820 });
    await expect(sidebar).toBeVisible();
    expect((await sidebar.boundingBox())?.width).toBeLessThan(100);
    await sidebar.getByRole("link", { name: "Kelas", exact: true }).click();
    await expect(page).toHaveURL(/\/classes$/);
    await expect(sidebar.getByRole("link", { name: "Kelas", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
    await expect(breadcrumb.locator("[aria-current=page]")).toHaveText("Kelas");
    await page.screenshot({
      path: testInfo.outputPath("rail-dark-1180.png"),
      animations: "disabled",
    });
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByRole("button", { name: "Gunakan tema terang" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });

  test("drawer mobile mengikuti tema dan melepas fokus serta scroll lock setelah ditutup atau diresize", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page);
    await expect(page.locator("[data-workspace-sidebar]")).toBeHidden();
    const trigger = page.getByRole("button", { name: "Buka navigasi" });
    const navigation = page.getByRole("dialog", { name: "Navigasi Dexa Assessment" });
    await page.getByRole("button", { name: "Gunakan tema gelap" }).click();
    await trigger.click();
    await expect(navigation).toBeVisible();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(navigation.getByRole("link", { name: "Beranda", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await page.screenshot({
      path: testInfo.outputPath("drawer-dark-390.png"),
      animations: "disabled",
    });
    await page.keyboard.press("Escape");
    await expect(navigation).not.toBeVisible();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");
    await page.getByRole("button", { name: "Gunakan tema terang" }).click();
    await trigger.click();
    await navigation.getByRole("link", { name: "Kelas", exact: true }).click();
    await expect(page).toHaveURL(/\/classes$/);
    await expect(navigation).not.toBeVisible();
    await trigger.click();
    await expect(navigation).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 960 });
    await expect(navigation).not.toBeVisible();
    await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");
    await expect(page.locator("[data-workspace-sidebar]")).toBeVisible();
    await page
      .locator("[data-workspace-sidebar]")
      .getByRole("link", { name: "Pengaturan", exact: true })
      .click();
    await expect(page).toHaveURL(/\/settings$/);
  });

  test("sidebar mahasiswa hanya memuat menu sesuai peran", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, studentEmail);
    const sidebar = page.locator("[data-workspace-sidebar]");
    await expect(sidebar.getByRole("link", { name: "Nilai", exact: true })).toBeVisible();
    await expect(sidebar.getByRole("link", { name: "Koreksi", exact: true })).toHaveCount(0);
    await expect(sidebar.getByRole("link", { name: "Rubrik", exact: true })).toHaveCount(0);
    await expect(sidebar).toContainText("Ruang belajar");
    await sidebar.getByRole("link", { name: "Nilai", exact: true }).click();
    await expect(page).toHaveURL(/\/grades$/);
    await expect(sidebar.getByRole("link", { name: "Nilai", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  test("halaman ruang kerja dosen konsisten pada tema terang dan gelap tanpa overflow", async ({
    page,
  }, testInfo) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await login(page);
    for (const theme of ["light", "dark"] as const) {
      if (theme === "dark") await page.getByRole("button", { name: "Gunakan tema gelap" }).click();
      for (const route of [
        "classes",
        "assignments",
        "rubrics",
        "analytics",
        "settings",
        "grading",
        "docs",
      ]) {
        await page.goto(`/${route}`);
        await expect(page.locator("#main-content h1")).toBeVisible();
        await expect(page.locator("#main-content h1")).toHaveCSS("color", FOREGROUND[theme]);
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: 960 });
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
            `${route} ${theme} ${width}px`,
          ).toBe(false);
          await page.screenshot({
            path: testInfo.outputPath(`${route}-${theme}-${width}.png`),
            fullPage: true,
            animations: "disabled",
          });
        }
      }
    }
    expect(errors).toEqual([]);
  });

  test("dialog kelas, menu kartu, dan pilihan formulir mengikuti tema serta navigasi yang benar", async ({
    page,
  }, testInfo) => {
    await login(page);
    const classId = newTaskPath.split("/")[2];
    for (const theme of ["light", "dark"] as const) {
      if (theme === "dark") await page.getByRole("button", { name: "Gunakan tema gelap" }).click();
      const background = SURFACE[theme];
      await page.goto("/classes");
      const createClass = page
        .getByRole("button", { name: "Buat Kelas Baru", exact: true })
        .first();
      await createClass.click();
      const dialog = page.getByRole("dialog", { name: "Buat Kelas Baru", exact: true });
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveCSS("background-color", background);
      await page.screenshot({
        path: testInfo.outputPath(`class-dialog-${theme}.png`),
        animations: "disabled",
      });
      await page.keyboard.press("Escape");
      await expect(dialog).not.toBeVisible();
      await expect(createClass).toBeFocused();
      await page
        .getByRole("button", { name: "Menu kelas Analisis dan Perancangan Sistem", exact: true })
        .click();
      const menu = page.locator("[data-slot=dropdown-menu-content]");
      await expect(menu).toBeVisible();
      await expect(menu).toHaveCSS("background-color", background);
      await menu.getByRole("menuitem", { name: "Lihat tugas", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/classes/${classId}/assignments$`));
      await page.goto("/classes");
      await page
        .getByRole("link", { name: "Lihat tugas Analisis dan Perancangan Sistem", exact: true })
        .click();
      await expect(page).toHaveURL(new RegExp(`/classes/${classId}/assignments$`));
      await page.goto(newTaskPath);
      await page.locator("#submissionType").click();
      const select = page.locator("[data-slot=select-content]");
      await expect(select).toBeVisible();
      await expect(select).toHaveCSS("background-color", background);
      await page.screenshot({
        path: testInfo.outputPath(`assignment-select-${theme}.png`),
        fullPage: true,
        animations: "disabled",
      });
      await page.keyboard.press("Escape");
      await expect(select).not.toBeVisible();
    }
  });

  test("tema pengaturan tersimpan dan tidak menawarkan penyimpanan preferensi yang belum tersedia", async ({
    page,
  }) => {
    await login(page);
    await page.goto("/settings");
    const dark = page.getByRole("button", { name: "Gelap", exact: true });
    const light = page.getByRole("button", { name: "Terang", exact: true });
    await dark.click();
    await expect(dark).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(dark).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await light.click();
    await expect(light).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.getByRole("button", { name: "Simpan Perubahan" })).toHaveCount(0);
    await expect(page.getByText("Pengaturan berikut belum tersedia untuk diubah.")).toBeVisible();
  });

  test("analitik dan riwayat nilai mempertahankan angka nol tanpa angka contoh", async ({
    page,
  }) => {
    await login(page, emptyTeacherEmail);
    await page.goto("/analytics");
    await expect(page.locator("[data-metric-value]")).toHaveText(["0", "0", "0", "0"]);
    await expect(page.getByText("89%", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Memenuhi Standar Unggul", { exact: true })).toHaveCount(0);
    await page.goto("/rubrics");
    await expect(page.locator("#main-content h1")).toHaveText("Belum Ada Kelas Kuliah");
    await page.context().clearCookies();
    await login(page, emptyStudentEmail);
    await page.goto("/grades");
    await expect(page.locator("[data-metric-value]")).toHaveText(["0", "0"]);
    await expect(
      page.getByText("Belum ada nilai resmi yang disahkan oleh dosen pengampu."),
    ).toBeVisible();
    await expect(page.getByText("3.88", { exact: true })).toHaveCount(0);
    await expect(page.getByText("91.4", { exact: true })).toHaveCount(0);
  });

  test("halaman mahasiswa dan modal tugas tetap terbaca pada layar kecil", async ({
    page,
  }, testInfo) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await login(page, "mhs_a@test.local");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Gunakan tema gelap" }).click();
    for (const route of ["grades", "copilot", "assignments", "settings", "classes"]) {
      await page.goto(`/${route}`);
      await expect(page.locator("#main-content h1")).toBeVisible();
      await expect(page.locator("#main-content h1")).toHaveCSS("color", FOREGROUND.dark);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        route,
      ).toBe(false);
      await page.screenshot({
        path: testInfo.outputPath(`student-${route}-dark.png`),
        fullPage: true,
        animations: "disabled",
      });
    }
    await page.context().clearCookies();
    await login(page);
    await page.goto("/assignments");
    const trigger = page.getByRole("button", { name: "Buat tugas", exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Buat Tugas Baru", exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveCSS("background-color", SURFACE.dark);
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");
    expect(errors).toEqual([]);
  });
});
