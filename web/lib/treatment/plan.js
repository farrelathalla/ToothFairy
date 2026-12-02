/**
 * Treatment-style options and their cost estimate, computed in the browser.
 *
 * Mirror of `ml/app/llm/treatment_plan.py` over the same catalog (`./catalog.json`, generated
 * by `ml/tools/build_treatment_catalog.py` from the clinic's tariff and treatment records). The
 * options and every rupiah figure come from here — never from the language model — so the
 * doctor can switch style, override a tooth or untick an item and see the total move at once,
 * with or without a backend. `tests/treatment-plan.test.js` pins the same totals the Python
 * tests pin, which keeps the two implementations from drifting.
 */
import catalog from "./catalog.json";

export const CATALOG = catalog;
export const BUCKETS = ["D12", "D34", "D5", "D6"];
export const BUCKET_LABEL = { D12: "D1–D2", D34: "D3–D4", D5: "D5", D6: "D6" };

export const DENTITION_MODES = [
  { id: "fdi", label: "Sesuai nomor FDI", hint: "Nomor 11–48 dihitung gigi permanen, 51–85 gigi sulung." },
  {
    id: "campuran",
    label: "Gigi bercampur (6–12 th)",
    hint: "Posisi kaninus & premolar dihitung sebagai kaninus/molar sulung. Insisivus & molar tetap permanen.",
  },
  { id: "sulung", label: "Semua gigi sulung", hint: "Seluruh gigi dihitung dengan tarif gigi sulung." },
];

const SOURCE_LABEL = {
  klinik: "Tarif klinik",
  simulasi: "Simulasi biaya klinik",
  estimasi: "Estimasi umum",
  tercakup: "Tercakup",
};
export const sourceLabel = (s) => SOURCE_LABEL[s] || s;

// --- tooth classification -------------------------------------------------------

/** ICDAS grade → rule bucket. A panoramic-only lesion is dentine caries (≥ D3–D4). */
export function bucketOf(grade, hidden) {
  if (!grade || grade <= 0) return null;
  if (grade >= 6) return "D6";
  if (grade === 5) return "D5";
  if (grade >= 3 || hidden) return "D34";
  return "D12";
}

/** `"Dinda A. (7 th)"` → 7. The clinic writes the age in the patient name. */
export function guessAge(name) {
  const m = /\((\d{1,2})\s*(?:th|thn|tahun)\b/i.exec(String(name || ""));
  return m ? Number(m[1]) : null;
}

export function defaultDentition(name) {
  const age = guessAge(name);
  if (age === null) return "fdi";
  if (age < 6) return "sulung";
  if (age <= 12) return "campuran";
  return "fdi";
}

/** Which tariff column a tooth is billed under (see the Python twin for the rationale). */
export function dentitionOf(fdi, mode = "fdi") {
  const quadrant = Math.floor(fdi / 10);
  const position = fdi % 10;
  if (quadrant >= 5) return "sulung";
  if (mode === "sulung") return "sulung";
  if (mode === "campuran" && [3, 4, 5].includes(position)) return "sulung";
  return "permanen";
}

export function rootsOf(fdi, dentition) {
  const position = fdi % 10;
  if (dentition === "sulung") return position >= 4 ? "ganda" : "tunggal";
  return position >= 6 || fdi === 14 || fdi === 24 ? "ganda" : "tunggal";
}

const isPosterior = (fdi) => fdi % 10 >= 4;
const isMolarPosition = (fdi) => [4, 5].includes(fdi % 10) || (Math.floor(fdi / 10) >= 5 && fdi % 10 >= 4);

// --- pricing --------------------------------------------------------------------

export function price(proc, dentition = "permanen", roots = "tunggal") {
  const variants = CATALOG.procedures[proc]?.variants || {};
  for (const key of [`${dentition}_${roots}`, dentition, "any"]) {
    if (variants[key]) return variants[key];
  }
  throw new Error(`no tariff for ${proc} (${dentition}/${roots})`);
}

function line(proc, qty, dentition, roots) {
  const p = price(proc, dentition, roots);
  const spec = CATALOG.procedures[proc];
  return {
    proc,
    label: spec.label,
    icd9: spec.icd9,
    unit: spec.unit,
    qty,
    unitPrice: p.price,
    subtotal: Math.round(p.price * qty),
    source: p.source,
    sourceNote: p.note || null,
    n: p.n || null,
  };
}

export function toothPlan(style, tooth, mode) {
  const fdi = Number(tooth.fdi);
  const bucket = bucketOf(Number(tooth.grade), !!tooth.hidden);
  const rule = style.rules[bucket];
  const steps = rule.all || (isPosterior(fdi) ? rule.posterior : rule.anterior);
  const dentition = dentitionOf(fdi, mode);
  const roots = rootsOf(fdi, dentition);
  const items = steps.map(([proc, qty]) => line(proc, qty, dentition, roots));
  return {
    fdi,
    grade: Number(tooth.grade),
    hidden: !!tooth.hidden,
    bucket,
    dentition,
    styleId: style.id,
    items,
    subtotal: items.reduce((s, i) => s + i.subtotal, 0),
    sessions: rule.sessions ?? 1,
    note: style.notes?.[bucket] || null,
  };
}

/** Graded, present teeth, worst first — the same set the diagnosis and plan cover. */
export function affectedTeeth(detections) {
  const teeth = detections?.teeth && typeof detections.teeth === "object" ? Object.values(detections.teeth) : [];
  const missing = new Set((detections?.meta?.missing_fdi || []).map(Number));
  return teeth
    .filter((t) => Number(t.severity || 0) > 0 && !missing.has(Number(t.fdi)))
    .map((t) => ({ fdi: Number(t.fdi), grade: Number(t.severity), hidden: !!t.hidden }))
    .sort((a, b) => b.grade - a.grade || a.fdi - b.fdi);
}

/** Initial exam visit + treatment visits (≈3 tooth-sessions per child visit) + a review. */
export function estimateVisits(plans) {
  const perVisit = CATALOG.teeth_per_visit || 3;
  const sessions = plans.reduce((s, t) => s + t.sessions, 0);
  return sessions ? 1 + Math.ceil(sessions / perVisit) + 1 : 2;
}

function caseQty(spec, { visits, plans }) {
  if (spec === "visits") return visits;
  if (spec === "deep") return plans.filter((t) => t.bucket === "D5" || t.bucket === "D6" || t.hidden).length;
  if (spec === "extracted_molars")
    return plans.filter(
      (t) => t.items.some((i) => i.proc === "ekstraksi") && t.dentition === "sulung" && isMolarPosition(t.fdi)
    ).length;
  return Number(spec);
}

function caseItems(style, plans, visits) {
  const out = [];
  for (const [proc, qtySpec, def] of style.case_items) {
    const qty = caseQty(qtySpec, { visits, plans });
    if (qty <= 0) continue;
    out.push({ ...line(proc, qty, "permanen", "tunggal"), key: proc, qtySpec, default: !!def });
  }
  return out;
}

export function buildOption(style, teeth, mode) {
  const plans = teeth.map((t) => toothPlan(style, t, mode));
  const visits = estimateVisits(plans);
  const items = caseItems(style, plans, visits);
  const teethTotal = plans.reduce((s, t) => s + t.subtotal, 0);
  const caseTotal = items.filter((i) => i.default).reduce((s, i) => s + i.subtotal, 0);
  return {
    id: style.id,
    key: style.key,
    name: style.name,
    tagline: style.tagline,
    basis: style.basis,
    doctors: style.doctors || [],
    teeth: plans,
    caseItems: items,
    visits,
    teethTotal,
    total: teethTotal + caseTotal,
  };
}

export function buildOptions(detections, { mode = "fdi" } = {}) {
  const teeth = affectedTeeth(detections);
  return CATALOG.styles.map((s) => buildOption(s, teeth, mode));
}

export const styleById = (id) => CATALOG.styles.find((s) => s.id === id) || null;

/**
 * The estimate the doctor is looking at: one base style, any per-tooth overrides (another
 * style's procedures for that tooth), the case items they ticked, and a visit count they may
 * have adjusted. Visit-scaled items follow the visit count.
 *
 * @param {object} p
 * @param {Array} p.teeth        affectedTeeth(detections)
 * @param {string} p.styleId     base style
 * @param {string} p.mode        dentition mode
 * @param {Record<number,string>} [p.overrides]  fdi → style id
 * @param {Record<string,boolean>} [p.enabled]   case item key → on/off (default: the style's)
 * @param {number|null} [p.visits]               doctor-adjusted visit count
 */
export function estimate({ teeth, styleId, mode, overrides = {}, enabled = {}, visits = null }) {
  const base = styleById(styleId) || CATALOG.styles[0];
  const plans = teeth.map((t) => toothPlan(styleById(overrides[t.fdi]) || base, t, mode));
  const autoVisits = estimateVisits(plans);
  const nVisits = visits && visits > 0 ? Math.round(visits) : autoVisits;
  const items = caseItems(base, plans, nVisits).map((i) => ({
    ...i,
    on: enabled[i.key] ?? i.default,
  }));
  const teethTotal = plans.reduce((s, t) => s + t.subtotal, 0);
  const caseTotal = items.filter((i) => i.on).reduce((s, i) => s + i.subtotal, 0);
  return { style: base, plans, items, visits: nVisits, autoVisits, teethTotal, caseTotal, total: teethTotal + caseTotal };
}

/** Rp1.234.500 */
export function rupiah(value) {
  const n = Math.round(Number(value) || 0);
  return "Rp" + n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}
