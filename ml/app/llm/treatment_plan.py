"""Treatment-style options and their cost, computed deterministically from the detections.

The doctor chooses between four treatment *styles* (A-D) distilled from how the clinic's own
dentists treat each diagnosis and from the SOP (see `tools/build_treatment_catalog.py`). For
each style every affected tooth gets a concrete procedure list priced from the clinic tariff,
so the options and their totals are **never model-generated**: the language model only
explains them and says which one fits the patient.

The same rules run in the browser (`web/lib/treatment/plan.js`) against the same catalog
JSON, which is what lets the doctor switch style, override a tooth, or untick an item and see
the total change instantly even with no backend. `tests/test_treatment_plan.py` and
`web/tests/treatment-plan.test.js` pin identical totals for the reference dataset, so the two
implementations cannot drift apart silently.
"""
from __future__ import annotations

import json
import math
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

from . import icd10, toothprofile

CATALOG_PATH = Path(__file__).with_name("treatment_catalog.json")

BUCKETS = ("D12", "D34", "D5", "D6")
BUCKET_LABEL = {"D12": "D1-D2", "D34": "D3-D4", "D5": "D5", "D6": "D6"}
DENTITION_MODES = ("fdi", "campuran", "sulung")


@lru_cache(maxsize=1)
def catalog() -> dict:
    return json.loads(CATALOG_PATH.read_text(encoding="utf-8"))


# ── tooth classification ─────────────────────────────────────────────────────────

def bucket_of(grade: int, hidden: bool) -> str | None:
    """ICDAS grade → rule bucket. A panoramic-only lesion is dentine caries (≥ D3-D4)."""
    if grade <= 0:
        return None
    if grade >= 6:
        return "D6"
    if grade == 5:
        return "D5"
    if grade >= 3 or hidden:
        return "D34"
    return "D12"


def guess_age(patient_name: str | None) -> int | None:
    """`"Dinda A. (7 th)"` → 7. The clinic writes the age in the name; nothing else carries it."""
    m = re.search(r"\((\d{1,2})\s*(?:th|thn|tahun)\b", patient_name or "", re.IGNORECASE)
    return int(m.group(1)) if m else None


def default_dentition(patient_name: str | None) -> str:
    age = guess_age(patient_name)
    if age is None:
        return "fdi"
    if age < 6:
        return "sulung"
    if age <= 12:
        return "campuran"
    return "fdi"


def dentition_of(fdi: int, mode: str = "fdi") -> str:
    """Which tariff column a tooth is billed under.

    The detector numbers every tooth in the permanent scheme. `campuran` (mixed dentition,
    6-12 years) bills the canine and premolar positions as the primary canine and primary
    molars they almost always still are at that age; incisors and molars stay permanent.
    """
    quadrant, position = divmod(fdi, 10)
    if quadrant >= 5:
        return "sulung"
    if mode == "sulung":
        return "sulung"
    if mode == "campuran" and position in (3, 4, 5):
        return "sulung"
    return "permanen"


def roots_of(fdi: int, dentition: str) -> str:
    """Single vs multi-rooted, for the obturation tariff."""
    position = fdi % 10
    if dentition == "sulung":
        return "ganda" if position >= 4 else "tunggal"
    return "ganda" if position >= 6 or fdi in (14, 24) else "tunggal"


def is_posterior(fdi: int) -> bool:
    return fdi % 10 >= 4


def is_molar_position(fdi: int) -> bool:
    """Positions where early loss of a primary molar calls for space maintenance."""
    return fdi % 10 in (4, 5) or (fdi // 10 >= 5 and fdi % 10 >= 4)


# ── pricing ──────────────────────────────────────────────────────────────────────

def price(proc: str, dentition: str = "permanen", roots: str = "tunggal") -> dict:
    variants = catalog()["procedures"][proc]["variants"]
    for key in (f"{dentition}_{roots}", dentition, "any"):
        if key in variants:
            return variants[key]
    raise KeyError(f"no tariff for {proc} ({dentition}/{roots})")


def _line(proc: str, qty: float, dentition: str, roots: str) -> dict:
    p = price(proc, dentition, roots)
    spec = catalog()["procedures"][proc]
    return {
        "proc": proc,
        "label": spec["label"],
        "icd9": spec.get("icd9"),
        "qty": qty,
        "unit_price": p["price"],
        "subtotal": round(p["price"] * qty),
        "source": p["source"],
    }


def tooth_plan(style: dict, tooth: dict, mode: str) -> dict:
    """One tooth under one style: its procedures, cost and chair sessions."""
    fdi = int(tooth["fdi"])
    bucket = bucket_of(int(tooth["grade"]), bool(tooth.get("hidden")))
    rule = style["rules"][bucket]
    steps = rule.get("all") or (rule["posterior"] if is_posterior(fdi) else rule["anterior"])
    dentition = dentition_of(fdi, mode)
    roots = roots_of(fdi, dentition)
    items = [_line(proc, qty, dentition, roots) for proc, qty in steps]
    return {
        "fdi": fdi,
        "grade": int(tooth["grade"]),
        "hidden": bool(tooth.get("hidden")),
        "bucket": bucket,
        "dentition": dentition,
        "items": items,
        "subtotal": sum(i["subtotal"] for i in items),
        "sessions": rule.get("sessions", 1),
        "note": (style.get("notes") or {}).get(bucket),
    }


def affected_teeth(detections: dict | None) -> list[dict]:
    """Teeth that need a plan: graded, present. Mirrors the summary the results page shows."""
    missing = set(icd10.missing_fdi(detections))
    out = []
    for p in toothprofile.profiles(detections):
        if p["fdi"] in missing:
            continue
        out.append({"fdi": p["fdi"], "grade": p["grade"], "hidden": p.get("hidden", False)})
    return sorted(out, key=lambda t: (-t["grade"], t["fdi"]))


def estimate_visits(teeth_plans: list[dict]) -> int:
    """Initial exam visit + treatment visits (≈3 tooth-sessions per child visit) + a review."""
    per_visit = catalog().get("teeth_per_visit", 3)
    sessions = sum(t["sessions"] for t in teeth_plans)
    return 1 + math.ceil(sessions / per_visit) + 1 if sessions else 2


def _case_qty(spec, *, visits: int, teeth_plans: list[dict]) -> int:
    if spec == "visits":
        return visits
    if spec == "deep":
        return sum(1 for t in teeth_plans if t["bucket"] in ("D5", "D6") or t["hidden"])
    if spec == "extracted_molars":
        return sum(1 for t in teeth_plans
                   if any(i["proc"] == "ekstraksi" for i in t["items"])
                   and t["dentition"] == "sulung" and is_molar_position(t["fdi"]))
    return int(spec)


def build_option(style: dict, teeth: list[dict], mode: str) -> dict:
    plans = [tooth_plan(style, t, mode) for t in teeth]
    visits = estimate_visits(plans)
    case_items = []
    for proc, qty_spec, default in style["case_items"]:
        qty = _case_qty(qty_spec, visits=visits, teeth_plans=plans)
        if qty <= 0:
            continue
        line = _line(proc, qty, "permanen", "tunggal")
        line["default"] = bool(default)
        case_items.append(line)
    teeth_total = sum(t["subtotal"] for t in plans)
    case_total = sum(i["subtotal"] for i in case_items if i["default"])
    return {
        "id": style["id"],
        "name": style["name"],
        "tagline": style["tagline"],
        "basis": style["basis"],
        "teeth": plans,
        "case_items": case_items,
        "visits": visits,
        "teeth_total": teeth_total,
        "total": teeth_total + case_total,
    }


def build_options(detections: dict | None, *, mode: str = "fdi") -> list[dict]:
    teeth = affected_teeth(detections)
    return [build_option(s, teeth, mode) for s in catalog()["styles"]]


# ── prompt rendering ───────────────────────────────────────────────────────────────

def rupiah(value: float) -> str:
    return "Rp" + f"{round(value):,}".replace(",", ".")


def render_for_prompt(detections: dict | None, *, patient_name: str | None = None) -> str:
    """The four options as the recommendation agent sees them (procedures, not prices).

    Prices are left out on purpose: the doctor can switch the dentition mode and untick items
    in the app, so any figure the model repeated could disagree with the screen. The model is
    given the *relative* cost order instead.
    """
    mode = default_dentition(patient_name)
    options = build_options(detections, mode=mode)
    if not any(o["teeth"] for o in options):
        return "Tidak ada gigi terdampak, sehingga tidak ada pilihan gaya perawatan restoratif."
    order = sorted(options, key=lambda o: o["total"])
    lines = [
        "Empat gaya perawatan berikut dihitung oleh sistem dari pola tindakan dokter klinik dan "
        "SOP. Aplikasi menampilkan rincian biayanya sendiri. Jangan menulis angka rupiah.",
        "Urutan biaya perkiraan dari termurah: "
        + ", ".join(f"Opsi {o['id']}" for o in order) + ".",
        "",
    ]
    for o in options:
        lines += [f"### Opsi {o['id']}: {o['name']}",
                  f"- Ringkasan: {o['tagline']}",
                  f"- Dasar pola klinik: {o['basis']}",
                  f"- Perkiraan jumlah kunjungan: {o['visits']}"]
        by_bucket: dict[str, list[dict]] = {}
        for t in o["teeth"]:
            by_bucket.setdefault(t["bucket"], []).append(t)
        for bucket in BUCKETS:
            teeth = by_bucket.get(bucket)
            if not teeth:
                continue
            procs = " + ".join(f"{i['label']}" + (f" x{i['qty']:g}" if i["qty"] != 1 else "")
                               for i in teeth[0]["items"])
            fdis = ", ".join(str(t["fdi"]) for t in teeth)
            lines.append(f"- Lesi {BUCKET_LABEL[bucket]} (gigi {fdis}): {procs}")
            if teeth[0]["note"]:
                lines.append(f"  Catatan: {teeth[0]['note']}")
        lines.append("")
    return "\n".join(lines).strip()
