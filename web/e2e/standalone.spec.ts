import { test, expect } from "@playwright/test";

import { loginAsDoctor, resetLocalData } from "./helpers";

/**
 * The offline path end to end: sign in, create a case, upload photos, watch the analysis
 * progress, and read the results — with no gateway and no ML service running.
 *
 * Everything here goes through the same screens and the same `lib/api.js` calls the online
 * build uses; only the transport differs. Standalone mode is also the demo: forms arrive
 * pre-filled with the reference patient (set3), and the history holds that patient's result.
 */

const REFERENCE_PATIENT = "Dinda A. (7 th)";

test.beforeEach(async ({ page }) => {
  await resetLocalData(page);
});

test("sign-in is pre-filled in demo mode", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByLabel("Email")).toHaveValue("dokter@toothfairy.id");
  await page.getByRole("button", { name: "Masuk" }).click();
  await expect(page.getByRole("link", { name: /Kasus Baru/i })).toBeVisible();
});

test("a fresh device's history holds the reference result, and it opens only once 3D is ready", async ({ page }) => {
  await loginAsDoctor(page);
  await page.getByRole("link", { name: new RegExp(REFERENCE_PATIENT.replace(/[().]/g, "\\$&")) }).click();

  // the loading screen covers the page until the dentition has loaded and drawn
  await expect(page.getByRole("status", { name: "Membuka hasil analisis" })).toBeVisible();
  await expect(page.getByRole("status", { name: "Membuka hasil analisis" })).toHaveCount(0, { timeout: 60_000 });
  await expect(page.locator("canvas").first()).toBeVisible();
  await expect(page.getByText(/Diagnosis per Gigi/i).first()).toBeVisible({ timeout: 30_000 });
});

test("the doctor compares treatment styles and gets a cost estimate", async ({ page }) => {
  await loginAsDoctor(page);
  await page.getByRole("link", { name: new RegExp(REFERENCE_PATIENT.replace(/[().]/g, "\\$&")) }).click();
  await expect(page.getByRole("status", { name: "Membuka hasil analisis" })).toHaveCount(0, { timeout: 60_000 });

  await page.getByRole("button", { name: "Opsi & Biaya" }).click();
  const options = page.getByRole("radiogroup", { name: "Pilihan gaya perawatan" });
  await expect(options.getByRole("radio")).toHaveCount(4);

  // The bundled plan was generated with the model: it recommends exactly one style, which
  // is preselected. The reference patient is 7, so teeth are priced as a mixed dentition.
  await expect(page.getByText(/^Rekomendasi AI: Opsi [A-D]$/)).toBeVisible();
  await expect(options.getByRole("radio", { checked: true })).toHaveCount(1);
  await expect(page.getByLabel("Perhitungan jenis gigi")).toHaveValue("campuran");

  // Same totals the Python and JS engines pin for set3.
  await expect(page.getByTestId("style-total-A")).toHaveText("Rp10.444.500");
  await expect(page.getByTestId("style-total-B")).toHaveText("Rp21.420.500");
  await expect(page.getByTestId("style-total-C")).toHaveText("Rp20.972.500");
  await expect(page.getByTestId("style-total-D")).toHaveText("Rp8.120.500");

  await page.getByTestId("style-option-A").click();
  await expect(page.getByTestId("cost-total")).toHaveText("Rp10.444.500");
  await expect(page.getByTestId("cost-tooth-11")).toContainText("Pulpotomi");

  // Leaving out the fluoride session lowers the total by its tariff (Rp174.000).
  await page.getByLabel(/Aplikasi fluor topikal/).uncheck();
  await expect(page.getByTestId("cost-total")).toHaveText("Rp10.270.500");

  // The choice survives a reload.
  await page.reload();
  await expect(page.getByRole("status", { name: "Membuka hasil analisis" })).toHaveCount(0, { timeout: 60_000 });
  await expect(page.getByTestId("style-option-A")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("cost-total")).toHaveText("Rp10.270.500");
});

test("a case runs from anamnesa to results and lands in the history", async ({ page }) => {
  await loginAsDoctor(page);

  await page.getByRole("link", { name: /Kasus Baru/i }).click();
  await expect(page.getByLabel("Lokasi keluhan")).toHaveValue(/depan atas/);

  // Step 1 — pre-filled; rename so this case is distinguishable from the seeded one.
  await page.getByLabel("Nama Pasien (opsional)").fill("Rafi B.");
  await page.getByRole("button", { name: /^Lanjut$/ }).click();

  // Step 2 — pre-filled too; moving here must not have raised any validation error.
  await expect(page.getByLabel("Alasan kuat datang kali ini")).not.toHaveValue("");
  await expect(page.getByText(/wajib diisi/)).toHaveCount(0);
  await page.getByRole("button", { name: /Simpan & Lanjut ke Foto/i }).click();

  // --- upload: all six reference photos drop into their slots ---
  await expect(page.getByText(/Unggah Foto/i).first()).toBeVisible();
  await expect(page.getByText("6", { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /Unggah Foto/i }).click();

  // --- run ---
  await page.getByRole("button", { name: /Jalankan Analisis/i }).click();
  const loader = page.getByRole("status", { name: "Menganalisis citra pasien" });
  await expect(loader).toBeVisible();
  await expect(loader.getByRole("progressbar")).toBeVisible();

  // --- results: the loader stays up until the 3D scene is ready ---
  await expect(page).toHaveURL(/\/case\/case-/, { timeout: 60_000 });
  await expect(loader).toHaveCount(0, { timeout: 60_000 });
  await expect(page.getByRole("heading", { name: /Rafi B\./i })).toBeVisible();

  const canvas = page.locator("canvas").first();
  await expect(canvas).toBeVisible();
  const shot = await canvas.screenshot();
  expect(shot.byteLength).toBeGreaterThan(5000);

  // The advisory documents render.
  await expect(page.getByText(/Diagnosis per Gigi/i).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Rencana Perawatan per Gigi/i).first()).toBeVisible();

  // ...and the case is now in the history, above the reference one.
  await page.goto("/");
  await expect(page.getByText("Rafi B.")).toBeVisible();
  await expect(page.getByText(REFERENCE_PATIENT)).toBeVisible();
});

test("resetting local data clears the history back to the reference case", async ({ page }) => {
  await loginAsDoctor(page);
  await page.getByRole("link", { name: /Kasus Baru/i }).click();
  await page.getByLabel("Nama Pasien (opsional)").fill("Sementara");
  await page.getByRole("button", { name: /^Lanjut$/ }).click();
  await page.getByRole("button", { name: /Simpan & Lanjut ke Foto/i }).click();
  await expect(page.getByText(/Unggah Foto/i).first()).toBeVisible();

  await page.goto("/");
  await expect(page.getByText("Sementara")).toBeVisible();

  await resetLocalData(page);
  await loginAsDoctor(page);
  await expect(page.getByText(REFERENCE_PATIENT)).toBeVisible();
  await expect(page.getByText("Sementara")).toHaveCount(0);
});
