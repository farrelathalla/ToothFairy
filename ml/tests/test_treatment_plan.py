"""Treatment-style options and their cost.

The totals for the reference dataset are pinned to the exact same numbers in
`web/tests/treatment-plan.test.js`: the browser and this module price the same catalog, and
the pin is what keeps the two implementations from drifting apart.
"""
import json

import pytest

from app.config import REPO_ROOT
from app.llm import agents, treatment_plan as tp

SET3 = REPO_ROOT / "web" / "public" / "results" / "set3" / "detections.json"

# (teeth_total, total, visits) per option, reference dataset set3.
EXPECTED_FDI = {
    "A": (8_787_000, 11_051_000, 9),
    "B": (18_107_000, 22_397_000, 19),
    "C": (17_609_000, 21_899_000, 19),
    "D": (7_853_000, 9_677_000, 7),
}
EXPECTED_CAMPURAN = {
    "A": (8_180_500, 10_444_500, 9),
    "B": (17_130_500, 21_420_500, 19),
    "C": (16_682_500, 20_972_500, 19),
    "D": (6_296_500, 8_120_500, 7),
}


@pytest.fixture(scope="module")
def set3():
    return json.loads(SET3.read_text(encoding="utf-8"))


def test_ml_and_web_catalogs_are_identical():
    web = REPO_ROOT / "web" / "lib" / "treatment" / "catalog.json"
    assert json.loads(web.read_text(encoding="utf-8")) == tp.catalog()


def test_catalog_has_no_identifying_data():
    text = tp.CATALOG_PATH.read_text(encoding="utf-8")
    # Patients are recorded as "An. <name>"; dentists by three-letter codes.
    assert "An. " not in text
    for code in ("MUT", "AND", "UDI", "NDI", "DNA", "KEM", "GNI"):
        assert f'"{code}"' not in text


def test_every_style_prices_every_bucket_for_both_dentitions():
    for style in tp.catalog()["styles"]:
        for bucket in tp.BUCKETS:
            rule = style["rules"][bucket]
            for steps in (rule.get("all"), rule.get("posterior"), rule.get("anterior")):
                for proc, _ in steps or []:
                    for dentition in ("sulung", "permanen"):
                        for roots in ("tunggal", "ganda"):
                            assert tp.price(proc, dentition, roots)["price"] >= 0


@pytest.mark.parametrize(("mode", "expected"), [("fdi", EXPECTED_FDI),
                                                 ("campuran", EXPECTED_CAMPURAN)])
def test_reference_totals_are_pinned(set3, mode, expected):
    got = {o["id"]: (o["teeth_total"], o["total"], o["visits"])
           for o in tp.build_options(set3, mode=mode)}
    assert got == expected


def test_option_a_is_hand_checked(set3):
    """15 x D6 (pulpotomy + GIC), 2 x D5 (capping + GIC), 3 x D3-4 GIC, 1 posterior D2 sealant."""
    a = tp.build_options(set3, mode="fdi")[0]
    assert a["teeth_total"] == 15 * (120_000 + 324_000) + 2 * (116_500 + 324_000) + 3 * 324_000 + 274_000
    on = {i["proc"]: i["subtotal"] for i in a["case_items"] if i["default"]}
    assert on == {"kunjungan": 9 * 220_000, "dhe": 110_000, "fluor": 174_000}


def test_buckets_follow_the_icdas_depth():
    assert tp.bucket_of(1, False) == "D12"
    assert tp.bucket_of(2, True) == "D34"     # panoramic-only = dentine caries
    assert tp.bucket_of(4, False) == "D34"
    assert tp.bucket_of(5, False) == "D5"
    assert tp.bucket_of(6, False) == "D6"
    assert tp.bucket_of(0, False) is None


def test_dentition_modes():
    assert tp.dentition_of(55) == "sulung"
    assert tp.dentition_of(14, "fdi") == "permanen"
    assert tp.dentition_of(14, "campuran") == "sulung"     # primary first molar at 6-12 y
    assert tp.dentition_of(16, "campuran") == "permanen"   # first permanent molar
    assert tp.dentition_of(11, "sulung") == "sulung"
    assert tp.default_dentition("Dinda A. (7 th)") == "campuran"
    assert tp.default_dentition("Budi (4 tahun)") == "sulung"
    assert tp.default_dentition("Pak Budi") == "fdi"


def test_roots_drive_the_obturation_tariff():
    assert tp.roots_of(36, "permanen") == "ganda"
    assert tp.roots_of(11, "permanen") == "tunggal"
    assert tp.roots_of(14, "permanen") == "ganda"
    assert tp.roots_of(75, "sulung") == "ganda"
    assert tp.roots_of(53, "sulung") == "tunggal"


def test_missing_teeth_get_no_plan(sample_detections):
    fdis = {t["fdi"] for t in tp.affected_teeth(sample_detections)}
    assert 28 not in fdis


def test_prompt_block_names_every_option_and_no_prices(set3):
    block = tp.render_for_prompt(set3, patient_name="Dinda A. (7 th)")
    for sid in "ABCD":
        assert f"### Opsi {sid}:" in block
    assert "Rp" not in block.replace("rupiah", "")


def test_stub_plan_carries_a_valid_style_section(set3):
    state = {"detections": set3, "patient_name": "Dinda A. (7 th)", "anamnesa": {}}
    plan = agents.recommendation_agent(state)
    assert agents.recommended_style(plan) in tuple("ABCD")
    for sid in "ABCD":
        assert f"**Opsi {sid} — " in plan
