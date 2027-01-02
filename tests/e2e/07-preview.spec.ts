import { expect, test } from "@playwright/test";

for (const path of ["/", "/login?demo=true&role=DOSEN", "/register"]) {
  test(`Pratinjau tanpa autentikasi di ${path}`, async ({ page }) => {
    const writes: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST") writes.push(request.url());
    });
    await page.goto(path);
    await expect(page.getByText(/coba akun demo/i)).toHaveCount(0);
    if (path.startsWith("/login")) {
      await expect(page.locator("#email")).toHaveValue("");
      await expect(page.locator("#password")).toHaveValue("");
      await page.locator("#email").fill("contoh@example.org");
    }
    for (const role of ["Dosen", "Mahasiswa"]) {
      const trigger = page.getByRole("button", { name: `Preview ${role}` });
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: `Preview ${role}` });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(role === "Dosen" ? "Draf AI" : "Nilai dirilis oleh dosen");
      if (role === "Mahasiswa") await expect(dialog).not.toContainText("Draf AI");
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    }
    if (path.startsWith("/login"))
      await expect(page.locator("#email")).toHaveValue("contoh@example.org");
    expect(writes).toEqual([]);
  });
}
