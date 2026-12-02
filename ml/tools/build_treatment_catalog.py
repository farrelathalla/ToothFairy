"""Build the treatment-style catalog and the SOP corpus documents from the clinic's spreadsheets.

    cd ml && python tools/build_treatment_catalog.py "<folder with the revision workbooks>"

Inputs (never committed — two of them hold patient names and record numbers):

* ``data_All_2024.xlsx`` / ``data_All_2025.xlsx`` — the clinic's billing ledger: one row per
  procedure with the dentist's code, the ICD-10 diagnosis, the procedure and the billed total.
  It is the record of how each dentist actually treats each diagnosis, and of the list price
  actually charged.
* ``Simulasi Biaya 20242025.xlsx`` — the clinic's tariff simulation (fallback price list).
* ``LIST_4_FARREL_SOP_ICD_ICDAS_Evidence_Cost_2026.xlsx`` — the SOP: per ICD-10 code the main
  and alternative treatment, ICD-9-CM codes, steps, 2026 private-care cost ranges and PubMed
  evidence (last-resort price reference, and the source of the new RAG documents).

Outputs (committed — aggregates only, no patient, record or dentist identifiers):

* ``ml/app/llm/treatment_catalog.json`` and ``web/lib/treatment/catalog.json`` — identical
  copies: priced procedures, the four treatment styles, the evidence behind each style.
* ``ml/app/llm/corpus/docs/sop-*.md`` — the SOP rows as retrievable treatment documents.

Dentists appear only as "Dokter 1..N" ranked by volume; nothing that identifies a patient
leaves the spreadsheets.
"""
from __future__ import annotations

import collections
import datetime as dt
import json
import re
import sys
from pathlib import Path

import openpyxl

ML_DIR = Path(__file__).resolve().parents[1]
REPO = ML_DIR.parent
OUT_ML = ML_DIR / "app" / "llm" / "treatment_catalog.json"
OUT_WEB = REPO / "web" / "lib" / "treatment" / "catalog.json"
DOCS_DIR = ML_DIR / "app" / "llm" / "corpus" / "docs"

ADMIN_RE = re.compile(r"screening|jasa|konsultasi|kontrol|pemeriksaan|rujukan", re.I)


# ── ledger ──────────────────────────────────────────────────────────────────────

def _rupiah(value) -> float | None:
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    s = str(value).replace("Rp", "").replace(".", "").replace(",00", "").replace(",", ".").strip()
    try:
        return float(s)
    except ValueError:
        return None


def _norm_proc(name: str) -> str:
    """Upper-case, and fold the special-care-dentistry ("SCD …") duplicates out."""
    return re.sub(r"\s+", " ", str(name)).strip().upper()


def load_ledger(folder: Path) -> list[dict]:
    rows: list[dict] = []
    for year in (2024, 2025):
        wb = openpyxl.load_workbook(folder / f"data_All_{year}.xlsx", read_only=True, data_only=True)
        for r in wb.worksheets[0].iter_rows(min_row=3, values_only=True):
            if not r or not r[6]:
                continue
            qty = _rupiah(r[7]) or 1.0
            total = _rupiah(r[8])
            rows.append({
                "year": year,
                "doctor": str(r[3] or "").strip(),
                "dx": str(r[5] or "").strip().upper(),
                "proc": _norm_proc(r[6]),
                "qty": qty,
                "unit": (total / qty) if total and qty else None,
            })
    return rows


def ledger_price(rows: list[dict], name: str) -> dict | None:
    """The list price actually billed for a procedure: the modal unit total, latest year first."""
    for year in (2025, 2024):
        units = [r["unit"] for r in rows
                 if r["proc"] == name and r["year"] == year and r["unit"]]
        if units:
            price, hits = collections.Counter(int(u) for u in units).most_common(1)[0]
            n_all = sum(1 for r in rows if r["proc"] == name and r["unit"])
            return {"price": price, "source": "klinik", "year": year, "n": n_all,
                    "share_at_price": round(hits / len(units), 3)}
    return None


# ── tariff simulation ─────────────────────────────────────────────────────────────

def load_simulasi(folder: Path) -> dict[str, int]:
    wb = openpyxl.load_workbook(folder / "Simulasi Biaya 20242025.xlsx", data_only=True)
    out: dict[str, int] = {}
    for r in wb.active.iter_rows(min_row=7, values_only=True):
        if r and isinstance(r[0], (int, float)) and r[1] and isinstance(r[2], (int, float)):
            out[_norm_proc(r[1])] = int(r[2])
    return out


# ── procedures ────────────────────────────────────────────────────────────────────
# Each variant names the ledger procedure it is priced from. `simulasi` is the tariff-sheet
# fallback, `estimate` the last resort (SOP 2026 range or general knowledge), always labelled.

PROCEDURES: dict[str, dict] = {
    "kunjungan": {
        "label": "Jasa pemeriksaan dokter gigi spesialis (per kunjungan)",
        "icd9": "89.31", "unit": "kunjungan",
        "variants": {"any": {"ledger": "JASA DOKTER GIGI SPESIALIS"}},
    },
    "dhe": {
        "label": "Dental Health Education (edukasi kesehatan gigi)",
        "icd9": "89.31", "unit": "sesi",
        "variants": {"any": {"ledger": "DENTAL HEALTH EDUCATION",
                             "simulasi": "DENTAL HEALTH EDUCATION"}},
    },
    "fluor": {
        "label": "Aplikasi fluor topikal (seluruh gigi)",
        "icd9": "89.31", "unit": "sesi",
        "variants": {"any": {"ledger": "APLIKASI FLOUR", "simulasi": "APLIKASI FLOUR"}},
    },
    "foto_periapikal": {
        "label": "Foto periapikal / radiografi konfirmasi",
        "icd9": "87.12", "unit": "film",
        "variants": {"any": {"estimate": 150000,
                             "estimate_note": "Tidak ada di tarif klinik. Estimasi umum, "
                                              "dalam rentang SOP 2026 Rp100.000 sampai "
                                              "Rp500.000 untuk pencitraan diagnostik."}},
    },
    "scaling": {
        "label": "Scaling (per rahang)",
        "icd9": "96.54", "unit": "rahang",
        "variants": {"any": {"ledger": "SCALING RAHANG ATAS", "simulasi": "SCALING RAHANG ATAS"}},
    },
    "pemantauan": {
        "label": "Pemantauan + remineralisasi (tercakup sesi aplikasi fluor)",
        "icd9": "89.31", "unit": "gigi",
        "variants": {"any": {"fixed": 0}},
    },
    "sealant": {
        "label": "Fissure sealant",
        "icd9": "23.49", "unit": "gigi",
        "variants": {"any": {"ledger": "FISSURE SEALANT", "simulasi": "FISSURE SEALANT"}},
    },
    "gic": {
        "label": "Tumpatan GIC (glass ionomer)",
        "icd9": "23.2", "unit": "gigi",
        "variants": {
            "sulung": {"ledger": "TUMPATAN GIC GIGI SULUNG", "simulasi": "TUMPATAN GIC GIGI SULUNG"},
            "permanen": {"ledger": "TUMPATAN GIC GIGI PERMANEN", "simulasi": "TUMPATAN GIC GIGI PERMANEN"},
        },
    },
    "komposit": {
        "label": "Tumpatan resin komposit",
        "icd9": "23.2", "unit": "gigi",
        "variants": {
            "sulung": {"ledger": "TUMPATAN KOMPOSIT GIGI SULUNG",
                       "simulasi": "TUMPATAN KOMPOSIT GIGI SULUNG"},
            "permanen": {"ledger": "TUMPATAN KOMPOSIT GIGI PERMANEN",
                         "simulasi": "TUMPATAN KOMPOSIT GIGI PERMANEN"},
        },
    },
    "pulp_capping": {
        "label": "Pulp capping (perlindungan pulpa)",
        "icd9": "23.70", "unit": "gigi",
        "variants": {
            "sulung": {"ledger": "PULPCAPPING GIGI SULUNG", "simulasi": "PULPCAPPING GIGI SULUNG"},
            "permanen": {"ledger": "PULPCAPPING GIGI PERMANEN", "simulasi": "PULPCAPPING GIGI PERMANEN"},
        },
    },
    "pulpotomi": {
        "label": "Pulpotomi (terapi pulpa vital)",
        "icd9": "23.70", "unit": "gigi",
        "variants": {
            "sulung": {"ledger": "PULPOTOMI GIGI SULUNG", "simulasi": "PULPOTOMI GIGI SULUNG"},
            "permanen": {"ledger": "PULPOTOMI GIGI PERMANEN", "simulasi": "PULPOTOMI GIGI PERMANEN"},
        },
    },
    "pulpektomi": {
        "label": "Pulpektomi",
        "icd9": "23.70", "unit": "gigi",
        "variants": {
            "sulung": {"ledger": "PULPEKTOMI GIGI SULUNG", "simulasi": "PULPEKTOMI GIGI SULUNG"},
            "permanen": {"ledger": "PULPEKTOMI GIGI PERMANEN", "simulasi": "PULPEKTOMI GIGI PERMANEN"},
        },
    },
    "preparasi_sa": {
        "label": "Preparasi saluran akar",
        "icd9": "23.70", "unit": "gigi",
        "variants": {"any": {"ledger": "PREPARASI SALURAN AKAR", "simulasi": "PREPARASI SALURAN AKAR"}},
    },
    "irigasi_sa": {
        "label": "Irigasi saluran akar",
        "icd9": "23.70", "unit": "kali",
        "variants": {"any": {"ledger": "IRIGASI SALURAN AKAR GIGI"}},
    },
    "dressing": {
        "label": "Dressing dan tumpatan sementara",
        "icd9": "23.70", "unit": "kali",
        "variants": {"any": {"ledger": "DRESSING DAN TUMPATAN SEMENTARA",
                             "simulasi": "DRESSING DAN TUMPATAN SEMENTARA"}},
    },
    "pengisian_sa": {
        "label": "Pengisian saluran akar (obturasi)",
        "icd9": "23.70", "unit": "gigi",
        "variants": {
            "sulung_tunggal": {"ledger": "PENGISIAN AKAR TUNGGAL GIGI SULUNG",
                               "simulasi": "PENGISIAN SALURAN AKAR TUNGGAL GIGI SULUNG"},
            "sulung_ganda": {"ledger": "PENGISIAN AKAR GANDA GIGI SULUNG",
                             "simulasi": "PENGISIAN SALURAN AKAR GANDA GIGI SULUNG"},
            "permanen_tunggal": {"ledger": "PENGISIAN AKAR TUNGGAL GIGI PERMANEN",
                                 "simulasi": "PENGISIAN SALURAN AKAR TUNGGAL GIGI PERMANEN"},
            "permanen_ganda": {"ledger": "PENGISIAN AKAR GANDA GIGI PERMENEN",
                               "simulasi": "PENGISIAN SALURAN AKAR GANDA GIGI PERMENEN"},
        },
    },
    "ekstraksi": {
        "label": "Pencabutan gigi",
        "icd9": "23.09", "unit": "gigi",
        "variants": {
            "sulung": {"ledger": "PENCABUTAN GIGI ANAK INFILTRASI LOKAL",
                       "simulasi": "PENCABUTAN GIGI SULUNG"},
            "permanen": {"ledger": "PENCABUTAN GIGI PERMANEN", "simulasi": "PENCABUTAN GIGI PERMANEN"},
        },
    },
    "space_maintainer": {
        "label": "Space maintainer",
        "icd9": "24.7", "unit": "unit",
        "variants": {"any": {"ledger": "SPACE MAINTAINER", "simulasi": "SPACE MAINTAINER"}},
    },
}


def price_procedures(rows: list[dict], simulasi: dict[str, int]) -> dict:
    out: dict[str, dict] = {}
    for key, spec in PROCEDURES.items():
        variants = {}
        for vkey, src in spec["variants"].items():
            priced = None
            if "fixed" in src:
                priced = {"price": src["fixed"], "source": "tercakup"}
            if priced is None and src.get("ledger"):
                priced = ledger_price(rows, src["ledger"])
                if priced:
                    priced["tariff_name"] = src["ledger"].title()
            if priced is None and src.get("simulasi") and src["simulasi"] in simulasi:
                priced = {"price": simulasi[src["simulasi"]], "source": "simulasi",
                          "tariff_name": src["simulasi"].title()}
            if priced is None and "estimate" in src:
                priced = {"price": src["estimate"], "source": "estimasi",
                          "note": src["estimate_note"]}
            if priced is None:
                raise SystemExit(f"no price for {key}/{vkey}")
            variants[vkey] = priced
        out[key] = {k: v for k, v in spec.items() if k != "variants"} | {"variants": variants}
    return out


# ── practice patterns (the "styles") ───────────────────────────────────────────────

RESTORE_GIC = re.compile(r"TUMPATAN GIC")
RESTORE_COMPOSITE = re.compile(r"TUMPATAN KOMPOSIT")
PREVENTIVE = re.compile(r"FISSURE SEALANT|APLIKASI FL[OU]+R")
STAGED_ENDO = re.compile(r"IRIGASI|DRESSING|PREPARASI SALURAN|PENGISIAN AKAR|PULPEKTOMI")
VITAL_PULP = re.compile(r"PULPCAPPING|PULPOTOMI")
EXTRACTION = re.compile(r"PENCABUTAN")


def practice_patterns(rows: list[dict]) -> dict:
    clinical = [r for r in rows if not ADMIN_RE.search(r["proc"])]
    by_doc = collections.Counter(r["doctor"] for r in clinical)
    alias = {doc: f"Dokter {i}" for i, (doc, _) in enumerate(by_doc.most_common(), 1)}

    def share(sel, pat, base=None):
        base_rows = [r for r in sel if base is None or base.search(r["proc"])]
        tot = sum(r["qty"] for r in base_rows)
        hit = sum(r["qty"] for r in base_rows if pat.search(r["proc"]))
        return (hit / tot if tot else 0.0), int(tot)

    restorations = re.compile(r"TUMPATAN (GIC|KOMPOSIT)")
    doctors = []
    for doc, n in by_doc.most_common():
        mine = [r for r in clinical if r["doctor"] == doc]
        gic, n_rest = share(mine, RESTORE_GIC, restorations)
        prev_k020, n_k020 = share([r for r in mine if r["dx"] == "K02.0"], PREVENTIVE)
        doctors.append({
            "alias": alias[doc],
            "procedures": int(sum(r["qty"] for r in mine)),
            "restorations": n_rest,
            "gic_share_of_restorations": round(gic, 3),
            "composite_share_of_restorations": round(1 - gic, 3) if n_rest else 0.0,
            "k020_procedures": n_k020,
            "k020_preventive_share": round(prev_k020, 3),
        })

    rest_rows = [r for r in clinical if restorations.search(r["proc"])]
    gic_all, n_rest_all = share(rest_rows, RESTORE_GIC)
    pulp_rows = [r for r in clinical if r["dx"] in ("K04.0", "K04.1")]
    staged, n_pulp = share(pulp_rows, STAGED_ENDO, re.compile(f"{STAGED_ENDO.pattern}|{VITAL_PULP.pattern}|{EXTRACTION.pattern}"))
    vital, _ = share(pulp_rows, VITAL_PULP, re.compile(f"{STAGED_ENDO.pattern}|{VITAL_PULP.pattern}|{EXTRACTION.pattern}"))
    ext_k045, n_k045 = share([r for r in clinical if r["dx"] == "K04.5"], EXTRACTION)
    ext_k083, n_k083 = share([r for r in clinical if r["dx"] == "K08.3"], EXTRACTION)
    k020 = [r for r in clinical if r["dx"] == "K02.0"]
    prev_k020, n_k020 = share(k020, PREVENTIVE)

    def majority(field, threshold=0.5):
        return [d for d in doctors if d["restorations"] >= 10 and d[field] > threshold]

    gic_docs = majority("gic_share_of_restorations")
    comp_docs = majority("composite_share_of_restorations")
    prev_docs = [d for d in doctors if d["k020_procedures"] >= 5 and d["k020_preventive_share"] > 0.5]

    years = sorted({r["year"] for r in rows})
    return {
        "period": f"{years[0]}-{years[-1]}",
        "n_ledger_rows": len(rows),
        "n_clinical_procedures": int(sum(r["qty"] for r in clinical)),
        "n_doctors": len(by_doc),
        "doctors": doctors,
        "overall": {
            "restorations": n_rest_all,
            "gic_share_of_restorations": round(gic_all, 3),
            "pulp_k040_k041_procedures": n_pulp,
            "staged_endo_share_k040_k041": round(staged, 3),
            "vital_pulp_share_k040_k041": round(vital, 3),
            "extraction_share_k045": round(ext_k045, 3), "k045_procedures": n_k045,
            "extraction_share_k083": round(ext_k083, 3), "k083_procedures": n_k083,
            "preventive_share_k020": round(prev_k020, 3), "k020_procedures": n_k020,
        },
        "style_doctors": {
            "gic": [d["alias"] for d in gic_docs],
            "komposit": [d["alias"] for d in comp_docs],
            "preventif": [d["alias"] for d in prev_docs],
        },
    }


def pct(x: float) -> str:
    return f"{round(x * 100)}%"


def styles(patterns: dict) -> list[dict]:
    o = patterns["overall"]
    sd = patterns["style_doctors"]
    n_doc = patterns["n_doctors"]
    docs = {d["alias"]: d for d in patterns["doctors"]}

    def doc_list(aliases):
        return ", ".join(aliases) if aliases else "-"

    prev_docs = sd["preventif"]
    prev_share = max((docs[a]["k020_preventive_share"] for a in prev_docs), default=0)

    return [
        {
            "id": "A",
            "key": "preventif",
            "name": "Preventif & Minimal Invasif",
            "tagline": "Pertahankan struktur gigi sebanyak mungkin: remineralisasi, sealant, "
                       "ART/GIC, dan terapi pulpa vital.",
            "basis": f"Rekomendasi utama SOP (K02.0 remineralisasi, K02.1 restorasi langsung, "
                     f"K04.0 terapi pulpa vital) dan pola preventif {doc_list(prev_docs)} "
                     f"(sealant/fluor {pct(prev_share)} tindakan K02.0).",
            "doctors": prev_docs,
            "rules": {
                "D12": {"posterior": [["sealant", 1]], "anterior": [["pemantauan", 1]], "sessions": 0.5},
                "D34": {"all": [["gic", 1]], "sessions": 1},
                "D5": {"all": [["pulp_capping", 1], ["gic", 1]], "sessions": 1},
                "D6": {"all": [["pulpotomi", 1], ["gic", 1]], "sessions": 1},
            },
            "notes": {
                "D6": "Pulpotomi hanya bila pulpa vital dan perdarahan terkontrol. Bila nekrosis, "
                      "beralih ke perawatan saluran akar (opsi B/C) atau ekstraksi (opsi D).",
            },
            "case_items": [["kunjungan", "visits", True], ["dhe", 1, True], ["fluor", 1, True],
                           ["foto_periapikal", "deep", False], ["scaling", 2, False]],
        },
        {
            "id": "B",
            "key": "gic-bertahap",
            "name": "Restoratif GIC + Perawatan Saluran Akar Bertahap",
            "tagline": "Pola terbanyak di klinik: tumpatan glass ionomer dan perawatan saluran "
                       "akar multi-kunjungan untuk lesi dalam.",
            "basis": f"GIC = {pct(o['gic_share_of_restorations'])} dari {o['restorations']} "
                     f"tumpatan klinik {patterns['period']}, mayoritas pada {len(sd['gic'])} dari "
                     f"{n_doc} dokter ({doc_list(sd['gic'])}). Tindakan saluran akar bertahap = "
                     f"{pct(o['staged_endo_share_k040_k041'])} tindakan pulpa pada K04.0/K04.1.",
            "doctors": sd["gic"],
            "rules": {
                "D12": {"all": [["gic", 1]], "sessions": 1},
                "D34": {"all": [["gic", 1]], "sessions": 1},
                "D5": {"all": [["pulp_capping", 1], ["gic", 1]], "sessions": 1},
                "D6": {"all": [["pulpektomi", 1], ["irigasi_sa", 2], ["dressing", 2],
                               ["pengisian_sa", 1], ["gic", 1]], "sessions": 3},
            },
            "notes": {
                "D12": "Tumpatan pencegahan (alternatif SOP K02.0). Pada lesi aktif tanpa kavitas, "
                       "SOP mengutamakan remineralisasi.",
            },
            "case_items": [["kunjungan", "visits", True], ["dhe", 1, True], ["fluor", 1, False],
                           ["foto_periapikal", "deep", False], ["scaling", 2, False]],
        },
        {
            "id": "C",
            "key": "komposit",
            "name": "Restoratif Estetik Komposit",
            "tagline": "Restorasi adhesif sewarna gigi, pulp capping untuk lesi dalam, perawatan "
                       "saluran akar bila pulpa terlibat.",
            "basis": f"Komposit menjadi bahan tumpatan mayoritas pada {len(sd['komposit'])} dari "
                     f"{n_doc} dokter ({doc_list(sd['komposit'])}). Sesuai SOP K02.1 "
                     f"(resin komposit atau GIC).",
            "doctors": sd["komposit"],
            "rules": {
                "D12": {"all": [["komposit", 1]], "sessions": 1},
                "D34": {"all": [["komposit", 1]], "sessions": 1},
                "D5": {"all": [["pulp_capping", 1], ["komposit", 1]], "sessions": 1},
                "D6": {"all": [["preparasi_sa", 1], ["irigasi_sa", 2], ["dressing", 2],
                               ["pengisian_sa", 1], ["komposit", 1]], "sessions": 3},
            },
            "notes": {
                "D12": "Restorasi resin preventif. Butuh isolasi kering yang baik.",
            },
            "case_items": [["kunjungan", "visits", True], ["dhe", 1, True], ["fluor", 1, False],
                           ["foto_periapikal", "deep", False], ["scaling", 2, False]],
        },
        {
            "id": "D",
            "key": "ekstraksi",
            "name": "Definitif: Ekstraksi Gigi Non-restorabel",
            "tagline": "Lesi D6 dicabut dan ruang dijaga. Lesi yang lebih ringan tetap "
                       "direstorasi. Jumlah kunjungan paling sedikit.",
            "basis": f"Pencabutan = {pct(o['extraction_share_k045'])} tindakan K04.5 dan "
                     f"{pct(o['extraction_share_k083'])} tindakan K08.3 di klinik. SOP "
                     f"menempatkan ekstraksi sebagai alternatif terakhir untuk gigi yang tidak "
                     f"dapat direstorasi.",
            "doctors": [],
            "rules": {
                "D12": {"all": [["pemantauan", 1]], "sessions": 0},
                "D34": {"all": [["gic", 1]], "sessions": 1},
                "D5": {"all": [["pulp_capping", 1], ["gic", 1]], "sessions": 1},
                "D6": {"all": [["ekstraksi", 1]], "sessions": 0.5},
            },
            "notes": {
                "D6": "Hanya untuk gigi yang tidak dapat direstorasi. Gigi sulung posterior yang "
                      "dicabut dini perlu dipertimbangkan space maintainer.",
            },
            "case_items": [["kunjungan", "visits", True], ["dhe", 1, True], ["fluor", 1, True],
                           ["foto_periapikal", "deep", False], ["space_maintainer", "extracted_molars", False],
                           ["scaling", 2, False]],
        },
    ]


# ── SOP → corpus documents ──────────────────────────────────────────────────────────

SOP_FIELDS = [
    (5, "Analisis umum"),
    (6, "Rekomendasi tindakan utama"),
    (7, "Kode ICD-9-CM tindakan utama"),
    (8, "Tahapan tindakan utama"),
    (9, "Rekomendasi alternatif"),
    (10, "Kode ICD-9-CM alternatif"),
    (11, "Tahapan tindakan alternatif"),
    (12, "Kondisi jaringan sekitar yang perlu diobservasi"),
    (13, "Kode ICD-10 tambahan (addendum 1)"),
    (14, "Perawatan terkait addendum 1"),
    (15, "Tahapan addendum 1"),
    (16, "Faktor risiko sistemik/perilaku"),
    (17, "Kode ICD-10 tambahan (addendum 2)"),
    (18, "Perawatan terkait addendum 2"),
    (19, "Tahapan addendum 2"),
    (20, "Estimasi biaya tindakan 2026 (private, non-BPJS)"),
    (21, "Pembaruan klinis"),
    (22, "Bukti PubMed (PMID)"),
    (24, "Catatan kode & keselamatan"),
]


def _clean(v) -> str:
    s = str(v or "").replace("\r", "")
    s = re.sub(r"[ \t]+", " ", s)
    return s.strip()


def load_sop(folder: Path) -> list[dict]:
    """SOP rows grouped per ICD-10 code (continuation rows folded into the code above)."""
    wb = openpyxl.load_workbook(folder / "LIST_4_FARREL_SOP_ICD_ICDAS_Evidence_Cost_2026.xlsx",
                                data_only=True)
    ws = wb["Main Reference"]
    entries: list[dict] = []
    cur = None
    for r in ws.iter_rows(min_row=4, values_only=True):
        if not any(r):
            continue
        code = _clean(r[0])
        determination = _clean(r[2])
        if code.startswith("K0") or (determination and not code and r[1]):
            cur = {"code": code or (cur["code"] if cur else ""), "icdas": _clean(r[1]),
                   "determination": determination, "fields": collections.defaultdict(list)}
            entries.append(cur)
        elif cur is None:
            continue
        for idx, label in SOP_FIELDS:
            v = _clean(r[idx]) if idx < len(r) else ""
            if v and v.lower() != "null" and v not in cur["fields"][label]:
                cur["fields"][label].append(v)
    return entries


def _paragraphs(text: str) -> str:
    """Spreadsheet newlines → sentences on one line (the chunker joins single newlines)."""
    lines = [ln.strip() for ln in text.split("\n") if ln.strip()]
    return " ".join(lines)


def render_sop_doc(entries: list[dict], prefix: str, title: str) -> str:
    out = [f"# {title}", "",
           "Sumber: SOP klinik ICD-10 / ICDAS / ICD-9-CM dengan bukti PubMed dan estimasi "
           "biaya 2026. Dokumen pendukung keputusan klinis, bukan pengganti pemeriksaan, "
           "radiografi, informed consent, atau pengodean fasilitas.", ""]
    for e in entries:
        if not e["code"].startswith(prefix):
            continue
        head = f"{e['code']} {e['determination']}"
        if e["icdas"]:
            head += f" (ICDAS: {e['icdas']})"
        out += [f"## {head}", ""]
        for _, label in SOP_FIELDS:
            values = e["fields"].get(label)
            if not values:
                continue
            body = " ".join(_paragraphs(v) for v in values)
            # Each paragraph names its code, so a chunk stays self-describing out of context.
            out += [f"{e['code']} ({e['determination']}) - {label}: {body}", ""]
    return "\n".join(out).strip() + "\n"


def render_pattern_doc(patterns: dict, procedures: dict, style_list: list[dict]) -> str:
    o = patterns["overall"]
    lines = [
        "# Pola Praktik dan Tarif Perawatan Karies Anak di Klinik (2024-2025)",
        "",
        f"Ringkasan agregat {patterns['n_clinical_procedures']} tindakan klinis dari "
        f"{patterns['n_doctors']} dokter gigi pada periode {patterns['period']}. Data "
        "dide-identifikasi: dokter disebut berurutan menurut volume, tanpa data pasien.",
        "",
        f"Bahan tumpatan: glass ionomer (GIC) dipakai pada {pct(o['gic_share_of_restorations'])} "
        f"dari {o['restorations']} tumpatan. Resin komposit dipakai pada sisanya dan menjadi "
        f"bahan mayoritas pada {', '.join(patterns['style_doctors']['komposit']) or 'tidak ada dokter'}.",
        "",
        f"Perawatan pulpa pada diagnosis K04.0 dan K04.1: tindakan saluran akar bertahap "
        f"(pulpektomi, preparasi, irigasi, dressing, pengisian) = "
        f"{pct(o['staged_endo_share_k040_k041'])}, terapi pulpa vital (pulp capping, pulpotomi) = "
        f"{pct(o['vital_pulp_share_k040_k041'])} dari {o['pulp_k040_k041_procedures']} tindakan pulpa.",
        "",
        f"Pencabutan dipilih pada {pct(o['extraction_share_k045'])} tindakan untuk K04.5 "
        f"(periodontitis apikalis kronis) dan {pct(o['extraction_share_k083'])} tindakan untuk "
        "K08.3 (sisa akar).",
        "",
        f"Lesi email K02.0: sealant atau aplikasi fluor = {pct(o['preventive_share_k020'])} dari "
        f"{o['k020_procedures']} tindakan K02.0 di seluruh klinik.",
        "",
    ]
    for s in style_list:
        lines += [f"Gaya perawatan {s['id']} ({s['name']}): {s['tagline']} Dasar: {s['basis']}", ""]
    priced = []
    for key, p in procedures.items():
        for vkey, v in p["variants"].items():
            if v["source"] in ("klinik", "simulasi") and v["price"]:
                suffix = "" if vkey == "any" else f" ({vkey.replace('_', ' ')})"
                priced.append(f"{p['label']}{suffix} Rp{v['price']:,}".replace(",", "."))
    lines += ["Tarif klinik yang berlaku: " + ". ".join(priced) + ".", ""]
    return "\n".join(lines)


def update_manifest(docs: list[dict]) -> None:
    path = ML_DIR / "app" / "llm" / "corpus" / "manifest.json"
    manifest = json.loads(path.read_text(encoding="utf-8"))
    keep = [d for d in manifest["documents"] if not str(d["file"]).startswith("docs/")]
    manifest["documents"] = keep + docs
    path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def main(argv: list[str]) -> int:
    if not argv:
        print(__doc__)
        return 2
    folder = Path(argv[0])
    rows = load_ledger(folder)
    simulasi = load_simulasi(folder)
    procedures = price_procedures(rows, simulasi)
    patterns = practice_patterns(rows)
    style_list = styles(patterns)

    catalog = {
        "_note": "GENERATED by ml/tools/build_treatment_catalog.py from the clinic workbooks. "
                 "Do not edit by hand: re-run the builder. ml/app/llm/treatment_catalog.json and "
                 "web/lib/treatment/catalog.json must stay identical.",
        "version": 1,
        "generated_at": dt.date.today().isoformat(),
        "currency": "IDR",
        "teeth_per_visit": 3,
        "sources": {
            "klinik": f"Tarif yang ditagihkan klinik {patterns['period']} (harga terbanyak, tahun terbaru)",
            "simulasi": "Simulasi biaya klinik 2024/2025",
            "estimasi": "Estimasi umum (tidak ada di tarif klinik)",
            "tercakup": "Tercakup dalam tindakan lain",
        },
        "disclaimer": "Estimasi biaya bersifat indikatif berdasarkan tarif klinik dan dapat berubah "
                      "menurut temuan klinis, bahan, jumlah kunjungan, dan kebijakan fasilitas. "
                      "Bukan tagihan resmi.",
        "procedures": procedures,
        "styles": style_list,
        "patterns": patterns,
    }
    text = json.dumps(catalog, ensure_ascii=False, indent=1) + "\n"
    for out in (OUT_ML, OUT_WEB):
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(text, encoding="utf-8")
        print(f"wrote {out.relative_to(REPO)}")

    DOCS_DIR.mkdir(parents=True, exist_ok=True)
    sop = load_sop(folder)
    docs = [
        ("24", "docs/sop-k02-karies.md", "SOP Klinik: Karies Gigi K02 (ICD-10, ICDAS, ICD-9-CM, Bukti & Biaya 2026)",
         render_sop_doc(sop, "K02", "SOP Klinik: Karies Gigi (ICD-10 K02)"),
         "Tindakan utama, alternatif, tahapan, faktor risiko, dan estimasi biaya per kode karies."),
        ("25", "docs/sop-k04-pulpa-periapikal.md",
         "SOP Klinik: Penyakit Pulpa & Periapikal K04 (ICD-10, ICD-9-CM, Bukti & Biaya 2026)",
         render_sop_doc(sop, "K04", "SOP Klinik: Penyakit Pulpa dan Periapikal (ICD-10 K04)"),
         "Terapi pulpa vital, perawatan saluran akar, ekstraksi, dan biaya untuk lesi dalam D5-D6."),
        ("26", "docs/pola-praktik-klinik.md", "Pola Praktik dan Tarif Perawatan Karies Anak di Klinik (2024-2025)",
         render_pattern_doc(patterns, procedures, style_list),
         "Gaya perawatan dokter (GIC, komposit, preventif, ekstraksi) dan tarif klinik yang berlaku."),
    ]
    manifest_docs = []
    for doc_id, rel, title, body, function in docs:
        (DOCS_DIR.parent / rel).write_text(body, encoding="utf-8")
        print(f"wrote {(DOCS_DIR.parent / rel).relative_to(REPO)} ({len(body)} chars)")
        manifest_docs.append({"id": doc_id, "file": rel, "title": title,
                              "ref": "SOP klinik ICD-10/ICDAS/ICD-9-CM 2026" if doc_id != "26"
                              else "Rekap tindakan klinik 2024-2025 (de-identifikasi)",
                              "category": "treatment", "function": function})
    update_manifest(manifest_docs)
    print("manifest updated")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
