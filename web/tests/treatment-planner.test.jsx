import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";

import TreatmentPlanner from "@/components/result/TreatmentPlanner";
import LlmRecommendation from "@/components/result/LlmRecommendation";

import SET3 from "@/public/results/set3/detections.json";

const PLAN = [
  "# Rekomendasi Penanganan",
  "",
  "## Rencana Perawatan per Gigi",
  "| Gigi (FDI) | Nama gigi | ICDAS | Tindakan utama |",
  "| --- | --- | --- | --- |",
  "| 11 | Insisivus | D6 | pulpotomi |",
  "",
  "## Pilihan Gaya Perawatan",
  "**Opsi A — Preventif & Minimal Invasif:** Cocok bila pulpa gigi 11 masih vital.",
  "",
  "**Opsi B — Restoratif GIC + Perawatan Saluran Akar Bertahap:** Pola klinik terbanyak.",
  "",
  "**Opsi C — Restoratif Estetik Komposit:** Estetis untuk gigi depan.",
  "",
  "**Opsi D — Definitif: Ekstraksi Gigi Non-restorabel:** Kunjungan paling sedikit.",
  "",
  "**Rekomendasi:** Opsi D — anak takut dan lesi sangat luas.",
].join("\n");

const total = () => screen.getByTestId("cost-total").textContent;

describe("TreatmentPlanner", () => {
  beforeEach(() => localStorage.clear());

  it("starts on the AI-recommended style with its total", () => {
    render(<TreatmentPlanner caseId="t1" patientName="Pasien" detections={SET3} recommendationMd={PLAN} />);
    expect(screen.getByText("Rekomendasi AI: Opsi D")).toBeInTheDocument();
    expect(screen.getByTestId("style-option-D")).toHaveAttribute("aria-checked", "true");
    expect(total()).toBe("Rp9.677.000");
    expect(screen.getByTestId("style-total-A").textContent).toBe("Rp11.051.000");
  });

  it("re-prices when the doctor picks another style, unticks an item or changes the dentition", async () => {
    const user = userEvent.setup();
    render(<TreatmentPlanner caseId="t2" patientName="Pasien" detections={SET3} recommendationMd={PLAN} />);

    await user.click(screen.getByTestId("style-option-B"));
    expect(total()).toBe("Rp22.397.000");

    await user.click(screen.getByLabelText(/Dental Health Education/));
    expect(total()).toBe("Rp22.287.000");

    await user.selectOptions(screen.getByLabelText("Perhitungan jenis gigi"), "campuran");
    expect(total()).toBe("Rp21.310.500");
  });

  it("moves a single tooth to another style", async () => {
    const user = userEvent.setup();
    render(<TreatmentPlanner caseId="t3" patientName="Pasien" detections={SET3} recommendationMd={PLAN} />);
    await user.click(screen.getByTestId("style-option-A"));
    const row = screen.getByTestId("cost-tooth-11");
    await user.selectOptions(within(row).getByLabelText("Gaya perawatan gigi 11"), "D");
    expect(within(row).getByText("Pencabutan gigi")).toBeInTheDocument();
    expect(total()).toBe("Rp11.007.000");
  });

  it("keeps the doctor's choice across a remount", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<TreatmentPlanner caseId="t4" detections={SET3} recommendationMd={PLAN} />);
    await user.click(screen.getByTestId("style-option-C"));
    unmount();
    render(<TreatmentPlanner caseId="t4" detections={SET3} recommendationMd={PLAN} />);
    expect(screen.getByTestId("style-option-C")).toHaveAttribute("aria-checked", "true");
  });

  it("still offers the options when the plan has no AI discussion", () => {
    render(<TreatmentPlanner caseId="t5" detections={SET3} recommendationMd={null} />);
    expect(screen.getByTestId("style-option-A")).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByText(/Rekomendasi AI/)).toBeNull();
  });

  it("is not repeated inside the treatment-plan document", () => {
    render(<LlmRecommendation markdown={PLAN} />);
    expect(screen.queryByText("Pilihan Gaya Perawatan")).toBeNull();
  });
});
