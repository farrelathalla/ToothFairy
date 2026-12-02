import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  CATALOG,
  affectedTeeth,
  bucketOf,
  buildOptions,
  defaultDentition,
  dentitionOf,
  estimate,
  rootsOf,
  rupiah,
} from "@/lib/treatment/plan";
import { parseReport, parseStyleNarrative } from "@/lib/report";

const read = (rel) => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf-8"));
const SET3 = read("../public/results/set3/detections.json");

// Same pins as ml/tests/test_treatment_plan.py — the browser and the ML service must agree.
const EXPECTED = {
  fdi: { A: [8_787_000, 11_051_000, 9], B: [18_107_000, 22_397_000, 19], C: [17_609_000, 21_899_000, 19], D: [7_853_000, 9_677_000, 7] },
  campuran: { A: [8_180_500, 10_444_500, 9], B: [17_130_500, 21_420_500, 19], C: [16_682_500, 20_972_500, 19], D: [6_296_500, 8_120_500, 7] },
};

describe("treatment plan engine", () => {
  it("uses the same catalog as the ML service", () => {
    expect(read("../../ml/app/llm/treatment_catalog.json")).toEqual(CATALOG);
  });

  it.each(["fdi", "campuran"])("prices the reference case exactly like the Python engine (%s)", (mode) => {
    const got = Object.fromEntries(buildOptions(SET3, { mode }).map((o) => [o.id, [o.teethTotal, o.total, o.visits]]));
    expect(got).toEqual(EXPECTED[mode]);
  });

  it("classifies depth, dentition and roots", () => {
    expect(bucketOf(2, false)).toBe("D12");
    expect(bucketOf(2, true)).toBe("D34");
    expect(bucketOf(5, false)).toBe("D5");
    expect(bucketOf(6, false)).toBe("D6");
    expect(dentitionOf(75)).toBe("sulung");
    expect(dentitionOf(14, "campuran")).toBe("sulung");
    expect(dentitionOf(16, "campuran")).toBe("permanen");
    expect(rootsOf(36, "permanen")).toBe("ganda");
    expect(rootsOf(53, "sulung")).toBe("tunggal");
    expect(defaultDentition("Dinda A. (7 th)")).toBe("campuran");
    expect(defaultDentition(null)).toBe("fdi");
  });

  it("covers every graded tooth that is present, worst first", () => {
    const teeth = affectedTeeth(SET3);
    expect(teeth).toHaveLength(21);
    expect(teeth[0].grade).toBe(6);
    expect(affectedTeeth({ meta: { missing_fdi: [11] }, teeth: { 11: { fdi: 11, severity: 6 } } })).toEqual([]);
  });

  it("follows per-tooth overrides, unticked items and an adjusted visit count", () => {
    const teeth = affectedTeeth(SET3);
    const base = estimate({ teeth, styleId: "A", mode: "fdi" });
    expect(base.total).toBe(11_051_000);

    // Tooth 11 moved to extraction: pulpotomy + GIC (444.000) → permanent extraction (400.000).
    const moved = estimate({ teeth, styleId: "A", mode: "fdi", overrides: { 11: "D" } });
    expect(moved.teethTotal).toBe(base.teethTotal - 444_000 + 400_000);

    const noFluor = estimate({ teeth, styleId: "A", mode: "fdi", enabled: { fluor: false } });
    expect(noFluor.total).toBe(base.total - 174_000);

    const visits = estimate({ teeth, styleId: "A", mode: "fdi", visits: 12 });
    expect(visits.total).toBe(base.total + 3 * 220_000);
  });

  it("formats rupiah the Indonesian way", () => {
    expect(rupiah(11051000)).toBe("Rp11.051.000");
    expect(rupiah(0)).toBe("Rp0");
  });
});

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
  "**Opsi B — Restoratif GIC + Perawatan Saluran Akar Bertahap:** Pola klinik terbanyak;",
  "butuh banyak kunjungan.",
  "",
  "**Opsi C — Restoratif Estetik Komposit:** Estetis untuk gigi depan.",
  "",
  "**Opsi D — Definitif: Ekstraksi Gigi Non-restorabel:** Kunjungan paling sedikit.",
  "",
  "**Rekomendasi:** Opsi B — nyeri spontan dan riwayat menunda.",
  "",
  "## Urutan Kunjungan",
  "Teks.",
].join("\n");

describe("style narrative", () => {
  it("reads each option's reasoning and the recommendation", () => {
    const n = parseStyleNarrative(PLAN);
    expect(Object.keys(n.options)).toEqual(["A", "B", "C", "D"]);
    expect(n.options.A.title).toBe("Preventif & Minimal Invasif");
    expect(n.options.B.text).toContain("butuh banyak kunjungan");
    expect(n.recommended).toBe("B");
    expect(n.reason).toContain("riwayat menunda");
  });

  it("is null for a plan without the section", () => {
    expect(parseStyleNarrative("# Rekomendasi\n\n## Urutan Kunjungan\nTeks.")).toBeNull();
    expect(parseStyleNarrative(null)).toBeNull();
  });

  it("leaves the other sections of the report intact", () => {
    const titles = parseReport(PLAN).sections.map((s) => s.title);
    expect(titles).toEqual(["Rencana Perawatan per Gigi", "Pilihan Gaya Perawatan", "Urutan Kunjungan"]);
  });
});
